from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass, field
from pathlib import Path

# 새 설치는 PATH의 gws를 절대 기본 실행 대상으로 삼지 않는다. 이 목록 필드는
# 예전 settings.json을 읽고 다시 저장하기 위해서만 남겨 둔다.
DEFAULT_GWS_COMMAND: list[str] = []
# AI-PROVIDER-01 (2026-11-23): the teacher picks the AI company, a model from that company's own
# model list, and a reasoning effort. This replaces the one-company, two-model limit of
# AI-KEY-02/03. What stays: the alias "gemini-3.5-flash" is never sent (it was served as
# gemini-3.6-flash), and a settings file written before this choice existed keeps sending
# exactly what it sent before (Gemini, one of the two earlier ids, "high" only on Flash-Lite).
GEMINI_MODEL = "gemini-3.5-flash-lite"
# AI-KEY-04 (owner 2026-11-26): the Gemini API key mode uses Flash-Lite and nothing else, for every
# purpose. A saved Gemini model of any other id reads (and is saved) as Flash-Lite, and no Gemini
# model list is fetched. This replaces the Gemini model choice of AI-PROVIDER-01 / AI-KEY-03.
ALLOWED_GEMINI_MODELS = (GEMINI_MODEL,)
# The levels Flash-Lite takes (ai_provider.MODEL_EFFORTS); a saved Gemini effort outside them reads as "high".
GEMINI_EFFORTS = ("", "minimal", "low", "medium", "high")
DEFAULT_GEMINI_MODEL = GEMINI_MODEL
DEFAULT_HOTKEY = "ctrl+alt+win"
AI_PROVIDERS = ("gemini", "openai", "anthropic")
# AI-CLI-01 (2026-11-24): a program the teacher installed and signed in to (Claude Code, Codex,
# Antigravity).
# These have no API key and no fetched model list, so they are kept apart from AI_PROVIDERS;
# ALL_AI_PROVIDERS is every value `ai_provider` may hold.
CLI_PROVIDERS = ("claude_cli", "codex_cli", "agy_cli")
ALL_AI_PROVIDERS = AI_PROVIDERS + CLI_PROVIDERS
# Saved as the model of a CLI company: send no model option (the program's own default).
# "" (nothing chosen yet) means the app's small default model for that program.
CLI_DEFAULT_MODEL = "cli-default"
DEFAULT_AI_PROVIDER = "gemini"
# "" = send no effort (the company's default). Names are the companies' documented levels.
AI_EFFORTS = ("", "none", "minimal", "low", "medium", "high", "xhigh", "max")
# Stored only by code that never chose an effort: resolves to "high" on Flash-Lite, else "".
LEGACY_EFFORT = "legacy"
_MODEL_ID = re.compile(r"[A-Za-z0-9._:-]{1,100}")
# Ids that are never kept or sent. Gemini: an alias that answers as another model. Codex: ids of
# the 2026-11-24 table that a ChatGPT sign-in refuses (model_not_found, measured 2026-11-25); a
# saved one reads as "" = this app's default model for the program (ai_cli._SPECS). Antigravity:
# ids of the 2026-11-24 table that agy 1.5.16 refuses ("invalid model selection") or that answered
# empty and leave on 2026-11-30 (Gemini 3.8 Flash), measured 2026-11-25 (AGY-MEASURE-01).
DENIED_MODEL_IDS = {"gemini": frozenset({"gemini-3.5-flash"}),
                    "codex_cli": frozenset({"gpt-6.2-sol", "gpt-6.2-astra"}),
                    "agy_cli": frozenset({"gemini-3.6-flash-medium", "gemini-3.6-flash-high",
                                          "gemini-3.8-flash-medium", "gemini-4-carbon-medium"})}


GOOGLE_ACCOUNT_KINDS = ("goedu", "gmail", "both")


def normalize_ai_provider(value: object) -> str:
    return value if isinstance(value, str) and value in ALL_AI_PROVIDERS else DEFAULT_AI_PROVIDER


