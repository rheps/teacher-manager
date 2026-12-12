# skills/teacher-task-manager/scripts/dashboard/account_settings_sync.py
"""Account settings that follow the Google account to any PC (ACCT-SYNC-01, design 2026-12-06 §2, W2).

The server keeps one document per account (services/central-chat-sender/src/account-settings.js):
`profile` (teacher-profile.csv), `grid` (the timetable grid) and `bridge` (allow-listed choices of
brity-bridge/settings.json), plus the fact "setup finished". This module holds everything of the desktop
side that needs no session: this folder's small state file, how a section is built from the local files,
the server's limits checked before a send, how a section is written back with the existing writers, and
one pass (read, restore or adopt, upload). The bridge supplies the account-fenced server call, the lock
for local writes, and the thread.

Rules (owner decisions 2026-12-06):
- D1: an unfinished folder whose account has `setupCompleted` on the server is restored and finished.
- D3: a finished folder that meets a server version it has not applied adopts the server's sections.
  A section saved on this PC and not uploaded yet (pending) is not overwritten: it is sent on top with
  the new version, so for that one section this PC's save wins.
- HOTKEY-SYNC-01 (owner decision 2026-12-07, replaces D2): the hotkey follows the account like every other
  `bridge` choice. A restore and an adopt both write the server's hotkey text; after an adopt changed it
  the running helper is restarted once (env.hotkey_changed) so it registers the new one. A hotkey this PC
  cannot register stays the account's value: the helper's own notice says so, nothing is sent back.
- API keys, `brity_download_dir`, autostart and every other key outside BRIDGE_TEXT/BRIDGE_FLAGS are never
  read into a section and never written from one. `bridge` is built from the allow-list, not from the file.
- C7: a write whose answer is unknown stays in the state file as it was sent and is sent again with the
  same requestId and body; nothing else is sent before it is settled.
- The log lines carry codes, versions and section names only.
"""
from __future__ import annotations

import hashlib
import json
import re
import threading
import time
import uuid
from pathlib import Path

from brity_bridge import atomic_io, paths
from brity_bridge.hotkey import parse_hotkey
from brity_bridge.settings import load_settings
from dashboard import engine

FEATURE = "account-settings"
READ_ROUTE = "/v1/data/account-settings/read"
WRITE_ROUTE = "/v1/data/account-settings"
SCHEMA = 1
STATE_NAME = "account-settings-sync.json"
SECTIONS = ("profile", "grid", "bridge")
SETUP = "setupCompleted"

# Mirrors of account-settings.js; the three lists are changed together with that file.
BRIDGE_TEXT = (
    "ai_provider", "google_account_kind", "gemini_model", "gemini_effort", "openai_model", "openai_effort",
    "anthropic_model", "anthropic_effort", "claude_cli_model", "claude_cli_effort", "codex_cli_model", "codex_cli_effort",
    "agy_cli_model", "agy_cli_effort", "summary_provider", "summary_model", "summary_effort", "hotkey",
)
BRIDGE_FLAGS = (
    "out_work_calendar", "out_school_calendar", "out_work_tasks", "out_homeroom_tasks", "out_chat_students",
    "out_chat_parents", "out_drive_files", "auto_outline", "ai_cli_auto_update", "error_reports_enabled",
)
PROFILE_VALUE_MAX = 200
GRID_ROWS_MAX = 7
GRID_CELLS_MAX = 7
GRID_CELL_MAX = 60
BRIDGE_VALUE_MAX = 100
BODY_MAX_BYTES = 64 * 1024
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")
_CONTROL_BUT_NEWLINE = re.compile(r"[\x00-\x09\x0b-\x1f\x7f]")
# The read of an unfinished folder holds the first screen, so it has one time budget (seconds).
UNFINISHED_READ_SECONDS = 25.0

_LOCK = threading.RLock()


class Dropped(Exception):
    """The account changed while this pass ran (ACCT-01): nothing more is sent, read or written."""


# ---- this folder's state -------------------------------------------------------------------------

def state_path(config_dir) -> Path:
    return Path(config_dir) / STATE_NAME


