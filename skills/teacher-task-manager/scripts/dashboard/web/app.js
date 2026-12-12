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
  noteRestore: null,         // NOTE-SYNC-01: 다른 컴퓨터에서 처리한 쪽지를 가져오는 중인지 (board page의 restore.state, null=이 세션에서 아직 안 읽음)
  fieldIssues: {},           // target -> {key, target, message, tab}
  connectTab: "ai",          // ai | messenger | attendance (CONNECT-AI-TAB-01: the AI tab comes first)
  classYear: null,           // 서버의 학년도 읽기 하나 — 홈의 연결 점검, 출결 탭, 출결관리 창이 함께 쓴다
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

// WIN-TOOL-01: the request to the bridge, its error and the structural diagnostics are in tm-wire.js, which the
// tool windows load too. Recording a diagnostic never interrupts the screen or creates another rejection.
const logAttendanceUiDiagnostic = window.TMWire.diagnostic;
window.TMWire.watchPageErrors();

/* ---------- bridge ---------- */
const AppIssueError = window.TMWire.AppIssueError;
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
  const expectedToken = accountWireToken ? [...accountWireToken] : null;
  const requestArgs = JSON.parse(JSON.stringify(args));
  const stillCurrent = () => {
    if (epoch !== accountUiEpoch || loginEpoch !== googleLoginEpoch) throw new StaleAccountResponse();
    if (readContext !== null && readContext !== currentReadContext()) throw new StaleAccountResponse();
  };
  const send = async () => {
    for (let attempt = 0; attempt < attempts; attempt++) {
      stillCurrent();
      const response = await window.TMWire.request(name, requestArgs, expectedToken, ATTENDANCE_TIMED_READS.has(name) ? 120000 : 0);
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
        closeToolWindows();   // WIN-TOOL-01: what a tool window shows belongs to the session that ended (C6·C8)
        if (previous[0] !== res.session[0]) {
          accountProfileNeedsReload = true;
          clearAccountScreen();
        } else {
          // RELOGIN-PROFILE-01: the same account signed in again (new generation). Home read the
          // profile while signed out and was answered {} (_signed_out_read); that is not this
          // session's profile, so Home reads it again (name in the greeting, the homeroom tiles).
          // The notes board was answered an empty page the same way, so it is read again too.
          S.profileCache = null;
          S.noteRestore = null;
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
  S.noteRestore = null;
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
  closeToolWindows();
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
    if (["edit", "about"].includes(S.mode)) {
      let closed = false;
      try { closed = await closeWindow(true); } catch (error) { console.error(error); }
      if (epoch !== accountUiEpoch) return false;
      if (closed !== true || ["edit", "about"].includes(S.mode)) return false;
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
// esc() and badge() are in tm-wire.js (the 도우미 window's notes.js draws with them too).
const { esc, badge } = window.TMWire;
function icon(name, cls) {
  return `<svg class="ic ${cls || ""}"><use href="#ic-${name}"/></svg>`;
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
   (reloadAccountProfile), so no typed input is lost under it.
   SIGNIN-STANDALONE-01 (owner 2026-12-07 「그냥 구글 로그인 누르면 그냥 구글 로그인인 거야」): the card's
   button starts the sign-in on Home; the 설정 window does not open. While that sign-in runs the
   card stays and draws the same wait panel as 설정 (loginWaitHtml: address, code entry, [취소]),
   and what the sign-in answered (cancelled, failed, server not reached) is drawn on the card. */
let signinFromSignoutCard = false;   // the running sign-in was started on Home's card (set by startSignin only)
function signinOnHomeCard() {
  return S.mode === "home" && signinFromSignoutCard && Boolean(S.login) && !S.login.logging_out;
}
function signedOutConfirmed(g = S.google) {
  return Boolean(g && !g.logged_in && g.login_state === "logged_out" && !googleAuthCheckFailed(g) && !g.local_settings_error);
}
function signoutCardVisible() {
  if (signinOnHomeCard()) return true;
  return S.mode === "home" && S.info?.signed_out === true && signedOutConfirmed()
    && !S.login && !bootIdentityPending && !googleLoginVerificationPending;
}
// The label is the caller's fixed Korean. BTN-GOOGLE-01: every button that starts a Google sign-in.
function googleSigninButtonHtml(action, label) {
  return `<button type="button" class="btn-google" data-action="${action}" data-busy-text="진행 중…">${label}</button>`;
}
function signoutCardHtml() {
  if (!signoutCardVisible()) return "";
  const dialog = inner => `<div class="mg-overlay signout-card"><section class="mg-dialog" role="dialog" aria-modal="true" aria-labelledby="signout-title">${inner}</section></div>`;
  // The same titles and wait panel as the sign-in screen of 설정 and wizard step 2.
  if (S.login) return dialog(`<h2 id="signout-title">Google 로그인을 확인하고 있어요</h2>
    <p class="mg-say">브라우저에서 Google 로그인을 마치면 이 화면에 자동으로 반영돼요.</p>
    ${bannerHtml(true)}${loginWaitHtml()}`);
  // The server did not answer the start of a sign-in: nothing changed, here or there (grey, one retry).
  const unreachable = S.loginUnreachable ? `<p class="mg-say signout-wait">${SERVER_UNREACHABLE_TEXT}</p>` : "";
  // bannerHtml(true): what the last sign-in answered (cancelled, failed and why, browser not opened).
  return dialog(`<h2 id="signout-title">로그아웃되었어요</h2>
    <p class="mg-say">Google로 로그인하면 다시 쓸 수 있어요.</p>
    ${bannerHtml(true)}${unreachable}
    <div class="mg-btns">${googleSigninButtonHtml("signout-login", S.loginUnreachable ? "다시 시도" : "Google로 로그인")}</div>`);
}
// A status answer that changes whether the card belongs on Home repaints Home (card and tiles).
function paintSignoutCard() {
  if (S.mode === "home" && signoutCardVisible() !== Boolean(document.querySelector("#app .signout-card"))) render();
}
function bannerHtml(onSignoutCard = false) {
  // SIGNIN-STANDALONE-01: while Home's sign-out card is drawn, the card draws what a sign-in
  // answered (banner, problem panel, link fallback), because Home's band is under the card. Home's
  // band keeps only its own two lines about the logout, so nothing is drawn twice.
  const cardDrawn = S.mode === "home" && signoutCardVisible();
  if (onSignoutCard !== cardDrawn) {
    if (onSignoutCard) return "";
    return [SIGNED_OUT_HOME_TEXT, SIGNIN_AGAIN_HOME_TEXT].includes(S.banner?.text)
      ? `<div class="banner ${S.banner.kind}"><span>${esc(S.banner.text)}</span></div>` : "";
  }
  const localSettings = S.google?.local_settings_error
    ? `<div class="banner error"><span><b>이 컴퓨터의 설정을 확인해 주세요.</b> ${esc(S.google.local_settings_error)}</span>${inSettingsWindow() ? "" : settingsRecheckButtonHtml()}</div>`
    : "";
  // 기록 폴더를 여는 단추는 두지 않는다. 폴더만 열릴 뿐 거기서 뭘 하라는 안내가 없고,
  // 그 폴더에 보이는 파일은 Gemini API key가 든 settings.json이다 (2026-07-30 사용자 결정).
  const banner = S.banner && !(onSignoutCard && [SIGNED_OUT_HOME_TEXT, SIGNIN_AGAIN_HOME_TEXT].includes(S.banner.text))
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
  "google-login": "Google 로그인이 필요해요. [기본 설정 → Google 계정 로그인]에서 Google 계정으로 로그인해 주세요.",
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
  const justSignedOut = signedOutConfirmed(status) && !signedOutConfirmed(S.google);
  if ((accountChanged && openToolKinds.has("timetable")) ||
      (liveTimetable(S.google) && (accountChanged || !liveTimetable(status)))) {
    window.TMWire.request("close_tool_window", ["timetable"], null).catch(reportBackgroundFailure);
  }
  S.google = status;
  // SCHOOL-ADMIN-07: an answer waiting for this account (no polling). Only when school-admin.js is on the page,
  // so pages without it (and the connection checks that count the 0 ms recovery timer) get no extra timer.
  if (window.TMSchool) setTimeout(() => window.TMSchool.statusSeen(), 0);
  if (justSignedOut) closeToolWindows();   // WIN-TOOL-01: no 출결관리 window over a signed-out Home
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
    ? "Google Tasks 목록의 [연결]을 눌러 주세요." : "[기본 설정 → Calendar · Tasks]에서 조종례 전달 Tasks 목록을 골라 주세요.";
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
    <p class="sub start-lede">티처 매니저는 <span class="nowrap">Google Workspace(Calendar·Tasks·Drive·Chat)를</span> 바탕으로 만든 앱이에요. 경기도교육청 학교 <span class="nowrap">계정(Google Workspace)으로만</span> 쓸 수 있고, 개인 <span class="nowrap">계정(gmail.com)으로는</span> 로그인할 수 없어요. 이미 학교 계정이 있으면 아래 가입 없이 다음 단계로 넘어가세요. 학교 계정을 새로 만들려면 아래 순서를 따라 주세요.</p>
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
  "gws-login": () => startSignin("gws_login_start"),
  // SIGNIN-STANDALONE-01: Home's card starts the same sign-in as 설정's button, on Home. The 설정
  // window does not open; the card draws the wait panel and [취소], and render() keeps this sign-in
  // while Home stays (signinOnHomeCard).
  "signout-login": () => (S.mode === "home" ? startSignin("gws_login_start", true) : undefined),
  // 권한 다시 승인: the same browser steps from the session; this PC's family continues (SIGN-IN).
  "reauthorize-google": async () => {
    // SETUP-WIN-01: the sign-in shows on the Google 계정 로그인 screen of the 기본 설정 window.
    if (!(S.mode === "edit" && S.edit === "settings" && setupRowNow() === "google") && !(S.mode === "wizard" && S.step === 2)) {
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
async function startSignin(method, onHomeCard = false) {
  if (S.login) return;
  signinFromSignoutCard = onHomeCard === true;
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
    ${S.mode === "edit" ? window.TMSchool?.ownerBanner() || "" : ""}
    ${syncWizardLineHtml()}
    ${classUnavailable ? (serverClass?.phase === "failed" ? `<div class="banner warn setup-err" role="status"><span>${esc(serverClass.detail || "학급 정보를 확인하지 못했어요.")}</span></div>` : `<p class="sub" role="status">학급 정보를 확인 중…</p>`) : ""}
    ${formTable(
      fieldRow("선생님이름", IDENTITY_ROW_NAMES.name, p["선생님이름"], { disabled: classUnavailable }) +
      rawRow("학년도", `<div class="field"><span data-school-year="automatic">${esc(year)}학년도</span><span class="hint">한국 시간 기준으로 자동 적용</span></div>`) +
      // SCHOOL-ADMIN-03: with the school features on, the box picks from the Gyeonggi list (school-admin.js).
      (window.TMSchool?.shown() && S.mode === "edit"
        ? rawRow(IDENTITY_ROW_NAMES.school, window.TMSchool.pickerHtml(p["학교명"], classUnavailable))
        : fieldRow("학교명", IDENTITY_ROW_NAMES.school, p["학교명"], { placeholder: "예: OO고등학교", disabled: classUnavailable })) +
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
  // SETUP-WIN-01: 내 정보 and 하루 일과 are two screens of the 기본 설정 window. A radio that is not on the
  // screen is not read, so the 하루 일과 screen never blanks 학교급 or 담임 여부.
  if (document.querySelector('[name="학교급"]')) S.draft.profile["학교급"] = readRadio("학교급");
  if (document.querySelector('[name="담임여부"]')) S.draft.profile["담임여부"] = readRadio("담임여부");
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
  const year = answer.year ?? answer.currentSchoolYear;
  const readOnly = answer.readOnly === true || !Number.isInteger(year) || year !== answer.currentSchoolYear;
  return { rows: rosterEditableRows(rows), year, readOnly, state: "ready", context, dirty: false, busy: false, detail: "", pendingWrite: null,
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
    if (reply?.status === 200 && reply.body?.complete === true && Number.isInteger(reply.body.currentSchoolYear)
        && (reply.body.year === null || Array.isArray(reply.body.students))) S.rosterEditor = rosterEditorFromRead(reply.body, context);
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
  if (!editor || editor.busy || editor.pendingWrite || editor.readOnly || !Number.isInteger(editor.year) || editor.context !== rosterEditorContext()) return false;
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
  // Corrections keep the existing links and history. Never silently assign them to a replacement pupil.
  const corrected = changes.filter(change => change.studentId && !change.delete).flatMap(change => {
    const [number, name, email] = editor.baseline[change.studentId].split("\u0000");
    if (Number(change.number) === Number(number) && change.name === name && change.email.toLowerCase() === email.toLowerCase()) return [];
    return [`${number} ${name} (${email}) → ${change.number} ${change.name} (${change.email})`];
  });
  if (corrected.length && !window.confirm("같은 학생의 정보를 고치는 건가요? 이 학생의 출결 기록과 보호자 정보는 그대로 남아요. 다른 학생이라면 취소하고 새 줄에 추가해 주세요.\n\n" + corrected.join("\n"))) return false;
  editor.busy = true;
  try {
    render();  // inside try: a failed paint must still clear editor.busy in finally (OBS-10)
    const body = { requestId: newRequestId(), year: editor.year, changes };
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
    if (reply?.unknown || (reply?.status === 200 && reply.body?.year !== editor.year)) {
      // G4: the input stays locked with its request ID; 다시 불러오기 replays it once, then reads.
      editor.pendingWrite = body;
      editor.detail = rosterUnknownText();
      if (visible()) setBanner("warn", editor.detail, "roster-sync");
      return false;
    }
    if (reply?.body?.error === "YEAR_READ_ONLY" || reply?.body?.error === "YEAR_NOT_CURRENT") {
      // Keep the old draft visible until the teacher explicitly reloads, even after a rollover on another PC.
      editor.readOnly = true;
      if (visible()) setBanner("warn", "지난 학년도 명단은 조회만 할 수 있어요. 새 학년도를 시작한 뒤 명단을 다시 불러와 주세요.", "roster-sync");
      return false;
    }
    if (reply?.status === 200 && reply.body?.year === editor.year) {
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
    answered = !reply?.unknown && Boolean(reply?.status) && (reply.status !== 200 || reply.body?.year === editor.year);
    if (!answered) { setBanner("warn", rosterUnknownText(), "roster-sync"); return; }
    editor.pendingWrite = null;
    if (reply.body?.error === "YEAR_READ_ONLY" || reply.body?.error === "YEAR_NOT_CURRENT") {
      editor.readOnly = true;
      setBanner("warn", "지난 학년도 명단은 조회만 할 수 있어요. 새 학년도를 시작한 뒤 명단을 다시 불러와 주세요.", "roster-sync");
      return;
    }
    if (reply.status !== 200) S.banner = { kind: "warn", text: dataFailureText(reply), topic: "roster-sync" };
    else { dropClassYearRead(); S.classYear = null; }
  } finally {
    editor.busy = false;
    if (S.rosterEditor === editor && (!answered || editor.readOnly)) render();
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
  return Boolean(editor?.context === rosterEditorContext() && editor.state === "ready" && !editor.readOnly && !editor.dirty && !editor.busy
    && !editor.pendingWrite && editor.rows.some(row => row[4]) && !rosterInputProblem());
}
async function validateRoster() {
  if (!isHomeroomTeacher()) return "";
  await loadRosterEditor();
  const editor = S.rosterEditor;
  if (editor?.state === "unavailable" || editor?.pendingWrite) return editor.detail || rosterUnknownText();
  if (editor?.readOnly) return "지난 학년도 명단은 조회만 할 수 있어요. 새 학년도를 시작한 뒤 명단을 다시 불러와 주세요.";
  const problem = rosterInputProblem();
  if (problem) return problem;
  return rosterSavedForNext() ? "" : "명단 저장을 먼저 눌러 주세요. 저장한 뒤 다음으로 진행할 수 있어요.";
}
function stepRoster() {
  if (!isHomeroomTeacher()) return `<h1>담임학급 학생·학부모 명단</h1><p class="sub">담임을 맡지 않아 이 단계는 사용하지 않아요.</p>`;
  if (S.rosterEditor?.context !== rosterEditorContext()) loadRosterEditor();
  const editor = S.rosterEditor || { state: "loading", rows: [] };
  if (editor.state === "loading") return `<h1>담임학급 학생·학부모 명단</h1><p class="sub fill-center">명단을 불러오고 있어요…</p>`;
  const disabled = editor.busy || editor.pendingWrite || editor.readOnly ? " disabled" : "";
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
  const reloadShown = unavailable || editor.readOnly || Boolean(editor.pendingWrite) || Boolean(editor.saveFailed);
  const status = editor.readOnly ? "지난 학년도 명단은 조회만 할 수 있어요. 새 학년도를 시작한 뒤 명단을 다시 불러와 주세요." : editor.busy ? "명단 저장 결과를 확인하고 있어요." : editor.dirty ? "수정한 명단을 저장해 주세요." : editor.detail || "";
  return `<h1>담임학급 학생·학부모 명단</h1>
    <p class="sub">이메일은 구글 계정(gmail.com) 또는 경기도교육청 클라우드 계정을 사용해야 합니다. 엑셀·구글시트에서 복사·붙여넣기 가능합니다.</p>
    <div class="roster-scroll"><table class="grid-table roster-table"><thead><tr><th scope="col">번호</th><th scope="col">이름</th><th scope="col">이메일 · 필수</th><th scope="col">학적</th><th scope="col">학부모</th><th scope="col">학부모 Google 이메일</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="roster-actions"><button class="btn-tonal" data-action="roster-add"${disabled || unavailable || editor.rows.length >= 199 ? " disabled" : ""}>행 추가</button>
      ${reloadShown ? `<button class="btn-quiet" data-action="roster-reload"${editor.busy ? " disabled" : ""}>다시 불러오기</button>` : ""}
      <button class="${S.mode === "wizard" ? "btn-tonal" : "btn"}" data-action="roster-save"${disabled || unavailable || !editor.dirty ? " disabled" : ""}>${editor.busy ? "저장 중…" : "명단 저장"}</button>
    </div>
    ${unavailable && status ? `<div class="fill-center"><div class="banner warn setup-err" role="status"><span>${esc(status)}</span></div></div>` : `<p class="sub" role="status">${esc(status)}</p>`}`;
}
function timetableEditBody() {
  const active = S.timetableTab || "timetable";
  // SETUP-WIN-01: the left menu chooses the screen; no tab row.
  if (inSetupWindow()) return active === "roster" ? stepRoster() : active === "holidays" ? `<div id="attendance-card"></div>` : stepTimetable();
  return `<div class="connect-tabs timetable-tabs" role="tablist" aria-label="시간표와 명단"><button role="tab" aria-selected="${active === "timetable"}" class="connect-tab ${active === "timetable" ? "active" : ""}" data-action="timetable-tab" data-tab="timetable"><span class="tab-title">시간표</span></button><button role="tab" aria-selected="${active === "roster"}" class="connect-tab ${active === "roster" ? "active" : ""}" data-action="timetable-tab" data-tab="roster" ${isHomeroomTeacher() ? "" : "disabled"}><span class="tab-title">담임학급 학생·학부모 명단</span></button><button role="tab" aria-selected="${active === "holidays"}" class="connect-tab ${active === "holidays" ? "active" : ""}" data-action="timetable-tab" data-tab="holidays" ${isHomeroomTeacher() ? "" : "disabled"}><span class="tab-title">휴일·학사일정</span></button></div>${active === "roster" ? stepRoster() : active === "holidays" ? `<div id="attendance-card"></div>` : stepTimetable()}`;
}
document.addEventListener("input", event => {
  const key = event.target.dataset?.rosterCell;
  if (!key || !S.rosterEditor || S.rosterEditor.busy || S.rosterEditor.pendingWrite || S.rosterEditor.readOnly) return;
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
  if (!key || !S.rosterEditor || S.rosterEditor.busy || S.rosterEditor.pendingWrite || S.rosterEditor.readOnly) return;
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
  // A block sorted in Sheets must move each saved ID, version, status and guardian together. Never pull a row
  // from outside the pasted block. New or corrected identities in remaining positions are reviewed on save.
  if (column === 0 && pasted.every(row => row.length === 3)) {
    const editor = S.rosterEditor;
    const block = editor.rows.slice(start, start + pasted.length);
    const owners = new Map(block.filter(row => row[4]).map(row =>
      [editor.baseline[row[4]].split("\u0000")[2].toLowerCase(), row]));
    const remaining = new Set(block);
    const ordered = pasted.map(cells => {
      const match = owners.get(cells[2].trim().toLowerCase());
      return match && remaining.delete(match) ? match : null;
    });
    const rest = remaining.values();
    editor.rows.splice(start, block.length, ...ordered.map(row => row || rest.next().value));
  }
  pasted.forEach((row, offset) => {
    const target = S.rosterEditor.rows[start + offset];
    row.forEach((value, c) => { target[visual[from + c]] = visual[from + c] === 7 && value.trim() === "학부모" ? "보호자" : value.trim(); });
  });
  S.rosterEditor.dirty = true; render();
  document.querySelector(`[data-roster-cell="${key}"]`)?.focus();
});
bindActions({
  "roster-add": () => {
    if (!S.rosterEditor || S.rosterEditor.busy || S.rosterEditor.pendingWrite || S.rosterEditor.readOnly || S.rosterEditor.rows.length >= 199) return;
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
    note: "메신저 분석이 이 키를 써요. 출결관리 창의 AI 출결 입력은 Teacher Manager 서버가 처리해서 키가 필요 없어요." },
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
    .then(read => { paintCliAutoRow(); if (read) paintAiSection(true); })
    .catch(reportBackgroundFailure)
    .finally(() => { aiInfoRequest = null; paintCliAutoRow(); });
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
  // 개인 구독 중인 AI 연결 (owner 2026-12-11): three buttons Claude · GPT · Gemini and no 없음 button. "gemini" (the free
  // path, Teacher Manager's own AI) stays the stored default and is shown as no button pressed; pressing the pressed
  // button again goes back to it. agy_cli is Google's Antigravity, the owner's 제미나이 subscription path.
  { id: "claude_cli", label: "Claude" },
  { id: "codex_cli", label: "GPT" },
  { id: "agy_cli", label: "Gemini" },
];
const AI_FREE_LINE = "지금은 Teacher Manager가 제공하는 AI를 쓰고 있어요.";
const AI_FREE_SUMMARY = "Teacher Manager가 제공하는 AI";
// AI-ROWS-01 (owner 2026-11-27): the choice is a row of a table, named like the Calendar rows.
// AI-ACCOUNT-GONE-01 (owner 2026-12-01): the 사용하는 구글 계정 row and the row numbers are gone.
// X3 (owner 2026-12-02): the row names of the AI table, read by the 연결 window and by setup step 9's summary.
// Owner 2026-12-03: 유료 AI 구독 여부 → 구독 결제한 AI 선택, 추론 강도 → AI 추론 강도 (AI-CHOICE-01).
// Owner 2026-12-11: 구독 결제한 AI 선택 → 구독 중인 AI, and the screen is 개인 구독 중인 AI 연결 with a small line under it.
const AI_PICK_ROW_NAMES = { choice: "구독 중인 AI", model: "AI 모델", effort: "AI 추론 강도" };
const AI_SECTION_TITLE = "개인 구독 중인 AI 연결";
const AI_SECTION_LEDE = "더 높은 성능과 더 좋은 결과를 얻으려면 개인이 유료 구독 중인 계정을 연결하세요.";
// The heading (hidden in the 기본 설정 window, whose title says it) and the grey line, which shows everywhere.
function aiSectionHeadHtml() {
  return `<div class="section-h section-head"><span>${AI_SECTION_TITLE}</span></div><p class="ai-lede">${esc(AI_SECTION_LEDE)}</p>`;
}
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
  const freeLine = provider === "gemini" ? aiLineHtml(AI_FREE_LINE) : "";
  return {
    row: rawRow(AI_PICK_ROW_NAMES.choice, aiPickSegHtml("ai-choice", provider, AI_PICK_CARDS, AI_PICK_ROW_NAMES.choice, " ai-pick-seg3")),
    notes: freeLine + keyRoute + agyNote,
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
// SETUP-WIN-01 (owner 2026-12-08): one line — the key box, [키 확인] and [더보기]. 발급 페이지, 발급방법, 한도,
// 요금 and the free-or-paid guide are in [더보기]. The chip shows only a check result (the orange line under an
// empty box says the key is missing).
function aiKeyRowHtml(d, provider, more = "") {
  const c = aiCompany(provider);
  const hasKey = Boolean(String(d?.[`${c.id}_api_key`] || "").trim());
  const items = [
    `<button type="button" class="att-mi" role="menuitem" data-action="link-open" data-url="${esc(c.keyUrl)}">발급 페이지 열기</button>`,
    c.id === "gemini" ? `<button type="button" class="att-mi" role="menuitem" data-action="link-open" data-url="${esc(API_KEY_GUIDE_URL)}">발급방법</button>` : "",
    aiLimitButtonHtml(c).replace('class="btn-tonal"', 'type="button" class="att-mi" role="menuitem"'),
    `<button type="button" class="att-mi" role="menuitem" data-action="link-open" data-url="${esc(c.priceUrl)}">요금 페이지 열기</button>`,
    c.id === "gemini" ? `<button type="button" class="att-mi" role="menuitem" data-action="ai-key-guide">무료 키와 결제한 키의 차이</button>` : "",
  ].join("");
  return rawRow(c.keyLabel, `<div class="ai-key-line">${fieldInner(`${c.id}_api_key`, d?.[`${c.id}_api_key`] || "", { type: "password", placeholder: "붙여넣기" })}
      <div class="ai-key-btns">${hasKey ? aiKeyBadgeHtml(d, c.id, true) : ""}<button class="btn-tonal" data-action="check-key" data-provider="${c.id}"${S.aiChecking?.[c.id] ? " disabled" : ""}>${S.aiChecking?.[c.id] ? "확인 중…" : "키 확인"}</button>${more}${moreMenuHtml(items)}</div></div>`);
}
// [더보기] (MORE-MENU-01 look) for screens drawn by this file: the dots, and a menu that the next press anywhere closes.
function moreMenuHtml(items) {
  return `<span class="att-mwrap tm-more"><button type="button" class="att-more" data-action="more-toggle" aria-haspopup="menu" aria-expanded="false" title="더보기" aria-label="더보기"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg></button><span class="att-mmenu" role="menu" hidden>${items}</span></span>`;
}
bindActions({
  "more-toggle": (el) => {
    const menu = el.nextElementSibling;
    const open = Boolean(menu?.hidden);
    document.querySelectorAll(".tm-more .att-mmenu").forEach(m => { m.hidden = true; m.previousElementSibling?.setAttribute("aria-expanded", "false"); });
    if (menu && open) { menu.hidden = false; el.setAttribute("aria-expanded", "true"); }
  },
  // The guide that was under the key (AI-ONE-CARD-01) opens and closes under the AI table.
  "ai-key-guide": () => { S.aiGuideOpen = !S.aiGuideOpen; paintAiSection(true); },
});
document.addEventListener("click", (event) => {
  if (event.target?.closest?.('[data-action="more-toggle"]')) return;
  document.querySelectorAll(".tm-more .att-mmenu").forEach(m => { if (!m.hidden) { m.hidden = true; m.previousElementSibling?.setAttribute("aria-expanded", "false"); } });
});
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
    // SETUP-WIN-01: the install box left the 기본 설정 window (nothing to press there), so no [설정 열기].
    : aiLineHtml(`${info.name || company.short}가 아직 설치되지 않았어요. Teacher Manager가 자동으로 설치해요.`, "", true);
  // VERSION-NOTE-GONE-01 (owner 2026-12-01): the "version this app has not checked" line is not shown. It blocked
  // nothing; the log line of each call still carries the unverified-version word.
  // Owner 2026-12-11: the auto-update box moved to 동작 설정 as CLI 자동 업데이트 (cliAutoUpdateRowHtml).
  // SUMMARY-MODEL-02 (owner 2026-12-01): no 내용정리에 쓸 AI block. The outline summary uses the model chosen above.
  const choice = aiChoiceParts(d, provider);
  return `<div id="ai-section">${aiSectionHeadHtml()}
    ${aiTableHtml(choice, modelRow + effortRow + statusRow,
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
  // SETUP-WIN-01 (owner 2026-12-08): no general line under the row either.
  const effortHint = known && !known.length ? "이 모델은 AI 추론 강도를 고를 수 없어요." : "";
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
  // SETUP-WIN-01: not twice — when the box shows its orange line, that line says it.
  const served = noteAiServedBoth(d);   // NOTE-AI-KEYS-01
  const noKey = hasKey || served || fieldError(`${provider}_api_key`) ? "" : aiLineHtml(`${company.name} 키를 위의 칸에 넣고 [키 확인]을 눌러 주세요.`, "", true);
  if (provider === "gemini") {
    // Owner 2026-12-11 (개인 구독 중인 AI 연결): the free path draws only the choice row and one grey line. The effort
    // and the personal Gemini key row are not drawn (AI-KEY-LOCK-01 keeps the code below and the stored key; a value
    // not drawn is not read from the screen, so it stays saved as it was).
    return `<div id="ai-section">${aiSectionHeadHtml()}${aiTableHtml(aiChoiceParts(d, provider), "")}</div>`;
  }
  if (provider === "gemini") {
    // AI-KEY-04: Flash-Lite only. The effort row stays. FREE-LINE-01 (owner 2026-11-27): no free-limit sentence.
    // AI-ONE-CARD-01 (P6e, owner 2026-12-01): one card — choice, 추론 강도, the key row, and at its bottom the key
    // hint and the yellow guide; [내 한도 보기] [요금 페이지 열기] under the card at the right (owner: 표 바깥).
    const choice = aiChoiceParts(d, provider);
    return `<div id="ai-section">${aiSectionHeadHtml()}
    ${aiTableHtml(choice, effortRow + aiKeyRowHtml(d, provider), noKey
      + (served ? aiLineHtml("요약정리와 Google Calendar·Tasks 등록은 관리자가 저장한 키로 보내요.") : "")
      + (S.aiGuideOpen ? aiGeminiGuideHtml() : ""))}</div>`;
  }
  // An API-key route saved before AI-ROWS-01 (not offered any more): the same one card.
  const choice = aiChoiceParts(d, provider);
  return `<div id="ai-section">${aiSectionHeadHtml()}
    ${aiTableHtml(choice, modelRow + effortRow + aiKeyRowHtml(d, provider),
      noKey + (fetched ? aiLineHtml(`모델 목록 받은 때: ${fetched.slice(0, 16).replace("T", " ")}`) : "")
      + aiLineHtml(aiCostText(provider, saved)) + aiLineHtml(aiLimitText(company, saved)))}</div>`;
}
function syncGeminiDraft() {
  const values = readFields(AI_FIELD_NAMES);
  for (const name of AI_FIELD_NAMES) if (values[name] !== undefined) S.draft.bridge[name] = values[name];
}
// Owner 2026-12-11: pressing the pressed 구독 중인 AI button again goes back to Teacher Manager's own AI ("gemini").
// A pressed radio fires no change event, so the click is caught here (the draft still holds the old choice), the
// radio stays as it was (preventDefault) and the section is drawn again with no button pressed.
document.addEventListener("click", (event) => {
  const radio = event.target;
  if (radio?.name !== "ai-choice" || radio.type !== "radio" || !S.draft?.bridge) return;
  if (radio.value !== aiProvider(S.draft.bridge)) return;
  event.preventDefault();
  syncGeminiDraft();
  S.draft.bridge.ai_provider = "gemini";
  if (typeof markEditDirtyField === "function") markEditDirtyField("ai_provider");
  paintAiSection(false);
  updateIssueDom();
  if (typeof scheduleEditAutoSave === "function") scheduleEditAutoSave();
});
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
// SETUP-WIN-01 (owner 2026-12-08): four large accordion cards. The head holds the group box (the whole group on or
// off; some on shows the dash) and opens or closes the card; the card holds the boxes one by one. All four start
// closed and stay as the teacher left them while the app runs (memory only). The boxes and what they save are the
// same as before (HOTKEY-OUT-01).
const hotkeyAccOpen = new Set();
function hotkeyOutHtml() {
  const box = (key, label) => {
    const reason = hotkeyOutWhy(key), applies = !reason;
    return `<label class="hk-acc-row${applies ? "" : " off"}"><input type="checkbox" data-hotkey-out="${key}"${applies && hotkeyOut(key) ? " checked" : ""}${applies ? "" : " disabled"}><span>${esc(label)}</span>${
      applies ? "" : `<span class="hk-why">${esc(reason)}</span>`}</label>`;
  };
  const groupBox = (name, label) => {
    // A box that does not apply (not a homeroom teacher) is left out of the parent's state.
    const keys = HOTKEY_OUT_GROUPS[name].filter(hotkeyOutApplies);
    const on = keys.filter(hotkeyOut).length;
    return `<input type="checkbox" data-hotkey-group="${name}" aria-label="${esc(label)}"${keys.length && on === keys.length ? " checked" : ""}${on > 0 && on < keys.length ? ' data-hotkey-mixed="1"' : ""}${keys.length ? "" : " disabled"}>`;
  };
  const L = HOTKEY_OUT_LABELS;
  const card = (id, head, mark, title, sub, body) => {
    const open = hotkeyAccOpen.has(id);
    return `<div class="hk-acc${open ? " open" : ""}" data-acc="${id}">
      <div class="hk-acc-head"><label class="hk-acc-check">${head}</label>
        <button type="button" class="hk-acc-btn" data-action="hk-acc" data-acc="${id}" aria-expanded="${open}">
          <span class="hk-acc-mark">${mark}</span>
          <span class="hk-acc-tx"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span>
          ${icon("chevron-down", "hk-acc-chev")}
        </button></div>
      <div class="hk-acc-body">${body}</div></div>`;
  };
  const logo = (file) => `<img class="hk-acc-logo" src="assets/${file}" alt="">`;
  const groupCard = (id, file, keys) => card(id, groupBox(id, L[id]), logo(file), L[id], keys.map(key => L[key]).join(" · "),
    keys.map(key => box(key, L[key])).join(""));
  const outline = hotkeyOutWhy("auto_outline");
  return `<div id="hotkey-out"><div class="section-h">${HOTKEY_OUT_TITLE}</div>
    <div class="hk-accs">
      ${groupCard("cal", "google-calendar.svg", ["out_work_calendar", "out_school_calendar", "out_drive_files"])}
      ${groupCard("task", "google-tasks.svg", ["out_work_tasks", "out_homeroom_tasks"])}
      ${groupCard("chat", "google-chat.svg", ["out_chat_students", "out_chat_parents"])}
      ${card("outline", `<input type="checkbox" data-hotkey-out="auto_outline" aria-label="${esc(L.auto_outline)}"${!outline && hotkeyOut("auto_outline") ? " checked" : ""}${outline ? " disabled" : ""}>`,
        icon("file", "hk-acc-ic"), L.auto_outline, "",
        `<p class="hk-note">경기도교육청 Brity messenger에서 수신한 쪽지 내용을 한 눈에 알아보기 쉽게 첨부파일 내용을 포함해서 요약·정리해요.</p>`)}
    </div></div>`;
}
bindActions({
  // The card opens or closes in place: no repaint, the boxes keep their focus.
  "hk-acc": (el) => {
    const card = el.closest(".hk-acc");
    if (!card) return;
    const open = !card.classList.contains("open");
    if (open) hotkeyAccOpen.add(el.dataset.acc); else hotkeyAccOpen.delete(el.dataset.acc);
    card.classList.toggle("open", open);
    el.setAttribute("aria-expanded", String(open));
  },
});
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
  const rows = filtered
    .map((o) => `<option value="${esc(o.id)}" ${o.id === value ? "selected" : ""}>${esc(o.name)}</option>`)
    .join("");
  const empty = phase === "pending" ? "불러오는 중…" : phase === "failed" ? "목록 확인 필요" : "골라 주세요";
  const error = fieldError(idField);
  return rawRow(title, `<div class="field${error ? " has-error" : ""}">
    <select name="${esc(idField)}" data-link-select${phase !== "ready" ? " disabled" : ""}${error ? ' aria-invalid="true"' : ""}>
      <option value="">${empty}</option>${rows}
    </select>${fieldNoteHtml(idField)}</div>`);
  // CONN-SAVED-TEXT-01 (owner 2026-12-08): no grey line about a kept choice under the picker. The saved
  // value is still kept in the profile (syncConnectFields); the row's own check says what to do.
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
  return `${S.mode === "wizard" ? "화면" : "기본 설정 창"} 위쪽 [연결 상태 새로고침] 버튼(↻)을`;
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
  { tab: "ai", title: "개인 구독 중인 AI 연결", detail: "AI · 모델 · 로그인" },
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
  // SETUP-WIN-01: two screens of the 기본 설정 window — 메신저 내 단축키 입력 후 생성, and Calendar · Tasks.
  if (inSetupWindow()) return setupRowNow() === "hotkeyout"
    ? `<div class="connect-section">${hotkeyOutHtml()}</div>`
    : `${listProgress}${unread}${listsErrorNoticeHtml()}${linkGroupSectionHtml("cal")}${linkGroupSectionHtml("task")}`;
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
   One /v1/data/read (MAIN §7.1) is shared by Home (the 연결 count, WORK-CONNECT-01), this tab and the attendance window's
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
// Only the row that shows it changes: a background answer must not replace a form or
// a button under a click in progress (LOCK-01, LOCK-02).
function paintClassYear() {
  if (S.banner?.topic === "attendance-gate" && attendanceWizardGateOpen()) { S.banner = null; render(); return; }
  paintConnectionRefreshButton();
  const slot = inSetupWindow() ? document.querySelector("#class-task-slot") : null;
  if (slot) { if (slot.innerHTML !== setupClassTaskRowHtml()) slot.innerHTML = setupClassTaskRowHtml(); }
  const row = slot ? null : document.querySelector("#class-task-row");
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
  // The read failure below the card already says why (owner 2026-12-12 「둘 중에 하나가 되게 해」): no second line here.
  else if (unread) status = "확인하지 못했어요";
  else if (!year || year.phase === "pending") status = "확인 중…";
  else if (year.pendingWrite) { tone = "warn"; status = "확인 필요"; note = attendanceUnknownText(); }
  else if (year.phase === "failed") { status = "확인하지 못했어요"; note = year.detail === SERVER_UNREACHABLE_TEXT ? "" : (year.detail || ""); }
  else if (year.taskState === "pending") status = "확인 중…";
  else if (linked && (!chosen || linked === chosen) && year.taskState === "ready") { tone = "ok"; status = "연결됨"; }
  else if (linked && (!chosen || linked === chosen) && year.taskState !== "unavailable") { status = "확인하지 못했어요"; note = googleTargetCheckFailedMessage(); }
  else {
    tone = "warn"; status = "연결 필요";
    if (chosen) button = `<button class="btn-tonal" data-action="class-task-link">연결</button>`;
    else note = "[기본 설정 → Calendar · Tasks]에서 조종례 전달 Tasks 목록을 골라 주세요.";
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
// SETUP-WIN-01: the row only while it is not linked, is waiting on a write, or could not be read; never while
// it is linked or is being checked.
function setupClassTaskRowHtml() {
  const html = classTaskRowHtml();
  return /svc-status (warn|muted)">(연결 필요|확인 필요|확인하지 못했어요)</.test(html) || html.includes('data-action="reauthorize-google"') ? html : "";
}
// SETUP-WIN-01 (owner 2026-12-08): choosing list 2 (조종례 담임 안내) on the Calendar · Tasks screen also links it
// for the 출결 [Tasks에 추가]: one press of the old [연결], once per saved change, the same write (C7: one request
// ID, a lost answer locks the row until ↻).
async function linkClassTaskListAfterSave() {
  if (!attendanceUiEnabled() || !isHomeroomTeacher() || !isGoogleReady(S.google)) return;
  let year = currentClassYear();
  if (!year) { await loadClassYear(true); year = currentClassYear(); }
  const chosen = String(S.draft.profile[classTaskField] || "").trim();
  const doc = year?.phase === "ready" ? year.answer?.yearDoc : null;
  if (!doc || !chosen || doc.taskListId === chosen || year.pendingWrite || S.classTaskSaving) return;
  await sendClassTaskList({ requestId: newRequestId(), version: doc.version, taskListId: chosen });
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
  // SETUP-WIN-01: the window title names this screen. The Tasks row is linked by choosing list 2 on the
  // Calendar · Tasks screen (linkClassTaskListAfterSave), so it shows only when it needs the teacher.
  if (inSetupWindow()) return `<div id="class-task-slot">${setupClassTaskRowHtml()}</div><div id="attendance-card"></div>`;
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
    // WIN-TOOL-01 (stage 3): the greeting is sent from 출결관리 (its log keeps greetings); the window opens on that dialog.
    openToolWindow("attendance", { chatSetup: true });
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
  // SETUP-WIN-01: the left menu chooses the screen; no title, lead line or tab row.
  if (inSetupWindow()) return body;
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
    if (inSettingsWindow() && setupRowNow() === "aikeys") loadAiKeys().catch(reportBackgroundFailure);   // NOTE-AI-KEYS-01: ↻
    if (inSettingsWindow() && ["school", "feedback", "owner"].includes(setupRowNow())) window.TMSchool?.refreshNow();   // SCHOOL-ADMIN: ↻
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
// SETUP-WIN-01 (owner 2026-12-08): the 컴퓨터 준비 rows (프로그램 실행 · 문서 읽기 · 화면 표시) are gone: they are
// part of the installed program and the teacher has nothing to do with them.
function computerSectionHtml(includeGoogle) {
  return `${aiProgramsBoxHtml()}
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
  const background = (S.mode === "edit" && S.edit !== "settings") || S.mode === "about" || S.mode === "attendance"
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
    region.innerHTML = settingsRegionHtml();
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
  const loginButton = label => googleSigninButtonHtml("gws-login", label);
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
  const kept = S.devices?.context === context ? S.devices : null;
  S.devices = { context, phase: "pending", rows: kept ? kept.rows : [], phones: kept ? kept.phones : [], phoneUrl: kept ? kept.phoneUrl : "" };
  paintDevices();
  let reply = null, me = null;
  try {
    // PHONE-STAGES-01: /v1/me names the teacher phone app's address when the server serves it (「휴대폰에서 열기」).
    [reply, me] = await Promise.all([dataCall("/v1/me/devices"), dataCall("/v1/me").catch(error => {
      if (!(error instanceof StaleAccountResponse)) console.error(error);
      return null;
    })]);
  } catch (error) {
    if (error instanceof StaleAccountResponse) return;
    console.error(error);
  }
  if (version !== devicesReadVersion || context !== googleListContext()) return;
  const rows = reply?.status === 200 && Array.isArray(reply.body?.devices) ? reply.body.devices : null;
  // DEVICE-DUP-01 (owner 2026-12-09 「같은게 두번뜨네. 컴퓨터. 이거 수정해줘」): this PC can use only the sign-in its own
  // settings folder holds (`current`); another live sign-in with this PC's device ID (`thisPc`, not `current`) is a
  // leftover nothing on this PC can use any more. It is ended once per sign-in (the same route as the row's
  // [이 컴퓨터 로그아웃]) and the list is read again; a failed or unknown end is not repeated, the row then stays.
  const stale = rows ? rows.filter(row => row.thisPc && !row.current && row.familyId && !devicesEnded.has(row.familyId)) : [];
  if (stale.length && rows.some(row => row.current)) {
    stale.forEach(row => devicesEnded.add(row.familyId));
    for (const row of stale) {
      try { await dataCall(`/v1/me/devices/${encodeURIComponent(row.familyId)}/revoke`, {}); } catch (error) {
        if (error instanceof StaleAccountResponse) return;
        console.error(error);
      }
    }
    if (version !== devicesReadVersion || context !== googleListContext()) return;
    return loadDevices();
  }
  const phones = rows && Array.isArray(reply.body?.phones) ? reply.body.phones.filter(row => row && row.familyId) : [];
  const phoneUrl = me?.status === 200 && typeof me.body?.phoneUrl === "string" && /^https?:\/\/[^\s"'<>]+$/.test(me.body.phoneUrl) ? me.body.phoneUrl : "";
  S.devices = rows ? { context, phase: "ready", rows, phones, phoneUrl } : { context, phase: "failed", rows: [], phones: [], phoneUrl };
  paintDevices();
}
const devicesEnded = new Set();
function paintDevices() {
  const region = inSetupWindow() && setupRowNow() === "devices" ? document.querySelector("#settings-readiness") : null;
  if (region) { region.innerHTML = settingsRegionHtml(); return; }
  const section = document.querySelector("#devices-section");
  if (section) replaceIfChanged(section, devicesSectionHtml());
}
function deviceLastUsedText(value) {
  const at = new Date(value);
  if (!value || Number.isNaN(at.getTime())) return "";
  return `마지막 사용 ${at.getMonth() + 1}월 ${at.getDate()}일 ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}
function devicesSectionHtml(heading = true) {
  if (!inSettingsWindow() || !isGoogleReady(S.google)) return "";
  const read = S.devices?.context === googleListContext() ? S.devices : null;
  // SETUP-WIN-01: on its own screen the window title names it.
  const section = inner => `<div id="devices-section">${heading ? '<div class="section-h">로그인한 컴퓨터</div>' : ""}<div class="panel">${inner}</div></div>`;
  if (read?.phase === "failed") return section(`<div class="row"><span class="st">확인하지 못했어요</span></div>`);
  if (!read?.rows.length) return section(`<div class="row"><span class="st">확인 중…</span></div>`);
  const rows = read.rows.map(row => {
    const note = [row.thisPc ? "이 컴퓨터" : "", deviceLastUsedText(row.lastUsedAt), row.appVersion ? `v${row.appVersion}` : ""].filter(Boolean).join(" · ");
    const action = row.current ? "gws-logout" : "device-logout";
    return `<div class="row"><span class="nameblock"><b>${esc(row.deviceLabel || "이름 없는 컴퓨터")}</b><small>${esc(note)}</small></span>
      <span class="row-actions"><button class="btn-quiet" data-action="${action}" data-family="${esc(row.familyId)}" data-busy-text="진행 중…"${S.devicesBusy ? " disabled" : ""}>이 컴퓨터 로그아웃</button></span></div>`;
  }).join("");
  // DEVICES-LOGOUT-GONE-01 (owner 2026-12-07): no [다른 모든 컴퓨터에서 로그아웃]; each row keeps its own button.
  return section(rows + phonesHtml(read));
}
// PHONE-STAGES-01 (owner 2026-12-09, design §6): the teacher phone app's sign-ins, each with its own [로그아웃] (the same
// route as a computer's), and the app's address with its QR code to open it on a phone. Nothing here signs a phone in.
function phonesHtml(read) {
  const phones = (read.phones || []).map(row => `<div class="row"><span class="nameblock"><b>${esc(row.deviceLabel || "휴대폰")}</b><small>${esc(deviceLastUsedText(row.lastUsedAt))}</small></span>
      <span class="row-actions"><button class="btn-quiet" data-action="device-logout" data-family="${esc(row.familyId)}" data-busy-text="진행 중…"${S.devicesBusy ? " disabled" : ""}>로그아웃</button></span></div>`).join("");
  const open = read.phoneUrl ? `<div class="row phone-open"><span class="nameblock"><b>휴대폰에서 열기</b><small class="phone-url">${esc(read.phoneUrl)}</small></span>
      <span class="row-actions"><button class="btn-quiet" data-action="link-copy" data-url="${esc(read.phoneUrl)}">주소 복사</button></span>${phoneQrHtml(read.phoneUrl)}</div>` : "";
  return phones || open ? `<div class="row devices-sub"><b>휴대폰</b></div>${phones}${open}` : "";
}
// The QR is drawn as QrCode in attendance.js draws a report link: the same shared encoder (TMAttCore.qrEncode).
function phoneQrHtml(text) {
  let mod = null;
  try { mod = window.TMAttCore.qrEncode(text); } catch (error) { console.error(error); }
  if (!mod) return "";
  const n = mod.length, q = 4, size = n + q * 2;
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (mod[y][x]) d += "M" + (x + q) + " " + (y + q) + "h1v1h-1z";
  return `<svg class="phone-qr" viewBox="0 0 ${size} ${size}" width="160" height="160" role="img" aria-label="휴대폰 앱 주소 QR 코드" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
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
});
/* ---------- NOTE-AI-KEYS-01: 쪽지 AI 키 (admin only) ----------
   The two Gemini keys the server keeps for every teacher's 쪽지 work: 요약정리·알림장 and 등록. Read when the screen opens
   and on the window's ↻ (one safe read). [저장] sends the key once: the server checks it with Google and stores it; the
   key is never shown again, and a box whose key is saved shows AI_KEY_SAVED_MASK. 삭제 is in the card's [⋮] after a confirm. Nothing is retried. */
// AI-KEY-NAMES-01 (owner 2026-12-10 「요약정리 알림장 말고 원래 좌측 메뉴명으로 써. 캘린더 태스크도」): each card is named
// by the 도우미 window's left menu rows it serves (attendance.js NOTE_MENU), joined by a spaced 「 · 」.
const AI_KEY_JOBS = [
  { purpose: "summary", name: "첨부파일 포함 내용 요약정리 · 학생·학부모 알림장 발송" },
  { purpose: "register", name: "등록내역 Calendar · Tasks" },
];
const AI_STUDIO_KEYS_URL = "https://aistudio.google.com/api-keys";
// The answer of /v1/me (bridge _note_ai_fields): this account may keep the keys. Not known = not shown.
function aiAdminShown() { return S.google?.aiAdmin === true && isGoogleReady(S.google); }
// The server holds both 쪽지 keys and the chosen AI is Gemini: no key of this PC is asked for.
function noteAiServedBoth(d) {
  const note = S.google?.noteAi;
  return aiProvider(d) === "gemini" && isGoogleReady(S.google) && note?.summary === true && note?.register === true;
}
const aiKeyTyped = {};          // the box's text until it is sent (memory only)
// A saved key fills its box with this (owner 2026-12-10 「저장이 됐으면 빈칸이 되지 않고 …****로 꽉 차 있게」). It is
// not the key: the key never comes back to the PC. A box still holding it has no new key ([저장] asks for one), and
// pressing into it selects it all, so a paste replaces it.
const AI_KEY_SAVED_MASK = "*".repeat(39);
const aiKeyBusy = {};           // purpose -> "save" | "remove"
const aiKeyNote = {};           // purpose -> { kind: "n" | "y", text }
// [키 확인] (owner 2026-12-11): this window's own check answer per job, for the key saved at that time. Green only from
// such an answer (C6); it is dropped when the key is saved again or removed.
const aiKeyCheck = {};          // purpose -> { result: "ok" | "rejected" | "unchecked" | "missing", at, savedAt }
const hhmm = (at) => `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
function aiKeyDateText(iso) {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? "" : `${at.getMonth() + 1}월 ${at.getDate()}일 ${hhmm(at)}`;
}
let aiKeysReadVersion = 0, aiKeysAskedFor = "";
async function loadAiKeys() {
  if (!aiAdminShown()) return;
  const context = googleListContext(), version = ++aiKeysReadVersion;
  const kept = S.aiKeys?.context === context ? S.aiKeys.view : null;
  S.aiKeys = { context, phase: "pending", view: kept };
  paintAiKeys();
  let reply = null;
  try { reply = await call("ai_keys_read"); } catch (error) {
    if (error instanceof StaleAccountResponse) return;
    console.error(error);
  }
  if (version !== aiKeysReadVersion || context !== googleListContext()) return;
  if (reply?.status === 401) checkGoogleOnReturn().catch(reportBackgroundFailure);
  const view = reply?.status === 200 && reply.body?.summary && reply.body?.register ? reply.body : null;
  S.aiKeys = { context, phase: view ? "ready" : "failed", view: view || kept, code: String(reply?.body?.error || "") };
  paintAiKeys();
}
function paintAiKeys() {
  // The menu row's count follows this screen's last read at once (no new read, as school-admin.js menuCount).
  const menuRow = document.querySelector('.setup-menu [data-row="aikeys"]');
  if (menuRow) {
    const st = aiKeysRowState();
    menuRow.querySelector(".att-cnt")?.remove();
    if (st?.count) menuRow.insertAdjacentHTML("beforeend", `<span class="att-cnt" title="${esc(st.tip)}">${Number(st.count)}</span>`);
  }
  const region = inSetupWindow() && setupRowNow() === "aikeys" ? document.querySelector("#settings-readiness") : null;
  if (!region) return;
  const focused = document.activeElement?.name, at = document.activeElement?.selectionStart;
  region.innerHTML = settingsRegionHtml();
  const box = focused ? region.querySelector(`input[name="${focused}"]`) : null;
  if (box) { box.focus({ preventScroll: true }); if (Number.isInteger(at)) box.setSelectionRange(at, at); }
}
function aiKeySavedText(job) {
  const at = new Date(job.savedAt);
  const when = Number.isNaN(at.getTime()) ? "" : ` · ${at.getMonth() + 1}월 ${at.getDate()}일 ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")} 저장`;
  const sends = Number.isInteger(job.todaySends) ? ` · 오늘 ${job.todaySends}번 보냄` : "";
  return `끝 네 자리 ${job.last4 || "····"}${when}${sends}`;
}
function aiKeyCardHtml(entry, read) {
  const job = read?.view?.[entry.purpose];
  const busy = aiKeyBusy[entry.purpose];
  const check = aiKeyCheck[entry.purpose];
  const mine = check && job?.set && check.savedAt === job.savedAt ? check : null;
  const refusedAt = job?.refused ? aiKeyDateText(job.refused.at) : "";
  const state = read?.phase === "pending" && !job ? badge("n", "확인 중…")
    : !job ? badge("n", "확인하지 못했어요")
    : !job.set ? badge("y", "키 없음")
    : busy === "check" ? badge("n", "확인 중…")
    : mine?.result === "ok" ? badge("g", `Google이 받음 · ${hhmm(mine.at)} 확인`)
    : mine?.result === "rejected" || job.refused ? badge("y", refusedAt && mine?.result !== "rejected" ? `Google이 받지 않음 · ${refusedAt}` : "Google이 받지 않음")
    : badge("g", "저장됨");
  const detail = job?.set ? aiKeySavedText(job) : job ? "저장된 키가 없어요" : "";
  const removable = Boolean(job?.set) && !busy;
  const why = busy ? "저장하거나 삭제하는 중이에요." : "저장된 키가 없어요.";
  const items = `<button type="button" class="att-mi" role="menuitem" data-action="aikey-remove" data-purpose="${entry.purpose}"${removable ? "" : ` aria-disabled="true" title="${esc(why)}" data-why="${esc(why)}"`}>키 삭제</button>`;
  const note = aiKeyNote[entry.purpose];
  return `<div class="panel aikey-card">
      <div class="row"><span class="nameblock"><b>${esc(entry.name)}</b>${detail ? `<small>${esc(detail)}</small>` : ""}</span>
        <span class="row-actions">${state}${moreMenuHtml(items)}</span></div>
      <div class="row aikey-how"><span>Google AI Studio에서 [Create API key]를 눌러 새 프로젝트를 만든 뒤, 키를 복사해 아래 칸에 붙여 넣어 주세요.</span>
        <button type="button" class="text-link" data-action="link-open" data-url="${AI_STUDIO_KEYS_URL}">AI Studio 열기</button></div>
      <div class="row"><div class="ai-key-line">${fieldInner(`aikey-${entry.purpose}`, aiKeyTyped[entry.purpose] || (job?.set ? AI_KEY_SAVED_MASK : ""), { type: "password", placeholder: "붙여넣기" })}
        <div class="ai-key-btns"><button type="button" class="btn-tonal" data-action="aikey-check" data-purpose="${entry.purpose}"${job?.set && !busy ? "" : " disabled"}>${busy === "check" ? "확인 중…" : "키 확인"}</button><button type="button" class="btn" data-action="aikey-save" data-purpose="${entry.purpose}"${busy ? " disabled" : ""}>${busy === "save" ? "저장하는 중…" : "저장"}</button></div></div></div>
      ${note ? `<div class="banner ${note.kind === "y" ? "warn" : "muted"}"><span>${esc(note.text)}</span></div>` : ""}
      ${job?.set && (mine?.result === "rejected" || (job.refused && mine?.result !== "ok")) ? `<div class="banner warn"><span>${esc(AI_KEY_REFUSED_FIX)}</span></div>` : ""}
    </div>`;
}
// 쪽지 AI 키 (관리자) in the 기본 설정 menu and the home chip (owner 2026-12-11): orange with a count when Google refused
// a stored key. From the last read of the key screen, else from /v1/me (noteAiRefused, the admin only); no new read and
// no polling. Nothing refused or nothing known: no state (never 정상 without a check, C6).
function aiKeysRowState() {
  if (!aiAdminShown()) return null;
  const read = S.aiKeys?.context === googleListContext() && S.aiKeys.view ? S.aiKeys.view : null;
  const refused = AI_KEY_JOBS.filter(entry => {
    const job = read?.[entry.purpose];
    const check = aiKeyCheck[entry.purpose];
    if (job) return job.set && (check?.savedAt === job.savedAt ? check.result === "rejected" : Boolean(job.refused));
    return S.google?.noteAiRefused?.[entry.purpose] === true;
  }).length;
  return refused ? { kind: "y", label: "확인 필요", count: refused, tip: `Google이 받지 않은 키 ${refused}개` } : null;
}
function aiKeysHtml() {
  if (!aiAdminShown()) return "";
  const read = S.aiKeys?.context === googleListContext() ? S.aiKeys : null;
  // The first drawing for this account starts the one read; a failed read is not repeated by itself (↻ reads again).
  if (!read && aiKeysAskedFor !== googleListContext()) {
    aiKeysAskedFor = googleListContext();
    setTimeout(() => loadAiKeys().catch(reportBackgroundFailure), 0);
  }
  const off = read?.view?.off === true
    ? `<div class="banner muted"><span>지금은 서버가 이 키를 쓰지 않아요. 선생님들은 각자 컴퓨터의 키로 보내요.</span></div>` : "";
  const failed = read?.phase === "failed"
    ? `<div class="banner muted"><span>${esc(read.code === "NOTE_AI_KEY_UNREADABLE" ? "서버가 키 상태를 읽지 못했어요." : `${SERVER_UNREACHABLE_TEXT}.`)} 창 위쪽 ↻를 눌러 다시 읽어 주세요.</span></div>` : "";
  return `<div class="aikeys">
      <p class="sub">선생님들의 쪽지 요약정리와 등록은 이 두 키로 Gemini에 보내요. 두 키는 서로 다른 AI Studio 프로젝트에서 받아 주세요.</p>
      ${off}${failed}${AI_KEY_JOBS.map(entry => aiKeyCardHtml(entry, read)).join("")}
    </div>`;
}
const AI_KEY_REFUSALS = {
  AI_ADMIN_ONLY: "관리자만 쪽지 AI 키를 바꿀 수 있어요.",
  AI_KEY_INVALID: "키 모양이 아니어서 저장하지 않았어요. AI Studio에서 키를 다시 복사해 주세요.",
  AI_KEY_REJECTED: "Google이 이 키를 받지 않아 저장하지 않았어요.",
  AI_KEY_MODEL_UNAVAILABLE: "이 키로는 Gemini 3.5 Flash-Lite를 쓸 수 없어 저장하지 않았어요.",
  AI_KEY_UNCHECKED: "Google에서 키 확인을 끝내지 못해 저장하지 않았어요. 키가 틀렸다는 뜻은 아니에요. 잠시 뒤 다시 [저장]을 눌러 주세요.",
  AI_KEY_NOT_STORED: "서버가 키를 저장하지 못했어요. 잠시 뒤 다시 [저장]을 눌러 주세요.",
};
// One answer to a save or a remove. The view comes back with it; a lost answer is not sent again but read (C7).
async function aiKeyAfter(purpose, reply, removing) {
  const code = String(reply?.body?.error || "");
  if (reply?.status === 200 && reply.body?.summary && reply.body?.register) {
    S.aiKeys = { context: googleListContext(), phase: "ready", view: reply.body };
    delete aiKeyNote[purpose];
    delete aiKeyCheck[purpose];
    if (!removing) delete aiKeyTyped[purpose];
    paintAiKeys();
    showToast(removing ? "키를 삭제했어요" : "키를 저장했어요");
    return;
  }
  if (reply?.status === 401) checkGoogleOnReturn().catch(reportBackgroundFailure);
  const lost = !reply || reply.unknown || !reply.status || ["AI_KEY_SAVE_UNCONFIRMED", "AI_KEY_REMOVE_UNCONFIRMED"].includes(code);
  aiKeyNote[purpose] = lost
    ? { kind: "n", text: `${removing ? "삭제됐는지" : "저장됐는지"} 확인하지 못했어요. 지금 상태를 다시 읽었어요.` }
    : { kind: "y", text: AI_KEY_REFUSALS[code] || dataFailureText(reply) };
  paintAiKeys();
  if (lost) await loadAiKeys();
}
const AI_KEY_REFUSED_FIX = "새 키를 붙여 넣고 [저장]을 눌러 주세요.";
const AI_KEY_UNCHECKED_TEXT = "Google에서 확인하지 못했어요. 잠시 뒤 다시 눌러 주세요.";
// The press did not reach the server: this PC's own part refused it (the console has the reason).
const AI_KEY_CHECK_FAILED_TEXT = "키를 확인하지 못했어요. 잠시 뒤 다시 눌러 주세요.";
// A [키 확인] reply that is not a check result: Google was not asked, so the line says why (C11).
function aiKeyCheckFailure(reply) {
  const code = String(reply?.body?.error || "");
  if (code === "AI_KEY_CHECK_TOO_SOON") return { kind: "n", text: "잠시 뒤 다시 눌러 주세요." };
  if (code === "NOTE_AI_KEY_UNREADABLE") return { kind: "y", text: "저장된 키를 서버에서 열지 못했어요." };
  if (code === "AI_ADMIN_ONLY") return { kind: "y", text: "관리자만 쪽지 AI 키를 확인할 수 있어요." };
  if (reply?.status === 401) return { kind: "y", text: SESSION_ENDED_TEXT };
  if (!reply?.status || reply.unknown || reply.status >= 500) return { kind: "n", text: SERVER_UNREACHABLE_TEXT };
  return { kind: "n", text: reply?.body?.message ? String(reply.body.message) : "키를 확인하지 못했어요. 잠시 뒤 다시 눌러 주세요." };
}
// [키 확인] (owner 2026-12-11): one server call; the server opens the stored key and asks Google (no generation).
async function aiKeyCheckPress(purpose) {
  if (aiKeyBusy[purpose]) return;
  aiKeyBusy[purpose] = "check";
  delete aiKeyNote[purpose];
  paintAiKeys();
  let reply = null, thrown = null;
  try { reply = await call("ai_keys_check", purpose); } catch (error) {
    if (error instanceof StaleAccountResponse) { delete aiKeyBusy[purpose]; paintAiKeys(); return; }
    console.error(error);
    thrown = error;
  } finally { delete aiKeyBusy[purpose]; }
  if (thrown) {
    aiKeyNote[purpose] = { kind: "y", text: AI_KEY_CHECK_FAILED_TEXT };
    paintAiKeys();
    return;
  }
  const body = reply?.status === 200 ? reply.body : null;
  if (body?.summary && body?.register) S.aiKeys = { context: googleListContext(), phase: "ready", view: body };
  if (reply?.status === 401) checkGoogleOnReturn().catch(reportBackgroundFailure);
  const result = ["ok", "rejected", "unchecked", "missing"].includes(body?.result) ? body.result : "";
  const job = S.aiKeys?.view?.[purpose];
  if (result === "ok" || result === "rejected") aiKeyCheck[purpose] = { result, at: new Date(), savedAt: job?.savedAt };
  else delete aiKeyCheck[purpose];
  // "Google에서 확인하지 못했어요" only when the server asked Google and got no usable answer (C11). Any other reply
  // means Google was not asked: its own true reason.
  if (result === "unchecked") aiKeyNote[purpose] = { kind: "n", text: AI_KEY_UNCHECKED_TEXT };
  else if (!result) aiKeyNote[purpose] = aiKeyCheckFailure(reply);
  paintAiKeys();
  if (typeof updateIssueDom === "function") updateIssueDom();
}
bindActions({
  "cli-auto-reread": () => {
    if (S.cliAutoReading) return;
    S.cliAutoReading = true;
    paintCliAutoRow();
    Promise.resolve().then(() => call("ai_state"))
      .then(info => { if (typeof info?.cli_auto_update === "boolean") S.aiInfo = { ...(S.aiInfo || {}), cli_auto_update: info.cli_auto_update }; },
        error => { if (!(error instanceof StaleAccountResponse)) console.error(error); })
      .finally(() => { S.cliAutoReading = false; paintCliAutoRow(); })
      .catch(reportBackgroundFailure);
  },
  "aikey-check": (el) => {
    const purpose = AI_KEY_JOBS.some(job => job.purpose === el.dataset.purpose) ? el.dataset.purpose : "";
    if (purpose) aiKeyCheckPress(purpose).catch(reportBackgroundFailure);
  },
  "aikey-save": async (el) => {
    const purpose = AI_KEY_JOBS.some(job => job.purpose === el.dataset.purpose) ? el.dataset.purpose : "";
    const box = document.querySelector(`.aikeys input[name="aikey-${purpose}"]`);
    const key = String(box?.value || "").trim();
    if (!purpose || aiKeyBusy[purpose]) return;
    if (!key || key === AI_KEY_SAVED_MASK) { showToast("먼저 키를 칸에 붙여 넣어 주세요."); return; }
    aiKeyTyped[purpose] = key;
    aiKeyBusy[purpose] = "save";
    aiKeyNote[purpose] = { kind: "n", text: "Google에 키를 확인하고 저장하는 중이에요…" };
    paintAiKeys();
    let reply = null;
    try { reply = await call("ai_keys_save", purpose, key); } catch (error) {
      if (!(error instanceof StaleAccountResponse)) console.error(error);
    } finally { delete aiKeyBusy[purpose]; }
    await aiKeyAfter(purpose, reply, false);
  },
  "aikey-remove": (el) => {
    const purpose = AI_KEY_JOBS.find(job => job.purpose === el.dataset.purpose);
    if (!purpose || aiKeyBusy[purpose.purpose]) return;
    if (el.dataset.why) { showToast(el.dataset.why); return; }
    aiKeyRemoveAsk(purpose);
  },
});
document.addEventListener("input", (event) => {
  const name = String(event.target?.name || "");
  if (!event.target?.closest?.(".aikeys") || !name.startsWith("aikey-")) return;
  // A key has no "*": typing into the mask or deleting a part of it leaves only what was typed (or an empty box).
  if (event.target.value.includes("*")) event.target.value = event.target.value.replace(/\*/g, "");
  aiKeyTyped[name.slice(6)] = event.target.value;
});
// A box showing the saved key's mask: the first press selects it all, so a pasted key replaces it, not joins it.
document.addEventListener("focusin", (event) => {
  const box = event.target;
  if (box?.closest?.(".aikeys") && String(box.name || "").startsWith("aikey-") && box.value === AI_KEY_SAVED_MASK) {
    requestAnimationFrame(() => { if (box.value === AI_KEY_SAVED_MASK) box.select(); });
  }
});
// The confirm sits on document.body (as aiCliSwitchAsk), so a repaint under it cannot remove it.
function aiKeyRemoveAsk(entry) {
  document.querySelector(".aikey-remove-overlay")?.remove();
  const holder = document.createElement("div");
  holder.innerHTML = `<div class="mg-overlay aikey-remove-overlay"><section class="mg-dialog" role="dialog" aria-modal="true" aria-label="키 삭제">
    <p class="mg-say">${esc(entry.name)} 키를 삭제할까요? 삭제하면 선생님들은 이 일을 각자 컴퓨터의 키로 해요.</p>
    <div class="mg-btns"><button type="button" class="btn-quiet" data-remove-answer="no">취소</button><button type="button" class="btn" data-remove-answer="yes">삭제</button></div></section></div>`;
  const overlay = holder.firstElementChild;
  overlay.addEventListener("click", async (event) => {
    const answer = event.target?.closest?.("[data-remove-answer]")?.dataset?.removeAnswer;
    if (!answer) return;
    event.stopPropagation();
    overlay.remove();
    if (answer !== "yes" || aiKeyBusy[entry.purpose]) return;
    aiKeyBusy[entry.purpose] = "remove";
    aiKeyNote[entry.purpose] = { kind: "n", text: "키를 삭제하는 중이에요…" };
    paintAiKeys();
    let reply = null;
    try { reply = await call("ai_keys_remove", entry.purpose); } catch (error) {
      if (!(error instanceof StaleAccountResponse)) console.error(error);
    } finally { delete aiKeyBusy[entry.purpose]; }
    delete aiKeyCheck[entry.purpose];
    await aiKeyAfter(entry.purpose, reply, true);
  });
  document.body.appendChild(overlay);
  requestAnimationFrame(() => overlay.querySelector("[data-remove-answer='no']")?.focus());
}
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
function googleAccountSectionHtml(includeRefresh, heading = true) {
  // SETUP-WIN-01: on its own screen (Google 계정 로그인) the window title names it.
  return `${heading ? `<div class="section-h section-head google-account-section-head"><span>Google 계정 준비</span>
    <div class="google-account-actions">${includeRefresh ? settingsRecheckButtonHtml() : ""}</div></div>` : ""}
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
function settingsSectionHtml(d, includeGoogle = true, readiness = null) {
  // 이 화면에서 확인: 제품에 포함된 Python · 문서 읽기 · Microsoft Edge WebView2
  ensureComputerStatus();
  if (d.autostart === undefined) d.autostart = true;
  if (d.error_reports_enabled === undefined) d.error_reports_enabled = true;
  ensureHotkeyState(d);
  return `<div id="settings-readiness">${readiness ?? computerSectionHtml(includeGoogle)}</div>
    <div class="section-h">${SETTINGS_ROW_NAMES.section}</div>
    ${formTable(
      hotkeyRow(d) +
      rawRow(SETTINGS_ROW_NAMES.autostart,
        `<div class="field"><label class="check" style="margin:0"><input type="checkbox" name="autostart" ${d.autostart ? "checked" : ""}> 켜기</label></div>`) +
      rawRow("오류 자동 보고",
        `<div class="field"><label class="check" style="margin:0"><input type="checkbox" name="error_reports_enabled" ${d.error_reports_enabled ? "checked" : ""}> 켜기</label><span class="hint">문제 화면이 뜨면 어느 작업에서 무엇이 잘못됐는지를 개발자에게 자동으로 보내요.</span></div>`) +
      attachmentFolderRow(d) +
      cliAutoUpdateRowHtml()
    )}`;
}
// Owner 2026-12-11: CLI 자동 업데이트 is a row of 동작 설정 (it left 개인 구독 중인 AI 연결). It shows the saved value
// from get_messenger_settings (기본 설정 window) or ai_state (setup step 7, read by ensureAiInfo); until that value
// is known the box is off and unticked, never shown ticked without evidence (C6). The box and its sentence are one
// line; the sentence wraps as a block, word by word (keep-all), never mid-phrase.
const CLI_AUTO_ROW_NAME = "CLI 자동 업데이트";
const CLI_AUTO_TEXT = "설치된 AI CLI에 새 버전이 나오면 자동으로 업데이트";
const CLI_AUTO_UNREAD_TEXT = "이 설정을 읽지 못해 지금은 바꿀 수 없어요.";
function cliAutoUpdateRowHtml() {
  if (S.mode === "wizard") ensureAiInfo();
  const known = typeof S.aiInfo?.cli_auto_update === "boolean";
  const on = S.aiCliAutoSaving ? Boolean(S.aiCliAutoWanted) : known && S.aiInfo.cli_auto_update;
  const off = !known || S.aiCliAutoSaving;
  const unread = !known && !S.aiCliAutoSaving && S.aiInfo && !aiInfoRequest && !S.cliAutoReading;
  const note = unread ? `<span class="hint">${esc(CLI_AUTO_UNREAD_TEXT)} <button type="button" class="text-link" data-action="cli-auto-reread">다시 읽기</button></span>` : "";
  return `<tr id="cli-auto-row"><th scope="row">${esc(CLI_AUTO_ROW_NAME)}</th><td><div class="field"><label class="check cli-auto"><input type="checkbox" data-ai-cli-auto${on ? " checked" : ""}${off ? " disabled" : ""}><span>${esc(CLI_AUTO_TEXT)}</span></label>${note}</div></td></tr>`;
}
function paintCliAutoRow() {
  const row = document.querySelector("#cli-auto-row");
  if (!row) return;
  const template = document.createElement("template");
  template.innerHTML = `<table><tbody>${cliAutoUpdateRowHtml()}</tbody></table>`;
  const next = template.content.querySelector("#cli-auto-row");
  if (!next || row.isEqualNode(next)) return;
  // Keyboard users keep their place: the box had focus (Space toggles it) and gets it back once it is enabled again.
  const hadFocus = document.activeElement?.matches?.("[data-ai-cli-auto]") || S.cliAutoFocus === true;
  row.replaceWith(next);
  const box = next.querySelector("[data-ai-cli-auto]");
  if (!hadFocus || !box) { S.cliAutoFocus = false; return; }
  if (box.disabled) { S.cliAutoFocus = true; return; }
  S.cliAutoFocus = false;
  box.focus({ preventScroll: true });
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
    if (S.mode === "edit" && S.edit === "settings") { await openSetupRow("google"); return; }
    await openCard("settings", "google");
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
  S.aiCliAutoWanted = wanted;   // shown (disabled) while it saves; the saved value comes back from the bridge
  paintCliAutoRow();
  const request = beginIssueRequest(false);
  Promise.resolve().then(() => call("ai_cli_set_auto_update", wanted))
    .then((r) => { if (S.aiInfo && typeof r?.enabled === "boolean") S.aiInfo = { ...S.aiInfo, cli_auto_update: r.enabled }; })
    .catch((error) => handleCaughtError(error, request))
    .finally(() => {
      S.aiCliAutoSaving = false;
      try { paintCliAutoRow(); } catch (paintError) { console.error(paintError); }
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
  // Owner 2026-12-11: the free path has no button; its row says what is in use, and nothing else is listed.
  if (provider === "gemini") return summaryRow(AI_PICK_ROW_NAMES.choice, AI_FREE_SUMMARY);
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
  return rows + summaryRow(company.keyLabel || "API 키", keyed ? "입력함" : "입력 안 함 — 나중에 [기본 설정 → 개인 구독 중인 AI 연결]에서 넣어요");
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
      + summaryRow(SETTINGS_ROW_NAMES.autostart, d.autostart === false ? "끔" : "켬")
      + summaryRow(CLI_AUTO_ROW_NAME, typeof S.aiInfo?.cli_auto_update === "boolean" ? (S.aiInfo.cli_auto_update ? "켬" : "끔") : "확인 전"))}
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
          // CONN-SAVED-TEXT-01 (owner 2026-12-08): a read list without the saved one asks to pick again
          // (the picker shows 골라 주세요); a list not read says only that (C11): the banner above the
          // pickers says which button reads it again, once.
          : read.phase === "failed" ? "목록을 불러오지 못했어요."
          : FIELD_MESSAGES[field], "messenger"),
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
  // AI-CLI-01: a program on this PC has no key to ask for. NOTE-AI-KEYS-01: nor does a Gemini PC while the server holds
  // both 쪽지 keys (no colour: nothing here confirms that they work, C6).
  // Owner 2026-12-11 (개인 구독 중인 AI 연결): the free path ("gemini") draws no key box any more, so it asks for none.
  if (aiProvider(S.draft.bridge) !== "gemini" && !aiIsCli(aiProvider(S.draft.bridge)) && !(S.draft.bridge[aiKeyField] || "").trim() && !noteAiServedBoth(S.draft.bridge)) {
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
        ok:!work.count, detail:work.count ? text : "없음", fix:work.count ? `${text} — [기본 설정 → 출결 업무에 필요한 Google 항목]에서 확인해 주세요.` : ""});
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

/* ---------- 쪽지 기록이 바뀐 것을 도우미 창에 알림 ----------
   HOME-CARDS-01 (owner 2026-12-08, UI stage 4): Home has no notes list any more; the list and every note screen are in
   the 「경기도교육청 Brity messenger 도우미」 window (notes.js). Home keeps only its progress poll below: it sees
   captures.jsonl change and tells that window (NOTES-WIN-01: no second poll). The board page is read here for one
   value only, whether the pass that brings the notes of another PC is running (NOTE-SYNC-01): while it runs, the
   window is told every CAP_RESTORE_REREAD_MS, so its grey line ends when the pass ends. */
let noteRestoreReading = false;
let noteRestoreReadAt = 0;   // when the board page was last read for this
async function readNoteRestore() {
  if (noteRestoreReading) return;
  noteRestoreReading = true;
  const epoch = accountUiEpoch;
  try {
    const page = await callWithLocalRecovery(() => call("capture_board_page", 1, 1));
    // RELOGIN-PROFILE-01: an answer for an earlier session is not kept.
    if (epoch === accountUiEpoch) S.noteRestore = page?.restore?.state === "running";
  } catch (error) {
    /* call() already logged it; a failed read changes nothing and the next change reads again */
  } finally {
    noteRestoreReading = false;
    noteRestoreReadAt = Date.now();
  }
}
// The 도우미 window's list follows Home's poll (no second poll): a changed captures.jsonl or a finished note is told on
// the channel and the window reads its list and its note again.
function notifyNotesWindow(finished) {
  if (openToolKinds.size) toolChannel.post({ type: "home-notes-changed", token: accountWireToken, finished: Boolean(finished) });
}

/* ---------- 처리 진행 폴링: 평소 2초, active면 0.4초 ---------- */
let capTimer = null;
let capBoardStamp = "";   // captures.jsonl's last change seen by the Home poll (BOARD-STAMP-01)
const CAP_RESTORE_REREAD_MS = 10000;   // NOTE-SYNC-01: read again this often, only while the restore pass runs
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
    if (stamp && capBoardStamp && stamp !== capBoardStamp && !active) {
      readNoteRestore();
      notifyNotesWindow(false);
    }
    if (stamp) capBoardStamp = stamp;
    // NOTE-SYNC-01: rows are added one at a time while the pass runs; the read that finds it ended stops this.
    if (S.noteRestore && !active && !noteRestoreReading && Date.now() - noteRestoreReadAt >= CAP_RESTORE_REREAD_MS) {
      await readNoteRestore();
      notifyNotesWindow(false);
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
    if (S.mode === "home") render();   // the result card leaves Home
    await readNoteRestore();
    notifyNotesWindow(true);
  }, 2500);
}

/* ---------- 홈 ---------- */
const CARDS = [
  { key: "identity", icon: "user", title: "내 정보", detail: "이름 · 학년도 · 학교 · 담임 · 하루 일과" },
  { key: "timetable", icon: "table", title: "시간표 · 담임학급 학생·학부모 명단", detail: "시간표 · 담임학급 학생·학부모 명단 · 휴일·학사일정" },
  { key: "settings", icon: "sliders", title: "설정", detail: "AI CLI 설치하기 · Google 계정 준비 · 메신저 단축키" },
  { key: "connect", icon: "link", title: "연결", detail: "Calendar · Tasks · 개인 구독 중인 AI 연결 · 출결" },
];
/* SETUP-WIN-01 (owner 2026-12-08): the four card windows are one 기본 설정 window with a left menu, one screen a
   row, no tabs and no group captions. Each row is a part of one of the four cards (S.edit), so the saving,
   checks and reads of that card stay as they were. Only screens the teacher operates have a row: 컴퓨터 준비 and
   AI CLI 설치하기 only showed states and are gone. Google 계정 로그인 sits apart at the bottom. */
const SETUP_ROWS = [
  { id: "identity", name: "내 정보", icon: "user", card: "identity" },
  { id: "day", name: "하루 일과", icon: "clock", card: "identity" },
  { id: "timetable", name: "시간표", icon: "table", card: "timetable", tab: "timetable" },
  { id: "roster", name: "담임학급 학생·학부모 명단", icon: "users", card: "timetable", tab: "roster", homeroom: true },
  { id: "holidays", name: "휴일·학사일정", icon: "calendar", card: "timetable", tab: "holidays", homeroom: true },
  { id: "ai", name: "개인 구독 중인 AI 연결", icon: "ai", card: "connect", tab: "ai" },
  { id: "hotkeyout", name: "메신저 내 단축키 입력 후 생성", icon: "keyboard", card: "connect", tab: "messenger" },
  { id: "lists", name: "Calendar · Tasks", icon: "calendar-check", card: "connect", tab: "messenger" },
  { id: "attendance", name: "출결 업무에 필요한 Google 항목", icon: "link", card: "connect", tab: "attendance", homeroom: true },
  { id: "behavior", name: "동작 · 단축키 설정", icon: "sliders", card: "settings" },
  { id: "devices", name: "로그인한 컴퓨터", icon: "devices", card: "settings" },
  // NOTE-AI-KEYS-01: shown only when /v1/me said aiAdmin (hidden while not known).
  // SCHOOL-ADMIN-03..09: shown only while /v1/me says schoolFeatures (school-admin.js). 「총괄 관리자」 is the owner's.
  { id: "school", name: "우리 학교 관리자", icon: "school", card: "settings", school: true },
  { id: "feedback", name: "불편한 점 보내기", icon: "mail", card: "settings", school: true },
  { id: "aikeys", name: "쪽지 AI 키 (관리자)", icon: "ai", card: "settings", admin: true },
  { id: "owner", name: "총괄 관리자", icon: "shield", card: "settings", admin: true, school: true },
  { id: "google", name: "Google 계정 로그인", icon: "login", card: "settings", bottom: true },
];
const SETUP_CARDS = new Set(SETUP_ROWS.map(row => row.card));
function inSetupWindow() { return S.mode === "edit" && SETUP_CARDS.has(S.edit); }
function setupRowsShown() {
  // SCHOOL-ADMIN-12: 「총괄 관리자」 follows the owner's switch row (shown in every mode but a server-forced off).
  return SETUP_ROWS.filter(row => (!row.admin || aiAdminShown())
    && (!row.school || (row.id === "owner" ? window.TMSchool?.ownerShown() === true : window.TMSchool?.shown() === true))
    && (!row.homeroom || (isHomeroomTeacher() && (row.id !== "attendance" || attendanceUiEnabled()))));
}
// The row the window shows now, from the card and its tab or part.
function setupRowNow() {
  if (S.edit === "identity") return S.setupPart === "day" ? "day" : "identity";
  if (S.edit === "timetable") return ["roster", "holidays"].includes(S.timetableTab) ? S.timetableTab : "timetable";
  if (S.edit === "connect") return S.connectTab === "ai" ? "ai" : S.connectTab === "attendance" ? "attendance"
    : S.setupPart === "hotkeyout" ? "hotkeyout" : "lists";
  if (S.edit === "settings") return ["devices", "google"].includes(S.setupPart) || (S.setupPart === "aikeys" && aiAdminShown())
    || (["school", "feedback"].includes(S.setupPart) && window.TMSchool?.shown()) || (S.setupPart === "owner" && window.TMSchool?.ownerShown())
    ? S.setupPart : "behavior";
  return "";
}
function applySetupRow(row) {
  if (!row) return;
  if (row.card === "timetable") S.timetableTab = row.tab;
  else if (row.card === "connect") { S.connectTab = row.tab; if (row.tab === "messenger") S.setupPart = row.id; }
  else S.setupPart = row.id;
}
// A field with a problem is on one screen: the window goes there so the field can be shown (S.focusTarget).
function setupRowForTarget(target) {
  const name = String(target || "");
  if (S.edit === "identity") return DAY_TIME_FIELDS.some(([field]) => field === name) || DAY_LAST_FIELDS.includes(name) ? "day" : "identity";
  if (S.edit === "connect" && S.connectTab === "messenger") return name.startsWith("out_") || name === "auto_outline" ? "hotkeyout" : "lists";
  if (S.edit === "settings") return name === "google-login" ? "google" : "behavior";
  return "";
}
// Which row a home check belongs to. Checks of screens that left the window (컴퓨터 준비) belong to none.
function setupRowOfCheck(check) {
  const key = String(check.key || ""), target = String(check.target || "");
  if (check.card === "identity") return key.startsWith("identity.time.") || key.startsWith("identity.last-period.") ? "day" : "identity";
  if (check.card === "timetable") return "timetable";
  if (check.card === "attendance") return "attendance";
  if (check.card === "connect") {
    if (target === "google-login") return "google";
    if (check.tab === "ai") return "ai";
    if (check.tab === "attendance") return "attendance";
    return target.startsWith("out_") ? "hotkeyout" : "lists";
  }
  if (check.card === "settings") {
    if (["settings.google-login", "settings.goedu-account", "settings.grant"].includes(key)) return "google";
    if (["settings.helper", "settings.hotkey", "settings.autostart", "settings.attachment-folder"].includes(key)) return "behavior";
  }
  return "";
}
// The state of one row from the home checks it owns. A row no check reads has no state: it is never
// shown as 정상 without a current answer (C6, C8).
function setupRowState(id) {
  if (["school", "owner"].includes(id)) return window.TMSchool?.rowState(id) || null;   // SCHOOL-ADMIN: from /v1/me and the last read
  if (id === "aikeys") return aiKeysRowState();
  const rows = effectiveChecks().filter(check => setupRowOfCheck(check) === id);
  if (!rows.length) return null;
  const summary = checkSummary(rows);
  if (summary.bad) return { kind: "y", label: "확인 필요", count: summary.bad };
  if (summary.pending) return { kind: "n", label: "확인 중…" };
  if (summary.unread) return { kind: "n", label: "확인하지 못했어요" };
  return { kind: "g", label: "정상" };
}
function setupMenuHtml() {
  const now = setupRowNow();
  const rowHtml = (row) => {
    const st = setupRowState(row.id), on = row.id === now;
    return `<button type="button" class="att-menu-row${on ? " att-on" : ""}" data-action="setup-row" data-row="${row.id}"${on ? ' aria-current="page"' : ""}>`
      + `<svg class="att-menu-ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#ic-${row.icon}"/></svg>`
      + `<span class="att-menu-nm"><span class="att-menu-t">${esc(row.name)}</span><span class="att-menu-b" aria-hidden="true">${esc(row.name)}</span></span>`
      + `${st?.count ? `<span class="att-cnt"${st.tip ? ` title="${esc(st.tip)}"` : ""}>${st.count}</span>` : ""}</button>`;
  };
  const rows = setupRowsShown();
  return `<nav class="att-menu setup-menu" aria-label="기본 설정">${rows.filter(row => !row.bottom).map(rowHtml).join("")}`
    + `<div class="setup-menu-gap"></div>${rows.filter(row => row.bottom).map(rowHtml).join("")}</nav>`;
}
// The row the bar opens: the first that needs a check, else 내 정보.
function setupFirstRow() {
  return setupRowsShown().find(row => setupRowState(row.id)?.kind === "y") || SETUP_ROWS[0];
}
async function openSetupRow(id) {
  const row = SETUP_ROWS.find(entry => entry.id === id);
  if (!row || paintHeld) return;
  window.TMSchool?.rowChanged(id);   // SCHOOL-ADMIN: a school row read once when shown; the 전입 sentence leaves with 내 정보
  if (S.mode === "edit" && S.edit === row.card) {
    if (setupRowNow() === row.id) return;
    // Leaving a screen of the same card: the same checks as its own tab buttons had (LOCK, roster, attendance card).
    if (attendanceCardMount && !attendanceCardMount.canLeave()) return;
    if (row.card === "timetable" && S.timetableTab === "roster" && !(await rosterSavedBeforeLeaving())) return;
    syncEditFields(row.card);
    if (row.card === "connect" && S.connectTab !== "attendance") syncConnectFields();
    S.banner = null;
    applySetupRow(row);
    render();
    return;
  }
  await openCard(row.card, row.id);
}
bindActions({ "setup-row": (el) => openSetupRow(el.dataset.row) });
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
    return "Calendar · Tasks · 개인 구독 중인 AI 연결";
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
    else if (S.mode === "edit" || S.mode === "about" || S.mode === "attendance") {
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
    if (!["home", "about"].includes(S.mode) || (!isGoogleReady(S.google) && !googleAuthCheckFailed(S.google))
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
/* ---------- HOME-CARDS-01 (owner 2026-12-08, UI stage 4): the 기본 설정 bar and the two window cards ---------- */
/* HOME-COUNT-01 (owner 2026-12-08 「숫자를 맞춰야지」): the top badge and the bar say the same 「확인할 항목 n개」.
   n is counted once here: the check rows that need the teacher (as the tiles' 「k/n 정상」 count them), plus the
   missing school year, and never fewer than the setup tiles that are amber. */
function homeAttention() {
  const visibleChecks = effectiveChecks().filter((row) => attendanceUiEnabled() || row.tab !== "attendance");
  const summary = checkSummary(visibleChecks);
  const yearMissing = homeYearMissing();
  const states = CARDS.map(card => ({ card, st: cardStatus(card) }));
  const need = states.filter(x => x.st.kind === "y");
  // The orange rows of the 기본 설정 bar that no check row counts (a key Google refused, a school notice).
  const rowsOrange = setupRowsShown().filter(row => ["aikeys", "school", "owner"].includes(row.id) && setupRowState(row.id)?.kind === "y").length;
  const problems = Math.max(summary.bad + (yearMissing ? 1 : 0) + rowsOrange, need.length);
  return { summary, yearMissing, states, need, problems };
}
// SETUP-WIN-01 (owner 2026-12-08, 나안): the bar is one button in the plain colours, whatever the checks say. Its
// name stays still; on its right the rows of the 기본 설정 window run past without stopping, and only a row that
// needs a check is orange. A row no check reads carries no state word (C6, C8). The run keeps its place when Home is
// drawn again (the delay comes from one clock) and stops under the mouse.
const SETUP_MARQUEE_SECONDS = 34;
const setupMarqueeStart = Date.now();
function homeSetupHtml() {
  const chips = setupRowsShown().map(row => {
    const st = setupRowState(row.id);
    const word = !st ? "" : `<i class="${st.kind === "y" ? "warn" : st.kind === "g" ? "ok" : ""}">${esc(st.label)}</i>`;
    return `<span class="setup-chip${st?.kind === "y" ? " warn" : ""}">${icon(row.icon)}${esc(row.name)}${word}</span>`;
  }).join("");
  const delay = ((Date.now() - setupMarqueeStart) / 1000) % SETUP_MARQUEE_SECONDS;
  return `<section class="home-setup" id="home-setup">
    <button type="button" class="home-setup-bar" data-action="open-setup">
      <span class="icbox">${icon("sliders")}</span>
      <span class="tt">기본 설정</span>
      <span class="setup-run" aria-hidden="true"><span class="setup-run-track" style="animation-delay:-${delay.toFixed(2)}s">${chips}${chips}</span></span>
      <svg class="ic home-card-cue" aria-hidden="true"><use href="#ic-new-window"/></svg>
    </button>
  </section>`;
}
bindActions({ "open-setup": () => openSetupRow(setupFirstRow().id) });
// The two cards (owner 2026-12-08). Each card is one button that opens its window; the five features are what the
// window does, in the owner's words (handoff 12.6, 13.1, 18). No status badge and no count. The text is not a control.
// PHONE-STAGES-01: the cards are in shared/home-cards.js (the phone app shows them too).
const HOME_CARDS = window.TMHomeCards;
// HOME-SLIDES-01 (owner 2026-12-08, 「이야 죽인다」; approved mockup prototype-2026-12-08-home-card-slides.html):
// each card shows one feature at a time, centred, moving right to left; the second card runs half a step apart.
// When a slide lands a soft disc fades in, the icon turns from grey to blue and moves once in its own way; then it
// rests as the product icon. Hover: the motion that is going finishes, then the slide holds until the mouse leaves.
// One requestAnimationFrame loop for both cards. It runs only while it can be seen: it stops when the page is hidden,
// when no card is in #app, and when Home is behind a window (inert) once the motion that is
// going has finished. homeCardsHtml() wakes it; Home repaints never start a second loop. Each card's clock is kept
// across repaints (paused while stopped), so a repaint continues the same slide instead of jumping.
// No polling, no server call.
const homeSlides = (() => {
  const STEP = 3600, MOVE = 450, EMPH_AT = 340, EMPH = 1300;
  const TINT = 150, HALO = 300;   // grey -> blue, and the soft disc fading in (opacity only)
  // REDUCED-MOTION-GONE-01 (owner 2026-12-12): the slides do not follow Windows' 「애니메이션 효과」 setting.
  // Where there is no requestAnimationFrame (the build's script checks load this file outside a browser) no loop runs.
  const canRun = typeof requestAnimationFrame === "function";
  // HOME-THREE-01: the third card runs a quarter step apart, so no two cards move at the same moment.
  const clocks = { att: 0, notes: STEP / 2, tt: STEP / 4 };
  let raf = 0, last = 0, clipN = 0;
  // The slide icons, drawn in parts (the same 24x24 geometry and strokes as the index.html symbols) so each part can
  // move. At rest every part sits where the symbol draws it; parts marked data-x exist only while moving.
  const PARTS = {
    mic: () => `<g data-p="mic"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><line x1="12" y1="18" x2="12" y2="22"/></g>
      <path data-p="wl1" data-x="1" d="M7.2 4.6Q6 6.6 7.2 8.6"/><path data-p="wr1" data-x="1" d="M16.8 4.6Q18 6.6 16.8 8.6"/>
      <path data-p="wl2" data-x="1" d="M4.4 2.6Q2.4 5.6 4.4 8.6"/><path data-p="wr2" data-x="1" d="M19.6 2.6Q21.6 5.6 19.6 8.6"/>`,
    type: () => `<path data-p="line" pathLength="1" d="M12 20h9"/><path data-p="pen" d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>`,
    phone: () => `<g data-p="ph"><rect x="6" y="2" width="12" height="20" rx="2.5"/><line x1="10.5" y1="18" x2="13.5" y2="18"/></g>
      <path data-p="bzl" data-x="1" d="M3 9.5v5"/><path data-p="bzr" data-x="1" d="M21 9.5v5"/>
      <path data-p="chk" data-x="1" pathLength="1" d="M9.5 10.5l2 2 3.5-4"/>`,
    bell: () => `<path data-p="bell" d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7 2.5 7h-17S6 15 6 9"/><path data-p="clap" d="M10 20a2 2 0 0 0 4 0"/>`,
    file: () => `<g data-p="page"><path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7Z"/><path d="M14 2v5h5"/>
      <line data-p="l1" pathLength="1" x1="9" y1="13" x2="15" y2="13"/><line data-p="l2" pathLength="1" x1="9" y1="17" x2="13" y2="17"/></g>`,
    keyboard: () => `<rect x="2" y="6" width="20" height="12" rx="2"/>
      <line data-p="k0" x1="6" y1="10" x2="6.01" y2="10"/><line data-p="k1" x1="10" y1="10" x2="10.01" y2="10"/>
      <line data-p="k2" x1="14" y1="10" x2="14.01" y2="10"/><line data-p="k3" x1="18" y1="10" x2="18.01" y2="10"/>
      <line data-p="sp" x1="8" y1="14" x2="16" y2="14"/>`,
    "calendar-plus": () => `<rect x="3" y="4" width="18" height="17" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/>
      <g data-p="rings"><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/></g>
      <g data-p="plus"><line x1="12" y1="13" x2="12" y2="18"/><line x1="9.5" y1="15.5" x2="14.5" y2="15.5"/></g>`,
    users: () => `<g data-p="back"><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></g>
      <g data-p="front"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></g>`,
    drive: () => `<g data-p="drv"><path d="M9 3.5h6L21.5 14.5l-3 5.5h-13l-3-5.5Z"/><path d="M9 3.5 15.4 14.5H21.5"/><path d="M15.4 14.5H8.6"/><path d="M5.5 20 11.9 8.5"/></g>
      <g data-p="arr" data-x="1"><path d="M12 24v-5"/><path d="M9.8 21.2 12 19l2.2 2.2"/></g>`,
    // HOME-THREE-01 (수업 시간표 관리): the same geometry as the index.html symbols ic-timetable, ic-swap, ic-send, ic-clipboard
    timetable: () => `<rect x="3" y="4" width="18" height="17" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/>
      <line data-p="v1" pathLength="1" x1="9" y1="9" x2="9" y2="21"/><line data-p="v2" pathLength="1" x1="15" y1="9" x2="15" y2="21"/>
      <line data-p="h1" pathLength="1" x1="3" y1="15" x2="21" y2="15"/>`,
    swap: () => `<path data-p="a1" d="M4 8h14l-3.5-3.5"/><path data-p="a2" d="M20 16H6l3.5 3.5"/>`,
    send: () => `<g data-p="plane"><path d="M21 3 10 14"/><path d="M21 3 14.5 21l-4.5-7-7-4.5Z"/></g>`,
    clipboard: () => `<g data-p="board"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1"/></g><path data-p="chk" pathLength="1" d="m9 13 2 2 4-4"/>`,
    printer: () => { const id = `home-slide-pc${++clipN}`; return `<defs><clipPath id="${id}"><rect x="-4" y="13.2" width="32" height="14"/></clipPath></defs>
      <path data-p="tray" d="M7 8V3h10v5"/><rect x="3" y="8" width="18" height="9" rx="2"/>
      <g clip-path="url(#${id})"><g data-p="paper"><rect x="7" y="14" width="10" height="7"/><line data-p="pl1" data-x="1" pathLength="1" x1="9.5" y1="19" x2="14.5" y2="19"/></g></g>`; },
  };
  // Motion helpers (SVG user units; transforms as attributes so the pivots are exact).
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const easeInOut = (x) => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;   // also the slide move
  const easeOut = (x) => 1 - Math.pow(1 - x, 3);
  const seg = (ms, a, b) => clamp((ms - a) / (b - a));     // 0..1 progress of a stretch of the motion
  const bump = (u) => Math.sin(Math.PI * clamp(u));        // 0 -> 1 -> 0, exactly 0 at both ends
  function move(el, { x = 0, y = 0, r = 0, s = 1, cx = 12, cy = 12 } = {}) {
    if (!x && !y && !r && s === 1) { el.removeAttribute("transform"); return; }
    el.setAttribute("transform", `translate(${x.toFixed(3)} ${y.toFixed(3)}) rotate(${r.toFixed(2)} ${cx} ${cy}) translate(${cx} ${cy}) scale(${s.toFixed(3)}) translate(${-cx} ${-cy})`);
  }
  const fade = (el, o) => { el.style.opacity = String(clamp(o)); };
  // draw a path from its start: d = 0 nothing, 1 the whole line (pathLength="1" on the element)
  function draw(el, d, o = 1) {
    if (d >= 1) { el.style.strokeDasharray = ""; el.style.strokeDashoffset = ""; fade(el, o); return; }
    el.style.strokeDasharray = "1 2"; el.style.strokeDashoffset = String(1 - d); fade(el, d <= 0 ? 0 : o);
  }
  function rest(parts) {
    for (const el of Object.values(parts)) {
      el.removeAttribute("transform");
      el.style.strokeDasharray = ""; el.style.strokeDashoffset = "";
      el.style.opacity = el.dataset.x ? "0" : "";
    }
  }
  // One motion per icon. run(p, ms) gets the parts and the time since the slide landed (0 < ms < dur); outside that
  // window every part is at rest, so the still picture is always the product icon.
  const MOTION = {
    // sound arcs go out on both sides and fade, twice; the mic dips once
    mic: { dur: 1100, run(p, ms) {
      move(p.mic, { y: .9 * bump(seg(ms, 0, 360)) });
      for (const c of [0, 480]) for (const [l, r, d0] of [[p.wl1, p.wr1, 0], [p.wl2, p.wr2, 120]]) {
        const u = seg(ms, c + d0, c + d0 + 420);
        if (u <= 0 || u >= 1) continue;
        const dx = 1.1 * easeOut(u);
        fade(l, bump(u)); fade(r, bump(u)); move(l, { x: -dx }); move(r, { x: dx });
      }
    } },
    // the pencil writes along the baseline with a small up-down wiggle; the underline draws as it goes
    type: { dur: 1150, run(p, ms) {
      let x, y;
      if (ms < 180) { const a = easeInOut(seg(ms, 0, 180)); x = -2.2 * a; y = -.7 * bump(seg(ms, 0, 180)); }
      else if (ms < 880) { const b = seg(ms, 180, 880); x = -2.2 + 4.7 * b; y = -.55 * Math.abs(Math.sin(Math.PI * 4 * b)); }
      else { const c = seg(ms, 880, 1150); x = 2.5 * (1 - easeInOut(c)); y = -.6 * bump(c); }
      move(p.pen, { x, y });
      draw(p.line, seg(ms, 180, 880));
    } },
    // a quick decaying buzz, then a check mark draws on the screen and fades away
    phone: { dur: 1300, run(p, ms) {
      const u = seg(ms, 0, 520), sh = u > 0 && u < 1 ? Math.sin(2 * Math.PI * 4 * u) * (1 - u) : 0;
      move(p.ph, { x: 1.1 * sh, r: 3 * sh });
      const bz = u > 0 && u < 1 ? .9 * (1 - u) : 0;
      fade(p.bzl, bz); fade(p.bzr, bz); move(p.bzl, { x: -.6 * Math.abs(sh) }); move(p.bzr, { x: .6 * Math.abs(sh) });
      draw(p.chk, easeOut(seg(ms, 540, 800)), 1 - seg(ms, 1080, 1300));
    } },
    // the bell swings from the top of its dome; the clapper swings the other way, a little late
    bell: { dur: 1300, run(p, ms) {
      const A = (t) => t <= 0 || t >= 1260 ? 0 : 15 * Math.sin(2 * Math.PI * t / 360) * (1 - t / 1260);
      move(p.bell, { r: A(ms), cx: 12, cy: 3 });
      move(p.clap, { r: -.6 * A(ms - 70), cx: 12, cy: 3 });
    } },
    // the two text lines write themselves one after the other; the page settles
    file: { dur: 1150, run(p, ms) {
      draw(p.l1, easeInOut(seg(ms, 60, 460)));
      draw(p.l2, easeInOut(seg(ms, 460, 760)));
      move(p.page, { y: .7 * bump(seg(ms, 820, 1150)) });
    } },
    // the four keys press in a run from left to right, then the space bar presses once
    keyboard: { dur: 1050, run(p, ms) {
      [p.k0, p.k1, p.k2, p.k3].forEach((k, i) => move(k, { y: 1.2 * bump(seg(ms, 60 + i * 110, 280 + i * 110)) }));
      move(p.sp, { y: .9 * bump(seg(ms, 600, 920)) });
    } },
    // the calendar rings dip once like a page being set; the plus pops in with a small turn
    "calendar-plus": { dur: 1000, run(p, ms) {
      move(p.rings, { y: 1.1 * bump(seg(ms, 0, 340)) });
      const u = seg(ms, 240, 840);
      if (u <= 0) { fade(p.plus, 0); return; }
      const s = u < .55 ? 1.15 * easeOut(u / .55) : 1.15 - .15 * easeInOut((u - .55) / .45);
      move(p.plus, { s: Math.max(s, .001), r: -60 * (1 - easeOut(u)), cx: 12, cy: 15.5 });
    } },
    // the front person appears with a tiny hop; the back person slides out from behind
    users: { dur: 1050, run(p, ms) {
      const u = seg(ms, 0, 480);
      fade(p.front, u / .3);
      move(p.front, { y: -1.3 * bump(u) + 1.5 * Math.pow(1 - u, 3) });
      const v = seg(ms, 330, 830);
      fade(p.back, v / .4);
      move(p.back, { x: -3.5 * (1 - easeOut(v)) });
    } },
    // an arrow rises from below into the drive and fades; then the drive gives a tiny bounce
    drive: { dur: 1150, run(p, ms) {
      const u = seg(ms, 0, 620);
      if (u > 0 && u < 1) { fade(p.arr, clamp(u / .25) * (1 - seg(u, .5, 1))); move(p.arr, { y: 5 - 12 * easeOut(u) }); }
      const v = seg(ms, 560, 1100);
      move(p.drv, { y: -1.3 * bump(v / .6) + .35 * bump((v - .6) / .4) });
    } },
    // HOME-THREE-01: the grid lines draw one after another, then the table settles
    timetable: { dur: 1150, run(p, ms) {
      draw(p.v1, easeInOut(seg(ms, 60, 360)));
      draw(p.v2, easeInOut(seg(ms, 260, 560)));
      draw(p.h1, easeInOut(seg(ms, 460, 800)));
    } },
    // the two arrows slide past each other the way they point, twice, the second smaller
    swap: { dur: 1100, run(p, ms) {
      const d = 2.4 * bump(seg(ms, 0, 520)) + 1.1 * bump(seg(ms, 560, 980));
      move(p.a1, { x: d }); move(p.a2, { x: -d });
    } },
    // the plane flies off to the top right and comes back in from the bottom left
    send: { dur: 1150, run(p, ms) {
      const out = seg(ms, 0, 420), back = seg(ms, 420, 1000);
      if (ms < 420) { const u = easeInOut(out); move(p.plane, { x: 7 * u, y: -7 * u }); fade(p.plane, 1 - out); }
      else { const v = easeOut(back); move(p.plane, { x: -6 * (1 - v), y: 6 * (1 - v) }); fade(p.plane, back / .35); }
    } },
    // the clip dips once like a sheet being clipped; the check draws on the board
    clipboard: { dur: 1050, run(p, ms) {
      move(p.board, { y: .8 * bump(seg(ms, 0, 340)) });
      draw(p.chk, easeOut(seg(ms, 300, 700)));
    } },
    // the sheet slides down out of the printer with a printed line on it; the top tray dips as it prints
    printer: { dur: 1250, run(p, ms) {
      move(p.tray, { y: .8 * bump(seg(ms, 60, 480)) });
      move(p.paper, { y: -7 * (1 - easeInOut(seg(ms, 120, 820))) });
      draw(p.pl1, easeOut(seg(ms, 560, 900)), 1 - seg(ms, 1000, 1250));
    } },
  };
  function slideHtml(name, short, line, i) {
    return `<span class="home-slide" data-i="${i}" data-ic="${name}">
        <span class="home-slide-mark"><span class="home-slide-halo"></span><svg class="home-slide-ic" viewBox="0 0 24 24" aria-hidden="true">${PARTS[name]()}</svg></span>
        <b class="home-slide-name">${esc(short)}</b><span class="home-slide-line">${esc(line).replace(/Google (Chat|Drive)|Teacher Manager|Brity 메신저|다음 날/g, (m) => `<span class="home-slide-keep">${m}</span>`)}</span></span>`;
  }
  // ms = time since the slide landed. Before it: grey, no disc, still. Then the disc fades in, the icon turns blue
  // and its own motion plays once; afterwards it rests as the product icon.
  function paintEmphasis(slide, ms) {
    if (!slide._parts) {
      slide._parts = {};
      slide.querySelectorAll("[data-p]").forEach(el => { slide._parts[el.dataset.p] = el; });
      slide._svg = slide.querySelector(".home-slide-ic");
      slide._halo = slide.querySelector(".home-slide-halo");
    }
    slide._halo.style.opacity = String(clamp(ms / HALO));
    const t = clamp(ms / TINT);
    slide._svg.style.stroke = t >= 1 ? "var(--tm-blue)" : t <= 0 ? "" : `color-mix(in srgb, var(--tm-blue) ${Math.round(t * 100)}%, var(--tm-frame))`;
    rest(slide._parts);
    const m = MOTION[slide.dataset.ic];
    if (m && ms > 0 && ms < m.dur) m.run(slide._parts, ms);
  }
  function paint(card, clock) {
    if (!card._slides) {
      card._slides = [...card.querySelectorAll(".home-slide")];
      card._dots = [...card.querySelectorAll(".home-slides-dots i")];
      card._dot = -1;
    }
    card._clock = clock;
    const k = Math.floor(clock / STEP), phase = clock - k * STEP, n = card._slides.length;
    const cur = k % n, prev = (k - 1 + n) % n;
    const moving = k > 0 && phase < MOVE;
    const p = moving ? easeInOut(phase / MOVE) : 1;
    card._slides.forEach((sl, i) => {
      const show = i === cur || (moving && i === prev);
      sl.classList.toggle("show", show);
      if (!show) return;
      if (i === cur) { sl.style.transform = `translateX(${100 * (1 - p)}%)`; paintEmphasis(sl, phase - EMPH_AT); }
      else { sl.style.transform = `translateX(${-100 * p}%)`; paintEmphasis(sl, Infinity); }
    });
    // the dot changes halfway through the move, when the new slide is the bigger one on screen
    const dot = moving && p < .5 ? prev : cur;
    if (card._dot !== dot) {
      card._dots.forEach((d, i) => d.classList.toggle("on", i === dot));
      card._dot = dot;
    }
  }
  // Held (hover, or Home behind a window): the move and the motion that are going finish, then the slide stays.
  const settled = (key) => clocks[key] % STEP >= EMPH_AT + EMPH;
  function advance(key, dt, held) {
    if (!held) { clocks[key] += dt; return; }
    const phase = clocks[key] % STEP, end = EMPH_AT + EMPH;
    if (phase < end) clocks[key] += Math.min(dt, end - phase);
  }
  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0; last = 0;
  }
  function tick(now) {
    raf = 0;
    const cards = document.hidden ? [] : [...document.querySelectorAll("#app .home-card")];
    if (!cards.length) { last = 0; return; }
    const dt = last ? Math.min(100, now - last) : 0;
    last = now;
    let idle = true;
    for (const card of cards) {
      const key = card.dataset.window;
      if (!(key in clocks)) continue;
      const behind = Boolean(card.closest("[inert]"));
      advance(key, dt, behind || card.matches(":hover"));
      if (card._clock !== clocks[key]) paint(card, clocks[key]);
      if (!(behind && settled(key))) idle = false;
    }
    if (idle) { last = 0; return; }
    raf = requestAnimationFrame(tick);
  }
  function wake() {
    if (canRun && !raf && !document.hidden) raf = requestAnimationFrame(tick);
  }
  document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); else wake(); });
  return { slideHtml, wake };
})();
function homeCardHtml(card) {
  const slides = card.rows.map(([name, short, line], i) => homeSlides.slideHtml(name, short, line, i)).join("");
  // Screen readers get the five features once, as text (.home-card-sr); the slides are hidden from them.
  const spoken = card.rows.map(([, short, line]) => `${short}: ${line}`).join(" ");
  // HOME-CARD-HEAD-01 (owner 2026-12-12): no new-window mark; the icon and name sit in the middle as one group.
  return `<button type="button" class="home-card" data-action="${card.window === "tt" ? "open-timetable" : "open-attendance"}" data-window="${card.window}">
      <span class="home-card-head"><span class="icbox">${icon(card.icon)}</span><span class="tn">${esc(card.title)}</span></span>
      <span class="home-card-body">
        <span class="home-slides" aria-hidden="true"><span class="home-slides-stage">${slides}</span><span class="home-slides-dots">${"<i></i>".repeat(card.rows.length)}</span></span>
        <span class="home-card-sr">${esc(spoken)}</span>
      </span>
    </button>`;
}
// 출결관리 follows the rule of the old 출결 tile (attendanceTileVisible): without it the other cards move left and keep
// their size (HOME-THREE-01: three columns).
function homeCardsHtml() {
  const cards = HOME_CARDS.filter(card => card.window !== "att" || attendanceTileVisible());
  homeSlides.wake();   // the first frame runs after this markup is in the page, before it is painted
  return `<div class="home-cards">${cards.map(homeCardHtml).join("")}</div>`;
}
function homeHtml(behind) {
  const info = S.info;
  // HOME-COUNT-01: one count for the top badge and the 기본 설정 bar. No green 모두 정상 while the year is missing (C6, C8).
  const attention = homeAttention();
  const { summary, yearMissing, problems } = attention;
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
    ${homeSetupHtml()}
    ${homeCardsHtml()}
    <div class="infobar"><b>${esc(info.branding.name)} v${esc(info.version)}</b> · ${esc(info.branding.credit)}
      <span class="links">
        <button data-action="open-about">버전 및 제작 정보</button>
      </span></div>
  </div></div></div>`;
}
function renderHome() {
  // SIGNIN-STANDALONE-01: a repaint of Home (the checks) keeps the caret in the card's code box.
  const codeBoxFocused = document.activeElement?.name === "login-code";
  root().innerHTML = homeHtml(false) + signoutCardHtml() + toastHtml();
  if (codeBoxFocused) document.querySelector('.signout-card input[name="login-code"]')?.focus();
  markSyncNoticeSeen();
  if (shouldAutoRefreshChecks()) refreshChecks();
  const profileEpoch = accountUiEpoch;
  if (!S.profileCache) call("read_profile").then((p) => {
    // RELOGIN-PROFILE-01: an answer that belongs to an earlier session is not kept.
    if (profileEpoch !== accountUiEpoch) { if (S.mode === "home" && !S.profileCache) render(); return; }
    S.profileCache = p;
    render();
  }).catch(reportBackgroundFailure);
  // Tile and window share the full-year read made at app start (SCREENS, MAIN §7.1).
  if (attendanceTileVisible() && !currentClassYear() && isGoogleReady(S.google)) loadClassYear();
  if (S.noteRestore === null) readNoteRestore();
  startCapturePoll();
}

/* ---------- 카드 창 — 홈 위에 뜨는 창 (사용자 결정 2026-07-31, ㄱ안) ---------- */
function windowHtml(title, body, big, menu = "") {
  const messages = S.mode === "edit" && S.edit === "settings"
    ? `<div id="settings-status-messages">${bannerHtml()}</div>` : bannerHtml();
  // SETUP-WIN-01: the 기본 설정 window has the left menu; the head and body sit to its right.
  const open = menu ? `${menu}<div class="setup-main">` : "", close = menu ? "</div>" : "";
  return `<div class="win-overlay">
    <div class="win-modal${big ? " big" : ""}${menu ? " setup-win" : ""}" role="dialog" aria-label="${esc(menu ? "기본 설정" : title)}">${open}
      <div class="win-head"><h1 class="win-title">${esc(title)}</h1>
        <span class="save-state" id="save-state"></span>
        ${S.mode === "edit" && S.edit === "connect" ? connectionRefreshButtonHtml() : ""}
        ${inSettingsWindow() ? settingsRefreshButtonHtml() : ""}
        ${cardPanelRefreshShown() ? `<button type="button" class="win-refresh" data-action="card-panel-refresh" title="새로 읽기" aria-label="새로 읽기">${icon("refresh", "small")}</button>` : ""}
        <button class="win-x" data-action="back-home" aria-label="닫기">✕</button></div>
      <div class="win-body"><div class="page">${messages}${body}</div></div>${close}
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
          if (key === "connect" && classTaskField in tasks && googleSaveContext === googleContextVersion) {
            linkClassTaskListAfterSave().catch(reportBackgroundFailure);
          }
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
    if (box?.dataset?.rosterCell || box?.closest?.(".att") || box?.closest?.(".aikeys")) return;
    // CLI 자동 업데이트 saves itself (ai_cli_set_auto_update); it is not a field of the settings save.
    if (box?.matches?.("[data-ai-cli-auto]")) return;
    // SCHOOL-ADMIN (school-admin.js): key boxes, popups, the school search box and the feedback text are not 내 정보 fields.
    if (box?.closest?.(".skeys") || box?.closest?.(".sch-overlay") || box?.classList?.contains("sch-pickbox") || box?.name === "school-feedback") return;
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
  // SETUP-WIN-01: three screens. 컴퓨터 준비 and AI CLI 설치하기 are not shown (nothing to press).
  if (setupRowNow() !== "behavior") { ensureComputerStatus(); return `<div id="settings-readiness">${settingsRegionHtml()}</div>`; }
  return `
    <h1>설정</h1>
    <p class="sub">단축키와 자동 실행을 관리해요. 바꾸면 바로 저장되고 도우미가 새 설정으로 다시 시작해요.</p>
    ${settingsSectionHtml(S.draft.bridge, true, settingsRegionHtml())}`;
}
// The part of the settings screen that background reads repaint (paintSettingsReadiness).
function settingsRegionHtml() {
  const part = setupRowNow();
  if (part === "google") return googleAccountSectionHtml(false, false);
  if (part === "aikeys") return aiKeysHtml();
  if (["school", "feedback", "owner"].includes(part)) return window.TMSchool?.regionHtml(part) || "";
  if (part === "devices") {
    const html = devicesSectionHtml(false);
    if (html) return html;
    // The list needs a working Google sign-in: say which part is missing, as the other screens do (C11).
    const g = S.google;
    const text = !g ? "확인 중…"
      : googleAuthCheckFailed(g) ? (g.server_unreachable ? SERVER_UNREACHABLE_TEXT : GOOGLE_AUTH_CHECK_MESSAGE)
      : g.logged_in ? googleAuthorizationMessage(g) : FIELD_MESSAGES["google-login"];
    return `<p class="sub">${esc(text)}</p>`;
  }
  return settingsCheckRowsHtml();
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
  // SETUP-WIN-01: a field with a problem opens the screen it is on.
  if (S.focusTarget) {
    const there = SETUP_ROWS.find(row => row.id === setupRowForTarget(S.focusTarget));
    if (there && there.id !== setupRowNow()) applySetupRow(there);
  }
  const row = SETUP_ROWS.find(entry => entry.id === setupRowNow());
  let body = "";
  if (key === "connect") body = stepConnect();
  // 2026-11-17 (owner): 내 정보 has no 출결 section; its three items moved to 신고서 만들기, 출결 기록 and 종합.
  // SETUP-WIN-01: 내 정보 and 하루 일과 are two screens.
  else if (key === "identity") body = row?.id === "day" ? stepDay().replace(/^[\s\S]*?<\/p>/, "") : stepIdentity();
  else if (key === "timetable") body = timetableEditBody();
  else if (key === "settings") body = settingsEditBody();
  // 화면 제목은 창 제목 줄이 맡는다 — 본문 맨 앞의 <h1>은 뗀다. 마법사는 이 길을
  // 지나지 않으므로 원래 <h1>을 그대로 쓴다.
  body = body.replace(/^\s*<h1>[\s\S]*?<\/h1>\s*/, "");
  root().innerHTML = homeHtml(true)
    + windowHtml(row ? row.name : "", body, true, setupMenuHtml())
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

async function openCard(key, rowId = "") {
  const swapping = !paintHeld && S.mode === "edit" && SETUP_CARDS.has(S.edit) && SETUP_CARDS.has(key) && S.edit !== key;
  if (!swapping) return openCardNow(key, rowId);
  paintHeld = true; paintSkipped = false;
  try { return await openCardNow(key, rowId); } finally {
    paintHeld = false;
    if (paintSkipped) render();
  }
}
async function openCardNow(key, rowId = "") {
  // 창이 떠 있는 채로 다른 카드를 여는 길(홈 점검의 "설정 열기" 등)은 지금 창을
  // 같은 닫기 흐름(저장 마무리 포함)으로 닫고 나서 연다 — 한 번에 한 창.
  if (S.mode === "edit" || S.mode === "about" || S.mode === "attendance") {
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
  // SETUP-WIN-01: the screen of the 기본 설정 window. Without a row, a card opens on its first screen and a
  // caller that set S.timetableTab or S.connectTab keeps it.
  const setupRow = SETUP_ROWS.find(row => row.id === rowId && row.card === key);
  if (setupRow) applySetupRow(setupRow);
  else S.setupPart = key === "identity" ? "identity" : key === "settings" ? "behavior" : key === "connect" ? "lists" : "";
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
  // HOME-CARDS-01: a Home card opens its window on its first screen.
  "open-attendance": (el) => openAttendanceWindow(el.dataset.window === "notes" ? "notes" : "att"),
  "open-timetable": async () => {
    const live = liveTimetable(S.google);
    const epoch = accountUiEpoch;
    const saved = live && !S.profileCache ? await call("read_profile").catch(reportBackgroundFailure) : null;
    if (epoch !== accountUiEpoch || live !== liveTimetable(S.google)) return;
    const profile = S.profileCache || saved || S.draft?.profile || {};
    const homeClass = live && profile["담임여부"] === "예" ? [Number(profile["담임학년"]), Number(profile["담임반"])].join("-") : "";
    openToolWindow("timetable", { live, homeClass });
  },
});

/* ---------- the attendance windows (web/attendance.js) ----------
   Preact keeps its tree in #att-root, beside #app, because render() replaces #app on every paint.
   While one is open S.mode is "attendance" and Home paints behind it.
   WIN-SPLIT-01 (owner 2026-11-27): the same module draws two windows, one at a time. "att" is 출결 (records,
   reports, 종합); "chat" is Google Chat 보내기 (reminders, links, messenger content). attendanceWindowKind is the
   one that is open, or was open last: a linked card window returns to it.
   WIN-TOOL-01 (owner 2026-12-08): "att" is no overlay any more. It is 출결관리, a top-level window of its own
   (dashboard/tool_windows.py, attendance-window.html) with every attendance screen; "chat" keeps only the 안내 tab
   and is still the overlay drawn here. */
let attendanceWindowKind = "att";       // the tool window a linked card returns to: "att" (출결관리) or "notes" (도우미)
let attendanceSessionEnded = false;
let attendanceReturnPending = false;   // A linked window is open and goes back to this window.
let attendanceMemoAccount = "";        // The account the window's memory belongs to.
let attendancePcInfoValue = { hasGeminiKey: null, profile: null };
function attendanceTileVisible() {
  // The 출결관리 card of Home (HOME-CARDS-01; it was the 출결 tile): for a homeroom teacher with a school year on the
  // server. A failed /v1/me leaves hasAnyYear unread, which changes nothing (MAIN §7.14): the card stays.
  return attendanceUiEnabled() && isHomeroomTeacher() && S.google?.hasAnyYear !== false;
}
// WORK-CONNECT-01: the 연결 check's counts from the whole read of the year; null when there is none to judge by.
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
function attendancePcInfo() { return attendancePcInfoValue; }
function readAttendancePcInfo() {
  const p = S.profileCache || S.draft.profile || {};
  const grade = String(p["담임학년"] || "").trim(), classNumber = String(p["담임반"] || "").trim();
  attendancePcInfoValue = { hasGeminiKey: null, profile: { schoolName: String(p["학교명"] || "").trim(), grade, classNumber,
    classLabel: grade && classNumber ? `${grade}학년 ${classNumber}반` : "", teacherName: String(p["선생님이름"] || "").trim() } };
  // Only whether a key is here leaves this function, never the key. AI-ATT-01: AI 출결 입력 uses
  // the chosen AI, so the key that counts is that company's; a program on this PC has none and
  // is checked when it runs (the name hasGeminiKey is the attendance window's existing field).
  // AI-ATT-SERVER-01: with Gemini chosen the server sends it, so no key is needed here.
  call("get_messenger_settings")
    .then(saved => {
      const chosen = aiProvider(saved || {});
      attendancePcInfoValue = { ...attendancePcInfoValue,
        hasGeminiKey: chosen === "gemini" || aiIsCli(chosen) || Boolean(String(saved?.[`${chosen}_api_key`] || "").trim()) };
      toolChannel.post({ type: "home-pc-info", token: accountWireToken, pcInfo: attendancePcInfoValue });
    })
    .catch(reportBackgroundFailure);
}
function leaveAttendanceWindow() {
  if (S.mode === "attendance") { S.mode = "home"; S.edit = null; }
}
function openAttendanceWindow(kind = attendanceWindowKind, jump = null) {
  // WIN-TOOL-01: 출결관리 and 도우미 open as windows of their own, or come to the front when open. Home's overlay
  // ("chat", Google Chat 보내기) is gone (stage 3): its 안내 screen is in the 도우미 window.
  const tool = kind === "notes" || kind === "chat" ? "notes" : "attendance";
  attendanceWindowKind = tool === "notes" ? "notes" : "att";
  attendanceReturnPending = false;
  openToolWindow(tool, jump);
}
// One window at a time: a link closes this window and opens the target, and closing the target
// comes back here, on the same tab, scroll and filters (SCREENS, Q27 default).
async function openAttendanceLink(target, fromTool = false) {
  const kind = String(target?.kind || "");
  if (kind === "external") { await call("open_url", String(target.url || "")); return; }
  // A link pressed inside the embedded 연결 → 출결 card has no attendance window to come back to.
  const fromWindow = S.mode === "attendance";
  // WIN-SPLIT-01: a jump between the two windows (a tab of the other one). WIN-TOOL-01: 출결관리 or 도우미.
  if (kind === "note-window" || kind === "chat-window" || kind === "attendance-window") {
    if (!fromWindow && !fromTool) return;
    leaveAttendanceWindow();
    openAttendanceWindow(kind === "attendance-window" ? "att" : "notes", { tab: String(target.tab || "") });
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
  attendanceReturnPending = fromWindow || fromTool;
  try {
    if (kind === "roster") {
      const student = target.studentId && currentClassYear()?.answer?.students?.find(row => row.id === target.studentId);
      const label = student ? `${String(student.number || "").trim()}${String(student.name || "").trim()}`
        : String(target.label || "").replace(/^(\d{1,3})번\s+(.+)$/, (_match, number, name) => number + name.trim());
      if (target.focusEmail && label) S.rosterEmailFix = { labels: new Set([label]), originals: null, focusPending: true };
      await openCard("timetable", "roster");
    } else if (kind === "holidays") {
      await openCard("timetable", "holidays");
    } else if (kind === "attendance-connect") {
      await openCard("connect", "attendance");
    } else if (kind === "brity") {
      await openCard("connect", "ai");   // the AI 연결 row, where the missing key is entered
    } else if (kind === "profile") {
      await openCard("identity", "identity");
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
/* ---------- WIN-TOOL-01 (owner 2026-12-08): the tool windows (출결관리) and Home ----------
   Home opens, fronts and closes them through the bridge (dashboard/tool_windows.py). Sign-in stays here: a tool
   window never signs in, and Home closes it when the account on screen ends or changes. Page data crosses on the
   channel of tm-wire.js: what the tool window read goes to Home's year read, a link to a card that lives on Home
   opens that card here, and Home tells the tool window what this PC knows (class label, whether an AI key is here). */
const openToolKinds = new Set();
function liveTimetable(status) {
  return status?.timetable === true && isGoogleReady(status) && !status.local_settings_error
    && !!accountWireToken?.[0] && verifiedGoogleAccount(status) === accountWireToken[0];
}
function openToolWindow(kind, jump = null) {
  if (signedOutConfirmed() && kind !== "timetable") return;
  openToolKinds.add(kind);
  if (kind !== "timetable") readAttendancePcInfo();
  // jump: { tab?, note?: { sourceHash, when }, chatSetup?, live? } — plain values only.
  call("open_tool_window", kind, jump ? JSON.parse(JSON.stringify(jump)) : null).catch(handleCaughtError);
}
function closeToolWindows() {
  if (!openToolKinds.size) return;
  openToolKinds.clear();
  // No account token: the windows of an ended session close whatever the new session is.
  try { Promise.resolve(window.TMWire.request("close_tool_windows", [], null)).catch(reportBackgroundFailure); }
  catch (error) { reportBackgroundFailure(error); }
}
// A link pressed in a tool window whose target lives on Home: Home comes to the front and opens it, through the
// same door as a link of the overlay. A card that cannot close now (a save failed) stays, with its reason.
async function openToolLink(target, kind) {
  call("focus_home_window").catch(reportBackgroundFailure);
  if (["wizard", "loading"].includes(S.mode) || signoutCardVisible()) return;
  if (S.mode !== "home") {
    let closed = false;
    try { closed = await closeWindow(true); } catch (error) { console.error(error); }
    if (closed !== true || S.mode !== "home") return;
  }
  attendanceWindowKind = kind === "notes" ? "notes" : "att";
  await openAttendanceLink(target, true);
}
const toolChannel = window.TMWire.channel((message) => {
  if (message.type === "tool-hello" && message.kind === "timetable") {
    openToolKinds.add(message.kind);
    toolChannel.post({ type: "home-welcome", kind: message.kind, token: accountWireToken, live: liveTimetable(S.google) });
    return;
  }
  if (message.type === "tool-hello") {
    const year = currentClassYear();
    toolChannel.post({ type: "home-welcome", kind: message.kind, token: accountWireToken, pcInfo: attendancePcInfo(),
      initialRead: year?.phase === "ready" && !year.stale && year.answer?.year ? year.answer : null });
    return;
  }
  if (message.type === "tool-pc-info") { readAttendancePcInfo(); return; }
  if (!window.TMWire.sameToken(message.token, accountWireToken)) return;   // another session's window
  if (message.type === "tool-read" && message.answer?.year && isGoogleReady(S.google)) {
    adoptClassYearAnswer(message.answer); loadClassChat(true).catch(reportBackgroundFailure);
  } else if (message.type === "tool-link") openToolLink(message.target, message.kind).catch(handleCaughtError);
  else if (message.type === "tool-notes-started") startCapturePoll();   // a merge started in the 도우미 window
  else if (message.type === "tool-session-ended") checkGoogleOnReturn().catch(reportBackgroundFailure);
});
// tool_windows.py tells Home that a tool window closed: the year read follows what was done there.
window.TMHomeWindows = {
  closed(kind) {
    openToolKinds.delete(kind);
    if (kind !== "timetable") scheduleYearRevisionCheck();
  },
};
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
// MAIN §6.5: on focus return and on the 30-minute refresh Home's year read reloads when `revision`
// changed. The open window runs the same check itself, and the wizard has none.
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
    if (reply?.status !== 401) S.classYear = { ...year, stale: true };
    return;
  }
  const a = year.answer;
  if (reply.body.year !== a.year || (reply.body.revision || 0) !== (a.revision || 0)
      || reply.body.activeYear !== a.activeYear || reply.body.currentYearReady !== a.currentYearReady) {
    await loadClassYear(true);
  } else if (year.stale) {
    S.classYear = { ...year, stale: false };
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
  // The attendance window decides for itself: an open dialog or the selection first (SCREENS).
  if (S.mode !== "edit" && S.mode !== "about") return;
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
    onRead: answer => { adoptClassYearAnswer(answer); loadClassChat(true).catch(reportBackgroundFailure); } });
}
let lastScreenKey = "";
// SETUP-SWITCH-01 (owner 2026-12-09 「두개 번갈아가면서 누르다보면 갑자기 팝업이 사라지고 대문 대시보드가 잠깐
// 보였다 다시 창이 떠」): going from a row of one 기본 설정 card to a row of another closes the first card and opens
// the second (the same save and read as before). While that runs the window keeps its last picture: Home is not
// painted in between. openCard paints once at the end, whatever the outcome.
let paintHeld = false, paintSkipped = false;
function render() {
  if (paintHeld) { paintSkipped = true; return; }
  unmountAttendanceCard();
  // No window tree outlives its mode, whichever path changed the mode.
  if (S.problemIssue && problemIssueOwner !== screenKey()) clearProblemIssue();
  // SIGNIN-STANDALONE-01: a sign-in started on Home's card lives on that card while Home stays.
  const onLoginScreen = (S.mode === "wizard" && S.step === 2) || (S.mode === "edit" && S.edit === "settings") || signinOnHomeCard();
  if (S.login && !S.login.logging_out && !onLoginScreen) {
    googleLoginEpoch += 1;
    stopLoginPoll();
    S.login = null;
    googleLoginResumeGeneration += 1;
    googleLoginResumeContext = null;
    call("gws_login_cancel").catch(() => {});
  }
  if (S.mode !== "home") stopCapturePoll();
  document.body.classList.toggle("win-open", S.mode === "edit" || S.mode === "about" || S.mode === "attendance");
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
const SIGNED_OUT_HOME_TEXT = "로그아웃했어요. [기본 설정 → Google 계정 로그인]에서 Google로 로그인하면 다시 쓸 수 있어요.";
// No logout happened here: an update from the sheet version or an ended session needs one sign-in.
const SIGNIN_AGAIN_HOME_TEXT = "Google 로그인을 한 번 다시 해 주세요. 업데이트 뒤나 로그인이 오래되면 필요해요. [기본 설정 → Google 계정 로그인]에서 로그인하면 저장한 자료를 그대로 이어서 써요.";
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
