"""A made-up PDF picked from the Files app and sent in a synthetic chat.

Wave 2 phone journey of spec_pentacle_mobile__chat_file_attachments_2026_12, for
a configured Release simulator build in a slot from the build owner. Written,
not yet run. It needs:

- `test/e2e/tools/mock_v2_documents_daemon.py` running on a loopback port and
  named by `DOCUMENTS_MOCK_WS_URL` (`ws://127.0.0.1:<port>`); it lists
  `operator_documents_v1`, records the managed upload and checks the send;
- `SIMULATOR_UDID` and `PENTACLE_SCENARIO_DEVICE_SET_ROOT` for the booted
  simulator, and `idb` for the accessibility taps;
- the build's harness actions `autoaccept_biometric` and `open_existing_chat`.

The scenario places `Fixture plan.pdf` (made-up bytes) in On My iPhone, opens the
synthetic chat, opens the plus menu, taps Files, picks the PDF in the system
picker, checks the file chip and that the mic is off, types a caption, sends,
and then requires the daemon's receipt of a document send (a managed upload
with purpose and name, one send carrying that upload's id and no local path)
and the named file row. No operator chat is used.
"""
from __future__ import annotations

import json
import subprocess
import time
from pathlib import Path
from urllib.parse import urlsplit

from . import _mock_chat_streamd as M
from ..harness import scenario_simctl_command
from ..harness.asserts import Verdict

SCENARIO_META = {"target_compat": {"simulator"}, "requires": []}

name = "mock_document_files_send"
FILE_NAME = "Fixture plan.pdf"
FILE_LABEL = "Fixture plan"
# Made-up PDF bytes; the phone and the mock decide the type by the extension.
FILE_BYTES = b"%PDF-1.4\n% made-up plan for the document journey\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n"
CAPTION = "Synthetic document caption"
REPLIES = ["Synthetic reply to the document.", "Synthetic second reply."]
LOCAL_STORAGE_GROUP = "group.com.apple.FileProvider.LocalStorage"


def _loopback(url: str) -> bool:
    parsed = urlsplit(url)
    return (parsed.scheme == "ws" and parsed.hostname == "127.0.0.1" and bool(parsed.port)
            and not parsed.username and not parsed.password and not parsed.query and not parsed.fragment
            and parsed.path in ("", "/"))


def actions(config: dict) -> list[str]:
    del config
    return ["autoaccept_biometric", "open_existing_chat"]


def params(config: dict) -> dict[str, str]:
    url = str(config.get("DOCUMENTS_MOCK_WS_URL") or "")
    if not _loopback(url):
        raise ValueError("DOCUMENTS_MOCK_WS_URL must name the loopback documents mock")
    return {
        "host": M.HOST,
        "provider": M.PROVIDER,
        "stream_id": M.STREAM_ID,
        "scenario_run_id": str(config.get("scenario_run_id") or config.get("RUN_ID") or "example-run"),
        "PENTACLE_EVENT_REPLAY_COMMAND": "",
        "pre_open_wait_ms": "1800",
        "ws_url": url,
    }


def _local_storage(config: dict) -> Path:
    """The simulator's On My iPhone folder, as the Files app shows it."""
    result = subprocess.run(
        scenario_simctl_command("get_app_container", str(config["SIMULATOR_UDID"]), "com.apple.DocumentsApp", "groups",
                                config=config),
        capture_output=True, text=True, timeout=20, check=False,
    )
    if result.returncode:
        raise RuntimeError("Files app group container unavailable")
    for line in result.stdout.splitlines():
        group, _, path = line.strip().partition("\t")
        if not path:
            group, _, path = line.strip().partition(" ")
        if group.strip() == LOCAL_STORAGE_GROUP and path.strip():
            return Path(path.strip()) / "File Provider Storage"
    raise RuntimeError("On My iPhone storage not found")


def preflight(config: dict, repo_root=None) -> str | None:
    del repo_root
    if not _loopback(str(config.get("DOCUMENTS_MOCK_WS_URL") or "")):
        return "DOCUMENTS_MOCK_WS_URL must name the loopback documents mock (test/e2e/tools/mock_v2_documents_daemon.py)"
    if not str(config.get("SIMULATOR_UDID") or ""):
        return "SIMULATOR_UDID is required"
    if str(config.get("PENTACLE_EVENT_REPLAY_COMMAND") or "").strip():
        return "example scenarios do not accept an external replay command"
    try:
        _local_storage(config)
    except (OSError, RuntimeError, ValueError, subprocess.TimeoutExpired) as exc:
        return f"simulator Files storage unavailable: {exc}"
    return None


def place_fixture(config: dict) -> Path:
    folder = _local_storage(config)
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / FILE_NAME
    target.write_bytes(FILE_BYTES)
    return target


def _configure_mock(control) -> None:
    control.rpc("debug_replay_snapshot_config", snapshot={"sessions": [{
        "stream_id": M.STREAM_ID, "host": M.HOST, "provider": M.PROVIDER, "session_name": M.SESSION_NAME,
        "last_text": "Synthetic chat ready.", "last_kind": "ASSIST",
        "last_event_at": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime()), "online": True, "working": False,
    }], "events": []})
    control.rpc("debug_replay_send_echo_config", stream_id=M.STREAM_ID, assistant_replies=REPLIES)


def _observed(control, event: str, timeout: float = 30.0) -> dict | None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        for frame in control.events:
            if frame.get("event") == event:
                return frame
        try:
            frame = json.loads(control.ws.recv(timeout=max(.05, min(.5, deadline - time.monotonic()))))
        except TimeoutError:
            continue
        if frame.get("type") == "debug_replay_observed":
            control.events.append(frame)
    return None


