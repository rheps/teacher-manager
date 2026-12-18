/* The tool windows' screens (서버 출결 P2; WIN-TOOL-01: one module, a window each for 출결관리, the 도우미 and 학부모 알림장). Port of sheet-dashboard/dashboard.js to the server data model,
   built to the server attendance screens design and its mockup.

   window.TMAttendance.mount(container, options) returns { unmount() }. The window knows nothing of
   app.js. Everything it needs comes through options:

     dataCall(route, body)   Promise of { status, body, unknown }: the only server access. status is
                             HTTP; body is parsed JSON, coded errors as { error, message?, ... };
                             status 0 with unknown: true means a write got no answer.
     aiInput(args)           Promise of the dict of dashboard/attendance_ai.py run_attendance_ai_input.
                             args is { sentence, year } for a press, or { resume } to replay a
                             lost apply. One run can take minutes, so it needs no short time limit.
                             Only aiOutcome() below knows the shape of its answer.
     openLinked(target)      opens another TM window or the browser. target.kind is one of: roster
                             ({ studentId?, label? }), brity, profile, relogin, reapprove,
                             external ({ url }). The window keeps its place for the next mount.
     onClose()               closes this window.
   Optional:
     pcInfo()                { hasGeminiKey: true | false | null, profile: { schoolName, grade,
                             classNumber, classLabel, teacherName } | null }
     initialRead             a /v1/data/read answer already in hand (Home's read)
     onRead(answer)          every read answer, for Home's read
     frame: 'window'         WIN-TOOL-01: the page is a top-level window of its own (출결관리): left menu, no tab row,
                             no ✕ and no Esc-to-close. mount() also returns close() and jump(tab) for its shell.

   window.TMAttendance.connectWork(answer) gives the 연결 check its counts from the same eligibility module
   (WORK-CONNECT-01). window.TMAttendance.forget() drops the saved place, the sentence and the locked
   requests; call it when the account changes.

   Server values are rendered only as text nodes or attributes (SHEET-DASH-04). No email of a student or a
   parent is read (GCHAT-REMOVE-01). */
(function () {
 function createAttendanceModule() {
  'use strict';
  if (!window.preact || !window.preactHooks || !window.htm) {
    // The vendor files did not load: a plain line instead of a page that throws (OBS-09).
    console.error('attendance window: vendor scripts missing');
    return {
      mount(container) { container.textContent = '화면을 새로 표시하지 못했어요. 프로그램을 다시 열어 주세요.'; return { canLeave() { return true; }, hasDialog() { return false; }, unmount() { container.textContent = ''; } }; },
      connectWork() { return null; },
      forget() {}
    };
  }
  const h = window.preact.h;
  const render = window.preact.render;
  const hooks = window.preactHooks;
  const useState = hooks.useState, useEffect = hooks.useEffect, useMemo = hooks.useMemo, useRef = hooks.useRef;
  const useLayoutEffect = hooks.useLayoutEffect, useErrorBoundary = hooks.useErrorBoundary;
  const html = window.htm.bind(h);
  // PHONE-STAGES-01: the pure part of this module is in shared/att-core.js (the phone app computes with it too).
  const TSort = window.TMWire.sort;
  const { spaceLabel, CATS, KINDS, PERIODS, DOCV, MONTHS, CAT_COLOR, WD, UNKNOWN_AFTER_MS, pad, isDateKey, ymd, dObj, iso, addDays, lastDayOf, monthEnd, ymAdd, dow, md, monOf, span, mondayOf, kst, lastHangul, josaRo, josaEul, calendarFor, prepare, isMenses, KIND_OF, reportOf, reportRivals, pairRivals, classLabelOf, periodNow, matchQ, cmpRows, sheetRows, sheetUndated, lastYmWithRows, summaryRows, buckets, neisMonth, NEIS_KINDS, NEIS_CATS, REPORT_KIND, reportGroups, QR_ECC_M, QR_BLOCKS_M, qrRawModules, qrDataBytes, qrMul, qrDivisor, qrRemainder, qrEncode } = window.TMAttCore;

  const DOC_BULK = ['그대로', '제출', '미제출', '해당없음', '(비움)'];
  const HOL_KINDS = ['공휴일', '대체공휴일', '선거일', '재량휴업일', '개교기념일', '기타'];
  const SAFE_URL = /^https:\/\/[^\s/$.?#].[^\s]*$/i;
  const LIMIT_TICKED = 200, LIMIT_DELETE = 100, MI_LIST_LIMIT = 12;
  const FOCUS_CHECK_DELAY_MS = 400, CHECK_EVERY_MS = 30 * 60 * 1000, FLASH_MS = 2000, TOAST_MS = 2600, UNDO_MS = 15000;
  const ATT = '/v1/data/attendance', HOL = '/v1/data/holidays', SET = '/v1/data/settings';
  const READ = '/v1/data/read', CHECK = '/v1/data/check', TASKLISTS = '/v1/data/targets/tasklists';
  const REPORTS = '/v1/data/student-reports', LINKS = '/v1/data/student-links';
  // owner 2026-12-12 「응, 바꿔」: 스마트폰 신고's big title is its menu name (REPORT-FLOW-01), as on every other screen.
  const TABS = [['rec', '월별 출결 현황 기록 시트'], ['rep', '스마트폰 앱으로 출결 신고'], ['sum', '종합'],
    // LEFT-MENU-02 (owner 2026-12-09): two screens moved out of [더보기] into the left menu.
    ['mkrep', '출결 신고서 만들기'], ['neis', '월별 출결 나이스 자동 입력'],
    // PARENT-NOTICE-04 (owner 2026-12-16): the 학부모 알림장 window. family.js draws its two screens; the app link keeps its own.
    ['make', '알림장 만들어 보내기'], ['sent', '보낸 알림장'], ['lnk', '학생·학부모 출결 신고 앱 링크 발송'],
    // WIN-TOOL-01 (stage 3): the three screens of a note in the 도우미 window (notes.js draws them, since NOTE-BOARD-01 in
    // the popup of the note; they have no introduction popup since INTRO-VIDEO-01: the 도우미's popups are board and merge).
    ['original', '메시지 원문'], ['summary', '첨부파일 포함 내용 요약정리'], ['record', '등록내역 Calendar · Tasks']];
  // 2026-12-08 (owner, WIN-TOOL-01): each of these is its own top-level window. 출결관리 ("att") holds the attendance screens,
  // the 도우미 ("note") the views of the chosen note (notes.js), 학부모 알림장 ("family") everything that goes out to students
  // and parents: the 알림장 (출결 서류 독려, 쪽지 안내, the teacher's own texts) and the app link.
  const WINDOWS = { att: { name: '출결관리', tabs: ['rec', 'rep', 'mkrep', 'neis', 'sum'] },
    note: { name: '경기도교육청 Brity messenger 도우미', tabs: ['original', 'summary', 'record'] },
    family: { name: '학부모 알림장', tabs: ['make', 'sent', 'lnk'] } };
  const NOTE_VIEWS = ['original', 'summary', 'record'];
  // MENU-LEFT-01 (owner 2026-12-08): the left menu of the 출결관리 window. [tab, short name, icon]; the screen's full name
  // (TABS) is the big title over the content. Under NARROW_BELOW px the open menu lies over the content (MENU-STAY-OPEN-01).
  // LEFT-MENU-02 (owner 2026-12-09): the group names are rows of the menu's own size, bold, with the group's icon; the rows
  // under them are indented. [tab, short name, icon, kind, ai] — ai: the screen is an AI
  // feature, marked 「AI」 right of its name and its title.
  const MENU = [['출결 기록', [['grp-rec', '출결 기록', 'calendar', 'group'], ['rec', '월별 출결 현황 기록 시트', 'table', 'sub', 1], ['rep', '스마트폰 앱으로 출결 신고', 'phone', 'sub', 1],
      ['mkrep', '출결 신고서 만들기', 'file', 'sub'], ['neis', '월별 출결 나이스 자동 입력', 'grid', 'sub'], ['sum', '종합', 'chart', 'sub']]]];
  const FAMILY_MENU = [['학부모 알림장', [['grp-family', '학부모 알림장', 'file', 'group'], ['make', '알림장 만들어 보내기', 'users', 'sub', 1], ['sent', '보낸 알림장', 'history', 'sub'], ['lnk', '학생·학부모 출결 신고 앱 링크 발송', 'send', 'sub']]]];
  // NOTE-BOARD-01 (owner 2026-12-17 「쪽지목록이라는 좌측메뉴를 없애」, 후속 요구로 대체: the 도우미 window's menu of 2026-12-08 with
  // its 「쪽지 목록」 parent row and three view rows): the 도우미 window has no left menu. It is one board of every note, and the
  // three screens of a note are the rows of that note's popup (notes.js).
  // The screens marked 「AI」 (their title too).
  const AI_TABS = new Set([].concat(...MENU.concat(FAMILY_MENU).map(g => g[1])).filter(r => r[4]).map(r => r[0]));
  const AiMark = () => html`<span class="att-ai" title="AI 기능">AI</span>`;
  const NARROW_BELOW = 1100;
  const framed = opts => !!opts && opts.frame === 'window' && !opts.card;
  const winOf = opts => (opts && opts.window === 'note' ? 'note' : opts && opts.window === 'family' ? 'family' : 'att');
  const menuOf = opts => ({ note: [], family: FAMILY_MENU, att: MENU })[winOf(opts)];
  const tabsOf = opts => WINDOWS[winOf(opts)].tabs.map(k => TABS.find(t => t[0] === k));
  // The window a tab lives in: a jump to a tab of the other window goes through openLinked.
  const windowOfTab = k => (WINDOWS.family.tabs.indexOf(k) >= 0 ? 'family' : WINDOWS.note.tabs.indexOf(k) >= 0 ? 'note' : 'att');
  const LINK_OF_WINDOW = { note: 'note-window', family: 'family-window', att: 'attendance-window' };
  // NEIS-SOON-01 (owner 2026-12-15 「월별 출결 나이스 자동 입력은 아예 페이지 자체에 들어가지 않게. … "곧 서비스 됩니다." 요렇게 안내 메시지
  // 짧게 뜨고 없어지게 해줘」): the 나이스 row stays in the menu but opens no screen. A press, a jump from Home or a saved place
  // never shows it; setTab answers with the toast. The screen's code (NeisTab, NeisDialog) is kept, unreachable.
  const SOON_TABS = ['neis'];
  // NEIS-AUTO-01: the row opens its screen on a PC where the feature is switched on (bridge neis_auto, tool-window.js).
  let neisOn = false;
  const opensScreen = k => SOON_TABS.indexOf(k) < 0 || (k === 'neis' && neisOn);
  /* TABLET-PC-PAGES-01 (owner 2026-12-16 「태블릿 화면도 만들어줘」): these same screens are shown on a tablet's browser page
     (services/central-chat-sender/public/teacher/tablet.js puts this file on the page and sets window.TMWeb before it).
     In the Windows app window.TMWeb does not exist and nothing below is different. What only the school PC can do stays
     where it is, grey and tagged 「PC 전용」, and a press says PC_ONLY in the toast: the server refuses those routes to a
     tablet, which is never said as 「서버에 연결하지 못했어요」. (Since 2026-12-18 the open left menu lies over the content
     on a tablet: MENU-OVER-01 at the menu's state.) */
  const WEB = window.TMWeb || null;
  const PC_ONLY = '학교 PC에서 할 수 있어요.';
  const pcWhy = () => (WEB ? { text: PC_ONLY, tone: 'muted', hint: true, pc: true } : null);
  // The popups and the jumps whose routes or screens a tablet does not have (Tasks에 추가, 링크 주소 보기·새로 만들기, AI 연결,
  // Google 권한).
  // PHONE-SETTINGS-01 (owner 2026-12-18 「휴대폰에서도 열리게 해.」, the answer to the tablet mockup's 「명단 고치기, 휴일, 설정,
  // 전체 내보내기를 태블릿에서도 열까요?」): 휴일 추가·수정·삭제, 새 학년도 시작, 작년 명단 복사 and 할 일 목록 바꾸기 open on a tablet
  // (each of them calls a server route the server now lets a tablet call: holidays, years/rollover, students, settings,
  // targets/tasklists; none asks the PC program), and the jumps to 명단 · 휴일 · 내 정보 go to the tablet's own 기본 설정
  // screens (tablet.js openLinked). 전체 내보내기 is the page's own exportAll (exportItem).
  const PC_DIALOGS = ['tasks', 'link-show', 'link-renew'];
  const PC_LINKS = ['brity', 'reapprove'];
  const WEB_SCREENS = ['roster', 'holidays', 'profile'];
  const PcTag = () => html`<span class="att-pc-tag">PC 전용</span>`;
  /* TOUCH-LAYER-01 (TABLET-PC-PAGES-01): what a finger needs where a mouse has a right button, a pointer to rest and a
     drag. Every part of it runs from touch events or under (pointer: coarse) only, so a mouse sees and does what it did. */
  const COARSE = window.matchMedia ? window.matchMedia('(pointer: coarse)') : { matches: false };
  const touchUi = () => COARSE.matches;

  const T = {
    RO: '서버에 연결되면 쓸 수 있어요.',
    PICK: '먼저 표에서 줄을 골라 주세요.',
    STALE: '다른 컴퓨터에서 먼저 바뀌어 저장하지 않고 다시 읽었어요. 바뀐 내용을 확인한 뒤 다시 해 주세요.',
    SESSION: 'Teacher Manager에 다시 로그인해 주세요.',
    PERM: 'Google 권한을 다시 승인해 주세요.',
    READ_FAIL: '출결 기록을 읽지 못했어요. 창 위쪽 [새로 읽기] 버튼(↻)을 눌러 주세요.',
    NOT_READ: '확인하지 못했어요',
    LOST_WRITE: '저장됐는지 확인하지 못했어요. 서버에 연결되면 창 위쪽 [새로 읽기] 버튼(↻)을 눌러 확인해 주세요.',
    SAVE_FAILED: '저장하지 못했어요. 창 위쪽 [새로 읽기] 버튼(↻)을 누른 뒤 다시 해 주세요.',
    DUPLICATE: '같은 날 같은 학생의 같은 줄이 이미 있어요. 바뀐 것은 없어요.',
    AI_DUPLICATE: '이미 기록된 내용이라 다시 입력하지 않았어요.',
    IMPORTING: '출결 자료를 가져오는 중이에요. 끝나면 창 위쪽 [새로 읽기] 버튼(↻)을 눌러 주세요.',
    IMPORT_FAILED: '출결 자료 가져오기가 끝나지 않았어요. 가져오기를 다시 실행해 주세요.',
    NO_YEAR: '처음 설정이 끝나지 않았어요.',
    // NEIS-SOON-01 (owner 2026-12-15): the 나이스 row of the menu opens no screen; a press shows this for a moment.
    NEIS_SOON: '곧 서비스됩니다.',
    // INTRO-POPUP-01 (owner 2026-12-15): the two buttons of a menu's first-visit popup.
    INTRO_NEVER: '다시 보지 않기',
    INTRO_CLOSE: '닫기',
    INTRO_LINKS: '링크 보내러 가기',
    AI_LABEL: '자유로운 문장으로 입력하여 AI로 기록하기',
    // VOICE-WINH-01: what the program did, never that a word was recognised (it cannot know).
    VOICE_LABEL: '말로 입력 (Windows 음성 입력)',
    VOICE_TIP: '말로 입력 (Windows 음성 입력, Win+H). 목소리는 Windows가 Microsoft로 보내 글자로 바꿔요.',
    VOICE_ON: 'Windows 음성 입력이 켜졌어요. 말하면 글자로 들어가요.',
    VOICE_AGAIN: 'Windows 음성 입력을 한 번 더 눌렀어요. 듣는 중이었으면 멈추고, 멈춰 있었으면 다시 들어요.',
    VOICE_SENT: 'Windows 음성 입력 키(Win+H)를 보냈어요. 마이크 창이 보이면 말하세요.',
    VOICE_UNKNOWN: 'Windows 음성 입력을 켜지 못했어요. 이유는 확인하지 못했어요.',
    AI_OFF: 'AI 출결 입력을 쓸 수 없어요.',
    ROSTER_EMPTY: '학생·학부모 명단이 비어 있어요.',
    AI_LOCKED: '등록 결과를 확인하지 못한 문장이에요. 창 위쪽 [새로 읽기] 버튼(↻)을 누르거나 문장을 고친 뒤 다시 해 주세요.',
    AI_FAILED: 'AI 출결 입력을 처리하지 못했어요. 잠시 뒤 [AI로 입력]을 다시 눌러 주세요.',
    NOT_ENTERED: '입력되지 않았어요',
    PAINT_FAILED: '화면을 새로 표시하지 못했어요. 프로그램을 다시 열어 주세요.',
    REFRESHING: '새로 읽는 중이에요.'
  };

  const addMonthsClamp = (s, n) => {
    const p = ymd(s), t = new Date(Date.UTC(p[0], p[1] - 1 + n, 1));
    const y = t.getUTCFullYear(), m = t.getUTCMonth() + 1;
    return y + '-' + pad(m) + '-' + pad(Math.min(p[2], lastDayOf(y, m)));
  };
  const mdw = s => md(s) + '(' + WD[dow(s)] + ')';
  const atLong = t => { const k = kst(t); return k ? md(k.slice(0, 10)) + ' ' + k.slice(11) : ''; };
  const atShort = (t, today) => { const k = kst(t); return !k ? '' : k.slice(0, 10) === today ? k.slice(11) : md(k.slice(0, 10)); };
  const readStamp = t => { const k = kst(t); if (!k) return ''; const p = ymd(k.slice(0, 10)); return p[1] + '월 ' + p[2] + '일(' + WD[dow(k.slice(0, 10))] + ') ' + k.slice(11); };
  const kindWord = k => String(k || '').replace('함', '');
  const newRequestId = () => {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 14);
  };



  const reportRange = r => (r.start && r.end && r.end !== r.start ? mdw(r.start) + '~' + mdw(r.end) + ' ' + r.dates.length + '일' : r.start ? mdw(r.start) : '');
  const reportLine = (r, today) => { const t = reportText(r, today), i = t.indexOf(' · '); return i < 0 ? t : html`<b class="att-rname">${t.slice(0, i)}</b><span class="att-rrest">${t.slice(i)}</span>`; };
  const reportText = (r, today) => [r.label, kindWord(r.kind) || '—', reportRange(r), r.periods.join('·'), r.cat, r.note || '—', r.reporter === 'guardian' ? '학부모' : '학생', atLong(r.at)]
    .filter(Boolean).join(' · ');
  // Rows the report becomes: one per school day, and for 결과 one per period (design §6.1).
  const reportRowCount = r => r.dates.length * (r.kind === '결과함' ? Math.max(1, r.periods.length) : 1);
  // SHEET-NEIS-COL-01 (owner 2026-12-17): the 「나이스」 column, where 「등록」 stood. Who put the row in (AI, 학생, 학부모) is no
  // longer shown in the sheet; the data stays. The cell says 「입력」 when the 나이스 자동 입력 entered this student's day in
  // NEIS and read it back equal after [저장] (bridge neis_auto `entered`, neis-entered.json of this account on this PC),
  // and only while the sheet's rows of that student and day are still what was entered (TMNeisCheck.src). Anything else
  // is blank: not entered by this program, changed since, another PC, the tablet or the phone, or a file not read.
  const neisRow = r => ({ date: r.date, n: r.st ? r.st.n : 0, name: r.st && r.st.name ? r.st.name : String(r.label || '').replace(/^\d+번\s*/, ''), cat: r.cat || '', kind: r.kind, period: r.period || '', reason: r.reason || '' });
  const neisNow = new WeakMap();
  const neisMark = (r, D, got) => {
    if (!r || !r.date || !got || !window.TMNeisCheck || !window.TMNeisCheck.src) return null;
    const x = neisRow(r), key = x.date + '|' + x.n + '|' + x.name, was = got[key];
    if (!was || !was.src) return null;
    let now = neisNow.get(D);
    if (!now) neisNow.set(D, now = new Map());
    if (!now.has(key)) now.set(key, window.TMNeisCheck.src(D.rows.filter(q => !q.deletedAt && q.date === x.date).map(neisRow).filter(q => String(q.n) === String(x.n) && q.name === x.name)));
    return now.get(key) === was.src ? html`<span class="att-ai-mark" title="나이스 자동 입력으로 입력함">입력</span>` : null;
  };

  // PARENT-MEMO-01 (owner 2026-12-16): the sheet's last column only says that a 학부모 wrote something to the teacher; the
  // words show while the pointer or the keyboard is on the mark, and a press keeps them (touch has no pointer to rest).
  function MemoMark(p) {
    const [at, setAt] = useState(null), [kept, setKept] = useState(false), btn = useRef(null);
    const show = () => { const b = btn.current && btn.current.getBoundingClientRect(); if (b) setAt({ right: Math.max(8, window.innerWidth - b.right), ...(b.bottom > window.innerHeight * .6 ? { bottom: window.innerHeight - b.top + 6 } : { top: b.bottom + 6 }) }); };
    const hide = () => { setAt(null); setKept(false); };
    useEffect(() => {
      if (!at) return undefined;
      const away = ev => { if (!btn.current || !btn.current.contains(ev.target)) hide(); };
      window.addEventListener('scroll', hide, true);
      window.addEventListener('mousedown', away, true);
      window.addEventListener('touchstart', away, true);   // TOUCH-LAYER-01
      return () => { window.removeEventListener('scroll', hide, true); window.removeEventListener('mousedown', away, true); window.removeEventListener('touchstart', away, true); };
    }, [!!at]);
    return html`<button type="button" class="att-memo" ref=${btn} aria-label=${p.name + ' 학부모 쪽지: ' + p.text} onMouseEnter=${show} onMouseLeave=${() => { if (!kept) hide(); }}
      onFocus=${show} onBlur=${hide} onClick=${ev => { ev.stopPropagation(); if (kept) hide(); else { show(); setKept(true); } }} onKeyDown=${ev => { if (ev.key === 'Escape' && at) { ev.stopPropagation(); hide(); } }}>
      <svg class="att-memo-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8 8 0 0 1-8 8H4l2.2-3.1A8 8 0 1 1 21 12Z"/><path d="M9 10.5h7M9 14h4.5"/></svg>
      ${at ? html`<span class="att-memo-pop" role="tooltip" style=${Object.keys(at).map(k => k + ':' + at[k] + 'px').join(';')}><b>학부모 쪽지</b><span>${p.text}</span></span>` : null}</button>`;
  }

  const titleOf = (D, opts) => D.year + '학년도 ' + (classLabelOf(D.doc) ? classLabelOf(D.doc) + ' ' : '') + WINDOWS[winOf(opts)].name;
  const dlab = r => (r.date ? mdw(r.date) : '(' + r.dateRaw + ')');
  const docPair = r => (r.g === '미제출' && r.h === '미제출' ? '신고서·첨부 미제출' : '신고서 ' + (r.g || '비움') + ' · 첨부 ' + (r.h || '비움'));
  const recLine = r => dlab(r) + ' ' + r.label + ' · ' + (r.cat || '—') + ' · ' + (r.kind || '—') + ' · ' + (r.reason || '—') + (r.period ? ' · ' + r.period : '') + ' · ' + docPair(r);

  /* ---------- one eligibility module (SCREENS "Build notes") ---------- */
  const rawOf = (r, field) => (r.raw && r.raw[field] !== undefined && r.raw[field] !== null ? String(r.raw[field]) : '');
  const E = {
    inRoster: r => !!r.st,
    missing: r => r.g === '미제출' || r.h === '미제출',
    catBad: r => (!!r.cat && CATS.indexOf(r.cat) < 0) || !!rawOf(r, 'category'),
    kindBad: r => (!!r.kind && KINDS.indexOf(r.kind) < 0) || !!rawOf(r, 'kind'),
    periodBad: r => (!!r.period && (r.kind === '결석함' || PERIODS.indexOf(r.period) < 0)) || !!rawOf(r, 'period'),
    docBad: (r, f) => (DOCV.indexOf(r[f]) < 0) || !!rawOf(r, f === 'g' ? 'reportStatus' : 'attachmentStatus'),
    // needsReview: a null date or a value outside the lists.
    review: r => r.needsReview || !r.date || E.catBad(r) || E.kindBad(r) || E.periodBad(r) || E.docBad(r, 'g') || E.docBad(r, 'h'),
    canDelete: r => !r.deletedAt && !(r.reminder && r.reminder.state === '발송중'),
  };
  const holidayYears = D => [D.cal.sy, D.cal.sy + 1];
  const HOLIDAY_SHOWN_YEARS = [2026, 2027, 2028, 2029, 2030];
  const holidaysMissing = D => holidayYears(D).filter(y => !D.holidays.some(x => x.d.slice(0, 4) === String(y)));
  const holidayPreset = (D, y) => (y === D.cal.sy ? y + '-03-01' : y + '-01-01');
  function topReasons(D, limit) {
    const count = new Map(), last = new Map();
    D.rows.forEach(r => {
      const k = r.reason.trim();
      if (!k) return;
      count.set(k, (count.get(k) || 0) + 1);
      if (!last.has(k) || r.date > last.get(k)) last.set(k, r.date);
    });
    return Array.from(count.keys()).sort((a, b) => count.get(b) - count.get(a) || (last.get(b) > last.get(a) ? 1 : last.get(b) < last.get(a) ? -1 : (a > b ? 1 : -1))).slice(0, limit);
  }

  /* What needs the teacher, by where it is shown: the app reports (s10) in 출결관리, and in 연결 → 출결 a write to Google
     whose result nobody knows (s1). GCHAT-REMOVE-01 (owner 2026-12-17 「구글 챗 전부 다 정리해, 없애버려.」, 「이메일 칸도
     없애」): nothing is sent through Google Chat, so a stored record of an old Chat send (an effect of another kind, an old
     workbook's send, an earlier year's open send) is no task any more and is left unread here; a student without a Google
     email is no task either. */
  const OPEN_KINDS = ['report-doc', 'task'];
  function workItems(D) {
    const s1 = [], nowMs = Date.parse(String(D.raw.serverNow || ''));
    D.effects.filter(x => OPEN_KINDS.indexOf(x.kind) >= 0 && (x.phase === 'NEEDS_DECISION' || (x.phase === 'DISPATCHED_OR_UNKNOWN' && !(nowMs - Date.parse(String(x.admittedAt || x.updatedAt || '')) < UNKNOWN_AFTER_MS))))
      .forEach(x => s1.push({ t: 'effect', k: 'e:' + x.id, id: x.id, label: spaceLabel(x.label), at: x.admittedAt || x.updatedAt || '', kind: x.kind, refs: x.targetRefs }));
    // AL10 (2026-11-11 design §6.3): a student's submission waits for the teacher's 기록하기 (O5).
    const s10 = D.reports.filter(x => x.state === 'submitted');
    const workCount = s1.length;
    const repCount = s10.length;
    return { s1, s10, workCount, repCount, partial: !D.complete };
  }

  // One prepared copy per read answer: the 연결 check asks for the same answer on every Home paint.
  const summaryCache = new WeakMap();
  function summarized(answer) {
    let made = summaryCache.get(answer);
    if (!made) { const D = prepare(answer); made = { D, W: workItems(D) }; summaryCache.set(answer, made); }
    return made;
  }
  // WORK-CONNECT-01: the counts behind the 연결 tile's check row. null while the year is not read whole (C6·C8).
  function connectWork(answer) {
    if (!answer || typeof answer !== 'object' || !answer.year) return null;
    const D = summarized(answer).D, W = summarized(answer).W;
    if (!D.complete) return null;
    return { count: W.workCount, undecided: W.s1.length };
  }

  /* ---------- views over the rows ---------- */
  const newView = () => ({ period: '', ym: '', wk: '', custom: null, stu: '', cat: '', kind: '', q: '', trendTable: false });
  // 출결 기록 is a sheet of one month at a time (D26, D27); 종합 keeps its period in the view above.
  const newRec = () => ({ ym: '', sort: { key: 'date', dir: 1 } });
  const monthYm = (cal, m) => (m >= 3 ? cal.sy : cal.sy + 1) + '-' + pad(m);

  /* ---------- the sheet's input: dates and students as typed, the row being entered ---------- */
  // SHEET-PLUS-01 (owner 2026-12-11): also "11 26", "1126" (four digits = month and day), "11,26", "11_26",
  // "2026년 11월 26일" and "11/26/2026". Spaces between numbers are a separator, so they are read before they go.
  // Three digits ("126") could be 1/26 or 12/6 and are not read.
  function parseDateInput(text, ym, cal) {
    const t = String(text || '').replace(/\(.*?\)/g, '').trim()
      .replace(/\s*년\s*/g, '-').replace(/\s*월\s*/g, '-').replace(/\s*일\s*$/, '')
      .replace(/\s*([-./,_])\s*/g, '$1').replace(/\s+/g, '-').replace(/[.일]$/, '');
    const SEP = '[-./,_]';
    let y = 0, m = 0, d = 0, a = new RegExp('^(\\d{4})' + SEP + '(\\d{1,2})' + SEP + '(\\d{1,2})$').exec(t);
    if (a) { y = Number(a[1]); m = Number(a[2]); d = Number(a[3]); }
    else if ((a = new RegExp('^(\\d{1,2})' + SEP + '(\\d{1,2})' + SEP + '(\\d{4})$').exec(t))) { m = Number(a[1]); d = Number(a[2]); y = Number(a[3]); }
    else if ((a = new RegExp('^(\\d{1,2})' + SEP + '(\\d{1,2})$').exec(t)) || (a = /^(\d{2})(\d{2})$/.exec(t))) { m = Number(a[1]); d = Number(a[2]); y = m >= 3 ? cal.sy : cal.sy + 1; }
    else if ((a = /^(\d{4})(\d{2})(\d{2})$/.exec(t))) { y = Number(a[1]); m = Number(a[2]); d = Number(a[3]); }
    else if ((a = /^(\d{1,2})$/.exec(t)) && ym) { y = Number(ym.slice(0, 4)); m = Number(ym.slice(5, 7)); d = Number(a[1]); }
    else return '';
    if (m < 1 || m > 12 || d < 1 || d > lastDayOf(y, m)) return '';
    return y + '-' + pad(m) + '-' + pad(d);
  }
  const studentQuery = text => String(text || '').replace(/\s+/g, '').replace(/^(\d+)번/, '$1');
  function findStudents(D, text) {
    const q = studentQuery(text), list = D.students.filter(s => s.status === '재적');
    if (!q) return list;
    const num = /^\d+$/.test(q) ? Number(q) : null;
    const rank = s => {
      if (num !== null) return s.n === num ? 0 : String(s.n).indexOf(q) === 0 ? 1 : 9;
      if (studentQuery(s.label) === q || s.raw === q || s.name === q) return 0;
      if (s.label.indexOf(q) === 0 || s.raw.indexOf(q) === 0 || s.name.indexOf(q) === 0) return 2;
      return s.label.indexOf(q) >= 0 || s.raw.indexOf(q) >= 0 ? 3 : 9;
    };
    return list.map(s => [rank(s), s]).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0] || a[1].n - b[1].n).map(x => x[1]);
  }
  function resolveStudent(D, text) {
    const q = studentQuery(text), found = findStudents(D, text);
    if (!q || !found.length) return null;
    if (/^\d+$/.test(q)) return found.find(s => s.n === Number(q)) || null;
    const exact = found.filter(s => studentQuery(s.label) === q || s.raw === q || s.name === q);
    return exact.length === 1 ? exact[0] : found.length === 1 && !/^\d/.test(q) ? found[0] : null;
  }
  const dateInYear = (date, D) => isDateKey(date) && date >= D.cal.start && date <= D.cal.end;
  /* SHEET-PLUS-01 (owner 2026-12-11 「맨 아래 … 직접 수기로 입력하거나 하는 그런 기능 자체를 없애버려」): the sheet's bottom
     input row is gone; a new row is entered in the [+] popup 「출결 입력」. The popup's form: today's date on today's
     month; 구분 and 종류 start empty and must be picked (NEWROW-BLANK-01); 신고서 and 첨부 start 미제출. */
  const plusDefaults = (D, rec) => ({ studentText: '', start: D && D.cal.inYear && rec.ym === D.cal.thisYm ? monOf(D.today) + '월 ' + Number(D.today.slice(8, 10)) + '일(' + WD[dow(D.today)] + ')' : '', end: '', cat: '', kind: '', periods: [], reason: '', g: '미제출', h: '미제출' });
  const isSchoolDay = (d, off) => dow(d) !== 0 && dow(d) !== 6 && !off.has(d);
  // What the popup would write now: one row per date (per period for 결과), and why it cannot yet. One day as typed is
  // written as typed; a range keeps its school days only (weekends and holidays out, as a report's range, reportPlan).
  function plusPlan(f, D, ym) {
    const student = resolveStudent(D, f.studentText), start = parseDateInput(f.start, ym, D.cal);
    const endText = String(f.end || '').trim(), end = endText ? parseDateInput(endText, start ? start.slice(0, 7) : ym, D.cal) : start;
    const one = f.kind === '지각함' || f.kind === '조퇴함', many = f.kind === '결과함';
    const periods = f.kind === '결석함' || !f.kind ? [] : one ? f.periods.slice(0, 1) : PERIODS.filter(x => x && f.periods.indexOf(x) >= 0);
    const dates = [];
    if (start && end && start === end) dates.push(start);
    else if (start && end && start < end && span(start, end) <= 60) {
      const off = new Set(D.holidays.map(x => x.d));
      for (let d = start; d <= end; d = addDays(d, 1)) if (isSchoolDay(d, off)) dates.push(d);
    }
    const why = !student ? '학생을 골라 주세요.'
      : !String(f.start || '').trim() ? '시작 날짜를 적어 주세요.' : !start ? '시작 날짜를 읽지 못했어요.'
      : !end ? '종료 날짜를 읽지 못했어요.' : end < start ? '종료 날짜는 시작 날짜 이후여야 해요.'
      : span(start, end) > 60 || dates.length > 10 ? '한 번에 10일까지 기록할 수 있어요.'
      : !dates.length ? '학교 가는 날이 없어요. 날짜를 다시 골라 주세요.'
      : dates.some(d => !dateInYear(d, D)) ? '날짜는 이번 학년도 안에서 골라 주세요.'
      : !f.kind ? '종류를 골라 주세요.' : !f.cat ? '구분을 골라 주세요.'
      : one && periods.length !== 1 ? '교시를 하나 골라 주세요.' : many && !periods.length ? '빠진 교시를 골라 주세요.'
      : !String(f.reason || '').trim() ? '사유를 입력해 주세요.' : '';
    const items = [];
    dates.forEach(date => (many ? periods : [one ? periods[0] || '' : '']).forEach(period => items.push({ date, period })));
    return { student, start, end, dates, periods, one, many, items, why };
  }
  function savedRowProblem(f, D) {
    if (f.dateText !== undefined || (f.date !== undefined && !dateInYear(f.date, D))) return { text: '날짜는 이번 학년도 안에서 골라 주세요.', field: 'date' };
    if (f.studentText !== undefined || (f.studentId !== undefined && !f.studentId)) return { text: '학생을 골라 주세요.', field: 'student' };
    return null;
  }
  // Only what the teacher touched, compared with the row as it is now: a field nobody touched is never sent back.
  function changesOf(r, f) {
    const out = {};
    if (f.date !== undefined && f.date && f.date !== r.date) out.date = f.date;
    if (f.studentId !== undefined && f.studentId && f.studentId !== r.studentId) out.studentId = f.studentId;
    if (f.cat !== undefined && f.cat !== r.cat) out.category = f.cat;
    if (f.kind !== undefined && f.kind !== r.kind) out.kind = f.kind;
    if (f.reason !== undefined && f.reason.trim() !== r.reason.trim()) out.reason = f.reason.trim();
    const period = (f.kind ?? r.kind) === '결석함' ? '' : f.period;
    if (period !== undefined && period !== r.period) out.period = period;
    if (f.g !== undefined && f.g !== r.g) out.reportStatus = f.g;
    if (f.h !== undefined && f.h !== r.h) out.attachmentStatus = f.h;
    return out;
  }
  function rowVals(draft, r, defaults) {
    const base = r ? { date: r.date, studentId: r.studentId, cat: r.cat, kind: r.kind, reason: r.reason, period: r.period, g: r.g, h: r.h } : defaults;
    return draft ? Object.assign({}, base, draft.f) : base;
  }
  // Only unsaved edits whose exact row was deleted elsewhere are exposed here (D29).
  // This recovers the teacher's draft; it is no deleted-records list and restores/writes nothing.
  function deletedDrafts(D, drafts) {
    return D.deleted.filter(r => drafts[r.id]).map(r => {
      const v = rowVals(drafts[r.id], r), student = D.byId.get(v.studentId);
      return { id: r.id, text: recLine(Object.assign({}, r, v, {
        date: v.dateText !== undefined ? '' : v.date,
        dateRaw: v.dateText !== undefined ? v.dateText : r.dateRaw,
        label: v.studentText !== undefined ? v.studentText : student ? student.label : r.label
      })) };
    });
  }


  /* ---------- small parts ---------- */
  const Chip = p => html`<span class=${'att-chip att-' + p.tone + (p.wrap ? ' att-chip-wrap' : '')} title=${p.title || null}>${p.children}</span>`;
  const faint = t => html`<span class="att-faint">${t}</span>`;
  // One written action per button. A button that cannot act stays focusable and says why when pressed (G7).
  function Btn(p) {
    const why = p.why || null;
    return html`<button type="button" class=${p.cls} title=${p.title || null} tabindex=${p.tabindex === undefined ? null : p.tabindex}
      aria-disabled=${why ? 'true' : null} aria-label=${p.label || null} disabled=${p.disabled ? true : null}
      data-primary=${p.primary ? '1' : null} data-autofocus=${p.autofocus ? '1' : null} data-cancel=${p.cancel ? '1' : null} data-edit=${p.edit ? '1' : null}
      onClick=${ev => { if (why) { ev.preventDefault(); p.ctx.explain(why); return; } if (p.onClick) p.onClick(ev); }}>${p.children}</button>`;
  }
  const FixBtn = p => (p.fix ? html`<button type="button" class="att-btn-quiet att-btn-sm" onClick=${p.fix.run}>${p.fix.label}</button>` : null);
  /* MORE-MENU-01 (owner 2026-12-08): every button of 출결관리 that does not send sits in one [더보기] menu at the right
     end of its row or card head. items: { label, run, why, danger, line }. An item that cannot be used now stays in the
     menu, grey, and says why on hover and on press (ctx.explain: a hint is the toast, HINT-TOAST-01); nothing disappears.
     `line` draws a divider above the item (삭제). Any press outside, any item press and Esc close the menu. */
  const MORE_DOTS = html`<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>`;
  /* RIGHT-CLICK-01 (owner 2026-12-10 「네, 구현해」, mockup prototype-2026-12-10-right-click-menu.html): a right-click
     on a row, a cell or a card opens that place's own [더보기] at the pointer, with the same items, grey reasons and the
     line above 삭제. The place carries data-ctx-more="<key>" and its MoreMenu the same `at`. `onAt(target)` runs first:
     a row that is not chosen is chosen alone (as in Excel); a row that cannot be chosen opens nothing (false). Text
     being typed keeps its own right-click. The [더보기] button stays. */
  const moreAt = new Map();
  // The sheet's cells are text boxes: a right-click on one opens the row's menu unless the teacher was already typing
  // in it (it had the focus before the press) or it is a box of its own (search, filters), not a cell of a row.
  let focusBeforeRight = null;
  document.addEventListener('mousedown', ev => { if (ev.button === 2) focusBeforeRight = document.activeElement; }, true);
  // The menu of the place under `t`, or null: text being typed (`typing`: the box that had the focus) keeps its own.
  const menuUnder = (t, typing) => {
    const area = t && t.closest ? t.closest('[data-ctx-more]') : null;
    if (!area || t.closest('textarea,select,[contenteditable="true"]')) return null;
    if (t.matches('input:not([type="checkbox"])') && (t === typing || !t.closest('tr[data-rid]'))) return null;
    return moreAt.get(area.getAttribute('data-ctx-more')) || null;
  };
  let touchAt = 0;
  document.addEventListener('contextmenu', ev => {
    const t = ev.target, open = menuUnder(t, focusBeforeRight);
    if (!open) return;
    ev.preventDefault();
    // TOUCH-LAYER-01: a held finger makes this event too (Android, Windows touch). Its menu opens when the finger lifts
    // (the touch listeners below), so the event only loses the browser's own menu here.
    if (ev.pointerType === 'touch' || Date.now() - touchAt < 1200) return;
    open(ev.clientX, ev.clientY, t);
  });
  /* TOUCH-LAYER-01 (owner 2026-12-16, mockup prototype-2026-12-16-tablet.html): a finger held 0.5 s on a place that has a
     right-click menu opens that menu when the finger lifts, at the finger. The row under the finger turns grey when the
     0.5 s are over. A finger that moves more than 10px is scrolling and opens nothing. Listened on touch events only. */
  const LONG_PRESS_MS = 500, LONG_PRESS_MOVE = 10;
  let held = null, tipEl = null;
  const heldEnd = () => { if (!held) return; clearTimeout(held.timer); if (held.mark) held.mark.classList.remove('att-held'); held = null; };
  const tipEnd = () => { if (tipEl) { tipEl.remove(); tipEl = null; } };
  document.addEventListener('touchstart', ev => {
    touchAt = Date.now();
    heldEnd(); tipEnd();
    if (ev.touches.length !== 1) return;
    const t = ev.target, open = menuUnder(t, document.activeElement);
    if (!open || (t.closest && t.closest('.att-grip,.att-more'))) return;
    const at = ev.touches[0], now = { x: at.clientX, y: at.clientY, t, open, armed: false, mark: t.closest('tr[data-rid],[data-lk],[data-lks],.att-mk-row') };
    now.timer = setTimeout(() => { if (held !== now) return; now.armed = true; if (now.mark) now.mark.classList.add('att-held'); }, LONG_PRESS_MS);
    held = now;
  }, { capture: true, passive: true });
  document.addEventListener('touchmove', ev => {
    const at = ev.touches[0];
    if (held && (!at || Math.abs(at.clientX - held.x) > LONG_PRESS_MOVE || Math.abs(at.clientY - held.y) > LONG_PRESS_MOVE)) heldEnd();
  }, { capture: true, passive: true });
  document.addEventListener('touchcancel', heldEnd, true);
  document.addEventListener('touchend', ev => {
    const now = held;
    if (!now) return;
    heldEnd();
    if (!now.armed) return;
    if (ev.cancelable) ev.preventDefault();   // the long press is not also a press on what is under it
    now.open(now.x, now.y, now.t);
  }, { capture: true, passive: false });
  // There is no pointer to rest on a cut word, so a press on it shows the whole text (what `title` shows a mouse). Only
  // after a touch, only on text that is cut, and never on a button or a box (their press is their own).
  document.addEventListener('click', ev => {
    if (Date.now() - touchAt > 1200) return;
    const t = ev.target, el = t && t.closest ? t.closest('.att [title]') : null;
    if (!el || el.closest('button,a,input,select,textarea,label') || el.scrollWidth <= el.clientWidth + 1) return;
    const text = el.getAttribute('title'), host = el.closest('.att');
    if (!text || !host) return;
    const b = el.getBoundingClientRect(), tip = document.createElement('div');
    tip.className = 'att-tip';
    tip.setAttribute('role', 'tooltip');
    tip.textContent = text;
    host.appendChild(tip);
    const size = tip.getBoundingClientRect();
    tip.style.left = Math.round(Math.max(8, Math.min(b.left, window.innerWidth - size.width - 8))) + 'px';
    tip.style.top = Math.round(b.bottom + 6 + size.height <= window.innerHeight - 8 ? b.bottom + 6 : Math.max(8, b.top - 6 - size.height)) + 'px';
    tipEl = tip;
  }, true);
  window.addEventListener('scroll', tipEnd, true);
  // The row's own ⋮ at its right end (a sheet row has no [더보기] button: its menu is the right-click's). It opens the same
  // menu, under the button, after choosing the row as a right-click does (pickOnRight).
  const rowMore = ev => { ev.stopPropagation(); const b = ev.currentTarget.getBoundingClientRect(), open = moreAt.get('sheet'); if (open) open(b.right, b.bottom + 4, ev.currentTarget); };
  const RowMore = p => html`<td class="att-rowmore">${p.r.date ? html`<button type="button" class="att-more att-rowmore-b" aria-haspopup="menu" aria-label=${p.name + ' 줄 작업'} onClick=${rowMore}>${MORE_DOTS}</button>` : null}</td>`;
  // A row of a sheet-like table under a right-click: chosen alone unless it is chosen already (RIGHT-CLICK-01).
  function pickOnRight(ctx, t, can) {
    const tr = t.closest('tr[data-rid]'), id = tr && tr.getAttribute('data-rid');
    if (!id || !can(id)) return false;
    if (!ctx.S.sel.has(id)) ctx.set({ sel: new Set([id]), anchor: id });
    return true;
  }
  function MoreMenu(p) {
    const ctx = p.ctx, [open, setOpen] = useState(false), [at, setAt] = useState(null), box = useRef(null), pop = useRef(null), last = useRef(p);
    last.current = p;
    useEffect(() => {
      if (!p.at) return undefined;
      const show = (x, y, target) => {
        const hook = last.current.onAt;
        if (hook && hook(target) === false) return;
        setAt({ x, y });
        setOpen(true);
      };
      moreAt.set(p.at, show);
      return () => { if (moreAt.get(p.at) === show) moreAt.delete(p.at); };
    }, [p.at]);
    // A menu at the pointer stays inside the window: it opens to the left of or above the pointer when it would not fit.
    useLayoutEffect(() => {
      const el = pop.current;
      if (!open || !at || !el) return;
      const r = el.getBoundingClientRect();
      el.style.left = Math.max(8, r.right > window.innerWidth - 8 ? at.x - r.width : at.x) + 'px';
      el.style.top = Math.max(8, r.bottom > window.innerHeight - 8 ? at.y - r.height : at.y) + 'px';
    }, [open, at]);
    useEffect(() => {
      if (!open) return undefined;
      const away = ev => { if (box.current && !box.current.contains(ev.target)) setOpen(false); };
      // A right-click menu of a bare row was not opened from the hidden button, so Esc does not move the focus onto it
      // (that would draw the hidden ⋮ with a focus ring on the sheet).
      const key = ev => { if (ev.key !== 'Escape') return; ev.stopPropagation(); ev.preventDefault(); setOpen(false); if (at && p.bare) { const a = document.activeElement; if (a && a.blur && box.current && a.closest && a.closest('tr[data-rid]')) a.blur(); return; } const b = box.current && box.current.querySelector('.att-more'); if (b) b.focus(); };
      document.addEventListener('mousedown', away, true);
      document.addEventListener('touchstart', away, true);   // TOUCH-LAYER-01: a finger that starts to scroll outside closes it too
      document.addEventListener('keydown', key, true);
      return () => { document.removeEventListener('mousedown', away, true); document.removeEventListener('touchstart', away, true); document.removeEventListener('keydown', key, true); };
    }, [open, at]);
    const items = (p.items || []).filter(Boolean);
    // SHEET-PLUS-01 (owner 2026-12-11): `bare` shows no [더보기] button; the same items open on a right-click. The button
    // stays for the keyboard and screen readers, out of sight until it takes the keyboard focus (att-more-sr).
    return html`<span class=${'att-mwrap' + (p.bare ? ' att-mwrap-bare' : '')} ref=${box}><button type="button" class=${'att-more' + (p.bare ? ' att-more-sr' : '')} aria-haspopup="menu" aria-expanded=${open ? 'true' : 'false'}
        aria-label=${p.label || (p.bare ? '줄 작업' : '더보기')} title=${p.bare ? null : '더보기'} onClick=${() => { setAt(null); setOpen(!open); }}>${MORE_DOTS}</button>
      ${open ? html`<span class=${'att-mmenu' + (at ? ' att-mmenu-at' : '')} ref=${pop} style=${at ? 'left:' + at.x + 'px;top:' + at.y + 'px' : null} role="menu">${items.map((it, i) => html`${it.line ? html`<span class="att-msep" role="separator" key=${'s' + i}></span>` : null}
        <button type="button" key=${i} role="menuitem" class=${'att-mi' + (it.danger ? ' att-mi-danger' : '')} aria-disabled=${it.why ? 'true' : null} title=${it.why ? it.why.text : null}
          onClick=${() => { setOpen(false); if (it.why) ctx.explain(it.why); else it.run(); }}>${it.label}${it.why && it.why.pc ? html`<${PcTag} />` : null}</button>`)}</span>` : null}</span>`;
  }
  /* LIST-PAGE-01 (owner 2026-12-08): a list longer than ten rows is paged. Number buttons; 「이전」·「다음」 at the ends
     are plain words, not buttons with a box. `page` is 0-based. Nothing is drawn for a single page.
     `arrows` (owner 2026-12-15 「게시판처럼 1234,,,, 하고 < > (버튼 말고)」, 최근 2주 처리한 신고): the ends are the plain
     glyphs ‹ ›, and a single page is drawn too (「‹ 1 ›」, both ends off).
     LIST-PAGE-02 (owner 2026-12-18 「계속 늘어날수록 페이지가 아래로 넘어가지 않게 … < 1,2,3 ... >」): `many` with
     `arrows` is the same 「‹ 1 2 3 … ›」 drawn only when there is more than one page. */
  const PAGE_ROWS = 10;
  function Pager(p) {
    const pages = p.arrows ? Math.max(1, p.pages) : p.pages, page = p.page;
    if (pages <= 1 && (!p.arrows || p.many)) return null;
    const from = Math.max(0, Math.min(page - 3, pages - 7)), nums = [];
    for (let i = from; i < Math.min(pages, from + 7); i++) nums.push(i);
    const word = (label, to) => html`<button type="button" class=${'att-pgt' + (p.arrows ? ' att-pga' : '')} aria-label=${p.arrows ? label : null} aria-disabled=${to < 0 || to >= pages ? 'true' : null} onClick=${() => { if (to >= 0 && to < pages) p.set(to); }}>${p.arrows ? (to < page ? '‹' : '›') : label}</button>`;
    return html`<nav class="cap-pages att-pages" aria-label=${p.label}>${word('이전', page - 1)}
      ${nums.map(i => html`<button type="button" key=${i} class=${'att-pgn' + (i === page ? ' current' : '')} aria-current=${i === page ? 'page' : null} aria-label=${(i + 1) + '쪽'} onClick=${() => p.set(i)}>${i + 1}</button>`)}
      ${word('다음', page + 1)}</nav>`;
  }
  // The notice slot. Sticky, because a press in a scrolled table must still show its reason (C11). It keeps
  // its place in the flow; the table bar and header sit under it through --noteh.
  function NoticeSlot(p) {
    const ctx = p.ctx, n = ctx.S.notice, box = useRef(null);
    useLayoutEffect(() => {
      const el = box.current, body = el && el.closest('.att-body');
      if (body) body.style.setProperty('--noteh', (n ? el.offsetHeight : 0) + 'px');
    });
    return html`<div class=${'att-nslot' + (n ? ' att-nslot-on' : '')} ref=${box}>${n ? html`<div class=${'att-notice att-nrow att-' + (n.tone || 'warn')} role="status">
      <span class="att-notice-tx">${n.text}</span><${FixBtn} fix=${n.fix} />
      <button type="button" class="att-ic-btn" aria-label="안내 닫기" onClick=${() => ctx.set({ notice: null })}>✕</button></div>` : null}</div>`;
  }
  function DraftRecovery(p) {
    const ctx = p.ctx, entries = deletedDrafts(ctx.D, ctx.S.drafts);
    if (!entries.length) return null;
    return html`<div class="att-draft-recovery" role="status">${entries.map(entry => html`<div class="att-notice att-warn" key=${entry.id}>
      <div class="att-nrow"><${Chip} tone="warn">확인 필요</${Chip}><span class="att-notice-tx">${T.STALE.slice(0, T.STALE.indexOf('.') + 1)}</span></div>
      <div class="att-nrow"><textarea readonly rows="2" aria-label="출결 기록" value=${entry.text}></textarea>
        <button type="button" class="att-btn-quiet att-btn-sm" onClick=${ev => {
          const box = ev.currentTarget.previousElementSibling;
          box.focus(); box.select();
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(entry.text).catch(err => { console.error(err); box.focus(); box.select(); });
        }}>복사</button></div></div>`)}</div>`;
  }
  // VOICE-WINH-01 (owner 2026-12-04 「마이크는 아까 것이 더 좋아. 버튼만 없애고 아까 이모지? 써.」): the line-drawn microphone of the
  // first build, with no button surface around it.
  const MicIcon = () => html`<svg class="att-mic-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"></rect><path d="M5.5 11a6.5 6.5 0 0 0 13 0"></path><path d="M12 17.5V21"></path><path d="M8.5 21h7"></path></svg>`;
  const RefreshIcon = () => html`<svg class="att-refresh-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"></path><path d="M21 3v5h-5"></path></svg>`;

  /* ---------- memory that outlives one mount: the window's place and the sentence ---------- */
  // gen counts the times the memory was dropped: a result that began before forget() must not write into the memory after it.
  const memo = { menuOpen: {}, reportDup: {}, places: {}, aiText: '', aiq: [], aiWorker: null, aiListener: null, aiReplays: new Set(), locks: {}, drafts: {}, rowNote: {}, seq: 0, mountSeq: 0, gen: 1 };
  function forget() {
    memo.aiq.forEach(e => uiEvent(e.owner || {}, 'removed', { queueId: e.id, stage: 'removed', state: 'removed' }));
    memo.gen += 1; memo.reportDup = {}; memo.places = {}; memo.aiText = ''; memo.aiq = []; memo.aiWorker = null; memo.aiListener = null; memo.aiReplays = new Set(); memo.locks = {}; memo.drafts = {}; memo.rowNote = {};
    reportMaking.clear();
    reportDocShown = ''; reportDocOpen = false; reportDocRedraw = null;
  }
  function uiEvent(opts, event, extra) {
    if (!opts.diagnostic) return;
    try { opts.diagnostic(Object.assign({ event, mountId: opts.mountId, generation: opts.generation || memo.gen }, extra)); }
    catch (err) { console.error(err); }
  }
  function publishQueue() { if (memo.aiListener) { try { memo.aiListener(); } catch (err) { console.error(err); } } }
  // Accepted work belongs to the account generation, not to a DOM mount. A replacement window
  // subscribes to these same entries and completions; it never starts the running request again.
  async function pumpAcceptedAi() {
    if (memo.aiWorker) return;
    const entry = memo.aiq.find(e => e.state === 'waiting');
    if (!entry) return;
    const worker = { gen: memo.gen, id: entry.id };
    memo.aiWorker = worker;
    memo.aiq = memo.aiq.map(e => e.id === entry.id ? Object.assign({}, e, { state: 'running' }) : e);
    uiEvent(entry.owner, 'pump_start', { queueId: entry.id, stage: 'pump_start', state: 'running' });
    publishQueue();
    let out;
    // AI-SHOWN-01 (owner 2026-12-02): while it runs, the line names the AI and model the sentence is sent to.
    // The press reports them just before its send; this reads that report (memory only) a few times.
    const token = 'aiq-' + Date.now().toString(36) + '-' + entry.id;
    const ask = entry.owner && typeof entry.owner.aiProgress === 'function' ? entry.owner.aiProgress : null;
    const watch = { on: !!ask };
    if (ask) (async () => {
      for (let i = 0; i < 40 && watch.on; i++) {
        await new Promise(r => setTimeout(r, 500));
        if (!watch.on) return;
        let label = '';
        try { label = await ask(token); } catch (_) { label = ''; }
        if (!watch.on || worker.gen !== memo.gen || memo.aiWorker !== worker) return;
        if (typeof label === 'string' && label) {
          memo.aiq = memo.aiq.map(e => e.id === entry.id && e.state === 'running' ? Object.assign({}, e, { ai: label.slice(0, 60) }) : e);
          publishQueue();
          return;
        }
      }
    })();
    try { out = aiOutcome(await entry.run({ sentence: entry.text, year: entry.year, month: entry.month || '', progress_token: token })); }
    catch (err) { console.error(err); out = aiOutcome(null); }
    finally { watch.on = false; }
    if (worker.gen !== memo.gen || memo.aiWorker !== worker) return;
    memo.aiWorker = null;
    memo.aiq = memo.aiq.map(e => e.id === entry.id ? Object.assign({}, e, { state: 'completed', outcome: out, doneAt: Date.now() }) : e);
    const state = out.state === 'applied' || out.state === 'confirm' ? 'success' : out.state === 'unknown' ? 'uncertain' : out.state === 'blocked' ? 'blocked' : out.state === 'stale' ? 'stale' : 'error';
    uiEvent(entry.owner, 'answer', { queueId: entry.id, stage: 'answer', state });
    publishQueue();
    pumpAcceptedAi();
  }

  function initialState(opts) {
    // Each window keeps its own place. A jump from the other window names its tab (startTab).
    const win = winOf(opts), tabs = WINDOWS[win].tabs;
    const start = !opts.card && tabs.indexOf(opts.startTab) >= 0 && opensScreen(opts.startTab) ? opts.startTab : '';
    const place = opts.card || start ? null : memo.places[win] || null;
    if (!opts.card) memo.places[win] = null;
    // A note's fix belongs to the mount that made it.
    const notes = {};
    Object.keys(memo.rowNote).forEach(k => { notes[k] = { text: memo.rowNote[k].text, tone: memo.rowNote[k].tone }; });
    memo.rowNote = notes;
    return {
      snap: opts.initialRead && opts.initialRead.year && opts.initialRead.complete === true ? opts.initialRead : null,
      reading: false, readError: '', stateNote: '', net: 'ok', readAt: '',
      tab: start || (place && tabs.indexOf(place.tab) >= 0 && opensScreen(place.tab) ? place.tab : tabs[0]), view: place ? place.view : newView(), rec: place ? place.rec : newRec(),
      restoreTop: place && place.tab !== 'rec' ? place.scrollTop : 0,
      sheetGo: place && place.tab === 'rec' ? { seq: 1, top: place.scrollTop } : { seq: 1, center: true, focus: true },
      sel: new Set(), anchor: null, notice: null, dialog: null, dialogBusy: false, dlgNotice: null, lb: null, pop: null, toast: null,
      busy: {}, locks: memo.locks, flash: {}, remotePending: false,
      drafts: memo.drafts, rowNote: notes,
      miAll: false, short: false,
      setEdit: null, setBusy: false, holiday: { year: '', kind: '', q: '' },
      aiText: memo.aiText, aiNoKey: false,
      aiq: memo.aiq, reportDup: memo.reportDup,
      // REPORT-LIST-01: the ticked reports, the one open at the right and the corrections not yet put in (this mount only).
      rep: { picked: new Set(), focus: '', forms: {}, running: false }
    };
  }

  /* ---------- what a write's answer means ---------- */
  const NOT_WRITTEN_5XX = new Set(['GOOGLE_LIST_UNAVAILABLE']);
  function classifyWrite(reply) {
    const status = Number(reply && reply.status) || 0;
    const body = reply && reply.body && typeof reply.body === 'object' ? reply.body : null;
    const code = body && body.error ? String(body.error) : '';
    if (status >= 200 && status < 300 && body && !code) return { kind: 'ok', body };
    if (!status || (reply && reply.unknown)) return { kind: 'unknown' };
    if (status === 401) return { kind: 'session', code };
    // A 5xx without a code that says nothing was written may have committed (C7).
    if (status >= 500 && !NOT_WRITTEN_5XX.has(code)) return { kind: 'unknown' };
    if (code === 'STALE') return { kind: 'stale' };
    if (!code) return { kind: 'unknown' };
    return { kind: 'refused', code, message: body && body.message ? String(body.message) : '', details: body || {} };
  }
  function refusalText(out, year) {
    if (out.message) return out.message;
    switch (out.code) {
      case 'ATTENDANCE_DUPLICATE': return T.DUPLICATE;
      case 'IMPORT_IN_PROGRESS': return T.IMPORTING;
      case 'YEAR_READ_ONLY': return earlierYearText(year);
      case 'TARGET_UNAVAILABLE': return '할 일 목록을 찾지 못했어요.';
      case 'GOOGLE_LIST_UNAVAILABLE': return '목록을 불러오지 못했어요';
      case 'GOOGLE_PERMISSION_REQUIRED': return T.PERM;
    }
    return T.SAVE_FAILED;
  }
  const earlierYearText = year => year + '학년도 자료를 보고 있어요. 결과 확인만 할 수 있어요.';

  /* Only this function knows the answer shape of options.aiInput (dashboard/attendance_ai.py). */
  function aiOutcome(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const rows = (Array.isArray(r.rows) ? r.rows : []).filter(x => x && typeof x === 'object');
    const state = ['applied', 'confirm', 'check_required', 'blocked', 'stale', 'expired', 'unavailable', 'signin_required'].indexOf(r.state) >= 0 ? r.state : 'unknown';
    const confirm = r.confirm && typeof r.confirm === 'object' ? r.confirm : null;
    return {
      state, message: String(r.message || ''), rows, updated: r.updated_existing === true, code: String(r.code || ''),
      fix: String(r.fix || ''), replay: r.resume || null, calendarYear: Number(r.calendar_year) || 0,
      confirm: state === 'confirm' && confirm && rows.length ? confirm : null
    };
  }
  const CHANGE_LABEL = { date: '날짜', studentLabel: '번호+이름', category: '구분', kind: '종류', reason: '사유', period: '교시', reportStatus: '신고서', attachmentStatus: '첨부' };
  const aiRowDisplay = x => ({ date: isDateKey(x.date) ? x.date : '', dateRaw: '', label: spaceLabel(x.studentLabel), cat: String(x.category || ''), kind: String(x.kind || ''),
    reason: String(x.reason || ''), period: String(x.period || ''), g: String(x.reportStatus || ''), h: String(x.attachmentStatus || '') });

  /* ---------- actions: created once per mount, they read the latest state through ref ---------- */
  // HINT-TOAST-01 (owner 2026-12-08): a press that only lacks its first step (nothing picked, nothing typed) answers
  // with the toast, not a bar in the window body. A failure, an unknown result or a state is never a hint.
  const hint = text => ({ text, tone: 'muted', hint: true });

  function createActions(opts, setS, ref, alive, bodyRef, sheetRef) {
    const st = () => ref.current.S;
    const data = () => ref.current.D;
    const set = patch => setS(prev => Object.assign({}, prev, typeof patch === 'function' ? patch(prev) : patch));
    const setIn = (key, patch) => setS(prev => Object.assign({}, prev, { [key]: Object.assign({}, prev[key], typeof patch === 'function' ? patch(prev[key]) : patch) }));
    const readSeq = { n: 0 };
    const toastTimer = { id: 0 };
    const dirty = { on: false };
    const lastFocus = { el: null };
    const saves = new Set(), savingRows = new Set();
    let liveEl = null, dialogSeq = 0, sheetSeq = 1, activeKey = null, readTimer = 0;
    let closing = false, saveFailed = false, calendarActive = false, deferredRead = null;
    let calendarPressed = false, calendarReleaseTimer = 0, queueStartup = null;
    const generation = memo.gen;
    const thisCalendarYear = D => (D.cal.inYear ? Number(D.today.slice(0, 4)) : D.cal.sy);

    function announce(text) {
      if (!liveEl || !text) return;
      liveEl.textContent = '';
      setTimeout(() => { if (liveEl) liveEl.textContent = text; }, 30);
    }
    function toast(text, act, opts) {
      set({ toast: { text, act: act || null, fade: !!(opts && opts.fade), id: Date.now() } });
      clearTimeout(toastTimer.id);
      toastTimer.id = setTimeout(() => { if (alive.current) set({ toast: null }); }, act ? UNDO_MS : TOAST_MS);
      announce(text);
    }
    // An undo lasts until the next write or 15 seconds (SCREENS "Delete with undo").
    function dropUndo() { if (st().toast && st().toast.act) { clearTimeout(toastTimer.id); set({ toast: null }); } }
    function flash(ids) {
      if (!ids || !ids.length) return;
      set(prev => { const next = Object.assign({}, prev.flash); ids.forEach(id => { next[id] = true; }); return { flash: next }; });
      setTimeout(() => {
        if (!alive.current) return;
        set(prev => { const next = Object.assign({}, prev.flash); ids.forEach(id => { delete next[id]; }); return { flash: next }; });
      }, FLASH_MS);
    }
    function explain(why) {
      if (!why) return;
      // INTRO-POPUP-01: a menu's introduction popup opens by itself and draws no message line, so a message that arrives
      // while it is open (the answer to a write made just before) belongs to the screen under it and stays there.
      const open = st().dialog, own = !!open && open.kind !== 'intro';
      // HINT-TOAST-01: a hint is the toast. Inside a dialog it stays the dialog's line, and it never replaces a live undo.
      if (why.hint && !own && !(st().toast && st().toast.act)) { toast(why.text); return; }
      if (own) set({ dlgNotice: why }); else set({ notice: why });
      announce(why.text);
    }
    function savePlace() {
      const S = st(), box = S.tab === 'rec' ? sheetRef.current : bodyRef.current;
      memo.places[winOf(opts)] = { tab: S.tab, view: S.view, rec: S.rec, scrollTop: box ? box.scrollTop : 0 };
    }
    const queueActive = () => memo.aiq.some(e => e.state === 'waiting' || e.state === 'running');
    // A link closes this window and opens the target; the next mount returns to this tab, scroll and filters, without the selection (Q27 default).
    async function link(target, confirmed) {
      if (WEB && PC_LINKS.indexOf(target.kind) >= 0) { explain(pcWhy()); return; }
      // WIN-TOOL-01: the 출결관리 window stays open behind the card a link opens on Home, so nothing is left here.
      // PHONE-SETTINGS-01: on a tablet 명단 · 휴일 · 내 정보 are screens of the same page, shown in this window's place, so
      // the row being typed is saved first, as it is when the window closes.
      if (target.kind !== 'external' && (!framed(opts) || (WEB && WEB_SCREENS.indexOf(target.kind) >= 0))) {
        if (confirmed !== true && queueActive()) { openDialog({ kind: 'closeq', then: () => link(target, true) }); return; }
        if (activeKey) { const k = activeKey; activeKey = null; leaveRow(k); }
        if (saves.size) {
          saveFailed = false;
          await Promise.all(Array.from(saves));
          if (!alive.current || saveFailed) return;
        }
        savePlace();
      }
      if (!opts.openLinked) return;
      if (opts.card && st().dialog) {
        if (st().dialogBusy) return;
        closeDialogNow();
        await new Promise(resolve => setTimeout(resolve, 0));
        if (!alive.current) return;
      }
      Promise.resolve(opts.openLinked(target)).then(() => {
        if (alive.current && (target.kind === 'reapprove' || target.kind === 'relogin')) read();
      }, err => { console.error(err); });
    }
    const relogin = () => link({ kind: 'relogin' });
    const reapprove = () => link({ kind: 'reapprove' });
    const sessionWhy = () => ({ text: T.SESSION, fix: { label: '다시 로그인', run: relogin } });
    // G1: writes wait for the server; navigation stays. An earlier year is read-only too.
    function roWhy() {
      const S = st(), D = data();
      if (S.net === 'session') return sessionWhy();
      if (S.net === 'down') return { text: T.RO, tone: 'muted' };
      if (!D) return { text: T.REFRESHING, tone: 'muted' };
      if (D.readOnly) return { text: earlierYearText(D.year), tone: 'muted' };
      return null;
    }
    function rowWhy(r) {
      const ro = roWhy();
      if (ro) return ro;
      const S = st();
      if (S.busy[r.id]) return { text: '저장하는 중이에요.', tone: 'muted' };
      if (lockedRow(r.id)) return { text: T.LOST_WRITE };
      return null;
    }
    const lockedRow = id => Object.keys(memo.locks).some(k => (memo.locks[k].rowIds || []).indexOf(id) >= 0);

    async function call(route, body) {
      try {
        const reply = await opts.dataCall(route, body);
        return reply && typeof reply === 'object' ? reply : { status: 0, unknown: true };
      } catch (err) {
        console.error(err);
        return { status: 0, unknown: true };
      }
    }

    /* ---------- reads ---------- */
    // First read: the default period and month: this month, outside the school year 학년 전체 and the last month with rows.
    function withDefaults(prev, res) {
      const today = kst(res.serverNow).slice(0, 10), cal = calendarFor(res.year, today);
      const view = Object.assign({}, prev.view);
      if (!view.period) {
        view.period = cal.inYear ? 'month' : 'year';
        view.ym = cal.thisYm;
        view.wk = cal.inYear ? mondayOf(today) : '';
      }
      const ym = prev.rec.ym;
      const known = ym && ym >= cal.start.slice(0, 7) && ym <= cal.end.slice(0, 7);
      const rec = known ? prev.rec : Object.assign({}, prev.rec, { ym: cal.inYear ? cal.thisYm : lastYmWithRows(res, cal) });
      return { view, rec };
    }
    function adoptInitial(alreadyChecking) {
      set(prev => Object.assign({ readAt: prev.snap.serverNow }, withDefaults(prev, prev.snap)));
      if (!alreadyChecking) check();
    }
    function adopt(res, o) {
      // A native popup need not keep the text input focused. Keep its element (and the row's
      // order) intact until the picker is picked, cancelled or left (LOCK-01, LOCK-02).
      if (calendarActive) { deferredRead = { res, o }; set({ reading: false }); return; }
      const S = st();
      if (!res.year) { set({ reading: false, readError: '', stateNote: 'no-year', net: 'ok', snap: null }); return; }
      if (res.yearDoc && res.yearDoc.import && res.yearDoc.import.state === 'failed') { set({ reading: false, readError: '', stateNote: 'import-failed', net: 'ok', snap: null }); return; }
      const inList = new Set((res.attendance || []).concat(res.deletedAttendance || []).map(r => r.id));
      const kept = new Set(Array.from(S.sel).filter(id => inList.has(id)));
      const vanished = S.sel.size - kept.size;
      // A half-typed row stays through any read; only the edit of a row that no longer exists goes with it.
      // A row deleted on another PC still exists: its edit stays with the stale note and is never sent by itself.
      const live = (res.attendance || []).map(r => r.id), removed = (res.deletedAttendance || []).map(r => r.id);
      const notLive = Object.keys(memo.drafts).filter(k => live.indexOf(k) < 0);
      const gone = notLive.filter(k => removed.indexOf(k) < 0), deletedElsewhere = notLive.filter(k => removed.indexOf(k) >= 0);
      if (gone.length) {
        const next = Object.assign({}, memo.drafts);
        gone.forEach(k => { delete next[k]; });
        memo.drafts = next;
      }
      const unnoted = deletedElsewhere.filter(k => !memo.rowNote[k]);
      if (unnoted.length) {
        const notes = Object.assign({}, memo.rowNote);
        unnoted.forEach(k => { notes[k] = { text: T.STALE }; });
        memo.rowNote = notes;
      }
      set(prev => Object.assign({ reading: false, readError: '', stateNote: '', net: 'ok', snap: res, readAt: res.serverNow, sel: kept, drafts: memo.drafts, rowNote: memo.rowNote }, unnoted.length ? { notice: { text: T.STALE } } : {}, withDefaults(prev, res)));
      if (opts.onRead) { try { opts.onRead(res); } catch (err) { console.error(err); } }
      if (vanished) toast('다른 곳에서 지운 ' + vanished + '줄을 선택에서 뺐어요.');
      else if (o.remote) toast('다른 컴퓨터에서 바뀐 내용을 불러왔어요.');
    }
    function read(o) {
      // Retained completions are settled together while mounting. They share that one fresh
      // read; later writes and explicit refreshes still start their own sequenced read.
      if (queueStartup && queueStartup.read) return queueStartup.read;
      const pending = readNow(o);
      if (queueStartup) queueStartup.read = pending;
      return pending;
    }
    async function readNow(o) {
      const opt = o || {};
      const mine = ++readSeq.n;
      // A calendar-held answer is superseded too, even if this newer read later fails.
      deferredRead = null;
      clearTimeout(readTimer);
      set({ reading: true });
      const reply = await call(READ, {});
      if (!alive.current || mine !== readSeq.n) return;
      // An early Enter can explain the initial read. Its progress notice ends with
      // this current reply too; unrelated teacher-action notices stay (OBS-01).
      if (st().notice && st().notice.text === T.REFRESHING && st().notice.tone === 'muted') set({ notice: null });
      const body = reply.body && typeof reply.body === 'object' ? reply.body : null;
      const code = body && body.error ? String(body.error) : '';
      if (reply.status === 200 && body && !code) {
        try {
          adopt(body, opt);
          return true;
        } catch (err) {
          console.error(err);
          set(prev => (prev.snap ? { reading: false, net: 'down' } : { reading: false, readError: T.READ_FAIL }));
        }
        return false;
      }
      if (reply.status === 401) { set(prev => ({ reading: false, net: 'session', readError: prev.snap ? '' : T.READ_FAIL })); return; }
      if (code === 'IMPORT_IN_PROGRESS') { set({ reading: false, readError: '', stateNote: 'import', snap: null }); return; }
      set(prev => (prev.snap ? { reading: false, net: 'down' } : { reading: false, readError: T.READ_FAIL }));
    }
    // One read after a run of saves: a teacher entering row after row does not reload the year each time.
    function readSoon() {
      clearTimeout(readTimer);
      readTimer = setTimeout(() => { if (alive.current) read(); }, READ_SOON_MS);
    }
    const isBusy = S => !!(S.dialogBusy || S.setBusy || Object.keys(S.busy).length);
    const isIdle = S => !calendarActive && !S.dialog && !S.setEdit && !isBusy(S);
    function calendarStart() { calendarActive = true; }
    function calendarEnd(afterPress) {
      if (afterPress && calendarActive) calendarPressed = true;
      // The picker blur belongs to the same press as the capture handler. Neither may
      // remove or reorder its target before mouseup and click have been dispatched.
      if (calendarPressed) return;
      calendarActive = false;
      if (deferredRead) { const pending = deferredRead; deferredRead = null; adopt(pending.res, pending.o); }
      flushRemote();
    }
    function calendarRelease() {
      if (!calendarPressed) return;
      clearTimeout(calendarReleaseTimer);
      calendarReleaseTimer = setTimeout(() => {
        calendarPressed = false;
        if (alive.current && generation === memo.gen) calendarEnd();
      }, 0);
    }
    function calendarBlur() {
      // A press released in another window has no document mouseup. Focus return can end
      // that old picker, while a new press after return still gets its own click guard.
      clearTimeout(calendarReleaseTimer);
      calendarPressed = false;
    }
    // MAIN §6.5: on focus return and every 30 minutes. A change reloads now if idle, otherwise when the work ends.
    function check(o) {
      if (queueStartup && queueStartup.needsRead) return Promise.resolve();
      if (queueStartup && queueStartup.check) return queueStartup.check;
      const pending = checkNow(o);
      if (queueStartup) queueStartup.check = pending;
      return pending;
    }
    async function checkNow(o) {
      const own = !!(o && o.own);
      const before = st();
      if (before.reading) return;
      if (!before.snap && !before.stateNote) return;
      const reply = await call(CHECK, {});
      if (!alive.current) return;
      const S = st(), body = reply.body && typeof reply.body === 'object' ? reply.body : null, code = body && body.error ? String(body.error) : '';
      if (reply.status === 401) { set({ net: 'session' }); return; }
      if (code === 'IMPORT_IN_PROGRESS') { read(); return; }
      if (reply.status !== 200 || !body || code) { if (S.snap) set({ net: 'down' }); return; }
      if (S.net === 'down') set({ net: 'ok' });
      if (!S.snap) { read(); return; }
      const changed = body.year !== S.snap.year || (body.revision || 0) > (S.snap.revision || 0)
        || body.activeYear !== S.snap.activeYear || body.currentYearReady !== S.snap.currentYearReady;
      if (!changed) return;
      // After our own unconfirmed write the new revision may be that write, so nothing says another PC did it.
      if (isIdle(S)) read({ remote: !own }); else set(prev => ({ remotePending: prev.remotePending === 'remote' || !own ? 'remote' : 'own' }));
    }
    // Reloads what check() deferred, once the dialog, form or run has ended. Called by an effect.
    function flushRemote() {
      const S = st();
      if (S.remotePending && isIdle(S) && !S.reading) { set({ remotePending: false }); read({ remote: S.remotePending === 'remote' }); }
    }

    /* ---------- writes (G4, G5) ---------- */
    function setLocks(next) { memo.locks = next; set({ locks: next }); }
    function lock(key, entry) { const next = Object.assign({}, memo.locks); next[key] = entry; setLocks(next); }
    function unlock(key) { if (memo.locks[key]) { const next = Object.assign({}, memo.locks); delete next[key]; setLocks(next); } }
    // One request ID per press. data_call owns the replays of that ID (three at most, OBS-04), so an
    // unknown answer here is final: the input locks and keeps its ID until the teacher presses ↻.
    async function runWrite(w) {
      dropUndo();
      const body = Object.assign({ requestId: newRequestId() }, w.body);
      const year = st().snap && st().snap.year;
      if (year) body.year = year;
      const gen = memo.gen;
      const out = classifyWrite(await call(w.route, body));
      // forget() ran while this write was away: it belongs to an account that is gone and leaves nothing in the memory.
      if (gen !== memo.gen) return Object.assign(out, { forgotten: true });
      if (out.kind === 'unknown') {
        if (w.lockKey) lock(w.lockKey, { route: w.route, body, rowIds: w.rowIds || [], formKey: w.formKey || '', draftKey: w.draftKey || '' });
        check({ own: true });
        return out;
      }
      if (w.lockKey) unlock(w.lockKey);
      if (!alive.current) return out;
      if (out.kind === 'session') set({ net: 'session' });
      if (out.kind === 'ok' && Number.isInteger(out.body.revision)) patchSnap(snap => Object.assign({}, snap, { revision: Math.max(snap.revision || 0, out.body.revision) }));
      if (out.kind === 'stale') read();
      return out;
    }
    function whyOf(out) {
      if (out.kind === 'stale') return { text: T.STALE };
      if (out.kind === 'unknown') return { text: T.LOST_WRITE };
      if (out.kind === 'session') return sessionWhy();
      if (out.code === 'GOOGLE_PERMISSION_REQUIRED') return { text: T.PERM, fix: { label: '권한 다시 승인', run: reapprove } };
      // ATT-DUP-NOTE-01: a duplicate refusal is the message alone, and it says that nothing changed.
      if (out.code === 'ATTENDANCE_DUPLICATE') return { text: T.DUPLICATE };
      return { text: refusalText(out, data() && data().year) };
    }
    function patchSnap(fn) { set(prev => (prev.snap ? { snap: fn(prev.snap) } : {})); }
    // The answer's versions apply at once, so a second change on the same row does not read as stale while the read runs.
    function patchRows(results, fields) {
      const byId = new Map((results || []).map(x => [x.recordId, x]));
      patchSnap(snap => Object.assign({}, snap, {
        attendance: (snap.attendance || []).map(r => {
          const x = byId.get(r.id);
          if (!x || !Number.isInteger(x.version)) return r;
          const next = Object.assign({}, r, fields || {}, { version: x.version });
          // A send in progress keeps its reminder, as the server does (MAIN §7.5).
          if (r.reminder && r.reminder.state === '발송중') next.reminder = r.reminder;
          return next;
        })
      }));
    }
    function moveRows(results, deleting) {
      const byId = new Map((results || []).map(x => [x.recordId, x]));
      const at = new Date().toISOString();
      // Deleting a row here ends its half-typed edit; only a delete on another PC leaves it with a note (adopt).
      if (deleting && Object.keys(memo.drafts).some(k => byId.has(k))) {
        const next = Object.assign({}, memo.drafts);
        byId.forEach((x, id) => { delete next[id]; });
        setDrafts(next);
      }
      patchSnap(snap => {
        const from = deleting ? snap.attendance || [] : snap.deletedAttendance || [];
        const to = deleting ? snap.deletedAttendance || [] : snap.attendance || [];
        const moved = from.filter(r => byId.has(r.id)).map(r => Object.assign({}, r, { version: byId.get(r.id).version, deletedAt: deleting ? at : null }));
        const rest = from.filter(r => !byId.has(r.id));
        const nextTo = moved.concat(to);
        return Object.assign({}, snap, deleting ? { attendance: rest, deletedAttendance: nextTo } : { deletedAttendance: rest, attendance: nextTo });
      });
    }
    // ↻ replays each locked request once with its same ID, then reloads, so the table shows whether it was saved (G4).
    async function replayLocks() {
      const keys = Object.keys(memo.locks), gen = memo.gen;
      for (let i = 0; i < keys.length; i++) {
        const entry = memo.locks[keys[i]];
        if (!entry) continue;
        const out = classifyWrite(await call(entry.route, entry.body));
        if (!alive.current || gen !== memo.gen) return;
        if (out.kind === 'session') { set({ net: 'session' }); return; }
        if (out.kind !== 'unknown') unlock(keys[i]);
        if (entry.draftKey && entry.body.action === 'edit') afterEdit(entry.draftKey, out, entry.body.changes || {});
      }
    }
    async function manualRefresh() {
      const S = st();
      if (S.reading) return;
      set({ reading: true, notice: null });
      await replayLocks();
      if (!alive.current) return;
      await replayHeld();
      if (!alive.current) return;
      const fresh = await read({ manual: true });
      if (!alive.current || !fresh) return;
      // Nothing to replay: the fresh read is the answer, and the table shows whether a row came.
      updateQ(list => list.filter(e => !(e.state === 'uncertain' && !e.replay)));
    }

    /* ---------- window, dialogs, navigation ---------- */
    async function closeWindow(fromButton, confirmed) {
      const S = st();
      if (closing) return;
      if (S.dialogBusy || S.setBusy) {
        if (fromButton === true) explain({ text: '저장하는 중이에요.', tone: 'muted' });
        return;
      }
      if (confirmed !== true && queueActive()) { openDialog({ kind: 'closeq', then: () => closeWindow(true, true) }); return; }
      // The row being edited saves as it does on leaving; a refused one stays on screen with its reason.
      if (activeKey) { const k = activeKey; activeKey = null; leaveRow(k); }
      if (saves.size) {
        closing = true;
        saveFailed = false;
        await Promise.all(Array.from(saves));
        closing = false;
        if (!alive.current || saveFailed) return;
      }
      memo.places[winOf(opts)] = null;
      if (opts.onClose) opts.onClose();
    }
    function openDialog(d) {
      // TABLET-PC-PAGES-01: a popup whose work only the school PC can do does not open on a tablet; the press says so.
      if (WEB && d && PC_DIALOGS.indexOf(d.kind) >= 0) { explain(pcWhy()); return; }
      const active = document.activeElement;
      if (!st().dialog) lastFocus.el = active;
      dirty.on = false;
      dialogSeq += 1;
      set({ dialog: Object.assign({ seq: dialogSeq }, d), dlgNotice: null, lb: null, pop: null });
    }
    function closeDialog() {
      const S = st();
      if (S.dialog && !S.dialogBusy) closeDialogNow();
    }
    // For the end of a run: st() may still hold dialogBusy until the next paint.
    function closeDialogNow() {
      dirty.on = false;
      set({ dialog: null, dlgNotice: null, dialogBusy: false });
      const el = lastFocus.el;
      lastFocus.el = null;
      setTimeout(() => { if (el && document.contains(el)) { try { el.focus({ preventScroll: true }); } catch (err) { /* nothing to refocus */ } } }, 0);
    }
    function setTab(k) {
      const S = st();
      // A tab of the other window: that window opens on it (WIN-SPLIT-01).
      if (WINDOWS[winOf(opts)].tabs.indexOf(k) < 0) { link({ kind: LINK_OF_WINDOW[windowOfTab(k)], tab: k }); return; }
      // NEIS-SOON-01: no screen behind this row yet; the press only says so, and the screen shown stays.
      // An undo that is still offered stays, as explain() keeps it: the press is then only announced.
      // NEIS-INTRO-OFF-01: on a PC the press first opens the row's introduction popup (App's soonIntro); the toast is the
      // answer when that popup is turned off or cannot open, and on a tablet.
      if (!opensScreen(k)) {
        if (!WEB && ref.current.soonIntro && ref.current.soonIntro(k)) return;
        const say = WEB ? PC_ONLY : T.NEIS_SOON; if (S.toast && S.toast.act) announce(say); else toast(say); return;
      }
      if (S.tab !== k) {
        // INTRO-POPUP-01: an introduction popup belongs to the screen it opened over. A jump to another screen closes it
        // in the same update, so it is never drawn over the new screen (that screen's own popup opens after it).
        if (S.dialog && S.dialog.kind === 'intro') closeDialogNow();
        // REPORT-FIX-JUMP-01: leaving the sheet saves the row being edited, as closing the window does, so a 교시 just
        // picked is saved before the 신고서 screen makes the 신고서 again.
        if (S.tab === 'rec' && activeKey) { const left = activeKey; activeKey = null; leaveRow(left); }
        set({ tab: k, sel: new Set(), anchor: null, notice: null, setEdit: null, miAll: false, lb: null, pop: null });
        if (k === 'rec') goSheet({ center: true, focus: true });
        else if (bodyRef.current) bodyRef.current.scrollTop = 0;
      }
    }
    // Period, filter and search changes clear the selection (selection rule 5).
    function setView(patch) { set(prev => ({ view: Object.assign({}, prev.view, patch), sel: new Set(), anchor: null })); }
    function setPeriod(k) {
      const D = data();
      if (!D) return;
      if (k === 'custom') { openDialog({ kind: 'period' }); return; }
      if (k === 'week') setView({ period: 'week', wk: mondayOf(D.today) });
      else if (k === 'this') setView({ period: 'month', ym: D.cal.thisYm });
      else if (k === 'last') setView({ period: 'month', ym: D.cal.lastYm });
      else setView({ period: k });
    }
    function toggleRow(id, checked, shift) {
      set(prev => {
        const sel = new Set(prev.sel);
        if (shift && prev.anchor !== null) {
          const ids = shownRowIds();
          const a = ids.indexOf(prev.anchor), b = ids.indexOf(id);
          if (a >= 0 && b >= 0) ids.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(x => sel.add(x)); else sel.add(id);
        } else if (checked) sel.add(id); else sel.delete(id);
        return { sel, anchor: id };
      });
    }
    function shownRowIds() {
      const D = data();
      return D ? sheetRows(D, st().rec, sheetExtra(D, st())).map(r => r.id) : [];
    }
    function selectRange(toId) {
      set(prev => {
        const ids = shownRowIds(), sel = new Set(prev.sel), anchor = prev.anchor === null ? toId : prev.anchor;
        const a = ids.indexOf(anchor), b = ids.indexOf(toId);
        if (a >= 0 && b >= 0) ids.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(x => sel.add(x)); else sel.add(toId);
        return { sel, anchor };
      });
    }
    function clearSel() { set({ sel: new Set(), anchor: null }); }
    // SHEET-PLUS-01 (owner 2026-12-11): a press on a row picks it as in a file list. 'one' picks that row alone, 'toggle'
    // (Ctrl) adds or takes it away, 'range' (Shift) picks the rows from the last picked row to this one.
    function pickRow(id, how) {
      set(prev => {
        if (how === 'toggle') { const sel = new Set(prev.sel); if (sel.has(id)) sel.delete(id); else sel.add(id); return { sel, anchor: id }; }
        if (how === 'range' && prev.anchor !== null) {
          const ids = shownRowIds(), a = ids.indexOf(prev.anchor), b = ids.indexOf(id);
          if (a >= 0 && b >= 0) return { sel: new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1)), anchor: prev.anchor };
        }
        return { sel: new Set([id]), anchor: id };
      });
    }
    /* ---------- the sheet's place: month, opening position, links in ---------- */
    function goSheet(o) { sheetSeq += 1; set({ sheetGo: Object.assign({ seq: sheetSeq }, o) }); }
    // REPORT-FIX-JUMP-01: the record sheet at one row's cell (the row is in the shown month).
    function goCell(id, cell) { setTab('rec'); goSheet({ key: id, cell }); flash([id]); }
    function chooseMonth(ym) {
      set(prev => ({ rec: Object.assign({}, prev.rec, { ym }), sel: new Set(), anchor: null, notice: null, lb: null, pop: null }));
      goSheet({ center: true, focus: true });
    }
    function setRecSort(k) {
      set(prev => {
        const sort = prev.rec.sort;
        return { rec: Object.assign({}, prev.rec, { sort: sort.key === k ? { key: k, dir: -sort.dir } : { key: k, dir: 1 } }) };
      });
    }
    function markDirty() { dirty.on = true; }

    /* ---------- the sheet's cells: drafts live in memo, so they outlive reads, tabs and the mount ---------- */
    // SHEET-PLUS-01: every row of the sheet is a saved row; a new row comes from the [+] popup (plusSave).
    const lockKeyOf = key => 'row:' + key;
    const rowLockedByKey = key => !!memo.locks[lockKeyOf(key)];
    function setDrafts(next) { memo.drafts = next; set({ drafts: next }); }
    function setNote(key, note) {
      const next = Object.assign({}, memo.rowNote);
      if (note) next[key] = note; else delete next[key];
      memo.rowNote = next;
      set({ rowNote: next });
    }
    function editCell(key, patch) {
      const D = data(), r = D && D.rowById.get(key);
      if (!r) return;
      const cur = memo.drafts[key];
      const f = Object.assign({}, cur ? cur.f : {}, patch);
      Object.keys(f).forEach(k => { if (f[k] === undefined) delete f[k]; });
      if (patch.kind === '결석함') f.period = '';
      // Back at the saved value is not an edit.
      ['date', 'studentId', 'cat', 'kind', 'reason', 'period', 'g', 'h'].forEach(k => { if (f[k] !== undefined && f[k] === r[k]) delete f[k]; });
      const next = Object.assign({}, memo.drafts);
      if (!Object.keys(f).length) delete next[key];
      else next[key] = Object.assign({}, cur, { f, base: cur ? cur.base : r.version });
      setDrafts(next);
      // An edit ends an unknown lock (G4) and the row's last result.
      if (memo.locks[lockKeyOf(key)]) unlock(lockKeyOf(key));
      if (memo.rowNote[key]) setNote(key, null);
    }
    const ymOfKey = key => {
      const D = data(), r = D ? D.rowById.get(key) : null;
      return r && r.date ? r.date.slice(0, 7) : st().rec.ym;
    };
    function commitDate(key) {
      const d = memo.drafts[key], D = data();
      if (!d || d.f.dateText === undefined || !D) return;
      const text = d.f.dateText, parsed = parseDateInput(text, ymOfKey(key), D.cal);
      if (parsed) editCell(key, { date: parsed, dateText: undefined });
      else if (!text.trim()) editCell(key, { date: '', dateText: undefined });
      else editCell(key, { date: '', dateText: text });
    }
    function commitStudent(key) {
      const d = memo.drafts[key], D = data();
      if (!d || d.f.studentText === undefined || !D) return;
      const found = resolveStudent(D, d.f.studentText);
      if (found) editCell(key, { studentId: found.id, studentText: undefined });
      else if (!d.f.studentText.trim()) editCell(key, { studentId: '', studentText: undefined });
    }
    const focusCell = (key, field) => {
      const box = sheetRef.current, tr = box && box.querySelector('tr[data-key="' + CSS.escape(key) + '"]');
      const el = tr && tr.querySelector('[data-cell="' + field + '"]');
      if (el) el.focus({ preventScroll: true });
      return el;
    };
    function moveCell(el, dr, dc, shift) {
      const tr = el.closest('tr[data-key]');
      if (!tr) return;
      const field = el.dataset.cell;
      if (dc) {
        const i = CELL_ORDER.indexOf(field);
        for (let j = i + dc; j >= 0 && j < CELL_ORDER.length; j += dc) {
          const t = tr.querySelector('[data-cell="' + CELL_ORDER[j] + '"]');
          if (t) { t.focus(); return; }
        }
        return;
      }
      const rows = Array.from(tr.parentElement.querySelectorAll('tr[data-key]'));
      const next = rows[rows.indexOf(tr) + dr];
      if (!next) return;
      const t = next.querySelector('[data-cell="' + field + '"]') || next.querySelector('[data-cell="date"]');
      if (t) t.focus();
      if (shift && field === 'ck' && next.dataset.rid) selectRange(next.dataset.rid);
    }
    function revertRow(key) {
      const next = Object.assign({}, memo.drafts);
      delete next[key];
      setDrafts(next);
      setNote(key, null);
    }
    // Esc in a cell drops the row's unsaved edit; on an untouched row it only leaves the cell.
    function escapeCell(key, el) {
      if (st().pop) { closePop(); return; }
      const edited = !!memo.drafts[key];
      if (edited && !rowLockedByKey(key) && !savingRows.has(key)) { revertRow(key); return; }
      el.blur();
    }
    // Enter: a changed row saves once and the focus goes one row down.
    function enterRow(key) {
      closePop();
      commitDate(key);
      commitStudent(key);
      const D = data(), d = memo.drafts[key];
      if (!D) return;
      if (rowLockedByKey(key)) { setNote(key, { text: T.LOST_WRITE }); return; }
      const el = document.activeElement;
      if (d) {
        const ro = roWhy();
        if (ro) { setNote(key, ro); return; }
        const bad = savedRowProblem(d.f, D);
        if (bad) { setNote(key, { text: bad.text }); focusCell(key, bad.field); return; }
        saveRow(key);
      }
      if (el && el.dataset && el.dataset.cell) moveCell(el, 1, 0);
    }
    function leaveRow(key) {
      commitDate(key);
      commitStudent(key);
      const D = data(), d = memo.drafts[key];
      if (!D || !d || rowLockedByKey(key) || savingRows.has(key)) return;
      const ro = roWhy();
      if (ro) { setNote(key, ro); return; }
      const bad = savedRowProblem(d.f, D);
      if (bad) { setNote(key, { text: bad.text }); return; }
      if (d.tried === JSON.stringify(d.f)) return;
      saveRow(key);
    }
    function rowFocus(key) {
      if (key === activeKey) return;
      const prev = activeKey;
      activeKey = key;
      if (prev) leaveRow(prev);
    }
    function track(promise) {
      saves.add(promise);
      promise.then(() => saves.delete(promise), () => saves.delete(promise));
      return promise;
    }
    function saveRow(id) { return track(writeRow(id)); }
    async function writeRow(id) {
      const D = data(), r = D && D.rowById.get(id), d = memo.drafts[id];
      if (!r || !d || savingRows.has(id)) return;
      const values = changesOf(r, d.f);
      if (!Object.keys(values).length) { const next = Object.assign({}, memo.drafts); delete next[id]; setDrafts(next); return; }
      savingRows.add(id);
      const tried = JSON.stringify(d.f);
      setDrafts(Object.assign({}, memo.drafts, { [id]: Object.assign({}, d, { tried }) }));
      setNote(id, null);
      set(prev => ({ busy: Object.assign({}, prev.busy, { [id]: true }) }));
      try {
        // After a stale refusal the teacher has seen the row re-read: the new try goes against that version.
        const version = d.rebase ? r.version : d.base;
        const out = await runWrite({ route: ATT, body: { action: 'edit', recordId: id, version, changes: values }, lockKey: 'row:' + id, rowIds: [id], draftKey: id });
        if (alive.current) afterEdit(id, out, values);
      } finally {
        savingRows.delete(id);
        if (alive.current) set(prev => { const busy = Object.assign({}, prev.busy); delete busy[id]; return { busy }; });
      }
    }
    // ATT-DUP-NOTE-01: the message alone; it names the month whose table now has the row.
    const movedToast = date => toast(monOf(date) + '월 ' + Number(date.slice(8, 10)) + '일로 옮겼어요. ' + monOf(date) + '월 표에 있어요.');
    function afterEdit(id, out, values) {
      if (out.forgotten) return;
      if (out.kind === 'ok') {
        const D = data(), fields = {};
        Object.keys(values).forEach(k => { if (k !== 'studentId') fields[k] = values[k]; });
        if (values.studentId) {
          const s = D && D.byId.get(values.studentId);
          fields.studentId = values.studentId;
          if (s) fields.studentLabel = s.raw;
        }
        if (values.date || values.studentId || values.reportStatus !== undefined || values.attachmentStatus !== undefined) fields.reminder = null;
        const next = Object.assign({}, memo.drafts);
        delete next[id];
        setDrafts(next);
        setNote(id, null);
        patchRows(out.body.rows, fields);
        flash([id]);
        const rec = st().rec;
        if (values.date && values.date.slice(0, 7) !== rec.ym) movedToast(values.date);
        readSoon();
        return;
      }
      saveFailed = true;
      if (out.kind === 'stale') {
        const d = memo.drafts[id];
        if (d) memo.drafts = Object.assign({}, memo.drafts, { [id]: Object.assign({}, d, { rebase: true }) });
      }
      setNote(id, whyOf(out));
    }
    // SHEET-PLUS-01: a row dragged to another day. One versioned edit of its date, as a typed date is saved (writeRow): an
    // unknown answer locks the row until ↻ (C7), a refusal stays under the row with its reason.
    function moveRowDate(id, date) {
      const D = data(), r = D && D.rowById.get(id);
      if (!r || !date || date === r.date) return;
      const why = rowWhy(r);
      if (why) { explain(why); return; }
      if (memo.drafts[id] || savingRows.has(id)) { explain(hint('고치던 줄을 먼저 저장하거나 Esc로 취소해 주세요.')); return; }
      if (!dateInYear(date, D)) { explain({ text: '날짜는 이번 학년도 안에서 골라 주세요.' }); return; }
      savingRows.add(id);
      set(prev => ({ busy: Object.assign({}, prev.busy, { [id]: true }) }));
      const values = { date };
      track((async () => {
        try {
          const out = await runWrite({ route: ATT, body: { action: 'edit', recordId: id, version: r.version, changes: values }, lockKey: 'row:' + id, rowIds: [id], draftKey: id });
          if (alive.current) afterEdit(id, out, values);
        } finally {
          savingRows.delete(id);
          if (alive.current) set(prev => { const busy = Object.assign({}, prev.busy); delete busy[id]; return { busy }; });
        }
      })());
    }
    /* ---------- lists under typed cells ---------- */
    function placePop(el, count, width) {
      const rect = el.getBoundingClientRect(), height = Math.min(count, 8) * 31 + 10;
      const top = rect.bottom + 3 + height > window.innerHeight ? Math.max(4, rect.top - height - 3) : rect.bottom + 3;
      return { left: rect.left, top, width: Math.min(Math.max(width, rect.width), 280) };
    }
    function openStudentPop(el, key, text) {
      const D = data();
      if (!D) return;
      const found = findStudents(D, text);
      if (!found.length) { closePop(); return; }
      const items = found.slice(0, 40).map(s => ({ v: s.id, label: s.label }));
      const pick = (item, viaEnter) => {
        editCell(key, { studentId: item.v, studentText: undefined });
        closePop();
        if (viaEnter) moveCell(el, 0, 1);
      };
      // Tab and Enter accept the active item. A numeric prefix is a suggestion, never a default choice.
      const student = resolveStudent(D, text);
      set({ pop: Object.assign({ key, field: 'student', el, items, act: student ? items.findIndex(item => item.v === student.id) : -1, pick }, placePop(el, items.length, 120)), lb: null });
    }
    function openReasonPop(el, key, text, onFocus) {
      const D = data();
      if (!D) return;
      const t = String(text || '').trim();
      if (onFocus && t) return;
      const items = topReasons(D, REASON_SUGGESTIONS).filter(x => x !== t && x.indexOf(t) >= 0).map(x => ({ v: x, label: x }));
      if (!items.length) { closePop(); return; }
      const pick = item => {
        editCell(key, { reason: item.v });
        closePop();
      };
      set({ pop: Object.assign({ key, field: 'reason', el, items, act: -1, pick }, placePop(el, items.length, 160)), lb: null });
    }
    function closePop() { if (st().pop) set({ pop: null }); }
    function movePop(step) {
      set(prev => {
        if (!prev.pop) return {};
        const n = prev.pop.items.length, act = prev.pop.act < 0 ? (step > 0 ? 0 : n - 1) : (prev.pop.act + step + n) % n;
        return { pop: Object.assign({}, prev.pop, { act }) };
      });
    }
    function pickPop(item, viaEnter) { const pop = st().pop; if (pop) pop.pick(item, viaEnter); }
    function followPop() {
      const pop = st().pop;
      if (!pop || !pop.el || !document.contains(pop.el)) return;
      const place = placePop(pop.el, pop.items.length, pop.width);
      if (place.left !== pop.left || place.top !== pop.top) set({ pop: Object.assign({}, pop, place) });
    }

    /* ---------- value lists ---------- */
    function placeList(el, count) {
      const rect = el.getBoundingClientRect(), height = count * 31 + 10;
      const top = rect.bottom + 3 + height > window.innerHeight ? Math.max(4, rect.top - height - 3) : rect.bottom + 3;
      return { left: rect.left, top };
    }
    function openCellList(el, key, field, value) {
      const S = st();
      if (S.lb && S.lb.el === el) { set({ lb: null }); return; }
      const row = data()?.rowById.get(key);
      const options = field === 'period' && row && rowVals(memo.drafts[key], row).kind === '결석함'
        ? sheetOptions(field).filter(item => !item[0]) : sheetOptions(field);
      const act = Math.max(0, options.findIndex(o => o[0] === value));
      set({ lb: Object.assign({ el, sheet: { key, field }, options, cur: value, act }, placeList(el, options.length)), pop: null });
    }
    function closeLB(refocus) {
      const lb = st().lb;
      if (!lb) return;
      set({ lb: null });
      if (refocus && lb.el && document.contains(lb.el)) lb.el.focus();
    }
    function pickLB(v) {
      const lb = st().lb;
      if (!lb || !data()) return;
      set({ lb: null });
      if (lb.el && document.contains(lb.el)) lb.el.focus();
      if (v !== lb.cur) editCell(lb.sheet.key, { [lb.sheet.field]: v });
    }

    /* ---------- AI input: a queue, one sentence at a time. The box stays free (D26, D27). ---------- */
    function updateQ(fn) {
      if (generation !== memo.gen) return;
      const previous = memo.aiq;
      memo.aiq = fn(previous);
      const kept = new Set(memo.aiq.map(e => e.id));
      previous.filter(e => !kept.has(e.id)).forEach(e => uiEvent(opts, 'removed', { queueId: e.id, stage: 'removed', state: 'removed' }));
      publishQueue();
    }
    function patchQ(id, patch) { updateQ(list => list.map(e => (e.id === id ? Object.assign({}, e, patch) : e))); }
    function setAiText(text) { memo.aiText = text; set({ aiText: text }); }
    function aiFix(kind, year) {
      if (kind === 'gemini-key') return { label: '기본 설정 → AI 연결 열기', run: () => link({ kind: 'brity' }) };
      if (kind === 'roster') return { label: '학생·학부모 명단 고치기', run: () => link({ kind: 'roster' }) };
      if (kind === 'holidays') return { label: '휴일·학사일정 열기', run: () => link({ kind: 'holidays' }) };
      if (kind === 'sign-in') return { label: '다시 로그인', run: relogin };
      return null;
    }
    // The confirmed causes under the bar. The first three stop every sentence, as the server does.
    // Holidays only stop the sentences that land in that year (D27): today's year stands here, and any other comes back in the sentence's own answer.
    function aiCause() {
      const D = data();
      if (!D) return null;
      const info = opts.pcInfo ? opts.pcInfo() || {} : {};
      if (info.hasGeminiKey === false) return { text: T.AI_OFF, fix: aiFix('gemini-key') };
      // 2026-11-17 (owner): no on/off switch; the AI box works whenever a Gemini key exists (aiInputAllowed is no longer read).
      if (!D.students.length) return { text: T.ROSTER_EMPTY, fix: aiFix('roster') };
      const y = thisCalendarYear(D);
      if (!D.holidays.some(x => x.d.slice(0, 4) === String(y))) return { soft: true, text: y + '년 휴일이 없어 ' + y + '년 날짜의 AI 출결 입력이 멈춰요.', fix: aiFix('holidays', y) };
      return null;
    }
    function aiBlock() {
      const ro = roWhy();
      if (ro) return ro;
      const c = aiCause();
      if (c && !c.soft) return c;
      return aiTextBlock(memo.aiText);
    }
    function aiTextBlock(value) {
      const text = String(value || '').trim();
      if (!text) return hint('문장을 먼저 적어 주세요.');
      if (memo.aiq.some(e => e.state === 'uncertain' && e.text === text)) return { text: T.AI_LOCKED };
      return null;
    }
    // One line per corrected row, naming the changed fields. A replayed answer has no changes (attendance_ai.py).
    function aiChangeLine(x, was) {
      const row = aiRowDisplay(x), head = dlab(row) + ' ' + row.label;
      const value = (field, v) => (!v ? '비움' : field === 'date' ? mdw(v) : v);
      if (Array.isArray(x.changes)) {
        return head + x.changes.map(c => ' · ' + (CHANGE_LABEL[c.field] || c.field) + ' ' + value(c.field, c.from) + ' → ' + value(c.field, c.to)).join('');
      }
      if (!was) return recLine(row);
      const diff = [['date', '날짜'], ['label', '번호+이름'], ['cat', '구분'], ['kind', '종류'], ['reason', '사유'], ['period', '교시'], ['g', '신고서'], ['h', '첨부']]
        .filter(p => was[p[0]] !== row[p[0]]).map(p => ' · ' + p[1] + ' ' + value(p[0], was[p[0]]) + ' → ' + value(p[0], row[p[0]]));
      return diff.length ? head + diff.join('') : recLine(row);
    }
    // What each state means for the sentence is in the docstring of attendance_ai.py. retry: nothing was written, so it may go back in the box.
    // MENU-SCREEN-POPUP-01 (owner 2026-12-18 「그 메인 창에서 무언가를 눌렀을 때 결과는 무조건 팝업인 거야」): pop marks a sentence
    // whose result is the popup 「AI로 입력」 (offerAiResults), not a line under the box. A sentence that still waits for the
    // teacher's [바꾸기] (aiedit) and a result not known (결과 확인 못 함, held for ↻, C7) stay under the box.
    function finishAi(entry, out) {
      const result = patch => patchQ(entry.id, Object.assign({ msg: '', fix: null, head: '', lines: [], retry: false, replay: null, hidden: false, pop: false, popShown: false, outcome: out }, patch));
      if (out.state === 'applied') {
        const before = data() ? data().rowById : new Map();
        const ids = out.rows.map(x => x.recordId).filter(Boolean);
        const lines = out.updated ? out.rows.map(x => aiChangeLine(x, before.get(x.recordId))) : out.rows.map(aiRowDisplay).map(recLine);
        result({ state: 'applied', head: out.message, lines, pop: true });
        // REPORT-CARD-01 (owner 2026-12-08): the sentence came from a student note row and the AI input wrote its row(s),
        // so the note is closed as an entered row closes it: resolve `entered`, asked once. An answer
        // other than 200 leaves the note in the list; nothing is asked again by itself (C7).
        if (entry.intakeItemId) call('/v1/data/intake/resolve', { itemId: entry.intakeItemId, action: 'entered' }).then(r => {
          if (!alive.current) return;
          if (r.status === 200) readSoon(); else toast('출결 기록에는 입력했어요. 이 쪽지는 목록에 남아 있어요. ✕를 눌러 빼 주세요.');
        });
        // 입력함 is in the result popup; the sentence leaves the queue when the popup closes. Nothing about it is kept.
        read().then(() => { if (alive.current) flash(ids); });
        return;
      }
      // AI-ATT-EDIT-02 (owner 2026-12-03): a correction of existing rows. Nothing was written. The line stays amber
      // 확인 필요 while the dialog lists every change; only its [바꾸기] writes, with the table's versioned edit (C7).
      if (out.state === 'confirm' && out.confirm && out.confirm.kind === 'edits') {
        const show = () => openDialog({ kind: 'aiedit', entryId: entry.id, rows: out.rows, span: String(out.confirm.span || '') });
        result({ state: 'check', msg: '바꿀 줄 ' + out.rows.length + '개를 확인해 주세요. 아직 바꾸지 않았어요.', fix: { label: '바꿀 내용 보기', run: show } });
        read().then(() => { if (alive.current && data()) show(); });
        return;
      }
      // 서류 상태 한 번에 바꾸기 (owner 2026-11-16): nothing was written. The table's docs dialog opens on
      // the answered rows with the values preset, and only its button writes (versioned, C7).
      if (out.state === 'confirm' && out.confirm) {
        const c = out.confirm, ids = out.rows.map(x => x.recordId);
        dismissAi(entry.id);
        read().then(() => {
          if (!alive.current || !data()) return;
          const live = ids.filter(id => data().rowById.has(id));
          if (!live.length) { set({ notice: { text: T.STALE, tone: 'warn' } }); return; }
          const m = x => Number(String(x).slice(5, 7));
          const span = m(c.from) === m(c.to) ? m(c.from) + '월' : m(c.from) + '월~' + m(c.to) + '월';
          openDialog({ kind: 'docs', ids: live, g: c.reportStatus, h: c.attachmentStatus,
            title: (spaceLabel(c.studentLabel || '') ? spaceLabel(c.studentLabel) + '의 ' : '') + span + ' ' + live.length + '줄 서류 상태를 바꿀까요?' });
        });
        return;
      }
      if (out.state === 'unknown') {
        result({ state: 'uncertain', msg: T.LOST_WRITE, replay: out.replay });
        check({ own: true });
        return;
      }
      if (out.state === 'blocked') {
        if (out.fix === 'gemini-key') set({ aiNoKey: true });
        result({ state: 'blocked', msg: out.message || T.AI_FAILED, fix: aiFix(out.fix, out.calendarYear), retry: true, pop: true });
      } else if (out.state === 'stale') {
        result({ state: 'check', msg: T.STALE, retry: true, pop: true });
        read();
      } else if (out.state === 'expired') {
        result({ state: 'not-entered', retry: true, pop: true });
      } else if (out.state === 'unavailable') {
        result({ state: 'unavailable', msg: out.message || T.RO, retry: true, pop: true });
        check();
      } else if (out.state === 'signin_required') {
        result({ state: 'check', msg: T.SESSION, fix: { label: '다시 로그인', run: relogin }, retry: true, pop: true });
        set({ net: 'session' });
      } else {
        // ATT-DUP-NOTE-01: a sentence that is already recorded shows the message alone, without 그 줄 보기 or 다시 입력.
        if (out.code === 'ATTENDANCE_DUPLICATE') result({ state: 'check', msg: T.AI_DUPLICATE, pop: true });
        else result({ state: 'check', msg: out.message || T.AI_FAILED, retry: true, pop: true });
      }
    }
    function settleAi(entry, out) {
      try {
        finishAi(entry, out);
      } catch (err) {
        console.error(err);
        patchQ(entry.id, { state: 'check', msg: T.AI_FAILED, fix: null, pop: true, popShown: false });
      }
      uiEvent(opts, 'settled', { queueId: entry.id, stage: 'settled' });
    }
    // Returns whether the sentence went into the queue. memo.aiText is cleared here, so a second Enter before the next render finds nothing to send.
    function queueAi() {
      const text = String(memo.aiText || '').trim();
      if (!data() || !text) return false;
      dropUndo();
      memo.aiText = '';
      memo.seq += 1;
      // AI-ATT-EDIT-02: a correction goes to the AI with the rows of the month shown in the table.
      const entry = { id: memo.seq, text, year: data().year, month: (st().rec && st().rec.ym) || (data().cal && data().cal.thisYm) || kst(new Date().toISOString()).slice(0, 7), run: opts.aiInput, owner: opts, state: 'waiting', msg: '', fix: null, head: '', lines: [], retry: false, replay: null };
      uiEvent(opts, 'submit', { queueId: entry.id, stage: 'submit' });
      set({ aiText: '', notice: null, aiNoKey: false });
      // 확인 필요 lines stay until the next sentence goes in; a sentence still open (대기, 처리 중, 결과 확인 못 함) never leaves, and a
      // result for the popup (pop) leaves when its popup closes.
      updateQ(list => list.filter(e => e.pop || ['blocked', 'check', 'not-entered', 'unavailable'].indexOf(e.state) < 0).concat(entry));
      uiEvent(opts, 'queued', { queueId: entry.id, stage: 'queued', state: 'queued' });
      pumpAcceptedAi();
      return true;
    }
    function receiveQueue() {
      if (!alive.current || generation !== memo.gen) return;
      // Mark each raw completion consumed before settling, because finishAi patches the queue.
      const completed = memo.aiq.filter(e => e.state === 'completed');
      if (completed.length) {
        const ids = new Set(completed.map(e => e.id));
        memo.aiq = memo.aiq.map(e => ids.has(e.id) ? Object.assign({}, e, { state: 'settling', doneAt: e.doneAt || Date.now() }) : e);
        completed.forEach(e => settleAi(e, e.outcome));
        // After this render, so a dialog opened in the same turn (an introduction popup) is seen first.
        setTimeout(offerAiResults, 0);
      }
      set({ aiq: memo.aiq });
    }
    // MENU-SCREEN-POPUP-01: the results of finished sentences open as one popup 「AI로 입력」. A result that comes while it
    // is open joins it; while another dialog is open the results wait, and App offers them again when it closes. Only
    // the mount that holds the queue shows them (a card window does not). Closing the popup takes them out of the queue.
    function offerAiResults() {
      if (!alive.current || generation !== memo.gen || memo.aiListener !== receiveQueue) return;
      const fresh = memo.aiq.filter(e => e.pop && !e.popShown);
      if (!fresh.length) return;
      const open = st().dialog;
      if (open && open.kind !== 'airesult') return;
      const ids = new Set(fresh.map(e => e.id));
      updateQ(list => list.map(e => (ids.has(e.id) ? Object.assign({}, e, { popShown: true }) : e)));
      if (open) set(prev => (prev.dialog && prev.dialog.kind === 'airesult' ? { dialog: Object.assign({}, prev.dialog, { items: prev.dialog.items.concat(fresh) }) } : {}));
      else openDialog({ kind: 'airesult', items: fresh });
    }
    function attachQueue() {
      // A retained applied/stale answer already needs fresh data; revision checks from
      // other answers in the same batch must not race that full read into another one.
      const startup = { read: null, check: null, needsRead: memo.aiq.some(e => e.state === 'completed' && e.outcome && (e.outcome.state === 'applied' || e.outcome.state === 'stale')) };
      queueStartup = startup;
      memo.aiListener = receiveQueue;
      // Rebind only UI actions from completed answers; the worker and its request stay untouched.
      memo.aiq = memo.aiq.map(e => {
        if (!e.outcome || !e.fix) return e;
        const out = e.outcome;
        const fix = out.fix ? aiFix(out.fix, out.calendarYear) : out.state === 'signin_required'
          ? { label: '다시 로그인', run: relogin } : null;
        return Object.assign({}, e, { fix });
      });
      try { receiveQueue(); } finally { queueStartup = null; }
      return startup;
    }
    function detachQueue() {
      if (memo.aiListener === receiveQueue) memo.aiListener = null;
    }
    // ↻ replays each held apply once with its same ID (G4, MAIN §7.3); nothing repeats by itself. An answer settles that sentence.
    async function replayHeld() {
      const held = memo.aiq.filter(e => e.state === 'uncertain' && e.replay);
      for (let i = 0; i < held.length; i++) {
        const entry = held[i];
        if (memo.aiReplays.has(entry.id)) continue;
        memo.aiReplays.add(entry.id);
        let out;
        const gen = memo.gen;
        try {
          out = aiOutcome(await opts.aiInput({ resume: entry.replay }));
        } catch (err) {
          console.error(err);
          if (gen === memo.gen) memo.aiReplays.delete(entry.id);
          continue;
        }
        if (gen !== memo.gen) return;
        memo.aiReplays.delete(entry.id);
        if (out.state === 'unknown') { patchQ(entry.id, { replay: out.replay || entry.replay }); continue; }
        // A requested replay may finish after another same-account window has mounted too.
        // Keep that completion in the same queue; only a generation change may discard it.
        updateQ(list => list.map(e => e.id === entry.id ? Object.assign({}, e, { state: 'completed', outcome: out, doneAt: Date.now() }) : e));
      }
    }
    function putBackAi(entry) {
      if (st().aiText.trim()) { explain({ text: '입력칸의 문장을 먼저 처리해 주세요.', tone: 'muted' }); return; }
      setAiText(entry.text);
      updateQ(list => list.filter(e => e.id !== entry.id));
      const box = bodyRef.current && bodyRef.current.querySelector('.att-entry-box');
      if (box) box.focus();
    }
    // ✕ only hides a line. A result still unknown stays held, so ↻ can settle it; nothing is written or repeated here (C7).
    function dismissAi(id) {
      if (generation !== memo.gen) return;
      if (memo.aiq.some(e => e.id === id && e.state === 'uncertain')) uiEvent(opts, 'removed', { queueId: id, stage: 'removed', state: 'hidden' });
      updateQ(list => list.reduce((out, e) => { if (e.id !== id) out.push(e); else if (e.state === 'uncertain') out.push(Object.assign({}, e, { hidden: true })); return out; }, []));
    }

    /* ---------- holidays ---------- */
    function openHolidayAdd(y) {
      const D = data();
      if (!D) return;
      openDialog({ kind: 'hol', orig: '', v: { d: holidayPreset(D, y), name: '', type: '공휴일', status: '', note: '', source: '' } });
    }

    /* ---------- class settings ---------- */
    async function saveSetting(fields, okDone) {
      const D = data();
      if (!D) return;
      set({ setBusy: true, notice: null });
      try {
        const out = await runWrite({ route: SET, body: Object.assign({ version: D.doc.version }, fields), lockKey: 'set' });
        if (!alive.current) return;
        if (out.kind === 'ok') {
          const docFields = Object.assign({}, fields);
          patchSnap(snap => Object.assign({}, snap, { yearDoc: Object.assign({}, snap.yearDoc, docFields, { version: out.body.version }) }));
          toast('학급 설정을 저장했어요.');
          if (okDone) okDone();
          read();
        } else {
          explain(whyOf(out));
          // Keep typed values on a conflict; the fresh read supplies the next version.
        }
      } finally {
        if (alive.current) set({ setBusy: false });
      }
    }

    function bindLive(el) { liveEl = el; }
    function primaryFromKeyboard(box) {
      const p = box && box.querySelector('[data-primary]');
      if (p) p.click();
    }
    function escapeInDialog(box) {
      const S = st();
      if (S.dialogBusy) return;
      const cancel = box && box.querySelector('[data-cancel]');
      if (dirty.on && cancel && document.activeElement !== cancel) { cancel.focus(); dirty.on = false; return; }
      closeDialog();
    }
    /* ---------- AL10 student reports (2026-11-11 design §6.2, §13.1, §15) ---------- */
    // 기록하기 and 수정해서 기록 are one route: record, with the teacher's edits for the latter. One press, one
    // requestId. A lost answer locks the line as 기록 결과 확인 중 and ↻ replays the same requestId (replayLocks,
    // G4); it is never shown as recorded before a confirmed answer (C7).
    async function recordReport(rep, edits, reviewed) {
      const key = 'report:' + rep.id;
      if (memo.locks[key] || st().busy[key]) return { kind: 'busy' };
      if (!rep.cat && !(edits && edits.category)) { openDialog({ kind: 'report-edit', rep }); return { kind: 'busy' }; }
      const body = { action: 'record', reportId: rep.id, version: rep.version };
      if (edits && Object.keys(edits).length) body.edits = edits;
      // The server checks the exact set the teacher saw. Never add a newly arrived report between
      // successive requests from one click. Other reports still have their submitted dates on the server.
      const proposed = { ...rep, dates: edits?.dates || rep.dates };
      const others = reviewed || reportRivals(proposed, data());
      if (others.length) {
        if (edits?.dates || others.some(other => st().rep.forms[other.id])) {
          const line = x => [x.label, repWho(x), repRange(x.dates), kindWord(x.kind)].join(' · ');
          const mine = line({ ...proposed, kind: edits?.kind || rep.kind });
          if (!window.confirm('이 신고는 수정한 날짜로 기록하고, 아래 다른 신고는 기록하지 않고 처리를 마칠까요?\n\n' + mine + '\n\n' + others.map(line).join('\n'))) return { kind: 'busy' };
        }
        body.setAside = others.map(x => x.id);
      }
      setIn('busy', { [key]: true });
      const out = await runWrite({ route: REPORTS, body, lockKey: key });
      if (out.forgotten) return out;
      set(prev => { const b = Object.assign({}, prev.busy); delete b[key]; return { busy: b }; });
      if (!alive.current) return out;
      if (out.kind === 'ok') {
        const ids = (out.body.rows || []).map(x => x && x.recordId).filter(Boolean);
        if (memo.reportDup[rep.id]) { const d = Object.assign({}, memo.reportDup); delete d[rep.id]; memo.reportDup = d; set({ reportDup: d }); }
        toast(out.body.recordStatus === 'already-recorded' ? '이미 기록된 신고예요.' : '출결 기록에 ' + ids.length + '줄 기록했어요.');
        await read();
        if (alive.current) flash(ids);
        return out;
      }
      if (out.kind === 'refused' && out.code === 'ATTENDANCE_DUPLICATE') {
        const holder = String(out.details.recordId || ''), r = holder && data() ? data().rowById.get(holder) : null;
        memo.reportDup = Object.assign({}, memo.reportDup, { [rep.id]: { date: r ? r.date : '' } });
        set({ reportDup: memo.reportDup });
      } else if (out.kind === 'refused' && out.code === 'CATEGORY_REQUIRED' && !edits) {
        openDialog({ kind: 'report-edit', rep });
        return out;
      } else if (out.kind === 'refused' && (out.code === 'REPORT_CHOICE_REQUIRED' || out.code === 'REPORT_CHOICE_CHANGED')) {
        toast(out.message || '신고가 바뀌었어요. 다시 읽은 뒤 골라 주세요.');
        read();
        return out;
      } else if (out.kind === 'refused' && (out.code === 'REPORT_DECIDED' || out.code === 'REPORT_NOT_FOUND')) {
        toast(out.message || '학생이 취소한 신고예요.');
        read();
        return out;
      }
      if (out.kind !== 'unknown' && !edits) explain(whyOf(out));
      return out;
    }

    return {
      recordReport,
      set, setIn, announce, toast, dropUndo, flash, explain, link, relogin, sessionWhy, reapprove, roWhy, rowWhy, lockedRow, call, read, check, flushRemote,
      runWrite, whyOf, patchSnap, patchRows, moveRows, manualRefresh, closeWindow, openDialog, closeDialog, closeDialogNow, setTab, goCell, setView, setPeriod,
      toggleRow, selectRange, pickRow, moveRowDate, clearSel, chooseMonth, setRecSort, markDirty, openCellList, closeLB, pickLB,
      editCell, commitDate, commitStudent, moveCell, escapeCell, revertRow, enterRow, rowFocus, openStudentPop, openReasonPop, closePop, movePop, pickPop, followPop,
      setAiText, aiCause, aiBlock, queueAi, putBackAi, dismissAi, offerAiResults, focusCell,
      openHolidayAdd, saveSetting, bindLive, primaryFromKeyboard, escapeInDialog, isBusy, adoptInitial,
      attachQueue, detachQueue, calendarStart, calendarEnd, calendarRelease, calendarBlur
    };
  }

  /* ---------- the window ---------- */
  function App(props) {
    const opts = props.opts;
    const [S, setS] = useState(() => initialState(opts));
    const D = useMemo(() => (S.snap ? prepare(S.snap) : null), [S.snap]);
    const W = useMemo(() => (D ? workItems(D) : null), [D]);
    const ref = useRef({ S, D });
    ref.current = { S, D };
    const alive = useRef(true);
    const bodyRef = useRef(null);
    const sheetRef = useRef(null);
    const dialogBox = useRef(null);
    const A = useRef(null);
    if (!A.current) A.current = createActions(opts, setS, ref, alive, bodyRef, sheetRef);
    const ctx = Object.assign({ S, D, W, opts, dialogBox, sheetRef }, A.current);
    // SHEET-NEIS-COL-01: what this PC's 나이스 자동 입력 entered, read each time the sheet is shown (so also on the way back
    // from the 나이스 screen). An answer that did not come or could not be read leaves the column blank.
    useEffect(() => {
      if (S.tab !== 'rec' || typeof opts.neisAuto !== 'function') return undefined;
      let off = false;
      opts.neisAuto('entered', {}).then(o => { if (!off && alive.current) setS(prev => Object.assign({}, prev, { neisIn: (o && o.entered) || null })); }).catch(() => {});
      return () => { off = true; };
    }, [S.tab]);
    if (opts.controller) opts.controller.current = {
      read: () => A.current.manualRefresh(),
      // WIN-TOOL-01: the window's own close button goes through the same door as ✕; a jump names a screen of this window.
      close: () => A.current.closeWindow(true),
      jump: tab => { if (WINDOWS[winOf(opts)].tabs.indexOf(tab) >= 0) A.current.setTab(tab); },
      hasDialog: () => !!ref.current.S.dialog,
      // TABLET-PC-PAGES-01: the browser's Back closes what is open on top (a cell's list, a cell's popup, a dialog as Esc
      // does), and says whether there was something to close.
      back: () => {
        const now = ref.current.S;
        if (now.lb) { A.current.closeLB(true); return true; }
        if (now.pop) { A.current.closePop(); return true; }
        if (now.dialog) { A.current.escapeInDialog(dialogBox.current); return true; }
        return false;
      },
      canLeave: () => {
        const current = ref.current.S;
        if (current.dialog || current.dialogBusy || current.setBusy) {
          A.current.explain({ text: current.dialogBusy || current.setBusy ? '저장하는 중이에요.' : '열린 창에서 저장하거나 취소해 주세요.', tone: 'muted' });
          return false;
        }
        return true;
      }
    };

    useEffect(() => {
      alive.current = true;
      const startup = opts.card ? {} : A.current.attachQueue();
      if (!startup.read) { if (opts.initialRead && S.snap) A.current.adoptInitial(!!startup.check); else A.current.read(); }
      let blurred = false, focusTimer = 0;
      const onBlur = () => { blurred = true; A.current.calendarBlur(); };
      // Deferred, so the click that brought the window back lands first (LOCK-01, OBS-07).
      const onFocus = () => { if (!blurred) return; blurred = false; clearTimeout(focusTimer); focusTimer = setTimeout(() => { A.current.calendarEnd(); A.current.check(); }, FOCUS_CHECK_DELAY_MS); };
      window.addEventListener('blur', onBlur);
      window.addEventListener('focus', onFocus);
      const every = setInterval(() => A.current.check(), CHECK_EVERY_MS);
      const onKey = ev => { if (opts.card && !ref.current.S.dialog && !ev.target.closest?.('.att-card-embed')) return; onDocumentKey(ev, ref, A.current, dialogBox, framed(opts)); };
      document.addEventListener('keydown', onKey);
      // Which row of the sheet the teacher is in. Leaving it saves it, whether by focus or by a press on anything that takes no focus. Switching to another program leaves nothing.
      const keyOfTarget = t => {
        if (!t || !t.closest) return null;
        const tr = t.closest('tr[data-key]');
        if (tr) return tr.dataset.key;
        if (t.closest('.att-lb')) { const lb = ref.current.S.lb; return lb && lb.sheet ? lb.sheet.key : null; }
        return null;
      };
      const onFocusIn = ev => A.current.rowFocus(keyOfTarget(ev.target));
      const onPress = ev => {
        const t = ev.target;
        if (!t.closest || !t.closest('.att-date-picker')) A.current.calendarEnd(true);
        if (t === sheetRef.current || (t.closest && t.closest('.att-pop'))) return;
        A.current.rowFocus(keyOfTarget(t));
      };
      const onRelease = () => A.current.calendarRelease();
      document.addEventListener('focusin', onFocusIn);
      document.addEventListener('mousedown', onPress, true);
      document.addEventListener('mouseup', onRelease, true);
      document.addEventListener('click', onRelease, true);
      return () => {
        alive.current = false;
        if (!opts.card) A.current.detachQueue();
        clearTimeout(focusTimer);
        clearInterval(every);
        window.removeEventListener('blur', onBlur);
        window.removeEventListener('focus', onFocus);
        document.removeEventListener('keydown', onKey);
        document.removeEventListener('focusin', onFocusIn);
        document.removeEventListener('mousedown', onPress, true);
        document.removeEventListener('mouseup', onRelease, true);
        document.removeEventListener('click', onRelease, true);
      };
    }, []);

    useEffect(() => { A.current.flushRemote(); }, [S.remotePending, S.dialog, S.dialogBusy, S.setEdit, S.setBusy, S.busy, S.reading]);
    // LINK-PROMO-GONE-01 (owner 2026-12-18 「7번도 빼.」): the 「담임 선생님이신가요?」 offer that opened by itself the first
    // time the 출결관리 window was opened (LINK-PROMO-01, 2026-12-11) is gone. The way to the link screen is the button of
    // 스마트폰 앱으로 출결 신고's introduction popup (IntroDialog).
    // INTRO-POPUP-01 (owner 2026-12-15 「그 메뉴를 각각 클릭해서 사용자가 처음 들어왔을 때 우리 안내 팝업 뜨는 거 … 그 팝업들이 각 메뉴마다 다
    // 뜨게 하려고 해 … 하단 우측에 닫기랑, 그 닫기 왼쪽에 다시 보지 않기 버튼을 두 개 넣어가지고, 한번 뜨고 다시 안 뜨게 할 수도 있어」): in a
    // tool window, the first time a menu that has a picture (intro.js) is shown since the window was opened, its popup opens.
    // [닫기] closes it until the window is opened again; [다시 보지 않기] is remembered in this account's folder on this PC
    // (bridge.py intro_state / intro_off). A state that cannot be read shows no popup at all (a read failure never brings
    // one back). One dialog at a time: the popup waits for an open dialog and, in 출결관리, for the class's year to be
    // read. Nothing is sent or read from the server for it.
    // INTRO-EVERY-TIME-01 (owner 2026-12-17 「다시는 보지 않기를 누르지 않았는데 다시 그메뉴로 들어갔는데 안뜨더라고. 계속 뜨게 해줄래?」):
    // the popup opens on every visit to the menu's screen (each change to it, and the window opening on it) until
    // [다시 보지 않기] is pressed for that menu. introShown holds the screen whose popup this visit already had, so [닫기]
    // keeps it closed only until the teacher leaves that screen.
    // INTRO-VIDEO-01 (owner 2026-12-18 「이 내용이 다 들어갈 수 있게 영상 다시만들어줘.」; supersedes NOTE-BOARD-01's popups of a
    // note's rows 메시지 원문 · 요약정리 · 등록내역): a screen's popups are those of intro.js. In 출결관리 and 학부모 알림장 a screen
    // has its own (rec, rep, mkrep, neis, lnk). The 도우미 window is one board: when it is shown, 「경기도교육청 Brity messenger
    // 도우미」 (board) opens, and after it is closed, 「관련 메시지 통합」 (merge) (LINK-PROMO-GONE-01's plan 2: one after the
    // other, when the window that holds the button is shown). A popup turned off is skipped; neither opens while a note's
    // popup is open (notePop: the row shown in it, '' while no note is open). introShown holds the screen of this visit and
    // the popups it already had.
    const introShown = useRef({ screen: '', had: [] }), introOff = useRef(null), introAsked = useRef(null);
    const [introTick, setIntroTick] = useState(0);   // the popup looks again once what was turned off has been read
    const [notePop, setNotePop] = useState('');
    // What was turned off is read once per window; the screen's popup and the 나이스 row's press wait for the same read.
    const readIntroOff = () => {
      if (!introAsked.current) introAsked.current = (async () => {
        let off = 'all';
        try { const state = await opts.introState(); if (state && Array.isArray(state.off)) off = new Set(state.off.map(String)); } catch (err) { off = 'all'; }
        introOff.current = off;
        if (alive.current) setIntroTick(n => n + 1);
      })();
      return introAsked.current;
    };
    const introNever = tab => () => {
      introOff.current.add(tab);
      // The file is this PC's own; a write that fails only means the popup comes again the next time the window opens.
      try { Promise.resolve(opts.introOff(tab)).catch(() => {}); } catch (err) { /* nothing more to do */ }
    };
    // NEIS-INTRO-OFF-01 (owner 2026-12-18 「응」 to 「9번 나이스 팝업을 자동 입력이 꺼진 PC에서도 메뉴를 누르면 뜨게 할까요?」):
    // where 나이스 자동 입력 is off the 나이스 row still opens no screen (NEIS-SOON-01), but a press opens its popup
    // (intro.js neis) over the screen shown, on every press until [다시 보지 않기] is pressed for it. Then, and when what was
    // turned off cannot be read, the press shows the toast again. true: the popup opens (now, or once the read is back).
    const soonIntro = tab => {
      const I = window.TMIntro;
      if (!I || !I.has(tab) || !framed(opts) || typeof opts.introState !== 'function') return false;
      const off = () => introOff.current === 'all' || introOff.current.has(tab);
      const open = () => A.current.openDialog({ kind: 'intro', tab, screen: ref.current.S.tab, never: introNever(tab) });
      if (introOff.current !== null) { if (off()) return false; open(); return true; }
      readIntroOff().then(() => {
        if (!alive.current) return;
        if (!off()) { open(); return; }
        const S = ref.current.S;
        if (S.toast && S.toast.act) A.current.announce(T.NEIS_SOON); else A.current.toast(T.NEIS_SOON);
      });
      return true;
    };
    ref.current.soonIntro = soonIntro;
    useEffect(() => {
      const I = window.TMIntro, note = winOf(opts) === 'note', screen = note ? 'board' : S.tab;
      if (!I || !framed(opts) || typeof opts.introState !== 'function') return;
      // The screen under an open introduction changed (a jump from Home): that popup belongs to the screen before.
      if (S.dialog && S.dialog.kind === 'intro' && S.dialog.screen !== screen) { A.current.closeDialog(); return; }
      if (introShown.current.screen !== screen) introShown.current = { screen, had: [] };
      const queue = (note ? ['board', 'merge'] : [screen]).filter(id => I.has(id));
      if (!queue.length) return;
      // In 출결관리 it waits for the complete read of the year.
      if (S.dialog || (note && notePop) || (winOf(opts) === 'att' && (!D || (W && W.partial)))) return;
      if (introOff.current === null) { readIntroOff(); return; }
      if (introOff.current === 'all') return;
      const tab = queue.find(id => introShown.current.had.indexOf(id) < 0 && !introOff.current.has(id));
      if (!tab) return;
      introShown.current.had.push(tab);
      A.current.openDialog({ kind: 'intro', tab, screen, never: introNever(tab) });
    }, [S.tab, notePop, !!S.dialog, D, introTick]);
    // MENU-SCREEN-POPUP-01: results of AI sentences that waited for another dialog open when no dialog is left (after this
    // render, so the introduction popup above comes first).
    useEffect(() => {
      if (S.dialog) return undefined;
      const t = setTimeout(() => A.current.offerAiResults(), 0);
      return () => clearTimeout(t);
    }, [!!S.dialog]);

    // The count goes through the polite live region (SCREENS "Keyboard").
    const announcedSel = useRef(0);
    useEffect(() => {
      if (S.sel.size === announcedSel.current) return;
      announcedSel.current = S.sel.size;
      A.current.announce(S.sel.size ? S.sel.size + '줄 선택' : '선택 없음');
    }, [S.sel.size]);

    // Window height decides the short head.
    useLayoutEffect(() => {
      const measure = () => {
        const short = window.innerHeight < SHORT_HEIGHT;
        if (short !== ref.current.S.short) A.current.set({ short });
      };
      measure();
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }, []);

    // MENU-LEFT-01: wide, the menu is open and pushes the content; under NARROW_BELOW it lies over the content.
    // MENU-OPEN-FIRST-01 (owner 2026-12-15 「PC 앱에서는 좌측 메뉴가 펼쳐져 있는 게 먼저야 … 펼쳐져 있는 게 가장 처음 장면이야」):
    // the first scene of the window has the menu open at any width (narrow: open over the content).
    // MENU-STAY-OPEN-01 (owner 2026-12-17 「좌측메뉴 안닫히게 하라고. 계속 열려있게 해. 다른 지점을 클릭해서 내가 의도적으로 닫지 않는 이상」):
    // only the teacher's own press folds or opens the menu: the ☰ button, or (narrow, menu over the content) a press on the
    // dark part beside it. Choosing a row, a screen change, a popup closing, Esc and a change of the window's width never do;
    // the width only decides whether the open menu pushes the content or lies over it. The choice is kept for this window
    // kind while the program runs (memo.menuOpen), so opening the window again shows the menu as the teacher left it.
    const noteWin = winOf(opts) === 'note';   // NOTE-BOARD-01: no left menu, the board takes the whole window
    const narrowBelow = NARROW_BELOW;
    // MENU-OVER-01 (owner 2026-12-18 「태블릿에서 좌측메뉴가 오른쪽으로 메인화면을 밀어내는게 아니고, 덮으면 되잖아.」): on the tablet's
    // page (WEB) the open menu lies over the content at every width, as it does under NARROW_BELOW in the Windows app: the
    // 56px rail keeps its place in the layout, the open menu comes out as a drawer with the dark part beside it, and the
    // content keeps its width (lying down, the open menu pushed the sheet and its ⋮ column squeezed 사유). A tablet starts
    // with the menu folded in both orientations (후속 요구로 대체: TABLET-PC-PAGES-01's 「lying down it is open」); the
    // teacher's own last press (memo.menuOpen) is kept as before. The Windows app has no window.TMWeb and is as it was.
    // MENU-OVER-02 (owner 2026-12-18 「pc 앱도 무조건 덮개로 바꿔. 덮어야해. 메인 화면이 밀리면 안돼. 규칙으로 정해놔.」): the Windows
    // app too, at every width: the open menu lies over the content as a drawer with the dark part beside it, and the content
    // never moves or narrows. The 56px rail keeps its place. 후속 요구로 대체: MENU-LEFT-01's 「wide, the menu pushes the content」.
    const overContent = () => true;
    const [menu, setMenu] = useState(() => { const narrow = overContent(); const kept = memo.menuOpen[winOf(opts)]; return { narrow, open: typeof kept === 'boolean' ? kept : !WEB }; });
    const setMenuOpen = open => { memo.menuOpen[winOf(opts)] = open; setMenu(m => (m.open === open ? m : Object.assign({}, m, { open }))); };
    useLayoutEffect(() => {
      if (!framed(opts)) return undefined;
      const measure = () => { const narrow = overContent(); setMenu(m => (m.narrow === narrow ? m : Object.assign({}, m, { narrow }))); };
      measure();
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }, [narrowBelow]);

    // The window's place, restored after a linked window closes.
    const restored = useRef(false);
    useLayoutEffect(() => {
      if (restored.current || !D || !bodyRef.current) return;
      restored.current = true;
      if (S.restoreTop) bodyRef.current.scrollTop = S.restoreTop;
    }, [D]);

    // TABLET-PC-PAGES-01: the page that holds this window hears when something that Back should close opens or closes.
    const layered = !!(S.dialog || S.lb || S.pop);
    useEffect(() => { if (typeof opts.onDialog === 'function') opts.onDialog(layered); }, [layered]);
    useEffect(() => {
      if (!S.lb) return undefined;
      const onDown = ev => {
        const t = ev.target;
        if (t.closest && (t.closest('.att-lb') || t === S.lb.el || S.lb.el.contains(t))) return;
        A.current.set({ lb: null });
      };
      document.addEventListener('mousedown', onDown);
      document.addEventListener('touchstart', onDown);   // TOUCH-LAYER-01
      return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('touchstart', onDown); };
    }, [S.lb]);

    // SETUP-ATT-ROW-DROP-01 (owner 2026-12-18): card "work" is the top of 기본 설정 → Calendar · Tasks. It shows the notice and
    // 「결과를 확인하지 못한 작업」 only: no band and no state notice, which belong to the 출결 screens.
    if (opts.card) return html`<div class="att att-card-embed">
      ${opts.card === 'work' ? null : html`<${Bands} ctx=${ctx} />`}
      ${(() => {
        // No read time and no second 읽는 중… under a card window (owner 2026-11-13); a read failure always shows.
        const note = S.readError;
        // The read failure is drawn once, in the middle of the card's body (owner 2026-12-12, it showed twice).
        return null && note;
      })()}
      <div ref=${bodyRef}><${Boundary} opts=${opts}><${Body} ctx=${Object.assign({}, ctx, { card: opts.card })} /></${Boundary}></div>
      ${S.dialog ? html`<${DialogHost} ctx=${ctx} />` : null}
      ${S.toast ? html`<div key=${S.toast.id} class=${'att-toast' + (S.toast.fade ? ' att-toast-fade' : '')} role="status">${S.toast.text}</div>` : null}
      <div class="att-sr" aria-live="polite" ref=${el => A.current.bindLive(el)}></div>
    </div>`;
    const onBackdrop = ev => { if (ev.target === ev.currentTarget && !S.dialog) A.current.closeWindow(); };
    const sheetMode = S.tab === 'rec' && !S.stateNote && !(S.readError && !D);
    // WIN-TOOL-01 · MENU-LEFT-01: the same screens in a top-level window. The menu is at the left, the screen's full name
    // is the title, and there is no tab row, no class line and no ✕ (the window has its own close button).
    if (framed(opts)) return html`
      <div class=${'att att-overlay att-win' + (S.short ? ' att-short' : '')}>
        <div class=${'att-modal att-win-shell' + (menu.narrow && !noteWin ? ' att-win-narrow' : '')} inert=${S.dialog ? true : null}>
          ${noteWin ? null : html`<${LeftMenu} ctx=${ctx} menu=${menu} setMenuOpen=${setMenuOpen} />`}
          ${!noteWin && menu.narrow && menu.open ? html`<div class="att-win-scrim" onClick=${() => setMenuOpen(false)}></div>` : null}
          <div class="att-win-main">
            ${noteWin ? null : html`<${Head} ctx=${ctx} />
            <${Bands} ctx=${ctx} />
            <div class=${'att-body' + (sheetMode ? ' att-body-rec' : '')} ref=${bodyRef} onScroll=${S.lb ? () => A.current.closeLB() : null}>
              ${D ? html`<${DraftRecovery} ctx=${ctx} />` : null}
              <${Boundary} opts=${opts}><${Body} ctx=${ctx} /></${Boundary}>
            </div>`}
            ${noteWin ? html`<${NotesPane} opts=${opts} onPopup=${setNotePop} />` : null}
          </div>
        </div>
        ${S.dialog ? html`<${DialogHost} ctx=${ctx} />` : null}
        ${S.lb ? html`<${ValueList} ctx=${ctx} />` : null}
        ${S.pop ? html`<${CellPop} ctx=${ctx} />` : null}
        ${S.toast ? html`<div key=${S.toast.id} class=${'att-toast' + (S.toast.fade ? ' att-toast-fade' : '')} role="status"><span>${S.toast.text}</span>${S.toast.act ? html`<button type="button" onClick=${S.toast.act.run}>${S.toast.act.label}</button>` : null}</div>` : null}
        <div class="att-sr" aria-live="polite" ref=${el => A.current.bindLive(el)}></div>
      </div>`;
    return html`
      <div class=${'att att-overlay' + (S.short ? ' att-short' : '')} onClick=${onBackdrop}>
        <div class="att-modal" role="dialog" aria-labelledby="att-title" inert=${S.dialog ? true : null}>
          <${Head} ctx=${ctx} />
          <${Tabs} ctx=${ctx} />
          <${Bands} ctx=${ctx} />
          <div class=${'att-body' + (sheetMode ? ' att-body-rec' : '')} ref=${bodyRef} onScroll=${S.lb ? () => A.current.closeLB() : null}>
            ${D ? html`<${DraftRecovery} ctx=${ctx} />` : null}
            <${Boundary} opts=${opts}><${Body} ctx=${ctx} /></${Boundary}>
          </div>
        </div>
        ${S.dialog ? html`<${DialogHost} ctx=${ctx} />` : null}
        ${S.lb ? html`<${ValueList} ctx=${ctx} />` : null}
        ${S.pop ? html`<${CellPop} ctx=${ctx} />` : null}
        ${S.toast ? html`<div key=${S.toast.id} class=${'att-toast' + (S.toast.fade ? ' att-toast-fade' : '')} role="status"><span>${S.toast.text}</span>${S.toast.act ? html`<button type="button" onClick=${S.toast.act.run}>${S.toast.act.label}</button>` : null}</div>` : null}
        <div class="att-sr" aria-live="polite" ref=${el => A.current.bindLive(el)}></div>
      </div>`;
  }

  // WIN-TOOL-01 (stage 3) · NOTE-BOARD-01: the board of the 도우미 window and the popup of a note. notes.js (opts.notes)
  // draws into this box and says which screen of a note's popup is shown ('' when none), for the introduction popups.
  function NotesPane(p) {
    const box = useRef(null), notes = p.opts.notes;
    useLayoutEffect(() => { if (notes) notes.attach(box.current, p.onPopup); }, []);
    return html`<div class="nt-host" ref=${box}></div>`;
  }

  // A paint failure must not leave a blank window or hide itself (OBS-09).
  function Boundary(p) {
    const pair = useErrorBoundary(err => { console.error(err); uiEvent(p.opts, 'page_exception', { errorType: err && err.name || 'Unknown', script: 'attendance.js' }); });
    if (pair[0]) return html`<div class="att-notice att-warn" role="alert">${T.PAINT_FAILED}</div>`;
    return p.children;
  }

  // A failure outside the tab views, such as an answer that cannot be prepared: the window can still close.
  function TopBoundary(p) {
    const pair = useErrorBoundary(err => { console.error(err); uiEvent(p.opts, 'page_exception', { errorType: err && err.name || 'Unknown', script: 'attendance.js' }); });
    if (!pair[0]) return p.children;
    return html`<div class="att att-overlay"><div class="att-modal" role="alert">
      <div class="att-head"><h2 class="att-title">${WINDOWS[winOf(p.opts)].name}</h2><button type="button" class="att-x" aria-label="닫기" onClick=${() => p.opts.onClose && p.opts.onClose()}>✕</button></div>
      <div class="att-body"><div class="att-notice att-warn">${T.PAINT_FAILED}</div></div></div></div>`;
  }

  function onDocumentKey(ev, ref, A, dialogBox, inFrame) {
    if (ev.isComposing || ev.keyCode === 229) return;
    const S = ref.current.S;
    if (ev.key === 'Escape') {
      if (S.lb) { ev.preventDefault(); A.closeLB(true); return; }
      if (S.pop) { ev.preventDefault(); A.closePop(); return; }
      if (S.dialog) { ev.preventDefault(); A.escapeInDialog(dialogBox.current); return; }
      const t = ev.target;
      if (t && t.closest && t.closest('input,select,textarea')) return;
      if (S.sel.size) { A.clearSel(); return; }
      // WIN-TOOL-01: a top-level window is closed with its own close button, not with Esc.
      if (!inFrame) A.closeWindow();
      return;
    }
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
      if (S.dialog) { ev.preventDefault(); A.primaryFromKeyboard(dialogBox.current); }
    }
  }

  function Head(p) {
    const ctx = p.ctx, S = ctx.S, D = ctx.D;
    const spin = S.reading || (!D && !S.readError && !S.stateNote && S.net !== 'session');
    const read = S.readError ? '' : !D && spin ? '읽는 중…' : S.readAt ? readStamp(S.readAt) + '에 읽음' : '';
    const inFrame = framed(ctx.opts);
    // TITLE-SUB-01 (owner 2026-12-09 「똑같은게 중복으로 나오는경우가 있네. 아래거 지워도 되겠네. 작은글씨는 큰 글씨 제목 오른쪽에
    // 두고」): the card heading that repeated the screen's name is gone; its small grey text sits right of the big title.
    const sub = inFrame && S.tab === 'lnk' ? '학생과 학부모가 결석·지각·조퇴·결과를 선생님께 알리는 앱을 설치하는 주소예요' : '';
    return html`<div class="att-head">
      <h2 class="att-title" id="att-title">${inFrame ? (TABS.find(t => t[0] === S.tab) || TABS[0])[1] : D ? titleOf(D, ctx.opts) : WINDOWS[winOf(ctx.opts)].name}${inFrame && AI_TABS.has(S.tab) ? html` <${AiMark} />` : null}${sub ? html`<small class="att-title-sub">${sub}</small>` : null}</h2>
      <span class="att-save">${read}</span>
      <${Btn} ctx=${ctx} cls=${'att-refresh' + (spin ? ' att-checking' : '')} title="새로 읽기" label="새로 읽기" why=${spin ? { text: T.REFRESHING, tone: 'muted' } : null} onClick=${ctx.manualRefresh}><${RefreshIcon} /></${Btn}>
      ${S.tab === 'rep' && D && ctx.W && !S.stateNote ? html`<${RepActions} ctx=${ctx} />` : null}
      ${inFrame ? null : html`<button type="button" class="att-x" aria-label="닫기" onClick=${() => ctx.closeWindow(true)}>✕</button>`}
    </div>`;
  }

  // MENU-LEFT-01: the icons of the left menu (24 grid, drawn as lines like the app's other icons).
  const MENU_ICONS = {
    menu: html`<line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/>`,
    home: html`<path d="M3 11 12 3l9 8"/><path d="M5.5 9.5V20h13V9.5"/><path d="M10 20v-6h4v6"/>`,
    table: html`<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="3" x2="9" y2="21"/>`,
    phone: html`<rect x="6" y="2" width="12" height="20" rx="2.5"/><line x1="10.5" y1="18" x2="13.5" y2="18"/>`,
    chart: html`<line x1="4" y1="20" x2="20" y2="20"/><line x1="7" y1="16" x2="7" y2="11"/><line x1="12" y1="16" x2="12" y2="5"/><line x1="17" y1="16" x2="17" y2="8"/>`,
    bell: html`<path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7 2.5 7h-17S6 15 6 9"/><path d="M10 20a2 2 0 0 0 4 0"/>`,
    send: html`<path d="M21 3 10 14"/><path d="M21 3 14 21l-4-7-7-4Z"/>`,
    history: html`<path d="M3 12a9 9 0 1 0 2.64-6.36L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>`,
    list: html`<line x1="9" y1="6" x2="20" y2="6"/><line x1="9" y1="12" x2="20" y2="12"/><line x1="9" y1="18" x2="20" y2="18"/><line x1="4.5" y1="6" x2="4.51" y2="6"/><line x1="4.5" y1="12" x2="4.51" y2="12"/><line x1="4.5" y1="18" x2="4.51" y2="18"/>`,
    file: html`<path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7Z"/><path d="M14 2v5h5"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="13" y2="17"/>`,
    summary: html`<rect x="4" y="3" width="16" height="18" rx="2"/><line x1="8" y1="8" x2="16" y2="8"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="8" y1="16" x2="12" y2="16"/>`,
    calplus: html`<rect x="3" y="4" width="18" height="17" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="12" y1="13" x2="12" y2="18"/><line x1="9.5" y1="15.5" x2="14.5" y2="15.5"/>`,
    users: html`<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>`,
    calendar: html`<rect x="3" y="4" width="18" height="17" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="16" y1="2" x2="16" y2="6"/>`,
    grid: html`<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="9" x2="9" y2="21"/><line x1="15" y1="9" x2="15" y2="21"/>`,
  };
  const MenuIcon = p => html`<svg class="att-menu-ic" viewBox="0 0 24 24" aria-hidden="true">${MENU_ICONS[p.name]}</svg>`;
  // What a row's count counts, for its tooltip. The counts are the product's own (workItems); none while the year is not read whole.
  function menuCount(W, tab, notes) {
    if (!W || W.partial) return null;
    // 알림장 만들어 보내기: the notes whose 안내 has not gone out yet (family.js).
    if (tab === 'make') return notes ? { n: notes, tip: '아직 보내지 않은 쪽지 안내 ' + notes + '건' } : null;
    if (tab === 'rep' && W.repCount) return { n: W.repCount, tip: '기록할 신고 ' + W.repCount + '건' };
    return null;
  }
  function LeftMenu(p) {
    const ctx = p.ctx, S = ctx.S, W = ctx.W, menu = p.menu, rail = !menu.open;
    const unsent = FAMILY ? FAMILY.useFamily(ctx, winOf(ctx.opts) === 'family') : 0;
    const toggle = () => p.setMenuOpen(!menu.open);
    // NEIS-SOON-01: a row without a screen leaves the drawer open (only its toast shows).
    const pick = tab => ctx.setTab(tab);   // MENU-STAY-OPEN-01: a chosen row never folds the menu
    return html`<nav class=${'att-menu att-menu-note' + (rail ? ' att-menu-rail' : '') + (menu.narrow && menu.open ? ' att-menu-drawer' : '')} aria-label=${WINDOWS[winOf(ctx.opts)].name + ' 화면'}>
      <button type="button" class="att-menu-ham" aria-label=${menu.open ? '메뉴 접기' : '메뉴 펼치기'} title=${menu.open ? '메뉴 접기' : '메뉴 펼치기'} aria-expanded=${menu.open ? 'true' : 'false'} onClick=${toggle}><${MenuIcon} name="menu" /></button>
      ${ctx.opts.onHome ? html`<button type="button" class="att-menu-row att-menu-home" title=${rail ? '홈' : null} onClick=${() => ctx.opts.onHome()}><${MenuIcon} name="home" /><span class="att-menu-nm"><span class="att-menu-t">홈</span></span></button>` : null}
      ${menuOf(ctx.opts).map(group => html`${group[1].map(row => {
          // LEFT-MENU-02: a group name is a label, not a button.
          if (row[3] === 'group') return html`<div key=${row[0]} class="att-menu-row att-menu-grp" aria-hidden=${rail ? 'true' : null}><${MenuIcon} name=${row[2]} /><span class="att-menu-nm"><span class="att-menu-t">${row[1]}</span></span></div>`;
          const on = S.tab === row[0], count = menuCount(W, row[0], unsent), parent = row[3] === 'parent' && NOTE_VIEWS.indexOf(S.tab) >= 0;
          return html`<button type="button" key=${row[0]} data-tab=${row[0]} class=${'att-menu-row' + (row[3] === 'sub' ? ' att-menu-sub' : '') + (row[3] === 'parent' ? ' att-menu-parent' : '') + (parent ? ' att-menu-par' : '') + (on ? ' att-on' : '') + (WEB && !opensScreen(row[0]) ? ' att-menu-pc' : '')} aria-current=${on ? 'page' : null}
            title=${count ? row[1] + ' · ' + count.tip : rail ? row[1] : null} onClick=${() => pick(row[0])}>
            <${MenuIcon} name=${row[2]} /><span class="att-menu-nm"><span class="att-menu-t">${row[1]}</span><span class="att-menu-b" aria-hidden="true">${row[1]}</span></span>
            ${row[4] ? html`<${AiMark} />` : null}${WEB && !opensScreen(row[0]) ? html`<${PcTag} />` : null}${count ? html`<span class="att-cnt" aria-label=${count.tip}>${count.n}</span>` : null}</button>`;
        })}`)}
    </nav>`;
  }

  function Tabs(p) {
    const ctx = p.ctx, S = ctx.S, W = ctx.W, tabs = tabsOf(ctx.opts);
    const keyNav = ev => {
      if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return;
      ev.preventDefault();
      const i = tabs.findIndex(x => x[0] === S.tab), n = tabs[(i + (ev.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length][0];
      ctx.setTab(n);
      const box = ev.currentTarget;
      setTimeout(() => { const el = box.querySelector('[data-tab="' + n + '"]'); if (el) el.focus(); }, 0);
    };
    return html`<div class="att-tabs" role="tablist" aria-label=${WINDOWS[winOf(ctx.opts)].name + ' 화면'} onKeyDown=${keyNav}>
      ${tabs.map(t => {
        const n = W && !W.partial && t[0] === 'rep' ? W.repCount : 0;
        return html`<button type="button" key=${t[0]} data-tab=${t[0]} class=${'att-tab' + (S.tab === t[0] ? ' att-on' : '')} role="tab" aria-selected=${S.tab === t[0] ? 'true' : 'false'}
          tabindex=${S.tab === t[0] ? 0 : -1} onClick=${() => ctx.setTab(t[0])}>${t[1]}${n ? html`<span class="att-cnt" aria-label=${n + '개'}>${n}</span>` : null}</button>`;
      })}
    </div>`;
  }

  function Bands(p) {
    const ctx = p.ctx, S = ctx.S, D = ctx.D;
    const bands = [];
    if (S.net === 'down') bands.push(html`<div key="down" class="att-band att-muted" role="status">${'서버에 연결하지 못했어요' + (S.readAt ? ' · ' + readStamp(S.readAt).replace(/\(.\)/, '') + '에 읽은 내용이에요' : '')}</div>`);
    if (S.net === 'session') bands.push(html`<div key="session" class="att-band att-warn" role="status"><span>${T.SESSION}</span><span class="att-spacer"></span><button type="button" class="att-btn-quiet att-btn-sm" onClick=${ctx.relogin}>다시 로그인</button></div>`);
    // MAIN §7.9: from 1 March the newest year turns read-only until the teacher starts the new one.
    const offer = D && D.readOnly && D.raw.currentYearReady === false && D.year === D.raw.activeYear && S.net === 'ok';
    if (D && D.readOnly) bands.push(html`<div key="earlier" class=${'att-band ' + (offer ? 'att-warn' : 'att-muted')} role="status"><span>${offer ? D.raw.currentSchoolYear + '학년도가 시작됐어요. 새 학년도를 시작하면 이어서 쓸 수 있어요.' : earlierYearText(D.year)}</span>${offer ? html`<span class="att-spacer"></span><button type="button" class="att-btn-quiet att-btn-sm" onClick=${() => ctx.openDialog({ kind: 'rollover' })}>새 학년도 시작</button>` : null}</div>`);
    if (D && !D.readOnly && D.doc.rolledOverFrom && !D.students.length && S.net === 'ok') bands.push(html`<div key="rostercopy" class="att-band att-warn" role="status"><span>${D.doc.rolledOverFrom + '학년도 학생·학부모 명단을 그대로 가져올 수 있어요.'}</span><span class="att-spacer"></span><button type="button" class="att-btn-quiet att-btn-sm" onClick=${() => ctx.openDialog({ kind: 'rostercopy' })}>작년 학생·학부모 명단 복사</button></div>`);
    if (S.remotePending === 'remote') bands.push(html`<div key="remote" class="att-band att-muted" role="status">다른 컴퓨터에서 바뀐 내용이 있어요. 지금 하는 일을 마치면 불러와요.</div>`);
    return bands.length ? bands : null;
  }

  function Body(p) {
    const ctx = p.ctx, S = ctx.S, D = ctx.D;
    if (ctx.card === 'work') return D ? html`<${NoticeSlot} ctx=${ctx} /><${ConnectWork} ctx=${ctx} />` : null;   // SETUP-ATT-ROW-DROP-01
    if (S.stateNote === 'import') return html`<div class="fill-center"><div class="att-notice att-muted" role="status">${T.IMPORTING}</div></div>`;
    if (S.stateNote === 'import-failed') return html`<div class="fill-center"><div class="att-notice att-muted" role="status">${T.IMPORT_FAILED}</div></div>`;
    if (S.stateNote === 'no-year') return html`<div class="fill-center"><div class="att-notice att-muted" role="status">${T.NO_YEAR}</div></div>`;
    if (S.readError && !D) return html`<div class="fill-center"><div class="att-notice att-warn" role="status">${S.readError}</div></div>`;
    if (ctx.card === 'holidays') return html`<${HolidaysTab} ctx=${ctx} />`;
    // 2026-11-17 (owner): 학생 결석 신고 링크 lives only in its attendance-window tab, not in 연결 → 출결 or the wizard.
    if (ctx.card === 'connect') return D ? html`<${NoticeSlot} ctx=${ctx} /><${ConnectWork} ctx=${ctx} />` : null;
    const View = { rep: ReportsTab, lnk: LinksTab, rec: RecordsTab, sum: SummaryTab, neis: NeisTab, mkrep: MakeReportTab, make: FAMILY && FAMILY.MakeTab, sent: FAMILY && FAMILY.SentTab }[S.tab] || RecordsTab;
    return html`<${View} ctx=${ctx} />`;
  }

  /* ---------- entry bar ---------- */
  function EntryBar(p) {
    const ctx = p.ctx, S = ctx.S, D = ctx.D;
    const boxRef = useRef(null);
    useLayoutEffect(() => {
      const t = boxRef.current;
      if (!t) return;
      t.style.height = '34px';
      t.style.height = Math.min(78, Math.max(34, t.scrollHeight + 2)) + 'px';
    });
    const cause = D ? ctx.aiCause() : null, block = ctx.aiBlock();
    // VOICE-WINH-01 (owner 2026-12-04): the microphone button puts the caret in the box and has the program send Win+H,
    // so Windows voice typing turns on. Windows listens and recognises; the page cannot know whether a word was heard,
    // so the line below says only what was done. One grey line, replaced by the next press and cleared when a sentence is sent.
    const [voice, setVoice] = useState('');
    const onVoice = async () => {
      const box = boxRef.current;
      if (!box) return;
      // TABLET-PC-PAGES-01: on a tablet the browser listens (tablet.js): the words go into the box as they are heard, and
      // the grey line says what the browser is doing.
      if (WEB) { WEB.voice(box, line => { setVoice(line || ''); if (line) ctx.announce(line); }, value => ctx.setAiText(value)); return; }
      box.focus();
      let out = null, said = '';
      try { out = await ctx.opts.voiceTyping(); } catch (e) { said = (e && e.message) || T.VOICE_UNKNOWN; }
      if (out) said = !out.sent ? (out.why || T.VOICE_UNKNOWN) : out.panel === 'opened' ? T.VOICE_ON : out.panel === 'was_open' ? T.VOICE_AGAIN : T.VOICE_SENT;
      setVoice(said);
      ctx.announce(said);
    };
    const send = () => { setVoice(''); return ctx.queueAi(); };
    // Enter sends and Shift+Enter breaks the line. While a Hangul syllable is still being composed the Enter belongs to the IME (isComposing or keyCode 229);
    // the Enter that follows finds the last syllable already in the box, which is what is read here, not the state a render behind.
    const onKey = ev => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.key !== 'Enter' || ev.shiftKey || ev.altKey) return;
      ev.preventDefault();
      const box = ev.currentTarget, strong = ev.ctrlKey || ev.metaKey;
      if (ev.repeat || (!box.value.trim() && !strong)) return;
      ctx.setAiText(box.value);
      const why = ctx.aiBlock();
      if (why) ctx.explain(why);
      else if (send()) box.value = '';
    };
    return html`
      <div class="att-entry">
        <span class="att-el">${T.AI_LABEL}</span>
        <textarea class="att-entry-box" ref=${boxRef} rows="1" placeholder="예: 7번 조OO 오늘 늦잠으로 지각" aria-label=${T.AI_LABEL} value=${S.aiText}
          onInput=${ev => ctx.setAiText(ev.target.value)} onKeyDown=${onKey}></textarea>
        <span class="att-entry-acts">
          <button type="button" class="att-voice" title=${WEB ? WEB.voiceName : T.VOICE_TIP} aria-label=${WEB ? WEB.voiceName : T.VOICE_LABEL}
            onMouseDown=${ev => ev.preventDefault()} onClick=${onVoice}><${MicIcon} /></button>
          <${Btn} ctx=${ctx} cls="att-btn att-btn-ai" title="Enter" why=${block} onClick=${send}>AI로 입력</${Btn}>
        </span>
        ${voice ? html`<div class="att-voice-hint">${voice}</div>` : null}
        <${AiQueue} ctx=${ctx} />
      </div>
      ${cause ? html`<div class="att-ecause"><div class="att-notice att-warn att-grow">${cause.text}</div><${FixBtn} fix=${cause.fix} /></div>` : null}`;
  }

  // A space of two lines that is always there, so nothing below it moves: 처리 중… and the count waiting, then empty.
  // MENU-SCREEN-POPUP-01: a finished sentence's result is the popup 「AI로 입력」 (AiResultDialog), not a line here. What stays
  // here is what is not finished: 대기, 처리 중, 결과 확인 못 함 (held for ↻, C7) and a correction that waits for [바꾸기].
  function AiQueue(p) {
    const ctx = p.ctx, q = ctx.S.aiq.filter(e => !e.hidden && !e.pop);
    const boxRef = useRef(null);
    useLayoutEffect(() => { if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight; }, [q.length]);
    const waiting = q.filter(e => e.state === 'waiting');
    const shown = q.filter(e => e.state !== 'waiting' || e === waiting[0]);
    const grow = q.some(e => ['waiting', 'running', 'applied'].indexOf(e.state) < 0);
    return html`<div class=${'att-q' + (grow ? ' att-q-grow' : '')} ref=${boxRef} role="status">${shown.map(e => (e.state === 'waiting'
      ? html`<div class="att-resl" key="waiting"><${Chip} tone="muted">대기</${Chip}><span class="att-resl-tx">${'기다리는 문장 ' + waiting.length + '개'}</span></div>`
      : html`<${AiLine} key=${e.id} ctx=${ctx} e=${e} />`))}</div>`;
  }
  function AiLine(p) {
    const ctx = p.ctx, e = p.e;
    const said = html`<span class="att-q-said" title=${e.text}>${'“' + e.text + '”'}</span>`;
    // A line of a student note row has no 다시 입력: the sentence is still in that row's box.
    const again = e.retry ? html`<button type="button" class="att-btn-quiet att-btn-sm" onClick=${() => ctx.putBackAi(e)}>다시 입력</button>` : null;
    const dismiss = html`<button type="button" class="att-ic-btn" aria-label="안내 닫기" onClick=${() => ctx.dismissAi(e.id)}>✕</button>`;
    if (e.state === 'running' || e.state === 'completed' || e.state === 'settling') return html`<div class="att-resl"><${Chip} tone="muted">처리 중…</${Chip}><span class="att-resl-tx">${e.ai ? html`<span class="att-q-ai">${e.ai}</span>` : null}${said}</span></div>`;
    if (e.state === 'uncertain') return html`<div class="att-resl"><${Chip} tone="warn">결과 확인 못 함</${Chip}><span class="att-resl-tx">${e.msg} ${said}</span>${dismiss}</div>`;
    if (e.state === 'blocked') return html`<div class="att-notice att-warn att-nrow att-q-line"><span class="att-notice-tx">${e.msg} ${said}</span><${FixBtn} fix=${e.fix} />${again}${dismiss}</div>`;
    if (e.state === 'check') return html`<div class="att-resl"><${Chip} tone="warn">확인 필요</${Chip}><span class="att-resl-tx">${e.msg} ${said}</span><${FixBtn} fix=${e.fix} />${again}${dismiss}</div>`;
    if (e.state === 'not-entered') return html`<div class="att-resl"><${Chip} tone="muted">${T.NOT_ENTERED}</${Chip}><span class="att-resl-tx">${said}</span>${again}${dismiss}</div>`;
    if (e.state === 'unavailable') return html`<div class="att-resl"><${Chip} tone="muted">${e.msg}</${Chip}><span class="att-resl-tx">${said}</span>${again}${dismiss}</div>`;
    return html`<div class="att-resl"><${Chip} tone="ok">입력함</${Chip}><span class="att-resl-tx">${e.head}
      ${e.lines.map(line => html`<div class="att-rec">${line}</div>`)}</span>
    </div>`;
  }

  /* ---------- period and filter bars ---------- */
  function PeriodSeg(p) {
    const ctx = p.ctx, D = ctx.D, v = ctx.S.view, cal = D.cal;
    const segs = [];
    if (cal.inYear) {
      segs.push(['week', '이번 주', v.period === 'week' && v.wk === mondayOf(D.today)]);
      segs.push(['this', '이번 달(' + monOf(cal.thisYm + '-01') + '월)', v.period === 'month' && v.ym === cal.thisYm]);
      if (cal.lastYm) segs.push(['last', '지난달(' + monOf(cal.lastYm + '-01') + '월)', v.period === 'month' && v.ym === cal.lastYm]);
      segs.push(['term', '이번 학기(' + cal.term.label + ')', v.period === 'term']);
    }
    segs.push(['year', '학년 전체', v.period === 'year']);
    segs.push(['custom', '기간 선택', v.period === 'custom']);
    return html`<span class="att-seg" role="group" aria-label="기간">
      ${segs.map(s => html`<button type="button" key=${s[0]} class=${s[2] ? 'att-on' : ''} aria-pressed=${s[2] ? 'true' : 'false'} onClick=${() => ctx.setPeriod(s[0])}>${s[1]}</button>`)}</span>`;
  }
  const FilterSelect = p => html`<label class="att-fl">${p.label} <select value=${p.value} onChange=${ev => p.onChange(ev.target.value)}>${p.options.map(o => html`<option value=${o[0]} selected=${o[0] === p.value}>${o[1]}</option>`)}</select></label>`;
  function studentFilter(ctx) {
    const D = ctx.D, v = ctx.S.view;
    return html`<${FilterSelect} label="학생" value=${v.stu} onChange=${val => ctx.setView({ stu: val })}
      options=${[['', '전체 (' + D.students.length + '명)']].concat(D.students.map(s => [s.id, s.label + (s.status !== '재적' ? ' (' + s.status + ')' : '')]))} />`;
  }
  const catFilter = ctx => html`<${FilterSelect} label="구분" value=${ctx.S.view.cat} onChange=${val => ctx.setView({ cat: val })} options=${[['', '전체']].concat(CATS.map(c => [c, c]))} />`;
  const kindFilter = ctx => html`<${FilterSelect} label="종류" value=${ctx.S.view.kind} onChange=${val => ctx.setView({ kind: val })} options=${[['', '전체']].concat(KINDS.map(c => [c, c]))} />`;
  const searchBox = ctx => html`<input class="att-search" type="search" placeholder="이름·사유 검색" aria-label="이름·사유 검색" value=${ctx.S.view.q} onInput=${ev => ctx.setView({ q: ev.target.value })} />`;

  /* ---------- 출결 기록: a sheet of one month (D26, D27) ---------- */
  // Column widths. No stacking at any width: below the sum the table scrolls sideways with the first three columns pinned.
  // No 독려 column and no 독려 button here: 출결 서류 독려 goes out with the 학부모 알림장 (PARENT-NOTICE-04). The row-action column keeps its fixed width (저장 중…, 취소).
  // GRIP-LEFT-01 (owner 2026-12-12): the drag handle sits left of the check box in the first column.
  // PARENT-MEMO-01, SHEET-NEIS-COL-01: 나이스 stands before the last column, 학부모 쪽지 (the 학부모's words to the teacher).
  // TOUCH-LAYER-01: for a finger the first column is wide enough for the handle (⠿), and a last column holds the row's ⋮.
  // The two columns of free text (사유, 학부모 쪽지) give the room for both: a tablet lying on its side (1180px) shows
  // the whole row with its ⋮, and a cut text is read with a press (the tip below).
  // SHEET-NEIS-COL-01: 나이스 is 54px (the header's three letters, the 「입력」 mark) and 학부모 쪽지 82/84px, its whole header.
  const sheetCols = () => (touchUi() ? [68, 98, 86, 74, 62, null, 56, 78, 78, 66, 96, 44] : [48, 98, 86, 74, 62, null, 56, 78, 78, 66, 96]);
  const REASON_MIN = 90, REASON_MIN_TOUCH = 50;
  const SHEET_ROW_H = 34;
  const SHORT_HEIGHT = 480;
  const READ_SOON_MS = 1200, REASON_SUGGESTIONS = 6;
  const CELL_ORDER = ['ck', 'date', 'student', 'cat', 'kind', 'reason', 'period', 'g', 'h'];
  const DOC_OPTIONS = [['', '(비움)'], ['제출', '제출'], ['미제출', '미제출'], ['해당없음', '해당없음']];
  const sheetOptions = field => (field === 'cat' ? CATS.map(c => [c, c]) : field === 'kind' ? KINDS.map(c => [c, c])
    : field === 'period' ? PERIODS.map(x => [x, x || '—']) : DOC_OPTIONS);

  function RecordsTab(p) {
    const ctx = p.ctx;
    // REC-ONE-CARD-01 (owner 2026-12-09 「다 한 프레임 안에 들어오게 해. 월 선택이 맨 위로 올라가고, 그 아래 ai 입력 들어가게
    // 하고, 그아래 바로 표 나오게 해줘」): one white card — months, then the AI entry, then the count row and the sheet.
    return html`
      <div class="att-reccard">
        <${SheetBar} ctx=${ctx} entry=${html`<${EntryBar} ctx=${ctx} />`} />
        <${NoticeSlot} ctx=${ctx} />
        <${SheetBlock} ctx=${ctx} />
      </div>`;
  }

  function barCheck(ctx, k, rows, pick) {
    const ro = ctx.roWhy();
    if (ro) return ro;
    if (!rows.length) return hint(pick || T.PICK);
    if (rows.length > LIMIT_TICKED) return { text: '한 번에 ' + LIMIT_TICKED + '줄까지 할 수 있어요. 줄을 줄여 다시 골라 주세요.', tone: 'muted' };
    if (rows.some(r => ctx.lockedRow(r.id))) return { text: T.LOST_WRITE };
    if (k === 'docs') return rows.some(r => !r.deletedAt) ? null : { text: '선택한 줄에는 서류 상태를 바꿀 줄이 없어요.', tone: 'muted' };
    if (k === 'move') return rows.some(r => !r.deletedAt && r.date) ? null : { text: '선택한 줄에는 날짜를 바꿀 줄이 없어요.', tone: 'muted' };
    if (k === 'reports') return rows.some(r => !r.deletedAt && r.date && /결석|지각|조퇴|결과/.test(r.kind || '')) ? null : { text: '선택한 줄에는 신고서를 만들 줄이 없어요.', tone: 'muted' };
    if (k === 'tasks') {
      if (!ctx.D.doc.taskListId) return { text: 'Tasks 목록을 아직 고르지 않았어요. 기본 설정 → Calendar · Tasks에서 조종례 전달 Tasks 목록을 골라 주세요.' };
      return rows.some(r => !r.deletedAt && (r.g === '미제출' || r.h === '미제출')) ? null : { text: '선택한 줄에는 미제출 서류가 없어요.', tone: 'muted' };
    }
    if (k === 'del') {
      const n = rows.filter(E.canDelete).length;
      if (!n) return { text: '선택한 줄은 지금 삭제할 수 없어요.', tone: 'muted' };
      return n > LIMIT_DELETE ? { text: '한 번에 ' + LIMIT_DELETE + '줄까지 삭제할 수 있어요. 줄을 줄여 다시 골라 주세요.', tone: 'muted' } : null;
    }
    return null;
  }

  const neisReason = x => [x.r.reason, x.period].filter(Boolean).join(' · ');
  // The printed page of the month: [인쇄] writes it in a hidden iframe; NEIS-SAVE-01 [저장] → PDF puts the same
  // document in the page (print-only, in a shadow root) for Chromium's printToPDF.
  function neisDoc(m, mode, root) {
    const esc =v => String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const opts = (list, on) => list.map(x => (x === on ? '● <b>' + esc(x) + '</b>' : '○ ' + esc(x))).join('&nbsp;&nbsp;');
    const cells = (list, on) => list.map(x => '<td class="o' + (x === on ? ' on' : '') + '">' + (x === on ? '●' : '○') + ' ' + esc(x) + '</td>').join('');
    // NEIS's window has no period field (owner 2026-11-16): the period goes after the reason as text.
    const box = x => '<table class="box"><tr><th colspan="5">' + esc(x.n + '번 ' + x.name) + '</th></tr>'
      + '<tr><td class="l">종류</td>' + cells(NEIS_KINDS, x.kind) + '</tr>'
      + '<tr><td class="l">구분</td>' + cells(NEIS_CATS, x.r.cat) + '</tr>'
      + '<tr><td class="l">사유</td><td class="r" colspan="4">' + esc(neisReason(x)) + '</td></tr></table>';
    const body = !m.rows.length ? '<p>이 달에는 출결 기록이 없어요.</p>' : mode === 'box'
      ? m.days.map(d => '<h2>' + esc(m.dayLabel(d.date)) + ' <small>' + d.lines.length + '건</small></h2>' + d.lines.map(box).join('')).join('')
      : m.days.map(d => '<section><h2>' + esc(m.dayLabel(d.date)) + ' <small>' + new Set(d.lines.map(x => x.r.studentId || x.r.label)).size + '명</small></h2><table><tr><th>번호</th><th>성명</th><th>마감</th>'
        + m.cols.map(c => '<th class="c">' + esc(c) + '</th>').join('') + '<th>사유</th></tr>'
        + d.lines.map(x => '<tr><td class="c">' + esc(x.n) + '</td><td>' + esc(x.name) + '</td><td>' + esc(x.close) + '</td>' + m.cols.map(c => '<td class="c">' + (x.marks.includes(c) ? 'ø' : '') + '</td>').join('') + '<td>' + esc(x.r.reason) + '</td></tr>').join('')
        + '</table></section>').join('');
    const css = root + '{font-family:"Malgun Gothic",sans-serif;font-size:10.5pt;color:#000;margin:0}h1{font-size:14pt;margin:0 0 4mm}h2{font-size:11pt;margin:5mm 0 1.5mm}h2 small{font-weight:400;color:#444}'
      + 'table{width:100%;border-collapse:collapse}th,td{border:1px solid #888;padding:1.2mm 1.6mm;text-align:left;white-space:nowrap}th{background:#eee;font-weight:600}.c{text-align:center}td:last-child{white-space:normal}'
      + '.box{width:auto;table-layout:fixed;margin:0 0 3mm;break-inside:avoid}.box th{text-align:left}.box td{width:20mm;color:#777}.box td.l{width:12mm;color:#000;background:#f4f4f4;font-weight:600}.box td.on{color:#000;font-weight:700}.box td.r{color:#000;white-space:normal}'
      + 'section{break-inside:avoid}';
    const page = '@page{size:A4 ' + (mode === 'box' ? 'portrait' : 'landscape') + ';margin:10mm}';
    const head = '<h1>' + esc(m.title + (mode === 'box' ? ' · 입력 상자' : ' · 표')) + ' <small style="font-size:10pt;font-weight:400">' + m.rows.length + '건</small></h1>';
    return { css, page, html: head + body, title: esc(m.title) };
  }
  function printNeis(m, mode) {
    const doc = neisDoc(m, mode, 'body');
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(frame);
    const w = frame.contentWindow;
    w.document.open();
    w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>' + doc.title + '</title><style>' + doc.css + doc.page + '</style></head><body>' + doc.html + '</body></html>');
    w.document.close();
    setTimeout(() => { w.focus(); w.print(); setTimeout(() => frame.remove(), 1000); }, 100);
  }
  // NEIS-SAVE-01 (owner 2026-12-01): [저장] → 엑셀(.xlsx) or PDF of the view on screen, saved where the teacher chooses.
  function neisSaveDoc(m, mode, ym) {
    return { mode, title: m.title + (mode === 'box' ? ' · 입력 상자' : ' · 표'), count: m.rows.length + '건', cols: m.cols,
      sheet: monOf(ym + '-01') + '월 ' + (mode === 'box' ? '입력 상자' : '표'), kinds: NEIS_KINDS, cats: NEIS_CATS,
      days: m.days.map(d => ({ label: m.dayLabel(d.date), count: mode === 'box' ? d.lines.length + '건' : new Set(d.lines.map(x => x.r.studentId || x.r.label)).size + '명',
        lines: d.lines.map(x => ({ n: String(x.n), name: x.name, close: x.close, marks: m.cols.map(c => x.marks.includes(c)),
          reason: x.r.reason || '', kind: x.kind, cat: x.r.cat || '', note: neisReason(x) })) })) };
  }
  // The PDF is Chromium's print of the same document [인쇄] prints: it sits in the page only for that call,
  // hidden on screen, alone in print, in a shadow root so the window's own styles do not reach it.
  async function neisPdf(m, mode, save, name) {
    const doc = neisDoc(m, mode, '.doc');
    const host = document.createElement('div');
    host.id = 'att-pdf-host';
    host.attachShadow({ mode: 'open' }).innerHTML = '<style>:host{all:initial;display:block}' + doc.css + '</style><div class="doc">' + doc.html + '</div>';
    const style = document.createElement('style');
    style.textContent = '@media screen{#att-pdf-host{display:none!important}}@media print{html,body{height:auto!important;min-height:0!important;max-height:none!important;'
      + 'overflow:visible!important;background:#fff!important;margin:0!important;padding:0!important}body>*:not(#att-pdf-host){display:none!important}#att-pdf-host{display:block!important}}' + doc.page;
    document.head.appendChild(style);
    document.body.appendChild(host);
    try { return await save('pdf', name, null); } finally { host.remove(); style.remove(); }
  }
  function NeisSaveAsk(p) {
    const a = p.ask;
    const box = (title, body, foot) => html`<div class="att-dlg-ov att-neis-ask" onClick=${ev => { if (ev.target === ev.currentTarget && a !== 'busy') p.close(); }}>
      <div class="att-dlg att-dlg-sm" role="dialog" aria-modal="true" aria-labelledby="att-neis-ask-title"><h4 id="att-neis-ask-title">${title}</h4>${body}<${Foot}>${foot}</${Foot}></div></div>`;
    if (a === 'choose' || a === 'busy') {
      const busy = a === 'busy';
      return box('어떤 파일로 저장할까요?', busy ? html`<p class="att-muted">저장하는 중이에요.</p>` : null, html`
        <button type="button" class="att-btn-quiet" disabled=${busy} onClick=${() => p.run('xlsx')}>엑셀(.xlsx)</button>
        <button type="button" class="att-btn-quiet" disabled=${busy} onClick=${() => p.run('pdf')}>PDF</button>
        <button type="button" class="att-btn-quiet" disabled=${busy} onClick=${p.close}>취소</button>`);
    }
    if (a && a.error) return box('저장하지 못했어요', html`<p>${a.error}</p>`, html`<button type="button" class="att-btn" onClick=${p.close}>닫기</button>`);
    return box('저장했어요', html`<p class="att-neis-file">${a.name}</p>`, html`
      <button type="button" class="att-btn-quiet" onClick=${p.openFolder}>폴더 열기</button>
      <button type="button" class="att-btn" onClick=${p.close}>닫기</button>`);
  }
  function NeisDialog(p) {
    const ctx = p.ctx, D = ctx.D, ym = p.d.ym, [mode, setMode] = useState('day'), [ask, setAsk] = useState(null);
    const m = neisMonth(D, ym);
    const save = ctx.opts.neisSave;
    const fileName = m.title + ' (나이스 모양 ' + (mode === 'box' ? '입력 상자' : '표') + ')';
    const run = async kind => {
      setAsk('busy');
      try {
        const out = kind === 'pdf' ? await neisPdf(m, mode, save, fileName) : await save('xlsx', fileName, neisSaveDoc(m, mode, ym));
        setAsk(out && out.saved ? { name: out.name || '' } : null);
      } catch (e) { setAsk({ error: (e && e.message) || '파일을 저장하지 못했어요. 다른 곳을 골라 주세요.' }); }
    };
    const openFolder = async () => {
      try { await ctx.opts.neisOpenFolder(); } catch (e) { setAsk({ error: (e && e.message) || '폴더를 열지 못했어요.' }); }
    };
    const seg = (k, label) => html`<button type="button" class=${mode === k ? 'att-on' : ''} aria-pressed=${mode === k ? 'true' : 'false'} onClick=${() => setMode(k)}>${label}</button>`;
    const opts = (list, on) => html`<span class="att-neis-opts">${list.map(x => html`<span class=${x === on ? 'att-neis-on' : ''}>${(x === on ? '● ' : '○ ') + x}</span>`)}</span>`;
    const days = m.days.map(d => html`<section class="att-neis-day" key=${d.date}><h5>${m.dayLabel(d.date)} <span class="att-faint">${new Set(d.lines.map(x => x.r.studentId || x.r.label)).size + '명'}</span></h5>
      <table class="att-neis att-neis-days"><thead><tr><th>번호</th><th>성명</th><th>마감</th>${m.cols.map(c => html`<th class="att-neis-c">${c}</th>`)}<th>사유</th></tr></thead>
      <tbody>${d.lines.map(x => html`<tr key=${x.r.id}><td class="att-neis-c">${x.n}</td><td>${x.name}</td><td>${x.close}</td>${m.cols.map(c => html`<td class="att-neis-c">${x.marks.includes(c) ? 'ø' : ''}</td>`)}<td>${x.r.reason}</td></tr>`)}</tbody></table></section>`);
    // 2026-11-13 (owner): one fixed box per record, like NEIS's 출결마감구분 window, so each choice sits in the same place.
    const cells = (list, on) => list.map(x => html`<span class=${'att-neis-o' + (x === on ? ' att-neis-on' : '')}>${(x === on ? '● ' : '○ ') + x}</span>`);
    const boxes = m.days.map(d => html`<section class="att-neis-day" key=${d.date}><h5>${m.dayLabel(d.date)} <span class="att-faint">${d.lines.length + '건'}</span></h5>
      ${d.lines.map(x => html`<div class="att-neis-box" key=${x.r.id}><div class="att-neis-who">${x.n + '번 ' + x.name}</div>
        <span class="att-neis-l">종류</span>${cells(NEIS_KINDS, x.kind)}
        <span class="att-neis-l">구분</span>${cells(NEIS_CATS, x.r.cat)}
        <span class="att-neis-l">사유</span><span class="att-neis-r">${neisReason(x)}</span></div>`)}</section>`);
    const body = html`<div class="att-neis-body">${!m.rows.length ? html`<p class="att-muted">이 달에는 출결 기록이 없어요.</p>` : mode === 'day' ? days : boxes}</div>
      ${ask ? html`<${NeisSaveAsk} ask=${ask} run=${run} close=${() => setAsk(null)} openFolder=${openFolder} />` : null}`;
    // LEFT-MENU-02 (owner 2026-12-09): the same view as the 월별 출결 나이스 자동 입력 screen. The month is the sheet's month
    // (its strip at the top); [저장]·[인쇄] sit on the bar; the 「곧 서비스」 notice stands above it, no button.
    if (p.screen) return html`<div class="att-neis-soon" role="note"><b>나이스 자동 입력은 곧 서비스됩니다.</b><span>지금은 나이스 모양으로 보고, 저장하고, 인쇄할 수 있어요.</span></div>
      <div class="att-card att-neis-screen"><div class="att-recbar"><${MonthStrip} ctx=${ctx} /></div>
      <div class="att-neis-bar"><span class="att-seg" role="group" aria-label="보기">${seg('day', '표')}${seg('box', '입력 상자')}</span><span class="att-faint">${m.rows.length + '건'}</span>
        <span class="att-neis-acts"><button type="button" class="att-btn-quiet" disabled=${!m.rows.length || !save} onClick=${() => setAsk('choose')}>저장</button><button type="button" class="att-btn" disabled=${!m.rows.length} onClick=${() => printNeis(m, mode)}>인쇄</button></span></div>
      ${body}</div>`;
    return html`<h4 id="att-dlg-title">${m.title}</h4>
      <div class="att-neis-bar"><span class="att-seg" role="group" aria-label="보기">${seg('day', '표')}${seg('box', '입력 상자')}</span><span class="att-faint">${m.rows.length + '건'}</span></div>
      <div class="att-neis-body">${!m.rows.length ? html`<p class="att-muted">이 달에는 출결 기록이 없어요.</p>` : mode === 'day' ? days : boxes}</div>
      <${Foot}><${CancelBtn} ctx=${ctx} label="닫기" /><button type="button" class="att-btn-quiet" disabled=${!m.rows.length || !save} onClick=${() => setAsk('choose')}>저장</button><button type="button" class="att-btn" disabled=${!m.rows.length} onClick=${() => printNeis(m, mode)}>인쇄</button></${Foot}>
      ${ask ? html`<${NeisSaveAsk} ask=${ask} run=${run} close=${() => setAsk(null)} openFolder=${openFolder} />` : null}`;
  }
  /* WHEEL-01 (owner 2026-12-12 「휠이라고 해야 되나? 오른쪽, 왼쪽으로 드르륵 드르륵 해가지고 넘기는 그 효과 … 조금 더 촘촘하게 좁히고,
     1월, 2월까지 보이고, 왼쪽에는 11월, 10월, 9월, 8월 정도까지 이런 식으로 쫙 그라데이션으로 … 전수조사해가지고」): a list of months
     (or years) is a row that scrolls sideways instead of a segmented bar. The chosen one sits in the middle with the light blue
     pill (CHIP-LIGHTBLUE-01); both ends fade out. A mouse wheel or touchpad moves one item a step; the item that stops in the
     middle is chosen (as on an iPhone date wheel); pressing an item chooses it. The phone has the same row (att-view.js). */
  function WheelRow(p) {
    const box = useRef(null), at = p.items.findIndex(x => x.on);
    useEffect(() => {
      const el = box.current, b = el && at >= 0 ? el.children[at] : null;
      if (!b) return;
      const first = !el.dataset.ready; el.dataset.ready = '1';
      el.scrollTo({ left: b.offsetLeft + b.offsetWidth / 2 - el.clientWidth / 2, behavior: first ? 'auto' : 'smooth' });
    }, [at, p.items.length]);
    useEffect(() => {
      const el = box.current; if (!el) return undefined;
      let wait = 0, last = 0;
      const middle = () => { const mid = el.scrollLeft + el.clientWidth / 2; let best = null, gap = Infinity;
        for (const b of el.children) { if (b.disabled) continue; const d = Math.abs(b.offsetLeft + b.offsetWidth / 2 - mid); if (d < gap) { gap = d; best = b; } } return best; };
      const onScroll = () => { clearTimeout(wait); wait = setTimeout(() => { const b = middle(); if (b && b.getAttribute('aria-pressed') !== 'true') b.click(); }, 180); };
      const onWheel = ev => { const d = Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY; if (!d) return; ev.preventDefault();
        const now = Date.now(); if (now - last < 90) return; last = now;
        const b = el.children[0]; el.scrollBy({ left: Math.sign(d) * (b ? b.offsetWidth + 2 : 54), behavior: 'smooth' }); };
      el.addEventListener('scroll', onScroll, { passive: true }); el.addEventListener('wheel', onWheel, { passive: false });
      return () => { clearTimeout(wait); el.removeEventListener('scroll', onScroll); el.removeEventListener('wheel', onWheel); };
    }, []);
    return html`<span class=${'att-wheel' + (p.cls ? ' ' + p.cls : '')} ref=${box} role="group" aria-label=${p.label}>${p.items.map(x => html`<button type="button" key=${x.key}
      class=${x.on ? 'att-on' : ''} aria-pressed=${x.on ? 'true' : 'false'} onClick=${x.pick}>${x.text}</button>`)}</span>`;
  }
  // The month strip of the sheet (3월 … 2월). The NEIS screen uses the same strip and so the same month.
  function MonthStrip(p) {
    const ctx = p.ctx, D = ctx.D, rec = ctx.S.rec;
    return html`<span class="att-bezel"><span class="att-bezel-track"><${WheelRow} label="달" items=${MONTHS.map(m => { const ym = D ? monthYm(D.cal, m) : '';
      return { key: m, text: m + '월', on: !!D && rec.ym === ym, pick: () => { if (D) ctx.chooseMonth(ym); } }; })} /></span></span>`;
  }
  /* LEFT-MENU-02 (owner 2026-12-09): 출결 신고서 만들기. Right: the month's rows a report is made from (결석·지각·조퇴·결과),
     grouped as the server groups them (one 결석 report per student and reason in the month; a row that has a report is
     grouped with the rows of the same document). Middle: before a report exists, what goes into it (미리보기, not the
     school form itself); once it exists, the Google Docs editor of that document, whole (the owner's 「구글 독스 화면 자체를
     그냥 가운데로」, measured 2026-12-09: the frame opens after one Google sign-in inside the window). [신고서 만들기] is
     the existing confirm dialog (ReportsDialog: same route, same C7 guards); [인쇄] puts the focus in the frame and the
     program sends Ctrl+P, so Google Docs prints itself. */
  const reportMaking = new Map();
  // A failed request changes row versions and report metadata, never the input below. A correction
  // or a replacement folder gets a fresh attempt. A simple reread waits for the teacher's retry.
  const reportSig = (g, folder) => JSON.stringify([folder || '', g.rows.map(r =>
    [r.id, r.studentId, r.label, r.date, r.kind, r.period, r.cat, r.reason])]);
  const reportFailure = code => code === 'REPORT_FOLDER_UNAVAILABLE' || code === 'REPORT_FILES_MISSING'
    ? '‘출결 증빙’ 폴더를 열 수 없어요. [더보기]의 「신고서 만들기 창 열기」에서 폴더를 다시 만들 수 있어요.'
    : code === 'REPORT_CREATE_REFUSED' ? 'Google Drive가 신고서 파일을 만들지 않았어요. 잠시 뒤 다시 눌러 주세요. 계속되면 contact@big-silver.xyz로 알려 주세요.'
      : code === 'GOOGLE_PERMISSION_REQUIRED' ? T.PERM : '';
  function reportState(g, D) {
    const cached = reportMaking.get(reportSig(g, D.doc.reportFolderId));
    if (cached) return cached;
    const refused = g.rows.find(r => r.report?.state === 'rejected'
      && r.report.version === r.version && r.report.folderId === D.doc.reportFolderId);
    return refused ? { state: 'failed', text: reportFailure(refused.report.code) || '신고서를 만들지 못했어요.' } : null;
  }
  async function makeReportNow(ctx, g, force, bump) {
    const sig = reportSig(g, ctx.D.doc.reportFolderId), was = reportState(g, ctx.D), generation = memo.gen;
    if (was && (was.state !== 'failed' || !force)) return;
    let folderSig = sig;
    const set = v => {
      if (generation !== memo.gen) return;
      reportMaking.set(sig, v);
      reportMaking.set(folderSig, v);
      bump();
    };
    set({ state: 'running', text: '' });
    const D = ctx.D;
    const failOf = out => out.unknown
      ? { state: 'unknown', text: '신고서를 만들었는지 확인하지 못했어요. 다시 만들지 말고 Google Drive의 ‘출결 증빙’ 폴더를 먼저 확인해 주세요.' }
      : { state: 'failed', text: (ctx.whyOf({ kind: out.status === 401 ? 'session' : 'refused', status: out.status, code: out.body && out.body.error, details: out.body && out.body.details }) || {}).text || '신고서를 만들지 못했어요.' };
    try {
      if (!D.doc.reportFolderId) {
        const made = await ctx.call('/v1/data/years/report-files', { requestId: 'rf-' + Date.now().toString(36), kinds: ['report-folder'] });
        const res = made.status === 200 && made.body && made.body.results;
        if (!res || !['created', 'already'].includes((res['report-folder'] || {}).status)) {
          const result = res && res['report-folder'];
          set(result && ['in-progress', 'needs-decision'].includes(result.status) ? failOf({ unknown: true })
            : made.status === 200 ? { state: 'failed', text: reportFailure(result && result.code) || '신고서를 만들 준비(‘출결 증빙’ 폴더)를 하지 못했어요.' } : failOf(made));
          return;
        }
        if (generation !== memo.gen) return;
        folderSig = reportSig(g, res['report-folder'].fileId);
        set({ state: 'running', text: '' });
      }
      const out = await ctx.call('/v1/data/reports', { rows: g.rows.map(r => ({ recordId: r.id, version: r.version })) });
      if (out.status === 200 && out.body && Array.isArray(out.body.results)) {
        const results = out.body.results;
        const bad = results.find(x => x.status === 'needs-decision' || x.status === 'in-progress')
          || results.find(x => !['made', 'already', 'same-span'].includes(x.status));
        const links = results.filter(x => x.docId && (x.status === 'already' || x.status === 'made'));
        // An older confirmed span may have the same key as newly entered rows. Offer the returned
        // document for inspection without silently linking it to a corrected or recreated row.
        if (!bad && links.length && results.length === g.rows.length) set({ state: 'done', links });
        else if (!bad) set(failOf({ unknown: true }));
        else if (bad.status === 'needs-decision' || bad.status === 'in-progress') set({ state: 'unknown', text: (REPORT_RESULT[bad.status] || bad.status) + ': Google Drive의 ‘출결 증빙’ 폴더를 먼저 확인해 주세요.' });
        else set({ state: 'failed', text: reportFailure(bad.code) || '신고서를 만들지 못했어요: ' + (REPORT_RESULT[bad.status] || bad.status),
          // REPORT-FIX-JUMP-01: a value the row lacks is fixed in the sheet, not by making again.
          fix: REPORT_FIX[bad.status] ? { id: bad.recordId || g.first.id, cell: REPORT_FIX[bad.status][0], label: REPORT_FIX[bad.status][1] } : null });
      } else if (out.body && out.body.error === 'REPORT_FILES_MISSING') set({ state: 'failed', text: reportFailure(out.body.error) });
      else set(failOf(out));
    } catch (e) { set({ state: 'unknown', text: '신고서를 만들었는지 확인하지 못했어요. 다시 만들지 말고 Google Drive의 ‘출결 증빙’ 폴더를 먼저 확인해 주세요.' }); }
    finally {
      // MENU-SCREEN-POPUP-01: once the sheet is read again the ending is marked, and MakeReportTab shows it in a popup
      // (or, when the 신고서 window opened, that window is the result).
      if (generation === memo.gen) Promise.resolve(ctx.read()).catch(() => {}).then(() => {
        const v = reportMaking.get(folderSig);
        if (v && v.state !== 'running' && !v.ended) set(Object.assign({}, v, { ended: true }));
      });
    }
  }
  // The endings already shown (a popup, or the 신고서 window that opened): each is shown once.
  const reportShown = new WeakSet();
  // REPORT-DOC-WINDOW-01 (owner 2026-12-09 「응 그렇게 해줘」): the 신고서 opens in its own window, not a frame here
  // (a frame made Google ask a cookie question in a box WebView2 draws). The page opens the shown 신고서 once;
  // the teacher closing that window is kept until another 신고서 is chosen.
  let reportDocShown = '', reportDocOpen = false, reportDocRedraw = null;
  const DOC_TAB = '새 탭에서 신고서 열기';
  window.TMReportDocClosed = () => { reportDocOpen = false; if (reportDocRedraw) reportDocRedraw(); };
  async function showReportDoc(ctx, url) {
    reportDocShown = url;
    try { await ctx.opts.reportDoc(url); reportDocOpen = true; }
    catch (e) { ctx.toast((e && e.message) || '신고서 창을 열지 못했어요.'); }
    if (reportDocRedraw) reportDocRedraw();
  }
  // TABLE-SORT-01: the columns of the 신고서 board. 신고서 runs from what needs the teacher to what is done.
  const MK_STATES = ['만들지 못함', '확인 필요', '만드는 중', '아직 없음', '이미 있음', '만듦'];
  const mkState = (x, D) => { if (x.docId) return '만듦'; const st = reportState(x, D); return st?.state === 'done' ? '이미 있음' : st?.state === 'failed' ? '만들지 못함' : st?.state === 'unknown' ? '확인 필요' : st?.state === 'running' ? '만드는 중' : '아직 없음'; };
  const MK_COLS = D => ({
    date: { type: 'date', get: x => x.first.date }, name: { type: 'num', first: 1, get: x => (x.first.n < 9999 ? x.first.n : null) },
    kind: { type: 'order', order: KINDS, get: x => x.first.kind }, reason: { type: 'text', get: x => x.first.reason },
    state: { type: 'order', order: MK_STATES, get: x => mkState(x, D) } });
  function MakeReportTab(p) {
    const ctx = p.ctx, S = ctx.S, D = ctx.D;
    const [pick, setPick] = useState('');
    // REPORT-DOC-TOOLS-01 (owner 「네, 도구 보이게」): the 신고서 window opens Google's full editor (menus, Bold…);
    // [더보기] 「문서만 보기」 switches to the document alone (REPORT-DOCS-FIT-01) and back.
    const [tools, setTools] = useState(true);
    const [, setTick] = useState(0);
    // The board's page follows the chosen 신고서; a page the teacher turned to stays until another is chosen.
    const [turned, setTurned] = useState(null);
    const bump = () => setTick(t => t + 1);
    // TABLE-SORT-01: the board's order. null is the list's own order (reportGroups).
    const [order, setOrder] = useState(null);
    const ym = D ? S.rec.ym : '', groups = D ? TSort.rows(reportGroups(D, ym), MK_COLS(D), order) : [];
    const g = groups.find(x => x.rows.some(r => r.id === pick)) || groups[0] || null;
    const ro = D ? ctx.roWhy() : null;
    const making = g && !g.docId ? reportState(g, D) : null;
    useEffect(() => { if (D && g && !g.docId && !ro && !making) makeReportNow(ctx, g, false, bump); });
    // MENU-SCREEN-POPUP-01 (owner 2026-12-18 「그 메인 창에서 무언가를 눌렀을 때 결과는 무조건 팝업인 거야」): how the chosen line's
    // making ended is a popup (MakeResultDialog), once, after the sheet is read again. When the 신고서 window opened
    // (REPORT-DOC-WINDOW-01), that window is the result and no popup comes. A press on a line whose 신고서 could not be
    // made, or whose result is not known, shows that result again (press below).
    const ran = D && g ? reportState(g, D) : null;
    const showResult = (x, st) => { reportShown.add(st); ctx.openDialog({ kind: 'mkresult', gid: x.first.id, ym, st, bump }); };
    useEffect(() => {
      if (!ran || !ran.ended || reportShown.has(ran) || S.dialog) return;
      if (g.docId && !WEB) { reportShown.add(ran); return; }
      showResult(g, ran);
    }, [ran, !!S.dialog]);
    if (!D) return null;
    const docUrl = g && g.docId ? 'https://docs.google.com/document/d/' + encodeURIComponent(g.docId) + '/edit' + (tools ? '' : '?rm=minimal') : '';
    reportDocRedraw = bump;
    // TABLET-PC-PAGES-01: a browser opens a new tab only from a press, so on a tablet nothing opens by itself here.
    useEffect(() => { if (!WEB && docUrl && docUrl !== reportDocShown) showReportDoc(ctx, docUrl); }, [docUrl]);
    // REPORT-NO-PRINT-01 (owner 2026-12-09 「인쇄버튼 없애도 될듯. 구글 독스로 바로 연결되는데 거기서 인쇄하면 되지」):
    // no [인쇄] here; the 신고서 window is Google Docs, which prints from its own menu.
    const items = [
      { label: tools ? '문서만 보기' : '편집 도구 보기', why: docUrl ? null : { text: '아직 만든 신고서가 없어요.', tone: 'muted' }, run: () => setTools(!tools) },
      { label: 'Google 문서로 열기', why: docUrl ? null : { text: '아직 만든 신고서가 없어요.', tone: 'muted' }, run: () => ctx.link({ kind: 'external', url: docUrl.split('?')[0] }) },
      { label: '신고서 만들기 창 열기', why: g && !g.docId && !(making && (making.state === 'running' || making.state === 'unknown')) ? null : { text: g && g.docId ? '이미 만든 신고서예요.' : '신고서를 만드는 중이거나 결과를 확인해야 해요.', tone: 'muted' },
        run: () => ctx.openDialog({ kind: 'reports', ids: g.rows.map(r => r.id) }) },
      { label: '출결 증빙 폴더 열기', why: D.doc.reportFolderId ? null : { text: '아직 ‘출결 증빙’ 폴더가 없어요. 신고서를 처음 만들 때 만들어져요.', tone: 'muted' },
        run: () => ctx.link({ kind: 'external', url: 'https://drive.google.com/drive/folders/' + encodeURIComponent(D.doc.reportFolderId) }) }];
    /* MKREP-BOARD-01 (owner 2026-12-15 「저 목록이 한가운데에 와야하고, 굳이 2줄 이상으로 자리차지할 필요 없어. 이것도
       게시판처럼 … 클릭하면 신고서 창이 팝업으로 뜨게. 그리고 신고서를 못만든건, 지금처럼 출결현황으로 넘어가서 고칠 수
       잇게」): the 신고서 is in its own window (REPORT-DOC-WINDOW-01), so the month's list is the screen: one board in
       the middle, a 신고서 a line. Pressing a line chooses it as before (made at once when missing, shown in the window)
       and brings the window up when its 신고서 is already the shown one. The chosen line's state, its reason and its
       one button (the sheet cell to fix, 다시 만들기, 신고서 창 열기) are the strip over the board. Nothing else changed. */
    const stateOf = x => (x.docId ? ['ok', '만듦'] : (st => st?.state === 'done' ? ['muted', REPORT_RESULT.already] : st?.state === 'failed' ? ['warn', '만들지 못함']
      : st?.state === 'unknown' ? ['muted', '확인 필요'] : st?.state === 'running' ? ['muted', '만드는 중'] : ['muted', '아직 없음'])(reportState(x, D)));
    const press = x => {
      setPick(x.first.id);
      // On a tablet the pressed line's 신고서 opens in a new tab at once (the press is what lets the browser open it).
      if (x.docId) { if (WEB) showReportDoc(ctx, 'https://docs.google.com/document/d/' + encodeURIComponent(x.docId) + '/edit' + (tools ? '' : '?rm=minimal')); else if (g && x.key === g.key && docUrl) showReportDoc(ctx, docUrl); return; }
      const st = reportState(x, D);
      if (st && st.state !== 'running') showResult(x, st);
    };
    const at = g ? groups.indexOf(g) : 0, pages = Math.ceil(groups.length / PAGE_ROWS);
    const page = Math.min(Math.max(0, turned && turned.key === ym + '|' + (g ? g.key : '') ? turned.page : Math.floor(at / PAGE_ROWS)), Math.max(0, pages - 1));
    const act = g && !g.docId && making && making.state === 'failed' && making.fix ? html`<${Btn} ctx=${ctx} cls="att-btn" why=${ro}
        onClick=${() => ctx.goCell(making.fix.id, making.fix.cell)}>${making.fix.label}</${Btn}>`
      : g && !g.docId && making?.state !== 'done' ? html`<${Btn} ctx=${ctx} cls="att-btn" why=${ro || (making && making.state === 'failed' ? null : { text: making && making.state === 'unknown' ? '결과를 먼저 확인해 주세요.' : '만드는 중이에요.', tone: 'muted' })} onClick=${() => makeReportNow(ctx, g, true, bump)}>다시 만들기</${Btn}>`
      : docUrl ? html`<button type="button" class="att-btn-tonal" onClick=${() => showReportDoc(ctx, docUrl)}>${WEB ? DOC_TAB : reportDocOpen ? '신고서 창 앞으로' : '신고서 창 열기'}</button>` : null;
    const say = !g ? null : docUrl && WEB ? html`<p class="att-mk-dhead">신고서는 새 탭에 Google 문서로 열려요.</p>
        <p class="att-faint">목록에서 신고서를 누르면 새 탭에 열려요. 인쇄는 Google 문서 메뉴에서 해요.</p>`
      : docUrl ? html`<p class="att-mk-dhead">${reportDocOpen ? '「출결 신고서 - Google 문서」 창에 열려 있어요.' : '신고서 창이 닫혀 있어요.'}</p>
        <p class="att-faint">목록에서 다른 신고서를 누르면 같은 창에 바뀌어 보여요. 인쇄는 그 창의 Google 문서 메뉴에서 해요.</p>`
      : ro ? html`<p class="att-muted">${ro.text}</p>`
      : !making || making.state === 'running' ? html`<p class="att-muted">Google 문서로 신고서를 만드는 중…</p>`
      // MENU-SCREEN-POPUP-01: the strip keeps the line's state (the word of its 신고서 column); the outcome itself, with
      // the links or the reason, is the popup. A press on the line shows it again.
      : html`<p class=${making.state === 'failed' ? 'att-mk-warn' : 'att-muted'}>${stateOf(g)[1]}</p>`;
    return html`<div class="att-mk">
      <div class="att-recbar att-mk-months"><${MonthStrip} ctx=${ctx} /></div>
      <section class="att-card att-mk-board" data-ctx-more="report" aria-label=${monOf(ym + '-01') + '월 신고서 목록'}>
        <div class="att-mk-lhead"><h3>${monOf(ym + '-01') + '월'}</h3><span class="att-faint">${'신고서 ' + groups.length + '건'}</span><span class="att-spacer"></span>
          <${MoreMenu} ctx=${ctx} label="신고서 더보기" items=${items} at="report"
            onAt=${t => { const b = t.closest('[data-gid]'); if (b) setPick(b.getAttribute('data-gid')); return true; }} /></div>
        ${g ? html`<div class="att-mk-now" role="status"><div class="att-mk-dtext">${say}</div>${act}</div>` : null}
        ${groups.length ? html`<div class="att-mk-rows" role="list">
          <div class="att-mk-row att-mk-th">${[['date', '날짜', 'att-mk-d'], ['name', '학생', 'att-mk-nm'], ['kind', '종류', 'att-mk-k'], ['reason', '사유', 'att-mk-y'], ['state', '신고서', 'att-mk-s']].map(c =>
            html`<${TSort.Head} key=${c[0]} as="span" cls=${c[2]} sort=${order} k=${c[0]} label=${c[1]} cols=${MK_COLS(D)} set=${next => { setOrder(next); setTurned({ key: ym + '|' + (g ? g.key : ''), page: 0 }); }} />`)}</div>
          ${groups.slice(page * PAGE_ROWS, (page + 1) * PAGE_ROWS).map(x => { const on = g && x.key === g.key, st = stateOf(x), why = String(x.first.reason || '').trim();
            return html`<button type="button" role="listitem" key=${x.key} data-gid=${x.first.id} class=${'att-mk-row' + (on ? ' att-on' : '')} aria-current=${on ? 'true' : null} onClick=${() => press(x)}>
              <span class="att-mk-d">${x.when}</span><b class="att-mk-nm">${x.first.label}</b><span class="att-mk-k">${x.what}</span><span class="att-mk-y" title=${why || null}>${why}</span>
              <span class="att-mk-s"><${Chip} tone=${st[0]}>${st[1]}</${Chip}></span></button>`; })}</div>
          <${Pager} label="신고서 목록 쪽" page=${page} pages=${pages} set=${n => setTurned({ key: ym + '|' + (g ? g.key : ''), page: n })} />`
          : html`<p class="att-muted att-mk-empty">이 달에는 신고서를 만들 결석·지각·조퇴·결과 기록이 없어요.</p>`}
        <p class="att-faint att-mk-foot">월별 출결 현황 기록 시트의 결석·지각·조퇴·결과 줄이에요. 같은 학생·같은 사유의 결석은 신고서 하나로 묶여요.</p>
      </section>
    </div>`;
  }
  function NeisTab(p) {
    const ctx = p.ctx;
    if (!ctx.D) return null;
    const D = ctx.D, ym = ctx.S.rec.ym, off = new Set(D.holidays.map(x => x.d));
    if (neisOn) {
      // NEIS-AUTO-01 (owner 2026-12-16): the settings screen picks its own span, so it gets the year's live rows up to today,
      // the roster, and what a school day is. The month wheel is the sheet's own WheelRow. A row without a 종류 goes too:
      // the comparison lists its day (NO_KIND), so such a day is never taken for a day without a record and closed.
      const rows = D.rows.filter(r => !r.deletedAt && dateInYear(r.date, D) && r.date <= D.today).map(neisRow);
      // ROSTER-LEFT-DATE-01: roster is every student with 학적 and 변동일, so a student who left on a day still counts before it.
      return html`<${window.TMNeisAuto} call=${ctx.opts.neisAuto} rows=${rows} students=${D.students.filter(s => s.status === '재적').map(s => ({ n: String(s.n), name: s.name }))}
        roster=${D.students.map(s => ({ n: String(s.n), name: s.name, status: s.status, statusDate: s.statusDate || '' }))}
        today=${D.today} start=${D.cal.start} months=${MONTHS.map(m => ({ ym: monthYm(D.cal, m), m })).filter(x => x.ym <= D.today.slice(0, 7))} school=${d => isSchoolDay(d, off)}
        grade=${String(D.doc.grade || '')} cls=${String(D.doc.classNumber || '')} label=${d => md(d) + '(' + WD[dow(d)] + ')'} Wheel=${WheelRow} />`;
    }
    return html`<${NeisDialog} ctx=${ctx} d=${{ ym }} screen=${true} />`;
  }
  const PlusIcon = () => html`<svg class="att-plus-ic" viewBox="0 0 24 24" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
  // A [+] write whose result is unknown keeps the button closed until ↻ replays it (C7).
  const plusLocked = S => Object.keys(S.locks).some(k => k.indexOf('plus:') === 0);
  function plusWhy(ctx) {
    const ro = ctx.roWhy();
    if (ro) return ro;
    if (plusLocked(ctx.S)) return { text: T.LOST_WRITE };
    if (!ctx.D.students.some(s => s.status === '재적')) return { text: T.ROSTER_EMPTY, tone: 'muted' };
    return null;
  }
  function SheetBar(p) {
    const ctx = p.ctx, S = ctx.S, D = ctx.D, rec = S.rec;
    const strip = html`<${MonthStrip} ctx=${ctx} />`;
    if (!D) return html`<div class="att-sheetbar att-recbar"><div class="att-recrow">${strip}</div>${p.entry || null}</div>`;
    const rows = Array.from(S.sel).map(id => D.rowById.get(id)).filter(Boolean), n = S.sel.size;
    const count = D.rows.filter(r => r.date && r.date.slice(0, 7) === rec.ym).length + sheetUndated(D).length;
    // MORE-MENU-01 (owner 2026-12-08): the action row has the count and the selection at the left.
    // SHEET-PLUS-01 (owner 2026-12-11): no [더보기] button on this row; its items open on a right-click on the rows, and
    // act on every chosen row. 「날짜 바꾸기…」 comes first. One [+] at the right end opens 「출결 입력」; it is grey
    // because [AI로 입력] is this screen's one dark-blue button (BTN-SURFACE-01).
    const left = html`<span class="att-tl"><span class="att-tbar-cnt">${count + '건'}</span>${n ? html`<b class="att-selcnt">${n + '줄 선택'}</b>` : null}</span>`;
    const ids = () => rows.map(r => r.id);
    const items = [
      { label: '날짜 바꾸기…', why: barCheck(ctx, 'move', rows), run: () => ctx.openDialog({ kind: 'move', ids: rows.filter(r => !r.deletedAt && r.date).map(r => r.id) }) },
      { label: '신고서 및 첨부서류 제출상태 한 번에 변경', why: barCheck(ctx, 'docs', rows), run: () => ctx.openDialog({ kind: 'docs', ids: ids() }) },
      { label: 'Tasks에 추가', why: pcWhy() || barCheck(ctx, 'tasks', rows), run: () => ctx.openDialog({ kind: 'tasks', ids: ids() }) },
      { label: '삭제', danger: true, line: true, why: barCheck(ctx, 'del', rows), run: () => ctx.openDialog({ kind: 'del', ids: ids() }) }];
    return html`<div class="att-sheetbar att-recbar"><div class="att-recrow">${strip}</div>${p.entry || null}
      <div class="att-recrow">${left}<span class="att-ta"><${MoreMenu} ctx=${ctx} items=${items} at="sheet" bare=${true}
        onAt=${t => pickOnRight(ctx, t, id => { const r = ctx.D.rowById.get(id); return !!(r && r.date); })} />
        <${Btn} ctx=${ctx} cls="att-btn-quiet att-plus" title="출결 입력" label="출결 입력" why=${plusWhy(ctx)} onClick=${() => ctx.openDialog({ kind: 'plus' })}><${PlusIcon} /></${Btn}></span></div></div>`;
  }

  // TABLE-SORT-01: what the sheet's order needs beyond a row: whether the 나이스 cell shows 입력.
  const sheetExtra = (D, S) => ({ neis: r => !!neisMark(r, D, S.neisIn) });
  function SortHead(p) {
    const ctx = p.ctx, sort = ctx.S.rec.sort, on = sort.key === p.k;
    return html`<button type="button" class="att-thb" onClick=${() => ctx.setRecSort(p.k)}>${p.label}<span class=${'att-ar' + (on ? ' att-on' : '')} aria-hidden="true">${on ? (sort.dir < 0 ? '▼' : '▲') : '⇅'}</span></button>`;
  }

  /* SHEET-PLUS-01 (owner 2026-12-11 「셀별로 반짝이는게 아니고, 행 전체를 싹 훑는」): a row just saved (S.flash) gets one
     light green band that sweeps once across the whole row, left to right, and leaves nothing behind. The band lies in a
     layer of the table's scroller (.att-sweeps), over the full row, not in the cells; rows saved together sweep together.
     Drawn outside Preact (the layer has no children of its own); a row not on screen is swept when it is painted. */
  function useSweep(flash, boxRef) {
    const done = useRef(new Set());
    useLayoutEffect(() => {
      done.current.forEach(id => { if (!flash[id]) done.current.delete(id); });
      const box = boxRef.current, layer = box && box.querySelector(':scope > .att-sweeps');
      if (!layer) return;
      const fresh = Object.keys(flash).filter(id => !done.current.has(id));
      if (!fresh.length) return;
      const b = box.getBoundingClientRect();
      fresh.forEach(id => {
        const tr = box.querySelector('tr[data-rid="' + CSS.escape(id) + '"]');
        if (!tr) return;
        done.current.add(id);
        const r = tr.getBoundingClientRect(), band = document.createElement('div');
        band.className = 'att-sweep';
        band.style.top = (r.top - b.top - box.clientTop + box.scrollTop) + 'px';
        band.style.left = (r.left - b.left - box.clientLeft + box.scrollLeft) + 'px';
        band.style.width = r.width + 'px';
        band.style.height = r.height + 'px';
        layer.appendChild(band);
        const drop = () => { if (band.parentNode) band.parentNode.removeChild(band); };
        band.addEventListener('animationend', drop);
        setTimeout(drop, 2000);
      });
    });
  }
  const dayNo = s => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))) / 864e5;
  /* SHEET-PLUS-01 (owner 2026-12-11): the date a dragged row gets where it is dropped. On a row (its middle half): that
     row's date. Between two rows with dates d1 above and d2 below: the school day nearest the middle strictly between
     them (10 and 12 → 11; 10 and 15 → 12.5 → 12, the earlier on a tie); with no school day between (10 and 11, or 10 and
     10), d1. Above the first row: the first row's date; below the last: the last row's date. */
  function dropDate(L, mode, idx, D) {
    if (!L.length) return '';
    if (mode === 'on') return L[idx].date;
    if (idx <= 0) return L[0].date;
    if (idx >= L.length) return L[L.length - 1].date;
    const d1 = L[idx - 1].date, d2 = L[idx].date, lo = d1 < d2 ? d1 : d2, hi = d1 < d2 ? d2 : d1;
    const off = new Set(D.holidays.map(x => x.d)), mid = (dayNo(lo) + dayNo(hi)) / 2;
    let best = '', gap = Infinity;
    for (let d = addDays(lo, 1); d < hi; d = addDays(d, 1)) {
      if (!isSchoolDay(d, off)) continue;
      const g = Math.abs(dayNo(d) - mid);
      if (g < gap) { gap = g; best = d; }
    }
    return best || d1;
  }
  const CONTROLS = 'input,select,textarea,button,a,label,[contenteditable="true"]';

  function SheetBlock(p) {
    const ctx = p.ctx, S = ctx.S, D = ctx.D, rec = S.rec;
    const done = useRef(0), live = useRef(ctx), drag = useRef(null), dragged = useRef(false);
    live.current = ctx;
    useSweep(S.flash, ctx.sheetRef);
    // The opening position: the last rows near the middle of the table area, or the row a link names.
    useLayoutEffect(() => {
      const box = ctx.sheetRef.current, go = S.sheetGo;
      if (!box || !D || !go || go.seq === done.current || !rec.ym) return;
      done.current = go.seq;
      if (go.top !== undefined) { box.scrollTop = go.top; return; }
      const entered = box.querySelectorAll('tbody tr[data-key]');
      const target = go.key ? box.querySelector('tr[data-key="' + CSS.escape(go.key) + '"]') : null;
      const row = target || entered[entered.length - 1] || null;
      if (go.center || target) {
        if (row) {
          const head = box.querySelector('thead'), headH = head ? head.offsetHeight : 0;
          const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
          box.scrollTop = Math.max(0, top - headH - (box.clientHeight - headH - row.offsetHeight) / 2);
        } else box.scrollTop = 0;
      }
      if (target && go.cell) {
        const el = target.querySelector('[data-cell="' + go.cell + '"]'), r = D.rows.find(x => x.id === go.key);
        if (el) el.focus({ preventScroll: true });
        // REPORT-FIX-JUMP-01: a choice cell (교시·종류) opens its list, so the teacher only picks.
        if (el && r && (go.cell === 'period' || go.cell === 'kind')) setTimeout(() => { if (document.contains(el)) ctx.openCellList(el, go.key, go.cell, r[go.cell] || ''); }, 0);
      }
    });

    /* SHEET-PLUS-01 (owner 2026-12-11): drag a saved row to another day. Pressed on the row (not on a cell's box or list)
       and moved more than 6px, the row lifts: a card follows the pointer, the row stays faint in its place, the rows
       below the drop place slide down to open a gap marked by a blue line, and a tag shows the date the row will get.
       Only while the sheet is sorted by 날짜. Esc cancels; the same place changes nothing. The drop saves the date with
       the row's versioned edit (moveRowDate, C7). Plain DOM work while the pointer moves, so nothing repaints. */
    function endDrag(cancel) {
      const g = drag.current;
      drag.current = null;
      if (!g) return;
      window.removeEventListener('mousemove', g.move, true);
      window.removeEventListener('mouseup', g.up, true);
      if (g.tmove) { window.removeEventListener('touchmove', g.tmove, true); window.removeEventListener('touchend', g.tend, true); window.removeEventListener('touchcancel', g.tcancel, true); }
      window.removeEventListener('keydown', g.key, true);
      window.removeEventListener('blur', g.blur);
      if (g.box) g.box.removeEventListener('scroll', g.scroll);
      if (!g.on) return;
      dragged.current = true;
      setTimeout(() => { dragged.current = false; }, 0);
      g.list.forEach(x => { x.el.style.transform = ''; x.el.classList.remove('att-drop-on'); });
      g.tr.style.transform = '';
      g.tr.classList.remove('att-drag-ghost');
      if (g.root) g.root.classList.remove('att-dragging');
      [g.card, g.line].forEach(el => { if (el && el.parentNode) el.parentNode.removeChild(el); });
      if (!cancel && g.date && g.date !== g.from) live.current.moveRowDate(g.id, g.date);
    }
    useEffect(() => () => endDrag(true), []);
    function startDrag(g) {
      const c = live.current, box = c.sheetRef.current;
      if (!box) return false;
      if (c.S.rec.sort.key !== 'date') { c.toast('날짜 순으로 정렬했을 때 끌어서 옮길 수 있어요.'); return false; }
      const r = c.D.rowById.get(g.id), why = r ? c.rowWhy(r) : null;
      if (!r) return false;
      if (why) { c.explain(why); return false; }
      if (c.S.drafts[g.id] || c.S.busy[g.id]) { c.explain(hint('고치던 줄을 먼저 저장하거나 Esc로 취소해 주세요.')); return false; }
      const all =Array.from(box.querySelectorAll('tbody tr.att-r[data-date]'));
      const wrap = box.getBoundingClientRect();
      g.tr = all.find(el => el.getAttribute('data-rid') === g.id);
      if (!g.tr) return false;
      g.list = [];
      g.orig = 0;
      all.forEach(el => {
        if (el === g.tr) { g.orig = g.list.length; return; }
        const rr = el.getBoundingClientRect();
        g.list.push({ el, date: el.getAttribute('data-date'), top: rr.top - wrap.top + box.scrollTop, bottom: rr.bottom - wrap.top + box.scrollTop });
      });
      if (!g.list.length) return false;
      const tr = g.tr.getBoundingClientRect();
      g.from = r.date;
      g.offY = g.y - tr.top;
      g.gapH = Math.max(24, Math.round(tr.height));
      g.root = box.closest('.att');
      if (g.root) g.root.classList.add('att-dragging');
      g.tr.classList.add('att-drag-ghost');
      const card = document.createElement('div');
      card.className = 'att-drag-card';
      [mdw(r.date), r.label, r.cat, r.kind, r.reason, r.period].filter(Boolean).forEach(t => { const sp = document.createElement('span'); sp.textContent = t; card.appendChild(sp); });
      g.cardDate = card.firstChild;
      g.cardDate.className = 'att-drag-date';
      g.shown = r.date;
      card.style.left = (wrap.left + 28) + 'px';
      card.style.width = Math.max(200, Math.min(wrap.width - 40, tr.width - 28)) + 'px';
      card.style.height = tr.height + 'px';
      const line = document.createElement('div');
      line.className = 'att-drop-line';
      line.style.left = (wrap.left + 4) + 'px';
      line.style.width = Math.max(40, wrap.width - 8 - (box.offsetWidth - box.clientWidth)) + 'px';
      (g.root || document.body).appendChild(card);
      (g.root || document.body).appendChild(line);
      Object.assign(g, { card, line, on: true });
      return true;
    }
    function moveDrag(g, y, still) {
      const c = live.current, box = c.sheetRef.current;
      if (!box) { endDrag(true); return; }
      let wrap = box.getBoundingClientRect();
      // Near the top or bottom edge the table scrolls a little with each move of the pointer (not on a scroll or a release).
      if (!still) { if (y < wrap.top + 40) box.scrollTop -= 14; else if (y > wrap.bottom - 24) box.scrollTop += 14; }
      wrap = box.getBoundingClientRect();
      g.card.style.top = (y - g.offY) + 'px';
      const L = g.list, p = y - wrap.top + box.scrollTop;
      let mode = 'gap', idx = L.length;
      for (let i = 0; i < L.length; i++) {
        if (p < L[i].top) { idx = i; break; }
        if (p <= L[i].bottom) {
          const q = (p - L[i].top) / Math.max(1, L[i].bottom - L[i].top);
          if (q < 0.25) idx = i; else if (q > 0.75) idx = i + 1; else { mode = 'on'; idx = i; }
          break;
        }
      }
      const home = mode === 'gap' && idx === g.orig;
      g.date = home ? g.from : dropDate(L, mode, idx, c.D);
      /* DRAG-GAP-01 (owner 2026-12-12): between two rows, the rows above the place move up and the rows below move down
         (one row's height in all, with a small overshoot) so the dragged card fits in the space, and the blue line sits in
         the middle of it. On a row, that row is outlined. The faint row being dragged moves with its side. */
      const G = g.gapH, gap = mode === 'gap' && !home, half = G / 2;
      const up = idx === L.length ? G : half, down = idx === 0 ? G : half;
      L.forEach((x, i) => {
        x.el.style.transform = !gap ? '' : i < idx ? (idx === 0 ? '' : 'translateY(-' + up + 'px)') : (idx === L.length ? '' : 'translateY(' + down + 'px)');
        x.el.classList.toggle('att-drop-on', mode === 'on' && i === idx);
      });
      g.tr.style.transform = !gap ? '' : g.orig < idx ? (idx === 0 ? '' : 'translateY(-' + up + 'px)') : (idx === L.length ? '' : 'translateY(' + down + 'px)');
      g.line.style.display = gap ? '' : 'none';
      if (gap) {
        const mid = idx === 0 ? L[0].top + G / 2 : idx === L.length ? L[L.length - 1].bottom - G / 2 : (L[idx - 1].bottom + L[idx].top) / 2;
        g.line.style.top = (mid - 1.5 - box.scrollTop + wrap.top) + 'px';
      }
      // The card's date shows the date the row will get, and flips softly each time it changes.
      const shown = g.date || g.from;
      if (shown !== g.shown) {
        g.shown = shown;
        g.cardDate.textContent = mdw(shown);
        g.cardDate.classList.toggle('att-drag-new', shown !== g.from);
        g.cardDate.classList.remove('att-flip');
        void g.cardDate.offsetWidth;
        g.cardDate.classList.add('att-flip');
      }
    }
    // No browser text drag-and-drop in the sheet: a dragged cell text would land in another row's cell and could be saved there.
    const noTextDrop = ev => { ev.preventDefault(); if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'none'; };
    const onDown = ev => {
      if (ev.button !== 0 || !D || D.readOnly) return;
      const t = ev.target, tr = t.closest && t.closest('tr[data-rid]');
      if (!tr) return;
      const r = D.rowById.get(tr.getAttribute('data-rid'));
      if (!r || !r.date) return;
      // Ctrl or Shift with a press on a cell picks rows (onPick), so the cell takes no caret and selects no text.
      if (ev.ctrlKey || ev.metaKey || ev.shiftKey) { if (!t.closest('.att-ckl')) ev.preventDefault(); return; }
      if (t.closest(CONTROLS)) return;
      ev.preventDefault();
      // The press takes no focus, so the cell being typed in is left here, as a press anywhere else leaves it.
      const active = document.activeElement, box = ctx.sheetRef.current;
      // A row with an open draft keeps its cell focused: the drag then refuses with 「… Esc로 취소해 주세요」, and Esc
      // in that cell still cancels the draft.
      const ownDraft = (ctx.S.drafts[r.id] || ctx.S.busy[r.id]) && active && tr.contains(active);
      if (!ownDraft && active && box && box.contains(active) && active.blur) active.blur();
      endDrag(true);
      const g = { id: r.id, x: ev.clientX, y: ev.clientY, on: false };
      g.move = e => {
        if (drag.current !== g) return;
        // The button is no longer held (its release went to another window): the drag ends without a change.
        if (!(e.buttons & 1)) { endDrag(true); return; }
        g.lastY = e.clientY;
        if (!g.on) {
          if (Math.abs(e.clientY - g.y) < 6 && Math.abs(e.clientX - g.x) < 6) return;
          if (!startDrag(g)) { endDrag(true); return; }
        }
        e.preventDefault();
        moveDrag(g, e.clientY);
      };
      // The drop place is worked out again at the release, so a wheel scroll without a move still drops where the pointer is.
      g.up = e => { if (g.on && drag.current === g && e && typeof e.clientY === 'number') moveDrag(g, e.clientY, true); endDrag(false); };
      g.key = e => { if (e.key === 'Escape' && g.on) { e.preventDefault(); e.stopPropagation(); endDrag(true); } };
      g.blur = () => endDrag(true);
      g.box = box;
      g.scroll = () => { if (g.on && drag.current === g && typeof g.lastY === 'number') moveDrag(g, g.lastY, true); };
      drag.current = g;
      window.addEventListener('mousemove', g.move, true);
      window.addEventListener('mouseup', g.up, true);
      window.addEventListener('keydown', g.key, true);
      window.addEventListener('blur', g.blur);
      if (box) box.addEventListener('scroll', g.scroll);
    };
    // TOUCH-LAYER-01: the same drag with a finger, from the row's handle (⠿) only, so a finger anywhere else still scrolls
    // the sheet. The handle has touch-action:none (attendance.css), so the browser leaves the move to these listeners.
    const onTouchGrip = ev => {
      if (!D || D.readOnly || ev.touches.length !== 1) return;
      const grip = ev.target.closest && ev.target.closest('.att-grip'), tr = grip && grip.closest('tr[data-rid]');
      if (!tr) return;
      const r = D.rowById.get(tr.getAttribute('data-rid'));
      if (!r || !r.date) return;
      endDrag(true);
      const first = ev.touches[0], box = ctx.sheetRef.current, g = { id: r.id, x: first.clientX, y: first.clientY, on: false };
      g.tmove = e => {
        const at = e.touches[0];
        if (drag.current !== g || !at) return;
        g.lastY = at.clientY;
        if (!g.on) {
          if (Math.abs(at.clientY - g.y) < 6 && Math.abs(at.clientX - g.x) < 6) return;
          if (!startDrag(g)) { endDrag(true); return; }
        }
        if (e.cancelable) e.preventDefault();
        moveDrag(g, at.clientY);
      };
      g.tend = e => {
        const moved = g.on && drag.current === g;
        if (moved && typeof g.lastY === 'number') moveDrag(g, g.lastY, true);
        if (moved && e.cancelable) e.preventDefault();   // the drop is not also a press on the row
        endDrag(false);
      };
      g.tcancel = () => endDrag(true);
      g.blur = () => endDrag(true);
      g.box = box;
      g.scroll = () => { if (g.on && drag.current === g && typeof g.lastY === 'number') moveDrag(g, g.lastY, true); };
      drag.current = g;
      window.addEventListener('touchmove', g.tmove, { capture: true, passive: false });
      window.addEventListener('touchend', g.tend, true);
      window.addEventListener('touchcancel', g.tcancel, true);
      window.addEventListener('blur', g.blur);
      if (box) box.addEventListener('scroll', g.scroll);
    };
    // A press on a row picks it as in a file list (pickRow): alone, Ctrl adds or takes away, Shift picks a range. A press
    // on a cell's box or list without Ctrl or Shift is the cell's own; the check boxes keep working by themselves.
    const onPick = ev => {
      if (dragged.current || !D) return;
      const t = ev.target, tr = t.closest && t.closest('tr[data-rid]');
      if (!tr || t.closest('.att-ckl')) return;
      const r = D.rowById.get(tr.getAttribute('data-rid'));
      if (!r || !r.date) return;
      const ctrl = ev.ctrlKey || ev.metaKey;
      if (!ctrl && !ev.shiftKey) { if (!t.closest(CONTROLS)) ctx.pickRow(r.id, 'one'); return; }
      ev.preventDefault();
      ev.stopPropagation();
      ctx.pickRow(r.id, ctrl ? 'toggle' : 'range');
    };

    const cols = sheetCols();
    const colgroup = html`<colgroup>${cols.map(w => (w ? html`<col style=${'width:' + w + 'px'} />` : html`<col />`))}</colgroup>`;
    const minWidth = 'min-width:' + (cols.reduce((a, w) => a + (w || 0), 0) + (touchUi() ? REASON_MIN_TOUCH : REASON_MIN)) + 'px';
    if (!D) {
      return html`<div class="att-sheetwrap" ref=${ctx.sheetRef}><table class="att-rt att-sheet" style=${minWidth}>${colgroup}<tbody>${[70, 55, 80, 60, 75, 50].map(w => html`<tr class="att-ph"><td colspan=${cols.length}><span class="att-phb" style=${'width:' + w + '%'}></span></td></tr>`)}</tbody></table></div>`;
    }
    const rows = sheetRows(D, rec, sheetExtra(D, S)), undated = sheetUndated(D), byDate = rec.sort.key === 'date';
    const allSel = rows.length > 0 && rows.every(r => S.sel.has(r.id)), someSel = rows.some(r => S.sel.has(r.id));
    const aria = k => (rec.sort.key === k ? (rec.sort.dir < 0 ? 'descending' : 'ascending') : 'none');
    const tickAll = ev => {
      const on = ev.target.checked;
      ctx.set(prev => { const sel = new Set(prev.sel); rows.forEach(r => { if (on) sel.add(r.id); else sel.delete(r.id); }); return { sel }; });
    };
    let shade = false, prevD = null;
    const body = rows.map((r, i) => {
      // TABLE-SORT-01: the shading and the line between days belong to the date order; another column's order has neither.
      const start = !byDate || r.date !== prevD;
      if (byDate && start && i > 0) shade = !shade;
      prevD = r.date;
      return html`<${SheetRow} key=${r.id} ctx=${ctx} k=${r.id} r=${r} o=${{ shade, runStart: (byDate && start && i > 0) || (!i && undated.length > 0), dateFull: start }} />`;
    });
    // SHEET-PLUS-01: no input row and no empty rows under the last row; a new row comes from [+].
    return html`<div class="att-sheetwrap" ref=${ctx.sheetRef} onScroll=${S.pop ? ctx.followPop : S.lb ? () => ctx.closeLB() : null}>
      <div class="att-sweeps" aria-hidden="true"></div>
      <table class=${'att-rt att-sheet' + (!D.readOnly && rec.sort.key === 'date' ? ' att-sheet-drag' : '')} style=${minWidth} data-ctx-more="sheet" aria-label=${monOf(rec.ym + '-01') + '월 출결 기록'}>${colgroup}
        <thead><tr>
          <th class="att-ck" scope="col"><span class="att-ckg"><span class="att-grip-gap"></span><label class="att-ckl"><input type="checkbox" checked=${allSel} ref=${el => { if (el) el.indeterminate = !allSel && someSel; }} aria-label="보이는 줄 모두 선택" onChange=${tickAll} /></label></span></th>
          <th aria-sort=${aria('date')}><${SortHead} ctx=${ctx} k="date" label="날짜" /></th>
          <th aria-sort=${aria('name')}><${SortHead} ctx=${ctx} k="name" label="번호+이름" /></th>
          <th aria-sort=${aria('cat')}><${SortHead} ctx=${ctx} k="cat" label="구분" /></th>
          <th aria-sort=${aria('kind')}><${SortHead} ctx=${ctx} k="kind" label="종류" /></th>
          ${[['reason', '사유'], ['period', '교시'], ['g', '신고서'], ['h', '첨부'], ['neis', '나이스'], ['memo', '학부모 쪽지']].map(c => html`<th key=${c[0]} aria-sort=${aria(c[0])}><${SortHead} ctx=${ctx} k=${c[0]} label=${c[1]} /></th>`)}${touchUi() ? html`<th class="att-rowmore"><span class="att-sr">줄 작업</span></th>` : null}
        </tr></thead>
        <tbody onMouseDown=${onDown} onTouchStart=${onTouchGrip} onClickCapture=${onPick} onDragStartCapture=${ev => ev.preventDefault()} onDropCapture=${ev => ev.preventDefault()} onDragOverCapture=${noTextDrop}>
          ${undated.length ? html`<tr class="att-pinh" key="pin"><td colspan=${cols.length}><span class="att-pin-tx">${'날짜 확인 필요 ' + undated.length + '줄'}</span></td></tr>` : null}
          ${undated.map(r => html`<${SheetRow} key=${r.id} ctx=${ctx} k=${r.id} r=${r} o=${{ shade: false, runStart: false, dateFull: true }} />`)}
          ${body}
        </tbody></table>
      ${!rows.length && !undated.length ? html`<p class="att-faint att-sheet-empty">이 달에는 출결 기록이 없어요.</p>` : null}</div>`;
  }

  /* ---------- the sheet's rows and cells ---------- */
  // Keys shared by the cells. Returns true when the key was taken.
  function cellKeys(ev, ctx, k, field) {
    if (ev.isComposing || ev.keyCode === 229) return false;
    const key = ev.key, el = ev.currentTarget, typed = el.tagName === 'INPUT' && el.type !== 'checkbox';
    const took = () => { ev.preventDefault(); ev.stopPropagation(); return true; };
    if (key === 'Enter' && !ev.ctrlKey && !ev.metaKey) {
      if (field === 'ck') return false;
      took();
      ctx.enterRow(k);
      return true;
    }
    if (key === 'ArrowDown' || key === 'ArrowUp') { took(); ctx.moveCell(el, key === 'ArrowDown' ? 1 : -1, 0, ev.shiftKey); return true; }
    if (key === 'ArrowRight' || key === 'ArrowLeft') {
      if (typed) {
        const a = el.selectionStart, b = el.selectionEnd, n = el.value.length;
        const edge = (a === 0 && b === n) || (key === 'ArrowRight' ? a === n && b === n : a === 0 && b === 0);
        if (!edge) return false;
      }
      took();
      ctx.moveCell(el, 0, key === 'ArrowRight' ? 1 : -1);
      return true;
    }
    if (key === 'Escape') {
      if (field === 'ck') return false;
      took();
      ctx.escapeCell(k, el);
      return true;
    }
    return false;
  }
  // Keys while a list is open under a typed cell.
  function popKeys(ev, ctx) {
    const pop = ctx.S.pop;
    if (!pop || ev.isComposing || ev.keyCode === 229) return false;
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); ev.stopPropagation(); ctx.movePop(ev.key === 'ArrowDown' ? 1 : -1); return true; }
    if (ev.key === 'Enter' && pop.act >= 0) { ev.preventDefault(); ev.stopPropagation(); ctx.pickPop(pop.items[pop.act], true); return true; }
    if (ev.key === 'Tab') { if (pop.act >= 0) ctx.pickPop(pop.items[pop.act], false); else ctx.closePop(); return false; }
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); ctx.closePop(); return true; }
    return false;
  }

  // The standard browser calendar is a separate small, focusable native control. Its stable node
  // is never replaced while open; typed and picked dates use the same draft/save path.
  function DatePicker(p) {
    const ctx = p.ctx, [active, setActive] = useState(false);
    const start = () => { setActive(true); ctx.calendarStart(); };
    const end = () => { setActive(false); ctx.calendarEnd(); };
    return html`<input type="date" class="att-date-picker" aria-label=${p.label || '날짜'} value=${isDateKey(p.date) ? p.date : ''}
      min=${ctx.D.cal.start} max=${ctx.D.cal.end} disabled=${p.why && !active ? true : null} tabindex=${p.tabindex === undefined ? null : p.tabindex}
      onPointerDown=${start} onFocus=${start} onBlur=${end}
      onChange=${ev => { if (!p.why) p.onPick(ev.target.value); end(); }}
      onKeyDown=${ev => { if (ev.key === 'Escape') { ev.stopPropagation(); end(); } }} />`;
  }
  // Forms share the sheet's free typing, strict date parsing and native calendar. Invalid text stays visible.
  function FormDate(p) {
    const ctx = p.ctx, [focused, setFocused] = useState(false);
    const text = String(p.value || ''), date = parseDateInput(text, p.ym || ctx.S.rec.ym, ctx.D.cal);
    const normalize = () => { if (date) p.onValue(date); };
    return html`<span class="att-date-field att-form-date"><input value=${text} aria-label=${p.label || '날짜'} placeholder="날짜" autocomplete="off"
      onInput=${ev => p.onValue(ev.target.value)} onFocus=${() => setFocused(true)} onBlur=${() => { setFocused(false); normalize(); }}
      class=${text && !date && !focused ? 'att-cell-warn' : ''} />
      <${DatePicker} ctx=${ctx} label=${p.label} date=${date} onPick=${p.onValue} /></span>`;
  }
  // Text only while focused: the cell shows `11/20(금)` and edits `11/20`. A day number means the row's month.
  function DateCell(p) {
    const ctx = p.ctx, v = p.v, r = p.r, k = p.k;
    const [focused, setFocused] = useState(false);
    const box = useRef(null);
    useLayoutEffect(() => { if (focused && box.current) box.current.select(); }, [focused]);
    const raw = r && !r.date ? r.dateRaw : '';
    const typed = v.dateText !== undefined;
    const shown = typed ? v.dateText : v.date ? (focused ? md(v.date) : mdw(v.date)) : raw;
    const warn = (typed || (r && !v.date)) && !focused;
    // Saved dates are plain ink on every row, also below the first row of a date (owner 2026-12-01).
    const cls = 'att-cell att-cell-date' + (warn ? ' att-cell-warn' : '');
    return html`<span class="att-date-field"><input ref=${box} class=${cls} data-cell="date" value=${shown} placeholder="날짜" aria-label=${p.label + ' 날짜'} readOnly=${p.why ? true : null} autocomplete="off"
      title=${raw && !typed ? '출석부에 적힌 날짜' : null}
      onFocus=${() => setFocused(true)} onBlur=${() => { setFocused(false); ctx.commitDate(k); }}
      onClick=${() => { if (p.why) ctx.explain(p.why); }}
      onInput=${ev => { if (!p.why) ctx.editCell(k, { dateText: ev.target.value }); }}
      onKeyDown=${ev => cellKeys(ev, ctx, k, 'date')} />
      <${DatePicker} ctx=${ctx} label=${p.label + ' 날짜'} date=${v.date} why=${p.why}
        onPick=${date => ctx.editCell(k, { date, dateText: undefined })} /></span>`;
  }

  // Finds a student by number or name as it is typed.
  function StudentCell(p) {
    const ctx = p.ctx, D = ctx.D, v = p.v, r = p.r, k = p.k;
    const [focused, setFocused] = useState(false);
    const box = useRef(null);
    useLayoutEffect(() => { if (focused && box.current) box.current.select(); }, [focused]);
    const st = v.studentId ? D.byId.get(v.studentId) : null;
    const label = st ? st.label : r && v.studentId === r.studentId ? r.label : '';
    const left = st && st.status !== '재적' ? ' (' + st.status + ')' : '';
    const typed = v.studentText !== undefined;
    const shown = typed ? v.studentText : focused ? label : label + left;
    const lost = !st && !typed && !!r && !focused;
    const open = !!ctx.S.pop && ctx.S.pop.key === k && ctx.S.pop.field === 'student';
    const cls = 'att-cell att-cell-name' + ((typed && !focused) || lost ? ' att-cell-warn' : '');
    return html`<input ref=${box} class=${cls} data-cell="student" value=${shown} placeholder="번호+이름" aria-label=${p.label + ' 번호+이름'} readOnly=${p.why ? true : null} autocomplete="off"
      role="combobox" aria-autocomplete="list" aria-expanded=${open ? 'true' : 'false'} aria-controls=${open ? 'att-pop' : null}
      aria-activedescendant=${open && ctx.S.pop.act >= 0 ? 'att-pop-' + ctx.S.pop.act : null} title=${lost ? '명단에 없음' : shown}
      onFocus=${() => setFocused(true)} onBlur=${() => { setFocused(false); ctx.closePop(); ctx.commitStudent(k); }}
      onClick=${() => { if (p.why) ctx.explain(p.why); }}
      onInput=${ev => { if (p.why) return; const text = ev.target.value; ctx.editCell(k, { studentId: '', studentText: text }); ctx.openStudentPop(ev.target, k, text); }}
      onKeyDown=${ev => {
        if (popKeys(ev, ctx)) return;
        if (ev.altKey && ev.key === 'ArrowDown' && !p.why) { ev.preventDefault(); ev.stopPropagation(); ctx.openStudentPop(ev.currentTarget, k, ''); return; }
        cellKeys(ev, ctx, k, 'student');
      }} />`;
  }

  // Typed, with the year's frequent reasons under it.
  function ReasonCell(p) {
    const ctx = p.ctx, v = p.v, k = p.k, value = v.reason || '';
    const open = !!ctx.S.pop && ctx.S.pop.key === k && ctx.S.pop.field === 'reason';
    return html`<input class="att-cell att-cell-why" data-cell="reason" value=${value} maxlength="200" aria-label=${p.label + ' 사유'} readOnly=${p.why ? true : null} autocomplete="off"
      role="combobox" aria-autocomplete="list" aria-expanded=${open ? 'true' : 'false'} aria-controls=${open ? 'att-pop' : null}
      aria-activedescendant=${open && ctx.S.pop.act >= 0 ? 'att-pop-' + ctx.S.pop.act : null} title=${value || null}
      onFocus=${ev => { if (!p.why) ctx.openReasonPop(ev.currentTarget, k, ev.currentTarget.value, true); }} onBlur=${() => ctx.closePop()}
      onClick=${() => { if (p.why) ctx.explain(p.why); }}
      onInput=${ev => { if (p.why) return; ctx.editCell(k, { reason: ev.target.value }); ctx.openReasonPop(ev.target, k, ev.target.value, false); }}
      onKeyDown=${ev => { if (popKeys(ev, ctx)) return; cellKeys(ev, ctx, k, 'reason'); }} />`;
  }

  // 구분, 종류, 교시, 신고서, 첨부. Space or Alt+↓ opens the list; a value changes only on a pick.
  function ListCell(p) {
    const ctx = p.ctx, f = p.f, k = p.k, value = p.value, doc = f === 'g' || f === 'h';
    const lb = ctx.S.lb, open = !!lb && !!lb.sheet && lb.sheet.key === k && lb.sheet.field === f;
    const opt = sheetOptions(f).find(o => o[0] === value);
    const text = p.bad ? '값 확인 필요' : opt ? opt[1] : value || '—';
    const warn = p.bad || (doc && value === '미제출');
    const cls = (doc ? 'att-vc att-vc-cell' : 'att-cell att-lc') + (warn ? (doc ? ' att-warn' : ' att-cell-warn') : '') + (doc && !value && !p.bad ? ' att-blank' : '') + (p.extra || '');
    return html`<button type="button" class=${cls} data-cell=${f} role="combobox" aria-haspopup="listbox" aria-expanded=${open ? 'true' : 'false'} aria-label=${p.label + ' ' + p.name + ': ' + (p.bad ? text : value || '비움')}
      aria-disabled=${p.why ? 'true' : null} title=${p.bad ? p.rawText : null}
      onClick=${ev => { if (p.why) { ctx.explain(p.why); return; } ctx.openCellList(ev.currentTarget, k, f, value); }}
      onKeyDown=${ev => {
        if (!ev.isComposing && !p.why && (ev.key === ' ' || (ev.altKey && ev.key === 'ArrowDown'))) { ev.preventDefault(); ev.stopPropagation(); ctx.openCellList(ev.currentTarget, k, f, value); return; }
        cellKeys(ev, ctx, k, f);
      }}><span class="att-lc-tx">${text}</span><span class="att-car" aria-hidden="true">▾</span></button>`;
  }

  // SHEET-PLUS-01 (owner 2026-12-11): 지각·조퇴·결과 with no 교시 gets a thin amber box around that cell (no fill).
  const PERIOD_KINDS = ['지각함', '조퇴함', '결과함'];
  function SheetRow(p) {
    const ctx = p.ctx, S = ctx.S, D = ctx.D, r = p.r, k = p.k, o = p.o;
    const v = rowVals(S.drafts[k], r);
    const saving = !!S.busy[k];
    const barLocked = ctx.lockedRow(r.id) && !S.locks['row:' + r.id];
    const why = saving ? { text: '저장하는 중이에요.', tone: 'muted' } : barLocked ? { text: T.LOST_WRITE } : null;
    const note = S.rowNote[k] || null;
    const cols = sheetCols().length;
    const sel = S.sel.has(k);
    const cls = ['att-r'];
    if (o.shade) cls.push('att-sh');
    if (o.runStart) cls.push('att-rs');
    if (sel) cls.push('att-sel');
    // SHEET-PLUS-01: no amber left line (owner 2026-12-11); a saved row sweeps once instead of a green outline (useSweep).
    const noteRow = note ? html`<tr class="att-rnote" key=${k + ':note'}><td colspan=${cols}><div class=${'att-rnote-in att-' + (note.tone || 'warn')} role="status"><span>${note.text}</span><${FixBtn} fix=${note.fix} /></div></td></tr>` : null;
    const attrs = { class: cls.join(' '), 'data-key': k, 'data-rid': r.id, 'data-date': r.date || null, tabindex: -1 };
    const needPeriod = PERIOD_KINDS.indexOf(v.kind) >= 0 && !v.period;
    if (D.readOnly) {
      // Plain text: an earlier year changes only through a later year.
      const plainDoc = value => (value ? html`<span class=${'att-vtx' + (value === '미제출' ? ' att-warn' : '')}>${value}</span>` : faint('—'));
      return html`<tr ...${attrs}>
        <td class="att-ck">${r.date ? html`<span class="att-ckg"><span class="att-grip-gap"></span><label class="att-ckl"><input type="checkbox" data-cell="ck" checked=${sel} tabindex="-1" aria-label=${r.label + ' ' + mdw(r.date) + ' 선택'} onClick=${ev => ctx.toggleRow(r.id, ev.target.checked, ev.shiftKey)} onKeyDown=${ev => cellKeys(ev, ctx, k, 'ck')} /></label></span>` : null}</td>
        <td><span class="att-plain att-dt">${r.date ? mdw(r.date) : r.dateRaw}</span></td><td><span class="att-plain att-nm" title=${r.label}>${r.label}</span></td>
        <td><span class="att-plain">${r.cat}</span></td><td><span class="att-plain">${r.kind}</span></td><td class="att-whyc"><span class="att-plain att-why" title=${r.reason}>${r.reason || '—'}</span></td><td><span class=${'att-plain' + (needPeriod ? ' att-per-need' : '')}>${r.period || '—'}</span></td>
        <td><span class="att-plain">${plainDoc(r.g)}</span></td><td><span class="att-plain">${plainDoc(r.h)}</span></td><td>${neisMark(r, D, S.neisIn)}</td><td class="att-memoc">${r.memo ? html`<${MemoMark} name=${r.label} text=${r.memo} />` : null}</td>${touchUi() ? html`<${RowMore} r=${r} name=${r.label} />` : null}
        </tr>${noteRow}`;
    }
    const name = r.label + ' ' + (r.date ? md(r.date) : r.dateRaw);
    const list = (f, nm, bad, rawText, extra) => html`<${ListCell} ctx=${ctx} k=${k} f=${f} name=${nm} label=${name} value=${v[f]} bad=${bad} rawText=${rawText} why=${why} extra=${extra} />`;
    const touched = field => !!S.drafts[k] && S.drafts[k].f[field] !== undefined;
    return html`<tr ...${attrs}>
      <td class="att-ck">${r.date ? html`<span class="att-ckg">${saving ? html`<span class="att-grip-gap"></span>` : html`<span class="att-grip" aria-hidden="true" title=${S.rec.sort.key === 'date' ? '눌러서 고르고, 끌어서 날짜를 옮겨요' : '눌러서 골라요. 날짜 순으로 정렬하면 끌어서 날짜를 옮길 수 있어요.'}>⠿</span>`}<label class="att-ckl"><input type="checkbox" data-cell="ck" checked=${sel} tabindex="-1" aria-label=${r.label + ' ' + mdw(r.date) + ' 선택'}
        onClick=${ev => ctx.toggleRow(r.id, ev.target.checked, ev.shiftKey)} onKeyDown=${ev => cellKeys(ev, ctx, k, 'ck')} /></label></span>` : null}</td>
      <td><${DateCell} ctx=${ctx} k=${k} r=${r} v=${v} label=${name} why=${why} /></td>
      <td class="att-nmc"><${StudentCell} ctx=${ctx} k=${k} r=${r} v=${v} label=${name} why=${why} />${!r.st && !touched('studentId') ? html`<div class="att-nmw"><${Chip} tone="warn">명단에 없음</${Chip}></div>` : null}</td>
      <td>${list('cat', '구분', !touched('cat') && E.catBad(r), rawOf(r, 'category') || r.cat)}</td>
      <td>${list('kind', '종류', !touched('kind') && E.kindBad(r), rawOf(r, 'kind') || r.kind)}</td>
      <td class="att-whyc"><${ReasonCell} ctx=${ctx} k=${k} v=${v} label=${name} why=${why} /></td>
      <td>${v.kind === '결석함' && !v.period && !E.periodBad(r) ? faint('—') : list('period', '교시', !touched('period') && E.periodBad(r), rawOf(r, 'period') || r.period, needPeriod ? ' att-per-need' : '')}</td>
      <td>${list('g', '신고서', !touched('g') && E.docBad(r, 'g'), rawOf(r, 'reportStatus') || r.g)}</td>
      <td>${list('h', '첨부', !touched('h') && E.docBad(r, 'h'), rawOf(r, 'attachmentStatus') || r.h)}</td>
      <td class="att-src">${saving ? html`<span class="att-faint att-small">저장 중…</span>` : neisMark(r, D, S.neisIn)}</td>
      <td class="att-memoc">${r.memo ? html`<${MemoMark} name=${name} text=${r.memo} />` : null}</td>${touchUi() ? html`<${RowMore} r=${r} name=${name} />` : null}</tr>${noteRow}`;
  }

  function ValueList(p) {
    const ctx = p.ctx, lb = ctx.S.lb;
    const boxRef = useRef(null);
    const options = lb.options;
    useEffect(() => { if (boxRef.current) boxRef.current.focus(); }, []);
    const onKey = ev => {
      ev.stopPropagation();
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        ctx.set(prev => (prev.lb ? { lb: Object.assign({}, prev.lb, { act: (prev.lb.act + (ev.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length }) } : {}));
      } else if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        ctx.pickLB(options[lb.act][0]);
      } else if (ev.key === 'Escape' || ev.key === 'Tab') {
        ev.preventDefault();
        ctx.closeLB(true);
      }
    };
    return html`<div class="att-lb" role="listbox" tabindex="-1" ref=${boxRef} style=${'left:' + lb.left + 'px;top:' + lb.top + 'px'} aria-activedescendant=${'att-lb-' + lb.act} onKeyDown=${onKey}>
      ${options.map((o, i) => {
        const cur = lb.cur === o[0];
        return html`<div id=${'att-lb-' + i} role="option" aria-selected=${cur ? 'true' : 'false'} class=${'att-lb-opt' + (i === lb.act ? ' att-on' : '')} onClick=${() => ctx.pickLB(o[0])}>${o[1]}${cur ? html`<span class="att-chk">✓</span>` : null}</div>`;
      })}</div>`;
  }

  // The list under a typed cell (번호+이름, 사유). Focus stays in the cell, so typing goes on; a press never takes it away.
  function CellPop(p) {
    const ctx = p.ctx, pop = ctx.S.pop;
    const boxRef = useRef(null);
    useLayoutEffect(() => {
      const on = boxRef.current && boxRef.current.querySelector('.att-on');
      if (on) on.scrollIntoView({ block: 'nearest' });
    }, [pop.act]);
    return html`<div class="att-lb att-pop" id="att-pop" role="listbox" ref=${boxRef} style=${'left:' + pop.left + 'px;top:' + pop.top + 'px;min-width:' + pop.width + 'px'}
      onMouseDown=${ev => ev.preventDefault()}>
      ${pop.items.map((item, i) => html`<div key=${item.v} id=${'att-pop-' + i} role="option" aria-selected=${i === pop.act ? 'true' : 'false'} class=${'att-lb-opt' + (i === pop.act ? ' att-on' : '')}
        onClick=${() => ctx.pickPop(item, false)}>${item.label}</div>`)}</div>`;
  }

  /* ---------- work cards in the language of 종합 (D28) ---------- */
  function Line(p) {
    return html`<div class="att-al"><div class="att-t1">${p.children}</div>${p.btns ? html`<div class="att-ac">${p.btns}</div>` : null}</div>`;
  }
  function WorkCard(p) {
    return html`<section class=${'att-card att-wcard' + (p.wide ? ' att-wfull' : '')}>
      <div class="att-card-h att-wcard-h"><h3>${p.title}</h3>${p.plain ? html`<span class="att-wcard-n">${p.n + '건'}</span>` : html`<span class=${'att-sn att-'+(p.tone||'warn')}>${p.n}</span>`}${p.act ? html`<span class="att-spacer"></span>${p.act}` : null}</div>${p.children}</section>`;
  }
  // What a write with an unknown result was, as far as the data says. It stays in 연결 → 출결 until the teacher decides (C7).
  function unknownWhat(it) {
    if (it.kind === 'report-doc') return (it.label ? it.label + ' ' : '') + '출결 신고서 만들기';
    return (it.label ? it.label + ' ' : '') + 'Tasks에 추가';
  }
  function unknownLine(it) {
    return [unknownWhat(it), atLong(it.at)].filter(Boolean).join(' · ');
  }

  // 학생 출결신고 (2026-11-12): what students sent through their links, recorded here only.
  /* REPORT-LIST-01 (owner 2026-12-08, design C 「목록과 자세히」): 「목록도 한꺼번에 보이고 … 하나하나 클릭해서 내용을 바로바로
     수정할 수도 있고 … 한꺼번에 선택해서 한 번에 그냥 수정 없이 출결 입력할 수도」. The new reports are a list at the left
     (a check box each, one at the head); the pressed report is open at the right: its fields to correct before it goes
     in. Owner 2026-12-15: a list row is the whole report on one line (number+name · kind · dates · category-reason, the
     sender chip), so the right has no 「보낸 내용」, no 「월별 출결현황에 들어갈 줄」 and no check box. The blue 「월별 출결현황에 입력하기」 of the title row (RepActions) puts in
     the ticked reports, each with its own corrections. The reports of the last two weeks are below. */
  const DONE_ROWS = 8;
  function ReportsTab(p) {
    const ctx = p.ctx, D = ctx.D, W = ctx.W;
    const [donePage, setDonePage] = useState(0);
    if (!D || !W) return html`<div class="att-wgrid">${[65, 50].map(w => html`<div class="att-card"><span class="att-phb" style=${'width:' + w + '%'}></span></div>`)}</div>`;
    const since = addDays(D.today, -14);
    const when = x => x.decidedAt || x.at;
    // Owner 2026-12-15: every report of the two weeks, eight to a page, 「‹ 1 2 3 ›」 under the rows (no cut at 20).
    const done = D.reports.filter(x => x.state !== 'submitted' && when(x).slice(0, 10) >= since)
      .sort((a, b) => when(b).localeCompare(when(a)));
    const donePages = Math.max(1, Math.ceil(done.length / DONE_ROWS)), doneAt = Math.min(donePage, donePages - 1);
    const doneLabel = st => st === 'recorded' ? '기록함' : st === 'withdrawn' ? '취소됨' : st === 'not-recorded' ? '기록 안 함' : '처리함';
    const M = repModel(ctx);
    return html`
      <${NoticeSlot} ctx=${ctx} />
      ${M.items.length ? html`<div class="att-rl">
        <${ReportList} ctx=${ctx} M=${M} />
        <${ReportDetail} ctx=${ctx} M=${M} key=${M.focus.id} />
      </div>` : html`<section class="att-card att-rl-empty"><span class="att-rl-emic"><${MenuIcon} name="phone" /></span><h3>새 신고가 없어요</h3>
        <p>학생·학부모가 휴대폰 앱으로 신고하면 여기에 나타나요.</p>
        <p>앱이 없는 학생은 <button type="button" class="att-link" onClick=${() => ctx.setTab('lnk')}>학생·학부모 출결 신고 앱 링크 발송</button>에서 링크를 보내 주세요.</p></section>`}
      ${done.length ? html`<div class="att-wgrid att-rl-below">
        ${done.length ? html`<${WorkCard} title="최근 2주 처리한 신고" n=${done.length} tone="muted" wide=${true}>
          ${done.slice(doneAt * DONE_ROWS, (doneAt + 1) * DONE_ROWS).map(rep => html`<${Line} key=${rep.id}><span>${reportLine(rep, D.today)}</span><span class="att-chips"><${Chip} tone=${rep.state === 'recorded' ? 'ok' : 'muted'}>${doneLabel(rep.state)}</${Chip}></span></${Line}>`)}
          <${Pager} label="최근 2주 처리한 신고 쪽" arrows=${true} page=${doneAt} pages=${donePages} set=${setDonePage} /></${WorkCard}>` : null}
      </div>` : null}`;
  }

  // 결석 신고 링크: the link card is a screen of the 학부모 알림장 window; its sends and copies all live there.
  function LinksTab(p) {
    const ctx = p.ctx;
    if (!ctx.D || !ctx.W) return html`<div class="att-wgrid">${[65, 50].map(w => html`<div class="att-card"><span class="att-phb" style=${'width:' + w + '%'}></span></div>`)}</div>`;
    return html`
      <${NoticeSlot} ctx=${ctx} />
      <div class="att-wgrid"><section class="att-card att-wfull att-rep-links"><${StudentLinkRow} ctx=${ctx} /></section></div>`;
  }

  // AL10 학생 결석 신고 (2026-11-11 design §6.3, §13.1): amber, it needs the teacher. No 반려 (Q-L8).
  /* REPORT-CARD-01 · REPORT-LIST-01 (owner 2026-12-08): the reports wait in the list of this screen. 「월별 출결현황에
     입력하기」 (the title row's blue button) calls ctx.recordReport once per ticked report, as the card's [더보기] did; the
     fields at the right are the report-edit dialog's fields (수정해서 월별 출결현황에 입력), kept per report until it goes in,
     and go as that report's `edits` of the same record route. A report that came without a category waits for the amber
     「질병·미인정 등 고르기」; the choice goes as the `category` edit. The word 「구분」 is not used on this screen. */
  const REP_CAT = '질병·미인정 등';
  // The fields of a report as the teacher may correct them before it goes in.
  const repForm = rep => ({ start: rep.start, end: rep.end || rep.start, kind: KINDS.indexOf(rep.kind) >= 0 ? rep.kind : '결석함',
    periods: rep.periods.slice(), cat: rep.cat, reason: rep.note });
  // What a report becomes with these fields: its school days, category, periods and rows, and why it cannot go in so.
  // keep: the dates were not touched, so they stay the report's own dates (the server's list) and are not checked again.
  function reportPlan(rep, f, D, keep) {
    const dates = [];
    if (keep) rep.dates.forEach(d => dates.push(d));
    else if (isDateKey(f.start) && isDateKey(f.end) && f.start <= f.end && span(f.start, f.end) <= 60) {
      const off = new Set(D.holidays.map(x => x.d));
      for (let d = f.start; d <= f.end; d = addDays(d, 1)) if (dow(d) !== 0 && dow(d) !== 6 && !off.has(d)) dates.push(d);
    }
    const menses = isMenses(f.reason), cat = menses ? '출석인정' : f.cat;
    const one = f.kind === '지각함' || f.kind === '조퇴함', many = f.kind === '결과함';
    const periods = f.kind === '결석함' ? [] : one ? f.periods.slice(0, 1) : f.periods;
    const why = keep ? '' : !dates.length ? '학교 가는 날이 없어요. 날짜를 다시 골라 주세요.' : dates.length > 10 ? '한 번에 10일까지 기록할 수 있어요.'
      : dates.some(d => !dateInYear(d, D)) ? '날짜는 이번 학년도 안에서 골라 주세요.' : '';
    const rest = why || (!cat ? REP_CAT + '을 골라 주세요.' : one && periods.length !== 1 ? '교시를 하나 골라 주세요.' : many && !periods.length ? '빠진 교시를 골라 주세요.'
      : !String(f.reason).trim() ? '사유를 입력해 주세요.' : '');
    return { dates, menses, cat, one, many, periods, why: rest, rows: dates.length * (many ? Math.max(1, periods.length) : 1) };
  }
  // One report as it would go in now: its fields, plan and the edits that differ from what was sent (only the fields the
  // teacher changed, so a report left alone goes in exactly as before, with no edits).
  function repDraft(rep, form, D) {
    const base = repForm(rep), f = form || base;
    const moved = f.start !== base.start || f.end !== base.end;
    const plan = reportPlan(rep, f, D, !moved), edits = {};
    if (moved && plan.dates.join() !== rep.dates.join()) edits.dates = plan.dates;
    if (f.kind !== base.kind) edits.kind = f.kind;
    if (f.kind !== base.kind || f.periods.join() !== base.periods.join()) edits.periods = plan.periods;
    if (plan.cat !== base.cat) edits.category = plan.cat;
    if (f.reason !== base.reason) edits.reason = String(f.reason).trim();
    // Choosing the missing category is not a correction; anything else is (「고침」).
    const changed = Object.keys(edits).some(k => k !== 'category' || !!rep.cat);
    // Owner 2026-12-15: a row this report would write that the sheet already holds is said before the press, not only
    // after the server refused it. The server's own rule (ATT-DUP-01, data-routes.js guardKey/guardHolder): same date,
    // student and kind, and the same 교시 unless the kind is 결석함; the category is not part of it.
    const slots = f.kind === '결석함' ? [''] : plan.periods.length ? plan.periods : [''];
    const dup = !rep.studentId ? null : D.rows.find(r => !r.deletedAt && r.studentId === rep.studentId && r.kind === f.kind
      && plan.dates.includes(r.date) && (f.kind === '결석함' || slots.includes(r.period))) || null;
    return { f, plan, edits, changed, cat: plan.cat, why: changed ? plan.why : '', rows: plan.rows, dup };
  }
  const repOld = (rep, D) => { const link = (rep.reporter === 'guardian' ? D.glinks : D.links).get(rep.studentId); return rep.olderLink || (!!link && Number(link.generation) > rep.generation && rep.generation > 0); };
  const repWho = rep => (rep.reporter === 'guardian' ? '학부모' : '학생');
  const repAt = (rep, today) => { const k = kst(rep.at); return !k ? '' : k.slice(0, 10) === today ? k.slice(11) : md(k.slice(0, 10)) + ' ' + k.slice(11); };
  const repRange = dates => (dates.length > 1 ? mdw(dates[0]) + '~' + mdw(dates[dates.length - 1]) + ' ' + dates.length + '일' : dates.length ? mdw(dates[0]) : '날짜 없음');
  // A list row's words after the name (owner 2026-12-15 「결석, 12/15(화) 출석인정-현장체험학습」): kind (with its 교시),
  // dates, category-reason. A corrected report shows what will go in; one left alone shows what was sent.
  const repSummary = (rep, dr) => {
    const own = !dr.changed, per = (own ? rep.periods : dr.plan.periods).join('·');
    const cat = own && rep.rawCat ? rep.rawCat : dr.cat, why = String(own ? rep.note : dr.f.reason).trim();
    return [[own ? kindWord(rep.kind) || '—' : kindWord(dr.f.kind), per].filter(Boolean).join(' '), own ? reportRange(rep) : repRange(dr.plan.dates),
      [cat, why].filter(Boolean).join('-')].filter(Boolean).join(' · ');
  };
  const repSet = (ctx, fn) => ctx.set(prev => ({ rep: Object.assign({}, prev.rep, fn(prev.rep)) }));
  const repTick = (ctx, ids, on) => repSet(ctx, R => { const picked = new Set(R.picked); ids.forEach(id => { if (on) picked.add(id); else picked.delete(id); }); return { picked }; });
  const repRun = { on: false };
  const PhoneIc = () => html`<svg class="att-rl-ic" viewBox="0 0 24 24" aria-hidden="true">${MENU_ICONS.phone}</svg>`;
  const PenIc = () => html`<svg class="att-rl-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`;
  // The list, the chosen reports, their drafts and the one press, read by the list, the detail and the title row alike.
  function repModel(ctx) {
    const D = ctx.D, S = ctx.S, R = S.rep, reports = ctx.W.s10;
    const drafts = new Map(reports.map(rep => [rep.id, repDraft(rep, R.forms[rep.id], D)]));
    const original = new Map(reports.map(rep => [rep.id, rep]));
    const projected = reports.map(rep => {
      const dates = drafts.get(rep.id).plan.dates;
      return { ...rep, dates, start: dates[0] || '', end: dates[dates.length - 1] || '' };
    });
    const items = pairRivals(projected, { reports: projected }).map(rep => original.get(rep.id));
    for (const rep of projected) drafts.get(rep.id).rivals = reportRivals(rep, { reports: projected });
    const chosen = items.filter(x => R.picked.has(x.id)), n = chosen.length;
    const held = chosen.some(x => S.locks['report:' + x.id]), busy = R.running || chosen.some(x => S.busy['report:' + x.id]);
    const wait = held ? { text: T.LOST_WRITE } : busy ? { text: '기록하는 중이에요.', tone: 'muted' } : null;
    const datesOf = x => drafts.get(x.id).plan.dates;
    const conflict = chosen.some(x => chosen.some(y => y !== x && y.studentId === x.studentId && datesOf(y).some(d => datesOf(x).includes(d))));
    const ready = chosen.filter(x => drafts.get(x.id).cat), lacking = n - ready.length;
    // When dates move apart, record the report moving away first. Otherwise the original date
    // of a still-pending selected report could set it aside before its own correction is submitted.
    const remaining = new Set(chosen.map(x => x.id)), ordered = [];
    const submitted = new Map(ready.map(x => [x.id, reportRivals({ ...x, dates: datesOf(x) }, D)]));
    while (ordered.length < ready.length && !conflict) {
      const next = ready.find(x => remaining.has(x.id) && !submitted.get(x.id).some(y => remaining.has(y.id)));
      if (!next) break;
      remaining.delete(next.id);
      ordered.push(next);
    }
    const rival = conflict || ordered.length < ready.length;
    const broken = ready.find(x => drafts.get(x.id).why);
    const why = ctx.roWhy() || (!items.length ? hint('입력할 새 신고가 없어요.') : !n ? hint('먼저 목록에서 신고를 골라 주세요.') : wait
      || (rival ? hint('같은 학생의 같은 날짜 신고는 하나만 골라 주세요.') : broken ? hint(broken.label + ' 신고: ' + drafts.get(broken.id).why)
        : !ready.length && n === 1 ? hint('이 신고는 ' + REP_CAT + '을 먼저 골라 주세요.') : !ready.length ? hint('고른 신고는 ' + REP_CAT + '을 먼저 골라 주세요.') : null));
    // One press puts in each chosen report that has its category: one record request per report
    // with that report's own edits, each asked once with its own requestId and lock (C7). A report without a category
    // is left and said in the toast.
    const record = async () => {
      if (why || repRun.on) return;
      repRun.on = true;
      repSet(ctx, () => ({ running: true }));
      try {
        const closed = new Set();
        for (const rep of ordered) {
          const dr = drafts.get(rep.id), edits = Object.keys(dr.edits).length ? dr.edits : undefined;
          const others = submitted.get(rep.id).filter(x => !closed.has(x.id));
          const out = await ctx.recordReport(rep, edits, others);
          if (out?.kind === 'ok') {
            closed.add(rep.id);
            for (const id of out.body.setAside || []) closed.add(id);
            repSet(ctx, X => {
              const picked = new Set(X.picked), forms = Object.assign({}, X.forms);
              closed.forEach(id => { picked.delete(id); delete forms[id]; });
              return { picked, forms };
            });
          } else {
            // Do not continue with a dependent report if the prior correction was not confirmed.
            if (edits && out?.kind === 'refused' && !['ATTENDANCE_DUPLICATE', 'REPORT_CHOICE_REQUIRED', 'REPORT_CHOICE_CHANGED', 'REPORT_DECIDED', 'REPORT_NOT_FOUND'].includes(out.code)) ctx.explain(ctx.whyOf(out));
            return;
          }
        }
        if (lacking) ctx.toast('신고 ' + lacking + '건은 ' + REP_CAT + '을 먼저 골라 주세요.');
      } finally { repRun.on = false; repSet(ctx, () => ({ running: false })); }
    };
    const focus = items.find(x => x.id === R.focus) || items[0] || null;
    const edited = Object.keys(R.forms).some(id => drafts.has(id));
    return { items, drafts, picked: R.picked, n, rows: chosen.reduce((a, x) => a + drafts.get(x.id).rows, 0), why, record, focus, edited };
  }
  // The title row of this screen (owner 2026-12-08, design C): the one blue button and its [더보기].
  function RepActions(p) {
    const ctx = p.ctx, M = repModel(ctx);
    const menu = [{ label: '고친 내용 모두 원래대로', why: M.edited ? null : hint('고친 신고가 없어요.'), run: () => repSet(ctx, () => ({ forms: {} })) }];
    return html`<span class="att-rl-acts"><${Btn} ctx=${ctx} cls="att-btn" why=${M.why} onClick=${M.record}>월별 출결현황에 입력하기</${Btn}><${MoreMenu} ctx=${ctx} label="신고 더보기" items=${menu} at="rep"
      onAt=${t => { const row = t.closest('[data-rep]'); if (row) repSet(ctx, () => ({ focus: row.getAttribute('data-rep') })); return true; }} /></span>`;
  }
  // The state chips of a report: who sent it (the report's own reporter, REC-SOURCE-01) and what holds it.
  // 「같은 줄이 이미 있어요」: the sheet this window read holds one of the report's rows (dr.dup), or the server refused the
  // report as sent for that (S.reportDup); the server's word is not carried over to dates or a kind corrected since.
  function repChips(ctx, rep, dr, pane) {
    const S = ctx.S, key = 'report:' + rep.id, dup = dr.dup || (!dr.changed && S.reportDup && S.reportDup[rep.id]), chips = [];
    if (!pane) chips.push(html`<${Chip} tone="muted">${repWho(rep)}</${Chip}>`);
    if (!pane && dr.rivals.length) chips.push(html`<${Chip} tone="warn">같은 날 두 신고</${Chip}>`);
    if (!dr.cat) chips.push(html`<${Chip} tone="warn">${REP_CAT + ' 고르기'}</${Chip}>`);
    if (dup) chips.push(html`<${Chip} tone="warn">${'같은 줄이 이미 있어요' + (dup.date ? ' · ' + md(dup.date) : '')}</${Chip}>`);
    if (S.locks[key]) chips.push(html`<${Chip} tone="muted">기록 결과 확인 중</${Chip}>`);
    else if (S.busy[key]) chips.push(html`<${Chip} tone="muted">기록하는 중…</${Chip}>`);
    if (pane && repOld(rep, ctx.D)) chips.push(html`<${Chip} tone="muted">이전 주소로 보냄</${Chip}>`);
    if (dr.changed) chips.push(html`<${Chip} tone="blue"><${PenIc} />고침</${Chip}>`);
    return chips;
  }
  function ReportList(p) {
    const ctx = p.ctx, M = p.M, items = M.items, n = M.n, all = items.length > 0 && n === items.length;
    // LIST-PAGE-02: ten new reports a page. The page follows the open report (M.focus); a page the teacher turned to
    // stays until another report is opened. The head's check box still ticks every new report, on every page.
    const [turned, setTurned] = useState(null);
    const pages = Math.ceil(items.length / PAGE_ROWS), at = Math.max(0, items.findIndex(x => x.id === M.focus.id));
    const page = Math.min(Math.max(0, turned && turned.key === M.focus.id ? turned.page : Math.floor(at / PAGE_ROWS)), Math.max(0, pages - 1));
    return html`<section class="att-card att-rl-list" data-ctx-more="rep" aria-label="학생-학부모님이 발송한 새로운 출결 신고 목록">
      <div class="att-rl-h"><label class="att-ckl att-pick-ck"><input type="checkbox" checked=${all} ref=${el => { if (el) el.indeterminate = !all && n > 0; }} aria-label="학생-학부모님이 발송한 새로운 출결 신고 모두 고르기" onChange=${ev => repTick(ctx, items.map(x => x.id), ev.target.checked)} /></label>
        <h3>학생-학부모님이 발송한 새로운 출결 신고</h3><span class="att-sn att-warn">${items.length}</span><span class="att-spacer"></span>${n ? html`<span class="att-rl-cnt">${n + '건 고름 → ' + M.rows + '줄'}</span>` : null}</div>
      ${items.slice(page * PAGE_ROWS, (page + 1) * PAGE_ROWS).map(rep => {
        const dr = M.drafts.get(rep.id), on = M.picked.has(rep.id), foc = M.focus.id === rep.id;
        return html`<div key=${rep.id} data-rep=${rep.id} class=${'att-rl-row' + (foc ? ' att-rl-foc' : '') + (on ? ' att-rl-on' : '')}>
          <label class="att-ckl att-pick-ck"><input type="checkbox" checked=${on} aria-label=${rep.label + ' ' + repRange(dr.plan.dates) + ' 신고 고르기'} onChange=${ev => repTick(ctx, [rep.id], ev.target.checked)} /></label>
          <button type="button" class="att-rl-btn" aria-current=${foc ? 'true' : null} onClick=${() => repSet(ctx, () => ({ focus: rep.id }))}>
            <span class="att-rl-l1"><b>${rep.label}</b></span>
            <span class="att-rl-l2">${'· ' + repSummary(rep, dr)}</span>
            <span class="att-rl-l3">${repChips(ctx, rep, dr, false)}</span></button>${rep.memo ? html`<${MemoMark} name=${rep.label} text=${rep.memo} />` : null}</div>`;
      })}
      <${Pager} label="학생-학부모님이 발송한 새로운 출결 신고 쪽" arrows=${true} many=${true} page=${page} pages=${pages} set=${n => setTurned({ key: M.focus.id, page: n })} />
      <div class="att-rl-foot"><${PhoneIc} /><span>학생·학부모가 앱으로 보내면 여기에 쌓여요 · <button type="button" class="att-link" onClick=${() => ctx.setTab('lnk')}>링크 보내기</button></span></div>
    </section>`;
  }
  // The pressed report: the fields to check and correct before it goes in (owner 2026-12-15: the title is 「상세 출결
  // 신고 내용」 with the hint at its right end; the second line is the student in normal ink, then the chips).
  function ReportDetail(p) {
    const ctx = p.ctx, D = ctx.D, M = p.M, rep = M.focus, dr = M.drafts.get(rep.id), f = dr.f, plan = dr.plan, who = repWho(rep);
    const put = (k, v) => repSet(ctx, R => ({ forms: Object.assign({}, R.forms, { [rep.id]: Object.assign({}, R.forms[rep.id] || repForm(rep), { [k]: v }) }) }));
    const reset = () => repSet(ctx, R => { const forms = Object.assign({}, R.forms); delete forms[rep.id]; return { forms }; });
    const togglePeriod = v => put('periods', plan.one ? [v] : f.periods.indexOf(v) >= 0 ? f.periods.filter(x => x !== v) : PERIODS.filter(x => x && (f.periods.indexOf(x) >= 0 || x === v)));
    const rivals = dr.rivals;
    const proposed = { ...rep, dates: plan.dates, start: plan.dates[0], end: plan.dates[plan.dates.length - 1] };
    // A value that differs between the two reports is amber in both boxes (this one is set beside the first other).
    const cell = (a, b) => (a !== b ? 'att-rl-diff' : null);
    const box = (x, mine) => { const y = mine ? rivals[0] : proposed; return html`<div class=${'att-rl-cmp' + (mine ? ' att-rl-cmp-me' : '')} key=${x.id}>
      <div class="att-rl-cmph"><b>${repWho(x) + (repWho(x) === '학생' ? '이' : '가') + ' 보낸 신고'}</b><span class="att-rl-t">${repAt(x, D.today)}</span>
        ${mine ? html`<span class="att-rl-t">지금 보는 신고</span>` : html`<button type="button" class="att-link" onClick=${() => repSet(ctx, () => ({ focus: x.id }))}>이 신고 보기</button>`}</div>
      <dl><dt>종류</dt><dd class=${cell(x.kind + x.periods.join(), y.kind + y.periods.join())}>${kindWord(x.kind) || '—'}${x.periods.length ? ' · ' + x.periods.join('·') : ''}</dd>
        <dt>날짜</dt><dd class=${cell(reportRange(x), reportRange(y))}>${reportRange(x)}${M.drafts.get(x.id)?.edits.dates ? html` <${Chip} tone="blue">고침</${Chip}>` : null}</dd>
        <dt>${REP_CAT}</dt><dd class=${cell(x.rawCat, y.rawCat)}>${x.rawCat || '안 고름'}</dd>
        <dt>사유</dt><dd class=${cell(x.note, y.note)}>${x.note || '—'}</dd></dl></div>`; };
    return html`<section class="att-card att-rl-det" aria-label=${rep.label + ' 신고 자세히'}>
      <div class="att-rl-dh"><h3>상세 출결 신고 내용</h3><span class="att-rl-dhint"><${PenIc} />입력 전에 직접 수정하세요</span></div>
      <div class="att-rl-dsub"><span class="att-rl-dwho">${rep.label}</span><${Chip} tone="muted"><${PhoneIc} />${who + ' 신고'}</${Chip}>${repChips(ctx, rep, dr, true)}</div>
      ${rivals.length ? html`<div class="att-rl-sec"><h4>${'같은 날짜를 ' + (who === '학생' ? '학부모' : '학생') + '도 신고했어요. 하나만 골라 입력해요. 다른 곳은 주황 바탕이에요.'}</h4>
        <div class="att-rl-cmps">${box(proposed, true)}${rivals.map(x => box(x, false))}</div></div>` : null}
      <div class="att-rl-sec">
        <div class="att-rl-grid">
          <div class="att-fld att-rl-wide">날짜<span class="att-rl-dates"><input type="date" aria-label="시작 날짜" value=${f.start} onInput=${e => put('start', e.target.value)} /><span>~</span><input type="date" aria-label="끝 날짜" value=${f.end} onInput=${e => put('end', e.target.value)} /></span></div>
          <label class="att-fld">종류<select value=${f.kind} onChange=${e => put('kind', e.target.value)}>${KINDS.map(k => html`<option value=${k} selected=${f.kind === k}>${kindWord(k)}</option>`)}</select></label>
          <label class="att-fld">${REP_CAT}<select class=${dr.cat ? null : 'att-rl-need'} value=${plan.cat} disabled=${plan.menses ? true : null} onChange=${e => put('cat', e.target.value)}>
            <option value="">${REP_CAT + ' 고르기'}</option>${CATS.map(c => html`<option value=${c} selected=${plan.cat === c}>${c}</option>`)}</select></label>
          <label class="att-fld att-rl-wide">사유<input type="text" maxlength="200" value=${f.reason} onInput=${e => put('reason', e.target.value)} /></label>
          ${f.kind !== '결석함' ? html`<div class="att-fld att-rl-wide" role="group" aria-label="교시">교시<span class="att-chips">${PERIODS.filter(Boolean).map(v => html`<label class="att-ckl" key=${v}><input type=${plan.one ? 'radio' : 'checkbox'} name=${'rep-period-' + rep.id} checked=${plan.periods.indexOf(v) >= 0} onChange=${() => togglePeriod(v)} />${v}</label>`)}</span></div>` : null}
        </div>
        ${rep.memo ? html`<div class="att-rl-memo"><b>학부모 전달사항</b><p>${rep.memo}</p></div>` : null}
        ${dr.cat && dr.why ? html`<p class="att-rl-warn">${dr.why}</p>` : null}
        ${plan.menses ? html`<p class="att-rl-note">생리 사유는 출석인정으로 기록돼요.</p>` : null}
        ${dr.changed ? html`<p class="att-rl-note">고친 내용은 [월별 출결현황에 입력하기]를 누를 때 함께 들어가요. · <button type="button" class="att-link" onClick=${reset}>원래대로</button></p>` : null}</div>
    </section>`;
  }

  /* ---------- 종합 ---------- */
  // 모든 학년도 출결 기록 엑셀로 내보내기 (owner 2026-11-17, moved here from 내 정보): one xlsx of every school year.
  // MORE-MENU-01 (owner 2026-12-08): the export is the one item of the filter row's [더보기].
  function exportItem(ctx) {
    const S = ctx.S;
    // PHONE-SETTINGS-01 (owner 2026-12-18): a tablet exports too; its page gives exportAll (tablet.js, xlsx-export.js).
    const why = !ctx.opts.exportAll ? (pcWhy() || { text: '이 화면에서는 내보낼 수 없어요.', tone: 'muted' }) : S.setBusy ? { text: '저장하는 중이에요.', tone: 'muted' } : null;
    return { label: '엑셀로 내보내기', why, run: async () => {
      ctx.set({ setBusy: true });
      try { const result = await ctx.opts.exportAll(); if (result?.saved) ctx.toast('전체 자료를 저장했어요.'); }
      catch (e) { ctx.explain({ text: e.message || '전체 자료를 저장하지 못했어요.' }); }
      finally { ctx.set({ setBusy: false }); }
    } };
  }
  function SummaryTab(p) {
    const ctx = p.ctx, S = ctx.S, D = ctx.D;
    if (!D) {
      return html`<div class="att-kgrid">${[1, 2, 3].map(() => html`<div class="att-kpi"><div class="att-kpi-top"><${Chip} tone="muted">확인 중…</${Chip}></div><div class="att-kpi-v">—<small>건</small></div></div>`)}</div>`;
    }
    const v = S.view, P = periodNow(D, v), rows = summaryRows(D, v, P);
    const prevR = prevRange(P, D.today);
    const prev = prevR ? summaryRows(D, v, prevR) : null;
    const miss = D.rows.filter(r => E.missing(r) && E.inRoster(r));
    // DOC-BLANK-01: a row whose 신고서 or 첨부 cell is empty is not 「모두 제출」. It is not 미제출 either (reminders
    // and 조치 go by an explicit 미제출), so the card stays grey with the count, as 서류 제출 n/m줄 counts it not done.
    const blank = D.rows.filter(r => !r.deletedAt && E.inRoster(r) && !E.missing(r) && !(r.g === '해당없음' && r.h === '해당없음') && (!r.g || !r.h));
    const mi = rows.filter(r => r.cat === '미인정');
    const delta = (cur, before) => {
      const d = cur - before, head = d > 0 ? '▲ ' + d + '건 많음' : d < 0 ? '▼ ' + (-d) + '건 적음' : '변화 없음';
      return prevR.month ? head + ' · 한 달 전 같은 기간(' + md(prevR.s) + '~' + md(prevR.e) + ') ' + before + '건' : head;
    };
    const unread = html`<${Chip} tone="muted">${T.NOT_READ}</${Chip}>`;
    const okChip = text => (S.net === 'ok' ? html`<${Chip} tone="ok">${text}</${Chip}>` : html`<${Chip} tone="muted">${atLong(S.readAt) + ' 기준'}</${Chip}>`);
    return html`
      <div class="att-sumcard" data-ctx-more="sum">
      <div class="att-pbar" style="margin-top:0"><${PeriodSeg} ctx=${ctx} /></div>
      <div class="att-fbar">${studentFilter(ctx)}${catFilter(ctx)}${kindFilter(ctx)}<span class="att-spacer"></span>${searchBox(ctx)}<${MoreMenu} ctx=${ctx} items=${[exportItem(ctx)]} at="sum" /></div>
      <${NoticeSlot} ctx=${ctx} />
      <div class="att-kgrid">
        <div class="att-kg att-kg-a">지금 해야 할 일<span>전체 기간</span></div>
        <div class="att-kg att-kg-b">선택한 기간<span>${P.short}</span></div>
        <div class=${'att-kpi' + (miss.length && D.complete ? ' att-kpi-warn' : '')}>
          <div class="att-kpi-top"><span class="att-kpi-l">신고서·첨부 미제출</span>${!D.complete ? unread : miss.length ? html`<${Chip} tone="warn">조치 필요</${Chip}>` : blank.length ? html`<${Chip} tone="muted">${'빈 칸 ' + blank.length + '줄'}</${Chip}>` : okChip('모두 제출')}</div>
          <div class="att-kpi-v">${D.complete ? miss.length : '—'}<small>건</small></div>
          <div class="att-kpi-s">${D.complete ? '신고서 ' + miss.filter(r => r.g === '미제출').length + ' · 첨부 ' + miss.filter(r => r.h === '미제출').length + (blank.length ? ' · 빈 칸 ' + blank.length + '줄' : '') : ''}</div>
          <div class="att-kpi-a"><button type="button" class="att-link" onClick=${() => ctx.setTab('make')}>미제출 보기</button></div>
        </div>
        <div class="att-kpi">
          <div class="att-kpi-top"><span class="att-kpi-l">출결 변동</span></div>
          <div class="att-kpi-v">${rows.length}<small>건</small></div>
          <div class="att-kpi-s">${KINDS.map(k => kindWord(k) + ' ' + rows.filter(r => r.kind === k).length).join(' · ')}</div>
          <div class="att-kpi-d">${prev ? delta(rows.length, prev.length) : '비교 기간 없음'}</div>
        </div>
        <div class="att-kpi">
          <div class="att-kpi-top"><span class="att-kpi-l">미인정 출결</span></div>
          <div class="att-kpi-v">${mi.length}<small>건</small></div>
          <div class="att-kpi-s">${'학생 ' + new Set(mi.map(r => r.studentId || r.label)).size + '명'}</div>
          <div class="att-kpi-d">${prev ? delta(mi.length, prev.filter(r => r.cat === '미인정').length) : '비교 기간 없음'}</div>
        </div>
      </div>
      </div>
      <div class="att-charts" data-ctx-more="sum">
        <${TrendCard} ctx=${ctx} P=${P} rows=${rows} />
        <${DonutCard} rows=${rows} />
        <${ReasonsCard} rows=${rows} />
        <${MeterCard} ctx=${ctx} P=${P} rows=${rows} />
        <${MiStudentsCard} ctx=${ctx} rows=${rows} />
      </div>`;
  }
  function prevRange(P, today) {
    if (P.kind === 'month') {
      const end = P.e > today ? today : P.e;
      if (end < P.s) return null;
      const s = addMonthsClamp(P.s, -1);
      return { s, e: addDays(s, span(P.s, end)), month: true };
    }
    if (P.kind === 'week') return { s: addDays(P.s, -7), e: addDays(P.e, -7), month: false };
    return null;
  }
  function TrendCard(p) {
    const ctx = p.ctx, D = ctx.D, v = ctx.S.view, P = p.P, rows = p.rows;
    const start = P.s < D.cal.start ? D.cal.start : P.s, end = P.e > D.cal.end ? D.cal.end : P.e;
    const valid = isDateKey(start) && isDateKey(end) && start <= end;
    const bks = valid ? buckets(start, end, D.cal.inYear ? D.today : '') : [];
    const s1 = bks.map(b => rows.filter(r => r.date >= b.s && r.date <= b.e && r.kind === '결석함').length);
    const s2 = bks.map(b => rows.filter(r => r.date >= b.s && r.date <= b.e && r.kind && r.kind !== '결석함').length);
    const monthly = valid && span(start, end) > 70;
    return html`<div class="att-card att-chart">
      <div class="att-card-h"><h3>${monthly ? '월별 출결 변동' : '주별 출결 변동'}</h3>
        <div class="att-legend"><span><i class="att-lk att-lk-solid"></i>결석</span><span><i class="att-lk att-lk-hollow"></i>지각·조퇴·결과</span></div>
        <span class="att-spacer"></span>
        <button type="button" class="att-tbtn" disabled=${!bks.length} onClick=${() => ctx.setIn('view', { trendTable: !v.trendTable })}>${v.trendTable ? '그래프로 보기' : '표로 보기'}</button></div>
      ${bks.length ? (v.trendTable
        ? html`<table class="att-rt"><thead><tr><th>기간</th><th>결석</th><th>지각·조퇴·결과</th></tr></thead><tbody>${bks.map((b, i) => html`<tr><td>${b.label}</td><td>${s1[i]}</td><td>${s2[i]}</td></tr>`)}</tbody></table>`
        : html`<${LineChart} bks=${bks} s1=${s1} s2=${s2} />`) : html`<div class="att-faint att-small">표시할 기간이 없어요.</div>`}
    </div>`;
  }
  function LineChart(p) {
    const bks = p.bks, s1 = p.s1, s2 = p.s2;
    const W = 640, H = 220, m = { l: 30, r: 20, t: 14, b: 30 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const mx = Math.max(2, ...s1, ...s2), step = mx <= 4 ? 1 : mx <= 10 ? 2 : 5, top = Math.ceil(mx / step) * step;
    const x = i => m.l + (bks.length === 1 ? iw / 2 : iw * i / (bks.length - 1));
    const y = val => m.t + ih - ih * val / top;
    const grid = [];
    for (let val = 0; val <= top; val += step) grid.push(val);
    const every = Math.max(1, Math.ceil(bks.length / Math.max(1, Math.floor(iw / 78))));
    const path = s => s.map((val, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(val).toFixed(1)).join(' ');
    const colW = bks.length > 1 ? iw / (bks.length - 1) : iw;
    const label = '출결 변동 추이: ' + bks.map((b, i) => b.label + ' 결석 ' + s1[i] + '건, 지각·조퇴·결과 ' + s2[i] + '건').join('; ');
    return html`<svg viewBox=${'0 0 ' + W + ' ' + H} role="img" aria-label=${label}>
      ${grid.map(val => html`<line x1=${m.l} x2=${m.l + iw} y1=${y(val)} y2=${y(val)} stroke=${val ? '#E5E8EB' : '#D1D6DB'} stroke-width="1"></line>`)}
      ${grid.map(val => html`<text x=${m.l - 8} y=${y(val) + 4} text-anchor="end" font-size="11" fill="#8B95A1">${val}</text>`)}
      ${bks.map((b, i) => ((i % every === 0 || i === bks.length - 1) ? html`<text x=${x(i)} y=${H - 8} text-anchor="middle" font-size="11" fill="#8B95A1">${b.label}</text>` : null))}
      <path d=${path(s2)} fill="none" stroke="#8B95A1" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></path>
      <path d=${path(s1)} fill="none" stroke="#191F28" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></path>
      ${s2.map((val, i) => html`<circle cx=${x(i)} cy=${y(val)} r="4" fill="#fff" stroke="#8B95A1" stroke-width="2"></circle>`)}
      ${s1.map((val, i) => html`<circle cx=${x(i)} cy=${y(val)} r="5" fill="#191F28" stroke="#fff" stroke-width="2"></circle>`)}
      ${bks.map((b, i) => html`<rect x=${x(i) - colW / 2} y=${m.t} width=${colW} height=${ih} fill="transparent"><title>${md(b.s) + ' ~ ' + md(b.e) + '\n결석 ' + s1[i] + '건\n지각·조퇴·결과 ' + s2[i] + '건'}</title></rect>`)}
    </svg>`;
  }
  function DonutCard(p) {
    const rows = p.rows, cc = CATS.map(c => rows.filter(r => r.cat === c).length), tot = cc.reduce((a, b) => a + b, 0);
    const size = 150, R = 70, r = 48, c = size / 2;
    const gap = tot && cc.filter(Boolean).length > 1 ? 0.035 : 0;
    const pt = (rad, ang) => [c + rad * Math.cos(ang), c + rad * Math.sin(ang)];
    let a0 = -Math.PI / 2;
    const parts = [];
    cc.forEach((val, i) => {
      if (!val) return;
      const tip = CATS[i] + '\n' + val + '건 · ' + Math.round(val / tot * 100) + '%';
      const a1 = a0 + (val / tot) * Math.PI * 2, s = a0 + gap / 2, e = a1 - gap / 2, large = e - s > Math.PI ? 1 : 0;
      if (val === tot) {
        parts.push(html`<circle cx=${c} cy=${c} r=${(R + r) / 2} fill="none" stroke=${CAT_COLOR[CATS[i]]} stroke-width=${R - r}><title>${tip}</title></circle>`);
      } else {
        const p1 = pt(R, s), p2 = pt(R, e), p3 = pt(r, e), p4 = pt(r, s);
        parts.push(html`<path d=${'M' + p1[0] + ' ' + p1[1] + ' A' + R + ' ' + R + ' 0 ' + large + ' 1 ' + p2[0] + ' ' + p2[1] + ' L' + p3[0] + ' ' + p3[1] + ' A' + r + ' ' + r + ' 0 ' + large + ' 0 ' + p4[0] + ' ' + p4[1] + 'Z'} fill=${CAT_COLOR[CATS[i]]}><title>${tip}</title></path>`);
      }
      a0 = a1;
    });
    return html`<div class="att-card"><div class="att-card-h"><h3>출결 구분 비율</h3></div>
      <div class="att-donut"><div style="width:120px;flex:none">
        <svg viewBox="0 0 150 150" role="img" aria-label=${'구분 비율: ' + CATS.map((k, i) => k + ' ' + cc[i] + '건').join(', ')}>
          ${tot ? parts : html`<circle cx=${c} cy=${c} r=${(R + r) / 2} fill="none" stroke="#F2F4F6" stroke-width=${R - r}></circle>`}
          <text x=${c} y=${c - 2} text-anchor="middle" font-size="22" font-weight="700" fill="#191F28">${tot}</text>
          <text x=${c} y=${c + 16} text-anchor="middle" font-size="11.5" fill="#6B7684">건</text></svg></div>
        <div class="att-dleg">${CATS.map((k, i) => html`<div><span class="att-sw" style=${'background:' + CAT_COLOR[k]}></span>${k}<span class="att-v">${cc[i] + '건'}</span></div>`)}</div>
      </div></div>`;
  }
  function ReasonsCard(p) {
    const rows = p.rows, count = {};
    rows.forEach(r => { const k = r.reason.trim(); if (k) count[k] = (count[k] || 0) + 1; });
    const top = Object.keys(count).map(k => [k, count[k]]).sort((a, b) => b[1] - a[1] || (a[0] > b[0] ? 1 : -1)).slice(0, 5);
    const mx = Math.max(1, ...top.map(t => t[1]));
    return html`<div class="att-card"><div class="att-card-h"><h3>많이 나온 사유 5가지</h3></div>
      <div class="att-bars">${top.length ? top.map(t => html`<div class="att-bar" title=${t[0] + '\n' + t[1] + '건 · 전체의 ' + Math.round(t[1] / rows.length * 100) + '%'}>
        <span class="att-bar-nm">${t[0]}</span><span class="att-bar-tr"><span class="att-bar-fl" style=${'width:calc((100% - 44px) * ' + (t[1] / mx) + ')'}></span><span class="att-bar-vl">${t[1] + '건'}</span></span></div>`)
        : html`<div class="att-faint att-small">조건에 맞는 출결이 없어요.</div>`}</div></div>`;
  }
  function MeterCard(p) {
    const D = p.ctx.D, P = p.P, rows = p.rows;
    const need = rows.filter(r => !(r.g === '해당없음' && r.h === '해당없음'));
    const done = need.filter(r => !E.missing(r) && r.g && r.h).length;
    const pct = need.length ? Math.round(done / need.length * 100) : 0;
    return html`<div class="att-card"><div class="att-card-h"><h3>서류 처리 진행</h3></div>
      <div class="att-meter">
        <div class="att-meter-top"><b>서류 제출</b>${D.complete ? html`<span>${done + '/' + need.length + '줄'}</span>` : html`<${Chip} tone="muted">${T.NOT_READ}</${Chip}>`}</div>
        <div class="att-meter-track" role="progressbar" aria-valuenow=${done} aria-valuemax=${need.length} aria-label="서류 제출"><div class="att-meter-fill" style=${'width:' + pct + '%'}></div></div>
        <div class="att-meter-foot">${P.short + ' 기준'}</div>
      </div></div>`;
  }

  // Students with at least one 미인정 in the chosen period, most first (D28).
  function MiStudentsCard(p) {
    const ctx = p.ctx, S = ctx.S, D = ctx.D, by = new Map();
    p.rows.filter(r => r.cat === '미인정').forEach(r => {
      const key = r.studentId || r.label, e = by.get(key) || { key, label: r.label, n: r.n, count: 0 };
      e.count += 1;
      by.set(key, e);
    });
    const list = Array.from(by.values()).sort((a, b) => b.count - a.count || a.n - b.n);
    const shown = S.miAll ? list : list.slice(0, MI_LIST_LIMIT);
    return html`<div class="att-card att-micard"><div class="att-card-h"><h3>미인정 많은 학생</h3>${D.complete ? null : html`<${Chip} tone="muted">${T.NOT_READ}</${Chip}>`}</div>
      ${shown.length ? html`<div class="att-milist">${shown.map(e => html`<div key=${e.key}><span class="att-nm">${e.label}</span><span class="att-v">${e.count + '회'}</span></div>`)}</div>`
        : D.complete ? html`<div class="att-faint att-small">조건에 맞는 출결이 없어요.</div>` : null}
      ${list.length > shown.length ? html`<div class="att-more-in"><button type="button" class="att-link" onClick=${() => ctx.set({ miAll: true })}>${'나머지 ' + (list.length - shown.length) + '명 더 보기'}</button></div>` : null}</div>`;
  }

  /* ---------- 휴일·학사일정 ---------- */
  const HOL_COLS = { d: { type: 'date', get: x => x.d }, name: { type: 'text', get: x => x.name }, type: { type: 'order', order: HOL_KINDS, get: x => x.type },
    status: { type: 'text', get: x => x.status }, note: { type: 'text', get: x => x.note }, source: { type: 'text', get: x => x.source } };
  function HolidaysTab(p) {
    const ctx = p.ctx, S = ctx.S, D = ctx.D;
    const [order, setOrder] = useState(null);   // TABLE-SORT-01: null is the calendar's own order (by date, the earliest first)
    // LIST-PAGE-02: ten days a page; the page is kept for the year, the 구분 and the search it was turned in.
    const [turned, setTurned] = useState(null);
    if (!D) return html`<p class="att-faint fill-center">읽는 중…</p>`;
    const hs = S.holiday, ro = ctx.roWhy();
    // SETUP-WIN-01 (owner 2026-12-08 「휴일 학사 일정 2026~2030 미리 … 세그먼트 버튼으로 해」): the year buttons show
    // 2026-2030 ahead of time, plus the school year's own years when they fall outside. The warning lines below still
    // count only the school year's years (holidaysMissing), so an empty later year is not a problem to fix now.
    const years = Array.from(new Set(holidayYears(D).concat(HOLIDAY_SHOWN_YEARS))).sort((a, b) => a - b);
    const year = hs.year && years.indexOf(Number(hs.year)) >= 0 ? Number(hs.year) : (D.cal.inYear ? Number(D.today.slice(0, 4)) : D.cal.sy);
    const q = hs.q.trim();
    const list = TSort.rows(D.holidays.filter(x => x.d.slice(0, 4) === String(year) && (!hs.kind || x.type === hs.kind) && (!q || (x.name + x.d + md(x.d)).indexOf(q) >= 0)), HOL_COLS, order);
    const need = holidaysMissing(D);
    const pageKey = year + '|' + hs.kind + '|' + q, pages = Math.ceil(list.length / PAGE_ROWS);
    const page = Math.min(turned && turned.key === pageKey ? turned.page : 0, Math.max(0, pages - 1));
    return html`
      <${NoticeSlot} ctx=${ctx} />
      <div class="att-pbar" style="margin-top:0">
        <${WheelRow} cls="att-wheel-sm" label="연도" items=${years.map(y => ({ key: y, text: y + '년', on: year === y, pick: () => ctx.setIn('holiday', { year: y }) }))} />
        <${FilterSelect} label="구분" value=${hs.kind} onChange=${val => ctx.setIn('holiday', { kind: val })} options=${[['', '전체']].concat(HOL_KINDS.map(k => [k, k]))} />
        <input class="att-search" type="search" placeholder="명칭·날짜 검색" aria-label="명칭·날짜 검색" value=${hs.q} onInput=${ev => ctx.setIn('holiday', { q: ev.target.value })} />
        <span class="att-spacer"></span>
        <${Btn} ctx=${ctx} cls="att-btn-tonal att-btn-sm" why=${ro} onClick=${() => ctx.openHolidayAdd(year)}>휴일 추가</${Btn}>
      </div>
      ${need.map(y => html`<div class="att-notice att-warn att-nrow att-gap" key=${y}><span class="att-notice-tx">${y + '년 휴일이 없어 ' + y + '년 날짜의 AI 출결 입력이 멈춰요.'}</span><${Btn} ctx=${ctx} cls="att-btn-quiet att-btn-sm" why=${ro} onClick=${() => ctx.openHolidayAdd(y)}>${y + '년 휴일 추가'}</${Btn}></div>`)}
      <div class="att-tblock"><table class="att-rt" aria-label="휴일·학사일정">
        <colgroup><col style="width:96px" /><col /><col style="width:100px" /><col style="width:90px" /><col style="width:110px" /><col style="width:80px" /><col style="width:140px" /></colgroup>
        <thead><tr>${[['d', '날짜(요일)'], ['name', '명칭'], ['type', '구분'], ['status', '상태'], ['note', '비고'], ['source', '출처']].map(c => html`<${TSort.Head} key=${c[0]} sort=${order} k=${c[0]} label=${c[1]} cols=${HOL_COLS} set=${next => { setOrder(next); setTurned(null); }} />`)}<th><span class="att-sr">작업</span></th></tr></thead>
        <tbody>${list.length ? list.slice(page * PAGE_ROWS, (page + 1) * PAGE_ROWS).map(x => html`<tr key=${x.d}><td><span class="att-dt">${mdw(x.d)}</span></td><td class="att-whyc"><b title=${x.name}>${x.name}</b></td><td>${x.type}</td><td class="att-whyc"><span class="att-why" title=${x.status}>${x.status || '—'}</span></td><td class="att-whyc"><span class="att-why" title=${x.note}>${x.note || '—'}</span></td>
          <td>${SAFE_URL.test(x.source) ? html`<button type="button" class="att-link" onClick=${() => ctx.link({ kind: 'external', url: x.source })}>바로가기</button>` : html`<span class="att-why att-subtle" title=${x.source}>${x.source || '—'}</span>`}</td>
          <td class="att-acts"><span class="att-actions">
            <${Btn} ctx=${ctx} cls="att-btn-quiet att-btn-sm" why=${holidayWhy(ctx, x)} onClick=${() => ctx.openDialog({ kind: 'hol', orig: x.d, v: Object.assign({}, x) })}>수정</${Btn}>
            <${Btn} ctx=${ctx} cls="att-btn-quiet att-btn-sm att-btn-danger" why=${holidayWhy(ctx, x)} onClick=${() => ctx.openDialog({ kind: 'hdel', k: x.d })}>삭제</${Btn}></span></td></tr>`)
          : html`<tr><td class="att-empty" colspan="7">${year + '년 휴일이 없어요.'}</td></tr>`}</tbody></table>
        <${Pager} label="휴일·학사일정 쪽" arrows=${true} many=${true} page=${page} pages=${pages} set=${n => setTurned({ key: pageKey, page: n })} /></div>`;
  }
  function holidayWhy(ctx, x) {
    const ro = ctx.roWhy();
    if (ro) return ro;
    return ctx.S.locks['hol:' + x.d] ? { text: T.LOST_WRITE } : null;
  }

  /* ---------- dialogs ---------- */
  function DialogHost(p) {
    const ctx = p.ctx, S = ctx.S, d = S.dialog;
    useEffect(() => {
      const box = ctx.dialogBox.current;
      if (!box) return;
      const first = box.querySelector('[data-autofocus]') || box.querySelector('input,select,textarea,button');
      if (first) first.focus();
    }, [d.seq]);
    const onBackdrop = ev => { if (ev.target === ev.currentTarget) ctx.closeDialog(); };
    const Comp = { docs: DocsDialog, plus: PlusDialog, move: MoveDialog, aiedit: AiEditDialog, del: DeleteDialog, period: PeriodDialog, hol: HolidayDialog, hdel: HolidayDeleteDialog, tasklist: TaskListDialog, tasks: TasksDialog, reports: ReportsDialog, closeq: CloseQueueDialog,
      'effect-decide': EffectDecisionDialog, 'link-show': LinkShowDialog, 'link-renew': LinkRenewDialog, 'report-edit': ReportEditDialog,
      rollover: RolloverDialog, rostercopy: RosterCopyDialog, neis: NeisDialog, intro: IntroDialog, airesult: AiResultDialog, mkresult: MakeResultDialog, ...(FAMILY ? FAMILY.dialogs : {}) }[d.kind];
    return html`<div class="att-dlg-ov" onClick=${onBackdrop}>
      <div class=${'att-dlg' + (d.kind === 'neis' ? ' att-dlg-wide' : FAMILY && FAMILY.wide.has(d.kind) ? ' att-dlg-nc' : d.kind === 'move' ? ' att-dlg-sm' : d.kind === 'plus' ? ' att-dlg-plus' : '')} role="dialog" aria-modal="true" aria-labelledby="att-dlg-title" ref=${ctx.dialogBox} onInput=${ctx.markDirty} onChange=${ctx.markDirty}>
        <${Boundary}><${Comp} key=${d.seq} ctx=${ctx} d=${d} /></${Boundary}>
      </div></div>`;
  }
  function DlgNotice(p) {
    const n = p.ctx.S.dlgNotice;
    if (!n) return null;
    return html`<div class=${'att-notice att-dlg-note att-' + (n.tone || 'warn')} role="status">${n.text}${n.fix ? ' ' : null}<${FixBtn} fix=${n.fix} /></div>`;
  }
  const Foot = p => html`<div class="att-ov-foot">${p.children}</div>`;
  const CancelBtn = p => html`<button type="button" class=${'att-btn-quiet' + (p.cls || '')} data-cancel="1" data-autofocus=${p.noFocus ? null : '1'} disabled=${p.busy ? true : null} onClick=${p.ctx.closeDialog}>${p.label || '취소'}</button>`;
  const opt = (value, label, cur) => html`<option value=${value} selected=${value === cur}>${label}</option>`;
  function DocsDialog(p) {
    const ctx = p.ctx, D = ctx.D, rows = p.d.ids.map(id => D.rowById.get(id)).filter(r => r && !r.deletedAt);
    const preset = v => (DOC_BULK.indexOf(v) >= 0 ? v : '그대로');
    const [g, setG] = useState(preset(p.d.g)), [hh, setH] = useState(preset(p.d.h));
    const [running, setRunning] = useState(false);
    const val = (v, cur) => (v === '그대로' ? cur : v === '(비움)' ? '' : v);
    const changed = g !== '그대로' || hh !== '그대로';
    const why = ctx.roWhy() || (rows.some(r => ctx.lockedRow(r.id)) ? { text: T.LOST_WRITE } : null) || (running ? { text: '저장하는 중이에요.', tone: 'muted' } : null) || (changed ? null : { text: '신고서나 첨부 가운데 하나를 바꿔 주세요.', tone: 'muted' });
    const sel = (value, on) => html`<select class="att-fsel" value=${value} onChange=${ev => on(ev.target.value)}>${DOC_BULK.map(x => opt(x, x, value))}</select>`;
    // DOC-BULK-COLS-01 (owner 2026-12-01): three columns. A value that stays is shown once in grey; a value that
    // changes reads "지금 → 새 값" with the new value bold. "미제출 → 미제출" is never shown.
    const docCell = (cur, choice) => {
      const next = val(choice, cur);
      return next === cur ? html`<span class="att-docs-v att-docs-same">${cur || '비움'}</span>`
        : html`<span class="att-docs-v">${(cur || '비움') + ' → '}<b>${next || '비움'}</b></span>`;
    };
    const save = async () => {
      setRunning(true);
      ctx.set({ dialogBusy: true, dlgNotice: null });
      let closing = false;
      try {
        const body = { action: 'status', rows: rows.map(r => ({ recordId: r.id, version: r.version })) };
        if (g !== '그대로') body.reportStatus = val(g, '');
        if (hh !== '그대로') body.attachmentStatus = val(hh, '');
        const ids = rows.map(r => r.id);
        const out = await ctx.runWrite({ route: ATT, body, lockKey: 'rows:' + ids.join(','), rowIds: ids });
        if (out.kind === 'ok') {
          closing = true;
          const fields = { reminder: null };
          if (body.reportStatus !== undefined) fields.reportStatus = body.reportStatus;
          if (body.attachmentStatus !== undefined) fields.attachmentStatus = body.attachmentStatus;
          ctx.patchRows(out.body.rows, fields);
          ctx.set({ dialogBusy: false, sel: new Set(), anchor: null });
          ctx.closeDialogNow();
          ctx.toast(rows.length + '줄의 서류 상태를 바꿨어요.');
          ctx.flash(ids);
          ctx.read();
        } else {
          ctx.set({ dlgNotice: ctx.whyOf(out) });
        }
      } finally {
        if (!closing) { ctx.set({ dialogBusy: false }); setRunning(false); }
      }
    };
    return html`<h4 id="att-dlg-title">${p.d.title || ((p.d.from === 'missing' ? '미제출 ' : '선택한 ') + rows.length + '줄의 서류 상태를 바꿀까요?')}</h4><${DlgNotice} ctx=${ctx} />
      <div class="att-docs att-mt">
        <div class="att-docs-head"><span class="att-docs-h">학생</span><label class="att-fl">신고서 ${sel(g, setG)}</label><label class="att-fl">첨부 ${sel(hh, setH)}</label></div>
        <div class="att-ov-list att-docs-list" role="list">${rows.map(r => html`<div key=${r.id} class="att-docs-row" role="listitem">
          <span class="att-docs-who"><b>${r.label}</b>${' · ' + dlab(r) + ' · ' + r.kind}</span>${docCell(r.g, g)}${docCell(r.h, hh)}</div>`)}</div>
      </div>
      <${Foot}><${CancelBtn} ctx=${ctx} busy=${running} /><${Btn} ctx=${ctx} cls="att-btn" why=${why} onClick=${save}>${running ? '바꾸는 중…' : rows.length + '줄 바꾸기'}</${Btn}></${Foot}>`;
  }

  /* SHEET-PLUS-01 (owner 2026-12-11): choices in a popup are one row of buttons with the month strip's look: the chosen
     one light blue (.att-seg .att-on), every button of the row the same width. Full dark blue stays for 저장·바꾸기. */
  function Pick(p) {
    return html`<span class="att-seg att-pick" role="group" aria-label=${p.label}>${p.options.map(o => {
      const on = p.on(o[0]);
      return html`<button type="button" key=${o[0]} class=${on ? 'att-on' : ''} aria-pressed=${on ? 'true' : 'false'} onClick=${() => p.pick(o[0])}>${o[1]}</button>`;
    })}</span>`;
  }
  /* DATE-FIELD-01 (owner 2026-12-12): no green 「→ 11월 26일(목)」 line beside the field. Enter or leaving the field writes
     the read date into the field itself as 「12월 12일(토)」 (with the year when the bare month and day would read as
     another year); a date that cannot be read stays as typed and says so only after the field is left. */
  const longDate = (date, ym, cal) => {
    const short = monOf(date) + '월 ' + Number(date.slice(8, 10)) + '일(' + WD[dow(date)] + ')';
    return parseDateInput(short, ym, cal) === date ? short : date.slice(0, 4) + '년 ' + short;
  };
  function PlusDate(p) {
    const ctx = p.ctx, text = String(p.value || ''), date = text.trim() ? parseDateInput(text, p.ym, ctx.D.cal) : '';
    const [focused, setFocused] = useState(false);
    const tidy = () => { if (!date) return false; const t = longDate(date, p.ym, ctx.D.cal); if (t === text) return false; p.onValue(t); return true; };
    return html`<span class="att-plus-date"><span class="att-date-field att-form-date"><input value=${text} aria-label=${p.label} placeholder=${p.placeholder || null} autocomplete="off"
        class=${text.trim() && !date && !focused ? 'att-cell-warn' : ''}
        onInput=${ev => p.onValue(ev.target.value)} onFocus=${() => setFocused(true)} onBlur=${() => { setFocused(false); tidy(); }}
        onKeyDown=${ev => { if (ev.key === 'Enter' && !ev.isComposing && tidy()) { ev.preventDefault(); ev.stopPropagation(); } }} data-autofocus=${p.autofocus ? '1' : null} />
      <${DatePicker} ctx=${ctx} label=${p.label} date=${date} onPick=${d => p.onValue(longDate(d, p.ym, ctx.D.cal))} /></span>
      ${text.trim() && !date && !focused ? html`<span class="att-date-bad">날짜를 읽지 못했어요</span>` : null}</span>`;
  }
  const PERIOD_KINDS_SET = new Set(['지각함', '조퇴함', '결과함']);
  const periodLabel = x => (/^\d교시$/.test(x) ? x.slice(0, 1) : x);
  /* SHEET-PLUS-01: [+] 「출결 입력」. One create per school day (per period for 결과) through the sheet's own write
     (action 'create', one requestId each, runWrite). A write with no answer locks its row of work and stops the rest:
     nothing is sent again until ↻ replays that same request (C7). A day already written in this popup is not sent again. */
  const PLUS_KEPT = '은 이미 처음 내용으로 입력했어요. 바뀐 내용으로 넣을 날만 시작 날짜와 종료 날짜에 적어 주세요.';
  const PLUS_NOT_SENT = '은 아직 보내지 않았어요.';
  function PlusDialog(p) {
    const ctx = p.ctx, D = ctx.D, S = ctx.S, ym = S.rec.ym;
    const [f, setF] = useState(() => plusDefaults(D, S.rec));
    const [running, setRunning] = useState(false);
    // done: the days this popup already wrote (or found already there), each with the form it was written with.
    // busy: set at once on a press, so a second press in the same moment sends nothing (one press, one request; C7).
    const done = useRef(new Map()), busy = useRef(false);
    const put = patch => { if (ctx.S.dlgNotice && !busy.current) ctx.set({ dlgNotice: null }); setF(old => Object.assign({}, old, patch)); };
    const plan = plusPlan(f, D, ym);
    const roster = D.students.filter(x => x.status === '재적');
    const found = String(f.studentText).trim() ? findStudents(D, f.studentText) : [];
    const why = ctx.roWhy() || (plusLocked(S) ? { text: T.LOST_WRITE } : null) || (running ? { text: '저장하는 중이에요.', tone: 'muted' } : null);
    const calm = () => { if (ctx.S.dlgNotice && !busy.current) ctx.set({ dlgNotice: null }); };
    const pickKind = k => calm() || setF(old => Object.assign({}, old, { kind: k, periods: k === '결과함' ? old.periods : old.periods.slice(0, 1) }));
    const togglePeriod = v => calm() || setF(old => {
      const many = old.kind === '결과함', has = old.periods.indexOf(v) >= 0;
      return Object.assign({}, old, { periods: many ? (has ? old.periods.filter(x => x !== v) : old.periods.concat(v)) : has ? [] : [v] });
    });
    const save = async () => {
      if (running || busy.current) return;
      if (plan.why) { ctx.set({ dlgNotice: { text: plan.why } }); return; }
      const st = plan.student, made = [];
      const sig = [f.kind, f.cat, String(f.reason).trim(), f.g, f.h].join('|');
      // A day already written keeps the form it was written with. If the form changed since, say which days keep the
      // earlier content instead of quietly mixing two versions in one entry.
      const kept = plan.items.filter(it => { const was = done.current.get('plus:' + st.id + ':' + it.date + ':' + it.period); return was !== undefined && was !== sig; });
      if (kept.length) {
        const days = Array.from(new Set(kept.map(it => mdw(it.date))));
        ctx.set({ dlgNotice: { text: days.join(', ') + PLUS_KEPT } });
        return;
      }
      busy.current = true;
      setRunning(true);
      ctx.set({ dialogBusy: true, dlgNotice: null });
      let dup = 0, stop = null, stopAt = -1, closing = false;
      try {
        for (let i = 0; i < plan.items.length; i += 1) {
          const it = plan.items[i];
          const key = 'plus:' + st.id + ':' + it.date + ':' + it.period;
          if (done.current.has(key)) continue;
          const body = { action: 'create', date: it.date, studentId: st.id, category: f.cat, kind: f.kind, reason: String(f.reason).trim(), period: it.period, reportStatus: f.g, attachmentStatus: f.h };
          const out = await ctx.runWrite({ route: ATT, body, lockKey: key, rowIds: [] });
          if (out.forgotten) return;
          if (out.kind === 'ok') { done.current.set(key, sig); made.push({ body, row: (out.body.rows || [])[0] || {} }); continue; }
          if (out.kind === 'refused' && out.code === 'ATTENDANCE_DUPLICATE') { done.current.set(key, sig); dup += 1; continue; }
          stop = ctx.whyOf(out);
          stopAt = i;
          break;
        }
        if (made.length) {
          const docs = made.map(x => ({ id: x.row.recordId, version: x.row.version, date: x.body.date, month: monOf(x.body.date) + '월', studentId: st.id, studentLabel: st.raw,
            category: x.body.category, kind: x.body.kind, reason: x.body.reason, period: x.body.period, reportStatus: x.body.reportStatus, attachmentStatus: x.body.attachmentStatus,
            reminder: null, aiInputId: null, reportDocId: null, source: 'manual', raw: null, needsReview: false, updatedAt: new Date().toISOString(), deletedAt: null })).filter(x => x.id);
          const ids = new Set(docs.map(x => x.id));
          ctx.patchSnap(snap => Object.assign({}, snap, { attendance: (snap.attendance || []).filter(r => !ids.has(r.id)).concat(docs) }));
          ctx.flash(Array.from(ids));
        }
        if (stop) {
          // The days after the stop were not sent at all; name them, so the teacher knows what is still missing (C11).
          const left = Array.from(new Set(plan.items.slice(stopAt + 1).filter(it => !done.current.has('plus:' + st.id + ':' + it.date + ':' + it.period)).map(it => mdw(it.date))));
          const tail = left.length ? ' ' + left.join(', ') + PLUS_NOT_SENT : '';
          ctx.set({ dlgNotice: made.length || tail ? { text: (made.length ? made.length + '줄은 입력했어요. ' : '') + stop.text + tail, fix: stop.fix } : stop });
          return;
        }
        if (!made.length) { ctx.set({ dlgNotice: { text: T.DUPLICATE } }); return; }
        closing = true;
        ctx.set({ dialogBusy: false });
        ctx.closeDialogNow();
        const other = made.map(x => x.body.date.slice(0, 7)).find(m => m !== ctx.S.rec.ym);
        ctx.toast(made.length + '줄을 입력했어요.' + (dup ? ' ' + dup + '줄은 이미 있어서 그대로 두었어요.' : '') + (other ? ' ' + monOf(other + '-01') + '월 표에 있어요.' : ''));
        ctx.read();
      } finally {
        busy.current = false;
        if (!closing) { ctx.set({ dialogBusy: false }); setRunning(false); }
      }
    };
    const showPeriods = PERIOD_KINDS_SET.has(f.kind);
    const studentNote = !String(f.studentText).trim() ? null : plan.student ? null
      : html`<span class="att-date-bad">${found.length > 1 ? '여러 학생이 맞아요. 번호까지 적어 주세요.' : '명단에서 찾지 못했어요'}</span>`;
    return html`<h4 id="att-dlg-title">출결 입력</h4><${DlgNotice} ctx=${ctx} />
      <div class="att-plus-grid">
        <span class="att-plus-l">학생</span><span class="att-plus-v"><input class="att-plus-in" list="att-plus-roster" value=${f.studentText} placeholder="번호나 이름" aria-label="학생" autocomplete="off" data-autofocus="1"
          onInput=${ev => put({ studentText: ev.target.value })} />
          <datalist id="att-plus-roster">${roster.map(x => html`<option key=${x.id} value=${x.label}></option>`)}</datalist>${studentNote}</span>
        <span class="att-plus-l">시작 날짜</span><span class="att-plus-v"><${PlusDate} ctx=${ctx} label="시작 날짜" value=${f.start} ym=${ym} onValue=${v => put({ start: v })} /></span>
        <span class="att-plus-l">종료 날짜</span><span class="att-plus-v"><${PlusDate} ctx=${ctx} label="종료 날짜" value=${f.end} ym=${plan.start ? plan.start.slice(0, 7) : ym} placeholder="비우면 하루만" onValue=${v => put({ end: v })} /></span>
        <span class="att-plus-l">종류</span><span class="att-plus-v"><${Pick} label="종류" options=${KINDS.map(k => [k, kindWord(k)])} on=${k => f.kind === k} pick=${pickKind} /></span>
        <span class="att-plus-l">구분</span><span class="att-plus-v"><${Pick} label="구분" options=${CATS.map(c => [c, c])} on=${c => f.cat === c} pick=${c => put({ cat: c })} /></span>
        ${showPeriods ? html`<span class="att-plus-l">교시</span><span class="att-plus-v"><${Pick} label="교시" options=${PERIODS.filter(Boolean).map(x => [x, periodLabel(x)])} on=${x => f.periods.indexOf(x) >= 0} pick=${togglePeriod} />
          <span class="att-faint att-plus-hint">${f.kind === '결과함' ? '빠진 교시를 모두 골라 주세요.' : '교시를 하나 골라 주세요.'}</span></span>` : null}
        <span class="att-plus-l">사유</span><span class="att-plus-v"><input class="att-plus-in" type="text" maxlength="200" value=${f.reason} aria-label="사유" onInput=${ev => put({ reason: ev.target.value })} /></span>
        <span class="att-plus-l">서류</span><span class="att-plus-v att-plus-docs">
          <${Pick} label="신고서" options=${[['제출', '신고서 제출'], ['미제출', '신고서 미제출']]} on=${v => f.g === v} pick=${v => put({ g: v })} />
          <${Pick} label="첨부 증빙 서류" options=${[['제출', '첨부 증빙 서류 제출'], ['미제출', '첨부 증빙 서류 미제출']]} on=${v => f.h === v} pick=${v => put({ h: v })} /></span>
      </div>
      ${plan.dates.length && plan.items.length ? html`<p class="att-faint att-plus-sum">${(plan.student ? plan.student.label + ' · ' : '') + plan.dates.map(mdw).join(', ') + ' · ' + plan.items.length + '줄'}</p>` : null}
      <${Foot}><${CancelBtn} ctx=${ctx} busy=${running} noFocus /><${Btn} ctx=${ctx} cls="att-btn" primary=${true} why=${why} onClick=${save}>${running ? '저장하는 중…' : '저장'}</${Btn}></${Foot}>`;
  }

  /* MOVE-CAL-01 (owner 2026-12-12): 「날짜 바꾸기…」 opens a month calendar at once. No typing and no choice of method:
     a click picks the day, and [바꾸기] moves every chosen row to that one day. Days outside the school year cannot be
     picked; weekends and holidays are faint; each row's present date has a ring. One versioned 'edits' write, all rows or
     none; an unknown answer locks the rows until ↻ (C7). */
  function MonthCal(p) {
    const D = p.D, ym = p.ym, y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)), last = lastDayOf(y, m);
    const first = dow(ym + '-01'), off = p.off, cells = [];
    for (let i = 0; i < first; i++) cells.push(null);
    for (let d = 1; d <= last; d++) cells.push(ym + '-' + pad(d));
    const prev = monOf(ym + '-01') === 1 ? (y - 1) + '-12' : y + '-' + pad(m - 1), next = m === 12 ? (y + 1) + '-01' : y + '-' + pad(m + 1);
    const canPrev = prev + '-' + pad(lastDayOf(Number(prev.slice(0, 4)), Number(prev.slice(5, 7)))) >= D.cal.start, canNext = next + '-01' <= D.cal.end;
    return html`<div class="att-cal">
      <div class="att-cal-head"><button type="button" class="att-cal-nav" aria-label="이전 달" disabled=${!canPrev} onClick=${() => p.onYm(prev)}>‹</button>
        <strong>${y + '년 ' + m + '월'}</strong>
        <button type="button" class="att-cal-nav" aria-label="다음 달" disabled=${!canNext} onClick=${() => p.onYm(next)}>›</button></div>
      <div class="att-cal-grid" role="grid" aria-label=${y + '년 ' + m + '월'}>
        ${WD.map((w, i) => html`<span key=${'w' + i} class=${'att-cal-wd' + (i === 0 || i === 6 ? ' att-cal-rest' : '')}>${w}</span>`)}
        ${cells.map((d, i) => (!d ? html`<span key=${'e' + i}></span>`
          : html`<button type="button" key=${d} disabled=${!dateInYear(d, D)} aria-pressed=${p.value === d ? 'true' : 'false'} aria-label=${mdw(d)}
              class=${'att-cal-day' + (p.value === d ? ' att-on' : '') + (p.from.has(d) ? ' att-cal-from' : '') + (d === D.today ? ' att-cal-today' : '') + (!isSchoolDay(d, off) ? ' att-cal-rest' : '')}
              onClick=${() => p.onPick(d)}>${Number(d.slice(8, 10))}</button>`))}
      </div></div>`;
  }
  function MoveDialog(p) {
    const ctx = p.ctx, D = ctx.D, S = ctx.S;
    const rows = p.d.ids.map(id => D.rowById.get(id)).filter(r => r && !r.deletedAt && r.date).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.n - b.n));
    const [to, setTo0] = useState('');
    const [ym, setYm] = useState(() => (rows.length ? rows[0].date.slice(0, 7) : S.rec.ym));
    const [running, setRunning] = useState(false);
    const busy = useRef(false);
    const off = useMemo(() => new Set(D.holidays.map(x => x.d)), [D]);
    const from = useMemo(() => new Set(rows.map(r => r.date)), [rows.map(r => r.date).join()]);
    // A new pick clears an earlier refusal line, so the dialog never shows a reason about an old choice.
    const setTo = v => { if (ctx.S.dlgNotice) ctx.set({ dlgNotice: null }); setTo0(v); };
    const changes = to ? rows.filter(r => r.date !== to).map(r => ({ r, to })) : [];
    let bad = '';
    if (!rows.length) bad = '선택한 줄에는 날짜를 바꿀 줄이 없어요.';
    else if (!to) bad = '날짜를 골라 주세요.';
    else if (!changes.length) bad = '바뀌는 날짜가 없어요.';
    const why = ctx.roWhy() || (rows.some(r => ctx.lockedRow(r.id)) ? { text: T.LOST_WRITE } : null) || (running ? { text: '저장하는 중이에요.', tone: 'muted' } : null)
      || (bad ? hint(bad) : null);
    const save = async () => {
      if (running || busy.current || bad) return;
      busy.current = true;
      setRunning(true);
      ctx.set({ dialogBusy: true, dlgNotice: null });
      let closing = false;
      try {
        const ids = changes.map(x => x.r.id);
        const body = { action: 'edits', rows: changes.map(x => ({ recordId: x.r.id, version: x.r.version, changes: { date: x.to } })) };
        const out = await ctx.runWrite({ route: ATT, body, lockKey: 'rows:' + ids.join(','), rowIds: ids });
        if (out.forgotten) return;
        if (out.kind !== 'ok') { ctx.set({ dlgNotice: ctx.whyOf(out) }); return; }
        const ver = new Map((out.body.rows || []).map(x => [x.recordId, x.version]));
        ctx.patchSnap(snap => Object.assign({}, snap, { attendance: (snap.attendance || []).map(r => (ids.indexOf(r.id) < 0 ? r
          : Object.assign({}, r, { date: to, month: monOf(to) + '월', reminder: r.reminder && r.reminder.state === '발송중' ? r.reminder : null }, Number.isInteger(ver.get(r.id)) ? { version: ver.get(r.id) } : {}))) }));
        closing = true;
        ctx.set({ dialogBusy: false, sel: new Set(), anchor: null });
        ctx.closeDialogNow();
        ctx.toast(to.slice(0, 7) !== ctx.S.rec.ym ? monOf(to) + '월 ' + Number(to.slice(8, 10)) + '일로 옮겼어요. ' + monOf(to) + '월 표에 있어요.' : changes.length + '줄의 날짜를 바꿨어요.');
        ctx.flash(ids);
        ctx.read();
      } finally {
        busy.current = false;
        if (!closing) { ctx.set({ dialogBusy: false }); setRunning(false); }
      }
    };
    return html`<h4 id="att-dlg-title">${'날짜 바꾸기 — ' + rows.length + '줄'}</h4><${DlgNotice} ctx=${ctx} />
      <${MonthCal} D=${D} ym=${ym} onYm=${setYm} value=${to} onPick=${setTo} from=${from} off=${off} />
      <${Foot}><${CancelBtn} ctx=${ctx} busy=${running} noFocus /><${Btn} ctx=${ctx} cls="att-btn" primary=${true} why=${why} onClick=${save}>${running ? '바꾸는 중…' : '바꾸기'}</${Btn}></${Foot}>`;
  }

  // AI-ATT-EDIT-02 (owner 2026-12-03): the rows the AI picked for a correction sentence, each with its changes
  // (지금 → 새 값). Nothing is written until [바꾸기]; that press is one versioned 'edits' write, all rows or none.
  // A row changed since the AI saw it stops the press: the sentence is entered again rather than guessed (C7).
  function AiEditDialog(p) {
    const ctx = p.ctx, D = ctx.D;
    const items = (p.d.rows || []).map(x => ({ x, r: D.rowById.get(x.recordId) }));
    const live = items.filter(i => i.r && !i.r.deletedAt && i.r.version === i.x.version);
    const [running, setRunning] = useState(false);
    const value = (field, v) => (!v ? '비움' : field === 'date' ? mdw(v) : field === 'studentLabel' ? spaceLabel(v) : v);
    const why = ctx.roWhy() || (live.length !== items.length ? { text: '그사이 바뀐 줄이 있어 바꾸지 않아요. 표를 확인한 뒤 문장을 다시 입력해 주세요.' } : null)
      || (live.some(i => ctx.lockedRow(i.r.id)) ? { text: T.LOST_WRITE } : null) || (running ? { text: '저장하는 중이에요.', tone: 'muted' } : null);
    const save = async () => {
      setRunning(true);
      ctx.set({ dialogBusy: true, dlgNotice: null });
      let closing = false;
      try {
        const body = { action: 'edits', rows: live.map(i => ({ recordId: i.x.recordId, version: i.x.version, changes: i.x.edit })) };
        const ids = live.map(i => i.x.recordId);
        const out = await ctx.runWrite({ route: ATT, body, lockKey: 'rows:' + ids.join(','), rowIds: ids });
        if (out.kind === 'ok') {
          closing = true;
          ctx.set({ dialogBusy: false });
          ctx.closeDialogNow();
          ctx.dismissAi(p.d.entryId);
          ctx.toast(ids.length + '줄을 고쳤어요.');
          ctx.flash(ids);
          ctx.read();
        } else {
          ctx.set({ dlgNotice: ctx.whyOf(out) });
        }
      } finally {
        if (!closing) { ctx.set({ dialogBusy: false }); setRunning(false); }
      }
    };
    return html`<h4 id="att-dlg-title">${(p.d.span ? p.d.span + ' 출결 기록에서 ' : '') + items.length + '줄을 바꿀까요?'}</h4><${DlgNotice} ctx=${ctx} />
      <p class="att-subtle">AI가 문장에 맞춰 고른 줄이에요. 아직 아무것도 바꾸지 않았어요.</p>
      <div class="att-ov-list att-mt" role="list">${items.map(i => html`<div key=${i.x.recordId} role="listitem">
        <b>${spaceLabel(i.x.studentLabel || (i.r && i.r.label) || '')}</b>${' · ' + (i.x.date ? mdw(i.x.date) : '') + (i.x.kind ? ' · ' + i.x.kind : '')}
        ${(i.x.changes || []).map(c => html`<div class="att-rec">${(CHANGE_LABEL[c.field] || c.field) + ' ' + value(c.field, c.from) + ' → '}<b>${value(c.field, c.to)}</b></div>`)}</div>`)}</div>
      <${Foot}><${CancelBtn} ctx=${ctx} busy=${running} /><${Btn} ctx=${ctx} cls="att-btn" why=${why} onClick=${save}>${running ? '바꾸는 중…' : '바꾸기'}</${Btn}></${Foot}>`;
  }

  /* MENU-SCREEN-POPUP-01 (owner 2026-12-18 「좌측 메뉴를 눌렀을 때 무조건 팝업이 아니고, 그냥 메인 창에 뜨는 거고, 그 메인 창에서
     무언가를 눌렀을 때 결과는 무조건 팝업인 거야.」): what a sentence of [AI로 입력] did. One block a sentence: the sentence in grey,
     then what the line under the box said (입력함 and the rows entered, or why nothing was entered, with its button and
     [다시 입력]). [닫기] is the one dark-blue button. Closing takes these sentences out of the queue (dismissAi); a result
     that comes while it is open joins it (offerAiResults). The words are the ones the line under the box had. */
  function AiResultDialog(p) {
    const ctx = p.ctx, items = p.d.items || [];
    const shown = useRef([]);
    shown.current = items.map(e => e.id);
    useEffect(() => () => shown.current.forEach(id => ctx.dismissAi(id)), []);
    // The box is behind the popup: the popup closes first, then the sentence goes back into the box.
    const again = e => { ctx.closeDialogNow(); setTimeout(() => ctx.putBackAi(e), 0); };
    const fixed = f => () => { ctx.closeDialogNow(); f.run(); };
    const acts = e => (e.fix || e.retry ? html`<div class="att-air-acts">${e.fix ? html`<button type="button" class="att-btn-quiet att-btn-sm" onClick=${fixed(e.fix)}>${e.fix.label}</button>` : null}${e.retry ? html`<button type="button" class="att-btn-quiet att-btn-sm" onClick=${() => again(e)}>다시 입력</button>` : null}</div>` : null);
    const what = e => (e.state === 'applied' ? html`<div class="att-resl"><${Chip} tone="ok">입력함</${Chip}><span class="att-resl-tx">${e.head}${e.lines.map(line => html`<div class="att-rec">${line}</div>`)}</span></div>`
      : e.state === 'blocked' ? html`<div class="att-notice att-warn att-air-note">${e.msg}</div>`
      : e.state === 'not-entered' ? html`<div class="att-resl"><${Chip} tone="muted">${T.NOT_ENTERED}</${Chip}></div>`
      : e.state === 'unavailable' ? html`<div class="att-resl"><${Chip} tone="muted">${e.msg}</${Chip}></div>`
      : html`<div class="att-resl"><${Chip} tone="warn">확인 필요</${Chip}><span class="att-resl-tx">${e.msg}</span></div>`);
    return html`<h4 id="att-dlg-title">AI로 입력</h4><${DlgNotice} ctx=${ctx} />
      <div class="att-ov-list att-air-list" role="list">${items.map(e => html`<div key=${e.id} role="listitem">
        <div class="att-q-said" title=${e.text}>${'“' + e.text + '”'}</div>${what(e)}${acts(e)}</div>`)}</div>
      <${Foot}><button type="button" class="att-btn" data-cancel="1" data-autofocus="1" onClick=${ctx.closeDialog}>닫기</button></${Foot}>`;
  }

  /* MENU-SCREEN-POPUP-01: how making the chosen line's 신고서 ended (makeReportNow), with the words the strip over the
     board had: the documents made, with their window's button; the reason it could not be made, with the one button
     that fixes it (the sheet cell, or 다시 만들기); or that the result is not known (C7: nothing is made again by itself).
     The line is read from the sheet as it is now. One dark-blue button: the fixing one, else [닫기]. */
  function MakeResultDialog(p) {
    const ctx = p.ctx, D = ctx.D, d = p.d, r = d.st || {};
    const g = D ? reportGroups(D, d.ym).find(x => x.rows.some(row => row.id === d.gid)) : null;
    const ro = D ? ctx.roWhy() : null;
    const then = f => () => { ctx.closeDialogNow(); f(); };
    const docAt = id => 'https://docs.google.com/document/d/' + encodeURIComponent(id) + '/edit';
    const act = r.state !== 'failed' || !g || g.docId ? null
      : r.fix ? html`<${Btn} ctx=${ctx} cls="att-btn" why=${ro} onClick=${then(() => ctx.goCell(r.fix.id, r.fix.cell))}>${r.fix.label}</${Btn}>`
      : html`<${Btn} ctx=${ctx} cls="att-btn" why=${ro} onClick=${then(() => makeReportNow(ctx, g, true, d.bump))}>다시 만들기</${Btn}>`;
    const body = r.state === 'done' ? html`<div class="att-ov-list">${(r.links || []).map(x => html`<div key=${x.recordId} class="att-mk-link">${md(((D && D.rowById.get(x.recordId)) || (g && g.first) || {}).date || '') + ' · ' + REPORT_RESULT[x.status]} <button type="button" class="att-btn-tonal" onClick=${() => showReportDoc(ctx, docAt(x.docId))}>${WEB ? DOC_TAB : '신고서 창 열기'}</button></div>`)}</div>`
      : html`<div class=${'att-notice ' + (r.state === 'failed' ? 'att-warn' : 'att-muted') + ' att-mt'} role="status">${r.text}</div>`;
    return html`<h4 id="att-dlg-title">출결 신고서 만들기</h4><${DlgNotice} ctx=${ctx} />
      ${g ? html`<p class="att-subtle">${g.when + ' · ' + g.first.label + ' · ' + g.what}</p>` : null}
      ${body}
      <${Foot}>${act ? html`<${CancelBtn} ctx=${ctx} label="닫기" />${act}` : html`<button type="button" class="att-btn" data-cancel="1" data-autofocus="1" onClick=${ctx.closeDialog}>닫기</button>`}</${Foot}>`;
  }

  // SIGN-IN 'Tasks steps': one Google task per 미제출 document, on demand. The server skips a task that is already there.
  const TASK_RESULT = { added: '추가함', already: '이미 추가함', existing: '이미 있음', 'not-missing': '미제출 아님', 'no-student': '학생 없음', 'in-progress': '다른 창에서 추가하는 중',
    'needs-decision': '결과 확인 필요', unknown: '결과 확인 필요', rejected: '추가하지 못함', deferred: '나중에 다시', stale: '다시 읽어 주세요' };
  function TasksDialog(p) {
    const ctx = p.ctx, D = ctx.D, rows = p.d.ids.map(id => D.rowById.get(id)).filter(r => r && !r.deletedAt && (r.g === '미제출' || r.h === '미제출'));
    const [st, setSt] = useState({ running: false, results: null });
    const items = rows.flatMap(r => [r.g === '미제출' ? [r, 'report', '출결 신고서'] : null, r.h === '미제출' ? [r, 'attachment', '첨부서류'] : null].filter(Boolean));
    const run = async () => {
      setSt({ running: true, results: null });
      ctx.set({ dialogBusy: true, dlgNotice: null });
      try {
        const out = await ctx.call('/v1/data/tasks', { rows: rows.map(r => ({ recordId: r.id, version: r.version })) });
        if (out.status === 200 && out.body && Array.isArray(out.body.results)) setSt({ running: false, results: out.body.results });
        else {
          setSt({ running: false, results: null });
          ctx.set({ dlgNotice: out.unknown ? { text: '할 일을 추가했는지 확인하지 못했어요. 다시 누르지 말고 Google Tasks에서 먼저 확인해 주세요.' } : ctx.whyOf({ kind: out.status === 401 ? 'session' : 'refused', status: out.status, code: out.body && out.body.error, details: out.body && out.body.details }) });
        }
      } finally { ctx.set({ dialogBusy: false }); ctx.read(); }
    };
    const res = st.results, byKey = new Map((res || []).map(x => [x.recordId + ':' + x.kind, x]));
    const list = D.doc.taskListTitle || 'Tasks 목록';
    return html`<h4 id="att-dlg-title">${res ? '할 일 추가 결과' : '‘' + list + '’에 할 일 ' + items.length + '개를 추가할까요?'}</h4><${DlgNotice} ctx=${ctx} />
      <div class="att-ov-list">${items.map(([r, kind, word]) => { const x = byKey.get(r.id + ':' + kind);
        return html`<div key=${r.id + kind}><b>${r.label}</b>${' ' + dlab(r) + ' ' + word + ' 미제출 확인 필요'}${x ? html` · <b>${TASK_RESULT[x.status] || x.status}</b>` : null}</div>`; })}</div>
      ${res ? null : html`<p class="att-subtle">같은 제목의 끝나지 않은 할 일이 이미 있으면 다시 만들지 않아요.</p>`}
      <${Foot}>${res ? html`<button class="att-btn" onClick=${ctx.closeDialogNow}>닫기</button>`
        : html`<${CancelBtn} ctx=${ctx} busy=${st.running} /><${Btn} ctx=${ctx} cls="att-btn" why=${ctx.roWhy() || (st.running ? { text: '추가하는 중이에요.', tone: 'muted' } : null)} onClick=${run}>${st.running ? '추가하는 중…' : '추가하기'}</${Btn}>`}</${Foot}>`;
  }

  // SIGN-IN 'Report steps': one Doc per row, or one per 결석 span, copied from the year's template and filled
  // as the sheet did. The first press makes the folder `출결 증빙` and the template when they are missing.
  const REPORT_RESULT = { made: '만들었어요', already: '이미 만든 신고서', 'same-span': '같은 연속 결석에 포함', 'in-progress': '다른 창에서 만드는 중',
    'needs-decision': '결과 확인 필요', rejected: '만들지 못했어요', deferred: '나중에 다시', stale: '다시 읽어 주세요', 'no-date': '날짜 없음',
    'no-student': '학생 없음', 'no-kind': '종류 없음', 'no-period': '교시를 골라 주세요' };
  // REPORT-FIX-JUMP-01 (owner 2026-12-09 「이게 뜨면 다시만들 버튼이 필요 없잖니?? 해당 월별 출결 현황 기록시트 행열로
  // 넘어가게 하는 버튼이 있게 해줘」): the sheet cell that holds what the refusal asks for, and the button's words.
  const REPORT_FIX = { 'no-period': ['period', '기록 시트에서 교시 고르기'], 'no-kind': ['kind', '기록 시트에서 종류 고르기'],
    'no-student': ['student', '기록 시트에서 학생 고르기'], 'no-date': ['date', '기록 시트에서 날짜 넣기'] };
  function ReportsDialog(p) {
    const ctx = p.ctx, D = ctx.D, rows = p.d.ids.map(id => D.rowById.get(id)).filter(r => r && !r.deletedAt && r.date && /결석|지각|조퇴|결과/.test(r.kind || ''));
    const [st, setSt] = useState({ running: false, results: null, step: '' });
    const run = async recreate => {  // recreate: the report-files kinds to make again ('report-folder', 'report-template')
      setSt({ running: true, results: null, step: '' });
      ctx.set({ dialogBusy: true, dlgNotice: null });
      const refuse = out => ctx.set({ dlgNotice: out.unknown ? { text: '신고서를 만들었는지 확인하지 못했어요. 다시 누르지 말고 Google Drive의 ‘출결 증빙’ 폴더를 먼저 확인해 주세요.' }
        : ctx.whyOf({ kind: out.status === 401 ? 'session' : 'refused', status: out.status, code: out.body && out.body.error, details: out.body && out.body.details }) });
      try {
        // 2026-11-13 (owner): the 결석신고서 양식 lives on the server; only the folder is made in Drive.
        const again = recreate || [];
        const kinds = ['report-folder'].filter(k => again.includes(k) || !D.doc.reportFolderId);
        if (kinds.length) {
          setSt({ running: true, results: null, step: '‘출결 증빙’ 폴더를 준비하는 중…' });
          const made = await ctx.call('/v1/data/years/report-files', { requestId: 'rf-' + Date.now().toString(36), kinds, ...(again.length ? { recreate: again } : {}) });
          const res = made.status === 200 && made.body && made.body.results;
          if (!res || kinds.some(k => !['created', 'already'].includes((res[k] || {}).status))) {
            if (made.status === 200) ctx.set({ dlgNotice: { text: '신고서를 만들 준비를 하지 못했어요. 잠시 뒤 [만들기]를 다시 눌러 주세요.' } }); else refuse(made);
            setSt({ running: false, results: null, step: '' });
            return;
          }
        }
        setSt({ running: true, results: null, step: '신고서를 만드는 중…' });
        const out = await ctx.call('/v1/data/reports', { rows: rows.map(r => ({ recordId: r.id, version: r.version })) });
        if (out.status === 200 && out.body && Array.isArray(out.body.results)) setSt({ running: false, results: out.body.results, step: '' });
        else if (out.body && out.body.error === 'REPORT_FILES_MISSING') setSt({ running: false, results: null, step: '', needFolder: true });
        else { setSt({ running: false, results: null, step: '' }); refuse(out); }
      } finally { ctx.set({ dialogBusy: false }); ctx.read(); }
    };
    const refuse = out => ctx.set({ dlgNotice: out.unknown ? { text: '응답을 받지 못했어요. 잠시 뒤 다시 눌러 주세요.' } : ctx.whyOf({ kind: out.status === 401 ? 'session' : 'refused', status: out.status, code: out.body && out.body.error, details: out.body && out.body.details }) });
    const res = st.results, byId = new Map((res || []).map(x => [x.recordId, x]));
    const lost = st.needFolder || (res || []).some(x => x.code === 'REPORT_FOLDER_UNAVAILABLE') ? ['report-folder'] : [];
    const refused = (res || []).some(x => x.code === 'REPORT_CREATE_REFUSED');
    const open = id => ctx.link({ kind: 'external', url: 'https://docs.google.com/document/d/' + encodeURIComponent(id) + '/edit' });
    // 2026-11-17 (owner): 출결 증빙 폴더 열기 moved here from 내 정보; always shown, disabled while there is no folder.
    return html`<h4 id="att-dlg-title">${res ? '신고서 만들기 결과' : '선택한 ' + rows.length + '줄의 출결 신고서를 만들까요?'}</h4><${DlgNotice} ctx=${ctx} />
      <div class="att-ov-list">${rows.map(r => { const x = byId.get(r.id);
        return html`<div key=${r.id}><b>${r.label}</b>${' ' + dlab(r) + ' ' + (r.kind || '')}${x ? html` · <b>${REPORT_RESULT[x.status] || x.status}</b>` : null}${x && x.docId ? html` <button class="att-link" onClick=${() => open(x.docId)}>열기</button>` : null}</div>`; })}</div>
      ${refused ? html`<p class="att-band att-warn">Google Drive가 신고서 파일을 만들지 않았어요. 잠시 뒤 다시 눌러 주세요. 계속되면 contact@big-silver.xyz로 알려 주세요.</p>` : null}
      ${lost.length === 1 && lost[0] === 'report-folder' ? html`<p class="att-band att-warn">‘출결 증빙’ 폴더를 열 수 없어요. 새 폴더를 만들 수 있어요. 예전 폴더는 그대로 둬요.</p>
        <div class="att-row"><${Btn} ctx=${ctx} cls="att-btn-quiet att-btn-sm" why=${ctx.roWhy() || (st.running ? { text: '만드는 중이에요.', tone: 'muted' } : null)} onClick=${() => run(['report-folder'])}>폴더 다시 만들기</${Btn}></div>` : null}
      ${res ? null : html`<p class="att-subtle">${st.step || '연속된 결석은 신고서 하나로 만들어요. 만든 신고서는 Google Drive의 ‘출결 증빙’ 폴더에 들어가요.'}</p>`}
      <div class="att-row"><${Btn} ctx=${ctx} cls="att-btn-quiet att-btn-sm" why=${D.doc.reportFolderId ? null : { text: '아직 ‘출결 증빙’ 폴더가 없어요. 신고서를 처음 만들 때 만들어져요.', tone: 'muted' }}
        onClick=${() => ctx.link({ kind: 'external', url: 'https://drive.google.com/drive/folders/' + encodeURIComponent(D.doc.reportFolderId) })}>출결 증빙 폴더 열기</${Btn}></div>
      <${Foot}>${res ? html`<button class="att-btn" onClick=${ctx.closeDialogNow}>닫기</button>`
        : html`<${CancelBtn} ctx=${ctx} busy=${st.running} /><${Btn} ctx=${ctx} cls="att-btn" why=${ctx.roWhy() || (st.running ? { text: '만드는 중이에요.', tone: 'muted' } : null)} onClick=${() => run(false)}>${st.running ? '만드는 중…' : '만들기'}</${Btn}>`}</${Foot}>`;
  }

  const sendBlock = r => (r.remUnknown
    ? { why: '독려 개인톡 결과 확인 필요', text: '독려 개인톡의 결과를 확인하지 못해 지금 삭제할 수 없어요.' }
    : { why: '독려 개인톡 보내는 중', text: '독려 개인톡을 보내는 중이라 지금 삭제할 수 없어요.' });
  function delFacts(r) {
    const rem = r.reminder || {}, n = Number(rem.sentCount) || (rem.state === '보냄' ? 1 : 0), when = kst(rem.lastSentAt || rem.sentAt).slice(0, 10);
    return [r.hasReport ? '신고서 문서 있음' : '', n ? '독려 ' + n + '회' + (when ? '(마지막 ' + md(when) + ')' : '') : ''].filter(Boolean).join(' · ');
  }
  const delLine = r => [dlab(r), r.label, r.cat, r.kind, r.reason, r.period].filter(Boolean).join(' · ');
  function DeleteDialog(p) {
    const ctx = p.ctx, D = ctx.D, rows = p.d.ids.map(id => D.rowById.get(id)).filter(Boolean);
    const ok = rows.filter(E.canDelete), no = rows.filter(r => !E.canDelete(r) && !r.deletedAt);
    const [running, setRunning] = useState(false);
    const r0 = rows[0];
    const title = rows.length === 1 && r0 ? r0.label + ' · ' + dlab(r0) + ' ' + r0.kind + ' 줄을 삭제할까요?' : '선택한 ' + rows.length + '줄을 삭제할까요?';
    const why = ctx.roWhy() || (ok.some(r => ctx.lockedRow(r.id)) ? { text: T.LOST_WRITE } : null) || (running ? { text: '저장하는 중이에요.', tone: 'muted' } : null) || (ok.length ? null : { text: '선택한 줄은 지금 삭제할 수 없어요.', tone: 'muted' });
    const remove = async () => {
      setRunning(true);
      ctx.set({ dialogBusy: true, dlgNotice: null });
      let closing = false;
      try {
        const ids = ok.map(r => r.id);
        const out = await ctx.runWrite({ route: ATT, body: { action: 'delete', rows: ok.map(r => ({ recordId: r.id, version: r.version })) }, lockKey: 'rows:' + ids.join(','), rowIds: ids });
        if (out.kind === 'ok') {
          closing = true;
          const results = out.body.rows || [];
          ctx.moveRows(results, true);
          ctx.set(prev => { const sel = new Set(prev.sel); ids.forEach(id => sel.delete(id)); return { dialogBusy: false, sel, anchor: sel.size ? prev.anchor : null }; });
          ctx.closeDialogNow();
          ctx.toast(ids.length + '줄을 삭제했어요.', { label: '되돌리기', run: () => undoDelete(ctx, results) });
          ctx.read();
        } else {
          ctx.set({ dlgNotice: ctx.whyOf(out) });
        }
      } finally {
        if (!closing) { ctx.set({ dialogBusy: false }); setRunning(false); }
      }
    };
    return html`<h4 id="att-dlg-title">${title}</h4><${DlgNotice} ctx=${ctx} />
      <div class="att-ov-list">${ok.map(r => html`<div key=${r.id}>${delLine(r)}${delFacts(r) ? html`<div class="att-q-meta">${delFacts(r)}</div>` : null}</div>`)}</div>
      ${no.length ? html`<div class="att-ov-sub">지울 수 없는 줄</div><div class="att-ov-list">${no.map(r => html`<div key=${r.id}>${r.label + ' ' + dlab(r) + ' · ' + sendBlock(r).why}</div>`)}</div>` : null}
      <${Foot}><${CancelBtn} ctx=${ctx} busy=${running} /><${Btn} ctx=${ctx} cls="att-btn" why=${why} onClick=${remove}>${running ? '삭제 중…' : no.length && ok.length ? '나머지 ' + ok.length + '줄 삭제' : '삭제'}</${Btn}></${Foot}>`;
  }
  async function undoDelete(ctx, results) {
    ctx.set({ toast: null });
    const out = await ctx.runWrite({ route: ATT, body: { action: 'restore', rows: results.map(x => ({ recordId: x.recordId, version: x.version })) } });
    if (out.kind === 'ok') {
      ctx.moveRows(out.body.rows, false);
      ctx.toast('삭제를 되돌렸어요.');
      ctx.flash((out.body.rows || []).map(x => x.recordId));
      ctx.read();
    } else if (out.code === 'ATTENDANCE_DUPLICATE') {
      ctx.explain({ text: restoreDupText(ctx, results) });
    } else {
      ctx.explain(ctx.whyOf(out));
    }
  }
  function restoreDupText(ctx, results) {
    const D = ctx.D, r = D && results.length === 1 ? D.rowById.get(results[0].recordId) : null;
    return r ? '같은 줄이 이미 있어 되살리지 않았어요: ' + r.label + ' ' + dlab(r) + ' ' + r.kind : '같은 줄이 이미 있어 되살리지 않았어요.';
  }
  function PeriodDialog(p) {
    const ctx = p.ctx, D = ctx.D, P = periodNow(D, ctx.S.view);
    const [s, setStart] = useState(P.s), [e, setEnd] = useState(P.e);
    const apply = () => {
      const start = parseDateInput(s, ctx.S.rec.ym, D.cal), end = parseDateInput(e, ctx.S.rec.ym, D.cal);
      if (!dateInYear(start, D) || !dateInYear(end, D)) { ctx.explain({ text: '날짜는 이번 학년도 안에서 골라 주세요.' }); return; }
      if (start > end) { ctx.explain({ text: '시작 날짜가 끝 날짜보다 늦어요.' }); return; }
      ctx.setView({ period: 'custom', custom: { s: start, e: end } });
      ctx.closeDialog();
    };
    return html`<h4 id="att-dlg-title">기간 선택</h4><${DlgNotice} ctx=${ctx} />
      <div class="att-fgrid"><label class="att-fld">시작 날짜<${FormDate} ctx=${ctx} label="시작 날짜" value=${s} onValue=${setStart} /></label>
        <label class="att-fld">끝 날짜<${FormDate} ctx=${ctx} label="끝 날짜" value=${e} onValue=${setEnd} /></label></div>
      <${Foot}><${CancelBtn} ctx=${ctx} noFocus /><button type="button" class="att-btn" data-primary="1" onClick=${apply}>적용</button></${Foot}>`;
  }

  // 수정해서 기록 (2026-11-11 design §6.3, §13.1 Q-L9): the student's values, changed by the teacher, recorded in one
  // press. Only what changed goes as edits; the server plans the rows and keeps 출석인정 for a 생리 reason (Q-L5).
  // REPORT-LIST-01: the report screen corrects in its right pane; this dialog stays for recordReport's own fallbacks.
  function ReportEditDialog(p) {
    const ctx = p.ctx, D = ctx.D, rep = p.d.rep;
    const [f, setF] = useState(() => repForm(rep));
    const [running, setRunning] = useState(false);
    const put = (k, v) => setF(old => Object.assign({}, old, { [k]: v }));
    const plan = reportPlan(rep, f, D, false), dates = plan.dates, menses = plan.menses, cat = plan.cat, one = plan.one, periods = plan.periods;
    const why = plan.why, rows = plan.rows;
    const save = async () => {
      if (running) return;
      if (why) { ctx.set({ dlgNotice: { text: why } }); return; }
      const edits = {};
      if (dates.join() !== rep.dates.join()) edits.dates = dates;
      if (f.kind !== rep.kind) edits.kind = f.kind;
      if (periods.join() !== rep.periods.join()) edits.periods = periods;
      if (cat !== rep.cat || rep.rawCat !== cat) edits.category = cat;
      if (String(f.reason).trim() !== rep.note) edits.reason = String(f.reason).trim();
      setRunning(true);
      try {
        ctx.set({ dialogBusy: true, dlgNotice: null });
        const out = await ctx.recordReport(rep, edits);
        if (out.forgotten || memo.gen !== ctx.opts.generation) return;
        if (out.kind === 'ok') ctx.closeDialogNow();
        else if (out.kind !== 'busy') ctx.set({ dlgNotice: ctx.whyOf(out) });
      } finally { if (memo.gen === ctx.opts.generation) { ctx.set({ dialogBusy: false }); setRunning(false); } }
    };
    const togglePeriod = v => put('periods', one ? [v] : f.periods.indexOf(v) >= 0 ? f.periods.filter(x => x !== v) : PERIODS.filter(x => x && (f.periods.indexOf(x) >= 0 || x === v)));
    return html`<h4 id="att-dlg-title">${rep.label + ' 학생의 신고를 고쳐서 기록'}</h4><${DlgNotice} ctx=${ctx} />
      <div class="att-fgrid">
        <label class="att-fld">시작 날짜<input type="date" value=${f.start} onInput=${e => put('start', e.target.value)} /></label>
        <label class="att-fld">끝 날짜<input type="date" value=${f.end} onInput=${e => put('end', e.target.value)} /></label>
        <label class="att-fld">종류<select value=${f.kind} onChange=${e => put('kind', e.target.value)}>${KINDS.map(k => html`<option value=${k}>${kindWord(k)}</option>`)}</select></label>
        <label class="att-fld">${REP_CAT}<select value=${cat} disabled=${menses ? true : null} onChange=${e => put('cat', e.target.value)}><option value="">골라 주세요</option>${CATS.map(c => html`<option value=${c}>${c}</option>`)}</select></label>
      </div>
      ${menses ? html`<p class="att-faint">생리 사유는 출석인정으로 기록돼요.</p>` : null}
      ${f.kind !== '결석함' ? html`<div class="att-fld" role="group" aria-label="교시">교시<span class="att-chips">${PERIODS.filter(Boolean).map(v => html`<label class="att-ckl"><input type=${one ? 'radio' : 'checkbox'} name="report-period" checked=${periods.indexOf(v) >= 0} onChange=${() => togglePeriod(v)} />${v}</label>`)}</span></div>` : null}
      <label class="att-fld">사유<input type="text" maxlength="200" value=${f.reason} onInput=${e => put('reason', e.target.value)} /></label>
      <p class="att-faint">${dates.length ? dates.map(mdw).join(', ') + ' · ' + rows + '줄' : '학교 가는 날이 없어요.'}</p>
      <${Foot}><${CancelBtn} ctx=${ctx} busy=${running} /><${Btn} ctx=${ctx} cls="att-btn" primary=${true} why=${ctx.roWhy() || (running ? { text: '기록하는 중이에요.', tone: 'muted' } : null)} onClick=${save}>${running ? '기록하는 중…' : rows > 1 ? rows + '줄 기록하기' : '기록하기'}</${Btn}></${Foot}>`;
  }

  function HolidayDialog(p) {
    const ctx = p.ctx, D = ctx.D, S = ctx.S, d = p.d;
    const [v, setV] = useState({ d: d.v.d, name: d.v.name, type: d.v.type, status: d.v.status, note: d.v.note, source: d.v.source });
    const [running, setRunning] = useState(false);
    const up = patch => setV(Object.assign({}, v, patch));
    const key = JSON.stringify([d.orig, v.d, v.name.trim(), v.type, v.status.trim(), v.note.trim(), v.source.trim()]);
    const lockKey = 'hol:' + (d.orig || 'add');
    const lockEntry = S.locks[lockKey];
    const why = ctx.roWhy() || (lockEntry && lockEntry.formKey === key ? { text: T.LOST_WRITE } : null) || (running ? { text: '저장하는 중이에요.', tone: 'muted' } : null);
    const save = async () => {
      const date = parseDateInput(v.d, (d.orig || d.v.d).slice(0, 7), D.cal);
      if (!date || !v.name.trim()) { ctx.explain({ text: '날짜와 명칭을 적어 주세요.' }); return; }
      if (!dateInYear(date, D)) { ctx.explain({ text: '날짜는 이번 학년도 안에서 골라 주세요.' }); return; }
      const clean = { name: v.name.trim(), type: v.type, status: v.status.trim(), note: v.note.trim(), source: v.source.trim() };
      const body = d.orig ? { action: 'edit', date: d.orig, version: d.v.version } : Object.assign({ action: 'add', date }, clean);
      if (d.orig) {
        if (date !== d.orig) body.newDate = date;
        Object.keys(clean).forEach(f => { if (clean[f] !== d.v[f]) body[f] = clean[f]; });
        if (Object.keys(body).length === 3) { ctx.closeDialog(); return; }
      }
      setRunning(true);
      ctx.set({ dialogBusy: true, dlgNotice: null });
      let closing = false;
      try {
        const out = await ctx.runWrite({ route: HOL, body, lockKey, formKey: key });
        if (out.kind === 'ok') {
          closing = true;
          ctx.setIn('holiday', { year: Number(date.slice(0, 4)) });
          ctx.set({ dialogBusy: false });
          ctx.closeDialogNow();
          ctx.toast(d.orig ? '휴일을 고쳤어요.' : '휴일을 추가했어요.');
          await ctx.read();
        } else {
          ctx.set({ dlgNotice: ctx.whyOf(out) });
        }
      } finally {
        if (!closing) { ctx.set({ dialogBusy: false }); setRunning(false); }
      }
    };
    return html`<h4 id="att-dlg-title">${d.orig ? '휴일 수정 · ' + mdw(d.orig) + ' ' + d.v.name : '휴일 추가'}</h4><${DlgNotice} ctx=${ctx} />
      <div class="att-fgrid">
        <label class="att-fld">날짜<${FormDate} ctx=${ctx} value=${v.d} ym=${(d.orig || d.v.d).slice(0, 7)} onValue=${date => up({ d: date })} /></label>
        <label class="att-fld">명칭<input value=${v.name} maxlength="100" onInput=${ev => up({ name: ev.target.value })} /></label>
        <label class="att-fld">구분<select value=${v.type} onChange=${ev => up({ type: ev.target.value })}>${HOL_KINDS.map(k => opt(k, k, v.type))}</select></label>
        <label class="att-fld">상태<input value=${v.status} maxlength="40" onInput=${ev => up({ status: ev.target.value })} /></label>
        <label class="att-fld">비고<input value=${v.note} maxlength="500" onInput=${ev => up({ note: ev.target.value })} /></label>
        <label class="att-fld">출처<input value=${v.source} maxlength="1000" placeholder="https://…" onInput=${ev => up({ source: ev.target.value })} /></label></div>
      <${Foot}>
        ${d.orig ? html`<${Btn} ctx=${ctx} cls="att-btn-quiet att-sep att-btn-danger" why=${ctx.roWhy()} onClick=${() => ctx.openDialog({ kind: 'hdel', k: d.orig })}>이 휴일 삭제</${Btn}>` : null}
        <${CancelBtn} ctx=${ctx} noFocus busy=${running} />
        <${Btn} ctx=${ctx} cls="att-btn" primary why=${why} onClick=${save}>${running ? '저장 중…' : '저장'}</${Btn}></${Foot}>`;
  }

  // MAIN §7.9, SCREENS 'Other dialogs': the class fields come from last year and can be changed first.
  const rid = prefix => prefix + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  function RolloverDialog(p) {
    const ctx = p.ctx, D = ctx.D, y = D.raw.currentSchoolYear, doc = D.doc;
    const [v, setV] = useState({ schoolName: doc.schoolName || '', grade: doc.grade || '', classNumber: doc.classNumber || '', classLabel: '', teacherName: doc.teacherName || '' });
    const [req] = useState(() => rid('roll'));
    const [running, setRunning] = useState(false);
    const up = patch => setV(Object.assign({}, v, patch));
    const run = async () => {
      setRunning(true);
      ctx.set({ dialogBusy: true, dlgNotice: null });
      let closing = false;
      try {
        const out = await ctx.call('/v1/data/years/rollover', { requestId: req, year: y, classFields: v });
        if (out.status === 200 && out.body && ['created', 'exists'].includes(out.body.status)) {
          closing = true;
          ctx.set({ dialogBusy: false });
          ctx.closeDialogNow();
          ctx.toast(y + '학년도를 시작했어요.');
          await ctx.read();
        } else {
          ctx.set({ dlgNotice: out.unknown ? { text: '새 학년도를 시작했는지 확인하지 못했어요. 창을 다시 읽은 뒤 확인해 주세요.' }
            : ctx.whyOf({ kind: out.status === 401 ? 'session' : 'refused', status: out.status, code: out.body && out.body.error, details: out.body && out.body.details }) });
        }
      } finally { if (!closing) { ctx.set({ dialogBusy: false }); setRunning(false); } }
    };
    const fact = (label, value) => html`<div><b>${label}</b> ${value || '없음'}</div>`;
    return html`<h4 id="att-dlg-title">${y + '학년도를 시작할까요?'}</h4><${DlgNotice} ctx=${ctx} />
      <div class="att-fgrid">
        <label class="att-fld">학교 이름<input value=${v.schoolName} maxlength="100" onInput=${ev => up({ schoolName: ev.target.value })} /></label>
        <label class="att-fld">학년<input value=${v.grade} maxlength="100" onInput=${ev => up({ grade: ev.target.value })} /></label>
        <label class="att-fld">반<input value=${v.classNumber} maxlength="100" onInput=${ev => up({ classNumber: ev.target.value })} /></label>

        <label class="att-fld">담임 이름<input value=${v.teacherName} maxlength="100" onInput=${ev => up({ teacherName: ev.target.value })} /></label></div>
      <div class="att-ov-list">${fact('저장 폴더', doc.reportFolderId ? '출결 증빙' : '')}${fact('할 일 목록', doc.taskListTitle)}
        <div><b>휴일</b> 올해 공휴일을 넣어 둬요.</div></div>
      <p class="att-subtle">학생·학부모 명단은 따로 복사해요.</p>
      <${Foot}><${CancelBtn} ctx=${ctx} busy=${running} /><${Btn} ctx=${ctx} cls="att-btn" primary why=${running ? { text: '시작하는 중이에요.', tone: 'muted' } : null} onClick=${run}>${running ? '시작하는 중…' : '시작하기'}</${Btn}></${Foot}>`;
  }

  function RosterCopyDialog(p) {
    const ctx = p.ctx, D = ctx.D, from = D.doc.rolledOverFrom;
    const [req] = useState(() => rid('rcopy'));
    const [running, setRunning] = useState(false);
    const run = async () => {
      setRunning(true);
      ctx.set({ dialogBusy: true, dlgNotice: null });
      let closing = false;
      try {
        const out = await ctx.call('/v1/data/students', { requestId: req, action: 'copy-previous-year', year: D.year });
        if (out.status === 200 && out.body && Number.isInteger(out.body.copied)) {
          closing = true;
          ctx.set({ dialogBusy: false });
          ctx.closeDialogNow();
          ctx.toast('학생 ' + out.body.copied + '명을 복사했어요.');
          await ctx.read();
        } else {
          const code = out.body && out.body.error;
          ctx.set({ dlgNotice: out.unknown ? { text: '복사했는지 확인하지 못했어요. 창을 다시 읽은 뒤 확인해 주세요.' }
            : code === 'NO_EARLIER_ROSTER' ? { text: from + '학년도 학생·학부모 명단에 재적 학생이 없어요.' }
            : code === 'ROSTER_NOT_EMPTY' ? { text: '학생·학부모 명단에 이미 학생이 있어 복사하지 않았어요.' }
            : ctx.whyOf({ kind: out.status === 401 ? 'session' : 'refused', status: out.status, code, details: out.body && out.body.details }) });
        }
      } finally { if (!closing) { ctx.set({ dialogBusy: false }); setRunning(false); } }
    };
    return html`<h4 id="att-dlg-title">${from + '학년도 학생·학부모 명단을 복사할까요?'}</h4><${DlgNotice} ctx=${ctx} />
      <p>재적 학생의 번호·이름을 그대로 가져와요. 복사한 뒤 번호가 바뀐 학생은 학생·학부모 명단에서 고쳐 주세요.</p>
      <${Foot}><${CancelBtn} ctx=${ctx} busy=${running} /><${Btn} ctx=${ctx} cls="att-btn" primary why=${running ? { text: '복사하는 중이에요.', tone: 'muted' } : null} onClick=${run}>${running ? '복사하는 중…' : '복사'}</${Btn}></${Foot}>`;
  }

  function HolidayDeleteDialog(p) {
    const ctx = p.ctx, D = ctx.D, x = D.holidays.find(item => item.d === p.d.k);
    const [running, setRunning] = useState(false);
    if (!x) return html`<h4 id="att-dlg-title">휴일 수정</h4><div class="att-notice att-warn att-mt">${T.STALE}</div><${Foot}><${CancelBtn} ctx=${ctx} label="닫기" /></${Foot}>`;
    const why = ctx.roWhy() || (ctx.S.locks['hol:' + x.d] ? { text: T.LOST_WRITE } : null) || (running ? { text: '저장하는 중이에요.', tone: 'muted' } : null);
    const title = mdw(x.d) + ' ' + x.name;
    const remove = async () => {
      setRunning(true);
      ctx.set({ dialogBusy: true, dlgNotice: null });
      let closing = false;
      try {
        const out = await ctx.runWrite({ route: HOL, body: { action: 'delete', date: x.d, version: x.version }, lockKey: 'hol:' + x.d });
        if (out.kind === 'ok') {
          closing = true;
          const version = out.body.version;
          ctx.patchSnap(snap => Object.assign({}, snap, { holidays: (snap.holidays || []).filter(item => item.id !== x.d) }));
          ctx.set({ dialogBusy: false });
          ctx.closeDialogNow();
          ctx.toast(title + josaEul(title) + ' 삭제했어요.', { label: '되돌리기', run: () => undoHoliday(ctx, x.d, version) });
          ctx.read();
        } else {
          ctx.set({ dlgNotice: ctx.whyOf(out) });
        }
      } finally {
        if (!closing) { ctx.set({ dialogBusy: false }); setRunning(false); }
      }
    };
    return html`<h4 id="att-dlg-title">${title + josaEul(title) + ' 삭제할까요?'}</h4><${DlgNotice} ctx=${ctx} />
      <div class="att-ov-list"><div>${[mdw(x.d), x.name, x.type, x.status].filter(Boolean).join(' · ')}</div></div>
      <${Foot}><${CancelBtn} ctx=${ctx} busy=${running} /><${Btn} ctx=${ctx} cls="att-btn" why=${why} onClick=${remove}>${running ? '삭제 중…' : '삭제'}</${Btn}></${Foot}>`;
  }
  async function undoHoliday(ctx, date, version) {
    ctx.set({ toast: null });
    const out = await ctx.runWrite({ route: HOL, body: { action: 'restore', date, version } });
    if (out.kind === 'ok') { ctx.toast('삭제를 되돌렸어요.'); ctx.read(); } else ctx.explain(ctx.whyOf(out));
  }

  // The teacher's lists are read each time (C1); a failed read is never an empty list. No list creation here.
  function TaskListDialog(p) {
    const ctx = p.ctx, D = ctx.D;
    const [st, setSt] = useState({ phase: 'reading', lists: [], pick: D.doc.taskListId || '', running: false });
    useEffect(() => {
      let live = true;
      ctx.call(TASKLISTS, { action: 'list' }).then(reply => {
        if (!live) return;
        const body = reply.body && typeof reply.body === 'object' ? reply.body : null;
        const code = body && body.error;
        if (reply.status === 200 && body && Array.isArray(body.tasklists)) {
          const lists = body.tasklists;
          setSt(prev => Object.assign({}, prev, { phase: 'list', lists, pick: lists.some(x => x.id === prev.pick) ? prev.pick : '' }));
          return;
        }
        if (code === 'GOOGLE_PERMISSION_REQUIRED') ctx.set({ dlgNotice: { text: T.PERM, fix: { label: '권한 다시 승인', run: ctx.reapprove } } });
        setSt(prev => Object.assign({}, prev, { phase: 'fail' }));
      });
      return () => { live = false; };
    }, []);
    const pickWhy = st.phase === 'reading' ? { text: '목록을 불러오는 중…', tone: 'muted' } : st.phase === 'fail' ? { text: '목록을 불러오지 못했어요', tone: 'muted' } : !st.pick ? { text: '할 일 목록을 골라 주세요.', tone: 'muted' } : null;
    const why = ctx.roWhy() || (ctx.S.locks.set ? { text: T.LOST_WRITE } : null) || (st.running ? { text: '저장하는 중이에요.', tone: 'muted' } : null) || pickWhy;
    const apply = async () => {
      setSt(prev => Object.assign({}, prev, { running: true }));
      ctx.set({ dialogBusy: true, dlgNotice: null });
      let closing = false;
      try {
        const chosen = st.lists.find(x => x.id === st.pick);
        const out = await ctx.runWrite({ route: SET, body: { version: D.doc.version, taskListId: st.pick }, lockKey: 'set' });
        if (out.kind === 'ok') {
          closing = true;
          ctx.patchSnap(snap => Object.assign({}, snap, { yearDoc: Object.assign({}, snap.yearDoc, { taskListId: st.pick, taskListTitle: chosen ? chosen.title : '', version: out.body.version }) }));
          ctx.set({ dialogBusy: false });
          ctx.closeDialogNow();
          ctx.toast('학급 설정을 저장했어요.');
          ctx.read();
        } else {
          ctx.set({ dlgNotice: ctx.whyOf(out) });
        }
      } finally {
        if (!closing) { ctx.set({ dialogBusy: false }); setSt(prev => Object.assign({}, prev, { running: false })); }
      }
    };
    return html`<h4 id="att-dlg-title">할 일 목록 바꾸기</h4><${DlgNotice} ctx=${ctx} />
      ${st.phase === 'reading' ? html`<div class="att-notice att-muted att-mt" role="status">목록을 불러오는 중…</div>`
        : st.phase === 'fail' ? html`<div class="att-notice att-muted att-mt" role="status">목록을 불러오지 못했어요</div>`
        : html`<div class="att-radio">${st.lists.map(x => html`<label key=${x.id}><input type="radio" name="att-tasklist" value=${x.id} checked=${x.id === st.pick} onChange=${() => setSt(prev => Object.assign({}, prev, { pick: x.id }))} />${' ' + x.title}</label>`)}</div>`}
      <${Foot}><${CancelBtn} ctx=${ctx} busy=${st.running} /><${Btn} ctx=${ctx} cls="att-btn" why=${why} onClick=${apply}>${st.running ? '저장 중…' : '이 목록으로 바꾸기'}</${Btn}></${Foot}>`;
  }

  // Accepted sentences keep running after the window closes; their results return on the next mount.
  function CloseQueueDialog(p) {
    const ctx = p.ctx, d = p.d;
    const title = '처리 중인 문장의 결과는 출결 기록에서 확인해 주세요.';
    return html`<h4 id="att-dlg-title">${title}</h4>
      <${Foot}><${CancelBtn} ctx=${ctx} /><button type="button" class="att-btn" onClick=${() => { ctx.closeDialogNow(); d.then(); }}>창 닫기</button></${Foot}>`;
  }

  // The words for a refused decision (effects decide).
  function decideError(reply) {
    const code = String(reply?.body?.error || '');
    if (code === 'GOOGLE_PERMISSION_REQUIRED') return T.PERM;
    return reply?.body?.message || (reply?.status === 401 ? T.SESSION : reply?.status === 409 ? T.STALE : T.NOT_READ);
  }
  // WORK-CONNECT-01 (owner 2026-11-27 「조치할일이 있다면 연결이나 설정에서 알려져야해」): what only the 조치할 일 tab listed, in
  // 연결 → 출결. A write to Google whose result is unknown is decided here (C7). Nothing shows while the year is not read whole.
  function ConnectWork(p) {
    const ctx = p.ctx, W = ctx.W;
    if (!W || W.partial || !W.workCount) return null;
    return html`<div class="svc-group att-connect-chat att-connect-work" data-service="attendance-work">
      ${W.s1.map(it => html`<div class="svc-subrow" key=${it.k}>
        <span class="nameblock"><b>결과를 확인하지 못한 작업</b><small>${unknownLine(it)}</small></span>
        <span class="svc-acts"><button type="button" class="btn-tonal" onClick=${() => ctx.openDialog({ kind: 'effect-decide', effectId: it.id })}>확인하기</button></span><span class="svc-status warn">확인 필요</span></div>`)}
    </div>`;
  }
  /* ---------- 학생 결석 신고 링크 (2026-11-11 design §7.3, §13.1 Q-L3; guardian link 2026-11-16, owner) ---------- */
  // One link state per student and role, from the read (GCHAT-REMOVE-01, owner 2026-12-17 「A로 버튼도 삭제」): 링크 없음,
  // 링크 만듦, 앱을 엶. The link is no longer sent through Google Chat; the teacher hands it over with 링크 복사 or QR 코드.
  // What an old Chat send left on the row (sendState, effectId, sentAt) is not read. lastViewAt is kept per student and
  // role across new links, so an open before the current link was made (issuedAt) was of an older link and does not count.
  const ROLE_WORD = { student: '학생', guardian: '학부모' };
  function linkStateOf(D, st, role) {
    const link = (role === 'guardian' ? D.glinks : D.links).get(st.id) || null;
    const has = !!link && (Number(link.activeCount) > 0 || link.stored === true);
    const opened = has && !!link.lastViewAt && !(link.issuedAt && Date.parse(link.lastViewAt) < Date.parse(link.issuedAt));
    return { st, role, link, state: !has ? 'none' : opened ? 'opened' : 'made' };
  }
  const LINK_CHIP = { none: ['muted', '링크 없음'], made: ['muted', '링크 만듦'], opened: ['ok', '앱을 엶'] };
  const chipOf = x => LINK_CHIP[x.state];
  const linkTextOf = (role, st, url) => (role === 'guardian'
    ? '결석·지각·조퇴·결과는 아래 주소로 선생님께 알려 주세요. 이 주소는 ' + st.label + ' 학생의 학부모 전용이에요. 다른 사람에게 보내지 마세요.\n'
    : '결석·지각·조퇴·결과는 아래 주소로 선생님께 알려 주세요. 이 주소는 ' + st.label + ' 학생 전용이에요. 다른 사람에게 보내지 마세요.\n') + url;
  function copyText(text) {
    const box = document.createElement('textarea');
    const legacy = () => { box.value = text; box.setAttribute('readonly', ''); box.style.position = 'fixed'; box.style.opacity = '0'; document.body.appendChild(box); box.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (err) { ok = false; } box.remove(); return ok; };
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(() => true).catch(() => legacy());
    return Promise.resolve(legacy());
  }
  function StudentLinkRow(p) {
    const ctx = p.ctx, D = ctx.D, [picked, setPicked] = useState([]);
    const [working, setWorking] = useState('');
    const active = D.students.filter(s => s.status === '재적');
    const rows = active.map(st => linkStateOf(D, st, 'student'));
    const grows = new Map(active.map(st => [st.id, linkStateOf(D, st, 'guardian')]));
    const opened = rows.filter(x => x.state === 'opened').length;
    const gopened = [...grows.values()].filter(x => x.state === 'opened').length;
    const known = 'studentLinks' in D.raw;
    // Links made ahead (owner 2026-11-17): a roster saved before then has students without a stored link. The card
    // asks the server once to make what is missing (never a rotation, never a send), then reads again.
    const missingLinks = known && !ctx.roWhy() && active.some(st => [D.links.get(st.id), D.glinks.get(st.id)]
      .some(l => !(l && l.stored)));
    useEffect(() => {
      if (!missingLinks) return undefined;
      const mark = D.year + '|' + ctx.opts.generation;
      if (memo.linkEnsure === mark) return undefined;
      memo.linkEnsure = mark;
      ctx.call('/v1/data/student-links/ensure', { year: D.year }).then(out => {
        if (memo.gen !== ctx.opts.generation || out.status !== 200 || !out.body || !out.body.created) return;
        if (Number(out.body.created.student) + Number(out.body.created.guardian) > 0) ctx.read();
      });
      return undefined;
    }, [missingLinks]);
    // The count by the title says what it counts: the enrolled students who opened the app with their link, and the parents.
    const tabStatus = !known ? ['muted', '확인하지 못했어요'] : [active.length > 0 && opened === active.length ? 'ok' : 'muted', '앱을 연 학생 ' + opened + '/' + active.length + '명'];
    // 2026-11-16 (owner): in its tab each student row shows that student's current link, shortened, and a click copies
    // it. One read for the whole card (current-all); a student with no link that can be shown shows nothing. Read-only:
    // this never makes or ends a link. The plaintext stays in this component's state only (LINK-02).
    const [urls, setUrls] = useState(null);
    const linkSig = known ? D.year + '|' + rows.map(x => { const g = grows.get(x.st.id); return x.st.id + ':' + (x.link ? x.link.version || x.link.generation || '' : '') + ':' + (g && g.link ? g.link.version || g.link.generation || '' : ''); }).join(',') : '';
    useEffect(() => {
      if (!linkSig) return undefined;
      // TABLET-PC-PAGES-01: a tablet is not given the addresses (the server refuses that read); the cells show their state only.
      if (WEB) { setUrls(new Map()); return undefined; }
      let ended = false;
      ctx.call('/v1/data/student-links/current-all', { year: D.year }).then(out => {
        if (ended || memo.gen !== ctx.opts.generation) return;
        const map = new Map();
        if (out.status === 200 && out.body && Array.isArray(out.body.links)) {
          out.body.links.forEach(x => { if (SAFE_URL.test(String(x.url || ''))) map.set((x.role === 'guardian' ? 'guardian' : 'student') + ':' + x.studentId, String(x.url)); });
        }
        setUrls(map);
      });
      return () => { ended = true; };
    }, [linkSig]);
    // 2026-11-17 (owner): each grid cell shows its own link (shortened) from the same read.
    const ro = ctx.roWhy();
    const show = x => ctx.openDialog({ kind: 'link-show', studentId: x.st.id, label: x.st.label, role: x.role, had: x.state !== 'none', version: x.link && x.link.version });
    // Each time says what it is: when the link was made, or when the app was last opened with it.
    const when = x => {
      const l = x.link || {}, at = t => (kst(t).slice(0, 10) === D.today ? '오늘 ' : '') + atShort(t, D.today);
      return x.state === 'opened' ? at(l.lastViewAt) : x.state === 'made' && l.issuedAt ? atShort(l.issuedAt, D.today) : '';
    };
    /* LINK-CELL-01 (owner 2026-12-08), GCHAT-REMOVE-01 (owner 2026-12-17). The card head has [더보기] only (링크 다시
       만들기 · 링크 복사 · QR 코드); the grid is always open.
       Cells: rows are students, the 학생 and 학부모 columns hold each link (picked holds "role:studentId"). A cell with
       no link cannot be chosen. A press toggles a cell (Ctrl the same) and makes it the anchor; Shift chooses the block
       from the anchor to the pressed cell (its column, or both columns when the two cells are in different ones); a
       drag from a pressed cell chooses the block to the cell under the pointer. 전체, 학생, 학부모 and a name cell
       choose all of their cells, or clear them when all are chosen; each shows empty / dash / check, the first three
       with a count. Every action acts on exactly the chosen cells. */
    const keyOf = x => x.role + ':' + x.st.id;
    const grid = rows.map(x => [x, grows.get(x.st.id)]), cells = grid.flat();
    const can = x => x.state !== 'none';
    const live = new Set(cells.filter(can).map(keyOf));
    const on = k => live.has(k) && picked.indexOf(k) >= 0;
    const chosen = cells.filter(x => on(keyOf(x)));
    const n = chosen.length, ns = chosen.filter(x => x.role === 'student').length, ng = n - ns;
    const at = k => { for (let r = 0; r < grid.length; r++) for (let c = 0; c < 2; c++) if (keyOf(grid[r][c]) === k) return [r, c]; return null; };
    const block = (a, b) => {
      const A = at(a), B = at(b), out = [];
      if (!A || !B) return out;
      const cols = A[1] === B[1] ? [A[1]] : [0, 1];
      for (let r = Math.min(A[0], B[0]); r <= Math.max(A[0], B[0]); r++) cols.forEach(c => { if (can(grid[r][c])) out.push(keyOf(grid[r][c])); });
      return out;
    };
    const anchor = useRef(''), drag = useRef(null), skipClick = useRef(false);
    useEffect(() => {
      const up = () => { if (drag.current && drag.current.moved) { skipClick.current = true; setTimeout(() => { skipClick.current = false; }, 0); } drag.current = null; };
      document.addEventListener('mouseup', up);
      return () => document.removeEventListener('mouseup', up);
    }, []);
    const offHint = () => ctx.explain(hint('링크가 없는 칸은 고를 수 없어요.'));
    const press = (x, ev) => {
      if (skipClick.current) return;
      const k = keyOf(x);
      if (!can(x)) { offHint(); return; }
      if (ev.shiftKey && anchor.current && live.has(anchor.current)) { const add = block(anchor.current, k); setPicked(prev => prev.filter(v => add.indexOf(v) < 0).concat(add)); return; }
      anchor.current = k;
      setPicked(prev => (prev.indexOf(k) >= 0 ? prev.filter(v => v !== k) : prev.concat([k])));
    };
    const down = (x, ev) => { if (ev.button !== 0 || ev.shiftKey || !can(x)) return; drag.current = { from: keyOf(x), base: picked.slice(), moved: false }; };
    const over = x => {
      const d = drag.current;
      if (!d || !can(x) || (!d.moved && keyOf(x) === d.from)) return;
      d.moved = true; anchor.current = d.from;
      const add = block(d.from, keyOf(x));
      setPicked(d.base.filter(v => add.indexOf(v) < 0).concat(add));
    };
    const group = keys => { const mine = keys.filter(k => live.has(k)), hit = mine.filter(on).length; return { mine, hit, all: mine.length > 0 && hit === mine.length }; };
    const toggle = keys => { const g = group(keys); if (!g.mine.length) { offHint(); return; } setPicked(prev => { const rest = prev.filter(k => g.mine.indexOf(k) < 0); return g.all ? rest : rest.concat(g.mine); }); };
    const box = g => html`<span class=${'att-cb' + (g.all ? ' att-cb-on' : g.hit ? ' att-cb-mid' : '')} aria-hidden="true"></span>`;
    const pressed = g => (g.all ? 'true' : g.hit ? 'mixed' : 'false');

    const none = !known ? { text: '링크 상태를 읽는 중이에요.', tone: 'muted' } : n ? null : hint('학생이나 학부모 칸을 먼저 골라 주세요.');
    // 링크 다시 만들기 (링크만 새로 만들기, owner 2026-12-01): ends the chosen cells' current links and makes new ones.
    const renew = () => ctx.openDialog({ kind: 'link-renew', cells: chosen.map(x => ({ studentId: x.st.id, role: x.role, label: x.st.label })), skipped: [] });
    // 링크 복사: name, role and link of each chosen cell (all of them when all are chosen), from one read. An older
    // link that was never sealed cannot be shown; it is skipped and counted, never remade by itself (LINK-02).
    // The chosen cells' links that can be shown, in roster order (학생 before 학부모), and how many were left out. null
    // when the read failed or nothing can be shown (the reason is already on the screen).
    const readPicked = async () => {
      const out = await ctx.call('/v1/data/student-links/current-all', { year: D.year });
      if (memo.gen !== ctx.opts.generation) return null;
      if (out.status !== 200 || !out.body || !Array.isArray(out.body.links)) { ctx.explain(out.unknown ? { text: '링크를 읽지 못했어요. 잠시 뒤 다시 눌러 주세요.' } : ctx.whyOf({ kind: 'refused', status: out.status, code: out.body && out.body.error })); return null; }
      const byId = new Map(active.map(st => [st.id, st])), want = new Set(chosen.map(keyOf));
      const mine = out.body.links.filter(x => byId.has(x.studentId) && want.has((x.role === 'guardian' ? 'guardian' : 'student') + ':' + x.studentId));
      const shown = mine.filter(x => SAFE_URL.test(String(x.url || '')))
        .sort((a, b) => byId.get(a.studentId).n - byId.get(b.studentId).n || (a.role === 'student' ? -1 : 1));
      if (!shown.length) { ctx.explain({ text: '고른 칸에는 볼 수 있는 링크가 없어요. 예전 링크는 다시 볼 수 없어요.', tone: 'muted' }); return null; }
      return { shown, byId, left: want.size - shown.length };
    };
    const leftOut = left => (left > 0 ? ' 볼 수 없는 링크 ' + left + '개는 뺐어요.' : '');
    const copyPicked = async () => {
      if (working) return;
      setWorking('copy');
      try {
        const got = await readPicked();
        if (!got) return;
        const text = got.shown.map(x => got.byId.get(x.studentId).label + ' ' + ROLE_WORD[x.role === 'guardian' ? 'guardian' : 'student'] + ': ' + x.url).join('\n');
        const ok = await copyText(text);
        ctx.toast(ok ? '링크 ' + got.shown.length + '개를 복사했어요.' + leftOut(got.left) : '복사하지 못했어요. [QR 코드]에서 하나씩 복사해 주세요.');
      } finally { if (memo.gen === ctx.opts.generation) setWorking(''); }
    };
    // LINK-QR-ZIP-01 (owner 2026-12-18): QR 코드 내려받기. One PNG for each chosen cell's link (the same links, order and
    // leaving out as 링크 복사), the line 「2학년 3반 1번 김민준 학부모」 over the code and as the file name, all in one ZIP
    // saved where the teacher chooses. The pictures are drawn here; the program packs and writes them (link_qr_save).
    // The links live in this press only: never logged, never stored (LINK-02).
    const saveQr = async () => {
      if (working) return;
      setWorking('qr');
      try {
        const got = await readPicked();
        if (!got) return;
        const cls = classLabelOf(D.doc), font = getComputedStyle(document.querySelector('.att') || document.body).fontFamily;
        const used = new Set(), files = [];
        for (const x of got.shown) {
          const line = [cls, got.byId.get(x.studentId).label, ROLE_WORD[x.role === 'guardian' ? 'guardian' : 'student']].filter(Boolean).join(' ');
          const stem = fileSafe(line) || 'QR 코드';
          let name = stem;
          for (let k = 2; used.has(name.toLowerCase()); k++) name = stem + ' (' + k + ')';
          used.add(name.toLowerCase());
          files.push({ name: name + '.png', png: await qrPng(x.url, line, font) });
        }
        const out = await ctx.opts.linkQrSave(fileSafe((cls ? cls + ' ' : '') + '출결 신고 앱 QR 코드'), files);
        if (memo.gen !== ctx.opts.generation) return;
        if (out && out.saved) ctx.toast('QR 코드 ' + files.length + '개를 내려받았어요.' + leftOut(got.left));
      } catch (e) { if (memo.gen === ctx.opts.generation) ctx.explain({ text: (e && e.message) || 'QR 코드를 내려받지 못했어요.' }); }
      finally { if (memo.gen === ctx.opts.generation) setWorking(''); }
    };
    const busy = working ? { text: working === 'qr' ? 'QR 코드를 내려받는 중이에요.' : '복사하는 중이에요.', tone: 'muted' } : null;
    const menu = [
      { label: '링크 다시 만들기', why: pcWhy() || ro || none, run: renew },
      { label: working === 'copy' ? '복사하는 중…' : '링크 복사', why: pcWhy() || none || busy, run: copyPicked },
      { label: 'QR 코드', why: pcWhy() || none || (n === 1 ? null : hint('QR 코드는 칸을 하나만 골랐을 때 볼 수 있어요.')), run: () => show(chosen[0]) },
      { label: working === 'qr' ? '내려받는 중…' : 'QR 코드 내려받기', why: pcWhy() || none || busy || (ctx.opts.linkQrSave ? null : { text: '이 화면에서는 내려받을 수 없어요.', tone: 'muted' }), run: saveQr }];
    const gAll = group(cells.map(keyOf)), gCol = role => group(rows.map(x => role + ':' + x.st.id));
    const head = (g, word, keys, cls) => html`<button type="button" class=${cls + (g.all ? ' att-on' : '')} aria-pressed=${pressed(g)}
      aria-label=${word + ' 칸 모두 ' + (g.all ? '선택 해제' : '선택')} onClick=${() => { if (!skipClick.current) toggle(keys); }}>${box(g)}<span>${word}</span><span class="att-hn">${g.hit + '/' + g.mine.length}</span></button>`;
    const cell = x => {
      const k = keyOf(x), sel = on(k), chip = chipOf(x), tail = when(x);
      const url = urls && urls.get(k);
      const who = x.role === 'guardian' ? '학부모' + (x.st.guardian && x.st.guardian.relation ? '(' + x.st.guardian.relation + ')' : '') : '학생';
      return html`<button type="button" key=${k} data-lk=${can(x) ? k : null} class=${'att-lg-c' + (sel ? ' att-on' : '') + (can(x) ? '' : ' att-lg-off')} aria-pressed=${sel ? 'true' : 'false'} aria-disabled=${can(x) ? null : 'true'}
        aria-label=${x.st.label + ' ' + who + ' 링크 ' + (can(x) ? (sel ? '선택 해제' : '선택') : '없음')} title=${url || null}
        onMouseDown=${ev => down(x, ev)} onMouseOver=${() => over(x)} onClick=${ev => press(x, ev)}>
        <span class="att-lg-url">${url || '—'}</span>
        <span class="att-lg-t"><${Chip} tone=${chip[0]}>${chip[1]}</${Chip}><span class="att-lg-tail">${tail}</span></span></button>`;
    };
    // RIGHT-CLICK-01: a cell (or a name cell's two cells) not chosen is chosen alone; without a link it opens nothing.
    const pickAt = t => {
      const c = t.closest('[data-lk],[data-lks]');
      const ks = c ? (c.getAttribute('data-lk') || c.getAttribute('data-lks') || '').split(' ').filter(k => live.has(k)) : [];
      if (!ks.length) return false;
      if (!ks.every(on)) setPicked(ks);
      return true;
    };
    return html`<div class="att-links att-lcard" data-service="student-link" data-ctx-more="lnk">
      <div class="att-lhead">
        <div class="att-lrow">
          <span class="att-ta"><${MoreMenu} ctx=${ctx} items=${menu} at="lnk" onAt=${pickAt} /></span></div>
        <div class="att-lrow"><span class=${'svc-status ' + tabStatus[0]}>${tabStatus[1]}</span>${known ? html`<span class="svc-status muted">${'학부모 ' + gopened + '/' + active.length + '명'}</span>` : null}
          <b class="att-lcnt">${'학생 ' + ns + '명 · 학부모 ' + ng + '명 선택'}</b></div>
      </div>
      ${known && active.length ? html`<div class="att-lgrid att-lfull" role="group" aria-label="학생 결석 신고 링크">
        ${head(gAll, '전체', cells.map(keyOf), 'att-lg-h att-lg-all')}${head(gCol('student'), '학생', rows.map(x => 'student:' + x.st.id), 'att-lg-h')}${head(gCol('guardian'), '학부모', rows.map(x => 'guardian:' + x.st.id), 'att-lg-h')}
        ${grid.map(pair => { const keys = pair.map(keyOf), g = group(keys);
          return [html`<button type="button" key=${'n' + pair[0].st.id} data-lks=${keys.join(' ')} class=${'att-lg-n' + (g.all ? ' att-on' : '')} aria-pressed=${pressed(g)}
            aria-label=${pair[0].st.label + ' 학생·학부모 칸 ' + (g.all ? '선택 해제' : '선택')} onClick=${() => { if (!skipClick.current) toggle(keys); }}>${box(g)}<span>${pair[0].st.label}</span></button>`, cell(pair[0]), cell(pair[1])]; })}</div>` : null}
    </div>`;
  }
  // INTRO-POPUP-01: a menu's introduction popup (see App). [닫기] only closes; [다시 보지 않기] also has this PC remember it.
  // Nothing is sent.
  // LINK-PROMO-GONE-01 (owner 2026-12-18 「그거 학부모 알림장에 링크보내는 페이지로 연결시켜줘」): 스마트폰 앱으로 출결 신고's popup has a
  // third button, 「링크 보내러 가기」, on the right. It closes the popup and opens 학부모 알림장 › 학생·학부모 출결 신고 앱 링크 발송
  // (setTab -> link: that screen is in the 학부모 알림장 window; on a tablet its page). It sends nothing.
  // INTRO-VIDEO-01 (owner 2026-12-18): the owner's title, the popup's video (intro.js video: a file next to intro.js, silent,
  // one loop played again and again) and the owner's sentences, one <p> a line, the owner's bold words as <strong> (intro.js
  // lines: constants of the app). LinkPromoArt (LINK-PROMO-ART-01) and the CSS pictures are gone.
  const introPlay = el => {
    if (!el) return;
    // muted as an attribute too, so every browser lets a silent video start by itself; a refused start leaves the box's colour
    el.muted = true;
    el.setAttribute('muted', '');
    try { const run = el.play(); if (run && run.catch) run.catch(() => {}); } catch (err) { /* the box keeps its colour */ }
  };
  function IntroDialog(p) {
    const ctx = p.ctx, d = p.d, I = window.TMIntro;
    const never = () => { ctx.closeDialog(); if (typeof d.never === 'function') d.never(); };
    const go = () => { ctx.closeDialog(); ctx.setTab('lnk'); };
    return html`<h4 id="att-dlg-title">${I ? I.title(d.tab) : ''}</h4>
      ${I ? html`<video key=${d.tab} class="tmi-video" src=${I.video(d.tab)} autoplay muted loop playsinline preload="auto" disablepictureinpicture aria-hidden="true" ref=${introPlay}></video>` : null}
      ${((I && I.lines(d.tab)) || []).map((line, i) => html`<p class="tmi-say" key=${i}>${line.map((part, j) => (part.strong ? html`<strong key=${j}>${part.text}</strong>` : part.text))}</p>`)}
      <${Foot}><button type="button" class="att-btn-quiet" onClick=${never}>${T.INTRO_NEVER}</button><${CancelBtn} ctx=${ctx} label=${T.INTRO_CLOSE} />${d.tab === 'rep' ? html`<button type="button" class="att-btn" onClick=${go}>${T.INTRO_LINKS}</button>` : null}</${Foot}>`;
  }
  // 링크만 새로 만들기 (owner 2026-12-01): one `issue` per chosen cell, in order, each asked once. issue ends that cell's
  // current links at once and sends nothing; the new address is seen in 링크 복사·QR. A reply that did not come back is
  // 결과 확인 필요 and is never asked again by itself (C7). No address is shown or kept here (LINK-02).
  function LinkRenewDialog(p) {
    const ctx = p.ctx, d = p.d, cells = d.cells || [];
    const [running, setRunning] = useState(false), [done, setDone] = useState(0), [result, setResult] = useState(null);
    const ns = cells.filter(x => x.role === 'student').length, ng = cells.length - ns;
    const who = [ns ? '학생 ' + ns + '명' : '', ng ? '학부모 ' + ng + '명' : ''].filter(Boolean).join(' · ');
    const run = async () => {
      if (running || result) return;
      setRunning(true);
      const made = [], failed = [], unknown = [], left = [];
      try {
        for (let i = 0; i < cells.length; i++) {
          const c = cells[i], target = c.label + ' ' + ROLE_WORD[c.role];
          if (memo.gen !== ctx.opts.generation) { left.push(target); continue; }
          let out;
          try { out = await ctx.call(LINKS, { requestId: rid('lnk'), action: 'issue', studentId: c.studentId, role: c.role, year: ctx.D.year }); }
          catch (err) { out = { unknown: true }; }
          if (out && out.status === 200) made.push(target);
          else if (!out || out.unknown) unknown.push(target);
          else failed.push({ target, why: ctx.whyOf({ kind: 'refused', status: out.status, code: out.body && out.body.error }).text });
          setDone(i + 1);
        }
      } finally {
        setResult({ made, failed, unknown, left });
        setRunning(false);
        if (memo.gen === ctx.opts.generation) ctx.read();
      }
    };
    if (result) return html`<h4 id="att-dlg-title">새로 만든 결과</h4>
      <p>${result.made.length + '칸을 새로 만들었어요.' + (result.made.length ? ' 메시지는 보내지 않았어요.' : '')}</p>
      ${result.failed.length || result.unknown.length || result.left.length ? html`<div class="att-ov-list">
        ${result.unknown.map((t, i) => html`<p key=${'u' + i}><${Chip} tone="warn">결과 확인 필요</${Chip}> ${t + ' · 새로 만들었는지 확인하지 못했어요. 다시 만들기 전에 [링크 복사·QR 코드]로 확인해 주세요.'}</p>`)}
        ${result.failed.map((x, i) => html`<p key=${'f' + i}><${Chip} tone="warn">만들지 못함</${Chip}> ${x.target + ' · ' + x.why}</p>`)}
        ${result.left.map((t, i) => html`<p class="att-muted" key=${'l' + i}>${t + ' · 계정이 바뀌어 만들지 않았어요'}</p>`)}</div>` : null}
      <${Foot}><button type="button" class="att-btn" data-autofocus="1" data-cancel="1" onClick=${ctx.closeDialog}>닫기</button></${Foot}>`;
    return html`<h4 id="att-dlg-title">${(who || '고른 사람') + '의 링크를 새로 만들까요?'}</h4><${DlgNotice} ctx=${ctx}/>
      <p>지금 쓰는 주소는 바로 쓸 수 없게 돼요. 메시지는 보내지 않아요.</p><p>새 주소는 [링크 복사·QR 코드]에서 볼 수 있어요.</p>
      ${d.skipped && d.skipped.length ? html`<div class="att-ov-list">${d.skipped.map((x, i) => html`<p class="att-muted" key=${i}>${x.target + ' · ' + x.why}</p>`)}</div>` : null}
      ${running ? html`<p class="att-faint" role="status">${'새로 만드는 중… ' + done + '/' + cells.length}</p>` : null}
      <${Foot}><${CancelBtn} ctx=${ctx} busy=${running}/><${Btn} ctx=${ctx} cls="att-btn" why=${ctx.roWhy() || (running ? { text: '만드는 중이에요.', tone: 'muted' } : !cells.length ? { text: '새로 만들 칸이 없어요.', tone: 'muted' } : null)} onClick=${run}>${running ? '만드는 중…' : '새로 만들기'}</${Btn}></${Foot}>`;
  }
  // 링크 복사 and the QR code (2026-11-16, owner): it shows the current link of one student or guardian and never
  // makes a new one by itself. The server keeps a link sealed with KMS since 2026-11-16; an older link cannot be shown.
  // Where none can be shown, [새 주소 만들기] makes one on an explicit press (it ends that role's older address; the
  // other role's link is untouched). The plaintext lives in this dialog's state only: never logged, never stored (LINK-02).
  function LinkShowDialog(p) {
    const ctx = p.ctx, d = p.d, role = d.role === 'guardian' ? 'guardian' : 'student';
    const [url, setUrl] = useState(''), [error, setError] = useState(''), [running, setRunning] = useState(true), [copied, setCopied] = useState(''), [canMake, setCanMake] = useState(false);
    useEffect(() => {
      let ended = false;
      ctx.call('/v1/data/student-links/current', { studentId: d.studentId, role, year: ctx.D.year }).then(out => {
        if (ended || memo.gen !== ctx.opts.generation) return;
        const link = out.status === 200 && out.body ? String(out.body.url || '') : '';
        if (link && SAFE_URL.test(link)) setUrl(link);
        else if (out.status === 200 && out.body && out.body.reason === 'none') { setError('만든 링크가 없어요. 새 주소를 만들 수 있어요.'); setCanMake(true); }
        else if (out.status === 200) { setError('예전 링크는 다시 볼 수 없어요. 새 주소를 만들면 예전 주소는 바로 쓸 수 없게 돼요.'); setCanMake(true); }
        else setError(out.unknown ? '링크를 읽지 못했어요. 잠시 뒤 다시 열어 주세요.' : ctx.whyOf({ kind: 'refused', status: out.status, code: out.body && out.body.error }).text);
        setRunning(false);
      });
      return () => { ended = true; };
    }, []);
    const make = async () => {
      if (running) return;
      setRunning(true);
      try {
        const out = await ctx.call(LINKS, { requestId: rid('lnk'), action: 'issue', studentId: d.studentId, role, year: ctx.D.year });
        if (memo.gen !== ctx.opts.generation) return;
        const link = out.status === 200 && out.body ? String(out.body.url || '') : '';
        if (link && SAFE_URL.test(link)) { setUrl(link); setError(''); setCanMake(false); ctx.read(); }
        else setError(out.status === 200 ? '새 주소를 만들었지만 보여 주지 못했어요. 창을 다시 열어 주세요.' : out.unknown ? '새 주소를 만들었는지 확인하지 못했어요. 창을 다시 열어 확인해 주세요.' : ctx.whyOf({ kind: 'refused', status: out.status, code: out.body && out.body.error }).text);
      } finally { if (memo.gen === ctx.opts.generation) setRunning(false); }
    };
    const copy = () => copyText(url).then(ok => setCopied(ok ? '복사했어요.' : '복사하지 못했어요. 주소를 직접 골라 복사해 주세요.'));
    const who = d.label + (role === 'guardian' ? ' 학생 학부모의' : ' 학생의');
    if (!url) return html`<h4 id="att-dlg-title">${who + ' 결석 신고 링크'}</h4><${DlgNotice} ctx=${ctx}/>
      ${running ? html`<p class="att-faint" role="status">링크를 읽는 중이에요…</p>` : html`<p class=${canMake ? '' : 'att-warn'}>${error}</p>`}
      <${Foot}><button type="button" class="att-btn-quiet" data-cancel="1" onClick=${ctx.closeDialog}>닫기</button>${canMake ? html`<${Btn} ctx=${ctx} cls="att-btn" why=${ctx.roWhy() || (running ? { text: '만드는 중이에요.', tone: 'muted' } : null)} onClick=${make}>${running ? '만드는 중…' : '새 주소 만들기'}</${Btn}>` : null}</${Foot}>`;
    return html`<h4 id="att-dlg-title">${who + ' 결석 신고 링크'}</h4>
      <div class="att-linkshow"><${QrCode} text=${url} /><div class="att-linkshow-r">
        <input class="att-linkshow-url" readOnly=${true} value=${url} aria-label="결석 신고 링크" onFocus=${ev => ev.target.select()} />
        <div class="att-ac"><button type="button" class="att-btn-quiet att-btn-sm" onClick=${copy}>링크 복사</button><span class="att-faint" role="status">${copied}</span></div>
        <p class="att-faint">${role === 'guardian' ? '학부모가 휴대폰 카메라로 QR 코드를 찍으면 바로 열려요. 이 주소는 이 학생의 학부모 전용이에요.' : '학생이 휴대폰 카메라로 QR 코드를 찍으면 바로 열려요. 이 주소는 이 학생 전용이에요.'}</p></div></div>
      <${Foot}><button type="button" class="att-btn" data-autofocus="1" data-cancel="1" onClick=${ctx.closeDialog}>닫기</button></${Foot}>`;
  }

  function QrCode(p) {
    const mod = useMemo(() => { try { return qrEncode(p.text); } catch (err) { console.error(err); return null; } }, [p.text]);
    if (!mod) return html`<p class="att-faint">QR 코드를 만들지 못했어요. 링크를 복사해 주세요.</p>`;
    const n = mod.length, q = 4, size = n + q * 2;
    let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (mod[y][x]) d += 'M' + (x + q) + ' ' + (y + q) + 'h1v1h-1z';
    return html`<svg class="att-qr" viewBox=${'0 0 ' + size + ' ' + size} width="200" height="200" role="img" aria-label="결석 신고 링크 QR 코드" shape-rendering="crispEdges">
      <rect width=${size} height=${size} fill="#fff" /><path d=${d} fill="#000" /></svg>`;
  }

  // LINK-QR-ZIP-01: one link as a PNG (600 px wide on white: the line that names whose link it is, then the code). The
  // drawing is shared/qr-card.js since PHONE-LINK-SHARE-01 (owner 2026-12-18): the phone app's [보내기] makes the same
  // picture. Only the 학부모 알림장 window's page loads that file (the link screen is there).
  const { png: qrPng, fileSafe } = window.TMQrCard || {};

  // A write to Google whose result nobody knows (a 출결 신고서, a Tasks item): the teacher says whether it is there, and the
  // program never tries it again by itself (C7).
  function EffectDecisionDialog(p) {
    const ctx=p.ctx,[answer,setAnswer]=useState(null),[error,setError]=useState(''),[running,setRunning]=useState(false);
    useEffect(()=>{let ended=false;ctx.call('/v1/data/read',{year:ctx.D.year}).then(r=>{if(!ended && memo.gen===ctx.opts.generation){if(r.status===200)setAnswer(r.body);else setError(decideError(r));}});return()=>{ended=true;};},[]);
    const effect=answer?.effects?.find(x=>x.id===p.d.effectId);
    const ready=effect && (effect.phase==='NEEDS_DECISION'||(effect.phase==='DISPATCHED_OR_UNKNOWN' && Date.parse(answer.serverNow)-Date.parse(effect.admittedAt)>=UNKNOWN_AFTER_MS));
    const decide=async choice=>{
      if(!ready||running)return;
      setRunning(true);
      try{
        ctx.set({dialogBusy:true});
        const versions=effect.targetRefs.map(ref=>{const parts=ref.split('/'), col=parts.at(-2),id=parts.at(-1);return (answer[col]||[]).find(x=>x.id===id)?.version;});
        const reply=await ctx.call('/v1/data/effects/'+effect.id+'/decide',{year:answer.year,choice,versions});
        if(memo.gen!==ctx.opts.generation)return;
        if(reply.status===200){ctx.closeDialogNow();await ctx.read();}else setError(decideError(reply));
      }finally{if(memo.gen===ctx.opts.generation){ctx.set({dialogBusy:false});setRunning(false);}}
    };
    return html`<h4 id="att-dlg-title">결과를 확인하지 못한 작업</h4><p>${effect?unknownLine({kind:effect.kind,label:spaceLabel(effect.label),at:effect.admittedAt||effect.updatedAt}):'확인 중…'}</p>
      <p class="att-muted">Google에서 직접 확인한 뒤 골라 주세요. 프로그램이 다시 시도하지 않아요.</p>
      ${error?html`<p class="att-warn">${error}</p>`:null}<${Foot}><${CancelBtn} ctx=${ctx} busy=${running}/>
      <${Btn} ctx=${ctx} cls="att-btn-quiet" why=${!ready||running?{text:'확인 중…'}:null} onClick=${()=>decide('sent')}>${effect&&effect.kind==='task'?'추가돼 있어요':'만들어져 있어요'}</${Btn}>
      <${Btn} ctx=${ctx} cls="att-btn" why=${!ready||running?{text:'확인 중…'}:null} onClick=${()=>decide('not-sent')}>${effect&&effect.kind==='task'?'추가되지 않았어요':'만들어지지 않았어요'}</${Btn}></${Foot}>`;
  }
  // PARENT-NOTICE-04: the screens of the 학부모 알림장 window (family.js; only its page loads that file). They draw with the
  // frame's own parts, so a button, a chip, a menu and a popup are the same as on every other screen.
  const FAMILY = window.TMFamily ? window.TMFamily.make({ html, useState, useEffect, useLayoutEffect, useRef, Btn, Chip, MoreMenu, Pager, Foot, CancelBtn, NoticeSlot, DlgNotice, AiMark, NC: window.TMNoticeCard.make({ html, render, cssLinked: !!WEB }), atLong, hint }) : null;
  function mount(container, options) {
    const opts = Object.assign({}, options, { controller: {}, mountId: ++memo.mountSeq, generation: memo.gen });
    neisOn = typeof opts.neisAuto === 'function' && !!window.TMNeisAuto;
    uiEvent(opts, 'mount');
    container.textContent = '';
    render(html`<${TopBoundary} opts=${opts}><${App} opts=${opts} /></${TopBoundary}>`, container);
    return { read() { opts.controller.current?.read?.(); }, close() { opts.controller.current?.close?.(); }, jump(tab) { opts.controller.current?.jump?.(tab); }, welcome() { opts.controller.current?.welcome?.(); }, canLeave() { return !opts.controller.current || opts.controller.current.canLeave(); }, hasDialog() { return !!opts.controller.current?.hasDialog(); }, back() { return !!opts.controller.current?.back?.(); }, unmount() { uiEvent(opts, 'unmount'); render(null, container); container.textContent = ''; } };
  }
  return { mount, connectWork, forget };
 }
 const attendance = createAttendanceModule();
 const cards = {};
 const forgetWindow = attendance.forget;
 attendance.forget = () => { forgetWindow(); Object.values(cards).forEach(card => card.forget()); };
 attendance.mountCard = (container, options) => (cards[options.card] || (cards[options.card] = createAttendanceModule())).mount(container, options);
 window.TMAttendance = attendance;
})();
