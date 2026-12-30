// SPDX-License-Identifier: MIT

//! Provider circuit breaker.
//!
//! A plain cooldown lets every waiting caller back in at the same moment, so a provider that
//! is still down gets hit by all of them. Here one caller is let through as a trial, and the
//! rest keep waiting until that trial succeeds.
//!
//! This is about provider health. `control_plane/security/stc_circuit_breaker.py` is about
//! hostile origins. They answer different questions and should not share state.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy)]
pub struct BreakerConfig {
    /// Failures in a row before the provider is rested.
    pub failures_to_open: u32,
    /// First rest. Doubles each time a trial fails.
    pub base_rest: Duration,
    /// Longest rest, also applied to what a provider asks for.
    pub max_rest: Duration,
    /// How long a trial may stay unreported before another caller may try.
    pub trial_timeout: Duration,
}

impl Default for BreakerConfig {
    fn default() -> Self {
        Self {
            failures_to_open: 3,
            base_rest: Duration::from_secs(30),
            max_rest: Duration::from_secs(3600),
            trial_timeout: Duration::from_secs(180),
        }
    }
}

/// How a request ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Success,
    /// 5xx, a timeout, or no connection.
    Failure,
    /// 429. Pass on `Retry-After` when the provider sent one.
    RateLimited {
        retry_after: Option<Duration>,
    },
    /// Says nothing about the provider: a bad request, a bad key, or a cancelled call.
    Neutral,
}

impl Outcome {
    /// Classify an HTTP status. Use `None` when no response arrived.
    pub fn from_status(status: Option<u16>, retry_after: Option<Duration>) -> Self {
        match status {
            Some(200..=399) => Self::Success,
            Some(429) => Self::RateLimited { retry_after },
            None | Some(408 | 500..=599) => Self::Failure,
            Some(_) => Self::Neutral,
        }
    }
}

/// Proof that a call was allowed. Give it back to [`Breakers::report`].
#[derive(Debug)]
#[must_use = "report the outcome, or a trial blocks this provider until it times out"]
pub struct Permit {
    provider: String,
    round: u64,
    trial: bool,
}

impl Permit {
    pub fn provider(&self) -> &str {
        &self.provider
    }

    pub fn is_trial(&self) -> bool {
        self.trial
    }
}

#[derive(Debug)]
pub enum Admission {
    Go(Permit),
    Wait(Duration),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum State {
    Closed { failures: u32 },
    Open { until: Instant },
    Trial { deadline: Instant },
}

#[derive(Debug)]
struct Breaker {
    state: State,
    /// Rests in a row, which sets how long the next one is.
    rests: u32,
    /// Goes up on every state change, so a slow reply from before it can't undo it.
    round: u64,
}

impl Breaker {
    fn set(&mut self, state: State) {
        self.state = state;
        self.round += 1;
    }

    fn rest(&mut self, now: Instant, asked: Option<Duration>, cfg: &BreakerConfig) {
        let doubled = cfg.base_rest.saturating_mul(1u32 << self.rests.min(20));
        let rest = asked.unwrap_or(doubled).min(cfg.max_rest);
        self.rests = self.rests.saturating_add(1);
        self.set(State::Open { until: now + rest });
    }
}

/// One breaker per provider, or per account if you key them that way. Safe to share.
#[derive(Debug, Default)]
pub struct Breakers {
    cfg: BreakerConfig,
    map: Mutex<HashMap<String, Breaker>>,
}

impl Breakers {
    pub fn new(cfg: BreakerConfig) -> Self {
        Self {
            cfg,
            map: Mutex::default(),
        }
    }

