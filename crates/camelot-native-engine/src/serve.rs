//! Starts llama-server with fixed, closed settings.

use std::ffi::OsString;
use std::path::Path;
use std::process::Command;

use anyhow::{ensure, Context, Result};

use crate::pins::MODEL;

pub struct Limits {
    pub port: u16,
    pub context: u32,
    /// Conversations answered at once. They share `context`.
    pub slots: u32,
    /// Layers on the GPU. `None` lets llama.cpp fit as many as the GPU has room for.
    pub gpu_layers: Option<u32>,
    /// Memory for reusing earlier prompts. llama.cpp's own default is 8192.
    pub cache_mib: u32,
}

/// Runs the server until it stops. Fails if it stops with an error.
pub fn serve(binary: &Path, model: &Path, key_file: &Path, limits: &Limits) -> Result<()> {
    let mut command = Command::new(binary);
    // llama.cpp also reads LLAMA_* settings, which could add tools or open other addresses.
    for (name, _) in std::env::vars_os() {
        if name.to_string_lossy().to_uppercase().starts_with("LLAMA_") {
            command.env_remove(name);
        }
    }
    let status = command
        .args(server_args(model, key_file, limits))
        .status()
        .with_context(|| format!("could not start {}", binary.display()))?;
    ensure!(status.success(), "llama-server stopped ({status})");
    Ok(())
}

fn server_args(model: &Path, key_file: &Path, limits: &Limits) -> Vec<OsString> {
    let mut args: Vec<OsString> = vec!["--model".into(), model.into()];
    args.extend(["--api-key-file".into(), key_file.into()]);
    let mut option = |name: &str, value: String| args.extend([name.into(), value.into()]);
    option("--alias", MODEL.alias.to_owned());
    option("--host", "127.0.0.1".to_owned());
    option("--port", limits.port.to_string());
    option("--ctx-size", limits.context.to_string());
    option("--parallel", limits.slots.to_string());
    option("--cache-ram", limits.cache_mib.to_string());
    // The default lets any website open in a browser call the server.
    option("--cors-origins", "localhost".to_owned());
    // Thinking text would use up Bifrost's short answer limits.
    option("--reasoning", "off".to_owned());
    // The default keeps a second copy of the model in memory: 4.5 GB instead of 2.9 GB.
    option("--load-mode", "none".to_owned());
    if let Some(layers) = limits.gpu_layers {
        option("--gpu-layers", layers.to_string());
    }
    args.extend(["--offline", "--no-slots", "--no-ui"].map(OsString::from));
    args
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(gpu_layers: Option<u32>) -> String {
        let limits = Limits {
            port: 8101,
            context: 8192,
            slots: 1,
            gpu_layers,
            cache_mib: 256,
        };
        server_args(Path::new("m.gguf"), Path::new("api-key"), &limits)
            .iter()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join(" ")
    }

    #[test]
    fn stays_on_this_computer_behind_a_key() {
        let line = args(None);
        for expected in [
            "--host 127.0.0.1",
            "--api-key-file api-key",
            "--cors-origins localhost",
            "--cache-ram 256",
            "--load-mode none",
            "--offline",
        ] {
            assert!(line.contains(expected), "missing {expected}: {line}");
        }
    }

    #[test]
    fn gpu_layers_are_left_to_llama_cpp_unless_set() {
        assert!(!args(None).contains("--gpu-layers"));
        assert!(args(Some(0)).contains("--gpu-layers 0"));
    }
}
