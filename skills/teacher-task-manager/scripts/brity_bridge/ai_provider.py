"""One interface for the AI company that analyses a messenger note (AI-PROVIDER-01, 2026-11-23).

The teacher picks one company (Gemini, OpenAI or Anthropic), one model from that company's own
model list, and a reasoning effort. This module holds what the three have in common: the request
and result shapes, the fixed failure reasons, the schema dialects, a transport that sends a key
only to its own host, the model-list fetch and its cache file, and the key check (a model-list
call, never a generation). The Gemini generate call stays in ``gemini_analyze`` so that an
existing teacher's request is unchanged; OpenAI and Anthropic live in ``ai_openai`` /
``ai_anthropic``. Nothing here retries a generation and nothing switches company by itself.
"""
from __future__ import annotations

import copy
import hashlib
import http.client
import json
import re
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path
from urllib.parse import urlsplit

from brity_bridge import atomic_io, tls
from brity_bridge.settings import (
    AI_PROVIDERS,
    ALLOWED_GEMINI_MODELS,
    valid_model_id,
)

HOSTS = {
    "gemini": "generativelanguage.googleapis.com",
    "openai": "api.openai.com",
    "anthropic": "api.anthropic.com",
}
LABELS = {"gemini": "Google Gemini", "openai": "OpenAI", "anthropic": "Anthropic"}
# One analysis at a higher effort can take minutes; the Gemini path keeps its own 60 seconds.
TIMEOUT_SECONDS = 180.0
LIST_TIMEOUT_SECONDS = 20.0
MODEL_CACHE_FILE = "ai-models.generated.json"
RECOMMENDED_LIMIT = 8

# Reasons a generation can fail with. Company free text is never kept: `detail` is
# "http <n>" plus at most one allowlisted code.
NEVER_REPEAT_REASONS = frozenset({
    "key-missing", "key-invalid", "forbidden", "model-unavailable", "billing", "refused",
    "truncated", "attachment-too-large", "attachment-unsupported", "request-rejected",
    "upload-uncertain",
    # The day's request quota is used up: the same request is refused until the quota resets.
    "daily-limit",
    # The wait for an answer ran out: the request may have been generated and billed, so it is
    # not sent again by itself (C7). A connection that never opened stays "network" (repeatable).
    "timeout",
    # NOTE-AI-KEYS-01 (note_ai_server.py): through the server, the teacher's day count or the admin key's day quota is
    # used up, the PC is signed out, or the server refused the request. Repeating cannot help today.
    "server-daily-limit", "key-daily-limit", "key-refused", "signed-out", "server-refused",
    # OWN-KEY-CAP-01 (own_key_cap.py): this PC's day count for the teacher's own key is used up, or cannot be read.
    "own-key-daily-limit", "own-key-count-unread",
})


class AiFailure(Exception):
    def __init__(self, reason: str, detail: str = ""):
        super().__init__(f"{reason}: {detail}")
        self.reason = reason
        self.detail = detail


@dataclass(frozen=True)
class AiRequest:
    prompt: str
    # None = a JSON answer without a schema (the outline summary, SUMMARY-OUTLINE-01).
    schema: dict | None
    schema_name: str = "result"
    media: tuple = ()
    effort: str = ""  # "" = send nothing, the company's default applies


@dataclass(frozen=True)
class AiResult:
    text: str
    served_model: str = ""
    input_tokens: int | None = None
    output_tokens: int | None = None
    reasoning_tokens: int | None = None


def safe_code(value) -> str:
    """An enum-shaped code only; anything else (free text) becomes empty."""
    return value if isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_.-]{1,60}", value) else ""


# AI-SHOWN-01 (owner 2026-12-02 「claude(opus5.5) 뭐 이런 식으로」): the one grey line over a progress
# display that names the AI and the model a request is actually sent with. `model` is the value put
# in the request ("" = the program gets no model option and uses its own default). No effort.
AI_NAMES = {"gemini": "Gemini", "openai": "ChatGPT", "anthropic": "Claude",
            "claude_cli": "Claude", "codex_cli": "ChatGPT", "agy_cli": "Gemini"}


