"""Notes handled on another PC of the same Google account: taking their records from Google Drive, and writing
this PC's own (design: docs/superpowers/specs/2026-12-06-account-settings-and-notes-sync-design.en.md §3).

Every handled note has a Drive folder (DRIVE-NOTE-FOLDER-01). note_drive.write_record() puts the note itself there
as tm-note.json; this module lists those records, takes the ones this PC does not have (or has an older copy of)
and writes the ones this PC has newer. A note taken from Drive becomes an ordinary local note: a message file,
its rows in captures.jsonl and its Drive links. The board and the message window read it with the same code.

THE RULES (settled before the code; C6, C7, C8)

1. What "newer" means. A record carries `rev` (a whole number that only grows) and `digest` (of its content). This
   PC keeps, per note, in state/note-drive/<note>.json under "record": `rev` and `remote` (the revision and digest
   of the record in Drive when this PC last wrote or took it) and `digest` (the digest of this PC's own copy at
   that moment). This PC's copy is CHANGED ("dirty") when its content digest now differs from that `digest`. It is
   computed, not a flag someone has to set, so a change by any writer of the note (a press, a 요약정리, a
   registration result, a decision) counts without that writer knowing of records.
   - Drive has a higher rev (or the same rev written by another PC) and this PC's copy is not changed: TAKE it.
   - This PC's copy is changed: WRITE it as rev = max(Drive's rev, this PC's rev) + 1. When Drive's record was
     changed by another PC meanwhile, this is the conflict of §3.9: this PC keeps its own copy and says so in the
     log (`record ... conflict kept=local`); the other PC takes it at its next pass.
   - Same rev, same writer, not changed: nothing is sent.
   - Drive has a lower rev than this PC wrote and this PC's copy is not changed: this PC writes its copy again.
   A copy this PC has changed is therefore never replaced by a record from Drive, older or newer (a local change
   that was not sent is not lost); and a note this PC handled itself is never replaced by an older record.

2. captures.jsonl stays append-only. The rows of a taken note are appended at the end, as they are in the record,
   each with the mark `"synced": {"rev": n}`. A row is appended only when no row of that note already in the file
   has the same content (note_drive.row_identity: the row without the mark), so taking a record again, or a newer
   revision that repeats the old rows, adds no row twice. No row is ever rewritten or removed.

3. Order (BOARD-COLS-02: a note keeps the place of its first handling). Rows appended today can belong to a note
   handled last week. So a file that holds at least one marked row is read in the order of the rows' own `when`
   (capture_store._capture_rows; stable, equal times keep file order): the board, 처리 기록 and every other reader
   then see the rows as one PC would have written them. A file without a marked row is read exactly as before.

4. What is NOT made on the PC that takes a note: no outbox entry, no history (duplicate) mark, no notice-sent
   record. The record's settled registration entry is kept beside the Drive links (state/note-drive/<note>.json,
   "record"."outbox") and read for display only: this PC never sent it, so no file here says it did (C7).
   Such a note (taken from another PC, no registration entry of this PC's own) is "elsewhere" for everything that
   removes or registers: [AI로 처음부터 다시 등록], [통합] and a hotkey press. These work here only after the
   server told, in this very moment, what is registered for the note (register_gate, the rule above its code):
   the server removes and deduplicates by claim, so this PC needs no Google ID and no copied entry.

5. Accounts. The pass runs for the signed-in account only, into that account's own folder; a message file of
   another account is never written over, and a record is taken only from the list the server gives this session.

6. A read that failed is never an empty answer: a failed list, a deferred or unanswered record read or write
   ends the pass until the next start of the helper or the next sign-in. Nothing is retried by itself.

Attachment bytes are not fetched here. A taken note has no `attachment_dir` and no `local_attachment_names`; its
files open from Drive (capture_view.attachment_open_target). The record's "drive"."files" (name, key, size) is
what a later download needs; the place to set the two fields then is note_files (W12), under the message lock.
"""
from __future__ import annotations

import json
import os
import time
from datetime import datetime
from pathlib import Path

from brity_bridge import atomic_io, capture_store, message_archive, note_drive, paths
from brity_bridge.message_operation import MessageOperationBusy, message_operation_lock

FIRST_WAIT = 60.0          # after the helper's start (the folder backfill starts at 45 s and goes first)
POLL = 30.0                # how often sign-in and idleness are looked at
LIST_PAUSE = 2.2           # between two pages of the list (under 30 requests a minute)
VIEW_UPLOADS_PER_PASS = 10  # PHONE-STAGES-01: records sent again for the phone's screen text alone, a sweep
SWEEP_EVERY = 300.0        # how often this PC's own changed notes are looked for after the pass (local files only)
FRESH = note_drive.BACKFILL_FRESH
MAX_LIST_PAGES = 200       # 20,000 records
SYNCED_FIELD = capture_store.SYNCED_FIELD

# Strings the dashboard draws come from the string catalogue of the design (§5.4, Korean through the Papago
# workflow, W9). This module hands out codes; note_files.text(code) is the sentence.
CODE_REGISTER_ELSEWHERE = "NOTE_REGISTER_ELSEWHERE"     # cannot be done from this PC (old claims, old server)
CODE_UNSETTLED_ELSEWHERE = "NOTE_UNSETTLED_ELSEWHERE"   # a registration or removal of the note is not finished
CODE_CHECK_FAILED = "NOTE_CHECK_FAILED"                 # the server could not be read: nothing is known
CODE_CHECKING = "NOTE_CHECKING_LINE"                    # not read yet in this process: the screen asks for the check
CODE_MERGED_ELSEWHERE = "NOTE_MERGED_ELSEWHERE"         # its items were removed again (a merge took them)
CODE_REGISTERED_DIFFERENTLY = "NOTE_REGISTERED_DIFFERENTLY"   # registered elsewhere with other items than this run made
CODE_HANDLED_ELSEWHERE = "NOTE_HANDLED_ELSEWHERE"       # a hotkey press on a note another PC registered: nothing is done again
ACTIONS_ROUTE = "/v1/data/registrations/note-actions"
ACTIONS_FEATURE = "registration-note-actions"
ACTIONS_SECONDS = 60.0
ACTIONS_BATCH = 20
GATE_FRESH = 300.0         # how long one answer enables a button on the screen (the operation itself asks again)
SETTLED_STATES = frozenset({"registered", "removed", "not-registered", "rejected"})


def _text(value) -> str:
    return str(value or "")


def _log(config_dir, ok: bool, source_hash: str, detail: str) -> None:
    note_drive._log(config_dir, ok, source_hash, f"restore {detail}")


# ---------- the pass's own small file ----------

def state_path(config_dir) -> Path:
    return paths.bridge_state_dir(Path(config_dir)) / "note-restore.json"


