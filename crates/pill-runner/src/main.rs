// SPDX-License-Identifier: MIT
//! Pill runner: build a Rust wasm32-wasip1 pill and enforce the size barrier
//! (<= 122,880 bytes) plus the WASM magic header.

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};

/// Hard size barrier for one pill.
pub const MAX_PILL_BYTES: usize = 122_880;
const WASM_MAGIC: &[u8; 4] = b"\0asm";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PillReport {
    pub path: PathBuf,
    pub bytes: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PillError {
    Missing(String),
    NotWasm(String),
    TooLarge { bytes: usize, max: usize },
}

impl std::fmt::Display for PillError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            PillError::Missing(p) => write!(f, "pill not found: {p}"),
            PillError::NotWasm(p) => write!(f, "not a WASM binary (bad magic): {p}"),
            PillError::TooLarge { bytes, max } => {
                write!(f, "pill is {bytes} bytes, over the {max} byte barrier")
            }
        }
    }
}

impl std::error::Error for PillError {}

/// Verify one pill file against the size barrier and WASM magic.
pub fn verify_pill(path: &Path) -> Result<PillReport, PillError> {
    let meta = fs::metadata(path).map_err(|_| PillError::Missing(path.display().to_string()))?;
    let bytes = meta.len() as usize;
    if bytes > MAX_PILL_BYTES {
        return Err(PillError::TooLarge {
            bytes,
            max: MAX_PILL_BYTES,
        });
    }
    let head = fs::read(path).map_err(|_| PillError::Missing(path.display().to_string()))?;
    if head.len() < 4 || &head[..4] != WASM_MAGIC {
        return Err(PillError::NotWasm(path.display().to_string()));
    }
    Ok(PillReport {
        path: path.to_path_buf(),
        bytes,
    })
}

/// Map a crate name to its wasm file name (cargo replaces `-` with `_`).
pub fn wasm_artifact_name(crate_name: &str) -> String {
    format!("{}.wasm", crate_name.replace('-', "_"))
}

fn target_dir() -> PathBuf {
    env::var_os("CARGO_TARGET_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("target"))
}

/// Build a library crate for wasm32-wasip1 in release mode and verify the pill.
pub fn build_pill(crate_name: &str, target: &str) -> Result<PillReport, String> {
    let status = Command::new("cargo")
        .args([
            "build",
            "-p",
            crate_name,
            "--lib",
            "--release",
            "--target",
            target,
        ])
        .status()
        .map_err(|e| format!("failed to run cargo: {e}"))?;
    if !status.success() {
        return Err(format!("cargo build failed for {crate_name} ({target})"));
    }
    let artifact = target_dir()
        .join(target)
        .join("release")
        .join(wasm_artifact_name(crate_name));
    verify_pill(&artifact).map_err(|e| e.to_string())
}

fn usage() -> &'static str {
    "usage:\n  pill-runner verify <path>\n  pill-runner build <crate> [--target wasm32-wasip1]"
}

fn run(args: &[String]) -> Result<(), String> {
    match args.first().map(String::as_str) {
        Some("verify") => {
            let path = args.get(1).ok_or_else(|| usage().to_string())?;
            let report = verify_pill(Path::new(path)).map_err(|e| e.to_string())?;
            println!(
                "PILL_OK {} {} bytes (barrier {MAX_PILL_BYTES})",
                report.path.display(),
                report.bytes
            );
            Ok(())
        }
        Some("build") => {
            let crate_name = args.get(1).ok_or_else(|| usage().to_string())?;
            let mut target = "wasm32-wasip1".to_string();
            let mut i = 2;
            while i < args.len() {
                if args[i] == "--target" {
                    target = args
                        .get(i + 1)
                        .ok_or_else(|| usage().to_string())?
                        .clone();
                    i += 2;
                } else {
                    return Err(usage().to_string());
                }
            }
            let report = build_pill(crate_name, &target)?;
            println!(
                "PILL_OK {} {} bytes (barrier {MAX_PILL_BYTES})",
                report.path.display(),
                report.bytes
            );
            Ok(())
        }
        _ => Err(usage().to_string()),
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    match run(&args) {
        Ok(()) => ExitCode::SUCCESS,
        Err(msg) => {
            eprintln!("pill-runner: {msg}");
            ExitCode::from(1)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_file(name: &str, bytes: &[u8]) -> PathBuf {
        let dir = env::temp_dir().join(format!("pill-runner-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(name);
        fs::write(&path, bytes).unwrap();
        path
    }

    #[test]
    fn accepts_small_wasm() {
        let p = temp_file("ok.wasm", b"\0asm\x01\0\0\0");
        let r = verify_pill(&p).unwrap();
        assert_eq!(r.bytes, 8);
        assert!(r.bytes <= MAX_PILL_BYTES);
    }

    #[test]
    fn rejects_bad_magic() {
        let p = temp_file("bad.wasm", b"not wasm");
        assert!(matches!(verify_pill(&p), Err(PillError::NotWasm(_))));
    }

    #[test]
    fn rejects_oversized_pill() {
        let mut blob = Vec::with_capacity(MAX_PILL_BYTES + 8);
        blob.extend_from_slice(b"\0asm");
        blob.resize(MAX_PILL_BYTES + 1, 0);
        let p = temp_file("big.wasm", &blob);
        assert!(matches!(
            verify_pill(&p),
            Err(PillError::TooLarge { bytes, max })
                if bytes == MAX_PILL_BYTES + 1 && max == MAX_PILL_BYTES
        ));
    }

    #[test]
    fn accepts_exact_barrier() {
        let mut blob = Vec::with_capacity(MAX_PILL_BYTES);
        blob.extend_from_slice(b"\0asm");
        blob.resize(MAX_PILL_BYTES, 0);
        let p = temp_file("exact.wasm", &blob);
        assert_eq!(verify_pill(&p).unwrap().bytes, MAX_PILL_BYTES);
    }

    #[test]
    fn rejects_missing_file() {
        let missing = env::temp_dir().join("pill-runner-does-not-exist.wasm");
        assert!(matches!(verify_pill(&missing), Err(PillError::Missing(_))));
    }

    #[test]
    fn artifact_name_uses_underscores() {
        assert_eq!(wasm_artifact_name("camelot-sonus"), "camelot_sonus.wasm");
    }
}
