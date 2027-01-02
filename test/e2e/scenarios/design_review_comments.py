"""Comment mode on a design review's Design screen, against the service candidate's daemon.

spec_pentacle__design_review_anchored_comments_2026_12, Validation: Simulator. A configured Release build
connects to an explicit loopback daemon built from the service candidate, with its Web host serving the
Design embed and the review's revision manifest (the answer bar, and with it Comment, appears only after the
pinned page loads). The daemon is seeded with one open two-screen design review with recorded PNG blobs,
made-up designs only. The phone opens the review from its tile, switches to Comment, places a pin, adds two
comments, views all, deletes one, sees a comment a second operator client adds, and sends feedback; the
asking seat then reads the comments back with `agent-orch asset comments`.

The seeding and the second client are the service candidate's own helper, pentacle
`test/e2e/lib/seed_design_review.py` (commit 9088fa79; the answer read-back from acde3740), against its fixture daemon started as its
`test/e2e/web_gate.js` starts it. Before the run, from the pentacle candidate root with scratch dir S:
`seed_design_review.py board --library <web host design library> --staging S/staging --out S/board.json` and
`seed_design_review.py operator --registry S/operator-auth/registry.json --out S/operator.token` (a second
operator credential). The scenario env then names four argv prefixes as JSON arrays:

- `design_seed_command`: `python3 test/e2e/lib/seed_design_review.py ask --port <port> --producer local:web-gate-1
  --token-file S/web-gate-1.token --blob-root S/blobs --board S/board.json --out S/review.json`
- `design_operator_add_command`: `python3 test/e2e/lib/seed_design_review.py comment --port <port>
  --operator-token-file S/operator.token --review S/review.json` (the scenario adds `--whole --body <text>`)
- `design_asker_readback_command`: `agent-orch asset comments` run as the asking seat local:web-gate-1 against
  that daemon (the scenario adds the asset id); it prints the JSON list of comments.
- `design_answer_readback_command`: `python3 test/e2e/lib/seed_design_review.py answer --notifications-db
  S/notifications.db` (pentacle acde3740; the scenario adds the question id). It opens the fixture daemon's
  notifications.db read only and prints `{"question_id", "state", "selections", "custom_text"}`; an unknown
  question exits non-zero.

Pinch zoom and pan are not drivable through idb; the scenario checks that a drag over the picture places nothing.
"""
from __future__ import annotations

import json
import subprocess
import time
from urllib.parse import urlsplit

from .dashboards_home import make_ui
from .thread_status_navigation import elements
from ..harness.asserts import EventSpec, Verdict, await_event

name = "design_review_comments"
SCENARIO_META = {"target_compat": {"simulator"}, "requires": []}
FIRST = "Move the week picker beside the title."
SECOND = "Keep the label to one word."
FROM_WEB = "Added from the second client."


def fixture_url(config):
    value = str(config.get("ws_url") or "")
    parsed = urlsplit(value)
    if (parsed.scheme != "ws" or parsed.hostname != "127.0.0.1" or not parsed.port
            or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ("", "/")):
        raise ValueError("design_review_comments requires an explicit loopback candidate daemon")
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
    missing = [key for key in ("design_seed_command", "design_operator_add_command", "design_asker_readback_command",
                               "design_answer_readback_command") if not config.get(key)]
    return f"design_review_comments needs {', '.join(missing)} from the service candidate's fixture tools" if missing else None


def _tool(config, key, *args):
    """Runs one of the service candidate's fixture tools named in the scenario env; it prints one JSON object."""
    result = subprocess.run([*json.loads(config[key]), *args], capture_output=True, text=True, timeout=60, check=False)
    config["trace"](key, result)
    if result.returncode:
        raise RuntimeError(f"{key} failed")
    return json.loads(result.stdout)


def seed_review(config):
    # The ask step's line: question_id, asset_id, revision_id, screens [{view_id, title, w, h, blob}] and proof.
    review = _tool(config, "design_seed_command")
    if not (review.get("proof") or {}).get("open"):
        raise RuntimeError("the seeded review has no open comment store")
    return review


def operator_add(config, body):
    # A whole-design comment from the second operator connection, on the seeded review.
    return _tool(config, "design_operator_add_command", "--whole", "--body", body)


def asker_readback(config, asset_id):
    return _tool(config, "design_asker_readback_command", asset_id)


def answer_readback(config, question_id):
    return _tool(config, "design_answer_readback_command", question_id)


def answer_recorded(answer, question_id, text):
    """The daemon stored this question's answer as feedback: no selection and the count text (Contract 11)."""
    return (isinstance(answer, dict) and answer.get("question_id") == question_id and answer.get("state") == "answered"
            and not answer.get("selections") and answer.get("custom_text") == text)


def stored_feedback(snapshot):
    """The bar's stored result, not its Sending line: the answer is in the phone's durable store."""
    labels = [str(row.get("AXLabel") or row.get("AXValue") or "") for row in snapshot]
    return "Feedback sent" in labels and not any(label.startswith("Sending") for label in labels)


def ids(snapshot, prefix):
    return [value for row in snapshot for value in (row.get("AXIdentifier"), row.get("AXUniqueId"))
            if isinstance(value, str) and value.startswith(prefix)]


