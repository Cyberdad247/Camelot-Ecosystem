//! Monotonic Epoch Tracker for Kernel State Transitions (vMAX 3.1)
//! ================================================================
//! Provides both lightweight in-memory tracking (`EpochTracker::new`) and
//! crash-safe SQLite-persisted monotonic fencing (`EpochTracker::open`) so
//! `authorityEpoch` survives restarts and fences stale leases.

use rusqlite::{params, Connection, Result as SqlResult};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct EpochTracker {
    #[serde(skip)]
    current_epoch: AtomicU64,
    #[serde(skip)]
    db_path: Option<PathBuf>,
    #[serde(skip)]
    conn: Option<Mutex<Connection>>,
}

impl EpochTracker {
    /// Creates an in-memory monotonic tracker (for ephemeral unit tests).
    pub fn new(initial: u64) -> Self {
        Self {
            current_epoch: AtomicU64::new(initial),
            db_path: None,
            conn: None,
        }
    }

    /// Opens or initializes a durable SQLite-backed monotonic `authorityEpoch`.
    /// On restart, resumes from `max(stored_epoch, min_initial)` and never regresses.
    pub fn open<P: AsRef<Path>>(path: P, min_initial: u64) -> SqlResult<Self> {
        let path_buf = path.as_ref().to_path_buf();
        let conn = Connection::open(&path_buf)?;
        Self::init_connection(&conn, min_initial).map(|epoch| Self {
            current_epoch: AtomicU64::new(epoch),
            db_path: Some(path_buf),
            conn: Some(Mutex::new(conn)),
        })
    }

    /// Opens an in-memory SQLite-backed tracker (useful for integration tests).
    pub fn open_in_memory(min_initial: u64) -> SqlResult<Self> {
        let conn = Connection::open_in_memory()?;
        Self::init_connection(&conn, min_initial).map(|epoch| Self {
            current_epoch: AtomicU64::new(epoch),
            db_path: None,
            conn: Some(Mutex::new(conn)),
        })
    }

    fn init_connection(conn: &Connection, min_initial: u64) -> SqlResult<u64> {
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = FULL;
             CREATE TABLE IF NOT EXISTS authority_epoch (
                 id INTEGER PRIMARY KEY CHECK (id = 1),
                 epoch INTEGER NOT NULL
             );",
        )?;

        let existing: Option<i64> = {
            let mut stmt = conn.prepare("SELECT epoch FROM authority_epoch WHERE id = 1")?;
            let mut rows = stmt.query([])?;
            if let Some(row) = rows.next()? {
                Some(row.get(0)?)
            } else {
                None
            }
        };

        let resolved = match existing {
            Some(stored) if stored >= 0 => (stored as u64).max(min_initial),
            _ => min_initial,
        };

        conn.execute(
            "INSERT INTO authority_epoch (id, epoch) VALUES (1, ?1)
             ON CONFLICT(id) DO UPDATE SET epoch = CASE
                 WHEN excluded.epoch > authority_epoch.epoch THEN excluded.epoch
                 ELSE authority_epoch.epoch
             END",
            params![resolved as i64],
        )?;

        Ok(resolved)
    }

    pub fn current(&self) -> u64 {
        self.current_epoch.load(Ordering::SeqCst)
    }

    pub fn is_durable(&self) -> bool {
        self.conn.is_some()
    }

    pub fn db_path(&self) -> Option<&Path> {
        self.db_path.as_deref()
    }

    /// Advances the epoch monotonically and fsync-commits to SQLite when durable.
    pub fn advance(&self) -> u64 {
        if let Some(ref mutex) = self.conn {
            let guard = mutex.lock().expect("epoch sqlite mutex poisoned");
            let next = self.current_epoch.fetch_add(1, Ordering::SeqCst) + 1;
            guard
                .execute(
                    "UPDATE authority_epoch SET epoch = ?1 WHERE id = 1 AND epoch < ?1",
                    params![next as i64],
                )
                .expect("failed to persist monotonic authority_epoch");
            next
        } else {
            self.current_epoch.fetch_add(1, Ordering::SeqCst) + 1
        }
    }

    /// vMAX 3.1 fencing predicate: rejects stale leases from an older leadership epoch.
    pub fn validate_epoch(&self, candidate_epoch: u64) -> bool {
        candidate_epoch >= self.current()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn epoch_monotonic_advancement() {
        let tracker = EpochTracker::new(100);
        assert_eq!(tracker.current(), 100);
        assert_eq!(tracker.advance(), 101);
        assert_eq!(tracker.advance(), 102);
        assert_eq!(tracker.current(), 102);
        assert!(!tracker.validate_epoch(101));
        assert!(tracker.validate_epoch(102));
    }

    #[test]
    fn durable_epoch_survives_restart_without_regression() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let tmp_path = std::env::temp_dir().join(format!("camelot_epoch_test_{}.db", nonce));

        {
            let tracker = EpochTracker::open(&tmp_path, 1).expect("open durable epoch");
            assert!(tracker.is_durable());
            assert_eq!(tracker.current(), 1);
            assert_eq!(tracker.advance(), 2);
            assert_eq!(tracker.advance(), 3);
        }

        // Simulate process restart with lower min_initial (1): must resume at 3, never regress.
        {
            let reopened = EpochTracker::open(&tmp_path, 1).expect("reopen durable epoch");
            assert_eq!(reopened.current(), 3);
            assert!(!reopened.validate_epoch(2));
            assert!(reopened.validate_epoch(3));
            assert_eq!(reopened.advance(), 4);
        }

        let _ = std::fs::remove_file(&tmp_path);
        let _ = std::fs::remove_file(format!("{}-wal", tmp_path.display()));
        let _ = std::fs::remove_file(format!("{}-shm", tmp_path.display()));
    }
}