def valid_model_id(provider: str, value: object) -> bool:
    return (isinstance(value, str) and bool(_MODEL_ID.fullmatch(value))
            and value not in DENIED_MODEL_IDS.get(provider, ()))


def normalize_ai_model(provider: str, value: object) -> str:
    """A well-formed id that is not a known alias; whether it may be sent is checked against the
    company's fetched list at request time (ai_provider.model_sendable)."""
    if provider == "gemini":
        return GEMINI_MODEL  # AI-KEY-04: the only Gemini model
    if valid_model_id(provider, value):
        return value
    return ""


def normalize_gemini_model(value: object) -> str:
    return normalize_ai_model("gemini", value)


def require_allowed_gemini_model(value: object) -> str:
    """Last check before a request URL is built: refuse instead of sending an alias or junk."""
    if value != GEMINI_MODEL:  # AI-KEY-04
        raise ValueError("Gemini model not allowed")
    return value


def legacy_gemini_effort(model: object) -> str:
    return "high" if model == GEMINI_MODEL else ""


def normalize_ai_effort(value: object) -> str:
    return value if isinstance(value, str) and value in AI_EFFORTS else ""


@dataclass
class BridgeSettings:
    hotkey: str = DEFAULT_HOTKEY
    gemini_api_key: str = ""
    # AI-KEY-AUTO-01 (owner 2026-12-16): where the saved Gemini key came from, "auto" ([AI 키 자동으로 받기]) or
    # "paste" (키 직접 넣기), and a mark that ties that answer to this very key (own_key_mark). Only such a key is
    # sent before the server's key (own_gemini_key_first). A key saved by an earlier version, or changed by another
    # save, has no matching mark and stays as before (the server's key first). Neither value is the key.
    gemini_key_origin: str = ""
    gemini_key_mark: str = ""
    # AI 연결 (owner 2026-12-16): the subscription program last chosen in the card 유료 구독 중인 AI 모델, kept on this
    # PC so that the card shows it again while another card (an API key) is the chosen AI. "" = none chosen yet.
    ai_cli_pick: str = ""
    gemini_model: str = DEFAULT_GEMINI_MODEL
    # AI-PROVIDER-01: which company analyses notes, and each company's own key, model and effort.
    # Keys are stored like the Gemini key (this file only) and never logged or reported.
    ai_provider: str = DEFAULT_AI_PROVIDER
    # AI-CHOICE-01: the teacher's answer to "which Google account do you use?" ("goedu", "gmail",
    # "both", or "" = not answered). It only chooses a guidance sentence; nothing is gated by it.
    google_account_kind: str = ""
    gemini_effort: str = LEGACY_EFFORT
    openai_api_key: str = ""
    openai_model: str = ""
    openai_effort: str = ""
    anthropic_api_key: str = ""
    anthropic_model: str = ""
    anthropic_effort: str = ""
    # AI-CLI-01: the model name and effort handed to the teacher's own program. No key exists.
    claude_cli_model: str = ""
    claude_cli_effort: str = ""
    codex_cli_model: str = ""
    codex_cli_effort: str = ""
    agy_cli_model: str = ""
    agy_cli_effort: str = ""
    # AI-CLI-02: the helper runs the chosen program's own update once a day. On by default.
    ai_cli_auto_update: bool = True
    # "<company> <model>" when an analysis found that this model refuses the chosen effort and the
    # saved effort was set back to "" (the screen says so once; cleared when the teacher chooses).
    ai_effort_notice: str = ""
    # SUMMARY-OUTLINE-01: the model that makes the outline summary (a button in the message window).
    # The company is always the analysis company; `summary_provider` only says which company
    # `summary_model` was chosen for, so a model picked for another company is never sent.
    summary_provider: str = ""
    summary_model: str = ""
    summary_effort: str = ""
    # HOTKEY-OUT-01 (2026-11-24): what one press of the capture hotkey makes. All six are on by
    # default: the five kinds the hotkey registered before this choice, and the outline summary,
    # which the helper now makes after each press (owner, same day: no extra button press).
    # A file without these keys reads as the defaults.
    out_work_calendar: bool = True
    out_school_calendar: bool = True
    out_work_tasks: bool = True
    out_homeroom_tasks: bool = True
    # Read only, for a file saved before 2026-11-25: the registration analysis no longer writes
    # student notices (CHAT-IMAGE-01); its saved value becomes out_chat_students once, in load_settings.
    out_student_notices: bool = True
    auto_outline: bool = True
    # CHAT-IMAGE-01 / HOTKEY-OUT-01 (owner 2026-11-25): whether the 학생·학부모 안내 of a note's 종합 정리 is
    # offered for sending over Google Chat, per reader. Off: the 종합 정리 is made as before, and nothing
    # about that reader's notice is counted, shown as to send, or sent.
    out_chat_students: bool = True
    out_chat_parents: bool = True
    # HOTKEY-OUT-01 (2026-11-25): the note's files go to the teacher's Google Drive and onto its calendar
    # items (DRIVE-ATT-01). Off: nothing is uploaded; the registration is otherwise the same.
    out_drive_files: bool = True
    brity_download_dir: str = r"C:\BrityWorks\BrityMessenger\download"
    # 실패 화면이 뜰 때 개발자에게 자동 보고할지. 기본은 켬(2026-09-02 사용자 결정).
    error_reports_enabled: bool = True
    # 예전 settings.json을 잃지 않고 다시 저장하기 위한 읽기 전용 호환 자료다.
    # 실행할 때는 이 값을 쓰지 않고 tool_runtime이 검증한 전체 경로만 쓴다.
    gws_command: list[str] = field(default_factory=lambda: list(DEFAULT_GWS_COMMAND))


