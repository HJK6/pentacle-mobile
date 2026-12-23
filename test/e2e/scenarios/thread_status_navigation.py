"""Exact source taps and Back through both real ordinary Threads surfaces.

Only the explicit loopback scripted daemon is eligible. The native runner
supplies a fresh synthetic operator envelope in memory; no production account
or session participates.
"""
from __future__ import annotations

import json
import subprocess
import time
from urllib.parse import urlsplit

from ._m1_mock_control import MockControl
from .dashboards_home import make_ui
from ..harness.asserts import EventSpec, Verdict, await_event, await_thread_status_landing
from ..harness.render_evidence import thread_status_landing

name = "thread_status_navigation"
SCENARIO_META = {"target_compat": {"simulator"}, "requires": []}
LEDGER_ID = "thr-" + "1" * 32
NATIVE_ID = "thr-" + "2" * 32
STREAM = "mock-host:status-native"
GENERATION = "status-fixture-generation"
STAMP = "2026-01-02T12:00:00Z"
INPUT_AT = "2026-01-02T11:58:00Z"
REPLY_AT = "2026-01-02T11:59:00Z"
DEEP_AT = "2026-01-01T12:00:00Z"


def fixture_url(config):
    value = str(config.get("ws_url") or "")
    parsed = urlsplit(value)
    if (parsed.scheme != "ws" or parsed.hostname != "127.0.0.1" or not parsed.port
            or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ("", "/")):
        raise ValueError("thread_status_navigation requires an explicit loopback scripted daemon")
    return value


def actions(_config):
    return ["autoaccept_biometric"]


def params(config):
    return {"ws_url": fixture_url(config)}


def preflight(config, _repo_root=None):
    try:
        fixture_url(config)
    except ValueError as error:
        return str(error)
    return None


def source(kind, stream, subject, happened):
    return {"subject_kind": kind, "subject_stream": stream, "subject_id": subject, "happened_at": happened}


def timeline_entry(key, text, request_id=None):
    return {**key, "entry_kind": key["subject_kind"], "author": "operator", "opening_words": text,
            "detail": "", "source_missing": False, "pointer": {}, "full_text": True, "text": text,
            **({"request_id": request_id} if request_id else {})}


def status_page(identity, objective_source, decision_source):
    objective = {"sequence": 1, "kind": "objective", "saved_at": STAMP, "source": objective_source,
                 "text": "Verify the exact conversation source"}
    decision = {"sequence": 2, "kind": "decision", "saved_at": STAMP, "source": decision_source,
                "choice": "Keep the exact reading position", "reason": "Each thread owns its source", "active": True}
    progress = {"sequence": 3, "kind": "progress", "saved_at": STAMP, "source": None,
                "result": "The fixture is ready", "next": "Read the exact source", "owner": "Agent"}
    return {"thread_id": identity, "current": {"objective": objective, "checks": [], "decisions": [decision], "progress": progress},
            "freshness": {"objective_present": True, "last_visible_save_at": STAMP, "progress_at": STAMP,
                          "operator_messages_since_save": 2}, "events": [progress, decision, objective], "next_before": None}


