"""Install a chosen AI program, open its own sign-in and keep it updated (AI-CLI-02, 2026-11-24).

The owner's decision: the teacher picks Claude Code, Codex or Antigravity, presses [설치하기]
and then [로그인하러 가기]; updates happen by themselves. ai_cli.py still only finds the
program, checks its signature and runs one call.

Install (current user only, no administrator rights, no window, one run per press):
- Claude Code: what the company's install script does, done here. The newest version name and
  its manifest (SHA-256) come from downloads.claude.ai, claude.exe is downloaded to a temporary
  folder, its SHA-256 and its Authenticode publisher (Anthropic, PBC) are checked, and that file
  is run with `install latest`, the script's own last step.
- Codex: the company's install.ps1 is downloaded, its Authenticode signature (OpenAI OpCo, LLC)
  is checked, and it is run as a file with CODEX_NON_INTERACTIVE=1.
- Antigravity: its install.ps1 is not signed, so the script is not run. Its steps are done here:
  manifest, download, SHA-512, publisher (Google LLC), copy to %LOCALAPPDATA%\\agy\\bin and
  `agy.exe install`.
This module downloads nothing from a host outside the company's list (the address after
redirects is checked too), and a file whose hash or signature did not match is deleted and never
run. One exception is not this module's own download: the signed Codex script fetches the
package itself, checks its SHA-256, and may fall back to the company's GitHub release address.

Sign-in: the program's own command (`claude auth login`, `codex login`, or `agy` itself, which
asks when it starts). This module passes no input, reads no output and handles no password,
code, token or credential file. It only asks the program's status command every three seconds,
for at most ten minutes, whether the teacher is signed in.

Update: the helper runs `<program> update` once a day when no call is running, only for the
chosen AI and only for a program at the company installer's own place (an npm or WinGet
install is left alone). A failure waits for the next day.

AI-INSTALL-01 (owner 2026-11-27): the install is no longer a button of the connection screen.
When the installed app starts, every one of the three programs that is not on this PC is
installed, one after the other (auto_install_all), and 설정 shows the three with [설치하기].
AI-CLI-02 update (owner 2026-12-03): no [설치하기] and no [업데이트] any more; the screen only shows the
automatic install's state, and a failure another attempt can change is tried again at the next app start.
On the education-office network the same download often fails once and works the next time, so
one install job makes at most AUTO_ATTEMPTS attempts in total and stops at the first success.
Only a failure another attempt can change is tried again (AUTO_RETRY_REASONS); a wrong hash or
signature, a full disk, a folder that cannot be written, a policy block and a cancel end the job
at once. This loop is the only owner of the repeat: the curl-then-Python fallback of one download
stays inside one attempt and nothing above this module repeats a job.

The sign-in and the update do not repeat by themselves, and no failure stops the app or the
setup wizard.
"""
from __future__ import annotations

import atexit
import errno
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import urlsplit

from brity_bridge import ai_cli, paths, process_win, status_log
from brity_bridge.settings import CLI_PROVIDERS

# The only hosts this module downloads from, per program.
HOSTS = {
    "claude_cli": ("downloads.claude.ai",),
    "codex_cli": ("chatgpt.com", "releases.openai.com"),
    "agy_cli": ("antigravity-cli-auto-updater-974169037036.us-central1.run.app", "storage.googleapis.com"),
}
CLAUDE_BASE = "https://downloads.claude.ai/claude-code-releases"
CODEX_SCRIPT_URL = "https://chatgpt.com/codex/install.ps1"
AGY_MANIFEST_BASE = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests"
AGY_BINARY_PREFIX = "https://storage.googleapis.com/antigravity-public/antigravity-cli/"

SMALL_MAX_BYTES = 2 * 1024 * 1024          # version name, manifest, install script
PROGRAM_MAX_BYTES = 1024 * 1024 * 1024     # claude.exe is about 406 MB, agy.exe about 240 MB
SMALL_SECONDS = 40
STALL_SECONDS = 60                         # a download with no progress this long is stopped
DOWNLOAD_CEILING_SECONDS = 2 * 60 * 60     # it may run as long as it keeps progressing
INSTALL_RUN_SECONDS = 20 * 60
AGY_SETUP_SECONDS = 2 * 60
UPDATE_RUN_SECONDS = 10 * 60
LOGIN_POLL_SECONDS = 3.0
LOGIN_WAIT_SECONDS = 10 * 60
UPDATE_EVERY = timedelta(hours=20)
UPDATE_FIRST_WAIT_SECONDS = 5 * 60
UPDATE_STATE_FILE = "cli-update.json"
# AI-INSTALL-01: attempts of one install job in total, the waits between them, and what is tried again.
AUTO_ATTEMPTS = 5
AUTO_WAITS = (3.0, 10.0, 30.0, 60.0)
AUTO_RETRY_REASONS = ("net", "http", "answer", "unknown")
AUTO_EVERY = timedelta(hours=20)           # a failed automatic install is not started again sooner
AUTO_STATE_FILE = "cli-install.json"

RUNNING = ("download", "verify", "install", "waiting", "cancelling", "updating", "logout")
LOGOUT_SECONDS = 60  # AI-CLI-ACCT-01: the program's own sign-out; it only removes the saved sign-in
_VERSION = re.compile(r"\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?")
_HEX = re.compile(r"[0-9a-fA-F]+")
# Looked for in what Windows PowerShell wrote when the Codex script failed; the text is dropped.
_POLICY_WORDS = ("pssecurityexception", "unauthorizedaccess", "constrainedlanguage", "language mode",
                 "running scripts is disabled", "authorizationmanager")


class SetupFailure(Exception):
    """reason: net | http | answer | hash | sign | perm | disk | policy | busy | present | updating |
    cancelled | unknown. `code` is the exit code, or the HTTP status for "http"."""

    def __init__(self, reason: str, code: int = 0):
        super().__init__(reason)
        self.reason = reason
        self.code = int(code or 0)


@dataclass
class Deps:
    """Every outside action, replaceable in a check. None = the real one."""

    fetch: object = None      # (url, target, hosts, max_bytes, total, big, progress, cancel) -> None
    signer: object = None     # (path) -> publisher name of a valid signature, else ""
    run: object = None        # (args, env, cwd, timeout, cancel, keep_output) -> (code, text, timed_out)
    spawn: object = None      # (args, env, cwd, console) -> process
    status: object = None     # (provider) -> {"state", "version"}
    environ: object = None    # where the programs live (USERPROFILE, LOCALAPPDATA, APPDATA)
    signed_in: object = None  # (provider) -> True / False / None
    disk_free: object = None  # (folder) -> bytes
    sleep: object = None
    clock: object = None      # monotonic seconds
    user_path: object = None  # (folder) -> None: the Codex fallback's user PATH step (CODEX-DIRECT-01)


