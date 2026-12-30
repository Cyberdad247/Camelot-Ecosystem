// SPDX-License-Identifier: MIT

//! `camelot-route-guard`: three small guards for anything that routes model traffic.
//!
//! - [`breaker`]: stop calling a failing provider, then let one trial request through.
//! - [`recall`]: shorten long tool output, and hand back the original on request.
//! - [`startgate`]: refuse to start on a missing, weak or publicly known secret.
//!
//! Standard library only. The first two hold no clock of their own: callers pass the time
//! in, so every transition can be tested without sleeping.

pub mod audit;
pub mod breaker;
pub mod recall;
pub mod startgate;
