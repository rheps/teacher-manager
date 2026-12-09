/* WIN-TOOL-01 · 도우미 (owner 2026-12-08, stage 3): the notes of 「경기도교육청 Brity messenger 도우미」.
   One script, loaded by the 도우미 window (notes-window.html) only. Home (index.html) has no notes list since
   HOME-CARDS-01 (owner 2026-12-08, UI stage 4); its card opens this window.

   - The names, the status chip, the page numbers and NOTE_TEXT are at the top.
   - `create(host)` is the chosen note, its three views (원문 · 요약정리 · 등록내역), its prints, [통합] and the list at
     the right edge. The 도우미 window is its only user: Home's overlay note window is gone (a row press on Home opens
     this window). The code from `NOTE-MERGE-01` down to `cap-note-check` moved here from app.js unchanged except
     where it drew Home's overlay; it reads its own state `S` (host.state), never Home's.

   Kept exactly (BOARD-01, R17, C6, C7, C8): reading a note calls no AI and no server; every text from a message goes
   through esc(); [다시 분석], [AI로 처음부터 다시 등록], [통합] and their gates (NOTE-ANYPC-01) are the bridge's; the
   registration rows have no buttons (REG-DUPKEY-01); links open through open_url (LINK-ACCOUNT-01). */
(function () {
  "use strict";
  const { esc, badge } = window.TMWire;
  const REFRESH_SVG = '<svg class="ic small" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/></svg>';
const CAP_PAGE_SIZE = 10;
// TAB-NAME-01 (owner 2026-11-26): the tab names.
// MSG-NAMES-01 (owner 2026-11-27): the names of the third tab, its two cards, the file column and the
// summary print button, each written once here.
const CAP_NAMES = {
  // LIST-NAME-01 (owner 2026-11-27): the one name of the notes list and of its window. X1 (owner 2026-12-02):
  // without the leading 처리한.
  list: "경기도교육청 Brity messenger 쪽지",
  // NOTES-WIN-01 (owner 2026-12-08): the 도우미 window's menu names; 인쇄 moved into [더보기].
  listDetail: "메시지 원문 · 첨부파일 포함 내용 요약정리 · 등록내역 Calendar · Tasks",
  summaryTab: "첨부파일 포함 내용 요약정리",
  originalPrint: "원문 - 인쇄하기",
  recordTab: "등록내역 Calendar · Tasks",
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
function capturePageNumbers(current, total) {
  if (total <= 1) return [1];
  const wanted = new Set([1, total]);
  // LEFT-MENU-02 (owner 2026-12-09): 「1, 2, 3, …, 10」 — the first, the current with one either side, the last.
  let start = Math.max(1, current - 1);
  let end = Math.min(total, current + 1);
  if (current <= 2) end = Math.min(total, 3);
  if (current >= total - 1) start = Math.max(1, total - 2);
  for (let page = start; page <= end; page += 1) wanted.add(page);
  return [...wanted].sort((a, b) => a - b);
}
/* ---------- NOTE-SYNC-01 (W6): a note processed on another computer of the account ----------
   The list and the note window draw such a note like any note (capture_view.board_page / detail).
   What this block adds, all from the bridge's answer:
   - notes list: one grey line while the restore pass is alive (board page `restore`);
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

/* ---------- the chosen note and the list of the 도우미 window ---------- */
function create(host) {
const S = host.state;
const root = () => host.root;
const call = (...args) => host.call(...args);
const icon = (name) => (name === "refresh" ? REFRESH_SVG : "");
const actions = {};
const bindActions = (map) => Object.assign(actions, map);
class StaleAccountResponse extends Error {}
// A request's problem belongs to this pane only: it is said in the pane's own line (C11: the bridge's sentence).
const beginIssueRequest = () => ({});
const clearProblemIssue = () => {};
const showProblemIssue = (error) => {
  const text = String(error?.issue?.message || error?.message || "");
  setBanner("warn", text || "요청을 끝내지 못했어요. 원인은 확인하지 못했어요.");
};
function setBanner(kind, text) { S.banner = text ? { kind, text } : null; render(); }
let toastTimer = null;
function showToast(text) {
  S.toast = text; render();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { S.toast = null; render(); }, 2600);
}
// Home's poll reads the board while the helper runs a note (merge started here): it is asked to look now.
const startCapturePoll = () => host.notesStarted();
// This page shows one session for its whole life (tool-window.js closes it when the session ends).
const accountUiEpoch = 0;
/* NOTE-MERGE-01 (owner 2026-12-02 쪽지 통합): a tick box leads every row and [통합] sits at the right end of the
   card's head row. The box is its own control (ticking never opens the note); the rest of the row is one button
   that opens the note, as before. The picks are kept by source_hash, so they stay when the page changes.
   [통합] is always drawn: off with fewer than two picks. It asks Python for the plan (the notes in sending
   order, or why they cannot be merged), shows the confirm window, and only then asks for the merge; the helper
   removes what the picked notes registered and registers the merged note (capture_merge). */
const MERGE_SAY = "선생님이 서로 연관된다고 판단한 여러 쪽지의 내용을 통합할 때 사용하는 기능입니다. 이미 Google Calendar나 Tasks에 등록한 내용은 삭제되고 통합한 내용을 새롭게 등록합니다.";
const MERGE_NEED = "쪽지를 두 개 이상 골라 주세요";
function mergeNo(no) { return `<span class="mg-no">${esc(no)}</span>`; }
function mergeButtonHtml() {
  const can = S.capPicks.size >= 2;
  return `<span class="mg-acts"><button type="button" class="btn mg-merge" data-action="cap-merge" data-busy-text="확인 중" title="${can ? "" : MERGE_NEED}"${can ? "" : " disabled"}>통합</button></span>`;
}
// The picks are counted in the list head; [통합] in its [더보기] reads them when the menu opens.
function syncMergeButton() {
  const count = root().querySelector(".nt-selcnt");
  if (count) count.textContent = S.capPicks.size ? `${S.capPicks.size}개 선택` : "";
  const button = root().querySelector(".nt-merge");
  if (button) { const off = S.capPicks.size < 2; button.setAttribute("aria-disabled", off ? "true" : "false"); button.title = off ? MERGE_NEED : ""; }
}
function mergeDialogHtml() {
  const ask = S.mergeAsk;
  if (!ask) return "";
  const picks = Array.isArray(ask.plan.picks) ? ask.plan.picks : [];
  const rows = picks.map((pick, index) => `<li class="mg-pick"><span class="mg-pick-n">${index + 1}</span><span class="mg-pick-t"><b>${esc(pick.title || "")}</b>
      <small>${esc(pick.line || "")}</small></span></li>`).join("");
  return `<div class="mg-overlay"><section class="mg-dialog" role="dialog" aria-modal="true" aria-labelledby="mg-title">
    <h2 id="mg-title">쪽지 ${picks.length}개를 하나로 통합할까요?</h2><ol class="mg-picks">${rows}</ol>
    <p class="mg-say">${esc(MERGE_SAY)}</p>
    <div class="mg-btns"><button type="button" class="btn-quiet" data-action="merge-cancel">취소</button><button type="button" class="btn" data-action="merge-go" data-busy-text="통합 시작 중">통합</button></div></section></div>`;
}
/* 메시지 창 — 목록의 줄 하나를 눌렀을 때 뜨는 카드 창 (S.mode === "message"). 읽기만 하는 창이라
   닫을 때 저장할 것이 없다. 늦게 온 응답은 capDetailRequest로 버린다. */
let capDetailRequest = 0;
let capDetailOpenedAt = 0;
// A row press shows that note in the middle; the view (원문 · 요약정리 · 등록내역) stays the one chosen in the menu.
function openCaptureDetail(sourceHash, when) {
  if (!sourceHash) return undefined;
  stopOutlineWatch();
  stopReregisterWatch();
  stopReanalyzeWatch();
  capDetailRequest += 1;
  S.capDetail = { sourceHash, when, tab: S.view, phase: "loading", data: null };
  capDetailOpenedAt = Date.now();
  S.banner = null;
  render();
  const pane = root().querySelector(".nt-note");
  if (pane) pane.scrollTop = 0;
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
/* MSG-TAB-BUTTONS-01 (owner 2026-11-27; ONE-AGAIN-BUTTON-01 2026-12-04: the old 정리하기 button is gone, [다시 분석]
   stands in its place): [다시 분석] is drawn only on the 첨부파일 포함 내용정리 tab,
   [다시 등록하기] only on the Google Calendar & Tasks 등록내역 tab, neither on 메시지 원문. NOTE-BTN-01 (owner
   2026-12-02, replaces the two title-line slots): each sits at the right end of its tab's card heading, like
   [실패한 항목 다시 시도]. On its own tab a button is always drawn, disabled when it does not
   apply (its reason is its tooltip). The status chip and its sentence are a line of their own under the
   title line. STATUS-LINE-01 still holds: a note that is fine has no status line.
   R09: while [다시 등록하기] runs, the earlier failure box is not drawn beside the progress sentence;
   when the run ends the note is read again and shows that run's own result. */
function captureMetaParts(d) {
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
  // WIN-TOOL-01 (stage 3): the note's own title is said once, at the head of the middle column; the big title above
  // is the view's name. The status line and the lines under the title stay with it.
  // NOTE-TITLE-HEAD-02 (owner 2026-12-09 「첨부파일 포함 내용 요약정리라고 맨 위에 써있잖아. 그런데 그 아래 아랫줄에도 또
  // 그게 써있어 … 삭제해」, 「이게 따로 이렇게 그리드 따로 만들어서 보여주지 말고, 아래 첨부파일 포함 내용 요약정리 위치에
  // 떠야해」): the title is the heading of the view's first card, in place of the card name that repeated the big title,
  // and these lines sit under it in that card. No card of its own, except where the first card cannot carry it.
  return { h2: `<h2 class="nt-note-title">${esc(d.preview || "")}</h2>`, extras: `${origins}${noteSyncLinesHtml(d)}${status}${lead}` };
}
// The title as a card of its own: only for a view whose first card cannot carry it (a merged note's 원문, a 원문 not saved).
function captureMetaHtml(d) {
  const meta = captureMetaParts(d);
  return `<section class="cap-card nt-headcard"><div class="cap-card-head">${meta.h2}</div>${meta.extras}</section>`;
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
// MORE-MENU-01 (stage 3): [다시 분석] is an item of the title row's [더보기]; off with the same reason as before.
function captureReanalyzeItem(d) {
  const r = d.reanalyze || {};
  const busy = r.state === "queued" || r.state === "running";
  const why = busy ? String(r.progress_text || "") || "다시 분석하는 중이에요." : r.available ? "" : String(r.reason || "") || "지금은 다시 분석할 수 없어요.";
  return { label: busy ? "다시 분석하는 중…" : "다시 분석", action: "cap-reanalyze", why, hint: r.available && !busy ? String(r.hint || "") : "" };
}
function captureReanalyzeFootHtml(d) {
  const r = d.reanalyze || {};
  const busy = r.state === "queued" || r.state === "running";
  // The sentence of a stopped fetch is the orange line under the heading (noteFilesNoteHtml), not a second grey one here.
  const f = d.synced?.files || {};
  const last = r.last?.text && !(f.state === "stopped" && f.text && String(r.last.text) === String(f.text)) ? String(r.last.text) : "";
  // REANALYZE-01's grey line stays under the card; the button is now an item of the title row's [더보기] (MORE-MENU-01).
  const lines = [busy ? String(r.progress_text || "") : last, r.hint ? `[더보기] → [다시 분석]: ${r.hint}` : ""].filter(Boolean);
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
  // WIN-TOOL-01 (stage 3): on screen the title is the head of the middle column, so the card has no 제목 row; prints keep it.
  const rows = [[forPrint ? "제목" : "", esc(text(h.title))], ["발신자", esc(text(h.sender))], ["발송 날짜 및 시간", esc(text(h.sent))], ["수신인", esc(text(h.to))], ["첨부파일", fileCell]]
    .filter(([name, value]) => name && value);
  if (forPrint) return `<table class="facts">${rows.map(([name, value]) => `<tr><th>${name}</th><td>${value}</td></tr>`).join("")}</table>`;
  return `<div class="cap-head"><dl>${rows.map(([name, value]) => `<dt>${name}</dt><dd>${value}</dd>`).join("")}</dl></div>`;
}
function captureOriginalTabHtml(d, meta) {
  const whole = d.original || {};
  // NOTE-MERGE-01: a merged note shows ① ② … each original note as it was read, in sending order.
  if (Array.isArray(whole.merged) && whole.merged.length) {
    return captureMetaHtml(d) + whole.merged.map((one) => (one && one.saved ? captureOriginalOneHtml(d, one, String(one.no || ""))
      : `<section class="cap-card"><div class="cap-card-head"><h2>${mergeNo(String(one?.no || ""))} 메시지 원문</h2></div><p class="cap-say">${esc(one?.missing_text || "이 기록은 메시지 원문이 저장되지 않았어요.")}</p></section>`)).join("");
  }
  return whole.saved && whole.body ? captureOriginalOneHtml(d, whole, "", meta) : captureMetaHtml(d) + captureOriginalOneHtml(d, whole, "");
}
function captureOriginalOneHtml(d, o, no, meta) {
  if (!o.saved) return `<p class="sub fill-center">${esc(o.missing_text || "이 기록은 메시지 원문이 저장되지 않았어요.")}</p>`;
  const rich = captureRichBodyHtml(o);
  // With formatting: the lines read outside the body (title, sender, time, file rows) as text, then the body as it looked.
  const head = o.head ? captureHeadRowsHtml(o.head, false)
    : rich && o.formatted.head ? `<p class="cap-text cap-rich-head">${captureLinkFileNamesHtml(o.formatted.head, captureFileNames(d))}</p>` : "";
  const text = rich ? `${head}<div class="cap-rich">${rich}</div>` : `${o.head ? head : ""}<p class="cap-text">${esc(o.body)}</p>`;
  const body = o.body
    ? `<section class="cap-card"><div class="cap-card-head">${meta ? meta.h2 : `<h2>${no ? `${mergeNo(no)} ` : ""}메시지 원문</h2>`}</div>${meta ? meta.extras : ""}${text}</section>` : "";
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
    // WIN-TOOL-01 (stage 3): on screen the note's title heads the middle column, so no 제목 row here; prints keep it.
    const rows = [[forPrint ? "제목" : "", word(m.title)], ["발신자", word(m.sender)], ["발송 날짜 및 시간", word(m.sent)], ["수신인", word(m.to)], ["메시지 읽은 시각", word(m.seen)],
      ["첨부파일", files.map((name) => `${forPrint ? esc(name) : captureFileLinkHtml(name)}${sizes.get(name) ? ` (${sizes.get(name)})` : ""}`).concat(word(m.files_note) ? [word(m.files_note)] : []).join("<br>")]]
      .filter(([name, value]) => name && value).map(([name, value]) => `<dt>${name}</dt><dd>${value}</dd>`).join("");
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
function captureOutlineCardHtml(d, meta) {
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
    : g.key_missing ? "[기본 설정 → AI 연결]에서 API 키를 넣어 주세요."
    : !g.ready ? "[기본 설정 → AI 연결]에서 내용 요약정리에 쓸 AI 모델을 골라 주세요." : "";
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
      : `<p class="cap-outline-note">내용 요약정리를 표시하지 못했어요. 위 [더보기] → [다시 분석]을 눌러 주세요.</p>`)
    : g.legacy === true && !busy ? `<p class="cap-outline-note">${esc(typeof g.legacy_text === "string" ? g.legacy_text : "")}</p>` : "";
  const readNote = g.layout && drawn && typeof g.read_text === "string" ? headNote(g.read_text, true) : "";
  const notes = headNote(progress, false, true) + noteFilesNoteHtml(d) + lines + readNote;
  return `<section class="cap-card cap-outline"><div class="cap-card-head">${meta ? meta.h2 : `<h2>${esc(CAP_NAMES.summaryTab)}</h2>`}</div>
    ${meta ? meta.extras : ""}${notes ? `<div class="cap-head-notes">${notes}</div>` : ""}${picture}${captureReanalyzeFootHtml(d)}</section>`;
}
function captureSummaryTabHtml(d, meta) {
  // MSG-ITEMS-01 (owner 2026-11-27): this tab is the outline card (and the shortened long text). What was
  // registered is the third tab's table, where each row now carries its own text.
  const long = d.long_summary
    ? `<section class="cap-card"><div class="cap-card-head"><h2>긴 글을 줄인 내용</h2><span class="cap-card-side">글이 길어 AI가 이렇게 줄여서 분석했어요</span></div>
        <p class="cap-text">${esc(d.long_summary)}</p></section>` : "";
  return captureOutlineCardHtml(d, meta) + long;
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
function captureRecordTabHtml(d, meta) {
  const items = Array.isArray(d.items) ? d.items : [];
  const old = d.decision_old
    ? `<div class="banner warn cap-ask" role="status"><span>7일이 지나 자동으로 다시 보내지 않아요. 지금 보낼지 골라 주세요.</span>
        <span class="cap-acts">${captureDecisionButton(d, "", "send", "보내기")}${captureDecisionButton(d, "", "skip", "보내지 않기")}</span></div>` : "";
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
  const registered = `<section class="cap-card"><div class="cap-card-head">${meta ? meta.h2 : `<h2>${esc(CAP_NAMES.itemsCard)}</h2>`}<span class="badge n">${items.length}건</span><span class="cap-card-acts">${captureReregisterHtml(d)}</span></div>
      ${meta ? meta.extras + old : ""}${noteRegisterNotesHtml(d, items)}${items.length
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
  return (meta ? "" : old) + registered + attached + captureDriveCardHtml(d) + history;
}
function captureWindowBodyHtml() {
  const detail = S.capDetail;
  if (!detail || detail.phase === "loading") return `<p class="sub fill-center">메시지를 불러오는 중이에요…</p>`;
  if (detail.phase === "missing") return `<p class="sub fill-center">이 메시지의 기록을 찾지 못했어요. 창을 닫고 목록에서 다시 골라 주세요.</p>`;
  if (detail.phase !== "ready" || !detail.data) return `<p class="sub fill-center">이 메시지의 기록을 읽지 못했어요. 창을 닫고 줄을 다시 눌러 주세요.</p>`;
  const d = detail.data;
  const tab = CAP_TABS.some(([key]) => key === detail.tab) ? detail.tab : "original";
  const meta = captureMetaParts(d);
  return tab === "summary" ? captureSummaryTabHtml(d, meta) : tab === "record" ? captureRecordTabHtml(d, meta) : captureOriginalTabHtml(d, meta);
}
function renderCaptureWindow() {
  // REG-DETAIL-POPUP-01: a background repaint keeps the open text window and where its text was scrolled to.
  const prevView = document.querySelector(".cap-view-body");
  const prevViewScroll = prevView ? prevView.scrollTop : 0;
  const hadFocus = Boolean(document.activeElement && document.activeElement.closest && document.activeElement.closest(".cap-view"));
  paintPane();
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
  "cap-open": (el) => { openCaptureDetail(String(el.dataset.sourceHash || ""), String(el.dataset.when || "")); return false; },
  // NOTE-MERGE-01. A press on the box or its cell ends here, so it never opens the note. The pick itself is
  // taken from the box's change event below.
  "cap-pick-area": () => {},
  "cap-merge": async () => {
    const hashes = [...S.capPicks];
    if (hashes.length < 2) { showToast(MERGE_NEED); return; }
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
    setView(tab);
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
root().addEventListener("change", (event) => {
  const box = event.target;
  if (!box || !box.matches || !box.matches(".mg-ck input[type=checkbox]")) return;
  const hash = String(box.dataset.sourceHash || "");
  if (!hash) return;
  if (box.checked) S.capPicks.add(hash); else S.capPicks.delete(hash);
  const line = box.closest(".nt-row");
  if (line) line.classList.toggle("picked", box.checked);
  syncMergeButton();
});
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

/* ---------- the 도우미 window: its views, the list at the right edge, [더보기] (stage 3) ---------- */
// MENU-LEFT-01: the big title is the full name of the menu row; the three views are the old tabs of the note window.
const NOTE_VIEWS = { original: "메시지 원문", summary: CAP_NAMES.summaryTab, record: "등록내역 Calendar · Tasks" };
function setView(view) {
  if (!NOTE_VIEWS[view] || (S.view === view && S.painted)) return;
  S.view = view;
  if (S.capDetail) { S.capDetail.tab = view; S.capDetail.itemView = null; }
  S.moreOpen = null;
  render();
  const pane = root().querySelector(".nt-note");
  if (pane) pane.scrollTop = 0;
}
function applyCapturePage(data) {
  S.caps = Array.isArray(data?.items) ? data.items : [];
  S.capsPage = Number(data?.page || 1);
  S.capsTotalPages = Number(data?.total_pages || 0);
  S.capsTotal = Number(data?.total || S.caps.length);
  S.capsError = false;
  // NOTE-SYNC-01: the pass that brings the notes of another PC is going; a box the server read refused is unticked.
  S.capsRestore = data?.restore?.state === "running";
  S.caps.forEach((row) => { if (row && row.pick_off) S.capPicks.delete(String(row.source_hash || "")); });
}
// One read of a page of the list at a time; a read asked meanwhile is made after it (the newest page asked).
async function loadCapturePage(page, options = {}) {
  if (S.capsLoading) { S.capsAgain = { page, options }; return; }
  S.capsLoading = true;
  try {
    applyCapturePage(await call("capture_board_page", page, CAP_PAGE_SIZE));
    if (options.markFresh) S.freshWhen = S.caps.length ? S.caps[0].when : "";
    // Nothing chosen yet: the newest note of the page is shown, so the middle is never empty when there is a note.
    if (!S.capDetail && S.caps.length && !options.keepEmpty) {
      openCaptureDetail(String(S.caps[0].source_hash || ""), String(S.caps[0].when || ""));
    }
  } catch (error) {
    if (host.ended(error)) return;
    if (!options.quiet && S.caps === null) {
      S.caps = []; S.capsPage = 1; S.capsTotalPages = 0; S.capsTotal = 0; S.capsError = true;
    }
  } finally {
    S.capsLoading = false;
    render();
    const again = S.capsAgain;
    S.capsAgain = null;
    if (again) loadCapturePage(again.page, again.options);
  }
}
const MORE_DOTS = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>';
/* MORE-MENU-01: the same [더보기] as 출결관리 (attendance.js MoreMenu, the same classes and look). An item that cannot be
   used now stays, grey, and says why on hover and on press (a toast, HINT-TOAST-01). Items run the actions they ran
   as buttons. items: { label, action, data, why, hint, line, danger } */
function moreHtml(key, items) {
  const open = S.moreOpen === key;
  const item = (it) => `${it.line ? '<span class="att-msep" role="separator"></span>' : ""}<button type="button" role="menuitem" class="att-mi${it.danger ? " att-mi-danger" : ""}" data-action="${it.action}"${it.data || ""}${
    it.why ? ` aria-disabled="true" data-why="${esc(it.why)}" title="${esc(it.why)}"` : it.hint ? ` title="${esc(it.hint)}"` : ""}>${esc(it.label)}</button>`;
  return `<span class="att-mwrap"><button type="button" class="att-more" data-action="more-toggle" data-more="${key}" aria-haspopup="menu" aria-expanded="${open}" aria-label="더보기" title="더보기">${MORE_DOTS}</button>${
    open ? `<span class="att-mmenu" role="menu">${items.map(item).join("")}</span>` : ""}</span>`;
}
// The title row's [더보기]: the buttons the note window had on its title line and card heads, by view (MSG-TAB-BUTTONS-01 replaced).
function titleItems() {
  const detail = S.capDetail && S.capDetail.phase === "ready" ? S.capDetail : null;
  const d = detail ? detail.data : null;
  const off = d ? "" : S.capDetail ? "쪽지를 불러온 뒤에 쓸 수 있어요." : "오른쪽 목록에서 쪽지를 골라 주세요.";
  const print = (part, label, saved, why) => ({ label, action: "cap-print", data: ` data-part="${part}"`, why: off || (saved ? "" : why) });
  if (S.view === "summary") {
    return [d ? captureReanalyzeItem(d) : { label: "다시 분석", action: "cap-reanalyze", why: off },
      print("summary", CAP_NAMES.summaryPrint, Boolean(d?.print?.summary), "아직 인쇄할 요약정리가 없어요.")];
  }
  if (S.view === "record") {
    return [{ label: "못 한 등록만 다시 보내기", action: "cap-retry",
      data: d ? ` data-source-hash="${esc(d.source_hash || "")}" data-when="${esc(d.when || "")}"` : "",
      why: off || (d.retry?.available ? "" : "지금은 다시 보낼 등록이 없어요.") }];
  }
  return [print("original", CAP_NAMES.originalPrint, Boolean(d?.print?.original), "이 쪽지는 원문이 저장되지 않았어요.")];
}
// LIST-PAGE-01: ten rows a page; the numbers are buttons, 「이전」·「다음」 plain words (the classes of 출결관리's pager).
function listPagerHtml() {
  const total = S.capsTotalPages || 0;
  if (total <= 1) return "";
  const current = Math.min(Math.max(1, S.capsPage || 1), total);
  const pages = capturePageNumbers(current, total);
  const word = (label, to) => `<button type="button" class="att-pgt" data-action="cap-page" data-page="${to}"${to < 1 || to > total ? ' aria-disabled="true"' : ""}>${label}</button>`;
  const numbers = pages.map((page, index) => `${index && page - pages[index - 1] > 1 ? '<span class="cap-page-gap">…</span>' : ""}<button type="button" class="att-pgn${page === current ? " current" : ""}" data-action="cap-page" data-page="${page}"${page === current ? ' aria-current="page"' : ""} aria-label="${page}쪽">${page}</button>`).join("");
  return `<nav class="cap-pages att-pages" aria-label="${esc(CAP_NAMES.list)} 쪽">${word("이전", current - 1)}${numbers}${word("다음", current + 1)}</nav>`;
}
// One row: the tick box of NOTE-MERGE-01, then the status chip and the title, under them 발신자(시각) · 수신자 · 첨부.
function listRowHtml(row) {
  const hash = String(row.source_hash || "");
  const on = Boolean(hash) && S.capPicks.has(hash);
  const chosen = Boolean(hash) && S.capDetail?.sourceHash === hash;
  const fresh = S.freshWhen && row.when === S.freshWhen ? '<span class="badge b">방금</span>' : "";
  const pick = row.pickable ? "" : ` disabled title="${esc(row.pick_off_text || "원문이 저장되지 않은 기록은 통합할 수 없어요")}"`;
  const sub = [row.sender || "—", row.recipients || "—", row.attachments || ""].filter(Boolean).join(" · ");
  return `<div class="nt-row${chosen ? " sel" : ""}${on ? " picked" : ""}" data-action="cap-open" data-source-hash="${esc(hash)}" data-when="${esc(row.when || "")}">
    <label class="mg-ck" data-action="cap-pick-area"><input type="checkbox" data-source-hash="${esc(hash)}"${on ? " checked" : ""}${pick} aria-label="통합할 쪽지로 고르기"></label>
    <button type="button" class="nt-rowbtn"${chosen ? ' aria-current="true"' : ""}><span class="l1">${captureChip(row.status)}<b title="${esc(row.preview || "")}">${esc(row.preview || "")}</b>${fresh}</span>
    <span class="l2" title="${esc(sub)}">${esc(sub)}</span></button></div>`;
}
function listHtml() {
  let rows;
  if (S.caps === null) rows = '<p class="nt-empty" role="status">기록을 불러오는 중이에요…</p>';
  else if (!S.caps.length) {
    rows = S.capsError ? '<p class="nt-empty">기록을 불러오지 못했어요. 창을 닫고 다시 열어 주세요.</p>'
      : '<p class="nt-empty">아직 처리한 메시지가 없어요 — Brity 메시지에서 단축키를 눌러 보세요.</p>';
  } else rows = S.caps.map(listRowHtml).join("");
  // LEFT-MENU-02 (owner 2026-12-09): the list's [더보{기}] held one item and stood next to the title row's, so two ⋮ in a row:
  // a plain grey [관련 메시지 통합] instead (owner 2026-12-09 「관련 메시지 통합으로 하자」). Off-looking under two picks; a press then says why (HINT-TOAST-01).
  const off = S.capPicks.size < 2;
  const merge = `<button type="button" class="btn-tonal nt-merge" data-action="cap-merge" aria-disabled="${off ? "true" : "false"}"${off ? ` title="${esc(MERGE_NEED)}"` : ""}>관련 메시지 통합</button>`;
  return `<div class="nt-listhead"><span class="ds"><span class="nt-lt">쪽지 목록</span>${S.caps === null ? "" : ` ${Number(S.capsTotal || 0)}건`}</span>
      <span class="nt-selcnt">${S.capPicks.size ? `${S.capPicks.size}개 선택` : ""}</span>${merge}</div>${
      S.capsRestore ? `<div class="banner muted cap-restoring" role="status"><span>${esc(NOTE_TEXT.NOTES_RESTORING_LINE)}</span></div>` : ""}
    <div class="nt-rows">${rows}</div>${listPagerHtml()}`;
}
function noteBodyHtml() {
  if (S.capDetail) return captureWindowBodyHtml();
  if (S.caps === null) return '<p class="sub fill-center">메시지를 불러오는 중이에요…</p>';
  return S.caps.length ? '<p class="sub fill-center">오른쪽 목록에서 쪽지를 골라 주세요.</p>' : "";
}
function paintPane() {
  const el = root();
  if (!el) return;
  const note = el.querySelector(".nt-note");
  const noteScroll = note ? note.scrollTop : 0;
  const focusKey = document.activeElement && el.contains(document.activeElement) ? document.activeElement.dataset?.more : "";
  S.painted = true;
  const band = S.banner ? `<div class="att-band att-${S.banner.kind === "warn" ? "warn" : "muted"}" role="status"><span>${esc(S.banner.text)}</span><span class="att-spacer"></span>
      <button type="button" class="att-ic-btn" data-action="banner-close" aria-label="안내 닫기">✕</button></div>` : "";
  el.innerHTML = `<div class="att-head nt-head"><h2 class="att-title">${esc(NOTE_VIEWS[S.view] || NOTE_VIEWS.original)}${S.view === "summary" || S.view === "record" ? ' <span class="att-ai" title="AI 기능">AI</span>' : ""}</h2><span class="att-save"></span>${moreHtml("title", titleItems())}</div>${band}
    <div class="nt-split"><div class="nt-note">${noteBodyHtml()}</div><aside class="nt-list" aria-label="${esc(CAP_NAMES.list)}">${listHtml()}</aside></div>
    ${mergeDialogHtml()}${captureItemViewHtml()}${S.toast ? `<div class="att-toast nt-toast" role="status"><span>${esc(S.toast)}</span></div>` : ""}`;
  const next = el.querySelector(".nt-note");
  if (next && noteScroll) next.scrollTop = noteScroll;
  if (focusKey) { const again = el.querySelector(`.att-more[data-more="${focusKey}"]`); if (again) again.focus(); }
  if (S.moreOpen) { const first = el.querySelector(".att-mmenu .att-mi"); if (first) first.focus(); }
}
function render() { renderCaptureWindow(); }
async function busyWrap(el, fn) {
  const hasBusyText = Boolean(el.dataset.busyText);
  const original = hasBusyText ? el.textContent : "";
  el.disabled = true;
  if (hasBusyText) el.textContent = el.dataset.busyText;
  try { await fn(el); }
  catch (error) { if (!host.ended(error)) { console.error(error); showProblemIssue(error); } }
  finally { el.disabled = false; if (hasBusyText) el.textContent = original; }
}
bindActions({
  "link-open": (el) => call("open_url", String(el.dataset.url || "")),
  "banner-close": () => { S.banner = null; render(); },
});
root().addEventListener("click", (event) => {
  const el = event.target.closest("[data-action]");
  if (!el || !root().contains(el)) { if (S.moreOpen) { S.moreOpen = null; render(); } return; }
  const name = el.dataset.action;
  if (name === "more-toggle") { S.moreOpen = S.moreOpen === el.dataset.more ? null : el.dataset.more; render(); return; }
  if (S.moreOpen && name !== "cap-pick-area") { S.moreOpen = null; render(); }
  if (el.getAttribute("aria-disabled") === "true") { if (el.dataset.why) showToast(el.dataset.why); return; }
  const fn = actions[name];
  if (fn) busyWrap(el, fn);
});
document.addEventListener("mousedown", (event) => {
  if (S.moreOpen && !(event.target.closest && event.target.closest(".att-mwrap"))) { S.moreOpen = null; render(); }
}, true);
// REG-DETAIL-POPUP-01: Enter or Space on a focused block of the 등록내역 list opens its text window.
root().addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  const block = event.target;
  if (!block || !block.classList || !block.classList.contains("cap-block-open")) return;
  event.preventDefault();
  busyWrap(block, actions["cap-item-view"]);
});
// Esc: the open menu, then the text window ([닫기]), then the 통합 confirm ([취소]). The window itself is not closed by Esc.
function escape() {
  if (S.moreOpen) { const key = S.moreOpen; S.moreOpen = null; render(); const b = root().querySelector(`.att-more[data-more="${key}"]`); if (b) b.focus(); return true; }
  if (S.capDetail && S.capDetail.itemView) { closeCaptureItemView(); return true; }
  if (S.mergeAsk) { S.mergeAsk = null; render(); return true; }
  return false;
}

S.mode = "message";
S.view = NOTE_VIEWS[S.view] ? S.view : "original";
if (!(S.capPicks instanceof Set)) S.capPicks = new Set();
if (S.caps === undefined) S.caps = null;
return {
  views: NOTE_VIEWS,
  // where: { tab, note: { sourceHash, when } }. A note named by Home is shown; otherwise the newest of page 1.
  start(where) {
    if (where && NOTE_VIEWS[where.tab]) S.view = where.tab;
    render();
    const note = where && where.note;
    if (note && note.sourceHash) openCaptureDetail(String(note.sourceHash), String(note.when || ""));
    return loadCapturePage(1, { keepEmpty: Boolean(note && note.sourceHash) });
  },
  open(where) {
    if (where && NOTE_VIEWS[where.tab]) setView(where.tab);
    const note = where && where.note;
    if (note && note.sourceHash) openCaptureDetail(String(note.sourceHash), String(note.when || ""));
  },
  setView,
  current: () => S.view,
  // Home's poll saw the helper change captures.jsonl (BOARD-STAMP-01) or finish a note: the list and the note are read again.
  notesChanged(finished) { if (S.painted) reloadCaptureViews(S.capsPage || 1, Boolean(finished)); },
  escape,
  busy: () => Boolean(S.mergeAsk || (S.capDetail && S.capDetail.itemView)),
};
}

window.TMNotes = { create };
})();
