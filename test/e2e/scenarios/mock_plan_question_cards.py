"""Exercise one synthetic question on Home, inside its thread, and in All pending."""
from __future__ import annotations

import asyncio
import math
import subprocess
import threading
import time
from concurrent.futures import Future
from contextlib import contextmanager

from ..harness import scenario_simctl_command
from ..harness.asserts import EventSpec, Verdict, await_event
from ..tools.plan_question_fixture import PlanFixture
from . import thread_status_navigation as nav
from ._m1_native_ui import NativeUI

NAME = "mock_plan_question_cards"
PLACES = ("home", "thread", "pending")
TARGET = "extra-extra-extra-large"
PENDING_LINK = "pentacle://pentacle/questions"


@contextmanager
def bound_fixture(config):
    from websockets.asyncio.server import serve

    daemon = PlanFixture(config)
    ready = Future()
    stop = threading.Event()
    finished = Future()

    async def host():
        async with serve(daemon.handler, "127.0.0.1", 0, close_timeout=2) as server:
            port = server.sockets[0].getsockname()[1]
            daemon.endpoint = f"ws://127.0.0.1:{port}"
            ready.set_result(daemon.endpoint)
            while not stop.is_set():
                await asyncio.sleep(.05)

    def serve_owned():
        try:
            asyncio.run(host())
        except Exception as exc:
            if not ready.done():
                ready.set_exception(exc)
            finished.set_exception(exc)
        else:
            finished.set_result(None)

    worker = threading.Thread(target=serve_owned, name="synthetic-plan", daemon=True)
    worker.start()
    try:
        yield {**config, "ws_url": ready.result(timeout=8), "_plan_fixture": daemon}
    finally:
        daemon.endpoint = None
        stop.set()
        worker.join(timeout=8)
        if worker.is_alive():
            raise RuntimeError("plan fixture did not stop")
        finished.result(timeout=1)


def fixture_url(config):
    daemon = config.get("_plan_fixture")
    url = nav.fixture_url(config)
    if not isinstance(daemon, PlanFixture) or url != getattr(daemon, "endpoint", None):
        raise ValueError("only the owned plan fixture may be used")
    return url


def actions(_config):
    return ["autoaccept_biometric"]


def params(config):
    return {"ws_url": fixture_url(config)}


def complete(evidence):
    def measured(n):
        return type(n) in (int, float) and math.isfinite(n)

    def valid(row):
        return (all(row.get(k) is True for k in ("draft", "jump", "returned", "large_text", "status", "identity"))
                and all(measured(row.get(k)) and row[k] >= 32 for k in ("scroll", "table"))
                and measured(row.get("back_delta")) and 0 <= row["back_delta"] <= 2
                and brought_into_view(row))

    def brought_into_view(row):
        # Answer must bring the first choice from outside the card's viewport to inside it.
        before, after, height, viewport = (row.get(k) for k in (
            "before_choice_y", "after_choice_y", "choice_height", "viewport_height"))
        if not all(measured(n) for n in (before, after, height, viewport)) or height <= 0:
            return False
        inside = lambda y: 0 <= y and y + height <= viewport
        outside = before + height <= 0 or before >= viewport
        return outside and inside(after) and abs(before - after) >= 32
    return set(evidence) == set(PLACES) and all(valid(row) for row in evidence.values())


def size(config, *args):
    cmd = scenario_simctl_command("ui", config["SIMULATOR_UDID"], "content_size", *args, config=config)
    return subprocess.run(cmd, capture_output=True, text=True, check=True, timeout=15).stdout.strip()


@contextmanager
def large_text(config):
    before = size(config)
    if before not in {"extra-small", "small", "medium", "large", "extra-large", "extra-extra-large",
                      TARGET, "accessibility-medium", "accessibility-large", "accessibility-extra-large",
                      "accessibility-extra-extra-large", "accessibility-extra-extra-extra-large"}:
        raise RuntimeError("cannot establish initial text size")
    try:
        size(config, TARGET)
        if size(config) != TARGET:
            raise RuntimeError("large text unavailable")
        yield
    finally:
        size(config, before)
        if size(config) != before:
            raise RuntimeError("text size was not restored")


def frame(elements, name):
    hits = [e["frame"] for e in elements if name in (e.get("AXIdentifier"), e.get("AXUniqueId"))
            and e.get("frame") and e["frame"]["width"] > 0 and e["frame"]["height"] > 0]
    if len(hits) != 1:
        raise RuntimeError(f"missing or ambiguous {name}")
    return hits[0]


