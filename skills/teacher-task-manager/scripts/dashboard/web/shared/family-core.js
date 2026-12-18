/* PARENT-NOTICE-04 (FAMILY-NOTICE-01): what a 학부모 알림장 is made of and what goes out, without a screen. The PC's tool
   window (family.js) and the teacher phone app (public/teacher/family-view.js, copied there by scripts/sync_phone_shared.py)
   both build their items and the body of family-notices/send with this one file, so a 알림장 composed on a phone is the
   알림장 the PC would compose from the same sources (PHONE-PC-SAME-01). Nothing here draws, reads or sends.
     noteItem(note)    one Brity 쪽지 (shared/notice-card.js ncItemsOf items, names marked by ncMarkNames) as an item,
                       cut into lines by the 알림장's own ncItems, with the lines its ncTeacher says are the teachers' own
                       folded (NOTICE-SAME-01)
     sentTitle, sentSummary   what an item is called for one reader, and its one line: the headline's, only when it names
                       nobody and nothing of the note is kept from that reader
     remindedOn(rows, day), remindItem(D, got)   출결 서류 독려, one line a student with the dates joined and the attendance
                       rows it is about, without the rows a reader was already reminded of that day
     textItem(...)     what the teacher wrote, or the AI wrote for them, with the readers it is for
     audienceOf(...)   the readers a typed text starts with, read from the teacher's own words
     merge(fresh, saved)   what the teacher already did to the draft, kept where the source still says the same thing;
                       a draft without `v: DRAFT_V` is one of an older app
     keep(saved, items)    what the draft holds of notes that could not be read just now
     statusOf(body, year, keys)   a note-status answer, or null when it does not answer what was asked
     units(S)          the parts that can go out by themselves: a note's part for the class, one student's line of it, one
                       student's 독려, one text; with who still has to get it and who already did
     plan(S, go)       the body of family-notices/send: what goes to whom now, and its counts */
