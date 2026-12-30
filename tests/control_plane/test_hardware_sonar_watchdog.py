# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Invisioned Marketing Inc. All rights reserved.
"""
Unit Tests for Hardware Sonar Watchdog (`test_hardware_sonar_watchdog.py`)
"""

import json
from pathlib import Path

import pytest

from control_plane.monitoring.hardware_sonar_watchdog import (
    HardwareSonarWatchdog,
    SonarEchoReport,
)


@pytest.fixture
def tmp_watchdog(tmp_path: Path):
    baseline_file = tmp_path / "mock_baseline.json"
    output_file = tmp_path / "mock_echo.json"
    baseline_file.write_text(
        json.dumps(
            {
                "hardware_metrics": {
                    "ram_allocation": {"active_footprint": "1.4 GB"},
                }
            }
        ),
        encoding="utf-8",
    )
    return HardwareSonarWatchdog(
        baseline_path=baseline_file,
        output_path=output_file,
        node_ram_ceiling_mb=4096.0,
        server_ram_ceiling_mb=8192.0,
    )


def test_watchdog_ping_structure(tmp_watchdog):
    report = tmp_watchdog.ping(silent=True)
    assert isinstance(report, SonarEchoReport)
    assert 0.0 <= report.omega_sonar <= 1.0
    assert report.status in ["PASS", "WARN", "CRITICAL"]
    assert report.resonance_state in [
        "RESONANT_HARMONIC_NOMINAL",
        "ECHO_IMPEDANCE_WARNED",
        "CRITICAL_LATTICE_DESYNC",
    ]
    assert tmp_watchdog.output_path.exists()

    with open(tmp_watchdog.output_path, "r", encoding="utf-8") as f:
        saved = json.load(f)
    assert saved["omega_sonar"] == report.omega_sonar


def test_watchdog_vfs_anchors(tmp_watchdog):
    report = tmp_watchdog.ping(silent=True)
    assert report.delta_vfs == 0.0, "Canonical repository root must satisfy all VFS anchors"


def test_watchdog_memory_bounds(tmp_watchdog):
    report = tmp_watchdog.ping(silent=True)
    assert report.raw_metrics["process_rss_mb"] < 4096.0
    assert report.delta_ram >= 0.0


def test_watchdog_silent_loop_iteration(tmp_watchdog):
    # Test short loop execution with max_ticks=2
    tmp_watchdog.run_loop(interval_sec=0.01, max_ticks=2, silent=True, dispatch_ntfy=False)
    assert tmp_watchdog.output_path.exists()


class _FakeResponse:
    status = 200

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        return False


def test_ntfy_messenger_dispatch(monkeypatch):
    """The private hub is tried first, then the public fallback.

    Nothing is sent. This used to post a real alert to the public channel on
    every test run.
    """
    from control_plane.monitoring import hardware_sonar_watchdog as sonar

    hub, fallback = "http://hub.invalid/alerts", "http://fallback.invalid/alerts"
    messenger = sonar.NtfyMessenger(hub_url=hub, fallback_url=fallback, token="hub-token")
    down: set = set()
    sent = []

    def fake_urlopen(req, timeout=None):
        sent.append(req)
        if req.full_url in down:
            raise OSError("unreachable")
        return _FakeResponse()

    monkeypatch.setattr(sonar.urllib.request, "urlopen", fake_urlopen)

    assert messenger.send(title="Probe", message="hello") == (True, f"VPS_HUB_PRIMARY ({hub})")
    assert [r.full_url for r in sent] == [hub]

    down.add(hub)
    sent.clear()
    assert messenger.send(title="Probe", message="hello") == (True, f"FALLBACK_CHANNEL ({fallback})")
    assert [r.full_url for r in sent] == [hub, fallback]
    assert sent[1].get_header("Authorization") is None, "the hub token must not reach the fallback"

    down.add(fallback)
    success, detail = messenger.send(title="Probe", message="hello")
    assert success is False
    assert detail.startswith("FAILED_BOTH")
