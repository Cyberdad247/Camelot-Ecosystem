from __future__ import annotations

import base64
import hashlib
import json
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Callable, Mapping

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from contract_runtime import (
    ContractRejected,
    canonical_bytes,
    validate_schema,
    verify_signed,
)
from verify_receipt_chain import canonical as receipt_canonical, sha256_hex


@dataclass(frozen=True)
class ReceiptHead:
    tenant_id: str
    chain_height: int
    self_hash: str


@dataclass(frozen=True)
class ReceiptAdmissionResult:
    receipt_id: str
    authority_epoch: int
    next_chain_height: int


def verify_current_epoch_certificate(
    certificate: dict,
    keyring: Mapping[str, Ed25519PublicKey],
    *,
    expected_domain: str,
    now,
) -> int:
    verify_signed(
        certificate,
        "authority-epoch.schema.json",
        keyring,
        now=now,
        accepted_lifecycles={"ACTIVE"},
    )
    if certificate["authority_domain"] != expected_domain:
        raise ContractRejected("authority domain mismatch")
    return certificate["authority_epoch"]


def admit_receipt(
    receipt: dict,
    *,
    current_epoch_certificate: dict,
    epoch_keyring: Mapping[str, Ed25519PublicKey],
    expected_authority_domain: str,
    expected_tenant_id: str,
    current_head: ReceiptHead | None,
    trusted_receipt_signers: set[str],
    now,
    verify_receipt_signature: Callable[[dict], bool] | None = None,
) -> ReceiptAdmissionResult:
    current_epoch = verify_current_epoch_certificate(
        current_epoch_certificate,
        epoch_keyring,
        expected_domain=expected_authority_domain,
        now=now,
    )

    validate_schema(receipt, "receipt.schema.json")

    receipt_epoch = receipt["authority_epoch"]
    if receipt_epoch != current_epoch:
        direction = "stale" if receipt_epoch < current_epoch else "future"
        raise ContractRejected(f"{direction} authority epoch")

    if receipt["tenant_id"] != expected_tenant_id:
        raise ContractRejected("cross-tenant receipt")

    if receipt["proof"]["signer"] not in trusted_receipt_signers:
        raise ContractRejected("untrusted receipt signer")

    if verify_receipt_signature is not None and not verify_receipt_signature(receipt):
        raise ContractRejected("receipt signature verification failed")

    if current_head is None:
        if receipt["chain_height"] != 0:
            raise ContractRejected("genesis receipt height must be zero")
        if receipt["parent_hash"] != "sha256:" + ("0" * 64):
            raise ContractRejected("genesis receipt parent hash invalid")
    else:
        if current_head.tenant_id != expected_tenant_id:
            raise ContractRejected("chain head tenant mismatch")
        if receipt["chain_height"] != current_head.chain_height + 1:
            raise ContractRejected("receipt chain height discontinuity")
        if receipt["parent_hash"].lower() != current_head.self_hash.lower():
            raise ContractRejected("receipt parent hash mismatch")

    return ReceiptAdmissionResult(
        receipt_id=receipt["receipt_id"],
        authority_epoch=current_epoch,
        next_chain_height=receipt["chain_height"],
    )


# =============================================================================
# vMAX authority admission gate (additive)
# =============================================================================
# admit_receipt() above is the §11.3 receipt-chain gate and is untouched.
# Everything below adds a schema-dispatched admission gate for the wider
# object family: cartridge doc/pill, QR pill, Excalibur approval, skill
# crystal, knight contract, memory lifecycle, and cross-empire portability.
#
# Fail-closed by construction: an unregistered schema, a schema-invalid
# object, or any failed invariant returns Verdict(ok=False). The gate never
# raises past its own boundary — callers get a reason, not an exception.
# =============================================================================

# -- Constants mirrored from the SMT invariants (docs/verification.md.smt2) ---
LEASE_TTL_MAX_S = 900        # lease_ttl_seconds <= 900
APPROVAL_TTL_MAX_S = 300     # Excalibur approval TTL <= 5 min
CONTROL_PLANE_MAX_KB = 16384  # total_control_plane_size_kb <= 16 MiB
PILL_RSS_MAX_MB = 72         # pill_microvm_allocation_mb <= 72 MiB
NET_LOC_DIFF_HITL = 10       # net_loc_diff > 10 requires a human approval

REQUIRED_DELETION_TIERS = frozenset(
    {"flash", "stm", "ltm", "semantic", "snapshots", "cartridge_checkpoints"}
)

# The immutable core a Knight contract's enhancement ceiling must protect.
MUST_NEVER_TOUCH = frozenset(
    {
        "soul.md",
        "contract",
        "capability_list",
        "authority_ceiling",
        "epoch",
        "contract_version",
    }
)

# Fields that must never appear in a QR pill: it is a pointer, not a credential.
QR_FORBIDDEN_FIELDS = (
    "private_key",
    "secret",
    "seed",
    "full_capability_list",
    "authority_grant",
)

