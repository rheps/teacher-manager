/* WIN-TOOL-01 (owner 2026-12-08): the page of a tool window: 출결관리 (attendance-window.html) or, from stage 3, 경기도교육청
   Brity messenger 도우미 (notes-window.html) or 학부모 알림장 (family-window.html). The page says which with <body data-tool>. It mounts the screens in their
   window frame and connects them to the program. It knows nothing of app.js. The 도우미 window draws the board of
   the notes and the popup of a note (notes.js, NOTE-BOARD-01) in the frame's box; it has no left menu.

   Account: the window shows the session it was opened in. Its requests carry that session's token, so the bridge
   refuses them once the session ended or the account changed (bridge.py `guarded`). This page never signs in and
   never switches account: when its session is over it tells Home and closes. Home closes it too (C6·C8).

   Home <-> this window (the channel of tm-wire.js; a message of another session is ignored):
     tool-hello        -> Home answers home-welcome { token, pcInfo, initialRead } (the read Home already has)
     tool-read         -> every read answer, for Home's year read
     tool-link         -> a link whose target is a card or a sign-in on Home
     tool-session-ended-> Home reads the Google status once
     tool-pc-info      -> Home reads what this PC knows again and answers home-pc-info
     tool-notes-started-> (도우미) a merge started: Home's poll looks now
     home-timetable-changed<- (수업 시간표 관리) Home's 담당자 지정 saved a grant or a revoke: the screen reads again
     home-notes-changed<- (도우미) Home's poll saw the notes change: the list and the chosen note are read again
   The bridge (dashboard/tool_windows.py) calls window.TMToolWindow: jump({ tab, note }) when Home opens this
   window on a screen (a note) while it is already open, requestClose() when the window's own close
   button is pressed. */
