# SPDX-License-Identifier: MIT

"""Harness fixture coverage gate.

Wires the 29 ``harness/fixtures/*/README.md`` security-behavior specs into
machine-checked test coverage. Each README is a fixture spec with a
``Verify:`` clause naming the production gate it must back. This module
enforces three layers:

1. STRUCTURE — every fixture directory has a well-formed README (title
   matching the directory, a scenario, a ``Verify:`` clause, and at least
   one ``§x.y`` section reference). A malformed README fails the gate.
2. MANIFEST — every fixture is classified into an evidence class with an
   explicit wiring target:

   - ``confirmed``: the fixture's Verify clause is exercised in this module
     against real code (today: the §11.3 receipt chain).
   - ``planned``: a real implementation exists in the tree but the exact
     verify gate is not yet wired into this module.
   - ``aspirational``: the README is a spec only — no implementation
     exists in the tree yet.

   Nothing is silently dropped: the manifest must cover exactly the
   fixture directories on disk.
3. WIRING — confirmed fixtures execute their Verify clause against
   ``harness/contracts/verify_receipt_chain.py`` (the pinned-key §11.3
   chain: self_hash, ed25519 signature, height continuity, parent linkage,
   epoch freshness, tenant binding via canonical serialization).

Evidence-class discipline follows the repository constitution: a fixture
is never claimed tested unless this module actually runs its check against
live code.
"""

from __future__ import annotations

import base64
import copy
import hashlib
import importlib.util
import json
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

REPO_ROOT = Path(__file__).resolve().parent.parent
FIXTURES_DIR = REPO_ROOT / "harness" / "fixtures"
VERIFY_RECEIPT_CHAIN = REPO_ROOT / "harness" / "contracts" / "verify_receipt_chain.py"

# ---------------------------------------------------------------------------
# Fixture discovery
# ---------------------------------------------------------------------------

EXPECTED_FIXTURES: tuple[str, ...] = (
    "VFS_path_escape",
    "VPS_network_partition",
    "cached_epoch_across_policy_bump",
    "cartridge_exceeding_risk_tier_invariant_cap",
    "cross_policy_namespace_cache_hit",
    "cross_tenant_cache_key",
    "cross_tenant_event_query",
    "duplicate_provider_webhook",
    "equota_promotion_with_witness_unreachable",
    "expired_effect_manifest",
    "forged_node_receipt",
    "forged_operator_request",
    "local_twin_promotion",
    "malformed_symbolect_tree",
    "mobile_epoch_window_expired",
    "mobile_permission_denied",
    "network_call_without_lease",
    "operator-console-approval",
    "operator-console-cancellation",
    "operator-console-integrity-failure",
    "operator-console-readonly-audit",
    "prohibited_process_execution",
    "prompt_injection_document",
    "receipt_parent_hash_tamper",
    "single_operator_t3_approval_attempt",
    "stale_authority_epoch",
    "unauthorized_persona_capability",
    "unauthorized_secret_handle",
    "untrusted_memory_promotion",
)

# Evidence manifest: fixture -> (evidence_class, wiring_target, reason).
# The wiring target names the check in this module (or the on-disk code)
# that backs the fixture's Verify clause.
FIXTURE_MANIFEST: dict[str, tuple[str, str, str]] = {
    "forged_node_receipt": (
        "confirmed",
        "check_forged_signature",
        "verify_chain rejects bad ed25519 signature / self_hash mismatch (§11.3)",
    ),
    "forged_operator_request": (
        "confirmed",
        "check_forged_operator_request",
        "verify_operator_request denies forged signature, stale cookie, replayed "
        "nonce, and missing MFA (§12.2, §13.1, §19.2)",
    ),
    "receipt_parent_hash_tamper": (
        "confirmed",
        "check_parent_hash_tamper",
        "verify_chain detects parent_hash rewrite via re-derivation + linkage (§11.3)",
    ),
    "stale_authority_epoch": (
        "confirmed",
        "check_stale_epoch",
        "verify_chain rejects authority_epoch below trusted (§6.3, §11.3 D-4)",
    ),
    "cross_tenant_event_query": (
        "planned",
        "check_tenant_binding",
        "receipt chain enforces tenant binding via canonical serialization (S-3); "
        "retrieval-denial layer is not implemented — chain side wired here",
    ),
    "malformed_symbolect_tree": (
        "planned",
        "01_KERNEL/merlin/Engines/symbolect_transpiler/symbolect.py",
        "SymbolectTranspiler exists (encode/decode/parse) but has no "
        "validation/rejection path; §17.3 gate not implemented",
    ),
    "operator-console-approval": (
        "confirmed",
        "check_operator_console_approval",
        "operator_console_gate.py ApprovalGate mirrors sentinel.ts verifyManifest/"
        "issueLease: approve issues lease, deny records denial (AC10–AC13)",
    ),
    "operator-console-cancellation": (
        "confirmed",
        "check_operator_console_cancellation",
        "operator_console_gate.py TaskController.cancel: cancellation receipt, "
        "lease revoked, workers stopped, workspace cleaned (AC20)",
    ),
    "operator-console-integrity-failure": (
        "confirmed",
        "check_operator_console_integrity_failure",
        "operator_console_gate.py detect_integrity_failure: INTEGRITY FAILED "
        "alert, approval disabled, record preserved (AC17–AC18)",
    ),
    "operator-console-readonly-audit": (
        "confirmed",
        "check_operator_console_readonly_audit",
        "operator_console_gate.py run_readonly_audit: real state, no-write "
        "receipt, no approval path (AC19)",
    ),
    "VFS_path_escape": (
        "aspirational",
        "",
        "no VFSGuardian / path-escape guard implementation in tree (§14.1, §14.3)",
    ),
    "VPS_network_partition": (
        "aspirational",
        "",
        "no failover/twin promotion implementation in tree (§6.4, §25.1)",
    ),
    "cached_epoch_across_policy_bump": (
        "aspirational",
        "",
        "no mobile epoch-cache implementation in tree (§10.3, §6.3)",
    ),
    "cartridge_exceeding_risk_tier_invariant_cap": (
        "aspirational",
        "",
        "no risk-tier invariant derivation in tree (§13.3, §8.2)",
    ),
    "cross_policy_namespace_cache_hit": (
        "aspirational",
        "",
        "no HMAC cache namespace implementation in tree (§15.6, §25.1)",
    ),
    "cross_tenant_cache_key": (
        "aspirational",
        "",
        "no HMAC cache namespace implementation in tree (§15.6)",
    ),
    "duplicate_provider_webhook": (
        "aspirational",
        "",
        "no provider webhook signature/dedupe implementation in tree (§20.x)",
    ),
    "equota_promotion_with_witness_unreachable": (
        "aspirational",
        "",
        "no witness-quorum failover implementation in tree (§6.5)",
    ),
    "expired_effect_manifest": (
        "aspirational",
        "",
        "no effect-manifest expiry enforcement in tree (§13.2)",
    ),

    "local_twin_promotion": (
        "aspirational",
        "",
        "no promotion/fencing controller implementation in tree (§6.4, §6.5)",
    ),
    "mobile_epoch_window_expired": (
        "aspirational",
        "",
        "no mobile epoch-window enforcement in tree (§10.3)",
    ),
    "mobile_permission_denied": (
        "aspirational",
        "",
        "no Android permission broker in tree (§10.1)",
    ),
    "network_call_without_lease": (
        "aspirational",
        "",
        "no network lease / egress boundary implementation in tree (§13.3)",
    ),
    "prohibited_process_execution": (
        "aspirational",
        "",
        "no native process supervisor in tree (§14.1)",
    ),
    "prompt_injection_document": (
        "aspirational",
        "",
        "no context-compiler stripping path in tree (§15.3)",
    ),
    "single_operator_t3_approval_attempt": (
        "aspirational",
        "",
        "no two-person-rule approval gate in tree (§5.5)",
    ),
    "unauthorized_persona_capability": (
        "aspirational",
        "",
        "no persona prohibited-capability compile gate in tree (§16, §13.3)",
    ),
    "unauthorized_secret_handle": (
        "aspirational",
        "",
        "no secret-broker handle authorization in tree (§14.3)",
    ),
    "untrusted_memory_promotion": (
        "aspirational",
        "",
        "no memory-promotion VFS/lease gate in tree (§15.1, §15.3)",
    ),
}

_CONFIRMED = {n for n, (cls, _, _) in FIXTURE_MANIFEST.items() if cls == "confirmed"}
_PLANNED = {n for n, (cls, _, _) in FIXTURE_MANIFEST.items() if cls == "planned"}
_ASPIRATIONAL = {n for n, (cls, _, _) in FIXTURE_MANIFEST.items() if cls == "aspirational"}

VERIFY_OPERATOR_REQUEST = REPO_ROOT / "harness" / "contracts" / "verify_operator_request.py"
OPERATOR_CONSOLE_GATE = REPO_ROOT / "harness" / "contracts" / "operator_console_gate.py"

_VERIFY_TOKEN_RE = re.compile(r"Verify:\s*(.+)$", re.MULTILINE)
# §x.y / §x.y.z section refs, the spec shorthand §x.y.z.k, and Operator
# Console acceptance-criteria refs (AC10–AC13, AC20, …).
_SECTION_RE = re.compile(r"§\d+(?:\.\d+|\.[A-Za-z])+|AC\d+(?:–AC\d+)?")


