//! Omarchy Host & Excalibur Mobile Sentinel Native Integration (vMAX 3.1)
//! ======================================================================
//! Native Rust replacement for legacy Python Omarchy bridge/matrix stubs.
//! Governs:
//!   - Systemd cgroup v2 slice RAM budgets (Global Law 03: Node 4GB / Hub 8GB / Mobile 3.5GB)
//!   - Excalibur Omarchy-Android (Samsung Galaxy S26 Ultra / Adreno 840) preflight doctor
//!   - Omarchy CLI -> Camelot Knight Agent Matrix (strictly proposal-only; never authority)

use serde::{Deserialize, Serialize};

pub const NODE_RAM_CEILING_MB: u64 = 4096;
pub const HUB_RAM_CEILING_MB: u64 = 8192;
pub const EXCALIBUR_MOBILE_RAM_CEILING_MB: u64 = 3584;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OmarchySliceSpec {
    pub name: String,
    pub runtime_plane: String,
    pub memory_max_mb: u64,
    pub memory_high_mb: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OmarchySliceHealth {
    pub name: String,
    pub runtime_plane: String,
    pub memory_current_mb: u64,
    pub memory_max_mb: u64,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OmarchyMobileProfile {
    pub device_name: String,
    pub tailscale_ip: String,
    pub arch: String,
    pub gpu: String,
    pub kgsl_node: String,
    pub ram_ceiling_mb: u64,
    pub proot_rootfs: String,
}

impl Default for OmarchyMobileProfile {
    fn default() -> Self {
        Self {
            device_name: "Samsung Galaxy S26 Ultra".to_string(),
            tailscale_ip: "100.106.246.126".to_string(),
            arch: "aarch64".to_string(),
            gpu: "Adreno 840 (Turnip/KGSL)".to_string(),
            kgsl_node: "/dev/kgsl-3d0".to_string(),
            ram_ceiling_mb: EXCALIBUR_MOBILE_RAM_CEILING_MB,
            proot_rootfs: "omarchy-android".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ExcaliburProbeInput {
    pub arch: String,
    pub kgsl_available: bool,
    pub phantom_processes_disabled: bool,
    pub current_ram_mb: u64,
    pub keypass_present: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OmarchyDoctorCheck {
    pub name: String,
    pub status: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OmarchyDoctorReport {
    pub overall: String,
    pub profile: OmarchyMobileProfile,
    pub checks: Vec<OmarchyDoctorCheck>,
    pub remediations: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OmarchyAgentMapping {
    pub omarchy_cmd: String,
    pub knight_id: String,
    pub runtime_plane: String,
    /// Constitutional vMAX 3.1 invariant: CLI/Model adapters propose, never self-authorize.
    pub can_self_authorize: bool,
}

/// Canonical cgroup v2 slice layout aligned with Global Law 03.
pub fn canonical_omarchy_slices(is_sovereign_hub: bool) -> Vec<OmarchySliceSpec> {
    if is_sovereign_hub {
        vec![
            OmarchySliceSpec {
                name: "camelot-critical.slice".into(),
                runtime_plane: "RP1".into(),
                memory_max_mb: 1024,
                memory_high_mb: 768,
            },
            OmarchySliceSpec {
                name: "camelot-control.slice".into(),
                runtime_plane: "RP2/RP3".into(),
                memory_max_mb: 1536,
                memory_high_mb: 1280,
            },
            OmarchySliceSpec {
                name: "camelot-data.slice".into(),
                runtime_plane: "RP4".into(),
                memory_max_mb: 2560,
                memory_high_mb: 2048,
            },
            OmarchySliceSpec {
                name: "camelot-workers.slice".into(),
                runtime_plane: "RP6".into(),
                memory_max_mb: 2048,
                memory_high_mb: 1536,
            },
        ]
    } else {
        vec![
            OmarchySliceSpec {
                name: "camelot-critical.slice".into(),
                runtime_plane: "RP1".into(),
                memory_max_mb: 512,
                memory_high_mb: 384,
            },
            OmarchySliceSpec {
                name: "camelot-control.slice".into(),
                runtime_plane: "RP2/RP3".into(),
                memory_max_mb: 768,
                memory_high_mb: 640,
            },
            OmarchySliceSpec {
                name: "camelot-data.slice".into(),
                runtime_plane: "RP4".into(),
                memory_max_mb: 1024,
                memory_high_mb: 896,
            },
            OmarchySliceSpec {
                name: "camelot-workers.slice".into(),
                runtime_plane: "RP6".into(),
                memory_max_mb: 1536,
                memory_high_mb: 1280,
            },
        ]
    }
}

/// Validates that the aggregate slice budget respects Global Law 03 ceilings.
pub fn validate_slice_budget(slices: &[OmarchySliceSpec], is_sovereign_hub: bool) -> bool {
    let ceiling = if is_sovereign_hub {
        HUB_RAM_CEILING_MB
    } else {
        NODE_RAM_CEILING_MB
    };
    let total: u64 = slices.iter().map(|s| s.memory_max_mb).sum();
    total <= ceiling
}

/// Evaluates current memory telemetry against a slice specification.
pub fn evaluate_slice_health(spec: &OmarchySliceSpec, current_mb: u64) -> OmarchySliceHealth {
    let status = if current_mb > spec.memory_max_mb {
        "BREACH: LAW_03_EXCEEDED"
    } else if current_mb >= spec.memory_high_mb {
        "WARNING: MEMORY_PRESSURE"
    } else {
        "HEALTHY"
    };

    OmarchySliceHealth {
        name: spec.name.clone(),
        runtime_plane: spec.runtime_plane.clone(),
        memory_current_mb: current_mb,
        memory_max_mb: spec.memory_max_mb,
        status: status.to_string(),
    }
}

/// Executes Excalibur Omarchy-Android preflight doctor checks without handling raw secrets.
pub fn run_excalibur_doctor(probe: &ExcaliburProbeInput) -> OmarchyDoctorReport {
    let profile = OmarchyMobileProfile::default();
    let mut checks = Vec::new();
    let mut remediations = Vec::new();
    let mut failed = false;

    if probe.arch == "aarch64" || probe.arch == "arm64" {
        checks.push(OmarchyDoctorCheck {
            name: "cpu_architecture".into(),
            status: "PASS".into(),
            detail: format!("Native ARM64 ({})", probe.arch),
        });
    } else {
        failed = true;
        checks.push(OmarchyDoctorCheck {
            name: "cpu_architecture".into(),
            status: "FAIL".into(),
            detail: format!("Unsupported architecture: {}", probe.arch),
        });
        remediations.push("Target must be native ARM64 (aarch64) hardware.".into());
    }

    if probe.kgsl_available {
        checks.push(OmarchyDoctorCheck {
            name: "adreno_kgsl_vulkan".into(),
            status: "PASS".into(),
            detail: format!("{} direct access verified ({})", profile.gpu, profile.kgsl_node),
        });
    } else {
        checks.push(OmarchyDoctorCheck {
            name: "adreno_kgsl_vulkan".into(),
            status: "WARN".into(),
            detail: "KGSL node missing; falling back to software rasterizer".into(),
        });
        remediations.push("Verify /dev/kgsl-3d0 permissions for Turnip/Vulkan offload.".into());
    }

    if probe.phantom_processes_disabled {
        checks.push(OmarchyDoctorCheck {
            name: "phantom_process_monitor".into(),
            status: "PASS".into(),
            detail: "Child process restrictions unconstrained".into(),
        });
    } else {
        failed = true;
        checks.push(OmarchyDoctorCheck {
            name: "phantom_process_monitor".into(),
            status: "FAIL".into(),
            detail: "Android phantom process killer active".into(),
        });
        remediations.push(
            "Disable child process restrictions in Developer Options or set max_phantom_processes=2147483647.".into(),
        );
    }

    if probe.current_ram_mb <= profile.ram_ceiling_mb {
        checks.push(OmarchyDoctorCheck {
            name: "ram_governance_law_03".into(),
            status: "PASS".into(),
            detail: format!(
                "{} MB / {} MB mobile ceiling",
                probe.current_ram_mb, profile.ram_ceiling_mb
            ),
        });
    } else {
        failed = true;
        checks.push(OmarchyDoctorCheck {
            name: "ram_governance_law_03".into(),
            status: "FAIL".into(),
            detail: format!(
                "{} MB exceeds {} MB mobile ceiling",
                probe.current_ram_mb, profile.ram_ceiling_mb
            ),
        });
        remediations.push("Enforce ram_governor.sh (3,584 MB ulimit) and trim PRoot workers.".into());
    }

    if probe.keypass_present {
        checks.push(OmarchyDoctorCheck {
            name: "warp_gate_attestation".into(),
            status: "PASS".into(),
            detail: "Keypass presence verified (secret material never serialized)".into(),
        });
    } else {
        failed = true;
        checks.push(OmarchyDoctorCheck {
            name: "warp_gate_attestation".into(),
            status: "FAIL".into(),
            detail: "Excalibur Warp Gate keypass missing".into(),
        });
        remediations.push("Provision keypass via deploy/mobile/deploy_excalibur_omarchy.sh.".into());
    }

    OmarchyDoctorReport {
        overall: if failed { "FAIL".into() } else { "PASS".into() },
        profile,
        checks,
        remediations,
    }
}

/// Canonical Omarchy CLI command -> Camelot Knight routing matrix.
/// Every entry enforces `can_self_authorize = false` per vMAX 3.1.
pub fn default_omarchy_agent_matrix() -> Vec<OmarchyAgentMapping> {
    vec![
        OmarchyAgentMapping {
            omarchy_cmd: "hermes".into(),
            knight_id: "HERMES_PRIME".into(),
            runtime_plane: "RP3".into(),
            can_self_authorize: false,
        },
        OmarchyAgentMapping {
            omarchy_cmd: "helios".into(),
            knight_id: "SIR_HELIOS".into(),
            runtime_plane: "RP3".into(),
            can_self_authorize: false,
        },
        OmarchyAgentMapping {
            omarchy_cmd: "merlin".into(),
            knight_id: "MERLIN_OMEGA".into(),
            runtime_plane: "RP4".into(),
            can_self_authorize: false,
        },
        OmarchyAgentMapping {
            omarchy_cmd: "anya".into(),
            knight_id: "ANYA_OMEGA".into(),
            runtime_plane: "RP1".into(),
            can_self_authorize: false,
        },
        OmarchyAgentMapping {
            omarchy_cmd: "codex".into(),
            knight_id: "SIR_CODEX".into(),
            runtime_plane: "RP3".into(),
            can_self_authorize: false,
        },
        OmarchyAgentMapping {
            omarchy_cmd: "sentinel".into(),
            knight_id: "SIR_SENTINEL".into(),
            runtime_plane: "RP1".into(),
            can_self_authorize: false,
        },
        OmarchyAgentMapping {
            omarchy_cmd: "excalibur".into(),
            knight_id: "EXCALIBUR_MOBILE".into(),
            runtime_plane: "RP5".into(),
            can_self_authorize: false,
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_slices_respect_global_law_03() {
        let node_slices = canonical_omarchy_slices(false);
        let hub_slices = canonical_omarchy_slices(true);

        assert!(validate_slice_budget(&node_slices, false));
        assert!(validate_slice_budget(&hub_slices, true));

        let health_ok = evaluate_slice_health(&node_slices[0], 256);
        assert_eq!(health_ok.status, "HEALTHY");

        let health_pressure = evaluate_slice_health(&node_slices[0], 400);
        assert_eq!(health_pressure.status, "WARNING: MEMORY_PRESSURE");

        let health_breach = evaluate_slice_health(&node_slices[0], 600);
        assert_eq!(health_breach.status, "BREACH: LAW_03_EXCEEDED");
    }

    #[test]
    fn excalibur_doctor_passes_healthy_s26_ultra_and_blocks_breach() {
        let healthy = run_excalibur_doctor(&ExcaliburProbeInput {
            arch: "aarch64".into(),
            kgsl_available: true,
            phantom_processes_disabled: true,
            current_ram_mb: 512,
            keypass_present: true,
        });
        assert_eq!(healthy.overall, "PASS");
        assert!(healthy.remediations.is_empty());

        let breached = run_excalibur_doctor(&ExcaliburProbeInput {
            arch: "x86_64".into(),
            kgsl_available: false,
            phantom_processes_disabled: false,
            current_ram_mb: 4000,
            keypass_present: false,
        });
        assert_eq!(breached.overall, "FAIL");
        assert_eq!(breached.remediations.len(), 5);
    }

    #[test]
    fn omarchy_agent_matrix_never_grants_self_authorization() {
        let matrix = default_omarchy_agent_matrix();
        assert!(matrix.len() >= 7);
        assert!(matrix.iter().all(|m| !m.can_self_authorize));
    }
}