def short_model(model) -> str:
    """claude-opus-5-5 -> opus 5.5, gemini-3.5-flash-lite -> 3.5 flash lite, gpt-6.1-sol -> gpt-6.1 sol."""
    text = safe_code(str(model or "").strip().removeprefix("models/"))
    if not text:
        return ""
    for prefix in ("claude-", "gemini-"):
        if text.startswith(prefix):
            text = text[len(prefix):]
            break
    text = re.sub(r"-\d{8}$", "", text)                        # a dated snapshot suffix
    text = re.sub(r"(?<![\d.])(\d+)-(\d+)(?=$|-)", r"\1.\2", text)  # opus-5-5 -> opus-5.5
    head = re.match(r"gpt-[\d.]+", text)
    return (head.group(0) + text[head.end():].replace("-", " ")) if head else text.replace("-", " ")


def ai_label(provider, model) -> str:
    name = AI_NAMES.get(str(provider or ""), safe_code(provider) or "AI")
    return f"{name} ({short_model(model) or '기본 모델'})"


def count(value) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


# ---------- schema dialects ----------

def anthropic_schema(schema: dict) -> dict:
    """`additionalProperties: false` on every object; `required` stays as written."""
    made = copy.deepcopy(schema)

    def walk(node):
        if isinstance(node, dict):
            if node.get("type") == "object":
                node["additionalProperties"] = False
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    walk(made)
    return made


def openai_strict_schema(schema: dict) -> dict:
    """Strict mode: every property required, optional ones become a union with null."""
    made = copy.deepcopy(schema)

    def walk(node):
        if isinstance(node, list):
            for value in node:
                walk(value)
            return
        if not isinstance(node, dict):
            return
        if node.get("type") == "object" and isinstance(node.get("properties"), dict):
            required = list(node.get("required") or [])
            for name, child in node["properties"].items():
                if name not in required and isinstance(child, dict) and isinstance(child.get("type"), str):
                    child["type"] = [child["type"], "null"]
                    if isinstance(child.get("enum"), list):
                        child["enum"] = [*child["enum"], None]
            node["required"] = list(node["properties"])
            node["additionalProperties"] = False
        for value in node.values():
            walk(value)

    walk(made)
    return made


def drop_nulls(value):
    """Remove the null stand-ins strict mode returns for optional properties."""
    if isinstance(value, dict):
        return {key: drop_nulls(item) for key, item in value.items() if item is not None}
    if isinstance(value, list):
        return [drop_nulls(item) for item in value]
    return value


# ---------- transport: one key, one host ----------

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):  # a redirect could carry the key elsewhere
        return None


def _default_transport(url: str, headers: dict, body: bytes | None, timeout: float) -> tuple[int, str]:
    opener = urllib.request.build_opener(
        _NoRedirect, urllib.request.HTTPSHandler(context=tls.https_context())
    )
    request = urllib.request.Request(url, data=body, headers=headers, method="GET" if body is None else "POST")
    try:
        with opener.open(request, timeout=timeout) as response:
            return response.status, response.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as error:
        return error.code, error.read().decode("utf-8", "replace")


def bound_transport(provider: str, transport=None):
    """A sender that refuses any address but this company's own https host."""
    host = HOSTS[provider]
    send = transport or _default_transport

    def guarded(url: str, headers: dict, body: bytes | None, timeout: float) -> tuple[int, str]:
        parts = urlsplit(url)
        if parts.scheme != "https" or parts.hostname != host or parts.port not in (None, 443):
            raise AiFailure("network", "host-not-allowed")
        return send(url, headers, body, timeout)

    return guarded


def key_sendable(api_key: object) -> bool:
    """A key goes in an HTTP header: visible ASCII only (a pasted zero-width space, a line break
    or a non-ASCII letter cannot be sent and is not a key any company issued)."""
    return isinstance(api_key, str) and bool(re.fullmatch(r"[!-~]+", api_key))


def _timed_out(error: BaseException) -> bool:
    return isinstance(error, TimeoutError) or isinstance(getattr(error, "reason", None), TimeoutError)


def _adapter(provider: str):
    if provider == "openai":
        from brity_bridge import ai_openai

        return ai_openai
    if provider == "anthropic":
        from brity_bridge import ai_anthropic

        return ai_anthropic
    raise ValueError("unknown AI provider")


