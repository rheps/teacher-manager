"""REG-REASON-AI-01 (owner 2026-12-07): the reason of a line that was not registered, written by the AI.

The 등록내역 tab of the note window shows one sentence under a line that was not registered or whose result is
not known. That sentence was a fixed one per case (capture_view._action_state). Here the helper asks the
teacher's chosen AI once per note for the sentences of all such lines, checks the answer and keeps it on this PC.
The window only reads the kept file (BOARD-01: no AI or server call when a note is opened); a line without a
kept sentence shows the fixed one.

Rules of this module
1. Only confirmed facts go to the AI: per line its kind, place name, date and time, title, the saved status and
   server code and what that status and code always mean (MEANINGS below, one place), and the title, time and
   status of the note's other lines. Never the account, a Google id, a claim id, a path, a log line, or the
   text of the item.
2. One request per note and per set of line states. It is never sent again by itself: every line that was
   asked for is marked (`tried`) with its state whatever the outcome (C7, AI-PROVIDER-01). A new state of a
   line (another status or code) is a new question.
3. A kept sentence is shown only while the line still has the status and code it was written for.
4. Nothing here changes the outbox, the history, the message file or a registration.
"""

from __future__ import annotations

import json
import re
import time
from datetime import date, datetime, timedelta
from pathlib import Path

from brity_bridge import account_sessions, ai_provider, atomic_io, outbox, paths, status_log

FIRST_WAIT = 90.0        # seconds after the helper's start before the first look
POLL = 60.0              # then one look a minute; one note (one request) per look at most
MAX_AGE_DAYS = 7         # notes handed over longer ago are not asked about (the outbox's own 7 days)
TEXT_MAX = 200           # letters of one kept sentence
TEXT_MIN = 8
MAX_LINES = 20           # lines of one note that are asked about in the one request

_PERMISSION_CODE = "GOOGLE_PERMISSION_REQUIRED"   # that line says what to do itself: it keeps its fixed sentence
_UNKNOWN = frozenset({"unknown", "needs-decision"})
_SOURCE_HASH_RE = re.compile(r"^[0-9a-f]{64}$")
_HANGUL_RE = re.compile(r"[가-힣]")
# What a sentence may not carry: an address, a link, a code name, or a press the screen does not have.
_FORBIDDEN_RE = re.compile(r"@|https?:|[A-Z]{3,}_[A-Z_]{2,}|눌러|누르|클릭|버튼")

# What a saved status or server code always means when it is there. Nothing else is told as a cause (C11).
STATE_WORDS = {"unknown": "결과 모름", "needs-decision": "결과 모름", "refused": "서버가 거절", "rejected": "등록 안 됨"}
MEANINGS = {
    "unknown": "프로그램이 이 줄의 등록 결과를 확인하지 못했다. Google에 이미 만들어졌을 수도 있고 만들어지지 않았을 수도 있다. 프로그램은 이 줄을 스스로 다시 보내지 않는다.",
    "refused": "Teacher Manager 서버가 이 줄을 등록하지 않고 거절했다.",
    "rejected": "이 줄은 등록되지 않은 것으로 끝났다.",
    "REGISTRATION_INTENT_CONFLICT": "같은 쪽지 안에 종류·등록할 곳·날짜·제목이 같은 등록이 서버에 이미 있고 그 내용이 이 줄과 달라서, 서버가 이 줄을 Google에 보내지 않았다.",
    "GOOGLE_REGISTRATION_REJECTED": "Google이 이 항목의 등록 요청을 받아들이지 않았다. Google이 밝힌 까닭은 이 컴퓨터에 전해지지 않았다.",
}
NO_MEANING = "이 코드의 뜻은 확인되지 않았다."

