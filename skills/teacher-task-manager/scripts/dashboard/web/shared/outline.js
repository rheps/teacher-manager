/* PHONE-STAGES-01 (design §9, owner 2026-12-09): the 요약정리 card (SUMMARY-OUTLINE-02, OUTLINE-WRITE-01, OUTLINE-BULLET-01),
   moved unchanged from notes.js so the 도우미 window and the teacher phone app draw a note the same way. Loaded before
   notes.js by notes-window.html. The phone's copy (services/central-chat-sender/public/teacher/shared/) is made by
   scripts/sync_phone_shared.py and is never edited by hand: change this file and run the script.
   Changes from notes.js: outlineHtml takes a fourth argument { fileLink } for the file names of the head rows (default:
   the name as text), and the [접기] listener is attached only where there is a document. The <style> of the card stays
   in notes.js; the phone reads the same CSS from outline.css, written by the script from OUTLINE_CSS. */
(function () {
  "use strict";
  const esc = window.TMWire && typeof window.TMWire.esc === "function" ? window.TMWire.esc : function (text) {
    return String(text == null ? "" : text)
      .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
  };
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
  // AI-MARK-01 (owner 2026-12-12): the AI mark is the gradient chip with a white ✦ and a band of light that keeps passing
  // over it (tokens and the tm-ai-sweep keyframes come from app.css). Paper draws the plain bordered word (OUTLINE_PRINT_CSS).
  + ".ol-ai{position:relative;overflow:hidden;display:inline-flex;align-items:center;gap:3px;margin-left:6px;padding:0 6px;font-size:11px;font-weight:800;line-height:17px;letter-spacing:.3px;white-space:nowrap;color:var(--tm-white);background:var(--tm-ai-grad);border-radius:6px;vertical-align:2px}"
  + ".ol-ai::before{content:\"\";width:9px;height:9px;flex:none;background:currentColor;-webkit-mask:var(--tm-ai-spark) center/contain no-repeat;mask:var(--tm-ai-spark) center/contain no-repeat}"
  + ".ol-ai::after{content:\"\";position:absolute;top:0;bottom:0;left:0;width:50%;pointer-events:none;background:var(--tm-ai-shine);animation:tm-ai-sweep 1.6s ease-in-out infinite}"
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
  + ".ol-ai{display:inline-block;padding:0 4px;font-weight:400;letter-spacing:0;color:var(--tm-sub);background:none;border:1px solid var(--tm-line);border-radius:4px}.ol-ai::before,.ol-ai::after{content:none}"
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
if (typeof document !== "undefined") document.addEventListener("click", (event) => {
  const button = event.target && event.target.closest && event.target.closest(".ol-clb");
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
function outlineHtml(layout, forPrint, meta, opts) {
  // A file name in the head rows: the 도우미 window passes its own link (captureFileLinkHtml); the phone passes none.
  const fileLink = opts && typeof opts.fileLink === "function" ? opts.fileLink : esc;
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
      ["첨부파일", files.map((name) => `${forPrint ? esc(name) : fileLink(name)}${sizes.get(name) ? ` (${sizes.get(name)})` : ""}`).concat(word(m.files_note) ? [word(m.files_note)] : []).join("<br>")]]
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

  window.TMOutline = { outlineHtml, outlineSaysDate, outlinePrintCss, OUTLINE_CSS, OUTLINE_PRINT_CSS, OUTLINE_TOKENS, OUTLINE_BOX_CLASS };
})();