def generate(provider: str, api_key: str, model: str, request: AiRequest, transport=None,
             timeout: float = TIMEOUT_SECONDS) -> AiResult:
    """One HTTP call to OpenAI or Anthropic. No retry here (the caller owns the three cycles)."""
    adapter = _adapter(provider)
    send = bound_transport(provider, transport)
    api_key = (api_key or "").strip()
    if not key_sendable(api_key):
        raise AiFailure("key-invalid", "key-characters")  # nothing was sent
    body = json.dumps(adapter.build_request_body(model, request), ensure_ascii=False).encode("utf-8")
    try:
        status, reply = send(adapter.GENERATE_URL, adapter.headers(api_key), body, timeout)
    except (OSError, http.client.HTTPException) as error:
        # Only the exception's type name is kept, never its text.
        raise AiFailure("timeout" if _timed_out(error) else "network", type(error).__name__) from error
    if status != 200:
        raise AiFailure(*adapter.classify_error(status, reply, effort=request.effort))
    try:
        payload = json.loads(reply)
    except ValueError as error:
        raise AiFailure("shape", "응답이 JSON이 아님") from error
    if not isinstance(payload, dict):
        raise AiFailure("shape", "응답이 객체가 아님")
    return adapter.parse_reply(payload)


# ---------- model lists ----------

# AI-KEY-04 (2026-11-26): no Gemini model list is fetched; Flash-Lite is the only Gemini model.


def _gemini_classify(status: int, reply: str) -> tuple[str, str]:
    try:
        error = json.loads(reply).get("error", {})
        invalid_key = any(row.get("reason") in {"API_KEY_INVALID", "API_KEY_EXPIRED"}
                          for row in error.get("details", []) if isinstance(row, dict))
        google_status = error.get("status", "")
    except (ValueError, TypeError, AttributeError):
        invalid_key, google_status = False, ""
    detail = f"http {status}"
    if isinstance(google_status, str) and re.fullmatch(r"[A-Z_]{1,40}", google_status):
        detail += f" {google_status}"
    if status == 401 or invalid_key:
        return "key-invalid", detail
    if status == 403:
        return "forbidden", detail
    if status == 429:
        return "rate-limited", detail
    if 500 <= status < 600:
        return "service-unavailable", detail
    return "request-rejected", detail


_KEY_STATUS = {
    "key-invalid": "invalid", "forbidden": "forbidden", "rate-limited": "rate-limited",
    "billing": "billing", "service-unavailable": "service-unavailable", "network": "network",
}


def list_models(provider: str, api_key: str, transport=None, sleeper=time.sleep) -> tuple[str, str, list[dict]]:
    """Fetch this company's model list. Returns (status, detail, models).

    A list call makes nothing and bills nothing, so it is also the key check (COST-01, CONN-20).
    Like the earlier Gemini key check, a transport failure or a 5xx is read at most three times.
    """
    api_key = (api_key or "").strip()
    if provider not in AI_PROVIDERS or provider == "gemini":
        return "request-rejected", "", []  # AI-KEY-04: Gemini has no model list to fetch
    if not api_key:
        return "missing", "키가 비어 있음", []
    if not key_sendable(api_key):
        return "invalid", "key-characters", []  # cannot go in a header; nothing was sent
    send = bound_transport(provider, transport)
    adapter = _adapter(provider)
    models_url, parse = adapter.models_url, adapter.parse_models
    classify = lambda status, reply: adapter.classify_error(status, reply)  # noqa: E731
    headers = adapter.headers(api_key, body=False)
    models: list[dict] = []
    token = ""
    for _page in range(5):
        for attempt, delay in enumerate((0.0, 1.0, 2.0)):
            if delay:
                sleeper(delay)
            try:
                status, reply = send(models_url(token), headers, None, LIST_TIMEOUT_SECONDS)
            except AiFailure as error:
                return "network", error.detail, []
            except (OSError, http.client.HTTPException) as error:
                if attempt < 2:
                    continue
                return "network", type(error).__name__, []
            if status in (500, 502, 503, 504, 529) and attempt < 2:
                continue
            break
        if status != 200:
            reason, detail = classify(status, reply)
            return _KEY_STATUS.get(reason, "request-rejected"), detail, []
        try:
            payload = json.loads(reply)
            rows, token = parse(payload)
        except (ValueError, TypeError, AttributeError):
            return "request-rejected", "http 200", []
        models.extend(rows)
        if not token:
            break
    seen: set[str] = set()
    unique = [row for row in models if not (row["id"] in seen or seen.add(row["id"]))]
    return "ok", "", unique


def models_cache_path(settings_path: Path) -> Path:
    return Path(settings_path).with_name(MODEL_CACHE_FILE)