OWN_KEY_ORIGINS = ("auto", "paste")


def own_key_mark(key: object) -> str:
    """A short one-way mark of a key (not the key, and no part of it): it only says whether the saved origin was
    written for the key that is saved now."""
    import hashlib

    text = str(key or "").strip()
    return hashlib.sha256(("tm-own-key-origin|" + text).encode("utf-8")).hexdigest()[:24] if text else ""


def own_gemini_key_first(loaded: BridgeSettings) -> bool:
    """Whether the saved Gemini key is one that [API 키 자동으로 받기] received or the key box of AI 연결 saved (both
    after Google accepted it), and still that key. OWN-AI-ONLY-01 (owner 2026-12-16): the note jobs are sent with
    the saved key whatever this says (note_ai_server.sender); the screen uses it to tell an earlier version's key."""
    key = str(getattr(loaded, "gemini_api_key", "") or "").strip()
    return (bool(key) and getattr(loaded, "gemini_key_origin", "") in OWN_KEY_ORIGINS
            and getattr(loaded, "gemini_key_mark", "") == own_key_mark(key))


def load_settings(path: Path) -> BridgeSettings:
    loaded = BridgeSettings()
    try:
        raw = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return loaded
    if not isinstance(raw, dict):
        return loaded
    for key, value in raw.items():
        if not hasattr(loaded, key):
            continue
        default = getattr(loaded, key)
        if isinstance(default, bool):
            if isinstance(value, bool):
                setattr(loaded, key, value)
        elif isinstance(default, float):
            if isinstance(value, (int, float)) and not isinstance(value, bool):
                setattr(loaded, key, float(value))
        elif isinstance(default, str):
            if isinstance(value, str):
                setattr(loaded, key, value)
        elif isinstance(default, list):
            if isinstance(value, list):
                setattr(loaded, key, value)
    if "out_chat_students" not in raw and raw.get("out_student_notices") is False:
        loaded.out_chat_students = False  # the old 학생 안내 초안 switch, carried over once
    normalize_ai_fields(loaded, legacy="ai_provider" not in raw)
    try:
        from brity_bridge.hotkey import parse_hotkey

        loaded.hotkey = parse_hotkey(loaded.hotkey).text
    except ValueError:
        loaded.hotkey = DEFAULT_HOTKEY
    return loaded