    fn lock(&self) -> MutexGuard<'_, HashMap<String, Breaker>> {
        // Every update leaves a breaker valid, so a panic elsewhere must not stop routing.
        self.map.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Ask to call `provider`.
    pub fn admit(&self, provider: &str, now: Instant) -> Admission {
        let mut map = self.lock();
        let b = map.entry(provider.to_owned()).or_insert(Breaker {
            state: State::Closed { failures: 0 },
            rests: 0,
            round: 0,
        });
        let trial = match b.state {
            State::Closed { .. } => false,
            State::Open { until } | State::Trial { deadline: until } if now < until => {
                return Admission::Wait(until - now);
            }
            State::Open { .. } | State::Trial { .. } => {
                b.set(State::Trial {
                    deadline: now + self.cfg.trial_timeout,
                });
                true
            }
        };
        Admission::Go(Permit {
            provider: provider.to_owned(),
            round: b.round,
            trial,
        })
    }

    /// Say how an admitted call ended. Replies from before the last state change are ignored.
    pub fn report(&self, permit: Permit, outcome: Outcome, now: Instant) {
        let mut map = self.lock();
        let Some(b) = map.get_mut(&permit.provider) else {
            return;
        };
        if b.round != permit.round {
            return;
        }
        match (b.state, outcome) {
            (State::Closed { .. }, Outcome::Success) => {
                b.state = State::Closed { failures: 0 };
                b.rests = 0;
            }
            (State::Trial { .. }, Outcome::Success) => {
                b.rests = 0;
                b.set(State::Closed { failures: 0 });
            }
            (_, Outcome::RateLimited { retry_after }) => b.rest(now, retry_after, &self.cfg),
            (State::Trial { .. }, Outcome::Failure) => b.rest(now, None, &self.cfg),
            (State::Closed { failures }, Outcome::Failure) => {
                if failures + 1 >= self.cfg.failures_to_open {
                    b.rest(now, None, &self.cfg);
                } else {
                    b.state = State::Closed {
                        failures: failures + 1,
                    };
                }
            }
            // A trial that proved nothing: let the next caller try straight away.
            (State::Trial { .. }, Outcome::Neutral) => b.set(State::Open { until: now }),
            (State::Closed { .. } | State::Open { .. }, _) => {}
        }
    }

