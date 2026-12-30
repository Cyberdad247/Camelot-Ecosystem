// SPDX-License-Identifier: MIT

//! Refuse to start on a missing, weak or publicly known secret.
//!
//! A fallback written into the source is worse than no secret:
//! the service looks protected, but anyone who has read the source can sign for it.
//! Messages name the variable and never include its value.

use std::fmt;

/// Fallback values that have been published in this repository. They stay listed after the
/// code is fixed, because an old `.env` may still hold one.
const PUBLISHED: &[&str] = &[
    "MERLIN_SUPER_SECRET_REDIS_AUTH_9981",
    "QR_PILL_SECRET_KEY_4412",
    "camelot-bifrost-hsm-secret-key-v1",
    "camelot-s26-sms-secret",
    "camelot_sovereign_qr_secret_2026",
    "camelot_sovereign_stc_seed_v10001",
    "local-dev-placeholder-key",
];

/// Shortest secret accepted. 32 characters of hex is 128 bits.
pub const MIN_LENGTH: usize = 32;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fault {
    Missing,
    TooShort,
    /// Published in the source, or an obvious placeholder.
    Known,
    /// Too few different characters to have been generated.
    Repetitive,
    /// The same value as an earlier variable.
    Reused,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Problem {
    pub name: String,
    pub fault: Fault,
}

impl fmt::Display for Problem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let why = match self.fault {
            Fault::Missing => "is not set".to_owned(),
            Fault::TooShort => format!("is shorter than {MIN_LENGTH} characters"),
            Fault::Known => "is a publicly known default or placeholder".to_owned(),
            Fault::Repetitive => "is too repetitive to be a generated secret".to_owned(),
            Fault::Reused => "has the same value as another secret".to_owned(),
        };
        write!(f, "{} {why}", self.name)
    }
}

fn fault(value: &str) -> Option<Fault> {
    let lower = value.to_ascii_lowercase();
    let placeholder = [
        "change-me",
        "changeme",
        "change_me",
        "your_",
        "your-",
        "placeholder",
        "example",
    ]
    .iter()
    .any(|p| lower.contains(p));
    let mut distinct: Vec<char> = value.chars().collect();
    distinct.sort_unstable();
    distinct.dedup();
    if value.is_empty() {
        Some(Fault::Missing)
    } else if placeholder || PUBLISHED.contains(&value) {
        Some(Fault::Known)
    } else if value.chars().count() < MIN_LENGTH {
        Some(Fault::TooShort)
    } else if distinct.len() < 8 {
        Some(Fault::Repetitive)
    } else {
        None
    }
}

/// Check every name and return all problems at once, or the secrets in the order asked.
pub fn require<F>(names: &[&str], lookup: F) -> Result<Vec<String>, Vec<Problem>>
where
    F: Fn(&str) -> Option<String>,
{
    let mut values: Vec<String> = Vec::with_capacity(names.len());
    let mut problems = Vec::new();
    for name in names {
        let value = lookup(name).unwrap_or_default().trim().to_owned();
        let found = fault(&value).or_else(|| values.contains(&value).then_some(Fault::Reused));
        if let Some(fault) = found {
            problems.push(Problem {
                name: (*name).to_owned(),
                fault,
            });
        }
        values.push(value);
    }
    if problems.is_empty() {
        Ok(values)
    } else {
        Err(problems)
    }
}

/// [`require`] against the process environment.
pub fn require_env(names: &[&str]) -> Result<Vec<String>, Vec<Problem>> {
    require(names, |n| std::env::var(n).ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD: &str = "9f2c4e7a1b8d3f60529e7c4ab1d8f03e";
    const GOOD2: &str = "0a1b2c3d4e5f60718293a4b5c6d7e8f9";

    fn check(pairs: &[(&str, &str)]) -> Result<Vec<String>, Vec<Problem>> {
        let names: Vec<&str> = pairs.iter().map(|p| p.0).collect();
        require(&names, |n| {
            pairs
                .iter()
                .find(|p| p.0 == n && p.1 != "<unset>")
                .map(|p| p.1.to_owned())
        })
    }

    #[test]
    fn good_secrets_pass() {
        assert_eq!(check(&[("A", GOOD), ("B", GOOD2)]).unwrap(), [GOOD, GOOD2]);
    }

    #[test]
    fn every_problem_is_reported_at_once() {
        let faults: Vec<Fault> = check(&[
            ("A", "<unset>"),
            ("B", "   "),
            ("C", "hunter2"),
            ("D", "MERLIN_SUPER_SECRET_REDIS_AUTH_9981"),
            ("E", "please-change-me-before-going-to-production"),
            ("F", "abababababababababababababababababab"),
            ("G", GOOD),
            ("H", GOOD),
        ])
        .unwrap_err()
        .into_iter()
        .map(|p| p.fault)
        .collect();
        use Fault::*;
        assert_eq!(
            faults,
            [Missing, Missing, TooShort, Known, Known, Repetitive, Reused]
        );
    }

    #[test]
    fn messages_never_contain_the_value() {
        for value in ["hunter2", "MERLIN_SUPER_SECRET_REDIS_AUTH_9981"] {
            let shown = check(&[("REDIS_PASSWORD", value)]).unwrap_err()[0].to_string();
            assert!(
                shown.starts_with("REDIS_PASSWORD ") && !shown.contains(value),
                "{shown}"
            );
        }
    }
}