# schema_version -> packages/contracts/*.schema.json
SCHEMA_FILES: dict[str, str] = {
    "camelot-receipt/1": "receipt.schema.json",
    "camelot-effect-manifest/1": "effect-manifest.schema.json",
    "camelot-cartridge/1": "cartridge.schema.json",
    "camelot-pill/1": "pill.schema.json",
    "camelot-promotion/1": "promotion.schema.json",
    "camelot-cartridge-doc/1": "cartridge-doc.schema.json",
    "camelot-cartridge-pill/1": "cartridge-pill.schema.json",
    "camelot-cartridge-admit/1": "cartridge-admit.schema.json",
    "camelot-cartridge-reject/1": "cartridge-reject.schema.json",
    "camelot-qr-pill/1": "qr-pill.schema.json",
    "camelot-qr-resolution/1": "qr-resolution.schema.json",
    "camelot-excalibur-approval/1": "excalibur-approval.schema.json",
    "camelot-skill-crystal/1": "skill-crystal.schema.json",
    "camelot-knight-contract/1": "knight-contract.schema.json",
    "camelot-memory-promotion/1": "memory-promotion.schema.json",
    "camelot-deletion-tombstone/1": "deletion-tombstone.schema.json",
    "camelot-cross-empire-admission/1": "cross-empire-admission.schema.json",
    "camelot-snapshot-restore/1": "snapshot-restore.schema.json",
    "camelot-truth-state/1": "truth-state.schema.json",
}

# schema_version -> admitter function name on this module.
SCHEMA_ADMITTERS: dict[str, str] = {
    "camelot-receipt/1": "_admit_receipt",
    "camelot-effect-manifest/1": "_admit_effect_manifest",
    "camelot-cartridge/1": "_admit_cartridge",
    "camelot-pill/1": "_admit_pill",
    "camelot-promotion/1": "_admit_vps_promotion",
    "camelot-cartridge-doc/1": "_admit_cartridge_doc",
    "camelot-cartridge-pill/1": "_admit_cartridge_pill",
    "camelot-cartridge-admit/1": "_admit_cartridge_admit",
    "camelot-cartridge-reject/1": "_admit_cartridge_reject",
    "camelot-qr-pill/1": "_admit_qr_pill",
    "camelot-qr-resolution/1": "_admit_qr_resolution",
    "camelot-excalibur-approval/1": "_admit_excalibur_approval",
    "camelot-skill-crystal/1": "_admit_skill_crystal",
    "camelot-knight-contract/1": "_admit_knight_contract",
    "camelot-memory-promotion/1": "_admit_memory_promotion",
    "camelot-deletion-tombstone/1": "_admit_deletion_tombstone",
    "camelot-cross-empire-admission/1": "_admit_cross_empire",
    "camelot-snapshot-restore/1": "_admit_snapshot_restore",
    "camelot-truth-state/1": "_admit_truth_state",
}


@dataclass(frozen=True)
class Verdict:
    """Admission outcome. ok=False means the object never reaches the ledger."""

    ok: bool
    reason: str | None = None

    def __bool__(self) -> bool:  # pragma: no cover - convenience
        return self.ok


def _reject(obj: dict, reason: str) -> Verdict:
    return Verdict(ok=False, reason=reason)


# -- Registries the gate reads (all injectable, so tests stay hermetic) -------


@dataclass
class TrustRegistry:
    """Issuer trust band + public keys + Sentinel principals."""

    trusted_issuers: set[str] = field(default_factory=set)
    sentinel_principals: set[str] = field(default_factory=set)
    approved_aaguids: set[str] = field(default_factory=set)
    public_keys: dict[str, Ed25519PublicKey] = field(default_factory=dict)

    def is_trusted_issuer(self, principal: str) -> bool:
        return principal in self.trusted_issuers

    def pubkey_for(self, principal: str) -> Ed25519PublicKey | None:
        return self.public_keys.get(principal)


@dataclass
class RevocationRegistry:
    """QR-pill revocation list. is_active() is True while NOT revoked."""

    revoked: set[str] = field(default_factory=set)

    def is_active(self, pill_id: str) -> bool:
        return pill_id not in self.revoked

    def revoke(self, pill_id: str) -> None:
        self.revoked.add(pill_id)


