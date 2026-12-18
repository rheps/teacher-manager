/* 수업 시간표 관리 (TT-REBUILD-01): the group 「시험감독」 — 고사 시간표 · 감독 배정, and the page 「학교 자료」.
   Design 5.4 and 5.5. The exam pages are for a teacher with the exam job; the server sends the exams only to them.
   A cell of 고사 시간표 always says which of four things it is: 시험 (with the number of supervisors), 자습 (one
   supervisor), 감독 없음, 정규 수업. A seat of 감독 배정 is a name, 「비움」 or the amber 「못 채움」 with its reasons.
   The server keeps the order in which it would choose a supervisor to itself; the seat panel lists the teachers by
   the minutes they already supervise (`examCheck`), and the server refuses a choice that cannot be.
   The page object `p` is described in tt-mine.js. */
(function () {
  'use strict';
  const TT = window.TMTT = window.TMTT || {};
  const { useState, useEffect } = window.preactHooks;
  // TABLE-SORT-01 (owner 2026-12-17): a press on a column name orders a list (tm-wire.js TMWire.sort).
  const TS = window.TMWire.sort;
  const heads = (cols, sort, set, labels) => labels.map(([k, label, cls]) => window.preact.h(TS.Head, { key: k, sort, k, label, cols, set, cls }));
  const X = TT.Text, C = TT.Core, P = TT.Parts, M = TT.Mine;
  const { html, Btn, Chip, Card, Empty, Sub, Why, KV, More, Popup } = P;
  const E = X.exam, DT = X.data;
  const { gradesOf, firstGrade } = TT.PlanParts;
  const field = (label, control) => html`<label class="tt-field"><span>${label}</span>${control}</label>`;
  const text = (value, set, more = {}) => html`<input class="tt-input" value=${value} onInput=${e => set(e.currentTarget.value)} ...${more} />`;
  const pick = (value, set, options, more = {}) => html`<select class="tt-select" value=${value} onChange=${e => set(e.currentTarget.value)} ...${more}>
    ${options.map(o => html`<option value=${o[0]}>${o[1]}</option>`)}</select>`;

  // The exam and the day both pages look at (kept while the window is open).
  const memo = { exam: '', day: '', days: {}, groups: {} };
  function useChoice(p) {
    const [, bump] = useState(0);
    const exams = p.v.planner?.exams || [];
    const exam = exams.find(e => e.id === memo.exam) || exams[0] || null;
    const days = exam ? [...new Set([...exam.slots.map(s => s.day), ...(memo.days[exam.id] || [])])].sort() : [];
    const day = days.includes(memo.day) ? memo.day : days[0] || '';
    const all = exam ? [...(p.v.draft || []), ...(p.v.published || [])].filter(l => l.grade === exam.grade) : [];
    const lessons = exam ? ((p.v.draft || []).length ? p.v.draft : p.v.published || []).filter(l => l.grade === exam.grade) : [];
    const groups = exam ? [...new Set([...exam.slots.flatMap(s => s.groups), ...all.flatMap(C.groupsOf), ...(memo.groups[exam.id] || [])])].sort((a, b) => a - b) : [];
    return { exams, exam, days, day, groups, lessons,
      choose(id) { memo.exam = id; memo.day = ''; bump(n => n + 1); },
      chooseDay(d) { memo.day = d; bump(n => n + 1); },
      addDay(d) { if (exam && d) { memo.days[exam.id] = [...(memo.days[exam.id] || []), d]; memo.day = d; bump(n => n + 1); } },
      addGroup(g) { if (exam && g > 0) { memo.groups[exam.id] = [...(memo.groups[exam.id] || []), g]; bump(n => n + 1); } } };
  }
  const examPick = c => c.exams.length > 1 ? pick(c.exam.id, c.choose, c.exams.map(e => [e.id, e.name]), { 'aria-label': E.pick })
    : html`<b>${c.exam.name}</b>`;
  const dayPick = (p, c, add = true) => html`${c.days.length > 1 ? pick(c.day, c.chooseDay, c.days.map(d => [d, C.mdw(d)]), { 'aria-label': E.day, class: 'tt-select tt-short' })
      : c.day ? html`<b>${C.mdw(c.day)}</b>` : null}
    ${add ? html`<${Sub}>${E.dayAdd}<//><input type="date" class="tt-input tt-date" aria-label=${E.dayAdd} title=${E.dayAdd} min=${p.v.term.start} max=${p.v.term.end} onChange=${e => { c.addDay(e.currentTarget.value); e.currentTarget.value = ''; }} />` : null}`;
  const periodsOf = (exam, day) => Array.from({ length: Math.max(7, ...exam.slots.filter(s => s.day === day).map(s => s.period)) }, (_, i) => i + 1);

  /* ---------- 고사 시간표 ---------- */
  function ExamForm({ p, exam, exams, close }) {
    const [f, setF] = useState(() => exam ? { name: exam.name, grade: exam.grade, homeroom: exam.homeroom, subjectRule: exam.subjectRule, repeat: exam.repeat, prior: exam.prior }
      : { name: '', grade: firstGrade(p.v), homeroom: 'avoid', subjectRule: 'avoid', repeat: 'avoid', prior: [] });
    const set = (k, val) => setF(old => ({ ...old, [k]: val }));
    const policies = ['allow', 'avoid', 'forbid'].map(k => [k, E.policy[k]]);
    const earlier = exams.filter(e => e.grade === Number(f.grade) && e.edition && e.id !== exam?.id);
    const save = async () => {
      if (!f.name.trim()) { p.say(E.needAll); return; }
      const done = await p.run('exam', { ...(exam ? { id: exam.id } : {}), grade: Number(f.grade), name: f.name.trim(), homeroom: f.homeroom, subjectRule: f.subjectRule, repeat: f.repeat,
        prior: f.prior.filter(id => earlier.some(e => e.id === id)) }, E.saved);
      if (done.ok) { if (!exam && done.result?.id) memo.exam = done.result.id; close(); }
    };
    const grades = gradesOf(p.v);
    return html`<div class="tt-open"><div class="tt-fields">
        ${field(E.name, text(f.name, val => set('name', val), { maxlength: 36 }))}
        ${field(E.grade, pick(f.grade, val => set('grade', Number(val)), grades.map(g => [g, X.plan.gradeOf(g)]), { disabled: !!exam }))}
        ${field(E.ruleHomeroom, pick(f.homeroom, val => set('homeroom', val), policies))}
        ${field(E.ruleSubject, pick(f.subjectRule, val => set('subjectRule', val), policies))}
        ${field(E.ruleRepeat, pick(f.repeat, val => set('repeat', val), policies))}
      </div>
      <p class="tt-sub">${E.prior}</p>
      ${earlier.length ? earlier.map(e => html`<label class="tt-check"><input type="checkbox" checked=${f.prior.includes(e.id)}
        onChange=${() => setF(old => ({ ...old, prior: old.prior.includes(e.id) ? old.prior.filter(x => x !== e.id) : [...old.prior, e.id] }))} /><span>${e.name}</span></label>`) : html`<p class="tt-sub">${E.priorNone}</p>`}
      <div class="tt-rowb"><${Btn} onClick=${close}>${X.cancel}<//><${Btn} primary disabled=${p.off} onClick=${save}>${E.save}<//></div></div>`;
  }
  function Exam({ p }) {
    const { v } = p;
    const c = useChoice(p);
    const [form, setForm] = useState('');           // '' | 'new' | an exam id
    const [sel, setSel] = useState(null);            // { period, group }
    const [f, setF] = useState(null);
    const [also, setAlso] = useState([]);
    const [groupNo, setGroupNo] = useState('');
    if (!v.term) return html`<${M.Nothing} p=${p} />`;
    const { exam, day } = c;
    const slotAt = (period, group) => exam.slots.find(s => s.day === day && s.period === period && s.groups.includes(group));
    const lessonAt = (period, group) => c.lessons.find(l => l.day === day && l.period === period && C.groupsOf(l).includes(group));
    const bell = period => (v.planner?.bells || []).find(b => b.grade === exam.grade && b.period === period);
    const open = (period, group) => {
      const s = slotAt(period, group), l = lessonAt(period, group), peer = exam.slots.find(x => x.day === day && x.period === period), b = bell(period);
      setSel({ period, group }); setAlso([]);
      void l;
      setF(s ? { kind: s.kind, subject: s.subject, room: s.room, start: s.start, end: s.end, assistants: Math.max(0, s.duties.length - 1), homeroom: s.homerooms[0] || '' }
        : { kind: 'exam', subject: peer?.subject || '', room: exam.grade + '-' + group + ' 교실', start: peer?.start || b?.start || '', end: peer?.end || b?.end || '', assistants: 0, homeroom: '' });
    };
    const set = (k, val) => setF(old => ({ ...old, [k]: val }));
    const slot = sel && exam ? slotAt(sel.period, sel.group) : null;
    const here = sel && exam ? lessonAt(sel.period, sel.group) : null;
    const save = async () => {
      const targets = [sel.group, ...also];
      let n = 0;
      for (const group of targets) {
        const l = lessonAt(sel.period, group), own = group === sel.group;
        const subject = f.kind === 'lesson' && l ? l.subject : f.subject.trim();
        const room = f.kind === 'lesson' && l ? l.room : own ? f.room.trim() : exam.grade + '-' + group + ' 교실';
        if (!subject || !room || !f.start || !f.end) { p.say(E.needAll); return; }
        const done = await p.write('examSlot', { exam: exam.id, ...(own && slot ? { id: slot.id } : {}), day, period: sel.period, grade: exam.grade, group, start: f.start, end: f.end,
          room, subject, kind: f.kind, assistants: f.kind === 'exam' ? Number(f.assistants) : 0, ...(own && f.homeroom ? { homerooms: [f.homeroom] } : own ? { homerooms: [] } : {}) });
        if (!done.ok) { if (done.error !== 'lost') p.say(E.slotStop(X.classShort(exam.grade, group), done.error === 'conflict' ? (slot ? E.slotLocked + ' ' : '') + E.slotBusy : p.words(done.error))); return; }
        n++;
      }
      p.say(E.slotSaved(n)); setSel(null); setF(null);
    };
    const remove = async () => { const done = await p.run('examSlotRemove', { exam: exam.id, id: slot.id }, E.slotRemoved, { conflict: E.slotLocked }); if (done.ok) { setSel(null); setF(null); } };
    const kinds = ['exam', 'study', 'free', 'lesson'].map(k => [k, E.kind[k]]);
    const cellText = s => s.kind === 'exam' ? E.cell.exam(s.subject, s.duties.length) : s.kind === 'study' ? E.cell.study : s.kind === 'free' ? E.cell.free : E.cell.lesson(s.subject);
    const staff = v.staff || [];
    return html`<${Card} title=${E.list} right=${html`<${Btn} disabled=${p.off} onClick=${() => setForm(form === 'new' ? '' : 'new')}>${E.add}<//>`}>
        ${form === 'new' ? html`<${ExamForm} key="new" p=${p} exams=${c.exams} close=${() => setForm('')} />` : null}
        ${c.exams.length ? html`<${P.Pages} rows=${c.exams} arrows label=${E.list + ' 쪽'} focus=${exam ? exam.id : ''} draw=${e => html`<div class="tt-lrow"><button type="button" class=${'tt-link' + (exam && e.id === exam.id ? ' cur' : '')} onClick=${() => { c.choose(e.id); setSel(null); }}>${e.name}</button>
            <${Sub}>${X.plan.gradeOf(e.grade)} · ${E.edition(e.edition)}<//>${e.approval ? html`<${Chip}>${E.waiting}<//>` : null}<span class="tt-sp"></span>
            <${More} items=${[{ text: E.edit, run: () => setForm(e.id) }]} /></div>
          ${form === e.id ? html`<${ExamForm} key=${e.id} p=${p} exam=${e} exams=${c.exams} close=${() => setForm('')} />` : null}`} />` : html`<p class="tt-sub">${E.none}</p>`}
      <//>
      ${exam ? html`<div class="tt-cols"><${Card}>
        <div class="tt-week"><b>${exam.name}</b>${dayPick(p, c)}<span class="tt-sp"></span>
          <input type="number" class="tt-input tt-mini" aria-label=${E.klassNo} placeholder=${E.klassNo} min="1" max="99" value=${groupNo} onInput=${e => setGroupNo(e.currentTarget.value)} />
          <${Btn} onClick=${() => { c.addGroup(Number(groupNo)); setGroupNo(''); }}>${E.classAdd}<//></div>
        ${!day ? html`<p class="tt-sub">${E.noDay}</p>` : html`<table class="tt-grid sm"><thead><tr><th></th>${c.groups.map(g => html`<th>${X.classShort(exam.grade, g)}</th>`)}</tr></thead>
          <tbody>${periodsOf(exam, day).map(period => html`<tr><td class="ph">${period}</td>${c.groups.map(g => {
            const s = slotAt(period, g), l = lessonAt(period, g), on = sel && sel.period === period && sel.group === g;
            return html`<td class=${(on ? 'pick ' : '') + (s ? (s.kind === 'free' || s.kind === 'lesson' ? 'booked' : '') : 'free')}><button type="button" class="tt-cell" aria-pressed=${on ? 'true' : 'false'}
              aria-label=${[X.period(period), X.classShort(exam.grade, g), s ? cellText(s) : E.slotNew].join(' ')} onClick=${() => on ? (setSel(null), setF(null)) : open(period, g)}>
              ${s ? html`<b>${s.kind === 'exam' ? s.subject : E.kind[s.kind]}</b><span>${s.kind === 'exam' ? E.cell.exam('', s.duties.length).replace(/^ · /, '') : s.kind === 'lesson' ? s.subject + (l ? ' · ' + l.teacherName : '') : s.kind === 'study' ? E.cell.study.split(' · ')[1] : ''}</span>`
                : l ? html`<span>${l.subject}</span>` : null}</button></td>`; })}</tr>`)}</tbody></table>`}
      <//>
      ${sel && f ? html`<${Card} cls="tt-side" title=${slot ? E.slot : E.slotNew}>
        <${KV} rows=${[[X.mine.when, C.mdw(day) + ' ' + X.period(sel.period)], [X.mine.klass, X.classOf(exam.grade, sel.group)]]} />
        ${field(E.slotKind, pick(f.kind, val => set('kind', val), kinds))}
        ${f.kind === 'lesson' ? html`<${Why}>${here ? E.lessonKeeps(here.subject, here.teacherName) : E.lessonNone}<//>` : html`
          ${here && !slot ? html`<${Why} tone="warn">${E.lessonThere(here.subject, here.teacherName)}<//>` : null}
          ${field(E.subject, text(f.subject, val => set('subject', val), { maxlength: 36 }))}${field(E.room, text(f.room, val => set('room', val), { maxlength: 36 }))}`}
        ${field(E.time, html`<span class="tt-inline"><input type="time" class="tt-input" aria-label=${E.start} value=${f.start} onInput=${e => set('start', e.currentTarget.value)} />
          <input type="time" class="tt-input" aria-label=${E.end} value=${f.end} onInput=${e => set('end', e.currentTarget.value)} /></span>`)}
        ${f.kind === 'exam' ? field(E.assistants, pick(f.assistants, val => set('assistants', Number(val)), [[0, '0'], [1, '1'], [2, '2']])) : null}
        ${f.kind === 'exam' || f.kind === 'study' ? field(E.homeroom, pick(f.homeroom, val => set('homeroom', val), [['', E.homeroomNone], ...staff.map(t => [t.id, t.name])])) : null}
        ${!slot && c.groups.length > 1 ? html`<p class="tt-sub">${E.also}</p>${c.groups.filter(g => g !== sel.group && !slotAt(sel.period, g)).map(g => html`<label class="tt-check"><input type="checkbox" checked=${also.includes(g)}
          onChange=${() => setAlso(old => old.includes(g) ? old.filter(x => x !== g) : [...old, g])} /><span>${X.classOf(exam.grade, g)}</span></label>`)}` : null}
        <div class="tt-acts"><${Btn} primary disabled=${p.off} onClick=${save}>${E.slotSave}<//>
          ${slot ? html`<${Btn} disabled=${p.off} onClick=${remove}>${E.slotRemove}<//>` : null}<${Btn} onClick=${() => { setSel(null); setF(null); }}>${X.cancel}<//></div>
      <//>` : html`<${Card} cls="tt-side" title=${E.slot}><p class="tt-sub">${E.slotHint}</p><//>`}</div>` : null}`;
  }

  /* ---------- 감독 배정 ---------- */
  function Duty({ p }) {
    const { v } = p;
    const c = useChoice(p);
    const [seat, setSeat] = useState(null);          // { id, index }
    const [who, setWho] = useState('');
    const [lock, setLock] = useState(false);
    const [check, setCheck] = useState(null);
    const [fairSort, setFairSort] = useState(null);  // TABLE-SORT-01: null is the list's own order (the most minutes first)
    const [auto, setAuto] = useState(null);          // { mode, seen }: the popup 「자동 배정」
    const [autoBusy, setAutoBusy] = useState(false); // a command of that popup is running
    const [ex, setEx] = useState({ teacher: '', day: '', period: 0 });
    const { exam, day } = c;
    // The checks and the minutes each teacher supervises are the server's: asked again after every change.
    useEffect(() => {
      let live = true;
      if (!exam || !exam.slots.length) { setCheck(null); return undefined; }
      p.query('examCheck', { exam: exam.id }).then(done => { if (live && done.ok) setCheck(done.result); });
      return () => { live = false; };
    }, [exam?.id, v.version]);
    if (!v.term) return html`<${M.Nothing} p=${p} />`;
    if (!exam) return html`<${Empty}>${E.dutyNone}<//>`;
    const staff = v.staff || [];
    const name = id => staff.find(t => t.id === id)?.name || '';
    const fairCols = { teacher: { type: 'text', get: l => name(l.teacher) }, now: { type: 'num', get: l => l.minutes - l.priorMinutes }, primary: { type: 'num', get: l => l.primary },
      assistant: { type: 'num', get: l => l.assistant }, prior: { type: 'num', get: l => l.priorMinutes } };
    const loads = new Map((check?.loads || []).map(l => [l.teacher, l]));
    const unfilled = check?.unfilled || [], issues = check?.issues || [];
    const slots = exam.slots.filter(s => s.day === day);
    const slotAt = (period, group) => slots.find(s => s.period === period && s.groups.includes(group));
    const picked = seat ? exam.slots.find(s => s.id === seat.id) : null;
    const duty = picked ? picked.duties[seat.index] : null;
    // 휴직: not offered for a seat (owner 2026-12-14); the server refuses it as well.
    const ranked = staff.filter(t => !t.leave).sort((a, b) => (loads.get(a.id)?.minutes || 0) - (loads.get(b.id)?.minutes || 0) || a.name.localeCompare(b.name, 'ko'));
    const put = async () => {
      const t = staff.find(x => x.id === who);
      if (!t) { p.say(X.desk.needTeacher); return; }
      const done = await p.run('examDuty', { exam: exam.id, id: picked.id, index: seat.index, teacher: t.id, post: t.post, locked: lock }, E.seatSaved, { conflict: E.seatRefused });
      if (done.ok) { setWho(''); setLock(false); }
    };
    const preview = async () => {
      setAutoBusy(true);
      const done = await p.query('examPreview', { exam: exam.id, mode: auto.mode });
      setAutoBusy(false);
      if (done.ok) setAuto({ ...auto, seen: done.result }); else p.say(p.words(done.error));
    };
    const applyAuto = async () => {
      setAutoBusy(true);
      const done = await p.run('examAuto', { exam: exam.id, mode: auto.mode, candidate: auto.seen.candidate }, E.autoApplied, { conflict: E.publishRefused });
      setAutoBusy(false);
      // Applied, or no answer: the popup closes (the window's band then holds [결과 확인]; nothing is sent again).
      if (done.ok || done.error === 'lost') setAuto(null);
    };
    const closeAuto = () => setAuto(null);
    const range = exam.slots.length ? [exam.slots.map(s => s.day).sort()[0], exam.slots.map(s => s.day).sort().pop()] : null;
    // What the check already shows is said without asking the server; a refusal after a clean check is the public timetable.
    const open = () => unfilled.length || issues.some(i => i.blocking);
    const publish = async () => {
      if (open()) { p.say(E.publishRefused); return; }
      const done = await p.write('examPublish', { exam: exam.id });
      if (done.ok) p.say(E.published(done.result?.edition ?? '')); else if (done.error !== 'lost') p.say(done.error === 'conflict' ? E.publishPublic : done.error === 'stale' ? E.publishSame : p.words(done.error));
    };
    const approve = () => open() ? p.say(E.publishRefused) : p.run('examApprove', { exam: exam.id, from: range[0], to: range[1] }, E.approved, { conflict: E.publishRefused });
    const addEx = async () => {
      const t = staff.find(x => x.id === ex.teacher);
      if (!t || !ex.day) { p.say(DT.needAll); return; }
      const done = await p.run('examExclude', { exam: exam.id, day: ex.day, period: Number(ex.period), teacher: t.id, post: t.post }, E.excluded);
      if (done.ok) setEx({ teacher: '', day: ex.day, period: 0 });
    };
    const whyOf = (id, index) => unfilled.find(u => u.id === id && u.index === index);
    const priorNames = exam.prior.map(id => c.exams.find(e => e.id === id)?.name).filter(Boolean);
    const issueLine = i => { const s = exam.slots.find(x => x.id === i.id); return s ? [C.mdw(s.day), X.period(s.period), X.classShort(s.grade, s.group), i.index != null ? E.seat(i.index) : ''].filter(Boolean).join(' ') : ''; };
    return html`<div class="tt-stage">${examPick(c)}${dayPick(p, c, false)}<${Chip} tone=${exam.edition ? 'ok' : ''}>${E.edition(exam.edition)}<//>
        ${exam.approval ? html`<${Chip}>${E.waiting}<//>` : null}<span class="tt-sp"></span>
        <${Btn} ground disabled=${p.off || !exam.slots.length} onClick=${() => setAuto({ mode: 'fill', seen: null })}>${E.auto}<//>
        <${Btn} ground disabled=${p.off || !exam.slots.length} onClick=${approve}>${E.approve}<//>
        <${Btn} primary disabled=${p.off || !exam.slots.length} onClick=${publish}>${E.publish}<//></div>
      ${auto ? html`<${Popup} title=${E.auto} busy=${autoBusy} onClose=${closeAuto}
        foot=${html`<${Btn} disabled=${autoBusy} onClick=${closeAuto}>${X.cancel}<//>
          <${Btn} primary disabled=${p.off || autoBusy || !auto.seen?.canApply || auto.seen.issues.some(i => i.blocking)} onClick=${applyAuto}>${E.autoApply}<//>`}>
        <div class="tt-week">${pick(auto.mode, val => setAuto({ mode: val, seen: null }), [['fill', E.autoFill], ['rebuild', E.autoRebuild]])}
          <span class="tt-sp"></span><${Btn} disabled=${p.off || autoBusy} onClick=${preview}>${E.autoPreview}<//></div>
        ${auto.seen ? html`<p class="tt-sub">${E.autoSeen(auto.seen.unfilled.length, auto.seen.issues.length)}${auto.seen.canApply ? '' : ' · ' + E.autoNothing}</p>` : null}<//>` : null}
      <div class="tt-cols"><${Card}>
        ${!day ? html`<p class="tt-sub">${E.noDay}</p>` : html`<table class="tt-grid tt-seats"><thead><tr><th></th>${c.groups.map(g => html`<th>${X.classShort(exam.grade, g)}</th>`)}</tr></thead>
          <tbody>${[...new Set(slots.map(s => s.period))].sort((a, b) => a - b).map(period => html`<tr><td class="ph">${period}</td>${c.groups.map(g => {
            const s = slotAt(period, g);
            if (!s) return html`<td class="none"></td>`;
            if (!s.duties.length) return html`<td class="booked"><div class="tt-cell"><b>${E.kind[s.kind]}</b><span>${s.kind === 'lesson' ? s.subject : ''}</span></div></td>`;
            return html`<td><div class="tt-cell"><b>${s.kind === 'exam' ? s.subject : E.kind[s.kind]}</b>
              ${s.duties.map((d, i) => { const on = seat && seat.id === s.id && seat.index === i, bad = !d && whyOf(s.id, i);
                return html`<button type="button" class=${'tt-seat' + (on ? ' on' : '') + (bad ? ' need' : '')} aria-pressed=${on ? 'true' : 'false'}
                  onClick=${() => { setSeat(on ? null : { id: s.id, index: i }); setWho(''); setLock(false); }}>${E.seat(i)} ${d ? d.teacherName + (d.locked ? ' · ' + E.lockSeat : '') : bad ? E.unfilled : E.empty}</button>`; })}</div></td>`; })}</tr>`)}</tbody></table>`}
      <//>
      ${picked ? html`<${Card} cls="tt-side" title=${E.seatPanel}>
        <b class="tt-big">${picked.kind === 'exam' ? picked.subject : E.kind[picked.kind]} · ${X.classOf(picked.grade, picked.group)}</b>
        <${KV} rows=${[[X.mine.when, C.mdw(picked.day) + ' ' + X.period(picked.period) + ' ' + picked.start + ' – ' + picked.end], [E.room, picked.room], [X.mine.kind, E.seat(seat.index)],
          [E.teacher, duty ? duty.teacherName + (loads.get(duty.teacher) ? ' · ' + E.load(loads.get(duty.teacher).minutes, loads.get(duty.teacher).primary, loads.get(duty.teacher).assistant) : '') : E.empty]]} />
        ${!duty && whyOf(picked.id, seat.index) ? html`<${Why} tone="warn">${E.unfilled}: ${whyOf(picked.id, seat.index).reasons.map(r => E.why[r] || r).join(' · ')}<//>` : null}
        ${duty?.locked ? html`<div class="tt-acts"><${Btn} disabled=${p.off} onClick=${() => p.run('examDuty', { exam: exam.id, id: picked.id, index: seat.index, teacher: duty.teacher, post: duty.post, locked: false }, E.seatUnlocked)}>${E.unlockSeat}<//></div>`
          : html`${field(E.teacher, pick(who, setWho, [['', ''], ...ranked.map(t => [t.id, t.name + (loads.get(t.id) ? ' · ' + E.load(loads.get(t.id).minutes, loads.get(t.id).primary, loads.get(t.id).assistant) : '')])]))}
            <label class="tt-check"><input type="checkbox" checked=${lock} onChange=${() => setLock(!lock)} /><span>${E.lockSeat}</span></label>
            <div class="tt-acts"><${Btn} primary disabled=${p.off || !who} onClick=${put}>${E.put}<//>
              ${duty ? html`<${Btn} disabled=${p.off} onClick=${() => p.run('examDuty', { exam: exam.id, id: picked.id, index: seat.index, clear: true }, E.seatCleared)}>${E.clear}<//>` : null}</div>`}
      <//>` : html`<${Card} cls="tt-side" title=${E.seatPanel}><p class="tt-sub">${E.seatHint}</p><//>`}</div>
      <div class="tt-two cards">
        <${Card} title=${E.check} small=${issues.length + unfilled.length || ''}>
          ${!issues.length && !unfilled.length ? html`<p class="tt-sub">${E.checkNone}</p>` : null}
          ${unfilled.map(u => html`<div class="tt-lrow"><button type="button" class="tt-link" onClick=${() => { const s = exam.slots.find(x => x.id === u.id); if (s) { c.chooseDay(s.day); setSeat({ id: u.id, index: u.index }); } }}>${issueLine(u)}</button>
            <span class="tt-sp"></span><${Chip} tone="warn">${E.unfilled}<//><${Sub}>${u.reasons.map(r => E.why[r] || r).join(' · ')}<//></div>`)}
          ${issues.map(i => html`<div class="tt-lrow"><button type="button" class="tt-link" onClick=${() => { const s = exam.slots.find(x => x.id === i.id); if (s) { c.chooseDay(s.day); if (i.index != null) setSeat({ id: i.id, index: i.index }); } }}>${issueLine(i)}</button>
            <span class="tt-sp"></span><${Chip} tone=${i.blocking ? 'warn' : ''}>${i.blocking ? E.blocking : E.soft}<//><${Sub}>${E.why[i.reason] || i.reason}<//></div>`)}
        <//>
        <${Card} title=${E.exclude}>
          ${exam.exclusions.length ? exam.exclusions.map(x => html`<div class="tt-lrow"><b>${name(x.teacher)}</b><span>${C.mdw(x.day)} ${x.period ? X.period(x.period) : E.wholeDay}</span><span class="tt-sp"></span>
            <${More} items=${[{ text: E.excludeRemove, run: () => p.run('examExclude', { exam: exam.id, day: x.day, period: x.period, teacher: x.teacher, post: x.post, remove: true }, E.excludeRemoved) }]} /></div>`)
            : html`<p class="tt-sub">${E.excludeNone}</p>`}
          <div class="tt-lrow">${pick(ex.teacher, val => setEx(old => ({ ...old, teacher: val })), [['', E.teacher], ...staff.map(t => [t.id, t.name])], { 'aria-label': E.teacher })}
            <input type="date" class="tt-input tt-date" aria-label=${E.day} min=${v.term.start} max=${v.term.end} value=${ex.day} onInput=${e => { const d = e.currentTarget.value; setEx(old => ({ ...old, day: d })); }} />
            ${pick(ex.period, val => setEx(old => ({ ...old, period: Number(val) })), [[0, E.wholeDay], ...Array.from({ length: 10 }, (_, i) => [i + 1, X.period(i + 1)])], { class: 'tt-select tt-short' })}
            <span class="tt-sp"></span><${Btn} disabled=${p.off} onClick=${addEx}>${E.excludeAdd}<//></div>
        <//>
      </div>
      <${Card} title=${E.fair}>
        <p class="tt-sub first">${priorNames.length ? E.fairPrior(priorNames.join(' · ')) : E.fairNoPrior}</p>
        ${check ? html`<table class="tt-ba num"><thead><tr>${heads(fairCols, fairSort, setFairSort, ['teacher', 'now', 'primary', 'assistant', 'prior'].map((k, i) => [k, E.fairHead[i]]))}</tr></thead>
          <tbody>${TS.rows([...check.loads].sort((a, b) => b.minutes - a.minutes || name(a.teacher).localeCompare(name(b.teacher), 'ko')), fairCols, fairSort).map(l => html`<tr><td class="nm">${name(l.teacher)}</td>
            <td>${E.minutes(l.minutes - l.priorMinutes)}</td><td>${l.primary}</td><td>${l.assistant}</td><td>${E.minutes(l.priorMinutes)}</td></tr>`)}</tbody></table>` : null}
      <//>`;
  }

  /* ---------- 학교 자료: 학교 일정 · 자료 모으기 · 글 파일 ---------- */
  function Data({ p }) {
    const { v } = p;
    const plan = v.planner || {};
    const [a, setA] = useState(() => ({ title: '', day: '', grade: firstGrade(v) }));
    const [open, setOpen] = useState('');
    const [answer, setAnswer] = useState('');
    const [k, setK] = useState(null);                // the form of a new collection
    const [t, setT] = useState(null);                // the form of a text file to send
    if (!v.term) return html`<${M.Nothing} p=${p} />`;
    const grades = gradesOf(v);
    const agendas = [...(plan.agendas || [])].sort((x, y) => x.day.localeCompare(y.day));
    const collections = plan.collections || [];
    const transfers = plan.transfers || [];
    const addAgenda = async () => {
      if (!a.title.trim() || !a.day) { p.say(DT.needAll); return; }
      const done = await p.run('agenda', { title: a.title.trim(), day: a.day, grade: Number(a.grade) }, DT.agendaAdded);
      if (done.ok) setA(old => ({ ...old, title: '', day: '' }));
    };
    const respond = async id => { if (!answer.trim()) { p.say(DT.needAll); return; } await p.run('respond', { id, value: answer.trim() }, DT.sent, { expired: DT.expired }); };
    const make = async () => {
      if (!k.title.trim()) { p.say(DT.needAll); return; }
      const done = await p.run('collection', { title: k.title.trim(), grade: Number(k.grade), visibility: k.visibility, ...(k.until ? { until: k.until } : {}) }, DT.made);
      if (done.ok) setK(null);
    };
    const send = async () => {
      const to = (v.staff || []).find(x => x.id === t.teacher);
      if (!to || !t.name.trim() || !t.content.trim()) { p.say(DT.needAll); return; }
      const name = /.txt$/i.test(t.name.trim()) ? t.name.trim() : t.name.trim() + '.txt';
      const done = await p.run('transfer', { teacher: to.id, post: to.post, name, content: t.content }, DT.fileSent, { invalid: DT.fileBad, capacity: DT.fileBig });
      if (done.ok) setT(null);
    };
    const get = async file => {
      if (!p.saveFile) { p.say(DT.fileOff); return; }
      const done = await p.query('download', { id: file.id });
      if (!done.ok) { p.say(p.words(done.error)); return; }
      if (await p.saveFile(done.result.name, done.result.content)) p.say(DT.fileSaved);
    };
    return html`<div class="tt-two cards top">
      <${Card} title=${DT.agenda}>
        ${agendas.length ? html`<${P.Pages} rows=${agendas} arrows label=${DT.agenda + ' 쪽'} draw=${x => html`<div class="tt-lrow"><b>${C.mdw(x.day)}</b><span>${x.title}</span><span class="tt-sp"></span><${Sub}>${X.plan.gradeOf(x.grade)}<//></div>`} />` : html`<p class="tt-sub">${DT.agendaNone}</p>`}
        ${v.canPlan ? html`<div class="tt-lrow"><input type="date" class="tt-input tt-date" aria-label=${DT.day} min=${v.term.start} max=${v.term.end} value=${a.day} onInput=${e => { const d = e.currentTarget.value; setA(old => ({ ...old, day: d })); }} />
          <input class="tt-input tt-name" placeholder=${DT.title} maxlength="100" value=${a.title} onInput=${e => { const t = e.currentTarget.value; setA(old => ({ ...old, title: t })); }} />
          ${grades.length > 1 ? pick(a.grade, val => setA(old => ({ ...old, grade: Number(val) })), grades.map(g => [g, X.plan.gradeOf(g)]), { class: 'tt-select tt-short', 'aria-label': E.grade }) : null}
          <${Btn} disabled=${p.off} onClick=${addAgenda}>${DT.add}<//></div>` : null}
      <//>
      <${Card} title=${DT.collect} right=${v.canPlan ? html`<${Btn} disabled=${p.off} onClick=${() => setK(k ? null : { title: '', grade: firstGrade(v), visibility: 'school', until: '' })}>${DT.make}<//>` : null}>
        ${k ? html`<div class="tt-open"><div class="tt-fields">${field(DT.title, text(k.title, val => setK(old => ({ ...old, title: val })), { maxlength: 100 }))}
            ${field(DT.visibility, pick(k.visibility, val => setK(old => ({ ...old, visibility: val })), [['school', DT.visSchool], ['private', DT.visPrivate]]))}
            ${field(DT.until, html`<input type="date" class="tt-input" min=${v.today} max=${v.term.end} value=${k.until} onInput=${e => { const d = e.currentTarget.value; setK(old => ({ ...old, until: d })); }} />`)}
            ${grades.length > 1 ? field(E.grade, pick(k.grade, val => setK(old => ({ ...old, grade: Number(val) })), grades.map(g => [g, X.plan.gradeOf(g)]))) : null}</div>
          <div class="tt-rowb"><${Btn} onClick=${() => setK(null)}>${X.cancel}<//><${Btn} primary disabled=${p.off} onClick=${make}>${DT.make}<//></div></div>` : null}
        ${collections.length ? html`<${P.Pages} rows=${collections} arrows label=${DT.collect + ' 쪽'} draw=${col => {
          const mine = col.responses.find(r => r.mine), over = col.until && col.until < v.today, on = open === col.id;
          return html`<div class=${'tt-entry' + (on ? ' open' : '')}><button type="button" class="tt-row" aria-expanded=${on ? 'true' : 'false'} onClick=${() => { setOpen(on ? '' : col.id); setAnswer(mine?.value || ''); }}>
              <span class="tt-car" aria-hidden="true"></span><b>${col.title}</b><span class="tt-sp"></span>
              <${Chip} tone=${mine ? 'ok' : over ? '' : 'warn'}>${mine ? DT.answered : over ? DT.closed : DT.notAnswered}<//><${Sub}>${col.until ? DT.until + ' ' + C.mdw(col.until) : DT.noUntil}<//></button>
            ${on ? html`<div class="tt-open">${col.responses.filter(r => !r.mine).length ? html`<p class="tt-sub">${DT.answers(col.responses.filter(r => !r.mine).length)}</p>
                ${col.responses.filter(r => !r.mine).map(r => html`<div class="tt-lrow"><b>${r.teacherName}</b><span>${r.value}</span></div>`)}` : null}
              ${field(DT.mine, text(answer, setAnswer, { maxlength: 500, disabled: over }))}
              <div class="tt-rowb"><${Btn} primary disabled=${p.off || over} onClick=${() => respond(col.id)}>${DT.send}<//></div></div>` : null}</div>`;
        }} />` : html`<p class="tt-sub">${DT.collectNone}</p>`}
      <//></div>
      ${transfers.length || v.canPlan ? html`<${Card} title=${DT.files} right=${v.canPlan ? html`<${Btn} disabled=${p.off} onClick=${() => setT(t ? null : { name: '', content: '', teacher: '' })}>${DT.fileSend}<//>` : null}>
        ${t ? html`<div class="tt-open"><div class="tt-fields">${field(DT.fileTo, pick(t.teacher, val => setT(old => ({ ...old, teacher: val })), [['', ''], ...(v.staff || []).filter(x => x.id !== v.me?.id).map(x => [x.id, x.name])]))}
            ${field(DT.fileName, text(t.name, val => setT(old => ({ ...old, name: val })), { maxlength: 80 }))}</div>
          ${field(DT.fileBody, html`<textarea class="tt-input tt-area" rows="5" value=${t.content} onInput=${e => { const c = e.currentTarget.value; setT(old => ({ ...old, content: c })); }}></textarea>`)}
          <div class="tt-rowb"><${Btn} onClick=${() => setT(null)}>${X.cancel}<//><${Btn} primary disabled=${p.off} onClick=${send}>${DT.send}<//></div></div>` : null}
        ${transfers.length ? html`<${P.Pages} rows=${transfers} arrows label=${DT.files + ' 쪽'} draw=${file => html`<div class="tt-lrow"><b>${file.name}</b><${Chip}>${file.incoming ? DT.fileIn : DT.fileOut}<//><${Sub}>${C.stamp(file.at)} · ${DT.fileUntil(C.stamp(new Date(file.expires).toISOString()))}<//><span class="tt-sp"></span>
          ${file.incoming ? (P.WEB
            // TABLET-PC-PAGES-02: 받기 saves the file with the Windows app's own save dialog.
            ? html`<${Btn} aria-disabled="true" why=${P.WEB.pcOnly} onClick=${() => p.say(P.WEB.pcOnly)}>${DT.fileGet}<${P.PcTag} /><//>`
            : html`<${Btn} disabled=${p.off} onClick=${() => get(file)}>${DT.fileGet}<//>`) : null}
          ${file.mine ? html`<${More} items=${[{ text: DT.fileRevoke, run: () => p.run('transferRevoke', { id: file.id }, DT.fileRevoked) }]} />` : null}</div>`} />` : html`<p class="tt-sub">${DT.filesNone}</p>`}<//>` : null}`;
  }

  TT.Exam = { exam: Exam, duty: Duty };
  TT.Data = { data: Data };
})();
