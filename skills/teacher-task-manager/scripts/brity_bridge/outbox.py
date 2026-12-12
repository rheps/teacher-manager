"""Account-bound, write-ahead Brity registration delivery (SIGNIN-03, C7)."""
from __future__ import annotations

import hashlib
import json
import os
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from brity_bridge import account_sessions, component_lock, paths
from dataclasses import dataclass

from brity_bridge.message_operation import MessageOperationBusy, message_operation_lock
from brity_bridge.proposal_check import CheckedAction, distinct_event_keys, split_same_key_events

# The outbox is the only route to Google (P6): these types moved here from the removed gws module.
PERMISSION_FAILURE_DETAIL = "이 항목을 등록할 Google 권한을 확인해 주세요."
GENERAL_FAILURE_DETAIL = "Google에서 이 항목을 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요."
# REG-DUPKEY-01: a refusal is the server's own answer, not Google's. Only the cause that is known is said (C11).
INTENT_CONFLICT_CODE = "REGISTRATION_INTENT_CONFLICT"
INTENT_CONFLICT_DETAIL = "같은 날 같은 제목의 일정이 또 있어서 이 일정은 등록하지 못했어요."
REFUSED_DETAIL = "등록하지 못했어요. 원인은 확인하지 못했어요."
RESULT_RECORD_FAILURE_DETAIL = (
    "Google에 이미 만들었을 수 있으니 같은 메시지를 다시 누르지 말고 기록에서 확인해 주세요."
)


@dataclass
class ActionResult:
    action: CheckedAction
    status: str  # created | duplicate | failed
    google_id: str = ""
    detail: str = ""
    retry_allowed: bool = True
    # What the server told about the Drive files of a registered calendar item (DRIVE-ATT-01):
    # attached | unverified | dropped | not-added, and how many files its payload asked for. "" and 0 otherwise.
    attachment_state: str = ""
    attachment_count: int = 0
    # The Drive links in the payload that was handed over for this item. Kept in memory only, never saved.
    attachment_links: tuple = ()


@dataclass
class ExecutionReport:
    results: list

    def _by_status(self, status: str) -> list:
        return [result for result in self.results if result.status == status]

    @property
    def created(self) -> list:
        return self._by_status("created")

    @property
    def duplicates(self) -> list:
        return self._by_status("duplicate")

    @property
    def failures(self) -> list:
        return self._by_status("failed")

    @property
    def all_done(self) -> bool:
        return not self.failures

KST = timezone(timedelta(hours=9))
WAITING = "로그인하면 등록돼요"
UNKNOWN = "Google에 이미 만들었을 수 있으니 같은 메시지를 다시 누르지 말고 기록에서 확인해 주세요."
TERMINAL = {"created", "duplicate", "rejected", "refused", "unknown", "needs-decision", "not-registered"}
REGISTRATION_BATCH = 100  # registrations.js: applies to registration, removal and status reads
UNRESOLVED = frozenset({"unknown", "needs-decision", "in-progress"})
ATTACHMENT_STATES = frozenset({"attached", "unverified", "dropped", "not-added"})


def attachment_result(action, result) -> tuple[str, int]:
    """(state, count) of the Drive files of one registered calendar item, as the server answered it
    (DRIVE-ATT-01). action is the entry's own action, whose payload is the one that was handed over.
    ("", 0) when that payload asked for no file or the answer tells no state."""
    payload = action.get("payload") if isinstance(action, dict) else None
    files = payload.get("attachments") if isinstance(payload, dict) else None
    state = str(result.get("attachmentState") or "") if isinstance(result, dict) else ""
    if not isinstance(action, dict) or action.get("kind") != "calendar" or not isinstance(files, list) or not files:
        return "", 0
    if state not in ATTACHMENT_STATES or result.get("status") not in {"created", "duplicate"}:
        return "", 0
    return state, len(files)


def handed_links(action) -> tuple:
    """The Drive links of the payload that was handed over for one calendar item, () when it has none."""
    payload = action.get("payload") if isinstance(action, dict) else None
    files = payload.get("attachments") if isinstance(payload, dict) else None
    if not isinstance(action, dict) or action.get("kind") != "calendar" or not isinstance(files, list):
        return ()
    return tuple(str(item.get("fileUrl")) for item in files if isinstance(item, dict) and item.get("fileUrl"))