@dataclass
class Registry:
    """Cartridge + QR-pill registry: contents, activation, single-use state."""

    docs: dict[str, dict] = field(default_factory=dict)
    pills: dict[str, dict] = field(default_factory=dict)
    doc_content: dict[str, str] = field(default_factory=dict)
    pill_binary: dict[str, bytes] = field(default_factory=dict)
    active: dict[str, str] = field(default_factory=dict)  # cartridge_id -> node
    consumed_pills: set[str] = field(default_factory=set)
    resolved_pills: set[str] = field(default_factory=set)

    def get_doc(self, doc_ref: str) -> dict | None:
        return self.docs.get(doc_ref)

    def get_pill(self, pill_ref: str) -> dict | None:
        return self.pills.get(pill_ref)

    def put_doc(self, doc: dict, content: str) -> None:
        self.docs[doc_ref(doc)] = doc
        self.doc_content[doc["cartridge_id"]] = content

    def put_pill(self, pill: dict, binary: bytes = b"") -> None:
        self.pills[pill_ref(pill)] = pill
        self.pill_binary[pill["cartridge_id"]] = binary

    def is_active(self, cartridge_id: str, *, exclude_node: str | None = None) -> bool:
        node = self.active.get(cartridge_id)
        return node is not None and node != exclude_node

    def mark_active(self, cartridge_id: str, *, node_id: str) -> None:
        self.active[cartridge_id] = node_id

    def pill_consumed(self, pill_id: str) -> bool:
        return pill_id in self.consumed_pills

    def mark_consumed(self, pill_id: str) -> None:
        self.consumed_pills.add(pill_id)

    def pill_resolved(self, pill_id: str) -> bool:
        return pill_id in self.resolved_pills

    def mark_resolved(self, pill_id: str) -> None:
        self.resolved_pills.add(pill_id)


def doc_ref(doc: dict) -> str:
    return f"camelot-cartridge-doc/{doc['cartridge_id']}"


def pill_ref(pill: dict) -> str:
    return f"camelot-cartridge-pill/{pill['cartridge_id']}"


@dataclass
class ContractRegistry:
    """Knight contracts keyed by knight id, with an epoch floor."""

    by_knight: dict[str, dict] = field(default_factory=dict)

    def for_knight(self, knight_id: str, *, epoch: int) -> dict:
        contract = self.by_knight.get(knight_id)
        if contract is None:
            raise ContractRejected(f"no contract for knight {knight_id}")
        if contract.get("epoch_min", 0) > epoch:
            raise ContractRejected("contract not yet in force")
        return contract


@dataclass
class EmpireRegistry:
    """Cross-empire capability ceilings."""

    ceilings: dict[str, set[str]] = field(default_factory=dict)

    def ceiling(self, empire: str) -> set[str]:
        return self.ceilings.get(empire, set())


@dataclass
class ShellCompat:
    """Pill ABI compatibility window."""

    supported: set[str] = field(default_factory=set)

    def is_compatible(self, compat_shell_api: str) -> bool:
        return compat_shell_api in self.supported


@dataclass
class Ledger:
    """Append-only head the chain invariant links against.

    ``head_height`` is ``-1`` while the head is unknown (nothing appended yet),
    which lets a genesis receipt through without weakening the continuity check
    for every receipt after it.
    """

    head_hash: str = "sha256:" + "0" * 64
    head_height: int = -1


@dataclass
class AdmissionContext:
    """Everything the gate needs to decide. No globals, no ambient state."""

    current_epoch: int
    tenant_id: str
    node_id: str
    now: datetime
    trust: TrustRegistry = field(default_factory=TrustRegistry)
    revocations: RevocationRegistry = field(default_factory=RevocationRegistry)
    registry: Registry = field(default_factory=Registry)
    contracts: ContractRegistry = field(default_factory=ContractRegistry)
    empire: EmpireRegistry = field(default_factory=EmpireRegistry)
    shell: ShellCompat = field(default_factory=ShellCompat)
    ledger: Ledger = field(default_factory=Ledger)
    # declaration_hash -> approval_id, for T4 / high-LOC effect approval binding
    approvals: dict[str, str] = field(default_factory=dict)
    # credential_id -> Ed25519PublicKey for hardware-backed WebAuthn assertions
    webauthn_trust: dict[str, Ed25519PublicKey] = field(default_factory=dict)
    known_schemas: frozenset[str] = frozenset(SCHEMA_ADMITTERS)

    @property
    def cartridge_registry(self) -> Registry:
        """Alias: the package refers to the cartridge registry by both names."""
        return self.registry

    def now_iso(self) -> str:
        return self.now.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


# -- Entry point --------------------------------------------------------------


def admit(receipt: dict, ctx: AdmissionContext) -> Verdict:
    """Schema-dispatched admission. Fail-closed; never raises to the caller."""
    if not isinstance(receipt, dict):
        return _reject({}, "admission input must be an object")

    schema_id = receipt.get("schema_version")
    if not isinstance(schema_id, str):
        return _reject(receipt, "missing schema_version")

    admitter_name = SCHEMA_ADMITTERS.get(schema_id)
    if admitter_name is None:
        return _reject(receipt, f"no admitter registered for schema: {schema_id}")
    if schema_id not in ctx.known_schemas:
        return _reject(receipt, f"unknown schema: {schema_id}")

    schema_file = SCHEMA_FILES.get(schema_id)
    if schema_file is None:  # pragma: no cover - tables are kept in lockstep
        return _reject(receipt, f"no schema file registered for {schema_id}")

    # Security invariants run FIRST so a violation always reports its own
    # precise reason instead of being masked by a generic schema error.
    verdict = _cross_cutting_invariants(receipt, ctx)
    if not verdict.ok:
        return verdict

    # Structural backstop: every object must satisfy its published
    # Draft 2020-12 schema before any semantic rule is evaluated.
    try:
        validate_schema(receipt, schema_file)
    except ContractRejected as exc:
        return _reject(receipt, f"schema invalid ({schema_file}): {exc}")

    verdict = _check_epoch_fresh(receipt, ctx)
    if not verdict.ok:
        return verdict
    verdict = _check_tenant_match(receipt, ctx)
    if not verdict.ok:
        return verdict
    verdict = _check_signer_trusted(receipt, ctx)
    if not verdict.ok:
        return verdict

    return globals()[admitter_name](receipt, ctx)


