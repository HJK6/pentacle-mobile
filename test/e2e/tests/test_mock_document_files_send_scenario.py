"""Host-side checks of the document Files scenario (`scenarios/mock_document_files_send.py`),
wave 2 of spec_pentacle_mobile__chat_file_attachments_2026_12. The simulator, the
system picker and the documents mock are fakes; the On My iPhone folder is a temp
folder. Made-up files only.
"""
from __future__ import annotations

import sys
import time as real_time
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT.parent))

from e2e.scenarios import mock_document_files_send as scenario  # noqa: E402

CONFIG = {"DOCUMENTS_MOCK_WS_URL": "ws://127.0.0.1:9", "SIMULATOR_UDID": "SIM-0001", "scenario_run_id": "run 7/x"}
OWN_BYTES = b"made-up operator file, not the scenario's\n"


class _Clock:
    """Each read of the clock moves it on a second, so a timeout ends at once."""

    def __init__(self) -> None:
        self.now = 0.0

    def monotonic(self) -> float:
        self.now += 1.0
        return self.now

    def sleep(self, _seconds: float) -> None:
        return None

    strftime = staticmethod(real_time.strftime)
    gmtime = staticmethod(real_time.gmtime)


class _Interception(Exception):
    foreground = "com.example.other"


class _Picker:
    """The system Files picker over a folder. It opens in Recents, Browse shows On My
    iPhone, and On My iPhone lists the folder's files by name without extension."""

    def __init__(self, folder: Path, *, opens: bool = True, lists_files: bool = True) -> None:
        self.folder, self.opens, self.lists_files = folder, opens, lists_files
        self.screen = "recents"
        self.taps: list[str] = []
        self.picked: str | None = None
        self._targets: dict[tuple[str, str], tuple[str, str]] = {}

    def elements(self) -> list[dict]:
        if not self.opens:
            return []
        shown = [("tab", "Recents"), ("tab", "Browse")]
        if self.screen == "browse":
            shown.append(("place", "On My iPhone"))
        if self.screen == "on_my_iphone":
            shown.append(("title", "On My iPhone"))
            if self.lists_files:
                shown += [("file", path.name) for path in sorted(self.folder.iterdir())]
        elements, self._targets = [], {}
        for index, (kind, name) in enumerate(shown):
            label = name.rsplit(".", 1)[0] if kind == "file" else name
            frame = {"x": 10, "y": 100 * index, "width": 20, "height": 20}
            self._targets[("20", str(100 * index + 10))] = (kind, name)
            elements.append({"AXLabel": label, "frame": frame})
        return elements

    def tap(self, x: str, y: str) -> None:
        kind, name = self._targets.get((x, y), ("none", ""))
        self.taps.append(name)
        if name == "Browse":
            self.screen = "browse"
        elif kind == "place":
            self.screen = "on_my_iphone"
        elif kind == "file":
            self.picked = name


