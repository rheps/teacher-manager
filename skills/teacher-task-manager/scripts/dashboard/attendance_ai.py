"""AI attendance input, the PC's half (database design §7.3; SHEET-AI-01 to -04, AI-KEY-02, C7).

The server builds the Gemini request, then checks and writes its answer. Nothing here logs, and no
sentence or Gemini reply is written to disk.

AI-ATT-SERVER-01 (owner 2026-12-10 「근데 선생님들대부분 자기결제도없고 api키 받으라고하면 아무도안할거야」,
「응 둘다해보자. 비용각오할생각하고있어」): when the teacher's chosen AI is Gemini, the server makes the Gemini send
(``/v1/data/ai/gemini``, the route the phone uses since PHONE-VOICE-01) through Vertex AI as its own account and
answers what ai/apply reads. No Gemini key of this PC is read; the operator's project pays. The server counts every
send before it goes (100 a teacher a day, phone and PC together; 3 an input) and retries 429/5xx at 5 and 15 seconds.

The PC's own-key path is kept, only locked (owner 2026-12-10 「각 cli 또는 api키 입력기능을 없애지마. 살려둬.
잠깐잠궈두는거야. 나중에 감당안되면 개인 api 또는 구독으로 돌릴거야」): when the server answers AI_SERVER_OFF (its
Gemini switched off, server.js AI_SERVER_GEMINI=off), this PC sends the same request with its own Gemini key as before
AI-ATT-SERVER-01, and with no key says so (SERVER_OFF_MESSAGE, no screen to open: AI-SUB-01 draws no key box).

Entry point::

    run_attendance_ai_input(data_call, get_gemini_key, sentence, month=None, *, year=None,
                            resume=None, transport=None, sleep=time.sleep, other_ai=None) -> dict

AI-ATT-01 (owner 2026-11-25): ``other_ai`` is None when the teacher's chosen AI is Gemini (the server
sends it, above). For another choice it is ``chosen_ai_sender(settings)``: the server's instruction and
schema go once to that AI, and its JSON answer is handed to the server in the shape the server already
reads. The server still checks every student, date and category and still does every write.

``month`` is the month shown in the table (``yyyy-mm``). Since AI-ATT-EDIT-02 (owner 2026-12-03) the
server sends a correction to the AI with the live rows of that month, unless the sentence names its
own months; a new entry still takes its dates from the sentence, and no month means this month (D27). Run inputs one at a time, from a queue: each call is independent, and an
``unknown`` result holds only its own sentence.

``data_call(route, body)`` returns ``{"status": int, "body": dict or None, "unknown": bool}``, as
``ServerSessionClient.data_call(route, body).reply()`` does. ``route`` is the full path
(``/v1/data/ai/prepare``). Coded errors stay as ``{error, message?, ...}`` in ``body``, and
``unknown: true`` means a write got no answer. ``data_call`` owns the replays of a lost answer, same
request ID and same body (database design §6.2). There is one retry owner (OBS-04), so this module
never calls it twice for one request within a run.

``get_gemini_key()`` returns this PC's key or an empty value; it is read only when the server's Gemini is off.

``transport(url, headers, body_bytes, timeout)`` returns ``(status, text)``, as in
``brity_bridge.gemini_analyze``. Tests inject it and ``sleep``.

One run can take minutes: up to three Gemini sends of 60 seconds each and 20 seconds of waits, made by the
server's ai/gemini or, with the server's Gemini off, by this PC.

The returned dict::

    state             what the result line shows (below)
    message           Korean text for that line, possibly empty
    rows              rows entered or changed, as the server gave them; [] otherwise:
                      recordId, version, date, studentLabel, category, kind, reason, period,
                      reportStatus, attachmentStatus; on a first answer to a correction also
                      changes: [{field, from, to}]. A replayed answer has no changes.
    updated_existing  True when rows are a correction of existing rows
    unknown           True when the write may have happened and could not be confirmed
    code              the server's code, or ""
    fix               the one fix for "blocked" and "signin_required", or "":
                      gemini-key   기본 설정 → AI 연결 열기 (another chosen AI without its key; screen only)
                      class-settings   학급 설정 열기
                      roster       학생·학부모 명단 고치기
                      holidays     휴일 추가
                      sign-in      다시 로그인
    record_id         the existing row a duplicate was refused against, or ""
    calendar_year     the year with no holidays, with code HOLIDAYS_MISSING; None otherwise
    resume            only with unknown: keep it in memory, never on disk, and pass it back as
                      resume= on ↻, never by itself
    year              the school year of this input, when known
    confirm           with state confirm: {studentLabel, from, to, reportStatus?, attachmentStatus?} for the
                      older 신고서/첨부 answer, or {kind: "edits", span} for a correction (AI-ATT-EDIT-02),
                      whose rows also carry edit {field: value} and changes [{field, from, to}]; None otherwise

The states, and what each means for the sentence box:

    applied           green 입력함. Clear the box.
    check_required    amber 확인 필요 with message. Nothing was written. The box stays.
    blocked           amber line with message and fix. Nothing was written. The box stays.
    stale             amber G5 text, then read. Nothing was written. The box stays.
    expired           grey 입력되지 않았어요. Nothing was written. Unlock the box.
    unknown           amber 결과 확인 못 함 with the G4 text. Lock the box until ↻ or an edit.
    unavailable       server not reached before anything was sent to Gemini. The box stays.
    signin_required   the session ended before the server read the request. The box stays.
    confirm           a correction of existing rows (AI-ATT-EDIT-02) or the older 신고서/첨부 change over a
                      range (owner 2026-11-16). Nothing was written; rows are the rows to change and the
                      screen writes them only when the teacher confirms (C7).

There is no 다른 입력 처리 중 state: the server has no shared lock that an input waits for.
"""
from __future__ import annotations

