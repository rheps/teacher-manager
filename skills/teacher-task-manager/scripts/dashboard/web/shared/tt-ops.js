/* 수업 시간표 관리 (TT-REBUILD-01): the group 「일과 운영」 — 주간 시간표 · 요청 처리 · 공개 · 수업 시수 · 작업 기록.
   Design 5.2. The pages are for a teacher with a timetable role (plan, publish, cover, approve); the server sends the
   draft and the public edition only to them, already narrowed to the grades of the grant.
   Every change shows 지금 / 바꾼 뒤 (or 공개본 / 작업본) before it is sent. A control that cannot be used stays, with
   its reason in words. 승인 and 공개 are different steps. The page object `p` is described in tt-mine.js. */
(function () {
  'use strict';
  const TT = window.TMTT = window.TMTT || {};
  const { useState, useEffect } = window.preactHooks;
  // TABLE-SORT-01 (owner 2026-12-17): a press on a column name orders a list (tm-wire.js TMWire.sort).
  const TS = window.TMWire.sort;
  const heads = (cols, sort, set, labels) => labels.map(([k, label, cls]) => window.preact.h(TS.Head, { key: k, sort, k, label, cols, set, cls }));
  const X = TT.Text, C = TT.Core, P = TT.Parts, M = TT.Mine;
  const { html, Btn, Chip, Card, Empty, Sub, Why, KV, BA, WeekHead, Grid, Row, More, Pages, classLabel, classLong, whenOf, slotOf } = P;
  const O = X.ops, D = X.desk, PB = X.pub, H = X.hours, L = X.log;

  const names = l => C.team(l).map(a => a.teacherName).filter(Boolean).join(' · ');
  const classKeyOf = l => C.groupsOf(l).map(g => l.grade + '-' + g);
  const byClassKey = (a, b) => { const [x, y] = [a.split('-').map(Number), b.split('-').map(Number)]; return x[0] - y[0] || x[1] - y[1]; };
  const classText = key => { const [g, n] = key.split('-').map(Number); return X.classOf(g, n); };
  const rowsOf = v => v.canPlan || v.canPublish ? v.draft || [] : v.published || [];
  const input = (value, set, more = {}) => html`<input class="tt-input" value=${value} onInput=${e => set(e.currentTarget.value)} ...${more} />`;
  const field = (label, control) => html`<label class="tt-field"><span>${label}</span>${control}</label>`;
  const openRequest = (v, id) => (v.requests || []).find(r => C.going(r) && C.lessonsOf(r).some(l => l.id === id)) || null;
  // The words for what stands in the way of a lesson at a slot.
  function clashWords(list) {
    const seen = new Set(), out = [];
    for (const c of list) {
      const what = classLabel(c.lesson) + ' ' + c.lesson.subject;
      const text = c.kind === 'teacher' ? O.clashTeacher(c.name, what) : c.kind === 'class' ? O.clashClass(classLong(c.lesson), c.lesson.subject) : O.clashRoom(c.lesson.room, what);
      if (!seen.has(text)) { seen.add(text); out.push(text); }
    }
    return out;
  }
  const lessonCell = (l, mode, home) => (mode === 'teacher' ? [classLabel(l), C.awayRoom(home, l)] : mode === 'room' ? [classLabel(l), names(l)] : [names(l), C.awayRoom(home, l)]).filter(Boolean).join(' · ');

  /* ---------- 주간 시간표 ---------- */
  function Week({ p }) {
    const { v, week, now } = p;
    const [mode, setMode] = useState('class');
    const [which, setWhich] = useState('');
    const [pick, setPick] = useState(null);           // { id } a lesson, { day, period } an empty cell
    const [form, setForm] = useState('');             // '' | 'edit' | 'add' | 'remove' | 'cover'
    const [f, setF] = useState({});
    const set = (k, val) => setF(old => ({ ...old, [k]: val }));
    const editor = v.canPlan || v.canPublish;
    const work = rowsOf(v), pub = new Map((v.published || []).map(l => [l.id, l]));
    const diff = C.draftDiff(v), changed = new Map(diff.map(d => [d.id, d]));
    const ghosts = diff.filter(d => !d.after).map(d => ({ ...d.before, ghost: true }));
    const all = [...work, ...ghosts];
    const staff = v.staff || [], home = C.homeRooms(all);
    // Another page asked for a lesson: show its class and week, and choose it.
    useEffect(() => {
      const id = p.arg?.lesson, l = id && all.find(x => x.id === id);
      if (!l) return;
      setMode('class'); setWhich(classKeyOf(l)[0]); setPick({ id }); setForm('');
      if (l.day < week || l.day > C.add(week, 4)) p.move(C.monday(l.day));
    }, [p.arg]);
    if (!v.term) return html`<${M.Nothing} p=${p} />`;

    const options = mode === 'class' ? [...new Set(all.flatMap(classKeyOf))].sort(byClassKey).map(k => [k, classText(k)])
      : mode === 'teacher' ? staff.filter(t => all.some(l => C.teaches(l, t.id))).map(t => [t.id, t.name])
      : [...new Set(all.map(l => l.room))].sort((a, b) => a.localeCompare(b, 'ko')).map(r => [r, r]);
    const key = options.some(o => o[0] === which) ? which : options[0]?.[0] || '';
    const shown = C.inWeek(all.filter(l => mode === 'class' ? classKeyOf(l).includes(key) : mode === 'teacher' ? C.teaches(l, key) : C.flat(l.room) === C.flat(key)), week);
    const lesson = pick?.id ? all.find(l => l.id === pick.id) || null : null;
    const slot = pick && !pick.id ? pick : null;
    const lists = C.deskLists(v);
    const covers = (v.requests || []).filter(r => r.kind === 'cover' && r.actor !== undefined && ['pending', 'recruiting', 'reserved', 'expired'].includes(r.status) && (r.canRecruit || r.canDecide || r.canDirect || C.going(r)));
    const swaps = lists.todo.filter(r => r.kind === 'swap');
    const close = () => { setForm(''); setF({}); };
    const choose = next => { setPick(next); close(); };
    const holidays = v.planner?.holidays || [];
    const gradeOfKey = mode === 'class' && key ? Number(key.split('-')[0]) : 0;
    const dayOff = day => { const h = holidays.find(x => x.day === day && (!x.grade || !gradeOfKey || x.grade === gradeOfKey)); return h ? O.holiday(h.label) : ''; };

    const first = editor || v.canCover || v.canApprove ? html`<${Card} title=${O.first}>
      ${!covers.length && !swaps.length && !diff.length ? html`<p class="tt-sub">${O.firstNone}</p>` : null}
      ${covers.length ? html`<div class="tt-lrow"><b>${O.firstCover}</b><${Chip} tone="warn">${covers.length}<//>
        <span>${M.lessonLine(covers[0].lesson)}${covers.length > 1 ? ' ' + O.more(covers.length - 1) : ''}</span><span class="tt-sp"></span>
        <button type="button" class="tt-link" onClick=${() => p.go('week', { lesson: covers[0].lesson.id })}>${O.inGrid}</button>
        <button type="button" class="tt-link" onClick=${() => p.go('desk', { request: covers[0].id })}>${O.toDesk}</button></div>` : null}
      ${swaps.length ? html`<div class="tt-lrow"><b>${O.firstSwap}</b><${Chip} tone="warn">${swaps.length}<//>
        <span>${M.describe(v, swaps[0])}${swaps.length > 1 ? ' ' + O.more(swaps.length - 1) : ''}</span><span class="tt-sp"></span>
        <button type="button" class="tt-link" onClick=${() => p.go('week', { lesson: swaps[0].lesson.id })}>${O.inGrid}</button>
        <button type="button" class="tt-link" onClick=${() => p.go('desk', { request: swaps[0].id })}>${O.toDesk}</button></div>` : null}
      ${diff.length && v.canPublish ? html`<div class="tt-lrow"><b>${O.firstPublish}</b><${Chip} tone="warn">${diff.length}<//>
        <span>${[...new Set(diff.map(d => C.mdw((d.after || d.before).day)))].slice(0, 4).join(' · ')}</span><span class="tt-sp"></span>
        <button type="button" class="tt-link" onClick=${() => p.go('publish')}>${O.toPublish}</button></div>` : null}
    <//>` : null;

    /* the right panel */
    const isPublic = lesson && pub.has(lesson.id);
    const req = lesson ? openRequest(v, lesson.id) : null;
    const blocked = !lesson ? '' : req ? 'request' : lesson.lock && lesson.lock !== 'none' ? 'locked' : lesson.blockId ? 'block' : '';
    const maxPeriod = C.periods(all).length;
    const periodSelect = (val, onPick) => html`<select class="tt-select" value=${val} onChange=${e => onPick(Number(e.currentTarget.value))}>
      ${Array.from({ length: Math.max(maxPeriod, 8) }, (_, i) => html`<option value=${i + 1}>${X.period(i + 1)}</option>`)}</select>`;
    const teacherSelect = (val, onPick, list = staff) => html`<select class="tt-select" value=${val} onChange=${e => onPick(e.currentTarget.value)}>
      <option value=""></option>${list.map(t => html`<option value=${t.teacher || t.id}>${t.name || t.teacherName}</option>`)}</select>`;
    const roomInput = (val, onPick) => html`${input(val, onPick, { list: 'tt-rooms', maxlength: 36 })}
      <datalist id="tt-rooms">${[...new Set([...(v.planner?.rooms || []).map(r => r.name), ...all.map(l => l.room)])].map(r => html`<option value=${r} />`)}</datalist>`;
    const goodDay = day => /^\d{4}-\d\d-\d\d$/.test(day || '') && day >= v.term.start && day <= v.term.end && C.weekday(day) >= 1 && C.weekday(day) <= 5;

    let side;
    if (lesson && form === 'edit') {
      const t = staff.find(x => x.id === f.teacher);
      const next = { ...lesson, day: f.day, period: f.period, subject: (f.subject || '').trim(), room: (f.room || '').trim(),
        teacher: f.teacher, teacherName: t?.name || '' };
      const okDay = goodDay(f.day), full = next.subject && next.room && t;
      const clash = okDay && full ? clashWords(C.clashes(work, next, [lesson.id])) : [];
      const base = pub.get(lesson.id) || lesson;
      const delta = [[O.day, slotOf(base), okDay ? slotOf(next) : '—'], [O.teacher, base.teacherName, next.teacherName], [O.room, base.room, next.room], [O.subject, base.subject, next.subject]]
        .filter(r => r[1] !== r[2]);
      const needReason = isPublic && !(f.reason || '').trim();
      const save = async () => {
        if (!full) { p.say(O.needFields); return; }
        if (needReason) { p.say(O.needReason); return; }
        const done = await p.run('save', { id: lesson.id, day: f.day, period: f.period, grade: lesson.grade, group: lesson.group, subject: next.subject,
          room: next.room, teacher: t.id, post: t.post, ...((f.reason || '').trim() ? { reason: f.reason.trim() } : {}) }, O.saved);
        if (done.ok) close();
      };
      side = html`<${Card} cls="tt-side" title=${O.editTitle}>
        <b class="tt-big">${lesson.subject} · ${classLong(lesson)}</b>
        ${field(O.day, html`<span class="tt-inline"><input type="date" class="tt-input" min=${v.term.start} max=${v.term.end} value=${f.day} onInput=${e => set('day', e.currentTarget.value)} />${periodSelect(f.period, val => set('period', val))}</span>`)}
        ${field(O.teacher, teacherSelect(f.teacher, val => set('teacher', val)))}
        ${field(O.room, roomInput(f.room, val => set('room', val)))}
        ${field(O.subject, input(f.subject, val => set('subject', val), { maxlength: 36 }))}
        ${delta.length ? html`<${BA} head=${[X.ba.what, isPublic ? O.public : X.ba.now, O.work]} rows=${delta} />` : null}
        ${field(isPublic ? O.reasonPublic : X.reasonOptional, input(f.reason || '', val => set('reason', val), { maxlength: 240 }))}
        ${!okDay ? html`<${Why} tone="warn">${O.weekdayOnly}<//>` : clash.length ? clash.map(text => html`<${Why} tone="warn">${text}<//>`) : full ? html`<p class="tt-okl">${O.clear}</p>` : null}
        <div class="tt-acts"><${Btn} primary disabled=${p.off || !okDay || !full || clash.length > 0 || !delta.length} onClick=${save}>${O.save}<//><${Btn} onClick=${close}>${X.cancel}<//></div>
      <//>`;
    } else if (lesson && form === 'remove') {
      const send = async () => {
        if (isPublic && !(f.reason || '').trim()) { p.say(O.needReason); return; }
        const done = await p.run('remove', { id: lesson.id, ...((f.reason || '').trim() ? { reason: f.reason.trim() } : {}) }, O.removedDone);
        if (done.ok) { close(); setPick(null); }
      };
      side = html`<${Card} cls="tt-side" title=${O.removeTitle}>
        <b class="tt-big">${lesson.subject} · ${classLong(lesson)}</b>
        <${KV} rows=${[[X.mine.when, slotOf(lesson)], [O.teacher, names(lesson)], [O.room, lesson.room]]} />
        <p class="tt-sub">${O.removeNote}</p>
        ${field(isPublic ? O.reasonPublic : X.reasonOptional, input(f.reason || '', val => set('reason', val), { maxlength: 240 }))}
        <div class="tt-acts"><${Btn} primary disabled=${p.off} onClick=${send}>${O.removeDo}<//><${Btn} onClick=${close}>${X.cancel}<//></div>
      <//>`;
    } else if (lesson && form === 'cover') {
      const send = async () => {
        const done = await p.run('cover', { lesson: lesson.id, absent: f.absent, ...((f.reason || '').trim() ? { reason: f.reason.trim() } : {}) }, O.coverSent);
        if (!done.ok) return;
        close();
        const made = (done.view.requests || []).find(r => r.kind === 'cover' && C.going(r) && r.lesson.id === lesson.id);
        if (made) p.go('desk', { request: made.id });
      };
      side = html`<${Card} cls="tt-side" title=${O.coverTitle}>
        <b class="tt-big">${lesson.subject} · ${classLong(lesson)}</b>
        <${KV} rows=${[[X.mine.when, slotOf(lesson)], [O.room, lesson.room]]} />
        ${field(O.absent, teacherSelect(f.absent, val => set('absent', val), C.team(lesson)))}
        ${field(X.reasonOptional, input(f.reason || '', val => set('reason', val), { maxlength: 240 }))}
        <p class="tt-sub">${O.coverNote}</p><p class="tt-sub">${O.coverSelfNote}</p>
        <div class="tt-acts"><${Btn} primary disabled=${p.off || !f.absent} onClick=${send}>${O.makeCover}<//><${Btn} onClick=${close}>${X.cancel}<//></div>
      <//>`;
    } else if (lesson) {
      const d = changed.get(lesson.id);
      const base = pub.get(lesson.id);
      const delta = d && d.before && d.after ? [[X.mine.when, slotOf(d.before), slotOf(d.after)], [O.teacher, names(d.before), names(d.after)], [O.room, d.before.room, d.after.room],
        [O.subject, d.before.subject, d.after.subject]].filter(r => r[1] !== r[2]) : [];
      const past = lesson.day < v.today;
      const coverWhy = lesson.ghost ? '' : past ? 'past' : d ? 'changed' : '';
      const begin = kind => {
        setForm(kind);
        setF(kind === 'cover' ? { absent: lesson.teacher, reason: '' }
          : { day: lesson.day, period: lesson.period, teacher: lesson.teacher, room: lesson.room, subject: lesson.subject, reason: '' });
      };
      side = html`<${Card} cls="tt-side" title=${O.picked}>
        <b class="tt-big">${lesson.subject} · ${classLong(lesson)}</b>
        <${KV} rows=${[[X.mine.when, slotOf(lesson)], [O.teacher, names(lesson)], [O.room, lesson.room],
          [O.publicRow, lesson.ghost ? O.removed : !editor ? X.stage.edition(v.edition) : !d ? O.same : !base ? O.fresh : O.differs]]} />
        ${delta.length ? html`<${BA} head=${[X.ba.what, O.public, O.work]} rows=${delta} />` : null}
        ${req ? html`<${Why} tone="warn">${req.status === 'approved' ? O.approvedWait : req.kind === 'cover' ? O.openCover(req.reason) : O.openSwap}<//>` : null}
        ${lesson.ghost ? html`<div class="tt-acts"><${Btn} onClick=${() => p.go('log')}>${X.menu.log}<//></div>` : html`<div class="tt-acts">
          ${req && (req.canRecruit || req.canDecide || req.canDirect) ? html`<${Btn} primary onClick=${() => p.go('desk', { request: req.id })}>${req.kind === 'cover' ? O.arrange : D.approveDo}<//>`
            : req ? html`<${Btn} onClick=${() => p.go('desk', { request: req.id })}>${O.toDesk}<//>`
            : v.canCover ? html`<${Btn} disabled=${!!coverWhy || p.off} onClick=${() => begin('cover')}>${O.makeCover}<//>${coverWhy ? html`<${Why}>${O.why[coverWhy]}<//>` : null}` : null}
          ${v.canPlan ? html`<${Btn} disabled=${!!blocked || p.off} onClick=${() => begin('edit')}>${O.edit}<//>
            <${Btn} disabled=${!!blocked || p.off} onClick=${() => begin('remove')}>${O.remove}<//>
            ${blocked ? html`<${Why}>${O.why[blocked]}<//>` : null}` : html`<${Why}>${O.why.noPlan}<//>`}
        </div>`}
      <//>`;
    } else if (slot && v.canPlan) {
      const gradeList = C.grades(v);
      const cls = mode === 'class' ? key : f.group ? (f.grade || gradeList[0]) + '-' + Number(f.group) : '';
      const teacherId = mode === 'teacher' ? key : f.teacher || '';
      const room = mode === 'room' ? key : (f.room || '').trim();
      const t = staff.find(x => x.id === teacherId);
      const [grade, group] = cls ? cls.split('-').map(Number) : [0, 0];
      const subject = (f.subject || '').trim();
      const full = cls && t && room && subject;
      const next = { id: '', day: slot.day, period: slot.period, grade, group, subject, room, teacher: teacherId, teacherName: t?.name || '' };
      const clash = full ? clashWords(C.clashes(work, next)) : [];
      const save = async () => {
        if (!full) { p.say(O.needFields); return; }
        const done = await p.run('save', { day: slot.day, period: slot.period, grade, group, subject, room, teacher: t.id, post: t.post }, O.saved);
        if (done.ok) { close(); setPick(null); }
      };
      side = html`<${Card} cls="tt-side" title=${O.addTitle}>
        <${KV} rows=${[[X.mine.when, slotOf(slot)]]} />
        ${mode === 'class' ? html`<${KV} rows=${[[O.klass, classText(key)]]} />` : field(O.klass, html`<span class="tt-pair"><select class="tt-select tt-short" aria-label=${X.hours.grade} value=${f.grade || gradeList[0]} onChange=${e => set('grade', Number(e.currentTarget.value))}>
          ${gradeList.map(g => html`<option value=${g}>${X.plan.gradeOf(g)}</option>`)}</select>
          <input type="number" class="tt-input tt-mini" aria-label=${O.klass} min="1" max="99" value=${f.group || ''} onInput=${e => set('group', e.currentTarget.value)} /><${Sub}>${O.klass}<//></span>`)}
        ${field(O.subject, input(f.subject || '', val => set('subject', val), { maxlength: 36 }))}
        ${mode === 'teacher' ? html`<${KV} rows=${[[O.teacher, t?.name || '']]} />` : field(O.teacher, teacherSelect(teacherId, val => set('teacher', val)))}
        ${mode === 'room' ? html`<${KV} rows=${[[O.room, key]]} />` : field(O.room, roomInput(f.room || '', val => set('room', val)))}
        ${clash.length ? clash.map(text => html`<${Why} tone="warn">${text}<//>`) : full ? html`<p class="tt-okl">${O.clear}</p>` : null}
        <div class="tt-acts"><${Btn} primary disabled=${p.off || !full || clash.length > 0} onClick=${save}>${O.save}<//><${Btn} onClick=${() => choose(null)}>${X.cancel}<//></div>
      <//>`;
    } else {
      side = html`<${Card} cls="tt-side" title=${O.picked}><p class="tt-sub">${O.pickHint}</p><//>`;
    }

    const stage = html`<div class="tt-stage">${editor
      ? html`<${Chip} tone=${diff.length ? 'warn' : ''}>${O.draft(diff.length, v.edition)}<//><${Sub}>${O.draftNote(v.edition)}<//>
        ${diff.length && v.canPublish ? html`<button type="button" class="tt-link" onClick=${() => p.go('publish')}>${O.toPublish}</button>` : null}`
      : html`<${Chip} tone=${v.edition ? 'ok' : ''}>${v.edition ? O.publicOnly(v.edition) : X.stage.none}<//>`}</div>`;
    return html`${stage}${first}
      ${!all.length ? html`<${Empty}>${O.noLessons}<//>` : html`<div class="tt-cols"><${Card}>
        <${WeekHead} v=${v} week=${week} move=${p.move}>
          <input type="date" class="tt-input tt-date" aria-label=${O.goDate} title=${O.goDate} min=${v.term.start} max=${v.term.end}
            onChange=${e => { if (e.currentTarget.value) p.move(C.monday(e.currentTarget.value)); }} /><//>
        <div class="tt-week tt-week2"><${Sub}>${O.view}<//>
          <select class="tt-select tt-short" aria-label=${O.view} value=${mode} onChange=${e => { setMode(e.currentTarget.value); setWhich(''); choose(null); }}>
            <option value="class">${O.byClass}</option><option value="teacher">${O.byTeacher}</option><option value="room">${O.byRoom}</option></select>
          <select class="tt-select" aria-label=${O.which} value=${key} onChange=${e => { setWhich(e.currentTarget.value); choose(null); }}>
            ${options.map(o => html`<option value=${o[0]}>${o[1]}</option>`)}</select>
          <span class="tt-sp"></span>${editor ? html`<${Sub}>${O.legend}<//>` : null}</div>
        <${Grid} small week=${week} today=${v.today} periods=${C.periods(shown)} holiday=${dayOff} cell=${(day, period) => {
          const l = shown.find(x => x.day === day && x.period === period && !x.ghost) || shown.find(x => x.day === day && x.period === period);
          if (!l) return null;
          const r = openRequest(v, l.id), d = changed.get(l.id);
          const need = r && r.kind === 'cover' && r.status !== 'approved';
          const tags = need ? [{ t: X.tag.cover, tone: 'a' }] : r ? [{ t: r.status === 'approved' ? X.tag.approved : X.req[r.kind], tone: 'a' }] : d ? [{ t: X.tag.changed, tone: 'b' }] : [];
          return { b: l.subject, s: l.ghost ? O.removedShort : need && !r.teacherName ? D.noTeacher : lessonCell(l, mode, home), tags,
            cls: (need ? 'need ' : '') + (d ? 'chg ' : '') + (l.ghost ? 'cant' : ''), picked: pick?.id === l.id,
            label: [slotOf(l), l.subject, classLabel(l)].join(' '), pick: () => choose(pick?.id === l.id ? null : { id: l.id }) };
        }} empty=${(day, period) => !v.canPlan || !key || day < v.term.start || day > v.term.end ? null
          : { picked: slot?.day === day && slot?.period === period, label: slotOf({ day, period }) + ' ' + O.add,
            pick: () => choose(slot?.day === day && slot?.period === period ? null : { day, period }) }} />
      <//>${side}</div>`}`;
  }

  /* ---------- 요청 처리 ---------- */
  const deskState = r => {
    if (r.kind === 'swap') return r.status === 'agreed' ? { text: D.toDecide, tone: 'warn' } : null;
    if (r.status === 'pending' || r.status === 'expired') return r.canRecruit ? { text: D.noTeacher, tone: 'warn' } : null;
    if (r.status === 'reserved') return { text: D.toConfirm, tone: r.canDecide ? 'warn' : '' };
    if (r.status === 'recruiting' && r.canDecide) return { text: D.closed, tone: 'warn' };
    return null;
  };
  const deskLine = (v, r) => r.kind === 'cover' ? [slotOf(r.lesson), classLabel(r.lesson) + ' ' + r.lesson.subject, X.req.teacherOf(names(r.lesson))].join(' · ')
    : [r.lesson, r.other].map(l => l.teacherName).join(' ↔ ') + ' · ' + classLabel(r.lesson) + ' · ' + slotOf(r.lesson) + ' ↔ ' + slotOf(r.other);
  // 'YYYY-MM-DDTHH:MM' of a Korean clock time, for the deadline box; and back to an instant.
  const boxTime = ms => C.korea(ms).slice(0, 16);
  const instant = box => box ? box + ':00+09:00' : '';
  function DeskBody({ p, r }) {
    const { v, now } = p;
    const [f, setF] = useState({});
    const [candSort, setCandSort] = useState(null);
    const set = (k, val) => setF(old => ({ ...old, [k]: val }));
    const round = r.round ? { round: r.round } : {};
    const who = id => (v.staff || []).find(t => t.id === id)?.name || '';
    const mineToo = r.actor === v.me.id || r.teacher === v.me.id || C.lessonsOf(r).some(l => C.teaches(l, v.me.id));
    // My own request with nobody else holding that role waits for ever: say who can unlock it (owner 2026-12-14).
    const alone = job => mineToo && v.helpers && v.helpers[job] === false ? html`<p class="tt-sub">${D.alone(X.role.job[job])}
      ${v.admin && p.openSettings ? html` <button type="button" class="tt-link" onClick=${p.openSettings}>${X.openSettings}</button>` : null}</p>` : null;
    const reasonBox = (key, label) => field(label, input(f[key] || '', val => set(key, val), { maxlength: 240 }));
    if (r.kind === 'swap') {
      const ended = ['published', 'corrected'].includes(r.status);
      const rows = [r.lesson, r.other].map((l, i) => [l.subject + ' · ' + l.teacherName, slotOf(l), slotOf(i ? r.lesson : r.other)]);
      const people = [r.lesson, r.other].flatMap(l => C.team(l)).filter((a, i, all) => all.findIndex(b => b.teacher === a.teacher) === i);
      // After the exchange each lesson stands at the other's time: what else is there in the draft?
      const draft = v.draft || [], pair = [r.lesson.id, r.other.id];
      const clash = C.going(r) && draft.length ? clashWords([
        ...C.clashes(draft, { ...r.lesson, day: r.other.day, period: r.other.period }, pair),
        ...C.clashes(draft, { ...r.other, day: r.lesson.day, period: r.lesson.period }, pair)]) : [];
      return html`<${BA} head=${ended ? [X.ba.what, X.ba.before, X.ba.after] : null} rows=${rows} />
        <p class="tt-sub">${[X.req.answers + ': ' + people.map(a => a.teacherName + ' ' + (r.answers?.[a.teacher] === true ? X.req.accepted : r.answers?.[a.teacher] === false ? X.req.refused : X.req.waiting)).join(' · '),
          r.reason ? X.req.reason + ': ' + r.reason : ''].filter(Boolean).join(' · ')}</p>
        ${r.status === 'agreed' ? clash.length ? clash.map(text => html`<${Why} tone="warn">${text}<//>`) : html`<p class="tt-okl">${D.clear}</p>` : null}
        ${r.status === 'pending' ? html`<p class="tt-sub">${D.waitOther}</p>` : null}
        ${r.status === 'agreed' && !r.canDecide ? html`<${Why}>${mineToo ? D.own : X.error.denied}<//>${alone('approve')}` : null}
        ${r.canDecide ? html`${reasonBox('reason', X.reasonOptional)}<div class="tt-rowb"><${Sub}>${D.approveNote}<//>
          <${Btn} disabled=${p.off} onClick=${() => p.run('decide', { id: r.id, approve: false, ...((f.reason || '').trim() ? { reason: f.reason.trim() } : {}) }, D.rejected)}>${D.rejectDo}<//>
          <${Btn} primary disabled=${p.off} onClick=${() => p.run('decide', { id: r.id, approve: true, ...((f.reason || '').trim() ? { reason: f.reason.trim() } : {}) }, D.approved)}>${D.approveDo}<//></div>` : null}`;
    }
    const l = r.lesson, cands = r.candidates || [], able = cands.filter(c => c.eligible), applied = cands.filter(c => c.applied);
    const start = Date.parse(l.startAt);
    // Unsorted: the teachers who can take it first, the others under them. Sorted by a column: a teacher who cannot
    // take it has nothing in the four number columns, so stands last there and in name order under 이름.
    const can = get => c => (c.eligible ? get(c) : null);
    const candCols = { name: { type: 'text', get: c => c.teacherName }, weekly: { type: 'num', get: can(c => c.weekly) }, count: { type: 'num', get: can(c => c.count) },
      run: { type: 'num', get: can(c => c.consecutive) }, applied: { type: 'date', get: can(c => (c.applied ? c.appliedAt : null)) } };
    const candRows = candSort ? TS.rows(cands, candCols, candSort) : able.concat(cands.filter(c => !c.eligible));
    const table = cands.length ? html`<table class="tt-ba num"><thead><tr>${heads(candCols, candSort, setCandSort, [['name', D.cand.name], ['weekly', D.cand.weekly], ['count', D.cand.count], ['run', D.cand.run], ['applied', D.cand.applied, 'l']])}</tr></thead>
      <tbody>${candRows.map(c => c.eligible ? html`<tr><td class="nm">${c.teacherName}</td><td>${D.hours(c.weekly)}</td><td>${D.times(c.count)}</td><td>${D.periods(c.consecutive)}</td>
          <td class="l">${c.applied ? D.appliedAt(C.stamp(c.appliedAt)) : D.notApplied}</td></tr>`
        : html`<tr class="dim"><td>${c.teacherName}</td><td colspan="4" class="l">${D.busy}</td></tr>`)}</tbody></table>` : null;
    const meta = html`<p class="tt-sub">${D.meta(r.reason, who(r.actor), whenOf(l))}${r.absent && r.absent !== l.teacher ? ' · ' + O.absent + ': ' + who(r.absent) : ''}</p>`;
    if (r.canRecruit) {
      // The lesson has nobody yet: open it for applications, ask one teacher, or (with the direct right) name one now.
      const mode = f.mode || 'open';
      const preset = (() => { const eve = Date.parse(C.add(l.day, -1) + 'T17:00:00+09:00'); return eve > now + 600000 ? eve : start - 1800000 > now ? start - 1800000 : 0; })();
      const until = f.until ?? (preset ? boxTime(preset) : '');
      const recruit = async () => {
        if (!until) { p.say(D.needDeadline); return; }
        const target = mode === 'private' ? able.find(c => c.teacher === f.target) : null;
        if (mode === 'private' && !target) { p.say(D.needTeacher); return; }
        await p.run('recruit', { id: r.id, mode, closesAt: instant(until), ...(mode === 'first' ? { holdMinutes: Number(f.hold) || 30 } : {}),
          ...(target ? { teacher: target.teacher, post: target.post } : {}) }, D.recruited);
      };
      const direct = async () => {
        const target = able.find(c => c.teacher === f.direct);
        if (!target) { p.say(D.needTeacher); return; }
        if (!(f.directReason || '').trim()) { p.say(O.needReason); return; }
        await p.run('decide', { id: r.id, approve: true, teacher: target.teacher, post: target.post, reason: f.directReason.trim() }, D.directed);
      };
      const pickOne = (val, key) => html`<select class="tt-select" value=${val || ''} onChange=${e => set(key, e.currentTarget.value)}>
        <option value=""></option>${able.map(c => html`<option value=${c.teacher}>${c.teacherName}</option>`)}</select>`;
      return html`${meta}${table}
        <div class="tt-two">
          <div><b>${D.recruit}</b>
            ${field(D.method, html`<select class="tt-select" value=${mode} onChange=${e => set('mode', e.currentTarget.value)}>
              <option value="open">${X.req.mode.open}</option><option value="first">${X.req.mode.first}</option><option value="private">${X.req.mode.private}</option></select>`)}
            ${mode === 'private' ? field(D.who, pickOne(f.target, 'target')) : null}
            ${field(D.until, html`<input type="datetime-local" class="tt-input" value=${until} max=${boxTime(start)} onInput=${e => set('until', e.currentTarget.value)} />`)}
            ${mode === 'first' ? field(D.hold + ' (' + D.holdUnit + ')', html`<input type="number" class="tt-input tt-num" min="1" max="1440" value=${f.hold || 30} onInput=${e => set('hold', e.currentTarget.value)} />`) : null}
            <div class="tt-acts row"><${Btn} primary disabled=${p.off} onClick=${recruit}>${D.recruitDo}<//></div></div>
          <div><b>${D.direct}</b> <${Sub}>${D.directHint}<//>
            ${r.canDirect ? html`${field(D.who, pickOne(f.direct, 'direct'))}${reasonBox('directReason', X.reasonRequired)}
              <div class="tt-acts row"><${Btn} disabled=${p.off} onClick=${direct}>${D.directDo}<//></div>`
              : html`<${Why}>${mineToo ? D.own : D.directNo}<//>${alone('cover')}`}</div>
        </div>`;
    }
    if (r.status === 'reserved') {
      return html`${meta}<p class="tt-sub">${D.reserved(r.teacherName || '', r.expiresAt ? C.stamp(r.expiresAt) : '')}</p>
        ${r.canDecide ? html`<div class="tt-rowb"><${Btn} disabled=${p.off} onClick=${() => p.run('decide', { id: r.id, approve: false, ...round }, D.rejected)}>${D.rejectDo}<//>
          <${Btn} primary disabled=${p.off} onClick=${() => p.run('decide', { id: r.id, approve: true, ...round }, D.confirmed)}>${D.confirmDo}<//></div>`
          : html`<${Why}>${mineToo ? D.own : ''}<//>${alone('cover')}`}`;
    }
    if (r.status === 'recruiting') {
      const eligible = applied.filter(c => c.eligible);
      const choice = f.choice || eligible[0]?.teacher || '';
      const other = eligible.length && choice !== eligible[0].teacher;
      const confirm = async () => {
        const target = eligible.find(c => c.teacher === choice);
        if (!target) { p.say(D.needTeacher); return; }
        if (other && !(f.reason || '').trim()) { p.say(O.needReason); return; }
        await p.run('decide', { id: r.id, approve: true, ...round, ...(other ? { teacher: target.teacher, post: target.post, reason: f.reason.trim() } : {}) }, D.confirmed);
      };
      return html`${meta}<p class="tt-sub">${[X.req.mode[r.mode], X.req.until(C.stamp(r.closesAt)), D.applicants(applied.length)].join(' · ')}</p>${table}
        ${r.canDecide ? html`${field(D.who, html`<select class="tt-select" value=${choice} onChange=${e => set('choice', e.currentTarget.value)}>
            ${eligible.map(c => html`<option value=${c.teacher}>${c.teacherName}</option>`)}</select>`)}
          ${other ? html`<${Why}>${D.pickOther}<//>${reasonBox('reason', X.reasonRequired)}` : null}
          <div class="tt-rowb"><${Btn} disabled=${p.off} onClick=${() => p.run('decide', { id: r.id, approve: false, ...round }, D.rejected)}>${D.rejectDo}<//>
            <${Btn} primary disabled=${p.off || !eligible.length} onClick=${confirm}>${D.confirmDo}<//></div>`
          : html`<p class="tt-sub">${r.mode === 'open' ? D.waitClose(C.stamp(r.closesAt)) : ''}</p>`}`;
    }
    return html`${meta}${r.teacherName ? html`<${KV} rows=${[[D.substitute, r.teacherName]]} />` : null}`;
  }
  function Desk({ p }) {
    const { v } = p;
    const [open, setOpen] = useState(p.arg?.request || '');
    const [showEnded, setShowEnded] = useState(false);
    const lists = C.deskLists(v);
    useEffect(() => { if (p.arg?.request) setOpen(p.arg.request); }, [p.arg]);
    useEffect(() => { if (open && lists.ended.some(r => r.id === open)) setShowEnded(true); }, [open]);
    if (!v.term) return html`<${M.Nothing} p=${p} />`;
    if (!lists.todo.length && !lists.waiting.length && !lists.ended.length) return html`<${Empty}>${D.emptyAll}<//>`;
    const row = r => {
      const state = deskState(r) || M.stateOf(v, r);
      return html`<${Row} key=${r.id} open=${open === r.id} toggle=${() => setOpen(open === r.id ? '' : r.id)} kind=${X.req[r.kind]} text=${deskLine(v, r)}
        chips=${html`<${Chip} tone=${state.tone}>${state.text}<//>`} time=${C.stamp(r.at)}><${DeskBody} key=${r.id + r.status + (r.round || 0)} p=${p} r=${r} /><//>`;
    };
    return html`<${Card} title=${D.todo} small=${lists.todo.length || ''}>${lists.todo.length ? html`<${Pages} rows=${lists.todo} draw=${row} arrows label=${D.todo + ' 쪽'} focus=${open} />` : html`<p class="tt-sub">${D.emptyTodo}</p>`}<//>
      <${Card} title=${D.waiting} small=${lists.waiting.length || ''}>${lists.waiting.length ? html`<${Pages} rows=${lists.waiting} draw=${row} arrows label=${D.waiting + ' 쪽'} focus=${open} />` : html`<p class="tt-sub">${D.emptyWaiting}</p>`}<//>
      ${lists.ended.length ? html`<${Card}>${showEnded ? html`<h3 class="tt-h3">${D.ended}<small>${lists.ended.length}</small><span class="tt-sp"></span>
          <button type="button" class="tt-link" onClick=${() => setShowEnded(false)}>${D.endedLess}</button></h3><${Pages} rows=${lists.ended} draw=${row} />`
        : html`<button type="button" class="tt-link" onClick=${() => setShowEnded(true)}>${D.endedMore(lists.ended.length)}</button>`}<//>` : null}`;
  }

  /* ---------- 공개: what becomes visible, and for whom, before it does ---------- */
  function Publish({ p }) {
    const { v, week } = p;
    const [from, setFrom] = useState(week);
    const [to, setTo] = useState(C.add(week, 4));
    const [goSort, setGoSort] = useState(null), [confSort, setConfSort] = useState(null);
    useEffect(() => { setFrom(week); setTo(C.add(week, 4)); }, [week]);
    if (!v.term) return html`<${M.Nothing} p=${p} />`;
    const inside = l => !l || (l.day >= from && l.day <= to);
    const touches = d => [d.before, d.after].some(l => l && l.day >= from && l.day <= to);
    const every = C.draftDiff(v), diff = every.filter(touches), elsewhere = every.filter(d => !touches(d));
    const me = v.me.id;
    const requests = v.requests || [];
    const held = new Map();        // lesson id -> why it is left out this time
    for (const d of diff) {
      if (!inside(d.before) || !inside(d.after)) held.set(d.id, 'bundle');
      else if (d.before && (C.teaches(d.before, me) || (d.after && C.teaches(d.after, me)))) held.set(d.id, 'own');
      else if (requests.some(r => ['pending', 'agreed', 'recruiting', 'reserved'].includes(r.status) && C.lessonsOf(r).some(l => l.id === d.id))) held.set(d.id, 'request');
    }
    // An approved exchange is published whole: when one of its lessons is left out, so is the other.
    for (const r of requests) {
      if (r.status !== 'approved') continue;
      const ids = C.lessonsOf(r).map(l => l.id), hit = ids.filter(id => diff.some(d => d.id === id));
      if (hit.length && (hit.length < ids.length || hit.some(id => held.has(id)))) for (const id of hit) if (!held.has(id)) held.set(id, 'bundle');
    }
    const go = diff.filter(d => !held.has(d.id)), stay = diff.filter(d => held.has(d.id));
    const told = [...new Set(go.flatMap(d => [d.before, d.after].filter(Boolean).flatMap(l => C.team(l).map(a => a.teacherName))).filter(Boolean))];
    const whyOf = d => {
      const r = requests.find(x => ['approved', 'published'].includes(x.status) && C.lessonsOf(x).some(l => l.id === d.id));
      const e = (v.history || []).find(x => x.draftChange && [...(x.after || []), ...(x.before || [])].some(l => l.id === d.id));
      const kind = r ? PB.why[r.kind] : e?.action === 'restore' ? PB.why.restore : !d.before ? PB.why.add : !d.after ? PB.why.remove : PB.why.edit;
      return kind + (e?.reason ? ' · ' + e.reason : '');
    };
    const text = (l, moved) => l ? [moved ? slotOf(l) : '', l.subject, names(l), l.room].filter(Boolean).join(' · ') : '';
    const line = d => {
      const l = d.before || d.after, moved = d.before && d.after && (d.before.day !== d.after.day || d.before.period !== d.after.period);
      return html`<tr><td>${C.mdw(l.day)}</td><td>${classLabel(l)}</td><td>${l.period}</td><td>${d.before ? text(d.before, false) : PB.none}</td>
        <td class="new">${d.after ? text(d.after, moved) : PB.gone}</td><td>${whyOf(d)}</td></tr>`;
    };
    const publish = async () => {
      const done = await p.write('publish', { start: from, end: to, ids: go.map(d => d.id) });
      if (done.ok) p.say(PB.done(done.result?.edition ?? done.view.edition, done.result?.count ?? go.length));
      else if (done.error !== 'lost') p.say(p.words(done.error));
    };
    const confirms = v.confirmations || [];
    const joint = v.planner?.jointApprovals || [];
    const at = d => d.after || d.before;
    const goCols = { day: { type: 'date', get: d => at(d).day }, klass: { type: 'num', first: 1, get: d => at(d).grade * 100 + (Number(C.groupsOf(at(d))[0]) || 0) }, period: { type: 'num', first: 1, get: d => at(d).period },
      now: { type: 'text', get: d => text(d.before, false) }, next: { type: 'text', get: d => text(d.after, false) }, why: { type: 'text', get: whyOf } };
    const head = html`<thead><tr>${heads(goCols, goSort, setGoSort, [['day', PB.head.day], ['klass', PB.head.klass], ['period', PB.head.period], ['now', PB.head.now], ['next', PB.head.next], ['why', PB.head.why]])}</tr></thead>`;
    const confCols = { teacher: { type: 'text', get: c => c.teacherName }, got: { type: 'num', get: c => c.edition }, read: { type: 'date', get: c => c.readAt }, confirm: { type: 'date', get: c => c.confirmedAt } };
    return html`<div class="tt-stage"><${Chip} tone=${v.edition ? 'ok' : ''}>${PB.now(v.edition)}<//></div>
      <${Card}>
        <div class="tt-week"><b>${PB.range}</b>
          <input type="date" class="tt-input tt-date" aria-label=${PB.from} min=${v.term.start} max=${v.term.end} value=${from} onInput=${e => setFrom(e.currentTarget.value || from)} />
          <${Sub}>–<//>
          <input type="date" class="tt-input tt-date" aria-label=${PB.to} min=${from} max=${v.term.end} value=${to} onInput=${e => setTo(e.currentTarget.value || to)} />
          <span class="tt-sp"></span>${go.length ? html`<${Sub}>${PB.notify(told.length, told.join(' · '))}<//>` : null}</div>
        <${WeekHead} v=${v} week=${week} label=${C.md(from) + ' – ' + C.md(to)} move=${w => { p.move(w); setFrom(w); setTo(C.add(w, 4)); }} />
        ${go.length ? html`<table class="tt-ba wide">${head}<tbody>${TS.rows(go, goCols, goSort).map(line)}</tbody></table>` : html`<p class="tt-sub">${PB.nothing}</p>`}
        ${elsewhere.length ? html`<div class="tt-rowline tt-else"><${Sub}>${PB.elsewhere(elsewhere.length, [...new Set(elsewhere.map(d => C.mdw((d.after || d.before).day)))].slice(0, 5).join(' · '))}<//>
          <button type="button" class="tt-link" onClick=${() => p.move(C.monday((elsewhere[0].after || elsewhere[0].before).day))}>${PB.showWeek}</button></div>` : null}
        ${stay.length ? html`<p class="tt-warnl tt-held">${PB.held(stay.length)}</p>
          <table class="tt-ba wide"><tbody>${stay.map(d => { const l = d.before || d.after; return html`<tr class="dim"><td>${C.mdw(l.day)}</td><td>${classLabel(l)}</td><td>${l.period}</td>
            <td>${l.subject} · ${names(l)}</td><td colspan="2" class="wrap">${PB.heldWhy[held.get(d.id)]}</td></tr>`; })}</tbody></table>
          ${v.helpers?.publish === false && stay.some(d => held.get(d.id) === 'own') ? html`<p class="tt-sub">${D.alone(X.role.job.publish)}
            ${v.admin && p.openSettings ? html` <button type="button" class="tt-link" onClick=${p.openSettings}>${X.openSettings}</button>` : null}</p>` : null}` : null}
        <div class="tt-rowb"><${Btn} primary disabled=${p.off || !go.length || !v.canPublish} onClick=${publish}>${PB.go(go.length)}<//></div>
      <//>
      <${Card} title=${PB.confirms} small=${v.edition ? X.stage.edition(v.edition) : ''}>
        ${confirms.length ? html`<table class="tt-ba"><thead><tr>${heads(confCols, confSort, setConfSort, [['teacher', PB.teacher], ['got', PB.got], ['read', PB.read], ['confirm', PB.confirm]])}</tr></thead>
          <tbody>${TS.rows(confirms, confCols, confSort).map(c => html`<tr><td class="nm">${c.teacherName}</td><td>${PB.editionOf(c.edition)}</td>
            <td>${c.readAt ? C.stamp(c.readAt) : html`<${Chip}>${PB.unread}<//>`}</td>
            <td>${c.confirmedAt ? html`<${Chip} tone="ok">${PB.confirmedAt(C.stamp(c.confirmedAt))}<//>` : html`<${Chip}>${PB.unconfirmed}<//>`}</td></tr>`)}</tbody></table>`
          : html`<p class="tt-sub">${PB.confirmsNone}</p>`}
      <//>
      ${joint.length ? html`<${Card} title=${PB.joint} small=${PB.jointSmall}>${joint.map(j => html`<div class="tt-lrow"><b>${j.name}</b>
        <span>${PB.gradeOf(j.grade)} · ${C.mdw(j.from)} – ${C.mdw(j.to)}</span><${Sub}>${C.stamp(j.at)}<//><span class="tt-sp"></span>
        <${Btn} disabled=${p.off} onClick=${() => p.run('examJointPublish', { exam: j.exam, from: j.from, to: j.to }, PB.jointDone)}>${PB.jointDo}<//></div>`)}<//>` : null}`;
  }

  /* ---------- 수업 시수: 기간 시수 and 누계 are separate columns ---------- */
  function Hours({ p }) {
    const { v } = p;
    const term = v.term;
    const [f, setF] = useState(() => ({ from: term ? term.start : '', to: term ? (v.today > term.end ? term.end : v.today < term.start ? term.start : v.today) : '', since: term ? term.start : '', grade: 0 }));
    const [report, setReport] = useState(null);
    const [day, setDay] = useState(term ? (v.today > term.end ? term.end : v.today < term.start ? term.start : v.today) : '');
    const [why, setWhy] = useState('');
    const [hourSort, setHourSort] = useState({});
    const set = (k, val) => setF(old => ({ ...old, [k]: val }));
    if (!term) return html`<${M.Nothing} p=${p} />`;
    const grades = [...new Set((v.published || []).map(l => l.grade))].sort((a, b) => a - b);
    const body = extra => ({ from: f.from, to: f.to, cumulativeFrom: f.since, ...(f.grade ? { grade: f.grade } : {}), source: 'published', ...extra });
    const who = id => (v.staff || []).find(t => t.id === id)?.name || '';
    const run = async () => {
      const done = await p.query('report', body());
      if (done.ok) setReport({ ...done.result,
        byClass: [...done.result.byClass].sort((a, b) => a.grade - b.grade || a.group - b.group || a.subject.localeCompare(b.subject, 'ko')),
        byTeacher: [...done.result.byTeacher].sort((a, b) => who(a.teacher).localeCompare(who(b.teacher), 'ko')) });
      else if (done.error !== 'failed') p.say(p.words(done.error));
    };
    const save = async format => {
      if (!p.saveFile) { p.say(H.exportOff); return; }
      const done = await p.query('exportRows', body({ format }));
      if (!done.ok) { p.say(p.words(done.error)); return; }
      const cell = x => '"' + String(x === true ? H.taught : x === false ? H.notTaught : x ?? '').replace(/"/g, '""') + '"';
      const text = '﻿' + [[H.unverified], H.csvHead.slice(0, done.result.columns.length), ...done.result.rows].map(r => r.map(cell).join(',')).join('\r\n');
      // The native save takes this name only: timetable-<year>-<half>-<source>-<version>-<format>.csv
      const saved = await p.saveFile(['timetable', term.year, term.half, 'published', v.version, format].join('-') + '.csv', text);
      if (saved) p.say(H.exported);
    };
    const table = (title, rows, label, id) => { const cols = { name: { type: 'text', get: label }, hours: { type: 'num', get: r => r.hours }, cumulative: { type: 'num', get: r => r.cumulative }, actual: { type: 'num', get: r => r.actual } };
      return html`<table class="tt-ba num"><thead><tr>${heads(cols, hourSort[id], next => setHourSort(old => ({ ...old, [id]: next })), [['name', title], ['hours', H.period], ['cumulative', H.cumulative], ['actual', H.actual]])}</tr></thead>
      <tbody>${TS.rows(rows, cols, hourSort[id]).map(r => html`<tr><td class="nm">${label(r)}</td><td>${r.hours}</td><td>${r.cumulative}</td><td>${r.actual}</td></tr>`)}</tbody></table>`; };
    const lessons = (v.published || []).filter(l => l.day === day && (!f.grade || l.grade === f.grade)).sort((a, b) => a.period - b.period || a.grade - b.grade || a.group - b.group);
    const mark = async (l, taught) => {
      const known = v.actuals?.[l.id];
      if (known !== undefined && !why.trim()) { p.say(H.needReason); return; }
      const done = await p.run('actual', { id: l.id, taught, ...(why.trim() ? { reason: why.trim() } : {}) }, H.marked);
      if (done.ok) setWhy('');
    };
    return html`<${Card}>
        <div class="tt-week"><${Sub}>${H.range}<//>
          <input type="date" class="tt-input tt-date" aria-label=${PB.from} min=${term.start} max=${term.end} value=${f.from} onInput=${e => set('from', e.currentTarget.value)} /><${Sub}>–<//>
          <input type="date" class="tt-input tt-date" aria-label=${PB.to} min=${term.start} max=${term.end} value=${f.to} onInput=${e => set('to', e.currentTarget.value)} />
          <${Sub}>${H.cumulativeFrom}<//>
          <input type="date" class="tt-input tt-date" aria-label=${H.cumulativeFrom} min=${term.start} max=${term.end} value=${f.since} onInput=${e => set('since', e.currentTarget.value)} />
          <select class="tt-select tt-short" aria-label=${H.grade} value=${f.grade} onChange=${e => set('grade', Number(e.currentTarget.value))}>
            <option value="0">${H.allGrades}</option>${grades.map(g => html`<option value=${g}>${PB.gradeOf(g)}</option>`)}</select>
          <${Btn} primary disabled=${p.off} onClick=${run}>${H.run}<//><span class="tt-sp"></span>
          <${More} items=${['changes', 'class', 'teacher', 'room'].map(k => (P.WEB
            // TABLET-PC-PAGES-02: the file is saved by the Windows app's own save dialog, so a tablet keeps the item grey.
            ? { text: H.export[k], off: true, pc: true, why: P.WEB.pcOnly, say: p.say }
            : { text: H.export[k], run: () => save(k) }))} /></div>
        ${report ? html`<div class="tt-two top">${table(H.classSubject, report.byClass, r => X.classShort(r.grade, r.group) + ' · ' + r.subject, 'class')}
          ${table(H.teacher, report.byTeacher, r => who(r.teacher), 'teacher')}</div>` : html`<p class="tt-sub">${H.hint}</p>`}
      <//>
      <${Card} title=${H.marks}>
        <div class="tt-week tt-week2"><${Sub}>${H.day}<//>
          <input type="date" class="tt-input tt-date" aria-label=${H.day} min=${term.start} max=${v.today < term.end ? v.today : term.end} value=${day} onInput=${e => setDay(e.currentTarget.value || day)} />
          <span class="tt-sp"></span><input class="tt-input tt-why-box" maxlength="240" placeholder=${H.needReason} value=${why} onInput=${e => setWhy(e.currentTarget.value)} /></div>
        ${lessons.length ? html`<${Pages} rows=${lessons} size=${12} draw=${l => {
          const known = v.actuals?.[l.id];
          return html`<div class="tt-lrow"><span>${X.period(l.period)} · ${classLabel(l)} ${l.subject} · ${names(l)}</span><span class="tt-sp"></span>
            <${Chip} tone=${known === true ? 'ok' : known === false ? 'warn' : ''}>${known === true ? H.taught : known === false ? H.notTaught : known === null ? H.other : H.unmarked}<//>
            <${Btn} disabled=${p.off || known === true} onClick=${() => mark(l, true)}>${H.taught}<//><${Btn} disabled=${p.off || known === false} onClick=${() => mark(l, false)}>${H.notTaught}<//></div>`;
        }} />` : html`<p class="tt-sub">${H.noneDay}</p>`}
      <//>`;
  }

  /* ---------- 작업 기록 ---------- */
  function Log({ p }) {
    const { v } = p;
    const [open, setOpen] = useState(0);
    const [reason, setReason] = useState('');
    const rows = v.history || [];
    // A school administrator without a role gets the record of role assignments instead; with a role, the work record
    // and the role assignments below it (roleHistory, owner 2026-12-14). An older server sends only the former.
    const note = v.admin && !v.roleHistory ? html`<p class="tt-sub tt-above">${L.admin}</p>` : null;
    const roleRows = v.roleHistory || [];
    if (!rows.length && !roleRows.length) return html`${note}<${Empty}>${L.empty}<//>`;
    const role = e => e.action === 'grant' || e.action === 'revoke';
    const grant = g => !g ? X.none : [Object.keys(X.role.job).filter(k => g[k] === true).map(k => X.role.job[k]).join(' · '),
      g.grade ? X.plan.gradeOf(g.grade) : L.allGrades, g.start && g.end ? C.md(g.start) + ' – ' + C.md(g.end) : ''].filter(Boolean).join(' · ');
    const title = e => e.action === 'publish' ? L.action.publish + ' · ' + PB.editionOf(e.edition)
      : e.action === 'decide' ? (e.status === 'approved' ? (e.kind === 'cover' ? L.decided.coverApproved : L.decided.swapApproved) : L.decided.rejected)
      : L.action[e.action] || e.action;
    const about = e => {
      if (role(e)) return e.target || '';
      const l = (e.after || [])[0] || (e.before || [])[0] || e.lesson;
      const n = new Set([...(e.before || []), ...(e.after || [])].map(x => x.id)).size;
      const r = !l && e.request ? (v.requests || []).find(x => x.id === e.request) : null;
      if (r) return deskLine(v, r);
      return [l ? slotOf(l) + ' · ' + classLabel(l) + ' ' + l.subject : '', n > 1 ? L.lessons(n) : ''].filter(Boolean).join(' · ');
    };
    const body = e => {
      if (role(e)) return html`<${KV} rows=${[[X.ba.before, grant(e.previous)], [X.ba.after, grant(e.assigned)]]} />`;
      const ids = [...new Set([...(e.before || []), ...(e.after || [])].map(l => l.id))];
      const find = (list, id) => (list || []).find(l => l.id === id);
      const lines = ids.slice(0, 12).map(id => {
        const b = find(e.before, id), a = find(e.after, id), l = a || b;
        const show = x => x ? [slotOf(x), names(x), x.room].join(' · ') : '';
        return [l.subject + ' · ' + classLabel(l), b ? show(b) : X.ba.added, a ? show(a) : X.ba.gone];
      });
      const undo = async () => {
        if (!reason.trim()) { p.say(O.needReason); return; }
        const done = await p.run('restore', { version: e.version, reason: reason.trim() }, L.undone);
        if (done.ok) { setReason(''); setOpen(0); }
      };
      return html`${lines.length ? html`<${BA} head=${[X.ba.what, X.ba.before, X.ba.after]} rows=${lines} />` : null}
        ${e.reversedBy ? html`<p class="tt-sub">${L.reversed}</p>` : null}
        ${e.draftChange ? e.recoverable ? html`<div class="tt-rowb"><input class="tt-input tt-why-box" maxlength="240" placeholder=${L.undoReason} value=${reason} onInput=${ev => setReason(ev.currentTarget.value)} />
          <${Btn} disabled=${p.off} onClick=${undo}>${L.undo}<//></div>` : html`<${Why}>${L.cannot}<//>` : null}`;
    };
    const draw = e => html`<${Row} key=${e.version} open=${open === e.version} toggle=${() => { setOpen(open === e.version ? 0 : e.version); setReason(''); }}
      kind=${title(e)} text=${about(e)} chips=${html`<${Sub}>${[e.actor, e.reason ? L.reason(e.reason) : ''].filter(Boolean).join(' · ')}<//>`} time=${C.stamp(e.at)}>${body(e)}<//>`;
    return html`${note}${rows.length ? html`<${Card}><${Pages} rows=${rows} draw=${draw} /><//>` : html`<${Empty}>${L.empty}<//>`}
      ${roleRows.length ? html`<${Card} title=${L.roles}><${Pages} rows=${roleRows} draw=${draw} /><//>` : null}`;
  }

  TT.Ops = { week: Week, desk: Desk, publish: Publish, hours: Hours, log: Log };
})();