def normalize_ai_fields(loaded: BridgeSettings, *, legacy: bool = False) -> BridgeSettings:
    """Make the AI choice well-formed. `legacy` (the file predates the choice) no longer changes
    anything: every Gemini id becomes Flash-Lite since AI-KEY-04."""
    loaded.ai_provider = normalize_ai_provider(loaded.ai_provider)
    if loaded.google_account_kind not in GOOGLE_ACCOUNT_KINDS:
        loaded.google_account_kind = ""
    # AI-KEY-04: another saved Gemini model becomes Flash-Lite. Its effort follows as the screen's
    # model change did: the old model's default ("") becomes Flash-Lite's ("high"), and a level
    # Flash-Lite does not take becomes "high" too.
    moved = loaded.gemini_model != GEMINI_MODEL
    for provider in AI_PROVIDERS:
        setattr(loaded, f"{provider}_model", normalize_ai_model(provider, getattr(loaded, f"{provider}_model")))
        effort = getattr(loaded, f"{provider}_effort")
        if provider == "gemini" and effort == LEGACY_EFFORT:
            effort = legacy_gemini_effort(loaded.gemini_model)
        effort = normalize_ai_effort(effort)
        if provider == "gemini" and ((moved and effort == "") or effort not in GEMINI_EFFORTS):
            effort = "high"
        setattr(loaded, f"{provider}_effort", effort)
    for provider in CLI_PROVIDERS:
        setattr(loaded, f"{provider}_model", normalize_ai_model(provider, getattr(loaded, f"{provider}_model")))
        setattr(loaded, f"{provider}_effort", normalize_ai_effort(getattr(loaded, f"{provider}_effort")))
    if loaded.summary_provider not in ALL_AI_PROVIDERS or not valid_model_id(loaded.summary_provider, loaded.summary_model):
        loaded.summary_provider = loaded.summary_model = loaded.summary_effort = ""
    # AI-KEY-04: a 종합 정리 choice of another Gemini model is dropped; the default (Flash-Lite,
    # "high") applies. A Flash-Lite choice keeps its effort.
    if loaded.summary_provider == "gemini" and loaded.summary_model != GEMINI_MODEL:
        loaded.summary_provider = loaded.summary_model = loaded.summary_effort = ""
    loaded.summary_effort = normalize_ai_effort(loaded.summary_effort)
    if loaded.summary_provider == "gemini" and loaded.summary_effort not in GEMINI_EFFORTS:
        loaded.summary_effort = "high"
    return loaded


# The outline summary's Gemini model: Flash-Lite, the only Gemini model since AI-KEY-04 (2026-11-26).
# The effort is the one the analysis sends to Flash-Lite ("high") unless the teacher chose another.
SUMMARY_GEMINI_MODEL = GEMINI_MODEL


def summary_selection(loaded) -> tuple[str, str, str, bool]:
    """(company, model, effort, chosen) for the outline summary (SUMMARY-OUTLINE-01).

    SUMMARY-MODEL-02 (owner 2026-12-01): the summary has no model choice of its own. The company, the
    model and the effort are the analysis ones (사용할 AI): what the teacher chose once is used for both
    (EFFORT-SHOWN-01, same day; until then the summary sent "high" on Gemini and no effort elsewhere).
    A summary_provider / summary_model / summary_effort saved earlier stays in the settings file and
    is not read here. `chosen` is always False.
    """
    provider = normalize_ai_provider(getattr(loaded, "ai_provider", DEFAULT_AI_PROVIDER))
    effort = getattr(loaded, f"{provider}_effort", "")
    if provider == "gemini":
        if effort in (None, LEGACY_EFFORT):
            effort = legacy_gemini_effort(SUMMARY_GEMINI_MODEL)
        return provider, SUMMARY_GEMINI_MODEL, normalize_ai_effort(effort), False
    return provider, normalize_ai_model(provider, getattr(loaded, f"{provider}_model", "")), normalize_ai_effort(effort), False


