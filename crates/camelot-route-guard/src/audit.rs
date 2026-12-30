// SPDX-License-Identifier: MIT

//! Find secrets that should not be in source: built-in fallbacks and pasted-in keys.
//!
//! Findings carry a place and a name, never the value, so the output is safe in CI logs.
//! A pasted-in key may be test data copied from another project. Check where the file came
//! from before treating it as a leak.
//!
//! To accept a line, such as a made-up key in a test, put `route-guard: ok` in a comment on
//! it. The marker shows up in review, so accepting one is a visible decision.

use std::fmt;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Kind {
    /// A secret read from the environment with a hard-coded default.
    Fallback(String),
    /// Text in the format of a real provider key.
    Key(&'static str),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Finding {
    pub path: PathBuf,
    pub line: usize,
    pub kind: Kind,
}

impl fmt::Display for Finding {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}:{}: ", self.path.display(), self.line)?;
        match &self.kind {
            Kind::Fallback(name) => write!(f, "{name} has a built-in fallback value"),
            Kind::Key(who) => write!(f, "looks like a {who} key"),
        }
    }
}

const SKIP_DIRS: &[&str] = &[
    ".git",
    ".venv",
    "node_modules",
    "target",
    "dist",
    "tests",
    "test",
    "__tests__",
    "testdata",
    "99_ARCHIVE",
    "99_HISTORY",
];
/// Accepts a line on purpose.
const ACCEPT: &str = "route-guard: ok";
const MAX_FILE: u64 = 8 * 1024 * 1024;

/// (prefix, characters that must follow, issuer). Longer prefixes come first.
const KEYS: &[(&str, usize, &str)] = &[
    ("sk-ant-", 30, "Anthropic"),
    ("sk-or-v1-", 40, "OpenRouter"),
    ("sk-proj-", 40, "OpenAI"),
    ("sk-", 40, "OpenAI-style"),
    ("github_pat_", 60, "GitHub"),
    ("ghp_", 36, "GitHub"),
    ("gsk_", 40, "Groq"),
    ("AIza", 35, "Google"),
];

fn is_secret_name(name: &str) -> bool {
    let shaped = name.len() > 3
        && name
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_');
    let secret = [
        "SECRET",
        "PASSWORD",
        "PASSWD",
        "TOKEN",
        "API_KEY",
        "PRIVATE_KEY",
    ]
    .iter()
    .any(|w| name.contains(w))
        || name.ends_with("_PASS");
    // MODAL_SECRET_NAME, TOKEN_FILE and MAX_TOKENS are about secrets without being one.
    let about = [
        "_NAME", "_FILE", "_PATH", "_URL", "_HEADER", "_LIMIT", "_TTL", "TOKENS",
    ]
    .iter()
    .any(|w| name.ends_with(w));
    shaped && secret && !about
}

/// The quoted text at the start of `s`, after spaces, and what follows it.
fn quoted(s: &str) -> Option<(&str, &str)> {
    let s = s.trim_start();
    let q = s.chars().next().filter(|c| matches!(c, '"' | '\'' | '`'))?;
    let end = s[1..].find(q)? + 1;
    Some((&s[1..end], &s[end + 1..]))
}

fn fallback(line: &str) -> Option<String> {
    let real = |v: &str| v.len() >= 3 && !v.contains("${");
    // Python: os.environ.get("NAME", "value") and os.getenv("NAME", "value")
    for call in ["environ.get(", "getenv(", "environ.setdefault("] {
        for (i, _) in line.match_indices(call) {
            if let Some((name, rest)) = quoted(&line[i + call.len()..]) {
                let value = rest.trim_start().strip_prefix(',').and_then(quoted);
                if is_secret_name(name) && value.is_some_and(|(v, _)| real(v)) {
                    return Some(name.to_owned());
                }
            }
        }
    }
    // Rust: env::var("NAME").unwrap_or_else(|_| "value".into())
    for (i, m) in line.match_indices("env::var(") {
        if let Some((name, rest)) = quoted(&line[i + m.len()..]) {
            let value = rest.find("unwrap_or").and_then(|j| {
                let r = &rest[j..];
                r.find('"').and_then(|k| quoted(&r[k..]))
            });
            if is_secret_name(name) && value.is_some_and(|(v, _)| real(v)) {
                return Some(name.to_owned());
            }
        }
    }
    // TypeScript and JavaScript: process.env.NAME || "value"
    for (i, m) in line.match_indices("process.env.") {
        let rest = &line[i + m.len()..];
        let end = rest
            .find(|c: char| !c.is_ascii_alphanumeric() && c != '_')
            .unwrap_or(rest.len());
        let after = rest[end..].trim_start();
        let value = after
            .strip_prefix("||")
            .or_else(|| after.strip_prefix("??"))
            .and_then(quoted);
        if is_secret_name(&rest[..end]) && value.is_some_and(|(v, _)| real(v)) {
            return Some(rest[..end].to_owned());
        }
    }
    None
}

