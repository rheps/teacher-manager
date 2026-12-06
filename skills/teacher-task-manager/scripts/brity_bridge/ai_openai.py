"""OpenAI adapter: Responses API with strict structured output (AI-PROVIDER-01).

Plain HTTPS through ``ai_provider``'s host-bound transport; no SDK. The model id is whatever the
teacher picked from ``GET /v1/models``; no id is fixed here.
"""
from __future__ import annotations

import base64
import json

from brity_bridge.ai_provider import AiFailure, AiRequest, AiResult, count, openai_strict_schema, safe_code
from brity_bridge.settings import valid_model_id

GENERATE_URL = "https://api.openai.com/v1/responses"
MODELS_URL = "https://api.openai.com/v1/models"
# Documented limit is 50 MB per request; base64 adds a third.
MEDIA_LIMIT_BYTES = 30 * 1024 * 1024
# The models API gives no capability data, so the short list is a name rule; 전체 shows every id.
_NOT_TEXT = ("audio", "realtime", "transcribe", "tts", "image", "search", "embedding", "moderation")
_BILLING_CODES = frozenset({
    "insufficient_quota", "credit_balance_exhausted", "organization_spend_limit_exceeded",
    "project_spend_limit_exceeded", "organization_usage_limit_exceeded", "billing_hard_limit_reached",
})


def headers(api_key: str, body: bool = True) -> dict:
    made = {"Authorization": f"Bearer {api_key}"}
    if body:
        made["Content-Type"] = "application/json"
    return made


def models_url(_token: str) -> str:
    return MODELS_URL


def parse_models(payload: dict) -> tuple[list[dict], str]:
    rows = []
    for row in payload.get("data") or []:
        if not isinstance(row, dict) or not valid_model_id("openai", row.get("id")):
            continue
        model_id = row["id"]
        recommended = model_id.startswith("gpt-") and not any(word in model_id for word in _NOT_TEXT)
        rows.append({
            "id": model_id, "label": model_id, "created": count(row.get("created")),
            "efforts": None, "text_capable": recommended, "recommended": recommended,
        })
    rows.sort(key=lambda row: row["created"] or 0, reverse=True)
    return rows, ""


def _media_item(part) -> dict:
    data = base64.b64encode(part.data).decode("ascii")
    if part.mime_type == "application/pdf":
        return {"type": "input_file", "filename": part.name or "attachment.pdf",
                "file_data": f"data:application/pdf;base64,{data}"}
    if part.mime_type.startswith("image/"):
        return {"type": "input_image", "image_url": f"data:{part.mime_type};base64,{data}"}
    raise AiFailure("attachment-unsupported", part.mime_type[:40])


def build_request_body(model: str, request: AiRequest) -> dict:
    if sum(len(part.data) for part in request.media) > MEDIA_LIMIT_BYTES:
        raise AiFailure("attachment-too-large", "openai request limit")
    content = [_media_item(part) for part in request.media]
    content.append({"type": "input_text", "text": request.prompt})
    body = {
        "model": model,
        "store": False,
        "input": [{"role": "user", "content": content}],
        # Without a schema the answer is still one JSON object (the prompt asks for JSON).
        "text": {"format": {"type": "json_object"} if request.schema is None else {
            "type": "json_schema", "name": request.schema_name, "strict": True,
            "schema": openai_strict_schema(request.schema),
        }},
    }
    if request.effort:
        body["reasoning"] = {"effort": request.effort}
    return body


def classify_error(status: int, reply: str, effort: str = "") -> tuple[str, str]:
    try:
        error = json.loads(reply).get("error") or {}
    except (ValueError, TypeError, AttributeError):
        error = {}
    if not isinstance(error, dict):
        error = {}
    code = safe_code(error.get("code")) or safe_code(error.get("type"))
    param = safe_code(error.get("param"))
    detail = f"http {status}" + (f" {code}" if code else "")
    if status == 401:
        return "key-invalid", detail
    if status == 403:
        return "forbidden", detail
    if status == 404 or code == "model_not_found":
        return "model-unavailable", detail
    if status == 413:
        return "attachment-too-large", detail
    if status == 429:
        return ("billing" if code in _BILLING_CODES else "rate-limited"), detail
    if status == 400:
        if effort and "reasoning" in param:
            return "effort-unsupported", detail
        return "request-rejected", detail
    if status >= 500:
        return "service-unavailable", detail
    return "request-rejected", detail


def parse_reply(payload: dict) -> AiResult:
    if payload.get("status") == "incomplete":
        details = payload.get("incomplete_details")
        reason = details.get("reason") if isinstance(details, dict) else ""
        raise AiFailure("refused" if reason == "content_filter" else "truncated", safe_code(reason))
    texts = []
    for item in payload.get("output") or []:
        if not isinstance(item, dict) or item.get("type") != "message":
            continue
        for part in item.get("content") or []:
            if not isinstance(part, dict):
                continue
            if part.get("type") == "refusal":
                raise AiFailure("refused", "refusal")
            if part.get("type") == "output_text" and isinstance(part.get("text"), str):
                texts.append(part["text"])
    if not texts:
        raise AiFailure("shape", "output_text 없음")
    usage = payload.get("usage") if isinstance(payload.get("usage"), dict) else {}
    details = usage.get("output_tokens_details") if isinstance(usage.get("output_tokens_details"), dict) else {}
    served = payload.get("model")
    return AiResult(
        text="".join(texts),
        served_model=served if isinstance(served, str) else "",
        input_tokens=count(usage.get("input_tokens")),
        output_tokens=count(usage.get("output_tokens")),
        reasoning_tokens=count(details.get("reasoning_tokens")),
    )
