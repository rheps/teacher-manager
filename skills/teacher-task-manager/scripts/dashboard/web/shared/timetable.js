// One timetable view for the native tool window, the phone's pages and the practice launcher.
// Hosts supply an authenticated transport. Only the server resolves school, duties and lesson scope.
(() => {
  'use strict';
  const { h } = window.preact;
  const { useState, useRef, useEffect } = window.preactHooks;
  const html = window.htm.bind(h);
  const T = window.TMTimetableText;
  const route = '/v1/data/timetable';
  const days = T.days.split(' ');
  const add = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
  const weekday = day => (new Date(day).getUTCDay() + 6) % 7;
  const monday = day => add(day, -weekday(day));
  const shortDate = day => day.slice(5).replace('-', '/');
  const korea = ms => new Date(ms + 32400000).toISOString().slice(0, 16);
  const when = at => korea(Date.parse(at)).replace('T', ' ');
  const dateRange = x => x.start + ' – ' + x.end;
  const between = (x, span) => x && x.day >= span.start && x.day <= span.end;
  const thisWeek = (day, term) => ({
    start: day < term.start ? term.start : day,
    end: add(day, 4) > term.end ? term.end : add(day, 4)
  });
  const termName = t => t.year + T.schoolYear + ' ' + t.half + T.term;
  const semester = (v, id) => id ? termName(v.terms.find(t => t.id === id) || { year: id.slice(0, 4), half: id.slice(-1) }) : T.allTerms;
  const yearOf = day => +day.slice(0, 4) - (+day.slice(5, 7) < 3 ? 1 : 0);
  const halfOf = day => +day.slice(5, 7) >= 3 && +day.slice(5, 7) <= 7 ? 1 : 2;
  const yearEnd = year => add((year + 1) + '-03-01', -1);
  const defaultTerm = (year, half) => ({ year, half, start: year + (half === 1 ? '-03-01' : '-08-01'),
    end: half === 1 ? year + '-07-31' : yearEnd(year) });
  const gradeText = n => n ? n + T.grade : T.all;
  const classes = x => (x.groups || [x.group]).map(group => x.grade + '-' + group);
  const label = x => classes(x).join(', ');
  const team = x => [x, ...(x.assistants || [])];
  const teaches = (x, id) => team(x).some(t => t.teacher === id);
  const caption = x => [x.day, x.period + T.period, label(x)].join(' · ');
  const describe = x => [caption(x), x.subject, team(x).map(t => t.teacherName).join(', '), x.room].filter(Boolean).join(' · ');
  const staffName = x => [x.name || x.teacherName, x.account].filter(Boolean).join(' · ');
  const compare = (a, b) => a.day.localeCompare(b.day) || a.period - b.period || a.grade - b.grade || a.group - b.group;
  const unique = rows => [...new Set(rows)];
  const options = (n, format, start = 1) => Array.from({ length: n }, (_, i) =>
    html`<option value=${i + start}>${format(i + start)}</option>`);
  // Owner 2026-12-14 (「담당학년은 중고는 3학년, 초는 6학년까지야」): 중학교 and 고등학교 offer grades 1 to 3, other
  // schools 1 to 6; the answer only names the school. A grade a grant already has stays listed.
  const scopeOptions = (v, kept) => {
    const top = /(중학교|고등학교)$/.test(String(v.school || '').trim()) ? 3 : 6;
    return [0, ...Array.from({ length: top }, (_, i) => i + 1), ...(kept > top ? [kept] : [])]
      .map(n => html`<option value=${n}>${gradeText(n)}</option>`);
  };
  const button = (name, run, tone = '', disabled = false, attrs = {}) =>
    html`<button ...${attrs} type="button" class=${'ct-btn ' + tone} disabled=${disabled} onClick=${run}>${name}</button>`;
  const submit = (text, disabled = false, tone = 'primary') =>
    html`<button type="submit" class=${'ct-btn ' + tone} disabled=${disabled}>${text}</button>`;
  const form = (onSubmit, body) => html`<form onSubmit=${e => { e.preventDefault(); onSubmit(); }}>${body}</form>`;
  const footer = (...actions) => html`<div class="ct-actions">${actions}</div>`;
  const header = (title, ...actions) => html`<div class="ct-head"><h3>${title}</h3>${footer(...actions)}</div>`;
  const card = (title, body) => html`<section class="ct-card">${title && html`<h3>${title}</h3>`}${body}</section>`;
  const hint = text => html`<p class="ct-hint">${text}</p>`;
  const empty = text => html`<p class="ct-empty">${text}</p>`;
  const chip = (text, tone = '') => html`<span class=${'ct-chip ' + tone}>${text}</span>`;
  const line = (title, ...rest) => html`<div class="ct-row"><b>${title}</b>${rest.map(x =>
    typeof x === 'string' || typeof x === 'number' ? html`<span>${x}</span>` : x)}</div>`;
  const meta = text => html`<span class="ct-sub">${text}</span>`;
  const field = (title, input) => html`<label class="ct-field"><span>${title}</span>${input}</label>`;
  const check = (title, checked, update, key) => html`<label class="ct-check">
    <input type="checkbox" name=${key} checked=${!!checked} onChange=${e => update(e.currentTarget.checked)} />${title}</label>`;
  const value = fn => e => fn(e.currentTarget.value);
  const reasonField = (text, set, required = false) => field(required ? T.reason : T.optionalReason,
    html`<input type="text" name="reason" required=${required} maxlength="240" value=${text} onInput=${value(set)} />`);
  const dates = (data, update, limits = {}) => ['start', 'end'].map(key => field(T[key + 's'],
    html`<input type="date" required name=${key} min=${limits.start} max=${limits.end} value=${data[key]}
      onInput=${value(x => update({ ...data, [key]: x }))} />`));
  const validDates = x => x.start && x.end && x.start <= x.end;
  const words = { term: T.created, grant: T.assigned, revoke: T.revoked, publish: T.publish, remove: T.removed,
    save: T.updated, ack: T.confirm, exam: T.examRole, confirmSchool: T.school };
  const verb = action => words[action] || T[action] || T.planner;
  const roles = { plan: T.edit, publish: T.publish, cover: T.coverRole, approve: T.approveRole, exam: T.examRole };
  const rolesOf = g => [...Object.keys(roles).filter(key => g?.[key]).map(key => roles[key]),
    ...(g?.cover && g.direct ? [T.directPerm] : [])];
  const description = (v, g) => g ? [semester(v, g.termId), gradeText(g.grade), ...rolesOf(g), dateRange(g),
    ...(g.future ? [T.queuedGrant, description(v, g.future)] : [])].join(' · ') : T.unassigned;
  const inCharge = v => v.canPlan || v.canPublish || v.canCover || v.canApprove || v.canExam;
  const termMissing = v => v.canCreateTerm && v.grant?.termId && !v.terms.some(t => t.id === v.grant.termId);
  const mayCreate = v => v.canCreateTerm && (!v.grant?.termId || termMissing(v));
  const actionable = r => r.canDecide || r.canReply || r.canRecruit || r.canClaim;
  const slots = (title, rows) => rows?.length ? rows.map(x => line(title, describe(x))) : null;
  const diff = (before, after) => html`<div class="ct-diff">${slots(T.from, before)}${slots(T.to, after)}</div>`;

  function Pages({ rows, draw, blank = T.empty, pageSize = 10 }) {
    const [index, set] = useState(0);
    const count = Math.ceil(rows.length / pageSize);
    if (!count) return empty(blank);
    const page = Math.min(index, count - 1);
    const start = Math.max(0, Math.min(page - 2, count - 5));
    const go = (title, target, off = false) => html`<button type="button" disabled=${off}
      aria-current=${page === target ? 'page' : null} onClick=${() => set(target)}>${title}</button>`;
    return html`${rows.slice(page * pageSize, (page + 1) * pageSize).map(draw)}
      ${count > 1 && html`<div class="ct-pages">
        ${go(T.previousPage, page - 1, !page)}
        ${Array.from({ length: Math.min(5, count) }, (_, i) => go(start + i + 1, start + i))}
        ${go(T.nextPage, page + 1, page === count - 1)}
      </div>`}`;
  }

  function People({ view: v, write }) {
    const [query, search] = useState('');
    const [person, pick] = useState(null);
    const [role, set] = useState(null);
    const [review, ask] = useState('');
    const [reason, explain] = useState('');
    // Owner 2026-12-14: the administrator may assign their own account. A server that still refuses it does not send
    // assignSelf, and then the own row stays out of the list as before.
    const staff = v.assignSelf ? v.staff : v.staff.filter(x => x.id !== v.me.id);
    const found = staff.filter(x => [staffName(x), x.subject, x.classes, ...rolesOf(x.grant)].join(' ')
      .toLowerCase().includes(query.trim().toLowerCase()));
    const select = x => {
      pick(x); ask(''); explain('');
      const g = x?.grant?.future || x?.grant;
      set(x && { ...Object.fromEntries(Object.keys(roles).map(k => [k, g ? !!g[k] : k === 'plan'])),
        direct: !!(g?.cover && g?.direct), grade: g?.grade || 0, termId: g?.termId || '', start: g?.start || v.today,
        end: g?.end || (v.term && v.term.end >= v.today ? v.term.end : yearEnd(yearOf(v.today))) });
    };
    const row = x => {
      const g = x.grant;
      return html`<button key=${x.id} class="ct-person" type="button" aria-pressed=${x.id === person?.id} onClick=${() => select(x)}>
        <b>${x.name}</b>${meta(x.account)}${x.subject && meta(x.subject)}${x.classes && meta(x.classes)}
        ${g && meta(description(v, g))}
        ${!g ? chip(T.unassigned) : g.start > v.today ? chip(T.pending) : g.end < v.today ? chip(T.expired) : chip(T.active, 'good')}
      </button>`;
    };
    const year = yearOf(v.today);
    const termIds = unique([...v.terms.map(t => t.id), role?.termId,
      ...[year, year + 1].flatMap(y => [y + '-1', y + '-2'])]).filter(Boolean).sort();
    const reviewGrant = review === 'grant';
    if (review) return card(reviewGrant ? T.review : T.revokeAsk, html`
      ${line(person.name, meta(person.account))}
      ${line(T.from, description(v, person.grant))}
      ${line(T.to, description(v, reviewGrant ? role : null))}
      ${reviewGrant && person.grant?.future && hint(T.replaceRole)}
      ${reviewGrant && role.start > v.today && person.grant?.start <= v.today && person.grant?.end >= v.today && hint(T.keptRole)}
      ${reviewGrant && role.start <= v.today && hint(T.rolesWarning)}
      ${!reviewGrant && person.grant?.future && hint(T.clearRole)}
      ${!reviewGrant && reasonField(reason, explain)}
      ${footer(button(T.cancel, () => ask('')), button(reviewGrant ? T.confirm : T.revoke,
        () => write(review, { teacher: person.id, post: person.post, ...(reviewGrant ? role : { reason }) }),
        reviewGrant ? 'primary' : 'danger'))}`);
    const roster = card(T.delegation, html`
      ${v.unassigned > 0 && line(T.approverNeeded, chip(v.unassigned, 'warn'))}
      <input type="search" aria-label=${T.names} placeholder=${T.names} value=${query} onInput=${value(q => { search(q); select(null); })} />
      <div class="ct-list"><${Pages} key=${query} rows=${found} draw=${row} blank=${staff.length ? T.empty : T.emptyStaff} /></div>
    `);
    const details = person && card(staffName(person), form(() => ask('grant'), html`
      <h4>${T.chooseRoles}</h4>
      <div class="ct-inline">${Object.keys(roles).map(k => check(roles[k], role[k], x => set({ ...role, [k]: x, ...(k === 'cover' && !x ? { direct: false } : {}) }), k))}</div>
      ${role.cover && html`<div>${check(T.directPerm, role.direct, x => set({ ...role, direct: x }), 'direct')}${hint(T.directExplanation)}</div>`}
      <div class="ct-fields">
        ${field(T.term, html`<select name="termId" value=${role.termId} onChange=${value(x => set({ ...role, termId: x }))}>
          <option value="">${T.allTerms}</option>${termIds.map(id => html`<option value=${id}>${semester(v, id)}</option>`)}</select>`)}
        ${field(T.scope, html`<select name="grade" value=${role.grade} onChange=${value(x => set({ ...role, grade: +x }))}>
          ${scopeOptions(v, role.grade)}</select>`)}
      </div>
      ${hint(T.grantPeriodHint)}
      <div class="ct-fields">${dates(role, set)}</div>
      ${!validDates(role) && hint(T.dateRange)}
      ${footer(person.grant && button(T.revoke, () => ask('revoke'), 'danger'), button(T.cancel, () => select(null)),
        submit(person.grant ? T.change : T.grant, !rolesOf(role).length || !validDates(role) || role.end < v.today))}
    `));
    return html`<div class=${person ? 'ct-split' : ''}>${roster}${details}</div>`;
  }

  function Term({ view: v, write, cancel }) {
    const [term, set] = useState(() => {
      if (v.grant?.termId) return defaultTerm(...v.grant.termId.split('-').map(Number));
      if (v.term) return defaultTerm(v.term.year + (v.term.half === 2 ? 1 : 0), v.term.half === 1 ? 2 : 1);
      return defaultTerm(yearOf(v.today), halfOf(v.today));
    });
    if (!mayCreate(v)) return empty(T.termMissing);
    const invalid = !validDates(term) || term.start === term.end;
    const conflict = v.terms.find(t => t.id === term.year + '-' + term.half || (term.start <= t.end && term.end >= t.start));
    return card(T.create, form(() => write('term', term), html`
      ${!v.term && hint(T.newTerm)}
      <div class="ct-fields">
        ${field(T.schoolYear, html`<input type="number" name="year" required min="2000" max="2100" disabled=${!!v.grant.termId} value=${term.year}
          onChange=${value(x => { if (+x >= 2000 && +x <= 2100) set(defaultTerm(+x, term.half)); })} />`)}
        ${field(T.term, html`<select name="half" disabled=${!!v.grant.termId} value=${term.half} onChange=${value(x => set(defaultTerm(term.year, +x)))}>
          <option value="1">${T.first}</option><option value="2">${T.second}</option></select>`)}
        ${dates(term, set, { start: term.year + '-03-01', end: yearEnd(term.year) })}
      </div>
      ${invalid && hint(term.start === term.end ? T.invalid : T.dateRange)}
      ${conflict && line(chip(T.attention, 'warn'), termName(conflict), dateRange(conflict))}
      ${footer(v.term && !termMissing(v) && button(T.cancel, cancel), submit(T.create, invalid || !!conflict))}
    `));
  }

  // Public NEIS rows are a dated source, not a live timetable. Resolve a class
  // and subject in bulk, but send explicit row IDs and employment stamps so a
  // changed roster or source cannot silently reassign a teacher.
  const neisStatus = { noKey: T.neisNoKey, unsupported: T.neisUnsupported,
    empty: T.neisEmpty, failed: T.neisFailed };
  const neisSlot = row => shortDate(row.date) + ' · ' + row.period + T.period;
  const neisOpen = row => !row.linked && !row.blocked && !row.outside;

  function Neis({ view: v, query, write, busy, phone, move, show, scrollUp }) {
    const data = Array.isArray(v.result?.rows) && Array.isArray(v.result.staff)
      && typeof v.result.revision === 'string' && v.result.status ? v.result : null;
    const firstRead = useRef(null);
    const [date, pickDate] = useState('');
    const [confirm, ask] = useState(false);
    const [review, preview] = useState(false);
    const [filter, search] = useState('');
    const [room, pickClass] = useState('');
    const [teacher, find] = useState('');
    const [open, expand] = useState(null);
    const [choices, choose] = useState(new Map());
    useEffect(() => {
      if (data || busy || firstRead.current === v) return;
      firstRead.current = v;
      query('neisRead');
    }, [v, busy]);
    if (!data) return card('', busy ? empty(T.loading) :
      footer(button(T.reload, () => query('neisRead'))));

    const start = data.monday || monday(v.today);
    const inside = day => day >= v.term.start && day <= v.term.end;
    const target = date || (inside(start) ? start : inside(v.today) ? v.today : v.term.start);
    const refresh = async () => {
      ask(false);
      const next = await query('neisRead', { monday: monday(target), force: true });
      if (next?.result) {
        choose(new Map()); pickClass(''); search(''); find(''); expand(null); preview(false);
      }
    };
    const staff = data.staff || [];
    const people = new Map(staff.map(person => [person.id, person]));
    const matches = staff.filter(person => staffName(person).toLowerCase().includes(teacher.trim().toLowerCase()));
    const batch = new Map(), links = [], conflicts = new Map(), used = new Map();
    const reserve = (key, id, warning) => {
      if (used.has(key)) {
        conflicts.set(used.get(key), warning);
        conflicts.set(id, warning);
      } else used.set(key, id);
    };
    const choice = row => {
      const chosen = choices.get(row.id);
      return chosen && chosen.revision === data.revision && people.get(chosen.teacher)?.post === chosen.post
        ? chosen.teacher : '';
    };
    for (const row of data.rows) {
      const key = JSON.stringify([label(row), row.subject]);
      if (!batch.has(key)) batch.set(key, { key, group: label(row), subject: row.subject, rows: [], free: [] });
      const group = batch.get(key);
      group.rows.push(row);
      if (!neisOpen(row)) continue;
      group.free.push(row);
      const id = choice(row);
      if (id) {
        links.push({ id: row.id, teacher: id, post: people.get(id).post });
        const slot = row.date + '/' + row.period + '/';
        // Different grades can have different bells for the same period.
        // Cross-grade overlap must be decided by the server's actual times.
        reserve(slot + 'teacher/' + row.grade + '/' + id, row.id, T.teacherBusy);
        reserve(slot + 'class/' + group.group, row.id, T.classBusy);
      }
    }
    const select = (rows, id) => {
      const next = new Map(choices);
      for (const row of rows) {
        if (id) next.set(row.id, { teacher: id, post: people.get(id).post, revision: data.revision });
        else next.delete(row.id);
      }
      choose(next);
    };
    const waiting = data.rows.filter(neisOpen).length;
    const linked = data.rows.filter(row => row.linked).length;
    const outside = data.rows.filter(row => row.outside).length;
    const blocked = data.rows.length - waiting - linked - outside;
    const teachers = (rows, name) => {
      const selected = unique(rows.map(choice));
      const current = selected.length > 1 ? '*' : selected[0] || '';
      const keep = people.get(current);
      const options = keep && !matches.includes(keep) ? [keep, ...matches] : matches;
      return html`<select class="ct-neis-person" aria-label=${[name, T.staff].join(' · ')}
        disabled=${!staff.length} value=${current} onChange=${value(id => select(rows, id))}>
        <option value="">${T.pick}</option>
        ${current === '*' && html`<option disabled value="*">${T.neisMixed}</option>`}
        ${options.map(x => html`<option key=${x.id} value=${x.id}>${staffName(x)}</option>`)}
      </select>`;
    };
    const groups = [...batch.values()].sort((a, b) =>
      a.group.localeCompare(b.group, 'ko', { numeric: true }) || a.subject.localeCompare(b.subject, 'ko'));
    const visible = groups.filter(g => review ? g.free.some(choice)
      : (!room || g.group === room) && g.subject.toLowerCase().includes(filter.trim().toLowerCase()));
    const summary = (row, name) => {
      const flag = row.linked ? T.neisLinked : row.outside ? T.neisOutside : T.neisBlocked;
      const saved = row.teacher && people.get(row.teacher);
      return html`<div class="ct-neis-line" key=${row.id}>
        <span>${neisSlot(row)}${row.room ? meta(' · ' + row.room) : null}</span>
        ${neisOpen(row) ? teachers([row], name + ' · ' + neisSlot(row))
          : meta([flag, saved && staffName(saved)].filter(Boolean).join(' · '))}
        ${conflicts.has(row.id) && html`<strong class="ct-neis-conflict">${conflicts.get(row.id)}</strong>`}
      </div>`;
    };
    const draw = g => {
      const name = g.group + ' · ' + g.subject;
      const assigned = g.free.filter(choice);
      const errors = g.free.filter(row => conflicts.has(row.id)).length;
      const expanded = open === g.key;
      return html`<div class="ct-entry" key=${g.key}>
        <div class="ct-neis-line">
          <button type="button" class="ct-disclose" aria-expanded=${expanded}
            aria-label=${[name, T.neisByPeriod].join(' · ')} onClick=${() => expand(expanded ? null : g.key)}>
            <b>${name}</b>
            ${g.free.length ? chip(assigned.length + '/' + g.free.length, errors ? 'warn' : assigned.length === g.free.length ? 'good' : '')
              : meta(g.rows.every(r => r.linked) ? T.neisLinked : g.rows.every(r => r.outside) ? T.neisOutside : T.neisBlocked)}
          </button>
          ${g.free.length ? teachers(g.free, name) : null}
          ${errors > 0 && html`<strong class="ct-neis-conflict">${T.conflict}</strong>`}
        </div>
        ${expanded && html`<div class="ct-neis-periods">${g.rows.map(r => summary(r, name))}</div>`}
      </div>`;
    };
    const reviewLinks = next => { preview(next); expand(null); find(''); scrollUp(); };
    const apply = async () => {
      if (!links.length || conflicts.size) return;
      const saved = await write('neisApply', { revision: data.revision, links });
      if (saved) move(start);
    };
    const error = data.status !== 'ready' ? neisStatus[data.status] || T.neisFailed
      : !data.rows.length ? T.neisEmpty : !staff.length ? T.neisNoStaff : !waiting ? T.neisLocked : '';
    const number = (label, n) => label + ' ' + n;
    const weekText = start + ' – ' + shortDate(add(start, 6));
    const source = html`<section class="ct-card ct-neis">
      <div class="ct-head">
        <h3>${weekText}</h3>
        ${data.fetchedAt && meta(T.neisFetched + ' ' + when(data.fetchedAt))}
      </div>
      ${hint(T.neisGuide)}
      <div class="ct-inline">
        <input type="date" aria-label=${T.neisSelectWeek} value=${target} min=${v.term.start} max=${v.term.end}
          onChange=${value(day => { pickDate(day); ask(false); })} />
        ${button(T.neisRefresh, () => links.length ? ask(true) : refresh(), '', !inside(target) || confirm)}
      </div>
      ${confirm && html`<div class="ct-msg" role="alert">${T.neisRefreshAsk}
        ${footer(button(T.cancel, () => ask(false)), button(T.confirm, refresh, 'primary'))}</div>`}
      ${data.skipped > 0 && hint(number(T.neisSkipped, data.skipped))}
      ${error && html`<p class="ct-hint" role="status">${error}</p>`}
      ${data.status !== 'ready' && button(T.reload, () => query('neisRead'))}
    </section>`;
    if (!data.rows.length) return source;
    return html`${!review && source}
      <section class="ct-card ct-neis">
        <div class="ct-head">
          <div class="ct-inline">
            ${review && html`<h3>${T.neisReview} · ${weekText}</h3>`}
            ${chip(number(T.neisSelected, links.length), links.length ? 'good' : '')}
            ${!review && chip(number(T.neisUnlinked, waiting - links.length))}
            ${!review && linked > 0 && chip(number(T.neisLinked, linked))}
            ${!review && blocked > 0 && chip(number(T.neisBlocked, blocked))}
            ${!review && outside > 0 && chip(number(T.neisOutside, outside))}
          </div>
          ${review ? footer(button(T.cancel, () => reviewLinks(false)), button(T.neisApply, apply, 'primary', !links.length || !!conflicts.size))
            : footer(links.length > 0 && button(T.neisClear, () => { choose(new Map()); ask(false); }),
              !phone && data.count > 0 && button(T.neisOpenDraft, () => show('edit')),
              waiting > 0 && button(T.neisReview, () => reviewLinks(true), 'primary', !links.length || confirm))}
        </div>
        ${conflicts.size > 0 && html`<div role="alert" class="ct-msg">${T.neisReviewFailed}</div>`}
        ${review ? hint(T.neisPolicy + ' ' + T.neisTeacherMissing) : waiting > 0 && hint(T.neisInstructions)}
        <div class="ct-neis-filters">
          ${!review && html`<select aria-label=${T.classFilter} value=${room} onChange=${value(pickClass)}>
            <option value="">${T.neisAllClasses}</option>
            ${unique(groups.map(g => g.group)).map(group => html`<option value=${group}>${group}</option>`)}
          </select>
          <input type="search" placeholder=${T.neisFilter} aria-label=${T.neisFilter} value=${filter} onInput=${value(search)} />`}
          ${waiting > 0 && html`<input type="search" placeholder=${T.neisTeacherFilter} aria-label=${T.neisTeacherFilter}
            value=${teacher} onInput=${value(find)} />`}
        </div>
        ${teacher && !matches.length && hint(T.empty)}
        <${Pages} key=${JSON.stringify([review, room, filter])} rows=${visible} draw=${draw} pageSize=${phone ? 4 : 7} />
      </section>`;
  }

  function Week({ week, day, move, view: v, phone, plan }) {
    const dates = html`<strong>${shortDate(week)} – ${shortDate(add(week, 4))}</strong>`;
    const first = week <= v.term.start, last = add(week, 6) >= v.term.end;
    const outside = v.today < v.term.start || v.today > v.term.end;
    const off = week > v.term.end || add(week, 4) < v.term.start;
    const jump = value(x => { if (x && x >= v.term.start && x <= v.term.end) move(monday(x), x); });
    const picker = html`<input class="ct-jump" aria-label=${T.day} type="date" min=${v.term.start} max=${v.term.end}
      value=${off ? '' : day || thisWeek(week, v.term).start} onChange=${jump} />`;
    // The window names its three buttons. All three stay; one that cannot move is disabled.
    // On Saturday and Sunday the coming week counts as this week, as when the window opens.
    // A teacher's own timetable shows only the dates; the pages that prepare a timetable keep the date to jump to.
    if (!phone) {
      const current = defaultWeek(v);
      return html`<div class="ct-head">
        <div class="ct-inline">${dates}${plan && picker}</div>
        <div class="ct-inline ct-week">
          ${button(T.prev, () => move(add(week, -7)), '', first)}
          ${button(T.currentWeek, () => move(current), '', outside || week === current)}
          ${button(T.next, () => move(add(week, 7)), '', last)}
        </div>
      </div>`;
    }
    return html`<div class="ct-head">
      <div class="ct-inline">${dates}${picker}</div>
      <div class="ct-inline ct-week">
        ${button('‹', () => move(add(week, -7)), '', first, { 'aria-label': T.prev, title: T.prev })}
        ${button(T.today, () => move(monday(v.today)), '', outside)}
        ${button('›', () => move(add(week, 7)), '', last, { 'aria-label': T.next, title: T.next })}
      </div>
    </div>`;
  }

  // Keep the same timetable data on narrow screens, laid out as an agenda instead of a wide table.
  function Grid({ rows, week, view: v, pick, create, selected, blank, day, changeDay }) {
    const dates = days.map((_, i) => add(week, i));
    const cells = new Map();
    let periods = 7;
    for (const x of rows) {
      const key = x.day + '/' + x.period;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(x);
      periods = Math.max(periods, x.period);
    }
    const slot = (x, compact) => {
      const enabled = !!pick && (pick.all || teaches(x, v.me.id));
      const body = html`${compact && html`<span>${x.period}${T.period}</span>`}<b>${x.subject}</b>
        <span>${label(x)}</span>${(!teaches(x, v.me.id) || x.assistants?.length > 0) && meta(team(x).map(t => t.teacherName).join(', '))}${meta(x.room)}
        ${compact && x.startAt && !x.estimatedTime && meta(when(x.startAt).slice(11))}`;
      return enabled ? html`<button type="button" class="ct-slot" title=${describe(x)} aria-label=${describe(x)}
        aria-pressed=${x.id === selected} onClick=${() => pick.run(x)}>${body}</button>` : html`<div class="ct-slot">${body}</div>`;
    };
    if (!rows.length && !create) return empty(blank);
    return html`<table class="ct-grid" aria-label=${T.week}>
      <thead><tr><th scope="col">${T.period}</th>${dates.map((day, i) =>
        html`<th scope="col" aria-current=${day === v.today ? 'date' : null}>${days[i]} · ${shortDate(day)}</th>`)}</tr></thead>
      <tbody>${Array.from({ length: periods }, (_, i) => html`<tr><th scope="row">${i + 1}</th>
        ${dates.map(day => {
          const list = cells.get(day + '/' + (i + 1));
          const outside = day < v.term.start || day > v.term.end;
          const title = [T.newLesson, day, (i + 1) + T.period].join(' · ');
          return html`<td class=${outside ? 'ct-outside' : ''}>${list ? list.map(x => slot(x, false))
            : create && !outside ? html`<button type="button" class="ct-add" aria-label=${title}
              title=${title} onClick=${() => create(day, i + 1)}>+</button>`
            : html`<span class="ct-quiet" aria-label=${outside ? T.weekdays : T.emptyCell}>–</span>`}</td>`;
        })}</tr>`)}</tbody></table>
      <div class="ct-agenda">
        <select aria-label=${T.day} value=${day} onChange=${value(changeDay)}>
          ${dates.map((date, i) => date >= v.term.start && date <= v.term.end &&
            html`<option value=${date}>${days[i]} · ${shortDate(date)}</option>`)}
        </select>
        <section>${rows.some(x => x.day === day)
          ? rows.filter(x => x.day === day).map(x => slot(x, true)) : hint(T.emptyCell)}</section>
      </div>`;
  }

  function Lesson({ original, view: v, write, move, cancel }) {
    const [data, set] = useState(original);
    const [removing, ask] = useState(false);
    const [reason, explain] = useState('');
    const input = (key, number = false) => value(x => set({ ...data, [key]: number ? +x : x }));
    const text = key => field(T[key], html`<input type="text" name=${key} required maxlength="36"
      value=${data[key]} onInput=${input(key)} />`);
    const selected = v.staff.find(x => x.id === data.teacher);
    const published = !!data.id && v.published.some(x => x.id === data.id);
    const reasonInput = published && html`${hint(T.lessonReason)}${reasonField(reason, explain, true)}`;
    if (removing) return card(T.remove, html`${line(T.from, describe(original))}${reasonInput}
      ${footer(button(T.cancel, () => ask(false)), button(T.remove, () => write('remove', { id: original.id, reason }),
        'danger', published && !reason.trim()))}`);
    const clashes = v.draft.filter(x => x.id !== data.id && x.day === data.day && x.period === data.period);
    const normalize = s => s.normalize('NFKC').toLowerCase().replace(/\s/g, '');
    const issues = clashes.map(x => [x, x.teacher === data.teacher ? T.teacherBusy
      : x.grade === data.grade && x.group === data.group ? T.classBusy
      : data.room.trim() && normalize(x.room) === normalize(data.room) ? T.roomBusy : '']).filter(([, why]) => why);
    const weekend = !!data.day && weekday(data.day) > 4;
    const save = async () => {
      const { id, day, period, grade, group, teacher, subject, room } = data;
      const done = await write('save', { id, day, period, grade, group, teacher, subject, room, post: selected.post, reason });
      if (done) move(monday(day));
    };
    return card(data.id ? T.openLesson : T.newLesson, form(save, html`
      ${original.id && line(T.from, describe(original))}
      <div class="ct-fields">
        ${field(T.day, html`<input type="date" name="day" required min=${v.term.start} max=${v.term.end}
          value=${data.day} onInput=${input('day')} />`)}
        ${field(T.period, html`<select name="period" value=${data.period} onChange=${input('period', true)}>
          ${options(20, i => i + T.period)}</select>`)}
        ${field(T.grade, html`<select name="grade" disabled=${!!v.grant?.grade || !!data.demandId} value=${data.grade} onChange=${input('grade', true)}>
          ${options(12, gradeText)}</select>`)}
        ${field(T.classNumber, html`<input type="number" name="group" min="1" max="99" required disabled=${!!data.demandId}
          value=${data.group} onInput=${input('group', true)} />`)}
        ${text('subject')}${text('room')}
        ${field(T.staff, html`<select name="teacher" required value=${data.teacher} onChange=${input('teacher')}>
          <option value="">${T.pick}</option>${v.staff.map(x => html`<option value=${x.id}>${staffName(x)}</option>`)}</select>`)}
      </div>
      ${original.id && selected && line(T.to, describe({ ...data, teacherName: selected.name }))}
      ${weekend && hint(T.weekdays)}
      ${issues.map(([x, why]) => line(chip(T.attention, 'warn'), why, describe(x)))}
      ${reasonInput}
      ${footer(data.id && button(T.remove, () => ask(true), 'danger'), button(T.cancel, cancel),
        submit(T.save, !selected || !data.subject.trim() || !data.room.trim() || !!issues.length || weekend || (published && !reason.trim())))}
    `));
  }

  // A move can cross weeks. Always compare complete lessons before cutting down to the selected range.
  function changes(v) {
    const old = new Map(v.published.map(x => [x.id, x]));
    const next = new Map(v.draft.map(x => [x.id, x]));
    return unique([...old.keys(), ...next.keys()]).map(id => ({ id, before: old.get(id), after: next.get(id) }))
      .filter(x => !x.before || !x.after || x.before.rev !== x.after.rev)
      .sort((a, b) => compare(a.after || a.before, b.after || b.before));
  }

  function Publish({ view: v, write, week, rows, cancel }) {
    const [span, setSpan] = useState(thisWeek(week, v.term));
    const [omitted, exclude] = useState(new Set());
    const list = rows.filter(x => between(x.before, span) || between(x.after, span));
    const ids = list.filter(x => !omitted.has(x.id)).map(x => x.id);
    const included = new Set(ids);
    const changed = new Set(rows.map(x => x.id));
    // Include unchanged members of an indivisible block, never a change which the teacher deselected.
    const all = v.draft.concat(v.published);
    const blocks = new Set(all.filter(x => x.blockId && included.has(x.id)).map(x => x.blockId));
    const linked = all.filter(x => blocks.has(x.blockId));
    const scope = unique(ids.concat(linked.filter(x => !changed.has(x.id)).map(x => x.id)));
    const partial = linked.some(x => !between(x, span) || (changed.has(x.id) && !included.has(x.id)))
      || list.some(x => included.has(x.id) && ((x.before && !between(x.before, span)) || (x.after && !between(x.after, span))))
      || v.requests.some(r => r.kind === 'swap' && r.status === 'approved' && r.other && included.has(r.lesson.id) !== included.has(r.other.id));
    const change = next => { setSpan(next); exclude(new Set()); };
    const toggle = (id, on) => {
      const next = new Set(omitted);
      if (on) next.delete(id);
      else next.add(id);
      exclude(next);
    };
    const row = ({ id, before, after }) => html`<div key=${id} class="ct-select-row">
      ${check(!before ? T.added : !after ? T.removed : T.updated, included.has(id), on => toggle(id, on))}
      ${diff(before && [before], after && [after])}</div>`;
    return card(T.review, form(() => write('publish', { ...span, ids: scope }), html`
      ${header(T.publishRange, button(T.currentWeek, () => change(thisWeek(week, v.term))),
        button(T.wholeTerm, () => change({ start: v.term.start, end: v.term.end })))}
      <div class="ct-fields">${dates(span, change, v.term)}</div>
      ${!validDates(span) ? hint(T.dateRange) : html`
        <div class="ct-head">
          ${check(T.publishAll, !!list.length && ids.length === list.length, on => exclude(new Set(on ? [] : list.map(x => x.id))))}
          <b>${T.selected} ${ids.length}/${list.length}</b>
        </div>
        <${Pages} key=${dateRange(span)} rows=${list} draw=${row} blank=${T.noChanges} />`}
      ${partial && line(chip(T.attention, 'warn'), T.partial)}
      ${hint(T.selectionNote)}
      ${footer(button(T.cancel, cancel), submit(T.publish, !validDates(span) || !ids.length || partial))}
    `));
  }

  function SwapDiff({ lesson, other }) {
    const move = (x, slot) => ({ ...x, day: slot.day, period: slot.period });
    return diff([lesson, other], [move(lesson, other), move(other, lesson)]);
  }

  function Proposal({ lesson, view: v, write, cancel }) {
    const own = teaches(lesson, v.me.id);
    const [absent, setAbsent] = useState(own ? v.me.id : lesson.teacher);
    const [kind, choose] = useState(own ? 'swap' : 'cover');
    const [other, select] = useState('');
    const [reason, explain] = useState('');
    const choices = v.exchangeOptions.filter(x => label(x) === label(lesson) && !teaches(x, v.me.id)).sort(compare);
    const target = choices.find(x => x.id === other);
    const swap = kind === 'swap';
    return card(T.openLesson, form(() => write(kind, { lesson: lesson.id, ...(swap ? { other } : { absent }), reason }), html`
      ${line(lesson.subject, caption(lesson), team(lesson).map(t => t.teacherName).join(', '), lesson.room)}
      ${own && field(T.request, html`<select name="kind" value=${kind} onChange=${value(choose)}>
        <option value="swap">${T.swap}</option><option value="cover">${T.cover}</option>
      </select>`)}
      ${!swap && !own && lesson.assistants?.length > 0 && field(T.staff, html`<select value=${absent} onChange=${value(setAbsent)}>
        ${team(lesson).map(x => html`<option value=${x.teacher}>${x.teacherName}</option>`)}
      </select>`)}
      ${swap && (choices.length ? field(T.otherLesson, html`<select name="other" value=${other} required onChange=${value(select)}>
        <option value="">${T.noSelection}</option>${choices.map(x => html`<option value=${x.id}>${describe(x)}</option>`)}
      </select>`) : hint(T.noPartners))}
      ${swap && target && html`<${SwapDiff} lesson=${lesson} other=${target} />`}
      ${reasonField(reason, explain)}
      ${hint(T.acceptRule)}
      ${footer(button(T.cancel, cancel), submit(swap ? T.sendSwap : own ? T.sendCover : T.sendProxy, swap && !target))}
    `));
  }

  function Schedule({ view: v, section, homeClass, preferredClass, week, move, write, show, scrollUp, phone }) {
    const [lesson, pickLesson] = useState(null);
    const edit = x => { pickLesson(x); scrollUp(); };
    const plan = ['edit', 'published', 'publish'].includes(section);
    const [group, filter] = useState(null);
    const [pickedDay, changeDay] = useState('');
    const [teacher, focus] = useState('');
    if (!v.term || (plan && termMissing(v))) return plan && mayCreate(v)
      ? html`<${Term} view=${v} write=${write} cancel=${() => show('mine')} />` : card('', empty(T.termMissing));
    if (section === 'publish') return html`<${Publish} view=${v} write=${write} week=${week} rows=${changes(v)} cancel=${() => show('edit')} />`;
    // Before the first publication there is no week to move through.
    if (!phone && !plan && !v.edition) return card('', empty(T.unpublished));
    const span = thisWeek(week, v.term);
    const day = between({ day: pickedDay }, span) ? pickedDay
      : between({ day: v.today }, span) ? v.today : span.start;
    const draft = section === 'edit';
    const mine = section === 'mine';
    const homeroom = section === 'homeroom';
    const homeroomRows = homeroom && !v.classSchedule.some(x => classes(x).includes(homeClass))
      ? v.published.filter(x => classes(x).includes(homeClass)) : null;
    const pool = plan ? draft ? v.draft : v.published : mine ? v.personal : homeroomRows || v.classSchedule;
    const groups = unique((plan ? v.draft.concat(v.published) : v.classSchedule).flatMap(classes))
      .sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
    // The window's class timetable lists class names only: it opens on the homeroom class and always shows one class.
    const named = !phone && !plan;
    const first = groups.includes(homeClass) ? homeClass : groups[0] || '';
    // A homeroom never falls back to showing all classes when its schedule is still empty.
    const current = mine ? '' : homeroom ? homeClass : group === null
      ? (draft && groups.includes(preferredClass) ? preferredClass : first) : groups.includes(group) ? group : named ? first : '';
    const selected = pool.filter(x => between(x, span) && (!current || classes(x).includes(current)) && (!teacher || teaches(x, teacher))).sort(compare);
    const create = (day, period) => edit({ grade: v.grant?.grade || +current.split('-')[0] || 1,
      group: +current.split('-')[1] || 1, teacher, day, period, subject: '', room: '' });
    const editable = draft && v.canPlan;
    const pick = plan ? editable || (!draft && v.canCover) ? { all: true, run: edit } : null : { run: edit };
    const upcoming = mine && v.personal.filter(x => x.day > v.today || (x.day === v.today && Date.parse(x.startAt) >= Date.now())).sort(compare)[0];
    const back = () => edit(null);
    const blank = !draft && !v.edition ? T.unpublished : mine && !pool.length ? T.noAssigned : current || teacher ? T.noMatch : T.none;
    const toolbar = !mine && !(named && !groups.length) && html`<div class="ct-head">
      <div class="ct-inline">
        ${homeroom && html`<b>${T.homeClass} · ${current}</b>`}
        ${!homeroom && html`<select aria-label=${T.classView} value=${current} onChange=${value(x => { filter(x); back(); })}>
          ${!named && html`<option value="">${T.classFilter} · ${plan ? gradeText(v.grant?.grade) : T.showAll}</option>`}
          ${groups.map(g => html`<option value=${g}>${g}</option>`)}</select>`}
        ${plan && html`<select aria-label=${T.teacherFilter} value=${teacher} onChange=${value(x => { focus(x); if (x) filter(''); back(); })}>
          <option value="">${T.teacherFilter} · ${T.showAll}</option>
          ${v.staff.map(x => html`<option value=${x.id}>${staffName(x)}</option>`)}</select>`}
      </div>
    </div>`;
    const schedule = html`<section class="ct-card ct-week-page">
      ${upcoming && line(T.nextLesson, describe(upcoming), !upcoming.estimatedTime && upcoming.startAt && meta(when(upcoming.startAt).slice(11)))}
      <${Week} view=${v} week=${week} day=${day} phone=${phone} plan=${plan} move=${(x, chosen) => { changeDay(chosen || ''); move(x); back(); }} />
      <div class="ct-week-tools">${toolbar}
        ${editable && button(T.newLesson, () => create(span.start, 1), 'primary', !validDates(span))}
      </div>
      <${Grid} day=${day} changeDay=${changeDay} rows=${selected} view=${v} week=${week} create=${editable ? create : null} selected=${lesson?.id} pick=${pick} blank=${blank} />
    </section>`;
    if (!lesson) return schedule;
    return editable
      ? html`<${Lesson} key=${lesson.id || lesson.day + lesson.period} original=${lesson} view=${v} write=${write} move=${move} cancel=${back} />`
      : html`<${Proposal} key=${lesson.id} lesson=${lesson} view=${v} write=${write} cancel=${back} />`;
  }

  function Candidates({ rows, selected, choose, onlyApplicants }) {
    const options = onlyApplicants ? rows.filter(x => x.applied) : rows;
    const row = x => html`<label class=${'ct-candidate' + (x.eligible ? '' : ' ct-muted')}>
      <input type="radio" name="candidate" checked=${selected === x.teacher} disabled=${!x.eligible}
        onChange=${() => choose(x.teacher)} />
      <b>${staffName(x)}</b>${meta(T.semesterCover + ' ' + x.count)}${meta(T.weeklyCount + ' ' + x.weekly)}
      ${meta(T.consecutive + ' ' + x.consecutive)}${!x.eligible ? chip(T.ineligible) : x.applied && chip(T.applied, 'good')}
    </label>`;
    return html`<h4>${T.candidates}</h4>${hint(T.noCoverage)}
      <${Pages} rows=${options} draw=${row} blank=${T.noCandidates} />`;
  }

  const modes = { private: T.privateMode, open: T.openMode, first: T.firstMode, direct: T.directMode };
  const kst = local => local + ':00+09:00';
  function Recruitment({ item: r, write, view: v }) {
    const [mode, setMode] = useState('private');
    const [start, begin] = useState('');
    const [end, finish] = useState('');
    const [minutes, hold] = useState(15);
    const [teacher, select] = useState('');
    const [reason, explain] = useState('');
    const direct = mode === 'direct';
    const rows = (r.candidates || []).map(x => ({ ...x, eligible: x.eligible && (!direct || x.teacher !== v.me.id) }));
    const candidate = rows.find(x => x.teacher === teacher && x.eligible);
    const needsTeacher = direct || mode === 'private';
    const submitRequest = () => {
      const target = needsTeacher ? { teacher, post: candidate.post } : {};
      if (direct) return write('decide', { id: r.id, approve: true, ...target, reason });
      return write('recruit', { id: r.id, mode, ...target, ...(start ? { opensAt: kst(start) } : {}),
        closesAt: kst(end), ...(mode === 'first' ? { holdMinutes: minutes } : {}) });
    };
    return form(submitRequest, html`
      <div class="ct-fields">
        ${field(T.mode, html`<select name="mode" value=${mode} onChange=${value(setMode)}>
          ${Object.keys(modes).filter(k => k !== 'direct' || (!r.round && r.canDirect)).map(k => html`<option value=${k}>${modes[k]}</option>`)}
        </select>`)}
        ${!direct && html`
          ${field(T.opensAt, html`<input type="datetime-local" name="opensAt" value=${start} onInput=${value(begin)} />`)}
          ${field(T.closesAt, html`<input type="datetime-local" name="closesAt" required min=${start} value=${end} onInput=${value(finish)} />`)}
          ${mode === 'first' && field(T.holdMinutes, html`<input type="number" name="holdMinutes" required
            min="1" max="1440" value=${minutes} onInput=${value(x => hold(+x))} />`)}
        `}
      </div>
      ${needsTeacher ? html`<${Candidates} rows=${rows} selected=${teacher} choose=${select} />`
        : hint(mode === 'first' ? T.firstRule : T.openRule)}
      ${direct && reasonField(reason, explain, true)}
      ${footer(submit(direct ? T.directMode : T.recruit, (needsTeacher && !candidate) ||
        (direct ? !reason.trim() : !end || (start && start >= end))))}
    `);
  }

  function Decision({ item: r, write, view: v }) {
    const [teacher, choose] = useState(r.teacher || '');
    const [reason, explain] = useState('');
    const cover = r.kind === 'cover';
    const open = cover && r.mode === 'open';
    const candidate = r.candidates?.find(x => x.teacher === teacher && x.eligible && x.applied);
    const first = r.candidates?.find(x => x.eligible && x.applied);
    const requiresReason = open && !!candidate && first !== candidate;
    const self = teacher === v.me.id;
    const decide = approve => write('decide', { id: r.id, approve, reason,
      ...(cover ? { round: r.round } : {}), ...(cover && approve && teacher ? { teacher } : {}) });
    return html`
      ${open && html`<${Candidates} rows=${r.candidates || []} selected=${teacher} choose=${choose} onlyApplicants />`}
      ${cover && (candidate || r.teacherName) && line(T.to, candidate?.teacherName || r.teacherName)}
      ${self && hint(T.independent)}
      ${reasonField(reason, explain, requiresReason)}
      ${hint(T.acceptRule)}
      ${footer(button(T.rejectRequest, () => decide(false)), button(T.approveRequest, () => decide(true), 'primary',
        self || (open && !candidate) || (requiresReason && !reason.trim())))}
    `;
  }

  const stateNames = { pending: T.waiting, published: T.released, stale: T.invalidated };
  const requestState = r => chip(stateNames[r.status] || T[r.status] || T.waiting,
    r.status === 'published' ? 'good' : actionable(r) ? 'warn' : '');
  function RequestDetails({ item: r, write, phone, view: v }) {
    const target = { id: r.id, ...(r.round ? { round: r.round } : {}) };
    const reply = accept => write('reply', { ...target, accept });
    return html`<div class="ct-detail">
      ${r.other ? html`<${SwapDiff} lesson=${r.lesson} other=${r.other} />` : line(T.cover, describe(r.lesson))}
      ${r.answers && [r.lesson, r.other].filter(Boolean).flatMap(team).map(x => line(x.teacherName,
        r.answers[x.teacher] === true ? chip(T.agreed, 'good') : chip(r.answers[x.teacher] === false ? T.rejected : T.waiting)))}
      ${r.absent && line(T.staff, team(r.lesson).find(x => x.teacher === r.absent)?.teacherName)}
      ${r.reason && line(T.reason, r.reason)}
      ${r.mode && line(modes[r.mode], r.round ? T.round + ' ' + r.round : '', r.teacherName, r.applied && chip(T.applied, 'good'))}
      ${r.opensAt && line(T.opensAt, when(r.opensAt))}
      ${r.closesAt && line(T.closesAt, when(r.closesAt))}
      ${r.mode === 'first' && r.holdMinutes && line(T.holdMinutes, r.holdMinutes)}
      ${r.expiresAt && line(T.expiresAt, when(r.expiresAt))}
      ${r.mode === 'first' && r.canClaim && hint(T.firstRule)}
      ${r.mode === 'open' && r.canClaim && hint(T.openRule)}
      ${(r.canReply || r.canClaim || r.status === 'approved') && hint(T.acceptRule)}
      ${!phone && r.canRecruit && html`<${Recruitment} view=${v} item=${r} write=${write} />`}
      ${!phone && r.canDecide && html`<${Decision} view=${v} item=${r} write=${write} />`}
      ${footer(r.canWithdraw && button(r.applied ? T.withdrawClaim : T.withdrawRequest, () => write('withdraw', target)),
        r.canReply && button(T.respondNo, () => reply(false)),
        r.canReply ? button(T.respondYes, () => reply(true), 'primary')
          : r.canClaim && button(r.mode === 'first' ? T.applyFirst : T.applyCover, () => write('claim', target), 'primary'))}
    </div>`;
  }

  // An approved swap is still waiting for publication. Keep all outcomes reachable.
  function requestRows(v, section, phone) {
    const closed = r => ['published', 'rejected', 'withdrawn', 'expired', 'stale', 'corrected'].includes(r.status);
    const list = (v?.requests || []).filter(r => {
      if (section === 'swap' || section === 'done') return r.kind === 'swap' && closed(r) === (section === 'done');
      if (section === 'cover') return r.kind === 'cover';
      return section === 'request';
    });
    // An expired cover can still be reopened by a coordinator.
    const priority = r => (phone ? r.canReply || r.canClaim : actionable(r)) ? 0 : closed(r) ? 2 : 1;
    return list.sort((a, b) => priority(a) - priority(b));
  }

  // Keep the current page mounted while a detail is open and restore keyboard focus on return.
  function useEntry(rows) {
    const [id, select] = useState('');
    const origin = useRef(null), back = useRef(null);
    const selected = rows.find(row => row.id === id);
    useEffect(() => {
      (selected ? back : origin).current?.focus();
    }, [id]);
    const open = row => event => { origin.current = event.currentTarget; select(row.id); };
    return { selected, open, close: button(T.previousPage, () => select(''), '', false, { ref: back }) };
  }

  function Requests({ view: v, write, phone, subset, section = 'request' }) {
    const [proxy, select] = useState('');
    const [unfolded, unfold] = useState(new Set());
    const list = subset || requestRows(v, section, phone);
    const { selected, open, close } = useEntry(list);
    const canProxy = !phone && !subset && v.canCover && (section === 'cover' || section === 'request');
    const item = canProxy && proxy && v.published.find(x => x.id === proxy);
    // In the window a request opens under its own row and closes there. The row itself never moves.
    const toggle = id => {
      const next = new Set(unfolded);
      if (!next.delete(id)) next.add(id);
      unfold(next);
    };
    const row = r => html`<div class="ct-entry" key=${r.id}>
      <button type="button" class="ct-disclose" aria-expanded=${phone ? null : unfolded.has(r.id)}
        onClick=${phone ? open(r) : () => toggle(r.id)}>
        <b>${T[r.kind]}</b>${describe(r.lesson)}${meta(when(r.at))}${requestState(r)}
      </button>
      ${!phone && unfolded.has(r.id) && html`<${RequestDetails} view=${v} item=${r} write=${write} />`}
    </div>`;
    if (item) return html`<${Proposal} lesson=${item} view=${v} write=${write} cancel=${() => select('')} />`;
    return card('', html`
      <div hidden=${!!selected}>
        ${subset && html`<h3>${T.request} ${chip(subset.length, 'warn')}</h3>`}
        ${canProxy && html`<div class="ct-head"><select aria-label=${T.sendProxy} value=${proxy} onChange=${value(select)}>
          <option value="">${T.sendProxy}</option>
          ${v.published.filter(x => !teaches(x, v.me.id)).sort(compare).map(x => html`<option value=${x.id}>${describe(x)}</option>`)}
        </select></div>`}
        <${Pages} rows=${list} pageSize=${phone ? 4 : 5} draw=${row} blank=${T.noRequests} />
      </div>
      ${selected && html`
        ${header(T[selected.kind], meta(when(selected.at)), requestState(selected), close)}
        <${RequestDetails} view=${v} item=${selected} write=${write} phone=${phone} />`}
    `);
  }

  function History({ view: v, write }) {
    const [selected, choose] = useState(null);
    const [reason, explain] = useState('');
    const row = e => html`<div class="ct-entry">
      ${line(verb(e.action), e.target, e.actor, meta(when(e.at)), meta(T.version + ' ' + e.version),
        e.status && requestState(e), e.recoverable && v.canPlan && (e.action !== 'decide' || (e.kind === 'cover' ? v.canCover : v.canApprove))
        && button(T.restore, () => choose(e)))}
      ${['grant','revoke'].includes(e.action) && html`<details><summary>${T.showDetails}</summary>
        ${line(T.from, description(v, e.previous))}${line(T.to, description(v, e.assigned))}</details>`}
      ${e.action === 'actual' && html`<div class="ct-diff">
        ${typeof e.previousTaught === 'boolean' && line(T.from, e.previousLesson ? describe(e.previousLesson) : '–', e.previousTaught ? T.taught : T.notTaught)}
        ${line(T.to, e.lesson && describe(e.lesson), e.taught ? T.taught : T.notTaught)}</div>`}
      ${e.reason && hint(e.reason)}
      ${(e.before?.length || e.after?.length) ? html`<details><summary>${T.showDetails}</summary>${diff(e.before, e.after)}</details>` : null}
    </div>`;
    if (selected) return card(T.restore, form(() => write('restore', { version: selected.version, reason }), html`
      ${line(verb(selected.action), selected.actor, when(selected.at), T.version + ' ' + selected.version)}
      ${diff(selected.after, selected.before)}
      ${hint(T.restoreNote)}
      ${reasonField(reason, explain, true)}
      ${footer(button(T.cancel, () => { choose(null); explain(''); }), submit(T.restore, !reason.trim()))}
    `));
    return card('', html`<${Pages} rows=${v.history} draw=${row} blank=${T.noHistory} />`);
  }

  function Notices({ view: v, write, phone, section = 'notice' }) {
    const unread = section === 'unread';
    const list = unread ? v.notices.filter(n => !n.readAt) : v.notices;
    const { selected, open, close } = useEntry(list);
    const receipt = n => n.confirmedAt ? chip(T.confirmed + ' · ' + when(n.confirmedAt), 'good')
      : n.readAt ? chip(T.read + ' · ' + when(n.readAt)) : chip(T.unread, 'warn');
    if (section === 'confirmations') {
      if (phone || (!v.canPublish && !v.confirmations.length)) return empty(T.denied);
      const confirm = c => line(c.teacherName, T.published + ' ' + c.edition, receipt(c), !c.confirmedAt && meta(T.unconfirmed));
      return card('', html`<${Pages} rows=${v.confirmations} pageSize=${7} draw=${confirm} blank=${T.noRecipients} />`);
    }
    const edition = n => n.edition ? T.published + ' ' + n.edition : '';
    const related = n => n.request && v.requests.find(r => r.id === n.request);
    const notice = n => {
      const request = related(n);
      return html`<div key=${n.id} class="ct-entry">
        <button type="button" class="ct-disclose" onClick=${open(n)}>
          <b>${verb(n.kind)}</b>${edition(n)}${request && caption(request.lesson)}${meta(when(n.at))}${receipt(n)}
        </button>
      </div>`;
    };
    const detail = n => {
      const request = related(n);
      const latest = n.kind === 'publish' && n.edition && n.latest === true;
      const changes = [...(n.before || []).map(x => [T.from, x]), ...(n.after || []).map(x => [T.to, x])];
      return html`
        ${header(verb(n.kind), edition(n), meta(when(n.at)), receipt(n), close)}
        ${request && line(T[request.kind], describe(request.lesson), requestState(request))}
        ${request?.other && line(T.otherLesson, describe(request.other))}
        ${!!changes.length && html`<div class="ct-diff">
          <${Pages} rows=${changes} pageSize=${phone ? 4 : 6} draw=${([side, lesson]) => line(side, describe(lesson))} />
        </div>`}
        ${footer(!n.readAt && button(T.markRead, () => write('ack', { id: n.id })),
          latest && !n.confirmedAt && button(T.confirmEdition, () => write('ack', { id: n.id, edition: n.edition }), 'primary'))}`;
    };
    return card('', html`
      ${hint(T.noticeHint)}
      <div hidden=${!!selected}>
        <${Pages} rows=${list} pageSize=${phone ? 4 : 6} draw=${notice} blank=${unread ? T.noMatch : T.nofeed} />
      </div>
      ${selected && detail(selected)}
    `);
  }

  const icons = {
    menu: 'M4 7h16M4 12h16M4 17h16',
    cover: 'M12 5v14M5 12h14M12 2a10 10 0 1 0 .01 0',
    done: 'M4 12l5 5L20 6',
    exam: 'M6 5H4v16h16V5h-2M8 3h8v4H8zM8 12l3 3 5-5',
    link: 'M9 15l6-6M13 6l2-2a4 4 0 1 1 6 6l-3 3a4 4 0 0 1-6 0m-1 5-2 2a4 4 0 0 1-6-6l3-3a4 4 0 0 1 6 0',
    send: 'M3 4l18 8-18 8 3-8-3-8ZM6 12h15',
    folder: 'M3 5h7l2 3h9v12H3z',
    next: 'm9 6 6 6-6 6',
    down: 'm6 9 6 6 6-6',
    mine: 'M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M3 10h18M8 2v4m8-4v4',
    edit: 'M13 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7M9 15l1-4 9-9 3 3-9 9-4 1ZM17 4l3 3',
    planner: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2M3 9h18M9 9v12m6-12v12',
    request: 'M4 7h16l-4-4m4 4-4 4m4 6H4l4 4m-4-4 4-4',
    notice: 'M6 9a6 6 0 0 1 12 0c0 6 2.5 7 2.5 7h-17S6 15 6 9M10 20a2 2 0 0 0 4 0',
    history: 'M3 12a9 9 0 1 0 2.64-6.36L3 8M3 3v5h5M12 7v5l3 2',
    reload: 'M21 12a9 9 0 1 1-2.64-6.36L21 8M21 3v5h-5'
  };
  const icon = key => html`<svg class=${key === 'reload' ? 'att-refresh-ic' : 'att-menu-ic'} viewBox="0 0 24 24"
    aria-hidden="true"><path d=${icons[key]} /></svg>`;
  function WindowFrame({ children, view: v, tabs, groups, section, show, busy, reload, checked, panel, locked }) {
    const [narrow, measure] = useState(window.innerWidth < 890);
    const [open, toggle] = useState(!narrow);
    const hamburger = useRef(null);
    const [expanded, expand] = useState(null);
    const compactMenu = groups.length > 6;
    const groupId = g => g.id || g.glyph;
    const currentGroup = groups.find(g => g.items.some(item => item.id === section));
    const expandedId = expanded?.section === section ? expanded.id : currentGroup && groupId(currentGroup);
    useEffect(() => {
      const resize = () => {
        const small = window.innerWidth < 890;
        if (small !== narrow) measure(small);   // MENU-STAY-OPEN-01: the width never folds or opens the menu
      };
      window.addEventListener('resize', resize);
      return () => window.removeEventListener('resize', resize);
    }, [narrow]);
    const current = groups.flatMap(g => g.items).find(x => x.id === section);
    const counts = v && !v.needsConfirmation ? {
      unread: v.notices.filter(n => !n.readAt).length,
      swap: requestRows(v, 'swap', false).filter(actionable).length,
      cover: requestRows(v, 'cover', false).filter(actionable).length,
      publish: v.canPublish ? changes(v).length : 0
    } : {};
    const drawer = narrow && open;
    const row = ({ id, title, glyph }, parent, sub) => {
      const n = counts[id];
      const accessible = title + (n ? ' · ' + (id === 'unread' ? T.unread : T.attention) + ' ' + n : '');
      return html`<button type="button" key=${id} data-tab=${id} disabled=${busy || locked}
        aria-current=${id === section ? 'page' : null} title=${accessible} aria-label=${accessible}
        class=${'att-menu-row' + (sub ? ' att-menu-sub' : '') + (id === section ? ' att-on' : '')}
        onClick=${() => { expand(null); show(id); }}>
        ${icon(glyph || parent)}<span class="att-menu-nm"><span class="att-menu-t">${title}</span><span class="att-menu-b" aria-hidden="true">${title}</span></span>
        ${n ? html`<span class="att-cnt">${n}</span>` : null}
      </button>`;
    };
    const category = g => {
      const active = g.items.some(x => x.id === section);
      if (g.standalone) return g.items.map(x => row(x, g.glyph, false));
      if (!open && !g.compact && !compactMenu) return g.items.map(x => row(x, g.glyph, true));
      const name = html`<span class="att-menu-nm"><span class="att-menu-t">${g.title}</span></span>`;
      if (g.compact || compactMenu) {
        const id = groupId(g);
        const visible = open && expandedId === id;
        const n = visible ? 0 : g.items.reduce((sum, x) => sum + (counts[x.id] || 0), 0);
        return html`<button type="button" class=${'att-menu-row att-menu-parent' + (active ? ' att-menu-par' : '')}
          disabled=${busy || locked} title=${g.title} aria-expanded=${visible}
          aria-label=${g.title + (n ? ' · ' + T.attention + ' ' + n : '')}
          onClick=${() => { if (!open) toggle(true); expand({ section, id: visible ? null : id }); }}>
          ${icon(g.glyph)}${name}${n ? html`<span class="att-cnt">${n}</span>` : null}
          ${open && icon(visible ? 'down' : 'next')}
        </button>${visible && g.items.map(x => row(x, g.glyph, true))}`;
      }
      return html`<div class="att-menu-row att-menu-grp">${icon(g.glyph)}${name}</div>
        ${g.items.map(x => row(x, g.glyph, true))}`;
    };
    return html`<div class="ct-app att att-overlay att-win" aria-busy=${busy}>
      <div class=${'att-modal att-win-shell' + (narrow ? ' att-win-narrow' : '')}>
        ${tabs.length > 0 && html`<nav class=${'att-menu' + (!open ? ' att-menu-rail' : drawer ? ' att-menu-drawer' : '')} aria-label=${T.title}>
          <button type="button" class="att-menu-ham" ref=${hamburger} title=${T.menu} aria-label=${T.menu}
            aria-expanded=${open} onClick=${() => toggle(!open)}>${icon('menu')}</button>
          ${groups.map(category)}
        </nav>`}
        ${drawer && tabs.length > 0 && html`<div class="att-win-scrim" onClick=${() => toggle(false)}></div>`}
        <div class="att-win-main" inert=${drawer && tabs.length > 0 ? true : null}>
          <div class="att-head">
            <h2 class="att-title">${section === 'notice' ? T.notice : current?.title || T.title}
              ${v && !v.needsConfirmation && v.school && html`<small class="att-title-sub">${v.school} · ${v.me.name} · ${v.admin ? T.admin : inCharge(v) ? T.coordinator : T.teacher}</small>`}
            </h2>
            <span class="att-save">${checked && T.modifiedAt + ' ' + checked}</span>
            <button class=${'att-refresh' + (busy ? ' att-checking' : '')} type="button" title=${T.reload}
              aria-label=${T.reload} aria-disabled=${busy || locked} disabled=${busy || locked} onClick=${reload}>${icon('reload')}</button>
          </div>
          <div class="att-body" ref=${panel}>${children}</div>
        </div>
      </div>
    </div>`;
  }

  const item = (id, title, glyph) => ({ id, title, glyph });
  function navigation(v, phone, homeClass) {
    if (!v || v.needsConfirmation) return [];
    const groups = [
      // The window has one class timetable, which opens on the homeroom class.
      { glyph: 'mine', title: T.weekly, items: [item('mine', T.mine),
        ...(phone && homeClass ? [item('homeroom', T.homeClass)] : []), item('class', T.classView, 'planner')] },
      { glyph: 'request', title: T.request, items: [item('swap', T.swapInbox),
        item('done', T.swapDone, 'done'), item('cover', T.coverList, 'cover')] },
      { glyph: 'notice', title: T.notice, items: [item('notice', T.showAll), item('unread', T.unread, 'history'),
        ...(!phone && (v.canPublish || v.confirmations?.length) ? [item('confirmations', T.confirmations, 'done')] : [])] }
    ];
    const neis = v.canNeis && v.term ? [item('neis', T.neis, 'link')] : [];
    if (phone) return [...groups, { items: [item('planner', T.exam), item('request', T.request), ...neis] }];
    if (v.canPlan || v.canPublish || mayCreate(v) || v.canCover) {
      const items = [
        ...(mayCreate(v) ? [item('create', T.create, 'mine')] : []),
        ...neis,
        ...(v.term && (v.canPlan || v.canPublish) ? [item('edit', T.draft)] : []),
        ...(v.term ? [item('published', T.published, 'planner')] : []),
        ...(v.term && v.canPublish ? [item('publish', T.publish, 'send')] : [])
      ];
      if (items.length) groups.push({ glyph: 'edit', title: T.edit, items });
    }
    if (v.term && window.TMTimetablePlanner) {
      const glyphs = { 'plan-weekly': 'planner', 'plan-calendar': 'mine', 'plan-hours': 'history',
        'plan-exams': 'exam', 'plan-resources': 'folder', 'plan-linked': 'link' };
      for (const group of window.TMTimetablePlanner.groups(v)) {
        if (group.items.length) groups.push({ ...group, glyph: glyphs[group.id] || 'planner',
          compact: group.items.length > 1, standalone: group.items.length === 1 });
      }
    }
    if (v.admin || inCharge(v)) groups.push({ glyph: 'history', standalone: true, items: [item('history', T.history)] });
    return groups;
  }
  const home = (v, tabs) => tabs.includes('neis') && !v.draft.length && !v.edition ? 'neis'
    : (v.canPlan || v.canPublish) && tabs.includes('edit') ? 'edit'
    : mayCreate(v) && (!v.term || termMissing(v)) ? 'create'
    : v.canApprove ? 'swap' : v.canCover ? 'cover' : v.canExam && tabs.includes('plan-dutyPage') ? 'plan-dutyPage' : 'mine';
  const okText = { publish: T.publishedNow, save: T.savedDraft, remove: T.savedDraft, neisApply: T.neisAdded,
    swap: T.sentRequest, cover: T.sentRequest, restore: T.restored };
  const requestId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
  const defaultWeek = v => {
    const start = v.term?.start;
    const base = start && (v.today < start || v.today > v.term.end) ? start : v.today;
    return monday(weekday(base) > 4 && v.term && add(monday(base), 7) <= v.term.end ? add(base, 2) : base);
  };
  // References are local to this one authenticated reply. Never complete a
  // missing row from an earlier edition, another term or a previous login.
  function expandSchedule(view) {
    if (!view?.lessonRefs) return view;
    const index = rows => new Map(rows.map(row => [row.id, row]));
    const lookup = (map, id) => {
      if (!map.has(id)) throw new Error('missing lesson reference');
      return map.get(id);
    };
    const published = index(view.published);
    const draft = view.draft.map(row => typeof row === 'string' ? lookup(published, row) : row);
    const classSchedule = view.classSchedule.map(row => {
      if (!Array.isArray(row)) return row;
      const [id, startAt, endAt, estimatedTime] = row;
      return { ...lookup(published, id), startAt, endAt, estimatedTime };
    });
    const classes = index(classSchedule);
    const exchangeOptions = view.exchangeOptions.map(id => lookup(classes, id));
    return { ...view, lessonRefs: false, draft, classSchedule, exchangeOptions };
  }

  // A lost reply can outlive the tool window or phone screen. Store only a
  // lookup token, keyed by the server's school + Google + employment scope.
  // Never replay a mutation or load a payload from web storage.
  const storageKey = scope => 'tm.tt.receipt.v1.' + scope;
  const pendingByScope = new Map();
  function recall(scope) {
    let record = pendingByScope.get(scope);
    try { record = JSON.parse(localStorage.getItem(storageKey(scope))) || record; } catch (_) {}
    if (!record || !/^[a-f0-9]{32}$/.test(record.requestId) || !/^[A-Za-z]{1,48}$/.test(record.expectedAction)
      || (record.termId != null && !/^\d{4}-[12]$/.test(record.termId))) return null;
    const { requestId, termId, expectedAction } = record;
    return { action: 'result', scope, requestId, termId, expectedAction };
  }
  function remember({ scope, requestId, termId, action }) {
    const record = { requestId, termId, expectedAction: action };
    pendingByScope.set(scope, record);
    try { localStorage.setItem(storageKey(scope), JSON.stringify(record)); } catch (_) {}
  }
  function release({ scope, requestId }) {
    if (pendingByScope.get(scope)?.requestId === requestId) pendingByScope.delete(scope);
    try {
      const key = storageKey(scope);
      if (JSON.parse(localStorage.getItem(key))?.requestId === requestId) localStorage.removeItem(key);
    } catch (_) {}
  }

  function Workspace({ call, page, tick, close, initialSection, jumpTick, settings, sampleBar, local, homeClass }) {
    const [view, setView] = useState(null);
    const [week, move] = useState('');
    const [preferredClass, preferClass] = useState('');
    const [tab, choose] = useState(initialSection || '');
    const [message, say] = useState(null);
    const [busy, setBusy] = useState(true);
    const [checked, stamp] = useState('');
    const [pending, hold] = useState(null);
    const alive = useRef(false), lock = useRef(null), panel = useRef(null);
    const phone = !!page;
    const scrollUp = () => {
      if (phone) window.scrollTo(0, 0);
      else if (settings) {
        const modal = panel.current?.closest('.sch-timetable');
        if (modal) modal.scrollTop = 0;
        else panel.current?.scrollIntoView({ block: 'nearest' });
      } else if (panel.current) panel.current.scrollTop = 0;
    };
    const show = id => { choose(id); say(null); scrollUp(); };
    const fail = text => { say({ text }); scrollUp(); };
    const send = async (command, mutation = false) => {
      if (lock.current || !alive.current) return null;
      if (mutation && !local) {
        const unresolved = recall(command.scope);
        if (unresolved) {
          hold(unresolved); setView(null); fail(T.unknown); return null;
        }
        remember(command);
      }
      lock.current = command;
      setBusy(true); say(null);
      let response, next;
      try {
        const { expectedAction, checkedEmpty, ...wire } = command;
        response = await call(route, wire);
        next = expandSchedule(response?.body);
      } catch (_) { response = null; }
      const current = alive.current && lock.current === command;
      if (current) { lock.current = null; setBusy(false); }
      const { action, scope, requestId, termId } = command;
      // A missing reply is not a rejected operation. A second press only looks up the original receipt.
      if (!response?.status || response.unknown || response.status >= 500 || next?.error === 'unknown' ||
          (response.status === 200 && (!next?.scope || (mutation &&
            (next.receipt?.requestId !== requestId || next.receipt?.action !== action))))) {
        if (!current) return null;
        if (mutation && !local) hold({ action: 'result', scope, requestId, termId, expectedAction: action });
        setView(null);
        fail(!local && (mutation || pending) ? T.unknown : T.failed);
        return null;
      }
      if (mutation && !local) release(command);
      if (!current) return null;
      if (response.status !== 200) {
        if (local && next?.error === 'sampleOnly') { fail(T.sampleOnly); return null; }
        const code = response.status === 401 ? 'signin' : response.status === 403 ? 'denied' : next?.error;
        if (action === 'read' || ['stale', 'denied', 'signin'].includes(code)) {
          setView(null); hold(null); choose('');
        }
        fail(code === 'expired' ? T.expiredRequest : typeof T[code] === 'string' ? T[code] : T.failed);
        return null;
      }
      if ((scope || view?.scope) && next.scope !== (scope || view.scope) && action !== 'confirmSchool') {
        setView(null); hold(null); choose(''); fail(T.signin);
        if (close) close();
        return null;
      }
      if (!local && action === 'read') {
        const saved = recall(next.scope);
        if (saved) {
          hold(saved); setView(null); fail(T.unknown);
          return null;
        }
      }
      if (!local) stamp(korea(Date.now()).slice(11));
      if (action === 'result' && (!next.receipt || next.receipt.requestId !== requestId || next.receipt.action !== command.expectedAction)) {
        // A read of the current term is still available if the first
        // request never reached the server. No second write is issued.
        hold({ ...command, checkedEmpty: !next.receipt });
        fail(T.lostPending);
        return null;
      }
      if (!local && action === 'result') release(command);
      hold(null);
      setView(next);
      if (view?.term?.id !== next.term?.id || view?.scope !== next.scope) preferClass('');
      if (!next.needsConfirmation && (!week || !view || view.term?.id !== next.term?.id)) move(defaultWeek(next));
      if (mutation || action === 'result') {
        const receipt = next.receipt;
        const text = action === 'result' ? [verb(receipt.action), T.version + ' ' + receipt.version, when(receipt.at)].join(' · ')
          : local ? (['swap', 'cover', 'publish', 'apply', 'answer'].includes(action) ? T.sampleSend : T.sampleSaved)
          : okText[action] || T.changed;
        say({ text, good: true });
        scrollUp();
      }
      return next;
    };
    const read = termId => send({ action: 'read', termId });
    const reload = () => pending ? send(pending) : read(view?.term?.id);
    useEffect(() => {
      alive.current = true;
      return () => { alive.current = false; lock.current = null; };
    }, []);
    useEffect(() => {
      const saved = e => {
        if (pending || lock.current || !view || !e.detail?.text) return;
        say(e.detail); scrollUp();
      };
      window.addEventListener('tm-timetable-save', saved);
      return () => window.removeEventListener('tm-timetable-save', saved);
    }, [view, pending]);
    const lastJump = useRef(jumpTick);
    useEffect(() => {
      if (jumpTick === lastJump.current || lock.current || busy || pending) return;
      lastJump.current = jumpTick;
      if (initialSection) show(initialSection);
      reload();
    }, [jumpTick, busy, pending]);
    useEffect(() => { if (!pending) reload(); }, [tick]);
    const command = (action, payload) => ({ action, payload, version: view.version, scope: view.scope, termId: view.term?.id });
    const write = async (action, payload = {}) => {
      const saved = await send({ ...command(action, payload), requestId: requestId() }, true);
      if (saved && action === 'save') preferClass(payload.grade + '-' + payload.group);
      if (saved && action === 'neisApply') {
        // The first successful import makes the draft nonempty. Stay on the
        // source so a planner can assign the remaining classes in batches.
        choose('neis');
        const row = view.result?.rows?.find(x => x.id === payload.links[0]?.id);
        if (row) preferClass(label(row));
      }
      return saved;
    };
    const query = (action, payload = {}) => send(command(action, payload));
    const groups = settings ? [] : navigation(view, phone, homeClass);
    const tabs = groups.flatMap(group => group.items.map(x => x.id));
    const selected = tab === 'request' ? 'swap' : tab === 'planner' ? tabs.find(id => id.startsWith('plan-')) : tab;
    const section = page || (tabs.includes(selected) ? selected : tabs.length ? home(view, tabs) : '');
    const planning = section === 'planner' || section.startsWith('plan-');
    // A teacher's own pages follow the date. Only someone who prepares timetables can work on another term,
    // and only on the planning pages of the window.
    const own = ['mine', 'homeroom', 'class', 'swap', 'done', 'cover', 'notice', 'unread'].includes(section);
    const manages = view && (view.admin || inCharge(view) || view.canCreateTerm);
    const chosenTerm = useRef(false);
    useEffect(() => {
      if (!chosenTerm.current || !own) return;
      chosenTerm.current = false;
      read();
    }, [own]);
    const props = { view, write, query, busy, week, move, phone, show, section, homeClass, preferredClass, scrollUp };
    const content = () => {
      if (view.needsConfirmation) return card(T.school, html`
        ${line(view.school, view.me.name, meta(view.me.account))}
        ${hint(T.confirmSchool)}
        ${footer(button(T.confirm, () => write('confirmSchool'), 'primary'))}`);
      if (settings) return view.admin && !phone ? html`<${People} ...${props} />` : empty(T.denied);
      if (!tabs.includes(section)) return empty(T.denied);
      if (['notice', 'unread', 'confirmations'].includes(section)) return html`<${Notices} ...${props} />`;
      if (['request', 'swap', 'done', 'cover'].includes(section)) return html`<${Requests} ...${props} />`;
      if (section === 'history') return html`<${History} ...${props} />`;
      if (section === 'neis') return html`<${Neis} ...${props} />`;
      if (planning) return view.term ? html`<${window.TMTimetablePlanner} ...${props} />` : empty(T.termMissing);
      if (section === 'create') return html`<${Term} view=${view} write=${async (...args) => {
        const saved = await write(...args);
        if (saved) choose(saved.canNeis ? 'neis' : 'edit');
        return saved;
      }} cancel=${() => show(view.term ? 'edit' : 'mine')} />`;
      return html`<${Schedule} ...${props} />`;
    };
    const context = !settings && view && !view.needsConfirmation && (phone || (view.term && manages && !own)) && html`<div class="ct-context">
      ${phone && html`<b>${view.school} · ${view.me.name}</b>`}
      ${view.term && html`
        <select name="termId" value=${view.term.id} aria-label=${T.term} disabled=${busy || !!pending}
          onChange=${value(id => { chosenTerm.current = !phone; read(id); })}>
          ${view.terms.map(t => html`<option value=${t.id}>${termName(t)}</option>`)}
        </select>
        ${!phone && meta(dateRange(view.term))}
        ${!phone && inCharge(view) && view.grant && meta(gradeText(view.grant.grade) + ' · ' + T.ends + ' ' + view.grant.end)}
        ${view.edition ? chip(T.published + ' ' + view.edition) : null}
      `}
    </div>`;
    const body = html`${context}
      ${busy && !view && empty(T.loading)}
      ${message && html`<div class=${'ct-msg' + (message.good ? ' good' : '')} role=${message.good ? 'status' : 'alert'}>
        ${message.text}${pending || (!view && (phone || settings)) ? button(pending ? T.retry : T.reload, reload, '', busy) : null}
        ${pending?.checkedEmpty && button(T.reload, () => {
          release(pending); hold(null); read(pending.termId);
        }, '', busy)}
      </div>`}
      ${view && html`<fieldset class="ct-content" disabled=${busy || !!pending}
        key=${[view.scope, view.term?.id, planning ? 'planner' : section, planning ? '' : view.version].join('/')}>${content()}</fieldset>`}`;
    if (settings) return html`<div class="ct-app ct-settings" ref=${panel} aria-busy=${busy}>
      ${view?.admin && !view.needsConfirmation && html`<div class="ct-context">
        <b>${view.school}</b>${meta(view.me.name)}
        <button type="button" class="ct-btn tonal" onClick=${reload} disabled=${busy || !!pending}>${T.reload}</button>
      </div>`}
      ${body}
    </div>`;
    return phone ? html`<div class="ct-app ct-phone" aria-busy=${busy}>${sampleBar}${body}</div>`
      : html`<${WindowFrame} ...${props} groups=${groups} panel=${panel} tabs=${tabs} section=${section} reload=${reload}
        checked=${checked} locked=${!!pending}>${body}</${WindowFrame}>`;
  }

  // The administrative roster belongs to School Settings, never to a tool-window tab.
  // A stale deep link cannot opt into it. Access is still checked by the server.
  const Screen = props => h(Workspace, { ...props, settings: false });
  const Settings = ({ call, close }) => h(Workspace, { call, close, settings: true });
  // A separate local model has no native transport, school identity or persistent receipts.
  // Only the phone's practice pages use it. The window never shows invented lessons.
  function Sample({ page, model }) {
    const [example] = useState(() => model || window.TMTimetableSample.create());
    const sampleBar = html`<div class="ct-example">
      <div class="ct-example-note">
        <b>${T.sampleMode}</b>
        <span>${T.sampleNotice}</span>
      </div>
    </div>`;
    return h(Workspace, { call: example.call, page, sampleBar, local: true, homeClass: '1-1' });
  }
  // The window of an account with no school timetable: the same menu and pages with nothing in them.
  // The term follows the date, as the server chooses it for a school.
  const vacant = async (_route, { action }) => {
    if (action !== 'read') return { status: 403, body: { error: 'sampleOnly' } };
    const today = korea(Date.now()).slice(0, 10), year = yearOf(today), half = halfOf(today);
    const term = { id: year + '-' + half, ...defaultTerm(year, half) };
    return { status: 200, body: { scope: 'vacant', today, school: '', me: { id: '', name: '' }, admin: false, version: 0, edition: 0,
      term, terms: [term], grant: null, personal: [], classSchedule: [], exchangeOptions: [], staff: [], draft: [], published: [],
      history: [], actuals: [], requests: [], notices: [], confirmations: [],
      planner: { myDuties: [], rooms: [], agendas: [], courses: [], roster: [], collections: [], bookings: [], transfers: [] } } };
  };
  const Vacant = () => h(Workspace, { call: vacant, local: true });
  window.TMTimetable = { Screen, Settings, Sample, Vacant };
})();
