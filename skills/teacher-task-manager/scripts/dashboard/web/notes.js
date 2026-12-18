/* WIN-TOOL-01 · 도우미 (owner 2026-12-08, stage 3): the notes of 「경기도교육청 Brity messenger 도우미」.
   One script, loaded by the 도우미 window (notes-window.html) only. Home (index.html) has no notes list since
   HOME-CARDS-01 (owner 2026-12-08, UI stage 4); its card opens this window.

   - The names, the status chip, the page numbers and NOTE_TEXT are at the top.
   - `create(host)` is the board of every note (NOTE-BOARD-01, owner 2026-12-17: nine one-line columns, a press on a
     column name orders every note by it, a search box), the popup of the note a row opens with its three screens
     (원문 · 요약정리 · 등록내역), its prints and [통합]. The 도우미 window is its only user and has no left menu. The
     code from `NOTE-MERGE-01` down to `cap-note-check` moved here from app.js unchanged except where it drew Home's
     overlay; it reads its own state `S` (host.state), never Home's.

   Kept exactly (BOARD-01, R17, C6, C7, C8): reading a note calls no AI and no server; every text from a message goes
   through esc(); [다시 분석], [AI로 처음부터 다시 등록], [통합] and their gates (NOTE-ANYPC-01) are the bridge's; the
   registration rows have no buttons (REG-DUPKEY-01); links open through open_url (LINK-ACCOUNT-01). */
