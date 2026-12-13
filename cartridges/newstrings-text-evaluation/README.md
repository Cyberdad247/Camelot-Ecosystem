# NewStrings evaluation cartridge (disabled)
Source: https://github.com/Ibavaresco/NewStrings/tree/96945ef2141eaf51dff9d74c45c1925ec42d7cb3

This is an R3 evaluation candidate, not an installed runtime dependency or authority component. NewStrings provides opaque C strings, indexed scanning and dynamic growth, not string lists. Evaluate bounded text transformations for log parsing and non-authoritative artifact preparation. Do not use it for signed envelope parsing, canonicalization, policy, leases, VFS paths or receipts.

Source review flags: header stack macros cast const byte arrays to writable opaque pointers; alignment, const correctness, allocation bounds, truncation, integer overflow, scanner behavior and compiler portability require investigation. These are review concerns, not confirmed exploits. Preserve upstream notices and audit the musl-derived scanner separately before redistribution.

Inside an already authorized, network-disabled R3 chamber, supply a read-only checkout of the pinned source. Run:
    python cartridges/newstrings-text-evaluation/evaluate.py /path/to/checkout

The runner checks the source revision and tracked cleanliness, builds a small fixed-capacity smoke probe with ASan/UBSan, and compares its output to a fixed expected value. It does not create a sandbox; the operator must enforce memory, CPU, filesystem and network limits externally. No secrets or tenant data. A passing probe is not promotion evidence by itself.

Next gates: full upstream tests, sanitizer and fuzz corpus (empty, boundary, NUL, UTF-8, malformed formats), differential correctness, measured latency/RSS against Rust and Go native baselines, license review, Gideon evidence and Arthur promotion under existing Sentinel/Excalibur/VFS rules. No automatic promotion. No new production dependency.
