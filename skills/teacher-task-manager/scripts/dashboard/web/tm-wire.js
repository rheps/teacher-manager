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
     attendanceBridge(call)   the options of TMAttendance.mount that are plain bridge requests */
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
      // LINK-PROMO-01: whether this PC already offered the report app links in this account, and the 담임여부 answer.
      linkPromoState: () => call("link_promo_state"),
      linkPromoAsked: () => call("link_promo_asked"),
      saveCard: (images, name) => call("save_card_images", images, name),
      aiInput: args => call("attendance_ai_input", args),
      aiProgress: token => call("attendance_ai_progress", token),
      diagnostic,
      openSms: (number, text) => call("open_sms", number, text),
      // 모든 학년도 출결 기록 엑셀로 내보내기 lives in the 종합 tab (owner 2026-11-17).
      exportAll: () => call("attendance_export"),
      // NEIS-SAVE-01: the 나이스 모양 month as xlsx or PDF where the teacher chooses, and Explorer on that file.
      neisSave: (kind, name, doc) => call("neis_save", kind, name, doc),
      neisOpenFolder: () => call("neis_open_folder"),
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

  window.TMWire = { AppIssueError, request, sameToken, diagnostic, watchPageErrors, channel, attendanceBridge, esc, badge };
})();
