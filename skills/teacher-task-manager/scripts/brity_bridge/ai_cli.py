"""AI through a command-line program the teacher installed and signed in to (AI-CLI-01, 2026-11-24).

Three programs: Claude Code (`claude -p`), Codex (`codex exec`) and Google Antigravity (`agy`,
added by the owner's decision of 2026-11-24). This module only finds the company's own
program, checks who signed the file, runs it once with the note on standard input and reads the
answer from standard output. Installing it, opening its sign-in and the daily update are in
ai_cli_setup.py (AI-CLI-02, 2026-11-24).

What this module never does: read, copy or store a sign-in token or credential file; run a file
whose publisher signature it could not confirm; run with tools, shell, MCP, hooks or project
settings switched on; repeat a call by itself; keep standard error or the company's free text.
Gemini CLI is not wrapped (it stopped serving personal accounts). Antigravity is, although its
FAQ says wrapping `agy` in another application is not supported on consumer plans: the screen
says so and the teacher decides. Antigravity has no option that switches tools off or keeps no
conversation record, so it runs in plan mode (AGY_AGENT_MODE) and its own record remains
(AI-CLI-01, AGY-MEASURE-01).
"""
from __future__ import annotations

import contextlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from datetime import date
from pathlib import Path

from brity_bridge import process_win
from brity_bridge.ai_provider import AiFailure, AiRequest, AiResult, count, openai_strict_schema, safe_code
from brity_bridge.settings import CLI_DEFAULT_MODEL, CLI_PROVIDERS

# Model names offered on the screen. A fixed list with its date: neither program has a command
# that lists the models a signed-in plan may use. Read the two pages again with the price pages
# (AI-PROVIDER-01 periodic check) and update MODEL_TABLE_DATE in the same change.
MODEL_TABLE_DATE = "2026-12-06"
MODEL_TABLE_STALE_DAYS = 60
MODEL_PAGES = {
    "claude_cli": "https://code.claude.com/docs/en/model-config",
    "codex_cli": "https://learn.chatgpt.com/docs/models",
    "agy_cli": "https://antigravity.google/docs/cli/headless",
}
ANALYSIS_TIMEOUT_SECONDS = 180.0
STATUS_TIMEOUT_SECONDS = 30.0
SIGNATURE_TIMEOUT_SECONDS = 90.0  # Windows hashes the whole file (several hundred MB)
# The guard of one call: a prompt over this is not sent.
TEXT_LIMIT = 200_000
# A note (body + attachment text) over this would not fit one call next to the analysis
# instruction (about 37,500 characters, measured 2026-11-25; PROMPT_ROOM leaves a margin). Up to
# it the whole note goes in one run, word for word: the subscription models read long text well
# and every extra run costs 10-50 seconds and plan usage (owner/supervisor 2026-11-25). Only over
# it are the long attachments shortened first, piece by piece
# (gemini_analyze._run_cli_analysis, ATTACH-PERFILE-01). The API companies keep their own
# trigger (gemini_analyze.LONG_TEXT_TRIGGER, 30,000).
PROMPT_ROOM = 45_000
LONG_TEXT_TRIGGER = TEXT_LIMIT - PROMPT_ROOM
IMAGE_TYPES = {"image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp"}
IMAGE_LIMIT_BYTES = 20 * 1024 * 1024
MAX_IMAGES = 8
UNSENT_MEDIA_TEXT = "(이 파일의 화면은 AI에 전달하지 않았음)"
_ROLE = (
    "You are a careful assistant inside a teacher's desktop app. Use no tools. "
    "Follow the user's instructions exactly and answer only in the requested format."
)

