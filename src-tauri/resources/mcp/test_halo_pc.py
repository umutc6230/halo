"""halo_pc onay politikasi testleri."""

from __future__ import annotations

import asyncio

import halo_pc as pc
import pytest


@pytest.mark.parametrize(
    ("name", "args", "level"),
    [
        ("Snapshot", {}, pc.FREE),
        ("Scrape", {"url": "https://x"}, pc.FREE),
        ("FileSystem", {"mode": "read", "path": "a"}, pc.FREE),
        ("FileSystem", {"mode": "delete", "path": "a"}, pc.ALWAYS),
        ("FileSystem", {"mode": "write", "path": "a"}, pc.ALWAYS),
        ("Registry", {"mode": "get"}, pc.FREE),
        ("Registry", {"mode": "set"}, pc.ALWAYS),
        ("Process", {"mode": "list"}, pc.FREE),
        ("Process", {"mode": "kill", "name": "x"}, pc.ALWAYS),
        ("Clipboard", {"mode": "get"}, pc.FREE),
        ("Clipboard", {"mode": "set"}, pc.SESSION),
        ("Click", {"loc": [1, 2]}, pc.SESSION),
        ("Type", {"text": "a"}, pc.SESSION),
        ("App", {"mode": "launch", "name": "notepad"}, pc.SESSION),
        ("App", {"mode": "launch_executable", "executable": "x.exe"}, pc.ALWAYS),
        ("PowerShell", {"command": "dir"}, pc.ALWAYS),
        ("YeniBilinmeyen", {}, pc.ALWAYS),
    ],
)
def test_classify(name, args, level):
    assert pc.classify(name, args) == level


def test_describe_shows_all_arguments_without_truncation():
    import json

    cases = [
        ("PowerShell", {"command": "x" * 600 + " END", "timeout": 20}),
        ("FileSystem", {"mode": "write", "path": "a", "content": "FULL CONTENT"}),
        ("App", {"mode": "launch_executable", "executable": "a.exe", "args": ["-x"]}),
        ("Unknown", {"payload": "x" * 500}),
    ]
    for name, args in cases:
        detail = pc.describe(name, args)[1]
        assert name in detail
        assert json.dumps(args, ensure_ascii=False, indent=2) in detail
        assert "5 dakika" not in detail
    assert "5 dakika" in pc.describe("Click", {"loc": [1, 2]})[1]


def test_gate_session_window(monkeypatch):
    asked = []
    monkeypatch.setattr(pc, "approve", lambda t, d: asked.append(t) or True)
    monkeypatch.setattr(pc, "_session_until", 0.0)
    assert asyncio.run(pc.gate("Snapshot", {}, now=100)) is None
    assert asked == []
    assert asyncio.run(pc.gate("Click", {}, now=100)) is None
    assert asyncio.run(pc.gate("Type", {}, now=200)) is None  # 5 dk icinde tekrar sorulmaz
    assert len(asked) == 1
    assert asyncio.run(pc.gate("PowerShell", {"command": "dir"}, now=210)) is None
    assert len(asked) == 2  # her seferinde sorulur
    assert asyncio.run(pc.gate("Click", {}, now=100 + pc.SESSION_SECONDS + 1)) is None
    assert len(asked) == 3  # sure dolunca yeniden


def test_gate_denied(monkeypatch):
    monkeypatch.setattr(pc, "approve", lambda t, d: False)
    monkeypatch.setattr(pc, "_session_until", 0.0)
    msg = asyncio.run(pc.gate("Process", {"mode": "kill", "name": "x"}, now=1))
    assert "onaylamadi" in msg
    assert pc._session_until == 0.0


def test_oversized_action_fails_closed(monkeypatch):
    def unexpected(*args):
        pytest.fail("Kesilmis islem onaya gonderilmemeli")

    monkeypatch.setattr(pc, "approve", unexpected)
    assert "16 KiB" in asyncio.run(pc.gate("PowerShell", {"command": "x" * 17000}))


def test_approve_without_token(monkeypatch):
    monkeypatch.setenv("HALO_APPROVAL_TOKEN", "")
    assert pc.approve("t", "d") is False


def test_status_text():
    s = {
        "disks": [{"name": "C:", "free_gb": 120.4, "total_gb": 476.0}],
        "mem_used_pct": 62,
        "mem_total_gb": 15.3,
        "cpu_pct": 14,
        "battery_pct": 80,
        "charging": True,
        "has_battery": True,
        "uptime_h": 5.25,
    }
    t = pc.status_text(s)
    assert "C: 120/476 GB bos" in t and "bellek %62" in t and "pil %80 (sarjda)" in t
    assert "pil yok" in pc.status_text({"has_battery": False})


def test_status_tool_is_free():
    assert pc.classify(pc.STATUS_TOOL, {}) == pc.FREE