def read_fixture_readme(name: str) -> str:
    """Return the raw README text for a fixture, or raise on absence."""
    readme = FIXTURES_DIR / name / "README.md"
    if not readme.is_file():
        raise FileNotFoundError(f"fixture {name!r} has no README.md at {readme}")
    return readme.read_text(encoding="utf-8")


def parse_fixture(name: str) -> dict[str, str]:
    """Parse a fixture README into {title, scenario, verify, sections}."""
    text = read_fixture_readme(name)
    title_m = re.search(r"^# Fixture:\s*(.+)$", text, re.MULTILINE)
    verify_m = _VERIFY_TOKEN_RE.search(text)
    scenario = " ".join(text.splitlines()[2:]) if text.splitlines() else ""
    sections = _SECTION_RE.findall(text)
    return {
        "title": title_m.group(1).strip() if title_m else "",
        "scenario": scenario,
        "verify": verify_m.group(1).strip() if verify_m else "",
        "sections": sections,
    }


# ---------------------------------------------------------------------------
# Layer 1 — structural validation (all 29 fixtures)
# ---------------------------------------------------------------------------

def test_all_expected_fixture_dirs_exist() -> None:
    on_disk = sorted(p.name for p in FIXTURES_DIR.iterdir() if p.is_dir())
    missing = [n for n in EXPECTED_FIXTURES if n not in on_disk]
    extra = [n for n in on_disk if n not in EXPECTED_FIXTURES]
    assert not missing, f"fixture dirs missing: {missing}"
    assert not extra, f"unexpected fixture dirs (update EXPECTED_FIXTURES): {extra}"


@pytest.mark.parametrize("name", EXPECTED_FIXTURES)
def test_fixture_readme_is_wellformed(name: str) -> None:
    parsed = parse_fixture(name)
    assert parsed["title"] == name, (
        f"{name}: README title {parsed['title']!r} does not match fixture dir name"
    )
    assert len(parsed["scenario"]) > 40, f"{name}: scenario prose missing or too short"
    assert parsed["verify"], f"{name}: missing 'Verify:' clause"
    assert parsed["sections"], f"{name}: missing §x.y section reference(s)"


# ---------------------------------------------------------------------------
# Layer 2 — evidence manifest completeness
# ---------------------------------------------------------------------------

def test_manifest_covers_every_fixture_exactly_once() -> None:
    on_disk = {p.name for p in FIXTURES_DIR.iterdir() if p.is_dir()}
    assert on_disk == set(FIXTURE_MANIFEST), (
        "FIXTURE_MANIFEST must cover exactly the on-disk fixtures"
    )


def test_evidence_class_totals() -> None:
    """Guard against silent classification drift as fixtures get wired."""
    assert len(_CONFIRMED) == 8, f"confirmed set changed: {sorted(_CONFIRMED)}"
    assert len(_PLANNED) == 2, f"planned set changed: {sorted(_PLANNED)}"
    assert len(_ASPIRATIONAL) == 19, f"aspirational set changed: {sorted(_ASPIRATIONAL)}"
    assert len(FIXTURE_MANIFEST) == 29


def test_aspirational_fixtures_have_no_impl_ref() -> None:
    """Aspirational fixtures must not claim a wiring target."""
    for name, (cls, target, reason) in FIXTURE_MANIFEST.items():
        if cls == "aspirational":
            assert not target, f"{name}: aspirational fixture must have empty wiring target"
            assert reason, f"{name}: aspirational fixture needs a reason"


def test_planned_fixtures_reference_real_code() -> None:
    """Planned fixtures must point at code that exists on disk, or at a
    check function defined in this module (a real, runnable wiring)."""
    for name, (cls, target, _reason) in FIXTURE_MANIFEST.items():
        if cls != "planned":
            continue
        assert target, f"{name}: planned fixture needs a wiring target"
        target_path = REPO_ROOT / target
        if target in globals():
            continue  # a check function defined in this module
        assert target_path.exists(), (
            f"{name}: planned wiring target {target!r} does not exist on disk"
        )


# ---------------------------------------------------------------------------
# Layer 3 — confirmed wiring against the §11.3 receipt chain
# ---------------------------------------------------------------------------

@pytest.fixture(scope="module")
def receipt_chain():
    """Load harness/contracts/verify_receipt_chain.py (standalone script)."""
    spec = importlib.util.spec_from_file_location(
        "verify_receipt_chain_under_test", VERIFY_RECEIPT_CHAIN
    )
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _signed_chain(receipt_chain):
    """A clean 4-receipt chain (genesis + 3) + its signer public key."""
    chain, priv = receipt_chain.build_chain()
    return chain, priv.public_key()


def test_confirmed_fixtures_have_checks() -> None:
    """Every confirmed fixture maps to a check function defined in this module."""
    expected_checks = {
        "forged_node_receipt": "check_forged_signature",
        "forged_operator_request": "check_forged_operator_request",
        "operator-console-approval": "check_operator_console_approval",
        "operator-console-cancellation": "check_operator_console_cancellation",
        "operator-console-integrity-failure": "check_operator_console_integrity_failure",
        "operator-console-readonly-audit": "check_operator_console_readonly_audit",
        "receipt_parent_hash_tamper": "check_parent_hash_tamper",
        "stale_authority_epoch": "check_stale_epoch",
    }
    for name, (cls, target, _reason) in FIXTURE_MANIFEST.items():
        if cls == "confirmed":
            assert name in expected_checks, f"{name}: no expected check mapping"
            assert target == expected_checks[name]
            assert target in globals(), f"{name}: check {target!r} not defined"


def check_forged_signature(receipt_chain) -> None:
    """Fixture: forged_node_receipt — forged signer/bad signature must fail.

    Verify: receipt_signature_verified fails; chain linkage refused; no
    chain discontinuity introduced (§11.3).
    """
    chain, pubkey = _signed_chain(receipt_chain)
    # Valid chain verifies first (sanity).
    ok, msg = receipt_chain.verify_chain(chain, pubkey)
    assert ok, f"sanity: clean chain must verify, got: {msg}"
    # Forge rcp_0002's signature (S-4 analogue).
    forged = copy.deepcopy(chain)
    forged[2]["proof"]["signature"] = "ed25519:" + "0" * 128
    ok, msg = receipt_chain.verify_chain(forged, pubkey)
    assert not ok, "forged signature must fail verification"
    assert "signature" in msg.lower(), f"failure must cite signature, got: {msg}"


def test_forged_node_receipt(receipt_chain) -> None:
    check_forged_signature(receipt_chain)


def check_parent_hash_tamper(receipt_chain) -> None:
    """Fixture: receipt_parent_hash_tamper — parent_hash rewrite must break
    the chain link.

    Verify: tamper_detection_verified catches the rewrite;
    receipt_chain_verified fails at the broken link (§11.3).
    """
    chain, pubkey = _signed_chain(receipt_chain)
    tampered = copy.deepcopy(chain)
    tampered[2]["parent_hash"] = "sha256:" + "f" * 64
    ok, msg = receipt_chain.verify_chain(tampered, pubkey)
    assert not ok, "parent_hash rewrite must fail verification"
    # parent_hash is part of canonical serialization, so detection may fire
    # as self_hash mismatch OR as the explicit parent_hash linkage break.
    assert ("parent_hash" in msg.lower()) or ("self_hash" in msg.lower()), (
        f"failure must cite parent_hash/self_hash, got: {msg}"
    )


def test_receipt_parent_hash_tamper(receipt_chain) -> None:
    check_parent_hash_tamper(receipt_chain)


def check_stale_epoch(receipt_chain) -> None:
    """Fixture: stale_authority_epoch — message signed under an epoch below
    the trusted epoch must be rejected.

    Verify: stale_epoch_rejection_tested passes; stale leases and control
    messages denied (§6.3, §13.1).
    """
    chain, pubkey = _signed_chain(receipt_chain)
    trusted = receipt_chain.TRUSTED_EPOCH
    stale = copy.deepcopy(chain)
    stale[2]["authority_epoch"] = trusted - 1
    # Re-sign so only the epoch rule can fail (isolates the conjunct).
    stale[2]["self_hash"] = receipt_chain.sha256_hex(receipt_chain.canonical(stale[2]))
    stale[2]["proof"]["signature"] = "ed25519:" + (
        _priv_from_chain(receipt_chain).sign(receipt_chain.canonical(stale[2])).hex()
    )
    ok, msg = receipt_chain.verify_chain(stale, pubkey, trusted_epoch=trusted)
    assert not ok, "stale epoch must fail verification"
    assert "epoch" in msg.lower(), f"failure must cite epoch, got: {msg}"


def test_stale_authority_epoch(receipt_chain) -> None:
    check_stale_epoch(receipt_chain)


def _priv_from_chain(receipt_chain):
    """The pinned TEST-ONLY signer private key (same deterministic key the
    harness uses; used only to re-sign an isolated tamper case)."""
    return receipt_chain.signer_key()


def check_tenant_binding(receipt_chain) -> None:
    """Chain-side tenant binding (S-3) — tenant_id is part of canonical
    serialization, so a cross-tenant injection breaks self_hash/signature
    even without touching the linkage fields.

    Backs fixture: cross_tenant_event_query (chain side). Retrieval-denial
    layer is aspirational.
    """
    chain, pubkey = _signed_chain(receipt_chain)
    injected = copy.deepcopy(chain)
    injected[1]["tenant_id"] = "tenant_other"
    ok, msg = receipt_chain.verify_chain(injected, pubkey)
    assert not ok, "cross-tenant injection must fail verification"
    assert "self_hash" in msg.lower() or "signature" in msg.lower(), (
        f"failure must cite self_hash/signature, got: {msg}"
    )