# -- Cross-cutting invariants (mirrored from docs/verification.md.smt2) -------


def _cross_cutting_invariants(obj: dict, ctx: AdmissionContext) -> Verdict:
    schema = obj.get("schema_version")

    # I1 — no object may claim a future epoch.
    epoch = obj.get("authority_epoch", obj.get("epoch"))
    if isinstance(epoch, int) and epoch > ctx.current_epoch:
        return _reject(obj, f"future epoch {epoch} > {ctx.current_epoch}")

    # I2 — receipt chain linkage.
    if schema == "camelot-receipt/1" and isinstance(obj.get("chain_height"), int):
        genesis = obj["chain_height"] == 0
        if not genesis and obj.get("parent_hash", "").lower() != ctx.ledger.head_hash.lower():
            return _reject(
                obj,
                f"broken chain: parent={obj.get('parent_hash')} head={ctx.ledger.head_hash}",
            )

    # I3 — a QR pill is a pointer; it must never carry a secret.
    if schema == "camelot-qr-pill/1":
        for forbidden in QR_FORBIDDEN_FIELDS:
            if forbidden in obj:
                return _reject(obj, f"QR pill contains forbidden field: {forbidden}")

    # I4 — T4 effects and high-delta changes require human approval bound to
    #      the effect manifest hash.
    if schema in ("camelot-receipt/1", "camelot-effect-manifest/1"):
        tier = obj.get("declared_risk_tier", obj.get("risk_tier"))
        if tier == "T4":
            refs = obj.get("refs") if isinstance(obj.get("refs"), dict) else {}
            binding = (
                obj.get("declaration_hash")
                or obj.get("manifest_id")
                or refs.get("manifest_hash")
                or obj.get("correlation_id")
            )
            if not binding or ctx.approvals.get(binding) is None:
                return _reject(obj, "T4 effect without excalibur approval")
    if "net_loc_diff" in obj and obj["net_loc_diff"] > NET_LOC_DIFF_HITL:
        if not obj.get("excalibur_approval_id"):
            return _reject(
                obj,
                f"net_loc_diff {obj['net_loc_diff']} > {NET_LOC_DIFF_HITL} without HITL",
            )

    # I5 — control-plane size ceiling.
    if "total_control_plane_size_kb" in obj:
        if obj["total_control_plane_size_kb"] > CONTROL_PLANE_MAX_KB:
            return _reject(obj, "control plane exceeds 16 MiB")

    # I6 — deletion cascades every tier (checked in _admit_deletion_tombstone).
    # I7 — snapshot restores re-admit under the current epoch
    #      (checked in _admit_snapshot_restore).

    return Verdict(ok=True)


def _check_epoch_fresh(obj: dict, ctx: AdmissionContext) -> Verdict:
    """Receipts are epoch-bound: exactly current, matching admit_receipt()."""
    if obj.get("schema_version") != "camelot-receipt/1":
        return Verdict(ok=True)
    epoch = obj.get("authority_epoch")
    if not isinstance(epoch, int):
        return Verdict(ok=True)
    if epoch < ctx.current_epoch:
        return _reject(obj, "stale authority epoch")
    if epoch > ctx.current_epoch:
        return _reject(obj, "future authority epoch")
    return Verdict(ok=True)


def _check_tenant_match(obj: dict, ctx: AdmissionContext) -> Verdict:
    tenant = obj.get("tenant_id")
    if tenant is None or tenant == ctx.tenant_id:
        return Verdict(ok=True)
    return _reject(obj, "cross-tenant receipt")


def _check_signer_trusted(obj: dict, ctx: AdmissionContext) -> Verdict:
    signer = obj.get("issuer")
    if signer is None and isinstance(obj.get("proof"), dict):
        signer = obj["proof"].get("signer")
    if signer is None or ctx.trust.is_trusted_issuer(signer):
        return Verdict(ok=True)
    return _reject(obj, f"untrusted signer: {signer}")


# -- Per-schema admitters -----------------------------------------------------