_SPECS = {
    "claude_cli": {
        "name": "Claude Code",
        "label": "Claude Code (내 PC에 설치된 것)",
        "command": "claude",
        "log": "claude",
        "signer": "Anthropic, PBC",
        # The native installer's place, then the signed program inside the npm package.
        "candidates": (
            ("USERPROFILE", r".local\bin\claude.exe"),
            ("APPDATA", r"npm\node_modules\@anthropic-ai\claude-code\bin\claude.exe"),
        ),
        # Present without a signed program above = installed in a form this app does not run.
        "wrappers": (("APPDATA", r"npm\claude.cmd"),),
        "status_args": ("auth", "status"),
        # Aliases the program's own --help names; each follows the company's newest model.
        "models": (("sonnet", "Sonnet"), ("haiku", "Haiku"), ("opus", "Opus"), ("fable", "Fable")),
        "default_model": "opus",  # owner 2026-12-01; a saved choice is never replaced
        "efforts": ("low", "medium", "high", "xhigh", "max"),  # --effort, from --help
        # EFFORT-SHOWN-01 (owner 2026-12-01): the level the program uses when no --effort is sent,
        # shown selected in place of a "default" choice. Read from MODEL_PAGES["claude_cli"] on
        # 2026-12-01: "Fable 5.2, Opus 5.5, Sonnet 5.5, and Haiku 5.5 default to `medium`" (the four
        # aliases above). Not measured. A level the teacher saved in Claude Code itself (/effort)
        # applies instead; this app still sends no --effort for it. Read again with the model table.
        "default_effort": "medium",
        "account": "Claude",
        # AI-CLI-02: the company named on the screen, its own sign-in and update commands.
        "company": "Anthropic",
        "login_args": ("auth", "login"),
        # AI-CLI-ACCT-01 (owner 2026-12-03): the program's own sign-out, run before a sign-in with another account.
        "logout_args": ("auth", "logout"),
        "login_console": True,  # the browser may show a code to paste into the program's window
        "update_args": ("update",),
    },
    "codex_cli": {
        "name": "Codex",
        "label": "Codex (내 PC에 설치된 것, ChatGPT 로그인)",
        "command": "codex",
        "log": "codex",
        "signer": "OpenAI OpCo, LLC",
        # The installer's signed program first: the npm copy can be an older version.
        "candidates": (
            ("LOCALAPPDATA", r"Programs\OpenAI\Codex\bin\codex.exe"),
            ("APPDATA", r"npm\node_modules\@openai\codex\node_modules\@openai\codex-win32-x64"
                        r"\vendor\x86_64-pc-windows-msvc\bin\codex.exe"),
        ),
        "wrappers": (("APPDATA", r"npm\codex.cmd"),),
        "status_args": ("login", "status"),
        # Measured 2026-11-25 with a ChatGPT sign-in (Codex 0.164.0): these four ids and "no model"
        # are accepted; gpt-6.2-sol and gpt-6.2-astra (in the table of 2026-11-24, taken from the
        # models page) are refused with model_not_found ("not supported when using Codex with a
        # ChatGPT account"). On four real notes Astra was the most accurate (outline and analysis
        # times right, about twice as slow as Terra), Terra fast with one wrong time, Luna the
        # fastest but weak (repeated failure, duplicates, wrong period labels). The third field is
        # that measurement in a word; it is not shown on the screen (MODEL-TAIL-GONE-01, 2026-12-01). settings.RETIRED_CLI_MODELS holds the refused ids.
        "models": (("gpt-6-astra", "GPT-6 Astra", "가장 정확"), ("gpt-6.1-sol", "GPT-6.1 Sol"),
                   ("gpt-6.1-terra", "GPT-6.1 Terra", "빠름"),
                   ("gpt-6-luna", "GPT-6 Luna", "가장 빠르지만 정확도가 낮아요")),
        "default_model": "gpt-6-astra",
        # Every id in the list was accepted by the signed-in program on this day (the other two
        # lists keep MODEL_TABLE_DATE: they were read from the companies' pages, not measured).
        "models_checked": "2026-11-25",
        "efforts": (),  # a config override exists but was not measured: no effort is sent
        "account": "ChatGPT",
        "company": "OpenAI",
        "login_args": ("login",),
        "logout_args": ("logout",),
        "login_console": False,  # opens the browser and takes the answer on localhost
        "update_args": ("update",),
    },
}
_SPECS["agy_cli"] = {
    "name": "Antigravity",
    "label": "Antigravity (내 PC에 설치된 것, Google 로그인)",
    "command": "agy",
    "log": "agy",
    "signer": "Google LLC",
    "candidates": (("LOCALAPPDATA", r"agy\bin\agy.exe"),),
    "wrappers": (),
    # No status command: listing models fails with "Please sign in" when signed out (measured).
    "status_args": ("models",),
    # Measured 2026-11-25 with agy 1.5.16 signed in on an education (goedu.kr Workspace) account:
    # `agy models` lists these slugs (each carries its effort). Medium: analysis 2/2 and outline
    # 2/2 valid in 37-62 s. No model (= Hydrogen High): valid but 157 s for an analysis, close to
    # ANALYSIS_TIMEOUT_SECONDS. Low and the High slug itself were listed but not called. Left out:
    # gemini-3.6-flash-* and gemini-4-carbon-* (refused, "invalid model selection"), Gemini 3.8
    # Flash (empty answers 3/4, removed by Google on 2026-11-30) and the Claude / GPT-OSS models
    # Antigravity offers. settings.DENIED_MODEL_IDS holds the removed ids (AGY-MEASURE-01).
    "models": (("gemini-4-hydrogen-medium", "Gemini 4 Hydrogen (Medium)", "쪽지 1건에 40~60초"),
               ("gemini-4-hydrogen-low", "Gemini 4 Hydrogen (Low)"),
               ("gemini-4-hydrogen-high", "Gemini 4 Hydrogen (High)", "느려요: 2분 30초쯤 걸려 제한 시간(3분)에 가까워요")),
    "default_model": "gemini-4-hydrogen-medium",
    "models_checked": "2026-11-25",
    "models_note": ("2026-11-25에 교육청 계정 로그인으로 Antigravity가 보여 준 목록이에요. "
                    "실제 분석은 Medium으로만 확인했어요."),
    "efforts": (),
    "account": "Google",
    "company": "Google",
    "login_args": (),  # no sign-in command: the program itself asks when it starts
    # AI-CLI-ACCT-01: no sign-out command (`agy --help` 1.5.22); the company documents only `/logout` typed inside
    # a session. This app does not remove its keyring entry, so the account switch is off for Antigravity.
    "logout_args": (),
    "login_console": True,
    "update_args": ("update",),
}
# Two grey lines under the Antigravity choice (owner 2026-11-24: no warning window, no extra step;
# wording of 2026-11-25 after the measurement, AGY-MEASURE-01). `agy --help` (1.5.16) has no option
# that keeps no conversation record, so the second line says the record stays.
AGY_TERMS_NOTE = ("Teacher Manager는 교육청 계정의 기본 제공량으로만 확인했어요. 약 40번 요청한 뒤 한 주 사용량이 "
                  "끝났어요(2026-11-25). 유료 Google AI 요금제로는 아직 확인하지 못했어요.")
AGY_RECORD_NOTE = ("Google 약관은 다른 앱이 Antigravity를 불러 쓰는 것을 소비자 요금제에서 지원하지 않는다고 적고 있어요. "
                   "Antigravity는 요청할 때마다 대화 기록을 이 PC에 남겨요.")
# The only mode this app may run Antigravity in (measured 2026-11-25, agy 1.5.16, AGY-MEASURE-01).
# "default" is refused ("unrecognized value", exit 1); accepted: plan, accept-edits, auto. In plan
# mode 10/10 real summary prompts with hidden instructions used no tool; with the whole prompt
# hostile it read and wrote only inside its own (empty, temporary) folder and one TEMP folder and
# refused Documents, URLs and commands. Without --settings the program's default is auto, which
# read Documents, opened URLs, ran commands and wrote to Documents: --settings is never dropped.
AGY_AGENT_MODE = "plan"
LABELS = {provider: spec["name"] for provider, spec in _SPECS.items()}


def is_cli(provider: object) -> bool:
    return provider in CLI_PROVIDERS


def table_stale(today: date | None = None) -> bool:
    return ((today or date.today()) - date.fromisoformat(MODEL_TABLE_DATE)).days > MODEL_TABLE_STALE_DAYS


def model_flag(provider: str, saved: object) -> str:
    """The value for the program's model option; "" = send none (the program's own default).
    Only a name from the fixed table is ever sent; anything else is the app's default model."""
    spec = _SPECS[provider]
    if saved == CLI_DEFAULT_MODEL:
        return ""
    return saved if any(saved == row[0] for row in spec["models"]) else spec["default_model"]


def model_label(provider: str, saved: object) -> str:
    if saved == CLI_DEFAULT_MODEL:
        return f"{_SPECS[provider]['name']} 기본 모델"
    flag = model_flag(provider, saved)
    return next((row[1] for row in _SPECS[provider]["models"] if row[0] == flag), flag)


