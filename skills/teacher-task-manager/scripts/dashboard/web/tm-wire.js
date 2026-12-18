/* WIN-TOOL-01 (owner 2026-12-08): what every Teacher Manager page shares to talk to the program.
   Home (index.html, app.js) and each tool window (attendance-window.html, tool-window.js) load this one file, so
   the request to the bridge, the error a refused request becomes, the structural diagnostics and the channel
   between the windows exist once.

   What stays in each page: which account it shows (its token), what it does when the account changes,
   and its own retries. Home decides about sign-in; a tool window never does.

   window.TMWire:
     AppIssueError            the error of a request the bridge answered with { ok: false, issue }
     request(name, args, expectedToken, timeoutMs)
                              one bridge request bound to the account the page shows (bridge.py account_call).
                              Resolves with the bridge's whole answer { ok, data, issue, session, read_pending }.
     sameToken(a, b)          whether two [account, generation] tokens are the same session
     diagnostic(event)        a structural UI event for the local log; never throws, never carries user text
     watchPageErrors()        reports uncaught page errors through diagnostic()
     channel(onMessage)       { post(message), close() } between the windows of this program (same page origin).
                              Messages are plain objects { type, ... }; a page ignores a type it does not know.
     attendanceBridge(call)   the options of TMAttendance.mount that are plain bridge requests
     sort                     TABLE-SORT-01: the one rule every list with column names sorts by (see below) */