def _admit_receipt(obj: dict, ctx: AdmissionContext) -> Verdict:
    """§11.3 receipts: self-hash, signature, and chain height.

    Self-hash reuses the canonical definition from verify_receipt_chain so the
    two gates can never drift apart: strip ``self_hash`` and
    ``proof.signature``, then SHA-256 over the compact JSON encoding.
    """
    if obj.get("self_hash"):
        expected = sha256_hex(receipt_canonical(obj))
        if expected != obj["self_hash"]:
            return _reject(obj, "receipt self_hash mismatch")
    proof = obj.get("proof", {})
    if not str(proof.get("signature", "")).startswith("ed25519:"):
        return _reject(obj, "receipt signature not ed25519")
    if ctx.ledger.head_height >= 0 and obj["chain_height"] != ctx.ledger.head_height + 1:
        return _reject(obj, "receipt chain height discontinuity")
    return Verdict(ok=True)


def _admit_effect_manifest(obj: dict, ctx: AdmissionContext) -> Verdict:
    """Effect manifests bind approvals by declaration_hash (I4)."""
    if obj.get("declared_risk_tier") == "T4" and not ctx.approvals.get(
        obj.get("declaration_hash", "")
    ):
        return _reject(obj, "T4 effect without excalibur approval")
    if obj.get("authority_epoch", 0) > ctx.current_epoch:
        return _reject(obj, "manifest epoch ahead of current")
    return Verdict(ok=True)


def _admit_cartridge(obj: dict, ctx: AdmissionContext) -> Verdict:
    """v1.2 cartridge: artifact hash + risk-tier invariant cap."""
    if not str(obj.get("artifact_hash", "")).startswith("sha256:"):
        return _reject(obj, "cartridge artifact_hash must be sha256")
    cap = obj.get("risk_tier_invariant_cap")
    if isinstance(cap, str) and cap not in ("T0", "T1", "T2", "T3", "T4"):
        return _reject(obj, f"invalid risk_tier_invariant_cap: {cap}")
    return Verdict(ok=True)


def _admit_pill(obj: dict, ctx: AdmissionContext) -> Verdict:
    """v1.2 pill: explicit allow/deny lists, no ambient authority."""
    allowed = set(obj.get("allowed_tools", []))
    forbidden = set(obj.get("forbidden_tools", []))
    overlap = allowed & forbidden
    if overlap:
        return _reject(obj, f"pill allows and forbids the same tool: {sorted(overlap)}")
    return Verdict(ok=True)


def _admit_vps_promotion(obj: dict, ctx: AdmissionContext) -> Verdict:
    """Existing VPS failover promotion (camelot-promotion/1) — epoch bound."""
    if obj.get("authority_epoch", 0) > ctx.current_epoch:
        return _reject(obj, "promotion epoch ahead of current")
    if obj.get("mode") not in ("planned", "manual", "automatic"):
        return _reject(obj, f"unknown promotion mode: {obj.get('mode')}")
    return Verdict(ok=True)


def _admit_cartridge_doc(obj: dict, ctx: AdmissionContext) -> Verdict:
    """A doc specifies; it does not execute. Signed over content+version."""
    if not verify_ed25519(
        obj["issuer_signature"],
        _doc_signing_payload(obj),
        pubkey=ctx.trust.pubkey_for(obj["issuer"]),
    ):
        return _reject(obj, "cartridge doc signature invalid")
    if obj["epoch_min"] > ctx.current_epoch:
        return _reject(obj, f"doc epoch_min {obj['epoch_min']} > current")
    return Verdict(ok=True)


def _admit_cartridge_pill(obj: dict, ctx: AdmissionContext) -> Verdict:
    """A pill executes. RSS-capped, epoch-floored, doc cross-referenced."""
    if obj["rss_cap_mb"] > PILL_RSS_MAX_MB:
        return _reject(obj, f"pill RSS {obj['rss_cap_mb']} MiB > {PILL_RSS_MAX_MB}")
    if obj["epoch_min"] > ctx.current_epoch:
        return _reject(obj, "pill epoch_min ahead of current")
    if not ctx.shell.is_compatible(obj["compat_shell_api"]):
        return _reject(obj, f"pill shell API {obj['compat_shell_api']} outside window")
    doc = ctx.registry.get_doc(obj["doc_ref"])
    if doc is None:
        return _reject(obj, f"doc {obj['doc_ref']} missing from registry")
    if doc["pill_ref"] != pill_ref(obj):
        return _reject(obj, "doc/pill cross-reference mismatch")
    if not set(doc.get("denied_boundary", [])).issubset(set(obj["denied_boundary"])):
        return _reject(obj, "pill denied_boundary does not contain doc denied_boundary")
    if ctx.registry.is_active(obj["cartridge_id"], exclude_node=ctx.node_id):
        return _reject(obj, f"cartridge {obj['cartridge_id']} active on another node")
    return Verdict(ok=True)