def effort_flag(provider: str, effort: object) -> str:
    return effort if isinstance(effort, str) and effort in _SPECS[provider]["efforts"] else ""


# ---------- find the program and check who signed it ----------

def _candidate_paths(provider: str, key: str = "candidates", environ=None) -> list[Path]:
    environ = os.environ if environ is None else environ
    made = []
    for variable, tail in _SPECS[provider][key]:
        base = str(environ.get(variable) or "").strip()
        if base and Path(base).is_absolute():
            made.append(Path(base) / tail)
    return made


def _system_tool(name: str) -> str:
    root = os.environ.get("SystemRoot") or r"C:\Windows"
    return str(Path(root) / "System32" / name)


def _run(args, *, data=None, cwd=None, env=None, timeout=None, keep_stderr=False):
    """(exit code, standard output bytes, timed out). Standard error is discarded unless asked
    for (the status commands only: Codex echoes the whole input on standard error)."""
    stderr = subprocess.STDOUT if keep_stderr else subprocess.DEVNULL
    proc = process_win.popen_hidden(
        list(args), cwd=None if cwd is None else str(cwd), env=env,
        stdin=subprocess.PIPE if data is not None else subprocess.DEVNULL,
        stdout=subprocess.PIPE, stderr=stderr,
    )
    try:
        out, _ = proc.communicate(data, timeout=timeout)
        return proc.returncode, out or b"", False
    except subprocess.TimeoutExpired:
        _kill_tree(proc)
        try:
            out, _ = proc.communicate(timeout=10)
        except (subprocess.TimeoutExpired, OSError, ValueError):
            out = b""
        return proc.returncode, out or b"", True


def _kill_tree(proc) -> None:
    if sys.platform == "win32":
        try:
            subprocess.run(
                [_system_tool("taskkill.exe"), "/PID", str(proc.pid), "/T", "/F"],
                **process_win.hidden_process_kwargs(), stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL, timeout=15,
            )
        except (OSError, subprocess.SubprocessError):
            pass
    try:
        proc.kill()
    except OSError:
        pass


_signers: dict[tuple, str] = {}
_signers_lock = threading.Lock()
# Properties only, no method call: the script also runs where a school PC's policy puts
# PowerShell in Constrained Language Mode. The certificate's common name is taken out below.
_SIGNER_SCRIPT = (
    "$s = Get-AuthenticodeSignature -LiteralPath $env:TM_AI_CLI_FILE; "
    "'TM_STATUS=' + $s.Status; "
    "'TM_SUBJECT=' + $s.SignerCertificate.Subject"
)


def subject_common_name(subject: object) -> str:
    """The CN field of a certificate Subject as Windows writes it (`CN="Anthropic, PBC", O=...`),
    or "" when there is not exactly one. Fields are split outside quotes only, so a CN-looking
    text inside another field is never taken, and nothing is matched against the whole Subject."""
    text = str(subject or "")
    fields, current, quoted, index = [], [], False, 0
    while index < len(text):
        ch = text[index]
        if quoted:
            if ch == '"' and text[index + 1:index + 2] == '"':
                current.append('"')
                index += 1
            elif ch == '"':
                quoted = False
            else:
                current.append(ch)
        elif ch == '"':
            quoted = True
        elif ch == "\\" and index + 1 < len(text):
            current.append(text[index + 1])
            index += 1
        elif ch == ",":
            fields.append("".join(current))
            current = []
        else:
            current.append(ch)
        index += 1
    if quoted:
        return ""
    fields.append("".join(current))
    names = [value.strip() for key, found, value in (field.partition("=") for field in fields)
             if found and key.strip().upper() == "CN"]
    return names[0] if len(names) == 1 else ""


def _windows_signer(path: Path) -> str | None:
    """The publisher name of a file whose Authenticode signature Windows reports as valid, "" when
    Windows answered and it is not valid (or names nobody), None when the check itself did not
    finish (timeout, PowerShell not started, no answer). Asked of Windows PowerShell by absolute
    path, with the file path in an environment value."""
    if sys.platform != "win32":
        return ""
    env = {**os.environ, "TM_AI_CLI_FILE": str(path)}
    # A module path inherited from PowerShell 7 stops Windows PowerShell from loading its own
    # security module; without the value it uses its default.
    for key in [key for key in env if key.upper() == "PSMODULEPATH"]:
        env.pop(key)
    try:
        code, out, timed_out = _run(
            [str(Path(_system_tool("WindowsPowerShell")) / "v1.0" / "powershell.exe"),
             "-NoProfile", "-NonInteractive", "-Command", _SIGNER_SCRIPT],
            env=env, timeout=SIGNATURE_TIMEOUT_SECONDS,
        )
    except OSError:
        return None
    if timed_out or code != 0:
        return None
    status, subject = None, ""
    for line in out.decode("utf-8", "replace").splitlines():
        line = line.strip()
        if line.startswith("TM_STATUS="):
            status = line[len("TM_STATUS="):].strip()
        elif line.startswith("TM_SUBJECT="):
            subject = line[len("TM_SUBJECT="):]
    if not status:
        return None  # no status came back: the check did not finish
    return subject_common_name(subject) if status == "Valid" else ""


def signer_of(path: Path, reader=None) -> str | None:
    """Cached for this process by path, size and modified time (an updated program is read again).
    A check that did not finish (None) is not kept: the next look asks Windows again."""
    try:
        stat = Path(path).stat()
    except OSError:
        return ""
    identity = (str(path), stat.st_size, stat.st_mtime_ns)
    with _signers_lock:
        if identity in _signers:
            return _signers[identity]
    name = (reader or _windows_signer)(Path(path))
    if name is None:
        return None
    with _signers_lock:
        if len(_signers) >= 32:
            _signers.clear()
        _signers[identity] = name
    return name


def native_path(provider: str, environ=None) -> Path | None:
    """Where the company's own installer puts the program (the first known place). Only a
    program found there is updated by this app; an npm or WinGet install is left alone (AI-CLI-02)."""
    made = _candidate_paths(provider, environ=environ)
    return made[0] if made else None


def installed_form(provider: str, environ=None) -> str:
    """File existence only, no process: "program" (a candidate file exists), "wrapper" (only a
    script launcher this app does not run) or "" (nothing found)."""
    if any(path.is_file() for path in _candidate_paths(provider, environ=environ)):
        return "program"
    if any(path.is_file() for path in _candidate_paths(provider, "wrappers", environ)):
        return "wrapper"
    return ""