(function () {
  "use strict";
  const KIND = ["notes", "timetable", "family"].includes(document.body.dataset.tool) ? document.body.dataset.tool : "attendance";
  const W = window.TMWire;
  const HOME_WAIT_MS = 400;
  W.watchPageErrors();

  let token = null;          // [account, generation] of the session this window shows
  let ended = false;
  let probing = false;
  let mounted = null;
  let welcomed = null;       // resolves the wait for Home's first answer
  let pcInfo = { hasGeminiKey: null, profile: null };
  let notes = null;          // 도우미: the notes of notes.js, made when the frame gives them their box
  class SessionEnded extends Error {}

  const bridge = (name, args) => Promise.resolve(W.request(name, args, null, 0));
  const closeNow = () => bridge("close_tool_window", [KIND]).catch(error => console.error(error));

  let channel = null;
  function onHomeMessage(message) {
    if (message.type === "home-welcome" && message.kind === KIND && welcomed) { welcomed(message); return; }
    if ((message.type === "home-welcome" || message.type === "home-pc-info") && W.sameToken(message.token, token) && message.pcInfo) pcInfo = message.pcInfo;
    if (message.type === "home-timetable-changed" && KIND === "timetable" && token && W.sameToken(message.token, token)) mounted?.reread?.();
    if (message.type === "home-notes-changed" && token && W.sameToken(message.token, token) && notes) notes.notesChanged(message.finished);
  }

  // The session this window showed is over. What is on screen belongs to it, so the window closes; Home shows what comes next.
  function end() {
    if (ended) return;
    ended = true;
    if (KIND === "timetable") window.preact.render(null, document.getElementById("att-root"));
    channel?.post({ type: "tool-session-ended", token });
    closeNow();
  }
  // A refused request carries no session. One light request without a token tells whether the session changed.
  function probe() {
    if (probing || ended || !token) return;
    probing = true;
    bridge("tool_window_start", [KIND])
      .then((res) => { if (Array.isArray(res?.session) && !W.sameToken(token, res.session)) end(); })
      .catch(() => {})
      .finally(() => { probing = false; });
  }
  async function call(name, ...args) {
    if (ended) throw new SessionEnded();
    const res = await W.request(name, JSON.parse(JSON.stringify(args)), token ? [...token] : null, 0);
    if (ended) throw new SessionEnded();
    if (Array.isArray(res?.session)) {
      if (!token) token = res.session;
      else if (!W.sameToken(token, res.session)) { end(); throw new SessionEnded(); }
    }
    if (!res || res.ok !== true) {
      if (!Array.isArray(res?.session)) probe();
      throw new W.AppIssueError(res?.issue);
    }
    return res.data;
  }
  // The one door to the server's data routes: {status, body, unknown}. A 401 means this PC's session ended:
  // the screens keep their band and last data (G1) and Home reads the status, which is where signing in happens.
  async function dataCall(route, body) {
    const reply = await call("data_call", route, body);
    if (KIND === "timetable" && reply?.status === 401) end();
    else if (reply?.status === 401) channel.post({ type: "tool-session-ended", token });
    return reply;
  }
  async function openLinked(target) {
    if (String(target?.kind || "") === "external") { await call("open_url", String(target.url || "")); return; }
    channel.post({ type: "tool-link", kind: KIND, token, target: JSON.parse(JSON.stringify(target || {})) });
  }

  window.TMToolWindow = {
    jump(where) {
      if (!where) return;
      // NOTE-BOARD-01: the 도우미 window is the board. A note named by Home opens its popup (on the screen named, else
      // 메시지 원문); a screen alone changes an open popup only.
      if (KIND === "notes") { if (notes) notes.open(where); return; }
      if (typeof where.tab === "string") mounted?.jump(where.tab);
    },
    // true: the page took the press (it saves the open row, or says why it stays). Anything else closes the window.
    requestClose() {
      if (!mounted) return false;
      mounted.close();
      return true;
    },
  };

  async function boot() {
    const root = document.getElementById("att-root");
    let start;
    try { start = await call("tool_window_start", KIND); }
    catch (error) {
      console.error(error);
      root.textContent = "화면을 표시하지 못했어요. 창을 닫고 다시 열어 주세요.";
      return;
    }
    const jump = start?.jump || {};
    if (KIND === "timetable" && (jump.live !== true || !token?.[0])) {
      // This page only needs its native frame. Never join Home's data exchange or install the file bridge.
      token = null;
      mounted = { close: closeNow, jump() {} };
      window.preact.render(window.preact.h(window.TMTT.Vacant, {}), root);
      return;
    }
    channel = W.channel(onHomeMessage);
    const hello = await new Promise((resolve) => {
      welcomed = resolve;
      channel.post({ type: "tool-hello", kind: KIND });
      setTimeout(() => resolve(null), HOME_WAIT_MS);
    });
    welcomed = null;
    const same = Boolean(hello) && W.sameToken(hello.token, token);
    if (same && hello.pcInfo) pcInfo = hello.pcInfo;
    if (ended) return;
    if (KIND === "timetable") {
      if (hello && (!same || hello.live !== true)) { end(); return; }
      // The embedded Windows engine disables generic downloads. Only this
      // account-scoped method may start a native timetable save dialog.
      const saveFile = (name, text) => call("timetable_save_file", name, text);
      // 「기본 설정 열기」: Home opens the school row of 기본 설정 and comes to the front; this window stays.
      const openSettings = () => openLinked({ kind: "setup", row: "school" });
      let jumpTick = 0, tick = 1, lastTab;
      const draw = () => {
        if (ended) return;
        const h = window.preact.h;
        window.preact.render(h(window.TMTT.Screen, {
          // Keep the mounted screen (and its pending write) even for a repeated jump to the same tab.
          call: dataCall, close: closeNow, homeClass: jump.homeClass || "", initialSection: lastTab, tick, jumpTick, saveFile, openSettings,
        }), root);
      };
      const show = tab => { lastTab = tab; jumpTick += 1; draw(); };
      // Home changed this account's school roles: the screen reads again (it skips the read while a write is pending).
      mounted = { close: closeNow, jump: show, reread() { tick += 1; draw(); } };
      show(jump.tab);
      window.addEventListener("focus", probe);
      return;
    }
    // NEIS-AUTO-01: only where the feature is switched on; elsewhere the 나이스 row keeps saying 「곧 서비스됩니다.」
    let neis = null;
    if (KIND === "attendance") { try { neis = await call("neis_auto", "state", {}); } catch (_) { neis = null; } }
    if (ended) return;
    mounted = window.TMAttendance.mount(root, {
      ...W.attendanceBridge(call),
      neisAuto: neis && neis.available ? (action, args) => call("neis_auto", action, args) : undefined,
      window: KIND === "notes" ? "note" : KIND === "family" ? "family" : "att", frame: "window", startTab: typeof jump.tab === "string" ? jump.tab : "",
      notes: KIND !== "notes" ? undefined : {
        // popupView(tab): the frame hears which screen of a note's popup is shown ("" when none) for its introduction popups.
        attach(box, popupView) {
          if (notes) return;
          notes = window.TMNotes.create({ state: {}, root: box, call, ended: error => error instanceof SessionEnded, popupView,
            notesStarted: () => channel.post({ type: "tool-notes-started", token }) });
          notes.start(jump);
        },
      },
      dataCall, openLinked,
      onClose: closeNow,
      pcInfo: () => pcInfo,
      initialRead: same && hello.initialRead?.year ? hello.initialRead : undefined,
      onRead: answer => channel.post({ type: "tool-read", token, answer }),
    });
    // What this PC knows (an AI key entered on Home meanwhile) is asked again when the teacher comes back here.
    window.addEventListener("focus", () => channel.post({ type: "tool-pc-info" }));
    // 도우미: Esc closes the notes' open menu, text window, 통합 confirm or the note's popup (not the window).
    if (KIND === "notes") document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || event.defaultPrevented || !notes || mounted?.hasDialog()) return;
      if (notes.escape()) event.preventDefault();
    });
  }

  if (window.pywebview && window.pywebview.api) boot();
  else window.addEventListener("pywebviewready", boot, { once: true });
})();
