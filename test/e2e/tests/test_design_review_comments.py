from __future__ import annotations

import json

from e2e.scenarios import design_review_comments as scenario

TOOLS = {key: json.dumps(["fixture-tool"]) for key in
         ("design_seed_command", "design_operator_add_command", "design_asker_readback_command", "design_answer_readback_command")}


def test_needs_a_loopback_candidate_daemon_and_the_service_fixture_tools():
    for invalid in ("", "wss://example.test/ws", "ws://127.0.0.1:4567/other", "ws://user@127.0.0.1:1234"):
        assert scenario.preflight({"ws_url": invalid, **TOOLS})
    assert scenario.preflight({"ws_url": "ws://127.0.0.1:4567", **TOOLS}) is None
    missing = scenario.preflight({"ws_url": "ws://127.0.0.1:4567"})
    assert missing and all(key in missing for key in TOOLS)
    assert scenario.actions({}) == ["autoaccept_biometric"]
    assert scenario.params({"ws_url": "ws://127.0.0.1:4567"}) == {"ws_url": "ws://127.0.0.1:4567"}


def test_finds_delete_targets_in_screen_order():
    snapshot = [{"AXIdentifier": "design-comment-delete-b"}, {"AXUniqueId": "design-comment-delete-a"}, {"AXIdentifier": "other"}]
    assert scenario.ids(snapshot, "design-comment-delete-") == ["design-comment-delete-b", "design-comment-delete-a"]


def test_fixture_tools_are_called_with_their_arguments_and_must_print_json(monkeypatch):
    calls = []

    class Done:
        returncode, stdout, stderr = 0, '{"ok": true}', ""

    def run(argv, **_kwargs):
        calls.append(argv)
        return Done()

    monkeypatch.setattr(scenario.subprocess, "run", run)
    config = {**TOOLS, "trace": lambda *_args: None}
    assert scenario.operator_add(config, "Hello") == {"ok": True}
    assert scenario.asker_readback(config, "design-review-q-1") == {"ok": True}
    assert calls == [["fixture-tool", "--whole", "--body", "Hello"], ["fixture-tool", "design-review-q-1"]]


def test_refuses_a_seed_without_an_open_comment_store(monkeypatch):
    class Done:
        returncode, stdout, stderr = 0, '{"asset_id": "design-review-q-1", "screens": [], "proof": null}', ""

    monkeypatch.setattr(scenario.subprocess, "run", lambda *_args, **_kwargs: Done())
    try:
        scenario.seed_review({**TOOLS, "trace": lambda *_args: None})
    except RuntimeError as error:
        assert "no open comment store" in str(error)
    else:
        raise AssertionError("an unproven seed must stop the run")


def test_only_a_stored_feedback_result_counts_as_sent():
    assert scenario.stored_feedback([{"AXLabel": "Feedback sent"}, {"AXLabel": "Review has been told."}])
    assert not scenario.stored_feedback([{"AXLabel": "Sending…"}])
    assert not scenario.stored_feedback([{"AXLabel": "Send feedback"}, {"AXLabel": "2"}])


def test_the_answer_must_be_recorded_as_feedback_with_the_count_and_no_selection():
    good = {"question_id": "q-1", "state": "answered", "selections": [], "custom_text": "2 comments"}
    assert scenario.answer_recorded(good, "q-1", "2 comments")
    # Controls: comments exist but the answer was refused, never recorded, approved or miscounted.
    for bad in ({**good, "state": "open"}, {}, None, {**good, "selections": ["approve"]}, {**good, "custom_text": "1 comment"},
                {**good, "question_id": "q-2"}):
        assert not scenario.answer_recorded(bad, "q-1", "2 comments")
