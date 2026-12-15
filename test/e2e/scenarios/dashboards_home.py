"""The iPhone Dashboards home from the dashboards:home fixture build.

Build with EXPO_PUBLIC_SCREENSHOT_HARNESS=1, EXPO_PUBLIC_SCREENSHOT_HARNESS_DEFAULT=dashboards:home,
EXPO_PUBLIC_DASHBOARD_RENDER_FIXTURE=1, EXPO_PUBLIC_DISABLE_BIOMETRIC_LOCK=1 and EXPO_PUBLIC_HARNESS=1.
The fixture seeds three open design reviews and answers the Design listing and Snow Report data reads.
"""
from __future__ import annotations
import subprocess
from .report_viewer_horizontal_scroll import _poll_element_frames
from ..harness.asserts import Verdict

name = "dashboards_home"
SCENARIO_META = {"target_compat": {"simulator"}, "requires": []}
HOME = ["dashboards-title", "dashboards-in-review-label", "dashboards-review-tile-0", "dashboards-cards-label",
        "dashboard-selector-design", "dashboard-card-design-glance", "dashboard-selector-snow-report",
        "dashboard-card-snow-report-glance"]


def actions(_config):
    return ["autoaccept_biometric"]


def params(_config):
    return {}


def make_ui(config):
    udid = config["SIMULATOR_UDID"]

    def invoke(*args):
        result = subprocess.run(["idb", "ui", *args, "--udid", udid], capture_output=True, text=True, timeout=20, check=False)
        config["trace"](" ".join(args), result)
        if result.returncode:
            raise RuntimeError(result.stderr or "native action failed")

    def frames(identifiers, timeout_s=15):
        return _poll_element_frames(udid, identifiers, timeout_s, trace=config["trace"])

    def tap(identifier):
        found = frames([identifier])
        if not found:
            raise RuntimeError(f"missing accessibility target {identifier}")
        frame = found[identifier]
        invoke("tap", str(int(frame["x"] + frame["width"] / 2)), str(int(frame["y"] + frame["height"] / 2)))

    return frames, tap


def run(config, stream, cap=None):
    frames, tap = make_ui(config)
    checks = {}
    try:
        tap("dashboards-tab-button")
        checks["home"] = bool(frames(HOME, 20))
        if cap:
            cap.screenshot("home")
        tap("dashboards-review-tile-0")
        checks["tile_opens_question"] = bool(frames(["questions-review"], 15))
        if cap:
            cap.screenshot("question")
        tap("questions-close")
        checks["back_home"] = bool(frames(["dashboards-review-tile-0"], 15))
        tap("dashboard-selector-snow-report")
        checks["card_opens_dashboard"] = bool(frames(["dashboard-back"], 15))
        if cap:
            cap.screenshot("snow-report")
    except RuntimeError as error:
        return Verdict(name, "FAIL", error=str(error), extras={"checks": checks}).finish()
    passed = all(checks.values())
    return Verdict(name, "PASS" if passed else "FAIL", error=None if passed else "missing elements", extras={"checks": checks}).finish()