def _fresh() -> dict:
    # appliedVersion None: this folder never applied or made a version of the server's document.
    return {"appliedVersion": None, "dirty": [], "revisions": {}, "sent": None, "synced": {}, "blocked": {}, "notice": None,
            "restoreFailed": False, "retryRead": False}


def load_state(config_dir) -> dict:
    state = _fresh()
    try:
        raw = json.loads(state_path(config_dir).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return state
    # A state file that cannot be read is not "nothing pending" (C7): the caller stops.
    if not isinstance(raw, dict):
        raise ValueError("account settings sync state")
    version = raw.get("appliedVersion")
    state["appliedVersion"] = version if isinstance(version, int) and not isinstance(version, bool) and version >= 0 else None
    state["dirty"] = [name for name in (*SECTIONS, SETUP) if name in (raw.get("dirty") or [])]
    if isinstance(raw.get("revisions"), dict):
        state["revisions"] = {k: v for k, v in raw["revisions"].items()
                              if k in (*SECTIONS, SETUP) and isinstance(v, str)}
    sent = raw.get("sent")
    if isinstance(sent, dict) and isinstance(sent.get("requestId"), str) and isinstance(sent.get("body"), dict):
        state["sent"] = {"requestId": sent["requestId"], "body": sent["body"]}
        if isinstance(sent.get("revisions"), dict):
            state["sent"]["revisions"] = sent["revisions"]
    for name in ("synced", "blocked"):
        if isinstance(raw.get(name), dict):
            state[name] = {key: str(value) for key, value in raw[name].items() if key in SECTIONS}
    notice = raw.get("notice")
    if isinstance(notice, dict) and notice.get("kind") in ("restored", "adopted"):
        state["notice"] = {"kind": notice["kind"], "first": notice.get("first") is True,
                           "sections": [name for name in SECTIONS if name in (notice.get("sections") or [])]}
    state["restoreFailed"] = raw.get("restoreFailed") is True
    state["retryRead"] = raw.get("retryRead") is True
    return state


def _save_state(config_dir, state) -> None:
    Path(config_dir).mkdir(parents=True, exist_ok=True)
    atomic_io.atomic_write_text(state_path(config_dir), json.dumps(state, ensure_ascii=False, indent=1) + "\n")


def _update(config_dir, change) -> dict:
    with _LOCK:
        state = load_state(config_dir)
        change(state)
        _save_state(config_dir, state)
        return state


def mark_dirty(config_dir, sections) -> None:
    """A local save of these sections succeeded. Kept in the folder, so it survives a restart."""
    names = [name for name in (*SECTIONS, SETUP) if name in sections]
    if not names:
        return

    def change(state):
        state["dirty"] = [name for name in (*SECTIONS, SETUP) if name in state["dirty"] or name in names]
        # Identify a save even when it changes a section back to an earlier value.
        for name in names:
            state["revisions"][name] = uuid.uuid4().hex

    _update(config_dir, change)


def log_line(config_dir, text) -> None:
    """One line in this folder's log folder: codes, versions and section names only. Never raises."""
    try:
        from datetime import datetime

        now = datetime.now()
        folder = paths.logs_dir(Path(config_dir))
        folder.mkdir(parents=True, exist_ok=True)
        with (folder / f"account-settings-{now:%Y-%m-%d}.log").open("a", encoding="utf-8") as handle:
            handle.write(f"{now:%Y-%m-%d %H:%M:%S}\t{' '.join(str(text).split())[:200]}\n")
    except Exception:  # noqa: BLE001 - a log line never stops a save or a pass
        pass


def notice_seen(config_dir) -> bool:
    _update(config_dir, lambda state: state.update(notice=None))
    return True


# ---- sections out of the local files -----------------------------------------------------------------

def _digest(value) -> str:
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()


def local_profile(config_dir) -> dict:
    # Every field, a missing one as "": the section replaces the account's profile as a whole.
    values = engine.read_profile_values(config_dir)
    return {key: str(values.get(key, "") or "") for key in engine.PROFILE_FIELD_ORDER}


def local_grid(config_dir) -> list:
    # strict: a timetable file that cannot be read is not an empty timetable to upload.
    return [[str(cell or "") for cell in row] for row in engine.read_timetable_grid(config_dir, strict=True)]


def local_bridge(config_dir) -> dict:
    """Allow-listed values the settings file itself holds, as the program reads them. A value the file
    does not hold keeps following the program's default on every PC, so it is not sent."""
    path = paths.settings_path(Path(config_dir))
    raw = engine._settings_json(path) or {}
    loaded = load_settings(path)
    section = {}
    for key in (*BRIDGE_TEXT, *BRIDGE_FLAGS):
        carried = key == "out_chat_students" and raw.get("out_student_notices") is False
        if key in raw or carried:
            section[key] = getattr(loaded, key)
    return section


_READERS = {"profile": local_profile, "grid": local_grid, "bridge": local_bridge}


def check_section(name, value) -> str:
    """"" when the server takes this section, else a reason code (never a value)."""
    if name == "profile":
        if not isinstance(value, dict):
            return "shape"
        for key, text in value.items():
            if key not in engine.PROFILE_FIELD_ORDER:
                return "unknown-field"
            if not isinstance(text, str) or len(text) > PROFILE_VALUE_MAX or _CONTROL.search(text):
                return "value"
        return ""
    if name == "grid":
        if not isinstance(value, list) or len(value) > GRID_ROWS_MAX:
            return "shape"
        for row in value:
            if not isinstance(row, list) or len(row) > GRID_CELLS_MAX:
                return "shape"
            for cell in row:
                if not isinstance(cell, str) or len(cell) > GRID_CELL_MAX or _CONTROL_BUT_NEWLINE.search(cell):
                    return "value"
        return ""
    if name == "bridge":
        if not isinstance(value, dict):
            return "shape"
        for key, item in value.items():
            if key in BRIDGE_FLAGS:
                if not isinstance(item, bool):
                    return "value"
            elif key in BRIDGE_TEXT:
                if not isinstance(item, str) or len(item) > BRIDGE_VALUE_MAX or _CONTROL.search(item):
                    return "value"
            else:
                return "unknown-field"
        return ""
    return "unknown-section"


# ---- sections into the local files (existing writers only) ---------------------------------------

def _apply_profile(config_dir, section) -> None:
    # The section replaces the account's profile: a field it does not hold is written empty.
    updates = {key: str(section.get(key, "")) for key in engine.PROFILE_FIELD_ORDER}
    engine.write_profile_values(config_dir, updates)
    saved = engine.read_profile_values(config_dir)
    if any(saved.get(key, "") != engine._profile_text(key, value) for key, value in updates.items()):
        raise OSError("profile not saved")


def _apply_grid(config_dir, section) -> None:
    grid = [[str(cell or "") for cell in row] for row in section]
    engine.write_timetable_grid(config_dir, grid)
    engine.read_timetable_grid(config_dir, strict=True)


def _apply_bridge(config_dir, section) -> None:
    values = {key: value for key, value in section.items() if key in BRIDGE_TEXT or key in BRIDGE_FLAGS}
    hotkey = values.pop("hotkey", None)
    if hotkey is not None:  # HOTKEY-SYNC-01: a restore and an adopt both take the account's hotkey
        try:
            values["hotkey"] = parse_hotkey(hotkey).text
        except ValueError:
            pass  # an unreadable hotkey text is not written; this PC keeps its own
    # A choice the section does not hold follows the program's default there, so it does here too.
    # The hotkey is never taken out of the file: a section without one leaves this PC's as it is.
    absent = [key for key in (*BRIDGE_TEXT, *BRIDGE_FLAGS) if key not in section and key != "hotkey"]
    engine.write_synced_settings(config_dir, values, absent)
    engine.read_messenger_settings(config_dir)


def apply_sections(config_dir, document, names) -> list:
    """Write the named sections of the server's document with the existing writers. Returns the names
    whose local content changed. Raises when one cannot be written; what was written stays."""
    changed = []
    for name in names:
        section = document.get(name)
        if section is None:
            continue
        if check_section(name, section):
            raise ValueError("section refused: " + name)
        before = _shown(config_dir, name, section)
        if name == "profile":
            _apply_profile(config_dir, section)
        elif name == "grid":
            _apply_grid(config_dir, section)
        else:
            _apply_bridge(config_dir, section)
        if before is None or _shown(config_dir, name, section) != before:
            changed.append(name)
    return changed


def _shown(config_dir, name, section):
    """What the program reads for this section now (for bridge: every synced choice, the hotkey too).
    None when the local file cannot be read, which counts as changed by the write."""
    try:
        if name == "bridge":
            loaded = load_settings(paths.settings_path(Path(config_dir)))
            return {key: getattr(loaded, key) for key in (*BRIDGE_TEXT, *BRIDGE_FLAGS)}
        return _READERS[name](config_dir)
    except Exception:  # noqa: BLE001
        return None


def parse_after_apply(config_dir) -> tuple[bool, str]:
    """The same parser run as [모두 저장] (engine.apply_all): the switches decide which links are needed."""
    switches = load_settings(paths.settings_path(Path(config_dir)))
    return engine.run_parser(config_dir, optional_links=engine.unused_target_fields(switches))


# ---- one pass ----------------------------------------------------------------------------------------

def _answer_code(reply) -> str:
    body = reply.get("body") if isinstance(reply, dict) else None
    return str(body.get("error") or "") if isinstance(body, dict) else ""


def _document(reply):
    """The settings of a read answer, None for a confirmed absence, or raise for anything else."""
    body = reply.get("body") if isinstance(reply, dict) else None
    if reply.get("status") != 200 or not isinstance(body, dict):
        raise LookupError("read failed")
    if body.get("status") == "none":
        return None
    settings = body.get("settings")
    if body.get("status") != "ok" or not isinstance(settings, dict) or not isinstance(settings.get("version"), int):
        raise LookupError("read shape")
    return settings


class Pass:
    """One run for one account folder. `env` is the bridge's side:

    call(route, body, deadline=None) -> {"status", "body", "unknown"}; raises Dropped when the account changed
    completed() -> bool           this folder's setup is finished
    local_write()                 context manager: the account's write lock, fenced by its token
    finish_restore()              mark this folder's setup finished (inside local_write)
    after_restore()               start the helper with the restored values (outside the lock)
    hotkey_changed()              an adopt changed this PC's hotkey: restart the running helper (outside the lock)
    log(text)
    """

    def __init__(self, config_dir, env, *, need_read):
        self.config_dir = Path(config_dir)
        self.env = env
        self.need_read = need_read
        self.state_name = ""      # none | restored | adopted | synced | unknown | failed | off; "" = nothing new
        self.server_has = None    # section names the server's document holds, once a read answered
        self.server_setup = None  # its setupCompleted, once a read answered

    # -- small helpers

    def _log(self, text):
        try:
            self.env.log(text)
        except Exception:  # noqa: BLE001 - logging never changes the pass
            pass

    def _state(self):
        with _LOCK:
            return load_state(self.config_dir)

    # -- steps

    def run(self) -> str:
        try:
            state = self._state()
        except (OSError, ValueError):
            self._log("stop=state-unreadable")
            return "unknown"
        if state["sent"] and not self._settle_sent(state["sent"]):
            return "unknown"  # nothing else is sent or read before it is settled
        completed = self.env.completed()
        # A pass after a save only uploads. It reads first when asked to (start, sign-in, [다시 확인]),
        # or after an incomplete initial offer: D3 decides before anything is sent.
        state = self._state()
        if self.need_read or (completed and (not state["appliedVersion"] or state["retryRead"])):
            if not self._read_and_apply():
                return self.state_name
        if self.env.completed():
            self._upload(retry_stale=True)
            if self.state_name == "synced":
                state = self._state()
                if state["dirty"] or state["sent"] or state["blocked"] or state["retryRead"] or not state["appliedVersion"]:
                    self.state_name = "unknown"
        return self.state_name

    def _settle_sent(self, sent) -> bool:
        """C7: the same requestId and body again. True when it is settled (applied, or refused unapplied)."""
        reply = self.env.call(WRITE_ROUTE, {"requestId": sent["requestId"], **sent["body"]})
        return self._after_write(sent, reply, retry_stale=False) != "unknown"

    def _after_write(self, sent, reply, *, retry_stale) -> str:
        status, code = reply.get("status"), _answer_code(reply)
        body = reply.get("body") if isinstance(reply.get("body"), dict) else {}
        names = [name for name in (*SECTIONS, SETUP) if name in sent["body"].get("sections", {})]

        def same_save(state, name):
            return state["revisions"].get(name) == sent.get("revisions", {}).get(name)

        if status == 200 and body.get("status") == "ok" and isinstance(body.get("version"), int):
            hashes = {name: _digest(sent["body"]["sections"][name]) for name in names if name in SECTIONS}

            def done(state):
                state["appliedVersion"] = body["version"]
                state["sent"] = None
                state["synced"].update(hashes)
                still = []
                for name in state["dirty"]:
                    if name not in names or not same_save(state, name):
                        still.append(name)
                    elif name in SECTIONS and self._local_digest(name) != hashes[name]:
                        still.append(name)  # saved again while this request was on its way
                state["dirty"] = still

            _update(self.config_dir, done)
            if not self.state_name:
                self.state_name = "synced"
            if self.server_has is not None:
                self.server_has |= set(hashes)
            if SETUP in names:
                self.server_setup = True
            self._log(f"write status=ok version={body['version']} sections={','.join(names)}")
            return "ok"
        if reply.get("unknown") or status in (0, 200, 401) or (isinstance(status, int) and status >= 500) or not isinstance(status, int):
            # Nothing says whether it was applied: it stays as sent (C7).
            self._log(f"write status=unknown http={status} sections={','.join(names)}")
            return "unknown"
        # A coded refusal: the server applied nothing and kept no record of the request.
        _update(self.config_dir, lambda state: state.update(sent=None))
        if status == 409 and code == "STALE":
            self._log(f"write status=stale sections={','.join(names)}")
            self.need_read = True
            return "stale"
        if status == 400 and code == "ACCOUNT_SETTINGS_INVALID":
            # The local save stands; the section is not offered again until it is saved again.
            section = str(body.get("section") or "")
            reason = str(body.get("reason") or "")[:40]

            def refused(state):
                refused_names = [name for name in names if name in SECTIONS and same_save(state, name)
                                 and (section not in SECTIONS or name == section)]
                for name in refused_names:
                    state["blocked"][name] = "server:" + reason
                state["dirty"] = [name for name in state["dirty"] if name not in refused_names]

            _update(self.config_dir, refused)
            self._log(f"write status=refused reason={reason} section={section}")
            return "refused"
        self._log(f"write status=refused http={status} code={code[:40]}")
        return "refused"

    def _local_digest(self, name) -> str:
        try:
            return _digest(_READERS[name](self.config_dir))
        except Exception:  # noqa: BLE001 - unreadable: never equal to what was sent
            return ""

    def _read_and_apply(self) -> bool:
        """One real read. False when the pass must stop (state_name says why)."""
        completed = self.env.completed()
        deadline = None if completed else time.monotonic() + UNFINISHED_READ_SECONDS
        reply = self.env.call(READ_ROUTE, {}, deadline)
        try:
            document = _document(reply)
        except LookupError:
            # A failed read is never "no document" (C6, C7, C11).
            self._log(f"read status=unknown http={reply.get('status') if isinstance(reply, dict) else ''}")
            self.state_name = "unknown"
            return False
        self.need_read = False
        if document is None:
            self.server_has, self.server_setup = set(), False
            self._log("read status=none")
            self.state_name = "none"
            # The server holds no version: the next write creates it (version 0).
            _update(self.config_dir, lambda state: state.update(appliedVersion=0, synced={}))
            if completed:
                # _upload offers every missing section. Do not mark an initial offer as a user save:
                # after a competing create, only real saves take precedence over that PC's values.
                self.state_name = "synced"
            return True
        version = document["version"]
        self.server_has = {name for name in SECTIONS if document.get(name) is not None}
        self.server_setup = document.get("setupCompleted") is True
        if document.get("schema") != SCHEMA:
            # A shape this program does not know: nothing is applied and nothing is sent.
            self._log(f"read status=ok version={version} stop=schema")
            self.state_name = "off"
            return False
        self._log(f"read status=ok version={version} sections={','.join(sorted(self.server_has))}")
        if not completed:
            if document.get("setupCompleted") is not True:
                self.state_name = "none"
                return True
            return self._restore(document)
        return self._adopt(document)

    def _restore(self, document) -> bool:
        """D1: an unfinished folder takes the account's finished settings and becomes finished."""
        version = document["version"]
        try:
            with self.env.local_write():
                apply_sections(self.config_dir, document, SECTIONS)
                parsed, _detail = parse_after_apply(self.config_dir)
                if not parsed:
                    raise ValueError("parser")
                hashes = {name: self._local_digest(name) for name in SECTIONS if document.get(name) is not None}

                def restored(state):
                    state.update(appliedVersion=version, dirty=[], sent=None, blocked={}, restoreFailed=False,
                                 notice={"kind": "restored", "first": True, "sections": sorted(hashes)})
                    state["synced"] = hashes

                _update(self.config_dir, restored)
                self.env.finish_restore()
        except Dropped:
            raise
        except Exception as error:  # noqa: BLE001 - the cause is logged by type only; the wizard opens
            self._log(f"restore status=failed version={version} error={type(error).__name__}")
            try:
                _update(self.config_dir, lambda state: state.update(restoreFailed=True))
            except (OSError, ValueError):
                pass
            self.state_name = "failed"
            return False
        self._log(f"restore status=ok version={version}")
        self.state_name = "restored"
        try:
            # Outside the write lock: starting the helper can take seconds. Home's own rows show its result.
            self.env.after_restore()
        except Dropped:
            raise
        except Exception as error:  # noqa: BLE001
            self._log(f"restore helper=failed error={type(error).__name__}")
        return True

    def _adopt(self, document) -> bool:
        """D3: a finished folder takes the sections it has no unsent save of."""
        version = document["version"]
        state = self._state()
        if state["appliedVersion"] == version:
            self.state_name = "synced"
            return True
        hotkey_before = hotkey_after = None
        try:
            with self.env.local_write():
                # A local save may have finished while we waited for the account lock.
                state = self._state()
                first = not state["appliedVersion"]
                keep = set(state["dirty"]) | set(state["blocked"])
                names = [name for name in SECTIONS if name in self.server_has and name not in keep]
                hotkey_before = self._local_hotkey()
                changed = apply_sections(self.config_dir, document, names)
                hotkey_after = self._local_hotkey()
                if changed:
                    parse_after_apply(self.config_dir)  # as a card save: Home's checks show a parser problem
                # A retained local section must be compared with this version's server value,
                # even when the teacher returned it to exactly the previous version's value.
                hashes = {name: self._local_digest(name) if name in names else _digest(document[name])
                          for name in self.server_has}

                def adopted(current):
                    current["appliedVersion"] = version
                    current["synced"] = hashes
                    if changed:
                        current["notice"] = {"kind": "adopted", "first": first, "sections": changed}

                _update(self.config_dir, adopted)
        except Dropped:
            raise
        except Exception as error:  # noqa: BLE001 - nothing is marked applied; the next start reads again
            self._log(f"adopt status=failed version={version} error={type(error).__name__}")
            self.state_name = "failed"
            return False
        self._log(f"adopt status=ok version={version} changed={','.join(changed)} kept={','.join(sorted(keep & set(SECTIONS)))}")
        self.state_name = "adopted" if changed else "synced"
        if hotkey_after is not None and hotkey_after != hotkey_before:
            # HOTKEY-SYNC-01: outside the write lock, like after_restore. The helper waits for a press it
            # is handling before it closes. A failure changes nothing saved: Home's helper row shows it.
            try:
                self.env.hotkey_changed()
                self._log("adopt hotkey=changed helper=restarted")
            except Dropped:
                raise
            except Exception as error:  # noqa: BLE001
                self._log(f"adopt hotkey=changed helper=failed error={type(error).__name__}")
        return True

    def _local_hotkey(self):
        """This folder's saved hotkey text, or None when the settings file cannot be read."""
        try:
            return load_settings(paths.settings_path(self.config_dir)).hotkey
        except Exception:  # noqa: BLE001
            return None

    def _upload(self, *, retry_stale) -> None:
        state = self._state()
        if state["sent"] or state["appliedVersion"] is None and self.server_has is None:
            return
        wanted = [name for name in SECTIONS if name in state["dirty"]]
        if self.server_has is not None:
            # A section the server never got goes up from a finished folder, like the first upload.
            wanted += [name for name in SECTIONS if name not in self.server_has and name not in wanted]
        sections, blocked, unread = {}, {}, []
        for name in wanted:
            try:
                value = _READERS[name](self.config_dir)
            except Exception:  # noqa: BLE001 - an unreadable local file is not uploaded as empty
                unread.append(name)
                continue
            reason = check_section(name, value)
            if reason:
                # The teacher's value stays on this PC as it is; it is neither cut nor sent.
                blocked[name] = "local:" + reason
                continue
            digest = _digest(value)
            if state["synced"].get(name) == digest and (self.server_has is None or name in self.server_has):
                continue  # the server already has exactly this
            sections[name] = value
        if SETUP in state["dirty"] or self.server_setup is False:
            wanted.append(SETUP)
            if self.server_setup is not True:
                sections[SETUP] = True  # only a finished folder uploads (run), so this is true

        revisions = state["revisions"]

        def settle(current):
            # An unreadable section missing on the server must stay pending without
            # becoming a user edit. Re-read before offering it in case another PC filled it.
            if self.server_has is not None:
                current["retryRead"] = any(name not in self.server_has for name in unread)
            # Only a section collected at this exact save revision can be acknowledged.
            collected = {name for name in wanted if current["revisions"].get(name) == revisions.get(name)}
            for name in collected:
                if name in blocked:
                    current["blocked"][name] = blocked[name]
                elif name not in unread:
                    current["blocked"].pop(name, None)
            # What needs no send is no longer pending; a blocked or unread section stays pending.
            current["dirty"] = [name for name in current["dirty"]
                                if name not in collected or name in sections or name in blocked or name in unread]

        state = _update(self.config_dir, settle)
        if blocked:
            self._log("upload blocked=" + ",".join(f"{name}:{reason}" for name, reason in sorted(blocked.items())))
        if not sections:
            return
        body = {"version": state["appliedVersion"] or 0, "sections": sections}
        if len(json.dumps(body, ensure_ascii=False).encode("utf-8")) > BODY_MAX_BYTES - 200:
            self._log("upload blocked=too-large")
            return
        # Revisions stay local, including on replay. They never enter the request body.
        sent = {"requestId": "as-" + uuid.uuid4().hex, "body": body, "revisions": revisions}
        # Written before the request leaves: an answer that never comes finds it here after a restart.
        _update(self.config_dir, lambda current: current.update(sent=sent))
        reply = self.env.call(WRITE_ROUTE, {"requestId": sent["requestId"], **body})
        outcome = self._after_write(sent, reply, retry_stale=retry_stale)
        if outcome == "stale" and retry_stale:
            # Another PC saved first: take its other sections, then this PC's pending ones go on top once.
            if self._read_and_apply() and self.env.completed():
                self._upload(retry_stale=False)


def status_view(config_dir) -> dict:
    """What the screen may know from the folder: the one-time notice and what is not uploaded."""
    try:
        state = load_state(config_dir)
    except (OSError, ValueError):
        return {"notice": None, "blocked": [], "pending": True, "restore_failed": False}
    return {"notice": state["notice"], "blocked": sorted(state["blocked"]),
            "pending": bool(state["dirty"] or state["sent"] or state["retryRead"]), "restore_failed": state["restoreFailed"]}
