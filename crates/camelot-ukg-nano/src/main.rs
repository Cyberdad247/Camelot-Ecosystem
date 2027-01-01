//! CLI for `camelot-ukg-nano`: forge · verify · render · diff
//! ===========================================================

use camelot_ukg_nano::tiers::{canonical_tier_blueprints, verify_downward_dependency};
use camelot_ukg_nano::{
    build_canonical_manifest, diff_manifests, distill, load_manifest, render_glyph, render_glyth,
    render_nano_card, save_manifest, verify_manifest,
};
use std::env;
use std::fs;
use std::process::ExitCode;

fn usage() {
    eprintln!(
        "Usage:
  camelot-ukg-nano forge  --out <MANIFEST.json> [--glyph-out <GLYPH.txt>] [--nano-out <CARD.txt>] [--glyth-out <GLYTH.txt>]
  camelot-ukg-nano verify <MANIFEST.json>
  camelot-ukg-nano render <MANIFEST.json>
  camelot-ukg-nano nano   <MANIFEST.json>
  camelot-ukg-nano glyth
  camelot-ukg-nano tiers
  camelot-ukg-nano diff   <MANIFEST.prev.json> <MANIFEST.json>"
    );
}

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.is_empty() {
        usage();
        return ExitCode::from(2);
    }

    match args[0].as_str() {
        "forge" => {
            let mut out_path = "03_VAULT/UKG/UKG_NANO_MANIFEST.json".to_string();
            let mut glyph_out: Option<String> = None;
            let mut nano_out: Option<String> = None;
            let mut glyth_out: Option<String> = None;
            let mut i = 1;
            while i < args.len() {
                match args[i].as_str() {
                    "--out" if i + 1 < args.len() => {
                        out_path = args[i + 1].clone();
                        i += 2;
                    }
                    "--glyph-out" if i + 1 < args.len() => {
                        glyph_out = Some(args[i + 1].clone());
                        i += 2;
                    }
                    "--nano-out" if i + 1 < args.len() => {
                        nano_out = Some(args[i + 1].clone());
                        i += 2;
                    }
                    "--glyth-out" if i + 1 < args.len() => {
                        glyth_out = Some(args[i + 1].clone());
                        i += 2;
                    }
                    _ => {
                        eprintln!("Unknown argument: {}", args[i]);
                        usage();
                        return ExitCode::from(2);
                    }
                }
            }

            let (manifest, result) = build_canonical_manifest();
            if let Err(err) = save_manifest(&out_path, &manifest) {
                eprintln!("FAIL save manifest: {}", err);
                return ExitCode::FAILURE;
            }
            println!(
                "FORGED {} (built={}, designed={}, gaps={}, hash={})",
                out_path,
                result.built_count,
                result.designed_count,
                result.gap_count,
                manifest.integrity_hash
            );

            if let Some(gpath) = glyph_out {
                let glyph = render_glyph(
                    &manifest.alpha,
                    &manifest.gamma,
                    &manifest.omega,
                    &manifest.gaps,
                    &result,
                );
                if let Err(err) = fs::write(&gpath, format!("{}\n", glyph)) {
                    eprintln!("FAIL save glyph: {}", err);
                    return ExitCode::FAILURE;
                }
                println!("RENDERED {}", gpath);
            }

            if let Some(npath) = nano_out {
                let card = render_nano_card(
                    &manifest.alpha,
                    &manifest.gamma,
                    &manifest.omega,
                    &result,
                );
                if let Err(err) = fs::write(&npath, format!("{}\n", card)) {
                    eprintln!("FAIL save nano card: {}", err);
                    return ExitCode::FAILURE;
                }
                println!("RENDERED_NANO {}", npath);
            }

            if let Some(dpath) = glyth_out {
                let diagram = render_glyth();
                if let Err(err) = fs::write(&dpath, format!("{}\n", diagram)) {
                    eprintln!("FAIL save glyth diagram: {}", err);
                    return ExitCode::FAILURE;
                }
                println!("RENDERED_GLYTH {}", dpath);
            }
            ExitCode::SUCCESS
        }
        "verify" => {
            if args.len() < 2 {
                usage();
                return ExitCode::from(2);
            }
            let manifest = match load_manifest(&args[1]) {
                Ok(m) => m,
                Err(err) => {
                    eprintln!("FAIL PARSE: {}", err);
                    return ExitCode::FAILURE;
                }
            };
            let errors = verify_manifest(&manifest);
            if errors.is_empty() {
                println!(
                    "PASS {} (closed=true, partitioned=true, honest=true, hash={})",
                    args[1], manifest.integrity_hash
                );
                ExitCode::SUCCESS
            } else {
                for err in errors {
                    eprintln!("FAIL {}", err);
                }
                ExitCode::FAILURE
            }
        }
        "render" => {
            if args.len() < 2 {
                usage();
                return ExitCode::from(2);
            }
            let manifest = match load_manifest(&args[1]) {
                Ok(m) => m,
                Err(err) => {
                    eprintln!("FAIL PARSE: {}", err);
                    return ExitCode::FAILURE;
                }
            };
            let result = distill(
                &manifest.alpha,
                &manifest.gamma,
                &manifest.omega,
                &manifest.gaps,
            );
            println!(
                "{}",
                render_glyph(
                    &manifest.alpha,
                    &manifest.gamma,
                    &manifest.omega,
                    &manifest.gaps,
                    &result,
                )
            );
            ExitCode::SUCCESS
        }
        "nano" => {
            if args.len() < 2 {
                usage();
                return ExitCode::from(2);
            }
            let manifest = match load_manifest(&args[1]) {
                Ok(m) => m,
                Err(err) => {
                    eprintln!("FAIL PARSE: {}", err);
                    return ExitCode::FAILURE;
                }
            };
            let result = distill(
                &manifest.alpha,
                &manifest.gamma,
                &manifest.omega,
                &manifest.gaps,
            );
            println!(
                "{}",
                render_nano_card(&manifest.alpha, &manifest.gamma, &manifest.omega, &result)
            );
            ExitCode::SUCCESS
        }
        "glyth" => {
            println!("{}", render_glyth());
            ExitCode::SUCCESS
        }
        "tiers" => {
            let blueprints = canonical_tier_blueprints();
            for pair in [(4, 3), (3, 2), (2, 1), (1, 0)] {
                if let Err(err) = verify_downward_dependency(pair.0, pair.1) {
                    eprintln!("FAIL {}", err);
                    return ExitCode::FAILURE;
                }
            }
            println!(
                "{}",
                serde_json::to_string_pretty(&blueprints).expect("serialize tier blueprints")
            );
            ExitCode::SUCCESS
        }
        "diff" => {
            if args.len() < 3 {
                usage();
                return ExitCode::from(2);
            }
            let prev = match load_manifest(&args[1]) {
                Ok(m) => m,
                Err(err) => {
                    eprintln!("FAIL PARSE {}: {}", args[1], err);
                    return ExitCode::FAILURE;
                }
            };
            let next = match load_manifest(&args[2]) {
                Ok(m) => m,
                Err(err) => {
                    eprintln!("FAIL PARSE {}: {}", args[2], err);
                    return ExitCode::FAILURE;
                }
            };
            let diff = diff_manifests(&prev, &next);
            println!(
                "{}",
                serde_json::to_string_pretty(&diff).expect("serialize diff")
            );
            ExitCode::SUCCESS
        }
        _ => {
            usage();
            ExitCode::from(2)
        }
    }
}