import json
import time
import uuid
from dataclasses import replace

PREPARE_ROUTE = "/v1/data/ai/prepare"
APPLY_ROUTE = "/v1/data/ai/apply"
# AI-ATT-SERVER-01: the server's Gemini send. It writes no attendance, only its send counts.
GEMINI_ROUTE = "/v1/data/ai/gemini"

# The attendance sender accepts this endpoint and this model only (AI-KEY-02). Since AI-KEY-04 the
# messenger analysis also uses Flash-Lite only (brity_bridge.settings.ALLOWED_GEMINI_MODELS).
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
GEMINI_MODEL = "gemini-3.5-flash-lite"
GEMINI_TIMEOUT_SECONDS = 60.0
GEMINI_REQUEST_KEYS = frozenset({"model", "input", "store", "response_format"})

# SHEET-AI-01: these replies are tried again at 5 and 15 seconds, always before any write.
GEMINI_TRANSIENT = frozenset({429, 500, 502, 503, 504})
GEMINI_RETRY_DELAYS = (5.0, 15.0)

NO_KEY_MESSAGE = "AI 출결 입력을 쓸 수 없어요."
# The server's Gemini is switched off (AI_SERVER_OFF) and this PC holds no key of its own.
SERVER_OFF_MESSAGE = "Teacher Manager가 제공하는 AI가 지금 꺼져 있어 AI 출결 입력을 쓸 수 없어요."
SERVER_UNREACHABLE_MESSAGE = "서버에 연결하지 못했어요"
SIGNIN_MESSAGE = "Teacher Manager에 다시 로그인해 주세요."
FAILED_MESSAGE = "AI 출결 입력을 처리하지 못했습니다. 입력 문장을 남겨 두었습니다. 잠시 뒤 [AI로 입력]을 다시 눌러 주세요."
RATE_LIMIT_MESSAGE = "Gemini 무료 사용량(1분에 15번)을 넘었어요. 입력 문장을 남겨 두었습니다. 1분 뒤 [AI로 입력]을 다시 눌러 주세요."
NOT_ENTERED_MESSAGE = "입력되지 않았어요"
# AI-ATT-SERVER-01: the server's daily count (AI_DAILY_LIMIT) as said on the PC.
DAILY_LIMIT_MESSAGE = "오늘 쓸 수 있는 AI 출결 입력 횟수를 모두 썼어요. 내일 다시 쓰거나 월별 출결 현황 기록 시트에 직접 적어 주세요."
# SCREENS G4 and G5.
UNKNOWN_MESSAGE = "저장됐는지 확인하지 못했어요. 서버에 연결되면 창 위쪽 [새로 읽기] 버튼(↻)을 눌러 확인해 주세요."
STALE_MESSAGE = "다른 컴퓨터에서 먼저 바뀌어 저장하지 않고 다시 읽었어요. 바뀐 내용을 확인한 뒤 다시 해 주세요."