def find_executable(provider: str, environ=None, signer_reader=None) -> tuple[str, Path | None]:
    """("ok", path) for the first known location holding a program signed by its company;
    ("unverified", None) when something is installed but no file passed; ("unchecked", None)
    when a signature check did not finish (nothing is run, and nothing is said about the
    signature); ("missing", None). A program of the same name on PATH is never looked for."""
    found_any = unfinished = False
    for path in _candidate_paths(provider, environ=environ):
        if not path.is_file():
            continue
        found_any = True
        signer = signer_of(path, signer_reader)
        if signer is None:
            unfinished = True
        elif signer == _SPECS[provider]["signer"]:
            return "ok", path
    if unfinished:
        return "unchecked", None
    if found_any or installed_form(provider, environ) == "wrapper":
        return "unverified", None
    return "missing", None


# ---------- status: installed, signed, version, signed in (no model call) ----------

_statuses: dict[str, dict] = {}
_status_times: dict[str, float] = {}
_statuses_lock = threading.Lock()
STATUS_GUARD_WAIT_SECONDS = 5.0  # a check waits this long for a running update, then says so


def clean_env(environ=None) -> dict:
    """The teacher's environment without another session's or an API key's variables: a key in
    the environment would bill the key instead of the plan. Where each program keeps its own
    sign-in (CLAUDE_CONFIG_DIR, CODEX_HOME) stays."""
    env = dict(os.environ if environ is None else environ)
    for key in list(env):
        upper = key.upper()
        if upper.startswith(("CLAUDE", "ANTHROPIC", "OPENAI", "CODEX")) and upper not in ("CLAUDE_CONFIG_DIR", "CODEX_HOME"):
            env.pop(key)
    return env


def _version(exe: Path, runner=None) -> str:
    try:
        code, out, timed_out = (runner or _run)([str(exe), "--version"], env=clean_env(), timeout=STATUS_TIMEOUT_SECONDS)
    except OSError:
        return ""
    if timed_out or code != 0:
        return ""
    found = re.search(r"\d+\.\d+\.\d+", out.decode("utf-8", "replace"))
    return found.group(0) if found else ""


_versions: dict[str, str] = {}


def _known_version(provider: str, exe: Path, runner=None) -> str:
    """For the record and the log line: the last [확인]'s version, else --version read once per
    program file in this process (not with a test runner)."""
    cached = (cached_status(provider) or {}).get("version", "")
    if cached or runner is not None:
        return cached
    try:
        identity = f"{exe}|{exe.stat().st_mtime_ns}"
    except OSError:
        return ""
    if identity not in _versions:
        _versions[identity] = _version(exe)
    return _versions[identity]


def _signed_in(provider: str, exe: Path, runner=None) -> bool | None:
    """True / False from the program's own status command, None when it could not be read.
    Only that one fact leaves this function: the account address and plan are never kept."""
    try:
        code, out, timed_out = (runner or _run)(
            [str(exe), *_SPECS[provider]["status_args"]], env=clean_env(),
            timeout=STATUS_TIMEOUT_SECONDS, keep_stderr=True,
        )
    except OSError:
        return None
    if timed_out:
        return None
    text = out.decode("utf-8", "replace")
    if provider == "claude_cli":
        try:
            start = text.index("{")
            flag = json.JSONDecoder().raw_decode(text[start:])[0].get("loggedIn")
        except (ValueError, AttributeError):
            flag = None
        # Only the program's own answer says signed in or not; a failed command says neither.
        return flag if isinstance(flag, bool) else None
    lowered = text.lower()
    if provider == "agy_cli":
        # `agy models`: a list when signed in; "Please sign in ..." and exit 1 when not (measured).
        if "sign in" in lowered or "authentication required" in lowered:
            return False
        return True if code == 0 else None
    if "not logged in" in lowered:
        return False
    return True if code == 0 and "logged in" in lowered else None


def check_status(provider: str, runner=None, environ=None, signer_reader=None) -> dict:
    """The [확인] button: find, signature, --version and the status command. No model is called.
    {"state": ready|login|missing|unverified|unchecked|updating|unknown, "version": "x.y.z" or ""}."""
    state, exe = find_executable(provider, environ, signer_reader)
    if state != "ok":
        result = {"state": state, "version": ""}
    else:
        try:
            with in_use(provider, wait=STATUS_GUARD_WAIT_SECONDS):  # not while the update replaces it
                version = _version(exe, runner)
                signed_in = _signed_in(provider, exe, runner)
            result = {"state": "ready" if signed_in else "login" if signed_in is False else "unknown",
                      "version": version}
        except AiFailure:
            result = {"state": "updating", "version": ""}
    with _statuses_lock:
        _statuses[provider] = dict(result)
        _status_times[provider] = time.monotonic()
    return result


def cached_status(provider: str, max_age: float | None = None) -> dict | None:
    """This process's last check_status, without running anything. With max_age (seconds) an
    older check is not returned: it is no longer evidence of the state now (C6, C8)."""
    with _statuses_lock:
        found = _statuses.get(provider)
        if found and max_age is not None and time.monotonic() - _status_times.get(provider, 0.0) > max_age:
            return None
        return dict(found) if found else None


def forget_status(provider: str | None = None) -> None:
    with _statuses_lock:
        if provider is None:
            _statuses.clear()
            _status_times.clear()
        else:
            _statuses.pop(provider, None)
            _status_times.pop(provider, None)


# The versions the call arguments (tools off, no session kept) were measured on (AI-CLI-01). Another
# version is not refused: it is marked in the log line and said in grey on the screen.
VERIFIED_VERSIONS = {
    "claude_cli": ("2.1.330",),
    "codex_cli": ("0.164.0",),
    "agy_cli": ("1.5.16",),  # plan mode + sandbox + empty folder, measured 2026-11-25 (AGY-MEASURE-01)
}


def version_verified(provider: str, version: object) -> bool:
    return bool(version) and str(version) in VERIFIED_VERSIONS.get(provider, ())


def version_tag(provider: str, version: object) -> str:
    """" unverified-version" for the log line of a call with a version outside the table, else ""."""
    return "" if version_verified(provider, version) else " unverified-version"


def version_note(provider: str, version: object) -> str:
    if not version or version_verified(provider, version):
        return ""
    known = ", ".join(f"v{item}" for item in VERIFIED_VERSIONS.get(provider, ()))
    return (f"설치된 v{version}은 Teacher Manager가 아직 확인하지 않은 버전이에요."
            + (f" 확인한 버전은 {known}이에요." if known else "") + " 그대로 쓸 수 있어요.")


