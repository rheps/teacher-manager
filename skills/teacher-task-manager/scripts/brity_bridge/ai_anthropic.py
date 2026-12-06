"""Anthropic adapter: Messages API with structured output (AI-PROVIDER-01).

Plain HTTPS through ``ai_provider``'s host-bound transport; the app ships no SDK (owner decision).
The request sends no ``thinking`` and no sampling field: current models think adaptively by
default and reject both on this API version. The teacher's effort goes in ``output_config``.
"""
from __future__ import annotations

import base64
import json
import re

from brity_bridge.ai_provider import AiFailure, AiRequest, AiResult, anthropic_schema, count, safe_code
from brity_bridge.settings import valid_model_id

GENERATE_URL = "https://api.anthropic.com/v1/messages"
MODELS_URL = "https://api.anthropic.com/v1/models"
API_VERSION = "2026-10-21"
MAX_TOKENS = 16000  # non-streaming; a larger value needs streaming to stay under HTTP timeouts
# 32 MB per request; base64 adds a third.
MEDIA_LIMIT_BYTES = 20 * 1024 * 1024
EFFORT_LEVELS = ("low", "medium", "high", "xhigh", "max")
# Schema keywords the structured-output grammar does not accept.
_UNSUPPORTED_KEYWORDS = ("minLength", "maxLength", "minimum", "maximum", "multipleOf")


def headers(api_key: str, body: bool = True) -> dict:
    made = {"x-api-key": api_key, "anthropic-version": API_VERSION}
    if body:
        made["Content-Type"] = "application/json"
    return made


def models_url(token: str) -> str:
    return MODELS_URL + "?limit=1000" + (f"&after_id={token}" if token else "")


def parse_models(payload: dict) -> tuple[list[dict], str]:
    rows = []
    for row in payload.get("data") or []:
        if not isinstance(row, dict) or not valid_model_id("anthropic", row.get("id")):
            continue
        capabilities = row.get("capabilities") if isinstance(row.get("capabilities"), dict) else {}

        def supported(node) -> bool:
            return isinstance(node, dict) and node.get("supported") is True

        effort = capabilities.get("effort") if isinstance(capabilities.get("effort"), dict) else {}
        efforts = [level for level in EFFORT_LEVELS if supported(effort.get(level))] if supported(effort) else []
        text_capable = supported(capabilities.get("structured_outputs"))
        label = row.get("display_name")
        rows.append({
            "id": row["id"],
            "label": label if isinstance(label, str) and label.strip() else row["id"],
            "created": row.get("created_at") if isinstance(row.get("created_at"), str) else None,
            "efforts": efforts,  # this API states the supported levels, so exactly these are offered
            "text_capable": text_capable,
            "recommended": text_capable,
        })
    last = payload.get("last_id")
    more = payload.get("has_more") is True and isinstance(last, str) and re.fullmatch(r"[A-Za-z0-9._:-]{1,100}", last)
    return rows, last if more else ""


def _media_block(part) -> dict:
    data = base64.b64encode(part.data).decode("ascii")
    if part.mime_type == "application/pdf":
        return {"type": "document", "source": {"type": "base64", "media_type": "application/pdf", "data": data}}
    if part.mime_type.startswith("image/"):
        return {"type": "image", "source": {"type": "base64", "media_type": part.mime_type, "data": data}}
    raise AiFailure("attachment-unsupported", part.mime_type[:40])


def _schema(schema: dict) -> dict:
    made = anthropic_schema(schema)

    def strip(node):
        if isinstance(node, dict):
            for keyword in _UNSUPPORTED_KEYWORDS:
                node.pop(keyword, None)
            for value in node.values():
                strip(value)
        elif isinstance(node, list):
            for value in node:
                strip(value)

    strip(made)
    return made


def build_request_body(model: str, request: AiRequest) -> dict:
    if sum(len(part.data) for part in request.media) > MEDIA_LIMIT_BYTES:
        raise AiFailure("attachment-too-large", "anthropic request limit")
    # Documents and images go before the text block.
    content = [_media_block(part) for part in request.media]
    content.append({"type": "text", "text": request.prompt})
    # Without a schema the prompt alone asks for JSON and no output format is sent.
    output_config = {} if request.schema is None else {
        "format": {"type": "json_schema", "schema": _schema(request.schema)}}
    if request.effort:
        output_config["effort"] = request.effort
    body = {
        "model": model,
        "max_tokens": MAX_TOKENS,
        "messages": [{"role": "user", "content": content}],
    }
    if output_config:
        body["output_config"] = output_config
    return body


def classify_error(status: int, reply: str, effort: str = "") -> tuple[str, str]:
    try:
        error = json.loads(reply).get("error") or {}
    except (ValueError, TypeError, AttributeError):
        error = {}
    if not isinstance(error, dict):
        error = {}
    kind = safe_code(error.get("type"))
    details = error.get("details") if isinstance(error.get("details"), dict) else {}
    spend_code = safe_code(details.get("error_code"))
    detail = f"http {status}" + (f" {kind}" if kind else "")
    if status == 401:
        return "key-invalid", detail
    if status == 402 or kind == "billing_error":
        return "billing", detail
    if status == 403:
        return "forbidden", detail
    if status == 404:
        return "model-unavailable", detail  # unknown model, or not available to this account
    if status == 413:
        return "attachment-too-large", detail
    if status == 429:
        return ("billing" if spend_code == "enforced_spend_limit_reached" else "rate-limited"), detail
    if status == 400:
        message = error.get("message")
        if effort and isinstance(message, str) and "effort" in message.lower():
            return "effort-unsupported", detail
        return "request-rejected", detail
    if status >= 500:
        return "service-unavailable", detail  # 500 api_error, 529 overloaded_error
    return "request-rejected", detail


def parse_reply(payload: dict) -> AiResult:
    stop = payload.get("stop_reason")
    if stop == "refusal":
        raise AiFailure("refused", "refusal")
    if stop == "max_tokens":
        raise AiFailure("truncated", "max_tokens")
    texts = [block["text"] for block in payload.get("content") or []
             if isinstance(block, dict) and block.get("type") == "text" and isinstance(block.get("text"), str)]
    if not texts:
        raise AiFailure("shape", "text 블록 없음")
    usage = payload.get("usage") if isinstance(payload.get("usage"), dict) else {}
    served = payload.get("model")
    return AiResult(
        text="".join(texts),
        served_model=served if isinstance(served, str) else "",
        input_tokens=count(usage.get("input_tokens")),
        output_tokens=count(usage.get("output_tokens")),
    )
