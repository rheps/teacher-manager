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
    // The lines of a note for one reader (the class, or the parents): marked for that reader, or for both (no mark).
    // A line that names a student (ncMarkNames) is never among them: it goes 1:1 to those students only, and the
    // guardians of those students do not get it. A line that was not checked against the roster is left out too.
    const ncOwn = (note, reader) => note.items.filter(x => x.nm && !x.nm.named && (!x.to || x.to === reader));
    const ncFor = (note, reader) => ncOwn(note, reader).length > 0;
    // The notes of today whose notice for this reader is in this state, in the order they were read. A reader the teacher
    // switched off (연결 → Brity 메신저) has none.
    const ncWith = (daily, reader, state) => (daily && daily.switches[reader] ? daily.notes.filter(n => n[NC_SIDE[reader]].state === state && ncFor(n, reader)) : []);
    // The guardian addresses a notice goes to: students 재적, one message an address, as the server counts them.
    const ncMail = s => String((s.guardian && s.guardian.email) || '').trim().toLowerCase();
    function ncGuardians(D) {
      const active = D.students.filter(s => s.status === '재적');
      return { active, count: new Set(active.map(ncMail).filter(Boolean)).size, none: active.filter(s => !ncMail(s)).length };
    }
    // Guardians an earlier send did not reach: not accepted, not tried, or with an address only since then. Never one that
    // got it, and never one whose result is unknown.
    const ncLeft = (s, guardians) => (s.state === 'sent' && s.counts && s.requestId ? Math.min(guardians, s.counts.rejected + s.counts.notAttempted + Math.max(0, guardians - s.counts.recipients)) : 0);
    // The card's items out of one note: the given lines of it (ncOwn, or the named lines of a 개인톡 row), under the note's
    // own title and nothing else (owner 2026-11-25: no small names like 내용 or 학부모 안내, nothing to sort out).
    const ncFlat = text => String(text || '').replace(/\s+/g, '');
    const ncWords = line => line.runs.map(r => r.t).join('') + ' ' + (line.notes || []).map(ncWords).join(' ');
    function ncItems(note, own) {
      const items = [];
      let n = 0;
      const push = it => { items.push({ ...it, id: note.key + ':' + n, head: n ? '' : note.title, cls: n ? ' att-nc-in' : ' att-nc-bs' }); n += 1; };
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
      // A note with no title of its own is titled by its first sentence (a short note sent as one line). When the first
      // line already says the title, the heading is left out so the sentence shows once (SHORT-NOTICE-01).
      const first = items[0], said = first && first.kind === 'line' ? ncFlat(first.line.runs.map(r => r.t).join('')) : '';
      const name = first ? ncFlat(first.head).replace(/(…|\.{3})$/, '') : '';
      if (name && said.startsWith(name)) first.head = '';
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
    /* NOTICE-PERSONAL-01, review 2026-11-27: which lines of a notice name a student. The window decides this from the
       class roster and never trusts the AI alone: a line, a 대상 학생 row or a table that names a student must not be
       drawn into the class picture or the parents' picture, whatever the outline says (and an outline made before
       RULES_REV 9 says nothing). A line is NAMED when
         (a) the outline lists names for it, or
         (b) its words (a table: its caption and every cell) hold an enrolled student's full name as a whole name: the
             letter before it is not Hangul (a number's 번/반/학년 may stand there), and after it comes the end, a letter
             that is not Hangul, or one of NC_NAME_TAILS (은, 는, 에게, 학생, …), or
         (c) they hold a name the outline lists for another line of the same note, or
         (d) it is a 대상 row that reads like a roster ("3번 ○○○", "20311 ○○○").
       Its recipients are the enrolled students found in (a) and (b): exactly one student of that name in the class, and
       a number, class, grade or 학번 written beside the name must be that student's own (ncAgrees). Every other name
       counts as "명단에 없는 이름". A named line with no recipient goes to nobody. */
    const NC_NAME_TAILS = ['에게', '한테', '학생', '이랑', '으로', '은', '는', '이', '가', '을', '를', '의', '와', '과', '도', '만', '께', '랑', '군', '양', '님', '씨', '에', '로'];
    const ncHangul = c => !!c && c >= '가' && c <= '힣';
    // The 대상 rows of the 학생·학부모 안내 box (structure_summary SECTIONS), and what a roster entry looks like in one.
    const NC_WHO_SUB = '대상', NC_ROSTER_LIKE = /(?:\d{1,3}\s*번|\d{4,5})\s*([가-힣]{2,4})(?![가-힣])/g;
    const ncRoster = D => {
      const byName = new Map();
      D.students.filter(s => s.status === '재적').forEach(s => { const name = String(s.name || '').replace(/\s/g, ''); if (name.length >= 2) { if (!byName.has(name)) byName.set(name, []); byName.get(name).push(s); } });
      return { byName, grade: Number(D.doc.grade) || 0, cls: Number(D.doc.classNumber) || 0 };
    };
    // What is written right before and right after a name must agree with the student and with the teacher's own class:
    // "2학년 3반 5번", "3반", "5번", "2-3", "2-3-5", a 학번 (학년, 반, 번호: 20305 or 2305), and the same in brackets
    // after the name. A class or a grade that cannot be compared (the teacher's own is not known) does not agree.
    function ncAgrees(before, after, student, roster) {
      const same = (grade, cls, no) => (grade === undefined || (roster.grade > 0 && Number(grade) === roster.grade)) && (cls === undefined || (roster.cls > 0 && Number(cls) === roster.cls))
        && (no === undefined || Number(no) === student.n);
      const code = digits => (digits.length === 5 ? same(digits[0], digits.slice(1, 3), digits.slice(3)) : same(digits[0], digits[1], digits.slice(2)));
      const check = text => {
        let m = /(?:^|[^\d])(\d{4,5})$/.exec(text);
        if (m) return code(m[1]);
        m = /(?:^|[^\d-])(\d{1,2})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(text);
        if (m) return same(m[1], m[2], m[3]);
        m = /(?:(\d{1,2})학년)?(?:(\d{1,2})반)?(?:(\d{1,3})(번)?)?$/.exec(text);
        if (m[3] !== undefined && !m[4] && m[3].length > 2) return false;   // "305 ○○○": not a number that can be read
        return same(m[1], m[2], m[3]);
      };
      // What stands before the name on its own line; for a name that begins a line (a table cell), the line above when
      // it is nothing but a number (the 번호 cell beside the name).
      const rows = before.split('\n'), line = rows.pop(), above = rows.length ? rows[rows.length - 1].trim() : '';
      const lead = (line.trim() || (/^[\d\s학년반번-]{1,12}$/.test(above) ? above : '')).replace(/[\s([{.,·:]+$/g, '').replace(/\s+/g, '');
      if (!check(lead)) return false;
      // "2반 ○○○, △△△": the class or grade written last on the same line holds for the names after it.
      const last = re => { const all = line.match(re); return all ? /\d+/.exec(all[all.length - 1])[0] : undefined; };
      if (!same(last(/\d{1,2}\s*학년/g), last(/\d{1,2}\s*반/g), undefined)) return false;
      const tail = /^\s*[([{]([^)\]}]{1,16})[)\]}]/.exec(after);
      return !tail || !/\d/.test(tail[1]) || check(tail[1].replace(/\s+/g, ''));
    }
    // Every enrolled name found in one text: the students it surely means, and the names it holds that mean nobody here.
    function ncScan(text, roster) {
      const ids = new Map(), odd = new Set();
      let named = false;
      roster.byName.forEach((list, name) => {
        for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
          const before = text.slice(Math.max(0, at - 120), at), rest = text.slice(at + name.length);
          if (ncHangul(before.slice(-1)) && !/\d\s*(?:번|반|학년)$/.test(before)) continue;
          if (ncHangul(rest[0]) && !NC_NAME_TAILS.some(t => rest.startsWith(t))) continue;
          named = true;
          if (list.length === 1 && ncAgrees(before, rest.slice(0, 24), list[0], roster)) ids.set(list[0].id, list[0]); else odd.add(name);
        }
      });
      return { named, ids, odd };
    }
    // OUTLINE-WRITE-01: a line the AI wrote is also read by the note's own words it stands on (line.src), so a student the
    // note names is found even when the written line left the name out; such a line never goes into the class picture.
    const ncLineWords = line => [line.head || '', line.runs.map(r => r.t).join(''), line.src || '', ...(line.notes || []).map(ncLineWords)].join('\n');
    const ncItemWords = x => [x.k === 'line' ? ncLineWords(x.line) : '', x.k === 'task' ? x.steps.map(ncLineWords).join('\n') + '\n' + x.due : '',
      ...x.tables.map(t => [t.caption || ''].concat(t.cells.flatMap(c => c.lines)).join('\n'))].join('\n');
    const ncBareName = text => String(text).replace(/\d+\s*(?:학년|반|번)?/g, '').replace(/[\s()[\]{}.,·:;-]/g, '');
    // Marks every item of every note with nm: { named, ids: Map(student id -> student), odd: Set(names that mean nobody) }.
    function ncMarkNames(daily, D) {
      const roster = ncRoster(D);
      daily.notes.forEach(note => {
        const listed = new Set(note.items.flatMap(x => x.names).map(ncBareName).filter(n => n.length >= 2 && !roster.byName.has(n)));
        // The names of a 대상 row that reads like a roster count as listed for the whole note.
        note.items.filter(x => x.sub === NC_WHO_SUB).forEach(x => { for (const m of ncItemWords(x).matchAll(NC_ROSTER_LIKE)) if (!roster.byName.has(m[1])) listed.add(m[1]); });
        note.items.forEach(x => {
          const words = ncItemWords(x), found = ncScan(words, roster), ids = new Map(found.ids), odd = new Set(found.odd);
          let named = found.named || x.names.length > 0;
          x.names.forEach(name => { const one = ncScan(name, roster); one.ids.forEach((s, id) => ids.set(id, s)); if (!one.ids.size) odd.add(name); });
          listed.forEach(name => {
            for (let at = words.indexOf(name); at >= 0; at = words.indexOf(name, at + 1)) {
              const rest = words[at + name.length];
              if (ncHangul(words[at - 1]) && !/\d\s*(?:번|반|학년)$/.test(words.slice(Math.max(0, at - 6), at))) continue;
              if (ncHangul(rest) && !NC_NAME_TAILS.some(t => words.startsWith(t, at + name.length))) continue;
              named = true; odd.add(name);
            }
          });
          if (!named && x.sub === NC_WHO_SUB && ncItemWords(x).search(new RegExp(NC_ROSTER_LIKE.source)) >= 0) { named = true; odd.add('(명단)'); }
          x.nm = { named, ids, odd, strange: found.odd };
        });
        // A name the note writes with another class or number somewhere is not this class's student anywhere in the note.
        const strange = new Set(note.items.flatMap(x => [...x.nm.strange]));
        note.items.forEach(x => strange.forEach(name => (roster.byName.get(name) || []).forEach(s => { if (x.nm.ids.delete(s.id)) x.nm.odd.add(name); })));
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
    const list = v => (Array.isArray(v) ? v : []), str = v => (typeof v === 'string' ? v.trim() : '');
    const line = x => (x && Array.isArray(x.runs) && x.runs.length && x.runs.every(r => r && typeof r.t === 'string') ? { runs: x.runs, head: str(x.head), file: str(x.file), warn: x.warn === true, notes: list(x.notes).map(line).filter(Boolean),
      // OUTLINE-WRITE-01: q = the note's own sentence under a line the review did not clear, inv = a line the review marked as
      // possibly not in the note; src = the note's own words this AI-written line stands on (never drawn: the name check reads it).
      ...(x.q === true ? { q: true } : {}), ...(x.inv === true ? { inv: true } : {}), ...(str(x.src) ? { src: str(x.src).slice(0, 4000) } : {}) } : null);
    const item = x => {
      if (!x || typeof x !== 'object') return null;
      const to = x.to === '학생' || x.to === '학부모' ? x.to : '', tables = list(x.tables).filter(ncTableOk);
      // The students the note names for this line, in the note's own letters; none: the line is for the whole class.
      const names = [...new Set(list(x.names).map(str).filter(v => v && v.length <= 30))].slice(0, 60);
      if (x.k === 'task') {
        // The task's title is the program's own words to the teacher (학생에게 안내하기): the readers get the note's lines only.
        const steps = list(x.steps).map(line).filter(Boolean);
        return steps.length || tables.length ? { k: 'task', to, names, due: str(x.due), duePlain: x.due_plain === true, ordered: x.ordered === true, steps, tables } : null;
      }
      if (x.k === 'line') { const made = line(x); return made ? { k: 'line', to, names, sub: str(x.sub), line: made, tables: [] } : null; }
      // NOTICE-FULL-01: one of the four small headings of the whole-note message (핵심 안내, 일정·준비물, 세부 내용, 문의).
      if (x.k === 'sec') return str(x.text) ? { k: 'sec', to: '', names: [], sub: '', text: str(x.text).slice(0, 20), tables: [] } : null;
      return x.k === 'table' && tables.length ? { k: 'table', to, names, sub: str(x.sub), tables } : null;
    };
    // NOTICE-HEAD-02 (owner 2026-12-03): the note's 두괄식 headline (NOTICE-HEAD-01: the kind of notice and one line of
    // what it is), as the outline saved it. None (an older outline, or fields the check refused): the note shows what it
    // showed before, never a greeting in its place.
    const headline = v => { const kind = str(v && v.kind), gist = str(v && v.gist); return kind && gist && kind.length <= 24 && gist.length <= 70 ? { kind, gist } : null; };
    const ncLineOf = line, ncItemOf = item, ncHeadlineOf = headline;
    return { NC_W, NC_PAGE_H, NC_MAX_PAGES, NC_MAX_BYTES, NC_MESSAGE_PAGES, NC_MESSAGE_BYTES, NC_SCALES, NC_SIDE_MAX, NC_TEXT_MAX, NC_VIEW_FIT, NC_THUMB_FIT, NC_THUMBS, NC_TOKENS, NC_CSS, NC_HOLDER_IDLE, NC_HOLDER_SHOT, NC_DATE, ncMarked, ncDay, NC_TB_SIZES, NC_SHORT, ncTableOk, ncHead, ncBodyRows, ncSafeNext, NcTable, ncRuns, ncLine, ncUnder, NC_DOT, ncMark, ncText, NcPage, NC_SIDE, ncOwn, ncFor, ncWith, ncMail, ncGuardians, ncLeft, ncFlat, ncWords, ncItems, ncUrls, ncHolder, ncLayout, ncPngSize, ncBytes, ncFont, ncFontReady, ncDraw, ncShoot, ncFits, ncPictures, NC_NAME_TAILS, ncHangul, NC_WHO_SUB, NC_ROSTER_LIKE, ncRoster, ncAgrees, ncScan, ncLineWords, ncItemWords, ncBareName, ncMarkNames, ncCard, ncCardKey, ncLineOf, ncItemOf, ncHeadlineOf };
  }
  window.TMNoticeCard = { make };
})();