_FIX_BY_CODE = {"AI_INPUT_OFF": "class-settings", "ROSTER_EMPTY": "roster", "HOLIDAYS_MISSING": "holidays"}
_NOT_ENTERED_CODES = frozenset({"AI_INPUT_EXPIRED", "AI_INPUT_REJECTED"})
_ANSWER_STATES = frozenset({"applied", "rejected", "needs-new-entry", "needs-confirm"})
# AI-ATT-SERVER-01: ai/gemini answered AI_SERVER_OFF, so this PC's own key sends (the locked path).
_SERVER_OFF = object()


def run_attendance_ai_input(data_call, get_gemini_key, sentence="", month=None, *, year=None, resume=None,
                            transport=None, sleep=time.sleep, other_ai=None, on_ai=None) -> dict:
    """Runs one press of [AI로 입력], or with ``resume`` replays a lost apply once (§7.3).
    ``on_ai(label)``: told the AI and model the sentence is sent with, just before it is sent."""
    run = _Run(data_call, get_gemini_key, transport or _default_transport, sleep, other_ai)
    run.on_ai = on_ai
    if resume is not None:
        return run.resume(resume)
    return run.start(sentence, year, month)


def _default_transport(url, headers, body, timeout):
    # The same HTTP transport as messenger analysis (§7.3). Not checked on a school PC yet (UPD-01).
    from brity_bridge.gemini_analyze import _default_transport as transport
    return transport(url, headers, body, timeout)


def _outcome(state, message, *, rows=None, updated_existing=False, unknown=False, code="", fix="",
             record_id="", calendar_year=None, resume=None, year=None, confirm=None) -> dict:
    return {"state": state, "message": message, "rows": rows or [], "updated_existing": updated_existing,
            "unknown": unknown, "code": code, "fix": fix, "record_id": record_id, "calendar_year": calendar_year,
            "resume": resume, "year": year, "confirm": confirm}


def _answered(reply) -> bool:
    """An answer the server stands behind. Anything else may hide a committed write (C7)."""
    status, body = reply.get("status"), reply.get("body")
    if reply.get("unknown") or not isinstance(status, int) or not isinstance(body, dict):
        return False
    if 200 <= status < 300:
        return True
    code = body.get("error")
    return status >= 400 and isinstance(code, str) and bool(code) and code != "INTERNAL_ERROR"


def _call(data_call, route, body):
    """The server's answer, or None when there is none to rely on."""
    try:
        reply = data_call(route, body)
    except Exception:  # noqa: BLE001 - a call that ended without an answer is not "nothing happened".
        return None
    return reply if isinstance(reply, dict) and _answered(reply) else None


def _request_allowed(request) -> bool:
    return (isinstance(request, dict) and set(request) == GEMINI_REQUEST_KEYS
            and request["model"] == GEMINI_MODEL and request["store"] is False)


def _reply_for_server(text):
    """Only what the server's parser reads; a reply that is not JSON reaches it as null."""
    try:
        reply = json.loads(text)
    except (TypeError, ValueError):
        return None
    return {"status": reply.get("status"), "steps": reply.get("steps")} if isinstance(reply, dict) else None


def _send_to_gemini(request, key, sends_left, transport, sleep):
    """Returns (http status, reply for the server, sends used). No answer at all is status 0."""
    payload = json.dumps(request, ensure_ascii=False).encode("utf-8")
    headers = {"Content-Type": "application/json", "x-goog-api-key": key}
    status, used = 0, 0
    for attempt in range(len(GEMINI_RETRY_DELAYS) + 1):
        if used >= sends_left:
            break
        if attempt:
            sleep(GEMINI_RETRY_DELAYS[attempt - 1])
        used += 1
        try:
            status, text = transport(GEMINI_URL, headers, payload, GEMINI_TIMEOUT_SECONDS)
        except Exception:  # noqa: BLE001 - only the listed replies are tried again (SHEET-AI-01).
            return 0, None, used
        if 200 <= status < 300:
            return status, _reply_for_server(text), used
        if status not in GEMINI_TRANSIENT:
            break
    return status, None, used


# ---------- AI-ATT-01: the teacher's chosen AI when it is not Gemini ----------

OTHER_AI_PROMPT = ("아래 JSON의 instruction대로 처리하세요. 답은 설명이나 코드 블록 없이, "
                   "정해진 형식의 JSON 객체 하나만 적으세요.\n\n")
