/* 수업 시간표 관리 (TT-REBUILD-01): the last two pages of 「시간표 편성」 — 선택 과목 반 · 나이스에서 가져오기.
   Design 5.3.
   선택 과목 반: the students of a grade (반 · 번호 · 이름), the courses (과목 · 교사 · 정원 · 타임 A–Z), who asked
   for a course, [반 배정], and the course's lesson in the 시수표 (the server takes the assigned students).
   나이스에서 가져오기: the public feed knows the class, the subject and the room of a lesson, not its teacher, so a
   teacher is chosen for every lesson before it goes into the draft. A row that cannot go in stays, grey, and says so.
   Both pages are added to TT.Plan, whose pages the window already registers. The page object `p` is described in
   tt-mine.js. */
(function () {
  'use strict';
  const TT = window.TMTT = window.TMTT || {};
  const { useState, useEffect } = window.preactHooks;
  // TABLE-SORT-01 (owner 2026-12-17): a press on a column name orders a list (tm-wire.js TMWire.sort).
  const TS = window.TMWire.sort;
  const heads = (cols, sort, set, labels) => labels.map(([k, label, cls]) => window.preact.h(TS.Head, { key: k, sort, k, label, cols, set, cls }));
  const X = TT.Text, C = TT.Core, P = TT.Parts, M = TT.Mine;
  const { html, Btn, Chip, Card, Empty, Sub, Why, More, Row, WeekHead, Popup } = P;
  const { field, text, pick, firstGrade, gradePick } = TT.PlanParts;
  const K = X.course, N = X.neis;
  const BANDS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

  /* ---------- 선택 과목 반 ---------- */
  function RosterPaste({ p, grade, roster, close }) {
    const [raw, setRaw] = useState('');
    const lines = raw.split(/\r?\n/).map(line => line.split(/\t|,/).map(c => c.trim())).filter(c => c.some(Boolean));
    const rows = lines.map(c => ({ group: Number(c[0]), number: Number(c[1]), name: c[2] || '' }))
      .filter(r => Number.isInteger(r.group) && r.group > 0 && r.group < 100 && Number.isInteger(r.number) && r.number > 0 && r.number < 1000 && r.name);
    const keys = rows.map(r => r.group + '/' + r.number);
    const dup = keys.length !== new Set(keys).size;
    const put = async () => {
      if (!rows.length) { p.say(DTneed()); return; }
      if (dup) { p.say(K.pasteDup); return; }
      const known = new Map(roster.map(r => [r.group + '/' + r.number, r.id]));
      let n = 0;
      // The server takes 500 rows a command.
      for (let i = 0; i < rows.length; i += 500) {
        const part = rows.slice(i, i + 500).map(r => ({ ...(known.has(r.group + '/' + r.number) ? { id: known.get(r.group + '/' + r.number) } : {}), grade, group: r.group, number: r.number, name: r.name }));
        const done = await p.write('rosterBatch', { rows: part });
        if (!done.ok) { if (done.error !== 'lost') p.say(K.pasteStop(n) + p.words(done.error)); return; }
        n += part.length;
      }
      p.say(K.pasted(n)); close();
    };
    return html`<div class="tt-open"><p class="tt-sub first">${K.pasteHint}</p>
      <textarea class="tt-input tt-area" rows="6" aria-label=${K.paste} value=${raw} onInput=${e => setRaw(e.currentTarget.value)}></textarea>
      ${lines.length ? html`<p class="tt-sub">${K.pasteRead(rows.length)}${lines.length > rows.length ? ' ' + K.pasteBad(lines.length - rows.length) : ''}${dup ? ' ' + K.pasteDup : ''}</p>` : null}
      <div class="tt-rowb"><${Btn} onClick=${close}>${X.cancel}<//><${Btn} primary disabled=${p.off || !rows.length || dup} onClick=${put}>${K.pastePut}<//></div></div>`;
  }
  const DTneed = () => X.data.needAll;

  function CourseForm({ p, grade, course, close }) {
    const staff = p.v.staff || [];
    const [f, setF] = useState(() => course ? { subject: course.subject, teacher: course.teacher, capacity: course.capacity, timeBand: course.timeBand }
      : { subject: '', teacher: '', capacity: 30, timeBand: 'A' });
    const set = (k, val) => setF(old => ({ ...old, [k]: val }));
    const save = async () => {
      const t = staff.find(x => x.id === f.teacher), capacity = Number(f.capacity);
      if (!f.subject.trim() || !t || !(capacity > 0)) { p.say(K.needAll); return; }
      const done = await p.run('course', { ...(course ? { id: course.id } : {}), grade, subject: f.subject.trim(), capacity, timeBand: f.timeBand, teacher: t.id, post: t.post }, K.saved,
        { invalid: course?.requests.length && f.timeBand !== course.timeBand ? K.bandFixed : K.needAll, capacity: K.capacityLow });
      if (done.ok) close();
    };
    return html`<div class="tt-open"><div class="tt-fields">
        ${field(K.subject, text(f.subject, val => set('subject', val), { maxlength: 36 }))}
        ${field(K.teacher, pick(f.teacher, val => set('teacher', val), [['', ''], ...staff.map(x => [x.id, x.name])]))}
        ${field(K.capacity, html`<input type="number" class="tt-input" min="1" max="500" value=${f.capacity} onInput=${e => set('capacity', e.currentTarget.value)} />`)}
        ${field(K.band, pick(f.timeBand, val => set('timeBand', val), BANDS.map(b => [b, b]), { disabled: !!course?.requests.length }))}
      </div><p class="tt-sub">${K.bandHint}</p>
      <div class="tt-rowb"><${Btn} onClick=${close}>${X.cancel}<//><${Btn} primary disabled=${p.off} onClick=${save}>${K.save}<//></div></div>`;
  }

  function CourseBody({ p, course, roster, demand }) {
    const [group, setGroup] = useState(0);
    const [chosen, setChosen] = useState([]);
    const [d, setD] = useState(null);                 // the form that puts the course into the 시수표
    const students = new Map(roster.map(r => [r.id, r]));
    const asked = new Set(course.requests.map(r => r.student));
    const groups = [...new Set(roster.map(r => r.group))].sort((a, b) => a - b);
    const at = groups.includes(group) ? group : groups[0] || 0;
    const free = roster.filter(r => r.group === at && !asked.has(r.id)).sort((a, b) => a.number - b.number);
    const line = r => { const st = students.get(r.student); return st ? X.classShort(st.grade, st.group) + ' ' + K.number(st.number) + ' ' + st.name : ''; };
    const sorted = [...course.requests].sort((a, b) => { const x = students.get(a.student), y = students.get(b.student); return (x?.group || 0) - (y?.group || 0) || (x?.number || 0) - (y?.number || 0); });
    const enroll = async () => {
      let n = 0;
      for (const id of chosen) {
        const done = await p.write('enroll', { course: course.id, student: id });
        if (!done.ok) { if (done.error !== 'lost') p.say(K.enrollStop(n, done.error === 'conflict' ? K.enrollDup : p.words(done.error))); setChosen(chosen.slice(n)); return; }
        n++;
      }
      p.say(K.enrolled(n)); setChosen([]);
    };
    const assign = async () => { const done = await p.write('courseAssign', { course: course.id });
      if (done.ok) p.say(K.assigned(done.result?.enrolled ?? 0, done.result?.waiting ?? 0)); else if (done.error !== 'lost') p.say(p.words(done.error)); };
    const put = async () => {
      const g = Number(d.group), hours = Number(d.hours);
      if (!(g > 0) || !(hours > 0) || !d.room.trim()) { p.say(K.demandNeed); return; }
      const done = await p.run('demand', { grade: course.grade, group: g, subject: course.subject, teacher: course.teacher, post: course.post, hours, room: d.room.trim(), course: course.id },
        K.demandAdded, { conflict: K.demandNotReady, capacity: K.demandRoom });
      if (done.ok) setD(null);
    };
    return html`<p class="tt-sub first">${K.applicants}</p>
      ${sorted.length ? sorted.map(r => html`<div class="tt-lrow"><b>${line(r)}</b><${Chip} tone=${r.status === 'enrolled' ? 'ok' : r.status === 'waiting' ? 'warn' : ''}>${K.status[r.status] || r.status}<//>
          ${r.reason ? html`<${Sub}>${K.reason[r.reason] || r.reason}<//>` : null}<span class="tt-sp"></span>
          <${More} items=${[{ text: K.withdraw, run: () => p.run('courseWithdraw', { course: course.id, student: r.student }, K.withdrawn) }]} /></div>`) : html`<p class="tt-sub">${K.applicantsNone}</p>`}
      ${groups.length ? html`<div class="tt-week"><${Sub}>${K.enroll}<//>${pick(at, val => { setGroup(Number(val)); setChosen([]); }, groups.map(g => [g, X.classOf(course.grade, g)]), { 'aria-label': K.enrollPick, class: 'tt-select tt-short' })}</div>
        ${free.length ? html`<div class="tt-picks">${free.map(st => html`<label class="tt-check"><input type="checkbox" checked=${chosen.includes(st.id)}
          onChange=${() => setChosen(old => old.includes(st.id) ? old.filter(x => x !== st.id) : [...old, st.id])} /><span>${st.number} ${st.name}</span></label>`)}</div>` : html`<p class="tt-sub">${K.enrollNone}</p>`}` : null}
      ${d ? html`<div class="tt-fields"><p class="tt-sub wide">${K.demandHint}</p>
          ${field(K.group, pick(d.group, val => setD(old => ({ ...old, group: val })), groups.map(g => [g, X.classOf(course.grade, g)])))}
          ${field(K.hours, html`<input type="number" class="tt-input" min="1" max="40" value=${d.hours} onInput=${e => { const h = e.currentTarget.value; setD(old => ({ ...old, hours: h })); }} />`)}
          ${field(K.room, text(d.room, val => setD(old => ({ ...old, room: val })), { maxlength: 36 }))}</div>` : null}
      <div class="tt-rowb">
        ${d ? html`<${Btn} onClick=${() => setD(null)}>${X.cancel}<//><${Btn} disabled=${p.off} onClick=${put}>${K.demandPut}<//>`
          : html`<${Btn} disabled=${p.off || !!demand || !groups.length} title=${demand ? K.demandIn : null} onClick=${() => setD({ group: groups[0], hours: 2, room: '' })}>${K.demand}<//>`}
        <${Btn} disabled=${p.off || !chosen.length} onClick=${enroll}>${K.enrollPut(chosen.length)}<//>
        <${Btn} primary disabled=${p.off || !course.requests.length} onClick=${assign}>${K.assign}<//></div>`;
  }

  function Course({ p }) {
    const { v } = p;
    const plan = v.planner || {};
    const [grade, setGrade] = useState(() => firstGrade(v));
    const [open, setOpen] = useState('');
    const [form, setForm] = useState('');             // '' | 'new' | 'paste' | a course id
    const [klass, setKlass] = useState(0);
    if (!v.term) return html`<${M.Nothing} p=${p} />`;
    const roster = (plan.roster || []).filter(r => r.grade === grade);
    const courses = (plan.courses || []).filter(c => c.grade === grade).sort((a, b) => a.timeBand.localeCompare(b.timeBand) || a.subject.localeCompare(b.subject, 'ko'));
    const groups = [...new Set(roster.map(r => r.group))].sort((a, b) => a - b);
    const demandOf = c => (plan.demands || []).find(d => d.course === c.id);
    const count = (c, status) => c.requests.filter(r => r.status === status).length;
    return html`<div class="tt-stage">${gradePick(v, grade, g => { setGrade(g); setOpen(''); setForm(''); })}</div>
      <${Card} title=${K.roster} small=${roster.length ? K.rosterCount(roster.length) : ''} right=${html`<${Btn} disabled=${p.off} onClick=${() => setForm(form === 'paste' ? '' : 'paste')}>${K.paste}<//>`}>
        ${form === 'paste' ? html`<${RosterPaste} p=${p} grade=${grade} roster=${roster} close=${() => setForm('')} />` : null}
        ${groups.length ? groups.map(g => { const list = roster.filter(r => r.group === g).sort((a, b) => a.number - b.number), on = klass === g;
          return html`<${Row} open=${on} toggle=${() => setKlass(on ? 0 : g)} kind=${X.classOf(grade, g)} text=${K.rosterCount(list.length)}>
            <div class="tt-picks">${list.map(st => html`<span>${st.number} ${st.name}</span>`)}</div><//>`; }) : html`<p class="tt-sub">${K.rosterNone}</p>`}
      <//>
      <${Card} title=${K.list} small=${courses.length || ''} right=${html`<${Btn} disabled=${p.off} onClick=${() => setForm(form === 'new' ? '' : 'new')}>${K.add}<//>`}>
        ${form === 'new' ? html`<${CourseForm} key="new" p=${p} grade=${grade} close=${() => setForm('')} />` : null}
        ${courses.length ? courses.map(c => { const on = open === c.id, d = demandOf(c);
          return html`<div class=${'tt-entry' + (on ? ' open' : '')}><div class="tt-rowx"><button type="button" class="tt-row" aria-expanded=${on ? 'true' : 'false'} onClick=${() => setOpen(on ? '' : c.id)}>
              <span class="tt-car" aria-hidden="true"></span><b>${c.subject}</b><span class="tt-row-t">${c.teacherName} · ${K.bandOf(c.timeBand)}</span><span class="tt-sp"></span>
              ${d ? html`<${Chip} tone=${d.courseChanged ? 'warn' : 'ok'}>${d.courseChanged ? K.demandChanged : K.demandIn}<//>` : null}
              <${Sub}>${K.counts(count(c, 'enrolled'), c.capacity, count(c, 'waiting'), count(c, 'requested'))}<//></button>
              <${More} items=${[{ text: K.edit, run: () => { setForm(c.id); setOpen(''); } }]} /></div>
            ${form === c.id ? html`<${CourseForm} key=${c.id} p=${p} grade=${grade} course=${c} close=${() => setForm('')} />` : null}
            ${on ? html`<div class="tt-open"><${CourseBody} key=${c.id} p=${p} course=${c} roster=${roster} demand=${d} /></div>` : null}</div>`; }) : html`<p class="tt-sub">${K.none}</p>`}
      <//>`;
  }

  /* ---------- 나이스에서 가져오기 ---------- */
  function Neis({ p }) {
    const { v, week } = p;
    const [seen, setSeen] = useState(null);           // the server's answer for one week
    const [busy, setBusy] = useState(false);
    const [who, setWho] = useState({});                // row id -> teacher id
    const [klass, setKlass] = useState('');             // the class on screen, 'grade-group'
    const [order, setOrder] = useState(null);           // TABLE-SORT-01: null is the answer's own order
    const [shownPop, setShownPop] = useState(false);    // what was read is in the popup 「나이스에서 읽기」 (owner 2026-12-18)
    const [putting, setPutting] = useState(false);      // [n개 수업 넣기] is running
    useEffect(() => { setSeen(null); setWho({}); setShownPop(false); }, [week, v.term?.id]);
    if (!v.term) return html`<${M.Nothing} p=${p} />`;
    const read = async force => {
      setBusy(true);
      const done = await p.query('neisRead', { monday: week, ...(force ? { force: true } : {}) });
      setBusy(false);
      // The teachers chosen stay when the same reading comes back (the popup was closed and opened again).
      if (done.ok) { setWho(old => seen && done.result.revision && done.result.revision === seen.revision ? old : {}); setSeen(done.result); setShownPop(true); } else p.say(done.error === 'stale' ? N.refused : p.words(done.error));
    };
    // The week on screen is Monday to Friday; a school's NEIS timetable can also hold a Saturday.
    const rows = seen?.status === 'ready' ? seen.rows.filter(r => r.date >= seen.monday && r.date <= C.add(seen.monday, 4))
      .sort((a, b) => a.grade - b.grade || a.group - b.group || a.date.localeCompare(b.date) || a.period - b.period) : [];
    // A school has hundreds of rows a week: one class is shown at a time. The choices of the other classes are kept.
    const classes = [...new Set(rows.map(r => r.grade + '-' + r.group))];
    const shownClass = classes.includes(klass) ? klass : classes[0] || '';
    const shown = rows.filter(r => r.grade + '-' + r.group === shownClass);
    const staff = seen?.staff || [];
    const name = id => staff.find(t => t.id === id)?.name || '';
    const neisCols = { date: { type: 'date', get: r => r.date }, period: { type: 'num', first: 1, get: r => r.period }, klass: { type: 'num', first: 1, get: r => r.grade * 100 + r.group },
      subject: { type: 'text', get: r => r.subject }, room: { type: 'text', get: r => r.room }, teacher: { type: 'text', get: r => name(r.linked ? r.teacher : who[r.id]) } };
    const open = rows.filter(r => !r.linked && !r.blocked);
    const lessons = (v.draft || []).length ? v.draft : v.published || [];
    const busyAt = (r, teacher) => !!teacher && (lessons.some(l => l.day === r.date && l.period === r.period && C.teaches(l, teacher))
      || open.some(o => o !== r && o.date === r.date && o.period === r.period && who[o.id] === teacher));
    const links = open.filter(r => who[r.id] && !busyAt(r, who[r.id])).map(r => { const t = staff.find(x => x.id === who[r.id]); return { id: r.id, teacher: t.id, post: t.post }; });
    // One choice fills the lessons of the same class and subject that have no teacher yet.
    const choose = (row, teacher) => setWho(old => { const next = { ...old, [row.id]: teacher };
      if (teacher) for (const r of open) if (!next[r.id] && r.grade === row.grade && r.group === row.group && r.subject === row.subject
        && !lessons.some(l => l.day === r.date && l.period === r.period && C.teaches(l, teacher))) next[r.id] = teacher;
      return next; });
    const put = async () => {
      if (!links.length) { p.say(N.needPick); return; }
      setPutting(true);
      const done = await p.write('neisApply', { revision: seen.revision, links });
      setPutting(false);
      if (done.ok) { p.say(N.done(done.result?.count ?? links.length)); if (done.result?.rows) { setSeen(done.result); setWho({}); } }
      // No answer: the popup gives way to the window's band and its [결과 확인]; nothing is sent again.
      else if (done.error === 'lost') setShownPop(false);
      else p.say(done.error === 'conflict' || done.error === 'stale' ? N.refused : p.words(done.error));
    };
    const close = () => setShownPop(false);
    const ready = seen && seen.status === 'ready';
    const busyLeft = open.filter(r => busyAt(r, who[r.id])).length, unpicked = open.filter(r => !who[r.id]).length;
    // [나이스에서 읽기] opens what was read in a popup: the lessons of one class with a teacher to choose, [다시 읽기] and
    // [n개 수업 넣기] (owner 2026-12-18). The table scrolls inside it.
    const pop = shownPop && seen ? html`<${Popup} title=${N.read} size=${ready && rows.length ? 'wide' : ''} busy=${busy || putting} onClose=${close}
      foot=${html`${ready && rows.length && (busyLeft || unpicked) ? html`<span class="tt-dlg-say">${busyLeft ? html`<${Sub}>${N.busyLeft(busyLeft)}<//>` : null}
          ${unpicked ? html`<${Sub}>${N.left(unpicked)}<//>` : null}</span>` : null}
        <${Btn} data-autofocus disabled=${busy || putting} onClick=${close}>${X.close}<//>
        ${ready && rows.length ? html`<${Btn} primary disabled=${p.off || busy || putting || !links.length} onClick=${put}>${N.put(links.length)}<//>` : null}`}>
      <div class="tt-week">${ready && rows.length ? pick(shownClass, val => setKlass(val), classes.map(k => { const [g, n] = k.split('-').map(Number); return [k, X.classOf(g, n)]; }), { 'aria-label': X.menu.class, class: 'tt-select tt-short' }) : null}
        <span class="tt-sp"></span>${seen.fetchedAt ? html`<${Sub}>${N.fetched(C.stamp(seen.fetchedAt))}<//>` : null}
        <${Btn} disabled=${p.off || busy || putting} onClick=${() => read(true)}>${busy ? N.reading : N.again}<//></div>
      ${!ready ? html`<p class="tt-say">${N.state[seen.status] || N.state.failed}</p>` : html`
        ${seen.monday && seen.monday !== week ? html`<${Why}>${N.otherWeek(C.md(seen.monday), C.md(C.add(seen.monday, 4)))}<//>` : null}
        ${seen.skipped ? html`<p class="tt-sub first">${N.skipped(seen.skipped)}</p>` : null}
        ${rows.length ? html`<p class="tt-sub first">${N.same}</p>
          <table class="tt-ba tt-neis"><thead><tr>${heads(neisCols, order, setOrder, ['date', 'period', 'klass', 'subject', 'room', 'teacher'].map((k, i) => [k, N.head[i]]))}</tr></thead>
          <tbody>${TS.rows(shown, neisCols, order).map(r => html`<tr key=${r.id} class=${r.linked || r.blocked ? 'dim' : ''}><td>${C.mdw(r.date)}</td><td>${r.period}</td><td>${X.classShort(r.grade, r.group)}</td><td class="nm">${r.subject}</td><td>${r.room}</td>
            <td>${r.linked ? html`${name(r.teacher)} <${Sub}>${N.linked}<//>` : r.blocked ? html`<span title=${r.outside ? N.outside : N.blockedWhy}>${r.outside ? N.outside : N.blocked}</span>`
              : html`${pick(who[r.id] || '', val => choose(r, val), [['', N.pickTeacher], ...staff.map(t => [t.id, t.name])], { 'aria-label': N.pickTeacher, class: 'tt-select tt-short' })}
                ${busyAt(r, who[r.id]) ? html` <${Chip} tone="warn">${N.busy}<//>` : null}`}</td></tr>`)}</tbody></table>
          ${rows.some(r => r.blocked && !r.outside) ? html`<p class="tt-sub">${N.blocked}: ${N.blockedWhy}</p>` : null}` : html`<p class="tt-sub">${N.none}</p>`}`}
    <//>` : null;
    return html`<${Card}>
        <${WeekHead} v=${v} week=${week} move=${p.move} />
        <p class="tt-sub">${N.lead}</p>
        <div class="tt-rowb">${seen?.fetchedAt ? html`<${Sub}>${N.fetched(C.stamp(seen.fetchedAt))}<//>` : null}
          <${Btn} primary disabled=${p.off || busy} onClick=${() => read(false)}>${busy ? N.reading : N.read}<//></div>
        ${pop}
      <//>`;
  }

  Object.assign(TT.Plan, { course: Course, neis: Neis });
})();
