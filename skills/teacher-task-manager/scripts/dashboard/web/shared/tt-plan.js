/* 수업 시간표 관리 (TT-REBUILD-01): the group 「시간표 편성」 — 학기·일과 · 시수표 · 기초 시간표 · 날짜에 적용.
   Design 5.3. For a teacher who holds the plan job. The order of the work is the five steps drawn on top of every page
   of this group until the first publication: 학기 → 일과 시간·휴업일 → 시수표 → 기초 시간표 → 날짜에 적용과 공개.
   A step is marked done only by what the server's answer holds. The page object `p` is described in tt-mine.js.

   Server facts these pages lean on (src/timetable/planner.js, calendar.js, imports.js):
   - `bell` saves one period and checks all twenty periods against each other; a period without a bell has a default
     time. So the bells are saved in an order in which every step leaves the twenty in sequence, and the periods after
     the school's last one get short filler times behind it.
   - Changing only the hours of a row of 시수표 keeps its placed lessons; changing another condition takes them off.
   - `calendarApply` needs every lesson of the chosen grade placed. */
(function () {
  'use strict';
  const TT = window.TMTT = window.TMTT || {};
  const { useState, useEffect } = window.preactHooks;
  const X = TT.Text, C = TT.Core, P = TT.Parts, M = TT.Mine;
  const { html, Btn, Chip, Card, Empty, Sub, Why, KV, BA, Grid, More, Popup, classLabel } = P;
  const L = X.plan;

  const field = (label, control) => html`<label class="tt-field"><span>${label}</span>${control}</label>`;
  const text = (value, set, more = {}) => html`<input class="tt-input" value=${value} onInput=${e => set(e.currentTarget.value)} ...${more} />`;
  const pick = (value, set, options, more = {}) => html`<select class="tt-select" value=${value} onChange=${e => set(e.currentTarget.value)} ...${more}>
    ${options.map(o => html`<option value=${o[0]}>${o[1]}</option>`)}</select>`;
  const gradesOf = v => C.grades(v);
  const firstGrade = v => v.grant?.grade || [...new Set((v.planner?.demands || []).map(d => d.grade))].sort((a, b) => a - b)[0] || 1;
  const gradePick = (v, grade, set) => gradesOf(v).length > 1 ? pick(grade, val => set(Number(val)), gradesOf(v).map(g => [g, L.gradeOf(g)]), { 'aria-label': X.hours.grade, class: 'tt-select tt-short' })
    : html`<b>${L.gradeOf(grade)}</b>`;

  /* ---------- the five steps ---------- */
  function Steps({ p }) {
    const { v } = p;
    if (v.edition) return null;
    const plan = v.planner || {};
    const totals = plan.totals || [];
    const done = [!!v.term, !!(plan.bells || []).length, !!(plan.demands || []).length,
      totals.length > 0 && totals.every(t => t.remaining <= 0), (v.draft || []).length > 0];
    const now = done.indexOf(false);
    return html`<div class="tt-steps">${L.steps.map(([name, sub], i) => html`<div class=${'tt-step' + (i === now ? ' now' : '') + (done[i] ? ' done' : '')}>
      <span class="n">${done[i] ? L.stepDone : L.stepNo(i)}</span><b>${name}</b><span class="tt-sub">${sub}</span></div>`)}</div>`;
  }

  /* ---------- 학기·일과 ---------- */
  const mins = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const hhmm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const goodTime = t => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t || '');
  // The server's time of a period that has no bell.
  const defaultBell = period => { const o = period - 1, start = o < 10 ? 540 + o * 50 : 1040 + (o - 10) * 40; return [start, start + (o < 10 ? 45 : 35)]; };
  const FILLER = 5;   // minutes of a filler period behind the school's last one
  function bellsOf(v, grade) {
    const saved = new Map((v.planner?.bells || []).filter(b => b.grade === grade).map(b => [b.period, [mins(b.start), mins(b.end)]]));
    return { saved, at: period => saved.get(period) || defaultBell(period) };
  }
  // An order of saving in which the twenty periods stay in sequence after every single save; null when there is none.
  function bellOrder(current, target) {
    const cur = current.slice(), todo = [], pending = new Set();
    for (let i = 1; i <= 20; i++) if (cur[i][0] !== target[i][0] || cur[i][1] !== target[i][1]) pending.add(i);
    while (pending.size) {
      const next = [...pending].find(i => (i === 1 || target[i][0] >= cur[i - 1][1]) && (i === 20 || target[i][1] <= cur[i + 1][0]));
      if (!next) return null;
      cur[next] = target[next]; pending.delete(next); todo.push(next);
    }
    return todo;
  }
  function Bells({ p }) {
    const { v } = p;
    const [grade, setGrade] = useState(firstGrade(v));
    const [rows, setRows] = useState(null);       // [{ start, end }] as typed; null = as saved
    const [fill, setFill] = useState({ first: '08:50', lesson: 45, rest: 10, lunchAfter: 4, lunch: 60, count: 7 });
    // The run of saves opens a popup (owner 2026-12-18): { done, all } while it runs, then { said } with the end.
    const [progress, setProgress] = useState(null);
    const bells = bellsOf(v, grade);
    const real = [...bells.saved].filter(([, t]) => t[1] - t[0] > FILLER).sort((a, b) => a[0] - b[0]);
    const shown = rows || real.map(([, t]) => ({ start: hhmm(t[0]), end: hhmm(t[1]) }));
    useEffect(() => { setRows(null); }, [grade, v.version]);
    const set = (k, val) => setFill(old => ({ ...old, [k]: val }));
    const doFill = () => {
      if (!goodTime(fill.first)) { p.say(L.bellBad); return; }
      let t = mins(fill.first);
      const out = [];
      for (let i = 1; i <= Number(fill.count); i++) {
        out.push({ start: hhmm(t), end: hhmm(t + Number(fill.lesson)) });
        t += Number(fill.lesson) + (i === Number(fill.lunchAfter) ? Number(fill.lunch) : Number(fill.rest));
      }
      if (t > 23 * 60) { p.say(L.bellLate); return; }
      setRows(out);
    };
    const edit = (i, key, val) => setRows(shown.map((r, j) => j === i ? { ...r, [key]: val } : r));
    const save = async () => {
      if (!shown.length || shown.some(r => !goodTime(r.start) || !goodTime(r.end) || r.start >= r.end)
        || shown.some((r, i) => i && shown[i - 1].end > r.start)) { p.say(L.bellBad); return; }
      const target = [null], current = [null];
      const last = mins(shown[shown.length - 1].end);
      for (let i = 1; i <= 20; i++) {
        target.push(i <= shown.length ? [mins(shown[i - 1].start), mins(shown[i - 1].end)] : [last + (i - shown.length - 1) * FILLER, last + (i - shown.length) * FILLER]);
        current.push(bells.at(i));
      }
      if (target[20][1] > 23 * 60 + 55) { p.say(L.bellLate); return; }
      const order = bellOrder(current, target);
      if (!order) { p.say(L.bellStuck); return; }
      if (!order.length) { p.say(L.bellSame); return; }
      let done = 0;
      for (const period of order) {
        setProgress({ done, all: order.length });
        const sent = await p.write('bell', { grade, period, start: hhmm(target[period][0]), end: hhmm(target[period][1]) });
        if (!sent.ok) {
          // A save without an answer: the popup gives way to the window's band and its [결과 확인]; nothing is sent again.
          if (sent.error === 'lost') setProgress(null);
          else setProgress({ said: L.bellStopped(period, sent.error === 'conflict' ? L.bellPublished : p.words(sent.error)) });
          return;
        }
        done++;
      }
      setProgress({ said: L.bellSaved }); setRows(null);
    };
    const running = !!progress && !progress.said;
    const num = (key, max) => html`<input type="number" class="tt-input tt-mini" min="1" max=${max} value=${fill[key]} onInput=${e => set(key, e.currentTarget.value)} />`;
    return html`<${Card} title=${L.bells} right=${gradePick(v, grade, setGrade)}>
      <div class="tt-week"><${Sub}>${L.fill}<//>
        <span class="tt-pair"><${Sub}>${L.first}<//><input type="time" class="tt-input tt-date" value=${fill.first} onInput=${e => set('first', e.currentTarget.value)} /></span>
        <span class="tt-pair"><${Sub}>${L.lesson}<//>${num('lesson', 120)}<${Sub}>${L.minutes}<//></span>
        <span class="tt-pair"><${Sub}>${L.rest}<//>${num('rest', 60)}<${Sub}>${L.minutes}<//></span>
        <span class="tt-pair"><${Sub}>${L.lunchAfter}<//>${pick(fill.lunchAfter, val => set('lunchAfter', Number(val)), [3, 4, 5, 6].map(n => [n, L.afterPeriod(n)]), { class: 'tt-select tt-short' })}${num('lunch', 120)}<${Sub}>${L.minutes}<//></span>
        <span class="tt-pair"><${Sub}>${L.count}<//>${num('count', 12)}</span>
        <${Btn} onClick=${doFill}>${L.fillDo}<//></div>
      ${shown.length ? html`<table class="tt-ba tt-bells"><thead><tr><th>${L.period}</th>${shown.map((_, i) => html`<th>${i + 1}</th>`)}</tr></thead>
        <tbody><tr><td>${L.from}</td>${shown.map((r, i) => html`<td><input type="time" class="tt-input tt-time" aria-label=${X.period(i + 1) + ' ' + L.from} value=${r.start} onInput=${e => edit(i, 'start', e.currentTarget.value)} /></td>`)}</tr>
          <tr><td>${L.to}</td>${shown.map((r, i) => html`<td><input type="time" class="tt-input tt-time" aria-label=${X.period(i + 1) + ' ' + L.to} value=${r.end} onInput=${e => edit(i, 'end', e.currentTarget.value)} /></td>`)}</tr></tbody></table>`
        : html`<p class="tt-sub">${L.bellsNone}</p>`}
      <div class="tt-rowb"><${Sub}>${L.bellNote}<//>
        <${Btn} primary disabled=${p.off || !!progress || !rows} onClick=${save}>${L.bellSave}<//></div>
      ${progress ? html`<${Popup} title=${L.bells} busy=${running} onClose=${() => setProgress(null)}
        foot=${html`<${Btn} data-autofocus disabled=${running} onClick=${() => setProgress(null)}>${X.close}<//>`}>
        <p class="tt-say" role="status">${running ? L.bellProgress(progress.done, progress.all) : progress.said}</p><//>` : null}
    <//>`;
  }
  function Term({ p }) {
    const { v } = p;
    const y = Number(v.today.slice(0, 4)), m = Number(v.today.slice(5, 7));
    const year0 = m >= 3 ? y : y - 1, half0 = m >= 3 && m <= 7 ? 1 : 2;
    const last = C.add((year0 + 1) + '-03-01', -1);
    const [adding, setAdding] = useState(false);
    const [t, setT] = useState({ year: year0, half: half0, start: v.today, end: half0 === 1 ? (year0 + '-07-24' > v.today ? year0 + '-07-24' : last) : ((year0 + 1) + '-02-12' > v.today ? (year0 + 1) + '-02-12' : last) });
    const [h, setH] = useState({ day: '', grade: 0, label: '' });
    const [r, setR] = useState({ name: '', capacity: '', grade: firstGrade(v) });
    const set = (k, val) => setT(old => ({ ...old, [k]: val }));
    const plan = v.planner || {};
    const terms = v.terms || [];
    const make = async () => {
      const year = Number(t.year);
      if (!(t.start < t.end)) { p.say(L.termBad.order); return; }
      if (t.start < year + '-03-01' || t.end >= (year + 1) + '-03-01') { p.say(L.termBad.range(year)); return; }
      if (terms.some(x => t.start <= x.end && t.end >= x.start)) { p.say(L.termBad.overlap); return; }
      const done = await p.run('term', { year, half: Number(t.half), start: t.start, end: t.end }, L.termMade, { conflict: L.termBad.overlap });
      if (done.ok) setAdding(false);
    };
    const form = html`<div class="tt-form">
      <label>${L.year}</label><span><input type="number" class="tt-input tt-num" min="2000" max="2100" value=${t.year} onInput=${e => set('year', e.currentTarget.value)} /> <${Sub}>${L.year}<//></span>
      <label>${L.half}</label><span class="tt-radios">${[[1, L.half1], [2, L.half2]].map(([val, name]) => html`<label class="tt-radio"><input type="radio" name="tt-half" checked=${Number(t.half) === val} onChange=${() => set('half', val)} />${name}</label>`)}</span>
      <label>${L.start}</label><span><input type="date" class="tt-input tt-date" value=${t.start} onInput=${e => set('start', e.currentTarget.value)} /> <${Sub}>${L.startNote}<//></span>
      <label>${L.end}</label><span><input type="date" class="tt-input tt-date" value=${t.end} onInput=${e => set('end', e.currentTarget.value)} /></span></div>
      <div class="tt-rowb left"><${Btn} primary disabled=${p.off || !v.canCreateTerm} onClick=${make}>${L.termNew}<//>
        ${terms.length ? html`<${Btn} onClick=${() => setAdding(false)}>${X.cancel}<//>` : null}<${Sub}>${L.termNote}<//></div>`;
    if (!v.term) return html`<${Steps} p=${p} /><${Card} title=${L.termNew}>${form}<//><${Card}><${Sub}>${L.afterTerm}<//><//>`;
    const addHoliday = async () => {
      if (!h.day) { p.say(L.needAll); return; }
      const done = await p.run('holiday', { day: h.day, grade: Number(h.grade), label: h.label.trim() }, L.holidayAdded, { conflict: L.holidayBusy });
      if (done.ok) setH({ day: '', grade: 0, label: '' });
    };
    const addRoom = async () => {
      if (!r.name.trim() || !(Number(r.capacity) > 0)) { p.say(L.needAll); return; }
      const done = await p.run('room', { grade: Number(r.grade), name: r.name.trim(), capacity: Number(r.capacity) }, L.roomAdded, { conflict: L.roomSame });
      if (done.ok) setR({ name: '', capacity: '', grade: r.grade });
    };
    const holidays = [...(plan.holidays || [])].sort((a, b) => a.day.localeCompare(b.day));
    return html`<${Steps} p=${p} />
      <${Card} title=${L.term}>
        <${P.Pages} rows=${terms} arrows label=${L.term + ' 쪽'} focus=${v.term.id} draw=${x => html`<div class="tt-lrow"><b>${L.termName(x)}</b><span>${C.mdw(x.start)} – ${C.mdw(x.end)}</span>
          ${x.id === v.term.id ? html`<${Chip} tone="ok">${L.current}<//>` : null}<span class="tt-sp"></span>
          ${x.id !== v.term.id && terms.length > 1 ? html`<${Btn} disabled=${p.off} onClick=${() => p.read(x.id)}>${L.show}<//>` : null}</div>`} />
        ${adding ? html`<div class="tt-line"></div>${form}` : html`<div class="tt-rowb"><${Btn} disabled=${!v.canCreateTerm} onClick=${() => setAdding(true)}>${L.termAdd}<//></div>`}
      <//>
      ${v.canPlan ? html`<${Bells} p=${p} />
      <div class="tt-two cards">
        <${Card} title=${L.holidays}>
          ${holidays.length ? html`<${P.Pages} rows=${holidays} arrows label=${L.holidays + ' 쪽'} draw=${x => html`<div class="tt-lrow"><b>${C.mdw(x.day)}</b><span>${x.label}</span><${Sub}>${x.grade ? L.gradeOf(x.grade) : L.allGrades}<//><span class="tt-sp"></span>
            <${More} items=${[{ text: L.remove, run: () => p.run('holidayRemove', { id: x.id }, L.holidayRemoved) }]} /></div>`} />` : html`<p class="tt-sub">${L.holidayNone}</p>`}
          <div class="tt-lrow"><input type="date" class="tt-input tt-date" aria-label=${L.day} min=${v.term.start} max=${v.term.end} value=${h.day} onInput=${e => { const day = e.currentTarget.value; setH(old => ({ ...old, day })); }} />
            ${pick(h.grade, val => setH(old => ({ ...old, grade: Number(val) })), [[0, L.allGrades], ...gradesOf(v).map(g => [g, L.gradeOf(g)])], { class: 'tt-select tt-short', 'aria-label': X.hours.grade })}
            <input class="tt-input tt-name" placeholder=${L.label} maxlength="36" value=${h.label} onInput=${e => { const label = e.currentTarget.value; setH(old => ({ ...old, label })); }} />
            <${Btn} disabled=${p.off} onClick=${addHoliday}>${L.add}<//></div>
        <//>
        <${Card} title=${L.rooms}>
          ${(plan.rooms || []).length ? plan.rooms.map(x => html`<div class="tt-lrow"><b>${x.name}</b><${Sub}>${L.capacityOf(x.capacity)} · ${L.gradeOf(x.grade)}<//></div>`) : html`<p class="tt-sub">${L.roomNone}</p>`}
          <div class="tt-lrow"><input class="tt-input tt-name" placeholder=${L.roomName} maxlength="36" value=${r.name} onInput=${e => { const name = e.currentTarget.value; setR(old => ({ ...old, name })); }} />
            <input type="number" class="tt-input tt-num" placeholder=${L.capacity} min="1" max="2000" value=${r.capacity} onInput=${e => { const capacity = e.currentTarget.value; setR(old => ({ ...old, capacity })); }} />
            ${pick(r.grade, val => setR(old => ({ ...old, grade: Number(val) })), gradesOf(v).map(g => [g, L.gradeOf(g)]), { class: 'tt-select tt-short', 'aria-label': X.hours.grade })}
            <${Btn} disabled=${p.off} onClick=${addRoom}>${L.add}<//></div>
        <//>
      </div>` : null}`;
  }

  /* ---------- 시수표 ---------- */
  const blankDemand = grade => ({ groups: '', subject: '', teacher: '', hours: 2, room: '', mate: '', blocks: 0, sync: '', special: '', specialHours: '', size: '' });
  function DemandForm({ p, d, grade, close }) {
    const { v } = p;
    const staff = v.staff || [];
    const [f, setF] = useState(() => d ? { groups: d.groups.join(','), subject: d.subject, teacher: d.teacher, hours: d.hours, room: d.room, mate: d.assistants?.[0]?.teacher || '',
      blocks: (d.blocks || []).length, sync: d.sync || '', special: d.specialRoom || '', specialHours: d.specialHours || '', size: d.size || '' } : blankDemand(grade));
    const set = (k, val) => setF(old => ({ ...old, [k]: val }));
    const total = (v.planner?.totals || []).find(t => t.id === d?.id);
    const groups = String(f.groups).split(',').map(s => Number(s.trim())).filter(n => Number.isInteger(n) && n > 0);
    const t = staff.find(x => x.id === f.teacher), mate = staff.find(x => x.id === f.mate);
    const cond = d && (f.groups !== d.groups.join(',') || f.subject !== d.subject || f.teacher !== d.teacher || f.room !== d.room || f.mate !== (d.assistants?.[0]?.teacher || '')
      || Number(f.blocks) !== (d.blocks || []).length || f.sync !== (d.sync || '') || f.special !== (d.specialRoom || '') || String(f.specialHours) !== String(d.specialHours || ''));
    const save = async () => {
      const hours = Number(f.hours);
      if (!groups.length || !f.subject.trim() || !t || !f.room.trim() || !(hours > 0)) { p.say(L.needAll); return; }
      const body = { ...(d ? { id: d.id } : {}), grade, group: groups[0], ...(groups.length > 1 ? { groups, size: Number(f.size) || undefined } : {}), subject: f.subject.trim(), room: f.room.trim(), hours,
        teacher: t.id, post: t.post, assistants: mate ? [{ teacher: mate.id, post: mate.post }] : [], blocks: Array.from({ length: Number(f.blocks) || 0 }, () => 2),
        ...(f.sync.trim() ? { sync: f.sync.trim() } : {}), ...(f.special.trim() ? { specialRoom: f.special.trim(), specialHours: Number(f.specialHours) || 1 } : {}),
        ...(d?.course ? { course: d.course } : d?.timeBand && !f.sync.trim() ? { timeBand: d.timeBand } : {}), ...(d?.short ? { short: d.short } : {}) };
      const done = await p.run('demand', body, d ? L.demandSaved : L.demandAdded, { conflict: cond && total?.assigned ? L.demandFixed : L.demandDup });
      if (done.ok) close();
    };
    const remove = async () => { const done = await p.run('demandRemove', { id: d.id }, L.demandRemoved, { conflict: L.demandFixed }); if (done.ok) close(); };
    return html`<div class="tt-open tt-dform">
      <div class="tt-fields">
        ${field(L.klass, text(f.groups, val => set('groups', val), { placeholder: L.klassHint, maxlength: 40 }))}
        ${field(L.subject, text(f.subject, val => set('subject', val), { maxlength: 36 }))}
        ${field(L.teacher, pick(f.teacher, val => set('teacher', val), [['', ''], ...staff.map(x => [x.id, x.name])]))}
        ${field(L.hours, html`<input type="number" class="tt-input" min="1" max="40" value=${f.hours} onInput=${e => set('hours', e.currentTarget.value)} />`)}
        ${field(L.room, text(f.room, val => set('room', val), { maxlength: 36, placeholder: groups.length ? grade + '-' + groups[0] + ' 교실' : '' }))}
        ${field(L.mates, pick(f.mate, val => set('mate', val), [['', L.matesHint], ...staff.filter(x => x.id !== f.teacher).map(x => [x.id, x.name])]))}
        ${field(L.blocks, pick(f.blocks, val => set('blocks', Number(val)), Array.from({ length: Math.floor((Number(f.hours) || 0) / 2) + 1 }, (_, i) => [i, L.blocksOf(i)])))}
        ${field(L.sync, text(f.sync, val => set('sync', val), { maxlength: 36, placeholder: L.syncHint }))}
        ${field(L.special, text(f.special, val => set('special', val), { maxlength: 36 }))}
        ${f.special.trim() ? field(L.specialHours, html`<input type="number" class="tt-input" min="1" max=${f.hours} value=${f.specialHours} onInput=${e => set('specialHours', e.currentTarget.value)} />`) : null}
        ${groups.length > 1 ? field(X.plan.size, html`<input type="number" class="tt-input" min="1" max="2000" value=${f.size} onInput=${e => set('size', e.currentTarget.value)} />`) : null}
      </div>
      ${total ? html`<p class="tt-sub">${L.placed(total.assigned, total.hours)}${total.remaining < 0 ? ' · ' + L.over(-total.remaining) : ''}</p>` : null}
      ${d?.course ? html`<${Why} tone=${d.courseChanged ? 'warn' : ''}>${X.course.demandNote}${d.courseChanged ? ' ' + X.course.demandStale : ''}<//>` : null}
      ${cond && total?.assigned ? html`<${Why} tone="warn">${L.condNote(total.assigned)}<//>` : null}
      <div class="tt-rowb">${d ? html`<${More} items=${[{ text: L.demandRemove + (total?.assigned ? ' · ' + L.removeNote(total.assigned) : ''), run: remove }]} />` : null}
        <${Btn} onClick=${close}>${X.cancel}<//><${Btn} primary disabled=${p.off} onClick=${save}>${L.demandSave}<//></div>
    </div>`;
  }
  // What a pasted sheet says. Two shapes are read: six cells a line (학년 · 반 · 과목 · 교사 · 시수 · 교실), and the
  // table a school already has (교사별 시수표): one row a subject and teacher, one column a class, under a row of
  // grades (1학년 …) and a row of class numbers. The short subject name is the one that tells 공국2A from 공국2B.
  const hoursRows = (raw, grade) => {
    const table = raw.split(/\r?\n/).map(line => line.split('\t').map(c => c.trim())).filter(r => r.some(Boolean));
    const top = table.findIndex(r => r.some(c => /^\d+\s*학년$/.test(c)));
    if (top >= 0 && table[top + 1]) {
      const head = table[top], nums = table[top + 1], cols = [];
      let g = 0;
      head.forEach((c, i) => {
        const m = /^(\d+)\s*학년$/.exec(c);
        if (m) g = Number(m[1]); else if (c) g = 0;
        if (g && /^\d+$/.test(nums[i] || '')) cols.push({ i, grade: g, group: Number(nums[i]) });
      });
      const at = re => head.findIndex(c => re.test(c));
      const who = at(/교사|선생/), what = at(/단축/) >= 0 ? at(/단축/) : at(/과목/);
      const hours = c => /^\d+(\.0+)?$/.test(c || '') ? Number(c) : 0;
      if (cols.length && who >= 0 && what >= 0) return table.slice(top + 2).flatMap(r => !r[who] || !r[what] ? []
        : cols.filter(c => hours(r[c.i]) > 0).map(c => ({ grade: c.grade, group: c.group, subject: r[what], teacherName: r[who], hours: hours(r[c.i]), room: c.grade + '-' + c.group + ' 교실' })));
    }
    return raw.split(/\r?\n/).map(line => line.split(/\t|,/).map(c => c.trim())).filter(c => c.some(Boolean))
      .map(c => ({ grade: Number(c[0]) || grade, group: Number(c[1]), subject: c[2] || '', teacherName: c[3] || '', hours: Number(c[4]), room: c[5] || (Number(c[0]) || grade) + '-' + c[1] + ' 교실' }));
  };
  const PASTE_ROWS = 400;   // the server takes 500 rows a command
  function Paste({ p, grade, close }) {
    const [raw, setRaw] = useState('');
    const [seen, setSeen] = useState(null);
    const [busy, setBusy] = useState(false);
    const parts = rows => Array.from({ length: Math.ceil(rows.length / PASTE_ROWS) }, (_, i) => ({ rows: rows.slice(i * PASTE_ROWS, (i + 1) * PASTE_ROWS), startRow: i * PASTE_ROWS + 1, startColumn: 1 }));
    const preview = async () => {
      const rows = hoursRows(raw, grade);
      if (!rows.length) { p.say(L.pasteNone); return; }
      setBusy(true);
      const sum = { rows, read: 0, issues: [], added: 0, skipped: 0, canApply: true };
      for (const body of parts(rows)) {
        const done = await p.query('demandImportPreview', body);
        if (!done.ok) { setBusy(false); p.say(p.words(done.error)); return; }
        sum.read += done.result.rows.length + done.result.issues.length; sum.issues.push(...done.result.issues);
        sum.added += done.result.added; sum.skipped += done.result.skipped; sum.canApply = sum.canApply && done.result.canApply;
      }
      setBusy(false); setSeen(sum);
    };
    const go = async () => {
      setBusy(true);
      let put = 0;
      for (const body of parts(seen.rows)) {
        const done = await p.write('demandImport', body);
        if (!done.ok) {
          setBusy(false);
          // A command without an answer: the popup gives way to the window's band and its [결과 확인]; nothing is sent again.
          if (done.error === 'lost') close(); else p.say((put ? L.pasteStopped(put) + ' ' : '') + p.words(done.error));
          return;
        }
        put += body.rows.length;
      }
      setBusy(false); p.say(L.pasted(seen.added)); close();
    };
    // An issue names the line it is about: the teacher, the class and the subject.
    const about = i => { const r = seen.rows[i.row - 1]; return r ? [r.teacherName, X.classShort(r.grade, r.group), r.subject].filter(Boolean).join(' · ') : L.rowNo(i.row); };
    // The pasted sheet, its preview and [가져오기] are one popup (owner 2026-12-18); every issue line is there, the middle scrolls.
    return html`<${Popup} title=${L.paste} size="mid" busy=${busy} onClose=${close}
      foot=${html`<${Btn} disabled=${busy} onClick=${close}>${X.cancel}<//><${Btn} primary disabled=${p.off || busy || !seen?.canApply} onClick=${go}>${L.pasteGo(seen?.added || 0)}<//>`}>
      <p class="tt-sub">${L.pasteHint}</p>
      <textarea class="tt-area" rows="6" data-autofocus value=${raw} onInput=${e => { setRaw(e.currentTarget.value); setSeen(null); }}></textarea>
      <div class="tt-rowb"><${Btn} disabled=${p.off || busy} onClick=${preview}>${L.pastePreview}<//></div>
      ${seen ? html`<p class="tt-sub">${[L.pasteRead(seen.read), L.pasteAdd(seen.added), L.pasteSkip(seen.skipped)].join(' · ')}</p>
        ${seen.issues.map(i => html`<${Why} tone="warn">${about(i)}: ${L.pasteIssue[i.reason] || i.reason}<//>`)}` : null}
    <//>`;
  }
  function Demand({ p }) {
    const { v } = p;
    const [grade, setGrade] = useState(firstGrade(v));
    const [open, setOpen] = useState('');     // a demand id, 'new' or 'paste'
    if (!v.term) return html`<${M.Nothing} p=${p} />`;
    const plan = v.planner || {};
    const rows = (plan.demands || []).filter(d => d.grade === grade);
    const totals = new Map((plan.totals || []).map(t => [t.id, t]));
    const groups = [...new Set(rows.flatMap(d => d.groups))].sort((a, b) => a - b);
    const lines = new Map();
    for (const d of rows) {
      const key = d.subject + '\u0000' + d.teacher;
      if (!lines.has(key)) lines.set(key, { key, subject: d.subject, teacherName: d.teacherName, cells: new Map(), list: [] });
      lines.get(key).cells.set(d.group, d); lines.get(key).list.push(d);
    }
    const sorted = [...lines.values()].sort((a, b) => a.subject.localeCompare(b.subject, 'ko') || a.teacherName.localeCompare(b.teacherName, 'ko'));
    const close = () => setOpen('');
    return html`<${Steps} p=${p} />
      <${Card}>
        <div class="tt-week">${gradePick(v, grade, g => { setGrade(g); close(); })}<span class="tt-sp"></span>
          <${Btn} disabled=${p.off} onClick=${() => setOpen(open === 'new' ? '' : 'new')}>${L.addLesson}<//>
          <${More} items=${[{ text: L.paste, run: () => setOpen('paste') }]} /></div>
        ${open === 'new' ? html`<${DemandForm} key="new" p=${p} grade=${grade} close=${close} />` : null}
        ${open === 'paste' ? html`<${Paste} p=${p} grade=${grade} close=${close} />` : null}
        ${!rows.length ? html`<p class="tt-sub">${L.demandNone}</p>` : html`<table class="tt-ba num tt-demand"><thead><tr><th>${L.subject}</th><th class="l">${L.teacher}</th>${groups.map(g => html`<th>${X.classShort(grade, g)}</th>`)}<th>${L.sum}</th></tr></thead>
          <tbody>${sorted.map(line => html`<tr><td class="nm">${line.subject}</td><td class="l">${line.teacherName}</td>
              ${groups.map(g => { const d = line.cells.get(g), t = d && totals.get(d.id);
                return html`<td>${d ? html`<button type="button" class=${'tt-hours' + (open === d.id ? ' on' : '') + (t && t.remaining < 0 ? ' over' : '')} aria-expanded=${open === d.id ? 'true' : 'false'}
                  title=${t ? L.placed(t.assigned, t.hours) : null} onClick=${() => setOpen(open === d.id ? '' : d.id)}>${d.hours}${d.groups.length > 1 ? '*' : ''}</button>` : ''}</td>`; })}
              <td>${line.list.reduce((a, d) => a + d.hours, 0)}</td></tr>
            ${line.list.some(d => d.id === open) ? html`<tr class="tt-inrow"><td colspan=${groups.length + 3}><${DemandForm} key=${open} p=${p} d=${line.list.find(d => d.id === open)} grade=${grade} close=${close} /></td></tr>` : null}`)}
            <tr class="tt-foot"><td>${L.classTotal}</td><td class="l"></td>${groups.map(g => html`<td>${rows.filter(d => d.groups.includes(g)).reduce((a, d) => a + d.hours, 0)}</td>`)}
              <td>${rows.reduce((a, d) => a + d.hours, 0)}</td></tr></tbody></table>`}
      <//>`;
  }

  /* ---------- 기초 시간표 ---------- */
  function Base({ p }) {
    const { v } = p;
    const [grade, setGrade] = useState(firstGrade(v));
    const [mode, setMode] = useState('class');
    const [which, setWhich] = useState('');
    const [unit, setUnit] = useState('');             // an unplaced lesson that is being placed
    const [sel, setSel] = useState(null);             // { id } a placed lesson, { w, period } an empty cell
    const [auto, setAuto] = useState(null);           // null | { mode, priority, periods, seen }: the popup 「자동으로 채우기」
    const [autoBusy, setAutoBusy] = useState(false);  // a command of that popup is running
    if (!v.term) return html`<${M.Nothing} p=${p} />`;
    const plan = v.planner || {};
    const demands = new Map((plan.demands || []).map(d => [d.id, d]));
    const units = (plan.units || []).filter(u => u.grade === grade);
    const unitMap = new Map((plan.units || []).map(u => [u.id, u]));
    const placed = new Map((plan.placements || []).map(x => [x.id, x]));
    const blocks = plan.blocks || [];
    const ds = u => u.demands.map(id => demands.get(id)).filter(Boolean);
    const label = u => { const d = ds(u)[0]; return d ? [d.teacherName, d.subject, classLabel(d)].join(' · ') + (u.demands.length > 1 ? ' 외 ' + (u.demands.length - 1) : '') : ''; };
    // Every period a placed lesson takes, for every demand in it (all grades: a teacher or a room is shared).
    const taken = [];
    for (const [id, pl] of placed) { const u = unitMap.get(id); if (u) for (const d of ds(u)) for (let k = 0; k < u.length; k++) taken.push({ id, w: pl.weekday, period: pl.period + k, d, lock: pl.lock }); }
    const teachersOf = d => [d.teacher, ...(d.assistants || []).map(a => a.teacher)];
    const hit = (d, e) => teachersOf(d).some(t => teachersOf(e.d).includes(t)) ? 'teacher' : d.grade === e.d.grade && d.groups.some(g => e.d.groups.includes(g)) ? 'group' : C.flat(d.room) === C.flat(e.d.room) ? 'room' : '';
    const blockedBy = (d, w, period) => blocks.find(b => b.grade === d.grade && (!b.weekday || b.weekday === w) && (!b.period || b.period === period)
      && (!b.teacher || teachersOf(d).includes(b.teacher)) && (!b.group || d.groups.includes(b.group)) && (!b.room || C.flat(b.room) === C.flat(d.room)));
    const days = auto?.periods || 7;
    const whyNot = (u, w, period) => {
      if (period + u.length - 1 > Math.max(days, 7)) return 'short';
      for (let k = 0; k < u.length; k++) for (const d of ds(u)) {
        if (blockedBy(d, w, period + k)) return 'block';
        for (const e of taken) if (e.id !== u.id && e.w === w && e.period === period + k) { const why = hit(d, e); if (why) return why; }
      }
      return '';
    };
    const inGrade = [...demands.values()].filter(d => d.grade === grade);
    const options = mode === 'class' ? [...new Set(inGrade.flatMap(d => d.groups))].sort((a, b) => a - b).map(g => [String(g), X.classOf(grade, g)])
      : mode === 'teacher' ? [...new Map(inGrade.map(d => [d.teacher, d.teacherName]))].sort((a, b) => a[1].localeCompare(b[1], 'ko'))
      : [...new Set(inGrade.map(d => d.room))].sort((a, b) => a.localeCompare(b, 'ko')).map(r => [r, r]);
    const key = options.some(o => o[0] === which) ? which : options[0]?.[0] || '';
    const inView = d => mode === 'class' ? d.grade === grade && d.groups.includes(Number(key)) : mode === 'teacher' ? teachersOf(d).includes(key) : C.flat(d.room) === C.flat(key);
    const waiting = units.filter(u => !placed.has(u.id));
    const chosen = unit && waiting.find(u => u.id === unit) || null;
    // A lesson that was taken off meanwhile is no longer chosen.
    const picked = sel?.id && placed.has(sel.id) ? unitMap.get(sel.id) || null : null;
    const applied = (v.draft || []).some(l => l.demandId);
    const top = Math.max(7, ...taken.map(e => e.period), ...(chosen ? [chosen.length] : []));
    const viewBlock = (w, period) => blocks.find(b => b.grade === grade && (!b.weekday || b.weekday === w) && (!b.period || b.period === period)
      && (mode === 'class' ? b.group === Number(key) : mode === 'teacher' ? b.teacher === key : b.room && C.flat(b.room) === C.flat(key)));
    const place = async (w, period) => { const done = await p.run('place', { id: chosen.id, weekday: w, period }, L.placedOne); if (done.ok) setUnit(''); };
    const staffOf = id => (v.staff || []).find(t => t.id === id);
    const block = () => {
      const t = mode === 'teacher' ? staffOf(key) : null;
      return p.run('block', { grade, weekday: sel.w, period: sel.period, ...(mode === 'class' ? { group: Number(key) } : mode === 'teacher' ? { teacher: t?.id, post: t?.post } : { room: key }) }, L.blockDone);
    };

    let side;
    if (picked) {
      const pl = placed.get(picked.id);
      const act = async (action, payload, ok) => { const done = await p.run(action, payload, ok); if (done.ok && action === 'unplace') setSel(null); };
      side = html`<${Card} cls="tt-side" title=${L.unitPanel}>
        <b class="tt-big">${label(picked)}</b>
        <${KV} rows=${[[X.mine.when, L.weekdays[pl.weekday - 1] + ' ' + X.period(pl.period) + (picked.length > 1 ? ' · ' + L.run(picked.length) : '')], [L.lock, L.lockWord[pl.lock] || pl.lock]]} />
        <div class="tt-acts">
          <${Btn} disabled=${p.off || pl.lock !== 'none'} onClick=${() => act('unplace', { id: picked.id }, L.unplaced1)}>${L.unplace}<//>
          ${pl.lock === 'none' ? html`<${Btn} disabled=${p.off} onClick=${() => act('lock', { id: picked.id, lock: 'manual' }, L.locked)}>${L.lock}<//>`
            : html`<${Btn} disabled=${p.off} onClick=${() => act('lock', { id: picked.id, lock: 'none' }, L.unlocked)}>${L.unlock}<//>`}
        </div><div class="tt-line"></div><p class="tt-sub">${L.lockNote}</p><//>`;
    } else if (sel && !sel.id) {
      const b = viewBlock(sel.w, sel.period);
      side = html`<${Card} cls="tt-side" title=${L.emptyPanel}>
        <${KV} rows=${[[X.mine.when, L.weekdays[sel.w - 1] + ' ' + X.period(sel.period)], [X.ops.view, options.find(o => o[0] === key)?.[1] || '']]} />
        <div class="tt-acts">${b ? html`<${Btn} disabled=${p.off} onClick=${() => p.run('blockRemove', { id: b.id }, L.blockUndone)}>${L.blockUndo}<//>`
          : html`<${Btn} disabled=${p.off || !key} onClick=${block}>${L.blockDo}<//>`}</div><//>`;
    } else {
      side = html`<${Card} cls="tt-side" title=${chosen ? label(chosen) : L.unitPanel}><p class="tt-sub">${chosen ? L.legend : L.pickHint}</p><//>`;
    }

    const body = () => ({ mode: auto.mode, priority: auto.priority, periods: Number(auto.periods), grade });
    const preview = async () => {
      setAutoBusy(true);
      const done = await p.query('autoPreview', body());
      setAutoBusy(false);
      if (done.ok) setAuto({ ...auto, seen: done.result }); else p.say(p.words(done.error));
    };
    const applyAuto = async () => {
      setAutoBusy(true);
      const done = await p.run('autoPlan', { ...body(), candidate: auto.seen.candidate }, L.autoApplied);
      setAutoBusy(false);
      // Applied, or no answer: the popup closes (the window's band then holds [결과 확인]; nothing is sent again).
      if (done.ok || done.error === 'lost') setAuto(null);
    };
    const closeAuto = () => setAuto(null);
    // The choices, [미리 보기], what it would do and [적용] are one popup (owner 2026-12-18); the whole list of lessons it
    // cannot place is there, the middle scrolls.
    const autoCard = auto ? html`<${Popup} title=${L.auto} size="mid" busy=${autoBusy} onClose=${closeAuto}
      foot=${html`<${Btn} disabled=${autoBusy} onClick=${closeAuto}>${X.cancel}<//><${Btn} primary disabled=${p.off || autoBusy || !auto.seen?.canApply} onClick=${applyAuto}>${L.autoApply}<//>`}>
      <div class="tt-week">
        <span class="tt-pair"><${Sub}>${L.autoScope}<//>${pick(auto.mode, val => setAuto({ ...auto, mode: val, seen: null }), [['fill', L.autoFill], ['rebuild', L.autoRebuild]])}</span>
        <span class="tt-pair"><${Sub}>${L.autoPriority}<//>${pick(auto.priority, val => setAuto({ ...auto, priority: val, seen: null }), [['spread', L.autoSpread], ['load', L.autoLoad]])}</span>
        <span class="tt-pair"><${Sub}>${L.autoPeriods}<//><input type="number" class="tt-input tt-mini" min="1" max="12" value=${auto.periods} onInput=${e => setAuto({ ...auto, periods: e.currentTarget.value, seen: null })} /></span>
        <span class="tt-sp"></span><${Btn} disabled=${p.off || autoBusy} onClick=${preview}>${L.autoPreview}<//></div>
      ${auto.seen ? html`<p class="tt-sub">${[L.autoPlaced(auto.seen.placements.length), L.autoLeft(auto.seen.unassigned.length)].join(' · ')}${!auto.seen.canApply ? ' · ' + L.autoNothing : ''}</p>
        ${auto.seen.limited ? html`<${Why} tone="warn">${L.autoLimited}<//>` : null}
        ${auto.seen.unassigned.map(x => html`<div class="tt-lrow"><span>${unitMap.get(x.id) ? label(unitMap.get(x.id)) : ''}</span><span class="tt-sp"></span>
          <${Sub}>${x.reasons.map(r => L.autoWhy[r] || r).join(' · ')}<//></div>`)}` : null}
    <//>` : null;

    return html`<${Steps} p=${p} />
      <div class="tt-stage"><${Chip}>${L.baseStage(applied)}<//><${Sub}>${L.baseStageNote}<//><span class="tt-sp"></span>
        ${gradePick(v, grade, g => { setGrade(g); setUnit(''); setSel(null); })}
        <${Btn} ground disabled=${p.off || !units.length} onClick=${() => setAuto({ mode: 'fill', priority: 'spread', periods: 7, seen: null })}>${L.auto}<//></div>
      ${autoCard}
      <${Card} title=${L.unplaced} small=${waiting.length || ''}>
        ${waiting.length ? html`<div class="tt-pool">${waiting.map(u => html`<button type="button" class=${'tt-poolitem' + (unit === u.id ? ' on' : '')} aria-pressed=${unit === u.id ? 'true' : 'false'}
          onClick=${() => { setUnit(unit === u.id ? '' : u.id); setSel(null); }}>${label(u)}${u.length > 1 ? html`<i>${L.run(u.length)}</i>` : null}</button>`)}</div>`
          : html`<p class="tt-sub">${units.length ? L.unplacedNone : L.baseNoDemand}</p>`}
      <//>
      ${units.length ? html`<div class="tt-cols"><${Card}>
        <div class="tt-week tt-week2"><${Sub}>${X.ops.view}<//>
          ${pick(mode, val => { setMode(val); setWhich(''); setSel(null); }, [['class', X.ops.byClass], ['teacher', X.ops.byTeacher], ['room', X.ops.byRoom]], { class: 'tt-select tt-short', 'aria-label': X.ops.view })}
          ${pick(key, val => { setWhich(val); setSel(null); }, options, { 'aria-label': X.ops.which })}<span class="tt-sp"></span>${chosen ? html`<${Sub}>${L.legend}<//>` : null}</div>
        <${Grid} small heads=${L.weekdays} periods=${Array.from({ length: top }, (_, i) => i + 1)} cell=${(w, period) => {
          const e = taken.find(x => x.w === w && x.period === period && inView(x.d));
          if (e) return { b: e.d.subject, s: mode === 'teacher' ? classLabel(e.d) : mode === 'room' ? classLabel(e.d) + ' · ' + e.d.teacherName : e.d.teacherName,
            tags: e.lock !== 'none' ? [{ t: L.lockWord[e.lock] || L.lock }] : [], picked: sel?.id === e.id, off: !!chosen,
            label: [L.weekdays[w - 1], X.period(period), e.d.subject].join(' '), pick: () => setSel(sel?.id === e.id ? null : { id: e.id }) };
          if (chosen) {
            const why = whyNot(chosen, w, period);
            return why ? { b: '', s: L.cant[why], off: true } : { b: ds(chosen)[0]?.subject || '', s: '', cls: 'can', label: [L.weekdays[w - 1], X.period(period)].join(' '), pick: () => place(w, period) };
          }
          return viewBlock(w, period) ? { b: L.blocked, s: '', cls: 'booked', picked: sel?.w === w && sel?.period === period, pick: () => setSel({ w, period }) } : null;
        }} empty=${(w, period) => chosen ? null : { picked: sel?.w === w && sel?.period === period, label: [L.weekdays[w - 1], X.period(period)].join(' '),
          pick: () => setSel(sel?.w === w && sel?.period === period ? null : { w, period }) }} />
      <//>${side}</div>` : null}`;
  }

  /* ---------- 날짜에 적용 ---------- */
  function Apply({ p }) {
    const { v } = p;
    const term = v.term;
    const [f, setF] = useState(() => ({ from: term ? (v.today > term.start && v.today <= term.end ? v.today : term.start) : '', to: term ? term.end : '', grade: 0 }));
    const [seen, setSeen] = useState(null);          // the preview: shown in the popup 「날짜에 적용」
    const [busy, setBusy] = useState(false);         // [작업본에 적용] is running
    if (!term) return html`<${M.Nothing} p=${p} />`;
    const set = (k, val) => { setF(old => ({ ...old, [k]: val })); setSeen(null); };
    const body = () => ({ from: f.from, to: f.to, ...(f.grade ? { grade: f.grade } : {}) });
    const preview = async () => {
      const done = await p.query('calendarPreview', body());
      if (done.ok) setSeen(done.result); else p.say(done.error === 'conflict' ? L.applyUnplaced : p.words(done.error));
    };
    const apply = async () => {
      setBusy(true);
      const done = await p.run('calendarApply', body(), L.applied, { conflict: L.applyConflict, stale: L.applyNothing });
      setBusy(false);
      if (done.ok) setSeen({ ...seen, applied: true, canApply: false });
      // No answer: the popup gives way to the window's band and its [결과 확인]; nothing is sent again.
      else if (done.error === 'lost') setSeen(null);
    };
    const close = () => setSeen(null);
    // [미리 보기] opens what the dates would get, with [작업본에 적용], in a popup (owner 2026-12-18).
    const pop = seen ? html`<${Popup} title=${X.menu.apply} size="mid" busy=${busy} onClose=${close}
      foot=${html`<${Btn} data-autofocus disabled=${busy} onClick=${close}>${seen.applied ? X.close : X.cancel}<//>
        <${Btn} primary disabled=${p.off || busy || !seen.canApply} onClick=${apply}>${L.applyDo}<//>`}>
      <div class="tt-tiles">${[[L.applyAdded, seen.added], [L.applyUpdated, seen.updated], [L.applyRemoved, seen.removed], [L.applyKept, seen.preserved]].map(([name, n]) =>
        html`<div class="tt-tile"><b>${n}</b><span>${name}</span></div>`)}</div>
      ${seen.days.length ? html`<p class="tt-sub">${L.applyDays}: ${seen.days.map(C.mdw).join(' · ')}</p>` : null}
      ${seen.conflicts.length ? html`<${Why} tone="warn">${L.applyConflict}<//>` : !seen.canApply && !seen.applied ? html`<p class="tt-sub">${L.applyNothing}</p>` : null}
      ${seen.applied ? html`<div class="tt-rowline"><${Sub}>${L.applyNext}<//><button type="button" class="tt-link" onClick=${() => { close(); p.go('publish'); }}>${X.ops.toPublish}</button></div>` : null}
    <//>` : null;
    return html`<${Steps} p=${p} />
      <${Card}>
        <p class="tt-sub first">${L.applyIntro}</p>
        <div class="tt-week">
          <input type="date" class="tt-input tt-date" aria-label=${L.start} min=${term.start} max=${term.end} value=${f.from} onInput=${e => set('from', e.currentTarget.value)} /><${Sub}>–<//>
          <input type="date" class="tt-input tt-date" aria-label=${L.end} min=${term.start} max=${term.end} value=${f.to} onInput=${e => set('to', e.currentTarget.value)} />
          ${gradesOf(v).length > 1 ? pick(f.grade, val => set('grade', Number(val)), [[0, L.allGrades], ...gradesOf(v).map(g => [g, L.gradeOf(g)])], { class: 'tt-select tt-short', 'aria-label': X.hours.grade }) : null}
          <span class="tt-sp"></span><${Btn} disabled=${p.off} onClick=${preview}>${L.applyPreview}<//></div>
        ${pop}
      <//>`;
  }

  TT.Plan = { term: Term, demand: Demand, base: Base, apply: Apply };
  TT.PlanParts = { Steps, field, text, pick, gradesOf, firstGrade, gradePick };
})();