def failure_text(provider: str, reason: str, code: int = 0) -> str:
    """Plain words for one reason (C11). The program's or the script's own text is never shown."""
    spec = ai_cli._SPECS[provider]
    name, company = spec["name"], spec["company"]
    tail = f"(종료 코드 {int(code)})" if code else ""
    return {
        # AI-CLI-02 (owner 2026-12-03): there is no [설치하기] any more; the screen adds when it is tried again.
        "net": (f"{company}의 내려받기 주소에 닿지 못했거나 받는 중에 연결이 끊겼어요. 학교 인터넷이 이 주소를 막을 수 있어요. "
                "받던 파일은 지웠어요."),
        # The address answered: not a connection problem.
        "http": (f"{company}의 내려받기 주소가 요청을 받아 주지 않았어요" + (f"(HTTP {int(code)})" if code else "")
                 + ". 주소가 바뀌었거나 이 PC·학교 인터넷에서 막혔을 수 있어요. 받던 파일은 지웠어요."),
        "answer": (f"{company}의 주소에서 응답은 왔지만 모양·버전·크기가 예상과 달라 설치하지 않았어요. "
                   "받던 파일은 지웠어요."),
        "updating": f"{name}를 새 버전으로 바꾸는 중이에요. 잠시 뒤 다시 눌러 주세요.",
        "hash": f"받은 파일이 {company}가 게시한 값과 달라 지웠어요. 설치하지 않았어요.",
        "sign": f"받은 파일이 {spec['signer']}의 서명으로 확인되지 않아 실행하지 않고 지웠어요.",
        "perm": "설치 폴더에 쓸 수 없었어요. 설치하지 않았어요.",
        "disk": "디스크 공간이 모자라 설치하지 못했어요(약 1GB 필요).",
        "policy": f"이 PC의 정책이 설치 스크립트 실행을 막았어요{tail}. 학교 PC 관리자에게 문의해 주세요.",
        "busy": "다른 설치·업데이트나 로그인이 진행 중이에요. 끝난 뒤 다시 눌러 주세요.",
        "present": f"이미 있는 {name} 파일을 확인할 수 없어 바꾸지 않았어요.",
        "unknown": f"{name} 설치를 마치지 못했어요{tail}.",
        # CLI-UPDATE-01: the [업데이트] button of 설정. The program's own text is never shown.
        "update-not-native": f"이 PC의 {name}는 {company}의 설치 프로그램이 두는 자리에 있지 않아 Teacher Manager가 업데이트하지 않아요. 설치한 방법으로 직접 업데이트해 주세요.",
        "update-in-use": f"지금 {name}로 AI 요청을 처리하고 있어 업데이트하지 않았어요. 끝난 뒤 다시 눌러 주세요.",
        "update-failed": f"{name} 업데이트를 마치지 못했어요{tail}.",
        "update-timeout": f"{name} 업데이트가 10분 안에 끝나지 않아 멈췄어요.",
        "login-start": f"{name} 로그인 화면을 열지 못했어요{tail}.",
        "login-ended": f"{name} 로그인이 끝나지 않았어요{tail}. [로그인하러 가기]를 다시 눌러 주세요.",
        "login-timeout": "10분 안에 로그인이 확인되지 않아 기다리기를 멈췄어요. 로그인을 마쳤다면 위쪽 [연결 상태 새로고침] 버튼(↻)을 눌러 주세요.",
        # AI-CLI-ACCT-01 (owner 2026-12-03): [다른 계정으로 로그인]. The program's own text is never shown.
        "logout-failed": f"{name}에서 로그아웃되지 않아 지금 계정 그대로예요{tail}. 다른 계정으로 로그인하지 않았어요.",
        "logout-unknown": (f"{name} 로그아웃 결과를 확인하지 못해 다른 계정으로 로그인하지 않았어요{tail}. "
                           "위쪽 [연결 상태 새로고침] 버튼(↻)을 눌러 지금 상태를 확인해 주세요."),
        "switch-unsupported": f"{name}는 Teacher Manager가 로그아웃할 수 있는 명령이 없어 계정을 바꿀 수 없어요.",
    }.get(reason, "")


# ---------- small helpers ----------

def _allowed(url: object, hosts, final: bool = False) -> bool:
    """https on the default port of a listed host, no user part. The address this module asks for
    also has no "..", "%", "?" or "#"; the address after redirects (final=True) may carry what
    the company's own server added, so only its host, scheme, user part and port are checked."""
    raw = str(url or "").strip()
    if not raw or any(ch.isspace() or ord(ch) < 32 for ch in raw) or "\\" in raw:
        return False
    if not final and (".." in raw or any(ch in raw for ch in "%?#")):
        return False
    try:
        parsed = urlsplit(raw)
        return (parsed.scheme.lower() == "https" and (parsed.hostname or "").lower() in hosts
                and parsed.username is None and parsed.password is None and "@" not in parsed.netloc
                and parsed.port in (None, 443))
    except ValueError:
        return False


def _curl_path() -> str:
    """Only %SystemRoot%\\System32\\curl.exe by absolute path; never a PATH lookup (as UPD-04)."""
    if os.name != "nt":
        return ""
    root = os.environ.get("SystemRoot") or os.environ.get("windir") or ""
    candidate = os.path.join(root, "System32", "curl.exe") if root and os.path.isabs(root) else ""
    return candidate if candidate and os.path.isfile(candidate) else ""


def _file_failure(error: OSError) -> SetupFailure:
    if isinstance(error, PermissionError) or error.errno in (errno.EACCES, errno.EPERM):
        return SetupFailure("perm")
    if error.errno == errno.ENOSPC:
        return SetupFailure("disk")
    return SetupFailure("unknown")


def _size(path: Path) -> int:
    try:
        return path.stat().st_size
    except OSError:
        return 0