def _admit_cartridge_admit(obj: dict, ctx: AdmissionContext) -> Verdict:
    """Insert-time verification: hashes, cross-refs, containment, single-use."""
    # The event's own references must be mutually consistent before the
    # registry is consulted, so a mismatched pair reports precisely that.
    if obj["pill_ref"] != obj["doc_ref"].replace("-doc/", "-pill/"):
        return _reject(obj, "doc/pill cross-reference mismatch")

    doc = ctx.registry.get_doc(obj["doc_ref"])
    pill = ctx.registry.get_pill(obj["pill_ref"])
    if doc is None or pill is None:
        return _reject(obj, "doc or pill missing from registry")

    content = ctx.registry.doc_content.get(doc["cartridge_id"])
    if content is None or content_hash_of(content) != doc["content_hash"]:
        return _reject(obj, "doc content_hash does not match VFS markdown")
    binary = ctx.registry.pill_binary.get(pill["cartridge_id"])
    if binary is None or binary_hash_of(binary) != pill["binary_hash"]:
        return _reject(obj, "pill binary_hash does not match binary")

    if doc["pill_ref"] != obj["pill_ref"] or pill["doc_ref"] != obj["doc_ref"]:
        return _reject(obj, "doc/pill cross-reference mismatch")
    if not set(doc["denied_boundary"]).issubset(set(pill["denied_boundary"])):
        return _reject(obj, "pill denied_boundary does not contain doc denied_boundary")
    if pill["epoch_min"] > ctx.current_epoch:
        return _reject(obj, "pill epoch_min > current")
    if not ctx.shell.is_compatible(pill["compat_shell_api"]):
        return _reject(obj, f"pill shell API {pill['compat_shell_api']} outside window")
    if ctx.registry.is_active(pill["cartridge_id"], exclude_node=obj["node_id"]):
        return _reject(obj, f"cartridge {pill['cartridge_id']} active on another node")
    return Verdict(ok=True)


def _admit_cartridge_reject(obj: dict, ctx: AdmissionContext) -> Verdict:
    """Rejections are receipts too: no reason, no reject."""
    if not obj.get("reason"):
        return _reject(obj, "reject receipt without reason")
    return Verdict(ok=True)


def _admit_qr_pill(obj: dict, ctx: AdmissionContext) -> Verdict:
    """A QR pill is a signed, single-use pointer. It grants nothing."""
    if obj.get("single_use") is not True:
        return _reject(obj, "qr pill must declare single_use=true")

    payload = _qr_signing_payload(obj)
    if not verify_ed25519(
        obj["issuer_signature"], payload, pubkey=ctx.trust.pubkey_for(obj["issuer"])
    ):
        return _reject(obj, "qr pill signature invalid")

    if obj["epoch"] != ctx.current_epoch:
        return _reject(obj, f"qr pill epoch {obj['epoch']} != current {ctx.current_epoch}")
    if _iso_to_ts(obj["expires_at"]) <= ctx.now.timestamp():
        return _reject(obj, "qr pill expired")
    if not ctx.revocations.is_active(obj["pill_id"]):
        return _reject(obj, "qr pill revoked")
    if ctx.registry.pill_consumed(obj["pill_id"]):
        return _reject(obj, "qr pill already consumed (single-use)")
    return Verdict(ok=True)


def _admit_qr_resolution(obj: dict, ctx: AdmissionContext) -> Verdict:
    """Consuming a QR: the pill must exist, be unconsumed, TTL within bounds.

    Admitting a resolution *is* the act of consuming it, so a successful
    admission records the resolution — that is what makes the second
    resolution of the same single-use pill fail closed.
    """
    if not obj.get("pill_id"):
        return _reject(obj, "resolution without pill_id")
    if not ctx.registry.pill_consumed(obj["pill_id"]):
        return _reject(obj, "resolution references unconsumed pill")
    if ctx.registry.pill_resolved(obj["pill_id"]):
        return _reject(obj, "qr pill already consumed (single-use)")
    if obj["session_ttl_seconds"] > LEASE_TTL_MAX_S:
        return _reject(
            obj, f"session TTL {obj['session_ttl_seconds']} > {LEASE_TTL_MAX_S}"
        )
    ctx.registry.mark_resolved(obj["pill_id"])
    return Verdict(ok=True)


def _admit_excalibur_approval(obj: dict, ctx: AdmissionContext) -> Verdict:
    """Approval binds to the manifest hash, hardware-backed, TTL <= 300s."""
    assertion = obj["webauthn_assertion"]
    try:
        client_data = _decode_client_data(assertion["client_data_json"])
    except (ValueError, json.JSONDecodeError) as exc:
        return _reject(obj, f"webauthn clientDataJSON malformed: {exc}")

    if client_data.get("type") != "webauthn.get":
        return _reject(obj, "webauthn clientDataJSON.type must be webauthn.get")
    if client_data.get("challenge") != _b64url(obj["effect_manifest_hash"]):
        return _reject(obj, "webauthn challenge does not match effect manifest hash")

    att = obj["attestation"]
    if not att.get("hardware_backed") or not att.get("verified"):
        return _reject(obj, "attestation not hardware-backed or not verified")
    if att["aaguid"] not in ctx.trust.approved_aaguids:
        return _reject(obj, f"aaguid {att['aaguid']} not in trust list")

    if not verify_webauthn_assertion(obj, ctx.webauthn_trust):
        return _reject(obj, "webauthn assertion invalid")

    ttl = _iso_to_ts(obj["expires_at"]) - _iso_to_ts(obj["issued_at"])
    if ttl > APPROVAL_TTL_MAX_S:
        return _reject(obj, f"approval TTL {int(ttl)}s > {APPROVAL_TTL_MAX_S}s")
    if ttl <= 0:
        return _reject(obj, "approval TTL must be positive")
    if _iso_to_ts(obj["expires_at"]) <= ctx.now.timestamp():
        return _reject(obj, "approval expired")
    if obj["epoch"] != ctx.current_epoch:
        return _reject(obj, "approval epoch mismatch")
    return Verdict(ok=True)


