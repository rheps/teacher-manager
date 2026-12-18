/* PARENT-NOTICE-04 (owner 2026-12-16, mockup prototype-2026-12-15-parent-notice.html scenes 2 to 6): the screens of the tool
   window 「학부모 알림장」, drawn inside the frame of attendance.js (menu, title, ↻, dialogs, toast).
     알림장 만들어 보내기   one page: who gets it, what differs a student, what goes to the whole class, the teacher's own texts
     보낸 알림장            what went out and who opened it
   One 알림장 holds 출결 서류 독려, the 안내 of Brity 쪽지 and the teacher's own or AI text, and goes out in one press.

   Where things come from: the class, its links and its attendance rows from the frame's year read (ctx.D); the notes from this
   PC (bridge daily_notices: a note stays until it was sent or taken off, also on later days, NOTICE-KEEP-01); what already
   went out, from any PC or phone, from the server (family-notices/note-status, and the 독려 counted on the rows). A read that
   failed is said and keeps sending off; it is never an empty list (C6, C8).
   What the teacher did (ticks, lines taken out or changed, own texts, a send whose answer is missing) is kept in this PC's
   draft file (bridge family_draft_*), never on the server.

   Sending (C7): the request id is written into the draft before the request leaves; a draft that cannot be written sends
   nothing. A lost answer locks what was in that send and is looked up with the same id (family-notices/status); a new id is
   made only after the server closed that send (it is not there, and a late one is refused from then on), or refused it.
   Nothing goes out while the class or the notes are being read again. Nothing here runs on a timer. */
