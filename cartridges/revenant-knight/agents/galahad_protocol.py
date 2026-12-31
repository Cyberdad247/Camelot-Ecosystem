# SPDX-License-Identifier: MIT
"""
GALAHAD-PROTOCOL Agent (REVENANT-KNIGHT Cartridge)
Protocol, API mapping, and request/response schema reconstruction agent.
"""

from dataclasses import dataclass, field
from typing import Any, Dict, List


@dataclass
class ApiProtocolMap:
    endpoints: List[str] = field(default_factory=list)
    methods: List[str] = field(default_factory=list)
    headers: Dict[str, str] = field(default_factory=dict)
    auth_flow: str = "Bearer / API-Key / mTLS"
    payload_schema: Dict[str, Any] = field(default_factory=dict)


class GalahadProtocolAgent:
    """Agent specialized in protocol reconstruction, network telemetry, and API contract mapping."""

    def __init__(self, capture_source: str = "mitmproxy_or_pcap"):
        self.capture_source = capture_source

    def map_protocols(self, stream_data: bytes = b"") -> ApiProtocolMap:
        raise RuntimeError("Legacy simulation retired; submit a policy-authorized job to runtime/ instead.")