def _world(monkeypatch, tmp_path: Path, **picker_options):
    folder = tmp_path / "File Provider Storage"
    folder.mkdir()
    picker = _Picker(folder, **picker_options)
    recorded: list[dict] = []

    class NativeUI:
        def __init__(self, config: dict) -> None:
            del config

        def elements(self) -> list[dict]:
            return picker.elements()

        def _command(self, verb: str, x: str, y: str) -> None:
            assert verb == "tap"
            picker.tap(x, y)

        def wait(self, identifier: str, timeout: float = 10.0) -> dict:
            del timeout
            if identifier == "composer-attachment-file-0" and not picker.picked:
                raise RuntimeError("no file chip")
            return {"enabled": False} if identifier == "composer-mic-button" else {}

        def tap(self, identifier: str) -> None:
            del identifier

        def type_text(self, identifier: str, text: str) -> None:
            del identifier, text

        def present(self, identifier: str | None = None, label: str | None = None) -> bool:
            if label is not None:
                return label == f"{picker.picked}, {len(scenario.FILE_BYTES)} B"
            return False

        def count(self, label: str) -> int:
            return int(label == picker.picked)

    class MockControl:
        def __init__(self, url: str) -> None:
            del url
            self.ws = types.SimpleNamespace(recv=self._recv)

        @staticmethod
        def _recv(timeout: float):
            del timeout
            raise TimeoutError

        def rpc(self, *args, **kwargs) -> None:
            del args, kwargs

        @property
        def events(self) -> list[dict]:
            # What the documents mock observes once the app has sent the picked file, recorded once.
            if picker.picked and not recorded:
                name = picker.picked
                recorded.extend([
                    {"event": "upload_blob_init", "purpose": "chat_attachment", "filename": name, "request_id": "photo-1-file-0"},
                    {"event": "upload.ok", "upload_id": "mock-upload-1", "blob_sha": "c" * 64},
                    {"event": "send.received", "request_id": "photo-1", "text": scenario.CAPTION, "has_localPath": False,
                     "refusal": None, "attachments": [{"upload_id": "mock-upload-1", "key": "c" * 64, "filename": name}]},
                    {"event": "send.echoed"},
                ])
            return recorded

        def close(self) -> None:
            return None

    monkeypatch.setitem(sys.modules, "e2e.scenarios._m1_native_ui",
                        types.SimpleNamespace(NativeUI=NativeUI, SystemUIInterception=_Interception))
    monkeypatch.setitem(sys.modules, "e2e.scenarios._m1_mock_control", types.SimpleNamespace(MockControl=MockControl))
    monkeypatch.setattr(scenario, "_local_storage", lambda config: folder)
    monkeypatch.setattr(scenario, "time", _Clock())
    monkeypatch.setattr(scenario.M, "await_mock_session_open", lambda stream, name: None)
    return folder, picker


def test_it_walks_browse_from_recents_to_its_own_file_and_leaves_the_folder_as_it_was(monkeypatch, tmp_path):
    folder, picker = _world(monkeypatch, tmp_path)
    # A file the operator already keeps under the old fixed name, and another one.
    (folder / "Fixture plan.pdf").write_bytes(OWN_BYTES)
    (folder / "notes.txt").write_bytes(b"made-up notes\n")
    before = {path.name: path.read_bytes() for path in folder.iterdir()}
    verdict = scenario.run(CONFIG, stream=None)
    assert verdict.verdict == "PASS", verdict.error
    assert picker.taps[:2] == ["Browse", "On My iPhone"]
    assert picker.picked and picker.picked != "Fixture plan.pdf" and picker.picked.endswith(".pdf")
    assert {path.name: path.read_bytes() for path in folder.iterdir()} == before


def test_two_runs_never_share_a_file_name():
    first, second = scenario.fixture_name(CONFIG), scenario.fixture_name(CONFIG)
    assert first != second
    assert first.startswith("Fixture plan run-7-x-") and first.endswith(".pdf")
    assert "/" not in first


def test_a_picker_that_opens_but_never_shows_the_file_is_set_up_not_product(monkeypatch, tmp_path):
    folder, _ = _world(monkeypatch, tmp_path, lists_files=False)
    verdict = scenario.run(CONFIG, stream=None)
    assert verdict.verdict == "SETUP_FAIL", verdict.error
    assert verdict.extras["reason_code"] == "files_picker_setup"
    assert list(folder.iterdir()) == []


def test_no_picker_at_all_is_a_product_failure(monkeypatch, tmp_path):
    folder, _ = _world(monkeypatch, tmp_path, opens=False)
    verdict = scenario.run(CONFIG, stream=None)
    assert verdict.verdict == "FAIL"
    assert list(folder.iterdir()) == []


def test_a_file_that_already_has_the_run_name_is_never_overwritten(monkeypatch, tmp_path):
    folder, _ = _world(monkeypatch, tmp_path)
    monkeypatch.setattr(scenario, "fixture_name", lambda config: "Fixture plan taken.pdf")
    (folder / "Fixture plan taken.pdf").write_bytes(OWN_BYTES)
    verdict = scenario.run(CONFIG, stream=None)
    assert verdict.verdict == "SETUP_FAIL"
    assert verdict.extras["reason_code"] == "fixture_placement"
    assert (folder / "Fixture plan taken.pdf").read_bytes() == OWN_BYTES