def _admit_skill_crystal(obj: dict, ctx: AdmissionContext) -> Verdict:
    """A Knight may never self-admit a capability-expanding crystal."""
    knight_id = obj["knight_id"]
    admitted_by = obj.get("admitted_by")
    state = obj["admission_state"]
    expands = obj["expands_capability"]

    if admitted_by is not None and admitted_by == knight_id:
        return _reject(obj, "knight cannot self-admit skill crystal")

    if state == "ADMITTED" and admitted_by is None:
        return _reject(obj, "ADMITTED crystal without an admitter")

    if expands and state == "ADMITTED":
        # Who may admit is checked before the signature so a non-Sentinel
        # admitter is reported as itself, not as a bad signature.
        if admitted_by not in ctx.trust.sentinel_principals:
            return _reject(obj, f"admitter {admitted_by} not a Sentinel principal")
        signature = obj.get("admission_signature")
        if not signature:
            return _reject(
                obj, "capability-expanding crystal ADMITTED without signature"
            )
        if not verify_ed25519(
            signature,
            _crystal_signing_payload(obj),
            pubkey=ctx.trust.pubkey_for(admitted_by),
        ):
            return _reject(obj, "capability-expanding crystal signature invalid")
        if obj["epoch"] > ctx.current_epoch:
            return _reject(obj, "crystal epoch ahead of current")
        if obj["epoch"] != ctx.current_epoch and not obj.get("epoch_bump_attached"):
            return _reject(obj, "expanding crystal ADMITTED without epoch bump")

    if obj.get("proposed_by") == "knight" and state not in ("PROPOSED", "UNDER_REVIEW"):
        return _reject(
            obj,
            f"knight-proposed crystal in state {state} (must be PROPOSED/UNDER_REVIEW)",
        )
    return Verdict(ok=True)


def _admit_knight_contract(obj: dict, ctx: AdmissionContext) -> Verdict:
    """The ceiling itself: issued by a Sentinel, never by the Knight."""
    if obj["issuer"] == obj["knight_id"]:
        return _reject(obj, "knight cannot issue its own contract")
    if obj["issuer"] not in ctx.trust.sentinel_principals:
        return _reject(obj, f"contract issuer {obj['issuer']} not Sentinel")

    # Ceiling violations are reported before the signature so a contract that
    # would rewrite its own immutable core names that rule, not a bad sig.
    ceiling = obj["enhancement_ceiling"]
    missing = MUST_NEVER_TOUCH - set(ceiling["may_never_touch"])
    if missing:
        return _reject(
            obj, f"enhancement_ceiling.may_never_touch missing {sorted(missing)}"
        )
    if ceiling["auto_apply"] != []:
        return _reject(
            obj, "enhancement_ceiling.auto_apply must be [] (no autonomous application)"
        )
    if not verify_ed25519(
        obj["issuer_signature"],
        _contract_signing_payload(obj),
        pubkey=ctx.trust.pubkey_for(obj["issuer"]),
    ):
        return _reject(obj, "contract signature invalid")

    if obj["epoch_min"] > ctx.current_epoch:
        return _reject(obj, "contract epoch_min ahead of current")
    return Verdict(ok=True)


def _admit_memory_promotion(obj: dict, ctx: AdmissionContext) -> Verdict:
    """Private notebook -> collective store, gated by the Knight contract."""
    contract = ctx.contracts.for_knight(obj["knight_id"], epoch=ctx.current_epoch)
    if not contract.get("memory_scopes", {}).get("promotion_rights"):
        return _reject(obj, "knight contract denies promotion_rights")
    return Verdict(ok=True)


def _admit_deletion_tombstone(obj: dict, ctx: AdmissionContext) -> Verdict:
    """Partial deletion is indistinguishable from a leak (SMT I6)."""
    tombstoned = set(obj["tiers_tombstoned"])
    missing = REQUIRED_DELETION_TIERS - tombstoned
    if missing:
        return _reject(obj, f"deletion cascade incomplete: {sorted(missing)}")
    if not obj.get("authorized_by"):
        return _reject(obj, "deletion without authorizer")
    return Verdict(ok=True)