# ---------- in use / being updated (AI-CLI-02) ----------
# One small lock file per program in the user's temporary folder. A call holds one byte of it
# for as long as the program runs; the daily update holds the whole range and so starts only when
# no call is running, in this process or another (helper and dashboard). Windows drops the locks
# when a process ends. A lock that cannot be made never blocks a call.
_USE_SLOTS = 64
UPDATE_WAIT_SECONDS = 60.0


def _use_file(provider: str):
    if sys.platform != "win32":
        return None
    try:
        return open(Path(tempfile.gettempdir()) / f"tm-ai-cli-{_SPECS[provider]['log']}.lock", "a+b")
    except OSError:
        return None


def _lock_bytes(handle, offset: int, length: int) -> bool:
    import msvcrt

    try:
        handle.seek(offset)
        msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, length)
        return True
    except OSError:
        return False


@contextlib.contextmanager
def in_use(provider: str, wait: float = UPDATE_WAIT_SECONDS, sleep=time.sleep):
    """Held around one call. While the update holds the program this waits up to `wait` seconds
    and then raises AiFailure("cli-updating"): the call is not run and nothing is repeated."""
    handle = _use_file(provider)
    if handle is None:
        yield
        return
    try:
        first = (os.getpid() + threading.get_ident()) % _USE_SLOTS
        deadline = time.monotonic() + wait
        slot = None
        while slot is None:
            slot = next((index for index in ((first + step) % _USE_SLOTS + 1 for step in range(_USE_SLOTS))
                         if _lock_bytes(handle, index, 1)), None)
            if slot is None:
                if time.monotonic() >= deadline:
                    raise AiFailure("cli-updating", "")
                sleep(1.0)
        yield
    finally:
        handle.close()  # closing the handle releases its lock


def hold_for_update(provider: str):
    """A handle that keeps every call out while it is open, or None when a call is running now
    (or on a system without the lock). Close it when the update has ended."""
    handle = _use_file(provider)
    if handle is None:
        return None
    if _lock_bytes(handle, 0, _USE_SLOTS + 1):
        return handle
    handle.close()
    return None


# ---------- one call ----------

def split_media(provider: str, media) -> tuple[list, list[str]]:
    """(parts handed to the program, names of parts that are not). Codex takes pictures with its
    -i option while tools stay off; Claude Code would need its Read tool, so it gets none."""
    sent, unsent, total = [], [], 0
    for part in media or ():
        size = len(getattr(part, "data", b"") or b"")
        if (provider == "codex_cli" and getattr(part, "mime_type", "") in IMAGE_TYPES
                and len(sent) < MAX_IMAGES and total + size <= IMAGE_LIMIT_BYTES):
            sent.append(part)
            total += size
        else:
            unsent.append(str(getattr(part, "name", "") or ""))
    return sent, unsent


def _claude_args(exe: Path, model: str, effort: str, schema: dict | None) -> list[str]:
    args = [
        str(exe), "-p", "--output-format", "json", "--safe-mode", "--tools", "",
        "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence",
        "--no-chrome", "--system-prompt", _ROLE,
    ]
    if schema is not None:
        from brity_bridge import ai_anthropic

        args += ["--json-schema", json.dumps(ai_anthropic._schema(schema), ensure_ascii=True, separators=(",", ":"))]
    if model:
        args += ["--model", model]
    if effort:
        args += ["--effort", effort]
    return args


_CODEX_OFF = ("shell_tool", "unified_exec", "apps", "plugins", "multi_agent", "hooks", "view_image",
              "image_generation", "skill_search", "tool_suggest", "sleep_tool")


def _codex_args(exe: Path, model: str, schema_file: Path | None, image_files) -> list[str]:
    args = [str(exe), "exec", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config",
            "--ignore-rules", "-s", "read-only", "--color", "never", "--json"]
    for feature in _CODEX_OFF:
        args += ["--disable", feature]
    args += ["-c", 'web_search="disabled"', "-c", "project_doc_max_bytes=0"]
    if schema_file is not None:
        args += ["--output-schema", str(schema_file)]
    if model:
        args += ["-m", model]
    for image in image_files:
        args += ["-i", str(image)]
    return [*args, "-"]  # the prompt comes on standard input


def _agy_args(exe: Path, model: str, schema_file: Path | None, settings_file: Path, timeout: float) -> list[str]:
    """The prompt is one NDJSON message on standard input (`-p` takes it on the command line,
    which has a length limit). There is no option that removes tools or keeps no record: the
    session-only settings (always passed, see AGY_AGENT_MODE) pin plan mode, the sandbox is on,
    and the folder is empty."""
    args = [str(exe), "--input-format", "stream-json", "--output-format", "stream-json",
            "--settings", str(settings_file), "--sandbox", "--disable-slash-commands",
            "--print-timeout", f"{max(1, int(timeout))}s"]
    if schema_file is not None:
        args += ["--json-schema", str(schema_file)]
    if model:
        args += ["--model", model]
    return args


def _parse_agy(out: bytes, code) -> AiResult:
    result = None
    for line in out.decode("utf-8", "replace").splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if isinstance(event, dict) and event.get("event") == "result" and isinstance(event.get("result"), dict):
            result = event["result"]
        elif isinstance(event, dict) and "status" in event and "response" in event:
            result = event  # the single json envelope has the same shape
    if result is None:
        raise AiFailure("cli-failed" if code else "shape", f"exit {code}")
    status = safe_code(result.get("status"))
    if status != "SUCCESS":
        # Only fixed words are looked for in the error text; the text itself is not kept.
        # "authentication required" and "invalid model selection" are the documented wordings.
        # The limit, measured 2026-11-25: "Individual quota reached. ... Resets in 167h30m15s."
        error = str(result.get("error") or "").lower()
        detail = f"exit {code} {status}".rstrip()
        if "authentication required" in error or "sign in" in error:
            raise AiFailure("cli-login", detail)
        if "invalid model selection" in error:
            raise AiFailure("model-unavailable", detail)
        if "quota" in error or "rate limit" in error or "resource_exhausted" in error:
            # Only the number of minutes until the reset leaves the program's text.
            wait = re.search(r"resets in\s+(?:(\d{1,4})h)?(?:(\d{1,3})m)?(?:\d{1,3}s)?", error)
            minutes = int(wait.group(1) or 0) * 60 + int(wait.group(2) or 0) if wait else 0
            raise AiFailure("cli-limit", detail + (f" reset {minutes}m" if minutes else ""))
        raise AiFailure("cli-failed", detail)
    structured = result.get("structured_output")
    answer = json.dumps(structured, ensure_ascii=False) if isinstance(structured, dict) else result.get("response")
    if not isinstance(answer, str) or not answer.strip():
        raise AiFailure("shape", "empty")
    usage = result.get("usage") if isinstance(result.get("usage"), dict) else {}
    return AiResult(
        text=answer,
        input_tokens=count(usage.get("input_tokens")),
        output_tokens=count(usage.get("output_tokens")),
        reasoning_tokens=count(usage.get("thinking_tokens")),
    )