def attachment_fields(action, result) -> dict:
    """The same as fields of a saved result row; nothing at all for an item without a state."""
    state, count = attachment_result(action, result)
    return {"attachment_state": state, "attachment_count": count} if state else {}


def server_claim_key(subject_key, source_hash, action) -> str:
    """The server's claim id of one calendar or task action (registrations.js `one`: sha256 of the JSON list
    of subject, kind, target id, the note for a task, and the action key). Used only to ask the server about
    a registration whose answer did not arrive (REG-DUPKEY-01); the server never takes it as a write."""
    parts = [subject_key, action["kind"], action["googleTargetId"],
             *([source_hash] if action["kind"] == "task" else []), action["actionKey"]]
    return hashlib.sha256(json.dumps(parts, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()


def with_distinct_keys(entry):
    """REG-DUPKEY-01, for an entry saved before events of one note got keys of their own: the entry as it is
    read, with the later same-key events of another time under their own keys (proposal_check). Nothing is
    written here. Where the one saved answer of such a key is the conflict refusal, the server refused the
    later events and the answer for the first one was lost: the later ones take the refusal, and the first is
    not known (the teacher looks in Google; the claim the refusal names is the first one's)."""
    actions = entry.get("actions") if isinstance(entry, dict) else None
    if not isinstance(actions, list) or not all(isinstance(a, dict) and isinstance(a.get("actionKey"), str) for a in actions):
        return entry
    keys = distinct_event_keys((a.get("kind"), a["actionKey"], a.get("payload")) for a in actions)
    if keys == [a["actionKey"] for a in actions]:
        return entry
    results = [r for r in entry.get("results") or [] if isinstance(r, dict)]
    later: dict = {}
    for action, key in zip(actions, keys):
        if key != action["actionKey"]:
            later.setdefault(action["actionKey"], []).append(key)
    for old, news in later.items():
        index = next((i for i, r in enumerate(results) if r.get("actionKey") == old
                      and r.get("status") == "refused" and r.get("code") == INTENT_CONFLICT_CODE), None)
        if index is None:
            continue  # no answer yet, or another one: the later events simply have none of their own
        row = results[index]
        have = {r.get("actionKey") for r in results}
        results.extend({**row, "actionKey": new} for new in dict.fromkeys(news) if new not in have)
        results[index] = {k: v for k, v in row.items() if k != "code"} | {"status": "unknown"}
    return {**entry, "actions": [{**a, "actionKey": key} for a, key in zip(actions, keys)], "results": results}


def make_entry(account, subject_key, source_hash, actions, captured_at=None):
    stamp = captured_at or datetime.now(KST)
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=KST)
    stamp = stamp.astimezone(KST)
    return {"requestId": str(uuid.uuid4()), "email": account.casefold(), "subjectKey": subject_key,
            "schoolYear": stamp.year - (stamp.month < 3), "capture": {"sourceHash": source_hash,
            "capturedOn": stamp.date().isoformat(), "capturedAt": stamp.isoformat()},
            "actions": [{"actionKey": a.action_key, "kind": a.kind, "target": a.target,
                         "googleTargetId": a.google_id, "payload": a.payload} for a in actions],
            "results": [], "choice": None}


class Outbox:
    def __init__(self, folder):
        self.folder = Path(folder)
        self.directory = component_lock.prepare_direct_directory(self.folder / "brity-bridge" / "outbox")

    def entries(self):
        if not self.directory.exists():
            return []
        rows = []
        for path in self.directory.glob("*.json"):
            component_lock.prepare_direct_file_path(path)
            value = json.loads(path.read_text(encoding="utf-8"))
            if path.stem != value.get("capture", {}).get("sourceHash"):
                raise ValueError("Outbox identity invalid")
            rows.append(with_distinct_keys(value))
        return rows

    def entry(self, source_hash):
        """One message's entry, read by its own file name. None when the message has no entry."""
        source = str(source_hash or "")
        if len(source) != 64 or any(ch not in "0123456789abcdef" for ch in source):
            return None
        path = component_lock.prepare_direct_file_path(self.directory / (source + ".json"))
        try:
            value = json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return None
        if value.get("capture", {}).get("sourceHash") != source:
            raise ValueError("Outbox identity invalid")
        return with_distinct_keys(value)

    def save(self, entry):
        source = str(entry["capture"]["sourceHash"])
        if len(source) != 64 or any(ch not in "0123456789abcdef" for ch in source):
            raise ValueError("Outbox identity invalid")
        path = component_lock.prepare_direct_file_path(self.directory / (source + ".json"))
        component_lock.atomic_write_text_unique(path, json.dumps(entry, ensure_ascii=False, separators=(",", ":")))

    def enqueue(self, entry):
        old = next((row for row in self.entries() if row["capture"]["sourceHash"] == entry["capture"]["sourceHash"]), None)
        if old:
            if old["email"] != entry["email"]:
                raise ValueError("Outbox owner mismatch")
            return old  # Capture payloads, target IDs and original time stay fixed.
        self.save(entry)  # Write-ahead, including while signed out.
        return entry

    def drain(self, client, account, *, now=None, source_hash=None):
        clock = now or datetime.now(KST)
        answers = []
        if client is None or client.email.casefold() != account.casefold():
            return answers
        for entry in self.entries():
            if source_hash and entry["capture"]["sourceHash"] != source_hash:
                continue
            if entry["email"] != account.casefold() or (entry["subjectKey"] and entry["subjectKey"] != client.subject_key):
                continue
            if entry.get("choice") == "skip":
                continue
            if clock - datetime.fromisoformat(entry["capture"]["capturedAt"]) > timedelta(days=7) and entry.get("choice") != "send":
                continue
            if not entry["subjectKey"]:
                entry["subjectKey"] = client.subject_key
                self.save(entry)
            done = {r["actionKey"] for r in entry.get("results", []) if r["status"] in TERMINAL}
            pending = [a for a in entry["actions"] if a["actionKey"] not in done]
            if not pending:
                answers.append(entry)
                continue
            # Preserve the fixed entry. Only pending actions count against the server limit,
            # and the next batch never leaves until this batch's results are on disk.
            for offset in range(0, len(pending), REGISTRATION_BATCH):
                done = {r["actionKey"] for r in entry["results"] if r["status"] in TERMINAL}
                batch = [a for a in pending[offset:offset + REGISTRATION_BATCH] if a["actionKey"] not in done]
                if not batch:
                    continue
                # An unanswered Calendar or Tasks request may already have succeeded. Keep
                # a claim to check even across a crash, without marking the unasked tail.
                before = entry["results"]
                by_key = {r["actionKey"]: r for r in before}
                for action in batch:
                    if action["kind"] in {"calendar", "task"}:
                        key = action["actionKey"]
                        by_key[key] = {"actionKey": key, "status": "in-progress",
                                       "claimKey": server_claim_key(entry["subjectKey"], entry["capture"]["sourceHash"], action)}
                entry["results"] = list(by_key.values())
                if entry["results"] != before:
                    self.save(entry)
                reply = client.data_call("/v1/data/registrations", {"requestId": entry["requestId"],
                    "expected": {"subjectKey": entry["subjectKey"], "schoolYear": entry["schoolYear"]},
                    "capture": entry["capture"], "actions": batch})
                # Lost replies remain pending. Registration claims allow recovery reads, never a second insert.
                if not getattr(reply, "sent", True):
                    entry["results"] = before  # only this attempt proved unsent
                    self.save(entry)
                    break
                if reply.status == 200 and isinstance(reply.body, dict) and isinstance(reply.body.get("results"), list):
                    allowed = {a["actionKey"]: a for a in batch}
                    answered: dict = {}
                    for result in reply.body["results"]:
                        if (isinstance(result, dict) and isinstance(result.get("actionKey"), str)
                                and result["actionKey"] in allowed and isinstance(result.get("status"), str)
                                and result["status"] in TERMINAL | {"deferred", "in-progress"}):
                            answered.setdefault(result["actionKey"], []).append(result)
                    for key, rows in answered.items():
                        # REG-DUPKEY-01: answers of one key that do not agree are not laid over each other. Which
                        # of them is this item's is not known: the key waits for the teacher (unknown, C7).
                        if all((row["status"], row.get("googleId", "")) == (rows[0]["status"], rows[0].get("googleId", "")) for row in rows):
                            by_key[key] = rows[0]
                        else:
                            named = next((row.get("claimKey") for row in rows if row.get("claimKey")), "")
                            by_key[key] = {"actionKey": key, "status": "unknown",
                                           "claimKey": named or server_claim_key(entry["subjectKey"], entry["capture"]["sourceHash"], allowed[key]),
                                           **{name: rows[-1][name] for name in ("at", "updatedBy") if name in rows[-1]}}
                    entry["results"] = list(by_key.values())
                    self.save(entry)
                    if set(answered) != set(allowed) or any(by_key[k]["status"] in UNRESOLVED for k in answered):
                        break
                else:
                    break
            answers.append(entry)
        return answers


def helper_for_folder(folder):
    from dashboard import server_session
    state = account_sessions.read_state(folder)
    if state.get("phase") != "active":
        return None
    parent = server_session.ServerSessionClient(server_session.server_base_url(os.environ), server_session.open_store(folder))
    if not parent.restore(state.get("account")):
        return None
    return parent.helper_client()


def execute(folder, actions, history, source_hash, captured_at=None, client=None):
    state = account_sessions.read_state(folder)
    actions = split_same_key_events(list(actions))  # REG-DUPKEY-01: rows saved before the keys were split
    history.require_usable(source_hash, (a.action_key for a in actions))
    known = history.completed_keys(source_hash)
    account = state.get("account") or state.get("settings_owner") or ""
    if not account:
        return ExecutionReport([ActionResult(a, "failed", "", WAITING, retry_allowed=False) for a in actions])
    owner = account_sessions._marker_subject_key(Path(folder), account)
    box = Outbox(folder)
    # A note whose registration another PC of the account made has no entry and no duplicate mark here
    # (note_restore rule 4). Before this PC hands anything over for it, the server is read for what is registered
    # (note_restore.handover_refusal): a failed read, an unfinished registration elsewhere, removed items or other
    # items than the registered ones end here, before an entry is made and with nothing sent (C7).
    if box.entry(source_hash) is None:
        from brity_bridge import note_files, note_restore

        try:
            refusal = (note_restore.handover_refusal(folder, source_hash, [(a.kind, a.action_key) for a in actions], client)
                       if note_restore.elsewhere(folder, source_hash) else "")
        except Exception:  # noqa: BLE001 - not known whether it may go: it does not go
            refusal = note_restore.CODE_CHECK_FAILED
        if refusal:
            detail = note_files.text(refusal) or WAITING
            return ExecutionReport([ActionResult(a, "failed", "", detail, retry_allowed=False) for a in actions])
    with component_lock.exclusive_file_lock(Path(folder) / ".brity-outbox.lock", timeout=10):
        entry = box.enqueue(make_entry(account, owner, source_hash, actions, captured_at))
        if known:
            recorded = (history.entry(source_hash) or {}).get("actions", {})
            done = {r["actionKey"] for r in entry["results"]}
            for a in actions:
                if a.action_key in known and a.action_key not in done:
                    entry["results"].append({"actionKey": a.action_key, "status": "duplicate", "googleId": recorded[a.action_key].get("google_id", "")})
            box.save(entry)
        try:
            client = client or helper_for_folder(folder)
            box.drain(client, account, source_hash=source_hash)
            entry = next(row for row in box.entries() if row["capture"]["sourceHash"] == source_hash)
        except (OSError, ValueError, account_sessions.AccountSessionError):
            pass  # Durable entry remains. Never fall back to gws or another account.
    by_key = {r["actionKey"]: r for r in entry["results"]}
    handed = {a["actionKey"]: a for a in entry["actions"]}  # the payloads that were handed over, fixed at the first enqueue
    results = []
    for action in actions:
        result = by_key.get(action.action_key, {}); status = result.get("status", "deferred")
        if status in {"created", "duplicate"}:
            if result.get("googleId") or action.kind == "notice":
                history.record_action(source_hash, action.action_key, action.kind, result.get("googleId", "")); history.save()
            files, count = attachment_result(handed.get(action.action_key), result)
            results.append(ActionResult(action, status, result.get("googleId", ""), attachment_state=files, attachment_count=count,
                                        attachment_links=handed_links(handed.get(action.action_key))))
        else:
            detail = UNKNOWN if status in {"unknown", "needs-decision"} else PERMISSION_FAILURE_DETAIL if result.get("code") == "GOOGLE_PERMISSION_REQUIRED" else GENERAL_FAILURE_DETAIL if status == "rejected" else INTENT_CONFLICT_DETAIL if status == "refused" and result.get("code") == INTENT_CONFLICT_CODE else REFUSED_DETAIL if status == "refused" else WAITING
            results.append(ActionResult(action, "failed", result.get("googleId", ""), detail, retry_allowed=False))
    return ExecutionReport(results)


def drain_active(root):
    with account_sessions.work(root) as state:
        folder = account_sessions.active_config_dir(root, state)
        with component_lock.exclusive_file_lock(folder / ".brity-outbox.lock", timeout=1):
            rows = Outbox(folder).drain(helper_for_folder(folder), state.get("account", ""))
            from brity_bridge.history import HistoryStore
            from brity_bridge import message_archive
            history = HistoryStore(paths.history_path(folder))
            for entry in rows:
                actions = {a["actionKey"]: a for a in entry["actions"]}
                for result in entry["results"]:
                    if result["status"] in {"created", "duplicate"} and (result.get("googleId") or actions[result["actionKey"]]["kind"] == "notice"):
                        history.record_action(entry["capture"]["sourceHash"], result["actionKey"], actions[result["actionKey"]]["kind"], result.get("googleId", ""))
                history.save()
                complete = len(entry["results"]) == len(actions) and all(r["status"] in {"created", "duplicate"} for r in entry["results"])
                state_dir, source_hash = paths.bridge_state_dir(folder), entry["capture"]["sourceHash"]
                stage = "google_complete" if complete else "google_partial"
                google_results = [{
                    "action_key": r["actionKey"], "kind": actions[r["actionKey"]]["kind"], "target": actions[r["actionKey"]]["target"],
                    "google_id": r.get("googleId", ""), "status": r["status"], "detail": "",
                    **attachment_fields(actions[r["actionKey"]], r),
                } for r in entry["results"]]
                # DUP-LAYOUT-01 (record write race, 2026-11-26): this runs every minute for every finished
                # message. Nothing is written when the checkpoint already says it, and a write takes the
                # message's own lock, the one the 종합 정리 save holds, so neither loses the other's change.
                recovery = message_archive.recovery_state(state_dir, source_hash)
                if recovery.get("stage") == stage and recovery.get("google_results") == google_results:
                    continue
                try:
                    with message_operation_lock(state_dir, source_hash, timeout=1):
                        message_archive.save_recovery_stage(state_dir, source_hash, stage, google_results=google_results)
                except MessageOperationBusy:
                    pass  # the message is being saved now: the next minute writes it
            return rows


def read_entry(folder, source_hash):
    """The saved entry of one message. The board reads only this file, never the whole folder."""
    return Outbox(folder).entry(source_hash)


def entry_state(entry):
    """What one saved entry says now, for the screen. No file access."""
    results = {r["actionKey"]: r for r in entry["results"]}
    pending = any(results.get(a["actionKey"], {}).get("status", "deferred") not in TERMINAL for a in entry["actions"])
    old = pending and datetime.now(KST) - datetime.fromisoformat(entry["capture"]["capturedAt"]) > timedelta(days=7) and entry.get("choice") is None
    return {"old": old, "skipped": entry.get("choice") == "skip", "actions": [{
        "key": a["actionKey"], "kind": a["kind"], "target": a["target"],
        "title": a["payload"].get("summary") or a["payload"].get("title") or a["payload"].get("content", ""),
        "status": results.get(a["actionKey"], {}).get("status", "deferred"),
        "code": results.get(a["actionKey"], {}).get("code", ""),
        "at": results.get(a["actionKey"], {}).get("at", ""), "device": results.get(a["actionKey"], {}).get("updatedBy", {}).get("deviceLabel", ""),
        **attachment_fields(a, results.get(a["actionKey"], {})),
    } for a in entry["actions"]]}


def _check_before_skip(folder, entry):
    """A skip cancels only unsent work. Check unanswered claims without a registration request.
    If any are still open the old prompt stays available for another check."""
    checking = [row for row in entry["results"] if row["status"] == "in-progress"]
    if not checking:
        return True
    client = helper_for_folder(folder)
    if not client or client.email.casefold() != entry["email"] or client.subject_key != entry["subjectKey"]:
        return False
    actions = {a["actionKey"]: a for a in entry["actions"]}
    for offset in range(0, len(checking), REGISTRATION_BATCH):
        group = checking[offset:offset + REGISTRATION_BATCH]
        keys = [server_claim_key(entry["subjectKey"], entry["capture"]["sourceHash"], actions[r["actionKey"]])
                for r in group]
        reply = client.data_call("/v1/data/registrations", {"status": keys})
        if reply.status != 200 or not isinstance(reply.body, dict) or not isinstance(reply.body.get("claims"), list):
            return False
        rows = reply.body["claims"]
        claims = {r["claimKey"]: r for r in rows if isinstance(r, dict) and isinstance(r.get("claimKey"), str)}
        if len(claims) != len(rows) or set(claims) != set(keys):
            return False
        for result, key in zip(group, keys):
            claim = claims[key]
            if (claim.get("phase") == "CONFIRMED_RESULT" and isinstance(claim.get("googleId"), str)
                    and claim["googleId"]):
                result.update(status="duplicate", claimKey=key, googleId=claim["googleId"])
            elif claim.get("phase") == "CONFIRMED_REJECTED":
                choice = (claim.get("resolution") or {}).get("choice")
                result.update(status="not-registered" if choice == "not-registered" else "rejected", claimKey=key)
            else:
                return False
    return True


def decide(folder, source_hash, action_key, choice):
    with component_lock.exclusive_file_lock(Path(folder) / ".brity-outbox.lock", timeout=10):
        box = Outbox(folder)
        entry = next(e for e in box.entries() if e["capture"]["sourceHash"] == source_hash)
        state = account_sessions.read_state(folder)
        if entry["email"] != state.get("account", "").casefold():
            raise account_sessions.AccountSessionError()
        if choice in {"send", "skip"}:
            if not entry_state(entry)["old"]:
                return {"status": "deferred"}  # a stale prompt cannot reverse a newer decision
            if choice == "skip" and not _check_before_skip(folder, entry):
                return {"status": "deferred"}
            entry["choice"] = choice
            box.save(entry)
            if choice == "send":
                box.drain(helper_for_folder(folder), state["account"], source_hash=source_hash)
            return {"status": "applied"}
        client = helper_for_folder(folder)
        if client is None or (entry["subjectKey"] and entry["subjectKey"] != client.subject_key):
            return {"status": "deferred"}
        result = next(r for r in entry["results"] if r["actionKey"] == action_key)
        claim_key = result["claimKey"]
        if choice == "retry" and result["status"] in {"not-registered", "rejected"}:
            action = next(a for a in entry["actions"] if a["actionKey"] == action_key)
            response = client.data_call("/v1/data/registrations", {"requestId": entry["requestId"], "retryClaim": claim_key,
                "expected": {"subjectKey": client.subject_key, "schoolYear": entry["schoolYear"]}, "capture": entry["capture"], "actions": [action]})
            if response.status == 200 and response.body.get("results"):
                result.update(response.body["results"][0])
            else:
                result["status"] = "unknown"  # Lost retry answer is held, never automatically inserted.
            box.save(entry)
            return {"status": result["status"]}
        if choice not in {"confirmed", "not-registered"} or result["status"] not in {"unknown", "needs-decision"}:
            raise ValueError("Outbox choice invalid")
        observed = client.data_call("/v1/data/registrations", {"status": [claim_key]})
        if observed.status != 200 or not observed.body.get("claims"):
            return {"status": "deferred"}
        claim = observed.body["claims"][0]
        if claim["phase"] in {"CONFIRMED_RESULT", "CONFIRMED_REJECTED"}:
            result["status"] = "duplicate" if claim["phase"] == "CONFIRMED_RESULT" else "not-registered" if (claim.get("resolution") or {}).get("choice") == "not-registered" else "rejected"
            result["googleId"] = claim.get("googleId", "")
            # The status read does not say whose files a kept attachment state is about, so an item settled
            # here takes none and shows no attachment line (DRIVE-ATT-01).
            result.pop("attachmentState", None)
            box.save(entry)
            return {"status": "applied"}
        response = client.data_call("/v1/data/registrations", {"decide": {"claimKey": claim_key, "updatedAt": claim["updatedAt"], "choice": choice}})
        if response.status == 200:
            result["status"] = "duplicate" if choice == "confirmed" else "not-registered"
            result["googleId"] = claim.get("googleId", "")
            result.pop("attachmentState", None)  # as above: never taken from the status read
            box.save(entry)
        return {"status": "applied" if response.status == 200 else "deferred"}
