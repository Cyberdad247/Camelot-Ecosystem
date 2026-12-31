//! The API key Bifrost must send. Made on first use and never printed.

use std::fs::OpenOptions;
use std::io::Write;
use std::path::Path;

use anyhow::{ensure, Context, Result};

const KEY_BYTES: usize = 32;

/// Reads the key, creating a random one first if there is none.
pub fn ensure_key(path: &Path) -> Result<String> {
    if !path.exists() {
        create(path)?;
    }
    let key = std::fs::read_to_string(path)
        .with_context(|| format!("reading {}", path.display()))?
        .trim()
        .to_owned();
    let is_valid = key.len() == KEY_BYTES * 2 && key.bytes().all(|b| b.is_ascii_hexdigit());
    ensure!(
        is_valid,
        "{} is not a key this tool made; delete it to get a new one",
        path.display()
    );
    Ok(key)
}

fn create(path: &Path) -> Result<()> {
    let mut bytes = [0_u8; KEY_BYTES];
    getrandom::getrandom(&mut bytes).context("no random numbers available")?;
    let key = bytes
        .iter()
        .fold(String::new(), |hex, b| hex + &format!("{b:02x}"));
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options
        .open(path)
        .with_context(|| format!("creating {}", path.display()))?;
    writeln!(file, "{key}")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn makes_one_private_key_and_keeps_it() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("new/api-key");
        let first = ensure_key(&path).unwrap();
        assert_eq!(first.len(), 64);
        assert_eq!(ensure_key(&path).unwrap(), first);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
    }

    #[test]
    fn two_keys_differ() {
        let dir = tempfile::tempdir().unwrap();
        let a = ensure_key(&dir.path().join("a")).unwrap();
        let b = ensure_key(&dir.path().join("b")).unwrap();
        assert_ne!(a, b);
    }

    #[test]
    fn refuses_an_empty_or_weak_key_file() {
        let dir = tempfile::tempdir().unwrap();
        for weak in ["", "\n", "password", "# comment"] {
            let path = dir.path().join("api-key");
            std::fs::write(&path, weak).unwrap();
            assert!(ensure_key(&path).is_err(), "{weak:?}");
        }
    }
}
