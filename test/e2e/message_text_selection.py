#!/usr/bin/env python3
"""Focused offline UIKit selection journey; borrows an admitted booted allocation.

This never allocates, boots, resets or reaps a simulator/companion. The storage
owner supplies its existing direct-input context and releases it after this exits.
"""
import argparse
import difflib
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import socket
import http.server
import threading
import plistlib
import stat
import subprocess
import sys
import time
import unicodedata

ROOT = Path(__file__).resolve().parents[2]

# Synthetic fixture texts from src/harness/screenshotFixtures.ts (session:text_selection).
CROSS_PARAGRAPH = "Garnet paragraph opens with cobalt words before the list."
CROSS_BULLETS = ("First bullet keeps plain words", "Second bullet holds topaz detail")
# Blocks join with a newline; list items keep their shown marker and a tab.
CROSS_EXPECTED = "cobalt words before the list.\n\u25e6\tFirst bullet keeps plain words\n\u25e6\tSecond bullet holds topaz"
STREAM_PARAGRAPH = "Quartz streaming paragraph keeps jasper selected."
STREAM_APPENDED = "Appended bullet arrives later"
# Cross-message rows (src/harness/screenshotFixtures.ts, CROSS_MESSAGE_*). A copy joins
# blocks of one message with a newline, table cells of one table row with a tab, and the
# first block of a later message with a blank line; timestamps are never copied.
XM_USER = "Ruby question ends with orchid words"
XM_ASSIST = "Sapphire answer begins with lilac words."
XM_MIDDLE_FIRST = "Middle opens with plain words."
XM_TAIL = "Tail reply has saffron words at its head."
XM_MIDDLE_COPY = "Middle opens with plain words.\n\u25e6\tMiddle bullet one\n\u25e6\tMiddle bullet two\nmiddle code line\nCol A\tCol B\ncell a1\tcell b1"
XM_J1 = "orchid words\n\nSapphire answer begins with lilac"
XM_J2 = "lilac words.\n\n" + XM_MIDDLE_COPY + "\n\nTail reply has saffron"
XM_FILLER = "Filler row {} keeps the transcript long enough to scroll past one screen."
XM_EXTENDED = "chat:message_selection_extended"
XM_COPIED = "chat:message_selection_copied"
# A dragged handle sits this far above the finger, as UIKit's own handle drag does.
XM_HANDLE_LIFT = 36
TIMESTAMP_LABEL = re.compile(r"^\d{1,2}:\d{2}\s?[AP]M$")
LOOK_ANCHORS = ("Harbor", "Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot")
LOOK_THEMES = ("cosmic", "dark", "light")
# Some simulators expose plain native text only as per-line StaticText without the
# view identifier; user bubbles then sit right of this x and assistant text left of it.
USER_SIDE_MIN_X = 60

SWIFT_VISION = r"""
import Foundation
import Vision
import CoreGraphics
import ImageIO
let url = URL(fileURLWithPath: CommandLine.arguments[1])
let source = CGImageSourceCreateWithURL(url as CFURL, nil)!
let image = CGImageSourceCreateImageAtIndex(source, 0, nil)!
let width = image.width, height = image.height
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false
try VNImageRequestHandler(cgImage: image).perform([request])
var words: [[String: Any]] = []
for observation in request.results ?? [] {
  guard let candidate = observation.topCandidates(1).first else { continue }
  let text = candidate.string
  let matches = try NSRegularExpression(pattern: "\\S+").matches(in: text, range: NSRange(text.startIndex..., in: text))
  for match in matches {
    guard let range = Range(match.range, in: text), let box = try candidate.boundingBox(for: range)?.boundingBox else { continue }
    words.append(["text": String(text[range]), "box": [box.minX * Double(width), (1 - box.maxY) * Double(height), box.width * Double(width), box.height * Double(height)]])
  }
}
var rgba = [UInt8](repeating: 0, count: width * height * 4)
let context = CGContext(data: &rgba, width: width, height: height, bitsPerComponent: 8,
  bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
context.draw(image, in: CGRect(x: 0, y: 0, width: CGFloat(width), height: CGFloat(height)))
// The native UIKit default-blue handle bars/circles are distinct from green message chrome.
var mask = [Bool](repeating: false, count: width * height)
for i in 0..<(width * height) {
  let r = Int(rgba[i*4]), g = Int(rgba[i*4+1]), b = Int(rgba[i*4+2])
  mask[i] = b > 120 && b * 10 > r * 15 && b * 10 > g * 11
}
var components: [[Int]] = []
for seed in mask.indices where mask[seed] {
  var queue = [seed], index = 0
  mask[seed] = false
  var minX = width, minY = height, maxX = 0, maxY = 0
  while index < queue.count {
    let value = queue[index]; index += 1
    let x = value % width, y = value / width
    minX = min(minX, x); maxX = max(maxX, x); minY = min(minY, y); maxY = max(maxY, y)
    for (nx, ny) in [(x-1,y),(x+1,y),(x,y-1),(x,y+1)] where nx >= 0 && ny >= 0 && nx < width && ny < height {
      let next = ny * width + nx
      if mask[next] { mask[next] = false; queue.append(next) }
    }
  }
  if queue.count >= 5 { components.append([minX, minY, maxX-minX+1, maxY-minY+1]) }
}
let result: [String: Any] = ["width": width, "height": height, "words": words, "blue_components": components]
print(String(data: try JSONSerialization.data(withJSONObject: result), encoding: .utf8)!)
"""


class JourneyError(Exception):
    def __init__(self, category, predicate):
        self.category, self.predicate = category, predicate
        super().__init__(predicate)


def require(condition, category, predicate):
    if not condition:
        raise JourneyError(category, predicate)


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