def _state_read(config_dir) -> dict:
    try:
        value = json.loads(state_path(config_dir).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


def _state_write(config_dir, value: dict) -> None:
    try:
        path = state_path(config_dir)
        path.parent.mkdir(parents=True, exist_ok=True)
        atomic_io.atomic_write_text(path, json.dumps(value, ensure_ascii=False, indent=1))
    except (OSError, ValueError, TypeError):
        pass  # the board then says nothing of the pass; the pass itself goes on


def place(config_dir) -> dict:
    """The Home list's part: {"state": "running", "done": n, "left": m} only while a pass is really going (its file
    is fresh and the helper that wrote it lives), else {"state": ""} (C6: no stale progress)."""
    from brity_bridge import reregister

    found = _state_read(config_dir).get("pass")
    if not isinstance(found, dict) or found.get("state") != "running":
        return {"state": ""}
    at = found.get("at") if isinstance(found.get("at"), (int, float)) else 0.0
    if time.time() - at > FRESH or not reregister._pid_alive(found.get("pid")):
        return {"state": ""}
    return {"state": "running", "done": int(found.get("done") or 0), "left": int(found.get("left") or 0)}


# ---------- what the message window and the board are told about one note ----------

def _own_entry(config_dir, source_hash: str) -> bool:
    from brity_bridge import outbox

    try:
        return outbox.read_entry(config_dir, source_hash) is not None
    except Exception:  # noqa: BLE001 - an entry that is there but cannot be read: this PC has one
        return True


def note_info(config_dir, source_hash: str) -> dict:
    """{"adopted", "foreign", "rev", "here", "updated_at", "register_here", "outbox", "gate"} for one note.
    adopted: this PC took the note from Drive (it did not handle it first). foreign: this PC took a revision of
    the note that another PC wrote (an adopted note, or its own note that another PC changed). here: the newest
    revision this PC knows was written by this PC. register_here: the note's registration is this PC's own to
    change by its ordinary rules (it holds the registration entry itself, or no other PC ever wrote the note).
    outbox: the settled entry the record carried, for display, when this PC has none of its own. gate: for a note
    that is not register_here, what the last read of the server in this process allows (cached_gate)."""
    state = note_drive.record_state(config_dir, source_hash)
    adopted = state.get("adopted") is True
    foreign = adopted or bool(_text(state.get("updated")))
    kept = state.get("outbox") if isinstance(state.get("outbox"), dict) and state["outbox"].get("settled") is True else None
    register_here = not foreign or _own_entry(config_dir, source_hash)
    return {"adopted": adopted, "foreign": foreign, "rev": state.get("rev") if isinstance(state.get("rev"), int) else 0,
            "here": bool(state.get("writer")) and state.get("writer") == note_drive.device_id(config_dir),
            "updated_at": _text(state.get("updated")), "register_here": register_here,
            "outbox": kept if not register_here else None,
            "gate": {"state": "here", "code": ""} if register_here else cached_gate(config_dir, source_hash)}


def display_entry(info: dict, source_hash: str) -> dict | None:
    """The registration entry another PC settled, in the shape outbox.entry_state() reads, or None. Display only:
    it is never written to this PC's outbox and nothing is sent from it."""
    kept = info.get("outbox") if isinstance(info, dict) else None
    if not isinstance(kept, dict):
        return None
    capture, actions, results = kept.get("capture"), kept.get("actions"), kept.get("results")
    if (not isinstance(capture, dict) or capture.get("sourceHash") != source_hash or not isinstance(capture.get("capturedAt"), str)
            or not isinstance(actions, list) or not isinstance(results, list)):
        return None
    if not all(isinstance(action, dict) and isinstance(action.get("actionKey"), str) and isinstance(action.get("payload"), dict)
               and isinstance(action.get("kind"), str) and "target" in action for action in actions):
        return None
    if not all(isinstance(result, dict) and isinstance(result.get("actionKey"), str) and isinstance(result.get("status"), str)
               for result in results):
        return None
    return {"capture": capture, "actions": actions, "results": results, "choice": kept.get("choice"),
            "requestId": kept.get("requestId"), "schoolYear": kept.get("schoolYear")}


# ---------- registering and removing for a note whose registration another PC made (W13) ----------
#
# THE RULE (C6, C7, C8). An "elsewhere" note (rule 4 at the top) has no registration entry on this PC. Before this
# PC removes or registers anything for it, the server is asked what is registered for the note
# (POST /v1/data/registrations/note-actions: the note's Calendar and Tasks claims and where each stands; Google is
# not asked, nothing is written). The answer of that one read decides:
#   - the read failed, was not answered or has a shape this version does not know: NOTE_CHECK_FAILED. Nothing is
#     known, which is never "nothing is registered".
#   - the server has no such route (an older server), or a registered claim has no action key (made before the
#     server kept them: it cannot be named for a removal): NOTE_REGISTER_ELSEWHERE.
#   - a claim is unknown, needs-decision, in-progress or not-started, or the removal of a registered claim was
#     started and not closed: NOTE_UNSETTLED_ELSEWHERE.
#   - the record this PC took says the other PC still holds a registration entry that is not settled (actions that
#     wait in that PC's queue reach the server later; the server cannot know of them): NOTE_UNSETTLED_ELSEWHERE.
#     A record that does not tell whether such an entry exists is read the same way.
#   - a merged note whose removals are not all done (its own saved rows): NOTE_UNSETTLED_ELSEWHERE.
#   - otherwise the gate is open, and it carries the listed claims. A merge removes exactly the claims listed as
#     registered, named by the kind, action key and target the first PC sent (the server finds the Google item
#     from its claim; this PC never sends or invents a Google ID).
# Nothing is copied into this PC's outbox, history or notice records for that: those say what THIS PC sent.
_gates: dict = {}
_feature_sets: dict = {}


def _features(config_dir, client) -> set | None:
    """The server's feature list (from /v1/me), None when it could not be read."""
    key = (str(config_dir), _text(getattr(client, "email", "")))
    known = _feature_sets.get(key)
    if known and time.monotonic() - known[0] < note_drive.FEATURES_FRESH:
        return known[1]
    try:
        answer = client.data_call("/v1/me", deadline=time.monotonic() + 20.0)
        body = getattr(answer, "body", None)
        if getattr(answer, "status", 0) != 200 or not isinstance(body, dict) or not isinstance(body.get("features"), list):
            return None
        found = {_text(item) for item in body["features"]}
    except Exception:  # noqa: BLE001
        return None
    _feature_sets[key] = (time.monotonic(), found)
    return found


def elsewhere(config_dir, source_hash: str) -> bool:
    """Whether the note's registration was made on another PC as far as this PC's files tell (rule 4)."""
    state = note_drive.record_state(config_dir, source_hash)
    if not (state.get("adopted") is True or _text(state.get("updated"))):
        return False
    return not _own_entry(config_dir, source_hash)


def _action_rows(value) -> list[dict] | None:
    """The claims of one note as the route answers them, None when any row has a shape this version does not know."""
    if not isinstance(value, list):
        return None
    rows = []
    for item in value:
        if not isinstance(item, dict) or item.get("kind") not in ("calendar", "task") or not isinstance(item.get("state"), str):
            return None
        key, target = item.get("actionKey"), item.get("googleTargetId")
        if not (key is None or isinstance(key, str)) or not (target is None or isinstance(target, str)):
            return None
        rows.append({"kind": item["kind"], "state": item["state"], "actionKey": key or "", "googleTargetId": target or "",
                     "claimKey": _text(item.get("claimKey"))[:80], "removal": _text(item.get("removal"))[:20]})
    return rows


def read_actions(config_dir, hashes, client=None) -> tuple[dict, str]:
    """({note: [claim rows]}, "") for every asked note, or ({}, code) when anything of it was not read."""
    hashes = [one for one in dict.fromkeys(_text(item) for item in hashes) if note_drive._HASH_RE.fullmatch(one)]
    if not hashes:
        return {}, ""
    try:
        if client is None:
            client, _why = note_drive._client(config_dir)
            if client is None:
                return {}, CODE_CHECK_FAILED
        features = _features(config_dir, client)
        if features is None:
            return {}, CODE_CHECK_FAILED
        if ACTIONS_FEATURE not in features:
            return {}, CODE_REGISTER_ELSEWHERE
        found: dict = {}
        for at in range(0, len(hashes), ACTIONS_BATCH):
            asked = hashes[at:at + ACTIONS_BATCH]
            answer = client.data_call(ACTIONS_ROUTE, {"notes": asked}, deadline=time.monotonic() + ACTIONS_SECONDS)
            body = getattr(answer, "body", None)
            if getattr(answer, "status", 0) != 200 or not isinstance(body, dict) or not isinstance(body.get("notes"), list):
                return {}, CODE_CHECK_FAILED
            for item in body["notes"]:
                rows = _action_rows(item.get("actions")) if isinstance(item, dict) else None
                if rows is None or item.get("note") not in asked:
                    return {}, CODE_CHECK_FAILED
                found[item["note"]] = rows
            if any(note not in found for note in asked):
                return {}, CODE_CHECK_FAILED
        return found, ""
    except Exception:  # noqa: BLE001
        return {}, CODE_CHECK_FAILED


def _local_refusal(config_dir, source_hash: str) -> str:
    """What this PC's own files say against the gate, "" when nothing."""
    from brity_bridge import note_merge

    kept = note_drive.record_state(config_dir, source_hash).get("outbox")
    if not isinstance(kept, dict):
        return CODE_UNSETTLED_ELSEWHERE
    if kept.get("settled") is not True and kept.get("entry") != "none":
        return CODE_UNSETTLED_ELSEWHERE
    document = message_archive.load(paths.bridge_state_dir(Path(config_dir)), source_hash)
    merge = note_merge.merge_of(document)
    if merge and any(isinstance(row, dict) and row.get("status") not in note_merge.REMOVED for row in merge.get("removals") or ()):
        return CODE_UNSETTLED_ELSEWHERE
    return ""


def _claims_refusal(rows: list[dict]) -> str:
    if any(row["state"] not in SETTLED_STATES or row["removal"] for row in rows):
        return CODE_UNSETTLED_ELSEWHERE
    if any(row["state"] == "registered" and (not row["actionKey"] or not row["googleTargetId"]) for row in rows):
        return CODE_REGISTER_ELSEWHERE
    return ""


def register_gate(config_dir, hashes, client=None) -> dict:
    """One read of the server for the notes in `hashes` that are elsewhere: {note: gate}. A gate is
    {"state": "here"} (this PC's own note: its ordinary rules), {"state": "ok", "code": "", "actions": [...]} or
    {"state": "off", "code": <why>}. The answer is kept GATE_FRESH seconds for the screen (cached_gate)."""
    config_dir = Path(config_dir)
    gates: dict = {}
    asked = []
    for note in dict.fromkeys(_text(item) for item in hashes):
        if not note_drive._HASH_RE.fullmatch(note):
            continue
        try:
            away = elsewhere(config_dir, note)
        except Exception:  # noqa: BLE001 - its record state cannot be read: nothing is known of it
            gates[note] = {"state": "off", "code": CODE_CHECK_FAILED}
            continue
        if away:
            asked.append(note)
        else:
            gates[note] = {"state": "here", "code": ""}
    if not asked:
        return gates
    found, code = read_actions(config_dir, asked, client)
    for note in asked:
        if code:
            gate = {"state": "off", "code": code}
        else:
            try:
                why = _claims_refusal(found[note]) or _local_refusal(config_dir, note)
            except Exception:  # noqa: BLE001
                why = CODE_CHECK_FAILED
            gate = {"state": "off", "code": why} if why else {"state": "ok", "code": "", "actions": found[note]}
        gates[note] = gate
        _gates[(str(config_dir), note)] = (time.monotonic(), gate)
    return gates


def cached_gate(config_dir, source_hash: str) -> dict:
    """The last gate read in this process while it is fresh, else {"state": "unchecked", "code": NOTE_CHECKING_LINE}
    (the screen then asks for the read; nothing is enabled without one, C6)."""
    known = _gates.get((str(Path(config_dir)), source_hash))
    if known and time.monotonic() - known[0] < GATE_FRESH:
        return {"state": known[1]["state"], "code": known[1]["code"]}
    return {"state": "unchecked", "code": CODE_CHECKING}


def handover_refusal(config_dir, source_hash: str, wanted, client=None) -> str:
    """Before a registration of this note is handed to the server (a hotkey press, [AI로 처음부터 다시 등록], a
    later AI send): "" when it may go, else the code of why not. `wanted`: [(kind, action key)] of the Calendar
    and Tasks items this run made.

    For this PC's own note: "" (its own outbox, history and the server's claims protect it as before).
    For an elsewhere note the server is read now (register_gate), and then:
      - a claim of the note was removed again (a merge took its items): NOTE_MERGED_ELSEWHERE. Sending the same
        action again would make the item a second time, because a removed claim may be registered again.
      - the note is registered and this run made other items than the registered ones (another analysis):
        NOTE_REGISTERED_DIFFERENTLY. Only when every registered action key is among this run's keys does the
        server answer each of them from its claim as already registered (the proof of "no second item").
      - nothing is registered for the note: this PC may register it (the first registration of the note)."""
    config_dir = Path(config_dir)
    gate = register_gate(config_dir, [source_hash], client).get(source_hash) or {"state": "off", "code": CODE_CHECK_FAILED}
    if gate["state"] == "here":
        return ""
    if gate["state"] != "ok":
        return gate["code"] or CODE_CHECK_FAILED
    rows = gate.get("actions") or []
    if any(row["state"] == "removed" for row in rows):
        return CODE_MERGED_ELSEWHERE
    required = {(row["kind"], row["actionKey"]) for row in rows if row["state"] == "registered"}
    kept = note_drive.record_state(config_dir, source_hash).get("outbox")
    if isinstance(kept, dict) and kept.get("settled") is True:
        kinds = {_text(action.get("actionKey")): _text(action.get("kind")) for action in kept.get("actions") or () if isinstance(action, dict)}
        for result in kept.get("results") or ():
            if isinstance(result, dict) and result.get("status") in ("created", "duplicate") and kinds.get(_text(result.get("actionKey"))) in ("calendar", "task"):
                required.add((kinds[_text(result.get("actionKey"))], _text(result.get("actionKey"))))
    have = {(_text(kind), _text(key)) for kind, key in wanted}
    return "" if required <= have else CODE_REGISTERED_DIFFERENTLY


def press_refusal(config_dir, source_hash: str, client=None) -> str:
    """A hotkey press on a note this PC holds (W5 deviation 4): "" when the press may run as a press does, else
    the code of what is said instead; then nothing is analysed, written or registered by the press.

    This PC's own note: "". An elsewhere note has no duplicate mark here (rule 4), so the press's own "already
    handled" check does not see it; the server is read instead (register_gate):
      - not read, old server, old claims, not settled: that gate's code.
      - a claim was removed again: NOTE_MERGED_ELSEWHERE.
      - a claim is registered, or the record's entry says the other PC settled a registration:
        NOTE_HANDLED_ELSEWHERE (what a press on a completed note answers on the PC that completed it).
      - nothing is registered anywhere and no PC holds an entry: "" (this press is the note's first registration;
        outbox.execute checks once more at the hand-over)."""
    config_dir = Path(config_dir)
    gate = register_gate(config_dir, [source_hash], client).get(source_hash) or {"state": "off", "code": CODE_CHECK_FAILED}
    if gate["state"] == "here":
        return ""
    if gate["state"] != "ok":
        return gate["code"] or CODE_CHECK_FAILED
    rows = gate.get("actions") or []
    if any(row["state"] == "removed" for row in rows):
        return CODE_MERGED_ELSEWHERE
    kept = note_drive.record_state(config_dir, source_hash).get("outbox")
    if any(row["state"] == "registered" for row in rows) or (isinstance(kept, dict) and kept.get("settled") is True):
        return CODE_HANDLED_ELSEWHERE
    return ""


def gate_refusal(config_dir, hashes, client=None) -> str:
    """One read for a button that removes or registers ([AI로 처음부터 다시 등록], [통합]): "" when every note in
    `hashes` is this PC's own or its gate is open, else the first refusal's code."""
    for gate in register_gate(config_dir, hashes, client).values():
        if gate["state"] == "off":
            return gate["code"] or CODE_CHECK_FAILED
    return ""


def prepare_change(config_dir, hashes, progress=None, client=None, whole: bool = False) -> dict:
    """What [AI로 처음부터 다시 등록] and [통합] do before they change anything for the notes in `hashes`
    (spec §3.9, §3.8, §3.5), in this order: read each note's record once and take a newer one; read what is
    registered for the notes whose registration another PC made (gate_refusal); fetch the files this PC lacks.
    {"stop": code} when the run ends here with nothing changed, else {"stop": "", "taken": bool, "fetch": result}.
    whole=True: a file that could not be brought here ends the run too (a registration is made of every file).
    progress(text) gets the catalogue's line for the step. Never raises."""
    from brity_bridge import note_files

    config_dir = Path(config_dir)
    try:
        notes = list(dict.fromkeys(one for picked in hashes for one in [picked, *note_files.notes_of(config_dir, picked)]))
        checked = [note for note in notes if isinstance(note_drive.record_state(config_dir, note).get("rev"), int)]
        if checked and progress is not None:
            progress(note_files.text(CODE_CHECKING))
        taken = False
        for note in checked:
            answer = check_before_change(config_dir, note, client)
            if not answer.get("ok"):
                _log(config_dir, False, note, f"change refused=record-check code={_text(answer.get('code'))[:40] or '-'}")
                return {"stop": CODE_CHECK_FAILED}
            taken = taken or bool(answer.get("adopted"))
        code = gate_refusal(config_dir, hashes, client)
        if code:
            _log(config_dir, False, _text(next(iter(hashes), "")), f"change refused=gate code={code}")
            return {"stop": code}
        fetched = {"state": "none", "code": "", "done": 0, "total": 0, "failed": []}
        if note_files.needs_fetch(config_dir, hashes):
            tell = (lambda done, total: progress(note_files.text("NOTE_FILES_FETCHING", done=done, total=total))) if progress is not None else None
            fetched = note_files.fetch(config_dir, hashes, client, progress=tell)
            if fetched["state"] == "stopped":
                return {"stop": "NOTE_FILES_STOPPED_REGISTER" if fetched["code"] in ("NOTE_FILES_STOPPED", "") else fetched["code"]}
            if whole and fetched["state"] == "partial":
                return {"stop": "NOTE_FILES_INCOMPLETE_REGISTER"}
        return {"stop": "", "taken": taken, "fetch": fetched}
    except Exception as error:  # noqa: BLE001
        _log(config_dir, False, "", f"change refused=error {type(error).__name__}")
        return {"stop": CODE_CHECK_FAILED}


def removal_actions(config_dir, source_hash: str, gate: dict) -> list[dict]:
    """The rows a merge removes for an elsewhere note: the claims the open gate lists as registered, each with the
    title the taken record's entry shows for that action ("" when it shows none)."""
    kept = note_drive.record_state(config_dir, source_hash).get("outbox")
    titles = {}
    if isinstance(kept, dict):
        for action in kept.get("actions") or ():
            payload = action.get("payload") if isinstance(action, dict) else None
            if isinstance(payload, dict):
                titles[_text(action.get("actionKey"))] = _text(payload.get("summary") or payload.get("title"))
    return [{"kind": row["kind"], "action_key": row["actionKey"], "google_target_id": row["googleTargetId"],
             "title": titles.get(row["actionKey"], "")}
            for row in (gate.get("actions") or ()) if row["state"] == "registered" and not row["removal"]]


# ---------- taking one record ----------

def _session(config_dir) -> dict:
    from brity_bridge import account_sessions

    return account_sessions.read_state(Path(config_dir))


def _live(config_dir, token, stop) -> str:
    """"" while the pass may go on for the account it began with, else the code of why it ends."""
    from brity_bridge import settings as settings_module

    if stop is not None and stop.is_set():
        return "helper-closing"
    try:
        session = _session(config_dir)
    except Exception:  # noqa: BLE001
        return "session-unread"
    if session.get("phase") != "active" or (session.get("account"), session.get("generation")) != tuple(token):
        return "account"
    if getattr(settings_module.load_settings(paths.settings_path(Path(config_dir))), "out_drive_files", True) is False:
        return "drive-off"
    return ""


def _owner(config_dir, token) -> str | None:
    """The account whose notes this folder holds, or None when accounts are not managed here."""
    return _text(token[0]) if _session(config_dir).get("managed") else None


def _message_file(state_dir: Path, source_hash: str) -> tuple[dict | None, str]:
    """(document, "saved" | "missing" | "unreadable")."""
    path = message_archive.message_path(state_dir, source_hash)
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None, "missing"
    except OSError:
        return None, "unreadable"
    try:
        document = json.loads(text)
    except ValueError:
        return None, "unreadable"
    if not isinstance(document, dict) or not isinstance(document.get("message"), dict):
        return None, "unreadable"
    return document, "saved"


def _drive_record(saved: dict, drive: dict, merge: dict) -> dict:
    """state/note-drive/<note>.json made from the record's Drive part, for a note whose folder this PC never
    synced itself. The server listed this record out of that folder in this pass, so the folder is there now."""
    value = dict(saved)
    value["at"] = datetime.now().strftime(message_archive.TIME_FORMAT)
    value["state"] = _text(drive.get("state")) if _text(drive.get("state")) in note_drive._FILLED_STATES else "ready"
    for kind in ("folder", "original", "summary"):
        item = drive.get(kind)
        if isinstance(item, dict):
            value[kind] = {key: _text(item.get(key)) for key in ("status", "url", "name") if _text(item.get(key))}
    rows, files = [], []
    for item in drive.get("files") if isinstance(drive.get("files"), list) else ():
        if not isinstance(item, dict) or not _text(item.get("name")):
            continue
        rows.append({"name": _text(item.get("name")), "state": _text(item.get("state")), "file_url": _text(item.get("url")),
                     "title": _text(item.get("title")), "mime_type": _text(item.get("mime_type")), "key": _text(item.get("key"))})
        files.append({"name": _text(item.get("name")), "key": _text(item.get("key")), "status": _text(item.get("status")) or "ready", "code": ""})
    value["rows"] = note_drive.drive_attachments.clean_rows(rows) or []
    value["files"] = files
    if isinstance(drive.get("format"), int) and not isinstance(drive.get("format"), bool):
        value["format"] = drive["format"]
    if _text(merge.get("merged_into")):
        value["merged_into"] = _text(merge["merged_into"])[:160]
    return value


def adopt(config_dir, source_hash: str, record: dict, modified: str, token) -> str:
    """Take one checked record as this PC's copy of the note. Returns "adopted" or "skip:<why>". Never raises.
    Order (each step can be done again; a pass that was cut off finds the intent and does them all again):
    the intent, the message file, the rows that are not here yet, the Drive links, what was taken."""
    config_dir = Path(config_dir)
    try:
        with note_drive._lock_of(f"{config_dir}|{source_hash}"):
            return _adopt(config_dir, source_hash, record, modified, token)
    except Exception as error:  # noqa: BLE001 - one note never stops the pass or the helper
        _log(config_dir, False, source_hash, f"adopt error={type(error).__name__}")
        return "skip:error"


def _adopt(config_dir: Path, source_hash: str, record: dict, modified: str, token) -> str:
    from brity_bridge import outbox

    state_dir = paths.bridge_state_dir(config_dir)
    if _live(config_dir, token, None):
        return "skip:account"
    owner = _owner(config_dir, token)
    existing, found = _message_file(state_dir, source_hash)
    if found == "unreadable":
        return "skip:unreadable"   # a file that cannot be read is not replaced (C7)
    if existing is not None and owner is not None and existing.get("account_owner") != owner:
        return "skip:other-account"
    if note_drive._backfill_busy(config_dir, source_hash):
        return "skip:busy"
    saved = note_drive.read_record(config_dir, source_hash) or {}
    state = dict(saved.get("record")) if isinstance(saved.get("record"), dict) else {}
    rev = record["rev"]
    new_note = existing is None if not state.get("adopting") else state.get("adopting_new") is True
    # 1. the intent: from here a cut-off pass takes this record again instead of reading the half as a local change
    note_drive._save_record_state(config_dir, source_hash, {**state, "adopting": rev, "adopting_new": new_note})
    # 2. the message file: the record's, with this account as its owner and this PC's own folder and file names
    document = {key: value for key, value in record["message"].items()}
    document["source_hash"] = source_hash
    message = dict(document["message"])
    local = existing.get("message") if isinstance(existing, dict) and isinstance(existing.get("message"), dict) else {}
    for key in note_drive._LOCAL_MESSAGE_FIELDS:
        message.pop(key, None)
        if key in local:
            message[key] = local[key]
    if record.get("trimmed") is True and local and _text(local.get("plain_text")) == _text(message.get("plain_text")):
        for key in note_drive._TRIM_FIELDS:   # the record left the body's formatting out to fit: this PC keeps its own
            if key in local and key not in message:
                message[key] = local[key]
    document["message"] = message
    document.pop("account_owner", None)
    if owner is not None:
        document["account_owner"] = owner
    path = message_archive.message_path(state_dir, source_hash)
    try:
        with message_operation_lock(state_dir, source_hash, timeout=0.0):
            path.parent.mkdir(parents=True, exist_ok=True)
            atomic_io.atomic_write_text(path, json.dumps(document, ensure_ascii=False, indent=2) + "\n")
    except MessageOperationBusy:
        return "skip:busy"   # the intent stays: the next pass takes it
    # 3. the rows this PC does not hold yet, appended with the mark (rule 2)
    have = {note_drive.row_identity(row) for row in capture_store.note_rows(state_dir, source_hash)}
    added = 0
    for row in note_drive.record_rows(record.get("rows")):
        identity = note_drive.row_identity(row)
        if identity in have:
            continue
        capture_store.append_capture(state_dir, {**row, SYNCED_FIELD: {"rev": rev}})
        have.add(identity)
        added += 1
    # 4. the Drive links (kept as this PC's own sync left them when it has synced the folder itself)
    drive = record.get("drive") if isinstance(record.get("drive"), dict) else {}
    merge = record.get("merge") if isinstance(record.get("merge"), dict) else {}
    saved = note_drive.read_record(config_dir, source_hash) or {}
    if not isinstance(saved.get("folder"), dict):
        saved = _drive_record(saved, drive, merge)
    # 5. what was taken
    try:
        own_entry = outbox.read_entry(config_dir, source_hash) is not None
    except Exception:  # noqa: BLE001
        own_entry = True
    sizes = {_text(item.get("key")): item["size"] for item in drive.get("files") or ()
             if isinstance(item, dict) and isinstance(item.get("size"), int) and not isinstance(item.get("size"), bool) and item["size"] > 0}
    kept = {key: value for key, value in state.items()
            if key not in ("adopting", "adopting_new", "too_large", "absent_for", "outbox", "trimmed")}
    writer = record.get("writer") if isinstance(record.get("writer"), dict) else {}
    taken = {**kept, "rev": rev, "remote": _text(record.get("digest")), "writer": _text(writer.get("device")),
             "at": _text(writer.get("at")), "modified": _text(modified),
             "origin": record.get("origin") if isinstance(record.get("origin"), dict) else {},
             "sizes": {**(kept.get("sizes") if isinstance(kept.get("sizes"), dict) else {}), **sizes}}
    if new_note or kept.get("adopted") is True:
        taken["adopted"] = True
    else:
        taken["updated"] = datetime.now().strftime(message_archive.TIME_FORMAT)
    if not own_entry and isinstance(record.get("outbox"), dict):
        taken["outbox"] = record["outbox"]
    if record.get("trimmed") is True and not any(key in message for key in note_drive._TRIM_FIELDS):
        taken["trimmed"] = True
    note_drive._save_record(config_dir, source_hash, {**saved, "record": taken})
    # This PC's copy as it is now is the one it holds unchanged (rule 1).
    content = note_drive.record_content(config_dir, source_hash)
    taken["digest"] = note_drive.content_digest(content) if content is not None else ""
    note_drive._save_record(config_dir, source_hash, {**(note_drive.read_record(config_dir, source_hash) or {}), "record": taken})
    _log(config_dir, True, source_hash, f"adopted rev={rev} new={'yes' if new_note else 'no'} rows={added}")
    return "adopted"


# ---------- the pass ----------

def _list_all(client, stop) -> tuple[dict, str]:
    """({note: {"rev", "modified"}}, "") from every page of the list, or ({}, code) when any page was not read:
    a list that could not be read to its end tells nothing (rule 6)."""
    restarts = 0
    while True:
        found: dict[str, dict] = {}
        page_token, pages, again = "", 0, False
        while True:
            if pages and stop is not None and stop.wait(LIST_PAUSE):
                return {}, "helper-closing"
            try:
                answer = client.data_call(note_drive.RECORD_LIST_ROUTE, {"pageToken": page_token} if page_token else {},
                                          deadline=time.monotonic() + note_drive.RECORD_READ_SECONDS)
            except Exception:  # noqa: BLE001
                return {}, "list-not-answered"
            status, body = getattr(answer, "status", 0), getattr(answer, "body", None)
            if status != 200 or not isinstance(body, dict):
                code = _text(body.get("error")) if isinstance(body, dict) else ""
                return {}, f"list-{code or status}"[:40]
            if body.get("status") != "ok" or not isinstance(body.get("notes"), list):
                code = _text(body.get("code"))
                if code == "NOTE_LIST_TOKEN_INVALID" and restarts < 2:
                    restarts, again = restarts + 1, True   # the page token is not known any more: from page one
                    break
                return {}, f"list-{code or 'not-ok'}"[:40]
            for item in body["notes"]:
                note, rev = (item.get("note"), item.get("rev")) if isinstance(item, dict) else (None, None)
                if isinstance(note, str) and note_drive._HASH_RE.fullmatch(note) and isinstance(rev, int) and not isinstance(rev, bool) and rev >= 1:
                    known = found.get(note)
                    if known is None or rev > known["rev"]:
                        found[note] = {"rev": rev, "modified": _text(item.get("modifiedTime"))[:40]}
            pages += 1
            page_token = _text(body.get("nextPageToken"))
            if not page_token:
                return found, ""
            if pages >= MAX_LIST_PAGES:
                return {}, "list-too-long"
        if not again:
            return {}, "list-not-ok"
        if stop is not None and stop.wait(LIST_PAUSE):
            return {}, "helper-closing"


def _local_notes(state_dir: Path) -> dict[str, tuple[dict | None, str]]:
    try:
        names = sorted(message_archive.messages_dir(state_dir).iterdir())
    except OSError:
        return {}
    return {path.stem: _message_file(state_dir, path.stem) for path in names
            if path.suffix == ".json" and note_drive._HASH_RE.fullmatch(path.stem)}


def _changed(config_dir: Path, source_hash: str, document, rows) -> bool | None:
    """Whether this PC's copy differs from what it last wrote or took (rule 1). None: it cannot be read."""
    state = note_drive.record_state(config_dir, source_hash)
    content = note_drive.record_content(config_dir, source_hash, document, rows)
    if content is None:
        return None
    return not (isinstance(state.get("rev"), int) and state.get("rev") and state.get("digest") == note_drive.content_digest(content))


def _folder_ready(config_dir: Path, source_hash: str) -> bool:
    folder = (note_drive.read_record(config_dir, source_hash) or {}).get("folder")
    return isinstance(folder, dict) and folder.get("status") == "ready"


def _history_usable(config_dir: Path) -> bool:
    """A press stops when the duplicate record cannot be read; so does taking notes (C7)."""
    from brity_bridge.history import HistoryStore

    try:
        history = HistoryStore(paths.history_path(config_dir))
        history.load()
        history.require_usable()
        return True
    except Exception:  # noqa: BLE001
        return False


def _plan(config_dir: Path, token, listed: dict) -> tuple[list[tuple[str, str, dict]], int]:
    """([(what, note, server)], how many notes were left alone): what is "adopt", "check" (same revision, another
    write time: read it and take it when another PC wrote it) or "write"; oldest change in Drive first."""
    state_dir = paths.bridge_state_dir(config_dir)
    owner = _owner(config_dir, token)
    local = _local_notes(state_dir)
    rows_all = capture_store.rows_by_note(state_dir)
    skips = _state_read(config_dir).get("skips")
    skips = skips if isinstance(skips, dict) else {}
    plan: list[tuple[str, str, dict]] = []
    left = 0
    for note in sorted(listed, key=lambda one: (listed[one]["modified"], one)):
        server = listed[note]
        if note not in local:
            if skips.get(note) == server["rev"]:
                left += 1   # looked at in an earlier pass and not taken (see _take); a new revision is looked at again
            else:
                plan.append(("adopt", note, server))
            continue
        document, found = local[note]
        if found != "saved":
            left += 1
            _log(config_dir, True, note, "skip=unreadable")
            continue
        if owner is not None and document.get("account_owner") != owner:
            left += 1
            _log(config_dir, True, note, "skip=other-account")
            continue
        state = note_drive.record_state(config_dir, note)
        if state.get("adopting"):
            plan.append(("adopt", note, server))
            continue
        known = state.get("rev") if isinstance(state.get("rev"), int) else 0
        changed = _changed(config_dir, note, document, rows_all.get(note, []))
        if changed is None:
            left += 1
        elif changed:
            if _folder_ready(config_dir, note):
                plan.append(("write", note, server))
            else:
                # Its folder was never made from this PC (the folder backfill makes it, and its sync writes the
                # record): nothing of this PC's copy is replaced meanwhile.
                left += 1
        elif server["rev"] > known:
            plan.append(("adopt", note, server))
        elif server["rev"] < known:
            plan.append(("write", note, server))
        elif state.get("modified") and server["modified"] and state["modified"] != server["modified"]:
            plan.append(("check", note, server))
        else:
            if not state.get("modified") and server["modified"]:
                # This PC wrote this revision itself; the list now tells when Drive stored it.
                note_drive._save_record_state(config_dir, note, {**state, "modified": server["modified"]})
            left += 1
    for note, (document, found) in local.items():
        if note in listed or found != "saved":
            continue
        if owner is not None and document.get("account_owner") != owner:
            continue
        if not _folder_ready(config_dir, note):
            continue   # no folder in Drive (Drive was off, or the backfill has not reached it): no record
        if _changed(config_dir, note, document, rows_all.get(note, [])):
            plan.append(("write", note, {"rev": 0, "modified": ""}))
    return plan, left


def _same_note_here(config_dir: Path, token, record: dict, source_hash: str) -> bool:
    """Spec §3.7: this PC already handled the same note under another source hash (another window layout,
    DUP-LAYOUT-01): its own copy is kept and the other one is not added."""
    key = _text((record["message"].get("message") or {}).get("note_key"))
    if not key:
        return False
    owner = _owner(config_dir, token)
    for note, (document, found) in _local_notes(paths.bridge_state_dir(config_dir)).items():
        if note == source_hash or found != "saved":
            continue
        if owner is not None and document.get("account_owner") != owner:
            continue
        if _text((document.get("message") or {}).get("note_key")) == key:
            return True
    return False


def _remember_skip(config_dir: Path, source_hash: str, rev: int) -> None:
    state = _state_read(config_dir)
    skips = state.get("skips") if isinstance(state.get("skips"), dict) else {}
    _state_write(config_dir, {**state, "skips": {**skips, source_hash: rev}})


def _take(config_dir: Path, client, token, what: str, source_hash: str, server: dict) -> str:
    """One planned step: "adopted" | "written" | "same" | "skip:<why>" | "stop:<code>"."""
    if what == "write":
        return note_drive.write_record(config_dir, source_hash, client, server=server, mark="restore ")
    got = note_drive.read_remote(client, source_hash)
    if got["state"] == "stop":
        return f"stop:{got['code']}"
    if got["state"] == "absent":
        return "skip:absent"   # listed a moment ago and not there now: nothing is taken, nothing is removed
    if got["state"] == "skip":
        _remember_skip(config_dir, source_hash, server["rev"])
        return f"skip:{got['code'] if got['code'] in ('invalid', 'schema') else 'invalid'}"
    record = got["record"]
    state = note_drive.record_state(config_dir, source_hash)
    known = state.get("rev") if isinstance(state.get("rev"), int) else 0
    if not state.get("adopting") and known:
        if record["rev"] < known or (record["rev"] == known and _text(record.get("digest")) == _text(state.get("remote"))):
            if record["rev"] == known:
                note_drive._save_record_state(config_dir, source_hash, {**state, "modified": got["modified"]})
            return "same"   # the record this PC already holds (its write time alone had changed)
    if not known and not state.get("adopting") and _message_file(paths.bridge_state_dir(config_dir), source_hash)[1] == "missing":
        if _same_note_here(config_dir, token, record, source_hash):
            _remember_skip(config_dir, source_hash, server["rev"])
            return "skip:same-note-local"
    return adopt(config_dir, source_hash, record, got["modified"], token)


def restore_pass(config_dir, token, stop, idle=None, client=None) -> dict:
    """One pass for the signed-in account `token` = (account, generation). Returns its counts. Never raises."""
    config_dir = Path(config_dir)
    counts = {"adopted": 0, "written": 0, "skipped": 0, "left": 0, "stop": ""}
    began = False
    plan: list = []
    done = 0
    try:
        counts["stop"] = _live(config_dir, token, stop)
        if counts["stop"]:
            return counts
        if client is None:
            client, why = note_drive._client(config_dir)
            if client is None:
                counts["stop"] = why
                return counts
        if not note_drive.record_feature(config_dir, client):
            counts["stop"] = "no-feature"   # an older server, or its features were not read: no record route is called
            return counts
        if not _history_usable(config_dir):
            counts["stop"] = "history-unread"
            return counts
        began = True
        _state_write(config_dir, {**_state_read(config_dir), "pass": {"state": "running", "pid": os.getpid(), "at": time.time(), "done": 0, "left": 0}})
        listed, code = _list_all(client, stop)
        if code:
            counts["stop"] = code
            return counts
        plan, left = _plan(config_dir, token, listed)
        counts["left"] = left
        asked = False
        for index, (what, source_hash, server) in enumerate(plan):
            if asked and stop.wait(note_drive.BACKFILL_PAUSE):
                counts["stop"] = "helper-closing"
                break
            while idle is not None and not idle():   # a press is being handled: it goes first
                if stop.wait(5.0):
                    break
            counts["stop"] = _live(config_dir, token, stop)
            if counts["stop"]:
                break
            _state_write(config_dir, {**_state_read(config_dir), "pass": {
                "state": "running", "pid": os.getpid(), "at": time.time(), "done": done, "left": len(plan) - index}})
            if note_drive._backfill_busy(config_dir, source_hash):
                counts["skipped"] += 1
                _log(config_dir, True, source_hash, "skip=busy")
                asked = False
                continue
            result = _take(config_dir, client, token, what, source_hash, server)
            asked = result != "same" or what != "write"   # a write that found nothing to send asked the server nothing
            if result == "adopted":
                counts["adopted"] += 1
            elif result == "written":
                counts["written"] += 1
            elif result.startswith("stop:"):
                counts["stop"] = result[5:] or "stopped"
                break
            elif result.startswith("skip:"):
                counts["skipped"] += 1
                _log(config_dir, True, source_hash, f"skip={result[5:]}")
            done += 1
    except Exception as error:  # noqa: BLE001 - never stops the helper
        counts["stop"] = f"error-{type(error).__name__}"
    finally:
        try:
            if began:
                _state_write(config_dir, {**_state_read(config_dir), "pass": {
                    "state": "stopped" if counts["stop"] else "done", "pid": os.getpid(), "at": time.time(),
                    "code": counts["stop"][:40], "done": done, "left": max(0, len(plan) - done),
                    "adopted": counts["adopted"], "written": counts["written"], "skipped": counts["skipped"]}})
                _log(config_dir, not counts["stop"], "",
                     f"end adopted={counts['adopted']} written={counts['written']} skipped={counts['skipped']}"
                     f" untouched={counts['left']} stop={counts['stop'] or '-'}")
        except Exception:  # noqa: BLE001
            pass
    return counts


# ---------- after the pass: this PC's own changed notes ----------

def _stamp(config_dir: Path, state_dir: Path, source_hash: str, row_count: int) -> tuple:
    def changed_at(path: Path) -> int:
        try:
            return path.stat().st_mtime_ns
        except OSError:
            return 0

    return (changed_at(message_archive.message_path(state_dir, source_hash)),
            changed_at(config_dir / "brity-bridge" / "outbox" / f"{source_hash}.json"),
            changed_at(note_drive.record_path(config_dir, source_hash)), row_count,
            # PHONE-STAGES-01: an AI reason for a line (REG-REASON-AI-01) changes the phone's screen text too
            changed_at(state_dir / "reg-reasons" / f"{source_hash}.json"))


def sweep(config_dir, token, stop, idle=None, memo: dict | None = None, client=None) -> dict:
    """Write the records of the notes this PC changed since it last wrote them (a registration result that came a
    minute after the press, a decision, a repeated press). Only this PC's files are read to find them; the server
    is asked only for a note that did change. Stops like a pass. Never raises."""
    from brity_bridge import capture_view   # (capture_view imports this module)

    config_dir = Path(config_dir)
    memo = memo if memo is not None else {}
    counts = {"written": 0, "views": 0, "stop": ""}
    try:
        counts["stop"] = _live(config_dir, token, stop)
        if counts["stop"]:
            return counts
        state_dir = paths.bridge_state_dir(config_dir)
        owner = _owner(config_dir, token)
        rows_all = None
        later: list[tuple[str, int]] = []   # notes whose content is what this PC wrote: their phone text is looked at last
        for note, (document, found) in _local_notes(state_dir).items():
            if found != "saved" or (owner is not None and document.get("account_owner") != owner):
                continue
            if rows_all is None:
                rows_all = capture_store.rows_by_note(state_dir)
            rows = rows_all.get(note, [])
            stamp = _stamp(config_dir, state_dir, note, len(rows))
            if memo.get(note) == stamp:
                continue
            state = note_drive.record_state(config_dir, note)
            if not isinstance(state.get("rev"), int) or state.get("adopting") or not _folder_ready(config_dir, note):
                continue   # never written or taken yet: the pass at the next start does that, not this
            if not _changed(config_dir, note, document, rows):
                later.append((note, len(rows)))
                continue
            while idle is not None and not idle():
                if stop.wait(5.0):
                    break
            counts["stop"] = _live(config_dir, token, stop)
            if counts["stop"] or note_drive._backfill_busy(config_dir, note):
                if counts["stop"]:
                    break
                continue
            if client is None:
                client, why = note_drive._client(config_dir)
                if client is None:
                    counts["stop"] = why
                    break
                if not note_drive.record_feature(config_dir, client):
                    counts["stop"] = "no-feature"
                    break
            result = note_drive.write_record(config_dir, note, client, mark="restore sweep ", rows=rows)
            if result.startswith("stop:"):
                counts["stop"] = result[5:] or "stopped"
                break
            if result == "written":
                counts["written"] += 1
            memo[note] = _stamp(config_dir, state_dir, note, len(rows))
            if stop.wait(note_drive.BACKFILL_PAUSE):
                counts["stop"] = "helper-closing"
                break
        # PHONE-STAGES-01: after the content writes, the notes whose phone screen text alone changed (a registration
        # answer, an AI reason, or the first upload after this version came): at most VIEW_UPLOADS_PER_PASS a sweep,
        # BACKFILL_PAUSE apart, only while the server serves the phone app. The rest wait for the next sweep.
        for note, row_count in later:
            if counts["stop"] or counts["views"] >= VIEW_UPLOADS_PER_PASS:
                break
            stamp = _stamp(config_dir, state_dir, note, row_count)
            try:
                due = note_drive.view_due(config_dir, note)
            except capture_view.ViewBusy:
                continue   # in use now: looked at again at the next sweep (no memo)
            except Exception:  # noqa: BLE001 - one note whose screen cannot be made does not stop the others
                memo[note] = stamp
                continue
            if not due:
                memo[note] = stamp
                continue
            while idle is not None and not idle():
                if stop.wait(5.0):
                    break
            counts["stop"] = _live(config_dir, token, stop)
            if counts["stop"] or note_drive._backfill_busy(config_dir, note):
                if counts["stop"]:
                    break
                continue
            if client is None:
                client, why = note_drive._client(config_dir)
                if client is None:
                    counts["stop"] = why
                    break
            if not note_drive.record_feature(config_dir, client) or not note_drive.phone_feature(config_dir, client):
                break   # (no stop: the content writes above are not undone by an older server)
            result = note_drive.write_record(config_dir, note, client, mark="restore sweep ")
            if result.startswith("stop:"):
                counts["stop"] = result[5:] or "stopped"
                break
            memo[note] = _stamp(config_dir, state_dir, note, row_count)
            if result == "written-view":
                counts["views"] += 1
                if stop.wait(note_drive.BACKFILL_PAUSE):
                    counts["stop"] = "helper-closing"
                    break
    except Exception as error:  # noqa: BLE001
        counts["stop"] = f"error-{type(error).__name__}"
    return counts


def restore_loop(config_dir_of, stop, idle=None) -> None:
    """The helper's thread: one pass for each sign-in it sees (account and generation), started when the account
    is active, no press is being handled and the folder backfill is not running. It never repeats a pass by
    itself. After the pass, every few minutes, the notes this PC changed get their record written (sweep)."""
    from brity_bridge import account_sessions

    seen: set = set()
    memos: dict = {}
    swept = 0.0
    wait = FIRST_WAIT
    while not stop.wait(wait):
        wait = POLL
        try:
            config_dir = Path(config_dir_of())
            session = account_sessions.read_state(config_dir)
            token = (session.get("account"), session.get("generation"))
            if session.get("phase") != "active" or (idle is not None and not idle()):
                continue
            if token not in seen:
                if not note_drive.PASS_LOCK.acquire(blocking=False):
                    continue   # the folder backfill is going: looked at again in a while
                try:
                    seen.add(token)
                    counts = restore_pass(config_dir, token, stop, idle)
                finally:
                    note_drive.PASS_LOCK.release()
                swept = time.monotonic()
                if counts.get("stop"):
                    memos[token] = None   # the pass did not end: no sweep for this sign-in (rule 6)
                else:
                    memos[token] = {}
                continue
            memo = memos.get(token)
            if memo is None or time.monotonic() - swept < SWEEP_EVERY:
                continue
            swept = time.monotonic()
            if not note_drive.PASS_LOCK.acquire(blocking=False):
                continue
            try:
                if sweep(config_dir, token, stop, idle, memo).get("stop"):
                    memos[token] = None
            finally:
                note_drive.PASS_LOCK.release()
        except Exception:  # noqa: BLE001 - not signed in or its files are busy: looked at again later
            continue


# ---------- before an operation that changes a note ([다시 분석], re-register, merge; W12, W13) ----------

def check_before_change(config_dir, source_hash: str, client=None) -> dict:
    """Spec §3.9: one read of the note's record before this PC changes the note. {"ok": True, "adopted": bool}
    when this PC's copy is the newest it can know of (a newer record that this PC had not changed was taken
    first), {"ok": False, "code"} when that could not be read: the operation is then not started, because running
    on a stale copy is what would lose the other PC's work. A server without records: {"ok": True}."""
    config_dir = Path(config_dir)
    try:
        if client is None:
            client, why = note_drive._client(config_dir)
            if client is None:
                return {"ok": False, "code": why}
        if not note_drive.record_feature(config_dir, client):
            return {"ok": True, "adopted": False}
        got = note_drive.read_remote(client, source_hash)
        if got["state"] == "stop":
            return {"ok": False, "code": got["code"]}
        if got["state"] != "ok":
            return {"ok": True, "adopted": False}
        state = note_drive.record_state(config_dir, source_hash)
        known = state.get("rev") if isinstance(state.get("rev"), int) else 0
        record = got["record"]
        newer = record["rev"] > known or (record["rev"] == known and _text(record.get("digest")) != _text(state.get("remote")))
        if not newer or not known:
            return {"ok": True, "adopted": False}   # (a note this PC never wrote or took is its own: rule 1)
        document, found = _message_file(paths.bridge_state_dir(config_dir), source_hash)
        if found != "saved" or _changed(config_dir, source_hash, document, None):
            return {"ok": True, "adopted": False}   # this PC's copy is changed: it is kept and written afterwards
        session = _session(config_dir)
        result = adopt(config_dir, source_hash, record, got["modified"], (session.get("account"), session.get("generation")))
        return {"ok": True, "adopted": True} if result == "adopted" else {"ok": False, "code": result[5:] or "not-taken"}
    except Exception as error:  # noqa: BLE001
        return {"ok": False, "code": f"error-{type(error).__name__}"}
