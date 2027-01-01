(async function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => Math.round(n).toLocaleString('en-GB');
  const LEVELS = ['N5', 'N4', 'N3', 'N2', 'N1'];

  async function get(url, fallback) {
    try {
      const r = await fetch(url, { cache: 'no-cache' });
      if (!r.ok) throw new Error(r.status);
      return await r.json();
    } catch (e) {
      if (fallback !== undefined) return fallback;
      throw new Error('Could not load ' + url);
    }
  }

  // ---- dates: 'YYYY-MM-DD' strings and whole-day numbers ----
  const dnum = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
  const dstr = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
  const fmt = (s, opts) => new Date(dnum(s) * 864e5).toLocaleDateString('en-GB',
    Object.assign({ day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }, opts));
  const fmtDur = (min) => { const h = Math.floor(min / 60), m = Math.round(min % 60); return h ? `${h} h ${m ? m + ' min' : ''}`.trim() : `${m} min`; };
  const hours = (min) => (min / 60).toFixed(1).replace(/\.0$/, '');

  const app = $('#app');
  let plan, anki, log, meta, jlpt;
  try {
    [plan, anki, log, meta, jlpt] = await Promise.all([
      get('plan.json'), get('data/anki.json'), get('data/log.json', { sessions: [] }),
      get('data/meta.json', null), get('data/jlpt_kanji.json'),
    ]);
  } catch (e) {
    app.innerHTML = `<p class="muted">${esc(e.message)}. Try reloading the page.</p>`;
    return;
  }

  const todayS = new Intl.DateTimeFormat('en-CA', { timeZone: plan.timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(Date.now() - (plan.rollover_hour || 0) * 36e5));
  const today = dnum(todayS);

  // ---- nav, footer, tooltips ----
  const page = document.body.dataset.page;
  const level = new URLSearchParams(location.search).get('level') || 'N5';
  $('#nav').innerHTML = [['index.html', 'Overview', page === 'index']]
    .concat(LEVELS.map((l) => [`level.html?level=${l}`, l, page === 'level' && level === l]))
    .concat([['log.html', 'Log', page === 'log'], ['how.html', 'How it works', page === 'how']])
    .map(([h, t, on]) => `<a href="${h}"${on ? ' class="on" aria-current="page"' : ''}>${t}</a>`).join('');
  if (meta && meta.generated) {
    $('#updated').textContent = 'Anki data updated ' + new Date(meta.generated).toLocaleString('en-GB',
      { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: plan.timezone }) + ' (Tokyo time).';
  }
  const tip = $('#tip');
  const showTip = (e) => {
    const el = e.target.closest && e.target.closest('[data-tip]');
    if (!el) { tip.hidden = true; return; }
    tip.textContent = el.dataset.tip; tip.hidden = false;
    const r = el.getBoundingClientRect(), t = tip.getBoundingClientRect();
    tip.style.left = Math.max(6, Math.min(window.innerWidth - t.width - 6, r.left + r.width / 2 - t.width / 2)) + 'px';
    tip.style.top = (r.top - t.height - 6 < 0 ? r.bottom + 6 : r.top - t.height - 6) + 'px';
  };
  document.addEventListener('mouseover', showTip);
  document.addEventListener('focusin', showTip);
  document.addEventListener('click', showTip);
  document.addEventListener('scroll', () => { tip.hidden = true; }, true);

  // ---- stage maths ----
  function stageInfo(st) {
    const a = anki.stages[st.id] || { total: 0, learned: 0, mature: 0, daily: {} };
    const total = a.total || st.estimate_cards || 0;
    const start = dnum(st.start), end = dnum(st.end);
    let since = 0, week = 0;
    for (const [d, n] of Object.entries(a.daily || {})) {
      const x = dnum(d);
      if (x >= start) since += n;
      if (x > today - 7 && x <= today) week += n;
    }
    const baseline = a.learned - since;
    const elapsed = Math.max(0, Math.min(today, end) - start + 1);
    const dueByYesterday = Math.min(total, baseline + st.pace * Math.max(0, elapsed - (today <= end ? 1 : 0)));
    const dueByTonight = Math.min(total, baseline + st.pace * elapsed);
    let status = 'On plan';
    if (a.learned >= total && total) status = 'Finished';
    else if (today < start) status = 'Starts ' + fmt(st.start);
    else if (a.learned < dueByYesterday) status = `${num(dueByYesterday - a.learned)} cards behind plan`;
    else if (a.learned > dueByTonight) status = `${num(a.learned - dueByTonight)} cards ahead of plan`;
    const remaining = Math.max(0, total - a.learned);
    const avg = week / 7;
    return {
      st, total, learned: a.learned, mature: a.mature, remaining, start, end, status, avg,
      frac: total ? a.learned / total : 0,
      projected: avg > 0 && remaining ? dstr(today + Math.ceil(remaining / avg)) : null,
    };
  }
  const stages = plan.stages.map(stageInfo);
  const kanjiStages = new Set(plan.stages.filter((s) => s.kind === 'kanji').map((s) => s.id));
    const kanjiByChar = Object.fromEntries(anki.kanji.map((k) => [k.k, k]));
  const meter = (frac, cls) => `<div class="meter ${cls || ''}"><i style="width:${(Math.min(1, frac) * 100).toFixed(1)}%"></i></div>`;

  const stageById = Object.fromEntries(plan.stages.map((s) => [s.id, s]));
  const KANJI_RE = /[\u3400-\u9fff]/g;
  // Bonus kanji for a level: used by that level's vocab deck, but not on its
  // exam list and not already shown on a lower level's page.
  const bonusByLevel = {};
  {
    const seen = new Set();
    for (const l of LEVELS) {
      const list = new Set(jlpt[l] || '');
      const ids = plan.stages.filter((s) => s.kind === 'vocab' && s.level === l).map((s) => s.id);
      const used = new Set();
      for (const w of anki.words) if (ids.includes(w.s)) for (const c of w.w.match(KANJI_RE) || []) used.add(c);
      bonusByLevel[l] = [...used].filter((c) => !list.has(c) && !seen.has(c)).sort();
      for (const c of list) seen.add(c);
      for (const c of used) seen.add(c);
    }
  }
  function levelStats(l) {
    const chars = [...(jlpt[l] || '')];
    const ids = plan.stages.filter((s) => s.kind === 'vocab' && s.level === l).map((s) => s.id);
    const words = anki.words.filter((w) => ids.includes(w.s));
    const est = plan.stages.filter((s) => ids.includes(s.id)).reduce((n, s) => n + (s.estimate_words || 0), 0);
    const isLearned = (c) => kanjiByChar[c] && kanjiByChar[c].l;
    return {
      chars, words, ids, bonus: bonusByLevel[l],
      kLearned: chars.filter(isLearned).length,
      bLearned: bonusByLevel[l].filter(isLearned).length,
      wLearned: words.filter((w) => w.l).length,
      wTotal: words.length || est,
    };
  }

  // ---- log maths ----
  const sessions = log.sessions || [];
  const minutesByDay = {};
  for (const s of sessions) minutesByDay[s.date] = (minutesByDay[s.date] || 0) + (s.minutes || 0);
  const totalMin = sessions.reduce((n, s) => n + (s.minutes || 0), 0);
  const weekMin = Object.entries(minutesByDay).filter(([d]) => dnum(d) > today - 7 && dnum(d) <= today).reduce((n, [, m]) => n + m, 0);
  // A day counts if it has a logged session or any Anki reviews.
  const activeDays = new Set(Object.keys(minutesByDay).filter((d) => minutesByDay[d] > 0));
  for (const [d, a] of Object.entries(anki.activity || {})) if (a.reviews > 0) activeDays.add(d);
  function streak() {
    let n = 0, d = activeDays.has(todayS) ? today : today - 1;
    while (activeDays.has(dstr(d))) { n++; d--; }
    return n;
  }
  function longestStreak() {
    let best = 0, run = 0, prev = null;
    for (const d of [...activeDays].map(dnum).sort((a, b) => a - b)) {
      run = prev !== null && d === prev + 1 ? run + 1 : 1;
      best = Math.max(best, run); prev = d;
    }
    return best;
  }
  function streakCard() {
    const n = streak(), doneToday = activeDays.has(todayS);
    const dots = Array.from({ length: 14 }, (_, i) => {
      const d = dstr(today - 13 + i), on = activeDays.has(d), a = (anki.activity || {})[d], m = minutesByDay[d] || 0;
      const what = on ? [m && fmtDur(m) + ' logged', a && a.reviews && `${num(a.reviews)} Anki reviews`].filter(Boolean).join(', ') : 'no study';
      return `<span class="sd${on ? ' on' : ''}${d === todayS ? ' today' : ''}" tabindex="0" data-tip="${esc(`${fmt(d, { weekday: 'short', year: undefined })}: ${what}`)}"><i></i><small>${fmt(d, { weekday: 'narrow', day: undefined, month: undefined, year: undefined })}</small></span>`;
    }).join('');
    const msg = !n ? 'Study today to start a streak.' : doneToday ? 'Today is done. Keep it going tomorrow.' : 'Study today to keep it alive.';
    return `<section class="card streak">
      <div class="streak-n"><span class="value">${n}</span><span class="unit">day streak</span></div>
      <div class="streak-side">
        <div class="streak-days" aria-label="Last 14 days">${dots}</div>
        <div class="muted small">${msg} Longest streak: ${longestStreak()} ${longestStreak() === 1 ? 'day' : 'days'}.</div>
      </div>
    </section>`;
  }
  // Average over every day since the plan started, rest days included.
  const planStart = Math.min(...plan.stages.map((s) => dnum(s.start)));
  const planDays = Math.max(1, today - planStart + 1);
  const avgMin = Object.entries(minutesByDay).filter(([d]) => dnum(d) >= planStart && dnum(d) <= today).reduce((n, [, m]) => n + m, 0) / planDays;

  // Minutes of logged sessions by weekday (Mon=0) and hour of day.
  function sessionHeat() {
    const g = Array.from({ length: 7 }, () => new Array(24).fill(0));
    for (const s of sessions) {
      if (!s.start || !s.minutes) continue;
      const [h, m] = s.start.split(':').map(Number);
      let wd = (new Date(dnum(s.date) * 864e5).getUTCDay() + 6) % 7, t = h * 60 + m, left = s.minutes;
      while (left > 0) {
        const step = Math.min(left, 60 - (t % 60));
        g[wd][Math.floor(t / 60)] += step;
        left -= step; t += step;
        if (t >= 1440) { t = 0; wd = (wd + 1) % 7; }
      }
    }
    return g;
  }
  function heatmap(g, unit) {
    const max = Math.max(...g.flat());
    if (!max) return '';
    const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const rows = g.map((row, d) => `<span class="hm-day">${names[d]}</span>` + row.map((v, h) => {
      const pct = v ? Math.round(18 + 82 * (v / max)) : 0;
      return `<span class="hm-c" tabindex="0" style="${v ? `background:color-mix(in srgb, var(--kanji) ${pct}%, var(--track))` : ''}" data-tip="${esc(`${names[d]} ${String(h).padStart(2, '0')}:00–${String(h + 1).padStart(2, '0')}:00 · ${v ? fmtDur(Math.max(1, v)) + ' ' + unit : 'nothing'}`)}"></span>`;
    }).join('')).join('');
    const axis = '<span></span>' + Array.from({ length: 24 }, (_, h) => `<span class="hm-h">${h % 3 === 0 ? String(h).padStart(2, '0') : ''}</span>`).join('');
    return `<div class="hm">${rows}${axis}</div>
      <div class="hm-legend"><span>Less</span>${[0, 18, 45, 72, 100].map((p) => `<i style="${p ? `background:color-mix(in srgb, var(--kanji) ${p}%, var(--track))` : ''}"></i>`).join('')}<span>More · busiest hour: ${fmtDur(max)}</span></div>`;
  }

  const sessionRow = (s) => `<div class="sess"><span class="t">${esc(s.start || '')}${s.end ? '–' + esc(s.end) : ''}</span>
    <span>${s.minutes ? fmtDur(s.minutes) : ''}</span>
    <span>${esc([s.activity, s.place].filter(Boolean).join(' · '))}</span>
    ${s.notes ? `<span class="n">${esc(s.notes)}</span>` : ''}</div>`;

  // ======================= pages =======================
  if (page === 'index') renderIndex();
  else if (page === 'level') renderLevel();
  else if (page === 'how') renderHow();
  else renderLog();

  function renderIndex() {
    const kTotal = anki.kanji.length, kLearned = anki.kanji.filter((k) => k.l).length;
    const wTotal = LEVELS.reduce((n, l) => n + levelStats(l).wTotal, 0), wLearned = anki.words.filter((w) => w.l).length;
    const cur = stages.find((s) => s.total && s.learned < s.total) || stages[stages.length - 1];

    // timeline
    const t0 = Math.min(...stages.map((s) => s.start)), t1 = Math.max(...stages.map((s) => s.end)) + 1;
    const pos = (d) => ((d - t0) / (t1 - t0)) * 100;
    const ticks = [];
    for (let d = new Date(t0 * 864e5); d.getTime() / 864e5 < t1; d.setUTCMonth(d.getUTCMonth() + 1, 1)) {
      const n = d.getTime() / 864e5;
      if (d.getUTCMonth() % 3 === 0 && n >= t0) {
        ticks.push(`<span style="left:${pos(n).toFixed(2)}%">${d.toLocaleDateString('en-GB', { month: 'short', year: d.getUTCMonth() === 0 || !ticks.length ? 'numeric' : undefined, timeZone: 'UTC' })}</span>`);
      }
    }
    const todayLine = today >= t0 && today < t1 ? `<span class="tl-today" style="left:${pos(today + 0.5).toFixed(2)}%"></span>` : '';
    const rows = stages.map((s) => `
      <div class="tl-row">
        <div class="tl-label">${esc(s.st.title)}<span class="num">${num(s.learned)} / ${num(s.total)}</span></div>
        <div class="tl-track" tabindex="0" data-tip="${esc(`${s.st.title}: ${fmt(s.st.start)} – ${fmt(s.st.end)}, ${s.st.pace} a day. ${num(s.learned)} of ${num(s.total)} cards (${Math.round(s.frac * 100)}%). ${s.status}.`)}">
          <span class="tl-bar ${s.st.kind === 'vocab' ? 'vocab' : ''}" style="left:${pos(s.start).toFixed(2)}%;width:${(pos(s.end + 1) - pos(s.start)).toFixed(2)}%"><i style="width:${(s.frac * 100).toFixed(1)}%"></i></span>
          ${todayLine}
        </div>
      </div>`).join('');

    // recently learned
    const recentK = anki.kanji.filter((k) => k.l && k.d && dnum(k.d) > today - 7);
    const recentW = anki.words.filter((w) => w.l && w.d && dnum(w.d) > today - 7);
    const days = [...new Set(recentK.concat(recentW).map((x) => x.d))].sort().reverse();
    const recent = days.map((d) => {
      const ks = recentK.filter((k) => k.d === d), ws = recentW.filter((w) => w.d === d);
      return `<h3>${d === todayS ? 'Today' : fmt(d, { weekday: 'short', year: undefined })} · ${[ks.length && `${ks.length} kanji`, ws.length && `${ws.length} words`].filter(Boolean).join(', ')}</h3>
        ${ks.length ? `<div class="kgrid recent">${ks.map((k) => `<span class="k learned" lang="ja">${esc(k.k)}<small lang="en">${esc(k.kw)}</small></span>`).join('')}</div>` : ''}
        ${ws.length ? `<div class="chips" style="margin-top:8px">${ws.map((w) => `<span class="chip"><b lang="ja">${esc(w.w)}</b><span>${esc(w.m)}</span></span>`).join('')}</div>` : ''}`;
    }).join('') || '<p class="muted">Nothing new in the last 7 days. Study in Anki, sync, and new kanji and words show up here.</p>';

    const levels = LEVELS.map((l) => {
      const s = levelStats(l);
      return `<a class="level" href="level.html?level=${l}">
        <span class="name">${l}</span>
        <div class="meter-row"><span>Kanji</span>${meter(s.chars.length ? s.kLearned / s.chars.length : 0)}<span class="num">${num(s.kLearned)} / ${num(s.chars.length)}</span></div>
        <div class="meter-row"><span>Vocab</span>${meter(s.wTotal ? s.wLearned / s.wTotal : 0, 'vocab')}<span class="num">${num(s.wLearned)} / ${num(s.wTotal)}</span></div>
      </a>`;
    }).join('');

    const lastSessions = sessions.slice(-5).reverse();
    app.innerHTML = `
      ${streakCard()}
      <div class="tiles">
        <div class="tile"><div class="label">Kanji learned</div><div class="value">${num(kLearned)}</div><div class="sub">of ${num(kTotal)} in the plan</div></div>
        <div class="tile"><div class="label">Words learned</div><div class="value">${num(wLearned)}</div><div class="sub">of ${num(wTotal)} in the plan</div></div>
        <div class="tile"><div class="label">Hours logged</div><div class="value">${hours(totalMin)}</div><div class="sub">${fmtDur(avgMin)} a day on average</div></div>
      </div>

      <section class="card">
        <h2>Now: ${esc(cur.st.title)}</h2>
        <div class="now">
          <div>
            <div class="big">${num(cur.learned)} / ${num(cur.total)} cards</div>
            <div style="margin:8px 0">${meter(cur.frac, cur.st.kind === 'vocab' ? 'vocab' : '')}</div>
            <div class="muted small">${esc(cur.status)}</div>
          </div>
          <dl class="facts">
            <dt>Planned</dt><dd>${fmt(cur.st.start)} – ${fmt(cur.st.end)}, ${cur.st.pace} new cards a day</dd>
            <dt>Left</dt><dd>${num(cur.remaining)} cards</dd>
            <dt>Last 7 days</dt><dd>${cur.avg ? cur.avg.toFixed(1) + ' new cards a day' : 'no new cards yet'}</dd>
            <dt>At that pace</dt><dd>${cur.projected ? 'finishes ' + fmt(cur.projected) : '–'}</dd>
          </dl>
        </div>
      </section>

      <section class="card">
        <h2>Timeline</h2>
        <div class="legend"><span><i class="dot"></i>Kanji (RTK)</span><span><i class="dot vocab"></i>Vocab (Tango)</span><span>Solid = learned · line = today</span></div>
        <div class="tl">${rows}</div>
        <div class="tl-axis"><span></span><div class="tl-ticks">${ticks.join('')}</div></div>
      </section>

      <section class="card"><h2>Recently learned</h2>${recent}</section>

      <section style="margin-top:16px"><div class="levels">${levels}</div></section>

      <section class="card">
        <h2>Latest study sessions</h2>
        ${lastSessions.length ? lastSessions.map((s) => `<div class="day"><h3>${fmt(s.date, { weekday: 'short' })}</h3>${sessionRow(s)}</div>`).join('') + '<p class="small"><a href="log.html">Full log</a></p>'
          : '<p class="muted">No sessions logged yet. Add a row to the study log sheet and it shows up here.</p>'}
      </section>`;
  }

  function renderLevel() {
    const l = LEVELS.includes(level) ? level : 'N5';
    const s = levelStats(l);
    document.title = `${l} · Japanese study`;
    const tile = (c) => {
      const k = kanjiByChar[c];
      if (!k) return `<span class="k off" lang="ja" tabindex="0" data-tip="Not in the plan (no card in RTK Parts 01–05)">${c}</span>`;
      const where = stageById[k.s].title;
      return k.l
        ? `<span class="k learned" lang="ja" tabindex="0" data-tip="${esc(`${k.kw} · learned ${k.d ? fmt(k.d) : 'earlier'} · ${where}`)}">${c}</span>`
        : `<span class="k" lang="ja" tabindex="0" data-tip="${esc(`${k.kw} · not learned yet · ${where}`)}">${c}</span>`;
    };
    const legend = (chars) => {
      const off = chars.filter((c) => !kanjiByChar[c]).length;
      return `<div class="legend" style="margin-bottom:10px"><span><span class="k learned" style="width:18px;height:18px;display:inline-block;vertical-align:-4px"></span> learned</span><span>outlined = not yet</span>${off ? `<span>dashed = not in the plan (${off})</span>` : ''}</div>`;
    };
    const stage = plan.stages.find((x) => s.ids.includes(x.id));
    const words = s.words.slice().sort((a, b) => (b.l - a.l) || (a.d && b.d ? b.d.localeCompare(a.d) : 0));

    app.innerHTML = `
      <h1>JLPT ${l}</h1>
      <section class="card">
        <h2>JLPT ${l} kanji</h2>
        <p class="muted small" style="margin-top:-6px">The kanji on the ${l} exam list.</p>
        <div class="meter-row" style="margin:0 0 12px"><span>Learned</span>${meter(s.chars.length ? s.kLearned / s.chars.length : 0)}<span class="num">${num(s.kLearned)} / ${num(s.chars.length)}</span></div>
        ${legend(s.chars)}
        <div class="kgrid">${s.chars.map(tile).join('')}</div>
      </section>
      ${s.bonus.length ? `<section class="card">
        <h2>Bonus kanji</h2>
        <p class="muted small" style="margin-top:-6px">Not on the ${l} exam list, but used by the ${l} vocab deck.</p>
        <div class="meter-row" style="margin:0 0 12px"><span>Learned</span>${meter(s.bLearned / s.bonus.length)}<span class="num">${num(s.bLearned)} / ${num(s.bonus.length)}</span></div>
        ${legend(s.bonus)}
        <div class="kgrid">${s.bonus.map(tile).join('')}</div>
      </section>` : ''}
      <section class="card">
        <h2>Vocab</h2>
        <div class="meter-row" style="margin:0 0 12px"><span>Learned</span>${meter(s.wTotal ? s.wLearned / s.wTotal : 0, 'vocab')}<span class="num">${num(s.wLearned)} / ${num(s.wTotal)}</span></div>
        ${stage && stage.note ? `<p class="muted small">${esc(stage.note)}.</p>` : ''}
        ${words.length ? `<div class="controls"><input type="search" id="q" placeholder="Search words" aria-label="Search words">
          <label><input type="checkbox" id="only"> Learned only</label><span class="muted" id="count"></span></div>
          <table><thead><tr><th>Word</th><th>Reading</th><th>Meaning</th><th class="num">Learned</th></tr></thead><tbody id="rows"></tbody></table>`
          : '<p class="muted">No deck for this level yet.</p>'}
      </section>`;

    if (!words.length) return;
    const draw = () => {
      const q = $('#q').value.trim().toLowerCase(), only = $('#only').checked;
      const list = words.filter((w) => (!only || w.l) && (!q || (w.w + ' ' + w.r + ' ' + w.m).toLowerCase().includes(q)));
      $('#count').textContent = `${num(list.length)} of ${num(words.length)} words`;
      $('#rows').innerHTML = list.map((w) => `<tr><td class="jp" lang="ja">${esc(w.w)}</td><td lang="ja">${esc(w.r)}</td><td>${esc(w.m)}</td><td class="num">${w.l ? (w.d ? fmt(w.d) : 'earlier') : '<span class="muted">–</span>'}</td></tr>`).join('');
    };
    $('#q').addEventListener('input', draw);
    $('#only').addEventListener('change', draw);
    draw();
  }

  function renderHow() {
    const paces = (kind) => {
      const by = {};
      for (const s of plan.stages) if (s.kind === kind) (by[s.pace] = by[s.pace] || []).push(s.level || s.title);
      return Object.entries(by).sort((a, b) => b[0] - a[0]);
    };
    const kanjiPace = paces('kanji').map(([p]) => p).join(' or ');
    const list = (a) => (a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0]);
    const vocabPace = paces('vocab').map(([p, ls]) => `${p} a day for ${list(ls)}`).join(', and ');
    const kanjiTotal = stages.filter((s) => s.st.kind === 'kanji').reduce((n, s) => n + s.total, 0);
    const last = stages[stages.length - 1];
    const steps = stages.map((s) => `<tr><td>${esc(s.st.title)}</td><td>${s.st.kind === 'kanji' ? 'Kanji' : 'Vocab'}</td><td class="num">${num(s.total)}</td><td class="num">${s.st.pace}</td><td class="num">${fmt(s.st.start)} – ${fmt(s.st.end)}</td></tr>`).join('');

    app.innerHTML = `
      <h1>How it works</h1>
      <div class="prose">
        <p>This site tracks my Japanese study. This page explains the routine behind the numbers, and what the numbers leave out.</p>

        <section class="card">
          <h2>The routine</h2>
          <p>Everything here is studied in <a href="https://apps.ankiweb.net/">Anki</a>, a flashcard app that shows each card again just before I would forget it. I work through two kinds of decks, one after the other.</p>
          <p><b><i class="dot"></i>Kanji.</b> I learn kanji with the method from the book <i>Remembering the Kanji</i>. Each kanji gets an English keyword and a short story built from its parts, so a complicated character becomes a few pieces I already know. My decks are ordered by how often each kanji turns up in real Japanese, and every kanji comes after the parts it is made of. I learn ${kanjiPace} new kanji a day, ${num(kanjiTotal)} in all.</p>
          <p><b><i class="dot vocab"></i>Vocabulary.</b> Words come from the JLPT Tango decks, one for each level of the Japanese Language Proficiency Test, from N5 (easiest) to N1 (hardest). Most words come with an example sentence and audio. New cards: ${vocabPace}.</p>
          <p>The two alternate: a block of kanji first, then the vocabulary level that uses them. On top of the new cards, each day has reviews of older ones, and those take most of the time.</p>
          <table><thead><tr><th>Stage</th><th>Type</th><th class="num">Cards</th><th class="num">New a day</th><th class="num">Planned</th></tr></thead><tbody>${steps}</tbody></table>
          <p class="muted small">If I keep to the daily pace, the plan finishes on ${fmt(last.st.end)}.</p>
        </section>

        <section class="card">
          <h2>Why I learn more kanji than the exam asks for</h2>
          <p>My kanji decks go well past what each JLPT level requires. That is on purpose. The more kanji I already know, the more of the Japanese I run into each day I can learn from straight away.</p>
          <p>On each level's page, the kanji on that level's exam list come first. Below them are the bonus kanji: ones the exam does not list at that level, but which that level's vocabulary uses.</p>
        </section>

        <section class="card">
          <h2>What this tracker does not count</h2>
          <p>The numbers here only cover what goes through these decks and my study log. They leave out:</p>
          <ul>
            <li><b>Sentence mining</b>: collecting sentences from things I read, watch and hear, and turning them into my own cards.</li>
            <li><b>Japanese in the real world</b>: signs, menus, conversations, shows, books, and everything else outside a flashcard.</li>
            <li><b>Grammar</b>, which is not tracked yet.</li>
          </ul>
          <p>None of that fits neatly into a progress bar, but it is the point. The kanji and vocabulary tracked here are the groundwork that makes it possible: once the common kanji and words are familiar, real Japanese becomes something I can pick apart and learn from, instead of a wall of unknown shapes.</p>
        </section>

        <section class="card">
          <h2>Where the numbers come from</h2>
          <ul>
            <li><b>Progress</b> comes from Anki. After I study and sync, this site picks up the changes within about six hours.</li>
            <li><b>Learned</b> means a card has had its first review. It does not mean I will never forget it; Anki keeps bringing it back.</li>
            <li><b>Hours, places and notes</b> come from a log I fill in by hand after each session.</li>
            <li><b>The streak</b> counts days with a logged session or at least one Anki review. A day runs until 4am, so a late night still counts for the day before.</li>
            <li><b>The timeline</b> shows the plan at the daily pace. The front page also shows when the current stage would finish at my actual pace over the last week.</li>
          </ul>
        </section>
      </div>`;
  }

  function renderLog() {
    const days = Object.keys(minutesByDay).sort().reverse();
    const studied = days.filter((d) => minutesByDay[d] > 0).length;
    const span = 30, maxMin = Math.max(60, ...Array.from({ length: span }, (_, i) => minutesByDay[dstr(today - i)] || 0));
    const bars = Array.from({ length: span }, (_, i) => {
      const d = dstr(today - span + 1 + i), m = minutesByDay[d] || 0;
      return `<div class="b" tabindex="0" data-tip="${esc(`${fmt(d, { weekday: 'short' })}: ${m ? fmtDur(m) : 'no study logged'}`)}"><i style="height:${((m / maxMin) * 100).toFixed(1)}%"></i></div>`;
    }).join('');
    const group = (key) => {
      const t = {};
      for (const s of sessions) { const k = s[key] || '(blank)'; t[k] = (t[k] || 0) + (s.minutes || 0); }
      return Object.entries(t).sort((a, b) => b[1] - a[1]).map(([k, m]) => `<tr><td>${esc(k)}</td><td class="num">${hours(m)} h</td></tr>`).join('');
    };
    const dayBlocks = days.map((d) => {
      const a = (anki.activity || {})[d];
      return `<div class="day"><h3>${fmt(d, { weekday: 'long' })}<span>${fmtDur(minutesByDay[d])}${a ? ` · Anki: ${num(a.reviews)} reviews, ${a.minutes} min` : ''}</span></h3>
        ${sessions.filter((s) => s.date === d).map(sessionRow).join('')}</div>`;
    }).join('');

    app.innerHTML = `
      <h1>Study log</h1>
      <div class="tiles">
        <div class="tile"><div class="label">Hours logged</div><div class="value">${hours(totalMin)}</div><div class="sub">across ${num(sessions.length)} sessions</div></div>
        <div class="tile"><div class="label">Average a day</div><div class="value">${fmtDur(avgMin)}</div><div class="sub">over all ${num(planDays)} ${planDays === 1 ? 'day' : 'days'} since ${fmt(dstr(planStart), { year: undefined })}</div></div>
        <div class="tile"><div class="label">Days studied</div><div class="value">${num(studied)}</div><div class="sub">${studied ? fmtDur(totalMin / studied) + ' on an average study day' : 'none yet'}</div></div>
        <div class="tile"><div class="label">Last 7 days</div><div class="value">${hours(weekMin)}</div><div class="sub">hours</div></div>
      </div>
      <section class="card">
        <h2>When I study</h2>
        ${(() => {
          const a = heatmap(sessionHeat(), 'logged'), b = heatmap(anki.heat || [], 'of Anki reviews');
          if (!a && !b) return '<p class="muted">No study times yet. Log a session with a start and end time, or do some Anki reviews.</p>';
          return (a ? `<h3>Logged sessions</h3>${a}` : '') + (b ? `<h3>Anki reviews since ${fmt(dstr(planStart))}</h3>${b}` : '');
        })()}
      </section>
      <section class="card">
        <h2>Hours a day, last 30 days</h2>
        <div class="bars">${bars}</div>
        <div class="bars-axis"><span>${fmt(dstr(today - span + 1), { year: undefined })}</span><span>tallest bar = ${fmtDur(maxMin)}</span><span>Today</span></div>
      </section>
      ${sessions.length ? `<section class="card"><h2>Where the time went</h2>
        <div class="now"><table><thead><tr><th>Activity</th><th class="num">Hours</th></tr></thead><tbody>${group('activity')}</tbody></table>
        <table><thead><tr><th>Place</th><th class="num">Hours</th></tr></thead><tbody>${group('place')}</tbody></table></div></section>` : ''}
      <section class="card">
        <h2>Sessions</h2>
        ${dayBlocks || '<p class="muted">No sessions logged yet. Add a row to the study log sheet and it shows up here.</p>'}
      </section>`;
  }
})();
