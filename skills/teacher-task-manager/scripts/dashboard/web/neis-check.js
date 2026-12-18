/* NEIS-CHECK-01: does a day of the sheet fit what subject teachers marked in NEIS? Fixed rules, no AI: the same input gives
   the same answer. 2교시 지각 = not there up to 2교시, 2교시 조퇴 = not there from 2교시 on. An empty NEIS cell and 미마감 say
   nothing. A day with a mismatch is only listed; the teacher enters it in NEIS. Nothing is drawn here.
   What NEIS already holds is never changed (owner 2026-12-16 「이미 있는 나이스 내용 절대바꾸면 안돼」): a student whose NEIS row
   has another entry is listed, never overwritten.
   Owner 2026-12-16, the settings of the 나이스 자동 입력 screen (opt of check and month):
   both   'ask' (지각 and 조퇴 on one day are listed, as before) | 'late' | 'early': entered as that one kind, with the
          periods of both and both reasons (「감기, 병원 진료」); 구분 is the chosen record's.
   out    Set of 'n|name' left out by the teacher. They are neither entered nor listed; a day where one of them has
          something to enter or to check is marked left, and such a day is saved only, never closed.
   close  마감까지 하기. Only a day before opt.today is closed: today is entered and saved only.
   empty  출결 기록이 없는 날도 마감하기.
   A day is closed only when everything NEIS holds for the class that day is what TM says: nothing listed, nobody left out,
   and every entry already in NEIS equal to TM's record in 구분+종류, cells and reason. */