class Journey:
    def __init__(self, args):
        self.args = args
        self.output = Path(args.output).resolve()
        self.output.mkdir(parents=True, exist_ok=False)
        self.commands, self.checks, self.children = [], [], []
        self.known_failures = []
        self.context = None
        self.env = dict(os.environ)
        self.owned_pid = None
        self.content_size_preimage = None
        self.cleanup = {"expected": 0, "closed": 0, "errors": [], "borrowed_companion_stopped": False}

    def command(self, args, *, input=None, timeout=25, category="HARNESS_ERROR"):
        started = time.time()
        def decoded(value):
            return value.decode("utf-8", errors="replace") if isinstance(value, bytes) else str(value or "")
        receipt = {"argv": args, "start": started, "timeout_s": timeout}
        try:
            result = subprocess.run(args, input=input, text=True, capture_output=True, env=self.env, timeout=timeout)
            receipt.update(exit=result.returncode, signal=-result.returncode if result.returncode < 0 else None,
                           stdout=result.stdout, stderr=result.stderr)
        except (subprocess.TimeoutExpired, OSError) as error:
            receipt.update(exit=None, signal=None, error=type(error).__name__, errno=getattr(error, "errno", None),
                           stdout=decoded(getattr(error, "stdout", "")), stderr=decoded(getattr(error, "stderr", "")))
            raise JourneyError("HARNESS_ERROR", f"command:{args[0]}:{type(error).__name__}") from error
        finally:
            receipt["finished_at"] = time.time()
            receipt["duration_s"] = receipt["finished_at"] - started
            for stream in ("stdout", "stderr"):
                value = receipt.get(stream, "")
                receipt[stream + "_truncated"] = len(value) > 65536
                receipt[stream] = value[:65536]
            self.commands.append(receipt)
        require(result.returncode == 0, category, f"command:{args[0]}:{result.returncode}:{result.stderr[:300]}")
        return result.stdout

    def sim(self, *args, **kwargs):
        return self.command(["xcrun", "simctl", "--set", self.args.device_set, *args], **kwargs)

    def idb(self, *args):
        # Every client receives the exact borrowed socket; there is no discovery path.
        require(self.context is not None and self.env.get("IDB_COMPANION") == self.context["socket"], "HARNESS_ERROR", "companion_binding_lost")
        return self.command(["idb", *args, "--udid", self.args.udid])

    def ax(self, name):
        raw = self.idb("ui", "describe-all", "--json")
        (self.output / f"{name}.ax.json").write_text(raw)
        tree = json.loads(raw)
        def flatten(value):
            if isinstance(value, list):
                return [row for child in value for row in flatten(child)]
            if isinstance(value, dict):
                return [value] + flatten(value.get("children", []))
            return []
        rows = flatten(tree)
        require(len(rows) > 2 and any(self.label(row) for row in rows), "HARNESS_ERROR", "degenerate_AX_tree")
        return rows

    @staticmethod
    def label(row):
        return " ".join(str(row.get(key) or "") for key in ("AXLabel", "AXValue", "label", "value", "AXUniqueId", "identifier"))

    @staticmethod
    def frame(row):
        value = row.get("frame") or {}
        return tuple(float(value.get(key, 0)) for key in ("x", "y", "width", "height"))

    def preflight(self):
        # Fail BEFORE invoking even simctl/idb when the companion is omitted.
        companion = self.env.get("IDB_COMPANION", "")
        require(bool(companion) and Path(companion).is_absolute(), "HARNESS_ERROR", "IDB_COMPANION_required_before_native_commands")
        path = self.env.get("PENTACLE_REPORT_VIEWER_INPUT_CONTEXT", "")
        require(bool(path) and Path(path).is_absolute(), "HARNESS_ERROR", "allocation_direct_input_context_required")
        info = Path(path).lstat()
        require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and not info.st_mode & 0o022, "HARNESS_ERROR", "unsafe_input_context")
        context = json.loads(Path(path).read_text())
        require(context.get("schema") == 1 and context.get("adapter") == "private-idb", "HARNESS_ERROR", "direct_input_context_schema")
        require(str(Path(self.args.device_set).resolve()) == self.args.device_set == context.get("device_set_root")
                and self.args.udid == context.get("udid") and companion == context.get("socket"), "HARNESS_ERROR", "allocation_identity_mismatch")
        require(stat.S_ISSOCK(Path(companion).stat().st_mode), "HARNESS_ERROR", "companion_socket_not_live")
        pid, owner = context.get("companion_pid"), context.get("owner_pid")
        require(isinstance(pid, int) and pid > 1 and isinstance(owner, int) and owner > 1
                and self.env.get("SIM_QUEUE_OWNER_VERIFIED_PID") == str(owner), "HARNESS_ERROR", "allocation_owner_identity_required")
        os.kill(owner, 0)
        argv = self.command(["ps", "-p", str(pid), "-o", "command="]).strip()
        for key, value in (("--udid", self.args.udid), ("--device-set-path", self.args.device_set), ("--grpc-domain-sock", companion)):
            require(re.search(r"(?:^|\s)" + re.escape(key) + r"\s+" + re.escape(value) + r"(?:\s|$)", argv), "HARNESS_ERROR", f"companion_argv_mismatch:{key}")
        parent = self.command(["ps", "-p", str(pid), "-o", "ppid="]).strip()
        require(parent == str(owner), "HARNESS_ERROR", "companion_not_owned_by_allocation_process")
        birth = self.command(["node", "-e", "process.stdout.write(String(require('./scripts/gate-app-ready.cjs').processBirth(Number(process.argv[1]))))", str(pid)]).strip()
        require(birth == context.get("companion_birth"), "HARNESS_ERROR", "companion_birth_mismatch")
        self.context = context
        self.env["IDB_COMPANION"] = companion
        devices = json.loads(self.sim("list", "devices", "--json"))["devices"]
        selected = [d for group in devices.values() for d in group if d.get("udid") == self.args.udid]
        require(len(selected) == 1 and selected[0].get("state") == "Booted", "HARNESS_ERROR", "allocated_device_not_booted")
        described = json.loads(self.idb("describe", "--json"))
        require(described.get("udid") == self.args.udid and described.get("state") == "Booted"
                and described.get("target_type") == "simulator", "HARNESS_ERROR", "idb_target_identity_mismatch")
        self.ax("preflight")
        self.checks.append({"preflight": "PASS", "context_sha256": digest(path), "companion_pid": pid, "device_set": self.args.device_set, "udid": self.args.udid})

    def screenshot(self, name):
        target = self.output / f"{name}.png"
        self.sim("io", self.args.udid, "screenshot", str(target))
        require(target.stat().st_size > 100, "HARNESS_ERROR", "empty_screenshot")
        return target

    def tap(self, x, y, duration=None):
        args = ["ui", "tap"]
        if duration is not None:
            args += ["--duration", str(duration)]
        # idb takes whole points.
        self.idb(*args, str(round(x)), str(round(y)))

    def swipe(self, x1, y1, x2, y2):
        self.idb("ui", "swipe", "--duration", "1", *[str(round(n)) for n in (x1, y1, x2, y2)])

    def find(self, rows, text):
        text = unicodedata.normalize("NFC", text)
        return [row for row in rows if text in unicodedata.normalize("NFC", self.label(row)) and self.frame(row)[2] > 0]

    def text_frame(self, rows, text, role=None):
        # The union of the per-line frames of a text, or its one surface frame.
        boxes = []
        for line in text.split("\n"):
            matches = self.locate(rows, line, role)
            require(bool(matches), "PRODUCT_FAIL", f"fixture_line_not_visible:{role}:{line}")
            # A whole line beats a longer one that contains it; later lines sit just below the last.
            exact = [row for row in matches if unicodedata.normalize("NFC", self.label(row)) == unicodedata.normalize("NFC", line)]
            matches = exact or matches
            if boxes:
                below = [row for row in matches if self.frame(row)[1] >= boxes[-1][1]]
                matches = sorted(below or matches, key=lambda row: self.frame(row)[1])
            boxes.append(self.frame(matches[0]))
        x, y = min(box[0] for box in boxes), min(box[1] for box in boxes)
        return x, y, max(box[0]+box[2] for box in boxes) - x, max(box[1]+box[3] for box in boxes) - y

    def copy_menu(self, name):
        rows = self.ax(name + "-menu")
        matches = [row for row in rows if (row.get("AXLabel") or row.get("label")) == "Copy"]
        require(bool(matches), "PRODUCT_FAIL", "native_Copy_menu_missing")
        x, y, w, h = self.frame(matches[0])
        self.tap(x + w / 2, y + h / 2)
        return self.sim("pbpaste", self.args.udid)

    def start_child(self, argv, name):
        handle = (self.output / f"{name}.log").open("w")
        process = subprocess.Popen(argv, stdout=handle, stderr=handle, env=self.env, start_new_session=True)
        self.children.append((process, handle, name))
        self.cleanup["expected"] += 1
        return process

    def vision(self, screenshot, rows):
        raw = self.command(["swift", "-", str(screenshot)], input=SWIFT_VISION, timeout=90)
        value = json.loads(raw)
        screens = [self.frame(row) for row in rows if self.frame(row)[0:2] == (0, 0)]
        require(bool(screens), "HARNESS_ERROR", "AX_screen_frame_required_for_scale")
        screen = max(screens, key=lambda box: box[2] * box[3])
        sx, sy = value["width"] / screen[2], value["height"] / screen[3]
        require(sx > 0 and abs(sx - sy) < 0.03, "HARNESS_ERROR", "screenshot_AX_scale_mismatch")
        for word in value["words"]:
            word["box"] = [coordinate / sx for coordinate in word["box"]]
        value["blue_components"] = [[coordinate / sx for coordinate in box] for box in value["blue_components"]]
        value["screen_points"] = screen[2:4]
        (screenshot.with_suffix(".vision.json")).write_text(json.dumps(value, indent=2))
        return value

    def capture(self, name):
        rows = self.ax(name)
        shot = self.screenshot(name)
        return rows, self.vision(shot, rows)

    def locate(self, rows, text, role=None):
        matches = self.find(rows, text)
        if role is not None:
            identified = [row for row in matches if str(row.get("AXUniqueId") or row.get("identifier") or "").startswith("message-text-")]
            if identified:
                matches = [row for row in identified if ("user-body" in str(row.get("AXUniqueId") or row.get("identifier"))) == (role == "USER")]
            else:
                # Per-line text without identifiers: the transcript side tells the roles apart,
                # and the selection event later names the native view.
                matches = [row for row in matches if (self.frame(row)[0] >= USER_SIDE_MIN_X) == (role == "USER")]
        return [row for row in matches if self.frame(row)[1] > 60 and self.frame(row)[3] > 0]

    def seek(self, text, role=None):
        # One bounded pass in each direction; no reset/boot or hidden state injection.
        # The selection fixture is about five screens long.
        for direction in (1, -1):
            for attempt in range(14):
                rows = self.ax(f"seek-{len(self.commands)}")
                matches = self.locate(rows, text, role)
                if matches:
                    return self.settle(text, role, rows, matches[0])
                # The chat opens with its newest rows; older fixture rows are one local tap away.
                earlier = [row for row in rows if re.search(r"Load \d+ earlier messages", self.label(row)) and self.frame(row)[3] > 0]
                if direction == 1 and earlier:
                    x, y, w, h = self.frame(earlier[0])
                    self.tap(x + w/2, y + h/2)
                    time.sleep(1)
                    continue
                frames = [self.frame(row) for row in rows if self.frame(row)[0:2] == (0, 0)]
                require(bool(frames), "HARNESS_ERROR", "no_screen_for_scroll")
                _, _, width, height = max(frames, key=lambda f: f[2] * f[3])
                self.swipe(width / 2, height * (0.3 if direction == 1 else 0.7), width / 2, height * (0.7 if direction == 1 else 0.3))
        raise JourneyError("PRODUCT_FAIL", f"fixture_surface_not_visible:{role}:{text}")

    def settle(self, text, role, rows, row):
        # Move a found row into the upper middle of the transcript, clear of the composer
        # and the new-messages pill, which cover rows that the AX tree still lists.
        for attempt in range(3):
            screens = [self.frame(item) for item in rows if self.frame(item)[0:2] == (0, 0)]
            require(bool(screens), "HARNESS_ERROR", "no_screen_for_scroll")
            _, _, width, height = max(screens, key=lambda f: f[2] * f[3])
            y = self.frame(row)[1]
            if height * 0.2 <= y <= height * 0.45:
                return row
            shift = max(-height * 0.3, min(height * 0.3, y - height * 0.3))
            self.swipe(width / 2, height * 0.5, width / 2, height * 0.5 - shift)
            time.sleep(0.5)
            rows = self.ax(f"settle-{len(self.commands)}")
            matches = self.locate(rows, text, role)
            require(bool(matches), "HARNESS_ERROR", f"settle_lost_surface:{text}")
            row = matches[0]
        return row

    def word_box(self, vision, word, frame):
        x, y, w, h = frame
        # OCR boxes start up to a few points outside the text frame.
        inside = [item for item in vision["words"] if x - 4 <= item["box"][0] <= x + w + 4 and y - 4 <= item["box"][1] <= y + h + 4]
        matches = [item["box"] for item in inside if item["text"].strip(".,:;") == word]
        if not matches:
            # OCR misreads a letter now and then ("cabalt"); take the one close reading.
            close = [item["box"] for item in inside
                     if difflib.SequenceMatcher(None, item["text"].strip(".,:;").lower(), word.lower()).ratio() >= 0.8]
            matches = close
        require(len(matches) == 1, "HARNESS_ERROR", f"OCR_word_not_unique_in_surface:{word}")
        return matches[0]

    def range_events(self, message="chat:message_selection_changed"):
        path = self.output / "native-log.log"
        events = []
        if not path.exists():
            return events
        for line in path.read_text(errors="replace").splitlines():
            try:
                record = json.loads(line)
            except ValueError:
                continue
            line_text = record.get("eventMessage", "")
            if "[TELEMETRY] " not in line_text or str(record.get("processID")) != str(self.owned_pid):
                continue
            try:
                payload = json.loads(line_text.split("[TELEMETRY] ", 1)[1])
            except ValueError:
                continue
            require(payload.get("message") != "chat:ws_open", "HARNESS_ERROR", "offline_fixture_opened_connection")
            if payload.get("message") == "chat:message_selection_font_error":
                raise JourneyError("PRODUCT_FAIL", "native_font_alias_unresolved")
            if payload.get("message") == message:
                events.append(payload["data"])
        return events

    @staticmethod
    def event_identity(event):
        return f"{event.get('row_id')}:{event.get('block_id')}"

    def require_range(self, start, end, identity, after_index):
        # The native log file is written in buffered chunks, so an event can land seconds late.
        for _ in range(100):
            events = self.range_events()
            matching = [event for event in events[after_index:] if event.get("start") == start and event.get("end") == end
                        and event.get("length") == end-start and (not identity or f"{event.get('row_id')}:{event.get('block_id')}" == identity)]
            if matching:
                return matching[-1]
            time.sleep(0.1)
        raise JourneyError("PRODUCT_FAIL", f"native_UTF16_range_missing:{start}:{end}")

    @staticmethod
    def drag_target(word):
        # Inside the word's last letter, whose nearest boundary is the word's end, and well
        # below its text: a dragged handle tracks 30-40 points above the touch on this
        # simulator, so a drop on the word's own line lands a line or more higher. Every drag
        # target word sits on its text's last line, and any point below the text maps to it.
        x, y, w, h = word
        return x + w - 2, y + h + 60

    def drag_handle(self, hx, hy, word, text, identity, end):
        # Drop the trailing handle on the word's end. A drop lands within about a character
        # (OCR boxes and the handle's own offset), so the logged range decides up to four
        # half-character nudges of the handle along the last line toward the end. The exact
        # range and clipboard checks that follow are unchanged.
        mark = len(self.range_events())
        self.swipe(hx, hy, *self.drag_target(word))
        if self.args.baseline:
            return
        x, y, w, h = word
        char = w / len(text)
        for attempt in range(4):
            current = None
            for _ in range(100):
                matching = [event for event in self.range_events()[mark:] if self.event_identity(event) == identity]
                if matching:
                    current = matching[-1]
                    break
                time.sleep(0.1)
            if current is None or current.get("end") == end:
                return
            _, vision = self.capture(f"nudge-{attempt}")
            stems = [box for box in vision["blue_components"] if box[3] >= 10 and abs(box[0]+box[2]/2 - (x+w)) < 3*char and y-25 <= box[1] <= y+h+25]
            if not stems:
                return
            stem = min(stems, key=lambda box: abs(box[0]+box[2]/2 - (x+w)))
            cx = stem[0] + stem[2]/2
            mark = len(self.range_events())
            self.swipe(cx, y+h/2, cx + (end - current["end"]) * char / 2, y+h+60)

    def two_handles(self, vision, silver, amber=None):
        x, y, w, h = silver
        right = (amber[0] + amber[2]) if amber else x+w
        bottom = (amber[1] + amber[3]) if amber else y+h
        nearby = [box for box in vision["blue_components"] if box[2] >= 1 and box[3] >= 3
                  and x-20 <= box[0] <= right+20 and y-25 <= box[1] <= bottom+25]
        left = [box for box in nearby if abs(box[0] - x) < 15]
        trailing = [box for box in nearby if abs(box[0] - right) < 15]
        # When the selection ends on a lower line near the column it starts in, the two
        # handles join into one shape from above the first word to below the last.
        joined = bool(amber) and amber[1] > y + h/2 and any(box in left and box in trailing and box[1] <= y-5 and box[1]+box[3] >= bottom+5 for box in nearby)
        require(bool(left) and bool(trailing) and (left[0] != trailing[-1] or joined), "PRODUCT_FAIL", "two_native_selection_handles_not_visible")
        # Drag from the trailing stem level with the word: on this simulator a touch on the
        # knob, which hangs below the text view, does not reach the selection handle.
        handle = trailing[-1]
        return handle[0] + handle[2]/2, y + h/2

    @staticmethod
    def identity_of(row):
        return str(row.get("AXUniqueId") or row.get("identifier") or "")

    def cross_block_case(self):
        # Long press in the paragraph, drag the trailing handle to the second bullet, Copy.
        # Each end word is located in its own line frame; the native selection event
        # names the view that holds the selection (the paragraph's view on unchanged
        # product, the prose group's view after the change).
        self.seek("holds topaz", "ASSIST")
        self.seek("cobalt words", "ASSIST")
        rows, before = self.capture("cross-block-before")
        cobalt = self.word_box(before, "cobalt", self.text_frame(rows, "cobalt words", "ASSIST"))
        topaz = self.word_box(before, "topaz", self.text_frame(rows, "holds topaz", "ASSIST"))
        start = CROSS_PARAGRAPH.index("cobalt")
        range_start = len(self.range_events())
        self.sim("pbcopy", self.args.udid, input="F2_SENTINEL")
        self.tap(cobalt[0]+cobalt[2]/2, cobalt[1]+cobalt[3]/2, duration=1)
        time.sleep(0.3)
        _, selected = self.capture("cross-block-word")
        identity = self.event_identity(self.require_range(start, start+6, "", range_start))
        hx, hy = self.two_handles(selected, cobalt)
        range_start = len(self.range_events())
        self.drag_handle(hx, hy, topaz, "topaz", identity, start+len(CROSS_EXPECTED))
        time.sleep(0.3)
        rows, after = self.capture("cross-block-expanded")
        ranges = [event for event in self.range_events()[range_start:] if f"{event.get('row_id')}:{event.get('block_id')}" == identity]
        if self.args.baseline:
            try:
                actual = self.copy_menu("cross-block-expanded")
            except JourneyError as error:
                if error.category != "PRODUCT_FAIL":
                    raise
                actual = self.sim("pbpaste", self.args.udid)
            leaked = [word for word in ("bullet", "First", "Second", "topaz", "\t") if word in actual]
            require(not leaked, "HARNESS_ERROR", "baseline_cross_block_selection_already_works_replan_required")
            self.checks.append({"cross_block": "RED", "selection_view": identity, "expected_after_fix": CROSS_EXPECTED,
                                "actual": actual, "bullet_text_in_clipboard": False, "last_range": ranges[-1] if ranges else None,
                                "verdict": "PRODUCT_FAIL"})
            return
        # One view's range from the paragraph into the second bullet: one native view holds both.
        self.require_range(start, start+len(CROSS_EXPECTED), identity, range_start)
        require(start+len(CROSS_EXPECTED) > len(CROSS_PARAGRAPH), "PRODUCT_FAIL", "range_not_past_first_paragraph")
        self.two_handles(after, cobalt, topaz)
        actual = self.copy_menu("cross-block-expanded")
        require(actual == CROSS_EXPECTED, "PRODUCT_FAIL", f"cross_block_clipboard:{actual!r}")
        self.checks.append({"cross_block": "PASS", "selection_view": identity, "start": start, "end": start+len(CROSS_EXPECTED),
                            "actual": actual, "verdict": "PASS"})

    def streaming_case(self):
        # The screenshot harness appends to this row once a selection is made in it.
        self.seek("keeps jasper", "ASSIST")
        # The kept cross-block selection's edit menu reopens after a scroll and covers this
        # row; its Copy closes the menu without a scroll (the clipboard is reset below).
        menu = [row for row in self.ax("streaming-menu") if (row.get("AXLabel") or row.get("label")) == "Copy"]
        if menu:
            x, y, w, h = self.frame(menu[0])
            self.tap(x + w/2, y + h/2)
            time.sleep(0.5)
        rows, before = self.capture("streaming-before")
        jasper = self.word_box(before, "jasper", self.text_frame(rows, "keeps jasper", "ASSIST"))
        start = STREAM_PARAGRAPH.index("jasper")
        appended_before = len(self.range_events("harness:selection_append_applied"))
        range_start = len(self.range_events())
        self.sim("pbcopy", self.args.udid, input="F2_SENTINEL")
        self.tap(jasper[0]+jasper[2]/2, jasper[1]+jasper[3]/2, duration=1)
        # The append can land before a capture finishes, so the logged range is the proof
        # that the word was selected before it.
        identity = self.event_identity(self.require_range(start, start+6, "", range_start))
        for _ in range(150):
            if len(self.range_events("harness:selection_append_applied")) > appended_before:
                break
            time.sleep(0.1)
        require(len(self.range_events("harness:selection_append_applied")) > appended_before, "HARNESS_ERROR", "harness_append_not_applied")
        time.sleep(1)
        rows, after = self.capture("streaming-after-append")
        require(any(STREAM_APPENDED in self.label(row) for row in rows), "HARNESS_ERROR", "appended_text_not_shown")
        jasper = self.word_box(after, "jasper", self.text_frame(rows, "keeps jasper", "ASSIST"))
        try:
            self.two_handles(after, jasper)
            kept = True
        except JourneyError:
            if not self.args.baseline:
                raise
            kept = False
        if self.args.baseline:
            self.checks.append({"streaming": "RECORDED", "selection_handles_after_append": kept})
            return
        # The edit menu may close when the text changes; a tap on the kept selection reopens it.
        if not any((row.get("AXLabel") or row.get("label")) == "Copy" for row in rows):
            self.tap(jasper[0]+jasper[2]/2, jasper[1]+jasper[3]/2)
            time.sleep(0.5)
        actual = self.copy_menu("streaming-after-append")
        require(actual == "jasper", "PRODUCT_FAIL", f"streaming_clipboard:{actual!r}")
        self.checks.append({"streaming": "PASS", "selection_view": identity, "actual": actual, "verdict": "PASS"})

    def set_theme(self, theme):
        self.sim("openurl", self.args.udid, "pentacle://settings")
        chip = None
        for attempt in range(20):
            rows = self.ax(f"theme-{theme}-{len(self.commands)}")
            chip = next((row for row in rows if self.identity_of(row) == f"appearance-{theme}" and self.frame(row)[2] > 0), None)
            if chip:
                break
            time.sleep(0.2)
        require(chip is not None, "HARNESS_ERROR", f"appearance_chip_missing:{theme}")
        x, y, w, h = self.frame(chip)
        self.tap(x+w/2, y+h/2)
        time.sleep(0.5)
        self.sim("openurl", self.args.udid, "pentacle://pentacle/session/hosta%3Aanalysis-sample")
        time.sleep(1.5)

    def look_case(self):
        # Word positions of one anchor per block in each theme, for the before/after comparison.
        looks = {}
        for theme in LOOK_THEMES:
            self.set_theme(theme)
            self.seek("Harbor heading", "ASSIST")
            for attempt in range(4):
                rows, vision = self.capture(f"look-{theme}-{attempt}")
                anchors = {word: [item["box"] for item in vision["words"] if item["text"].strip(".,:;") == word] for word in LOOK_ANCHORS}
                if all(len(boxes) == 1 for boxes in anchors.values()):
                    break
                width, height = vision["screen_points"]
                self.swipe(width/2, height*0.6, width/2, height*0.45)
            require(all(len(boxes) == 1 for boxes in anchors.values()), "HARNESS_ERROR", f"look_anchor_not_unique:{theme}")
            looks[theme] = {"capture": f"look-{theme}-{attempt}.png", **measure_look(vision)}
        self.set_theme("cosmic")
        (self.output / "look.json").write_text(json.dumps(looks, indent=2) + "\n")
        self.checks.append({"look": "CAPTURED", "themes": sorted(looks)})

    def selection_case(self, role, text, start, expanded):
        name = f"{role.lower()}-{start}-{len(text)}"
        surface = self.seek(text.split("\n")[0], role)
        identity = str(surface.get("AXUniqueId") or surface.get("identifier") or "").removeprefix("message-text-")
        rows, before = self.capture(name + "-before")
        frame = self.text_frame(rows, text, role)
        silver = self.word_box(before, "silver", frame)
        amber = self.word_box(before, "amber", frame)
        range_start = len(self.range_events())
        self.sim("pbcopy", self.args.udid, input="F2_SENTINEL")
        self.tap(silver[0]+silver[2]/2, silver[1]+silver[3]/2, duration=1)
        time.sleep(0.3)
        _, selected = self.capture(name + "-word")
        if self.args.baseline:
            try:
                actual = self.copy_menu(name)
            except JourneyError as error:
                if error.category != "PRODUCT_FAIL":
                    raise
                actual = self.sim("pbpaste", self.args.udid)
            require(actual != "silver", "HARNESS_ERROR", "baseline_word_selection_already_works_replan_required")
            self.checks.append({"role": role, "text": text, "expected": "silver", "actual": actual, "verdict": "PRODUCT_FAIL"})
            return
        identity = identity or self.event_identity(self.require_range(start, start+6, identity, range_start))
        require(("user-body" in identity) == (role == "USER"), "HARNESS_ERROR", f"selection_event_role_mismatch:{identity}")
        self.require_range(start, start+6, identity, range_start)
        self.two_handles(selected, silver)
        actual = self.copy_menu(name)
        require(actual == "silver", "PRODUCT_FAIL", f"word_clipboard:{actual!r}")
        # A second real long press then a trailing-handle drag expands the native range.
        self.tap(silver[0]+silver[2]/2, silver[1]+silver[3]/2, duration=1)
        time.sleep(0.3)
        _, repeated = self.capture(name + "-redrag")
        hx, hy = self.two_handles(repeated, silver)
        range_start = len(self.range_events())
        self.drag_handle(hx, hy, amber, "amber", identity, start+len(expanded))
        time.sleep(0.3)
        rows, after = self.capture(name + "-expanded")
        self.require_range(start, start+len(expanded), identity, range_start)
        self.two_handles(after, silver, amber)
        require(not any("Keyboard" in str(row.get("type")) for row in rows), "PRODUCT_FAIL", "message_selection_opened_keyboard")
        actual = self.copy_menu(name + "-expanded")
        require(actual == expanded, "PRODUCT_FAIL", f"expanded_clipboard:{actual!r}")
        self.checks.append({"role": role, "text": text, "word": "silver", "expanded": actual, "start": start, "end": start+len(expanded), "verdict": "PASS"})


    # ---- Selection across messages (spec_pentacle_mobile__message_selection_across_messages_2026_12) ----
    # Extended-selection telemetry: start_/end_ row_id, block_id, offset, mounted; active.

    def xm_word(self, text, role, word, name):
        rows, vision = self.capture(name)
        frame = self.text_frame(rows, text, role)
        return rows, vision, frame, self.word_box(vision, word, frame)

    def xm_long_press(self, box, name):
        self.tap(box[0]+box[2]/2, box[1]+box[3]/2, duration=1)
        time.sleep(0.5)
        return self.capture(name)

    def xm_handle(self, rows, ident):
        matches = [row for row in rows if (row.get("AXUniqueId") or row.get("identifier")) == ident]
        return self.frame(matches[0]) if matches else None

    def xm_extended(self, mark, predicate, seconds=10):
        for _ in range(seconds * 10):
            events = [event for event in self.range_events(XM_EXTENDED)[mark:] if predicate(event)]
            if events:
                return events[-1]
            time.sleep(0.1)
        return None

    def xm_drop(self, box):
        # The end of a word near its lower edge, offset by the lift of a dragged handle, so the
        # handle travels as far past the message it leaves as the word allows.
        return box[0] + box[2] - 1, box[1] + box[3] - 3 + XM_HANDLE_LIFT

    def xm_clear(self, rows):
        # A tap on blank transcript space left of the user bubbles.
        screens = [self.frame(row) for row in rows if self.frame(row)[0:2] == (0, 0)]
        _, _, width, height = max(screens, key=lambda f: f[2]*f[3])
        self.tap(8, height * 0.25)
        time.sleep(0.8)

    def cross_message_case(self):
        # J1: a word in the user message, its end handle dragged out of the message onto the
        # next assistant message across the timestamp label, Copy.
        self.seek(XM_ASSIST, "ASSIST")
        self.seek(XM_USER, "USER")
        rows, before, user, orchid = self.xm_word(XM_USER, "USER", "orchid", "xm-j1-before")
        assist = self.text_frame(rows, XM_ASSIST, "ASSIST")
        lilac = self.word_box(before, "lilac", assist)
        stamps = [self.frame(row) for row in rows if TIMESTAMP_LABEL.match(str(row.get("AXLabel") or row.get("AXValue") or "").strip())
                  and user[1] + user[3] <= self.frame(row)[1] + 1 and self.frame(row)[1] + self.frame(row)[3] <= assist[1] + 1]
        require(len(stamps) == 1, "HARNESS_ERROR", "timestamp_label_between_messages_not_on_screen")
        start = XM_USER.index("orchid")
        mark = len(self.range_events())
        self.sim("pbcopy", self.args.udid, input="F2_SENTINEL")
        _, selected = self.xm_long_press(orchid, "xm-j1-word")
        identity = self.event_identity(self.require_range(start, start+6, "", mark))
        hx, hy = self.two_handles(selected, orchid)
        mark_x = len(self.range_events(XM_EXTENDED))
        self.swipe(hx, hy, *self.xm_drop(lilac))
        time.sleep(1)
        rows_after, after = self.capture("xm-j1-dragged")
        if self.args.baseline:
            try:
                actual = self.copy_menu("xm-j1-dragged")
            except JourneyError as error:
                if error.category != "PRODUCT_FAIL":
                    raise
                actual = self.sim("pbpaste", self.args.udid)
            leaked = [word for word in ("Sapphire", "answer", "begins", "lilac") if word in actual]
            require(not leaked, "HARNESS_ERROR", "baseline_cross_message_selection_already_works_replan_required")
            self.checks.append({"cross_message": "RED", "selection_view": identity, "expected_after_fix": XM_J1, "actual": actual,
                                "second_message_text_in_clipboard": False, "extended_events": self.range_events(XM_EXTENDED)[mark_x:],
                                "verdict": "PRODUCT_FAIL"})
            self.xm_clear(rows_after)
            return
        ended = self.xm_extended(mark_x, lambda e: e.get("active") is True and e.get("end_row_id") != e.get("start_row_id"))
        require(ended is not None, "PRODUCT_FAIL", "extended_selection_not_started_by_handle_drag")
        require(ended.get("start_offset") == start and self.xm_handle(rows_after, "selection-handle-start") and self.xm_handle(rows_after, "selection-handle-end"),
                "PRODUCT_FAIL", "extended_selection_ends_or_handles")
        self.screenshot("xm-j1-timestamp")
        image = self.gray(self.output / "xm-j1-before.png", before), self.gray(self.output / "xm-j1-dragged.png", after)
        changed = self.region_change(*image, stamps[0])
        require(changed < 4, "PRODUCT_FAIL", f"timestamp_area_highlighted:{changed}")
        mark_c = len(self.range_events(XM_COPIED))
        actual = self.copy_menu("xm-j1-dragged")
        require(actual == XM_J1, "PRODUCT_FAIL", f"cross_message_clipboard:{actual!r}")
        copied = self.range_events(XM_COPIED)[mark_c:]
        require(bool(copied) and copied[-1].get("rows") == 2 and copied[-1].get("length") == len(XM_J1.encode("utf-16-le"))//2, "PRODUCT_FAIL", "copied_telemetry")
        self.checks.append({"cross_message": "PASS", "ends": ended, "timestamp_frame": stamps[0], "timestamp_area_change": changed, "actual": actual, "verdict": "PASS"})
        self.xm_clear(rows_after)

    def cross_message_select_more_case(self):
        # J1b: the second start (rule 4). "Select more" in the UIKit menu of a word in the user
        # message turns it into an extended selection with the same range; the app-drawn end
        # handle (no lift) is then dragged onto the next assistant message, Copy.
        self.seek(XM_ASSIST, "ASSIST")
        self.seek(XM_USER, "USER")
        rows, before, user, orchid = self.xm_word(XM_USER, "USER", "orchid", "xm-j1b-before")
        lilac = self.word_box(before, "lilac", self.text_frame(rows, XM_ASSIST, "ASSIST"))
        start = XM_USER.index("orchid")
        self.sim("pbcopy", self.args.udid, input="F2_SENTINEL")
        self.xm_long_press(orchid, "xm-j1b-word")
        menu = [row for row in self.ax("xm-j1b-menu") if (row.get("AXLabel") or row.get("label")) == "Select more"]
        require(bool(menu), "PRODUCT_FAIL", "select_more_missing_from_menu")
        mark = len(self.range_events(XM_EXTENDED))
        x, y, w, h = self.frame(menu[0])
        self.tap(x + w / 2, y + h / 2)
        started = self.xm_extended(mark, lambda e: e.get("phase") == "select_more" and e.get("active") is True)
        require(started is not None and started.get("start_offset") == start and started.get("end_offset") == start + 6
                and started.get("start_row_id") == started.get("end_row_id"), "PRODUCT_FAIL", f"select_more_range:{started!r}")
        rows_more, _ = self.capture("xm-j1b-extended")
        handle = self.xm_handle(rows_more, "selection-handle-end")
        require(handle is not None and self.xm_handle(rows_more, "selection-handle-start") is not None, "PRODUCT_FAIL", "select_more_handles_missing")
        mark = len(self.range_events(XM_EXTENDED))
        self.swipe(handle[0]+handle[2]/2, handle[1]+handle[3]/2, lilac[0]+lilac[2]-1, lilac[1]+lilac[3]/2)
        time.sleep(1)
        rows_after, _ = self.capture("xm-j1b-dragged")
        ended = self.xm_extended(mark, lambda e: e.get("phase") == "handle_drag_end" and e.get("end_row_id") != e.get("start_row_id"))
        require(ended is not None and ended.get("start_offset") == start, "PRODUCT_FAIL", "select_more_handle_drag_not_extended")
        # The app handle has no nudge (a pan needs about 10 pt to begin), so, as in drag_handle, the
        # drop may land within one character of the end of "lilac"; the clipboard must then be
        # exactly the text between the logged ends.
        end = ended.get("end_offset")
        require(isinstance(end, int) and abs(end - (XM_ASSIST.index("lilac") + 5)) <= 1, "PRODUCT_FAIL", f"select_more_drop_off_target:{end}")
        expected = XM_USER[start:] + "\n\n" + XM_ASSIST[:end]
        actual = self.copy_menu("xm-j1b-dragged")
        require(actual == expected, "PRODUCT_FAIL", f"select_more_clipboard:{actual!r}")
        self.checks.append({"cross_message_select_more": "PASS", "started": started, "ends": ended, "actual": actual, "verdict": "PASS"})
        self.xm_clear(rows_after)

    def gray(self, png, vision):
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(png), "-f", "rawvideo", "-pix_fmt", "gray", "-"], capture_output=True, check=True).stdout
        return (vision["width"], vision["height"], raw, vision["width"] / vision["screen_points"][0])

    @staticmethod
    def region_change(before, after, frame):
        # Mean absolute grey difference inside a frame (points) between two captures of one layout.
        width, height, a, scale = before
        _, _, b, _ = after
        x, y, w, h = frame
        values = [abs(a[py*width+px] - b[py*width+px]) for py in range(max(0, round(y*scale)), min(height, round((y+h)*scale)))
                  for px in range(max(0, round(x*scale)), min(width, round((x+w)*scale)))]
        return sum(values) / max(1, len(values))

    def cross_message_three_case(self):
        # J2: from the assistant message across the middle row (list, code, table) into the tail row.
        self.seek(XM_TAIL, "ASSIST")
        self.seek(XM_ASSIST, "ASSIST")
        rows, before, assist, lilac = self.xm_word(XM_ASSIST, "ASSIST", "lilac", "xm-j2-before")
        tail = self.text_frame(rows, XM_TAIL, "ASSIST")
        saffron = self.word_box(before, "saffron", tail)
        _, selected = self.xm_long_press(lilac, "xm-j2-word")
        hx, hy = self.two_handles(selected, lilac)
        mark = len(self.range_events(XM_EXTENDED))
        self.swipe(hx, hy, *self.xm_drop(saffron))
        time.sleep(1)
        rows_after, _ = self.capture("xm-j2-dragged")
        ended = self.xm_extended(mark, lambda e: e.get("active") is True and e.get("end_offset") == XM_TAIL.index("saffron") + 7)
        require(ended is not None, "PRODUCT_FAIL", "three_message_selection_not_extended_to_saffron")
        actual = self.copy_menu("xm-j2-dragged")
        require(actual == XM_J2, "PRODUCT_FAIL", f"three_message_clipboard:{actual!r}")
        self.checks.append({"cross_message_three": "PASS", "ends": ended, "actual": actual, "verdict": "PASS"})
        self.xm_clear(rows_after)

    def cross_message_far_case(self):
        # J3: extend from the user message, then scroll and drag the end handle down through
        # the filler rows until the start end reports mounted false; Copy starts at the start.
        self.seek(XM_ASSIST, "ASSIST")
        self.seek(XM_USER, "USER")
        rows, before, user, orchid = self.xm_word(XM_USER, "USER", "orchid", "xm-j3-before")
        lilac = self.word_box(before, "lilac", self.text_frame(rows, XM_ASSIST, "ASSIST"))
        _, selected = self.xm_long_press(orchid, "xm-j3-word")
        hx, hy = self.two_handles(selected, orchid)
        mark = len(self.range_events(XM_EXTENDED))
        self.swipe(hx, hy, *self.xm_drop(lilac))
        require(self.xm_extended(mark, lambda e: e.get("active") is True) is not None, "PRODUCT_FAIL", "far_selection_not_started")
        unmounted = None
        for step in range(8):
            rows, screen = self.capture(f"xm-j3-step-{step}")
            width, height = screen["screen_points"]
            handle = self.xm_handle(rows, "selection-handle-end")
            require(handle is not None, "PRODUCT_FAIL", "end_handle_not_visible_while_extending")
            mark = len(self.range_events(XM_EXTENDED))
            # Drag the end handle to the lowest filler line above the composer, then scroll that into the upper part.
            # The composer starts at about 87% of the screen height.
            fillers = sorted((self.frame(row) for row in rows if str(row.get("AXValue") or "").startswith("Filler row")
                              and self.frame(row)[1] < height * 0.85), key=lambda f: f[1])
            require(bool(fillers), "HARNESS_ERROR", "filler_rows_not_visible")
            low = fillers[-1]
            self.swipe(handle[0]+handle[2]/2, handle[1]+handle[3]/2, low[0]+low[2]-2, low[1]+low[3]/2+XM_HANDLE_LIFT)
            event = self.xm_extended(mark, lambda e: e.get("active") is True)
            require(event is not None, "PRODUCT_FAIL", "end_handle_drag_lost_selection")
            if event.get("start_mounted") is False:
                unmounted = event
                break
            self.swipe(width/2, height*0.7, width/2, height*0.3)
            time.sleep(0.8)
        require(unmounted is not None, "HARNESS_ERROR", "start_row_never_left_render_window")
        actual = self.copy_menu(f"xm-j3-copy")
        require(actual.startswith("orchid words\n\nSapphire answer begins with lilac words.\n\n" + XM_MIDDLE_COPY), "PRODUCT_FAIL", f"far_clipboard_start:{actual[:80]!r}")
        self.checks.append({"cross_message_far": "PASS", "ends": unmounted, "length": len(actual), "verdict": "PASS"})
        self.xm_clear(rows)

    def cross_message_stream_case(self):
        # J4: start in the streaming row, end in the row after it; the harness appends to the
        # streaming row once; the selection is kept across a scroll and Copy includes the append.
        self.seek("Harbor heading", "ASSIST")
        self.seek(STREAM_PARAGRAPH, "ASSIST")
        rows, before, stream, jasper = self.xm_word(STREAM_PARAGRAPH, "ASSIST", "jasper", "xm-j4-before")
        harbor = self.word_box(before, "Harbor", self.text_frame(rows, "Harbor heading", "ASSIST"))
        _, selected = self.xm_long_press(jasper, "xm-j4-word")
        hx, hy = self.two_handles(selected, jasper)
        appended = len(self.range_events("harness:selection_append_applied"))
        mark = len(self.range_events(XM_EXTENDED))
        self.swipe(hx, hy, *self.xm_drop(harbor))
        require(self.xm_extended(mark, lambda e: e.get("active") is True and e.get("end_row_id") != e.get("start_row_id")) is not None,
                "PRODUCT_FAIL", "stream_selection_not_extended")
        for _ in range(100):
            if len(self.range_events("harness:selection_append_applied")) > appended:
                break
            time.sleep(0.1)
        require(len(self.range_events("harness:selection_append_applied")) > appended, "HARNESS_ERROR", "harness_append_not_applied_on_extended")
        rows, screen = self.capture("xm-j4-appended")
        width, height = screen["screen_points"]
        self.swipe(width/2, height*0.45, width/2, height*0.55)
        time.sleep(0.8)
        rows = self.ax("xm-j4-scrolled")
        require(self.xm_handle(rows, "selection-handle-start") or self.xm_handle(rows, "selection-handle-end"), "PRODUCT_FAIL", "selection_lost_after_append_and_scroll")
        actual = self.copy_menu("xm-j4-scrolled")
        expected = "jasper selected." + " More words arrive.\n◦\t" + STREAM_APPENDED + "\n\nHarbor"
        require(actual == expected, "PRODUCT_FAIL", f"stream_clipboard:{actual!r}")
        self.checks.append({"cross_message_stream": "PASS", "actual": actual, "verdict": "PASS"})
        self.xm_clear(rows)

    def cross_message_clear_case(self):
        # J5: a tap outside clears it, composer focus clears it, then a single-message UIKit selection copies.
        for clear in ("tap", "composer"):
            self.seek(XM_ASSIST, "ASSIST")
            self.seek(XM_USER, "USER")
            rows, before, user, orchid = self.xm_word(XM_USER, "USER", "orchid", f"xm-j5-{clear}-before")
            lilac = self.word_box(before, "lilac", self.text_frame(rows, XM_ASSIST, "ASSIST"))
            _, selected = self.xm_long_press(orchid, f"xm-j5-{clear}-word")
            hx, hy = self.two_handles(selected, orchid)
            mark = len(self.range_events(XM_EXTENDED))
            self.swipe(hx, hy, *self.xm_drop(lilac))
            require(self.xm_extended(mark, lambda e: e.get("active") is True) is not None, "PRODUCT_FAIL", f"clear_{clear}_selection_not_started")
            mark = len(self.range_events(XM_EXTENDED))
            if clear == "tap":
                self.xm_clear(self.ax("xm-j5-tap-extended"))
            else:
                composer = self.await_row("xm-j5-composer", lambda row: row.get("AXUniqueId") == "composer-input")
                require(composer is not None, "PRODUCT_FAIL", "composer_missing")
                x, y, w, h = self.frame(composer); self.tap(x+w/2, y+h/2)
            require(self.xm_extended(mark, lambda e: e.get("active") is False) is not None, "PRODUCT_FAIL", f"not_cleared_by_{clear}")
            rows = self.ax(f"xm-j5-{clear}-cleared")
            require(not self.xm_handle(rows, "selection-handle-start") and not self.xm_handle(rows, "selection-handle-end"), "PRODUCT_FAIL", f"handles_after_{clear}")
        self.selection_case("USER", "Copper silver amber violet", 7, "silver amber")
        self.checks.append({"cross_message_clear": "PASS", "verdict": "PASS"})

    def runtime(self):
        require(self.command(["git", "rev-parse", "HEAD"]).strip() == self.args.source_sha, "HARNESS_ERROR", "checkout_source_SHA_mismatch")
        manifest_path = self.env.get("F2_ARTIFACT_MANIFEST", "")
        require(bool(manifest_path), "HARNESS_ERROR", "owner_built_artifact_manifest_required")
        manifest = json.loads(Path(manifest_path).read_text())
        require(manifest.get("source_sha") == self.args.source_sha and manifest.get("fixture_sha256") == digest(ROOT / "src/harness/screenshotFixtures.ts")
                and re.fullmatch(r"[0-9a-f]{64}", manifest.get("config_sha256", "")), "HARNESS_ERROR", "artifact_source_fixture_config_binding")
        app = Path(self.sim("get_app_container", self.args.udid, self.args.bundle_id, "app").strip())
        info = plistlib.loads((app / "Info.plist").read_bytes())
        require(digest(app / info["CFBundleExecutable"]) == manifest.get("app_binary_sha256")
                and digest(app / "main.jsbundle") == manifest.get("embedded_bundle_sha256"), "HARNESS_ERROR", "installed_artifact_hash_mismatch")
        self.checks.append({"artifact_manifest_sha256": digest(manifest_path), "installed_app": str(app), "manifest": manifest})
        current = self.command(["node", "-e", "process.stdout.write(String(require('./scripts/gate-app-ready.cjs').currentPid({deviceSetRoot:process.argv[1],udid:process.argv[2],bundleId:process.argv[3]})))", self.args.device_set, self.args.udid, self.args.bundle_id]).strip()
        require(current == "null", "HARNESS_ERROR", "preexisting_app_process_not_owned")
        # Capture before launch so first-render font/runtime errors cannot be missed;
        # retained telemetry is subsequently filtered to the exact launched PID.
        self.start_child(["xcrun", "simctl", "--set", self.args.device_set, "spawn", self.args.udid, "log", "stream", "--style", "ndjson", "--level", "debug", "--predicate", f"process == {json.dumps(info['CFBundleExecutable'])}"], "native-log")
        self.start_child(["xcrun", "simctl", "--set", self.args.device_set, "io", self.args.udid, "recordVideo", str(self.output / "journey.mov")], "video")
        time.sleep(0.5)
        require(all(process.poll() is None for process, _, _ in self.children), "HARNESS_ERROR", "capture_process_exited_before_launch")
        launched = self.sim("launch", self.args.udid, self.args.bundle_id)
        match = re.search(r":\s*([1-9][0-9]*)\s*$", launched)
        require(match, "HARNESS_ERROR", "launch_PID_missing")
        self.owned_pid = int(match.group(1)); self.cleanup["expected"] += 1
        self.sim("openurl", self.args.udid, "pentacle://pentacle/session/hosta%3Aanalysis-sample")
        time.sleep(2)
        self.seek("Copper silver amber violet", "USER")
        if self.args.baseline:
            # Unchanged product (main with PR 174): a selection cannot leave its message.
            # The PR 174 baseline steps (cross-block RED) passed on that change and stay
            # in its evidence; the look before/after uses look_case on each build.
            self.cross_message_case()
            raise JourneyError("PRODUCT_FAIL", "baseline_cross_message_selection_stops_at_message")
        for role in ("USER", "ASSIST"):
            for text, start, expanded in (("Copper silver amber violet", 7, "silver amber"), ("A 😀 silver amber violet", 5, "silver amber"), ("café silver\namber violet", 6, "silver\namber")):
                self.selection_case(role, text, start, expanded)
        self.cross_block_case()
        self.cross_message_case()
        self.cross_message_select_more_case()
        self.cross_message_three_case()
        self.cross_message_far_case()
        self.streaming_case()
        self.cross_message_stream_case()
        self.cross_message_clear_case()
        self.look_case()
        self.regressions()
        self.range_events()
        current = self.command(["node", "-e", "process.stdout.write(String(require('./scripts/gate-app-ready.cjs').currentPid({deviceSetRoot:process.argv[1],udid:process.argv[2],bundleId:process.argv[3]})))", self.args.device_set, self.args.udid, self.args.bundle_id]).strip()
        require(current == str(self.owned_pid), "PRODUCT_FAIL", "candidate_not_live_at_final_observation")

    @classmethod
    def transcript_landmarks(cls, rows, screen_height):
        landmarks = {}
        for row in rows:
            identity = str(row.get("AXUniqueId") or row.get("identifier") or "")
            x,y,w,h = cls.frame(row)
            if not (w > 0 and h > 0 and y+h > 90 and y < screen_height-120):
                continue
            if identity.startswith("message-text-"):
                landmarks[identity] = {"frame": (x,y,w,h), "label": cls.label(row)}
            elif row.get("type") == "StaticText" and row.get("AXValue"):
                # Per-line text without identifiers is keyed by its side and text.
                landmarks[f"line:{x >= USER_SIDE_MIN_X}:{row['AXValue']}"] = {"frame": (x,y,w,h), "label": cls.label(row)}
        return landmarks

    @staticmethod
    def require_transcript_moved(before, after):
        common = set(before) & set(after)
        moved = [identity for identity in common if abs(before[identity]["frame"][1] - after[identity]["frame"][1]) >= 8]
        changed_visible_set = bool(set(before)-set(after) and set(after)-set(before))
        require(bool(moved) or changed_visible_set, "PRODUCT_FAIL", "vertical_transcript_landmarks_did_not_move")
        return {"moved_row_ids": sorted(moved), "before_rows": sorted(before), "after_rows": sorted(after)}

    def require_draft(self, name):
        rows = self.ax(name)
        require(any(row.get("AXUniqueId") == "composer-input" and "F2 unsent local draft" in self.label(row) for row in rows),
                "PRODUCT_FAIL", "unsent_draft_lost:"+name)
        return rows

    def same_row_rerender(self):
        # A per-device content-size change exercises the existing RN fontScale ->
        # run props -> native measurement -> JS-height rerender path. It never
        # sets selection, injects a message or changes a production preference.
        text = "Copper silver amber violet"
        row = self.seek(text, "USER")
        identity = row.get("AXUniqueId") or row.get("identifier")
        before = self.frame(row)
        self.screenshot("same-row-rerender-before")
        category = self.sim("ui", self.args.udid, "content_size").strip()
        categories = {"extra-small", "small", "medium", "large", "extra-large", "extra-extra-large", "extra-extra-extra-large",
                      "accessibility-medium", "accessibility-large", "accessibility-extra-large", "accessibility-extra-extra-large", "accessibility-extra-extra-extra-large"}
        require(category in categories, "HARNESS_ERROR", "content_size_preimage_unavailable")
        self.content_size_preimage = category
        self.cleanup["expected"] += 1
        target = "extra-extra-extra-large" if category != "extra-extra-extra-large" else "large"
        self.sim("ui", self.args.udid, "content_size", target)
        changed = None
        for attempt in range(20):
            rows = self.ax(f"same-row-rerender-{attempt}")
            changed = next((item for item in rows if identity and (item.get("AXUniqueId") or item.get("identifier")) == identity), None) \
                or next(iter(self.locate(rows, "Copper silver", "USER")), None)
            if changed is None and attempt == 3:
                # The larger text reflows the transcript and can move the row out of view.
                changed = self.seek("Copper silver", "USER")
            if changed and abs(self.frame(changed)[3] - before[3]) >= 1:
                break
            time.sleep(0.1)
        require(changed is not None and abs(self.frame(changed)[3]-before[3]) >= 1,
                "PRODUCT_FAIL", "same_row_fontScale_measurement_rerender_not_observed")
        # A larger size may wrap the row, so its first line holds the start of the text.
        require(text in self.label(changed) or text.startswith(self.label(changed).strip()), "PRODUCT_FAIL", "same_row_text_changed_during_rerender")
        self.screenshot("same-row-rerender-after")
        self.require_draft("draft-after-same-row-rerender")
        return {"row_id": identity, "before_frame": before, "after_frame": self.frame(changed),
                "content_size_before": category, "content_size_after": target, "draft_preserved": True}

    def regressions(self):
        # Test real inline link routing against one owned loopback HTTP receiver.
        requests = []
        class Receiver(http.server.BaseHTTPRequestHandler):
            def do_GET(handler):
                if handler.path == "/f2-link": requests.append(handler.path)
                handler.send_response(200); handler.end_headers(); handler.wfile.write(b"Local synthetic selection link")
            def log_message(*_): pass
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 17889), Receiver)
        thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
        try:
            link = self.seek("Local selection link")
            x,y,w,h = self.frame(link)
            rows, before = self.capture("link-before")
            word = self.word_box(before, "Local", (x,y,w,h))
            range_start = len(self.range_events())
            self.tap(word[0]+word[2]/2, word[1]+word[3]/2, duration=1)
            time.sleep(0.3)
            self.capture("link-selected")
            # Known failure: on the iOS 27.0 and 26.5 simulators a long press inside the link
            # selects nothing on main too (spec_pentacle_mobile__link_long_press_selection_simulator_2026_12).
            # The step still runs; nothing selected is reported, any other copy fails.
            try:
                linked = self.copy_menu("link-selection")
            except JourneyError as error:
                if error.predicate != "native_Copy_menu_missing" or self.range_events()[range_start:]:
                    raise
                linked = None
                self.known_failures.append({"step": "linked_word_selection", "observed": "no selection and no Copy after a long press on the link word",
                                            "spec": "spec_pentacle_mobile__link_long_press_selection_simulator_2026_12"})
            require(linked in (None, "Local"), "PRODUCT_FAIL", "linked_text_selection")
            self.tap(word[0]+word[2]/2, word[1]+word[3]/2)
            for _ in range(30):
                if requests: break
                time.sleep(0.1)
            require(requests == ["/f2-link"], "PRODUCT_FAIL", "link_destination_exactly_once")
            self.sim("openurl", self.args.udid, "pentacle://pentacle/session/hosta%3Aanalysis-sample")
        finally:
            server.shutdown(); server.server_close(); thread.join(timeout=5)
        photo = self.still(self.seek("Open attached image"), "Open attached image")
        x,y,w,h = self.frame(photo); self.tap(x+w/2,y+h/2)
        close = self.await_row("attachment-open", lambda row: "image-viewer-close" in str(row.get("AXUniqueId")), seconds=3)
        if close is None:
            # A tap that lands while the list still moves only stops it; find the photo
            # again and tap once more.
            photo = self.still(self.seek("Open attached image"), "Open attached image")
            x,y,w,h = self.frame(photo); self.tap(x+w/2,y+h/2)
            close = self.await_row("attachment-open-retry", lambda row: "image-viewer-close" in str(row.get("AXUniqueId")))
        require(close is not None, "PRODUCT_FAIL", "attachment_viewer_missing")
        self.screenshot("attachment-open")
        x,y,w,h = self.frame(close); self.tap(x+w/2,y+h/2)
        composer = self.await_row("composer-before", lambda row: row.get("AXUniqueId") == "composer-input")
        require(composer is not None, "PRODUCT_FAIL", "composer_missing")
        x,y,w,h = self.frame(composer); self.tap(x+w/2,y+h/2)
        self.idb("ui", "text", "F2 unsent local draft")
        # Do not tap Send; selection must dismiss the editable keyboard and retain draft.
        self.selection_case("USER", "Copper silver amber violet", 7, "silver amber")
        self.require_draft("draft-after-selection")
        # Real vertical movement must change which transcript text is visible.
        rows, screen = self.capture("vertical-before")
        width, height = screen["screen_points"]
        landmarks_before = self.transcript_landmarks(rows, height)
        require(bool(landmarks_before), "HARNESS_ERROR", "visible_transcript_landmarks_missing")
        self.swipe(width/2, height*0.7, width/2, height*0.3)
        rows_after = self.ax("vertical-after")
        self.screenshot("vertical-after")
        landmarks_after = self.transcript_landmarks(rows_after, height)
        movement = self.require_transcript_moved(landmarks_before, landmarks_after)
        # Horizontal table/code proof uses OCR of visible marker text, never full AX labels.
        code_horizontal = True
        for prefix, marker in (("table", "FAR_TABLE_MARKER"), ("code", "END_CODE_MARKER")):
            try:
                surface = self.seek(marker)
            except JourneyError as error:
                # Known failure: the fixture's link row is a plain ASSIST event, whose fenced
                # code the interpreter shows as "[code hidden]", on main too
                # (spec_pentacle_mobile__selection_journey_code_fixture_hidden_2026_12). Any other missing surface fails.
                if prefix != "code" or not error.predicate.startswith("fixture_surface_not_visible"):
                    raise
                try:
                    self.seek("[code hidden]")
                except JourneyError:
                    raise error
                code_horizontal = False
                self.known_failures.append({"step": "code_horizontal", "observed": "the code block is shown as [code hidden]; END_CODE_MARKER is never on screen",
                                            "spec": "spec_pentacle_mobile__selection_journey_code_fixture_hidden_2026_12"})
                continue
            x,y,w,h = self.frame(surface)
            rows, before = self.capture(prefix+"-before")
            normalize = lambda value: re.sub(r"[^A-Za-z0-9]", "", value).lower()
            old_visible = normalize("".join(word["text"] for word in before["words"]))
            require(normalize(marker) not in old_visible, "HARNESS_ERROR", prefix+"_marker_not_initially_clipped")
            for attempt in range(6):
                screen_width = before["screen_points"][0]
                self.swipe(screen_width*0.9,y+h/2,screen_width*0.15,y+h/2)
                rows, after = self.capture(prefix+f"-after-{attempt}")
                visible = normalize("".join(word["text"] for word in after["words"]))
                if normalize(marker) in visible:
                    break
            require(normalize(marker) in visible, "PRODUCT_FAIL", prefix+"_horizontal_marker_not_visible")
        self.require_draft("draft-after-all-scrolling")
        rerender = self.same_row_rerender()
        self.require_draft("draft-final-after-scrolling-and-rerender")
        self.checks.append({"links_exactly_once": True, "linked_word_selection": not self.known_failures, "attachment_viewer": True,
                            "unsent_draft": True, "vertical_scroll": movement, "table_horizontal": True, "code_horizontal": code_horizontal,
                            "same_row_rerender": rerender, "draft_checked_after_all_scrolling_and_rerender": True})

    def still(self, row, text, seconds=5):
        # A tap on a list still moving after a swipe only stops it, so wait until the row
        # holds its frame across two reads.
        deadline = time.time() + seconds
        while time.time() < deadline:
            time.sleep(0.5)
            matches = self.locate(self.ax(f"still-{len(self.commands)}"), text)
            if not matches:
                break
            if all(abs(a - b) < 1 for a, b in zip(self.frame(matches[0]), self.frame(row))):
                return matches[0]
            row = matches[0]
        return row

    def await_row(self, name, predicate, seconds=5):
        # The viewer opens and closes with an animation; the AX tree is read until the row
        # appears, and a tree read mid-transition (degenerate) is read again.
        deadline = time.time() + seconds
        while True:
            try:
                rows = self.ax(name)
            except JourneyError as error:
                if error.predicate != "degenerate_AX_tree" or time.time() > deadline:
                    raise
                rows = []
            match = next((row for row in rows if predicate(row)), None)
            if match is not None or time.time() > deadline:
                return match
            time.sleep(0.3)

    def cleanup_owned(self):
        if self.content_size_preimage is not None:
            try:
                self.sim("ui", self.args.udid, "content_size", self.content_size_preimage)
                require(self.sim("ui", self.args.udid, "content_size").strip() == self.content_size_preimage,
                        "CLEANUP_FAIL", "content_size_preimage_not_restored")
                self.cleanup["closed"] += 1
            except Exception as error:
                self.cleanup["errors"].append(f"content_size:{error}")
        for process, handle, label in reversed(self.children):
            try:
                os.killpg(process.pid, signal.SIGINT if label == "video" else signal.SIGTERM)
                try:
                    process.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait(timeout=5)
                    raise JourneyError("CLEANUP_FAIL", label+"_did_not_finalize_gracefully")
                handle.close()
                self.cleanup["closed"] += 1
                if label == "video":
                    video = self.output / "journey.mov"
                    require(video.is_file() and video.stat().st_size > 100, "CLEANUP_FAIL", "video_missing")
                    duration = self.command(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(video)]).strip()
                    require(float(duration) > 0, "CLEANUP_FAIL", "video_not_finalized")
            except Exception as error:
                handle.close()
                self.cleanup["errors"].append(f"{label}:{error}")
        if self.owned_pid is not None:
            try:
                # Verify exact live identity before stopping only this runner's app.
                current = self.command(["node", "-e", "process.stdout.write(String(require('./scripts/gate-app-ready.cjs').currentPid({deviceSetRoot:process.argv[1],udid:process.argv[2],bundleId:process.argv[3]})))", self.args.device_set, self.args.udid, self.args.bundle_id]).strip()
                require(current == str(self.owned_pid), "CLEANUP_FAIL", "owned_app_identity_changed")
                self.sim("terminate", self.args.udid, self.args.bundle_id)
                self.cleanup["closed"] += 1
            except Exception as error:
                self.cleanup["errors"].append(f"app:{error}")