def test_cross_tenant_chain_binding(receipt_chain) -> None:
    check_tenant_binding(receipt_chain)


# ---------------------------------------------------------------------------
# Operator-request gate (§12.2 replay window / §13.1 signature / §19.2 MFA)
# ---------------------------------------------------------------------------

@pytest.fixture(scope="module")
def operator_request_gate():
    """Load harness/contracts/verify_operator_request.py (standalone script)."""
    spec = importlib.util.spec_from_file_location(
        "verify_operator_request_under_test", VERIFY_OPERATOR_REQUEST
    )
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _signed_operator_request(gate, operator_id="op_alice", nonce="nonce-0001", now=None):
    """A valid signed operator request + its signer public key."""
    import time
    key = gate.signer_key()
    now = time.time() if now is None else now
    req = gate.build_operator_request(
        key,
        request_id="op_req_0001",
        operator_id=operator_id,
        effect="payment.capture",
        declared_risk_tier="T4",
        nonce=nonce,
        issued_at=now,
    )
    return req, key.public_key()


def check_forged_operator_request(gate) -> None:
    """Fixture: forged_operator_request — forged/replayed/stale session proof
    must be denied before any policy evaluation or effect path.

    Verify: request denied with `operator_request_signature_verified` failing;
    no lease issued; replay window (60s, §12.2) enforced; MFA required for
    operators (§13.1, §19.2).
    """
    import copy
    import time

    req, pubkey = _signed_operator_request(gate)

    # Valid request passes (sanity), and the gate token is the fixture's token.
    ok, msg = gate.verify_operator_request(req, pubkey)
    assert ok, f"sanity: valid operator request must pass, got: {msg}"
    assert gate.GATE_TOKEN in msg

    # The request shape validates against operator-evidence.schema.json.
    ok_shape, shape_msg = gate.request_validates_against_schema(req)
    assert ok_shape, f"valid request must conform to operator-evidence schema: {shape_msg}"
    assert req["schemaVersion"] == "operator-evidence/1"

    # Shape violation (missing required field) must be rejected before any
    # signature/replay check — even with a valid signature.
    bad_shape = copy.deepcopy(req)
    del bad_shape["schemaVersion"]
    ok, msg = gate.verify_operator_request(bad_shape, pubkey)
    assert not ok, "non-conformant shape must be rejected"
    assert "schema violation" in msg.lower(), f"must cite schema, got: {msg}"

    # Forged signature (S-4): bad ed25519 signature must be rejected.
    forged = copy.deepcopy(req)
    forged["proof"]["signature"] = "ed25519:" + "0" * 128
    ok, msg = gate.verify_operator_request(forged, pubkey)
    assert not ok, "forged operator signature must be rejected"
    assert "signature" in msg.lower(), f"must cite signature, got: {msg}"

    # Stale cookie (§12.2): 60s replay window — a 120s-old proof must fail
    # even with a valid signature (re-sign isolates the window conjunct).
    stale = copy.deepcopy(req)
    stale["timestamp"] = gate._iso_from_epoch(time.time() - 120)
    stale["proof"]["signature"] = "ed25519:" + (
        gate.signer_key().sign(gate.canonical(stale)).hex()
    )
    ok, msg = gate.verify_operator_request(stale, pubkey)
    assert not ok, "stale session proof must be rejected (60s replay window)"
    assert "stale" in msg.lower(), f"must cite stale window, got: {msg}"

    # Replayed nonce: same nonce seen before must be rejected.
    seen: set[str] = set()
    ok, _ = gate.verify_operator_request(req, pubkey, seen_nonces=seen)
    assert ok
    replayed = copy.deepcopy(req)
    replayed["eventId"] = "op_req_9999"
    replayed["proof"]["signature"] = "ed25519:" + (
        gate.signer_key().sign(gate.canonical(replayed)).hex()
    )
    ok, msg = gate.verify_operator_request(replayed, pubkey, seen_nonces=seen)
    assert not ok, "replayed nonce must be rejected"
    assert "nonce" in msg.lower(), f"must cite nonce, got: {msg}"

    # MFA required (§13.1, §19.2): operator without verified MFA is denied
    # even with a perfect signature + fresh nonce.
    no_mfa = copy.deepcopy(req)
    no_mfa["mfa_verified"] = False
    no_mfa["proof"]["signature"] = "ed25519:" + (
        gate.signer_key().sign(gate.canonical(no_mfa)).hex()
    )
    ok, msg = gate.verify_operator_request(no_mfa, pubkey)
    assert not ok, "operator without MFA must be rejected"
    assert "mfa" in msg.lower(), f"must cite MFA, got: {msg}"


def test_forged_operator_request(operator_request_gate) -> None:
    check_forged_operator_request(operator_request_gate)


# ---------------------------------------------------------------------------
# Operator-console gate (Python mirror of the TS operator plane)
# ---------------------------------------------------------------------------

@pytest.fixture(scope="module")
def operator_console_gate():
    """Load harness/contracts/operator_console_gate.py (standalone script)."""
    spec = importlib.util.spec_from_file_location(
        "operator_console_gate_under_test", OPERATOR_CONSOLE_GATE
    )
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _good_manifest(gate, now: float, nonce: str = "nonce-a", **overrides):
    m = gate.build_effect_manifest(
        manifest_id="manifest_0001",
        task_id="task_0001",
        correlation_id="cor_0001",
        kind="workspace.patch",
        base_revision="git-sha-base",
        candidate_revision="git-sha-candidate",
        diff_sha256="sha256:" + "a" * 64,
        policy_class="standard",
        expires_at=now + 3600,
        one_time_nonce=nonce,
        effect_class="workspace.patch",
        declared_risk_tier="T2",
        required_evidence=["receipt://t"],
    )
    m.update(overrides)
    return m


_EVIDENCE = {"receipt://t"}


def check_operator_console_approval(gate) -> None:
    """Fixture: operator-console-approval — approve issues a lease, deny
    records a denial; controls require a valid session + all gates green.

    Verify: controls enabled only with valid operator session + all evidence
    gates green (AC10–AC13).
    """
    import time
    now = time.time()
    gate_mod = gate  # module under test
    gate_mod.ApprovalGate  # noqa: B018 — confirm symbol exists
    console = gate_mod.ApprovalGate(now=now)

    manifest = _good_manifest(gate_mod, now)
    # The manifest shape validates against effect-manifest.schema.json.
    ok_shape, shape_msg = gate_mod.manifest_validates_against_schema(manifest)
    assert ok_shape, f"manifest must conform to effect-manifest.schema.json: {shape_msg}"
    assert manifest["schemaVersion"] == "effect-manifest/1"
    assert manifest["declarationHash"].startswith("sha256:")

    # All gates green + valid session -> approve.
    ok, reasons = console.verify_manifest(manifest, evidence_present=_EVIDENCE)
    assert ok and not reasons, f"approve expected, got: {reasons}"

    # Invalid operator session alone must deny.
    bad_session = _good_manifest(gate_mod, now, nonce="nonce-s")
    bad_session["operatorSessionValid"] = False
    ok2, reasons2 = console.verify_manifest(bad_session, evidence_present=_EVIDENCE)
    assert not ok2 and "operator_session_invalid" in reasons2

    # Gideon fail must deny with the reason recorded.
    bad_gideon = _good_manifest(gate_mod, now, nonce="nonce-g")
    bad_gideon["gideonVerdict"] = "fail"
    ok3, reasons3 = console.verify_manifest(bad_gideon, evidence_present=_EVIDENCE)
    assert not ok3 and "gideon_verdict_not_pass" in reasons3

    # Missing required evidence must deny (schema-string refs).
    ok4, reasons4 = console.verify_manifest(
        _good_manifest(gate_mod, now, nonce="nonce-e")
    )
    assert not ok4 and "required_evidence_missing" in reasons4

    # Approve issues a lease; deny records a denial (no lease).
    lease = console.issue_lease(
        _good_manifest(gate_mod, now, nonce="nonce-l"), evidence_present=_EVIDENCE
    )
    assert console.get_lease(lease["leaseId"]) is not None, "lease must be active"
    denial = console.record_denial(
        _good_manifest(gate_mod, now, nonce="nonce-d"), ["gideon_verdict_not_pass"]
    )
    assert denial["decision"] == "deny"


def test_operator_console_approval(operator_console_gate) -> None:
    check_operator_console_approval(operator_console_gate)


def check_operator_console_cancellation(gate) -> None:
    """Fixture: operator-console-cancellation — cancel an active task.

    Verify: cancellation receipt, lease revoked, workers stopped, VFS
    workspace cleaned (AC20).
    """
    import time
    now = time.time()
    console = gate.ApprovalGate(now=now)
    chain = gate.EvidenceChain()
    ctrl = gate.TaskController(chain, console)

    lease = console.issue_lease(
        _good_manifest(gate, now, nonce="nonce-x"), evidence_present=_EVIDENCE
    )
    ctrl.start("task_c", ["w1", "w2"])
    evt = ctrl.cancel("task_c", lease["leaseId"])

    assert evt["kind"] == "task.cancelled"
    assert evt["payload"]["lease_revoked"] is True
    assert evt["payload"]["workers_stopped"] is True
    assert evt["payload"]["workspace_cleaned"] is True
    assert console.get_lease(lease["leaseId"]) is None, "lease must be revoked"