def _curl_download(url, target: Path, hosts, max_bytes, big, progress, cancel) -> bool:
    """True when curl.exe delivered the file from an allowed host; False = try the other way."""
    curl = _curl_path()
    if not curl:
        return False
    marker = "TM_FINAL_URL="
    args = [
        curl, "--silent", "--fail", "--location", "--max-redirs", "5",
        "--proto", "=https", "--proto-redir", "=https", "--connect-timeout", "30",
        "--speed-limit", "1", "--speed-time", str(STALL_SECONDS),
        "--max-time", str(DOWNLOAD_CEILING_SECONDS if big else SMALL_SECONDS),
        "--max-filesize", str(int(max_bytes)),
        "--output", str(target), "--write-out", f"\\n{marker}%{{url_effective}}\\n", url,
    ]
    try:
        proc = process_win.popen_hidden(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    except OSError:
        return False
    _track(proc)  # ended with the app, like the other hidden children
    try:
        while proc.poll() is None:
            if cancel.is_set():
                ai_cli._kill_tree(proc)
                raise SetupFailure("cancelled")
            progress(_size(target))
            time.sleep(0.3)
        out = (proc.stdout.read() or b"").decode("utf-8", "replace")
    finally:
        if proc.poll() is None:
            ai_cli._kill_tree(proc)
        _untrack(proc)
        try:
            proc.stdout.close()
        except OSError:
            pass
    if proc.returncode == 23:  # curl could not write the file
        try:
            free = shutil.disk_usage(target.parent).free
        except OSError:
            free = max_bytes
        raise SetupFailure("disk" if free < 64 * 1024 * 1024 else "perm")
    if proc.returncode != 0:
        return False
    finals = [line[len(marker):].strip() for line in out.splitlines() if line.startswith(marker)]
    if not finals or not _allowed(finals[-1], hosts, final=True) or not target.is_file():
        return False
    progress(_size(target))
    return True


def _python_download(url, target: Path, hosts, max_bytes, big, progress, cancel) -> None:
    import urllib.error

    from brity_bridge import tls

    deadline = time.monotonic() + (DOWNLOAD_CEILING_SECONDS if big else SMALL_SECONDS)
    try:
        response = tls.open_https(url, timeout=STALL_SECONDS if big else 20)
    except urllib.error.HTTPError as error:
        raise SetupFailure("http", error.code) from None  # the address answered and refused
    except (OSError, urllib.error.URLError, ValueError):
        raise SetupFailure("net") from None
    with response:
        if not _allowed(response.geturl(), hosts, final=True):
            raise SetupFailure("answer")  # answered from somewhere else
        try:
            handle = target.open("wb")
        except OSError as error:
            raise _file_failure(error) from None
        with handle:
            total = 0
            while True:
                if cancel.is_set():
                    raise SetupFailure("cancelled")
                if time.monotonic() >= deadline:
                    raise SetupFailure("net")
                try:
                    block = response.read(256 * 1024)
                except (OSError, ValueError):
                    raise SetupFailure("net") from None
                if not block:
                    return
                total += len(block)
                if total > max_bytes:
                    raise SetupFailure("answer")
                try:
                    handle.write(block)
                except OSError as error:
                    raise _file_failure(error) from None
                progress(total)


def _fetch(url, target: Path, hosts, max_bytes, total=0, big=False, progress=None, cancel=None) -> None:
    """One https download from an allowed host: Windows curl.exe first, Python once when curl
    did not deliver (the order of the app's own update, UPD-04). Raises SetupFailure."""
    progress = progress or (lambda received: None)
    cancel = cancel or threading.Event()
    if not _allowed(url, hosts):
        raise SetupFailure("net")
    if _curl_download(url, target, hosts, max_bytes, big, progress, cancel):
        return
    try:
        target.unlink()
    except OSError:
        pass
    _python_download(url, target, hosts, max_bytes, big, progress, cancel)


def _digest(path: Path, algorithm: str, cancel) -> str:
    made = hashlib.new(algorithm)
    with path.open("rb") as handle:
        while True:
            if cancel.is_set():
                raise SetupFailure("cancelled")
            block = handle.read(1024 * 1024)
            if not block:
                return made.hexdigest()
            made.update(block)


def _run(args, env=None, cwd=None, timeout=None, cancel=None, keep_output=False):
    """(exit code, output text or "", timed out). No window, no input; output is kept only to
    look for fixed words and is otherwise discarded."""
    out_path = None
    stdout = subprocess.DEVNULL
    if keep_output:
        handle = tempfile.NamedTemporaryFile(prefix="tm-cli-out-", delete=False)
        out_path, stdout = Path(handle.name), handle
    try:
        proc = process_win.popen_hidden(
            list(args), cwd=None if cwd is None else str(cwd), env=env, stdin=subprocess.DEVNULL,
            stdout=stdout, stderr=subprocess.STDOUT if keep_output else subprocess.DEVNULL,
        )
        _track(proc)
        began = time.monotonic()
        timed_out = False
        try:
            while proc.poll() is None:
                if cancel is not None and cancel.is_set():
                    ai_cli._kill_tree(proc)
                    raise SetupFailure("cancelled")
                if timeout is not None and time.monotonic() - began > timeout:
                    ai_cli._kill_tree(proc)
                    timed_out = True
                    break
                time.sleep(0.3)
            try:
                proc.wait(timeout=15)
            except subprocess.TimeoutExpired:
                pass
        finally:
            _untrack(proc)
        text = ""
        if out_path is not None:
            stdout.close()
            try:
                text = out_path.read_bytes()[-20000:].decode("utf-8", "replace")
            except OSError:
                text = ""
        return proc.returncode if proc.returncode is not None else -1, text, timed_out
    finally:
        if out_path is not None:
            try:
                stdout.close()
                out_path.unlink()
            except OSError:
                pass


def _spawn(args, env=None, cwd=None, console=False):
    """The sign-in process. console=True: its own visible console window, no pipes (nothing is
    read from or written to it). False: no window, no input, output discarded."""
    if console and sys.platform == "win32":
        return subprocess.Popen(list(args), env=env, cwd=None if cwd is None else str(cwd),
                                creationflags=subprocess.CREATE_NEW_CONSOLE)
    return process_win.popen_hidden(list(args), env=env, cwd=None if cwd is None else str(cwd),
                                    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def _machine() -> str:
    arch = os.environ.get("PROCESSOR_ARCHITEW6432") or os.environ.get("PROCESSOR_ARCHITECTURE") or "AMD64"
    return "arm64" if arch.upper() == "ARM64" else "x64"


def _powershell() -> str:
    return str(Path(ai_cli._system_tool("WindowsPowerShell")) / "v1.0" / "powershell.exe")


def _log(logs_dir, kind: str, provider: str, step: str, result: str, version: str = "", began: float | None = None) -> None:
    """One line, names and numbers only: no address, path, account or program output."""
    if logs_dir is None:
        return
    secs = "" if began is None else f" secs={time.monotonic() - began:.0f}"
    try:
        status_log.append_log(Path(logs_dir), step == "skip" or result in ("ok", "start", "already"), "cli-setup", "",
                              f"{kind} cli={ai_cli._SPECS[provider]['log']} step={step} result={result} ver={version or '-'}{secs}")
    except (OSError, ValueError):
        pass


# ---------- child processes this module started (ended when the app closes) ----------

_children: set = set()
_children_lock = threading.Lock()


def _track(proc) -> None:
    with _children_lock:
        _children.add(proc)


def _untrack(proc) -> None:
    with _children_lock:
        _children.discard(proc)


def stop_children() -> None:
    """Ends the hidden processes this module started (a download, an install run, a windowless
    sign-in) and removes this module's temporary folders. A visible sign-in window stays: the
    teacher may be in the middle of it."""
    with _children_lock:
        running = [proc for proc in _children if proc.poll() is None]
        _children.clear()
        folders = list(_work_folders)
        _work_folders.clear()
    for proc in running:
        ai_cli._kill_tree(proc)
    for folder in folders:
        shutil.rmtree(folder, ignore_errors=True)


_work_folders: set = set()
_TEMP_FOLDER = re.compile(r"tm-(?:ai|cli|cli-login)-[a-z0-9_]{8}")  # tempfile.mkdtemp names of this app
_TEMP_FILE = re.compile(r"tm-cli-out-[a-z0-9_]{8}")
STALE_TEMP_SECONDS = 24 * 60 * 60


def _work_folder(prefix: str) -> Path:
    folder = Path(tempfile.mkdtemp(prefix=prefix))
    with _children_lock:
        _work_folders.add(folder)
    return folder


def _drop_work_folder(folder: Path) -> None:
    ai_cli.remove_tree(folder, sleep=lambda seconds: time.sleep(1.0))  # the installer may hold its own file for a moment
    with _children_lock:
        _work_folders.discard(folder)


def _is_link(path: str) -> bool:
    try:
        info = os.lstat(path)
    except OSError:
        return True
    return os.path.islink(path) or bool(getattr(info, "st_file_attributes", 0) & 0x400)  # reparse point


def sweep_stale_temp(now: float | None = None) -> int:
    """Removes what an earlier run of this app left in the user's temporary folder: only names
    this app's own mkdtemp calls make, a day old or more, never a link or junction. Returns how
    many were removed. Called when an install or sign-in starts."""
    now = time.time() if now is None else now
    removed = 0
    try:
        base = tempfile.gettempdir()
        names = os.listdir(base)
    except OSError:
        return 0
    with _children_lock:
        mine = {os.path.normcase(str(folder)) for folder in _work_folders}
    for name in names:
        path = os.path.join(base, name)
        try:
            folder, single = bool(_TEMP_FOLDER.fullmatch(name)), bool(_TEMP_FILE.fullmatch(name))
            if not (folder or single) or _is_link(path) or os.path.normcase(path) in mine:
                continue
            if now - os.lstat(path).st_mtime < STALE_TEMP_SECONDS:
                continue
            if folder and os.path.isdir(path):
                shutil.rmtree(path, ignore_errors=True)
            elif single and os.path.isfile(path):
                os.unlink(path)
            else:
                continue
            removed += not os.path.lexists(path)
        except OSError:
            continue
    return removed


atexit.register(stop_children)


# ---------- install ----------

def _need(value: bool) -> None:
    if not value:
        raise SetupFailure("answer")  # the company's address answered with something else


def _json(path: Path) -> dict:
    try:
        made = json.loads(path.read_bytes().decode("utf-8-sig"))
    except OSError as error:
        raise _file_failure(error) from None
    except ValueError:
        raise SetupFailure("answer") from None
    _need(isinstance(made, dict))
    return made


def _checked_program(provider, path: Path, algorithm, expected, deps, report, cancel) -> None:
    report("verify")
    if _digest(path, algorithm, cancel).lower() != expected.lower():
        raise SetupFailure("hash")
    if (deps.signer or ai_cli.signer_of)(path) != ai_cli._SPECS[provider]["signer"]:
        raise SetupFailure("sign")


def _room(folder: Path, needed: int, deps) -> None:
    try:
        free = (deps.disk_free or (lambda where: shutil.disk_usage(where).free))(folder)
    except OSError:
        return
    if free < needed:
        raise SetupFailure("disk")


def _install_claude(work: Path, deps, report, cancel) -> str:
    fetch = deps.fetch or _fetch
    hosts = HOSTS["claude_cli"]
    report("download")
    latest = work / "latest.txt"
    fetch(f"{CLAUDE_BASE}/latest", latest, hosts, SMALL_MAX_BYTES, cancel=cancel)
    try:
        version = latest.read_bytes()[:100].decode("utf-8", "replace").strip()
    except OSError as error:
        raise _file_failure(error) from None
    _need(bool(_VERSION.fullmatch(version)))  # an error page is not a version name
    manifest = work / "manifest.json"
    fetch(f"{CLAUDE_BASE}/{version}/manifest.json", manifest, hosts, SMALL_MAX_BYTES, cancel=cancel)
    platform = f"win32-{_machine()}"
    entry = (_json(manifest).get("platforms") or {}).get(platform)
    _need(isinstance(entry, dict))
    checksum, size = entry.get("checksum"), entry.get("size")
    _need(isinstance(checksum, str) and len(checksum) == 64 and bool(_HEX.fullmatch(checksum)))
    size = size if isinstance(size, int) and not isinstance(size, bool) and 0 < size <= PROGRAM_MAX_BYTES else 0
    _room(work, 2 * (size or 500 * 1024 * 1024) + 200 * 1024 * 1024, deps)
    program = work / f"claude-{version}-{platform}.exe"  # the name the company's script gives it
    fetch(f"{CLAUDE_BASE}/{version}/{platform}/claude.exe", program, hosts, PROGRAM_MAX_BYTES,
          total=size, big=True, progress=lambda received: report("download", received, size), cancel=cancel)
    if size and _size(program) != size:
        raise SetupFailure("hash")
    _checked_program("claude_cli", program, "sha256", checksum, deps, report, cancel)
    report("install")
    # The company's script ends with exactly this: the downloaded program installs itself.
    code, _text, timed_out = (deps.run or _run)(
        [str(program), "install", "latest"], env=ai_cli.clean_env(), cwd=work,
        timeout=INSTALL_RUN_SECONDS, cancel=cancel)
    if timed_out or code != 0:
        raise SetupFailure("unknown", code)
    return version


def _install_codex(work: Path, deps, report, cancel) -> str:
    report("download")
    script = work / "codex-install.ps1"
    (deps.fetch or _fetch)(CODEX_SCRIPT_URL, script, HOSTS["codex_cli"], SMALL_MAX_BYTES, cancel=cancel)
    report("verify")
    if (deps.signer or ai_cli.signer_of)(script) != ai_cli._SPECS["codex_cli"]["signer"]:
        raise SetupFailure("sign")
    _room(work, 1024 * 1024 * 1024, deps)
    report("install")
    env = ai_cli.clean_env()
    for key in [key for key in env if key.upper() == "PSMODULEPATH"]:
        env.pop(key)
    env["CODEX_NON_INTERACTIVE"] = "1"  # the script's own switch for unattended installs
    try:
        code, text, timed_out = (deps.run or _run)(
            [_powershell(), "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", str(script)],
            env=env, cwd=work, timeout=INSTALL_RUN_SECONDS, cancel=cancel, keep_output=True)
    except OSError:
        code, text, timed_out = -1, "running scripts is disabled", False  # PowerShell itself could not start
    if timed_out or code != 0:
        lowered = str(text or "").lower()
        if any(word in lowered for word in _POLICY_WORDS):
            # CODEX-DIRECT-01 (owner 2026-12-03): only when this PC's policy stopped the signed script, the
            # script's own steps are done here without PowerShell (hash and signature first, nothing run before).
            return _install_codex_direct(work, deps, report, cancel, policy_code=code)
        raise SetupFailure("unknown", code)
    return ""


# ---------- Codex without PowerShell (CODEX-DIRECT-01, owner 2026-12-03) ----------
# The signed install.ps1 (read 2026-12-03, Codex 0.173.0) reads CODEX_RELEASES/channels/latest (tag_name, assets
# with "sha256:" digests), downloads codex-package-<target>.tar.gz and codex-package_SHA256SUMS, checks both
# digests, unpacks with tar into %CODEX_HOME%\packages\standalone\releases\<version>-<target>, points the junction
# ...\standalone\current at it, writes ...\standalone\auto-update-version, makes the junction
# %LOCALAPPDATA%\Programs\OpenAI\Codex\bin -> current\bin and puts that folder on the user PATH. This does the
# same, from releases.openai.com only (no GitHub fallback), and refuses where the script would ask (a bin folder
# that is not its junction) or where something unknown is in the way. npm/bun copies are never touched.
CODEX_RELEASES = "https://releases.openai.com/codex"
CODEX_LOCK_SECONDS = 60
_CODEX_VERSION = re.compile(r"[0-9]+\.[0-9]+\.[0-9]+(?:-alpha(?:\.[0-9]+){0,2}|-beta(?:\.[0-9]+)?)?")
_CODEX_PACKAGE_FILES = ("codex-package.json", r"bin\codex.exe", r"bin\codex-code-mode-host.exe", r"codex-path\rg.exe",
                        r"codex-resources\codex-command-runner.exe", r"codex-resources\codex-windows-sandbox-setup.exe")


def _codex_target() -> str:
    return "aarch64-pc-windows-msvc" if _machine() == "arm64" else "x86_64-pc-windows-msvc"


def _codex_asset(meta: dict, name: str) -> str:
    """The asset's SHA-256 from the release metadata; its address must be the one the script itself builds."""
    version = str(meta.get("_version") or "")
    for asset in meta.get("assets") or ():
        if isinstance(asset, dict) and asset.get("name") == name:
            found = re.fullmatch(r"sha256:([0-9a-fA-F]{64})", str(asset.get("digest") or ""))
            _need(bool(found) and asset.get("browser_download_url") == f"{CODEX_RELEASES}/releases/{version}/{name}")
            return found.group(1).lower()
    raise SetupFailure("answer")


def _is_junction(path: Path) -> bool:
    try:
        return bool(os.lstat(path).st_file_attributes & 0x400)  # reparse point
    except (OSError, AttributeError):
        return False


def _junction_target(path: Path) -> str:
    try:
        return os.path.normcase(os.path.realpath(path))
    except OSError:
        return ""


def _inside(child: str, parent: Path) -> bool:
    parent_text = os.path.normcase(os.path.realpath(parent))
    return bool(child) and (child == parent_text or child.startswith(parent_text.rstrip("\\") + "\\"))


def _make_junction(link: Path, target: Path, owned_prefix: Path) -> None:
    """The script's Ensure-Junction: a new junction, or one of its own retargeted. Anything else is refused."""
    import _winapi

    if os.path.lexists(link):
        if not _is_junction(link) or not _inside(_junction_target(link), owned_prefix):
            raise SetupFailure("present")
        os.rmdir(link)  # removes the junction only, never the folder it points at
    _winapi.CreateJunction(str(target), str(link))


class _CodexLock:
    """install.lock opened with no sharing, as the script does, so the script and this never run together."""

    def __init__(self, path: Path, sleep=None, clock=None):
        self.path, self.handle = path, None
        self.sleep, self.clock = sleep or time.sleep, clock or time.monotonic

    def __enter__(self):
        if sys.platform != "win32":
            return self
        import ctypes
        from ctypes import wintypes

        create = ctypes.windll.kernel32.CreateFileW
        create.restype = wintypes.HANDLE
        create.argtypes = (wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        began = self.clock()
        while True:
            handle = create(str(self.path), 0xC0000000, 0, None, 4, 0x80, None)  # RW, no sharing, OPEN_ALWAYS
            if handle and handle != wintypes.HANDLE(-1).value:
                self.handle = handle
                return self
            if self.clock() - began > CODEX_LOCK_SECONDS:
                raise SetupFailure("busy")
            self.sleep(0.25)

    def __exit__(self, *_):
        if self.handle:
            import ctypes

            ctypes.windll.kernel32.CloseHandle(self.handle)
            self.handle = None


def _user_path_add(entry: str) -> None:
    """The script's PATH step: the folder goes first on the user PATH when it is not on it yet. The value keeps
    its registry type; other programs are told the environment changed."""
    import winreg

    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment", 0, winreg.KEY_READ | winreg.KEY_WRITE) as key:
        try:
            value, kind = winreg.QueryValueEx(key, "Path")
        except FileNotFoundError:
            value, kind = "", winreg.REG_EXPAND_SZ
        value = str(value or "")
        needle = entry.rstrip("\\").lower()
        if any(part.rstrip("\\").lower() == needle for part in value.split(";") if part):
            return
        winreg.SetValueEx(key, "Path", 0, kind if kind in (winreg.REG_SZ, winreg.REG_EXPAND_SZ) else winreg.REG_EXPAND_SZ,
                          entry if not value.strip() else f"{entry};{value}")
    try:
        import ctypes

        result = ctypes.c_size_t()
        ctypes.windll.user32.SendMessageTimeoutW(0xFFFF, 0x001A, 0, "Environment", 0x0002, 5000, ctypes.byref(result))
    except Exception:  # noqa: BLE001 - the PATH is saved; a new window reads it anyway
        pass


def _install_codex_direct(work: Path, deps, report, cancel, policy_code: int = 0) -> str:
    environ = os.environ if deps.environ is None else deps.environ
    fetch = deps.fetch or _fetch
    run = deps.run or _run
    hosts = ("releases.openai.com",)
    profile, local = str(environ.get("USERPROFILE") or ""), str(environ.get("LOCALAPPDATA") or "")
    codex_home = str(environ.get("CODEX_HOME") or "").strip() or (os.path.join(profile, ".codex") if profile else "")
    if not (codex_home and os.path.isabs(codex_home) and local and os.path.isabs(local)):
        raise SetupFailure("policy", policy_code)
    root = Path(codex_home) / "packages" / "standalone"
    releases, current = root / "releases", root / "current"
    visible = Path(local) / "Programs" / "OpenAI" / "Codex" / "bin"
    if os.path.lexists(visible) and not _is_junction(visible):
        raise SetupFailure("present")  # the script asks before moving an older bin folder; this never moves it
    target = _codex_target()
    report("download")
    meta_path = work / "codex-latest.json"
    fetch(f"{CODEX_RELEASES}/channels/latest", meta_path, hosts, 8 * 1024 * 1024, cancel=cancel)
    meta = _json(meta_path)
    tag = str(meta.get("tag_name") or "")
    version = tag[6:] if tag.startswith("rust-v") else tag[1:] if tag.startswith("v") else tag
    _need(bool(_CODEX_VERSION.fullmatch(version)))
    meta["_version"] = version
    package_name, sums_name = f"codex-package-{target}.tar.gz", "codex-package_SHA256SUMS"
    package_digest, sums_digest = _codex_asset(meta, package_name), _codex_asset(meta, sums_name)
    sums = work / sums_name
    fetch(f"{CODEX_RELEASES}/releases/{version}/{sums_name}", sums, hosts, SMALL_MAX_BYTES, cancel=cancel)
    if _digest(sums, "sha256", cancel) != sums_digest:
        raise SetupFailure("hash")
    listed = ""
    for line in sums.read_text(encoding="utf-8", errors="replace").splitlines():
        parts = line.split()
        if len(parts) == 2 and parts[1].lstrip("*") == package_name:
            listed = parts[0].lower()
    if listed != package_digest:
        raise SetupFailure("hash")  # the two published values do not agree
    archive = work / package_name
    fetch(f"{CODEX_RELEASES}/releases/{version}/{package_name}", archive, hosts, PROGRAM_MAX_BYTES, big=True,
          progress=lambda received: report("download", received, 0), cancel=cancel)
    report("verify")
    if _digest(archive, "sha256", cancel) != package_digest:
        raise SetupFailure("hash")
    unpacked = work / "package"
    unpacked.mkdir()
    tar = str(Path(ai_cli._system_tool("tar.exe")))
    code, _text, timed_out = run([tar, "-xzf", str(archive), "-C", str(unpacked)], env=ai_cli.clean_env(), cwd=work,
                                 timeout=INSTALL_RUN_SECONDS, cancel=cancel)
    if timed_out or code != 0 or not all((unpacked / name).is_file() for name in _CODEX_PACKAGE_FILES):
        raise SetupFailure("answer")
    program = unpacked / "bin" / "codex.exe"
    if (deps.signer or ai_cli.signer_of)(program) != ai_cli._SPECS["codex_cli"]["signer"]:
        raise SetupFailure("sign")
    # Only now, with the hash and the signature confirmed, is the program run (the script's version check).
    code, text, timed_out = run([str(program), "--version"], env=ai_cli.clean_env(), cwd=work,
                                timeout=60, cancel=cancel, keep_output=True)
    found = re.search(r"\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?", str(text or ""))
    if timed_out or code != 0 or not found or found.group(0) != version:
        raise SetupFailure("answer")
    report("install")
    name = f"{version}-{target}"
    release = releases / name
    try:
        releases.mkdir(parents=True, exist_ok=True)
        with _CodexLock(root / "install.lock", deps.sleep, deps.clock):
            if os.path.lexists(release):
                # The script reuses a complete release; one that is not complete or not signed is left as it is.
                if (_is_junction(release) or not all((release / item).is_file() for item in _CODEX_PACKAGE_FILES)
                        or (deps.signer or ai_cli.signer_of)(release / "bin" / "codex.exe") != ai_cli._SPECS["codex_cli"]["signer"]):
                    raise SetupFailure("present")
            else:
                staging = releases / f".staging.{name}.{os.getpid()}"
                if os.path.lexists(staging):
                    raise SetupFailure("present")
                shutil.copytree(unpacked, staging)
                os.replace(staging, release)
            _make_junction(current, release, releases)
            marker = root / f"auto-update-version.tmp.{os.getpid()}"
            marker.write_text(name, encoding="ascii")
            os.replace(marker, root / "auto-update-version")
            visible.parent.mkdir(parents=True, exist_ok=True)
            _make_junction(visible, current / "bin", root)
    except OSError as error:
        raise _file_failure(error) from None
    (deps.user_path or _user_path_add)(str(visible))
    return version


def _install_agy(work: Path, deps, report, cancel) -> str:
    environ = os.environ if deps.environ is None else deps.environ
    target = ai_cli.native_path("agy_cli", environ)
    if target is None:
        raise SetupFailure("unknown")
    if target.exists():
        raise SetupFailure("present")  # like the company's script: an existing file is not replaced
    fetch = deps.fetch or _fetch
    hosts = HOSTS["agy_cli"]
    report("download")
    manifest = work / "manifest.json"
    platform = "windows_arm64" if _machine() == "arm64" else "windows_amd64"
    fetch(f"{AGY_MANIFEST_BASE}/{platform}.json", manifest, hosts[:1], SMALL_MAX_BYTES, cancel=cancel)
    made = _json(manifest)
    version, url, sha512 = made.get("version"), made.get("url"), made.get("sha512")
    _need(isinstance(version, str) and bool(_VERSION.fullmatch(version)))
    _need(isinstance(url, str) and url.startswith(AGY_BINARY_PREFIX))
    _need(isinstance(sha512, str) and len(sha512) == 128 and bool(_HEX.fullmatch(sha512)))
    _room(work, 700 * 1024 * 1024, deps)
    program = work / "agy.exe"
    fetch(url, program, hosts[1:], PROGRAM_MAX_BYTES, big=True,
          progress=lambda received: report("download", received, 0), cancel=cancel)
    _checked_program("agy_cli", program, "sha512", sha512, deps, report, cancel)
    report("install")
    part = target.with_name(target.name + ".tm-part")
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(program, part)
        if target.exists():
            raise SetupFailure("present")
        os.replace(part, target)
    except OSError as error:
        raise _file_failure(error) from None
    finally:
        try:
            part.unlink()
        except OSError:
            pass
    # The script's last step (user PATH). Its failure is ignored there too: the program is in place.
    try:
        (deps.run or _run)([str(target), "install"], env=ai_cli.clean_env(), cwd=work,
                           timeout=AGY_SETUP_SECONDS, cancel=cancel)
    except (OSError, SetupFailure):
        if cancel.is_set():
            raise SetupFailure("cancelled") from None
    return version


_INSTALLERS = {"claude_cli": _install_claude, "codex_cli": _install_codex, "agy_cli": _install_agy}


def install(provider: str, report=None, cancel=None, deps: Deps | None = None, logs_dir=None) -> dict:
    """One install of one program. {"ok", "reason", "code", "status"}; `status` is a real check
    made after the install (found, signature, version, signed in). Never raises."""
    deps = deps or Deps()
    cancel = cancel or threading.Event()
    report = report or (lambda phase, received=0, total=0: None)
    began = time.monotonic()
    check = deps.status or (lambda name: ai_cli.check_status(name, environ=deps.environ, signer_reader=deps.signer))
    find = lambda: ai_cli.find_executable(provider, deps.environ, deps.signer)  # noqa: E731
    try:
        found = find()[0]
        if found == "ok":  # already installed: nothing is installed again
            _log(logs_dir, "install", provider, "find", "already")
            return {"ok": True, "reason": "", "code": 0, "status": check(provider)}
        if found == "unchecked":
            # The signature check of the file already there did not finish: nothing is installed
            # over it; the status line says so and [확인] asks again.
            _log(logs_dir, "install", provider, "find", "unchecked")
            return {"ok": True, "reason": "", "code": 0, "status": check(provider)}
        _log(logs_dir, "install", provider, "download", "start")
        try:
            sweep_stale_temp()
        except Exception:  # noqa: BLE001 - tidying never stops an install
            pass
        work = _work_folder("tm-cli-")
        try:
            version = _INSTALLERS[provider](work, deps, report, cancel)
        finally:
            _drop_work_folder(work)
        ai_cli.forget_status(provider)
        if find()[0] != "ok":
            raise SetupFailure("unknown")
        status = check(provider)
        _log(logs_dir, "install", provider, "done", "ok", status.get("version") or version, began)
        return {"ok": True, "reason": "", "code": 0, "status": status}
    except SetupFailure as failure:
        _log(logs_dir, "install", provider, "end", failure.reason, began=began)
        return {"ok": False, "reason": failure.reason, "code": failure.code, "status": None}
    except OSError as error:
        failure = _file_failure(error)
        _log(logs_dir, "install", provider, "end", failure.reason, began=began)
        return {"ok": False, "reason": failure.reason, "code": 0, "status": None}
    except Exception as error:  # noqa: BLE001 - an install never takes the app down
        _log(logs_dir, "install", provider, "end", "unknown-" + type(error).__name__[:30], began=began)
        return {"ok": False, "reason": "unknown", "code": 0, "status": None}


# ---------- jobs: one install or sign-in at a time, started by a button ----------

_jobs: dict[tuple, dict] = {}
_jobs_lock = threading.Lock()


def _idle() -> dict:
    return {"phase": "idle", "received": 0, "total": 0, "reason": "", "code": 0, "message": "",
            "attempt": 0, "attempts": 0, "version": ""}


def _public(job: dict | None) -> dict:
    made = _idle()
    for key in made:
        if job and key in job:
            made[key] = job[key]
    return made


def _job(kind: str, provider: str) -> dict | None:
    with _jobs_lock:
        return _jobs.get((kind, provider))


def _begin(kind: str, provider: str, phase: str) -> dict | None:
    """A new job, or None while any install, sign-in or update is still running (one at a time)."""
    if provider not in CLI_PROVIDERS:
        raise ValueError("unknown AI program")
    with _jobs_lock:
        if any(job["phase"] in RUNNING for job in _jobs.values()):
            return None
        job = {**_idle(), "phase": phase, "cancel": threading.Event(), "proc": None}
        _jobs[(kind, provider)] = job
        return job


def _finish(job: dict, provider: str, phase: str, reason: str = "", code: int = 0) -> None:
    with _jobs_lock:
        job.update(phase=phase, reason=reason, code=int(code or 0),
                   message=failure_text(provider, reason, code) if reason else "")


def snapshot() -> dict:
    """{provider: {"install": {...}, "login": {...}}} for the screen. Nothing is run."""
    return {provider: {"install": _public(_job("install", provider)), "login": _public(_job("login", provider))}
            for provider in CLI_PROVIDERS}


def _install_job(job: dict, provider: str, logs_dir, deps, attempts: int) -> dict:
    """Runs one install job to its end on the calling thread: at most `attempts` attempts in total,
    the first success ends it (AI-INSTALL-01). Returns the last attempt's result."""
    attempts = max(1, min(int(attempts or 1), AUTO_ATTEMPTS))

    def report(phase, received=0, total=0):
        with _jobs_lock:
            if job["phase"] in RUNNING:
                job.update(phase=phase, received=int(received or 0), total=int(total or 0))

    result = {"ok": False, "reason": "unknown", "code": 0, "status": None}
    try:
        for attempt in range(1, attempts + 1):
            with _jobs_lock:
                job.update(attempt=attempt, attempts=attempts, phase="download", received=0, total=0)
            result = install(provider, report, job["cancel"], deps, logs_dir)
            if result["ok"] or result["reason"] not in AUTO_RETRY_REASONS or attempt == attempts:
                break
            _log(logs_dir, "install", provider, f"retry-{attempt}", result["reason"])
            wait = AUTO_WAITS[min(attempt, len(AUTO_WAITS)) - 1]
            if ((deps.sleep if deps and deps.sleep else job["cancel"].wait)(wait)) or job["cancel"].is_set():
                result = {"ok": False, "reason": "cancelled", "code": 0, "status": None}
                break
    except BaseException:  # noqa: BLE001 - the running mark is always cleared
        _finish(job, provider, "failed", "unknown")
        raise
    if result["ok"]:
        _finish(job, provider, "done")
    elif result["reason"] == "cancelled":
        _finish(job, provider, "cancelled")
    else:
        _finish(job, provider, "failed", result["reason"], result["code"])
    return result


def start_install(provider: str, logs_dir=None, deps: Deps | None = None, attempts: int = AUTO_ATTEMPTS) -> dict:
    """[설치하기]: one install job on a background thread (at most `attempts` attempts)."""
    job = _begin("install", provider, "download")
    if job is None:
        return {"started": False, "reason": "busy", "message": failure_text(provider, "busy")}
    threading.Thread(target=_install_job, args=(job, provider, logs_dir, deps, attempts),
                     name=f"cli-install-{provider}", daemon=True).start()
    return {"started": True, "reason": "", "message": ""}


def _auto_state_path(config_dir) -> Path:
    return paths.bridge_state_dir(Path(config_dir)) / AUTO_STATE_FILE


def _auto_state(config_dir) -> dict:
    try:
        made = json.loads(_auto_state_path(config_dir).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return made if isinstance(made, dict) else {}


def auto_install_due(state: dict, provider: str, now: datetime) -> bool:
    """AI-CLI-02 (owner 2026-12-03, no [설치하기] any more): a failure another attempt can change (net, http,
    answer, unknown) is tried again at the next app start; any other failure (hash, signature, disk, folder,
    policy) only after AUTO_EVERY, so a file that will not pass is not downloaded at every start."""
    entry = state.get(provider) if isinstance(state.get(provider), dict) else {}
    if entry.get("result") in AUTO_RETRY_REASONS:
        return True
    try:
        last = datetime.fromisoformat(str(entry.get("at") or ""))
    except ValueError:
        return True
    return now - last >= AUTO_EVERY or last > now


_auto_lock = threading.Lock()
_auto_running = False


def auto_install_all(config_dir, logs_dir=None, deps: Deps | None = None, now=None) -> dict:
    """AI-INSTALL-01: installs each of the three programs that is not on this PC, one after the
    other, on the calling thread. {provider: present | installed | skipped | busy | <failure reason>}.
    A program whose file is at a known place is never touched (no download, no signature run, no
    update). A failed automatic install is written down and not started again for AUTO_EVERY;
    [설치하기] works at any time. Never raises."""
    global _auto_running
    made: dict = {}
    with _auto_lock:
        if _auto_running:
            return made
        _auto_running = True
    try:
        from brity_bridge import atomic_io

        environ = deps.environ if deps else None
        for provider in CLI_PROVIDERS:
            try:
                if ai_cli.installed_form(provider, environ) == "program":
                    made[provider] = "present"
                    continue
                state = _auto_state(config_dir)
                moment = now() if callable(now) else datetime.now()
                if not auto_install_due(state, provider, moment):
                    made[provider] = "skipped"
                    continue
                job = _begin("install", provider, "download")
                if job is None:
                    made[provider] = "busy"  # a sign-in or another install is running: next app start
                    continue
                result = _install_job(job, provider, logs_dir, deps, AUTO_ATTEMPTS)
                made[provider] = "installed" if result["ok"] else result["reason"]
                state = _auto_state(config_dir)
                if result["ok"] and provider in state:
                    state.pop(provider)  # an old failure is no longer this program's state
                    try:
                        atomic_io.atomic_write_text(_auto_state_path(config_dir), json.dumps(state, ensure_ascii=True) + "\n")
                    except OSError:
                        pass
                if not result["ok"] and result["reason"] != "cancelled":
                    state[provider] = {"at": moment.isoformat(timespec="seconds"), "result": result["reason"]}
                    try:
                        atomic_io.atomic_write_text(_auto_state_path(config_dir), json.dumps(state, ensure_ascii=True) + "\n")
                    except OSError:
                        pass
            except Exception as error:  # noqa: BLE001 - one program's failure never stops the others or the app
                made[provider] = "unknown-" + type(error).__name__[:30]
    finally:
        with _auto_lock:
            _auto_running = False
    return made


def auto_install_running() -> bool:
    with _auto_lock:
        return _auto_running


def programs(config_dir=None) -> dict:
    """{provider: {"name", "form", "job", "update", "last"}} for 설정. File existence, this process's memory and
    the saved automatic-install result only: nothing is run. `last` is the saved failure of the last automatic
    install ({"reason", "message", "retry"}: retry = "start" next app start, "day" after AUTO_EVERY), or None."""
    state = _auto_state(config_dir) if config_dir is not None else {}
    made = {}
    for provider in CLI_PROVIDERS:
        entry = state.get(provider) if isinstance(state.get(provider), dict) else {}
        reason = str(entry.get("result") or "")
        last = None
        if reason and reason != "cancelled" and failure_text(provider, reason):
            last = {"reason": reason, "message": failure_text(provider, reason),
                    "retry": "start" if reason in AUTO_RETRY_REASONS else "day"}
        made[provider] = {"name": ai_cli._SPECS[provider]["name"], "account": ai_cli._SPECS[provider]["account"],
                          "form": ai_cli.installed_form(provider),
                          "job": _public(_job("install", provider)),
                          "update": _public(_job("update", provider)),
                          "last": last}
    return made


def install_status(provider: str) -> dict:
    return _public(_job("install", provider))


def cancel_install(provider: str) -> dict:
    job = _job("install", provider)
    if job and job["phase"] in RUNNING:
        job["cancel"].set()
    return install_status(provider)


# ---------- sign-in ----------

def _login_once(provider: str, job: dict, deps: Deps, logs_dir) -> tuple[str, str, int]:
    """(phase, reason, code) when the wait ended."""
    spec = ai_cli._SPECS[provider]
    sleep = deps.sleep or (lambda seconds: job["cancel"].wait(seconds))
    clock = deps.clock or time.monotonic
    state, exe = ai_cli.find_executable(provider, deps.environ, deps.signer)
    if state != "ok":
        return "failed", "login-start", 0
    signed_in = deps.signed_in or (lambda name: ai_cli._signed_in(name, exe))
    console = bool(spec["login_console"])
    try:
        sweep_stale_temp()
    except Exception:  # noqa: BLE001 - tidying never stops a sign-in
        pass
    # The whole wait is "in use": the helper's daily update does not replace the program while
    # the teacher signs in or while its status command runs (AI-CLI-02).
    guard = ai_cli.in_use(provider, wait=ai_cli.STATUS_GUARD_WAIT_SECONDS)
    try:
        guard.__enter__()
    except ai_cli.AiFailure:
        return "failed", "updating", 0
    folder = proc = None
    began = clock()
    try:
        try:
            folder = _work_folder("tm-cli-login-")  # an empty folder: nothing of the teacher's is in reach
            proc = (deps.spawn or _spawn)([str(exe), *spec["login_args"]], ai_cli.clean_env(), folder, console)
        except OSError:
            return "failed", "login-start", 0
        if not console:
            _track(proc)
        with _jobs_lock:
            job["proc"] = proc
        _log(logs_dir, "login", provider, "start", "start")
        while True:
            sleep(LOGIN_POLL_SECONDS)
            if job["cancel"].is_set():
                return "cancelled", "", 0
            ended = proc.poll() is not None
            answer = signed_in(provider)
            if answer is True:
                return "done", "", 0
            if job["cancel"].is_set():
                return "cancelled", "", 0
            if ended:
                # The sign-in program closed and the teacher is not signed in.
                code = proc.returncode or 0
                return "failed", ("login-start" if clock() - began < 10 and code else "login-ended"), code
            if clock() - began >= LOGIN_WAIT_SECONDS:
                return "timeout", "login-timeout", 0
    finally:
        if proc is not None:
            # A windowless sign-in nobody can see is always ended; a visible window only on [취소].
            if proc.poll() is None and (not console or job["cancel"].is_set()):
                ai_cli._kill_tree(proc)
            _untrack(proc)
        if folder is not None:
            _drop_work_folder(folder)
        guard.__exit__(None, None, None)


def start_login(provider: str, logs_dir=None, deps: Deps | None = None) -> dict:
    job = _begin("login", provider, "waiting")
    if job is None:
        return {"started": False, "reason": "busy", "message": failure_text(provider, "busy")}
    deps = deps or Deps()
    began = time.monotonic()

    def work():
        phase, reason, code = "failed", "login-start", 0
        try:
            phase, reason, code = _login_once(provider, job, deps, logs_dir)
            # The screen shows what the program itself says now, whatever ended the wait (LOGIN-20).
            ai_cli.forget_status(provider)
            status = (deps.status or (lambda name: ai_cli.check_status(name, environ=deps.environ, signer_reader=deps.signer)))(provider)
            if status.get("state") == "ready" and phase != "done":
                phase, reason, code = "done", "", 0
        finally:
            _finish(job, provider, phase, reason, code)
            _log(logs_dir, "login", provider, "end", "ok" if phase == "done" else phase, began=began)

    threading.Thread(target=work, name=f"cli-login-{provider}", daemon=True).start()
    return {"started": True, "reason": "", "message": ""}


def start_switch(provider: str, logs_dir=None, deps: Deps | None = None) -> dict:
    """[다른 계정으로 로그인] (AI-CLI-ACCT-01, owner 2026-12-03): the program's own sign-out (`claude auth logout`,
    `codex logout`), then the same sign-in as [로그인하러 가기]. One job under the sign-in's name, so its state,
    its [취소] and the one-job-at-a-time rule are the sign-in's. The sign-in starts only when the program's own
    status command answers "not signed in" after the sign-out; any other answer ends the job without a sign-in
    and the status line is checked again (C7: an unknown sign-out is never taken as done). Antigravity has no
    sign-out command: refused, nothing is run."""
    if provider not in CLI_PROVIDERS:
        raise ValueError("unknown AI program")
    logout_args = ai_cli._SPECS[provider].get("logout_args") or ()
    if not logout_args:
        return {"started": False, "reason": "switch-unsupported", "message": failure_text(provider, "switch-unsupported")}
    job = _begin("login", provider, "logout")
    if job is None:
        return {"started": False, "reason": "busy", "message": failure_text(provider, "busy")}
    deps = deps or Deps()
    began = time.monotonic()

    def work():
        phase, reason, code, signed_out = "failed", "logout-unknown", 0, False
        try:
            state, exe = ai_cli.find_executable(provider, deps.environ, deps.signer)
            if state != "ok":
                phase, reason = "failed", "login-start"
                return
            try:
                guard = ai_cli.in_use(provider, wait=ai_cli.STATUS_GUARD_WAIT_SECONDS)  # not while it is updated
                guard.__enter__()
            except ai_cli.AiFailure:
                phase, reason = "failed", "updating"
                return
            try:
                _log(logs_dir, "logout", provider, "run", "start")
                try:
                    code, _text, timed_out = (deps.run or _run)(
                        [str(exe), *logout_args], env=ai_cli.clean_env(), cwd=tempfile.gettempdir(),
                        timeout=LOGOUT_SECONDS, cancel=job["cancel"])
                except OSError:
                    code, timed_out = -1, False
                ai_cli.forget_status(provider)
                answer = (deps.signed_in or (lambda name: ai_cli._signed_in(name, exe)))(provider)
            finally:
                guard.__exit__(None, None, None)
            _log(logs_dir, "logout", provider, "end",
                 "signed-out" if answer is False else "still-signed-in" if answer is True else "unknown")
            if job["cancel"].is_set():
                phase, reason, code = "cancelled", "", 0
            elif answer is False:
                signed_out = True
                with _jobs_lock:
                    if job["phase"] in RUNNING:
                        job["phase"] = "waiting"
                phase, reason, code = _login_once(provider, job, deps, logs_dir)
            else:
                phase = "failed"
                reason = "logout-failed" if answer is True else "logout-unknown"
                code = 0 if timed_out else (code or 0)
        except SetupFailure as failure:
            phase, reason, code = ("cancelled", "", 0) if failure.reason == "cancelled" else ("failed", "logout-unknown", 0)
        except Exception:  # noqa: BLE001 - never leaves the job running
            phase, reason, code = "failed", "logout-unknown", 0
        finally:
            try:
                # The screen shows what the program itself says now (LOGIN-20). Only after the sign-in part has
                # run may a "signed in" answer turn the job into done; before it, it is the old account.
                ai_cli.forget_status(provider)
                status = (deps.status or (lambda name: ai_cli.check_status(name, environ=deps.environ, signer_reader=deps.signer)))(provider)
                if signed_out and status.get("state") == "ready" and phase != "done":
                    phase, reason, code = "done", "", 0
            except Exception:  # noqa: BLE001
                pass
            _finish(job, provider, phase, reason, code)
            _log(logs_dir, "switch", provider, "end", "ok" if phase == "done" else phase, began=began)

    threading.Thread(target=work, name=f"cli-switch-{provider}", daemon=True).start()
    return {"started": True, "reason": "", "message": ""}


def login_status(provider: str) -> dict:
    return _public(_job("login", provider))


def cancel_login(provider: str) -> dict:
    """Stops the wait and ends only the process this app started."""
    job = _job("login", provider)
    if job and job["phase"] in RUNNING:
        job["cancel"].set()
        # Said at once: the wait may be inside a status command (up to 30 seconds) and the state
        # is checked once more after it. Still one job at a time until that has ended.
        with _jobs_lock:
            if job["phase"] in RUNNING:
                job["phase"] = "cancelling"
        proc = job.get("proc")
        if proc is not None and proc.poll() is None:
            ai_cli._kill_tree(proc)
    return login_status(provider)


# ---------- daily update (run by the helper) ----------

def _state_path(config_dir) -> Path:
    return paths.bridge_state_dir(Path(config_dir)) / UPDATE_STATE_FILE


def read_update_state(config_dir) -> dict:
    try:
        made = json.loads(_state_path(config_dir).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return made if isinstance(made, dict) else {}


def _write_update_state(config_dir, provider: str, entry: dict) -> None:
    from brity_bridge import atomic_io

    state = read_update_state(config_dir)
    state[provider] = entry
    try:
        atomic_io.atomic_write_text(_state_path(config_dir), json.dumps(state, ensure_ascii=True) + "\n")
    except OSError:
        pass


def update_due(state: dict, provider: str, now: datetime) -> bool:
    entry = state.get(provider) if isinstance(state.get(provider), dict) else {}
    try:
        last = datetime.fromisoformat(str(entry.get("at") or ""))
    except ValueError:
        return True
    return now - last >= UPDATE_EVERY or last > now


def update_program(config_dir, provider: str, now: datetime | None = None, deps: Deps | None = None, job: dict | None = None) -> str:
    """One run of one program's own `update` command (the automatic update and the [업데이트] button
    share this). Returns not-native | in-use | ok | failed | timeout. Only "ok", "failed" and
    "timeout" ran the program and are written down with the time."""
    deps = deps or Deps()
    now = now or datetime.now()
    state, exe = ai_cli.find_executable(provider, deps.environ, deps.signer)
    native = ai_cli.native_path(provider, deps.environ)
    logs_dir = paths.logs_dir(Path(config_dir))
    if state != "ok":  # record only (owner 2026-11-27): unverified | unchecked | missing, the signature look's own word
        _log(logs_dir, "update", provider, "skip", "signature-" + state)
        return "not-native"
    if native is None or os.path.normcase(str(exe)) != os.path.normcase(str(native)):
        # Record only: a file at the vendor's place whose signature look did not return ok (another copy
        # passed instead) is told apart from "installed only somewhere else".
        _log(logs_dir, "update", provider, "skip",
             "native-unconfirmed" if native is not None and Path(native).is_file() else "not-native")
        return "not-native"  # npm, WinGet or nothing this app can confirm: left alone
    hold = ai_cli.hold_for_update(provider)
    if hold is None and sys.platform == "win32":
        _log(logs_dir, "update", provider, "skip", "in-use")
        return "in-use"  # a call is running: look again at the next round
    began = time.monotonic()
    result = "failed"
    try:
        _log(logs_dir, "update", provider, "run", "start")
        try:
            code, _text, timed_out = (deps.run or _run)(
                [str(exe), *ai_cli._SPECS[provider]["update_args"]], env=ai_cli.clean_env(),
                cwd=tempfile.gettempdir(), timeout=UPDATE_RUN_SECONDS)
        except (OSError, SetupFailure):
            code, timed_out = -1, False
        result = "timeout" if timed_out else "ok" if code == 0 else "failed"
    finally:
        ai_cli.forget_status(provider)
        version = ""
        try:  # --version runs while the program is still held: no call starts in between
            if ai_cli.find_executable(provider, deps.environ, deps.signer)[0] == "ok" and deps.run is None:
                version = ai_cli._version(exe)
        finally:
            if hold is not None:
                hold.close()
        if job is not None:
            with _jobs_lock:
                job["version"] = version
        _write_update_state(config_dir, provider, {"at": now.isoformat(timespec="seconds"), "result": result, "version": version})
        _log(logs_dir, "update", provider, "end", result, version, began)
    return result


_not_due_logged: dict = {}  # provider -> the day its not-due line was written (this process)


def auto_update_once(config_dir, now: datetime | None = None, deps: Deps | None = None):
    """One look. CLI-UPDATE-01 (owner 2026-11-27 「세개 다 업데이트 해야지」): every one of the three
    programs that is on this PC is looked at, not only the chosen one; a program that is not installed is
    left to the install path. At most one `update` run per program per UPDATE_EVERY, decided by the saved
    time, so a failure waits for the next day (no second retry layer). Returns "off" when the box is off,
    else {provider: not-installed | not-due | in-use | not-native | ok | failed | timeout}."""
    from brity_bridge.settings import load_settings

    deps = deps or Deps()
    now = now or datetime.now()
    logs_dir = paths.logs_dir(Path(config_dir))
    if not load_settings(paths.settings_path(Path(config_dir))).ai_cli_auto_update:
        for provider in CLI_PROVIDERS:
            _log(logs_dir, "update", provider, "skip", "off")
        return "off"
    made = {}
    for provider in CLI_PROVIDERS:
        # A program that is looked at but not run leaves one `step=skip` line with the reason (record only).
        if ai_cli.installed_form(provider, deps.environ) != "program":
            made[provider] = "not-installed"
            _log(logs_dir, "update", provider, "skip", "not-installed")
        elif not update_due(read_update_state(config_dir), provider, now):
            made[provider] = "not-due"
            if _not_due_logged.get(provider) != now.date():  # at most one line per program per day
                _not_due_logged[provider] = now.date()
                _log(logs_dir, "update", provider, "skip", "not-due")
        else:
            with _jobs_lock:
                busy = any(job["phase"] in RUNNING for job in _jobs.values())
            if busy:
                made[provider] = "in-use"
                _log(logs_dir, "update", provider, "skip", "job-running")
            else:
                made[provider] = update_program(config_dir, provider, now, deps)
    return made


def _update_job(job: dict, provider: str, config_dir, deps) -> str:
    try:
        result = update_program(config_dir, provider, None, deps, job)
    except BaseException:  # noqa: BLE001 - the running mark is always cleared
        _finish(job, provider, "failed", "update-failed")
        raise
    if result == "ok":
        _finish(job, provider, "done")
    else:
        _finish(job, provider, "failed", "update-" + result)
    return result


def start_update(config_dir, provider: str, deps: Deps | None = None) -> dict:
    """[업데이트] (CLI-UPDATE-01): one run of one installed program's own update on a background
    thread, the same routine as the automatic update. One job at a time across install, sign-in and update."""
    if ai_cli.installed_form(provider) != "program":
        return {"started": False, "reason": "missing", "message": ""}
    job = _begin("update", provider, "updating")
    if job is None:
        return {"started": False, "reason": "busy", "message": failure_text(provider, "busy")}
    threading.Thread(target=_update_job, args=(job, provider, config_dir, deps),
                     name=f"cli-update-{provider}", daemon=True).start()
    return {"started": True, "reason": "", "message": ""}


def update_loop(config_dir_of, stop=None, first_wait: float = UPDATE_FIRST_WAIT_SECONDS, every: float = 3600.0) -> None:
    """The helper's thread: five minutes after start, then once an hour, one look at the three
    programs. Each program's one run a day is decided by the saved time, so restarting the helper does not run it again."""
    stop = stop or threading.Event()
    wait = first_wait
    while not stop.wait(wait):
        wait = every
        try:
            auto_update_once(config_dir_of())
        except Exception:  # noqa: BLE001 - quietly, next round
            pass