(function () {
  'use strict';
  const T = { OWN: '선생님 글', REMIND_TITLE: '출결 서류 독려', NOTE_TITLE: '안내' };
  const ROLES = ['student', 'guardian'];
  const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
  // The server's limits (family-notices.js MAX_ITEMS, MAX_BLOCKS, MAX_BYTES, MAX_RUN, ITEM_ROWS_MAX, SEND_ROWS_MAX, and
  // a table's 60 rows and 12 columns), the writer it takes a send from, and the shape of the draft this file writes.
  const LIMIT_ITEMS = 400, LIMIT_BLOCKS = 1500, LIMIT_BYTES = 300 * 1024, LIMIT_RUN = 2000, LIMIT_ITEM_ROWS = 300, LIMIT_ROWS = 400, TABLE_ROWS = 60, TABLE_COLS = 12;
  const WRITER = 2, DRAFT_V = 2;

  const today = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  const dayLabel = key => { const d = new Date(key + 'T00:00:00Z'); return (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일(' + WEEK[d.getUTCDay()] + ')'; };
  const stamp = iso => { const d = new Date(new Date(iso).getTime() + 9 * 3600000); return isNaN(d) ? '' : (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일 ' + String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); };
  const dayOf = iso => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t + 9 * 3600000).toISOString().slice(0, 10) : ''; };
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'fn-' + Date.now() + '-' + Math.random().toString(16).slice(2));
  const plain = runs => (runs || []).map(r => r.t).join('');
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  /* ---------- runs: marks on a line ---------- */
  const markOf = r => (r.b ? 'b' : '') + (r.u ? 'u' : '') + (r.c || '');
  function tidy(runs) {
    const out = [];
    runs.forEach(r => {
      if (!r.t) return;
      const last = out[out.length - 1];
      if (last && markOf(last) === markOf(r)) last.t += r.t; else out.push({ t: r.t, ...(r.b ? { b: true } : {}), ...(r.u ? { u: true } : {}), ...(r.c ? { c: r.c } : {}) });
    });
    return out;
  }
  // Applies `change` to the letters from a to b.
  function markRange(runs, a, b, change) {
    const out = [];
    let at = 0;
    runs.forEach(r => {
      const end = at + r.t.length, lo = Math.max(a, at), hi = Math.min(b, end);
      if (hi <= lo) out.push(r);
      else {
        if (lo > at) out.push({ ...r, t: r.t.slice(0, lo - at) });
        out.push(change({ ...r, t: r.t.slice(lo - at, hi - at) }));
        if (hi < end) out.push({ ...r, t: r.t.slice(hi - at) });
      }
      at = end;
    });
    return tidy(out);
  }
  const allHave = (runs, a, b, key) => { let at = 0, yes = true; runs.forEach(r => { const end = at + r.t.length; if (Math.min(b, end) > Math.max(a, at) && !r[key]) yes = false; at = end; }); return yes; };
  const fromCard = runs => tidy((runs || []).map(r => (r.m === 'd' ? { t: r.t, b: true, u: true, c: 'red' } : r.m === 'k' ? { t: r.t, b: true, c: 'blue' } : { t: r.t })));

  /* ---------- what the sources say ---------- */
  // A table as the app draws it: rows of cells. sid: only what is that student's (notice-card.js ncTableNames): of lists side
  // by side only the one with their rows, of a list only their rows, of names in a header row only their columns. Nothing is
  // dropped for size: more columns than the app draws are told in the last one.
  function tableRows(t, sid) {
    const nm = t.nm || {}, grid = (sid && nm.grid) || t, cells = Array.isArray(grid.cells) ? grid.cells : [], mine = who => !sid || NC().ncIsFor(who, sid);
    const text = c => (Array.isArray(c.lines) ? c.lines.join(' ') : '');
    if ((t.list && grid === t) || !(grid.rows > 0 && grid.cols > 0)) return cells.map(c => [text(c)]);
    const rows = Array.from({ length: grid.rows }, () => Array.from({ length: grid.cols }, () => ''));
    cells.forEach(c => { if (rows[c.r] && rows[c.r][c.c] !== undefined) rows[c.r][c.c] = text(c); });
    const whole = { cols: rows[0].map((_, c) => c), rows: [], top: 0 }, lists = (sid && nm.parts) || [whole], own = lists.length > 1 ? lists.filter(x => x.rows.some(who => who.named && who.ids.has(sid))) : lists;
    // A title over several lists is said over each of them.
    const cell = (x, r) => (c, i) => rows[r][c] || (x.top > r && !i && lists.length > 1 ? rows[r].slice(0, c).filter(Boolean).pop() || '' : '');
    const out = own.flatMap(x => rows.map((_, r) => r).filter(r => mine(x.rows[r])).map(r => x.cols.filter(c => mine(nm.cols && nm.cols[c])).map(cell(x, r))));
    // (A table without a shape stays one cell a row.)
    if (t.list) return out.flat().filter(Boolean).map(said => [said]);
    return (sid ? out.filter(cols => cols.some(Boolean)) : out).map(cols => (cols.length > TABLE_COLS ? [...cols.slice(0, TABLE_COLS - 1), cols.slice(TABLE_COLS - 1).filter(Boolean).join(' · ')] : cols));
  }
  // NOTICE-SAME-01 (owner 2026-12-15 「구글 챗에서 보내는 학생 학부모 알림장이 그냥 그대로 안내장 … 으로 가면 되는 건데, 왜 이게
  // 두 개가 다르냐」, 「제목 자체는 전혀 학부모한테 안내할 거리가 안 되잖아」): a Brity 쪽지 in the 안내장 is what the Google Chat
  // 알림장 picture shows of it. The pieces of every item are made by the 알림장's own ncItems (shared/notice-card.js: a task's
  // deadline line, its steps with ①②③, lines, tables, in that order), the item's title is the headline's kind (the 알림장's
  // headline box, NOTICE-HEAD-02) and its summary the headline's gist. The note's own subject (note.title: what the sender
  // wrote to teachers) is never used. A line the 알림장 folds (ncTeacher, 「선생님에게 쓴 줄」) starts folded here too: it is
  // not sent until the teacher puts it in (owner 2026-12-15 「당연히 접어두기고」).
  const everyone = lines => [...new Set(lines.flatMap(l => l.sids || []))];
  let card = null;
  const NC = () => card || (card = window.TMNoticeCard.make({}));
  function noteItem(note) {
    const nc = NC(), lines = [];
    let n = 0;
    // A line about several students is a line of its own for each of them: each can be taken out, edited and sent by itself.
    // make(sid): what the line says to that student ('' = to the class, or all of it for the teacher when it is held); an
    // under-line or a table row about somebody else is not in it. copies: who gets one ('' = the class).
    // to: the one reader the note marked the line for (학생 or 학부모); without it both read it.
    const copiesOf = nm => (nm.named && !nc.ncHeld(nm) ? [...nm.ids.keys()] : ['']);
    const add = (x, nm, make, teacher, copies) => {
      const odd = nc.ncHeld(nm), id = 'l' + n++, to = { '학생': 'student', '학부모': 'guardian' }[x.to];
      (copies || copiesOf(nm)).forEach(sid => make(sid).forEach((made, i) => lines.push({ id: id + (sid ? ':' + sid : '') + (i ? '.' + i : ''), ...made, orig: made.k === 'table' ? made.rows.map(r => r.join(' | ')).join('\n') : plain(made.runs), teacher, out: teacher, odd, ...(to ? { to } : {}), ...(nm.cut ? { cut: true } : {}), sids: sid ? [sid] : [] })));
    };
    // One sentence as the 알림장 draws it (ncLine): the small heading, the marked words, the file it was read from.
    const runsOf = (line, lead) => tidy([...(lead ? [{ t: lead }] : []), ...(line.head ? [{ t: line.head + ' ', b: true }] : []), ...fromCard(line.runs), ...(line.file ? [{ t: ' 첨부 · ' + line.file, c: 'sub' }] : [])]);
    const noteOf = under => ({ runs: under.warn ? tidy([{ t: '주의 ', b: true, c: 'red' }, ...runsOf(under, '')]) : runsOf(under, '') }), under = line => (line.notes || []).flatMap(one => [one, ...under(one)]);
    // An under-line is drawn with its line for the readers both are for: under a line for the class, the students it names
    // get the line with it and the class gets it without. One for somebody else, or for nobody, is a line of its own, as
    // are those of a line nobody gets.
    const stays = (line, one) => !nc.ncHeld(line.nm) && !nc.ncHeld(one.nm) && (!line.nm.named || [...one.nm.ids.keys()].every(sid => line.nm.ids.has(sid)));
    const readersOf = line => (line.nm.named ? copiesOf(line.nm) : ['', ...new Set(under(line).filter(one => one.nm.named && stays(line, one)).flatMap(one => [...one.nm.ids.keys()]))]);
    const addLine = (x, line, mark, teacher) => {
      const own = under(line), notes = own.filter(one => stays(line, one));
      add(x, line.nm, sid => [{ k: 'line', runs: runsOf(line, mark ? mark + ' ' : ''), notes: notes.filter(one => (sid ? nc.ncIsFor(one.nm, sid) : !one.nm.named)).map(noteOf).filter(one => one.runs.length) }], teacher, readersOf(line));
      own.filter(one => !notes.includes(one)).forEach(one => add(x, one.nm, () => [{ k: 'line', runs: noteOf(one).runs, notes: [] }], teacher));
    };
    const tableOf = t => sid => { const rows = tableRows(t, sid), out = []; for (let at = 0; at < rows.length; at += TABLE_ROWS) out.push({ k: 'table', rows: rows.slice(at, at + TABLE_ROWS) }); return out; };
    note.items.forEach(x => {
      // A heading that names students is theirs alone.
      if (x.k === 'sec') { const odd = nc.ncHeld(x.nm); lines.push({ id: 'l' + n++, k: 'sec', t: x.text, orig: x.text, sids: odd ? [] : [...x.nm.ids.keys()], ...(odd ? { odd } : {}) }); return; }
      nc.ncSplit(x).forEach((part, teacher) => { if (part) nc.ncItems({ key: '', headline: null, items: [] }, [part]).forEach(it => {
        // The deadline of a task goes with its steps and tables, to everybody who gets one of them.
        if (it.kind === 'due') { const whose = [...new Set([...part.steps.filter(line => !nc.ncHeld(line.nm)).flatMap(readersOf), ...part.tables.filter(t => !nc.ncHeld(t.nm)).flatMap(t => copiesOf(t.nm))])]; add(x, x.dueNm, () => [{ k: 'line', due: true, runs: [it.plain ? { t: it.due } : { t: it.due, b: true, u: true, c: 'red' }], notes: [] }], !!teacher, !x.dueNm.named && whose.length ? whose : null); }
        if (it.kind === 'line') addLine(x, it.line, it.no && it.no !== nc.NC_DOT ? it.no : '', !!teacher);
        if (it.kind === 'table') it.tables.forEach(t => add(x, t.nm, tableOf(t), !!teacher));
      }); });
    });
    const quiet = !lines.some(l => l.k !== 'sec' && !l.odd && !l.teacher), broken = note.broken > 0, head = note.headline && !note.headNamed && !broken ? note.headline : null;
    // title: what the note is called in the teacher's own lists. plainTitle: there is no headline to go out under (none, or
    // one that names somebody), so what goes out is titled by what goes out (sentTitle).
    // broken: a piece of the note could not be read (R2-03). What was lost may be the line its headline speaks of or that
    // names somebody, so the headline is not used and nothing of the note is chosen until the teacher does.
    // person: the note names or points at a student somewhere (owner's notes 2026-12-16). Those students' own parts are
    // chosen as ever; the class part waits until the teacher has looked.
    return { id: 'note:' + note.serverKey, src: 'note', noteKey: note.serverKey, title: nc.ncName(note), ...(head ? {} : { plainTitle: true }), summary: head ? head.gist : '', lines, quiet, checked: !quiet && !broken && !note.person, ...(note.person ? { person: true } : {}),
      ...(broken ? { broken: true, off: everyone(lines) } : {}) };
  }
  // The headline tells of the whole note (「수학여행비 미납 안내」 over a note whose first line is for everyone). It goes out only
  // to readers nothing of the note is kept from: no line (or row of a table) about another student, with a name that is nobody's, for the other
  // reader, for a class that does not get its part, or that the teacher took out or rewrote. The teachers' own lines
  // alone, folded from the start, do not count.
  const keptFrom = (item, sid, roles) => item.lines.some(l => l.odd || l.cut || ((l.sids || []).length > 0 ? !(sid && l.sids.includes(sid)) : !!sid && !item.checked && l.k !== 'sec' && !l.teacher) || (l.k !== 'sec' && ((l.to && roles.some(role => role !== l.to)) || (l.out && !l.teacher) || (l.k === 'line' && l.edited && plain(l.runs) !== l.orig))));
  // The title an item goes out under (role: the one reader, '' = both). Without a headline for them it is the first line
  // these readers get (a line the teacher took out, or one for a single student, never becomes a title the others read); a
  // deadline alone is one only when nothing else is there.
  function sentTitle(item, sid, role) {
    if (item.aud) return item.title;
    if (item.src === 'ai' || item.src === 'own') return T.OWN;
    if (item.src !== 'note' || (!item.plainTitle && !keptFrom(item, sid, role ? [role] : ROLES))) return item.title;
    const mine = item.lines.filter(l => l.k === 'line' && goes(l) && (!role || !l.to || l.to === role) && (sid ? (l.sids || []).includes(sid) : !(l.sids || []).length)), first = mine.find(l => !l.due) || mine[0];
    return (first && NC().ncCut(plain(first.runs))) || T.NOTE_TITLE;
  }
  // Its one line, for the class copy alone. '' = the app shows the first line instead.
  const sentSummary = (item, sid, roles) => (sid || !item.summary || item.aud || keptFrom(item, '', roles || ROLES) ? '' : item.summary.slice(0, 190));
  // Who was already reminded on `day` (Korean time), row by row and reader by reader: Map(row id -> { student: iso, guardian: iso }).
  // The row's own log says it ({ at, roles }); an entry without roles went to both, an old Google Chat 독려 to the student.
  function remindedOn(rows, day) {
    return new Map(rows.map(r => {
      const rem = r.reminder || {}, log = (Array.isArray(rem.log) ? rem.log : []).filter(x => x && dayOf(x.at) === day), got = {};
      log.forEach(x => ROLES.forEach(role => { if ((!Array.isArray(x.roles) || x.roles.includes(role)) && (!got[role] || x.at > got[role])) got[role] = x.at; }));
      if (!log.length && rem.state === '보냄' && dayOf(rem.lastSentAt || rem.sentAt) === day) got.student = rem.lastSentAt || rem.sentAt;
      return [r.id, got];
    }));
  }
  // 출결 서류 독려: one sentence a student with the dates joined (owner 2026-12-16). Only the papers that are missing are
  // named; days that miss different papers are said one after the other. rowIds: the attendance rows it is about, which
  // the server counts the 독려 on, and rowVersions as they were read (a row changed since then refuses the send).
  // got (remindedOn): a date already said today is not said again to that reader; when the student and the parent need
  // different dates, each has a line of their own (`to`). With nothing left for either, the line stays to show 「보냄」.
  const PAPER = r => [r.reportStatus === '미제출' ? '신고서' : '', r.attachmentStatus === '미제출' ? '첨부서류' : ''].filter(Boolean).join('와 ');
  const isDay = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
  function remindItem(D, got) {
    const byId = new Map(D.students.map(s => [s.id, s])), mine = new Map(), idsOf = list => list.map(r => r.id);
    D.attendance.filter(r => !r.deletedAt && byId.has(r.studentId) && isDay(r.date) && (r.reportStatus === '미제출' || r.attachmentStatus === '미제출'))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)) || (String(a.id) < String(b.id) ? -1 : 1))
      .forEach(r => { if (!mine.has(r.studentId)) mine.set(r.studentId, []); mine.get(r.studentId).push(r); });
    const lines = [...mine.keys()].sort((a, b) => byId.get(a).n - byId.get(b).n).flatMap(sid => {
      const all = mine.get(sid), [forS, forG] = ROLES.map(role => all.filter(r => !((got && got.get(r.id)) || {})[role]));
      const sets = forS.length && forG.length && !same(idsOf(forS), idsOf(forG)) ? [['student', forS], ['guardian', forG]] : [['', forS.length ? forS : forG.length ? forG : all]];
      return sets.map(([to, list]) => {
        const papers = [];
        list.forEach(r => { const what = PAPER(r), day = dayLabel(r.date).replace(/\(.\)$/, ''), last = papers.find(x => x.what === what); if (!last) papers.push({ what, days: [day] }); else if (!last.days.includes(day)) last.days.push(day); });
        // The days stand out as a deadline of a note does.
        const said = papers.flatMap((x, i) => [{ t: x.days.join('·'), b: true, u: true, c: 'red' }, { t: ' 출결 ' + x.what + (i < papers.length - 1 ? ', ' : '') }]);
        const runs = tidy([{ t: byId.get(sid).name + ' 학생, ' }, ...said, { t: '가 아직 제출되지 않았어요. 담임 선생님께 내 주세요.' }]);
        return { id: 'r:' + sid + (to ? ':' + to : ''), k: 'line', runs, notes: [], orig: plain(runs), teacher: false, out: false, sids: [sid], odd: false, ...(to ? { to } : {}), rowIds: idsOf(list), rowVersions: Object.fromEntries(list.map(r => [r.id, Number.isInteger(r.version) ? r.version : 0])) };
      });
    });
    return lines.length ? { id: 'remind', src: 'remind', title: T.REMIND_TITLE, summary: '', lines, quiet: false, checked: true } : null;
  }

  /* ---------- the teacher's own texts ---------- */
  // aud: who reads the text. ids null = the whole class, else the picked students; student / guardian = which of the two
  // apps gets it (at least one). ask = the students the words could mean when they cannot be told apart: until the teacher
  // chooses, the text has no readers and cannot be ticked (PARENT-NOTICE-04).
  // audienceOf reads the teacher's own words, never the AI's sentence: full names as a Brity note is read for them
  // (notice-card.js ncMentions: 「김 민 준 학부모님께」 too; letters that only may be a name are asked about) and given names of
  // two letters or more (「정하은」, 「하은이」) of exactly one student. Two students of one name are told apart by a number only
  // when it is written with 번 (「14번 박지호」): the 14 of 「12/14 박지호」 is a day. 「엄마한테」, 「아빠한테」, 「학부모님께」 keep it to the
  // parents, unless the words name the students as well (「학생과 학부모님께」).
  // Words for somebody who is nobody's here (「이도현 학부모님께만」, 「미납 학부모님께만」) never mean the whole class: the text then
  // starts with nobody chosen (ask: ['-']).
  const TAILS = ['에게', '한테', '학생', '이랑', '하고', '으로', '보고', '은', '는', '이', '가', '을', '를', '의', '와', '과', '도', '만', '께', '랑', '군', '양', '님', '씨', '에', '로', '야', '아', '네'];
  const hangul = c => !!c && c >= '가' && c <= '힣';
  const PARENTS = /(엄마|아빠|어머니|아버지|어머님|아버님|부모님|학부모님|학부모|보호자)(?:들)?\s?(?:한테|에게|께)/;
  const BOTH = /(학생|아이)(?:들)?\s?(?:과|와|하고|이랑|랑|,|·|및)\s?(?:엄마|아빠|부모|학부모|보호자)|(?:부모님?|학부모님?|보호자)(?:들)?\s?(?:과|와|하고|이랑|랑|,|·|및)\s?(?:학생|아이)/;
  const FAMILY = '(?:학생|학부모|부모|보호자|어머니|아버지|어머님|아버님|엄마|아빠|가정)(?:님)?(?:들)?', TO_THEM = '\\s?(?:에게|께|한테)';
  // Somebody before 「학부모님께만」: a name (its letters may stand apart), or the ones something is the matter with.
  const ONLY_THEM = new RegExp('(?:^|[^가-힣])([가-힣](?:[ \\t]*[가-힣]){1,3}?)\\s*(?:(?:학생|군|양)(?:의)?\\s*)?' + FAMILY + TO_THEM + '\\s?만', 'g'), ONLY_SOME = new RegExp('(?:미납|미제출|해당|대상|신청|희망|참가|불참|결석|지각|조퇴)[가-힣]{0,3}\\s*' + FAMILY + TO_THEM + '\\s?만');
  const TO_ONE = new RegExp('(?:^|[^가-힣])([가-힣]{3})\\s*(?:(?:학생|군|양)(?:의)?\\s*)?' + FAMILY + TO_THEM, 'g'), NO_PERSON = /(?:생|자|주|날|번|문|반|급|년|회|때|시|후|전|중|들|분|실|장|님|한|된|할|는|를|을|에|서|고|지)$/;
  function audienceOf(text, students) {
    const nc = NC(), said = String(text || '').normalize('NFC'), picked = new Set(), ask = new Set(), taken = [];
    const free = (at, end) => !taken.some(([a, b]) => at < b && end > a);
    const each = (name, whole, found) => {
      for (let at = said.indexOf(name); at >= 0; at = said.indexOf(name, at + 1)) {
        const end = at + name.length, before = said.slice(Math.max(0, at - 8), at), rest = said.slice(end);
        if (!free(at, end)) continue;
        if (whole && hangul(before.slice(-1)) && !/\d\s*번$/.test(before)) continue;
        if (whole && hangul(rest[0]) && !TAILS.some(t => rest.startsWith(t))) continue;
        found(at, end, before, rest);
      }
    };
    const group = (list, key) => { const out = new Map(); list.forEach(s => { const k = key(s); if (!k) return; if (!out.has(k)) out.set(k, []); out.get(k).push(s); }); return out; };
    const byName = group(students, s => String(s.name || '').normalize('NFC').replace(/\s/g, ''));
    nc.ncMentions(said, nc.ncNames([...byName.keys()]), TAILS).forEach(({ name, at, end, before, sure }) => {
      taken.push([at, end]);
      const same = byName.get(name), number = /(\d{1,2})\s*번\s*$/.exec(before), one = !sure ? null : same.length === 1 ? same[0] : number ? same.find(s => s.n === Number(number[1])) : null;
      if (one) picked.add(one.id); else same.forEach(s => ask.add(s.id));
    });
    group(students, s => nc.ncGiven(s.name)).forEach((same, name) => each(name, true, (at, end, before, rest) => {
      if (/^\s*(?:반|학교|학급|학년)/.test(rest) || (nc.NC_EVERYDAY.has(name) && !nc.ncIsGiven(name, rest))) return;
      taken.push([at, end]);
      if (same.length === 1) picked.add(same[0].id); else if (!same.some(s => picked.has(s.id))) same.forEach(s => ask.add(s.id));
    }));
    const parents = PARENTS.test(said) && !BOTH.test(said);
    if (!picked.size && !ask.size && (ONLY_SOME.test(said) || [...said.matchAll(ONLY_THEM)].some(m => nc.ncNameLike(m[1])) || [...said.matchAll(TO_ONE)].some(m => nc.ncNameLike(m[1]) && !NO_PERSON.test(m[1])))) ask.add('-');
    return { ids: picked.size ? students.filter(s => picked.has(s.id)).map(s => s.id) : null, ask: [...ask], student: !parents, guardian: true };
  }
  // src: 'own' (as the teacher typed it) or 'ai' (the AI's lines). `typed` keeps the teacher's own words with it.
  function textItem(src, typed, texts, aud) {
    const said = texts.map(t => String(t).replace(/\s+/g, ' ').trim()).filter(Boolean), at = new Date().toISOString();
    if (!said.length) return null;
    return { id: 't_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), src, title: titleOf(said[0]), typed, at, checked: !aud.ask.length, quiet: false, aud, sent: {},
      lines: said.map((t, i) => ({ id: 'l' + i, k: 'line', runs: [{ t }], notes: [], orig: t, teacher: false, out: false, sids: [], odd: false })) };
  }
  const titleOf = text => { const said = String(text || '').replace(/\s+/g, ' ').trim(); return said.length > 190 ? said.slice(0, 189) + '…' : said; };
  // The title of a text is its first line that goes out, also after the teacher changed it.
  const textTitle = item => { const first = item.lines.find(goes); return (first && titleOf(plain(first.runs))) || item.title; };
  // What the teacher already did to the draft is kept where the source still says the same thing. A draft of an older app
  // (no `v`) cut notes and 독려 into other lines: a note or a 독려 that had anything unticked or taken out there starts
  // unticked as a whole, the parts of single students too, and the teacher looks again (nothing kept back comes back by
  // itself). So does a 독려 whose words were changed: those sentences are gone. A note that can be read in part only now
  // starts unticked too, whatever was chosen while it was whole, and one that became whole again starts as any note. So
  // does the class part of one that names a student now, or no longer.
  function merge(fresh, saved) {
    const list = (saved && saved.items) || [], old = new Map(list.map(item => [item.id, item]));
    const items = fresh.map(item => {
      const was = old.get(item.id);
      if (!was) return item;
      const older = saved.v !== DRAFT_V || was.older === true, had = Array.isArray(was.lines) ? was.lines : [], lines = new Map(had.map(l => [l.id, l]));
      const wasOf = l => lines.get(l.id) || (older ? lines.get(String(l.id).split(':')[0]) : undefined), reworded = l => Array.isArray(l.runs) && plain(l.runs) !== l.orig;
      const back = older && ((was.checked === false && was.quiet !== true && !was.sentDay) || was.sentDay === today() || had.some(l => (l.out === true && l.teacher !== true) || (item.src === 'remind' && reworded(l))));
      const turned = !!item.broken !== (was.broken === true), anew = turned || !!item.person !== (was.person === true);
      const off = back ? everyone(item.lines) : turned ? item.off || [] : Array.isArray(was.off) ? was.off : [];
      return { ...item, checked: back ? false : typeof was.checked === 'boolean' && !anew && !(older && (was.quiet === true || was.sentDay)) ? was.checked : item.checked, off,
        lines: item.lines.map(l => { const w = wasOf(l); return w && w.orig === l.orig && l.k !== 'sec' ? { ...l, out: typeof w.out === 'boolean' ? w.out : l.out, ...(l.k === 'line' && Array.isArray(w.runs) && (w.edited || !same(w.runs, l.runs)) ? { runs: w.runs, edited: true } : {}) } : l; }) };
    });
    return [...items, ...list.filter(item => item.src === 'ai' || item.src === 'own')];
  }
  // What the draft holds of notes that are not among `items` because not every note could be read just now: it goes back
  // into the draft as it is.
  const keep = (saved, items) => { const known = new Set(items.map(item => item.id)); return ((saved && saved.items) || []).filter(item => String(item.id).startsWith('note:') && !known.has(item.id)).map(item => (saved.v === DRAFT_V ? item : { ...item, older: true })); };
  // The draft keeps only what the teacher did: the sources are read again every time, so a 쪽지's text is never copied
  // into the draft file. The teacher's own texts are kept whole.
  const slim = items => items.map(item => (item.src === 'ai' || item.src === 'own' ? item : { id: item.id, checked: item.checked, ...(item.off && (item.off.length || item.broken) ? { off: item.off } : {}), ...(item.broken ? { broken: true } : {}), ...(item.person ? { person: true } : {}),
    lines: item.lines.filter(l => l.k !== 'sec' && (l.out !== !!l.teacher || l.edited)).map(l => ({ id: l.id, orig: l.orig, out: l.out, ...(l.edited ? { runs: l.runs, edited: true } : {}) })) }));
  // A text of an older draft (안내장: the student on every line, parents only when the AI wrote it) with its readers as
  // they are kept now.
  function withAudience(item) {
    if (item.aud || (item.src !== 'ai' && item.src !== 'own')) return item;
    const ids = [...new Set(item.lines.flatMap(l => l.sids || []))], parents = ids.length > 0 && (item.src === 'ai' || item.to === 'guardian'), at = new Date().toISOString();
    return { ...item, typed: item.lines.map(l => l.orig).join('\n'), at, sent: {}, title: titleOf(item.lines.length ? item.lines[0].orig : item.title), aud: { ids: ids.length ? ids : null, ask: [], student: !parents, guardian: true },
      lines: item.lines.map(l => ({ ...l, sids: [] })) };
  }

  /* ---------- what the server knows ---------- */
  // A note-status answer counts only for the year and with exactly one well-formed entry for every key that was asked:
  // Map(key -> { all, at, noticeId, skippedAt, parts }). Anything else is null: a read that failed, never 「not sent」.
  function statusOf(body, year, keys) {
    if (!body || typeof body !== 'object' || body.year !== year || !Array.isArray(body.notes)) return null;
    const asked = new Set(keys), out = new Map(), fine = value => !!value && typeof value === 'object' && !Array.isArray(value);
    for (const n of body.notes) {
      if (!fine(n) || !asked.has(n.noteKey) || out.has(n.noteKey) || typeof n.all !== 'boolean' || !fine(n.parts) || !Object.entries(n.parts).every(([part, p]) => /^[A-Za-z0-9_-]+:(?:student|guardian)$/.test(part) && fine(p))) return null;
      out.set(n.noteKey, { all: n.all, at: n.at || '', noticeId: n.noticeId || '', skippedAt: n.skippedAt || '', parts: { ...n.parts } });
    }
    return out.size === asked.size ? out : null;
  }

  /* ---------- what goes out ---------- */
  const goes = l => l.k !== 'sec' && !l.out && !l.odd && (l.k === 'table' || plain(l.runs).trim());
  // Whether a heading is drawn for a reader: one that names students only for them.
  const headsFor = (sec, sid) => (sid ? (sec.sids || []).includes(sid) : !sec.odd && !(sec.sids || []).length);
  const blockOf = l => (l.k === 'table' ? { k: 'table', rows: l.rows } : { k: 'line', runs: l.runs, ...(l.notes && l.notes.length ? { notes: l.notes } : {}) });
  // The blocks of one item: the lines for everyone (sid '') or for one student's family only, as `role` reads them
  // (a line marked for the other reader is left out; without a role, every line).
  function blocksFor(item, sid, role) {
    const out = [];
    let sec = null;
    item.lines.forEach(l => {
      if (l.k === 'sec') { sec = l; return; }
      if (!goes(l) || (role && l.to && l.to !== role) || (sid ? !(l.sids || []).includes(sid) : (l.sids || []).length > 0)) return;
      if (sec) { if (headsFor(sec, sid)) out.push({ k: 'sec', t: sec.t }); sec = null; }
      out.push(blockOf(l));
    });
    return out;
  }
  /* What can go out by itself. S:
       items      notes, 독려 and texts
       D          { students (재적, in class order) }
       roles      { student, guardian }: the readers Brity notes are for (the hotkey outputs the teacher keeps on)
       parts      Map(noteKey -> { all, at, skippedAt, parts }) as family-notices/note-status says it (statusOf). What this
                  PC's own older record knows may be added: a part { held: true }, or `held` on the note, is one whose
                  earlier send nobody can vouch for, so it is never offered again (C7)
       remind     Map(row id -> { student: iso, guardian: iso }): the 독려 of today (remindedOn)
       marks      { key: { student: iso, guardian: iso } }: what this PC sent since those were read; a 독려 row by row, under
                  'remind|' + row id
     A unit: { key, kind: 'class' | 'own' | 'text', item, sid, wants, sent: { role: iso }, left: [roles], held: [roles], at }.
     `wants` is who it is written for, `sent` who already got it, `left` who still has to. */
  function units(S) {
    const out = [], students = S.D.students, inClass = new Set(students.map(s => s.id)), roles = S.roles || { student: true, guardian: true }, marks = S.marks || {};
    const push = (key, kind, item, sid, wants, sentAt, held) => {
      const sent = {};
      ROLES.forEach(role => { const at = sentAt(role); if (at) sent[role] = at; });
      out.push({ key, kind, item, sid, wants, sent, left: ROLES.filter(role => wants[role] && !sent[role]), held: held || [], at: Object.values(sent).sort().pop() || '' });
    };
    const has = (item, sid, role) => blocksFor(item, sid, role).some(b => b.k !== 'sec');
    S.items.forEach(item => {
      if (item.src === 'ai' || item.src === 'own') {
        const aud = item.aud, some = item.lines.some(goes) && !aud.ask.length && (!aud.ids || aud.ids.some(id => inClass.has(id)));
        push(item.id, 'text', item, '', { student: some && aud.student, guardian: some && aud.guardian }, role => item.sent && item.sent[role]);
        return;
      }
      const named = students.filter(s => item.lines.some(l => l.k !== 'sec' && (l.sids || []).includes(s.id)));
      if (item.src === 'remind') {
        // Who has every date of their line already has the 독려.
        const said = (id, role) => ((S.remind && S.remind.get(id)) || {})[role] || (marks['remind|' + id] || {})[role] || '';
        named.forEach(s => push('remind|' + s.id, 'own', item, s.id, { student: has(item, s.id, 'student'), guardian: has(item, s.id, 'guardian') },
          role => { const at = papersFor(item, s.id, role, true).rowIds.map(id => said(id, role)); return at.length && at.every(Boolean) ? at.sort().pop() : ''; }));
        return;
      }
      const known = S.parts && S.parts.get(item.noteKey);
      if (known && known.skippedAt) return;
      // A part the teacher took off the old 알림장 list is not offered again, and is not shown as sent. Nor is a held one.
      const partOf = (part, role) => (known && known.parts && known.parts[part + ':' + role]) || null, gone = (part, role) => { const p = partOf(part, role); return !!p && (p.skip === true || p.held === true); };
      const held = part => ROLES.filter(role => { const p = partOf(part, role); return known && !known.all && (p ? p.held === true : known.held === true); });
      const sentAt = (part, key) => role => { if (known && known.all) return known.at || '-'; const p = partOf(part, role); return (p && !gone(part, role) ? p.at || '-' : '') || (marks[key] || {})[role] || ''; };
      const wants = (part, sid, stays) => Object.fromEntries(ROLES.map(role => [role, roles[role] !== false && !gone(part, role) && !stays.includes(role) && has(item, sid, role)]));
      const part = (key, kind, name, sid) => { const stays = held(name); push(key, kind, item, sid, wants(name, sid, stays), sentAt(name, key), stays); };
      if (item.lines.some(l => l.k !== 'sec' && !(l.sids || []).length)) part(item.id + '|class', 'class', 'class', '');
      named.forEach(s => part(item.id + '|' + s.id, 'own', s.id, s.id));
    });
    return out;
  }
  // The attendance rows a student's 독려 is about, for one reader. all: also of a line the teacher took out.
  function papersFor(item, sid, role, all) {
    const lines = item.lines.filter(l => (l.sids || []).includes(sid) && (!role || !l.to || l.to === role) && (all || goes(l)));
    return { rowIds: [...new Set(lines.flatMap(l => l.rowIds || []))], rowVersions: Object.assign({}, ...lines.map(l => l.rowVersions || {})) };
  }
  const idOf = text => text.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 90);
  /* The body of a send: every unit in `go` ({ unit, roles }) as the server's items. A part that reads differently for the
     student and the parent is two items, so each reader sees one text in its own order; an item for one of them says so
     (`to`), and the server lets nobody else read it. A text for several students is stored once, with those students.
     names: who the screen shows for every student with something of their own, so the server refuses a send whose roster
     rows mean somebody else by now. nobody: there is something to send and no student to send it to (an empty class).
     used: what the send holds, for the marks afterwards ({ key, roles }, and the attendance rows of a 독려 by reader).
     titles: { unit key: [{ title, to }] } as they go out, for the confirmation alone (never kept). */
  function plan(S, go) {
    const students = S.D.students, common = [], perStudent = {}, titles = {}, reads = new Map(students.map(s => [s.id, { student: false, guardian: false }])), used = [];
    const all = new Set(students.map(s => s.id));
    go.forEach(({ unit, roles }) => {
      if (!roles.length) return;
      const { item, sid } = unit, base = idOf((sid ? 'p_' : '') + item.id), title = to => (item.aud ? textTitle(item) : sentTitle(item, sid, to)), remind = !!sid && item.src === 'remind';
      const made = roles.map(role => ({ role, blocks: blocksFor(item, sid, role), ...(remind ? papersFor(item, sid, role) : {}) })).filter(x => x.blocks.some(b => b.k !== 'sec'));
      if (!made.length) return;
      const picked = item.aud && item.aud.ids ? item.aud.ids.filter(id => all.has(id)) : null, extra = { ...(item.src === 'note' ? { noteKey: item.noteKey } : {}), ...(picked ? { students: picked } : {}) };
      const put = (id, x, to) => {
        const summary = sentSummary(item, sid, to ? [to] : ROLES);
        const one = { id, src: item.src, title: title(to), ...extra, ...(summary ? { summary } : {}), ...(to ? { to } : {}), ...(x.rowIds && x.rowIds.length ? { rowIds: x.rowIds, rowVersions: x.rowVersions } : {}), blocks: x.blocks };
        (titles[unit.key] = titles[unit.key] || []).push({ title: one.title, to });
        if (sid) (perStudent[sid] = perStudent[sid] || []).push(one); else common.push(one);
      };
      if (made.length === 2 && !(same(made[0].blocks, made[1].blocks) && same(made[0].rowIds, made[1].rowIds))) made.forEach(x => put(base + (x.role === 'student' ? '_s' : '_g'), x, x.role));
      else put(base, made[0], made.length === 2 ? '' : made[0].role);
      made.forEach(x => (sid ? [sid] : picked || [...all]).forEach(id => { const r = reads.get(id); if (r) r[x.role] = true; }));
      used.push({ key: unit.key, roles: made.map(x => x.role), ...(remind ? { rows: Object.fromEntries(made.map(x => [x.role, x.rowIds])) } : {}) });
    });
    // Nobody gets an empty 알림장: a student or a parent with nothing to read is not a recipient.
    const recipients = {};
    reads.forEach((r, id) => { if (r.student || r.guardian) recipients[id] = r; });
    const counts = { students: Object.values(recipients).filter(r => r.student).length, guardians: Object.values(recipients).filter(r => r.guardian).length };
    const items = [...common, ...Object.values(perStudent).flat()];
    const named = new Set([...Object.keys(perStudent), ...common.flatMap(item => item.students || [])]), names = Object.fromEntries(students.filter(s => named.has(s.id)).map(s => [s.id, String(s.name || '')]));
    const body = { v: WRITER, title: dayLabel(today()).replace(/\(.\)$/, '') + ' 알림장', common, perStudent, recipients, names };
    // What the server would refuse for its size is said before anything leaves. (It also writes down which part of a note
    // each reader got, some 90 bytes an item.)
    const long = b => (b.k === 'table' ? b.rows.flat().some(cell => cell.length > LIMIT_RUN) : b.k === 'line' && ((b.notes || []).length > 50 || [b, ...(b.notes || [])].some(x => x.runs.length > 200 || x.runs.some(r => r.t.length > LIMIT_RUN))));
    const tooLong = items.length > LIMIT_ITEMS || items.reduce((n, item) => n + item.blocks.length, 0) > LIMIT_BLOCKS || items.some(item => (item.rowIds || []).length > LIMIT_ITEM_ROWS || item.blocks.some(long))
      || new Set(items.flatMap(item => item.rowIds || [])).size > LIMIT_ROWS || new TextEncoder().encode(JSON.stringify(body)).length + items.length * 90 > LIMIT_BYTES - 2048;
    return { ...body, counts, used, titles, tooLong, empty: !items.length, nobody: !!items.length && !Object.keys(recipients).length };
  }
  window.TMFamilyCore = { ROLES, LIMIT_ITEMS, LIMIT_BLOCKS, DRAFT_V, today, dayLabel, dayOf, stamp, uuid, plain, same, markOf, tidy, markRange, allHave, fromCard,
    tableRows, noteItem, remindedOn, remindItem, audienceOf, textItem, textTitle, sentTitle, sentSummary, withAudience, merge, keep, slim, statusOf, goes, headsFor, blockOf, blocksFor, papersFor, units, plan };
})();