def check_source_oracles(output):
    """Focused source controls only; these can never be native acceptance."""
    destination = Path(output).resolve()
    destination.mkdir(parents=True, exist_ok=False)
    before = {"message-text-fixture:body": {"frame": (20, 200, 250, 22), "label": "synthetic row"}}
    unchanged = {key: dict(value) for key, value in before.items()}
    rejected = False
    try:
        Journey.require_transcript_moved(before, unchanged)
    except JourneyError as error:
        rejected = error.category == "PRODUCT_FAIL" and error.predicate == "vertical_transcript_landmarks_did_not_move"
    require(rejected, "HARNESS_ERROR", "nonmoving_transcript_negative_control_was_accepted")
    moved = {"message-text-fixture:body": {"frame": (20, 120, 250, 22), "label": "synthetic row"}}
    positive = Journey.require_transcript_moved(before, moved)
    journey = Journey(argparse.Namespace(output=str(destination / "timeout-counterpart")))
    timed_out = False
    try:
        journey.command([sys.executable, "-c", "import sys,time; sys.stderr.write('F2_TIMEOUT_DIAGNOSTIC'); sys.stderr.flush(); time.sleep(3)"], timeout=1)
    except JourneyError as error:
        timed_out = error.category == "HARNESS_ERROR"
    require(timed_out and len(journey.commands) == 1, "HARNESS_ERROR", "timeout_receipt_missing")
    receipt = journey.commands[0]
    require(receipt.get("error") == "TimeoutExpired" and "F2_TIMEOUT_DIAGNOSTIC" in receipt.get("stderr", "")
            and receipt.get("duration_s", 0) >= 1 and receipt.get("timeout_s") == 1,
            "HARNESS_ERROR", "timeout_partial_diagnostics_not_retained")
    proof = {"verdict": "SOURCE_CONTROLS_PASS", "native_acceptance": False, "runner_sha256": digest(__file__),
             "nonmoving_rows_with_unrelated_pixel_changes": "REFUSED", "moved_rows_positive": positive,
             "timeout_command_receipt": receipt, "native_commands": [], "owned_timeout_child": "reaped by subprocess.run"}
    (destination / "source-controls.json").write_text(json.dumps(proof, indent=2)+"\n")
    print(json.dumps({"verdict": proof["verdict"], "native_acceptance": False, "evidence": str(destination)}))
    return 0