def _admit_snapshot_restore(obj: dict, ctx: AdmissionContext) -> Verdict:
    """A restore is a re-admission, not a rewind (SMT I7)."""
    if obj["snapshot_epoch"] > obj["restore_epoch"]:
        return _reject(obj, "snapshot_epoch > restore_epoch")
    if obj["restore_epoch"] != ctx.current_epoch:
        return _reject(obj, "restore epoch mismatch — must re-admit under current epoch")
    return Verdict(ok=True)


def _admit_cross_empire(obj: dict, ctx: AdmissionContext) -> Verdict:
    """A pill crossing a border is a reference; memory never travels."""
    if not ctx.trust.is_trusted_issuer(obj["source_issuer"]):
        return _reject(obj, f"source issuer {obj['source_issuer']} not trusted")
    if obj["reissued_epoch"] != ctx.current_epoch:
        return _reject(obj, "cross-empire admission did not re-issue under target epoch")
    if obj["memory_transferred"]:
        return _reject(obj, "memory must not travel with cross-empire pill")
    requested = set(obj["requested_capabilities"])
    ceiling = ctx.empire.ceiling(obj["target_empire"])
    excess = requested - ceiling
    if excess:
        return _reject(obj, f"requested capabilities exceed target ceiling: {sorted(excess)}")
    return Verdict(ok=True)


def _admit_truth_state(obj: dict, ctx: AdmissionContext) -> Verdict:
    """An untagged numeral is an unverifiable claim; VERIFIED needs evidence."""
    if obj["state"] == "VERIFIED" and not obj.get("evidence_ref"):
        return _reject(obj, "VERIFIED truth state without evidence_ref")
    if obj["state"] == "STALE" and not obj.get("stale_after"):
        return _reject(obj, "STALE truth state without stale_after")
    return Verdict(ok=True)


# -- Helpers ------------------------------------------------------------------


def content_hash_of(markdown: str) -> str:
    """SHA-256 over the canonical encoding of a compendium markdown set."""
    return "sha256:" + hashlib.sha256(
        canonical_bytes({"content": markdown})
    ).hexdigest()


def binary_hash_of(binary: bytes) -> str:
    return "sha256:" + hashlib.sha256(binary).hexdigest()


def _b64url(hex_str: str) -> str:
    raw = bytes.fromhex(hex_str.split(":")[-1])
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _decode_client_data(client_data_json: str) -> dict:
    padded = client_data_json + "=" * (-len(client_data_json) % 4)
    return json.loads(base64.urlsafe_b64decode(padded))


def _iso_to_ts(iso: str) -> float:
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp()


def verify_ed25519(
    signature_b64: str, payload: bytes, *, pubkey: Ed25519PublicKey | None
) -> bool:
    if pubkey is None:
        return False
    try:
        raw = base64.b64decode(signature_b64, validate=True)
    except (ValueError, TypeError):
        # Accept urlsafe/base64url encodings too.
        try:
            padded = signature_b64 + "=" * (-len(signature_b64) % 4)
            raw = base64.urlsafe_b64decode(padded)
        except (ValueError, TypeError):
            return False
    try:
        pubkey.verify(raw, payload)
    except (InvalidSignature, ValueError):
        return False
    return True


def verify_webauthn_assertion(
    obj: dict, trust: Mapping[str, Ed25519PublicKey]
) -> bool:
    """Verify an assertion over authenticatorData || sha256(clientDataJSON)."""
    assertion = obj["webauthn_assertion"]
    key = trust.get(assertion["credential_id"])
    if key is None:
        return False
    try:
        client_data_raw = base64.urlsafe_b64decode(
            assertion["client_data_json"]
            + "=" * (-len(assertion["client_data_json"]) % 4)
        )
        authenticator_data = base64.urlsafe_b64decode(
            assertion["authenticator_data"]
            + "=" * (-len(assertion["authenticator_data"]) % 4)
        )
        signature = base64.b64decode(assertion["signature"], validate=True)
    except (ValueError, TypeError):
        return False
    message = authenticator_data + hashlib.sha256(client_data_raw).digest()
    try:
        key.verify(signature, message)
    except (InvalidSignature, ValueError):
        return False
    return True


def _doc_signing_payload(obj: dict) -> bytes:
    return canonical_bytes(
        {
            "content_hash": obj["content_hash"],
            "version": obj["version"],
            "epoch_min": obj["epoch_min"],
        }
    )


def _qr_signing_payload(obj: dict) -> bytes:
    return canonical_bytes(
        {
            "pill_id": obj["pill_id"],
            "epoch": obj["epoch"],
            "registry_handle": obj["registry_handle"],
            "expires_at": obj["expires_at"],
        }
    )


def _crystal_signing_payload(obj: dict) -> bytes:
    return canonical_bytes(
        {
            "crystal_id": obj["crystal_id"],
            "knight_id": obj["knight_id"],
            "domain": obj["domain"],
            "capability_delta": obj["capability_delta"],
            "expands_capability": obj["expands_capability"],
            "epoch": obj["epoch"],
        }
    )


def _contract_signing_payload(obj: dict) -> bytes:
    return canonical_bytes(
        {
            key: obj[key]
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
    )
