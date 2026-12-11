/* 출결 창과 Google Chat 보내기 창 (서버 출결 P2, 2026-11-27 WIN-SPLIT-01: one module, two windows). Port of sheet-dashboard/dashboard.js to the server data model,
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
                             ({ studentId?, label?, focusEmail? }), brity, profile, relogin, reapprove,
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

   Server values are rendered only as text nodes or attributes (SHEET-DASH-04). A student's email never
   leaves prepare(): the screens only know whether one is registered (R17). */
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
  const { spaceLabel, CATS, KINDS, PERIODS, DOCV, MONTHS, CAT_COLOR, WD, UNKNOWN_AFTER_MS, pad, isDateKey, ymd, dObj, iso, addDays, lastDayOf, monthEnd, ymAdd, dow, md, monOf, span, mondayOf, kst, lastHangul, josaRo, josaEul, calendarFor, prepare, isMenses, KIND_OF, reportOf, reportRivals, pairRivals, classLabelOf, periodNow, matchQ, cmpRows, sheetRows, sheetUndated, lastYmWithRows, summaryRows, buckets, neisMonth, NEIS_KINDS, NEIS_CATS, REPORT_KIND, reportGroups, remSends, QR_ECC_M, QR_BLOCKS_M, qrRawModules, qrDataBytes, qrMul, qrDivisor, qrRemainder, qrEncode, LOG_RESULT, logTone, logNumber, logBatch, LOG_BATCH_NAME, logBatchName, sendLogGroups } = window.TMAttCore;

  const DOC_BULK = ['그대로', '제출', '미제출', '해당없음', '(비움)'];
  const HOL_KINDS = ['공휴일', '대체공휴일', '선거일', '재량휴업일', '개교기념일', '기타'];
  const SAFE_URL = /^https:\/\/[^\s/$.?#].[^\s]*$/i;
  const LIMIT_TICKED = 200, LIMIT_DELETE = 100, MI_LIST_LIMIT = 12;
  const FOCUS_CHECK_DELAY_MS = 400, CHECK_EVERY_MS = 30 * 60 * 1000, FLASH_MS = 2000, TOAST_MS = 2600, UNDO_MS = 15000;
  const ATT = '/v1/data/attendance', HOL = '/v1/data/holidays', SET = '/v1/data/settings';
  const READ = '/v1/data/read', CHECK = '/v1/data/check', TASKLISTS = '/v1/data/targets/tasklists';
  const REPORTS = '/v1/data/student-reports', LINKS = '/v1/data/student-links';
  // 2026-11-27 (owner, WIN-SPLIT-01): two windows share this module. 출결 holds the record tabs; Google Chat 보내기 holds
  // every tab that sends through Google Chat. 조치할 일 is gone: its lines are in 연결 → 출결 (WORK-CONNECT-01).
  const TABS = [['rec', '월별 출결 현황 기록 시트'], ['rep', '학생·학부모가 직접 신고한 출결을 대시보드에 기록하기'], ['sum', '종합'],
    // LEFT-MENU-02 (owner 2026-12-09): two screens moved out of [더보기] into the left menu.
    ['mkrep', '출결 신고서 만들기'], ['neis', '월별 출결 나이스 자동 입력'],
    ['miss', '신고서·첨부서류 독려 문자 발송'], ['lnk', '학생·학부모 출결 신고 앱 링크 발송'], ['msg', '학생·학부모 알림장 발송'],
    ['log', 'Google Chat 발송기록'],
    // WIN-TOOL-01 (stage 3): the three views of the chosen note in the 도우미 window (notes.js draws them).
    ['original', '메시지 원문'], ['summary', '첨부파일 포함 내용 요약정리'], ['record', '등록내역 Calendar · Tasks']];
  // 2026-12-08 (owner, WIN-TOOL-01): 출결관리 is its own top-level window and holds every attendance screen, the two that
  // send through Google Chat and the log of what it sent. Google Chat 보내기 keeps only the 안내 tab (Brity notices), on Home.
  // Stage 3: the 도우미 window ("note") holds the notes (three views of the chosen note, notes.js), the 안내 screen moved
  // from Home's Google Chat 보내기 overlay (gone) and the log of the notices it sent.
  const WINDOWS = { att: { name: '출결관리', tabs: ['rec', 'rep', 'mkrep', 'neis', 'sum', 'miss', 'lnk', 'log'] },
    note: { name: '경기도교육청 Brity messenger 도우미', tabs: ['original', 'summary', 'record', 'msg', 'log'] } };
  const NOTE_VIEWS = ['original', 'summary', 'record'];
  // MENU-LEFT-01 (owner 2026-12-08): the left menu of the 출결관리 window. [tab, short name, icon]; the screen's full name
  // (TABS) is the big title over the content. Under NARROW_BELOW px the menu starts folded and opens over the content.
  // LEFT-MENU-02 (owner 2026-12-09): the group names are rows of the menu's own size, bold, with the group's icon; the rows
  // under them are indented (as 쪽지 목록 in the 도우미 window). [tab, short name, icon, kind, ai] — ai: the screen is an AI
  // feature, marked 「AI」 right of its name and its title.
  const MENU = [['출결 기록', [['grp-rec', '출결 기록', 'calendar', 'group'], ['rec', '월별 출결 현황 기록 시트', 'table', 'sub', 1], ['rep', '스마트폰 앱으로 출결 신고', 'phone', 'sub', 1],
      ['mkrep', '출결 신고서 만들기', 'file', 'sub'], ['neis', '월별 출결 나이스 자동 입력', 'grid', 'sub'], ['sum', '종합', 'chart', 'sub']]],
    ['Google Chat 보내기', [['grp-chat', 'Google Chat 보내기', 'chat', 'group'], ['miss', '신고서·첨부서류 독려 문자 발송', 'bell', 'sub'], ['lnk', '학생·학부모 출결 신고 앱 링크 발송', 'send', 'sub'], ['log', 'Google Chat 발송기록', 'history', 'sub']]]];
  // The 도우미 window's menu (owner 2026-12-08): 「쪽지 목록」 is a parent row, not a screen (a press shows 메시지 원문); its three
  // indented rows are the views of the chosen note. [tab, short name, icon, 'parent' | 'sub']
  const NOTE_MENU = [['', [['notes', '쪽지 목록', 'list', 'parent'], ['original', '메시지 원문', 'file', 'sub'], ['summary', '첨부파일 포함 내용 요약정리', 'summary', 'sub', 1],
    ['record', '등록내역 Calendar · Tasks', 'calplus', 'sub', 1],
    // LEFT-MENU-02 (owner 2026-12-09): the notice screen and the log sit under 「Google Chat 보내기」 as in 출결관리.
    ['grp-chat', 'Google Chat 보내기', 'chat', 'group'], ['msg', '학생·학부모 알림장 발송', 'users', 'sub', 1], ['log', 'Google Chat 발송기록', 'history', 'sub']]]];
  // The screens marked 「AI」 (their title too).
  const AI_TABS = new Set([].concat(...MENU.concat(NOTE_MENU).map(g => g[1])).filter(r => r[4]).map(r => r[0]));
  const AiMark = () => html`<span class="att-ai" title="AI 기능">AI</span>`;
  const NARROW_BELOW = 1100;
  const framed = opts => !!opts && opts.frame === 'window' && !opts.card;
  const winOf = opts => (opts && opts.window === 'note' ? 'note' : 'att');
  const tabsOf = opts => WINDOWS[winOf(opts)].tabs.map(k => TABS.find(t => t[0] === k));
  // The window a tab lives in: a jump to a tab of the other window goes through openLinked.
  const windowOfTab = k => (k !== 'log' && WINDOWS.note.tabs.indexOf(k) >= 0 ? 'note' : 'att');

  const T = {
    RO: '서버에 연결되면 쓸 수 있어요.',
    PICK: '먼저 표에서 줄을 골라 주세요.',
    // The 미제출 tab has student cards, not one table: both of its buttons say this (owner 2026-12-03).
    PICK_ABOVE: '먼저 위에서 줄을 골라 주세요.',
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
  // The 「등록」 column (owner 2026-12-08): who put the row in. AI for an AI entry; 학생 or 학부모 for a report from the
  // phone, by the reporter the report itself records (a report no longer in the answer keeps the word 학생 of the row's
  // source, as before); blank for a row the teacher typed.
  const sourceMark = (r, D) => {
    if (!r) return null;
    if (r.student) { const rep = r.reportId && D ? D.reports.find(x => x.id === r.reportId) : null, g = !!rep && rep.reporter === 'guardian'; return html`<span class="att-ai-mark" title=${g ? '학부모 결석 신고' : '학생 결석 신고'}>${g ? '학부모' : '학생'}</span>`; }
    return r.ai ? html`<span class="att-ai-mark" title="AI 출결 입력">AI</span>` : null;
  };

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
    periodBad: r => (!!r.period && PERIODS.indexOf(r.period) < 0) || !!rawOf(r, 'period'),
    docBad: (r, f) => (DOCV.indexOf(r[f]) < 0) || !!rawOf(r, f === 'g' ? 'reportStatus' : 'attachmentStatus'),
    // needsReview: a null date or a value outside the lists.
    review: r => r.needsReview || !r.date || E.catBad(r) || E.kindBad(r) || E.periodBad(r) || E.docBad(r, 'g') || E.docBad(r, 'h'),
    remProblem: r => r.remUnknown || (!!r.reminder && r.reminder.state === '실패'),
    needs: r => !r.deletedAt && (E.missing(r) || E.remProblem(r) || !E.inRoster(r) || E.review(r)),
    canDelete: r => !r.deletedAt && !(r.reminder && r.reminder.state === '발송중'),
    // A paper reminder the server will send now; one already sent may go again (owner 2026-11-13).
    remSendable: r => !r.deletedAt && !!r.date && E.missing(r) && E.inRoster(r) && !!r.st.hasEmail && !r.remUnknown
      && (!r.reminder || !r.reminder.state || r.reminder.state === '보냄'),
  };
  // Why no paper reminder can go for these rows, or null when one can (owner 2026-11-13: never a bare 0건).
  function remWhy(rows) {
    const live = rows.filter(r => !r.deletedAt && E.missing(r));
    if (live.some(E.remSendable)) return null;
    if (!live.length) return { text: '미제출 서류가 있는 줄이 없어요.', tone: 'muted' };
    if (live.some(r => r.remUnknown)) return { text: '보낸 결과를 확인하지 못한 독려가 있어요. 그 학생 칸의 [확인하기]로 먼저 확인해 주세요.' };
    if (live.some(r => r.reminder && r.reminder.state === '실패')) return { text: '보내지 못한 독려예요. [더보기]의 [다시 보내기]로 보내 주세요.' };
    if (live.some(r => r.reminder && r.reminder.state === '발송중')) return { text: '독려를 보내는 중이에요.', tone: 'muted' };
    if (live.some(r => r.st && !r.st.hasEmail)) return { text: '학생·학부모 명단에 이 학생의 이메일이 없어요. 학생·학부모 명단에서 이메일을 넣어 주세요.' };
    return { text: '보낼 독려가 없어요.', tone: 'muted' };
  }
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

  /* What needs the teacher, by where it is shown (WIN-SPLIT-01): rep in 출결, miss/s3 in Google Chat 보내기 (and the notices of today, which are this PC's records), s1 and s5 in 연결 → 출결. */
  function workItems(D) {
    const s1 = [], nowMs = Date.parse(String(D.raw.serverNow || ''));
    D.effects.filter(x => x.phase === 'NEEDS_DECISION' || (x.phase === 'DISPATCHED_OR_UNKNOWN' && !(nowMs - Date.parse(String(x.admittedAt || x.updatedAt || '')) < UNKNOWN_AFTER_MS)))
      .forEach(x => s1.push({ t: 'effect', k: 'e:' + x.id, id: x.id, label: spaceLabel(x.label), at: x.admittedAt || x.updatedAt || '', kind: x.kind, refs: x.targetRefs }));
    D.importChecks.forEach(x => s1.push({ t: 'legacy', k: 'i:' + x.id, checkId: x.id, at: x.at || '' }));
    D.earlierOpen.forEach(x => s1.push({ t: 'earlier', k: 'y:' + x.year, year: x.year, n: x.count }));
    const byStudent = new Map();
    D.rows.filter(r => r.date && E.missing(r) && E.inRoster(r)).forEach(r => {
      if (!byStudent.has(r.studentId)) byStudent.set(r.studentId, []);
      byStudent.get(r.studentId).push(r);
    });
    const s4 = Array.from(byStudent.entries()).map(e => ({ id: e[0], label: e[1][0].label, st: e[1][0].st, rows: e[1].sort((a, b) => (a.date < b.date ? -1 : 1)) }))
      .sort((a, b) => (a.rows[0].date < b.rows[0].date ? -1 : a.rows[0].date > b.rows[0].date ? 1 : a.st.n - b.st.n));
    // A row whose student is not in the roster is flagged in 출결기록하기 (명단에 없음); a message to review is listed in its send tab.
    const s5 = [];
    const noEmail = D.students.filter(s => !s.hasEmail && s.status === '재적');
    if (noEmail.length) s5.push({ t: 'email', k: 'email', list: noEmail });
    const missRows = s4.reduce((a, g) => a + g.rows.length, 0);
    // OLD-TEXT-GONE-01 (owner 2026-11-30): rows of text typed before 2026-11-27 that the server still holds are not
    // shown, counted or sent anywhere in this window.
    // Failed paper reminders belong to the 미제출 tab, which sent them.
    // One line per failed send: a student's dates go in one message (owner 2026-11-13), so one effect can hold several rows.
    const s3rBy = new Map();
    D.rows.filter(r=>r.reminder?.state==='실패').forEach(r=>{ const k=r.reminder.effectId||r.id; if(!s3rBy.has(k)) s3rBy.set(k,{id:r.id,ids:[],label:r.label,effectId:r.reminder.effectId,mode:'reminders'}); s3rBy.get(k).ids.push(r.id); });
    const s3r = [...s3rBy.values()];
    const s7 = D.effects.filter(x=>(x.phase==='CLAIMED' && x.leaseUntil>nowMs) || (x.phase==='DISPATCHED_OR_UNKNOWN' && nowMs-Date.parse(x.admittedAt)<UNKNOWN_AFTER_MS));
    // AL9 (MAIN §7.13): student DMs the server could not turn into a row by itself.
    const s9 = (D.raw.intakeItems || []).filter(x => x.state === 'review').sort((a, b) => String(a.sentAt).localeCompare(String(b.sentAt)))
      .map(x => ({ id: x.id, k: 'q:' + x.id, label: D.byId.get(x.studentId)?.label || spaceLabel(x.studentLabel), date: x.date, text: x.text || '', code: x.reasonCode || '', studentId: x.studentId, sentAt: String(x.sentAt || '') }));
    const catchUp = D.doc && D.doc.intakeCatchUp;
    // AL10 (2026-11-11 design §6.3): a student's submission waits for the teacher's 기록하기 (O5).
    const s10 = D.reports.filter(x => x.state === 'submitted');
    // Each tab counts only its own lines. workCount is what 연결 → 출결 lists (WORK-CONNECT-01). A send in progress
    // is no task.
    const workCount = s1.length + s5.length;
    const repCount = s10.length + s9.length, missCount = s4.length + s3r.length;
    // LNK-COUNT-01 (owner 2026-12-11 「링크발송 오른쪽에는 미발송이 있어도 노란색 동그라미 숫자가 안뜨긴 하네. 뜨게 해줘.」): the
    // links the card shows as 미발송 (or with no link yet) that [링크 보내기] can send: a cell without a Google email
    // cannot go by Chat and is not counted, so the count can reach 0. Sent, in progress, unknown and refused cells are not 미발송.
    const lnkKnown = 'studentLinks' in D.raw, lnkActive = D.students.filter(s => s.status === '재적');
    const lnkUnsent = { student: 0, guardian: 0 };
    let lnkReached = 0;
    if (lnkKnown) lnkActive.forEach(st => ['student', 'guardian'].forEach(role => {
      const x = linkStateOf(D, st, role);
      if ((x.state === 'copied' || x.state === 'none') && x.email) lnkUnsent[role] += 1;
      else if (x.state !== 'copied' && x.state !== 'none') lnkReached += 1;
    }));
    const lnkCount = lnkUnsent.student + lnkUnsent.guardian;
    return { s1, s3r, s4, s5, s7, s9, s10, catchUp, missRows, workCount, repCount, missCount, lnkKnown, lnkActive: lnkActive.length, lnkUnsent, lnkReached, lnkCount, partial: !D.complete };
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
    return { count: W.workCount, undecided: W.s1.length, noEmail: W.s5.length ? W.s5[0].list.length : 0 };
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
      if (s.label === q || s.raw === q || s.name === q) return 0;
      if (s.label.indexOf(q) === 0 || s.raw.indexOf(q) === 0 || s.name.indexOf(q) === 0) return 2;
      return s.label.indexOf(q) >= 0 || s.raw.indexOf(q) >= 0 ? 3 : 9;
    };
    return list.map(s => [rank(s), s]).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0] || a[1].n - b[1].n).map(x => x[1]);
  }
  function resolveStudent(D, text) {
    const q = studentQuery(text), found = findStudents(D, text);
    if (!q || !found.length) return null;
    const exact = found.filter(s => s.label === q || s.raw === q || s.name === q || (/^\d+$/.test(q) && s.n === Number(q)));
    return exact.length === 1 ? exact[0] : found.length === 1 ? found[0] : null;
  }
  const dateInYear = (date, D) => isDateKey(date) && date >= D.cal.start && date <= D.cal.end;
  /* SHEET-PLUS-01 (owner 2026-12-11 「맨 아래 … 직접 수기로 입력하거나 하는 그런 기능 자체를 없애버려」): the sheet's bottom
     input row is gone; a new row is entered in the [+] popup 「출결 입력」. The popup's form: today's date on today's
     month; 구분 and 종류 start empty and must be picked (NEWROW-BLANK-01); 신고서 and 첨부 start 미제출. */
  const plusDefaults = (D, rec) => ({ studentText: '', start: D && D.cal.inYear && rec.ym === D.cal.thisYm ? md(D.today) : '', end: '', cat: '', kind: '', periods: [], reason: '', g: '미제출', h: '미제출' });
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
    if (f.period !== undefined && f.period !== r.period) out.period = f.period;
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
  document.addEventListener('contextmenu', ev => {
    const t = ev.target, area = t && t.closest ? t.closest('[data-ctx-more]') : null;
    if (!area || t.closest('textarea,select,[contenteditable="true"]')) return;
    if (t.matches('input:not([type="checkbox"])') && (t === focusBeforeRight || !t.closest('tr[data-rid]'))) return;
    const open = moreAt.get(area.getAttribute('data-ctx-more'));
    if (!open) return;
    ev.preventDefault();
    open(ev.clientX, ev.clientY, t);
  });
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
      document.addEventListener('keydown', key, true);
      return () => { document.removeEventListener('mousedown', away, true); document.removeEventListener('keydown', key, true); };
    }, [open, at]);
    const items = (p.items || []).filter(Boolean);
    // SHEET-PLUS-01 (owner 2026-12-11): `bare` shows no [더보기] button; the same items open on a right-click. The button
    // stays for the keyboard and screen readers, out of sight until it takes the keyboard focus (att-more-sr).
    return html`<span class=${'att-mwrap' + (p.bare ? ' att-mwrap-bare' : '')} ref=${box}><button type="button" class=${'att-more' + (p.bare ? ' att-more-sr' : '')} aria-haspopup="menu" aria-expanded=${open ? 'true' : 'false'}
        aria-label=${p.label || (p.bare ? '줄 작업' : '더보기')} title=${p.bare ? null : '더보기'} onClick=${() => { setAt(null); setOpen(!open); }}>${MORE_DOTS}</button>
      ${open ? html`<span class=${'att-mmenu' + (at ? ' att-mmenu-at' : '')} ref=${pop} style=${at ? 'left:' + at.x + 'px;top:' + at.y + 'px' : null} role="menu">${items.map((it, i) => html`${it.line ? html`<span class="att-msep" role="separator" key=${'s' + i}></span>` : null}
        <button type="button" key=${i} role="menuitem" class=${'att-mi' + (it.danger ? ' att-mi-danger' : '')} aria-disabled=${it.why ? 'true' : null} title=${it.why ? it.why.text : null}
          onClick=${() => { setOpen(false); if (it.why) ctx.explain(it.why); else it.run(); }}>${it.label}</button>`)}</span>` : null}</span>`;
  }
  /* LIST-PAGE-01 (owner 2026-12-08): a list longer than ten rows is paged. Number buttons; 「이전」·「다음」 at the ends
     are plain words, not buttons with a box. `page` is 0-based. Nothing is drawn for a single page. */
  const PAGE_ROWS = 10;
  function Pager(p) {
    const pages = p.pages, page = p.page;
    if (pages <= 1) return null;
    const from = Math.max(0, Math.min(page - 3, pages - 7)), nums = [];
    for (let i = from; i < Math.min(pages, from + 7); i++) nums.push(i);
    const word = (label, to) => html`<button type="button" class="att-pgt" aria-disabled=${to < 0 || to >= pages ? 'true' : null} onClick=${() => { if (to >= 0 && to < pages) p.set(to); }}>${label}</button>`;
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
  const memo = { reportDup: {}, places: {}, aiText: '', aiq: [], aiWorker: null, aiListener: null, aiReplays: new Set(), locks: {}, drafts: {}, rowNote: {}, seq: 0, mountSeq: 0, gen: 1 };
  function forget() {
    memo.aiq.forEach(e => uiEvent(e.owner || {}, 'removed', { queueId: e.id, stage: 'removed', state: 'removed' }));
    memo.gen += 1; memo.reportDup = {}; memo.places = {}; memo.aiText = ''; memo.aiq = []; memo.aiWorker = null; memo.aiListener = null; memo.aiReplays = new Set(); memo.locks = {}; memo.drafts = {}; memo.rowNote = {};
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
    const start = !opts.card && tabs.indexOf(opts.startTab) >= 0 ? opts.startTab : '';
    const place = opts.card || start ? null : memo.places[win] || null;
    if (!opts.card) memo.places[win] = null;
    // A note's fix belongs to the mount that made it.
    const notes = {};
    Object.keys(memo.rowNote).forEach(k => { notes[k] = { text: memo.rowNote[k].text, tone: memo.rowNote[k].tone }; });
    memo.rowNote = notes;
    return {
      snap: opts.initialRead && opts.initialRead.year && opts.initialRead.complete === true ? opts.initialRead : null,
      reading: false, readError: '', stateNote: '', net: 'ok', readAt: '',
      tab: start || (place && tabs.indexOf(place.tab) >= 0 ? place.tab : tabs[0]), view: place ? place.view : newView(), rec: place ? place.rec : newRec(),
      restoreTop: place && place.tab !== 'rec' ? place.scrollTop : 0,
      sheetGo: place && place.tab === 'rec' ? { seq: 1, top: place.scrollTop } : { seq: 1, center: true, focus: true },
      sel: new Set(), anchor: null, notice: null, dialog: null, dialogBusy: false, dlgNotice: null, lb: null, pop: null, toast: null,
      busy: {}, pendingDoc: {}, locks: memo.locks, flash: {}, remotePending: false,
      drafts: memo.drafts, rowNote: notes,
      s4all: false, s4rows: {}, miAll: false, short: false,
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
    const s4 = { list: null };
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
      // HINT-TOAST-01: a hint is the toast. Inside a dialog it stays the dialog's line, and it never replaces a live undo.
      if (why.hint && !st().dialog && !(st().toast && st().toast.act)) { toast(why.text); return; }
      if (st().dialog) set({ dlgNotice: why }); else set({ notice: why });
      announce(why.text);
    }
    function savePlace() {
      const S = st(), box = S.tab === 'rec' ? sheetRef.current : bodyRef.current;
      memo.places[winOf(opts)] = { tab: S.tab, view: S.view, rec: S.rec, scrollTop: box ? box.scrollTop : 0 };
    }
    const queueActive = () => memo.aiq.some(e => e.state === 'waiting' || e.state === 'running');
    // A link closes this window and opens the target; the next mount returns to this tab, scroll and filters, without the selection (Q27 default).
    async function link(target, confirmed) {
      // WIN-TOOL-01: the 출결관리 window stays open behind the card a link opens on Home, so nothing is left here.
      if (target.kind !== 'external' && !framed(opts)) {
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
      if (o.manual) s4.list = null;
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
      if (WINDOWS[winOf(opts)].tabs.indexOf(k) < 0) { link({ kind: windowOfTab(k) === 'note' ? 'note-window' : 'attendance-window', tab: k }); return; }
      if (S.tab !== k) {
        // REPORT-FIX-JUMP-01: leaving the sheet saves the row being edited, as closing the window does, so a 교시 just
        // picked is saved before the 신고서 screen makes the 신고서 again.
        if (S.tab === 'rec' && activeKey) { const left = activeKey; activeKey = null; leaveRow(left); }
        s4.list = null;
        set({ tab: k, sel: new Set(), anchor: null, notice: null, setEdit: null, s4all: false, s4rows: {}, miAll: false, lb: null, pop: null });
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
      return D ? sheetRows(D, st().rec).map(r => r.id) : [];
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
      set({ pop: Object.assign({ key, field: 'student', el, items, act: text.trim() ? 0 : -1, pick }, placePop(el, items.length, 120)), lb: null });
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
    function openLB(el, r, f) {
      const S = st();
      if (S.lb && S.lb.el === el) { set({ lb: null }); return; }
      const act = Math.max(0, DOC_OPTIONS.findIndex(o => o[0] === r[f]));
      set({ lb: Object.assign({ el, id: r.id, f, options: DOC_OPTIONS, cur: r[f], act }, placeList(el, DOC_OPTIONS.length)), pop: null });
    }
    function openCellList(el, key, field, value) {
      const S = st();
      if (S.lb && S.lb.el === el) { set({ lb: null }); return; }
      const options = sheetOptions(field);
      const act = Math.max(0, options.findIndex(o => o[0] === value));
      set({ lb: Object.assign({ el, sheet: { key, field }, options, cur: value, act }, placeList(el, options.length)), pop: null });
    }
    function closeLB(refocus) {
      const lb = st().lb;
      if (!lb) return;
      set({ lb: null });
      if (refocus && lb.el && document.contains(lb.el)) lb.el.focus();
    }
    async function pickLB(v) {
      const lb = st().lb, D = data();
      if (!lb || !D) return;
      set({ lb: null });
      if (lb.el && document.contains(lb.el)) lb.el.focus();
      if (lb.sheet) {
        if (v !== lb.cur) editCell(lb.sheet.key, { [lb.sheet.field]: v });
        return;
      }
      const r = D.rowById.get(lb.id), f = lb.f;
      if (r && r[f] !== v) await setDoc(r, f, v);
    }
    async function setDoc(r, f, value) {
      const label = f === 'g' ? '신고서' : '첨부';
      const pendKey = r.id + ':' + f;
      set(prev => ({ busy: Object.assign({}, prev.busy, { [r.id]: true }), pendingDoc: Object.assign({}, prev.pendingDoc, { [pendKey]: value }), notice: null }));
      try {
        const body = { action: 'status', rows: [{ recordId: r.id, version: r.version }] };
        body[f === 'g' ? 'reportStatus' : 'attachmentStatus'] = value;
        const out = await runWrite({ route: ATT, body, lockKey: 'row:' + r.id, rowIds: [r.id] });
        if (!alive.current) return;
        if (out.kind === 'ok') {
          const fields = {};
          fields[f === 'g' ? 'reportStatus' : 'attachmentStatus'] = value;
          fields.reminder = null;
          patchRows(out.body.rows, fields);
          const word = value || '비움';
          toast(label + '를 ‘' + word + '’' + josaRo(word) + ' 바꿨어요.');
          flash([r.id]);
          read();
        } else {
          explain(whyOf(out));
        }
      } finally {
        if (alive.current) {
          set(prev => {
            const busy = Object.assign({}, prev.busy), pendingDoc = Object.assign({}, prev.pendingDoc);
            delete busy[r.id];
            delete pendingDoc[pendKey];
            return { busy, pendingDoc };
          });
        }
      }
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
      if (kind === 'gemini-key') return { label: '기본 설정 → 개인 구독 중인 AI 연결 열기', run: () => link({ kind: 'brity' }) };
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
    // REPORT-CARD-01: the same checks for the sentence of a student note row (its own box, not the entry bar's).
    function aiNoteBlock(value) {
      const ro = roWhy();
      if (ro) return ro;
      const c = aiCause();
      if (c && !c.soft) return c;
      return aiTextBlock(value);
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
    function finishAi(entry, out) {
      const result = patch => patchQ(entry.id, Object.assign({ msg: '', fix: null, head: '', lines: [], retry: false, replay: null, hidden: false, outcome: out }, patch));
      if (out.state === 'applied') {
        const before = data() ? data().rowById : new Map();
        const ids = out.rows.map(x => x.recordId).filter(Boolean);
        const lines = out.updated ? out.rows.map(x => aiChangeLine(x, before.get(x.recordId))) : out.rows.map(aiRowDisplay).map(recLine);
        result({ state: 'applied', head: out.message, lines });
        // REPORT-CARD-01 (owner 2026-12-08): the sentence came from a student note row and the AI input wrote its row(s),
        // so the note is closed as an entered row closes it: resolve `entered`, asked once. An answer
        // other than 200 leaves the note in the list; nothing is asked again by itself (C7).
        if (entry.intakeItemId) call('/v1/data/intake/resolve', { itemId: entry.intakeItemId, action: 'entered' }).then(r => {
          if (!alive.current) return;
          if (r.status === 200) readSoon(); else toast('출결 기록에는 입력했어요. 이 쪽지는 목록에 남아 있어요. ✕를 눌러 빼 주세요.');
        });
        // 입력함 shows for a few seconds and clears; nothing about it is kept.
        setTimeout(() => dismissAi(entry.id), Math.max(0, (entry.doneAt || Date.now()) + AI_DONE_MS - Date.now()));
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
        result({ state: 'blocked', msg: out.message || T.AI_FAILED, fix: aiFix(out.fix, out.calendarYear), retry: true });
      } else if (out.state === 'stale') {
        result({ state: 'check', msg: T.STALE, retry: true });
        read();
      } else if (out.state === 'expired') {
        result({ state: 'not-entered', retry: true });
      } else if (out.state === 'unavailable') {
        result({ state: 'unavailable', msg: out.message || T.RO, retry: true });
        check();
      } else if (out.state === 'signin_required') {
        result({ state: 'check', msg: T.SESSION, fix: { label: '다시 로그인', run: relogin }, retry: true });
        set({ net: 'session' });
      } else {
        // ATT-DUP-NOTE-01: a sentence that is already recorded shows the message alone, without 그 줄 보기 or 다시 입력.
        if (out.code === 'ATTENDANCE_DUPLICATE') result({ state: 'check', msg: T.AI_DUPLICATE });
        else result({ state: 'check', msg: out.message || T.AI_FAILED, retry: true });
      }
    }
    function settleAi(entry, out) {
      try {
        finishAi(entry, out);
      } catch (err) {
        console.error(err);
        patchQ(entry.id, { state: 'check', msg: T.AI_FAILED, fix: null });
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
      // 확인 필요 lines stay until the next sentence goes in; a sentence still open (대기, 처리 중, 결과 확인 못 함) never leaves, and 입력함 leaves by its own timer.
      updateQ(list => list.filter(e => e.intakeItemId || ['blocked', 'check', 'not-entered', 'unavailable'].indexOf(e.state) < 0).concat(entry));
      uiEvent(opts, 'queued', { queueId: entry.id, stage: 'queued', state: 'queued' });
      pumpAcceptedAi();
      return true;
    }
    // REPORT-CARD-01: [AI로 입력] of a student note row. The same queue, worker and answer handling as the entry bar; the
    // entry carries the note's id so that an applied answer closes the note. An earlier 확인 필요 line of this note leaves.
    function queueAiNote(value, it) {
      const text = String(value || '').trim();
      if (!data() || !text || !it || !it.id) return false;
      if (memo.aiq.some(e => e.intakeItemId === it.id && ['waiting', 'running', 'completed', 'settling', 'uncertain'].indexOf(e.state) >= 0)) return false;
      dropUndo();
      memo.seq += 1;
      const month = (it.date && it.date.slice(0, 7)) || (st().rec && st().rec.ym) || (data().cal && data().cal.thisYm) || kst(new Date().toISOString()).slice(0, 7);
      const entry = { id: memo.seq, text, year: data().year, month, run: opts.aiInput, owner: opts, intakeItemId: it.id, state: 'waiting', msg: '', fix: null, head: '', lines: [], retry: false, replay: null };
      uiEvent(opts, 'submit', { queueId: entry.id, stage: 'submit' });
      set({ notice: null, aiNoKey: false });
      updateQ(list => list.filter(e => !(e.intakeItemId === it.id && ['blocked', 'check', 'not-entered', 'unavailable', 'applied'].indexOf(e.state) >= 0)).concat(entry));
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
      }
      set({ aiq: memo.aiq });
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
    function s4Groups(W, D) {
      if (!s4.list) s4.list = W.s4.map(g => ({ id: g.id, ids: g.rows.map(r => r.id) }));
      const known = new Set(s4.list.map(g => g.id));
      W.s4.forEach(g => { if (!known.has(g.id)) s4.list.push({ id: g.id, ids: g.rows.map(r => r.id) }); });
      return s4.list.map(g => {
        const now = (W.s4.find(x => x.id === g.id) || { rows: [] }).rows;
        const ids = new Set(g.ids.concat(now.map(r => r.id)));
        const rows = Array.from(ids).map(id => D.rowById.get(id)).filter(r => r && !r.deletedAt).sort((a, b) => (a.date < b.date ? -1 : 1));
        return { id: g.id, st: D.byId.get(g.id), label: rows.length ? rows[0].label : '', rows };
      }).filter(g => g.rows.length);
    }

    /* ---------- AL10 student reports (2026-11-11 design §6.2, §13.1, §15) ---------- */
    // 기록하기 and 수정해서 기록 are one route: record, with the teacher's edits for the latter. One press, one
    // requestId. A lost answer locks the line as 기록 결과 확인 중 and ↻ replays the same requestId (replayLocks,
    // G4); it is never shown as recorded before a confirmed answer (C7).
    async function recordReport(rep, edits) {
      const key = 'report:' + rep.id;
      if (memo.locks[key] || st().busy[key]) return { kind: 'busy' };
      if (!rep.cat && !(edits && edits.category)) { openDialog({ kind: 'report-edit', rep }); return { kind: 'busy' }; }
      setIn('busy', { [key]: true });
      const body = { action: 'record', reportId: rep.id, version: rep.version };
      if (edits && Object.keys(edits).length) body.edits = edits;
      // Owner 2026-11-16: recording this one sets aside the other role's pending reports for the same dates,
      // which the card shows side by side. The server checks they are exactly those.
      const others = reportRivals(rep, data());
      if (others.length) body.setAside = others.map(x => x.id);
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
      set, setIn, announce, toast, dropUndo, flash, explain, link, relogin, reapprove, roWhy, rowWhy, lockedRow, call, read, check, flushRemote,
      runWrite, whyOf, patchSnap, patchRows, moveRows, manualRefresh, closeWindow, openDialog, closeDialog, closeDialogNow, setTab, goCell, setView, setPeriod,
      toggleRow, selectRange, pickRow, moveRowDate, clearSel, chooseMonth, setRecSort, markDirty, openLB, openCellList, closeLB, pickLB,
      editCell, commitDate, commitStudent, moveCell, escapeCell, revertRow, enterRow, rowFocus, openStudentPop, openReasonPop, closePop, movePop, pickPop, followPop,
      setAiText, aiCause, aiBlock, aiNoteBlock, queueAi, queueAiNote, putBackAi, dismissAi, focusCell,
      openHolidayAdd, saveSetting, bindLive, primaryFromKeyboard, escapeInDialog, s4Groups, isBusy, adoptInitial,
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
    if (opts.controller) opts.controller.current = {
      read: () => A.current.manualRefresh(),
      // WIN-TOOL-01: the window's own close button goes through the same door as ✕; a jump names a screen of this window.
      close: () => A.current.closeWindow(true),
      jump: tab => { if (WINDOWS[winOf(opts)].tabs.indexOf(tab) >= 0) A.current.setTab(tab); },
      // Home's 「환영 인사 보내면서 …」 opens 출결관리 on the welcome dialog when the window is already open.
      welcome: () => { if (ref.current.D && !ref.current.S.dialog) A.current.openDialog({ kind: 'welcome' }); },
      hasDialog: () => !!ref.current.S.dialog,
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
    const setupOpened = useRef(false);
    useEffect(() => {
      if (D && opts.chatSetup && !setupOpened.current) {
        setupOpened.current = true;
        A.current.openDialog({ kind: 'welcome', ...(opts.chatSetup.ids ? { ids: opts.chatSetup.ids } : {}) });
      }
    }, [D]);
    // LINK-PROMO-01 (owner 2026-12-11 「처음으로 출결관리 버튼을 누를 때 … 담임에 체크한 선생님들한테 "담임선생님이신가요?" … 이 앱
    // 보내는걸 추천한다~ 자동등록이다 안내 홍보 팝업이 딱 뜨고. 그리고 하겠다는 확인 버튼 누르면 바로 링크보내기로 가게」): the first
    // time the 출결관리 window opens from Home (no jump), for a teacher whose profile says 담임, with a class of
    // students, while no link has reached anyone yet and some can be sent, a popup offers the links once; its
    // confirm opens the link screen. It is asked once in this account's folder on this PC; a class whose links
    // have all gone is marked as asked without a popup. Nothing is sent from the popup.
    const promoDecided = useRef(false);
    useEffect(() => {
      if (promoDecided.current || !D || !W || W.partial || !W.lnkKnown || !W.lnkActive || D.readOnly) return;
      if (winOf(opts) !== 'att' || !framed(opts) || opts.chatSetup || opts.startTab || typeof opts.linkPromoState !== 'function') return;
      promoDecided.current = true;
      (async () => {
        let state = null;
        try { state = await opts.linkPromoState(); } catch (err) { return; }
        if (!state || state.asked || !state.homeroom || !alive.current || memo.gen !== opts.generation) return;
        const show = W.lnkReached === 0 && W.lnkCount > 0;
        if (show && ref.current.S.dialog) return;
        try { await opts.linkPromoAsked(); } catch (err) { return; }
        if (show && alive.current && !ref.current.S.dialog) A.current.openDialog({ kind: 'link-promo' });
      })();
    }, [D]);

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

    // MENU-LEFT-01: wide, the menu is open and pushes the content; under NARROW_BELOW it starts folded (a 56px rail)
    // and opens over the content. Crossing the width puts the menu back to that width's start.
    const [menu, setMenu] = useState(() => { const narrow = window.innerWidth < NARROW_BELOW; return { narrow, open: !narrow }; });
    useEffect(() => {
      if (!framed(opts)) return undefined;
      const measure = () => { const narrow = window.innerWidth < NARROW_BELOW; setMenu(m => (m.narrow === narrow ? m : { narrow, open: !narrow })); };
      const onEsc = ev => { if (ev.key === 'Escape' && !ref.current.S.dialog) setMenu(m => (m.narrow && m.open ? Object.assign({}, m, { open: false }) : m)); };
      window.addEventListener('resize', measure);
      document.addEventListener('keydown', onEsc);
      return () => { window.removeEventListener('resize', measure); document.removeEventListener('keydown', onEsc); };
    }, []);

    // The window's place, restored after a linked window closes.
    const restored = useRef(false);
    useLayoutEffect(() => {
      if (restored.current || !D || !bodyRef.current) return;
      restored.current = true;
      if (S.restoreTop) bodyRef.current.scrollTop = S.restoreTop;
    }, [D]);

    useEffect(() => {
      if (!S.lb) return undefined;
      const onDown = ev => {
        const t = ev.target;
        if (t.closest && (t.closest('.att-lb') || t === S.lb.el || S.lb.el.contains(t))) return;
        A.current.set({ lb: null });
      };
      document.addEventListener('mousedown', onDown);
      return () => document.removeEventListener('mousedown', onDown);
    }, [S.lb]);

    if (opts.card) return html`<div class="att att-card-embed">
      <${Bands} ctx=${ctx} />
      ${(() => {
        // No read time and no second 읽는 중… under a card window (owner 2026-11-13); a read failure always shows.
        const note = S.readError;
        return opts.card === 'connect' || !note ? null : html`<div class="att-pbar"><span class="att-subtle" role="status">${note}</span></div>`;
      })()}
      <div ref=${bodyRef}><${Boundary} opts=${opts}><${Body} ctx=${Object.assign({}, ctx, { card: opts.card })} /></${Boundary}></div>
      ${S.dialog ? html`<${DialogHost} ctx=${ctx} />` : null}
      ${S.toast ? html`<div key=${S.toast.id} class=${'att-toast' + (S.toast.fade ? ' att-toast-fade' : '')} role="status">${S.toast.text}</div>` : null}
      <div class="att-sr" aria-live="polite" ref=${el => A.current.bindLive(el)}></div>
    </div>`;
    const onBackdrop = ev => { if (ev.target === ev.currentTarget && !S.dialog) A.current.closeWindow(); };
    const sheetMode = S.tab === 'rec' && !S.stateNote && !(S.readError && !D);
    const noteView = NOTE_VIEWS.indexOf(S.tab) >= 0;
    // WIN-TOOL-01 · MENU-LEFT-01: the same screens in a top-level window. The menu is at the left, the screen's full name
    // is the title, and there is no tab row, no class line and no ✕ (the window has its own close button).
    if (framed(opts)) return html`
      <div class=${'att att-overlay att-win' + (S.short ? ' att-short' : '')}>
        <div class=${'att-modal att-win-shell' + (menu.narrow ? ' att-win-narrow' : '')} inert=${S.dialog ? true : null}>
          <${LeftMenu} ctx=${ctx} menu=${menu} setMenu=${setMenu} />
          ${menu.narrow && menu.open ? html`<div class="att-win-scrim" onClick=${() => setMenu(m => Object.assign({}, m, { open: false }))}></div>` : null}
          <div class="att-win-main">
            ${noteView ? null : html`<${Head} ctx=${ctx} />
            <${Bands} ctx=${ctx} />
            <div class=${'att-body' + (sheetMode ? ' att-body-rec' : '')} ref=${bodyRef} onScroll=${S.lb ? () => A.current.closeLB() : null}>
              ${D ? html`<${DraftRecovery} ctx=${ctx} />` : null}
              <${Boundary} opts=${opts}><${Body} ctx=${ctx} /></${Boundary}>
            </div>`}
            ${winOf(opts) === 'note' ? html`<${NotesPane} on=${noteView} tab=${S.tab} opts=${opts} />` : null}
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

  // WIN-TOOL-01 (stage 3): the chosen note and the list of the 도우미 window. notes.js (opts.notes) draws into this box;
  // the box stays while another screen is shown, so the list's page, the ticks and the chosen note are kept.
  function NotesPane(p) {
    const box = useRef(null), notes = p.opts.notes;
    useLayoutEffect(() => { if (notes) notes.attach(box.current); }, []);
    useEffect(() => { if (p.on && notes) notes.view(p.tab); }, [p.on, p.tab]);
    return html`<div class="nt-host" ref=${box} hidden=${p.on ? null : true}></div>`;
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
    const W = ctx.W;
    const sub = !inFrame ? '' : S.tab === 'miss' ? (D && W && W.s4.length ? '학생 ' + W.s4.length + '명 · ' + W.missRows + '줄' : '')
      : S.tab === 'lnk' ? '학생과 학부모가 결석·지각·조퇴·결과를 선생님께 알리는 앱을 설치하는 주소예요' : '';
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
    chat: html`<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>`,
    grid: html`<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="9" x2="9" y2="21"/><line x1="15" y1="9" x2="15" y2="21"/>`
  };
  const MenuIcon = p => html`<svg class="att-menu-ic" viewBox="0 0 24 24" aria-hidden="true">${MENU_ICONS[p.name]}</svg>`;
  // What a row's count counts, for its tooltip. The counts are the product's own (workItems); none while the year is not read whole.
  function menuCount(W, tab, D, daily) {
    if (!W || W.partial) return null;
    // The 안내 row counts today's notices that can be sent now, as the 안내 screen counts them (NOTICE-TAB-01).
    if (tab === 'msg') { const n = ncOpenCount(D, daily); return n ? { n, tip: '오늘 보낼 수 있는 안내 ' + n + '건' } : null; }
    if (tab === 'rep' && W.repCount) return { n: W.repCount, tip: [W.s10.length ? '기록할 신고 ' + W.s10.length + '건' : '', W.s9.length ? '확인이 필요한 학생 쪽지 ' + W.s9.length + '건' : ''].filter(Boolean).join(' · ') };
    if (tab === 'miss' && W.missCount) return { n: W.missCount, tip: [W.s4.length ? '서류를 안 낸 학생 ' + W.s4.length + '명' : '', W.s3r.length ? '보내지 못한 독려 ' + W.s3r.length + '건' : ''].filter(Boolean).join(' · ') };
    if (tab === 'lnk' && W.lnkCount) return { n: W.lnkCount, tip: '링크를 아직 보내지 않은 ' + [W.lnkUnsent.student ? '학생 ' + W.lnkUnsent.student + '명' : '', W.lnkUnsent.guardian ? '학부모 ' + W.lnkUnsent.guardian + '명' : ''].filter(Boolean).join(' · ') };
    return null;
  }
  function LeftMenu(p) {
    const ctx = p.ctx, S = ctx.S, W = ctx.W, menu = p.menu, rail = !menu.open, note = winOf(ctx.opts) === 'note';
    const daily = useDaily(ctx, note);
    const toggle = () => p.setMenu(m => Object.assign({}, m, { open: !m.open }));
    // 「쪽지 목록」 (parent) shows 메시지 원문.
    const pick = tab => { ctx.setTab(tab === 'notes' ? 'original' : tab); if (menu.narrow) p.setMenu(m => Object.assign({}, m, { open: false })); };
    return html`<nav class=${'att-menu' + (note ? ' att-menu-note' : '') + (rail ? ' att-menu-rail' : '') + (menu.narrow && menu.open ? ' att-menu-drawer' : '')} aria-label=${WINDOWS[winOf(ctx.opts)].name + ' 화면'}>
      <button type="button" class="att-menu-ham" aria-label=${menu.open ? '메뉴 접기' : '메뉴 펼치기'} title=${menu.open ? '메뉴 접기' : '메뉴 펼치기'} aria-expanded=${menu.open ? 'true' : 'false'} onClick=${toggle}><${MenuIcon} name="menu" /></button>
      ${(note ? NOTE_MENU : MENU).map(group => html`${group[1].map(row => {
          // LEFT-MENU-02: a group name is a label, not a button.
          if (row[3] === 'group') return html`<div key=${row[0]} class="att-menu-row att-menu-grp" aria-hidden=${rail ? 'true' : null}><${MenuIcon} name=${row[2]} /><span class="att-menu-nm"><span class="att-menu-t">${row[1]}</span></span></div>`;
          const on = S.tab === row[0], count = menuCount(W, row[0], ctx.D, daily), parent = row[3] === 'parent' && NOTE_VIEWS.indexOf(S.tab) >= 0;
          return html`<button type="button" key=${row[0]} data-tab=${row[0]} class=${'att-menu-row' + (row[3] === 'sub' ? ' att-menu-sub' : '') + (row[3] === 'parent' ? ' att-menu-parent' : '') + (parent ? ' att-menu-par' : '') + (on ? ' att-on' : '')} aria-current=${on ? 'page' : null}
            title=${count ? row[1] + ' · ' + count.tip : rail ? row[1] : null} onClick=${() => pick(row[0])}>
            <${MenuIcon} name=${row[2]} /><span class="att-menu-nm"><span class="att-menu-t">${row[1]}</span><span class="att-menu-b" aria-hidden="true">${row[1]}</span></span>
            ${row[4] ? html`<${AiMark} />` : null}${count ? html`<span class="att-cnt" aria-label=${count.tip}>${count.n}</span>` : null}</button>`;
        })}`)}
    </nav>`;
  }

  function Tabs(p) {
    const ctx = p.ctx, S = ctx.S, W = ctx.W, tabs = tabsOf(ctx.opts);
    // The 안내 tab counts the notices of today that can be sent now (this PC's records, NOTICE-TAB-01).
    const daily = useDaily(ctx, winOf(ctx.opts) === 'note');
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
        const n = W && !W.partial ? t[0] === 'rep' ? W.repCount : t[0] === 'miss' ? W.missCount : t[0] === 'lnk' ? W.lnkCount : t[0] === 'msg' ? ncOpenCount(ctx.D, daily) : 0 : 0;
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
    if (S.stateNote === 'import') return html`<div class="fill-center"><div class="att-notice att-muted" role="status">${T.IMPORTING}</div></div>`;
    if (S.stateNote === 'import-failed') return html`<div class="fill-center"><div class="att-notice att-muted" role="status">${T.IMPORT_FAILED}</div></div>`;
    if (S.stateNote === 'no-year') return html`<div class="fill-center"><div class="att-notice att-muted" role="status">${T.NO_YEAR}</div></div>`;
    if (S.readError && !D) return html`<div class="fill-center"><div class="att-notice att-muted" role="status">${S.readError}</div></div>`;
    if (ctx.card === 'holidays') return html`<${HolidaysTab} ctx=${ctx} />`;
    // 2026-11-17 (owner): 학생 결석 신고 링크 lives only in its attendance-window tab, not in 연결 → 출결 or the wizard.
    if (ctx.card === 'connect') return D ? html`<${NoticeSlot} ctx=${ctx} /><${ClassChatRow} ctx=${ctx} /><${ConnectWork} ctx=${ctx} />` : chatRows(CHAT_ROWS_READING);
    const View = { rep: ReportsTab, miss: MissingTab, lnk: LinksTab, rec: RecordsTab, msg: MessagesTab, sum: SummaryTab, log: SendLogTab, neis: NeisTab, mkrep: MakeReportTab }[S.tab] || RecordsTab;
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
          <button type="button" class="att-voice" title=${T.VOICE_TIP} aria-label=${T.VOICE_LABEL}
            onMouseDown=${ev => ev.preventDefault()} onClick=${onVoice}><${MicIcon} /></button>
          <${Btn} ctx=${ctx} cls="att-btn" title="Enter" why=${block} onClick=${send}>AI로 입력</${Btn}>
        </span>
        ${voice ? html`<div class="att-voice-hint">${voice}</div>` : null}
        <${AiQueue} ctx=${ctx} />
      </div>
      ${cause ? html`<div class="att-ecause"><div class="att-notice att-warn att-grow">${cause.text}</div><${FixBtn} fix=${cause.fix} /></div>` : null}`;
  }

  // A space of two lines that is always there, so nothing below it moves: 처리 중… and the count waiting, 입력함 for a few seconds, then empty.
  // Amber lines (확인 필요, 결과 확인 못 함) stay until the next sentence or ↻ and may make the space taller.
  function AiQueue(p) {
    const ctx = p.ctx, q = ctx.S.aiq.filter(e => !e.hidden && !e.intakeItemId);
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
    const again = e.retry && !e.intakeItemId ? html`<button type="button" class="att-btn-quiet att-btn-sm" onClick=${() => ctx.putBackAi(e)}>다시 입력</button>` : null;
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
  // 2026-11-27 (owner, WIN-SPLIT-01): no Google Chat column and no reminder button here; reminders are sent and
  // followed in the Google Chat 보내기 window. The row-action column keeps its fixed width (저장 중…, 취소).
  const sheetCols = () => [28, 100, 88, 78, 62, null, 58, 80, 80, 48, 64];
  const REASON_MIN = 90;
  const SHEET_ROW_H = 34;
  const SHORT_HEIGHT = 480;
  const READ_SOON_MS = 1200, REASON_SUGGESTIONS = 6, AI_DONE_MS = 5000;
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
  // The month strip of the sheet (3월 … 2월). The NEIS screen uses the same strip and so the same month.
  function MonthStrip(p) {
    const ctx = p.ctx, D = ctx.D, rec = ctx.S.rec;
    const months = MONTHS.map(m => {
      const ym = D ? monthYm(D.cal, m) : '', on = !!D && rec.ym === ym;
      return html`<button type="button" key=${m} class=${on ? 'att-on' : ''} aria-pressed=${on ? 'true' : 'false'} onClick=${() => { if (D) ctx.chooseMonth(ym); }}>${m + '월'}</button>`;
    });
    return html`<span class="att-seg att-months" role="group" aria-label="달">${months}</span>`;
  }
  /* LEFT-MENU-02 (owner 2026-12-09): 출결 신고서 만들기. Right: the month's rows a report is made from (결석·지각·조퇴·결과),
     grouped as the server groups them (one 결석 report per student and reason in the month; a row that has a report is
     grouped with the rows of the same document). Middle: before a report exists, what goes into it (미리보기, not the
     school form itself); once it exists, the Google Docs editor of that document, whole (the owner's 「구글 독스 화면 자체를
     그냥 가운데로」, measured 2026-12-09: the frame opens after one Google sign-in inside the window). [신고서 만들기] is
     the existing confirm dialog (ReportsDialog: same route, same C7 guards); [인쇄] puts the focus in the frame and the
     program sends Ctrl+P, so Google Docs prints itself. */
  const reportMaking = new Map();   // group signature -> { state: 'running'|'failed'|'unknown', text }
  const reportSig = g => g.rows.map(r => r.id + '@' + r.version).join(',');
  async function makeReportNow(ctx, g, force, bump) {
    const sig = reportSig(g), was = reportMaking.get(sig);
    if (was && (was.state === 'running' || was.state === 'unknown' || (was.state === 'failed' && !force))) return;
    const set = v => { reportMaking.set(sig, v); bump(); };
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
          set(made.status === 200 ? { state: 'failed', text: '신고서를 만들 준비(‘출결 증빙’ 폴더)를 하지 못했어요.' } : failOf(made));
          return;
        }
      }
      const out = await ctx.call('/v1/data/reports', { rows: g.rows.map(r => ({ recordId: r.id, version: r.version })) });
      if (out.status === 200 && out.body && Array.isArray(out.body.results)) {
        const bad = out.body.results.find(x => x.status === 'needs-decision' || x.status === 'in-progress')
          || out.body.results.find(x => !x.docId && !['made', 'already', 'same-span'].includes(x.status));
        if (!bad) set({ state: 'done', text: '' });
        else if (bad.status === 'needs-decision' || bad.status === 'in-progress') set({ state: 'unknown', text: (REPORT_RESULT[bad.status] || bad.status) + ': Google Drive의 ‘출결 증빙’ 폴더를 먼저 확인해 주세요.' });
        else set({ state: 'failed', text: '신고서를 만들지 못했어요: ' + (REPORT_RESULT[bad.status] || bad.status),
          // REPORT-FIX-JUMP-01: a value the row lacks is fixed in the sheet, not by making again.
          fix: REPORT_FIX[bad.status] ? { id: bad.recordId || g.first.id, cell: REPORT_FIX[bad.status][0], label: REPORT_FIX[bad.status][1] } : null });
      } else if (out.body && out.body.error === 'REPORT_FILES_MISSING') set({ state: 'failed', text: '‘출결 증빙’ 폴더를 열 수 없어요. [더보기]의 「신고서 만들기 창 열기」에서 폴더를 다시 만들 수 있어요.' });
      else set(failOf(out));
    } catch (e) { set({ state: 'unknown', text: '신고서를 만들었는지 확인하지 못했어요. 다시 만들지 말고 Google Drive의 ‘출결 증빙’ 폴더를 먼저 확인해 주세요.' }); }
    finally { ctx.read(); }
  }
  // REPORT-DOC-WINDOW-01 (owner 2026-12-09 「응 그렇게 해줘」): the 신고서 opens in its own window, not a frame here
  // (a frame made Google ask a cookie question in a box WebView2 draws). The page opens the shown 신고서 once;
  // the teacher closing that window is kept until another 신고서 is chosen.
  let reportDocShown = '', reportDocOpen = false, reportDocRedraw = null;
  window.TMReportDocClosed = () => { reportDocOpen = false; if (reportDocRedraw) reportDocRedraw(); };
  async function showReportDoc(ctx, url) {
    reportDocShown = url;
    try { await ctx.opts.reportDoc(url); reportDocOpen = true; }
    catch (e) { ctx.toast((e && e.message) || '신고서 창을 열지 못했어요.'); }
    if (reportDocRedraw) reportDocRedraw();
  }
  function MakeReportTab(p) {
    const ctx = p.ctx, S = ctx.S, D = ctx.D;
    const [pick, setPick] = useState('');
    // REPORT-DOC-TOOLS-01 (owner 「네, 도구 보이게」): the 신고서 window opens Google's full editor (menus, Bold…);
    // [더보기] 「문서만 보기」 switches to the document alone (REPORT-DOCS-FIT-01) and back.
    const [tools, setTools] = useState(true);
    const [, setTick] = useState(0);
    const bump = () => setTick(t => t + 1);
    const ym = D ? S.rec.ym : '', groups = D ? reportGroups(D, ym) : [];
    const g = groups.find(x => x.rows.some(r => r.id === pick)) || groups[0] || null;
    const ro = D ? ctx.roWhy() : null;
    const making = g && !g.docId ? reportMaking.get(reportSig(g)) || null : null;
    useEffect(() => { if (D && g && !g.docId && !ro && !making) makeReportNow(ctx, g, false, bump); });
    if (!D) return null;
    const docUrl = g && g.docId ? 'https://docs.google.com/document/d/' + encodeURIComponent(g.docId) + '/edit' + (tools ? '' : '?rm=minimal') : '';
    reportDocRedraw = bump;
    useEffect(() => { if (docUrl && docUrl !== reportDocShown) showReportDoc(ctx, docUrl); }, [docUrl]);
    // REPORT-NO-PRINT-01 (owner 2026-12-09 「인쇄버튼 없애도 될듯. 구글 독스로 바로 연결되는데 거기서 인쇄하면 되지」):
    // no [인쇄] here; the 신고서 window is Google Docs, which prints from its own menu.
    const items = [
      { label: tools ? '문서만 보기' : '편집 도구 보기', why: docUrl ? null : { text: '아직 만든 신고서가 없어요.', tone: 'muted' }, run: () => setTools(!tools) },
      { label: 'Google 문서로 열기', why: docUrl ? null : { text: '아직 만든 신고서가 없어요.', tone: 'muted' }, run: () => ctx.link({ kind: 'external', url: docUrl.split('?')[0] }) },
      { label: '신고서 만들기 창 열기', why: g && !g.docId && !(making && (making.state === 'running' || making.state === 'unknown')) ? null : { text: g && g.docId ? '이미 만든 신고서예요.' : '신고서를 만드는 중이거나 결과를 확인해야 해요.', tone: 'muted' },
        run: () => ctx.openDialog({ kind: 'reports', ids: g.rows.map(r => r.id) }) },
      { label: '출결 증빙 폴더 열기', why: D.doc.reportFolderId ? null : { text: '아직 ‘출결 증빙’ 폴더가 없어요. 신고서를 처음 만들 때 만들어져요.', tone: 'muted' },
        run: () => ctx.link({ kind: 'external', url: 'https://drive.google.com/drive/folders/' + encodeURIComponent(D.doc.reportFolderId) }) }];
    const status = g && !g.docId ? html`<div class="att-mk-status">${ro ? html`<p class="att-muted">${ro.text}</p>`
      : !making || making.state === 'running' || making.state === 'done' ? html`<p class="att-muted">${making && making.state === 'done' ? '만든 신고서를 여는 중…' : 'Google 문서로 신고서를 만드는 중…'}</p>`
      : html`<p class=${making.state === 'unknown' ? 'att-muted' : 'att-mk-warn'}>${making.text}</p>`}</div>` : null;
    const list = html`<div class="att-card att-mk-list"><div class="att-mk-lhead"><b>${monOf(ym + '-01') + '월'}</b><span class="att-faint">${'신고서 ' + groups.length + '건'}</span></div>
      <div class="att-mk-rows" data-ctx-more="report">${groups.length ? groups.map(x => html`<button type="button" key=${x.key} data-gid=${x.first.id} class=${'att-mk-row' + (g && x.key === g.key ? ' att-on' : '')} aria-current=${g && x.key === g.key ? 'true' : null} onClick=${() => setPick(x.first.id)}>
          <span class="att-mk-d">${x.when}</span><span class="att-mk-nm"><b>${x.first.label}</b><small>${x.what}</small></span>
          <${Chip} tone=${x.docId ? 'ok' : 'muted'}>${x.docId ? '만듦' : '아직 없음'}</${Chip}></button>`)
        : html`<p class="att-muted att-mk-empty">이 달에는 신고서를 만들 결석·지각·조퇴·결과 기록이 없어요.</p>`}</div>
      <p class="att-faint att-mk-foot">월별 출결 현황 기록 시트의 결석·지각·조퇴·결과 줄이에요. 같은 학생·같은 사유의 결석은 신고서 하나로 묶여요.</p></div>`;
    return html`<div class="att-mk">
      <div class="att-mk-left">
        <div class="att-recbar att-mk-months"><${MonthStrip} ctx=${ctx} /></div>
        <div class="att-card att-mk-main" data-ctx-more="report">
          <div class="att-mk-bar">${g ? html`<${Chip} tone=${g.docId ? 'blue' : making && making.state !== 'running' && making.state !== 'done' ? 'warn' : 'muted'}>${g.docId ? '만듦' : making && making.state === 'failed' ? '만들지 못함' : making && making.state === 'unknown' ? '확인 필요' : '만드는 중'}</${Chip}>
            <span class="att-mk-what">${g.first.label + ' · ' + g.when + ' ' + g.what}</span>` : html`<span class="att-mk-what"></span>`}
            <span class="att-mk-acts">${g && !g.docId && making && making.state === 'failed' && making.fix ? html`<${Btn} ctx=${ctx} cls="att-btn" why=${ro}
                onClick=${() => ctx.goCell(making.fix.id, making.fix.cell)}>${making.fix.label}</${Btn}>`
              : g && !g.docId ? html`<${Btn} ctx=${ctx} cls="att-btn" why=${ro || (making && making.state === 'failed' ? null : { text: making && making.state === 'unknown' ? '결과를 먼저 확인해 주세요.' : '만드는 중이에요.', tone: 'muted' })} onClick=${() => makeReportNow(ctx, g, true, bump)}>다시 만들기</${Btn}>`
              : null}<${MoreMenu} ctx=${ctx} label="신고서 더보기" items=${items} at="report"
                onAt=${t => { const b = t.closest('[data-gid]'); if (b) setPick(b.getAttribute('data-gid')); return true; }} /></span></div>
          ${docUrl ? html`<div class="att-mk-status att-mk-docwin">
              <div class="att-mk-dtext"><p class="att-mk-dhead">${reportDocOpen ? '「출결 신고서 - Google 문서」 창에 열려 있어요.' : '신고서 창이 닫혀 있어요.'}</p>
              <p class="att-faint">목록에서 다른 신고서를 누르면 같은 창에 바뀌어 보여요. 인쇄는 그 창의 Google 문서 메뉴에서 해요.</p></div>
              <button type="button" class="att-btn-tonal" onClick=${() => showReportDoc(ctx, docUrl)}>${reportDocOpen ? '신고서 창 앞으로' : '신고서 창 열기'}</button></div>` : status || html`<div class="att-mk-status"><p class="att-muted">위에서 달을 바꾸거나 기록을 먼저 넣어 주세요.</p></div>`}
        </div>
      </div>
      ${list}
    </div>`;
  }
  function NeisTab(p) {
    const ctx = p.ctx;
    if (!ctx.D) return null;
    return html`<${NeisDialog} ctx=${ctx} d=${{ ym: ctx.S.rec.ym }} screen=${true} />`;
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
    const count = sheetRows(D, rec).length + sheetUndated(D).length;
    // MORE-MENU-01 (owner 2026-12-08): the action row has the count and the selection at the left.
    // SHEET-PLUS-01 (owner 2026-12-11): no [더보기] button on this row; its items open on a right-click on the rows, and
    // act on every chosen row. 「날짜 바꾸기…」 comes first. One [+] at the right end opens 「출결 입력」; it is grey
    // because [AI로 입력] is this screen's one dark-blue button (BTN-SURFACE-01).
    const left = html`<span class="att-tl"><span class="att-tbar-cnt">${count + '건'}</span>${n ? html`<b class="att-selcnt">${n + '줄 선택'}</b>` : null}</span>`;
    const ids = () => rows.map(r => r.id);
    const items = [
      { label: '날짜 바꾸기…', why: barCheck(ctx, 'move', rows), run: () => ctx.openDialog({ kind: 'move', ids: rows.filter(r => !r.deletedAt && r.date).map(r => r.id) }) },
      { label: '신고서 및 첨부서류 제출상태 한 번에 변경', why: barCheck(ctx, 'docs', rows), run: () => ctx.openDialog({ kind: 'docs', ids: ids() }) },
      { label: 'Tasks에 추가', why: barCheck(ctx, 'tasks', rows), run: () => ctx.openDialog({ kind: 'tasks', ids: ids() }) },
      { label: '삭제', danger: true, line: true, why: barCheck(ctx, 'del', rows), run: () => ctx.openDialog({ kind: 'del', ids: ids() }) }];
    return html`<div class="att-sheetbar att-recbar"><div class="att-recrow">${strip}</div>${p.entry || null}
      <div class="att-recrow">${left}<span class="att-ta"><${MoreMenu} ctx=${ctx} items=${items} at="sheet" bare=${true}
        onAt=${t => pickOnRight(ctx, t, id => { const r = ctx.D.rowById.get(id); return !!(r && r.date); })} />
        <${Btn} ctx=${ctx} cls="att-btn-quiet att-plus" title="출결 입력" label="출결 입력" why=${plusWhy(ctx)} onClick=${() => ctx.openDialog({ kind: 'plus' })}><${PlusIcon} /></${Btn}></span></div></div>`;
  }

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
  const dropTag = (date, ym) => '→ ' + (date.slice(0, 7) === ym ? '' : monOf(date) + '월 ') + Number(date.slice(8, 10)) + '일(' + WD[dow(date)] + ')';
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
      window.removeEventListener('keydown', g.key, true);
      window.removeEventListener('blur', g.blur);
      if (g.box) g.box.removeEventListener('scroll', g.scroll);
      if (!g.on) return;
      dragged.current = true;
      setTimeout(() => { dragged.current = false; }, 0);
      g.list.forEach(x => { x.el.style.transform = ''; x.el.classList.remove('att-drop-on'); });
      g.tr.classList.remove('att-drag-ghost');
      if (g.root) g.root.classList.remove('att-dragging');
      [g.card, g.line, g.tag].forEach(el => { if (el && el.parentNode) el.parentNode.removeChild(el); });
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
      g.root = box.closest('.att');
      if (g.root) g.root.classList.add('att-dragging');
      g.tr.classList.add('att-drag-ghost');
      const card = document.createElement('div');
      card.className = 'att-drag-card';
      [mdw(r.date), r.label, r.cat, r.kind, r.reason, r.period].filter(Boolean).forEach(t => { const sp = document.createElement('span'); sp.textContent = t; card.appendChild(sp); });
      card.style.left = (wrap.left + 28) + 'px';
      card.style.width = Math.max(200, Math.min(wrap.width - 40, tr.width - 28)) + 'px';
      card.style.height = tr.height + 'px';
      const line = document.createElement('div');
      line.className = 'att-drop-line';
      line.style.left = (wrap.left + 4) + 'px';
      line.style.width = Math.max(40, wrap.width - 8 - (box.offsetWidth - box.clientWidth)) + 'px';
      const tag = document.createElement('div');
      tag.className = 'att-drop-tag';
      (g.root || document.body).appendChild(card);
      (g.root || document.body).appendChild(line);
      (g.root || document.body).appendChild(tag);
      Object.assign(g, { card, line, tag, on: true });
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
      L.forEach((x, i) => {
        x.el.style.transform = mode === 'gap' && !home && i >= idx ? 'translateY(10px)' : '';
        x.el.classList.toggle('att-drop-on', mode === 'on' && i === idx);
      });
      const showLine = mode === 'gap' && !home;
      g.line.style.display = showLine ? '' : 'none';
      if (showLine) {
        const edge = idx === 0 ? L[0].top - 6 : L[idx - 1].bottom;
        g.line.style.top = (edge + 3 - box.scrollTop + wrap.top) + 'px';
      }
      const tagged = !!g.date && g.date !== g.from;
      g.tag.style.display = tagged ? '' : 'none';
      if (tagged) {
        g.tag.textContent = dropTag(g.date, c.S.rec.ym);
        g.tag.style.left = (wrap.right - 130 - (box.offsetWidth - box.clientWidth)) + 'px';
        g.tag.style.top = (y - g.offY - 30) + 'px';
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
    const minWidth = 'min-width:' + (cols.reduce((a, w) => a + (w || 0), 0) + REASON_MIN) + 'px';
    if (!D) {
      return html`<div class="att-sheetwrap" ref=${ctx.sheetRef}><table class="att-rt att-sheet" style=${minWidth}>${colgroup}<tbody>${[70, 55, 80, 60, 75, 50].map(w => html`<tr class="att-ph"><td colspan=${cols.length}><span class="att-phb" style=${'width:' + w + '%'}></span></td></tr>`)}</tbody></table></div>`;
    }
    const rows = sheetRows(D, rec), undated = sheetUndated(D);
    const allSel = rows.length > 0 && rows.every(r => S.sel.has(r.id)), someSel = rows.some(r => S.sel.has(r.id));
    const aria = k => (rec.sort.key === k ? (rec.sort.dir < 0 ? 'descending' : 'ascending') : 'none');
    const tickAll = ev => {
      const on = ev.target.checked;
      ctx.set(prev => { const sel = new Set(prev.sel); rows.forEach(r => { if (on) sel.add(r.id); else sel.delete(r.id); }); return { sel }; });
    };
    let shade = false, prevD = null;
    const body = rows.map((r, i) => {
      const start = r.date !== prevD;
      if (start && i > 0) shade = !shade;
      prevD = r.date;
      return html`<${SheetRow} key=${r.id} ctx=${ctx} k=${r.id} r=${r} o=${{ shade, runStart: (start && i > 0) || (!i && undated.length > 0), dateFull: start }} />`;
    });
    // SHEET-PLUS-01: no input row and no empty rows under the last row; a new row comes from [+].
    return html`<div class="att-sheetwrap" ref=${ctx.sheetRef} onScroll=${S.pop ? ctx.followPop : S.lb ? () => ctx.closeLB() : null}>
      <div class="att-sweeps" aria-hidden="true"></div>
      <table class=${'att-rt att-sheet' + (!D.readOnly && rec.sort.key === 'date' ? ' att-sheet-drag' : '')} style=${minWidth} data-ctx-more="sheet" aria-label=${monOf(rec.ym + '-01') + '월 출결 기록'}>${colgroup}
        <thead><tr>
          <th class="att-ck" scope="col"><label class="att-ckl"><input type="checkbox" checked=${allSel} ref=${el => { if (el) el.indeterminate = !allSel && someSel; }} aria-label="보이는 줄 모두 선택" onChange=${tickAll} /></label></th>
          <th aria-sort=${aria('date')}><${SortHead} ctx=${ctx} k="date" label="날짜" /></th>
          <th aria-sort=${aria('name')}><${SortHead} ctx=${ctx} k="name" label="번호+이름" /></th>
          <th aria-sort=${aria('cat')}><${SortHead} ctx=${ctx} k="cat" label="구분" /></th>
          <th aria-sort=${aria('kind')}><${SortHead} ctx=${ctx} k="kind" label="종류" /></th>
          <th>사유</th><th>교시</th><th>신고서</th><th>첨부</th><th>등록</th><th><span class="att-sr">작업</span></th>
        </tr></thead>
        <tbody onMouseDown=${onDown} onClickCapture=${onPick} onDragStartCapture=${ev => ev.preventDefault()} onDropCapture=${ev => ev.preventDefault()} onDragOverCapture=${noTextDrop}>
          ${undated.length ? html`<tr class="att-pinh" key="pin"><td colspan=${cols.length}><span class="att-pin-tx">${'날짜 확인 필요 ' + undated.length + '줄'}</span></td></tr>` : null}
          ${undated.map(r => html`<${SheetRow} key=${r.id} ctx=${ctx} k=${r.id} r=${r} o=${{ shade: false, runStart: false, dateFull: true }} />`)}
          ${body}
        </tbody></table>
      ${!rows.length && !undated.length ? html`<p class="att-faint att-sheet-empty">이 달에는 출결 기록이 없어요.</p>` : null}</div>`;
  }

  function valueCell(ctx, r, f) {
    const S = ctx.S, lab = f === 'g' ? '신고서' : '첨부';
    const pendKey = r.id + ':' + f, pending = S.pendingDoc[pendKey] !== undefined;
    const value = pending ? S.pendingDoc[pendKey] : r[f];
    if (r.deletedAt) return value ? html`<span class=${'att-vtx' + (value === '미제출' ? ' att-warn' : '')}>${value}</span>` : faint('—');
    if (E.docBad(r, f)) return html`<span class="att-why att-vtx att-warn" title=${rawOf(r, f === 'g' ? 'reportStatus' : 'attachmentStatus') || r[f]}>값 확인 필요</span>`;
    const why = ctx.rowWhy(r);
    const open = S.lb && S.lb.id === r.id && S.lb.f === f;
    const cls = 'att-vc' + (pending ? ' att-pending' : value === '미제출' ? ' att-warn' : '') + (value ? '' : ' att-blank');
    return html`<button type="button" class=${cls} role="combobox" aria-haspopup="listbox" aria-expanded=${open ? 'true' : 'false'}
      aria-label=${r.label + ' ' + (r.date ? md(r.date) : r.dateRaw) + ' ' + lab + ': ' + (value || '비움')} tabindex="-1" aria-disabled=${why ? 'true' : null}
      onClick=${ev => { if (why) { ctx.explain(why); return; } ctx.openLB(ev.currentTarget, r, f); }}
      onKeyDown=${ev => { if (ev.altKey && ev.key === 'ArrowDown' && !why) { ev.preventDefault(); ev.stopPropagation(); ctx.openLB(ev.currentTarget, r, f); } }}>
      <span>${value || '(비움)'}</span><span class="att-car" aria-hidden="true">▾</span></button>`;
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
        <td class="att-ck">${r.date ? html`<label class="att-ckl"><input type="checkbox" data-cell="ck" checked=${sel} tabindex="-1" aria-label=${r.label + ' ' + mdw(r.date) + ' 선택'} onClick=${ev => ctx.toggleRow(r.id, ev.target.checked, ev.shiftKey)} onKeyDown=${ev => cellKeys(ev, ctx, k, 'ck')} /></label>` : null}</td>
        <td><span class="att-plain att-dt">${r.date ? mdw(r.date) : r.dateRaw}</span></td><td><span class="att-plain att-nm" title=${r.label}>${r.label}</span></td>
        <td><span class="att-plain">${r.cat}</span></td><td><span class="att-plain">${r.kind}</span></td><td class="att-whyc"><span class="att-plain att-why" title=${r.reason}>${r.reason || '—'}</span></td><td><span class=${'att-plain' + (needPeriod ? ' att-per-need' : '')}>${r.period || '—'}</span></td>
        <td><span class="att-plain">${plainDoc(r.g)}</span></td><td><span class="att-plain">${plainDoc(r.h)}</span></td><td>${sourceMark(r, D)}</td>
        <td class="att-acts"></td></tr>${noteRow}`;
    }
    const name = r.label + ' ' + (r.date ? md(r.date) : r.dateRaw);
    const list = (f, nm, bad, rawText, extra) => html`<${ListCell} ctx=${ctx} k=${k} f=${f} name=${nm} label=${name} value=${v[f]} bad=${bad} rawText=${rawText} why=${why} extra=${extra} />`;
    const touched = field => !!S.drafts[k] && S.drafts[k].f[field] !== undefined;
    return html`<tr ...${attrs}>
      <td class="att-ck">${r.date ? html`<label class="att-ckl"><input type="checkbox" data-cell="ck" checked=${sel} tabindex="-1" aria-label=${r.label + ' ' + mdw(r.date) + ' 선택'}
        onClick=${ev => ctx.toggleRow(r.id, ev.target.checked, ev.shiftKey)} onKeyDown=${ev => cellKeys(ev, ctx, k, 'ck')} /></label>` : null}</td>
      <td><${DateCell} ctx=${ctx} k=${k} r=${r} v=${v} label=${name} why=${why} /></td>
      <td class="att-nmc"><${StudentCell} ctx=${ctx} k=${k} r=${r} v=${v} label=${name} why=${why} />${!r.st && !touched('studentId') ? html`<div class="att-nmw"><${Chip} tone="warn">명단에 없음</${Chip}></div>` : null}</td>
      <td>${list('cat', '구분', !touched('cat') && E.catBad(r), rawOf(r, 'category') || r.cat)}</td>
      <td>${list('kind', '종류', !touched('kind') && E.kindBad(r), rawOf(r, 'kind') || r.kind)}</td>
      <td class="att-whyc"><${ReasonCell} ctx=${ctx} k=${k} v=${v} label=${name} why=${why} /></td>
      <td>${list('period', '교시', !touched('period') && E.periodBad(r), rawOf(r, 'period') || r.period, needPeriod ? ' att-per-need' : '')}</td>
      <td>${list('g', '신고서', !touched('g') && E.docBad(r, 'g'), rawOf(r, 'reportStatus') || r.g)}</td>
      <td>${list('h', '첨부', !touched('h') && E.docBad(r, 'h'), rawOf(r, 'attachmentStatus') || r.h)}</td>
      <td class="att-src">${sourceMark(r, D)}</td>
      <td class="att-acts">${saving ? html`<span class="att-faint att-small">저장 중…</span>` : r.date ? html`<span class="att-grip" aria-hidden="true" title=${!D.readOnly && S.rec.sort.key === 'date' ? '눌러서 고르고, 끌어서 날짜를 옮겨요' : '눌러서 골라요. 날짜 순으로 정렬하면 끌어서 날짜를 옮길 수 있어요.'}>⠿</span>` : null}</td></tr>${noteRow}`;
  }

  // The rows of a card table: roving focus, the body is one tab stop (SCREENS "Keyboard").
  function tableKey(ev, ctx) {
    if (ev.isComposing || ev.keyCode === 229) return;
    const tr = ev.target.closest && ev.target.closest('tr[data-rid]');
    if (!tr) return;
    const onRow = ev.target === tr, k = ev.key;
    const rows = Array.from(tr.parentElement.querySelectorAll('tr[data-rid]')), i = rows.indexOf(tr);
    const go = j => {
      const x = rows[Math.max(0, Math.min(rows.length - 1, j))];
      if (x) x.focus();
      return x;
    };
    if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Home' || k === 'End' || k === 'PageDown' || k === 'PageUp') {
      if (ev.target.tagName === 'INPUT' && ev.target.type !== 'checkbox') return;
      ev.preventDefault();
      ev.stopPropagation();
      const x = go(k === 'ArrowDown' ? i + 1 : k === 'ArrowUp' ? i - 1 : k === 'Home' ? 0 : k === 'End' ? rows.length - 1 : k === 'PageDown' ? i + 8 : i - 8);
      if (ev.shiftKey && x && x.querySelector('input[type="checkbox"]')) ctx.selectRange(x.dataset.rid);
      return;
    }
    const ctrls = Array.from(tr.querySelectorAll('input,button'));
    if (k === 'ArrowRight' || k === 'ArrowLeft') {
      ev.preventDefault();
      ev.stopPropagation();
      if (onRow) { if (k === 'ArrowRight' && ctrls[0]) ctrls[0].focus(); return; }
      const c = ctrls.indexOf(ev.target), n = c + (k === 'ArrowRight' ? 1 : -1);
      if (n < 0) tr.focus(); else if (ctrls[n]) ctrls[n].focus();
      return;
    }
    if (onRow && k === ' ') {
      ev.preventDefault();
      ev.stopPropagation();
      const cb = tr.querySelector('input[type="checkbox"]');
      if (cb) cb.click();
      return;
    }
    if (onRow && k === 'Enter') {
      ev.preventDefault();
      ev.stopPropagation();
      const edit = tr.querySelector('[data-edit]');
      if (edit) edit.click();
      return;
    }
    if (k === 'Escape' && !onRow) {
      ev.preventDefault();
      ev.stopPropagation();
      tr.focus();
    }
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
      <div class="att-card-h att-wcard-h"><h3>${p.title}</h3><span class=${'att-sn att-'+(p.tone||'warn')}>${p.n}</span>${p.act ? html`<span class="att-spacer"></span>${p.act}` : null}</div>${p.children}</section>`;
  }
  // What a send with an unknown result was and to whom, as far as the data says. It stays here until decided (C7); P3 adds the decisions.
  function unknownWhat(it, D) {
    if (it.t === 'legacy') return '예전 출석부에서 보낸 메시지';
    if (it.kind === 'chat-class') return '학급 단체톡에 보낸 메시지';
    if (it.kind === 'chat-link') return (it.label ? it.label + '에게 ' : '') + '보낸 결석 신고 링크';
    if (it.kind === 'chat-guardian-link') return (it.label ? it.label + '에게 ' : '') + '보낸 결석 신고 링크';
    if (it.kind === 'chat-guardian-notice') return (it.label ? it.label + '에게 ' : '') + '보낸 학부모 안내';
    if (it.kind === 'chat-student-notice') return (it.label ? it.label + '에게 ' : '') + '보낸 개인톡 안내';
    const ref = String((Array.isArray(it.refs) && it.refs[0]) || '').split('/').slice(-2);
    if (ref[0] === 'greetings' && ref[1]?.startsWith('c_')) return '학급 단체톡에 보낸 메시지';
    if (ref[0] === 'attendance') {
      const r = D.rowById.get(ref[1]);
      if (r && r.label) return r.label + '에게 보낸 미제출 안내';
    }
    if (ref[0] === 'messages') {
      const m = (D.raw.messages || []).find(x => x.id === ref[1]);
      const st = m && m.studentId ? D.byId.get(m.studentId) : null;
      if (st) return st.label + '에게 보낸 메시지';
    }
    return it.label ? it.label + '에게 보낸 메시지' : '메시지 1건';
  }
  function unknownLine(it, D, brief) {
    const tail = brief ? '' : (/^chat-guardian/.test(String(it.kind || '')) ? '학부모가' : '학생이') + ' 받았는지 확인하지 못했어요';
    if (it.t === 'earlier') return [it.year + '학년도 메시지 ' + it.n + '건', tail].filter(Boolean).join(' · ');
    return [unknownWhat(it, D), atLong(it.at), tail].filter(Boolean).join(' · ');
  }

  // 학생 출결신고 (2026-11-12): what students sent through their links, recorded here only.
  /* REPORT-LIST-01 (owner 2026-12-08, design C 「목록과 자세히」): 「목록도 한꺼번에 보이고 … 하나하나 클릭해서 내용을 바로바로
     수정할 수도 있고 … 한꺼번에 선택해서 한 번에 그냥 수정 없이 출결 입력할 수도」. The new reports are a list at the left
     (a check box each, one at the head); the pressed report is open at the right: what was sent, its fields to correct
     before it goes in, and the rows it will make. The blue 「월별 출결현황에 입력하기」 of the title row (RepActions) puts in
     the ticked reports, each with its own corrections. The student notes and the reports of the last two weeks are below. */
  function ReportsTab(p) {
    const ctx = p.ctx, D = ctx.D, W = ctx.W;
    if (!D || !W) return html`<div class="att-wgrid">${[65, 50].map(w => html`<div class="att-card"><span class="att-phb" style=${'width:' + w + '%'}></span></div>`)}</div>`;
    const since = addDays(D.today, -14);
    const when = x => x.decidedAt || x.at;
    const done = D.reports.filter(x => x.state !== 'submitted' && when(x).slice(0, 10) >= since)
      .sort((a, b) => when(b).localeCompare(when(a))).slice(0, 20);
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
      ${W.s9.length || done.length ? html`<div class="att-wgrid att-rl-below">
        ${W.s9.length ? html`<${WorkCard} title="확인이 필요한 학생 쪽지" n=${W.s9.length} wide=${true}>${W.s9.map(it => html`<${NoteRow} key=${it.k} ctx=${ctx} it=${it} />`)}</${WorkCard}>` : null}
        ${done.length ? html`<${WorkCard} title="최근 2주 처리한 신고" n=${done.length} tone="muted" wide=${true}>
          ${done.map(rep => html`<${Line} key=${rep.id}><span>${reportLine(rep, D.today)}</span><span class="att-chips"><${Chip} tone=${rep.state === 'recorded' ? 'ok' : 'muted'}>${doneLabel(rep.state)}</${Chip}></span></${Line}>`)}</${WorkCard}>` : null}
      </div>` : null}`;
  }

  // 결석 신고 링크 (owner 2026-11-27, WIN-SPLIT-01): the link card is a tab of the Google Chat 보내기 window; its sends,
  // copies all live there.
  function LinksTab(p) {
    const ctx = p.ctx;
    if (!ctx.D || !ctx.W) return html`<div class="att-wgrid">${[65, 50].map(w => html`<div class="att-card"><span class="att-phb" style=${'width:' + w + '%'}></span></div>`)}</div>`;
    return html`
      <${NoticeSlot} ctx=${ctx} />
      <div class="att-wgrid"><section class="att-card att-wfull att-rep-links"><${StudentLinkRow} ctx=${ctx} /></section></div>`;
  }

  // 미제출 출결서류 독려 (2026-11-12): 신고서·첨부 not handed in, and the reminders sent about them.
  function MissingTab(p) {
    const ctx = p.ctx, D = ctx.D, W = ctx.W;
    if (!D || !W) return html`<div class="att-wgrid att-wone">${[65, 50, 72].map(w => html`<div class="att-card"><span class="att-phb" style=${'width:' + w + '%'}></span></div>`)}</div>`;
    const quiet = (label, run) => html`<button type="button" class="att-btn-quiet att-btn-sm" onClick=${run}>${label}</button>`;
    const nothing = !W.s4.length && !W.s3r.length && !W.partial;
    // 2026-11-16 (owner): this tab sends the 독려 on its own, apart from the messenger-content tab.
    // REMIND-BAR-01 (owner 2026-12-01): no 보낼 독려 card and no [학생 n명에게 한 번에 보내기]; the bar's blue
    // [독려문자 보내기] sends to the ticked rows (모두 선택 → [모든 학생에게 독려문자 보내기]).
    // REMIND-LOG-ROW-01 (owner 2026-12-04): one full-width block, a student a card. [다시 보내기] is next to the
    // failed student's name; the card below is only for a failed send whose rows are in no student card here
    // (a student no longer in the roster), so that send can still be sent again.
    const shown = new Set(ctx.s4Groups(W, D).flatMap(g => g.rows.map(r => r.id)));
    const orphan = W.s3r.filter(it => !(it.ids || [it.id]).some(id => shown.has(id)));
    return html`
      <${NoticeSlot} ctx=${ctx} />
      ${nothing ? html`<p class="att-empty-msg fill-center">미제출 서류가 없어요.</p>` : html`<div class="att-wgrid att-wone">
        ${orphan.length ? html`<${WorkCard} title="독려를 보내지 못한 학생" n=${orphan.length} wide=${true}>${orphan.map(it => html`<${Line} key=${it.id} btns=${it.effectId ? quiet('다시 보내기', () => ctx.openDialog({ kind: 'chat-send', mode: 'reminders', resendOf: it.effectId, ids: it.ids || [it.id] })) : null}>${it.label + ' · 보내지 못함'}</${Line}>`)}</${WorkCard}>` : null}
        <${MissingSection} ctx=${ctx} />
      </div>`}`;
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
    return { f, plan, edits, changed, cat: plan.cat, why: changed ? plan.why : '', rows: plan.rows };
  }
  const repOld = (rep, D) => { const link = (rep.reporter === 'guardian' ? D.glinks : D.links).get(rep.studentId); return rep.olderLink || (!!link && Number(link.generation) > rep.generation && rep.generation > 0); };
  const repWho = rep => (rep.reporter === 'guardian' ? '학부모' : '학생');
  const repAt = (rep, today) => { const k = kst(rep.at); return !k ? '' : k.slice(0, 10) === today ? k.slice(11) : md(k.slice(0, 10)) + ' ' + k.slice(11); };
  const repRange = dates => (dates.length > 1 ? mdw(dates[0]) + '~' + mdw(dates[dates.length - 1]) + ' ' + dates.length + '일' : dates.length ? mdw(dates[0]) : '날짜 없음');
  const repSummary = (rep, dr) => (dr.changed ? [kindWord(dr.f.kind), repRange(dr.plan.dates), dr.plan.periods.join('·')] : [kindWord(rep.kind) || '—', reportRange(rep), rep.periods.join('·')]).filter(Boolean).join(' · ');
  const repSet = (ctx, fn) => ctx.set(prev => ({ rep: Object.assign({}, prev.rep, fn(prev.rep)) }));
  const repTick = (ctx, ids, on) => repSet(ctx, R => { const picked = new Set(R.picked); ids.forEach(id => { if (on) picked.add(id); else picked.delete(id); }); return { picked }; });
  const repRun = { on: false };
  const PhoneIc = () => html`<svg class="att-rl-ic" viewBox="0 0 24 24" aria-hidden="true">${MENU_ICONS.phone}</svg>`;
  const PenIc = () => html`<svg class="att-rl-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`;
  // The list, the chosen reports, their drafts and the one press, read by the list, the detail and the title row alike.
  function repModel(ctx) {
    const D = ctx.D, S = ctx.S, R = S.rep, items = pairRivals(ctx.W.s10, D);
    const drafts = new Map(items.map(rep => [rep.id, repDraft(rep, R.forms[rep.id], D)]));
    const chosen = items.filter(x => R.picked.has(x.id)), n = chosen.length;
    const held = chosen.some(x => S.locks['report:' + x.id]), busy = R.running || chosen.some(x => S.busy['report:' + x.id]);
    const wait = held ? { text: T.LOST_WRITE } : busy ? { text: '기록하는 중이에요.', tone: 'muted' } : null;
    const rival = chosen.some(x => chosen.some(y => y !== x && y.studentId === x.studentId && y.dates.some(d => x.dates.indexOf(d) >= 0)));
    const ready = chosen.filter(x => drafts.get(x.id).cat), lacking = n - ready.length;
    const broken = ready.find(x => drafts.get(x.id).why);
    const why = ctx.roWhy() || (!items.length ? hint('입력할 새 신고가 없어요.') : !n ? hint('먼저 목록에서 신고를 골라 주세요.') : wait
      || (rival ? hint('같은 학생의 같은 날짜 신고는 하나만 골라 주세요.') : broken ? hint(broken.label + ' 신고: ' + drafts.get(broken.id).why)
        : !ready.length && n === 1 ? hint('이 신고는 ' + REP_CAT + '을 먼저 골라 주세요.') : !ready.length ? hint('고른 신고는 ' + REP_CAT + '을 먼저 골라 주세요.') : null));
    // One press puts in each chosen report that has its category, in the order shown: one record request per report
    // with that report's own edits, each asked once with its own requestId and lock (C7). A report without a category
    // is left and said in the toast.
    const record = async () => {
      if (repRun.on) return;
      repRun.on = true;
      repSet(ctx, () => ({ running: true }));
      try {
        for (const rep of ready) {
          const dr = drafts.get(rep.id), edits = Object.keys(dr.edits).length ? dr.edits : undefined;
          const out = await ctx.recordReport(rep, edits);
          if (out && out.kind === 'ok') repSet(ctx, X => { const picked = new Set(X.picked), forms = Object.assign({}, X.forms); picked.delete(rep.id); delete forms[rep.id]; return { picked, forms }; });
          // recordReport leaves a refusal of an edited record to its dialog; here there is none, so it is said.
          else if (edits && out && out.kind === 'refused' && ['ATTENDANCE_DUPLICATE', 'REPORT_CHOICE_REQUIRED', 'REPORT_CHOICE_CHANGED', 'REPORT_DECIDED', 'REPORT_NOT_FOUND'].indexOf(out.code) < 0) ctx.explain(ctx.whyOf(out));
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
  function repChips(ctx, rep, dr, pane) {
    const S = ctx.S, key = 'report:' + rep.id, dup = S.reportDup && S.reportDup[rep.id], chips = [];
    if (!pane) chips.push(html`<${Chip} tone="muted"><${PhoneIc} />${repWho(rep)}</${Chip}>`);
    if (!pane && reportRivals(rep, ctx.D).length) chips.push(html`<${Chip} tone="warn">같은 날 두 신고</${Chip}>`);
    if (!dr.cat) chips.push(html`<${Chip} tone="warn">${REP_CAT + ' 고르기'}</${Chip}>`);
    if (dup) chips.push(html`<${Chip} tone="warn">${'같은 줄이 이미 있어요' + (dup.date ? ' · ' + md(dup.date) : '')}</${Chip}>`);
    if (S.locks[key]) chips.push(html`<${Chip} tone="muted">기록 결과 확인 중</${Chip}>`);
    else if (S.busy[key]) chips.push(html`<${Chip} tone="muted">기록하는 중…</${Chip}>`);
    if (!pane && repOld(rep, ctx.D)) chips.push(html`<${Chip} tone="muted">이전 주소로 보냄</${Chip}>`);
    if (dr.changed) chips.push(html`<${Chip} tone="blue"><${PenIc} />고침</${Chip}>`);
    return chips;
  }
  function ReportList(p) {
    const ctx = p.ctx, M = p.M, items = M.items, n = M.n, all = items.length > 0 && n === items.length;
    return html`<section class="att-card att-rl-list" data-ctx-more="rep" aria-label="새 신고 목록">
      <div class="att-rl-h"><label class="att-ckl att-pick-ck"><input type="checkbox" checked=${all} ref=${el => { if (el) el.indeterminate = !all && n > 0; }} aria-label="새 신고 모두 고르기" onChange=${ev => repTick(ctx, items.map(x => x.id), ev.target.checked)} /></label>
        <h3>새 신고</h3><span class="att-sn att-warn">${items.length}</span><span class="att-spacer"></span>${n ? html`<span class="att-rl-cnt">${n + '건 고름 → ' + M.rows + '줄'}</span>` : null}</div>
      ${items.map(rep => {
        const dr = M.drafts.get(rep.id), on = M.picked.has(rep.id), foc = M.focus.id === rep.id;
        return html`<div key=${rep.id} data-rep=${rep.id} class=${'att-rl-row' + (foc ? ' att-rl-foc' : '') + (on ? ' att-rl-on' : '')}>
          <label class="att-ckl att-pick-ck"><input type="checkbox" checked=${on} aria-label=${rep.label + ' ' + reportRange(rep) + ' 신고 고르기'} onChange=${ev => repTick(ctx, [rep.id], ev.target.checked)} /></label>
          <button type="button" class="att-rl-btn" aria-current=${foc ? 'true' : null} onClick=${() => repSet(ctx, () => ({ focus: rep.id }))}>
            <span class="att-rl-l1"><b>${rep.label}</b><span class="att-rl-t">${repAt(rep, ctx.D.today)}</span></span>
            <span class="att-rl-l2">${repSummary(rep, dr)}</span>
            <span class="att-rl-l3">${repChips(ctx, rep, dr, false)}</span></button></div>`;
      })}
      <div class="att-rl-foot"><${PhoneIc} /><span>학생·학부모가 앱으로 보내면 여기에 쌓여요 · <button type="button" class="att-link" onClick=${() => ctx.setTab('lnk')}>링크 보내기</button></span></div>
    </section>`;
  }
  // The pressed report: what was sent, the fields to correct before it goes in, the rows it will make.
  function ReportDetail(p) {
    const ctx = p.ctx, D = ctx.D, M = p.M, rep = M.focus, dr = M.drafts.get(rep.id), f = dr.f, plan = dr.plan, who = repWho(rep);
    const put = (k, v) => repSet(ctx, R => ({ forms: Object.assign({}, R.forms, { [rep.id]: Object.assign({}, R.forms[rep.id] || repForm(rep), { [k]: v }) }) }));
    const reset = () => repSet(ctx, R => { const forms = Object.assign({}, R.forms); delete forms[rep.id]; return { forms }; });
    const togglePeriod = v => put('periods', plan.one ? [v] : f.periods.indexOf(v) >= 0 ? f.periods.filter(x => x !== v) : PERIODS.filter(x => x && (f.periods.indexOf(x) >= 0 || x === v)));
    const sent = [kindWord(rep.kind) || '—', reportRange(rep), rep.periods.join('·'), rep.rawCat || REP_CAT + ' 안 고름', rep.note || '—'].filter(Boolean).join(' · ');
    const lines = [];
    plan.dates.forEach(d => (plan.many ? (plan.periods.length ? plan.periods : ['']) : [plan.one ? plan.periods[0] || '' : '']).forEach(per => lines.push([d, per])));
    const reason = String(f.reason).trim() || '—';
    const rivals = reportRivals(rep, D);
    // A value that differs between the two reports is amber in both boxes (this one is set beside the first other).
    const cell = (a, b) => (a !== b ? 'att-rl-diff' : null);
    const box = (x, mine) => { const y = mine ? rivals[0] : rep; return html`<div class=${'att-rl-cmp' + (mine ? ' att-rl-cmp-me' : '')} key=${x.id}>
      <div class="att-rl-cmph"><b>${repWho(x) + (repWho(x) === '학생' ? '이' : '가') + ' 보낸 신고'}</b><span class="att-rl-t">${repAt(x, D.today)}</span>
        ${mine ? html`<span class="att-rl-t">지금 보는 신고</span>` : html`<button type="button" class="att-link" onClick=${() => repSet(ctx, () => ({ focus: x.id }))}>이 신고 보기</button>`}</div>
      <dl><dt>종류</dt><dd class=${cell(x.kind + x.periods.join(), y.kind + y.periods.join())}>${kindWord(x.kind) || '—'}${x.periods.length ? ' · ' + x.periods.join('·') : ''}</dd>
        <dt>날짜</dt><dd class=${cell(reportRange(x), reportRange(y))}>${reportRange(x)}</dd>
        <dt>${REP_CAT}</dt><dd class=${cell(x.rawCat, y.rawCat)}>${x.rawCat || '안 고름'}</dd>
        <dt>사유</dt><dd class=${cell(x.note, y.note)}>${x.note || '—'}</dd></dl></div>`; };
    return html`<section class="att-card att-rl-det" aria-label=${rep.label + ' 신고 자세히'}>
      <div class="att-rl-dh"><h3>${rep.label}</h3><${Chip} tone="muted"><${PhoneIc} />${who + ' 신고'}</${Chip}>${repChips(ctx, rep, dr, true)}<span class="att-spacer"></span>
        <label class="att-rl-pick"><input type="checkbox" checked=${M.picked.has(rep.id)} onChange=${ev => repTick(ctx, [rep.id], ev.target.checked)} /><span>입력할 신고로 고르기</span></label></div>
      <div class="att-rl-sec"><h4>보낸 내용</h4>
        <div class="att-rl-sent"><span class="att-rl-sic"><${PhoneIc} /></span><span><b>${sent}</b>
          <small>${'출결신고 앱 · ' + readStamp(rep.at) + ' · ' + who + (who === '학생' ? '이' : '가') + ' 보냄' + (repOld(rep, D) ? ' · 이전 주소로 보냄' : '')}</small></span></div></div>
      ${rivals.length ? html`<div class="att-rl-sec"><h4>${'같은 날짜를 ' + (who === '학생' ? '학부모' : '학생') + '도 신고했어요. 하나만 골라 입력해요. 다른 곳은 주황 바탕이에요.'}</h4>
        <div class="att-rl-cmps">${box(rep, true)}${rivals.map(x => box(x, false))}</div></div>` : null}
      <div class="att-rl-sec"><h4><${PenIc} />입력 전에 고치기</h4>
        <div class="att-rl-grid">
          <div class="att-fld att-rl-wide">날짜<span class="att-rl-dates"><input type="date" aria-label="시작 날짜" value=${f.start} onInput=${e => put('start', e.target.value)} /><span>~</span><input type="date" aria-label="끝 날짜" value=${f.end} onInput=${e => put('end', e.target.value)} /></span></div>
          <label class="att-fld">종류<select value=${f.kind} onChange=${e => put('kind', e.target.value)}>${KINDS.map(k => html`<option value=${k} selected=${f.kind === k}>${kindWord(k)}</option>`)}</select></label>
          <label class="att-fld">${REP_CAT}<select class=${dr.cat ? null : 'att-rl-need'} value=${plan.cat} disabled=${plan.menses ? true : null} onChange=${e => put('cat', e.target.value)}>
            <option value="">${REP_CAT + ' 고르기'}</option>${CATS.map(c => html`<option value=${c} selected=${plan.cat === c}>${c}</option>`)}</select></label>
          <label class="att-fld att-rl-wide">사유<input type="text" maxlength="200" value=${f.reason} onInput=${e => put('reason', e.target.value)} /></label>
          ${f.kind !== '결석함' ? html`<div class="att-fld att-rl-wide" role="group" aria-label="교시">교시<span class="att-chips">${PERIODS.filter(Boolean).map(v => html`<label class="att-ckl" key=${v}><input type=${plan.one ? 'radio' : 'checkbox'} name=${'rep-period-' + rep.id} checked=${plan.periods.indexOf(v) >= 0} onChange=${() => togglePeriod(v)} />${v}</label>`)}</span></div>` : null}
        </div>
        ${!dr.cat ? html`<p class="att-rl-warn">${(rep.cat ? '' : REP_CAT + '을 고르지 않고 온 신고예요. ') + '골라야 입력할 수 있어요.'}</p>` : dr.why ? html`<p class="att-rl-warn">${dr.why}</p>` : null}
        ${plan.menses ? html`<p class="att-rl-note">생리 사유는 출석인정으로 기록돼요.</p>` : null}
        ${dr.changed ? html`<p class="att-rl-note">고친 내용은 [월별 출결현황에 입력하기]를 누를 때 함께 들어가요. · <button type="button" class="att-link" onClick=${reset}>원래대로</button></p>` : null}</div>
      <div class="att-rl-sec"><h4>${'월별 출결현황에 들어갈 줄 · ' + lines.length + '줄'}</h4>
        <div class="att-rl-rows">${lines.map((x, i) => html`<div class="att-rl-line" key=${i}><span>${mdw(x[0])}</span><span>${rep.label}</span>
          <span class=${dr.cat ? null : 'att-rl-diff'}>${dr.cat || '고르기 전'}</span><span>${kindWord(f.kind)}</span><span class="att-rl-why" title=${reason}>${reason}</span><span>${x[1] || '—'}</span><span class="att-faint">${who}</span></div>`)}</div></div>
    </section>`;
  }

  /* REPORT-CARD-01 (owner 2026-12-08): why a student note was not entered by itself, and what the teacher can do.
     The owner's sentence is for the codes that say the note's own words were unclear or lacking. A code whose cause
     is something else keeps that cause (C11). INTAKE_DO follows where a better sentence and [AI로 입력] is a real way
     forward; it is left out where AI input would be refused for the same reason (a past school year, a row already there). */
  const INTAKE_DO = '문장을 고치거나 빠진 정보를 더 적고 [AI로 입력]을 눌러 주세요.';
  const INTAKE_UNCLEAR = '내용이 정확하지 않거나 정보가 부족해 그대로 입력하지 못했어요. ' + INTAKE_DO;
  const INTAKE_WHY = {
    AMBIGUOUS_EDITED_OR_CORRECTED: INTAKE_UNCLEAR,
    CORRECTION_REQUIRES_REVIEW: '취소하거나 고치는 쪽지라 그대로 입력하지 못했어요. ' + INTAKE_DO,
    OTHER_YEAR: '지난 학년도 날짜라 입력하지 못했어요.',
    ATTENDANCE_DUPLICATE: '그날 이미 출결 줄이 있어 입력하지 못했어요.',
    MESSAGE_CHANGED: '쪽지가 바뀌었거나 지워져 입력하지 못했어요. ' + INTAKE_DO,
    ROSTER_CHANGED: '학생·학부모 명단이 바뀌어 입력하지 못했어요. ' + INTAKE_DO,
    GEMINI_FAILED: 'AI가 답하지 않아 입력하지 못했어요. ' + INTAKE_DO,
    INTAKE_OFF: '쪽지 자동 읽기를 끄기 전에 받은 쪽지라 입력하지 않았어요. ' + INTAKE_DO };
  const INTAKE_UNKNOWN = '그대로 입력하지 못했어요. 원인은 확인하지 못했어요. ' + INTAKE_DO;
  // The sentence a teacher is editing in a note row, kept while the account generation lasts (a tab change keeps it).
  const noteDrafts = { gen: 0, by: {} };
  const noteDraftsNow = () => { if (noteDrafts.gen !== memo.gen) { noteDrafts.gen = memo.gen; noteDrafts.by = {}; } return noteDrafts.by; };
  // One student note: the sentence in a box the teacher can edit, [AI로 입력] (the entry bar's queue and answer
  // handling, no microphone) and a bare ✕ that takes the note off the list without recording (resolve `dismissed`).
  function NoteRow(p) {
    const ctx = p.ctx, it = p.it, drafts = noteDraftsNow(), [, bump] = useState(0), [leaving, setLeaving] = useState(false);
    const text = it.id in drafts ? drafts[it.id] : it.text, boxRef = useRef(null);
    useLayoutEffect(() => { const t = boxRef.current; if (!t) return; t.style.height = '34px'; t.style.height = Math.min(78, Math.max(34, t.scrollHeight + 2)) + 'px'; });
    const mine = ctx.S.aiq.filter(e => e.intakeItemId === it.id && !e.hidden);
    const open = mine.some(e => ['waiting', 'running', 'completed', 'settling'].indexOf(e.state) >= 0), unsure = mine.some(e => e.state === 'uncertain');
    // The note's words do not name the student, so the sentence goes to the AI input with the student's label in front
    // (the line under the box shows exactly what was sent). An empty box sends nothing.
    const full = v => (String(v || '').trim() ? it.label + ' ' + String(v).trim() : '');
    const blockOf = v => (open ? { text: '처리하는 중이에요.', tone: 'muted' } : unsure ? { text: T.AI_LOCKED } : ctx.aiNoteBlock(full(v)));
    const why = blockOf(text);
    const send = () => { if (boxRef.current) drafts[it.id] = boxRef.current.value; ctx.queueAiNote(full(drafts[it.id] === undefined ? it.text : drafts[it.id]), it); };
    const drop = async () => {
      if (leaving) return;
      if (open || unsure) { ctx.explain(open ? { text: '처리하는 중이에요.', tone: 'muted' } : { text: T.AI_LOCKED }); return; }
      setLeaving(true);
      try { await intakeResolve(ctx, it); } finally { setLeaving(false); }
    };
    const onKey = ev => {
      if (ev.isComposing || ev.keyCode === 229 || ev.key !== 'Enter' || ev.shiftKey || ev.altKey) return;
      ev.preventDefault();
      if (ev.repeat) return;
      drafts[it.id] = ev.currentTarget.value;
      const block = blockOf(drafts[it.id]);
      if (block) ctx.explain(block); else send();
    };
    const sent = it.sentAt ? md(kst(it.sentAt).slice(0, 10)) + '에 보낸 쪽지' : '';
    return html`<div class="att-note">
      <div class="att-note-h"><b class="att-rname">${it.label}</b>${sent ? html`<span>${sent}</span>` : null}
        <button type="button" class="att-note-x" title="기록하지 않고 목록에서 빼기" aria-label=${it.label + ' 쪽지를 기록하지 않고 목록에서 빼기'} aria-disabled=${leaving ? 'true' : null} onClick=${drop}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
        <span class="att-why-note">${INTAKE_WHY[it.code] || (it.code ? INTAKE_UNKNOWN : INTAKE_UNCLEAR)}</span></div>
      <div class="att-note-e"><textarea class="att-entry-box" ref=${boxRef} rows="1" aria-label=${it.label + '의 쪽지. 고치거나 더 적을 수 있어요.'} value=${text}
          onInput=${ev => { drafts[it.id] = ev.target.value; bump(v => v + 1); }} onKeyDown=${onKey}></textarea>
        <${Btn} ctx=${ctx} cls="att-btn-tonal" title="Enter" why=${why} onClick=${send}>AI로 입력</${Btn}></div>
      <p class="att-note-tip">예: 12/6 병원 진료로 1교시 지각</p>
      ${mine.length ? html`<div class="att-note-q" role="status">${mine.map(e => (e.state === 'waiting' ? html`<div class="att-resl" key=${e.id}><${Chip} tone="muted">대기</${Chip}></div>` : html`<${AiLine} key=${e.id} ctx=${ctx} e=${e} />`))}</div>` : null}
    </div>`;
  }
  // MAIN §8: an old send of the workbook whose result nobody knows. This only records that the teacher looked.
  async function legacyResolve(ctx, it) {
    const out = await ctx.call('/v1/data/import-checks/resolve', { checkId: it.checkId });
    if (out.status === 200) { ctx.toast('예전 발송을 확인했어요.'); ctx.read(); }
    else ctx.toast(out.unknown ? '응답을 받지 못했어요. 잠시 뒤 다시 눌러 주세요.' : ctx.whyOf({ kind: 'refused', status: out.status, code: out.body && out.body.error }).text);
  }
  async function intakeResolve(ctx, it) {
    const out = await ctx.call('/v1/data/intake/resolve', { itemId: it.id, action: 'dismissed' });
    if (out.status === 200) { ctx.toast('처리했어요.'); ctx.read(); }
    else ctx.toast(out.unknown ? '응답을 받지 못했어요. 잠시 뒤 다시 눌러 주세요.' : ctx.whyOf({ kind: 'refused', status: out.status, code: out.body && out.body.error }).text);
  }

  /* REMIND-LOG-ROW-01 (owner 2026-12-04): the reminders of a row are one chip on that row, one line: green
     「독려 2회 · 12/4 10:55」 (how many reached the student and when last), orange 「보내지 못함 · 12/4 10:55」 when the
     last send failed, gray while it is sent or its result is unknown, gray 「보낸 적 없음」. The failure reason and
     every send are in the dialog the chip opens. No chip next to the student's name. */
  const remCount = r => { const rem = r.reminder || {}; return Number(rem.sentCount) || (rem.state === '보냄' ? 1 : 0); };
  const remLast = r => { const rem = r.reminder || {}; return rem.lastSentAt || (rem.state === '보냄' ? rem.sentAt || '' : ''); };
  function remChip(ctx, r) {
    const rem = r.reminder, n = remCount(r), last = remLast(r);
    if (r.remUnknown) return { tone: 'muted', text: '결과 확인 필요' };
    if (rem && rem.state === '발송중') return { tone: 'muted', text: '보내는 중' };
    if (rem && rem.state === '실패') {
      const x = rem.effectId ? (ctx.D.raw.sendLog || []).find(v => v.effectId === rem.effectId) : null, at = (x && x.at) || rem.claimedAt || '';
      return { tone: 'warn', text: '보내지 못함' + (at ? ' · ' + atLong(at) : '') };
    }
    if (n) return { tone: ctx.S.net === 'ok' ? 'ok' : 'muted', text: '독려 ' + n + '회' + (last ? ' · ' + atLong(last) : '') };
    return { tone: 'muted', text: '보낸 적 없음', none: true };
  }

  // One card per student, oldest missing date first; the heading spans the grid.
  // 2026-11-17 (owner): the rows are ticked (per row, per student, 모두 선택) and one bar acts on them; no buttons per card.
  const missPickable = r => !r.deletedAt && E.missing(r);
  function MissingSection(p) {
    const ctx = p.ctx, S = ctx.S, D = ctx.D, W = ctx.W;
    const groups = ctx.s4Groups(W, D);
    if (!W.s4.length && !groups.length) return null;
    const tick = (ids, on) => ctx.set(prev => { const sel = new Set(prev.sel); ids.forEach(id => { if (on) sel.add(id); else sel.delete(id); }); return { sel, anchor: null }; });
    return html`
      <${MissBar} ctx=${ctx} groups=${groups} tick=${tick} />
      ${groups.map(g => {
        const miss = g.rows.filter(E.missing), rows = g.rows, pick = rows.filter(missPickable);
        const all = pick.length > 0 && pick.every(r => S.sel.has(r.id)), some = pick.some(r => S.sel.has(r.id));
        // A reminder whose delivery is unknown is decided here (C7): one button per send, since the rows of one message share it.
        const undecided = Array.from(new Set(miss.filter(r => r.remUnknown && r.reminder && r.reminder.effectId && D.effects.some(x => x.id === r.reminder.effectId)).map(r => r.reminder.effectId)));
        // MORE-MENU-01 (owner 2026-12-08): 확인하기 is in this student's own [더보기] (one item per undecided send); a card
        // with nothing to decide has no menu. A failed send is sent again from the bar's [더보기] → 다시 보내기.
        const decide = undecided.length ? html`<${MoreMenu} ctx=${ctx} label=${g.label + ' 더보기'} at=${'missd:' + g.id} items=${undecided.map(id => ({ label: '확인하기', run: () => ctx.openDialog({ kind: 'chat-decide', effectId: id }) }))} />` : null;
        // RIGHT-CLICK-01: a row opens the bar's [더보기]; the head of a card with a send to decide opens its own.
        return html`<div class="att-card att-scard" key=${g.id} data-ctx-more="miss">
          <div class="att-scard-h" data-ctx-more=${decide ? 'missd:' + g.id : null}>${pick.length ? html`<label class="att-ckl att-scard-ck"><input type="checkbox" checked=${all} ref=${el => { if (el) el.indeterminate = !all && some; }} aria-label=${g.label + ' 미제출 줄 모두 선택'} onChange=${ev => tick(pick.map(r => r.id), ev.target.checked)} /></label>` : null}<b class="att-nm">${g.label}</b>
            ${miss.length ? html`<span class="att-subtle">${'미제출 ' + miss.length + '줄'}</span>${decide}` : html`<${Chip} tone=${S.net === 'ok' ? 'ok' : 'muted'}>처리함</${Chip}>`}</div>
          <${MiniTable} ctx=${ctx} rows=${rows} tick=${tick} />
        </div>`;
      })}
`;
  }
  // Why a ticked row gets no reminder now. A student with a 발송중 or unknown-result reminder is left out whole (C7).
  function remSkip(r, held) {
    if (held) return held;
    if (r.reminder && r.reminder.state === '실패') return '보내지 못한 독려가 있어요. [더보기]의 [다시 보내기]로 보내 주세요';
    if (!r.date) return '날짜가 없어요';
    if (!E.inRoster(r)) return '학생·학부모 명단에 없는 학생이에요';
    if (r.st && !r.st.hasEmail) return '학생·학부모 명단에 이메일이 없어요';
    return '지금은 보낼 수 없어요';
  }
  // The one action bar of 신고서·첨부서류 미제출 (owner 2026-11-17): always shown, sticky, buttons disabled with nothing ticked.
  function MissBar(p) {
    const ctx = p.ctx, S = ctx.S, groups = p.groups;
    const pickable = groups.flatMap(g => g.rows.filter(missPickable));
    const rows = pickable.filter(r => S.sel.has(r.id)), n = rows.length, people = new Set(rows.map(r => r.studentId)).size;
    const all = pickable.length > 0 && n === pickable.length;
    const send = [], skipped = [];
    groups.forEach(g => {
      const mine = rows.filter(r => g.rows.indexOf(r) >= 0);
      if (!mine.length) return;
      const live = g.rows.filter(r => !r.deletedAt);
      const held = live.some(r => r.remUnknown) ? '보낸 결과를 확인하지 못한 독려가 있어 빼요. 그 학생 칸 [더보기]의 [확인하기]로 먼저 확인해 주세요'
        : live.some(r => r.reminder && r.reminder.state === '발송중') ? '독려를 보내는 중이라 빼요' : '';
      mine.forEach(r => { if (!held && E.remSendable(r)) send.push(r); else skipped.push({ target: r.label + ' ' + (r.date ? mdw(r.date) : ''), why: remSkip(r, held) }); });
    });
    const remSel = !n ? hint(T.PICK_ABOVE) : !send.length ? (remWhy(rows) || { text: '보낼 독려가 없어요.', tone: 'muted' }) : null;
    // MORE-MENU-01 (owner 2026-12-08): 다시 보내기 is on only when a chosen row's last reminder failed. It opens the same
    // resend dialog the button by the student's name opened (resendOf: that failed send, with all of its rows). A resend
    // is one failed send a time, so rows of two failed sends are told to be chosen one student at a time.
    const failed = (ctx.W ? ctx.W.s3r : []).filter(it => it.effectId && (it.ids || [it.id]).some(id => S.sel.has(id)));
    const againWhy = ctx.roWhy() || (!n ? hint(T.PICK_ABOVE) : !failed.length ? hint('고른 줄 가운데 독려를 보내지 못한 줄이 없어요.')
      : failed.length > 1 ? hint('보내지 못한 독려가 ' + failed.length + '건이에요. 한 학생의 줄만 골라 주세요.') : null);
    return html`<div class="att-missbar">
      <span class="att-tl"><label class="att-ckl att-lck"><input type="checkbox" checked=${all} disabled=${!pickable.length} ref=${el => { if (el) el.indeterminate = !all && n > 0; }} onChange=${ev => p.tick(pickable.map(r => r.id), ev.target.checked)} /><span>모두 선택</span></label>
        <b>${n + '줄 선택' + (n ? ' (학생 ' + people + '명)' : '')}</b></span>
      <span class="att-ta"><${Btn} ctx=${ctx} cls="att-btn att-btn-sm" why=${ctx.roWhy() || remSel} onClick=${() => ctx.openDialog({ kind: 'chat-send', mode: 'reminders', ids: send.map(r => r.id), skipped, fromSel: true })}><span class="att-wide-label"><span class="att-wide-ghost" aria-hidden="true">모든 학생에게 독려문자 보내기</span><span>${all ? '모든 학생에게 독려문자 보내기' : '독려문자 보내기'}</span></span></${Btn}>
        <${MoreMenu} ctx=${ctx} at="miss" onAt=${t => pickOnRight(ctx, t, id => { const r = ctx.D.rowById.get(id); return !!r && missPickable(r); })} items=${[{ label: '다시 보내기', why: againWhy, run: () => ctx.openDialog({ kind: 'chat-send', mode: 'reminders', resendOf: failed[0].effectId, ids: failed[0].ids || [failed[0].id] }) },
          { label: '신고서 및 첨부서류 제출상태 한 번에 변경', why: barCheck(ctx, 'docs', rows, T.PICK_ABOVE), run: () => ctx.openDialog({ kind: 'docs', ids: rows.map(r => r.id), from: 'missing' }) }]} /></span>
    </div>`;
  }

  // No horizontal scroll (owner 2026-11-17). REMIND-LOG-ROW-01 (owner 2026-12-04): 사유 has a modest share of the
  // width and wraps inside its cell (nothing hidden, no ellipsis); 독려 기록 is the last column, one chip on one line.
  // 2026-11-27 (owner, MISS-TABLE-01): no AI column and no 수정 link here; a row is edited in the 출결 window.
  function MiniTable(p) {
    const ctx = p.ctx, S = ctx.S, rows = p.rows, box = useRef(null);
    useSweep(S.flash, box);
    let shade = false, prev = null;
    const firstId = rows.length ? rows[0].id : null;
    const bad = raw => html`<span class="att-why att-vtx att-warn" title=${raw}>값 확인 필요</span>`;
    return html`<div class="att-mini" ref=${box}><div class="att-sweeps" aria-hidden="true"></div><table class="att-rt" aria-label="출결 기록">
      <colgroup>${['28px', '10%', '8%', '7%', '24%', '6%', '10%', '10%', ''].map(w => (w ? html`<col style=${'width:' + w} />` : html`<col />`))}</colgroup>
      <thead><tr><th class="att-ck"><span class="att-sr">선택</span></th><th>날짜</th><th>구분</th><th>종류</th><th>사유</th><th>교시</th><th>신고서</th><th>첨부</th><th>독려 기록</th></tr></thead>
      <tbody onKeyDown=${ev => tableKey(ev, ctx)}>${rows.map((r, i) => {
        const start = r.date !== prev;
        if (start && i > 0) shade = !shade;
        prev = r.date;
        const cls = ['att-r'];
        if (shade) cls.push('att-sh');
        if (start && i > 0) cls.push('att-rs');
        if (S.sel.has(r.id) && missPickable(r)) cls.push('att-sel');
        const chip = remChip(ctx, r);
        return html`<tr key=${r.id} class=${cls.join(' ')} data-rid=${r.id} tabindex=${r.id === firstId ? 0 : -1}>
          <td class="att-ck">${missPickable(r) ? html`<label class="att-ckl"><input type="checkbox" tabindex="-1" checked=${S.sel.has(r.id)} aria-label=${r.label + ' ' + mdw(r.date) + ' 선택'} onChange=${ev => p.tick([r.id], ev.target.checked)} /></label>` : null}</td>
          <td><span class="att-dt">${mdw(r.date)}</span></td>
          <td>${E.catBad(r) ? bad(rawOf(r, 'category') || r.cat) : r.cat}</td>
          <td>${E.kindBad(r) ? bad(rawOf(r, 'kind') || r.kind) : r.kind}</td>
          <td class="att-whyc"><span class="att-why" title=${r.reason}>${r.reason || '—'}</span></td>
          <td>${E.periodBad(r) ? bad(rawOf(r, 'period') || r.period) : r.period || '—'}</td>
          <td>${valueCell(ctx, r, 'g')}</td><td>${valueCell(ctx, r, 'h')}</td>
          <td class="att-remc"><button type="button" class=${'att-chip att-rem att-' + chip.tone} tabindex="-1" disabled=${chip.none ? true : null}
            aria-label=${r.label + ' ' + mdw(r.date) + ' 독려 기록: ' + chip.text + (chip.none ? '' : ' · 눌러서 보기')} onClick=${() => ctx.openDialog({ kind: 'rem-log', rowId: r.id })}>${chip.text}</button></td></tr>`;
      })}</tbody></table></div>`;
  }

  /* ---------- 종합 ---------- */
  // 모든 학년도 출결 기록 엑셀로 내보내기 (owner 2026-11-17, moved here from 내 정보): one xlsx of every school year.
  // MORE-MENU-01 (owner 2026-12-08): the export is the one item of the filter row's [더보기].
  function exportItem(ctx) {
    const S = ctx.S;
    const why = !ctx.opts.exportAll ? { text: '이 화면에서는 내보낼 수 없어요.', tone: 'muted' } : S.setBusy ? { text: '저장하는 중이에요.', tone: 'muted' } : null;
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
          <div class="att-kpi-a"><button type="button" class="att-link" onClick=${() => ctx.setTab('miss')}>미제출 보기</button></div>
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
  function HolidaysTab(p) {
    const ctx = p.ctx, S = ctx.S, D = ctx.D;
    if (!D) return html`<p class="att-faint fill-center">읽는 중…</p>`;
    const hs = S.holiday, ro = ctx.roWhy();
    // SETUP-WIN-01 (owner 2026-12-08 「휴일 학사 일정 2026~2030 미리 … 세그먼트 버튼으로 해」): the year buttons show
    // 2026-2030 ahead of time, plus the school year's own years when they fall outside. The warning lines below still
    // count only the school year's years (holidaysMissing), so an empty later year is not a problem to fix now.
    const years = Array.from(new Set(holidayYears(D).concat(HOLIDAY_SHOWN_YEARS))).sort((a, b) => a - b);
    const year = hs.year && years.indexOf(Number(hs.year)) >= 0 ? Number(hs.year) : (D.cal.inYear ? Number(D.today.slice(0, 4)) : D.cal.sy);
    const q = hs.q.trim();
    const list = D.holidays.filter(x => x.d.slice(0, 4) === String(year) && (!hs.kind || x.type === hs.kind) && (!q || (x.name + x.d + md(x.d)).indexOf(q) >= 0));
    const need = holidaysMissing(D);
    return html`
      <${NoticeSlot} ctx=${ctx} />
      <div class="att-pbar" style="margin-top:0">
        <span class="att-seg att-months" role="group" aria-label="연도">${years.map(y => html`<button type="button" key=${y} class=${year === y ? 'att-on' : ''} aria-pressed=${year === y ? 'true' : 'false'} onClick=${() => ctx.setIn('holiday', { year: y })}>${y + '년'}</button>`)}</span>
        <${FilterSelect} label="구분" value=${hs.kind} onChange=${val => ctx.setIn('holiday', { kind: val })} options=${[['', '전체']].concat(HOL_KINDS.map(k => [k, k]))} />
        <input class="att-search" type="search" placeholder="명칭·날짜 검색" aria-label="명칭·날짜 검색" value=${hs.q} onInput=${ev => ctx.setIn('holiday', { q: ev.target.value })} />
        <span class="att-spacer"></span>
        <${Btn} ctx=${ctx} cls="att-btn-tonal att-btn-sm" why=${ro} onClick=${() => ctx.openHolidayAdd(year)}>휴일 추가</${Btn}>
      </div>
      ${need.map(y => html`<div class="att-notice att-warn att-nrow att-gap" key=${y}><span class="att-notice-tx">${y + '년 휴일이 없어 ' + y + '년 날짜의 AI 출결 입력이 멈춰요.'}</span><${Btn} ctx=${ctx} cls="att-btn-quiet att-btn-sm" why=${ro} onClick=${() => ctx.openHolidayAdd(y)}>${y + '년 휴일 추가'}</${Btn}></div>`)}
      <div class="att-tblock"><table class="att-rt" aria-label="휴일·학사일정">
        <colgroup><col style="width:96px" /><col /><col style="width:100px" /><col style="width:90px" /><col style="width:110px" /><col style="width:80px" /><col style="width:140px" /></colgroup>
        <thead><tr><th>날짜(요일)</th><th>명칭</th><th>구분</th><th>상태</th><th>비고</th><th>출처</th><th><span class="att-sr">작업</span></th></tr></thead>
        <tbody>${list.length ? list.map(x => html`<tr key=${x.d}><td><span class="att-dt">${mdw(x.d)}</span></td><td class="att-whyc"><b title=${x.name}>${x.name}</b></td><td>${x.type}</td><td class="att-whyc"><span class="att-why" title=${x.status}>${x.status || '—'}</span></td><td class="att-whyc"><span class="att-why" title=${x.note}>${x.note || '—'}</span></td>
          <td>${SAFE_URL.test(x.source) ? html`<button type="button" class="att-link" onClick=${() => ctx.link({ kind: 'external', url: x.source })}>바로가기</button>` : html`<span class="att-why att-subtle" title=${x.source}>${x.source || '—'}</span>`}</td>
          <td class="att-acts"><span class="att-actions">
            <${Btn} ctx=${ctx} cls="att-btn-quiet att-btn-sm" why=${holidayWhy(ctx, x)} onClick=${() => ctx.openDialog({ kind: 'hol', orig: x.d, v: Object.assign({}, x) })}>수정</${Btn}>
            <${Btn} ctx=${ctx} cls="att-btn-quiet att-btn-sm att-btn-danger" why=${holidayWhy(ctx, x)} onClick=${() => ctx.openDialog({ kind: 'hdel', k: x.d })}>삭제</${Btn}></span></td></tr>`)
          : html`<tr><td class="att-empty" colspan="7">${year + '년 휴일이 없어요.'}</td></tr>`}</tbody></table></div>`;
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
      'chat-send': ChatSendDialog, 'notice-send': NoticeSendDialog, 'notice-view': NoticeViewDialog, 'log-view': LogViewDialog, 'rem-log': RemLogDialog, 'notice-skip': NoticeSkipDialog, 'chat-decide': ChatDecisionDialog, welcome: WelcomeDialog, 'link-show': LinkShowDialog, 'link-renew': LinkRenewDialog, 'link-promo': LinkPromoDialog, 'report-edit': ReportEditDialog,
      rollover: RolloverDialog, rostercopy: RosterCopyDialog, neis: NeisDialog }[d.kind];
    return html`<div class="att-dlg-ov" onClick=${onBackdrop}>
      <div class=${'att-dlg' + (d.kind === 'neis' ? ' att-dlg-wide' : d.kind === 'notice-view' || (d.kind === 'log-view' && d.rows && d.rows[0] && d.rows[0].notice) ? ' att-dlg-nc' : d.kind === 'notice-skip' || d.kind === 'move' ? ' att-dlg-sm' : d.kind === 'plus' ? ' att-dlg-plus' : '')} role="dialog" aria-modal="true" aria-labelledby="att-dlg-title" ref=${ctx.dialogBox} onInput=${ctx.markDirty} onChange=${ctx.markDirty}>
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
  const readDate = date => '→ ' + monOf(date) + '월 ' + Number(date.slice(8, 10)) + '일(' + WD[dow(date)] + ')';
  // A date typed (any form parseDateInput reads) or picked in the calendar, with what was read shown beside it.
  function PlusDate(p) {
    const ctx = p.ctx, text = String(p.value || ''), date = text.trim() ? parseDateInput(text, p.ym, ctx.D.cal) : '';
    return html`<span class="att-plus-date"><span class="att-date-field att-form-date"><input value=${text} aria-label=${p.label} placeholder=${p.placeholder || null} autocomplete="off"
        onInput=${ev => p.onValue(ev.target.value)} data-autofocus=${p.autofocus ? '1' : null} />
      <${DatePicker} ctx=${ctx} label=${p.label} date=${date} onPick=${d => p.onValue(md(d))} /></span>
      ${!text.trim() ? null : date ? html`<span class="att-date-read">${readDate(date)}</span>` : html`<span class="att-date-bad">날짜를 읽지 못했어요</span>`}</span>`;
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
      ${plan.dates.length && plan.items.length ? html`<p class="att-faint att-plus-sum">${plan.dates.map(mdw).join(', ') + ' · ' + plan.items.length + '줄'}</p>` : null}
      <${Foot}><${CancelBtn} ctx=${ctx} busy=${running} noFocus /><${Btn} ctx=${ctx} cls="att-btn" primary=${true} why=${why} onClick=${save}>${running ? '저장하는 중…' : '저장'}</${Btn}></${Foot}>`;
  }

  /* SHEET-PLUS-01 (owner 2026-12-11): 「날짜 바꾸기…」 of the right-click menu, for every chosen row with a date. One row:
     one date. Several: 「월만 바꾸기」 (each row keeps its day) or 「한 날짜로 모으기」 (all to one date). One versioned
     'edits' write, all rows or none; an unknown answer locks the rows until ↻ (C7). */
  function MoveDialog(p) {
    const ctx = p.ctx, D = ctx.D, S = ctx.S;
    const rows = p.d.ids.map(id => D.rowById.get(id)).filter(r => r && !r.deletedAt && r.date).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.n - b.n));
    const many = rows.length > 1;
    const [mode, setMode0] = useState(many ? 'month' : 'same');
    const [text, setText0] = useState(rows.length === 1 ? md(rows[0].date) : '');
    const [month, setMonth0] = useState(() => (rows.length ? Number(rows[0].date.slice(5, 7)) : 3));
    const [running, setRunning] = useState(false);
    const busy = useRef(false);
    // A change of the input clears an earlier refusal line, so the dialog never shows a reason about an old choice.
    const fresh = fn => v => { if (ctx.S.dlgNotice) ctx.set({ dlgNotice: null }); fn(v); };
    const setMode = fresh(setMode0), setText = fresh(setText0), setMonth = fresh(setMonth0);
    const yearOf = m => (m >= 3 ? D.cal.sy : D.cal.sy + 1);
    let targets = [], bad = '';
    if (mode === 'month') {
      const y = yearOf(month), missing = rows.find(r => Number(r.date.slice(8, 10)) > lastDayOf(y, month));
      if (missing) bad = month + '월에는 ' + Number(missing.date.slice(8, 10)) + '일이 없어요. 「한 날짜로 모으기」로 옮겨 주세요.';
      else targets = rows.map(r => ({ r, to: y + '-' + pad(month) + '-' + r.date.slice(8, 10) }));
    } else {
      const to = text.trim() ? parseDateInput(text, rows.length ? rows[0].date.slice(0, 7) : S.rec.ym, D.cal) : '';
      if (!text.trim()) bad = '날짜를 적어 주세요.';
      else if (!to) bad = '날짜를 읽지 못했어요.';
      else targets = rows.map(r => ({ r, to }));
    }
    if (!bad && targets.some(x => !dateInYear(x.to, D))) bad = '날짜는 이번 학년도 안에서 골라 주세요.';
    const changes = bad ? [] : targets.filter(x => x.to !== x.r.date);
    if (!bad && !changes.length && rows.length) bad = '바뀌는 날짜가 없어요.';
    if (!rows.length) bad = '선택한 줄에는 날짜를 바꿀 줄이 없어요.';
    const inlineBad = !!(bad && (mode === 'month' || targets.length) && bad !== '바뀌는 날짜가 없어요.');
    const why = ctx.roWhy() || (rows.some(r => ctx.lockedRow(r.id)) ? { text: T.LOST_WRITE } : null) || (running ? { text: '저장하는 중이에요.', tone: 'muted' } : null)
      || (bad === '바뀌는 날짜가 없어요.' || bad === '날짜를 적어 주세요.' ? hint(bad) : null);
    const save = async () => {
      if (running || busy.current) return;
      // The reason already shows under the fields (att-plus-bad); the notice line would say it twice.
      if (bad) { if (!inlineBad && bad !== '날짜를 읽지 못했어요.') ctx.set({ dlgNotice: { text: bad } }); return; }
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
        const to = new Map(changes.map(x => [x.r.id, x.to])), ver = new Map((out.body.rows || []).map(x => [x.recordId, x.version]));
        ctx.patchSnap(snap => Object.assign({}, snap, { attendance: (snap.attendance || []).map(r => (!to.has(r.id) ? r
          : Object.assign({}, r, { date: to.get(r.id), month: monOf(to.get(r.id)) + '월', reminder: r.reminder && r.reminder.state === '발송중' ? r.reminder : null }, Number.isInteger(ver.get(r.id)) ? { version: ver.get(r.id) } : {}))) }));
        closing = true;
        ctx.set({ dialogBusy: false, sel: new Set(), anchor: null });
        ctx.closeDialogNow();
        const dates = Array.from(new Set(changes.map(x => x.to))), months = Array.from(new Set(dates.map(d => d.slice(0, 7))));
        const away = months.length === 1 && months[0] !== ctx.S.rec.ym;
        ctx.toast(away && dates.length === 1 ? monOf(dates[0]) + '월 ' + Number(dates[0].slice(8, 10)) + '일로 옮겼어요. ' + monOf(dates[0]) + '월 표에 있어요.'
          : away ? changes.length + '줄을 ' + monOf(dates[0]) + '월로 옮겼어요. ' + monOf(dates[0]) + '월 표에 있어요.'
            : changes.length + '줄의 날짜를 바꿨어요.');
        ctx.flash(ids);
        ctx.read();
      } finally {
        busy.current = false;
        if (!closing) { ctx.set({ dialogBusy: false }); setRunning(false); }
      }
    };
    const preview = mode === 'month' && !bad ? changes.slice(0, 6).map(x => mdw(x.r.date) + ' → ' + mdw(x.to)).join(', ') + (changes.length > 6 ? ' 외 ' + (changes.length - 6) + '줄' : '') : '';
    return html`<h4 id="att-dlg-title">${'날짜 바꾸기 — ' + rows.length + '줄'}</h4><${DlgNotice} ctx=${ctx} />
      <div class="att-plus-grid">
        ${many ? html`<span class="att-plus-l">바꾸는 방법</span><span class="att-plus-v"><${Pick} label="바꾸는 방법" options=${[['month', '월만 바꾸기'], ['same', '한 날짜로 모으기']]} on=${v => mode === v} pick=${setMode} /></span>` : null}
        ${mode === 'month' ? html`<span class="att-plus-l">월</span><span class="att-plus-v"><select class="att-fsel att-plus-in" aria-label="월" value=${String(month)} onChange=${ev => setMonth(Number(ev.target.value))}>${MONTHS.map(m => opt(String(m), m + '월', String(month)))}</select>
            ${preview ? html`<span class="att-faint att-plus-hint">${preview}</span>` : null}</span>`
          : html`<span class="att-plus-l">날짜</span><span class="att-plus-v"><${PlusDate} ctx=${ctx} label="날짜" value=${text} ym=${rows.length ? rows[0].date.slice(0, 7) : S.rec.ym} onValue=${setText} autofocus=${true} />
            ${many ? html`<span class="att-faint att-plus-hint">${'고른 ' + rows.length + '줄을 모두 이 날짜로 옮겨요.'}</span>` : null}</span>`}
      </div>
      ${inlineBad ? html`<p class="att-plus-bad">${bad}</p>` : null}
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
    const sent = r.reminder && r.reminder.state === '보냄';
    const when = sent ? kst(r.reminder.sentAt).slice(0, 10) : '';
    return [r.hasReport ? '신고서 문서 있음' : '', sent ? '독려 개인톡 ' + (when ? md(when) + ' ' : '') + '보냄' : ''].filter(Boolean).join(' · ');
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
        <div><b>휴일</b> 올해 공휴일을 넣어 둬요.</div><div><b>학급 단체톡 · 학생 인사</b> 새 반에서 다시 시작해요.</div></div>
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
      <p>재적 학생의 번호·이름·이메일을 그대로 가져와요. 복사한 뒤 번호가 바뀐 학생은 학생·학부모 명단에서 고쳐 주세요.</p>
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

  /* ---------- Chat (P3): preview, named confirmation, one send ---------- */
  function chatError(reply) {
    const code = String(reply?.body?.error || '');
    if (code === 'CHAT_NOT_CONNECTED' || code === 'GOOGLE_PERMISSION_REQUIRED') return T.PERM;
    if (code === 'TEACHER_RATE_LIMIT') return '오늘 Google Chat으로 보낼 수 있는 메시지 수를 넘었어요.';
    if (code === 'CHAT_RATE_LIMITED') return 'Google Chat이 잠시 발송을 제한했어요. 아직 보내지 않은 메시지는 보낼 예정으로 남아 있어요.';
    return reply?.body?.message || (reply?.status === 401 ? T.SESSION : reply?.status === 409 ? T.STALE : T.NOT_READ);
  }
  function useChatStatus(ctx) {
    const [state, setState] = useState(null);
    const value = state?.raw === ctx.D.raw ? state.value : undefined;
    useEffect(() => {
      let ended = false;
      const raw = ctx.D.raw;
      setState({ raw, value: undefined });
      let observations = 0;
      const unwatch = ctx.opts.watchChatStatus?.(ctx.D.year, value => {
        observations++;
        if (!ended && memo.gen === ctx.opts.generation) setState({raw, value});
      });
      const reading = ctx.opts.readChatStatus ? ctx.opts.readChatStatus(ctx.D.year) : ctx.call('/v1/data/chat/status', { year: ctx.D.year });
      const atStart = observations;
      reading.then(r => {
        if (!ended && memo.gen === ctx.opts.generation && observations === atStart) setState({raw, value:r.status === 200 ? r.body : null});
      }).catch(error => {
        console.error(error);
        if (!ended && memo.gen === ctx.opts.generation && observations === atStart) setState({raw, value:null});
      });
      return () => { ended = true; unwatch?.(); };
    }, [ctx.D.raw]);
    return value;
  }
  function ChatHealth(p) {
    const ctx = p.ctx, value = useChatStatus(ctx);
    const connected = value?.connected;
    const space = value?.classSpace?.displayName, group = value?.groupState;
    // In a send dialog only a problem shows, and the class room only for a class send (owner 2026-11-13).
    if (p.problemsOnly) {
      const classBad = p.classSend && group && group !== 'ready';
      if (connected !== false && connected !== null && !classBad) return null;
    }
    return html`<div class="att-chat-health">
      ${p.problemsOnly && connected === true ? null : html`<${Chip} tone=${connected === true ? 'ok' : connected === false ? 'warn' : 'muted'}>${value === undefined ? 'Google Chat 확인 중…' : connected === true ? 'Google Chat 연결됨' : connected === false ? 'Google Chat 연결 필요' : 'Google Chat 확인하지 못했어요'}</${Chip}>`}
      ${connected === false ? html`<button class="att-link" onClick=${ctx.reapprove}>권한 다시 승인</button>` : null}
      ${group === 'ready' && space && !p.problemsOnly ? html`<${Chip} tone="ok" title=${space}>${'학급 단체톡 · ' + space}</${Chip}>` : null}
      ${(!p.problemsOnly || p.classSend) && (group === 'not-selected' || group === 'missing') ? html`<${Chip} tone="warn">학급 단체톡 연결 필요</${Chip}>${ctx.opts.card === 'connect' ? null : html`<button class="att-link" onClick=${() => { ctx.closeDialog(); ctx.link({ kind: 'attendance-connect' }); }}>기본 설정 → 출결 업무에 필요한 Google 항목 열기</button>`}` : null}
      ${(!p.problemsOnly || p.classSend) && (group === 'denied' || group === 'unverified') ? html`<${Chip} tone="muted">학급 단체톡 확인하지 못했어요</${Chip}><button class="att-link" onClick=${ctx.read}>다시 확인</button>` : null}
    </div>`;
  }
  // 연결 → 출결: one Google Chat row in the shape of app.js classTaskRowHtml, with the class room and the
  // 1:1 greetings as two sub-rows under it (svc-subrow), one icon in all.
  function ClassChatRow(p) {
    const ctx = p.ctx, D = ctx.D, records = D.raw.greetings || [];
    const value = useChatStatus(ctx), group = value?.groupState, connected = value?.connected;
    const reading = value === undefined, ready = group === 'ready' && !!value?.classSpace?.name, none = ['not-selected', 'missing'].includes(group);
    const active = D.students.filter(x => x.status === '재적' && x.hasEmail);
    const sent = records.filter(x => String(x.id).startsWith('p_') && x.state === 'sent' && active.some(s => s.id === x.studentId)).length;
    const rejected = records.filter(x => String(x.id).startsWith('p_') && x.state === 'rejected' && active.some(s => s.id === x.studentId));
    // BTN-SURFACE-01 시안 F (owner 2026-12-01): the welcome send is the one blue main button of this card.
    const btn = (label, run, send) => html`<${Btn} ctx=${ctx} cls=${send ? 'att-btn' : 'btn-tonal'} why=${ctx.roWhy()} onClick=${run}>${label}</${Btn}>`;
    const welcome = () => ctx.openDialog({ kind: 'welcome' });
    const chat = reading ? ['muted', '확인 중…'] : connected === true ? ['ok', '연결됨'] : connected === false ? ['warn', '연결 필요'] : ['muted', '확인하지 못했어요'];
    const room = reading ? ['muted', '확인 중…'] : ready ? ['ok', '연결됨'] : none ? ['warn', '연결 필요'] : ['muted', '확인하지 못했어요'];
    const allSent = active.length > 0 && sent === active.length;
    const people = reading ? ['muted', '확인 중…'] : allSent ? ['ok', '연결됨'] : ['warn', sent + '/' + active.length + '명'];
    return chatRows({ chat, chatAct: connected === false ? btn('권한 다시 승인', ctx.reapprove) : null,
      room, roomSmall: ready ? value.classSpace.displayName : '', roomAct: none ? btn('환영 인사 보내면서 Google Chat 대화 상대로 연결하기', welcome, true) : !reading && !ready ? btn('다시 확인', ctx.read) : null,
      people, peopleAct: !reading && ready && !allSent ? btn('환영 인사 보내기', welcome, true) : null,
      note: rejected.length ? '받지 못한 학생: ' + rejected.map(x => D.byId.get(x.studentId)?.label || '').filter(Boolean).join(', ') + '. 학생·학부모 명단의 이메일을 확인해 주세요.' : '' });
  }
  // WORK-CONNECT-01 (owner 2026-11-27 「조치할일이 있다면 연결이나 설정에서 알려져야해」): what only the 조치할 일 tab listed,
  // under the Google Chat rows of 연결 → 출결. A send whose delivery is unknown is decided here (C7); a student without a
  // Google email is fixed in the roster. Nothing shows while the year is not read whole.
  function ConnectWork(p) {
    const ctx = p.ctx, D = ctx.D, W = ctx.W;
    if (!W || W.partial || !W.workCount) return null;
    const btn = (label, run) => html`<button type="button" class="btn-tonal" onClick=${run}>${label}</button>`;
    const row = (key, title, note, act) => html`<div class="svc-subrow" key=${key}>
      <span class="nameblock"><b>${title}</b><small>${note}</small></span>
      <span class="svc-acts">${act || null}</span><span class="svc-status warn">확인 필요</span></div>`;
    return html`<div class="svc-group att-connect-chat att-connect-work" data-service="attendance-work">
      ${W.s1.map(it => row(it.k, '전달됐는지 모르는 메시지', unknownLine(it, D, true),
        it.id ? btn('확인하기', () => ctx.openDialog({ kind: 'chat-decide', effectId: it.id })) : it.checkId ? btn('확인하기', () => legacyResolve(ctx, it)) : null))}
      ${W.s5.map(it => row(it.k, 'Google 이메일 없는 학생', it.list.map(s => s.n + '번 ' + s.name).join(', '),
        btn('학생·학부모 명단 고치기', () => ctx.link({ kind: 'roster', studentId: it.list[0].id, label: it.list[0].label, focusEmail: true }))))}
    </div>`;
  }
  /* ---------- 학생 결석 신고 링크 (2026-11-11 design §7.3, §13.1 Q-L3; guardian link 2026-11-16, owner) ---------- */
  // One link state per student and role, from the read: 미발송, 보내는 중, 보냄, 결과 확인 필요 (C7: never resent by
  // itself), 받지 못함. The guardian's link has its own row, token and send state; a guardian Google refuses by Chat
  // (outside the teacher's Workspace, for one) is "Chat 불가" and gets the link by copy or QR instead.
  const ROLE_WORD = { student: '학생', guardian: '학부모' };
  function linkStateOf(D, st, role) {
    const guardian = role === 'guardian';
    const link = (guardian ? D.glinks : D.links).get(st.id) || null, nowMs = Date.parse(String(D.raw.serverNow || ''));
    const effect = link && link.effectId ? D.effects.find(x => x.id === link.effectId) : null;
    const old = effect && effect.phase === 'DISPATCHED_OR_UNKNOWN' && !(nowMs - Date.parse(String(effect.admittedAt || effect.updatedAt || '')) < UNKNOWN_AFTER_MS);
    const raw = String(link && link.sendState || '');
    // sendState (§15.3): "not-sent" | "unknown" | "sent" | "rejected"; sendPending: a send not settled yet.
    let state = 'none';
    if (effect && (effect.phase === 'NEEDS_DECISION' || old)) state = 'unknown';
    else if (effect && (effect.phase === 'CLAIMED' || effect.phase === 'DISPATCHED_OR_UNKNOWN')) state = 'sending';
    else if (raw === 'unknown') state = 'unknown';
    else if (link && link.sendPending === true) state = 'sending';
    else if (raw === 'rejected') state = 'rejected';
    // A link made after the last Chat send (링크만 새로 만들기 or 새 주소 만들기 end the sent one: a single active link
    // issued later than sentAt) has not reached the student: 미발송, not 보냄 (owner 2026-12-01).
    else if (raw === 'sent' && link.sentAt && link.issuedAt && Number(link.activeCount) === 1
      && Date.parse(link.issuedAt) > Date.parse(link.sentAt)) state = 'copied';
    else if (raw === 'sent') state = 'sent';
    else if (Number(link && link.activeCount) > 0) state = 'copied';
    // A student whose 1:1 greeting was rejected cannot get a link by Chat (design §7.1): copy or QR only.
    if (!guardian) {
      const greeting = (D.raw.greetings || []).find(x => String(x.id).startsWith('p_') && x.studentId === st.id);
      if ((state === 'none' || state === 'rejected') && greeting && greeting.state === 'rejected') state = 'blocked';
    }
    const email = guardian ? !!(st.guardian && st.guardian.email) : st.hasEmail;
    return { st, role, link, effect, state, email };
  }
  // Links are made ahead (owner 2026-11-17): "copied" is a link that exists and never reached the student by Chat
  // (미발송); "none" has no link yet (the card makes it at once).
  const LINK_CHIP = { blocked: ['warn', '보낼 수 없음'], copied: ['muted', '미발송'], none: ['muted', '링크 없음'], sending: ['muted', '보내는 중'], sent: ['ok', '보냄'], unknown: ['warn', '결과 확인 필요'], rejected: ['warn', '받지 못함'] };
  const chipOf = x => (x.role === 'guardian' && x.state === 'rejected' ? ['warn', 'Chat 불가 · 복사해서 보내기'] : LINK_CHIP[x.state]);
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
    const count = k => rows.filter(x => x.state === k).length;
    const sent = count('sent'), sending = count('sending'), unknown = count('unknown'), rejected = count('rejected') + count('blocked');
    const gsent = [...grows.values()].filter(x => x.state === 'sent').length;
    const gknown = active.filter(st => st.guardian).length;
    const known = 'studentLinks' in D.raw;
    // Links made ahead (owner 2026-11-17): a roster saved before then has students without a stored link. The card
    // asks the server once to make what is missing (never a rotation, never a send), then reads again.
    const missingLinks = known && !ctx.roWhy() && active.some(st => [D.links.get(st.id), D.glinks.get(st.id)]
      .some(l => !(l && l.stored) && !(l && l.sendPending)));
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
    const all = active.length > 0 && sent === active.length;
    // 2026-11-16 (owner): the count sits by the title and says what it counts (students whose link reached them by
    // Chat, sendState "sent", of the enrolled students); 학생별 보기 is at the far right.
    const tabStatus = !known ? ['muted', '확인하지 못했어요'] : [all ? 'ok' : 'warn', '링크 보낸 학생 ' + sent + '/' + active.length + '명'];
    // 2026-11-16 (owner): in its tab each student row shows that student's current link, shortened, and a click copies
    // it. One read for the whole card (current-all); a student with no link that can be shown shows nothing. Read-only:
    // this never makes or ends a link. The plaintext stays in this component's state only (LINK-02).
    const [urls, setUrls] = useState(null);
    const linkSig = known ? D.year + '|' + rows.map(x => { const g = grows.get(x.st.id); return x.st.id + ':' + (x.link ? x.link.version || x.link.generation || '' : '') + ':' + (g && g.link ? g.link.version || g.link.generation || '' : ''); }).join(',') : '';
    useEffect(() => {
      if (!linkSig) return undefined;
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
    const when = x => {
      // 2026-11-17 (owner): each time says what it is. lastViewAt is kept per student and role across new links, so an
      // open before the current link was made (issuedAt) was of an older link and is left out. A link not sent by Chat may be
      // made by 링크 복사·QR or made ahead (the row does not say which), so it reads 링크 만듦. PHONE-GONE-01
      // (owner 2026-12-01): 휴대폰으로 보내기 is gone, so an earlier 문자 앱 열림 time is no longer shown.
      const l = x.link || {}, parts = [], at = t => (kst(t).slice(0, 10) === D.today ? '오늘 ' : '') + atShort(t, D.today);
      if (x.state === 'sent' && (l.sentAt || l.issuedAt)) parts.push('Chat으로 보냄 ' + atShort(l.sentAt || l.issuedAt, D.today));
      else if (x.state === 'copied' && l.issuedAt) parts.push('링크 만듦 ' + atShort(l.issuedAt, D.today));
      if (l.lastViewAt && !(l.issuedAt && Date.parse(l.lastViewAt) < Date.parse(l.issuedAt))) parts.push((x.role === 'guardian' ? '학부모가' : '학생이') + ' 열어 봄 ' + at(l.lastViewAt));
      if (x.state === 'unknown') parts.push((x.role === 'guardian' ? '학부모가' : '학생이') + ' 받았는지 확인하지 못했어요');
      if (x.role === 'student' && (x.state === 'rejected' || x.state === 'blocked')) parts.push(sendErrorText('STUDENT_CHAT_RECIPIENT_REJECTED'));
      if (!x.email) parts.push('Google 이메일 없음');
      return parts.join(' · ');
    };
    /* LINK-CELL-01 (owner 2026-12-08). The card head has [링크 보내기] and [더보기] only; the grid is always open.
       Cells: rows are students, the 학생 and 학부모 columns hold each link (picked holds "role:studentId"). A cell with
       no link cannot be chosen. A press toggles a cell (Ctrl the same) and makes it the anchor; Shift chooses the block
       from the anchor to the pressed cell (its column, or both columns when the two cells are in different ones); a
       drag from a pressed cell chooses the block to the cell under the pointer. 전체, 학생, 학부모 and a name cell
       choose all of their cells, or clear them when all are chosen; each shows empty / dash / check, the first three
       with a count. Every action acts on exactly the chosen cells.
       [링크 보내기] sends the stored link to the chosen cells, including a cell already sent: this is the send the bar's
       「링크 Google Chat으로 다시 보내기」 made (chat-send, mode links, rotate false). The server takes a link slot again
       unless its last send is in progress or unknown (chat-routes.js `available`), gives the new send its own attempt,
       effect and preview token, and the dialog asks once (C7). A cell without an email, a blocked cell and a link in
       progress or unknown are left out of the request and listed with the reason; nothing is widened to other cells. */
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

    const canChat = x => x.email && !['blocked', 'sending', 'unknown'].includes(x.state) && !(x.role === 'guardian' && x.state === 'rejected');
    const skipWhy = x => (!x.email ? (x.role === 'guardian' ? '학생·학부모 명단에 학부모 Google 이메일이 없어 보내지 않아요' : '학생·학부모 명단에 이메일이 없어 보내지 않아요')
      : ['sending', 'unknown'].includes(x.state) ? '보내는 중이거나 결과를 확인하지 못한 링크라 보내지 않아요'
      : x.role === 'guardian' ? 'Google이 받지 않았던 학부모라 Chat으로 보내지 않아요. [더보기]의 [링크 복사]나 [QR 코드]로 보내 주세요'
      : '첫 인사를 받지 못한 학생이라 Chat으로 보내지 않아요');
    const sendable = chosen.filter(canChat);
    const parts = ['student', 'guardian'].map(role => ({ role, studentIds: sendable.filter(x => x.role === role).map(x => x.st.id) })).filter(x => x.studentIds.length);
    const skipped = chosen.filter(x => !canChat(x)).map(x => ({ target: x.st.label + ' ' + ROLE_WORD[x.role], why: skipWhy(x) }));
    const none = !known ? { text: '링크 상태를 읽는 중이에요.', tone: 'muted' } : n ? null : hint('학생이나 학부모 칸을 먼저 골라 주세요.');
    const noSend = n && !sendable.length ? { text: chosen.some(x => ['sending', 'unknown'].includes(x.state)) ? '보내는 중이거나 결과를 확인하지 못한 링크는 먼저 그 결과를 정해 주세요.'
      : '고른 칸에는 Google Chat으로 보낼 수 없어요. [더보기]의 [링크 복사]나 [QR 코드]로 보내 주세요.', tone: 'muted' } : null;
    const toChat = () => ctx.openDialog(parts.length === 1
      ? { kind: 'chat-send', mode: 'links', studentIds: parts[0].studentIds, rotate: false, label: sendable.length === 1 ? sendable[0].st.label : '', role: parts[0].role, skipped }
      : { kind: 'chat-send', mode: 'links', parts, rotate: false, label: '', role: 'student', skipped });
    // 링크 다시 만들기 (링크만 새로 만들기, owner 2026-12-01): ends the chosen cells' current links and makes new ones,
    // sending nothing. A link being sent or not yet confirmed is skipped (the server refuses it, C7).
    const renewable = chosen.filter(x => !['sending', 'unknown'].includes(x.state));
    const renewWhy = n && !renewable.length ? { text: '보내는 중이거나 결과를 확인하지 못한 링크는 먼저 그 결과를 정해 주세요.', tone: 'muted' } : null;
    const renew = () => ctx.openDialog({ kind: 'link-renew', cells: renewable.map(x => ({ studentId: x.st.id, role: x.role, label: x.st.label })),
      skipped: chosen.filter(x => renewable.indexOf(x) < 0).map(x => ({ target: x.st.label + ' ' + ROLE_WORD[x.role], why: '보내는 중이거나 결과를 확인하지 못한 링크라 새로 만들지 않아요' })) });
    // 링크 복사: name, role and link of each chosen cell (all of them when all are chosen), from one read. An older
    // link that was never sealed cannot be shown; it is skipped and counted, never remade by itself (LINK-02).
    const copyPicked = async () => {
      if (working) return;
      setWorking('copy');
      try {
        const out = await ctx.call('/v1/data/student-links/current-all', { year: D.year });
        if (memo.gen !== ctx.opts.generation) return;
        if (out.status !== 200 || !out.body || !Array.isArray(out.body.links)) { ctx.explain(out.unknown ? { text: '링크를 읽지 못했어요. 잠시 뒤 다시 눌러 주세요.' } : ctx.whyOf({ kind: 'refused', status: out.status, code: out.body && out.body.error })); return; }
        const byId = new Map(active.map(st => [st.id, st])), want = new Set(chosen.map(keyOf));
        const mine = out.body.links.filter(x => byId.has(x.studentId) && want.has((x.role === 'guardian' ? 'guardian' : 'student') + ':' + x.studentId));
        const shown = mine.filter(x => SAFE_URL.test(String(x.url || '')))
          .sort((a, b) => byId.get(a.studentId).n - byId.get(b.studentId).n || (a.role === 'student' ? -1 : 1));
        const left = want.size - shown.length;
        if (!shown.length) { ctx.explain({ text: '고른 칸에는 볼 수 있는 링크가 없어요. 예전 링크는 다시 볼 수 없어요.', tone: 'muted' }); return; }
        const text = shown.map(x => byId.get(x.studentId).label + ' ' + ROLE_WORD[x.role === 'guardian' ? 'guardian' : 'student'] + ': ' + x.url).join('\n');
        const ok = await copyText(text);
        ctx.toast(ok ? '링크 ' + shown.length + '개를 복사했어요.' + (left > 0 ? ' 볼 수 없는 링크 ' + left + '개는 뺐어요.' : '') : '복사하지 못했어요. [QR 코드]에서 하나씩 복사해 주세요.');
      } finally { if (memo.gen === ctx.opts.generation) setWorking(''); }
    };
    const menu = [
      { label: '링크 다시 만들기', why: ro || none || renewWhy, run: renew },
      { label: working === 'copy' ? '복사하는 중…' : '링크 복사', why: none || (working ? { text: '복사하는 중이에요.', tone: 'muted' } : null), run: copyPicked },
      { label: 'QR 코드', why: none || (n === 1 ? null : hint('QR 코드는 칸을 하나만 골랐을 때 볼 수 있어요.')), run: () => show(chosen[0]) }];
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
          <span class="att-ta"><${Btn} ctx=${ctx} cls="att-btn" title="고른 칸에 링크를 보내요. 이미 보낸 칸에도 다시 보내요." why=${ro || none || noSend} onClick=${toChat}>링크 보내기</${Btn}>
            <${MoreMenu} ctx=${ctx} items=${menu} at="lnk" onAt=${pickAt} /></span></div>
        <div class="att-lrow"><span class=${'svc-status ' + tabStatus[0]}>${tabStatus[1]}</span>${known && gknown ? html`<span class="svc-status muted">${'학부모 ' + gsent + '/' + gknown + '명'}</span>` : null}
          ${known ? html`<span class="att-chips">${sending ? html`<${Chip} tone="muted">${'보내는 중 ' + sending + '명'}</${Chip}>` : null}${unknown ? html`<${Chip} tone="warn">${'결과 확인 필요 ' + unknown + '명'}</${Chip}>` : null}${rejected ? html`<${Chip} tone="warn">${'받지 못함 ' + rejected + '명'}</${Chip}>` : null}</span>` : null}
          <b class="att-lcnt">${'학생 ' + ns + '명 · 학부모 ' + ng + '명 선택'}</b></div>
      </div>
      ${known && active.length ? html`<div class="att-lgrid att-lfull" role="group" aria-label="학생 결석 신고 링크">
        ${head(gAll, '전체', cells.map(keyOf), 'att-lg-h att-lg-all')}${head(gCol('student'), '학생', rows.map(x => 'student:' + x.st.id), 'att-lg-h')}${head(gCol('guardian'), '학부모', rows.map(x => 'guardian:' + x.st.id), 'att-lg-h')}
        ${grid.map(pair => { const keys = pair.map(keyOf), g = group(keys);
          return [html`<button type="button" key=${'n' + pair[0].st.id} data-lks=${keys.join(' ')} class=${'att-lg-n' + (g.all ? ' att-on' : '')} aria-pressed=${pressed(g)}
            aria-label=${pair[0].st.label + ' 학생·학부모 칸 ' + (g.all ? '선택 해제' : '선택')} onClick=${() => { if (!skipClick.current) toggle(keys); }}>${box(g)}<span>${pair[0].st.label}</span></button>`, cell(pair[0]), cell(pair[1])]; })}</div>` : null}
    </div>`;
  }
  // 링크만 새로 만들기 (owner 2026-12-01): one `issue` per chosen cell, in order, each asked once. issue ends that cell's
  // current links at once and sends nothing; the new address is seen in 링크 복사·QR. A reply that did not come back is
  // 결과 확인 필요 and is never asked again by itself (C7). No address is shown or kept here (LINK-02).
  // LINK-PROMO-01: the one-time offer of the report app links (see App). Its confirm opens the link screen; it sends nothing.
  // LINK-PROMO-ART-01: the moving picture (attendance.css .att-promo-*). Decorative; the words are the report app's choices and
  // the record sheet's columns, the students are made up. Both phones are on the left (the parent's in front), the sheet on the right.
  function LinkPromoArt() {
    const bars = html`<s></s><s></s><s></s><s></s><s></s><s></s>`;
    return html`<div class="att-promo-art" aria-hidden="true"><div class="att-promo-stage">
      <div class="att-promo-ph st"><span class="att-promo-tag">학생</span><div class="att-promo-scr"><b class="att-promo-ttl">출결 신고</b>
        <span class="att-promo-grid"><i>결석</i><i class="s1">지각</i><i>조퇴</i><i>결과</i></span>
        <span class="att-promo-grid"><i class="s2">질병</i><i>미인정</i><i>출석인정</i><i>기타</i></span>
        <span class="att-promo-why"><s></s></span><span class="att-promo-send">보내기</span></div></div>
      <div class="att-promo-ph pa"><span class="att-promo-tag">학부모</span><div class="att-promo-scr"><b class="att-promo-ttl">출결 신고</b>
        <span class="att-promo-grid"><i class="p1">결석</i><i>지각</i><i>조퇴</i><i>결과</i></span>
        <span class="att-promo-grid"><i>질병</i><i>미인정</i><i class="p2">출석인정</i><i>기타</i></span>
        <span class="att-promo-why"><i class="p3">현장체험학습</i></span><span class="att-promo-send">보내기</span></div></div>
      <div class="att-promo-sh"><b class="att-promo-sht">월별 출결 현황 기록 시트</b>
        <span class="att-promo-row hd"><b>날짜</b><b>번호+이름</b><b>구분</b><b>종류</b><b>사유</b><b>등록</b></span>
        <span class="att-promo-row">${bars}</span>
        <span class="att-promo-row r1"><span>12/11</span><span>3번 김OO</span><span>질병</span><span>지각</span><span></span><em>학생</em></span>
        <span class="att-promo-row r2"><span>12/11</span><span>8번 이OO</span><span>출석인정</span><span>결석</span><span>현장체험학습</span><em>학부모</em></span>
        <span class="att-promo-row">${bars}</span></div>
      <span class="att-promo-card c1"><span>질병 지각</span></span>
      <span class="att-promo-card c2"><span>출석인정 결석<small>현장체험학습</small></span></span>
    </div></div>`;
  }
  function LinkPromoDialog(p) {
    const ctx = p.ctx;
    const go = () => { ctx.closeDialog(); ctx.setTab('lnk'); };
    return html`<h4 id="att-dlg-title">담임 선생님이신가요?</h4>
      <${LinkPromoArt} />
      <p>학생·학부모에게 출결 신고 앱 링크를 보내기를 추천해요.</p>
      <p>학생·학부모가 휴대폰으로 신고하면 월별 출결 현황 시트에 자동으로 입력돼요.</p>
      <p class="att-subtle">왼쪽 메뉴의 「학생·학부모 출결 신고 앱 링크 발송」에서 나중에 보낼 수도 있어요.</p>
      <${Foot}><${CancelBtn} ctx=${ctx} label="나중에" noFocus=${true} /><button type="button" class="att-btn" data-autofocus="1" onClick=${go}>링크 보내러 가기</button></${Foot}>`;
  }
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

  // The same three lines before the first read: the Google Chat row stays in place, grey 확인 중… (C6·C8).
  function chatRows(v) {
    const sub = (title, small, tone, status, acts, note) => html`<div class="svc-subrow">
      <span class="nameblock"><b>${title}</b><small>${small}</small></span>
      <span class="svc-acts">${acts || null}</span><span class=${'svc-status ' + tone}>${status}</span>
      ${note ? html`<p class="hint attendance-chat-action-hint att-connect-note">${note}</p>` : null}</div>`;
    return html`<div class="svc-group att-connect-chat" data-service="chat"><div class="attendance-service">
        <img class="service-logo" src="assets/google-chat.svg" alt="" />
        <span class="nameblock"><b>Google Chat</b><small>학생에게 메시지를 보낼 때 쓰는 계정 권한</small></span>
        <span class="svc-acts">${v.chatAct || null}</span>
        <span class=${'svc-status ' + v.chat[0]}>${v.chat[1]}</span></div>
      ${sub('학급 단체톡', v.roomSmall || '학생들과 함께 쓰는 그룹 채팅', v.room[0], v.room[1], v.roomAct)}
      ${sub('학생 1:1 대화', '학생마다 처음 한 번 인사를 보내 대화를 열어요', v.people[0], v.people[1], v.peopleAct, v.note)}
    </div>`;
  }
  const CHAT_ROWS_READING = { chat: ['muted', '확인 중…'], room: ['muted', '확인 중…'], people: ['muted', '확인 중…'] };
  /* ---------- NOTICE-TAB-01 (owner 2026-11-27): Brity Messenger 내용 학생·학부모에게 발송하기 ----------
     What this tab sends is the 학생·학부모 안내 of a note's 내용정리, as pictures, and nothing else: no line is typed
     here (a teacher who wants to write something writes it in Google Chat). 학생에게 has two places, 개인톡 (a notice
     the note names students for, 1:1 to those students) and 학급 단체톡 (the class group chat); 학부모에게 is always 1:1 to
     each guardian and has one button of its own. No student button ever sends to a guardian. A row is one note for one
     audience: one Chat message. [삭제] takes the ticked rows off today's list (this PC's record); the note stays. */
  function MessagesTab(p) {
    const ctx = p.ctx, D = ctx.D, W = ctx.W;
    if (!D || !W) return null;
    const daily = useDaily(ctx), chat = useChatStatus(ctx), B = ncBoard(D, daily), G = ncGates(ctx, daily, B, chat);
    const cards = [...B.personal, ...B.cls, ...B.parents].filter(r => !r.empty).map(r => { const card = ncCard(D, r); return { id: r.id, key: ncCardKey(card), card }; });
    const pagesOf = useNcPages(cards), pageOf = row => { const c = cards.find(x => x.id === row.id); return c ? pagesOf(c.key) : undefined; };
    const unread = !daily ? '확인 중…' : W.partial ? '확인하지 못했어요' : '';
    const heads = new Set(B.personal.filter(ncReady).flatMap(r => r.students.map(s => s.id))).size;
    const summary = unread || '개인톡 ' + heads + '명 · 학급 단체톡 ' + B.cls.filter(ncReady).length + '건';
    const parentSummary = unread || '학부모 ' + B.people.count + '명 · 안내 ' + B.parents.filter(ncReady).length + '건';
    return html`<${NoticeSlot} ctx=${ctx} /><div class="att-mtab att-nt">
      <div class="att-nt-group">
        <section class="att-card att-mhero">
          <div class="att-mhero-r"><div class="att-mhero-t"><h3>학생에게</h3><span>${summary}</span></div>
            <${Btn} ctx=${ctx} cls="att-btn" why=${G.both} onClick=${() => ctx.openDialog({ kind: 'notice-send', what: 'both' })}>개인톡+학급 단체톡 한 번에 모두 보내기</${Btn}></div>
          <${ChatHealth} ctx=${ctx} />
          <div class="att-nt-split">
            <${NoticeCard} ctx=${ctx} kind="personal" title="개인톡" send="개인톡만 보내기" rows=${B.personal} why=${G.why.personal} line=${G.line.personal} again=${G.again.personal} empty=${G.empty.personal} pageOf=${pageOf} />
            <${NoticeCard} ctx=${ctx} kind="class" title="학급 단체톡" send="학급 단체톡만 보내기" rows=${B.cls} why=${G.why.cls} line=${G.line.cls} again=${G.again.cls} empty=${G.empty.cls} pageOf=${pageOf} />
          </div>
        </section>
      </div>
      <div class="att-nt-group">
        <${NoticeCard} ctx=${ctx} kind="parents" title="학부모에게" send="학부모에게 모두 보내기" summary=${parentSummary} rows=${B.parents} why=${G.why.parents} line=${G.line.parents} again=${G.again.parents} empty=${G.empty.parents} pageOf=${pageOf}
          warn=${daily && daily.homeroom && daily.switches['학부모'] && B.people.none ? '학부모 이메일이 없는 학생 ' + B.people.none + '명은 받지 못해요.' : ''} />
      </div>
    </div>`;
  }
  // The checked rows of one list. Checks on rows that left the list are ignored.
  function usePicked(rows) {
    const [ids, setIds] = useState(() => new Set());
    const picked = rows.filter(x => ids.has(x.id));
    const toggle = id => setIds(old => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next; });
    const all = rows.length > 0 && picked.length === rows.length;
    return { picked, has: id => ids.has(id), toggle, only: id => setIds(new Set([id])), clear: () => setIds(new Set()), all, some: picked.length > 0 && !all,
      setAll: on => setIds(on ? new Set(rows.map(x => x.id)) : new Set()) };
  }
  const NC_WORD = { class: '학급 단체톡', personal: '개인톡', parents: '학부모' };
  // OUTLINE-WRITE-01: a row whose lines still hold something the 요약정리's review did not clear (a 「쪽지 원문」 line or a
  // line that may not be in the note). The row says so in amber; sending is not blocked (the owner has not decided that).
  const NC_UNCHECKED = '검수에서 확인할 내용이 있어요', NC_UNCHECKED_TIP = '이 안내에는 AI 검수가 「온전히」라고 확인하지 못한 줄이 있어요. [보기]에서 「쪽지 원문」이 붙은 줄을 확인해 주세요.';
  const ncUnchecked = row => (row.parts || []).some(part => (part.items || []).some(x => x.k === 'line' && (x.line.q || x.line.inv || (x.line.notes || []).some(n => n.q || n.inv))));
  // The small grey words after a row's title: who gets it (개인톡), or how far an earlier send came (학부모).
  function ncRowMeta(row) {
    if (row.sending) return '보내는 중';
    const lost = row.lost ? '명단에 없는 이름 ' + row.lost + '개' : '', labels = list => list.map(s => s.label).join(', ');
    if (row.kind === 'personal') return [labels(row.unread ? row.held : row.students), row.noMail.length ? '이메일 없는 학생 ' + labels(row.noMail) : '', row.unsure.length ? '결과 확인 못 함 ' + labels(row.unsure) : '', lost].filter(Boolean).join(' · ');
    return row.unknown ? '결과 확인 못 함' : row.unread ? '' : row.resume ? '아직 받지 못한 학부모 ' + row.left + '명' : '';
  }
  // The row's one line (ROW-ONE-LINE-01, owner 2026-11-30): a 개인톡 row names its first student and counts the rest
  // (「3번 ○○○ 외 2명」), so the row never grows. Every label is in 보기, in the confirmation and in the row's tooltip.
  function ncRowShort(row) {
    if (row.sending || row.kind !== 'personal') return ['', ncRowMeta(row)];
    const one = list => (list.length ? list[0].label + (list.length > 1 ? ' 외 ' + (list.length - 1) + '명' : '') : '');
    // [never cut, may be cut with an ellipsis]
    // 「명단에 없는 이름 n개」 is not on the row: the row says who gets it, and 보기, the confirmation and the tooltip
    // say the names that matched no student (owner 2026-11-30: a warning cut to nothing is worse than none here).
    return [one(row.unread ? row.held : row.students), [row.noMail.length ? '이메일 없는 학생 ' + row.noMail.length + '명' : '', row.unsure.length ? '결과 확인 못 함 ' + row.unsure.length + '명' : '']
      .filter(Boolean).join(' · ')];
  }
  // One card of the tab: its rows and exactly two buttons, [삭제] and the card's own send. Both are always there; a
  // button that cannot work now is grey and tells why when pressed. A row opens what will go out; its checkbox only
  // picks it for [삭제].
  function NoticeCard(p) {
    const ctx = p.ctx, rows = p.rows, wide = p.kind === 'parents', pick = usePicked(rows.filter(ncPickable)), n = pick.picked.length;
    const delWhy = ctx.roWhy() || (typeof ctx.opts.noticeSkip !== 'function' ? { text: '이 화면에서는 안내를 뺄 수 없어요.', tone: 'muted' } : n ? null : hint('목록에서 뺄 안내를 먼저 골라 주세요.'));
    // PICK-SEND-01 (owner 2026-11-30): ticked rows that can go now. A column's own send takes them when there are
    // any, else every row; 학부모에게 has [고른 것만 보내기] for them and its main button always sends every row.
    const only = pick.picked.filter(ncReady).map(row => row.id);
    const send = ids => ctx.openDialog({ kind: 'notice-send', what: p.kind, only: ids && ids.length ? ids : null });
    const pickWhy = p.why || (only.length ? null : hint('보낼 안내를 먼저 골라 주세요.'));
    // RIGHT-CLICK-01: a row that is not ticked is ticked alone; a row that cannot be ticked opens nothing.
    const pickAt = t => {
      const el = t.closest('[data-nid]'), row = el && rows.find(x => String(x.id) === el.getAttribute('data-nid'));
      if (!row || !ncPickable(row)) return false;
      if (!pick.has(row.id)) pick.only(row.id);
      return true;
    };
    // MORE-MENU-01 (stage 3): [삭제] does not send, so it is the item of the card's [더보기]; the sends stay on screen.
    const acts = html`${wide ? html`<${Btn} ctx=${ctx} cls="att-btn-tonal" why=${pickWhy} onClick=${() => send(only)}>고른 것만 보내기</${Btn}>` : null}
      <${Btn} ctx=${ctx} cls=${wide ? 'att-btn' : 'att-btn-tonal att-btn-sm'} why=${p.why} onClick=${() => send(wide ? null : only)}>${p.send}</${Btn}>
      <${MoreMenu} ctx=${ctx} label=${p.title + ' 더보기'} at=${'nt:' + p.kind} onAt=${pickAt} items=${[{ label: '삭제', danger: true, why: delWhy,
        run: () => ctx.openDialog({ kind: 'notice-skip', rows: pick.picked.map(row => ({ row, pages: p.pageOf(row) })), done: pick.clear }) }]} />`;
    // One checkbox at the left of the title ticks every row or none. It is always there, so the title does not move.
    const pickable = rows.filter(ncPickable).length, box = useRef(null);
    useEffect(() => { if (box.current) box.current.indeterminate = pick.some; }, [pick.some]);
    const allBox = html`<input type="checkbox" ref=${box} class="att-nt-all" checked=${pick.all} disabled=${pickable ? null : true} aria-label=${p.title + ' 모두 고르기'} onChange=${() => pick.setAll(!pick.all)} />`;
    const list = html`<div class=${'att-nt-rows' + (wide ? '' : ' att-mcol-b')}>${rows.length ? rows.map(row => { const [lead, rest] = ncRowShort(row); return html`<div class=${'att-nt-row' + (row.unknown || row.unread ? ' att-nt-dim' : '')} key=${row.id} data-nid=${row.id} title=${row.unknown && row.elsewhere ? NC_UNKNOWN_ELSEWHERE : row.unread ? NC_STATE_UNREAD : null}>
          <input type="checkbox" checked=${pick.has(row.id)} disabled=${ncPickable(row) ? null : true} aria-label=${row.title + ' 고르기'} onChange=${() => pick.toggle(row.id)} />
          <button type="button" class="att-nt-open" disabled=${row.empty ? true : null} aria-label=${row.title + ' 보낼 내용 보기'} onClick=${() => ctx.openDialog({ kind: 'notice-view', row })}>
            <span class="att-nt-t" title=${row.title}>${row.title}</span>${ncUnchecked(row) ? html`<span class="att-nt-ck" title=${NC_UNCHECKED_TIP}>${NC_UNCHECKED}</span>` : null}${lead ? html`<span class="att-nt-ml" title=${ncRowMeta(row) || null}>${lead}</span>` : null}<span class="att-nt-m" title=${ncRowMeta(row) || null}>${lead && rest ? '· ' + rest : rest}</span>
            <span class="att-nt-v">${row.empty ? '' : '보기'}</span></button></div>`; })
        : html`<p class="att-mempty">${p.empty}</p>`}</div>`;
    // A line about what the server holds (not read, or unknown from another PC) ends with the window's own 새로 읽기:
    // the state is read again only when the teacher asks (no timer).
    const line = p.again && p.line ? html`<div class="att-nt-x att-nt-xr"><span class="att-nt-xt" title=${p.line}>${p.line}</span>
        <${Btn} ctx=${ctx} cls="att-link att-nt-re" why=${ctx.S.reading ? { text: T.REFRESHING, tone: 'muted' } : null} onClick=${ctx.manualRefresh}>↻ 새로 읽기</${Btn}></div>`
      : html`<div class="att-nt-x">${p.line || ''}</div>`;
    if (wide) return html`<section class="att-card att-nt-parent" data-ctx-more=${'nt:' + p.kind}>
      <div class="att-mhero-r"><div class="att-mhero-t">${allBox}<h3>${p.title}</h3><span>${p.summary}</span></div><span class="att-nt-pa">${acts}</span></div>
      ${line}${list}${p.warn ? html`<div class="att-notice att-warn att-nt-warn">${p.warn}</div>` : null}</section>`;
    // STUDENT-CARD-T-01: 개인톡 and 학급 단체톡 are the two columns of the one 학생에게 card, not cards of their own.
    return html`<div class="att-mcol" data-ctx-more=${'nt:' + p.kind}><div class="att-mcol-h"><span class="att-mcol-t">${allBox}<h3>${p.title}</h3></span><span class="att-mcol-a">${acts}</span></div>${line}${list}</div>`;
  }
  const SEND_ERROR_TEXT = { STUDENT_CHAT_RECIPIENT_REJECTED: '학생의 Google Chat 계정으로 보낼 수 없어요. 학생·학부모 명단의 이메일을 확인해 주세요.', CHAT_MESSAGE_REJECTED: 'Google Chat이 이 메시지를 받지 않았어요.', CHAT_NOT_CONNECTED: 'Google Chat 연결이 필요해요.',
    PARTLY_DELIVERED: '이미지 일부만 보냈어요. 다시 보내지 않아요.' };
  const sendErrorText = (code, guardian) => (!code ? '' : guardian && code === 'STUDENT_CHAT_RECIPIENT_REJECTED' ? '학부모의 Google Chat 계정으로 보낼 수 없어요. 학생·학부모 명단의 학부모 이메일을 확인해 주세요.' : SEND_ERROR_TEXT[code] || (/^[A-Z0-9_]+$/.test(code) ? '보내지 못했어요.' : code));
  // The word for a send-log row's kind (LOG-KIND-01). Rows brought in from the old workbook carry the sheet's own words:
  // 「단체방」 went to the class room, 「개인DM」·「출결 개인톡」 to one student. A kind this table does not know is 개인톡
  // only when it is a server kind; an unknown word from the sheet is shown as it is.
  const LOG_KIND = { 'chat-class': '학급 단체톡', 'chat-greeting': '인사', 'chat-guardian-notice': '학부모', 'chat-guardian-link': '학부모',
    'chat-student-notice': '개인톡', '단체방': '학급 단체톡', '개인DM': '개인톡', '출결 개인톡': '개인톡' };
  const logKind = x => { const k = String(x.kind || '').trim(); return LOG_KIND[k] || (!k || /^chat-/.test(k) ? '개인톡' : k); };
  /* SENT-LOG-GROUP-01 (owner 2026-12-04): one send, one row. The server writes a row a recipient; rows that share
     notice.requestId and notice.audience are one send and are drawn as one row with the recipients bundled and the
     results counted. A row without `notice` (before 2026-11-30, or not a notice) stays a row of its own and is never
     matched by its time. The row is named after what was sent: the note's 두괄식 kind and its title as saved with the
     pictures on this PC, else as the note this PC still has says, else the first line of the text that went. */
  const logWord = x => LOG_RESULT[x.result] || x.result || '';
  const logGuardian = x => /^chat-guardian/.test(String(x.kind || ''));
  const logText = x => (typeof x.text === 'string' && x.text.length > 0 ? x.text : String(x.preview || ''));
  const logPic = x => /^\[이미지 (\d+)장\]\s?([\s\S]*)$/.exec(logText(x));
  // A failed paper reminder can be sent again from the log (its rows are still unsubmitted): the ids of its rows, or null.
  function logResendIds(D, x) {
    if (x.result !== '실패' || !x.effectId) return null;
    if (!D.rows.some(r => r.reminder?.effectId === x.effectId && r.reminder.state === '실패')) return null;
    return D.rows.filter(r => r.reminder?.effectId === x.effectId).map(r => r.id);
  }
  // 「학생 22명」 for the class room, 「○○○ 외 21명」 for 1:1 sends, the one label for one recipient.
  function logWho(g) {
    const first = g.rows[0], label = spaceLabel(first.targetLabel) || '—';
    if (g.rows.length === 1) { const m = /\((학생\s*\d+명)\)\s*$/.exec(label); return m && String(first.kind || '') === 'chat-class' ? m[1] : label; }
    return label.replace(/^\d{1,3}번\s+/, '') + ' 외 ' + (g.rows.length - 1) + '명';
  }
  // The chips of a send's result: the word alone when every recipient has the same result, else a count of each.
  const logChips = g => g.counts.map(c => html`<${Chip} key=${c.tone} tone=${c.tone}>${(c.tone === 'ok' ? '보냄' : c.tone === 'warn' ? '보내지 못함' : LOG_RESULT[c.word] || c.word || '보내는 중') + (g.counts.length > 1 || (g.rows.length > 1 && c.tone !== 'ok') ? ' ' + c.n : '')}</${Chip}>`);
  // What this PC knows of the sends in the log: the pictures' meta (saved at send time) and the notes it still has.
  // Kept while the window is open; a new account starts empty (memo.gen).
  const logKnown = { gen: 0, sends: new Map(), notes: new Map() };
  const logKnownNow = () => { if (logKnown.gen !== memo.gen) { logKnown.gen = memo.gen; logKnown.sends = new Map(); logKnown.notes = new Map(); } return logKnown; };
  const logNameOf = v => { const kind = String((v && v.kind) || '').trim(), title = String((v && v.title) || '').trim(); return kind || title ? { kind, title } : null; };
  // { kind, title, more } of a send: kind may be '' (no headline); more: how many other notes went in the same picture.
  function logName(g) {
    if (g.batchName) return { kind: '', title: g.batchName, more: 0, all: [] };
    const known = logKnownNow(), x = g.head, saved = g.requestId ? known.sends.get(g.requestId) : null;
    const keys = x.notice && Array.isArray(x.notice.noteKeys) ? x.notice.noteKeys.filter(k => typeof k === 'string') : [];
    const names = (saved && saved.names.length ? saved.names : keys.map(k => known.notes.get(k))).map(logNameOf).filter(Boolean);
    if (names.length) return { kind: names[0].kind, title: names[0].title, more: Math.max(0, Math.max(names.length, keys.length) - 1), all: names };
    const pic = logPic(x), line = String(pic ? pic[2] : logText(x)).split('\n')[0].replace(/예요\.$/, '').trim();
    return { kind: '', title: line || (pic ? '안내' : '—'), more: 0, all: [] };
  }
  // WIN-TOOL-01 (owner 2026-12-08): the log is drawn in two places and a row is in exactly one of them. A row of a
  // Brity notice (the 안내 tab sent it: it carries `notice`, or its kind is the class room's or a notice's) is in the
  // 안내 tab's card; every other row (a link, a greeting, a reminder, an older 개인톡 without a mark) is 출결관리's
  // Google Chat 발송기록. A row is never told apart by its time or text.
  const logOfNotice = x => !!x.notice || ['chat-class', 'chat-guardian-notice', 'chat-student-notice', '단체방'].indexOf(String(x.kind || '').trim()) >= 0;
  function SendLogTab(p) {
    const ctx = p.ctx;
    if (!ctx.D || !ctx.W) return null;
    return html`<${NoticeSlot} ctx=${ctx} /><div class="att-mtab"><${SendLogCard} ctx=${ctx} scope=${winOf(ctx.opts) === 'note' ? 'note' : 'tool'} /></div>`;
  }
  function SendLogCard(p) {
    // scope "tool": 출결관리's own screen (no card title: the screen's title says it); "note": the 도우미 window's own
    // screen, the notices only (stage 3). `full` is the whole log, for the pictures' clean-up below.
    const tool = p.scope === 'tool', own = tool || p.scope === 'note';
    const ctx = p.ctx, D = ctx.D, full = D.raw.sendLog || [], log = full.filter(x => logOfNotice(x) !== tool), groups = sendLogGroups(log), [, bump] = useState(0), [pageAt, setPageAt] = useState(0);
    const cut = Number(D.raw.sendLogCount) > full.length ? '최근 ' + full.length + '건 가운데 ' : '';
    const ids = [...new Set(groups.map(g => g.requestId).filter(Boolean))], want = ids.join('\n');
    useEffect(() => {
      let ended = false;
      const known = logKnownNow(), gen = memo.gen, live = () => !ended && gen === memo.gen;
      (async () => {
        if (ids.length && typeof ctx.opts.noticeImagesList === 'function') {
          const out = await ctx.opts.noticeImagesList(ids), sends = out && out.sends && typeof out.sends === 'object' ? out.sends : {};
          if (!live()) return;
          ids.forEach(id => { const v = sends[id]; if (v && Array.isArray(v.names)) known.sends.set(id, { count: Number(v.count) || 0, names: v.names }); else known.sends.delete(id); });
          bump(n => n + 1);
        }
        // A send without saved pictures (an older send, or one from another PC): the notes this PC still has name it.
        const keys = [...new Set(groups.filter(g => g.requestId && !known.sends.has(g.requestId)).flatMap(g => (Array.isArray(g.head.notice.noteKeys) ? g.head.notice.noteKeys : [])).filter(k => typeof k === 'string' && !known.notes.has(k)))];
        if (typeof ctx.opts.noticeNotes === 'function') for (let at = 0; at < keys.length; at += 20) {
          const part = keys.slice(at, at + 20), out = await ctx.opts.noticeNotes(part);
          if (!live()) return;
          part.forEach(k => known.notes.set(k, null));
          ((out && out.notes) || []).forEach(n => { if (n && typeof n.server_key === 'string') known.notes.set(n.server_key, { kind: n.headline && typeof n.headline.kind === 'string' ? n.headline.kind.slice(0, 24) : '', title: typeof n.title === 'string' ? n.title : '' }); });
          bump(n => n + 1);
        }
        // The pictures of a send that fell out of the 300 rows are removed: only when the log is full, and only those saved before its oldest row.
        if (full.length && Number(D.raw.sendLogCount) > full.length && typeof ctx.opts.noticeImagesPrune === 'function') {
          const times = full.map(x => Date.parse(x.at));
          if (times.every(t => Number.isFinite(t))) await ctx.opts.noticeImagesPrune(ids, Number(D.year) || 0, Math.floor(Math.min(...times) / 1000));
        }
      })().catch(error => console.error(error));
      return () => { ended = true; };
    }, [want, memo.gen]);
    // A failed paper reminder can be sent again from here (its rows are still unsubmitted). A notice is never sent
    // again from the log (NOTICE-TAB-01): what did not go is still a row of the cards above.
    // In a press of several recipients the button is on that recipient's line of 보낸 내용 보기 (SENT-LOG-BATCH-01).
    const acts = x => {
      const ids = logResendIds(D, x);
      if (!ids) return null;
      return html`<${Btn} ctx=${ctx} cls="att-link" why=${ctx.roWhy()} onClick=${() => ctx.openDialog({ kind: 'chat-send', mode: 'reminders', resendOf: x.effectId, ids })}>다시 보내기</${Btn}>`;
    };
    // LOG-VIEW-01 (owner 2026-11-30): a row opens what was sent. The cell that holds [다시 보내기] does not.
    const view = g => ctx.openDialog({ kind: 'log-view', rows: g.rows, requestId: g.requestId, batchName: g.batchName });
    // LIST-PAGE-01 (owner 2026-12-08): 출결관리's log is not a low scrolling box; over ten rows it is paged.
    const pages = own ? Math.max(1, Math.ceil(groups.length / PAGE_ROWS)) : 1, page = Math.min(pageAt, pages - 1);
    const shown = own ? groups.slice(page * PAGE_ROWS, (page + 1) * PAGE_ROWS) : groups;
    return html`<section class=${'att-card' + (own ? ' att-slog-own' : '')}><div class="att-card-h">${own ? null : html`<h3>Google Chat 발송기록</h3>`}<span class="att-faint">${cut + (tool ? '출결관리에서 보낸 것 ' + groups.length : own ? '도우미에서 보낸 것 ' + groups.length : 'Brity Messenger 안내 ' + log.length) + '건'}</span></div>
      ${groups.length ? html`<div class="att-slog">${shown.map(g => {
        const x = g.head, name = logName(g), pic = logPic(x), who = logWho(g), act = g.rows.length === 1 ? acts(x) : null;
        const errs = [...new Set(g.rows.map(r => sendErrorText(r.error, logGuardian(r))).filter(Boolean))];
        return html`<div key=${g.key} class="att-slog-row" role="button" tabindex="0" aria-label=${[name.kind, name.title].filter(Boolean).join(' ') + ' · ' + who + ' 보낸 내용 보기'} onClick=${() => view(g)} onKeyDown=${ev => { if (ev.target === ev.currentTarget && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); view(g); } }}>
          <span class="att-slog-when" title=${x.updatedBy?.deviceLabel || null}>${atLong(x.at)}</span>
          <div class="att-slog-main">
            <div class="att-slog-t" title=${[name.kind, name.title + (name.more ? ' 외 ' + name.more + '건' : '')].filter(Boolean).join(' ') + (errs.length ? ' · ' + errs.join(' · ') : '')}>${name.kind ? html`<b>${name.kind}</b>` : null}<span class=${name.kind ? '' : 'att-slog-only'}>${name.title + (name.more ? ' 외 ' + name.more + '건' : '')}</span></div>
            <div class="att-slog-m"><${Chip} tone="muted">${logKind(x)}</${Chip}><span>${who}</span><span>${pic ? '· 그림 ' + pic[1] + '장' : '· 글'}</span></div>
          </div>
          <div class="att-slog-res">${logChips(g)}${act ? html`<span class="att-slog-a" onClick=${ev => ev.stopPropagation()} onKeyDown=${ev => ev.stopPropagation()}>${act}</span>` : null}</div>
        </div>`; })}</div>`
        : html`<p class="att-mempty">발송기록이 없어요.</p>`}
      ${own ? html`<${Pager} page=${page} pages=${pages} set=${setPageAt} label="발송기록 쪽" />` : null}
    </section>`;
  }
  // What one row of the send log sent, as far as the record says. The server never keeps a picture (R17); a notice's row is
  // "[이미지 n장] " and the text that went with it. That text always goes with a picture and is the same every time, so
  // the view of a picture send shows the picture only (owner 2026-11-30); a text send shows its 「보낸 글」. A row without the whole text has only its first letters: 120 from
  // the server, 200 from the old workbook (import). The view says so only when the preview is as long as its own limit.
  const logPreviewMax = x => (/^chat-/.test(String(x.kind || '')) ? 120 : 200);
  // The card of a notice in the send log, drawn again from the notes this PC still has (LOG-VIEW-01). `ref` is what the
  // server's row says of the send: the note keys the app sent, the audience and, for 개인톡, the student. Every note must
  // be here with something for that reader; else null and the view says no picture is saved on this PC.
  async function ncLogCard(ctx, x, caption) {
    const D = ctx.D, ref = x.notice, keys = ref && Array.isArray(ref.noteKeys) ? ref.noteKeys.filter(k => typeof k === 'string') : [];
    if (!keys.length || typeof ctx.opts.noticeNotes !== 'function') return null;
    const out = await ctx.opts.noticeNotes(keys), found = ncNotes({ notes: out && out.notes }, D).notes;
    const notes = keys.map(k => found.find(n => n.serverKey === k)), id = String(ref.studentId || '');
    if (notes.some(n => !n)) return null;
    const own = n => (ref.audience === 'student' ? n.items.filter(it => it.nm && it.nm.named && it.to !== '학부모' && it.nm.ids.has(id))
      : ncOwn(n, ref.audience === 'guardian' ? '학부모' : '학생'));
    const parts = notes.map(n => ncItems(n, own(n)));
    if (parts.some(list => !list.length)) return null;
    const title = String(caption || '').split('\n')[0].replace(/예요\.$/, '').trim();
    return { cls: classLabelOf(D.doc), title: title || '안내', items: parts.flat(), caption };
  }
  // The view of one send (SENT-LOG-GROUP-01): what it was, when, the result, the pictures and every recipient with
  // that recipient's own result. The pictures are the PNGs this PC saved when it sent (never uploaded); a send without
  // them (before 2026-12-04, or from another PC) is drawn again from the notes this PC still has, or says there is none.
  function LogViewDialog(p) {
    const ctx = p.ctx, rows = Array.isArray(p.d.rows) && p.d.rows.length ? p.d.rows : [p.d.row], x = rows[0], many = rows.length > 1;
    const g = { requestId: String(p.d.requestId || ''), batchName: String(p.d.batchName || ''), head: x, rows, all: rows };
    // SENT-LOG-BATCH-01: when the recipients of one press got different words (a link names its student, a reminder its
    // dates), each recipient's line carries that recipient's own text; the same words for all are shown once below.
    const own = many && !logPic(x) && new Set(rows.map(logText)).size > 1;
    const again = r => { const ids = many ? logResendIds(ctx.D, r) : null; return ids ? html`<${Btn} ctx=${ctx} cls="att-link" why=${ctx.roWhy()} onClick=${() => ctx.openDialog({ kind: 'chat-send', mode: 'reminders', resendOf: r.effectId, ids })}>다시 보내기</${Btn}>` : null; };
    g.counts = ['ok', 'warn', 'muted'].map(tone => ({ tone, n: rows.filter(r => logTone(r) === tone).length, word: (rows.find(r => logTone(r) === tone) || {}).result })).filter(c => c.n);
    // A server that keeps the whole text says so in `text`; an older row has only the first letters (`preview`).
    const whole = typeof x.text === 'string' && x.text.length > 0, text = logText(x), pic = logPic(x), name = logName(g);
    const failed = rows.map(r => ({ r, err: sendErrorText(r.error, logGuardian(r)) })).filter(e => e.err);
    // saved: undefined while it is read, null when this PC has none, else the pictures. card: the same for the redraw.
    // far: this PC has no picture of the send and its records show the send was not made here (another computer).
    const [saved, setSaved] = useState(undefined), [card, setCard] = useState(undefined), [big, setBig] = useState(-1), [far, setFar] = useState(false);
    useEffect(() => {
      let ended = false;
      if (!pic) { setSaved(null); setCard(null); return undefined; }
      (async () => {
        let out = null;
        if (g.requestId && typeof ctx.opts.noticeImagesRead === 'function') { try { out = await ctx.opts.noticeImagesRead(g.requestId); } catch (error) { console.error(error); } }
        const images = out && Array.isArray(out.images) ? out.images.filter(b => typeof b === 'string' && /^[A-Za-z0-9+/=]+$/.test(b)) : [];
        if (ended) return;
        // REMIND-LOG-ROW-01 (owner 2026-12-04): the first picture is shown large as the view opens, so it can be read at once.
        if (images.length) { setSaved({ images }); setCard(null); setBig(0); return; }
        if (out && out.origin === 'elsewhere' && rows.some(r => logTone(r) === 'ok')) setFar(true);
        setSaved(null);
        const made = await ncLogCard(ctx, x, pic[2]).catch(error => { console.error(error); return null; });
        if (!ended) setCard(made);
      })();
      return () => { ended = true; };
    }, []);
    const titles = name.all.map(n => n.title).filter(Boolean);
    return html`<h4 id="att-dlg-title">${'보낸 내용 보기 · ' + logKind(x) + (name.all.length ? ' · ' + (name.kind || name.title) : g.batchName ? ' · ' + g.batchName : '')}</h4>
      <dl class="att-lv">
        ${titles.length ? html`<dt>쪽지</dt><dd>${titles.map((t, i) => html`<div key=${i}>${t}</div>`)}</dd>` : null}
        ${many ? null : html`<dt>받는 사람</dt><dd>${spaceLabel(x.targetLabel) || '—'}</dd>`}
        <dt>보낸 때</dt><dd>${atLong(x.at)}</dd>
        <dt>결과</dt><dd><span class="att-slog-res att-slog-res-l">${logChips(g)}</span>${!many && failed.length ? html`<span class="att-lv-e">${failed[0].err}</span>` : null}</dd>
      </dl>
      ${pic ? html`<div class="att-nc-colh att-nv-h"><b>보낸 그림</b>${saved ? html`<span class="att-faint">· 누르면 크게 보여요</span>` : null}</div>` : null}
      ${pic && saved ? html`<div class="att-slog-thumbs">${saved.images.map((b64, n) => html`<button type="button" key=${n} class=${'att-slog-thumb' + (big === n ? ' att-slog-big' : '')} aria-pressed=${big === n ? 'true' : 'false'}
          aria-label=${'보낸 그림 ' + (n + 1) + '/' + saved.images.length + (big === n ? ' 작게 보기' : ' 크게 보기')} onClick=${() => setBig(big === n ? -1 : n)}><img alt="" src=${'data:image/png;base64,' + b64} /></button>`)}</div>
        <p class="att-faint att-nc-warn">보낸 그림은 이 PC에만 저장돼요.</p>` : null}
      ${pic && saved === null && card ? html`<p class="att-faint att-nc-warn att-lv-again">${(far ? NC_SENT_ELSEWHERE : '이 PC에 저장된 그림이 없어요.') + ' 이 PC에 남은 쪽지로 지금 다시 그린 그림이에요. 보낸 뒤 내용 요약정리를 다시 만들었다면 보낸 그림과 다를 수 있어요.'}</p>
        <${NcPagesView} card=${card} />` : null}
      ${pic && saved === null && card === null ? html`<p class="att-faint att-nc-warn att-lv-again">${'이미지 ' + pic[1] + '장 · ' + (far ? NC_SENT_ELSEWHERE : '이 PC에 저장된 그림이 없어요.')}</p>` : null}
      ${pic && (saved === undefined || (saved === null && card === undefined)) ? html`<p class="att-faint att-nc-warn att-lv-again">그림을 확인하는 중이에요.</p>` : null}
      ${many ? html`<div class="att-nc-colh att-nv-h"><b>${'받는 사람 ' + rows.length + '명'}</b></div>
        ${own ? html`<ul class="att-slog-people att-slog-own">${rows.map((r, i) => html`<li key=${r.effectId || r.id || i}><div class="att-slog-pl"><span>${spaceLabel(r.targetLabel) || '—'}</span>${again(r)}<${Chip} tone=${logTone(r)}>${logWord(r)}</${Chip}></div>
            <pre class="att-nv-cap">${logText(r) || '—'}</pre>
            ${!(typeof r.text === 'string' && r.text.length > 0) && logText(r).length >= logPreviewMax(r) ? html`<p class="att-faint att-nc-warn">이 기록에는 글의 앞부분만 남아 있어요.</p>` : null}</li>`)}</ul>`
          : html`<ul class="att-slog-people">${rows.map((r, i) => html`<li key=${r.effectId || r.id || i}><span>${spaceLabel(r.targetLabel) || '—'}</span>${again(r)}<${Chip} tone=${logTone(r)}>${logWord(r)}</${Chip}></li>`)}</ul>`}
        ${failed.map((e, i) => html`<p class="att-faint att-nc-warn" key=${i}>${(spaceLabel(e.r.targetLabel) || '—') + ': ' + e.err}</p>`)}` : null}
      ${pic || own ? null : html`<div class="att-nc-colh att-nv-h"><b>보낸 글</b></div>
      <pre class="att-nv-cap">${text || '—'}</pre>
      ${!whole && text.length >= logPreviewMax(x) ? html`<p class="att-faint att-nc-warn">이 기록에는 글의 앞부분만 남아 있어요.</p>` : null}`}
      <${Foot}><${CancelBtn} ctx=${ctx} label="닫기" /></${Foot}>`;
  }
  // REMIND-LOG-ROW-01 (owner 2026-12-04): every reminder sent about one attendance row, newest first: when, the
  // result, why it failed, and the whole text that went. A reminder goes to the student only. A send made before the
  // server kept the row ids is listed only when it is the row's latest one; when more reached the student than are
  // listed, the view says so.
  function RemLogDialog(p) {
    const ctx = p.ctx, D = ctx.D, r = D.rowById.get(p.d.rowId);
    if (!r) return html`<h4 id="att-dlg-title">독려 기록</h4><p class="att-subtle">이 출결 줄을 찾을 수 없어요.</p><${Foot}><${CancelBtn} ctx=${ctx} label="닫기" /></${Foot}>`;
    const rem = r.reminder || {}, n = remCount(r), sends = remSends(D, r);
    let ord = n;
    const list = sends.map(x => {
      const unknown = !!rem.effectId && x.effectId === rem.effectId && r.remUnknown, ok = !unknown && logTone(x) === 'ok';
      return { x, tone: unknown ? 'muted' : logTone(x), word: unknown ? '결과 확인 필요' : logWord(x), nth: ok && ord > 0 ? ord-- : 0,
        err: unknown ? '' : sendErrorText(x.error), text: logText(x), cut: !(typeof x.text === 'string' && x.text.length > 0) && logText(x).length >= logPreviewMax(x) };
    });
    const listed = list.filter(e => e.nth).length;
    const day = r.date ? Number(r.date.slice(5, 7)) + '월 ' + Number(r.date.slice(8, 10)) + '일 출결 서류' : '';
    const state = r.remUnknown ? '마지막은 결과 확인 필요' : rem.state === '발송중' ? '지금 보내는 중' : rem.state === '실패' ? '마지막은 보내지 못함' : '';
    const ids = rem.state === '실패' && rem.effectId ? D.rows.filter(v => v.reminder && v.reminder.effectId === rem.effectId).map(v => v.id) : null;
    return html`<h4 id="att-dlg-title">${'독려 기록 · ' + r.label}</h4>
      <p class="att-subtle att-rem-sub">${[day, n ? '지금까지 ' + n + '번 보냄' : '아직 보낸 적 없음', state].filter(Boolean).join(' · ')}</p>
      ${list.map((e, i) => html`<div class="att-rem-send" key=${e.x.effectId || e.x.id || i}>
        <div class="att-rem-h">${e.nth ? html`<b>${e.nth + '번째'}</b>` : null}<span>${atLong(e.x.at)}</span><${Chip} tone=${e.tone}>${e.word}</${Chip}></div>
        ${e.err ? html`<span class="att-rem-why">${e.err}</span>` : null}
        <pre class="att-nv-cap att-rem-text">${e.text || '—'}</pre>
        ${e.cut ? html`<p class="att-faint att-nc-warn">이 기록에는 글의 앞부분만 남아 있어요.</p>` : null}
      </div>`)}
      ${!list.length ? html`<p class="att-faint att-rem-more">보낸 내용이 기록에 남아 있지 않아요.</p>` : null}
      ${n > listed ? html`<p class="att-faint att-rem-more">이전에 보낸 기록은 여기서 볼 수 없어요.</p>` : null}
      <${Foot}>${ids ? html`<${Btn} ctx=${ctx} cls="att-btn-quiet" why=${ctx.roWhy()} onClick=${() => ctx.openDialog({ kind: 'chat-send', mode: 'reminders', resendOf: rem.effectId, ids })}>다시 보내기</${Btn}>` : null}<${CancelBtn} ctx=${ctx} label="닫기" /></${Foot}>`;
  }
  const EXCLUDED_WHY = { 'email-missing': '학생·학부모 명단에 이메일이 없어 보내지 않아요', 'class-missing': '학급 단체톡이 없어 보내지 않아요',
    'greeting-rejected': '첫 인사를 받지 못한 학생이라 보내지 않아요', 'link-send-pending': '링크를 보내는 중이라 보내지 않아요',
    'guardian-email-missing': '학생·학부모 명단에 학부모 Google 이메일이 없어 보내지 않아요',
    'guardian-chat-rejected': 'Google이 받지 않았던 학부모라 Chat으로 보내지 않아요. [링크 복사·QR 코드]로 보내 주세요' };
  // What already went to this student about these dates, in one line (owner 2026-11-13: no repeats).
  function remHistory(ctx, ids) {
    const rows = (ids || []).map(id => ctx.D.rows.find(x => x.id === id)).filter(Boolean).sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const day = r => r.date ? Number(r.date.slice(5, 7)) + '월 ' + Number(r.date.slice(8, 10)) + '일' : '';
    const md = t => { const k = t ? kst(t) : ''; return k ? Number(k.slice(5, 7)) + '/' + Number(k.slice(8, 10)) : ''; };
    const info = rows.map(r => { const rem = r.reminder || {}, n = Number(rem.sentCount) || (rem.state === '보냄' ? 1 : 0);
      return { day: day(r), n, last: md(rem.lastSentAt || (rem.state === '보냄' ? rem.sentAt : '')) }; });
    const sent = info.filter(x => x.n);
    if (!sent.length) return info.map(x => x.day).join('·') + ' 출결 서류 독려 · 이번이 첫 독려예요';
    const lasts = [...new Set(sent.map(x => x.last).filter(Boolean))].join(', ');
    if (sent.length === info.length && sent.every(x => x.n === sent[0].n)) {
      const n = sent[0].n;
      return info.map(x => x.day).join('·') + ' · 지금까지 ' + n + '번 보냄' + (lasts ? ' (마지막 ' + lasts + ')' : '') + ' · 아직 미제출이라 ' + (n + 1) + '번째로 보내요';
    }
    return info.map(x => x.day + (x.n ? ' ' + x.n + '번 보냄' + (x.last ? '(마지막 ' + x.last + ')' : '') : ' 아직 안 보냄')).join(' · ') + ' · 아직 미제출이라 다시 보내요';
  }
  /* ---------- CHAT-IMAGE-01 (owner 2026-11-25): a notice as pictures, out of the 종합 정리 ----------
     The official notice is the 학생·학부모 안내 part of the saved 종합 정리 of a note read today (the note's own
     sentences, no new wording). NOTICE-TAB-01 (owner 2026-11-27): one note is one card and one Chat message for one
     audience. 학급 단체톡: the lines for the class, to the class group chat. 개인톡: the lines the note names students
     for, 1:1 to those students only (they are in no other picture). 학부모: the lines for parents, to each guardian
     1:1. The card is drawn here, captured on this PC and sent with a fixed short text. What was sent is recorded on
     this PC before the request leaves, so nothing is sent again by itself (C7). The picture lives in memory only. */
  const NC_ROUTE = '/v1/data/chat/send-notice-image', NC_GUARD_ROUTE = '/v1/data/chat/send-guardian-image';
  // 개인톡 (NOTICE-TAB-01): the twin of the guardians' route with studentKeys. The app sends there only when the server
  // lists NC_PERSON_FLAG in the features of /v1/data/read; until then [개인톡만 보내기] is off.
  const NC_PERSON_ROUTE = '/v1/data/chat/send-student-image', NC_FLAG = 'chat-notice-image', NC_PERSON_FLAG = 'chat-notice-student-image';
  // Up to 9 pictures and 12 MB; the server posts them as messages of three, each message under 5 MB.
  const NC_W = 720, NC_PAGE_H = 2000, NC_MAX_PAGES = 9, NC_MAX_BYTES = 12 * 1024 * 1024, NC_MESSAGE_PAGES = 3, NC_MESSAGE_BYTES = 5 * 1024 * 1024;
  const NC_SCALES = [2, 1.5, 1], NC_SIDE_MAX = 8000, NC_TEXT_MAX = 1000, NC_VIEW_FIT = 0.5, NC_THUMB_FIT = 0.11, NC_THUMBS = 3;
  const NC_SETTLE_S = 360;  // a send older than this has ended on the server (its own limit is 300 s)
  const NC_NO_SERVER = '이미지로 보내는 기능은 서버 준비가 끝난 뒤에 쓸 수 있어요.';
  const NC_NO_SERVER_PERSON = '개인톡으로 보내는 기능은 서버 준비가 끝난 뒤에 쓸 수 있어요.';
  const NC_NOTHING = '보내지 못했어요. 아무것도 보내지 않았어요.';
  const NC_UNKNOWN = '보냈는지 확인하지 못했어요. 다시 보내지 말고 학급 단체톡을 확인해 주세요.';
  const NC_GUARD_UNKNOWN = '보냈는지 확인하지 못했어요. 다시 보내지 않았어요.';
  // CHAT-IMAGE-01 review (2026-11-26): the server already has one of these notes going to this reader under another
  // request (another PC, or an earlier press). Nothing went; the note is recorded here as sent and is never sent again.
  const NC_ALREADY = '이 안내는 이미 보냈어요 (다른 컴퓨터 포함).';
  /* Notices from any PC (owner 2026-12-06, D6: 「어느 PC에서나 보내기」). The server refuses a second send of a note to
     a reader whatever PC asks; what was missing is that another PC could not see that before pressing, and [삭제] stayed
     on one PC. When the server lists NC_NOTE_FLAG, the tab reads NC_NOTE_ROUTE for the notes it lists (once when it
     opens, on ↻, after a send and when a send confirmation opens; never on a timer) and merges the answer with this
     PC's own record, the stricter of the two winning:
       this PC's entry has a result (sending, unknown, sent, skip)  -> as this PC says, whatever the server says
       this PC's entry is open, the server says sent or partly      -> sent: this PC's record takes it over (noticeFinish
                                                                       "server"), the row leaves the list as on the PC
                                                                       that sent it; 학부모 go on under that send's id
       open here, unknown on the server                             -> unknown, never sent from here; NC_UNKNOWN_ELSEWHERE
       open here, [삭제] on the server                               -> taken off this PC's list too (noticeSkip)
       open here, the read failed or its answer cannot be read      -> "unread": listed, not sendable; NC_STATE_UNREAD
       open here, the server has nothing, not-sent or rejected      -> open
     A [삭제] of this PC the server does not have yet is sent again under the same request id (NC_SKIP_ROUTE).
     Without the flag nothing is read and everything is as before. */
  const NC_NOTE_ROUTE = '/v1/data/chat/notice-note-status', NC_SKIP_ROUTE = '/v1/data/chat/notice-skip', NC_NOTE_FLAG = 'chat-notice-note-status';
  const NC_UNKNOWN_ELSEWHERE = '다른 컴퓨터에서 이 안내를 보내기 시작했는데 결과를 확인하지 못했어요. 보내기 전에 먼저 확인해 주세요.';
  const NC_STATE_UNREAD = '이 안내를 이미 보냈는지 읽지 못했어요. 읽은 뒤에 보낼 수 있어요.';
  // The result line of a press the server answered with already-sent, when the send that holds the note is one this
  // PC's records show it did not make. When that is not known, NC_ALREADY stays (one of the two, never both).
  const NC_ALREADY_ELSEWHERE = '이 안내는 다른 컴퓨터에서 이미 보냈어요. 이 컴퓨터에서는 아무것도 보내지 않았어요.';
  const NC_SENT_ELSEWHERE = '다른 컴퓨터에서 보냈어요. 그림은 그 컴퓨터에만 저장돼 있어요.';
  const NC_CHANGED = '보낼 안내가 그사이 바뀌었어요. 아무것도 보내지 않았어요. 창을 닫고 다시 열어 주세요.';
  // One sentence a card: shown only where that card has nothing to send.
  const NC_EMPTY = { personal: '오늘 보낼 개인톡이 없어요.', class: '오늘 보낼 학급 단체톡이 없어요.', parents: '오늘 학부모에게 보낼 안내가 없어요.', both: '오늘 보낼 개인톡·학급 단체톡이 없어요.' };
  const NC_OFF = 'Google Chat 안내를 꺼 두었어요 (기본 설정 → 메신저 내 단축키 입력 후 생성)';
  // The card's one stylesheet: the preview, the capture and the drawn fallback all use this text. Colours are
  // app.css tokens only, with the meanings of the 종합 정리 card (SUMMARY-COLOR-01): red is a date, a time or a
  // deadline, navy a key word and the card's own head, orange a 주의.
  const NC_TOKENS = ['--tm-white', '--tm-ink', '--tm-ink2', '--tm-sub', '--tm-line', '--tm-frame', '--tm-fill', '--tm-ol-due', '--tm-ol-key', '--tm-ol-warn', '--tm-ol-warn-soft'];
  const NC_CSS = '.att-nc-stage{display:flex;flex-direction:column;gap:24px;align-items:flex-start;width:720px}'
    + '.att-nc-page{width:720px;display:flex;flex-direction:column;background:var(--tm-white);color:var(--tm-ink);font-family:"Pretendard Variable",Pretendard,"Malgun Gothic",sans-serif;'
    + 'font-size:23px;line-height:1.6;letter-spacing:-0.2px;word-break:keep-all;overflow-wrap:anywhere;text-align:left;overflow:hidden;box-sizing:border-box}'
    + '.att-nc-page *{box-sizing:border-box}'
    + '.att-nc-head{padding:26px 36px 22px;background:var(--tm-ol-key);color:var(--tm-white)}'
    + '.att-nc-head small{display:block;font-size:19px;font-weight:600;opacity:.85;margin:0 0 4px}'
    + '.att-nc-head h1{margin:0;font-size:38px;line-height:1.3;font-weight:800;letter-spacing:-0.6px;color:var(--tm-white)}'
    + '.att-nc-head h1 span{font-weight:600;opacity:.85;font-size:24px;margin-left:10px}'
    + '.att-nc-body{padding:8px 36px 12px}'
    + '.att-nc-item{display:flex;flex-wrap:wrap;gap:0 8px;padding:18px 0 16px;border-top:2px solid var(--tm-line)}'
    // A note's block: its title once, then its lines with no rule between them; a thicker rule where a block starts.
    + '.att-nc-item.att-nc-bs{border-top:3px solid var(--tm-frame)}'
    + '.att-nc-item.att-nc-in{border-top:0;padding-top:0}'
    + '.att-nc-item:first-child{border-top:0}'
    + '.att-nc-bh{flex:0 0 100%;margin:0 0 10px;padding:0;border:0;font-size:27px;line-height:1.4;font-weight:800;letter-spacing:-0.4px;color:var(--tm-ol-key)}'
    + '.att-nc-tx p.att-nc-sec{margin:6px 0 0;font-size:25px;font-weight:800;color:var(--tm-ol-key)}'
    // NOTICE-HEAD-02: the headline box, the 요약정리 card's .ol-hl at the picture's size (kind bold, gist under it, a small grey 요약 tag).
    + '.att-nc-hl{margin:0 0 4px;padding:14px 18px;background:var(--tm-white);border:2px solid var(--tm-line);border-radius:10px}'
    + '.att-nc-tx .att-nc-hl p.att-nc-hlt{margin:0;font-size:28px;line-height:1.45;font-weight:800;color:var(--tm-ink)}'
    + '.att-nc-tx .att-nc-hl p.att-nc-hls{margin:4px 0 0;font-size:23px;line-height:1.6;color:var(--tm-ink2)}'
    + '.att-nc-sum{display:inline-block;margin-left:10px;padding:0 8px;font-size:17px;font-weight:400;line-height:1.5;color:var(--tm-sub);background:var(--tm-fill);border:2px solid var(--tm-line);border-radius:6px;vertical-align:4px}'
    + '.att-nc-no{flex:none;min-width:32px;font-weight:800;color:var(--tm-ol-key)}'
    // OUTLINE-BULLET-01, the 요약정리 card's marks at this picture's letter size (23px to the card's 16px):
    // a filled 9px dot (--tm-ink2) for a line, a 12x3px dash (--tm-faint) for a line under it. Never the letter "·".
    + '.att-nc-no.att-nc-dot{position:relative}'
    + '.att-nc-dot:before{content:"";position:absolute;left:10px;top:calc(.8em - 4.5px);width:9px;height:9px;border-radius:50%;background:var(--tm-ink2)}'
    + '.att-nc-tx{flex:1;min-width:0}'
    + '.att-nc-tx p{margin:0 0 6px;white-space:pre-wrap}'
    + '.att-nc-tx p:last-child{margin-bottom:0}'
    + '.att-nc-type{display:inline-block;margin:0 0 6px;padding:1px 10px;font-size:17px;line-height:1.6;color:var(--tm-sub);background:var(--tm-fill);border-radius:6px}'
    + '.att-nc-d{color:var(--tm-ol-due);font-weight:800;border-bottom:3px solid var(--tm-ol-due)}'
    + '.att-nc-k{color:var(--tm-ol-key);font-weight:800}'
    + '.att-nc-hd{color:var(--tm-sub);font-size:19px;margin-right:10px;padding-right:10px;border-right:2px solid var(--tm-frame)}'
    // OUTLINE-WRITE-01: the note's own sentence under a line the review did not clear, and a line that may not be in the note.
    + '.att-nc-q{color:var(--tm-ink2)}.att-nc-inv{color:var(--tm-ol-warn);border-right-color:var(--tm-ol-warn)}'
    + '.att-nc-att{display:inline-block;margin-left:10px;padding:0 8px;font-size:17px;line-height:1.6;color:var(--tm-sub);background:var(--tm-fill);border-radius:6px}'
    + '.att-nc-nt{list-style:none;margin:2px 0 6px;padding:0}.att-nc-nt>li{position:relative;padding-left:28px;color:var(--tm-ink2)}'
    + '.att-nc-nt>li:before{content:"";position:absolute;left:4px;top:calc(.8em - 1.5px);width:12px;height:3px;background:var(--tm-faint)}'
    + '.att-nc-nt>li.att-nc-w{padding-left:0}.att-nc-nt>li.att-nc-w:before{display:none}'
    + '.att-nc-w>em{margin-right:8px;padding:0 8px;font-style:normal;font-size:17px;font-weight:700;color:var(--tm-ol-warn);background:var(--tm-ol-warn-soft);border:2px solid var(--tm-ol-warn);border-radius:6px}'
    // A table of the note, as a real table (never text with bars). Its letters shrink to fit the card
    // (NC_TB_SIZES); only when the smallest size is still too wide may a word break (att-nc-tbw).
    + '.att-nc-tw{padding:10px 0 4px}'
    + '.att-nc-tc{margin:0 0 6px;font-size:18px;line-height:1.5;font-weight:700;color:var(--tm-ink)}'
    + '.att-nc-tb{width:100%;border-collapse:collapse;table-layout:auto;font-size:19px;line-height:1.45;overflow-wrap:normal}'
    + '.att-nc-tb.att-nc-tbw{overflow-wrap:anywhere}'
    + '.att-nc-tb th,.att-nc-tb td{padding:6px 8px;border:2px solid var(--tm-frame);text-align:left;vertical-align:top;font-weight:400}'
    + '.att-nc-tb th{background:var(--tm-fill);font-weight:700;text-align:center;vertical-align:middle}'
    + '.att-nc-tb td.att-nc-sh{background:var(--tm-fill)}'
    + '.att-nc-tb .att-nc-d{border-bottom-width:2px}'
    + '.att-nc-tb .att-nc-nw{white-space:nowrap;width:1%}.att-nc-tb.att-nc-tbx .att-nc-nw{white-space:normal;width:auto}'
    // A table whose rows and columns the record does not tell: one paragraph a line, a label paragraph bold. No lines are drawn that the note did not have.
    + '.att-nc-tb.att-nc-tbl td{border:0;padding:1px 0}.att-nc-tb.att-nc-tbl td.att-nc-sh{background:none;font-weight:700;padding-top:8px}'
    + '.att-nc-foot{padding:14px 36px 18px;border-top:2px solid var(--tm-line);font-size:18px;color:var(--tm-sub);text-align:right}';
  const NC_HOLDER_IDLE = 'position:absolute;left:0;top:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none';
  // Parked far below the window for the capture: the clip reaches it beyond the viewport. Chromium still shows the
  // clip in the window while it captures; bridge.py _card_cover() holds a still picture over the view for that time.
  const NC_HOLDER_SHOT = 'position:absolute;left:0;top:5000px;width:720px;overflow:visible;pointer-events:none';
  // A date or a time in a sentence: "11월 27일(금) 16:30", "12월 3일 7시 30분", "11/27(금)".
  const NC_DATE = /(\d{1,2}월\s*\d{1,2}일(?:\s*\([월화수목금토일]\))?(?:\s*(?:오전|오후))?(?:\s*\d{1,2}(?::\d{2}|시(?:\s*\d{1,2}분)?))?|\d{1,2}\/\d{1,2}\([월화수목금토일]\)(?:\s*\d{1,2}:\d{2})?)/;
  const ncMarked = text => String(text).split(NC_DATE).map((part, i) => (i % 2 ? html`<span class="att-nc-d">${part}</span>` : part));
  const ncDay = today => Number(today.slice(5, 7)) + '월 ' + Number(today.slice(8, 10)) + '일(' + WD[dow(today)] + ')';
  const NC_TB_SIZES = [19, 17, 15];  // CSS px of a table's letters, largest that fits first; 15 is the floor
  const NC_SHORT = 12;               // letters: a table column with no longer line anywhere does not wrap
  const ncTableOk = t => !!t && typeof t === 'object' && Number.isInteger(t.rows) && Number.isInteger(t.cols) && Number.isInteger(t.head) && Array.isArray(t.cells)
    && t.rows > 0 && t.head >= 0 && t.head < t.rows && t.cells.every(c => c && Number.isInteger(c.r) && Number.isInteger(c.c) && Number.isInteger(c.rs) && Number.isInteger(c.cs) && Array.isArray(c.lines));
  // Header rows that can be repeated on a later picture: none when a header cell reaches into the body.
  const ncHead = t => (t.cells.some(c => c.r < t.head && c.r + c.rs > t.head) ? 0 : t.head);
  const ncBodyRows = t => t.rows - ncHead(t);
  // The next body row after `at` where the table may be cut: no merged cell crosses it.
  function ncSafeNext(t, at) {
    const head = ncHead(t), n = t.rows - head;
    for (let to = at + 1; to < n; to++) if (!t.cells.some(c => c.r < head + to && c.r + c.rs > head + to)) return to;
    return n;
  }
  function NcTable(p) {
    const t = p.t, head = ncHead(t), look = p.look || {};
    // A column whose every cell is short ("1-2반", "11월 27일(금)") keeps each cell on one line and takes only the width
    // it needs; the long columns share the rest. Dropped (att-nc-tbx) only when the table would not fit otherwise.
    const long = new Set(), seen = new Set();
    if (t.list !== true) t.cells.forEach(c => { for (let k = c.c; k < c.c + c.cs; k++) { seen.add(k); if (c.cs > 1 || c.lines.some(line => String(line).length > NC_SHORT)) long.add(k); } });
    const tight = c => c.cs === 1 && seen.has(c.c) && !long.has(c.c);
    const row = (r, Tag) => html`<tr key=${r}>${t.cells.filter(c => c.r === r).sort((a, b) => a.c - b.c).map(c => html`<${Tag} key=${c.c} rowSpan=${c.rs > 1 ? c.rs : null} colSpan=${c.cs > 1 ? c.cs : null}
      class=${[Tag === 'td' && c.shade ? 'att-nc-sh' : '', tight(c) ? 'att-nc-nw' : ''].filter(Boolean).join(' ') || null}>${c.lines.map((line, i) => html`<div key=${i}>${ncMarked(line)}</div>`)}</${Tag}>`)}</tr>`;
    const span = (a, b, Tag) => { const out = []; for (let r = a; r < b; r++) out.push(row(r, Tag)); return out; };
    return html`<div class="att-nc-tw" data-tb=${p.k}>${t.caption ? html`<p class="att-nc-tc">${t.caption}</p>` : null}
      <table class=${'att-nc-tb' + (t.list === true ? ' att-nc-tbl' : '') + (look.wrap ? ' att-nc-tbw' : '') + (look.loose ? ' att-nc-tbx' : '')} style=${look.fs ? 'font-size:' + look.fs + 'px' : null}>${head ? html`<thead>${span(0, head, 'th')}</thead>` : null}
        <tbody>${span(head + p.from, head + p.to, 'td')}</tbody></table></div>`;
  }
  // One sentence of a saved 종합 정리: its marks as they were saved (red a date or deadline, navy a key word),
  // the small heading the note wrote above it, and the file it was read from.
  const ncRuns = runs => runs.map((run, i) => (run.m === 'd' ? html`<span key=${i} class="att-nc-d">${run.t}</span>` : run.m === 'k' ? html`<span key=${i} class="att-nc-k">${run.t}</span>` : run.t));
  const ncLine = x => [x.head ? html`<span class=${'att-nc-hd' + (x.inv ? ' att-nc-inv' : '')}>${x.head}</span>` : null, ncRuns(x.runs), x.file ? html`<span class="att-nc-att">${'첨부 · ' + x.file}</span>` : null];
  const ncUnder = notes => (notes && notes.length ? html`<ul class="att-nc-nt">${notes.map((n, i) => html`<li key=${i} class=${n.warn ? 'att-nc-w' : null}>${n.warn ? html`<em>주의</em>` : null}${ncLine(n)}</li>`)}</ul>` : null);
  const NC_DOT = 'dot';  // a line that is not a step in order: drawn as the CSS dot, no letter
  const ncMark = (ordered, i) => (!ordered ? NC_DOT : i < 20 ? String.fromCharCode(0x2460 + i) : '(' + (i + 1) + ')');
  // One item of the card: a sentence of the note with what stands under it, or a deadline its sentences do not tell.
  function ncText(it) {
    if (it.kind === 'sec') return html`<p class="att-nc-sec">${it.text}</p>`;
    if (it.kind === 'hl') return html`<div class="att-nc-hl"><p class="att-nc-hlt">${it.hl.kind}<small class="att-nc-sum">요약</small></p><p class="att-nc-hls">${it.hl.gist}</p></div>`;
    if (it.kind === 'due') return html`<p>${it.plain ? it.due : html`<span class="att-nc-d">${it.due}</span>`}</p>`;
    return it.kind === 'line' ? [html`<p class=${it.line.q ? 'att-nc-q' : null}>${ncLine(it.line)}</p>`, ncUnder(it.line.notes)] : null;
  }
  // items are pieces: a whole item, or (a table too long for one picture) its first rows, then "이어서" pieces with
  // the header rows again.
  function NcPage(p) {
    const fonts = p.fonts || {};
    return html`<article class="att-nc-page"><header class="att-nc-head">${p.cls ? html`<small>${p.cls}</small>` : null}
        <h1>${p.title}${p.total > 1 ? html`<span>${p.no + '/' + p.total}</span>` : null}</h1></header>
      <div class="att-nc-body">${p.items.map(it => html`<section class=${'att-nc-item' + (it.cls || '')} key=${it.key || it.id}>${it.head && !it.cont ? html`<h2 class="att-nc-bh">${it.head}</h2>` : null}${it.kind === 'table' ? null : html`<span class=${'att-nc-no' + (it.no === NC_DOT ? ' att-nc-dot' : '')}>${it.no === NC_DOT ? null : it.no}</span>`}
        <div class="att-nc-tx">${it.cont ? html`<span class="att-nc-type">이어서</span>` : ncText(it)}
          ${(it.parts || []).map(x => html`<${NcTable} key=${x.k + ':' + x.from} k=${it.id + ':' + x.k} t=${x.t} from=${x.from} to=${x.to} look=${fonts[it.id + ':' + x.k]} />`)}</div></section>`)}</div>
      ${p.total > 1 ? html`<footer class="att-nc-foot">${p.no + ' / ' + p.total}</footer>` : null}</article>`;
  }
  // What the bridge found (daily_notices), kept only in the shape the screen uses: a value it cannot read is left out,
  // and a send state it cannot read counts as blocked (never as "not sent yet").
  const NC_SIDE = { '학생': 'students', '학부모': 'parents' };
  function ncNotes(out, D) {
    const list = v => (Array.isArray(v) ? v : []), str = v => (typeof v === 'string' ? v.trim() : ''), num = v => Number(v) || 0;
    const line = x => (x && Array.isArray(x.runs) && x.runs.length && x.runs.every(r => r && typeof r.t === 'string') ? { runs: x.runs, head: str(x.head), file: str(x.file), warn: x.warn === true, notes: list(x.notes).map(line).filter(Boolean),
      // OUTLINE-WRITE-01: q = the note's own sentence under a line the review did not clear, inv = a line the review marked as
      // possibly not in the note; src = the note's own words this AI-written line stands on (never drawn: the name check reads it).
      ...(x.q === true ? { q: true } : {}), ...(x.inv === true ? { inv: true } : {}), ...(str(x.src) ? { src: str(x.src).slice(0, 4000) } : {}) } : null);
    const item = x => {
      if (!x || typeof x !== 'object') return null;
      const to = x.to === '학생' || x.to === '학부모' ? x.to : '', tables = list(x.tables).filter(ncTableOk);
      // The students the note names for this line, in the note's own letters; none: the line is for the whole class.
      const names = [...new Set(list(x.names).map(str).filter(v => v && v.length <= 30))].slice(0, 60);
      if (x.k === 'task') {
        // The task's title is the program's own words to the teacher (학생에게 안내하기): the readers get the note's lines only.
        const steps = list(x.steps).map(line).filter(Boolean);
        return steps.length || tables.length ? { k: 'task', to, names, due: str(x.due), duePlain: x.due_plain === true, ordered: x.ordered === true, steps, tables } : null;
      }
      if (x.k === 'line') { const made = line(x); return made ? { k: 'line', to, names, sub: str(x.sub), line: made, tables: [] } : null; }
      // NOTICE-FULL-01: one of the four small headings of the whole-note message (핵심 안내, 일정·준비물, 세부 내용, 문의).
      if (x.k === 'sec') return str(x.text) ? { k: 'sec', to: '', names: [], sub: '', text: str(x.text).slice(0, 20), tables: [] } : null;
      return x.k === 'table' && tables.length ? { k: 'table', to, names, sub: str(x.sub), tables } : null;
    };
    const side = v => {
      const state = v && ['open', 'sending', 'sent', 'unknown', 'skip', 'blocked'].indexOf(v.state) >= 0 ? v.state : 'blocked', c = v && v.counts && typeof v.counts === 'object' ? v.counts : null;
      return { state, at: str(v && v.at), requestId: str(v && v.request_id), age: num(v && v.age),
        counts: c ? { recipients: num(c.recipients), sent: num(c.sent), partly: num(c.partly), rejected: num(c.rejected), unknown: num(c.unknown), notAttempted: num(c.notAttempted), noEmail: num(c.noEmail) } : null };
    };
    // 개인톡: one state a student this PC has an entry for (a student without one is open). A value that cannot be read
    // blocks the note's 개인톡, like a record that cannot be read.
    const each = v => {
      const all = v && v.students && typeof v.students === 'object' ? Object.keys(v.students) : null, by = new Map();
      (all || []).forEach(id => { if (/^[A-Za-z0-9_-]{1,64}$/.test(id)) by.set(id, side(v.students[id])); });
      return { blocked: !v || v.blocked !== false || !all || by.size !== all.length, by };
    };
    // NOTICE-HEAD-02 (owner 2026-12-03): the note's 두괄식 headline (NOTICE-HEAD-01: the kind of notice and one line of
    // what it is), as the outline saved it. None (an older outline, or fields the check refused): the note shows what it
    // showed before, never a greeting in its place.
    const headline = v => { const kind = str(v && v.kind), gist = str(v && v.gist); return kind && gist && kind.length <= 24 && gist.length <= 70 ? { kind, gist } : null; };
    const sw = out && out.switches;
    const made = { notes: list(out && out.notes).map(n => ({ key: str(n && n.key), serverKey: /^[A-Za-z0-9_-]{8,64}$/.test(str(n && n.server_key)) ? str(n.server_key) : str(n && n.key).slice(0, 32), title: str(n && n.title) || '제목 없는 쪽지', headline: headline(n && n.headline), items: list(n && n.items).map(item).filter(Boolean), students: side(n && n.students), parents: side(n && n.parents), personal: each(n && n.personal) }))
        .filter(n => /^[0-9a-f]{64}$/.test(n.key) && n.items.length),
      making: num(out && out.making), missing: num(out && out.missing), busy: num(out && out.busy), failed: !out || out.failed === true,
      switches: { '학생': !sw || sw.students !== false, '학부모': !sw || sw.parents !== false }, homeroom: !out || out.homeroom !== false, autoOutline: !out || out.auto_outline !== false };
    return D ? ncMarkNames(made, D) : made;
  }
  // The lines of a note for one reader (the class, or the parents): marked for that reader, or for both (no mark).
  // A line that names a student (ncMarkNames) is never among them: it goes 1:1 to those students only, and the
  // guardians of those students do not get it. A line that was not checked against the roster is left out too.
  const ncOwn = (note, reader) => note.items.filter(x => x.nm && !x.nm.named && (!x.to || x.to === reader));
  const ncFor = (note, reader) => ncOwn(note, reader).length > 0;
  // The notes of today whose notice for this reader is in this state, in the order they were read. A reader the teacher
  // switched off (연결 → Brity 메신저) has none.
  const ncWith = (daily, reader, state) => (daily && daily.switches[reader] ? daily.notes.filter(n => n[NC_SIDE[reader]].state === state && ncFor(n, reader)) : []);
  // The guardian addresses a notice goes to: students 재적, one message an address, as the server counts them.
  const ncMail = s => String((s.guardian && s.guardian.email) || '').trim().toLowerCase();
  function ncGuardians(D) {
    const active = D.students.filter(s => s.status === '재적');
    return { active, count: new Set(active.map(ncMail).filter(Boolean)).size, none: active.filter(s => !ncMail(s)).length };
  }
  // Guardians an earlier send did not reach: not accepted, not tried, or with an address only since then. Never one that
  // got it, and never one whose result is unknown.
  const ncLeft = (s, guardians) => (s.state === 'sent' && s.counts && s.requestId ? Math.min(guardians, s.counts.rejected + s.counts.notAttempted + Math.max(0, guardians - s.counts.recipients)) : 0);
  // The card's items out of one note: the given lines of it (ncOwn, or the named lines of a 개인톡 row), under the note's
  // own title and nothing else (owner 2026-11-25: no small names like 내용 or 학부모 안내, nothing to sort out).
  const ncFlat = text => String(text || '').replace(/\s+/g, '');
  const ncWords = line => line.runs.map(r => r.t).join('') + ' ' + (line.notes || []).map(ncWords).join(' ');
  function ncItems(note, own) {
    const items = [];
    let n = 0;
    const push = it => { items.push({ ...it, id: note.key + ':' + n, head: n ? '' : note.title, cls: n ? ' att-nc-in' : ' att-nc-bs' }); n += 1; };
    // A heading is drawn only when a line of its part is drawn for this reader (a part of named lines only has none).
    own = own.filter((x, i) => x.k !== 'sec' || (own[i + 1] && own[i + 1].k !== 'sec'));
    // NOTICE-HEAD-02: the part of a note opens with its headline, under the note's title and before everything else
    // (greetings included), for every reader alike. Below it the lines keep NOTICE-FULL-01's order and headings.
    if (note.headline && own.length) push({ kind: 'hl', no: '', hl: note.headline, tables: [] });
    own.forEach(x => {
      if (x.k === 'sec') push({ kind: 'sec', no: '', text: x.text, tables: [] });
      if (x.k === 'line') push({ kind: 'line', no: NC_DOT, line: x.line, tables: [] });
      if (x.k === 'task') {
        const told = ncFlat(x.steps.map(ncWords).join(' ')).indexOf(ncFlat(x.due).replace(/까지$/, '')) >= 0;
        if (x.due && !told) push({ kind: 'due', no: '', due: x.due, plain: x.duePlain, tables: [] });
        x.steps.forEach((s, i) => push({ kind: 'line', no: ncMark(x.ordered && x.steps.length > 1, i), line: s, tables: [] }));
      }
      x.tables.forEach(t => push({ kind: 'table', no: '', tables: [t] }));
    });
    // A note with no title of its own is titled by its first sentence (a short note sent as one line). When the first
    // line already says the title, the heading is left out so the sentence shows once (SHORT-NOTICE-01).
    const first = items[0], said = first && first.kind === 'line' ? ncFlat(first.line.runs.map(r => r.t).join('')) : '';
    const name = first ? ncFlat(first.head).replace(/(…|\.{3})$/, '') : '';
    if (name && said.startsWith(name)) first.head = '';
    return items;
  }
  // An address inside a picture cannot be tapped: every http(s) address of the items goes into the text that is sent with it.
  function ncUrls(items) {
    const found = [], take = text => (String(text || '').match(/https?:\/\/[^\s<>"'`)\]}]+/g) || []).forEach(u => { const url = u.replace(/[.,;:!?]+$/, ''); if (url.length > 10 && found.indexOf(url) < 0) found.push(url); });
    const line = x => { if (x) { take(x.runs.map(r => r.t).join('')); (x.notes || []).forEach(line); } };
    items.forEach(it => { line(it.line); it.tables.forEach(t => t.cells.forEach(c => c.lines.forEach(take))); });
    return found.slice(0, 10);
  }
  function ncHolder() {
    let holder = document.getElementById('att-nc-holder');
    if (!holder) {
      const style = document.createElement('style');
      style.id = 'att-nc-style'; style.textContent = NC_CSS; document.head.appendChild(style);
      holder = document.createElement('div');
      holder.id = 'att-nc-holder'; holder.setAttribute('aria-hidden', 'true'); holder.style.cssText = NC_HOLDER_IDLE;
      holder.appendChild(document.createElement('div')).className = 'att-nc-stage';
      document.body.appendChild(holder);
    }
    return holder;
  }
  // Pages of at most NC_PAGE_H CSS px, cut between items; a table that cannot stay whole is cut between its rows
  // (never through a merged cell) and goes on with its header rows. The stage keeps the pages for the capture.
  function ncLayout(card) {
    const stage = ncHolder().firstChild;
    if (!card.items.length) { render(null, stage); return { groups: [], sizes: [], fonts: {} }; }
    const whole = it => ({ ...it, key: it.id, cont: false, parts: (it.tables || []).map((t, k) => ({ t, k, from: 0, to: ncBodyRows(t) })) });
    render(html`<${NcPage} cls=${card.cls} title=${card.title} items=${card.items.map(whole)} no=${1} total=${2} />`, stage);
    const page = stage.firstElementChild, body = getComputedStyle(page.querySelector('.att-nc-body'));
    // Fractions of a px are kept: rounded rows of a long table would add up to a page that is too tall.
    const tallOf = el => el.getBoundingClientRect().height;
    const chrome = tallOf(page.querySelector('.att-nc-head')) + tallOf(page.querySelector('.att-nc-foot')) + parseFloat(body.paddingTop) + parseFloat(body.paddingBottom);
    // Each table's letters: the largest size at which no word has to break.
    const fonts = {};
    [...page.querySelectorAll('.att-nc-tw')].forEach(box => {
      const tb = box.querySelector('table'), wide = () => tb.offsetWidth > box.clientWidth + 1;
      let fs = NC_TB_SIZES[0], wrap = false, loose = false;
      tb.classList.remove('att-nc-tbw'); tb.classList.remove('att-nc-tbx');
      for (const size of NC_TB_SIZES) { fs = size; tb.style.fontSize = size + 'px'; if (!wide()) break; }
      if (wide()) { wrap = true; tb.classList.add('att-nc-tbw'); }
      if (wide()) { loose = true; tb.classList.add('att-nc-tbx'); }   // still too wide: the short columns may wrap too
      fonts[box.getAttribute('data-tb')] = { fs, wrap, loose };
    });
    const sum = (list, a, b) => list.slice(a, b).reduce((x, y) => x + y, 0);
    // The items as they measure. An item holds at most one table, and nothing else when it does.
    const measured = [...page.querySelectorAll('.att-nc-item')].map((el, i) => {
      const it = card.items[i], css = getComputedStyle(el), box = el.querySelector('.att-nc-tw'), rows = box ? [...box.querySelectorAll('tbody > tr')].map(tallOf) : [];
      return { it, tall: tallOf(el), box: box ? tallOf(box) : 0, rows, pad: parseFloat(css.paddingTop) + parseFloat(css.paddingBottom) + parseFloat(css.borderTopWidth),
        cut: rows.length > 1 && ncSafeNext(it.tables[0], 0) < rows.length };
    });
    // fill: a table starts where there is room left and goes on over the next picture. Else it starts on a new one when it fits one whole.
    const place = fill => {
      const out = [[]], last = () => out[out.length - 1];
      let used = chrome;
      const turn = () => { out.push([]); used = chrome; };
      measured.forEach(m => {
        if (used + m.tall <= NC_PAGE_H || !m.cut || (!fill && chrome + m.tall <= NC_PAGE_H)) {
          if (last().length && used + m.tall > NC_PAGE_H) turn();
          last().push(whole(m.it)); used += m.tall; return;
        }
        const t = m.it.tables[0], rows = m.rows.length, fixed = m.box - sum(m.rows, 0, rows);
        let from = 0, n = 0;
        while (from < rows) {
          let to = from, h = (n ? m.pad + 40 : m.tall - m.box) + fixed;
          while (to < rows) {
            const next = ncSafeNext(t, to), add = sum(m.rows, to, next);
            if (used + h + add > NC_PAGE_H && (to > from || last().length)) break;   // an empty picture takes at least one row
            h += add; to = next;
          }
          if (to > from) { last().push({ ...m.it, key: m.it.id + '#' + n, cont: n > 0, parts: [{ t, k: 0, from, to }] }); used += h; from = to; n += 1; }
          if (from < rows) turn();
        }
      });
      return out;
    };
    // The fewest pictures; when both come to the same number, a table stays whole.
    const neat = place(false), full = place(true), groups = full.length < neat.length ? full : neat;
    render(groups.map((g, n) => html`<${NcPage} key=${n} cls=${card.cls} title=${card.title} items=${g} fonts=${fonts} no=${n + 1} total=${groups.length} />`), stage);
    // Whole CSS px: every capture path gets the same size.
    const sizes = [...stage.children].map(el => { el.style.height = ''; const tall = Math.ceil(el.getBoundingClientRect().height); el.style.height = tall + 'px'; return { w: NC_W, h: tall }; });
    return { groups, sizes, fonts };
  }
  function ncPngSize(b64) {
    try {
      const bin = atob(String(b64).slice(0, 44)), n = i => ((bin.charCodeAt(i) << 24) | (bin.charCodeAt(i + 1) << 16) | (bin.charCodeAt(i + 2) << 8) | bin.charCodeAt(i + 3)) >>> 0;
      return bin.slice(1, 4) === 'PNG' ? { w: n(16), h: n(20) } : null;
    } catch (_) { return null; }
  }
  const ncBytes = b64 => Math.floor(b64.length * 3 / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
  let ncFontUrl;
  async function ncFont() {
    if (ncFontUrl !== undefined) return ncFontUrl;
    try {
      const blob = await (await fetch('fonts/PretendardVariable.woff2')).blob();
      ncFontUrl = await new Promise((done, fail) => { const f = new FileReader(); f.onload = () => done(String(f.result || '')); f.onerror = fail; f.readAsDataURL(blob); });
    } catch (_) { ncFontUrl = ''; }
    return ncFontUrl;
  }
  // The second way to a PNG, with no help from the app: the page as an SVG foreignObject drawn on a canvas.
  // It runs only with the font inside the SVG: without it the lines would break elsewhere and text could be cut.
  async function ncDraw(el, scale, font) {
    const cs = getComputedStyle(document.documentElement), w = el.offsetWidth, tall = el.offsetHeight;
    const css = '@font-face{font-family:"Pretendard Variable";src:url("' + font + '") format("woff2-variations");font-weight:45 920}\n'
      + ':root{' + NC_TOKENS.map(t => t + ':' + cs.getPropertyValue(t).trim()).join(';') + '}\n' + NC_CSS;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w * scale + '" height="' + tall * scale + '" viewBox="0 0 ' + w + ' ' + tall + '">'
      + '<foreignObject x="0" y="0" width="' + w + '" height="' + tall + '"><div xmlns="http://www.w3.org/1999/xhtml"><style>' + css.replace(/</g, '&lt;') + '</style>'
      + new XMLSerializer().serializeToString(el) + '</div></foreignObject></svg>';
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale); canvas.height = Math.round(tall * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png').split(',')[1] || '';
  }
  // PNGs (base64) of the stage's pages at one scale, or null. First the app's own screenshot of the WebView
  // (ctx.opts.captureCard, CoreWebView2 DevTools Page.captureScreenshot); if that gives nothing usable, ncDraw.
  async function ncShoot(ctx, scale) {
    const holder = ncHolder(), root = document.documentElement, flow = root.style.overflow;
    try {
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      holder.style.cssText = NC_HOLDER_SHOT; root.style.overflow = 'hidden';
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const pages = [...holder.firstChild.children];
      const clips = pages.map(el => { const r = el.getBoundingClientRect(); return { x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height }; });
      const fits = list => Array.isArray(list) && list.length === pages.length && list.every((b64, i) => {
        const size = typeof b64 === 'string' ? ncPngSize(b64) : null;
        return !!size && Math.abs(size.w - NC_W * scale) <= 2 && Math.abs(size.h - clips[i].height * scale) <= 3;
      });
      if (typeof ctx.opts.captureCard === 'function') {
        try {
          let factor = scale;
          for (let turn = 0; turn < 2; turn++) {
            const out = await ctx.opts.captureCard(clips, factor), list = out && out.images;
            if (fits(list)) return { images: list, how: 'window' };
            const size = Array.isArray(list) && typeof list[0] === 'string' ? ncPngSize(list[0]) : null;
            if (!size || !size.w) break;
            factor = factor * NC_W * scale / size.w;  // a display scale other than 100% multiplies the clip scale: ask once more
          }
        } catch (error) { console.error(error); }
      }
      const font = await ncFont();
      if (!font) return null;
      const drawn = [];
      for (const el of pages) drawn.push(await ncDraw(el, scale, font));
      return fits(drawn) ? { images: drawn, how: 'drawn' } : null;
    } catch (error) { console.error(error); return null; }
    finally { holder.style.cssText = NC_HOLDER_IDLE; root.style.overflow = flow; }
  }
  // The server's limits: 12 MB in all, and 5 MB for the three pictures of one message.
  function ncFits(images) {
    const sizes = images.map(ncBytes), sum = list => list.reduce((a, b) => a + b, 0);
    if (sum(sizes) > NC_MAX_BYTES) return false;
    for (let at = 0; at < sizes.length; at += NC_MESSAGE_PAGES) if (sum(sizes.slice(at, at + NC_MESSAGE_PAGES)) > NC_MESSAGE_BYTES) return false;
    return true;
  }
  // The largest scale whose pictures fit those limits (and 8000 px a side).
  async function ncPictures(ctx, sizes) {
    let tried = false;
    for (const scale of NC_SCALES) {
      if (sizes.some(z => z.h * scale > NC_SIDE_MAX)) continue;
      tried = true;
      const shot = await ncShoot(ctx, scale);
      if (!shot) return { failed: true };
      if (ncFits(shot.images)) return { images: shot.images, scale, how: shot.how };
    }
    return tried ? { tooBig: true } : { tooTall: true };
  }
  /* ---------- NOTICE-TAB-01: the rows of the tab, and what each of them sends ---------- */
  const ncHas = (D, flag) => Array.isArray(D.raw.features) && D.raw.features.indexOf(flag) >= 0;
  /* NOTICE-PERSONAL-01, review 2026-11-27: which lines of a notice name a student. The window decides this from the
     class roster and never trusts the AI alone: a line, a 대상 학생 row or a table that names a student must not be
     drawn into the class picture or the parents' picture, whatever the outline says (and an outline made before
     RULES_REV 9 says nothing). A line is NAMED when
       (a) the outline lists names for it, or
       (b) its words (a table: its caption and every cell) hold an enrolled student's full name as a whole name: the
           letter before it is not Hangul (a number's 번/반/학년 may stand there), and after it comes the end, a letter
           that is not Hangul, or one of NC_NAME_TAILS (은, 는, 에게, 학생, …), or
       (c) they hold a name the outline lists for another line of the same note, or
       (d) it is a 대상 row that reads like a roster ("3번 ○○○", "20311 ○○○").
     Its recipients are the enrolled students found in (a) and (b): exactly one student of that name in the class, and
     a number, class, grade or 학번 written beside the name must be that student's own (ncAgrees). Every other name
     counts as "명단에 없는 이름". A named line with no recipient goes to nobody. */
  const NC_NAME_TAILS = ['에게', '한테', '학생', '이랑', '으로', '은', '는', '이', '가', '을', '를', '의', '와', '과', '도', '만', '께', '랑', '군', '양', '님', '씨', '에', '로'];
  const ncHangul = c => !!c && c >= '가' && c <= '힣';
  // The 대상 rows of the 학생·학부모 안내 box (structure_summary SECTIONS), and what a roster entry looks like in one.
  const NC_WHO_SUB = '대상', NC_ROSTER_LIKE = /(?:\d{1,3}\s*번|\d{4,5})\s*([가-힣]{2,4})(?![가-힣])/g;
  const ncRoster = D => {
    const byName = new Map();
    D.students.filter(s => s.status === '재적').forEach(s => { const name = String(s.name || '').replace(/\s/g, ''); if (name.length >= 2) { if (!byName.has(name)) byName.set(name, []); byName.get(name).push(s); } });
    return { byName, grade: Number(D.doc.grade) || 0, cls: Number(D.doc.classNumber) || 0 };
  };
  // What is written right before and right after a name must agree with the student and with the teacher's own class:
  // "2학년 3반 5번", "3반", "5번", "2-3", "2-3-5", a 학번 (학년, 반, 번호: 20305 or 2305), and the same in brackets
  // after the name. A class or a grade that cannot be compared (the teacher's own is not known) does not agree.
  function ncAgrees(before, after, student, roster) {
    const same = (grade, cls, no) => (grade === undefined || (roster.grade > 0 && Number(grade) === roster.grade)) && (cls === undefined || (roster.cls > 0 && Number(cls) === roster.cls))
      && (no === undefined || Number(no) === student.n);
    const code = digits => (digits.length === 5 ? same(digits[0], digits.slice(1, 3), digits.slice(3)) : same(digits[0], digits[1], digits.slice(2)));
    const check = text => {
      let m = /(?:^|[^\d])(\d{4,5})$/.exec(text);
      if (m) return code(m[1]);
      m = /(?:^|[^\d-])(\d{1,2})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(text);
      if (m) return same(m[1], m[2], m[3]);
      m = /(?:(\d{1,2})학년)?(?:(\d{1,2})반)?(?:(\d{1,3})(번)?)?$/.exec(text);
      if (m[3] !== undefined && !m[4] && m[3].length > 2) return false;   // "305 ○○○": not a number that can be read
      return same(m[1], m[2], m[3]);
    };
    // What stands before the name on its own line; for a name that begins a line (a table cell), the line above when
    // it is nothing but a number (the 번호 cell beside the name).
    const rows = before.split('\n'), line = rows.pop(), above = rows.length ? rows[rows.length - 1].trim() : '';
    const lead = (line.trim() || (/^[\d\s학년반번-]{1,12}$/.test(above) ? above : '')).replace(/[\s([{.,·:]+$/g, '').replace(/\s+/g, '');
    if (!check(lead)) return false;
    // "2반 ○○○, △△△": the class or grade written last on the same line holds for the names after it.
    const last = re => { const all = line.match(re); return all ? /\d+/.exec(all[all.length - 1])[0] : undefined; };
    if (!same(last(/\d{1,2}\s*학년/g), last(/\d{1,2}\s*반/g), undefined)) return false;
    const tail = /^\s*[([{]([^)\]}]{1,16})[)\]}]/.exec(after);
    return !tail || !/\d/.test(tail[1]) || check(tail[1].replace(/\s+/g, ''));
  }
  // Every enrolled name found in one text: the students it surely means, and the names it holds that mean nobody here.
  function ncScan(text, roster) {
    const ids = new Map(), odd = new Set();
    let named = false;
    roster.byName.forEach((list, name) => {
      for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
        const before = text.slice(Math.max(0, at - 120), at), rest = text.slice(at + name.length);
        if (ncHangul(before.slice(-1)) && !/\d\s*(?:번|반|학년)$/.test(before)) continue;
        if (ncHangul(rest[0]) && !NC_NAME_TAILS.some(t => rest.startsWith(t))) continue;
        named = true;
        if (list.length === 1 && ncAgrees(before, rest.slice(0, 24), list[0], roster)) ids.set(list[0].id, list[0]); else odd.add(name);
      }
    });
    return { named, ids, odd };
  }
  // OUTLINE-WRITE-01: a line the AI wrote is also read by the note's own words it stands on (line.src), so a student the
  // note names is found even when the written line left the name out; such a line never goes into the class picture.
  const ncLineWords = line => [line.head || '', line.runs.map(r => r.t).join(''), line.src || '', ...(line.notes || []).map(ncLineWords)].join('\n');
  const ncItemWords = x => [x.k === 'line' ? ncLineWords(x.line) : '', x.k === 'task' ? x.steps.map(ncLineWords).join('\n') + '\n' + x.due : '',
    ...x.tables.map(t => [t.caption || ''].concat(t.cells.flatMap(c => c.lines)).join('\n'))].join('\n');
  const ncBareName = text => String(text).replace(/\d+\s*(?:학년|반|번)?/g, '').replace(/[\s()[\]{}.,·:;-]/g, '');
  // Marks every item of every note with nm: { named, ids: Map(student id -> student), odd: Set(names that mean nobody) }.
  function ncMarkNames(daily, D) {
    const roster = ncRoster(D);
    daily.notes.forEach(note => {
      const listed = new Set(note.items.flatMap(x => x.names).map(ncBareName).filter(n => n.length >= 2 && !roster.byName.has(n)));
      // The names of a 대상 row that reads like a roster count as listed for the whole note.
      note.items.filter(x => x.sub === NC_WHO_SUB).forEach(x => { for (const m of ncItemWords(x).matchAll(NC_ROSTER_LIKE)) if (!roster.byName.has(m[1])) listed.add(m[1]); });
      note.items.forEach(x => {
        const words = ncItemWords(x), found = ncScan(words, roster), ids = new Map(found.ids), odd = new Set(found.odd);
        let named = found.named || x.names.length > 0;
        x.names.forEach(name => { const one = ncScan(name, roster); one.ids.forEach((s, id) => ids.set(id, s)); if (!one.ids.size) odd.add(name); });
        listed.forEach(name => {
          for (let at = words.indexOf(name); at >= 0; at = words.indexOf(name, at + 1)) {
            const rest = words[at + name.length];
            if (ncHangul(words[at - 1]) && !/\d\s*(?:번|반|학년)$/.test(words.slice(Math.max(0, at - 6), at))) continue;
            if (ncHangul(rest) && !NC_NAME_TAILS.some(t => words.startsWith(t, at + name.length))) continue;
            named = true; odd.add(name);
          }
        });
        if (!named && x.sub === NC_WHO_SUB && ncItemWords(x).search(new RegExp(NC_ROSTER_LIKE.source)) >= 0) { named = true; odd.add('(명단)'); }
        x.nm = { named, ids, odd, strange: found.odd };
      });
      // A name the note writes with another class or number somewhere is not this class's student anywhere in the note.
      const strange = new Set(note.items.flatMap(x => [...x.nm.strange]));
      note.items.forEach(x => strange.forEach(name => (roster.byName.get(name) || []).forEach(s => { if (x.nm.ids.delete(s.id)) x.nm.odd.add(name); })));
    });
    return daily;
  }
  const NC_OPEN = { state: 'open' };
  // 개인톡 rows: (note, the students who get exactly the same named lines of it). One row, one picture, one request.
  // A student gets only the lines that name that student. Students whose own entry is open can be sent; one whose
  // result is unknown keeps the row on the screen, greyed, until it is settled; one who was sent it or was taken off
  // the list never comes back.
  function ncPersonalRows(D, daily) {
    if (!daily || !daily.switches['학생']) return [];
    const rows = [];
    daily.notes.forEach(note => {
      const named = note.items.map((x, i) => ({ x, i })).filter(e => e.x.nm && e.x.nm.named && e.x.to !== '학부모');
      if (!named.length || note.personal.blocked) return;
      const per = new Map(), lost = new Set();
      named.forEach(e => { e.x.nm.odd.forEach(n => lost.add(n)); e.x.nm.ids.forEach((s, id) => { if (!per.has(id)) per.set(id, { s, at: [] }); per.get(id).at.push(e.i); }); });
      const groups = new Map();
      per.forEach(v => { const sig = v.at.join('.'); if (!groups.has(sig)) groups.set(sig, { at: v.at, all: [] }); groups.get(sig).all.push(v.s); });
      const made = [];
      groups.forEach((g, sig) => {
        // A student this PC holds as open is "unread" while the server's state of the note is not read (ncOverlay).
        const state = s => { const st = (note.personal.by.get(s.id) || NC_OPEN).state; return st === 'open' && note.unread ? 'unread' : st; }, by = st => g.all.filter(s => state(s) === st).sort((a, b) => a.n - b.n);
        const open = by('open'), unsure = by('unknown'), held = by('unread'), sending = by('sending').length > 0;
        if (!open.length && !unsure.length && !held.length && !sending) return;
        made.push({ id: 'p:' + note.key + ':' + sig, kind: 'personal', note, title: note.title, sig, parts: [{ note, items: g.at.map(i => note.items[i]) }], open, unsure, held, sending,
          unknown: !open.length && !sending && unsure.length > 0, unread: !open.length && !sending && !unsure.length && held.length > 0,
          elsewhere: unsure.some(s => (note.personal.by.get(s.id) || NC_OPEN).elsewhere === true), students: open.filter(s => s.hasEmail), noMail: open.filter(s => !s.hasEmail),
          lost: new Set(g.at.flatMap(i => [...note.items[i].nm.odd])).size });
      });
      made.sort((a, b) => (([...a.open, ...a.unsure, ...a.held][0] || {}).n || 0) - (([...b.open, ...b.unsure, ...b.held][0] || {}).n || 0));
      // Names that mean nobody in this class and nobody else to send to (a school-wide note): one grey row that says so.
      if (!per.size && lost.size) made.push({ id: 'p:' + note.key + ':-', kind: 'personal', note, title: note.title, sig: '', parts: [], open: [], unsure: [], held: [], students: [], noMail: [], sending: false, lost: lost.size, empty: true });
      rows.push(...made);
    });
    return rows;
  }
  // The three lists of the tab. A reader the teacher switched off (연결 → Brity 메신저) has no rows. A notice whose
  // result is unknown stays in its list, greyed, until the server's record settles it (ncLoad). 학부모: when nothing
  // new is left, the notes of an earlier send that did not reach every guardian (resume).
  function ncBoard(D, daily) {
    const people = ncGuardians(D);
    if (!daily) return { cls: [], personal: [], parents: [], people, resume: false };
    const rowsOf = (kind, who) => (daily.switches[who] ? daily.notes.filter(n => ['open', 'sending', 'unknown', 'unread'].indexOf(n[NC_SIDE[who]].state) >= 0 && ncFor(n, who))
      .map(n => ({ id: kind[0] + ':' + n.key, kind, note: n, title: n.title, parts: [{ note: n, items: ncOwn(n, who) }], sending: n[NC_SIDE[who]].state === 'sending', unknown: n[NC_SIDE[who]].state === 'unknown',
        unread: n[NC_SIDE[who]].state === 'unread', elsewhere: n[NC_SIDE[who]].elsewhere === true })) : []);
    let parents = rowsOf('parents', '학부모'), resume = false;
    if (!parents.some(ncReady)) {
      // An earlier send goes on under its own request, with exactly its notes (a send made before 2026-11-27 may hold
      // several notes in one message: they stay together).
      const sends = new Map();
      ncWith(daily, '학부모', 'sent').filter(n => ncLeft(n.parents, people.count) > 0).forEach(n => { if (!sends.has(n.parents.requestId)) sends.set(n.parents.requestId, []); sends.get(n.parents.requestId).push(n); });
      const more = [...sends.values()].map(list => ({ id: 'g:' + list[0].key, kind: 'parents', note: list[0], title: list[0].title + (list.length > 1 ? ' 외 ' + (list.length - 1) + '건' : ''),
        parts: list.map(n => ({ note: n, items: ncOwn(n, '학부모') })), sending: false, resume: true, left: ncLeft(list[0].parents, people.count),
        unread: list.some(n => n.unread === true) }));
      resume = more.length > 0;
      parents = parents.concat(more);
    }
    return { cls: rowsOf('class', '학생'), personal: ncPersonalRows(D, daily), parents, people, resume };
  }
  // A row that can go out now, and a row [삭제] can take off the list.
  const ncReady = row => !row.sending && !row.unknown && !row.unread && !row.empty && (row.kind !== 'personal' || row.students.length > 0);
  const ncPickable = row => !row.sending && !row.unknown && !row.unread && !row.empty && !row.resume;
  // The tab's count: the notices the teacher can send now. A 개인톡 row counts only when the
  // server can send it, a 학부모 row only when a guardian has an address, and a resume row never (nothing is asked).
  function ncOpenCount(D, daily) {
    if (!daily || daily.failed) return 0;
    const B = ncBoard(D, daily);
    return B.cls.filter(ncReady).length + (ncHas(D, NC_PERSON_FLAG) ? B.personal.filter(ncReady).length : 0) + (B.people.count ? B.parents.filter(r => ncReady(r) && !r.resume).length : 0);
  }
  // What one row sends: the card (the note's title over its lines for that audience) and the text that goes with the
  // pictures. The text is fixed (NOTICE-TAB-01: nothing is typed): the day's line and the addresses found in the picture.
  function ncCard(D, row) {
    const items = row.parts.flatMap(x => ncItems(x.note, x.items)), title = ncDay(D.today) + (row.kind === 'parents' ? ' 학부모 안내' : row.kind === 'class' ? ' 학급 안내' : ' 안내');
    const lines = [title + '예요.'].concat(ncUrls(items));
    while (lines.length > 1 && lines.join('\n').length > NC_TEXT_MAX) lines.pop();
    return { cls: classLabelOf(D.doc), title, items, caption: lines.join('\n') };
  }
  const ncCardKey = card => JSON.stringify([card.cls, card.title, card.items]);
  // How many pictures a card comes to. There is one layout holder: a card is measured there one at a time, never while
  // a dialog is drawing or capturing with it (ncHold), and each card once.
  const ncPageCount = new Map();
  let ncHold = 0;
  function useNcPages(cards) {
    const [, bump] = useState(0), want = cards.map(c => c.key).join('\n');
    useEffect(() => {
      let ended = false, timer = 0;
      const step = () => {
        if (ended) return;
        const next = cards.find(c => !ncPageCount.has(c.key));
        if (!next) return;
        if (ncHold) { timer = setTimeout(step, 500); return; }
        if (ncPageCount.size > 300) ncPageCount.clear();
        try { ncPageCount.set(next.key, ncLayout(next.card).groups.length); render(null, ncHolder().firstChild); }
        catch (error) { console.error(error); ncPageCount.set(next.key, 0); }
        bump(x => x + 1);
        timer = setTimeout(step, 0);
      };
      Promise.resolve(document.fonts && document.fonts.ready).then(() => { if (!ended) timer = setTimeout(step, 0); });
      return () => { ended = true; clearTimeout(timer); };
    }, [want]);
    return key => ncPageCount.get(key);
  }
  // Why each send button is off (or null), the grey line of a card that has rows it cannot send, and the one sentence
  // of a card without rows. A card without rows always has its button off, so a "없어요" sentence never stands beside
  // a button that works.
  function ncGates(ctx, daily, B, chat) {
    const D = ctx.D, ro = ctx.roWhy(), no = (text, empty) => ({ text, tone: 'muted', empty: empty === true });
    const record = typeof ctx.opts.noticeBegin === 'function' && typeof ctx.opts.noticeFinish === 'function';
    const state = (who, rows, none) => {
      if (!daily) return no('오늘 안내를 확인하는 중이에요.');
      if (!daily.homeroom) return no('담임 학급이 없어 보낼 안내가 없어요.');
      if (!daily.switches[who]) return no(NC_OFF);
      if (ctx.W.partial) return { text: '오늘 보낼 안내를 확인하지 못했어요. 창 위쪽 [새로 읽기] 버튼(↻)을 눌러 주세요.' };
      if (rows.some(r => r.sending)) return no('안내를 보내는 중이에요.');
      if (rows.some(ncReady)) return null;
      // Rows that cannot go out now say why in plain words: never the "없어요" sentence of an empty card.
      if (rows.some(r => r.unread)) return no(NC_STATE_UNREAD);
      if (rows.some(r => r.unknown)) return no(rows.some(r => r.unknown && r.elsewhere) ? NC_UNKNOWN_ELSEWHERE : '보냈는지 확인하지 못한 안내가 있어요. 확인될 때까지 다시 보내지 않아요.');
      if (rows.some(r => r.noMail && r.noMail.length)) return { text: '받을 학생의 이메일이 학생·학부모 명단에 없어 보낼 수 없어요.' };
      if (rows.some(r => r.empty)) return no('안내에 적힌 이름을 이 반 명단에서 찾지 못해 보낼 학생이 없어요.');
      if (daily.failed) return { text: '이 PC의 안내 기록을 읽지 못했어요.' };
      if (daily.making) return no('내용 요약정리를 만드는 중이에요.');
      if (!daily.autoOutline && !daily.notes.length) return no('내용 요약정리를 꺼 두어 안내가 만들어지지 않아요 (기본 설정 → 메신저 내 단축키 입력 후 생성)');
      return no(none, true);
    };
    const st = { personal: state('학생', B.personal, NC_EMPTY.personal), cls: state('학생', B.cls, NC_EMPTY.class), parents: state('학부모', B.parents, NC_EMPTY.parents) };
    const perm = chat?.connected === false ? { text: T.PERM } : null, room = ncRoomWhy(chat);
    const why = {
      personal: ro || st.personal || (ncHas(D, NC_PERSON_FLAG) && record ? null : no(NC_NO_SERVER_PERSON)) || perm,
      cls: ro || st.cls || (ncHas(D, NC_FLAG) && record ? null : no(NC_NO_SERVER)) || room || perm,
      // 학부모: the dialog also saves the pictures, so it opens whenever there is a notice.
      parents: ro || st.parents };
    // The line of a card whose button works for other rows still says what the server holds of a row that cannot go.
    const held = k => (B[k].some(r => r.unread) ? NC_STATE_UNREAD : B[k].some(r => r.unknown && r.elsewhere) ? NC_UNKNOWN_ELSEWHERE : '');
    const line = k => (B[k].length && why[k] && !why[k].empty ? why[k].text : held(k));
    const again = k => { const text = line(k); return text === NC_STATE_UNREAD || text === NC_UNKNOWN_ELSEWHERE; };
    const empty = k => (B[k].length ? '' : (st[k] || why[k] || { text: '' }).text);
    return { why, line: { personal: line('personal'), cls: line('cls'), parents: line('parents') }, again: { personal: again('personal'), cls: again('cls'), parents: again('parents') }, empty: { personal: empty('personal'), cls: empty('cls'), parents: empty('parents') },
      both: ro || (!why.cls || !why.personal ? null : st.cls && st.cls.empty && st.personal && st.personal.empty ? no(NC_EMPTY.both, true) : st.cls && st.cls.empty ? why.personal : why.cls) };
  }
  const ncRoomWhy = chat => (chat !== undefined && chat?.groupState !== 'ready'
    ? { text: ['not-selected', 'missing'].indexOf(chat?.groupState) >= 0 ? '학급 단체톡이 연결되지 않았어요. 기본 설정 → 출결 업무에 필요한 Google 항목에서 연결해 주세요.' : '학급 단체톡을 확인하지 못했어요. 창 위쪽 [새로 읽기] 버튼(↻)을 눌러 주세요.' } : null);
  // This PC's notices of today, read again whenever the server data was read again, whenever a dialog changed this
  // PC's record (ncTouch), and every few seconds while a 내용정리 is being made or a notice is being sent.
  const ncWatch = new Set();
  const ncTouch = () => ncWatch.forEach(fn => { try { fn(); } catch (error) { console.error(error); } });
  const ncStates = n => [n.students.state, n.parents.state, ...[...n.personal.by.values()].map(s => s.state)];
  const ncMoving = daily => !!daily && (daily.making > 0 || daily.busy > 0 || daily.notes.some(n => ncStates(n).indexOf('sending') >= 0));
  // An unknown this PC only knows from the server's answer (elsewhere) is not asked about on a timer: ↻ reads it again.
  const ncUnsure = daily => !!daily && daily.notes.some(n => [n.students, n.parents, ...n.personal.by.values()].some(s => s.state === 'unknown' && s.elsewhere !== true));
  // The tab reads through ncLoad too, so a send this PC only knows as unknown is settled from the server's record
  // without any dialog (a card with only such a notice has no button that opens one). While one is unknown the
  // record is read again every NC_UNSURE_MS; the server is asked about one request at most once in NC_ASK_MS.
  const NC_UNSURE_MS = 30000, NC_ASK_MS = 60000;
  function useDaily(ctx, on) {
    const [daily, setDaily] = useState(null), [tick, setTick] = useState(0), D = ctx.D, live = on !== false && !!D, stamp = D && D.raw, opened = useRef(false);
    useEffect(() => {
      if (!live) return undefined;
      let ended = false;
      const again = () => setTick(x => x + 1);
      ncWatch.add(again);
      const record = typeof ctx.opts.noticeBegin === 'function' && typeof ctx.opts.noticeFinish === 'function';
      // The server's state of the notes is read when the tab opens and whenever the window's data was read again
      // (↻, after a send); the timers below read this PC's files only.
      const fresh = opened.current !== true;
      opened.current = true;
      ncLoad(ctx, { cls: ncHas(D, NC_FLAG) && record, personal: ncHas(D, NC_PERSON_FLAG) && record, note: ncHas(D, NC_NOTE_FLAG) && record, fresh, paced: true })
        .then(found => { if (!ended) setDaily(found); }).catch(error => { console.error(error); if (!ended) setDaily(ncNotes(null)); });
      return () => { ended = true; ncWatch.delete(again); };
    }, [stamp, tick, live]);
    useEffect(() => {
      if (!live || !(ncMoving(daily) || ncUnsure(daily))) return undefined;
      const timer = setTimeout(() => setTick(x => x + 1), ncMoving(daily) ? 5000 : NC_UNSURE_MS);
      return () => clearTimeout(timer);
    }, [daily, live]);
    return live ? daily : null;
  }
  // The notices as this PC knows them, after asking the server about every send this PC only knows as unknown (once it
  // is old enough to have ended) and about a guardians' send with unknown results (the teacher may have decided them in
  // 연결 → 출결). The question sends nothing; what the server still calls unknown stays unknown and is not sent again (C7).
  const ncAsked = new Map();   // request -> when the server was last asked about it from the tab
  async function ncLoad(ctx, can) {
    const D = ctx.D, read = async () => ncNotes(typeof ctx.opts.dailyNotices === 'function' ? await ctx.opts.dailyNotices(D.today) : { notes: [] }, D);
    let found = await read();
    // Notices from any PC: what the server holds of these notes. Its sends and [삭제] are written into this PC's
    // record once an answer, and the answer is laid over what this PC knows (ncOverlay) on every read of the files.
    const srv = can.note ? await ncServer(ctx, found.notes, can.fresh === true) : null;
    if (srv && srv.ok && !srv.applied) { srv.applied = true; if (await ncAdopt(ctx, found, srv.by)) found = await read(); }
    const asks = new Map(), nowMs = Date.now();
    const ask = (who, id, key, undecided, student) => {
      const k = who + '|' + id;
      if (can.paced && nowMs - (ncAsked.get(k) || 0) < NC_ASK_MS && !asks.has(k)) return;
      ncAsked.set(k, nowMs);
      if (!asks.has(k)) asks.set(k, { who, id, keys: [], undecided, students: [] });
      if (asks.get(k).keys.indexOf(key) < 0) asks.get(k).keys.push(key);
      if (student) asks.get(k).students.push(student);
    };
    found.notes.forEach(n => {
      if (can.cls) ['학생', '학부모'].forEach(who => {
        const s = n[NC_SIDE[who]], undecided = who === '학부모' && s.state === 'sent' && !!s.counts && s.counts.unknown > 0;
        if (s.requestId && (undecided || (s.state === 'unknown' && s.age >= NC_SETTLE_S))) ask(who, s.requestId, n.key, undecided);
      });
      if (can.personal) n.personal.by.forEach((s, id) => { if (s.state === 'unknown' && s.requestId && s.age >= NC_SETTLE_S) ask('개인', s.requestId, n.key, false, id); });
    });
    for (const one of asks.values()) {
      const reply = await ctx.call('/v1/data/chat/notice-status', { year: D.year, requestId: one.id });
      if (reply.status !== 200 || !Array.isArray(reply.body?.rows)) continue;
      if (one.who === '개인') {
        // A student the server holds no row for under this request was never reached by it: nothing went to that student.
        const rows = reply.body.rows.filter(r => r && r.audience === 'student' && typeof r.studentId === 'string'), told = {};
        one.students.forEach(id => { const row = rows.find(r => r.studentId === id); if (!row) told[id] = 'none'; else if (row.state === 'sent' || row.state === 'partly') told[id] = 'sent'; else if (row.state !== 'unknown') told[id] = 'none'; });
        // No record of the request at all: nothing was sent, and the next press is a new send (a new request id).
        await ctx.opts.noticeFinish(one.keys, 'personal', one.id, rows.length ? 'sent' : 'none', null, rows.length ? told : null);
        continue;
      }
      const list = reply.body.rows.filter(r => r && (r.audience === 'guardian') === (one.who === '학부모') && r.audience !== 'student'), n = st => list.filter(r => r.state === st).length;
      let outcome = null, counts = null;
      if (!list.length) outcome = one.undecided ? null : 'none';   // the request never reached the server's records: nothing was sent
      else if (one.who === '학생') outcome = list[0].state === 'sent' || list[0].state === 'partly' ? 'sent' : list[0].state === 'unknown' ? null : 'none';
      else { outcome = 'sent'; counts = { recipients: list.length, sent: n('sent'), partly: n('partly'), rejected: n('rejected'), unknown: n('unknown'), notAttempted: n('not-sent'), noEmail: 0 }; }
      if (outcome) await ctx.opts.noticeFinish(one.keys, NC_SIDE[one.who], one.id, outcome, counts);
    }
    return ncOverlay(asks.size ? await read() : found, srv);
  }
  // One read of NC_NOTE_ROUTE for the notes listed (50 keys a request). The answer is kept for the data it was read
  // with (D.raw: a new one comes with ↻ and after a send) and for these notes; `fresh` (the tab or a confirmation
  // opened) reads again unless an answer just came. { ok: false } for a failed read or an answer that cannot be read
  // whole: never an empty answer (C6). null: the server does not have the route.
  const NC_FRESH_MS = 3000;
  const ncSrv = { gen: -1, stamp: null, want: '', at: 0, job: null };
  const ncSrvId = v => (typeof v === 'string' && /^[A-Za-z0-9_-]{8,100}$/.test(v) ? v : ''), NC_SRV_STATES = ['sent', 'partly', 'unknown', 'rejected', 'not-sent'];
  function ncSrvNote(x) {
    if (!x || typeof x !== 'object' || typeof x.noteKey !== 'string' || !x.skip || typeof x.skip !== 'object') return null;
    const whole = v => v === null || v === undefined || typeof v === 'string', student = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);
    if (!whole(x.skip.student) || !whole(x.skip.guardian)) return null;
    const out = { key: x.noteKey, cls: null, guardian: null, students: new Map(), skip: { student: !!x.skip.student, guardian: !!x.skip.guardian, students: new Set() } };
    if (x.class !== undefined) {
      if (!x.class || NC_SRV_STATES.indexOf(x.class.state) < 0) return null;
      out.cls = { state: x.class.state, requestId: ncSrvId(x.class.requestId) };
    }
    if (x.guardian !== undefined) {
      const c = x.guardian && x.guardian.counts;
      if (!c || ['sent', 'partly', 'unknown', 'rejected'].some(k => !Number.isInteger(c[k]) || c[k] < 0 || c[k] > 500)) return null;
      out.guardian = { sent: c.sent, partly: c.partly, unknown: c.unknown, rejected: c.rejected, requestId: ncSrvId(x.guardian.requestId) };
    }
    if (x.student !== undefined) {
      if (!Array.isArray(x.student) || x.student.some(v => !v || !student(v.studentId) || NC_SRV_STATES.indexOf(v.state) < 0)) return null;
      x.student.forEach(v => out.students.set(v.studentId, { state: v.state, requestId: ncSrvId(v.requestId) }));
    }
    if (x.skip.students !== undefined) {
      if (!Array.isArray(x.skip.students) || x.skip.students.some(v => !v || !student(v.studentId))) return null;
      x.skip.students.forEach(v => out.skip.students.add(v.studentId));
    }
    return out;
  }
  function ncServer(ctx, notes, fresh) {
    const D = ctx.D, keys = [...new Set(notes.map(n => n.serverKey))].sort(), want = keys.join('\n'), nowMs = Date.now();
    if (!keys.length) return Promise.resolve({ ok: true, by: new Map(), applied: true });
    const kept = ncSrv.job && ncSrv.gen === memo.gen && ncSrv.stamp === D.raw && ncSrv.want === want;
    if (kept && !(fresh && nowMs - ncSrv.at > NC_FRESH_MS)) return ncSrv.job;
    const job = (async () => {
      const by = new Map();
      for (let at = 0; at < keys.length; at += 50) {
        const part = keys.slice(at, at + 50), reply = await ctx.call(NC_NOTE_ROUTE, { year: D.year, noteKeys: part });
        const list = reply && reply.status === 200 && reply.body && Number(reply.body.year) === Number(D.year) && Array.isArray(reply.body.notes) ? reply.body.notes.map(ncSrvNote) : null;
        if (!list || list.some(x => !x)) return { ok: false };
        list.forEach(x => by.set(x.key, x));
        if (part.some(k => !by.has(k))) return { ok: false };
      }
      return { ok: true, by, applied: false };
    })().catch(error => { console.error(error); return { ok: false }; });
    Object.assign(ncSrv, { gen: memo.gen, stamp: D.raw, want, at: nowMs, job });
    return job;
  }
  // What the server's answer changes in this PC's record, once an answer: a [삭제] made on another PC, a send made on
  // another PC, and this PC's own [삭제] that the server does not have yet. Only an entry that is open here is written
  // (the bridge refuses the rest). True when something may have been written (the files are then read again).
  async function ncAdopt(ctx, found, by) {
    const skip = ctx.opts.noticeSkip, finish = ctx.opts.noticeFinish, D = ctx.D, went = st => st === 'sent' || st === 'partly';
    if (typeof skip !== 'function' || typeof finish !== 'function') return false;
    let wrote = false;
    // This PC's [삭제] again, to learn its request (the same id for the same skip), then to the server. A post that
    // fails is tried at the next read of the server's state; nothing else waits for it.
    const tell = async (key, side, ids) => {
      if (ctx.roWhy()) return;
      const out = await skip(key, side, ids);
      if (out && out.send) await ncSkipPost(ctx, out.send, key, side, ids);
    };
    for (const n of found.notes) {
      const s = by.get(n.serverKey);
      if (!s) continue;
      try {
        const mine = id => (n.personal.by.get(id) || NC_OPEN).state, people = !n.personal.blocked;
        if (s.skip.student && n.students.state === 'open') { await skip(n.key, 'students', null); wrote = true; }
        if (s.skip.guardian && n.parents.state === 'open') { await skip(n.key, 'parents', null); wrote = true; }
        const off = people ? [...s.skip.students].filter(id => mine(id) === 'open') : [];
        if (off.length) { await skip(n.key, 'personal', off); wrote = true; }
        if (n.students.state === 'skip' && !s.skip.student) await tell(n.key, 'students', null);
        if (n.parents.state === 'skip' && !s.skip.guardian) await tell(n.key, 'parents', null);
        const untold = people ? [...n.personal.by.keys()].filter(id => mine(id) === 'skip' && !s.skip.students.has(id)) : [];
        if (untold.length) await tell(n.key, 'personal', untold);
        if (s.cls && went(s.cls.state) && s.cls.requestId && n.students.state === 'open' && !s.skip.student) { await finish([n.key], 'students', s.cls.requestId, 'server', null, null); wrote = true; }
        const g = s.guardian;
        if (g && !g.unknown && g.sent + g.partly > 0 && g.requestId && n.parents.state === 'open' && !s.skip.guardian) { await finish([n.key], 'parents', g.requestId, 'server', ncSrvCounts(g), null); wrote = true; }
        const sends = new Map();
        if (people) s.students.forEach((v, id) => { if (went(v.state) && v.requestId && mine(id) === 'open' && !s.skip.students.has(id)) { if (!sends.has(v.requestId)) sends.set(v.requestId, {}); sends.get(v.requestId)[id] = 'sent'; } });
        for (const [id, told] of sends) { await finish([n.key], 'personal', id, 'server', null, told); wrote = true; }
      } catch (error) { console.error(error); }
    }
    return wrote;
  }
  // The guardians the server knows of for a note, in the shape of this PC's own count: every address a send claimed.
  // An address no send claimed is not among them, so the earlier send can go on to it (ncLeft).
  const ncSrvCounts = g => ({ recipients: g.sent + g.partly + g.unknown + g.rejected, sent: g.sent, partly: g.partly, rejected: g.rejected, unknown: g.unknown, notAttempted: 0, noEmail: 0 });
  // No answer, 5xx or 401: the result is unknown and the same request is posted again at the next read. 400 or 409 is
  // a refusal that will not change: this PC's skip stays, is marked closed and is not posted again (code in the log only).
  const ncSkipPost = async (ctx, send, key, side, ids) => {
    try {
      const reply = await ctx.call(NC_SKIP_ROUTE, { year: ctx.D.year, requestId: send.requestId, noteKey: send.noteKey, audience: send.audience, ...(Array.isArray(send.studentIds) && send.studentIds.length ? { studentIds: send.studentIds } : {}) });
      if (reply && (reply.status === 400 || reply.status === 409)) {
        const code = /^[A-Z_]{1,40}$/.test(String((reply.body && reply.body.error) || '')) ? reply.body.error : 'REFUSED';
        uiEvent(ctx.opts, 'notice-skip-refused', { status: reply.status, code });
        if (typeof ctx.opts.noticeFinish === 'function') await ctx.opts.noticeFinish([key], side, send.requestId, 'skip-closed', { code }, ids || null);
      }
    } catch (error) { console.error(error); }
  };
  // What the tab shows: this PC's record with the server's answer laid over every entry that is open here. Nothing
  // is written. srv null (a server without the route): as this PC knows it.
  function ncOverlay(found, srv) {
    if (!srv) return found;
    const went = st => st === 'sent' || st === 'partly';
    const notes = found.notes.map(n => {
      const s = srv.ok ? srv.by.get(n.serverKey) : null;
      if (!s) {
        // Not read: an entry that is open here cannot be offered (C6), and an earlier guardians' send does not go on.
        const hold = side => (side.state === 'open' ? { ...side, state: 'unread' } : side);
        return { ...n, unread: true, students: hold(n.students), parents: hold(n.parents) };
      }
      const out = { ...n, personal: { blocked: n.personal.blocked, by: new Map(n.personal.by) } };
      if (n.students.state === 'open') {
        if (s.skip.student) out.students = { ...n.students, state: 'skip' };
        else if (s.cls && went(s.cls.state)) out.students = { ...n.students, state: 'sent', requestId: s.cls.requestId };
        else if (s.cls && s.cls.state === 'unknown') out.students = { ...n.students, state: 'unknown', requestId: s.cls.requestId, age: 0, elsewhere: true };
      }
      if (n.parents.state === 'open') {
        const g = s.guardian;
        if (s.skip.guardian) out.parents = { ...n.parents, state: 'skip' };
        else if (g && g.unknown > 0) out.parents = { ...n.parents, state: 'unknown', requestId: g.requestId, age: 0, elsewhere: true };
        else if (g && g.sent + g.partly > 0) out.parents = { ...n.parents, state: 'sent', requestId: g.requestId, counts: ncSrvCounts(g) };
      }
      const open = id => (n.personal.by.get(id) || NC_OPEN).state === 'open';
      s.skip.students.forEach(id => { if (open(id)) out.personal.by.set(id, { ...NC_SIDE_NONE, state: 'skip' }); });
      s.students.forEach((v, id) => {
        if (!open(id) || s.skip.students.has(id)) return;
        if (went(v.state)) out.personal.by.set(id, { ...NC_SIDE_NONE, state: 'sent', requestId: v.requestId });
        else if (v.state === 'unknown') out.personal.by.set(id, { ...NC_SIDE_NONE, state: 'unknown', requestId: v.requestId, elsewhere: true });
      });
      return out;
    });
    return { ...found, notes };
  }
  const NC_SIDE_NONE = { state: 'open', at: '', requestId: '', age: 0, counts: null };
  const NcFit = p => html`<div class="att-nc-fit" style=${'width:' + Math.round(NC_W * p.k) + 'px;height:' + Math.round(p.h * p.k) + 'px'}><div class="att-nc-fitin" style=${'transform:scale(' + p.k + ')'}>${p.children}</div></div>`;
  const ncClear = () => { const holder = document.getElementById('att-nc-holder'); if (holder) render(null, holder.firstChild); };
  // A row was pressed: exactly the pictures that will go out for it, and the text that goes with them. Nothing is sent
  // or changed from here.
  function NoticeViewDialog(p) { return html`<${NoticeViewBody} ctx=${p.ctx} row=${p.d.row} />`; }
  // What one row sends, at reading size: the pages, every recipient, the caption. `onClose`: the view was opened from a
  // send confirmation (CONFIRM-PLAIN-01) and [닫기] goes back to it; without it [닫기] closes the dialog.
  // The pages of one card at reading size. The page label (1/2) shows only when there is more than one page.
  function NcPagesView(p) {
    const card = p.card, [lay, setLay] = useState(null), [fonts, setFonts] = useState(0);
    useEffect(() => {
      let ended = false;
      ncHold += 1;
      // The card is measured again once the fonts are in: a line may break elsewhere.
      Promise.resolve(document.fonts && document.fonts.ready).then(() => { if (!ended) setFonts(1); });
      return () => { ended = true; ncHold -= 1; ncClear(); };
    }, []);
    useLayoutEffect(() => { try { setLay(ncLayout(card)); } catch (error) { console.error(error); setLay({ groups: [], sizes: [], fonts: {} }); } ncClear(); }, [fonts]);
    const pages = lay ? lay.groups.length : 0;
    return html`<div class="att-nc-prev att-nv-pages">${pages ? lay.groups.map((g, n) => html`<div class="att-nv-page" key=${n}>${pages > 1 ? html`<small>${(n + 1) + '/' + pages}</small>` : null}
        <${NcFit} k=${NC_VIEW_FIT} h=${lay.sizes[n] ? lay.sizes[n].h : 0}><${NcPage} cls=${card.cls} title=${card.title} items=${g} fonts=${lay.fonts} no=${n + 1} total=${pages} /></${NcFit}></div>`)
      : html`<p class="att-mempty">${lay ? '보낼 이미지가 없어요.' : '이미지를 준비하는 중이에요.'}</p>`}</div>`;
  }
  function NoticeViewBody(p) {
    const ctx = p.ctx, D = ctx.D, row = p.row, card = ncCard(D, row), back = useRef(null);
    useEffect(() => { if (p.onClose && back.current) back.current.focus(); }, []);
    const who = row.kind === 'personal' ? ncRowMeta(row) : row.kind === 'parents' ? '학부모에게 각각 1:1로' : '학급 단체톡에';
    return html`<h4 id="att-dlg-title">${'보낼 내용 보기 · ' + NC_WORD[row.kind] + ' · ' + row.title}</h4>
      <p class="att-faint att-nc-warn">${'받는 사람 · ' + who}</p>
      <div class="att-nc-colh att-nv-h"><b>보낼 이미지</b></div>
      <${NcPagesView} card=${card} />
      <${Foot}>${p.onClose ? html`<button type="button" class="att-btn-quiet" ref=${back} onClick=${p.onClose}>닫기</button>` : html`<${CancelBtn} ctx=${ctx} label="닫기" />`}</${Foot}>`;
  }
  // [삭제]: the ticked rows leave today's list for their audience. This PC's record changes first; the server is then
  // told, so the row leaves the list on the teacher's other PCs too (D6). The note and its 내용정리 stay, and nothing
  // brings a row back.
  function NoticeSkipDialog(p) {
    const ctx = p.ctx, list = p.d.rows || [], [running, setRunning] = useState(false), executing = useRef(false);
    const run = async () => {
      if (executing.current || running) return;
      executing.current = true; setRunning(true);
      try {
        ctx.set({ dialogBusy: true, dlgNotice: null });
        let bad = '';
        for (const one of list) {
          const row = one.row, out = await ctx.opts.noticeSkip(row.note.key, NC_ROW_SIDE[row.kind], row.kind === 'personal' ? row.open.map(s => s.id) : null);
          if (!out || !out.saved) { bad = String((out && out.refused) || 'failed'); break; }
          // [삭제] follows the account (D6): this PC's record is written; the server is told now, and when that does
          // not arrive it is told again at the next read of the server's state (ncAdopt), under the same request id.
          if (out.send && ncHas(ctx.D, NC_NOTE_FLAG)) await ncSkipPost(ctx, out.send, row.note.key, NC_ROW_SIDE[row.kind], row.kind === 'personal' ? row.open.map(s => s.id) : null);
        }
        ncTouch();
        if (memo.gen !== ctx.opts.generation) return;
        if (bad) ctx.set({ dlgNotice: { text: bad === 'sent' ? '이미 보낸 안내는 목록에서 뺄 수 없어요.' : bad === 'unknown' ? '보내는 중이거나 보낸 결과를 확인하지 못한 안내는 목록에서 뺄 수 없어요.' : '안내를 목록에서 빼지 못했어요. 창 위쪽 [새로 읽기] 버튼(↻)을 누른 뒤 다시 해 주세요.' } });
        else { if (typeof p.d.done === 'function') p.d.done(); ctx.closeDialogNow(); }
      } catch (error) { console.error(error); if (memo.gen === ctx.opts.generation) ctx.set({ dlgNotice: { text: '안내를 목록에서 빼지 못했어요.' } }); }
      finally { executing.current = false; if (memo.gen === ctx.opts.generation) { ctx.set({ dialogBusy: false }); setRunning(false); } }
    };
    return html`<h4 id="att-dlg-title">${'고른 안내 ' + list.length + '건을 오늘 보낼 목록에서 뺄까요?'}</h4><${DlgNotice} ctx=${ctx} />
      <div class="att-nk-list">${list.map(one => html`<p key=${one.row.id}><b>${one.row.title}</b><span class="att-faint">${' · ' + NC_WORD[one.row.kind] + (one.row.kind === 'personal' ? ' · ' + one.row.open.map(s => s.label).join(', ') : '')}</span></p>`)}</div>
      <p class="att-faint att-nc-warn">쪽지와 내용 요약정리는 그대로 있어요. 뺀 안내는 이 목록에 다시 넣을 수 없어요.</p>
      <${Foot}><${CancelBtn} ctx=${ctx} busy=${running} /><${Btn} ctx=${ctx} cls="att-btn-quiet att-btn-danger" why=${ctx.roWhy() || (running ? { text: '목록에서 빼는 중이에요.', tone: 'muted' } : null)} onClick=${run}>${running ? '빼는 중' : '삭제'}</${Btn}></${Foot}>`;
  }
  // What one send came to: { tone, text, more: [sentence], rows: [{label, chip: [tone, word]}], outcome, counts?, students? }.
  // Green only for a confirmed send; grey when nothing went; amber for the rest. outcome is what this PC records of the
  // note: sent, unknown, or none (it is known that this press delivered nothing).
  const NC_OWN_CODES = ['CHAT_NOT_CONNECTED', 'GOOGLE_PERMISSION_REQUIRED', 'TEACHER_RATE_LIMIT', 'CHAT_RATE_LIMITED'];  // the teacher's own connection or limit
  const ncOwnWhy = reply => (String(reply.body?.error || '') === 'CHAT_RATE_LIMITED' ? 'Google Chat이 잠시 발송을 제한했어요.' : chatError(reply));
  function ncRefused(reply) {
    const code = String(reply.body?.error || ''), none = (tone, text) => ({ tone, text, more: [], rows: [], outcome: 'none' });
    if (reply.status === 0) return none('muted', NC_NOTHING);
    if (reply.status === 401 || NC_OWN_CODES.indexOf(code) >= 0) return none('warn', ncOwnWhy(reply) + ' 아무것도 보내지 않았어요.');
    if (code === 'CLASS_CHAT_MISSING') return none('warn', '학급 단체톡이 연결되지 않았어요. 아무것도 보내지 않았어요.');
    if (code === 'PREVIEW_CHANGED') return none('warn', '받는 사람이 그사이 바뀌었어요. 아무것도 보내지 않았어요. 창을 닫고 다시 열어 주세요.');
    if (/^CHAT_IMAGE_/.test(code) || code === 'CHAT_TEXT_INVALID') return none('warn', '이미지나 글을 서버가 받지 않았어요. 아무것도 보내지 않았어요.');
    if (reply.status === 404 || reply.status === 405 || reply.status === 413) return none('muted', NC_NO_SERVER + ' 아무것도 보내지 않았어요.');
    return none('warn', NC_CHANGED);
  }
  // C7 (review 2026-11-27): an answer that does not prove nothing was posted is an unknown result. Only a 4xx other
  // than 408 (the server or the gateway refused the request before any recipient) and a request that never left this
  // PC (status 0 without `unknown`) are "nothing sent". A 5xx, a 408 and a lost reply are unknown on all three routes:
  // on the routes that go to one recipient after another some may already have it. The server's record settles it later.
  const ncLost = reply => reply.unknown === true || reply.status >= 500 || reply.status === 408;
  function ncOutcome(reply, pictures, far) {
    const made = (tone, text, outcome) => ({ tone, text, more: [], rows: [], outcome });
    if (ncLost(reply)) return made('warn', NC_UNKNOWN, 'unknown');
    if (reply.status !== 200) return ncRefused(reply);
    const x = (reply.body?.results || [])[0];
    if (!x) return made('warn', NC_UNKNOWN, 'unknown');
    // NOTICE_ALREADY_SENT: the server already has this note going to the class under another request (another PC, or
    // an earlier press). Nothing went; it is recorded here as sent and is never sent again.
    // far: this PC's records show the send that holds the note was not made here (ncHeldElsewhere).
    if (x.phase === 'already-sent') return made('muted', far ? NC_ALREADY_ELSEWHERE : NC_ALREADY + ' 아무것도 보내지 않았어요.', 'sent');
    if (['released', 'CONFIRMED_REJECTED'].indexOf(x.phase) >= 0 && NC_OWN_CODES.indexOf(x.code) >= 0) return made('warn', ncOwnWhy({ body: { error: x.code } }) + ' 아무것도 보내지 않았어요.', 'none');
    // Some of the pictures went and a later message did not: it is with the readers, and is not sent again (C7).
    if (x.phase === 'CONFIRMED_RESULT' && x.code === 'PARTLY_DELIVERED') {
      return made('warn', (Number(x.deliveredImages) ? '이미지 ' + pictures + '장 가운데 ' + Number(x.deliveredImages) + '장까지 보냈어요.' : '이미지 일부만 보냈어요.') + ' 나머지는 다시 보내지 않았어요. 학급 단체톡을 확인해 주세요.', 'sent');
    }
    if (x.phase === 'CONFIRMED_RESULT') return made('ok', reply.body.replayed ? '이미 보낸 안내예요. 다시 보내지 않았어요.' : '학급 단체톡에 안내 이미지 ' + (Number(x.images) || pictures) + '장을 보냈어요.', 'sent');
    if (x.phase === 'CONFIRMED_REJECTED') return made('warn', (sendErrorText(x.code) || 'Google Chat이 이 메시지를 받지 않았어요.') + ' 아무것도 보내지 않았어요.', 'none');
    if (x.phase === 'released') return made('muted', NC_NOTHING, 'none');
    return made('warn', NC_UNKNOWN, 'unknown');
  }
  // After an already-sent answer for the class: the send that holds the note, as the server names it now, and whether
  // this PC's own records show that send was not made here (noticeImagesRead: origin "elsewhere"). Anything that
  // cannot be read is "not known" (false): the sentence that names another computer is used only with that evidence.
  async function ncHeldElsewhere(ctx, row) {
    try {
      if (!ncHas(ctx.D, NC_NOTE_FLAG) || typeof ctx.opts.noticeImagesRead !== 'function') return false;
      const reply = await ctx.call(NC_NOTE_ROUTE, { year: ctx.D.year, noteKeys: row.parts.map(x => x.note.serverKey) });
      const list = reply && reply.status === 200 && Array.isArray(reply.body?.notes) ? reply.body.notes.map(ncSrvNote) : null;
      if (!list || !list.length || list.some(x => !x)) return false;
      const ids = [...new Set(list.map(x => (x.cls && ['sent', 'partly', 'unknown'].indexOf(x.cls.state) >= 0 ? x.cls.requestId : '')))];
      if (ids.some(id => !id)) return false;
      for (const id of ids) { const out = await ctx.opts.noticeImagesRead(id); if (!out || out.origin !== 'elsewhere') return false; }
      return true;
    } catch (error) { console.error(error); return false; }
  }
  const NC_GUARD_ORDER = ['unknown', 'rejected', 'partly', 'not-attempted', 'no-email', 'already-sent', 'sent'];  // what the teacher has to look at comes first
  const NC_GUARD_CHIP = { sent: ['ok', '보냄'], partly: ['warn', '이미지 일부만 보냄'], rejected: ['warn', '받지 않음'], unknown: ['warn', '확인 못 함'], 'not-attempted': ['muted', '아직 보내지 않음'], 'no-email': ['muted', '이메일 없음'], 'already-sent': ['muted', '이미 보냄'] };
  // 학부모 (who: '학부모') and 개인톡 (who: '학생') answer in the same shape: counts, and one result a recipient.
  function ncEachOutcome(reply, who, again, mail) {
    const lost = () => ({ tone: 'warn', text: NC_GUARD_UNKNOWN, more: ['잠시 뒤 이 창을 다시 열면 서버에 남은 결과를 확인해요.'], rows: [], outcome: 'unknown' });
    if (ncLost(reply)) return lost();
    if (reply.status !== 200) return ncRefused(reply);
    const body = reply.body || {}, c = body.counts && typeof body.counts === 'object' ? body.counts : null;
    if (!c) return lost();
    const n = k => Number(c[k]) || 0, reached = n('sent') + n('partly') + n('unknown') + n('alreadySent');
    const text = who + ' ' + n('recipients') + '명 가운데 ' + [n('sent') + '명에게 보냈어요', n('alreadySent') ? '이미 보냄 ' + n('alreadySent') + '명' : '', n('partly') ? '일부만 보냄 ' + n('partly') + '명' : '', n('rejected') ? '받지 않음 ' + n('rejected') + '명' : '', n('unknown') ? '확인 못 함 ' + n('unknown') + '명' : '',
      n('notAttempted') ? '아직 보내지 않음 ' + n('notAttempted') + '명' : ''].filter(Boolean).join(' · ');
    const more = [];
    if (NC_OWN_CODES.indexOf(body.stopped) >= 0) more.push(ncOwnWhy({ body: { error: body.stopped } }));
    if (n('alreadySent')) more.push(NC_ALREADY + ' 그 ' + who + '에게는 다시 보내지 않았어요.');
    if (n('notAttempted') || n('rejected')) more.push('[' + again + ']를 다시 누르면 아직 받지 못한 ' + who + '에게만 보내요.');
    if (n('rejected')) more.push('받지 않은 ' + who + '는 Google Chat이 그 주소를 받지 않은 경우예요. 학생·학부모 명단의 ' + mail + '을 확인해 주세요.');
    if (n('partly')) more.push('이미지 일부만 받은 ' + who + '에게는 다시 보내지 않아요. 나머지는 직접 전해 주세요.');
    if (n('unknown')) more.push('확인 못 한 ' + who + '에게는 다시 보내지 않아요. 받았는지 홈의 [기본 설정 → 출결 업무에 필요한 Google 항목]에서 정해 주세요.');
    const results = (Array.isArray(body.results) ? body.results : []).filter(x => x && NC_GUARD_CHIP[x.status]);
    return { tone: n('recipients') && n('sent') === n('recipients') ? 'ok' : 'warn', text, more, outcome: reached ? 'sent' : 'none', results,
      // One who already had it counts as reached in this PC's record: the next press does not go to them.
      counts: { recipients: n('recipients'), sent: n('sent') + n('alreadySent'), partly: n('partly'), rejected: n('rejected'), unknown: n('unknown'), notAttempted: n('notAttempted'), noEmail: n('noEmail') },
      rows: results.slice().sort((a, b) => NC_GUARD_ORDER.indexOf(a.status) - NC_GUARD_ORDER.indexOf(b.status)).map(x => ({ label: spaceLabel(String(x.label || '')) || '—', chip: NC_GUARD_CHIP[x.status] })) };
  }
  const ncGuardOutcome = reply => ncEachOutcome(reply, '학부모', '학부모에게 모두 보내기', '학부모 이메일');
  // 개인톡: also what this PC records of each student of the row. A student the answer does not name stays unknown.
  function ncPersonOutcome(reply, row) {
    const out = ncEachOutcome(reply, '학생', '개인톡만 보내기', '학생 이메일');
    if (!out.results) return out;
    const by = new Map(out.results.filter(x => typeof x.studentId === 'string').map(x => [x.studentId, x.status])), students = {};
    row.students.forEach(s => { const st = by.get(s.id); students[s.id] = ['sent', 'partly', 'already-sent'].indexOf(st) >= 0 ? 'sent' : ['rejected', 'not-attempted', 'no-email'].indexOf(st) >= 0 ? 'none' : 'unknown'; });
    const sure = row.students.some(s => students[s.id] !== 'none');
    return { ...out, counts: null, students, outcome: sure ? 'sent' : 'none' };
  }
  // 보낸 결과 (RESULT-ONE-LINE-01, owner 2026-11-30): when everything went, one sentence. Otherwise the first line says
  // how much went and below it are only the ones that did not go (주황) or whose result is unknown (회색), one line
  // each with the plain reason. A sent one is never listed; an unknown one is never counted as sent; no resend here.
  const NC_RES_EACH = { partly: ['warn', '일부만 보냄', '이미지 일부만 갔어요. 다시 보내지 않아요.'], rejected: ['warn', '받지 않음', 'Google Chat이 이 주소를 받지 않았어요. 학생·학부모 명단의 이메일을 확인해 주세요.'],
    unknown: ['muted', '결과 확인 못 함', '받았는지 확인하지 못했어요. 다시 보내지 않아요.'], 'not-attempted': ['warn', '보내지 않음', '아직 보내지 않았어요. 다시 누르면 이 사람에게만 보내요.'],
    'no-email': ['warn', '이메일 없음', '명단에 이메일이 없어 보내지 않았어요.'] };
  const NC_RES_WENT = ['sent', 'already-sent'];
  function ncResultView(result) {
    const lines = [], seen = new Set(), people = new Map();
    let settle = false, cls = 0, clsSent = 0, guard = 0, guardSent = 0, one = '', any = '';
    const whole = (x, word) => {   // a request that did not answer for each recipient: one line for the row
      const unknown = x.outcome === 'unknown' || x.text === NC_UNKNOWN || x.text === NC_GUARD_UNKNOWN || !x.row;
      const chip = unknown ? ['muted', '결과 확인 못 함'] : x.outcome === 'sent' ? (x.tone === 'warn' ? ['warn', '일부만 보냄'] : ['muted', '이미 보냄']) : ['warn', '보내지 않음'];
      lines.push({ who: [word, x.row ? x.row.title : ''].filter(Boolean).join(' · '), why: [x.text].concat(x.more || []).join(' '), chip });
    };
    const each = (x, word) => x.results.forEach(r => {
      if (NC_RES_WENT.indexOf(r.status) >= 0) return;
      const label = spaceLabel(String(r.label || '')) || '—', key = word + '|' + (r.studentId || label) + '|' + r.status, st = NC_RES_EACH[r.status];
      if (st && !seen.has(key)) { seen.add(key); if (r.status === 'unknown') settle = true; lines.push({ who: label, why: st[2], chip: [st[0], st[1]] }); }
    });
    (result || []).forEach(x => {
      const kind = x.row ? x.row.kind : '';
      if (kind === 'class') { cls += 1; if (x.tone === 'ok' && x.outcome === 'sent') clsSent += 1; else whole(x, NC_WORD.class); return; }
      if (kind === 'personal') {
        if (!Array.isArray(x.results)) { x.row.students.forEach(s => { any = s.label; if (!people.has(s.id)) people.set(s.id, false); }); whole(x, NC_WORD.personal); return; }
        x.results.forEach(r => { const id = r.studentId || String(r.label || ''), went = NC_RES_WENT.indexOf(r.status) >= 0; people.set(id, people.has(id) ? people.get(id) && went : went);
          any = spaceLabel(String(r.label || '')); if (went) one = any; });
        each(x, NC_WORD.personal); return;
      }
      if (kind === 'parents') {
        if (!x.counts || !Array.isArray(x.results)) { whole(x, NC_WORD.parents); return; }
        guard += x.counts.recipients; guardSent += x.counts.sent; each(x, NC_WORD.parents); return;
      }
      whole(x, '');
    });
    const stu = people.size, stuSent = Array.from(people.values()).filter(Boolean).length, kinds = (cls ? 1 : 0) + (stu ? 1 : 0) + (guard ? 1 : 0);
    if (!lines.length && kinds) {
      const head = kinds > 1 ? [cls ? '학급 단체톡 ' + cls + '건' : '', stu ? '개인톡 학생 ' + stu + '명' : '', guard ? '학부모 ' + guard + '명' : ''].filter(Boolean).join(', ') + '에게 보냈어요.'
        : cls ? (cls > 1 ? '학급 단체톡에 ' + cls + '건 보냈어요.' : '학급 단체톡에 보냈어요.') : stu ? (stu === 1 && one ? one + '에게 보냈어요.' : '학생 ' + stu + '명에게 보냈어요.') : '학부모 ' + guard + '명에게 보냈어요.';
      return { tone: 'ok', head, lines };
    }
    // Nobody is confirmed sent: still the count sentence, so a confirmed refusal is not hidden under "unknown". The
    // unknown sentence is the whole headline only when every line below is unknown (owner's check 2026-11-30).
    const allUnsure = lines.length > 0 && lines.every(l => l.chip[1] === '결과 확인 못 함');
    const none = kinds === 1 && stu === 1 && any ? any + (allUnsure ? '에게 보낸 결과를 확인하지 못했어요.' : '에게 보내지 못했어요.')
      : allUnsure || !kinds ? (allUnsure ? '보낸 결과를 확인하지 못했어요.' : '보낸 것이 없어요.')
      : [cls ? '학급 단체톡 ' + cls + '건 가운데 보낸 것이 없어요.' : '', stu ? '학생 ' + stu + '명 가운데 보낸 사람이 없어요.' : '', guard ? '학부모 ' + guard + '명 가운데 보낸 사람이 없어요.' : ''].filter(Boolean).join(' ');
    const parts = [cls ? '학급 단체톡 ' + cls + '건 가운데 ' + clsSent + '건' : '', stu ? (kinds > 1 ? '개인톡 ' : '') + '학생 ' + stu + '명 가운데 ' + stuSent + '명' : '', guard ? '학부모 ' + guard + '명 가운데 ' + guardSent + '명' : ''].filter(Boolean);
    const head = !(clsSent + stuSent + guardSent) ? none
      : parts.length === 1 && cls ? parts[0] + '을 보냈어요.' : parts.join(', ') + '에게 보냈어요.';
    return { tone: lines.every(l => l.chip[0] === 'muted') ? 'muted' : 'warn', head, lines, unsure: settle };
  }
  const NC_ROW_SIDE = { class: 'students', personal: 'personal', parents: 'parents' };
  const NC_ROW_ROUTE = { class: NC_ROUTE, personal: NC_PERSON_ROUTE, parents: NC_GUARD_ROUTE };
  const NC_SEND_TITLE = { both: '개인톡+학급 단체톡 한 번에 모두 보내기', class: '학급 단체톡만 보내기', personal: '개인톡만 보내기', parents: '학부모에게 모두 보내기' };
  const ncRefusal = why => (why === 'sent' ? '이미 보낸 안내예요. 보내지 않았어요.' : why === 'unknown' ? '보낸 결과를 확인하지 못한 안내예요. 다시 보내지 않았어요.' : why === 'skip' ? '목록에서 뺀 안내예요. 보내지 않았어요.'
    : why === 'blocked' ? '이 PC의 보낸 기록을 읽지 못했어요. 보내지 않았어요.' : '보낼 준비를 하지 못했어요. 보내지 않았어요.');
  // The one confirmation before anything goes out, for all four buttons. It lists the rows that will go, each with
  // small pictures of its pages and the fixed text that goes with them. 개인톡+학급 단체톡: 학급 단체톡 rows first, then 개인톡
  // rows, and never the guardians' route. One row is one request. After a reply that is unknown, that did not come
  // (0), a 401, a 5xx or a code of the teacher's own connection, the rows after it are not sent and are listed as
  // 「보내지 않았어요」; a missing class room holds back only the 학급 단체톡 rows; a refusal for one recipient goes on.
  function NoticeSendDialog(p) {
    const ctx = p.ctx, D = ctx.D, what = NC_SEND_TITLE[p.d.what] ? p.d.what : 'both', parents = what === 'parents';
    const record = typeof ctx.opts.noticeBegin === 'function' && typeof ctx.opts.noticeFinish === 'function';
    // The server says what it can do (features of /v1/data/read); the record of a send is kept by the app itself.
    // A confirmation reads the server's state of the notes again before it lists what will go (fresh).
    const can = { cls: ncHas(D, NC_FLAG) && record, personal: ncHas(D, NC_PERSON_FLAG) && record, note: ncHas(D, NC_NOTE_FLAG) && record, fresh: true };
    const [daily, setDaily] = useState(null), [step, setStep] = useState('compose'), [note, setNote] = useState(null), [result, setResult] = useState(null);
    const [lays, setLays] = useState({}), [fonts, setFonts] = useState(0), [zoom, setZoom] = useState(null);
    // The enlarged view of one row takes the dialog's place and its width; [닫기] comes back here. Nothing is sent by it.
    useLayoutEffect(() => {
      const box = ctx.dialogBox.current;
      if (box) box.classList.toggle('att-dlg-nc', !!zoom);
      return () => { if (box) box.classList.remove('att-dlg-nc'); };
    }, [zoom]);
    const zoomed = useRef(null);
    useEffect(() => { if (!zoom && zoomed.current) { const el = ctx.dialogBox.current && ctx.dialogBox.current.querySelector('[data-row="' + zoomed.current + '"]'); zoomed.current = null; if (el) el.focus(); } }, [zoom]);
    // compose -> sending (or saving) -> done. One send per screen: `attempted` never goes back.
    const attempted = useRef(false), busy = useRef(false), chat = useChatStatus(ctx);
    useEffect(() => {
      let ended = false;
      ncHold += 1;
      Promise.resolve(document.fonts && document.fonts.ready).then(() => { if (!ended) setFonts(1); });
      ncLoad(ctx, can).catch(error => { console.error(error); return ncNotes(null); }).then(found => { if (!ended && memo.gen === ctx.opts.generation) setDaily(found); });
      return () => { ended = true; ncHold -= 1; ncClear(); };
    }, []);
    const ready = !!daily, B = ncBoard(D, daily), people = B.people, room = ncRoomWhy(chat), working = step === 'sending' || step === 'saving';
    const heads = new Set(B.personal.filter(ncReady).flatMap(r => r.students.map(s => s.id))).size;
    // off: why a whole block does not go this time (its rows are still shown).
    const blocks = !ready ? [] : parents ? [{ kind: 'parents', head: B.resume ? '학부모 · 아직 받지 못한 학부모에게만 이어서' : '학부모 · 학부모 ' + people.count + '명에게 각각', rows: B.parents.filter(ncReady),
        off: !can.cls ? NC_NO_SERVER : !people.count ? '학부모 Google 이메일이 있는 학생이 없어요.' : '' }]
      : [what !== 'personal' ? { kind: 'class', head: '학급 단체톡', rows: B.cls.filter(ncReady), off: !can.cls ? NC_NO_SERVER : room ? room.text : '' } : null,
        what !== 'class' ? { kind: 'personal', head: '개인톡 · 학생 ' + heads + '명', rows: B.personal.filter(ncReady), off: !can.personal ? NC_NO_SERVER_PERSON : '' } : null].filter(Boolean);
    // PICK-SEND-01: a send of picked rows shows and sends those rows only. Each row is its own request, as always.
    const only = Array.isArray(p.d.only) && p.d.only.length ? new Set(p.d.only) : null;
    if (only) blocks.forEach(b => { b.rows = b.rows.filter(r => only.has(r.id)); if (b.kind === 'personal') b.head = '개인톡 · 학생 ' + new Set(b.rows.flatMap(r => r.students.map(s => s.id))).size + '명'; });
    const all = blocks.flatMap(b => b.rows), goes = blocks.filter(b => !b.off).flatMap(b => b.rows);
    const heading = only ? (parents ? '학부모에게' : NC_WORD[what]) + ' 고른 ' + all.length + '건 보내기' : NC_SEND_TITLE[what];
    const drawing = step === 'compose' && ready, drawn = all.map(r => ncCardKey(ncCard(D, r))).join('\n');
    useLayoutEffect(() => {
      if (!drawing) return;
      const made = {};
      all.forEach(r => { try { made[r.id] = ncLayout(ncCard(D, r)); } catch (error) { console.error(error); } });
      ncClear();
      setLays(made);
    }, [drawn, fonts, drawing]);
    const live = () => memo.gen === ctx.opts.generation;
    const back = (tone, words) => { setNote({ tone, text: words }); setStep('compose'); };
    const noPicture = pic => (pic.tooTall ? '한 안내가 너무 길어 이미지 한 장에 담지 못했어요.' : pic.tooBig ? '이미지가 너무 커요.' : '이미지를 만들지 못했어요.') + ' 보내지 않았어요.';
    const run = async (name, work) => {
      if (attempted.current || busy.current || step !== 'compose') return;
      busy.current = true; setNote(null); setStep(name);
      try { ctx.set({ dialogBusy: true, dlgNotice: null }); await work(); }
      catch (error) {
        console.error(error);
        if (!live()) return;
        if (attempted.current) { setResult([{ row: null, tone: 'warn', text: '보낸 결과를 모두 확인하지 못했어요. 다시 보내지 말고 발송기록을 확인해 주세요.', more: [], rows: [] }]); setStep('done'); } else back('warn', NC_NOTHING);
      } finally { busy.current = false; if (live()) ctx.set({ dialogBusy: false }); }
    };
    // One row, one request. This PC's record is written before the request leaves ("pending"), so a send whose answer
    // never comes is known as unknown and is not sent again by itself (C7). The pictures are made right before, from
    // this row's own card; a copy stays on this PC only (SENT-LOG-GROUP-01). No address is sent from here: the server finds each
    // recipient in its own roster (개인톡: by the student ids of the row).
    const sendRow = async row => {
      const base = { row, more: [], rows: [] };
      let asked = false;
      try {
        const card = ncCard(D, row), lay = ncLayout(card);
        if (lay.groups.length > NC_MAX_PAGES) return { ...base, tone: 'warn', text: '이미지가 ' + lay.groups.length + '장이에요. 한 번에 ' + NC_MAX_PAGES + '장까지 보낼 수 있어요. 보내지 않았어요.' };
        const pic = await ncPictures(ctx, lay.sizes);
        if (!live()) return { ...base, tone: 'muted', text: NC_NOTHING, hold: 'all' };
        if (!pic.images) return { ...base, tone: 'warn', text: noPicture(pic) };
        const ids = row.kind === 'personal' ? row.students.map(s => s.id) : null, side = NC_ROW_SIDE[row.kind];
        const keys = row.parts.map(x => x.note.key);
        const begun = ids ? await ctx.opts.noticeBegin(keys, side, D.today, false, ids, row.sig) : await ctx.opts.noticeBegin(keys, side, D.today, row.resume === true);
        if (!live()) return { ...base, tone: 'muted', text: NC_NOTHING, hold: 'all' };
        if (!begun || !begun.request_id) return { ...base, tone: 'warn', text: ncRefusal(begun && begun.refused) };
        attempted.current = true; asked = true;
        // SENT-LOG-GROUP-01: the pictures of this request stay on this PC (once a request id; never uploaded, never
        // logged), with the kind and title of each note, so the send log can show them after the note is gone.
        // A picture that could not be saved never stops the send.
        if (typeof ctx.opts.noticeImagesSave === 'function') {
          try { await ctx.opts.noticeImagesSave(begun.request_id, pic.images, row.parts.map(x => ({ kind: x.note.headline ? x.note.headline.kind : '', title: x.note.title })), Number(D.year) || 0); }
          catch (error) { console.error(error); }
        }
        const reply = await ctx.call(NC_ROW_ROUTE[row.kind], { year: D.year, requestId: begun.request_id, text: card.caption, images: pic.images, noteKeys: row.parts.map(x => x.note.serverKey),
          ...(row.kind === 'parents' ? { expectedRecipients: people.count } : ids ? { studentKeys: ids, expectedRecipients: ids.length } : {}) });
        const far = row.kind === 'class' && reply.status === 200 && ((reply.body?.results || [])[0] || {}).phase === 'already-sent' ? await ncHeldElsewhere(ctx, row) : false;
        const out = row.kind === 'class' ? ncOutcome(reply, pic.images.length, far) : row.kind === 'parents' ? ncGuardOutcome(reply) : ncPersonOutcome(reply, row);
        // A record that could not be finished stays "pending" and is asked about later: what the teacher sees is the server's answer.
        try { await ctx.opts.noticeFinish(keys, side, begun.request_id, out.outcome, out.counts || null, out.students || null); } catch (error) { console.error(error); }
        const code = String(reply.body?.error || ''), first = (reply.body?.results || [])[0];
        const hold = ncLost(reply) || out.outcome === 'unknown' || reply.status === 0 || reply.status === 401 || NC_OWN_CODES.indexOf(code) >= 0
          || NC_OWN_CODES.indexOf(String(reply.body?.stopped || '')) >= 0 || (row.kind === 'class' && first && NC_OWN_CODES.indexOf(first.code) >= 0) ? 'all' : code === 'CLASS_CHAT_MISSING' ? 'class' : '';
        return { ...base, ...out, hold };
      } catch (error) {
        console.error(error);
        return { ...base, tone: 'warn', text: asked ? (row.kind === 'class' ? NC_UNKNOWN : NC_GUARD_UNKNOWN) : NC_NOTHING, hold: 'all' };
      }
    };
    const send = () => run('sending', async () => {
      const results = [];
      let hold = '';
      for (const row of goes) {
        if (hold === 'all' || (hold === 'class' && row.kind === 'class')) { results.push({ row, tone: 'muted', text: '보내지 않았어요.', more: [], rows: [], held: true }); continue; }
        const one = await sendRow(row);
        if (!live()) return;
        results.push(one);
        if (one.hold === 'all' || (one.hold && !hold)) hold = one.hold;
      }
      ncClear();
      setResult(results); setStep('done');
      ncTouch();
      if (attempted.current) await ctx.read();
    });
    // 학부모에게, second action: the pictures saved where the teacher chooses (a school that reaches parents another
    // way). One note at a time, as they would be sent.
    const save = () => run('saving', async () => {
      let saved = 0;
      for (let i = 0; i < all.length; i++) {
        const pic = await ncPictures(ctx, ncLayout(ncCard(D, all[i])).sizes);
        if (!live()) return;
        if (!pic.images) { back('warn', '이미지를 만들지 못했어요.' + (saved ? ' 앞의 ' + saved + '장은 저장했어요.' : '')); return; }
        const out = await ctx.opts.saveCard(pic.images, ncDay(D.today) + ' 학부모 안내' + (all.length > 1 ? ' ' + (i + 1) : ''));
        if (!live()) return;
        if (!out || !out.saved) break;
        saved += out.saved;
      }
      ncClear();
      back(saved ? 'ok' : 'muted', saved ? '이미지 ' + saved + '장을 저장했어요.' : '저장하지 않았어요.');
    });
    if (step === 'done') {
      const V = ncResultView(result);
      return html`<h4 id="att-dlg-title">보낸 결과</h4>
      <div class=${'att-notice att-nc-line att-' + V.tone} role="status">${V.head}</div>
      ${V.lines.length ? html`<div class="att-results att-nc-res">${V.lines.map((l, k) => html`<div class="att-result att-ns-prob" key=${k}><span class="att-result-who">${l.who || '—'}</span>
          <span class="att-ns-why">${l.why}</span><span class="att-result-st"><${Chip} tone=${l.chip[0]}>${l.chip[1]}</${Chip}></span></div>`)}</div>` : null}
      ${V.unsure ? html`<p class="att-faint att-nc-warn">결과를 확인하지 못한 사람은 받았는지 홈의 [기본 설정 → 출결 업무에 필요한 Google 항목]에서 정해 주세요.</p>` : null}
      ${(result || []).some(x => x.held) ? html`<p class="att-faint att-nc-warn">보내지 않은 안내는 목록에 그대로 있어요. 위 문제가 풀린 뒤 다시 보내 주세요.</p>` : null}
      <${Foot}><${CancelBtn} ctx=${ctx} label="닫기" /></${Foot}>`;
    }
    // The server's state of the notes was not read for this confirmation: nothing that is open here is listed.
    const unread = ready && daily.notes.some(n => n.unread === true);
    const blocked = blocks.find(b => b.off && b.rows.length), big = goes.filter(r => lays[r.id] && lays[r.id].groups.length > NC_MAX_PAGES);
    const why = ctx.roWhy() || (working ? { text: '안내를 준비하는 중이에요.', tone: 'muted' } : !ready ? { text: '확인 중…', tone: 'muted' } : null)
      || (!goes.length ? { text: blocked ? blocked.off : unread ? NC_STATE_UNREAD : NC_EMPTY[what], tone: 'muted' } : null)
      || (chat?.connected === false ? { text: T.PERM } : null)
      || (goes.some(r => !lays[r.id]) ? { text: '이미지를 준비하는 중이에요.', tone: 'muted' } : null);
    const saveWhy = (working ? { text: '안내를 준비하는 중이에요.', tone: 'muted' } : null) || (!all.length ? { text: NC_EMPTY.parents, tone: 'muted' } : null)
      || (typeof ctx.opts.saveCard !== 'function' ? { text: '이 화면에서는 이미지를 저장할 수 없어요.', tone: 'muted' } : null) || (all.some(r => !lays[r.id]) ? { text: '이미지를 준비하는 중이에요.', tone: 'muted' } : null);
    const meta = row => ncRowMeta(row);
    const open = row => { if (!working) { zoomed.current = row.id; setZoom(row); } };
    const onKey = (ev, row) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(row); } };
    const thumbs = row => { const lay = lays[row.id], card = lay ? ncCard(D, row) : null, n = lay ? lay.groups.length : 0;
      return lay ? html`${lay.groups.slice(0, NC_THUMBS).map((g, i) => html`<${NcFit} key=${i} k=${NC_THUMB_FIT} h=${lay.sizes[i] ? lay.sizes[i].h : 0}><${NcPage} cls=${card.cls} title=${card.title} items=${g} fonts=${lay.fonts} no=${i + 1} total=${n} /></${NcFit}>`)}
        ${n > NC_THUMBS ? html`<span class="att-faint">${'+' + (n - NC_THUMBS)}</span>` : null}` : null; };
    if (zoom && step === 'compose') return html`<${NoticeViewBody} ctx=${ctx} row=${zoom} onClose=${() => setZoom(null)} />`;
    return html`<h4 id="att-dlg-title">${heading}</h4><${DlgNotice} ctx=${ctx} /><${ChatHealth} ctx=${ctx} problemsOnly=${true} classSend=${what === 'class' || what === 'both'} />
      ${!ready ? html`<p class="att-muted">확인 중…</p>` : null}
      ${ready && daily.failed ? html`<div class="att-notice att-nc-line att-warn" role="status">이 PC의 안내 기록을 읽지 못했어요.</div>` : null}
      ${ready && daily.making ? html`<div class="att-notice att-nc-line att-muted" role="status">${'내용 요약정리를 만드는 중인 쪽지가 ' + daily.making + '개 있어요. 다 만들어지면 목록에 들어가요.'}</div>` : null}
      ${note ? html`<div class=${'att-notice att-nc-line att-' + note.tone} role="status">${note.text}</div>` : null}
      ${big.map(r => html`<div class="att-notice att-nc-line att-warn" role="status" key=${r.id}>${'「' + r.title + '」은 이미지가 ' + lays[r.id].groups.length + '장이에요. 한 번에 ' + NC_MAX_PAGES + '장까지 보낼 수 있어 이 안내는 보내지 않아요.'}</div>`)}
      ${blocks.map(b => html`<div class="att-ns-blk" key=${b.kind}><div class="att-ns-bh">${b.head}</div>
        ${b.off && b.rows.length ? html`<div class="att-ns-off">${'이번에는 보내지 않아요 · ' + b.off}</div>` : null}
        ${b.rows.length ? b.rows.map(row => { const card = ncCard(D, row); return html`<div class=${'att-ns-r att-ns-go' + (b.off ? ' att-ns-dim' : '')} key=${row.id} data-row=${row.id} role="button" tabindex="0" aria-label=${row.title + ' 크게 보기'}
              onClick=${() => open(row)} onKeyDown=${ev => onKey(ev, row)}>
            <div class="att-ns-w"><b title=${row.title}>${row.title}</b><span class="att-ns-who">${meta(row)}</span></div>
            <div class="att-ns-th">${thumbs(row)}</div></div>`; })
          : html`<div class="att-ns-r att-ns-none">${unread ? NC_STATE_UNREAD : NC_EMPTY[b.kind]}</div>`}</div>`)}
      ${parents && ready ? html`<details class="att-nc-more"><summary>${'받는 학부모 ' + people.count + '명'}</summary>
          <div class="att-nc-wl">${people.active.map(s => html`<div class="att-nc-who" key=${s.id}><span>${s.label}</span><${Chip} tone=${ncMail(s) ? 'muted' : 'warn'}>${ncMail(s) ? '학부모 이메일 있음' : '학부모 이메일 없음'}</${Chip}></div>`)}</div></details>
        ${people.none ? html`<div class="att-notice att-nc-line att-warn" role="status">${'학부모 이메일이 없는 학생 ' + people.none + '명은 받지 못해요.'}</div>` : null}` : null}
      <${Foot}>${parents ? html`<${Btn} ctx=${ctx} cls="att-btn-quiet" why=${saveWhy} onClick=${save}>${step === 'saving' ? '저장하는 중' : '이미지 저장'}</${Btn}>` : null}
        <${CancelBtn} ctx=${ctx} busy=${working} noFocus=${true} />
        <${Btn} ctx=${ctx} cls="att-btn" why=${why} onClick=${send}>${step === 'sending' ? '보내는 중' : '보내기'}</${Btn}></${Foot}>`;
  }
  function ChatSendDialog(p) {
    const ctx=p.ctx,d=p.d,[preview,setPreview]=useState(null),[error,setError]=useState(''),[running,setRunning]=useState(false),[result,setResult]=useState(null);
    const attempted=useRef(false);
    // A links send of 학생 and 학부모 cells together (owner 2026-11-17): the server takes one role per call, so each role
    // is its own preview and its own send (own request ids), asked once here. A part that fails or is unknown is never
    // sent again by itself (C7); a part not yet sent after a failure is reported as not sent.
    const parts=d.mode==='links'?(d.parts||[{studentIds:d.studentIds||[],role:['student','guardian','both'].indexOf(d.role)>=0?d.role:'student'}]):[null];
    useEffect(()=>{
      let ended=false;
      const base={year:ctx.D.year,mode:d.mode||'queue',...(d.ids?{ids:d.ids}:{}),...(d.channel?{channel:d.channel}:{}),...(d.resendOf?{resendOf:d.resendOf}:{}),
        ...(d.personalText?{personalText:d.personalText}:{}),...(d.classText?{classText:d.classText}:{}),...(d.createGroup?{createGroup:true}:{}),...(d.mode==='greetings'&&d.links?{links:true}:{})};
      Promise.all(parts.map(part=>ctx.call('/v1/data/chat/preview',part?{...base,ids:part.studentIds,rotate:d.rotate===true,linkRole:part.role}:base))).then(replies=>{
        if(ended || memo.gen!==ctx.opts.generation)return;
        const bad=replies.find(r=>r.status!==200);
        if(bad){setError(chatError(bad));return;}
        setPreview({previewTokens:replies.map(r=>r.body.previewToken),groups:replies.flatMap((r,i)=>(r.body.groups||[]).map(g=>({...g,partRole:parts[i]&&parts[i].role}))),
          excluded:replies.flatMap(r=>r.body.excluded||[])});
      });
      return ()=>{ended=true;};
    },[]);
    const send=async()=>{
      if(attempted.current || running || !preview?.groups?.length || result)return;
      attempted.current=true;
      setRunning(true);
      try{
        ctx.set({dialogBusy:true});
        const results=[];let failed=null,failedAt=-1;
        for(let i=0;i<preview.previewTokens.length;i++){
          if(failed){results.push({label:(parts[i]&&parts[i].role==='guardian'?'학부모 ':'학생 ')+parts[i].studentIds.length+'명',phase:'released'});continue;}
          const reply=await ctx.call('/v1/data/chat/send',{previewToken:preview.previewTokens[i]});
          if(memo.gen!==ctx.opts.generation)return;
          if(reply.status===200)results.push(...(reply.body.results||[]));else {failed=reply;failedAt=i;}
        }
        if(failed)setError(chatError(failed)+(failedAt<preview.previewTokens.length-1?' 나머지는 보내지 않았어요.':''));
        else if(d.fromSel)ctx.set({sel:new Set(),anchor:null});
        setResult({results});
        await ctx.read();
      }finally{if(memo.gen===ctx.opts.generation){ctx.set({dialogBusy:false});setRunning(false);}}
    };
    const groups=preview?.groups||[];
    const links=d.mode==='links', afterLinks=groups.filter(x=>x.afterGreeting);
    const nOf=role=>groups.filter(x=>!x.afterGreeting&&x.partRole===role).length;
    const whoLinks=!links?'':d.parts?['student','guardian'].filter(nOf).map(r=>ROLE_WORD[r]+' '+nOf(r)+'명').join(' · ')||'고른 사람':d.role==='guardian'?`학부모 ${groups.length}명`:d.role==='both'?`학생·학부모 ${groups.length}명`:`학생 ${groups.length}명`;
    const title=result?'보낸 결과':links&&d.rotate&&d.parts?`${whoLinks}의 링크를 새로 만들까요?`:links&&d.rotate?`${d.label?d.label+(d.role==='guardian'?' 학생 학부모':d.role==='both'?' 학생과 학부모':' 학생'):'고른 사람'}의 링크를 새로 만들까요?`:links?`${whoLinks}에게 결석 신고 링크를 보낼까요?`:d.resendOf?'다시 보낼까요?':d.mode==='reminders'?`학생 ${new Set(groups.map(x=>x.target)).size}명${groups.some(x=>x.ids)?' ('+groups.reduce((a,x)=>a+(x.ids||[]).length,0)+'줄)':''}에게 미제출 서류 독려 개인톡을 보낼까요?`:'보낼까요?';
    return html`<h4 id="att-dlg-title">${title}</h4><${DlgNotice} ctx=${ctx}/><${ChatHealth} ctx=${ctx} problemsOnly=${true} classSend=${d.mode==='queue'?d.channel!=='personal':false}/>
      ${links&&!result?html`${d.rotate?html`<p>지금 쓰는 주소는 바로 쓸 수 없게 돼요.</p>`:null}<p>보낸 메시지는 되돌릴 수 없어요.</p>`:null}
      ${error?html`<p class="att-warn">${error}</p>`:!preview?html`<p>확인 중…</p>`:null}
      ${!result && d.skipped?.length ? html`<div class="att-ov-list">${d.skipped.map((x,i)=>html`<p class="att-muted" key=${i}>${x.target + ' · ' + x.why}</p>`)}</div>` : null}
      ${!result && preview?.excluded?.length ? preview.excluded.map(x=>html`<p class="att-muted">${(x.target||'') + ' · ' + (EXCLUDED_WHY[x.reason] || '보내지 않아요')}</p>`) : null}
      ${preview && !groups.length && !preview.excluded?.length ? html`<p class="att-muted">보낼 메시지가 없어요. 이미 보냈거나 보내는 중인 줄은 빼요.</p>` : null}
      ${!result?groups.filter(x=>!x.afterGreeting).map(x=>html`<section class="att-message"><b>${spaceLabel(x.target)}</b>${d.mode==='reminders'?html`<p class="att-faint">${remHistory(ctx, x.ids)}</p>`:null}<pre class="att-message-text">${x.text}</pre></section>`):null}
      ${!result&&afterLinks.length?html`<section class="att-message"><b>${'결석 신고 링크 · 학생 '+afterLinks.length+'명'}</b><pre class="att-message-text">${afterLinks[0].text}</pre></section>`:null}
      ${result?html`<${SendResults} results=${result.results||[]} greetings=${d.mode==='greetings'} links=${links}/>`:null}
      <${Foot}><${CancelBtn} ctx=${ctx} busy=${running} label=${result?'닫기':'취소'}/>${!result?html`<${Btn} ctx=${ctx} cls="att-btn" why=${ctx.roWhy() || (running?{text:'보내는 중'}:!groups.length?{text:error || (preview?'보낼 메시지가 없어요':'확인 중…')}:null)} onClick=${send}>${running?'보내는 중':'보내기'}</${Btn}>`:null}</${Foot}>`;
  }
  // 보낸 결과 (2026-11-12 owner): a count line, then one row per recipient with a coloured result chip.
  function sendResultLine(x, greetings, links) {
    if (greetings) return greetResultLine(x);
    if (x.code === 'TEACHER_RATE_LIMIT' || x.code === 'CHAT_RATE_LIMITED') return ['warn', '보내지 못함', chatError({ body: { error: x.code } })];
    if (x.phase === 'CONFIRMED_RESULT') return ['ok', '보냄'];
    // A guardian outside the teacher's Workspace (owner 2026-11-16): nothing delivered, never retried (C7).
    if (x.phase === 'CONFIRMED_REJECTED' && x.role === 'guardian') return ['warn', 'Chat 불가', 'Google이 받지 않았어요. [링크 복사·QR 코드]로 보내 주세요.'];
    if (x.phase === 'CONFIRMED_REJECTED') return ['warn', '보내지 못함', sendErrorText(x.code)];
    if (x.phase === 'released') return ['muted', '보내지 않음', '다시 보낼 수 있어요.'];
    return ['warn', '결과 확인 필요', links ? '' : '학생이 받았는지 확인하지 못했어요. 홈의 [기본 설정 → 출결 업무에 필요한 Google 항목]에서 확인해 주세요.'];
  }
  function SendResults(p) {
    const lines = p.results.map(x => ({ x, r: sendResultLine(x, p.greetings, p.links) }));
    const n = tone => lines.filter(l => l.r[0] === tone).length;
    const head = [n('ok') ? '보냄 ' + n('ok') + '건' : '', n('warn') ? '확인 필요 ' + n('warn') + '건' : '', n('muted') ? '보내지 않음 ' + n('muted') + '건' : ''].filter(Boolean).join(' · ');
    return html`<div class="att-results">${head ? html`<div class="att-results-h">${head}</div>` : null}
      ${lines.map((l, i) => html`<div class="att-result" key=${i}><span class="att-result-who">${l.x.label ? spaceLabel(l.x.label) : '—'}${p.greetings ? html`<span class="att-faint">${l.x.kind === 'chat-link' ? ' · 결석 신고 링크' : ' · 인사'}</span>` : null}</span>
        <span class="att-result-st"><${Chip} tone=${l.r[0]}>${l.r[1]}</${Chip}>${l.r[2] ? html`<small>${l.r[2]}</small>` : null}</span></div>`)}</div>`;
  }
  // One result line of the greeting flow: green only for a confirmed send; grey for a link held back
  // because its greeting was not confirmed; amber where the teacher has to act (C7: nothing resent).
  function greetResultLine(x) {
    if (x.code === 'TEACHER_RATE_LIMIT' || x.code === 'CHAT_RATE_LIMITED') return ['warn', chatError({ body: { error: x.code } })];
    if (x.phase === 'CONFIRMED_RESULT') return ['ok', '보냄'];
    if (x.phase === 'CONFIRMED_REJECTED') return ['warn', '보내지 못함'];
    if (x.phase === 'skipped') return ['muted', '인사가 확인되지 않아 보내지 않음'];
    if (x.phase === 'released') return ['muted', '보내지 못했어요. 다시 보낼 수 있어요.'];
    return ['warn', '결과 확인 필요'];
  }
  function ChatDecisionDialog(p) {
    const ctx=p.ctx,[answer,setAnswer]=useState(null),[error,setError]=useState(''),[running,setRunning]=useState(false);
    useEffect(()=>{let ended=false;ctx.call('/v1/data/read',{year:ctx.D.year}).then(r=>{if(!ended && memo.gen===ctx.opts.generation){if(r.status===200)setAnswer(r.body);else setError(chatError(r));}});return()=>{ended=true;};},[]);
    const effect=answer?.effects?.find(x=>x.id===p.d.effectId);
    const ready=effect && (effect.phase==='NEEDS_DECISION'||(effect.phase==='DISPATCHED_OR_UNKNOWN' && Date.parse(answer.serverNow)-Date.parse(effect.admittedAt)>=UNKNOWN_AFTER_MS));
    const decide=async choice=>{
      if(!ready||running)return;
      setRunning(true);
      try{
        ctx.set({dialogBusy:true});
        const versions=effect.targetRefs.map(ref=>{const parts=ref.split('/'), col=parts.at(-2),id=parts.at(-1);return (answer[col]||[]).find(x=>x.id===id||((col==='studentLinks'||col==='guardianLinks')&&x.studentId===id))?.version;});
        const reply=await ctx.call('/v1/data/effects/'+effect.id+'/decide',{year:answer.year,choice,versions});
        if(memo.gen!==ctx.opts.generation)return;
        if(reply.status===200){ctx.closeDialogNow();await ctx.read();}else setError(chatError(reply));
      }finally{if(memo.gen===ctx.opts.generation){ctx.set({dialogBusy:false});setRunning(false);}}
    };
    return html`<h4 id="att-dlg-title">전달됐는지 모르는 메시지</h4><p>${effect?unknownLine({kind:effect.kind,label:effect.label,refs:effect.targetRefs,at:effect.admittedAt||effect.updatedAt},prepare(answer)):'확인 중…'}</p>
      ${error?html`<p class="att-warn">${error}</p>`:null}<${Foot}><${CancelBtn} ctx=${ctx} busy=${running}/>
      <${Btn} ctx=${ctx} cls="att-btn-quiet" why=${!ready||running?{text:'확인 중…'}:null} onClick=${()=>decide('sent')}>받았어요</${Btn}>
      <${Btn} ctx=${ctx} cls="att-btn" why=${!ready||running?{text:'확인 중…'}:null} onClick=${()=>decide('not-sent')}>${ctx.D.readOnly?'받지 못했어요':'받지 못했어요 · 다시 보낼 목록에 넣기'}</${Btn}></${Foot}>`;
  }
  function WelcomeDialog(p) {
    const ctx=p.ctx,[personal,setPersonal]=useState(''),[group,setGroup]=useState('');
    useEffect(()=>{let ended=false;ctx.call('/v1/data/greetings',{year:ctx.D.year}).then(r=>{if(!ended && r.status===200){setPersonal(r.body.defaults.personal);setGroup(r.body.defaults.class);}});return()=>{ended=true;};},[]);
    return html`<h4 id="att-dlg-title">환영 인사 보내면서 Google Chat 대화 상대로 연결하기</h4><p>학생들에게 첫 인사를 보내면 Google Chat으로 연락할 수 있어요.</p><${ChatHealth} ctx=${ctx}/>
      <div class="att-message-grid"><label class="att-fld">학생 각자에게 (1:1)<textarea rows="8" value=${personal} onInput=${ev=>setPersonal(ev.target.value)}/></label>
      <label class="att-fld">학급 단체톡<textarea rows="8" value=${group} onInput=${ev=>setGroup(ev.target.value)}/></label></div><p>학생·학부모 명단의 이메일이 틀리면 그 학생에게는 가지 않아요.</p><p>인사와 함께 결석 신고 링크도 1:1로 보내요.</p>
      <${Foot}><${CancelBtn} ctx=${ctx}/><${Btn} ctx=${ctx} cls="att-btn" why=${!personal.trim()||!group.trim()?{text:'확인 중…'}:ctx.roWhy()} onClick=${()=>ctx.openDialog({kind:'chat-send',mode:'greetings',links:true,personalText:personal,classText:group,createGroup:!p.d.ids,...(p.d.ids?{ids:p.d.ids,channel:'personal'}:{})})}>미리보기</${Btn}></${Foot}>`;
  }
  // The rows of the 예전에 글로 만든 메시지 card, deleted on the server after one confirmation (NOTICE-TAB-01: text rows
  // are no longer added, changed or sent from this window).
  function mount(container, options) {
    const opts = Object.assign({}, options, { controller: {}, mountId: ++memo.mountSeq, generation: memo.gen });
    uiEvent(opts, 'mount');
    container.textContent = '';
    render(html`<${TopBoundary} opts=${opts}><${App} opts=${opts} /></${TopBoundary}>`, container);
    return { read() { opts.controller.current?.read?.(); }, close() { opts.controller.current?.close?.(); }, jump(tab) { opts.controller.current?.jump?.(tab); }, welcome() { opts.controller.current?.welcome?.(); }, canLeave() { return !opts.controller.current || opts.controller.current.canLeave(); }, hasDialog() { return !!opts.controller.current?.hasDialog(); }, unmount() { uiEvent(opts, 'unmount'); render(null, container); container.textContent = ''; } };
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
