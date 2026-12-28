"""Contract checks for the isolated simulator fixture. Never launches a simulator."""
import asyncio
import copy
import json

import pytest

from e2e.scenarios import mock_plan_question_cards as scenario


def test_reader_checks_require_every_placement_and_native_movement():
    sample = dict(scroll=157, table=145, back_delta=0.5, draft=True, jump=True,
                  returned=True, large_text=True, status=True, identity=True, reconnect=True)
    choice = dict(before_choice_y=440, after_choice_y=35, choice_height=48, viewport_height=420)
    evidence = {key: {**sample, **choice} for key in ("home", "thread", "pending")}
    assert scenario.complete(evidence)
    for placement in evidence:
        assert not scenario.complete({k: v for k, v in evidence.items() if k != placement})
        for field in sample:
            broken = copy.deepcopy(evidence)
            broken[placement][field] = 3 if field == "back_delta" else 0
            assert not scenario.complete(broken)


def test_only_bound_loopback_may_supply_a_synthetic_question():
    for url in ("", "ws://127.0.0.1:8000", "wss://example.invalid", "ws://localhost:80/"):
        with pytest.raises(ValueError):
            scenario.fixture_url({"ws_url": url})


def test_inventory_and_lists_never_expose_the_plan():
    fixture = scenario.PlanFixture({})
    assert fixture.listing["envelope"]["card"]["plan"] == {"revision": fixture.revision}
    assert fixture.status["envelope"]["card"]["plan"]["markdown"] == fixture.markdown
    assert fixture.listing["question_id"] == fixture.status["question_id"]
    assert fixture.listing["notification_id"] == fixture.status["notification_id"]
    snapshot = fixture._snapshot_frame("full", [])
    assert len(snapshot["notifications"]) == 1
    assert "markdown" not in json.dumps([snapshot, fixture.listing])
    assert "markdown" not in json.dumps(fixture.ordinary_threads)


def test_status_is_exact_and_does_not_modify_the_reduced_view():
    fixture = scenario.PlanFixture({})
    frames = []

    async def capture(ws, frame):
        frames.append(frame)

    async def exercise():
        fixture._send = capture
        peer = object()
        fixture.clients[peer] = {"client_kind": "pentacle-mobile"}
        for qid in ("other", fixture.status["question_id"]):
            await fixture._dispatch(peer, dict(type="prompt.status", request_id="read", question_id=qid))
        await fixture._dispatch(peer, dict(type="prompt.list", request_id="list"))
        await fixture._dispatch(peer, dict(type="prompt.answer", request_id="unexpected"))

    asyncio.run(exercise())
    assert frames[0]["type"] == "prompt.status.error" and "markdown" not in json.dumps(frames[0])
    assert frames[1]["question"] == fixture.status
    assert frames[2]["questions"] == [fixture.listing] and "markdown" not in json.dumps(frames[2])
    assert fixture.writes == 1 and frames[3]["type"] == "prompt.answer.error"


def test_answer_requires_a_measured_move_from_outside_the_card_viewport():
    def trial(before, after):
        # All other checks passed, including a visible Approve option after Answer.
        sample = dict(scroll=157, table=145, back_delta=.5, draft=True, jump=True,
                      returned=True, large_text=True, status=True, identity=True, reconnect=True,
                      before_choice_y=440, after_choice_y=35, choice_height=48, viewport_height=420)
        proof = {place: dict(sample) for place in scenario.PLACES}
        proof["thread"].update(before_choice_y=before, after_choice_y=after)
        return scenario.complete(proof)

    assert trial(440, 35)
    assert not trial(35, 35)  # An already visible choice can survive a no-op.
    assert not trial(60, 35)  # A small layout change with the option visible.
    assert not trial(440, 450)  # The option must finish inside the viewport.