OTHER_AI_AGAIN = "[AI로 입력]을 다시 눌러 주세요."
OTHER_AI_KEPT = " 입력 문장을 남겨 두었습니다."
# Reasons whose words in ai_provider.failure_message say nothing about registering a note.
_API_REASONS = frozenset({"key-missing", "key-invalid", "billing", "rate-limited", "model-unavailable",
                          "service-unavailable", "network"})


def _other_failure_text(provider, failure) -> str:
    """Plain words for why the chosen AI gave no answer (C11). Its own text is never passed on."""
    from brity_bridge import ai_cli, ai_provider
    if ai_cli.is_cli(provider):
        text = ai_cli.failure_message(failure.reason, provider, failure.detail, capture=False, again=OTHER_AI_AGAIN)
        name = ai_cli.LABELS.get(provider, "AI")
    else:
        text = ai_provider.failure_message(failure.reason, provider) if failure.reason in _API_REASONS else None
        name = ai_provider.LABELS.get(provider, "AI")
    return (text or f"{name}에서 답을 받지 못했어요. 잠시 뒤 {OTHER_AI_AGAIN}") + OTHER_AI_KEPT


def chosen_ai_sender(bridge_settings, known_models=(), cli_runner=None, transport=None):
    """None for Gemini. Else ``send(request) -> (json text or None, failure words)``: one call to
    the teacher's chosen AI with its saved analysis model, never repeated here (AI-CLI-01)."""
    from brity_bridge import ai_cli, ai_provider
    from brity_bridge.gemini_analyze import ai_selection
    provider, api_key, model, effort = ai_selection(bridge_settings)
    if provider == "gemini":
        return None

    def send(request):
        schema = (request.get("response_format") or {}).get("schema")
        ask = ai_provider.AiRequest(OTHER_AI_PROMPT + str(request.get("input") or ""),
                                    schema if isinstance(schema, dict) else None, "attendance_records", effort=effort or "")
        try:
            if ai_cli.is_cli(provider):
                result, _info = ai_cli.generate(provider, model, ask, runner=cli_runner)
            else:
                if not api_key:
                    raise ai_provider.AiFailure("key-missing", "")
                if not ai_provider.model_sendable(provider, model, known_models):
                    raise ai_provider.AiFailure("model-unavailable", "")
                try:
                    result = ai_provider.generate(provider, api_key, model, ask, transport)
                except ai_provider.AiFailure as failure:
                    # A refused effort is answered before anything is generated: once more without it.
                    if failure.reason != "effort-unsupported" or not ask.effort:
                        raise
                    result = ai_provider.generate(provider, api_key, model, replace(ask, effort=""), transport)
        except ai_provider.AiFailure as failure:
            return None, _other_failure_text(provider, failure)
        return result.text, ""

    # AI-SHOWN-01: the AI and the model value this sender puts in its request.
    send.ai_label = ai_provider.ai_label(provider, ai_cli.model_flag(provider, model) if ai_cli.is_cli(provider) else model)
    return send


def _send_to_other(request, sends_left, other_ai):
    """Returns (http status, reply for the server, sends used, failure words). One call, no repeat."""
    if sends_left < 1:
        return 0, None, 0, ""
    try:
        text, failure = other_ai(request)
    except Exception:  # noqa: BLE001 - no answer; nothing was written.
        return 0, None, 1, ""
    try:
        answer = json.loads(text) if isinstance(text, str) else None
    except ValueError:
        answer = None
    if not isinstance(answer, dict):
        return 0, None, 1, failure if isinstance(failure, str) else ""
    # The shape the server's parser reads. The server checks every value in it before any write.
    reply = {"status": "completed", "steps": [{"type": "model_output", "content": [
        {"type": "text", "text": json.dumps(answer, ensure_ascii=False)}]}]}
    return 200, reply, 1, ""