(function () {
  'use strict';
  const stem = k => String(k || '').replace(/함$/, '');
  const num = c => String(c).replace('교시', '');
  const periods = a => { const n = a.filter(c => /교시$/.test(c)).map(num), o = a.filter(c => !/교시$/.test(c)); return o.concat(n.length ? [n.join('·') + '교시'] : []).join('·'); };
  // The sheet's rows of one student on one day → official records (several 결과 rows of one 구분 are one record).
  function records(rows) {
    const out = [];
    for (const r of rows) {
      const kind = stem(r.kind), same = kind === '결과' && out.find(x => x.kind === '결과' && x.cat === (r.cat || ''));
      const p = r.period ? [r.period] : [], why = String(r.reason || '').trim();
      if (same) { same.p.push(...p); if (!p.length) same.blank = true; if (why && !same.reasons.includes(why)) same.reasons.push(why); }
      else out.push({ cat: r.cat || '', kind, p, blank: !p.length, reasons: why ? [why] : [] });
    }
    return out;
  }
  // SHEET-NEIS-COL-01: the sheet's rows of one student on one day as one text, whatever their order. An entered item carries
  // it (src), and the sheet's 나이스 column says 「입력」 only while the rows of that student and day still give this text.
  const src = rows => JSON.stringify(records(rows).map(r => JSON.stringify([r.cat, r.kind, r.p.slice().sort(), r.blank, r.reasons.slice().sort()])).sort());
  const say = r => [r.cat + ' ' + r.kind, r.kind === '결석' ? '' : r.p.length ? periods(r.p) : '· 교시 빈칸'].filter(Boolean).join(' ');
  function away(r, cols) {
    if (r.kind === '결석') return cols.slice();
    const at = cols.indexOf(r.p[0]);
    return r.kind === '지각' ? cols.slice(0, at + 1) : r.kind === '조퇴' ? cols.slice(at) : cols.filter(c => r.p.includes(c));
  }
  const ro = w => { const c = String(w).charCodeAt(String(w).length - 1) - 0xAC00; return c >= 0 && c <= 11171 && c % 28 !== 0 && c % 28 !== 8 ? '으로' : '로'; };
  const uniq = a => a.filter((x, i) => a.indexOf(x) === i);
  // recs: records(); row: the student's NEIS row or null; cols: 조회, 1교시 … 종례 of that day ([] = no class).
  // → { state: 'none' | 'done' | 'enter' | 'list', code, text, plan, loose }
  //   done: the homeroom teacher's entry is already in NEIS and says what TM says (구분+종류 and the same cells).
  //   loose (with done): only the reason is written differently. Nothing is listed, but the day is not closed.
  function check(recs, row, cols, opt) {
    const both = (opt && opt.both) || 'ask';
    const list = (code, text) => ({ state: 'list', code, text });
    if (!cols.length) return recs.length ? list('NO_CLASS', '나이스에는 수업이 없는 날') : { state: 'none' };
    if (!row) return recs.length ? list('NO_STUDENT', '나이스에서 이 학생을 찾지 못함') : { state: 'none' };
    const marked = cols.filter(c => row.marks[c]), one = recs.length === 1 ? recs[0] : null, held = row.close || '';
    if (!recs.length) {
      // NEIS-ROWS-01 (owner 2026-12-18 「교과출결은 돼 잇는데 내 tm 앱에서는 입력한게 없다. 이걸 알려줘야해」).
      if (held) return list('NOT_IN_TM', '나이스에만 ' + held + ro(held) + ' 들어 있음');
      return marked.length ? list('NOT_IN_TM', '나이스 ' + periods(marked) + '에 ' + (marked.every(c => /교시$/.test(c)) ? '교과 출결이' : '출결 표시가') + ' 있음') : { state: 'none' };
    }
    if (recs.some(r => !['결석', '지각', '조퇴', '결과'].includes(r.kind) || !['질병', '미인정', '기타', '출석인정'].includes(r.cat))) return list('NO_KIND', 'TM에 구분이나 종류가 없음');
    if (recs.some(r => r.kind !== '결석' && r.blank)) return list('NO_PERIOD', 'TM에 교시가 없어 대조하지 못함');
    const over = [...new Set(recs.flatMap(r => r.kind === '결석' ? [] : r.p).filter(c => !cols.includes(c)))];
    if (over.length) return list('OVER', '그날은 ' + num(cols.filter(c => /교시$/.test(c)).pop() || '0') + '교시까지 있음');
    const all = new Set(recs.flatMap(r => away(r, cols)));
    const late = recs.find(r => r.kind === '지각'), early = recs.find(r => r.kind === '조퇴'), pair = recs.length === 2 && !!late && !!early;
    const reason = uniq(pair ? late.reasons.concat(early.reasons) : recs.flatMap(r => r.reasons)).join(', ');
    if (held) {
      // The homeroom teacher's entry is already in NEIS, and what NEIS holds is never changed. It counts as entered only
      // when it says what TM says: one of TM's 구분+종류 (for 지각 and 조퇴 together, either of the two) and exactly the
      // cells TM's records cover. Anything else is a mismatch for the teacher, and such a day is never closed.
      const fits = pair ? held === late.cat + '지각' || held === early.cat + '조퇴' : recs.some(r => held === r.cat + r.kind);
      if (!fits) return list('OTHER_ENTRY', '나이스에는 이미 ' + held + ro(held) + ' 들어 있음');
      if (marked.length !== all.size || marked.some(c => !all.has(c))) return list('OTHER_MARKS', '나이스에는 ' + (marked.length ? periods(marked) + '로' : '교시 표시 없이') + ' 들어 있음');
      return { state: 'done', loose: String(row.reason || '').trim() !== reason };
    }
    const extra = marked.filter(c => !all.has(c));
    if (extra.length) return list('EXTRA', '나이스에는 ' + periods(extra) + '에도 출결 표시가 있음');
    const o = marked.filter(c => row.marks[c] !== '/');
    if (o.length && o.length < marked.length) return list('MIXED', '나이스 ' + periods(marked) + '에 결석(/)과 출석인정(Ø)이 섞임');
    if (o.length && !recs.every(r => r.cat === '출석인정')) return list('EXCUSED', '나이스 ' + periods(o) + '는 출석인정(Ø)');
    if (!one) {
      // 지각 and 조퇴 on one day, and nothing else: NEIS takes one kind. Which one is the teacher's setting, never a guess.
      // The setting picks the 종류 only: two different 구분 are never put under one, and a day without a period between
      // the two (the student was never there) is not a 지각 or a 조퇴.
      if (!pair) return list('TWO', '나이스에는 하나로 정해서 마감해야 함');
      if (both !== 'late' && both !== 'early') return list('BOTH', '지각과 조퇴가 함께 있음');
      if (late.cat !== early.cat) return list('BOTH_CAT', '지각(' + late.cat + ')과 조퇴(' + early.cat + ')의 구분이 다름');
      if (cols.indexOf(late.p[0]) + 1 >= cols.indexOf(early.p[0])) return list('BOTH_NONE', '지각과 조퇴 사이에 출석한 교시가 없음');
      const as = both === 'late' ? late : early;
      return { state: 'enter', plan: { cat: as.cat, kind: as.kind, reason, marks: cols.filter(c => all.has(c)), both: true } };
    }
    return { state: 'enter', plan: { cat: one.cat, kind: one.kind, reason, marks: cols.filter(c => all.has(c)) } };
  }
  // month: the sheet's live rows of the asked days [{ date, n, name, cat, kind, period, reason }]; days: neis_auto's answer.
  // → lines (what is only listed), enter (days to enter: { date, sig, items, left, close, open }), shut (days with nothing
  //   to enter that can be closed: { date, sig, items: [], close: true, why: 'done' | 'empty' }), done, closed, listedDays,
  //   loose (days before today that are not closed only because a reason in NEIS is written differently)
  //   open says why a day to enter is saved only when closing was asked: 'today' | 'left' | 'reason' ('' = it is closed).
  // NEIS-ROWS-01 (owner 2026-12-18): opt.students, the class's 재적 roster [{ n, name }]. On a day with a class, a student of the
  // roster who is not in the NEIS table is listed (NO_STUDENT) whether TM has a record or not, and a NEIS row whose 번호 or
  // 성명 was not read but that holds something is listed (NO_NAME): nobody is passed over without a line. On a day with a
  // line, every other student with a record is listed too, so the teacher sees the whole day: a record NEIS already holds
  // as TM says is not listed (owner 2026-12-18 「이건 다 빼버려. 이건 큰 의미가 없어」); a record TM has and NEIS does not have yet
  // is (held, 「나이스에 아직 입력되지 않음」; on 11/5 such a 지각 had read 「나이스와 맞음」). Such a day is still not entered.
  // ROSTER-LEFT-DATE-01 (owner 2026-12-18): opt.roster, every student [{ n, name, status, statusDate }], replaces opt.students
  // when given. A student who left (전출, 자퇴(퇴학)) on statusDate was in the class on the days before it; one without a date
  // is not in the roster on any day (as before).
  const onRoll = (roster, date) => roster.filter(s => !s.status || s.status === '재적' || (!!s.statusDate && s.statusDate > date));
  function month(rows, days, opt) {
    opt = opt || {};
    const out = opt.out || new Set(), lines = [], enter = [], shut = [], loose = []; let done = 0, closed = 0;
    for (const d of days) {
      const mine = rows.filter(r => r.date === d.date), keys = new Map(), table = d.cols.length > 0 && d.rows.length > 0;
      const add = (n, name) => { const k = n + '|' + name; if (!keys.has(k)) keys.set(k, { n: String(n), name }); };
      mine.forEach(r => add(r.n, r.name)); d.rows.forEach(r => { if (r.n && r.name) add(r.n, r.name); });
      if (table) (opt.roster ? onRoll(opt.roster, d.date) : opt.students || []).forEach(s => add(s.n, s.name));
      if (d.closed) { closed += 1; continue; }
      const items = [], listed = [], fit = []; let left = false, differs = false, had = 0;
      for (const [k, s] of keys) {
        const own = mine.filter(r => String(r.n) === s.n && r.name === s.name), recs = records(own);
        const row = d.rows.find(r => r.n === s.n && r.name === s.name) || null;
        const res = row || !table ? check(recs, row, d.cols, opt) : { state: 'list', code: 'NO_STUDENT', text: '나이스 출결 표에서 이 학생을 찾지 못함' };
        // A student left out: nothing of theirs is entered, listed or counted. A day where they have a record in TM or
        // anything in NEIS was not looked at as a whole, so it is never closed.
        if (out.has(k)) { if (recs.length || res.state !== 'none') left = true; continue; }
        const tm = recs.map(say).join(' + ') || '입력한 기록 없음';
        if (res.state === 'list') listed.push({ date: d.date, n: s.n, name: s.name, tm, code: res.code, text: res.text });
        else if (res.state === 'enter') { items.push(Object.assign({ n: s.n, name: s.name, src: src(own) }, res.plan)); fit.push({ date: d.date, n: s.n, name: s.name, tm, code: 'HELD', text: '나이스에 아직 입력되지 않음', held: true }); }
        // A record NEIS already holds as TM says is not listed (owner 2026-12-18 「나이스와 맞음 … 이건 다 빼버려」).
        else if (res.state === 'done') { done += 1; had += 1; if (res.loose) differs = true; }
      }
      d.rows.filter(r => !(r.n && r.name) && (r.close || r.reason || Object.values(r.marks || {}).some(Boolean)))
        .forEach(r => listed.push({ date: d.date, n: '', name: '', who: r.row + '행', tm: '', code: 'NO_NAME', text: '나이스 출결 표 ' + r.row + '행의 번호나 이름을 읽지 못함' }));
      listed.sort((a, b) => a.n - b.n); items.sort((a, b) => a.n - b.n);
      // 마감: a day before today, with a class that day, nothing listed, nobody left out, and NEIS saying what TM says.
      const past = !!opt.close && !!opt.today && d.date < opt.today && d.cols.length > 0, can = past && !left && !differs;
      const open = !opt.close || can ? '' : !(opt.today && d.date < opt.today) ? 'today' : left ? 'left' : differs ? 'reason' : '';
      if (listed.length) lines.push(...listed.concat(fit).sort((a, b) => a.n - b.n));
      else if (items.length) enter.push({ date: d.date, sig: d.sig, items, left, close: can, open });
      else if (can && (had || opt.empty)) shut.push({ date: d.date, sig: d.sig, items: [], left: false, close: true, open: '', why: had ? 'done' : 'empty' });
      if (!listed.length && past && !left && differs) loose.push(d.date);
    }
    return { lines, enter, shut, done, closed, loose, listedDays: new Set(lines.map(x => x.date)).size, wrong: lines.filter(x => !x.fit && !x.held).length };
  }
  const api = { records, check, month, say, src };
  if (typeof window !== 'undefined') window.TMNeisCheck = api; else globalThis.TMNeisCheck = api;
})();
