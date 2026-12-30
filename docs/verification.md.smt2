;; Camelot-OS vMAX admission invariants — SMT-LIB2.
;;
;; These are the machine-checkable shadow of the security invariants enforced
;; by harness/contracts/authority_admission.py. tests/test_harness_fixtures.py
;;::test_smt_invariants_all_sat parses this file with Z3 and requires `sat`:
;; an UNSAT answer would mean two published invariants contradict each other,
;; i.e. the rules are not jointly realizable and therefore not real rules.

;; --- Shared state -----------------------------------------------------------

(declare-const current_epoch Int)
(declare-const authority_epoch Int)
(declare-const chain_height Int)
(declare-const parent_is_head Bool)
(declare-const declared_risk_tier Int)          ; 0 = T0 .. 4 = T4
(declare-const has_excalibur_approval Bool)
(declare-const net_loc_diff Int)
(declare-const has_hitl_approval Bool)
(declare-const total_control_plane_size_kb Int)
(declare-const pill_microvm_allocation_mb Int)
(declare-const lease_ttl_seconds Int)
(declare-const approval_ttl_seconds Int)
(declare-const tiers_tombstoned Int)
(declare-const snapshot_epoch Int)
(declare-const restore_epoch Int)
(declare-const memory_transferred Bool)
(declare-const forbidden_secret_in_qr Bool)
(declare-const single_use_qr Bool)

;; I1 — no object may claim a future epoch.
(assert (<= authority_epoch current_epoch))

;; I2 — receipt chain linkage: a non-genesis receipt names the current head.
(assert (=> (>= chain_height 1) parent_is_head))

;; I3 — a QR pill is a single-use pointer; it never carries a secret.
(assert (not forbidden_secret_in_qr))
(assert single_use_qr)

;; I4 — T4 effects and high-delta changes require human approval bound to
;;      the effect manifest hash (Excalibur) or a HITL gate respectively.
(assert (=> (= declared_risk_tier 4) has_excalibur_approval))
(assert (=> (> net_loc_diff 10) has_hitl_approval))

;; I5 — the control plane stays within 16 MiB (16384 KB).
(assert (<= total_control_plane_size_kb 16384))

;; Pill microVM allocation stays within 72 MiB (RSS hard cap).
(assert (<= pill_microvm_allocation_mb 72))

;; Lease / session TTL stays within 900 s.
(assert (<= lease_ttl_seconds 900))

;; Excalibur approval TTL stays within 300 s (5 min).
(assert (<= approval_ttl_seconds 300))

;; I6 — deletion cascade completeness: all six tiers must be tombstoned.
(assert (= tiers_tombstoned 6))

;; I7 — a restore is a re-admission: a snapshot may not originate in the
;;      future, and the restore runs under the current epoch.
(assert (<= snapshot_epoch restore_epoch))
(assert (= restore_epoch current_epoch))

;; Cross-empire portability — memory never travels with a pill reference.
(assert (not memory_transferred))