def load_model_cache(path: Path) -> dict:
    """{provider: {"fetched_at": iso text, "models": [...]}}; never a key or a key digest."""
    try:
        raw = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    made = {}
    for provider in AI_PROVIDERS:
        if provider == "gemini":
            continue  # AI-KEY-04: a Gemini list cached before 2026-11-26 is not read (dropped on the next write)
        entry = raw.get(provider) if isinstance(raw, dict) else None
        if not isinstance(entry, dict) or not isinstance(entry.get("models"), list):
            continue
        rows = [row for row in entry["models"]
                if isinstance(row, dict) and valid_model_id(provider, row.get("id"))]
        made[provider] = {"fetched_at": str(entry.get("fetched_at") or ""), "models": rows}
    return made


def _write_cache(path: Path, cache: dict) -> None:
    atomic_io.atomic_write_text(Path(path), json.dumps(cache, ensure_ascii=False, indent=2) + "\n")


def save_model_list(path: Path, provider: str, models: list[dict], now: datetime | None = None) -> dict:
    cache = load_model_cache(path)
    stamp = (now or datetime.now().astimezone()).replace(microsecond=0).isoformat()
    cache[provider] = {"fetched_at": stamp, "models": models}
    _write_cache(path, cache)
    return cache


def clear_model_list(path: Path, provider: str) -> None:
    cache = load_model_cache(path)
    if provider in cache:
        del cache[provider]
        _write_cache(path, cache)


def cached_model_ids(settings_path: Path, provider: str) -> frozenset[str]:
    entry = load_model_cache(models_cache_path(settings_path)).get(provider) or {}
    return frozenset(row["id"] for row in entry.get("models", []))


def model_sendable(provider: str, model: object, known_ids=()) -> bool:
    """Only an id this company's own list returned; for Gemini only Flash-Lite (AI-KEY-04)."""
    if provider == "gemini":
        return model in ALLOWED_GEMINI_MODELS
    if not valid_model_id(provider, model):
        return False
    return model in (known_ids or ())


# ---------- key check (in memory, by digest) ----------

_KEY_CHECK_CACHE_SECONDS = 30 * 60
_key_checks: dict[str, tuple[float, tuple[str, str]]] = {}
_key_checks_lock = threading.Lock()


def _key_identity(provider: str, api_key: str) -> str:
    return hashlib.sha256(json.dumps([provider, api_key.strip()]).encode("utf-8")).hexdigest()


def remember_key_check(provider: str, api_key: str, result: tuple[str, str]) -> None:
    if not (api_key or "").strip():
        return
    with _key_checks_lock:
        identity = _key_identity(provider, api_key)
        _key_checks.pop(identity, None)
        if len(_key_checks) >= 128:
            _key_checks.pop(next(iter(_key_checks)))
        _key_checks[identity] = (time.monotonic(), result)


def cached_key_check(provider: str, api_key: str) -> tuple[str, str]:
    """The last explicit [키 확인] for this exact key, without any network request."""
    if not (api_key or "").strip():
        return "missing", "키가 비어 있음"
    identity = _key_identity(provider, api_key)
    with _key_checks_lock:
        entry = _key_checks.get(identity)
        if entry is not None:
            checked_at, result = entry
            if 0 <= time.monotonic() - checked_at < _KEY_CHECK_CACHE_SECONDS:
                return result
            _key_checks.pop(identity, None)
    return "unchecked", "키가 저장되어 있어요. 필요할 때 연결 화면의 [키 확인]을 눌러 주세요."


# ---------- approximate cost and free tier (one small table, with its date) ----------
# AI-PROVIDER-01 periodic check: before every Candidate or Release build, read the pages in
# PRICE_PAGES again and update this table and PRICE_TABLE_DATE in the same change. Never from
# memory. The screen always shows the date, and after PRICE_STALE_DAYS it shows no amount.