def run(config, stream, cap=None):
    checks = {}
    try:
        review = seed_review(config)
        asset_id, first_view = review["asset_id"], review["screens"][0]
        if not await_event(stream, EventSpec("chat:ws_open", timeout_s=30)):
            raise RuntimeError("candidate socket did not open")
        frames, tap = make_ui(config)
        udid = config["SIMULATOR_UDID"]

        def ui(*args):
            result = subprocess.run(["idb", "ui", *args, "--udid", udid], capture_output=True, text=True, timeout=20, check=False)
            config["trace"](" ".join(args), result)
            if result.returncode:
                raise RuntimeError("native action failed")

        def count():
            # iOS passes on no id of a plain line of text: the number stands right after the panel's title.
            labels = [str(row.get("AXLabel") or "") for row in elements(config)]
            return labels[labels.index("Comments") + 1] if "Comments" in labels[:-1] else ""

        def save(text):
            tap("design-comment-field")
            ui("text", text)
            tap("design-comment-save")

        # The seeded review's tile opens Design, then Comment.
        tap("dashboards-tab-button")
        tap("dashboards-review-tile-0")
        checks["comment_offered"] = bool(frames(["design-mode-comment"], 40))
        if not checks["comment_offered"]:
            raise RuntimeError("Comment was not offered for the seeded review")
        tap("design-mode-comment")
        found = frames(["design-comment-picture"], 20)
        if not found:
            raise RuntimeError("Comment layer did not mount")

        # Pins go only on the decoded picture: its button is off until then.
        deadline = time.monotonic() + 20
        while not any(row.get("AXUniqueId") == "design-comment-picture" and row.get("enabled") for row in elements(config)):
            if time.monotonic() > deadline:
                raise RuntimeError("recorded picture did not draw")
            time.sleep(0.5)
        # Nothing covers it: the whole picture stands above the panel.
        found = frames(["design-comment-picture", "design-comment-whole"], 5)
        picture, panel = found["design-comment-picture"], found["design-comment-whole"]
        checks["picture_whole"] = picture["y"] + picture["height"] <= panel["y"]
        # A drag over the picture pans and places nothing.
        ui("swipe", str(int(picture["x"] + picture["width"] * 0.3)), str(int(picture["y"] + picture["height"] * 0.5)),
           str(int(picture["x"] + picture["width"] * 0.7)), str(int(picture["y"] + picture["height"] * 0.5)), "--duration", "0.4")
        time.sleep(1)
        snapshot = elements(config)
        checks["drag_places_nothing"] = not ids(snapshot, "design-comment-pin-new") and not ids(snapshot, "design-comment-field")

        # A pin at a fixed point of the first screen, then a second comment on it.
        x, y = 0.62, 0.18
        ui("tap", str(int(picture["x"] + picture["width"] * x)), str(int(picture["y"] + picture["height"] * y)))
        if not frames(["design-comment-field"], 10):
            raise RuntimeError("tap did not open the composer")
        save(FIRST)
        checks["pin_numbered"] = bool(frames(["design-comment-pin-pin-1"], 15))
        save(SECOND)
        checks["two_comments"] = count() == "2"
        if cap:
            cap.screenshot("pin-two-comments")

        # View all, then delete the second comment.
        tap("design-comment-all")
        if cap:
            cap.screenshot("view-all")
        tap("design-comment-head-pin-1")
        # In screen order: the last is the second comment.
        deletes = ids(elements(config), "design-comment-delete-")
        if len(deletes) != 2:
            raise RuntimeError("expected two comments on the pin")
        before = count()
        tap(deletes[-1])
        deadline = time.monotonic() + 15
        while count() == before and time.monotonic() < deadline:
            time.sleep(0.5)
        checks["deleted_one"] = count() == "1"

        # A comment from another operator client appears without reopening.
        operator_add(config, FROM_WEB)
        deadline = time.monotonic() + 20
        while count() != "2" and time.monotonic() < deadline:
            time.sleep(0.5)
        checks["second_client_appears"] = count() == "2"
        if cap:
            cap.screenshot("second-client")

        # Send feedback through the durable answer, then read back as the asking seat.
        tap("design-answer-send-comments")
        # The result line stands for a moment, then Design closes.
        deadline, stored = time.monotonic() + 30, False
        while not stored and time.monotonic() < deadline:
            stored = stored_feedback(elements(config))
        checks["feedback_stored"] = stored
        checks["design_closed"] = bool(frames(["dashboards-tab-button"], 10))
        if cap:
            cap.screenshot("feedback-sent")
        # The daemon recorded the answer: this question, no selection, the count text.
        deadline = time.monotonic() + 30
        answer = answer_readback(config, review["question_id"])
        while not answer_recorded(answer, review["question_id"], "2 comments") and time.monotonic() < deadline:
            time.sleep(1)
            answer = answer_readback(config, review["question_id"])
        checks["answer_recorded"] = answer_recorded(answer, review["question_id"], "2 comments")
        comments = asker_readback(config, asset_id)
        pinned = [row for row in comments if str(row.get("block_id", "")).startswith("pin-")]
        anchor = (pinned[0].get("anchor") or {}) if pinned else {}
        checks["readback_two"] = len(comments) == 2
        checks["readback_pin"] = (len(pinned) >= 1 and pinned[0].get("block_id") == "pin-1" and pinned[0].get("body") == FIRST
                                  and anchor.get("view_id") == first_view["view_id"]
                                  and abs(float(anchor.get("x", -1)) - x) < 0.02 and abs(float(anchor.get("y", -1)) - y) < 0.02)
        checks["readback_second_client"] = any(row.get("body") == FROM_WEB for row in comments)
    except (RuntimeError, ValueError, OSError, KeyError) as error:
        return Verdict(name, "FAIL", error=str(error), extras={"checks": checks}).finish()
    passed = bool(checks) and all(checks.values())
    return Verdict(name, "PASS" if passed else "FAIL", error=None if passed else "design comment evidence missing", extras={"checks": checks}).finish()
