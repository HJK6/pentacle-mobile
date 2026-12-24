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

The scenario creates this run's own made-up PDF in On My iPhone
(`Fixture plan <run>-<token>.pdf`, never an existing file) and deletes that one
file when it ends. It opens the synthetic chat, opens the plus menu, taps Files,
walks Browse and On My iPhone in the system picker (reading the tree again after
every tap) and picks the PDF, checks the file chip and that the mic is off,
types a caption, sends, and then requires the daemon's receipt of a document
send (a managed upload with purpose and name, one send carrying that upload's id
and no local path) and the named file row. A fixture that cannot be placed, or a
picker that opens but does not lead to the fixture, is SETUP_FAIL, apart from a
product FAIL. No operator chat is used.
"""
from __future__ import annotations

import json
import re
import secrets
import subprocess
import time
from pathlib import Path
from urllib.parse import urlsplit

from . import _mock_chat_streamd as M
from ..harness import scenario_simctl_command
from ..harness.asserts import Verdict

SCENARIO_META = {"target_compat": {"simulator"}, "requires": []}

name = "mock_document_files_send"
# Made-up PDF bytes; the phone and the mock decide the type by the extension.
FILE_BYTES = b"%PDF-1.4\n% made-up plan for the document journey\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n"
CAPTION = "Synthetic document caption"
REPLIES = ["Synthetic reply to the document.", "Synthetic second reply."]
LOCAL_STORAGE_GROUP = "group.com.apple.FileProvider.LocalStorage"
RUN_UNSAFE = re.compile(r"[^A-Za-z0-9-]+")


class PickerSetupError(RuntimeError):
    """The system picker opened but did not lead to the fixture: simulator set-up, not the app."""


def fixture_name(config: dict) -> str:
    """This run's own file name: the run id and a fresh token, so no two runs share it."""
    run = RUN_UNSAFE.sub("-", str(config.get("scenario_run_id") or config.get("RUN_ID") or "")).strip("-")[:24] or "run"
    return f"Fixture plan {run}-{secrets.token_hex(4)}.pdf"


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


def place_fixture(config: dict, file_name: str) -> Path:
    """Create this run's file; an existing file of that name is never overwritten."""
    folder = _local_storage(config)
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / file_name
    with open(target, "xb") as handle:
        try:
            handle.write(FILE_BYTES)
        except OSError:
            target.unlink(missing_ok=True)
            raise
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


PICKER_PLACES = ("On My iPhone", "Browse")
PICKER_SIGNS = PICKER_PLACES + ("Recents", "Shared")
PICKER_TAPS_PER_PLACE = 3


def _element(elements: list[dict], labels) -> dict | None:
    return next((e for e in elements if e.get("AXLabel") in labels and isinstance(e.get("frame"), dict)), None)


def _tap(ui, element: dict) -> None:
    frame = element["frame"]
    ui._command("tap", str(int(frame["x"] + frame["width"] / 2)), str(int(frame["y"] + frame["height"] / 2)))


def _pick_in_files(ui, file_name: str, timeout: float = 30.0) -> None:
    """Choose this run's fixture in the system picker. The picker is system UI, so
    this reads and taps the accessibility tree directly, without the app
    foreground check. It may open in Recents: it walks Browse, then On My iPhone,
    and reads the tree again after every tap before deciding the next one."""
    labels = (file_name, file_name.rsplit(".", 1)[0])
    deadline = time.monotonic() + timeout
    taps = {place: 0 for place in PICKER_PLACES}
    picker_seen = False
    while time.monotonic() < deadline:
        elements = ui.elements()
        fixture = _element(elements, labels)
        if fixture:
            _tap(ui, fixture)
            return
        picker_seen = picker_seen or _element(elements, PICKER_SIGNS) is not None
        # On My iPhone when it is in view, otherwise Browse to bring it into view.
        place = next((e for e in (_element(elements, (p,)) for p in PICKER_PLACES if taps[p] < PICKER_TAPS_PER_PLACE) if e), None)
        if place is not None:
            taps[place["AXLabel"]] += 1
            _tap(ui, place)
            time.sleep(1)
            continue
        time.sleep(.5)
    if picker_seen:
        raise PickerSetupError(f"the Files picker opened but did not lead to {file_name} under Browse, On My iPhone")
    raise RuntimeError("the Files picker did not open from the composer")


def run(config: dict, stream, cap=None) -> Verdict:
    from ._m1_native_ui import NativeUI, SystemUIInterception
    from ._m1_mock_control import MockControl

    control = None
    target = None
    file_name = fixture_name(config)
    try:
        try:
            target = place_fixture(config, file_name)
        except (OSError, RuntimeError, subprocess.TimeoutExpired) as exc:
            return Verdict(name=name, verdict="SETUP_FAIL", error=f"fixture not placed: {exc}", extras={
                "reason_code": "fixture_placement",
            }).finish()
        control = MockControl(str(config["DOCUMENTS_MOCK_WS_URL"]))
        _configure_mock(control)
        early = M.await_mock_session_open(stream, name=name)
        if early:
            return early
        ui = NativeUI(config)
        ui.wait(identifier="composer-input")
        ui.tap(identifier="composer-plus-button")
        ui.tap(identifier="composer-file-button")
        _pick_in_files(ui, file_name)
        ui.wait(identifier="composer-attachment-file-0", timeout=20)
        if not ui.present(label=f"{file_name}, {len(FILE_BYTES)} B"):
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
        if not upload_init or upload_init.get("purpose") != "chat_attachment" or upload_init.get("filename") != file_name:
            return Verdict(name=name, verdict="FAIL", error=f"no managed upload with purpose and name: {upload_init}").finish()
        if not upload or not upload.get("upload_id"):
            return Verdict(name=name, verdict="FAIL", error=f"daemon recorded no managed upload: {upload}").finish()
        if not sent or sent.get("refusal") or sent.get("has_localPath") is not False or sent.get("text") != CAPTION:
            return Verdict(name=name, verdict="FAIL", error=f"daemon refused or saw a local path: {sent}").finish()
        wire = sent.get("attachments") or []
        if (len(wire) != 1 or wire[0].get("upload_id") != upload["upload_id"] or wire[0].get("key") != upload["blob_sha"]
                or wire[0].get("filename") != file_name):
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
        if ui.count(file_name) != 1:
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
    except PickerSetupError as exc:
        return Verdict(name=name, verdict="SETUP_FAIL", error=str(exc), extras={
            "reason_code": "files_picker_setup",
        }).finish()
    except (RuntimeError, OSError, ValueError, subprocess.TimeoutExpired) as exc:
        return Verdict(name=name, verdict="FAIL", error=str(exc)).finish()
    finally:
        if control is not None:
            control.close()
        # Only this run's own file, never the folder or another file.
        if target is not None:
            target.unlink(missing_ok=True)
