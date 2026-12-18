/* NEIS-AUTO-01: the 월별 출결 나이스 자동 입력 screen. Owner 2026-12-16: not the month's sheet again but what to enter and
   how, as five rows, and one [자동 입력] at the end.
     1 기간            모든 기간 · 일 · 주 · 월
     2 대상 학생        1번부터 끝번호까지 전부 · 일부 학생 빼기
     3 지각과 조퇴가 함께 있는 날   입력하지 않고 선생님께 알리기 · 지각으로 입력하기 · 조퇴로 입력하기
     4 저장과 마감      저장만 하기 · 마감까지 하기 (마감 is only ever up to yesterday; today is entered and saved)
     5 나이스를 열 브라우저   Edge · Chrome
   [자동 입력] opens the program's own browser window (the teacher signs in there), compares the asked days by fixed rules
   (neis-check.js, no AI), always shows the list once, enters the ticked days, presses [저장] and reads each day again.
   Only when 「마감까지 하기」 was chosen it then presses [출결마감] for a day before today (neis_auto.py), and only
   for a day where nothing is listed, nobody was left out and every entry already in NEIS says what TM says.
   What NEIS already holds is never changed: a day that does not fit is only listed and the teacher enters it in NEIS.
   마감취소 is never pressed. Nothing is sent again by itself (C7): a stop says where, and [자동 입력] starts from a new
   comparison. The settings stay on this PC (localStorage); the students left out do not: every visit starts with all.
   TMNeisAuto(props) is drawn by attendance.js NeisTab. */