def swipe(ui, identifier, start, end):
    ui.check_foreground()
    elements = ui.elements()
    area = frame(elements, identifier)
    roots = [r["frame"] for r in elements if r.get("role") == "AXApplication"]
    if len(roots) != 1:
        raise RuntimeError("unknown application bounds")
    root = roots[0]
    bottom = min([root["y"] + root["height"]] + [e["frame"]["y"] for e in elements
                 if e.get("type") == "Keyboard" and e.get("frame", {}).get("height", 0) > 0])
    left = max(area["x"], root["x"])
    top = max(area["y"], root["y"])
    width = min(area["x"] + area["width"], root["x"] + root["width"]) - left
    height = min(area["y"] + area["height"], bottom) - top
    if width < 32 or height < 32:
        raise RuntimeError("gesture target obstructed")
    points = [str(int(value)) for x, y in (start, end) for value in (left + width * x, top + height * y)]
    ui._command("swipe", *points, "--duration", ".65")
    time.sleep(.65)
    ui.check_foreground()


def within(ui, name, container):
    elements = ui.elements()
    hits = ui.visible(elements, name)
    if len(hits) != 1:
        return None
    rect, bounds = hits[0]["frame"], frame(elements, container)
    for axis, length in (("x", "width"), ("y", "height")):
        if rect[axis] < bounds[axis] - 1 or rect[axis] + rect[length] > bounds[axis] + bounds[length] + 1:
            return None
    return hits[0]


def reveal(ui, name, *, earlier=False):
    for attempt in range(6):
        item = within(ui, name, "questions-scroll")
        if item:
            return item
        if attempt < 5:
            a, b = (.27, .73) if earlier else (.73, .27)
            swipe(ui, "questions-scroll", (.56, a), (.56, b))
    raise RuntimeError(f"cannot reveal {name} in card")


def text(item):
    return " ".join(str(item.get(k) or "") for k in ("AXLabel", "AXValue", "value", "label"))


def snapshot(cap, place, label):
    if cap:
        cap.screenshot(f"{place}-{label}")


def headings(ui):
    elements = ui.elements()
    bounds = frame(elements, "questions-plan-scroll")
    visible = {}
    for index in range(14):
        name = f"questions-plan-heading-{index}"
        items = ui.visible(elements, name)
        if len(items) != 1:
            continue
        pos = items[0]["frame"]
        if bounds["y"] <= pos["y"] and pos["y"] + pos["height"] <= bounds["y"] + bounds["height"]:
            visible[index] = pos["y"]
    return visible


def exercise_reader(ui, cap, place):
    first = "questions-plan-table-0-head-0"
    last = "questions-plan-table-0-head-6"
    table = "questions-plan-table-0"
    if "Trail map" not in text(ui.wait("questions-plan-heading-0")):
        raise RuntimeError("wrong plan title")
    left = ui.wait(first)
    if "Track" not in text(left) or within(ui, last, table):
        raise RuntimeError("missing wide table overflow")
    snapshot(cap, place, "top")
    movement = 0
    for _ in range(6):
        # A shared header cell must physically move between frames.
        a = ui.elements()
        swipe(ui, table, (.84, .5), (.20, .5))
        b = ui.elements()
        for index in range(7):
            key = f"{table}-head-{index}"
            try:
                delta = frame(a, key)["x"] - frame(b, key)["x"]
            except RuntimeError:
                continue
            movement = max(movement, delta)
        right = within(ui, last, table)
        if right and "Note" in text(right):
            break
    else:
        raise RuntimeError("last column not readable")
    snapshot(cap, place, "right")
    vertical = 0
    for _ in range(3):
        before = headings(ui)
        swipe(ui, "questions-plan-scroll", (.58, .69), (.58, .43))
        after = headings(ui)
        for key in before.keys() & after.keys():
            vertical = max(vertical, before[key] - after[key])
        if vertical >= 32 and after:
            break
    if not after or vertical < 32 or movement < 32:
        raise RuntimeError("reader or table did not move")
    snapshot(cap, place, "reading")
    return vertical, movement, after


def check_return(ui, daemon, action, *, opening=False):
    # Only a new read by the reader itself counts. The thread reads the same question for its own list.
    seen = set(daemon.status_reads)

    def proved():
        return any(read.startswith("plan-") and read not in seen for read in daemon.status_reads)

    ui.tap("questions-plan-" + action)
    if opening:
        ui.wait("questions-plan-scroll")
    elif not ui.wait_absent("questions-plan-scroll"):
        raise RuntimeError("reader remained open")
    deadline = time.monotonic() + 10
    while not proved() and time.monotonic() < deadline:
        time.sleep(.1)
    if not proved() or daemon.writes:
        raise RuntimeError("missing status check or unexpected write")


def choice_position(ui):
    elements = ui.elements()
    choice, card = frame(elements, "questions-option-1"), frame(elements, "questions-scroll")
    return choice["y"] - card["y"], choice["height"], card["height"]