# HOTKEY-OUT-01: the four kinds one hotkey press can register, in the order the screen lists them.
# (Until 2026-11-25 a fifth, student_notices: the notice now comes from the 종합 정리, CHAT-IMAGE-01.)
HOTKEY_OUTPUTS = ("work_calendar", "school_calendar", "work_tasks", "homeroom_tasks")
HOMEROOM_HOTKEY_OUTPUTS = ("homeroom_tasks",)


def chat_notice_switches(loaded, homeroom: bool = True) -> dict[str, bool]:
    """{"students", "parents"}: whether that reader's notice is offered for sending. The notice
    goes to the class group chat and the class's guardians, so only for a homeroom teacher."""
    return {reader: bool(homeroom) and getattr(loaded, f"out_chat_{reader}", True) is not False
            for reader in ("students", "parents")}


def hotkey_output_switches(loaded) -> dict[str, bool]:
    """The saved switch of each kind. A settings object without the fields reads as on."""
    return {kind: getattr(loaded, f"out_{kind}", True) is not False for kind in HOTKEY_OUTPUTS}


def hotkey_outputs(loaded, homeroom: bool) -> dict[str, bool]:
    """What a press makes now: the switch, and the two homeroom kinds only for a homeroom teacher."""
    switches = hotkey_output_switches(loaded)
    return {kind: on and (homeroom or kind not in HOMEROOM_HOTKEY_OUTPUTS) for kind, on in switches.items()}


def hotkey_outputs_off(loaded, homeroom: bool) -> list[str]:
    """The kinds the teacher turned off that would otherwise be made (recorded with each press)."""
    return [kind for kind, on in hotkey_output_switches(loaded).items()
            if not on and (homeroom or kind not in HOMEROOM_HOTKEY_OUTPUTS)]


def effort_notice(loaded: BridgeSettings) -> tuple[str, str] | None:
    """(company, model) of a still-current "effort was set back to default" note, else None."""
    provider, _, model = str(getattr(loaded, "ai_effort_notice", "") or "").partition(" ")
    if provider not in AI_PROVIDERS or not valid_model_id(provider, model):
        return None
    if getattr(loaded, f"{provider}_model") != model or getattr(loaded, f"{provider}_effort") != "":
        return None
    return provider, model


def record_effort_dropped(path: Path, provider: str, model: str) -> bool:
    """The company refused this model's saved effort: save "" for it so the next note does not
    send a request that will be refused first. Only these two values change in the file."""
    from brity_bridge import atomic_io

    if provider not in AI_PROVIDERS or not valid_model_id(provider, model):
        return False
    try:
        raw = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return False
    if not isinstance(raw, dict) or raw.get("ai_provider") != provider:
        return False
    effort = raw.get(f"{provider}_effort")
    if raw.get(f"{provider}_model") != model or not effort or effort not in AI_EFFORTS:
        return False  # the teacher already changed the model or the effort
    raw[f"{provider}_effort"] = ""
    raw["ai_effort_notice"] = f"{provider} {model}"
    atomic_io.atomic_write_text(Path(path), json.dumps(raw, ensure_ascii=False, indent=2) + "\n")
    return True


def save_settings(path: Path, bridge_settings: BridgeSettings) -> None:
    # 설정 화면이 변경마다 저장해 쓰기 창이 상시 열려 있다 — 원자 교체가 아니면
    # 저장 중 죽는 순간 Gemini 키·단축키가 잘린 파일과 함께 증발한다.
    from brity_bridge import atomic_io

    atomic_io.atomic_write_text(
        Path(path), json.dumps(asdict(bridge_settings), ensure_ascii=False, indent=2) + "\n"
    )