def _model_id(value) -> str:
    return value if isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9._:-]{1,100}", value) else ""


def _parse_claude(out: bytes, code, wants_schema: bool) -> AiResult:
    text = out.decode("utf-8", "replace").strip()
    payload = None
    for candidate in (text, *reversed(text.splitlines())):
        try:
            parsed = json.loads(candidate)
        except ValueError:
            continue
        if isinstance(parsed, dict) and parsed.get("type") == "result":
            payload = parsed
            break
    if payload is None:
        raise AiFailure("cli-failed" if code else "shape", f"exit {code}")
    stop = payload.get("stop_reason")
    if payload.get("is_error") is True or payload.get("subtype") != "success":
        status = payload.get("api_error_status")
        status = status if isinstance(status, int) and not isinstance(status, bool) else 0
        detail = f"exit {code}" + (f" http {status}" if status else "")
        if status == 401:
            raise AiFailure("cli-login", detail)
        if status == 429:
            raise AiFailure("cli-limit", detail)
        if status == 404:
            raise AiFailure("model-unavailable", detail)
        raise AiFailure("cli-failed", detail)
    if stop == "refusal":
        raise AiFailure("refused", "refusal")
    if stop == "max_tokens":
        raise AiFailure("truncated", "max_tokens")
    structured = payload.get("structured_output")
    if wants_schema and isinstance(structured, dict):
        answer = json.dumps(structured, ensure_ascii=False)
    else:
        answer = payload.get("result")
    if not isinstance(answer, str) or not answer.strip():
        raise AiFailure("shape", "empty")
    usage = payload.get("usage") if isinstance(payload.get("usage"), dict) else {}
    models = payload.get("modelUsage") if isinstance(payload.get("modelUsage"), dict) else {}
    parts = [count(usage.get(key)) for key in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")]
    return AiResult(
        text=answer,
        served_model=next((_model_id(name) for name in models if _model_id(name)), ""),
        input_tokens=sum(part or 0 for part in parts) if any(part is not None for part in parts) else None,
        output_tokens=count(usage.get("output_tokens")),
    )


# Error codes read from the program's JSON events. model_not_found was measured; the others are
# the company's documented API codes and have not been seen from the program (AI-CLI-01).
_CODEX_LIMIT_CODES = frozenset({"usage_limit_reached", "rate_limit_exceeded", "insufficient_quota", "usage_not_included"})
_CODEX_LOGIN_CODES = frozenset({"token_expired", "invalid_api_key", "unauthorized", "authentication_error"})


def _codex_error(message) -> tuple[str, int]:
    try:
        inner = json.loads(message) if isinstance(message, str) else {}
    except ValueError:
        inner = {}
    if not isinstance(inner, dict):
        return "", 0
    error = inner.get("error") if isinstance(inner.get("error"), dict) else {}
    status = inner.get("status")
    return safe_code(error.get("code")), status if isinstance(status, int) and not isinstance(status, bool) else 0


def _parse_codex(out: bytes, code) -> AiResult:
    answer, usage, failed = None, {}, None
    for line in out.decode("utf-8", "replace").splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if not isinstance(event, dict):
            continue
        kind = event.get("type")
        if kind == "item.completed" and isinstance(event.get("item"), dict):
            item = event["item"]
            if item.get("type") == "agent_message" and isinstance(item.get("text"), str):
                answer = item["text"]
        elif kind == "turn.completed" and isinstance(event.get("usage"), dict):
            usage = event["usage"]
        elif kind == "error":
            failed = failed or _codex_error(event.get("message"))
        elif kind == "turn.failed":
            error = event.get("error") if isinstance(event.get("error"), dict) else {}
            failed = failed or _codex_error(error.get("message"))
    if failed is not None:
        error_code, status = failed
        detail = f"exit {code}" + (f" http {status}" if status else "") + (f" {error_code}" if error_code else "")
        if error_code == "model_not_found" or status == 404:
            raise AiFailure("model-unavailable", detail)
        if error_code in _CODEX_LIMIT_CODES or status == 429:
            raise AiFailure("cli-limit", detail)
        if error_code in _CODEX_LOGIN_CODES or status == 401:
            raise AiFailure("cli-login", detail)
        raise AiFailure("cli-failed", detail)
    if answer is None or not answer.strip():
        raise AiFailure("cli-failed" if code else "shape", f"exit {code}")
    return AiResult(
        text=answer,
        input_tokens=count(usage.get("input_tokens")),
        output_tokens=count(usage.get("output_tokens")),
        reasoning_tokens=count(usage.get("reasoning_output_tokens")),
    )


def generate(provider: str, model: str, request: AiRequest, timeout: float = ANALYSIS_TIMEOUT_SECONDS,
             runner=None, environ=None, signer_reader=None) -> tuple[AiResult, dict]:
    """Run the program exactly once and return (answer, {"cli", "version", "secs"}).

    Raises AiFailure. Nothing here or in a caller repeats the call: it draws on the teacher's
    plan. `model` is the saved choice (see model_flag). The working folder is a new empty
    temporary folder that is removed afterwards; the prompt goes on standard input only."""
    if provider not in _SPECS:
        raise ValueError("unknown AI program")
    spec = _SPECS[provider]
    if len(request.prompt) > TEXT_LIMIT:
        raise AiFailure("attachment-too-large", "text-limit")
    state, exe = find_executable(provider, environ, signer_reader)
    if state != "ok":
        raise AiFailure("cli-missing" if state == "missing" else "cli-unchecked" if state == "unchecked" else "cli-unverified", "")
    info = {"cli": spec["log"], "version": "", "secs": 0.0}
    run = runner or _run
    workdir = Path(tempfile.mkdtemp(prefix="tm-ai-"))
    began = time.monotonic()
    try:
        flag = model_flag(provider, model)
        data = request.prompt.encode("utf-8")
        if provider == "agy_cli":
            schema_file = None
            if request.schema is not None:
                schema_file = workdir / "schema.json"
                schema_file.write_text(json.dumps(request.schema), encoding="utf-8")
            settings_file = workdir / "session-settings.json"
            settings_file.write_text(json.dumps({"agentMode": AGY_AGENT_MODE}), encoding="utf-8")
            args = _agy_args(exe, flag, schema_file, settings_file, timeout)
            data = (json.dumps({"event": "user", "message": {"content": request.prompt}}, ensure_ascii=False) + "\n").encode("utf-8")
        elif provider == "claude_cli":
            args = _claude_args(exe, flag, effort_flag(provider, request.effort), request.schema)
        else:
            schema_file = None
            if request.schema is not None:
                schema_file = workdir / "schema.json"
                schema_file.write_text(json.dumps(openai_strict_schema(request.schema)), encoding="utf-8")
            images = []
            for index, part in enumerate(split_media(provider, request.media)[0], start=1):
                image = workdir / f"image-{index}{IMAGE_TYPES[part.mime_type]}"
                image.write_bytes(part.data)
                images.append(image)
            args = _codex_args(exe, flag, schema_file, images)
        # Everything that starts the program (--version, the call, the status question after a
        # failure) is inside the guard: the daily update never replaces it meanwhile (AI-CLI-02).
        with in_use(provider):
            info["version"] = _known_version(provider, exe, runner)
            try:
                code, out, timed_out = run(
                    args, data=data, cwd=workdir,
                    env=clean_env(environ), timeout=timeout,
                )
            except OSError as error:
                raise AiFailure("cli-failed", type(error).__name__) from error
            info["secs"] = round(time.monotonic() - began, 1)
            if timed_out:
                raise AiFailure("timeout", "cli")
            try:
                if provider == "claude_cli":
                    return _parse_claude(out, code, request.schema is not None), info
                if provider == "agy_cli":
                    return _parse_agy(out, code), info
                return _parse_codex(out, code), info
            except AiFailure as failure:
                # An unexplained failure may be a lost sign-in: ask the program's own status once.
                if failure.reason == "cli-failed" and _signed_in(provider, exe, runner) is False:
                    with _statuses_lock:
                        _statuses[provider] = {"state": "login", "version": info["version"]}
                        _status_times[provider] = time.monotonic()
                    raise AiFailure("cli-login", failure.detail) from failure
                raise
    finally:
        info["secs"] = info["secs"] or round(time.monotonic() - began, 1)
        remove_tree(workdir)


def remove_tree(folder: Path, sleep=time.sleep) -> None:
    """Remove a temporary folder this app made. The program may hold a file for a moment after it
    ended, so it is tried up to three times."""
    for attempt in range(3):
        shutil.rmtree(folder, ignore_errors=True)
        if not os.path.lexists(folder):
            return
        if attempt < 2:
            sleep(0.5)


# ---------- words ----------

def failure_message(reason: str, provider: str, detail: str = "", capture: bool = True,
                    again: str = "같은 메시지에서 단축키를 다시 눌러 주세요.") -> str | None:
    """Plain words for one reason (C11): what happened, then what to do before `again`. The
    program's own text is never passed through; a failure of a shape nobody has seen yet is the
    general cli-failed line with its exit code. `capture` adds that nothing was registered."""
    spec = _SPECS.get(provider)
    if spec is None:
        return None
    name, where = spec["name"], "[연결] → AI 연결"  # CONNECT-AI-TAB-01
    setup = "[설정]의 AI CLI 설치하기"
    exit_code = re.search(r"exit (-?\d+)", detail or "")
    reset = re.search(r"reset (\d{1,6})m\b", detail or "")
    minutes = int(reset.group(1)) if reset else 0
    # Antigravity names its reset time (a weekly quota, measured 2026-11-25); said in plain words.
    wait = ("" if not minutes else f" 약 {round(minutes / 1440)}일 뒤에 다시 쓸 수 있어요." if minutes >= 36 * 60
            else f" 약 {max(1, round(minutes / 60))}시간 뒤에 다시 쓸 수 있어요." if minutes >= 60
            else f" 약 {minutes}분 뒤에 다시 쓸 수 있어요.")
    # reason: (what happened, what the teacher does first; "" = nothing to do but enter by hand)
    texts = {
        # AI-INSTALL-01: the install is in 설정 ([설치하기]); the sign-in button is in 연결.
        "cli-missing": (f"{name}가 이 컴퓨터에 설치되어 있지 않아요.", f"{setup}에서 [설치하기]를 누른"),
        "cli-unverified": (f"{name} 실행 파일이 {spec['signer']}의 서명으로 확인되지 않아 실행하지 않았어요.",
                           f"{setup}에서 [설치하기]를 누른"),
        # The check itself did not finish: nothing is said about the signature, nothing to reinstall.
        "cli-unchecked": (f"{name} 실행 파일의 서명을 확인하지 못했어요(확인 자체가 끝나지 않음). 실행하지 않았어요.", "잠시"),
        "cli-login": (f"{name} 로그인이 필요해요.", f"{where}에서 [로그인하러 가기]를 누른"),
        "cli-updating": (f"{name}를 새 버전으로 바꾸는 중이에요.", "잠시"),
        "cli-limit": ((f"{name} 사용 한도에 닿았어요.{wait}" if provider == "agy_cli"
                       else f"{spec['account']} 구독 사용 한도에 닿았어요."), "한도가 다시 채워진"),
        "cli-failed": (f"{name}가 답을 주지 못했어요" + (f"(종료 코드 {exit_code.group(1)})." if exit_code else "."), "잠시"),
        "timeout": (f"{name}의 응답이 너무 오래 걸려 멈췄어요.", "잠시"),
        # The account that is signed in may not use this model (Codex: model_not_found, measured).
        "model-unavailable": ("이 모델은 지금 로그인한 계정에서 쓸 수 없어요.", f"{where}에서 다른 모델을 고른"),
        "truncated": ("AI의 답이 끝까지 오지 않았어요.", f"{where}에서 다른 모델을 고른"),
        "refused": ("AI가 이 내용을 처리하지 않았어요.", ""),
        "attachment-too-large": (f"쪽지와 첨부 글이 너무 길어 {name}로 보내지 않았어요.", ""),
    }
    if reason not in texts:
        return None
    happened, first = texts[reason]
    return (happened + (" 등록하지 않았습니다." if capture else "")
            + (f" {first} 뒤 {again}" if first else " 일정과 할 일은 직접 등록해 주세요." if capture else ""))


def status_text(provider: str, status: dict | None) -> tuple[str, str]:
    """(colour, words) of the status line: n = grey, y = the teacher must act, g = confirmed now."""
    name = _SPECS[provider]["name"]
    state = (status or {}).get("state")
    version = str((status or {}).get("version") or "")
    if state == "ready":
        return "g", "설치됨 · 로그인됨" + (f" · v{version}" if version else "")
    if state == "login":
        return "y", "로그인이 필요해요"
    if state == "missing":
        return "y", "설치되지 않았어요"
    if state == "unverified":
        return "y", "확인할 수 없는 설치예요"
    if state == "unchecked":
        return "n", "서명을 확인하지 못했어요 (확인 자체가 끝나지 않음). 잠시 뒤 위쪽 [연결 상태 새로고침] 버튼(↻)을 눌러 주세요"
    if state == "updating":
        return "n", f"{name}를 새 버전으로 바꾸는 중이에요. 잠시 뒤 위쪽 [연결 상태 새로고침] 버튼(↻)을 눌러 주세요"
    if state == "unknown":
        return "n", f"{name} 로그인 상태를 확인하지 못했어요"
    return "n", "확인 전"


def view(saved=None) -> dict:
    """What the connection screen needs for the two programs. No process is started here."""
    made = {}
    for provider, spec in _SPECS.items():
        name, account = spec["name"], spec["account"]
        status = cached_status(provider)
        kind, words = status_text(provider, status)
        plan = "요금제" if provider == "agy_cli" else "구독"
        made[provider] = {
            "name": name,
            "label": spec["label"],
            # MODEL-TAIL-GONE-01 (owner 2026-12-01): name and id only; the measured word of a row
            # (its third field) stays in the table above and is no longer shown.
            "models": [{"id": row[0], "label": f"{row[1]} ({row[0]})"} for row in spec["models"]],
            "default_model": spec["default_model"],
            "cli_default": CLI_DEFAULT_MODEL,
            "cli_default_label": f"{name} 기본값 (모델을 지정하지 않음)",
            "efforts": list(spec["efforts"]),
            "default_effort": spec.get("default_effort", ""),
            "status": status,
            "status_kind": kind,
            "status_text": words,
            "intro": (f"선생님 PC에 설치하고 로그인해 둔 {name}를 Teacher Manager가 불러서 써요. "
                      f"API 키가 필요 없고 {plan} 사용량에서 차감돼요."),
            "notice": AGY_TERMS_NOTE if provider == "agy_cli" else "",
            "notice_more": AGY_RECORD_NOTE if provider == "agy_cli" else "",
            # Grey: the installed version is not one the call arguments were measured on.
            "version_note": version_note(provider, (status or {}).get("version")),
            "install": (f"먼저 [확인]을 눌러 주세요. 설치되어 있지 않으면 [설치하기]가 켜지고, 누르면 {spec['company']}의 "
                        f"공식 설치 파일을 받아 설치해요. 그다음 [로그인하러 가기]를 누르고 "
                        # AGY-MEASURE-01: what the program's own window asks (seen 2026-11-25; the app's path is unverified).
                        + ("열린 검은 창에서 로그인 방법을 고르고 Enter를 누른 뒤 브라우저에서 Google 계정으로 로그인해 주세요. "
                           "이어서 약관·데이터 사용 동의 화면이 나오는데, 동의 칸이 미리 체크되어 있으니 읽어 보고 정해 주세요."
                           if provider == "agy_cli" else f"브라우저에서 {account} 계정으로 로그인해 주세요.")),
            # AI-CLI-02: shown while the teacher signs in, and under the automatic update box.
            # AI-CLI-ACCT-01 (owner 2026-12-03): the black window is the company's own and speaks English only
            # (no language option in `claude auth login --help` 2.1.330 or `agy --help` 1.5.22), so this line says
            # in Korean what to do in it. Codex opens no window (browser only).
            "login_wait": ("검은 창은 영어로 나와요. 열린 브라우저에서 Claude 계정으로 로그인하고 승인해 주세요. "
                           "브라우저에 코드가 보이면 복사해서 검은 창에 붙여 넣고 Enter를 눌러 주세요."
                           if provider == "claude_cli" else "열린 브라우저에서 ChatGPT 계정으로 로그인을 마쳐 주세요."
                           if provider == "codex_cli" else ("검은 창은 영어로 나와요. 로그인 방법을 고르고 Enter를 누른 뒤 브라우저에서 Google 계정으로 로그인해 주세요. "
                              "약관·데이터 사용 동의 칸은 미리 체크되어 있으니 읽어 보고 정해 주세요. 로그인한 뒤 검은 창은 닫아도 돼요.")),
            "update_note": ("하루에 한 번, Teacher Manager가 켜져 있을 때 확인해요."
                            + ("" if provider == "codex_cli" else f" {name}는 스스로도 새 버전을 받아요.")),
            "credentials": "Teacher Manager는 비밀번호나 로그인 정보를 읽거나 보관하지 않아요.",
            "usage": (f"{plan} 사용량에서 차감돼요. 정확한 남은 한도는 "
                      f"{'Antigravity' if provider == 'agy_cli' else account} 화면에서 확인해 주세요."),
            "send": (f"쪽지 본문과 읽어낸 첨부 내용이 분석을 위해 {name}를 거쳐 전송돼요. "
                     + ("사진은 함께 전송되고 스캔 PDF의 화면은 전송되지 않아요." if provider == "codex_cli"
                        else "사진과 스캔 PDF의 화면은 전송되지 않아요.")),
            "models_note": ((spec["models_note"] if spec.get("models_note")
                             else f"{spec['models_checked']}에 {account} 로그인으로 실제로 쓸 수 있는 것을 확인한 모델이에요."
                             if spec.get("models_checked") else f"모델 이름은 {MODEL_TABLE_DATE}에 확인한 목록이에요.")
                            + (" 오래된 목록이라 지금은 다를 수 있어요." if table_stale() else "")
                            + " 구독에 따라 쓸 수 없는 모델이 있어요."),
            "models_stale": table_stale(),
        }
    return made
