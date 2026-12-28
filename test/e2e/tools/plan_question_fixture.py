"""One synthetic decision served solely to the plan-reader simulator scenario."""
from __future__ import annotations

import copy
import hashlib
import json
from argparse import Namespace
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .mock_v2_daemon import MockDaemon
from ..scenarios import thread_status_navigation as nav


def plan_text():
    data = (Path(__file__).resolve().parents[3] / "tests/fixtures/plan_fixtures_v1.json").read_bytes()
    if hashlib.sha256(data).hexdigest() != "78f4f333c7bf03cb7dc2e8f6d52f8f40d22614f299e4d49164ef2ea8b7a4407d":
        raise ValueError("plan fixture mismatch")
    spec = json.loads(data)
    examples = spec["examples"]
    # A wide table near the beginning, followed by enough text to scroll in portrait.
    extra = "\n\n".join(f"## Section {i}\n\nCheck **trail** labels and the printed map." for i in range(1, 14))
    return spec["first"], "# Trail map\n\n" + examples["wide"]["markdown"] + "\n" + extra + "\n\nEnd of map.\n"


class PlanFixture(MockDaemon):
    def __init__(self, config):
        super().__init__(Namespace(host="mock-host", recent_limit=500, credential_registry=None))
        self.writes = self.reads = 0
        self.status_reads = []
        self.hellos = 0
        self.status, self.markdown = plan_text()
        self.revision = hashlib.sha256(self.markdown.encode()).hexdigest()
        qid, nid = self.status["question_id"], self.status["notification_id"]
        now = datetime.now(timezone.utc).replace(microsecond=0)
        created = now.isoformat().replace("+00:00", "Z")
        self.status.update(producer_stream_id=nav.STREAM, producer_session_generation=nav.GENERATION,
                           schema_version=1, current_thread_id=nav.NATIVE_ID, created_at=created,
                           updated_at=created, answered_at=None)
        envelope = self.status["envelope"]
        envelope.update(question_id=qid, producer_stream_id=nav.STREAM, state="open", created_at=created)
        # Enough words above the plan row to scroll every choice out of the card.
        envelope["body"] += "".join(f"\n\nStop {i}. Compare the printed sign with the map." for i in range(1, 13))
        envelope["card"]["plan"] = {"revision": self.revision, "markdown": self.markdown}
        self.listing = copy.deepcopy(self.status)
        reduced = self.listing["envelope"]
        del reduced["card"]["plan"]["markdown"]
        seed = nav.fixture(config)
        home = seed["sessions"][-1]["stream_id"]
        for row in seed["sessions"]:
            self.session_summaries[row["stream_id"]] = row
        for event in seed["events"]:
            self._append_recent(event)
        self._append_recent({**seed["events"][0], "stream_id": home, "session_id": home, "provider": "composite",
                             "host": home.split(":")[0], "session_name": home.split(":")[1],
                             "request_id": "trail-map-input", "text": "Check the map.", "timestamp": created})
        thread = seed["ordinary_threads"][nav.NATIVE_ID]
        for part in ("overview", "show"):
            thread[part].update(waiting=True, rolling={"question_ids": [qid]})
        self.ordinary_threads[nav.NATIVE_ID] = thread
        self.notifications[nid] = dict(
            notification_id=nid, created_at=created, updated_at=created, state="open", severity="info",
            producer="agent_question.v1", answer_to_stream_id=nav.STREAM, surfaced_to_stream_id=home,
            title=reduced["title"], body=reduced["body"], question=reduced, resolution=None, dedup_key=qid,
            ttl_seconds=3600, expires_at=(now + timedelta(hours=1)).isoformat().replace("+00:00", "Z"),
            actions=[{"kind": "yes_no", "action_id": "a0"}],
        )

    async def _dispatch(self, ws, msg):
        kind = msg.get("type")
        if kind == "hello":
            if msg.get("client") != "pentacle-mobile":
                await ws.close()
                return
            self.hellos += 1
            return await super()._dispatch(ws, msg)
        if self.clients[ws].get("client_kind") != "pentacle-mobile":
            return
        request = msg.get("request_id")
        if kind == "prompt.list" and request:
            return await self._send(ws, dict(type="prompt.list.ok", request_id=request,
                                             ok=True, questions=[self.listing]))
        if kind == "prompt.status":
            if (request and msg.get("question_id") == self.status["question_id"]
                    and msg.get("notification_id", self.status["notification_id"]) == self.status["notification_id"]):
                self.reads += 1
                self.status_reads.append(str(request))
                return await self._send(ws, dict(type="prompt.status.ok", request_id=request,
                                                 ok=True, question=self.status))
            return await self._send(ws, dict(type="prompt.status.error", request_id=request,
                                             ok=False, error_code="not_found"))
        if kind in ("prompt.answer", "send", "notification.resolve", "prompt.submit", "notification.respond"):
            self.writes += 1
            return await self._send(ws, dict(type=kind + ".error", request_id=request,
                                             ok=False, error_code="read_only"))
        if kind in {"ping", "daemon.stats", "request_stream_events", "thread.read", "notification.list",
                    "thread_ledger.thread.list", "thread_ledger.thread.show", "thread_ledger.thread.status",
                    "thread_ledger.timeline"}:
            return await super()._dispatch(ws, msg)
        if request:
            # An unanswered request ends the connection after a minute.
            return await self._send(ws, dict(type=kind + ".error", request_id=request,
                                             ok=False, error_code="unsupported"))
