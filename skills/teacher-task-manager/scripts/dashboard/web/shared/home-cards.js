/* PHONE-STAGES-01 (design §9, owner 2026-12-09): the two Home cards (HOME-CARDS-01, HOME-SLIDES-01, LEFT-MENU-02), moved
   unchanged from app.js so the PC's Home and the teacher phone app's home show the same cards and the owner's sentences.
   Loaded before app.js (after tm-wire.js, whose esc() the cards' markup uses). The phone's copy (services/central-chat-sender/public/teacher/shared/) is made by
   scripts/sync_phone_shared.py and is never edited by hand: change this file and run the script. */
// HOME-CARD-SIZE-01 (owner 2026-12-11): the cards' names are 「담임 출결 관리」 (「출결 관리 말고 담임 띄고 출결 띄고 관리」) and
// 「Brity messenger 도우미」 (「경기도교육청 빼자」). The windows keep their own names.
// ATT-CARD-NAME-02 (owner 2026-12-17 「담임출결관리를 출결관리로 바꿔줘」): the first card is 「출결관리」, the window's name.
// The timetable card opens a school timetable or an isolated sample for every teacher.
window.TMHomeCards = Object.freeze([
  { window: "att", title: "출결관리", icon: "calendar-check", rows: [
    ["mic", "말로 입력", "사용자가 학생의 출결상황을 말하면 AI가 인식하여 월별 출결 현황 시트에 입력합니다."],
    ["type", "무형식의 자유로운 문장으로 입력", "형식 없이 자유롭게 문장으로 적으면 AI가 인식하여 월별 출결 현황 시트에 입력합니다."],
    ["phone", "스마트폰 앱으로 출결 신고", "학생·학부모가 Teacher Manager 자체 스마트폰 앱으로 출결을 신고하면 AI가 인식하여 월별 출결 현황 시트에 자동으로 입력합니다."],
    ["file", "출결 신고서 만들기", "출결 기록에 맞춰 신고서를 자동으로 만듭니다."]] },
  { window: "notes", title: "Brity messenger 도우미", icon: "mail", rows: [
    ["keyboard", "단축키 한 번으로 AI 요약정리", "단축키를 한 번 누르면 AI가 쪽지와 첨부파일을 한꺼번에 요약 정리합니다."],
    ["calendar-plus", "일정·할 일 등록", "업무에 소비될 시간을 예측하여 선생님의 공강시간에 업무 일정을 배치합니다."],
    ["drive", "Google Drive 저장", "쪽지·요약정리·첨부파일이 모두 Google Drive에 저장되어 휴대폰에서도 보고, 내 일정에 따라 확인할 수 있습니다."],
    ["printer", "인쇄", "Brity 메신저에서 지원하지 않는 인쇄를 합니다. 원문 및 첨부파일을 요약한 정리본도 됩니다."]] },
  { window: "tt", title: "수업 시간표 관리", icon: "timetable", rows: [
    ["timetable", "주간 시간표", "이번 주 시간표를 학급별·교사별·교실별로 봅니다."],
    ["swap", "수업 변경", "수업을 맞바꾸거나 옮기고, 기다리고 있는 변경 요청을 처리합니다."],
    ["send", "저장·공개", "시간표를 검토한 뒤 공개해서 모든 교사가 같은 판을 보게 합니다."],
    ["bell", "교사 알림", "수업이 바뀌면 교사에게 알립니다."],
    ["clipboard", "시험감독 배정", "시험을 감독할 교사를 정합니다."]] },
  // FAMILY-NOTICE-01 (owner 2026-12-15, B안: four cards in two rows): for a 담임 only, like 담임 출결 관리.
  // PARENT-NOTICE-04 (owner 2026-12-16): 학부모 알림장. Everything goes out through the student·parent app; only the app's own
  // link still goes through Google Chat. The 독려 sentence is the owner's, with the app in the place of Google Chat.
  { window: "family", title: "학부모 알림장", icon: "users", rows: [
    ["file", "알림장 만들어 보내기", "출결 서류 독려와 쪽지 안내를 모아 학생·학부모 앱으로 한 번에 보냅니다."],
    ["bell", "출결 서류 독려", "출결 신고서 및 증빙 서류를 내지 않은 학생이 다음 날 챙겨 올 수 있도록 학생·학부모 앱으로 알립니다."],
    ["type", "선생님 글 쓰기", "전할 말을 적으면 그대로 넣거나 AI가 알림장 글로 쓰고, 받는 학생도 고를 수 있습니다."],
    ["users", "보낸 알림장", "보낸 알림장을 학생과 학부모 가운데 누가 읽었는지 확인합니다."],
    ["send", "학생·학부모 출결 신고 앱 링크 발송", "학생·학부모가 휴대폰에 설치할 앱의 링크를 보냅니다."]] },
]);

/* TABLET-PC-PAGES-01 (owner 2026-12-16): how the cards are drawn and how their slides move, moved here unchanged from app.js,
   because the tablet's Home shows the same cards (public/teacher/tablet.js). window.TMHomeCardsHtml(cards) is the markup of the
   cards; the loop of the slides starts by itself. */
window.TMHomeCardsHtml = (() => {
"use strict";
const esc = (text) => window.TMWire.esc(text);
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
  // FAMILY-NOTICE-01: the fourth card (학부모 알림장) runs three quarters of a step apart.
  const clocks = { att: 0, notes: STEP / 2, tt: STEP / 4, family: STEP * 3 / 4 };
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
      <span class="home-card-head"><span class="icbox"><svg class="ic "><use href="#ic-${card.icon}"/></svg></span><span class="tn">${esc(card.title)}</span></span>
      <span class="home-card-body">
        <span class="home-slides" aria-hidden="true"><span class="home-slides-stage">${slides}</span><span class="home-slides-dots">${"<i></i>".repeat(card.rows.length)}</span></span>
        <span class="home-card-sr">${esc(spoken)}</span>
      </span>
    </button>`;
}
return (cards) => {
  homeSlides.wake();   // the first frame runs after this markup is in the page, before it is painted
  return `<div class="home-cards${cards.length === 4 ? " home-cards-four" : ""}">${cards.map(homeCardHtml).join("")}</div>`;
};
})();
