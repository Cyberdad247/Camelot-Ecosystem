//! UKG_NANO Drift Detector & Manifest Verifier
//! ============================================

use crate::distiller::{distill, round4};
use crate::manifest::UkgNanoManifest;

pub fn verify_manifest(manifest: &UkgNanoManifest) -> Vec<String> {
    let result = distill(
        &manifest.alpha,
        &manifest.gamma,
        &manifest.omega,
        &manifest.gaps,
    );
    let mut errors = result.violations.clone();

    if result.integrity_hash != manifest.integrity_hash {
        errors.push(format!(
            "INTEGRITY: declared {} != computed {}",
            manifest.integrity_hash, result.integrity_hash
        ));
    }

    let s = &manifest.summary;
    if s.built_count != result.built_count {
        errors.push(format!(
            "SUMMARY: built_count={} != computed {}",
            s.built_count, result.built_count
        ));
    }
    if s.designed_count != result.designed_count {
        errors.push(format!(
            "SUMMARY: designed_count={} != computed {}",
            s.designed_count, result.designed_count
        ));
    }
    if s.gap_count != result.gap_count {
        errors.push(format!(
            "SUMMARY: gap_count={} != computed {}",
            s.gap_count, result.gap_count
        ));
    }
    if s.closed != result.closed {
        errors.push(format!(
            "SUMMARY: closed={} != computed {}",
            s.closed, result.closed
        ));
    }
    if s.partitioned != result.partitioned {
        errors.push(format!(
            "SUMMARY: partitioned={} != computed {}",
            s.partitioned, result.partitioned
        ));
    }
    if s.honest != result.honest {
        errors.push(format!(
            "SUMMARY: honest={} != computed {}",
            s.honest, result.honest
        ));
    }
    let expected_conf = round4(result.confidence);
    if (s.confidence - expected_conf).abs() > f64::EPSILON {
        errors.push(format!(
            "SUMMARY: confidence={} != computed {}",
            s.confidence, expected_conf
        ));
    }

    errors
}
