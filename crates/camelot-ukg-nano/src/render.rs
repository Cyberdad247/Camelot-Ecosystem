//! UKG_NANO Glyph Renderer
//! ========================

use crate::core::{Alpha, Gamma, Gap, OmegaElement, Status};
use crate::distiller::DistillationResult;
use std::collections::BTreeMap;

fn short_desc(desc: &str) -> &str {
    desc.split(" — ").next().unwrap_or(desc)
}

pub fn render_glyph(
    alpha: &[Alpha],
    gamma: &[Gamma],
    omega: &[OmegaElement],
    gaps: &[Gap],
    result: &DistillationResult,
) -> String {
    let mut tier_counts: BTreeMap<u8, (usize, usize)> = BTreeMap::new();
    for e in omega {
        let entry = tier_counts.entry(e.tier).or_insert((0, 0));
        match e.status {
            Status::Built => entry.0 += 1,
            Status::Designed => entry.1 += 1,
        }
    }

    let alpha_line = alpha
        .iter()
        .map(|a| a.name.as_str())
        .collect::<Vec<_>>()
        .join(" · ");
    let gamma_line = gamma
        .iter()
        .map(|g| g.name.as_str())
        .collect::<Vec<_>>()
        .join(" · ");
    let critical = gaps
        .iter()
        .filter(|g| g.severity == "critical")
        .map(|g| short_desc(&g.description))
        .collect::<Vec<_>>()
        .join(" · ");

    let mut lines = vec![
        "╔══════════════════════════════════════════════════════════════╗".to_string(),
        "║  UKG_NANO v1.0  ·  CAMELOT-OS  ·  Universal Knowledge Glyph  ║".to_string(),
        "╚══════════════════════════════════════════════════════════════╝".to_string(),
        String::new(),
        format!("  α  {}", alpha_line),
        format!("  γ  {}", gamma_line),
        String::new(),
        "  ω  full surface:".to_string(),
    ];

    for (tier, (built, designed)) in tier_counts {
        lines.push(format!("    T{}:  {} built · {} designed", tier, built, designed));
    }

    let conf_pct = (result.confidence * 100.0).round() as usize;

    lines.extend([
        String::new(),
        format!(
            "  ∅  {} gaps · {} critical",
            result.gap_count,
            result.critical_gaps.len()
        ),
        format!("     critical: {}", critical),
        String::new(),
        format!(
            "  ✓  closure:     {}",
            if result.closed { "PASS" } else { "FAIL" }
        ),
        format!(
            "  ✓  partition:   {}",
            if result.partitioned { "PASS" } else { "FAIL" }
        ),
        format!(
            "  ✓  honesty:     {}",
            if result.honest { "PASS" } else { "FAIL" }
        ),
        String::new(),
        format!("  built     = {}", result.built_count),
        format!("  designed  = {}", result.designed_count),
        format!("  gap       = {}", result.gap_count),
        format!("  conf      = {}%", conf_pct),
        format!("  hash      = {}", result.integrity_hash),
        String::new(),
        "  ⟹  trust = reproducible(log + root-key)".to_string(),
        "  ⚑  risk  = LEASE-PROTO ∧ THRESH-KEY".to_string(),
        String::new(),
        "───────────────────────────────────────────────────────────────".to_string(),
        "  Everything is a composition of α ∪ γ. The glyph is closed.".to_string(),
        "───────────────────────────────────────────────────────────────".to_string(),
    ]);

    lines.join("\n")
}

pub const NANO_GAP_TOKENS: [&str; 7] = [
    "LEASE-PROTO",
    "THRESH-KEY",
    "DAEMON-AUTH",
    "COORD-FAILOVER",
    "GOSSIP",
    "EVIDENCE-GEN",
    "DWN",
];

