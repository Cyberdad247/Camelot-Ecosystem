# REVENANT-KNIGHT — Forensic Forge & Architectural Deconstruction

Authorized defensive investigations of owned artifacts: structural evidence, interoperable design documentation, and original implementation planning.

## Native execution migration

See [Revenant Ω runtime](runtime/README.md) for C++20 authorization/execution, REST and MCP ingress, provider profiles, tenant worker deployment and test procedure. The old five Python agents and Ghidra bridge are migration-only compatibility interfaces and now fail closed instead of returning simulated discoveries. No new Python files or signed rea-forensics manifest changes.

The five Knight roles remain as governance responsibilities. Static REA/Ghidra and media routes are implemented as real provider invocations; actual provider acceptance must occur in a pinned toolchain environment. Dynamic telemetry, network capture, symbolic solving and architectural synthesis are not active execution paths in this candidate. No unsupported path can generate a success receipt.

All evidence is pending independent Anya review. Gideon authorization is explicitly signed by the trusted operator or independently provisioned signing authority. No automatic publication, source copying, target execution or external inference.

## Review council · v0.3

After collection, choose **Run council checks** in the operator console or GET /v1/jobs/{job}/review using the same signed headers. Queued jobs return their current state. Completed jobs receive six deterministic checks in the API process.

| Knight | Squire responsibilities |
| --- | --- |
| Sir Percival | Seal compares tenant, job, scope and target digest. Compass checks provider selection and build digest format. |
| Dame Lynette | Ledger checks the expected file inventory. Checksum streams and verifies each size and digest. |
| Sir Bedivere | Clock checks timestamp ordering. Witness checks pending status, verdict reference and recorded limitations. |

A hold calls for operator investigation. A clean result still requires independent Anya review. Checks are advisory and do not publish evidence, attest the provider image, authenticate the receipt itself or authorize access. A local unpinned build intentionally triggers Compass. No separate agents or model credentials are required.

## //assimilation · v0.4

Select **Check assimilation** or GET /v1/jobs/{job}/assimilation with the existing signed job headers. The API recomputes the report on each read. Discover, Authorize and Deconstruct reflect the admitted artifact and collected receipt. The council checks must pass before Verify. Each subsequent stage requires independent external work and an attestation. No model, build, notebook write or deployment starts from a GET.

Use the optional Compose overlay with -f deploy/compose.yaml -f deploy/assimilation.yaml from runtime. Set REVENANT_DECISION_DIR to a trusted directory outside worker storage. Only ingress receives a read-only mount. Without it the workflow waits at Verify.

For each stage, provision a stage-specific Ed25519 public key at keys/{Stage}.pem. The authorized reviewer checks the actual output and copies the response's next object, adding decision (accept or reject) and output_sha256 (lowercase hex SHA-256 of the reviewed output). Sign the exact UTF-8 JSON bytes externally. Place the JSON at {tenant}/{job}/{Stage}.json and the raw 64-byte detached signature at {tenant}/{job}/{Stage}.json.sig. Keep signing keys off both containers.

| Stage | Responsible role | Reviewed output |
|---|---|---|
| Verify | Anya | Evidence review |
| Abstract | Arthur | Independent specification |
| Forge | Sir Forge | Build |
| Validate | Sir Sentinel | Test report |
| Crystallize | Lady Mnemosyne | Redacted summary |
| Evolve | Sir Link | Follow-up review plan |

The receipt digest uses JSON.stringify of the parsed receipt. Each later decision binds the exact previous signed payload. A missing stage waits, while invalid or rejected decisions hold the job. Replacing a decision invalidates downstream signatures. Output digests are reviewer attestations. The API does not fetch the corresponding external outputs. Use the final compendium proposal only after human review and mapping the suggested notebook ID to an authorized destination. Deduplicate by tenant, job and chain digest. The handoff references evidence without including raw content. The existing receipt MCP tool remains read-only.
