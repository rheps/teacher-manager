/* PHONE-NOTICE-01 (owner 2026-12-12 「지금 앱에 없는 것들 전부 다 만들어」): the 학생·학부모 알림장 card, moved unchanged
   from attendance.js (NOTICE-TAB-01, CHAT-IMAGE-01, NOTICE-PERSONAL-01) so the PC's 알림장 screen and the teacher phone
   app draw a notice, cut it into pictures, make the PNGs and find the students it names the same way. No screen state
   and no request: make({ html, render, fontUrl, cssLinked }) gives the functions; html and render are the page's htm and
   Preact; cssLinked: the page links NC_CSS as a style sheet (the phone) instead of having it put in a <style>.
   Loaded after shared/att-core.js (WD, dow, classLabelOf) and before attendance.js. The phone's copy
   (services/central-chat-sender/public/teacher/shared/) is made by scripts/sync_phone_shared.py: change this file
   and run the script. */
(function () {
  'use strict';
  function make(env) {
    const html = env.html, render = env.render, NC_FONT_URL = env.fontUrl || 'fonts/PretendardVariable.woff2';
    const { WD, dow, classLabelOf } = window.TMAttCore;
    // Up to 9 pictures and 12 MB; the server posts them as messages of three, each message under 5 MB.
    const NC_W = 720, NC_PAGE_H = 2000, NC_MAX_PAGES = 9, NC_MAX_BYTES = 12 * 1024 * 1024, NC_MESSAGE_PAGES = 3, NC_MESSAGE_BYTES = 5 * 1024 * 1024;
    const NC_SCALES = [2, 1.5, 1], NC_SIDE_MAX = 8000, NC_TEXT_MAX = 1000, NC_VIEW_FIT = 0.5, NC_THUMB_FIT = 0.11, NC_THUMBS = 3;
    // The card's one stylesheet: the preview, the capture and the drawn fallback all use this text. Colours are
    // app.css tokens only, with the meanings of the 종합 정리 card (SUMMARY-COLOR-01): red is a date, a time or a
    // deadline, navy a key word and the card's own head, orange a 주의.
    const NC_TOKENS = ['--tm-white', '--tm-faint', '--tm-ink', '--tm-ink2', '--tm-sub', '--tm-line', '--tm-frame', '--tm-fill', '--tm-ol-due', '--tm-ol-key', '--tm-ol-warn', '--tm-ol-warn-soft'];
    const NC_CSS = '.att-nc-stage{display:flex;flex-direction:column;gap:24px;align-items:flex-start;width:720px}'
      + '.att-nc-page{width:720px;display:flex;flex-direction:column;background:var(--tm-white);color:var(--tm-ink);font-family:"Pretendard Variable",Pretendard,"Malgun Gothic",sans-serif;'
      + 'font-size:23px;line-height:1.6;letter-spacing:-0.2px;word-break:keep-all;overflow-wrap:anywhere;text-align:left;overflow:hidden;box-sizing:border-box}'
      + '.att-nc-page *{box-sizing:border-box}'
      + '.att-nc-head{padding:26px 36px 22px;background:var(--tm-ol-key);color:var(--tm-white)}'
      + '.att-nc-head small{display:block;font-size:19px;font-weight:600;opacity:.85;margin:0 0 4px}'
      + '.att-nc-head h1{margin:0;font-size:38px;line-height:1.3;font-weight:800;letter-spacing:-0.6px;color:var(--tm-white)}'
      + '.att-nc-head h1 span{font-weight:600;opacity:.85;font-size:24px;margin-left:10px}'
      + '.att-nc-body{padding:8px 36px 12px}'
      + '.att-nc-item{display:flex;flex-wrap:wrap;gap:0 8px;padding:18px 0 16px;border-top:2px solid var(--tm-line)}'
      // A note's block: its title once, then its lines with no rule between them; a thicker rule where a block starts.
      + '.att-nc-item.att-nc-bs{border-top:3px solid var(--tm-frame)}'
      + '.att-nc-item.att-nc-in{border-top:0;padding-top:0}'
      + '.att-nc-item:first-child{border-top:0}'
      + '.att-nc-bh{flex:0 0 100%;margin:0 0 10px;padding:0;border:0;font-size:27px;line-height:1.4;font-weight:800;letter-spacing:-0.4px;color:var(--tm-ol-key)}'
      + '.att-nc-tx p.att-nc-sec{margin:6px 0 0;font-size:25px;font-weight:800;color:var(--tm-ol-key)}'
      // NOTICE-HEAD-02: the headline box, the 요약정리 card's .ol-hl at the picture's size (kind bold, gist under it, a small grey 요약 tag).
      + '.att-nc-hl{margin:0 0 4px;padding:14px 18px;background:var(--tm-white);border:2px solid var(--tm-line);border-radius:10px}'
      + '.att-nc-tx .att-nc-hl p.att-nc-hlt{margin:0;font-size:28px;line-height:1.45;font-weight:800;color:var(--tm-ink)}'
      + '.att-nc-tx .att-nc-hl p.att-nc-hls{margin:4px 0 0;font-size:23px;line-height:1.6;color:var(--tm-ink2)}'
      + '.att-nc-sum{display:inline-block;margin-left:10px;padding:0 8px;font-size:17px;font-weight:400;line-height:1.5;color:var(--tm-sub);background:var(--tm-fill);border:2px solid var(--tm-line);border-radius:6px;vertical-align:4px}'
      + '.att-nc-no{flex:none;min-width:32px;font-weight:800;color:var(--tm-ol-key)}'
      // OUTLINE-BULLET-01, the 요약정리 card's marks at this picture's letter size (23px to the card's 16px):
      // a filled 9px dot (--tm-ink2) for a line, a 12x3px dash (--tm-faint) for a line under it. Never the letter "·".
      + '.att-nc-no.att-nc-dot{position:relative}'
      + '.att-nc-dot:before{content:"";position:absolute;left:10px;top:calc(.8em - 4.5px);width:9px;height:9px;border-radius:50%;background:var(--tm-ink2)}'
      + '.att-nc-tx{flex:1;min-width:0}'
      + '.att-nc-tx p{margin:0 0 6px;white-space:pre-wrap}'
      + '.att-nc-tx p:last-child{margin-bottom:0}'
      + '.att-nc-type{display:inline-block;margin:0 0 6px;padding:1px 10px;font-size:17px;line-height:1.6;color:var(--tm-sub);background:var(--tm-fill);border-radius:6px}'
      + '.att-nc-d{color:var(--tm-ol-due);font-weight:800;border-bottom:3px solid var(--tm-ol-due)}'
      + '.att-nc-k{color:var(--tm-ol-key);font-weight:800}'
      + '.att-nc-hd{color:var(--tm-sub);font-size:19px;margin-right:10px;padding-right:10px;border-right:2px solid var(--tm-frame)}'
      // OUTLINE-WRITE-01: the note's own sentence under a line the review did not clear, and a line that may not be in the note.
      + '.att-nc-q{color:var(--tm-ink2)}.att-nc-inv{color:var(--tm-ol-warn);border-right-color:var(--tm-ol-warn)}'
      + '.att-nc-att{display:inline-block;margin-left:10px;padding:0 8px;font-size:17px;line-height:1.6;color:var(--tm-sub);background:var(--tm-fill);border-radius:6px}'
      + '.att-nc-nt{list-style:none;margin:2px 0 6px;padding:0}.att-nc-nt>li{position:relative;padding-left:28px;color:var(--tm-ink2)}'
      + '.att-nc-nt>li:before{content:"";position:absolute;left:4px;top:calc(.8em - 1.5px);width:12px;height:3px;background:var(--tm-faint)}'
      + '.att-nc-nt>li.att-nc-w{padding-left:0}.att-nc-nt>li.att-nc-w:before{display:none}'
      + '.att-nc-w>em{margin-right:8px;padding:0 8px;font-style:normal;font-size:17px;font-weight:700;color:var(--tm-ol-warn);background:var(--tm-ol-warn-soft);border:2px solid var(--tm-ol-warn);border-radius:6px}'
      // A table of the note, as a real table (never text with bars). Its letters shrink to fit the card
      // (NC_TB_SIZES); only when the smallest size is still too wide may a word break (att-nc-tbw).
      + '.att-nc-tw{padding:10px 0 4px}'
      + '.att-nc-tc{margin:0 0 6px;font-size:18px;line-height:1.5;font-weight:700;color:var(--tm-ink)}'
      + '.att-nc-tb{width:100%;border-collapse:collapse;table-layout:auto;font-size:19px;line-height:1.45;overflow-wrap:normal}'
      + '.att-nc-tb.att-nc-tbw{overflow-wrap:anywhere}'
      + '.att-nc-tb th,.att-nc-tb td{padding:6px 8px;border:2px solid var(--tm-frame);text-align:left;vertical-align:top;font-weight:400}'
      + '.att-nc-tb th{background:var(--tm-fill);font-weight:700;text-align:center;vertical-align:middle}'
      + '.att-nc-tb td.att-nc-sh{background:var(--tm-fill)}'
      + '.att-nc-tb .att-nc-d{border-bottom-width:2px}'
      + '.att-nc-tb .att-nc-nw{white-space:nowrap;width:1%}.att-nc-tb.att-nc-tbx .att-nc-nw{white-space:normal;width:auto}'
      // A table whose rows and columns the record does not tell: one paragraph a line, a label paragraph bold. No lines are drawn that the note did not have.
      + '.att-nc-tb.att-nc-tbl td{border:0;padding:1px 0}.att-nc-tb.att-nc-tbl td.att-nc-sh{background:none;font-weight:700;padding-top:8px}'
      + '.att-nc-foot{padding:14px 36px 18px;border-top:2px solid var(--tm-line);font-size:18px;color:var(--tm-sub);text-align:right}';
    const NC_HOLDER_IDLE = 'position:absolute;left:0;top:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none';
    // Parked far below the window for the capture: the clip reaches it beyond the viewport. Chromium still shows the
    // clip in the window while it captures; bridge.py _card_cover() holds a still picture over the view for that time.
    const NC_HOLDER_SHOT = 'position:absolute;left:0;top:5000px;width:720px;overflow:visible;pointer-events:none';
    // A date or a time in a sentence: "11월 27일(금) 16:30", "12월 3일 7시 30분", "11/27(금)".
    const NC_DATE = /(\d{1,2}월\s*\d{1,2}일(?:\s*\([월화수목금토일]\))?(?:\s*(?:오전|오후))?(?:\s*\d{1,2}(?::\d{2}|시(?:\s*\d{1,2}분)?))?|\d{1,2}\/\d{1,2}\([월화수목금토일]\)(?:\s*\d{1,2}:\d{2})?)/;
    const ncMarked = text => String(text).split(NC_DATE).map((part, i) => (i % 2 ? html`<span class="att-nc-d">${part}</span>` : part));
    const ncDay = today => Number(today.slice(5, 7)) + '월 ' + Number(today.slice(8, 10)) + '일(' + WD[dow(today)] + ')';
    const NC_TB_SIZES = [19, 17, 15];  // CSS px of a table's letters, largest that fits first; 15 is the floor
    const NC_SHORT = 12;               // letters: a table column with no longer line anywhere does not wrap
    const ncTableOk = t => !!t && typeof t === 'object' && Number.isInteger(t.rows) && Number.isInteger(t.cols) && Number.isInteger(t.head) && Array.isArray(t.cells)
      && t.rows > 0 && t.head >= 0 && t.head < t.rows && t.cells.every(c => c && Number.isInteger(c.r) && Number.isInteger(c.c) && Number.isInteger(c.rs) && Number.isInteger(c.cs) && Array.isArray(c.lines));
    // Header rows that can be repeated on a later picture: none when a header cell reaches into the body.
    const ncHead = t => (t.cells.some(c => c.r < t.head && c.r + c.rs > t.head) ? 0 : t.head);
    const ncBodyRows = t => t.rows - ncHead(t);
    // The next body row after `at` where the table may be cut: no merged cell crosses it.
    function ncSafeNext(t, at) {
      const head = ncHead(t), n = t.rows - head;
      for (let to = at + 1; to < n; to++) if (!t.cells.some(c => c.r < head + to && c.r + c.rs > head + to)) return to;
      return n;
    }
    function NcTable(p) {
      const t = p.t, head = ncHead(t), look = p.look || {};
      // A column whose every cell is short ("1-2반", "11월 27일(금)") keeps each cell on one line and takes only the width
      // it needs; the long columns share the rest. Dropped (att-nc-tbx) only when the table would not fit otherwise.
      const long = new Set(), seen = new Set();
      if (t.list !== true) t.cells.forEach(c => { for (let k = c.c; k < c.c + c.cs; k++) { seen.add(k); if (c.cs > 1 || c.lines.some(line => String(line).length > NC_SHORT)) long.add(k); } });
      const tight = c => c.cs === 1 && seen.has(c.c) && !long.has(c.c);
      const row = (r, Tag) => html`<tr key=${r}>${t.cells.filter(c => c.r === r).sort((a, b) => a.c - b.c).map(c => html`<${Tag} key=${c.c} rowSpan=${c.rs > 1 ? c.rs : null} colSpan=${c.cs > 1 ? c.cs : null}
        class=${[Tag === 'td' && c.shade ? 'att-nc-sh' : '', tight(c) ? 'att-nc-nw' : ''].filter(Boolean).join(' ') || null}>${c.lines.map((line, i) => html`<div key=${i}>${ncMarked(line)}</div>`)}</${Tag}>`)}</tr>`;
      const span = (a, b, Tag) => { const out = []; for (let r = a; r < b; r++) out.push(row(r, Tag)); return out; };
      return html`<div class="att-nc-tw" data-tb=${p.k}>${t.caption ? html`<p class="att-nc-tc">${t.caption}</p>` : null}
        <table class=${'att-nc-tb' + (t.list === true ? ' att-nc-tbl' : '') + (look.wrap ? ' att-nc-tbw' : '') + (look.loose ? ' att-nc-tbx' : '')} style=${look.fs ? 'font-size:' + look.fs + 'px' : null}>${head ? html`<thead>${span(0, head, 'th')}</thead>` : null}
          <tbody>${span(head + p.from, head + p.to, 'td')}</tbody></table></div>`;
    }
    // One sentence of a saved 종합 정리: its marks as they were saved (red a date or deadline, navy a key word),
    // the small heading the note wrote above it, and the file it was read from.
    const ncRuns = runs => runs.map((run, i) => (run.m === 'd' ? html`<span key=${i} class="att-nc-d">${run.t}</span>` : run.m === 'k' ? html`<span key=${i} class="att-nc-k">${run.t}</span>` : run.t));
    const ncLine = x => [x.head ? html`<span class=${'att-nc-hd' + (x.inv ? ' att-nc-inv' : '')}>${x.head}</span>` : null, ncRuns(x.runs), x.file ? html`<span class="att-nc-att">${'첨부 · ' + x.file}</span>` : null];
    const ncUnder = notes => (notes && notes.length ? html`<ul class="att-nc-nt">${notes.map((n, i) => html`<li key=${i} class=${n.warn ? 'att-nc-w' : null}>${n.warn ? html`<em>주의</em>` : null}${ncLine(n)}</li>`)}</ul>` : null);
    const NC_DOT = 'dot';  // a line that is not a step in order: drawn as the CSS dot, no letter
    const ncMark = (ordered, i) => (!ordered ? NC_DOT : i < 20 ? String.fromCharCode(0x2460 + i) : '(' + (i + 1) + ')');
    // One item of the card: a sentence of the note with what stands under it, or a deadline its sentences do not tell.
    function ncText(it) {
      if (it.kind === 'sec') return html`<p class="att-nc-sec">${it.text}</p>`;
      if (it.kind === 'hl') return html`<div class="att-nc-hl"><p class="att-nc-hlt">${it.hl.kind}<small class="att-nc-sum">요약</small></p><p class="att-nc-hls">${it.hl.gist}</p></div>`;
      if (it.kind === 'due') return html`<p>${it.plain ? it.due : html`<span class="att-nc-d">${it.due}</span>`}</p>`;
      return it.kind === 'line' ? [html`<p class=${it.line.q ? 'att-nc-q' : null}>${ncLine(it.line)}</p>`, ncUnder(it.line.notes)] : null;
    }
    // items are pieces: a whole item, or (a table too long for one picture) its first rows, then "이어서" pieces with
    // the header rows again.
    function NcPage(p) {
      const fonts = p.fonts || {};
      return html`<article class="att-nc-page"><header class="att-nc-head">${p.cls ? html`<small>${p.cls}</small>` : null}
          <h1>${p.title}${p.total > 1 ? html`<span>${p.no + '/' + p.total}</span>` : null}</h1></header>
        <div class="att-nc-body">${p.items.map(it => html`<section class=${'att-nc-item' + (it.cls || '')} key=${it.key || it.id}>${it.head && !it.cont ? html`<h2 class="att-nc-bh">${it.head}</h2>` : null}${it.kind === 'table' ? null : html`<span class=${'att-nc-no' + (it.no === NC_DOT ? ' att-nc-dot' : '')}>${it.no === NC_DOT ? null : it.no}</span>`}
          <div class="att-nc-tx">${it.cont ? html`<span class="att-nc-type">이어서</span>` : ncText(it)}
            ${(it.parts || []).map(x => html`<${NcTable} key=${x.k + ':' + x.from} k=${it.id + ':' + x.k} t=${x.t} from=${x.from} to=${x.to} look=${fonts[it.id + ':' + x.k]} />`)}</div></section>`)}</div>
        ${p.total > 1 ? html`<footer class="att-nc-foot">${p.no + ' / ' + p.total}</footer>` : null}</article>`;
    }
    const NC_SIDE = { '학생': 'students', '학부모': 'parents' };
    /* ---------- 「선생님에게 쓴 줄」 (FAMILY-NOTICE-01 Revision 3, owner 2026-12-15 「당연히 나한테 쪽지에서 나한테 보낸 건데, 왜 그걸
       학부모한테 보내? … 당연히 접어두기고」, then 「둘 다 해」) ----------
       What a note says to its teachers stays out of what students and parents get, in the 알림장 picture and in the 안내장
       alike (NOTICE-SAME-01): both ask ncTeacher(). Nothing is thrown away; the teacher can put the lines in. A line is
       the teachers' own when
         - it is a step (or a table) of a 할 일 that is the teacher's: a task the 요약정리 did not title 「학생에게 안내하기」 or
           「학생에게서 걷기」, or
         - the 요약정리 keeps it under 배경·이유, 대상 교사 or 진행 현황, or
         - its own words show it: a bare greeting, 「교무부입니다」, 선생님들/샘들, 「선생님께서(는) … 주세요」, 출석부함, 수합, who
           supervises an exam.
       Never when it tells the teacher to pass something on to students or parents (「학부모에게 … 안내 부탁드립니다」): that is
       the notice itself (NOTICE-RELAY-01). A request ending alone (주시기 바랍니다, 부탁드립니다, 안내드립니다) says nothing of the
       reader: notes to parents end that way too. */
    const NC_STUDENT_TASKS = new Set(['학생에게 안내하기', '학생에게서 걷기']);   // structure_summary STUDENT_TASK_TITLE, STUDENT_COLLECT_TITLE
    const NC_TEACHER_SUBS = new Set(['배경·이유', '대상 교사', '진행 현황']);
    const NC_REQUEST = /(주세요|주십시오|주시기|주시면|부탁|바랍니다)/;
    const NC_TEACHER_WORDS = /(샘들|선생님들|출석부함|수합|정감독|부감독|감독\s?(배정|배치|시간표|교사[는께]))/;
    const NC_GREETING = /^(안녕하세요|안녕하십니까|감사합니다|수고하십시오|수고\s?많으십니다)[\s.!~^]*$/, NC_DEPARTMENT = /^.{0,14}(부|부서|팀)\s?입니다[\s.!~^]*$/;
    const NC_PASS_ON = /(학생|아이|학부모|보호자|자녀|가정)[가-힣]{0,2}\s?(에게|한테|께|에)(?!\s?(서|받))[^\n]*(안내|전달|공지|말씀|알려|알리|지도|당부|전해|배부|나눠|나누어|독려|홍보)/;
    const NC_PASS_SO = /(학생|아이|학부모|보호자)[^.\n]{0,80}?(도록|게끔)\s?(안내|지도|전달|공지|당부|말씀|알려|전해)/;
    const ncSaid = line => [line.head || '', line.runs.map(r => r.t).join('')].join(' ').trim();
    const ncPassOn = line => { const said = ncSaid(line); return NC_PASS_ON.test(said) || NC_PASS_SO.test(said); };
    // Whether a line of item x (a table: line null) is the teachers' own. A line about a named student goes to that
    // student only, so its words are not judged; the place the 요약정리 gave it still is.
    function ncTeacher(x, line) {
      if (line ? ncPassOn(line) : x.k === 'task' && x.steps.some(ncPassOn)) return false;
      if (x.own || NC_TEACHER_SUBS.has(x.sub)) return true;
      if (!line || x.k === 'task' || (x.nm && x.nm.named)) return false;
      const said = ncSaid(line);
      return NC_GREETING.test(said) || NC_DEPARTMENT.test(said) || NC_TEACHER_WORDS.test(said) || (/선생님께서/.test(said) && NC_REQUEST.test(said));
    }
    // Item x as two items of the same shape, each null when it has nothing: what goes out, and the teachers' own.
    function ncSplit(x) {
      if (x.k === 'sec') return [x, null];
      if (x.k === 'line') return ncTeacher(x, x.line) ? [null, x] : [x, null];
      const mine = ncTeacher(x, null);
      if (x.k !== 'task') return mine ? [null, x] : [x, null];
      const steps = x.steps.filter(s => !ncTeacher(x, s)), own = x.steps.filter(s => ncTeacher(x, s)), made = (list, tables, due) => (list.length || tables.length ? { ...x, steps: list, tables, due } : null);
      // The deadline is the task's: it stays with the teachers' steps when there are any.
      return [made(steps, mine ? [] : x.tables, own.length ? '' : x.due), made(own, mine ? x.tables : [], x.due)];
    }
    // The notes whose folded lines the teacher put in (알림장: [넣기]), by the note's server key, while this page is open.
    const ncIn = new Set(), ncInKey = note => note.serverKey || note.key;
    const ncPutIn = (note, on) => { if (on) ncIn.add(ncInKey(note)); else ncIn.delete(ncInKey(note)); };
    const ncHasIn = note => ncIn.has(ncInKey(note));
    // The items as they go out now, and how many of their lines are the teachers' own.
    const ncOpen = (note, items) => (ncHasIn(note) ? items : items.map(x => ncSplit(x)[0]).filter(Boolean));
    // The teachers' own lines as plain text, one a line (a table: its cells), for the teacher to read before putting them in.
    const ncFoldedSaid = items => ncItems({ key: '', headline: null, items: [] }, items.map(x => ncSplit(x)[1]).filter(Boolean)).map(it => (it.kind === 'line' ? ncSaid(it.line) : it.kind === 'due' ? it.due
      : it.tables.map(t => [t.caption || ''].concat(t.cells.map(c => c.lines.join(' '))).filter(Boolean).join(' | ')).join(' / ')));
    const ncFolded = items => ncFoldedSaid(items).length;
    // What one row of the 알림장 draws of a note: `raw` as the note has it, `items` without the teachers' own lines.
    const ncPart = (note, raw) => ({ note, raw, get items() { return ncOpen(note, raw); } });
    /* NOTICE-TITLE-01 (owner 2026-12-15 「제목 자체는 전혀 학부모한테 안내할 거리가 안 되잖아」, 「둘 다 해」): what a note is called in the
       알림장, the 안내장 and the send log: its headline's kind (NOTICE-HEAD-02), else its first line for everyone, else
       「안내」. Never the note's own subject (note.title), which its sender wrote to teachers. */
    const NC_TITLE_MAX = 60, NC_TITLE_NONE = '안내';
    const ncCut = text => { const said = String(text || '').replace(/\s+/g, ' ').trim(); return said.length > NC_TITLE_MAX ? said.slice(0, NC_TITLE_MAX - 1) + '…' : said; };
    function ncTitle(note) {
      if (note.headline) return note.headline.kind;
      const first = ncOpen(note, note.items.filter(x => x.nm && !x.nm.named)).flatMap(x => (x.k === 'line' ? [x.line] : x.k === 'task' ? x.steps : []))[0];
      return (first && ncCut(first.runs.map(r => r.t).join(''))) || NC_TITLE_NONE;
    }
    // The same for the teacher's own lists: a note with nothing for everyone is called by whatever line it has, so it can
    // be told apart there. Never drawn into a picture and never sent.
    function ncName(note) {
      const title = ncTitle(note);
      if (note.headline || title !== NC_TITLE_NONE) return title;
      const lines = note.items.flatMap(x => (x.k === 'line' ? [x.line] : x.k === 'task' ? x.steps : [])), said = lines.map(ncSaid);
      return ncCut(said.find(t => t && !NC_GREETING.test(t) && !NC_DEPARTMENT.test(t)) || '') || NC_TITLE_NONE;
    }
    // The lines of a note for one reader (the class, or the parents): marked for that reader, or for both (no mark).
    // A line that names a student (ncMarkNames) is never among them: it goes 1:1 to those students only, and the
    // guardians of those students do not get it. A line that was not checked against the roster is left out too.
    // ncAll: those lines with the teachers' own among them; ncOwn: what goes out (ncOpen).
    const ncAll = (note, reader) => note.items.filter(x => x.nm && !x.nm.named && (!x.to || x.to === reader));
    const ncOwn = (note, reader) => ncOpen(note, ncAll(note, reader));
    const ncFor = (note, reader) => ncOwn(note, reader).some(x => x.k !== 'sec');
    // A note with only teachers' lines for this reader: listed grey, never sent.
    const ncQuiet = (note, reader) => !ncFor(note, reader) && ncFolded(ncAll(note, reader)) > 0;
    // The notes of today whose notice for this reader is in this state, in the order they were read. A reader the teacher
    // switched off (연결 → Brity 메신저) has none.
    const ncWith = (daily, reader, state) => (daily && daily.switches[reader] ? daily.notes.filter(n => n[NC_SIDE[reader]].state === state && ncFor(n, reader)) : []);
    // Guardians an earlier send did not reach: not accepted, not tried, or with an address only since then. Never one that
    // got it, and never one whose result is unknown.
    const ncLeft = (s, guardians) => (s.state === 'sent' && s.counts && s.requestId ? Math.min(guardians, s.counts.rejected + s.counts.notAttempted + Math.max(0, guardians - s.counts.recipients)) : 0);
    // The card's items out of one note: the given lines of it (ncOwn, or the named lines of a 개인톡 row), under the note's
    // headline box, or without one under ncTitle (NOTICE-TITLE-01: never the note's subject), and nothing else (owner
    // 2026-11-25: no small names like 내용 or 학부모 안내, nothing to sort out).
    const ncFlat = text => String(text || '').replace(/\s+/g, '');
    const ncWords = line => line.runs.map(r => r.t).join('') + ' ' + (line.notes || []).map(ncWords).join(' ');
    function ncItems(note, own) {
      const items = [], head = note.headline ? '' : ncTitle(note);
      let n = 0;
      const push = it => { items.push({ ...it, id: note.key + ':' + n, head: n ? '' : head, cls: n ? ' att-nc-in' : ' att-nc-bs' }); n += 1; };
      // A heading is drawn only when a line of its part is drawn for this reader (a part of named lines only has none).
      own = own.filter((x, i) => x.k !== 'sec' || (own[i + 1] && own[i + 1].k !== 'sec'));
      // NOTICE-HEAD-02: the part of a note opens with its headline, under the note's title and before everything else
      // (greetings included), for every reader alike. Below it the lines keep NOTICE-FULL-01's order and headings.
      if (note.headline && own.length) push({ kind: 'hl', no: '', hl: note.headline, tables: [] });
      own.forEach(x => {
        if (x.k === 'sec') push({ kind: 'sec', no: '', text: x.text, tables: [] });
        if (x.k === 'line') push({ kind: 'line', no: NC_DOT, line: x.line, tables: [] });
        if (x.k === 'task') {
          const told = ncFlat(x.steps.map(ncWords).join(' ')).indexOf(ncFlat(x.due).replace(/까지$/, '')) >= 0;
          if (x.due && !told) push({ kind: 'due', no: '', due: x.due, plain: x.duePlain, tables: [] });
          x.steps.forEach((s, i) => push({ kind: 'line', no: ncMark(x.ordered && x.steps.length > 1, i), line: s, tables: [] }));
        }
        x.tables.forEach(t => push({ kind: 'table', no: '', tables: [t] }));
      });
      // A note without a headline is titled by its first sentence. When a line of the card already says it, the heading is
      // left out so the sentence shows once (SHORT-NOTICE-01).
      const first = items[0], name = first ? ncFlat(first.head).replace(/(…|\.{3})$/, '') : '';
      if (name && items.some(it => it.kind === 'line' && ncFlat(it.line.runs.map(r => r.t).join('')).startsWith(name))) first.head = '';
      return items;
    }
    // An address inside a picture cannot be tapped: every http(s) address of the items goes into the text that is sent with it.
    function ncUrls(items) {
      const found = [], take = text => (String(text || '').match(/https?:\/\/[^\s<>"'`)\]}]+/g) || []).forEach(u => { const url = u.replace(/[.,;:!?]+$/, ''); if (url.length > 10 && found.indexOf(url) < 0) found.push(url); });
      const line = x => { if (x) { take(x.runs.map(r => r.t).join('')); (x.notes || []).forEach(line); } };
      items.forEach(it => { line(it.line); it.tables.forEach(t => t.cells.forEach(c => c.lines.forEach(take))); });
      return found.slice(0, 10);
    }
    function ncHolder() {
      let holder = document.getElementById('att-nc-holder');
      if (!holder) {
        // The phone links NC_CSS as a file (its page takes no inline style: scripts/sync_phone_shared.py notice-card.css).
        if (!env.cssLinked) { const style = document.createElement('style'); style.id = 'att-nc-style'; style.textContent = NC_CSS; document.head.appendChild(style); }
        holder = document.createElement('div');
        holder.id = 'att-nc-holder'; holder.setAttribute('aria-hidden', 'true'); holder.style.cssText = NC_HOLDER_IDLE;
        holder.appendChild(document.createElement('div')).className = 'att-nc-stage';
        document.body.appendChild(holder);
      }
      return holder;
    }
    // Pages of at most NC_PAGE_H CSS px, cut between items; a table that cannot stay whole is cut between its rows
    // (never through a merged cell) and goes on with its header rows. The stage keeps the pages for the capture.
    function ncLayout(card) {
      const stage = ncHolder().firstChild;
      if (!card.items.length) { render(null, stage); return { groups: [], sizes: [], fonts: {} }; }
      const whole = it => ({ ...it, key: it.id, cont: false, parts: (it.tables || []).map((t, k) => ({ t, k, from: 0, to: ncBodyRows(t) })) });
      render(html`<${NcPage} cls=${card.cls} title=${card.title} items=${card.items.map(whole)} no=${1} total=${2} />`, stage);
      const page = stage.firstElementChild, body = getComputedStyle(page.querySelector('.att-nc-body'));
      // Fractions of a px are kept: rounded rows of a long table would add up to a page that is too tall.
      const tallOf = el => el.getBoundingClientRect().height;
      const chrome = tallOf(page.querySelector('.att-nc-head')) + tallOf(page.querySelector('.att-nc-foot')) + parseFloat(body.paddingTop) + parseFloat(body.paddingBottom);
      // Each table's letters: the largest size at which no word has to break.
      const fonts = {};
      [...page.querySelectorAll('.att-nc-tw')].forEach(box => {
        const tb = box.querySelector('table'), wide = () => tb.offsetWidth > box.clientWidth + 1;
        let fs = NC_TB_SIZES[0], wrap = false, loose = false;
        tb.classList.remove('att-nc-tbw'); tb.classList.remove('att-nc-tbx');
        for (const size of NC_TB_SIZES) { fs = size; tb.style.fontSize = size + 'px'; if (!wide()) break; }
        if (wide()) { wrap = true; tb.classList.add('att-nc-tbw'); }
        if (wide()) { loose = true; tb.classList.add('att-nc-tbx'); }   // still too wide: the short columns may wrap too
        fonts[box.getAttribute('data-tb')] = { fs, wrap, loose };
      });
      const sum = (list, a, b) => list.slice(a, b).reduce((x, y) => x + y, 0);
      // The items as they measure. An item holds at most one table, and nothing else when it does.
      const measured = [...page.querySelectorAll('.att-nc-item')].map((el, i) => {
        const it = card.items[i], css = getComputedStyle(el), box = el.querySelector('.att-nc-tw'), rows = box ? [...box.querySelectorAll('tbody > tr')].map(tallOf) : [];
        return { it, tall: tallOf(el), box: box ? tallOf(box) : 0, rows, pad: parseFloat(css.paddingTop) + parseFloat(css.paddingBottom) + parseFloat(css.borderTopWidth),
          cut: rows.length > 1 && ncSafeNext(it.tables[0], 0) < rows.length };
      });
      // fill: a table starts where there is room left and goes on over the next picture. Else it starts on a new one when it fits one whole.
      const place = fill => {
        const out = [[]], last = () => out[out.length - 1];
        let used = chrome;
        const turn = () => { out.push([]); used = chrome; };
        measured.forEach(m => {
          if (used + m.tall <= NC_PAGE_H || !m.cut || (!fill && chrome + m.tall <= NC_PAGE_H)) {
            if (last().length && used + m.tall > NC_PAGE_H) turn();
            last().push(whole(m.it)); used += m.tall; return;
          }
          const t = m.it.tables[0], rows = m.rows.length, fixed = m.box - sum(m.rows, 0, rows);
          let from = 0, n = 0;
          while (from < rows) {
            let to = from, h = (n ? m.pad + 40 : m.tall - m.box) + fixed;
            while (to < rows) {
              const next = ncSafeNext(t, to), add = sum(m.rows, to, next);
              if (used + h + add > NC_PAGE_H && (to > from || last().length)) break;   // an empty picture takes at least one row
              h += add; to = next;
            }
            if (to > from) { last().push({ ...m.it, key: m.it.id + '#' + n, cont: n > 0, parts: [{ t, k: 0, from, to }] }); used += h; from = to; n += 1; }
            if (from < rows) turn();
          }
        });
        return out;
      };
      // The fewest pictures; when both come to the same number, a table stays whole.
      const neat = place(false), full = place(true), groups = full.length < neat.length ? full : neat;
      render(groups.map((g, n) => html`<${NcPage} key=${n} cls=${card.cls} title=${card.title} items=${g} fonts=${fonts} no=${n + 1} total=${groups.length} />`), stage);
      // Whole CSS px: every capture path gets the same size.
      const sizes = [...stage.children].map(el => { el.style.height = ''; const tall = Math.ceil(el.getBoundingClientRect().height); el.style.height = tall + 'px'; return { w: NC_W, h: tall }; });
      return { groups, sizes, fonts };
    }
    function ncPngSize(b64) {
      try {
        const bin = atob(String(b64).slice(0, 44)), n = i => ((bin.charCodeAt(i) << 24) | (bin.charCodeAt(i + 1) << 16) | (bin.charCodeAt(i + 2) << 8) | bin.charCodeAt(i + 3)) >>> 0;
        return bin.slice(1, 4) === 'PNG' ? { w: n(16), h: n(20) } : null;
      } catch (_) { return null; }
    }
    const ncBytes = b64 => Math.floor(b64.length * 3 / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
    let ncFontUrl;
    // The card font as a data: URL, or '' (the picture is then not drawn). Only a font that came is kept: a failed
    // fetch (an error answer included) is tried again by the next picture.
    async function ncFont() {
      if (ncFontUrl) return ncFontUrl;
      try {
        const res = await fetch(NC_FONT_URL);
        if (!res.ok) return '';
        const blob = await res.blob();
        ncFontUrl = await new Promise((done, fail) => { const f = new FileReader(); f.onload = () => done(String(f.result || '')); f.onerror = fail; f.readAsDataURL(blob); });
      } catch (_) { ncFontUrl = ''; }
      return ncFontUrl;
    }
    // Whether the card font is in, waiting for it first. A page that measures the card before its font is in breaks
    // its lines with another font, and the picture (drawn in the card font) is cut: lay out only after this says true.
    async function ncFontReady() {
      const fonts = document.fonts;
      if (!fonts || typeof fonts.load !== 'function') return true;
      try { await fonts.load('16px "Pretendard Variable"'); } catch (_) { return false; }
      return fonts.check('16px "Pretendard Variable"');
    }
    // The second way to a PNG, with no help from the app: the page as an SVG foreignObject drawn on a canvas.
    // It runs only with the font inside the SVG: without it the lines would break elsewhere and text could be cut.
    async function ncDraw(el, scale, font) {
      const cs = getComputedStyle(document.documentElement), w = el.offsetWidth, tall = el.offsetHeight;
      const css = '@font-face{font-family:"Pretendard Variable";src:url("' + font + '") format("woff2-variations");font-weight:45 920}\n'
        + ':root{' + NC_TOKENS.map(t => t + ':' + cs.getPropertyValue(t).trim()).join(';') + '}\n' + NC_CSS;
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w * scale + '" height="' + tall * scale + '" viewBox="0 0 ' + w + ' ' + tall + '">'
        + '<foreignObject x="0" y="0" width="' + w + '" height="' + tall + '"><div xmlns="http://www.w3.org/1999/xhtml"><style>' + css.replace(/</g, '&lt;') + '</style>'
        + new XMLSerializer().serializeToString(el) + '</div></foreignObject></svg>';
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(w * scale); canvas.height = Math.round(tall * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png').split(',')[1] || '';
    }
    // PNGs (base64) of the stage's pages at one scale, or null. First the app's own screenshot of the WebView
    // (ctx.opts.captureCard, CoreWebView2 DevTools Page.captureScreenshot); if that gives nothing usable, ncDraw.
    let ncShots = 0, ncFlow = '';
    async function ncShoot(ctx, scale) {
      const holder = ncHolder(), root = document.documentElement;
      if (ncShots++ === 0) ncFlow = root.style.overflow;
      try {
        if (document.fonts && document.fonts.ready) await document.fonts.ready;
        holder.style.cssText = NC_HOLDER_SHOT; root.style.overflow = 'hidden';
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        const pages = [...holder.firstChild.children];
        const clips = pages.map(el => { const r = el.getBoundingClientRect(); return { x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height }; });
        const fits = list => Array.isArray(list) && list.length === pages.length && list.every((b64, i) => {
          const size = typeof b64 === 'string' ? ncPngSize(b64) : null;
          return !!size && Math.abs(size.w - NC_W * scale) <= 2 && Math.abs(size.h - clips[i].height * scale) <= 3;
        });
        if (typeof ctx.opts.captureCard === 'function') {
          try {
            let factor = scale;
            for (let turn = 0; turn < 2; turn++) {
              const out = await ctx.opts.captureCard(clips, factor), list = out && out.images;
              if (fits(list)) return { images: list, how: 'window' };
              const size = Array.isArray(list) && typeof list[0] === 'string' ? ncPngSize(list[0]) : null;
              if (!size || !size.w) break;
              factor = factor * NC_W * scale / size.w;  // a display scale other than 100% multiplies the clip scale: ask once more
            }
          } catch (error) { console.error(error); }
        }
        const font = await ncFont();
        if (!font) return null;
        const drawn = [];
        for (const el of pages) drawn.push(await ncDraw(el, scale, font));
        return fits(drawn) ? { images: drawn, how: 'drawn' } : null;
      } catch (error) { console.error(error); return null; }
      finally { if (--ncShots === 0) { holder.style.cssText = NC_HOLDER_IDLE; root.style.overflow = ncFlow; } }
    }
    // The server's limits: 12 MB in all, and 5 MB for the three pictures of one message.
    function ncFits(images) {
      const sizes = images.map(ncBytes), sum = list => list.reduce((a, b) => a + b, 0);
      if (sum(sizes) > NC_MAX_BYTES) return false;
      for (let at = 0; at < sizes.length; at += NC_MESSAGE_PAGES) if (sum(sizes.slice(at, at + NC_MESSAGE_PAGES)) > NC_MESSAGE_BYTES) return false;
      return true;
    }
    // The largest scale whose pictures fit those limits (and 8000 px a side).
    async function ncPictures(ctx, sizes) {
      let tried = false;
      for (const scale of NC_SCALES) {
        if (sizes.some(z => z.h * scale > NC_SIDE_MAX)) continue;
        tried = true;
        const shot = await ncShoot(ctx, scale);
        if (!shot) return { failed: true };
        if (ncFits(shot.images)) return { images: shot.images, scale, how: shot.how };
      }
      return tried ? { tooBig: true } : { tooTall: true };
    }
    /* NOTICE-PERSONAL-01, review 2026-11-27; PARENT-NOTICE-04 reviews 2026-12-16 (PN-01 to 03, R2-01 to 05, R2-11, R3): which
       lines of a notice name a student. The window decides this from the class roster and never trusts the AI alone: a line
       or a table that names a student never goes to the whole class, whatever the outline says (and an outline made before
       RULES_REV 9 says nothing). Every line, step, table and under-line is read by itself: the words drawn with it (head
       and sentence; a table: every cell), then the note's own words it was written from (src), then the file it was read from.
       A name in them is an enrolled student's full name (ncMentions):
         three letters or more count wherever they stand; two letters only as a whole name: no Hangul letter before it (a
         number's 번/반/학년 may stand there), and after it the end, a letter that is not Hangul, or one of NC_NAME_TAILS;
         with blanks between its letters (「김 민준」, 「김 민 준은」) it is the same name, never across a line break and never
         from inside a word (「전액이 지원됩니다」). Where those letters are everyday words as well (「이 건은」, 「한 가지」,
         「이 가을에」: ncWordlike), only a word for a person after it, a number before it or a place of its own makes it
         surely the student; else the line is held.
       What overrules a name, so that the line is for nobody (「명단에 없는 이름」, odd):
         the name is listed by the outline and not on the roster; it belongs to a student who is not enrolled any more, to
         one taken off the roster under another number, or to two students (ncRoster);
         a number, class, grade or 학번 that is not the student's own is written with it: before it, after it, in brackets
         (ncAgrees), or in the cells the table keeps them in (ncTableNames);
         another class is named over it: the table's caption or title row, the heading, the small heading of the line, the
         note's headline or subject (ncClassOf), unless the student's own class is written with the name;
         the line says everybody but that student (NC_BUT).
       And who is meant without a full name is never everyone: a given name alone (「민준이 어머니께」), a masked one
       (「김○준 학부모님」), a number alone (「7번 학생」, a table of numbers) is that student where the note names them in full,
       else nobody.
       Only what names somebody is held: a line, a table, a row of it. ncMarkNames says who gets what, and that the class
       part of a note with a person anywhere in it waits for the teacher. */
    const NC_NAME_TAILS = ['에게', '한테', '학생', '이랑', '으로', '은', '는', '이', '가', '을', '를', '의', '와', '과', '도', '만', '께', '랑', '군', '양', '님', '씨', '에', '로'];
    const ncHangul = c => !!c && c >= '가' && c <= '힣';
    // The 대상 rows of the 학생·학부모 안내 box (structure_summary SECTIONS).
    const NC_WHO_SUB = '대상';
    const ncNormal = v => String(v || '').normalize('NFC'), ncFlatName = v => ncNormal(v).replace(/\s/g, ''), ncEsc = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const NC_SURNAMES = '김이박최정강조윤장임한오서신권황안송류유전홍고문양손배백허남심노하곽성차주우구민진나지엄채원천방공현함변염여추도소석선설마길연위표명기반왕금옥육인맹제모탁국어은편용';
    const NC_SURNAMES2 = ['남궁', '황보', '제갈', '사공', '선우', '서문', '독고', '동방'];
    // Surnames that are words of their own, and given names that are: together they read as everyday Korean (「이 가을」), and
    // such a given name alone is the student only beside a word for a person (「지수 어머니께」, not 「지원 학생」).
    const NC_LONE = '이한전현안양신조차반주도여', NC_EVERYDAY = new Set(['우리', '하나', '가을', '여름', '겨울', '새봄', '보람', '나라', '이슬', '하늘', '바다', '사랑', '소리', '아침', '새벽', '하루', '마음', '나무', '미래', '자리', '시간', '주일',
      '지원', '주연', '지혜', '은혜', '정의', '우수', '도움', '시원', '보은', '나래', '다음', '유리', '수지', '기쁨', '영광', '지수', '미소', '장미', '보라', '진주', '세계', '수리', '우주', '정도', '소개', '소식', '기회', '경우', '결과', '대표', '선도', '지도', '신입', '재학', '전체', '참가', '신청', '희망',
      '지금', '가람', '미리', '자연', '은하', '정말', '주의', '안전', '수학', '영어', '국어', '체육', '음악', '미술', '과학', '사회', '도덕']);
    const ncWordlike = name => NC_LONE.includes(name[0]) && (name.length === 2 || NC_EVERYDAY.has(name.slice(1)));
    // The given name of a full name, when it can mean the student by itself ('' else), and whether it does with `rest` after it.
    const ncGiven = full => { const name = ncFlatName(full), own = name.slice(name.length > 3 && NC_SURNAMES2.some(x => name.startsWith(x)) ? 2 : 1); return own.length >= 2 && !/^(?:우리|전체|다음|지금)$/.test(own) ? own : ''; };
    const NC_CALLED = /^(?:이?\s?(?:학생(?!회|부|증)|군(?![가-힣])|양(?![가-힣]))|이?\s?(?:어머니|아버지|어머님|아버님|학부모|보호자|부모님|엄마|아빠)|이?(?:에게|한테)|이(?:는|가|를|도|의|랑|만)(?![가-힣]))/;
    const ncIsGiven = (given, rest) => { const m = NC_CALLED.exec(rest); return !!m && !(NC_EVERYDAY.has(given) && /학생|군$|양$/.test(m[0])); };
    // A word that can be somebody's name: two to four letters after a surname, and no word of a table's header or a letter.
    const NC_NO_NAME = /^(?:이름|성명|성함|장소|장기|구분|주제|주소|주간|주말|주로|기간|기타|기본|연락처|연번|신청.*|신규|이동.*|이유|이번|이제|이상|이하|이후|이전|이글은|이건은|이안내.?|이내용.?|조건|조별|조이름|명단|명칭|성적|성별|전화.*|전체|전원|전부|전교생|안내.*|공지.*|공통|문의.*|방법|방학.*|방과후|인원|국어|도덕|정보|한문|기술|기가|지각|지금|지역|지도.*|조퇴|조회|종례|이수|우수|우리.*|정상|변경|공결|전학|현황|현재|현장.*|반드시|반별|반장|선택.*|선생님?|선수|오늘|오전|오후|원서|원본|서류|서명|서식|문항|문제|주의.*|정원|정답|차시|차수|진행|진로.*|표시|제출.*|용도|용품|남학생|여학생|남자|여자|고사.*|고등학.*|하교|하루|소속|소계|도서.*|신입생|나머지|방송.*|연습.*|은행|배부.*|배점|강의.*|강사|강당|유형|위치|석차|양식|주차장|정문|현관문?|기숙사|신발장|정수기|전시실|전산실|공연장)$/;
    const ncNameLike = text => { const t = ncFlatName(text); return /^[가-힣]{2,4}$/.test(t) && NC_SURNAMES.includes(t[0]) && (t.length < 4 || NC_SURNAMES2.some(x => t.startsWith(x))) && !NC_NO_NAME.test(t) && !/(?:는|를|을|에|서는|합니다|습니다|하는|된|할)$/.test(t); };
    // The people a text lists as a roster does, also those nobody here knows (another class's): 「2반 5번 이도현」, 「20205 이도현」,
    // 「5번 이도현 학생」, 「2반 이도현, 최유나」. loosely (a 대상 row): a number and a name are enough.
    const NC_ROLL = /(?:^|[^\d])(?:(\d\s*반\s*)?\d{1,2}\s*번|([1-6]\s*-\s*\d{1,2}\s*-\s*\d{1,2}\s*번?|[1-6](?:\d|[01]\d)(?:0[1-9]|[1-3]\d|4[0-5])))[\s.)]*([가-힣]{3}|[가-힣]{2})(?=(\s*(?:학생|학부모|보호자|어머니|아버지))|은|는|이|가|을|를|의|와|과|도|만|께|에게|한테|[^가-힣]|$)/g;
    const NC_ROLLS = /\d\s*반\s*[:：]?\s*([가-힣]{3}(?:\s*[,·、]\s*[가-힣]{3})+)(?![가-힣])/g;
    const ncRollCall = (text, loosely) => [...[...ncUndayed(text).matchAll(NC_ROLL)].filter(m => loosely || m[1] || m[4] || (m[2] && m[3].length > 2)).map(m => [m[3]]), ...[...text.matchAll(NC_ROLLS)].map(m => m[1].split(/[,·、]/).map(ncFlatName))].filter(list => list.every(ncNameLike)).flat();
    // What an outline may list instead of a name.
    const NC_GROUP = /^(?:(?:전체|전원|모든|모두|해당|우리|담임|반|학급|전교|남|여)*(?:학생|학부모|보호자|가정|학년|학급|반|전체|전원|모두|담임)?(?:들|님|생)*|학생.?학부모)$/;
    // gone: names that are sent to nobody. A student who left and is still on the roster (전출, …) makes the name unsure,
    // also when a student of the class has the same one (R2-04). One taken off the roster (raw.retired: { name, number };
    // raw.students with deletedAt) does when the number is another one or not known; with the same name and number it is the
    // same student put in anew (R3). So does an attendance row without a student, where the roster knows nothing more of it.
    // given: the given names of them all (「민준」, 「솔이」), with the students they can mean (null: one who left).
    const ncRoster = D => {
      const byName = new Map(), gone = new Set(), raw = D.raw || {}, rows = (raw.students || []).filter(Boolean), dead = new Set(rows.filter(s => s.deletedAt).map(s => s.id));
      const here = s => s.status === '재적' && !dead.has(s.id), known = new Set(D.students.concat(rows).map(s => s.id));
      D.students.filter(here).forEach(s => { const name = ncFlatName(s.name); if (name.length >= 2) { if (!byName.has(name)) byName.set(name, []); byName.get(name).push(s); } });
      D.students.filter(s => !here(s) && !dead.has(s.id)).map(s => ncFlatName(s.name)).forEach(name => { if (name.length >= 2) gone.add(name); });
      const anew = one => (byName.get(one.name) || []).some(s => /^\d+$/.test(String(one.number)) && Number(one.number) === s.n);
      const off = [...rows.filter(s => s.deletedAt), ...(Array.isArray(raw.retired) ? raw.retired : [])].filter(Boolean).map(s => ({ name: ncFlatName(s.name), number: s.number })), listed = new Set(off.map(one => one.name));
      const loose = [...(raw.attendance || []), ...(raw.deletedAttendance || [])].filter(r => r && r.studentLabel && !known.has(r.studentId)).map(r => { const m = /^(\d*)번?(.*)$/.exec(ncFlatName(r.studentLabel)); return { name: m[2], number: m[1] }; })
        .filter(one => !listed.has(one.name) && (one.number || !byName.has(one.name)));
      [...off, ...loose].forEach(one => { if (one.name.length >= 2 && !anew(one)) gone.add(one.name); });
      const short = new Map(), put = (name, s) => { const given = name.length === 2 ? name[1] + '이' : ncGiven(name); if (given) short.set(given, [...(short.get(given) || []), s]); };
      byName.forEach((list, name) => list.forEach(s => put(name, s)));
      gone.forEach(name => { if (!byName.has(name)) put(name, null); });
      return { byName, gone, given: [...short].map(([given, list]) => ({ given, list, re: new RegExp(ncEsc(given), 'g') })), grade: Number(D.doc && D.doc.grade) || 0, cls: Number(D.doc && D.doc.classNumber) || 0 };
    };
    // A day or a time at the end of a text is no number of a student (R2-11): 2026-12-14, 2026. 12. 14., 26.12.14, 12/14,
    // 12.14, 20261214, 12:30, and ranges of them. (「12월 14일」 and 「오후 2시」 end in a word, so nothing in them reads as a number.)
    const NC_DAY = '(?:0?[1-9]|[12]\\d|3[01])', NC_MONTH = '(?:0?[1-9]|1[0-2])';
    const NC_WHENS = ['(^|[^\\d])20\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])', '(^|[^\\d])(?:(?:19|20)\\d{2}|[023]\\d)\\s*[-./]\\s*' + NC_MONTH + '\\s*[-./]\\s*' + NC_DAY, '(^|[^\\d./-])' + NC_MONTH + '\\s*[/.]\\s*' + NC_DAY, '(^|[^\\d:])(?:[01]?\\d|2[0-4])\\s*:\\s*[0-5]\\d(?:\\s*:\\s*[0-5]\\d)?'];
    const NC_WHEN = NC_WHENS.map(re => new RegExp(re + '$')), NC_STOPS = /[\s([{.,·:~∼〜–-]+$/;
    const ncUndated = text => { for (let was = null; was !== text;) { was = text; text = NC_WHEN.reduce((said, re) => said.replace(re, '$1'), text.replace(NC_STOPS, '')); } return text; };
    // The same anywhere in a text, with 12월 14일, 4시 30분 and 2026학년도.
    const NC_ANYWHEN = NC_WHENS.map(re => new RegExp(re + '(?!\\d|\\s*반)', 'g'));
    const ncUndayed = text => NC_ANYWHEN.reduce((said, re) => said.replace(re, '$1 '), ncNormal(text).replace(/20\d{2}\s*학년도/g, ' ').replace(/\d{1,2}\s*월\s*\d{1,2}\s*일?|\d{1,2}\s*시(?:\s*\d{1,2}\s*분)?/g, ' '));
    // 「2. ○○○」, 「2) ○○○」: the number of a list, not of the student (「12. 14. ○○○」 is a day).
    const ncUnlisted = text => (NC_WHEN.some(re => re.test(text.replace(NC_STOPS, ''))) ? text : text.replace(/(^|[\s,;/])\d{1,2}\s*[.)]\s*$/, '$1'));
    // A text that is nothing but a class or a number: 「2학년 3반 1번」, 「3반」, 「2-3」, 「2-3-1」, a 학번 (학년, 반, 번호: 20305 or
    // 2305), 「7번」, 「7」 (bare). null: something else.
    function ncPlace(text) {
      const t = String(text).trim(), code = /^(\d)(\d{2}|\d)(\d{2})$/.exec(t), dash = !code && /^(\d{1,2})\s*-\s*(\d{1,2})\s*반?(?:\s*[-\s]\s*(\d{1,2})\s*번?)?$/.exec(t);
      if (code) return Number(code[1]) && Number(code[2]) ? { grade: code[1], cls: code[2], no: code[3] } : null;
      if (dash) return { grade: dash[1], cls: dash[2], no: dash[3] };
      const m = /^(?:(\d{1,2})\s*학년)?\s*(?:(\d{1,2})\s*반)?\s*(?:(\d{1,3})\s*(번)?)?$/.exec(t);
      return m && (m[1] || m[2] || m[3]) ? { grade: m[1], cls: m[2], no: m[3], bare: !!m[3] && !m[1] && !m[2] && !m[4] } : null;
    }
    // Whether a place is this student's in the teacher's own class: 0 no, 1 as far as it goes, 2 with the class, 3 with the
    // grade and the class. A class or a grade that cannot be compared (the teacher's own is not known) does not agree.
    const ncMatch = (p, s, roster) => {
      const has = v => v !== undefined, fine = (!has(p.grade) || (roster.grade > 0 && Number(p.grade) === roster.grade)) && (!has(p.cls) || (roster.cls > 0 && Number(p.cls) === roster.cls)) && (!has(p.no) || (String(p.no).length < 3 && Number(p.no) === s.n));
      return !fine ? 0 : has(p.cls) ? (has(p.grade) ? 3 : 2) : 1;
    };
    /* The class a heading, a caption or a title names: 'ours' (grade and class), 'half' (the class alone), 'year' (our grade
       alone), 'class' (another class), 'grade' (another grade), '' (none). Lists and ranges (「2학년 1~5반」) are ours when
       ours is among them. */
    const NC_CLASS_END = '반(?!복|납|드|영|장|응|찬|값|팔|지|바)', NC_TO = '[,·/~∼〜–-]|및|와|과';
    const NC_CLASSES = new RegExp('(?:(\\d{1,2})\\s*학년\\s*)?((?:\\d{1,2}\\s*반?\\s*(?:' + NC_TO + ')\\s*)*)(\\d{1,2})\\s*' + NC_CLASS_END + '(?!\\s*(?:교실|담임|앞|옆|복도|으로|에서|로\\s))', 'g');
    const NC_GRADES = new RegExp('((?:\\d\\s*(?:학년)?\\s*(?:' + NC_TO + ')\\s*)*)(\\d)\\s*학년(?!도|말|초|부)(?!\\s*(?:진급|진학|선택|교육과정|교과|과목|때|대비))', 'g');
    const ncNumbers = text => { const out = []; let to = false; for (const m of text.matchAll(/(\d{1,2})\s*(?:반|학년)?\s*([,·/~∼〜–-]|및|와|과)?/g)) { const n = Number(m[1]); if (to) for (let k = out[out.length - 1] + 1; k < n; k++) out.push(k); out.push(n); to = /[~∼〜–-]/.test(m[2] || ''); } return out; };
    function ncClassOf(text, roster) {
      const seen = new Set(), tell = (grades, classes) => {
        const g = !grades.length || (roster.grade > 0 && grades.includes(roster.grade));
        seen.add(!g ? 'grade' : !classes.length ? 'year' : !(roster.cls > 0 && classes.includes(roster.cls)) ? 'class' : grades.length ? 'ours' : 'half');
        return ' ';
      };
      const said = ncUndayed(text).replace(/예비\s*\d\s*학년/g, ' ').replace(NC_CLASSES, (_, grade, lead, last) => { const dash = !grade && /^\s*(\d)\s*-\s*$/.exec(lead); return tell(grade || dash ? [Number(grade || dash[1])] : [], dash ? [Number(last)] : ncNumbers(lead + last)); })
        .replace(/(^|[^\d./-])([1-6])\s*-\s*(\d{1,2})\s*-\s*\d{1,2}(?![\d./-])/g, (_, lead, grade, cls) => tell([Number(grade)], [Number(cls)]))
        .replace(/(^|[^\d./-])([1-6])\s*-\s*(\d{1,2})(?![\d./-]|\s*(?:교시|학기|단원|등급|학년|페이지|강의실|%|(?:시|월|일|차|층|호|번|주|명|점|쪽|회|과|조|팀|급)(?:까지|부터|에|의|로|은|는|이|가)?(?:[^가-힣]|$)))/g, (_, lead, grade, cls) => (grade === '1' && cls === '1' && roster.grade !== 1 ? ' ' : tell([Number(grade)], [Number(cls)])));
      for (const m of said.matchAll(NC_GRADES)) tell(ncNumbers(m[1] + m[2]), []);
      return ['ours', 'half'].find(k => seen.has(k)) || (seen.has('class') ? (seen.has('grade') ? 'grade' : 'class') : seen.has('year') ? 'year' : seen.has('grade') ? 'grade' : '');
    }
    // What a heading says inside another one: a class alone does not take back another grade above it.
    const ncWithin = (inner, outer) => (inner === 'half' ? (outer === 'grade' ? outer : inner) : inner === 'year' ? (outer === 'grade' ? inner : outer || inner) : inner || outer);
    // A line that only says whose the next ones are (「○ 2학년 4반 상담」), not a sentence, a place or where something is handed in.
    const ncHeading = text => { const t = ncNormal(text).replace(/^[^가-힣A-Za-z0-9]+|[^가-힣A-Za-z0-9]+$/g, ''); return !!t && t.length <= 30 && !/장소|교실|이동|시험실|고사실|에서|담임|선생님|교사|제출/.test(t) && !/(?:다|요|오|까|죠|음|함|됨|임|바람)$/.test(t) && !/\d\s*반\s*(?:학생들?)?(?:은|는|이|가|도|을|를|에서|에)\s/.test(t) && !ncNameLike(t.replace(/\d{1,2}\s*(?:학년|반|번)|\d|-/g, '')); };
    // The places written in a pair of brackets. A number beside another word (「수학 85」) is not a student's number.
    const ncInside = text => ncUndayed(text).split(/[,·;|/]/).flatMap(piece => {
      const p = ncPlace(piece), grade = /(\d{1,2})\s*학년(?!도)/.exec(piece), cls = new RegExp('(\\d{1,2})\\s*' + NC_CLASS_END).exec(piece);
      return p ? [p] : grade || cls ? [{ ...(grade ? { grade: grade[1] } : {}), ...(cls ? { cls: cls[1] } : {}) }] : [];
    });
    // A class right after a name: 「○○○ 2학년 4반」, 「○○○ - 4반」, 「○○○ 2-4」, not where somebody goes (「○○○ 4반 교실」).
    const NC_BESIDE = new RegExp('^[ \\t]*(?:학생)?[ \\t/|,-]*((?:\\d{1,2}\\s*학년\\s*)?\\d{1,2}\\s*' + NC_CLASS_END + '(?!에서|으로|로)|[1-6]\\s*-\\s*\\d{1,2}(?:\\s*-\\s*\\d{1,2}(?:\\s*번)?)?(?![\\d-]))(?!\\s*(?:교실|앞|옆|복도|담임|교시|학기|학년|단원|문제|문항|쪽|번|명|회|점|차|시|층|호))');
    // What is written right before and right after a name must agree with the student and with the teacher's own class.
    // 0: it does not; else how much of the class it says (ncMatch).
    function ncAgrees(before, after, student, roster) {
      if (/^[A-D](?![A-Za-z])/i.test(after)) return 0;   // 「○○○B」: another one of that name
      const found = [], OPEN = '[(\\[{<〈【]', CLOSE = '[)\\]}>〉】]';
      const ending = said => {
        const text = ncUndated(said);
        let m = /(?:^|[^\d])(\d{4,5})$/.exec(text) || /(?:^|[^\d-])(\d{1,2}\s*-\s*\d{1,2}(?:\s*-\s*\d{1,2}(?:\s*번)?)?)$/.exec(text);
        if (m) return ncPlace(m[1]);
        m = /(?:(\d{1,2})\s*학년\s*)?(?:(\d{1,2})\s*반\s*)?(?:(\d{1,3})\s*(번)?)?$/.exec(text);
        // A number alone is the student's only right before the name and not beside another word (「수학 85, ○○○」).
        if (m[3] && !m[4] && !m[1] && !m[2] && (!/\d[\s:]*$/.test(said) || /[A-Za-z가-힣]\s*$/.test(text.slice(0, m.index)))) return null;
        return m[1] || m[2] || m[3] ? { grade: m[1], cls: m[2], no: m[3] } : null;
      };
      // What stands before the name on its own line; for a name that begins a line, the line above when it is nothing but a
      // place (a number alone: only above the first name of the text).
      const rows = before.split('\n'), line = rows.pop(), above = (rows.pop() || '').trim(), over = ncPlace(above);
      const lead = ncUnlisted(line).trim();
      if (lead) found.push(ending(ncUnlisted(line))); else if (!line.trim() && over && (!over.bare || !rows.length)) found.push(over);
      const ahead = new RegExp(OPEN + '([^()\\[\\]{}]{1,40})' + CLOSE + '\\s*$').exec(lead);
      if (ahead) found.push(...ncInside(ahead[1]).filter(p => !p.bare));
      // "2반 ○○○, △△△": the class or grade written last on the same line holds for the names after it (2026학년도 is no grade).
      const last = re => { const all = [...line.matchAll(re)]; return all.length ? all[all.length - 1][1] : undefined; };
      found.push({ grade: last(/(?:^|[^\d])(\d{1,2})\s*학년(?!도)/g), cls: last(/(?:^|[^\d])(\d{1,2})\s*반/g) });
      const next = after.split('\n')[0], tail = new RegExp('^\\s*(?:학생|군|양|님|씨)?\\s*' + OPEN + '([^)\\]}>〉】]{1,40})' + CLOSE).exec(next);
      if (tail) found.push(...ncInside(tail[1]));
      // (Not where the name has a class before it: what follows is then the next one's.)
      const beside = !found.some(p => p && p.cls !== undefined) && NC_BESIDE.exec(next);
      if (beside) found.push(ncPlace(beside[1]));
      const so = /이상\s*[:,]?\s*([^)\]]{0,16}?반)/.exec(next);
      if (so && ['class', 'grade'].includes(ncClassOf(so[1], roster))) return 0;
      const levels = found.filter(Boolean).map(p => ncMatch(p, student, roster));
      return levels.includes(0) ? 0 : Math.max(1, ...levels);
    }
    /* look(text) says who the text names:
         ids    the enrolled students it surely means          odd   the names in it that can be sent to nobody
         bad    the odd ones whose own letters, number or class say so, not only the words around them
         own    Map(id -> how much of our class is written with the name, ncMatch)
         away   the students whose name stands under another class here, so it is somebody else's
       The longest name wins where two would read the same letters. */
    const NC_NOBODY = () => ({ named: false, ids: new Map(), odd: new Set(), bad: new Set(), own: new Map(), away: new Set() });
    const ncOwnUp = (one, id, level) => one.own.set(id, Math.max(level, one.own.get(id) || 1));
    const ncJoin = list => { const all = NC_NOBODY(); list.forEach(one => { if (one.named) all.named = true; one.ids.forEach((s, id) => all.ids.set(id, s)); ['odd', 'bad', 'away'].forEach(k => one[k].forEach(v => all[k].add(v))); one.own.forEach((level, id) => ncOwnUp(all, id, level)); }); return all; };
    const ncHold = (one, why) => { one.named = true; one.odd.add(why); return one; };
    const NC_GAP = '[\\t \\u00a0\\u2000-\\u200d\\u202f\\u205f\\u2060\\u3000\\ufeff]*';
    const NC_PERSON = new RegExp('^' + NC_GAP + '(?:학생|군(?![가-힣])|양(?![가-힣])|님|씨|어머니|아버지|어머님|아버님|학부모|보호자|부모님|엄마|아빠|에게|한테|께)');
    const NC_WHOLE_TAIL = /^이?(?:학생|군|양|님|씨)?(?:에게|한테|이랑|랑|께서|께|으로|로|에서|에|와|과|은|는|이|가|을|를|의|도|만)?(?:는|도|만)?(?![가-힣])/;
    const NC_ALONE = [new RegExp('(?:^|[\\n,·/;:()\\[\\]|])' + NC_GAP + '$'), new RegExp('^' + NC_GAP + '(?:$|[\\n,·/;:()\\[\\]|])')];
    const NC_BUT = /^\s*(?:학생|군|양|님|씨)?(?:들)?(?:은|는|을|를)?\s*(?:제외|빼고|뺀|말고|이외|외\s*(?:에|의|전체|전원|나머지|모든))/;
    const NC_MASKED = new RegExp('(^|[^가-힣A-Za-z0-9])([' + NC_SURNAMES + '](?:[○◯〇●*＊]{2}|[OoＯX]{2}|[○◯〇●*＊OＯ][가-힣]))', 'g');
    const NC_BY_NUMBER = /(^|[^\d~∼〜–-])(\d{4,5}|\d{1,2}\s*번)\s*(?:학생|학부모|보호자|어머니|아버지|어머님|아버님|부모님)(?!회|부|증|들|과|까지|부터|이후|이전)/g;
    const ncNames = list => [...new Set(list)].filter(name => name.length >= 2).sort((a, b) => b.length - a.length).map(name => ({ name, re: new RegExp([...name].map(ncEsc).join(NC_GAP), 'g') }));
    // Every place where one of the names stands: { name, at, end, before, rest, sure }. sure: it is the name, not letters that
    // may be one (「이 건은」).
    function ncMentions(said, names, tails) {
      const out = [];
      names.forEach(({ name, re }) => {
        if (said.indexOf(name[0]) < 0) return;
        for (const m of said.matchAll(re)) {
          const at = m.index, end = at + m[0].length, before = said.slice(Math.max(0, at - 120), at), rest = said.slice(end, end + 160), apart = m[0].length > name.length, everyday = ncWordlike(name);
          if (out.some(x => at < x.end && end > x.at)) continue;
          const numbered = /\d\s*(?:번|반|학년)\s*$/.test(before), person = NC_PERSON.test(rest), whole = person || NC_WHOLE_TAIL.test(rest), glued = ncHangul(before.slice(-1)) && !numbered && !out.some(x => x.end === at);
          if (glued && (apart || name.length < 3 || (everyday && !person))) continue;
          if (name.length < 3 && ncHangul(rest[0]) && !(tails || NC_NAME_TAILS).some(t => rest.startsWith(t))) continue;
          if (apart && everyday && !whole) continue;   // 「한 별자리」, 「한 결과를」
          out.push({ name, at, end, before, rest, sure: !apart || (whole && (!everyday || numbered || person || (NC_ALONE[0].test(before) && NC_ALONE[1].test(rest)))) });
        }
      });
      return out;
    }
    // full: the students the note names in full somewhere (a given name alone is then theirs).
    function ncScanner(roster, nobody, full) {
      const names = ncNames([...roster.byName.keys(), ...nobody]);
      return text => {
        const said = ncNormal(text), found = NC_NOBODY(), seen = ncMentions(said, names), free = at => !seen.some(x => at >= x.at && at < x.end);
        seen.forEach(({ name, before, rest, sure }) => {
          const list = nobody.has(name) ? [] : roster.byName.get(name), but = NC_BUT.test(rest), level = sure && !but && list.length === 1 ? ncAgrees(before, rest, list[0], roster) : 0;
          found.named = true;
          if (level) { found.ids.set(list[0].id, list[0]); ncOwnUp(found, list[0].id, level); } else { found.odd.add(name); if (sure && !but) found.bad.add(name); }
        });
        roster.given.forEach(({ given, list, re }) => {
          if (said.indexOf(given) < 0) return;
          for (const m of said.matchAll(re)) {
            if (!free(m.index) || ncHangul(said[m.index - 1]) || !ncIsGiven(given, said.slice(m.index + given.length, m.index + given.length + 12)) || list.some(s => s && found.ids.has(s.id))) continue;
            found.named = true;
            if (full && list.length === 1 && list[0] && full.has(list[0].id)) found.ids.set(list[0].id, list[0]); else found.odd.add(given);
          }
        });
        for (const m of said.matchAll(NC_MASKED)) { const rest = said.slice(m.index + m[0].length, m.index + m[0].length + 12); if (!ncHangul(rest[0]) || NC_WHOLE_TAIL.test(rest) || NC_PERSON.test(rest)) ncHold(found, m[2]); }
        for (const m of said.matchAll(NC_BY_NUMBER)) {
          const p = ncPlace(m[2]);
          if (p && !/(?:부터|에서)\s*$/.test(said.slice(Math.max(0, m.index - 6), m.index + m[1].length)) && ![...found.ids.values()].some(s => s.n === Number(p.no))) ncHold(found, m[2]);
        }
        return found;
      };
    }
    const ncRunsSaid = line => [line.head || '', line.runs.map(r => r.t).join('')].join('\n');
    const ncLineWords = line => [ncRunsSaid(line), line.src || '', line.file || '', ...(line.notes || []).map(ncLineWords)].join('\n');
    const ncCellSaid = cell => cell.lines.join('\n');
    const ncBareName = text => ncFlatName(String(text).replace(/\d+\s*(?:학년|반|번)?/g, '').replace(/[\s()[\]{}.,·:;-]/g, ''));
    /* Who a table is for, so that one about several students tells each of them only their own part (R2-02, R3):
         nm.parts   [{ cols, rows, top }]: its lists side by side (one, or as many as its header words repeat), and whom each
                    row of a list names. A student gets the rows that name nobody (the header above, a footer) and their own
                    ones, with the rows under those that stay blank where the names stand.
         nm.cols    the students' names in one header row, with the values below them: the columns are theirs
         nm.grid    a table without rows and columns, laid out again from where its names stand
         nm.cut     rows of it are in nobody's copy
       A name is read in its own cell. The class and the number beside it are the ones under (or beside) a header word for
       them (학년, 반, 번호, 출석번호, 학번: ncLabel), wherever those stand, and what the title rows above it say; other
       numbers (점수, 금액) say nothing. Only a column without a header word, right before the names, counts as their numbers.
       A table that names nobody of the class is held all the same when it lists people by number (번호 · 미납액) or names only
       people nobody knows here.
       The row of somebody of another class is nobody's here, and the others still get theirs; where the name is also one of
       ours, and nothing in the table says which is which, the table is held.
       A part that cannot be given to one student for certain is given to nobody (the table is held): a wrong number, a row
       that names more than one (unless one cell names them all and the rest of the row is said of all of them), a person
       nobody knows where the names stand, merged cells across two lists, a table without a shape. */
    const NC_NAME_COL = /^(?:이름|성명|성함|학생명|학생이름|학생성명)$/, NC_NAME_HEAD = /^(?:이름|성명|성함|학생|학생명|학생이름|학생성명|대상자|대상학생)$/, NC_FOOT = /^(?:※|\*|총\s*\d|(?:비고|합계|총계|소계|계|전체|모두|공통|기타|이상|이하\s*여백|없음|해당\s*없음)$)/;
    const ncPeople = one => one.ids.size + one.odd.size;
    // The parts of a class and number a header word says its cells hold, in order (null: none).
    function ncLabel(text) {
      const t = ncFlatName(text).replace(/[()[\]/·,.&_-]|및|\d자리/g, '').replace(/^(?:학생|소속|(?:담임|원적|본)(?=반|학급))/, ''), m = /^(학년|학(?=반))?(반학급|반명|반|학급|HR|홈룸|class)?(출석번호|출석번|번호|번)?$/i.exec(t);
      return /^학[번적]$/.test(t) ? ['code'] : t && m ? [m[1] && 'grade', m[2] && 'cls', m[3] && 'no'].filter(Boolean) : null;
    }
    const NC_SERIAL = /^(?:연번|순번|순|일련번호|no\.?|#)$/i;
    // What a cell under such a word says, as a place (null: nothing that can be read).
    function ncRead(text, parts) {
      const t = String(text).trim(), exact = ncPlace(t), kinds = parts[0] === 'code' ? ['grade', 'cls', 'no'] : parts, nums = /^\d[\d\s./·,()-]*$/.test(t) ? t.match(/\d+/g) : [];
      // Fewer numbers than the word has parts are the last ones: 「4-1」 under 학년 반 번호.
      if (nums.length > 1 && nums.length <= kinds.length) return Object.fromEntries(nums.map((n, i) => [kinds[kinds.length - nums.length + i], n]));
      if (exact && !exact.bare) return exact;
      if (/^\d{3}$/.test(t) && parts[0] !== 'no') return kinds.includes('no') ? { cls: t[0], no: t.slice(1) } : { grade: t[0], cls: t.slice(1) };
      return exact && (parts.length === 1 || !kinds.includes('no')) ? { [kinds[kinds.length - 1]]: exact.no } : null;
    }
    const ncCounts = list => list.length > 0 && list.every((text, i) => text === String(i + 1));
    // The cells of a table without a shape, one after the other, as rows again: the names stand at the same step all the way
    // to the end, under a word for a name. Anything else has no certain shape (null).
    function ncListGrid(t, look) {
      const said = t.cells.map(ncCellSaid), at = said.map((text, i) => (look(text).named ? i : -1)).filter(i => i >= 0), head = i => NC_NAME_HEAD.test(ncFlatName(said[i]));
      const steps = at.length > 1 ? [at[1] - at[0]] : said.map((_, i) => i).filter(n => n > 1 && at[0] >= n && head(at[0] % n) && said.length % n === 0 && !said.slice(0, n).some(text => ncPlace(text))), step = steps[0], col = at[0] % step, last = at[at.length - 1];
      if (steps.length !== 1 || at.some((i, n) => n && i - at[n - 1] !== step) || (at.length > 1 && last - col + step !== said.length) || (step > 1 && (at[0] < step || !head(col)))) return null;
      return { rows: said.length / step, cols: step, cells: t.cells.map((x, i) => ({ ...x, r: Math.floor(i / step), c: i % step, rs: 1, cs: 1 })) };
    }
    function ncTableNames(t, look, roster) {
      let grid = t;
      if (t.list) {
        const one = t.cells.map(x => look(ncCellSaid(x))), whole = ncJoin(one);
        if (!whole.named) return whole;
        grid = ncListGrid(t, look);
        if (!grid) {
          // Without a shape nothing says which cell belongs to which name: one name, with no place beside it but its own.
          const said = t.cells.map(ncCellSaid), s = [...whole.ids.values()][0], labels = said.map(ncLabel), told = labels.map((parts, i) => parts && said[i + 1] !== undefined && ncRead(said[i + 1], parts)).filter(Boolean), beside = said.filter((_, i) => one[i + 1] && one[i + 1].named).map(ncPlace).filter(Boolean);
          return ncPeople(whole) > 1 || (s && (labels.some(Boolean) && !told.length || [...told, ...beside].some(p => !ncMatch(p, s, roster)))) ? ncHold(whole, '(표)') : whole;
        }
      }
      const range = n => Array.from({ length: n }, (_, i) => i), map = range(grid.rows).map(() => Array(grid.cols).fill(null)), all = range(grid.cols);
      grid.cells.forEach(x => { for (let r = x.r; r < Math.min(grid.rows, x.r + x.rs); r++) for (let c = x.c; c < Math.min(grid.cols, x.c + x.cs); c++) map[r][c] = x; });
      const said = (r, c) => (map[r] && map[r][c] ? ncCellSaid(map[r][c]).trim() : ''), cells = new Map(grid.cells.map(x => { const one = look(ncCellSaid(x)), flat = ncFlatName(ncCellSaid(x)); return [x, one.named || flat.length > 8 || !/\n/.test(ncCellSaid(x).trim()) ? one : look(flat)]; })), named = grid.cells.filter(x => cells.get(x).named), first = named.length ? Math.min(...named.map(x => x.r)) : -1;
      /* ---- the words for a class and a number, and what they say ---- */
      // (One word over several columns, 「학년 반 번호」, says what stands in all of them.)
      const reads = ({ x, parts }, r) => (x.cs > 1 && parts && x.cs === parts.length && map[r][x.c] && map[r][x.c].cs === 1 ? parts.map((_, i) => said(r, x.c + i)).join('-') : said(r, x.c));
      const down = l => range(grid.rows).filter(r => r > l.x.r + l.x.rs - 1 && map[r][l.x.c] && map[r][l.x.c].r === r).map(r => reads(l, r)).filter(text => text && !NC_FOOT.test(text));
      let labels = grid.cells.filter(x => !cells.get(x).named).map(x => ({ x, parts: ncLabel(ncCellSaid(x)) })).filter(l => l.parts);
      // A 번호 that counts 1, 2, 3, … down the list (and on through the lists beside it) is a running number and says nothing
      // of the student, unless it stands right after the class.
      const counts = labels.filter(l => ncFlatName(ncCellSaid(l.x)) === '번호').sort((a, b) => a.x.c - b.x.c), running = !counts.some(l => labels.some(k => k !== l && k.x.r === l.x.r && k.x.c + k.x.cs === l.x.c && k.parts.includes('cls'))) && ncCounts(counts.flatMap(l => down(l)));
      if (first < 0) {
        // Nobody is named, but a column of class numbers is a list of students all the same.
        // (Not the numbers of rooms and seats, 「1-15」, nor of the things in a list: those say what each is.)
        const alone = (text, l) => (l.parts.length > 1 ? !!ncRead(text, l.parts) : /^\d{1,5}\s*번?$/.test(text)), small = list => list.length > 0 && list.every(text => parseInt(text, 10) <= 45), sure = l => l.parts.length > 1 || ncFlatName(ncCellSaid(l.x)) !== '번호';
        const about = grid.cells.some(x => x.r < 2 && /미납|벌점|점수|성적|결석|지각|여부/.test(ncCellSaid(x))) && grid.cells.every(x => x.r < 1 || counts.some(l => l.x.c === x.c) || /^(?:[\d.,\s점원%회]+|[OX○×✓-]|미납|완납|납부(?:완료)?|미제출|제출|통과|미통과|재시험|결석|지각|조퇴|이수|미이수|참석|불참)?$/i.test(ncCellSaid(x).trim()));
        const people = labels.filter(l => /(?:no|code)$/.test(l.parts.join())).some(l => {
          const list = down(l).filter(text => alone(text, l)), right = all.filter(c => c >= l.x.c + l.x.cs).map(c => said(l.x.r, c)).filter(Boolean);
          return list.length ? (sure(l) ? true : running ? about : small(list)) : right.length > 0 && right.every(text => alone(text, l)) && !(right.length > 1 && ncCounts(right)) && (sure(l) || small(right));
        });
        // So is a list of names when nobody in it is known here (another class's), unless it is one of teachers.
        const heads = grid.cells.filter(x => x.r < 3 && NC_NAME_COL.test(ncFlatName(ncCellSaid(x)))), staff = grid.cells.some(x => x.r < 3 && /교사|선생님|담당|강사|직책|직위|부서|내선|업무/.test(ncCellSaid(x))) || /교사|선생님|강사|교직원/.test(t.caption || '');
        const strangers = !staff && heads.some(x => down({ x }).concat(x.r === 0 && grid.cols === 2 || x.c === 0 ? all.filter(c => c > x.c && !heads.includes(map[x.r][c])).slice(0, 1).map(c => said(x.r, c)) : []).some(text => ncNameLike(text)));
        return strangers ? ncHold(look(''), '(명단)') : people && grid.cols > 1 ? ncHold(look(''), '(번호)') : look('');
      }
      if (running && counts.flatMap(l => down(l)).length > 1) labels = labels.filter(l => !counts.includes(l));
      const isLabel = (r, c) => labels.some(l => l.x === map[r][c]), listed = new Map(labels.map(l => [l, down(l).some(text => ncRead(text, l.parts))]));
      const under = (l, r) => {
        const { x, parts } = l;
        for (let k = r; k > x.r + x.rs - 1; k--) {
          if (isLabel(k, x.c)) return null;
          const text = reads(l, k), p = ncRead(text, parts);
          // A class left blank is the one above it.
          if (p || text || parts.some(k2 => k2 === 'no' || k2 === 'code')) return p;
        }
        return null;
      };
      const besides = ({ x, parts }, r, c) => {
        const clear = x.r !== r && c > x.c && !all.some(k => k > x.c + x.cs - 1 && k <= c && isLabel(x.r, k));
        return (clear && ncRead(said(x.r, c), parts)) || ncRead(said(x.r, x.c + x.cs), parts);
      };
      const told = (r, c, cols) => {
        const got = {};
        labels.filter(l => cols.includes(l.x.c)).sort((a, b) => Math.abs(a.x.c - c) - Math.abs(b.x.c - c) || a.x.c - b.x.c)
          .forEach(l => { const p = listed.get(l) ? under(l, r) : besides(l, r, c); if (p) ['grade', 'cls', 'no'].forEach(k => { if (got[k] === undefined && p[k] !== undefined) got[k] = p[k]; }); });
        return got;
      };
      // The same from a column with no such word: one that says it outright (「2학년 4반」) left of the name, or right of it
      // under 소속 or 비고, and a bare number right before the name when nothing is written over that column.
      const before = (r, c, cols) => {
        const free = cols.filter(k => map[r][k] && map[r][k] !== map[r][c] && !labels.some(l => l.x.c <= k && k < l.x.c + l.x.cs)), next = free.filter(k => k < c && said(r, k)).pop();
        return free.map(k => {
          const p = ncPlace(said(r, k)), over = range(first).map(i => said(i, k)).filter(Boolean).map(ncFlatName).join(' ');
          if (!p || /장소|교실|이동|시험실|고사실|강의실|담당|감독|수업/.test(over) || over.split(' ').some(word => NC_SERIAL.test(word))) return null;
          if (k > c) return !p.bare && /학급|소속|반|학년|인적|비고/.test(over) ? p : null;
          if (p.bare) { const all = k === next && !over ? range(grid.rows).filter(i => i >= first && map[i][k] && map[i][k].r === i).map(i => said(i, k)).filter(text => text && !NC_FOOT.test(text)) : []; return all.length && !(all.length > 1 && ncCounts(all)) ? p : null; }
          return !over || /학급|소속|반|학년|대상|구분|학생|인적/.test(over) || (p.cls !== undefined && /반|학년/.test(said(r, k))) ? p : null;
        }).filter(Boolean);
      };
      /* ---- titles ---- */
      // What the title rows above a cell (one cell said of the whole width) and the titles over its own column say of a class.
      const titleOf = r => { const own = [...new Set(map[r].filter(x => x && ncCellSaid(x).trim()))]; return own.length === 1 && !cells.get(own[0]).named && ncHeading(ncCellSaid(own[0])) ? ncClassOf(ncCellSaid(own[0]), roster) : ''; };
      const over = (r, c) => {
        let ctx = '';
        for (let k = r; k >= 0; k--) ctx = ncWithin(ctx, titleOf(k) || (k < first && k < r && map[k][c] && !cells.get(map[k][c]).named ? ncClassOf(said(k, c), roster) : ''));
        return ctx;
      };
      const elsewhere = ctx => ctx === 'class' || ctx === 'grade', foreign = p => ncMatch({ grade: p.grade, cls: p.cls }, {}, roster) === 0;
      // Lists side by side: one row above the names says the same words again and again.
      const used = all.filter(c => range(grid.rows).some(r => said(r, c))), words = r => used.map(c => said(r, c) && ncFlatName(said(r, c)) + '|' + (c - map[r][c].c) + '|' + map[r][c].cs);
      let parts = null, torn = false;
      for (let r = first - 1; r >= 0 && !parts; r--) {
        const head = words(r), step = range(Math.floor(used.length / 2)).map(i => i + 1).find(n => used.length % n === 0 && head.slice(0, n).some(word => /[A-Za-z가-힣]/.test(word)) && head.every((word, i) => word === head[i % n]));
        if (!step) continue;
        parts = range(used.length / step).map(i => ({ cols: used.slice(i * step, (i + 1) * step), top: r }));
        torn = grid.cells.some(x => x.r >= r && x.cs > 1 && !parts.some(p => p.cols.includes(x.c) && p.cols.includes(Math.min(grid.cols, x.c + x.cs) - 1)));
      }
      /* ---- every name against what stands around it ---- */
      const colsOf = c => ((parts || []).find(p => p.cols.includes(c)) || { cols: all }).cols, away = [];
      named.forEach(x => {
        const one = cells.get(x), cols = colsOf(x.c);
        [...one.ids].forEach(([id, s]) => {
          const levels = [one.own.get(id) || 1];
          let other = false, wrong = false;
          range(x.rs).map(i => x.r + i).filter(r => r < grid.rows).forEach(r => [told(r, x.c, cols), ...before(r, x.c, cols)].forEach(p => { const level = ncMatch(p, s, roster); levels.push(level); if (!level) { if (foreign(p)) other = true; else wrong = true; } }));
          const level = Math.max(...levels), ctx = over(x.r, x.c);
          if (!wrong && !other) { if (ctx === 'ours' || ctx === 'half') levels.push(ctx === 'ours' ? 3 : 2); else if ((ctx === 'class' && level < 2) || (ctx === 'grade' && level < 3)) other = true; }
          if (!wrong && !other) { ncOwnUp(one, id, Math.max(...levels)); return; }
          one.ids.delete(id); one.own.delete(id);
          if (wrong) { one.odd.add(s.name); one.bad.add(ncFlatName(s.name)); } else { one.away.add(id); away.push([one, id, s]); }
        });
      });
      // Somebody of another class with the name of one of ours: nobody's row where the table names ours with the class too.
      away.forEach(([one, id, s]) => { if (!named.some(x => (cells.get(x).own.get(id) || 1) > 1)) one.odd.add(s.name); });
      const readRows = cols => range(grid.rows).map(r => ncJoin(named.filter(x => x.r <= r && r < x.r + x.rs && cols.includes(x.c)).map(x => cells.get(x))));
      const rows = readRows(all), nm = ncJoin(rows), NOT_HERE = () => ({ ...NC_NOBODY(), named: true });
      if (grid !== t) nm.grid = grid;
      const hold = why => ncHold(nm, why), several = named.length > 1 && ncPeople(ncJoin(named.map(x => cells.get(x)))) + away.length > 1;
      if (torn) return hold('(표)');
      // The names in one header row: every column from the first of them on is somebody's (or blank).
      const top = parts ? [] : named.filter(x => x.r <= first && first < x.r + x.rs), from = Math.min(...top.map(x => x.c)), lone = rows.filter(one => one.named).length === 1, below = range(grid.rows).some(r => r > first && top.some(x => said(r, x.c)));
      if (!parts && lone && below && all.some(c => map[first][c] && !top.includes(map[first][c]) && c > 0 && ncNameLike(said(first, c)) && !/담당|담임|교사|지도|감독|강사|문의/.test(said(first, c - 1)))) return hold('(표)');
      if (!parts && lone && top.length > 1 && below) {
        nm.cols = all.map(c => ncJoin(top.filter(x => c >= x.c && c < x.c + x.cs).map(x => cells.get(x))));
        return used.some(c => c >= from && !nm.cols[c].named) ? hold('(표)') : nm;
      }
      nm.parts = (parts || [{ cols: all, top: 0 }]).map(p => ({ ...p, rows: parts ? readRows(p.cols) : rows.slice() }));
      for (const part of nm.parts) {
        const own = named.filter(x => part.cols.includes(x.c)), places = [...new Set(own.map(x => x.c))], lead = part.rows.findIndex(one => one.named);
        if (lead < 0) continue;
        // Where the list begins: under the last row above the names that has a word for a name, else under the table's header.
        const words = range(lead).filter(r => part.cols.some(c => NC_NAME_HEAD.test(ncFlatName(said(r, c))))), start = words.length ? words.pop() + 1 : Math.min(lead, Math.max(Number(grid.head) || 0, parts ? part.top + 1 : 0));
        const headOf = c => range(start).map(r => ncFlatName(said(r, c))), people = part.cols.filter(c => headOf(c).some(word => NC_NAME_COL.test(word)));
        const known = (r, c) => { const text = said(r, c); return !/[0-9A-Za-z가-힣]/.test(text) || /^(?:미정|공석|추후.{0,6})$/.test(text) || cells.get(map[r][c]).named || NC_FOOT.test(text) || headOf(c).includes(ncFlatName(text)) || (part.cols.length > 1 && !ncNameLike(text) && part.cols.every(k => map[r][k] === map[r][c] || !said(r, k))); };
        // Where names stand (and under a word for a name) a word that is no name of the class is somebody the note knows better.
        const strict = several || places.some(c => headOf(c).some(word => NC_NAME_HEAD.test(word)));
        // A title or a row of another class is not for anybody here (a footer is said of them all).
        const foot = r => NC_FOOT.test(part.cols.map(c => said(r, c)).find(Boolean) || ''), apart = r => {
          if (titleOf(r)) return elsewhere(over(r, places[0]));
          const p = told(r, places[0], part.cols);
          return r >= start && !foot(r) && (foreign(p) || (elsewhere(over(r, places[0])) && ncMatch({ grade: p.grade, cls: p.cls }, {}, roster) < 2));
        };
        for (let r = 0; r < grid.rows; r++) {
          const one = part.rows[r], here = own.filter(x => x.r <= r && r < x.r + x.rs);
          if (!one.named && apart(r)) { part.rows[r] = NOT_HERE(); continue; }
          if (r < start) continue;
          if (!one.named && foot(r) && ![...people, ...places].some(c => ncNameLike(said(r, c)))) continue;
          if (!people.every(c => known(r, c))) return hold('(표)');
          if (ncPeople(one) > 1) {
            const list = here.length === 1 && all.filter(c => part.cols.includes(c) && map[r][c] && map[r][c] !== here[0]).map(c => map[r][c]);
            if (!list || list.some(x => x.lines.filter(l => String(l).trim()).length > 1 || ncCellSaid(x).split(/[,/·;]/).length === ncPeople(one))) return hold('(표)');
          }
          if (one.named) continue;
          if (places.every(c => !said(r, c))) { if (r > start) part.rows[r] = part.rows[r - 1]; continue; }
          if ((strict || (r < lead && places.some(c => ncNameLike(said(r, c))))) && !places.every(c => known(r, c))) return hold('(표)');
        }
      }
      // Rows of somebody of another class are in no student's copy: what the copy says is not the whole table.
      if (nm.parts.some(part => part.rows.some(one => one.named && !ncPeople(one)))) nm.cut = true;
      return nm;
    }
    // Whether a row or a column of such a table is for this student.
    const ncIsFor = (who, sid) => !who || !who.named || who.ids.has(sid);
    // It names somebody, and it can go to all of them / to nobody.
    const ncSure = who => who.ids.size > 0 && !who.odd.size, ncHeld = who => who.named && !ncSure(who);
    // Who what names somebody (seen) is for. hint: the words the outline wrote it from; list: the students the outline lists
    // for the item, its addressees (null: none). With somebody from outside the list, or source words about other students,
    // it is for nobody. A listed name that was written short (「민준」) is the student whose full name is drawn.
    function ncReaders(seen, hint, list) {
      const known = [...seen.ids.values()], inside = s => list.ids.has(s.id) || [...list.odd].some(name => name.length >= 2 && ncFlatName(s.name).endsWith(name));
      return (list && !known.every(inside)) || (hint.named && !known.some(s => hint.ids.has(s.id))) ? ncHold(ncJoin([seen]), '(받는 학생)') : ncJoin([seen]);
    }
    // A line that says whom the whole note is for, with the names in it as ★: 「대상: ★」, 「이 안내는 ★ 학부모님만 해당합니다」.
    const NC_WHOM = '[\\d\\s학년반번,·-]*★', NC_TITLES = '(?:\\s*(?:학생|학부모|보호자|부모|어머니?|아버지?)(?:님)?(?:들)?)*';
    const NC_LIMIT = new RegExp('^(?:(?:이|본|위|아래|다음)\\s*(?:안내|쪽지|내용|공지|메시지|건)(?:의|은|는|을|를)?\\s*)?(?:(?:대상|해당)\\s*(?:자|학생|학부모|가정)?(?:님)?\\s*(?:[:：]' + NC_WHOM + '|[은는]\\s*' + NC_WHOM + '.{0,14}$)'
      + '|(?:' + NC_WHOM + NC_TITLES + '\\s*(?:및|와|과)?)+(?:에게|께|한테)?만\\s*(?:해당|대상|적용|안내|전달|공지|발송|보내|드리|알려|보세요|읽))'), NC_EVERYONE = /전체|전원|모든|모두|누구나|희망|신청|외\s*\d/;
    // 「위 학생은」, 「해당 학생의 학부모님께」: a line about whoever another line names.
    const NC_THAT = /(?:^|[^가-힣])(위|해당|상기|이|그|아래|하기|다음)\s*(?:의\s*)?(?:두\s*|세\s*)?(?:학생|학부모|보호자|가정|대상자|명단)(?:님)?(?:들)?(?=은|는|이|가|에게|께|한테|의|을|를|만|도|과|와|\s*(?:학부모|보호자|가정에|명단|\d|중|가운데|[,·:)])|\s*$)/;
    /* Marks who everything of a note is for, with nm = { named, ids: Map(student id -> student), odd: Set(names that are nobody's) }:
         line.nm, table.nm   who gets it: named with ids; held (nobody) when odd; not named: the class. Under-lines have their own.
         x.dueNm             the same for a deadline that names somebody (not named: it goes with the steps of its task)
         x.nm                of a heading whom it names; of an item whom its lines and tables name
         note.headNamed      the headline names somebody, so nobody reads it
         note.person         the note names or points at somebody anywhere, also in the words nothing draws (the subject,
                             a task's title, what a line was written from): the teacher looks before the class gets it
       A name says nothing about the lines around it (owner's notes 2026-12-16: one topic names somebody, the next one is for
       everybody). What names nobody is for the class, except where the outline itself says who it is for (the words it was
       written from, the item's addressees), and in a note that says it is for somebody (NC_LIMIT, a 대상 row) and whose every
       name is that one student, or those same students: there everything is theirs.
       note.subject is what the sender called the note: only the checks read it, nothing draws or sends it. */
    function ncMarkNames(daily, D) {
      const roster = ncRoster(D), classOf = text => (/\d\s*(?:반|학년|-)/.test(text || '') ? ncClassOf(text, roster) : ''), other = ctx => ctx === 'class' || ctx === 'grade';
      daily.notes.forEach(note => {
        const nobody = new Set(roster.gone), ours = [...roster.byName.keys()], headline = note.headline ? [note.headline.kind, note.headline.gist] : [];
        const stranger = name => { if (name.length >= 2 && !NC_GROUP.test(name) && !ours.some(own => name === own || (name.startsWith(own) && NC_NAME_TAILS.includes(name.slice(own.length))))) nobody.add(name); };
        const linesOf = x => (x.k === 'line' ? [x.line] : x.k === 'task' ? x.steps : []), under = line => [line, ...(line.notes || []).flatMap(under)];
        ncRollCall([...headline, note.subject].join('\n')).forEach(stranger);
        note.items.forEach(x => { x.names.map(ncBareName).forEach(stranger); ncRollCall([x.text, x.sub, x.of, ...linesOf(x).map(ncLineWords), ...x.tables.map(t => t.caption)].filter(Boolean).join('\n'), x.sub === NC_WHO_SUB).forEach(stranger); });
        const first = ncScanner(roster, nobody), whoSaid = note.items.filter(x => x.sub === NC_WHO_SUB).flatMap(linesOf).map(ncRunsSaid).filter(text => !first(text).named).join('\n');
        // Which class a name stands under: its own heading, else the last line that was one, else the part's heading, else the
        // 대상 rows, the headline and the subject (where those name a class). Only names are judged by it.
        const top = ncWithin(classOf(whoSaid), [headline.join(' '), note.subject].filter(text => /반|\d\s*-\s*\d/.test(text || '')).map(classOf).reduce((a, b) => ncWithin(a, b), '')), stands = new Map();
        let part = top, run = '';
        note.items.forEach(x => {
          if (x.k === 'sec') { part = ncWithin(classOf(x.text), top); run = ''; stands.set(x, part); return; }
          const base = ncWithin(classOf(x.sub), ncWithin(classOf(x.of), part));
          stands.set(x, ncWithin(run, base));
          linesOf(x).forEach(line => {
            const said = ncRunsSaid(line);
            under(line).forEach(one => stands.set(one, ncWithin(classOf(one.head), ncWithin(run, base))));
            if (ncHeading(said) && classOf(said) && !first(said).named) run = classOf(said);
          });
          x.tables.forEach(t => stands.set(t, ncWithin(classOf(t.caption), ncWithin(run, base))));
        });
        // A name the note writes with another class or number somewhere is not this class's student anywhere in the note. Where
        // it only stands under another class, it is not where nothing says which class is meant.
        const away = new Set(), full = new Set(), take = (one, ctx) => { one.bad.forEach(name => nobody.add(name)); one.away.forEach(id => away.add(id)); one.ids.forEach((s, id) => { full.add(id); if (other(ctx) && (one.own.get(id) || 1) < (ctx === 'grade' ? 3 : 2)) away.add(id); }); };
        note.items.forEach(x => {
          const ctx = stands.get(x);
          if (x.k === 'sec') { take(first(x.text), ctx); return; }
          linesOf(x).flatMap(under).forEach(line => [ncRunsSaid(line), line.src, line.file].forEach(text => take(first(text), stands.get(line))));
          x.tables.forEach(t => { const nm = ncTableNames(t, first, roster); [first(t.caption), nm, ...(nm.named ? [] : [first(x.src)])].forEach(one => take(one, stands.get(t))); });
          [x.due, ...x.names].forEach(text => take(first(text), ctx));
        });
        // told: every place that names somebody. pieces: what is drawn, in its order.
        const told = [], tell = nm => { if (nm.named) told.push(nm); return nm; }, scan = ncScanner(roster, nobody, full), look = text => tell(scan(text)), pieces = [];
        let sec = '';
        // Takes the students out whose class the words around them say is another one. said: where their own class may stand.
        const placed = (nm, ctx, said) => {
          const own = ncJoin([nm, ...said]).own;
          [...nm.ids].forEach(([id, s]) => { const level = own.get(id) || 1; if (ctx === 'grade' ? level < 3 : ctx === 'class' ? level < 2 : level < 2 && away.has(id) && ctx !== 'ours' && ctx !== 'half') { nm.ids.delete(id); nm.odd.add(s.name); } });
          return tell(nm);
        };
        // What names nobody itself: whom the outline says it is for, when that is certain.
        const meant = (src, list, ctx) => { const one = src.named ? ncJoin([src]) : list ? ncJoin([list]) : NC_NOBODY(); if (src.named && list) one.ids.forEach((s, id) => { if (!list.ids.has(id)) one.ids.delete(id); }); placed(one, ctx, list ? [list] : []); return ncSure(one) ? one : NC_NOBODY(); };
        const piece = (x, nm, text, below) => { pieces.push({ x, nm, text, below: below || [], sec, who: x.sub === NC_WHO_SUB || sec === NC_WHO_SUB }); return nm; };
        note.headNamed = headline.map(look).some(nm => nm.named);
        look(note.subject);
        note.items.forEach(x => {
          const ctx = stands.get(x), names = x.names.filter(name => /\d\s*번/.test(name) || !NC_GROUP.test(ncBareName(name)));
          if (x.k === 'sec') { sec = x.text.trim(); x.nm = piece(x, placed(scan(x.text), ctx, []), x.text); return; }
          const behind = ncJoin([look(x.sub), look(x.of)]), list = names.length ? tell(ncJoin(names.map(name => { const one = scan(name); return one.ids.size ? one : { ...NC_NOBODY(), named: true, odd: new Set([ncBareName(name) || name]) }; }))) : null;
          // (Addressees the words over the item do not agree with tell nothing.)
          const given = list && behind.named && ![...behind.ids.keys()].some(id => list.ids.has(id)) ? null : list;
          linesOf(x).flatMap(under).forEach(line => {
            const words = ncRunsSaid(line), said = scan(words), src = look(line.src), file = scan(line.file);
            // Where the words drawn name a class and nobody, that is the class of whoever is listed or named behind them.
            if (!said.named) stands.set(line, ncWithin(classOf(words), stands.get(line)));
            // A file about somebody else is drawn with the line as well.
            if (said.named) { file.odd.forEach(name => said.odd.add(name)); file.ids.forEach((s, id) => { if (!said.ids.has(id)) said.odd.add(s.name); }); }
            const seen = said.named ? said : file;
            line.nm = piece(x, seen.named ? placed(ncReaders(seen, src, list), stands.get(line), [src, ...(list ? [list] : [])]) : meant(src, given, stands.get(line)), words, under(line).slice(1));
          });
          // The words behind a table are only asked when it names nobody: run together, its numbers stand beside the wrong names.
          // With more than one person in them nobody can say which row is whose.
          x.tables.forEach(t => {
            const nm = ncTableNames(t, scan, roster), over = scan(t.caption), seen = nm.named ? ncReaders(nm, over, null) : over, src = look(seen.named ? '' : x.src);
            t.nm = piece(x, Object.assign(nm, seen.named ? placed(ncReaders(seen, NC_NOBODY(), list), stands.get(t), list ? [list] : []) : meant(ncPeople(src) > 1 ? ncHold(src, '(표)') : src, given, stands.get(t))), t.caption || '');
          });
          const due = scan(x.due);
          x.dueNm = due.named ? placed(ncReaders(due, NC_NOBODY(), list), ctx, []) : due;
          x.nm = ncJoin([...linesOf(x).map(line => line.nm), ...x.tables.map(t => t.nm)]);
        });
        const all = ncJoin(told), key = nm => [...nm.ids.keys()].sort().join(), one = ncSure(all) && told.every(nm => key(nm) === key(all)), loose = pieces.filter(p => !p.nm.named);
        const starred = text => ncNames([...all.ids.values()].map(s => ncFlatName(s.name))).reduce((said, x) => said.replace(x.re, '★'), ncNormal(text)).replace(/^[^가-힣A-Za-z0-9★]+/, '');
        const limits = one ? pieces.filter(p => p.nm.named && (p.who || (!p.sec && NC_LIMIT.test(starred(p.text))))) : [], to = [...new Set(limits.map(p => p.x.to))];
        if (limits.length && !limits.some(p => NC_EVERYONE.test(p.text)) && !loose.some(p => p.who && p.x.k !== 'sec')) loose.forEach(p => { Object.assign(p.nm, ncJoin([all])); if (to.length === 1 && to[0] && !p.x.to) p.x.to = to[0]; });
        // 「위 학생은」 is for the students right under it, or for the only ones the note names; else nobody can say. (「해당 학생은」 may
        // be anyone it applies to.)
        else if (all.named) loose.forEach(p => { const that = NC_THAT.exec(p.text), own = ncJoin(p.below.map(line => line.nm)); if (that) Object.assign(p.nm, ncSure(own) ? own : one && that[1] !== '해당' ? ncJoin([all]) : ncHold(own, '(가리키는 학생)')); });
        note.person = all.named;
      });
      return daily;
    }
    // What one row sends: the card (the note's title over its lines for that audience) and the text that goes with the
    // pictures. The text is fixed (NOTICE-TAB-01: nothing is typed): the day's line and the addresses found in the picture.
    function ncCard(D, row) {
      const items = row.parts.flatMap(x => ncItems(x.note, x.items)), title = ncDay(D.today) + (row.kind === 'parents' ? ' 학부모 안내' : row.kind === 'class' ? ' 학급 안내' : ' 안내');
      const lines = [title + '예요.'].concat(ncUrls(items));
      while (lines.length > 1 && lines.join('\n').length > NC_TEXT_MAX) lines.pop();
      return { cls: classLabelOf(D.doc), title, items, caption: lines.join('\n') };
    }
    const ncCardKey = card => JSON.stringify([card.cls, card.title, card.items]);
    // What the PC's bridge or the phone's record says a notice item is, kept only in the shape the card uses (a value
    // that cannot be read is left out). Moved out of attendance.js ncNotes (PHONE-NOTICE-01).
    // ncItemsOf counts what it could not read (R2-03, review 2026-12-16): a piece that is left out may be the very line that
    // names a student, so the note is then read in part only (family-core.js noteItem).
    let lost = 0;
    const str = v => (typeof v === 'string' ? v.trim() : ''), bad = () => { lost += 1; return null; };
    const list = v => { if (v !== undefined && v !== null && !Array.isArray(v)) bad(); return Array.isArray(v) ? v : []; }, text = v => { if (v !== undefined && v !== null && typeof v !== 'string') bad(); return str(v); };
    const line = x => (x && Array.isArray(x.runs) && x.runs.length && x.runs.every(r => r && typeof r.t === 'string') ? { runs: x.runs, head: text(x.head), file: text(x.file), warn: x.warn === true, notes: list(x.notes).map(line).filter(Boolean),
      // OUTLINE-WRITE-01: q = the note's own sentence under a line the review did not clear, inv = a line the review marked as
      // possibly not in the note; src = the note's own words this AI-written line stands on (never drawn: the name check reads it).
      ...(x.q === true ? { q: true } : {}), ...(x.inv === true ? { inv: true } : {}), ...(text(x.src) ? { src: str(x.src).slice(0, 4000) } : {}) } : bad());
    const table = t => ncTableOk(t) && t.cells.every(c => c.r < t.rows && c.c < t.cols && c.lines.every(l => typeof l === 'string')) ? t : bad();
    const item = x => {
      if (!x || typeof x !== 'object') return bad();
      const to = x.to === '학생' || x.to === '학부모' ? x.to : '', tables = list(x.tables).map(table).filter(Boolean);
      if (text(x.to) !== to) bad();
      // The students the note names for this line, in the note's own letters; none: the line is for the whole class.
      const listed = list(x.names), names = [...new Set(listed.map(str).filter(v => v && v.length <= 30))].slice(0, 60);
      if (listed.length > 60 || listed.some(v => !str(v) || str(v).length > 30)) bad();
      if (x.k === 'task') {
        // The task's title is the program's own words to the teacher (학생에게 안내하기): the readers get the note's lines only.
        const steps = list(x.steps).map(line).filter(Boolean);
        // own: the 할 일 is the teacher's (its title is none of the two 학생 titles), which ncTeacher folds. of: that title
        // and the note's own heading over the steps, never drawn: only the name check reads them.
        return steps.length || tables.length ? { k: 'task', to, names, own: !!text(x.title) && !NC_STUDENT_TASKS.has(str(x.title)), of: [str(x.title), text(x.heading)].filter(Boolean).join('\n'), due: text(x.due), duePlain: x.due_plain === true, ordered: x.ordered === true, steps, tables } : bad();
      }
      if (x.k === 'line') { const made = line(x); return made ? { k: 'line', to, names, sub: text(x.sub), line: made, tables: [] } : null; }
      // NOTICE-FULL-01: one of the four small headings of the whole-note message (핵심 안내, 일정·준비물, 세부 내용, 문의).
      if (x.k === 'sec') return str(x.text) ? { k: 'sec', to: '', names: [], sub: '', text: str(x.text).slice(0, 20), tables: [] } : bad();
      return x.k === 'table' && tables.length ? { k: 'table', to, names, sub: text(x.sub), src: text(x.src).slice(0, 4000), tables } : bad();
    };
    // Every item of a note that can be read, and how many pieces of it could not.
    const ncItemsOf = v => { lost = 0; const items = list(v).map(item).filter(Boolean); return { items, broken: lost }; };
    // NOTICE-HEAD-02 (owner 2026-12-03): the note's 두괄식 headline (NOTICE-HEAD-01: the kind of notice and one line of
    // what it is), as the outline saved it. None (an older outline, or fields the check refused): the note shows what it
    // showed before, never a greeting in its place.
    const headline = v => { const kind = str(v && v.kind), gist = str(v && v.gist); return kind && gist && kind.length <= 24 && gist.length <= 70 ? { kind, gist } : null; };
    const ncHeadlineOf = headline;
    return { NC_W, NC_PAGE_H, NC_MAX_PAGES, NC_MAX_BYTES, NC_MESSAGE_PAGES, NC_MESSAGE_BYTES, NC_SCALES, NC_SIDE_MAX, NC_TEXT_MAX, NC_VIEW_FIT, NC_THUMB_FIT, NC_THUMBS, NC_TOKENS, NC_CSS, NC_HOLDER_IDLE, NC_HOLDER_SHOT, NC_DATE, ncMarked, ncDay, NC_TB_SIZES, NC_SHORT, ncTableOk, ncHead, ncBodyRows, ncSafeNext, NcTable, ncRuns, ncLine, ncUnder, NC_DOT, ncMark, ncText, NcPage, NC_SIDE, ncTeacher, ncSplit, ncPutIn, ncHasIn, ncOpen, ncFolded, ncFoldedSaid, ncPart, ncCut, ncTitle, ncName, ncAll, ncOwn, ncFor, ncQuiet, ncWith, ncLeft, ncFlat, ncWords, ncItems, ncUrls, ncHolder, ncLayout, ncPngSize, ncBytes, ncFont, ncFontReady, ncDraw, ncShoot, ncFits, ncPictures, NC_NAME_TAILS, ncHangul, NC_WHO_SUB, ncRoster, ncAgrees, ncScanner, ncNames, ncMentions, ncGiven, ncIsGiven, NC_EVERYDAY, ncNameLike, ncIsFor, ncHeld, ncBareName, ncMarkNames, ncCard, ncCardKey, ncItemsOf, ncHeadlineOf };
  }
  window.TMNoticeCard = { make };
})();