/// Renders the single-screen, self-describing, lossy-declared Alpha-Omega Distiller v1.0 Nano Card.
pub fn render_nano_card(
    alpha: &[Alpha],
    gamma: &[Gamma],
    omega: &[OmegaElement],
    result: &DistillationResult,
) -> String {
    let alpha_line = alpha
        .iter()
        .map(|a| a.name.as_str())
        .collect::<Vec<_>>()
        .join(" · ");
    let gamma_line = gamma
        .iter()
        .map(|g| g.name.as_str())
        .collect::<Vec<_>>()
        .join(" · ");

    let mut designed_tiers: Vec<u8> = omega
        .iter()
        .filter(|e| e.status == Status::Designed)
        .map(|e| e.tier)
        .collect();
    designed_tiers.sort_unstable();
    designed_tiers.dedup();
    let omega_tiers = designed_tiers
        .iter()
        .map(|t| format!("T{}", t))
        .collect::<Vec<_>>()
        .join(" · ");

    let gap_row_1 = NANO_GAP_TOKENS[0..3].join(" · ");
    let gap_row_2 = NANO_GAP_TOKENS[3..7].join(" · ");

    let lines = vec![
        "┌──────────────────────────────────────────────────────────────┐".to_string(),
        "│  UKG_NANO v1.0                                               │".to_string(),
        "│  CAMELOT-OS · Universal Knowledge Glyph · nano               │".to_string(),
        "├──────────────────────────────────────────────────────────────┤".to_string(),
        "│                                                              │".to_string(),
        format!("│  α  {:<56} │", alpha_line),
        format!("│  γ  {:<56} │", gamma_line),
        format!("│  ω  {:<56} │", omega_tiers),
        format!("│  ∅  {:<56} │", format!("{} ·", gap_row_1)),
        format!("│     {:<56} │", gap_row_2),
        "│                                                              │".to_string(),
        "│  ⟹  built    = α ∘ γ  (protocol · ledger · verify)           │".to_string(),
        "│     designed = T1..T4  (compose α∘γ one more way)            │".to_string(),
        "│     missing  = ∅       (coordination · ceremony · ops)       │".to_string(),
        "│                                                              │".to_string(),
        "│  ✓  trust = reproducible(log + root-key)                     │".to_string(),
        "│  ⚑  risk  = LEASE-PROTO ∧ THRESH-KEY                         │".to_string(),
        "│                                                              │".to_string(),
        format!(
            "│  #  closed={} · honest={} · {} built / {} designed / {} gaps │",
            if result.closed { "yes" } else { "no" },
            if result.honest { "yes" } else { "no" },
            result.built_count,
            result.designed_count,
            result.gap_count
        ),
        "└──────────────────────────────────────────────────────────────┘".to_string(),
    ];

    lines.join("\n")
}

/// Renders the Alpha-Omega Glyth v1.0 topological diagram + minimal one-line form.
pub fn render_glyth() -> String {
    [
        "════════════════════════════════════════════════════════════════════",
        "  CAMELOT-OS  ◇  ALPHA-OMEGA GLYTH  ◇  v1.0  ◇  2026",
        "════════════════════════════════════════════════════════════════════",
        "",
        "                              ◆",
        "                              │",
        "                    ┌─────────┴─────────┐",
        "                    │       LOG         │  ← A1",
        "                    │   (is truth)      │",
        "                    └─────────┬─────────┘",
        "                              │",
        "              ┌───────────────┼───────────────┐",
        "              │               │               │",
        "        ┌─────┴─────┐   ┌─────┴─────┐   ┌─────┴─────┐",
        "        │  FOLD     │   │  ENTRY    │   │  VERIFY   │",
        "        │ (state)   │   │ (signed)  │   │ (is def.) │",
        "        └─────┬─────┘   └─────┬─────┘   └─────┬─────┘",
        "              │               │               │",
        "              │         ┌─────┴─────┐         │",
        "              │         │  EPOCH    │         │",
        "              │         │ (writer)  │         │",
        "              │         └─────┬─────┘         │",
        "              │               │               │",
        "              │         ┌─────┴─────┐         │",
        "              │         │  LEASE    │         │",
        "              │         │ (single)  │         │",
        "              │         └─────┬─────┘         │",
        "              │               │               │",
        "              └───────┬───────┴───────┬───────┘",
        "                      │               │",
        "                ┌─────┴─────┐   ┌─────┴─────┐",
        "                │ EVIDENCE  │   │  DERIVE   │",
        "                │ (named)   │   │ (prove)   │",
        "                └─────┬─────┘   └─────┬─────┘",
        "                      │               │",
        "                      └───────┬───────┘",
        "                              │",
        "                        ┌─────┴─────┐",
        "                        │  ANCHOR   │",
        "                        │ (compose) │",
        "                        └─────┬─────┘",
        "                              │",
        "                              ▼",
        "              ┌────────────────────────────────┐",
        "              │       NON-SOVEREIGN            │  ← A5",
        "              │   (the boundary that holds)    │",
        "              └────────────────────────────────┘",
        "",
        "────────────────────────────────────────────────────────────────────",
        "  A1 LOG      A2 FOLD     A3 VERIFY   A4 LEASE    A5 NON-SOV",
        "  G1 ENTRY    G2 EPOCH    G3 EVIDENCE G4 DERIVE   G5 ANCHOR",
        "────────────────────────────────────────────────────────────────────",
        "  Everything in Camelot-OS = (A1..A5) ∘ (G1..G5)",
        "────────────────────────────────────────────────────────────────────",
    ]
    .join("\n")
}