class _Run:
    def __init__(self, data_call, get_gemini_key, transport, sleep, other_ai=None):
        self.other_ai = other_ai
        self.on_ai = None
        self.data_call = data_call
        self.get_gemini_key = get_gemini_key
        self.transport = transport
        self.sleep = sleep
        self.key = ""
        self.by_key = False   # this press's Gemini send went with this PC's own key (the server's Gemini was off)
        self.fallback_taken = False

    def _read_key(self) -> str:
        if not self.key:
            try:
                self.key = str(self.get_gemini_key() or "").strip()
            except Exception:  # noqa: BLE001 - shown as no key; the key's reader reports its own failure.
                self.key = ""
        return self.key

    def start(self, sentence, year, month=None) -> dict:
        body = {"requestId": uuid.uuid4().hex, "sentence": sentence}
        if isinstance(month, str) and len(month) == 7 and month[4] == "-" and (month[:4] + month[5:]).isdigit():
            body["month"] = month
        if year is not None:
            body["year"] = year
        reply = _call(self.data_call, PREPARE_ROUTE, body)
        if reply is None:
            return _outcome("unavailable", SERVER_UNREACHABLE_MESSAGE, year=year)
        if reply["status"] >= 400:
            return self._refused(reply, year)
        return self._round(reply["body"], sentence)

    def resume(self, resume) -> dict:
        body = resume["body"]
        return self._after_apply(_call(self.data_call, APPLY_ROUTE, body), body, resumed=True)

    def _round(self, answer, sentence) -> dict:
        year = answer.get("year")
        request, input_id = answer.get("request"), answer.get("inputId")
        if not _request_allowed(request) or not isinstance(input_id, str):
            return _outcome("check_required", FAILED_MESSAGE, year=year)
        sends_left = answer.get("sendsLeft")
        sends_left = sends_left if isinstance(sends_left, int) else 0
        failure = ""
        on_ai = self.on_ai
        if on_ai is not None:
            try:
                from brity_bridge import ai_provider
                on_ai(getattr(self.other_ai, "ai_label", "") if self.other_ai is not None
                      else ai_provider.ai_label("gemini", request.get("model")))
            except Exception:  # noqa: BLE001 - a progress mark never stops the press
                pass
        if self.other_ai is not None:
            status, reply, used, failure = _send_to_other(request, sends_left, self.other_ai)
        else:
            sent = self._send_by_server(input_id, sentence, year)
            if sent is _SERVER_OFF:
                # The locked path: the server's Gemini is off, so this PC's own key sends, as before AI-ATT-SERVER-01.
                if not self._read_key():
                    # AI-SUB-01: the free path draws no key box any more, so there is no screen to send the teacher to.
                    return _outcome("blocked", SERVER_OFF_MESSAGE, year=year)
                self.by_key = True
                sent = _send_to_gemini(request, self.key, sends_left, self.transport, self.sleep)
            elif isinstance(sent, dict):
                return sent
            status, reply, used = sent
        body = {"requestId": uuid.uuid4().hex, "inputId": input_id, "sentence": sentence, "httpStatus": status,
                "body": reply, "sendsUsed": used}
        if year is not None:
            body["year"] = year
        outcome = self._after_apply(_call(self.data_call, APPLY_ROUTE, body), body)
        if failure and outcome["state"] == "check_required" and not outcome["rows"]:
            # Nothing was written; say why the chosen AI gave no answer instead of the Gemini words.
            outcome = {**outcome, "message": failure}
        return outcome

    def _send_by_server(self, input_id, sentence, year):
        """AI-ATT-SERVER-01: the server sends the request to Gemini and answers (http status, reply for the
        server, sends used), which go into ai/apply as before. An outcome instead when it did not answer."""
        body = {"inputId": input_id, "sentence": sentence}
        if year is not None:
            body["year"] = year
        reply = _call(self.data_call, GEMINI_ROUTE, body)
        if reply is None:
            # ai/gemini writes no attendance, so a lost answer hides no row (C7); the sentence stays.
            return _outcome("check_required", FAILED_MESSAGE, year=year)
        if reply["status"] >= 400:
            if str(reply["body"].get("error") or "") == "AI_SERVER_OFF":
                return _SERVER_OFF
            if str(reply["body"].get("error") or "") == "AI_DAILY_LIMIT":
                # The server's words send the phone to the school PC; on this PC, the sheet itself.
                return _outcome("check_required", DAILY_LIMIT_MESSAGE, code="AI_DAILY_LIMIT", year=year)
            return self._refused(reply, year)
        answer = reply["body"]
        status, used = answer.get("httpStatus"), answer.get("sendsUsed")
        status = status if isinstance(status, int) and not isinstance(status, bool) else 0
        used = used if isinstance(used, int) and not isinstance(used, bool) and used >= 0 else 0
        sent_reply = answer.get("body")
        return status, _reply_for_server(json.dumps(sent_reply)) if isinstance(sent_reply, dict) else None, used

    def _after_apply(self, reply, body, resumed=False) -> dict:
        year = body.get("year")
        if reply is None:
            return self._no_result(body)
        answer = reply["body"]
        if reply["status"] >= 400:
            # A session refusal or a server failure comes before the request record is read, so it
            # says nothing about the try that went unanswered. Every other refusal comes after it.
            if resumed and (reply["status"] in (401, 403) or reply["status"] >= 500):
                return self._unknown(body)
            return self._refused(reply, year)
        state = answer.get("status")
        if state not in _ANSWER_STATES:
            return self._no_result(body)
        if state == "applied":
            return self._applied(answer, year)
        if state == "rejected":
            return self._turned_down(answer, year)
        if state == "needs-confirm":
            return self._to_confirm(answer, year)
        # needs-new-entry: send the server-built request at once, inside the same budget (§7.3).
        if self.fallback_taken:
            return _outcome("check_required", FAILED_MESSAGE, year=year)
        self.fallback_taken = True
        return self._round({"year": year, **answer}, body["sentence"])

    @staticmethod
    def _applied(answer, year) -> dict:
        rows = answer.get("rows") if isinstance(answer.get("rows"), list) else []
        updated = answer.get("updatedExisting") is True
        message = answer.get("message")
        if not message:
            message = f"출결 기록의 {len(rows)}줄을 고쳤어요." if updated else f"출결 기록에 {len(rows)}줄을 입력했어요."
        return _outcome("applied", str(message), rows=rows, updated_existing=updated, year=year)

    @staticmethod
    def _to_confirm(answer, year) -> dict:
        rows = [row for row in answer.get("rows") or [] if isinstance(row, dict) and isinstance(row.get("recordId"), str)]
        if not rows:
            # A replayed answer keeps no rows; nothing was written, so the sentence can go in again.
            return _outcome("check_required", FAILED_MESSAGE, year=year)
        if answer.get("confirmKind") == "edits":
            rows = [row for row in rows if isinstance(row.get("edit"), dict) and row["edit"]
                    and isinstance(row.get("version"), int) and isinstance(row.get("changes"), list)]
            if not rows:
                return _outcome("check_required", FAILED_MESSAGE, year=year)
            span = answer.get("span")
            return _outcome("confirm", "", rows=rows, year=year, confirm={"kind": "edits", "span": span if isinstance(span, str) else ""})
        confirm = {key: answer[key] for key in ("studentLabel", "from", "to", "reportStatus", "attachmentStatus")
                   if isinstance(answer.get(key), str)}
        return _outcome("confirm", "", rows=rows, year=year, confirm=confirm)

    @staticmethod
    def _turned_down(answer, year) -> dict:
        code, record_id = str(answer.get("code") or ""), answer.get("recordId")
        fix = _FIX_BY_CODE.get(code, "")
        return _outcome("blocked" if fix else "check_required", str(answer.get("message") or FAILED_MESSAGE), code=code, fix=fix,
                        record_id=record_id if isinstance(record_id, str) else "", calendar_year=answer.get("calendarYear"), year=year)

    def _no_result(self, body) -> dict:
        """No answer to rely on. A failed Gemini reply writes nothing, so it hides no row (C7).
        A 429 that came through the server (Vertex AI: shared capacity, no free tier) is not a free key's limit, so
        the free-key words are said only when this PC's own key sent (AI-ATT-SERVER-01)."""
        status = body["httpStatus"]
        if 200 <= status < 300:
            return self._unknown(body)
        message = RATE_LIMIT_MESSAGE if status == 429 and self.by_key else FAILED_MESSAGE
        return _outcome("check_required", message, year=body.get("year"))

    @staticmethod
    def _unknown(body) -> dict:
        return _outcome("unknown", UNKNOWN_MESSAGE, unknown=True, resume={"body": body}, year=body.get("year"))

    @staticmethod
    def _refused(reply, year) -> dict:
        answer, code = reply["body"], str(reply["body"].get("error") or "")
        if code == "STALE":
            return _outcome("stale", STALE_MESSAGE, code=code, year=year)
        if code in _NOT_ENTERED_CODES:
            return _outcome("expired", NOT_ENTERED_MESSAGE, code=code, year=year)
        if reply["status"] == 401:
            return _outcome("signin_required", SIGNIN_MESSAGE, code=code, fix="sign-in", year=year)
        message, fix = str(answer.get("message") or FAILED_MESSAGE), _FIX_BY_CODE.get(code, "")
        return _outcome("blocked" if fix else "check_required", message, code=code, fix=fix,
                        calendar_year=answer.get("calendarYear"), year=year)
