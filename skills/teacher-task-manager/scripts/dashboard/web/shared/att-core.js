/* PHONE-STAGES-01 (design §9, owner 2026-12-09): the pure part of attendance.js (dates, the read answer, the sheet,
   종합, 나이스, reports, the send log, the QR code), moved unchanged so the 출결관리 window and the teacher phone app
   compute the same rows. No screen code: nothing here reads htm, hooks, the string table T or the window's memory.
   Loaded before attendance.js. The phone's copy (services/central-chat-sender/public/teacher/shared/) is made by
   scripts/sync_phone_shared.py and is never edited by hand: change this file and run the script. */
(function () {
  'use strict';
  const spaceLabel = text => { const t = String(text || ''), m = /^(\d{1,3})번?\s*([^\d\s].*)$/.exec(t); return m && !/학년|단톡방|채팅|스페이스/.test(t) ? m[1] + '번 ' + m[2] : t; };
  const CATS = ['미인정', '질병', '출석인정', '기타'];
  const KINDS = ['결석함', '지각함', '조퇴함', '결과함'];
  const PERIODS = ['', '조회', '1교시', '2교시', '3교시', '4교시', '5교시', '6교시', '7교시', '종례'];
  const DOCV = ['', '제출', '미제출', '해당없음'];
  const MONTHS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2];
  const CAT_COLOR = { '미인정': '#191F28', '질병': '#6B7684', '출석인정': '#8B95A1', '기타': '#D1D6DB' };
  const WD = ['일', '월', '화', '수', '목', '금', '토'];
  const UNKNOWN_AFTER_MS = 10 * 60 * 1000;
  /* ---------- dates ---------- */
  const pad = n => String(n).padStart(2, '0');
  const isDateKey = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  const ymd = s => String(s).split('-').map(Number);
  const dObj = s => { const p = ymd(s); return new Date(Date.UTC(p[0], p[1] - 1, p[2])); };
  const iso = d => d.toISOString().slice(0, 10);
  const addDays = (s, n) => { const d = dObj(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
  const lastDayOf = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const monthEnd = (y, m) => y + '-' + pad(m) + '-' + pad(lastDayOf(y, m));
  const ymAdd = (ym, n) => { const p = ym.split('-').map(Number), t = new Date(Date.UTC(p[0], p[1] - 1 + n, 1)); return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1); };
  const dow = s => dObj(s).getUTCDay();
  const md = s => { const p = ymd(s); return p[1] + '/' + p[2]; };
  const monOf = s => Number(String(s).slice(5, 7));
  const span = (a, b) => Math.round((dObj(b) - dObj(a)) / 864e5);
  const mondayOf = s => addDays(s, -((dow(s) + 6) % 7));
  // Server times are ISO UTC; every screen shows Asia/Seoul as 'yyyy-mm-dd HH:mm'.
  const kst = t => { const ms = Date.parse(String(t || '')); return Number.isFinite(ms) ? new Date(ms + 9 * 36e5).toISOString().slice(0, 16).replace('T', ' ') : ''; };
  const lastHangul = w => { const s = String(w); for (let i = s.length - 1; i >= 0; i--) { const c = s.charCodeAt(i) - 0xAC00; if (c >= 0 && c <= 11171) return c; } return -1; };
  const josaRo = w => { const c = lastHangul(w); if (c < 0) return '로'; const j = c % 28; return j === 0 || j === 8 ? '로' : '으로'; };
  const josaEul = w => { const c = lastHangul(w); return c < 0 || c % 28 === 0 ? '를' : '을'; };
  /* ---------- the read answer ---------- */
  function calendarFor(year, today) {
    const sy = Number(year);
    const start = sy + '-03-01', end = monthEnd(sy + 1, 2);
    const inYear = isDateKey(today) && today >= start && today <= end;
    let term = null;
    if (inYear) {
      const m = monOf(today), first = m >= 3 && m <= 8;
      term = first ? { label: '1학기', s: start, e: sy + '-08-31' } : { label: '2학기', s: sy + '-09-01', e: end };
    }
    return { sy, start, end, inYear, term, thisYm: inYear ? today.slice(0, 7) : '', lastYm: inYear && ymAdd(today.slice(0, 7), -1) >= start.slice(0, 7) ? ymAdd(today.slice(0, 7), -1) : '' };
  }
  function prepare(res) {
    const doc = res.yearDoc || {};
    const today = kst(res.serverNow).slice(0, 10);
    const cal = calendarFor(res.year, today);
    // 발송중 for 10 minutes or more, an imported one included, is an unknown result and not a send in progress.
    const nowMs = Date.parse(String(res.serverNow || ''));
    const effects = new Map((res.effects || []).map(e => [e.id, e]));
    const remUnknown = rem => {
      if (!rem || rem.state !== '발송중') return false;
      const effect = effects.get(rem.effectId);
      if (effect?.phase === 'CLAIMED') return false;
      return effect?.phase === 'NEEDS_DECISION' || !(nowMs - Date.parse(String(effect?.admittedAt || rem.claimedAt || rem.sentAt || '')) < UNKNOWN_AFTER_MS);
    };
    const prior = (row, slot) => {
      const effect = effects.get(slot === 'reminder' ? row.reminder?.effectId : row.effectId);
      if (effect?.phase !== 'CLAIMED' || effect.leaseUntil > nowMs) return row;
      const index = effect.targetRefs.findIndex(ref => ref.endsWith('/' + row.id));
      return index >= 0 ? { ...row, ...(slot === 'reminder' ? { reminder: effect.priorItem[index].reminder || null } : { status: effect.priorItem[index].status }) } : row;
    };
    const students = (res.students || []).map(s => ({
      id: s.id, version: s.version, n: Number(s.number) || 9999, name: String(s.name || ''),
      raw: String(s.label || ((s.number || '') + (s.name || ''))), label: s.number && s.name ? s.number + '번 ' + s.name : spaceLabel(s.label), hasEmail: !!String(s.email || '').trim(), status: String(s.status || '재적'),
      guardian: s.guardian && typeof s.guardian === 'object' ? { relation: String(s.guardian.relation || ''), email: String(s.guardian.email || '') } : null
    })).sort((a, b) => a.n - b.n || (a.label > b.label ? 1 : -1));
    const byId = new Map(students.map(s => [s.id, s]));
    const toRow = r => {
      const st = r.studentId ? byId.get(r.studentId) || null : null;
      const label = st ? st.label : spaceLabel(r.studentLabel);
      const num = /^(\d+)/.exec(label);
      return {
        id: r.id, version: r.version, date: isDateKey(r.date) ? r.date : '', dateRaw: String(r.dateRaw || (r.raw && r.raw.date) || ''),
        studentId: st ? st.id : '', st, label, n: st ? st.n : num ? Number(num[1]) : 9999,
        cat: String(r.category || ''), kind: String(r.kind || ''), reason: String(r.reason || ''), period: String(r.period || ''),
        g: String(r.reportStatus || ''), h: String(r.attachmentStatus || ''), reminder: r.reminder || null, remUnknown: remUnknown(r.reminder),
        ai: !!r.aiInputId || r.source === 'ai' || r.source === 'intake', student: r.source === 'student', reportId: String(r.studentReportId || ''), source: String(r.source || ''), hasReport: !!r.reportDocId, docId: String(r.reportDocId || ''),
        report: r.report || null,
        raw: r.raw || null, needsReview: !!r.needsReview, updatedBy: r.updatedBy || null, updatedAt: r.updatedAt || '', deletedAt: r.deletedAt || '',
        createdAt: String(r.createdAt || ''), imported: !!r.importedFrom
      };
    };
    const rows = (res.attendance || []).map(r => toRow(prior(r, 'reminder')));
    const deleted = (res.deletedAttendance || []).map(toRow);
    const holidays = (res.holidays || []).map(x => ({
      d: x.id, name: String(x.name || ''), type: String(x.type || ''), status: String(x.status || ''),
      note: String(x.note || ''), source: String(x.source || ''), version: x.version
    })).sort((a, b) => (a.d < b.d ? -1 : 1));
    // The student absence link (2026-11-11 design §4.2, §6.3): submissions waiting for the teacher, and
    // each student's link state. A note is a student's own words: text only, never HTML (SHEET-DASH-04).
    const reports = (res.studentReports || []).filter(x => x && typeof x === 'object').map(x => reportOf(x, byId))
      .filter(x => x.id).sort((a, b) => String(a.at).localeCompare(String(b.at)) || (a.id > b.id ? 1 : -1));
    const links = new Map((res.studentLinks || []).filter(x => x && typeof x === 'object' && (x.studentId || x.id)).map(x => [String(x.studentId || x.id), x]));
    const glinks = new Map((res.guardianLinks || []).filter(x => x && typeof x === 'object' && (x.studentId || x.id)).map(x => [String(x.studentId || x.id), x]));
    return {
      reports, links, glinks,
      raw: { ...res, messages: (res.messages || []).map(r => prior(r, 'message')) }, year: res.year, doc, today, cal, students, byId, rows, deleted, holidays,
      rowById: new Map(rows.concat(deleted).map(r => [r.id, r])),
      readOnly: !!res.readOnly, complete: res.complete === true,
      effects: res.effects || [], importChecks: res.importChecks || [], earlierOpen: res.earlierOpen || []
    };
  }
  /* ---------- student absence reports (2026-11-11 design, §13.1) ---------- */
  // The same matcher as the server's attendanceAiIsMenstruationReason_ (SHEET-AI-02): such a report records 출석인정 (Q-L5).
  const isMenses = reason => String(reason == null ? '' : reason).split(/[^0-9A-Za-z가-힣]+/)
    .some(word => /^생리(?:통|결석|조퇴|지각|결과|공결|기간|중)?(?:함)?(?:으로|로|이|가|은|는|을|를|와|과|도|때문에|때문)?$/.test(word));
  const KIND_OF = { '결석': '결석함', '지각': '지각함', '조퇴': '조퇴함', '결과': '결과함' };
  function reportOf(x, byId) {
    const st = x.studentId ? byId.get(String(x.studentId)) || null : null;
    const kind = KIND_OF[x.kind] || String(x.kind || '');
    const dates = (Array.isArray(x.dates) ? x.dates : []).filter(isDateKey).sort();
    const start = isDateKey(x.dateStart) ? x.dateStart : dates[0] || '', end = isDateKey(x.dateEnd) ? x.dateEnd : dates[dates.length - 1] || start;
    const note = String(x.note || x.reason || '');
    const raw = String(x.category || '');
    const cat = x.menstruation === true || isMenses(note) ? '출석인정' : x.categoryNeeded === true ? '' : CATS.indexOf(raw) >= 0 ? raw : '';
    return {
      id: String(x.id || x.reportId || ''), version: x.version, state: String(x.state || 'submitted'), studentId: st ? st.id : String(x.studentId || ''), st,
      label: st ? st.label : spaceLabel(x.studentLabel), kind, periods: (Array.isArray(x.periods) ? x.periods : x.period ? [x.period] : []).map(String).filter(v => PERIODS.indexOf(v) > 0),
      cat, rawCat: raw, note, start, end, dates: dates.length ? dates : start ? [start] : [], at: String(x.submittedAt || x.createdAt || ''), generation: Number(x.generation) || 0,
      olderLink: x.olderLink === true, decidedAt: String(x.decidedAt || ''), reporter: x.reporter === 'guardian' ? 'guardian' : 'student'
    };
  }
  // The other role's pending reports for any of the same dates (owner 2026-11-16): never merged or picked by itself.
  const reportRivals = (rep, D) => (D ? D.reports.filter(x => x.id !== rep.id && x.state === 'submitted' && x.studentId === rep.studentId
    && x.reporter !== rep.reporter && x.dates.some(d => rep.dates.indexOf(d) >= 0)) : []);
  // A report and the other role's report for the same dates sit next to each other, the teacher picks one.
  function pairRivals(items, D) {
    const out = [], seen = new Set(), ids = new Set(items.map(x => x.id));
    for (const rep of items) {
      if (seen.has(rep.id)) continue;
      out.push(rep); seen.add(rep.id);
      for (const other of reportRivals(rep, D)) if (ids.has(other.id) && !seen.has(other.id)) { out.push(other); seen.add(other.id); }
    }
    return out;
  }
  // 2026-11-13 (owner): no separate 반 이름; the class is always called by its grade and number.
  const classLabelOf = doc => doc.grade && doc.classNumber ? doc.grade + '학년 ' + doc.classNumber + '반' : String(doc.classLabel || '');
  function periodNow(D, v) {
    const cal = D.cal;
    if (v.period === 'week' && v.wk) return { kind: 'week', s: v.wk, e: addDays(v.wk, 6), title: md(v.wk) + '~' + md(addDays(v.wk, 4)) + ' 출결 기록', short: md(v.wk) + '~' + md(addDays(v.wk, 4)), step: true };
    if (v.period === 'month' && v.ym) { const m = monOf(v.ym + '-01'); return { kind: 'month', s: v.ym + '-01', e: v.ym + '-' + pad(lastDayOf(Number(v.ym.slice(0, 4)), m)), title: m + '월 출결 기록', short: m + '월', step: true }; }
    if (v.period === 'term' && cal.term) return { kind: 'term', s: cal.term.s, e: cal.term.e, title: cal.term.label + ' 출결 기록', short: cal.term.label };
    if (v.period === 'custom' && v.custom) return { kind: 'custom', s: v.custom.s, e: v.custom.e, title: md(v.custom.s) + '~' + md(v.custom.e) + ' 출결 기록', short: md(v.custom.s) + '~' + md(v.custom.e) };
    return { kind: 'year', s: cal.start, e: cal.end, title: cal.sy + '학년도 출결 기록', short: '학년 전체' };
  }
  const matchQ = (r, q) => !q || [r.label, r.reason, r.date, r.date ? md(r.date) : r.dateRaw, r.cat, r.kind, r.g, r.h, r.student ? '학생' : r.ai ? 'AI' : ''].join(' ').indexOf(q) >= 0;
  function cmpRows(sort) {
    const k = sort.key, d = sort.dir;
    const byDate = (x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0);
    const idx = (list, v) => { const i = list.indexOf(v); return i < 0 ? 99 : i; };
    if (k === 'date') return (a, b) => d * (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) || a.n - b.n;
    if (k === 'name') return (a, b) => d * (a.n - b.n) || byDate(a, b);
    if (k === 'cat') return (a, b) => d * (idx(CATS, a.cat) - idx(CATS, b.cat)) || byDate(a, b) || a.n - b.n;
    return (a, b) => d * (idx(KINDS, a.kind) - idx(KINDS, b.kind)) || byDate(a, b) || a.n - b.n;
  }
  // The month's rows from the loaded full year (MAIN §7.1); rows without a date are pinned apart.
  function sheetRows(D, rec) {
    return D.rows.filter(r => r.date && r.date.slice(0, 7) === rec.ym).sort(cmpRows(rec.sort));
  }
  function sheetUndated(D) {
    return D.rows.filter(r => !r.date);
  }
  function lastYmWithRows(res, cal) {
    const dates = (res.attendance || []).map(r => r.date).filter(isDateKey).sort();
    return dates.length ? dates[dates.length - 1].slice(0, 7) : cal.start.slice(0, 7);
  }
  // 종합's period, 학생, 구분, 종류 and search (SCREENS "종합").
  function summaryRows(D, v, range) {
    const q = v.q.trim();
    return D.rows.filter(r => r.date && r.date >= range.s && r.date <= range.e
      && (!v.stu || r.studentId === v.stu) && (!v.cat || r.cat === v.cat) && (!v.kind || r.kind === v.kind) && matchQ(r, q));
  }
  function buckets(start, end, today) {
    const out = [];
    if (span(start, end) > 70) {
      let p = ymd(start), y = p[0], m = p[1];
      for (let guard = 0; guard < 40; guard++) {
        const ms = y + '-' + pad(m) + '-01';
        if (ms > end || (today && ms > today)) break;
        const me = monthEnd(y, m);
        out.push({ s: ms < start ? start : ms, e: me > end ? end : me, label: m + '월' });
        m += 1; if (m > 12) { m = 1; y += 1; }
      }
      return out;
    }
    let ws = mondayOf(start);
    for (let guard = 0; ws <= end && guard < 60; guard++) {
      const s = ws < start ? start : ws, fri = addDays(ws, 4), e = addDays(ws, 6);
      const last = fri < end ? fri : end;
      if (!today || s <= today) out.push({ s, e: e > end ? end : e, label: last > s ? md(s) + '~' + md(last) : md(s) });
      ws = addDays(ws, 7);
    }
    return out;
  }
  // The month strip and, on the same line, the table bar.
  // 2026-11-13 (owner): a month laid out like NEIS's daily attendance screen (one table per day, only the
  // students with a record, ø in the period cells), and by day as boxes like NEIS's 출결마감구분 window.
  // Cells: 결석 marks every cell; otherwise the recorded period, or 조회 for 지각 / 종례 for 조퇴 when none is given.
  function neisMonth(D, ym) {
    const rows = D.rows.filter(r => !r.deletedAt && r.date && r.date.slice(0, 7) === ym)
      .sort((a, b) => a.date.localeCompare(b.date) || ((a.st ? a.st.n : 999) - (b.st ? b.st.n : 999)) || String(a.label).localeCompare(String(b.label)));
    const used = rows.map(r => Number(String(r.period).replace('교시', '')) || 0);
    const last = Math.max(6, ...used.filter(n => n <= 7));
    const cols = ['조회'].concat(Array.from({ length: last }, (_, i) => (i + 1) + '교시'), ['종례']);
    const stem = k => String(k || '').replace(/함$/, '');
    const marks = r => r.kind === '결석함' ? cols.slice() : r.period && cols.includes(r.period) ? [r.period] : r.kind === '지각함' ? ['조회'] : r.kind === '조퇴함' ? ['종례'] : [];
    const line = r => ({ r, n: r.st ? r.st.n : '', name: r.st && r.st.name ? r.st.name : String(r.label || '').replace(/^\d+번\s*/, ''),
      close: (r.cat || '') + stem(r.kind), marks: marks(r), kind: stem(r.kind), period: r.period && cols.includes(r.period) ? r.period : '' });
    const days = [];
    rows.forEach(r => { const d = days[days.length - 1]; if (d && d.date === r.date) d.lines.push(line(r)); else days.push({ date: r.date, lines: [line(r)] }); });
    const people = [];
    rows.slice().sort((a, b) => ((a.st ? a.st.n : 999) - (b.st ? b.st.n : 999)) || a.date.localeCompare(b.date)).forEach(r => {
      const k = r.studentId || r.label, pp = people[people.length - 1];
      if (pp && pp.k === k) pp.rows.push(r); else people.push({ k, label: r.label, rows: [r] });
    });
    const title = D.year + '학년도 ' + (classLabelOf(D.doc) ? classLabelOf(D.doc) + ' ' : '') + monOf(ym + '-01') + '월 출결';
    return { rows, cols, days, people, title, dayLabel: d => Number(d.slice(5, 7)) + '월 ' + Number(d.slice(8, 10)) + '일(' + WD[dow(d)] + ')' };
  }
  const NEIS_KINDS = ['결석', '지각', '조퇴', '결과'], NEIS_CATS = ['질병', '미인정', '기타', '출석인정'];
  const REPORT_KIND = /결석|지각|조퇴|결과/;
  function reportGroups(D, ym) {
    const rows = D.rows.filter(r => !r.deletedAt && r.date && r.date.slice(0, 7) === ym && REPORT_KIND.test(r.kind || ''))
      .sort((a, b) => a.date.localeCompare(b.date) || a.n - b.n);
    const groups = [], byKey = new Map();
    for (const r of rows) {
      const key = r.docId ? 'doc:' + r.docId : /결석/.test(r.kind) ? 'abs:' + (r.studentId || r.label) + '|' + r.reason.trim() : 'row:' + r.id;
      let g = byKey.get(key);
      if (!g) { g = { key, rows: [] }; byKey.set(key, g); groups.push(g); }
      g.rows.push(r);
    }
    return groups.map(g => {
      const first = g.rows[0], last = g.rows[g.rows.length - 1], abs = /결석/.test(first.kind);
      return Object.assign(g, { first, docId: (g.rows.find(r => r.docId) || {}).docId || '',
        when: first.date === last.date ? md(first.date) : md(first.date) + '~' + md(last.date),
        what: first.cat + first.kind.replace(/^(질병|미인정|기타|인정)/, '') + (abs ? ' · ' + new Set(g.rows.map(r => r.date)).size + '일' : first.period ? ' · ' + first.period : '') });
    });
  }
  /* REPORT-DOCS-NOW-01 (owner 2026-12-09 「그 페이지 들어가면 바로 독스가떠야지」): no preview. The report of the shown
     group is made as soon as the screen shows it (the steps of ReportsDialog: the folder if missing, then
     /v1/data/reports for the group's rows), and the Google Docs editor opens when the sheet is read again. A refusal
     shows its reason and waits for [다시 만들기] or a correction. A lost answer is never sent again (C7). */
  // The send-log rows of this row's reminders, newest first. A row the server wrote since REMIND-LOG-ROW-01 names
  // its student and attendance rows (`remind`); an earlier one is found only as the row's current send (effectId).
  // Rows are never matched by name, text or time.
  function remSends(D, r) {
    const cur = (r.reminder && r.reminder.effectId) || '', seen = new Set();
    return (D.raw.sendLog || []).filter(x => {
      const m = x.remind, key = x.effectId || x.id;
      const mine = (!!m && typeof m === 'object' && !!r.studentId && m.studentId === r.studentId && Array.isArray(m.rowIds) && m.rowIds.indexOf(r.id) >= 0) || (!!cur && x.effectId === cur);
      if (!mine || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  /* ---------- QR code (ISO/IEC 18004, byte mode, level M). Drawn here: no external service, no CDN. ---------- */
  const QR_ECC_M = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28];
  const QR_BLOCKS_M = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49];
  function qrRawModules(ver) {
    let r = (16 * ver + 128) * ver + 64;
    if (ver >= 2) { const a = Math.floor(ver / 7) + 2; r -= (25 * a - 10) * a - 55; if (ver >= 7) r -= 36; }
    return r;
  }
  const qrDataBytes = ver => Math.floor(qrRawModules(ver) / 8) - QR_ECC_M[ver] * QR_BLOCKS_M[ver];
  function qrMul(x, y) { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z; }
  function qrDivisor(degree) {
    const r = new Array(degree).fill(0); r[degree - 1] = 1; let root = 1;
    for (let i = 0; i < degree; i++) { for (let j = 0; j < r.length; j++) { r[j] = qrMul(r[j], root); if (j + 1 < r.length) r[j] ^= r[j + 1]; } root = qrMul(root, 0x02); }
    return r;
  }
  function qrRemainder(data, div) {
    const r = div.map(() => 0);
    data.forEach(b => { const f = b ^ r.shift(); r.push(0); div.forEach((c, i) => { r[i] ^= qrMul(c, f); }); });
    return r;
  }
  function qrEncode(text) {
    const bytes = Array.from(new TextEncoder().encode(text));
    let ver = 1;
    for (; ver <= 40; ver++) if (4 + (ver <= 9 ? 8 : 16) + bytes.length * 8 <= qrDataBytes(ver) * 8) break;
    if (ver > 40) return null;
    const cap = qrDataBytes(ver) * 8, bits = [];
    const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
    put(4, 4); put(bytes.length, ver <= 9 ? 8 : 16); bytes.forEach(b => put(b, 8));
    put(0, Math.min(4, cap - bits.length)); put(0, (8 - bits.length % 8) % 8);
    for (let pad = 0xEC; bits.length < cap; pad ^= 0xEC ^ 0x11) put(pad, 8);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
    // Blocks with their error correction, interleaved.
    const nb = QR_BLOCKS_M[ver], eccLen = QR_ECC_M[ver], raw = Math.floor(qrRawModules(ver) / 8);
    const nShort = nb - raw % nb, shortLen = Math.floor(raw / nb), div = qrDivisor(eccLen), blocks = [];
    for (let i = 0, k = 0; i < nb; i++) {
      const dat = data.slice(k, k + shortLen - eccLen + (i < nShort ? 0 : 1));
      k += dat.length;
      const ecc = qrRemainder(dat, div);
      if (i < nShort) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    const words = [];
    for (let i = 0; i < blocks[0].length; i++) blocks.forEach((b, j) => { if (i !== shortLen - eccLen || j >= nShort) words.push(b[i]); });
    // Function patterns.
    const size = ver * 4 + 17, mod = [], fn = [];
    for (let y = 0; y < size; y++) { mod.push(new Array(size).fill(false)); fn.push(new Array(size).fill(false)); }
    const setF = (x, y, dark) => { mod[y][x] = dark; fn[y][x] = true; };
    for (let i = 0; i < size; i++) { setF(6, i, i % 2 === 0); setF(i, 6, i % 2 === 0); }
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(c => {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const x = c[0] + dx, y = c[1] + dy, dist = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < size && y >= 0 && y < size) setF(x, y, dist !== 2 && dist !== 4);
      }
    });
    const align = [];
    if (ver > 1) {
      const na = Math.floor(ver / 7) + 2, step = Math.floor((ver * 8 + na * 3 + 5) / (na * 4 - 4)) * 2;
      align.push(6);
      for (let pos = size - 7; align.length < na; pos -= step) align.splice(1, 0, pos);
    }
    align.forEach((ax, i) => align.forEach((ay, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setF(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
    // Error correction level M is 00 in the format bits.
    const format = mask => {
      const v = mask;
      let r = v;
      for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
      const b = ((v << 10) | r) ^ 0x5412, bit = i => ((b >>> i) & 1) === 1;
      for (let i = 0; i <= 5; i++) setF(8, i, bit(i));
      setF(8, 7, bit(6)); setF(8, 8, bit(7)); setF(7, 8, bit(8));
      for (let i = 9; i < 15; i++) setF(14 - i, 8, bit(i));
      for (let i = 0; i < 8; i++) setF(size - 1 - i, 8, bit(i));
      for (let i = 8; i < 15; i++) setF(8, size - 15 + i, bit(i));
      setF(8, size - 8, true);
    };
    format(0);
    if (ver >= 7) {
      let r = ver;
      for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1F25);
      const b = (ver << 12) | r;
      for (let i = 0; i < 18; i++) { const dark = ((b >>> i) & 1) === 1, a = size - 11 + i % 3, c = Math.floor(i / 3); setF(a, c, dark); setF(c, a, dark); }
    }
    // Data in the zigzag.
    let bi = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
        const x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - vert : vert;
        if (!fn[y][x] && bi < words.length * 8) { mod[y][x] = ((words[bi >>> 3] >>> (7 - (bi & 7))) & 1) === 1; bi++; }
      }
    }
    const masks = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, x => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
      (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0];
    const applyMask = m => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && masks[m](x, y)) mod[y][x] = !mod[y][x]; };
    // Penalty rules 1, 2 and 4 pick a readable mask; any mask decodes.
    const penalty = () => {
      let p = 0, dark = 0;
      for (let a = 0; a < size; a++) {
        let rr = 1, rc = 1;
        for (let b = 1; b < size; b++) {
          if (mod[a][b] === mod[a][b - 1]) { rr++; if (rr === 5) p += 3; else if (rr > 5) p++; } else rr = 1;
          if (mod[b][a] === mod[b - 1][a]) { rc++; if (rc === 5) p += 3; else if (rc > 5) p++; } else rc = 1;
        }
      }
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        if (mod[y][x]) dark++;
        if (x < size - 1 && y < size - 1 && mod[y][x] === mod[y][x + 1] && mod[y][x] === mod[y + 1][x] && mod[y][x] === mod[y + 1][x + 1]) p += 3;
      }
      return p + Math.max(0, Math.ceil(Math.abs(dark * 20 - size * size * 10) / (size * size)) - 1) * 10;
    };
    let best = 0, bestP = Infinity;
    for (let m = 0; m < 8; m++) { applyMask(m); format(m); const pm = penalty(); if (pm < bestP) { bestP = pm; best = m; } applyMask(m); }
    applyMask(best); format(best);
    return mod;
  }
  // Keep every preview group in its original order. A missing reply does not prove non-delivery.
  // A later role is a separate request, so stop before starting it if the preceding part was interrupted.
  async function sendPreviewParts(tokens, groups, request) {
    const results = [];
    let failed = null, stopped = false;
    for (let i = 0; i < tokens.length; i++) {
      const part = groups.filter(g => g.partIndex === i);
      if (!part.length) continue;
      if (stopped) {
        for (const g of part) results.push({ label: g.target, kind: g.kind, role: g.role, phase: 'not-attempted' });
        continue;
      }
      let reply;
      try { reply = await request(tokens[i]); } catch (_) { reply = { status: 0, unknown: true }; }
      const ok = reply && reply.status === 200, body = (reply && reply.body) || {};
      const rows = ok && Array.isArray(body.results) ? body.results : [];
      const refused = !ok && reply && !reply.unknown && ['PREVIEW_EXPIRED', 'PREVIEW_CHANGED', 'RESEND_NOT_ALLOWED'].includes(body.error);
      if (!ok) failed = reply || { status: 0, unknown: true };
      stopped = !ok || body.status === 'partial' || !!body.stopped || rows.length !== part.length;
      part.forEach((g, j) => {
        const row = rows[j];
        results.push({ label: g.target, kind: g.kind, role: g.role,
          ...(row || { phase: refused ? 'not-attempted' : 'DISPATCHED_OR_UNKNOWN' }) });
      });
    }
    return { results, failed };
  }
  function sendSummary(results) {
    const counts = new Map();
    for (const x of results) {
      const label = x.phase === 'CONFIRMED_RESULT' ? '보냄' : x.phase === 'CONFIRMED_REJECTED' ? '보내지 못함'
        : ['not-attempted', 'skipped'].includes(x.phase) || (!x.phase && x.code === 'TEACHER_RATE_LIMIT') ? '아직 보내지 않음'
        : x.phase === 'released' ? '보내지 않음' : x.phase === 'CLAIMED' ? '보내는 중' : '확인 필요';
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    return [...counts].map(([label, count]) => label + ' ' + count + '건').join(' · ');
  }
  // Greeting rows keep the greeting record's states (sent, rejected, not-sent); show them in the same words as messages.
  const LOG_RESULT = { sent: '보냄', rejected: '보내지 못함', 'not-sent': '받지 못했어요', '대기': '받지 못했어요', '발송중': '보내는 중', '실패': '보내지 못함', '성공': '보냄' };
  const logTone = x => { const res = String(LOG_RESULT[x.result] || x.result || ''); return /^(성공|보냄)/.test(res) ? 'ok' : ['not-sent', '대기', '발송중'].includes(x.result) || res === '보내는 중' ? 'muted' : 'warn'; };
  const logNumber = x => { const m = /^(\d{1,3})번?\s*[^\d\s]/.exec(String(x.targetLabel || '')); return m ? Number(m[1]) : 1000; };
  /* SENT-LOG-BATCH-01 (owner 2026-12-04): a link, greeting or reminder press is one row too. The server gives the rows
     of one press the same batch.id; rows that share it, the row kind and the audience are one send, named after what
     went (결석 신고 링크, 인사 메시지, 미제출 독려). A row without `batch` (sent before the server kept it) stays a row
     of its own; rows are never matched by time or text. */
  const logBatch = x => { const b = x.batch; return !x.notice && b && typeof b === 'object' && typeof b.id === 'string' && /^[a-f0-9]{32}$/.test(b.id) ? b : null; };
  const LOG_BATCH_NAME = { link: '결석 신고 링크', greeting: '인사 메시지', reminder: '미제출 독려' };
  const logBatchName = x => { const b = logBatch(x), k = String(x.kind || ''); return !b ? '' : /^chat-(guardian-)?link$/.test(k) ? LOG_BATCH_NAME.link : k === 'chat-greeting' ? LOG_BATCH_NAME.greeting : LOG_BATCH_NAME[b.kind] || ''; };
  function sendLogGroups(log) {
    const out = [], by = new Map();
    log.forEach(x => {
      const n = x.notice, id = n && typeof n.requestId === 'string' ? n.requestId : '', b = id ? null : logBatch(x);
      const key = id ? id + '|' + String(n.audience || '') : b ? 'batch:' + b.id + '|' + String(x.kind || '') + '|' + String(b.audience || '') : '';
      let g = key ? by.get(key) : null;
      if (!g) { g = { key: key || 'row:' + (x.effectId || x.id), requestId: id, batchName: b ? logBatchName(x) : '', all: [] }; out.push(g); if (key) by.set(key, g); }
      g.all.push(x);
    });
    out.forEach(g => {
      // One recipient, one line: the newest row of each (a press that went on under the same send writes that recipient again).
      // A batch row is one effect a recipient already, so each is kept.
      const seen = new Set();
      g.rows = g.all.filter(x => { const who = logBatch(x) ? 'e:' + String(x.effectId || x.id) : String(x.targetLabel || '') + '|' + String((x.notice && x.notice.studentId) || ''); if (seen.has(who)) return false; seen.add(who); return true; })
        .map((x, i) => ({ x, i })).sort((a, b) => logNumber(a.x) - logNumber(b.x) || b.i - a.i).map(e => e.x);
      g.head = g.all[0];
      g.counts = ['ok', 'warn', 'muted'].map(tone => ({ tone, n: g.rows.filter(x => logTone(x) === tone).length, word: (g.rows.find(x => logTone(x) === tone) || {}).result })).filter(c => c.n);
    });
    return out;
  }
  window.TMAttCore = { spaceLabel, CATS, KINDS, PERIODS, DOCV, MONTHS, CAT_COLOR, WD, UNKNOWN_AFTER_MS, pad, isDateKey, ymd, dObj, iso, addDays, lastDayOf, monthEnd, ymAdd, dow, md, monOf, span, mondayOf, kst, lastHangul, josaRo, josaEul, calendarFor, prepare, isMenses, KIND_OF, reportOf, reportRivals, pairRivals, classLabelOf, periodNow, matchQ, cmpRows, sheetRows, sheetUndated, lastYmWithRows, summaryRows, buckets, neisMonth, NEIS_KINDS, NEIS_CATS, REPORT_KIND, reportGroups, remSends, QR_ECC_M, QR_BLOCKS_M, qrRawModules, qrDataBytes, qrMul, qrDivisor, qrRemainder, qrEncode, LOG_RESULT, logTone, logNumber, logBatch, LOG_BATCH_NAME, logBatchName, sendLogGroups, sendPreviewParts, sendSummary };
})();
