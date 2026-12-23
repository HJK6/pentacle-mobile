from __future__ import annotations

import asyncio
from argparse import Namespace
import json
import sys
from pathlib import Path

import websockets
from websockets.asyncio.server import serve

from e2e.harness.render_evidence import thread_status_landing
from e2e.scenarios import thread_status_navigation as scenario

TOOLS = Path(__file__).resolve().parents[1] / "tools"
sys.path.insert(0, str(TOOLS))
from mock_v2_daemon import MockDaemon  # noqa: E402


def test_fixture_is_explicitly_loopback_and_uses_no_operator_account():
    for invalid in ("", "wss://example.test/ws", "ws://127.0.0.1:4567/other", "ws://user@127.0.0.1:1234"):
        assert scenario.preflight({"ws_url": invalid})
    assert scenario.preflight({"ws_url": "ws://127.0.0.1:4567"}) is None
    assert scenario.actions({}) == ["autoaccept_biometric"]
    fixture = scenario.fixture({})
    assert set(fixture["ordinary_threads"]) == {scenario.LEDGER_ID, scenario.NATIVE_ID}
    assert fixture["ordinary_threads"][scenario.NATIVE_ID]["show"]["chat"]["stream_id"] == scenario.STREAM


def test_exact_landing_oracle_rejects_wrong_identity_unrendered_target_and_wrong_back_place():
    capture = {"kind": "thread_status_origin_captured", "panel": "Status", "row_id": "objective", "offset": 100}
    landed = {"kind": "thread_status_source_landed", "source_id": "input", "row_id": "exact"}
    restored = {"kind": "thread_status_origin_restored", "panel": "Status", "row_id": "objective", "row_present": True,
                "offset": 140, "target_offset": 140}
    check = lambda cap=capture, land=landed, back=restored, rows=["exact"]: thread_status_landing("exact", "input", rows, cap, land, back)
    assert check()
    assert not check(land={**landed, "source_id": "other"})
    assert not check(rows=["neighbor"])
    assert not check(back={**restored, "row_present": False})
    assert not check(back={**restored, "row_id": "new"})
    assert not check(back={**restored, "offset": 250})
    assert not check(back={**restored, "panel": "Event log"})
    assert not check(cap={**capture, "row_id": None})
    assert scenario.rendered_ids([{"AXIdentifier": "message-text-exact:user-body"}], "exact") == ["exact"]
    assert scenario.rendered_ids([{"AXIdentifier": "message-text-other:user-body"}], "exact") == []


def test_scripted_ordinary_read_contract_on_socket():
    async def journey():
        daemon = MockDaemon(Namespace(host="mock-host", recent_limit=500, credential_registry=None, enable_debug_replay_ws=True))
        async with serve(daemon.handler, "127.0.0.1", 0) as server:
            port = server.sockets[0].getsockname()[1]
            async with websockets.connect(f"ws://127.0.0.1:{port}") as ws:
                assert json.loads(await ws.recv())["type"] == "welcome"
                await ws.send(json.dumps({"type": "hello", "client": "harness", "subscribe": {"mode": "rpc", "snapshot": False}}))
                assert json.loads(await ws.recv())["type"] == "ready"

                async def rpc(kind, **payload):
                    request_id = f"fixture-{kind}"
                    await ws.send(json.dumps({"type": kind, "request_id": request_id, **payload}))
                    while True:
                        result = json.loads(await asyncio.wait_for(ws.recv(), 3))
                        if result.get("request_id") == request_id:
                            return result

                await rpc("debug_replay_snapshot_config", snapshot=scenario.fixture({}))
                response = await rpc("thread_ledger.thread.list", view="open_attention")
                assert {thread["thread_id"] for thread in response["threads"]} == {scenario.LEDGER_ID, scenario.NATIVE_ID}
                response = await rpc("thread_ledger.thread.show", thread_id=scenario.NATIVE_ID)
                assert response["chat"]["generation"] == scenario.GENERATION
                all_status = await rpc("thread_ledger.thread.status", thread_id=scenario.LEDGER_ID)
                filtered = await rpc("thread_ledger.thread.status", thread_id=scenario.LEDGER_ID, decisions=True)
                assert [entry["kind"] for entry in filtered["events"]] == ["decision"]
                assert filtered["current"] == all_status["current"]
                first = await rpc("thread_ledger.timeline", thread=scenario.LEDGER_ID, full=True, limit=1)
                second = await rpc("thread_ledger.timeline", thread=scenario.LEDGER_ID, full=True, after_key=first["next_key"], limit=1)
                assert second["entries"][0]["subject_id"] == "fixture-ledger-input"
                deep = all_status["current"]["decisions"][0]["source"]
                key = [deep["happened_at"], deep["subject_id"], deep["subject_kind"], deep["subject_stream"]]
                exact = await rpc("thread_ledger.timeline", thread=scenario.LEDGER_ID, full=True, limit=1, anchor_key=key)
                assert exact["entries"][0]["voice"]["duration_s"] == 3
                refused = await rpc("thread_ledger.timeline", thread=scenario.NATIVE_ID, full=True, limit=1, anchor_key=key)
                assert refused["error_code"] == "thread_ledger_source_unavailable"

    asyncio.run(journey())
