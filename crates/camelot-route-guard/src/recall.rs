// SPDX-License-Identifier: MIT

//! Shorten long tool output without losing it.
//!
//! The model sees the start, the end and any lines that look like errors, plus a marker with
//! an id. Expose [`Store::recall`] to it as a tool and it can fetch the hidden lines.
//!
//! Two rules keep this safe for coding agents:
//! - File reads and failed calls are never touched. An agent that edits a file it has only
//!   partly seen will damage it.
//! - Text is only shortened if the original was stored, so nothing is ever thrown away.
//!
//! Originals stay in memory and are never written to disk, because tool output often holds
//! secrets. Use one [`Store`] per session: ids are guessable, so a shared store would let
//! one session read another's output.

use std::collections::VecDeque;
use std::fmt::Write as _;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    /// The contents of a file. Always passed through whole.
    FileRead,
    /// A call that failed. Always passed through whole.
    Failed,
    /// Anything else: searches, listings, logs, builds, diffs.
    Output,
}

impl Source {
    /// Classify a tool by name. Unknown tools count as [`Source::Output`].
    pub fn from_tool(name: &str, failed: bool) -> Self {
        if failed {
            return Self::Failed;
        }
        let n = name.to_ascii_lowercase();
        let reads = [
            "read",
            "view",
            "cat",
            "open_file",
            "get_file",
            "notebookread",
        ];
        if reads.iter().any(|r| n == *r)
            || n.contains("read_file")
            || n.contains("view_file")
            || n.contains("readfile")
        {
            Self::FileRead
        } else {
            Self::Output
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct RecallConfig {
    /// Output with this many lines or fewer is left alone.
    pub min_lines: usize,
    pub head: usize,
    pub tail: usize,
    /// Most error-like lines to keep from the hidden middle.
    pub keep_errors: usize,
    pub max_entries: usize,
    pub max_bytes: usize,
    pub ttl: Duration,
}

impl Default for RecallConfig {
    fn default() -> Self {
        Self {
            min_lines: 120,
            head: 60,
            tail: 40,
            keep_errors: 20,
            max_entries: 256,
            max_bytes: 32 * 1024 * 1024,
            ttl: Duration::from_secs(3600),
        }
    }
}

#[derive(Debug)]
struct Entry {
    id: u64,
    text: String,
    stored: Instant,
}

#[derive(Debug, Default)]
pub struct Store {
    cfg: RecallConfig,
    entries: VecDeque<Entry>,
    bytes: usize,
    next: u64,
}

fn looks_like_error(line: &str) -> bool {
    let l = line.to_ascii_lowercase();
    [
        "error",
        "failed",
        "failure",
        "panic",
        "exception",
        "fatal",
        "traceback",
    ]
    .iter()
    .any(|w| l.contains(w))
}

impl Store {
    pub fn new(cfg: RecallConfig) -> Self {
        Self {
            cfg,
            ..Self::default()
        }
    }

    /// Returns the text to show the model: shorter if that helps, otherwise unchanged.
    pub fn shorten(&mut self, text: &str, source: Source, now: Instant) -> String {
        let lines: Vec<&str> = text.lines().collect();
        let (head, tail) = (self.cfg.head, self.cfg.tail);
        if source != Source::Output
            || lines.len() <= self.cfg.min_lines
            || head + tail >= lines.len()
            || text.len() > self.cfg.max_bytes
            || self.cfg.max_entries == 0
        {
            return text.to_owned();
        }

        let id = self.next;
        let last = lines.len() - tail;
        let mut out = String::with_capacity(text.len() / 2);
        for l in &lines[..head] {
            let _ = writeln!(out, "{l}");
        }
        let _ = writeln!(
            out,
            "[lines {}-{last} of {} hidden. To see them, call recall with id \"r{id}\"]",
            head + 1,
            lines.len()
        );
        for (i, l) in lines[head..last]
            .iter()
            .enumerate()
            .filter(|(_, l)| looks_like_error(l))
            .take(self.cfg.keep_errors)
        {
            let _ = writeln!(out, "[line {}] {l}", head + 1 + i);
        }
        for l in &lines[last..] {
            let _ = writeln!(out, "{l}");
        }
        if !text.ends_with('\n') {
            out.pop();
        }
        if out.len() >= text.len() {
            return text.to_owned();
        }

        self.drop_expired(now);
        while self.entries.len() >= self.cfg.max_entries
            || self.bytes + text.len() > self.cfg.max_bytes
        {
            self.drop_oldest();
        }
        self.bytes += text.len();
        self.next += 1;
        self.entries.push_back(Entry {
            id,
            text: text.to_owned(),
            stored: now,
        });
        out
    }

    /// Lines `from..=to` of a stored original, counting from 1. `None` once it has expired
    /// or was never stored: tell the model to run the command again.
    pub fn recall(&mut self, id: &str, from: usize, to: usize, now: Instant) -> Option<String> {
        self.drop_expired(now);
        let id: u64 = id.strip_prefix('r')?.parse().ok()?;
        let text = &self.entries.iter().find(|e| e.id == id)?.text;
        let from = from.max(1);
        Some(
            text.lines()
                .skip(from - 1)
                .take(to.saturating_add(1).saturating_sub(from))
                .collect::<Vec<_>>()
                .join("\n"),
        )
    }

    fn drop_oldest(&mut self) {
        if let Some(e) = self.entries.pop_front() {
            self.bytes -= e.text.len();
        }
    }

    fn drop_expired(&mut self, now: Instant) {
        while self
            .entries
            .front()
            .is_some_and(|e| now.saturating_duration_since(e.stored) >= self.cfg.ttl)
        {
            self.drop_oldest();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(n: usize) -> String {
        (1..=n).fold(String::new(), |mut s, i| {
            let _ = writeln!(s, "line {i} é some ordinary output");
            s
        })
    }

    #[test]
    fn hidden_lines_come_back_exactly() {
        let (mut s, t, src) = (Store::default(), Instant::now(), text(1000));
        let short = s.shorten(&src, Source::Output, t);
        assert!(short.len() < src.len() / 5);
        assert!(short.contains("[lines 61-960 of 1000 hidden."), "{short}");
        assert!(short.starts_with("line 1 ") && short.contains("\nline 1000 "));
        let back = s.recall("r0", 61, 960, t).unwrap();
        assert_eq!(
            back.lines().collect::<Vec<_>>(),
            src.lines().collect::<Vec<_>>()[60..960]
        );
        assert_eq!(s.recall("r0", 1, usize::MAX, t).unwrap(), src.trim_end());
        assert_eq!(s.recall("r0", 5, 4, t).unwrap(), "");
    }

    #[test]
    fn file_reads_and_failures_are_untouched() {
        let (mut s, t, src) = (Store::default(), Instant::now(), text(5000));
        assert_eq!(s.shorten(&src, Source::FileRead, t), src);
        assert_eq!(s.shorten(&src, Source::Failed, t), src);
        assert!(s.entries.is_empty());
        for name in ["Read", "read_file", "mcp__fs__read_file", "view", "cat"] {
            assert_eq!(Source::from_tool(name, false), Source::FileRead, "{name}");
        }
        for name in ["Bash", "grep", "thread_list", "spread"] {
            assert_eq!(Source::from_tool(name, false), Source::Output, "{name}");
        }
        assert_eq!(Source::from_tool("Bash", true), Source::Failed);
    }

    #[test]
    fn errors_in_the_middle_stay_visible() {
        let (mut s, t) = (Store::default(), Instant::now());
        let src = text(1000).replace("line 500 é", "ERROR 500 é");
        let short = s.shorten(&src, Source::Output, t);
        assert!(short.contains("[line 500] ERROR 500 é"), "{short}");
    }

    #[test]
    fn never_longer_and_never_lossy() {
        let t = Instant::now();
        let mut s = Store::default();
        assert_eq!(s.shorten(&text(120), Source::Output, t), text(120));
        let tiny = "x\n".repeat(121);
        assert_eq!(s.shorten(&tiny, Source::Output, t), tiny);
        // Too big to store, so it must come through whole.
        let mut small = Store::new(RecallConfig {
            max_bytes: 1000,
            ..RecallConfig::default()
        });
        assert_eq!(small.shorten(&text(1000), Source::Output, t), text(1000));
    }

    #[test]
    fn limits_hold_and_old_entries_go_first() {
        let t = Instant::now();
        let mut s = Store::new(RecallConfig {
            max_entries: 2,
            ..RecallConfig::default()
        });
        for _ in 0..3 {
            s.shorten(&text(500), Source::Output, t);
        }
        assert!(s.recall("r0", 1, 1, t).is_none());
        assert!(s.recall("r2", 1, 1, t).is_some());
        assert_eq!(s.bytes, 2 * text(500).len());
        assert!(s
            .recall("r2", 1, 1, t + Duration::from_secs(3600))
            .is_none());
        assert_eq!((s.bytes, s.entries.len()), (0, 0));
        for bad in ["", "r", "2", "r-1", "rx"] {
            assert!(s.recall(bad, 1, 1, t).is_none());
        }
    }
}