PRICE_TABLE_DATE = "2026-12-11"
PRICE_STALE_DAYS = 60
PRICE_KRW_PER_USD = 1400  # assumed rate for the rough range, not a quote
PRICE_PAGES = {
    "gemini": {
        "pricing": "https://ai.google.dev/gemini-api/docs/pricing",
        "limits": "https://ai.google.dev/gemini-api/docs/rate-limits",
        "my_limits": "https://aistudio.google.com/rate-limit",  # per-account numbers are only here
    },
    "openai": {
        "pricing": "https://developers.openai.com/api/docs/pricing",
        "limits": "https://developers.openai.com/api/docs/guides/rate-limits",
    },
    "anthropic": {
        "pricing": "https://platform.claude.com/docs/en/about-claude/pricing",
        "limits": "https://platform.claude.com/docs/en/api/rate-limits",
    },
}
# (id stem, name on the pricing page, USD per 1M input, output, free tier, free requests per day).
# Price None = not read on PRICE_TABLE_DATE. Free tier None = not stated (shown only for Gemini,
# whose pricing page lists it per model). A model that matches no row shows no amount and no
# free-tier line. Free requests per day are not published per model: the numbers here were worked
# back on FREE_LIMIT_DATE from the "compared with the free tier" figures on the AI Studio limit
# page (about 5 a minute for the 20-a-day models). They are not a reading of a school account's
# own page, and an account can differ.
FREE_LIMIT_DATE = "2026-11-23"
PRICES = (
    ("gemini-4-hydrogen", "Gemini 4 Hydrogen", 1.50, 7.50, True, 20),
    ("gemini-4-carbon", "Gemini 4 Carbon", 4.0, 20.0, False, None),
    ("gemini-4-argon", "Gemini 4 Argon", 4.0, 20.0, False, None),
    ("gemini-4-neon", "Gemini 4 Neon", 3.0, 15.0, False, None),
    ("gemini-3.8-flash", "Gemini 3.8 Flash", 0.75, 3.75, True, 20),
    ("gemini-3.6-flash", "Gemini 3.6 Flash", 0.75, 3.75, True, 20),
    ("gemini-3.5-flash-lite", "Gemini 3.5 Flash-Lite", 0.30, 2.50, True, 500),
    ("gemini-3.1-flash-lite", "Gemini 3.1 Flash-Lite", 0.25, 1.50, True, 500),
    ("gemini-3.1-pro", "Gemini 3.1 Pro Preview", 2.0, 12.0, False, None),
    ("gpt-6-luna", "", 0.10, 0.50, None, None),
    ("gpt-6.1-terra", "", 1.0, 5.0, None, None),
    ("gpt-6.2-sol", "", 2.0, 10.0, None, None),
    ("gpt-6.2-astra", "", 8.0, 40.0, None, None),
    ("claude-haiku-5-5", "", 0.10, 0.50, None, None),
    ("claude-sonnet-5-5", "", 2.0, 10.0, None, None),
    ("claude-opus-5-5", "", 4.0, 20.0, None, None),
    ("claude-fable-5-2", "", 8.0, 40.0, None, None),
)
# Announced changes: (id stem, first day of the new price, new input, new output).
PRICE_CHANGES = (
    ("gemini-3.6-flash", date(2027, 1, 1), 1.50, 7.50),
    ("gemini-3.8-flash", date(2027, 1, 1), 1.50, 7.50),
)
# One note is about 25k input / 6k output tokens (light) to 30k / 15k (heavy); the only measured
# anchor is 31 KRW per note on paid Gemini 3.5 Flash-Lite (AI-KEY-03).
_NOTE_TOKENS = ((25_000, 6_000), (30_000, 15_000))


def _price_row(model: str, label: str = ""):
    """The row for this exact id (optionally with a -preview/-latest/-date ending) or, failing
    that, for this exact display name from the company's model list. Nothing is guessed."""
    for row in PRICES:
        if re.fullmatch(re.escape(row[0]) + _ID_ENDINGS, model or ""):
            return row
    name = (label or "").strip().casefold()
    for row in PRICES:
        if name and row[1] and row[1].casefold() == name:
            return row
    return None


def _round_won(value: float) -> int:
    if value < 20:
        return max(1, round(value))
    return int(round(value, -2 if value >= 1000 else -1))


def price_table_stale(today: date | None = None) -> bool:
    return ((today or date.today()) - date.fromisoformat(PRICE_TABLE_DATE)).days > PRICE_STALE_DAYS


def price_info(model: str, label: str = "", today: date | None = None) -> dict | None:
    """{"estimate": [low, high] KRW per note or None, "free": True/False/None, "free_daily":
    rough free requests a day or None}; None = no row."""
    row = _price_row(model, label)
    if row is None:
        return None
    today = today or date.today()
    stem, _name, price_in, price_out, free, free_daily = row
    for changed, since, new_in, new_out in PRICE_CHANGES:
        if changed == stem and today >= since:
            price_in, price_out = new_in, new_out
    estimate = None
    if price_in is not None and price_out is not None and not price_table_stale(today):
        estimate = [
            _round_won((tokens_in * price_in + tokens_out * price_out) / 1_000_000 * PRICE_KRW_PER_USD)
            for tokens_in, tokens_out in _NOTE_TOKENS
        ]
    return {"estimate": estimate, "free": free, "free_daily": free_daily}


