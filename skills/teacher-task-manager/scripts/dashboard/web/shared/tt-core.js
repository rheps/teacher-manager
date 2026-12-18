/* 수업 시간표 관리 (TT-REBUILD-01): the core of the rebuilt screens. Nothing is drawn here.
   - the wire to POST /v1/data/timetable (one command at a time, a lost answer is looked up and never sent again, C7)
   - Korean calendar days and weeks
   - what the screens read off one server answer: the menu, the counts, the next lesson, the lists of requests,
     which lessons of a class can be asked for an exchange and why the others cannot.
   Server facts: docs/design/class-timetable/06-reading-notes-and-server-inventory.en.md (section SERVER INVENTORY). */
(function () {
  'use strict';
  const TT = window.TMTT = window.TMTT || {};
  const ROUTE = '/v1/data/timetable';
  const DAY = 86400000;

  /* ---------- days: the server's days are Korean calendar days 'YYYY-MM-DD' ---------- */
  const korea = ms => new Date(ms + 9 * 3600000).toISOString();
  const add = (day, n) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);
  const weekday = day => new Date(day).getUTCDay();                 // 0 = Sunday
  const monday = day => add(day, -((weekday(day) + 6) % 7));
  const weekDays = mon => [0, 1, 2, 3, 4].map(i => add(mon, i));
  const WEEKDAYS = '일월화수목금토';
  const md = day => Number(day.slice(5, 7)) + '/' + Number(day.slice(8, 10));
  const mdw = day => md(day) + '(' + WEEKDAYS[weekday(day)] + ')';
  const dayOf = iso => korea(Date.parse(iso)).slice(0, 10);
  const hm = iso => korea(Date.parse(iso)).slice(11, 16);
  const stamp = iso => mdw(dayOf(iso)) + ' ' + hm(iso);

  // The week a page opens on. On Saturday and Sunday the coming week is this week. Outside the term: its first week.
  function defaultWeek(v) {
    const t = v.term;
    if (!t) return monday(v.today);
    const base = v.today < t.start || v.today > t.end ? t.start : v.today;
    const wd = weekday(base);
    const next = wd === 6 || wd === 0 ? add(monday(base), 7) : monday(base);
    return next <= t.end ? next : monday(base);
  }
  // Whether the week n weeks away still holds a day of the term.
  const canMove = (v, week, n) => {
    const to = add(week, n * 7);
    return !v.term || (add(to, 4) >= v.term.start && to <= v.term.end);
  };

  /* ---------- lessons ---------- */
  const groupsOf = l => l.groups || (l.group ? [l.group] : []);
  const team = l => [l, ...(l.assistants || [])];
  const teaches = (l, id) => team(l).some(a => a.teacher === id);
  const sameGroups = (a, b) => JSON.stringify(groupsOf(a)) === JSON.stringify(groupsOf(b));
  const inWeek = (rows, mon) => { const end = add(mon, 4); return rows.filter(r => r.day >= mon && r.day <= end); };
  const byTime = (a, b) => a.day.localeCompare(b.day) || a.period - b.period;
  const started = (l, now) => Date.parse(l.startAt) <= now;
  // Two lessons at the same clock time (their own bells), or the same period when a row has no time.
  const overlaps = (a, b) => a.day === b.day && (a.startAt && b.startAt
    ? Date.parse(a.startAt) < Date.parse(b.endAt) && Date.parse(b.startAt) < Date.parse(a.endAt) : a.period === b.period);
  // The room each class is in most of the time ('grade-group' -> room): a cell names the room only when it is another one.
  function homeRooms(rows) {
    const tally = new Map();
    for (const l of rows) for (const g of groupsOf(l)) {
      const key = l.grade + '-' + g;
      if (!tally.has(key)) tally.set(key, new Map());
      tally.get(key).set(l.room, (tally.get(key).get(l.room) || 0) + 1);
    }
    return new Map([...tally].map(([key, rooms]) => [key, [...rooms].sort((a, b) => b[1] - a[1])[0][0]]));
  }
  const awayRoom = (home, l) => groupsOf(l).every(g => home.get(l.grade + '-' + g) === l.room) ? '' : l.room;
  // The periods a week grid shows: at least seven, and every period that holds something.
  const periods = rows => {
    const top = rows.reduce((max, r) => Math.max(max, r.period || 0), 7);
    return Array.from({ length: top }, (_, i) => i + 1);
  };
  // The start time of each period as far as the rows tell it ('' when they do not).
  function periodTimes(rows) {
    const times = new Map();
    for (const r of rows) if (r.startAt && !r.estimatedTime && !times.has(r.period)) times.set(r.period, hm(r.startAt));
    return times;
  }

  /* ---------- requests ---------- */
  const OPEN = ['pending', 'agreed', 'recruiting', 'reserved'];
  const lessonsOf = r => r.other ? [r.lesson, r.other] : [r.lesson];
  const going = r => OPEN.includes(r.status) || r.status === 'approved';
  // A request that belongs on the teacher's own page (a manager also receives the requests of the grades they manage).
  function involves(v, r) {
    const me = v.me.id;
    return r.canReply || r.canClaim || r.applied || r.actor === me || r.absent === me || r.teacher === me
      || lessonsOf(r).some(l => teaches(l, me)) || (r.kind === 'cover' && r.status === 'recruiting' && r.mode !== 'private');
  }
  // The four lists of 교환·보강.
  function requestLists(v) {
    const lists = { answer: [], recruiting: [], going: [], ended: [] };
    const me = v.me.id;
    for (const r of v.requests || []) {
      if (!involves(v, r)) continue;
      const mineSide = r.actor === me || r.absent === me || lessonsOf(r).some(l => teaches(l, me));
      if (r.canReply) lists.answer.push(r);
      else if (r.kind === 'cover' && !mineSide && (r.status === 'recruiting' || (r.status === 'reserved' && r.applied))) lists.recruiting.push(r);
      else if (going(r)) lists.going.push(r);
      else lists.ended.push(r);
    }
    return lists;
  }
  // The open request that holds this lesson, if the answer shows one.
  const requestOf = (v, id) => (v.requests || []).find(r => going(r) && lessonsOf(r).some(l => l.id === id)) || null;

  // The requests a manager works on (요청 처리): the answer carries `actor` only for a manager of that grade or a party.
  function deskLists(v) {
    const lists = { todo: [], waiting: [], ended: [] };
    for (const r of v.requests || []) {
      if (!(r.kind === 'cover' ? v.canCover : v.canApprove) || r.actor === undefined) continue;
      if (r.canDecide || r.canRecruit || r.canDirect) lists.todo.push(r);
      else if (going(r)) lists.waiting.push(r);
      else lists.ended.push(r);
    }
    return lists;
  }

  /* ---------- the draft against the public edition ---------- */
  const flat = s => String(s || '').normalize('NFKC').toLowerCase().replace(/\s/g, '');
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // What publishing would change: [{ id, before, after }], before = the public row, after = the draft row (either may be null).
  function draftDiff(v) {
    if (!(v.canPlan || v.canPublish)) return [];
    const pub = new Map((v.published || []).map(l => [l.id, l])), work = new Map((v.draft || []).map(l => [l.id, l]));
    const out = [];
    for (const [id, a] of work) { const b = pub.get(id) || null; if (!b || !same(a, b)) out.push({ id, before: b, after: a }); }
    for (const [id, b] of pub) if (!work.has(id)) out.push({ id, before: b, after: null });
    return out.sort((x, y) => byTime(x.after || x.before, y.after || y.before));
  }
  // Who or what is taken at the day and period of `row` among `rows`: [{ kind: 'teacher' | 'class' | 'room', lesson, name }].
  // A first look for the screen; the server decides (its bells can make periods of two grades overlap).
  function clashes(rows, row, ignore = []) {
    const out = [];
    for (const l of rows) {
      if (ignore.includes(l.id) || l.day !== row.day || l.period !== row.period) continue;
      for (const a of team(row)) if (a.teacher && teaches(l, a.teacher)) out.push({ kind: 'teacher', lesson: l, name: a.teacherName || '' });
      if (l.grade === row.grade && groupsOf(l).some(g => groupsOf(row).includes(g))) out.push({ kind: 'class', lesson: l });
      if (row.room && flat(l.room) === flat(row.room)) out.push({ kind: 'room', lesson: l });
    }
    return out;
  }

  /* ---------- notices ---------- */
  const latestNotice = v => (v.notices || []).find(n => n.latest) || null;
  // Lessons of mine that a publication changed which I have not opened yet, or the latest one: lesson id -> its edition.
  // A publication that only brought new lessons in bulk (the first one of a term) marks nothing.
  function changedIds(v) {
    const map = new Map();
    for (const n of v.notices || []) {
      if (n.kind !== 'publish' || !(n.latest || !n.readAt)) continue;
      if (!(n.before || []).length && (n.count || 0) > 6) continue;
      for (const l of n.after || []) if (!map.has(l.id)) map.set(l.id, n.edition);
    }
    return map;
  }

  /* ---------- counts and menu ---------- */
  function counts(v) {
    const lists = requestLists(v);
    const claim = lists.recruiting.filter(r => r.canClaim).length;
    const unread = (v.notices || []).filter(n => !n.readAt).length;
    const latest = latestNotice(v);
    const confirm = latest && latest.readAt && !latest.confirmedAt ? 1 : 0;
    return { answer: lists.answer.length, claim, req: lists.answer.length + claim, unread, confirm, notice: unread + confirm,
      desk: deskLists(v).todo.length, publish: v.canPublish ? draftDiff(v).length : 0 };
  }
  const manager = v => !!(v.canPlan || v.canPublish || v.canCover || v.canApprove);
  // The grey words beside the title: what this person is here. All four timetable jobs together are the 수업계(일과계).
  const roleName = v => {
    const X = TT.Text.role;
    const jobs = ['plan', 'publish', 'cover', 'approve', 'exam'].filter(k => v['can' + k[0].toUpperCase() + k.slice(1)]);
    const whole = ['plan', 'publish', 'cover', 'approve'].every(k => jobs.includes(k));
    const words = whole ? [X.manager, ...(jobs.includes('exam') ? [] : [])] : jobs.map(k => X.job[k]);
    return [v.admin ? X.admin : '', ...words].filter(Boolean).join(' · ') || X.teacher;
  };
  // The left menu of one answer: groups that are never collapsed, rows only for what this person may do.
  function menu(v) {
    if (!v || v.needsConfirmation) return [];
    const X = TT.Text, c = counts(v);
    const noTerm = !v.term;
    // TABLET-PC-PAGES-02: the server sends a phone or tablet session no rooms, bookings, agendas or collections and refuses
    // their commands (src/timetable: linked.view, the `mobile` set). So on the tablet these two rows are grey with 「PC 전용」
    // instead of two pages that would say nothing is there.
    const pc = id => !!window.TMWeb && (id === 'room' || id === 'data');
    const row = (id, icon, count, tip) => ({ id, title: X.menu[id], icon, count: count || 0, tip: tip || '', pc: pc(id),
      off: pc(id) || noTerm && id !== 'term' && !['mine', 'class', 'req', 'notice', 'room', 'data'].includes(id) });
    const groups = [];
    const mine = { id: 'mine', title: X.group.mine, icon: 'me', rows: [
      row('mine', 'grid'), row('class', 'class'), row('req', 'swap', c.req, X.count.req(c.answer, c.claim)),
      row('notice', 'bell', c.notice, X.count.notice(c.unread, c.confirm)), row('room', 'room')] };
    const ops = manager(v) ? { id: 'ops', title: X.group.ops, icon: 'cal', rows: [
      row('week', 'cal'),
      ...(v.canCover || v.canApprove ? [row('desk', 'inbox', c.desk, X.count.desk(c.desk))] : []),
      ...(v.canPublish ? [row('publish', 'send', c.publish, X.count.publish(c.publish))] : []),
      ...(v.canPlan ? [row('hours', 'sum')] : []),
      row('log', 'list')] } : null;
    const plan = v.canPlan || v.canCreateTerm ? { id: 'plan', title: X.group.plan, icon: 'pen', rows: [
      row('term', 'flag'), row('demand', 'table'), row('base', 'grid'), row('apply', 'calp'),
      ...(v.canNeis ? [row('neis', 'down')] : []), row('course', 'people')] } : null;
    const exam = v.canExam ? { id: 'exam', title: X.group.exam, icon: 'eye', rows: [row('exam', 'doc'), row('duty', 'eye')] } : null;
    const data = { id: 'data', title: X.group.data, icon: 'folder', rows: [row('data', 'folder')] };
    // Making the term is where everything starts: until one exists its group is first.
    const order = noTerm && v.canCreateTerm ? [plan, ops, mine, exam, data] : [mine, ops, plan, exam, data];
    for (const g of order) if (g) groups.push(g);
    return groups;
  }
  // The grades to offer. 중학교 and 고등학교 have three, 초등학교 six (owner 2026-12-14); the answer only names the
  // school, so its name decides. A grade that already holds lessons or hours stays listed.
  const grades = v => {
    if (v.grant?.grade) return [v.grant.grade];
    const top = /(중학교|고등학교)$/.test(String(v.school || '').trim()) ? 3 : 6;
    const used = [...(v.planner?.demands || []), ...(v.draft || []), ...(v.published || [])].map(x => x.grade).filter(g => Number.isInteger(g) && g > top);
    return [...new Set([...Array.from({ length: top }, (_, i) => i + 1), ...used])].sort((a, b) => a - b);
  };
  // The page the window opens on.
  const home = v => !v.term && v.canCreateTerm ? 'term' : v.term && deskLists(v).todo.length ? 'desk' : 'mine';

  /* ---------- 내 시간표 ---------- */
  // The next lesson of mine that has not ended.
  function nextLesson(v, now) {
    return (v.personal || []).filter(l => Date.parse(l.endAt) > now).sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))[0] || null;
  }
  // Why a lesson of mine cannot start an exchange or a cover request ('' when it can).
  function lockedWhy(v, l, now) {
    if (started(l, now)) return 'past';
    if (requestOf(v, l.id)) return 'request';
    return '';
  }
  function swapWhy(v, l, now) {
    const why = lockedWhy(v, l, now);
    if (why) return why;
    if (l.lock && l.lock !== 'none') return 'locked';
    if (l.blockId) return 'block';
    const options = new Set((v.exchangeOptions || []).map(o => o.id));
    return (v.classSchedule || []).some(o => options.has(o.id) && o.grade === l.grade && sameGroups(o, l)) ? '' : 'noOption';
  }
  // For an exchange of my lesson: every lesson of that class, with whether it can be asked for and why not.
  // The other teacher's own week is not known here; the server decides that at the approval.
  function exchangeCells(v, mine, now) {
    const options = new Set((v.exchangeOptions || []).map(o => o.id));
    const duties = v.planner?.myDuties || [];
    const cells = new Map();
    for (const o of v.classSchedule || []) {
      if (o.grade !== mine.grade || !groupsOf(o).some(g => groupsOf(mine).includes(g))) continue;
      let why = '';
      if (o.id === mine.id) why = 'chosen';
      else if (teaches(o, v.me.id)) why = 'mine';
      else if (started(o, now)) why = 'past';
      else if (!sameGroups(o, mine)) why = 'groups';
      else if (o.lock && o.lock !== 'none') why = 'locked';
      else if (o.blockId) why = 'block';
      else if (requestOf(v, o.id)) why = 'request';
      else if (!options.has(o.id)) why = 'other';
      else if ((v.personal || []).some(p => p.id !== mine.id && overlaps(p, o))) why = 'busy';
      else if (duties.some(d => d.day === o.day && d.period === o.period)) why = 'duty';
      cells.set(o.id, { lesson: o, can: !why, why });
    }
    return cells;
  }
  // What I have at the time of a lesson (to warn before I accept an exchange): 'lesson', 'duty' or ''.
  function myClash(v, slot, except) {
    if ((v.personal || []).some(p => !except.includes(p.id) && overlaps(p, slot))) return 'lesson';
    if ((v.planner?.myDuties || []).some(d => d.day === slot.day && d.period === slot.period)) return 'duty';
    return '';
  }
  // The classes I teach, as 'grade-group', in order.
  function myClasses(v) {
    const set = new Set();
    for (const l of v.personal || []) for (const g of groupsOf(l)) set.add(l.grade + '-' + g);
    return [...set].sort((a, b) => { const [x, y] = [a.split('-').map(Number), b.split('-').map(Number)]; return x[0] - y[0] || x[1] - y[1]; });
  }
  const classLessons = (v, key) => {
    const [grade, group] = key.split('-').map(Number);
    return (v.classSchedule || []).filter(l => l.grade === grade && groupsOf(l).includes(group));
  };

  /* ---------- the wire ---------- */
  const requestId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
  // A large answer names lessons already in it by id. The references are local to this one answer.
  function expand(view) {
    if (!view || !view.lessonRefs) return view;
    const index = rows => new Map(rows.map(row => [row.id, row]));
    const lookup = (map, id) => { if (!map.has(id)) throw new Error('missing lesson reference'); return map.get(id); };
    const published = index(view.published);
    const draft = view.draft.map(row => typeof row === 'string' ? lookup(published, row) : row);
    const classSchedule = view.classSchedule.map(row => {
      if (!Array.isArray(row)) return row;
      const [id, startAt, endAt, estimatedTime] = row;
      return { ...lookup(published, id), startAt, endAt, estimatedTime };
    });
    const classes = index(classSchedule);
    return { ...view, lessonRefs: false, draft, classSchedule, exchangeOptions: view.exchangeOptions.map(id => lookup(classes, id)) };
  }
  // A lost answer can outlive the window. Only a lookup token is kept, by the server's scope (school + account +
  // employment). A command or its payload is never kept and never sent again (C7). The key is the one the earlier
  // screens used, so that an answer lost there can still be looked up here.
  const storageKey = scope => 'tm.tt.receipt.v1.' + scope;
  const pendingByScope = new Map();
  function recall(scope) {
    let record = pendingByScope.get(scope);
    try { record = JSON.parse(localStorage.getItem(storageKey(scope))) || record; } catch (_) {}
    if (!record || !/^[a-f0-9]{32}$/.test(record.requestId) || !/^[A-Za-z]{1,48}$/.test(record.expectedAction)
      || (record.termId != null && !/^\d{4}-[12]$/.test(record.termId))) return null;
    return { action: 'result', scope, requestId: record.requestId, termId: record.termId, expectedAction: record.expectedAction };
  }
  function remember({ scope, requestId: id, termId, action }) {
    const record = { requestId: id, termId, expectedAction: action };
    pendingByScope.set(scope, record);
    try { localStorage.setItem(storageKey(scope), JSON.stringify(record)); } catch (_) {}
  }
  function release({ scope, requestId: id }) {
    if (pendingByScope.get(scope)?.requestId === id) pendingByScope.delete(scope);
    try {
      const key = storageKey(scope);
      if (JSON.parse(localStorage.getItem(key))?.requestId === id) localStorage.removeItem(key);
    } catch (_) {}
  }

  /* One session of the window with the server.
     call(route, body) -> { status, body, unknown } (tool-window.js `dataCall`, or the practice server).
     changed(state) is called with a new state object whenever something changes:
       view     the last good answer (kept on screen while a read fails, C6)
       busy     a command is on its way
       readAt   'HH:MM' of the last good answer
       trouble  null | 'read' (a read failed) | 'lost' (a write has no answer) | 'empty' (the lookup found no record yet)
       pending  the lookup of a write without an answer; while it is set nothing is written
       ended    the account behind the window changed: the window closes
     read/write/query answer { ok, view, result, error }. */
  function createSession(call, changed, options = {}) {
    const local = options.local === true;
    const S = { view: null, busy: false, readAt: '', trouble: null, pending: null, ended: false };
    let lock = null, alive = true, chosenTerm = null;
    const emit = () => { if (alive) changed({ ...S }); };
    const fail = (error, extra) => ({ ok: false, error, ...extra });

    async function send(command, mutation) {
      if (!alive || S.ended) return fail('gone');
      if (lock) return fail('busy');
      if (mutation && !local) {
        const unresolved = recall(command.scope);
        if (unresolved) { S.pending = unresolved; S.trouble = S.trouble === 'empty' ? 'empty' : 'lost'; emit(); return fail('lost'); }
        remember(command);
      }
      lock = command; S.busy = true; emit();
      let response = null, next = null;
      try {
        const { expectedAction, empty, ...wire } = command;
        response = await call(ROUTE, wire);
        next = expand(response && response.body);
      } catch (_) { response = null; next = null; }
      if (!alive) return fail('gone');
      lock = null; S.busy = false;
      const { action, scope, requestId: id, termId } = command;
      // A missing answer is not a refused command. The next press only looks the first one up.
      const silent = !response || !response.status || response.unknown || response.status >= 500 || next?.error === 'unknown'
        || (response.status === 200 && (!next?.scope || (mutation && (next.receipt?.requestId !== id || next.receipt?.action !== action))));
      if (silent) {
        if (mutation && !local) { S.pending = { action: 'result', scope, requestId: id, termId, expectedAction: action }; S.trouble = 'lost'; }
        else S.trouble = action === 'result' ? 'lost' : 'read';
        emit();
        return fail(mutation || action === 'result' ? 'lost' : 'failed');
      }
      if (mutation && !local) release(command);
      if (response.status !== 200) {
        const code = response.status === 401 ? 'signin' : response.status === 403 ? 'denied' : next?.error || 'failed';
        if (action === 'read') S.trouble = 'read';
        emit();
        return fail(code);
      }
      // Another employment or account answered: what is on screen is not this answer's.
      if ((scope || S.view?.scope) && next.scope !== (scope || S.view.scope) && action !== 'confirmSchool') {
        S.ended = true; S.view = null; emit();
        return fail('signin');
      }
      S.readAt = korea(Date.now()).slice(11, 16);
      if (action === 'result') {
        const receipt = next.receipt;
        if (!receipt || receipt.requestId !== id || receipt.action !== command.expectedAction) {
          // The first request may never have reached the server, or is still on its way. Nothing is sent again.
          S.view = next; S.pending = { ...command, empty: !receipt }; S.trouble = 'empty'; emit();
          return fail('empty');
        }
        release(command);
      } else if (action === 'read' && !local) {
        const saved = recall(next.scope);
        if (saved) { S.view = next; S.pending = saved; S.trouble = 'lost'; emit(); return fail('lost'); }
      }
      S.view = next; S.pending = null; S.trouble = null; emit();
      return { ok: true, view: next, result: next.result, receipt: next.receipt };
    }
    const base = (action, payload) => ({ action, payload, version: S.view.version, scope: S.view.scope, termId: S.view.term?.id });
    const api = {
      read(termId) {
        if (termId !== undefined) chosenTerm = termId || null;
        return send({ action: 'read', ...(chosenTerm ? { termId: chosenTerm } : {}) }, false);
      },
      chosenTerm: () => chosenTerm,
      // A write. After 'stale' or 'denied' the window reads again, so that the page and the menu are current.
      async write(action, payload = {}) {
        if (!S.view) return fail('failed');
        const done = await send({ ...base(action, payload), requestId: requestId() }, true);
        if (!done.ok && (done.error === 'stale' || done.error === 'denied')) await api.read();
        return done;
      },
      async query(action, payload = {}) {
        if (!S.view) return fail('failed');
        const done = await send(base(action, payload), false);
        if (!done.ok && (done.error === 'stale' || done.error === 'denied')) await api.read();
        return done;
      },
      // Looks up the write that has no answer. Nothing is sent again.
      check: () => S.pending ? send(S.pending, false) : Promise.resolve(fail('failed')),
      // Gives the lookup up: the page is read again and shows what the server has.
      drop() {
        if (S.pending) release(S.pending);
        S.pending = null; S.trouble = null;
        return api.read();
      },
      state: () => ({ ...S }),
      dispose() { alive = false; lock = null; }
    };
    return api;
  }

  TT.Core = {
    ROUTE, korea, add, weekday, monday, weekDays, md, mdw, dayOf, hm, stamp, defaultWeek, canMove,
    groupsOf, team, teaches, sameGroups, inWeek, byTime, started, overlaps, homeRooms, awayRoom, periods, periodTimes,
    lessonsOf, going, involves, requestLists, requestOf, deskLists, flat, same, draftDiff, clashes, latestNotice, changedIds,
    counts, manager, roleName, menu, home, grades,
    nextLesson, lockedWhy, swapWhy, exchangeCells, myClash, myClasses, classLessons,
    expand, createSession
  };
})();