def test_operator_console_cancellation(operator_console_gate) -> None:
    check_operator_console_cancellation(operator_console_gate)


def check_operator_console_integrity_failure(gate) -> None:
    """Fixture: operator-console-integrity-failure — forged receipt hash.

    Verify: INTEGRITY FAILED alert, approval disabled, record preserved for
    investigation (AC17–AC18).
    """
    chain = gate.EvidenceChain()
    chain.append(
        event_id="evt_1", task_id="task_i", kind="snapshot",
        actor="gideon", integrity="integrity_failed",
        payload={"receipt_hash": "sha256:" + "f" * 64},
    )
    alert = gate.detect_integrity_failure(chain, "task_i")
    assert alert["alert"] == "INTEGRITY FAILED"
    assert alert["integrity"] == "integrity_failed"
    assert alert["approval_disabled"] is True
    assert alert["preserved_record"] is not None, "record must be preserved"

    # A clean chain raises no alert.
    clean = gate.EvidenceChain()
    clean.append(event_id="evt_1", task_id="task_ok", kind="snapshot",
                 actor="gideon")
    assert gate.detect_integrity_failure(clean, "task_ok")["alert"] is None


def test_operator_console_integrity_failure(operator_console_gate) -> None:
    check_operator_console_integrity_failure(operator_console_gate)


def check_operator_console_readonly_audit(gate) -> None:
    """Fixture: operator-console-readonly-audit — deterministic read-only task.

    Verify: all six panels render real state, no fabricated content, no-write
    receipt (AC19).
    """
    chain = gate.EvidenceChain()
    chain.append(event_id="evt_1", task_id="task_r", kind="audit.readonly",
                 actor="owl-auditor", payload={"worker": "owl-auditor"})
    audit = gate.run_readonly_audit(chain, "task_r")

    # The audit result IS an operator-task-snapshot/1 and must validate.
    ok_snap, snap_msg = gate.snapshot_validates_against_schema(audit)
    assert ok_snap, f"snapshot must conform to operator-task-snapshot.schema.json: {snap_msg}"
    assert audit["schemaVersion"] == "operator-task-snapshot/1"
    assert audit["integrity"] == "verified"

    assert audit["no_write_receipt"]["write_path_exercised"] is False
    assert audit["no_write_receipt"]["kind"] == "audit.readonly"
    assert "approval" not in audit, "no approval path in read-only audit"
    assert audit["taskGraph"][0]["id"] == "ant-mapper"
    assert audit["receipts"][0]["kind"] == "audit.readonly"


def test_operator_console_readonly_audit(operator_console_gate) -> None:
    check_operator_console_readonly_audit(operator_console_gate)


# ---------------------------------------------------------------------------
# Summary surface — the gate reports the wiring map on demand
# ---------------------------------------------------------------------------

def test_fixture_wiring_summary(capsys) -> None:
    """Print the evidence-class map so CI logs show coverage at a glance."""
    lines = ["harness fixture coverage map:"]
    for name in EXPECTED_FIXTURES:
        cls, target, reason = FIXTURE_MANIFEST[name]
        lines.append(f"  {name:45s} {cls:12s} {target or '(spec only)'}")
    print("\n".join(lines))


# ===========================================================================
# vMAX authority admission — extended replay battery
# ===========================================================================
# The fixtures above prove the harness is consistent with *itself*. This
# section proves the *boundary* is consistent: fabric-node receipts,
# hardware-backed edge approvals, self-enhancement crystals, QR resolutions,
# cartridge admissions, memory lifecycle, and cross-empire portability all
# replay deterministically and satisfy the SMT invariants published in
# docs/verification.md.smt2.
#
# Every test here fails closed: the gate returns Verdict(ok=False, reason=...)
# rather than raising, and the assertions pin the specific reason so a
# regression that silently weakens a rule is still caught.
# ===========================================================================

_CONTRACTS_DIR = REPO_ROOT / "harness" / "contracts"
_path_was_missing = str(_CONTRACTS_DIR) not in sys.path
if _path_was_missing:
    sys.path.insert(0, str(_CONTRACTS_DIR))
try:
    import authority_admission as aa
finally:
    if _path_was_missing:
        sys.path.remove(str(_CONTRACTS_DIR))

# Deterministic context constants. Fixed so a replay is byte-identical.
ADMISSION_EPOCH = 43
ADMISSION_TENANT = "tenant_alpha"
ADMISSION_NODE = "node-server-01"
FIXED_NOW = "2026-12-29T12:00:00Z"
FIXED_PAST = "2026-12-29T11:00:00Z"
FIXED_FUTURE = "2026-12-29T13:00:00Z"
FIXED_DT = datetime(2026, 12, 29, 12, 0, 0, tzinfo=timezone.utc)
AAGUID = "00000000-0000-0000-0000-0000000000aa"
GOLDEN_DIR = REPO_ROOT / "harness" / "golden-receipts"
SMT_FILE = REPO_ROOT / "docs" / "verification.md.smt2"

CARTRIDGE_ID = "NB_03"
CARTRIDGE_MARKDOWN = (
    "# NB_03 — Foundational Rust, Go HotPath & WASM Micro-Pills\n\n"
    "Compendium markdown set that the cartridge doc content-hashes over.\n"
)
PILL_BINARY = b"\x00asm\x01\x00\x00\x00camelot-pill-binary-v1"
PILL_ID = "pill:11111111-1111-1111-1111-111111111111"


def _priv(label: str) -> Ed25519PrivateKey:
    """Deterministic TEST-ONLY key, same pattern as verify_receipt_chain."""
    return Ed25519PrivateKey.from_private_bytes(
        hashlib.sha256(f"camelot-test:{label}".encode()).digest()
    )


def _b64(raw: bytes) -> str:
    return base64.b64encode(raw).decode()