def _pick_in_files(ui, timeout: float = 30.0) -> None:
    """Choose the fixture in the system picker. The picker is system UI, so this
    reads and taps the accessibility tree directly, without the app foreground check."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        elements = ui.elements()
        for label in ("Browse", "On My iPhone"):
            tabs = [e for e in elements if e.get("AXLabel") == label and isinstance(e.get("frame"), dict)]
            if label == "On My iPhone" and tabs and not any(e.get("AXLabel") == FILE_LABEL for e in elements):
                frame = tabs[0]["frame"]
                ui._command("tap", str(int(frame["x"] + frame["width"] / 2)), str(int(frame["y"] + frame["height"] / 2)))
                time.sleep(1)
        files = [e for e in elements if e.get("AXLabel") in (FILE_LABEL, FILE_NAME) and isinstance(e.get("frame"), dict)]
        if files:
            frame = files[0]["frame"]
            ui._command("tap", str(int(frame["x"] + frame["width"] / 2)), str(int(frame["y"] + frame["height"] / 2)))
            return
        time.sleep(.5)
    raise RuntimeError("fixture PDF not found in the Files picker")


def run(config: dict, stream, cap=None) -> Verdict:
    from ._m1_native_ui import NativeUI, SystemUIInterception
    from ._m1_mock_control import MockControl

    control = None
    try:
        place_fixture(config)
        control = MockControl(str(config["DOCUMENTS_MOCK_WS_URL"]))
        _configure_mock(control)
        early = M.await_mock_session_open(stream, name=name)
        if early:
            return early
        ui = NativeUI(config)
        ui.wait(identifier="composer-input")
        ui.tap(identifier="composer-plus-button")
        ui.tap(identifier="composer-file-button")
        _pick_in_files(ui)
        ui.wait(identifier="composer-attachment-file-0", timeout=20)
        if not ui.present(label=f"{FILE_NAME}, {len(FILE_BYTES)} B"):
            return Verdict(name=name, verdict="FAIL", error="file chip missing its name and size").finish()
        mic = ui.wait(identifier="composer-mic-button")
        if mic.get("enabled") is not False:
            return Verdict(name=name, verdict="FAIL", error="mic stays on with a document staged").finish()
        if cap:
            cap.screenshot("document_chip_staged")
        ui.type_text("composer-input", CAPTION)
        ui.tap(identifier="composer-send-button")

        upload_init = _observed(control, "upload_blob_init")
        upload = _observed(control, "upload.ok")
        sent = _observed(control, "send.received")
        echoed = _observed(control, "send.echoed")
        if not upload_init or upload_init.get("purpose") != "chat_attachment" or upload_init.get("filename") != FILE_NAME:
            return Verdict(name=name, verdict="FAIL", error=f"no managed upload with purpose and name: {upload_init}").finish()
        if not upload or not upload.get("upload_id"):
            return Verdict(name=name, verdict="FAIL", error=f"daemon recorded no managed upload: {upload}").finish()
        if not sent or sent.get("refusal") or sent.get("has_localPath") is not False or sent.get("text") != CAPTION:
            return Verdict(name=name, verdict="FAIL", error=f"daemon refused or saw a local path: {sent}").finish()
        wire = sent.get("attachments") or []
        if (len(wire) != 1 or wire[0].get("upload_id") != upload["upload_id"] or wire[0].get("key") != upload["blob_sha"]
                or wire[0].get("filename") != FILE_NAME):
            return Verdict(name=name, verdict="FAIL", error=f"send does not carry the upload by its id: {wire}").finish()
        if not str(sent.get("request_id") or "").startswith("photo-") or upload_init.get("request_id") != f"{sent['request_id']}-file-0":
            return Verdict(name=name, verdict="FAIL", error="upload and send request ids are not the entry's stable ids").finish()
        if any(frame.get("event") == "send.received" for frame in control.events if frame is not sent):
            return Verdict(name=name, verdict="FAIL", error="the document message was sent more than once").finish()
        if not echoed:
            return Verdict(name=name, verdict="FAIL", error="daemon did not echo the document send").finish()

        # The daemon's copy replaces the pending row: one named bubble with Save.
        ui.wait(identifier="message-image-0-file-share", timeout=30)
        if ui.present(identifier="message-image-0-file-pending"):
            return Verdict(name=name, verdict="FAIL", error="the pending row stayed beside the echo").finish()
        if ui.count(FILE_NAME) != 1:
            return Verdict(name=name, verdict="FAIL", error="the named file row is missing or doubled").finish()
        if cap:
            cap.screenshot("document_row_sent")
        return Verdict(name=name, verdict="PASS", extras={
            "scope": "synthetic chat, made-up PDF, documents mock",
            "daemon_upload": {k: upload.get(k) for k in ("request_id", "blob_sha", "size_bytes", "upload_id", "filename")},
            "daemon_send": {k: sent.get(k) for k in ("request_id", "optimistic_id", "attachment_count", "has_localPath")},
            "send_attachments": wire,
        }).finish()
    except SystemUIInterception as exc:
        return Verdict(name=name, verdict="SETUP_FAIL", error=str(exc), extras={
            "reason_code": "system_ui_interception", "frontmost_bundle_id": exc.foreground,
        }).finish()
    except (RuntimeError, OSError, ValueError, subprocess.TimeoutExpired) as exc:
        return Verdict(name=name, verdict="FAIL", error=str(exc)).finish()
    finally:
        if control is not None:
            control.close()