    /// The first provider in `order` that may be called now, or the shortest wait.
    /// `None` when `order` is empty.
    pub fn pick(&self, order: &[&str], now: Instant) -> Option<Admission> {
        let mut shortest: Option<Duration> = None;
        for provider in order {
            match self.admit(provider, now) {
                go @ Admission::Go(_) => return Some(go),
                Admission::Wait(d) => shortest = Some(shortest.map_or(d, |s| s.min(d))),
            }
        }
        shortest.map(Admission::Wait)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: Duration = Duration::from_secs(1);

    fn go(b: &Breakers, now: Instant) -> Permit {
        match b.admit("p", now) {
            Admission::Go(p) => p,
            Admission::Wait(d) => panic!("expected to be let through, told to wait {d:?}"),
        }
    }

    fn wait(b: &Breakers, now: Instant) -> Duration {
        match b.admit("p", now) {
            Admission::Wait(d) => d,
            Admission::Go(_) => panic!("expected to wait"),
        }
    }

    fn open(b: &Breakers, now: Instant) {
        for _ in 0..3 {
            b.report(go(b, now), Outcome::Failure, now);
        }
    }

    #[test]
    fn opens_after_failures_in_a_row_only() {
        let (b, t) = (Breakers::default(), Instant::now());
        for _ in 0..5 {
            b.report(go(&b, t), Outcome::Failure, t);
            b.report(go(&b, t), Outcome::Failure, t);
            b.report(go(&b, t), Outcome::Success, t);
        }
        open(&b, t);
        assert_eq!(wait(&b, t), 30 * S);
    }

    #[test]
    fn one_trial_after_the_rest() {
        let (b, t) = (Breakers::default(), Instant::now());
        open(&b, t);
        let later = t + 30 * S;
        let trial = go(&b, later);
        assert!(trial.is_trial());
        for _ in 0..4 {
            wait(&b, later);
        }
        b.report(trial, Outcome::Success, later);
        assert!(!go(&b, later).is_trial());
    }

    #[test]
    fn failed_trials_rest_longer_up_to_the_limit() {
        let (b, mut t) = (Breakers::default(), Instant::now());
        open(&b, t);
        for want in [60, 120, 240, 480, 960, 1920, 3600, 3600] {
            t += wait(&b, t);
            b.report(go(&b, t), Outcome::Failure, t);
            assert_eq!(wait(&b, t), want * S);
        }
    }

    #[test]
    fn rate_limit_rests_at_once_for_as_long_as_asked() {
        let (b, t) = (Breakers::default(), Instant::now());
        b.report(
            go(&b, t),
            Outcome::RateLimited {
                retry_after: Some(90 * S),
            },
            t,
        );
        assert_eq!(wait(&b, t), 90 * S);
        let huge = Outcome::RateLimited {
            retry_after: Some(1_000_000 * S),
        };
        b.report(go(&b, t + 90 * S), huge, t + 90 * S);
        assert_eq!(wait(&b, t + 90 * S), 3600 * S);
    }

    #[test]
    fn slow_replies_from_before_do_not_count() {
        let (b, t) = (Breakers::default(), Instant::now());
        let (slow_ok, slow_bad) = (go(&b, t), go(&b, t));
        open(&b, t);
        b.report(slow_ok, Outcome::Success, t);
        assert_eq!(wait(&b, t), 30 * S);
        let later = t + 30 * S;
        let trial = go(&b, later);
        b.report(slow_bad, Outcome::Failure, later);
        b.report(trial, Outcome::Success, later);
        assert!(!go(&b, later).is_trial());
    }

    #[test]
    fn neutral_and_lost_trials_do_not_block_the_provider() {
        let (b, t) = (Breakers::default(), Instant::now());
        open(&b, t);
        let later = t + 30 * S;
        b.report(go(&b, later), Outcome::Neutral, later);
        let lost = go(&b, later);
        assert!(lost.is_trial());
        assert_eq!(wait(&b, later), 180 * S);
        let next = go(&b, later + 180 * S);
        b.report(lost, Outcome::Success, later + 180 * S);
        wait(&b, later + 180 * S);
        b.report(next, Outcome::Success, later + 180 * S);
        assert!(!go(&b, later + 180 * S).is_trial());
    }

    #[test]
    fn pick_follows_order_then_reports_the_shortest_wait() {
        let (b, t) = (Breakers::default(), Instant::now());
        let limit = |name: &str, secs: u32| {
            let Admission::Go(p) = b.admit(name, t) else {
                panic!()
            };
            b.report(
                p,
                Outcome::RateLimited {
                    retry_after: Some(secs * S),
                },
                t,
            );
        };
        limit("a", 50);
        match b.pick(&["a", "b"], t) {
            Some(Admission::Go(p)) => assert_eq!(p.provider(), "b"),
            other => panic!("{other:?}"),
        }
        limit("b", 20);
        assert!(matches!(b.pick(&["a", "b"], t), Some(Admission::Wait(d)) if d == 20 * S));
        assert!(b.pick(&[], t).is_none());
    }

    #[test]
    fn statuses_map_to_outcomes() {
        assert_eq!(Outcome::from_status(Some(200), None), Outcome::Success);
        assert_eq!(Outcome::from_status(Some(503), None), Outcome::Failure);
        assert_eq!(Outcome::from_status(None, None), Outcome::Failure);
        for s in [400, 401, 403, 404, 499] {
            assert_eq!(Outcome::from_status(Some(s), None), Outcome::Neutral);
        }
    }

    #[test]
    fn many_threads_get_exactly_one_trial() {
        let (b, t) = (Breakers::default(), Instant::now());
        open(&b, t);
        let later = t + 30 * S;
        let let_in: usize = std::thread::scope(|s| {
            let hs: Vec<_> = (0..32)
                .map(|_| s.spawn(|| matches!(b.admit("p", later), Admission::Go(_)) as usize))
                .collect();
            hs.into_iter().map(|h| h.join().unwrap()).sum()
        });
        assert_eq!(let_in, 1);
    }
}