fn key(line: &str) -> Option<&'static str> {
    for (prefix, need, who) in KEYS {
        for (i, _) in line.match_indices(prefix) {
            // "fix-task-db-..." contains "sk-", so the key has to start a word.
            if line[..i].ends_with(|c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
                continue;
            }
            // Only branded prefixes have dashes inside the key itself.
            let dashes = prefix.len() > 3;
            let body: String = line[i + prefix.len()..]
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || (dashes && matches!(c, '-' | '_')))
                .collect();
            let mut distinct: Vec<char> = body.chars().collect();
            distinct.sort_unstable();
            distinct.dedup();
            let mixed = body.bytes().any(|b| b.is_ascii_digit())
                && body.bytes().any(|b| b.is_ascii_alphabetic());
            if body.len() >= *need && mixed && distinct.len() >= 12 {
                return Some(who);
            }
        }
    }
    None
}

/// Check one file's text.
pub fn scan_text(path: &Path, text: &str) -> Vec<Finding> {
    let mut found = Vec::new();
    for (n, line) in text.lines().enumerate() {
        if line.contains(ACCEPT) {
            continue;
        }
        let mut add = |kind| {
            found.push(Finding {
                path: path.to_owned(),
                line: n + 1,
                kind,
            })
        };
        if let Some(name) = fallback(line) {
            add(Kind::Fallback(name));
        }
        if let Some(who) = key(line) {
            add(Kind::Key(who));
        }
    }
    found
}

/// Check every text file under `root`, in a stable order. Links are not followed.
pub fn scan(root: &Path) -> io::Result<Vec<Finding>> {
    let mut found = Vec::new();
    if fs::metadata(root)?.is_file() {
        found = scan_text(root, &String::from_utf8_lossy(&fs::read(root)?));
        return Ok(found);
    }
    let mut dirs = vec![root.to_owned()];
    while let Some(dir) = dirs.pop() {
        for entry in fs::read_dir(&dir)? {
            let entry = entry?;
            let (kind, path) = (entry.file_type()?, entry.path());
            if kind.is_dir() {
                if !SKIP_DIRS.iter().any(|s| entry.file_name() == *s) {
                    dirs.push(path);
                }
            } else if kind.is_file() && entry.metadata()?.len() <= MAX_FILE {
                let bytes = fs::read(&path)?;
                if !bytes.iter().take(1024).any(|b| *b == 0) {
                    let shown = path.strip_prefix(root).unwrap_or(&path);
                    found.extend(scan_text(shown, &String::from_utf8_lossy(&bytes)));
                }
            }
        }
    }
    found.sort_by(|a, b| (&a.path, a.line).cmp(&(&b.path, b.line)));
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_fallbacks_in_each_language() {
        for (line, name) in [
            (r#"k = os.environ.get("QR_SECRET", "abc123")"#, "QR_SECRET"), // route-guard: ok
            (
                r#"k = os.getenv('REDIS_PASSWORD', 'hunter2').encode()"#, // route-guard: ok
                "REDIS_PASSWORD",
            ),
            (
                r#"let k = std::env::var("X_API_KEY").unwrap_or_else(|_| "admin".into());"#, // route-guard: ok
                "X_API_KEY",
            ),
            (
                r#"const p = process.env.SMS_PASS || 'abc123';"#, // route-guard: ok
                "SMS_PASS",
            ),
            (
                r#"const k = process.env.GW_TOKEN ?? "dev-token";"#, // route-guard: ok
                "GW_TOKEN",
            ),
        ] {
            assert_eq!(fallback(line).as_deref(), Some(name), "{line}");
        }
    }

    #[test]
    fn leaves_safe_lines_alone() {
        for line in [
            r#"k = os.environ.get("QR_SECRET", "")"#,
            r#"k = os.environ["QR_SECRET"]"#,
            r#"n = os.getenv("MODAL_SECRET_NAME", "my-secrets")"#,
            r#"n = os.getenv("MAX_TOKENS", "4096")"#,
            r#"u = os.getenv("API_KEY_URL", "https://example.com")"#,
            r#"let k = std::env::var("X_API_KEY").unwrap_or_default();"#,
            r#"const k = process.env.GW_TOKEN || """#,
        ] {
            assert_eq!(fallback(line), None, "{line}");
        }
    }

    #[test]
    fn finds_keys_but_not_lookalikes() {
        // Built here so this file does not trip its own check.
        let body = "a1B2c3D4e5F6g7H8".repeat(3);
        assert_eq!(
            key(&format!("key: \"{}-{body}\"", "sk")),
            Some("OpenAI-style")
        );
        assert_eq!(key(&format!("{}_{}", "ghp", &body[..36])), Some("GitHub"));
        for line in [
            "git branch -D fix-task-db-sql-injection-in-the-reporting-module-12345".to_owned(),
            format!("{}-{}", "sk", "x".repeat(48)),
            format!("{}-short1", "sk"),
        ] {
            assert_eq!(key(&line), None, "{line}");
        }
    }

    #[test]
    fn accepted_lines_are_skipped() {
        let line = "os.getenv(\"A_SECRET\", \"hunter2\")  # route-guard: ok";
        assert!(scan_text(Path::new("a.py"), line).is_empty());
    }

    #[test]
    fn output_never_contains_the_value() {
        let f = scan_text(Path::new("a.py"), "os.getenv(\"A_SECRET\", \"hunter2\")"); // route-guard: ok
        assert_eq!(
            f[0].to_string(),
            "a.py:1: A_SECRET has a built-in fallback value"
        );
    }
}
