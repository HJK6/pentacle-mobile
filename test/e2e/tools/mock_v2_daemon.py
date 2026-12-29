"""mock_v2_daemon.py — self-contained standalone v2-wire mock chat_streamd for the
pentacle-mobile e2e scripted-daemon transport.

The v1 scripted daemon (the real 30.9k-line `services/chat-stream/chat_streamd.py`,
monkeypatched by `mock_chat_streamd_entry.py`) was deleted with the v1 tree
(`154784e8 retire chat-stream v1`), taking ~17 sibling modules with it. This
process replaces it: a small async websocket server that speaks the v2 client
contract the app already talks to in production (welcome / operator-auth-v2 /
ready / snapshot / request_stream_events / session.inventory / chat.event) plus
the harness `debug_replay_*` injection seam the scripted injector drives. It has
NO pentacle-repo dependency — the operator-auth HMAC scheme is vendored in
`_mock_operator_auth.py`.

Contract sources: v2 `services/chat-stream-v2/server.py` (app-facing frames) and
v1 `chat_streamd.py` debug-replay handlers (harness frames). Owned by
spec_pentacle_mobile__scripted_v2_mock_daemon_harness_2026_09.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import sys
import time
from pathlib import Path
from typing import Any

from websockets.asyncio.server import serve

# The launch script's TCP port-readiness probe (and the runner's endpoint-liveness
# checks) open a raw socket without a WebSocket handshake; websockets logs that as
# an ERROR ("did not receive a valid HTTP request"). It is benign — silence it so
# the retained daemon log stays clean.
logging.getLogger("websockets.server").setLevel(logging.CRITICAL)

sys.path.insert(0, str(Path(__file__).resolve().parent))
import _mock_operator_auth as operator_auth  # noqa: E402

# Frame-size budget for a single request_stream_events response (mirrors v2
# STREAM_EVENTS_FRAME_BUDGET_BYTES). The app pages via `limit`/`before_daemon_seq`,
# so a single page is small; chunk only if a page still overflows.
STREAM_EVENTS_FRAME_BUDGET_BYTES = 900 * 1024
RECENT_LIMIT_DEFAULT = 500
SEED_HISTORY_PRODUCER = "pentacle.mobile.seed_history.v1"
MOCK_REMOVE_PRODUCER = "pentacle.mobile.mock_remove_session.v1"
# v2 `_shared/notifications_store.py` _ACTION_TO_STATE: the resolved client state
# follows the resolution's action kind.
NOTIFICATION_ACTION_STATE = {"ack": "acked", "yes_no": "answered", "spawn_worker": "spawned", "resolved": "resolved"}


def _now() -> float:
    return time.time()


def _event_seq(event: dict[str, Any]) -> int:
    try:
        return int(event.get("daemon_seq") or 0)
    except (TypeError, ValueError):
        return 0


class MockDaemon:
    def __init__(self, args: argparse.Namespace) -> None:
        self.args = args
        self.local_host = args.host
        self.recent_limit = int(args.recent_limit)
        self.registry: operator_auth.OperatorCredentialRegistry | None = None
        if args.credential_registry:
            self.registry = operator_auth.OperatorCredentialRegistry(Path(args.credential_registry))
        # Per-socket state.
        self.clients: dict[Any, dict[str, Any]] = {}
        self.challenges: dict[Any, tuple[str, float]] = {}
        self.observer_clients: set[Any] = set()
        # Stream state.
        self.recent_by_stream: dict[str, list[dict[str, Any]]] = {}
        self.session_summaries: dict[str, dict[str, Any]] = {}
        self.stream_events_config: dict[str, dict[str, Any]] = {}
        self.thread_history: dict[str, dict[str, Any]] = {}
        self.ordinary_threads: dict[str, dict[str, Any]] = {}
        self.send_echo: dict[str, Any] | None = None
        # Notification state (debug-injected records, resolved by the app).
        self.notifications: dict[str, dict[str, Any]] = {}
        self.await_waiters: dict[str, list[asyncio.Future]] = {}

    # ---- lifecycle ---------------------------------------------------------
    async def handler(self, websocket: Any) -> None:
        nonce, expires_at = operator_auth.new_nonce()
        self.challenges[websocket] = (nonce, expires_at)
        self.clients[websocket] = {"client_kind": None, "authorized": not self._has_auth_gate(), "subscribe": {}}
        await self._send(websocket, {
            "type": "welcome",
            "runtime_sha": "",
            "auth_required": False,
            "auth": {"operator": {
                "protocol_version": operator_auth.AUTH_PROTOCOL_VERSION,
                "scheme": operator_auth.AUTH_SCHEME,
                "nonce": nonce,
                "expires_at": expires_at,
            }},
        })
        try:
            async for raw in websocket:
                try:
                    msg = json.loads(raw)
                except (json.JSONDecodeError, TypeError):
                    await self._send(websocket, {"type": "protocol.error", "error_code": "bad_json"})
                    continue
                if not isinstance(msg, dict):
                    await self._send(websocket, {"type": "protocol.error", "error_code": "bad_envelope"})
                    continue
                await self._dispatch(websocket, msg)
        except Exception:  # noqa: BLE001 — a dropped socket must not crash the daemon
            pass
        finally:
            self.clients.pop(websocket, None)
            self.challenges.pop(websocket, None)
            self.observer_clients.discard(websocket)

    def _has_auth_gate(self) -> bool:
        # No legacy hello-token gate: the harness client is authorized on connect
        # (v1 parity when no auth_token is set). App clients still send auth_v2,
        # which is verified in `hello` when present.
        return False

    async def _dispatch(self, ws: Any, msg: dict[str, Any]) -> None:
        mtype = str(msg.get("type") or "")
        handler = {
            "hello": self._on_hello,
            "ping": self._on_ping,
            "daemon.stats": self._on_daemon_stats,
            "request_stream_events": self._on_request_stream_events,
            "thread.read": self._on_thread_read,
            "thread_ledger.thread.list": self._on_ordinary_thread_read,
            "thread_ledger.thread.show": self._on_ordinary_thread_read,
            "thread_ledger.thread.status": self._on_ordinary_thread_read,
            "thread_ledger.timeline": self._on_ordinary_thread_read,
            "prompt.answer": self._on_prompt_answer,
            "send": self._on_send,
            "debug_replay_snapshot_config": self._on_snapshot_config,
            "debug_replay_stream_events_config": self._on_stream_events_config,
            "debug_replay_send_echo_config": self._on_send_echo_config,
            "debug_replay_event": self._on_debug_event,
            "debug_replay_notification": self._on_debug_notification,
            "debug_replay_close": self._on_debug_close,
            "notification.list": self._on_notification_list,
            "notification.await": self._on_notification_await,
            "notification.resolve": self._on_notification_resolve,
        }.get(mtype)
        if handler is None:
            return
        await handler(ws, msg)

    # ---- handshake ---------------------------------------------------------
    async def _on_hello(self, ws: Any, msg: dict[str, Any]) -> None:
        client_kind = str(msg.get("client") or "")
        state = self.clients.setdefault(ws, {})
        state["client_kind"] = client_kind
        auth_v2 = msg.get("auth_v2")
        if isinstance(auth_v2, dict) and self.registry is not None:
            try:
                self._verify_operator(ws, client_kind, auth_v2)
            except operator_auth.OperatorAuthError:
                await self._send(ws, {"type": "hello.error", "error_code": "operator_auth_invalid"})
                return
        state["authorized"] = True
        subscribe = msg.get("subscribe") if isinstance(msg.get("subscribe"), dict) else {}
        state["subscribe"] = subscribe
        events_mode = str(subscribe.get("events_mode") or "full")
        mode = str(subscribe.get("mode") or "").lower()
        exclude = subscribe.get("exclude_event_types") if isinstance(subscribe.get("exclude_event_types"), list) else []
        snapshot_requested = subscribe.get("snapshot") is not False and mode != "rpc"
        if not snapshot_requested:
            await self._send(ws, {"type": "ready", "snapshot": False, "events_mode": events_mode})
            if mode != "rpc" and "hosts.stats" not in exclude:
                await self._send(ws, self._hosts_stats_frame())
            return
        await self._send(ws, {"type": "hello"})
        await self._send(ws, self._snapshot_frame(events_mode, exclude))
        if "hosts.stats" not in exclude:
            await self._send(ws, self._hosts_stats_frame())

    def _verify_operator(self, ws: Any, client_kind: str, auth_v2: dict[str, Any]) -> None:
        if set(auth_v2) != {"scheme", "credential_id", "proof"}:
            raise operator_auth.OperatorAuthError("invalid operator auth frame")
        if auth_v2.get("scheme") != operator_auth.AUTH_SCHEME:
            raise operator_auth.OperatorAuthError("unsupported operator auth scheme")
        challenge = self.challenges.get(ws)
        if challenge is None or challenge[1] < _now():
            raise operator_auth.OperatorAuthError("operator auth challenge unavailable")
        proof = operator_auth.decode_b64url(auth_v2.get("proof"), expected_bytes=operator_auth.AUTH_PROOF_BYTES)
        trust = self.registry.verify(
            auth_v2.get("credential_id"), client_kind, challenge[0], operator_auth.encode_b64url(proof),
        )
        self.clients[ws]["trust"] = trust

    async def _on_ping(self, ws: Any, msg: dict[str, Any]) -> None:
        await self._send(ws, {"type": "pong"})

    async def _on_daemon_stats(self, ws: Any, msg: dict[str, Any]) -> None:
        counts: dict[str, int] = {}
        for state in self.clients.values():
            kind = state.get("client_kind")
            if kind:
                counts[kind] = counts.get(kind, 0) + 1
        await self._send(ws, {"type": "daemon.stats.ok", "request_id": msg.get("request_id"), "stats": {"clients": counts}})

    def _open_notifications(self) -> list[dict[str, Any]]:
        # The real hello/notification inventory is open-only: a notification
        # whose state is open, and whose carried question (if any) is still open.
        result = []
        for record in self.notifications.values():
            if record.get("state") != "open":
                continue
            question = record.get("question")
            if isinstance(question, dict) and question.get("state", "open") != "open":
                continue
            result.append(record)
        return result

    async def _on_notification_list(self, ws: Any, msg: dict[str, Any]) -> None:
        # Answer the app's notification backfill (`notification.list`), which the
        # app issues on mount/focus and when a transcript ask row needs its
        # notification re-hydrated. Leaving it unanswered let a tracked command
        # time out and force-close the socket (rpc_timeout / liveness).
        request_id = msg.get("request_id")
        ids = msg.get("notification_ids")
        if isinstance(ids, list):
            wanted = [str(i) for i in ids]
            records = [self.notifications[i] for i in wanted if i in self.notifications]
        else:
            records = self._open_notifications()
            states = msg.get("states")
            if isinstance(states, list) and states:
                allowed = {str(s) for s in states}
                records = [r for r in self.notifications.values() if str(r.get("state")) in allowed]
            limit = msg.get("limit")
            if isinstance(limit, int) and limit >= 0:
                records = records[:limit]
        await self._send(ws, {"type": "notification.list.ok", "request_id": request_id, "notifications": records})

    # ---- app-facing snapshot / stats --------------------------------------
    def _snapshot_frame(self, events_mode: str, exclude: list[str]) -> dict[str, Any]:
        snapshot: dict[str, Any] = {
            "type": "snapshot",
            "events_mode": events_mode,
            "sessions": self._sorted_summaries(),
            # Fidelity with the real hello inventory: carry the OPEN notifications
            # so a reconnect snapshot does not wipe an unanswered agent question
            # (the window-05 no_entries overlay-close came from this snapshot
            # replacing a non-empty notification slice with []).
            "notifications": self._open_notifications(),
            "updates": [],
            "hosts": {self.local_host: {"host": self.local_host, "online": True, "host_status": "online"}},
            "working_states": {},
        }
        if "limits.update" not in exclude:
            snapshot["limits"] = [
                {"id": "claude", "label": "Claude", "pct": None, "resets_at_iso": None, "resets_text": None, "upstream_reported_at": None, "probed_at": None},
                {"id": "fable", "label": "Fable", "pct": None, "resets_at_iso": None, "resets_text": None, "upstream_reported_at": None, "probed_at": None},
                {"id": "codex", "label": "Codex", "pct": None, "resets_at_iso": None, "resets_text": None, "upstream_reported_at": None, "probed_at": None},
            ]
            snapshot["limits_health"] = None
        return snapshot

    def _hosts_stats_frame(self) -> dict[str, Any]:
        return {"type": "hosts.stats", "hosts": {self.local_host: {"host": self.local_host, "online": True, "host_status": "online"}}}

    def _sorted_summaries(self) -> list[dict[str, Any]]:
        rows = [dict(row) for row in self.session_summaries.values()]
        rows.sort(key=lambda r: (str(r.get("last_event_at") or ""), str(r.get("stream_id") or "")), reverse=True)
        return rows

    async def _emit_session_inventory(self) -> None:
        await self._broadcast_app({"type": "session.inventory", "sessions": self._sorted_summaries()})

    # ---- request_stream_events (cold-open history) ------------------------
    async def _on_request_stream_events(self, ws: Any, msg: dict[str, Any]) -> None:
        request_id = msg.get("request_id")
        host = str(msg.get("host") or "")
        session_name = str(msg.get("session_name") or "")
        stream_id = str(msg.get("stream_id") or (f"{host}:{session_name}" if host and session_name else ""))
        if not stream_id:
            await self._send(ws, {"type": "request_stream_events.error", "error_code": "internal_error", "error": "stream_id unresolved", "request_id": request_id})
            return
        try:
            limit = int(msg.get("limit") if msg.get("limit") is not None else RECENT_LIMIT_DEFAULT)
        except (TypeError, ValueError):
            limit = RECENT_LIMIT_DEFAULT
        limit = max(0, min(limit, RECENT_LIMIT_DEFAULT))
        before = msg.get("before_daemon_seq")
        events = sorted(self.recent_by_stream.get(stream_id, []), key=_event_seq)
        if before is not None:
            if self.ordinary_threads:
                await self._notify_observers({"type": "debug_replay_observed", "event": "ordinary_thread.native_page",
                                              "stream_id": stream_id, "before_daemon_seq": before})
            try:
                cutoff = int(before)
                events = [e for e in events if _event_seq(e) < cutoff]
            except (TypeError, ValueError):
                pass
        # `complete` means THIS request's response is fully delivered (all chunks),
        # NOT "no older history exists". The app fetches a bounded newest window
        # (cold-open mount-fetch uses fetch_limit=25) and pages OLDER history via
        # fresh requests carrying before_daemon_seq — so a single window response
        # is always `complete: true`, and returning `false` here makes the app's
        # mount-fetch retry-storm (chat_open_slo stalled after the first open).
        # Only when one response's serialized events exceed the frame budget do we
        # split into `.chunk` (complete:false) frames terminated by a final `.ok`.
        page = events[-limit:] if limit else []
        base = {"type": "request_stream_events.ok", "stream_id": stream_id, "request_id": request_id}
        if self._encoded_len({**base, "events": page, "complete": True}) <= STREAM_EVENTS_FRAME_BUDGET_BYTES:
            await self._send(ws, {**base, "events": page, "complete": True})
            return
        # Oversized: emit newest-chunk-first `.chunk` pages (oldest-first within a
        # chunk), then a terminal empty `.ok complete:true`.
        chunks = self._chunk_events(page, base)
        for chunk in reversed(chunks):
            await self._send(ws, {**base, "type": "request_stream_events.chunk", "events": chunk, "complete": False})
        await self._send(ws, {**base, "events": [], "complete": True})

    async def _on_thread_read(self, ws: Any, msg: dict[str, Any]) -> None:
        request_id = msg.get("request_id")
        parent_stream_id = str(msg.get("parent_stream_id") or "")
        child_stream_id = str(msg.get("child_stream_id") or "")
        entry = self.thread_history.get(f"{parent_stream_id}|{child_stream_id}")
        if not parent_stream_id or not child_stream_id or not entry:
            await self._send(ws, {"type": "thread.error", "request_id": request_id, "ok": False, "error_code": "not_direct_child", "message": "direct child history unavailable"})
            return
        cursor = msg.get("cursor")
        pages = entry.get("pages") if isinstance(entry.get("pages"), list) else []
        page = next((candidate for candidate in pages if isinstance(candidate, dict) and candidate.get("cursor") == cursor), None)
        if page is None:
            await self._send(ws, {"type": "thread.error", "request_id": request_id, "ok": False, "error_code": "cursor_invalid", "message": "history cursor unavailable"})
            return
        await self._send(ws, {
            "type": "thread.read.ok", "request_id": request_id, "ok": True,
            "parent_stream_id": parent_stream_id, "child_stream_id": child_stream_id,
            "parent_generation": str(entry.get("parent_generation") or ""),
            "child_generation": str(entry.get("child_generation") or ""),
            "rows": page.get("rows") if isinstance(page.get("rows"), list) else [],
            "next_cursor": page.get("next_cursor"),
        })

    async def _on_prompt_answer(self, ws: Any, msg: dict[str, Any]) -> None:
        # v2 `_prompt_answer`/`_apply_answer`, the route the app uses to answer an agent
        # question: a free-text answer resolves the linked notification as `resolved` with
        # its text; a choice takes the selected action's kind (else `resolved`) and carries
        # any text as custom_text. Questions the mock did not inject keep the old ack.
        request_id = msg.get("request_id")
        await self._notify_observers({"type": "debug_replay_observed", "event": "prompt.answer.received",
                                      **{key: msg[key] for key in ("request_id", "question_id", "selections", "text") if key in msg}})
        question_id = str(msg.get("question_id") or "")
        if not question_id:
            await self._send(ws, {"type": "prompt.answer.error", "request_id": request_id, "error_code": "question_id_required", "error": "question_id is required"})
            return

        async def invalid(message: str) -> None:
            await self._send(ws, {"type": "prompt.answer.error", "request_id": request_id, "ok": False,
                                  "error_code": "prompt_invalid", "error": "prompt_invalid",
                                  "question_id": question_id, "message": message})

        for legacy in ("custom_text", "value", "note"):
            if msg.get(legacy) is not None:
                await invalid(f"{legacy} is not a valid answer field; send selections and/or text")
                return
        if msg.get("text") is not None and not isinstance(msg["text"], str):
            await invalid("text must be a string")
            return
        if msg.get("selections") is not None and not isinstance(msg["selections"], list):
            await invalid("selections must be a list")
            return
        record = next((r for r in self.notifications.values()
                       if isinstance(r.get("question"), dict) and r["question"].get("question_id") == question_id), None)
        if record is None:
            await self._send(ws, {"type": "prompt.answer.ok", "request_id": request_id, "question_id": question_id})
            return
        question = record["question"]
        if question.get("state") != "open":
            await self._send(ws, {"type": "prompt.answer.ok", "request_id": request_id, "ok": True, "question": question, "already_answered": True})
            return
        text = msg.get("text") if isinstance(msg.get("text"), str) else None
        selections = list(msg["selections"]) if isinstance(msg.get("selections"), list) else None
        if question.get("response_mode") == "free_text":
            if selections or not (text or "").strip():
                await self._send(ws, {"type": "prompt.answer.error", "request_id": request_id, "ok": False, "error_code": "prompt_invalid", "error": "prompt_invalid", "question_id": question_id})
                return
            self._resolve_record(record, action_kind="resolved", selections=[], text=text)
        else:
            custom_text = text if (text or "").strip() else None
            error = None
            if selections is None and custom_text is None:
                error = "selections are required"
            elif selections is not None and not selections:
                error = "selections must contain at least one value"
            elif selections is not None and any(not isinstance(i, str) or not i for i in selections):
                error = "selections must contain non-empty strings"
            elif selections is not None and len(set(selections)) != len(selections):
                error = "selections must be unique"
            elif question.get("response_mode") not in {"single_choice", "multi_choice"}:
                error = "selections are only valid for choice questions"
            elif selections is not None and question.get("response_mode") == "single_choice" and len(selections) != 1:
                error = "single_choice questions require exactly one selection"
            else:
                option_values = {o["value"] for o in question.get("options") or []
                                 if isinstance(o, dict) and isinstance(o.get("value"), str)}
                if selections is not None and any(i not in option_values for i in selections):
                    error = "selections must be option values for the question"
            if error is not None:
                await invalid(error)
                return
            action = None
            if selections:
                for candidate in record.get("actions") or []:
                    if not isinstance(candidate, dict):
                        continue
                    value = candidate.get("value")
                    if value == selections[0] or isinstance(value, dict) and value.get("answer") == selections[0]:
                        action = candidate
                        break
            if selections and action is None:
                await invalid("notification action for first selection not found")
                return
            kind = str(action.get("kind") or "") if action is not None else "resolved"
            self._resolve_record(
                record, action_kind=kind or "resolved", selections=selections,
                action_id=action.get("action_id") if action is not None else None,
                choice=action.get("choice") if action is not None and kind == "yes_no" and isinstance(action.get("choice"), bool) else None,
                custom_text=custom_text)
        await self._send(ws, {"type": "prompt.answer.ok", "request_id": request_id, "ok": True, "question": record["question"], "notification": record})
        await self._broadcast_app({"type": "notification", "notification": record})

    @staticmethod
    def _encoded_len(frame: dict[str, Any]) -> int:
        return len(json.dumps(frame, separators=(",", ":")))

    def _chunk_events(self, page: list[dict[str, Any]], base: dict[str, Any]) -> list[list[dict[str, Any]]]:
        chunks: list[list[dict[str, Any]]] = []
        current: list[dict[str, Any]] = []
        for event in page:  # page is oldest->newest
            current.append(event)
            if self._encoded_len({**base, "events": current, "complete": False}) > STREAM_EVENTS_FRAME_BUDGET_BYTES and len(current) > 1:
                chunks.append(current[:-1])
                current = [event]
        if current:
            chunks.append(current)
        return chunks

    # ---- harness: debug_replay_* ------------------------------------------
    async def _ack(self, ws: Any, request_id: Any, status: str, *, ack_type: str, reason: str | None = None, extra: dict[str, Any] | None = None) -> None:
        frame: dict[str, Any] = {"type": ack_type, "request_id": request_id, "status": status}
        if reason:
            frame["reason"] = reason
        if extra:
            frame.update(extra)
        await self._send(ws, frame)

    @staticmethod
    def _thread_key(row: dict[str, Any]) -> list[str]:
        return [row["happened_at"], row["subject_id"], row["subject_kind"], row["subject_stream"]]

    async def _on_ordinary_thread_read(self, ws: Any, msg: dict[str, Any]) -> None:
        """Read-only scripted ordinary Threads fixture; no mutation verbs."""
        if not self.ordinary_threads:
            return
        verb = msg["type"]
        request_id = msg.get("request_id")
        if verb == "thread_ledger.thread.list":
            result = {"threads": [item["overview"] for item in self.ordinary_threads.values()]}
            if msg.get("view") == "open_attention":
                result["view"] = "open_attention"
        else:
            identity = msg.get("thread") if verb == "thread_ledger.timeline" else msg.get("thread_id")
            thread = self.ordinary_threads.get(identity) if isinstance(identity, str) else None
            if not thread:
                await self._send(ws, {"type": verb + ".error", "request_id": request_id, "error_code": "thread_not_found"})
                return
            if verb == "thread_ledger.thread.show":
                result = thread["show"]
            elif verb == "thread_ledger.thread.status":
                status = thread["status"]
                events = list(status["events"])
                before = msg.get("before")
                if before is not None:
                    events = [row for row in events if row["sequence"] < before]
                if msg.get("decisions") is True:
                    events = [row for row in events if row["kind"] == "decision"]
                page = events[:25]
                result = {**status, "events": page, "next_before": page[-1]["sequence"] if len(events) > len(page) else None}
            else:
                rows = thread.get("milestones", []) if msg.get("include_milestones") is True else thread.get("timeline", [])
                anchor = msg.get("anchor_key")
                if anchor is not None:
                    rows = [row for row in [*thread.get("timeline", []), *thread.get("older_sources", [])]
                            if self._thread_key(row) == anchor and row.get("full_text") is True]
                    if len(rows) != 1:
                        await self._send(ws, {"type": verb + ".error", "request_id": request_id,
                                             "error_code": "thread_ledger_source_unavailable"})
                        return
                after = msg.get("after_key")
                if after is not None:
                    cursor = next((index for index, row in enumerate(rows) if self._thread_key(row) == after), None)
                    rows = rows[cursor + 1:] if cursor is not None else []
                page = rows[:msg.get("limit", 50)]
                result = {"entries": page, "next_key": self._thread_key(page[-1]) if page else None}
        await self._send(ws, {**result, "type": verb + ".ok", "request_id": request_id})
        await self._notify_observers({"type": "debug_replay_observed", "event": "ordinary_thread.read",
                                      "verb": verb, "thread_id": msg.get("thread") or msg.get("thread_id"),
                                      "anchor": msg.get("anchor_key"), "milestones": msg.get("include_milestones") is True})

    async def _on_snapshot_config(self, ws: Any, msg: dict[str, Any]) -> None:
        self.observer_clients.add(ws)
        snapshot = msg.get("snapshot")
        if not isinstance(snapshot, dict):
            await self._ack(ws, msg.get("request_id"), "error", ack_type="debug_replay_snapshot_config.ack", reason="malformed_config")
            return
        default_host = str(msg.get("host") or self.local_host)
        sessions = snapshot.get("sessions") if isinstance(snapshot.get("sessions"), list) else []
        for session in sessions:
            if not isinstance(session, dict):
                continue
            row = dict(session)
            row.setdefault("host", default_host)
            sid = str(row.get("stream_id") or "")
            if not sid:
                continue
            self.session_summaries[sid] = row
        configured_history = snapshot.get("thread_history")
        if isinstance(configured_history, dict):
            self.thread_history = {
                str(key): dict(value) for key, value in configured_history.items()
                if isinstance(value, dict)
            }
        ordinary_threads = snapshot.get("ordinary_threads")
        if isinstance(ordinary_threads, dict):
            self.ordinary_threads = {key: value for key, value in ordinary_threads.items()
                                     if isinstance(key, str) and isinstance(value, dict)
                                     and all(isinstance(value.get(field), dict) for field in ("overview", "show", "status"))}
        events = snapshot.get("events") if isinstance(snapshot.get("events"), list) else []
        count = 0
        for event in events:
            if isinstance(event, dict) and event.get("stream_id"):
                self._append_recent(event)
                count += 1
        await self._emit_session_inventory()
        await self._ack(ws, msg.get("request_id"), "ok", ack_type="debug_replay_snapshot_config.ack", extra={"sessions": len(sessions), "events": count})

    async def _on_stream_events_config(self, ws: Any, msg: dict[str, Any]) -> None:
        self.observer_clients.add(ws)
        stream_id = str(msg.get("stream_id") or msg.get("expected_stream_id") or "")
        events = msg.get("events")
        if not stream_id or not isinstance(events, list):
            await self._ack(ws, msg.get("request_id"), "error", ack_type="debug_replay_stream_events_config.ack", reason="malformed_config")
            return
        normalized = sorted([dict(e) for e in events if isinstance(e, dict)], key=_event_seq)
        self.recent_by_stream[stream_id] = normalized
        self.stream_events_config[stream_id] = {
            "close_after_chunks": max(0, int(msg.get("close_after_chunks") or 0)),
            "close_once": msg.get("close_once") is not False,
        }
        await self._ack(ws, msg.get("request_id"), "ok", ack_type="debug_replay_stream_events_config.ack", extra={"enabled": True, "stream_id": stream_id, "events": len(normalized)})

    async def _on_send_echo_config(self, ws: Any, msg: dict[str, Any]) -> None:
        if msg.get("enabled") is False:
            self.send_echo = None
            await self._ack(ws, msg.get("request_id"), "ok", ack_type="debug_replay_send_echo_config.ack", extra={"enabled": False})
            return
        replies = msg.get("assistant_replies")
        stream_id = str(msg.get("stream_id") or msg.get("expected_stream_id") or "")
        if (":" not in stream_id or not all(stream_id.split(":", 1)) or not isinstance(replies, list) or len(replies) != 2
                or not all(isinstance(reply, str) and reply for reply in replies)
                or msg.get("match", "stream_id") != "stream_id" or msg.get("fail_first_send")
                or msg.get("echo_delay_ms") or msg.get("session_name_pattern")
                or not isinstance(msg.get("daemon_seq", 9001), int) or msg.get("daemon_seq", 9001) <= 0):
            await self._ack(ws, msg.get("request_id"), "error", ack_type="debug_replay_send_echo_config.ack", reason="send_echo_unsupported_by_mock")
            return
        self.send_echo = {"stream_id": stream_id, "replies": list(replies), "seq": int(msg.get("daemon_seq") or 9001), "seen": {}}
        self.observer_clients.add(ws)
        await self._ack(ws, msg.get("request_id"), "ok", ack_type="debug_replay_send_echo_config.ack", extra={"enabled": True})

    async def _on_send(self, ws: Any, msg: dict[str, Any]) -> None:
        config = self.send_echo
        stream_id = str(msg.get("stream_id") or f"{msg.get('host') or ''}:{msg.get('session_name') or ''}")
        optimistic_id = str(msg.get("optimistic_id") or msg.get("msg_id") or "")
        text = msg.get("text") if "text" in msg else msg.get("message")
        if (not config or stream_id != config["stream_id"] or not optimistic_id or not msg.get("request_id")
                or not isinstance(text, str) or not text or msg.get("attachments")):
            await self._send(ws, {"type": "send.error", "request_id": msg.get("request_id"), "error": "mock_send_unsupported"})
            return
        seen = config["seen"]
        await self._notify_observers({"type": "debug_replay_observed", "event": "send.received",
                                      "request_id": msg.get("request_id"), "stream_id": stream_id,
                                      "optimistic_id": optimistic_id, "text": text})
        if optimistic_id not in seen:
            if len(seen) >= len(config["replies"]):
                await self._send(ws, {"type": "send.error", "request_id": msg.get("request_id"), "error": "mock_turn_limit"})
                return
            seq = config["seq"] + len(seen) * 2
            host, session_name = stream_id.split(":", 1)
            common = {"host": host, "session_name": session_name, "stream_id": stream_id,
                      "provider": "codex", "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
            events = [{**common, "daemon_seq": seq, "kind": "USER", "text": text, "optimistic_id": optimistic_id},
                      {**common, "daemon_seq": seq + 1, "kind": "ASSIST", "text": config["replies"][len(seen)]}]
            seen[optimistic_id] = text
            for event in events:
                self._append_recent(event)
                self._index_session(event)
                await self._broadcast_app({"type": "chat.event", "event": event})
        elif seen[optimistic_id] != text:
            await self._send(ws, {"type": "send.error", "request_id": msg.get("request_id"), "error": "optimistic_id_conflict"})
            return
        await self._notify_observers({"type": "debug_replay_observed", "event": "send.echoed",
                                      "request_id": msg.get("request_id"), "stream_id": stream_id,
                                      "optimistic_id": optimistic_id})
        await self._send(ws, {"type": "send.result", "request_id": msg.get("request_id"), "to_stream_id": stream_id,
                              "state": "landed", "delivery": "landed", "submission_confirmed": True})

    async def _on_debug_event(self, ws: Any, msg: dict[str, Any]) -> None:
        event = msg.get("event")
        request_id = msg.get("request_id")
        if not isinstance(event, dict) or not str(event.get("stream_id") or "") or not str(event.get("kind") or ""):
            await self._ack(ws, request_id, "error", ack_type="debug_replay_event.ack", reason="malformed_event")
            return
        expected = str(msg.get("expected_stream_id") or "")
        if expected and expected != str(event.get("stream_id")):
            await self._ack(ws, request_id, "error", ack_type="debug_replay_event.ack", reason="stream_id_mismatch")
            return
        self._index_session(event)
        self._append_recent(event)
        await self._broadcast_app({"type": "chat.event", "event": event})
        await self._ack(ws, request_id, "ok", ack_type="debug_replay_event.ack")

    async def _on_debug_notification(self, ws: Any, msg: dict[str, Any]) -> None:
        notification = msg.get("notification")
        request_id = msg.get("request_id")
        if not isinstance(notification, dict):
            await self._ack(ws, request_id, "error", ack_type="debug_replay_notification.ack", reason="malformed_notification")
            return
        producer = str(notification.get("producer") or "")
        if producer == SEED_HISTORY_PRODUCER:
            await self._seed_history(ws, msg, notification)
            return
        if producer == MOCK_REMOVE_PRODUCER:
            await self._remove_session(ws, msg, notification)
            return
        # Generic notification (report/question updates for the freeze gate):
        # register it and broadcast so the app's Updates surface reflects it.
        record = self._notification_record(notification)
        await self._broadcast_app({"type": "notification", "notification": record})
        # Fidelity with the real daemon: an open agent question is also a durable
        # stream event (a `prompt.ask.ok` TOOL_RESULT carrying the notification
        # id). Persist it so a bounded request_stream_events('mount-fetch')
        # returns it and the app re-hydrates the question through its transcript
        # backfill, instead of dropping a replay-only live notification. A
        # live-only broadcast was the window-05 `no_entries` overlay-close gap.
        self._persist_agent_question_ask_event(record)
        await self._ack(ws, request_id, "ok", ack_type="debug_replay_notification.ack", extra={"notification": record})

    async def _seed_history(self, ws: Any, msg: dict[str, Any], notification: dict[str, Any]) -> None:
        request_id = msg.get("request_id")
        stream_id = str(notification.get("stream_id") or "")
        raw_events = notification.get("events")
        if not stream_id or not isinstance(raw_events, list):
            await self._ack(ws, request_id, "error", ack_type="debug_replay_notification.ack", reason="malformed_seed")
            return
        normalized: list[dict[str, Any]] = []
        for raw_event in raw_events:
            event = self._normalize_seed_event(raw_event)
            if event is None or event["stream_id"] != stream_id:
                await self._ack(ws, request_id, "error", ack_type="debug_replay_notification.ack", reason="malformed_seed_event")
                return
            normalized.append(event)
        normalized.sort(key=_event_seq)
        if normalized:
            self._index_session(normalized[0])
        ring = self.recent_by_stream.setdefault(stream_id, [])
        ring.extend(normalized)
        await self._ack(ws, request_id, "ok", ack_type="debug_replay_notification.ack", extra={"seeded": len(normalized), "stream_id": stream_id, "ring_size": len(ring)})

    async def _remove_session(self, ws: Any, msg: dict[str, Any], notification: dict[str, Any]) -> None:
        request_id = msg.get("request_id")
        stream_id = str(notification.get("stream_id") or "")
        dropped = bool(stream_id) and self.session_summaries.pop(stream_id, None) is not None
        if dropped:
            self.recent_by_stream.pop(stream_id, None)
            self.stream_events_config.pop(stream_id, None)
            await self._emit_session_inventory()
        await self._ack(ws, request_id, "ok" if dropped else "error", ack_type="debug_replay_notification.ack", reason=None if dropped else "stream_unknown", extra={"dropped": dropped})

    async def _on_debug_close(self, ws: Any, msg: dict[str, Any]) -> None:
        target = str(msg.get("client") or msg.get("target_client") or "")
        reason = str(msg.get("close_reason") or msg.get("reason") or "")
        try:
            code = int(msg.get("code") or 4000)
        except (TypeError, ValueError):
            code = 4000
        if not 1000 <= code <= 4999:
            code = 4000
        closed = 0
        for other, state in list(self.clients.items()):
            if other is ws:
                continue
            if target and state.get("client_kind") != target:
                continue
            closed += 1
            try:
                await other.close(code, reason)
            except Exception:  # noqa: BLE001
                pass
        await self._ack(ws, msg.get("request_id"), "ok", ack_type="debug_replay_close.ack", extra={"closed": closed, "target_client": target})

    async def _on_notification_await(self, ws: Any, msg: dict[str, Any]) -> None:
        # v2 `_notif_await`: reply once the app resolves, carrying its answer.
        request_id = msg.get("request_id")
        nid = str(msg.get("notification_id") or "")
        record = self.notifications.get(nid)
        if record is None:
            await self._send(ws, {"type": "notification.error", "request_id": request_id, "error_code": "notification_not_found", "error": "notification_not_found", "notification_id": nid})
            return
        if record.get("state") == "open":
            waiter = asyncio.get_running_loop().create_future()
            self.await_waiters.setdefault(nid, []).append(waiter)
            try:
                await asyncio.wait_for(waiter, timeout=float(msg.get("timeout", 30.0)))
            except asyncio.TimeoutError:
                await self._send(ws, {"type": "notification.await.timeout", "request_id": request_id, "notification_id": nid, "reason": "await_timeout"})
                return
            finally:
                waiters = self.await_waiters.get(nid, [])
                if waiter in waiters:
                    waiters.remove(waiter)
        await self._send(ws, {"type": "notification.await.ok", "request_id": request_id, "answer": self._notification_answer(self.notifications[nid])})

    async def _on_notification_resolve(self, ws: Any, msg: dict[str, Any]) -> None:
        # v2 `_notif_resolve` for the app's question answers: a selection takes the
        # matching stored action's kind, a custom-only answer is `resolved`, anything
        # else keeps the sent kind; the state follows that kind.
        request_id = msg.get("request_id")
        nid = str(msg.get("notification_id") or "")
        record = self.notifications.get(nid)
        if record is None:
            await self._send(ws, {"type": "notification.error", "request_id": request_id, "error_code": "notification_not_found", "error": "notification_not_found", "notification_id": nid})
            return
        if record.get("state") != "open":
            await self._send(ws, {"type": "notification.resolve.ok", "request_id": request_id, "notification": record, "replayed": True})
            return
        action_kind = str(msg.get("action_kind") or "")
        action_id = msg.get("action_id") if isinstance(msg.get("action_id"), str) else None
        choice = msg.get("choice") if isinstance(msg.get("choice"), bool) else None
        selections = msg.get("selections") if isinstance(msg.get("selections"), list) else None
        text = msg.get("text") if isinstance(msg.get("text"), str) else None
        custom_text = msg.get("custom_text") if isinstance(msg.get("custom_text"), str) else None
        if text is None and selections:
            action = next((a for a in record.get("actions") or [] if isinstance(a, dict) and a.get("value") == selections[0]), None)
            if action is not None:
                action_id = action_id or action.get("action_id")
                action_kind = str(action.get("kind") or action_kind)
                if action_kind == "yes_no" and choice is None and isinstance(action.get("choice"), bool):
                    choice = action["choice"]
        elif custom_text is not None:
            action_kind = "resolved"
        self._resolve_record(record, action_kind=action_kind or "resolved", action_id=action_id, choice=choice,
                             selections=selections, text=text, custom_text=custom_text,
                             note=msg.get("note") if isinstance(msg.get("note"), str) else None)
        await self._send(ws, {"type": "notification.resolve.ok", "request_id": request_id, "notification": record, "replayed": False})
        await self._broadcast_app({"type": "notification", "notification": record})

    def _resolve_record(self, record: dict[str, Any], *, action_kind: str, action_id: Any = None, choice: Any = None,
                        selections: Any = None, text: Any = None, custom_text: Any = None, note: Any = None) -> None:
        # v2 store resolve_notification: the state follows the action kind; the saved
        # answer leaves the linked question answered and wakes notification.await.
        record["state"] = NOTIFICATION_ACTION_STATE.get(action_kind, "resolved")
        record["resolution"] = {
            "action_kind": action_kind, "action_id": action_id, "choice": choice, "selections": selections,
            "text": text, "custom_text": custom_text, "note": note, "by": "pentacle-mobile",
        }
        record["resolved_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        if isinstance(record.get("question"), dict):
            record["question"] = {**record["question"], "state": "answered"}
        for waiter in self.await_waiters.pop(str(record.get("notification_id") or ""), []):
            if not waiter.done():
                waiter.set_result(True)

    # ---- helpers -----------------------------------------------------------
    def _append_recent(self, event: dict[str, Any]) -> None:
        stream_id = str(event.get("stream_id") or "")
        if not stream_id:
            return
        ring = self.recent_by_stream.setdefault(stream_id, [])
        ring.append(event)
        if len(ring) > self.recent_limit:
            del ring[: len(ring) - self.recent_limit]

    def _index_session(self, event: dict[str, Any]) -> None:
        stream_id = str(event.get("stream_id") or "")
        if not stream_id:
            return
        row = self.session_summaries.get(stream_id)
        if row is None:
            host = str(event.get("host") or (stream_id.split(":", 1)[0] if ":" in stream_id else self.local_host))
            session_name = str(event.get("session_name") or (stream_id.split(":", 1)[1] if ":" in stream_id else ""))
            row = {
                "stream_id": stream_id,
                "host": host,
                "session_name": session_name,
                "provider": str(event.get("provider") or "codex"),
                "title": session_name,
                "online": True,
            }
            self.session_summaries[stream_id] = row
        row["last_event_at"] = str(event.get("timestamp") or row.get("last_event_at") or "")
        row["last_kind"] = str(event.get("kind") or row.get("last_kind") or "")
        row["last_text"] = str(event.get("text") or "")

    def _notification_record(self, notification: dict[str, Any]) -> dict[str, Any]:
        record = dict(notification)
        record.setdefault("notification_id", f"mock-notif-{int(_now() * 1000)}")
        # v2 notifications, and the agent question they carry, are born open.
        record.setdefault("state", "open")
        if isinstance(record.get("question"), dict):
            record["question"] = {**record["question"], "state": record["question"].get("state", "open")}
        self.notifications[record["notification_id"]] = record
        return record

    def _persist_agent_question_ask_event(self, record: dict[str, Any]) -> None:
        # Real-daemon fidelity for the transcript backfill path: the daemon's
        # `prompt.ask.ok` lands as a TOOL_RESULT in the PRODUCER stream, and the
        # app re-hydrates it via useTranscriptQuestionBackfill -> notification.list
        # (answered by _on_notification_list). This is NOT the primary fix for the
        # window-05 no_entries close (that is the open snapshot inventory above);
        # it keeps the mock's backfill behaving like the daemon end to end.
        # Only an OPEN agent question that declares its producer stream is made
        # durable; report notifications and resolved replays stay broadcast-only.
        question = record.get("question")
        if not isinstance(question, dict) or str(question.get("state") or "open") != "open":
            return
        question_id = str(question.get("question_id") or "")
        stream_id = str(question.get("producer_stream_id") or record.get("surfaced_to_stream_id")
                        or record.get("answer_to_stream_id") or record.get("stream_id") or "")
        if not question_id or not stream_id:
            return
        notification_id = str(record.get("notification_id") or "")
        title = str(record.get("title") or question.get("title") or "")
        host = str(record.get("host") or (stream_id.split(":", 1)[0] if ":" in stream_id else self.local_host))
        session_name = str(record.get("session_name") or (stream_id.split(":", 1)[1] if ":" in stream_id else ""))
        ring = self.recent_by_stream.get(stream_id, [])
        next_seq = max([_event_seq(e) for e in ring] + [int(_now() * 1000)]) + 1
        ask_payload = {
            "type": "prompt.ask.ok", "ok": True,
            "notification": {"notification_id": notification_id, "title": title},
            "question": {"question_id": question_id, "notification_id": notification_id,
                         "envelope": {"title": title, "question_id": question_id}},
        }
        event = {
            "daemon_seq": next_seq, "host": host,
            "provider": str(question.get("producer_provider") or record.get("provider") or "codex"),
            "session_id": "", "session_name": session_name, "stream_id": stream_id,
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "kind": "TOOL_RESULT", "text": json.dumps(ask_payload),
            "raw": {"source": "mock-debug-replay-notification", "session_name": session_name},
        }
        self._index_session(event)
        self._append_recent(event)

    @staticmethod
    def _notification_answer(record: dict[str, Any]) -> dict[str, Any]:
        # v2 `_answer_payload`: the resolution as the asker receives it.
        resolution = record.get("resolution") or {}
        answer = {
            "notification_id": record.get("notification_id"),
            "state": record.get("state"),
            "action_id": resolution.get("action_id"),
            "action_kind": resolution.get("action_kind"),
            "selections": resolution.get("selections"),
            "note": resolution.get("note"),
        }
        for key in ("text", "custom_text"):
            if isinstance(resolution.get(key), str):
                answer[key] = resolution[key]
        return answer

    def _normalize_seed_event(self, raw_event: Any) -> dict[str, Any] | None:
        if not isinstance(raw_event, dict):
            return None
        stream_id = str(raw_event.get("stream_id") or "")
        host = str(raw_event.get("host") or "")
        session_name = str(raw_event.get("session_name") or "")
        if not stream_id and host and session_name:
            stream_id = f"{host}:{session_name}"
        if (not host or not session_name) and ":" in stream_id:
            parsed = stream_id.split(":", 1)
            host = host or parsed[0]
            session_name = session_name or parsed[1]
        if not stream_id or not host or not session_name:
            return None
        daemon_seq = raw_event.get("daemon_seq")
        if not isinstance(daemon_seq, int):
            return None
        raw = dict(raw_event.get("raw")) if isinstance(raw_event.get("raw"), dict) else {}
        raw.setdefault("source", "scripted-daemon")
        raw.setdefault("session_name", session_name)
        payload: dict[str, Any] = {
            "daemon_seq": daemon_seq,
            "host": host,
            "provider": str(raw_event.get("provider") or "codex"),
            "session_id": str(raw_event.get("session_id") or ""),
            "session_name": session_name,
            "stream_id": stream_id,
            "timestamp": str(raw_event.get("timestamp") or ""),
            "kind": str(raw_event.get("kind") or "EVENT"),
            "text": str(raw_event.get("text") or ""),
            "raw": raw,
        }
        if isinstance(raw_event.get("attachments"), list):
            payload["attachments"] = raw_event["attachments"]
        return payload

    async def _broadcast_app(self, frame: dict[str, Any]) -> None:
        payload = json.dumps(frame, separators=(",", ":"))
        for ws, state in list(self.clients.items()):
            # A freshly-connected socket is `client_kind=None, authorized=True`
            # (no auth gate) until its `hello` is dispatched. Broadcasting an
            # app frame into that pre-handshake window lands a chat.event on a
            # harness injector's socket BEFORE its own `ready` reply, breaking
            # its `welcome -> hello -> ready` handshake (the burst-phase
            # "unexpected daemon ready frame (daemon_seq N)" race). App frames
            # are only owed to a client that has completed hello, so gate on
            # client_kind being set — which also keeps harness clients excluded.
            if not state.get("client_kind") or state.get("client_kind") == "harness":
                continue
            if not state.get("authorized"):
                continue
            try:
                await ws.send(payload)
            except Exception:  # noqa: BLE001
                pass

    async def _notify_observers(self, frame: dict[str, Any]) -> None:
        for observer in list(self.observer_clients):
            try:
                await self._send(observer, frame)
            except Exception:  # noqa: BLE001 — stale observers cannot break the app path
                self.observer_clients.discard(observer)

    async def _send(self, ws: Any, frame: dict[str, Any]) -> None:
        await ws.send(json.dumps(frame, separators=(",", ":")))


async def _amain(args: argparse.Namespace) -> None:
    daemon = MockDaemon(args)
    async with serve(daemon.handler, args.bind, args.port, max_size=None):
        await asyncio.get_running_loop().create_future()  # run forever


def main() -> int:
    parser = argparse.ArgumentParser(description="standalone v2-wire mock chat_streamd for the pentacle-mobile harness")
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--bind", default="127.0.0.1")
    parser.add_argument("--host", default="mock-host", help="local host name reported in snapshots")
    parser.add_argument("--credential-registry", default="", help="path to the operator-auth-v2 credential registry JSON")
    parser.add_argument("--recent-limit", type=int, default=20000)
    parser.add_argument("--enable-debug-replay-ws", action="store_true", default=True)
    args = parser.parse_args()
    try:
        asyncio.run(_amain(args))
    except KeyboardInterrupt:
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
