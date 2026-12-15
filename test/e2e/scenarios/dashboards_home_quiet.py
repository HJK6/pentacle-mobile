"""The iPhone Dashboards home with nothing in review (same build as dashboards_home)."""
from __future__ import annotations
from .dashboards_home import HOME, make_ui
from ..harness.asserts import Verdict

name = "dashboards_home_quiet"
SCENARIO_META = {"target_compat": {"simulator"}, "requires": []}


def actions(_config):
    return ["autoaccept_biometric", "dashboards_quiet"]


def params(_config):
    return {}


def run(config, stream, cap=None):
    frames, tap = make_ui(config)
    try:
        tap("dashboards-tab-button")
        cards = frames([item for item in HOME if "review" not in item], 20)
        review = frames(["dashboards-in-review-label"], 3)
    except RuntimeError as error:
        return Verdict(name, "FAIL", error=str(error)).finish()
    if cap:
        cap.screenshot("quiet")
    passed = bool(cards) and not review
    return Verdict(name, "PASS" if passed else "FAIL", error=None if passed else "quiet home wrong", extras={"cards": bool(cards), "review_group": bool(review)}).finish()
