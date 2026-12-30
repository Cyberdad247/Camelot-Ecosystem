# SPDX-License-Identifier: MIT
"""
MORGANA-DEOBFUSCATOR Agent (REVENANT-KNIGHT Cartridge)
Control-flow recovery, symbolic deobfuscation, and symbol normalization agent.
"""

from dataclasses import dataclass, field
from typing import Dict, List


@dataclass
class DeobfuscationNotes:
    renamed_symbols: Dict[str, str] = field(default_factory=dict)
    decoded_strings: List[str] = field(default_factory=list)
    control_flow_notes: List[str] = field(default_factory=list)
    packing_indicators: List[str] = field(default_factory=list)


class MorganaDeobfuscatorAgent:
    """Agent specialized in untangling obfuscated control flow and restoring symbol semantics."""

    def __init__(self, solver_backend: str = "angr_smt"):
        self.solver_backend = solver_backend

    def deobfuscate(self, symbol_table: Dict[str, str]) -> DeobfuscationNotes:
        raise RuntimeError("Legacy simulation retired; submit a policy-authorized job to runtime/ instead.")
