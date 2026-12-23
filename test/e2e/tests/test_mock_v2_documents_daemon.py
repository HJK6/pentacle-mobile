"""Unit tests for the documents mock (`tools/mock_v2_documents_daemon.py`), the
daemon side of the phone's document journey (wave 2 of
spec_pentacle_mobile__chat_file_attachments_2026_12). Boots it in-process on an
ephemeral port and drives it over a real websocket. Made-up data only.
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import json
import sys
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1] / "tools"
sys.path.insert(0, str(TOOLS))

import mock_v2_documents_daemon as docs  # noqa: E402
import websockets  # noqa: E402
from websockets.asyncio.server import serve  # noqa: E402

STREAM = "mock-host:mock-session"
PDF = b"%PDF-1.4\nmade-up plan\n"
KEY = hashlib.sha256(PDF).hexdigest()


async def _boot():
    daemon = docs.DocumentsMockDaemon(argparse.Namespace(
        port=0, bind="127.0.0.1", host="mock-host", credential_registry="", recent_limit=100))
    server = await serve(daemon.handler, "127.0.0.1", 0, max_size=None)
    port = next(iter(server.sockets)).getsockname()[1]
    return daemon, server, f"ws://127.0.0.1:{port}"


async def _recv(ws, frame_type: str) -> dict:
    while True:
        frame = json.loads(await asyncio.wait_for(ws.recv(), timeout=5))
        if frame.get("type") == frame_type:
            return frame


async def _app(url: str):
    ws = await websockets.connect(url, max_size=None)
    await _recv(ws, "welcome")
    await ws.send(json.dumps({"type": "hello", "client": "pentacle-mobile", "subscribe": {}}))
    return ws, await _recv(ws, "snapshot")


async def _harness(url: str):
    ws = await websockets.connect(url, max_size=None)
    await _recv(ws, "welcome")
    await ws.send(json.dumps({"type": "hello", "client": "harness", "subscribe": {"mode": "rpc", "snapshot": False}}))
    await _recv(ws, "ready")
    await ws.send(json.dumps({"type": "debug_replay_send_echo_config", "request_id": "echo-1",
                              "stream_id": STREAM, "assistant_replies": ["Synthetic reply.", "Second reply."]}))
    await _recv(ws, "debug_replay_send_echo_config.ack")
    return ws


async def _upload(ws, request_id: str, *, filename="Fixture plan.pdf", data=PDF, purpose="chat_attachment") -> dict:
    await ws.send(json.dumps({"type": "upload_blob_init", "request_id": request_id, "purpose": purpose,
                              "filename": filename, "size_hint_bytes": len(data)}))
    while True:
        frame = json.loads(await asyncio.wait_for(ws.recv(), timeout=5))
        if frame.get("request_id") != request_id:
            continue
        if frame.get("type") == "upload_blob.error":
            return frame
        if frame.get("type") == "upload_blob.init.ok":
            break
    half = len(data) // 2
    await ws.send(json.dumps({"type": "upload_blob_chunk", "request_id": request_id,
                              "data_b64": base64.b64encode(data[:half]).decode(), "final": False}))
    await ws.send(json.dumps({"type": "upload_blob_chunk", "request_id": request_id,
                              "data_b64": base64.b64encode(data[half:]).decode(), "final": True}))
    while True:
        frame = json.loads(await asyncio.wait_for(ws.recv(), timeout=5))
        if frame.get("type") in ("upload_blob.ok", "upload_blob.error") and frame.get("request_id") == request_id:
            return frame


def test_snapshot_lists_the_ability_and_a_managed_upload_returns_its_id_once():
    async def main():
        _, server, url = await _boot()
        try:
            ws, snapshot = await _app(url)
            assert snapshot["capabilities"]["operator_documents_v1"] is True
            first = await _upload(ws, "photo-1-file-0")
            assert first["type"] == "upload_blob.ok" and first["blob_sha"] == KEY and first["size_bytes"] == len(PDF)
            assert first["upload_id"] and first["filename"] == "Fixture plan.pdf" and first["media_type"] == "application/pdf"
            again = await _upload(ws, "photo-1-file-0")
            assert again["upload_id"] == first["upload_id"]
            plain = await _upload(ws, "upload_blob-2", purpose=None)
            assert plain["type"] == "upload_blob.ok" and "upload_id" not in plain
            refused = await _upload(ws, "photo-1-file-1", filename="tool.exe")
            assert refused["type"] == "upload_blob.error" and refused["error_code"] == "unsupported_type"
            await ws.close()
        finally:
            server.close()
            await server.wait_closed()
    asyncio.run(main())


def test_a_document_send_uses_the_record_and_is_echoed_with_it():
    async def main():
        _, server, url = await _boot()
        try:
            harness = await _harness(url)
            ws, _ = await _app(url)
            upload = await _upload(ws, "photo-2-file-0")
            claimed = {"key": KEY, "upload_id": upload["upload_id"], "mime": "text/plain", "filename": "other.txt", "size": 1}
            await ws.send(json.dumps({"type": "send", "request_id": "photo-2", "stream_id": STREAM,
                                      "optimistic_id": "opt-2", "text": "Please read", "attachments": [claimed]}))
            result = await _recv(ws, "send.result")
            assert result["request_id"] == "photo-2" and result["delivery"] == "landed"
            echo = None
            while echo is None:
                frame = json.loads(await asyncio.wait_for(harness.recv(), timeout=5))
                if frame.get("event") == "send.received":
                    assert frame["attachments"] == [claimed] and frame["has_localPath"] is False and frame["refusal"] is None
                if frame.get("event") == "send.echoed":
                    echo = frame
            # Type, name and size come from the mock's record, not from the client.
            assert echo["attachments"] == [{"key": KEY, "mime": "application/pdf", "filename": "Fixture plan.pdf",
                                            "size": len(PDF), "upload_id": upload["upload_id"]}]
            await ws.close()
            await harness.close()
        finally:
            server.close()
            await server.wait_closed()
    asyncio.run(main())


def test_an_unknown_or_mismatched_upload_is_refused_by_name():
    async def main():
        _, server, url = await _boot()
        try:
            harness = await _harness(url)
            ws, _ = await _app(url)
            upload = await _upload(ws, "photo-3-file-0")
            cases = [
                ({"key": KEY, "upload_id": "mock-upload-none", "mime": "application/pdf"}, "attachment_missing"),
                ({"key": "0" * 64, "upload_id": upload["upload_id"], "mime": "application/pdf"}, "attachment_invalid"),
                ({"key": KEY, "mime": "application/pdf"}, "attachment_invalid"),
            ]
            for index, (attachment, code) in enumerate(cases):
                await ws.send(json.dumps({"type": "send", "request_id": f"photo-3-{index}", "stream_id": STREAM,
                                          "optimistic_id": f"opt-3-{index}", "text": "x", "attachments": [attachment]}))
                error = await _recv(ws, "send.error")
                assert error["request_id"] == f"photo-3-{index}" and error["error_code"] == code
            await ws.close()
            await harness.close()
        finally:
            server.close()
            await server.wait_closed()
    asyncio.run(main())
