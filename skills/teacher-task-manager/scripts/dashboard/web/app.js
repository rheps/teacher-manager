"use strict";
/* Teacher Manager 화면. 규칙: 화면은 bridge만 부른다. 업무 판단은 전부 파이썬에 있다. */

/* ---------- 상태 ---------- */
const S = {
  network: null,  // 배경 이름 확인(예열) 상태 — 느린 컴퓨터에서 기다려 달라는 안내에 쓴다
  mode: "loading",           // loading | wizard | home | edit | about | attendance | message
  step: 1,
  draft: { profile: {}, grid: null, bridge: {} },
  info: null,                // get_app_info data
  checks: [],
  google: null,
  computer: null,
  computerLoading: false,
  attachmentFolderStatus: null,
  lists: { calendars: [], tasklists: [] },
  linkLoading: false,
  listReads: {},
  listsLoaded: false,
  listsError: false,
  maps: { calendars: {}, tasklists: {} },
  edit: null,
  busy: {},
  banner: null,              // {kind, text}
  problemIssue: null,        // needs_user | failed only; normal input validation stays beside its field
  externalLinkFallback: null, // 브라우저가 안 열렸을 때만 {url}; Google 로그인 주소는 오지 않는다
  toast: null,
  applyResults: null,
  firstHomeNotice: false,     // 마법사 직후 홈에 한 번 보여주는 사용법 안내 띠
  syncNotice: null,           // ACCT-SYNC-01: {kind: restored|adopted, seenSent, hidden} — 홈에 한 번 보이는 안내
  updateInfo: null,           // get_update_info 결과 (새 버전 있을 때만 채움)
  updateCheck: null,          // 업데이트 확인 결과 (null | "latest" | "available" | "failed")
  updating: false,            // 지금 업데이트 진행 중 (중복 클릭·재실행 방지)
  updateOffer: null,          // update_offer 결과 — 켤 때 한 번 묻는 자리에서 씀
  maxStep: 1,                 // 마법사에서 한 번이라도 도달한 가장 먼 단계
  login: null,
  loginCode: "",             // 코드 입력 칸의 글자 — 다시 그려도 지우지 않는다
  loginUnreachable: false,   // 로그인을 시작할 때 서버가 답하지 않았다 (회색 + 다시 시도)
  progress: null,            // capture_progress 스냅샷 (active일 때만)
  lastLiveStep: null,        // 실패 시 어느 단계에서 멈췄는지 표시용
  doneShown: "",             // 결과 카드를 이미 보여준 run_id
  caps: null,                // capture_board_page 목록 — 메시지 한 건이 한 줄 (null=미로딩)
  capsPage: 1,
  capsRestore: false,        // NOTE-SYNC-01: 다른 컴퓨터에서 처리한 쪽지를 가져오는 중 (board page의 restore.state === "running")
  capPicks: new Set(),       // NOTE-MERGE-01: 통합하려고 고른 쪽지의 source_hash — 쪽을 넘겨도 남는다
  mergeAsk: null,            // 통합 확인 창 {hashes, plan}
  capsTotalPages: 0,
  capsLoading: false,
  capDetail: null,           // 열어 둔 메시지 창 {sourceHash, when, tab, phase, data}
  freshWhen: "",             // "방금" 배지를 달 기록의 when
  fieldIssues: {},           // target -> {key, target, message, tab}
  connectTab: "ai",          // ai | messenger | attendance (CONNECT-AI-TAB-01: the AI tab comes first)
  classYear: null,           // 서버의 학년도 읽기 하나 — 홈 타일, 출결 탭, 출결 창과 Google Chat 보내기 창이 함께 쓴다
  classTaskSaving: false,    // Google Tasks 목록을 연결하는 중
  workspaceGuideOpen: false,   // 1단계 "화면에서 찾기"로 뜨는 구글 워크스페이스 위치 캡처
  chatStatus: null,          // attendance_chat_status 응답 (null=미조회, "loading"=질의 중)
  spaceDraftName: undefined,  // 방 이름칸에 쓴 값 (undefined면 내 정보로 만든 기본값을 쓴다)
  spaceCreate: null,          // null | "ok" | "blocked" | 실패 사유 문자열
  classGroupCreating: false,  // [환영 인사 보내면서 Google Chat 대화 상대로 연결하기]가 진행 중인지 (두 번 누름 방지)
  classChatStart: null,       // [환영 인사 보내면서 Google Chat 대화 상대로 연결하기] 창 {kind: edit|sending|result}
  chatSpacesError: false,     // 방 목록을 못 읽었는지 — "방이 없다"와 갈라 놓는다
  helperRestartPending: false, // 설정은 확인했지만 도우미 시작만 다시 확인할 상태
};

const WIZARD_STEPS = [
  "시작 전 준비", "Google 로그인", "내 정보", "하루 일과", "시간표",
  "담임학급 학생·학부모 명단", "이 컴퓨터 설정", "Google Workspace · AI 연결", "모두 저장",
];
const GOEDU_REQUIRED_MESSAGE = "Google 계정으로 다시 로그인해 주세요.";
function isGoeduGoogleStatus(status) {
  return Boolean(status && status.logged_in && status.account_allowed === true);
}
function isGoogleReady(status) {
  return isGoeduGoogleStatus(status) && status.authorization_state === "ready";
}
function googleAuthorizationMessage(status) {
  if (googleAuthCheckFailed(status)) return GOOGLE_AUTH_CHECK_MESSAGE;
  if (!isGoeduGoogleStatus(status)) return status?.logged_in ? GOEDU_REQUIRED_MESSAGE : FIELD_MESSAGES["google-login"];
  return status.authorization_detail || "Google 권한을 다시 승인해야 해요. 다시 로그인하고 승인해 주세요.";
}
function attendanceUiEnabled() {
  return S.info?.features?.attendance_ui_enabled === true;
}

// Structural diagnostics only. Recording must never interrupt the screen or create another rejection.
function logAttendanceUiDiagnostic(event) {
  try {
    const api = window.pywebview?.api;
    if (typeof api?.log_attendance_ui_event !== "function") return;
    const result = api.log_attendance_ui_event(event);
    if (result && typeof result.catch === "function") result.catch(() => {});
  } catch (_) { /* Diagnostics are best effort and contain no user text. */ }
}
window.addEventListener("error", event => {
  try {
    logAttendanceUiDiagnostic({ event: "page_exception", stage: "error",
      errorType: event.error?.name || "Unknown", script: String(event.filename || "").split(/[\\/]/).pop().split(/[?#]/)[0],
      line: event.lineno, column: event.colno });
  } catch (_) { /* Do not turn diagnostic extraction into a page error. */ }
});
window.addEventListener("unhandledrejection", event => {
  try {
    logAttendanceUiDiagnostic({ event: "page_exception", stage: "unhandledrejection",
      errorType: event.reason instanceof Error ? event.reason.name : "Unknown" });
  } catch (_) { /* Never inspect a rejection's text or stack. */ }
});

/* ---------- bridge ---------- */
class AppIssueError extends Error {
  constructor(issue) {
    super(issue?.message || issue?.title || "작업을 마치지 못했어요.");
    this.issue = issue || null;
  }
}
let accountWireToken = null;
let accountUiEpoch = 0;
let accountProfileNeedsReload = false;
let accountProfileReloadPromise = null;
class StaleAccountResponse extends Error {}
const googleAccountReads = new Map();
function call(name, ...args) {
  if (name === "google_status" || name === "gws_login_status") {
    const epoch = googleLoginEpoch, accountEpoch = accountUiEpoch;
    const key = JSON.stringify([name, epoch, accountEpoch]);
    if (googleAccountReads.has(key)) return googleAccountReads.get(key);
    const result = callBridge(name, ...args).catch(error => {
      if (!(error instanceof StaleAccountResponse) && name === "google_status"
          && epoch === googleLoginEpoch && accountEpoch === accountUiEpoch) {
        adoptGoogleStatus({ ...S.google, logged_in: false, account_allowed: false, user: "",
          login_state: "error", error_code: "GWS_AUTH_STATUS_FAILED", authorization_state: "check_failed",
          authorization_reason: "", authorization_detail: GOOGLE_AUTH_CHECK_MESSAGE });
        render();
      }
      throw error;
    }).finally(() => { if (googleAccountReads.get(key) === result) googleAccountReads.delete(key); });
    googleAccountReads.set(key, result);
    return result;
  }
  if (!ATTENDANCE_READ_METHODS.has(name)) return callBridge(name, ...args);
  const epoch = accountUiEpoch;
  const contextForRead = () => ["attendance_status", "attendance_status_cached"].includes(name)
    ? googleListContext() : chatReadContext();
  const context = contextForRead();
  const captured = JSON.parse(JSON.stringify(args));
  const key = JSON.stringify([epoch, context, name, captured]);
  if (attendanceReads.has(key)) return attendanceReads.get(key);
  // Share identical reads, but let independent panels obtain their own result.
  const result = callBridge(name, ...captured).finally(() => {
    if (attendanceReads.get(key) === result) attendanceReads.delete(key);
  });
  attendanceReads.set(key, result);
  return result;
}
const ATTENDANCE_READ_METHODS = new Set([
  "attendance_status_cached", "attendance_status", "attendance_chat_status",
  "attendance_first_setup_status", "attendance_roster_status", "attendance_chat_spaces",
]);
const CONTINUABLE_READS = new Set([
  ...ATTENDANCE_READ_METHODS, "google_status",
  "list_calendars", "list_tasklists", "google_target_statuses",
]);
function incompleteGoogleObservation(status) {
  return googleAuthCheckFailed(status) && !status.local_settings_error
    && !["logged_out", "account_invalid"].includes(status.login_state)
    && !["login_required", "reauth_required", "account_required"].includes(status.authorization_state);
}
function pendingReadResponse(name, response) {
  if (!CONTINUABLE_READS.has(name)) return false;
  if (response?.ok !== true) return response?.read_pending === true;
  if (name === "google_status") return incompleteGoogleObservation(response.data);
  if (name === "gws_login_status") return response.data?.verification_pending === true
    && incompleteGoogleObservation(response.data.google_status);
  return response.data?.read_pending === true;
}
const attendanceReads = new Map();
const pendingGoogleReads = new Set();
let bootIdentityPending = false;
// LOGIN-32: grey wait after a failed boot Google check, before showing step 2.
const BOOT_GOOGLE_RECHECK_DELAYS_MS = [10000, 30000];
const BOOT_GOOGLE_RECHECK_MESSAGE = "Google 계정 상태를 아직 확인하지 못했어요. 잠시 뒤 자동으로 다시 확인해요. 로그인이 해제된 것으로 판단하지 않았습니다.";
let bootGoogleRecheckWaiting = false;
function googleObservationPending() {
  return [...pendingGoogleReads].some(read => read.epoch === accountUiEpoch && read.loginEpoch === googleLoginEpoch);
}
const ATTENDANCE_TIMED_READS = new Set(["attendance_roster_status", "attendance_chat_spaces"]);
function callBridge(name, ...args) {
  const attempts = name === "google_status" && S.mode === "loading" ? 1 : 3;
  const epoch = accountUiEpoch;
  const loginEpoch = googleLoginEpoch;
  const currentReadContext = () => ["attendance_status", "attendance_status_cached"].includes(name)
    ? googleListContext() : chatReadContext();
  const readContext = ATTENDANCE_READ_METHODS.has(name) ? currentReadContext() : null;
  const api = window.pywebview.api;
  const expectedToken = accountWireToken ? [...accountWireToken] : null;
  const requestArgs = JSON.parse(JSON.stringify(args));
  const stillCurrent = () => {
    if (epoch !== accountUiEpoch || loginEpoch !== googleLoginEpoch) throw new StaleAccountResponse();
    if (readContext !== null && readContext !== currentReadContext()) throw new StaleAccountResponse();
  };
  const send = async () => {
    for (let attempt = 0; attempt < attempts; attempt++) {
      stillCurrent();
      const pending = typeof api.account_call === "function"
        ? api.account_call(name, requestArgs, expectedToken) : api[name](...requestArgs);
      let timer, response;
      try {
        response = await (ATTENDANCE_TIMED_READS.has(name) ? Promise.race([pending,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error("목록 응답을 기다리는 시간이 지났어요.")), 120000);
          }),
        ]) : pending);
      } finally { if (timer) clearTimeout(timer); }
      stillCurrent();
      if (!pendingReadResponse(name, response) || attempt === attempts - 1) return response;
      if (expectedToken && Array.isArray(response.session)
          && JSON.stringify(expectedToken) !== JSON.stringify(response.session)) throw new StaleAccountResponse();
      await new Promise(resolve => setTimeout(resolve, attempt === 0 ? 2000 : 5000));
    }
  };
  const observation = name === "google_status" ? {epoch, loginEpoch} : null;
  if (observation) {
    pendingGoogleReads.add(observation);
    Promise.resolve().then(() => { if (S.info && pendingGoogleReads.has(observation)) paintGoogleObservation(); });
  }
  const result = send().then((res) => {
    if (["google_status", "gws_login_status", "gws_login_start"].includes(name)
        && loginEpoch !== googleLoginEpoch) throw new StaleAccountResponse();
    if (epoch !== accountUiEpoch) throw new StaleAccountResponse("계정이 바뀌어 이전 화면의 작업을 멈췄어요.");
    if (readContext !== null && readContext !== currentReadContext()) throw new StaleAccountResponse();
    if (!res || res.ok !== true) {
      if (res?.issue?.code === "SIGNIN_REQUIRED") checkGoogleOnReturn().catch(reportBackgroundFailure);
      throw new AppIssueError(res?.issue);
    }
    if (Array.isArray(res.session)) {
      const previous = accountWireToken;
      accountWireToken = res.session;
      if (previous && JSON.stringify(previous) !== JSON.stringify(res.session)) {
        accountUiEpoch += 1;
        if (previous[0] !== res.session[0]) {
          accountProfileNeedsReload = true;
          clearAccountScreen();
        }
      }
    }
    return res.data;
  });
  return observation ? result.finally(() => pendingGoogleReads.delete(observation)) : result;
}

function callForAccount(epoch, name, ...args) {
  if (epoch !== accountUiEpoch) throw new StaleAccountResponse();
  return call(name, ...args);
}

function clearAccountScreen() {
  window.TMAttendance?.forget();
  identityPendingWrite = null;
  S.rosterEditor = null; S.timetableTab = "timetable"; rosterEditorRequest += 1;
  clearTimeout(editAutoSaveTimer);
  editAutoSavePending = false;
  settingsAutoSavePending = false;
  editDirtyFields.clear();
  stopCapturePoll();
  clearGoogleDependentState();
  S.draft = { profile: {}, grid: null, bridge: {} };
  S.profileCache = null;
  S.caps = null;
  S.capPicks.clear(); S.mergeAsk = null;   // another account's rows are never merged
  S.capDetail = null; capDetailRequest += 1;
  if (S.mode === "message") S.mode = "home";
  S.progress = null;
  S.doneShown = "";
  S.applyResults = null;
  S.fieldIssues = {};
  S.helperRestartPending = false;
  S.maps = { calendars: {}, tasklists: {} };
  S.classYear = null;
  S.devices = null;
  S.finishFailure = null;
  yearSetupRun = null;
  forgetAccountSettingsScreen();  // ACCT-SYNC-01: the notice and the read status belong to one account
  // The window closes through this handling (SCREENS, `Account changed`).
  leaveAttendanceWindow();
  attendanceSessionEnded = false;
}

function reloadAccountProfile() {
  if (!accountProfileNeedsReload) return Promise.resolve(false);
  if (accountProfileReloadPromise) return accountProfileReloadPromise;
  const epoch = accountUiEpoch;
  accountProfileReloadPromise = (async () => {
    let info = await call("get_app_info");
    if (epoch !== accountUiEpoch) return false;
    // Owner 2026-12-02: the screen is not replaced under an open card window. The window closes
    // first through the same door as ✕ (closeWindow -> flushEditSave), so a waiting save ends
    // before the saved screen is adopted. If it cannot close (a save failed, the roster is busy)
    // it stays with its reason and the reread waits: the next account check or closing the
    // window reads again.
    if (["edit", "about", "message"].includes(S.mode)) {
      let closed = false;
      try { closed = await closeWindow(true); } catch (error) { console.error(error); }
      if (epoch !== accountUiEpoch) return false;
      if (closed !== true || ["edit", "about", "message"].includes(S.mode)) return false;
    }
    // ACCT-SYNC-01: after a sign-in the account's saved settings are being read. The wizard is not
    // drawn meanwhile; a restore answers Home (appInfoAfterSettingsCheck).
    info = await appInfoAfterSettingsCheck(info, () => epoch === accountUiEpoch);
    if (epoch !== accountUiEpoch) return false;
    adoptAppInfo(info);
    // ACCT-01: the reread folder belongs to the account now signed in (its own finished
    // folder or a new empty one), so its saved Calendar/Tasks choices are not the previous account's.
    S.invalidatedGoogleTargetFields = new Set();
    accountProfileNeedsReload = false;
    render();
    return true;
  })().finally(() => { accountProfileReloadPromise = null; });
  return accountProfileReloadPromise;
}
// The one door to the server's data routes: {status, body, unknown} (server_session.py).
// A 401 means this PC's session ended, so the status is read once and the screen follows it.
// The open attendance window answers it with its own band and keeps its last data (G1), so
// there the status waits until the window closes or the teacher presses 다시 로그인.
async function dataCall(route, body) {
  const reply = await call("data_call", route, body);
  if (reply?.status === 401) {
    if (S.mode === "attendance") attendanceSessionEnded = true;
    else checkGoogleOnReturn().catch(reportBackgroundFailure);
  }
  return reply;
}
function newRequestId() { return crypto.randomUUID(); }
async function callWithLocalRecovery(action) {
  // 실제 파일 읽기·저장 재시도는 브리지의 세 번 확인 경계에서 끝난다.
  // 화면이 이미 최종 구조화 안내를 다시 호출하면 시도 횟수와 원인을 왜곡한다.
  return await action();
}

/* ---------- 렌더 유틸 ---------- */
function esc(text) {
  return String(text == null ? "" : text)
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
function icon(name, cls) {
  return `<svg class="ic ${cls || ""}"><use href="#ic-${name}"/></svg>`;
}
function badge(kind, label) {
  const mark = { g: "✓", y: "·", r: "✕", n: "·" }[kind] || "·";
  return `<span class="badge ${kind}">${mark} ${esc(label)}</span>`;
}
function root() { return document.getElementById("app"); }

function setBanner(kind, text, topic = "") { S.banner = text ? { kind, text, topic } : null; render(); }
const SCREEN_PAINT_FAILED = "화면을 새로 표시하지 못했어요. 프로그램을 다시 열어 주세요.";
// Background reads and repaints never fail silently (OBS-09). A bridge failure is already
// shown by call() or its caller; a script error while adopting or painting a reply would
// otherwise leave a pending frame on screen, so it ends in the plain error banner.
function reportBackgroundFailure(error) {
  console.error(error);
  if (!(error instanceof TypeError || error instanceof ReferenceError || error instanceof RangeError)) return;
  try { setBanner("error", SCREEN_PAINT_FAILED); } catch (paintError) { console.error(paintError); paintFallbackNotice(); }
}
// Last resort when render() itself keeps throwing: replace the frozen frame with a
// fixed plain notice so the screen never stays on 확인 중 silently (PEND-02).
function paintFallbackNotice() {
  try {
    const app = root();
    if (!app) return;
    app.innerHTML = `<div class="boot" role="alert"><p>${esc(SCREEN_PAINT_FAILED)}</p>
      <button class="btn" type="button" id="screen-paint-reload">다시 열기</button></div>`;
    app.querySelector("#screen-paint-reload")?.addEventListener("click", () => window.location.reload());
  } catch (fallbackError) { console.error(fallbackError); }
}
function showToast(text) {
  S.toast = text; render();
  setTimeout(() => { S.toast = null; render(); }, 2200);
}
// 문제 안내는 그 요청을 시작한 화면에만 속한다. 다른 화면으로 옮기거나 새 요청을
// 시작하면 이전 안내와 그 안내의 재개 권한도 함께 버린다.
let problemIssueOwner = "";
let problemIssueToken = 0;
let problemIssueResumeAction = "";
function clearProblemIssue(refresh) {
  const hadProblemIssue = Boolean(S.problemIssue);
  problemIssueToken += 1;
  problemIssueOwner = "";
  problemIssueResumeAction = "";
  S.problemIssue = null;
  invalidateIssueResume();
  if (refresh && hadProblemIssue) render();
}
function beginIssueRequest(preserveIssue, actionKey) {
  if (!preserveIssue) clearProblemIssue(true);
  return { screen: screenKey(), token: problemIssueToken, action: String(actionKey || "") };
}
function ownsIssueRequest(request) {
  return !request || (request.screen === screenKey() && request.token === problemIssueToken);
}
function completeIssueRequest(request) {
  if (ownsIssueRequest(request)) clearProblemIssue(true);
}
function clearResolvedReadIssue(operation) {
  if (problemIssueOwner === screenKey() && S.problemIssue?.operation === operation) clearProblemIssue(false);
}
// 문제 화면에 나올 수 있는 버튼은 모두 '단계로 바로 가는' 것뿐이다. 문의·복사 단추는 없다.
const DIRECT_ISSUE_ACTIONS = {
  "google-login": "Google 로그인 설정 열기",
  "reauthorize-google": "권한 다시 승인",
  "chat-permission": "Google Chat 권한 확인",
  "chat-space-list": "학급 단체톡 다시 확인",
  "attachment-download": "첨부파일 상태 다시 확인",
  "inspect-calendar-candidates": "Google Calendar에서 직접 확인",
  "inspect-tasklist-candidates": "Google Tasks에서 직접 확인",
  "open-download-page": "다운로드 페이지 열기",
  "settings": "설정 열기",
};
const GOOGLE_TARGET_ID_FIELDS = [
  "업무캘린더ID", "학사일정캘린더ID", "업무Tasks목록ID", "담임안내Tasks목록ID",
];
const LIVE_CONNECT_TARGETS = new Set([...GOOGLE_TARGET_ID_FIELDS, "gemini_api_key", "openai_api_key", "anthropic_api_key"]);
function clearDraftGoogleTargetIds(fields = GOOGLE_TARGET_ID_FIELDS) {
  if (!S.draft?.profile) return;
  fields.forEach((field) => { S.draft.profile[field] = ""; });
}
function applyInvalidatedGoogleTargets() {
  clearDraftGoogleTargetIds(S.invalidatedGoogleTargetFields || []);
}
function acknowledgeSavedGoogleTargets(values) {
  for (const field of Object.keys(values)) S.invalidatedGoogleTargetFields?.delete(field);
}
function issueValue(issue, key, fallback = "") {
  const value = issue && typeof issue === "object" ? issue[key] : fallback;
  return value == null ? fallback : value;
}
function directIssueActionHtml(issue) {
  const actions = Array.isArray(issue?.actions) ? issue.actions : [];
  const seen = new Set();
  return actions
    .map((row) => ({ key: String(row?.key || ""), label: String(row?.label || "") }))
    .filter((row) => {
      const allowed = Object.prototype.hasOwnProperty.call(DIRECT_ISSUE_ACTIONS, row.key)
        || /^(select|inspect)-(calendar|tasklist):[^\s:]+$/.test(row.key);
      return allowed && !seen.has(row.key) && (seen.add(row.key), true);
    })
    .map((row) => `<button class="btn-tonal" data-action="issue-direct" data-preserve-issue="true" data-issue-action="${esc(row.key)}">${esc(DIRECT_ISSUE_ACTIONS[row.key] || row.label)}</button>`)
    .join("");
}
// The panel is drawn before the background send ends, so the reply can only say
// "queued". The footer then follows the real send result (UPD-01 footer fix).
let problemReportTimer = null;
function followProblemReport(issue) {
  clearTimeout(problemReportTimer);
  const id = String(issue?.diagnostic_id || "");
  if (!id || issue.report_queued !== true) return;
  let tries = 0;
  const tick = async () => {
    if (S.problemIssue !== issue) return;
    let state = "";
    try { state = String((await call("error_report_status", id))?.state || ""); } catch (_) { return; }
    if (S.problemIssue !== issue) return;
    if (state && state !== "unknown") {
      issue.report_state = state;
      // Only the footer text changes; the panel's buttons stay attached (LOCK-02).
      const footer = document.querySelector(".problem-panel .problem-footer");
      const next = document.createElement("div");
      next.innerHTML = problemPanelHtml(issue);
      const text = next.querySelector(".problem-footer")?.textContent || "";
      if (footer && text) footer.textContent = text;
    }
    if (state === "sent" || state === "retry" || ++tries >= 15) return;
    problemReportTimer = setTimeout(tick, 2000);
  };
  problemReportTimer = setTimeout(tick, 1500);
}
function problemPanelHtml(issue) {
  if (!issue || !["needs_user", "failed"].includes(issue.state)) return "";
  const readUncertain = ATTENDANCE_READ_METHODS.has(issue.operation);
  // 교사가 지금 할 수 있는 일만 보여 준다. 진단용 값(코드·횟수·판·식별번호)은
  // 로컬 기록과 개발자 보고에만 남는다 (2026-09-02 사용자 결정).
  const steps = (Array.isArray(issue.steps) ? issue.steps : []).map((s) => String(s || "")).filter(Boolean);
  const reason = issue.state === "needs_user"
    ? issueValue(issue, "message", "")
    : issueValue(issue, "reason", "");
  const stepsHtml = steps.length
    ? `<div class="problem-steps"><b>지금 할 수 있는 일</b><ol>${steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol></div>`
    : "";
  const reportState = issue.reported === true ? "sent"
    : String(issue.report_state || (issue.report_queued === true ? "queued" : ""));
  const reportStatus = {
    sent: "오류 내용을 개발자에게 보냈어요.",
    sending: "오류 내용을 개발자에게 보내고 있어요.",
    retry: "오류 내용을 이 컴퓨터에 저장했어요. 지금은 개발자에게 보내지 못해 다음에 프로그램을 켤 때 다시 보냅니다.",
    queued: "오류 내용을 이 컴퓨터에 저장했어요. 개발자에게 전달됐는지는 아직 확인하지 못했습니다.",
  }[reportState] || "";
  return `<section class="problem-panel${readUncertain ? " read-uncertain" : ""}" role="alert">
    <h2>${esc(readUncertain ? "현재 상태를 확인하지 못했어요." : issueValue(issue, "title", "작업을 마치지 못했어요."))}</h2>
    <p class="problem-reason">${esc(reason || "다시 확인해 주세요.")}</p>
    ${stepsHtml}
    <p class="problem-status">${esc(issueValue(issue, "change_status", "작업 결과를 확인하지 못했어요. 같은 작업을 다시 하기 전에 현재 자료를 확인해 주세요."))}</p>
    <div class="problem-actions action-line">${directIssueActionHtml(issue)}</div>
    ${reportStatus ? `<p class="problem-footer">${esc(reportStatus)}</p>` : ""}
  </section>`;
}
function showProblemIssue(error, request, paint = render) {
  if (!(error instanceof AppIssueError)) return false;
  if (!ownsIssueRequest(request)) return true;
  const issue = error.issue;
  if (!issue || !["needs_user", "failed"].includes(issue.state)) return false;
  S.problemIssue = issue;
  problemIssueOwner = screenKey();
  problemIssueResumeAction = String(request?.action || "");
  problemIssueToken += 1;
  S.banner = null;
  paint();
  followProblemReport(issue);
  return true;
}
function handleCaughtError(error, request) {
  if (error instanceof StaleAccountResponse) return true;
  if (showProblemIssue(error, request)) return true;
  if (!request || ownsIssueRequest(request)) setBanner("error", error?.message || "작업을 마치지 못했어요.");
  return false;
}
/* ---------- SIGNOUT-CARD-01 (owner 2026-12-07): a confirmed logout shows in the middle of Home ----------
   "Confirmed" is two answers that agree: the status read says logged out (the saved state is
   signed out, or the server ended this PC's session) and get_app_info kept Home for a signed-out
   PC. A check that failed, did not answer or is not read yet is never a logout (LOGIN-32, C6, C8),
   so before the first check of a start nothing here is drawn. The card has one button and no way
   to close it (owner 2026-12-07 「나중에 버튼 빼」): no [나중에], no Esc, no backdrop click. It stays
   until a sign-in ends, so it must never be drawn on anything less than a confirmed logout. It is
   drawn on Home only: an open card window first closes through its own door
   (reloadAccountProfile), so no typed input is lost under it. */
let signinFromSignoutCard = false;
function signedOutConfirmed(g = S.google) {
  return Boolean(g && !g.logged_in && g.login_state === "logged_out" && !googleAuthCheckFailed(g) && !g.local_settings_error);
}
function signoutCardVisible() {
  return S.mode === "home" && S.info?.signed_out === true && signedOutConfirmed()
    && !S.login && !bootIdentityPending && !googleLoginVerificationPending;
}
function signoutCardHtml() {
  if (!signoutCardVisible()) return "";
  return `<div class="mg-overlay signout-card"><section class="mg-dialog" role="dialog" aria-modal="true" aria-labelledby="signout-title">
    <h2 id="signout-title">로그아웃되었어요</h2>
    <p class="mg-say">Google로 로그인하면 다시 쓸 수 있어요.</p>
    <div class="mg-btns"><button type="button" class="btn" data-action="signout-login" data-busy-text="진행 중…">Google로 로그인</button></div></section></div>`;
}
// A status answer that changes whether the card belongs on Home repaints Home (card and tiles).
function paintSignoutCard() {
  if (S.mode === "home" && signoutCardVisible() !== Boolean(document.querySelector("#app .signout-card"))) render();
}
function bannerHtml() {
  const localSettings = S.google?.local_settings_error
    ? `<div class="banner error"><span><b>이 컴퓨터의 설정을 확인해 주세요.</b> ${esc(S.google.local_settings_error)}</span>${inSettingsWindow() ? "" : settingsRecheckButtonHtml()}</div>`
    : "";
  // 기록 폴더를 여는 단추는 두지 않는다. 폴더만 열릴 뿐 거기서 뭘 하라는 안내가 없고,
  // 그 폴더에 보이는 파일은 Gemini API key가 든 settings.json이다 (2026-07-30 사용자 결정).
  const banner = S.banner
    ? `<div class="banner ${S.banner.kind}"><span>${esc(S.banner.text)}</span></div>`
    : "";
  const fallback = S.externalLinkFallback
    ? `<div class="external-link-fallback">
        <b>브라우저를 열지 못했어요</b>
        <span>아래 주소를 복사해 브라우저 주소창에 붙여넣어 주세요.</span>
        <div class="linkrow"><span class="url" title="${esc(S.externalLinkFallback.url)}">${esc(S.externalLinkFallback.url)}</span>
          <span class="acts"><button class="btn-quiet" data-action="link-copy" data-url="${esc(S.externalLinkFallback.url)}">링크 복사</button></span>
        </div>
      </div>`
    : "";
  const currentIssue = problemIssueOwner === screenKey() ? S.problemIssue : null;
  return localSettings + (isClassSpaceIssue(currentIssue) ? "" : problemPanelHtml(currentIssue)) + networkWaitNoticeHtml() + banner + fallback;
}
function toastHtml() { return S.toast ? `<div class="toast">${esc(S.toast)}</div>` : ""; }

/* ---------- 입력칸 문제(빨간 표시) 공통 상태 ---------- */
const FIELD_MESSAGES = {
  "선생님이름": "선생님 이름을 입력해 주세요.",
  "학교명": "학교 이름을 입력해 주세요.",
  "학교급": "학교급을 골라 주세요.",
  "담임여부": "담임 여부를 골라 주세요.",
  "담임학년": "담임 학년을 입력해 주세요.",
  "담임반": "담임 반을 입력해 주세요.",
  "업무캘린더ID": "개인 업무 일정을 등록할 Calendar를 골라 주세요.",
  "학사일정캘린더ID": "학사 일정을 등록할 Calendar를 골라 주세요.",
  "업무Tasks목록ID": "개인 업무를 등록할 Tasks 목록을 골라 주세요.",
  "담임안내Tasks목록ID": "조종례 전달사항을 등록할 Tasks 목록을 골라 주세요.",
  "gemini_api_key": "Gemini 연결 API 키가 입력되지 않았어요. 발급받은 값을 붙여넣어 주세요.",
  "openai_api_key": "OpenAI (GPT) API 키가 입력되지 않았어요. 발급받은 값을 붙여넣어 주세요.",
  "anthropic_api_key": "Anthropic (Claude) API 키가 입력되지 않았어요. 발급받은 값을 붙여넣어 주세요.",
  "google-login": "Google 로그인이 필요해요. 설정에서 Google 계정으로 로그인해 주세요.",
};
// 사용자가 직접 고치는 입력칸의 name — 편집 중엔 저장된 점검 대신 현재 입력을 본다.
const EDITABLE_TARGETS = new Set([
  "선생님이름", "학교명", "학교급", "담임여부", "담임학년", "담임반",
  "출근시간", "퇴근시간", "조회시작", "1교시시작", "점심종료시간",
  "월요일마지막교시", "화요일마지막교시", "수요일마지막교시", "목요일마지막교시", "금요일마지막교시",
  "업무캘린더ID", "학사일정캘린더ID", "업무Tasks목록ID", "담임안내Tasks목록ID",
  "업무캘린더이름", "학사일정캘린더이름", "업무Tasks목록이름", "담임안내Tasks목록이름",
  "gemini_api_key", "openai_api_key", "anthropic_api_key", "hotkey", "brity_download_dir",
]);
function issue(key, target, message, tab) {
  return { key, target, message, tab: tab || "" };
}
function setFieldIssues(rows) {
  S.fieldIssues = Object.fromEntries(rows.map((row) => [row.target, row]));
}
function replaceEditableIssues(rows) {
  const kept = Object.values(S.fieldIssues || {}).filter((row) => !EDITABLE_TARGETS.has(row.target));
  setFieldIssues(kept.concat(rows));
}
function firstIssueMessage(rows) {
  return rows.length ? rows[0].message : "";
}
function fieldError(name) {
  if (editingCard() === "connect" && LIVE_CONNECT_TARGETS.has(name)) {
    return connectIssues().find((row) => row.target === name && !row.pending && !row.unread)?.message || "";
  }
  const row = (S.fieldIssues || {})[name];
  return row && !row.pending ? row.message : "";
}
function fieldNoteHtml(name) {
  const error = fieldError(name);
  if (error) return `<span class="field-error">${esc(error)}</span>`;
  const pending = editingCard() === "connect" && LIVE_CONNECT_TARGETS.has(name)
    ? connectIssues().find((row) => row.target === name && (row.pending || row.unread)) : null;
  return pending ? `<span class="hint">${esc(pending.message)}</span>` : "";
}

/* ---------- 입력 ---------- */
function field(name, label, value, opts) {
  const o = opts || {};
  const error = o.error || fieldError(name);
  const hint = !error && o.hint ? `<span class="hint">${esc(o.hint)}</span>` : "";
  const type = o.type || "text";
  const invalid = error ? ' aria-invalid="true"' : "";
  const placeholder = o.placeholder ? ` placeholder="${esc(o.placeholder)}"` : "";
  const input = `<input name="${esc(name)}" type="${esc(type)}" value="${esc(value == null ? "" : value)}"${placeholder}${invalid}>`;
  const note = error ? `<span class="field-error">${esc(error)}</span>` : hint;
  return `<div class="field${error ? " has-error" : ""}"><label>${esc(label)}</label>${input}${note}</div>`;
}
function readFields(names) {
  const out = {};
  for (const name of names) {
    const el = document.querySelector(`[name="${name}"]`);
    if (el) out[name] = el.value.trim();
  }
  return out;
}

/* ---------- 표 레이아웃: 왼쪽 설명 th · 오른쪽 입력 td ---------- */
function fieldInner(name, value, opts) {
  const o = opts || {};
  const error = o.error || fieldError(name);
  const hint = !error && o.hint ? `<span class="hint">${esc(o.hint)}</span>` : "";
  const type = o.type || "text";
  const invalid = error ? ' aria-invalid="true"' : "";
  const placeholder = o.placeholder ? ` placeholder="${esc(o.placeholder)}"` : "";
  const disabled = o.disabled ? " disabled" : "";
  const maxlength = o.maxlength ? ` maxlength="${Number(o.maxlength) || 200}"` : "";
  const input = `<input name="${esc(name)}" type="${esc(type)}" value="${esc(value == null ? "" : value)}"${placeholder}${invalid}${disabled}${maxlength}>`;
  const note = error ? `<span class="field-error">${esc(error)}</span>` : hint;
  // 가려진 칸에는 눈 단추를 붙인다 — 붙여넣은 값이 맞는지 눈으로 확인할 방법이 있어야 한다.
  const box = type === "password"
    ? `<div class="field-with-eye">${input}<button type="button" class="field-eye" data-action="field-eye" data-field="${esc(name)}" aria-label="입력한 값 보기" title="보기">${icon("eye", "small")}</button></div>`
    : input;
  return `<div class="field${error ? " has-error" : ""}">${box}${note}</div>`;
}
function fieldRow(name, label, value, opts) {
  return `<tr><th scope="row">${esc(label)}</th><td>${fieldInner(name, value, opts)}</td></tr>`;
}
function rawRow(label, innerHtml) {
  return `<tr><th scope="row">${esc(label)}</th><td>${innerHtml}</td></tr>`;
}
function formTable(rowsHtml) {
  return `<table class="form-table">${rowsHtml}</table>`;
}

/* ---------- 행동 위임 ---------- */
const actions = {};
function bindActions(map) { Object.assign(actions, map); }
async function busyWrap(el, fn) {
  // busy 문구가 있는 버튼만 문구를 바꾼다 — 아이콘(svg) 든 버튼의 내용을 지우지 않기 위해.
  const hasBusyText = Boolean(el.dataset.busyText);
  const original = hasBusyText ? el.textContent : "";
  el.disabled = true;
  if (hasBusyText) el.textContent = el.dataset.busyText;
  const preserveIssue = el.dataset.preserveIssue === "true"
    || (el.dataset.action === "back-home" && Boolean(settingsAutoSavePromise || editAutoSavePromise));
  let request = beginIssueRequest(true, el.dataset.action);
  try {
    if (S.mode === "edit" && S.edit === "settings" && settingsAutoSavePromise
        && ["attachment-folder-choose", "hk-record"].includes(el.dataset.action)) {
      const owner = screenKey(), epoch = accountUiEpoch;
      if (!(await settingsAutoSavePromise) || owner !== screenKey() || epoch !== accountUiEpoch) return false;
    }
    request = beginIssueRequest(preserveIssue, el.dataset.action);
    const result = await fn(el, request);
    if (!preserveIssue && result !== false) completeIssueRequest(request);
  }
  catch (error) {
    handleCaughtError(error, request);
  }
  finally { el.disabled = false; if (hasBusyText) el.textContent = original; }
}
document.addEventListener("click", (event) => {
  const el = event.target.closest("[data-action]");
  if (!el) return;
  const fn = actions[el.dataset.action];
  if (fn) busyWrap(el, fn);
});

/* ---------- 링크 3종 세트: 자동 열기 + 주소 노출 + 복사 ---------- */
function copyText(text) {
  const legacy = () => {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    area.remove();
    return ok;
  };
  const done = () => showToast("링크를 복사했어요");
  const fail = () => setBanner("warn", "복사가 안 됐어요 — 주소를 드래그해서 복사해 주세요");
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => (legacy() ? done() : fail()));
  } else if (legacy()) { done(); } else { fail(); }
}
function linkRow(url) {
  return `<div class="linkrow"><span class="url" title="${esc(url)}">${esc(url)}</span>` +
    `<span class="acts">` +
    `<button class="btn-tonal" data-action="link-open" data-url="${esc(url)}">${icon("external-link", "small blue")} 열기</button>` +
    `<button class="btn-quiet" data-action="link-copy" data-url="${esc(url)}">링크 복사</button>` +
    `</span></div>`;
}
bindActions({
  "issue-direct": async (el, request) => {
    const key = String(el.dataset.issueAction || "");
    if (key === "open-download-page") { await call("open_url", LATEST_RELEASE_URL); return; }
    if (key === "settings") { await actions["goto-settings"](); return; }
    if (key === "reauthorize-google") { await actions["reauthorize-google"](); return; }
    if (await inspectGoogleTargetCandidate(S.problemIssue, key, request)) return;
    if (await openGoogleCandidateInspector(key)) return;
    const selection = await applyGoogleTargetSelection(S.problemIssue, key, request);
    if (selection) {
      if (selection === "selected") await resumeGoogleTargetSelection();
      return;
    }
    await dispatchIssueResume(S.problemIssue, key);
  },
  "link-open": async (el) => {
    const url = String(el.dataset.url || "");
    try {
      await call("open_url", url);
      if (S.externalLinkFallback) {
        S.externalLinkFallback = null;
        render();
      }
    } catch (_error) {
      S.externalLinkFallback = { url };
      render();
    }
  },
  "link-copy": (el) => { copyText(el.dataset.url); },
  "show-workspace-guide": () => { S.workspaceGuideOpen = true; render(); },
  "close-workspace-guide": () => { S.workspaceGuideOpen = false; render(); },
});

/* ---------- 마법사 골격 ---------- */
const validators = {};   // step -> () => "" | "막는 이유"
const stepBodies = {};   // step -> () => html   (T8~T10이 채움)

function railHtml() {
  const reached = S.maxStep || S.step;
  const rows = WIZARD_STEPS.map((title, index) => {
    const n = index + 1;
    const cls = n < S.step ? "done" : n === S.step ? "active" : "";
    const mark = n < S.step ? "✓" : String(n);
    // 한 번이라도 지나간 단계는 앞뒤 어디로든 바로 이동할 수 있다.
    const skipped = n === 6 && !isHomeroomTeacher();
    // WIZARD-STEP-LOCK-01 (owner 2026-12-03): a step never reached does not open from the list; a click says so.
    const attr = skipped ? " disabled" : n !== S.step && n <= reached ? ` data-action="go-step" data-step="${n}"`
      : n > reached ? ` data-action="step-locked"` : "";
    const current = n === S.step ? ' aria-current="step"' : "";
    return `<button class="step ${cls}"${attr}${current} data-n="${n}"><span class="n">${mark}</span><span class="step-label">${esc(title)}</span></button>`;
  }).join("");
  return `<nav class="rail" aria-label="처음 설정 단계">${rows}</nav>`;
}
/* WIZARD-STEPS-ROW-01 (owner 2026-12-02): the step list is a row above the page at every width, with an
   arrow between steps. When one line does not hold the nine steps it becomes a snake: the fewest lines
   that fit, the longest line as short as possible; odd lines run right to left, and an arrow turns down
   from the end of a line to the start of the next. Drawn right after every wizard paint, in the same frame. */
const RAIL_ARROW_W = 34, RAIL_TURN_W = 30;
function railArrowSvg(left) {
  return left ? `<svg viewBox="0 0 22 12" aria-hidden="true"><path d="M21 6H2M7 1 2 6l5 5"/></svg>`
    : `<svg viewBox="0 0 22 12" aria-hidden="true"><path d="M1 6h19M15 1l5 5-5 5"/></svg>`;
}
function layoutRail() {
  const rail = document.querySelector(".shell > .rail");
  if (!rail || rail.dataset.rows) return;
  const steps = [...rail.querySelectorAll(":scope > .step")];
  if (!steps.length) return;
  const style = getComputedStyle(rail);
  const room = rail.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const widths = steps.map(el => el.getBoundingClientRect().width);
  const count = widths.length;
  const rowWidth = (a, b) => widths.slice(a, b).reduce((sum, w) => sum + w, 0) + (b - a - 1) * RAIL_ARROW_W;
  const passed = (i) => i + 1 < S.step;   // the arrow from step i+1 to step i+2 is behind the teacher
  let rows = null;
  if (rowWidth(0, count) <= room) rows = [[0, count]];
  for (let lines = 2; lines <= count && !rows; lines++) {
    // A turn arrow needs its width on the right, and from the third line on also on the left.
    const fit = room - RAIL_TURN_W * (lines > 2 ? 2 : 1);
    const memo = new Map();
    const split = (start, left) => {
      const key = start + ":" + left;
      if (memo.has(key)) return memo.get(key);
      let best = null;
      if (left === 1) { const w = rowWidth(start, count); best = w <= fit ? { max: w, cuts: [count] } : null; }
      else for (let end = start + 1; end <= count - left + 1; end++) {
        const w = rowWidth(start, end);
        if (w > fit) break;
        const rest = split(end, left - 1);
        if (rest) { const max = Math.max(w, rest.max); if (!best || max < best.max) best = { max, cuts: [end, ...rest.cuts] }; }
      }
      memo.set(key, best);
      return best;
    };
    const found = split(0, lines);
    if (found) { rows = []; let start = 0; for (const cut of found.cuts) { rows.push([start, cut]); start = cut; } }
  }
  if (!rows) return;   // narrower than one step: the plain wrapped list stays
  const html = rows.map(([a, b], r) => {
    const reverse = r % 2 === 1;
    const items = [];
    for (let i = a; i < b; i++) {
      items.push(steps[i].outerHTML);
      if (i < b - 1) items.push(`<span class="rail-arrow${passed(i) ? " passed" : ""}">${railArrowSvg(reverse)}</span>`);
    }
    return `<div class="rail-row${reverse ? " rev" : ""}">${items.join("")}</div>`;
  }).join("");
  rail.dataset.rows = String(rows.length);
  if (rows.length > 1) rail.dataset.turnRight = "1";
  if (rows.length > 2) rail.dataset.turnLeft = "1";
  rail.innerHTML = `<div class="rail-rows">${html}</div><svg class="rail-turns" aria-hidden="true"></svg>`;
  if (rows.length < 2) return;
  const box = rail.getBoundingClientRect(), R = 9, paths = [];
  for (let r = 0; r < rows.length - 1; r++) {
    const last = rows[r][1], first = rows[r + 1][0] + 1;
    const from = rail.querySelector(`.step[data-n="${last}"]`).getBoundingClientRect();
    const to = rail.querySelector(`.step[data-n="${first}"]`).getBoundingClientRect();
    const y1 = from.top + from.height / 2 - box.top, y2 = to.top + to.height / 2 - box.top;
    const cls = passed(last - 1) ? ' class="passed"' : "";
    if (r % 2 === 0) {
      // From the right end of this line round to the next line, which starts at the right.
      const xs = from.right - box.left + 6, xe = to.right - box.left + 4, xr = Math.max(xs, xe) + 16;
      paths.push(`<path${cls} d="M${xs},${y1} H${xr - R} Q${xr},${y1} ${xr},${y1 + R} V${y2 - R} Q${xr},${y2} ${xr - R},${y2} H${xe}"/>`
        + `<path${cls} d="M${xe + 5},${y2 - 5} L${xe},${y2} L${xe + 5},${y2 + 5}"/>`);
    } else {
      const xs = from.left - box.left - 6, xe = to.left - box.left - 4, xl = Math.min(xs, xe) - 16;
      paths.push(`<path${cls} d="M${xs},${y1} H${xl + R} Q${xl},${y1} ${xl},${y1 + R} V${y2 - R} Q${xl},${y2} ${xl + R},${y2} H${xe}"/>`
        + `<path${cls} d="M${xe - 5},${y2 - 5} L${xe},${y2} L${xe - 5},${y2 + 5}"/>`);
    }
  }
  const svg = rail.querySelector(".rail-turns");
  svg.setAttribute("width", box.width); svg.setAttribute("height", box.height);
  svg.innerHTML = paths.join("");
}
// The widths change with the window and when the bundled font arrives: draw the list again and lay it out.
function relayoutRail() {
  const rail = document.querySelector(".shell > .rail");
  if (!rail || S.mode !== "wizard") return;
  rail.outerHTML = railHtml();
  layoutRail();
}
window.addEventListener("resize", relayoutRail);
document.fonts?.ready?.then(relayoutRail).catch(() => {});

/* ---------- 로그인 상시 감시 — 끊어지면 끊어졌다고 말한다 ---------- */
const LOGIN_WATCH_INTERVAL_MS = 30 * 60 * 1000;  // 로그인 해제를 알리는 주기. 토큰 유지와 무관하며 설정 열기·창 복귀·작업 시작 때 따로 확인한다
let loginWatchTimer = null;
let loginWatchChecking = false;
let googleLoginEpoch = 0;
let googleContextVersion = 0;
let linkListsReadVersion = 0;
let targetStatusReadVersion = 0;
let googleRecoveryNeeded = false;
let googleRecoveryTimer = null;
function scheduleGoogleRecovery(delay = 0) {
  if (!googleRecoveryNeeded) return;
  if (googleRecoveryTimer) clearTimeout(googleRecoveryTimer);
  googleRecoveryTimer = setTimeout(async () => {
    googleRecoveryTimer = null;
    if (!googleRecoveryNeeded || !isGoogleReady(S.google)) return;
    if (connectionRefreshActive() || connectionRefreshBlocked()) {
      scheduleGoogleRecovery(60000);
      return;
    }
    await refreshConnectionStatus({ googleStatus: S.google });
  }, delay);
}
function verifiedGoogleAccount(status) {
  return status?.logged_in && !googleAuthCheckFailed(status)
    ? String(status.user || "").trim().toLowerCase() : "";
}
function googleReadContext() {
  return JSON.stringify([screenKey(), googleContextVersion, googleLoginEpoch, verifiedGoogleAccount(S.google)]);
}
function adoptGoogleStatus(status) {
  const previousAuthorizationMessage = S.google?.authorization_detail;
  // An unknown check cannot replace the last confirmed account identity.
  const previousAccount = S.lastVerifiedGoogleAccount || verifiedGoogleAccount(S.google);
  const nextAccount = verifiedGoogleAccount(status);
  const accountChanged = Boolean(previousAccount && nextAccount && previousAccount !== nextAccount);
  const changed = S.google && googleStatusKey(S.google) !== googleStatusKey(status);
  const checkUnavailable = googleAuthCheckFailed(status);
  const sameAccountRechecked = googleAuthCheckFailed(S.google) && nextAccount === previousAccount;
  S.lastVerifiedGoogleAccount = nextAccount || previousAccount;
  if (accountChanged && status?.local_settings_error) {
    // Failed local activation may leave the old wire token; discard its screen anyway.
    accountUiEpoch += 1;
    clearAccountScreen();
    accountProfileNeedsReload = true;
  }
  if (accountChanged || (changed && !checkUnavailable && !sameAccountRechecked)) {
    clearGoogleDependentState({ preserveResume: true, accountChanged });
  } else if (checkUnavailable) {
    // A failed check erases nothing. Its account stays, and the next good check reads again.
    googleRecoveryNeeded = Boolean(previousAccount || status?.server_unreachable);
    if (S.classYear) S.classYear = { ...S.classYear, stale: true, taskState: "check_failed" };
  }
  // The saved place, the typed sentence and the locked requests belong to one account. An ended
  // session keeps them for that account, because a locked request still decides a press (C7).
  if (nextAccount && attendanceMemoAccount && nextAccount !== attendanceMemoAccount) {
    window.TMAttendance?.forget();
    attendanceMemoAccount = "";
    attendanceReturnPending = false;
  }
  S.google = status;
  // The server ended this PC's session, so it is signed out here, and a restart would open step 2
  // with 다시 로그인. The account token keeps the email, so nothing else rereads the screen. The
  // open attendance window keeps its band and its last data until it closes (G1).
  if (status?.session_ended) {
    if (S.mode === "attendance") attendanceSessionEnded = true;
    else if (S.mode !== "loading" && !(S.mode === "wizard" && S.step <= 2)) accountProfileNeedsReload = true;
  }
  // LOGIN-32: get_app_info showed the step-2 login screen only because identity was not
  // verified yet (e.g. the boot check failed before the network was up). The first later
  // verified check rereads the saved screen; a sign-in in progress does its own reread.
  if (!previousAccount && nextAccount && !bootIdentityPending && S.mode === "wizard"
      && S.step <= 2 && S.maxStep <= 2 && !S.login && !loginPollRunning
      && !googleLoginVerificationPending && !accountProfileReloadPromise) {
    accountProfileNeedsReload = true;
  }
  // MAIN §7.14, owner 2026-12-02: Home with no year stays Home. It says so in one amber line with
  // [학년도 다시 설정하기] (homeYearMissing); the wizard opens only when the teacher presses it.
  if (isGoogleReady(status)) {
    S.loginUnreachable = false;
    delete S.fieldIssues["google-login"];
    const oldLoginWarnings = [FIELD_MESSAGES["google-login"], GOEDU_REQUIRED_MESSAGE, GOOGLE_AUTH_CHECK_MESSAGE, GOOGLE_AUTH_CHECK_MESSAGE_SETTINGS, previousAuthorizationMessage];
    if (S.banner && (S.banner.topic === "google-login" || oldLoginWarnings.includes(S.banner.text))) S.banner = null;
    if (["google_status", "gws_login_start", "gws_login_status"].includes(S.problemIssue?.operation)) clearProblemIssue();
    scheduleGoogleRecovery();
  }
  if (accountProfileNeedsReload) reloadAccountProfile().catch(reportBackgroundFailure);
  else paintSignoutCard();
}
function googleStatusKey(status) {
  if (!status) return "";
  return [status.login_state || "", status.logged_in ? "1" : "0", status.user || "", status.account_allowed === true ? "1" : "0", status.authorization_state || "", status.authorization_reason || ""].join("|");
}
function clearGoogleDependentState(options) {
  const preserveResume = options?.preserveResume === true;
  googleRecoveryNeeded = false;
  if (googleRecoveryTimer) clearTimeout(googleRecoveryTimer);
  googleRecoveryTimer = null;
  googleContextVersion += 1;
  linkListsReadVersion += 1;
  targetStatusReadVersion += 1;
  checksReadVersion += 1;
  checksRetry.inflight = false;
  S.linkLoading = false;
  S.listReads = {};
  S.googleTargetStatuses = {};
  checksRetry.lastGood = [];
  checksRetry.dirtyCards.clear();
  S.classYear = null;
  S.classChat = null;
  chatStatusReadVersion += 1;
  chatSpacesReadVersion += 1;
  S.chatSpaces = undefined;
  S.chatSpaceName = undefined;
  S.chatSpacesContext = "";
  S.chatStatusContext = "";
  S.chatSpacesError = false;
  S.chatSpacesLoading = false;
  S.spaceCreate = null;
  S.spaceDraftName = "";
  S.chatStatus = null;
  S.checks = [];
  S.lists = { calendars: [], tasklists: [] };
  S.listsLoaded = false;
  S.listsError = false;
  S.verifiedGoogleTargetChoices = {};
  S.pendingGoogleTarget = null;
  if (options?.accountChanged) {
    S.invalidatedGoogleTargetFields = new Set(GOOGLE_TARGET_ID_FIELDS);
    applyInvalidatedGoogleTargets();
    GOOGLE_TARGET_ID_FIELDS.forEach((field) => {
      editDirtyFields.delete(field);
      editDirtyFields.delete(field.replace(/ID$/, "이름"));
    });
  }
  if (!preserveResume) {
    googleLoginResumeGeneration += 1;
    googleLoginResumeContext = null;
    S.problemIssue = null;
    problemIssueOwner = "";
    problemIssueResumeAction = "";
    invalidateIssueResume();
  }
}
const GOOGLE_RESULT_PAINT_FAILED = "Google 확인 결과를 화면에 표시하지 못했어요. 프로그램을 다시 열어 주세요.";
async function checkGoogleOnReturn() {
  // The open attendance window has its own session band and keeps its last data (G1).
  if (S.mode === "attendance" || S.login || loginWatchChecking || hasCurrentSettingsStatusRequest()) return;
  loginWatchChecking = true;
  const epoch = googleLoginEpoch;
  try {
    if (googleLoginVerificationPending) {
      await pollLoginOnce(beginIssueRequest(false)).catch(reportBackgroundFailure);
      return;
    }
    const displayState = () => JSON.stringify([S.google, S.banner, S.problemIssue, S.fieldIssues["google-login"]]);
    const beforeDisplay = displayState();
    let status;
    // call() marks a failed actual check unknown and repaints it; never infer logout.
    try { status = await call("google_status"); } catch (error) { reportBackgroundFailure(error); return; }
    if (epoch !== googleLoginEpoch || S.login || hasCurrentSettingsStatusRequest()) return;
    adoptGoogleStatus(status);
    if (googleAuthCheckFailed(status)) { paintSettingsReadiness(); return; }
    // An ended session speaks through the login row and step title: `Teacher Manager에 다시 로그인해 주세요.` and [다시 로그인].
    if (beforeDisplay !== displayState()) {
      paintSettingsReadiness();
    } else {
      // An unchanged successful reply still ends the visible pending state.
      paintGoogleObservation();
    }
  } catch (error) {
    // The reply arrived but adopting or painting it failed: end the pending frame
    // on screen instead of hiding the failure (OBS-01).
    console.error(error);
    try { setBanner("error", GOOGLE_RESULT_PAINT_FAILED, "google-login"); } catch (paintError) { console.error(paintError); paintFallbackNotice(); }
  } finally { loginWatchChecking = false; }
}
function startLoginWatch() {
  if (loginWatchTimer) return;
  const tick = async () => {
    try { await checkGoogleOnReturn(); }
    finally { loginWatchTimer = setTimeout(tick, LOGIN_WATCH_INTERVAL_MS); }
  };
  loginWatchTimer = setTimeout(tick, LOGIN_WATCH_INTERVAL_MS);
}
window.addEventListener("focus", () => {
  if (!window.pywebview?.api) return;
  if (S.login?.logging_out) return;
  if (S.login) { if (!loginPollRunning) pollLogin(0); }
  else checkGoogleOnReturn();
  scheduleYearRevisionCheck();
});

function stepStub(n) {
  return `<h1>${esc(WIZARD_STEPS[n - 1])}</h1><p class="sub">이 화면을 불러오지 못했어요. 프로그램을 다시 열어 주세요.</p>`;
}

let wizardNextPending = null;
function hasPendingWizardNext() {
  return wizardNextPending?.screen === screenKey() && wizardNextPending.epoch === accountUiEpoch;
}
function wizardFootHtml() {
  const back = S.step > 1 ? `<button class="btn-prev" data-action="go-prev">${icon("chevron-left", "small")} 이전</button>` : "<span></span>";
  const nextLabel = S.step === WIZARD_STEPS.length ? ""
    : S.step === 1 ? "준비됐어요, 시작하기"
      : hasPendingWizardNext() ? "확인 중…" : "다음";
  // Step 7 (owner 2026-12-03): [다음] waits until every automatic AI CLI install has ended, in success or after its
  // last automatic try; a failure does not keep the teacher here.
  const nextLocked = (S.step === 6 && !rosterSavedForNext()) || (S.step === 7 && aiProgramsInstalling()) || hasPendingWizardNext() || (S.step === 2 && (Boolean(S.login) || !isGoogleReady(S.google) || Boolean(S.google?.local_settings_error)))
    || (attendanceUiEnabled() && S.step === 8 && S.connectTab === "attendance" && !attendanceWizardGateOpen());
  const disabled = nextLocked ? " disabled" : "";
  const nextClass = "btn";
  const next = nextLabel ? `<button class="${nextClass}" data-action="go-next" data-busy-text="확인 중…"${disabled}>${nextLabel}</button>` : "";
  // The reason a locked 다음 stays locked, on the line beside it. The span is always there on step 8, so a changed reason replaces only the span (LOCK-01, LOCK-02).
  const why = S.step === 8 ? wizardGateWhy() : null;
  const whyHtml = S.step === 8 ? `<span class="foot-why${why ? " " + why.tone : ""}" role="status">${why ? esc(why.text) : ""}</span>` : "";
  return `<div class="foot">${back}${whyHtml}${next}</div>`;
}
// Grey while the answer is being read or could not be, amber once the teacher has something to do (C6, C8).
function wizardGateWhy() {
  if (!(attendanceUiEnabled() && S.mode === "wizard" && S.step === 8 && S.connectTab === "attendance") || attendanceWizardGateOpen()) return null;
  return { text: attendanceWizardGateMessage(), tone: attendanceWizardGateTone() };
}
function attendanceWizardGateTone() {
  const year = currentClassYear();
  if (!year || year.phase !== "ready") return "muted";
  if (year.pendingWrite || !classTaskLinkedAsChosen(year) || year.taskState === "unavailable") return "warn";
  return year.taskState === "ready" ? "warn" : "muted";
}
function paintGateWhy() {
  const el = document.querySelector(".foot .foot-why");
  if (!el) return;
  const why = wizardGateWhy(), text = why ? why.text : "", cls = "foot-why" + (why ? " " + why.tone : "");
  if (el.textContent !== text) el.textContent = text;
  if (el.className !== cls) el.className = cls;
}

// A background answer leaves an unchanged element attached, so a click in progress lands (LOCK-02).
function replaceIfChanged(element, html) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const next = template.content.firstElementChild;
  if (!next) element.remove();
  else if (!element.isEqualNode(next)) element.replaceWith(next);
}
function renderWizard() {
  const body = (stepBodies[S.step] || (() => stepStub(S.step)))();
  const foot = S.step === WIZARD_STEPS.length ? "" : wizardFootHtml();
  const currentBody = document.querySelector(".shell > .body > .body-inner");
  const currentFoot = document.querySelector(".shell > .body > .foot");
  if (lastScreenKey === screenKey() && currentBody && currentFoot && foot) {
    // A background result may arrive between pointer-down and pointer-up. Keep
    // unchanged navigation buttons attached so that click is not discarded.
    currentBody.innerHTML = `<div class="page">${bannerHtml()}${body}</div>`;
    document.querySelector(".shell > .rail").outerHTML = railHtml();
    layoutRail();
    const template = document.createElement("template");
    template.innerHTML = foot;
    const nextFoot = template.content.firstElementChild;
    if (!currentFoot.isEqualNode(nextFoot)) {
      // Child by child: a button that did not change stays attached (LOCK-01, LOCK-02).
      const same = currentFoot.children.length === nextFoot.children.length;
      if (!same) currentFoot.replaceWith(nextFoot);
      else Array.from(nextFoot.children).forEach((child, i) => { const old = currentFoot.children[i]; if (!old.isEqualNode(child)) old.replaceWith(child); });
    }
    root().querySelector(":scope > .toast")?.remove();
    root().insertAdjacentHTML("beforeend", toastHtml());
    return;
  }
  root().innerHTML =
    `<div class="shell">${railHtml()}` +
    `<div class="body"><div class="body-inner"><div class="page">${bannerHtml()}${body}</div></div>${foot}</div></div>` + toastHtml();
  layoutRail();
}

function currentState() {
  return { version: 3, completed: false, step: S.step, max_step: S.maxStep, draft: S.draft };
}
function saveDraft() { return call("save_setup_state", currentState()); }

/* Step 8's gate (MAIN §7.14, LOCK-04, LOCK-05). Every way past step 8 passes it: [다음], the
   left step list and direct moves all go through goStepAsync. In P2 it asks for a linked Tasks
   list that opens now and one student; the report template arrives with P4 and the Chat connection with P3.
   Optional items never block: neither the Gemini key nor the greetings. */
function attendanceWizardGateOpen() {
  if (!isHomeroomTeacher()) return true;
  const year = currentClassYear();
  return Boolean(year?.phase === "ready" && !year.pendingWrite && classTaskLinkedAsChosen(year)
    && year.taskState === "ready" && (year.answer.students || []).length > 0);
}
function classTaskLinkedAsChosen(year) {
  const linked = String(year?.answer?.yearDoc?.taskListId || "");
  const chosen = String(S.draft.profile["담임안내Tasks목록ID"] || "").trim();
  return Boolean(linked && (!chosen || chosen === linked));
}
async function refreshAttendanceWizardGate() {
  if (!isHomeroomTeacher()) return true;
  const context = googleListContext(), owner = screenKey();
  await loadClassYear(true);
  if (context !== googleListContext() || owner !== screenKey()) return false;
  return attendanceWizardGateOpen();
}
function attendanceWizardGateMessage() {
  const year = currentClassYear();
  if (!year || year.phase === "pending") return "출결 항목을 확인하고 있어요.";
  if (year.phase === "failed") return year.detail || "확인하지 못했어요";
  if (year.pendingWrite) return attendanceUnknownText();
  if (!classTaskLinkedAsChosen(year)) return String(S.draft.profile["담임안내Tasks목록ID"] || "").trim()
    ? "Google Tasks 목록의 [연결]을 눌러 주세요." : "Brity 메신저 탭에서 조종례 전달 Tasks 목록을 골라 주세요.";
  if (year.taskState === "pending") return "출결 항목을 확인하고 있어요.";
  if (year.taskState === "unavailable") return "저장된 할 일 목록을 사용할 수 없어요. 접근 권한을 확인하거나 다른 목록을 골라 주세요.";
  // Not read or not readable now: the Tasks row says the same, and ↻ or [다음] reads it again (C6, C8).
  if (year.taskState !== "ready") return googleTargetCheckFailedMessage();
  return "학생·학부모 명단 화면에서 번호·이름·이메일을 입력하고 [명단 저장]을 눌러 주세요.";
}
function setAttendanceGateBanner(message = attendanceWizardGateMessage()) {
  S.banner = { kind: attendanceWizardGateTone(), text: message, topic: "attendance-gate" };
  render();
}
// Step 3 shows the class fields the server holds for this account (a second PC, MAIN §7.14).
// One forced read, shared when one runs (OBS-05). A failed read, another account's answer or a
// screen that moved on fills nothing (C6, C8). `untouched` is asked after the read, before filling.
async function fillClassIdentityFromServer(current, untouched = () => true) {
  if (!attendanceUiEnabled() || !isGoogleReady(S.google)) return false;
  const context = googleListContext();
  await loadClassYear(true);
  if (!current() || context !== googleListContext()) return false;
  const currentYear = currentClassYear();
  const doc = currentYear?.phase === "ready" ? currentYear.answer?.yearDoc : null;
  if (!doc || !untouched()) return false;
  const run = yearSetupRun?.context === context ? yearSetupRun : null;
  // A fresh second-PC opening displays the server. Back navigation keeps an edited draft.
  if (run && run.fields !== JSON.stringify(classFieldsFromProfile())) return false;
  const before = JSON.stringify(classFieldsFromProfile());
  hydrateClassIdentity(doc);
  yearSetupRun = { context, year: currentYear.answer.year, version: doc.version, fields: JSON.stringify(classFieldsFromProfile()) };
  return before !== yearSetupRun.fields;
}
// Sign-in at step 2 and a start that opens at step 3 draw step 3 without goStepAsync. The screen
// is drawn first; the server's class fields arrive after it. What the teacher typed meanwhile wins.
async function fillAdoptedIdentityStep() {
  await Promise.resolve();  // the caller draws the adopted screen first
  if (S.mode !== "wizard" || S.step !== 3) return;
  const owner = screenKey(), epoch = accountUiEpoch, adopted = JSON.stringify(classFieldsFromProfile());
  const current = () => owner === screenKey() && epoch === accountUiEpoch;
  const changed = await fillClassIdentityFromServer(current, () => {
    if (document.querySelector('[name="선생님이름"]')) syncProfileFields();
    return adopted === JSON.stringify(classFieldsFromProfile());
  });
  if (!changed || !current()) return;
  const active = document.activeElement, name = active?.name && active.type !== "radio" ? active.name : "";
  const caret = name ? [active.selectionStart, active.selectionEnd] : null;
  render();
  const again = name ? document.querySelector(`[name="${name}"]`) : null;
  if (again && !again.disabled) {
    again.focus();
    try { again.setSelectionRange(caret[0], caret[1]); } catch (_) { /* not a text field */ }
  }
  saveDraft().catch(reportBackgroundFailure);
}
async function goStepAsync(n, firstConnectTab = false) {
  const owner = screenKey(), epoch = accountUiEpoch;
  const current = () => owner === screenKey() && epoch === accountUiEpoch;
  let target = Math.max(1, Math.min(WIZARD_STEPS.length, n));
  if (target === 6 && !isHomeroomTeacher()) target = S.step > 6 ? 5 : 7;
  if (attendanceUiEnabled() && S.mode === "wizard" && S.step <= 8 && target > 8 && !(await refreshAttendanceWizardGate())) {
    if (!current()) return;
    setAttendanceGateBanner();
    return;
  }
  if (!current()) return;
  await stopHotkeyRecording();
  if (!current()) return;
  S.banner = null;
  if (target === 3) {
    await fillClassIdentityFromServer(current);
    if (!current()) return;
  }
  // Entering step 8 from an earlier step opens its first tab, AI 연결 (CONNECT-AI-TAB-01).
  if (firstConnectTab && target === 8) S.connectTab = "ai";
  S.step = target;
  S.maxStep = Math.max(S.maxStep || 1, S.step);
  await saveDraft();
  render();
}
async function goNextAsync() {
  // A status panel can repaint the footer while this operation is awaiting Google.
  // Keep the pending action in state, rather than only on the replaced button.
  if (hasPendingWizardNext()) return;
  const pending = { screen: screenKey(), epoch: accountUiEpoch };
  wizardNextPending = pending;
  try { return await advanceWizardNext(); }
  finally {
    if (wizardNextPending === pending) {
      const current = hasPendingWizardNext();
      wizardNextPending = null;
      if (current) render();
    }
  }
}
function wizardProblemKind(problem) { return problem === SERVER_UNREACHABLE_TEXT ? "muted" : "warn"; }
async function advanceWizardNext() {
  const owner = screenKey(), epoch = accountUiEpoch;
  const mode = S.mode, step = S.step, edit = S.edit;
  const current = () => owner === screenKey() && epoch === accountUiEpoch;
  // CONNECT-AI-TAB-01 (owner 2026-12-03): step 8 starts on the AI 연결 tab. Its [다음] keeps the AI choice and opens
  // the Brity 메신저 tab; the step's checks (validateConnect, the attendance gate) run on the later tabs as before.
  if (S.step === 8 && S.connectTab === "ai") {
    syncGeminiDraft();
    await saveDraft();
    if (!current()) return;
    S.banner = null;
    S.connectTab = "messenger";
    render();
    return;
  }
  const validate = validators[S.step];
  const problem = validate ? await validate() : "";
  if (problem) {
    // Validation may intentionally reveal the messenger tab's offending field.
    if (epoch === accountUiEpoch && mode === S.mode && step === S.step && edit === S.edit) setBanner(wizardProblemKind(problem), problem);
    return;
  }
  if (!current()) return;
  if (S.step === 8 && S.connectTab === "messenger") {
    await saveDraft();
    if (!current()) return;
    S.banner = null;
    S.connectTab = "attendance";
    render();
    return;
  }
  if (S.step === 8 && S.connectTab === "attendance") {
    if (attendanceUiEnabled() && S.mode === "wizard" && !(await refreshAttendanceWizardGate())) {
      if (!current()) return;
      // 게이트 판정과 문구는 goStepAsync의 7단계 경계와 같은 함수 하나를 쓴다 (검토 C1).
      setAttendanceGateBanner();
      return;
    }
    if (!current()) return;
    // The attendance tab is the last tab of step 8 (the AI tab is gone, D18). The gate passed
    // once above: save the next step while 다음 stays locked, then show it.
    const next = S.step + 1;
    await call("save_setup_state", { ...currentState(), step: next, max_step: Math.max(S.maxStep || 1, next) });
    if (!current()) return;
    await stopHotkeyRecording();
    if (!current()) return;
    S.banner = null;  // 게이트 통과 — 남은 안내 배너를 걷는다 (검토 C2)
    S.step = next;
    S.maxStep = Math.max(S.maxStep || 1, next);
    render();
    return;
  }
  // Step 7 → 8: step 8 opens on its first tab, AI 연결 (CONNECT-AI-TAB-01).
  await goStepAsync(S.step + 1, S.step === 7);
}

bindActions({
  "go-prev": () => {
    if (S.step === 8 && S.connectTab === "attendance") {
      S.connectTab = "messenger";
      render();
      return;
    }
    if (S.step === 8 && S.connectTab === "messenger") {
      syncConnectFields();
      S.banner = null;
      S.connectTab = "ai";
      render();
      return;
    }
    goStepAsync(S.step - 1);
  },
  "go-next": () => goNextAsync(),
  // WIZARD-STEP-LOCK-01: only [다음] moves on to a step not reached yet.
  "step-locked": () => showToast("아직 이 단계로 갈 수 없어요. [다음] 버튼으로 한 단계씩 진행해 주세요."),
  "go-step": async (el) => {
    const target = Number(el.dataset.step);
    if (target > S.step) {
      // 앞으로 건너뛸 때도 지금 화면의 입력은 검증하고 간다.
      // 7단계 경계를 넘는 건너뛰기는 goStepAsync 안의 완주 게이트가 막는다 (검토 C1).
      const validate = validators[S.step];
      const problem = validate ? await validate() : "";
      if (problem) { setBanner(wizardProblemKind(problem), problem); return; }
    }
    goStepAsync(target, target === 8 && S.step < 8);
  },
});

/* ---------- 1단계: 시작하기 ---------- */
stepBodies[1] = function stepStart() {
  const linkButton = (url, label) =>
    `<button class="text-link" data-action="link-open" data-url="${esc(url)}">${esc(label)}</button>`;
  const prepRow = (number, title, detail, buttonHtml) => `
    <div class="prep-row">
      <span class="prep-num">${number}</span>
      <span class="prep-copy"><b>${esc(title)}</b><span>${esc(detail)}</span></span>
      ${buttonHtml}
    </div>`;
  return `
    <p class="start-eyebrow">처음 설치하는 선생님</p>
    <h1>Google 계정을 준비해 주세요</h1>
    <p class="sub start-lede">티처 매니저는 <span class="nowrap">Google Workspace(Calendar·Tasks·Drive·Chat)를</span> 바탕으로 만든 앱이에요. 경기도교육청 학교 <span class="nowrap">계정(Google Workspace)에</span> 맞춰 만들었지만, 개인 <span class="nowrap">계정(gmail.com)으로도</span> 똑같이 쓸 수 있어요. 이미 Google 계정이 있으면 아래 가입 없이 다음 단계로 넘어가세요. 학교 계정을 새로 만들려면 아래 순서를 따라 주세요.</p>
    <div class="prep-list">
      ${prepRow(1, "교육디지털원패스 교직원 회원가입", "https://edupass.neisplus.kr/에서 교직원 계정을 준비합니다.", linkButton("https://edupass.neisplus.kr/", "교육디지털원패스 열기"))}
      ${prepRow(2, "경기도교육청 교육용 클라우드 지원시스템 가입", "https://www.goedu.kr/에서 디지털원패스 계정을 통해 교직원 가입을 마칩니다.", linkButton("https://www.goedu.kr/", "공식 사이트 열기"))}
      ${prepRow(3, "경기도교육청 클라우드 지원시스템 내 서비스인 Google Workspace에 가입", "계정 가입에 그치지 않고 추가로 교육용 클라우드 서비스인 Google Workspace를 신청합니다.", `<button class="text-link" data-action="show-workspace-guide">화면에서 찾기</button>`)}
    </div>
    ${S.workspaceGuideOpen ? workspaceGuideOverlayHtml() : ""}`;
};
function workspaceGuideOverlayHtml() {
  return `<div class="guide-overlay">
    <section class="guide-box" role="dialog" aria-modal="true" aria-label="구글 워크스페이스 위치 안내">
      <div class="guide-head">
        <b>구글 워크스페이스는 여기서 신청해요</b>
        <button class="btn-quiet" data-action="close-workspace-guide">닫기</button>
      </div>
      <img class="guide-shot" src="assets/goedu-workspace-guide.png"
        alt="교육용 클라우드 지원시스템 첫 화면에서 구글 워크스페이스 링크 위치" />
      <p class="guide-note">경기도교육청 교육용 클라우드 지원시스템(goedu.kr)에 로그인한 뒤, 화면 아래 <b>교육용 클라우드 서비스</b>에서 빨간 칸으로 표시한 <b>구글 워크스페이스</b>를 누르세요.</p>
    </section>
  </div>`;
}

/* ---------- 구글 로그인 폴링 ---------- */
let loginTimer = null;
let loginPollRunning = false;
let googleLoginVerificationPending = false;
async function readGoogleStatus() {
  if (!googleLoginVerificationPending) return call("google_status");
  const snap = await call("gws_login_status");
  googleLoginVerificationPending = snap.verification_pending === true;
  return snap.google_status || call("google_status");
}
function stopLoginPoll() {
  if (loginTimer) { clearTimeout(loginTimer); loginTimer = null; }
}
async function pollLoginOnce(request) {
  if (loginPollRunning) return true;
  loginPollRunning = true;
  const epoch = googleLoginEpoch;
  const requestScreen = request?.screen || screenKey();
  const current = () => epoch === googleLoginEpoch && requestScreen === screenKey();
  try {
  const snap = await call("gws_login_status");
  if (!current()) return false;
  if (snap.verification_pending === true) {
    googleLoginVerificationPending = true;
    S.login = null;
    if (snap.google_status) adoptGoogleStatus(snap.google_status);
    setBanner("warn", googleAuthCheckMessage(), "google-login");
    return false;
  }
  googleLoginVerificationPending = false;
  if (snap.ok === true) {
    S.loginCode = "";
    // A different email has already queued its reread through the account token change.
    const signInFromWizard = S.mode === "wizard" && !googleLoginResumeContext
      && !accountProfileNeedsReload && !accountProfileReloadPromise;
    request = beginIssueRequest(false);
    delete S.fieldIssues["google-login"];
    clearGoogleDependentState({ preserveResume: true });  // 재승인은 선택을 보존하고 상태만 새로 읽는다
    await refreshSettingsStatus(request, { loginComplete: true, loginEpoch: epoch, googleStatus: snap.google_status });
    if (!ownsIssueRequest(request)) return false;
    if (isGoogleReady(S.google)) {
      // ACCT-01: a same-email sign-in may return this account to its own finished folder
      // (only the generation changes), so read the saved screen instead of the empty wizard.
      if (signInFromWizard && !accountProfileReloadPromise) {
        accountProfileNeedsReload = true;
        await reloadAccountProfile();
      }
      // ACCT-SYNC-01: this sign-in started one read of the account's saved settings (Home, 설정).
      watchAccountSettings();
      if (!(await resumeInterruptedGoogleScreen(request))) showToast("Google 계정으로 로그인했어요");
      refreshChecks().catch(reportBackgroundFailure);
      googleRecoveryNeeded = true;
      scheduleGoogleRecovery();
      returnToAttendanceAfterSignin();
    } else setBanner("warn", googleAuthorizationMessage(S.google), "google-login");
    return false;
  }
  if (snap.ok === false) {
    S.login = null;
    S.loginCode = "";
    if (snap.google_status) adoptGoogleStatus(snap.google_status);
    if (snap.error_code === "SIGNIN_SERVER_UNREACHABLE") {
      // Nothing changed at the server or on this PC: grey, with one retry (SIGN-IN).
      S.loginUnreachable = true;
      setBanner("warn", "", "google-login");
      return false;
    }
    setBanner("error", snap.detail || "Google 로그인을 끝내지 못했어요. 실패 원인은 아직 확인하지 못했습니다.", "google-login");
    return false;
  }
  if (snap.first_setup_confirm) {
    // Owner 2026-12-02: Home is open and this account has no finished setup on this PC. The redeemed
    // sign-in waits in the bridge until the teacher answers; ACCT-01 itself is unchanged.
    const accept = window.confirm(`이 계정은 처음 설정부터 해요.\n\n${snap.first_setup_confirm} 계정은 이 컴퓨터에서 설정을 마친 적이 없어요. 로그인하면 지금 화면 대신 처음 설정이 열려요. 지금 보이는 자료는 지워지지 않고, 원래 계정으로 다시 로그인하면 그대로 써요.\n\n이 계정으로 로그인할까요?`);
    await call("gws_login_first_setup", accept);
    if (!current()) return false;
    if (accept) return true;
    S.login = null;
    S.loginCode = "";
    setBanner("warn", "로그인하지 않았어요. 이 컴퓨터의 설정과 화면은 그대로예요.", "google-login");
    return false;
  }
  const viewChanged = !S.login
    || String(S.login.url || "") !== String(snap.url || "")
    || Boolean(S.login.browser_opened) !== Boolean(snap.browser_opened)
    || String(S.login.phase || "") !== String(snap.phase || "")
    || Boolean(S.login.code_entry) !== Boolean(snap.code_entry)
    || String(S.login.code_error || "") !== String(snap.code_error || "");
  S.login = snap;
  if (viewChanged) render();
  return true;
  } catch (error) {
    // A parallel status read can advance the account generation during this
    // same login. Discard its old result, but keep observing the current login.
    if (error instanceof StaleAccountResponse) return Boolean(current() && S.login && !S.login.logging_out);
    throw error;
  } finally { loginPollRunning = false; }
}
function pollLogin(delay = 1000) {
  stopLoginPoll();
  const epoch = googleLoginEpoch;
  loginTimer = setTimeout(async () => {
    if (!S.login || epoch !== googleLoginEpoch) return;
    const request = beginIssueRequest(false);
    try {
      if (await pollLoginOnce(request)) pollLogin();
    } catch (error) {
      if (epoch !== googleLoginEpoch || request.screen !== screenKey()) return;
      S.login = null;
      handleCaughtError(error, request);
    }
  }, delay);
}
bindActions({
  "gws-login": () => { signinFromSignoutCard = false; return startSignin("gws_login_start"); },
  // SIGNOUT-CARD-01: Home's card starts the same sign-in as 설정's button. A sign-in lives on the
  // settings window (its wait panel and [취소]; render() cancels one elsewhere), so that opens first.
  // [취소] of a sign-in started here closes that window again, so the teacher is back at the card.
  "signout-login": async () => {
    if (!inSettingsWindow()) await openCard("settings");
    if (!inSettingsWindow() || S.login) return;
    const started = actions["gws-login"]();
    signinFromSignoutCard = true;
    await started;
  },
  // 권한 다시 승인: the same browser steps from the session; this PC's family continues (SIGN-IN).
  "reauthorize-google": async () => {
    if (!(S.mode === "edit" && S.edit === "settings") && !(S.mode === "wizard" && S.step === 2)) {
      await actions["goto-settings"]();
    }
    await startSignin("gws_reapprove_start");
  },
  "login-code-submit": async () => {
    if (!S.login) return;
    const box = document.querySelector('input[name="login-code"]');
    const code = String(box ? box.value : S.loginCode).trim();
    S.loginCode = code;
    if (!code) return;
    const epoch = googleLoginEpoch;
    const reply = await call("gws_login_submit_code", code);
    if (epoch !== googleLoginEpoch || !S.login) return;
    if (!reply?.accepted) { S.login = { ...S.login, code_error: "SIGNIN_CODE_INVALID" }; render(); return; }
    S.login = { ...S.login, code_error: "", phase: "redeeming" };
    render();
    pollLogin(0);
  },
  "gws-logout": async () => {
    if (S.login?.logging_out) return;
    if (!window.confirm("이 컴퓨터의 Teacher Manager에서 로그아웃할까요? 다른 컴퓨터는 그대로 쓸 수 있어요. 다시 로그인할 때 Google 권한 승인을 다시 받아요. 로그아웃한 동안 받은 Brity 메신저 내용은 다시 로그인하면 등록돼요.")) return;
    if (!(await flushEditSave())) return;
    if (S.login?.logging_out) return;
    const epoch = ++googleLoginEpoch;
    googleLoginVerificationPending = false;
    stopLoginPoll();
    S.login = { running: true, logging_out: true };
    render();
    try {
    const result = await call("gws_logout");
    if (epoch !== googleLoginEpoch) return;
    S.login = null;
    if (!result.success) {
      clearGoogleDependentState();
      S.google = { ...S.google, account_allowed: false, authorization_state: "check_failed" };
      render();
      throw new Error(result.detail || "로그아웃하지 못했어요");
    }
    S.login = null;
    clearAccountScreen();
    window.TMAttendance?.forget();
    attendanceReturnPending = false;
    S.google = { ...S.google, logged_in: false, user: "", account_allowed: false, authorization_state: "login_required",
      login_state: "logged_out", authorization_reason: "", authorization_detail: "", local_settings_error: "" };
    render();
    accountProfileNeedsReload = true;
    await reloadAccountProfile();
    if (epoch !== googleLoginEpoch) return;
    showToast("Teacher Manager에서 로그아웃했어요");
    if (S.mode === "home") setBanner("warn", SIGNED_OUT_HOME_TEXT, "google-login");
    } catch (error) {
      if (epoch !== googleLoginEpoch) return;
      S.login = null;
      if (S.google?.login_state !== "logged_out") {
        adoptGoogleStatus({ ...S.google, account_allowed: false, authorization_state: "check_failed" });
      }
      render();
      throw error;
    }
  },
  "login-cancel": async () => {
    const epoch = ++googleLoginEpoch;
    googleLoginVerificationPending = false;
    stopLoginPoll();
    try {
      const result = await call("gws_login_cancel");
      if (epoch !== googleLoginEpoch) return;
      if (result.cancelled) {
        S.login = null;
        setBanner("warn", "로그인을 취소했어요. 다시 시도할 수 있어요.", "google-login");
        if (signinFromSignoutCard && inSettingsWindow()) { signinFromSignoutCard = false; await closeWindow(); }
      } else {
        // Completion may beat Cancel. Display the actual account result rather
        // than claiming that a completed login was cancelled.
        const status = await call("google_status");
        if (epoch !== googleLoginEpoch) return;
        S.login = null;
        adoptGoogleStatus(status);
        render();
      }
    } catch (error) {
      if (epoch !== googleLoginEpoch) return;
      S.login = null;
      adoptGoogleStatus({ ...S.google, account_allowed: false, authorization_state: "check_failed" });
      render();
      throw error;
    }
  },
});
async function startSignin(method) {
  if (S.login) return;
  if (googleLoginVerificationPending) {
    await pollLoginOnce(beginIssueRequest(false));
    return;
  }
  const epoch = ++googleLoginEpoch;
  S.banner = null;
  S.loginUnreachable = false;
  S.loginCode = "";
  S.login = { running: true };
  render();
  try {
    const snapshot = await call(method);
    if (epoch !== googleLoginEpoch) return;
    S.login = snapshot;
    render();
    pollLogin();
  } catch (error) {
    if (epoch !== googleLoginEpoch) return;
    if (error instanceof StaleAccountResponse) {
      if (S.login) pollLogin(0);
      return;
    }
    S.login = null;
    render();
    throw error;
  }
}
document.addEventListener("input", (event) => {
  if (event.target?.name === "login-code") S.loginCode = event.target.value;
});

/* ---------- 2단계: 내 정보 ---------- */
const IDENTITY_FIELDS = ["선생님이름", "학교명", "반이름", "부서직책", "담당업무"];
function radioGroup(name, value, options) {
  const buttons = options.map(([v, label]) =>
    `<label><input type="radio" name="${esc(name)}" value="${esc(v)}" ${value === v ? "checked" : ""}> ${esc(label)}</label>`
  ).join("");
  return `<div class="choice">${buttons}</div>`;
}
function segChoice(name, value, options) {
  const items = options.map(([v, label]) =>
    `<label><input type="radio" name="${esc(name)}" value="${esc(v)}" ${value === v ? "checked" : ""}>${esc(label)}</label>`
  ).join("");
  return `<div class="seg">${items}</div>`;
}
function readRadio(name) {
  const el = document.querySelector(`[name="${name}"]:checked`);
  return el ? el.value : "";
}
function displayedSchoolYear(now = new Date()) {
  const known = currentClassYear()?.answer?.currentSchoolYear;
  if (known) return known;
  // Display only: the year document is made with the year the server answers.
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul", year: "numeric", month: "numeric",
  }).formatToParts(now);
  const year = Number(parts.find(part => part.type === "year").value);
  const month = Number(parts.find(part => part.type === "month").value);
  return month >= 3 ? year : year - 1;
}
// X3 (owner 2026-12-02): the 내 정보 row names, also the step 9 summary's.
const IDENTITY_ROW_NAMES = { name: "이름", school: "학교 이름", homeroom: "담임 학년 · 반" };
function stepIdentity() {
  const p = S.draft.profile;
  const homeroom = p["담임여부"] || "";
  const choiceCell = (name, options) => {
    const error = fieldError(name);
    return `<div class="field${error ? " has-error" : ""}">${segChoice(name, p[name] || "", options)}${fieldNoteHtml(name)}</div>`;
  };
  const serverClass = attendanceUiEnabled() && S.mode === "edit" ? currentClassYear() : null;
  const classUnavailable = attendanceUiEnabled() && S.mode === "edit" && (!serverClass || serverClass.phase !== "ready" || serverClass.stale);
  const locked = homeroom !== "예" || classUnavailable;
  const homeroomRow = rawRow(IDENTITY_ROW_NAMES.homeroom,
    `<span class="pair-cell homeroom-cell${locked ? " row-off" : ""}">
      ${fieldInner("담임학년", locked ? "" : p["담임학년"], { placeholder: "2", disabled: locked })}<span class="suffix">학년</span>
      ${fieldInner("담임반", locked ? "" : p["담임반"], { placeholder: "3", disabled: locked })}<span class="suffix">반</span>
      ${locked ? `<span class="cell-hint">담임일 때만 입력해요</span>` : ""}
    </span>`);
  const year = displayedSchoolYear();
  return `
    <h1>선생님을 알려주세요</h1>
    <p class="sub">캘린더 제목과 안내 문구에 쓰여요</p>
    ${syncWizardLineHtml()}
    ${classUnavailable ? `<p class="sub" role="status">${serverClass?.phase === "failed" ? esc(serverClass.detail || "학급 정보를 확인하지 못했어요.") : "학급 정보를 확인 중…"}</p>` : ""}
    ${formTable(
      fieldRow("선생님이름", IDENTITY_ROW_NAMES.name, p["선생님이름"], { disabled: classUnavailable }) +
      rawRow("학년도", `<div class="field"><span data-school-year="automatic">${esc(year)}학년도</span><span class="hint">한국 시간 기준으로 자동 적용</span></div>`) +
      fieldRow("학교명", IDENTITY_ROW_NAMES.school, p["학교명"], { placeholder: "예: OO고등학교", disabled: classUnavailable }) +
      rawRow("학교급 (수업 시간을 자동 계산해요)",
        choiceCell("학교급", [["초", "초등 (40분)"], ["중", "중학 (45분)"], ["고", "고등 (50분)"]])) +
      rawRow("담임을 맡고 있나요?", choiceCell("담임여부", [["예", "예"], ["아니오", "아니오"]])) +
      homeroomRow +
      // PROFILE-DUTY-01: two optional lines the AI uses to tell this teacher's work from others'. Never required.
      fieldRow("부서직책", "부서 · 직책 (선택)", p["부서직책"], { placeholder: "예: 생활안전부 기획", maxlength: 60,
        hint: "AI가 쪽지에서 내 일을 가려낼 때 써요. 비워 둬도 돼요." }) +
      fieldRow("담당업무", "담당 업무 (선택)", p["담당업무"], { placeholder: "예: 봉사활동, 독서교육, 학교폭력", maxlength: 200,
        hint: "여러 개면 쉼표로 나눠 적어요. 비워 둬도 돼요." })
    )}`;
}
function syncProfileFields() {
  Object.assign(S.draft.profile, readFields(IDENTITY_FIELDS.filter(name => document.querySelector(`[name="${name}"]`) && !document.querySelector(`[name="${name}"]`).disabled)));
  S.draft.profile["학교급"] = readRadio("학교급");
  S.draft.profile["담임여부"] = readRadio("담임여부");
  if (S.draft.profile["담임여부"] === "예" && !document.querySelector(`[name="담임학년"]`)?.disabled) {
    Object.assign(S.draft.profile, readFields(["담임학년", "담임반"]));
  }
  // A stored historical year is never submitted as an editable profile value.
  delete S.draft.profile["학년도"];
}

async function validateIdentity() {
  syncProfileFields();
  const rows = identityIssues();
  replaceEditableIssues(rows);
  if (rows.length) { render(); return firstIssueMessage(rows); }
  return await ensureYearForProfile();
}
// MAIN §7.14: the year document follows 내 정보 for a homeroom teacher. A second PC's setup
// returns the existing year unchanged; fields changed in this run update it with its version.
// A change to 아니오 deletes nothing. A failed read changes nothing.
let yearSetupRun = null;
function classFieldsFromProfile() {
  const p = S.draft.profile;
  const grade = String(p["담임학년"] || "").trim(), classNumber = String(p["담임반"] || "").trim();
  return { schoolName: String(p["학교명"] || "").trim(), grade, classNumber,
    classLabel: grade && classNumber ? `${grade}학년 ${classNumber}반` : "", teacherName: String(p["선생님이름"] || "").trim() };
}
const CLASS_IDENTITY_MAP = { "학교명": "schoolName", "담임학년": "grade", "담임반": "classNumber", "반이름": "classLabel", "선생님이름": "teacherName" };
function hydrateClassIdentity(doc) {
  Object.entries(CLASS_IDENTITY_MAP).forEach(([local, server]) => { S.draft.profile[local] = String(doc[server] || ""); });
}
let identityPendingWrite = null;
async function saveClassIdentity(dirtyFields) {
  if (!Object.keys(CLASS_IDENTITY_MAP).some(field => dirtyFields.has(field)) && !dirtyFields.has("담임여부")) return;
  const context = googleListContext();
  let current = currentClassYear();
  if (!current || current.phase !== "ready" || current.stale) throw Object.assign(new Error("학급 정보를 확인하지 못했어요. 창을 다시 열어 확인해 주세요."), { editSaveResult: true });
  if (!current.answer?.yearDoc) {
    if (!isHomeroomTeacher()) return;
    const problem = await ensureYearForProfile();
    if (problem) throw Object.assign(new Error(problem), { editSaveResult: true });
    return;
  }
  const fields = {};
  Object.entries(CLASS_IDENTITY_MAP).forEach(([local, server]) => {
    if (dirtyFields.has(local) && String(S.draft.profile[local] || "").trim() !== String(current.answer.yearDoc[server] || "")) fields[server] = String(S.draft.profile[local] || "").trim();
  });
  if (!Object.keys(fields).length && !identityPendingWrite) return;
  const held = identityPendingWrite?.context === context ? identityPendingWrite : null;
  const body = held?.body || { requestId: newRequestId(), year: current.answer.year, version: current.answer.yearDoc.version, ...fields };
  const reply = await dataCall("/v1/data/settings", body);
  if (context !== googleListContext()) throw new StaleAccountResponse();
  if (reply?.unknown) identityPendingWrite = { context, body };
  else identityPendingWrite = null;
  if (reply?.status !== 200) {
    if (reply?.body?.error === "STALE") await loadClassYear(true);
    throw Object.assign(new Error(dataFailureText(reply)), { editSaveResult: true });
  }
  const doc = { ...current.answer.yearDoc, ...body, version: reply.body.version };
  delete doc.requestId; delete doc.year;
  adoptClassYearAnswer({ ...current.answer, yearDoc: doc }, context);
  if (held) {
    // The replay confirms A only. Save the caller's B against A's new version before mirroring B.
    await saveClassIdentity(dirtyFields);
  }
  // A queued edit that arrived during the write stays dirty; retry never replays this confirmed save.
}
async function ensureYearForProfile() {
  if (!isHomeroomTeacher()) return "";
  const classFields = classFieldsFromProfile();
  const fields = JSON.stringify(classFields);
  const context = googleListContext();
  const run = yearSetupRun?.context === context ? yearSetupRun : null;
  if (run?.fields === fields) return "";
  const check = await dataCall("/v1/data/check", {});
  if (context !== googleListContext()) return "";
  if (check?.status !== 200 || !check.body?.currentSchoolYear) return dataFailureText(check);
  const year = check.body.currentSchoolYear;
  const send = version => dataCall("/v1/data/years/setup", { requestId: newRequestId(), year, classFields,
    ...(Number.isInteger(version) ? { version } : {}) });
  const reply = await send(run?.year === year ? run.version : null);
  if (context !== googleListContext()) return "";
  if (reply?.status !== 200 || !Number.isInteger(reply.body?.version)) {
    if (reply?.body?.error === "STALE") {
      // Learn the current version; the next press sends the change with it (G5).
      const fresh = await send(null);
      if (fresh?.status === 200 && context === googleListContext()) yearSetupRun = { context, year, version: fresh.body.version, fields: run?.fields || "" };
    }
    return dataFailureText(reply);
  }
  const read = await dataCall("/v1/data/read", { year });
  if (context !== googleListContext()) return "";
  if (read?.status !== 200 || !read.body?.yearDoc) return dataFailureText(read);
  adoptClassYearAnswer(read.body, context);
  hydrateClassIdentity(read.body.yearDoc);
  yearSetupRun = { context, year, version: read.body.yearDoc.version, fields: JSON.stringify(classFieldsFromProfile()) };
  if (S.google) S.google.hasAnyYear = true;
  S.classYear = null;
  return "";
}
document.addEventListener("change", (event) => {
  if (event.target.name !== "담임여부") return;
  if (S.mode === "wizard" && S.step === 3) { syncProfileFields(); render(); return; }
  if (S.mode === "edit" && S.edit === "identity") { syncProfileFields(); syncDayFields(); render(); return; }
});

/* ---------- 3단계: 하루 일과 ---------- */
const DAY_TIME_FIELDS = [
  ["출근시간", "출근 시간", "08:30"], ["퇴근시간", "퇴근 시간", "16:30"],
  ["조회시작", "조회 시작", "08:40"], ["1교시시작", "1교시 시작", "09:00"],
  ["점심종료시간", "점심 끝 (= 5교시 시작)", "13:10"],
];
const DAY_LAST_FIELDS = ["월", "화", "수", "목", "금"].map((day) => `${day}요일마지막교시`);
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
function timeOptionValues(current, values) {
  // 저장된 값이 5분 단위나 시 범위 밖이어도 잃지 않도록 선택지에 끼워 넣는다.
  const list = values.slice();
  if (current && !list.includes(current)) { list.push(current); list.sort(); }
  return list;
}
function stepDay() {
  const p = S.draft.profile;
  const hourValues = Array.from({ length: 17 }, (_, i) => String(i + 6).padStart(2, "0"));
  const minuteValues = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, "0"));
  const times = DAY_TIME_FIELDS.map(([name, label, fallback]) => {
    const current = TIME_PATTERN.test(p[name] || "") ? p[name] : fallback;
    const [hour, minute] = current.split(":");
    const hours = timeOptionValues(hour, hourValues)
      .map((v) => `<option value="${v}" ${v === hour ? "selected" : ""}>${v}</option>`).join("");
    const minutes = timeOptionValues(minute, minuteValues)
      .map((v) => `<option value="${v}" ${v === minute ? "selected" : ""}>${v}</option>`).join("");
    return rawRow(label, `<div class="field"><span class="time-pick">
      <select data-day-hour="${esc(name)}" aria-label="시 (24시간제)">${hours}</select><span class="colon">:</span>
      <select data-day-minute="${esc(name)}" aria-label="분">${minutes}</select>
      <span class="time-unit">시 : 분</span></span>${fieldNoteHtml(name)}</div>`);
  }).join("");
  const lasts = DAY_LAST_FIELDS.map((name) => {
    const options = ["1", "2", "3", "4", "5", "6", "7"].map((n) =>
      `<option value="${n}" ${(p[name] || "7") === n ? "selected" : ""}>${n}교시</option>`
    ).join("");
    return rawRow(`${name[0]}요일 마지막 교시`,
      `<div class="field field-fit"><select name="${esc(name)}">${options}</select></div>`);
  }).join("");
  return `
    <h1>하루 일과를 알려주세요</h1>
    <p class="sub">일정을 교시 시간에 맞춰 배치하는 데 써요</p>
    ${formTable(times)}
    <div class="section-h">요일별 마지막 교시</div>
    ${formTable(lasts)}`;
}
function syncDayFields() {
  for (const [name] of DAY_TIME_FIELDS) {
    const hour = document.querySelector(`[data-day-hour="${name}"]`);
    const minute = document.querySelector(`[data-day-minute="${name}"]`);
    if (hour && minute) S.draft.profile[name] = `${hour.value}:${minute.value}`;
  }
  for (const name of DAY_LAST_FIELDS) {
    const el = document.querySelector(`[name="${name}"]`);
    if (el) S.draft.profile[name] = el.value;
  }
}
function validateDay() {
  syncDayFields();
  const rows = dayIssues();
  replaceEditableIssues(rows);
  if (rows.length) render();
  return firstIssueMessage(rows);
}

/* ---------- 4단계: 시간표 ---------- */
const GRID_DAYS = ["월", "화", "수", "목", "금"];
async function ensureGridLoaded(request) {
  if (S.draft.grid && S.draft.grid.length) return true;
  const grid = await call("read_grid");
  if (!ownsIssueRequest(request)) return false;
  S.draft.grid = grid;
  return true;
}
function stepTimetable() {
  if (!S.draft.grid || !S.draft.grid.length) {
    const request = beginIssueRequest(false);
    ensureGridLoaded(request)
      .then((loaded) => { if (loaded && ownsIssueRequest(request)) render(); })
      .catch((error) => handleCaughtError(error, request));
    return `<h1>시간표를 채워주세요</h1><p class="sub fill-center">불러오는 중이에요…</p>`;
  }
  const head = `<tr><th></th>${GRID_DAYS.map((d) => `<th>${d}</th>`).join("")}</tr>`;
  const rows = S.draft.grid.map((row, r) =>
    `<tr><td class="period">${esc(row[0])}교시</td>` +
    GRID_DAYS.map((_, c) =>
      `<td><input data-grid="${r}:${c + 1}" value="${esc(row[c + 1] || "")}"></td>`
    ).join("") + "</tr>"
  ).join("");
  return `
    <h1>시간표를 채워주세요</h1>
    <p class="sub">공강 시간을 중심으로 행정업무 일정을 등록해 드려요. 입력 형식은 자유로워요 (예: 2-1, 2학년 1반, 201…)</p>
    <p class="sub">엑셀에서 복사 붙여넣기가 가능해요</p>
    <table class="grid-table">${head}${rows}</table>`;
}
function syncGridFields() {
  document.querySelectorAll("[data-grid]").forEach((el) => {
    const [r, c] = el.dataset.grid.split(":").map(Number);
    S.draft.grid[r][c] = el.value.trim();
  });
}
function validateTimetable() { syncGridFields(); return ""; }

document.addEventListener("paste", event => {
  const key = event.target.dataset?.grid;
  if (!key || !S.draft.grid?.length || event.target.disabled || event.target.readOnly) return;
  const text = event.clipboardData?.getData("text/plain") || "";
  if (!/[\t\r\n]/.test(text)) return; // 한 칸 붙여넣기는 기존 입력 동작을 유지한다.
  event.preventDefault();
  const [start, column] = key.split(":").map(Number);
  const pasted = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n").map(line => line.split("\t"));
  if (!Number.isInteger(start) || !Number.isInteger(column) || start < 0 || column < 1
      || start + pasted.length > S.draft.grid.length
      || pasted.some(row => row.length + column > GRID_DAYS.length + 1)) {
    setBanner("warn", "시간표 범위를 넘어서 붙여넣지 않았어요. 월~금, 1~7교시 안에 들어오도록 복사 범위나 시작 칸을 확인해 주세요.");
    return;
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) {
    setBanner("warn", "붙여넣을 내용에 사용할 수 없는 제어 문자가 있어요. 엑셀의 시간표 칸만 다시 복사해 주세요.");
    return;
  }
  syncGridFields();
  pasted.forEach((row, offset) => row.forEach((value, c) => {
    S.draft.grid[start + offset][column + c] = value.trim();
  }));
  document.querySelectorAll("[data-grid]").forEach(el => {
    const [r, c] = el.dataset.grid.split(":").map(Number);
    el.value = S.draft.grid[r][c];
  });
  if (S.mode === "edit" && S.edit === "timetable") {
    markEditDirtyField("__timetable__");
    scheduleEditAutoSave();
  }
});

/* Homeroom roster stays inside the timetable window and the setup wizard. */
let rosterEditorRequest = 0;
let rosterEditorPending = null;
function isHomeroomTeacher() { return (S.draft.profile["담임여부"] || S.profileCache?.["담임여부"]) === "예"; }
function rosterEditorContext() { return JSON.stringify([accountUiEpoch, accountWireToken?.[0] || S.google?.user || ""]); }
// A row is [number, name, email, status, studentId, version, (unused), relation, guardianEmail, guardianHasPhone]:
// studentId and version are never shown. PHONE-GONE-01 (owner 2026-12-01): the two phone columns are gone from
// the screen. No phone is read (/v1/data/students/contacts is not called) and none is sent, so a phone the
// server already holds stays as it is; guardianHasPhone only tells a save to keep it (keepPhone).
function rosterEditableRows(rows = [], minimum = 30) {
  const result = rows.map(row => [...row]);
  let next = Math.max(0, ...result.map(row => Number(row[0]) || 0)) + 1;
  while (result.length < minimum) result.push([String(next++), "", ""]);
  return result;
}
function rosterRowHasStudent(row) { return [row[1], row[2]].some(value => String(value || "").trim()); }
// 학적: 재적만 우리 반 학생이다. 재적은 세 칸 행으로 저장해 학적 열이 없던 명단과 같은 모양을 쓴다.
const ROSTER_STATUSES = ["재적", "전출", "자퇴(퇴학)"];
const GUARDIAN_RELATIONS = ["부", "모", "보호자"];
// The stored value stays 보호자; the screen calls it 학부모 (owner 2026-12-01).
const guardianRelationLabel = value => value === "보호자" ? "학부모" : value;
function rosterCells(row) {
  const [number, name, email] = row.slice(0, 3).map(value => String(value ?? "").trim());
  const contact = [7, 8].map(index => String(row[index] ?? "").trim());
  // 학부모 is the default relation, and it is saved only with a parent email.
  if (!contact[0] && contact[1]) contact[0] = "보호자";
  return [number, name, email, String(row[3] ?? "").trim() || "재적", ...contact];
}
function rosterRowsFromServer(students) {
  return [...students].sort((a, b) => (Number(a.number) || 0) - (Number(b.number) || 0))
    .map(s => [String(s.number ?? ""), String(s.name ?? ""), String(s.email ?? ""), String(s.status || "재적"), String(s.id), s.version,
      "", String(s.guardian?.relation || ""), String(s.guardian?.email || ""), s.guardian?.hasPhone === true]);
}
function rosterEditorFromRead(answer, context) {
  const rows = rosterRowsFromServer(answer.students || []);
  return { rows: rosterEditableRows(rows), state: "ready", context, dirty: false, busy: false, detail: "", pendingWrite: null,
    baseline: Object.fromEntries(rows.map(row => [row[4], rosterCells(row).join("\u0000")])) };
}
// There is no local-first copy: the roster is read from and saved to the server (MAIN §7.14).
async function loadRosterEditor(refresh = false) {
  if (!isHomeroomTeacher()) return;
  const context = rosterEditorContext();
  const owner = screenKey();
  if (rosterEditorPending?.context === context && rosterEditorPending.owner === owner) return rosterEditorPending.promise;
  if (!refresh && S.rosterEditor?.context === context && S.rosterEditor.state !== "loading") return;
  const version = ++rosterEditorRequest;
  let finishPending;
  rosterEditorPending = { context, owner, promise: new Promise(resolve => { finishPending = resolve; }) };
  S.rosterEditor = { rows: [], state: "loading", context };
  try {
    const reply = await dataCall("/v1/data/read", {});
    if (version !== rosterEditorRequest || context !== rosterEditorContext() || owner !== screenKey()) return;
    if (reply?.status === 200 && reply.body?.complete === true) S.rosterEditor = rosterEditorFromRead(reply.body, context);
    // A failed read is never an empty roster (C1, C2): no rows to type over, only 다시 불러오기.
    else S.rosterEditor = { rows: [], state: "unavailable", context, detail: dataFailureText(reply) };
  } catch (_) {
    if (version !== rosterEditorRequest || context !== rosterEditorContext() || owner !== screenKey()) return;
    S.rosterEditor = { rows: [], state: "unavailable", context, detail: "명단을 불러오지 못했어요. 다시 불러오기를 눌러 주세요." };
  } finally {
    if (version === rosterEditorRequest) {
      rosterEditorPending = null;
      if (context === rosterEditorContext() && owner !== screenKey() && S.rosterEditor?.state === "loading") S.rosterEditor = null;
    }
    finishPending();
    if (version === rosterEditorRequest && context === rosterEditorContext() && owner === screenKey()) render();
  }
}
function rosterInputProblem() {
  const rows = S.rosterEditor?.rows || [];
  if (!rows.some(rosterRowHasStudent) || rows.length > 199) return "학생·학부모 명단은 1명부터 199명까지 입력해 주세요.";
  const numbers = new Set(), emails = new Set();
  for (let i = 0; i < rows.length; i++) {
    if (!rosterRowHasStudent(rows[i])) continue;
    const [number, name, email] = rows[i].map(v => String(v || "").trim());
    if (!/^[0-9]{1,4}$/.test(number) || Number(number) < 1) return `${i + 1}번째 학생 번호를 확인해 주세요.`;
    if (!name) return `${i + 1}번째 학생 이름을 입력해 주세요.`;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return `${i + 1}번째 학생 이메일을 빠짐없이 입력해 주세요.`;
    if (numbers.has(Number(number)) || emails.has(email.toLowerCase())) return `${i + 1}번째 학생 번호 또는 이메일이 중복돼요.`;
    if (!ROSTER_STATUSES.includes(String(rows[i][3] || "재적").trim())) return `${i + 1}번째 학생 학적은 재적·전출·자퇴(퇴학) 중에서 골라 주세요.`;
    const [, , , , relation, guardianEmail] = rosterCells(rows[i]);
    if (guardianEmail && !GUARDIAN_RELATIONS.includes(relation)) return `${i + 1}번째 학생의 학부모 관계(부·모·학부모)를 골라 주세요.`;
    if (guardianEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guardianEmail)) return `${i + 1}번째 학생 학부모 이메일을 올바르게 입력해 주세요.`;
    if (guardianEmail && guardianEmail.toLowerCase() === email.toLowerCase()) return `${i + 1}번째 학생 학부모 이메일이 학생 이메일과 같아요. 학부모 본인의 Google 이메일을 입력해 주세요.`;
    numbers.add(Number(number)); emails.add(email.toLowerCase());
  }
  return "";
}
// What this save changes, with the row each change belongs to. A row emptied by hand is a delete.
function rosterChanges(editor) {
  const changes = [], rows = [];
  for (const row of editor.rows) {
    const [number, name, email, status, relation, guardianEmail] = rosterCells(row);
    const studentId = row[4], version = row[5];
    // The guardian goes only when it changed. No phone key is ever sent, so the server keeps the phones it
    // holds; a guardian the server holds a phone for is never sent as null (that would drop the phone).
    const before = String(editor.baseline?.[studentId] ?? "").split("\u0000").slice(4).join("\u0000");
    const changedContact = [relation, guardianEmail].join("\u0000") !== (studentId ? before : ["", ""].join("\u0000"));
    const keepPhone = row[9] === true;
    const contact = !changedContact ? {} : { guardian: relation || guardianEmail || keepPhone
      ? { relation: relation || "보호자", email: guardianEmail, ...(keepPhone ? { keepPhone: true } : {}) } : null };
    if (!studentId) {
      if (rosterRowHasStudent(row)) { changes.push({ number, name, email, status, ...contact }); rows.push(row); }
    } else if (!rosterRowHasStudent(row)) {
      changes.push({ studentId, version, delete: true }); rows.push(row);
    } else if (editor.baseline?.[studentId] !== rosterCells(row).join("\u0000")) {
      changes.push({ studentId, version, number, name, email, status, ...contact }); rows.push(row);
    }
  }
  return { changes, rows };
}
function applyRosterAnswer(editor, rows, answer) {
  const results = Array.isArray(answer?.students) ? answer.students : [];
  const gone = new Set();
  rows.forEach((row, index) => {
    const result = results[index];
    if (!result) return;
    if (result.deleted) { gone.add(row); return; }
    row[3] = rosterCells(row)[3];
    row[4] = String(result.studentId);
    row[5] = result.version;
  });
  const kept = editor.rows.filter(row => !gone.has(row));
  const saved = kept.filter(row => row[4]);
  return { ...editor, rows: rosterEditableRows(kept), state: "ready", dirty: false, detail: "", pendingWrite: null, saveFailed: false,
    baseline: Object.fromEntries(saved.map(row => [row[4], rosterCells(row).join("\u0000")])) };
}
function rosterUnknownText() {
  return "저장됐는지 확인하지 못했어요. 서버에 연결되면 [다시 불러오기]를 눌러 확인해 주세요.";
}
async function saveRosterEditor() {
  let editor = S.rosterEditor;
  if (!editor || editor.busy || editor.pendingWrite || editor.context !== rosterEditorContext()) return false;
  const problem = rosterInputProblem();
  if (problem) { setBanner("warn", problem, "roster-validation"); return false; }
  if (S.banner?.topic === "roster-sync" || S.banner?.topic === "roster-validation") S.banner = null;
  const context = editor.context, owner = screenKey();
  // The saved editor can outlive its screen; a replacement editor cannot inherit this request.
  const current = () => context === rosterEditorContext() && S.rosterEditor === editor;
  const visible = () => owner === screenKey();
  const { changes, rows } = rosterChanges(editor);
  if (!changes.length) {
    // Edited back to the saved values: nothing to write and no message (owner 2026-11-17).
    editor.dirty = false;
    editor.detail = "";
    if (visible()) render();
    return true;
  }
  editor.busy = true;
  try {
    render();  // inside try: a failed paint must still clear editor.busy in finally (OBS-10)
    const body = { requestId: newRequestId(), changes };
    let reply = await dataCall("/v1/data/students", body);
    if (!current()) return false;
    if (reply?.body?.error === "YEAR_NOT_STARTED") {
      // A refusal stored nothing, so the same request can go once more after the year exists.
      const yearProblem = await ensureYearForProfile();
      if (!current()) return false;
      if (yearProblem) { editor.detail = yearProblem; editor.saveFailed = true; if (visible()) setBanner(wizardProblemKind(yearProblem), yearProblem, "roster-sync"); return false; }
      reply = await dataCall("/v1/data/students", body);
      if (!current()) return false;
    }
    if (reply?.unknown) {
      // G4: the input stays locked with its request ID; 다시 불러오기 replays it once, then reads.
      editor.pendingWrite = body;
      editor.detail = rosterUnknownText();
      if (visible()) setBanner("warn", editor.detail, "roster-sync");
      return false;
    }
    if (reply?.status === 200) {
      S.rosterEditor = editor = { ...applyRosterAnswer(editor, rows, reply.body), busy: true };
      dropClassYearRead();
      S.classYear = null;   // The Tasks row and the gate count students from a new read.
      if (visible()) S.banner = null;
      // A saved roster may hold fixed emails: re-read the student Chat state (CLASS-GROUP-01).
      studentConnect = null;
      S.rosterEmailFix = null;
      if (visible()) showToast("저장하였습니다.");
      return true;
    }
    const text = dataFailureText(reply);
    if (reply?.body?.error === "STALE") {
      // G5: amber in place, then a read.
      editor.busy = false;
      if (visible()) { S.banner = { kind: "warn", text, topic: "roster-sync" }; await loadRosterEditor(true); }
      return false;
    }
    editor.detail = text;
    editor.saveFailed = true;
    if (visible()) setBanner(wizardProblemKind(text), text, "roster-sync");
    return false;
  } catch (_) {
    if (current()) {
      editor.pendingWrite = null;
      editor.saveFailed = true;
      editor.detail = "명단 저장 결과를 확인하지 못했어요. 입력한 내용은 이 화면에 남아 있어요. 다시 저장해 주세요.";
      if (visible()) setBanner("warn", editor.detail, "roster-sync");
    }
    return false;
  } finally {
    // Cleanup belongs to this editor, even when its response was fenced out.
    editor.busy = false;
    if (S.rosterEditor === editor && visible()) render();
  }
}
async function settleRosterWrite(editor) {
  editor.busy = true;
  S.banner = null;
  render();
  let answered = false;
  try {
    const reply = await dataCall("/v1/data/students", editor.pendingWrite);
    if (S.rosterEditor !== editor) return;
    answered = !reply?.unknown && Boolean(reply?.status);
    if (!answered) { setBanner("warn", rosterUnknownText(), "roster-sync"); return; }
    editor.pendingWrite = null;
    if (reply.status !== 200) S.banner = { kind: "warn", text: dataFailureText(reply), topic: "roster-sync" };
    else { dropClassYearRead(); S.classYear = null; }
  } finally {
    editor.busy = false;
    if (S.rosterEditor === editor && !answered) render();
  }
  await loadRosterEditor(true);
}
// Leaving saves first. A locked request stays with the editor, so leaving loses nothing (G4).
async function rosterSavedBeforeLeaving() {
  const editor = S.rosterEditor;
  return !editor?.dirty || Boolean(editor.pendingWrite) || await saveRosterEditor();
}
function rosterSavedForNext() {
  if (!isHomeroomTeacher()) return true;
  const editor = S.rosterEditor;
  return Boolean(editor?.context === rosterEditorContext() && editor.state === "ready" && !editor.dirty && !editor.busy
    && !editor.pendingWrite && editor.rows.some(row => row[4]) && !rosterInputProblem());
}
async function validateRoster() {
  if (!isHomeroomTeacher()) return "";
  await loadRosterEditor();
  const editor = S.rosterEditor;
  if (editor?.state === "unavailable" || editor?.pendingWrite) return editor.detail || rosterUnknownText();
  const problem = rosterInputProblem();
  if (problem) return problem;
  return rosterSavedForNext() ? "" : "명단 저장을 먼저 눌러 주세요. 저장한 뒤 다음으로 진행할 수 있어요.";
}
function stepRoster() {
  if (!isHomeroomTeacher()) return `<h1>담임학급 학생·학부모 명단</h1><p class="sub">담임을 맡지 않아 이 단계는 사용하지 않아요.</p>`;
  if (S.rosterEditor?.context !== rosterEditorContext()) loadRosterEditor();
  const editor = S.rosterEditor || { state: "loading", rows: [] };
  if (editor.state === "loading") return `<h1>담임학급 학생·학부모 명단</h1><p class="sub fill-center">명단을 불러오고 있어요…</p>`;
  const disabled = editor.busy || editor.pendingWrite ? " disabled" : "";
  const rows = editor.rows.map((row, index) => {
    // A row without a name shows no 학적 and no relation; a named row shows 재적 and 학부모 by default (owner 2026-12-01).
    const named = Boolean(String(row[1] || "").trim());
    const status = String(row[3] || (named ? "재적" : "")).trim();
    const options = (!status ? ["", ...ROSTER_STATUSES] : ROSTER_STATUSES.includes(status) ? ROSTER_STATUSES : [...ROSTER_STATUSES, status])
      .map(value => `<option value="${esc(value)}"${value === status ? " selected" : ""}>${esc(value)}</option>`).join("");
    const fix = rosterEmailFixActive(row) ? ' class="roster-email-fix"' : "";
    const relation = String(row[7] || "").trim();
    const shownRelation = relation || (named ? "보호자" : "");
    const relations = ["", ...GUARDIAN_RELATIONS, ...(relation && !GUARDIAN_RELATIONS.includes(relation) ? [relation] : [])]
      .map(value => `<option value="${esc(value)}"${value === shownRelation ? " selected" : ""}>${value ? esc(guardianRelationLabel(value)) : "—"}</option>`).join("");
    const contactInput = (column, label, type) => `<td><input data-roster-cell="${index}:${column}" aria-label="${index + 1}번째 ${label}" ${type} value="${esc(row[column] ?? "")}"${disabled}></td>`;
    return `<tr>${row.slice(0, 3).map((value, column) => `<td><input data-roster-cell="${index}:${column}" aria-label="${index + 1}번째 학생 ${["번호", "이름", "이메일"][column]}" ${column === 2 ? 'type="email"' + fix : column === 0 ? 'inputmode="numeric"' : ''} value="${esc(value)}"${disabled}></td>`).join("")}`
      + `<td><select data-roster-cell="${index}:3" aria-label="${index + 1}번째 학생 학적"${disabled}>${options}</select></td>`
      + `<td><select data-roster-cell="${index}:7" aria-label="${index + 1}번째 학생 학부모 관계"${disabled}>${relations}</select></td>`
      + contactInput(8, "학생 학부모 이메일", 'type="email"') + `</tr>`;
  }).join("");
  if (S.rosterEmailFix) setTimeout(rosterEmailFixAfterPaint, 0);
  const unavailable = editor.state === "unavailable";
  // After a failed save it is also the way out: the window closes only on a saved or reread roster.
  const reloadShown = unavailable || Boolean(editor.pendingWrite) || Boolean(editor.saveFailed);
  const status = editor.busy ? "명단 저장 결과를 확인하고 있어요." : editor.dirty ? "수정한 명단을 저장해 주세요." : editor.detail || "";
  return `<h1>담임학급 학생·학부모 명단</h1>
    <p class="sub">학생 이메일은 경기도교육청 클라우드 계정(@goedu.kr)을 권장합니다. 엑셀·구글시트에서 복사·붙여넣기 가능합니다.</p>
    <div class="roster-scroll"><table class="grid-table roster-table"><thead><tr><th scope="col">번호</th><th scope="col">이름</th><th scope="col">이메일 · 필수</th><th scope="col">학적</th><th scope="col">학부모</th><th scope="col">학부모 Google 이메일</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="roster-actions"><button class="btn-tonal" data-action="roster-add"${disabled || unavailable || editor.rows.length >= 199 ? " disabled" : ""}>행 추가</button>
      ${reloadShown ? `<button class="btn-quiet" data-action="roster-reload"${editor.busy ? " disabled" : ""}>다시 불러오기</button>` : ""}
      <button class="${S.mode === "wizard" ? "btn-tonal" : "btn"}" data-action="roster-save"${disabled || unavailable || !editor.dirty ? " disabled" : ""}>${editor.busy ? "저장 중…" : "명단 저장"}</button>
    </div>
    <p class="sub" role="status">${esc(status)}</p>`;
}
function timetableEditBody() {
  const active = S.timetableTab || "timetable";
  return `<div class="connect-tabs timetable-tabs" role="tablist" aria-label="시간표와 명단"><button role="tab" aria-selected="${active === "timetable"}" class="connect-tab ${active === "timetable" ? "active" : ""}" data-action="timetable-tab" data-tab="timetable"><span class="tab-title">시간표</span></button><button role="tab" aria-selected="${active === "roster"}" class="connect-tab ${active === "roster" ? "active" : ""}" data-action="timetable-tab" data-tab="roster" ${isHomeroomTeacher() ? "" : "disabled"}><span class="tab-title">담임학급 학생·학부모 명단</span></button><button role="tab" aria-selected="${active === "holidays"}" class="connect-tab ${active === "holidays" ? "active" : ""}" data-action="timetable-tab" data-tab="holidays" ${isHomeroomTeacher() ? "" : "disabled"}><span class="tab-title">휴일·학사일정</span></button></div>${active === "roster" ? stepRoster() : active === "holidays" ? `<div id="attendance-card"></div>` : stepTimetable()}`;
}
document.addEventListener("input", event => {
  const key = event.target.dataset?.rosterCell;
  if (!key || !S.rosterEditor || S.rosterEditor.busy) return;
  const [row, column] = key.split(":").map(Number);
  S.rosterEditor.rows[row][column] = event.target.value;
  S.rosterEditor.dirty = true;
  // 명단 저장 is enabled only by an unsaved change (owner 2026-11-17); typing does not repaint.
  const save = document.querySelector('[data-action="roster-save"]');
  if (save && !S.rosterEditor.pendingWrite && S.rosterEditor.state !== "unavailable") save.disabled = false;
  if (S.mode === "wizard" && S.step === 6) {
    const next = document.querySelector('[data-action="go-next"]');
    if (next) next.disabled = true;
  }
});
document.addEventListener("paste", event => {
  const key = event.target.dataset?.rosterCell;
  if (!key || !S.rosterEditor || S.rosterEditor.busy) return;
  const text = event.clipboardData?.getData("text/plain") || "";
  if (!/[\t\r\n]/.test(text)) return;
  event.preventDefault();
  const [start, column] = key.split(":").map(Number);
  const pasted = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n").map(line => line.split("\t"));
  // Paste blocks follow the screen, left to right: 번호·이름·이메일, then 학부모·학부모 이메일
  // (학적 sits between them and is never pasted).
  const width = Math.max(...pasted.map(row => row.length));
  const groups = [[0, 1, 2], [7, 8]];
  const visual = groups.find(group => group.includes(column)) || [];
  const from = visual.indexOf(column);
  if (from < 0 || pasted.length + start > 199 || width + from > visual.length) {
    setBanner("warn", column < 3 ? "번호·이름·이메일 세 열까지만 복사해 주세요. 최대 199명까지 입력할 수 있어요."
      : "학부모·학부모 Google 이메일 두 열까지만 복사해 주세요."); return;
  }
  S.rosterEditor.rows = rosterEditableRows(S.rosterEditor.rows, Math.max(30, start + pasted.length));
  pasted.forEach((row, offset) => {
    const target = S.rosterEditor.rows[start + offset];
    row.forEach((value, c) => { target[visual[from + c]] = visual[from + c] === 7 && value.trim() === "학부모" ? "보호자" : value.trim(); });
  });
  S.rosterEditor.dirty = true; render();
  document.querySelector(`[data-roster-cell="${key}"]`)?.focus();
});
bindActions({
  "roster-add": () => {
    if (!S.rosterEditor || S.rosterEditor.busy || S.rosterEditor.rows.length >= 199) return;
    const next = Math.max(0, ...S.rosterEditor.rows.map(row => Number(row[0]) || 0)) + 1;
    S.rosterEditor.rows.push([String(next), "", ""]); S.rosterEditor.dirty = true; render();
    document.querySelector(`[data-roster-cell="${S.rosterEditor.rows.length - 1}:1"]`)?.focus();
  },
  "roster-save": () => saveRosterEditor(),
  "roster-reload": async () => {
    const editor = S.rosterEditor;
    if (editor?.busy) return;
    if (editor?.pendingWrite) { await settleRosterWrite(editor); return; }
    if (editor?.dirty && !window.confirm("이 화면에 입력한 명단 대신 저장된 명단을 불러올까요?")) return;
    if (S.banner?.topic === "roster-sync" || S.banner?.topic === "roster-validation") S.banner = null;
    await loadRosterEditor(true);
  },
  "timetable-tab": async el => {
    if (attendanceCardMount && !attendanceCardMount.canLeave()) return;
    if (el.dataset.tab === "roster" && !isHomeroomTeacher()) return;
    if (S.rosterEditor?.busy) return;
    const context = rosterEditorContext(), owner = screenKey();
    if (S.timetableTab === "roster" && !(await rosterSavedBeforeLeaving())) return;
    if (!(await flushEditSave())) return;
    if (context !== rosterEditorContext() || owner !== screenKey()) return;
    S.timetableTab = el.dataset.tab; render();
  },
});

/* ---------- 연결·설정 공통 ---------- */
const KEY_MESSAGES = {
  ok: "연결 API 키가 정상이에요",
  missing: "Gemini 연결 API 키가 입력되지 않았어요. 발급받은 값을 붙여넣어 주세요.",
  invalid: "Gemini 연결 API 키가 맞지 않아요. Google AI Studio에서 다시 복사해 주세요.",
  "rate-limited": "Gemini 사용 한도에 도달했어요. 한도가 언제 다시 열리는지는 확인하지 못했습니다. Google AI Studio에서 사용량을 확인해 주세요.",
  network: "Gemini 응답을 받지 못했어요. 잠시 후 다시 확인해 주세요.",
  "service-unavailable": "Google Gemini가 일시적으로 응답하지 못했어요. 키를 바꾸지 말고 잠시 후 다시 확인해 주세요.",
  "model-unavailable": "이 키로 Gemini 3.5 Flash-Lite를 쓸 수 없어요. 키를 발급한 계정에서 이 모델을 쓸 수 있는지 확인해 주세요.",
  forbidden: "Google에서 이 키의 사용을 허용하지 않았어요. Google AI Studio에서 키의 사용 권한을 확인해 주세요.",
  "request-rejected": "Google이 키 확인 요청을 처리하지 못했어요. 키 오류로 확인된 것은 아닙니다. 잠시 후 다시 확인해 주세요.",
  billing: "Google 결제 한도에 닿았어요. Google AI Studio의 결제 화면에서 확인해 주세요.",
};
const PROBE_MESSAGES = {
  available: "사용할 수 있어요",
  taken: "이 단축키를 사용할 수 없어요. [다른 조합 직접 누르기]에서 다른 조합을 눌러 주세요.",
  invalid: "보조키 두 개 이상 또는 보조키와 일반 키를 함께 눌러 주세요",
};
const DEFAULT_HOTKEY = "ctrl+alt+win";
const HK_MODS = ["ctrl", "alt", "shift", "win"];
function prettyHotkey(text) {
  const names = { ctrl: "Ctrl", alt: "Alt", shift: "Shift", win: "Win" };
  return String(text || "").split("+").map((p) => names[p] || p.toUpperCase()).join(" + ");
}

const hotkeyCapture = {
  active: false, paused: false, generation: 0,
  down: new Set(), captured: new Set(), timer: null,
};

// X3 (owner 2026-12-02): the 동작 설정 names of the 설정 window, also the step 9 summary's.
const SETTINGS_ROW_NAMES = { section: "동작 설정", hotkey: "메신저 단축키", autostart: "Windows 시작 시 자동 실행 (권장)" };
function ensureHotkeyState(d) {
  if (!d.hotkey) d.hotkey = DEFAULT_HOTKEY;
  if (!S.hk) S.hk = { current: d.hotkey, recording: false, status: null };
}
function hotkeyRow(d) {
  ensureHotkeyState(d);
  const msg = S.hk.status ? `<span class="hk-msg ${S.hk.status.kind}">${esc(S.hk.status.text)}</span>` : "";
  return rawRow(SETTINGS_ROW_NAMES.hotkey, `<div class="field">
    <div class="hk-actions"><b class="now-hk">${esc(prettyHotkey(S.hk.current))}</b>
      <button class="btn-tonal" data-action="hk-record" data-busy-text="준비 중…">${S.hk.recording ? "원하는 조합을 눌러 주세요…" : "다른 조합 직접 누르기"}</button>${msg}</div>
    <span class="hint hk-hint">Ctrl·Alt·Shift·Win 중 두 개 이상만 눌러도 되고, 문자나 숫자를 함께 눌러도 돼요. Esc를 누르면 취소해요.</span>
  </div>`);
}

function recordedKeyName(event) {
  const modifiers = { Control: "ctrl", Alt: "alt", Shift: "shift", Meta: "win" };
  if (modifiers[event.key]) return modifiers[event.key];
  if (/^[a-z0-9]$/i.test(event.key)) return event.key.toLowerCase();
  if (/^F(?:[1-9]|1[0-2])$/i.test(event.key)) return event.key.toLowerCase();
  return "";
}
function recordedHotkeyText(keys) {
  const modifiers = HK_MODS.filter((name) => keys.has(name));
  const ordinary = Array.from(keys).filter((name) => !HK_MODS.includes(name));
  if (ordinary.length > 1) return "";
  return modifiers.concat(ordinary).join("+");
}
async function stopHotkeyRecording(message) {
  if (!hotkeyCapture.active && !hotkeyCapture.paused) return;
  hotkeyCapture.generation += 1;  // 진행 중이던 충돌 확인 결과도 무효로 만든다.
  hotkeyCapture.active = false;
  clearTimeout(hotkeyCapture.timer);
  hotkeyCapture.timer = null;
  hotkeyCapture.down.clear();
  hotkeyCapture.captured.clear();
  if (S.hk) {
    S.hk.recording = false;
    if (message) S.hk.status = { kind: "bad", text: message };
  }
  const shouldResume = hotkeyCapture.paused;
  hotkeyCapture.paused = false;
  if (shouldResume) {
    try { await call("hotkey_recording_end"); } catch (error) { /* 화면 이동은 막지 않는다 */ }
  }
}
async function finishHotkeyRecording() {
  if (!hotkeyCapture.active) return;
  const generation = hotkeyCapture.generation;
  const text = recordedHotkeyText(hotkeyCapture.captured);
  hotkeyCapture.active = false;
  clearTimeout(hotkeyCapture.timer);
  hotkeyCapture.timer = null;
  if (S.hk) S.hk.recording = false;
  let autoSaveWhenDone = false;
  let request = null;
  try {
    if (!text) {
      S.hk.status = { kind: "bad", text: "한 조합으로 함께 눌러 주세요" };
      return;
    }
    if (text === S.hk.current) {
      S.draft.bridge.hotkey = text;
      S.hk.status = { kind: "ok", text: "지금 쓰는 단축키예요" };
      return;
    }
    if (settingsAutoSavePromise) {
      const owner = screenKey(), epoch = accountUiEpoch;
      if (!(await settingsAutoSavePromise) || owner !== screenKey() || epoch !== accountUiEpoch
          || hotkeyCapture.generation !== generation) return;
    }
    request = beginIssueRequest(false);
    const result = await call("probe_hotkey", text);
    if (hotkeyCapture.generation !== generation || !ownsIssueRequest(request)) return;
    if (result.status === "available") {
      S.draft.bridge.hotkey = text;
      if (S.mode === "edit" && S.edit === "settings") {
        // 설정 화면은 자동 저장 — 녹음이 끝나면(아래 finally에서 등록 재개 후) 바로 저장한다.
        S.hk.status = { kind: "ok", text: `${prettyHotkey(text)} · 저장하는 중…` };
        editDirtyFields.add("hotkey");
        autoSaveWhenDone = true;
      } else {
        S.hk.status = { kind: "ok", text: `${prettyHotkey(text)} · 저장할 수 있어요` };
      }
    } else if (result.status === "taken") {
      S.hk.status = { kind: "bad", text: PROBE_MESSAGES.taken };
    } else {
      S.hk.status = { kind: "bad", text: PROBE_MESSAGES.invalid };
    }
  } catch (error) {
    if (!ownsIssueRequest(request) || showProblemIssue(error, request)) return;
    if (hotkeyCapture.generation === generation && S.hk) {
      S.hk.status = { kind: "bad", text: error.message };
    }
  } finally {
    if (hotkeyCapture.generation === generation) {
      hotkeyCapture.down.clear();
      hotkeyCapture.captured.clear();
      const shouldResume = hotkeyCapture.paused;
      hotkeyCapture.paused = false;
      if (shouldResume) {
        try { await call("hotkey_recording_end"); } catch (error) { /* 다음 저장 때 재검사한다 */ }
      }
      if (autoSaveWhenDone) {
        try {
          await autoSaveSettings(true, request);
        } catch (error) {
          if (S.hk) S.hk.status = { kind: "bad", text: error.message };
          handleCaughtError(error, request);
        }
      }
      render();
    }
  }
}
document.addEventListener("keydown", (event) => {
  if (!hotkeyCapture.active) return;
  if (event.key === "Escape") {
    event.preventDefault();
    stopHotkeyRecording("기존 단축키를 그대로 둘게요").then(render);
    return;
  }
  const key = recordedKeyName(event);
  if (!key) return;
  event.preventDefault();
  hotkeyCapture.down.add(key);
  hotkeyCapture.captured.add(key);
}, true);
document.addEventListener("keyup", (event) => {
  if (!hotkeyCapture.active) return;
  const key = recordedKeyName(event);
  if (!key) return;
  event.preventDefault();
  hotkeyCapture.down.delete(key);
  if (hotkeyCapture.captured.size && hotkeyCapture.down.size === 0) finishHotkeyRecording();
}, true);

/* ---------- AI 연결: 회사 · 모델 · 추론 강도 · API 키 (AI-PROVIDER-01) ---------- */
const API_KEY_URL = "https://aistudio.google.com/apikey";
const API_KEY_GUIDE_URL = "https://youtube.com/shorts/FMZmdpcLlM0?si=KT-_oblorYxE5ZE4";
// One entry per AI company. Pages are opened in the browser only when the teacher presses a button.
const AI_COMPANIES = [
  { id: "gemini", name: "Google Gemini", sendTo: "Google로", host: "generativelanguage.googleapis.com", keyLabel: "Gemini 연결 API 키",
    keyUrl: API_KEY_URL, priceUrl: "https://ai.google.dev/gemini-api/docs/pricing",
    limitUrl: "https://aistudio.google.com/rate-limit", limitButton: "내 한도 보기",
    limitNote: "무료 키로는 하루 약 500번까지예요(2026년 10월 28일 학교 계정으로 잰 Gemini 3.5 Flash-Lite 값, 계정마다 다를 수 있어요). Teacher Manager에 로그인한 Google 계정의 한도는 [Teacher Manager에 로그인한 Google 계정의 한도 보기]에서 확인해 주세요.",
    note: "메신저 분석과 출결 창의 AI 출결 입력이 이 키를 써요." },
  { id: "openai", name: "OpenAI (GPT)", sendTo: "OpenAI로", host: "api.openai.com", keyLabel: "OpenAI (GPT) API 키",
    keyUrl: "https://platform.openai.com/api-keys", priceUrl: "https://developers.openai.com/api/docs/pricing",
    limitUrl: "https://developers.openai.com/api/docs/guides/rate-limits", limitButton: "한도 안내 열기",
    limitNote: "계정 등급에 따라 분당·하루 한도가 있어요.",
    note: "미리 충전한 만큼 쓰는 방식이에요(쓴 만큼 요금). ChatGPT 구독과는 별개예요. 보낸 내용은 학습에 쓰이지 않고 최대 30일 보관돼요." },
  { id: "anthropic", name: "Anthropic (Claude)", sendTo: "Anthropic으로", host: "api.anthropic.com", keyLabel: "Anthropic (Claude) API 키",
    keyUrl: "https://platform.claude.com/settings/keys", priceUrl: "https://platform.claude.com/docs/en/about-claude/pricing",
    limitUrl: "https://platform.claude.com/docs/en/api/rate-limits", limitButton: "한도 안내 열기",
    limitNote: "계정 등급에 따라 분당·하루 한도가 있어요.",
    note: "미리 충전한 만큼 쓰는 방식이에요(쓴 만큼 요금). Claude 구독과는 별개예요. 보낸 내용은 학습에 쓰이지 않고 30일 안에 지워져요." },
];
// AI-CLI-01: a program the teacher installed and signed in to. No key; the model names, the words
// and the status come from this PC (ai_state "cli"). These names are the fallback for the list.
const AI_CLI = [
  { id: "claude_cli", cli: true, name: "Claude Code (내 PC에 설치된 것)", short: "Claude Code", sendTo: "Claude Code를 거쳐" },
  { id: "codex_cli", cli: true, name: "Codex (내 PC에 설치된 것, ChatGPT 로그인)", short: "Codex", sendTo: "Codex를 거쳐" },
  { id: "agy_cli", cli: true, name: "Antigravity (내 PC에 설치된 것, Google 로그인)", short: "Antigravity", sendTo: "Antigravity를 거쳐" },
];
function aiIsCli(provider) { return AI_CLI.some(c => c.id === provider); }
// AI-ACCOUNT-GONE-01 (owner 2026-12-01): google_account_kind is no longer on the screen; the saved value stays as it is.
const AI_FIELD_NAMES = ["ai_provider", ...AI_COMPANIES.flatMap(c => [`${c.id}_api_key`, `${c.id}_model`, `${c.id}_effort`]),
  ...AI_CLI.flatMap(c => [`${c.id}_model`, `${c.id}_effort`])];
// SUMMARY-OUTLINE-01: the outline summary's model and effort. One choice, saved together; it belongs
// to the company it was made for (summary_provider) and is not used for another company.
const AI_SUMMARY_FIELDS = ["summary_provider", "summary_model", "summary_effort"];
// Each name carries the company's own level name: the same word is a different depth at each company.
const AI_EFFORT_NAMES = { "": "기본 (AI 회사가 정한 값)", none: "없음 (none)", minimal: "최소 (minimal)", low: "낮음 (low)", medium: "보통 (medium)", high: "높음 (high)", xhigh: "매우 높음 (xhigh)", max: "최대 (max)" };
// Every level each company documents; used only when this PC's table (ai_state "efforts") was not read.
const AI_EFFORT_ALL = {
  gemini: ["minimal", "low", "medium", "high", "xhigh"],
  openai: ["none", "minimal", "low", "medium", "high", "xhigh", "max"],
  anthropic: ["low", "medium", "high", "xhigh", "max"],
};
// The levels this model takes (the company's model list or the dated table), or null when nothing says.
function aiModelEfforts(provider, model) {
  const listed = S.aiInfo?.efforts?.[provider]?.models?.[model];
  return Array.isArray(listed) ? listed : null;
}
function aiAllEfforts(provider) {
  const all = S.aiInfo?.efforts?.[provider]?.all;
  return Array.isArray(all) ? all : AI_EFFORT_ALL[provider];
}
// The model last drawn for each company: a model change compares the effort with that model's default.
const aiShownModel = {};
// AI-KEY-04 (owner 2026-11-26): the Gemini API key mode uses Flash-Lite only. No model dropdown,
// no model list, no 추천/전체 filter; one grey line says which model is used.
const GEMINI_DEFAULT_MODEL = "gemini-3.5-flash-lite";
function aiCompany(id) { return AI_COMPANIES.find(c => c.id === id) || AI_CLI.find(c => c.id === id) || AI_COMPANIES[0]; }
function aiChoice(d, field, fallback) {
  const value = d?.[field];
  if (value !== undefined && value !== null) return value;
  const saved = S.aiInfo?.saved?.[field];
  return saved !== undefined && saved !== null ? saved : fallback;
}
function aiProvider(d) {
  const value = aiChoice(d, "ai_provider", "gemini");
  return AI_COMPANIES.some(c => c.id === value) || aiIsCli(value) ? value : "gemini";
}
function aiModel(d, provider) { return provider === "gemini" ? GEMINI_DEFAULT_MODEL : aiChoice(d, `${provider}_model`, ""); }
function aiDefaultEffort(provider, model) { return provider === "gemini" && model === GEMINI_DEFAULT_MODEL ? "high" : ""; }
function aiEffort(d, provider) {
  const value = aiChoice(d, `${provider}_effort`, undefined);
  return value === undefined || value === "legacy" ? aiDefaultEffort(provider, aiModel(d, provider)) : value;
}
function aiModelRows(provider) { return S.aiInfo?.companies?.[provider]?.models || []; }
let aiInfoRequest = null;
// Cached lists and rough costs come from this PC (no network). Read once per screen visit.
function ensureAiInfo() {
  // The 연결 window gets this with get_messenger_settings; only setup step 8 reads it here.
  if (S.aiInfo || aiInfoRequest || S.mode !== "wizard") return;
  let reading;
  // A failed read leaves the section usable with saved values only.
  try { reading = Promise.resolve(call("ai_state")); } catch (_) { S.aiInfo = {}; return; }
  aiInfoRequest = reading
    .then(info => { S.aiInfo = info && typeof info === "object" ? info : {}; return true; },
      () => { S.aiInfo = {}; return false; })
    // A failed request is not a painting error; an exception while painting is reported (OBS-09).
    .then(read => { if (read) paintAiSection(true); })
    .catch(reportBackgroundFailure)
    .finally(() => { aiInfoRequest = null; });
}
function paintAiSection(syncFirst) {
  const section = document.querySelector("#ai-section");
  if (!section) return;
  if (syncFirst) syncGeminiDraft();
  // Drawing the section again removes the focused radio, so the next arrow key did nothing. Only
  // when a radio of this section had the focus and lost it by this repaint, the checked radio of
  // the same group gets it back. Focus elsewhere is never taken.
  const focused = document.activeElement;
  const group = focused?.type === "radio" && section.contains(focused) ? focused.name : "";
  replaceIfChanged(section, geminiSectionHtml(S.draft.bridge));
  if (!group || focused.isConnected) return;
  const again = [...document.querySelectorAll("#ai-section input[type=radio]:checked")].find(radio => radio.name === group);
  if (again) again.focus({ preventScroll: true });
}
function aiKeyMessage(provider, status) {
  if (provider === "gemini" && KEY_MESSAGES[status]) return KEY_MESSAGES[status];
  const c = aiCompany(provider);
  return {
    ok: "연결 API 키가 정상이에요",
    missing: `${c.name} API 키가 입력되지 않았어요. 발급받은 값을 붙여넣어 주세요.`,
    invalid: `${c.name} API 키가 맞지 않아요. [발급 페이지 열기]에서 다시 복사해 주세요.`,
    billing: `${c.name} 결제 잔액이 없거나 사용 한도에 닿았어요. ${c.name} 결제 화면에서 확인해 주세요.`,
    "rate-limited": `${c.name} 요청 한도에 걸렸어요. 잠시 뒤 다시 확인해 주세요.`,
    network: `AI 서버(${c.host})에 닿지 못했어요. 학교 인터넷이 이 주소를 막을 수 있어요.`,
    "service-unavailable": `${c.name} 서버가 지금 응답하지 못했어요. 키를 바꾸지 말고 잠시 뒤 다시 확인해 주세요.`,
    forbidden: `${c.name}에서 이 키의 사용을 허용하지 않았어요.`,
    "request-rejected": `${c.name}가 키 확인 요청을 처리하지 못했어요. 키 오류로 확인된 것은 아닙니다.`,
  }[status] || status;
}
/* Grey = checking or not checked, orange = the teacher must act, green = this exact key was
   confirmed by a model-list call (this window, or this PC's memory of the saved key). */
function aiKeyBadgeHtml(d, provider, selected) {
  if (S.aiChecking?.[provider]) return badge("n", "확인 중…");
  const key = String(d?.[`${provider}_api_key`] || "").trim();
  const result = provider === "gemini" ? S.keyStatus : S.aiKeyStatus?.[provider];
  if (result && (result.key === undefined || result.key === key)) return badge(result.kind, result.text);
  if (!key) return selected ? badge("y", "키 필요") : badge("n", "입력 안 함");
  if (!S.aiKeyTouched?.[provider] && S.aiInfo?.companies?.[provider]?.key_status === "ok") return badge("g", "확인됨");
  return badge("n", "확인 전");
}
function aiCostText(provider, model) {
  const date = S.aiInfo?.price_date ? ` 요금 기준일 ${S.aiInfo.price_date}.` : "";
  // An old table shows no amount (date comparison only; nothing is fetched).
  if (S.aiInfo?.price_stale) return `요금이 바뀌었을 수 있어요. [요금 페이지 열기]로 확인해 주세요.${date}`;
  const info = S.aiInfo?.pricing?.[model];
  const amount = info?.estimate ? `쪽지 1건에 대략 ${info.estimate[0]}~${info.estimate[1]}원이 들어요(쪽지 길이와 AI 추론 강도에 따라 달라져요).` : "";
  let text;
  if (provider === "gemini" && info?.free === true) {
    text = "무료 등급이 있는 모델이에요." + (amount ? ` 결제를 연결한 유료 API 키로는 ${amount}` : " 유료 API 키의 요금은 [요금 페이지 열기]에서 확인해 주세요.");
  } else if (provider === "gemini" && info?.free === false) {
    text = "무료 등급이 없는 유료 전용 모델이에요." + (amount ? ` ${amount}` : " 요금은 [요금 페이지 열기]에서 확인해 주세요.");
  } else {
    text = amount ? `이 모델로 ${amount}` : "이 모델의 요금은 [요금 페이지 열기]에서 확인해 주세요.";
  }
  return `${text}${date}${amount ? " 실제 요금은 [요금 페이지 열기]에서 확인해 주세요." : ""}`;
}
// Rough free requests a day for the chosen Gemini model; other models keep the general sentence.
function aiLimitText(company, model) {
  const daily = company.id === "gemini" ? S.aiInfo?.pricing?.[model]?.free_daily : null;
  if (!daily || !S.aiInfo?.free_limit_date) return company.limitNote;
  return `무료 키로는 하루 약 ${daily}건까지예요(${S.aiInfo.free_limit_date} 확인, 계정마다 다를 수 있어요). Teacher Manager에 로그인한 Google 계정의 한도는 [Teacher Manager에 로그인한 Google 계정의 한도 보기]에서 확인해 주세요.`;
}
function aiLineHtml(text, button, warn) {
  return `<div class="ai-line${warn ? " ai-warn" : ""}"><span>${esc(text)}</span>${button || ""}</div>`;
}
function aiLinkButton(label, url) {
  return `<button class="btn-tonal" data-action="link-open" data-url="${esc(url)}">${esc(label)}</button>`;
}
// P6f (owner 2026-12-01): Gemini's limit page opens in the Google account signed in to Teacher Manager (bridge
// open_ai_limit, the LOGIN-23 account chooser). The long name only when that account is known; else the old name.
function aiLimitButtonHtml(company) {
  if (company.id !== "gemini") return aiLinkButton(company.limitButton, company.limitUrl);
  const label = verifiedGoogleAccount(S.google) ? "Teacher Manager에 로그인한 Google 계정의 한도 보기" : company.limitButton;
  return `<button class="btn-tonal" data-action="ai-limit-open">${esc(label)}</button>`;
}
bindActions({ "ai-limit-open": () => call("open_ai_limit") });
/* AI-CHOICE-01 (owner 2026-11-25): the AI is chosen by answering "do you have a paid AI
   subscription?". A subscription = that company's program on this PC (AI-CLI-01); none = a free
   Gemini API key. The four segments are one radio group and the only control for ai_provider
   (AI-ROWS-01, 2026-11-27: the two API-key routes under [다른 방법으로 연결] were removed from the screen). The Google account answer only chooses a guidance sentence.
   Owner 2026-11-25: the choices are the same segmented control (.seg, segChoice) as
   기존 목록 연결하기 | 목록 새로 만들기, not cards. */
const AI_PICK_CARDS = [
  // Owner 2026-12-01: 없어요 is the default answer (ai_provider "gemini"), so it comes first.
  // AI-CHOICE-01 update (owner 2026-12-03): the word 구독 is dropped from the three names to save room; the row
  // name 구독 결제한 AI 선택 says it once.
  { id: "gemini", label: "없음(Google 무료 API 사용)" },
  { id: "claude_cli", label: "Claude" },
  { id: "codex_cli", label: "ChatGPT" },
  { id: "agy_cli", label: "Google AI" },
];
// AI-ROWS-01 (owner 2026-11-27): the choice is a row of a table, named like the Calendar rows.
// AI-ACCOUNT-GONE-01 (owner 2026-12-01): the 사용하는 구글 계정 row and the row numbers are gone.
// X3 (owner 2026-12-02): the row names of the AI table, read by the 연결 window and by setup step 9's summary.
// Owner 2026-12-03: 유료 AI 구독 여부 → 구독 결제한 AI 선택, 추론 강도 → AI 추론 강도 (AI-CHOICE-01).
const AI_PICK_ROW_NAMES = { choice: "구독 결제한 AI 선택", model: "AI 모델", effort: "AI 추론 강도" };
const AI_SECTION_TITLE = "AI 연결";
// The same control as the Calendar and Tasks mode switch, as wide as its cell.
function aiPickSegHtml(name, value, rows, label, extra = "") {
  return `<div class="ai-pick-seg${extra}" role="radiogroup" aria-label="${esc(label)}">${segChoice(name, value, rows.map(row => [row.id, row.label]))}</div>`;
}
// AI-ONE-CARD-01 (owner 2026-12-01): the choice row is the first row of the one AI table, its grey lines go
// under that table (after 자동 업데이트, or the table's last row), and the hidden input goes with the table.
function aiChoiceParts(d, provider) {
  // AI-ROWS-01: the API-key routes (OpenAI, Anthropic) are no longer offered. A PC that saved one
  // keeps working; no segment is checked and one grey line says what is in use.
  const keyRoute = AI_COMPANIES.some(c => c.id === provider) && provider !== "gemini"
    ? aiLineHtml(`지금은 ${aiCompany(provider).name} API 키로 연결되어 있어요. 위에서 하나를 고르면 그것으로 바뀌어요.`) : "";
  // Two grey lines for Antigravity (AGY-MEASURE-01 wording from this PC, else the same meaning).
  const agyInfo = S.aiInfo?.cli?.agy_cli || {};
  const agyNote = provider !== "agy_cli" ? "" : aiLineHtml(agyInfo.notice
    || "Teacher Manager는 교육청 계정의 기본 제공량으로만 확인했어요. 유료 Google AI 요금제로는 아직 확인하지 못했어요.")
    + aiLineHtml(agyInfo.notice_more
    || "Google 약관은 다른 앱이 Antigravity를 불러 쓰는 것을 소비자 요금제에서 지원하지 않는다고 적고 있어요. Antigravity는 요청할 때마다 대화 기록을 이 PC에 남겨요.");
  return {
    row: rawRow(AI_PICK_ROW_NAMES.choice, aiPickSegHtml("ai-choice", provider, AI_PICK_CARDS, AI_PICK_ROW_NAMES.choice, " ai-pick-seg4")),
    notes: keyRoute + agyNote,
    hidden: `<input type="hidden" name="ai_provider" value="${esc(provider)}">`,
  };
}
// One table: the choice row first, then the rows of the chosen AI, and the lines that depend on the choice in
// a last full-width row at the card's bottom (P6b/P6e). Buttons that belong to no row go under the card.
function aiTableHtml(choice, rowsHtml, bottomHtml = "") {
  const bottom = String(choice.notes + bottomHtml).trim();
  return `<div class="ai-pick">${formTable(choice.row + rowsHtml
    + (bottom ? `<tr class="ai-notes-row"><td colspan="2">${bottom}</td></tr>` : ""))}${choice.hidden}</div>`;
}
/* AI-CHOICE-01: only the chosen company's key is asked for; a program on this PC has no key row.
   AI-ATT-01: AI 출결 입력 also uses the chosen AI, so no other choice needs the Gemini key. A key
   that is not drawn is not read from the screen, so it stays saved as it was. */
// AI-ONE-CARD-01 (P6e, owner 2026-12-01): the key is a row of the one AI table (no 'API 키' sub-heading). `more` is
// extra buttons at the end of the row's button group (the free Gemini choice puts 내 한도 보기 · 요금 페이지 열기 here).
function aiKeyRowHtml(d, provider, more = "") {
  const c = aiCompany(provider);
  return rawRow(c.keyLabel, `${fieldInner(`${c.id}_api_key`, d?.[`${c.id}_api_key`] || "", { type: "password", placeholder: "붙여넣기" })}
      <div class="ai-key-acts">${aiKeyBadgeHtml(d, c.id, true)}${aiLinkButton("발급 페이지 열기", c.keyUrl)}${c.id === "gemini"
        ? `<button class="btn-tonal youtube" data-action="link-open" data-url="${esc(API_KEY_GUIDE_URL)}">${icon("youtube", "small")} 발급방법</button>` : ""}<button class="btn-tonal" data-action="check-key" data-provider="${c.id}"${S.aiChecking?.[c.id] ? " disabled" : ""}>${S.aiChecking?.[c.id] ? "확인 중…" : "키 확인"}</button>${more}</div>
      <span class="ai-key-note">${esc(c.note)}</span>`);
}
// The free Gemini key guide (yellow box), drawn under the one AI table like the other choices' lines.
function aiGeminiGuideHtml() {
  return `<div class="sheet-guide"><b>교육청 계정(goedu.kr)으로 발급받는 것을 권해요.</b> 결제를 연결하지 않은 키는 무료예요. 개인 계정(gmail.com)으로 발급받아도 같아요.
      <ul style="margin:4px 0;padding-left:18px">
        <li>무료 키(결제 연결 안 함): 하루 사용량에 한도가 있어요. 보낸 내용은 Google이 서비스 개선에 쓸 수 있고, 사람이 검토할 수도 있어요.</li>
        <li>결제를 연결한 키(Google AI Studio): 쓴 만큼 요금이 나가고, 보낸 내용은 서비스 개선에 쓰이지 않아요. 쪽지 1건에 약 30원이에요<span class="nowrap">(Gemini 3.5 Flash-Lite 기준).</span></li>
      </ul>Gemini 앱 유료 구독(Google AI Pro 등)과 API 키 결제는 서로 달라요. 학생 개인정보가 담긴 쪽지를 자주 분석한다면 결제를 연결한 키를 권해요.</div>`;
}
/* AI-CLI-01: the chosen AI is a program on this PC. In place of a key: a status line with [확인]
   (grey = not checked or checking, orange = the teacher must install or sign in, green = this
   check found it installed and signed in) and what the teacher should know. */
/* AI-CLI-02: [설치하기] and [로그인하러 가기]. The install and the sign-in wait run in the app's
   background; this screen only starts them, asks for their state and draws it. Grey while it
   runs, orange when the teacher must act, green only from the check made after it ended. */
const AI_CLI_RUNNING = ["download", "verify", "install", "waiting", "cancelling", "updating", "logout"];
const aiCliTimers = {};
// A start, cancel or state question that has not answered yet: nothing else is scheduled meanwhile.
const aiCliAsking = {};
function aiCliJob(provider) {
  const job = S.aiCliJob?.[provider];
  return job && typeof job === "object" ? job : null;
}
function aiCliRunning(provider) { return AI_CLI_RUNNING.includes(aiCliJob(provider)?.phase); }
function aiCliStopPolls() {
  for (const provider of Object.keys(aiCliTimers)) { clearTimeout(aiCliTimers[provider]); delete aiCliTimers[provider]; }
}
function aiCliSchedule(provider, kind) {
  clearTimeout(aiCliTimers[provider]);
  aiCliTimers[provider] = setTimeout(() => {
    delete aiCliTimers[provider];
    aiCliPoll(provider, kind).catch(reportBackgroundFailure);
  }, kind === "login" ? 3000 : 1000);
}
// One answer about one program: kept under that program's name, so a late answer never changes
// what is drawn for another chosen company.
function aiCliAdopt(provider, kind, r) {
  const job = r && typeof r === "object" ? r : {};
  const phase = typeof job.phase === "string" ? job.phase : "idle";
  S.aiCliJob = { ...(S.aiCliJob || {}), [provider]: { kind, phase,
    received: Number(job.received) || 0, total: Number(job.total) || 0,
    message: typeof job.message === "string" ? job.message : "" } };
  if (job.ai && typeof job.ai === "object") {
    S.aiInfo = job.ai;
    // The job ended with a real check of the program: that is this visit's evidence.
    if (phase !== "idle") S.aiCliChecked = { ...(S.aiCliChecked || {}), [provider]: true };
  }
  if (AI_CLI_RUNNING.includes(phase)) aiCliSchedule(provider, kind);
  return phase;
}
async function aiCliPoll(provider, kind) {
  // The window was closed: the app keeps the job and this screen asks again when it is reopened.
  // The section is drawn again later (tab change): aiCliResume then follows the job again.
  if (!document.querySelector("#ai-section")) return;
  let r;
  aiCliAsking[provider] = true;
  try {
    r = await call(kind === "login" ? "ai_cli_login_status" : "ai_cli_install_status", provider);
  } catch (error) {
    // The state could not be read: stop drawing it as running (the check button shows the truth).
    S.aiCliJob = { ...(S.aiCliJob || {}), [provider]: null };
    try { paintAiSection(true); } catch (paintError) { console.error(paintError); }
    throw error;
  } finally { aiCliAsking[provider] = false; }
  const phase = aiCliAdopt(provider, kind, r);
  if (AI_CLI_RUNNING.includes(phase)) paintAiSection(true);
  else { syncGeminiDraft(); render(); }
}
// A job that was running when this window was opened (or reopened) is followed again.
function aiCliResume(provider) {
  if (aiCliTimers[provider] || aiCliAsking[provider]) return;
  const job = aiCliJob(provider);
  if (job) {
    // Still running but nobody is asking (its question came while another tab was shown): ask again.
    if (AI_CLI_RUNNING.includes(job.phase)) aiCliSchedule(provider, job.kind);
    return;
  }
  const saved = S.aiInfo?.cli_setup?.[provider];
  for (const kind of ["install", "login"]) {
    if (AI_CLI_RUNNING.includes(saved?.[kind]?.phase)) { aiCliAdopt(provider, kind, saved[kind]); return; }
  }
}
function aiCliJobText(provider, info) {
  const job = aiCliJob(provider);
  if (!job) return "";
  if (job.phase === "download") {
    const percent = job.total > 0 ? ` ${Math.min(99, Math.floor(job.received * 100 / job.total))}%`
      : job.received > 0 ? ` ${Math.floor(job.received / 1048576)}MB` : "";
    return `받는 중…${percent}`;
  }
  if (job.phase === "verify") return "확인하는 중…";
  if (job.phase === "install") return "설치하는 중…";
  if (job.phase === "waiting") return job.kind === "login" ? "브라우저에서 로그인을 마쳐 주세요…" : "";
  if (job.phase === "logout") return "로그아웃하는 중…";  // AI-CLI-ACCT-01
  if (job.phase === "cancelling") return "취소하는 중…";
  return "";
}
function aiCliStatusBadgeHtml(provider, info) {
  const running = aiCliJobText(provider, info);
  if (running) return badge("n", running);
  if (S.aiCliChecking?.[provider]) return badge("n", "확인 중…");
  // The install runs from 설정 (AI-INSTALL-01); while it runs this row only says so.
  if (AI_CLI_RUNNING.includes(S.aiInfo?.cli_setup?.[provider]?.install?.phase) && !S.aiCliChecked?.[provider]) return badge("n", "설치하는 중…");
  if (S.aiCliCheckFailed?.[provider]) return badge("n", "확인하지 못했어요");
  // Only a check made in this visit is shown; an earlier one is not today's evidence (C6, C8).
  if (!S.aiCliChecked?.[provider] || typeof info?.status_text !== "string") return badge("n", "확인 중…");
  return badge(["g", "y"].includes(info.status_kind) ? info.status_kind : "n", info.status_text);
}
/* AI-ROWS-01 (owner 2026-11-27): no [확인] button. The check (file, signature, version, the program's
   own status command; no model call) runs once when the row is first drawn in a visit, and again
   from the ↻ of the window (connection-refresh). One check per program at a time; a failed check
   says so in grey and is not repeated by itself. */
async function aiCliCheck(provider) {
  if (!aiIsCli(provider) || S.aiCliChecking?.[provider] || aiCliRunning(provider)) return;
  S.aiCliChecking = { ...(S.aiCliChecking || {}), [provider]: true };
  S.aiCliCheckFailed = { ...(S.aiCliCheckFailed || {}), [provider]: false };
  let r = null, failed = false;
  try {
    // Inside try: a failed first paint must still clear the busy flag (OBS-10, LOCK-10).
    paintAiSection(true);
    r = await call("ai_cli_check", provider);
  } catch (error) {
    failed = true;
    console.error(error);
  } finally {
    S.aiCliChecking = { ...S.aiCliChecking, [provider]: false };
  }
  if (failed) S.aiCliCheckFailed = { ...S.aiCliCheckFailed, [provider]: true };
  else {
    if (r && r.ai && typeof r.ai === "object") S.aiInfo = r.ai;
    S.aiCliChecked = { ...(S.aiCliChecked || {}), [provider]: true };
  }
  paintAiSection(true);
  if (typeof updateIssueDom === "function") updateIssueDom();
}
const aiCliAutoAsked = {};
function aiCliCheckOnOpen(provider) {
  if (S.aiCliChecked?.[provider] || S.aiCliChecking?.[provider] || S.aiCliCheckFailed?.[provider]
      || aiCliAutoAsked[provider] || aiCliRunning(provider)) return;
  aiCliAutoAsked[provider] = true;
  // After the section is in the document: the check paints it again.
  setTimeout(() => { aiCliAutoAsked[provider] = false; aiCliCheck(provider).catch(reportBackgroundFailure); }, 0);
}
function aiCliRecheck() {
  const provider = aiProvider(S.draft?.bridge);
  if (!aiIsCli(provider) || !document.querySelector("#ai-section")) return;
  S.aiCliChecked = { ...(S.aiCliChecked || {}), [provider]: false };
  S.aiCliCheckFailed = { ...(S.aiCliCheckFailed || {}), [provider]: false };
  aiCliCheck(provider).catch(reportBackgroundFailure);
}
function aiCliModelOptions(info, chosen) {
  const rows = Array.isArray(info?.models) ? info.models : [];
  const fallback = typeof info?.default_model === "string" ? info.default_model : "";
  const cliDefault = typeof info?.cli_default === "string" ? info.cli_default : "cli-default";
  // AI-MODEL-WAIT-01: setup step 8 draws this before ai_state arrives, and the next paint reads the
  // select back into the draft. Without the model list the select keeps the saved value (shown as
  // 불러오는 중…) so that first drawing never replaces it with the program default.
  if (!rows.length) return `<option value="${esc(chosen || "")}" selected>${!S.aiInfo || aiInfoRequest ? "불러오는 중…" : esc(chosen || info?.cli_default_label || "프로그램 기본값")}</option>`;
  const known = chosen === cliDefault || rows.some(row => row.id === chosen);
  const selected = known ? chosen : fallback;
  return rows.map(row => `<option value="${esc(row.id)}"${row.id === selected ? " selected" : ""}>${esc(row.label || row.id)}${row.id === fallback ? " — 기본" : ""}</option>`).join("")
    + `<option value="${esc(cliDefault)}"${selected === cliDefault ? " selected" : ""}>${esc(info?.cli_default_label || "프로그램 기본값")}</option>`;
}
function aiCliEffortRow(info, name, value, extra) {
  const levels = Array.isArray(info?.efforts) ? info.efforts : [];
  if (!levels.length) return "";  // no effort option is sent to this program: no control
  // EFFORT-SHOWN-01 (owner 2026-12-01): no "default" choice. The level the program itself uses
  // (info.default_effort) is shown selected when nothing was saved, and choosing it still saves ""
  // = no effort option is sent, as before. A level saved by name keeps its own value.
  const usual = levels.includes(info?.default_effort) ? info.default_effort : "";
  const chosen = levels.includes(value) ? value : "";
  const options = (usual ? levels : ["", ...levels]).map(level => {
    const sent = level === usual && chosen !== usual ? "" : level;
    return `<option value="${esc(sent)}"${sent === chosen ? " selected" : ""}>${esc(level ? (AI_EFFORT_NAMES[level] || level) : "기본 (프로그램이 정한 값)")}</option>`;
  }).join("");
  return rawRow(AI_PICK_ROW_NAMES.effort, `<div class="field"><select name="${name}" aria-label="${AI_PICK_ROW_NAMES.effort}"${extra || ""}>${options}</select></div>`);
}
function aiCliSectionHtml(d, provider) {
  const company = aiCompany(provider);
  const info = S.aiInfo?.cli?.[provider] || {};
  const line = (key) => typeof info[key] === "string" && info[key] ? aiLineHtml(info[key]) : "";
  aiCliResume(provider);
  aiCliCheckOnOpen(provider);
  const checking = Boolean(S.aiCliChecking?.[provider]);
  const job = aiCliJob(provider), running = aiCliRunning(provider);
  const busy = checking || running;
  // The buttons are always there; each is usable only for the state this visit's check found.
  const state = S.aiCliChecked?.[provider] ? info.status?.state : "";
  const off = (usable) => (!busy && usable ? "" : " disabled");
  const modelRow = rawRow(AI_PICK_ROW_NAMES.model, `<div class="field"><select name="${provider}_model" aria-label="${AI_PICK_ROW_NAMES.model}">${aiCliModelOptions(info, aiModel(d, provider))}</select></div>`);
  const effortRow = aiCliEffortRow(info, `${provider}_effort`, aiChoice(d, `${provider}_effort`, "") || "");
  // AI-INSTALL-01: the program is installed from 설정; this row is the sign-in only.
  const statusRow = rawRow("로그인", `<div class="ai-key-acts ai-cli-status" role="status"><span class="ai-cli-state">${aiCliStatusBadgeHtml(provider, info)}</span>
      <button class="btn-tonal" data-action="ai-cli-login" data-provider="${provider}"${off(["login", "unknown"].includes(state))}>로그인하러 가기</button>
      <button class="btn-tonal" data-action="ai-cli-cancel" data-provider="${provider}"${running && job.phase !== "cancelling" ? "" : " disabled"}>취소</button>
      <button class="btn-tonal" data-action="ai-cli-switch" data-provider="${provider}"${off(state === "ready" && provider !== "agy_cli")}>다른 계정으로 로그인</button></div>`);
  // AI-CLI-ACCT-01 (owner 2026-12-03): Antigravity has no sign-out command, so its button stays off; one grey
  // line says why, only while it is signed in (the only state in which the button would otherwise be on).
  const switchLine = provider === "agy_cli" && state === "ready" && !busy
    ? aiLineHtml("Antigravity는 Teacher Manager가 로그아웃할 수 있는 명령이 없어 [다른 계정으로 로그인]을 쓸 수 없어요.") : "";
  // What the teacher does while the sign-in is open, or why the last sign-in stopped.
  const jobLine = running && job.kind === "login" ? (job.phase === "waiting" ? line("login_wait") : "")
    : !running && job?.message ? aiLineHtml(job.message, "", true) : "";
  // Not installed: the app installs it by itself (owner 2026-12-03: no [설치하기]); this screen says where it shows.
  const missing = !busy && ["missing", "unverified"].includes(state);
  const missingLine = !missing ? ""
    : S.mode === "wizard" ? aiLineHtml(`${info.name || company.short}가 아직 설치되지 않았어요. Teacher Manager가 자동으로 설치해요. 7단계 [이 컴퓨터 설정]에서 진행 상황을 볼 수 있어요.`, "", true)
    : aiLineHtml(`${info.name || company.short}가 아직 설치되지 않았어요. Teacher Manager가 자동으로 설치해요. [설정 열기]를 누르면 설정 창의 [AI CLI 설치하기]에서 진행 상황을 볼 수 있어요.`,
      `<button class="btn-tonal" data-action="goto-settings">설정 열기</button>`, true);
  // VERSION-NOTE-GONE-01 (owner 2026-12-01): the "version this app has not checked" line is not shown. It blocked
  // nothing; the log line of each call still carries the unverified-version word.
  const autoOn = S.aiInfo?.cli_auto_update !== false;
  const updateRow = rawRow("자동 업데이트", `<div class="field"><label class="check" style="margin:0"><input type="checkbox" data-ai-cli-auto${autoOn ? " checked" : ""}${S.aiCliAutoSaving ? " disabled" : ""}> 새 버전이 나오면 자동 업데이트</label></div>`);
  // SUMMARY-MODEL-02 (owner 2026-12-01): no 내용정리에 쓸 AI block. The outline summary uses the model chosen above.
  const choice = aiChoiceParts(d, provider);
  return `<div id="ai-section"><div class="section-h section-head"><span>${AI_SECTION_TITLE}</span></div>
    ${aiTableHtml(choice, modelRow + effortRow + statusRow + updateRow,
      jobLine + switchLine + missingLine + (info.name ? "" : aiLineHtml(`${company.short}의 안내를 읽지 못했어요. 창을 닫았다가 다시 열어 주세요.`)))}
    </div>`;
}
function geminiSectionHtml(d) {
  ensureAiInfo();
  const provider = aiProvider(d), company = aiCompany(provider);
  if (company.cli) return aiCliSectionHtml(d, provider);
  const hasKey = Boolean(String(d?.[`${provider}_api_key`] || "").trim());
  const rows = aiModelRows(provider);
  const saved = aiModel(d, provider);
  const view = S.aiModelView === "all" ? "all" : "recommended";
  aiShownModel[provider] = saved;
  // The short list is the first few recommended models plus every recommended model in the price table.
  const recommended = rows.filter(row => row.recommended);
  const firstFew = recommended.slice(0, S.aiInfo?.recommended_limit || 8);
  let shown = !rows.length ? []
    : view === "all" ? rows
    : [...firstFew, ...recommended.filter(row => !firstFew.includes(row) && S.aiInfo?.pricing?.[row.id])];
  const savedRow = rows.find(row => row.id === saved);
  // A saved model stays selected and is never replaced silently.
  if (saved && !shown.some(row => row.id === saved)) shown = [{ id: saved, label: savedRow?.label || saved }, ...shown];
  const missing = Boolean(saved) && rows.length > 0 && !savedRow;
  const checkFailed = (() => {
    const result = provider === "gemini" ? S.keyStatus : S.aiKeyStatus?.[provider];
    return Boolean(result && result.status && result.status !== "ok");
  })();
  const modelOptions = (saved ? "" : `<option value="" selected>모델을 골라 주세요</option>`) + shown.map(row =>
    `<option value="${esc(row.id)}"${row.id === saved ? " selected" : ""}>${esc(row.label && row.label !== row.id ? `${row.label} (${row.id})` : row.id)}${row.id === saved && missing ? " — 목록에 없음" : ""}</option>`).join("");
  const modelNote = !hasKey ? ""
    : missing ? `<span class="hint ai-warn">저장한 모델이 목록에 없어요. 모델을 다시 골라 주세요.</span>`
    : !rows.length && checkFailed ? `<span class="hint">모델 목록을 받지 못했어요. [모델 목록 새로 받기]를 눌러 주세요.</span>`
    : !rows.length ? `<span class="hint">모델 목록을 아직 받지 않았어요. [모델 목록 새로 받기]를 눌러 주세요.</span>`
    : !saved ? `<span class="hint ai-warn">모델을 골라 주세요.</span>`
    // A model the dated table offers only under 전체, with its one-line reason (AI-PROVIDER-01).
    : S.aiInfo?.model_notes?.[saved] ? `<span class="hint">${esc(S.aiInfo.model_notes[saved])}</span>` : "";
  const off = hasKey ? "" : " disabled";
  const busy = S.aiChecking?.[provider] ? " disabled" : "";
  const modelRow = rawRow(AI_PICK_ROW_NAMES.model, `<div class="field model-field"><div class="model-line">
      <select name="${provider}_model" data-ai-model="${provider}" aria-label="${AI_PICK_ROW_NAMES.model}"${off}>${modelOptions}</select>
      <label class="ai-view"><input type="radio" name="ai-model-view" value="recommended"${view === "recommended" ? " checked" : ""}${off}> 추천</label>
      <label class="ai-view"><input type="radio" name="ai-model-view" value="all"${view === "all" ? " checked" : ""}${off}> 전체</label>
      <button class="btn-tonal" data-action="ai-models-refresh" data-provider="${provider}"${hasKey && !busy ? "" : " disabled"}>${busy ? "받는 중…" : "모델 목록 새로 받기"}</button>
    </div>${modelNote}</div>`);
  // Only the levels this model takes; a model nothing describes gets the company's whole list and a hint.
  const known = aiModelEfforts(provider, saved);
  const effort = aiEffort(d, provider);
  // EFFORT-SHOWN-01 (owner 2026-12-01): Gemini has no "default" choice. Nothing saved reads as "high"
  // (what the app always sent to Flash-Lite). A saved "" (no level is sent) is shown as the level
  // Flash-Lite then uses by itself, minimal (Google's thinking page, read 2026-11-23), and stays "".
  const ownDefault = provider === "gemini" && known?.includes("minimal") ? "minimal" : "";
  const levels = ownDefault ? known : ["", ...(known || aiAllEfforts(provider))];
  const effortOptions = (levels.includes(effort) || (ownDefault && effort === "") ? levels : [...levels, effort]).map(level => {
    const sent = ownDefault && level === ownDefault && effort === "" ? "" : level;
    return `<option value="${esc(sent)}"${sent === effort ? " selected" : ""}>${esc(AI_EFFORT_NAMES[level] || level)}${known && !levels.includes(level) ? " — 이 모델은 지원하지 않음" : ""}</option>`;
  }).join("");
  // AI-ROWS-01: no general explanation under the row; only what is true of this model.
  const effortHint = known && !known.length ? "이 모델은 AI 추론 강도를 고를 수 없어요."
    : known ? "" : "이 모델이 지원하지 않는 강도는 기본 강도로 바꿔요.";
  // An analysis found that this model refuses the chosen effort and saved the default instead.
  const noticed = S.aiInfo?.effort_notice;
  const reset = S.aiEffortReset;
  const effortNotice = effort !== "" ? ""
    : reset && reset.provider === provider && reset.model === saved
      ? `<span class="hint" style="display:block">이 모델은 ‘${esc(reset.label)}’ 강도를 지원하지 않아 기본으로 바꿨어요.</span>`
    : noticed && noticed.provider === provider && noticed.model === saved
      ? `<span class="hint" style="display:block">이 모델은 고른 AI 추론 강도를 지원하지 않아 기본 강도로 바꿨어요.</span>` : "";
  const effortRow = rawRow(AI_PICK_ROW_NAMES.effort, `<div class="field"><select name="${provider}_effort" aria-label="${AI_PICK_ROW_NAMES.effort}"${off}>${effortOptions}</select>${effortHint ? `<span class="hint">${effortHint}</span>` : ""}${effortNotice}</div>`);
  const fetched = String(S.aiInfo?.companies?.[provider]?.fetched_at || "");
  // AI-ONE-CARD-01 (P6e): the key is a row of the table now, above this line.
  const noKey = hasKey ? "" : aiLineHtml(`${company.name} 키를 위의 칸에 넣고 [키 확인]을 눌러 주세요.`, "", true);
  if (provider === "gemini") {
    // AI-KEY-04: Flash-Lite only. The effort row stays. FREE-LINE-01 (owner 2026-11-27): no free-limit sentence.
    // AI-ONE-CARD-01 (P6e, owner 2026-12-01): one card — choice, 추론 강도, the key row, and at its bottom the key
    // hint and the yellow guide; [내 한도 보기] [요금 페이지 열기] under the card at the right (owner: 표 바깥).
    const choice = aiChoiceParts(d, provider);
    return `<div id="ai-section"><div class="section-h section-head"><span>${AI_SECTION_TITLE}</span></div>
    ${aiTableHtml(choice, effortRow + aiKeyRowHtml(d, provider), noKey + aiGeminiGuideHtml())}
    <div class="ai-key-acts">${aiLimitButtonHtml(company) + aiLinkButton("요금 페이지 열기", company.priceUrl)}</div></div>`;
  }
  // An API-key route saved before AI-ROWS-01 (not offered any more): the same one card.
  const choice = aiChoiceParts(d, provider);
  return `<div id="ai-section"><div class="section-h section-head"><span>${AI_SECTION_TITLE}</span></div>
    ${aiTableHtml(choice, modelRow + effortRow + aiKeyRowHtml(d, provider),
      noKey + (fetched ? aiLineHtml(`모델 목록 받은 때: ${fetched.slice(0, 16).replace("T", " ")}`) : "")
      + aiLineHtml(aiCostText(provider, saved)) + aiLineHtml(aiLimitText(company, saved)))}
    <div class="ai-key-acts">${aiLimitButtonHtml(company) + aiLinkButton("요금 페이지 열기", company.priceUrl)}</div></div>`;
}
function syncGeminiDraft() {
  const values = readFields(AI_FIELD_NAMES);
  for (const name of AI_FIELD_NAMES) if (values[name] !== undefined) S.draft.bridge[name] = values[name];
}
// A typed key is a different key: its earlier check result no longer applies.
document.addEventListener("input", (event) => {
  const company = AI_COMPANIES.find(c => event.target?.name === `${c.id}_api_key`);
  if (!company) return;
  S.aiKeyTouched = { ...(S.aiKeyTouched || {}), [company.id]: true };
  if (company.id === "gemini") S.keyStatus = null;
  else if (S.aiKeyStatus?.[company.id]) S.aiKeyStatus = { ...S.aiKeyStatus, [company.id]: null };
});
document.addEventListener("change", (event) => {
  const name = event.target?.name || "";
  if (name === "ai-model-view") {
    syncGeminiDraft();
    S.aiModelView = event.target.value === "all" ? "all" : "recommended";
    paintAiSection(false);
    return;
  }
  if (name === "ai-choice") {
    // AI-CHOICE-01: a segment was chosen. Only this section is drawn again (LOCK-03).
    syncGeminiDraft();
    S.draft.bridge.ai_provider = event.target.value;
    if (typeof markEditDirtyField === "function") markEditDirtyField("ai_provider");
    paintAiSection(false);
    updateIssueDom();
    return;
  }
  if ((S.aiInfo?.effort_notice || S.aiEffortReset) && AI_COMPANIES.some(c => name === `${c.id}_effort`)) {
    // The teacher chose an effort again: the "set back to default" note has been read.
    syncGeminiDraft();
    S.aiEffortReset = null;
    if (S.aiInfo?.effort_notice) S.aiInfo = { ...S.aiInfo, effort_notice: null };
    paintAiSection(false);
    return;
  }
  const provider = event.target?.dataset?.aiModel;
  if (!provider) return;
  syncGeminiDraft();
  const model = event.target.value;
  S.draft.bridge[`${provider}_model`] = model;
  // A chosen effort stays where the new model takes it. Where it does not, the effort becomes
  // the default and one grey line says so; it is never moved to another level. An effort still at
  // the earlier Gemini pairing (Flash-Lite high, other models none) follows that pairing.
  const current = aiEffort(S.draft.bridge, provider);
  const known = aiModelEfforts(provider, model);
  const paired = provider === "gemini" && current === aiDefaultEffort(provider, aiShownModel[provider] ?? model);
  const unsupported = !paired && current !== "" && Boolean(known) && !known.includes(current);
  const next = paired ? aiDefaultEffort(provider, model) : unsupported ? "" : current;
  S.aiEffortReset = unsupported ? { provider, model, label: AI_EFFORT_NAMES[current] || current } : null;
  if (next !== S.draft.bridge[`${provider}_effort`]) {
    S.draft.bridge[`${provider}_effort`] = next;
    if (typeof markEditDirtyField === "function") markEditDirtyField(`${provider}_effort`);
  }
  paintAiSection(false);
});

/* ---------- 5단계: 연결 ---------- */
const NEW_LIST_DEFAULTS = {
  "업무캘린더이름": "업무", "학사일정캘린더이름": "학사일정",
  "업무Tasks목록이름": "업무", "담임안내Tasks목록이름": "조종례시 담임학급 안내사항",
};
// X3 (owner 2026-12-02): the two section names of the 연결 window, also the step 9 summary's.
// Owner 2026-12-03 (CONNECT-AI-TAB-01): the two headings name the Google products.
const LINK_GROUP_TITLES = { cal: "Google Calendar", task: "Google Tasks" };
const CAL_LINK_FIELDS = [
  ["업무캘린더ID", "업무캘린더이름", "1. 개인 업무 관련 메시지 내용 정리 후 일정 등록"],
  ["학사일정캘린더ID", "학사일정캘린더이름", "2. 학사 일정 관련 메시지 내용 정리 후 일정 등록"],
];
const TASK_LINK_FIELDS = [
  ["업무Tasks목록ID", "업무Tasks목록이름", "1. 개인 업무 관련 메시지 내용 정리 후 할일 등록"],
  ["담임안내Tasks목록ID", "담임안내Tasks목록이름", "2. 조종례시 담임학급 전달사항 관련 메시지 내용 정리 후 할일 등록"],
];
function linkModes() {
  if (!S.draft.linkModes) S.draft.linkModes = { cal: "existing", task: "existing" };
  return S.draft.linkModes;
}
function taskLinkFields() {
  return S.draft.profile["담임여부"] === "예" ? TASK_LINK_FIELDS : TASK_LINK_FIELDS.slice(0, 1);
}
function googleListContext() {
  return JSON.stringify([accountUiEpoch, googleContextVersion, googleLoginEpoch, verifiedGoogleAccount(S.google)]);
}
function currentListRows(kind) {
  const read = S.listReads[kind];
  return read?.phase === "ready" && read.context === googleListContext() ? read.value : [];
}
let linkListsPending = null;
async function loadLinkLists(force = false, owns = () => true) {
  const context = googleListContext();
  if (S.linkLoading && linkListsPending?.context === context && linkListsPending.owns()) return linkListsPending.promise;
  const promise = readLinkLists(force);
  const pending = linkListsPending = { context, promise, owns };
  const clear = () => { if (linkListsPending === pending) linkListsPending = null; };
  promise.then(clear, clear);
  return promise;
}
async function readLinkLists(force) {
  if (!force && S.listsLoaded && ["calendars", "tasklists"].every(kind => S.listReads[kind]?.context === googleListContext())) return;
  if (!isGoogleReady(S.google)) return;
  S.linkLoading = true;
  S.listsError = false;
  S.listsPermissionMissing = false;
  S.listsLoaded = false;
  const resourceContext = googleListContext();
  const version = ++linkListsReadVersion;
  // One open/refresh = one batch: the bridge runs `gws auth status` once for all its reads.
  const batch = `links-${Date.now().toString(36)}-${version}`;
  // Same account/target result: keep it after the window that asked is closed (OBS-02).
  // Dropping it left the rows "pending" with nothing reading them (OBS-14).
  const current = () => version === linkListsReadVersion && resourceContext === googleListContext();
  const paint = () => { if (editingCard() === "settings") paintSettingsReadiness(); else render(); };
  S.lists = { calendars: [], tasklists: [] };
  S.googleTargetStatuses = {};
  for (const kind of ["calendars", "tasklists"]) {
    S.listReads[kind] = { phase: "pending", context: resourceContext, generation: version, value: [], error: null };
  }
  try {
    // Inside try: a failed paint must still clear S.linkLoading, or the 30-minute refresh stays blocked.
    paint();
    await Promise.all(["calendars", "tasklists"].map(async kind => {
      try {
        const rows = await call(kind === "calendars" ? "list_calendars" : "list_tasklists", batch);
        if (!current()) return;
        if (!Array.isArray(rows) || rows.some(row => !row || typeof row.id !== "string" || !row.id.trim()))
          throw new Error("목록 응답을 확인하지 못했어요.");
        S.listReads[kind] = { phase: "ready", context: resourceContext, generation: version, value: rows, error: null };
        S.lists[kind] = rows;
        paint();
        await refreshGoogleTargetStatuses(current, kind, batch);
      } catch (error) {
        if (!current()) return;
        S.listReads[kind] = { phase: "failed", context: resourceContext, generation: version, value: [], error: String(error.message || error) };
        S.lists[kind] = [];
        S.listsError = true;
        if (error?.issue?.code === "GOOGLE_PERMISSION_REQUIRED") S.listsPermissionMissing = true;
        paint();
      }
    }));
    if (current()) S.listsLoaded = !S.listsError;
  } finally {
    if (version === linkListsReadVersion) S.linkLoading = false;
    if (current()) paint();
  }
}
const targetReadVersions = { calendars: 0, tasklists: 0 };
async function refreshGoogleTargetStatuses(owns = () => true, kind = null, batch = "") {
  if (!isGoogleReady(S.google)) return;
  S.googleTargetStatuses ||= {};
  const targets = Object.fromEntries(GOOGLE_TARGET_ID_FIELDS
    .filter(field => !kind || (field.includes("Tasks") ? "tasklists" : "calendars") === kind)
    .filter((field) => S.draft.profile[field] && (field !== "담임안내Tasks목록ID" || S.draft.profile["담임여부"] === "예"))
    .map((field) => [field, S.draft.profile[field]]));
  const context = googleListContext();
  const kinds = kind ? [kind] : ["calendars", "tasklists"];
  const versions = Object.fromEntries(kinds.map(key => [key, ++targetReadVersions[key]]));
  const version = targetStatusReadVersion;
  let statuses;
  try { statuses = await call("google_target_statuses", targets, ...(batch ? [batch] : [])); }
  catch (_) { statuses = {}; }
  if (!owns() || version !== targetStatusReadVersion || context !== googleListContext()) return;
  for (const [field, id] of Object.entries(targets)) {
    const key = field.includes("Tasks") ? "tasklists" : "calendars";
    if (versions[key] !== targetReadVersions[key]) continue;
    const result = statuses?.[field];
    S.googleTargetStatuses[field] = result?.id === id ? result : { id, state: "check_failed", detail: googleTargetCheckFailedMessage() };
  }
}
/* ---------- HOTKEY-OUT-01: what one press of the capture hotkey makes ---------- */
// 2026-11-25 (owner): the Google Chat notice of the 종합 정리 is chosen per reader, and the Drive upload has its own box
// (a child of Google Calendar 일정 on the screen, but a choice of its own: the parent box neither sets it nor counts it).
const HOTKEY_OUT_FIELDS = ["out_work_calendar", "out_school_calendar", "out_drive_files", "out_work_tasks", "out_homeroom_tasks", "out_chat_students", "out_chat_parents", "auto_outline"];
const HOTKEY_OUT_GROUPS = { cal: ["out_work_calendar", "out_school_calendar"], task: ["out_work_tasks", "out_homeroom_tasks"], chat: ["out_chat_students", "out_chat_parents"] };
const HOTKEY_OUT_HOMEROOM = ["out_homeroom_tasks", "out_chat_students", "out_chat_parents"];
// HOTKEY-OUT-NAMES-01 (owner 2026-12-01): the block title and its labels, written as the owner gave them.
const HOTKEY_OUT_TITLE = "경기도교육청 Brity messenger에서 단축키를 눌렀을 때 생성할 것";
// X3 (owner 2026-12-02): the box labels, written once; the 연결 window and the step 9 summary read them.
const HOTKEY_OUT_LABELS = {
  cal: "Google Calendar 일정", out_work_calendar: "행정 업무 일정", out_school_calendar: "학사일정",
  out_drive_files: "Brity messenger 첨부파일 일정에 등록 (Google Drive 업로드)",
  task: "Google Tasks (체크리스트)", out_work_tasks: "행정 업무 할 일 체크리스트", out_homeroom_tasks: "조종례 담임 안내 할 일 체크리스트",
  chat: "Google Chat 안내", out_chat_students: "학생 안내", out_chat_parents: "학부모 안내",
  auto_outline: "Brity messenger 내용 요약정리",
};
const HOTKEY_OUT_UNUSED_NOTE = `[${HOTKEY_OUT_TITLE}]에서 꺼 두어 쓰지 않아요.`;
// A settings file from before this choice has no value: every box reads as on.
function hotkeyOut(key) { return S.draft.bridge?.[key] !== false; }
// Why a box does nothing now, or "": it keeps its place, disabled, and its saved value is not changed.
function hotkeyOutWhy(key) {
  if (HOTKEY_OUT_HOMEROOM.includes(key) && S.draft.profile["담임여부"] !== "예") return key.startsWith("out_chat_") ? "담임이 아니라서 보내지 않아요" : "담임이 아니라서 만들지 않아요";
  if (key === "out_drive_files" && !hotkeyOut("out_work_calendar") && !hotkeyOut("out_school_calendar")) return "Google Calendar 일정을 꺼 두어 올리지 않아요";
  return "";
}
function hotkeyOutApplies(key) { return !hotkeyOutWhy(key); }
// The Calendar and Tasks pickers nothing writes to while their output is off. The homeroom Tasks
// list is never here: the attendance side uses it too (classTaskLinkedAsChosen).
function hotkeyOutUnusedFields() {
  const unused = new Set();
  for (const [key, base] of [["out_work_calendar", "업무캘린더"], ["out_school_calendar", "학사일정캘린더"], ["out_work_tasks", "업무Tasks목록"]]) {
    if (!hotkeyOut(key)) { unused.add(`${base}ID`); unused.add(`${base}이름`); }
  }
  return unused;
}
function hotkeyOutHtml() {
  const box = (key, label, child) => {
    const reason = hotkeyOutWhy(key), applies = !reason;
    return `<label class="check${child ? " hk-child" : ""}${applies ? "" : " off"}"><input type="checkbox" data-hotkey-out="${key}"${applies && hotkeyOut(key) ? " checked" : ""}${applies ? "" : " disabled"}><span>${esc(label)}</span>${
      applies ? "" : `<span class="hk-why">${esc(reason)}</span>`}</label>`;
  };
  const group = (name, label) => {
    // A box that does not apply (not a homeroom teacher) is left out of the parent's state.
    const keys = HOTKEY_OUT_GROUPS[name].filter(hotkeyOutApplies);
    const on = keys.filter(hotkeyOut).length;
    return `<label class="check"><input type="checkbox" data-hotkey-group="${name}"${keys.length && on === keys.length ? " checked" : ""}${on > 0 && on < keys.length ? ' data-hotkey-mixed="1"' : ""}${keys.length ? "" : " disabled"}><span>${esc(label)}</span></label>`;
  };
  const L = HOTKEY_OUT_LABELS;
  // Four cells, two a row at the 연결 window's width (owner 2026-11-24: the list ran down the left
  // and left the right side empty); one a row when the card is narrow. The boxes are the same.
  return `<div id="hotkey-out"><div class="section-h">${HOTKEY_OUT_TITLE}</div>
    <div class="panel hk-out">
      <div class="hk-cell">${group("cal", L.cal)}${box("out_work_calendar", L.out_work_calendar, true)}${box("out_school_calendar", L.out_school_calendar, true)}${box("out_drive_files", L.out_drive_files, true)}</div>
      <div class="hk-cell">${group("task", L.task)}${box("out_work_tasks", L.out_work_tasks, true)}${box("out_homeroom_tasks", L.out_homeroom_tasks, true)}</div>
      <div class="hk-cell">${group("chat", L.chat)}${box("out_chat_students", L.out_chat_students, true)}${box("out_chat_parents", L.out_chat_parents, true)}</div>
      <div class="hk-cell">${box("auto_outline", L.auto_outline, false)}
      <p class="hk-note">경기도교육청 Brity messenger에서 수신한 쪽지 내용을 한 눈에 알아보기 쉽게 첨부파일 내용을 포함해서 요약·정리해요.</p></div>
    </div></div>`;
}
// The 가로줄 (some on) state of a parent box is a property, not an attribute: set after each paint.
function markHotkeyGroups() {
  document.querySelectorAll("[data-hotkey-group]").forEach((el) => { el.indeterminate = el.dataset.hotkeyMixed === "1"; });
}
// Only this block and the two picker groups are repainted (LOCK-03): the page and its [다음] stay.
function hotkeyOutPickerState() { return [...hotkeyOutUnusedFields()].sort().join("|"); }
function paintHotkeyOut(pickers = true) {
  const active = document.activeElement;
  const focus = active?.dataset?.hotkeyOut ? `[data-hotkey-out="${active.dataset.hotkeyOut}"]`
    : active?.dataset?.hotkeyGroup ? `[data-hotkey-group="${active.dataset.hotkeyGroup}"]` : "";
  const block = document.querySelector("#hotkey-out");
  if (block) replaceIfChanged(block, hotkeyOutHtml());
  if (pickers) {
    syncConnectFields();
    for (const kind of ["cal", "task"]) {
      const section = document.querySelector(`#link-group-${kind}`);
      if (section) replaceIfChanged(section, linkGroupSectionHtml(kind));
    }
  }
  markHotkeyGroups();
  if (focus) document.querySelector(focus)?.focus();
  updateTabBadges();
}
document.addEventListener("change", (event) => {
  const box = event.target;
  if (!box?.matches?.("[data-hotkey-out],[data-hotkey-group]")) return;
  if (!S.draft.bridge) S.draft.bridge = {};
  const keys = box.dataset.hotkeyGroup ? HOTKEY_OUT_GROUPS[box.dataset.hotkeyGroup].filter(hotkeyOutApplies) : [box.dataset.hotkeyOut];
  const updates = {}, before = {};
  for (const key of keys) {
    if (!HOTKEY_OUT_FIELDS.includes(key)) return;
    before[key] = hotkeyOut(key);
    updates[key] = Boolean(box.checked);
  }
  if (!keys.length) return;
  Object.assign(S.draft.bridge, updates);
  // One saved value set of its own: saved when changed and read back; the helper reads it at the next press.
  const request = beginIssueRequest(false);
  // What the picker groups were drawn from: they are repainted after the answer only when this changed.
  let drawn = "";
  Promise.resolve().then(() => {
    paintHotkeyOut();  // inside the chain: a failed paint still reaches the handlers below (OBS-10)
    drawn = hotkeyOutPickerState();
    return call("hotkey_outputs_set", updates);
  })
    .then((saved) => {
      // Only the boxes this change set: a later change of another box is not overwritten by this answer.
      for (const key of keys) if (typeof saved?.[key] === "boolean" && S.draft.bridge) S.draft.bridge[key] = saved[key];
      invalidateCardChecks("connect");
    })
    .catch((error) => {
      if (S.draft.bridge) Object.assign(S.draft.bridge, before);
      handleCaughtError(error, request);
    })
    .finally(() => {
      // The answer repaints only this block; the pickers only after a roll-back or a changed on/off.
      try { paintHotkeyOut(hotkeyOutPickerState() !== drawn); } catch (paintError) { console.error(paintError); }
    });
});
function linkSelectRow(idField, title, options, value, excludeId, savedName, phase = "ready") {
  if (hotkeyOutUnusedFields().has(idField)) {
    // Its output is off: the picker keeps its place, disabled, and asks for nothing. The saved choice
    // stays in the profile (syncConnectFields skips a disabled picker) but is not drawn as an option:
    // only a current list may name a choice (CONN-12).
    return rawRow(title, `<div class="field"><select name="${esc(idField)}" data-link-select disabled>
      <option value="">꺼 둠</option></select><span class="hint">${HOTKEY_OUT_UNUSED_NOTE}</span></div>`);
  }
  const filtered = options.filter((o) => o.id && o.id !== excludeId);
  const savedOutsideList = value && !filtered.some((o) => o.id === value);
  const rows = filtered
    .map((o) => `<option value="${esc(o.id)}" ${o.id === value ? "selected" : ""}>${esc(o.name)}</option>`)
    .join("");
  const empty = phase === "pending" ? "불러오는 중…" : phase === "failed" ? "목록 확인 필요" : "골라 주세요";
  const error = fieldError(idField);
  return rawRow(title, `<div class="field${error ? " has-error" : ""}">
    <select name="${esc(idField)}" data-link-select${phase !== "ready" ? " disabled" : ""}${error ? ' aria-invalid="true"' : ""}>
      <option value="">${empty}</option>${rows}
    </select>${savedOutsideList && phase !== "pending" ? '<p class="hint">저장된 선택은 보관하고 있어요. 현재 목록에서 확인한 뒤 연결해 주세요.</p>' : ""}${fieldNoteHtml(idField)}</div>`);
}
function linkExistingRowsHtml(kind) {
  const cal = kind === "cal";
  const p = S.draft.profile;
  const fields = cal ? CAL_LINK_FIELDS : taskLinkFields();
  const kindKey = cal ? "calendars" : "tasklists";
  const options = currentListRows(kindKey);
  // No read can run while the sign-in is unread: that is a failed list, never a list still loading.
  const phase = googleAuthCheckFailed(S.google) ? "failed"
    : S.listReads[kindKey]?.context === googleListContext() ? S.listReads[kindKey].phase : "pending";
  return fields.map(([idField, nameField, title], index) => {
    const other = fields[index === 0 ? 1 : 0];
    const excludeId = other ? (p[other[0]] || "") : "";
    return linkSelectRow(idField, title, options, p[idField] || "", excludeId, p[nameField] || "", phase);
  }).join("");
}
function linkGroupHtml(kind) {
  const cal = kind === "cal";
  const p = S.draft.profile;
  const fields = cal ? CAL_LINK_FIELDS : taskLinkFields();
  const mode = linkModes()[kind];
  const choices = cal
    ? [["existing", "기존 캘린더 연결하기"], ["new", "캘린더 새로 만들기"]]
    : [["existing", "기존 목록 연결하기"], ["new", "목록 새로 만들기"]];
  const segments = segChoice(`link-${kind}-mode`, mode, choices);
  let body;
  if (mode === "existing") {
    body = formTable(linkExistingRowsHtml(kind));
  } else {
    const unused = hotkeyOutUnusedFields();
    body = formTable(fields.map(([_idField, nameField, title]) => {
      const value = p[nameField] || NEW_LIST_DEFAULTS[nameField];
      if (unused.has(nameField)) return fieldRow(nameField, title, value, { hint: HOTKEY_OUT_UNUSED_NOTE, disabled: true });
      return fieldRow(nameField, title, value, { hint: "같은 이름이 이미 있으면 그대로 연결해요" });
    }).join(""));
  }
  const skipNote = !cal && p["담임여부"] !== "예"
    ? `<p class="sub">담임이 아니라서 조종례 전달용 목록은 건너뛰어요.</p>` : "";
  return `<div class="section-h section-head"><span>${LINK_GROUP_TITLES[cal ? "cal" : "task"]}</span></div>
    <div style="margin-bottom:10px">${segments}</div>
    <div class="google-role-fields">${body}</div>${skipNote}`;
}
const NETWORK_STATUS_POLL_MS = 3000;
const NETWORK_WAIT_SHOW_AFTER_SECONDS = 2;
let networkPollTimer = null;
function networkWaitNoticeHtml() {
  // 고정 IP 유선 설정이 남은 노트북이 Wi-Fi로 오면 Windows가 닿지 않는 유선 DNS에 먼저
  // 물어 이름마다 약 10초씩 기다린다(2026-09-05 측정 11.1초). 프로그램은 배경에서 필요한
  // 이름을 미리 찾아 두는데, 그 첫 확인이 끝나기 전에는 Google 연결이 늦어질 수 있다고
  // 알린다. 컴퓨터의 네트워크 설정은 건드리지 않는다(사용자 결정: 고정 IP·유선 우선 유지).
  const n = S.network;
  if (!n || n.state !== "warming" || (n.elapsed_seconds || 0) < NETWORK_WAIT_SHOW_AFTER_SECONDS) return "";
  return `<div class="banner warn" data-network-wait="true"><span>Google에 연결하는 데 시간이 걸리고 있어요. 현재 화면에 표시된 준비 단계를 마칠 때까지 기다려 주세요.</span></div>`;
}
function networkWaitVisible() { return networkWaitNoticeHtml() !== ""; }
function watchNetworkStatus() {
  if (networkPollTimer) { clearTimeout(networkPollTimer); networkPollTimer = null; }
  call("network_status")
    .then((status) => {
      const before = networkWaitVisible();
      S.network = status;
      const waiting = Boolean(status && status.state === "warming");
      if (waiting) networkPollTimer = setTimeout(watchNetworkStatus, NETWORK_STATUS_POLL_MS);
      // 입력 중인 화면을 3초마다 다시 그리지 않는다 — 안내가 나타나거나 사라질 때만 그린다.
      if (before !== networkWaitVisible()) render();
    })
    .catch(() => { S.network = null; });
}
// The only re-read button is the ↻ refresh: the 연결 window title bar, or the
// top right of setup step 8 (user decision 2026-09-28).
function connectionRefreshHint() {
  return `${S.mode === "wizard" ? "화면" : "연결 창"} 위쪽 [연결 상태 새로고침] 버튼(↻)을`;
}
function googleTargetCheckFailedMessage() {
  return `저장된 연결을 확인하지 못했어요. 선택은 그대로 두었어요. ${connectionRefreshHint()} 눌러 주세요.`;
}
function listsErrorNoticeHtml() {
  // Failure is never an empty list (C1, C2): the rows keep their 목록 확인 필요 placeholder.
  if (S.listsPermissionMissing) {
    return `<div class="banner warn"><span>${esc(GRANT_MISSING_TEXT)}</span><button class="btn-tonal" data-action="reauthorize-google" data-busy-text="진행 중…">권한 다시 승인</button></div>`;
  }
  if (!S.listsError && !googleAuthCheckFailed(S.google)) return "";
  return `<div class="banner muted"><span>목록을 불러오지 못했어요. ${connectionRefreshHint()} 눌러 목록을 다시 불러와 주세요.</span></div>`;
}

/* ---------- 연결 세 탭 — 이름은 짧게, 설명은 아랫줄로 ----------
   전에는 이름 자리에 서비스 나열을 통째로 넣어 12.5px 한 줄에 셋을 늘어놓았고,
   자리가 모자라 끝이 잘렸다 (사용자 결정 2026-07-30). */
// CONNECT-AI-TAB-01 (owner 2026-12-03): AI 연결 is its own tab before Brity 메신저, so the teacher picks the AI
// right after step 7 installed the AI programs.
const CONNECT_TABS = [
  { tab: "ai", title: "AI 연결", detail: "AI · 모델 · 로그인" },
  { tab: "messenger", title: "Brity 메신저", detail: "Calendar · Tasks" },
  { tab: "attendance", title: "출결", detail: "Tasks · Google Chat" },
];
function tabProblemCount(tab) {
  return checkSummary(checksForTab(tab)).bad;
}
function connectTabsHtml() {
  const buttons = CONNECT_TABS.map((entry) => {
    const active = S.connectTab === entry.tab ? " active" : "";
    const count = tabProblemCount(entry.tab);
    const countHtml = `<span class="tab-count" data-tab-count="${entry.tab}"${count ? "" : ' style="display:none"'}>${count || ""}</span>`;
    const detail = entry.tab === "attendance" && !attendanceUiEnabled() ? "곧 제공" : entry.detail;
    return `<button class="connect-tab${active}" data-action="connect-tab" data-tab="${entry.tab}">
      <b class="tab-title">${esc(entry.title)}${countHtml}</b>
      <small class="tab-detail">${esc(detail)}</small></button>`;
  }).join("");
  return `<div class="connect-tabs">${buttons}</div>`;
}
function messengerTabHtml() {
  // stepConnect (the only caller) has already returned for a signed-out, unusable or unapproved account.
  const listProgress = S.linkLoading
    ? `<p class="sub">목록을 다시 확인하고 있어요</p>` : "";
  const unread = googleAuthCheckFailed(S.google) && S.google.server_unreachable
    ? `<div class="banner muted"><span>${SERVER_UNREACHABLE_TEXT}</span></div>` : "";
  return `<div class="attendance-head"><div>
      <h2>메신저 내용을 어디에 등록할지 정해요</h2>
    </div></div>
    ${listProgress}
    ${unread}
    ${listsErrorNoticeHtml()}
    <div class="connect-section">${hotkeyOutHtml()}</div>
    ${linkGroupSectionHtml("cal")}
    ${linkGroupSectionHtml("task")}`;
}
// CONNECT-AI-TAB-01: the whole AI 연결 section (구독 결제한 AI 선택, AI 모델, AI 추론 강도, 로그인, 자동 업데이트), moved
// unchanged from the Brity 메신저 tab.
function aiTabHtml() {
  return `<div class="connect-section">${geminiSectionHtml(S.draft.bridge)}</div>`;
}
function linkGroupSectionHtml(kind) {
  return `<div class="connect-section" id="link-group-${kind}">${linkGroupHtml(kind)}</div>`;
}
let chatStatusReadVersion = 0;
let chatSpacesReadVersion = 0;
let chatStatusPending = null;
let chatSpacesPending = null;
function chatReadContext() {
  // The account and workbook own these results; opening another screen does not.
  return JSON.stringify([googleContextVersion, googleLoginEpoch, accountUiEpoch, verifiedGoogleAccount(S.google),
    S.attendance?.spreadsheet_id || S.attendance?.spreadsheet_url || S.attendance?.connection_code || "",
    S.attendance?.account || "", S.attendance?.attendance_scope?.subjectKey || "",
    S.attendance?.attendance_scope?.currentSchoolYear || "", S.attendance?.attendance_scope?.generation || 0]);
}
function chatStatusReading() {
  return Boolean(chatStatusPending?.active && chatStatusPending.context === chatReadContext()
    && chatStatusPending.version === chatStatusReadVersion);
}
function chatStatusAwaitingRead() {
  // refreshConnectionStatus reads Chat only after the Calendar/Tasks lists: until then an unread status is pending, not a warning.
  return chatStatusReading() || (connectionRefreshActive()
    && (S.chatStatusContext !== chatReadContext() || !S.chatStatus || S.chatStatus === "loading"));
}
function classRoomReadiness() {
  if (!isHomeroomTeacher()) return "not-applicable";
  if (!isGoogleReady(S.google)) return "account-required";
  const year = currentClassYear(), read = S.classChat;
  if (year?.phase === "pending" || classChatPending?.context === classChatContext()
      || (connectionRefreshActive() && (!read || read.context !== classChatContext()))) return "loading";
  if (!year || year.phase !== "ready" || year.stale) return "unverified";
  if (!read || read.context !== classChatContext()) return "unverified";
  if (read.phase !== "ready" || read.value?.connected == null) return "read-failed";
  if (read.value.connected !== true) return "account-required";
  const group = read.value.groupState;
  if (group === "ready" && read.value.classSpace?.name) return "ready";
  return ["not-selected", "missing"].includes(group) ? group : "read-failed";
}
let classChatPending = null;
function classChatContext() {
  const answer = currentClassYear()?.answer;
  return JSON.stringify([googleListContext(), answer?.year || null, answer?.revision ?? null,
    answer?.yearDoc?.revision ?? null, answer?.yearDoc?.version ?? null, answer?.yearDoc?.classSpace?.name || ""]);
}
function loadClassChat(force = false) {
  const year = currentClassYear()?.answer?.year, context = classChatContext();
  if (!isGoogleReady(S.google) || !isHomeroomTeacher() || currentClassYear()?.phase !== "ready" || !Number.isInteger(year)) return Promise.resolve();
  if (classChatPending?.context === context) return classChatPending.promise;
  if (!force && S.classChat?.context === context) return Promise.resolve();
  const entry = {context, promise:null};
  classChatPending = entry;
  entry.promise = (async () => {
    try {
      paintClassChat();
      const reply = await dataCall("/v1/data/chat/status", {year});
      if (context !== classChatContext() || classChatPending !== entry) return;
      S.classChat = {context, phase:reply?.status === 200 && reply.body?.year === year ? "ready" : "failed", value:reply?.body};
    } catch (error) {
      if (context !== classChatContext() || classChatPending !== entry) return;
      if (!(error instanceof StaleAccountResponse)) console.error(error);
      S.classChat = {context, phase:"failed"};
    } finally {
      if (classChatPending === entry) classChatPending = null;
      if (context === classChatContext()) paintClassChat();
    }
  })();
  return entry.promise;
}
async function readClassChat(year) {
  const context = classChatContext();
  if (year !== currentClassYear()?.answer?.year) return {status:0};
  await loadClassChat(true);
  const read = S.classChat;
  return context === classChatContext() && read?.context === context && read.phase === "ready"
    ? {status:200, body:read.value} : {status:0};
}
const classChatObservers = new Set();
function watchClassChat(year, notify) {
  const observer = {account:googleListContext(), year, notify};
  classChatObservers.add(observer);
  return () => classChatObservers.delete(observer);
}
function paintClassChat() {
  const context = classChatContext(), read = S.classChat;
  const value = classChatPending?.context === context ? undefined
    : read?.context === context && read.phase === "ready" ? read.value : null;
  for (const observer of classChatObservers) {
    if (observer.account === googleListContext() && observer.year === currentClassYear()?.answer?.year) {
      try { observer.notify(value); } catch (error) { reportBackgroundFailure(error); }
    }
  }
  // Updating a summary must preserve the open connection form and its mounted card.
  const home = document.querySelector("#app > .body");
  if (home) home.outerHTML = homeHtml(S.mode !== "home");
}
function classRoomReadinessMessage(state = classRoomReadiness()) {
  return {
    ready: "학급 단체톡 연결을 확인했어요.",
    "account-required": "Google Chat의 연결과 권한을 확인해 주세요.",
    unverified: "학급 단체톡 연결을 아직 확인하지 못했어요.",
    loading: "학급 단체톡 연결을 확인하고 있어요.",
    "read-failed": "학급 단체톡 연결을 읽지 못했어요. 기존 학급 단체톡 선택은 그대로예요.",
    // Name the button this screen actually shows (C11).
    "not-selected": "출결 탭의 [환영 인사 보내면서 Google Chat 대화 상대로 연결하기]로 학급 단체톡을 만들어 주세요.",
    missing: "저장된 학급 단체톡을 Google Chat에서 찾지 못했어요. 출결 탭의 [환영 인사 보내면서 Google Chat 대화 상대로 연결하기]로 다시 만들어 주세요.",
  }[state] || "";
}
function loadChatStatus(force, renderResult = true) {
  if (S.chatStatusContext !== chatReadContext()) S.chatStatus = null;
  // A read whose version was bumped by another action is not this screen's read any more:
  // returning its promise left Chat on "아직 확인하지 못했어요" forever (CLASS-GROUP-01, 2026-11-02).
  const livePending = chatStatusPending?.active && chatStatusPending.context === chatReadContext()
    && chatStatusPending.version === chatStatusReadVersion;
  if (livePending) return chatStatusPending.promise;
  if (!force && S.chatStatus != null && S.chatStatus !== "loading") return chatStatusPending?.context === chatReadContext() ? chatStatusPending.promise : undefined;
  if (S.chatStatus == null) S.chatStatus = "loading";
  const context = S.chatStatusContext = chatReadContext();
  const version = ++chatStatusReadVersion;
  const current = () => version === chatStatusReadVersion && context === chatReadContext();
  const request = beginIssueRequest(true);
  // A dropped read still ends its own pending mark, so the next read really starts.
  const settleDropped = () => {
    if (chatStatusPending?.version === version) chatStatusPending.active = false;
    if (S.chatStatus === "loading" && context === chatReadContext()) S.chatStatus = null;
  };
  const promise = call("attendance_chat_status")
    .then((data) => {
      if (!current()) { settleDropped(); return; }
      chatStatusPending.active = false;
      S.chatStatus = data?.read_failed || typeof data?.connected !== "boolean"
        ? { ...(typeof S.chatStatus === "object" ? S.chatStatus : {}), connected: null, read_failed: true }
        : data;
      if (!S.chatStatus.read_failed) clearResolvedReadIssue("attendance_chat_status");
      if (renderResult) render();
      return data;
    })
    .catch((error) => {
      if (!current()) { settleDropped(); return; }
      chatStatusPending.active = false;
      S.chatStatus = { ...(typeof S.chatStatus === "object" ? S.chatStatus : {}), connected: null, read_failed: true };
      if (ownsIssueRequest(request) && showProblemIssue(error, request, paintSettingsReadiness)) return;
      if (renderResult) render();
    });
  chatStatusPending = { context, version, promise, active: true };
  return promise;
}
/* ---------- 학생 Google Chat 연결 (CLASS-GROUP-01) ----------
   P3 connects this row and its dialogs to the new Chat routes. In P2 nothing renders them. */
function isClassSpaceIssue(issue) {
  return issue && ["attendance_chat_create_space", "attendance_chat_set_space", "attendance_chat_spaces"].includes(issue.operation)
    && (issue.actions || []).every(action => action.key === "chat-space-list");
}
function loadChatSpaces(force = false, renderResult = true) {
  const context = chatReadContext();
  if (S.chatSpacesContext !== context) {
    S.chatSpaces = undefined;
    S.chatSpaceName = undefined;
    S.chatSpacesLoading = false;
  }
  if (S.chatSpacesLoading) return chatSpacesPending?.context === context ? chatSpacesPending.promise : undefined;
  if (!force && S.chatSpaces !== undefined) return;
  // Saved room identity lives in chatStatus; only current rows are selectable.
  S.chatSpaces = null;
  S.chatSpacesLoading = true;
  S.chatSpacesError = false;
  S.chatSpacesContext = context;
  const version = ++chatSpacesReadVersion;
  const ownsRoomRead = () => version === chatSpacesReadVersion && context === chatReadContext();
  const request = beginIssueRequest(true);
  const promise = call("attendance_chat_spaces")
    .then((rows) => {
      if (!ownsRoomRead()) return;
      if (!Array.isArray(rows)) throw new Error("방 목록 응답을 확인하지 못했어요.");
      S.chatSpaces = rows;
      S.chatSpacesLoading = false;
      clearResolvedReadIssue("attendance_chat_spaces");
      if (renderResult) render();
    })
    .catch((error) => {
      if (!ownsRoomRead()) return;
      S.chatSpaces = [];
      S.chatSpacesLoading = false;
      S.chatSpacesError = true;
      if (ownsIssueRequest(request) && showProblemIssue(error, request, paintSettingsReadiness)) return;
      if (renderResult) render();
    });
  chatSpacesPending = { context, promise };
  return promise;
}

// One row "학생 Google Chat 연결" (2026-11-02 user decision, CLASS-GROUP-01): the class group
// chat and the 1:1 greetings together. Grey while checking, orange while the teacher has
// something to do, green only when the room, its greeting and every 1:1 greeting are done.
function studentChatRowState(a) {
  const state = classRoomReadiness();
  const waiting = false;
  const roomReading = state === "loading" || (state === "unverified" && S.attendanceLoading);
  const ready = studentConnectReady(a);
  if (ready && S.connectTab === "attendance" && !S.classChatStart && !connectionRefreshActive()
      && studentConnect?.context !== chatReadContext()) loadStudentConnect(false);
  const d = ready && studentConnect?.context === chatReadContext() && studentConnect.state === "ready" ? studentConnect : null;
  const roomReady = state === "ready";
  const roomMissing = ["not-selected", "missing"].includes(state);
  const cs = S.chatStatus && typeof S.chatStatus === "object" ? S.chatStatus : {};
  const greet = d && roomReady && d.class_greeting?.space === String(cs.class_space_id || "") ? d.class_greeting.state : "";
  const groupNeeded = roomMissing || (roomReady && !["sent", "unknown", "pending"].includes(greet));
  const fresh = d ? d.targets.filter(row => !row.failed && !row.fixed) : [];
  const unknown = d ? [...(greet === "unknown" ? [{ key: "__class__", label: "학급 단체톡 인사" }] : []), ...d.unknown] : [];
  return { state, waiting, roomReading, ready, d, roomReady, roomMissing, greet, groupNeeded, fresh, unknown,
    studentReading: ready && (!studentConnect || studentConnect.context !== chatReadContext() || studentConnect.state === "loading"),
    readFailed: ready && studentConnect?.context === chatReadContext() && studentConnect.state === "unavailable" };
}
/* 학생과 Chat 처음 연결하기 (2026-10-29). Optional: never a wizard gate, never counted in
   effectiveChecks. Strings come from the bsv-korean-output-quality receipts. */
const SCC = {
  notConnected: "학생마다 짧은 인사를 한 번 보내 1:1 채팅을 열어요. 그다음부터 출결 서류 안내가 이 채팅으로 학생에게 가요.",
  precondition: "학생·학부모 명단과 Google Chat을 연결하면 학생과 연결할 수 있어요.",
  inProgress: (done, total) => `학생에게 인사를 보내고 있어요. (${done}/${total}명)`,
  partial: (failed) => `아직 연결되지 않은 학생이 ${failed}명 있어요. 학생·학부모 명단에서 이 학생들의 이메일을 확인한 뒤 이 학생들만 다시 연결해 주세요.`,
  unknown: (n) => `${n}명은 인사가 전달됐는지 확인하지 못했어요. 다시 보내지 말고 Google Chat에서 학생이 받았는지 확인해 주세요.`,
  newStudents: (n) => `학생·학부모 명단에 학생 ${n}명이 새로 추가됐어요. 새로 추가된 학생만 연결해 주세요.`,
  done: (total) => `학생 ${total}명 모두 연결됐어요.`,
  previewTitle: "보낼 인사말",
  previewHint: "보내기 전에 인사말을 고칠 수 있어요. 이미 연결된 학생에게는 다시 보내지 않아요.",
  recipients: (n) => `받는 학생 ${n}명`,
  noEmail: "학생·학부모 명단에 이 학생의 Google 이메일이 없어 인사를 보내지 않아요.",
  resultTitle: "인사 보내기 결과",
  resultSummary: (sent, failed) => `${sent}명에게 보냈어요. ${failed}명에게는 보내지 못했어요.`,
  resultUnknown: "인사가 전달됐는지 확인하지 못했어요. 다시 보내지 말고 Google Chat에서 학생이 받았는지 확인해 주세요.",
  confirm: (n) => `학생 ${n}명에게 환영 인사를 보내 Chat을 연결할까요?`,
  irreversible: "보낸 메시지는 되돌릴 수 없어요.",
  readFailed: "학생 연결 상태를 읽지 못했어요.",
};
let studentConnect = null;
let studentConnectVersion = 0;
function studentConnectReady(a) {
  return a.state === "ready" && !S.attendanceLoading && !S.attendanceReadFailed && S.chatStatusContext === chatReadContext()
    && S.chatStatus && typeof S.chatStatus === "object" && S.chatStatus.connected === true;
}
function loadStudentConnect(force) {
  const context = chatReadContext();
  if (!force && studentConnect?.context === context) return studentConnect.promise;
  const version = ++studentConnectVersion;
  const entry = studentConnect = { context, state: "loading", promise: null };
  entry.promise = call("student_chat_connect_status").then(data => {
    if (version !== studentConnectVersion || context !== chatReadContext()) return;
    studentConnect = { ...data, context, state: data?.state === "ready" ? "ready" : "unavailable", promise: entry.promise };
  }).catch(error => {
    console.error(error);
    if (version === studentConnectVersion && context === chatReadContext()) studentConnect = { context, state: "unavailable", promise: entry.promise };
  }).finally(() => { if (context === chatReadContext()) render(); });
  return entry.promise;
}
function studentChatConnectDialogHtml() {
  const dlg = S.studentConnectDialog;
  if (!dlg || dlg.kind !== "unknown") return "";
  const body = `<h3>결과를 확인하지 못한 메시지</h3><p>${esc(SCC.resultUnknown)}</p>
      <ul class="student-chat-list">${dlg.rows.map(row => `<li><span>${esc(row.label)}</span>
        <span class="chat-space-reload-status"><button class="btn-tonal" data-action="student-chat-received" data-key="${esc(row.key)}">받았어요</button>
        <button class="btn-tonal" data-action="student-chat-not-received" data-key="${esc(row.key)}">받지 못했어요 · 다시 보낼 목록에 넣기</button></span></li>`).join("")}</ul>`;
  return `<div class="attendance-update-dialog-overlay"><section class="attendance-update-dialog attendance-selection-dialog student-chat-dialog" role="dialog" aria-modal="true">
    ${body}<div class="attendance-update-dialog-actions"><button class="btn" data-action="student-chat-dialog-close">닫기</button></div></section></div>`;
}
bindActions({
  "student-chat-open": () => call("open_attendance_chat"),
  "student-chat-recheck": () => loadStudentConnect(true),
  "student-chat-dialog-close": () => { S.studentConnectDialog = null; render(); },
  "student-chat-unknown": () => {
    const a = S.attendance || {};
    const r = studentChatRowState(a);
    if (!r.unknown.length) return;
    S.studentConnectDialog = { kind: "unknown", context: chatReadContext(), rows: r.unknown };
    render();
  },
  "student-chat-received": (el) => resolveStudentConnect(el.dataset.key, true),
  "student-chat-not-received": (el) => resolveStudentConnect(el.dataset.key, false),
});
async function resolveStudentConnect(key, received) {
  const dlg = S.studentConnectDialog;
  if (!dlg || dlg.kind !== "unknown" || dlg.context !== chatReadContext()) return;
  await call("student_chat_connect_resolve", key, received);
  dlg.rows = dlg.rows.filter(row => row.key !== key);
  if (!dlg.rows.length) S.studentConnectDialog = null;
  await loadStudentConnect(true);
}
// Roster editor outline for rejected emails: pulse, then a steady outline until the email changes.
function rosterEmailFixActive(row) {
  const fix = S.rosterEmailFix;
  if (!fix) return false;
  const label = `${String(row[0] || "").trim()}${String(row[1] || "").trim()}`;
  if (!fix.labels.has(label)) return false;
  if (!fix.originals) return true;
  return !(label in fix.originals) || String(row[2] || "").trim() === fix.originals[label];
}
function rosterEmailFixAfterPaint() {
  const fix = S.rosterEmailFix;
  if (!fix || !S.rosterEditor?.rows) return;
  if (!fix.originals) {
    fix.originals = {};
    S.rosterEditor.rows.forEach(row => {
      const label = `${String(row[0] || "").trim()}${String(row[1] || "").trim()}`;
      if (fix.labels.has(label)) fix.originals[label] = String(row[2] || "").trim();
    });
  }
  if (!fix.focusPending) return;
  const first = document.querySelector(".roster-email-fix");
  if (!first) return;
  fix.focusPending = false;
  first.scrollIntoView({ block: "center" });
  first.focus({ preventScroll: true });
}
document.addEventListener("input", event => {
  const key = event.target.dataset?.rosterCell;
  if (!key || !S.rosterEmailFix || !S.rosterEditor) return;
  const [row, column] = key.split(":").map(Number);
  if (column !== 2) return;
  event.target.classList.toggle("roster-email-fix", rosterEmailFixActive(S.rosterEditor.rows[row] || []));
});

function attendanceViewKind() {
  // Explicit navigation context, independent of cloud setup completion.
  return S.mode === "wizard" ? "installation" : "management";
}
function hasCurrentFinalIssue(operations, states = ["failed", "needs_user"]) {
  if (problemIssueOwner !== screenKey() || !states.includes(S.problemIssue?.state)) return false;
  return operations.includes(String(S.problemIssue.operation || ""));
}
function openAttendancePictureGuide(kind) { return call("open_picture_guide", kind); }
bindActions({
  "google-login-guide": () => openAttendancePictureGuide("login"),
});
function attendanceComingSoonHtml() {
  return `<div class="attendance-head"><div>
    <h2>출결</h2>
    <p>출결 기능은 준비 중이며 곧 제공됩니다.</p>
  </div></div>`;
}
/* ---------- the year read, and step 8's `Google Tasks 목록` row ----------
   One /v1/data/read (MAIN §7.1) is shared by the Home tile, this tab and the attendance window's
   first paint. MAIN §7.14 names three rows for this tab: `결석신고서 서식` arrives with P4 and
   `학생 Google Chat 연결` with P3, so until then only the Tasks row is here. */
const STALE_TEXT = "다른 컴퓨터에서 먼저 바뀌어 저장하지 않고 다시 읽었어요. 바뀐 내용을 확인한 뒤 다시 해 주세요.";
function attendanceUnknownText() {
  return `저장됐는지 확인하지 못했어요. 서버에 연결되면 ${connectionRefreshHint()} 눌러 확인해 주세요.`;
}
function dataFailureText(reply) {
  const code = String(reply?.body?.error || "");
  if (reply?.status === 401) return SESSION_ENDED_TEXT;
  if (code === "GOOGLE_PERMISSION_REQUIRED") return GRANT_MISSING_TEXT;
  if (code === "STALE") return STALE_TEXT;
  if (reply?.body?.message) return String(reply.body.message);
  if (!reply?.status || reply.status >= 500) return SERVER_UNREACHABLE_TEXT;
  return "저장하지 못했어요. 잠시 뒤 다시 해 주세요.";
}
let classYearVersion = 0;
let classYearPending = null;
// A read in flight when the roster was written answers from before the write, with no students. Drop it, and the share of it, so the next read is a new one (OBS-05).
function dropClassYearRead() {
  classYearVersion += 1;
  classYearPending = null;
}
function currentClassYear() {
  return S.classYear?.context === googleListContext() ? S.classYear : null;
}
function loadClassYear(force = false) {
  const context = googleListContext();
  if (!isGoogleReady(S.google)) return Promise.resolve(null);
  // The same read is shared, never started twice (OBS-05).
  if (classYearPending?.context === context) return classYearPending.promise;
  const held = currentClassYear();
  if (!force && held) return Promise.resolve(held);
  const version = ++classYearVersion;
  // A new read shows grey, never the last result as if it were current (C6, C8).
  S.classYear = { context, phase: "pending", answer: held?.answer || null, pendingWrite: held?.pendingWrite || null, notice: held?.notice || "",
    permissionMissing: held?.permissionMissing || false, taskState: "pending" };
  const current = () => version === classYearVersion && context === googleListContext();
  const pending = { context, promise: null };
  pending.promise = (async () => {
    try {
      const reply = await dataCall("/v1/data/read", {});
      if (!current()) return null;
      if (reply?.status === 200 && reply.body?.complete === true) {
        adoptClassYearAnswer(reply.body, context);
        loadClassChat(true).catch(reportBackgroundFailure);
        await checkClassTaskList(context);
      } else {
        S.classYear = { ...S.classYear, phase: "failed", detail: dataFailureText(reply) };
      }
    } catch (error) {
      if (error instanceof StaleAccountResponse || !current()) return null;
      console.error(error);
      S.classYear = { ...S.classYear, phase: "failed", detail: "확인하지 못했어요" };
    } finally {
      if (classYearPending === pending) classYearPending = null;
      if (current()) paintClassYear();
    }
    return S.classYear;
  })();
  classYearPending = pending;
  paintClassYear();
  return pending.promise;
}
function adoptClassYearAnswer(answer, context = googleListContext()) {
  const held = S.classYear?.context === context ? S.classYear : null;
  // A card read started before a confirmed settings write can finish afterward.
  // Complete the read without replacing that newer snapshot with the old version.
  if (Number.isInteger(held?.answer?.year) && held.answer.year === answer.year && Number.isInteger(held.answer.yearDoc?.version)
      && Number.isInteger(answer.yearDoc?.version) && answer.yearDoc.version < held.answer.yearDoc.version) answer = held.answer;
  S.classYear = { context, phase: "ready", answer, taskState: held?.answer?.yearDoc?.taskListId === answer.yearDoc?.taskListId ? held?.taskState : "",
    pendingWrite: held?.pendingWrite || null, notice: held?.notice || "", permissionMissing: held?.permissionMissing || false, stale: false };
}
// The saved list must open now: an old answer is not a current green (C6, C8).
async function checkClassTaskList(context) {
  const id = currentClassYear()?.answer?.yearDoc?.taskListId;
  if (!id) return;
  let state = "check_failed";
  try {
    const statuses = await call("google_target_statuses", { "담임안내Tasks목록ID": id });
    state = statuses?.["담임안내Tasks목록ID"]?.state || "check_failed";
  } catch (error) {
    if (error instanceof StaleAccountResponse) return;
    console.error(error);
  }
  if (context === googleListContext() && S.classYear?.context === context) S.classYear = { ...S.classYear, taskState: state };
}
// Only the row or tile that shows it changes: a background answer must not replace a form or
// a button under a click in progress (LOCK-01, LOCK-02).
function paintClassYear() {
  if (S.banner?.topic === "attendance-gate" && attendanceWizardGateOpen()) { S.banner = null; render(); return; }
  paintAttendanceTile();
  paintConnectionRefreshButton();
  const row = document.querySelector("#class-task-row");
  if (row && S.connectTab === "attendance") replaceIfChanged(row, classTaskRowHtml());
  if (S.mode === "wizard" && S.step === 8) {
    const next = document.querySelector('.foot [data-action="go-next"]');
    if (next && !hasPendingWizardNext()) next.disabled = S.connectTab === "attendance" && !attendanceWizardGateOpen();
    paintGateWhy();
  }
}
const classTaskField = "담임안내Tasks목록ID";
function classTaskRowHtml() {
  const year = currentClassYear();
  const chosen = String(S.draft.profile[classTaskField] || "").trim();
  const doc = year?.answer?.yearDoc || null;
  const linked = String(doc?.taskListId || "");
  const name = String(doc?.taskListTitle || S.draft.profile["담임안내Tasks목록이름"] || "");
  const unread = googleAuthCheckFailed(S.google);
  let tone = "muted", status = "확인 중…", button = "", note = "";
  if (S.classTaskSaving) status = "연결 중…";
  else if (unread) { status = "확인하지 못했어요"; note = S.google.server_unreachable ? SERVER_UNREACHABLE_TEXT : ""; }
  else if (!year || year.phase === "pending") status = "확인 중…";
  else if (year.pendingWrite) { tone = "warn"; status = "확인 필요"; note = attendanceUnknownText(); }
  else if (year.phase === "failed") { status = "확인하지 못했어요"; note = year.detail || ""; }
  else if (year.taskState === "pending") status = "확인 중…";
  else if (linked && (!chosen || linked === chosen) && year.taskState === "ready") { tone = "ok"; status = "연결됨"; }
  else if (linked && (!chosen || linked === chosen) && year.taskState !== "unavailable") { status = "확인하지 못했어요"; note = googleTargetCheckFailedMessage(); }
  else {
    tone = "warn"; status = "연결 필요";
    if (chosen) button = `<button class="btn-tonal" data-action="class-task-link">연결</button>`;
    else note = "Brity 메신저 탭에서 조종례 전달 Tasks 목록을 골라 주세요.";
    if (linked && year.taskState === "unavailable" && (!chosen || linked === chosen)) note = "저장된 할 일 목록을 사용할 수 없어요. 접근 권한을 확인하거나 다른 목록을 골라 주세요.";
  }
  const notice = year?.notice && !year.pendingWrite ? `<p class="hint attendance-chat-action-hint">${esc(year.notice)}</p>` : "";
  const grant = year?.permissionMissing
    ? `<button class="btn-tonal" data-action="reauthorize-google" data-busy-text="진행 중…">권한 다시 승인</button>` : "";
  return `<div class="svc-group" id="class-task-row" data-service="tasks">
    <div class="attendance-service">
      <img class="service-logo" src="assets/google-tasks.svg" alt="Google Tasks 로고">
      <span class="nameblock"><b>Google Tasks 목록</b><small>${esc(name || "조종례시 출결서류 미제출 안내")}</small></span>
      <span class="svc-acts">${button}${grant}</span>
      <span class="svc-status ${tone}">${esc(status)}</span>
    </div>${note ? `<p class="hint attendance-chat-action-hint">${esc(note)}</p>` : ""}${notice}</div>`;
}
let wizardAttendanceEntered = false;
function attendanceTabHtml() {
  if (!isHomeroomTeacher()) {
    return `<div class="attendance-head"><div><h2>출결</h2><p>담임을 맡지 않아 이 단계는 사용하지 않아요.</p></div></div>`;
  }
  const year = currentClassYear();
  const unchecked = year?.phase === "ready" && year.answer?.yearDoc?.taskListId && !year.taskState;
  // One forced read per entry to step 8's tab, shared when one is already running (OBS-05); a repaint does not read again. The gate then never judges from an earlier step's read.
  const entry = S.mode === "wizard" && S.step === 8 && !wizardAttendanceEntered && isGoogleReady(S.google);
  if (entry) wizardAttendanceEntered = true;
  if (entry || (!connectionRefreshActive() && isGoogleReady(S.google) && (!year || unchecked))) loadClassYear(true);
  const account = S.google?.user ? `<span class="account-chip">${esc(S.google.user)}</span>` : "";
  return `<div class="attendance-head"><div><h2>출결 업무에 필요한 Google 항목</h2></div>
      <span class="attendance-head-right">${account}</span></div>
    ${classTaskRowHtml()}${S.mode === "edit" || (S.mode === "wizard" && S.step === 8) ? `<div id="attendance-card"></div>` : ""}`;
}
// One press, one request ID. A lost answer keeps the ID and locks the row until ↻ (G4).
async function sendClassTaskList(body) {
  const context = googleListContext();
  S.classTaskSaving = true;
  try {
    paintClassYear();
    const reply = await dataCall("/v1/data/settings", body);
    if (context !== googleListContext()) return;
    if (reply?.unknown) {
      S.classYear = { ...S.classYear, phase: "ready", pendingWrite: body, notice: "" };
      return;
    }
    S.classYear = { ...S.classYear, pendingWrite: null, permissionMissing: false,
      notice: reply?.status === 200 ? "" : classTaskFailureText(reply) };
    if (reply?.body?.error === "GOOGLE_PERMISSION_REQUIRED") S.classYear.permissionMissing = true;
  } finally {
    S.classTaskSaving = false;
    // A read that started before this write cannot show its result.
    if (classYearPending) await classYearPending.promise;
    if (context === googleListContext()) await loadClassYear(true);
  }
}
function classTaskFailureText(reply) {
  const code = String(reply?.body?.error || "");
  if (code === "TARGET_UNAVAILABLE") return "저장된 할 일 목록을 사용할 수 없어요. 접근 권한을 확인하거나 다른 목록을 골라 주세요.";
  if (code === "GOOGLE_LIST_UNAVAILABLE") return "목록을 불러오지 못했어요";
  return dataFailureText(reply);
}
bindActions({
  "class-task-link": async () => {
    let year = currentClassYear();
    const chosen = String(S.draft.profile[classTaskField] || "").trim();
    if (!chosen || S.classTaskSaving || year?.pendingWrite) return;
    if (!year?.answer?.yearDoc) {
      // The year can be missing here after 담임 여부 changed: it is made once, then read.
      const problem = await ensureYearForProfile();
      if (problem) { setBanner("warn", problem); return; }
      await loadClassYear(true);
      year = currentClassYear();
      if (!year?.answer?.yearDoc) return;
    }
    await sendClassTaskList({ requestId: newRequestId(), version: year.answer.yearDoc.version, taskListId: chosen });
  },
});
// ↻ first replays a locked request once with the same ID, then reads (G4).
async function refreshClassYear() {
  const held = currentClassYear();
  if (held?.pendingWrite) { await sendClassTaskList(held.pendingWrite); return; }
  await loadClassYear(true);
}
bindActions({
  "connect-tab": (el) => {
    if (attendanceCardMount && !attendanceCardMount.canLeave()) return;
    const tab = el.dataset.tab;
    if (S.connectTab === tab) return;
    if ((editingCard() === "connect" || S.mode === "wizard") && S.connectTab !== "attendance") syncConnectFields();
    S.banner = null;  // 이전 탭의 안내 배너(게이트 포함)가 새 탭까지 따라가지 않는다 (검토 C2)
    S.connectTab = tab;
    render();
  },
  "update-check": async (_el, request) => {
    const update = await call("get_update_info");
    if (!ownsIssueRequest(request)) return;
    S.updateInfo = update && update.available ? update : null;
    S.updateCheck = update && update.status ? update.status : "failed";
    render();
  },
  "update-now": async (_el, request) => {
    if (S.updating) return;  // 다운로드 중 재클릭 방지
    if (!S.updateInfo || !S.updateInfo.available) { showToast("먼저 업데이트를 확인해 주세요"); return; }
    const exactOffer = S.updateInfo;
    S.updating = true; render();
    try {
      // 화면이 이미 아는 주소를 넘겨 재조회 없이 받는다(통신 깜빡임 오안내 방지).
      const result = await call("start_update", exactOffer.url, exactOffer.latest, exactOffer.sha256);
      if (!result.started) throw new Error(result.reason || "업데이트를 시작하지 못했어요.");
      setTimeout(() => { call("quit_app").catch(() => {}); }, 300);
      if (ownsIssueRequest(request)) showToast("설치 파일을 확인했어요. 설치 창을 열게요.");
    } catch (error) {
      S.updating = false;
      if (ownsIssueRequest(request)) render();
      throw error;
    }
  },
  // [환영 인사 보내면서 Google Chat 대화 상대로 연결하기] (2026-10-30, CLASS-GROUP-01): one dialog with the 1:1 greeting
  // and the group greeting side by side. The send button creates the group chat, sends the
  // group greeting once and the 1:1 greeting once per student; nothing is resent on its own (C7).
  // [환영 인사 보내면서 Google Chat 대화 상대로 연결하기] (CLASS-GROUP-01): the dialog shows only the panes still
  // needed (2026-11-02): the group pane while the room or its greeting is missing, the 1:1 pane
  // while some students were never greeted. Nothing is resent on its own (C7).
  "class-space-group-create": async () => {
    if (S.classGroupCreating || S.classSpaceSaving || S.classChatStart) return;
    if (!(await closeWindow(true))) return;
    attendanceChatSetupPending = true;
    openAttendanceWindow("chat");   // WIN-SPLIT-01: every Google Chat dialog opens in the Google Chat 보내기 window
  },
  "class-space-reload": async () => {
    S.spaceCreate = null;
    const status = loadChatStatus(true, false);
    const reading = loadChatSpaces(true);
    render();
    await Promise.all([status, reading]);
    render();
  },
});
function syncConnectFields() {
  const p = S.draft.profile;
  const nameById = {
    cal: Object.fromEntries(currentListRows("calendars").map((o) => [o.id, o.name])),
    task: Object.fromEntries(currentListRows("tasklists").map((o) => [o.id, o.name])),
  };
  for (const [kind, fields] of [["cal", CAL_LINK_FIELDS], ["task", taskLinkFields()]]) {
    const known = currentListRows(kind === "cal" ? "calendars" : "tasklists");
    for (const [idField, nameField] of fields) {
      const select = document.querySelector(`select[name="${idField}"]`);
      if (select) {
        // 토큰이 풀려 목록을 못 불러온 동안에는, 비어 보이는 select가
        // 이미 골라 둔 값을 지우지 않게 한다.
        if (select.disabled || (!select.value && p[idField] && !known.some(row => row.id === p[idField]))) continue;
        if (select.value && !known.some(row => row.id === select.value)) continue;
        const chosenName = nameById[kind][select.value];
        p[idField] = select.value;
        if (chosenName !== undefined) p[nameField] = chosenName;
        else if (!select.value) p[nameField] = "";
        // (목록 밖 저장값이 그대로 선택돼 있으면 기존 이름을 유지한다)
        continue;
      }
      const input = document.querySelector(`input[name="${nameField}"]`);
      if (input) p[nameField] = input.value.trim();
    }
  }
  syncGeminiDraft();
}
document.addEventListener("change", (event) => {
  const name = event.target.name || "";
  if (name === "link-cal-mode" || name === "link-task-mode") {
    syncConnectFields();
    linkModes()[name === "link-cal-mode" ? "cal" : "task"] = event.target.value;
    if (event.target.value === "existing") loadLinkLists();
    render();
    return;
  }
  if (event.target.matches("[data-link-select]")) {
    syncConnectFields();
    // A selection may commit during blur before the user's Next click. Update
    // only this table; replacing the whole page would remove the clicked button.
    const table = event.target.closest(".form-table");
    if (table) table.innerHTML = linkExistingRowsHtml(name.includes("Tasks") ? "task" : "cal");
    updateTabBadges();
    return;
  }
});
// Setup step 8 has no title bar: the same ↻ refresh sits at the top right of its header.
// The 연결 window drops this <h1> and keeps its own title-bar ↻.
function wizardConnectHead(title) {
  return S.mode === "wizard"
    ? `<div class="wizard-head"><h1>${esc(title)}</h1>${connectionRefreshButtonHtml()}</div>` : `<h1>${esc(title)}</h1>`;
}
function stepConnect() {
  if (!S.google) {
    const request = beginIssueRequest(false);
    call("google_status")
      .then((data) => { if (ownsIssueRequest(request)) { adoptGoogleStatus(data); render(); } })
      .catch((error) => handleCaughtError(error, request));
    return `${wizardConnectHead("연결")}<p class="sub fill-center">상태를 확인하는 중이에요…</p>`;
  }
  if (isGoeduGoogleStatus(S.google) && !isGoogleReady(S.google)) {
    return `${wizardConnectHead("Google Workspace · AI 연결")}<div class="banner warn"><span>${esc(googleAuthorizationMessage(S.google))}</span>
      <button class="btn-tonal" data-action="reauthorize-google">권한 다시 승인</button></div>`;
  }
  if (!isGoeduGoogleStatus(S.google) && !googleAuthCheckFailed(S.google)) {
    // The setup wizard has no 설정 window: point to its own sign-in step.
    const message = S.google.logged_in ? GOEDU_REQUIRED_MESSAGE
      : S.mode === "wizard" ? "Google 로그인이 필요해요. 2단계 Google 로그인에서 로그인해 주세요." : FIELD_MESSAGES["google-login"];
    return `${wizardConnectHead("Google Workspace · AI 연결")}<div class="banner warn"><span>${esc(message)}</span>
      <button class="btn-quiet" data-action="goto-settings">Google 로그인 열기</button></div>
      <p class="sub">Calendar·Tasks·Docs·Chat 작업은 Google 계정과 필요한 권한을 확인한 뒤 시작해요.</p>`;
  }
  if (!connectionRefreshActive() && S.connectTab === "messenger" && !S.listsLoaded && !S.linkLoading && !S.listsError &&
      (linkModes().cal === "existing" || linkModes().task === "existing")) {
    loadLinkLists();
  }
  const body = S.connectTab === "attendance" ? (attendanceUiEnabled() ? attendanceTabHtml() : attendanceComingSoonHtml())
    : S.connectTab === "ai" ? aiTabHtml() : messengerTabHtml();
  return `
    ${wizardConnectHead("Google Workspace · AI 연결")}
    <p class="sub">Google 서비스를 연결하여 학교 업무를 자동화해요.</p>
    ${connectTabsHtml()}
    ${body}`;
}
async function validateConnect() {
  if (!S.google) adoptGoogleStatus(await call("google_status"));
  if (S.google.local_settings_error) return S.google.local_settings_error;
  if (googleAuthCheckFailed(S.google)) return S.google.server_unreachable ? SERVER_UNREACHABLE_TEXT : GOOGLE_AUTH_CHECK_MESSAGE;
  if (!S.google.logged_in) return "구글 로그인을 마쳐야 다음으로 갈 수 있어요.";
  if (!isGoogleReady(S.google)) return googleAuthorizationMessage(S.google);
  syncConnectFields();
  const rows = connectIssues();
  // 선택 항목(gemini key)은 표시만 하고 진행을 막지 않는다 — 마법사에서는 표시도 하지 않는다.
  const blocking = rows.filter((row) => !row.optional);
  replaceEditableIssues(S.mode === "wizard" ? blocking : rows);
  if (blocking.length) {
    // 출결 탭을 보고 있어도 메신저 입력 문제면 메신저 탭으로 이동해 첫 문제 칸을 보여준다.
    const messengerIssue = blocking.find((row) => row.tab === "messenger");
    if (messengerIssue && S.connectTab !== "messenger") S.connectTab = "messenger";
    // 이어지는 배너 render가 탭 이동과 첫 문제 입력칸 초점을 함께 적용한다.
    S.focusTarget = (messengerIssue || blocking[0]).target;
    return firstIssueMessage(blocking);
  }
  await provisionConnectTargets();
  acknowledgeSavedGoogleTargets(Object.fromEntries(GOOGLE_TARGET_ID_FIELDS
    .filter((field) => S.draft.profile[field]).map((field) => [field, S.draft.profile[field]])));
  return "";
}
/* '새로 만들기'를 고른 캘린더·Tasks 목록을 구글에 실제로 만들고 그 ID를 프로필에 채운다.
   구글에 무언가를 만드는 일이라 타자 한 자마다 돌면 안 된다 — 마법사에서 [다음]을 누를 때와
   연결 화면 창을 닫을 때만 부른다. */
async function provisionConnectTargets() {
  if (!isGoogleReady(S.google)) throw new Error(googleAuthorizationMessage(S.google));
  const p = S.draft.profile;
  const homeroom = p["담임여부"] === "예";
  const modes = linkModes();
  // HOTKEY-OUT-01: nothing is made in Google for an output that is turned off.
  const unused = hotkeyOutUnusedFields();
  if (modes.cal === "new") {
    if (!unused.has("업무캘린더ID")) {
      const work = await ensureConnectTarget("업무캘린더ID", "ensure_calendar_named", p["업무캘린더이름"]);
      p["업무캘린더ID"] = work.id;
      markEditDirtyField("업무캘린더ID");
    }
    if (!unused.has("학사일정캘린더ID")) {
      const school = await ensureConnectTarget("학사일정캘린더ID", "ensure_calendar_named", p["학사일정캘린더이름"]);
      p["학사일정캘린더ID"] = school.id;
      markEditDirtyField("학사일정캘린더ID");
    }
  }
  if (modes.task === "new") {
    if (!unused.has("업무Tasks목록ID")) {
      const workTasks = await ensureConnectTarget("업무Tasks목록ID", "ensure_tasklist_named", p["업무Tasks목록이름"]);
      p["업무Tasks목록ID"] = workTasks.id;
      markEditDirtyField("업무Tasks목록ID");
    }
    if (homeroom) {
      const homeTasks = await ensureConnectTarget("담임안내Tasks목록ID", "ensure_tasklist_named", p["담임안내Tasks목록이름"]);
      p["담임안내Tasks목록ID"] = homeTasks.id;
      markEditDirtyField("담임안내Tasks목록ID");
    }
  }
}

/* ---------- 6단계: 설정 ---------- */
// 화면 기본값: C:\BrityWorks\BrityMessenger\download
const DEFAULT_ATTACHMENT_FOLDER = "C:\\BrityWorks\\BrityMessenger\\download";

function readinessRow(title, note, state, retryAction) {
  const right = state && state.ready
    ? `<span class="st ok">준비됐어요</span>`
    : `<span class="badge y">설치 필요</span>` +
      (retryAction ? `<button class="btn-tonal" data-action="${retryAction}" data-busy-text="준비 중…">다시 설치하기</button>` : "");
  return `<div class="row"><span class="nameblock"><b>${esc(title)}</b><small>${esc(note)}</small></span><span class="row-actions">${right}</span></div>`;
}
let settingsStatusRequest = null;
function hasCurrentSettingsStatusRequest() {
  return Boolean(settingsStatusRequest && ownsIssueRequest(settingsStatusRequest));
}
async function refreshSettingsStatus(request, options = {}) {
  const owner = request || beginIssueRequest(false);
  // 같은 요청만 막는다. 닫은 화면의 늦은 요청은 이미 소유권을 잃었으므로,
  // 다시 연 설정 화면의 새 점검을 가로막으면 안 된다.
  if (hasCurrentSettingsStatusRequest()
      && settingsStatusRequest.screen === owner.screen
      && settingsStatusRequest.token === owner.token) return false;
  settingsStatusRequest = owner;
  // 실제 계정 확인 결과를 먼저 표시하고, 나머지 컴퓨터·목록 점검을 이어 간다.
  try {
    const nextGoogle = options.googleStatus || await readGoogleStatus();
    if (!ownsIssueRequest(owner)) return false;
    if (options.loginEpoch !== undefined && options.loginEpoch !== googleLoginEpoch) return false;
    if (options.loginComplete) S.login = null;
    adoptGoogleStatus(nextGoogle);
    paintSettingsReadiness();
    loadAiPrograms().catch(reportBackgroundFailure);   // AI-INSTALL-01: file existence only, no program is run
    if (inSettingsWindow() && isGoogleReady(S.google)) loadDevices().catch(reportBackgroundFailure);
    const context = googleReadContext();
    const current = () => ownsIssueRequest(owner) && context === googleReadContext();
    const computer = await call("computer_status");
    if (!current()) return false;
    S.computer = computer;
    paintSettingsReadiness();
    if (isGoogleReady(S.google)) {
      try {
        await loadLinkLists(true, current);
      } catch (error) {
        if (!current()) return false;
        // List failures belong to their current read, independently of login.
        S.listsError = true;
      }
    } else if (!googleAuthCheckFailed(S.google)) {
      S.lists = { calendars: [], tasklists: [] };
      S.listReads = {};
      S.listsLoaded = false;
      S.listsError = false;
    }
    if (current()) paintSettingsReadiness();
    return true;
  } catch (error) {
    handleCaughtError(error, owner);
    return false;
  } finally {
    if (settingsStatusRequest === owner) settingsStatusRequest = null;
    paintSettingsRefreshButton();
    if (isGoogleReady(S.google)) scheduleGoogleRecovery();
  }
}

async function ensureConnectTarget(idField, apiName, name) {
  const chosen = S.verifiedGoogleTargetChoices?.[idField];
  if (chosen) return { id: chosen, name };
  const pending = {
    field: idField,
    kind: idField.includes("Tasks") ? "tasklist" : "calendar",
    name,
    account: String(S.google?.user || "").trim().toLowerCase(),
    screen: screenKey(),
  };
  S.pendingGoogleTarget = pending;
  const noun = pending.kind === "calendar" ? "캘린더" : "할 일 목록";
  let result;
  try {
    result = await call(apiName, name);
    if (result?.state === "confirm-required") {
      // The hold has passed and Google still does not list it: one new attempt, only on the
      // teacher's answer, never by itself (C7, SIGN-IN).
      if (!window.confirm(`앞서 만든 ${noun} "${name}"을 Google에서 찾지 못했어요. 새로 만들까요?`)) {
        throw new Error(`${noun}을 새로 만들지 않았어요.`);
      }
      result = await call(apiName, name, true);
    }
  } catch (error) {
    const hasChoices = error instanceof AppIssueError && error.issue?.actions?.some(
      action => String(action.key || "").startsWith(`select-${pending.kind}:`));
    if (hasChoices && S.pendingGoogleTarget === pending && pending.screen === screenKey()) {
      linkModes()[pending.kind === "calendar" ? "cal" : "task"] = "existing";
      S.draft.profile[idField] = "";
      S.focusTarget = idField;
      replaceEditableIssues(connectIssues());
      S.listsLoaded = false;
      await loadLinkLists();
    }
    throw error;
  }
  if (result?.state === "pending" || result?.state === "confirm-required") {
    const seconds = Number(result.retry_after);
    throw new Error(`${noun}을 만드는 중일 수 있어요. ${Number.isFinite(seconds) && seconds > 0 ? `${Math.ceil(seconds)}초` : "잠시"} 뒤 다시 눌러 주세요.`);
  }
  if (S.pendingGoogleTarget === pending) S.pendingGoogleTarget = null;
  return result;
}

async function openGoogleCandidateInspector(actionKey) {
  const urls = {
    "inspect-calendar-candidates": "https://calendar.google.com/calendar/u/0/r/settings",
    "inspect-tasklist-candidates": "https://tasks.google.com/",
  };
  const url = urls[String(actionKey || "")];
  if (!url) return false;
  await call("open_url", url);
  return true;
}

async function inspectGoogleTargetCandidate(issue, actionKey, request) {
  const match = /^inspect-(calendar|tasklist):([^\s:]+)$/.exec(String(actionKey || ""));
  const pending = S.pendingGoogleTarget;
  if (!match || !pending) return false;
  const declaredAction = Array.isArray(issue?.actions)
    ? issue.actions.find((row) => String(row?.key || "") === actionKey)
    : null;
  if (!declaredAction || match[1] !== pending.kind || pending.screen !== screenKey()) return false;
  const codeMatch = /확인코드 ([0-9A-F]{6,})/.exec(String(declaredAction.label || ""));
  const displayCode = codeMatch ? codeMatch[1] : "선택한";
  const reply = await call(
    "verify_google_target_candidate",
    pending.kind,
    match[2],
    pending.name,
    pending.account,
  );
  if (!ownsIssueRequest(request) || S.pendingGoogleTarget !== pending) return true;
  const displayedAccount = String(S.google?.user || "").trim().toLowerCase();
  if (!reply?.verified || displayedAccount !== pending.account) {
    setBanner("warn", `확인코드 ${displayCode} 후보를 현재 Google 계정에서 확인하지 못했어요. 계정과 목록을 다시 확인해 주세요.`);
    return true;
  }
  setBanner("ok", `확인코드 ${displayCode} 후보가 현재 Google 계정에 그대로 있어요. 연결하려면 같은 확인코드의 선택 단추를 눌러 주세요.`);
  return true;
}

async function applyGoogleTargetSelection(issue, actionKey, request) {
  const match = /^select-(calendar|tasklist):([^\s:]+)$/.exec(String(actionKey || ""));
  const pending = S.pendingGoogleTarget;
  if (!match || !pending || !S.draft.profile) return "";
  const declared = Array.isArray(issue?.actions)
    && issue.actions.some((row) => String(row?.key || "") === actionKey);
  if (!declared || match[1] !== pending.kind || pending.screen !== screenKey()) return "";
  const reply = await call(
    "verify_google_target_candidate",
    pending.kind,
    match[2],
    pending.name,
    pending.account,
  );
  if (!ownsIssueRequest(request) || S.pendingGoogleTarget !== pending) return "rejected";
  const displayedAccount = String(S.google?.user || "").trim().toLowerCase();
  if (!reply?.verified || displayedAccount !== pending.account) {
    clearGoogleDependentState({ accountChanged: true });
    setBanner("warn", "Google 계정이 바뀌었어요. 현재 계정에서 Calendar와 Tasks를 다시 골라 주세요.");
    return "rejected";
  }
  S.draft.profile[pending.field] = match[2];
  if (!S.verifiedGoogleTargetChoices) S.verifiedGoogleTargetChoices = {};
  S.verifiedGoogleTargetChoices[pending.field] = match[2];
  markEditDirtyField(pending.field);
  S.pendingGoogleTarget = null;
  clearProblemIssue();
  showToast("연결할 Google 항목을 골랐어요");
  return "selected";
}
async function resumeGoogleTargetSelection() {
  const request = beginIssueRequest(false);
  try {
    if (S.mode === "wizard" && S.step === 8) {
      await goNextAsync();
      return;
    }
    if (S.mode === "edit" && S.edit === "connect") {
      await provisionConnectTargets();
      await autoSaveEdit({ leaving: true, request });
    }
  } catch (error) {
    handleCaughtError(error, request);
  }
}
const GOOGLE_AUTH_CHECK_MESSAGE = "Google 계정 상태 확인을 마치지 못했어요. [다시 점검]을 눌러 주세요. 로그인이 해제된 것으로 판단하지 않았습니다.";
// The settings window has no in-window [다시 점검]; name its title-bar ↻ instead.
const GOOGLE_AUTH_CHECK_MESSAGE_SETTINGS = "Google 계정 상태 확인을 마치지 못했어요. 창 위쪽 [다시 점검] 버튼(↻)을 눌러 주세요. 로그인이 해제된 것으로 판단하지 않았습니다.";
function inSettingsWindow() { return S.mode === "edit" && S.edit === "settings"; }
function googleAuthCheckMessage() { return inSettingsWindow() ? GOOGLE_AUTH_CHECK_MESSAGE_SETTINGS : GOOGLE_AUTH_CHECK_MESSAGE; }
function updateFailureText(reason, fallback, buttonLabel) {
  const base = String(reason || fallback || "").trim();
  if (base.includes(`'${buttonLabel}'`)) return base;
  if (/공식|일치|지문|hash|sha/i.test(base)) {
    return "받은 파일이 공식 파일과 달라 실행하지 않았어요.";
  }
  if (/저장|폴더|권한/.test(base)) {
    return `${base} 저장하지 못한 위치와 폴더 권한을 확인해 주세요.`;
  }
  const action = buttonLabel === "지금 업데이트"
    ? "설치 파일을 내려받지 못했어요. 인터넷 연결을 확인한 뒤 '지금 업데이트'를 다시 눌러 주세요."
    : "업데이트 정보를 불러오지 못했어요. 인터넷 연결을 확인한 뒤 '업데이트 다시 확인'을 눌러 주세요.";
  return `${base} ${action}`;
}
// A failed check says nothing about the sign-in (LOGIN-17): name what is known, in grey.
const SERVER_UNREACHABLE_TEXT = "서버에 연결하지 못했어요";
function googleUnreadText(g = S.google) {
  return g?.server_unreachable ? SERVER_UNREACHABLE_TEXT : googleAuthCheckMessage();
}
function googleAuthCheckFailed(g) {
  return Boolean(g && (g.login_state === "error" || g.error_code === "GWS_AUTH_STATUS_FAILED" || g.authorization_state === "check_failed"));
}
// Wizard screens (steps 2 and 7) and Home keep this text button; the settings window has
// only the title-bar ↻ (settingsRefreshButtonHtml), like the 연결 window.
function settingsRecheckButtonHtml() {
  return `<button class="btn-quiet" data-action="settings-refresh" data-busy-text="점검 중…">다시 점검</button>`;
}
let settingsRefreshRunning = false;
function settingsRefreshButtonHtml() {
  const busy = settingsRefreshRunning || hasCurrentSettingsStatusRequest();
  const label = busy ? "점검 중…" : "다시 점검";
  return `<button type="button" class="win-refresh${busy ? " checking" : ""}" data-action="settings-refresh"
    title="${label}" aria-label="${label}" aria-busy="${busy}"${busy ? " disabled" : ""}>
    ${icon("refresh", "small")}</button>`;
}
function paintSettingsRefreshButton() {
  const button = document.querySelector('.win-head [data-action="settings-refresh"]');
  if (button) button.outerHTML = settingsRefreshButtonHtml();
}
function computerSectionHtml(includeGoogle) {
  const c = S.computer;
  const rows = c
    ? readinessRow("프로그램 실행 기능", "Teacher Manager를 실행해요", c.python)
      + readinessRow("문서 읽기 기능", "PDF와 첨부 문서를 읽어요", c.documents)
      + readinessRow("화면 표시 기능", "Teacher Manager 화면을 보여줘요", c.screen)
    : `<div class="row"><span class="st">준비 상태를 확인하는 중이에요…</span></div>`;
  return `<div class="section-h section-head"><span>컴퓨터 준비</span>${inSettingsWindow() ? "" : settingsRecheckButtonHtml()}</div>
    <div class="panel">${rows}</div>
    ${aiProgramsBoxHtml()}
    ${includeGoogle ? googleAccountSectionHtml(false) + devicesSectionHtml() + settingsCheckRowsHtml() : ""}`;
}
/* AI-INSTALL-01 (owner 2026-11-27): the three AI CLIs are installed by the app itself when it starts
   (the ones that are not on this PC, at most five attempts each) and shown here. [설치하기] starts one
   more install job. CLI-UPDATE-01 (owner 2026-11-27, replaces the [설치 안내 열기] button): an update runs one
   program's own update, the routine the automatic update uses. CLI-UPDATE-02 (owner 2026-12-01): one [업데이트]
   button at the right of the section title updates the installed programs one after another through that same
   call; the rows keep [설치하기] only. A program that is not installed is passed over. Only whether the file is
   on this PC is read here; the sign-in is in 연결. */
let aiProgramsTimer = null;
let aiProgramsAsking = false;
function aiProgramsRunning() {
  return Object.values(S.aiPrograms?.programs || {}).some(row => AI_CLI_RUNNING.includes(row?.job?.phase) || AI_CLI_RUNNING.includes(row?.update?.phase));
}
// AI-CLI-02 (owner 2026-12-03): the app's own automatic install is going through the three programs (it may be
// between two of them, when no job runs). Setup step 7's [다음] waits for this, and the box keeps asking meanwhile.
function aiProgramsInstalling() {
  // null = the first answer has not come yet (a failed read is { failed: true } and does not hold anything).
  return S.aiPrograms === null || S.aiPrograms?.auto === "running" || aiProgramsRunning();
}
async function loadAiPrograms() {
  if (aiProgramsAsking) return;
  aiProgramsAsking = true;
  try {
    const r = await call("ai_cli_programs");
    S.aiPrograms = r && typeof r === "object" && r.programs ? r : { failed: true };
  } catch (error) {
    S.aiPrograms = { failed: true };
    console.error(error);
  } finally { aiProgramsAsking = false; }
  paintAiPrograms();
  clearTimeout(aiProgramsTimer);
  // While an install or an update runs its state is asked again every second; nothing is asked otherwise.
  if (aiProgramsInstalling() && document.querySelector("#ai-programs")) {
    aiProgramsTimer = setTimeout(() => loadAiPrograms().catch(reportBackgroundFailure), 1000);
  }
}
function ensureAiPrograms() {
  if (S.aiPrograms !== undefined || aiProgramsAsking) return;
  S.aiPrograms = null;
  setTimeout(() => loadAiPrograms().catch(reportBackgroundFailure), 0);
}
function paintAiPrograms() {
  const box = document.querySelector("#ai-programs");
  if (box) replaceIfChanged(box, aiProgramsBoxHtml());
  // Setup step 7: [다음] follows the install (owner 2026-12-03). Only the footer's changed buttons are replaced.
  if (S.mode === "wizard" && S.step === 7) {
    const foot = document.querySelector(".shell > .body > .foot");
    const template = document.createElement("template");
    template.innerHTML = wizardFootHtml();
    const next = template.content.firstElementChild;
    if (foot && next && !foot.isEqualNode(next)) {
      if (foot.children.length !== next.children.length) foot.replaceWith(next);
      else Array.from(next.children).forEach((child, i) => { const old = foot.children[i]; if (!old.isEqualNode(child)) old.replaceWith(child); });
    }
  }
}
function aiProgramJobText(job, attempts) {
  const phase = job?.phase;
  const percent = job?.total > 0 ? ` ${Math.min(99, Math.floor(job.received * 100 / job.total))}%`
    : job?.received > 0 ? ` ${Math.floor(job.received / 1048576)}MB` : "";
  const words = phase === "download" ? `받는 중…${percent}` : phase === "verify" ? "확인하는 중…"
    : phase === "install" ? "설치하는 중…" : phase === "cancelling" ? "취소하는 중…" : "";
  if (!words) return "";
  const total = Number(job.attempts) || Number(attempts) || 0;
  return total > 1 && job.attempt ? `${words} (${job.attempt}/${total}번째 시도)` : words;
}
/* AI-CLI-02 update (owner 2026-12-03): no [설치하기] and no [업데이트].
   A missing program is installed by the app at start (auto_install_all), an outdated one is updated by the
   helper's daily update (AI-CLI-02, CLI-UPDATE-01, only with 자동 업데이트 on). The box only shows that work:
   grey while it runs, orange with the confirmed cause and when it is tried again when it failed (C11), green
   설치됨 from this PC's file. */
const AI_PROGRAM_PLANS = { claude_cli: "Claude 구독", codex_cli: "ChatGPT 구독", agy_cli: "Google AI 구독" };
function aiProgramsHeadHtml() {
  return `<div class="section-h section-head"><span>AI CLI 설치하기</span></div>`;
}
// When the app tries again, from the reason (ai_cli_setup.auto_install_due): only what the code really does.
function aiProgramRetryText(reason, retry) {
  if (reason === "cancelled") return "";
  return (retry || (["net", "http", "answer", "unknown"].includes(reason) ? "start" : "day")) === "start"
    ? "Teacher Manager를 다시 켜면 자동으로 다시 설치해요."
    : "20시간이 지난 뒤 Teacher Manager를 켜면 자동으로 다시 설치해요.";
}
function aiProgramsBoxHtml() {
  ensureAiPrograms();
  const data = S.aiPrograms;
  if (!data) return `<div id="ai-programs">${aiProgramsHeadHtml()}<div class="panel"><div class="row"><span class="st">설치 상태를 확인하는 중이에요…</span></div></div></div>`;
  if (data.failed) return `<div id="ai-programs">${aiProgramsHeadHtml()}<div class="panel"><div class="row"><span class="st">설치 상태를 읽지 못했어요. ${inSettingsWindow() ? "창 위쪽 [다시 점검] 버튼(↻)을" : "[다시 점검]을"} 눌러 주세요.</span></div></div></div>`;
  const autoRunning = data.auto === "running";
  const notes = [];
  const rows = AI_CLI.map((entry) => {
    const row = data.programs[entry.id] || {};
    const job = row.job || {}, update = row.update || {};
    const running = AI_CLI_RUNNING.includes(job.phase);
    const installed = row.form === "program";
    const updating = update.phase === "updating";
    // This run's failed job, else the saved failure of an earlier automatic install (cli-install.json).
    const failed = !installed && !running && (job.phase === "failed" ? { reason: job.reason, message: job.message }
      : job.phase === "idle" || !job.phase ? row.last : null);
    const state = running ? badge("n", aiProgramJobText(job, data.attempts))
      : updating ? badge("n", "업데이트하는 중…")
      : installed ? `<span class="st ok">설치됨</span>`
      : failed ? badge("y", "설치하지 못했어요")
      // Not there yet and the automatic install is still on its way to this one.
      : autoRunning ? badge("n", "설치 기다리는 중…")
      : badge("y", "설치 필요");
    if (failed && failed.message) notes.push([`${row.name || entry.short}: ${failed.message} ${aiProgramRetryText(failed.reason, failed.retry)}`.trim(), true]);
    else if (!installed && !running && !autoRunning && !failed) notes.push([`${row.name || entry.short}: 아직 설치하지 않았어요. Teacher Manager를 다시 켜면 자동으로 설치해요.`, true]);
    return `<div class="row" data-ai-program="${entry.id}"><span class="nameblock"><b>${esc(row.name || entry.short)}</b><small>${esc(AI_PROGRAM_PLANS[entry.id] || "")}으로 쓰는 프로그램</small></span>
      <span class="row-actions">${state}</span></div>`;
  }).join("");
  return `<div id="ai-programs">${aiProgramsHeadHtml()}<div class="panel">${rows}</div>${notes.map(([text, warn]) => aiLineHtml(text, "", warn)).join("")}</div>`;
}
// Home counts every failing settings check; the settings window shows the same rows with an
// action that exists here (R5-3). The Google rows are already drawn above.
function settingsCheckRowsHtml() {
  const rows = effectiveChecks().filter(row => row.card === "settings" && row.ok === false
    && !["settings.google-login", "settings.goedu-account", "settings.grant"].includes(row.key));
  if (!rows.length) return "";
  return `<div class="section-h">확인이 필요한 항목</div><div class="panel">${rows.map(row => {
    const action = row.key === "settings.helper"
      ? `<button class="btn-tonal" data-action="helper-restart" data-busy-text="켜는 중…">메신저 단축키 다시 켜기</button>` : "";
    return `<div class="row" data-settings-check="${esc(row.key)}"><span class="nameblock"><b>${esc(row.label)}</b><small>${esc(row.detail || "")}</small></span><span class="row-actions"><span class="st warn">확인 필요</span>${action}</span></div>`;
  }).join("")}</div>`;
}
bindActions({
  "helper-restart": async () => {
    // The verified restart (stop, then at most three starts) used by the settings auto-save.
    await call("restart_helper");
    S.helperRestartPending = false;
    invalidateCardChecks("settings");
    await refreshChecks();
    paintSettingsReadiness();
  },
});
function paintGoogleObservation() {
  // A background identity check must not replace an open form's unsaved input.
  const background = (S.mode === "edit" && S.edit !== "settings") || S.mode === "about" || S.mode === "attendance" || S.mode === "message"
    ? document.querySelector("#app > .body") : null;
  if (background && !accountProfileNeedsReload) {
    background.outerHTML = homeHtml(true);
    updateTabBadges();
  } else paintSettingsReadiness();
}
function paintSettingsReadiness() {
  const region = S.mode === "edit" && S.edit === "settings"
    ? document.querySelector("#settings-readiness") : null;
  // Preserve typing only within the same account. A pending profile change must
  // also remove the previous account's unsaved form, as clearAccountScreen intends.
  if (region && !accountProfileNeedsReload) {
    const messages = document.querySelector("#settings-status-messages");
    if (messages) messages.innerHTML = bannerHtml();
    region.innerHTML = computerSectionHtml(true);
    paintSettingsRefreshButton();
    const background = document.querySelector("#app > .body");
    if (background) background.outerHTML = homeHtml(true);
  } else render();
}

function googleLoginRowsHtml() {
  const g = S.google;
  const row = (right, problem) => `<div class="row${problem ? " problem-row" : ""}"><span class="nameblock"><b>Google 로그인</b></span><span class="row-actions">${right}</span></div>`;
  if (!g) return row(`<span class="st">확인 중이에요…</span>`);
  const loginError = fieldError("google-login");
  const errorNote = loginError ? `<span class="field-error">${esc(loginError)}</span>` : "";
  const logoutButton = `<button class="btn-quiet" data-action="gws-logout">로그아웃</button>`;
  const loginButton = label => `<button class="btn-tonal" data-action="gws-login" data-busy-text="진행 중…">${label}</button>`;
  if (S.login) return row(`<span class="st">${S.login.phase === "redeeming" ? "로그인 확인 중…" : "진행 중…"}</span>`);
  if (googleObservationPending()) return row(`<span class="st">확인 중…</span>${g.logged_in ? logoutButton : ""}`);
  // The server did not answer the start of a sign-in: nothing changed, here or there.
  if (S.loginUnreachable) return row(`<span class="st">${SERVER_UNREACHABLE_TEXT}</span>${loginButton("다시 시도")}`);
  if (googleAuthCheckFailed(g)) {
    // Keep the way to sign in open: a check that failed is not a logout (LOGIN-18).
    return row(`<span class="st warn">${esc(googleUnreadText(g))}</span>${inSettingsWindow() ? "" : settingsRecheckButtonHtml()}${loginButton("Google로 로그인")}`, Boolean(loginError));
  }
  if (g.session_ended) return row(`<span class="st act">${esc(SESSION_ENDED_TEXT)}</span>${loginButton("다시 로그인")}`);
  if (isGoogleReady(g)) return row(`<span class="st st-name">${esc(g.user || "완료")}</span>${logoutButton}`) + googleGrantRowHtml(g);
  return row(`${errorNote}${loginButton("Google로 로그인")}`, Boolean(loginError));
}
const SESSION_ENDED_TEXT = "Teacher Manager에 다시 로그인해 주세요.";
const GRANT_MISSING_TEXT = "Google 권한을 다시 승인해 주세요.";
// Declined scopes do not stop a sign-in: a missing capability asks here (SIGN-IN).
function grantNeedsApproval(g = S.google) {
  return isGoogleReady(g) && ["partial", "refresh-required"].includes(g.grant?.state);
}
function googleGrantRowHtml(g) {
  const name = `<span class="nameblock"><b>Google 권한</b></span>`;
  if (grantNeedsApproval(g)) {
    return `<div class="row">${name}<span class="row-actions"><span class="st act">${esc(GRANT_MISSING_TEXT)}</span><button class="btn-tonal" data-action="reauthorize-google" data-busy-text="진행 중…">권한 다시 승인</button></span></div>`;
  }
  return g.grant?.state === "check-failed"
    ? `<div class="row">${name}<span class="row-actions"><span class="st">확인하지 못했어요</span></span></div>` : "";
}
function loginWaitHtml() {
  if (!S.login) return "";
  if (S.login.logging_out) return '<p class="sub">Teacher Manager에서 로그아웃하고 있어요…</p>';
  if (S.login.phase === "redeeming") return `<div class="panel" style="margin-top:12px"><p class="sub" style="margin:0">로그인 확인 중…</p></div>`;
  const url = String(S.login.url || "");
  const browserMessage = !url
    ? "로그인 주소를 준비하는 중이에요…"
    : S.login.browser_opened
      ? "브라우저가 자동으로 열렸어요. 창이 보이지 않으면 아래 주소를 다시 열어 주세요."
      : "브라우저를 자동으로 열지 못했어요. 아래 주소를 직접 열거나 복사해 주세요.";
  // Shown when the browser could not reach this PC: the page keeps the code for this field.
  const codeRow = S.login.code_entry ? `<div class="login-code">
      <label for="login-code">코드 입력</label>
      <input id="login-code" name="login-code" autocomplete="off" spellcheck="false" value="${esc(S.loginCode)}"${S.login.code_error ? ' aria-invalid="true"' : ""}>
      <button class="btn-tonal" data-action="login-code-submit">확인</button>
      ${S.login.code_error ? `<span class="field-error">코드가 맞지 않아요. 브라우저에 보이는 코드를 다시 붙여 넣어 주세요.</span>` : ""}
    </div>` : "";
  return `<div class="panel" style="margin-top:12px">
      <p class="sub" style="margin:0 0 8px">${browserMessage}</p>
      ${url ? linkRow(url) : ""}
      ${codeRow}
      <div class="action-line"><button class="btn-quiet" data-action="login-cancel">취소</button></div>
    </div>`;
}
/* ---------- 로그인한 컴퓨터 (SCREENS, SIGN-IN 'Sessions, devices') ----------
   These end Teacher Manager sessions only and never call Google (SIGNIN-02). Read when 설정 opens
   and on its ↻, never from a paint. A failed read is grey, never an empty list. */
let devicesReadVersion = 0;
async function loadDevices() {
  const context = googleListContext();
  const version = ++devicesReadVersion;
  S.devices = { context, phase: "pending", rows: S.devices?.context === context ? S.devices.rows : [] };
  paintDevices();
  let reply = null;
  try { reply = await dataCall("/v1/me/devices"); } catch (error) {
    if (error instanceof StaleAccountResponse) return;
    console.error(error);
  }
  if (version !== devicesReadVersion || context !== googleListContext()) return;
  const rows = reply?.status === 200 && Array.isArray(reply.body?.devices) ? reply.body.devices : null;
  S.devices = rows ? { context, phase: "ready", rows } : { context, phase: "failed", rows: [] };
  paintDevices();
}
function paintDevices() {
  const section = document.querySelector("#devices-section");
  if (section) replaceIfChanged(section, devicesSectionHtml());
}
function deviceLastUsedText(value) {
  const at = new Date(value);
  if (!value || Number.isNaN(at.getTime())) return "";
  return `마지막 사용 ${at.getMonth() + 1}월 ${at.getDate()}일 ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}
function devicesSectionHtml() {
  if (!inSettingsWindow() || !isGoogleReady(S.google)) return "";
  const read = S.devices?.context === googleListContext() ? S.devices : null;
  const section = inner => `<div id="devices-section"><div class="section-h">로그인한 컴퓨터</div><div class="panel">${inner}</div></div>`;
  if (read?.phase === "failed") return section(`<div class="row"><span class="st">확인하지 못했어요</span></div>`);
  if (!read?.rows.length) return section(`<div class="row"><span class="st">확인 중…</span></div>`);
  const rows = read.rows.map(row => {
    const note = [row.thisPc ? "이 컴퓨터" : "", deviceLastUsedText(row.lastUsedAt), row.appVersion ? `v${row.appVersion}` : ""].filter(Boolean).join(" · ");
    const action = row.current ? "gws-logout" : "device-logout";
    return `<div class="row"><span class="nameblock"><b>${esc(row.deviceLabel || "이름 없는 컴퓨터")}</b><small>${esc(note)}</small></span>
      <span class="row-actions"><button class="btn-quiet" data-action="${action}" data-family="${esc(row.familyId)}" data-busy-text="진행 중…"${S.devicesBusy ? " disabled" : ""}>이 컴퓨터 로그아웃</button></span></div>`;
  }).join("");
  const others = read.rows.length > 1
    ? `<div class="action-line"><button class="btn-quiet" data-action="devices-logout-others" data-busy-text="진행 중…"${S.devicesBusy ? " disabled" : ""}>다른 모든 컴퓨터에서 로그아웃</button></div>` : "";
  return section(rows + others);
}
// One press sends once. Whatever came back, the list is read again and shows what is true now.
async function endDeviceSessions(route) {
  S.devicesBusy = true;
  try {
    if (S.banner?.topic === "devices") setBanner("", "");
    paintDevices();
    const reply = await dataCall(route, {});
    if (reply?.status !== 200 && reply?.status !== 401 && inSettingsWindow()) setBanner("warn", dataFailureText(reply), "devices");
  } finally {
    S.devicesBusy = false;
    await loadDevices();
  }
}
bindActions({
  "device-logout": el => endDeviceSessions(`/v1/me/devices/${el.dataset.family}/revoke`),
  "devices-logout-others": () => endDeviceSessions("/v1/me/devices/revoke-others"),
});
function accountAvatar(user) {
  const text = String(user || "G").trim();
  return esc((text[0] || "G").toUpperCase());
}
function lockedGoogleServicesHtml() {
  const rows = [
    ["일정", "일정 (Google Calendar)", "행정 업무 일정·학사일정 등록"],
    ["할 일", "할 일 (Google Tasks)", "행정 업무·조종례 담임 안내 할 일 체크리스트 등록"],
    ["출결", "출결 신고서 (Google Drive ‘출결 증빙’ 폴더)", "출결 신고서 만들기"],
    ["단톡", "학급 단체톡 (Google Chat)", "학급 단체톡 연결과 학생·학부모 안내 발송"],
  ];
  return `<div class="locked-services" aria-label="잠긴 Google 기능">${rows.map(([mark, name, note]) =>
    `<div class="service-row"><span class="service-mark">${mark}</span><span class="service-copy"><b>${name}</b><span>${note}</span></span><span class="lock-label">계정 확인 필요</span></div>`
  ).join("")}</div>`;
}
function googleAccountDecisionHtml() {
  const g = S.google;
  if (!g || !g.logged_in || S.login) return "";
  if (googleObservationPending()) return `<div class="account-box">
    <span class="avatar">${accountAvatar(g.user)}</span>
    <span class="account-copy"><span>마지막으로 확인한 계정</span><b>${esc(g.user)}</b></span>
    <span class="account-state st">확인 중…</span></div>`;
  const allowed = isGoeduGoogleStatus(g);
  const ready = isGoogleReady(g);
  const checkFailed = googleAuthCheckFailed(g);
  const label = checkFailed ? "계정 상태 확인 필요" : !allowed ? "사용할 수 없음" : ready ? "확인 완료" : "다시 승인 필요";
  const account = `<div class="account-box">
    <span class="avatar${ready ? " good" : ""}">${accountAvatar(g.user)}</span>
    <span class="account-copy"><span>${checkFailed ? "마지막으로 확인한 계정" : "현재 선택한 계정"}</span><b>${esc(g.user || "계정 확인 필요")}</b></span>
    <span class="account-state ${ready ? "good" : "bad"}">${label}</span>
  </div>`;
  if (checkFailed) return `${account}<div class="banner warn">${esc(googleAuthCheckMessage())}</div>`;
  if (!allowed) {
    return `${account}<div class="decision-banner error">
      <h3>${esc(GOEDU_REQUIRED_MESSAGE)}</h3><p>Google 계정으로 진행할 수 있습니다.</p>
    </div>${lockedGoogleServicesHtml()}`;
  }
  if (!ready) return `${account}<div class="banner warn">${esc(googleAuthorizationMessage(g))}</div>`;
  return account;
}
function googleAccountSectionHtml(includeRefresh) {
  return `<div class="section-h section-head google-account-section-head"><span>Google 계정 준비</span>
    <div class="google-account-actions">${includeRefresh ? settingsRecheckButtonHtml() : ""}</div></div>
    <div class="panel">${googleLoginRowsHtml()}<p class="attendance-picture-guide"><button type="button" class="text-link" data-action="google-login-guide" data-preserve-issue="true">Google 로그인 방법 안내</button></p></div>
    ${googleAccountDecisionHtml()}
    ${loginWaitHtml()}`;
}
async function refreshComputerStatus() {
  S.computer = await call("computer_status");
  paintSettingsReadiness();
}
function ensureComputerStatus() {
  if ((S.computer && S.google) || S.computerLoading || hasCurrentSettingsStatusRequest()) return;
  S.computerLoading = true;
  const request = beginIssueRequest(false);
  Promise.all([
    S.computer ? Promise.resolve(S.computer) : call("computer_status"),
    S.google ? Promise.resolve(S.google) : call("google_status"),
  ])
    .then(([computer, google]) => {
      if (!ownsIssueRequest(request)) return;
      S.computer = computer; adoptGoogleStatus(google);
    })
    .catch((error) => handleCaughtError(error, request))
    .finally(() => { S.computerLoading = false; if (ownsIssueRequest(request)) paintSettingsReadiness(); });
}
function attachmentFolderRow(d) {
  const value = d.brity_download_dir || DEFAULT_ATTACHMENT_FOLDER;
  const status = S.attachmentFolderStatus;
  const statusLine = status
    ? `<p class="field-status ${status.ready ? "ok" : "bad"}" style="margin:8px 0 0">${esc(status.detail)}</p>`
    : "";
  return rawRow("첨부파일 다운로드 폴더", `<div class="field"><div class="folder-line">
      <input name="brity_download_dir" value="${esc(value)}">
      <button class="btn-tonal" data-action="attachment-folder-choose">폴더 선택</button>
    </div>${statusLine}</div>`);
}
function stepGoogleLogin() {
  ensureComputerStatus();
  const g = S.google;
  const title = S.login?.logging_out ? "Google 로그아웃을 확인하고 있어요"
    : S.login ? "Google 로그인을 확인하고 있어요"
    : g?.session_ended ? SESSION_ENDED_TEXT
    : googleAuthCheckFailed(g) ? "Google 계정 상태를 확인해 주세요"
    : g && g.logged_in && !isGoeduGoogleStatus(g)
    ? "이 계정으로는 진행할 수 없어요"
    : isGoeduGoogleStatus(g) && !isGoogleReady(g)
      ? "Google 권한을 다시 확인해 주세요"
    : isGoogleReady(g)
      ? "Google 계정으로 확인됐어요"
      : "Google 계정으로 로그인해 주세요";
  const lead = S.login?.logging_out
    ? "Teacher Manager의 Google 연결을 해제하고 있어요. 완료되면 이 화면에 표시돼요."
    : S.login
      ? "브라우저에서 Google 로그인을 마치면 이 화면에 자동으로 반영돼요."
    : googleAuthCheckFailed(g)
      ? (g.server_unreachable ? `${SERVER_UNREACHABLE_TEXT}. 로그인이 해제된 것으로 판단하지 않았습니다.` : "다시 점검을 눌러 현재 Google 계정 상태를 확인해 주세요.")
    : g && g.logged_in && !isGoeduGoogleStatus(g)
      ? "Teacher Manager 앱은 Google 계정으로 사용할 수 있습니다."
    : isGoeduGoogleStatus(g) && !isGoogleReady(g)
      ? "현재 Google 계정에서 필요한 권한을 다시 승인해 주세요."
    : isGoogleReady(g)
      ? "확인된 Google 계정으로 일정·할 일·출결 자료·출결 신고서·학급 단체톡을 사용할 수 있어요."
      : "일정·할 일·출결 자료·출결 신고서·학급 단체톡을 사용할 Google 계정으로 로그인해 주세요.";
  return `<h1>${title}</h1><p class="sub">${lead}</p>${googleAccountSectionHtml(true)}`;
}
async function validateGoogleLogin() {
  try {
    adoptGoogleStatus(await call("google_status"));
  } catch (error) {
    if (error instanceof StaleAccountResponse) throw error;
    return GOOGLE_AUTH_CHECK_MESSAGE;
  }
  if (googleAuthCheckFailed(S.google)) return S.google.server_unreachable ? SERVER_UNREACHABLE_TEXT : GOOGLE_AUTH_CHECK_MESSAGE;
  if (S.google.session_ended) return SESSION_ENDED_TEXT;
  if (!S.google.logged_in) return FIELD_MESSAGES["google-login"];
  if (!isGoogleReady(S.google)) return googleAuthorizationMessage(S.google);
  return "";
}
// Where the paid AI subscription is chosen: setup step 8's tab in the wizard, the 연결 window at Home.
function aiPickWhereText() {
  return S.mode === "wizard" ? "유료 AI 구독은 8단계 Google Workspace · AI 연결의 AI 연결 탭에서 골라요."
    : "유료 AI 구독은 [연결 → AI 연결]에서 골라요.";
}
function settingsSectionHtml(d, includeGoogle = true) {
  // 이 화면에서 확인: 제품에 포함된 Python · 문서 읽기 · Microsoft Edge WebView2
  ensureComputerStatus();
  if (d.autostart === undefined) d.autostart = true;
  if (d.error_reports_enabled === undefined) d.error_reports_enabled = true;
  ensureHotkeyState(d);
  return `<div id="settings-readiness">${computerSectionHtml(includeGoogle)}</div>
    <div class="section-h">${SETTINGS_ROW_NAMES.section}</div>
    ${formTable(
      hotkeyRow(d) +
      rawRow(SETTINGS_ROW_NAMES.autostart,
        `<div class="field"><label class="check" style="margin:0"><input type="checkbox" name="autostart" ${d.autostart ? "checked" : ""}> 켜기</label></div>`) +
      rawRow("오류 자동 보고",
        `<div class="field"><label class="check" style="margin:0"><input type="checkbox" name="error_reports_enabled" ${d.error_reports_enabled ? "checked" : ""}> 켜기</label><span class="hint">문제 화면이 뜨면 어느 작업에서 무엇이 잘못됐는지를 개발자에게 자동으로 보내요.</span></div>`) +
      attachmentFolderRow(d)
    )}
    <p class="hint">오래된 Excel·PowerPoint 파일(.xls·.ppt)은 Microsoft Office나 한컴오피스(한셀·한쇼)가 있으면 읽어요. 오래된 Word 파일(.doc)은 Microsoft Office가 없어도 프로그램이 직접 읽어요. 읽지 못한 파일은 빼고 처리한 뒤 알려 드려요.</p>
    <p class="hint">메시지 본문과 읽어낸 첨부 내용은 분석을 위해 ${esc(aiCompany(aiProvider(d)).sendTo)} 전송돼요. ${aiIsCli(aiProvider(d)) ? "" : "사진과 스캔 PDF는 파일 화면도 함께 전송돼요. "}${aiPickWhereText()}</p>`;
}
function stepSettings() {
  return `
    <h1>이 컴퓨터에서의 동작을 정할게요</h1>
    <p class="sub">경기도교육청 Brity messenger에서 쪽지를 띄우고 단축키를 누르면 화면에서 직접 읽어 바로 Google에 등록해요.</p>
    ${settingsSectionHtml(S.draft.bridge, false)}`;
}
function syncMessengerDraft() {
  S.draft.bridge.hotkey = S.draft.bridge.hotkey || DEFAULT_HOTKEY;
  const auto = document.querySelector('[name="autostart"]');
  if (auto) S.draft.bridge.autostart = auto.checked;
  const report = document.querySelector('[name="error_reports_enabled"]');
  if (report) S.draft.bridge.error_reports_enabled = report.checked;
  const folder = document.querySelector('[name="brity_download_dir"]');
  if (folder) S.draft.bridge.brity_download_dir = folder.value.trim();
}
async function validateAttachmentFolder() {
  syncMessengerDraft();
  const status = await call(
    "check_attachment_folder", S.draft.bridge.brity_download_dir || DEFAULT_ATTACHMENT_FOLDER
  );
  S.attachmentFolderStatus = status;
  if (!status.ready) { render(); return status.detail; }
  return "";
}
async function validateSettings() {
  syncMessengerDraft();
  const rows = [];
  const folderProblem = await validateAttachmentFolder();
  if (folderProblem) rows.push(issue("settings.attachment-folder", "brity_download_dir", folderProblem));
  const googleProblem = await validateGoogleLogin();
  if (googleProblem) rows.push(issue("settings.google-login", "google-login", googleProblem));
  setFieldIssues(rows);
  if (rows.length) render();
  return firstIssueMessage(rows);
}

// 숫자에 직접 기대지 않도록 함수를 이름으로 둔 뒤 배선한다.
stepBodies[2] = stepGoogleLogin;
validators[2] = validateGoogleLogin;
stepBodies[3] = stepIdentity;
validators[3] = validateIdentity;
stepBodies[4] = stepDay;
validators[4] = validateDay;
stepBodies[5] = stepTimetable;
validators[5] = validateTimetable;
stepBodies[6] = stepRoster;
validators[6] = validateRoster;
stepBodies[7] = stepSettings;
validators[7] = validateSettings;
stepBodies[8] = stepConnect;
validators[8] = validateConnect;

bindActions({
  "settings-refresh": async (_el, request) => {
    settingsRefreshRunning = true;
    paintSettingsRefreshButton();
    try {
      const done = await refreshSettingsStatus(request);
      // The Helper row lives in home_checks; re-read it or a stopped Helper stays `정상` (R6-4).
      invalidateCardChecks("settings");
      await refreshChecks();
      paintSettingsReadiness();
      return done;
    } finally {
      settingsRefreshRunning = false;
      paintSettingsRefreshButton();
    }
  },
  "goto-settings": async () => {
    // 연결 화면에서 로그인 문제를 발견해 설정으로 보낸 경우에는 출발 화면을 기억한다.
    // 선생님이 로그인을 마치면 별도 "다시 불러오기" 없이 그 화면으로 돌아가
    // Calendar·Tasks 목록을 자동으로 다시 읽는다.
    googleLoginResumeGeneration += 1;
    googleLoginResumeContext = captureGoogleResumeContext();
    if (S.mode === "wizard") { await goStepAsync(2); return; }
    await openCard("settings");
  },
  "attachment-folder-choose": async (_el, request) => {
    syncMessengerDraft();
    const result = await call(
      "choose_attachment_folder", S.draft.bridge.brity_download_dir || ""
    );
    if (result.cancelled) return;
    S.draft.bridge.brity_download_dir = result.path;
    editDirtyFields.add("brity_download_dir");
    S.attachmentFolderStatus = await call("check_attachment_folder", result.path);
    render();
    await autoSaveSettings(false, request);
  },
  "hk-record": async () => {
    syncMessengerDraft();
    await stopHotkeyRecording();
    await call("hotkey_recording_start");
    hotkeyCapture.generation += 1;
    hotkeyCapture.active = true;
    hotkeyCapture.paused = true;
    hotkeyCapture.down.clear();
    hotkeyCapture.captured.clear();
    S.hk.recording = true;
    S.hk.status = { kind: "ok", text: "원하는 조합을 눌러 주세요" };
    hotkeyCapture.timer = setTimeout(() => {
      stopHotkeyRecording("시간이 지나 취소했어요. 다시 눌러 주세요").then(render);
    }, 15000);
    render();
  },
  // [키 확인] (and, for OpenAI/Anthropic, [모델 목록 새로 받기]): Gemini reads Flash-Lite's metadata
  // only (AI-KEY-04); the others make one model-list call. Nothing is generated.
  "check-key": async (el) => {
    const provider = AI_COMPANIES.some(c => c.id === el?.dataset?.provider) ? el.dataset.provider : "gemini";
    if (S.aiChecking?.[provider]) return;
    syncGeminiDraft();
    const key = String(S.draft.bridge[`${provider}_api_key`] || "").trim();
    S.aiChecking = { ...(S.aiChecking || {}), [provider]: true };
    let r;
    try {
      // Inside try: a failed first paint must still clear the busy flag (OBS-10, LOCK-10).
      paintAiSection(false);
      r = provider === "gemini"
        ? await call("verify_gemini_key", key)
        : await call("ai_check_key", provider, key);
    } catch (error) {
      S.aiChecking = { ...S.aiChecking, [provider]: false };
      try { paintAiSection(false); } catch (paintError) { console.error(paintError); }
      throw error;
    }
    S.aiChecking = { ...S.aiChecking, [provider]: false };
    // The answer is about the key that was in the box when [키 확인] was pressed. A key typed or
    // pasted since then has not been checked: it stays 확인 전, never green.
    syncGeminiDraft();
    const sameKey = String(S.draft.bridge[`${provider}_api_key`] || "").trim() === key;
    // Orange = the teacher must act or look; green only for a confirmed key (state colors).
    const kind = r.status === "ok" ? "g" : "y";
    // Show which HTTP answer the company gave so a busy service is not mistaken for a bad key.
    const http = r.status !== "ok" && /^http \d{3}( [A-Za-z_]+)?$/.test(r.detail || "")
      ? ` (${aiCompany(provider).sendTo.replace(/(으로|로)$/, "")} 응답: HTTP ${r.detail.slice(5)})` : "";
    const result = sameKey ? { kind, text: aiKeyMessage(provider, r.status) + http, status: r.status, key } : null;
    if (provider === "gemini") S.keyStatus = result;
    else S.aiKeyStatus = { ...(S.aiKeyStatus || {}), [provider]: result };
    S.aiKeyTouched = { ...(S.aiKeyTouched || {}), [provider]: !sameKey };
    if (r.ai && typeof r.ai === "object") S.aiInfo = r.ai;
    render();
  },
  "ai-models-refresh": (el) => actions["check-key"](el),
  // AI-CLI-02 [설치하기] / [로그인하러 가기]: one press starts one run; nothing is repeated here.
  "ai-cli-login": (el) => aiCliStart(el, "login"),
  // AI-CLI-ACCT-01 (owner 2026-12-03): asked first; only [다른 계정으로 로그인] in the box starts the sign-out.
  "ai-cli-switch": (el) => {
    const provider = aiIsCli(el?.dataset?.provider) ? el.dataset.provider : "";
    if (!provider || provider === "agy_cli" || aiCliRunning(provider) || S.aiCliChecking?.[provider]) return;
    aiCliSwitchAsk(provider);
  },
  "ai-cli-cancel": async (el) => {
    const provider = aiIsCli(el?.dataset?.provider) ? el.dataset.provider : "";
    const kind = aiCliJob(provider)?.kind;
    if (!provider || !kind || !aiCliRunning(provider) || aiCliJob(provider).phase === "cancelling") return;
    // The answer is the job's real state; the poll already running draws how it ended.
    const r = await call(kind === "login" ? "ai_cli_login_cancel" : "ai_cli_install_cancel", provider);
    if (AI_CLI_RUNNING.includes(aiCliAdopt(provider, kind, r))) paintAiSection(true);
    else { syncGeminiDraft(); render(); }
  },
});
/* AI-CLI-ACCT-01: the confirm box sits on document.body, outside #app, so a repaint of the screen under it
   (a status answer, a tab badge) cannot remove it or its buttons while the teacher reads it. */
function aiCliSwitchAsk(provider) {
  document.querySelector(".ai-switch-overlay")?.remove();
  const holder = document.createElement("div");
  holder.innerHTML = `<div class="mg-overlay ai-switch-overlay"><section class="mg-dialog" role="dialog" aria-modal="true" aria-label="다른 계정으로 로그인">
    <p class="mg-say">지금 로그인한 계정에서 로그아웃하고 다른 계정으로 로그인해요.</p>
    <div class="mg-btns"><button type="button" class="btn-quiet" data-switch-answer="no">취소</button><button type="button" class="btn" data-switch-answer="yes">다른 계정으로 로그인</button></div></section></div>`;
  const overlay = holder.firstElementChild;
  overlay.addEventListener("click", (event) => {
    const answer = event.target?.closest?.("[data-switch-answer]")?.dataset?.switchAnswer;
    if (!answer) return;
    event.stopPropagation();
    overlay.remove();
    if (answer === "yes") aiCliStart({ dataset: { provider } }, "switch").catch(reportBackgroundFailure);
  });
  document.body.appendChild(overlay);
  requestAnimationFrame(() => overlay.querySelector("[data-switch-answer='no']")?.focus());
}
async function aiCliStart(el, kind) {
  const provider = aiIsCli(el?.dataset?.provider) ? el.dataset.provider : "";
  if (!provider || aiCliRunning(provider) || S.aiCliChecking?.[provider]) return;
  // AI-CLI-ACCT-01: the account switch is the sign-in's job (its state, poll and [취소]); it starts with the sign-out.
  const method = kind === "switch" ? "ai_cli_switch_account" : kind === "login" ? "ai_cli_login" : "ai_cli_install";
  if (kind === "switch") kind = "login";
  syncGeminiDraft();
  S.aiCliJob = { ...(S.aiCliJob || {}), [provider]: { kind, phase: method === "ai_cli_switch_account" ? "logout" : kind === "login" ? "waiting" : "download", received: 0, total: 0, message: "" } };
  let r;
  aiCliAsking[provider] = true;
  try {
    // Inside try: a failed first paint must still clear the running mark (OBS-10, LOCK-10).
    paintAiSection(false);
    r = await call(method, provider);
  } catch (error) {
    S.aiCliJob = { ...S.aiCliJob, [provider]: null };
    try { paintAiSection(false); } catch (paintError) { console.error(paintError); }
    throw error;
  } finally { aiCliAsking[provider] = false; }
  if (r && r.started === false) {
    // Another install or sign-in is running: say so, and keep following that one if it is this program's.
    S.aiCliJob = { ...S.aiCliJob, [provider]: { kind, phase: "failed", received: 0, total: 0, message: typeof r.message === "string" ? r.message : "" } };
    syncGeminiDraft(); render();
    return;
  }
  if (AI_CLI_RUNNING.includes(aiCliAdopt(provider, kind, r))) paintAiSection(true);
  else { syncGeminiDraft(); render(); }
}
// The daily update box is one saved value of its own: saved when it is changed, read back.
document.addEventListener("change", (event) => {
  const box = event.target;
  if (!box?.matches?.("[data-ai-cli-auto]") || S.aiCliAutoSaving) return;
  const wanted = Boolean(box.checked);
  S.aiCliAutoSaving = true;
  const request = beginIssueRequest(false);
  Promise.resolve().then(() => call("ai_cli_set_auto_update", wanted))
    .then((r) => { if (S.aiInfo && typeof r?.enabled === "boolean") S.aiInfo = { ...S.aiInfo, cli_auto_update: r.enabled }; })
    .catch((error) => handleCaughtError(error, request))
    .finally(() => {
      S.aiCliAutoSaving = false;
      try { paintAiSection(true); } catch (paintError) { console.error(paintError); }
    });
});

/* ---------- 8단계: 모두 저장 ---------- */
function summaryRow(label, value) {
  return `<div class="row"><span class="name">${esc(label)}</span><span class="st">${esc(value || "—")}</span></div>`;
}
// X3 (owner 2026-12-02, 시안 가): the summary is grouped like the cards that set each value, under their own
// names (IDENTITY_ROW_NAMES, HOTKEY_OUT_*, LINK_GROUP_TITLES and the link rows, AI_PICK_ROW_NAMES, SETTINGS_ROW_NAMES),
// and every value is read from the draft that [모두 저장] saves.
function finishHotkeyOutText(keys) {
  const live = keys.filter(hotkeyOutApplies);
  const on = live.filter(hotkeyOut).map(key => HOTKEY_OUT_LABELS[key]);
  const off = live.filter(key => !hotkeyOut(key)).map(key => HOTKEY_OUT_LABELS[key]);
  return on.length ? on.join(" · ") + (off.length ? ` (끔: ${off.join(" · ")})` : "") : "끔";
}
function finishAiRows(d) {
  const provider = aiProvider(d), company = aiCompany(provider);
  const pick = AI_PICK_CARDS.find(card => card.id === provider)?.label || company.name;
  let rows = summaryRow(AI_PICK_ROW_NAMES.choice, pick);
  if (aiIsCli(provider)) {
    // The model and effort as the 연결 window shows them (aiCliModelOptions, aiCliEffortRow).
    const info = S.aiInfo?.cli?.[provider] || {};
    const models = Array.isArray(info.models) ? info.models : [];
    const fallback = typeof info.default_model === "string" ? info.default_model : "";
    const cliDefault = typeof info.cli_default === "string" ? info.cli_default : "cli-default";
    const chosen = aiModel(d, provider);
    const known = chosen === cliDefault || models.some(row => row.id === chosen);
    const selected = models.length ? (known ? chosen : fallback) : chosen;
    const row = models.find(item => item.id === selected);
    const model = !models.length && !S.aiInfo ? "불러오는 중…" : row ? (row.label || row.id) + (row.id === fallback ? " — 기본" : "")
      : selected === cliDefault || !selected ? (info.cli_default_label || "프로그램 기본값") : selected;
    rows += summaryRow(AI_PICK_ROW_NAMES.model, model);
    const levels = Array.isArray(info.efforts) ? info.efforts : [];
    if (levels.length) {
      const saved = aiChoice(d, `${provider}_effort`, "") || "";
      const level = levels.includes(saved) ? saved : levels.includes(info.default_effort) ? info.default_effort : "";
      rows += summaryRow(AI_PICK_ROW_NAMES.effort, level ? (AI_EFFORT_NAMES[level] || level) : "기본 (프로그램이 정한 값)");
    }
    return rows;
  }
  // The API-key routes (Gemini): 추론 강도 and the key row, as geminiSectionHtml draws them.
  const effort = aiEffort(d, provider);
  const shown = effort === "" && provider === "gemini" && aiModelEfforts(provider, aiModel(d, provider))?.includes("minimal") ? "minimal" : effort;
  rows += summaryRow(AI_PICK_ROW_NAMES.effort, AI_EFFORT_NAMES[shown] || shown);
  const keyed = String(d?.[`${provider}_api_key`] || "").trim();
  return rows + summaryRow(company.keyLabel || "API 키", keyed ? "입력함" : "입력 안 함 — 나중에 [연결 → AI 연결]에서 넣어요");
}
stepBodies[9] = function stepFinish() {
  const p = S.draft.profile, d = S.draft.bridge || {};
  // A wizard opened again at step 9 has not read the AI programs yet (step 8 reads them): read once, then redraw.
  if (!S.aiInfo && !aiInfoRequest) {
    ensureAiInfo();
    aiInfoRequest?.then(() => { if (S.mode === "wizard" && S.step === 9) render(); });
  }
  const unused = hotkeyOutUnusedFields();
  const link = ([idField, nameField, title]) => summaryRow(title, unused.has(idField) ? "꺼 둠" : (p[nameField] || "—"));
  const section = (title, rows) => `<div class="section-h">${esc(title)}</div><div class="panel">${rows}</div>`;
  const identityTitle = CARDS.find(card => card.key === "identity")?.title || "";
  return `
    <h1>설정을 저장할게요</h1>
    <p class="sub">아래 내용으로 저장하고 도우미를 시작한 뒤 홈으로 가요</p>
    ${section(identityTitle, summaryRow(IDENTITY_ROW_NAMES.name, p["선생님이름"]) + summaryRow(IDENTITY_ROW_NAMES.school, p["학교명"])
      + summaryRow(IDENTITY_ROW_NAMES.homeroom, p["담임여부"] === "예" ? `${p["담임학년"]}학년 ${p["담임반"]}반` : "담임 아님"))}
    ${section(AI_SECTION_TITLE, finishAiRows(d))}
    ${section(HOTKEY_OUT_TITLE, summaryRow(HOTKEY_OUT_LABELS.cal, finishHotkeyOutText([...HOTKEY_OUT_GROUPS.cal, "out_drive_files"]))
      + summaryRow(HOTKEY_OUT_LABELS.task, finishHotkeyOutText(HOTKEY_OUT_GROUPS.task))
      + summaryRow(HOTKEY_OUT_LABELS.chat, finishHotkeyOutText(HOTKEY_OUT_GROUPS.chat))
      + summaryRow(HOTKEY_OUT_LABELS.auto_outline, hotkeyOut("auto_outline") ? "켬" : "끔"))}
    ${section(LINK_GROUP_TITLES.cal, CAL_LINK_FIELDS.map(link).join(""))}
    ${section(LINK_GROUP_TITLES.task, taskLinkFields().map(link).join(""))}
    ${section(SETTINGS_ROW_NAMES.section, summaryRow(SETTINGS_ROW_NAMES.hotkey, prettyHotkey(d.hotkey || DEFAULT_HOTKEY))
      + summaryRow(SETTINGS_ROW_NAMES.autostart, d.autostart === false ? "끔" : "켬"))}
    ${finishFailureHtml()}
    <div class="foot">
      <button class="btn-prev" data-action="go-prev">${icon("chevron-left", "small")} 이전</button>
      <button class="btn" data-action="apply-all" data-busy-text="저장하는 중… (1~2분 걸릴 수 있어요)"${applyAllPending ? " disabled" : ""}>모두 저장</button>
    </div>`;
};
// Owner 2026-12-02: when the last step (finish_setup) fails, step 9 says what was saved, the cause
// the bridge gave, and offers [다시 시도] right above the buttons. Only a cause the bridge named is
// shown; without one the line says it was not confirmed (C11). The retry repeats only that last step.
function finishFailureHtml() {
  if (!S.finishFailure) return "";
  return `<div class="banner warn finish-failure" role="alert"><span><b>설정은 저장했지만 처음 설정을 마무리하지 못했어요.</b> ${esc(S.finishFailure.cause)}</span>`
    + `<button class="btn-tonal" data-action="finish-retry" data-busy-text="다시 시도하는 중…"${applyAllPending ? " disabled" : ""}>다시 시도</button></div>`;
}
function finishFailureCause(error) {
  const issue = error instanceof AppIssueError ? error.issue : null;
  const cause = String((issue && (issue.reason || issue.message)) || "").trim();
  return cause || "원인은 아직 확인하지 못했어요.";
}
function enterHomeAfterSetup(failedCount) {
  S.finishFailure = null;
  S.connectTab = "ai";
  S.mode = "home";
  S.checks = [];
  S.applyResults = null;
  S.firstHomeNotice = failedCount === 0;
  showToast(failedCount
    ? "일부 항목을 준비하지 못했어요 — 홈에서 확인해 주세요"
    : "설정을 모두 저장했어요");
  render();
}
// Returns false when the step failed and step 9 now shows why.
async function finishSetupStep(failedCount) {
  const owner = screenKey();
  try {
    await call("finish_setup");
  } catch (error) {
    if (error instanceof StaleAccountResponse) throw error;
    if (owner !== screenKey()) return false;
    S.finishFailure = { cause: finishFailureCause(error), failedCount };
    render();
    document.querySelector(".finish-failure")?.scrollIntoView({ block: "nearest" });
    return false;
  }
  if (owner !== screenKey()) return false;
  enterHomeAfterSetup(failedCount);
  return true;
}
// Step 9 has no footer, so every repaint re-created an enabled [모두 저장] while the
// gate check ran; one run at a time, and a stale gate result stays off other screens (OBS-17).
let applyAllPending = false;
bindActions({
  "apply-all": async () => {
    if (applyAllPending) return;
    applyAllPending = true;
    try { await applyAllOnce(); } finally {
      applyAllPending = false;
      if (S.mode === "wizard" && S.step === WIZARD_STEPS.length) render();
    }
  },
  "finish-retry": async () => {
    if (applyAllPending || !S.finishFailure) return;
    applyAllPending = true;
    try { await finishSetupStep(S.finishFailure.failedCount); } finally {
      applyAllPending = false;
      if (S.mode === "wizard" && S.step === WIZARD_STEPS.length) render();
    }
  },
});
async function applyAllOnce() {
    const owner = screenKey();
    S.finishFailure = null;
    try {
      adoptGoogleStatus(await call("google_status"));
    } catch (error) {
      setBanner("warn", GOOGLE_AUTH_CHECK_MESSAGE);
      return;
    }
    if (!isGoogleReady(S.google)) {
      setBanner("warn", googleAuthorizationMessage(S.google));
      return;
    }
    // 모두 저장 화면엔 격자 입력이 없다 — draft에 저장된 최신 값을 그대로 쓴다.
    if (attendanceUiEnabled() && !(await refreshAttendanceWizardGate())) {
      if (owner !== screenKey()) return;
      const message = attendanceWizardGateMessage();
      S.connectTab = "attendance";
      await goStepAsync(8);
      setAttendanceGateBanner(message);
      return;
    }
    await ensureGridLoaded();
    const bridgeToSave = {...S.draft.bridge};
    // HOTKEY-OUT-01: the six boxes are saved as the screen shows them, also when the draft never held them.
    for (const key of HOTKEY_OUT_FIELDS) bridgeToSave[key] = hotkeyOut(key);
    // An empty key box in the wizard never erases a saved key.
    for (const company of AI_COMPANIES) if (bridgeToSave[`${company.id}_api_key`] === "") delete bridgeToSave[`${company.id}_api_key`];
    const results = await call("apply_all", S.draft.profile, S.draft.grid, bridgeToSave);
    const failed = results.filter((r) => r.status === "failed");
    if (isHomeroomTeacher()) {
      // Sets intakeStartedAt once; a second PC's wizard changes nothing. It stays on this step
      // when it fails, and pressing again repeats nothing that matters.
      const finished = await dataCall("/v1/data/years/finish-setup", { requestId: newRequestId() });
      if (owner !== screenKey()) return;
      if (finished?.status !== 200) {
        setBanner(finished?.unknown || !finished?.status || finished.status >= 500 ? "muted" : "warn", dataFailureText(finished));
        return;
      }
    }
    // 성공이든 실패든 곧장 홈으로 — 실패 항목은 홈 점검이 이유를 보여준다.
    await finishSetupStep(failed.length);
}
bindActions({
  "dismiss-first-notice": () => { S.firstHomeNotice = false; render(); },
});

/* ---------- 화면별 문제 수집 ---------- */
function identityIssues() {
  const p = S.draft.profile;
  const rows = [];
  if (!p["선생님이름"]) rows.push(issue("identity.teacher-name", "선생님이름", FIELD_MESSAGES["선생님이름"]));
  if (!p["학교명"]) rows.push(issue("identity.school-name", "학교명", FIELD_MESSAGES["학교명"]));
  if (!p["학교급"]) rows.push(issue("identity.school-level", "학교급", FIELD_MESSAGES["학교급"]));
  if (!p["담임여부"]) rows.push(issue("identity.homeroom", "담임여부", FIELD_MESSAGES["담임여부"]));
  if (p["담임여부"] === "예") {
    if (!p["담임학년"]) rows.push(issue("identity.homeroom-grade", "담임학년", FIELD_MESSAGES["담임학년"]));
    if (!p["담임반"]) rows.push(issue("identity.homeroom-class", "담임반", FIELD_MESSAGES["담임반"]));
  }
  return rows;
}
function dayIssues() {
  const p = S.draft.profile;
  const rows = [];
  for (const [name, label] of DAY_TIME_FIELDS) {
    if (!TIME_PATTERN.test(p[name] || "")) {
      rows.push(issue(`identity.time.${name}`, name, `${label}을(를) 시:분으로 입력해 주세요.`));
    }
  }
  for (const name of DAY_LAST_FIELDS) {
    if (!/^[1-7]$/.test(p[name] || "")) {
      rows.push(issue(`identity.last-period.${name[0]}`, name, `${name[0]}요일 마지막 교시를 골라 주세요.`));
    }
  }
  return rows;
}
function connectIssues() {
  const p = S.draft.profile;
  const modes = linkModes();
  const homeroom = p["담임여부"] === "예";
  const rows = [];
  if (modes.cal === "existing") {
    if (!p["업무캘린더ID"]) rows.push(issue("connect.work-calendar", "업무캘린더ID", FIELD_MESSAGES["업무캘린더ID"], "messenger"));
    if (!p["학사일정캘린더ID"]) rows.push(issue("connect.school-calendar", "학사일정캘린더ID", FIELD_MESSAGES["학사일정캘린더ID"], "messenger"));
  } else {
    if (!p["업무캘린더이름"]) rows.push(issue("connect.work-calendar", "업무캘린더이름", "새로 만들 Calendar 이름을 적어 주세요.", "messenger"));
    if (!p["학사일정캘린더이름"]) rows.push(issue("connect.school-calendar", "학사일정캘린더이름", "새로 만들 Calendar 이름을 적어 주세요.", "messenger"));
    else if (p["업무캘린더이름"] && p["업무캘린더이름"] === p["학사일정캘린더이름"]) {
      rows.push(issue("connect.school-calendar", "학사일정캘린더이름", "두 Calendar 이름을 다르게 적어 주세요.", "messenger"));
    }
  }
  if (modes.task === "existing") {
    if (!p["업무Tasks목록ID"]) rows.push(issue("connect.work-tasks", "업무Tasks목록ID", FIELD_MESSAGES["업무Tasks목록ID"], "messenger"));
    if (homeroom && !p["담임안내Tasks목록ID"]) rows.push(issue("connect.homeroom-tasks", "담임안내Tasks목록ID", FIELD_MESSAGES["담임안내Tasks목록ID"], "messenger"));
  } else {
    if (!p["업무Tasks목록이름"]) rows.push(issue("connect.work-tasks", "업무Tasks목록이름", "새로 만들 Tasks 목록 이름을 적어 주세요.", "messenger"));
    if (homeroom && !p["담임안내Tasks목록이름"]) {
      rows.push(issue("connect.homeroom-tasks", "담임안내Tasks목록이름", "조종례 전달용 목록 이름을 적어 주세요.", "messenger"));
    } else if (homeroom && p["업무Tasks목록이름"] === p["담임안내Tasks목록이름"]) {
      rows.push(issue("connect.homeroom-tasks", "담임안내Tasks목록이름", "두 Tasks 목록 이름을 다르게 적어 주세요.", "messenger"));
    }
  }
  if (isGoogleReady(S.google)) {
    for (const [field, id] of Object.entries(p)) {
      if (!GOOGLE_TARGET_ID_FIELDS.includes(field) || !id || (field === "담임안내Tasks목록ID" && !homeroom)) continue;
      const kind = field.includes("Tasks") ? "tasklists" : "calendars";
      if (modes[kind === "tasklists" ? "task" : "cal"] !== "existing") continue;
      const read = S.listReads[kind];
      const status = S.googleTargetStatuses?.[field];
      const key = {"업무캘린더ID":"connect.work-calendar", "학사일정캘린더ID":"connect.school-calendar", "업무Tasks목록ID":"connect.work-tasks", "담임안내Tasks목록ID":"connect.homeroom-tasks"}[field];
      const inCurrentList = currentListRows(kind).some(row => row.id === id);
      // Keep waiting selections in validation/Next gates, but do not paint them
      // as failed connections. A returned list still awaits its target check.
      const pending = S.linkLoading && read?.context === googleListContext()
        && (read.phase === "pending" || (read.phase === "ready" && inCurrentList
          && (status?.id !== id || !status?.state)));
      if (pending) {
        rows.push({...issue(key, field, "현재 연결을 확인하고 있어요.", "messenger"), pending: true});
        continue;
      }
      if (read && !currentListRows(kind).some(row => row.id === id)) {
        rows.push({...issue(key, field, read.phase === "pending" ? "현재 목록을 확인하고 있어요."
          : read.phase === "failed" && S.listsPermissionMissing ? GRANT_MISSING_TEXT
          : `저장된 선택을 현재 목록에서 확인하지 못했어요. ${connectionRefreshHint()} 눌러 주세요.`, "messenger"),
          unread: read.phase === "failed"});
      }
    }
    for (const [field, status] of Object.entries(S.googleTargetStatuses || {})) {
      if (!GOOGLE_TARGET_ID_FIELDS.includes(field) || status.id !== p[field] || !p[field]) continue;
      if (field === "담임안내Tasks목록ID" && !homeroom) continue;
      if (modes[field.includes("Tasks") ? "task" : "cal"] !== "existing") continue;
      if (["unavailable", "check_failed"].includes(status.state)) {
        const key = {"업무캘린더ID":"connect.work-calendar", "학사일정캘린더ID":"connect.school-calendar", "업무Tasks목록ID":"connect.work-tasks", "담임안내Tasks목록ID":"connect.homeroom-tasks"}[field];
        const detail = status.state === "check_failed" ? googleTargetCheckFailedMessage() : status.detail;
        rows.push({...issue(key, field, detail, "messenger"), optional: status.state === "check_failed", unread: status.state === "check_failed"});
      }
    }
  }
  const aiKeyField = `${aiProvider(S.draft.bridge)}_api_key`;
  // AI-CLI-01: a program on this PC has no key to ask for.
  if (!aiIsCli(aiProvider(S.draft.bridge)) && !(S.draft.bridge[aiKeyField] || "").trim()) {
    // key는 선택(승인 결정 2026-07-14 §4⑦) — 홈 문제 집계에는 잡히지만 진행은 막지 않는다.
    // AI-PROVIDER-01: the key that counts is the chosen company's.
    rows.push({ ...issue("connect.gemini-key", aiKeyField, FIELD_MESSAGES[aiKeyField], "ai"), optional: true });
  }
  // HOTKEY-OUT-01: a Calendar or Tasks list whose output is turned off is not asked for anywhere
  // (this list feeds validateConnect, the home summary and the tab count).
  const unused = hotkeyOutUnusedFields();
  return unused.size ? rows.filter((row) => !unused.has(row.target)) : rows;
}

/* ---------- 점검 결과 요약 ---------- */
function uniqueChecks(rows) {
  const seen = new Set();
  return (rows || []).filter((row) => {
    if (seen.has(row.key)) return false;
    seen.add(row.key);
    return true;
  });
}
// 편집 중인 카드 — 그 카드의 입력칸은 저장된 점검 대신 현재 입력을 본다.
const WIZARD_CARD_BY_STEP = { 3: "identity", 4: "identity", 5: "timetable", 6: "timetable", 7: "settings", 8: "connect" };
function editingCard() {
  if (S.mode === "edit") return S.edit || "";
  if (S.mode === "wizard") return WIZARD_CARD_BY_STEP[S.step] || "";
  return "";
}
function effectiveChecks() {
  const editing = editingCard();
  const currentConnections = connectIssues();
  const saved = uniqueChecks(S.checks).filter(
    (row) => attendanceUiEnabled() || row.tab !== "attendance"
  ).map((row) => {
    if (checksRetry.dirtyCards.has(row.card)) return { ...row, ok: null,
      detail: checksRetry.failedAt ? "점검에 실패했어요. 다시 확인해 주세요." : "현재 상태를 점검하고 있어요." };
    if (row.card === "connect" && GOOGLE_TARGET_ID_FIELDS.includes(row.target) && isGoogleReady(S.google)) {
      const read = S.listReads[row.target.includes("Tasks") ? "tasklists" : "calendars"];
      // A restarted Home has an empty draft (finish_setup clears it): keep the saved check.
      const selected = S.draft.profile[row.target];
      if (selected && read?.context === googleListContext()) {
        const current = currentConnections.find(issue => issue.target === row.target);
        if (current) return {...row, ok: current.pending || current.unread ? null : false, pending: Boolean(current.pending), unread: Boolean(current.unread),
          detail: current.message, fix: current.pending || current.unread ? "" : current.message};
        const target = S.googleTargetStatuses?.[row.target];
        if (target?.id === selected && target.state === "ready") {
          return {...row, ok: true, pending: false, unread: false, detail: target.detail || "연결됨", fix: ""};
        }
      }
    }
    return row;
  });
  const kept = editing
    ? saved.filter((row) => !(row.card === editing && EDITABLE_TARGETS.has(row.target)))
    : saved;
  const fieldRows = Object.values(S.fieldIssues || {}).filter((row) => editing !== "connect" || !LIVE_CONNECT_TARGETS.has(row.target));
  if (editing === "connect") {
    // Programmatic changes need the same current validation as keyboard changes.
    fieldRows.push(...currentConnections.filter((row) => !fieldRows.some((existing) => existing.target === row.target)));
  }
  const live = fieldRows.map((row) => ({
    key: row.key, label: row.target, ok: row.pending || row.unread ? null : false, pending: Boolean(row.pending), unread: Boolean(row.unread),
    detail: row.pending || row.unread ? row.message : "", fix: row.pending || row.unread ? "" : row.message,
    card: editing || "", tab: row.tab || "", target: row.target,
  }));
  const rows = uniqueChecks(kept.concat(live)).filter(row => row.key !== "connect.class-space");
  if (attendanceUiEnabled() && isHomeroomTeacher()) {
    const state = classRoomReadiness(), pending = state === "loading";
    const unread = ["unverified", "read-failed", "account-required"].includes(state);
    const detail = classRoomReadinessMessage(state);
    rows.push({key:"connect.class-space", label:"학급 단체톡", card:"connect", tab:"attendance", target:"class-space",
      ok:pending || unread ? null : state === "ready", pending, unread, detail, fix:pending || unread || state === "ready" ? "" : detail});
    // WORK-CONNECT-01 (owner 2026-11-27): what the 조치할 일 tab listed is shown in 연결 → 출결 and counted here.
    // Only from a whole, current read of the year; otherwise no row (never green or amber from an old read, C6·C8).
    const work = attendanceConnectWork();
    if (work) {
      const parts = [];
      if (work.undecided) parts.push(`전달됐는지 모르는 메시지 ${work.undecided}건`);
      if (work.noEmail) parts.push(`Google 이메일 없는 학생 ${work.noEmail}명`);
      const text = parts.join(" · ");
      rows.push({key:"connect.attendance-work", label:"출결 확인할 일", card:"connect", tab:"attendance", target:"attendance-work",
        ok:!work.count, detail:work.count ? text : "없음", fix:work.count ? `${text} — [연결] → 출결에서 확인해 주세요.` : ""});
    }
  }
  if (connectionRefreshActive()) rows.push({key:"connect.refresh", label:"연결", card:"connect",
    tab:"", target:"", ok:null, pending:true, detail:"연결 확인 중…", fix:""});
  if (googleObservationPending()) {
    const pendingRows = rows.map(row => row.card === "connect" || row.target === "google-login"
      ? {...row, ok:null, pending:true, detail:"확인 중…", fix:""} : row);
    if (!pendingRows.some(row => row.key === "settings.google-login")) pendingRows.push({
      key:"settings.google-login", label:"Google 로그인과 권한", card:"settings", target:"google-login",
      ok:null, pending:true, detail:"확인 중…", fix:"",
    });
    return pendingRows;
  }
  if (!S.google) return rows;
  // The latest shared Google result wins over a previous home snapshot.
  const withoutGoogle = rows.filter((row) => !["settings.google-login", "settings.goedu-account", "settings.grant", "connect.google-login"].includes(row.key));
  const ready = isGoogleReady(S.google);
  // A check that did not finish is grey and never green or a task (LOGIN-17, C6, C8).
  const unread = googleAuthCheckFailed(S.google);
  const detail = ready ? (S.google.user || "") : unread ? googleUnreadText() : googleAuthorizationMessage(S.google);
  const googleRows = [{ key: "settings.google-login", label: "Google 로그인과 권한", ok: unread ? null : ready, unread, detail, fix: ready || unread ? "" : detail, card: "settings", target: "google-login" }];
  if (!ready) googleRows.push({ ...googleRows[0], key: "connect.google-login", card: "connect" });
  if (grantNeedsApproval(S.google)) {
    googleRows.push({ key: "settings.grant", label: "Google 권한", ok: false, detail: GRANT_MISSING_TEXT, fix: GRANT_MISSING_TEXT, card: "settings", target: "google-login" });
  } else if (ready && S.google.grant?.state === "check-failed") {
    googleRows.push({ key: "settings.grant", label: "Google 권한", ok: null, unread: true, detail: "확인하지 못했어요", fix: "", card: "settings", target: "google-login" });
  }
  return withoutGoogle.concat(googleRows);
}
function checksForCard(card) {
  return effectiveChecks().filter((row) => row.card === card);
}
function checksForTab(tab) {
  return effectiveChecks().filter((row) => row.tab === tab);
}
function unreadText(cards) {
  const names = (cards || []).map((key) => (CARDS.find((card) => card.key === key) || {}).title || (key === "attendance" ? "출결" : "")).filter(Boolean);
  return names.length && names.length <= 2 ? names.join(" · ") + " 상태를 확인하지 못했어요" : "일부 상태를 확인하지 못했어요";
}
function checkSummary(rows) {
  const counted = rows.filter((row) => row.ok !== null && row.ok !== undefined);
  const bad = counted.filter((row) => row.ok === false).length;
  const pending = rows.filter((row) => row.pending).length;
  const unreadRows = rows.filter((row) => row.unread && !row.pending);
  // The top chip names what it could not check (DESIGN.md order 7).
  const unreadCards = [...new Set(unreadRows.map((row) => row.card).filter(Boolean))];
  return { good: counted.length - bad, total: counted.length, bad, pending, unread: unreadRows.length, unreadCards };
}

/* ---------- 입력 즉시 재검사: 문제 표시와 숫자를 함께 줄인다 ---------- */
function currentScreenIssues() {
  if (S.mode === "edit") {
    if (S.edit === "identity") { syncProfileFields(); syncDayFields(); return identityIssues().concat(dayIssues()); }
    if (S.edit === "connect") { syncConnectFields(); return connectIssues(); }
    return null;
  }
  if (S.mode === "wizard") {
    if (S.step === 3) { syncProfileFields(); return identityIssues(); }
    if (S.step === 4) { syncDayFields(); return dayIssues(); }
    if (WIZARD_CARD_BY_STEP[S.step] === "connect") {
      syncConnectFields();
      return connectIssues().filter((row) => !row.optional);
    }
  }
  return null;
}
function updateTabBadges() {
  document.querySelectorAll("[data-tab-count]").forEach((el) => {
    const count = checkSummary(checksForTab(el.dataset.tabCount)).bad;
    el.textContent = count ? String(count) : "";
    el.style.display = count ? "" : "none";
  });
}
function updateIssueDom() {
  document.querySelectorAll("[name]").forEach((el) => {
    const name = el.getAttribute("name");
    if (!EDITABLE_TARGETS.has(name)) return;
    const wrap = el.closest(".field");
    if (!wrap) return;
    const message = fieldError(name);
    wrap.classList.toggle("has-error", Boolean(message));
    if (message) el.setAttribute("aria-invalid", "true");
    else el.removeAttribute("aria-invalid");
    let note = wrap.querySelector(".field-error");
    if (message) {
      if (!note) {
        note = document.createElement("span");
        note.className = "field-error";
        wrap.appendChild(note);
      }
      note.textContent = message;
    } else if (note) {
      note.remove();
    }
  });
  updateTabBadges();
}
function liveRevalidate() {
  const rows = currentScreenIssues();
  if (rows === null) return;
  replaceEditableIssues(rows);
  updateIssueDom();
}
document.addEventListener("input", (event) => {
  const target = event.target;
  const data = (target && target.dataset) || {};
  // 시간표 격자·하루일과 시/분은 name이 없는 입력 — 즉시 draft에 동기화해
  // [이전]·레일 이동 때 값이 유실되지 않게 한다 (2026-07-20 감사 H1·H2).
  if (data.grid !== undefined) { syncGridFields(); return; }
  if (data.dayHour !== undefined || data.dayMinute !== undefined) { liveRevalidate(); return; }
  const name = target && target.name;
  if (!name || !EDITABLE_TARGETS.has(name)) return;
  liveRevalidate();
});
document.addEventListener("input", (event) => {
  if (event.target && event.target.name === "class-space-name") {
    S.spaceDraftName = event.target.value;
  }
});

/* ---------- 처리 관측: 방금 작업 카드 ---------- */
const LIVE_STEPS = [["capture", "읽는 중"], ["analyze", "분석 중"], ["register", "등록 중"], ["done", "완료"]];
// "upload"(첨부파일을 Google Drive에 올리는 중)는 등록 단계 안의 일이라 같은 칸에 둔다 (DRIVE-ATT-01).
const LIVE_INDEX = { capture: 0, analyze: 1, upload: 2, register: 2, done: 3 };
function liveCardHtml() {
  const p = S.progress;
  if (!p || !p.active) return "";
  const failing = p.step === "fail";
  const doneAll = p.step === "done";
  const nowIndex = LIVE_INDEX[p.step] ?? 3;
  const failAt = failing ? (LIVE_INDEX[S.lastLiveStep] ?? 3) : -1;
  const parts = [];
  LIVE_STEPS.forEach(([key, label], i) => {
    let cls = "";
    if (failing) cls = i < failAt ? "done" : i === failAt ? "fail" : "";
    else if (doneAll) cls = "done";
    else cls = i < nowIndex ? "done" : i === nowIndex ? "now" : "";
    const mark = cls === "done" ? "✓" : cls === "fail" ? "✗" : String(i + 1);
    parts.push(`<div class="stepv ${cls}"><div class="sic">${mark}</div><div class="lb">${esc(label)}</div></div>`);
    if (i < LIVE_STEPS.length - 1) {
      const full = (doneAll || (!failing && i < nowIndex) || (failing && i < failAt)) ? " full" : "";
      parts.push(`<div class="sbar${full}"></div>`);
    }
  });
  const result = doneAll ? "result-ok" : failing ? "result-bad" : "";
  const title = doneAll ? "방금 작업 — 완료" : failing ? "방금 작업 — 실패" : "방금 작업 — 처리 중";
  const msg = (doneAll || failing) && p.message
    ? `<div class="live-msg ${doneAll ? "ok" : "bad"}">${esc(p.message)}</div>` : "";
  // AI-SHOWN-01 (owner 2026-12-02): while analysing, the AI and model this note is sent to, in grey over the steps.
  // The line is always there (empty outside analysing) so the card keeps one height through the run.
  const ai = `<div class="live-ai">${p.step === "analyze" && p.message ? esc(p.message) : "&nbsp;"}</div>`;
  return `<div class="live-card ${result}"><div class="live-title">${esc(title)}</div>${ai}<div class="steps">${parts.join("")}</div>${msg}</div>`;
}

/* ---------- 처리한 메시지 게시판 (owner 2026-11-20) ----------
   홈에는 메시지 한 건이 한 줄인 목록만 둔다. 줄을 누르면 메시지 창이 열리고, 원문·요약·
   등록 내역과 인쇄는 그 창 안에 있다. 글·날짜·상태는 파이썬(capture_view)이 만들어 주고
   화면은 받은 대로 그린다. 메시지에서 온 글은 esc()를 거친 글자로만 넣는다. */
const CAP_PAGE_SIZE = 10;
// BOARD-COLS-01 (owner 2026-11-27 「처리한 메시지에서 우선순위 열은 빼버려」): no 우선순위 column; 메시지 takes its width.
// X2 (owner 2026-12-02): 처리한 때 and 등록 leave the board; 발신자(이름과 보낸 때) and 수신자 come in. The rows
// keep the first-processing order (newest on top); the counts stay in the window's 등록내역 tab.
const CAP_COLUMNS = ["상태", "메시지", "발신자", "수신자", "첨부"];
// TAB-NAME-01 (owner 2026-11-26): the tab names.
// MSG-NAMES-01 (owner 2026-11-27): the names of the third tab, its two cards, the file column and the
// summary print button, each written once here.
const CAP_NAMES = {
  // LIST-NAME-01 (owner 2026-11-27): the one name of the Home list and of its window. X1 (owner 2026-12-02):
  // without the leading 처리한.
  list: "경기도교육청 Brity messenger 쪽지",
  listDetail: "메시지 원문 · 첨부파일 포함 내용 요약정리 · Google Calendar & Tasks 등록내역 · 인쇄하기",
  summaryTab: "첨부파일 포함 내용 요약정리",
  originalPrint: "원문 - 인쇄하기",
  recordTab: "Google Calendar & Tasks 등록내역",
  itemsCard: "Google Calendar & Tasks에 등록한 내역",
  filesCard: "Google Calendar에 등록한 쪽지 첨부파일",
  // FILES-TITLE-01 (owner 2026-12-02 「그렇게 해라」): the same card when no calendar item was registered.
  filesCardPlain: "쪽지 첨부파일",
  fileColumn: "로컬 컴퓨터에 저장된 파일",
  summaryPrint: "첨부파일 포함 정리내용 - 인쇄하기",
};
const CAP_TABS = [["original", "메시지 원문"], ["summary", CAP_NAMES.summaryTab], ["record", CAP_NAMES.recordTab]];
function captureChip(status) {
  const tone = ["g", "y", "r", "n"].includes(status?.tone) ? status.tone : "n";
  return badge(tone, status?.label || "");
}
/* NOTE-MERGE-01 (owner 2026-12-02 쪽지 통합): a tick box leads every row and [통합] sits at the right end of the
   card's head row. The box is its own control (ticking never opens the note); the rest of the row is one button
   that opens the note, as before. The picks are kept by source_hash, so they stay when the page changes.
   [통합] is always drawn: off with fewer than two picks. It asks Python for the plan (the notes in sending
   order, or why they cannot be merged), shows the confirm window, and only then asks for the merge; the helper
   removes what the picked notes registered and registers the merged note (capture_merge). */
const MERGE_SAY = "선생님이 서로 연관된다고 판단한 여러 쪽지의 내용을 통합할 때 사용하는 기능입니다. 이미 Google Calendar나 Tasks에 등록한 내용은 삭제되고 통합한 내용을 새롭게 등록합니다.";
const MERGE_NEED = "쪽지를 두 개 이상 골라 주세요";
function mergeNo(no) { return `<span class="mg-no">${esc(no)}</span>`; }
function capRowHtml(row) {
  const fresh = S.freshWhen && row.when === S.freshWhen ? '<span class="badge b">방금</span>' : "";
  const hash = String(row.source_hash || "");
  const on = Boolean(hash) && S.capPicks.has(hash);
  // NOTE-SYNC-01: a note whose registration another PC made is off only with the reason the server read gave.
  const pick = row.pickable ? "" : ` disabled title="${esc(row.pick_off_text || "원문이 저장되지 않은 기록은 통합할 수 없어요")}"`;
  return `<div class="cap-line mg-line${on ? " picked" : ""}" data-action="cap-open" data-source-hash="${esc(hash)}" data-when="${esc(row.when || "")}">
    <label class="cap-c mg-ck" data-action="cap-pick-area"><input type="checkbox" data-source-hash="${esc(hash)}"${on ? " checked" : ""}${pick} aria-label="통합할 쪽지로 고르기"></label>
    <button type="button" class="cap-rowbtn">
    <span class="cap-c">${captureChip(row.status)}</span>
    <span class="cap-c cap-msg"><span class="cap-preview" title="${esc(row.preview || "")}">${esc(row.preview || "")}</span>${fresh}</span>
    <span class="cap-c cap-cut" title="${esc(row.sender || "")}">${esc(row.sender || "—")}</span>
    <span class="cap-c cap-cut" title="${esc(row.recipients || "")}">${esc(row.recipients || "—")}</span>
    <span class="cap-c">${esc(row.attachments || "")}</span>
    </button>
  </div>`;
}
function mergeButtonHtml() {
  const can = S.capPicks.size >= 2;
  return `<span class="mg-acts"><button type="button" class="btn mg-merge" data-action="cap-merge" data-busy-text="확인 중" title="${can ? "" : MERGE_NEED}"${can ? "" : " disabled"}>통합</button></span>`;
}
function syncMergeButton() {
  const can = S.capPicks.size >= 2;
  document.querySelectorAll("#app .mg-merge").forEach((button) => { button.disabled = !can; button.title = can ? "" : MERGE_NEED; });
}
function mergeDialogHtml() {
  const ask = S.mode === "home" ? S.mergeAsk : null;
  if (!ask) return "";
  const picks = Array.isArray(ask.plan.picks) ? ask.plan.picks : [];
  const rows = picks.map((pick, index) => `<li class="mg-pick"><span class="mg-pick-n">${index + 1}</span><span class="mg-pick-t"><b>${esc(pick.title || "")}</b>
      <small>${esc(pick.line || "")}</small></span></li>`).join("");
  return `<div class="mg-overlay"><section class="mg-dialog" role="dialog" aria-modal="true" aria-labelledby="mg-title">
    <h2 id="mg-title">쪽지 ${picks.length}개를 하나로 통합할까요?</h2><ol class="mg-picks">${rows}</ol>
    <p class="mg-say">${esc(MERGE_SAY)}</p>
    <div class="mg-btns"><button type="button" class="btn-quiet" data-action="merge-cancel">취소</button><button type="button" class="btn" data-action="merge-go" data-busy-text="통합 시작 중">통합</button></div></section></div>`;
}
function capturePageNumbers(current, total) {
  if (total <= 1) return [1];
  const wanted = new Set([1, total]);
  let start = Math.max(1, current - 2);
  let end = Math.min(total, current + 2);
  if (current <= 3) end = Math.min(total, 5);
  if (current >= total - 2) start = Math.max(1, total - 4);
  for (let page = start; page <= end; page += 1) wanted.add(page);
  return [...wanted].sort((a, b) => a - b);
}
function capPagesHtml() {
  // The pager keeps its place (owner 2026-11-17): with one page, or none yet, both ends are disabled.
  const total = Math.max(1, S.capsTotalPages || 0);
  const current = Math.min(Math.max(1, S.capsPage || 1), total);
  const pages = capturePageNumbers(current, total);
  const numbered = [];
  pages.forEach((page, index) => {
    if (index && page - pages[index - 1] > 1) numbered.push('<span class="cap-page-gap">…</span>');
    numbered.push(`<button class="cap-page-number${page === current ? " current" : ""}" data-action="cap-page" data-page="${page}"${page === current ? ' aria-current="page"' : ""}>${page}</button>`);
  });
  return `<nav class="cap-pages" aria-label="${esc(CAP_NAMES.list)} 페이지">
    <button class="cap-page-move" data-action="cap-page" data-page="${current - 1}"${current === 1 ? " disabled" : ""}>이전</button>
    ${numbered.join("")}
    <button class="cap-page-move" data-action="cap-page" data-page="${current + 1}"${current === total ? " disabled" : ""}>다음</button>
  </nav>`;
}
function capListHtml() {
  let body;
  if (S.caps === null) {
    body = `<div class="row fill-center"><span class="st">기록을 불러오는 중이에요…</span></div>`;
  } else if (!S.caps.length) {
    // 못 읽은 것을 "없다"고 말하면 사실과 다른 단정 + 잘못된 행동 유도가 된다.
    body = S.capsError
      ? `<div class="row fill-center"><span class="st">기록을 불러오지 못했어요 — 잠시 뒤 홈을 다시 열어 보세요.</span></div>`
      : `<div class="row fill-center"><span class="st">아직 처리한 메시지가 없어요 — Brity 메시지에서 단축키를 눌러 보세요.</span></div>`;
  } else {
    // A short last page keeps the board's height with hidden one-line rows, so the pager stays in place
    // when the page changes (owner rule: buttons stay in place).
    const fillers = S.capsTotalPages > 1 ? Math.max(0, CAP_PAGE_SIZE - S.caps.length) : 0;
    body = `<div class="cap-line cap-headline mg-line" aria-hidden="true"><span class="cap-c"></span>${CAP_COLUMNS.map((name) => `<span class="cap-c">${name}</span>`).join("")}</div>`
      + S.caps.map(capRowHtml).join("")
      + `<div class="cap-line cap-filler mg-line" aria-hidden="true"><span class="cap-c"></span><span class="cap-c">${captureChip({ tone: "n", label: "-" })}</span></div>`.repeat(fillers);
  }
  // POS-KEEP-03: every page is as tall as the tallest page drawn so far (a row whose 등록 takes two
  // lines makes its page taller), so the pager does not move when the page changes.
  const keep = S.capsTotalPages > 1 && capBoardHeight ? ` style="min-height:${capBoardHeight}px"` : "";
  // HOME-GROUP-01 (owner 2026-11-30): on Home the board sits in one white card under a head that looks
  // like a tile's head (icon box, title, sub-line) and is not a button. The pager stays below the card.
  return `<section class="home-notes" aria-labelledby="home-notes-title"><div class="home-notes-head">
      <span class="icbox">${icon("mail")}</span>
      <span class="tx"><span class="tt" id="home-notes-title">${esc(CAP_NAMES.list)}</span>
      <span class="ds">${esc(CAP_NAMES.listDetail)}</span></span>${mergeButtonHtml()}</div>${
      // NOTE-SYNC-01: only while the restore pass is alive (C6). Grey on the white card (NOTICE-GROUND-01).
      S.capsRestore ? `<div class="banner muted cap-restoring" role="status"><span>${esc(NOTE_TEXT.NOTES_RESTORING_LINE)}</span></div>` : ""}
    <div class="panel cap-board"${keep}>${body}</div></section>${capPagesHtml()}`;
}
let capBoardHeight = 0;   // the tallest board drawn so far, in px with its fraction (516.34, not 516)
function rememberBoardHeight() {
  // Called after the board is drawn and after a window resize. The page's own height is read without the
  // kept minimum; the kept height only grows, on any page, so going back to a shorter page 1 does not move
  // the pager either. offsetHeight rounded the height and left the pager a fraction of a pixel off.
  const board = document.querySelector("#app .cap-board");
  if (!board) return;
  if (S.capsTotalPages <= 1 || !Array.isArray(S.caps) || !S.caps.length) { capBoardHeight = 0; board.style.minHeight = ""; return; }
  board.style.minHeight = "";
  const own = board.getBoundingClientRect().height;
  if (own > capBoardHeight) capBoardHeight = own;
  if (capBoardHeight) board.style.minHeight = `${capBoardHeight}px`;
}
window.addEventListener("resize", () => { if (S.mode === "home" || S.mode === "message") rememberBoardHeight(); });
function applyCapturePage(data) {
  S.caps = Array.isArray(data?.items) ? data.items : [];
  S.capsPage = Number(data?.page || 1);
  S.capsTotalPages = Number(data?.total_pages || 0);
  S.capsError = false;
  // NOTE-SYNC-01: the pass that brings the notes of another PC is going; a box the server read refused is unticked.
  S.capsRestore = data?.restore?.state === "running";
  capBoardReadAt = Date.now();
  S.caps.forEach((row) => { if (row && row.pick_off) S.capPicks.delete(String(row.source_hash || "")); });
}
async function loadCapturePage(page, options = {}) {
  if (S.capsLoading) return;
  S.capsLoading = true;
  try {
    applyCapturePage(await callWithLocalRecovery(() => call("capture_board_page", page, CAP_PAGE_SIZE)));
    if (options.markFresh) S.freshWhen = S.caps.length ? S.caps[0].when : "";
  } catch (error) {
    if (!options.quiet && S.caps === null) {
      S.caps = [];
      S.capsPage = 1;
      S.capsTotalPages = 0;
      S.capsError = true;
    }
  } finally {
    S.capsLoading = false;
    if (S.mode === "home") { render(); rememberBoardHeight(); }
    else if (S.mode === "message") {
      // The open message window stays as it is (its scroll and selection); only the list behind it changes.
      const background = document.querySelector("#app > .body");
      if (background) background.outerHTML = homeHtml(true);
      rememberBoardHeight();
    }
  }
}

/* 메시지 창 — 목록의 줄 하나를 눌렀을 때 뜨는 카드 창 (S.mode === "message"). 읽기만 하는 창이라
   닫을 때 저장할 것이 없다. 늦게 온 응답은 capDetailRequest로 버린다. */
let capDetailRequest = 0;
let capDetailOpenedAt = 0;
function openCaptureDetail(sourceHash, when) {
  if (S.mode !== "home") return undefined;
  S.capDetail = { sourceHash, when, tab: "original", phase: "loading", data: null };
  capDetailOpenedAt = Date.now();
  S.banner = null;
  S.mode = "message";
  render();
  return loadCaptureDetail();
}
/* NOTE-LOCK-READ-01 (LOCK/PEND, C6/C8): one read of the opened note at a time. A read asked while one is going
   (the window opening, a watch tick, a reload) does not start a second read that races it for the note's lock;
   it is folded into one more read after the current one ends, so the screen still shows a read made after the ask.
   A reply for a closed or replaced window is dropped (capDetailRequest). */
let capDetailRun = null;
function loadCaptureDetail() {
  const detail = S.capDetail;
  if (!detail) return Promise.resolve();
  if (capDetailRun && capDetailRun.detail === detail) {
    capDetailRun.again = true;
    return capDetailRun.promise;
  }
  const run = { detail, again: false, promise: null };
  capDetailRun = run;
  run.promise = (async () => {
    try {
      do {
        run.again = false;
        await readCaptureDetailOnce(detail);
      } while (run.again && S.capDetail === detail);
    } finally {
      if (capDetailRun === run) capDetailRun = null;
    }
  })();
  return run.promise;
}
async function readCaptureDetailOnce(detail) {
  if (S.capDetail !== detail) return;
  const token = ++capDetailRequest;
  const request = beginIssueRequest(true);
  try {
    const data = await call("capture_detail", detail.sourceHash, detail.when);
    if (token !== capDetailRequest || S.capDetail !== detail) return;
    if (data && data.found) {
      detail.data = data;
      detail.phase = "ready";
      detail.when = data.when || detail.when;
      // An outline started before this window was opened again is watched until it ends.
      if (data.outline?.run?.state === "running" && !capOutlineTimer) watchOutline(detail);
      // REREG-01: a [다시 등록하기] run asked before (or in another window) is watched the same way.
      if (["queued", "running"].includes(data.reregister?.state) && !capReregTimer) watchReregister(detail);
      if (["queued", "running"].includes(data.reanalyze?.state) && !capAgainTimer) watchReanalyze(detail);
      noteSyncAfterRead(detail);
    } else {
      detail.data = null;
      detail.phase = "missing";
    }
    render();
  } catch (error) {
    if (token !== capDetailRequest || S.capDetail !== detail) return;
    // A failed re-read keeps what is on screen. A failed first read is said plainly, and the
    // loading sentence always ends here, whoever owns the problem panel (OBS-01).
    if (!detail.data) detail.phase = "failed";
    render();
    if (!(error instanceof StaleAccountResponse)) showProblemIssue(error, request);
  }
}
function closeCaptureWindow() {
  S.capDetail = null;
  capDetailRequest += 1;
  stopOutlineWatch();
  stopReregisterWatch();
  stopReanalyzeWatch();
  clearProblemIssue();
  S.mode = "home"; S.banner = null; render();
  // The row behind may have changed while the window was open (a retry, a choice, the helper's own retry).
  loadCapturePage(S.capsPage || 1, { quiet: true });
}
function capturePrintButtonsHtml() {
  // CAP-PRINT-01 (owner 2026-11-26): the opened tab's own print button only, in the title bar; the third tab
  // has none. ONE-AGAIN-BUTTON-01 (owner 2026-12-04): the 요약정리 card's one button is [다시 분석], on its heading.
  const detail = S.capDetail && S.capDetail.phase === "ready" ? S.capDetail : null;
  const d = detail ? detail.data : null;
  const tab = detail?.tab || "original";
  const button = (part, label, on) => `<button type="button" class="win-act" data-action="cap-print" data-part="${part}"${on ? "" : " disabled"}>${esc(label)}</button>`;
  if (tab === "original") return `<span class="win-acts">${button("original", CAP_NAMES.originalPrint, Boolean(d?.print?.original))}</span>`;
  // An empty slot on the third tab keeps the title bar's height and the scrollbar gutter (.win-modal:has(.win-acts)),
  // so the title, the tabs and the title-line buttons stay in place when the tab changes (POS-KEEP-02).
  if (tab !== "summary") return `<span class="win-acts"></span>`;
  return `<span class="win-acts">${button("summary", CAP_NAMES.summaryPrint, Boolean(d?.print?.summary))}</span>`;
}
/* MSG-TAB-BUTTONS-01 (owner 2026-11-27; ONE-AGAIN-BUTTON-01 2026-12-04: the old 정리하기 button is gone, [다시 분석]
   stands in its place): [다시 분석] is drawn only on the 첨부파일 포함 내용정리 tab,
   [다시 등록하기] only on the Google Calendar & Tasks 등록내역 tab, neither on 메시지 원문. NOTE-BTN-01 (owner
   2026-12-02, replaces the two title-line slots): each sits at the right end of its tab's card heading, like
   [실패한 항목 다시 시도]. On its own tab a button is always drawn, disabled when it does not
   apply (its reason is its tooltip). The status chip and its sentence are a line of their own under the
   title line. STATUS-LINE-01 still holds: a note that is fine has no status line.
   R09: while [다시 등록하기] runs, the earlier failure box is not drawn beside the progress sentence;
   when the run ends the note is read again and shows that run's own result. */
function captureMetaHtml(d, tab) {
  const r = d.reregister || {};
  const busy = r.state === "queued" || r.state === "running";
  const fine = !busy && (d.status?.tone === "g" || ["등록할 것 없음", "등록 꺼 둠", "보내지 않음", "미리보기"].includes(d.status?.label));
  const tone = { warn: "warn", bad: "error" }[d.lead?.tone] || "muted";
  const lead = d.lead?.text && !busy ? `<div class="banner ${tone} cap-lead" role="status"><span>${esc(d.lead.text)}</span></div>` : "";
  // A reason of the other-PC gate (reason_code) is said once, on the 등록내역 card under its heading.
  const why = busy ? String(r.progress_text || "") : (r.available || r.reason_code ? "" : String(r.reason || ""));
  const status = fine ? "" : `<div class="cap-meta">${captureChip(d.status)}${why ? `<span class="cap-rereg-why"${busy ? ' role="status"' : ""}>${esc(why)}</span>` : ""}</div>`;
  // NOTE-BTN-01 (owner 2026-12-02): [다시 등록하기] and [다시 분석] sit at the right end of their tab's card
  // heading, like [실패한 항목 다시 시도]; the title line keeps only the preview.
  // NOTE-MERGE-01: a merged note names its original notes under the title, numbered in sending order (not buttons).
  const lines = Array.isArray(d.merge?.lines) ? d.merge.lines : [];
  const origins = lines.length ? `<ol class="mg-origins" aria-label="통합한 원래 쪽지">${lines.map((line) =>
    `<li><span class="no">${mergeNo(line.no)}</span><span class="tx" title="${esc(line.text || "")}">${esc(line.text || "")}</span></li>`).join("")}</ol>` : "";
  return `<div class="cap-titlerow"><p class="cap-meta-preview">${esc(d.preview || "")}</p></div>${origins}${noteSyncLinesHtml(d)}${status}${lead}`;
}
/* REREG-01 (owner 2026-11-26): [다시 등록하기]. On its tab it is always there; it works only for a note that ended 등록 못 함
   (capture_view.reregister_view says why not). The run itself is the helper's: it rebuilds the note
   from what was saved and handles it as a hotkey press of that note. */
function captureReregisterHtml(d) {
  const r = d.reregister || {};
  const busy = r.state === "queued" || r.state === "running";
  const why = busy ? String(r.progress_text || "") : (r.available ? "" : String(r.reason || ""));
  // NOTE-SYNC-01: for a note whose registration another PC made, off until the server read allowed it (C6).
  const gate = noteGate(d);
  const open = gate.state === "here" || gate.state === "ok";
  const hint = !open && !busy ? gate.text : r.available && !busy ? "Brity로 돌아가지 않고 저장한 원문과 첨부파일로 다시 분석해 등록해요" : why;
  return `<button type="button" class="btn-tonal" data-action="cap-reregister" title="${esc(hint)}"${r.available && !busy && open ? "" : " disabled"}>AI로 처음부터 다시 등록</button>`;
}
/* REANALYZE-01 (owner 2026-12-03): [다시 분석] of a handled note (also 「등록할 것 없음」). Always drawn, the card's
   only button (ONE-AGAIN-BUTTON-01), off with its reason. It re-reads the files, re-makes the 요약정리 and fills the note's Google Drive
   folder; it never registers (that stays with [AI로 처음부터 다시 등록]), and a grey line says so. */
function captureReanalyzeHtml(d) {
  const r = d.reanalyze || {};
  const busy = r.state === "queued" || r.state === "running";
  const title = busy ? String(r.progress_text || "") : r.available ? String(r.hint || "") : String(r.reason || "");
  return `<button type="button" class="btn-tonal" data-action="cap-reanalyze" title="${esc(title)}"${r.available && !busy ? "" : " disabled"}>${busy ? "다시 분석하는 중…" : "다시 분석"}</button>`;
}
function captureReanalyzeFootHtml(d) {
  const r = d.reanalyze || {};
  const busy = r.state === "queued" || r.state === "running";
  // The sentence of a stopped fetch is the orange line under the heading (noteFilesNoteHtml), not a second grey one here.
  const f = d.synced?.files || {};
  const last = r.last?.text && !(f.state === "stopped" && f.text && String(r.last.text) === String(f.text)) ? String(r.last.text) : "";
  const lines = [busy ? String(r.progress_text || "") : last, String(r.hint || "")].filter(Boolean);
  return lines.map((text, index) => `<p class="cap-foot"${busy && !index ? ' role="status"' : ""}>${esc(text)}</p>`).join("");
}
let capAgainTimer = null;
let capAgainWatch = 0;
function stopReanalyzeWatch() {
  capAgainWatch += 1;
  if (capAgainTimer) { clearTimeout(capAgainTimer); capAgainTimer = null; }
}
function watchReanalyze(detail) {
  // Reads the opened note again until its [다시 분석] ends; the run goes on when the window closes.
  stopReanalyzeWatch();
  const watch = capAgainWatch;
  const tick = async () => {
    capAgainTimer = null;
    if (watch !== capAgainWatch || S.capDetail !== detail || S.mode !== "message") return;
    await loadCaptureDetail();
    if (watch !== capAgainWatch || S.capDetail !== detail || S.mode !== "message") return;
    const r = detail.data?.reanalyze || {};
    if (r.state === "queued" || r.state === "running") { capAgainTimer = setTimeout(tick, 2500); return; }
    if (r.last?.text) showToast(r.last.text);
    const run = detail.data?.outline?.run || {};
    if (run.state === "running") watchOutline(detail);   // the new 요약정리 is still being made
  };
  capAgainTimer = setTimeout(tick, 2000);
}
/* DRIVE-NOTE-FOLDER-01 (owner 2026-12-03): the note's Google Drive folder (원문 · 첨부파일 · 요약정리). Green only
   for a folder the server answered as there in this PC's last sync (C6), orange when the teacher has to act, grey
   otherwise. [Google Drive 폴더 열기] is always drawn, off until the folder exists. */
function captureDriveCardHtml(d) {
  const g = d.drive_note || {};
  const chip = g.state === "ready" ? { tone: "g", label: "폴더 있음" }
    : g.state === "partial" ? { tone: "y", label: "일부만 넣음" }
      : ["permission", "storage-full"].includes(g.state) ? { tone: "y", label: "확인 필요" }
        // DRIVE-BACKFILL-01: the helper is making the folders of older notes by itself (grey: not settled yet).
        : g.state === "backfill-running" ? { tone: "n", label: "만드는 중…" }
          : g.state === "backfill-queued" ? { tone: "n", label: "차례 기다리는 중" }
            : { tone: "n", label: g.state ? "만들지 못함" : "아직 없음" };
  const why = g.url ? (g.name ? `Google Drive 폴더 「${g.name}」를 열어요` : "") : "아직 Google Drive 폴더가 없어요";
  return `<section class="cap-card"><div class="cap-card-head"><h2>Google Drive 폴더</h2>${captureChip(chip)}<span class="cap-card-acts"><button type="button" class="btn-tonal" data-action="cap-drive-folder" title="${esc(why)}"${g.url ? "" : " disabled"}>Google Drive 폴더 열기</button></span></div>
      <p class="cap-say">${esc(g.text || "")}</p>${g.name ? `<p class="cap-foot">${esc(g.name)}${g.at ? ` · 마지막 확인 ${esc(g.at)}` : ""}</p>` : ""}</section>`;
}
let capReregTimer = null;
let capReregWatch = 0;
function stopReregisterWatch() {
  capReregWatch += 1;
  if (capReregTimer) { clearTimeout(capReregTimer); capReregTimer = null; }
}
function watchReregister(detail) {
  // Reads the opened note again until its run ends; the run goes on when the window closes.
  stopReregisterWatch();
  const watch = capReregWatch;
  const tick = async () => {
    capReregTimer = null;
    if (watch !== capReregWatch || S.capDetail !== detail || S.mode !== "message") return;
    await loadCaptureDetail();
    if (watch !== capReregWatch || S.capDetail !== detail || S.mode !== "message") return;
    const r = detail.data?.reregister || {};
    if (r.state === "queued" || r.state === "running") { capReregTimer = setTimeout(tick, 2000); return; }
    if (r.last?.text) showToast(r.last.text);
    loadCapturePage(S.capsPage || 1, { quiet: true });   // the row behind the window changes too
  };
  capReregTimer = setTimeout(tick, 1500);
}
function captureTabsHtml(d, tab) {
  const buttons = CAP_TABS.map(([key, label]) => {
    const count = key === "record" ? Number(d.attention || 0) : 0;
    return `<button type="button" role="tab" aria-selected="${key === tab}" class="connect-tab${key === tab ? " active" : ""}" data-action="cap-tab" data-tab="${key}">
      <b class="tab-title">${esc(label)}${count ? `<span class="tab-count">${count}</span>` : ""}</b></button>`;
  }).join("");
  return `<div class="connect-tabs" role="tablist" aria-label="메시지 내용">${buttons}</div>`;
}
/* BRITY-FORMAT-01 — the body as it looked in Brity: one <p> per paragraph, one <span> per run.
   Text goes through esc(); a style value is written only when it has the allowed shape
   (#rrggbb, 6-40pt, true, a plain font name). Returns "" when there is no usable formatting,
   and the caller shows the plain text as before. Used by the 원문 tab and by print. */
function captureRichRunStyle(run, minPt) {
  const color = (value) => typeof value === "string" && /^#[0-9a-f]{6}$/.test(value);
  const style = [];
  if (color(run.color)) style.push(`color:${run.color}`);
  if (color(run.background)) style.push(`background-color:${run.background}`);
  // minPt: inside a table the note's 7-8pt letters are drawn at a size that can be read.
  if (typeof run.size_pt === "number" && run.size_pt >= 6 && run.size_pt <= 40) style.push(`font-size:${Math.round(Math.max(run.size_pt, minPt || 0) * 10) / 10}pt`);
  if (run.bold === true) style.push("font-weight:700");
  if (run.underline === true) style.push("text-decoration:underline");
  if (typeof run.font === "string" && /^[0-9A-Za-z가-힣 _-]{1,40}$/.test(run.font)) style.push(`font-family:'${run.font}','Malgun Gothic',sans-serif`);
  return style.join(";");
}
/* BRITY-TABLE-01 — a table of the note is drawn as a table: the rows, columns and merged cells
   the capture stored, header rows in <thead>, a cell's lines as its own <p>s with their run
   styles. A cell is never drawn as text with a divider between cells. A link the capture stored
   an https address for is opened by the app's own opener (link-open); the window never
   navigates. On paper a link is its text only. */
const CAPTURE_TABLE_MIN_PT = 9;
const CAPTURE_TABLE_SHORT = 8;
function captureRichRunHtml(run, forPrint, minPt) {
  const style = captureRichRunStyle(run, minPt);
  if (!forPrint && typeof run.href === "string" && /^https:\/\/[^\s"'<>`\\]{4,1990}$/.test(run.href)) {
    return `<button type="button" class="cap-link" data-action="link-open" data-url="${esc(run.href)}" title="${esc(run.href)}" style="${style}">${esc(run.text)}</button>`;
  }
  return `<span style="${style}">${esc(run.text)}</span>`;
}
function captureRichParagraphHtml(runs, forPrint, minPt) {
  const spans = (Array.isArray(runs) ? runs : []).filter((run) => run && typeof run.text === "string" && run.text)
    .map((run) => captureRichRunHtml(run, forPrint, minPt)).join("");
  return `<p>${spans || "<br>"}</p>`;
}
function captureRichTableHtml(table, paragraphs, forPrint) {
  const whole = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;
  const rows = Array.from({ length: table.rows }, () => []);
  table.cells.forEach((cell) => { if (cell && whole(cell.r, 0, table.rows - 1)) rows[cell.r].push(cell); });
  const head = whole(table.header_rows, 0, table.rows - 1) ? table.header_rows : 0;
  const minPt = forPrint ? 8 : CAPTURE_TABLE_MIN_PT;
  const cellHtml = (cell) => {
    const tag = cell.r < head ? "th" : "td";
    const lines = Array.isArray(cell.paras) && whole(cell.paras[0], 0, paragraphs.length - 1) && whole(cell.paras[1], cell.paras[0], paragraphs.length - 1)
      ? paragraphs.slice(cell.paras[0], cell.paras[1] + 1).map((runs) => captureRichParagraphHtml(runs, forPrint, minPt)).join("") : "";
    const span = `${whole(cell.rs, 2, 400) ? ` rowspan="${cell.rs}"` : ""}${whole(cell.cs, 2, 40) ? ` colspan="${cell.cs}"` : ""}`;
    const ground = typeof cell.bg === "string" && /^#[0-9a-f]{6}$/.test(cell.bg) ? ` style="background-color:${cell.bg}"` : "";
    // A cell of short words only ("준비물", "2-1반") is never broken inside a word.
    const short = Array.isArray(cell.paras) && paragraphs.slice(cell.paras[0], cell.paras[1] + 1)
      .every((runs) => Array.isArray(runs) && runs.reduce((sum, run) => sum + (run && typeof run.text === "string" ? run.text.length : 0), 0) <= CAPTURE_TABLE_SHORT);
    // A cell Brity drew centred (the capture measured it, 2026-11-26) is centred here too.
    const cls = [short ? "cap-nw" : "", cell.align === "center" ? "cap-ctr" : ""].filter(Boolean).join(" ");
    return `<${tag}${span}${cls ? ` class="${cls}"` : ""}${ground}>${lines}</${tag}>`;
  };
  const rowHtml = (cells) => `<tr>${cells.slice().sort((a, b) => a.c - b.c).map(cellHtml).join("")}</tr>`;
  return `<div class="cap-tbl-box"><table class="cap-tbl">${head ? `<thead>${rows.slice(0, head).map(rowHtml).join("")}</thead>` : ""}`
    + `<tbody>${rows.slice(head).map(rowHtml).join("")}</tbody></table></div>`;
}
function captureRichBodyHtml(o, forPrint) {
  const paragraphs = o.formatted && Array.isArray(o.formatted.paragraphs) ? o.formatted.paragraphs : [];
  if (!paragraphs.length || !paragraphs.every(Array.isArray)) return "";
  const starts = new Map();
  (Array.isArray(o.formatted.tables) ? o.formatted.tables : []).forEach((table) => {
    if (table && Array.isArray(table.cells) && Number.isInteger(table.rows) && table.rows > 0 && table.rows <= 400
        && Number.isInteger(table.first) && Number.isInteger(table.last) && table.first >= 0 && table.first <= table.last && table.last < paragraphs.length) starts.set(table.first, table);
  });
  let html = "";
  for (let at = 0; at < paragraphs.length;) {
    const table = starts.get(at);
    if (table) { html += captureRichTableHtml(table, paragraphs, forPrint); at = table.last + 1; }
    else { html += captureRichParagraphHtml(paragraphs[at], forPrint, 0); at += 1; }
  }
  return html;
}
/* ATT-OPEN-01 (owner 2026-11-26): an attachment name in 원문, 종합 정리 and 등록 내역 opens the file from
   this PC with its default program (the bridge checks it is this note's very file); the Drive link is
   used only when this PC no longer has it. On paper the names stay plain text. */
function captureFileLinkHtml(name) {
  return `<button type="button" class="cap-link cap-file-link" data-action="cap-file-open" data-name="${esc(name)}" title="이 컴퓨터에서 열기">${esc(name)}</button>`;
}
function captureFileNames(d) {
  const names = [];
  const add = (name) => { if (typeof name === "string" && name.trim() && name !== "첨부파일" && !names.includes(name)) names.push(name); };
  (Array.isArray(d?.attachments?.files) ? d.attachments.files : []).forEach((file) => add(file?.name));
  (Array.isArray(d?.original?.attachments) ? d.original.attachments : []).forEach((file) => add(file?.name));
  (Array.isArray(d?.outline?.meta?.files) ? d.outline.meta.files : []).forEach(add);
  return names;
}
// Escaped text with each known file name made a link; the longest name is tried first.
function captureLinkFileNamesHtml(text, names) {
  const shown = names.map(esc).filter(Boolean).sort((a, b) => b.length - a.length);
  const safe = esc(text);
  if (!shown.length) return safe;
  const pattern = new RegExp(shown.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");
  const byShown = new Map(names.map((name) => [esc(name), name]));
  return safe.replace(pattern, (hit) => captureFileLinkHtml(byShown.get(hit) || hit));
}
// ORIG-HEAD-01 (owner 2026-11-26 「'발신자 : 조윤슬', 이런 식으로 명칭을 정확히 써줘」): the head of the note
// as labelled rows, read as the 종합 정리 header reads them (structure_summary.header_meta). null: the raw lines.
function captureHeadRowsHtml(h, forPrint) {
  if (!h || typeof h !== "object") return "";
  const text = (value) => (typeof value === "string" ? value.trim() : "");
  // h.file_rows: [{name, size}] — the size of the file on this PC (the one the link opens), "" when it is not here.
  const fileRows = (Array.isArray(h.file_rows) ? h.file_rows : []).filter((row) => row && typeof row.name === "string" && row.name.trim()).slice(0, 40);
  const fileCell = [...fileRows.map((row) => `${forPrint ? esc(row.name) : captureFileLinkHtml(row.name)}${text(row.size) ? ` (${esc(text(row.size))})` : ""}`),
    ...(text(h.files_note) ? [esc(text(h.files_note))] : [])].join("<br>");
  const rows = [["제목", esc(text(h.title))], ["발신자", esc(text(h.sender))], ["발송 날짜 및 시간", esc(text(h.sent))], ["수신인", esc(text(h.to))], ["첨부파일", fileCell]]
    .filter(([, value]) => value);
  if (forPrint) return `<table class="facts">${rows.map(([name, value]) => `<tr><th>${name}</th><td>${value}</td></tr>`).join("")}</table>`;
  return `<div class="cap-head"><dl>${rows.map(([name, value]) => `<dt>${name}</dt><dd>${value}</dd>`).join("")}</dl></div>`;
}
function captureOriginalTabHtml(d) {
  const whole = d.original || {};
  // NOTE-MERGE-01: a merged note shows ① ② … each original note as it was read, in sending order.
  if (Array.isArray(whole.merged) && whole.merged.length) {
    return whole.merged.map((one) => (one && one.saved ? captureOriginalOneHtml(d, one, String(one.no || ""))
      : `<section class="cap-card"><div class="cap-card-head"><h2>${mergeNo(String(one?.no || ""))} 메시지 원문</h2></div><p class="cap-say">${esc(one?.missing_text || "이 기록은 메시지 원문이 저장되지 않았어요.")}</p></section>`)).join("");
  }
  return captureOriginalOneHtml(d, whole, "");
}
function captureOriginalOneHtml(d, o, no) {
  if (!o.saved) return `<p class="sub fill-center">${esc(o.missing_text || "이 기록은 메시지 원문이 저장되지 않았어요.")}</p>`;
  const rich = captureRichBodyHtml(o);
  // With formatting: the lines read outside the body (title, sender, time, file rows) as text, then the body as it looked.
  const head = o.head ? captureHeadRowsHtml(o.head, false)
    : rich && o.formatted.head ? `<p class="cap-text cap-rich-head">${captureLinkFileNamesHtml(o.formatted.head, captureFileNames(d))}</p>` : "";
  const text = rich ? `${head}<div class="cap-rich">${rich}</div>` : `${o.head ? head : ""}<p class="cap-text">${esc(o.body)}</p>`;
  const body = o.body
    ? `<section class="cap-card"><div class="cap-card-head"><h2>${no ? `${mergeNo(no)} ` : ""}메시지 원문</h2></div>${text}</section>` : "";
  // ORIG-NO-ATT-TEXT-01 (owner 2026-11-27 「메시지 원문에서 첨부파일 안의 내용을 보여주지 마. … 그냥 링크 달고 실행시켜서
  // 보게 해」): the text read out of the attachments is not drawn here. Each attachment is a link that opens the file
  // (ATT-OPEN-01). The head rows already hold those links; a record without head rows gets them as one card.
  const names = o.head || no ? [] : captureFileNames(d);
  const links = names.length
    ? `<section class="cap-card"><div class="cap-card-head"><h2>첨부파일</h2><span class="badge n">${names.length}개</span></div>
        ${names.map((name) => `<h3 class="cap-file">${captureFileLinkHtml(name)}</h3>`).join("")}</section>` : "";
  return body + links;
}
/* SUMMARY-OUTLINE-02 — the outline summary of one note, 할 일 first (it replaced the tag outline of
   SUMMARY-OUTLINE-01). The outline drawn here was checked in Python against the note
   (brity_bridge/structure_summary.py): every sentence is the note's own letters. The program adds the
   header block (from the saved record), the box names, the task numbers and the step marks; the one
   text that is the AI's own words is a task title carrying the small grey "AI" mark. Nothing from
   the AI is drawn as HTML: tasks, boxes, lines and runs map to fixed markup here and every text
   goes through esc(). The same CSS is used on the screen and in the print document, so it lives in
   this one string. Colours are --tm-* tokens only and each has one meaning (SUMMARY-COLOR-01, owner
   2026-11-24; the --tm-ol-* set in app.css is for this card alone): red bold is a date, a time or
   a deadline; navy bold is a key word; each box has its own colour for its name, the bar left of
   the name and its small labels (orange = 주의, also the 주의 tag of one step); the sentences stay
   dark and grey is what the reader can skip. The app's state colours are not used here. Box names are drawn as the text that was saved. A saved
   value this cannot read draws nothing and the card then shows the plain button. */
const OUTLINE_TOKENS = ["--tm-ink", "--tm-ink2", "--tm-sub", "--tm-faint", "--tm-ghost", "--tm-frame", "--tm-line", "--tm-fill",
  "--tm-surface", "--tm-white", "--tm-ol-due", "--tm-ol-key", "--tm-ol-todo", "--tm-ol-warn", "--tm-ol-warn-soft",
  "--tm-ol-student", "--tm-ol-change", "--tm-ol-plan", "--tm-ol-contact", "--tm-ol-ref"];
// The colour of each box, by the name it was saved with. A name not listed here (and the grey
// 나와 관계없는 일) has no colour of its own.
const OUTLINE_BOX_CLASS = { "주의사항": "warn", "학생·학부모 안내": "student", "변경": "change", "예정": "plan", "문의처": "contact", "참고": "ref" };
const OUTLINE_CSS = ".ol{container-type:inline-size;font-size:16px;line-height:1.75;color:var(--tm-ink);word-break:keep-all;overflow-wrap:anywhere;text-align:left}"
  + ".ol *{box-sizing:border-box}"
  + ".ol ul,.ol ol{list-style:none;margin:0;padding:0}"
  + ".ol-d{color:var(--tm-ol-due);font-weight:700;border-bottom:2px solid var(--tm-ol-due)}"
  + ".ol-k{color:var(--tm-ol-key);font-weight:700}"
  + ".ol-todo{--ol-c:var(--tm-ol-todo)}.ol-c-warn{--ol-c:var(--tm-ol-warn)}.ol-c-student{--ol-c:var(--tm-ol-student)}.ol-c-change{--ol-c:var(--tm-ol-change)}"
  + ".ol-c-plan{--ol-c:var(--tm-ol-plan)}.ol-c-contact{--ol-c:var(--tm-ol-contact)}.ol-c-ref{--ol-c:var(--tm-ol-ref)}"
  // The header block: made by the program from the saved record, not by the AI.
  + ".ol-meta{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 14px;margin:0 0 10px;padding:10px 14px;font-size:14px;line-height:1.6;color:var(--tm-ink2);background:var(--tm-surface);border:1px solid var(--tm-line);border-radius:8px}"
  + ".ol-meta dl{display:contents;margin:0}"
  + ".ol-meta dt{color:var(--tm-sub);white-space:nowrap;margin:0}.ol-meta dd{margin:0;min-width:0}"
  + ".ol-mt{grid-column:1/-1;font-size:16px;font-weight:700;color:var(--tm-ink);margin:0 0 4px}"
  // A box: its name in a left column, its lines on the right; a thin line between boxes.
  + ".ol-row{display:grid;grid-template-columns:132px minmax(0,1fr);gap:0 16px;padding:14px 0;border-top:1px solid var(--tm-line)}"
  + ".ol-row.ol-todo{border-top:0;padding:8px 0 16px}"
  + ".ol-lab{align-self:start;margin:0;padding:0 0 0 8px;border:0;border-left:4px solid var(--ol-c,var(--tm-frame));font-size:15px;font-weight:700;line-height:1.75;color:var(--ol-c,var(--tm-sub))}"
  + ".ol-todo>.ol-lab{font-size:17px}"
  + ".ol-box{min-width:0}"
  + ".ol-sub{display:grid;grid-template-columns:88px minmax(0,1fr);gap:0 10px;margin:0 0 4px}"
  + ".ol-sub>span{color:var(--ol-c,var(--tm-sub));font-size:13px;font-weight:600;line-height:2.1}"
  // OUTLINE-BULLET-01: one set of marks by depth, here and in every copy of this card (print, Drive doc, notice picture).
  // 1. number -> a filled 6px dot (--tm-ink2; a step in order keeps its circled number) -> an 8x2px dash (--tm-faint).
  // A box line is a second-level line: the same dot. A mark stands where the line above starts its text; never the letter "·".
  + ".ol-li{position:relative;margin:0 0 4px;padding-left:20px}"
  + ".ol-li:before{content:\"\";position:absolute;left:7px;top:.69em;top:calc(.5lh - 3px);width:6px;height:6px;border-radius:50%;background:var(--tm-ink2)}"
  + ".ol-grey .ol-li,.ol-rest .ol-li,.ol-li.ol-g{color:var(--tm-sub);font-size:14.5px}"
  + ".ol-ext{color:var(--tm-ink2)}"
  + ".ol-hd{color:var(--tm-sub);font-size:13.5px;font-weight:400;margin-right:8px;padding-right:8px;border-right:1px solid var(--tm-frame)}"
  + ".ol-att{display:inline-block;margin-left:8px;padding:0 6px;font-size:12px;line-height:1.5;color:var(--tm-sub);background:var(--tm-fill);border-radius:4px;vertical-align:1px}"
  // 할 일: a numbered task with its title (and the deadline in amber), then the task's own lines.
  + ".ol-tk{padding:12px 0 6px;border-top:1px solid var(--tm-line)}.ol-tk:first-child{border-top:0;padding-top:0}"
  + ".ol-tk h4{position:relative;margin:0 0 6px;padding:0 0 0 26px;border:0;font-size:16.5px;font-weight:700;line-height:1.6;color:var(--tm-ink)}"
  + ".ol-no{position:absolute;left:0;top:0;color:var(--tm-ol-todo)}"
  + ".ol-pl h4{padding-left:0;font-size:15px;color:var(--tm-ink2)}.ol-pl .ol-st{padding-left:0!important}"
  + ".ol-due{margin-left:10px;white-space:nowrap}"
  // A date that is not a deadline (a meeting time, the task's only date): plain, no red, no line.
  + ".ol-when{margin-left:10px;font-size:14px;font-weight:400;color:var(--tm-sub);white-space:nowrap}"
  // The one text the AI wrote itself: a small quiet mark right after the title.
  + ".ol-hl{margin:0 0 12px;padding:10px 12px;background:var(--tm-surface);border:1px solid var(--tm-line);border-radius:8px}"
  + ".ol-hlt{margin:0;font-size:18px;font-weight:700;line-height:1.5;color:var(--tm-ink)}.ol-hls{margin:2px 0 0;font-size:15.5px;line-height:1.6;color:var(--tm-ink2)}"
  + ".ol-sum{display:inline-block;margin-left:6px;padding:0 5px;font-size:12px;font-weight:400;line-height:1.5;color:var(--tm-sub);background:var(--tm-fill);border:1px solid var(--tm-line);border-radius:4px;vertical-align:2px}"
  + ".ol-ai{display:inline-block;margin-left:6px;padding:0 4px;font-size:12px;font-weight:400;line-height:1.4;color:var(--tm-sub);border:1px solid var(--tm-line);border-radius:4px;vertical-align:2px}"
  + ".ol-src{margin:-4px 0 6px;padding-left:26px;font-size:13px;line-height:1.5;color:var(--tm-sub)}"
  // OUTLINE-WRITE-01: the task's lead sentence, a part heading of a written box, the note's own sentence under a line
  // that was not cleared (a quiet block with a left rule), a line that may not be in the note, and the 확인 범위 lines.
  + ".ol-lead{margin:0 0 6px;padding-left:26px;font-size:16px;line-height:1.7;color:var(--tm-ink)}.ol-pl .ol-lead{padding-left:0;font-size:15px;color:var(--tm-ink2)}"
  + ".ol-ldn{margin:0 0 6px!important;padding-left:26px!important}"
  + ".ol-subw{margin:0 0 8px}.ol-subh{margin:0 0 2px;padding:0;border:0;font-size:14px;font-weight:700;line-height:1.9;color:var(--ol-c,var(--tm-sub))}"
  + ".ol-li.ol-q,.ol-nt>li.ol-q{margin:2px 0 6px;padding:4px 10px;font-size:14.5px;line-height:1.65;color:var(--tm-ink2);background:var(--tm-surface);border-left:3px solid var(--tm-frame);border-radius:0 6px 6px 0}"
  + ".ol-li.ol-q:before,.ol-nt>li.ol-q:before{display:none}"
  + ".ol-inv>.ol-hd{color:var(--tm-ol-warn);border-right-color:var(--tm-ol-warn);font-weight:700}"
  + ".ol-morep{margin:2px 0 0;font-size:13px;color:var(--tm-sub)}"
  + ".ol-scope{margin:14px 0 0;padding:10px 14px;background:var(--tm-surface);border:1px solid var(--tm-line);border-radius:8px;font-size:13px;line-height:1.7;color:var(--tm-sub)}"
  + ".ol-scope h5{margin:0 0 2px;padding:0;border:0;font-size:13px;font-weight:700;color:var(--tm-sub)}.ol-scope p{margin:0}.ol-scope p.ol-scw{color:var(--tm-ol-warn)}"
  + ".ol-st{padding-left:26px!important}"
  + ".ol-st>li{position:relative;margin:0 0 6px;padding-left:26px}.ol-st.ol-one>li{padding-left:0}"
  + ".ol-n{position:absolute;left:0;top:0;font-weight:700;color:var(--tm-ink2)}"
  + ".ol-dot>li:before{content:\"\";position:absolute;left:7px;top:.69em;top:calc(.5lh - 3px);width:6px;height:6px;border-radius:50%;background:var(--tm-ink2)}"
  // Lines that are not steps (a form's name, a place, a warning for that step): unnumbered, under their step.
  + ".ol-nt{margin:2px 0!important}.ol-nt>li{position:relative;margin:0 0 2px;padding-left:20px;font-size:15px;color:var(--tm-ink2)}"
  + ".ol-nt>li:before{content:\"\";position:absolute;left:3px;top:.8em;top:calc(.5lh - 1px);width:8px;height:2px;background:var(--tm-faint)}"
  + ".ol-nt>li.ol-w{padding-left:44px}.ol-nt>li.ol-w:before{display:none}"
  + ".ol-w>em{position:absolute;left:0;top:.3em;padding:0 5px;font-style:normal;font-size:12px;font-weight:700;line-height:1.5;color:var(--tm-ol-warn);background:var(--tm-ol-warn-soft);border:1px solid var(--tm-ol-warn);border-radius:4px}"
  // A change: the old value struck through, an arrow, the new value; the sentence itself grey under it.
  + ".ol-arrow{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:baseline;margin:0 0 2px}"
  + ".ol-arrow s{color:var(--tm-sub)}.ol-arrow b{font-weight:700}.ol-arrow span{color:var(--tm-faint)}"
  // Sentences no box holds: put back by the program, grey.
  + ".ol-rest{margin:14px 0 0;padding:12px 14px;background:var(--tm-surface);border-radius:8px}"
  + ".ol-rest h5{margin:0 0 4px;padding:0;border:0;font-size:13px;font-weight:700;color:var(--tm-sub)}"
  + ".ol-rest h5 small{margin-left:8px;font-size:12px;font-weight:400}"
  + ".ol-fold{margin:14px 0 0;padding:10px 0 0;border-top:1px solid var(--tm-line);font-size:13px;line-height:1.6;color:var(--tm-sub)}"
  + ".ol-fold summary{cursor:pointer}.ol-fold p{margin:4px 0 0 1em}"
  + ".ol-restf+.ol-fold{margin-top:8px}.ol-restf summary small{margin-left:6px;font-size:12px}.ol-restl{margin:4px 0 0}.ol-restl .ol-li{color:var(--tm-sub);font-size:14.5px}"
  + ".ol-foldp{margin:14px 0 0;font-size:12px;color:var(--tm-sub)}"
  + ".ol-fold.ol-fwd,.ol-foldp.ol-fwd{margin:0 0 10px;padding:0 14px;border-top:0}"
  // A table of the note: one block, drawn as a table when its rows and columns are known, else
  // one paragraph of a cell a line (never with a divider between cells, BRITY-TABLE-01).
  + ".ol-tb{display:block;margin:2px 0 4px;padding:6px 10px;font-size:14px;line-height:1.7;color:var(--tm-ink2);background:var(--tm-surface);border:1px solid var(--tm-line);border-radius:6px;overflow-x:auto}"
  + ".ol-tbn{display:block;font-size:12px;font-weight:700;color:var(--tm-sub)}"
  + ".ol-tbv{display:block;margin:2px 0}.ol-tbi{display:block;font-size:13.5px;line-height:1.6;word-break:keep-all;overflow-wrap:break-word}"
  + ".ol-tbi.ol-tbk{margin-top:3px;font-size:12.5px;font-weight:700;color:var(--tm-sub)}"
  + ".ol-tbx{display:block;font-size:12px;color:var(--tm-faint)}"
  // A table whose rows are known: one row a line. A long table: closed after its first part;
  // open, [접기] stands right under the title and again after the last row, never inside the table.
  // (OUTLINE-FIX-06) With the cells of every row told (item.cols): a real table, thin lines, small
  // letters; a word is never cut (keep-all, and a column is never narrower than its longest word).
  // With the rows told but not their cells: the row's first paragraph bold, the others listed
  // under it (short ones on one line with commas). No column marks are drawn that the note did not have.
  + ".ol-tbt{width:100%;margin:3px 0 2px;border-collapse:collapse;font-size:13.5px;line-height:1.5;background:var(--tm-white)}"
  + ".ol-tbt th,.ol-tbt td{padding:4px 7px;border:1px solid var(--tm-line);text-align:left;vertical-align:top;font-weight:400;word-break:keep-all;overflow-wrap:break-word}"
  + ".ol-tbt th{font-weight:700;color:var(--tm-sub);background:var(--tm-fill);white-space:nowrap}"
  + ".ol-tbt td.ol-tb1{font-weight:700;color:var(--tm-ink)}"
  + ".ol-nw,.ol-nb{white-space:nowrap}"
  // A table drawn from the stored structure: header cells centred, merged cells in the middle, a shaded row of the note in grey.
  + ".ol-tbg{width:auto;max-width:100%}.ol-tbg th{text-align:center;vertical-align:middle;white-space:normal}.ol-tbg td{vertical-align:middle}"
  + ".ol-tbg td.ol-tbs{background:var(--tm-fill)}"
  + ".ol-tbm>summary{display:block;list-style:none;cursor:default}.ol-tbm>summary::-webkit-details-marker{display:none}"
  + ".ol-tbm>summary>.ol-op,.ol-tbm[open]>summary>.ol-cl{display:block}"
  + ".ol-tgl{display:block;width:max-content;margin:0;padding:0;border:0;background:none;font:inherit;font-size:13px;line-height:1.9;color:var(--tm-sub);cursor:pointer}"
  // A long run of short lines, and the rest of a table: closed until asked for.
  + ".ol-more>summary{cursor:pointer;font-size:13px;line-height:1.9;color:var(--tm-sub)}"
  + ".ol-more>summary>.ol-cl{display:none}.ol-more[open]>summary>.ol-op{display:none}.ol-more[open]>summary>.ol-cl{display:inline}"
  + ".ol-nt>li.ol-mr{padding-left:0}.ol-nt>li.ol-mr:before{display:none}"
  // A narrow card: the box name moves above its lines, so nothing is pushed out sideways.
  + "@container (max-width:520px){.ol-row{grid-template-columns:minmax(0,1fr)}.ol-lab{margin-bottom:4px}"
  + ".ol-sub{grid-template-columns:minmax(0,1fr)}.ol-sub>span{line-height:1.6}.ol-st{padding-left:22px!important}.ol-tk h4{padding-left:22px}.ol-src{padding-left:22px}.ol-lead{padding-left:22px}.ol-ldn{padding-left:22px!important}}";
// Print: a task may go on over a page break (a long task kept whole left the first page half
// empty, owner 2026-11-24); its title stays with its first line, and one line (a step's own text
// rows, a detail line, a box line) is not cut. In black and white the structure still reads from the bold titles, the numbers, the indent,
// the smaller grey lines and the underline under each date.
// A table box goes on over a page break too (OUTLINE-FIX-06: kept whole, each table was pushed to
// the next page and three pages were mostly empty): its title stays with its first rows, a row
// is not cut, and the header row of a real table is repeated by the browser.
// On paper a section is a block, its name on a line above its lines (2026-11-26: as a two-column grid
// row the whole 할 일 went to page 2 and left page 1 two-thirds empty); the name stays with its first line.
const OUTLINE_PRINT_CSS = ".ol{font-size:11pt;line-height:1.6;margin:0 0 5mm;print-color-adjust:exact;-webkit-print-color-adjust:exact}"
  + ".ol-meta{font-size:9.5pt;padding:2.5mm 3.5mm;margin-bottom:3mm;break-inside:avoid}.ol-mt{font-size:11.5pt}"
  + ".ol-row{display:block;padding:3.5mm 0}.ol-row.ol-todo{padding:2mm 0 4mm}.ol-row>.ol-lab{margin:0 0 1.5mm}"
  + ".ol-tb{font-size:9pt;line-height:1.5;padding:1.5mm 2.5mm;overflow:visible}.ol-tbn{font-size:8.5pt;break-after:avoid}"
  + ".ol-tbt{font-size:8.5pt}.ol-tbi{font-size:8.5pt;break-inside:avoid}.ol-tbi.ol-tbk{font-size:8pt}.ol-tbt tr{break-inside:avoid}.ol-tbt thead{display:table-header-group}"
  + ".ol-lab{font-size:10.5pt;break-after:avoid}.ol-todo>.ol-lab{font-size:12pt}"
  + ".ol{orphans:2;widows:2}"
  + ".ol-tk{padding:3mm 0 1.5mm}.ol-tk h4{font-size:11.5pt;break-after:avoid;break-inside:avoid}.ol-src{font-size:9pt;break-after:avoid}"
  + ".ol-st>li:first-child{break-before:avoid}.ol-nt{break-before:avoid}.ol-nt>li,.ol-li,.ol-arrow{break-inside:avoid}.ol-nt>li:has(.ol-tb),.ol-li:has(.ol-tb){break-inside:auto}.ol-arrow{break-after:avoid}.ol-nt>li{font-size:10pt}"
  + ".ol-grey .ol-li,.ol-rest .ol-li,.ol-li.ol-g{font-size:9.5pt}.ol-sub{grid-template-columns:20mm minmax(0,1fr)}.ol-sub>span{font-size:9pt}"
  + ".ol-hl{padding:2mm 3mm;margin:0 0 2.5mm;break-inside:avoid}.ol-hlt{font-size:12pt}.ol-hls{font-size:10.5pt}"
  + ".ol-ai,.ol-sum,.ol-att,.ol-w>em{font-size:8.5pt}.ol-hd{font-size:9pt}"
  + ".ol-rest{margin-top:4mm;padding:3mm 3.5mm}.ol-rest h5{font-size:9pt;break-after:avoid}.ol-rest h5 small{font-size:8.5pt}"
  + ".ol-foldp{font-size:9pt;margin-top:4mm}"
  + ".ol-lead{font-size:11pt;break-after:avoid}.ol-subh{font-size:9.5pt;break-after:avoid}.ol-li.ol-q,.ol-nt>li.ol-q{font-size:9.5pt;padding:1mm 2.5mm}"
  + ".ol-morep{font-size:9pt}.ol-scope{margin-top:4mm;padding:2.5mm 3.5mm;font-size:9pt;break-inside:avoid}.ol-scope h5{font-size:9pt}";
// How much of list-like content the card shows before it is closed (owner 2026-11-24: one note
// with two tables made a card 6,756px tall). Paper always shows everything.
const OUTLINE_TABLE_SHOWN = 8;   // lines of a table whose rows and columns are not known
const OUTLINE_TABLE_UNKNOWN = "줄·칸 모양을 알 수 없어 한 줄씩 보여요";
const OUTLINE_TABLE_HINT = "이 쪽지를 Brity에서 다시 열고 단축키를 누르면 표 모양까지 가져와요.";
const OUTLINE_TABLE_ROWS_SHOWN = 3;   // rows (under the header row) of a table whose rows are known
const OUTLINE_CELL_SHORT = 10;        // a paragraph of a cell this short is one item of a comma list
// The [접기] under an opened table closes it (the one above it is the block's own summary).
document.addEventListener("click", (event) => {
  const button = event.target.closest(".ol-clb");
  const block = button && button.closest("details");
  if (block) { block.open = false; block.scrollIntoView({ block: "nearest" }); }
});
const OUTLINE_RUN_SHOWN = 12;    // lines of a run of short lines in one place
const OUTLINE_SHORT_CHARS = 40;
// DUE-MARK-01: whether a task's lines hold this date (the letters of its runs, heads and table cells in
// order, spaces ignored), so the same date is not drawn twice (owner 2026-11-26).
function outlineSaysDate(steps, due) {
  const squeeze = (text) => String(text || "").replace(/\s+/g, "");
  const want = squeeze(due);
  if (!want) return false;
  const texts = [];
  const walk = (item) => {
    if (!item || typeof item !== "object") return;
    if (typeof item.head === "string") texts.push(item.head);
    texts.push((Array.isArray(item.runs) ? item.runs : []).map((run) => (run && typeof run.t === "string" ? run.t : "")).join(""));
    (Array.isArray(item.table) ? item.table : []).forEach((cell) => { if (typeof cell === "string") texts.push(cell); });
    (Array.isArray(item.notes) ? item.notes : []).forEach(walk);
  };
  (Array.isArray(steps) ? steps : []).forEach(walk);
  return texts.some((text) => squeeze(text).includes(want));
}
function outlineHtml(layout, forPrint, meta) {
  // "" when there is nothing this can draw (an outline of an older layout too): the card then
  // shows the plain button, as for a note that has no outline.
  try {
    // v3: the note's own sentences sorted into boxes (made until 2026-12-07). v4: OUTLINE-WRITE-01, the text the AI wrote
    // (task.who, task.lead, a 「쪽지 원문」 line under a line the review did not clear, the 학생·학부모 안내 box in parts
    // with the AI's small headings, layout.scope). Both are drawn here; a v3 outline looks as it always did.
    if (!layout || layout.kind !== "todo" || (layout.v !== 3 && layout.v !== 4)) return "";
    let budget = 1500;
    const list = (value) => (Array.isArray(value) ? value : []);
    const word = (value) => (typeof value === "string" ? esc(value.trim()) : "");
    // An https address written in the note opens with the app's own opener (link-open) on the
    // screen (2026-11-26: they were plain text). On paper it stays text.
    const linked = (text) => {
      if (forPrint || !/https:\/\//.test(text)) return esc(text);
      let out = "", at = 0;
      for (const hit of text.matchAll(/https:\/\/[A-Za-z0-9\-._~:/?#\[\]@!$&'*+,;=%]{4,1990}/g)) {
        const url = hit[0].replace(/[.,;:!?'\]]+$/, "");
        out += esc(text.slice(at, hit.index))
          + `<button type="button" class="cap-link" data-action="link-open" data-url="${esc(url)}" title="${esc(url)}">${esc(url)}</button>`;
        at = hit.index + url.length;
      }
      return out + esc(text.slice(at));
    };
    const runs = (value) => list(value).map((run) => {
      if (!run || typeof run.t !== "string") return "";
      const mark = run.m === "d" ? "ol-d" : run.m === "k" ? "ol-k" : "";
      return mark ? `<b class="${mark}">${linked(run.t)}</b>` : linked(run.t);
    }).join("");
    // One sentence: the small heading the note wrote above it, the sentence, and the file it was read from.
    // A table (BRITY-TABLE-01). It is never drawn as text with a divider between its cells.
    //  - item.grid: the rows, columns and merged cells the capture stored -> a real table.
    //  - an older record: item.rows + item.cols (backend table_row_sizes / table_cols: the rows
    //    and a column count that fits every row) -> a real table, as before.
    //  - else the rows and columns are not known: one paragraph of a cell a line, the paragraphs
    //    that look like a label (item.labels: bold or shaded in the note) small and bold. No
    //    column is made up. item.hint: the one grey line for a record captured before tables were read.
    // On the screen a long table is closed after its first part; on paper all of it is drawn.
    const cellsOf = (item) => (item && Array.isArray(item.table) ? item.table.filter((cell) => typeof cell === "string" && cell.trim()).slice(0, 3000) : []);
    const whole = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;
    const realGrid = (grid) => {
      if (!grid || !whole(grid.rows, 1, 400) || !whole(grid.cols, 1, 40) || !Array.isArray(grid.cells)) return null;
      const head = whole(grid.head, 0, grid.rows - 1) ? grid.head : 0;
      const cells = grid.cells.filter((cell) => cell && whole(cell.r, 0, grid.rows - 1) && whole(cell.c, 0, grid.cols - 1));
      return cells.length === grid.cells.length && cells.length ? { rows: grid.rows, head, cells } : null;
    };
    const table = (item) => {
      const cells = cellsOf(item);
      const caption = word(item.caption) ? `${word(item.caption)} · ` : "";
      const closed = (head, count, shown, draw) => (forPrint || count <= shown
        ? `<div class="ol-tb">${head}${draw(count)}</div>`
        : `<div class="ol-tb">${head}<details class="ol-more ol-tbm"><summary><div class="ol-op">${draw(shown)}`
          + `<span class="ol-tgl">▸ … ${count - shown}줄 더 보기</span></div><span class="ol-cl ol-tgl">▾ 접기</span></summary>`
          + `${draw(count)}<button type="button" class="ol-tgl ol-clb">▴ 접기</button></details></div>`);
      const brief = (texts) => texts.every((text) => text.length <= OUTLINE_CELL_SHORT);
      const real = realGrid(item.grid);
      if (real) {
        const body = real.rows - real.head;
        const lines = (cell) => list(cell.lines).filter((text) => typeof text === "string" && text.trim());
        const rowsHtml = (from, to, tag) => {
          let out = "";
          for (let row = from; row < to; row += 1) {
            out += `<tr>${real.cells.filter((cell) => cell.r === row).sort((x, y) => x.c - y.c).map((cell) => {
              const texts = lines(cell);
              const rs = Math.min(whole(cell.rs, 1, 400) ? cell.rs : 1, to - row);
              const span = `${rs > 1 ? ` rowspan="${rs}"` : ""}${whole(cell.cs, 2, 40) ? ` colspan="${cell.cs}"` : ""}`;
              const cls = [cell.shade === true && tag === "td" ? "ol-tbs" : "", brief(texts) && texts.join("").length <= 16 ? "ol-nw" : ""].filter(Boolean).join(" ");
              return `<${tag}${span}${cls ? ` class="${cls}"` : ""}>${texts.map((text) => esc(text)).join("<br>")}</${tag}>`;
            }).join("")}</tr>`;
          }
          return out;
        };
        const draw = (count) => `<table class="ol-tbt ol-tbg">${real.head ? `<thead>${rowsHtml(0, real.head, "th")}</thead>` : ""}<tbody>${rowsHtml(real.head, real.head + count, "td")}</tbody></table>`;
        return closed(`<span class="ol-tbn">${caption}표 (${body}줄)</span>`, body, OUTLINE_TABLE_ROWS_SHOWN, draw);
      }
      const sizes = list(item.rows);
      const known = sizes.length > 1 && sizes.every((size) => Number.isInteger(size) && size > 0)
        && sizes.reduce((sum, size) => sum + size, 0) === cells.length;
      let at = 0;
      const lines = known ? sizes.map((size) => cells.slice(at, at += size)) : [];
      const cols = list(item.cols);
      const grid = known && cols.length === sizes.length && cols.every((row, index) => Array.isArray(row) && row.length === cols[0].length
        && row.every((size) => Number.isInteger(size) && size > 0) && row.reduce((sum, size) => sum + size, 0) === sizes[index]);
      if (grid) {
        // One cell of a real table: its paragraphs, short ones with commas, else one a line.
        const cell = (texts) => texts.map((text) => esc(text)).join(brief(texts) ? ", " : "<br>");
        const split = (row, index) => { let from = 0; return cols[index].map((size) => row.slice(from, from += size)); };
        const draw = (count) => `<table class="ol-tbt"><thead><tr>${split(lines[0], 0).map((texts) => `<th>${cell(texts)}</th>`).join("")}</tr></thead><tbody>${
          lines.slice(1, 1 + count).map((row, index) => `<tr>${split(row, index + 1).map((texts, column) => `<td class="${column ? "" : "ol-tb1"}${brief(texts) && texts.join(", ").length <= 16 ? " ol-nw" : ""}">${cell(texts)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
        return closed(`<span class="ol-tbn">${caption}표 (${lines.length - 1}줄)</span>`, lines.length - 1, OUTLINE_TABLE_ROWS_SHOWN, draw);
      }
      // Rows and columns not known: a list, one paragraph a line.
      const labels = new Set(list(item.labels).filter((index) => Number.isInteger(index)));
      if (!labels.size && known) {
        let first = 0;
        sizes.forEach((size, row) => { if (row) labels.add(first); else for (let index = 0; index < size; index += 1) labels.add(index); first += size; });
      }
      const draw = (count) => `<span class="ol-tbv">${cells.slice(0, count).map((text, index) => `<span class="ol-tbi${labels.has(index) ? " ol-tbk" : ""}">${esc(text)}</span>`).join("")}</span>`;
      const hint = !forPrint && item.hint === true ? `<span class="ol-tbx">${esc(OUTLINE_TABLE_HINT)}</span>` : "";
      return closed(`<span class="ol-tbn">${caption}표 (칸 ${cells.length}개) · ${OUTLINE_TABLE_UNKNOWN}</span>${hint}`, cells.length, OUTLINE_TABLE_SHOWN, draw);
    };
    // A line is "short" when it could be one item of a list: a run of more than OUTLINE_RUN_SHOWN
    // of them in one place is closed after the first OUTLINE_RUN_SHOWN (never on paper).
    const short = (item) => !cellsOf(item).length && item && item.tag !== "주의"
      && list(item.runs).reduce((sum, run) => sum + (run && typeof run.t === "string" ? run.t.length : 0), 0) <= OUTLINE_SHORT_CHARS;
    const foldRuns = (rows, wrap) => {
      // rows: [{html, short}] in order; wrap(html of the hidden rows, how many) -> the closed block.
      if (forPrint) return rows.map((row) => row.html).join("");
      let out = "";
      for (let at = 0; at < rows.length;) {
        let end = at;
        while (end < rows.length && rows[end].short) end += 1;
        if (end - at > OUTLINE_RUN_SHOWN) {
          out += rows.slice(at, at + OUTLINE_RUN_SHOWN).map((row) => row.html).join("")
            + wrap(rows.slice(at + OUTLINE_RUN_SHOWN, end).map((row) => row.html).join(""), end - at - OUTLINE_RUN_SHOWN);
          at = end;
        } else {
          end = Math.max(end, at + 1);
          out += rows.slice(at, end).map((row) => row.html).join("");
          at = end;
        }
      }
      return out;
    };
    const more = (count) => `<summary><span class="ol-op">… ${count}줄 더 보기</span><span class="ol-cl">접기</span></summary>`;
    const line = (item) => {
      if (!item || typeof item !== "object" || budget <= 0) return "";
      const cells = cellsOf(item);
      if (cells.length) { budget -= 1; return table(item); }
      const text = runs(item.runs);
      if (!text) return "";
      budget -= 1;
      return (word(item.head) ? `<span class="ol-hd">${word(item.head)}</span>` : "") + text
        + (word(item.file) ? `<span class="ol-att">첨부 · ${word(item.file)}</span>` : "");
    };
    // OUTLINE-WRITE-01: a line that is the note's own sentence, shown because the text above it was not cleared (item.q),
    // and a line the review marked as possibly not in the note (item.inv).
    const lineCls = (item) => (item && item.q === true ? " ol-q" : item && item.inv === true ? " ol-inv" : "");
    const items = (value, cls) => list(value).map((item) => {
      const text = line(item);
      return text ? `<li class="ol-li${cls || ""}${lineCls(item)}">${text}</li>` : "";
    }).join("");
    // Step marks: ①②③ … ⑳, then (21); restarted in every task.
    const circled = (index) => (index < 20 ? String.fromCharCode(0x2460 + index) : `(${index + 1})`);
    const tasks = list(layout.tasks).map((task, number) => {
      if (!task || typeof task !== "object") return "";
      const steps = list(task.steps).map((step) => {
        const text = line(step);
        if (!text) return null;
        const notes = foldRuns(list(step.notes).map((note) => {
          const made = line(note);
          return { short: short(note) && !lineCls(note), html: !made ? "" : note.tag === "주의" ? `<li class="ol-w"><em>주의</em>${made}</li>` : `<li${lineCls(note) ? ` class="${lineCls(note).trim()}"` : ""}>${made}</li>` };
        }).filter((row) => row.html), (html, count) => `<li class="ol-mr"><details class="ol-more">${more(count)}<ul class="ol-nt">${html}</ul></details></li>`);
        return text + (notes ? `<ul class="ol-nt">${notes}</ul>` : "");
      }).filter(Boolean);
      if (!steps.length) return "";
      // Circled numbers only for a real sequence (task.ordered); other lists get a dot, one line no mark.
      const kind = steps.length === 1 ? "ol-one" : task.ordered === true ? "ol-seq" : "ol-dot";
      const body = steps.map((html, index) => `<li>${kind === "ol-seq" ? `<span class="ol-n">${circled(index)}</span>` : ""}${html}</li>`).join("");
      // OUTLINE-WRITE-01: whom the note asks (task.who) stands before the title, "선택과목 선생님 · 제목".
      const title = `${word(task.who) ? `${word(task.who)} · ` : ""}${word(task.title)}`;
      const ai = title && task.ai === true ? `<small class="ol-ai" title="AI가 붙인 제목이에요">AI</small>` : "";
      // task.due_plain: the task's only date, with no deadline word on it: drawn plainly.
      // DUE-MARK-01 (owner 2026-11-26 「날짜가 똑같은 게 2번이나 나와 … 제목 옆에 붙어 있는 날짜는 빼」): the
      // date is not drawn beside the title when the task's own lines (steps and their notes) already say it.
      const due = !word(task.due) || outlineSaysDate(task.steps, task.due) ? "" : task.due_plain === true ? `<span class="ol-when">${word(task.due)}</span>` : `<b class="ol-d ol-due">${word(task.due)}</b>`;
      // OUTLINE-WRITE-01: the one or two sentences the AI wrote of who does what by when (task.lead), with the note's own
      // sentence under them when the review did not clear them (task.lead_notes).
      const leadText = task.lead && typeof task.lead === "object" ? line(task.lead) : "";
      const leadNotes = leadText ? list(task.lead_notes).map((note) => { const made = line(note); return made ? `<li class="ol-q">${made}</li>` : ""; }).join("") : "";
      const source = leadText ? `<p class="ol-lead${lineCls(task.lead)}">${leadText}</p>${leadNotes ? `<ul class="ol-nt ol-ldn">${leadNotes}</ul>` : ""}`
        : word(task.heading) ? `<p class="ol-src">${word(task.heading)}</p>` : "";
      // task.plain: the program's own group at the end (sentences it moved back from 나와 관계없는 일): no number.
      const plain = task.plain === true;
      return `<div class="ol-tk${plain ? " ol-pl" : ""}"><h4>${plain ? "" : `<span class="ol-no">${number + 1}.</span>`}${title}${ai}${due}</h4>${source}<ol class="ol-st ${kind}">${body}</ol></div>`;
    }).filter(Boolean);
    const todo = tasks.length ? `<section class="ol-row ol-todo"><h3 class="ol-lab">할 일</h3><div class="ol-box">${tasks.join("")}</div></section>` : "";
    // NOTICE-HEAD-01 (owner 2026-12-03, mockup C headline only): the two lines the AI wrote of what the
    // notice is, with a grey 요약 tag because they are not the note's own words. They head the
    // 학생·학부모 안내 box; a note without that box shows them at the top of the card. An outline made
    // before RULES_REV 10 has no headline and shows nothing new (never a greeting in its place).
    const hlData = layout.headline && typeof layout.headline === "object" ? layout.headline : {};
    const headline = word(hlData.kind) && word(hlData.gist)
      ? `<div class="ol-hl"><p class="ol-hlt">${word(hlData.kind)}<small class="ol-sum" title="AI가 쪽지를 읽고 쓴 요약이에요">요약</small></p><p class="ol-hls">${word(hlData.gist)}</p></div>`
      : "";
    let headlinePlaced = false;
    const sections = list(layout.sections).map((section) => {
      if (!section || typeof section !== "object" || !word(section.name)) return "";
      const parts = list(section.parts).map((part) => {
        if (!part || typeof part !== "object") return "";
        let body = "";
        if (word(part.ext)) body = `<div class="ol-ext">${word(part.ext)}</div>`;
        else {
          body = foldRuns(list(part.lines).map((item) => {
            const text = line(item);
            if (!text) return { html: "" };
            // A change with both values: old → new on its own row, the sentence grey under it.
            return word(item.before) && word(item.after)
              ? { short: false, html: `<div class="ol-arrow"><s>${word(item.before)}</s><span>→</span><b>${word(item.after)}</b></div><ul><li class="ol-li ol-g">${text}</li></ul>` }
              : { short: short(item) && !lineCls(item), html: `<ul><li class="ol-li${item.paired === true ? " ol-g" : ""}${lineCls(item)}">${text}</li></ul>` };
          }).filter((row) => row.html), (html, count) => `<details class="ol-more">${more(count)}${html}</details>`);
        }
        if (!body) return "";
        // OUTLINE-WRITE-01: the parts of a box the AI wrote (section.written: 학생·학부모 안내) carry the small heading
        // it gave each part ("준비물·필기구"): drawn as a heading above the part's lines, not in the narrow side column.
        if (section.written === true || section.check === true) return word(part.sub) ? `<div class="ol-subw"><h5 class="ol-subh">${word(part.sub)}</h5>${body}</div>` : body;
        return word(part.sub) ? `<div class="ol-sub"><span>${word(part.sub)}</span><div>${body}</div></div>` : body;
      }).join("");
      const moreLines = parts && Number.isInteger(section.more) && section.more > 0 ? `<p class="ol-morep">… 이 밖에 ${section.more}줄이 더 있어요. 첨부파일에서 확인해 주세요.</p>` : "";
      const box = Object.prototype.hasOwnProperty.call(OUTLINE_BOX_CLASS, section.name.trim()) ? ` ol-c-${OUTLINE_BOX_CLASS[section.name.trim()]}` : "";
      const lead = parts && headline && !headlinePlaced && section.name.trim() === "학생·학부모 안내" ? (headlinePlaced = true, headline) : "";
      return parts ? `<section class="ol-row${section.grey === true ? " ol-grey" : ""}${box}"><h3 class="ol-lab">${word(section.name)}</h3><div class="ol-box">${lead}${parts}${moreLines}</div></section>` : "";
    }).join("");
    // A sentence no box holds is a text ({runs} when it has a deadline date in it); a table no box holds is {table: [cells]}.
    const restItems = list(layout.rest).filter((item) => (typeof item === "string" && item.trim()) || cellsOf(item).length || (item && runs(item.runs))).slice(0, 200);
    const restRows = restItems.map((item) => (typeof item === "string"
      ? { short: item.length <= OUTLINE_SHORT_CHARS, html: `<li class="ol-li">${esc(item)}</li>` }
      : cellsOf(item).length ? { short: false, html: `<li class="ol-li">${table(item)}</li>` }
        : { short: short(item), html: `<li class="ol-li">${runs(item.runs)}</li>` }));
    // SUMMARY-FOLD-02 (owner 2026-12-03 「화면에서도 일단은 인삿말 맺음말처럼 그밖의 내용도 접혀있어야해… 인쇄눌렀을 때는
    // 이거 두개가 안보여야해」): on screen 그 밖의 내용 is one closed line with its count, like 인사말·맺음말, and
    // opens on a click; on paper both are left out (no line at all).
    const rest = !restItems.length || forPrint ? ""
      : `<details class="ol-fold ol-restf"><summary>그 밖의 내용 ${restItems.length}줄 <small>프로그램이 채움</small></summary><ul class="ol-restl">${restRows.map((row) => row.html).join("")}</ul></details>`;
    if (!todo && !sections && !restItems.length) return "";
    // The header block, from the saved record: never from the AI.
    const m = meta && typeof meta === "object" ? meta : {};
    const files = list(m.files).filter((name) => typeof name === "string" && name.trim()).slice(0, 40);
    // ORIG-HEAD-01 (owner 2026-11-26): the labels of the 원문 tab's head rows.
    // The same rows as the 메시지 원문 head (ORIG-HEAD-01): 제목 is a row, each file with its size on this PC.
    const sizes = new Map(list(m.file_rows).filter((row) => row && typeof row.name === "string").map((row) => [row.name, word(row.size)]));
    const rows = [["제목", word(m.title)], ["발신자", word(m.sender)], ["발송 날짜 및 시간", word(m.sent)], ["수신인", word(m.to)], ["메시지 읽은 시각", word(m.seen)],
      ["첨부파일", files.map((name) => `${forPrint ? esc(name) : captureFileLinkHtml(name)}${sizes.get(name) ? ` (${sizes.get(name)})` : ""}`).concat(word(m.files_note) ? [word(m.files_note)] : []).join("<br>")]]
      .filter(([, value]) => value).map(([name, value]) => `<dt>${name}</dt><dd>${value}</dd>`).join("");
    const head = rows ? `<div class="ol-meta"><dl>${rows}</dl></div>` : "";
    // FW-HEAD-01: the header rows of a forwarded note ("--- Original Message ---", Sender, Date,
    // Title, To), kept whole by the backend. One quiet closed line under the header block; its
    // rows open on a click. On paper the one line only.
    const forwarded = list(layout.forwarded).filter((block) => block && typeof block === "object").slice(0, 5).map((block) => {
      const name = `전달된 쪽지${word(block.sender) ? ` · 원래 보낸 사람 ${word(block.sender)}` : ""}${word(block.sent) ? ` · 보낸 때 ${word(block.sent)}` : ""}`;
      const lines = list(block.rows).filter((text) => typeof text === "string" && text.trim()).slice(0, 12);
      return forPrint || !lines.length ? `<p class="ol-foldp ol-fwd">${name}</p>`
        : `<details class="ol-fold ol-fwd"><summary>${name}</summary>${lines.map((text) => `<p>${esc(text)}</p>`).join("")}</details>`;
    }).join("");
    const folded = list(layout.folded).filter((text) => typeof text === "string" && text.trim()).slice(0, 100);
    const fold = !folded.length ? ""
      : forPrint ? ""
      : `<details class="ol-fold"><summary>인사말·맺음말 ${folded.length}줄</summary>${folded.map((text) => `<p>${esc(text)}</p>`).join("")}</details>`;
    // OUTLINE-WRITE-01: what this 요약정리 checked and what it did not, as the run found it (layout.scope, made by the
    // backend from the run's own counts). On paper and in the Drive doc too. A line the teacher should look at is amber.
    const scopeRows = list(layout.scope).filter((row) => row && typeof row.t === "string" && row.t.trim()).slice(0, 30);
    const scope = scopeRows.length ? `<div class="ol-scope"><h5>확인 범위</h5>${scopeRows.map((row) => `<p${row.w === true ? ' class="ol-scw"' : ""}>${esc(row.t.trim())}</p>`).join("")}</div>` : "";
    // OUTLINE-FOOT-01 (owner 2026-11-26): no colour legend line under the card, on screen or paper.
    return `<div class="ol">${head}${forwarded}${headline && !headlinePlaced ? headline : ""}${todo}${sections}${rest}${scope}${fold}</div>`;
  } catch (error) {
    console.error(error);
    return "";
  }
}
function outlinePrintCss() {
  // The print document has no app.css: the token values are read from this page, not restated.
  const style = getComputedStyle(document.documentElement);
  const tokens = OUTLINE_TOKENS.map((name) => `${name}:${style.getPropertyValue(name).trim()}`).join(";");
  return `:root{${tokens}}${OUTLINE_CSS}${OUTLINE_PRINT_CSS}`;
}
(() => {
  if (typeof document === "undefined" || !document.head || document.getElementById("ol-style")) return;
  const style = document.createElement("style");
  style.id = "ol-style";
  style.textContent = OUTLINE_CSS;
  document.head.appendChild(style);
})();
/* The card at the top of the 요약 tab. Since HOTKEY-OUT-01 the helper makes the outline after each
   hotkey press, so the card shows the outline, or one grey line while it is being made.
   OUTLINE-BTN-01 (owner 2026-11-25, it replaced "the button only when no outline exists"): the
   card always has one button at the same place, right of the bar under the title. No outline:
   내용정리 만들기. An outline exists, or the last run failed: 다시 만들기 (a saved outline is
   replaced only by a new one that passed the checks; a failed run keeps it on the screen). While a
   run is going: the same button, disabled, 만드는 중…. It is also disabled, with its reason line
   below, when the chosen company has no key or no usable model, when the note was not saved, or
   when the note is too short (decided by the backend: outline.short). */
let capOutlineTimer = null;
let capOutlineWatch = 0;  // a newer watch (or a stop) ends an older one that is waiting for its answer
function stopOutlineWatch() {
  capOutlineWatch += 1;
  if (capOutlineTimer) { clearTimeout(capOutlineTimer); capOutlineTimer = null; }
}
function watchOutline(detail) {
  // Watching ends when this window closes or shows another message; the run itself goes on and saves.
  stopOutlineWatch();
  const watch = capOutlineWatch;
  let misses = 0;
  const tick = async () => {
    capOutlineTimer = null;
    if (watch !== capOutlineWatch || S.capDetail !== detail || S.mode !== "message") return;
    let status = null;
    try { status = await call("capture_summary_status", detail.sourceHash); } catch (_) { status = null; }
    if (watch !== capOutlineWatch || S.capDetail !== detail || S.mode !== "message") return;
    if (status && status.state === "running") {
      // OUTLINE-RETRY-01: the run moved on to another send. The card is read again so its grey
      // line says which one (loadCaptureDetail starts a new watch while the run is going).
      const attempt = Number(status.attempt) || 1;
      const stage = typeof status.stage === "string" ? status.stage : "";   // OUTLINE-WRITE-01: the run moved on to its next step
      if (attempt !== (detail.outlineAttempt || 1) || stage !== (detail.outlineStage || "")) {
        detail.outlineAttempt = attempt;
        detail.outlineStage = stage;
        await loadCaptureDetail();
        if (watch !== capOutlineWatch) return;   // a new watch took over
      }
      capOutlineTimer = setTimeout(tick, 2500);
      return;
    }
    if (!status && ++misses < 5) { capOutlineTimer = setTimeout(tick, 5000); return; }
    detail.outlineBusy = false;
    await loadCaptureDetail();
  };
  capOutlineTimer = setTimeout(tick, 2500);
}
// ONE-AGAIN-BUTTON-01 (owner 2026-12-04): the card has one button, [다시 분석] (captureReanalyzeHtml). The
// [다시 정리하기] / first-time [내용 정리하기] button, its state and its press handler are gone: [다시 분석] makes the
// 요약정리 of a note with or without one, with or without attachments. Why a 요약정리 cannot be made (no AI
// chosen, no key, no saved text, a short note) stays the card's own notice line.
function captureOutlineCardHtml(d) {
  const g = d.outline && typeof d.outline === "object" ? d.outline : {};
  const run = g.run && typeof g.run === "object" ? g.run : {};
  const busy = Boolean(S.capDetail?.outlineBusy) || run.state === "running";
  const drawn = g.layout ? outlineHtml(g.layout, false, g.meta) : "";
  const short = g.short === true;
  // While a run goes on, one grey line says so (and which send it is waiting for, OUTLINE-RETRY-01).
  // AI-SHOWN-01 (owner 2026-12-02): the AI and model this run sends to, at the head of the same grey line.
  const aiShown = busy && typeof run.ai_label === "string" && run.ai_label ? `${run.ai_label} · ` : "";
  // OUTLINE-WRITE-01: the step the run is really at (요소·쓰기 / 검수 / 고쳐 쓰기), as the job wrote it; "정리하는 중" when not known.
  const stageShown = busy && typeof run.stage_text === "string" && run.stage_text ? run.stage_text : "정리하는 중";
  const progress = busy ? `${aiShown}${stageShown}… ${typeof run.wait_text === "string" && run.wait_text ? run.wait_text : "이 창을 닫아도 계속 정리해요."}` : "";
  const blocked = !g.has_source ? "이 기록은 메시지 원문이 저장되지 않아 내용 요약정리를 만들 수 없어요."
    : g.key_missing ? "[연결] → AI 연결 탭에서 API 키를 넣어 주세요."
    : !g.ready ? "[연결] → AI 연결에서 내용 요약정리에 쓸 AI 모델을 골라 주세요." : "";
  // A short note: one grey line (nothing for the teacher to do), not an amber one.
  const failed = !busy && run.state === "failed" && typeof run.text === "string" ? run.text : "";
  // The reason a disabled button cannot work, and the last run's failure. A failed re-make keeps
  // the saved outline below these lines.
  // OUTLINE-NOTE-02 (owner 2026-12-04, replaces OUTLINE-NOTE-01's place on the heading line, where a long
  // sentence was cut with an ellipsis): every notice of this card is a full-width line of its own under the
  // heading row, wrapped and never cut. Amber for what the teacher has to act on, grey for progress.
  const headNote = (text, warn, live) => (text ? `<p class="cap-head-note${warn ? " warn" : ""}"${live ? ' role="status"' : ""}>${esc(text)}</p>` : "");
  const shortNote = short && g.has_source ? headNote(typeof g.short_text === "string" ? g.short_text : "") : "";
  const lines = shortNote + (blocked && !shortNote ? headNote(blocked, true) : "") + headNote(failed, true, true);
  // A value of the diagram method this replaced, or one that cannot be read: one grey line, no drawing.
  const picture = g.layout
    ? (drawn
      ? `<div class="cap-outline-body">${drawn}</div>`
      : `<p class="cap-outline-note">내용 요약정리를 표시하지 못했어요. 위의 [다시 분석]을 눌러 주세요.</p>`)
    : g.legacy === true && !busy ? `<p class="cap-outline-note">${esc(typeof g.legacy_text === "string" ? g.legacy_text : "")}</p>` : "";
  const readNote = g.layout && drawn && typeof g.read_text === "string" ? headNote(g.read_text, true) : "";
  const notes = headNote(progress, false, true) + noteFilesNoteHtml(d) + lines + readNote;
  return `<section class="cap-card cap-outline"><div class="cap-card-head"><h2>${esc(CAP_NAMES.summaryTab)}</h2><span class="cap-card-acts">${captureReanalyzeHtml(d)}</span></div>
    ${notes ? `<div class="cap-head-notes">${notes}</div>` : ""}${picture}${captureReanalyzeFootHtml(d)}</section>`;
}
function captureSummaryTabHtml(d) {
  // MSG-ITEMS-01 (owner 2026-11-27): this tab is the outline card (and the shortened long text). What was
  // registered is the third tab's table, where each row now carries its own text.
  const long = d.long_summary
    ? `<section class="cap-card"><div class="cap-card-head"><h2>긴 글을 줄인 내용</h2><span class="cap-card-side">글이 길어 AI가 이렇게 줄여서 분석했어요</span></div>
        <p class="cap-text">${esc(d.long_summary)}</p></section>` : "";
  return captureOutlineCardHtml(d) + long;
}
// What the AI wrote for one registered item (a calendar event's description, a task's notes, a notice's
// text), without the two parts the program adds and the table already shows: the 등록한 시각 line and
// the 첨부파일 block of file links (the marks are written as code points: no emoji in this file).
function captureItemNoteText(body) {
  const lines = String(body || "").replace(/\r\n?/g, "\n").split("\n");
  const kept = [];
  let inFiles = false;
  for (const line of lines) {
    if (/^[ \t]*(?:\u{1F552}[ \t]*등록한 시각|\u{1F4C1}[ \t]*처리 시각)[ \t]*:/u.test(line)) continue;
    if (/^[ \t]*\u{1F4CE}[ \t]*첨부파일[ \t]*$/u.test(line)) { inFiles = true; continue; }
    if (inFiles) {
      if (/^[ \t]*-[ \t]/.test(line) || !line.trim()) continue;
      inFiles = false;
    }
    kept.push(line);
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
function captureDecisionButton(d, key, choice, label) {
  return `<button type="button" class="btn-tonal" data-action="outbox-decision" data-source-hash="${esc(d.source_hash || "")}" data-action-key="${esc(key)}" data-choice="${esc(choice)}">${esc(label)}</button>`;
}
// The blocks of the 등록내역 list (MSG-ITEMS-01): items whose trimmed titles are equal are one block.
function captureItemBlocks(d) {
  const blocks = [];
  const byTitle = new Map();
  (Array.isArray(d.items) ? d.items : []).forEach((item) => {
    const title = String(item.title || "").trim();
    let block = title ? byTitle.get(title) : null;
    if (!block) {
      block = { title, lines: [] };
      blocks.push(block);
      if (title) byTitle.set(title, block);
    }
    block.lines.push({ item, note: captureItemNoteText(item.body) });
  });
  return blocks;
}
/* REG-DETAIL-POPUP-01: the text window of one block, over the note window. Same shape as the merge
   dialog (.mg-overlay > .mg-dialog), wider; only the text scrolls. Lines whose texts are equal are shown
   once with their places; lines with different texts follow one another, so no registered text is left
   out. Closed by [닫기] and Esc, not by a press outside. Every text goes through esc(). */
function captureItemViewHtml() {
  const detail = S.mode === "message" ? S.capDetail : null;
  const view = detail && detail.phase === "ready" && detail.data && detail.tab === "record" ? detail.itemView : null;
  if (!view) return "";
  const block = captureItemBlocks(detail.data)[view.index];
  if (!block || block.title !== view.title) return "";
  const dateOf = (item) => String(item.date_text || "").trim();
  const groups = [];
  block.lines.filter((line) => line.note).forEach((line) => {
    let group = groups.find((one) => one.note === line.note);
    if (!group) { group = { note: line.note, lines: [] }; groups.push(group); }
    group.lines.push(line);
  });
  const where = (lines) => lines.map(({ item }) => [String(item.place || "").trim(), dateOf(item)].filter(Boolean).join(" ")).filter(Boolean).join(" · ");
  const body = groups.length === 1
    ? `<p class="cap-view-where">${esc(where(block.lines))}</p><div class="cap-view-body" tabindex="0"><p class="cap-view-text">${esc(groups[0].note)}</p></div>`
    : `<div class="cap-view-body" tabindex="0">${groups.map((group) => `<p class="cap-view-from">등록한 곳: ${esc(where(group.lines))}</p><p class="cap-view-text">${esc(group.note)}</p>`).join("")}</div>`;
  return `<div class="mg-overlay"><section class="mg-dialog cap-view" role="dialog" aria-modal="true" aria-labelledby="cap-view-title">
    <h2 id="cap-view-title">${esc(block.title || "제목 없음")}</h2>${body}
    <div class="mg-btns"><button type="button" class="btn" data-action="cap-item-view-close" data-preserve-issue="true">닫기</button></div></section></div>`;
}
function closeCaptureItemView() {
  const view = S.capDetail && S.capDetail.itemView;
  if (!view) return;
  S.capDetail.itemView = null;
  render();
  const back = document.querySelector(`.cap-block-open[data-block="${Number(view.index)}"]`);
  if (back) back.focus();
}
function captureRecordTabHtml(d) {
  const items = Array.isArray(d.items) ? d.items : [];
  const old = d.decision_old
    ? `<div class="banner warn cap-ask" role="status"><span>7일이 지나 자동으로 다시 보내지 않아요. 지금 보낼지 골라 주세요.</span>
        <span class="cap-acts">${captureDecisionButton(d, "", "send", "보내기")}${captureDecisionButton(d, "", "skip", "보내지 않기")}</span></div>` : "";
  // 실패한 항목 다시 시도 keeps its place in the card header; it is disabled unless this record can be retried.
  const retry = `<button type="button" class="btn-tonal" data-action="cap-retry" data-source-hash="${esc(d.source_hash || "")}" data-when="${esc(d.when || "")}" data-busy-text="다시 처리하는 중…"${d.retry?.available ? "" : " disabled"}>못 한 등록만 다시 보내기</button>`;
  /* MSG-ITEMS-01 (owner 2026-11-27 「이건 무조건 대안1이지」): one block per thing. Items whose titles are the
     same after trimming are one block: the title once, the text once, then one line per place it was
     registered (calendar, tasks, a Chat notice) with its date, registered time, buttons and status chip.
     Nothing is matched by likeness: a title that equals no other is a block of its own with one line.
     The status is always the line's, never the block's.
     REG-DETAIL-POPUP-01 (owner 2026-12-07 「내용보기 버튼 말고 그냥 줄 전체 누르게 해」, replaces the text drawn in
     the list): the list draws no text. A press anywhere on a block that has text opens the text window
     (captureItemViewHtml); a press on a button inside the block does only that button's work. */
  const blocks = captureItemBlocks(d);
  const blockHtml = (block, index) => {
    const rows = block.lines.map(({ item }) => {
      // REG-DUPKEY-01 (owner 2026-12-07 「그냥 버튼을 싹 없애」): a line has no button at all (no [다시 등록], no
      // decision buttons, no [권한 다시 승인]); it tells its status and its reason.
      // item.files: what became of a registered calendar item's Drive files (DRIVE-ATT-01). It is told here, never asked.
      // REG-REASON-AI-01: a reason the AI wrote (kept on this PC, checked there) carries the outline's small AI mark.
      const ai = item.reason_ai ? '<small class="ol-ai" title="AI가 쓴 설명이에요">AI</small>' : "";
      const why = [item.reason, item.files, item.activity].filter(Boolean).map((line, at) => `<span class="cap-why">${esc(line)}${at === 0 && item.reason ? ai : ""}</span>`).join("");
      // REG-ITEMS-01: the event's day and time as registered (a task's due day), in pieces that do not break inside.
      const date = String(item.date_text || "").split(/(?<=\)) /).map((part) => `<span class="cap-nw">${esc(part)}</span>`).join(" ");
      return `<tr><td>${esc(item.place || "")}${why}</td><td class="cap-date">${date}</td>
        <td class="cap-state-cell">${
          // NOTE-SYNC-01 (C6, C8): what the other PC recorded is grey here; this PC has not checked it.
          captureChip(item.elsewhere ? { tone: "n", label: item.status?.label || "" } : item.status)}</td></tr>`;
    }).join("");
    // A block with no text at all is not pressable and has no hover mark.
    const open = block.lines.some((line) => line.note)
      ? ` cap-block-open" data-action="cap-item-view" data-block="${index}" data-preserve-issue="true" tabindex="0" role="button" aria-haspopup="dialog` : "";
    return `<div class="cap-block${open}"><p class="cap-block-title">${esc(block.title || "제목 없음")}</p>
      <table class="cap-table cap-items"><thead><tr><th>등록한 곳</th><th>일정</th><th class="cap-state-cell">상태</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  };
  const registered = `<section class="cap-card"><div class="cap-card-head"><h2>${esc(CAP_NAMES.itemsCard)}</h2><span class="badge n">${items.length}건</span><span class="cap-card-acts">${captureReregisterHtml(d)}${retry}</span></div>
      ${noteRegisterNotesHtml(d, items)}${items.length
        ? `<p class="cap-say">${esc(d.split_text || "")}</p>
          ${blocks.map(blockHtml).join("")}
          ${d.notice_text ? `<p class="cap-foot">${esc(d.notice_text)}</p>` : ""}`
        : `<p class="cap-say">${esc(d.empty_text || "등록한 내용이 없어요.")}</p>`}${
        // HOTKEY-OUT-01: kinds that were turned off when this press was processed, as grey lines.
        (Array.isArray(d.off_lines) ? d.off_lines : []).map((text) => `<p class="cap-foot">${esc(text)}</p>`).join("")}</section>`;
  const files = Array.isArray(d.attachments?.files) ? d.attachments.files : [];
  // ATT-TABLE-01 (owner 2026-11-26 「그냥 파일 이름이 잘 보이게 해」): the name (opens on this PC, ATT-OPEN-01) and
  // Google Drive에서 열기 (always drawn, disabled with its reason). Only a file's problem gets an orange line.
  const attached = files.length
    ? `<section class="cap-card"><div class="cap-card-head"><h2>${esc(items.some((item) => item.kind === "calendar") ? CAP_NAMES.filesCard : CAP_NAMES.filesCardPlain)}</h2><span class="badge n">${files.length}개</span></div>
        <table class="cap-table cap-files"><thead><tr><th>${esc(CAP_NAMES.fileColumn)}</th><th></th></tr></thead>
          <tbody>${files.map((file, index) => `${
            // NOTE-MERGE-01: a merged note groups its files by the original note they came with (①에서 온 파일).
            d.merge && (index === 0 || files[index - 1].origin_no !== file.origin_no)
              ? `<tr class="mg-from"><td colspan="2">${file.origin_no ? `${mergeNo(file.origin_no)}에서 온 파일` : "그 밖의 파일"}</td></tr>` : ""}<tr><td>${file.name ? captureFileLinkHtml(file.name) : ""}${file.problem ? `<span class="cap-file-problem">${esc(file.problem)}</span>` : ""}${
              // NOTE-SYNC-01: why this file was not brought to this computer by the last [다시 분석] (the bridge's sentence).
              noteFileWhyHtml(d, file.name)}</td>
            <td class="cap-acts-cell"><span class="cap-acts"><button type="button" class="btn-tonal" data-action="cap-drive-open" data-index="${index}" title="${esc(file.cloud_url ? "" : file.drive_why || "")}"${file.cloud_url ? "" : " disabled"}>${file.cloud_download ? "Google Drive에서 내려받기" : "Google Drive에서 열기"}</button></span></td></tr>`).join("")}</tbody></table>
        ${d.attachments.note ? `<p class="cap-foot">${esc(d.attachments.note)}</p>` : ""}</section>` : "";
  const attempts = Array.isArray(d.attempts) ? d.attempts : [];
  // RUN-LOG-HIDE-01 (owner 2026-12-04): no 처리 기록 card for a note handled once with success (the backend decides:
  // attempts_card is false only then; an older answer without the field keeps the card).
  const history = d.attempts_card === false ? "" : `<section class="cap-card"><div class="cap-card-head"><h2>처리 기록</h2><span class="badge n">${attempts.length}건</span></div>
      <table class="cap-table"><thead><tr><th>처리한 때</th><th>결과</th></tr></thead>
        <tbody>${attempts.map((row) => `<tr><td class="cap-nowrap">${esc(row.when_text || "")}${row.source ? `<span class="cap-why">${esc(row.source)}</span>` : ""}</td><td>${esc(row.summary || "")}${row.reason ? `<span class="cap-why">${esc(row.reason)}</span>` : ""}</td></tr>`).join("")}</tbody></table></section>`;
  return old + registered + attached + captureDriveCardHtml(d) + history;
}
function captureWindowBodyHtml() {
  const detail = S.capDetail;
  if (!detail || detail.phase === "loading") return `<p class="sub fill-center">메시지를 불러오는 중이에요…</p>`;
  if (detail.phase === "missing") return `<p class="sub fill-center">이 메시지의 기록을 찾지 못했어요. 창을 닫고 목록에서 다시 골라 주세요.</p>`;
  if (detail.phase !== "ready" || !detail.data) return `<p class="sub fill-center">이 메시지의 기록을 읽지 못했어요. 창을 닫고 줄을 다시 눌러 주세요.</p>`;
  const d = detail.data;
  const tab = CAP_TABS.some(([key]) => key === detail.tab) ? detail.tab : "original";
  const body = tab === "summary" ? captureSummaryTabHtml(d) : tab === "record" ? captureRecordTabHtml(d) : captureOriginalTabHtml(d);
  return captureMetaHtml(d, tab) + captureTabsHtml(d, tab) + body;
}
function renderCaptureWindow() {
  // REG-DETAIL-POPUP-01: a background repaint keeps the open text window and where its text was scrolled to.
  const prevView = document.querySelector(".cap-view-body");
  const prevViewScroll = prevView ? prevView.scrollTop : 0;
  const hadFocus = Boolean(document.activeElement && document.activeElement.closest && document.activeElement.closest(".cap-view"));
  root().innerHTML = homeHtml(true) + windowHtml(CAP_NAMES.list, captureWindowBodyHtml(), true) + captureItemViewHtml() + toastHtml();
  const nextView = document.querySelector(".cap-view-body");
  if (nextView && prevViewScroll) nextView.scrollTop = prevViewScroll;
  if (nextView && hadFocus) { const close = document.querySelector(".cap-view [data-action='cap-item-view-close']"); if (close) close.focus(); }
}

/* 인쇄 — 글자만 넣은 문서를 숨은 iframe에 쓰고 그 문서를 인쇄한다 (출결 창의 나이스 인쇄와 같은 방식).
   앱의 CSS가 닿지 않는 문서라 인쇄 모양은 여기서 정한다. 메시지에서 온 글은 모두 esc()를 거친다. */
const CAPTURE_PRINT_CSS = 'body{font-family:"Malgun Gothic",sans-serif;font-size:10.5pt;line-height:1.6;color:#000;margin:0;padding:0 15mm}'
  + "h1{font-size:15pt;margin:0 0 1mm}h2{font-size:12pt;margin:8mm 0 2mm;padding-bottom:1mm;border-bottom:1px solid #888;break-after:avoid}"
  + "h3{font-size:10.5pt;margin:5mm 0 1mm;break-after:avoid}p{margin:0 0 2mm}.meta{color:#444;font-size:9.5pt}"
  // An item (its title, facts and text) stays on one page when it fits, and a heading is never the last line of a page.
  + ".text{white-space:pre-wrap;overflow-wrap:anywhere}.item{margin:0 0 6mm;break-inside:avoid}"
  // The body as it looked in Brity (BRITY-FORMAT-01): its own colours and sizes, and the highlight is printed.
  + ".rich{margin:3mm 0 2mm;background:#fff;color:#000;font-size:10pt;line-height:1.6;print-color-adjust:exact;-webkit-print-color-adjust:exact}"
  + ".rich p{margin:0 0 .6mm;white-space:pre-wrap;overflow-wrap:anywhere}"
  // A table of the note (BRITY-TABLE-01): its own grid, header rows repeated on every page, a row never cut in two.
  + ".rich table{width:auto;max-width:100%;margin:1.5mm 0 2.5mm}.rich th,.rich td{border:1px solid #555;padding:.8mm 1.6mm;vertical-align:middle;word-break:keep-all;overflow-wrap:break-word;background:#fff;font-weight:400}"
  + ".rich th{text-align:center;white-space:normal}.rich .cap-ctr{text-align:center}.rich .cap-nw p{white-space:nowrap}.rich td p,.rich th p{margin:0}.rich thead{display:table-header-group}"
  + "table{width:100%;border-collapse:collapse;margin:0 0 3mm}th,td{border:1px solid #888;padding:1.2mm 1.6mm;text-align:left;vertical-align:top;overflow-wrap:anywhere}"
  + "th{background:#eee;font-weight:600;white-space:nowrap}tr{break-inside:avoid}.facts th{width:24mm}"
  // A record block (its heading, header row and rows) stays on one page when it fits; when it is longer
  // than a page the heading, header row and first row still stay together (BOARD-01, owner 2026-11-23).
  + ".keep{break-inside:avoid}.keep>table>tbody>tr:first-child{break-before:avoid}"
  // The page margin is 0, so the browser has no room for its own header and footer line (date, title,
  // the 127.0.0.1 address, page number). The 15mm edge is made inside the document: side padding on the
  // body, and an empty head and foot of the .sheet table that repeat at the top and bottom of every page.
  + ".sheet{table-layout:fixed;margin:0}.sheet>thead,.sheet>tfoot{break-inside:avoid}.sheet>tbody>tr{break-inside:auto}"
  + ".sheet>thead>tr>td,.sheet>tfoot>tr>td,.sheet>tbody>tr>td{border:0;padding:0}.edge{height:15mm}"
  + "@page{size:A4 portrait;margin:0}";
// The outline summary, when one was made, is the first thing on a 요약 or 전체 print. The greetings
// are left out of the paper; one small line says how many lines were.
function capturePrintOutline(d) {
  const g = d.outline && typeof d.outline === "object" ? d.outline : {};
  const drawn = g.layout ? outlineHtml(g.layout, true, g.meta) : "";
  // PRINT-ONE-TITLE-01 (owner 2026-12-02): the page's own h1 already says 첨부파일 포함 내용 요약정리; no second heading.
  return drawn ? `${typeof g.read_text === "string" && g.read_text ? `<p class="meta">${esc(g.read_text)}</p>` : ""}${drawn}` : "";
}
function capturePrintOriginal(d) {
  const whole = d.original || {};
  // NOTE-MERGE-01: the originals of a merged note, each under its number.
  if (Array.isArray(whole.merged) && whole.merged.length) {
    return whole.merged.map((one) => `<h2>${esc(String(one?.no || ""))} 메시지 원문</h2>${capturePrintOriginalOne(one || {})}`).join("");
  }
  return capturePrintOriginalOne(whole);
}
function capturePrintOriginalOne(o) {
  // PRINT-ONE-TITLE-01: the page's h1 is 메시지 원문; no second 원문 heading under it.
  if (!o.saved) return `<p>${esc(o.missing_text || "")}</p>`;
  // ORIG-NO-ATT-TEXT-01: the note's head rows and body only; no text read out of the attachments.
  const rich = o.body ? captureRichBodyHtml(o, true) : "";
  const head = o.head ? captureHeadRowsHtml(o.head, true) : rich && o.formatted.head ? `<p class="text">${esc(o.formatted.head)}</p>` : "";
  const text = rich ? `${head}<div class="rich">${rich}</div>` : o.body ? `${o.head ? head : ""}<p class="text">${esc(o.body)}</p>` : "";
  return text;
}
function capturePrintSummary(d) {
  // MSG-ITEMS-01: the registered items are no longer part of this tab or its print.
  return d.long_summary ? `<h2>긴 글을 줄인 내용</h2><p class="text">${esc(d.long_summary)}</p>` : "";
}
function printCapture(d, part) {
  const title = { original: "메시지 원문", summary: CAP_NAMES.summaryTab }[part] || "메시지";
  const meta = [`처리한 때 ${d.when_text || ""}`, d.sender_text || "", d.status?.label ? `상태 ${d.status.label}` : ""].filter(Boolean).join(" · ");
  const outline = part === "original" ? "" : capturePrintOutline(d);
  // Which message this is: the outline's own header block (title, sender, time) when it is
  // printed, else the saved first words (which start with a file name for a note without a subject).
  const which = part === "summary" && d.preview && !(outline && d.outline && d.outline.meta && d.outline.meta.title)
    ? `<p class="meta">${esc(d.preview)}</p>` : "";
  const body = outline + (part === "summary" ? "" : capturePrintOriginal(d))
    + (part === "original" ? "" : capturePrintSummary(d));
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(frame);
  const w = frame.contentWindow;
  w.document.open();
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CAPTURE_PRINT_CSS}${outline ? outlinePrintCss() : ""}</style></head><body><table class="sheet"><thead><tr><td><div class="edge"></div></td></tr></thead><tfoot><tr><td><div class="edge"></div></td></tr></tfoot><tbody><tr><td><h1>${esc(title)}</h1><p class="meta">${esc(meta)}</p>${which}${body}</td></tr></tbody></table></body></html>`);
  w.document.close();
  setTimeout(() => { w.focus(); w.print(); setTimeout(() => frame.remove(), 1000); }, 100);
}
async function reloadCaptureViews(page, markFresh) {
  await Promise.all([
    S.mode === "message" ? loadCaptureDetail() : null,
    loadCapturePage(page, { quiet: true, markFresh }),
  ]);
}
bindActions({
  "cap-page": (el) => {
    const page = Number(el.dataset.page || 1);
    if (page >= 1 && page <= S.capsTotalPages && page !== S.capsPage) loadCapturePage(page);
  },
  "cap-open": (el) => openCaptureDetail(String(el.dataset.sourceHash || ""), String(el.dataset.when || "")),
  // NOTE-MERGE-01. A press on the box or its cell ends here, so it never opens the note. The pick itself is
  // taken from the box's change event below.
  "cap-pick-area": () => {},
  "cap-merge": async () => {
    const hashes = [...S.capPicks];
    if (hashes.length < 2 || S.mode !== "home") return;
    const plan = await call("capture_merge_plan", hashes);
    if (!plan || !plan.ok) {
      setBanner("warn", (plan && plan.reason) || "통합할 쪽지를 확인하지 못했어요. 원인은 아직 확인하지 못했어요.");
      if (plan && plan.reason_code) loadCapturePage(S.capsPage || 1, { quiet: true });   // the refused row's box goes off with its reason
      return;
    }
    S.mergeAsk = { hashes, plan };
    render();
    requestAnimationFrame(() => { const cancel = document.querySelector(".mg-dialog [data-action='merge-cancel']"); if (cancel) cancel.focus(); });
  },
  "merge-cancel": () => { S.mergeAsk = null; render(); },
  "merge-go": async () => {
    const ask = S.mergeAsk;
    if (!ask) return;
    let result = null;
    try { result = await call("capture_merge", ask.hashes); }
    finally { if (S.mergeAsk === ask) S.mergeAsk = null; }
    if (result && result.state === "queued") {
      S.capPicks.clear();
      showToast(`쪽지 ${Number(result.count || ask.plan.count || 0)}개를 통합하기 시작했어요. 끝나면 목록 맨 위에 나와요.`);
      startCapturePoll();
      return;
    }
    setBanner("warn", (result && result.message) || "통합을 시작하지 못했어요. 원인은 아직 확인하지 못했어요.");
    if (result && result.code) loadCapturePage(S.capsPage || 1, { quiet: true });
  },
  // REG-DETAIL-POPUP-01: a press on a block of the 등록내역 list. A press on a button inside the block never
  // comes here (the click listener takes the nearest [data-action], which is that button).
  "cap-item-view": (el) => {
    const detail = S.capDetail;
    if (!detail || detail.phase !== "ready" || !detail.data || detail.tab !== "record") return false;
    const index = Number(el.dataset.block);
    const block = captureItemBlocks(detail.data)[index];
    if (!block || !block.lines.some((line) => line.note)) return false;
    detail.itemView = { index, title: block.title };
    render();
    const close = document.querySelector(".cap-view [data-action='cap-item-view-close']");
    if (close) close.focus();
    return false;
  },
  "cap-item-view-close": () => { closeCaptureItemView(); return false; },
  "cap-tab": (el) => {
    const tab = String(el.dataset.tab || "original");
    if (!S.capDetail || S.capDetail.tab === tab) return;
    S.capDetail.tab = tab;
    S.capDetail.itemView = null;
    render();
    const body = document.querySelector(".win-body");
    if (body) body.scrollTop = 0;
  },
  "cap-print": (el) => {
    const d = S.capDetail && S.capDetail.phase === "ready" ? S.capDetail.data : null;
    const part = String(el.dataset.part || "");
    if (d && (part === "original" || part === "summary")) printCapture(d, part);
  },
  // The Drive file of one attachment, opened in the browser through the https-only open_url path.
  "cap-drive-open": async (el) => {
    const d = S.capDetail && S.capDetail.phase === "ready" ? S.capDetail.data : null;
    const files = Array.isArray(d?.attachments?.files) ? d.attachments.files : [];
    const url = String(files[Number(el.dataset.index)]?.cloud_url || "");
    if (url) await call("open_url", url);
  },
  // ATT-OPEN-01: one attachment of the opened note, from this PC (or its Drive link when this PC lost it).
  "cap-file-open": async (el) => {
    const d = S.capDetail && S.capDetail.phase === "ready" ? S.capDetail.data : null;
    const name = String(el.dataset.name || "");
    if (!d || !name) return;
    const result = await call("capture_open_attachment", String(d.source_hash || ""), name);
    if (result && typeof result.message === "string" && result.message) showToast(result.message);
  },
  // REANALYZE-01: one press asks the helper once (the bridge refuses a second ask while the first runs).
  "cap-reanalyze": async () => {
    const detail = S.capDetail;
    const d = detail && detail.phase === "ready" ? detail.data : null;
    if (!d || !d.reanalyze?.available) return;
    const result = await call("capture_reanalyze", String(d.source_hash || ""));
    if (S.capDetail !== detail) return;
    if (result && result.state === "queued") {
      showToast("다시 분석을 시작했어요. 이 창을 닫아도 계속해요.");
      await loadCaptureDetail();
      watchReanalyze(detail);
      return;
    }
    if (result && result.message) setBanner("warn", result.message);
    await loadCaptureDetail();
  },
  // DRIVE-NOTE-FOLDER-01: the note's Drive folder in the browser (https-only open_url path).
  "cap-drive-folder": async () => {
    const d = S.capDetail && S.capDetail.phase === "ready" ? S.capDetail.data : null;
    const url = String(d?.drive_note?.url || "");
    if (url) await call("open_url", url);
  },
  // REREG-01: one press asks the helper once (the bridge refuses a second ask while the first runs).
  "cap-reregister": async () => {
    const detail = S.capDetail;
    const d = detail && detail.phase === "ready" ? detail.data : null;
    if (!d || !d.reregister?.available || !["here", "ok"].includes(noteGate(d).state)) return;
    const result = await call("capture_reregister", String(d.source_hash || ""));
    if (S.capDetail !== detail) return;
    if (result && result.state === "queued") {
      showToast("AI로 처음부터 다시 등록을 시작했어요. 이 창을 닫아도 계속해요.");
      await loadCaptureDetail();
      watchReregister(detail);
      return;
    }
    if (result && result.message) setBanner("warn", result.message);
    await loadCaptureDetail();
  },
  "cap-retry": async (el) => {
    const result = await call(
      "retry_capture",
      String(el.dataset.sourceHash || ""),
      String(el.dataset.when || ""),
    );
    if (result.success) showToast(result.message);
    else setBanner("warn", result.message);
    await reloadCaptureViews(1, true);
  },
  "outbox-decision": async (el) => {
    await call("brity_outbox_decide", String(el.dataset.sourceHash || ""), String(el.dataset.actionKey || ""), String(el.dataset.choice || ""));
    await reloadCaptureViews(S.capsPage || 1, false);
  },
});

// NOTE-MERGE-01: ticking a box. The row and [통합] are updated in place (no redraw: the focus stays on the box).
document.addEventListener("change", (event) => {
  const box = event.target;
  if (!box || !box.matches || !box.matches("#app .mg-ck input[type=checkbox]")) return;
  const hash = String(box.dataset.sourceHash || "");
  if (!hash) return;
  if (box.checked) S.capPicks.add(hash); else S.capPicks.delete(hash);
  const line = box.closest(".cap-line");
  if (line) line.classList.toggle("picked", box.checked);
  syncMergeButton();
});

/* ---------- 처리 진행 폴링: 평소 2초, active면 0.4초 ---------- */
let capTimer = null;
let capBoardStamp = "";   // captures.jsonl's last change seen by the Home poll (BOARD-STAMP-01)
let capBoardReadAt = 0;   // when the list was last read
const CAP_RESTORE_REREAD_MS = 10000;   // NOTE-SYNC-01: the list is read again this often, only while the restore pass runs
function stopCapturePoll() { if (capTimer) { clearTimeout(capTimer); capTimer = null; } }
function startCapturePoll() { if (capTimer || S.capPollBusy) return; capTimer = setTimeout(runCapturePoll, 0); }
async function runCapturePoll() {
  capTimer = null;
  if (S.mode !== "home" || S.capPollBusy) return;
  S.capPollBusy = true;
  let active = false;
  try {
    const p = await call("capture_progress");
    active = p.active === true;
    applyProgress(p);
    // BOARD-STAMP-01 (OBS-01): a run without a progress card (the helper's later AI send) changed the board.
    const stamp = typeof p.board_stamp === "string" ? p.board_stamp : "";
    if (stamp && capBoardStamp && stamp !== capBoardStamp && !active && S.caps !== null) {
      loadCapturePage(S.capsPage || 1, { quiet: true });
    }
    if (stamp) capBoardStamp = stamp;
    // NOTE-SYNC-01: rows are added one at a time while the pass runs; the read that finds it ended stops this.
    if (S.capsRestore && !active && !S.capsLoading && !S.mergeAsk && Date.now() - capBoardReadAt >= CAP_RESTORE_REREAD_MS) {
      loadCapturePage(S.capsPage || 1, { quiet: true });
    }
  } catch (error) { console.error(error); /* 폴링 실패는 다음 틱에 다시 */ }
  finally { S.capPollBusy = false; }
  if (S.mode === "home") capTimer = setTimeout(runCapturePoll, active ? 400 : 2000);
}
function applyProgress(p) {
  const prev = S.progress;
  if (!p.active) {
    if (prev && prev.step !== "done" && prev.step !== "fail") {
      S.progress = null; S.lastLiveStep = null; render();  // 스테일 — 카드 제거
    }
    return;
  }
  if (p.step !== "done" && p.step !== "fail") {
    if (!prev || prev.run_id !== p.run_id || prev.step !== p.step) {
      S.progress = p; S.lastLiveStep = p.step; render();
    }
    return;
  }
  if (S.doneShown === p.run_id) return;  // 결과 카드는 한 번만
  S.doneShown = p.run_id;
  S.progress = p;
  render();
  setTimeout(async () => {
    S.progress = null; S.lastLiveStep = null;
    await loadCapturePage(1, { quiet: true, markFresh: true });
  }, 2500);
}

/* ---------- 홈 ---------- */
const CARDS = [
  { key: "identity", icon: "user", title: "내 정보", detail: "이름 · 학년도 · 학교 · 담임 · 하루 일과" },
  { key: "timetable", icon: "table", title: "시간표 · 담임학급 학생·학부모 명단", detail: "시간표 · 담임학급 학생·학부모 명단 · 휴일·학사일정" },
  { key: "settings", icon: "sliders", title: "설정", detail: "AI CLI 설치하기 · Google 계정 준비 · 메신저 단축키" },
  { key: "connect", icon: "link", title: "연결", detail: "Calendar · Tasks · AI 연결 · 출결" },
];
function cardStatus(card) {
  if (checksRetry.dirtyCards.has(card.key)) return checksRetry.failedAt
    ? { kind: "y", label: "점검 실패 · 다시 확인", bad: false }
    : { kind: "n", label: "변경 사항 점검 중…", bad: false };
  if (!S.checks.length) return { kind: "n", label: "점검 중…", bad: false };
  const summary = checkSummary(checksForCard(card.key));
  if (summary.bad) return { kind: "y", label: "확인 필요", bad: true, summary };
  if (summary.pending) return { kind: "n", label: "확인 중…", bad: false, summary };
  if (summary.unread) return { kind: "n", label: "확인하지 못했어요", bad: false, summary };
  return { kind: "g", label: card.key === "timetable" ? "저장됨" : "정상", bad: false };
}
function cardBadges(card) {
  const st = cardStatus(card);
  if (!st.bad) return badge(st.kind, st.label);
  return badge("y", st.label) + badge("n", `${st.summary.good}/${st.summary.total} 정상`)
    + (st.summary.pending ? badge("n", `${st.summary.pending}개 확인 중…`) : "");
}
function cardDetail(card) {
  if (card.key === "connect" && !attendanceUiEnabled()) {
    return "Calendar · Tasks · AI 연결";
  }
  return card.detail;
}
/* A failed batch ends here. Explicit recheck or edited fields can start another;
   routine Home redraws cannot repeat a failed request indefinitely. */
const checksRetry = { inflight: false, failedAt: 0, lastGood: [], dirtyCards: new Set(), changes: 0 };
let checksReadVersion = 0;
function invalidateCardChecks(...cards) {
  cards.forEach(card => checksRetry.dirtyCards.add(card));
  checksRetry.changes += 1;
  checksRetry.failedAt = 0;
}
async function refreshChecks() {
  if (checksRetry.inflight) return;
  // A saved-card refresh owns only that scope; an explicit full refresh owns all cards.
  if (!checksRetry.dirtyCards.size) CARDS.forEach(card => checksRetry.dirtyCards.add(card.key));
  checksRetry.failedAt = 0;
  checksRetry.inflight = true;
  const request = beginIssueRequest(false);
  // Home cards remain visible behind Settings and Connection. Navigation and
  // unrelated notices must not discard a valid check for the same account.
  const accountContext = () => JSON.stringify([
    accountUiEpoch, googleContextVersion, googleLoginEpoch, verifiedGoogleAccount(S.google),
  ]);
  const context = accountContext();
  const version = ++checksReadVersion;
  const changes = checksRetry.changes;
  const current = () => version === checksReadVersion && changes === checksRetry.changes
    && context === accountContext();
  const paint = () => {
    if (S.mode === "home") render();
    else if (S.mode === "edit" || S.mode === "about" || S.mode === "attendance" || S.mode === "message") {
      // Preserve the open form, including text not yet committed by change.
      const background = document.querySelector("#app > .body");
      if (background) background.outerHTML = homeHtml(true);
    }
    // Accepted checks must refresh the visible numbers in both wizard and edit
    // screens without replacing fields the teacher may still be entering.
    updateTabBadges();
    paintConnectionRefreshButton();
  };
  try {
    if (S.checks.length) paint();
    const checks = await call("home_checks");
    if (!current()) return;
    S.checks = checks;
    checksRetry.lastGood = checks;
    checksRetry.failedAt = 0;
    checksRetry.dirtyCards.clear();
    // The server refused this PC's session during the check: the status read follows it.
    if (isGoogleReady(S.google) && checks.some(row => row.key === "settings.google-login" && row.ok === false)) {
      checkGoogleOnReturn().catch(reportBackgroundFailure);
    }
    return;
  } catch (error) {
    if (!current()) return;
    checksRetry.failedAt = Date.now();
    handleCaughtError(error, request);
  } finally {
    if (version === checksReadVersion) {
      checksRetry.inflight = false;
      // Clear the visible loading state too. A stale result can start a fresh
      // check when Home is visible; modal rendering does not start another one.
      paint();
    }
  }
}
function shouldAutoRefreshChecks() {
  if (bootIdentityPending || (!S.google && googleObservationPending())) return false;
  if ((S.checks.length && !checksRetry.dirtyCards.size) || checksRetry.inflight) return false;
  return !checksRetry.failedAt;
}
// A completed connection read belongs to its account/workbook, not to a tab.
const CONNECTION_REFRESH_INTERVAL_MS = 30 * 60 * 1000;
let connectionRefreshTimer = null;
let connectionRefreshPending = null;
function connectionRefreshActive() {
  return Boolean(connectionRefreshPending?.context === googleListContext());
}
function connectionRefreshBlocked() {
  return Boolean(S.login || S.linkLoading || classYearPending || S.classTaskSaving || checksRetry.inflight
    || S.rosterEditor?.busy || editAutoSavePromise || settingsAutoSavePromise || editDirtyFields.size);
}
function paintConnectionRefreshButton() {
  const button = document.querySelector('[data-action="connection-refresh"]');
  if (button) button.disabled = connectionRefreshActive() || connectionRefreshBlocked();
}
function connectionRefreshButtonHtml() {
  const busy = connectionRefreshActive();
  const label = busy ? "연결 확인 중…" : "연결 상태 새로고침";
  return `<button type="button" class="win-refresh${busy ? " checking" : ""}" data-action="connection-refresh"
    title="${label}" aria-label="${label}" aria-busy="${busy}"${busy || connectionRefreshBlocked() ? " disabled" : ""}>
    ${icon("refresh", "small")}</button>`;
}
function scheduleConnectionRefresh(delay = CONNECTION_REFRESH_INTERVAL_MS) {
  if (connectionRefreshTimer) clearTimeout(connectionRefreshTimer);
  connectionRefreshTimer = setTimeout(async () => {
    connectionRefreshTimer = null;
    // Do not interrupt setup, an edit, or another ongoing read/write.
    if (!["home", "about", "message"].includes(S.mode) || (!isGoogleReady(S.google) && !googleAuthCheckFailed(S.google))
        || connectionRefreshActive() || connectionRefreshBlocked()) {
      scheduleConnectionRefresh(60000);
      return;
    }
    await refreshConnectionStatus();
  }, delay);
}
function refreshConnectionStatus(options = {}) {
  if (connectionRefreshActive()) return connectionRefreshPending.promise;
  if (connectionRefreshBlocked()) return Promise.resolve();
  const pending = { context: googleListContext(), epoch: googleLoginEpoch, accountEpoch: accountUiEpoch,
    account: verifiedGoogleAccount(S.google) || S.lastVerifiedGoogleAccount, promise: null };
  connectionRefreshPending = pending;
  attendanceCardMount?.read?.();
  const current = () => connectionRefreshPending === pending && pending.context === googleListContext();
  // REFRESH-LOG-01: the start and the end of each connection refresh are written to the local diagnostics
  // file (two fixed words, no account data), so a 30-minute refresh can be confirmed afterwards (OBS-03).
  logAttendanceUiDiagnostic({ event: "connection_refresh", state: "running" });
  let ended = "blocked";   // left early: the account is not ready or the read no longer belongs to this screen
  pending.promise = (async () => {
    try {
      const status = options.googleStatus || await readGoogleStatus();
      if (!current()) return;
      adoptGoogleStatus(status);
      // An unknown -> verified observation changes the read context, not its
      // account. Rebind this explicit read only when the identity is unchanged.
      if (pending.epoch === googleLoginEpoch && pending.accountEpoch === accountUiEpoch
          && isGoogleReady(status) && verifiedGoogleAccount(status) === pending.account) {
        pending.context = googleListContext();
      }
      if (!current() || !isGoogleReady(S.google)) return;
      googleRecoveryNeeded = false;
      const onAttendanceTab = editingCard() === "connect" && S.connectTab === "attendance";
      const readsClassYear = attendanceUiEnabled() && isHomeroomTeacher() && onAttendanceTab;
      await Promise.all([
        loadLinkLists(true, current),
        readsClassYear ? refreshClassYear() : Promise.resolve(),
      ]);
      if (!readsClassYear) checkYearRevision().catch(reportBackgroundFailure);
      if (current()) await loadClassChat(!readsClassYear);
      // Rows that a failed check left grey are read again now that the check works (C6, C8).
      if (current() && S.checks.some(row => row.unread)) {
        invalidateCardChecks("connect", "settings");
        await refreshChecks();
      }
      ended = "success";
    } catch (error) {
      ended = "error";
      // Account verification failures already update the shared login state.
      if (current() && !(error instanceof StaleAccountResponse)) paintSettingsReadiness();
    } finally {
      logAttendanceUiDiagnostic({ event: "connection_refresh", state: connectionRefreshPending === pending ? ended : "stale" });
      if (connectionRefreshPending === pending) {
        connectionRefreshPending = null;
        scheduleConnectionRefresh();
        paintSettingsReadiness();
      }
    }
  })();
  paintSettingsReadiness();
  return pending.promise;
}
// Keep a Calendar/Tasks choice or Gemini key typed on this screen before the re-read.
// One refresh per window (DESIGN.md): the 휴일 tab reads its attendance panel from the title-bar ↻.
function cardPanelRefreshShown() {
  return S.mode === "edit" && S.edit === "timetable" && S.timetableTab === "holidays";
}
bindActions({ "card-panel-refresh": () => { attendanceCardMount?.read?.(); } });
// The ↻ also asks the chosen AI program's state again (AI-ROWS-01); its own grey badge shows it.
bindActions({ "connection-refresh": () => { syncConnectFields(); aiCliRecheck(); return refreshConnectionStatus(); } });
// Owner 2026-12-02: the last answer for this account says it has no school year, and the saved
// profile says homeroom teacher. A failed read leaves hasAnyYear unread and shows nothing (C6, C8).
function homeYearMissing() {
  return attendanceUiEnabled() && isHomeroomTeacher() && isGoogleReady(S.google) && S.google.hasAnyYear === false;
}
bindActions({
  // One answer is not taken as certain: the press reads the account once more. Only a second
  // "no year" opens the wizard at step 3; a read that fails says so in grey and changes nothing.
  "year-setup-again": async () => {
    let status = null;
    try { status = await call("google_status"); } catch (error) { if (error instanceof StaleAccountResponse) return; }
    if (status) adoptGoogleStatus(status);
    if (S.mode !== "home") return;
    if (!status || typeof S.google?.hasAnyYear !== "boolean") {
      setBanner("muted", "학년도를 지금 다시 확인하지 못했어요. 원인은 아직 확인하지 못했어요. 잠시 뒤 다시 눌러 주세요.");
      return;
    }
    if (S.google.hasAnyYear) { showToast("학년도를 확인했어요"); render(); return; }
    if (!(await call("begin_year_setup"))) { render(); return; }
    syncFinishedWizard = true;  // ACCT-SYNC-01: this wizard belongs to a finished setup; no saved-settings line
    accountProfileNeedsReload = true;
    await reloadAccountProfile();
  },
});
function homeHtml(behind) {
  const info = S.info;
  const visibleChecks = effectiveChecks().filter(
    (row) => attendanceUiEnabled() || row.tab !== "attendance"
  );
  const summary = checkSummary(visibleChecks);
  const yearMissing = homeYearMissing();
  // No green 모두 정상 while the year is missing (C6, C8).
  const problems = summary.bad + (yearMissing ? 1 : 0);
  const yearLine = yearMissing
    ? `<div class="banner warn year-missing" role="status"><span>서버에서 이 계정의 학년도를 찾지 못했어요. 출결을 쓰려면 학년도를 다시 설정해 주세요.</span><button class="btn-tonal" data-action="year-setup-again" data-busy-text="확인 중…">학년도 다시 설정하기</button></div>`
    : "";
  const pill = checksRetry.dirtyCards.size ? badge(checksRetry.failedAt ? "y" : "n", checksRetry.failedAt ? "변경 사항 확인 필요" : "변경 사항 점검 중…")
    : !S.checks.length ? badge("n", "점검 중…")
    : problems ? badge("y", `확인할 항목 ${problems}개`)
      + (summary.pending ? badge("n", `${summary.pending}개 확인 중…`) : "")
    : summary.pending ? badge("n", "연결 확인 중…")
    : summary.unread ? badge("n", S.google?.server_unreachable ? SERVER_UNREACHABLE_TEXT : unreadText(summary.unreadCards))
    : badge("g", "모두 정상");
  const name = (S.profileCache && S.profileCache["선생님이름"]) ? `${S.profileCache["선생님이름"]} 선생님, ` : "";
  // HOME-GROUP-01 (owner 2026-11-30): the four setup tiles first, then the daily work (the two
  // attendance tiles and the processed-notes card). DOM order is the visual and the keyboard order.
  const setupTiles = CARDS.map((card) => {
    const st = cardStatus(card);
    const warn = st.kind === "y" ? " warn" : "";
    return `<button class="tile${warn}" data-action="open-card" data-card="${card.key}">
      <span class="icbox${warn}">${icon(card.icon)}</span>
      <span class="tx"><span class="tt"><span class="tn">${esc(card.title)}</span> ${cardBadges(card)}</span>
      <span class="ds">${esc(cardDetail(card))}</span></span></button>`;
  }).join("");
  const dailyTiles = attendanceTilesHtml();
  const firstNotice = S.firstHomeNotice
    ? `<div class="first-banner"><span><b>모두 준비됐어요.</b> 이제 Brity 메신저에 메시지를 띄우고
        <b>${esc(prettyHotkey(S.draft.bridge.hotkey || DEFAULT_HOTKEY))}</b> 조합을 눌러 보세요 — 구글에 자동으로 정리돼요.</span>
      <button class="x" data-action="dismiss-first-notice" title="닫기">✕</button></div>`
    : "";
  const updateBanner = S.updateInfo && S.updateInfo.available
    && !hasCurrentFinalIssue(["start_update"])
    ? `<div class="update-banner"><span><b>새 버전(${esc(S.updateInfo.latest)})이 나왔어요.</b> ${esc(S.updateInfo.notes || "")}</span>
        <button class="btn" data-action="update-now" ${S.updating ? "disabled" : ""} data-busy-text="받는 중… (1~2분)">${S.updating ? "받는 중…" : "지금 업데이트"}</button></div>`
    : "";
  return `<div class="body home-body"${behind ? " inert" : ""}><div class="body-inner"><div class="page">
    ${behind ? "" : bannerHtml()}
    ${yearLine}
    ${updateBanner}
    ${syncNoticeHtml()}
    ${firstNotice}
    <div class="hero"><span class="hi">${esc(name)}안녕하세요</span><span class="pill">${pill}</span></div>
    ${checksRetry.inflight && S.checks.length ? '<p class="sub" style="margin:-6px 0 10px">다시 확인하고 있어요</p>' : ""}
    ${liveCardHtml()}
    <h2 class="home-group">기본 설정</h2>
    <div class="tiles">${setupTiles}</div>
    <h2 class="home-group">매일 하는 일</h2>
    ${dailyTiles ? `<div class="tiles home-daily">${dailyTiles}</div>` : ""}
    ${capListHtml()}
    <div class="infobar"><b>${esc(info.branding.name)} v${esc(info.version)}</b> · ${esc(info.branding.credit)}
      <span class="links">
        <button data-action="open-about">버전 및 제작 정보</button>
      </span></div>
  </div></div></div>`;
}
function renderHome() {
  root().innerHTML = homeHtml(false) + mergeDialogHtml() + signoutCardHtml() + toastHtml();
  markSyncNoticeSeen();
  if (shouldAutoRefreshChecks()) refreshChecks();
  if (!S.profileCache) call("read_profile").then((p) => {
    S.profileCache = p;
    render();
  }).catch(reportBackgroundFailure);
  // Tile and window share the full-year read made at app start (SCREENS, MAIN §7.1).
  if (attendanceTileVisible() && !currentClassYear() && isGoogleReady(S.google)) loadClassYear();
  if (S.caps === null) {
    loadCapturePage(1);
  }
  startCapturePoll();
}

/* ---------- 카드 창 — 홈 위에 뜨는 창 (사용자 결정 2026-07-31, ㄱ안) ---------- */
function windowHtml(title, body, big) {
  const messages = S.mode === "edit" && S.edit === "settings"
    ? `<div id="settings-status-messages">${bannerHtml()}</div>` : bannerHtml();
  return `<div class="win-overlay">
    <div class="win-modal${big ? " big" : ""}" role="dialog" aria-label="${esc(title)}">
      <div class="win-head"><h1 class="win-title">${esc(title)}</h1>
        <span class="save-state" id="save-state"></span>
        ${S.mode === "edit" && S.edit === "connect" ? connectionRefreshButtonHtml() : ""}
        ${inSettingsWindow() ? settingsRefreshButtonHtml() : ""}
        ${cardPanelRefreshShown() ? `<button type="button" class="win-refresh" data-action="card-panel-refresh" title="새로 읽기" aria-label="새로 읽기">${icon("refresh", "small")}</button>` : ""}
        ${S.mode === "message" ? capturePrintButtonsHtml() : ""}
        <button class="win-x" data-action="back-home" aria-label="닫기">✕</button></div>
      <div class="win-body"><div class="page">${messages}${body}</div></div>
    </div></div>`;
}
/* 창 닫기 — ✕·어두운 바깥 클릭·Esc·다른 카드로 넘어가기 전, 모두 이 하나를 탄다.
   저장을 마친 뒤에만 닫힌다. 저장이 실패하면 창은 남고 배너에 이유가 적힌다. */
async function closeWindow(opensAnother = false) {
  if (attendanceCardMount && !attendanceCardMount.canLeave()) return false;
  if (S.mode === "attendance") {
    leaveAttendanceWindow();
    render();
    // The window kept its band while it was open: now the screen follows the ended session.
    if (attendanceSessionEnded) { attendanceSessionEnded = false; checkGoogleOnReturn().catch(reportBackgroundFailure); }
    return true;
  }
  if (S.mode === "message") { closeCaptureWindow(); return true; }
  if (S.rosterEditor?.busy) return;
  // 이름·이메일을 하나도 넣지 않은 명단은 저장할 것이 없으니 그대로 닫는다(빈 명단 창이 ✕로 닫히지 않던 문제).
  if (S.mode === "edit" && S.edit === "timetable" && S.rosterEditor?.dirty && !S.rosterEditor.rows.some(rosterRowHasStudent)) S.rosterEditor = null;
  if (S.mode === "edit" && S.edit === "timetable" && !(await rosterSavedBeforeLeaving())) return;
  if (S.mode !== "edit" && S.mode !== "about") return true;
  const request = beginIssueRequest(Boolean(settingsAutoSavePromise || editAutoSavePromise));
  await stopHotkeyRecording();
  let saved = false;
  try { saved = await flushEditSave(); } catch (error) { handleCaughtError(error, request); return false; }
  if (!saved) return false;  // 배너에 이유가 적혀 있다
  S.fieldIssues = {};
  clearProblemIssue();
  S.mode = "home"; S.edit = null; S.banner = null; S.hk = null; render();
  // A linked window came from the attendance window: closing it goes back there (SCREENS).
  if (attendanceReturnPending && !opensAnother) openAttendanceWindow();
  // A reread of the saved screen waited for this window to close.
  if (accountProfileNeedsReload && !accountProfileReloadPromise && !opensAnother) reloadAccountProfile().catch(reportBackgroundFailure);
  return true;
}
/* 저장 상태 한 줄 — 창 제목 줄에 잠깐 나타난다.
   render()를 부르지 않고 글자만 갈아 끼운다. 다시 그리면 입력 중이던 칸에서
   커서가 튕겨 나가고 쓰던 글자가 끊긴다. */
let saveStateTimer = null;
function showSaveState(text, fadeAfter) {
  const el = document.getElementById("save-state");
  if (!el) return;
  el.textContent = text;
  clearTimeout(saveStateTimer);
  if (fadeAfter) saveStateTimer = setTimeout(() => { el.textContent = ""; }, fadeAfter);
}
/* 설정 화면 자동 저장 — 저장 버튼 없이, 값을 바꾸는 즉시 저장하고 도우미에 적용한다.
   저장(도우미 재시작)이 도는 사이의 새 변경은 버리지 않고 끝난 뒤 한 번 더 저장한다. */
let settingsAutoSaveBusy = false;
let settingsAutoSavePending = false;
let settingsAutoSavePromise = null;
function isHelperStartFailure(error) {
  return error instanceof AppIssueError && error.issue?.operation === "helper_start";
}
async function autoSaveSettings(afterHotkey, request) {
  if (!(S.mode === "edit" && S.edit === "settings")) return; // 마법사는 마지막에 한꺼번에 적용
  syncMessengerDraft();
  if (settingsAutoSaveBusy) { settingsAutoSavePending = true; return await settingsAutoSavePromise; }
  const owner = request || beginIssueRequest(false);
  const sessionEpoch = accountUiEpoch;
  settingsAutoSaveBusy = true;
  const savePromise = (async () => {
    do {
      if (!ownsIssueRequest(owner) || sessionEpoch !== accountUiEpoch) return false;
      settingsAutoSavePending = false;
      if (S.helperRestartPending) {
        try {
          await call("restart_helper");
          if (!ownsIssueRequest(owner) || sessionEpoch !== accountUiEpoch) return false;
          S.helperRestartPending = false;
        } catch (error) {
        if (sessionEpoch !== accountUiEpoch || error instanceof StaleAccountResponse) return false;
          handleCaughtError(error, owner);
          return false;
        }
      }
      const dirtyFields = new Set(editDirtyFields);
      editDirtyFields.clear();
      syncMessengerDraft();
      const folderProblem = await validateAttachmentFolder();
      if (sessionEpoch !== accountUiEpoch) return false;
      if (folderProblem) {
        dirtyFields.forEach((name) => editDirtyFields.add(name));
        setBanner("warn", folderProblem);
        return;
      }
      const updates = {};
      if (dirtyFields.has("hotkey")) updates.hotkey = S.draft.bridge.hotkey || DEFAULT_HOTKEY;
      if (dirtyFields.has("autostart")) updates.autostart = S.draft.bridge.autostart !== false;
      if (dirtyFields.has("error_reports_enabled")) updates.error_reports_enabled = S.draft.bridge.error_reports_enabled !== false;
      if (dirtyFields.has("brity_download_dir")) {
        updates.brity_download_dir = S.draft.bridge.brity_download_dir || DEFAULT_ATTACHMENT_FOLDER;
      }
      if (!Object.keys(updates).length) continue;
      let result = null;
      try {
        showSaveState("저장 중…");
        result = await callWithLocalRecovery(() => call("save_messenger", updates));
      } catch (error) {
        if (sessionEpoch !== accountUiEpoch || error instanceof StaleAccountResponse) return false;
        if (isHelperStartFailure(error)) {
          // 파일과 자동 시작 선택은 이미 확인했다. 다음 화면 동작에서는 도우미만 다시 시작한다.
          S.helperRestartPending = true;
          handleCaughtError(error, owner);
          return false;
        }
        dirtyFields.forEach((name) => editDirtyFields.add(name));
        handleCaughtError(error, owner);
        return false;
      }
      if (!ownsIssueRequest(owner) || sessionEpoch !== accountUiEpoch) return false;
      if (!result.saved) {
        dirtyFields.forEach((name) => editDirtyFields.add(name));
        S.hk.status = { kind: "bad", text: result.reason };
        setBanner("warn", result.reason);
        render();
        return;
      }
      S.hk.current = result.hotkey;
      if (afterHotkey) S.hk.status = { kind: "ok", text: `${prettyHotkey(result.hotkey)} · 저장했어요` };
      invalidateCardChecks("settings");
      showToast("저장했어요 — 도우미가 새 설정으로 실행 중이에요");
      render();
      showSaveState("저장됨", 2500);
    } while (settingsAutoSavePending || editDirtyFields.size);
    completeIssueRequest(owner);
    return true;
  })();
  settingsAutoSavePromise = savePromise;
  try {
    return await savePromise;
  } finally {
    if (settingsAutoSavePromise === savePromise) settingsAutoSavePromise = null;
    settingsAutoSaveBusy = false;
  }
}

/* 내 정보·시간표·연결 자동 저장 — 저장 버튼 없이, 값을 바꾸면 잠깐 뒤 저장한다.
   마법사(S.mode === "wizard")는 마지막에 한꺼번에 적용하므로 여기서 건드리지 않는다. */
const AUTO_SAVE_SCREENS = ["identity", "timetable", "connect"];
const AUTO_SAVE_DELAY_MS = 700;  // 타자를 치는 중간중간 저장하지 않을 만큼만 기다린다
let editAutoSaveTimer = null;
let editAutoSaveBusy = false;
let editAutoSavePending = false;
let editAutoSavePromise = null;
// 글자·선택 입력은 같은 조작에서 input 뒤 change가 한 번 더 온다. input으로 이미
// 저장한 값을 창을 닫을 때 change가 다시 저장하지 않도록 같은 입력칸의 두 이벤트를 묶는다.
const editInputTargets = new WeakSet();
/* 사람이 실제로 손댄 적이 있는지. 화면을 열어 보기만 하고 나오는 것은 저장할 일이 아니다 —
   그때도 저장하면 홈 점검 결과를 버리게 되어, 되돌아갈 때마다 홈이 처음부터 다시 점검한다. */
let editDirtyFields = new Set();
const SCOPED_IDENTITY_FIELDS = new Set([
  "선생님이름", "학년도", "학교명", "학교급", "담임여부", "담임학년", "담임반", "반이름", "부서직책", "담당업무",
  "출근시간", "퇴근시간", "조회시작", "1교시시작", "점심종료시간",
  "월요일마지막교시", "화요일마지막교시", "수요일마지막교시", "목요일마지막교시", "금요일마지막교시",
]);
const SCOPED_CALENDAR_FIELDS = new Set(CAL_LINK_FIELDS.flatMap(([id, name]) => [id, name]));
const SCOPED_TASK_FIELDS = new Set(TASK_LINK_FIELDS.flatMap(([id, name]) => [id, name]));
// AI-PROVIDER-01: the same scoped save carries the company and each company's key, model, effort.
const SCOPED_GEMINI_FIELDS = new Set([...AI_FIELD_NAMES, ...AI_SUMMARY_FIELDS]);
const CONNECT_FIELD_PAIRS = Object.fromEntries(
  [...CAL_LINK_FIELDS, ...TASK_LINK_FIELDS].flatMap(([id, name]) => [[id, name], [name, id]])
);
function markEditDirtyField(name) {
  if (!name) return;
  editDirtyFields.add(name);
  if (CONNECT_FIELD_PAIRS[name]) editDirtyFields.add(CONNECT_FIELD_PAIRS[name]);
}
function editedFieldName(box) {
  if (!box) return "";
  if (box.dataset && box.dataset.grid !== undefined) return "__timetable__";
  if (box.dataset && box.dataset.dayHour) return box.dataset.dayHour;
  if (box.dataset && box.dataset.dayMinute) return box.dataset.dayMinute;
  return box.name || "";
}
function dirtyValues(source, allowed, dirtyFields) {
  return Object.fromEntries([...dirtyFields]
    .filter((name) => allowed.has(name))
    .map((name) => [name, source[name]]));
}
function autoSaveScreen() {
  return S.mode === "edit" && AUTO_SAVE_SCREENS.includes(S.edit) ? S.edit : null;
}
function checkedEditSaveNotice(result) {
  const fail = message => { throw Object.assign(new Error(message), { editSaveResult: true }); };
  if (result?.parsed === false) {
    fail(result.detail || "이 컴퓨터에 입력을 저장했지만 설정을 적용하지 못했어요. 입력 내용을 확인해 주세요.");
  }
  return "";
}
async function autoSaveEdit(options) {
  const key = autoSaveScreen();
  if (!key) return true;
  if (editAutoSavePromise) {
    if (editDirtyFields.size) editAutoSavePending = true;
    return await editAutoSavePromise;
  }
  if (!editDirtyFields.size) return true;  // 고친 게 없다
  // 여기서 미리 내린다 — 저장하는 동안 들어온 수정은 다시 올라가서 한 번 더 저장된다.
  // 저장이 끝난 뒤에 내리면 그 사이의 수정을 놓친다.
  editAutoSaveBusy = true;
  showSaveState("저장 중…");
  const request = options?.request || beginIssueRequest(false);
  const sessionEpoch = accountUiEpoch;
  const call = (name, ...args) => callForAccount(sessionEpoch, name, ...args);
  let savedNotice = "";
  const checkSaved = result => { savedNotice = checkedEditSaveNotice(result) || savedNotice; };
  const savePromise = (async () => {
    do {
      if (sessionEpoch !== accountUiEpoch) return false;
      editAutoSavePending = false;
      const dirtyFields = new Set(editDirtyFields);
      editDirtyFields.clear();
      try {
        syncEditFields(key);
        const identity = dirtyValues(S.draft.profile, SCOPED_IDENTITY_FIELDS, dirtyFields);
        const calendars = dirtyValues(S.draft.profile, SCOPED_CALENDAR_FIELDS, dirtyFields);
        const tasks = dirtyValues(S.draft.profile, SCOPED_TASK_FIELDS, dirtyFields);
        const googleSaveContext = googleContextVersion;
        const gemini = dirtyValues(S.draft.bridge, SCOPED_GEMINI_FIELDS, dirtyFields);
        if (Object.keys(identity).length) {
          if (key === "identity" && attendanceUiEnabled()) await saveClassIdentity(dirtyFields);
          checkSaved(await callWithLocalRecovery(() => call("save_identity", identity)));
          if (attendanceUiEnabled() && key !== "identity" && (dirtyFields.has("담임여부") || yearSetupRun?.context === googleListContext()) && S.draft.profile["담임여부"] === "예") {
            const yearProblem = await ensureYearForProfile();
            if (yearProblem) savedNotice = `이 컴퓨터에 저장됨 · ${yearProblem}`;
          }
        }
        if (dirtyFields.has("__timetable__")) {
          if (!(await ensureGridLoaded(request))) return false;
          checkSaved(await callWithLocalRecovery(() => call("save_timetable", S.draft.grid)));
        }
        if (Object.keys(calendars).length) {
          checkSaved(await callWithLocalRecovery(() => call("save_calendars", calendars)));
          if (googleSaveContext === googleContextVersion) acknowledgeSavedGoogleTargets(calendars);
        }
        if (Object.keys(tasks).length) {
          checkSaved(await callWithLocalRecovery(() => call("save_tasks", tasks)));
          if (googleSaveContext === googleContextVersion) acknowledgeSavedGoogleTargets(tasks);
        }
        if (Object.keys(gemini).length) {
          const saved = await callWithLocalRecovery(() => call("save_gemini", gemini));
          checkSaved(saved);
        }
        // Keep unrelated cards' confirmed results while rechecking saved changes.
        invalidateCardChecks(key);
        if (dirtyFields.has("담임여부")) invalidateCardChecks("connect");
        S.profileCache = null;
        if (googleSaveContext === googleContextVersion && (Object.keys(calendars).length || Object.keys(tasks).length)) {
          refreshGoogleTargetStatuses(() => ownsIssueRequest(request)).then(() => {
            if (ownsIssueRequest(request)) updateIssueDom();
          });
        }
      } catch (error) {
        if (sessionEpoch !== accountUiEpoch || error instanceof StaleAccountResponse) return false;
        // 실패한 묶음은 다음 저장에서 다시 시도한다. 저장 도중 들어온 새 변경은 이미
        // editDirtyFields에 있으므로 합치기만 하고 지우지 않는다.
        dirtyFields.forEach((name) => editDirtyFields.add(name));
        if (error.editSaveResult) setBanner("warn", error.message, `edit-save:${key}`);
        else handleCaughtError(error, request);
        showSaveState("저장·반영 확인 필요");
        return false;
      }
      if (!ownsIssueRequest(request)) return false;
    } while (editAutoSavePending || editDirtyFields.size);
    completeIssueRequest(request);
    if (S.banner?.topic === `edit-save:${key}`) setBanner("warn", "");
    showSaveState(savedNotice || "저장됨", savedNotice ? undefined : 2500);
    return true;
  })();
  editAutoSavePromise = savePromise;
  try {
    return await savePromise;
  } finally {
    if (editAutoSavePromise === savePromise) editAutoSavePromise = null;
    editAutoSaveBusy = false;
  }
}
function scheduleEditAutoSave() {
  if (!autoSaveScreen()) return;
  clearTimeout(editAutoSaveTimer);
  editAutoSaveTimer = setTimeout(() => {
    // Clearing a structured save problem can redraw; keep this identity correction first.
    if (autoSaveScreen() === "identity") syncEditFields("identity");
    const request = beginIssueRequest(false);
    autoSaveEdit({ request }).catch((error) => handleCaughtError(error, request));
  }, AUTO_SAVE_DELAY_MS);
}
/* 창을 닫을 때 기다리던 저장을 지금 끝내고, 끝난 뒤에 홈으로 간다. */
/* 저장까지 마쳤으면 true. 저장이 실패했으면 false — 그때는 홈으로 보내지 않는다.
   이유가 적힌 배너를 못 보고 지나치면 무엇이 안 됐는지 알 길이 없다. */
async function flushEditSave() {
  clearTimeout(editAutoSaveTimer);
  if (S.mode !== "edit") return true;
  if (S.edit === "settings") {
    // 설정도 같은 규칙 — 열어 보기만 하고 나오면 저장(도우미 재시작)도, 홈 점검
    // 다시 돌기도 없어야 한다(사용자 확인 2026-07-31). 값을 바꾸면 그 자리에서
    // 이미 저장되므로, 여기서는 저장이 미처 못 따라온 경우만 마저 저장한다.
    if (settingsAutoSavePromise && !(await settingsAutoSavePromise)) return false;
    if (S.helperRestartPending || editDirtyFields.size) return await autoSaveSettings();
    return true;
  }
  if (!autoSaveScreen()) return true;
  const inFlightSave = editAutoSavePromise;
  if (inFlightSave) await inFlightSave;
  // 열어 보기만 한 창은 아무것도 만들지 않는다. 반면 저장 중 닫았다면 그 저장이
  // 끝난 뒤에도 아래의 연결 대상 만들기와 반환 ID 저장까지 계속해야 한다.
  if (!editDirtyFields.size && !inFlightSave) return true;
  if (S.edit === "connect") {
    // '새로 만들기'를 고른 캘린더·Tasks 목록은 여기서 실제로 만들어 ID를 채운다.
    // 타자를 칠 때마다 만들면 안 되므로 나갈 때 한 번만 한다. 로그인이 필요하거나
    // 최종 실패가 나면 현재 화면에서 안내하고, 해결 뒤 이 닫기 동작을 자동으로 잇는다.
    await provisionConnectTargets();
  }
  if (!editDirtyFields.size) return true;
  return await autoSaveEdit({ leaving: true });
}
for (const eventName of ["input", "change"]) {
  document.addEventListener(eventName, (event) => {
    const box = event.target;
    if (box?.dataset?.rosterCell || box?.closest?.(".att")) return;
    // 학급 단체톡 이름은 치는 즉시 상태로 보관한다 — 폴링 render가 지우지 않게 (검토 C3)
    if (box && box.name === "class-space-name") S.spaceDraftName = box.value;
    if (S.mode !== "edit") return;
    const changedField = editedFieldName(box);
    const duplicateChange = eventName === "change" && box && editInputTargets.has(box);
    if (eventName === "input" && box) editInputTargets.add(box);
    if (eventName === "change" && box) editInputTargets.delete(box);
    if (!duplicateChange) markEditDirtyField(changedField);
    if (S.edit === "settings") {
      if (eventName === "change"
          && (changedField === "autostart" || changedField === "brity_download_dir"
              || changedField === "error_reports_enabled")) {
        // 저장 예외(레지스트리 거부 등)가 무통지로 사라지면 화면과 실제 값이 어긋난다.
        const request = beginIssueRequest(settingsAutoSaveBusy);
        autoSaveSettings(false, request).catch((error) => handleCaughtError(error, request));
      }
      return;
    }
    if (!autoSaveScreen()) return;
    if (duplicateChange) return;
    scheduleEditAutoSave();
  });
}
function settingsEditBody() {
  // 도우미가 살아 있는지 보여주던 줄은 두지 않는다 — 죽었을 때는 홈 점검이
  // 설정 카드에 "꺼져 있음 — 단축키가 동작하지 않아요"를 띄우므로, 멀쩡할 때도
  // 늘 떠 있던 그 줄은 겹침이었다 (사용자 결정 2026-07-31).
  return `
    <h1>설정</h1>
    <p class="sub">단축키와 자동 실행을 관리해요. 바꾸면 바로 저장되고 도우미가 새 설정으로 다시 시작해요.</p>
    ${settingsSectionHtml(S.draft.bridge)}`;
}
// 업데이트 상태·버튼 — '버전 및 제작 정보' 화면의 한 줄에서 쓴다.
function updateControls() {
  if (hasCurrentFinalIssue(["get_update_info", "start_update"])) {
    return { st: `<span class="st warn">위 문제 안내를 확인해 주세요</span>`, btn: "" };
  }
  if (S.updating) {
    return { st: `<span class="st new">설치 파일을 받는 중… (1~2분)</span>`,
             btn: `<button class="btn" disabled>받는 중…</button>` };
  }
  if (S.updateInfo && S.updateInfo.available) {
    return { st: `<span class="st new">새 버전 ${esc(S.updateInfo.latest)}가 나왔어요</span>`,
             btn: `<button class="btn" data-action="update-now" data-busy-text="받는 중… (1~2분)">지금 업데이트</button>` };
  }
  if (S.updateCheck === "latest") {
    return { st: `<span class="st ok">지금이 최신 버전이에요</span>`,
             btn: `<button class="btn-quiet" data-action="update-check" data-busy-text="확인 중…">업데이트 확인</button>` };
  }
  if (S.updateCheck === "failed") {
    return { st: `<span class="st warn">업데이트 확인을 하지 못했어요</span>`,
             btn: `<button class="btn-quiet" data-action="update-check" data-busy-text="확인 중…">업데이트 다시 확인</button>` };
  }
  return { st: `<span class="st"></span>`,
           btn: `<button class="btn-quiet" data-action="update-check" data-busy-text="확인 중…">업데이트 확인</button>` };
}
// 창을 닫으면 기다리던 저장을 끝낸 뒤에 홈으로 간다(closeWindow → flushEditSave).
function renderEdit(key) {
  let body = "";
  if (key === "connect") body = stepConnect();
  // 2026-11-17 (owner): 내 정보 has no 출결 section; its three items moved to 신고서 만들기, 출결 기록 and 종합.
  else if (key === "identity") body = stepIdentity() + `<div class="section-h" style="margin-top:26px">하루 일과</div>` + stepDay().replace(/^[\s\S]*?<\/p>/, "");
  else if (key === "timetable") body = timetableEditBody();
  else if (key === "settings") body = settingsEditBody();
  // 화면 제목은 창 제목 줄이 맡는다 — 본문 맨 앞의 <h1>은 뗀다. 마법사는 이 길을
  // 지나지 않으므로 원래 <h1>을 그대로 쓴다.
  body = body.replace(/^\s*<h1>[\s\S]*?<\/h1>\s*/, "");
  const card = CARDS.find((c) => c.key === key);
  root().innerHTML = homeHtml(true)
    + windowHtml(card ? card.title : "", body, key === "connect" || key === "timetable")
    + toastHtml();
}
function syncEditFields(key) {
  if (key === "identity") { syncProfileFields(); syncDayFields(); }
  if (key === "timetable") syncGridFields();
  if (key === "connect") syncConnectFields();
  if (key === "settings") syncMessengerDraft();
}
async function loadForEdit(key, request) {
  const profile = await callWithLocalRecovery(() => call("read_profile"));
  if (!ownsIssueRequest(request)) return false;
  let grid = null;
  let settings = null;
  if (key === "timetable" || key === "identity") {
    grid = await callWithLocalRecovery(() => call("read_grid"));
    if (!ownsIssueRequest(request)) return false;
  }
  if (key === "connect" || key === "settings") {
    settings = await callWithLocalRecovery(() => call("get_messenger_settings"));
    if (!ownsIssueRequest(request)) return false;
  }
  S.profileCache = profile;
  // 저장본이 이긴다 — 저장 없이 홈으로 나가며 버린 편집이 재진입 화면에
  // 남거나 연결 화면 저장에 편승 커밋되면 안 된다. (bridge·grid와 같은 규칙)
  S.draft.profile = Object.assign({}, profile);
  if (key === "identity" && attendanceUiEnabled()) {
    await loadClassYear(true);
    if (!ownsIssueRequest(request)) return false;
    const doc = currentClassYear()?.phase === "ready" ? currentClassYear().answer?.yearDoc : null;
    if (doc) hydrateClassIdentity(doc);
  }
  if (key === "connect") {
    applyInvalidatedGoogleTargets();
  }
  if (grid !== null) S.draft.grid = grid;
  if (settings !== null) {
    S.draft.bridge = Object.assign({}, settings);
    // Model lists, key checks and rough costs arrive with the saved settings for this visit.
    S.aiInfo = settings.ai && typeof settings.ai === "object" ? settings.ai : {};
    delete S.draft.bridge.ai;
    S.aiKeyStatus = {}; S.aiKeyTouched = {}; S.aiCliChecked = {}; S.aiCliCheckFailed = {};
    S.aiCliJob = {}; aiCliStopPolls();
    S.hk = {
      current: settings.hotkey || DEFAULT_HOTKEY,
      recording: false,
      status: null,
    };
  }
  if (key === "connect") S.connectTab = "ai";   // the first tab (CONNECT-AI-TAB-01)
  // The roster lives on the server: a new opening reads it again, unless typing or a locked request waits here.
  if (key === "timetable" && S.rosterEditor && !S.rosterEditor.dirty && !S.rosterEditor.busy && !S.rosterEditor.pendingWrite) S.rosterEditor = null;
  // openCard가 화면 소유권을 먼저 settings로 바꾼 뒤 refreshSettingsStatus()를 시작한다.
  if (key === "settings") S.settingsRefreshOnOpen = true;
  return true;
}

/* ---------- 버전 및 제작 정보 ---------- */
const LATEST_RELEASE_URL = "https://github.com/rheps/teacher-manager/releases/latest";
function renderAbout() {
  const b = S.info.branding;
  const u = updateControls();
  const directDisabled = S.updating ? " disabled" : "";
  const manualInstallGuide = "자동 업데이트가 정상적으로 되지 않는 경우, 아래 주소를 눌러 GitHub 릴리즈 페이지에서 최신 설치 파일을 직접 내려받은 뒤 실행해 주세요. 기존 프로그램을 삭제할 필요 없이 그대로 설치하면 업데이트됩니다.";
  root().innerHTML = homeHtml(true) + windowHtml("버전 및 제작 정보", `
    <h2 class="about-brand">${esc(b.name)}</h2>
    <p class="sub">${esc(b.tagline)}</p>
    <div class="panel">
      <div class="row"><span class="name">버전</span><span class="st">v${esc(S.info.version)}</span></div>
      <div class="row"><span class="name">만든 사람</span><span class="st">${esc(b.credit.replace("만든 사람: ", ""))}</span></div>
      <div class="row"><span class="name">게시자</span><span class="st">${esc(b.publisher)}</span></div>
      <div class="row"><span class="name">프로그램 업데이트</span>${u.st}${u.btn}</div>
      <div class="update-manual-note"><p class="update-manual-text">${esc(manualInstallGuide)}</p>
        <button type="button" class="update-manual-link" role="link" data-action="link-open" data-url="${LATEST_RELEASE_URL}"${directDisabled}>${esc(LATEST_RELEASE_URL)}</button></div>
    </div>
    <div class="section-h">웹사이트</div>
    ${linkRow(b.website)}`, false) + toastHtml();
}

async function openCard(key) {
  // 창이 떠 있는 채로 다른 카드를 여는 길(홈 점검의 "설정 열기" 등)은 지금 창을
  // 같은 닫기 흐름(저장 마무리 포함)으로 닫고 나서 연다 — 한 번에 한 창.
  if (S.mode === "edit" || S.mode === "about" || S.mode === "attendance" || S.mode === "message") {
    if (!(await closeWindow(true))) return;
  }
  S.banner = null;
  S.firstHomeNotice = false;  // 카드에 다녀오면 처음 안내 띠는 접는다
  const request = beginIssueRequest(false);
  if (!(await loadForEdit(key, request))) return;
  // 연결 자료를 읽으며 출결 수리가 필요한 것을 확인하면 첫 탭을 출결로 바꾼다.
  // 이 변화는 사용자가 다른 화면으로 옮긴 것이 아니므로, 방금 끝난 읽기의 소유 화면도
  // 새 탭으로 맞춘 뒤 창을 연다. 각 await 직후의 검사는 늦은 응답을 이미 걸러 냈다.
  if (key === "connect") request.screen = screenKey();
  if (!ownsIssueRequest(request)) return;
  // 저장된 점검에서 이 카드의 문제를 실제 입력칸 오류로 옮겨 보여준다.
  S.fieldIssues = {};
  uniqueChecks(S.checks)
    .filter((c) => c.card === key && c.ok === false)
    .forEach((c) => { S.fieldIssues[c.target] = issue(c.key, c.target, c.fix || c.detail || c.label, c.tab); });
  if (!ownsIssueRequest(request)) return;
  S.mode = "edit"; S.edit = key; editDirtyFields.clear();
  // 설정 화면은 열 때마다 실제 상태를 다시 확인한다 — 홈 점검과 화면이 어긋나지 않게.
  // 화면을 먼저 지정해야 늦은 결과가 홈 요청으로 잘못 귀속되지 않는다.
  if (S.settingsRefreshOnOpen) {
    S.settingsRefreshOnOpen = false;
    refreshSettingsStatus().catch(reportBackgroundFailure);
  }
  render();
}
bindActions({
  "field-eye": (el) => {
    // 가려진 값을 잠깐 보여준다. 다시 누르면 도로 가린다.
    const input = document.querySelector(`input[name="${el.dataset.field}"]`);
    if (!input) return;
    const showing = input.type === "text";
    input.type = showing ? "password" : "text";
    el.title = showing ? "보기" : "숨기기";
    el.setAttribute("aria-label", showing ? "입력한 값 보기" : "입력한 값 가리기");
    el.innerHTML = icon(showing ? "eye" : "eye-off", "small");
  },
  "open-card": (el) => openCard(el.dataset.card),
  "back-home": () => closeWindow(),
  "open-about": () => { S.mode = "about"; render(); },
  "open-attendance": (el) => openAttendanceWindow(el.dataset.window === "chat" ? "chat" : "att"),
});

/* ---------- the attendance windows (web/attendance.js) ----------
   Preact keeps its tree in #att-root, beside #app, because render() replaces #app on every paint.
   While one is open S.mode is "attendance" and Home paints behind it.
   WIN-SPLIT-01 (owner 2026-11-27): the same module draws two windows, one at a time. "att" is 출결 (records,
   reports, 종합); "chat" is Google Chat 보내기 (reminders, links, messenger content). attendanceWindowKind is the
   one that is open, or was open last: a linked card window returns to it. */
let attendanceMount = null;
let attendanceWindowKind = "att";
let attendanceJump = null;             // { tab? } for the next mount: a jump from the other window.
let attendanceChatSetupPending = false;
let attendanceSessionEnded = false;
let attendanceReturnPending = false;   // A linked window is open and goes back to this window.
let attendanceMemoAccount = "";        // The account the window's memory belongs to.
let attendancePcInfoValue = { hasGeminiKey: null, profile: null };
function attendanceTileVisible() {
  // For a homeroom teacher with a school year on the server. A failed /v1/me leaves hasAnyYear
  // unread, which changes nothing (MAIN §7.14): the tile stays, grey.
  return attendanceUiEnabled() && isHomeroomTeacher() && S.google?.hasAnyYear !== false;
}
// NOTICE-TAB-01: the notices of today that this PC holds (its own files, no request), for the Google Chat 보내기 tile's
// "오늘 보낼 안내". Kept with the account context and the day they were read for: another account's or another day's
// read is never shown. Read again when the tile is painted and the last read is older than HOME_NOTICES_MS.
const HOME_NOTICES_MS = 30000;
let homeNotices = null;        // { context, day, out, at }
let homeNoticesPending = "";   // context + day of the read that is running
function localDay() {
  const now = new Date(), two = n => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}
function homeNoticesNow() {
  const held = homeNotices;
  return held && held.context === googleListContext() && held.day === localDay() ? held : null;
}
function loadHomeNotices(force = false) {
  if (!attendanceTileVisible() || !isGoogleReady(S.google)) return;
  const context = googleListContext(), day = localDay(), key = `${context}|${day}`, held = homeNoticesNow();
  if (homeNoticesPending === key || (!force && held && Date.now() - held.at < HOME_NOTICES_MS)) return;
  homeNoticesPending = key;
  call("daily_notices", day)
    .then(out => { if (context === googleListContext()) { homeNotices = { context, day, out, at: Date.now() }; paintAttendanceTile(); } })
    .catch(error => { if (context === googleListContext()) homeNotices = { context, day, out: { notes: [], failed: true }, at: Date.now() }; reportBackgroundFailure(error); })
    .finally(() => { if (homeNoticesPending === key) homeNoticesPending = ""; });
}
// A failure here is logged and the tile stays grey: the rest of Home does not depend on it (OBS-09).
function attendanceTileSummary(answer, which) {
  try {
    if (which === "chat" && answer) loadHomeNotices();
    return window.TMAttendance.homeSummary(answer, which, which === "chat" ? homeNoticesNow() : undefined);
  } catch (error) {
    console.error(error);
    return { tone: "muted", text: "확인하지 못했어요", detail: "" };
  }
}
// WORK-CONNECT-01: the 연결 check's counts from the same whole read as the tiles; null when there is none to judge by.
function attendanceConnectWork() {
  const year = currentClassYear();
  if (!attendanceTileVisible() || year?.phase !== "ready" || year.stale || !window.TMAttendance?.connectWork) return null;
  try {
    return window.TMAttendance.connectWork(year.answer);
  } catch (error) {
    console.error(error);
    return null;
  }
}
// TILE-TEXT-01 (owner 2026-12-01): a tile with nothing to do, or not read yet, still says what its window holds,
// in words taken from that window's tab names, so the sub-line is never empty and the tile keeps its height.
const ATTENDANCE_TILES = [
  { which: "att", id: "attendance-tile", title: "출결", icon: "calendar-check", idle: "출결기록하기 · 직접 신고한 출결 기록 · 종합" },
  { which: "chat", id: "chat-tile", title: "Google Chat 보내기", icon: "message-square", idle: "출결서류 독려 · Brity messenger 내용 · 출결신고 링크" },
];
function attendanceTileHtml(tile = ATTENDANCE_TILES[0]) {
  if (!attendanceTileVisible()) return "";
  const year = currentClassYear();
  const reading = googleAuthCheckFailed(S.google) ? false : !isGoogleReady(S.google) || !year || year.phase === "pending";
  // SIGNOUT-CARD-01: a confirmed logout is amber 로그인 필요; anything not confirmed stays grey 확인 중….
  const summary = signedOutConfirmed() ? { tone: "warn", text: "로그인 필요", detail: "" }
    : reading ? { tone: "muted", text: "확인 중…", detail: "" }
    : attendanceTileSummary(year?.phase === "ready" && !year.stale ? year.answer : null, tile.which);
  const kind = summary.tone === "ok" ? "g" : summary.tone === "warn" ? "y" : "n";
  return `<button class="tile" id="${tile.id}" data-action="open-attendance" data-window="${tile.which}">
      <span class="icbox">${icon(tile.icon)}</span>
      <span class="tx"><span class="tt"><span class="tn">${esc(tile.title)}</span> ${badge(kind, summary.text)}</span>
      <span class="ds">${esc(summary.detail || tile.idle)}</span></span></button>`;
}
// The two tiles share the first row: 출결 at the left, Google Chat 보내기 immediately to its right.
function attendanceTilesHtml() { return ATTENDANCE_TILES.map(attendanceTileHtml).join(""); }
function paintAttendanceTile() {
  ATTENDANCE_TILES.forEach((tile) => {
    const element = document.querySelector(`#${tile.id}`);
    if (element) replaceIfChanged(element, attendanceTileHtml(tile));
  });
}
function attendancePcInfo() { return attendancePcInfoValue; }
function readAttendancePcInfo() {
  const p = S.profileCache || S.draft.profile || {};
  const grade = String(p["담임학년"] || "").trim(), classNumber = String(p["담임반"] || "").trim();
  attendancePcInfoValue = { hasGeminiKey: null, profile: { schoolName: String(p["학교명"] || "").trim(), grade, classNumber,
    classLabel: grade && classNumber ? `${grade}학년 ${classNumber}반` : "", teacherName: String(p["선생님이름"] || "").trim() } };
  // Only whether a key is here leaves this function, never the key. AI-ATT-01: AI 출결 입력 uses
  // the chosen AI, so the key that counts is that company's; a program on this PC has none and
  // is checked when it runs (the name hasGeminiKey is the attendance window's existing field).
  call("get_messenger_settings")
    .then(saved => {
      const chosen = aiProvider(saved || {});
      attendancePcInfoValue = { ...attendancePcInfoValue,
        hasGeminiKey: aiIsCli(chosen) || Boolean(String(saved?.[`${chosen}_api_key`] || "").trim()) };
    })
    .catch(reportBackgroundFailure);
}
function mountAttendanceWindow() {
  if (attendanceMount) return;  // One window, one tree.
  const year = currentClassYear();
  const jump = attendanceJump || {};
  attendanceJump = null;
  attendanceMount = window.TMAttendance.mount(document.getElementById("att-root"), {
    window: attendanceWindowKind, startTab: jump.tab || "",
    dataCall, readChatStatus: readClassChat, watchChatStatus: watchClassChat,
    // CHAT-IMAGE-01: the app's own screenshot of the class-notice card the window drew (PNG, memory only).
    captureCard: (clips, scale) => call("capture_card_images", clips, scale),
    // CHAT-IMAGE-01: today's notices out of the saved 종합 정리, and this PC's record of what was sent of them.
    dailyNotices: (today) => call("daily_notices", today),
    // LOG-VIEW-01: the notes this PC still has for the note keys of a send in the log (to draw its pages again).
    noticeNotes: (keys) => call("notice_notes", keys),
    // SENT-LOG-GROUP-01: the pictures of a notice send, kept on this PC only.
    noticeImagesSave: (requestId, images, names, year) => call("notice_images_save", requestId, images, names || [], year || 0),
    noticeImagesList: (requestIds) => call("notice_images_list", requestIds),
    noticeImagesRead: (requestId) => call("notice_images_read", requestId),
    noticeImagesPrune: (keep, year, olderThan) => call("notice_images_prune", keep, year, olderThan),
    noticeBegin: (keys, reader, today, more, students, sig) => call("notice_begin", keys, reader, today, more, students || null, sig || ""),
    noticeFinish: (keys, reader, requestId, outcome, counts, students) => call("notice_finish", keys, reader, requestId, outcome, counts, students || null),
    // NOTICE-TAB-01 [삭제]: a notice is taken off today's list for one reader (this PC's record only).
    noticeSkip: (key, reader, students) => call("notice_skip", key, reader, students || null),
    saveCard: (images, name) => call("save_card_images", images, name),
    chatSetup: attendanceChatSetupPending,
    aiInput: args => call("attendance_ai_input", args),
    aiProgress: token => call("attendance_ai_progress", token),
    diagnostic: logAttendanceUiDiagnostic,
    openLinked: openAttendanceLink,
    openSms: (number, text) => call("open_sms", number, text),
    // 모든 학년도 출결 기록 엑셀로 내보내기 lives in the 종합 tab (owner 2026-11-17).
    exportAll: () => call("attendance_export"),
    // NEIS-SAVE-01: the 나이스 모양 month as xlsx or PDF where the teacher chooses, and Explorer on that file.
    neisSave: (kind, name, doc) => call("neis_save", kind, name, doc),
    neisOpenFolder: () => call("neis_open_folder"),
    // VOICE-WINH-01: the program sends Win+H so Windows voice typing turns on for the AI box.
    voiceTyping: () => call("voice_typing_press"),
    onClose: () => closeWindow(),
    pcInfo: attendancePcInfo,
    initialRead: year?.phase === "ready" && !year.stale && year.answer?.year ? year.answer : undefined,
    onRead: answer => { adoptClassYearAnswer(answer); paintAttendanceTile(); loadClassChat(true).catch(reportBackgroundFailure); },
  });
  attendanceChatSetupPending = false;
}
function unmountAttendanceWindow() {
  const mounted = attendanceMount;
  attendanceMount = null;
  if (mounted) mounted.unmount();
  if (mounted) loadHomeNotices(true);   // what was sent or taken off in the window shows on the tile
}
function leaveAttendanceWindow() {
  unmountAttendanceWindow();
  if (S.mode === "attendance") { S.mode = "home"; S.edit = null; }
}
function openAttendanceWindow(kind = attendanceWindowKind, jump = null) {
  if (S.mode === "attendance" || !window.TMAttendance) return;
  attendanceWindowKind = kind === "chat" ? "chat" : "att";
  attendanceJump = jump;
  attendanceReturnPending = false;
  attendanceMemoAccount = verifiedGoogleAccount(S.google) || attendanceMemoAccount;
  S.timetableTab = "timetable";  // A link's roster tab ends with that link.
  S.banner = null;
  S.firstHomeNotice = false;
  clearProblemIssue();
  readAttendancePcInfo();
  S.mode = "attendance";
  S.edit = null;
  render();
  mountAttendanceWindow();
}
// One window at a time: a link closes this window and opens the target, and closing the target
// comes back here, on the same tab, scroll and filters (SCREENS, Q27 default).
async function openAttendanceLink(target) {
  const kind = String(target?.kind || "");
  if (kind === "external") { await call("open_url", String(target.url || "")); return; }
  // A link pressed inside the embedded 연결 → 출결 card has no attendance window to come back to.
  const fromWindow = S.mode === "attendance";
  // WIN-SPLIT-01: a jump between the two windows (a tab of the other one).
  if (kind === "chat-window" || kind === "attendance-window") {
    if (!fromWindow) return;
    leaveAttendanceWindow();
    openAttendanceWindow(kind === "chat-window" ? "chat" : "att", { tab: String(target.tab || "") });
    return;
  }
  // During setup a link inside an embedded card moves between wizard steps; it never opens a dashboard card.
  if (S.mode === "wizard") {
    if (kind === "roster") {
      const student = target.studentId && currentClassYear()?.answer?.students?.find(row => row.id === target.studentId);
      const label = student ? `${String(student.number || "").trim()}${String(student.name || "").trim()}`
        : String(target.label || "").replace(/^(\d{1,3})번\s+(.+)$/, (_match, number, name) => number + name.trim());
      if (target.focusEmail && label) S.rosterEmailFix = { labels: new Set([label]), originals: null, focusPending: true };
      await goStepAsync(6);
    } else if (kind === "profile") await goStepAsync(3);
    else if (kind === "brity" || kind === "attendance-connect") {
      // "brity" comes only from the attendance AI's missing-key fix: the key is on the AI 연결 tab now (CONNECT-AI-TAB-01).
      S.connectTab = kind === "brity" ? "ai" : "attendance";
      if (S.step === 8) render(); else await goStepAsync(8);
    } else if (kind === "reapprove") await actions["reauthorize-google"]();
    else if (kind === "relogin") await signInAgainFromAttendance();
    return;
  }
  leaveAttendanceWindow();
  attendanceReturnPending = fromWindow;
  try {
    if (kind === "roster") {
      const student = target.studentId && currentClassYear()?.answer?.students?.find(row => row.id === target.studentId);
      const label = student ? `${String(student.number || "").trim()}${String(student.name || "").trim()}`
        : String(target.label || "").replace(/^(\d{1,3})번\s+(.+)$/, (_match, number, name) => number + name.trim());
      if (target.focusEmail && label) S.rosterEmailFix = { labels: new Set([label]), originals: null, focusPending: true };
      S.timetableTab = "roster";
      await openCard("timetable");
    } else if (kind === "holidays") {
      S.timetableTab = "holidays";
      await openCard("timetable");
    } else if (kind === "attendance-connect") {
      await openCard("connect"); S.connectTab = "attendance"; render();
    } else if (kind === "brity") {
      await openCard("connect");   // opens on the AI 연결 tab, where the missing key is entered (CONNECT-AI-TAB-01)
    } else if (kind === "profile") {
      await openCard("identity");
    } else if (kind === "reapprove") {
      await actions["reauthorize-google"]();
    } else if (kind === "relogin") {
      await signInAgainFromAttendance();
    } else {
      attendanceReturnPending = false;
      openAttendanceWindow();
    }
  } catch (error) {
    // The target did not open: Home shows the reason, which the window would have covered.
    attendanceReturnPending = false;
    handleCaughtError(error);
  }
}
// 다시 로그인: the status read signs this PC out if the session really ended, then the sign-in starts.
async function signInAgainFromAttendance() {
  attendanceSessionEnded = false;
  render();
  await checkGoogleOnReturn();
  if (accountProfileReloadPromise) await accountProfileReloadPromise;
  if (isGoogleReady(S.google) || googleAuthCheckFailed(S.google)) { openAttendanceWindow(); return; }
  if (S.mode !== "wizard" || S.step !== 2) { await actions["goto-settings"](); }
  await startSignin("gws_login_start");
}
function returnToAttendanceAfterSignin() {
  if (!attendanceReturnPending) return;
  if (S.mode === "edit" && S.edit === "settings") closeWindow().catch(reportBackgroundFailure);
  else if (S.mode === "home") openAttendanceWindow();
  else attendanceReturnPending = false;
}
// MAIN §6.5: on focus return and on the 30-minute refresh the tile reloads when `revision`
// changed. The open window runs the same check itself, and the wizard has no tile.
let yearRevisionTimer = null;
function scheduleYearRevisionCheck() {
  // Deferred, so the click that brought the window back lands first (OBS-07).
  clearTimeout(yearRevisionTimer);
  yearRevisionTimer = setTimeout(() => { checkYearRevision().catch(reportBackgroundFailure); }, 400);
}
async function checkYearRevision() {
  if (["attendance", "wizard", "loading"].includes(S.mode) || !attendanceTileVisible() || !isGoogleReady(S.google) || classYearPending) return;
  const year = currentClassYear();
  if (!year) { loadClassYear(); return; }
  if (year.phase !== "ready") { if (year.phase === "failed") loadClassYear(true); return; }
  const reply = await dataCall("/v1/data/check", {});
  if (year !== currentClassYear()) return;
  if (reply?.status !== 200 || !reply.body) {
    if (reply?.status !== 401) { S.classYear = { ...year, stale: true }; paintAttendanceTile(); }
    return;
  }
  const a = year.answer;
  if (reply.body.year !== a.year || (reply.body.revision || 0) !== (a.revision || 0)
      || reply.body.activeYear !== a.activeYear || reply.body.currentYearReady !== a.currentYearReady) {
    await loadClassYear(true);
  } else if (year.stale) {
    S.classYear = { ...year, stale: false };
    paintAttendanceTile();
  }
}

/* 어두운 바깥을 눌러 닫기 — mousedown이 가림막에서 시작했을 때만 닫는다.
   창 안에서 글자를 긁다 바깥에서 손을 떼는 것은 닫기가 아니다. */
let backdropPressed = false;
document.addEventListener("mousedown", (event) => {
  backdropPressed = !!(event.target.classList && event.target.classList.contains("win-overlay"));
});
document.addEventListener("click", (event) => {
  if (!backdropPressed) return;
  backdropPressed = false;
  // A double-click on a board row: its second click lands on the backdrop of the window just opened.
  if (S.mode === "message" && Date.now() - capDetailOpenedAt < 500) return;
  if (event.target.classList && event.target.classList.contains("win-overlay")) closeWindow();
});
// REG-DETAIL-POPUP-01: Enter or Space on a focused block of the 등록내역 list opens its text window
// (only when the block itself has the focus, not a button inside it).
document.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  const block = event.target;
  if (!block || !block.classList || !block.classList.contains("cap-block-open")) return;
  event.preventDefault();
  busyWrap(block, actions["cap-item-view"]);
});
/* Esc로 닫기 — 단축키를 새로 누르는 중이면 위쪽의 잡기 전용 리스너가 녹음 취소만 하고
   preventDefault를 걸어 두므로(defaultPrevented), 그때는 창을 닫지 않는다. */
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  if (hotkeyCapture.active) return;
  if (attendanceCardMount?.hasDialog()) return;
  if (S.workspaceGuideOpen) { S.workspaceGuideOpen = false; render(); return; }
  if (S.mergeAsk && S.mode === "home") { S.mergeAsk = null; render(); return; }   // NOTE-MERGE-01: Esc is [취소]
  if (S.mode === "message" && S.capDetail && S.capDetail.itemView) { closeCaptureItemView(); return; }   // REG-DETAIL-POPUP-01: Esc is [닫기]
  // The attendance window decides for itself: an open dialog or the selection first (SCREENS).
  if (S.mode !== "edit" && S.mode !== "about" && S.mode !== "message") return;
  closeWindow();
});

/* ---------- 라우터 ---------- */
function screenKey() { return `${S.mode}|${S.step}|${S.edit}|${S.connectTab}`; }
const resumeHandlers = {
  "google-login": null,
  "chat-permission": null,
  "chat-space-list": null,
  "attachment-download": null,
};
let googleLoginResumeContext = null;
let googleLoginResumeGeneration = 0;
let resumeRequestToken = 0;
function registerResumeHandler(key, handler) {
  if (!Object.prototype.hasOwnProperty.call(resumeHandlers, key)) return false;
  resumeHandlers[key] = typeof handler === "function" ? handler : null;
  return true;
}
async function openGoogleLoginSettings() {
  const request = beginIssueRequest(false);
  if (!(await loadForEdit("settings", request)) || !ownsIssueRequest(request)) return false;
  S.fieldIssues = {};
  S.mode = "edit";
  S.edit = "settings";
  editDirtyFields.clear();
  render();
  refreshSettingsStatus().catch(reportBackgroundFailure);
  return true;
}
function copyGoogleResumeValue(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}
function captureGoogleResumeContext() {
  if (S.mode === "edit" && S.edit === "settings") return null;
  if (S.mode !== "edit" && S.mode !== "wizard") return null;
  return {
    generation: googleLoginResumeGeneration,
    originScreen: screenKey(),
    interruptedAction: problemIssueResumeAction,
    mode: S.mode,
    step: S.step,
    edit: S.edit,
    connectTab: S.connectTab,
    draft: copyGoogleResumeValue(S.draft),
    fieldIssues: copyGoogleResumeValue(S.fieldIssues),
  };
}
async function replayInterruptedGoogleAction(context) {
  const actionKey = String(context?.interruptedAction || "");
  if (!actionKey || screenKey() !== context.originScreen) return false;
  const request = beginIssueRequest(false, actionKey);
  try {
    if (actionKey === "go-next") await goNextAsync();
    else if (actionKey === "back-home") await closeWindow();
    else return false;
  } catch (error) {
    handleCaughtError(error, request);
  }
  return true;
}
async function resumeInterruptedGoogleScreen(request) {
  const context = googleLoginResumeContext;
  googleLoginResumeContext = null;
  const onGoogleLoginScreen = (S.mode === "edit" && S.edit === "settings")
    || (S.mode === "wizard" && S.step === 2);
  if (!context
      || context.generation !== googleLoginResumeGeneration
      || !ownsIssueRequest(request)
      || !onGoogleLoginScreen) return false;
  S.mode = context.mode;
  S.step = context.step;
  S.edit = context.edit;
  S.connectTab = context.connectTab;
  S.draft = context.draft;
  applyInvalidatedGoogleTargets();
  S.fieldIssues = context.fieldIssues || {};
  S.banner = null;
  clearProblemIssue();
  render();
  await replayInterruptedGoogleAction(context);
  return true;
}
registerResumeHandler("google-login", async () => {
  googleLoginResumeGeneration += 1;
  googleLoginResumeContext = captureGoogleResumeContext();
  await openGoogleLoginSettings();
});
registerResumeHandler("chat-space-list", async ({ ownsRequest }) => {
  const context = chatReadContext();
  // Reuse the same loading/error ownership as manual and external-return reads.
  S.chatSpaces = undefined;
  await loadChatStatus(true);
  if (!ownsRequest() || context !== chatReadContext()) return;
  if (!S.chatStatus?.connected || S.chatStatus.read_failed) return;
  await loadChatSpaces(true);
  if (!ownsRequest() || context !== chatReadContext()) return;
  if (S.chatSpacesError) return;
  S.chatSpaceName = String(S.chatStatus.class_space_name || "");
  S.spaceCreate = null;
  clearProblemIssue();
  render();
});
function invalidateIssueResume() { resumeRequestToken += 1; }
async function dispatchIssueResume(issue, actionKey) {
  const resume = String(issue?.resume || "");
  if (!resume || actionKey !== resume) return;
  const handler = resumeHandlers[resume];
  if (typeof handler !== "function") return;
  const requestToken = ++resumeRequestToken;
  const requestScreen = screenKey();
  const ownsRequest = () => requestToken === resumeRequestToken && requestScreen === screenKey();
  await handler({ issue, ownsRequest });
}
let attendanceCardMount = null;
function unmountAttendanceCard() { if (attendanceCardMount) { attendanceCardMount.unmount(); attendanceCardMount = null; } }
function mountAttendanceCard() {
  const container = document.getElementById("attendance-card");
  attendanceMemoAccount = verifiedGoogleAccount(S.google) || attendanceMemoAccount;
  if (!container || !window.TMAttendance?.mountCard) return;
  // The wizard shows the same card as the dashboard (owner 2026-11-17): step 8 the 연결 → 출결 card.
  // S.edit may be stale while the wizard runs.
  const card = S.mode === "wizard" ? "connect" : S.edit === "timetable" ? "holidays" : "connect";
  attendanceCardMount = window.TMAttendance.mountCard(container, { card, dataCall, readChatStatus: readClassChat, watchChatStatus: watchClassChat,
    openLinked: openAttendanceLink, onClose: () => closeWindow(),
    onRead: answer => { adoptClassYearAnswer(answer); paintAttendanceTile(); loadClassChat(true).catch(reportBackgroundFailure); } });
}
let lastScreenKey = "";
function render() {
  unmountAttendanceCard();
  // No window tree outlives its mode, whichever path changed the mode.
  if (S.mode !== "attendance") unmountAttendanceWindow();
  if (S.problemIssue && problemIssueOwner !== screenKey()) clearProblemIssue();
  const onLoginScreen = (S.mode === "wizard" && S.step === 2) || (S.mode === "edit" && S.edit === "settings");
  if (S.login && !S.login.logging_out && !onLoginScreen) {
    googleLoginEpoch += 1;
    stopLoginPoll();
    S.login = null;
    googleLoginResumeGeneration += 1;
    googleLoginResumeContext = null;
    call("gws_login_cancel").catch(() => {});
  }
  if (S.mode !== "home") { stopCapturePoll(); S.mergeAsk = null; }
  document.body.classList.toggle("win-open", S.mode === "edit" || S.mode === "about" || S.mode === "attendance" || S.mode === "message");
  if (S.mode === "loading") {
    root().innerHTML = `<div class="boot">${bootGoogleRecheckWaiting ? esc(BOOT_GOOGLE_RECHECK_MESSAGE) : "여는 중이에요…"}</div>`;
    return;
  }
  // 같은 화면을 다시 그릴 때는 스크롤을 유지한다 — 세그먼트·선택 조작으로 위로 튀지 않게.
  // 마법사(.shell)는 .body가, 홈·편집 화면은 문서 전체가 스크롤되므로 둘 다 기억한다.
  const prevBody = document.querySelector(".body");
  const prevScroll = prevBody ? prevBody.scrollTop : 0;
  const prevDocScroll = document.scrollingElement ? document.scrollingElement.scrollTop : 0;
  const prevWin = document.querySelector(".win-body");
  const prevWinScroll = prevWin ? prevWin.scrollTop : 0;
  const sameScreen = lastScreenKey === screenKey();
  if (!sameScreen) invalidateIssueResume();
  if (!(S.mode === "wizard" && S.step === 8 && S.connectTab === "attendance")) wizardAttendanceEntered = false;
  if (S.mode === "wizard") renderWizard();
  else if (S.mode === "edit") renderEdit(S.edit);
  else if (S.mode === "about") renderAbout();
  else if (S.mode === "message") renderCaptureWindow();
  else if (S.mode === "attendance") root().innerHTML = homeHtml(true) + toastHtml();  // #app only, never #att-root
  else renderHome();
  lastScreenKey = screenKey();
  markHotkeyGroups();
  if (sameScreen) {
    if (prevScroll) {
      const nextBody = document.querySelector(".body");
      if (nextBody) nextBody.scrollTop = prevScroll;
    }
    if (prevDocScroll && document.scrollingElement) document.scrollingElement.scrollTop = prevDocScroll;
    if (prevWinScroll) {
      const nextWin = document.querySelector(".win-body");
      if (nextWin) nextWin.scrollTop = prevWinScroll;
    }
  }
  mountAttendanceCard();
  if (S.focusTarget) {
    const el = document.querySelector(`[name="${S.focusTarget}"]`);
    S.focusTarget = "";
    if (el && el.focus) el.focus();
  }
}

/* ---------- ACCT-SYNC-01 (W3): the account's saved settings on this screen ----------
   The bridge reads the settings saved for the Google account once at a start and once after a
   sign-in (dashboard/account_settings_sync.py). This block is everything the screen does with it:
   - no wizard flash: a wizard answer whose read is still running waits on the grey start screen
     (appInfoAfterSettingsCheck, used by boot() and reloadAccountProfile());
   - wizard step 3: one line for a read that failed or a restore that did not finish, with a link
     that starts one real read (C3, C6, C11);
   - Home: the one-time notice after a restore or an adoption, and fresh values after an adoption.
   Every wait has an upper bound (DELAY-02) and belongs to one account epoch (PEND-20, LOGIN-15). */
// Final Korean of W9 (docs/superpowers/specs/2026-12-06-account-sync-strings.ko.md), keyed by the
// IDs of the design's section 5.4. New sentences go through that catalogue, not into this file.
const SYNC_TEXT = {
  SYNC_RESTORED_NOTICE: "이 Google 계정에 저장된 설정을 이 컴퓨터에 적용했어요. 홈에서 주황색으로 표시된 항목을 확인해 주세요. 이 항목은 컴퓨터마다 따로 설정해요.",
  SYNC_ADOPTED_NOTICE: "이 컴퓨터의 설정을 이 Google 계정에 저장된 설정으로 바꿨어요. 이 컴퓨터의 API 키, 첨부파일 다운로드 폴더는 그대로 두었어요.",
  SYNC_READING_LINE: "이 Google 계정에 저장된 설정이 있는지 확인 중…",
  SYNC_READ_UNKNOWN: "이 계정에 저장된 설정이 있는지 확인하지 못했어요. 여기에 입력해도 되고, 다시 확인해도 돼요.",
  SYNC_READ_AGAIN: "다시 확인",
  SYNC_RESTORE_FAILED: "저장된 설정을 이 컴퓨터에 적용하지 못했어요. 아래 칸은 저장된 설정으로 채워 두었어요. 확인한 뒤 계속 진행해 주세요.",
};
/* ---------- NOTE-SYNC-01 (W6): a note processed on another computer of the account ----------
   The list and the note window draw such a note like any note (capture_view.board_page / detail).
   What this block adds, all from the bridge's answer:
   - Home list: one grey line while the restore pass is alive (board page `restore`);
   - note window: once a grey line under the title after a newer record was taken (synced.updated_at;
     an adopted note itself gets no line there: owner decision 2026-12-07), the fetch of the files for [다시 분석] (synced.files), and the
     gate of [AI로 처음부터 다시 등록] (synced.gate): "unchecked" asks the bridge for one read of
     the server when the window opens (capture_note_check). Until that read allowed it the button
     is off; a read that failed is never "allowed" (C6, C8, C11).
   Sentences the bridge returns (`text`) are drawn as they come. The ones held here are the final
   Korean of docs/superpowers/specs/2026-12-06-account-sync-strings.ko.md, by ID. */
const NOTE_TEXT = {
  NOTES_RESTORING_LINE: "다른 컴퓨터에서 처리한 쪽지를 Google Drive에서 가져오는 중이에요. 이 목록에 하나씩 추가돼요.",
  NOTE_REGISTER_STATE_UNVERIFIED: "이 쪽지를 처리한 컴퓨터에 기록된 상태예요. 이 컴퓨터에서는 아직 확인하지 않았어요. ↻를 누르면 확인해요.",
  NOTE_CHECKING_LINE: "이 쪽지가 다른 컴퓨터에서 바뀌었는지 확인 중…",
  NOTE_CHECK_FAILED: "이 쪽지가 다른 컴퓨터에서 바뀌었는지 확인하지 못해 아무것도 시작하지 않았어요. 잠시 뒤 다시 눌러 주세요.",
  NOTE_UPDATED_FROM_OTHER: "다른 컴퓨터에서 바꾼 내용을 이 쪽지에 반영했어요.",
  NOTE_FILES_FETCHING: "Google Drive에서 첨부파일 내려받는 중 ({done}/{total})",
};
// A newer record's line is shown in the first window opened after it was taken, once per program run.
const noteUpdatedSeen = new Set();
// {state: here | ok | off | checking, text}: what [AI로 처음부터 다시 등록] follows for the opened note.
function noteGate(d) {
  const gate = d?.synced?.gate;
  const state = typeof gate?.state === "string" && gate.state ? gate.state : "here";
  const check = S.capDetail?.gateCheck;
  if (state === "here") return { state: "here", text: "" };
  if (check?.state === "checking") return { state: "checking", text: NOTE_TEXT.NOTE_CHECKING_LINE };
  if (state === "ok") return { state: "ok", text: "" };
  if (state === "off") return { state: "off", text: String(gate.text || "") || NOTE_TEXT.NOTE_CHECK_FAILED };
  // "unchecked" (or a state this screen does not know): only this window's own read can open it.
  if (!check) return { state: "checking", text: NOTE_TEXT.NOTE_CHECKING_LINE };
  if (check.state === "ok" || check.state === "here") return { state: check.state, text: "" };
  return { state: "off", text: String(check.text || "") || NOTE_TEXT.NOTE_CHECK_FAILED };
}
// One read of the server for the opened note. The detail is read again after it, so the window shows the
// same answer the bridge keeps. A read that threw, or an answer of another shape, is a failed check.
function startNoteGateCheck(detail) {
  if (!detail || detail.gateCheck?.state === "checking") return;
  const failed = { state: "off", code: "NOTE_CHECK_FAILED", text: NOTE_TEXT.NOTE_CHECK_FAILED };
  detail.gateCheck = { state: "checking" };
  const epoch = accountUiEpoch;
  call("capture_note_check", detail.sourceHash).then((answer) => {
    if (S.capDetail !== detail || epoch !== accountUiEpoch) return undefined;
    const known = answer && ["here", "ok", "off"].includes(answer.state);
    detail.gateCheck = known ? { state: answer.state, code: String(answer.code || ""), text: String(answer.text || "") } : failed;
    return loadCaptureDetail();
  }).catch(() => {
    if (S.capDetail !== detail) return;
    detail.gateCheck = failed;
    if (S.mode === "message") render();
  });
}
function noteSyncAfterRead(detail) {
  const synced = detail.data?.synced;
  if (!synced) return;
  if (synced.gate?.state === "unchecked" && !detail.gateCheck) startNoteGateCheck(detail);
  const key = synced.updated_at ? `${detail.sourceHash}|${synced.updated_at}` : "";
  if (key && !noteUpdatedSeen.has(key)) { noteUpdatedSeen.add(key); detail.updatedKey = key; }
}
// Under the title. Grey: nothing for the teacher to do. On the grey window a small white card (NOTICE-GROUND-01).
function noteSyncLinesHtml(d) {
  const synced = d.synced || {};
  const line = (text) => `<div class="banner muted cap-lead" role="status"><span>${esc(text)}</span></div>`;
  const key = synced.updated_at ? `${d.source_hash || ""}|${synced.updated_at}` : "";
  return key && S.capDetail?.updatedKey === key ? line(NOTE_TEXT.NOTE_UPDATED_FROM_OTHER) : "";
}
// 요약정리 card, under its heading: grey while the files come down, orange when the fetch stopped
// (the teacher presses [다시 분석] again). The sentence is the bridge's.
function noteFilesNoteHtml(d) {
  const f = d.synced?.files || {};
  if (f.state === "running") {
    const text = String(f.text || "") || NOTE_TEXT.NOTE_FILES_FETCHING
      .replace("{done}", String(Math.min(Number(f.done || 0) + 1, Number(f.total || 0)))).replace("{total}", String(Number(f.total || 0)));
    return `<p class="cap-head-note" role="status">${esc(text)}</p>`;
  }
  return f.state === "stopped" && f.text ? `<p class="cap-head-note warn" role="status">${esc(f.text)}</p>` : "";
}
function noteFileWhyHtml(d, name) {
  const files = d.synced?.files?.files;
  const row = files && typeof files === "object" && typeof name === "string" && Object.prototype.hasOwnProperty.call(files, name) ? files[name] : null;
  return row && row.text ? `<span class="cap-why">${esc(row.text)}</span>` : "";
}
// 등록내역 card, under its heading: why [AI로 처음부터 다시 등록] is off here, and that the rows are what the
// other computer recorded. ↻ starts one real read of the server (C3); it never turns a row green by itself.
function noteRegisterNotesHtml(d, items) {
  const gate = noteGate(d);
  const checking = gate.state === "checking";
  const recorded = items.some((item) => item && item.elsewhere);
  if (!recorded && !["checking", "off"].includes(gate.state)) return "";
  const label = checking ? "확인 중…" : "다시 확인";
  const again = `<button type="button" class="win-refresh${checking ? " checking" : ""}" data-action="cap-note-check" title="${label}" aria-label="${label}" aria-busy="${checking}"${checking ? " disabled" : ""}>${icon("refresh", "small")}</button>`;
  const why = checking || gate.state === "off" ? `<p class="cap-head-note" role="status">${esc(gate.text)}</p>` : "";
  const noted = recorded ? `<p class="cap-head-note">${esc(NOTE_TEXT.NOTE_REGISTER_STATE_UNVERIFIED)}</p>` : "";
  return `<div class="cap-head-notes cap-note-sync"><div class="tx">${noted}${why}</div>${again}</div>`;
}
bindActions({
  "cap-note-check": () => {
    const detail = S.capDetail;
    if (!detail || detail.phase !== "ready" || S.mode !== "message") return;
    startNoteGateCheck(detail);
    render();
  },
});
const SYNC_POLL_MS = 700;
// The bridge gives the read of an unfinished folder 25 s (UNFINISHED_READ_SECONDS); the start screen
// waits a little longer and then opens the wizard, whose line keeps following the read.
const SYNC_WAIT_MAX_MS = 40000;
const SYNC_WATCH_MAX_MS = 180000;
let syncLastState = null;     // the last account_settings.state seen for this account (null: none yet)
let syncWait = null;          // {epoch, promise}: the start screen is waiting for the read
let syncWatch = null;         // {epoch}: a background follow of a read that is still running
let syncWatchGaveUp = false;  // the follow ended while the bridge still said "checking"
let syncFinishedWizard = false;  // the wizard was opened from a finished Home (학년도 다시 설정하기)
const syncPause = ms => new Promise(resolve => setTimeout(resolve, ms));
function syncWaitNeeded(info) {
  return info?.mode === "wizard" && info.account_settings?.state === "checking";
}
// One shared wait per account epoch. True when the read left "checking" inside the time limit.
function waitForAccountSettings() {
  const epoch = accountUiEpoch;
  if (syncWait?.epoch === epoch) return syncWait.promise;
  const promise = (async () => {
    const started = Date.now();
    while (Date.now() - started < SYNC_WAIT_MAX_MS) {
      await syncPause(SYNC_POLL_MS);
      if (epoch !== accountUiEpoch) return false;
      let view = null;
      try { view = await call("account_settings_status"); } catch (error) { return false; }
      if (view?.state !== "checking") return true;
    }
    return false;
  })().finally(() => { if (syncWait?.promise === promise) syncWait = null; });
  syncWait = { epoch, promise };
  return promise;
}
// A wizard answer whose read is running is not drawn: the grey start screen stays, and the answer
// is asked again when the read has ended (Home after a restore). Any other answer returns as it is.
async function appInfoAfterSettingsCheck(info, current = () => true) {
  if (!syncWaitNeeded(info)) return info;
  if (S.mode !== "loading") { S.mode = "loading"; render(); }
  await waitForAccountSettings();
  if (!current()) return info;
  return await call("get_app_info");
}
// Every answer that carries the status passes here: get_app_info (fromAppInfo, the caller draws)
// and account_settings_status / account_settings_retry.
function noteAccountSettings(view, fromAppInfo = false) {
  if (!view || typeof view !== "object") return;
  const before = syncLastState;
  syncLastState = view.state;
  if (S.info && !fromAppInfo) S.info.account_settings = view;
  if (view.state !== "checking") syncWatchGaveUp = false;
  const notice = view.notice && ["restored", "adopted"].includes(view.notice.kind) ? view.notice.kind : "";
  const newNotice = Boolean(notice && S.syncNotice?.kind !== notice);
  if (newNotice) S.syncNotice = { kind: notice, seenSent: false, hidden: false };
  // An adoption that ended after this screen read its values: Home and an open card read again.
  if (view.state === "adopted" && before !== null && before !== "adopted") {
    rereadAfterSettingsAdopt().catch(reportBackgroundFailure);
    return;
  }
  if (fromAppInfo) return;
  // The restore ended behind an open wizard (after the time limit or after 다시 확인): Home opens
  // through the same door as every other reread of the saved screen.
  if (view.state === "restored" && S.mode === "wizard" && !syncWait) {
    accountProfileNeedsReload = true;
    reloadAccountProfile().catch(reportBackgroundFailure);
    return;
  }
  if (before !== view.state || newNotice) paintAccountSettings();
}
// Follows a read that is still running, off the screen's own work. One per account epoch.
function watchAccountSettings() {
  const epoch = accountUiEpoch;
  if (syncWatch?.epoch === epoch) return;
  const watch = syncWatch = { epoch };
  const mine = () => syncWatch === watch && epoch === accountUiEpoch;
  (async () => {
    const started = Date.now();
    let checking = false;
    while (Date.now() - started < SYNC_WATCH_MAX_MS) {
      let view = null;
      try { view = await call("account_settings_status"); } catch (error) { checking = false; break; }
      if (!mine()) return;
      noteAccountSettings(view);
      checking = view?.state === "checking";
      if (!checking) break;
      await syncPause(SYNC_POLL_MS);
      if (!mine()) return;
    }
    if (checking && mine()) { syncWatchGaveUp = true; paintAccountSettings(); }
  })().catch(reportBackgroundFailure).finally(() => { if (syncWatch === watch) syncWatch = null; });
}
function forgetAccountSettingsScreen() {
  syncLastState = null; syncWatch = null; syncWatchGaveUp = false; syncFinishedWizard = false;
  S.syncNotice = null;
}
// Wizard step 3. Grey while the read runs or when its result is unknown, orange when the saved
// settings could not be applied here. The container is always there so a late answer changes
// only this line, never a field the teacher is typing in (LOCK-02).
function syncWizardLineHtml() {
  if (S.mode !== "wizard" || S.step !== 3) return "";
  const view = S.info?.account_settings;
  const again = `<button type="button" class="text-link" data-action="sync-read-again" data-preserve-issue="true">${esc(SYNC_TEXT.SYNC_READ_AGAIN)}</button>`;
  let line = "";
  if (!view || syncFinishedWizard) line = "";
  else if (view.state === "checking" && !syncWatchGaveUp) {
    line = `<div class="banner muted sync-line" role="status"><span>${esc(SYNC_TEXT.SYNC_READING_LINE)}</span></div>`;
  } else if (view.restore_failed || view.state === "failed") {
    line = `<div class="banner warn sync-line" role="status"><span>${esc(SYNC_TEXT.SYNC_RESTORE_FAILED)}</span>${again}</div>`;
  } else if (view.state === "unknown" || view.state === "checking") {
    line = `<div class="banner muted sync-line" role="status"><span>${esc(SYNC_TEXT.SYNC_READ_UNKNOWN)}</span>${again}</div>`;
  }
  return `<div id="sync-line">${line}</div>`;
}
// Home, once: grey, like the other notices on the grey window (NOTICE-GROUND-01).
function syncNoticeHtml() {
  const notice = S.syncNotice;
  if (!notice || notice.hidden) return "";
  const text = notice.kind === "restored" ? SYNC_TEXT.SYNC_RESTORED_NOTICE : SYNC_TEXT.SYNC_ADOPTED_NOTICE;
  return `<div class="banner muted sync-notice" role="status"><span>${esc(text)}</span>
    <button type="button" class="x" data-action="sync-notice-dismiss" title="닫기" aria-label="닫기">✕</button></div>`;
}
// Called when Home itself is drawn with the notice: the bridge forgets it, so the next start does
// not show it again. It stays on this Home until ✕ or until the program closes.
function markSyncNoticeSeen() {
  const notice = S.syncNotice;
  if (!notice || notice.hidden || notice.seenSent) return;
  notice.seenSent = true;
  call("account_settings_notice_seen").catch(reportBackgroundFailure);
}
function paintAccountSettings() {
  if (S.mode === "wizard") {
    const slot = document.getElementById("sync-line");
    if (slot) replaceIfChanged(slot, syncWizardLineHtml());
  } else if (S.mode === "home") render();
  // Behind an open window nothing is redrawn: Home shows the notice when the window closes.
}
// After an adoption the files of this folder hold the account's values. Home reads its name and
// its checks again; an open card reads its fields again when nothing typed is waiting in it.
const SYNC_REREAD_CARDS = ["identity", "timetable", "connect", "settings"];
async function rereadAfterSettingsAdopt() {
  await Promise.resolve();  // the caller adopts and draws first
  const epoch = accountUiEpoch;
  S.profileCache = null;
  invalidateCardChecks(...CARDS.map(card => card.key));
  if (S.mode === "edit" && SYNC_REREAD_CARDS.includes(S.edit)) await rereadOpenCardAfterAdopt(epoch, S.edit, 0);
  if (epoch !== accountUiEpoch) return;
  if (S.mode === "home") render();
  else refreshChecks().catch(reportBackgroundFailure);
}
async function rereadOpenCardAfterAdopt(epoch, key, tries) {
  const sameCard = () => epoch === accountUiEpoch && S.mode === "edit" && S.edit === key;
  if (!sameCard()) return;
  // What the teacher is typing or saving wins: it is a later save than the adopted one. The card
  // is asked a few more times; a card that stays busy shows the saved values at its next opening.
  if (editDirtyFields.size || editAutoSavePromise || settingsAutoSavePromise || S.rosterEditor?.dirty
      || S.rosterEditor?.busy || S.hk?.recording || S.login) {
    if (tries < 5) setTimeout(() => { rereadOpenCardAfterAdopt(epoch, key, tries + 1).catch(reportBackgroundFailure); }, 2000);
    return;
  }
  const tab = S.connectTab;
  const request = beginIssueRequest(true);
  if (!(await loadForEdit(key, request)) || !sameCard()) return;
  S.connectTab = tab;  // the teacher's tab stays
  render();
}
bindActions({
  // 다시 확인: one press starts one real read (C3). The link leaves the line before the request is
  // sent, so a second press cannot start a second read; a request that fails puts it back (LOCK-08).
  "sync-read-again": async () => {
    const view = S.info?.account_settings;
    if (!view || view.state === "checking" && !syncWatchGaveUp) return;
    const epoch = accountUiEpoch;
    syncWatchGaveUp = false;
    noteAccountSettings({ ...view, state: "checking" });
    let answer = null;
    try { answer = await call("account_settings_retry"); }
    catch (error) {
      if (epoch === accountUiEpoch) { noteAccountSettings(view); if (view.state === "checking") { syncWatchGaveUp = true; paintAccountSettings(); } }
      if (error instanceof StaleAccountResponse) return;
      throw error;
    }
    if (epoch !== accountUiEpoch) return;
    noteAccountSettings(answer);
    watchAccountSettings();
  },
  "sync-notice-dismiss": () => { if (S.syncNotice) S.syncNotice.hidden = true; render(); },
});

/* ---------- 부팅 ---------- */
// 프로그램을 켤 때 한 번만 묻는다. 쓰는 중에는 창을 띄우지 않는다 — 일이 끊긴다.
// 마법사를 도는 중에는 아예 확인하러 나가지도 않는다 — 그 사이 "다음"을 누르기 전
// 입력은 아직 저장 전이라, 확인창에서 "확인"을 누르면 적던 내용이 그대로 사라지고
// 설치 파일이 창을 강제로 닫아 마법사가 설명 없이 꺼진 것처럼 보인다. 마법사를
// 마치고 홈에 온 뒤, 다음에 켤 때 물으면 된다.
async function askUpdateOnStart() {
  if (S.mode === "wizard") return;
  const request = beginIssueRequest(true, "update_offer");
  let offer = null;
  try { offer = await call("update_offer"); } catch (_) { return; }
  if (!ownsIssueRequest(request)) return;
  // '버전 및 제작 정보' 배너·상태도 이 응답 하나로 채운다 — get_update_info를 따로
  // 부르면 부팅할 때마다 같은 배포 정보를 인터넷에서 두 번 받아 오게 된다.
  if (offer && offer.available) S.updateInfo = offer;
  if (offer && offer.status && offer.status !== "failed") S.updateCheck = offer.status;
  render();
  if (!offer || !offer.ask) return;
  const lines = (offer.notes || "").split("\n").filter(Boolean).slice(0, 3);
  const body = `새 버전 ${offer.latest}이 나왔습니다.\n지금 설치할까요?`
    + (lines.length ? "\n\n" + lines.map(l => "· " + l).join("\n") : "");
  if (window.confirm(body)) {
    // 설정의 '지금 업데이트'(update-now)와 같은 마무리여야 한다 — 설치가 시작되면
    // 프로그램이 스스로 닫혀야 파일 잠금 때문에 설치가 되돌려지지 않는다. 되돌려져도
    // /SUPPRESSMSGBOXES라 아무 말 없이 끝나서 선생님은 이유를 알 수 없다.
    const startRequest = beginIssueRequest(false, "start_update");
    S.updating = true; render();
    try {
      const result = await call("start_update", offer.url, offer.latest, offer.sha256);
      if (!result.started) {
        throw new Error(result.reason || "업데이트를 시작하지 못했어요.");
      }
      setTimeout(() => { call("quit_app").catch(() => {}); }, 300);
      if (ownsIssueRequest(startRequest)) showToast("설치 파일을 확인했어요. 설치 창을 열게요.");
    } catch (error) {
      S.updating = false;
      if (ownsIssueRequest(startRequest)) {
        render();
        handleCaughtError(error, startRequest);
      }
    }
    return;
  }
  if (!ownsIssueRequest(request)) return;
  try {
    await call("decline_update", offer.latest);
  } catch (error) {
    // 오늘 그만 묻겠다는 기록을 못 남겨도 쓰던 일은 계속돼야 한다. 다음에 켤 때 다시 묻는다.
  }
}

async function boot() {
  bootIdentityPending = true;
  try {
    // get_app_info hides saved account data until backend identity is verified.
    // Preserve the fast verified startup, but never gate the local shell on I/O.
    const identity = call("google_status").then(adoptGoogleStatus)
      .finally(() => { bootIdentityPending = false; });
    const identitySettled = identity.catch(reportBackgroundFailure);
    const localInfo = await call("get_app_info");
    await Promise.race([identitySettled, new Promise(resolve => setTimeout(resolve, 0))]);
    let startupScreen = null;
    if (bootIdentityPending) {
      adoptAppInfo(localInfo);
      // Step 2 may only mean identity is still unknown; do not render its login
      // prompt (or start its readiness work) before the first observation ends.
      if (localInfo.mode === "wizard" && localInfo.step === 2) {
        S.mode = "loading";
        bootGoogleRecheckWaiting = true;
      } else if (syncWaitNeeded(localInfo)) {
        // ACCT-SYNC-01: the account's saved settings are being read; the wizard is not drawn yet.
        S.mode = "loading";
      }
      render();
      startupScreen = screenKey();
    }
    try { await identity; } catch (error) {
      // call() records an unknown observation without declaring logout.
    }
    let verifiedInfo = await call("get_app_info");
    // LOGIN-32: a boot check that failed (not a confirmed logout) must not open the
    // step-2 login screen as if signed out. Wait in grey and recheck; the boot check plus
    // these rechecks are at most three google_status reads (OBS-04).
    const bootEpoch = accountUiEpoch;
    const stillBootScreen = () => bootEpoch === accountUiEpoch && !S.login
      && (startupScreen === null || screenKey() === startupScreen || S.mode === "loading");
    for (const delay of BOOT_GOOGLE_RECHECK_DELAYS_MS) {
      if (!stillBootScreen() || !incompleteGoogleObservation(S.google)
          || verifiedInfo.mode !== "wizard" || verifiedInfo.step !== 2) break;
      S.mode = "loading";
      bootGoogleRecheckWaiting = true;
      render();
      await new Promise(resolve => setTimeout(resolve, delay));
      if (!stillBootScreen() || S.mode !== "loading") break;
      // A focus check may already have verified the account (shared read, OBS-05).
      if (incompleteGoogleObservation(S.google)) {
        try { adoptGoogleStatus(await call("google_status")); } catch (error) {
          // call() records an unknown observation without declaring logout.
        }
      }
      if (!stillBootScreen()) break;
      verifiedInfo = await call("get_app_info");
    }
    bootGoogleRecheckWaiting = false;
    if (bootEpoch !== accountUiEpoch && S.mode === "loading") verifiedInfo = await call("get_app_info");
    // ACCT-SYNC-01: nothing is drawn yet and the read of the account's saved settings is running.
    // The grey start screen stays until it ends (at most SYNC_WAIT_MAX_MS), then the answer is
    // asked again: Home after a restore, the wizard with its line otherwise.
    if (S.mode === "loading") verifiedInfo = await appInfoAfterSettingsCheck(verifiedInfo);
    if (startupScreen === null || screenKey() === startupScreen || S.mode === "loading") adoptAppInfo(verifiedInfo);
    if (verifiedInfo.signed_out && S.mode === "home" && !isGoogleReady(S.google)) {
      setBanner("warn", verifiedInfo.signed_out_reason === "logout" ? SIGNED_OUT_HOME_TEXT : SIGNIN_AGAIN_HOME_TEXT, "google-login");
    }
    paintSettingsReadiness();
    watchNetworkStatus();
    askUpdateOnStart();
    startLoginWatch();
    scheduleConnectionRefresh();
  } catch (error) {
    bootIdentityPending = false;
    if (S.info) paintSettingsReadiness();
    else root().innerHTML = `<div class="boot">${esc(error.message)}</div>`;
  }
}
const SIGNED_OUT_HOME_TEXT = "로그아웃했어요. [설정]에서 Google로 로그인하면 다시 쓸 수 있어요.";
// No logout happened here: an update from the sheet version or an ended session needs one sign-in.
const SIGNIN_AGAIN_HOME_TEXT = "Google 로그인을 한 번 다시 해 주세요. 업데이트 뒤나 로그인이 오래되면 필요해요. [설정]에서 로그인하면 저장한 자료를 그대로 이어서 써요.";
function adoptAppInfo(info) {
  S.info = info;
  S.mode = info.mode;
  S.edit = null;
  S.step = Math.min(info.step || 1, WIZARD_STEPS.length);
  S.maxStep = Math.min(Math.max(info.max_step || S.step, S.step), WIZARD_STEPS.length);
  S.draft = Object.assign({ profile: {}, grid: null, bridge: {} }, info.draft || {});
  // Another account's or another start's model lists and key checks are read again.
  S.aiInfo = null; S.aiKeyStatus = {}; S.aiKeyTouched = {}; S.aiCliChecked = {}; S.aiCliCheckFailed = {};
  S.aiCliJob = {}; aiCliStopPolls();
  // ACCT-SYNC-01: the status that came with this answer; a read still running is followed.
  if (info.mode === "home") syncFinishedWizard = false;
  noteAccountSettings(info.account_settings, true);
  if (info.account_settings?.state === "checking") watchAccountSettings();
  fillAdoptedIdentityStep().catch(reportBackgroundFailure);
}
if (window.pywebview && window.pywebview.api) boot();
else window.addEventListener("pywebviewready", boot);
