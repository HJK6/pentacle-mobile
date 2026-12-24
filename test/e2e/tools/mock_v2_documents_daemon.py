"""mock_v2_documents_daemon.py — the standalone v2 mock with operator documents.

A subclass of `mock_v2_daemon.MockDaemon` (imported, never modified) for the
phone's document journey (wave 2 of
spec_pentacle_mobile__chat_file_attachments_2026_12). It adds only what that
journey needs, after the service contract (HJK6/pentacle `docs/chat_protocol.md`
"Operator documents" and `docs/chat_file_delivery.md`):

- the opening snapshot lists `operator_documents_v1`;
- `upload_blob_init` / `upload_blob_chunk` with `purpose: "chat_attachment"` and a
  `filename` record a managed upload (type by extension, hash of the bytes) and
  answer `upload_blob.ok` with the mock's own `upload_id`; a repeat of the same
  request id returns the same upload; a plain upload (no purpose) answers as
  today's image upload does;
- a `send` whose attachments carry a document is accepted only when every
  document names a ready upload by its id with the key as its hash; the stored
  descriptor (type, name, size, upload id) comes from the mock's record, never
  from the client. The USER echo carries it, and observers see `upload.ok` and
  `send.received` with each attachment.

Everything else is the base mock. Made-up data only; nothing is staged for an
agent and no document sentence is produced.
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import sys
import time
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
import mock_v2_daemon  # noqa: E402  existing public mock; imported, never modified

CAPABILITY = "operator_documents_v1"
PURPOSE = "chat_attachment"
DOCUMENT_TYPES = {
    "pdf": "application/pdf", "zip": "application/zip", "3mf": "model/3mf", "stl": "model/stl",
    "step": "model/step", "stp": "model/step", "scad": "application/x-openscad",
    "txt": "text/plain", "csv": "text/csv", "md": "text/markdown",
}
IMAGE_TYPES = {"image/jpeg", "image/png"}
MAX_BYTES = 25 * 1024 * 1024


def document_type(filename: str) -> str | None:
    name = str(filename or "")
    dot = name.rfind(".")
    if dot <= 0 or dot == len(name) - 1:
        return None
    return DOCUMENT_TYPES.get(name[dot + 1:].lower())


class DocumentsMockDaemon(mock_v2_daemon.MockDaemon):
    def __init__(self, args: argparse.Namespace) -> None:
        super().__init__(args)
        # request_id -> in-flight or finished upload.
        self.uploads: dict[str, dict[str, Any]] = {}
        # upload_id -> the record a send is checked against.
        self.ready: dict[str, dict[str, Any]] = {}

    def _snapshot_frame(self, events_mode: str, exclude: list[str]) -> dict[str, Any]:
        snapshot = super()._snapshot_frame(events_mode, exclude)
        return {**snapshot, "capabilities": {**snapshot.get("capabilities", {}), CAPABILITY: True}}

    async def _dispatch(self, ws: Any, msg: dict[str, Any]) -> None:
        mtype = str(msg.get("type") or "")
        if mtype == "upload_blob_init":
            await self._on_upload_init(ws, msg)
        elif mtype == "upload_blob_chunk":
            await self._on_upload_chunk(ws, msg)
        elif mtype == "send" and isinstance(msg.get("attachments"), list) and msg["attachments"]:
            await self._on_attachment_send(ws, msg)
        else:
            await super()._dispatch(ws, msg)

    async def _upload_error(self, ws: Any, request_id: Any, code: str) -> None:
        await self._send(ws, {"type": "upload_blob.error", "request_id": request_id, "error_code": code, "error": code})

    async def _on_upload_init(self, ws: Any, msg: dict[str, Any]) -> None:
        request_id = msg.get("request_id")
        if not isinstance(request_id, str) or not request_id:
            await self._upload_error(ws, request_id, "invalid_request")
            return
        managed = msg.get("purpose") is not None
        if managed:
            mime = document_type(str(msg.get("filename") or ""))
            if msg.get("purpose") != PURPOSE or not mime:
                await self._upload_error(ws, request_id, "unsupported_type")
                return
        previous = self.uploads.get(request_id)
        # A repeat of a finished managed upload keeps its id; the bytes are taken again and must match.
        self.uploads[request_id] = {
            "managed": managed, "filename": msg.get("filename"), "mime": mime if managed else None,
            "digest": hashlib.sha256(), "size": 0,
            "upload_id": previous.get("upload_id") if previous else None,
            "blob_sha": previous.get("blob_sha") if previous else None,
        }
        await self._send(ws, {"type": "upload_blob.init.ok", "request_id": request_id})
        await self._notify_observers({"type": "debug_replay_observed", "event": "upload_blob_init",
                                      "request_id": request_id, "size_hint_bytes": msg.get("size_hint_bytes"),
                                      "purpose": msg.get("purpose"), "filename": msg.get("filename")})

    async def _on_upload_chunk(self, ws: Any, msg: dict[str, Any]) -> None:
        request_id = msg.get("request_id")
        upload = self.uploads.get(request_id) if isinstance(request_id, str) else None
        if upload is None:
            await self._upload_error(ws, request_id, "upload_unknown")
            return
        try:
            data = base64.b64decode(str(msg.get("data_b64") or ""), validate=True)
        except ValueError:
            await self._upload_error(ws, request_id, "invalid_request")
            return
        upload["digest"].update(data)
        upload["size"] += len(data)
        if upload["size"] > MAX_BYTES:
            self.uploads.pop(request_id, None)
            await self._upload_error(ws, request_id, "too_large")
            return
        if msg.get("final") is not True:
            return
        blob_sha = upload["digest"].hexdigest()
        if upload["managed"] and upload["size"] < 1:
            await self._upload_error(ws, request_id, "attachment_empty")
            return
        if upload["blob_sha"] and upload["blob_sha"] != blob_sha:
            await self._upload_error(ws, request_id, "upload_identity_invalid")
            return
        reply: dict[str, Any] = {"type": "upload_blob.ok", "request_id": request_id, "blob_sha": blob_sha,
                                 "size_bytes": upload["size"]}
        if upload["managed"]:
            upload_id = upload["upload_id"] or f"mock-upload-{len(self.ready) + 1}"
            upload.update(upload_id=upload_id, blob_sha=blob_sha)
            self.ready[upload_id] = {"key": blob_sha, "mime": upload["mime"], "filename": upload["filename"],
                                     "size": upload["size"], "upload_id": upload_id}
            reply.update(upload_id=upload_id, bytes=upload["size"], media_type=upload["mime"],
                         filename=upload["filename"])
        await self._send(ws, reply)
        await self._notify_observers({"type": "debug_replay_observed", "event": "upload.ok",
                                      "request_id": request_id, "blob_sha": blob_sha, "size_bytes": upload["size"],
                                      "upload_id": reply.get("upload_id"), "filename": reply.get("filename")})

    def _stored_attachments(self, attachments: list[Any]) -> tuple[list[dict[str, Any]] | None, str | None]:
        stored: list[dict[str, Any]] = []
        if len(attachments) > 5:
            return None, "attachment_invalid"
        for item in attachments:
            if not isinstance(item, dict) or not isinstance(item.get("key"), str):
                return None, "attachment_invalid"
            document = "upload_id" in item or item.get("mime") not in IMAGE_TYPES
            if not document:
                stored.append({k: item[k] for k in ("key", "mime", "width", "height", "bytes") if k in item})
                continue
            record = self.ready.get(str(item.get("upload_id") or ""))
            if not item.get("upload_id"):
                return None, "attachment_invalid"
            if record is None:
                return None, "attachment_missing"
            if record["key"] != item["key"]:
                return None, "attachment_invalid"
            stored.append(dict(record))
        return stored, None

    async def _on_attachment_send(self, ws: Any, msg: dict[str, Any]) -> None:
        config = self.send_echo
        request_id = msg.get("request_id")
        stream_id = str(msg.get("stream_id") or f"{msg.get('host') or ''}:{msg.get('session_name') or ''}")
        optimistic_id = str(msg.get("optimistic_id") or msg.get("msg_id") or "")
        text = msg.get("text") if "text" in msg else msg.get("message")
        text = text if isinstance(text, str) else ""
        if not config or stream_id != config["stream_id"] or not optimistic_id or not request_id:
            await self._send(ws, {"type": "send.error", "request_id": request_id, "error": "mock_send_unsupported"})
            return
        stored, refusal = self._stored_attachments(msg["attachments"])
        await self._notify_observers({
            "type": "debug_replay_observed", "event": "send.received", "request_id": request_id,
            "stream_id": stream_id, "optimistic_id": optimistic_id, "text": text,
            "attachment_count": len(msg["attachments"]), "attachments": msg["attachments"],
            "has_localPath": any(isinstance(a, dict) and ("localPath" in a or "uri" in a) for a in msg["attachments"]),
            "refusal": refusal,
        })
        if refusal:
            await self._send(ws, {"type": "send.error", "request_id": request_id, "error_code": refusal, "error": refusal})
            return
        seen = config["seen"]
        if optimistic_id not in seen:
            if len(seen) >= len(config["replies"]):
                await self._send(ws, {"type": "send.error", "request_id": request_id, "error": "mock_turn_limit"})
                return
            seq = config["seq"] + len(seen) * 2
            host, session_name = stream_id.split(":", 1)
            common = {"host": host, "session_name": session_name, "stream_id": stream_id,
                      "provider": "codex", "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
            events = [{**common, "daemon_seq": seq, "kind": "USER", "text": text, "optimistic_id": optimistic_id,
                       "attachments": stored},
                      {**common, "daemon_seq": seq + 1, "kind": "ASSIST", "text": config["replies"][len(seen)]}]
            seen[optimistic_id] = text
            for event in events:
                self._append_recent(event)
                self._index_session(event)
                await self._broadcast_app({"type": "chat.event", "event": event})
        await self._notify_observers({"type": "debug_replay_observed", "event": "send.echoed",
                                      "request_id": request_id, "stream_id": stream_id,
                                      "optimistic_id": optimistic_id, "attachments": stored})
        await self._send(ws, {"type": "send.result", "request_id": request_id, "to_stream_id": stream_id,
                              "state": "landed", "delivery": "landed", "submission_confirmed": True})


async def _amain(args: argparse.Namespace) -> None:
    daemon = DocumentsMockDaemon(args)
    async with mock_v2_daemon.serve(daemon.handler, args.bind, args.port, max_size=None):
        await asyncio.get_running_loop().create_future()  # run forever


def main() -> int:
    parser = argparse.ArgumentParser(description="v2-wire mock chat_streamd with operator documents")
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--bind", default="127.0.0.1")
    parser.add_argument("--host", default="mock-host", help="local host name reported in snapshots")
    parser.add_argument("--credential-registry", default="", help="path to the operator-auth-v2 credential registry JSON")
    parser.add_argument("--recent-limit", type=int, default=20000)
    args = parser.parse_args()
    try:
        asyncio.run(_amain(args))
    except KeyboardInterrupt:
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