# A failure of these is about the company, the key, the program or the day's quota, not about the note: no other
# note is asked about for the rest of the day in this process.
_PAUSE_REASONS = frozenset({
    "daily-limit", "cli-limit", "key-missing", "key-invalid", "forbidden", "billing", "model-unavailable",
    "cli-login", "cli-missing", "cli-updating", "cli-unchecked", "cli-unverified",
    # NOTE-AI-KEYS-01: through the server's key (note_ai_server): the day's counts, or this PC is signed out.
    "server-daily-limit", "key-daily-limit", "key-refused", "signed-out",
    # OWN-KEY-CAP-01: the day's cap on requests with the teacher's own key.
    "own-key-daily-limit", "own-key-count-unread",
})

_PROMPT = """당신은 학교 선생님이 쓰는 프로그램이 쪽지에서 뽑은 일정·할 일을 Google Calendar·Google Tasks에 등록하다가, 등록하지 못했거나 결과를 확인하지 못한 줄마다 선생님이 읽을 이유 설명을 씁니다. 아래 [사실]에 적힌 것만 근거로 씁니다.

규칙
1. [사실]에 없는 원인을 짐작해 쓰지 않습니다. 인터넷·로그인·권한·설정·Google 장애 탓을 하지 않습니다. [사실]에 원인이 없으면 "원인은 확인하지 못했어요"라고 씁니다.
2. 상태가 `결과 모름`인 줄에는 "Google에 이미 만들어졌을 수 있어요"라는 사실을 반드시 넣습니다. 등록되지 않았다고 단정하지 않습니다.
3. 버튼·메뉴·화면 조작을 안내하지 않습니다. 프로그램이 다시 시도한다고 쓰지 않습니다. 해결 방법을 지어내지 않습니다.
4. 줄마다 선생님이 읽기 쉬운 해요체 한두 문장, 80자 안팎(길어도 150자 이내)으로 씁니다. 그 줄 자신의 제목·날짜·시간·등록할 곳은 화면의 같은 줄에 이미 보이므로 다시 쓰지 않습니다. 영어 코드 이름과 번호(ID)는 쓰지 않습니다.
5. 같은 쪽지의 다른 줄과의 관계는 [사실]로 확인될 때만(예: 같은 날 같은 제목의 다른 줄) 그 다른 줄의 시간을 [사실]에 적힌 그대로 들어 설명합니다.
6. 답은 JSON 하나입니다: {"lines":[{"id":"L1","text":"…"}]}. `explain`의 모든 줄을 id마다 한 번씩 넣고, 다른 글은 쓰지 않습니다.

[사실]
"""


def wanted(status: str, code: str = "") -> bool:
    """A line whose reason the AI is asked for: not registered, or its result is not known."""
    status = str(status or "")
    return status in _UNKNOWN or status == "refused" or (status == "rejected" and code != _PERMISSION_CODE)


def mark(status: str, code: str = "") -> str:
    """The state a sentence was written for."""
    return f"{status or ''}|{code or ''}"


def _path(config_dir, source_hash: str) -> Path:
    return paths.bridge_state_dir(Path(config_dir)) / "reg-reasons" / f"{source_hash}.json"