def measure_look(vision):
    # One anchor per block, the list markers beside their items, and the start of the
    # wrapped second line of the Delta item (between Delta's line and Echo's line).
    anchors = {word: next(item["box"] for item in vision["words"] if item["text"].strip(".,:;") == word) for word in LOOK_ANCHORS}
    centre = lambda box: box[1] + box[3] / 2
    delta, echo = anchors["Delta"], anchors["Echo"]
    wrapped = [item["box"] for item in vision["words"]
               if centre(delta) + delta[3] * 0.75 < centre(item["box"]) < centre(echo) - echo[3] * 0.75]
    markers = {word: [item["text"], item["box"]] for word in ("Charlie", "Delta", "Echo", "Foxtrot") for item in vision["words"]
               if item["box"][0] < anchors[word][0]-2 and abs(centre(item["box"]) - centre(anchors[word])) < 8}
    return {"anchors": anchors, "markers": markers, "wrapped_line_start": min(wrapped, key=lambda box: box[0]) if wrapped else None}


def flatten_ax(value):
    if isinstance(value, list):
        return [row for child in value for row in flatten_ax(child)]
    if isinstance(value, dict):
        return [value] + flatten_ax(value.get("children", []))
    return []


def ink_box(image, x0, y0, x1, y1):
    # Ink is any pixel far from the band's most common grey (its background); points in, points out.
    width, height, raw, scale = image
    xs = range(max(0, round(x0*scale)), min(width, round(x1*scale)))
    ys = range(max(0, round(y0*scale)), min(height, round(y1*scale)))
    values = [raw[y*width + x] for y in ys for x in xs]
    if not values:
        return None
    background = max(set(values), key=values.count)
    ink = [(x, y) for y in ys for x in xs if abs(raw[y*width + x] - background) > 60]
    if not ink:
        return None
    return [round(min(x for x, _ in ink)/scale, 2), round(min(y for _, y in ink)/scale, 2),
            round((max(x for x, _ in ink)+1)/scale, 2), round((max(y for _, y in ink)+1)/scale, 2)]


