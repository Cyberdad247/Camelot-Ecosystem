//! Builds llama-server from the pinned llama.cpp commit.

use std::path::{Path, PathBuf};
use std::process::Command;

use anyhow::{ensure, Context, Result};

use crate::pins::{LLAMA_COMMIT, LLAMA_REPO};

/// `-DGGML_NATIVE` stays at its default (on): the build is for this computer only.
const CMAKE_OPTIONS: [&str; 8] = [
    "-DCMAKE_BUILD_TYPE=Release",
    "-DBUILD_SHARED_LIBS=OFF",
    "-DLLAMA_BUILD_TESTS=OFF",
    "-DLLAMA_BUILD_EXAMPLES=OFF",
    "-DLLAMA_BUILD_APP=OFF",
    // The server only listens on this computer, so it needs no TLS.
    "-DLLAMA_OPENSSL=OFF",
    // The web chat page would be downloaded during the build. Bifrost does not use it.
    "-DLLAMA_BUILD_UI=OFF",
    "-DLLAMA_USE_PREBUILT_UI=OFF",
];

/// Gets the source and compiles it. `vulkan` turns GPU support on.
pub fn build(source: &Path, vulkan: bool) -> Result<PathBuf> {
    checkout(source)?;
    let gpu = if vulkan { "ON" } else { "OFF" };
    run(Command::new("cmake")
        .current_dir(source)
        .args(["-S", ".", "-B", "build"])
        .args(CMAKE_OPTIONS)
        .arg(format!("-DGGML_VULKAN={gpu}")))?;
    run(Command::new("cmake").current_dir(source).args([
        "--build",
        "build",
        "--config",
        "Release",
        "--parallel",
        "--target",
        "llama-server",
    ]))?;
    server_binary(source)
}

/// Git checks every file against the commit hash, so a changed download fails here.
fn checkout(source: &Path) -> Result<()> {
    std::fs::create_dir_all(source)?;
    let git = || {
        let mut command = Command::new("git");
        command.current_dir(source);
        command
    };
    run(git().args(["init", "--quiet"]))?;
    run(git().args(["fetch", "--depth", "1", LLAMA_REPO, LLAMA_COMMIT]))?;
    run(git().args(["checkout", "--quiet", "--force", "--detach", LLAMA_COMMIT]))
}

fn run(command: &mut Command) -> Result<()> {
    let name = command.get_program().to_string_lossy().into_owned();
    let status = command
        .status()
        .with_context(|| format!("could not start {name}; is it installed?"))?;
    ensure!(status.success(), "{name} failed ({status})");
    Ok(())
}

/// Visual Studio puts programs in `bin/Release`, other build tools in `bin`.
pub fn server_binary(source: &Path) -> Result<PathBuf> {
    let name = format!("llama-server{}", std::env::consts::EXE_SUFFIX);
    ["build/bin/Release", "build/bin"]
        .iter()
        .map(|dir| source.join(dir).join(&name))
        .find(|path| path.is_file())
        .with_context(|| format!("no llama-server in {}; run `build` first", source.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_server_in_either_folder() {
        let dir = tempfile::tempdir().unwrap();
        assert!(server_binary(dir.path()).is_err());
        let name = format!("llama-server{}", std::env::consts::EXE_SUFFIX);
        for folder in ["build/bin", "build/bin/Release"] {
            let path = dir.path().join(folder).join(&name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, "").unwrap();
            assert_eq!(server_binary(dir.path()).unwrap(), path);
        }
    }

    #[test]
    fn a_failed_step_is_an_error() {
        let error = run(Command::new("git").arg("no-such-command")).unwrap_err();
        assert!(error.to_string().contains("git failed"));
        let error = run(&mut Command::new("camelot-no-such-program")).unwrap_err();
        assert!(error.to_string().contains("is it installed?"));
    }
}