def estimate_won(model: str, today: date | None = None) -> list[int] | None:
    info = price_info(model, "", today)
    return info["estimate"] if info else None


# ---------- reasoning effort levels (one small table, with its date) ----------
# AI-PROVIDER-01 periodic check: read EFFORT_PAGES again with the price pages and update this
# table and EFFORT_TABLE_DATE in the same change. Never from memory. Level names are the exact
# strings each company's API takes; a level means different things at different companies.

EFFORT_TABLE_DATE = "2026-12-11"
EFFORT_PAGES = {
    "gemini": "https://ai.google.dev/gemini-api/docs/thinking",
    "openai": "https://developers.openai.com/api/docs/guides/reasoning",
    "openai_models": "https://developers.openai.com/api/docs/models",
    "anthropic": "https://platform.claude.com/docs/en/build-with-claude/effort",
}
# Every level the company's API documents. Offered (with a hint) for a model the table below
# does not know; a level the model refuses is then answered by the 400 -> default-effort path.
EFFORT_LEVELS = {
    "gemini": ("minimal", "low", "medium", "high", "xhigh"),
    "openai": ("none", "minimal", "low", "medium", "high", "xhigh", "max"),
    "anthropic": ("low", "medium", "high", "xhigh", "max"),
}
# (company, id stem, levels this model takes). Anthropic is not here: its model list states the
# levels per model. Gemini 2.5 takes no thinkingLevel on generateContent (a budget instead).
# 2026-12-06: the thinking page lists gemini-2.5-flash-lite with low/medium/high for its
# `thinking_level` parameter; whether generateContent takes them was not measured, so its row stays.
MODEL_EFFORTS = (
    ("gemini", "gemini-4-neon", ("low", "medium", "high", "xhigh")),
    ("gemini", "gemini-4-hydrogen", ("low", "medium", "high", "xhigh")),
    ("gemini", "gemini-4-carbon", ("low", "medium", "high")),
    ("gemini", "gemini-4-argon", ("low", "medium", "high")),
    ("gemini", "gemini-3.8-flash", ("low", "medium", "high")),
    ("gemini", "gemini-3.6-flash", ("minimal", "low", "medium", "high")),
    ("gemini", "gemini-3.5-flash-lite", ("minimal", "low", "medium", "high")),
    ("gemini", "gemini-3.1-flash-lite", ("minimal", "low", "medium", "high")),
    ("gemini", "gemini-3.1-pro", ("low", "medium", "high")),
    ("gemini", "gemini-3-flash", ("minimal", "low", "medium", "high")),
    ("gemini", "gemini-3-pro", ("low", "high")),
    ("gemini", "gemini-2.5-pro", ()),
    ("gemini", "gemini-2.5-flash", ()),
    ("gemini", "gemini-2.5-flash-lite", ()),
    ("openai", "gpt-6.2-astra", ("low", "medium", "high", "xhigh", "max")),
    ("openai", "gpt-6.2-sol", ("low", "medium", "high", "xhigh", "max")),
    ("openai", "gpt-6.1-terra", ("none", "low", "medium", "high", "xhigh", "max")),
    ("openai", "gpt-6-luna", ("none", "low", "medium", "high", "xhigh", "max")),
)
_ID_ENDINGS = r"(-(preview|latest|\d[\d-]*))*"


def model_efforts(provider: str, model: str, listed=None) -> list[str] | None:
    """The levels this model takes, or None when nothing says (the caller then offers the
    company's whole list). `listed` is what the company's own model list stated, if it did."""
    if isinstance(listed, list):
        return [level for level in EFFORT_LEVELS.get(provider, ()) if level in listed]
    for company, stem, levels in MODEL_EFFORTS:
        if company == provider and re.fullmatch(re.escape(stem) + _ID_ENDINGS, model or ""):
            return list(levels)
    return None


