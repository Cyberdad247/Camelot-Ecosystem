//! Runs a pinned llama.cpp server for Bifrost on this computer.
//!
//! The source commit and the model file are both fixed by hash in `pins`, and
//! the server only ever listens on 127.0.0.1 with an API key.

pub mod bench;
pub mod build;
pub mod home;
pub mod key;
pub mod model;
pub mod pins;
pub mod serve;