def look_measures(capture):
    """Positions in one look capture.

    Each anchor is the recognised word of its block; its vertical position is the top of
    the AX line frame holding that word, a layout position in whole points (recognised
    boxes alone jitter by up to 2.4 points between themes on an identical layout). Marker
    and text starts are the ink boxes beside each list item's line, read from the pixels.
    """
    vision = json.loads(capture.with_suffix(".vision.json").read_text())
    rows = [row for row in flatten_ax(json.loads(capture.with_suffix(".ax.json").read_text())) if row.get("type") == "StaticText"]
    frame = lambda row: [float(row["frame"][key]) for key in ("x", "y", "width", "height")]
    words = measure_look(vision)["anchors"]
    lines = {}
    for word, (x, y, w, h) in words.items():
        holding = [row for row in rows if word in str(row.get("AXValue") or "")
                   and frame(row)[0]-4 <= x+w/2 <= sum(frame(row)[0::2])+4 and frame(row)[1]-4 <= y+h/2 <= sum(frame(row)[1::2])+4]
        require(len(holding) == 1, "HARNESS_ERROR", f"look_anchor_line_not_unique:{word}")
        lines[word] = frame(holding[0])
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(capture), "-f", "rawvideo", "-pix_fmt", "gray", "-"], capture_output=True, check=True).stdout
    width, height = vision["width"], vision["height"]
    image = (width, height, raw, width / vision["screen_points"][0])
    left, line = lines["Harbor"][0], lines["Alpha"][3]
    items = {}
    for word in ("Charlie", "Delta", "Echo", "Foxtrot"):
        top = lines[word][1]
        marker = ink_box(image, left-4, top, left+18, top+line)
        text = ink_box(image, left+18, top+2, left+44, top+line-2)
        # Today's marker is its own AX text; one taller than its item's line wrapped.
        own = [frame(row) for row in rows if re.fullmatch(r"\d+\.?|[◦•]", str(row.get("AXValue") or row.get("AXLabel") or ""))
               and abs(frame(row)[1] - top) < 4]
        items[word] = {"marker": marker and [marker[0], round(marker[1]-top, 2), marker[2], round(marker[3]-top, 2)],
                       "text_left": text and text[0], "marker_wraps": any(f[3] > line + 4 for f in own)}
    top = lines["Delta"][1]
    wrapped = ink_box(image, left-4, top+line+2, left+44, top+2*line-2)
    return {"line_top": {word: lines[word][1] for word in LOOK_ANCHORS}, "items": items, "wrapped_left": wrapped and wrapped[0]}


