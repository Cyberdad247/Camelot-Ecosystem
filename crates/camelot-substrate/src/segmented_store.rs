//! Segmented File Log Store with O(1) Segment Lookup (v0.5 Cliff 6)
//! =================================================================

use crate::log::LogEntry;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SegmentMeta {
    pub file: String,
    pub first_seq: u64,
    pub last_seq: i64,
    pub last_hash: String,
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SegmentIndex {
    pub segments: Vec<SegmentMeta>,
}

pub struct SegmentedFileLogStore {
    root: PathBuf,
    segment_size: u64,
    index: SegmentIndex,
}

impl SegmentedFileLogStore {
    pub fn open<P: AsRef<Path>>(root: P, segment_size: u64) -> Result<Self, String> {
        let root_buf = root.as_ref().to_path_buf();
        fs::create_dir_all(&root_buf).map_err(|e| e.to_string())?;
        let index_path = root_buf.join("index.json");
        let index = if index_path.exists() {
            let raw = fs::read_to_string(&index_path).map_err(|e| e.to_string())?;
            serde_json::from_str(&raw).map_err(|e| e.to_string())?
        } else {
            SegmentIndex::default()
        };
        Ok(Self {
            root: root_buf,
            segment_size: segment_size.max(1),
            index,
        })
    }

    pub fn segment_count(&self) -> usize {
        self.index.segments.len()
    }

    fn save_index(&self) -> Result<(), String> {
        let json = serde_json::to_string_pretty(&self.index).map_err(|e| e.to_string())?;
        fs::write(self.root.join("index.json"), format!("{}\n", json)).map_err(|e| e.to_string())
    }

    fn ensure_current_segment_idx(&mut self) -> Result<usize, String> {
        let need_new = match self.index.segments.last() {
            None => true,
            Some(cur) => {
                cur.last_seq >= 0 && ((cur.last_seq as u64) - cur.first_seq + 1) >= self.segment_size
            }
        };
        if need_new {
            let idx = self.index.segments.len();
            let (first_seq, last_seq, last_hash) = match self.index.segments.last() {
                None => (0, -1, String::new()),
                Some(prev) => ((prev.last_seq + 1) as u64, prev.last_seq, prev.last_hash.clone()),
            };
            self.index.segments.push(SegmentMeta {
                file: format!("seg-{:04}.jsonl", idx),
                first_seq,
                last_seq,
                last_hash,
            });
            self.save_index()?;
        }
        Ok(self.index.segments.len() - 1)
    }

    pub fn append(&mut self, entry: &LogEntry) -> Result<(), String> {
        let idx = self.ensure_current_segment_idx()?;
        let seg = &self.index.segments[idx];
        if seg.last_seq >= 0 && entry.seq != (seg.last_seq as u64) + 1 {
            return Err(format!(
                "seq {} != expected {}",
                entry.seq,
                seg.last_seq + 1
            ));
        }
        if seg.last_seq >= 0 && entry.prev_hash != seg.last_hash {
            return Err(format!("prev_hash mismatch at seq {}", entry.seq));
        }

        let seg_path = self.root.join(&seg.file);
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&seg_path)
            .map_err(|e| e.to_string())?;
        let line = serde_json::to_string(entry).map_err(|e| e.to_string())?;
        writeln!(file, "{}", line).map_err(|e| e.to_string())?;

        self.index.segments[idx].last_seq = entry.seq as i64;
        self.index.segments[idx].last_hash = entry.entry_hash.clone();
        self.save_index()
    }

    pub fn read_all(&self) -> Result<Vec<LogEntry>, String> {
        let mut out = Vec::new();
        for seg in &self.index.segments {
            let path = self.root.join(&seg.file);
            if !path.exists() {
                continue;
            }
            let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
            for line in content.lines() {
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    let entry: LogEntry =
                        serde_json::from_str(trimmed).map_err(|e| e.to_string())?;
                    out.push(entry);
                }
            }
        }
        Ok(out)
    }

    pub fn head(&self) -> Result<Option<LogEntry>, String> {
        let Some(cur) = self.index.segments.last() else {
            return Ok(None);
        };
        if cur.last_seq < 0 {
            return Ok(None);
        }
        let path = self.root.join(&cur.file);
        let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
        let Some(last_line) = content.lines().rev().find(|l| !l.trim().is_empty()) else {
            return Ok(None);
        };
        let entry: LogEntry = serde_json::from_str(last_line).map_err(|e| e.to_string())?;
        Ok(Some(entry))
    }

    pub fn read_range(&self, first_seq: u64, last_seq: u64) -> Result<Vec<LogEntry>, String> {
        let mut out = Vec::new();
        for seg in &self.index.segments {
            if seg.last_seq < first_seq as i64 {
                continue;
            }
            if seg.first_seq > last_seq {
                break;
            }
            let path = self.root.join(&seg.file);
            if !path.exists() {
                continue;
            }
            let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
            for line in content.lines() {
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let entry: LogEntry = serde_json::from_str(trimmed).map_err(|e| e.to_string())?;
                if entry.seq >= first_seq && entry.seq <= last_seq {
                    out.push(entry);
                }
            }
        }
        Ok(out)
    }
}
