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
# The device lists buttons, choices and inputs by identifier, plain text only by its words, and scroll areas not at all.
TABLE = ("Track", "Distance", "Time", "Owner", "Status", "Weather", "Note")
TITLE_LINE = 27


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
            loop = asyncio.get_running_loop()

            async def close_all():
                await asyncio.gather(*(ws.close(1012) for ws in list(daemon.clients)))
            daemon.drop = lambda: asyncio.run_coroutine_threadsafe(close_all(), loop).result(timeout=8)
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
        bound = {**config, "ws_url": ready.result(timeout=8), "_plan_fixture": daemon}
        # React Native measures text once at launch, so the size is set before the app starts.
        udid = config.get("PENTACLE_GATE_BOUND_SIMULATOR_UDID") or config.get("PENTACLE_SIMULATOR_UDID")
        with large_text({**config, "SIMULATOR_UDID": udid}):
            yield bound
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
        return (all(row.get(k) is True for k in ("draft", "jump", "returned", "large_text", "status", "identity", "reconnect"))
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


def bottom(rect):
    return rect["y"] + rect["height"]


def area(elements, name):
    """The part of the screen a scroll area shows, from the controls and spacing around it."""
    roots = [e["frame"] for e in elements if e.get("role") == "AXApplication"]
    if len(roots) != 1:
        raise RuntimeError("unknown application bounds")
    root = roots[0]
    left, right = root["x"], root["x"] + root["width"]
    if name == "card":
        top, end = bottom(frame(elements, "questions-close")) + 13, frame(elements, "questions-skip")["y"] - 12
    elif name == "reader":
        top = bottom(frame(elements, "questions-plan-back")) + 11
        tabs = [e["frame"]["y"] for e in elements if e.get("AXUniqueId") == "assistant-tab-button"]
        end = min([bottom(root)] + [y - 10 for y in tabs])
    elif name == "table":
        cells = [e["frame"] for e in elements if e.get("type") == "StaticText" and e.get("AXLabel") in TABLE]
        if len(cells) != len(TABLE):
            raise RuntimeError("missing or ambiguous table header")
        top, end = cells[0]["y"], bottom(cells[0])
        left, right = left + 14, right - 14
    else:
        raise ValueError(name)
    if end - top < 24:
        raise RuntimeError(f"{name} has no room")
    return dict(x=left, y=top, width=right - left, height=end - top)


def swipe(ui, name, start, end):
    ui.check_foreground()
    elements = ui.elements()
    box = area(elements, name)
    # The keyboard may lie over the lower part.
    floor = min([bottom(box)] + [e["frame"]["y"] for e in elements
                if e.get("type") == "Keyboard" and e.get("frame", {}).get("height", 0) > 0])
    height = floor - box["y"]
    if height < 24:
        raise RuntimeError("gesture target obstructed")
    points = [str(int(value)) for x, y in (start, end)
              for value in (box["x"] + box["width"] * x, box["y"] + height * y)]
    ui._command("swipe", *points, "--duration", ".65")
    settled(ui)
    ui.check_foreground()


def settled(ui):
    """Wait until nothing on the screen moves any more."""
    previous = None
    for _ in range(12):
        frames = [e.get("frame") for e in ui.elements()]
        if frames == previous:
            return
        previous = frames
        time.sleep(.2)
    raise RuntimeError("the screen keeps moving")


def within(ui, name, container):
    """The one element of this identifier, or (type, words), that lies wholly in the container."""
    elements = ui.elements()
    bounds = area(elements, container)

    def matches(e):
        if isinstance(name, tuple):
            return (e.get("type"), e.get("AXLabel")) == name
        return name in (e.get("AXIdentifier"), e.get("AXUniqueId"))

    def inside(rect):
        return all(rect[at] >= bounds[at] - 1 and rect[at] + rect[size] <= bounds[at] + bounds[size] + 1
                   for at, size in (("x", "width"), ("y", "height")))
    hits = [e for e in elements if matches(e) and e.get("frame") and e["frame"]["height"] > 0 and inside(e["frame"])]
    return hits[0] if len(hits) == 1 else None


def reveal(ui, name, *, earlier=False):
    for attempt in range(12):
        item = within(ui, name, "card")
        if item:
            return item
        if attempt < 11:
            a, b = (.27, .73) if earlier else (.73, .27)
            swipe(ui, "card", (.56, a), (.56, b))
    raise RuntimeError(f"cannot reveal {name} in card")


def text(item):
    return " ".join(str(item.get(k) or "") for k in ("AXLabel", "AXValue", "value", "label"))


def snapshot(cap, place, label):
    if cap:
        cap.screenshot(f"{place}-{label}")


def headings(ui):
    elements = ui.elements()
    bounds = area(elements, "reader")
    visible = {}
    for index in range(14):
        words = f"Section {index}" if index else "Trail map"
        items = [e["frame"] for e in elements if (e.get("type"), e.get("AXLabel")) == ("Heading", words)]
        if len(items) == 1 and bounds["y"] <= items[0]["y"] and bottom(items[0]) <= bottom(bounds):
            visible[index] = items[0]["y"]
    return visible


def exercise_reader(ui, cap, place):
    title = within(ui, ("Heading", "Trail map"), "reader")
    if not title:
        raise RuntimeError("wrong plan title")
    # The title's line grows with the text size only when the app really drew large text.
    large = title["frame"]["height"] >= TITLE_LINE * 1.3
    if not within(ui, ("StaticText", TABLE[0]), "table") or within(ui, ("StaticText", TABLE[-1]), "table"):
        raise RuntimeError("missing wide table overflow")
    snapshot(cap, place, "top")
    movement = 0
    for _ in range(8):
        # A shared header cell must physically move between frames.
        def columns():
            return {e["AXLabel"]: e["frame"]["x"] for e in ui.elements()
                    if e.get("type") == "StaticText" and e.get("AXLabel") in TABLE}
        a = columns()
        swipe(ui, "table", (.84, .5), (.20, .5))
        b = columns()
        movement = max([movement] + [a[key] - b[key] for key in a.keys() & b.keys()])
        if within(ui, ("StaticText", TABLE[-1]), "table"):
            break
    else:
        raise RuntimeError("last column not readable")
    snapshot(cap, place, "right")
    vertical = 0
    for _ in range(3):
        before = headings(ui)
        # From the lowest part of the plan: nothing of the page may lie over it.
        swipe(ui, "reader", (.58, .95), (.58, .62))
        after = headings(ui)
        for key in before.keys() & after.keys():
            vertical = max(vertical, before[key] - after[key])
        if vertical >= 32 and after:
            break
    if not after or vertical < 32 or movement < 32:
        raise RuntimeError("reader or table did not move")
    snapshot(cap, place, "reading")
    return vertical, movement, after, large


def check_return(ui, daemon, action, *, opening=False):
    # Only a new read by the reader itself counts. The thread reads the same question for its own list.
    seen = set(daemon.status_reads)

    def proved():
        return any(read.startswith("plan-") and read not in seen for read in daemon.status_reads)

    ui.tap("questions-plan-" + action)
    if opening:
        ui.wait("questions-plan-back")
    elif not ui.wait_absent("questions-plan-back"):
        raise RuntimeError("reader remained open")
    deadline = time.monotonic() + 10
    while not proved() and time.monotonic() < deadline:
        time.sleep(.1)
    if not proved() or daemon.writes:
        raise RuntimeError("missing status check or unexpected write")


def check_reconnect(ui, daemon):
    """An open plan is at its place again once a dropped connection is back. Home never takes it away."""
    before, hellos, seen = headings(ui), daemon.hellos, set(daemon.status_reads)
    daemon.drop()
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        if daemon.hellos > hellos and any(read.startswith("plan-") and read not in seen for read in daemon.status_reads):
            if before and ui.visible(ui.elements(), "questions-plan-back") and headings(ui) == before:
                settled(ui)
                return headings(ui) == before
        time.sleep(.1)
    raise RuntimeError("the plan did not come back after a reconnect")


def choice_position(ui):
    elements = ui.elements()
    choice, card = frame(elements, "questions-option-1"), area(elements, "card")
    return choice["y"] - card["y"], choice["height"], card["height"]


def hide_choices(ui):
    """Leave Read full plan in view with every choice below the card's edge."""
    for _ in range(8):
        offset, _height, viewport = choice_position(ui)
        if offset >= viewport and within(ui, "questions-plan-open", "card"):
            return offset
        # Aim for the gap between the plan and the first choice. A drag moves the card ten points less than the finger.
        move = viewport + 5 - offset
        move = max(-.7 * viewport, min(.7 * viewport, move + (10 if move > 0 else -10))) / viewport
        swipe(ui, "card", (.56, .5 - move / 2), (.56, .5 + move / 2))
    raise RuntimeError("choices remain in view beside the plan")


def open_pending(config, ui):
    command = scenario_simctl_command("openurl", config["SIMULATOR_UDID"], PENDING_LINK, config=config)
    subprocess.run(command, capture_output=True, text=True, check=True, timeout=20)
    # The system may ask before it follows a link of its own scheme. Its question is not part of the app.
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        elements = ui.elements()
        if ui.visible(elements, "questions-skip") and not ui.visible(elements, "threads-tab-button"):
            return ui.check_foreground()
        ask = [e["frame"] for e in elements if (e.get("type"), e.get("AXLabel")) == ("Button", "Open")]
        if len(ask) == 1:
            ui._command("tap", *(str(int(ask[0][at] + ask[0][size] / 2)) for at, size in (("x", "width"), ("y", "height"))))
        time.sleep(.3)
    raise RuntimeError("All pending did not open")


def inspect_place(config, ui, cap, place):
    daemon = config["_plan_fixture"]
    if place == "home":
        ui.wait(label="Questions, 1 pending")
        if not ui.present("questions-skip", timeout=5):
            ui.tap(label="Questions, 1 pending")
    elif place == "thread":
        ui.tap("threads-tab-button")
        ui.tap("thread-list-row-" + nav.NATIVE_ID)
        ui.wait("thread-detail-back")
    else:
        ui.tap("thread-detail-back")
        open_pending(config, ui)

    ui.wait("questions-skip")
    title = ("StaticText", daemon.status["envelope"]["title"])
    reveal(ui, title, earlier=True)
    if "Read full plan" not in text(reveal(ui, "questions-plan-open")):
        raise RuntimeError("expected full plan control missing")
    note = "Map " + place  # iOS starts a line with a capital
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
    vertical, horizontal, reading, large = exercise_reader(ui, cap, place)
    check_return(ui, daemon, "back")
    # Observe the returned card without a corrective scroll.
    restored = within(ui, "questions-plan-open", "card")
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
    # In a thread the card is made anew after this, so Back was measured before.
    stood = check_reconnect(ui, daemon)
    snapshot(cap, place, "reconnected")
    check_return(ui, daemon, "answer")
    jumped = within(ui, "questions-option-1", "card")
    after, height, viewport = choice_position(ui)
    snapshot(cap, place, "answer")
    draft = note in text(reveal(ui, "questions-own"))
    return dict(scroll=vertical, table=horizontal, back_delta=delta, draft=draft,
                jump=bool(jumped and "Approve" in text(jumped)), returned=same,
                large_text=large and size(config) == TARGET, reconnect=stood, status=sum(read.startswith("plan-") for read in daemon.status_reads) >= reads + 4,
                before_choice_y=before, after_choice_y=after, choice_height=height, viewport_height=viewport,
                identity=daemon.writes == 0 and bool(reveal(ui, title, earlier=True)),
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
        for stage in PLACES:
            proof[stage] = inspect_place(config, ui, cap, stage)
        stage = "coverage"
        if not complete(proof) or daemon.writes:
            raise RuntimeError("incomplete reader coverage")
        return Verdict(NAME, "PASS", extras={"placements": proof, "writes": daemon.writes}).finish()
    except Exception as exc:
        # Only our own fixed words are repeated. Other errors can carry a command line.
        why = str(exc) if type(exc) is RuntimeError else type(exc).__name__
        return Verdict(NAME, "FAIL", error=f"{stage}: {why}",
                       extras={"placements": proof, "writes": daemon.writes, "reads": daemon.reads}).finish()
