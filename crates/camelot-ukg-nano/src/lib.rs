//! Camelot-OS vMAX UKG_NANO Machine-Enforceable Distiller
//! =======================================================

pub mod core;
pub mod distiller;
pub mod manifest;
pub mod registry;
pub mod render;
pub mod tiers;
pub mod verify;

pub use core::{Alpha, Gamma, Gap, OmegaElement, Status};
pub use distiller::{distill, DistillationResult};
pub use manifest::{
    build_canonical_manifest, build_manifest, diff_manifests, load_manifest, save_manifest,
    AuditDimension, AuditVerdict, IntegrityAttestation, LossyDisclosure, ManifestDiff,
    ManifestSummary, UkgNanoManifest, DISTILLER_PROTOCOL,
};
pub use render::{render_glyph, render_glyth, render_nano_card, NANO_GAP_TOKENS};
pub use verify::verify_manifest;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_surface_is_closed_partitioned_honest_and_55_entries() {
        let (manifest, result) = build_canonical_manifest();
        assert_eq!(manifest.alpha.len(), 5);
        assert_eq!(manifest.gamma.len(), 5);
        assert_eq!(manifest.omega.len(), 33);
        assert_eq!(manifest.gaps.len(), 22);
        assert_eq!(result.built_count, 17);
        assert_eq!(result.designed_count, 16);
        assert_eq!(result.critical_gaps, vec!["GAP-01", "GAP-02"]);
        assert!(result.closed);
        assert!(result.partitioned);
        assert!(result.honest);
        assert!(result.violations.is_empty());
        assert!(verify_manifest(&manifest).is_empty());
    }

    #[test]
    fn tampered_manifest_fails_closure_summary_and_integrity() {
        let (mut manifest, _) = build_canonical_manifest();
        manifest.omega[4].composes.push("G9".to_string());
        manifest.summary.built_count = 99;

        let errors = verify_manifest(&manifest);
        assert!(errors.iter().any(|e| e.starts_with("CLOSURE:")));
        assert!(errors.iter().any(|e| e.starts_with("INTEGRITY:")));
        assert!(errors.iter().any(|e| e.starts_with("SUMMARY: built_count")));
    }

    #[test]
    fn glyph_renders_deterministic_summary_and_hash() {
        let (manifest, result) = build_canonical_manifest();
        let glyph = render_glyph(
            &manifest.alpha,
            &manifest.gamma,
            &manifest.omega,
            &manifest.gaps,
            &result,
        );
        assert!(glyph.contains("UKG_NANO v1.0"));
        assert!(glyph.contains("closure:     PASS"));
        assert!(glyph.contains("built     = 17"));
        assert!(glyph.contains("designed  = 16"));
        assert!(glyph.contains("gap       = 22"));
        assert!(glyph.contains("conf      = 52%"));
        assert!(glyph.contains(&manifest.integrity_hash));
    }

    #[test]
    fn diff_detects_added_removed_and_changed_entries() {
        let (prev, _) = build_canonical_manifest();
        let mut next_omega = prev.omega.clone();
        next_omega[17].status = Status::Built; // D101 promoted designed -> built
        let mut next_gaps = prev.gaps.clone();
        next_gaps.pop(); // GAP-22 closed

        let (next, _) = build_manifest(
            prev.alpha.clone(),
            prev.gamma.clone(),
            next_omega,
            next_gaps,
        );

        let diff = diff_manifests(&prev, &next);
        assert_ne!(diff.prev_hash, diff.next_hash);
        assert!(diff.changed_ids.contains(&"D101".to_string()));
        assert!(diff.removed_ids.contains(&"GAP-22".to_string()));
        assert!(diff.added_ids.is_empty());
    }

    #[test]
    fn alpha_omega_nano_card_and_lossy_attestation_are_valid() {
        let (manifest, result) = build_canonical_manifest();
        assert!(!manifest.lossy_disclosure.lossless);
        assert_eq!(manifest.lossy_disclosure.dropped.len(), 5);
        let att = manifest.attestation.as_ref().expect("attestation present");
        assert!(att.closed && att.labelled && att.honest && att.verifiable);
        assert!(att.symbolect_seal.contains("Ω_ALPHA_OMEGA_DISTILLER"));

        let card = render_nano_card(&manifest.alpha, &manifest.gamma, &manifest.omega, &result);
        assert!(card.contains("UKG_NANO v1.0"));
        assert!(card.contains("LOG · FOLD · VERIFY · LEASE · NON-SOV"));
        assert!(card.contains("T1 · T2 · T3 · T4"));
        assert!(card.contains("LEASE-PROTO · THRESH-KEY · DAEMON-AUTH"));
        assert!(card.contains("trust = reproducible(log + root-key)"));
    }

    #[test]
    fn empty_gap_set_fails_honesty_invariant() {
        let (manifest, _) = build_canonical_manifest();
        let res = distill(&manifest.alpha, &manifest.gamma, &manifest.omega, &[]);
        assert!(!res.honest);
        assert!(res.violations.iter().any(|v| v.starts_with("HONESTY:")));
    }

    #[test]
    fn audit_verdict_and_glyth_diagram_are_complete() {
        let (manifest, _) = build_canonical_manifest();
        assert_eq!(manifest.audit_verdict.dimensions.len(), 10);
        assert_eq!(manifest.audit_verdict.critical_path.len(), 7);
        assert_eq!(
            manifest.audit_verdict.overall,
            "architecture-ready, implementation-early"
        );
        let glyth = render_glyth();
        assert!(glyth.contains("ALPHA-OMEGA GLYTH"));
        assert!(glyth.contains("NON-SOVEREIGN"));
        assert!(glyth.contains("(A1..A5) ∘ (G1..G5)"));
    }
}