(function () {
  "use strict";
  const { esc, badge } = window.TMWire;
  const { outlineHtml, outlinePrintCss, OUTLINE_CSS } = window.TMOutline;
  /* TABLET-PC-PAGES-02 (owner 2026-12-17 「태블릿 도우미랑 시간표도 PC 화면으로 만들어」): this board is also shown on a tablet's
     browser page (public/teacher/tablet.js puts this file on the page; window.TMWeb is set there and does not exist in the
     Windows app, where nothing below is different). There the notes come from the records the school PC put in Google
     Drive (tablet.js answers capture_board_page and capture_detail from the phone's two reads). What only the school PC
     can do stays where it is, grey with 「PC 전용」, and a press says WEB.pcOnly: 통합 and its tick boxes, 다시 분석, AI로
     처음부터 다시 등록, 못 한 등록만 다시 보내기, the two prints. An attachment opens its Google Drive copy. The page's content
     policy takes no inline style, so a style is written as data-css and set on the element after the markup is in the page. */
  const WEB = window.TMWeb || null;
  const PC_TAG = '<span class="att-pc-tag">PC 전용</span>';
  const cssAttr = (css) => (WEB ? ` data-css="${css}"` : ` style="${css}"`);
  const applyCss = (el) => {
    if (!WEB || !el) return;
    el.querySelectorAll("[data-css]").forEach((node) => {
      node.getAttribute("data-css").split(";").forEach((one) => { const at = one.indexOf(":"); if (at > 0) node.style.setProperty(one.slice(0, at).trim(), one.slice(at + 1).trim()); });
      node.removeAttribute("data-css");
    });
  };
  const HOME_SVG = '<svg class="ic small" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11 12 3l9 8"/><path d="M5.5 9.5V20h13V9.5"/><path d="M10 20v-6h4v6"/></svg>';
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
/* NOTE-BOARD-01 (owner 2026-12-17 「아홉 칸으로」, 「상단에 상태., 제목, 보낸사람... 이걸 클릭하면 SORT가 되게 해줘」): the board's
   columns after the tick box, [sort key of capture_view.BOARD_SORTS, name]. A first press on a name orders by it in the
   column's first direction (BOARD_FIRST_DOWN: times newest first, 첨부 most first; the others ascending), a second press
   turns it round. The order is made by the bridge over every note, never over the ten rows on screen. */
const BOARD_COLS = [["status", "상태"], ["title", "제목"], ["sender", "보낸 사람"], ["org", "소속"], ["sent", "보낸 시각"],
  ["to", "받는 사람"], ["files", "첨부"], ["when", "처리한 시각"]];
const BOARD_FIRST_DOWN = { sent: true, files: true, when: true };
const BOARD_SEARCH = "제목·보낸 사람·소속 찾기";
const VIEW_ICONS = {
  original: '<path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7Z"/><path d="M14 2v5h5"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="13" y2="17"/>',
  summary: '<rect x="4" y="3" width="16" height="18" rx="2"/><line x1="8" y1="8" x2="16" y2="8"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="8" y1="16" x2="12" y2="16"/>',
  record: '<rect x="3" y="4" width="18" height="17" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="12" y1="13" x2="12" y2="18"/><line x1="9.5" y1="15.5" x2="14.5" y2="15.5"/>',
};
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
   Korean of account sync string catalog (2026-12-06), by ID. */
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
/* NOTE-MERGE-01 (owner 2026-12-02 쪽지 통합): a tick box leads every row and [통합] sits in the board's head row
   (NOTE-BOARD-01). The box is its own control (ticking never opens the note); the rest of the row is one button
   that opens the note, as before. The picks are kept by source_hash, so they stay when the page changes.
   [통합] is always drawn: off with fewer than two picks. It asks Python for the plan (the notes in sending
   order, or why they cannot be merged), shows the confirm window, and only then asks for the merge; the helper
   removes what the picked notes registered and registers the merged note (capture_merge). */
const MERGE_SAY = "선생님이 서로 연관된다고 판단한 여러 쪽지의 내용을 통합할 때 사용하는 기능입니다. 이미 Google Calendar나 Tasks에 등록한 내용은 삭제되고 통합한 내용을 새롭게 등록합니다.";
const MERGE_NEED = "쪽지를 2개 이상 골라 주세요.";
function mergeNo(no) { return `<span class="mg-no">${esc(no)}</span>`; }
// Update both the visible explanation and the button without moving focus off the checkbox.
function syncMergeButton() {
  const button = root().querySelector(".nt-merge");
  const hint = root().querySelector(".nt-selcnt");
  if (!button || !hint) return;
  // TABLET-PC-PAGES-02: 통합 is the school PC's (its helper removes and registers); on a tablet the button stays, grey.
  if (WEB) { hint.textContent = ""; button.setAttribute("aria-disabled", "true"); button.dataset.why = button.title = WEB.pcOnly; return; }
  const count = S.capPicks.size;
  const available = !S.capsError && S.caps?.length > 0;
  const why = available && count < 2 ? MERGE_NEED : "";
  hint.textContent = available ? `${count}개 선택${why ? " · " + why : ""}` : "";
  button.setAttribute("aria-disabled", String(!available || count < 2));
  button.dataset.why = button.title = why;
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
/* 쪽지 팝업 — 게시판의 줄 하나를 눌렀을 때 게시판 위에 뜨는 창 (S.capDetail이 있는 동안). 읽기만 하는 창이라
   닫을 때 저장할 것이 없다. 늦게 온 응답은 capDetailRequest로 버린다. */
let capDetailRequest = 0;
let capDetailOpenedAt = 0;
// NOTE-BOARD-01: a row press opens that note's popup on 메시지 원문 (view); a jump from Home names its own screen.
function openCaptureDetail(sourceHash, when, view) {
  if (!sourceHash) return undefined;
  stopOutlineWatch();
  stopReregisterWatch();
  stopReanalyzeWatch();
  capDetailRequest += 1;
  if (NOTE_VIEWS[view]) S.view = view;
  // Until the note is read the popup's head says what the row said.
  const row = (S.caps || []).find((one) => one && String(one.source_hash || "") === sourceHash);
  S.capDetail = { sourceHash, when, tab: S.view, phase: "loading", data: null, title: row ? String(row.preview || "") : "", status: row ? row.status : null };
  capDetailOpenedAt = Date.now();
  S.banner = null;
  S.moreOpen = null;
  render();
  const pane = root().querySelector(".nt-note");
  if (pane) pane.scrollTop = 0;
  const first = root().querySelector(".nt-pmenu .att-on");
  if (first) first.focus({ preventScroll: true });
  popupShown();
  return loadCaptureDetail();
}
// [✕], Esc or a press on the dark part: the popup goes, the board keeps its page, order, search and scroll place.
// A run started from the popup goes on (the helper's); only the watching of it ends.
function closePopup() {
  const detail = S.capDetail;
  if (!detail) return;
  stopOutlineWatch();
  stopReregisterWatch();
  stopReanalyzeWatch();
  capDetailRequest += 1;
  S.capDetail = null;
  S.moreOpen = null;
  S.banner = null;
  render();
  popupShown();
  const back = root().querySelector(`.nb-row[data-source-hash="${detail.sourceHash}"] .nb-ttl`);
  if (back) back.focus({ preventScroll: true });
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
      if (S.capDetail !== detail) return;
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
  const fine = !busy && (d.status?.tone === "g" || ["등록할 것 없음", "등록 꺼 둠", "AI 없이 저장", "보내지 않음", "미리보기"].includes(d.status?.label));
  const tone = { warn: "warn", bad: "error" }[d.lead?.tone] || "muted";
  const lead = d.lead?.text && !busy ? `<div class="banner ${tone} cap-lead" role="status"><span>${esc(d.lead.text)}</span></div>` : "";
  // A reason of the other-PC gate (reason_code) is said once, on the 등록내역 card under its heading.
  const why = busy ? String(r.progress_text || "") : (r.available || r.reason_code ? "" : String(r.reason || ""));
  // (TABLET-PC-PAGES-02: a record of an older PC tells no status; then no chip is drawn.)
  const status = fine || (WEB && !d.status?.label) ? "" : `<div class="cap-meta">${captureChip(d.status)}${why ? `<span class="cap-rereg-why"${busy ? ' role="status"' : ""}>${esc(why)}</span>` : ""}</div>`;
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
  // NOTE-BOARD-01 (2026-12-17): the note's title is the head of its popup, so the first card's heading is the screen's
  // own name again (it is said nowhere else now); the lines stay under it.
  const name = { original: "메시지 원문", summary: CAP_NAMES.summaryTab, record: CAP_NAMES.itemsCard }[S.view] || "메시지 원문";
  return { h2: `<h2>${esc(name)}</h2>`, extras: `${origins}${noteSyncLinesHtml(d)}${status}${lead}` };
}
// The lines under the title as a card of their own: only for a view whose first card cannot carry them (a merged
// note's 원문, a 원문 not saved). Nothing when there is no line.
function captureMetaHtml(d) {
  const meta = captureMetaParts(d);
  return meta.extras ? `<section class="cap-card nt-headcard">${meta.extras}</section>` : "";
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
  if (WEB) return `<button type="button" class="btn-tonal att-btn-ai-tonal nt-pc" data-action="cap-reregister" aria-disabled="true" data-why="${esc(WEB.pcOnly)}" title="${esc(WEB.pcOnly)}">AI로 처음부터 다시 등록${PC_TAG}</button>`;
  return `<button type="button" class="btn-tonal att-btn-ai-tonal" data-action="cap-reregister" title="${esc(hint)}"${r.available && !busy && open ? "" : " disabled"}>AI로 처음부터 다시 등록</button>`;
}
// NOTE-BOARD-01: the same action as an item of the popup's [더보기], off with the same reason as the button.
function captureReregisterItem(d) {
  const r = d.reregister || {};
  const busy = r.state === "queued" || r.state === "running";
  const gate = noteGate(d);
  const open = gate.state === "here" || gate.state === "ok";
  const why = busy ? String(r.progress_text || "") : !r.available ? String(r.reason || "") : open ? "" : gate.text;
  return { label: "AI로 처음부터 다시 등록", action: "cap-reregister", why,
    hint: why ? "" : "Brity로 돌아가지 않고 저장한 원문과 첨부파일로 다시 분석해 등록해요" };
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
  // TABLET-PC-PAGES-02: a record that names no folder draws no card (「아직 없음」 is what this PC's own sync found).
  if (WEB && !d.drive_note) return "";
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
    loadCapturePage(S.capsPage || 1);   // the row behind the window changes too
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
    return `<button type="button" class="cap-link" data-action="link-open" data-url="${esc(run.href)}" title="${esc(run.href)}"${cssAttr(style)}>${esc(run.text)}</button>`;
  }
  return `<span${cssAttr(style)}>${esc(run.text)}</span>`;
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
    const ground = typeof cell.bg === "string" && /^#[0-9a-f]{6}$/.test(cell.bg) ? cssAttr(`background-color:${cell.bg}`) : "";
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
  return `<button type="button" class="cap-link cap-file-link" data-action="cap-file-open" data-name="${esc(name)}" title="${WEB ? "Google Drive에서 열기" : "이 컴퓨터에서 열기"}">${esc(name)}</button>`;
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
// SUMMARY-OUTLINE-02: the 요약정리 card is in shared/outline.js (PHONE-STAGES-01: the phone app draws it too).
(() => {
  // (TABLET-PC-PAGES-02: the tablet page has these rules as a file, shared/outline.css.)
  if (WEB || typeof document === "undefined" || !document.head || document.getElementById("ol-style")) return;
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
  const drawn = g.layout ? outlineHtml(g.layout, false, g.meta, { fileLink: captureFileLinkHtml }) : "";
  const short = g.short === true;
  // While a run goes on, one grey line says so (and which send it is waiting for, OUTLINE-RETRY-01).
  // AI-SHOWN-01 (owner 2026-12-02): the AI and model this run sends to, at the head of the same grey line.
  const aiShown = busy && typeof run.ai_label === "string" && run.ai_label ? `${run.ai_label} · ` : "";
  // OUTLINE-WRITE-01: the step the run is really at (요소·쓰기 / 검수 / 고쳐 쓰기), as the job wrote it; "정리하는 중" when not known.
  const stageShown = busy && typeof run.stage_text === "string" && run.stage_text ? run.stage_text : "정리하는 중";
  const progress = busy ? `${aiShown}${stageShown}… ${typeof run.wait_text === "string" && run.wait_text ? run.wait_text : "이 창을 닫아도 계속 정리해요."}` : "";
  const blocked = !g.has_source ? "이 기록은 메시지 원문이 저장되지 않아 내용 요약정리를 만들 수 없어요."
    // OWN-AI-ONLY-01 (owner 2026-12-16): no API key on this PC (g.free_path) means no AI is connected; AI 연결 takes one.
    // The free path draws no model row on that screen (A4), so that line names no screen step (C11).
    : g.key_missing ? (g.free_path ? "AI가 연결되지 않았어요. [기본 설정 → AI 연결]에서 연결하면 쓸 수 있어요." : "[기본 설정 → AI 연결]에서 API 키를 넣어 주세요.")
    : !g.ready ? (g.free_path ? "내용 요약정리에 쓸 AI 모델이 아직 준비되지 않았어요." : "[기본 설정 → AI 연결]에서 내용 요약정리에 쓸 AI 모델을 골라 주세요.") : "";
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
        <table class="cap-table cap-files"><thead><tr><th>${esc(WEB ? "첨부파일" : CAP_NAMES.fileColumn)}</th><th></th></tr></thead>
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
  const drawn = g.layout ? outlineHtml(g.layout, true, g.meta, { fileLink: captureFileLinkHtml }) : "";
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
    loadCapturePage(page, { markFresh }),
  ]);
}
bindActions({
  "cap-list-retry": () => loadCapturePage(S.capsFailedPage || 1, { keepEmpty: true }),
  "cap-page": (el) => {
    const page = Number(el.dataset.page || 1);
    if (page >= 1 && page <= S.capsTotalPages && page !== S.capsPage) loadCapturePage(page);
  },
  "cap-open": (el) => { openCaptureDetail(String(el.dataset.sourceHash || ""), String(el.dataset.when || ""), "original"); return false; },
  "pop-close": () => { closePopup(); return false; },
  // NOTE-BOARD-01: a press on a column name. The same column again turns the order round; the list goes to page 1.
  "cap-sort": (el) => {
    const column = String(el.dataset.col || "");
    if (!BOARD_COLS.some(([key]) => key === column)) return;
    S.sort = S.sort.column === column ? { column, descending: !S.sort.descending } : { column, descending: Boolean(BOARD_FIRST_DOWN[column]) };
    render();
    loadCapturePage(1);
  },
  // NOTE-MERGE-01. A press on the box or its cell ends here, so it never opens the note. The pick itself is
  // taken from the box's change event below.
  "cap-pick-area": () => {},
  "cap-merge": async () => {
    const hashes = [...S.capPicks];
    if (hashes.length < 2) { showToast(MERGE_NEED); return; }
    const plan = await call("capture_merge_plan", hashes);
    if (!plan || !plan.ok) {
      setBanner("warn", (plan && plan.reason) || "통합할 쪽지를 확인하지 못했어요. 원인은 아직 확인하지 못했어요.");
      if (plan && plan.reason_code) loadCapturePage(S.capsPage || 1);   // the refused row's box goes off with its reason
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
    if (result && result.code) loadCapturePage(S.capsPage || 1);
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
  const line = box.closest(".nb-row");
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
  if (WEB) return "";   // TABLET-PC-PAGES-02: the read of the server behind ↻ is the school PC's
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

/* ---------- the 도우미 window: the board, the popup of a note, [더보기] (NOTE-BOARD-01) ---------- */
// The three screens of the popup (the old tabs of the note window, then the rows of the left menu that is gone).
const NOTE_VIEWS = { original: "메시지 원문", summary: CAP_NAMES.summaryTab, record: "등록내역 Calendar · Tasks" };
const AI_VIEWS = ["summary", "record"];
// The frame hears which screen of the popup is shown ("" when no popup is open): its introduction popups follow it.
const popupShown = () => { if (typeof host.popupView === "function") host.popupView(S.capDetail ? S.view : ""); };
// SUMMARY-LIST-SHORT-01's own list of the 요약정리 screen is gone with the left menu (후속 요구로 대체: NOTE-BOARD-01): there
// is one board of every note, and the 요약정리 screen of a short note says so in its card.
function setView(view) {
  if (!NOTE_VIEWS[view] || S.view === view) return;
  S.view = view;
  if (S.capDetail) { S.capDetail.tab = view; S.capDetail.itemView = null; }
  S.moreOpen = null;
  render();
  const pane = root().querySelector(".nt-note");
  if (pane) pane.scrollTop = 0;
  popupShown();
}
function applyCapturePage(data) {
  // An unreadable response cannot establish that there are zero notes.
  if (!Array.isArray(data?.items) || data.items.some(row => !row || typeof row !== "object") || !Number.isSafeInteger(data.total) ||
      data.total < data.items.length || (data.total > 0 && !data.items.length)) {
    throw new Error("Invalid capture board page");
  }
  S.caps = data.items;
  S.capsPage = Number(data?.page || 1);
  S.capsTotalPages = Number(data?.total_pages || 0);
  S.capsTotal = data.total;
  S.capsError = false;
  S.capsFailedPage = null;
  // NOTE-SYNC-01: the pass that brings the notes of another PC is going; a box the server read refused is unticked.
  S.capsRestore = data?.restore?.state === "running";
  S.capsSay = WEB && Array.isArray(data.say) ? data.say.map(String) : [];
  S.capsEmpty = WEB && typeof data.empty_text === "string" ? data.empty_text : "";
  S.caps.forEach((row) => { if (row && row.pick_off) S.capPicks.delete(String(row.source_hash || "")); });
}
// What a read of the board was asked for: an answer for another order or search is not drawn.
const boardAsk = () => `${S.sort.column}|${S.sort.descending}|${S.query}`;
// One read of a page of the list at a time; a read asked meanwhile is made after it (the newest page asked).
async function loadCapturePage(page, options = {}) {
  if (S.capsLoading) { S.capsAgain = { page, options }; return; }
  S.capsLoading = true;
  if (S.capsError) render();
  const asked = boardAsk();
  try {
    const data = await call("capture_board_page", page, CAP_PAGE_SIZE, false, S.sort.column, S.sort.descending, S.query);
    if (asked !== boardAsk()) return;   // the order or the search changed meanwhile: that one is read next (capsAgain)
    applyCapturePage(data);
    // 「방금」 marks the newest note of all, wherever the chosen order puts it.
    const first = S.sort.column === "when" && S.sort.descending && !S.query && S.capsPage === 1 && S.caps.length ? S.caps[0].when : "";
    const newest = typeof data.newest_when === "string" ? data.newest_when : first;
    if (options.markFresh && newest) S.freshWhen = newest;
  } catch (error) {
    if (host.ended(error)) return;
    // Preserve the opened note and cross-page picks. A retry reads only the failed page.
    S.capsError = true;
    S.capsFailedPage = page;
    S.capsWhy = WEB ? String(error?.message || "") : "";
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
    it.why ? ` aria-disabled="true" data-why="${esc(it.why)}" title="${esc(it.why)}"` : it.hint ? ` title="${esc(it.hint)}"` : ""}>${esc(it.label)}${WEB && it.why === WEB.pcOnly ? PC_TAG : ""}</button>`;
  const at = open && S.moreAt ? ` att-mmenu-at"${cssAttr(`left:${S.moreAt.x}px;top:${S.moreAt.y}px`).slice(0, -1)}` : "";
  return `<span class="att-mwrap"><button type="button" class="att-more" data-action="more-toggle" data-more="${key}" aria-haspopup="menu" aria-expanded="${open}" aria-label="더보기" title="더보기">${MORE_DOTS}</button>${
    open ? `<span class="att-mmenu${at}" role="menu">${items.map(item).join("")}</span>` : ""}</span>`;
}
const NOTE_FIRST = "쪽지를 불러온 뒤에 쓸 수 있어요.";
// The [더보기] of the popup's head: the items the title row's [더보기] had, by screen (MSG-TAB-BUTTONS-01 replaced), and on
// 등록내역 also [AI로 처음부터 다시 등록] (NOTE-BOARD-01; its button stays on the card).
function titleItems() {
  // TABLET-PC-PAGES-02: every item of this menu is the school PC's work (its helper, its files, its printer).
  return WEB ? noteItems().map((it) => ({ label: it.label, action: it.action, data: it.data, line: it.line, why: WEB.pcOnly })) : noteItems();
}
function noteItems() {
  const detail = S.capDetail && S.capDetail.phase === "ready" ? S.capDetail : null;
  const d = detail ? detail.data : null;
  const off = d ? "" : NOTE_FIRST;
  const print = (part, label, saved, why) => ({ label, action: "cap-print", data: ` data-part="${part}"`, why: off || (saved ? "" : why) });
  if (S.view === "summary") {
    return [d ? captureReanalyzeItem(d) : { label: "다시 분석", action: "cap-reanalyze", why: off },
      print("summary", CAP_NAMES.summaryPrint, Boolean(d?.print?.summary), "아직 인쇄할 요약정리가 없어요.")];
  }
  if (S.view === "record") {
    return [{ label: "못 한 등록만 다시 보내기", action: "cap-retry",
      data: d ? ` data-source-hash="${esc(d.source_hash || "")}" data-when="${esc(d.when || "")}"` : "",
      why: off || (d.retry?.available ? "" : "지금은 다시 보낼 등록이 없어요.") },
      d ? captureReregisterItem(d) : { label: "AI로 처음부터 다시 등록", action: "cap-reregister", why: off }];
  }
  return [print("original", CAP_NAMES.originalPrint, Boolean(d?.print?.original), "이 쪽지는 원문이 저장되지 않았어요.")];
}
// NOTE-BOARD-MENU-01 (owner 2026-12-17): the board's head has no [더보기]; the note actions are in the popup's [더보기] only.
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
/* NOTE-BOARD-01: one row of the board, nine cells, each one line (CSS: nowrap, cut with …) with its whole text as the
   tooltip. The tick box of NOTE-MERGE-01, the status chip, the title with its marks (통합 N before; 방금 · 다른 PC after),
   then what the Brity note itself tells (보낸 사람 · 소속 · 보낸 시각 · 받는 사람 · 첨부) and when the hotkey processed it.
   A value the record does not hold is —. The whole row opens the note's popup; the tick box cell never does. */
function boardCell(key, text) {
  const shown = String(text || "").trim();
  const value = shown && shown !== "—" ? shown : "";
  return `<td class="nb-c-${key}"${value ? ` title="${esc(value)}"` : ""}>${value ? esc(value) : "—"}</td>`;
}
function boardRowHtml(row) {
  const hash = String(row.source_hash || "");
  const on = Boolean(hash) && S.capPicks.has(hash);
  const fresh = S.freshWhen && row.when === S.freshWhen ? '<span class="badge b">방금</span>' : "";
  const merged = Number(row.merged) > 0 ? `<span class="badge b">통합 ${Number(row.merged)}</span>` : "";
  const other = row.origin === "other-pc" ? '<span class="badge b">다른 PC</span>' : "";
  const pick = row.pickable ? "" : ` disabled title="${esc(row.pick_off_text || "원문이 저장되지 않은 기록은 통합할 수 없어요")}"`;
  const title = String(row.preview || "");
  return `<tr class="nb-row${on ? " picked" : ""}" data-action="cap-open" data-source-hash="${esc(hash)}" data-when="${esc(row.when || "")}">
    <td class="nb-c-ck" data-action="cap-pick-area"><label class="mg-ck"><input type="checkbox" data-source-hash="${esc(hash)}"${on ? " checked" : ""}${pick} aria-label="통합할 쪽지로 고르기"></label></td>
    <td class="nb-c-status" title="${esc(row.status?.label || "")}">${WEB && !row.status?.label ? "—" : captureChip(row.status)}</td>
    <td class="nb-c-title"><div class="nb-tcell">${merged}<button type="button" class="nb-ttl" aria-haspopup="dialog" title="${esc(title)}">${esc(title)}</button>${fresh}${other}</div></td>
    ${boardCell("sender", row.sender_name)}${boardCell("org", row.org)}${boardCell("sent", row.sent_text)}${boardCell("to", row.to)}${boardCell("files", row.files_text)}${boardCell("when", row.done_text)}</tr>`;
}
function boardHeadHtml() {
  const cell = ([key, name]) => {
    const on = S.sort.column === key;
    return `<th scope="col" class="nb-c-${key}" aria-sort="${on ? (S.sort.descending ? "descending" : "ascending") : "none"}"><button type="button" class="nb-sort" data-action="cap-sort" data-col="${key}">${esc(name)}<span class="nb-so" aria-hidden="true">${on ? (S.sort.descending ? "▼" : "▲") : "⇅"}</span></button></th>`;
  };
  return `<thead><tr><th class="nb-c-ck" aria-hidden="true"></th>${BOARD_COLS.map(cell).join("")}</tr></thead>`;
}
function bandHtml() {
  return S.banner ? `<div class="att-band att-${S.banner.kind === "warn" ? "warn" : "muted"}" role="status"><span>${esc(S.banner.text)}</span><span class="att-spacer"></span>
      <button type="button" class="att-ic-btn" data-action="banner-close" aria-label="안내 닫기">✕</button></div>` : "";
}
function boardBodyHtml() {
  const ready = S.caps !== null && !S.capsError;
  let rows = "";
  let say = "";
  if (S.capsError && !S.capsLoading) {
    say = `<div class="nt-empty"><b role="status">${WEB && S.capsWhy ? esc(S.capsWhy) : "쪽지 목록을 읽지 못했어요."}</b><button type="button" class="btn-tonal nt-read-again" data-action="cap-list-retry">다시 읽기</button></div>`;
  } else if (!ready) say = '<p class="nt-empty" role="status">기록을 불러오는 중이에요…</p>';
  else if (!S.caps.length && !S.query) say = `<p class="nt-empty">${WEB && S.capsEmpty ? esc(S.capsEmpty) : "아직 처리한 메시지가 없어요 — Brity 메시지에서 단축키를 눌러 보세요."}</p>`;
  else rows = S.caps.map(boardRowHtml).join("");
  // A problem of a request made on the board is said over the board; one made in the popup, in the popup.
  return `${S.capDetail ? "" : bandHtml()}<div class="nt-selcnt" id="nt-merge-hint" role="status" aria-atomic="true"></div>${
      ready && S.capsRestore ? `<div class="banner muted cap-restoring" role="status"><span>${esc(NOTE_TEXT.NOTES_RESTORING_LINE)}</span></div>` : ""}${
      // TABLET-PC-PAGES-02: where a tablet's list comes from (and that it was cut), in the words of the phone's list.
      WEB && ready ? (S.capsSay || []).map((text) => `<div class="banner muted cap-restoring"><span>${esc(text)}</span></div>`).join("") : ""}
    <div class="nb-card"><div class="nb-scroll"><table class="nb-table" aria-label="${esc(CAP_NAMES.list)}">${boardHeadHtml()}<tbody>${rows}</tbody></table>${say}</div>${ready ? listPagerHtml() : ""}</div>`;
}
/* NOTE-BOARD-01: the popup of the note a row opened, over the board (dark behind it). Head: the status chip, the note's
   title, [더보기] and [✕]. Left: the three screens, 메시지 원문 first. Right: that screen, drawn by the renderers the note
   window had (captureWindowBodyHtml). Closed by [✕], Esc and a press on the dark part. */
function popupHtml() {
  const detail = S.capDetail;
  if (!detail) return "";
  const d = detail.phase === "ready" ? detail.data : null;
  const title = d ? String(d.preview || "") : String(detail.title || "");
  const status = d ? d.status : detail.status;
  const rows = CAP_TABS.map(([key, name]) => `<button type="button" class="att-menu-row${S.view === key ? " att-on" : ""}" data-action="cap-tab" data-tab="${key}"${S.view === key ? ' aria-current="page"' : ""}>
      <svg class="att-menu-ic" viewBox="0 0 24 24" aria-hidden="true">${VIEW_ICONS[key]}</svg><span class="att-menu-nm"><span class="att-menu-t">${esc(name)}</span><span class="att-menu-b" aria-hidden="true">${esc(name)}</span></span>${
      AI_VIEWS.includes(key) ? '<span class="att-ai" title="AI 기능">AI</span>' : ""}</button>`).join("");
  return `<div class="nt-pop-ov"><section class="nt-pop" role="dialog" aria-modal="true" aria-labelledby="nt-pop-title">
    <div class="nt-pop-head">${status?.label ? captureChip(status) : ""}<h2 id="nt-pop-title" title="${esc(title)}">${esc(title)}</h2>${moreHtml("title", titleItems())}<button type="button" class="nt-pop-x" data-action="pop-close" aria-label="닫기" title="닫기">✕</button></div>${bandHtml()}
    <div class="nt-pop-body"><nav class="nt-pmenu" aria-label="${esc(CAP_NAMES.listDetail)}">${rows}</nav><div class="nt-note">${captureWindowBodyHtml()}</div></div></section></div>`;
}
// The head row of the board is made once and stays: the search box keeps its letters, its caret and a Korean syllable
// that is still being typed while the rows under it are drawn again.
function ensureShell(el) {
  if (el.querySelector(":scope > .nt-board")) return;
  el.innerHTML = `<div class="nt-board"><div class="nb-head">${
      // TABLET-PC-PAGES-02: the board has no left menu, so on a tablet the way back to Home is here.
      WEB && typeof host.home === "function" ? `<button type="button" class="btn-tonal nb-home" data-action="go-home">${HOME_SVG}홈</button>` : ""}<h2 class="att-title">${esc(CAP_NAMES.list)}</h2><span class="nb-count" role="status"></span><span class="att-spacer"></span>
      <input type="search" class="nb-search" placeholder="${esc(BOARD_SEARCH)}" aria-label="${esc(BOARD_SEARCH)}" autocomplete="off" spellcheck="false">
      <button type="button" class="btn-tonal nt-merge" data-action="cap-merge" aria-disabled="true" aria-describedby="nt-merge-hint">관련 메시지 통합${WEB ? PC_TAG : ""}</button></div>
    <div class="nb-body"></div></div><div class="nt-over"></div>`;
}
// Where the keyboard was before a repaint, as a selector of the same control in the new drawing.
function focusMark(el) {
  const a = document.activeElement;
  if (!a || !a.dataset || !a.classList || !el.contains(a)) return "";
  if (a.classList.contains("att-more")) return `.att-more[data-more="${a.dataset.more}"]`;
  if (a.classList.contains("nb-sort")) return `.nb-sort[data-col="${a.dataset.col}"]`;
  if (a.classList.contains("nt-pop-x")) return ".nt-pop-x";
  const hash = a.closest(".nb-row")?.dataset.sourceHash || "";
  if (hash && a.classList.contains("nb-ttl")) return `.nb-row[data-source-hash="${hash}"] .nb-ttl`;
  if (hash && a.type === "checkbox") return `.nb-row[data-source-hash="${hash}"] .mg-ck input`;
  if (a.dataset.action === "cap-tab") return `.nt-pmenu [data-tab="${a.dataset.tab}"]`;
  if (a.dataset.action === "cap-page") return `.cap-pages .${a.classList.contains("att-pgt") ? "att-pgt" : "att-pgn"}[data-page="${Number(a.dataset.page)}"]`;
  return "";
}
function paintPane() {
  const el = root();
  if (!el) return;
  ensureShell(el);
  const note = el.querySelector(".nt-note");
  const noteScroll = note ? note.scrollTop : 0;
  const list = el.querySelector(".nb-scroll");
  const listScroll = list ? list.scrollTop : 0;
  const mark = focusMark(el);
  S.painted = true;
  const ready = S.caps !== null && !S.capsError;
  el.querySelector(".nb-count").textContent = ready ? `${S.capsTotal}건` : "";
  el.querySelector(".nb-body").innerHTML = boardBodyHtml();
  el.querySelector(".nt-over").innerHTML = `${popupHtml()}${mergeDialogHtml()}${captureItemViewHtml()}${S.toast ? `<div class="att-toast nt-toast" role="status"><span>${esc(S.toast)}</span></div>` : ""}`;
  applyCss(el);
  // Under the popup the board takes no press and no key.
  const board = el.querySelector(".nt-board");
  if (S.capDetail) board.setAttribute("inert", ""); else board.removeAttribute("inert");
  syncMergeButton();
  const nextList = el.querySelector(".nb-scroll");
  if (nextList && listScroll) nextList.scrollTop = listScroll;
  const next = el.querySelector(".nt-note");
  if (next && noteScroll) next.scrollTop = noteScroll;
  if (mark) { const again = el.querySelector(mark); if (again && again !== document.activeElement) again.focus({ preventScroll: true }); }
  if (S.moreOpen) { const first = el.querySelector(".att-mmenu .att-mi"); if (first) first.focus(); }
  // RIGHT-CLICK-01: a menu at the pointer stays inside the window (left of or above the pointer when it would not fit).
  const atMenu = S.moreOpen && S.moreAt ? el.querySelector(".att-mmenu-at") : null;
  if (atMenu) {
    const r = atMenu.getBoundingClientRect();
    atMenu.style.left = `${Math.max(8, r.right > window.innerWidth - 8 ? S.moreAt.x - r.width : S.moreAt.x)}px`;
    atMenu.style.top = `${Math.max(8, r.bottom > window.innerHeight - 8 ? S.moreAt.y - r.height : S.moreAt.y)}px`;
  }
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
  "go-home": () => { if (typeof host.home === "function") host.home(); return false; },
});
// NOTE-BOARD-01: a press that began and ended on the dark part beside the popup closes it (a drag that only ends there
// does not).
let popupDown = null;
root().addEventListener("click", (event) => {
  if (S.capDetail && event.target.classList && event.target.classList.contains("nt-pop-ov")) {
    if (popupDown === event.target) closePopup();
    return;
  }
  const el = event.target.closest("[data-action]");
  if (!el || !root().contains(el)) { if (S.moreOpen) { S.moreOpen = null; render(); } return; }
  const name = el.dataset.action;
  if (name === "more-toggle") { S.moreAt = null; S.moreOpen = S.moreOpen === el.dataset.more ? null : el.dataset.more; render(); return; }
  if (S.moreOpen && name !== "cap-pick-area") { S.moreOpen = null; render(); }
  if (el.getAttribute("aria-disabled") === "true") { if (el.dataset.why) showToast(el.dataset.why); return; }
  const fn = actions[name];
  if (fn) busyWrap(el, fn);
});
document.addEventListener("mousedown", (event) => {
  popupDown = event.target;
  if (S.moreOpen && !(event.target.closest && event.target.closest(".att-mwrap"))) { S.moreOpen = null; render(); }
}, true);
/* RIGHT-CLICK-01 (owner 2026-12-10 「네, 구현해」): a right-click on a row of the board opens that note's popup (as a press
   does) and the popup's [더보기] at the pointer: the same items, grey reasons and order. */
root().addEventListener("contextmenu", (event) => {
  const row = event.target.closest && event.target.closest(".nb-row[data-source-hash]");
  if (!row || !root().contains(row)) return;
  event.preventDefault();
  const hash = String(row.dataset.sourceHash || "");
  if (!hash) return;
  if (S.capDetail?.sourceHash !== hash) openCaptureDetail(hash, String(row.dataset.when || ""), "original");
  S.moreOpen = "title";
  S.moreAt = { x: event.clientX, y: event.clientY };
  render();
});
// REG-DETAIL-POPUP-01: Enter or Space on a focused block of the 등록내역 list opens its text window.
root().addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  const block = event.target;
  if (!block || !block.classList || !block.classList.contains("cap-block-open")) return;
  event.preventDefault();
  busyWrap(block, actions["cap-item-view"]);
});
/* NOTE-BOARD-01: the search box. What is typed is looked for in 제목 · 보낸 사람 · 소속 of every note (the bridge does it)
   a moment after the last key; the list goes to page 1. An emptied box shows every note again. */
let searchTimer = null;
root().addEventListener("input", (event) => {
  const box = event.target;
  if (!box || !box.classList || !box.classList.contains("nb-search")) return;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    const text = String(box.value || "").trim().slice(0, 80);
    if (text === S.query) return;
    S.query = text;
    loadCapturePage(1);
  }, 250);
});
// Esc: the open menu, then the text window ([닫기]), then the 통합 confirm ([취소]), then the note's popup. The window itself
// is not closed by Esc.
function escape() {
  if (S.moreOpen) { const key = S.moreOpen; S.moreOpen = null; render(); const b = root().querySelector(`.att-more[data-more="${key}"]`); if (b) b.focus(); return true; }
  if (S.capDetail && S.capDetail.itemView) { closeCaptureItemView(); return true; }
  if (S.mergeAsk) { S.mergeAsk = null; render(); return true; }
  if (S.capDetail) { closePopup(); return true; }
  return false;
}

S.mode = "message";
S.view = NOTE_VIEWS[S.view] ? S.view : "original";
if (!(S.capPicks instanceof Set)) S.capPicks = new Set();
if (S.caps === undefined) S.caps = null;
// NOTE-BOARD-01: the first scene is 처리한 시각, newest first; the chosen order and the search stay while the window is open.
if (!S.sort || !BOARD_COLS.some(([key]) => key === S.sort.column)) S.sort = { column: "when", descending: true };
if (typeof S.query !== "string") S.query = "";
const viewOf = (where) => (where && NOTE_VIEWS[where.tab] ? where.tab : "original");
return {
  views: NOTE_VIEWS,
  // where: { tab, note: { sourceHash, when } }. The window opens on the board; a note named by Home opens its popup.
  start(where) {
    render();
    const note = where && where.note;
    if (note && note.sourceHash) openCaptureDetail(String(note.sourceHash), String(note.when || ""), viewOf(where));
    return loadCapturePage(1);
  },
  // Home names a note: its popup opens (on the named screen, else 메시지 원문). A screen alone changes an open popup only.
  open(where) {
    const note = where && where.note;
    if (note && note.sourceHash) openCaptureDetail(String(note.sourceHash), String(note.when || ""), viewOf(where));
    else if (where && NOTE_VIEWS[where.tab] && S.capDetail) setView(where.tab);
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