# ---------- models offered only in the whole list (one small table, with its date) ----------
# AI-PROVIDER-01 periodic check: read with the price pages. On MODEL_NOTE_DATE every free-key
# request to Gemini 3.8 Flash was refused with 503 UNAVAILABLE (22 of 22) and each refused
# request still counted against the day's free quota. These ids stay selectable under 전체.
MODEL_NOTE_DATE = "2026-11-23"
NOT_RECOMMENDED = ("gemini-3.8-flash", "gemini-3.7-flash")
MODEL_NOTE = f"무료 키로는 이 모델의 요청이 자주 거절돼요({MODEL_NOTE_DATE} 확인)."
# A Gemini model whose rough free quota is this small sends each note once: a refused request
# (503, a per-minute 429, a dropped connection) is still taken from the day's quota.
SMALL_DAILY_QUOTA = 50


# The outline summary (SUMMARY-OUTLINE-01): one line under its model choice, shown on Gemini only
# when this model is in the list this key received and is not the one chosen. Experiment of
# MODEL_NOTE_DATE: better results than the default 3.6 Flash, slower, more 503 on a free key.
SUMMARY_BETTER_MODEL = "gemini-4-hydrogen"
SUMMARY_BETTER_NOTE = (
    "더 잘 정리하려면 Gemini 4 Hydrogen을 골라 보세요. "
    f"다만 더 오래 걸리고 무료 키로는 자주 거절돼요({MODEL_NOTE_DATE} 확인)."
)


# Shown under the outline summary's model choice when the chosen model id has this stem. Outline
# experiment of OUTLINE_NOTE_DATE (two notes, judged by the agent alone): fast, but lines were
# joined into grey paragraphs and the order was less exact. Read again with the price pages.
OUTLINE_NOTE_DATE = "2026-11-24"
SUMMARY_LITE_STEM = "flash-lite"
SUMMARY_LITE_NOTE = f"Flash-Lite는 빠르지만 차례와 묶음이 덜 정확해요({OUTLINE_NOTE_DATE} 확인)."


def summary_better_model(provider: str, listed_ids) -> str:
    """The listed id of the model the note recommends, or "" (not Gemini, or not in the list)."""
    if provider != "gemini":
        return ""
    return next((model for model in listed_ids or () if _stem_match((SUMMARY_BETTER_MODEL,), model)), "")


def _stem_match(stems, model: str) -> bool:
    return any(re.fullmatch(re.escape(stem) + _ID_ENDINGS, model or "") for stem in stems)


def model_note(provider: str, model: str) -> str:
    return MODEL_NOTE if provider == "gemini" and _stem_match(NOT_RECOMMENDED, model) else ""


def recommended_model(provider: str, model: str) -> bool:
    return not (provider == "gemini" and _stem_match(NOT_RECOMMENDED, model))


def small_daily_quota(provider: str, model: str) -> bool:
    """True for a Gemini model the table gives a free quota of SMALL_DAILY_QUOTA a day or less."""
    if provider != "gemini":
        return False
    row = _price_row(model)
    return bool(row and row[5] and row[5] <= SMALL_DAILY_QUOTA)


def model_label(model: str) -> str:
    row = _price_row(model)
    return row[1] if row and row[1] else str(model or "")


# ---------- Gemini daily quota ----------

def gemini_daily_quota(reply: str) -> str:
    """The quota id of a per-day limit named in a Gemini 429 body, else "". The body carries a
    google.rpc.QuotaFailure whose violations name the quota, e.g.
    GenerateRequestsPerDayPerProjectPerModel-FreeTier or ...PerMinute...; only the id is kept."""
    try:
        details = json.loads(reply)["error"]["details"]
    except (ValueError, TypeError, KeyError):
        return ""
    for row in details if isinstance(details, list) else ():
        if not isinstance(row, dict) or not str(row.get("@type") or "").endswith("QuotaFailure"):
            continue
        violations = row.get("violations")
        for violation in violations if isinstance(violations, list) else ():
            quota_id = violation.get("quotaId") if isinstance(violation, dict) else None
            if isinstance(quota_id, str) and "perday" in quota_id.lower():
                return safe_code(quota_id) or "PerDay"
    return ""


def daily_limit_message(model: str, detail: str = "") -> str:
    """Gemini's day quota resets at midnight Pacific time: 16:00 or 17:00 in Korea. Flash-Lite is the
    only Gemini model (AI-KEY-04), so no other model is offered as a way out."""
    kind = "무료 한도를" if "freetier" in (detail or "").lower() else "하루 한도를"
    return (
        f"오늘 Gemini {kind} 다 썼어요. 등록하지 않았습니다. "
        "한도는 한국 시간으로 매일 오후 4~5시쯤 다시 채워져요. 그 뒤 같은 메시지에서 단축키를 다시 눌러 주세요."
    )