def compare_looks(before_path, after_path, output):
    """Source-only comparison of two look.json captures; no simulator commands.

    Gaps between consecutive blocks within 1 point, except the gap after an ordered item
    whose marker wrapped in the before capture (an accepted difference); each list
    marker's own position (ink left and top, relative to its line) within 2.5 points; item text start and hanging indent within 1 point.
    """
    before, after = json.loads(Path(before_path).read_text()), json.loads(Path(after_path).read_text())
    report, ok = {}, True
    for theme in LOOK_THEMES:
        b = look_measures(Path(before_path).parent / before[theme]["capture"])
        a = look_measures(Path(after_path).parent / after[theme]["capture"])
        gaps = []
        for upper, lower in zip(LOOK_ANCHORS, LOOK_ANCHORS[1:]):
            gap_before, gap_after = b["line_top"][lower] - b["line_top"][upper], a["line_top"][lower] - a["line_top"][upper]
            exempt = b["items"].get(upper, {}).get("marker_wraps", False)
            gaps.append({"between": [upper, lower], "before": gap_before, "after": gap_after, "difference": gap_after - gap_before,
                         "exempt_marker_wrapped_before": exempt, "within_1pt": exempt or abs(gap_after - gap_before) <= 1})
        markers = []
        for word in ("Charlie", "Delta", "Echo", "Foxtrot"):
            mb, ma = b["items"][word]["marker"], a["items"][word]["marker"]
            tb, ta = b["items"][word]["text_left"], a["items"][word]["text_left"]
            entry = {"item": word, "marker_before": mb, "marker_after": ma, "text_left": [tb, ta]}
            # A marker's position is its ink's left and top; "1." now keeps its period beside the 1.
            entry["within_2_5pt"] = bool(mb and ma) and all(abs(ma[i] - mb[i]) <= 2.5 for i in (0, 1))
            entry["text_within_1pt"] = tb is not None and ta is not None and abs(ta - tb) <= 1
            markers.append(entry)
        wb, wa = b["wrapped_left"], a["wrapped_left"]
        indent = {"wrapped_left": [wb, wa], "within_1pt": wb is not None and wa is not None and abs(wa - wb) <= 1}
        report[theme] = {"before_capture": before[theme]["capture"], "after_capture": after[theme]["capture"],
                         "gaps": gaps, "markers": markers, "hanging_indent": indent}
        ok = ok and all(gap["within_1pt"] for gap in gaps) and all(m["within_2_5pt"] and m["text_within_1pt"] for m in markers) \
            and indent["within_1pt"]
    result = {"verdict": "WITHIN_TOLERANCE" if ok else "OUT_OF_TOLERANCE", "before": str(before_path), "after": str(after_path), "themes": report}
    Path(output).write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({"verdict": result["verdict"], "output": str(output)}))
    return 0 if ok else 1


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--device-set", required=True)
    parser.add_argument("--udid", required=True)
    parser.add_argument("--bundle-id", required=True)
    parser.add_argument("--source-sha", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--preflight-only", action="store_true")
    parser.add_argument("--baseline", action="store_true")
    return parser.parse_args()


def main():
    args = parse_args()
    journey = Journey(args)
    result = {"source_sha": args.source_sha, "runner_sha256": digest(__file__), "fixture_sha256": digest(ROOT / "src/harness/screenshotFixtures.ts"), "verdict": "HARNESS_ERROR"}
    code = 2
    try:
        os.chdir(ROOT)
        require(re.fullmatch(r"[0-9a-f]{40}", args.source_sha), "HARNESS_ERROR", "full_source_SHA_required")
        journey.preflight()
        if args.preflight_only:
            result["verdict"] = "PREFLIGHT_ONLY"
            code = 0
        else:
            journey.runtime()
            result["verdict"], code = "PASS", 0
    except JourneyError as error:
        result.update(verdict=error.category, failed_predicate=error.predicate)
        code = 1 if error.category == "PRODUCT_FAIL" else 2
    except Exception as error:
        result.update(verdict="HARNESS_ERROR", failed_predicate=f"{type(error).__name__}:{error}")
    finally:
        journey.cleanup_owned()
        if journey.cleanup["errors"]:
            result["original_verdict"] = result["verdict"]
            result["verdict"], code = "CLEANUP_FAIL", 3
        result.update(known_failures=journey.known_failures, checks=journey.checks, commands=journey.commands, cleanup=journey.cleanup)
        (journey.output / "result.json").write_text(json.dumps(result, indent=2) + "\n")
        hashes = {str(path.relative_to(journey.output)): digest(path) for path in sorted(journey.output.rglob("*")) if path.is_file()}
        (journey.output / "artifacts.sha256.json").write_text(json.dumps(hashes, indent=2) + "\n")
    print(json.dumps({"verdict": result["verdict"], "failed_predicate": result.get("failed_predicate"), "output": str(journey.output)}))
    return code


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--check-oracles":
        sys.exit(check_source_oracles(sys.argv[2]))
    if len(sys.argv) == 5 and sys.argv[1] == "--compare-looks":
        sys.exit(compare_looks(sys.argv[2], sys.argv[3], sys.argv[4]))
    sys.exit(main())
