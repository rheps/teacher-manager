// Shared by the Windows tool, teacher phone and the local practice host. All proposals
// are computed by the service. No client-side action can turn a preview into a publication.
(function () {
  'use strict';
  const { h, Fragment } = window.preact;
  const { useState, useEffect, useRef } = window.preactHooks;
  const T = window.TMTimetableText;
  const el = (tag, cls, ...children) => h(tag, cls ? { class: cls } : null, ...children);
  const part = (...children) => h(Fragment, {}, ...children);
  const hint = text => el('p', 'ct-hint', text);
  const label = (s, node) => el('label', 'ct-field', el('span', '', s), node);
  const field = (s, name, value = '', type = 'text', attrs = {}) => label(s,
    h('input', { name, defaultValue: value, type, required: true, maxLength: 80, ...attrs }));
  const optional = (s, name, value) => field(s, name, value, 'text', { required: false });
  const num = (s, name, value, min = 1, max = 99, required = true) => field(s, name, value, 'number', { min, max, required });
  const date = (s, name, value, term) => field(s, name, value, 'date', { min: term?.start, max: term?.end });
  const check = (s, name, on = false) => el('label', 'tp-check', h('input', { name, type: 'checkbox', defaultChecked: on }), s);
  const options = rows => rows.map(([value, name]) => h('option', { key: value, value }, name));
  const select = (s, name, rows, initial = '', required = true) => label(s,
    h('select', { name, required }, rows.map(([value, title]) => h('option', { key: value, value, selected: String(initial) === String(value) }, title))));
  const choose = (s, rows, value, change) => label(s, h('select', { value, onChange: e => change(e.currentTarget.value) }, options(rows)));
  const fields = (...inputs) => el('div', 'ct-fields tp-fields', ...inputs);
  const actions = (...buttons) => el('div', 'ct-actions', ...buttons);
  const button = (title, run, primary, disabled) => h('button', { type: 'button', class: 'ct-btn' + (primary ? ' primary' : ''), onClick: run, disabled }, title);
  const submit = (title, primary = true, disabled) => h('button', { type: 'submit', disabled, class: 'ct-btn' + (primary ? ' primary' : '') }, title);
  const form = (onSave, ...body) => h('form', { class: 'tp-form', onSubmit: e => { e.preventDefault(); onSave(Object.fromEntries(new FormData(e.currentTarget))); } }, ...body);
  const card = (name, ...items) => el('section', 'ct-card tp-card', el('h3', 'tp-title', name), ...items);
  const list = items => items?.length ? el('div', 'tp-list', items) : null;
  const detail = (s, ...nodes) => h('details', { class: 'tp-detail' }, el('summary', '', s), ...nodes);
  const row = (title, ...items) => el('div', 'ct-row tp-row', el('strong', '', title),
    ...items.map(x => typeof x === 'string' || typeof x === 'number' ? el('span', '', x) : x));
  const titleOf = (g, n) => String(g) + T.grade + ' ' + n + T.classNumber;
  const weekday = T.days.split(' ').map((name, i) => [i + 1, name]);
  const period = (v = 1, min = 1) => num(T.period, 'period', v, min, 20);
  const grade = g => num(T.grade, 'grade', g || 1, 1, 12);
  const group = g => num(T.classNumber, 'group', g || 1);
  const comma = s => String(s || '').split(',').map(x => x.trim()).filter(Boolean);
  const compact = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null));
  const words = (...values) => values.filter(Boolean).join(' · ');
  const teacher = (v, id) => v.staff.find(t => t.id === id)?.name || T.unassigned;
  const staffRef = (v, id) => id ? { teacher: id, post: v.staff.find(t => t.id === id)?.post } : {};
  const staffPick = (v, required = true, current = '') => select(T.staff, 'teacher', [['', required ? T.pick : T.showAll], ...v.staff.map(t => [t.id, words(t.name, t.account)])], current, required);
  const multi = (v, s, name, current = []) => label(s, h('select', { multiple: true, name, size: 4 },
    v.staff.map(x => h('option', { value: x.id, selected: current.includes(x.id) }, words(x.name, x.account)))));
  const table = (titles, rows) => !rows.length ? hint(T.emptyPlan) : el('div', 'tp-scroll', el('table', 'tp-table',
    el('thead', '', el('tr', '', ...titles.map(t => h('th', { scope: 'col' }, t)))),
    el('tbody', '', ...rows.map(r => el('tr', '', ...r.map(v => el('td', '', v)))))));
  const metric = entries => el('div', 'tp-metrics', ...entries.map(([label, value]) => el('span', '', label, el('b', '', value ?? '–'))));
  // Accept the exported comma-quoted report as well as pasted tabular data.
  function comparisonRows(source) {
    const s = source.replace(/^\uFEFF/, '');
    if (s.includes('\t')) return s.split(/\r?\n/).filter(Boolean).map(line => line.split('\t').map(c => c.trim()));
    const result = [], fields = [];
    let quoted = false, value = '';
    for (let i = 0; i <= s.length; ++i) {
      const ch = i === s.length ? '\n' : s[i];
      if (ch === '"') {
        if (quoted && s[i + 1] === '"') { value += '"'; ++i; }
        else quoted = !quoted;
      } else if (!quoted && (ch === ',' || ch === '\n')) {
        fields.push(value.trim()); value = '';
        if (ch === '\n') {
          if (fields.some(Boolean)) result.push(fields.slice());
          fields.length = 0;
        }
      } else value += ch;
    }
    return quoted ? [] : result;
  }
  const textRows = s => s.replace(/^\uFEFF/, '').trimEnd().split(/\r?\n/).filter(Boolean).map(line => line.split('\t').map(c => c.trim()));
  const safe = text => /^[\s]*[=+@\-]/.test(String(text)) ? "'" + text : String(text ?? '');
  let saving = false;
  async function download(name, data, type = 'text/plain;charset=utf-8') {
    const save = window.TMTimetable?.saveFile;
    if (save) {
      if (saving) return;
      saving = true;
      let outcome;
      try { outcome = await save(name, data); } catch (_) { outcome = null; }
      finally { saving = false; }
      if (outcome?.cancelled || outcome?.started) return;
      const text = outcome?.saved ? T.fileSaved : outcome?.error === 'denied' ? T.denied
        : outcome?.error === 'unknown' ? T.failed
          : outcome?.error === 'capacity' && name.endsWith('.csv') ? T.fileSaveBig : T.fileSaveError;
      window.dispatchEvent(new CustomEvent('tm-timetable-save', { detail: { text, good: !!outcome?.saved } }));
      return;
    }
    const url = URL.createObjectURL(new Blob([data], { type }));
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  function csv(name, columns, rows) {
    const encode = cell => '"' + safe(cell).replaceAll('"', '""') + '"';
    download(name + '.csv', '\uFEFF' + [columns, ...rows].map(r => r.map(encode).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
  }
  function ImportRows({ columns, convert, send, limit = 200, disabled, compareFile = false, standalone = false }) {
    const [value, change] = useState(''), [error, fail] = useState('');
    const lines = compareFile ? comparisonRows(value) : textRows(value);
    const widths = compareFile ? [5, 7, 8] : [columns.length];
    if (lines.length && widths.includes(lines[0].length) && lines[0].every((c, i) =>
      c === columns[i] || (compareFile && i === 7 && (c === T.taught || c === T.actual)))) lines.shift();
    const valid = lines.length && lines.length <= limit && widths.includes(lines[0].length) && lines.every(r => r.length === lines[0].length);
    const controls = part(hint(columns.join(' · ')),
      label(compareFile ? T.paste + ' · CSV' : T.paste, h('textarea', { rows: 4, value, maxLength: 150000, onInput: e => { if (compareFile) send(null); fail(''); change(e.currentTarget.value); } })),
      actions(label(compareFile ? T.filePick + ' (.csv, .tsv, .txt)' : T.upload, h('input', { type: 'file', accept: compareFile ? '.tsv,.txt,.csv' : '.tsv,.txt', onChange: async e => {
        const f = e.currentTarget.files[0]; if (!f) return;
        if (compareFile) send(null);
        fail(''); change('');
        if (f.size > 180000) return fail(T.capacity);
        try { change(await f.text()); } catch (_) { fail(T.fileFail); }
      } })), button(T.template, () => download('template.tsv', '\uFEFF' + columns.join('\t') + '\r\n'))),
      error ? hint(error) : value && !valid ? hint(T.wrongFile) : null,
      valid ? part(table(columns.slice(0, lines[0].length), lines.slice(0, 8).map(r => r.slice(0, columns.length))), actions(button(T.readPreview + ' (' + lines.length + ')', () => send(lines.map(convert)), false, disabled))) : null);
    return standalone ? controls : detail(T.importRows, controls);
  }
  const names = item => titleOf(item.grade, item.group) + ' · ' + item.subject;
  const summary = totals => metric([['hours', T.plannedHours], ['assigned', T.assignedHours], ['remaining', T.remaining]]
    .map(([key, name]) => [name, totals.reduce((n, x) => n + x[key], 0)]));
  const reason = k => ({ teacher: T.teacherBusy, group: T.classBusy, room: T.roomBusy })[k] || T[k] || T.issues;
  const reasons = a => (a || []).map(reason).join(' · ');
  function Demand({ page, v, p, write, propose, g }) {
    const [selected, set] = useState('');
    const x = p.demands.find(d => d.id === selected) || {};
    const submitDemand = async (o, data) => {
      const groups = comma(o.groups).map(Number);
      const payload = compact({ ...o, id: x.id, grade: +o.grade, group: +o.group, hours: +o.hours, ...staffRef(v, o.teacher),
        groups: [...new Set([+o.group, ...groups])], assistants: data.getAll('assistants').map(id => staffRef(v, id)),
        blocks: comma(o.blocks).map(Number), specialHours: +o.specialHours || undefined, students: comma(o.students),
        size: +o.size || undefined, capacity: +o.capacity || undefined });
      if (await write('demand', payload)) set('');
    };
    const cols = [T.grade, T.classNumber, T.subject, T.staff, T.room, T.plannedHours];
    if (page === 'addBlock') return card(T.addBlock, form(o => write('block', compact({ ...o, ...staffRef(v, o.teacher), grade: +o.grade, weekday: +o.weekday, period: +o.period, group: +o.group || undefined })),
        fields(grade(g), select(T.day, 'weekday', [[0, T.showAll], ...weekday], 1), period(1, 0), staffPick(v, false),
          num(T.classNumber, 'group', '', 1, 99, false), optional(T.room, 'room')), actions(submit(T.addBlock, false))),
        list(p.blocks.map(x => row([x.grade + T.grade, T.days.split(' ')[x.weekday - 1] || T.showAll, (x.period || '–') + T.period, x.teacher && teacher(v, x.teacher), x.room, x.group && x.group + T.classNumber].filter(Boolean).join(' · '), button(T.cancel, () => write('blockRemove', { id: x.id }))))));
    if (page === 'demand' && !x.id) return card(T.demand, summary(p.totals), table([...cols.slice(0, 5), T.plannedHours, T.assignedHours, T.remaining, T.edit],
      p.demands.map(d => { const r = p.totals.find(t => t.id === d.id);
        return [d.grade, d.group, words(d.subject, d.courseChanged && T.attention), teacher(v, d.teacher), d.room, d.hours, r?.assigned, r?.remaining, button(T.showDetails, () => set(d.id))]; })));
    if (page === 'importRows') return card(T.importRows, h(ImportRows, { standalone: true, columns: cols, convert: ([grade, group, subject, teacherName, room, hours]) => ({ grade: +grade, group: +group, subject, teacherName, room, hours: +hours }),
        send: rows => propose('demandImportPreview', 'demandImport', { rows }, T.importRows) }));
    return card(x.id ? names(x) : T.addDemand,
        h('form', { key: x.id || 'new', class: 'tp-form', onSubmit: e => { e.preventDefault(); const data = new FormData(e.currentTarget); submitDemand(Object.fromEntries(data), data); } },
          fields(grade(x.grade || g), group(x.group), field(T.subject, 'subject', x.subject), staffPick(v, true, x.teacher),
            field(T.room, 'room', x.room), num(T.plannedHours, 'hours', x.hours || 1, 1, 100)),
          detail(T.moreFields, fields(optional(T.shortLabel, 'short', x.short), optional(T.blocks, 'blocks', x.blocks?.join(',')),
            select(T.enroll, 'course', [['', '–'], ...p.courses.map(c => [c.id, c.subject + ' · ' + c.timeBand])], x.course, false), optional(T.parallel, 'sync', x.sync), optional(T.band, 'timeBand', x.timeBand), optional(T.linkedClasses, 'groups', x.groups?.join(',')),
            optional(T.special, 'specialRoom', x.specialRoom), num(T.specialHours, 'specialHours', x.specialHours, 1, 100, false),
            optional(T.student, 'students', x.students?.join(',')), num(T.student + ' 수', 'size', x.size, 1, 2000, false),
            num(T.count, 'capacity', x.capacity, 1, 2000, false), multi(v, T.assistants, 'assistants', x.assistants?.map(a => a.teacher)))),
          actions(x.id && button(T.cancel, () => set('')), x.id && button(T.remove, async () => {
            if (confirm(T.confirmAction) && await write('demandRemove', { id: x.id })) set('');
          }), submit(x.id ? T.change : T.addDemand))));
  }
  function unitName(p, id) {
    const unit = p.units.find(u => u.id === id);
    return (unit?.demands || []).map(key => p.demands.find(d => d.id === key)).filter(Boolean).map(names).join(' · ') +
      (unit?.length > 1 ? ' × ' + unit.length : '');
  }
  function Slots({ page, p, write, propose, g }) {
    const [target, pick] = useState('');
    const placed = id => p.placements.find(r => r.id === id);
    const unit = p.units.find(u => u.id === target) || p.units.find(u => !placed(u.id)) || p.units[0];
    const here = unit && placed(unit.id);
    const locks = [['none', T.unlock], ['manual', T.lockNow], ['temporary', T.locked], ['batch', T.batch]];
    if (page === 'slot') return card(T.slot, summary(p.totals),
      form(o => propose('autoPreview', 'autoPlan', { ...o, periods: +o.periods, grade: +o.grade }, T.applyPlan),
        fields(grade(g), num(T.periods, 'periods', 7, 1, 20), select(T.slot, 'mode', [['fill', T.fill], ['rebuild', T.rebuild]]),
          select(T.applyPlan, 'priority', [['spread', T.spread], ['load', T.load]])),
        actions(submit(T.pPreview, true))));
    if (!unit) return card(T.manual, hint(T.emptyPlan));
    return card(T.manual, choose(T.select, p.units.map(u => [u.id, words(unitName(p, u.id), placed(u.id) ? weekday[placed(u.id).weekday - 1][1] + ' ' + placed(u.id).period + T.period : T.unplaced)]), unit.id, pick),
        h('div', { key: unit.id + ':' + vHash(here) }, form(o => write('place', { id: unit.id, weekday: +o.weekday, period: +o.period, lock: o.lock }),
          fields(select(T.day, 'weekday', weekday, here?.weekday || 1), period(here?.period), select(T.locked, 'lock', locks, here?.lock || 'manual')),
          actions(here && button(here.lock === 'none' ? T.lockNow : T.unlock, () => write('lock', { id: unit.id, lock: here.lock === 'none' ? 'manual' : 'none' })),
            here && button(T.unplace, () => write('unplace', { id: unit.id }), false, here.lock !== 'none'), submit(T.place)))),
        table([T.period, ...weekday.map(x => x[1])], Array.from({ length: Math.max(7, ...p.placements.map(r => r.period + (p.units.find(u => u.id === r.id)?.length || 1) - 1)) }, (_, n) =>
          [n + 1, ...weekday.map(([w]) => p.placements.filter(r => r.weekday === w && r.period <= n + 1 && n + 1 < r.period + p.units.find(u => u.id === r.id).length)
            .map(r => button((r.lock !== 'none' ? '✓ ' : '') + unitName(p, r.id), () => pick(r.id))))])));
  }
  const vHash = x => JSON.stringify(x || {});
  const dates = (v, day) => [date(T.starts, 'from', day, v.term), date(T.ends, 'to', v.term.end, v.term)];
  const parseDates = o => compact({ ...o, grade: +o.grade || undefined, group: +o.group || undefined });
  function Calendar({ page, p, v, g, day, write, propose }) {
    const [special, setSpecial] = useState(false);
    const cols = [T.day, T.period, T.grade, T.classNumber, T.subject, T.staff, T.room];
    if (page === 'dayPlan') return card(T.dayPlan, form(o => propose('calendarPreview', 'calendarApply', parseDates(o), T.applyPlan),
      fields(grade(g), ...dates(v, day)), hint(T.together), actions(submit(T.pPreview))));
    if (page === 'holiday') return card(T.holiday, form(o => write('holiday', { ...o, grade: +o.grade }), fields(date(T.day, 'day', day, v.term), num(T.grade, 'grade', g, v.grant.grade || 0, v.grant.grade || 12), optional(T.holiday, 'label')),
        actions(submit(T.holidayAdd, false))), list(p.holidays.map(x => row(words(x.day, x.grade ? x.grade + T.grade : T.all), x.label,
          (!v.grant.grade || x.grade === v.grant.grade) && button(T.cancel, () => write('holidayRemove', { id: x.id }))))));
    if (page === 'bell') return card(T.bell, form(o => write('bell', { ...o, grade: +o.grade, period: +o.period }), fields(grade(g), period(),
        field(T.startTime, 'start', '09:00', 'time'), field(T.endTime, 'end', '09:50', 'time')), actions(submit(T.change, false))),
        p.bells.length > 0 && table([T.grade, T.period, T.startTime, T.endTime], p.bells.map(r => [r.grade, r.period, r.start, r.end])));
    return card(T.dailyAdd, el('label', 'tp-check', h('input', { type: 'checkbox', checked: special,
        onChange: e => setSpecial(e.currentTarget.checked) }), T.batchSpecial),
        h(ImportRows, { standalone: true, columns: cols, convert: ([day, period, grade, group, subject, id, room]) => ({
        day, period: +period, grade: +grade, group: +group, subject, room,
        ...staffRef(v, v.staff.filter(t => t.name === id).length === 1 ? v.staff.find(t => t.name === id).id : id) }),
        send: rows => propose(null, 'dailyBatch', { rows, special }, special ? T.batchSpecial : T.dailyAdd) }));
  }
  function ReportRows({ cols, rows }) {
    const [index, move] = useState(0);
    const screen = useRef(null), paper = useRef(null);
    const size = 350, pages = Math.ceil(rows.length / size), page = Math.min(index, pages - 1);
    useEffect(() => {
      if (pages <= 1) return;
      // Keep the interactive view bounded. Both Ctrl+P and the print
      // button need the complete result before the browser takes its copy.
      const visible = screen.current, host = paper.current;
      const before = () => { window.preact.render(table(cols, rows), host); visible.hidden = true; };
      const after = () => { visible.hidden = false; window.preact.render(null, host); };
      window.addEventListener('beforeprint', before);
      window.addEventListener('afterprint', after);
      return () => {
        window.removeEventListener('beforeprint', before);
        window.removeEventListener('afterprint', after);
        after();
      };
    }, [cols, rows, pages]);
    if (pages <= 1) return table(cols, rows);
    return part(h('div', { ref: screen }, table(cols, rows.slice(page * size, (page + 1) * size)),
      actions(button(T.previousPage, () => move(page - 1), false, !page), (page + 1) + ' / ' + pages,
        button(T.nextPage, () => move(page + 1), false, page + 1 >= pages))), h('div', { ref: paper }));
  }
  function Report({ page, v, day, g, write, query }) {
    const [snapshot, show] = useState(null), [reference, setRows] = useState(null);
    const report = snapshot && snapshot.version === v.version ? snapshot.result : null;
    const compare = rows => { show(null); setRows(rows); };
    const [lesson, selectLesson] = useState('');
    const [outcome, mark] = useState('yes');
    const previous = v.actuals?.[lesson];
    const correction = previous !== undefined && previous !== (outcome === 'yes');
    const generate = async o => {
      const body = parseDates(o);
      if (reference?.length && o.format !== 'changes') body.reference = reference;
      const answer = await query('exportRows', body);
      show(answer?.result ? { result: answer.result, version: answer.version } : null);
    };
    const cols = report?.columns.map(k => ({ teacher: T.staff, source: T.version, group: T.classNumber })[k] || T[k]);
    const rows = report?.rows.map(row => row.map((val, i) => {
      if (report.columns[i] === 'taught') return val === true ? T.taught : val === false ? T.notTaught : '–';
      return report.columns[i] === 'source' ? T[val] || val : val;
    }));
    if (page === 'actual') return card(T.actual, form(o => write('actual', { id: lesson, taught: outcome === 'yes', ...(correction ? { reason: o.reason } : {}) }),
        fields(choose(T.select, [['', T.noSelection], ...v.published.filter(r => r.day <= v.today)
          .map(r => [r.id, words(r.day, r.period + T.period, names(r), r.teacherName)])], lesson, id => {
            selectLesson(id); mark(v.actuals?.[id] === false ? 'no' : 'yes');
          }), choose(T.actual, [['yes', T.taught], ['no', T.notTaught]], outcome, mark)),
        previous !== undefined && row(T.from, previous === null ? T.stale : previous ? T.taught : T.notTaught),
        correction && h('div', { key: lesson }, field(T.reason, 'reason', '', 'text', { maxLength: 240 })),
        actions(submit(T.change, false, !lesson || previous === (outcome === 'yes')))));
    return part(h('div', { hidden: !!report }, card(T.report, h('div', { onInput: () => show(null) }, form(generate, fields(...dates(v, day), date(T.fromTerm, 'cumulativeFrom', v.term.start, v.term),
      num(T.grade, 'grade', g, 1, 12, false), num(T.classNumber, 'group', '', 1, 99, false), staffPick(v, false), optional(T.room, 'room'),
      select(T.version, 'source', [['published', T.published], ['draft', T.draft]]),
      select(T.export, 'format', [['class', T.byClass], ['teacher', T.byTeacher], ['room', T.byRoom], ['changes', T.byChanges], ['neis', '나이스']])),
      !v.sample && hint(T.neisHint), actions(submit(T.check)))),
      !v.sample && hint(T.optionalCheck),
      !v.sample && h(ImportRows, { columns: [T.day, T.period, T.grade, T.classNumber, T.subject, T.staff, T.room], compareFile: true, limit: 2000,
        convert: ([day, period, grade, group, subject, teacher, room]) => ({ day, period: +period, grade: +grade, group: +group, subject,
          ...(teacher !== undefined ? { teacher, room } : {}) }), send: compare }),
      reference && row(T.importRows, reference.length, button(T.cancel, () => compare(null))))),
      report && card(words(T.report, T[report.source]), metric([[T.total, report.hours], [T.cumulative, report.cumulative], [T.actual, report.actual],
        ...(report.compared ? [[T.changesOnly, report.differences?.length ?? report.differences]] : [])]),
        hint([v.school, report.term, T.version + ' ' + snapshot.version, T.published + ' ' + report.edition].join(' · ')),
        actions(button(T.close, () => show(null)), !v.sample && button(T.export, () => csv(['timetable', report.term, report.source, snapshot.version, report.format].join('-'), cols, rows)), !v.sample && button(T.print, () => window.print())),
        report.compared && report.differences.length > 0 && detail(T.changesOnly,
          table([T.day, T.period, T.grade, T.classNumber, T.importRows, T[report.source]],
            report.differences.map(d => [...d.cell, d.expected, d.found]))),
        h(ReportRows, { key: report.generatedAt, cols, rows }),
        detail(T.byClass, table([T.grade, T.classNumber, T.subject, T.total, T.cumulative, T.actual], report.byClass.map(r => [r.grade, r.group, r.subject, r.hours, r.cumulative, r.actual]))),
        detail(T.byTeacher, table([T.staff, T.total, T.cumulative, T.actual], report.byTeacher.map(r => [teacher(v, r.teacher), r.hours, r.cumulative, r.actual])))));
  }
  const rules = [['avoid', T.avoid], ['forbid', T.forbid], ['allow', T.allow]];
  function Duties({ p }) {
    return card(T.dutyPage, !p.myDuties?.length ? hint(T.noDuties) : list(p.myDuties.map(d =>
      row(words(d.day, d.name), words(d.start + '–' + d.end, T.room + ' ' + d.room),
        words(names(d), d.index ? T.assistant : T.primary)))));
  }
  function Exam({ page, v, p, write, day, propose, g, exam: [id, pick] }) {
    const [kind, setKind] = useState('exam');
    const [editing, edit] = useState('');
    const x = p.exams?.find(e => e.id === id) || p.exams?.[0];
    const slot = x?.slots.find(s => s.id === editing);
    const openSlot = s => { edit(s?.id || ''); setKind(s?.kind || 'exam'); };
    const chooseExam = next => { openSlot(); pick(next); };
    const kinds = { exam: T.examTest, study: T.examStudy, free: T.examFree, lesson: T.examLesson };
    const prior = x ? p.exams.filter(e => e.grade === x.grade && e.id !== x.id && e.edition) : [];
    const days = x ? [...x.slots, ...x.published].map(s => s.day).sort() : [];
    const run = (action, payload) => write(action, { exam: x.id, ...payload });
    const review = (action, body) => { if (confirm(T.warning)) write(action, body); };
    const slotTitle = s => words(words(s.day, s.period + T.period), words(s.room, names(s)));
    const dutyTitle = n => n ? T.assistant + ' ' + n : T.primary;
    const seats = page === 'duties' && x ? x.slots.flatMap(s => s.duties.flatMap((d, i) => d?.locked ? []
      : [[JSON.stringify([s.id, i]), words(slotTitle(s), dutyTitle(i))]])) : [];
    const policies = item => fields(select(T.homeroom, 'homeroom', rules, item?.homeroom),
      select(T.subjectRule, 'subjectRule', rules, item?.subjectRule), select(T.repeat, 'repeat', rules, item?.repeat));
    if (page === 'joint') return card(T.joint, hint(T.jointHint), list(p.jointApprovals.map(a =>
      row(words(a.grade + T.grade, a.name), a.from + ' – ' + a.to,
        button(T.joint, () => review('examJointPublish', { exam: a.exam, from: a.from, to: a.to }), true)))));
    if (page === 'addExam') return card(T.addExam, form(async o => {
      const changed = await write('exam', { ...o, grade: +o.grade });
      if (changed?.result?.id) chooseExam(changed.result.id);
    }, fields(field(T.examName, 'name'), grade(g)), policies(), actions(submit(T.addExam, false))));
    if (!x) return card(T[page], hint(T.emptyPlan));
    const examCard = (...body) => h('section', { class: 'ct-card tp-card', key: x.id },
      el('h3', 'tp-title', page === 'duties' ? T.manual : T[page]), el('div', 'tp-form-choice',
        choose(T.examName, p.exams.map(e => [e.id, words(e.grade + T.grade, e.name)]), x.id, chooseExam)), ...body);
    if (page === 'moreFields') return examCard(
      h('form', { class: 'tp-form', onSubmit: e => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            write('exam', { ...Object.fromEntries(data), id: x.id, grade: x.grade, prior: data.getAll('prior') });
          } }, field(T.examName, 'name', x.name), policies(x),
          !!prior.length && label(T.cumulative, h('select', { multiple: true, name: 'prior', size: Math.min(prior.length + 1, 5) },
            prior.map(e => h('option', { key: e.id, value: e.id, selected: x.prior.includes(e.id) }, words(e.publishedName, e.registered))))),
          actions(submit(T.change, false))));
    if (page === 'schedule' && !slot) return examCard(
      table([T.schedule, T.room, T.subject, T.duties, T.moreFields], x.slots.map(s => [
            words(words(s.day, s.period + T.period), s.start + '–' + s.end),
            words(s.room, titleOf(s.grade, s.groups.join(', '))), words(kinds[s.kind], s.subject),
            s.duties.length ? s.duties.map((d, i) => row(words(dutyTitle(i), d ? d.teacherName : T.unfilled),
              d?.locked && button(T.unlock, () => run('examDuty', { id: s.id, index: i, teacher: d.teacher, post: d.post, locked: false })))) : '–',
            actions(button(T.showDetails, () => openSlot(s)), button(T.examRemove, async () => {
              if (confirm(T.confirmAction) && await run('examSlotRemove', { id: s.id }) && editing === s.id) openSlot();
            }, false, s.duties.some(d => d?.locked)))])));
    if (page === 'examSlot' || slot) return examCard(
      h('form', { class: 'tp-form', key: slot?.id || 'new', onSubmit: async e => {
            e.preventDefault();
            const data = new FormData(e.currentTarget), o = Object.fromEntries(data);
            const groups = [...new Set([+o.group, ...comma(o.groups).map(Number)])];
            const saved = await run('examSlot', { ...o, id: slot?.id, kind, period: +o.period, grade: x.grade, group: +o.group,
              groups, assistants: kind === 'exam' ? +o.assistants : 0, homerooms: data.getAll('homerooms'), except: data.getAll('except') });
            if (saved && slot) openSlot();
          } }, fields(choose(T.examKind, Object.entries(kinds), kind, setKind), date(T.day, 'day', slot?.day || day, v.term),
            period(slot?.period), group(slot?.group), field(T.room, 'room', slot?.room), field(T.subject, 'subject', slot?.subject),
            field(T.startTime, 'start', slot?.start || '09:00', 'time'), field(T.endTime, 'end', slot?.end || '09:50', 'time'),
            kind === 'exam' && num(T.supervisors, 'assistants', slot?.kind === 'exam' ? slot.duties.length - 1 : 1, 0, 2)),
          detail(T.moreFields, fields(optional(T.linkedClasses, 'groups', slot?.groups.filter(n => n !== slot.group).join(',')),
            multi(v, T.homeroom, 'homerooms', slot?.homerooms), multi(v, T.except, 'except', slot?.except))),
          actions(slot && button(T.cancel, () => openSlot()), submit(slot ? T.change : T.examSlot, false))));
    if (page === 'exclude') return examCard(form(o => run('examExclude', { ...o, ...staffRef(v, o.teacher), period: +o.period }),
          fields(staffPick(v), date(T.day, 'day', day, v.term), period(1, 0)), actions(submit(T.except, false))),
          list(x.exclusions?.map(r => row(words(v.staff.find(t => t.id === r.teacher && t.post === r.post)?.name || T.stale, r.day),
            r.period ? r.period + T.period : T.showAll, button(T.cancel, () => run('examExclude', { ...r, remove: true }))))));
    if (page === 'duties') return examCard(seats.length ? form(o => { const [id, index] = JSON.parse(o.slot); run('examDuty', o.teacher ? { id, index, ...staffRef(v, o.teacher), locked: !!o.locked } : { id, index, clear: true }); },
            fields(select(T.select, 'slot', seats),
              select(T.staff, 'teacher', [['', T.unplace], ...v.staff.map(t => [t.id, words(t.name, t.account)])], v.staff[0]?.id, false), check(T.lockNow, 'locked', true)),
            actions(submit(T.manual, false))) : hint(x.slots.length ? T.lockedHours : T.emptyPlan));
    if (page === 'examAuto') return examCard(!x.slots.length ? hint(T.emptyPlan) :
      form(o => propose('examPreview', 'examAuto', { exam: x.id, mode: o.mode }, T.examApply),
            fields(select(T.examAuto, 'mode', [['fill', T.fill], ['rebuild', T.rebuild]])),
            actions(button(T.check, () => propose('examCheck', '', { exam: x.id }, T.check)), submit(T.examAuto))));
    if (!x.slots.length && !x.published.length) return examCard(hint(T.emptyPlan));
    if (page === 'examPublish') return examCard(hint(T.warning),
      actions(button(T.examPublish, () => review('examPublish', { exam: x.id }))));
    return examCard(form(o => review('examApprove', { ...o, exam: x.id }),
            fields(date(T.starts, 'from', days[0], v.term), date(T.ends, 'to', days[days.length - 1], v.term)),
            hint(T.jointHint), actions(submit(T.examApprove, false))));
  }
  function Resources({ page, course, v, p, day, write, propose, g }) {
    const [courseId, chooseCourse] = course;
    const x = p.courses.find(r => r.id === courseId) || p.courses[0];
    const studentName = id => {
      const s = p.roster.find(s => s.id === id);
      return s ? words(titleOf(s.grade, s.group), s.number + ' · ' + s.name) : T.missing;
    };
    if (page === 'roomAdd') return card(T.roomAdd,
      form(o => write('room', { ...o, grade: +o.grade, capacity: +o.capacity }), fields(grade(g), field(T.roomName, 'name'), num(T.count, 'capacity', 30, 1, 2000)), actions(submit(T.roomAdd, false))));
    if (page === 'book') return card(T.book,
      p.rooms?.length ? form(o => write('booking', { ...o, weeks: +o.weeks, period: +o.period }), fields(select(T.room, 'room', p.rooms.map(r => [r.name, words(r.name, T.count + ' ' + r.capacity)])), date(T.day, 'day', day, v.term), period(), num(T.weeks, 'weeks', 1, 1, 16)), actions(submit(T.book))) : hint(T.emptyPlan),
      list(p.bookings?.map(b => row(words(b.day, b.period + T.period), b.room, b.mine ? button(T.bookCancel, () => write('bookingCancel', { id: b.id })) : T.booked))));
    const rosterCols = [T.grade, T.classNumber, T.number, T.studentName];
    if (page === 'student') return card(words(T.student, String(p.roster.length)),
      table(rosterCols, p.roster.map(s => [s.grade, s.group, s.number, s.name])));
    if (page === 'studentImport') return card(T.importRows,
      h(ImportRows, { standalone: true, columns: rosterCols,
        convert: ([grade, group, number, name]) => ({ grade: +grade, group: +group, number: +number, name }),
        send: rows => propose(null, 'rosterBatch', { rows }, T.importRows) }));
    if (page === 'addStudent') return card(T.addStudent, form(o => write('roster', { ...o, grade: +o.grade, group: +o.group, number: +o.number }),
        fields(grade(g), group(), num(T.number, 'number', 1, 1, 200), field(T.studentName, 'name')), actions(submit(T.addStudent, false))));
    if (page === 'addCourse') return card(T.addCourse, form(o => write('course', { ...o, ...staffRef(v, o.teacher), grade: +o.grade, capacity: +o.capacity }),
        fields(grade(g), field(T.subject, 'subject'), staffPick(v), num(T.count, 'capacity', 30, 1, 500), field(T.band, 'timeBand', 'A', 'text', { pattern: '[A-Z]' })), actions(submit(T.addCourse, false))));
    if (!x) return card(T[page], hint(T.emptyPlan));
    return card(T[page], choose(T.subject, p.courses.map(c => [c.id, c.subject + ' · ' + c.timeBand]), x.id, chooseCourse),
        page === 'enroll' ? form(o => write('enroll', { course: x.id, student: o.student }),
          fields(select(T.student, 'student', p.roster.filter(r => r.grade === x.grade).map(r => [r.id, studentName(r.id)]))),
          actions(submit(T.enroll, false))) : actions(button(T.allocate, () => write('courseAssign', { course: x.id }), true)),
        table([T.studentName, T.enroll, T.unenroll], x.requests.map(r => [studentName(r.student), ({ enrolled: T.enrolled, requested: T.applied, waiting: T.waitingList })[r.status],
          button(T.unenroll, () => write('courseWithdraw', { course: x.id, student: r.student }))])));
  }
  function Linked({ page, v, p, g, day, write, query }) {
    const [file, chooseFile] = useState(null), [error, setError] = useState('');
    async function receive(id) {
      const res = await query('download', { id });
      if (res?.result) download(res.result.name, res.result.content);
    }
    if (page === 'schoolEvents') return card(T.schoolEvents, v.canPlan && form(o => write('agenda', { ...o, grade: +o.grade }),
      fields(grade(g), field(T.schoolEvents, 'title'), date(T.day, 'day', day, v.term)), actions(submit(T.agenda, false))),
      !p.agendas.length ? hint(T.emptyPlan) : list(p.agendas.map(x => row(x.title, x.grade + T.grade, x.day))));
    if (page === 'collection') return card(T.collection, form(o => write('collection', { ...o, grade: +o.grade }),
        fields(grade(g), field(T.collection, 'title'), date(T.until, 'until', v.term.end, v.term),
          select(T.visibility, 'visibility', [['private', T.privateOnly], ['school', T.members]])), actions(submit(T.collection, false))));
    if (page === 'respond') return card(T.respond, !p.collections.length ? hint(T.emptyPlan) : list(p.collections.map(c => h('section', { key: c.id, class: 'tp-sub' },
          row(c.title, c.until || '', c.visibility === 'school' ? T.members : T.privateOnly),
          form(o => write('respond', { id: c.id, value: o.value }),
            fields(field(T.response, 'value', c.responses.find(r => r.mine)?.value)), actions(submit(T.respond, false))),
          c.responses.map(r => row(r.teacherName || T.unassigned, r.value))))));
    return card(T.fileSend, v.canPlan && part(hint(T.fileLimit), form(async o => {
        if (file && await write('transfer', { ...file, ...staffRef(v, o.teacher) })) chooseFile(null);
      }, fields(staffPick(v), label(T.filePick, h('input', { key: file?.name || '', type: 'file', accept: '.txt', onChange: async e => {
        const f = e.currentTarget.files[0]; setError(''); chooseFile(null);
        if (!f) return;
        if (f.size > 16384 || !/\.txt$/i.test(f.name)) return setError(T.maxSize);
        try { chooseFile({ name: f.name, content: new TextDecoder('utf-8', { fatal: true }).decode(await f.arrayBuffer()) }); }
        catch (_) { setError(T.fileFail); }
      } }))), error && hint(error), file && part(row(file.name), actions(submit(T.fileSend, false))))),
      !p.transfers.length && hint(T.emptyPlan),
      list(p.transfers.map(f => row(f.name, new Date(f.expires + 9 * 3600000).toISOString().slice(0, 10), actions(
        f.incoming && button(T.fileDownload, () => receive(f.id)), f.mine && button(T.retract, () => write('transferRevoke', { id: f.id })))))));
  }
  function Proposal({ v, p, state, done, write }) {
    const { action, payload, data: r, title } = state;
    const stale = state.version !== v.version || state.term !== v.term.id;
    const slots = r.slots || [];
    const inspect = r.issues || r.conflicts || [];
    const affected = item => {
      const s = slots.find(x => x.id === item.id);
      return s ? words(s.day, s.period + T.period, s.room, item.index == null ? '' : item.index ? T.assistant + ' ' + item.index : T.primary)
        : item.row || item.day || '';
    };
    const apply = async () => {
      if (stale) return;
      if (await write(action, ['autoPlan', 'examAuto'].includes(action) ? { ...payload, candidate: r.candidate } : payload)) done();
    };
    return h('section', { class: 'ct-card tp-card tp-proposal', role: 'region', 'aria-label': T.pPreview },
      el('h3', 'tp-title', words(T.pPreview, title)), hint(stale ? T.stale : action ? T.pendingChanges : T.check),
      r.totals && summary(r.totals),
      action === 'dailyBatch' && table([T.day, T.period, T.grade, T.classNumber, T.subject, T.staff, T.room],
        payload.rows.map(r => [r.day, r.period, r.grade, r.group, r.subject, teacher(v, r.teacher), r.room])),
      r.placements && table([T.subject, T.day, T.period], r.placements.map(x => [unitName(p, x.id), weekday[x.weekday - 1]?.[1], x.period])),
      list(r.unassigned?.map(x => row(unitName(p, x.id), reasons(x.reasons)))),
      r.limited && hint(T.limit),
      action === 'calendarApply' && metric([[T.newCount, r.added], [T.changedCount, r.updated], [T.removedCount, r.removed], [T.preserved, r.preserved]]),
      payload.rows && metric([[T.total, payload.rows.length], [T.newCount, r.added ?? payload.rows.length]]),
      r.canApply === false && ['autoPlan', 'examAuto'].includes(action) && hint(r.retains === false ? T.heldBack : T.noDiff),
      r.loads && table([T.staff, T.primary, T.assistant, T.dutyCount, T.dutyTime, T.priorMinutes], r.loads.map(x => [teacher(v, x.teacher), x.primary, x.assistant, x.count, x.minutes, x.priorMinutes])),
      !!slots.length && table([T.day, T.room, T.duties], slots.map(s => [words(s.day, s.period + T.period), s.room, s.duties.map(d => d ? teacher(v, d.teacher) : T.unfilled).join(' / ')])),
      list(r.unfilled?.map(u => row(T.unfilled, affected(u), reasons(u.reasons)))),
      list(inspect.map(issue => row(T.issues, affected(issue), reason(issue.reason || issue.code || issue)))),
      actions(button(T.close, done), action && button(title, apply, true, stale || r.canApply === false || inspect.some(i => i.blocking))));
  }
  // Use the same permitted pages for the sidebar and for direct entry.
  function groups(v) {
    const labels = { duties: T.manual, studentImport: T.importRows };
    const group = (name, title, pages) => ({
      id: 'plan-' + name, title,
      items: pages.filter(Boolean).map(key => ({ id: 'plan-' + key, title: labels[key] || T[key] })),
    });
    return [
      v.canPlan && group('weekly', T.slot, ['demand', 'addDemand', !v.sample && 'importRows', 'addBlock', 'slot', 'manual']),
      v.canPlan && group('calendar', T.calendar, ['dayPlan', 'holiday', 'bell', !v.sample && 'dailyAdd']),
      v.canPlan && group('hours', T.report, ['report', 'actual']),
      group('exams', T.exam, ['dutyPage',
        ...(v.canExam ? ['addExam', 'moreFields', 'examSlot', 'schedule', 'exclude', 'duties', 'examAuto', 'examPublish', 'examApprove'] : []),
        v.canPublish && v.planner?.jointApprovals?.length && 'joint']),
      group('resources', T.resources, [v.canPlan && 'roomAdd', 'book',
        ...(v.canPlan && !v.sample ? ['student', 'addStudent', 'studentImport'] : []),
        ...(v.canPlan ? ['addCourse', 'enroll', 'allocate'] : [])]),
      group('linked', T.linked, ['schoolEvents', v.canPlan && 'collection', 'respond', !v.sample && 'fileSend']),
    ].filter(Boolean);
  }
  function Planner({ view: v, write, query, phone, section }) {
    const p = v.planner, [pending, show] = useState(null), exam = useState(''), course = useState('');
    const pages = groups(v).flatMap(group => group.items);
    const page = (pages.find(item => item.id === section) || pages[0]).id.slice(5);
    const access = [v.scope, v.term?.id, v.grant?.version, v.canPlan, v.canExam, v.canPublish, v.sample, page].join('/');
    const review = pending?.access === access ? pending : null;
    const anchor = useRef(null), latest = useRef(0);
    useEffect(() => { if (review) anchor.current?.focus(); }, [review]);
    useEffect(() => { latest.current++; show(null); }, [access]);
    if (!p) return hint(T.failed);
    if (phone) return h(Duties, { p });
    const g = v.grant?.grade || 1;
    const Component = ({
      demand: Demand, addDemand: Demand, importRows: Demand, addBlock: Demand,
      slot: Slots, manual: Slots, dayPlan: Calendar, holiday: Calendar, bell: Calendar, dailyAdd: Calendar,
      report: Report, actual: Report, dutyPage: Duties,
      roomAdd: Resources, book: Resources, student: Resources, addStudent: Resources, studentImport: Resources,
      addCourse: Resources, enroll: Resources, allocate: Resources,
      schoolEvents: Linked, collection: Linked, respond: Linked, fileSend: Linked,
    })[page] || Exam;
    const propose = async (q, action, payload, title) => {
      const ticket = ++latest.current;
      const res = q ? await query(q, payload) : v;
      if (res && latest.current === ticket) show({ access, action, payload, title, data: q ? res.result : {}, version: res.version, term: v.term.id });
    };
    const day = v.today < v.term.start || v.today > v.term.end ? v.term.start : v.today;
    return h('div', { class: 'tp-stack', key: access },
      review && h('div', { ref: anchor, tabIndex: -1 }, h(Proposal, { v, p, state: review, done: () => show(null), write })),
      h('fieldset', { disabled: !!review, class: 'tp-stack tp-editor', style: review ? { display: 'none' } : null },
        h(Component, { v, p, write, query, propose, g, day, page, exam, course })));
  }
  window.TMTimetablePlanner = Object.assign(Planner, { groups });
})();