# ---------- failure text for the capture result ----------

# Gemini answers 503 UNAVAILABLE when the model has no capacity for this (usually free) request.
# It is not a key, network or school-firewall problem (owner 2026-11-23).
OVERLOADED_TEXT = "Google 쪽에 이 모델을 쓰려는 요청이 몰려 받지 못했어요. 키나 인터넷 문제가 아니에요."
OVERLOADED_NEXT_CAPTURE = (
    "잠시 뒤 같은 메시지에서 단축키를 다시 누르거나 [기본 설정 → AI 연결]에서 다른 AI 모델을 골라 주세요."
)
# Gemini has one model (AI-KEY-04): only the retry is offered.
OVERLOADED_NEXT_CAPTURE_GEMINI = "잠시 뒤 같은 메시지에서 단축키를 다시 눌러 주세요."

def failure_message(reason: str, provider: str) -> str | None:
    """Plain words for one failure reason; None when the caller's own text applies."""
    label = LABELS.get(provider, "AI")
    where = "[기본 설정 → AI 연결]"  # SETUP-WIN-01
    if provider == "gemini":  # AI-KEY-04: one Gemini model, so no "choose another model"
        gemini = {
            # The free path draws no key, model or effort row any more (A4), so these name no screen step (C11).
            "model-unavailable": "이 키로 Gemini 3.5 Flash-Lite를 쓸 수 없어요. 등록하지 않았습니다.",
            "truncated": "분석 결과가 끝까지 오지 않아 등록하지 않았습니다. 잠시 뒤 같은 메시지에서 단축키를 다시 눌러 주세요.",
            "overloaded": f"{OVERLOADED_TEXT} 등록하지 않았습니다. {OVERLOADED_NEXT_CAPTURE_GEMINI}",
            "timeout": (f"{label}의 응답이 너무 오래 걸려 멈췄어요. 등록하지 않았습니다. "
                        "잠시 뒤 같은 메시지에서 단축키를 다시 눌러 주세요."),
        }
        if reason in gemini:
            return gemini[reason]
    return {
        "key-missing": f"{label} API 키가 없습니다. {where}에서 키를 넣어 주세요.",
        "key-invalid": f"{label} API 키가 맞지 않아요. {where}에서 키를 다시 확인해 주세요.",
        "forbidden": f"{label}에서 이 키의 사용을 허용하지 않았어요. 등록하지 않았습니다.",
        "billing": f"{label} 결제 잔액이 없거나 사용 한도에 닿았어요. {label} 결제 화면에서 확인해 주세요.",
        "rate-limited": f"{label} 요청 한도에 걸렸어요. 잠시 뒤 다시 시도해 주세요.",
        "model-unavailable": f"이 모델을 쓸 수 없어요. {where}에서 [모델 목록 새로 받기]를 누른 뒤 모델을 다시 골라 주세요.",
        "refused": "AI가 이 내용을 처리하지 않았어요. 등록하지 않았습니다. 일정과 할 일은 직접 등록해 주세요.",
        "truncated": f"분석 결과가 끝까지 오지 않아 등록하지 않았습니다. {where}에서 AI 추론 강도를 낮추거나 다른 모델을 골라 주세요.",
        "attachment-too-large": f"첨부파일이 커서 {label}로 보낼 수 없어요. 등록하지 않았습니다. 일정과 할 일은 직접 등록해 주세요.",
        "attachment-unsupported": f"이 첨부파일은 {label}로 보낼 수 없는 형식이에요. 등록하지 않았습니다. 일정과 할 일은 직접 등록해 주세요.",
        "request-rejected": f"{label}가 분석 요청을 받지 않았어요. 등록하지 않았습니다.",
        "overloaded": f"{OVERLOADED_TEXT} 등록하지 않았습니다. {OVERLOADED_NEXT_CAPTURE}",
        "service-unavailable": f"{label} 서버가 지금 응답하지 못했어요. 잠시 뒤 다시 시도해 주세요.",
        "timeout": (
            f"{label}의 응답이 너무 오래 걸려 멈췄어요. 등록하지 않았습니다. "
            "AI 추론 강도를 낮추거나 다른 모델을 고른 뒤 같은 메시지에서 단축키를 다시 눌러 주세요."
        ),
        "network": f"AI 서버({HOSTS.get(provider, '')})에 닿지 못했어요. 학교 인터넷이 이 주소를 막을 수 있어요.",
    }.get(reason)