(function () {
  'use strict';
  const C = window.TMFamilyCore;
  const { ROLES, today, dayOf, uuid, plain, same, tidy, markRange, allHave } = C;
  const R = '/v1/data/family-notices/';

  const T = {
    WHO: '받는 사람', STUDENTS: '학생', PARENTS: '학부모',
    INSTALLED: (who, n, all) => '앱을 설치한 ' + who + ' ' + n + '/' + all + '명',
    INSTALLED_TIP: '학생·학부모 출결 신고 앱을 휴대폰 홈 화면에 설치했거나 새 알림장 알림을 켠 사람이에요.',
    GO_LINKS: '링크 발송 화면 열기', SEND: '알림장 보내기', CHECK: '결과 확인', CHECKING: '확인하는 중…',
    OWN_COL: '학생마다 다른 내용', CLASS_COL: '우리 반 모두에게', TICK_ALL: what => what + ' 모두 고르기', MENU: what => what + ' 더보기',
    NO_OWN: '학생마다 따로 보낼 내용이 없어요.', NO_CLASS: '우리 반 모두에게 보낼 쪽지 안내가 없어요.', NOTES_UNREAD: '쪽지 안내를 읽지 못했어요.',
    MAKING: n => '요약정리를 만드는 중인 쪽지 ' + n + '개는 다 만들어진 뒤 ↻를 누르면 여기에 나와요.',
    BUSY: n => '아직 읽지 못한 쪽지가 ' + n + '개 있어요. ↻를 눌러 다시 읽어 주세요.',
    ONLY_ROLE: who => '기본 설정에서 ' + who + ' 안내만 켜 두어 쪽지 안내는 ' + who + '에게만 가요.',
    NOTES_OFF: '기본 설정에서 학생 안내와 학부모 안내를 모두 꺼 두어 쪽지 안내가 없어요.',
    PAPERS: n => '출결 서류 ' + n + '건', REMIND: '출결 서류 독려', FIRST_REMIND: '첫 독려', REMINDED: (n, at) => '독려 ' + n + '회' + (at ? ' · ' + at : ''),
    TAKE_OUT: '빼기', PUT_BACK: '다시 넣기', SEE: '보기', MORE: n => '+' + n, MORE_LABEL: n => '가려진 내용 ' + n + '건 보기',
    SENT: '보냄', SENT_TO: who => who + ' 보냄', WAITING: '확인 중', HELD: who => (who ? who + ' ' : '') + '확인 못 함', HELD_WHY: '전에 보낸 기록을 확인하지 못해 다시 보내지 않아요.', PARTLY: '일부 못 읽음', PARTLY_WHY: '읽지 못한 내용이 있는 쪽지라 체크하지 않고 두었어요. 「메시지 원문」과 비교해 보고 보내 주세요.', NAMED: '확인 필요', NAMED_WHY: '학생 이름이 나온 쪽지라 반 전체에게는 체크하지 않고 두었어요. 반 전체가 읽어도 되는 내용인지 확인하고 체크해 주세요.', NOTHING_LEFT: '보낼 줄 없음',
    ASK_HEAD: '선생님 글 쓰기', ASK_HINT: '예 1) 내일 체육복 입고 등교, 물통 챙기기, 8시 40분까지 오기\n예 2) 정하은 오늘 피곤해 보이니까 엄마한테 잘 얘기해 줘',
    PUT_OWN: '그대로 넣기', PUT_AI: 'AI로 쓰기', AI_BUSY: 'AI가 쓰는 중…', ASK_EMPTY: '먼저 보낼 내용을 적어 주세요.',
    TEXTS: n => '쓴 글 ' + n + '건', OUR_CLASS: '우리 반 모두', PICK: '받는 학생 고르기',
    UNSET: '받는 학생을 정하지 못했어요. 받는 학생을 골라 주세요.', ONE_ROLE: '학생과 학부모 가운데 하나는 켜 두어야 해요.',
    DROP_TEXT: '이 글 지우기', TYPED: '선생님이 적은 말',
    VIEW: '보낼 내용 보기', IN_APP: '앱에서 보이는 내용', ONLY_STUDENT: '학생에게만', ONLY_PARENT: '학부모님께만',
    LINE_OUT: '이 줄 빼기', LINE_BACK: '되돌리기', EDIT_LINE: '안내 문장 고치기', CLOSE: '닫기',
    ODD: '누구에게 보낼 내용인지 정할 수 없어 아무에게도 보내지 않아요', HEAD_OUT: '이 제목은 반 전체에게 보내지 않아요', FOLD: n => '선생님에게 쓴 줄 ' + n + '줄(보내지 않음)', OPEN: '펼치기', SHUT: '접기', PUT_IN: '넣기',
    NO_LINES: '보낼 줄이 없어요.', REMIND_LOG: '독려 기록', NTH: n => n + '번째', OLD_LOG: n => '그 전에 보낸 독려 ' + n + '번의 기록은 여기서 볼 수 없어요.',
    PICKED: n => n + '명 골랐어요', PICK_ONE: '받는 학생을 한 명 이상 골라 주세요.', CANCEL: '취소', OK: '확인',
    ASK_SEND: who => who + '에게 알림장을 보낼까요?', NO_UNDO: '보낸 알림장은 되돌릴 수 없어요.',
    TEXT_PART: n => '선생님이 쓴 글 · ' + n + '건', OWN_PART: (s, n) => '학생마다 다른 내용 · 학생 ' + s + '명 · ' + n + '건', CLASS_PART: n => '우리 반 모두에게 · ' + n + '건',
    LATE: who => '앱을 설치하지 않은 ' + who + '은 설치한 뒤에 볼 수 있어요.', GO: '보내기', GOING: '보내는 중…', DONE: who => who + '에게 알림장을 보냈어요.',
    LOST: '보냈는지 확인하지 못했어요. [결과 확인]을 눌러 주세요.', STILL_LOST: '아직 확인하지 못했어요. 잠시 뒤 [결과 확인]을 다시 눌러 주세요.',
    ABSENT: '알림장이 가지 않았어요. 다시 보낼 수 있어요.', WAS_SENT: '알림장이 간 것을 확인했어요.',
    ALREADY: n => '이미 보냈거나 목록에서 뺀 쪽지 ' + n + '개가 들어 있어 아무것도 보내지 않고 목록을 다시 읽었어요.',
    CHANGED_ROWS: '그사이 출결 서류 제출 상태가 바뀌어 아무것도 보내지 않고 목록을 다시 읽었어요.', CHANGED_CLASS: '그사이 학생 명단이 바뀌어 아무것도 보내지 않고 목록을 다시 읽었어요.',
    DAILY: '오늘 보낼 수 있는 알림장 횟수를 모두 썼어요. 내일 다시 보낼 수 있어요.', TOO_LONG: '알림장이 너무 길어요. 몇 가지를 빼고 나누어 보내 주세요.', REFUSED: '알림장을 보내지 못했어요. 아무것도 보내지 않았어요.',
    UPDATE: '이 버전에서는 알림장을 보낼 수 없어요. Teacher Manager를 새 버전으로 업데이트해 주세요.',
    DRAFT_FAILED: '이 컴퓨터에 보내기 기록을 남기지 못해 알림장을 보내지 않았어요. 다시 눌러 주세요.',
    DRAFT_UNREADABLE: '이 컴퓨터에 저장된 알림장 초안을 읽지 못해 지금은 보낼 수 없어요.', DRAFT_STALE: '다른 창에서 이 알림장을 고쳤어요. ↻를 눌러 다시 읽어 주세요.',
    READING: '읽는 중…', READ_FIRST: '보낼 내용을 읽는 중이에요.', NOTES_FAIL: '이 컴퓨터의 쪽지 안내를 읽지 못했어요. 읽은 뒤에 보낼 수 있으니 ↻를 눌러 주세요.',
    STATE_FAIL: '이미 보낸 내용인지 확인하지 못했어요. 확인한 뒤에 보낼 수 있으니 ↻를 눌러 주세요.', PARTIAL: '출결 기록을 다 읽지 못했어요. 다 읽은 뒤에 보낼 수 있으니 ↻를 눌러 주세요.',
    OLD_SERVER: '서버가 아직 이 알림장을 보낼 준비가 되지 않아 지금은 보낼 수 없어요.',
    NO_STUDENTS: '학생·학부모 명단에 재적 학생이 없어 보낼 사람이 없어요. 기본 설정의 「담임학급 학생·학부모 명단」에 학생을 넣으면 보낼 수 있어요.',
    NO_READER: '받는 사람에서 학생이나 학부모를 골라 주세요.', NOTHING: '보낼 내용을 먼저 골라 주세요.', SEND_OFF: '보낼 내용이 없어요.',
    SKIP: '목록에서 빼기', SKIP_ASK: '목록에서 뺄 쪽지를 골라 주세요.', SKIP_NOTE: '뺀 안내는 다른 컴퓨터와 휴대폰의 목록에서도 사라지고, 되돌릴 수 없어요. 쪽지는 그대로 남아 있어요.',
    SKIP_NONE: '목록에서 뺄 쪽지가 없어요.', SKIPPING: '빼는 중…', SKIPPED: n => '쪽지 ' + n + '개를 목록에서 뺐어요.', SKIP_LOST: '목록에서 뺐는지 확인하지 못했어요. ↻를 눌러 확인해 주세요.',
    OPEN_SHEET: '월별 출결 현황 기록 시트 열기',
    SENT_N: n => '보낸 것 ' + n + '건', SENT_NONE: '아직 보낸 알림장이 없어요.', SENT_FAIL: '보낸 알림장을 읽지 못했어요. ↻를 눌러 다시 읽어 주세요.', VIEW_FAIL: '보낸 알림장을 읽지 못했어요. 창을 닫고 다시 열어 주세요.', SENT_PAGES: '보낸 알림장 쪽', AND_MORE: n => '외 ' + n + '건',
    READ: '읽음', NOT_READ: '아직 안 읽음', NOT_INSTALLED: '앱을 설치하지 않음', NOT_TO: '—', SENT_VIEW: '보낸 내용 보기', SENT_AT: '보낸 때', OPENED_BY: '읽은 사람', RECEIVERS: n => '받는 사람 ' + n + '명', CONTENTS: n => '보낸 내용 ' + n + '건',
    NAME: '이름', GONE_STUDENT: '지금 명단에 없는 학생', BOLD: '굵게', UNDER: '밑줄', CLEAR: '서식 지우기', LOOK: '글자 모양', COLOUR: name => '글자색 ' + name,
    COLOURS: [['ink', '검정'], ['red', '빨강'], ['blue', '파랑'], ['sub', '회색']],
    AI: { AI_SERVER_OFF: '지금은 AI로 쓸 수 없어요.', AI_DAILY_LIMIT: '오늘 쓸 수 있는 AI 글쓰기 횟수를 모두 썼어요.', AI_BAD_ANSWER: 'AI의 답을 읽지 못했어요. 다시 눌러 주세요.', NONE: 'AI가 답하지 않았어요. 잠시 뒤 다시 눌러 주세요.' }
  };
  const ROLE_NAME = { student: T.STUDENTS, guardian: T.PARENTS };
  const rolesText = roles => ROLES.filter(role => roles.includes(role)).map(role => ROLE_NAME[role]).join('·');
  const people = counts => [counts.students ? T.STUDENTS + ' ' + counts.students + '명' : '', counts.guardians ? T.PARENTS + ' ' + counts.guardians + '명' : ''].filter(Boolean);

  /* ---------- the DOM of one editable line (painted by hand, so typing and the toolbar agree) ---------- */
  function paint(el, runs) {
    el.textContent = '';
    runs.forEach(r => {
      const s = document.createElement('span');
      s.textContent = r.t;
      s.className = ['fn-r', r.b ? 'fn-b' : '', r.u ? 'fn-u' : '', r.c ? 'fn-c-' + r.c : ''].filter(Boolean).join(' ');
      if (r.b) s.dataset.b = '1';
      if (r.u) s.dataset.u = '1';
      if (r.c) s.dataset.c = r.c;
      el.appendChild(s);
    });
  }
  function readRuns(el) {
    const out = [];
    el.childNodes.forEach(node => {
      const t = (node.textContent || '').replace(/[\r\n]+/g, ' ');
      if (!t) return;
      const d = node.nodeType === 1 ? node.dataset : {};
      out.push({ t, ...(d.b ? { b: true } : {}), ...(d.u ? { u: true } : {}), ...(d.c ? { c: d.c } : {}) });
    });
    return tidy(out);
  }
  function offsets(el, range) {
    const pre = document.createRange();
    pre.selectNodeContents(el); pre.setEnd(range.startContainer, range.startOffset);
    const a = pre.toString().length;
    return [a, a + range.toString().length];
  }
  function selectLetters(el, a, b) {
    const range = document.createRange();
    let at = 0, set = 0;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const end = at + node.length;
      if (!set && a <= end) { range.setStart(node, a - at); set = 1; }
      if (set === 1 && b <= end) { range.setEnd(node, b - at); set = 2; break; }
      at = end;
    }
    if (set === 2) { const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); }
  }

  // kit: what the frame lends (attendance.js): html, the hooks, its small parts and the 쪽지 안내 module (shared/notice-card.js).
  function make(kit) {
    const TS = window.TMWire.sort;
    const { html, useState, useEffect, useLayoutEffect, useRef, Btn, Chip, MoreMenu, Pager, Foot, CancelBtn, NoticeSlot, DlgNotice, AiMark, NC, atLong, hint } = kit;
    const ICON = {
      x: 'M18 6 6 18M6 6l12 12', undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3', chev: 'm9 6 6 6-6 6',
      users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75'
    };
    const Icon = p => html`<svg class=${p.cls || null} viewBox="0 0 24 24" aria-hidden="true"><path d=${ICON[p.name]} /></svg>`;

    /* ---------- the one store of the window: it outlives a change of screen ---------- */
    const F = { state: 'none', reading: false, D: null, year: 0, supported: false, partial: false, items: [], kept: [], who: { student: true, guardian: true }, marks: {}, rowOff: {}, parts: new Map(), remind: new Map(), rows: new Map(),
      roles: { student: true, guardian: true }, making: 0, busy: 0, notesBad: false, pending: null, asked: false, sending: false, checking: false, rev: 0, draft: 'none', fail: '', typing: '', ai: { busy: false, error: '' }, fresh: '', sent: null, page: 0 };
    const subs = new Set(), bump = () => subs.forEach(fn => fn());
    function useStore() {
      const [, tick] = useState(0);
      useEffect(() => { const fn = () => tick(n => n + 1); subs.add(fn); return () => subs.delete(fn); }, []);
      return F;
    }
    let seq = 0, raw = null, again = false, saveTimer = 0, saving = Promise.resolve(), io = null;
    let frame = null;   // the window as it was drawn last (ctx): whether the year is being read again right now
    // What is on the page is not the newest any more: the year, the notes or what already went out is being read again.
    const behind = () => F.reading || !frame || frame.S.reading || !frame.D || frame.D.raw !== raw;
    // The message of a press that also closes its dialog belongs to the page under it.
    const say = (ctx, why) => { ctx.closeDialogNow(); ctx.set({ notice: why }); ctx.announce(why.text); };

    /* ---------- the draft on this PC ---------- */
    // kept: what the teacher did to notes this PC could not read just now; it is not lost with them.
    const draftBody = () => ({ v: C.DRAFT_V, year: F.year, items: [...C.slim(F.items), ...F.kept], marks: F.marks, rowOff: F.rowOff, pending: F.pending });
    function save() {
      clearTimeout(saveTimer); saveTimer = 0;
      if (!io || F.draft !== 'none') return Promise.resolve({ saved: false, why: F.draft });
      saving = saving.then(async () => {
        const out = await Promise.resolve(io.familyDraftWrite(draftBody(), F.rev)).catch(() => ({ saved: false, why: 'failed' }));
        if (out && out.saved) F.rev = out.rev;
        else if (out && (out.why === 'stale' || out.why === 'unreadable')) { F.draft = out.why; bump(); }
        return out || { saved: false, why: 'failed' };
      });
      return saving;
    }
    const changed = () => { clearTimeout(saveTimer); saveTimer = setTimeout(save, 500); bump(); };
    window.addEventListener('pagehide', () => { if (saveTimer) save(); });

    /* ---------- reading ---------- */
    const call = async (ctx, name, body) => { const reply = await ctx.call(R + name, { year: F.year, ...body }); return reply && typeof reply === 'object' ? reply : { status: 0, unknown: true }; };
    const good = reply => reply.status === 200 && !!reply.body && typeof reply.body === 'object' && !reply.body.error;
    // local: what this PC's own older record says of the note (the Google Chat 알림장): the class part a reader, a student's
    // own part, and whether the record can be read at all.
    // unread: the notes nothing could be read of; they count with the ones the PC could not read. A note that lost a piece on
    // the way (here, or already in the 요약정리 it comes from: n.broken) keeps how many (R2-03).
    function notesOf(daily, D) {
      let unread = 0;
      const list = v => (Array.isArray(v) ? v : []), str = v => (typeof v === 'string' ? v.trim() : ''), state = v => str(v && v.state), one = new Map();
      list(daily.notes).forEach(n => {
        if (!n || typeof n !== 'object') { unread += 1; return; }
        const key = str(n.key), serverKey = /^[A-Za-z0-9_-]{8,64}$/.test(str(n.server_key)) ? str(n.server_key) : key.slice(0, 32), { items, broken } = NC.ncItemsOf(n.items), was = one.get(serverKey), own = n.personal || {};
        if (!items.length || serverKey.length < 8) { unread += 1; return; }
        const local = { student: state(n.students), guardian: state(n.parents), blocked: own.blocked === true || state(n.students) === 'blocked' || state(n.parents) === 'blocked', people: Object.entries(own.students || {}).map(([sid, v]) => [sid, state(v)]) };
        // One note saved twice on this PC is one note: the newer text, with what either record knows.
        one.set(serverKey, { keys: [...(was ? was.keys : []), key], serverKey, title: '', subject: str(n.title), headline: NC.ncHeadlineOf(n.headline), items, broken: broken + (Number(n.broken) || 0), local: [...(was ? was.local : []), local] });
      });
      return { notes: NC.ncMarkNames({ notes: [...one.values()] }, D).notes, unread };
    }
    // What of the notes already went out: from the server, and where it knows nothing, what this PC's own older record says
    // (sent or taken off the old 알림장 list here before the server was told). A send whose result was never known, and
    // every part of a note whose record cannot be read, is held: not offered, and not called sent.
    async function partsOf(ctx, notes) {
      const parts = new Map();
      for (let at = 0; at < notes.length; at += 100) {
        const keys = notes.slice(at, at + 100).map(n => n.serverKey), reply = await call(ctx, 'note-status', { noteKeys: keys }), got = good(reply) && C.statusOf(reply.body, F.year, keys);
        if (!got) return null;
        got.forEach((known, key) => parts.set(key, known));
      }
      notes.forEach(n => n.local.forEach(own => {
        const known = parts.get(n.serverKey), tell = (part, st) => { const is = { skip: { at: '', skip: true }, sent: { at: '-' }, sending: { held: true }, unknown: { held: true } }[st]; if (is && !known.parts[part]) known.parts[part] = is; };
        if (own.blocked) known.held = true;
        ROLES.forEach(role => tell('class:' + role, own[role]));
        own.people.forEach(([sid, st]) => tell(sid + ':student', st));
      }));
      return parts;
    }
    const missing = r => !r.deletedAt && (r.reportStatus === '미제출' || r.attachmentStatus === '미제출');
    // A note with nothing left to send is closed in this PC's own record too, so daily_notices stops reading it on later
    // days (this PC only; the server knows it already).
    const closed = new Set();
    function close(notes) {
      notes.forEach(note => {
        const known = F.parts.get(note.serverKey), item = F.items.find(x => x.noteKey === note.serverKey);
        if (!known || closed.has(note.serverKey)) return;
        if (known.skippedAt) { closed.add(note.serverKey); note.keys.forEach(key => ['students', 'parents'].forEach(reader => Promise.resolve(io.noticeSkip(key, reader)).catch(() => {}))); return; }
        const all = item && known.noticeId ? C.units({ ...F, roles: { student: true, guardian: true }, marks: {}, items: [item] }) : [];
        if (!all.length || !all.every(u => !u.left.length && Object.keys(u.sent).length)) return;
        closed.add(note.serverKey);
        ['students', 'parents'].forEach(reader => Promise.resolve(io.noticeFinish(note.keys, reader, known.noticeId, 'server')).catch(() => {}));
      });
    }
    // 「보낼 내용을 읽는 중」 ends with the read it speaks of.
    const heard = () => { const S = frame && frame.S, is = x => !!x && x.text === T.READ_FIRST; if (S && (is(S.notice) || is(S.dlgNotice))) frame.set({ ...(is(S.notice) ? { notice: null } : {}), ...(is(S.dlgNotice) ? { dlgNotice: null } : {}) }); };
    async function load(ctx) {
      io = ctx.opts;
      if (F.sending) { again = true; return; }
      const mine = ++seq, D = ctx.D, first = !F.D || F.year !== D.year || F.draft !== 'none';
      raw = D.raw;
      F.reading = true;
      if (!F.D) F.state = 'reading';
      bump();
      if (!first) await save();
      const [daily, file] = await Promise.all([Promise.resolve(io.dailyNotices(today())).catch(() => null), first ? Promise.resolve(io.familyDraftRead()).catch(() => ({ state: 'unreadable' })) : null]);
      if (mine !== seq) return;
      const students = D.students.filter(s => s.status === '재적'), supported = (D.raw.features || []).includes('parent-notice'), bad = !daily || daily.failed === true;
      F.year = D.year;
      const { notes, unread } = bad ? { notes: [], unread: 0 } : notesOf(daily, D), busy = bad ? 0 : (Number(daily.busy) || 0) + unread, rows = (D.raw.attendance || []).filter(missing);
      let parts = new Map();
      if (supported && notes.length) parts = await partsOf(ctx, notes);
      if (mine !== seq) return;
      if (F.sending) { again = true; return; }
      const fail = bad ? T.NOTES_FAIL : !parts ? T.STATE_FAIL : '';
      if (fail && F.state === 'ok' && !first) { Object.assign(F, { reading: false, fail }); bump(); heard(); return; }   // the last list stays, and nothing is sent from it
      const saved = first ? (file && file.state === 'saved' && file.draft && file.draft.year === D.year ? file.draft : null) : draftBody();
      if (first) {
        F.draft = file && file.state === 'unreadable' ? 'unreadable' : 'none';
        F.rev = file && file.state === 'saved' && file.draft ? Number(file.draft.rev) || 0 : 0;
        F.pending = saved && saved.pending && saved.pending.requestId ? saved.pending : null;
      }
      const day = today(), marks = {}, off = {};
      // This PC's marks carry a send over the time until the server's own state was read: today's, and older ones only
      // while that state could not be read.
      Object.entries((saved && saved.marks) || {}).forEach(([key, at]) => { const now = Object.fromEntries(Object.entries(at || {}).filter(([, iso]) => dayOf(iso) === day || (fail && !key.startsWith('remind|')))); if (Object.keys(now).length) marks[key] = now; });
      Object.entries((saved && saved.rowOff) || {}).forEach(([sid, why]) => { if (why === 'user' || why === day) off[sid] = why; });
      // 독려: who was already told of which day today, by the rows themselves and by what this PC just sent.
      const remind = C.remindedOn(rows, day), here = new Set(students.map(s => s.id));
      remind.forEach((got, id) => Object.entries(marks['remind|' + id] || {}).forEach(([role, at]) => { got[role] = got[role] || at; }));
      const fresh = [C.remindItem({ students, attendance: rows }, remind), ...notes.map(C.noteItem)].filter(Boolean), part = !bad && (busy > 0 || Number(daily.making) > 0);
      F.kept = bad || part ? C.keep(saved, fresh) : [];
      F.items = C.merge(fresh, saved).map(C.withAudience).map(item => {
        if (!item.aud || !item.aud.ids) return item;
        // A picked student who left the class is no reader any more; with nobody left the teacher chooses again.
        const ids = item.aud.ids.filter(id => here.has(id));
        return ids.length === item.aud.ids.length ? item : { ...item, aud: ids.length ? { ...item.aud, ids } : { ...item.aud, ids: null, ask: ['-'] }, checked: ids.length ? item.checked : false };
      });
      const sw = daily && daily.switches;
      Object.assign(F, { D: { students, byId: D.byId, links: D.links, glinks: D.glinks }, supported, partial: D.raw.complete === false, parts: parts || new Map(), remind, marks, rowOff: off, fail, notesBad: bad,
        rows: new Map(students.map(s => [s.id, rows.filter(r => r.studentId === s.id)])), roles: { student: !sw || sw.students !== false, guardian: !sw || sw.parents !== false }, making: bad ? 0 : Number(daily.making) || 0, busy, state: 'ok', reading: false });
      // A text that everyone got leaves 「쓴 글」 the next day (보낸 알림장 has it).
      const over = new Set(C.units(F).filter(u => u.kind === 'text' && Object.keys(u.sent).length && !u.left.length && dayOf(u.at) !== day).map(u => u.key));
      if (over.size) F.items = F.items.filter(item => !over.has(item.id));
      bump();
      heard();
      if (!fail) close(notes);
      if (first && F.pending) check(ctx, true);
      if (again) { again = false; load(ctx); }
    }
    // The menu is always on screen, so it keeps the store in step with the frame's year read; its count is the notes with
    // an 안내 that has not gone out yet.
    function useFamily(ctx, on) {
      useStore();
      frame = ctx;
      const D = on ? ctx.D : null;
      useEffect(() => { if (D && D.raw !== raw) load(ctx); }, [D]);
      if (!on || F.state !== 'ok') return 0;
      return new Set(C.units(F).filter(u => u.item.src === 'note' && u.left.length).map(u => u.item.id)).size;
    }

    /* ---------- what is on the page ---------- */
    const linesOf = u => u.item.lines.filter(l => l.k !== 'sec' && (u.sid ? (l.sids || []).includes(u.sid) : !(l.sids || []).length));
    const isLocked = u => !!F.pending && (!Array.isArray(F.pending.used) || F.pending.used.some(x => x.key === u.key));
    const isDone = u => !u.left.length && Object.keys(u.sent).length > 0;
    function shownUnits() {
      const day = today();
      return C.units(F).filter(u => {
        if (u.kind === 'text' || u.left.length || u.held.length || isLocked(u)) return true;
        if (Object.keys(u.sent).length) return dayOf(u.at) === day;
        // Nothing of it goes out now: a class note stays to be opened (its lines are the teachers' own or were taken out),
        // a student's chip only when the teacher took its lines out.
        return u.kind === 'class' ? ROLES.some(role => F.roles[role]) : linesOf(u).some(l => !l.teacher && !l.odd && l.out);
      });
    }
    const takenOut = u => !!u.sid && !isDone(u) && ((u.item.off || []).includes(u.sid) || (!u.left.length && !u.held.length));
    const isOn = u => (u.sid ? !F.rowOff[u.sid] && !takenOut(u) : u.item.checked);
    const canTick = u => u.left.length > 0 && !isLocked(u);
    const nameOf = sid => { const s = F.D.byId.get(sid); return s ? s.label : T.GONE_STUDENT; };
    const papersOf = u => [...new Set((u.left.length ? u.left : ROLES).flatMap(role => C.papersFor(u.item, u.sid, role, true).rowIds))];
    const titleOfUnit = u => (u.item.src === 'remind' ? T.PAPERS(papersOf(u).length) : u.item.aud ? C.textTitle(u.item) : u.sid && u.item.plainTitle ? C.sentTitle(u.item, u.sid) : u.item.title);
    // Who reads a part: 「우리 반 학생」, 「5번 정하은 학부모」, 「3번 박지호 외 2명 학생·학부모」.
    const groupText = ids => (!ids ? '우리 반' : nameOf(ids[0]) + (ids.length > 1 ? ' 외 ' + (ids.length - 1) + '명' : ''));
    const readersOf = (ids, roles) => groupText(ids) + ' ' + rolesText(roles);
    const stateChip = list => {
      if (!list.length) return null;
      if (list.some(isLocked)) return F.sending ? null : { tone: 'muted', text: T.WAITING };
      const held = ROLES.filter(role => list.some(u => u.held.includes(role)));
      if (held.length) return { tone: 'muted', text: T.HELD(held.length === 1 ? ROLE_NAME[held[0]] : ''), why: T.HELD_WHY };
      if (list.every(isDone)) { const roles = ROLES.filter(role => list.every(u => u.sent[role])), all = list.every(u => ROLES.every(role => !u.wants[role] || u.sent[role])); return { tone: 'ok', text: all || roles.length !== 1 ? T.SENT : T.SENT_TO(ROLE_NAME[roles[0]]) }; }
      if (list.some(u => u.item.broken && !isDone(u))) return { tone: 'warn', text: T.PARTLY, why: T.PARTLY_WHY };
      if (list.some(toLook)) return { tone: 'warn', text: T.NAMED, why: T.NAMED_WHY };
      const roles = list.map(u => Object.keys(u.sent).sort().join()), one = roles[0];
      return one && !one.includes(',') && roles.every(x => x === one) ? { tone: 'ok', text: T.SENT_TO(ROLE_NAME[one]) } : null;
    };
    // A note that names somebody: its part for the class waits until the teacher has looked at it and ticks it.
    const toLook = u => u.kind === 'class' && !!u.item.person && !u.item.checked && canTick(u);
    const planNow = list => C.plan(F, list.filter(u => isOn(u) && canTick(u)).map(u => ({ unit: u, roles: u.left.filter(role => F.who[role]) })));
    const installed = (map, sid) => { const row = map && map.get(sid); return !!row && (!!row.installedAt || row.push === true); };
    const isIn = (role, sid) => installed(role === 'student' ? F.D.links : F.D.glinks, sid);

    const setItem = (id, patch) => { F.items = F.items.map(item => (item.id === id ? { ...item, ...(typeof patch === 'function' ? patch(item) : patch) } : item)); changed(); };
    const setLine = (id, lineId, patch) => setItem(id, item => ({ lines: item.lines.map(l => (l.id === lineId ? { ...l, ...patch } : l)) }));
    // ✕ of a chip takes that student's part out; ↺ puts it back, with the lines that were taken out in the popup when
    // none of them were left.
    const flip = u => {
      const off = u.item.off || [];
      if (!takenOut(u)) { setItem(u.item.id, { off: [...off, u.sid] }); return; }
      const mine = new Set(u.left.length ? [] : linesOf(u).filter(l => l.out && !l.teacher).map(l => l.id));
      setItem(u.item.id, item => ({ off: off.filter(x => x !== u.sid), lines: item.lines.map(l => (mine.has(l.id) ? { ...l, out: false } : l)) }));
    };
    const setRow = (sids, on) => { const next = { ...F.rowOff }; sids.forEach(sid => { if (on) delete next[sid]; else next[sid] = 'user'; }); F.rowOff = next; changed(); };

    /* ---------- sending ---------- */
    function whyNot(ctx, list, plan) {
      const ro = ctx.roWhy();
      if (ro) return ro;
      if (F.state !== 'ok' || F.sending || behind()) return { text: F.sending ? T.GOING : T.READ_FIRST, tone: 'muted' };
      // These stand on the page already, so a press only says them once more in passing (the toast).
      if (!F.supported) return hint(T.OLD_SERVER);
      if (F.draft !== 'none') return hint(F.draft === 'stale' ? T.DRAFT_STALE : T.DRAFT_UNREADABLE);
      if (F.partial) return hint(T.PARTIAL);
      if (F.fail) return hint(F.fail);
      if (!F.D.students.length || plan.nobody) return hint(T.NO_STUDENTS);
      if (!ROLES.some(role => F.who[role])) return hint(T.NO_READER);
      if (plan.empty) return hint(list.some(canTick) ? T.NOTHING : T.SEND_OFF);
      if (plan.tooLong) return { text: T.TOO_LONG };
      return null;
    }
    // What a send that went out leaves on the page: its parts are marked as sent and their ticks go off. Without `used` (a
    // send of an older app, whose draft did not say what was in it) every tick goes off, and the texts stay for the teacher.
    function settle(used, at) {
      const day = today(), marks = { ...F.marks }, off = { ...F.rowOff }, keys = new Map((used || []).map(x => [x.key, x.roles]));
      const mark = (key, roles) => { marks[key] = { ...(marks[key] || {}), ...Object.fromEntries(roles.map(role => [role, at])) }; };
      (used || []).forEach(x => ROLES.forEach(role => ((x.rows && x.rows[role]) || []).forEach(id => mark('remind|' + id, [role]))));
      C.units(F).filter(u => !used || keys.has(u.key)).forEach(u => {
        if (used && u.item.src === 'note') mark(u.key, keys.get(u.key));
        if (u.sid) off[u.sid] = day;
      });
      F.items = F.items.map(item => {
        if (!used) return { ...item, checked: false };
        if (item.aud && keys.has(item.id)) return { ...item, checked: false, sent: { ...item.sent, ...Object.fromEntries(keys.get(item.id).map(role => [role, at])) } };
        return keys.has(item.id + '|class') ? { ...item, checked: false } : item;
      });
      Object.assign(F, { marks, rowOff: off, pending: null, asked: false, sent: null, page: 0 });
    }
    let guard = false;
    async function send(ctx, plan) {
      if (guard || F.pending || F.sending) return;   // one press, one request: a second press comes before the next paint
      const late = () => ctx.set({ dialogBusy: false, dlgNotice: { text: T.READ_FIRST, tone: 'muted' } });
      // What is confirmed is what is on the page now, and the page stands on the newest reads.
      if (behind() || !same(planNow(shownUnits()), plan)) { late(); bump(); return; }
      guard = true;
      try {
        F.sending = true;
        F.asked = false;
        F.pending = { requestId: uuid(), at: new Date().toISOString(), used: plan.used };
        ctx.set({ dialogBusy: true, dlgNotice: null, notice: null });   // what was said of an earlier send is over
        bump();
        const wrote = await save();
        if (!wrote || !wrote.saved) { F.sending = false; F.pending = null; bump(); ctx.set({ dialogBusy: false, dlgNotice: { text: F.draft === 'stale' ? T.DRAFT_STALE : F.draft === 'unreadable' ? T.DRAFT_UNREADABLE : T.DRAFT_FAILED } }); return; }
        // Right before it leaves: a read that began meanwhile may know better. Nothing was sent yet.
        if (behind()) { F.sending = false; F.pending = null; changed(); late(); return; }
        const reply = await call(ctx, 'send', { v: plan.v, requestId: F.pending.requestId, title: plan.title, common: plan.common, perStudent: plan.perStudent, recipients: plan.recipients, names: plan.names });
        const body = reply.body && typeof reply.body === 'object' ? reply.body : {}, code = String(body.error || '');
        F.sending = false;
        if (good(reply) && body.state === 'sent') {
          settle(plan.used, body.createdAt || new Date().toISOString());
          await save();
          ctx.closeDialogNow();
          ctx.set({ notice: null });
          ctx.toast(T.DONE(people(body.counts || plan.counts).join(' · ')));
          ctx.read();
        } else if (reply.status >= 400 && reply.status < 500 && reply.status !== 408 && !reply.unknown) {
          // The server said no and stored nothing: this request id is over.
          F.pending = null;
          changed();
          const reread = { FAMILY_NOTE_ALREADY_SENT: T.ALREADY((body.noteKeys || []).length || 1), FAMILY_REMIND_CHANGED: T.CHANGED_ROWS, PREVIEW_CHANGED: T.CHANGED_CLASS }[code];
          const tooLong = reply.status === 413 || (code === 'FAMILY_NOTICE_INVALID' && /^(too-|items$)/.test(String(body.why)));
          say(ctx, reread ? { text: reread } : reply.status === 401 ? ctx.sessionWhy() : { text: code === 'FAMILY_NOTICE_DAILY_LIMIT' ? T.DAILY : code === 'FAMILY_NOTICE_UPDATE' ? T.UPDATE : tooLong ? T.TOO_LONG : T.REFUSED });
          if (reread) ctx.read();
        } else ctx.closeDialogNow();   // whether it went out is not known: the page says so and locks what was in it
        bump();
      } finally { guard = false; F.sending = false; if (again) { again = false; load(frame || ctx); } }
    }
    // Looks a send up whose answer did not come. The server closes it in the same step when it is not there: it can not
    // arrive any more, and only then is what was in it free again.
    async function check(ctx, quiet) {
      if (F.checking || !F.pending || F.sending) return;
      F.checking = true; bump();
      const pending = F.pending, reply = await call(ctx, 'status', { requestId: pending.requestId, close: true });
      F.checking = false;
      if (F.pending !== pending) { bump(); return; }
      if (good(reply) && reply.body.state === 'sent') {
        settle(Array.isArray(pending.used) ? pending.used : null, reply.body.createdAt || pending.at);
        await save();
        bump();
        ctx.set({ notice: null });
        ctx.toast(T.WAS_SENT);
        ctx.read();
      } else if (good(reply) && reply.body.state === 'absent' && reply.body.closed === true) {
        F.pending = null;
        changed();
        ctx.explain({ text: T.ABSENT, tone: 'muted' });
      } else { F.asked = !quiet; bump(); if (!quiet) ctx.announce(T.STILL_LOST); }
    }

    /* ---------- small parts of the page ---------- */
    // The preview beside the pointer: 0.3 s after it comes to rest on a title, under it, or above when there is no room.
    let bubbleTimer = 0, setBubble = () => {};
    const hush = () => { clearTimeout(bubbleTimer); setBubble(null); };
    const hover = u => ({
      onMouseEnter: ev => { const box = ev.currentTarget.getBoundingClientRect(); clearTimeout(bubbleTimer); bubbleTimer = setTimeout(() => setBubble({ u, box }), 300); },
      onMouseLeave: hush
    });
    const gistOf = u => C.sentSummary(u.item, u.sid, u.left.length === 1 ? u.left : ROLES);
    const saidOf = u => [...(gistOf(u) ? [{ sec: gistOf(u) }] : []), ...C.blocksFor(u.item, u.sid, u.left.length === 1 ? u.left[0] : '').map(b => (b.k === 'sec' ? { sec: b.t } : { runs: b.k === 'table' ? [{ t: b.rows.map(r => r.filter(Boolean).join(' ')).join(' / ') }] : b.runs }))];
    const countOf = rem => Number(rem.sentCount) || (rem.state === '보냄' ? 1 : 0);
    const remindSaid = u => {
      const rems = (F.rows.get(u.sid) || []).map(r => r.reminder || {}), n = Math.max(0, ...rems.map(countOf)), last = rems.map(r => r.lastSentAt || (r.state === '보냄' ? r.sentAt : '') || '').sort().pop();
      return n ? T.REMINDED(n, last ? atLong(last).split(' ')[0] : '') : T.FIRST_REMIND;
    };
    function Bubble() {
      const [at, setAt] = useState(null), box = useRef(null);
      useEffect(() => { setBubble = setAt; return () => { setBubble = () => {}; clearTimeout(bubbleTimer); }; }, []);
      useLayoutEffect(() => {
        const el = box.current;
        if (!at || !el) return;
        const b = at.box, r = el.getBoundingClientRect(), under = b.bottom + 6 + r.height <= window.innerHeight - 8;
        el.style.left = Math.round(Math.max(8, Math.min(b.left, window.innerWidth - r.width - 8))) + 'px';
        el.style.top = Math.round(under ? b.bottom + 6 : Math.max(8, b.top - 6 - r.height)) + 'px';
      }, [at]);
      if (!at) return null;
      const u = at.u, lines = saidOf(u);
      return html`<div class="pn-bub" ref=${box} role="tooltip"><b class="pn-bt">${u.item.src === 'remind' ? T.REMIND : titleOfUnit(u)}</b>
        ${u.item.src === 'remind' ? html`<span class="pn-bs">${remindSaid(u)}</span>` : null}
        <div class="pn-bl">${lines.length ? lines.slice(0, 8).map((l, i) => (l.sec ? html`<p key=${i} class="pn-g0"><b>${l.sec}</b></p>` : html`<p key=${i}>· ${l.runs.map(r => html`<span class=${[r.b ? 'fn-b' : '', r.u ? 'fn-u' : '', r.c ? 'fn-c-' + r.c : ''].filter(Boolean).join(' ') || null}>${r.t}</span>`)}</p>`)) : html`<p class="pn-g0">${T.NO_LINES}</p>`}</div></div>`;
    }
    function Ix(p) {
      const out = takenOut(p.u), name = out ? T.PUT_BACK : T.TAKE_OUT;
      return html`<button type="button" class="pn-ix" title=${name} aria-label=${titleOfUnit(p.u) + ' ' + name} onClick=${() => { hush(); flip(p.u); }}><${Icon} name=${out ? 'undo' : 'x'} /></button>`;
    }
    const canFlip = u => canTick(u) || (takenOut(u) && !isLocked(u));
    const openUnit = (ctx, u) => { hush(); ctx.openDialog({ kind: 'pn-view', key: u.key }); };
    // One student's chips on one line: as many as fit whole, the last one that shows may be cut with …, the rest behind 「+n」.
    function Chips(p) {
      const list = p.list, box = useRef(null), [show, setShow] = useState({ n: 99, tight: false }), [room, setRoom] = useState(0);
      const names = list.map(u => titleOfUnit(u) + (canFlip(u) ? '.' : '')).join('|');
      useLayoutEffect(() => {
        const look = new ResizeObserver(() => setRoom(Math.round(box.current ? box.current.clientWidth : 0)));
        look.observe(box.current);
        return () => look.disconnect();
      }, []);
      useLayoutEffect(() => { setShow({ n: 99, tight: false }); }, [names, room]);
      useLayoutEffect(() => {
        if (show.n !== 99 || !box.current) return;
        const wide = box.current.clientWidth, sizes = [...box.current.querySelectorAll('.pn-ch')].map(el => el.getBoundingClientRect().width), gap = 5, plus = 42;
        const sum = k => sizes.slice(0, k).reduce((a, w) => a + w, 0) + gap * Math.max(0, k - 1);
        if (sum(sizes.length) <= wide) { setShow({ n: sizes.length, tight: false }); return; }
        let k = sizes.length - 1;
        while (k > 0 && sum(k) + gap + plus > wide) k -= 1;
        // One more, cut with …, when a readable piece of it fits.
        const rest = k + 1 < sizes.length ? gap + plus : 0;
        if (!k || wide - sum(k) - gap - rest >= 84) setShow({ n: k + 1, tight: true }); else setShow({ n: k, tight: false });
      }, [show, names, room]);
      const seen = list.slice(0, show.n), hidden = list.length - seen.length;
      return html`<span class="pn-chs" ref=${box}>${seen.map((u, i) => html`<span key=${u.key} class=${'pn-ch' + (takenOut(u) ? ' pn-o' : '') + (show.tight && i === seen.length - 1 ? ' pn-cut' : '')}>
          <button type="button" class="pn-ct" aria-haspopup="dialog" ...${hover(u)} onClick=${() => openUnit(p.ctx, u)}>${titleOfUnit(u)}</button>${canFlip(u) ? html`<${Ix} u=${u} />` : null}</span>`)}
        ${hidden ? html`<button type="button" class="pn-more-b" aria-haspopup="dialog" aria-label=${T.MORE_LABEL(hidden)} title=${T.MORE_LABEL(hidden)} onClick=${ev => p.more(ev.currentTarget, list[0].sid)}>${T.MORE(hidden)}</button>` : null}</span>`;
    }
    // Everything of one student, opened from 「+n」.
    function MorePop(p) {
      const box = useRef(null), at = p.at, list = p.list.filter(u => u.sid === at.sid);
      useLayoutEffect(() => {
        const el = box.current;
        if (!el) return;
        const r = el.getBoundingClientRect(), b = at.box;
        el.style.left = Math.round(Math.max(8, Math.min(b.right - r.width, window.innerWidth - r.width - 8))) + 'px';
        el.style.top = Math.round(b.bottom + 4 + r.height <= window.innerHeight - 8 ? b.bottom + 4 : Math.max(8, b.top - 4 - r.height)) + 'px';
      });
      useEffect(() => {
        const away = ev => { if (box.current && !box.current.contains(ev.target)) p.close(); }, key = ev => { if (ev.key === 'Escape') { ev.stopPropagation(); ev.preventDefault(); p.close(); } };
        // TOUCH-LAYER-01 (TABLET-PC-PAGES-01): a finger that starts to scroll outside closes it too.
        document.addEventListener('mousedown', away, true); document.addEventListener('touchstart', away, true); document.addEventListener('keydown', key, true); window.addEventListener('resize', p.close);
        return () => { document.removeEventListener('mousedown', away, true); document.removeEventListener('touchstart', away, true); document.removeEventListener('keydown', key, true); window.removeEventListener('resize', p.close); };
      }, []);
      if (!list.length) return null;
      return html`<div class="pn-pop" ref=${box} role="dialog" aria-label=${nameOf(at.sid)}>${list.map(u => html`<div key=${u.key} class=${'pn-pr' + (takenOut(u) ? ' pn-o' : '')}>
        <span ...${hover(u)}>${titleOfUnit(u)}</span><button type="button" class="pn-see" onClick=${() => { p.close(); openUnit(p.ctx, u); }}>${T.SEE}</button>${canFlip(u) ? html`<${Ix} u=${u} />` : null}</div>`)}</div>`;
    }
    const Tick = p => html`<input type="checkbox" class=${p.cls || null} aria-label=${p.label} checked=${p.on} disabled=${p.off ? true : null} ref=${el => { if (el) el.indeterminate = !!p.some && !p.on; }} onChange=${ev => p.set(ev.currentTarget.checked)} />`;

    /* ---------- 알림장 만들어 보내기 ---------- */
    function MakeTab(p) {
      const ctx = p.ctx;
      useStore();
      const [more, setMore] = useState(null), target = useRef('');
      if (F.state !== 'ok') return html`<div class="att-card"><p class="att-mempty">${T.READING}</p></div>`;
      const all = shownUnits(), own = all.filter(u => u.kind === 'own'), cls = all.filter(u => u.kind === 'class'), texts = all.filter(u => u.kind === 'text');
      const students = F.D.students, byStudent = students.map(s => ({ s, list: own.filter(u => u.sid === s.id) })).filter(x => x.list.length);
      const plan = planNow(all), why = whyNot(ctx, all, plan), inApp = role => students.filter(s => isIn(role, s.id)).length;
      const rowOn = x => x.list.some(u => canTick(u) && isOn(u)), rowCan = x => x.list.some(canTick);
      // Ticking a row whose every chip was taken out puts them back.
      const tickRow = (x, on) => { if (on && x.list.filter(canTick).every(takenOut)) F.items = F.items.map(item => (item.off ? { ...item, off: item.off.filter(id => id !== x.s.id) } : item)); setRow([x.s.id], on); };
      // A note read in part only, and the class part of one that names somebody, are chosen one by one, never with 「모두 고르기」.
      const sound = u => canTick(u) && !u.item.broken && !(u.kind === 'class' && u.item.person), ownCan = byStudent.filter(x => x.list.some(sound)), clsCan = cls.filter(sound);
      const tickClass = (list, on) => { const ids = new Set(list.map(u => u.item.id)); F.items = F.items.map(item => (ids.has(item.id) ? { ...item, checked: on } : item)); changed(); };
      const tips = [F.busy ? T.BUSY(F.busy) : '', F.making ? T.MAKING(F.making) : '', !F.roles.student && !F.roles.guardian ? T.NOTES_OFF : F.roles.student !== F.roles.guardian ? T.ONLY_ROLE(ROLE_NAME[F.roles.student ? 'student' : 'guardian']) : ''].filter(Boolean).join(' ');
      // Both column menus, and a right click on a row (RIGHT-CLICK-01: the same items, with that row's note ticked).
      const taken = () => { const id = target.current; target.current = ''; return id; };
      const skip = { label: T.SKIP + '…', why: ctx.roWhy() || (!F.supported ? hint(T.OLD_SERVER) : F.fail ? hint(F.fail) : skippable().length ? null : hint(T.SKIP_NONE)), run: () => ctx.openDialog({ kind: 'pn-skip', pick: taken() }) };
      const fromRow = t => { const row = t.closest('[data-pn]'); target.current = row ? row.getAttribute('data-pn') : ''; hush(); return true; };
      const fromDots = ev => { if (ev.target.closest('.att-more')) target.current = ''; };
      const pending = !!F.pending && !F.sending;
      const lost = F.asked ? T.STILL_LOST : T.LOST;
      return html`<div class="att-mtab pn-tab">
        <${NoticeSlot} ctx=${ctx} />
        ${F.draft !== 'none' ? html`<div class="att-notice att-warn" role="status">${F.draft === 'stale' ? T.DRAFT_STALE : T.DRAFT_UNREADABLE}</div>` : null}
        ${F.fail || F.partial ? html`<div class="att-notice att-warn" role="status">${F.fail || T.PARTIAL}</div>` : null}
        ${F.supported ? null : html`<div class="att-notice att-muted" role="status">${T.OLD_SERVER}</div>`}
        ${students.length || F.fail || F.partial ? null : html`<div class="att-notice att-warn" role="status">${T.NO_STUDENTS}</div>`}
        ${pending ? html`<div class="att-notice att-warn pn-lost" role="status" title=${lost}>${lost}</div>` : null}
        <section class="att-card att-mhero">
          <div class="att-mhero-r pn-bar"><h3>${T.WHO}</h3>
            <span class="pn-who">${ROLES.map(role => html`<label key=${role}><input type="checkbox" checked=${F.who[role]} disabled=${pending ? true : null} onChange=${ev => { F.who = { ...F.who, [role]: ev.currentTarget.checked }; bump(); }} />${ROLE_NAME[role] + ' ' + students.length + '명'}</label>`)}</span>
            <span class="pn-inl"><i></i><span class="pn-inls">${ROLES.map(role => html`<${Chip} key=${role} tone=${students.length && inApp(role) === students.length ? 'ok' : 'muted'} title=${T.INSTALLED_TIP}>${T.INSTALLED(ROLE_NAME[role], inApp(role), students.length)}</${Chip}>`)}</span></span>
            <span class="att-nt-pa pn-act"><button type="button" class="att-link" onClick=${() => ctx.setTab('lnk')}>${T.GO_LINKS}</button>
              ${pending ? html`<${Btn} key="check" ctx=${ctx} cls="att-btn" why=${F.checking ? { text: T.CHECKING, tone: 'muted' } : null} onClick=${() => check(ctx)}>${F.checking ? T.CHECKING : T.CHECK}</${Btn}>`
                : html`<${Btn} key="send" ctx=${ctx} cls="att-btn" why=${why} onClick=${() => ctx.openDialog({ kind: 'pn-conf' })}>${T.SEND}</${Btn}>`}</span></div>
          <div class="att-nt-split">
            <div class="att-mcol" data-ctx-more="pn-own"><div class="att-mcol-h"><span class="att-mcol-t"><${Tick} cls="att-nt-all" label=${T.TICK_ALL(T.OWN_COL)} on=${ownCan.length > 0 && ownCan.every(rowOn)} some=${ownCan.some(rowOn)} off=${!ownCan.length} set=${on => setRow(ownCan.map(x => x.s.id), on)} /><h3>${T.OWN_COL}</h3></span>
                <span class="att-mcol-a" onMouseDown=${fromDots}><${MoreMenu} ctx=${ctx} at="pn-own" onAt=${fromRow} label=${T.MENU(T.OWN_COL)} items=${[{ label: T.OPEN_SHEET, run: () => ctx.setTab('rec') }, skip]} /></span></div>
              <div class=${'att-nt-x' + (tips ? ' pn-tip' : '')}></div>
              <div class="att-nt-rows att-mcol-b" onScroll=${hush}>${byStudent.length ? byStudent.map(x => { const chip = stateChip(x.list); return html`<div key=${x.s.id} class="att-nt-row pn-st" data-pn=${x.s.id}>
                <${Tick} label=${x.s.label} on=${rowOn(x)} off=${!rowCan(x)} set=${on => tickRow(x, on)} /><b class="pn-nm" title=${x.s.label}>${x.s.label}</b>
                <${Chips} ctx=${ctx} list=${x.list} more=${(el, sid) => { hush(); setMore({ sid, box: el.getBoundingClientRect() }); }} />${chip ? html`<${Chip} tone=${chip.tone} title=${chip.why || null}>${chip.text}</${Chip}>` : null}</div>`; }) : html`<p class="att-mempty">${T.NO_OWN}</p>`}</div></div>
            <div class="att-mcol" data-ctx-more="pn-class"><div class="att-mcol-h"><span class="att-mcol-t"><${Tick} cls="att-nt-all" label=${T.TICK_ALL(T.CLASS_COL)} on=${clsCan.length > 0 && clsCan.every(isOn)} some=${clsCan.some(isOn)} off=${!clsCan.length} set=${on => tickClass(clsCan, on)} /><h3>${T.CLASS_COL}</h3></span>
                <span class="att-mcol-a" onMouseDown=${fromDots}><${MoreMenu} ctx=${ctx} at="pn-class" onAt=${fromRow} label=${T.MENU(T.CLASS_COL)} items=${[skip]} /></span></div>
              <div class=${'att-nt-x' + (tips ? ' pn-tip' : '')} title=${tips || null}>${tips}</div>
              <div class="att-nt-rows att-mcol-b" onScroll=${hush}>${cls.length ? cls.map(u => { const chip = stateChip([u]), none = !u.left.length && !chip; return html`<div key=${u.key} class=${'att-nt-row' + (none ? ' att-nt-dim' : '')} data-pn=${u.item.id}>
                <${Tick} label=${u.item.title} on=${canTick(u) && isOn(u)} off=${!canTick(u)} set=${on => tickClass([u], on)} />
                <button type="button" class="att-nt-open" aria-haspopup="dialog" ...${hover(u)} onClick=${() => openUnit(ctx, u)}><span class="att-nt-t">${u.item.title}</span>${none ? html`<span class="att-nt-ml">${T.NOTHING_LEFT}</span>` : null}${chip ? html`<${Chip} tone=${chip.tone} title=${chip.why || null}>${chip.text}</${Chip}>` : null}<span class="att-nt-v">${T.SEE}</span></button></div>`; }) : html`<p class="att-mempty">${F.notesBad ? T.NOTES_UNREAD : T.NO_CLASS}</p>`}</div></div>
          </div>
        </section>
        <${Write} ctx=${ctx} texts=${texts} />
        ${more ? html`<${MorePop} key=${more.sid} ctx=${ctx} at=${more} list=${own} close=${() => setMore(null)} />` : null}
        <${Bubble} />
      </div>`;
    }

    /* ---------- 선생님 글 쓰기 and 「쓴 글」 ---------- */
    function put(item) {
      Object.assign(F, { items: [item, ...F.items], typing: '', ai: { busy: false, error: '' }, fresh: item.id });
      changed();
      setTimeout(() => { if (F.fresh === item.id) { F.fresh = ''; bump(); } }, 2000);
    }
    function putOwn(ctx) {
      const typed = F.typing.trim(), item = typed && C.textItem('own', typed, typed.split(/\r?\n/), C.audienceOf(typed, F.D.students));
      if (!item) { ctx.explain(hint(T.ASK_EMPTY)); return; }
      put(item);
    }
    // The AI writes from the teacher's words; who reads it is read from those words too, never from the AI's sentence.
    async function putAi(ctx) {
      const typed = F.typing.trim();
      if (F.ai.busy) return;
      if (!typed) { ctx.explain(hint(T.ASK_EMPTY)); return; }
      const aud = C.audienceOf(typed, F.D.students), some = aud.ids || aud.ask.filter(id => id !== '-'), ids = some.length ? some : null;
      F.ai = { busy: true, error: '' }; bump();
      const reply = await call(ctx, 'ai-draft', { requestId: uuid(), ask: typed.slice(0, 1000), ...(ids ? { studentIds: ids } : {}), ...(aud.student ? {} : { to: 'guardian' }) });
      const lines = good(reply) && Array.isArray(reply.body.lines) ? reply.body.lines.filter(l => typeof l === 'string') : null, item = lines && C.textItem('ai', typed, lines, aud);
      if (item) put(item);
      else { F.ai = { busy: false, error: T.AI[String((reply.body && reply.body.error) || '')] || (reply.status === 200 ? T.AI.AI_BAD_ANSWER : T.AI.NONE) }; bump(); }
    }
    const isUnset = item => !!item.aud && !item.aud.ids && item.aud.ask.length > 0;
    const audText = item => (item.aud.ids ? groupText(item.aud.ids) : isUnset(item) ? T.PICK : T.OUR_CLASS);
    function Write(p) {
      const ctx = p.ctx, texts = p.texts.slice().sort((a, b) => String(b.item.at).localeCompare(String(a.item.at))), busy = F.ai.busy;
      const turn = (item, role) => { const aud = { ...item.aud, [role]: !item.aud[role] }; if (!aud.student && !aud.guardian) ctx.explain(hint(T.ONE_ROLE)); else setItem(item.id, { aud }); };
      return html`<div class="att-card fn-ask">
        <div class="fn-askh"><b>${T.ASK_HEAD}</b><${AiMark} /></div>
        <textarea class="fn-askt" rows="3" placeholder=${T.ASK_HINT} aria-label=${T.ASK_HEAD} value=${F.typing} maxlength="1000" readOnly=${busy} onInput=${ev => { F.typing = ev.currentTarget.value; if (F.ai.error) { F.ai = { busy: false, error: '' }; bump(); } }}></textarea>
        <div class="fn-askf"><span class=${'fn-askm' + (F.ai.error ? ' pn-amber' : '')} role="status">${busy ? T.AI_BUSY : F.ai.error}</span>
          <${Btn} ctx=${ctx} cls="att-btn-tonal" disabled=${busy} onClick=${() => putOwn(ctx)}>${T.PUT_OWN}</${Btn}>
          <${Btn} ctx=${ctx} cls="att-btn-tonal att-btn-ai-tonal" why=${busy ? null : ctx.roWhy() || (F.supported ? null : hint(T.OLD_SERVER))} disabled=${busy} onClick=${() => putAi(ctx)}>${T.PUT_AI}</${Btn}></div>
        ${texts.length ? html`<div class="pn-wl"><div class="pn-wh"><b>${T.TEXTS(texts.length)}</b></div>${texts.map(u => {
          const item = u.item, aud = item.aud, unset = isUnset(item), chip = stateChip([u]), name = titleOfUnit(u);
          return html`<div key=${item.id} class=${'att-nt-row pn-w' + (F.fresh === item.id ? ' pn-new' : '')}>
            <${Tick} label=${name} on=${canTick(u) && item.checked} off=${!canTick(u)} set=${on => setItem(item.id, { checked: on })} />
            <button type="button" class="att-nt-open" aria-haspopup="dialog" ...${hover(u)} onClick=${() => openUnit(ctx, u)}><span class="att-nt-t">${name}</span>${item.src === 'ai' ? html`<${AiMark} />` : null}</button>
            ${chip ? html`<span class="pn-wto">${readersOf(aud.ids, ROLES.filter(r => aud[r]))}</span><${Chip} tone=${chip.tone} title=${chip.why || null}>${chip.text}</${Chip}>`
              : html`<button type="button" class=${'pn-aud' + (unset ? ' pn-ask' : '')} aria-haspopup="dialog" title=${unset ? T.UNSET : T.PICK} onClick=${() => { hush(); ctx.openDialog({ kind: 'pn-who', id: item.id }); }}><${Icon} name="users" />${audText(item)}</button>
                <span class="pn-tgs">${ROLES.map(r => html`<button type="button" key=${r} class=${'pn-tg' + (aud[r] ? ' on' : '')} aria-pressed=${aud[r] ? 'true' : 'false'} onClick=${() => turn(item, r)}>${ROLE_NAME[r]}</button>`)}</span>`}
            ${isLocked(u) || isDone(u) ? null : html`<button type="button" class="pn-ix" title=${T.DROP_TEXT} aria-label=${name + ' ' + T.DROP_TEXT} onClick=${() => { hush(); F.items = F.items.filter(x => x.id !== item.id); changed(); }}><${Icon} name="x" /></button>`}
          </div>`; })}</div>` : null}
      </div>`;
    }

    /* ---------- the editor popup ---------- */
    const EDITORS = new WeakMap();
    function LineText(p) {
      const ref = useRef(null);
      useLayoutEffect(() => {
        const el = ref.current;
        EDITORS.set(el, { set: p.onRuns });
        if (!same(readRuns(el), p.runs)) paint(el, p.runs);
      });
      const commit = () => { const runs = ref.current ? readRuns(ref.current) : p.runs; if (!same(runs, p.runs)) p.onRuns(runs); };
      if (p.readOnly) return html`<span class="fn-tx" ref=${ref}></span>`;
      return html`<span class="fn-tx" ref=${ref} contenteditable="true" spellcheck="false" role="textbox" aria-label=${T.EDIT_LINE}
        onInput=${commit} onBlur=${commit} onKeyDown=${ev => { if (ev.key === 'Enter' && !ev.isComposing && ev.keyCode !== 229) { ev.preventDefault(); ev.currentTarget.blur(); } }}
        onPaste=${ev => { ev.preventDefault(); document.execCommand('insertText', false, (ev.clipboardData.getData('text/plain') || '').replace(/[\r\n]+/g, ' ')); }}></span>`;
    }
    // 굵게 · 밑줄 · 글자색 · 서식 지우기, right above the letters picked inside one line.
    function Toolbar() {
      const [at, setAt] = useState(null);
      useEffect(() => {
        const look = () => {
          const sel = getSelection(), range = sel.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
          const el = range && range.startContainer.parentElement && range.startContainer.parentElement.closest('.fn-tx[contenteditable]');
          if (!el || !document.contains(el) || !el.contains(range.endContainer) || !EDITORS.has(el)) { setAt(null); return; }
          const box = range.getBoundingClientRect();
          setAt({ el, x: box.left + box.width / 2, y: box.top, under: box.bottom });
        };
        const drop = () => { const sel = getSelection(); if (sel.rangeCount) sel.removeAllRanges(); setAt(null); };
        // A press anywhere but a line or the toolbar lets the picked letters go.
        const away = ev => { if (ev.target.closest && !ev.target.closest('.fn-tool') && !ev.target.closest('.fn-tx')) drop(); };
        document.addEventListener('selectionchange', look); document.addEventListener('mousedown', away, true); window.addEventListener('scroll', look, true);
        return () => { document.removeEventListener('selectionchange', look); document.removeEventListener('mousedown', away, true); window.removeEventListener('scroll', look, true); const sel = getSelection(); if (sel.rangeCount) sel.removeAllRanges(); };
      }, []);
      if (!at) return null;
      const apply = change => ev => {
        ev.preventDefault();
        const sel = getSelection();
        if (!sel.rangeCount) return;
        const edit = EDITORS.get(at.el), [a, b] = offsets(at.el, sel.getRangeAt(0)), next = change(readRuns(at.el), a, b);
        paint(at.el, next); selectLetters(at.el, a, b); edit.set(next);
      };
      // TOUCH-LAYER-01: a finger's press is taken at its start too, before the browser lets the picked letters go; the
      // press is then not also a mouse press (apply's preventDefault), so the change is made once.
      const press = change => { const run = apply(change); return { onMouseDown: run, onTouchStart: run }; };
      const turn = key => (runs, a, b) => { const on = allHave(runs, a, b, key); return markRange(runs, a, b, r => { const n = { ...r }; if (on) delete n[key]; else n[key] = true; return n; }); };
      const colour = c => (runs, a, b) => markRange(runs, a, b, r => { const n = { ...r }; if (c === 'ink') delete n.c; else n.c = c; return n; });
      const above = at.y > 52;
      return html`<div class=${'fn-tool' + (above ? '' : ' fn-tool-under')} role="toolbar" aria-label=${T.LOOK} style=${'left:' + Math.round(Math.min(Math.max(at.x, 170), window.innerWidth - 170)) + 'px;top:' + Math.round(above ? at.y : at.under) + 'px'}>
        <button type="button" class="fn-tb fn-b" title=${T.BOLD} aria-label=${T.BOLD} ...${press(turn('b'))}>B</button>
        <button type="button" class="fn-tb fn-u" title=${T.UNDER} aria-label=${T.UNDER} ...${press(turn('u'))}>U</button><span class="fn-tsep"></span>
        ${T.COLOURS.map(([c, name]) => html`<button type="button" key=${c} class=${'fn-tc fn-dot-' + c} title=${name} aria-label=${T.COLOUR(name)} ...${press(colour(c))}></button>`)}
        <span class="fn-tsep"></span><button type="button" class="fn-tb fn-tclear" ...${press((runs, a, b) => markRange(runs, a, b, r => ({ t: r.t })))}>${T.CLEAR}</button></div>`;
    }
    const Table = p => html`<div class="fn-tablew"><table class="fn-table"><tbody>${p.rows.map((row, r) => html`<tr key=${r}>${row.map((cell, i) => (r ? html`<td key=${i}>${cell}</td>` : html`<th key=${i}>${cell}</th>`))}</tr>`)}</tbody></table></div>`;
    const Under = p => (p.notes && p.notes.length ? html`<ul class="fn-notes">${p.notes.map((x, i) => html`<li key=${i}><${LineText} runs=${x.runs} readOnly=${true} /></li>`)}</ul>` : null);
    // The lines of one part, in the groups of the 요약정리: a line is taken out (✕), put back, or changed where it stands.
    function Groups(p) {
      const { item, sid, fixed } = p, groups = [];
      item.lines.forEach(l => {
        if (l.k === 'sec') { const mine = C.headsFor(l, sid); if (mine || !sid) groups.push({ name: l.t, out: !mine, lines: [] }); return; }
        if (sid ? !(l.sids || []).includes(sid) : (l.sids || []).length) return;
        if (l.teacher && l.out) return;
        if (!groups.length) groups.push({ name: '', lines: [] });
        groups[groups.length - 1].lines.push(l);
      });
      const row = l => html`<li key=${l.id} class=${'fn-ln' + (l.out ? ' fn-out' : '') + (l.odd ? ' fn-odd' : '') + (l.k === 'table' ? ' fn-ln-table' : '')}><div class="fn-lnb">
          ${l.to ? html`<span class="att-chip fn-only">${l.to === 'student' ? T.ONLY_STUDENT : T.ONLY_PARENT}</span>` : null}
          ${l.k === 'table' ? html`<${Table} rows=${l.rows} />` : html`<${LineText} key=${fixed || l.out || l.odd ? 'r' : 'e'} runs=${l.runs} readOnly=${fixed || l.out || l.odd} onRuns=${runs => setLine(item.id, l.id, { runs, edited: true })} /><${Under} notes=${l.notes} />`}
          ${l.odd ? html`<span class="fn-oddtx">${T.ODD}</span>` : null}</div>
        ${fixed || l.odd ? null : l.out ? html`<button type="button" key="back" class="fn-x pn-undo" onClick=${() => setLine(item.id, l.id, { out: false })}>${T.LINE_BACK}</button>` : html`<button type="button" key="out" class="fn-x" title=${T.LINE_OUT} aria-label=${T.LINE_OUT} onClick=${() => setLine(item.id, l.id, { out: true })}><${Icon} name="x" cls="fn-xi" /></button>`}</li>`;
      const full = groups.filter(g => g.lines.length);
      return html`${p.gist ? html`<div class="pn-g"><b>${p.gist}</b></div>` : null}${full.length ? full.map((g, i) => html`<div key=${i} class="pn-g">${g.name ? html`<b>${g.name}</b>` : null}${g.out ? html`<span class="fn-oddtx">${T.HEAD_OUT}</span>` : null}<ul class="fn-lines">${g.lines.map(row)}</ul></div>`) : html`<p class="att-mempty">${T.NO_LINES}</p>`}`;
    }
    // Every 독려 this student got for the papers still missing, the newest first: when, and who got it (the words of an
    // older one, where the row still has them). The count also knows the ones sent through Google Chat before.
    function RemindLog(p) {
      const rems = (F.rows.get(p.sid) || []).map(r => r.reminder || {}), logOf = rem => (Array.isArray(rem.log) ? rem.log.filter(x => x && x.at) : []), seen = new Map();
      rems.forEach(rem => logOf(rem).forEach(x => { const was = seen.get(x.at); seen.set(x.at, { at: x.at, text: (was && was.text) || x.text || '', roles: [...((was && was.roles) || []), ...(Array.isArray(x.roles) ? x.roles : [])] }); }));
      const list = [...seen.values()].sort((a, b) => String(b.at).localeCompare(String(a.at))), older = Math.max(0, ...rems.map(rem => countOf(rem) - logOf(rem).length));
      if (!list.length && !older) return null;
      return html`<div class="att-nc-colh att-nv-h"><b>${T.REMIND_LOG}</b></div>${list.map((x, i) => html`<div key=${x.at} class="att-rem-send"><div class="att-rem-h"><b>${T.NTH(older + list.length - i)}</b><span>${[atLong(x.at), rolesText(x.roles)].filter(Boolean).join(' · ')}</span><${Chip} tone="ok">${T.SENT}</${Chip}></div>${x.text ? html`<p class="att-nv-cap att-rem-text">${x.text}</p>` : null}</div>`)}
        ${older ? html`<p class="att-faint pn-old">${T.OLD_LOG(older)}</p>` : null}`;
    }
    const CloseBtn = p => html`<${Foot}><button type="button" class="att-btn-quiet" data-autofocus="1" onClick=${p.ctx.closeDialog}>${T.CLOSE}</button></${Foot}>`;
    function ViewDialog(p) {
      const ctx = p.ctx, [open, setOpen] = useState(false);
      useStore();
      const u = F.state === 'ok' && C.units(F).find(x => x.key === p.d.key);
      if (!u) return html`<h4 id="att-dlg-title">${T.VIEW}</h4><p class="att-mempty">${T.NO_LINES}</p><${CloseBtn} ctx=${ctx} />`;
      const item = u.item, ids = u.sid ? [u.sid] : item.aud ? item.aud.ids : null, unset = isUnset(item), n = F.D.students.length, names = roles => roles.map(r => ROLE_NAME[r]);
      const roles = u.left.length ? u.left : Object.keys(u.sent).length ? ROLES.filter(r => u.sent[r]) : ROLES.filter(r => (item.aud || F.roles)[r]);
      const who = unset ? T.PICK : ids ? groupText(ids) + ' ' + names(roles).join(' · ') : '우리 반 ' + names(roles).map(name => name + ' ' + n + '명').join(' · ');
      const name = item.src === 'remind' ? T.REMIND : titleOfUnit(u), paper = item.src === 'note' ? C.sentTitle(item, u.sid, roles.length === 1 ? roles[0] : '') : name, head = T.VIEW + ' · ' + (ids ? groupText(ids) : T.CLASS_COL) + ' · ' + name, all = linesOf(u);
      const fixed = isLocked(u) || Object.keys(u.sent).length > 0, folded = all.filter(l => l.teacher && l.out);
      const putIn = l => setItem(item.id, now => ({ ...(u.kind === 'class' && !u.left.length && !item.broken && !item.person ? { checked: true } : {}), lines: now.lines.map(x => (x.id === l.id ? { ...x, out: false } : x)) }));
      return html`<h4 id="att-dlg-title" class="pn-h" title=${head}>${head}</h4><p class="pn-sub">${T.WHO + ' · ' + who}</p>
        ${item.broken && !fixed ? html`<p class="pn-amber pn-unset">${T.PARTLY_WHY}</p>` : null}${toLook(u) ? html`<p class="pn-amber pn-unset">${T.NAMED_WHY}</p>` : null}
        <div class="pn-cl">
          ${item.src === 'ai' && item.typed ? html`<div class="att-nc-colh"><b>${T.TYPED}</b></div><p class="att-nv-cap pn-typed">${item.typed}</p>` : null}
          <div class="att-nc-colh"><b>${T.IN_APP}</b></div>
          <div class="pn-prev"><div class="pn-paper"><h5>${paper}</h5><${Groups} item=${item} sid=${u.sid} fixed=${fixed} gist=${C.sentSummary(item, u.sid, roles)} />
            ${folded.length && !fixed ? html`<div class="fn-fold"><button type="button" class="fn-foldb" aria-expanded=${open ? 'true' : 'false'} onClick=${() => setOpen(!open)}><${Icon} name="chev" cls=${'fn-chev' + (open ? ' fn-chev-on' : '')} />${T.FOLD(folded.length)}<span class="fn-foldw">${open ? T.SHUT : T.OPEN}</span></button>
              ${open ? html`<ul class="fn-lines fn-tlines">${folded.map(l => html`<li key=${l.id} class="fn-ln fn-tl"><div class="fn-lnb">${l.k === 'table' ? l.rows.map(r => r.join(' | ')).join(' / ') : plain(l.runs)}</div><button type="button" class="att-btn-quiet att-btn-sm" onClick=${() => putIn(l)}>${T.PUT_IN}</button></li>`)}</ul>` : null}</div>` : null}</div></div>
          ${item.src === 'remind' ? html`<${RemindLog} sid=${u.sid} />` : null}
        </div><${CloseBtn} ctx=${ctx} /><${Toolbar} />`;
    }

    /* ---------- 받는 학생 고르기 ---------- */
    function WhoDialog(p) {
      const ctx = p.ctx, item = F.items.find(x => x.id === p.d.id), [pick, setPick] = useState(() => (item && item.aud.ids ? { all: false, ids: new Set(item.aud.ids) } : { all: !!item && !item.aud.ask.length, ids: new Set() }));
      if (!item) return null;
      const ask = new Set(item.aud.ask), why = !pick.all && !pick.ids.size ? { text: T.PICK_ONE, tone: 'muted' } : null, name = C.textTitle(item);
      const press = id => { const ids = new Set(pick.all ? [] : pick.ids); if (ids.has(id)) ids.delete(id); else ids.add(id); setPick({ all: false, ids }); };
      const done = () => { setItem(item.id, { aud: { ...item.aud, ids: pick.all ? null : F.D.students.filter(s => pick.ids.has(s.id)).map(s => s.id), ask: [] }, ...(ask.size ? { checked: true } : {}) }); ctx.closeDialog(); };
      return html`<h4 id="att-dlg-title">${T.PICK}</h4><p class="pn-sub" title=${name}>${name}</p><${DlgNotice} ctx=${ctx} />
        ${ask.size && !ask.has('-') ? html`<p class="pn-amber pn-unset">${T.UNSET}</p>` : null}
        <div class="pn-cl"><button type="button" class=${'pn-nb pn-nall' + (pick.all ? ' on' : '')} aria-pressed=${pick.all ? 'true' : 'false'} onClick=${() => setPick({ all: true, ids: new Set() })}>${T.OUR_CLASS}</button>
          <div class="pn-ng">${F.D.students.map(s => { const on = !pick.all && pick.ids.has(s.id); return html`<button type="button" key=${s.id} class=${'pn-nb' + (on ? ' on' : '') + (ask.has(s.id) ? ' pn-maybe' : '')} title=${s.label} aria-pressed=${on ? 'true' : 'false'} onClick=${() => press(s.id)}>${s.label}</button>`; })}</div></div>
        <p class="pn-nc">${pick.all ? T.OUR_CLASS : T.PICKED(pick.ids.size)}</p>
        <${Foot}><${CancelBtn} ctx=${ctx} label=${T.CANCEL} /><${Btn} ctx=${ctx} cls="att-btn" primary=${true} why=${why} onClick=${done}>${T.OK}</${Btn}></${Foot}>`;
    }

    /* ---------- the confirmation ---------- */
    // The titles are the ones that go out: a reader something of the note is kept from does not get its headline.
    function ConfirmDialog(p) {
      const ctx = p.ctx;
      useStore();
      const all = shownUnits(), held = useRef(null), now = F.sending ? null : planNow(all);
      // While it goes out the window keeps showing what was pressed.
      if (now) held.current = { plan: now, going: all.filter(u => now.used.some(x => x.key === u.key)) };
      const { plan, going } = held.current, why = F.sending ? null : whyNot(ctx, all, plan), keys = new Map(plan.used.map(x => [x.key, x.roles]));
      const texts = going.filter(u => u.kind === 'text').sort((a, b) => String(b.item.at).localeCompare(String(a.item.at))), own = going.filter(u => u.kind === 'own'), cls = going.filter(u => u.kind === 'class');
      const rows = F.D.students.map(s => ({ s, list: own.filter(u => u.sid === s.id) })).filter(x => x.list.length);
      const late = ROLES.map(role => [ROLE_NAME[role], Object.keys(plan.recipients).filter(id => plan.recipients[id][role] && !isIn(role, id)).length]).filter(x => x[1]).map(x => x[0] + ' ' + x[1] + '명').join('과 ');
      const line = (key, name, said) => html`<div key=${key} class="att-ns-r pn-r"><b title=${name}>${name}</b><span title=${said}>${said}</span></div>`;
      const lateText = late && T.LATE(late), who = people(plan.counts).join(' · ');
      return html`<h4 id="att-dlg-title">${T.ASK_SEND(who)}</h4><p class="pn-sub">${T.NO_UNDO}</p><${DlgNotice} ctx=${ctx} />
        <div class="pn-cl">
          ${texts.length ? html`<div class="att-ns-blk"><div class="att-ns-bh">${T.TEXT_PART(texts.length)}</div>${texts.map(u => line(u.key, titleOfUnit(u), readersOf(u.item.aud.ids, keys.get(u.key))))}</div>` : null}
          ${rows.length ? html`<div class="att-ns-blk"><div class="att-ns-bh">${T.OWN_PART(rows.length, own.length)}</div>${rows.map(x => line(x.s.id, x.s.label, [...new Set(x.list.flatMap(u => (u.item.src === 'remind' ? [titleOfUnit(u)] : plan.titles[u.key].map(t => t.title))))].join(' · ')))}</div>` : null}
          ${cls.length ? html`<div class="att-ns-blk"><div class="att-ns-bh">${T.CLASS_PART(cls.length)}</div>${cls.flatMap(u => plan.titles[u.key].map(t => line(u.key + t.to, t.title, readersOf(null, t.to ? [t.to] : keys.get(u.key)))))}</div>` : null}
        </div>
        ${lateText ? html`<p class="pn-late" title=${lateText}>${lateText}</p>` : null}
        <${Foot}><${CancelBtn} ctx=${ctx} busy=${F.sending} label=${T.CANCEL} /><${Btn} ctx=${ctx} cls="att-btn" primary=${true} why=${why} disabled=${F.sending} onClick=${() => send(ctx, plan)}>${F.sending ? T.GOING : T.GO}</${Btn}></${Foot}>`;
    }

    /* ---------- 목록에서 빼기 ---------- */
    const skippable = () => { const seen = new Set(); return shownUnits().filter(u => u.item.src === 'note' && !isLocked(u) && !isDone(u) && !seen.has(u.item.id) && seen.add(u.item.id)).map(u => u.item); };
    function SkipDialog(p) {
      const ctx = p.ctx, [list] = useState(skippable), pick = p.d.pick;
      const [on, setOn] = useState(() => new Set(list.filter(item => item.id === pick || (pick && item.lines.some(l => (l.sids || []).includes(pick)))).map(item => item.id))), [busy, setBusy] = useState(false);
      const run = async () => {
        setBusy(true); ctx.set({ dialogBusy: true, dlgNotice: null });
        let done = 0, bad = null;
        for (const item of list.filter(x => on.has(x.id))) {
          const reply = await call(ctx, 'note-skip', { noteKey: item.noteKey });
          if (!good(reply)) { bad = reply; break; }
          done += 1;
          F.parts.set(item.noteKey, { ...(F.parts.get(item.noteKey) || { parts: {} }), skippedAt: reply.body.skippedAt || new Date().toISOString() });
        }
        bump();
        if (bad) say(ctx, bad.status === 401 ? ctx.sessionWhy() : { text: T.SKIP_LOST }); else ctx.closeDialogNow();
        if (done) ctx.toast(T.SKIPPED(done));
      };
      return html`<h4 id="att-dlg-title">${T.SKIP_ASK}</h4><p class="pn-sub pn-wraps">${T.SKIP_NOTE}</p><${DlgNotice} ctx=${ctx} />
        <div class="pn-cl"><div class="att-ns-blk">${list.map(item => html`<label key=${item.id} class="att-ns-r pn-r pn-sk"><input type="checkbox" checked=${on.has(item.id)} disabled=${busy ? true : null} onChange=${ev => { const next = new Set(on); if (ev.currentTarget.checked) next.add(item.id); else next.delete(item.id); setOn(next); }} /><b title=${item.title}>${item.title}</b></label>`)}</div></div>
        <${Foot}><${CancelBtn} ctx=${ctx} busy=${busy} label=${T.CANCEL} /><${Btn} ctx=${ctx} cls="att-btn" why=${on.size ? null : { text: T.SKIP_ASK, tone: 'muted' }} disabled=${busy} onClick=${run}>${busy ? T.SKIPPING : T.SKIP}</${Btn}></${Foot}>`;
    }

    /* ---------- 보낸 알림장 ---------- */
    let sentSeq = 0;
    // Ten a page, as the server keeps them; the rows on screen stay until the next page is here.
    async function loadSent(ctx) {
      const mine = ++sentSeq, D = ctx.D, page = F.page, reply = await ctx.call(R + 'list', { year: D.year, page: page + 1 });
      if (mine !== sentSeq) return;
      const b = reply.body, ok = good(reply) && Array.isArray(b.notices) && Number.isInteger(b.total) && b.page === page + 1 && b.pageSize > 0;
      F.sent = ok ? { raw: D.raw, page, rows: b.notices, total: b.total, pages: Math.max(1, Math.ceil(b.total / b.pageSize)) } : { raw: D.raw, page, failed: true };
      if (ok && page >= F.sent.pages) F.page = F.sent.pages - 1;
      bump();
    }
    const sentName = (D, id) => { const s = D.byId.get(id); return s ? s.label : T.GONE_STUDENT; };
    const sentGroup = (D, ids) => sentName(D, ids[0]) + (ids.length > 1 ? ' 외 ' + (ids.length - 1) + '명' : '');
    const sentWho = (D, row) => ((row.studentIds || []).length ? sentGroup(D, row.studentIds) + ' · ' + rolesText(ROLES.filter(role => row.counts[role + 's'])) : people(row.counts).join(' · '));
    const readText = row => ROLES.filter(role => row.counts[role + 's']).map(role => ROLE_NAME[role] + ' ' + ((row.read || {})[role + 's'] || 0) + '/' + row.counts[role + 's']);
    function SentTab(p) {
      const ctx = p.ctx, D = ctx.D, S = F.sent;
      useStore();
      useEffect(() => { if (D && (!F.sent || F.sent.raw !== D.raw || F.sent.page !== F.page)) loadSent(ctx); }, [D && D.raw, S, F.page]);
      const card = text => html`<div class="att-mtab"><section class="att-card"><p class="att-mempty">${text}</p></section></div>`;
      if (!S) return card(T.READING);
      if (S.failed) return html`<div class="att-notice att-warn" role="status">${T.SENT_FAIL}</div>`;
      if (!S.total) return card(T.SENT_NONE);
      return html`<div class="att-mtab"><section class="att-card att-slog-own"><div class="att-card-h"><span class="att-faint">${T.SENT_N(S.total)}</span></div>
        <div class="att-slog">${S.rows.map(row => { const lead = row.lead || row.title, more = row.items > 1 ? T.AND_MORE(row.items - 1) : '', who = sentWho(D, row), open = () => ctx.openDialog({ kind: 'pn-sent', row });
          return html`<div key=${row.noticeId} class="att-slog-row" role="button" tabindex="0" onClick=${open} onKeyDown=${ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); } }}>
            <span class="att-slog-when">${atLong(row.createdAt)}</span><div class="att-slog-main"><div class="att-slog-t pn-lt" title=${lead + (more ? ' ' + more : '')}><span class="att-slog-only">${lead}</span>${more ? html`<span class="pn-ex">${more}</span>` : null}</div><div class="att-slog-m"><span title=${who}>${who}</span></div></div>
            <div class="att-slog-res"><span class="att-chip fn-only">${T.READ + ' ' + readText(row).join(' · ')}</span></div></div>`; })}</div>
        <${Pager} pages=${S.pages} page=${F.page} label=${T.SENT_PAGES} set=${n => { F.page = n; bump(); }} /></section></div>`;
    }
    function SentDialog(p) {
      const ctx = p.ctx, D = ctx.D, row = p.d.row, [doc, setDoc] = useState(null), [open, setOpen] = useState(''), [sort, setSort] = useState(null);
      useEffect(() => { let on = true; Promise.resolve(ctx.call(R + 'read', { year: D.year, noticeId: row.noticeId })).then(reply => { if (on) setDoc(good(reply) ? reply.body : { failed: true }); }); return () => { on = false; }; }, []);
      const lead = (row.lead || row.title) + (row.items > 1 ? ' ' + T.AND_MORE(row.items - 1) : ''), title = T.SENT_VIEW + ' · ' + lead, order = id => { const s = D.byId.get(id); return s ? s.n : 99999; };
      const head = html`<h4 id="att-dlg-title" class="pn-h" title=${title}>${title}</h4>
        <dl class="att-lv"><dt>${T.SENT_AT}</dt><dd>${atLong(row.createdAt)}</dd><dt>${T.OPENED_BY}</dt><dd>${readText(row).map(x => x + '명').join(' · ')}</dd></dl>`;
      if (!doc) return html`${head}<p class="att-mempty">${T.READING}</p><${CloseBtn} ctx=${ctx} />`;
      if (doc.failed) return html`${head}<div class="att-notice att-warn" role="status">${T.VIEW_FAIL}</div><${CloseBtn} ctx=${ctx} />`;
      const ids = Object.keys(doc.recipients).sort((a, b) => order(a) - order(b)), reads = new Map(doc.reads.map(x => [x.studentId + ':' + x.role, x.at])), mineOf = id => (doc.perStudent || {})[id] || [];
      const mark = (id, role) => { const at = reads.get(id + ':' + role); return !doc.recipients[id][role] ? html`<span class="att-faint">${T.NOT_TO}</span>` : at ? html`<${Chip} tone="ok">${T.READ}</${Chip}> ${atLong(at)}` : installed(role === 'student' ? D.links : D.glinks, id) ? html`<span class="att-faint">${T.NOT_READ}</span>` : html`<span class="pn-amber">${T.NOT_INSTALLED}</span>`; };
      // TABLE-SORT-01: 이름 runs by class number; 학생·학부모 run 앱 미설치, 읽지 않음, 읽음, and a reader it was not sent to is last.
      const rank = role => id => (!doc.recipients[id][role] ? null : reads.get(id + ':' + role) ? 2 : installed(role === 'student' ? D.links : D.glinks, id) ? 1 : 0);
      const cols = { name: { type: 'num', first: 1, get: id => order(id) }, student: { type: 'num', first: 1, get: rank('student') }, guardian: { type: 'num', first: 1, get: rank('guardian') } };
      const shown = TS.rows(ids, cols, sort);
      const isText = item => item.src === 'ai' || item.src === 'own';
      const list = [...doc.common.filter(isText).map(x => [x, '']), ...ids.flatMap(id => mineOf(id).map(x => [x, id])), ...doc.common.filter(x => !isText(x)).map(x => [x, ''])].map(([item, sid], i) => {
        const some = sid ? [sid] : item.students || null, roles = ROLES.filter(role => (!item.to || item.to === role) && (some || ids).some(id => doc.recipients[id] && doc.recipients[id][role]));
        return { key: i + ':' + item.id, item, who: (some ? sentGroup(D, some) : '우리 반') + ' ' + rolesText(roles) };
      });
      return html`${head}<div class="pn-cl"><div class="att-nc-colh att-nv-h"><b>${T.RECEIVERS(doc.counts.students + doc.counts.guardians)}</b></div>
          <table class="fn-st"><thead><tr>${[['name', T.NAME], ['student', T.STUDENTS], ['guardian', T.PARENTS]].map(c => html`<${TS.Head} key=${c[0]} sort=${sort} k=${c[0]} label=${c[1]} cols=${cols} set=${setSort} />`)}</tr></thead><tbody>${shown.map(id => html`<tr key=${id}><td>${sentName(D, id)}</td><td>${mark(id, 'student')}</td><td>${mark(id, 'guardian')}</td></tr>`)}</tbody></table>
          <div class="att-nc-colh att-nv-h"><b>${T.CONTENTS(list.length)}</b></div>
          <div class="att-ns-blk">${list.map(x => html`<div key=${x.key} class="pn-sentone"><button type="button" class="att-ns-r pn-r pn-rb" aria-expanded=${open === x.key ? 'true' : 'false'} onClick=${() => setOpen(open === x.key ? '' : x.key)}><b title=${x.item.title}>${x.item.title}</b><span title=${x.who}>${x.who}</span><span class="att-nt-v">${open === x.key ? T.SHUT : T.SEE}</span></button>
            ${open === x.key ? html`<div class="pn-prev pn-in"><div class="pn-paper"><h5>${x.item.title}</h5>${x.item.summary ? html`<div class="pn-g"><b>${x.item.summary}</b></div>` : null}<div class="pn-g"><ul class="fn-lines">${x.item.blocks.map((b, i) => (b.k === 'sec' ? html`<li key=${i} class="fn-sec">${b.t}</li>`
              : html`<li key=${i} class=${'fn-ln' + (b.k === 'table' ? ' fn-ln-table' : '')}><div class="fn-lnb">${b.k === 'table' ? html`<${Table} rows=${b.rows} />` : html`<${LineText} runs=${b.runs} readOnly=${true} /><${Under} notes=${b.notes} />`}</div></li>`))}</ul></div></div></div>` : null}</div>`)}</div></div><${CloseBtn} ctx=${ctx} />`;
    }

    return { useFamily, MakeTab, SentTab, dialogs: { 'pn-view': ViewDialog, 'pn-who': WhoDialog, 'pn-conf': ConfirmDialog, 'pn-skip': SkipDialog, 'pn-sent': SentDialog }, wide: new Set(['pn-view', 'pn-sent']) };
  }
  window.TMFamily = { make };
})();