(function () {
  "use strict";

  class AppIssueError extends Error {
    constructor(issue) {
      super(issue?.message || issue?.title || "작업을 마치지 못했어요.");
      this.issue = issue || null;
    }
  }

  function request(name, args, expectedToken, timeoutMs) {
    const api = window.pywebview.api;
    const pending = typeof api.account_call === "function"
      ? api.account_call(name, args, expectedToken) : api[name](...args);
    if (!timeoutMs) return pending;
    let timer;
    return Promise.race([pending, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("목록 응답을 기다리는 시간이 지났어요.")), timeoutMs);
    })]).finally(() => clearTimeout(timer));
  }

  const sameToken = (a, b) => JSON.stringify(a || null) === JSON.stringify(b || null);

  // Structural diagnostics only. Recording must never interrupt the screen or create another rejection.
  function diagnostic(event) {
    try {
      const api = window.pywebview?.api;
      if (typeof api?.log_attendance_ui_event !== "function") return;
      const result = api.log_attendance_ui_event(event);
      if (result && typeof result.catch === "function") result.catch(() => {});
    } catch (_) { /* Diagnostics are best effort and contain no user text. */ }
  }
  function watchPageErrors() {
    window.addEventListener("error", event => {
      try {
        diagnostic({ event: "page_exception", stage: "error",
          errorType: event.error?.name || "Unknown", script: String(event.filename || "").split(/[\\/]/).pop().split(/[?#]/)[0],
          line: event.lineno, column: event.colno });
      } catch (_) { /* Do not turn diagnostic extraction into a page error. */ }
    });
    window.addEventListener("unhandledrejection", event => {
      try {
        diagnostic({ event: "page_exception", stage: "unhandledrejection",
          errorType: event.reason instanceof Error ? event.reason.name : "Unknown" });
      } catch (_) { /* Never inspect a rejection's text or stack. */ }
    });
  }

  function channel(onMessage) {
    try {
      const pipe = new BroadcastChannel("tm-windows");
      pipe.onmessage = event => {
        const message = event.data;
        if (!message || typeof message !== "object" || typeof message.type !== "string") return;
        try { onMessage(message); } catch (error) { console.error(error); }
      };
      return { post(message) { try { pipe.postMessage(message); } catch (error) { console.error(error); } }, close() { pipe.close(); } };
    } catch (error) {
      console.error(error);
      return { post() {}, close() {} };
    }
  }

  // The attendance screens' requests that are plain bridge calls, the same from Home's overlay and from the
  // 출결관리 window. `call(name, ...args)` is the page's own door (it knows the page's account token).
  function attendanceBridge(call) {
    return {
      // PARENT-NOTICE-04: the 안내 of the notes this PC processed that still wait for a reader (its own record decides), the two
      // ways that record is closed once the server says a note went out or was taken off, and the 알림장 being made.
      dailyNotices: (today) => call("daily_notices", today),
      noticeFinish: (keys, reader, requestId, outcome) => call("notice_finish", keys, reader, requestId, outcome, null, null),
      noticeSkip: (key, reader) => call("notice_skip", key, reader, null),
      familyDraftRead: () => call("family_draft_read"),
      familyDraftWrite: (draft, rev) => call("family_draft_write", draft, rev),
      // INTRO-POPUP-01: which menus' first-visit popups this PC turned off in this account, and [다시 보지 않기].
      introState: () => call("intro_state"),
      introOff: tab => call("intro_off", tab),
      aiInput: args => call("attendance_ai_input", args),
      aiProgress: token => call("attendance_ai_progress", token),
      diagnostic,
      // 모든 학년도 출결 기록 엑셀로 내보내기 lives in the 종합 tab (owner 2026-11-17).
      exportAll: () => call("attendance_export"),
      // NEIS-SAVE-01: the 나이스 모양 month as xlsx or PDF where the teacher chooses, and Explorer on that file.
      neisSave: (kind, name, doc) => call("neis_save", kind, name, doc),
      neisOpenFolder: () => call("neis_open_folder"),
      // LINK-QR-ZIP-01: the chosen links' QR pictures (PNG, base64) as one ZIP where the teacher chooses.
      linkQrSave: (name, files) => call("link_qr_save", name, files),
      // VOICE-WINH-01: the program sends Win+H so Windows voice typing turns on for the AI box.
      voiceTyping: () => call("voice_typing_press"),
      // REPORT-DOC-WINDOW-01: the 출결 신고서 in its own window (REPORT-NO-PRINT-01: it prints from Google Docs' menu).
      reportDoc: url => call("report_doc_show", url),
    };
  }

  // Text into HTML, and the status chip: Home (app.js) and the notes of the 도우미 window (notes.js) draw with these.
  function esc(text) {
    return String(text == null ? "" : text)
      .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
  }
  function badge(kind, label) {
    const mark = { g: "✓", y: "·", r: "✕", n: "·" }[kind] || "·";
    return `<span class="badge ${kind}">${mark} ${esc(label)}</span>`;
  }

  /* TABLE-SORT-01 (owner 2026-12-17 「행열이 있는 것들은 상단에 상태., 제목, 보낸사람... 이걸 클릭하면 SORT가 되게 해줘」):
     one rule for every list with column names, in the look of the record sheet's header (attendance.js SortHead:
     a button, ⇅ when off, ▲ ascending, ▼ descending, aria-sort on the th).
       cols   { key: { get(row), type, order?, first? } }
              type "date" (ISO text or a number; the first press shows the newest first), "num" (largest first),
              "text" (가나다, localeCompare "ko"), "order" (the place in `order`, the program's own order of a fixed
              set). `first` (1 or -1) replaces the first direction.
       sort   null (the list's own order) or { key, dir } with dir 1 ascending, -1 descending.
     An empty value (null, "", NaN, a value `order` does not hold) is always last, whichever way the column runs.
     Rows that compare equal keep the order they came in, so the list's own order is the tie-break. */
  const sortEmpty = v => v == null || v === "" || (typeof v === "number" && Number.isNaN(v));
  function sortValue(col, row) {
    const v = col.get(row);
    if (col.type === "order") { const i = (col.order || []).indexOf(v); return i < 0 ? null : i; }
    if (col.type === "num") { const n = typeof v === "number" ? v : sortEmpty(v) ? null : Number(v); return sortEmpty(n) ? null : n; }
    if (col.type === "text") { const t = String(v == null ? "" : v).trim(); return t || null; }
    return sortEmpty(v) ? null : v;
  }
  const sort = {
    first: col => col.first || (col.type === "date" || col.type === "num" ? -1 : 1),
    // The same column again turns round; another column starts in its own first direction.
    next: (now, key, cols) => (now && now.key === key ? { key, dir: -now.dir } : { key, dir: sort.first(cols[key]) }),
    rows(list, cols, now) {
      const col = now && cols[now.key];
      if (!col) return list;
      const text = col.type === "text";
      return list.map((row, i) => ({ row, i, v: sortValue(col, row) })).sort((a, b) => {
        if (a.v === null || b.v === null) return a.v === null && b.v === null ? a.i - b.i : a.v === null ? 1 : -1;
        const c = text ? a.v.localeCompare(b.v, "ko", { numeric: true }) : a.v < b.v ? -1 : a.v > b.v ? 1 : 0;
        return now.dir * c || a.i - b.i;
      }).map(x => x.row);
    },
    arrow: (now, key) => (now && now.key === key ? (now.dir < 0 ? "▼" : "▲") : "⇅"),
    aria: (now, key) => (now && now.key === key ? (now.dir < 0 ? "descending" : "ascending") : "none"),
    // The header cell for a page drawn as text (school-admin.js). `attrs` is the page's own way to hear the press
    // (data-action="…" or data-pop="…"); the column's key is in data-col.
    th(now, key, label, attrs) {
      const on = now && now.key === key;
      return `<th scope="col" aria-sort="${sort.aria(now, key)}"><button type="button" class="att-thb" ${attrs} data-col="${esc(key)}">${esc(label)}`
        + `<span class="att-ar${on ? " att-on" : ""}" aria-hidden="true">${sort.arrow(now, key)}</span></button></th>`;
    },
    // The header cell for a Preact page: props { sort, k, label, set(next), cols, cls, as }. `as` "span" draws the
    // cell of a list that is not a <table>: there the button itself says the order.
    Head(p) {
      const h = window.preact.h, on = p.sort && p.sort.key === p.k, cell = p.as === "span";
      const said = cell && on ? p.label + (p.sort.dir < 0 ? ", 내림차순" : ", 오름차순") : null;
      return h(cell ? "span" : "th", { scope: cell ? null : "col", class: p.cls || null, "aria-sort": cell ? null : sort.aria(p.sort, p.k) },
        h("button", { type: "button", class: "att-thb", "aria-label": said, onClick: () => p.set(sort.next(p.sort, p.k, p.cols)) }, p.label,
          h("span", { class: "att-ar" + (on ? " att-on" : ""), "aria-hidden": "true" }, sort.arrow(p.sort, p.k))));
    },
  };

  /* FLOAT-POPUP-01 (owner 2026-12-18 「tm 에서 팝업으로 뜨는 창은 (내부팝업) 상단에 메뉴바 부분을 드래그할 수 있어야하고, 단독으로
     켜져있을 수 있어야할거 같아 … 모든 tm앱내 팝업 창은 단독 창으로서 존재할 수 있게 해줘」). A popup whose layer has the class
     tm-float (each page puts it on its popup layers, on a PC) leaves the screen behind it usable, is not closed by a press
     beside it, and is moved by pressing and dragging its title line: the popup's own h2 or h4, or what has data-drag. A
     press on a button, a box or a link in the title does what it did. The popup stays where it was put until it closes; the
     next popup opens in the middle again. It cannot be pulled out of the window: 48 px of its title stays inside. */
  const FLOAT_BOX = '.att-dlg, .mg-dialog';
  function floatDown(ev) {
    if (ev.button !== 0 || !ev.target || !ev.target.closest) return;
    const t = ev.target, box = t.closest(FLOAT_BOX), layer = box && box.parentElement;
    if (!layer || !layer.classList.contains('tm-float') || t.closest('button,input,select,textarea,a,label,[role=button],[role=link]')) return;
    const grip = t.closest('[data-drag], h2, h4');
    if (!grip || !box.contains(grip) || !(grip.hasAttribute('data-drag') || grip.parentElement === box)) return;
    const r = box.getBoundingClientRect(), host = layer.getBoundingClientRect(), dx = ev.clientX - r.left, dy = ev.clientY - r.top;
    const at = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const place = (x, y) => {
      box.style.left = at(x - host.left, 48 - r.width, host.width - 48) + 'px';
      box.style.top = at(y - host.top, 0, host.height - 48) + 'px';
    };
    box.classList.add('tm-moved');
    place(r.left, r.top);
    document.documentElement.classList.add('tm-dragging');
    const move = e => place(e.clientX - dx, e.clientY - dy);
    const up = () => { removeEventListener('pointermove', move, true); removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true); document.documentElement.classList.remove('tm-dragging'); };
    addEventListener('pointermove', move, true); addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
    ev.preventDefault();
  }
  if (typeof document !== 'undefined') document.addEventListener('pointerdown', floatDown, true);

  window.TMWire = { AppIssueError, request, sameToken, diagnostic, watchPageErrors, channel, attendanceBridge, esc, badge, sort };
})();