(function () {
  'use strict';
  const { h } = window.preact, html = window.htm.bind(h), { useState, useEffect, useRef, useMemo } = window.preactHooks;
  const { addDays, dow, mondayOf, WD, pad, lastDayOf, monOf, md, lastHangul, josaRo } = window.TMAttCore;
  const WHY = {
    NO_BROWSER: '이 PC에서 Edge와 Chrome을 찾지 못했어요.',
    BROWSER_START: '나이스 창을 열지 못했어요. 다시 눌러 주세요.',
    BROWSER_CLOSED: '나이스 창이 닫혔어요. [자동 입력]을 다시 눌러 주세요.',
    SIGN_IN: '나이스에 먼저 로그인해 주세요.',
    BUSY: '아직 앞의 작업을 하고 있어요.',
    CANCELLED: '멈췄어요.',
    MENU: '출결관리 화면을 열지 못했어요. 나이스 창에서 학급담임 → 학적 → 출결관리 → 출결관리를 연 뒤 다시 눌러 주세요.',
    OTHER_CLASS: '나이스에 열린 반이 Teacher Manager의 반과 달라요. 나이스 창에서 학년과 반을 확인해 주세요.',
    DATE: '나이스의 날짜를 바꾸지 못했어요.',
    LOADING: '나이스가 오래 답하지 않아 멈췄어요.',
    NO_ANSWER: '나이스가 오래 답하지 않아 멈췄어요.',
    DIALOG: '나이스에 안내 창이 떠서 멈췄어요. 나이스 창에서 내용을 확인해 주세요.',
    PAGE_CHANGED: '나이스 화면이 알고 있는 모양과 달라 멈췄어요.',
    PAGE_GONE: '나이스 화면이 닫히거나 바뀌어 멈췄어요.',
    STUDENT: '나이스에서 학생을 찾지 못해 멈췄어요.',
    NOT_AS_ENTERED: '입력한 내용이 나이스에 그대로 들어가지 않아 멈췄어요.',
    NOT_SAVED: '저장한 내용이 나이스에 그대로 남지 않았어요. 나이스 창에서 확인해 주세요.',
    SAVE: '나이스의 [저장]을 누를 수 없어 멈췄어요.',
    SAVE_UNKNOWN: '저장됐는지 확인하지 못했어요. 나이스 창에서 확인해 주세요.',
    CLOSE: '나이스의 [출결마감]을 누를 수 없어 멈췄어요.',
    CLOSE_UNKNOWN: '마감됐는지 확인하지 못했어요. 다시 누르지 않았어요. 나이스 창에서 확인해 주세요.',
    TABLE_PART: '나이스 출결 표를 빠짐없이 읽지 못해 멈췄어요. 나이스에는 아무것도 입력하지 않았어요.',
  };
  // An unknown window: what it says is quoted in the sentence that names it. The program pressed nothing in that window;
  // what it pressed before (저장, 출결마감) is told by outcome(). neis_browser gives a DIALOG stop a detail only when it
  // is the words of such a window; without one the sentence does not say what was or was not pressed.
  const why = e => (e && e.code === 'DIALOG' && e.detail ? '나이스에 「' + e.detail.slice(0, 80) + '」 안내 창이 떠서 멈췄어요. 그 창에서는 아무것도 누르지 않았어요. 나이스 창에서 내용을 확인해 주세요.' : WHY[e && e.code] || '끝내지 못하고 멈췄어요.');
  // 12/9(수)는 · 12/7(월)은: the particle follows the last syllable of the last date.
  // NEIS-ROWS-01: a NEIS row whose 번호 or 성명 was not read is named by its row in the table.
  const who = x => x.who || x.n + '번 ' + x.name;
  const eun = w => { const c = lastHangul(w); return c >= 0 && c % 28 === 0 ? '는' : '은'; };

  // Kept on this PC: the browser picked last, and the four settings. Never the students left out.
  const KEPT = 'tm-neis-browser', SET = 'tm-neis-set';
  const kept = k => { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } };
  const keep = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* asked again next time */ } };
  const PERS = [['all', '모든 기간'], ['day', '일'], ['week', '주'], ['month', '월']];
  const BOTH = [['ask', '입력하지 않고 선생님께 알리기'], ['late', '지각으로 입력하기'], ['early', '조퇴로 입력하기']];
  const SAVE = [['save', '저장만 하기'], ['close', '마감까지 하기']];
  const loadSet = () => {
    let s = {};
    try { s = JSON.parse(kept(SET) || '{}') || {}; } catch (_) { s = {}; }
    return { per: PERS.some(x => x[0] === s.per) ? s.per : 'all', both: BOTH.some(x => x[0] === s.both) ? s.both : 'ask', close: s.close === true, empty: s.empty === true };
  };

  const least = (a, b) => (a < b ? a : b);
  const long = d => monOf(d) + '월 ' + Number(d.slice(8, 10)) + '일';
  const longW = d => long(d) + '(' + WD[dow(d)] + ')';
  // NEIS-LOG-01: a kept comparison is named by the local time it started, 20261218-143205-123.
  const checkId = t => { const z = (n, w) => String(n).padStart(w || 2, '0'); return t.getFullYear() + z(t.getMonth() + 1) + z(t.getDate()) + '-' + z(t.getHours()) + z(t.getMinutes()) + z(t.getSeconds()) + '-' + z(t.getMilliseconds(), 3); };
  const ymEnd = ym => ym + '-' + pad(lastDayOf(Number(ym.slice(0, 4)), Number(ym.slice(5, 7))));
  const ICON = {
    cal: html`<svg class="ns-i" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>`,
    x: html`<svg class="ns-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
    ok: html`<svg class="ns-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`,
  };

  // The chips of one row are as wide as each other (w) while the row has the room; in a narrow window they give way down
  // to their own words, and no chip is cut or wrapped (NO-WRAP-01: what is pressed stays whole).
  function Chips(p) {
    return html`<span class="na-pick" role="group" aria-label=${p.label}>${p.items.map(([v, t]) => html`<button type="button" key=${v} class=${'na-chip' + (v === p.value ? ' na-on' : '')}
      style=${'width:' + p.w + 'px'} aria-pressed=${v === p.value ? 'true' : 'false'} onClick=${() => p.pick(v)}>${t}</button>`)}</span>`;
  }
  // One month to pick a day (or a week) from. A day with a record has a dot; a day after today, before the school year or
  // without school cannot be picked.
  function Cal(p) {
    const y = Number(p.ym.slice(0, 4)), m = Number(p.ym.slice(5, 7)), cells = [];
    for (let i = 0; i < dow(p.ym + '-01'); i++) cells.push(null);
    for (let d = 1; d <= lastDayOf(y, m); d++) cells.push(p.ym + '-' + pad(d));
    const prev = m === 1 ? (y - 1) + '-12' : y + '-' + pad(m - 1), next = m === 12 ? (y + 1) + '-01' : y + '-' + pad(m + 1);
    return html`<div class="att-cal"><div class="att-cal-head"><button type="button" class="att-cal-nav" aria-label="이전 달" disabled=${prev < p.start.slice(0, 7)} onClick=${() => p.setYm(prev)}>‹</button>
        <strong>${y + '년 ' + m + '월'}</strong><button type="button" class="att-cal-nav" aria-label="다음 달" disabled=${next > p.today.slice(0, 7)} onClick=${() => p.setYm(next)}>›</button></div>
      <div class="att-cal-grid" role="grid" aria-label=${y + '년 ' + m + '월'}>${WD.map((w, i) => html`<span key=${'w' + i} class=${'att-cal-wd' + (i === 0 || i === 6 ? ' att-cal-rest' : '')}>${w}</span>`)}
        ${cells.map((d, i) => (!d ? html`<span key=${'e' + i}></span>` : html`<button type="button" key=${d} disabled=${d > p.today || d < p.start || !p.school(d)} aria-pressed=${p.on(d) ? 'true' : 'false'}
          aria-label=${longW(d) + (p.recs.has(d) ? ', 출결 기록 있음' : '')} class=${'att-cal-day' + (p.on(d) ? ' att-on' : '') + (d === p.today ? ' att-cal-today' : '') + (!p.school(d) ? ' att-cal-rest' : '') + (p.recs.has(d) ? ' ns-rec' : '')}
          onClick=${() => p.pick(d)}>${Number(d.slice(8, 10))}</button>`))}</div></div>`;
  }
  // What the job did, in the sentence the screen had before (the result screen of the mockup was left for later by the owner).
  // A day whose [저장] or [출결마감] was pressed and could not be read again is named as such: the sentence never says
  // 「마감한 날은 없어요」 or 「입력한 날이 없어요」 about a day the program does not know the end of (C7). A day the run
  // stopped in before [저장] (state entering) may have values typed into the NEIS table that were not saved: the sentence
  // then says 「저장한 날이 없어요」, never 「입력한 날이 없어요」, and tells the teacher not to press [저장] there.
  function outcome(job, sent, closing, label, today) {
    const res = job.result || [], by = new Map(res.map(r => [r.date, r])), names = a => a.map(r => label(r.date)).join(', '), code = job.error && job.error.code;
    const topic = a => { const t = names(a); return t + eun(t); };
    const saved = res.filter(r => r.state === 'saved'), shut = res.filter(r => r.close === 'closed'), tails = [];
    const unsure = res.filter(r => r.state === 'unknown'), unshut = res.filter(r => r.close === 'unknown'), half = res.filter(r => r.state === 'entering');
    let text = saved.length ? saved.length + '일 ' + saved.reduce((n, r) => n + r.count, 0) + '건을 나이스에 입력하고 저장했어요.' : unsure.length ? '저장까지 확인한 날이 없어요.' : half.length ? '나이스에 저장한 날이 없어요.' : '나이스에 입력한 날이 없어요.';
    if (closing) {
      const plan = new Map(sent.map(d => [d.date, d])), open = saved.filter(r => r.close === ''), was = r => (plan.get(r.date) || {}).open;
      const now = open.filter(r => r.date >= today), left = open.filter(r => r.date < today && was(r) === 'left'), other = open.filter(r => r.date < today && was(r) === 'reason'), moved = res.filter(r => r.close === 'changed');
      text += shut.length ? ' ' + shut.length + '일치를 마감했어요.' : unshut.length ? '' : ' 마감한 날은 없어요.';
      if (now.length) text += ' 오늘은 저장만 했어요.';
      if (left.length) text += ' 학생을 뺀 ' + topic(left) + ' 저장만 했어요.';
      if (other.length) text += ' 나이스에 적힌 사유가 Teacher Manager와 다른 ' + topic(other) + ' 저장만 했어요.';
      if (moved.length) tails.push(topic(moved) + ' 대조한 뒤에 나이스의 다른 줄이 바뀌어 마감하지 않았어요.');
    } else if (saved.length) text += ' 출결마감은 나이스에서 직접 눌러 주세요.';
    const changed = res.filter(r => r.state === 'changed');
    if (changed.length) tails.push(topic(changed) + ' 대조한 뒤에 나이스가 바뀌어 입력하지 않았어요. [자동 입력]을 다시 눌러 주세요.');
    if (job.status === 'stopped') {
      const rest = sent.filter(d => !by.has(d.date)).length;
      tails.push(code === 'CANCELLED' ? '[멈추기]를 눌러 멈췄어요.' : (job.at ? label(job.at) + '에서 ' : '') + why(job.error));
      if (half.length) tails.push(topic(half) + ' 저장하지 않았어요.' + (code === 'BROWSER_CLOSED' ? '' : ' 입력하던 내용이 남아 있을 수 있으니 나이스 창에서 [저장]을 누르지 마세요.'));
      if (unsure.length && code !== 'SAVE_UNKNOWN' && code !== 'NOT_SAVED') tails.push(topic(unsure) + ' [저장]을 눌렀지만 저장됐는지 확인하지 못했어요. 다시 누르지 않았어요.');
      if (unshut.length && code !== 'CLOSE_UNKNOWN') tails.push(topic(unshut) + ' [출결마감]을 눌렀지만 마감됐는지 확인하지 못했어요. 다시 누르지 않았어요.');
      if (rest) tails.push('남은 ' + rest + '일은 시작하지 않았어요.');
    }
    return { tone: tails.length ? 'warn' : 'ok', text: [text].concat(tails).join(' '), stopped: job.status === 'stopped' };
  }

  // p: call(action, args), rows (the year's live rows up to today), students [{ n, name }], today, start, months [{ ym, m }],
  //    school(iso), grade, cls, label(iso) 12/2(수), Wheel (attendance.js WheelRow)
  function Screen(p) {
    const today = p.today;
    const [set, setSet] = useState(loadSet), [want, setWant] = useState(() => kept(KEPT));
    const lastSchool = () => { let d = today; for (let i = 0; i < 14 && !p.school(d); i++) d = addDays(d, -1); return d; };
    const [day, setDay] = useState(lastSchool), [wk, setWk] = useState(() => mondayOf(today)), [ym, setYm] = useState(() => today.slice(0, 7));
    const [out, setOut] = useState([]), [pop, setPop] = useState(null), [calYm, setCalYm] = useState(''), [kids, setKids] = useState(null);
    const [st, setSt] = useState({ phase: 'closed', job: {}, browsers: null }), [run, setRun0] = useState(null), [note, setNote] = useState(null);
    const [past, setPast] = useState(null);   // NEIS-LOG-01: the list of kept results, while its window is open
    const [busy, setBusy] = useState(false), [halting, setHalting] = useState(false);
    const alive = useRef(true), lock = useRef(false), owned = useRef(''), starting = useRef(false), whenBox = useRef(null), now = useRef(null);
    // The run is also kept where an effect of an older draw can read it: such an effect must see the stage of now, or it
    // would start the comparison a second time.
    const setRun = v => { const next = typeof v === 'function' ? v(now.current) : v; now.current = next; setRun0(next); };
    useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
    const job = st.job || {}, running = job.status === 'running', stage = run ? run.stage : '';
    const change = more => { setSet(old => { const next = Object.assign({}, old, more); keep(SET, JSON.stringify(next)); return next; }); setNote(null); };

    // ---- what the five rows say
    const rowsKey = JSON.stringify(p.rows), outKey = out.join('\n');
    const recDates = useMemo(() => [...new Set(p.rows.map(r => r.date))].sort(), [rowsKey]);
    const months = p.months.length ? p.months : [{ ym: today.slice(0, 7), m: monOf(today) }];
    const month = months.some(x => x.ym === ym) ? ym : months[months.length - 1].ym;
    const from = set.per === 'day' ? day : set.per === 'week' ? wk : set.per === 'month' ? month + '-01' : recDates[0] || '';
    // 모든 기간 ends at the last record; when days without a record are closed too it goes on to today, so that the days
    // after the last record are asked as well (only days before today are ever closed).
    const whole = set.close && set.empty;
    const to = set.per === 'day' ? day : set.per === 'week' ? least(addDays(wk, 4), today) : set.per === 'month' ? least(ymEnd(month), today) : !recDates.length ? '' : whole ? today : recDates[recDates.length - 1];
    const pickedOut = useMemo(() => new Set(out), [outKey]);
    const plan = (() => {
      const inside = d => !!from && d >= from && d <= to, dates = new Set(recDates.filter(inside));
      // 모든 기간 asks NEIS only for the days that have a record (a year of school days would take many minutes); the other
      // three ask for every school day of the span. Closing days without a record needs every school day from the first
      // record on as well.
      if (from && (set.per !== 'all' || whole)) for (let d = from; d <= to; d = addDays(d, 1)) if (p.school(d)) dates.add(d);
      const rows = p.rows.filter(r => inside(r.date));
      // count: the sheet's rows, as the sheet counts them (a 지각 and a 조퇴 of one day are two records and one NEIS entry).
      return { dates: [...dates].sort(), rows, count: rows.filter(r => !pickedOut.has(r.n + '|' + r.name)).length };
    })();
    const spanText = !from ? '' : from === to ? longW(from) : long(from) + '~' + long(to);
    const whoText = out.length ? p.students.length + '명 가운데 ' + out.length + '명 뺌' : '1번부터 끝번호까지';
    const known = Array.isArray(st.browsers), have = known ? st.browsers : ['Edge', 'Chrome'], pick = have.includes(want) ? want : have[0] || '';
    const useful = plan.count > 0 || (set.close && set.empty && plan.dates.some(d => d < today));
    const can = !!from && plan.dates.length > 0 && useful && known && !!pick;
    const sum = !from ? html`입력된 출결 기록이 없어요` : !plan.dates.length || !useful ? html`${spanText} · ${whoText} · 출결 기록이 없어요`
      : html`${spanText} · ${whoText} · ${plan.count ? html`<b>${'출결 기록 ' + plan.count + '건'}</b>을 나이스에 입력하고 ` : '출결 기록은 없고 '}<b>${set.close ? '어제까지는 마감까지' : '저장까지'}</b> 해요`;
    const sumTitle = !from ? '입력된 출결 기록이 없어요' : spanText + ' · ' + whoText + ' · ' + (!plan.dates.length || !useful ? '출결 기록이 없어요'
      : (plan.count ? '출결 기록 ' + plan.count + '건을 나이스에 입력하고 ' : '출결 기록은 없고 ') + (set.close ? '어제까지는 마감까지' : '저장까지') + ' 해요');

    // ---- talking to the program
    const take = o => { if (!alive.current) return null; if (o && o.phase) setSt(o); return o; };
    // → the program's answer, null when the call failed (the note says why), undefined when another call is still going.
    const act = async (name, args) => {
      if (lock.current) return undefined;
      lock.current = true; setBusy(true); setNote(null);
      try { const o = take(await p.call(name, args || {})); if (o && o.error && alive.current) setNote({ tone: 'warn', text: why(o.error) }); return o; }
      catch (e) { if (alive.current) setNote({ tone: 'warn', text: (e && e.message) || WHY.BROWSER_START }); return null; }
      finally { lock.current = false; if (alive.current) setBusy(false); }
    };
    // Asked once when the screen opens, then only while something is awaited: the sign-in, or a job.
    const watch = stage === 'login' || running, quick = running;
    useEffect(() => {
      let stop = false, timer = 0;
      const tick = async () => { try { const o = await p.call('state', {}); if (!stop) take(o); } catch (_) { /* the next press says why */ } if (!stop && watch) timer = setTimeout(tick, quick ? 400 : 1500); };
      tick();
      return () => { stop = true; clearTimeout(timer); };
    }, [watch, quick]);
    const back = text => { owned.current = ''; setRun(null); setHalting(false); if (text) setNote({ tone: 'warn', text }); };
    // From the press on [입력하기] until the program answered, the run cannot be dropped: the job may already be entering.
    const sending = () => !!(now.current && now.current.sending);
    const quit = () => { if (!sending()) back(''); };
    // NEIS-LOG-01 (owner 2026-12-18 「이거 한 번 하고 나면 저장되게」): every comparison is kept in the account's folder on this PC,
    // named by the time it started, and written again with the result after entering. A failure to keep never stops the run.
    const keepLog = (snap, made, result) => {
      if (!snap || !snap.id || !made) return;
      const log = { id: snap.id, head: { at: new Date().toISOString(), span: snap.span, close: !!snap.close, lines: made.lines.length, done: made.done || 0, state: result ? (result.stopped ? 'stopped' : 'entered') : 'compared' },
        span: snap.span, close: !!snap.close, made: { lines: made.lines, done: made.done || 0, closed: made.closed || 0, listedDays: made.listedDays || 0 }, result: result || null };
      p.call('keep', { log }).catch(() => {});
    };
    const openPast = async () => {
      setPast({ list: null });
      const o = await p.call('checks', {}).catch(() => null);
      if (!alive.current) return;
      setPast({ list: o && Array.isArray(o.checks) ? o.checks : null, failed: !o || !Array.isArray(o.checks) });
    };
    const showPast = async id => {
      const o = await p.call('check', { id }).catch(() => null);
      if (!alive.current) return;
      const log = o && o.log;
      if (!log || !log.made) { setPast(v => Object.assign({}, v, { failed: true })); return; }
      setPast(null);
      setRun({ stage: 'done', past: true, snap: { span: log.span || '', close: !!log.close }, made: log.made, none: !log.result, result: log.result || null });
    };
    const beginRead = async () => {
      if (starting.current || !now.current || now.current.stage !== 'login') return;
      starting.current = true;
      const o = await act('read', { days: now.current.snap.dates, grade: p.grade, cls: p.cls });
      starting.current = false;
      if (!alive.current || o === undefined || !now.current || now.current.stage !== 'login') return;
      if (!o || o.error) { setRun(null); return; }
      owned.current = 'read'; setRun(r => r && Object.assign({}, r, { stage: 'read' }));
    };
    const go = async () => {
      if (!can || now.current || lock.current) return;
      const snap = { id: checkId(new Date()), dates: plan.dates, rows: plan.rows, rowsKey, opt: { both: set.both, out: new Set(out), close: set.close, empty: set.empty, today, students: p.students, roster: p.roster },
        head: spanText + ' · ' + whoText + ' · ' + (set.close ? '마감까지' : '저장까지'), span: spanText + ' · ' + whoText, close: set.close, browser: pick };
      setRun({ stage: 'login', snap, opened: false });
      const first = await act('state');
      if (!alive.current) return;
      if (!first) { setRun(null); return; }
      if (first.phase !== 'ready') { const o = await act('open', { browser: pick }); if (!alive.current) return; if (!o || o.error) { setRun(null); return; } }
      setRun(r => r && Object.assign({}, r, { opened: true }));
    };
    // The sign-in is the teacher's; when NEIS is open the comparison starts by itself.
    useEffect(() => {
      const r = now.current;
      if (!r || r.stage !== 'login' || !r.opened || busy || lock.current) return;
      if (st.phase === 'ready') beginRead();
      else if (st.phase === 'closed') back(WHY.BROWSER_CLOSED);
    }, [stage, run && run.opened, st.phase, busy]);
    // The job this screen started has ended.
    useEffect(() => {
      const run = now.current, stage = run ? run.stage : '';
      if (!run || running || !owned.current || job.kind !== owned.current) return;
      if (stage === 'read') {
        owned.current = '';
        if (job.status !== 'done') { back((job.error && job.error.code === 'CANCELLED' ? WHY.CANCELLED : why(job.error)) + ' 나이스에는 아무것도 입력하지 않았어요.'); return; }
        const made = window.TMNeisCheck.month(run.snap.rows, job.result, run.snap.opt), days = made.enter.concat(made.shut).sort((a, b) => (a.date < b.date ? -1 : 1));
        setRun(Object.assign({}, run, days.length ? { stage: 'ask', picks: Object.fromEntries(days.map(d => [d.date, true])) } : { stage: 'done', none: true }, { made, days, read: job.total }));
        keepLog(run.snap, made, null);
      } else if (stage === 'enter') {
        owned.current = ''; setHalting(false);
        const result = outcome(job, run.sent, run.snap.close, p.label, today);
        setRun(Object.assign({}, run, { stage: 'done', result }));
        keepLog(run.snap, run.made, result);
      }
    }, [job.status, job.kind, stage]);
    // The sheet changed after [자동 입력] (↻, a new report): what was compared is no longer what the sheet says.
    useEffect(() => {
      const run = now.current, stage = run ? run.stage : '';
      if (!run || run.sending || !['login', 'read', 'ask'].includes(stage) || run.snap.rowsKey === rowsKey) return;
      if (stage === 'read' && running) p.call('cancel', {}).catch(() => {});
      back('출결 기록이 바뀌었어요. [자동 입력]을 다시 눌러 주세요. 나이스에는 아무것도 입력하지 않았어요.');
    }, [rowsKey]);
    const halt = async () => {
      if (stage === 'login') { back(''); return; }
      if (running) { setHalting(true); const o = await act('cancel'); if (o === null && alive.current) setHalting(false); }
    };
    const enter = async () => {
      const run = now.current;
      if (!run || run.stage !== 'ask' || run.sending || lock.current) return;
      const sent = run.days.filter(d => run.picks[d.date]);
      if (!sent.length) return;
      setRun(Object.assign({}, run, { sending: true }));
      const o = await act('enter', { days: sent.map(d => ({ date: d.date, sig: d.sig, items: d.items, close: d.close === true })), grade: p.grade, cls: p.cls });
      if (!alive.current) return;
      if (o === undefined) { setRun(r => r && Object.assign({}, r, { sending: false })); return; }
      // The program refused to start (the note says why), or its answer did not come: nothing is sent again, and the
      // next [자동 입력] starts from a new comparison.
      if (!o || o.error) { setRun(null); return; }
      owned.current = 'enter'; setRun(r => r && Object.assign({}, r, { stage: 'enter', sent, sending: false }));
    };
    const show = () => act('open', { browser: (run && run.snap.browser) || pick });

    // ---- small windows: the calendar closes on a press outside or Esc, the two dialogs on Esc
    useEffect(() => {
      if (pop !== 'cal' && !kids && stage !== 'ask') return undefined;
      const key = ev => { if (ev.key !== 'Escape') return; if (pop === 'cal') setPop(null); else if (kids) setKids(null); else if (stage === 'ask' && !busy) quit(); };
      const down = ev => { if (pop === 'cal' && whenBox.current && !whenBox.current.contains(ev.target)) setPop(null); };
      document.addEventListener('keydown', key); document.addEventListener('mousedown', down);
      return () => { document.removeEventListener('keydown', key); document.removeEventListener('mousedown', down); };
    }, [pop, !!kids, stage, busy]);
    const focusFirst = el => { if (el && !el.dataset.seen) { el.dataset.seen = '1'; el.focus(); } };

    // ---- 1 기간
    const stepDay = n => { let d = addDays(day, n); for (let i = 0; i < 30 && !p.school(d); i++) d = addDays(d, n); return d; };
    const prevDay = stepDay(-1), nextDay = stepDay(1), firstWk = mondayOf(p.start);
    const recSet = useMemo(() => new Set(recDates), [rowsKey]);
    // Short enough to stand whole beside the four chips in a 1200 px window; the long form is the tooltip and the summary.
    const allText = recDates.length ? '출결 기록 ' + recDates.length + '일치 · ' + md(from) + '~' + md(to) : '입력된 출결 기록이 없어요';
    const when = set.per === 'all' ? html`<span class="ns-plain" title=${recDates.length ? '출결 기록이 있는 날 ' + recDates.length + '일 · ' + long(from) + '~' + long(to) + ' · ' + (whole ? '첫 출결 기록이 있는 날부터 오늘까지, 학교 가는 날을 모두 나이스와 대조해요.' : '출결 기록이 있는 날만 나이스와 대조해요.') : null}>${allText}</span>`
      : set.per === 'month' ? html`<span class="att-bezel ns-bez"><span class="att-bezel-track"><${p.Wheel} label="달" cls="att-wheel-sm" items=${months.map(x => ({ key: x.ym, text: x.m + '월', on: x.ym === month, pick: () => { setYm(x.ym); setNote(null); } }))} /></span></span>`
        : html`<span class="ns-when" ref=${whenBox}>
            <button type="button" class="ns-ar" aria-label=${set.per === 'day' ? '앞 날' : '앞 주'} disabled=${set.per === 'day' ? prevDay < p.start : addDays(wk, -7) < firstWk} onClick=${() => { if (set.per === 'day') setDay(prevDay); else setWk(addDays(wk, -7)); setNote(null); }}>‹</button>
            <button type="button" class="ns-date" aria-haspopup="dialog" aria-expanded=${pop === 'cal' ? 'true' : 'false'} onClick=${() => { setCalYm((set.per === 'day' ? day : wk).slice(0, 7)); setPop(pop === 'cal' ? null : 'cal'); }}>${ICON.cal}<span>${set.per === 'day' ? longW(day) : long(wk) + '~' + long(addDays(wk, 4))}</span></button>
            <button type="button" class="ns-ar" aria-label=${set.per === 'day' ? '뒤 날' : '뒤 주'} disabled=${set.per === 'day' ? nextDay > today : addDays(wk, 7) > today} onClick=${() => { if (set.per === 'day') setDay(nextDay); else setWk(addDays(wk, 7)); setNote(null); }}>›</button>
            ${pop === 'cal' ? html`<div class="ns-pop" role="dialog" aria-label=${set.per === 'day' ? '날짜 고르기' : '주 고르기'}><${Cal} ym=${calYm} setYm=${setCalYm} today=${today} start=${p.start} school=${p.school} recs=${recSet}
              on=${d => (set.per === 'day' ? d === day : d >= wk && d <= addDays(wk, 4))} pick=${d => { if (set.per === 'day') setDay(d); else setWk(mondayOf(d)); setPop(null); setNote(null); }} /></div>` : null}</span>`;

    // ---- 2 대상 학생
    const keyOf = s => s.n + '|' + s.name, gone = p.students.filter(s => pickedOut.has(keyOf(s)));
    const openKids = () => setKids(new Set(out));
    const outs = !gone.length ? null : html`<span class="ns-outs"><span class="ns-out"><span>${gone[0].n + '번 ' + gone[0].name}</span><button type="button" aria-label=${gone[0].n + '번 ' + gone[0].name + ' 다시 포함하기'} title="다시 포함하기" onClick=${() => setOut(out.filter(k => k !== keyOf(gone[0])))}>${ICON.x}</button></span>
      ${gone.length > 1 ? html`<button type="button" class="att-link ns-etc" title=${gone.slice(1).map(s => s.n + '번 ' + s.name).join(' · ')} onClick=${openKids}>${'외 ' + (gone.length - 1) + '명'}</button>` : null}</span>`;
    const kidsDlg = !kids ? null : html`<div class="att-dlg-ov" onClick=${ev => { if (ev.target === ev.currentTarget) setKids(null); }}><div class="att-dlg" role="dialog" aria-modal="true" aria-labelledby="ns-kids-h"><h4 id="ns-kids-h">나이스에 입력할 학생</h4>
      <p class="ns-dsub">뺄 학생의 체크를 지우세요.</p>
      <label class="na-all"><input type="checkbox" checked=${!kids.size} ref=${el => { if (el) el.indeterminate = kids.size > 0 && kids.size < p.students.length; }} onChange=${() => setKids(kids.size ? new Set() : new Set(p.students.map(keyOf)))} /><b>모두 고르기</b></label>
      <div class="ns-kids">${p.students.map(s => { const k = keyOf(s), off = kids.has(k); return html`<label class=${'ns-ck' + (off ? ' ns-offk' : '')} key=${k}><input type="checkbox" checked=${!off} onChange=${() => setKids(now => { const next = new Set(now); if (next.has(k)) next.delete(k); else next.add(k); return next; })} /><span title=${s.n + '번 ' + s.name}>${s.n + '번 ' + s.name}</span></label>`; })}</div>
      <div class="att-ov-foot"><span class="ns-fnote">${kids.size ? p.students.length + '명 가운데 ' + kids.size + '명을 빼요' : p.students.length + '명 모두 입력해요'}</span>
        <button type="button" class="att-btn-quiet" ref=${focusFirst} onClick=${() => setKids(null)}>취소</button>
        <button type="button" class="att-btn" disabled=${kids.size >= p.students.length} onClick=${() => { setOut(p.students.map(keyOf).filter(k => kids.has(k))); setKids(null); setNote(null); }}>확인</button></div></div></div>`;

    // ---- the card: the settings, or the run
    const row = (no, name, body, hint) => html`<div class="ns-row"><i class="ns-no" aria-hidden="true">${no}</i><b class="ns-l">${name}</b><div class="ns-c">${body}</div>${hint ? html`<div class="ns-h">${hint}</div>` : null}</div>`;
    const settings = () => html`<section class="att-card na-card ns-card" aria-label="나이스 자동 입력 설정">
      ${row(1, '기간', html`<${Chips} label="기간" items=${PERS} value=${set.per} w=${84} pick=${v => { setPop(null); change({ per: v }); }} />${when}`)}
      ${row(2, '대상 학생', html`<${Chips} label="대상 학생" items=${[['all', '1번부터 끝번호까지 전부'], ['some', '일부 학생 빼기']]} value=${out.length ? 'some' : 'all'} w=${172} pick=${v => { if (v === 'all') { setOut([]); setNote(null); } else openKids(); }} />${outs}`)}
      ${row(3, '지각과 조퇴가 함께 있는 날', html`<${Chips} label="지각과 조퇴가 함께 있는 날" items=${BOTH} value=${set.both} w=${184} pick=${v => change({ both: v })} />`,
        '나이스는 지각과 조퇴 가운데 하나만 받아요. 학교에서 정한 쪽을 고르세요. 하나로 입력할 때 교시와 사유는 둘 다 입력해요.')}
      ${row(4, '저장과 마감', html`<${Chips} label="저장과 마감" items=${SAVE} value=${set.close ? 'close' : 'save'} w=${142} pick=${v => change({ close: v === 'close' })} />`,
        set.close ? html`<span class="ns-amb">마감한 날은 나이스에서 [마감취소]를 눌러야 다시 고칠 수 있어요.</span>
          <span>마감은 어제까지만 해요. 오늘은 입력하고 저장만 해요. 학생을 뺀 날, 나이스와 맞지 않는 날, 나이스에 적힌 사유가 다른 날은 마감하지 않아요.</span>
          <span class="ns-cks"><label class="ns-ck"><input type="checkbox" checked=${set.empty} onChange=${() => change({ empty: !set.empty })} /><span>출결 기록이 없는 날도 마감하기</span></label></span>` : null)}
      ${row(5, '나이스를 열 브라우저', have.length ? html`<${Chips} label="나이스를 열 브라우저" items=${have.map(b => [b, b])} value=${pick} w=${142} pick=${b => { setWant(b); keep(KEPT, b); setNote(null); }} />`
        : html`<span class="ns-plain ns-amb">${WHY.NO_BROWSER}</span>`)}
      ${row(6, '지난 결과', html`<button type="button" class="att-btn-quiet" onClick=${openPast}>지난 결과 보기</button>`)}
      ${note ? html`<div class=${'na-note na-' + note.tone} role="alert">${note.text}</div>` : null}
      <div class="ns-foot"><p class="ns-sum" role="status" title=${sumTitle}>${sum}</p><button type="button" class="att-btn" disabled=${!can || busy} onClick=${go}>자동 입력</button></div>
    </section>`;

    const bar = () => html`<span class="ns-bar" role="progressbar" aria-valuemin="0" aria-valuenow=${job.done || 0} aria-valuemax=${job.total || 0}><span style=${'width:' + (job.total ? Math.round(100 * job.done / job.total) : 0) + '%'}></span></span><em>${(job.done || 0) + '/' + (job.total || 0) + '일' + (job.at ? ' · ' + longW(job.at) : '')}</em>`;
    // at: below 0 = done, 0 = now, above 0 = to come. o.wait: the teacher's turn (amber); o.more: a button at the row's end.
    const step = (no, name, at, text, o) => html`<div class=${'ns-st ' + (at < 0 ? 'ns-done' : at === 0 ? 'ns-now' + (o && o.wait ? ' ns-wait' : '') : 'ns-todo')}><i aria-hidden="true">${at < 0 ? ICON.ok : at === 0 && !(o && o.wait) ? html`<s></s>` : no}</i><b>${name}</b><span class="ns-tx" title=${at <= 0 && typeof text === 'string' ? text : null}>${at > 0 ? null : text}</span>${at === 0 && o && o.more ? o.more : null}</div>`;
    const runCard = () => {
      const at = { login: 1, read: 2, ask: 3, enter: 4 }[stage], snap = run.snap, where = st.browser || snap.browser;
      const sent = run.sent || [], chosen = sent.filter(d => d.items.length), shut = sent.filter(d => d.close).length;
      return html`<section class="att-card na-card ns-card ns-run" aria-label="나이스에 자동 입력하는 중"><div class="ns-rh"><b>나이스에 자동 입력</b><span title=${snap.head}>${snap.head}</span></div>
        ${step(1, '나이스 로그인', 1 - at, at === 1 ? (run.opened ? where + ' 창에서 인증서로 로그인하고 업무포털에서 나이스를 열어 주세요.' : '나이스 창을 여는 중이에요.') : where + ' 창에 나이스가 열려 있어요',
          at === 1 && run.opened ? { wait: true, more: html`<button type="button" class="att-btn-quiet" disabled=${busy} onClick=${show}>나이스 창 보기</button>` } : null)}
        ${step(2, '나이스와 대조', 2 - at, at === 2 ? bar() : run.read + '일 대조함')}
        ${step(3, '입력할 출결 확인', 3 - at, at === 3 ? '창에서 확인해 주세요.' : chosen.length + '일 ' + chosen.reduce((n, d) => n + d.items.length, 0) + '건 입력' + (shut ? ' · ' + shut + '일치 마감' : '') + '하기로 함')}
        ${step(4, snap.close ? '입력하고 마감' : '입력하고 저장', 4 - at, at === 4 ? bar() : '')}
        <div class="ns-foot"><p class="ns-sum ns-dim" role="status">${at === 1 ? '로그인하면 저절로 다음으로 넘어가요.' : at === 4 ? (halting ? '입력하던 날의 저장과 확인까지 마치고 멈춰요.' : '나이스 창은 뒤에 두어도 돼요. 창을 닫으면 멈춰요.') : at === 3 ? '아직 나이스에는 아무것도 입력하지 않았어요.' : '나이스 창은 뒤에 두어도 돼요. 창을 닫으면 멈춰요.'}</p>
          <button type="button" class="att-btn-quiet" title=${at === 4 ? '입력하던 날의 저장과 확인까지 마치고 멈춰요.' : null} disabled=${halting || at === 3 || (at !== 1 && !running)} onClick=${halt}>${halting ? '멈추는 중…' : '멈추기'}</button></div></section>`;
    };
    // The result: the sentence and the list of days that do not fit, as the screen had them. NEIS-RESULT-POPUP-01 (owner
    // 2026-12-18 「자동 입력 버튼 누르고 나서 나오는 결과는 창으로, 팝업 창으로 떠야지」): always a window over the settings, as
    // the list before entering is; [닫기] goes back to the settings.
    const doneDlg = () => {
      const made = run.made, res = run.none ? { tone: made.lines.length ? 'warn' : 'ok', text: (made.done ? '출결 기록 ' + made.done + '건은 이미 나이스에 들어 있어요. ' : '') + (made.lines.length ? '입력할 수 있는 날이 없어요. 아래 날짜는 나이스에서 직접 입력해 주세요.' : '나이스에는 아무것도 저장하지 않았어요.') } : run.result;
      return html`<div class="att-dlg-ov" onClick=${ev => { if (ev.target === ev.currentTarget) back(''); }}><div class="att-dlg ns-wide" role="dialog" aria-modal="true" aria-labelledby="na-done"><h4 id="na-done">${run.none ? '입력할 출결이 없어요' : res.stopped ? '중간에 멈췄어요' : '자동 입력을 마쳤어요'}</h4>
        <p class="ns-dsub" title=${run.snap.span}>${run.snap.span}</p>
        <div class=${'na-note na-' + res.tone} role="alert">${res.text}${made && made.closed ? ' 이미 마감한 날 ' + made.closed + '일은 그대로 두었어요.' : ''}</div>
        ${made && made.lines.length ? html`<div class="ns-lh ns-lh2"><b class="na-warn">${'입력하지 않은 날 ' + made.listedDays + '일'}</b></div>
          <div class="ns-bad ns-bad-done" role="table" aria-label="나이스와 맞지 않는 출결">${made.lines.map(x => html`<div class="ns-b" role="row" key=${x.date + x.n + x.name + (x.who || '')}><span role="cell">${p.label(x.date)}</span><b role="cell" title=${who(x)}>${who(x)}</b><span role="cell" title=${x.tm || '—'}>${x.tm || '—'}</span><span role="cell" class=${x.held ? '' : 'na-warn'} title=${x.text}>${x.text}</span></div>`)}</div>
          <p class="na-foot">위 날짜는 입력하지 않고 남겨 뒀어요. 나이스에 이미 있는 내용은 바꾸지 않아요. 나이스에 직접 입력하거나 Teacher Manager의 기록을 고쳐서 두 곳의 내용이 같아지면, [자동 입력]을 다시 눌렀을 때 목록에서 사라져요.</p>`
          : made ? html`<p class="na-foot">나이스와 맞지 않는 출결이 없어요.</p>` : null}
        <div class="att-ov-foot"><button type="button" class="att-btn-quiet" disabled=${busy} onClick=${show}>나이스 창 보기</button><button type="button" class="att-btn" ref=${focusFirst} onClick=${() => back('')}>닫기</button></div></div></div>`;
    };
    // A job this screen did not start (the window was opened again while one ran): it is shown, and can be stopped.
    const otherCard = () => html`<section class="att-card na-card ns-card ns-run" aria-label="나이스 작업 중"><div class="ns-rh"><b>${job.kind === 'read' ? '나이스와 대조하는 중이에요' : '나이스에 입력하는 중이에요'}</b><span>앞에서 시작한 작업이에요.</span></div>
      ${step(1, job.kind === 'read' ? '나이스와 대조' : '입력하고 저장', 0, bar(), null)}
      <div class="ns-foot"><p class="ns-sum ns-dim" role="status">끝나면 이 화면이 설정으로 돌아가요. 결과는 나이스 창에서 확인해 주세요.</p><button type="button" class="att-btn-quiet" disabled=${halting} onClick=${halt}>${halting ? '멈추는 중…' : '멈추기'}</button></div></section>`;
    useEffect(() => { if (!run && !running) setHalting(false); }, [running, !!run]);

    // ---- the list before anything is entered (always shown once)
    const askDlg = () => {
      const made = run.made, days = run.days, picks = run.picks, sel = days.filter(d => picks[d.date]), ent = sel.filter(d => d.items.length), n = ent.reduce((s, d) => s + d.items.length, 0), shut = sel.filter(d => d.close).length;
      const all = sel.length === days.length, setPicks = next => { if (!sending()) setRun(Object.assign({}, now.current, { picks: next })); };
      const entDays = days.filter(d => d.items.length), only = days.length - entDays.length, closing = run.snap.close, wait = busy || !!run.sending;
      const OPEN = { today: ['저장만 · 오늘', '오늘은 입력하고 저장만 해요.'], left: ['저장만 · 학생 뺌', '학생을 뺀 날은 저장만 해요.'], reason: ['저장만 · 사유 다름', '나이스에 이미 적힌 사유가 Teacher Manager와 다른 날은 저장만 해요.'] };
      const tag = d => (!closing ? null : d.close ? html`<em class="ns-tag">마감</em>` : OPEN[d.open] ? html`<em class="ns-tag ns-tag-open" title=${OPEN[d.open][1]}>${OPEN[d.open][0]}</em>` : null);
      const label = ent.length && shut ? ent.length + '일 ' + n + '건 입력하고 ' + shut + '일치 마감하기' : ent.length ? ent.length + '일 ' + n + '건 입력하기' : shut ? shut + '일치 마감하기' : '입력하기';
      // Every day that is not closed because of a reason: the ones in the list (tag 「저장만 · 사유 다름」) and the ones not offered.
      const loose = made.loose || [];
      return html`<div class="att-dlg-ov" onClick=${ev => { if (ev.target === ev.currentTarget && !wait) quit(); }}><div class=${'att-dlg ns-wide' + (closing ? ' ns-clz' : '')} role="dialog" aria-modal="true" aria-labelledby="na-ask"><h4 id="na-ask">나이스에 입력할 출결을 확인해 주세요</h4>
        <p class="ns-dsub">${closing ? '체크한 날만 하루씩 입력하고 저장해요. 「마감」이라고 적힌 날은 마감까지 해요. 마감한 날은 나이스에서 [마감취소]를 눌러야 다시 고칠 수 있어요.' : '체크한 날만 하루씩 입력하고 [저장]까지 눌러요. 출결마감은 누르지 않아요.'}</p>
        <div class="ns-lh"><label class="na-all"><input type="checkbox" checked=${all} disabled=${wait} ref=${el => { if (el) el.indeterminate = !!sel.length && !all; }} onChange=${() => setPicks(all ? {} : Object.fromEntries(days.map(d => [d.date, true])))} /><b>${[entDays.length ? '입력할 날 ' + entDays.length + '일' : '', only ? '마감만 할 날 ' + only + '일' : ''].filter(Boolean).join(' · ')}</b></label>
          <span class="att-faint" title=${loose.length ? '나이스에 이미 적힌 사유가 Teacher Manager와 다른 날: ' + loose.map(p.label).join(', ') : null}>${[entDays.length ? '출결 ' + entDays.reduce((s, d) => s + d.items.length, 0) + '건' : '', made.closed ? '이미 마감한 날 ' + made.closed + '일은 그대로 둬요' : '', closing && loose.length ? '사유가 다른 날 ' + loose.length + '일은 마감하지 않아요' : ''].filter(Boolean).join(' · ')}</span></div>
        <div class="na-list ns-list">${days.map(d => html`<label class="na-day" key=${d.date}><input type="checkbox" checked=${!!picks[d.date]} disabled=${wait} onChange=${() => setPicks(Object.assign({}, picks, { [d.date]: !picks[d.date] }))} /><span class="na-d">${p.label(d.date)}${tag(d)}</span>
          <span class="na-its">${d.items.length ? d.items.map(x => html`<span class="na-i" key=${x.n + x.name} title=${x.both ? '지각과 조퇴가 함께 있어 ' + x.kind + josaRo(x.kind) + ' 입력해요.' : null}><b>${x.n + '번 ' + x.name}</b><span>${x.cat + x.kind}</span><span>${x.kind === '결석' ? '' : x.marks.map(c => c.replace('교시', '')).join('·')}</span><span>${x.reason || '사유 없음'}</span></span>`)
            : html`<span class="na-i ns-only"><span class="att-faint">${d.why === 'done' ? '출결이 이미 나이스에 들어 있어요. 마감만 해요.' : '출결 기록이 없는 날이에요. 마감만 해요.'}</span></span>`}</span></label>`)}</div>
        ${made.lines.length ? html`<div class="ns-lh ns-lh2"><b class="na-warn">${'입력하지 않을 날 ' + made.listedDays + '일'}</b><span class="att-faint">이 날들의 출결은 하나도 입력하지 않아요. 나이스에서 직접 입력해 주세요.</span></div>
          <div class="ns-bad">${made.lines.map(x => html`<div class="ns-b" key=${x.date + x.n + x.name + (x.who || '')}><span>${p.label(x.date)}</span><b title=${who(x)}>${who(x)}</b><span title=${x.tm || '—'}>${x.tm || '—'}</span><span class=${x.held ? '' : 'na-warn'} title=${x.text}>${x.text}</span></div>`)}</div>` : null}
        <div class="att-ov-foot"><button type="button" class="att-btn-quiet" ref=${focusFirst} disabled=${wait} onClick=${quit}>취소</button><button type="button" class="att-btn" disabled=${wait || !sel.length} onClick=${enter}>${label}</button></div></div></div>`;
    };

    const STATE = { compared: '대조만 함', entered: '입력함', stopped: '중간에 멈춤' };
    const pastDlg = !past ? null : html`<div class="att-dlg-ov" onClick=${ev => { if (ev.target === ev.currentTarget) setPast(null); }}><div class="att-dlg ns-wide" role="dialog" aria-modal="true" aria-labelledby="ns-past-h"><h4 id="ns-past-h">지난 결과</h4>
      ${past.failed ? html`<div class="na-note na-warn" role="alert">지난 결과를 읽지 못했어요.</div>` : null}
      ${!past.list && !past.failed ? html`<p class="ns-dsub">읽는 중…</p>` : past.list && !past.list.length ? html`<p class="ns-dsub">아직 저장된 결과가 없어요.</p>` : null}
      ${past.list && past.list.length ? html`<div class="ns-bad ns-bad-done">${past.list.map(c => html`<button type="button" class="ns-b ns-past" key=${c.id} disabled=${!!c.broken} onClick=${() => showPast(c.id)}><span>${c.id.slice(4, 6) + '/' + c.id.slice(6, 8) + ' ' + c.id.slice(9, 11) + ':' + c.id.slice(11, 13)}</span><b>${c.broken ? '읽을 수 없음' : STATE[c.state] || ''}</b><span title=${c.span || ''}>${c.span || ''}</span><span class=${c.lines ? 'na-warn' : ''}>${c.broken ? '' : c.lines ? '맞지 않는 출결 ' + c.lines + '건' : '맞지 않는 출결 없음'}</span></button>`)}</div>` : null}
      <div class="att-ov-foot"><button type="button" class="att-btn" ref=${focusFirst} onClick=${() => setPast(null)}>닫기</button></div></div></div>`;
    return html`${run && stage !== 'done' ? runCard() : running ? otherCard() : settings()}${kidsDlg}${pastDlg}${stage === 'ask' ? askDlg() : stage === 'done' ? doneDlg() : null}`;
  }
  window.TMNeisAuto = Screen;
})();