@pytest.mark.parametrize("read_id", ["thread-status-1", "plan-00000000-0000-4000-8000-000000000001"])
def test_background_or_repeated_reads_cannot_authorize_a_transition(monkeypatch, read_id):
    from types import SimpleNamespace

    previous = "plan-00000000-0000-4000-8000-000000000001"
    daemon = SimpleNamespace(reads=1, writes=0, status_reads=[previous])

    def tap(name):
        assert name == "questions-plan-answer"
        daemon.reads += 1
        daemon.status_reads.append(read_id)

    ui = SimpleNamespace(tap=tap, wait_absent=lambda _: True)
    times = iter(range(0, 1000, 2))
    monkeypatch.setattr(scenario, "time", SimpleNamespace(monotonic=lambda: next(times), sleep=lambda _: None))
    with pytest.raises(RuntimeError, match="status"):
        scenario.check_return(ui, daemon, "answer")


def test_new_reader_status_proves_a_transition():
    from types import SimpleNamespace

    daemon = SimpleNamespace(reads=1, writes=0, status_reads=["thread-status-1"])

    def tap(name):
        assert name == "questions-plan-answer"
        daemon.reads += 1
        daemon.status_reads.append("plan-00000000-0000-4000-8000-000000000002")

    scenario.check_return(SimpleNamespace(tap=tap, wait_absent=lambda _: True), daemon, "answer")


def listed(*rows):
    # Kind, identifier, words and frame as the device lists them: plain text has no identifier, scroll areas are absent.
    app = dict(type="Application", role="AXApplication", frame=dict(x=0, y=0, width=402, height=874))
    return [app] + [dict(type=kind, AXUniqueId=name, AXLabel=words, frame=dict(zip(("x", "y", "width", "height"), at)))
                    for kind, name, words, at in rows]


def card_page(shift=0):
    return listed(("Button", "questions-close", "Close questions", (335, 220, 34, 34)),
                  ("StaticText", None, "Approve the trail map?", (33, 288 - shift, 336, 24)),
                  ("Button", "questions-plan-open", "Read full plan, Trail map", (33, 659 - shift, 336, 45)),
                  ("GenericElement", "questions-option-1", "Approve", (33, 716 - shift, 336, 50)),
                  ("Button", "questions-skip", "Skip", (33, 611, 76, 44)),
                  ("Button", "assistant-tab-button", "ASSISTANT", (0, 803, 80, 37)))


def reader_page(left=0):
    return listed(("Button", "questions-plan-back", "Back", (14, 72, 40, 42)),
                  ("Heading", None, "Trail map", (14, 145, 374, 36)),
                  *(("StaticText", None, words, (14 + 170 * i - left, 199, 170, 48)) for i, words in enumerate(scenario.TABLE)),
                  ("Heading", None, "Section 1", (14, 760, 374, 30)),
                  ("Heading", None, "Section 2", (14, 770, 374, 30)),
                  ("Button", "assistant-tab-button", "ASSISTANT", (0, 803, 80, 37)))


def page(elements):
    from types import SimpleNamespace
    return SimpleNamespace(elements=lambda: elements)


def test_card_and_reader_are_measured_from_the_controls_the_device_lists():
    assert scenario.area(card_page(), "card") == dict(x=0, y=267, width=402, height=332)
    assert scenario.area(reader_page(), "reader") == dict(x=0, y=125, width=402, height=668)
    assert scenario.area(reader_page(), "table") == dict(x=14, y=199, width=374, height=48)
    with pytest.raises(RuntimeError, match="questions-plan-back"):
        scenario.area(card_page(), "reader")


def test_only_what_lies_wholly_in_its_area_counts_as_shown():
    title = ("StaticText", "Approve the trail map?")
    assert scenario.within(page(card_page()), title, "card")
    assert not scenario.within(page(card_page()), "questions-plan-open", "card")
    assert scenario.within(page(card_page(130)), "questions-plan-open", "card")
    assert not scenario.within(page(card_page(130)), "questions-option-1", "card")
    assert scenario.choice_position(page(card_page(130))) == (319, 50, 332)
    assert not scenario.within(page(reader_page()), ("StaticText", "Note"), "table")
    assert scenario.within(page(reader_page(816)), ("StaticText", "Note"), "table")
    assert scenario.headings(page(reader_page())) == {0: 145, 1: 760}
