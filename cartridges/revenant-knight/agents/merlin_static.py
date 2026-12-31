# SPDX-License-Identifier: MIT
"""
MERLIN-STATIC Agent (REVENANT-KNIGHT Cartridge)
Static analysis agent for structural inspection, file fingerprinting,
imports, strings, and module boundaries.
"""

from dataclasses import dataclass, field
from typing import Any, Dict, List


@dataclass
class StaticAnalysisMap:
    binary_type: str = "unknown"
    architecture: str = "unknown"
    imports: List[str] = field(default_factory=list)
    strings_of_interest: List[str] = field(default_factory=list)
    suspicious_functions: List[str] = field(default_factory=list)
    likely_modules: List[str] = field(default_factory=list)
    metadata: Dict[str, Any] = field(default_factory=dict)


class MerlinStaticAgent:
    """Agent specialized in structural and static binary/archive inspection."""

    def __init__(self, authorized: bool = False):
        self.authorized = authorized

    def analyze(self, target_path: str) -> StaticAnalysisMap:
        raise RuntimeError("Legacy simulation retired; submit a policy-authorized job to runtime/ instead.")