def hide_choices(ui):
    """Leave Read full plan in view with every choice below the card's edge."""
    for _ in range(6):
        offset, _height, viewport = choice_position(ui)
        if offset >= viewport and within(ui, "questions-plan-open", "questions-scroll"):
            return offset
        swipe(ui, "questions-scroll", (.56, .44), (.56, .56))
    raise RuntimeError("choices remain in view beside the plan")


def open_pending(config, ui):
    command = scenario_simctl_command("openurl", config["SIMULATOR_UDID"], PENDING_LINK, config=config)
    subprocess.run(command, capture_output=True, text=True, check=True, timeout=20)
    # The system may ask before it follows a link of its own scheme.
    if not ui.present("questions-counter", timeout=6) and ui.present(label="Open"):
        ui.tap(label="Open")
    ui.wait("questions-counter")


def inspect_place(config, ui, cap, place):
    daemon = config["_plan_fixture"]
    if place == "home":
        ui.wait(label="Questions, 1 pending")
        if not ui.present("questions-scroll", timeout=2):
            ui.tap(label="Questions, 1 pending")
    elif place == "thread":
        ui.tap("threads-tab-button")
        ui.tap("thread-list-row-" + nav.NATIVE_ID)
        ui.wait("thread-detail-back")
    else:
        ui.tap("thread-detail-back")
        open_pending(config, ui)

    ui.wait("questions-scroll")
    initial = text(reveal(ui, "questions-prompt", earlier=True))
    if daemon.status["envelope"]["title"] not in initial:
        raise RuntimeError("wrong decision")
    if "Read full plan" not in text(reveal(ui, "questions-plan-open")):
        raise RuntimeError("expected full plan control missing")
    note = "map " + place
    reveal(ui, "questions-own")
    ui.tap("questions-own")
    ui._command("text", note)
    if note not in text(ui.wait("questions-own")):
        raise RuntimeError("could not establish the draft")
    opening = reveal(ui, "questions-plan-open", earlier=True)
    y = opening["frame"]["y"]
    reads = sum(read.startswith("plan-") for read in daemon.status_reads)
    snapshot(cap, place, "draft")
    check_return(ui, daemon, "open", opening=True)
    vertical, horizontal, reading = exercise_reader(ui, cap, place)
    check_return(ui, daemon, "back")
    # Observe the returned card without a corrective scroll.
    restored = within(ui, "questions-plan-open", "questions-scroll")
    if not restored:
        raise RuntimeError("Back lost the card position")
    delta = abs(y - restored["frame"]["y"])
    snapshot(cap, place, "back")
    before = hide_choices(ui)
    check_return(ui, daemon, "open", opening=True)
    time.sleep(.6)
    again = headings(ui)
    anchor = min(reading)
    same = anchor in again and abs(reading[anchor] - again[anchor]) <= 2
    check_return(ui, daemon, "answer")
    jumped = within(ui, "questions-option-1", "questions-scroll")
    after, height, viewport = choice_position(ui)
    snapshot(cap, place, "answer")
    draft = note in text(reveal(ui, "questions-own"))
    return dict(scroll=vertical, table=horizontal, back_delta=delta, draft=draft,
                jump=bool(jumped and "Approve" in text(jumped)), returned=same,
                large_text=size(config) == TARGET, status=sum(read.startswith("plan-") for read in daemon.status_reads) >= reads + 4,
                before_choice_y=before, after_choice_y=after, choice_height=height, viewport_height=viewport,
                identity=daemon.writes == 0 and daemon.status["envelope"]["title"] in text(
                    reveal(ui, "questions-prompt", earlier=True)),
                reader_heading=anchor, reader_y=reading[anchor], resumed_y=again.get(anchor))


def run(config, stream, cap=None):
    fixture_url(config)
    daemon = config["_plan_fixture"]
    proof = {}
    stage = "connection"
    try:
        if not await_event(stream, EventSpec("chat:ws_open", timeout_s=30)):
            raise RuntimeError("fixture connection timed out")
        ui = NativeUI(config)
        stage = "text size"
        with large_text(config):
            for stage in PLACES:
                proof[stage] = inspect_place(config, ui, cap, stage)
            stage = "restore text size"
        stage = "coverage"
        if not complete(proof) or daemon.writes:
            raise RuntimeError("incomplete reader coverage")
        return Verdict(NAME, "PASS", extras={"placements": proof, "writes": daemon.writes}).finish()
    except Exception as exc:
        return Verdict(NAME, "FAIL", error=f"{stage}: {type(exc).__name__}",
                       extras={"placements": proof, "writes": daemon.writes, "reads": daemon.reads}).finish()
