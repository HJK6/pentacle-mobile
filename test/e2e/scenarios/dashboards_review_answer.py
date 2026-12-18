"""A design review answered from Design's bar, from the dashboards:review_answer fixture build.

Build with EXPO_PUBLIC_SCREENSHOT_HARNESS=1, EXPO_PUBLIC_SCREENSHOT_HARNESS_DEFAULT=dashboards:review_answer,
EXPO_PUBLIC_DASHBOARD_RENDER_FIXTURE=1, EXPO_PUBLIC_DISABLE_BIOMETRIC_LOCK=1 and EXPO_PUBLIC_HARNESS=1.
The fixture seeds two open design reviews, loads a stub Design page for the set address, and stores an answer
through a stub that traces its question, selections and whether it carried text.
"""
from __future__ import annotations
import subprocess
import time
from .dashboards_home import make_ui
from ..harness.asserts import EventSpec, Verdict, await_event

name = "dashboards_review_answer"
SCENARIO_META = {"target_compat": {"simulator"}, "requires": []}
FEEDBACK = "Tighten the delivery states."
QUESTIONS = {"review-delivery": "q-review-delivery", "review-baseline": "q-review-baseline"}


def actions(_config):
    return ["autoaccept_biometric"]


def params(_config):
    return {}


def run(config, stream, cap=None):
    frames, tap = make_ui(config)
    checks = {}
    stored = []

    def shot(label):
        if cap:
            cap.screenshot(label)

    def gone(identifier, timeout_s=10):
        deadline = time.monotonic() + timeout_s
        while time.monotonic() < deadline:
            if not frames([identifier], 1):
                return True
        return False

    def answer_stored():
        event = await_event(stream, EventSpec("harness:ui_trace", {"kind": "review_answer_stored"}, 20),
                            not_before=stored[-1].received_at + 1e-6 if stored else None)
        if event:
            stored.append(event)
        return event

    try:
        tap("dashboards-tab-button")
        checks["two_tiles"] = bool(frames(["dashboards-review-tile-0", "dashboards-review-tile-1"], 20))
        shot("home")
        # The newest review: its tile opens Design with the bar, and no question card.
        tap("dashboards-review-tile-0")
        checks["tile_opens_design_with_bar"] = bool(frames(["design-webview", "design-answer-line", "design-answer-approve"], 15))
        checks["no_question_card"] = not frames(["questions-review"], 2)
        shot("design-inreview-phone-set")
        tap("design-answer-approve")
        checks["approved_line"] = bool(frames(["design-answer-result"], 5))
        shot("approved")
        first = answer_stored()
        checks["approve_stored_option_alone"] = bool(first) and first.data.get("question_id") == QUESTIONS["review-delivery"] \
            and first.data.get("selections") == ["approve"] and first.data.get("text_present") is False
        checks["returns_to_tab_one_tile"] = bool(frames(["dashboards-review-tile-0"], 10)) and gone("dashboards-review-tile-1")
        shot("home-one-left")
        # The second review is sent back with typed feedback.
        tap("dashboards-review-tile-0")
        checks["second_opens_design"] = bool(frames(["design-answer-feedback"], 15))
        tap("design-answer-feedback")
        tap("design-answer-feedback-input")
        result = subprocess.run(["idb", "ui", "text", FEEDBACK, "--udid", config["SIMULATOR_UDID"]],
                                capture_output=True, text=True, timeout=20, check=False)
        config["trace"]("text", result)
        shot("design-inreview-phone-feedback")
        tap("design-answer-send")
        checks["feedback_line"] = bool(frames(["design-answer-result"], 5))
        shot("feedback-sent")
        second = answer_stored()
        checks["feedback_stored_text_no_selection"] = bool(second) and second.data.get("question_id") == QUESTIONS["review-baseline"] \
            and second.data.get("selections") == [] and second.data.get("text_present") is True
        checks["returns_to_tab_none_left"] = bool(frames(["dashboards-title"], 10)) and gone("dashboards-in-review-label")
        shot("home-none-left")
    except RuntimeError as error:
        return Verdict(name, "FAIL", error=str(error), extras={"checks": checks}).finish()
    passed = all(checks.values())
    return Verdict(name, "PASS" if passed else "FAIL", error=None if passed else "missing elements",
                   extras={"checks": checks}).finish()