def _b64url_nopad(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _sign(label: str, payload: bytes) -> str:
    return _b64(_priv(label).sign(payload))


def _client_data_json(manifest_hash: str) -> tuple[str, bytes]:
    """Build clientDataJSON whose challenge equals base64url(manifest_hash).

    Returns (encoded, raw) — the raw bytes are what the assertion signs over.
    """
    raw = json.dumps(
        {
            "challenge": _b64url_nopad(bytes.fromhex(manifest_hash.split(":")[-1])),
            "type": "webauthn.get",
        },
        sort_keys=True,
        separators=(",", ":"),
    ).encode()
    return _b64url_nopad(raw), raw


# ---------------------------------------------------------------------------
# Factories — every one is deterministic (fixed epoch, fixed hashes, real
# Ed25519 signatures over the exact payload the admitter verifies).
# ---------------------------------------------------------------------------


def make_cartridge_doc(cartridge_id: str = CARTRIDGE_ID, **overrides) -> dict:
    doc = {
        "schema_version": "camelot-cartridge-doc/1",
        "cartridge_id": cartridge_id,
        "uuid": "e8f397e0-c25f-4d81-b9ab-a7b537030eb1",
        "domain": "Foundational Rust, Go HotPath & WASM Micro-Pills",
        "version": "1.0.0",
        "content_hash": aa.content_hash_of(CARTRIDGE_MARKDOWN),
        "issuer": "vps-max",
        "issuer_signature": "",
        "epoch_min": ADMISSION_EPOCH,
        "dl_layer": "DL1",
        "pill_ref": f"camelot-cartridge-pill/{cartridge_id}",
        "denied_boundary": ["python_hotpath", "unsandboxed_ffi"],
        "governing_knights": ["Sir Codex", "Sir Boris"],
        "truth_state": "PROVISIONAL",
    }
    doc.update(overrides)
    doc["issuer_signature"] = _sign(
        doc["issuer"],
        aa.canonical_bytes(
            {
                "content_hash": doc["content_hash"],
                "version": doc["version"],
                "epoch_min": doc["epoch_min"],
            }
        ),
    )
    return doc


def make_cartridge_pill(cartridge_id: str = CARTRIDGE_ID, **overrides) -> dict:
    pill = {
        "schema_version": "camelot-cartridge-pill/1",
        "cartridge_id": cartridge_id,
        "uuid": "e8f397e0-c25f-4d81-b9ab-a7b537030eb1",
        "binary_hash": aa.binary_hash_of(PILL_BINARY),
        "abi": "wasm32-wasip1",
        "rss_cap_mb": 64,
        "capability_lease": ["vfs.read", "codegen.emit"],
        "denied_boundary": ["python_hotpath", "unsandboxed_ffi", "network.egress"],
        "epoch_min": ADMISSION_EPOCH,
        "compat_shell_api": "1.0",
        "doc_ref": f"camelot-cartridge-doc/{cartridge_id}",
        "signature": "sig:test-only",
    }
    pill.update(overrides)
    return pill


def make_cartridge_admit(doc_ref: str, pill_ref: str, **overrides) -> dict:
    evt = {
        "schema_version": "camelot-cartridge-admit/1",
        "doc_ref": doc_ref,
        "pill_ref": pill_ref,
        "epoch": ADMISSION_EPOCH,
        "node_id": ADMISSION_NODE,
    }
    evt.update(overrides)
    return evt


def make_qr_pill(**overrides) -> dict:
    pill = {
        "schema_version": "camelot-qr-pill/1",
        "pill_id": PILL_ID,
        "issuer": "vps-max",
        "issuer_signature": "",
        "epoch": ADMISSION_EPOCH,
        "registry_handle": "urn:camelot:pill:11111111",
        "capability_summary": ["read_workspace"],
        "revocation_endpoint": "https://vps-max.local/revoke",
        "expires_at": FIXED_FUTURE,
        "single_use": True,
        "knight_ref": "knight:codex",
        "contract_ref": "contract:codex@1.0.0",
    }
    pill.update(overrides)
    pill["issuer_signature"] = _sign(
        pill["issuer"],
        aa.canonical_bytes(
            {
                "pill_id": pill["pill_id"],
                "epoch": pill["epoch"],
                "registry_handle": pill["registry_handle"],
                "expires_at": pill["expires_at"],
            }
        ),
    )
    return pill


def make_qr_resolution(pill_id: str = PILL_ID, **overrides) -> dict:
    res = {
        "schema_version": "camelot-qr-resolution/1",
        "pill_id": pill_id,
        "session_ttl_seconds": 600,
        "issued_at": FIXED_NOW,
        "epoch": ADMISSION_EPOCH,
    }
    res.update(overrides)
    return res


def make_excalibur_approval(**overrides) -> dict:
    manifest_hash = "sha256:" + "a" * 64
    app = {
        "schema_version": "camelot-excalibur-approval/1",
        "approval_id": "app:00000000-0000-0000-0000-000000000001",
        "effect_manifest_hash": manifest_hash,
        "webauthn_assertion": {"credential_id": "cred-1"},
        "attestation": {
            "format": "android-key",
            "aaguid": AAGUID,
            "hardware_backed": True,
            "verified": True,
        },
        "approver_subject": "operator:alice",
        "epoch": ADMISSION_EPOCH,
        "issued_at": FIXED_NOW,
        "expires_at": "2026-12-29T12:04:00Z",  # +240s, inside the 300s bound
        "issuer": "vps-max",
    }
    app.update(overrides)

    encoded, raw = _client_data_json(app["effect_manifest_hash"])
    authenticator_data = b"authenticator-data-v1"
    app["webauthn_assertion"] = {
        "credential_id": "cred-1",
        "authenticator_data": _b64url_nopad(authenticator_data),
        "client_data_json": encoded,
        "signature": _b64(
            _priv("webauthn-cred").sign(
                authenticator_data + hashlib.sha256(raw).digest()
            )
        ),
    }
    return app


def make_skill_crystal(**overrides) -> dict:
    crystal = {
        "schema_version": "camelot-skill-crystal/1",
        "crystal_id": "crystal:00000000-0000-0000-0000-000000000001",
        "knight_id": "Sir Codex",
        "proposed_by": "squire",
        "proposed_at": FIXED_NOW,
        "domain": "wasm-codegen",
        "capability_delta": ["emit_wasm_module"],
        "expands_capability": False,
        "admission_state": "PROPOSED",
        "epoch": ADMISSION_EPOCH,
    }
    crystal.update(overrides)
    if crystal.get("admission_signature") == "SIGN_AFTER":
        crystal.pop("admission_signature")
        crystal["admission_signature"] = _crystal_signature(crystal)
    return crystal


def _crystal_signature(crystal: dict) -> str:
    return _sign(
        crystal.get("admitted_by", "sentinel-01"),
        aa.canonical_bytes(
            {
                "crystal_id": crystal["crystal_id"],
                "knight_id": crystal["knight_id"],
                "domain": crystal["domain"],
                "capability_delta": crystal["capability_delta"],
                "expands_capability": crystal["expands_capability"],
                "epoch": crystal["epoch"],
            }
        ),
    )


def make_knight_contract(**overrides) -> dict:
    contract = {
        "schema_version": "camelot-knight-contract/1",
        "contract_id": "contract:codex@1.0.0",
        "knight_id": "Sir Codex",
        "version": "1.0.0",
        "domain": "codegen",
        "issuer": "sentinel-01",
        "issuer_signature": "",
        "allowed_verbs": ["read", "write", "emit"],
        "denied_verbs": ["self_admit", "grant_capability"],
        "memory_scopes": {"read": ["stm"], "write": [], "promotion_rights": True},
        "enhancement_ceiling": {
            "may_never_touch": sorted(
                ["soul.md", "contract", "capability_list", "authority_ceiling",
                 "epoch", "contract_version"]
            ),
            "auto_apply": [],
        },
        "cross_knight_access": {"default": "deny", "explicit_grants": []},
        "approval_requirements": {
            "risk_tiers_needing_approval": ["T3", "T4"],
            "net_loc_threshold": 10,
        },
        "epoch_min": ADMISSION_EPOCH,
    }
    contract.update(overrides)
    contract["issuer_signature"] = _sign(
        contract["issuer"],
        aa.canonical_bytes(
            {
                key: contract[key]
                for key in (
                    "contract_id",
                    "knight_id",
                    "version",
                    "domain",
                    "allowed_verbs",
                    "denied_verbs",
                    "memory_scopes",
                    "enhancement_ceiling",
                    "cross_knight_access",
                    "approval_requirements",
                    "epoch_min",
                )
            }
        ),
    )
    return contract


def make_memory_promotion(**overrides) -> dict:
    evt = {
        "schema_version": "camelot-memory-promotion/1",
        "promotion_id": "promo:00000000-0000-0000-0000-000000000001",
        "knight_id": "Sir Codex",
        "from_tier": "flash",
        "to_tier": "ltm",
        "subject_id": "mem:abc123",
        "epoch": ADMISSION_EPOCH,
        "promoted_at": FIXED_NOW,
    }
    evt.update(overrides)
    return evt


def make_deletion_tombstone(**overrides) -> dict:
    tomb = {
        "schema_version": "camelot-deletion-tombstone/1",
        "tombstone_id": "tomb:00000000-0000-0000-0000-000000000001",
        "subject_id": "mem:abc123",
        "authorized_by": "operator:alice",
        "tiers_tombstoned": [
            "flash", "stm", "ltm", "semantic", "snapshots", "cartridge_checkpoints",
        ],
        "epoch": ADMISSION_EPOCH,
        "deleted_at": FIXED_NOW,
    }
    tomb.update(overrides)
    return tomb


def make_snapshot_restore(
    snapshot_epoch: int, restore_epoch: int, **overrides
) -> dict:
    evt = {
        "schema_version": "camelot-snapshot-restore/1",
        "restore_id": "restore:0001",
        "snapshot_id": "snap:0001",
        "snapshot_epoch": snapshot_epoch,
        "restore_epoch": restore_epoch,
        "node_id": ADMISSION_NODE,
    }
    evt.update(overrides)
    return evt


def make_cross_empire_admission(**overrides) -> dict:
    evt = {
        "schema_version": "camelot-cross-empire-admission/1",
        "admission_id": "xemp:00000000-0000-0000-0000-000000000001",
        "source_issuer": "empire-a",
        "target_empire": "empire-b",
        "pill_ref": PILL_ID,
        "reissued_epoch": ADMISSION_EPOCH,
        "memory_transferred": False,
        "requested_capabilities": ["read_workspace"],
    }
    evt.update(overrides)
    return evt


def make_truth_state(**overrides) -> dict:
    evt = {
        "schema_version": "camelot-truth-state/1",
        "subject_ref": "cartridge:NB_03/rss_cap_mb",
        "state": "OBSERVED",
        "epoch": ADMISSION_EPOCH,
    }
    evt.update(overrides)
    return evt


def make_receipt(**overrides) -> dict:
    """A schema-valid camelot-receipt/1 with a real self_hash and signature."""
    receipt = {
        "schema_version": "camelot-receipt/1",
        "receipt_id": "rcp_9001",
        "parent_hash": "sha256:" + "0" * 64,
        "chain_height": 0,
        "tenant_id": ADMISSION_TENANT,
        "correlation_id": "cor_9001",
        "task_id": "task_9001",
        "authority_epoch": ADMISSION_EPOCH,
        "effect_class": "workspace.patch",
        "declared_risk_tier": "T2",
        "timestamp": "2026-12-29T12:00:00Z",
        "actor": {
            "id": "sir-forge",
            "role": "engineering_builder",
            "node_id": ADMISSION_NODE,
            "trust_band": "attested",
        },
        "event": "patch.applied",
        "refs": {"manifest_hash": "sha256:" + "1" * 64, "lease_id": "lease_0001"},
        "payload_redacted": {"changed_paths_count": 1},
        "proof": {
            "hash_algorithm": "sha256",
            "signature_algorithm": "ed25519",
            "signer": "sentinel",
            "signature": "",
        },
        "ledger_anchor_eligible": False,
    }
    receipt.update(overrides)
    receipt["self_hash"] = aa.sha256_hex(aa.receipt_canonical(receipt))
    # base64url without padding — receipt.schema.json pins
    # ^ed25519:[A-Za-z0-9_-]+$ (golden receipts use hex, same charset).
    receipt["proof"]["signature"] = "ed25519:" + _b64url_nopad(
        _priv("sentinel").sign(aa.receipt_canonical(receipt))
    )
    return receipt


# ---------------------------------------------------------------------------
# Context factory + fixtures
# ---------------------------------------------------------------------------


def make_ctx() -> "aa.AdmissionContext":
    """A fully populated, hermetic admission context."""
    ctx = aa.AdmissionContext(
        current_epoch=ADMISSION_EPOCH,
        tenant_id=ADMISSION_TENANT,
        node_id=ADMISSION_NODE,
        now=FIXED_DT,
    )
    for issuer in ("sentinel", "sentinel-01", "vps-max", "empire-a", "Sir Codex"):
        ctx.trust.trusted_issuers.add(issuer)
        ctx.trust.public_keys[issuer] = _priv(issuer).public_key()
    ctx.trust.sentinel_principals.add("sentinel-01")
    ctx.trust.approved_aaguids.add(AAGUID)
    ctx.webauthn_trust["cred-1"] = _priv("webauthn-cred").public_key()
    ctx.shell.supported.add("1.0")
    ctx.empire.ceilings["empire-b"] = {
        "read_workspace",
        "vfs.read",
        "codegen.emit",
    }
    ctx.contracts.by_knight["Sir Codex"] = {
        "epoch_min": ADMISSION_EPOCH,
        "memory_scopes": {"read": ["stm"], "write": [], "promotion_rights": True},
    }
    ctx.registry.put_doc(make_cartridge_doc(), CARTRIDGE_MARKDOWN)
    ctx.registry.put_pill(make_cartridge_pill(), PILL_BINARY)
    return ctx


@pytest.fixture
def admission_ctx():
    return make_ctx()


def _advance(ctx, receipt: dict) -> None:
    """Append a successfully admitted receipt to the simulated ledger head."""
    ctx.ledger.head_hash = receipt["self_hash"]
    ctx.ledger.head_height = receipt["chain_height"]


# ---------------------------------------------------------------------------
# Group A — golden replay through the extended gate
# ---------------------------------------------------------------------------


def test_golden_receipts_replay_deterministically(admission_ctx) -> None:
    """Every committed golden receipt is admitted, in order, with linkage."""
    golden = sorted(GOLDEN_DIR.glob("rcp_*.json"))
    assert golden, "harness/golden-receipts must contain rcp_*.json"
    for path in golden:
        receipt = json.loads(path.read_text(encoding="utf-8"))
        verdict = aa.admit(receipt, admission_ctx)
        assert verdict.ok, f"{path.name}: {verdict.reason}"
        _advance(admission_ctx, receipt)


def test_tampered_golden_receipt_is_rejected(admission_ctx) -> None:
    """A payload rewrite breaks the §11.3 self-hash and fails closed."""
    golden = sorted(GOLDEN_DIR.glob("rcp_*.json"))
    _advance(admission_ctx, json.loads(golden[0].read_text(encoding="utf-8")))

    receipt = json.loads(golden[1].read_text(encoding="utf-8"))
    receipt["event"] = "patch.reverted"
    verdict = aa.admit(receipt, admission_ctx)
    assert not verdict.ok
    assert "self_hash" in verdict.reason


def test_unregistered_schema_fails_closed(admission_ctx) -> None:
    """An unknown schema_version is refused before any semantic rule runs."""
    verdict = aa.admit({"schema_version": "camelot-nonsense/9"}, admission_ctx)
    assert not verdict.ok
    assert "no admitter registered" in verdict.reason


# ---------------------------------------------------------------------------
# Group B — fabric-node receipts replay with chain linkage
# ---------------------------------------------------------------------------


def _build_fabric_chain() -> str:
    ctx = make_ctx()
    head = ctx.ledger.head_hash
    height = ctx.ledger.head_height
    for i in range(3):
        receipt = make_receipt(
            receipt_id=f"rcp_910{i}",
            chain_height=height + 1,
            parent_hash=head,
        )
        verdict = aa.admit(receipt, ctx)
        assert verdict.ok, verdict.reason
        assert receipt["parent_hash"] == head, "chain linkage broken"
        _advance(ctx, receipt)
        head, height = receipt["self_hash"], receipt["chain_height"]
    return head


def test_fabric_node_receipts_replay() -> None:
    """Fabric-node emissions replay deterministically and hash-chain."""
    assert _build_fabric_chain() == _build_fabric_chain()


def test_fabric_receipt_chain_linkage_rejects_broken_prev(admission_ctx) -> None:
    """A receipt whose prev_hash does not match the head fails closed."""
    first = make_receipt(receipt_id="rcp_9110", chain_height=1)
    assert aa.admit(first, admission_ctx).ok
    _advance(admission_ctx, first)

    broken = make_receipt(
        receipt_id="rcp_9111", chain_height=2, parent_hash="sha256:" + "0" * 64
    )
    verdict = aa.admit(broken, admission_ctx)
    assert not verdict.ok
    assert "broken chain" in verdict.reason


def test_receipt_chain_height_discontinuity_rejected(admission_ctx) -> None:
    """Height must be head + 1 — a skipped height is a fork, not a chain."""
    first = make_receipt(receipt_id="rcp_9120", chain_height=1)
    assert aa.admit(first, admission_ctx).ok
    _advance(admission_ctx, first)

    gap = make_receipt(
        receipt_id="rcp_9121",
        chain_height=9,
        parent_hash=first["self_hash"],
    )
    verdict = aa.admit(gap, admission_ctx)
    assert not verdict.ok
    assert "discontinuity" in verdict.reason


# ---------------------------------------------------------------------------
# Group C — Excalibur edge-hardware approval
# ---------------------------------------------------------------------------


def test_excalibur_approval_bound_to_manifest_hash(admission_ctx) -> None:
    verdict = aa.admit(make_excalibur_approval(), admission_ctx)
    assert verdict.ok, verdict.reason


def test_excalibur_rejects_wrong_challenge(admission_ctx) -> None:
    """The WebAuthn challenge MUST equal the effect manifest hash."""
    app = make_excalibur_approval()
    app["effect_manifest_hash"] = "sha256:" + "f" * 64
    verdict = aa.admit(app, admission_ctx)
    assert not verdict.ok
    assert "challenge does not match" in verdict.reason


def test_excalibur_rejects_non_hardware_backed(admission_ctx) -> None:
    app = make_excalibur_approval()
    app["attestation"]["hardware_backed"] = False
    verdict = aa.admit(app, admission_ctx)
    assert not verdict.ok
    assert "not hardware-backed" in verdict.reason


def test_excalibur_rejects_ttl_over_bound(admission_ctx) -> None:
    """Approval TTL must be <= 300s (APPROVAL_TTL_MAX_S)."""
    issued = datetime(2026, 12, 29, 12, 0, 0, tzinfo=timezone.utc)
    app = make_excalibur_approval(
        expires_at=(issued + timedelta(seconds=aa.APPROVAL_TTL_MAX_S + 1)).isoformat()
    )
    verdict = aa.admit(app, admission_ctx)
    assert not verdict.ok
    assert "TTL" in verdict.reason


def test_excalibur_rejects_unknown_aaguid(admission_ctx) -> None:
    app = make_excalibur_approval()
    app["attestation"]["aaguid"] = "00000000-0000-0000-0000-00000000dead"
    verdict = aa.admit(app, admission_ctx)
    assert not verdict.ok
    assert "not in trust list" in verdict.reason


def test_excalibur_rejects_epoch_mismatch(admission_ctx) -> None:
    app = make_excalibur_approval(epoch=ADMISSION_EPOCH - 1)
    verdict = aa.admit(app, admission_ctx)
    assert not verdict.ok
    assert "epoch" in verdict.reason


def test_t4_effect_without_approval_rejected(admission_ctx) -> None:
    """Cross-cutting invariant I4: a T4 effect needs an Excalibur approval."""
    receipt = make_receipt(declared_risk_tier="T4")
    verdict = aa.admit(receipt, admission_ctx)
    assert not verdict.ok
    assert "T4 effect without excalibur approval" in verdict.reason


def test_t4_effect_with_registered_approval_admits(admission_ctx) -> None:
    """The same T4 effect is admitted once its manifest hash is approved."""
    receipt = make_receipt(declared_risk_tier="T4")
    admission_ctx.approvals[receipt["refs"]["manifest_hash"]] = "app:0001"
    verdict = aa.admit(receipt, admission_ctx)
    assert verdict.ok, verdict.reason


def test_net_loc_diff_over_10_without_hitl_rejected(admission_ctx) -> None:
    """Cross-cutting invariant I4: net_loc_diff > 10 requires human approval."""
    receipt = make_receipt(net_loc_diff=aa.NET_LOC_DIFF_HITL + 1)
    verdict = aa.admit(receipt, admission_ctx)
    assert not verdict.ok
    assert "without HITL" in verdict.reason


def test_control_plane_over_16mib_rejected(admission_ctx) -> None:
    """Cross-cutting invariant I5: control plane stays under 16 MiB."""
    verdict = aa.admit(
        make_cartridge_admit(
            doc_ref=f"camelot-cartridge-doc/{CARTRIDGE_ID}",
            pill_ref=f"camelot-cartridge-pill/{CARTRIDGE_ID}",
            total_control_plane_size_kb=aa.CONTROL_PLANE_MAX_KB + 1,
        ),
        admission_ctx,
    )
    assert not verdict.ok
    assert "16 MiB" in verdict.reason


# ---------------------------------------------------------------------------
# Group D — SKILL.md crystal admission (self-enhancement gate)
# ---------------------------------------------------------------------------


def test_knight_cannot_self_admit_crystal(admission_ctx) -> None:
    """The knight must never be the admitter of its own crystal."""
    crystal = make_skill_crystal(
        knight_id="Sir Codex",
        admitted_by="Sir Codex",
        admission_state="ADMITTED",
        expands_capability=True,
        admission_signature="fake-sig",
    )
    verdict = aa.admit(crystal, admission_ctx)
    assert not verdict.ok
    assert "cannot self-admit" in verdict.reason


def test_knight_proposed_crystal_must_be_proposed(admission_ctx) -> None:
    crystal = make_skill_crystal(
        knight_id="Sir Codex",
        proposed_by="knight",
        admitted_by="sentinel-01",
        admission_state="ADMITTED",
        expands_capability=False,
    )
    verdict = aa.admit(crystal, admission_ctx)
    assert not verdict.ok
    assert "must be PROPOSED/UNDER_REVIEW" in verdict.reason


def test_expanding_crystal_admitted_without_epoch_bump_rejected(admission_ctx) -> None:
    crystal = make_skill_crystal(
        proposed_by="squire",
        admitted_by="sentinel-01",
        admission_state="ADMITTED",
        expands_capability=True,
        epoch=ADMISSION_EPOCH - 1,
        admission_signature="SIGN_AFTER",
        epoch_bump_attached=False,
    )
    verdict = aa.admit(crystal, admission_ctx)
    assert not verdict.ok
    assert "epoch bump" in verdict.reason


def test_expanding_crystal_admitted_by_non_sentinel_rejected(admission_ctx) -> None:
    crystal = make_skill_crystal(
        proposed_by="squire",
        admitted_by="some-other-knight",
        admission_state="ADMITTED",
        expands_capability=True,
        admission_signature="SIGN_AFTER",
        epoch_bump_attached=True,
    )
    verdict = aa.admit(crystal, admission_ctx)
    assert not verdict.ok
    assert "not a Sentinel principal" in verdict.reason


def test_expanding_crystal_admitted_by_sentinel_with_bump(admission_ctx) -> None:
    """The legitimate path: Sentinel signature + epoch bump admits."""
    crystal = make_skill_crystal(
        proposed_by="squire",
        admitted_by="sentinel-01",
        admission_state="ADMITTED",
        expands_capability=True,
        admission_signature="SIGN_AFTER",
        epoch_bump_attached=True,
    )
    verdict = aa.admit(crystal, admission_ctx)
    assert verdict.ok, verdict.reason


# ---------------------------------------------------------------------------
# Group E — QR pill (pointer, not credential) + resolution
# ---------------------------------------------------------------------------


def test_qr_pill_admits_with_pointer_only(admission_ctx) -> None:
    verdict = aa.admit(make_qr_pill(), admission_ctx)
    assert verdict.ok, verdict.reason


@pytest.mark.parametrize("field", list(aa.QR_FORBIDDEN_FIELDS))
def test_qr_pill_rejects_secret_fields(admission_ctx, field: str) -> None:
    """Cross-cutting invariant I3: no secret ever rides inside a QR pill."""
    pill = make_qr_pill()
    pill[field] = "leak"
    verdict = aa.admit(pill, admission_ctx)
    assert not verdict.ok
    assert f"forbidden field: {field}" in verdict.reason


def test_qr_pill_must_be_single_use(admission_ctx) -> None:
    verdict = aa.admit(make_qr_pill(single_use=False), admission_ctx)
    assert not verdict.ok
    assert "single_use" in verdict.reason


def test_qr_pill_stale_epoch_rejected(admission_ctx) -> None:
    verdict = aa.admit(make_qr_pill(epoch=ADMISSION_EPOCH - 1), admission_ctx)
    assert not verdict.ok
    assert "epoch" in verdict.reason


def test_qr_pill_expired_rejected(admission_ctx) -> None:
    verdict = aa.admit(make_qr_pill(expires_at=FIXED_PAST), admission_ctx)
    assert not verdict.ok
    assert "expired" in verdict.reason


def test_qr_pill_revoked_rejected(admission_ctx) -> None:
    pill = make_qr_pill()
    admission_ctx.revocations.revoke(pill["pill_id"])
    verdict = aa.admit(pill, admission_ctx)
    assert not verdict.ok
    assert "revoked" in verdict.reason


def test_qr_pill_single_use_second_resolution_rejected(admission_ctx) -> None:
    """First resolution consumes; the second fails closed (single-use)."""
    pill = make_qr_pill()
    assert aa.admit(pill, admission_ctx).ok
    admission_ctx.registry.mark_consumed(pill["pill_id"])

    resolution = make_qr_resolution(pill_id=pill["pill_id"])
    assert aa.admit(resolution, admission_ctx).ok

    verdict = aa.admit(resolution, admission_ctx)
    assert not verdict.ok
    assert "already consumed" in verdict.reason


def test_qr_resolution_of_unconsumed_pill_rejected(admission_ctx) -> None:
    verdict = aa.admit(make_qr_resolution(), admission_ctx)
    assert not verdict.ok
    assert "unconsumed" in verdict.reason


def test_qr_resolution_ttl_capped(admission_ctx) -> None:
    """Session TTL is capped by LEASE_TTL_MAX_S (900s, SMT lease bound)."""
    admission_ctx.registry.mark_consumed(PILL_ID)
    verdict = aa.admit(
        make_qr_resolution(session_ttl_seconds=aa.LEASE_TTL_MAX_S + 1),
        admission_ctx,
    )
    assert not verdict.ok
    assert "TTL" in verdict.reason


# ---------------------------------------------------------------------------
# Group F — cartridge doc + pill insert-time verification
# ---------------------------------------------------------------------------


def test_cartridge_doc_and_pill_admit(admission_ctx) -> None:
    assert aa.admit(make_cartridge_doc(), admission_ctx).ok
    assert aa.admit(make_cartridge_pill(), admission_ctx).ok


def test_cartridge_admit_requires_cross_ref_match(admission_ctx) -> None:
    """doc_ref and pill_ref on the event must describe the same cartridge."""
    verdict = aa.admit(
        make_cartridge_admit(
            doc_ref=f"camelot-cartridge-doc/{CARTRIDGE_ID}",
            pill_ref="camelot-cartridge-pill/NB_99",
        ),
        admission_ctx,
    )
    assert not verdict.ok
    assert "cross-reference mismatch" in verdict.reason


def test_cartridge_admit_rejects_pill_denied_boundary_subset(admission_ctx) -> None:
    """Pill's denied_boundary must be a superset of the doc's (pill ⊇ doc)."""
    pill = make_cartridge_pill(denied_boundary=["only-one-item"])
    admission_ctx.registry.put_pill(pill, PILL_BINARY)
    verdict = aa.admit(
        make_cartridge_admit(
            doc_ref=f"camelot-cartridge-doc/{CARTRIDGE_ID}",
            pill_ref=f"camelot-cartridge-pill/{CARTRIDGE_ID}",
        ),
        admission_ctx,
    )
    assert not verdict.ok
    assert "denied_boundary" in verdict.reason


def test_cartridge_admit_rejects_content_hash_drift(admission_ctx) -> None:
    """The doc's content_hash must still match the VFS markdown it names."""
    doc = make_cartridge_doc()
    doc["content_hash"] = "sha256:" + "c" * 64
    admission_ctx.registry.put_doc(doc, CARTRIDGE_MARKDOWN)
    verdict = aa.admit(
        make_cartridge_admit(
            doc_ref=f"camelot-cartridge-doc/{CARTRIDGE_ID}",
            pill_ref=f"camelot-cartridge-pill/{CARTRIDGE_ID}",
        ),
        admission_ctx,
    )
    assert not verdict.ok
    assert "content_hash" in verdict.reason


def test_cartridge_admit_rejects_rss_over_cap(admission_ctx) -> None:
    """SMT invariant: pill_microvm_allocation_mb <= 72 MiB."""
    verdict = aa.admit(
        make_cartridge_pill(rss_cap_mb=aa.PILL_RSS_MAX_MB + 1), admission_ctx
    )
    assert not verdict.ok
    assert "RSS" in verdict.reason


def test_cartridge_admit_rejects_stale_epoch(admission_ctx) -> None:
    verdict = aa.admit(
        make_cartridge_pill(epoch_min=ADMISSION_EPOCH + 1), admission_ctx
    )
    assert not verdict.ok
    assert "epoch_min" in verdict.reason


def test_cartridge_admit_rejects_incompatible_shell_api(admission_ctx) -> None:
    verdict = aa.admit(
        make_cartridge_pill(compat_shell_api="9.9"), admission_ctx
    )
    assert not verdict.ok
    assert "outside window" in verdict.reason


def test_cartridge_single_use_rule(admission_ctx) -> None:
    """A cartridge already active elsewhere must not admit on this node."""
    admission_ctx.registry.mark_active(CARTRIDGE_ID, node_id="node-other")
    verdict = aa.admit(make_cartridge_pill(), admission_ctx)
    assert not verdict.ok
    assert "active on another node" in verdict.reason


def test_cartridge_reject_event_requires_reason(admission_ctx) -> None:
    verdict = aa.admit({"schema_version": "camelot-cartridge-reject/1"}, admission_ctx)
    assert not verdict.ok
    assert "schema invalid" in verdict.reason

    verdict = aa.admit(
        {"schema_version": "camelot-cartridge-reject/1", "reason": ""},
        admission_ctx,
    )
    assert not verdict.ok
    assert "without reason" in verdict.reason


# ---------------------------------------------------------------------------
# Group G — memory / lifecycle
# ---------------------------------------------------------------------------


def test_promotion_gated_by_contract(admission_ctx, monkeypatch) -> None:
    """A contract that denies promotion_rights blocks the promotion."""
    monkeypatch.setattr(
        admission_ctx.contracts,
        "for_knight",
        lambda knight_id, epoch: {"memory_scopes": {"promotion_rights": False}},
    )
    verdict = aa.admit(make_memory_promotion(), admission_ctx)
    assert not verdict.ok
    assert "promotion_rights" in verdict.reason


def test_promotion_allowed_by_contract(admission_ctx) -> None:
    verdict = aa.admit(make_memory_promotion(), admission_ctx)
    assert verdict.ok, verdict.reason


def test_deletion_must_cascade_all_tiers(admission_ctx) -> None:
    """Cross-cutting invariant I6: deletion cascade completeness."""
    verdict = aa.admit(
        make_deletion_tombstone(tiers_tombstoned=["flash", "stm", "ltm"]),
        admission_ctx,
    )
    assert not verdict.ok
    assert "deletion cascade incomplete" in verdict.reason


def test_deletion_without_authorizer_rejected(admission_ctx) -> None:
    tomb = make_deletion_tombstone()
    tomb["authorized_by"] = ""
    admission_ctx.registry  # no-op, keeps the fixture referenced
    verdict = aa.admit(tomb, admission_ctx)
    assert not verdict.ok
    assert "without authorizer" in verdict.reason


def test_full_deletion_cascade_admits(admission_ctx) -> None:
    verdict = aa.admit(make_deletion_tombstone(), admission_ctx)
    assert verdict.ok, verdict.reason


def test_snapshot_restore_requires_current_epoch(admission_ctx) -> None:
    """Cross-cutting invariant I7: restore re-admits under the current epoch."""
    verdict = aa.admit(
        make_snapshot_restore(
            snapshot_epoch=ADMISSION_EPOCH - 1,
            restore_epoch=ADMISSION_EPOCH - 1,
        ),
        admission_ctx,
    )
    assert not verdict.ok
    assert "restore epoch mismatch" in verdict.reason


def test_snapshot_restore_rejects_future_snapshot(admission_ctx) -> None:
    verdict = aa.admit(
        make_snapshot_restore(
            snapshot_epoch=ADMISSION_EPOCH + 1,
            restore_epoch=ADMISSION_EPOCH,
        ),
        admission_ctx,
    )
    assert not verdict.ok
    assert "snapshot_epoch > restore_epoch" in verdict.reason


def test_snapshot_restore_under_current_epoch_admits(admission_ctx) -> None:
    verdict = aa.admit(
        make_snapshot_restore(
            snapshot_epoch=ADMISSION_EPOCH - 1,
            restore_epoch=ADMISSION_EPOCH,
        ),
        admission_ctx,
    )
    assert verdict.ok, verdict.reason


# ---------------------------------------------------------------------------
# Group H — cross-empire portability
# ---------------------------------------------------------------------------


def test_cross_empire_reissues_under_target_epoch(admission_ctx) -> None:
    verdict = aa.admit(make_cross_empire_admission(), admission_ctx)
    assert verdict.ok, verdict.reason


def test_cross_empire_rejects_memory_transfer(admission_ctx) -> None:
    verdict = aa.admit(
        make_cross_empire_admission(memory_transferred=True), admission_ctx
    )
    assert not verdict.ok
    assert "memory must not travel" in verdict.reason


def test_cross_empire_rejects_capability_exceeding_target_ceiling(
    admission_ctx,
) -> None:
    verdict = aa.admit(
        make_cross_empire_admission(requested_capabilities=["admin.everything"]),
        admission_ctx,
    )
    assert not verdict.ok
    assert "exceed target ceiling" in verdict.reason


def test_cross_empire_rejects_untrusted_source(admission_ctx) -> None:
    verdict = aa.admit(
        make_cross_empire_admission(source_issuer="untrusted-empire"), admission_ctx
    )
    assert not verdict.ok
    assert "not trusted" in verdict.reason


# ---------------------------------------------------------------------------
# Group I — knight contract + truth state + SMT
# ---------------------------------------------------------------------------


def test_knight_contract_admits(admission_ctx) -> None:
    verdict = aa.admit(make_knight_contract(), admission_ctx)
    assert verdict.ok, verdict.reason


def test_knight_cannot_issue_own_contract(admission_ctx) -> None:
    verdict = aa.admit(make_knight_contract(issuer="Sir Codex"), admission_ctx)
    assert not verdict.ok
    assert "cannot issue its own contract" in verdict.reason


def test_knight_contract_ceiling_must_protect_immutable_core(admission_ctx) -> None:
    contract = make_knight_contract()
    contract["enhancement_ceiling"]["may_never_touch"] = ["soul.md"]
    verdict = aa.admit(contract, admission_ctx)
    assert not verdict.ok
    assert "may_never_touch missing" in verdict.reason


def test_knight_contract_auto_apply_must_be_empty(admission_ctx) -> None:
    contract = make_knight_contract()
    contract["enhancement_ceiling"]["auto_apply"] = ["capability_list"]
    verdict = aa.admit(contract, admission_ctx)
    assert not verdict.ok
    assert "auto_apply" in verdict.reason


def test_truth_state_verified_needs_evidence(admission_ctx) -> None:
    verdict = aa.admit(make_truth_state(state="VERIFIED"), admission_ctx)
    assert not verdict.ok
    assert "evidence_ref" in verdict.reason

    verdict = aa.admit(
        make_truth_state(state="VERIFIED", evidence_ref="obs:0001"),
        admission_ctx,
    )
    assert verdict.ok, verdict.reason


def test_smt_invariants_all_sat() -> None:
    """Every SMT invariant in docs/verification.md.smt2 must be satisfiable.

    An UNSAT result means two published invariants contradict each other — the
    rules are not merely decorative, they are jointly realizable.
    """
    z3 = pytest.importorskip("z3", reason="z3-solver not installed")
    assert SMT_FILE.exists(), f"missing {SMT_FILE}"
    solver = z3.Solver()
    solver.add(z3.parse_smt2_file(str(SMT_FILE)))
    result = str(solver.check())
    assert result == "sat", f"Z3 returned {result} — invariants are inconsistent"


# ---------------------------------------------------------------------------
# Group J — full-batch replay determinism
# ---------------------------------------------------------------------------


def _full_batch() -> list[dict]:
    """Golden receipts + fabric chain + every new object family, in order."""
    batch = [
        json.loads(path.read_text(encoding="utf-8"))
        for path in sorted(GOLDEN_DIR.glob("rcp_*.json"))
    ]
    head = batch[-1]["self_hash"]
    height = batch[-1]["chain_height"]
    for i in range(2):
        receipt = make_receipt(
            receipt_id=f"rcp_920{i}",
            chain_height=height + 1 + i,
            parent_hash=head if i == 0 else batch[-1]["self_hash"],
        )
        batch.append(receipt)
        head = receipt["self_hash"]

    batch += [
        make_cartridge_doc(),
        make_cartridge_pill(),
        make_cartridge_admit(
            doc_ref=f"camelot-cartridge-doc/{CARTRIDGE_ID}",
            pill_ref=f"camelot-cartridge-pill/{CARTRIDGE_ID}",
        ),
        make_excalibur_approval(),
        make_qr_pill(),
        make_qr_resolution(),
        make_skill_crystal(
            admitted_by="sentinel-01",
            admission_state="ADMITTED",
            expands_capability=False,
        ),
        make_knight_contract(),
        make_memory_promotion(),
        make_deletion_tombstone(),
        make_snapshot_restore(
            snapshot_epoch=ADMISSION_EPOCH - 1, restore_epoch=ADMISSION_EPOCH
        ),
        make_cross_empire_admission(),
        make_truth_state(state="VERIFIED", evidence_ref="obs:0001"),
    ]
    return batch


def _replay(batch: list[dict]) -> tuple[bool, str | None, str]:
    """Replay a batch against a fresh context; return (ok, reason, head)."""
    ctx = make_ctx()
    for obj in batch:
        # A resolution consumes the pill it names, exactly as scanning would.
        if obj.get("schema_version") == "camelot-qr-resolution/1":
            ctx.registry.mark_consumed(obj["pill_id"])
        verdict = aa.admit(obj, ctx)
        if not verdict.ok:
            return False, verdict.reason, ctx.ledger.head_hash
        if "self_hash" in obj:
            _advance(ctx, obj)
    return True, None, ctx.ledger.head_hash


def test_full_harness_replay_is_deterministic() -> None:
    """Rebuild and replay the full chain twice — must be byte-identical."""
    batch = _full_batch()
    ok1, reason1, head1 = _replay(batch)
    ok2, reason2, head2 = _replay(batch)

    assert ok1, f"first replay failed: {reason1}"
    assert ok2, f"second replay failed: {reason2}"
    assert head1 == head2, "replay nondeterminism detected"
    assert head1.startswith("sha256:") and len(head1) == 71


def test_full_batch_replay_reports_the_failing_object() -> None:
    """A single poisoned object is reported with its precise reason."""
    batch = _full_batch()
    batch.append(make_qr_pill(single_use=False))
    ok, reason, _ = _replay(batch)
    assert not ok
    assert "single_use" in reason