def fixture(config):
    ledger_stream = "thread:" + LEDGER_ID
    ledger_input = source("operator_message", ledger_stream, "fixture-ledger-input", INPUT_AT)
    ledger_reply = source("publication", ledger_stream, "fixture-ledger-reply", REPLY_AT)
    deep = source("operator_message", ledger_stream, "fixture-deep-input", DEEP_AT)
    native_input = source("direct_message", STREAM, "fixture-native-input", INPUT_AT)
    native_reply = source("direct_reply", STREAM, "1002", REPLY_AT)
    threads = {}
    for identity, title, objective, decision in (
        (LEDGER_ID, "Ledger fixture", ledger_input, deep),
        (NATIVE_ID, "Registered fixture", native_input, native_reply),
    ):
        overview = {"thread_id": identity, "canonical_thread_id": identity, "merged_into": None, "title": title,
                    "state": "open", "last_visible_at": STAMP, "waiting": False,
                    "filing": {"sequence": 1, "home_lane": None, "color_key": "gray", "mark": identity}}
        show = {**overview, "lead_qualifies": identity == NATIVE_ID, "append_target": None, "waiting_for_operator": []}
        if identity == NATIVE_ID:
            show.update(chat={"stream_id": STREAM, "generation": GENERATION},
                        lead={"stream_id": STREAM, "generation": GENERATION})
        threads[identity] = {"overview": overview, "show": show, "status": status_page(identity, objective, decision),
                             "timeline": [], "milestones": []}
    threads[LEDGER_ID]["timeline"] = [
        timeline_entry(ledger_reply, "Ledger neighbor"),
        timeline_entry(ledger_input, "Exact ledger input", "fixture-ledger-input"),
    ]
    threads[LEDGER_ID]["older_sources"] = [
        {**timeline_entry(deep, "Exact earlier input", "fixture-deep-input"), "voice": {"duration_s": 3}},
    ]
    assistant = str(config.get("PENTACLE_ASSISTANT_STREAM_ID") or "home:assistant")
    host, session_name = STREAM.split(":", 1)
    a_host, a_name = assistant.split(":", 1)
    session = {"stream_id": STREAM, "host": host, "provider": "codex", "session_name": session_name,
               "session_generation": GENERATION, "bootstrap_state": "ready", "title": "Registered fixture",
               "online": True, "last_event_at": STAMP, "last_text": "Native response", "last_kind": "ASSIST"}
    events = [
        {"stream_id": STREAM, "host": host, "provider": "codex", "session_name": session_name,
         "session_id": STREAM, "session_generation": GENERATION, "timestamp": INPUT_AT, "kind": "USER",
         "daemon_seq": 1001, "request_id": "fixture-native-input", "text": "Exact native input"},
        {"stream_id": STREAM, "host": host, "provider": "codex", "session_name": session_name,
         "session_id": STREAM, "session_generation": GENERATION, "timestamp": REPLY_AT, "kind": "ASSIST",
         "daemon_seq": 1002, "text": "Native response"},
    ]
    return {"ordinary_threads": threads, "events": events, "sessions": [
        session, {"stream_id": assistant, "host": a_host, "session_name": a_name, "provider": "composite",
                  "session_kind": "assistant_composite", "title": "Assistant", "online": True},
    ]}


def elements(config):
    result = subprocess.run(["idb", "ui", "describe-all", "--udid", config["SIMULATOR_UDID"], "--json"],
                            capture_output=True, text=True, timeout=20, check=False)
    config["trace"]("describe-all", result)
    if result.returncode:
        raise RuntimeError("accessibility snapshot failed")
    try:
        value = json.loads(result.stdout)
        return value if isinstance(value, list) else value.get("elements", [])
    except json.JSONDecodeError:
        return [json.loads(line) for line in result.stdout.splitlines() if line.strip()]


def rendered_ids(snapshot, row_id):
    prefixes = (f"message-bubble-{row_id}", f"message-card-{row_id}", f"message-text-{row_id}:")
    return [row_id] if any(
        any(isinstance(e.get(key), str) and (e[key] in prefixes[:2] or e[key].startswith(prefixes[2]))
            for key in ("AXIdentifier", "AXUniqueId")) for e in snapshot
    ) else []


def type_draft(config, tap, text):
    tap("composer-input")
    result = subprocess.run(["idb", "ui", "text", text, "--udid", config["SIMULATOR_UDID"]],
                            capture_output=True, text=True, timeout=20, check=False)
    config["trace"]("type fixture draft", result)
    if result.returncode:
        raise RuntimeError("fixture typing failed")


def draft_present(snapshot, text):
    return any("composer-input" in (row.get("AXIdentifier"), row.get("AXUniqueId"))
               and text in (row.get("AXValue"), row.get("value")) for row in snapshot)


