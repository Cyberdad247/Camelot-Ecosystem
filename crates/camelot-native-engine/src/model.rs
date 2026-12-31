//! Downloads the pinned model and refuses any file whose hash differs.

use std::fs::File;
use std::io::{self, Read, Write};
use std::path::Path;

use anyhow::{ensure, Context, Result};
use sha2::{Digest, Sha256};

use crate::pins::ModelPin;

/// Makes sure the pinned model is at `path`, downloading it if it is missing.
pub fn fetch(pin: &ModelPin, path: &Path) -> Result<()> {
    if path.exists() {
        return verify(pin, path);
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let part = path.with_extension("part");
    println!("Downloading {} ({} MB)", pin.file, pin.bytes / 1_000_000);
    download(pin.url, &part)?;
    if let Err(error) = verify(pin, &part) {
        std::fs::remove_file(&part)?;
        return Err(error);
    }
    std::fs::rename(&part, path)?;
    Ok(())
}

fn download(url: &str, part: &Path) -> Result<()> {
    let client = reqwest::blocking::Client::builder().timeout(None).build()?;
    let mut response = client.get(url).send()?.error_for_status()?;
    let mut file = File::create(part)?;
    response.copy_to(&mut file).context("download stopped")?;
    file.flush()?;
    Ok(())
}

/// Checks the size first, because it is quick, then the hash.
pub fn verify(pin: &ModelPin, path: &Path) -> Result<()> {
    let file = File::open(path)
        .with_context(|| format!("no model at {}; run `fetch` first", path.display()))?;
    let bytes = file.metadata()?.len();
    ensure!(
        bytes == pin.bytes,
        "{} is {bytes} bytes, expected {}",
        path.display(),
        pin.bytes
    );
    let actual = sha256(file)?;
    ensure!(
        actual == pin.sha256,
        "{} has SHA-256 {actual}, expected {}",
        path.display(),
        pin.sha256
    );
    Ok(())
}

fn sha256(mut reader: impl Read) -> io::Result<String> {
    let mut hasher = Sha256::new();
    io::copy(&mut reader, &mut hasher)?;
    Ok(format!("{:x}", hasher.finalize()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const PIN: ModelPin = ModelPin {
        alias: "test",
        file: "abc.gguf",
        url: "http://127.0.0.1:9/never-used",
        bytes: 3,
        sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    };

    fn check(content: &str) -> Result<()> {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(PIN.file);
        std::fs::write(&path, content).unwrap();
        fetch(&PIN, &path)
    }

    #[test]
    fn accepts_the_pinned_file_without_downloading() {
        check("abc").unwrap();
    }

    #[test]
    fn refuses_a_changed_file() {
        assert!(check("abd").unwrap_err().to_string().contains("SHA-256"));
        assert!(check("abcd").unwrap_err().to_string().contains("4 bytes"));
    }

    #[test]
    fn refuses_a_missing_file() {
        let dir = tempfile::tempdir().unwrap();
        let error = verify(&PIN, &dir.path().join("none")).unwrap_err();
        assert!(error.to_string().contains("run `fetch` first"));
    }
}
