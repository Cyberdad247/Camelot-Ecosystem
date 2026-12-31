//! Where the engine, model and key live. All of it stays outside the repository.

use std::path::PathBuf;

use anyhow::{Context, Result};

use crate::pins::{LLAMA_COMMIT, MODEL};

pub struct Home(pub PathBuf);

impl Home {
    /// `chosen`, or the per-user data folder of this operating system.
    pub fn resolve(chosen: Option<PathBuf>) -> Result<Self> {
        let var = |name: &str| std::env::var_os(name).map(PathBuf::from);
        let base = if cfg!(windows) {
            var("LOCALAPPDATA")
        } else {
            var("XDG_DATA_HOME").or_else(|| var("HOME").map(|home| home.join(".local/share")))
        };
        chosen
            .or_else(|| base.map(|dir| dir.join("camelot-native-engine")))
            .map(Self)
            .context("no user data folder found; pass --home")
    }

    pub fn source(&self) -> PathBuf {
        self.0.join(format!("llama.cpp-{}", &LLAMA_COMMIT[..12]))
    }

    pub fn model(&self) -> PathBuf {
        self.0.join(MODEL.file)
    }

    pub fn key(&self) -> PathBuf {
        self.0.join("api-key")
    }
}