def run(config, stream, cap=None):
    checks = {}
    control = None
    try:
        control = MockControl(fixture_url(config))
        control.rpc("debug_replay_snapshot_config", snapshot=fixture(config), host="mock-host")
        if not await_event(stream, EventSpec("chat:ws_open", timeout_s=30)):
            raise RuntimeError("mock socket did not open")
        frames, tap = make_ui(config)
        tap("threads-tab-button")
        for label, identity, row_id, source_id in (
            ("ledger", LEDGER_ID, "thread-input-fixture-ledger-input", "fixture-ledger-input"),
            ("registered", NATIVE_ID, "1001", "fixture-native-input"),
        ):
            tap(f"thread-list-row-{identity}")
            if not frames(["composer-input", "thread-detail-tab-status"], 20):
                raise RuntimeError(f"{label} conversation did not mount")
            draft = f"Retained {label} draft"
            type_draft(config, tap, draft)
            tap("thread-detail-tab-status")
            if not frames(["thread-status-objective-source"], 20):
                raise RuntimeError(f"{label} status did not load")
            if cap:
                cap.screenshot(f"{label}-status")
            cutoff = time.monotonic()
            tap("thread-status-objective-source")
            captured, landed = await_thread_status_landing(stream, row_id, source_id, not_before=cutoff)
            if not captured or not landed:
                raise RuntimeError(f"{label} exact source did not become visible")
            if cap:
                cap.screenshot(f"{label}-exact-source")
            visible = rendered_ids(elements(config), row_id)
            tap("thread-status-source-back")
            restored = await_event(stream, EventSpec("harness:ui_trace", {
                "kind": "thread_status_origin_restored", "panel": "Status"}, 10), not_before=landed.received_at)
            checks[f"{label}_exact_back"] = bool(restored and thread_status_landing(
                row_id, source_id, visible, captured.data, landed.data, restored.data))
            if cap:
                cap.screenshot(f"{label}-status-back")
            if not checks[f"{label}_exact_back"]:
                raise RuntimeError(f"{label} native source or Back proof was incomplete")
            if label == "ledger":
                tap("thread-detail-tab-event-log")
                cutoff = time.monotonic()
                tap("thread-status-source-2")
                exact = await_event(stream, EventSpec("harness:ui_trace", {
                    "kind": "thread_status_exact_source", "source_id": "fixture-deep-input", "available": True,
                }, 10), not_before=cutoff)
                if not exact or not frames(["thread-status-source-back"], 10):
                    raise RuntimeError("unloaded ordinary source did not open")
                checks["ledger_exact_read"] = bool(rendered_ids(elements(config), "thread-input-fixture-deep-input"))
                if cap:
                    cap.screenshot("ledger-unloaded-source")
                tap("thread-status-source-back")
                restored = await_event(stream, EventSpec("harness:ui_trace", {
                    "kind": "thread_status_origin_restored", "panel": "Event log"}, 10), not_before=exact.received_at)
                checks["ledger_log_back"] = bool(restored and frames(["thread-detail-tab-event-log"], 10))
            if label == "registered":
                tap("thread-detail-tab-event-log")
                cutoff = time.monotonic()
                tap("thread-status-source-2")
                captured, landed = await_thread_status_landing(stream, "1002", "1002", not_before=cutoff, panel="Event log")
                if not captured or not landed:
                    raise RuntimeError("registered exact reply did not become visible")
                visible = rendered_ids(elements(config), "1002")
                if cap:
                    cap.screenshot("registered-exact-reply")
                tap("thread-status-source-back")
                restored = await_event(stream, EventSpec("harness:ui_trace", {
                    "kind": "thread_status_origin_restored", "panel": "Event log"}, 10), not_before=landed.received_at)
                checks["registered_reply_back"] = bool(restored and thread_status_landing(
                    "1002", "1002", visible, captured.data, landed.data, restored.data))
            tap("thread-detail-tab-thread")
            checks[f"{label}_draft"] = draft_present(elements(config), draft)
            tap("thread-detail-back")
        # The mock emits only request identities, so one exact read and no
        # native paging can be checked independently of visual resemblance.
        control.rpc("debug_replay_snapshot_config", snapshot={})
        anchors = [event for event in control.events if event.get("event") == "ordinary_thread.read" and event.get("anchor")]
        checks["one_exact_read"] = len(anchors) == 1 and anchors[0].get("thread_id") == LEDGER_ID and anchors[0]["anchor"][1] == "fixture-deep-input"
        checks["no_native_paging"] = not any(event.get("event") == "ordinary_thread.native_page" for event in control.events)
    except (RuntimeError, ValueError, OSError) as error:
        return Verdict(name, "FAIL", error=str(error), extras={"checks": checks}).finish()
    finally:
        if control:
            control.close()
    passed = bool(checks) and all(checks.values())
    return Verdict(name, "PASS" if passed else "FAIL", error=None if passed else "source or Back evidence missing", extras={"checks": checks}).finish()
