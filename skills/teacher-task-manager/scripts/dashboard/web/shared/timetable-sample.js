// Per-window practice data. Never forward a command to an authenticated host.
(() => {
  'use strict';
  const T = window.TMTimetableText;
  const offset = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
  const at = (day, time) => day + 'T' + time + ':00+09:00';
  const error = (code = 'sampleOnly') => ({ status: code === 'sampleOnly' ? 403 : 409, body: { error: code } });
  const sameTime = (a, b) => a.day === b.day && a.period === b.period;
  const overlaps = (a, b) => sameTime(a, b) && (a.teacher === b.teacher || a.room === b.room ||
    (a.grade === b.grade && a.group === b.group));
  const find = (rows, id) => rows.find(x => x.id === id);
  const replace = (list, row) => [row, ...list.filter(x => x.id !== row.id)];

  function create() {
    const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    const weekday = (new Date(today).getUTCDay() + 6) % 7;
    const monday = offset(today, (weekday > 4 ? 7 : 0) - weekday);
    const day = n => offset(monday, n);
    const month = +monday.slice(5, 7);
    const year = +monday.slice(0, 4) - (month < 3 ? 1 : 0);
    const half = month >= 3 && month < 8 ? 1 : 2;
    const term = { id: year + '-' + half, year, half, start: day(-7), end: day(11) };
    const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString();

    // Synthetic names from scripts/timetable-dev/fixtures.js. No account identifiers.
    const staff = ['김예시', '박예시', '윤예시', '한예시', '송예시', '이예시', '최예시']
      .map((name, i) => ({ id: 'sample-' + i, name, post: 'post-' + i }));
    const subjects = ['국어', '수학', '영어', '사회', '과학', '체육', '미술'];
    const teacherRef = t => ({ teacher: t.id, teacherName: t.name, post: t.post });
    const [teacher, , , coordinator] = staff;
    let me = teacher, version = 3, edition = 1;
    const bells = ['09:00', '09:55', '10:50', '11:45', '13:30', '14:25', '15:20'].map((start, i) => ({
      grade: 1, period: i + 1, start, end: ['09:45', '10:40', '11:35', '12:30', '14:15', '15:10', '16:05'][i]
    }));
    const timed = x => {
      const bell = bells.find(b => b.grade === x.grade && b.period === x.period);
      return { ...x, startAt: at(x.day, bell?.start || '09:00'), endAt: at(x.day, bell?.end || '09:45'), estimatedTime: !bell };
    };
    const demands = [], units = [], placements = [];
    let published = [];
    for (const group of [1, 2, 3]) {
      for (const [i, subject] of subjects.entries()) {
        const id = group + '-' + i, room = String(100 + group);
        const course = { grade: 1, group, room, subject, ...teacherRef(staff[i]) };
        demands.push({ ...course, id, hours: 5 });
        for (let d = 0; d < 5; d++) {
          const unit = id + '-' + d;
          const period = 1 + (i + 14 - 2 * (group - 1) - d) % 7;
          units.push({ id: unit, demands: [id], length: 1 });
          placements.push({ id: unit, weekday: d + 1, period, lock: 'none' });
          for (const n of [-7, 0, 7]) {
            published.push({ ...course, id: unit + '/' + n, rev: 1, day: day(n + d), period });
          }
        }
      }
    }
    const lesson = (i, d, week = 0) => find(published, '1-' + i + '-' + d + '/' + week);
    const oldLesson = { ...lesson(0, 4, -7), ...teacherRef(staff[1]) };
    const upcoming = weekday === 4 && Date.now() >= Date.parse(at(day(4), '08:50')) ? 7 : 0;
    const incoming = lesson(1, 4, upcoming), own = lesson(0, 4, upcoming);
    const open = lesson(2, 4, upcoming), waiting = lesson(6, 4, upcoming);
    const agreed = lesson(4, 4, upcoming), partner = lesson(5, 4, upcoming);
    const requests = [
      { id: 'swap', kind: 'swap', lesson: incoming, other: own, actor: incoming.teacher, at: ago(8),
        status: 'pending', answers: { [incoming.teacher]: true } },
      { id: 'open', kind: 'cover', lesson: open, actor: open.teacher, absent: open.teacher, at: ago(20),
        status: 'recruiting', mode: 'open', round: 1, opensAt: ago(15), closesAt: at(open.day, '08:50'), applicants: [] },
      { id: 'pending', kind: 'cover', lesson: waiting, actor: waiting.teacher, absent: waiting.teacher,
        at: ago(30), status: 'pending', applicants: [] },
      { id: 'agreed', kind: 'swap', lesson: agreed, other: partner, actor: agreed.teacher, at: ago(55),
        status: 'agreed', answers: { [agreed.teacher]: true, [partner.teacher]: true } },
      { id: 'done', kind: 'cover', lesson: oldLesson, actor: oldLesson.teacher, absent: oldLesson.teacher,
        at: at(day(-5), '09:30'), status: 'published', mode: 'private', round: 1, ...teacherRef(teacher), applicants: [teacher.id] }
    ];
    const history = [{ action: 'publish', version: 2, actor: coordinator.name, at: at(day(-4), '13:00'),
      before: [oldLesson], after: [lesson(0, 4, -7)] }];
    const original = lesson(3, 2), revised = { ...original, room: '301', rev: version };
    let draft = published.map(x => x === original ? revised : x);
    const notices = staff.map(t => ({ id: 'edition-1', recipient: t.id, kind: 'publish', edition, at: history[0].at,
      before: history[0].before, after: history[0].after, confirmedAt: t === staff[1] ? ago(90) : null,
      readAt: t === staff[1] ? ago(95) : null }));
    history.unshift({ action: 'save', actor: coordinator.name, at: ago(60), version, before: [original], after: [revised] });
    for (const r of requests.slice(0, 4).reverse()) {
      notices.unshift({ id: 'note-' + r.id, recipient: ['open', 'swap'].includes(r.id) ? teacher.id : coordinator.id,
        kind: r.mode ? 'recruit' : r.kind, request: r.id, at: r.at });
    }

    const examName = half + T.term + ' ' + T.examTest;
    const slots = [1, 2, 3].map((group, i) => ({
      id: 'exam-' + group, kind: 'exam', grade: 1, group, groups: [group], subject: subjects[1], room: String(100 + group),
      period: 1, day: day(10), start: bells[0].start, end: bells[0].end, homerooms: [], except: [],
      duties: [teacherRef(staff[i]), teacherRef(staff[3 + i])]
    }));
    const exams = [{ id: 'exam', name: examName, publishedName: examName, grade: 1, edition: 1, slots: structuredClone(slots),
      published: slots, prior: [], exclusions: [], homeroom: 'avoid', subjectRule: 'avoid', repeat: 'avoid' }];
    const rooms = ['301', '302'].map(name => ({ grade: 1, name, capacity: 30 }));
    const bookings = [{ id: 'booking', day: day(4), period: 1, teacher: teacher.id, room: '302' }];
    const agendas = [{ day: day(10), grade: 1, title: examName }];
    const collections = [], holidays = [], actuals = {};

    function candidates(r) {
      return staff.filter(t => t.id !== r.absent).map(t => {
        const rows = draft.filter(x => x.teacher === t.id);
        const periods = rows.filter(x => x.day === r.lesson.day).map(x => x.period);
        let consecutive = 1;
        for (const step of [-1, 1]) {
          for (let p = r.lesson.period + step; periods.includes(p); p += step) consecutive++;
        }
        const first = offset(r.lesson.day, 1 - new Date(r.lesson.day).getUTCDay());
        return { ...teacherRef(t), eligible: !periods.includes(r.lesson.period), applied: r.applicants.includes(t.id),
          count: requests.filter(a => a.teacher === t.id && ['approved', 'published'].includes(a.status)).length,
          weekly: rows.filter(x => x.day >= first && x.day <= offset(first, 4)).length, consecutive };
      }).sort((a, b) => b.eligible - a.eligible || a.count - b.count || a.weekly - b.weekly || a.consecutive - b.consecutive);
    }

    function requestView(r) {
      const manager = me === coordinator, id = me.id;
      const rows = r.kind === 'cover' ? candidates(r) : [];
      const applied = !!r.applicants?.includes(id);
      const recruiting = r.status === 'recruiting' && Date.parse(r.opensAt) <= Date.now() && Date.now() < Date.parse(r.closesAt);
      const canRecruit = manager && r.kind === 'cover' && ['pending', 'expired'].includes(r.status);
      const independent = ![r.actor, r.lesson.teacher, r.other?.teacher, r.teacher].includes(id);
      return { ...r, applied, candidates: manager ? rows : [], canRecruit, canDirect: canRecruit && !r.round && independent,
        canDecide: manager && independent && (['agreed', 'reserved'].includes(r.status) ||
          (r.status === 'recruiting' && r.mode === 'open' && Date.now() >= Date.parse(r.closesAt))),
        canWithdraw: (r.actor === id && ['pending', 'recruiting', 'reserved', 'agreed'].includes(r.status)) ||
          (applied && (recruiting || r.status === 'reserved')),
        canReply: r.kind === 'swap' ? r.status === 'pending' && r.other.teacher === id : recruiting && r.target === id,
        canClaim: recruiting && r.mode !== 'private' && !applied && rows.some(x => x.teacher === id && x.eligible) };
    }

    function view(result, receipt) {
      const manager = me === coordinator;
      const classSchedule = published.map(timed);
      const mine = notices.filter(n => n.recipient === me.id);
      const myDuties = exams.flatMap(e => e.published.flatMap(s => s.duties.flatMap((d, index) =>
        d?.teacher === me.id ? [{ ...s, name: e.publishedName, index }] : [])));
      const totals = demands.map(({ id, hours }) => {
        const assigned = units.filter(u => u.demands.includes(id) && find(placements, u.id)).length;
        return { id, hours, assigned, remaining: hours - assigned };
      });
      const planner = { myDuties, rooms, agendas, courses: [], roster: [], collections: collections.map(c => ({ ...c, responses: c.responses
        .filter(r => manager || c.visibility === 'school' || r.teacher === me.id).map(r => ({ ...r, mine: r.teacher === me.id })) })),
        bookings: bookings.map(b => ({ ...b, mine: b.teacher === me.id })), transfers: [],
        ...(manager && { exams, demands, units, placements, totals, bells, holidays, blocks: [], jointApprovals: [] }) };
      const body = {
        scope: me.id, sample: true, me, today, school: '예시중학교', admin: false, version, edition, term, terms: [term],
        canPlan: manager, canPublish: manager, canCover: manager, canApprove: manager, canExam: manager, canCreateTerm: false,
        grant: manager ? { termId: term.id, start: term.start, end: term.end, grade: 1, version: 1,
          plan: true, publish: true, cover: true, approve: true, exam: true, direct: true } : null,
        personal: classSchedule.filter(x => x.teacher === me.id), classSchedule,
        exchangeOptions: classSchedule.filter(x => x.teacher !== me.id),
        staff: manager ? staff : [], draft: manager ? draft : [], published: manager ? published : [],
        history: manager ? history : [], actuals, planner, result, receipt,
        requests: requests.filter(r => manager || [r.actor, r.lesson.teacher, r.other?.teacher, r.teacher, r.target].includes(me.id) ||
          r.applicants?.includes(me.id) || (r.status === 'recruiting' && r.mode !== 'private')).map(requestView),
        notices: mine.map(n => ({ ...n, latest: n.edition === edition })),
        confirmations: manager ? notices.filter(n => n.edition === edition).map(n => ({ ...n, teacherName: find(staff, n.recipient).name })) : []
      };
      return { status: 200, body: structuredClone(body) };
    }

    // Only the table preview is available, with no file or print operation.
    function report(p) {
      if (!['class', 'teacher', 'room'].includes(p.format)) return error();
      if (p.from > p.to || p.cumulativeFrom > p.to) return error('dateRange');
      const all = (p.source === 'draft' ? draft : published).filter(x => x.day <= p.to &&
        ['grade', 'group', 'teacher', 'room'].every(k => !p[k] || p[k] === x[k]));
      const tally = rows => ({
        hours: rows.filter(x => x.day >= p.from).length,
        cumulative: rows.filter(x => x.day >= p.cumulativeFrom).length,
        actual: rows.filter(x => x.day >= p.from && actuals[x.id] === true).length
      });
      const aggregate = fields => {
        const groups = new Map();
        for (const x of all) {
          const key = JSON.stringify(fields.map(k => x[k]));
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(x);
        }
        return [...groups.values()].map(rows => ({ ...rows[0], ...tally(rows) }));
      };
      const sort = x => p.format === 'class' ? x.grade + '-' + x.group : p.format === 'teacher' ? x.teacherName : x.room;
      const rows = all.filter(x => x.day >= p.from)
        .sort((a, b) => sort(a).localeCompare(sort(b), 'ko', { numeric: true }) || a.day.localeCompare(b.day) || a.period - b.period)
        .map(x => [x.day, x.period, x.grade, x.group, x.subject, x.teacherName, x.room, actuals[x.id]]);
      return view({ ...tally(all), term: term.id, edition, source: p.source, format: p.format, generatedAt: ago(0),
        columns: ['day', 'period', 'grade', 'group', 'subject', 'teacher', 'room', 'taught'], rows,
        byClass: aggregate(['grade', 'group', 'subject']), byTeacher: aggregate(['teacher']) });
    }

    async function call(route, body = {}) {
      if (route !== '/v1/data/timetable') return error();
      const { action, requestId, payload: p = {} } = body;
      if (action === 'read') return view();
      if (!body.scope || body.version == null) return error();
      if (body.scope !== me.id || body.version !== version) return error('stale');
      const manager = me === coordinator;
      if (manager && action === 'exportRows') return report(p);
      const next = version + 1, now = ago(0);
      const event = { action, actor: me.name, version: next, at: now, reason: p.reason };
      const notify = (kind, recipient, data) => notices.unshift({ id: 'notice-' + next, recipient, kind, at: now, ...data });
      const inTerm = date => date >= term.start && date <= term.end;
      const changed = (rows, ids, after) => [...rows.filter(x => !ids.includes(x.id)), ...after];
      const conflict = (rows, edits) => edits.some(a => rows.some(b => b.id !== a.id && overlaps(a, b)));
      const involved = r => [r.lesson, r.other].filter(Boolean);
      const protectedRow = id => requests.some(r => ['pending', 'agreed', 'approved', 'reserved', 'recruiting'].includes(r.status)
        && involved(r).some(x => x.id === id));
      let result;

      if (action === 'ack') {
        const n = notices.find(x => x.id === p.id && x.recipient === me.id);
        if (!n || (p.edition && (p.edition !== edition || n.edition !== edition))) return error('invalid');
        n.readAt ||= now;
        if (p.edition) n.confirmedAt = now;
      } else if (action === 'swap' || action === 'cover') {
        const lesson = find(published, p.lesson), other = find(published, p.other);
        if (!lesson || (!manager && lesson.teacher !== me.id) || (action === 'swap' &&
          (!other || lesson.teacher !== me.id || other.teacher === me.id || other.group !== lesson.group || other.grade !== lesson.grade))) return error('invalid');
        const rows = action === 'swap' ? [lesson, other] : [lesson];
        if (rows.some(x => protectedRow(x.id) || x.rev !== find(draft, x.id)?.rev)) return error('conflict');
        const id = 'request-' + next;
        requests.unshift({ id, actor: me.id, kind: action, status: 'pending', at: now, lesson, reason: p.reason,
          ...(action === 'swap' ? { other, answers: { [me.id]: true } } : { absent: lesson.teacher, applicants: [] }) });
        notify(action, action === 'swap' ? other.teacher : coordinator.id, { request: id });
      } else if (['reply', 'recruit', 'claim', 'withdraw', 'decide'].includes(action)) {
        const r = find(requests, p.id);
        if (!r) return error('invalid');
        const state = requestView(r);
        const candidate = state.candidates.find(x => x.teacher === p.teacher && x.eligible);
        if (action === 'withdraw' && state.canWithdraw) {
          if (state.applied) {
            r.applicants = r.applicants.filter(id => id !== me.id);
            if (r.status === 'reserved') r.status = 'expired';
          } else r.status = 'withdrawn';
        } else if (action === 'reply' && state.canReply && r.kind === 'swap') {
          r.answers[me.id] = p.accept;
          r.status = p.accept ? 'agreed' : 'rejected';
        } else if (action === 'reply' && state.canReply && !p.accept) {
          r.status = 'expired';
        } else if ((action === 'claim' && state.canClaim) || (action === 'reply' && state.canReply && p.accept)) {
          r.applicants.push(me.id);
          if (r.mode !== 'open') Object.assign(r, teacherRef(me), { status: 'reserved',
            expiresAt: new Date(Date.now() + r.holdMinutes * 60000).toISOString() });
        } else if (action === 'recruit' && state.canRecruit) {
          if (!['private', 'first', 'open'].includes(p.mode) || (p.mode === 'private' && !candidate) ||
            !(Date.parse(p.closesAt) > Date.parse(p.opensAt || now) && Date.parse(p.closesAt) > Date.now())) return error('invalid');
          Object.assign(r, { status: 'recruiting', round: (r.round || 0) + 1, mode: p.mode, applicants: [],
            opensAt: p.opensAt || now, closesAt: p.closesAt, holdMinutes: p.holdMinutes || 30, target: p.teacher,
            teacher: null, teacherName: null, expiresAt: null });
        } else if (action === 'decide' && (state.canDecide || state.canDirect)) {
          if (!p.approve) r.status = 'rejected';
          else {
            const before = involved(r);
            const move = (a, b) => ({ ...a, day: b.day, period: b.period, rev: next });
            if (r.kind === 'cover' && (!candidate || candidate.teacher === me.id || (!state.canDirect && !candidate.applied))) return error('conflict');
            const after = r.other ? [move(r.lesson, r.other), move(r.other, r.lesson)]
              : [{ ...r.lesson, ...teacherRef(find(staff, p.teacher)), rev: next }];
            const rows = changed(draft, before.map(x => x.id), after);
            if (conflict(rows, after)) return error('conflict');
            draft = rows;
            Object.assign(event, { before, after });
            if (state.canDirect) r.mode = 'direct';
            if (r.kind === 'cover') Object.assign(r, teacherRef(find(staff, p.teacher)));
            r.status = 'approved';
          }
        } else return error();
        Object.assign(event, { kind: r.kind, status: r.status });
        const recipients = manager ? [r.actor, r.other?.teacher, r.teacher, r.target, ...(r.mode === 'open' || r.mode === 'first' ? [teacher.id] : [])] : [coordinator.id];
        for (const id of new Set(recipients)) if (id && id !== me.id) notify(action, id, { request: r.id });
      } else if (action === 'booking') {
        const rows = Array.from({ length: p.weeks }, (_, i) => ({
          id: 'booking-' + next + '-' + i, day: offset(p.day, 7 * i), period: p.period, room: p.room, teacher: me.id
        }));
        if (!rows.length || rows.some(x => !inTerm(x.day))) return error('invalid');
        if (rows.some(x => [...bookings, ...published].some(b => b.room === x.room && sameTime(b, x)))) return error('roomTaken');
        bookings.push(...rows);
      } else if (action === 'bookingCancel') {
        const i = bookings.findIndex(x => x.id === p.id && x.teacher === me.id);
        if (i < 0) return error('invalid');
        bookings.splice(i, 1);
      } else if (action === 'respond') {
        const c = find(collections, p.id);
        if (!c || c.until < today) return error('invalid');
        c.responses = replace(c.responses, { id: me.id, ...teacherRef(me), value: p.value });
      } else if (!manager) return error();
      else if (action === 'save' || action === 'remove') {
        const original = find(draft, p.id);
        if (p.id && !original) return error('invalid');
        if (protectedRow(p.id)) return error('conflict');
        event.before = original ? [original] : [];
        event.after = [];
        if (action === 'save') {
          const t = find(staff, p.teacher);
          if (!t || !inTerm(p.day) || !p.subject?.trim() || !p.room?.trim()) return error('invalid');
          const { day, period, grade, group, subject, room } = p;
          event.after.push({ day, period, grade, group, subject, room, id: p.id || 'new-' + next, rev: next, ...teacherRef(t) });
        }
        if (conflict(draft, event.after)) return error('conflict');
        draft = changed(draft, [p.id], event.after);
      } else if (action === 'publish') {
        const selected = x => p.ids.includes(x.id);
        if (!p.ids?.length) return error('invalid');
        const approved = requests.filter(r => r.status === 'approved' && involved(r).some(selected));
        if (approved.some(r => !involved(r).every(selected))) return error('partial');
        const before = published.filter(selected), after = draft.filter(selected);
        const rows = changed(published, p.ids, after);
        if (conflict(rows, after)) return error('conflict');
        published = rows;
        edition++;
        approved.forEach(r => { r.status = 'published'; });
        Object.assign(event, { before, after });
        for (const t of staff) notify('publish', t.id, { edition, before, after });
      } else if (action === 'room') {
        if (rooms.some(r => r.name === p.name)) return error('duplicate');
        rooms.push({ ...p });
      } else if (action === 'agenda') agendas.push({ ...p });
      else if (action === 'collection') collections.push({ ...p, id: 'collection-' + next, responses: [] });
      else if (action === 'actual') {
        const row = find(published, p.id);
        if (!row || row.day > today) return error('invalid');
        Object.assign(event, { lesson: row, taught: p.taught, previousTaught: actuals[p.id], previousLesson: row });
        actuals[p.id] = p.taught;
      } else if (action === 'bell') {
        if (p.start >= p.end) return error('invalid');
        const old = bells.find(b => b.grade === p.grade && b.period === p.period);
        if (old) Object.assign(old, p);
        else bells.push({ ...p });
      } else if (action === 'holiday') holidays.push({ ...p, id: 'holiday-' + next });
      else if (action === 'holidayRemove') {
        const i = holidays.findIndex(x => x.id === p.id);
        if (i < 0) return error('invalid');
        holidays.splice(i, 1);
      } else if (['unplace', 'lock', 'place'].includes(action)) {
        const unit = find(units, p.id), original = find(placements, p.id);
        if (!unit || (!original && action !== 'place')) return error('invalid');
        if (action === 'lock') original.lock = p.lock;
        else if (action === 'unplace') placements.splice(placements.indexOf(original), 1);
        else {
          const demandFor = id => find(demands, find(units, id).demands[0]);
          const course = demandFor(p.id);
          if (placements.some(x => x.id !== p.id && x.weekday === p.weekday && x.period === p.period &&
            overlaps(course, demandFor(x.id)))) return error('conflict');
          if (original) Object.assign(original, p);
          else placements.push({ ...p });
        }
      } else if (action === 'exam') {
        const exam = find(exams, p.id);
        if (p.id && !exam) return error('invalid');
        if (exam) Object.assign(exam, p);
        else exams.push({ ...p, id: 'exam-' + next, edition: 0, slots: [], published: [], prior: [], exclusions: [] });
        result = { id: p.id || 'exam-' + next };
      } else if (['examSlot', 'examSlotRemove', 'examExclude', 'examDuty', 'examPublish'].includes(action)) {
        const exam = find(exams, p.exam);
        if (!exam) return error('invalid');
        const slot = find(exam.slots, p.id);
        const concurrent = (a, b) => a.day === b.day && a.start < b.end && b.start < a.end;
        const busy = (s, id) => s.except.includes(id) || exam.exclusions.some(x =>
          x.teacher === id && x.day === s.day && (!x.period || x.period === s.period)) ||
          exam.slots.some(x => x !== s && concurrent(s, x) && x.duties.some(d => d?.teacher === id));
        if (action === 'examSlot') {
          if (p.start >= p.end || !inTerm(p.day) || (p.id && !slot)) return error('invalid');
          if (exam.slots.some(x => x !== slot && concurrent(x, p) &&
            (x.room === p.room || x.groups.some(group => p.groups.includes(group))))) return error('conflict');
          const size = p.kind === 'exam' ? 1 + p.assistants : p.kind === 'study' ? 1 : 0;
          if (slot?.duties.slice(size).some(d => d?.locked)) return error('conflict');
          const duties = Array.from({ length: size }, (_, i) => slot?.duties[i] || null);
          exam.slots = replace(exam.slots, { ...p, id: p.id || 'slot-' + next, duties });
        } else if (action === 'examSlotRemove') {
          if (!slot || slot.duties.some(d => d?.locked)) return error('invalid');
          exam.slots = exam.slots.filter(x => x !== slot);
        } else if (action === 'examExclude') {
          exam.exclusions = exam.exclusions.filter(x => x.teacher !== p.teacher || !sameTime(x, p));
          if (!p.remove) exam.exclusions.push({ ...p });
        } else if (action === 'examDuty') {
          const t = find(staff, p.teacher);
          if (!slot || p.index < 0 || p.index >= slot.duties.length || (!p.clear && !t)) return error('invalid');
          if (t && (busy(slot, t.id) || slot.duties.some((d, i) => i !== p.index && d?.teacher === t.id))) return error('conflict');
          slot.duties[p.index] = p.clear ? null : { ...teacherRef(t), locked: p.locked };
        } else {
          if (exam.slots.some(s => s.duties.some(d => !d || busy(s, d.teacher)))) return error('conflict');
          exam.published = structuredClone(exam.slots);
          exam.publishedName = exam.name;
          exam.edition++;
          for (const t of staff) notify('exam', t.id, {});
        }
      } else return error();

      version = next;
      history.unshift(event);
      return view(result, { action, requestId, version, at: now });
    }

    return { call, setRole(key) { me = key === 'coordinator' ? coordinator : teacher; } };
  }

  window.TMTimetableSample = { create };
})();
