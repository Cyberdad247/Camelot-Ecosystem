// SPDX-License-Identifier: MIT

//! Command line for `camelot-route-guard`. Exit codes: 0 clean, 1 problems, 2 wrong usage.

use camelot_route_guard::{audit, startgate};
use std::path::Path;
use std::process::ExitCode;

const USAGE: &str = "\
Usage:
  camelot-route-guard start-check NAME...   check that these variables hold safe secrets
  camelot-route-guard audit [PATH]          find built-in fallback secrets and pasted-in keys";

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match args.as_slice() {
        ["start-check", names @ ..] if !names.is_empty() => match startgate::require_env(names) {
            Ok(_) => {
                println!("ok: {} secrets checked", names.len());
                ExitCode::SUCCESS
            }
            Err(problems) => {
                for p in problems {
                    eprintln!("refusing to start: {p}");
                }
                ExitCode::from(1)
            }
        },
        ["audit"] => run_audit(Path::new(".")),
        ["audit", path] => run_audit(Path::new(path)),
        _ => {
            eprintln!("{USAGE}");
            ExitCode::from(2)
        }
    }
}

fn run_audit(root: &Path) -> ExitCode {
    match audit::scan(root) {
        Ok(found) if found.is_empty() => {
            println!("ok: nothing found");
            ExitCode::SUCCESS
        }
        Ok(found) => {
            for f in &found {
                println!("{f}");
            }
            println!("{} found", found.len());
            ExitCode::from(1)
        }
        Err(e) => {
            eprintln!("could not read {}: {e}", root.display());
            ExitCode::from(2)
        }
    }
}
