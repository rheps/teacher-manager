/* 수업 시간표 관리 (TT-REBUILD-01): the group 「내 수업」 — 내 시간표 · 학급 시간표 · 교환·보강 · 알림 · 교실 예약.
   Design 5.1. A page gets one object `p`:
     v        the server's answer            now      the clock (ms)           week / move   the chosen week (shared by pages)
     run(action, payload, okText, words)     a write with its toast             write         a write without a toast
     say(text) a toast                       off      true while nothing may be written (busy, or a write without answer)
     go(section, arg)                        homeClass 'grade-group' of the homeroom class     arg   what another page handed over
   Nothing here replaces the page: a lesson opens in the right panel, a row opens under itself (owner 2026-12-13). */
(function () {
  'use strict';
  const TT = window.TMTT = window.TMTT || {};
  const { useState, useEffect } = window.preactHooks;
  const X = TT.Text, C = TT.Core, P = TT.Parts;
  const { html, Btn, Chip, Card, Empty, Sub, Why, KV, BA, WeekHead, Grid, Row, Pages, classLabel, classLong, whenOf, slotOf } = P;

  // The line under the title that says which timetable is on screen (design 3.1).
  function Stage({ p }) {
    const { v } = p, latest = C.latestNotice(v);
    const confirm = () => p.run('ack', { id: latest.id, edition: latest.edition }, X.notice.acked);
    return html`<div class="tt-stage">
      <${Chip} tone=${v.edition ? 'ok' : ''}>${v.edition ? X.stage.edition(v.edition) : X.stage.none}<//>
      ${latest && !latest.confirmedAt ? html`<span class="tt-warnl">${X.stage.unconfirmed(latest.edition)}</span>
          <${Btn} ground disabled=${p.off} onClick=${confirm}>${X.stage.confirm}<//>`
        : latest ? html`<${Sub}>${C.stamp(latest.at)} · ${X.stage.confirmed}<//>` : null}
    </div>`;
  }
  // What a teacher sees when there is nothing to show yet. No invented lessons (owner 2026-12-13).
  function Nothing({ p }) {
    const { v } = p;
    if (!v.term) return html`<${Empty}>${X.noTerm}<//>
      ${v.admin ? html`<section class="tt-card tt-rowline"><${Sub}>${X.noTermAdmin}<//><span class="tt-sp"></span>
        ${p.openSettings ? html`<${Btn} onClick=${p.openSettings}>${X.openSettings}<//>` : null}</section>` : null}`;
    return html`<${Empty}>${X.notPublished}<//>`;
  }
  const slotShort = (l, week) => l.day >= week && l.day <= C.add(week, 4) ? '일월화수목금토'[C.weekday(l.day)] + ' ' + X.period(l.period) : slotOf(l);
  const requestTag = r => {
    if (!r) return null;
    if (r.status === 'approved') return X.tag.approved;
    if (r.kind === 'swap') return r.status === 'agreed' ? X.tag.approve : X.tag.wait;
    return r.status === 'pending' ? X.tag.asked : X.tag.recruit;
  };

  /* ---------- 내 시간표 ---------- */
  function Mine({ p }) {
    const { v, week, now } = p;
    const [pick, setPick] = useState('');
    const [mode, setMode] = useState('');           // '' | 'swap' | 'cover'
    const [other, setOther] = useState('');
    const [reason, setReason] = useState('');
    const [checks, setChecks] = useState([]);
    const personal = v.personal || [], duties = v.planner?.myDuties || [];
    const lesson = personal.find(l => l.id === pick) || null;
    const duty = pick.startsWith('duty:') ? duties.find(d => 'duty:' + d.id === pick) : null;
    // A lesson that is no longer in the answer cannot stay chosen.
    useEffect(() => { if (pick && !lesson && !duty) { setPick(''); setMode(''); } }, [pick, lesson, duty]);
    if (!v.term || !v.edition) return html`<${Nothing} p=${p} />`;

    const choose = id => { setPick(id === pick && !mode ? '' : id); setMode(''); setOther(''); setReason(''); };
    const start = kind => {
      setMode(kind); setOther(''); setReason('');
      if (kind === 'cover') setChecks([lesson.id]);
      if (kind === 'swap' && (lesson.day < week || lesson.day > C.add(week, 4))) p.move(C.monday(lesson.day));
    };
    const stop = () => { setMode(''); setOther(''); setReason(''); };
    const counts = C.counts(v), next = C.nextLesson(v, now), changed = C.changedIds(v), home = C.homeRooms(v.classSchedule || []);
    const place = l => [classLabel(l), C.awayRoom(home, l)].filter(Boolean).join(' · ');

    /* the grid: my week, or the class's week while an exchange is chosen */
    let grid;
    if (mode === 'swap' && lesson) {
      const cells = [...C.exchangeCells(v, lesson, now).values()];
      const rows = C.inWeek(cells.map(c => c.lesson), week);
      grid = html`<${Card}>
        <div class="tt-week"><b>${X.mine.swapPick}</b><${Sub}>${classLong(lesson)}<//><span class="tt-sp"></span><${Btn} onClick=${stop}>${X.cancel}<//></div>
        <${WeekHead} v=${v} week=${week} move=${p.move} />
        <${Grid} small week=${week} today=${v.today} periods=${C.periods(rows)} times=${C.periodTimes(rows)} cell=${(day, period) => {
          const c = cells.find(x => x.lesson.day === day && x.lesson.period === period);
          if (!c) return null;
          const l = c.lesson;
          if (c.why === 'chosen') return { b: l.subject, s: X.mine.cell.chosen, picked: true };
          if (!c.can) return { b: l.subject, s: X.mine.cell[c.why] || X.mine.cell.other, off: true };
          return { b: l.subject, s: l.teacherName + (other === l.id ? ' · ' + X.mine.cell.picked : ''), cls: 'can', picked: other === l.id,
            label: [slotOf(l), l.subject, l.teacherName].join(' '), pick: () => setOther(other === l.id ? '' : l.id) };
        }} />
        <p class="tt-sub tt-legend">${X.mine.swapLegend}</p>
      <//>`;
    } else {
      const lessons = C.inWeek(personal, week), weekDuties = C.inWeek(duties, week);
      grid = html`<${Card}>
        <${WeekHead} v=${v} week=${week} move=${p.move} />
        <${Grid} week=${week} today=${v.today} periods=${C.periods([...lessons, ...weekDuties])} times=${C.periodTimes(lessons)} cell=${(day, period) => {
          const l = lessons.find(x => x.day === day && x.period === period);
          if (l) {
            const tag = requestTag(C.requestOf(v, l.id));
            const tags = tag ? [{ t: tag, tone: 'a' }] : changed.has(l.id) ? [{ t: X.tag.changed, tone: 'b' }] : l.special ? [{ t: X.tag.cover, tone: 'g' }] : [];
            return { b: l.subject, s: place(l), tags, cls: (changed.has(l.id) ? 'chg ' : '') + (C.started(l, now) ? 'past' : ''),
              picked: pick === l.id, label: [slotOf(l), l.subject, classLabel(l)].join(' '), pick: () => choose(l.id) };
          }
          const d = weekDuties.find(x => x.day === day && x.period === period);
          if (!d) return null;
          return { b: X.mine.dutyOf(d.index), s: classLabel(d) + (d.subject ? ' · ' + d.subject : ''), tags: [{ t: X.tag.exam }], cls: 'duty',
            picked: pick === 'duty:' + d.id, label: [slotOf(d), X.mine.dutyCard].join(' '), pick: () => choose('duty:' + d.id) };
        }} />
        ${!personal.length ? html`<p class="tt-sub tt-legend">${X.mine.noLessons}</p>` : null}
      <//>`;
    }

    /* the right panel */
    let side;
    if (duty) {
      side = html`<${Card} cls="tt-side" title=${X.mine.dutyCard}>
        <b class="tt-big">${duty.name}</b>
        <${KV} rows=${[[X.mine.when, C.mdw(duty.day) + ' ' + X.period(duty.period) + (duty.start ? ' ' + duty.start + ' – ' + duty.end : '')],
          [X.mine.kind, X.mine.dutyOf(duty.index)], [X.mine.klass, classLong(duty)], duty.subject ? [X.mine.subject, duty.subject] : null,
          duty.room ? [X.mine.room, duty.room] : null]} />
      <//>`;
    } else if (lesson && mode === 'swap') {
      const o = other ? (v.classSchedule || []).find(l => l.id === other) : null;
      const send = async () => {
        const done = await p.run('swap', { lesson: lesson.id, other: o.id, ...(reason.trim() ? { reason: reason.trim() } : {}) }, X.mine.swapSent);
        if (done.ok) stop();
      };
      side = html`<${Card} cls="tt-side" title=${X.mine.swapTitle}>
        ${o ? html`<${BA} rows=${[[lesson.subject + ' · ' + v.me.name, slotShort(lesson, week), slotShort(o, week)],
            [o.subject + ' · ' + o.teacherName, slotShort(o, week), slotShort(lesson, week)]]} />
          <label class="tt-field"><span>${X.reasonOptional}</span><input class="tt-input" maxlength="240" value=${reason} onInput=${e => setReason(e.currentTarget.value)} /></label>
          <div class="tt-line"></div><p class="tt-sub">${X.mine.swapFlow(o.teacherName)}</p>`
          : html`<p class="tt-sub">${X.mine.swapChoose}</p>`}
        <div class="tt-acts"><${Btn} primary disabled=${!o || p.off} onClick=${send}>${X.mine.swapSend}<//></div>
      <//>`;
    } else if (lesson && mode === 'cover') {
      const day = personal.filter(l => l.day === lesson.day).sort(C.byTime);
      const flip = id => setChecks(checks.includes(id) ? checks.filter(x => x !== id) : [...checks, id]);
      const label = l => X.period(l.period) + ' · ' + l.subject + ' · ' + classLabel(l);
      const send = async () => {
        const chosen = day.filter(l => checks.includes(l.id));
        if (!chosen.length) { p.say(X.mine.coverPick); return; }
        // One command a lesson, in order. A failure names the lesson and stops; what was sent stays sent.
        let sent = 0;
        for (const l of chosen) {
          const done = await p.write('cover', { lesson: l.id, ...(reason.trim() ? { reason: reason.trim() } : {}) });
          if (!done.ok) { if (done.error !== 'lost') p.say(X.mine.coverStop(label(l), p.words(done.error))); break; }
          sent++;
        }
        if (sent === chosen.length) { p.say(X.mine.coverSent(sent)); stop(); }
        else if (sent) setChecks(chosen.slice(sent).map(l => l.id));
      };
      side = html`<${Card} cls="tt-side" title=${X.mine.coverTitle}>
        <${Sub}>${X.mine.coverDay(C.mdw(lesson.day))}<//>
        ${day.map(l => {
          const why = C.lockedWhy(v, l, now);
          return html`<label class=${'tt-check' + (why ? ' off' : '')}><input type="checkbox" checked=${checks.includes(l.id)} disabled=${!!why} onChange=${() => flip(l.id)} />
            <span>${label(l)}</span>${why ? html`<${Sub}>${X.mine.why[why]}<//>` : null}</label>`;
        })}
        <label class="tt-field"><span>${X.reasonOptional}</span><input class="tt-input" maxlength="240" value=${reason} onInput=${e => setReason(e.currentTarget.value)} /></label>
        <p class="tt-sub">${X.mine.coverNote}</p>
        <div class="tt-line"></div>
        <div class="tt-acts"><${Btn} primary disabled=${p.off} onClick=${send}>${X.mine.coverSend}<//><${Btn} onClick=${stop}>${X.cancel}<//></div>
      <//>`;
    } else if (lesson) {
      const r = C.requestOf(v, lesson.id);
      const swapWhy = C.swapWhy(v, lesson, now), coverWhy = C.lockedWhy(v, lesson, now);
      const mates = (lesson.assistants || []).map(a => a.teacherName).filter(Boolean);
      side = html`<${Card} cls="tt-side" title=${X.mine.picked}>
        <b class="tt-big">${lesson.subject} · ${classLong(lesson)}</b>
        <${KV} rows=${[[X.mine.when, html`${whenOf(lesson)}${lesson.estimatedTime ? html` <${Sub}>${X.estimated}<//>` : null}`], [X.mine.room, lesson.room],
          mates.length ? [X.mine.with, mates.join(' · ')] : null,
          changed.has(lesson.id) ? [X.tag.changed, X.stage.edition(changed.get(lesson.id))] : null,
          [X.mine.request, r ? html`<button type="button" class="tt-link" onClick=${() => p.go('req', { request: r.id })}>${X.req[r.kind]} · ${stateOf(v, r).text}</button>` : X.none]]} />
        <div class="tt-acts">
          <${Btn} disabled=${!!swapWhy || p.off} onClick=${() => start('swap')}>${X.mine.swap}<//>
          ${swapWhy ? html`<${Why}>${X.mine.why[swapWhy]}<//>` : null}
          <${Btn} disabled=${!!coverWhy || p.off} onClick=${() => start('cover')}>${X.mine.cover}<//>
          ${coverWhy && coverWhy !== swapWhy ? html`<${Why}>${X.mine.why[coverWhy]}<//>` : null}
        </div>
        <div class="tt-line"></div>
        <p class="tt-sub">${X.mine.swapHelp}<br />${X.mine.coverHelp}</p>
      <//>`;
    } else {
      side = html`<${Card} cls="tt-side" title=${X.mine.picked}><p class="tt-sub">${X.mine.pickHint}</p><//>`;
    }

    const nextDay = next && (next.day === v.today ? '' : next.day === C.add(v.today, 1) ? X.mine.tomorrow + ' ' : C.mdw(next.day) + ' ');
    return html`<${Stage} p=${p} />
      <${Card} cls="tt-next"><div class="tt-nextline"><${Sub}>${X.mine.next}<//>
        ${next ? html`<span class="tt-nextbig">${nextDay}${X.period(next.period)} ${C.hm(next.startAt)}</span><span>${classLong(next)} · ${next.subject} · ${next.room}</span>`
          : html`<span>${X.mine.nextNone}</span>`}
        <span class="tt-sp"></span>
        ${counts.req ? html`<${Sub}>${X.mine.toAnswer(counts.answer, counts.claim)}<//><button type="button" class="tt-link" onClick=${() => p.go('req')}>${X.mine.openReq}</button>` : null}
      </div><//>
      <div class="tt-cols">${grid}${side}</div>`;
  }

  /* ---------- 학급 시간표 ---------- */
  function ClassWeek({ p }) {
    const { v, week } = p;
    const classes = C.myClasses(v);
    const [chosen, setChosen] = useState('');
    const key = classes.includes(chosen) ? chosen : classes.includes(p.homeClass) ? p.homeClass : classes[0] || '';
    if (!v.term || !v.edition) return html`<${Nothing} p=${p} />`;
    if (!key) return html`<${Stage} p=${p} /><${Empty}>${X.cls.none}<//>`;
    const [grade, group] = key.split('-').map(Number);
    const lessons = C.inWeek(C.classLessons(v, key), week), changed = C.changedIds(v), home = C.homeRooms(v.classSchedule || []);
    return html`<${Stage} p=${p} />
      <${Card}>
        <${WeekHead} v=${v} week=${week} move=${p.move} />
        <div class="tt-week tt-week2">
          ${classes.length > 1 ? html`<select class="tt-select" aria-label=${X.cls.pick} value=${key} onChange=${e => setChosen(e.currentTarget.value)}>
            ${classes.map(k => { const [g, n] = k.split('-').map(Number); return html`<option value=${k}>${X.classOf(g, n)}</option>`; })}</select>`
            : html`<b>${X.classOf(grade, group)}</b>`}
          ${key === p.homeClass ? html`<${Sub}>${X.cls.home}<//>` : null}
        </div>
        <${Grid} small week=${week} today=${v.today} periods=${C.periods(lessons)} times=${C.periodTimes(lessons)} cell=${(day, period) => {
          const l = lessons.find(x => x.day === day && x.period === period);
          if (!l) return null;
          const more = (l.assistants || []).length;
          return { b: l.subject, s: [l.teacherName + (more ? ' 외 ' + more : ''), C.awayRoom(home, l)].filter(Boolean).join(' · '),
            tags: changed.has(l.id) ? [{ t: X.tag.changed, tone: 'b' }] : [], cls: changed.has(l.id) ? 'chg' : '' };
        }} />
      <//>`;
  }

  /* ---------- 교환·보강 ---------- */
  // The word and the colour of a request's state for this person. Green only for what is public now.
  function stateOf(v, r) {
    const S = X.req.state, me = v.me.id;
    const until = r.closesAt ? X.req.until(C.stamp(r.closesAt)) : '';
    switch (r.status) {
      case 'pending': return r.kind === 'swap' ? (r.canReply ? { text: S.myAnswer, tone: 'warn' } : { text: S.otherAnswer }) : { text: S.review };
      case 'agreed': return { text: S.agreed };
      case 'recruiting':
        if (r.canReply) return { text: S.asked, tone: 'warn' };
        return { text: [X.req.mode[r.mode] || S.recruiting, until].filter(Boolean).join(' · ') };
      case 'reserved': return { text: r.teacher === me ? S.reservedMine : S.reserved + (r.expiresAt ? ' · ' + X.req.holdUntil(C.hm(r.expiresAt)) : '') };
      case 'approved': return { text: S.approved };
      case 'published': return { text: S.published, tone: 'ok' };
      default: return { text: S[r.status] || r.status };
    }
  }
  // The two sides of an exchange as this person sees them.
  function sides(v, r) {
    const mine = C.lessonsOf(r).find(l => C.teaches(l, v.me.id)) || null;
    return { mine, theirs: mine ? C.lessonsOf(r).find(l => l !== mine) || null : null };
  }
  const lessonLine = l => [slotOf(l), classLabel(l) + ' ' + l.subject, l.room].join(' · ');
  function describe(v, r) {
    if (r.kind === 'cover') return lessonLine(r.lesson);
    const { mine, theirs } = sides(v, r);
    if (!mine || !theirs) return [r.lesson, r.other].map(l => l.teacherName + ' ' + classLabel(l) + ' ' + l.subject + ' ' + slotOf(l)).join(' ↔ ');
    return [X.req.teacherOf(theirs.teacherName) + ' · ' + classLabel(theirs) + ' ' + theirs.subject + ' ' + slotOf(theirs),
      X.req.mineWord + ' ' + mine.subject + ' ' + slotOf(mine)].join(' ↔ ');
  }
  function RequestBody({ p, r }) {
    const { v } = p, me = v.me.id;
    const ended = ['published', 'corrected'].includes(r.status);
    const round = r.round ? { round: r.round } : {};
    if (r.kind === 'swap') {
      const { mine, theirs } = sides(v, r);
      const rows = [r.lesson, r.other].map((l, i) => [l.subject + ' · ' + l.teacherName, slotOf(l), slotOf(i ? r.lesson : r.other)]);
      const people = [r.lesson, r.other].flatMap(l => C.team(l)).filter((a, i, all) => all.findIndex(b => b.teacher === a.teacher) === i);
      const clash = mine && theirs && C.going(r) ? C.myClash(v, theirs, [mine.id]) : '';
      return html`<${BA} head=${ended ? [X.ba.what, X.ba.before, X.ba.after] : null} rows=${rows} />
        ${r.answers ? html`<p class="tt-sub">${X.req.answers}: ${people.map(a => a.teacherName + ' ' + (r.answers[a.teacher] === true ? X.req.accepted : r.answers[a.teacher] === false ? X.req.refused : X.req.waiting)).join(' · ')}</p>` : null}
        ${r.reason ? html`<p class="tt-sub">${X.req.reason}: ${r.reason}</p>` : null}
        ${clash ? html`<${Why} tone="warn">${clash === 'duty' ? X.req.overlapDuty(slotOf(theirs)) : X.req.overlapLesson(slotOf(theirs))}<//>` : null}
        <div class="tt-rowb">
          ${r.canWithdraw ? html`<${Btn} disabled=${p.off} onClick=${() => p.run('withdraw', { id: r.id, ...round }, X.req.sent.withdraw)}>${X.req.withdrawRequest}<//>` : null}
          ${r.canReply ? html`<${Btn} disabled=${p.off} onClick=${() => p.run('reply', { id: r.id, accept: false }, X.req.sent.reply)}>${X.req.refuse}<//>
            <${Btn} primary disabled=${p.off} onClick=${() => p.run('reply', { id: r.id, accept: true }, X.req.sent.reply)}>${X.req.accept}<//>` : null}
        </div>`;
    }
    const l = r.lesson, first = r.mode === 'first';
    const note = r.status !== 'recruiting' ? '' : r.canReply ? X.req.privateNote : first ? X.req.firstNote(r.holdMinutes || 30) : r.mode === 'open' ? X.req.openNote : '';
    return html`<${KV} rows=${[[X.mine.when, whenOf(l)], [X.mine.klass, classLong(l) + ' · ' + l.subject], [X.mine.room, l.room],
        C.teaches(l, me) ? null : [X.mine.teacher, l.teacherName],
        r.teacherName ? [X.req.substitute, r.teacherName] : null, r.reason ? [X.req.reason, r.reason] : null]} />
      ${note ? html`<p class="tt-sub">${note}</p>` : null}
      ${r.status === 'recruiting' && !r.canClaim && !r.canReply && !r.applied && !r.canWithdraw && !C.teaches(l, me) ? html`<${Why}>${X.req.cannotClaim}<//>` : null}
      <div class="tt-rowb">
        ${r.canWithdraw ? html`<${Btn} disabled=${p.off} onClick=${() => p.run('withdraw', { id: r.id, ...round }, X.req.sent.withdraw)}>${r.applied ? X.req.withdrawApply : X.req.withdrawRequest}<//>` : null}
        ${r.canReply ? html`<${Btn} disabled=${p.off} onClick=${() => p.run('reply', { id: r.id, accept: false, ...round }, X.req.sent.reply)}>${X.req.cannot}<//>
          <${Btn} primary disabled=${p.off} onClick=${() => p.run('reply', { id: r.id, accept: true, ...round }, X.req.sent.take)}>${X.req.willDo}<//>` : null}
        ${r.canClaim && !r.canReply ? html`<${Btn} primary disabled=${p.off} onClick=${() => p.run('claim', { id: r.id, round: r.round }, first ? X.req.sent.take : X.req.sent.claim)}>${first ? X.req.take : X.req.apply}<//>` : null}
      </div>`;
  }
  function Requests({ p }) {
    const { v } = p;
    const [open, setOpen] = useState(p.arg?.request || '');
    const [showEnded, setShowEnded] = useState(false);
    const lists = C.requestLists(v);
    useEffect(() => { if (p.arg?.request) setOpen(p.arg.request); }, [p.arg]);
    useEffect(() => { if (open && lists.ended.some(r => r.id === open)) setShowEnded(true); }, [open]);
    if (!v.term) return html`<${Nothing} p=${p} />`;
    const row = r => {
      const state = stateOf(v, r);
      return html`<${Row} key=${r.id} open=${open === r.id} toggle=${() => setOpen(open === r.id ? '' : r.id)} kind=${X.req[r.kind]} text=${describe(v, r)}
        chips=${html`${r.applied && r.status === 'recruiting' ? html`<${Chip} tone="ok">${X.req.state.applied}<//>` : null}<${Chip} tone=${state.tone}>${state.text}<//>`} time=${C.stamp(r.at)}>
        <${RequestBody} p=${p} r=${r} /><//>`;
    };
    if (!lists.answer.length && !lists.recruiting.length && !lists.going.length && !lists.ended.length) return html`<${Empty}>${X.req.emptyAll}<//>`;
    const list = (title, rows, blank) => html`<${Card} title=${title} small=${rows.length || ''}>
      ${rows.length ? html`<${Pages} rows=${rows} draw=${row} arrows label=${title + ' 쪽'} focus=${open} />` : html`<p class="tt-sub">${blank}</p>`}<//>`;
    return html`${list(X.req.answer, lists.answer, X.req.emptyAnswer)}
      ${list(X.req.recruiting, lists.recruiting, X.req.emptyRecruit)}
      ${list(X.req.going, lists.going, X.req.emptyGoing)}
      ${lists.ended.length ? html`<${Card}>
        ${showEnded ? html`<h3 class="tt-h3">${X.req.ended}<small>${lists.ended.length}</small><span class="tt-sp"></span>
            <button type="button" class="tt-link" onClick=${() => setShowEnded(false)}>${X.req.endedLess}</button></h3>
          <${Pages} rows=${lists.ended} draw=${row} />`
          : html`<button type="button" class="tt-link" onClick=${() => setShowEnded(true)}>${X.req.endedMore(lists.ended.length)}</button>`}
      <//>` : null}`;
  }

  /* ---------- 알림: 읽음 and 확인 are different things ---------- */
  function Notices({ p }) {
    const { v } = p;
    const [open, setOpen] = useState('');
    const notices = v.notices || [], latest = C.latestNotice(v);
    if (!notices.length) return html`<${Empty}>${X.notice.empty}<//>`;
    const toggle = n => {
      const opening = open !== n.id;
      setOpen(opening ? n.id : '');
      // Opening a row is reading it. A failure only leaves it unread.
      if (opening && !n.readAt && !p.off) p.write('ack', { id: n.id });
    };
    const body = n => {
      if (n.kind === 'publish') {
        const ids = [...new Set([...(n.before || []), ...(n.after || [])].map(l => l.id))];
        const find = (rows, id) => (rows || []).find(l => l.id === id);
        const rows = ids.map(id => {
          const b = find(n.before, id), a = find(n.after, id), l = a || b;
          return [l.subject + ' · ' + classLabel(l), b ? slotOf(b) + ' · ' + b.room : X.ba.added, a ? slotOf(a) + ' · ' + a.room : X.ba.gone];
        });
        return html`${rows.length ? html`<${BA} head=${[X.ba.what, X.ba.before, X.ba.after]} rows=${rows} />` : null}
          <div class="tt-rowb">${n.confirmedAt ? html`<${Chip} tone="ok">${X.notice.confirmed} · ${C.stamp(n.confirmedAt)}<//>`
            : n === latest ? html`<${Sub}>${X.notice.confirmNote(n.edition)}<//>
              <${Btn} primary disabled=${p.off} onClick=${() => p.run('ack', { id: n.id, edition: n.edition }, X.notice.acked)}>${X.stage.confirm}<//>`
            : html`<${Sub}>${X.notice.older}<//>`}</div>`;
      }
      if (n.request) {
        const r = (v.requests || []).find(x => x.id === n.request);
        if (!r) return html`<p class="tt-sub">${X.notice.requestGone}</p>`;
        const state = stateOf(v, r);
        return html`<div class="tt-rowline"><b>${X.req[r.kind]}</b><span>${describe(v, r)}</span><span class="tt-sp"></span><${Chip} tone=${state.tone}>${state.text}<//>
          ${C.involves(v, r) ? html`<button type="button" class="tt-link" onClick=${() => p.go('req', { request: r.id })}>${X.notice.toRequest}</button>` : null}</div>`;
      }
      return html`<p class="tt-sub">${X.notice.more[n.kind] || X.notice.line[n.kind] || ''}</p>`;
    };
    return html`${latest && !latest.confirmedAt ? html`<div class="tt-stage"><${Chip} tone="warn">${X.stage.unconfirmed(latest.edition)}<//></div>` : null}
      <${Card}><${Pages} rows=${notices} draw=${n => {
        const kind = n.kind === 'publish' ? X.notice.kind.publish(n.edition) : X.notice.kind[n.kind] || n.kind;
        const line = n.kind !== 'publish' ? X.notice.line[n.kind] || ''
          : (n.before || []).length ? X.notice.line.publish(n.count || 0) : X.notice.line.publishNew(n.count || 0);
        return html`<${Row} key=${n.id} open=${open === n.id} toggle=${() => toggle(n)} kind=${kind} text=${line} bold=${!n.readAt}
          chips=${n.confirmedAt ? html`<${Chip} tone="ok">${X.notice.confirmed}<//>` : null} time=${C.stamp(n.at)}>${body(n)}<//>`;
      }} /><//>`;
  }

  /* ---------- 교실 예약 ---------- */
  function Rooms({ p }) {
    const { v, week } = p;
    const rooms = v.planner?.rooms || [], bookings = v.planner?.bookings || [];
    const [chosen, setChosen] = useState('');
    const [pick, setPick] = useState(null);          // { day, period } an empty cell, or { id } a booking of mine
    const [weeks, setWeeks] = useState(1);
    if (!v.term) return html`<${Nothing} p=${p} />`;
    if (!rooms.length) return html`<${Empty}>${X.room.none}<//>`;
    const room = rooms.find(r => r.name === chosen) || rooms[0];
    const rows = C.inWeek(bookings.filter(b => b.room === room.name), week);
    // Lessons in this room that this person's answer holds (own classes; every lesson for a manager). The rest is the server's to refuse.
    const flat = s => String(s || '').replace(/\s/g, '').toLowerCase();
    const known = new Map();
    for (const l of [...(v.classSchedule || []), ...(v.published || [])]) if (flat(l.room) === flat(room.name)) known.set(l.id, l);
    const lessons = C.inWeek([...known.values()], week);
    // The server refuses a booking at a time when the person who books has a lesson or a duty: such a cell is not offered.
    const mineThen = [...C.inWeek(v.personal || [], week), ...C.inWeek(v.planner?.myDuties || [], week)];
    const busy = (day, period) => mineThen.some(x => x.day === day && x.period === period);
    const mine = pick?.id ? bookings.find(b => b.id === pick.id && b.mine) : null;
    const slot = pick && !pick.id ? pick : null;
    const book = async () => {
      const done = await p.run('booking', { room: room.name, day: slot.day, period: slot.period, weeks },
        weeks > 1 ? X.room.bookedN(weeks) : X.room.booked1, { conflict: X.room.conflict });
      if (done.ok) { setPick(null); setWeeks(1); }
    };
    const cancel = async () => {
      const done = await p.run('bookingCancel', { id: mine.id }, X.room.cancelled);
      if (done.ok) setPick(null);
    };
    const side = mine ? html`<${Card} cls="tt-side" title=${X.room.mine}>
        <${KV} rows=${[[X.room.pick, mine.room], [X.room.when, slotOf(mine)]]} />
        <div class="tt-acts"><${Btn} disabled=${p.off} onClick=${cancel}>${X.room.cancelBooking}<//></div><//>`
      : slot ? html`<${Card} cls="tt-side" title=${X.room.panel}>
        <${KV} rows=${[[X.room.pick, room.name], [X.room.when, slotOf(slot)],
          [X.room.repeat, html`<select class="tt-select" aria-label=${X.room.repeat} value=${weeks} onChange=${e => setWeeks(Number(e.currentTarget.value))}>
            ${Array.from({ length: 16 }, (_, i) => html`<option value=${i + 1}>${i ? X.room.weeks(i + 1) : X.room.once}</option>`)}</select>`]]} />
        <div class="tt-acts"><${Btn} primary disabled=${p.off} onClick=${book}>${X.room.book}<//></div>
        <div class="tt-line"></div><p class="tt-sub">${X.room.note}</p><//>`
      : html`<${Card} cls="tt-side" title=${X.room.panel}><p class="tt-sub">${X.room.panelHint}</p><//>`;
    return html`<div class="tt-cols"><${Card}>
        <${WeekHead} v=${v} week=${week} move=${p.move} />
        <div class="tt-week tt-week2">
          ${rooms.length > 1 ? html`<select class="tt-select" aria-label=${X.room.pick} value=${room.name} onChange=${e => { setChosen(e.currentTarget.value); setPick(null); }}>
            ${rooms.map(r => html`<option value=${r.name}>${r.name}</option>`)}</select>` : html`<b>${room.name}</b>`}
          <${Sub}>${X.room.capacity(room.capacity)}<//>
        </div>
        <${Grid} small week=${week} today=${v.today} periods=${C.periods([...rows, ...lessons])} times=${C.periodTimes(lessons)} cell=${(day, period) => {
          const b = rows.find(x => x.day === day && x.period === period);
          const l = b ? null : lessons.find(x => x.day === day && x.period === period);
          if (l) return { b: X.room.lesson, s: classLabel(l) + ' ' + l.subject, cls: 'booked' };
          if (!b) return null;
          return b.mine ? { b: X.room.mine, cls: 'mineb', picked: pick?.id === b.id, label: slotOf(b) + ' ' + X.room.mine, pick: () => setPick(pick?.id === b.id ? null : { id: b.id }) }
            : { b: X.room.booked, cls: 'booked' };
        }} empty=${(day, period) => day < v.today || day < v.term.start || day > v.term.end || busy(day, period) ? null
          : { picked: slot?.day === day && slot?.period === period, label: slotOf({ day, period }) + ' ' + X.room.book,
            pick: () => setPick(slot?.day === day && slot?.period === period ? null : { day, period }) }} />
        <p class="tt-sub tt-legend">${X.room.legend}</p>
      <//>${side}</div>`;
  }

  TT.Mine = { Mine, ClassWeek, Requests, Notices, Rooms, Stage, Nothing, stateOf, describe, lessonLine };
})();