def read(config_dir, source_hash: str) -> dict:
    """The kept file of one note: {"lines": {key: {"mark", "text"}}, "tried": {key: mark}}. {} when there is none
    or it cannot be read (the window then shows the fixed sentences)."""
    if not _SOURCE_HASH_RE.fullmatch(str(source_hash or "")):
        return {}
    try:
        value = json.loads(_path(config_dir, source_hash).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(value, dict):
        return {}
    return {"lines": value["lines"] if isinstance(value.get("lines"), dict) else {},
            "tried": value["tried"] if isinstance(value.get("tried"), dict) else {}}


def clean(text, unknown: bool = False) -> str:
    """One sentence as it may be kept and shown, or "": plain letters on one line, Korean, within TEXT_MAX,
    without an address, link, code name or a press. For a line whose result is not known the sentence has to
    say that it may already be in Google (C7)."""
    if not isinstance(text, str):
        return ""
    text = " ".join(text.split())
    if not (TEXT_MIN <= len(text) <= TEXT_MAX) or not _HANGUL_RE.search(text) or _FORBIDDEN_RE.search(text):
        return ""
    if "<" in text or ">" in text:
        return ""
    if unknown and not ("이미" in text and ("수 있" in text or "수도" in text)):
        return ""
    return text


def shown(saved, key: str, status: str, code: str = "") -> str:
    """The kept sentence of this line for the state it has now, or ""."""
    row = ((saved or {}).get("lines") or {}).get(key) if key else None
    if not isinstance(row, dict) or not wanted(status, code) or row.get("mark") != mark(status, code):
        return ""
    return clean(row.get("text"), str(status) in _UNKNOWN)


def facts(entry, profile=None, today: date | None = None) -> list[dict]:
    """Every line of one outbox entry: {"key", "status", "code", "kind", "place", "when", "title", "wanted"}."""
    from brity_bridge import capture_view

    state = outbox.entry_state(entry)
    rows = []
    for action, shown_state in zip(entry["actions"], state["actions"]):
        kind = str(action.get("kind") or "")
        if kind not in ("calendar", "task"):
            continue
        payload = action.get("payload") if isinstance(action.get("payload"), dict) else {}
        status, code = str(shown_state.get("status") or ""), str(shown_state.get("code") or "")
        rows.append({
            "key": str(action.get("actionKey") or ""), "status": status, "code": code,
            "kind": "캘린더 일정" if kind == "calendar" else "할 일",
            "place": capture_view._place(kind, str(action.get("target") or ""), str(action.get("googleTargetId") or ""),
                                         payload, {}, profile),
            "when": capture_view._item_date_text(kind, payload, today or date.today()),
            "title": str((payload.get("summary") if kind == "calendar" else payload.get("title")) or "")[:200],
            "label": capture_view._action_state(kind, status, code)["status"]["label"],
            "wanted": wanted(status, code) and not state.get("skipped"),
        })
    return rows


def build_prompt(rows, asked) -> tuple[str, dict]:
    """(the request text, {line id: row}) for the rows in `asked` (their keys); the other rows go as context."""
    ids, explain, others = {}, [], []
    for row in rows:
        if row["key"] in asked:
            line_id = f"L{len(explain) + 1}"
            ids[line_id] = row
            explain.append({
                "id": line_id, "kind": row["kind"], "place": row["place"], "when": row["when"], "title": row["title"],
                "state": STATE_WORDS.get(row["status"], row["status"]),
                "state_meaning": MEANINGS["unknown" if row["status"] in _UNKNOWN else row["status"]],
                **({"code": row["code"], "code_meaning": MEANINGS.get(row["code"], NO_MEANING)} if row["code"] else {}),
            })
        else:
            others.append({"kind": row["kind"], "place": row["place"], "when": row["when"], "title": row["title"],
                           "state": row["label"]})
    body = json.dumps({"explain": explain, "other_lines_of_this_note": others}, ensure_ascii=False, indent=1)
    return _PROMPT + body + "\n", ids


def check(answer, ids) -> dict:
    """{action key: sentence} of the answer's lines that name an asked line once and pass clean()."""
    raw = re.sub(r"^```[A-Za-z]*\s*|\s*```$", "", str(answer or "").strip()).strip()
    spec = None
    try:
        spec = json.loads(raw)
    except ValueError:
        start = raw.find("{")
        if start >= 0:
            try:
                spec = json.JSONDecoder().raw_decode(raw[start:])[0]
            except ValueError:
                spec = None
    lines = spec.get("lines") if isinstance(spec, dict) else None
    kept, seen = {}, set()
    for line in lines if isinstance(lines, list) else []:
        line_id = line.get("id") if isinstance(line, dict) else None
        if not isinstance(line_id, str) or line_id not in ids:
            continue
        if line_id in seen:   # the same line twice: which one is meant is not known
            kept.pop(ids[line_id]["key"], None)
            continue
        seen.add(line_id)
        text = clean(line.get("text"), ids[line_id]["status"] in _UNKNOWN)
        if text:
            kept[ids[line_id]["key"]] = text
    return kept


def _open(rows, saved) -> list[dict]:
    """The wanted rows that have no kept sentence and were not asked about in the state they have now."""
    lines, tried = (saved or {}).get("lines") or {}, (saved or {}).get("tried") or {}
    return [row for row in rows if row["wanted"] and row["key"]
            and tried.get(row["key"]) != mark(row["status"], row["code"])
            and (lines.get(row["key"]) or {}).get("mark") != mark(row["status"], row["code"])]


def _log(config_dir, ok: bool, source_hash: str, line: str) -> None:
    """Codes, counts and milliseconds only. Never a title, the answer, a key or a name."""
    try:
        status_log.append_log(paths.logs_dir(Path(config_dir)), ok, "reg-reason", source_hash, line)
    except (OSError, ValueError):
        pass


def _store(config_dir, source_hash: str, saved: dict, asked, kept: dict, provider: str, model: str) -> None:
    lines, tried = dict(saved.get("lines") or {}), dict(saved.get("tried") or {})
    for row in asked:
        tried[row["key"]] = mark(row["status"], row["code"])
        if row["key"] in kept:
            lines[row["key"]] = {"mark": mark(row["status"], row["code"]), "text": kept[row["key"]]}
    path = _path(config_dir, source_hash)
    path.parent.mkdir(parents=True, exist_ok=True)
    atomic_io.atomic_write_text(path, json.dumps(
        {"v": 1, "lines": lines, "tried": tried, "provider": provider, "model": model,
         "at": datetime.now().strftime("%Y-%m-%d %H:%M:%S")}, ensure_ascii=False, indent=1) + "\n")


def make(config_dir, source_hash: str, transport=None, still_current=None) -> dict:
    """One note: at most one request for all its open lines. Returns {"state": "none" | "not-sent" | "failed" |
    "made", "reason", "pause"}. Never raises for an AI failure."""
    from brity_bridge import pipeline, structure_summary
    from brity_bridge.settings import CLI_PROVIDERS, load_settings, summary_selection

    config_dir = Path(config_dir)
    entry = outbox.read_entry(config_dir, source_hash)
    if entry is None:
        return {"state": "none"}
    saved = read(config_dir, source_hash)
    rows = facts(entry, pipeline._load_profile(config_dir))
    asked = _open(rows, saved)[:MAX_LINES]
    if not asked:
        return {"state": "none"}
    settings_path = paths.settings_path(config_dir)
    settings = load_settings(settings_path)
    # The AI the teacher chose, by the summary's own one-send path (SUMMARY-MODEL-02). No other company is tried.
    provider, model, effort, _chosen = summary_selection(settings)
    api_key = str(getattr(settings, f"{provider}_api_key", "") or "").strip()
    # NOTE-AI-KEYS-01: these lines are 등록 work; the server's 등록 key sends them when it holds one.
    server = None
    if provider == "gemini":
        from brity_bridge import note_ai_server

        server = note_ai_server.sender(config_dir, "register", api_key)
    if provider in CLI_PROVIDERS:
        from brity_bridge import ai_cli

        known = ai_cli.cached_status(provider) or {}
        if known.get("state") in ("missing", "login", "updating"):   # no sign-in: nothing is run
            return {"state": "not-sent", "reason": f"cli-{known['state']}", "pause": True}
    elif server is None and (not api_key or not ai_provider.key_sendable(api_key)):
        return {"state": "not-sent", "reason": "key-missing", "pause": True}
    elif not ai_provider.model_sendable(provider, model, ai_provider.cached_model_ids(settings_path, provider)):
        return {"state": "not-sent", "reason": "model-unavailable", "pause": True}
    prompt, ids = build_prompt(rows, {row["key"] for row in asked})
    codes = ",".join(sorted({f"{row['status']}:{ai_provider.safe_code(row['code']) or '-'}" for row in asked}))[:90]
    who = f"provider={ai_provider.safe_code(provider) or '-'} model={ai_provider.safe_code(model) or '-'}"
    began = time.monotonic()
    try:
        text, _meta = structure_summary.send_once(provider, api_key, model, effort, prompt, transport,
                                                  purpose="register", config_dir=config_dir, server=server)
    except structure_summary.SummaryFailure as failure:
        ms = int((time.monotonic() - began) * 1000)
        reason = ai_provider.safe_code(failure.reason) or "error"
        pause = failure.reason in _PAUSE_REASONS
        if failure.reason in ("cli-login", "cli-missing", "cli-updating", "cli-unchecked", "cli-unverified",
                              "key-missing", "key-invalid", "signed-out"):
            # The program or the key refused before any request to a model: nothing was asked yet.
            _log(config_dir, False, source_hash, f"reg-reason-not-sent reason={reason} lines={len(asked)} ms={ms}")
            return {"state": "not-sent", "reason": reason, "pause": True}
        if still_current is None or still_current():
            _store(config_dir, source_hash, saved, asked, {}, provider, model)   # asked once: not asked again (C7)
        _log(config_dir, False, source_hash,
             f"reg-reason-fail reason={structure_summary.failure_code(failure.reason, failure.detail)} lines={len(asked)} codes={codes} {who} ms={ms}")
        return {"state": "failed", "reason": reason, "pause": pause}
    ms = int((time.monotonic() - began) * 1000)
    kept = check(text, ids)
    if still_current is not None and not still_current():
        return {"state": "failed", "reason": "account-changed"}
    _store(config_dir, source_hash, saved, asked, kept, provider, model)
    _log(config_dir, bool(kept), source_hash, f"reg-reason-ok lines={len(asked)} kept={len(kept)} codes={codes} {who} ms={ms}")
    return {"state": "made", "kept": len(kept), "lines": len(asked)}


def next_note(config_dir, account: str, now: datetime | None = None) -> str:
    """The newest note of this account whose registration ended with a line that has no reason yet, or "".
    A note with a line still waiting, an older note, a skipped note and a note whose 요약정리 is being made now
    (the same per-minute limit) are left for a later look."""
    from brity_bridge import structure_summary

    clock = now or datetime.now(outbox.KST)
    found = []
    for entry in outbox.Outbox(config_dir).entries():
        try:
            source_hash = entry["capture"]["sourceHash"]
            if entry["email"] != str(account or "").casefold() or entry.get("choice") == "skip":
                continue
            captured = datetime.fromisoformat(entry["capture"]["capturedAt"])
            if clock - captured > timedelta(days=MAX_AGE_DAYS):
                continue
            results = {r["actionKey"]: r.get("status") for r in entry.get("results") or []}
            if any(results.get(a["actionKey"]) not in outbox.TERMINAL for a in entry["actions"]):
                continue   # the registration has not ended
            if not any(wanted(r.get("status"), r.get("code", "")) for r in entry.get("results") or []):
                continue
            if not _open(facts(entry), read(config_dir, source_hash)):
                continue
            if structure_summary.status(config_dir, source_hash).get("state") == "running":
                continue
            found.append((captured, source_hash))
        except (KeyError, TypeError, ValueError, AttributeError):
            continue   # an entry that cannot be read is not asked about
    return max(found)[1] if found else ""


def loop(config_dir_of, stop, idle=None) -> None:
    """The helper's thread. One look a minute while the account is signed in and no press is being handled; a
    look asks about one note at most."""
    paused = None
    wait = FIRST_WAIT
    while not stop.wait(wait):
        wait = POLL
        try:
            if paused == date.today():
                continue
            config_dir = Path(config_dir_of())
            session = account_sessions.read_state(config_dir)
            token = (session.get("account"), session.get("generation"))
            if session.get("phase") != "active" or not token[0] or (idle is not None and not idle()):
                continue
            source_hash = next_note(config_dir, token[0])
            if not source_hash:
                continue

            def still_current() -> bool:
                try:
                    now = account_sessions.read_state(config_dir)
                except Exception:  # noqa: BLE001 - not known: nothing is kept
                    return False
                return now.get("phase") == "active" and (now.get("account"), now.get("generation")) == token

            if make(config_dir, source_hash, still_current=still_current).get("pause"):
                paused = date.today()
        except Exception:  # noqa: BLE001 - signed out or a file is busy: looked at again later
            continue
