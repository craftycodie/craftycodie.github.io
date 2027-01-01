(async function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } };
  const JA = store('lang') === 'ja';
  const t = (en, ja) => (JA ? ja : en);
  const LOC = JA ? 'ja-JP' : 'en-GB';
  document.documentElement.lang = JA ? 'ja' : 'en';
  const num = (n) => Math.round(n).toLocaleString(LOC);
  const LEVELS = ['N5', 'N4', 'N3', 'N2', 'N1'];

  async function get(url, fallback) {
    try {
      const r = await fetch(url, { cache: 'no-cache' });
      if (!r.ok) throw new Error(r.status);
      return await r.json();
    } catch (e) {
      if (fallback !== undefined) return fallback;
      throw new Error(url);
    }
  }

  // ---- dates: 'YYYY-MM-DD' strings and whole-day numbers ----
  const dnum = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
  const dstr = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
  const fmt = (s, opts) => new Date(dnum(s) * 864e5).toLocaleDateString(LOC,
    Object.assign({ day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }, opts));
  const fmtDur = (min) => { const h = Math.floor(min / 60), m = Math.round(min % 60); if (JA) return h ? `${h}時間${m ? m + '分' : ''}` : `${m}分`; return h ? `${h} h ${m ? m + ' min' : ''}`.trim() : `${m} min`; };
  const hours = (min) => (min / 60).toFixed(1).replace(/\.0$/, '');

  const root = document.documentElement;
  const SITE = t('Japanese study', '日本語学習');
  const brand = $('.brand');
  if (brand) brand.innerHTML = t('<span lang="ja">日本語</span> study', '<span>日本語</span>学習');
  const langBtn = $('#lang-toggle'), themeBtn = $('#theme-toggle');
  if (langBtn) {
    langBtn.textContent = JA ? 'English' : '日本語';
    langBtn.lang = JA ? 'en' : 'ja';
    langBtn.setAttribute('aria-label', JA ? 'Switch to English' : '日本語に切り替える');
    langBtn.addEventListener('click', () => { store('lang', JA ? 'en' : 'ja'); location.reload(); });
  }
  if (themeBtn) {
    const SUN = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
    const MOON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';
    const isDark = () => root.dataset.theme ? root.dataset.theme === 'dark'
      : !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    const paint = () => {
      const d = isDark();
      themeBtn.innerHTML = d ? SUN : MOON;
      themeBtn.setAttribute('aria-label', d ? t('Switch to light theme', 'ライトテーマに切り替える') : t('Switch to dark theme', 'ダークテーマに切り替える'));
      themeBtn.title = themeBtn.getAttribute('aria-label');
    };
    themeBtn.addEventListener('click', () => { const next = isDark() ? 'light' : 'dark'; root.dataset.theme = next; store('theme', next); paint(); });
    paint();
  }

  const app = $('#app');
  app.innerHTML = `<p class="muted">${t('Loading…', '読み込み中…')}</p>`;
  let plan, anki, log, meta, jlpt;
  try {
    [plan, anki, log, meta, jlpt] = await Promise.all([
      get('plan.json'), get('data/anki.json'), get('data/log.json', { sessions: [] }),
      get('data/meta.json', null), get('data/jlpt_kanji.json'),
    ]);
  } catch (e) {
    app.innerHTML = `<p class="muted">${t(`Could not load ${esc(e.message)}. Try reloading the page.`, `${esc(e.message)}を読み込めませんでした。ページを再読み込みしてください。`)}</p>`;
    return;
  }

  const todayS = new Intl.DateTimeFormat('en-CA', { timeZone: plan.timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(Date.now() - (plan.rollover_hour || 0) * 36e5));
  const today = dnum(todayS);

  // ---- nav, footer, tooltips ----
  const page = document.body.dataset.page;
  const level = new URLSearchParams(location.search).get('level') || 'N5';
  document.title = page === 'log' ? `${t('Log', '記録')} · ${SITE}` : page === 'how' ? `${t('How it works', 'しくみ')} · ${SITE}` : SITE;
  $('#nav').innerHTML = [['index.html', t('Overview', '概要'), page === 'index']]
    .concat(LEVELS.map((l) => [`level.html?level=${l}`, l, page === 'level' && level === l]))
    .concat([['log.html', t('Log', '記録'), page === 'log'], ['how.html', t('How it works', 'しくみ'), page === 'how']])
    .map(([h, t, on]) => `<a href="${h}"${on ? ' class="on" aria-current="page"' : ''}>${t}</a>`).join('');
  if (meta && meta.generated) {
    const when = new Date(meta.generated).toLocaleString(LOC,
      { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: plan.timezone });
    $('#updated').textContent = t(`Anki data updated ${when} (Tokyo time).`, `Ankiデータの更新：${when}（日本時間）`);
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
    let status = t('On plan', '計画どおり');
    if (a.learned >= total && total) status = t('Finished', '完了');
    else if (today < start) status = t('Starts ' + fmt(st.start), fmt(st.start) + '開始');
    else if (a.learned < dueByYesterday) status = t(`${num(dueByYesterday - a.learned)} cards behind plan`, `計画より${num(dueByYesterday - a.learned)}枚遅れ`);
    else if (a.learned > dueByTonight) status = t(`${num(a.learned - dueByTonight)} cards ahead of plan`, `計画より${num(a.learned - dueByTonight)}枚先行`);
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
  // A day counts if it has a logged session or any Anki reviews. Only days
  // from the start of the plan count, so older Anki history starts no streak.
  const firstDay = Math.min(...plan.stages.map((s) => dnum(s.start)));
  const activeDays = new Set(Object.keys(minutesByDay).filter((d) => minutesByDay[d] > 0 && dnum(d) >= firstDay));
  for (const [d, a] of Object.entries(anki.activity || {})) if (a.reviews > 0 && dnum(d) >= firstDay) activeDays.add(d);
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
      const what = on ? [m && t(fmtDur(m) + ' logged', '記録 ' + fmtDur(m)), a && a.reviews && t(`${num(a.reviews)} Anki reviews`, `Ankiの復習${num(a.reviews)}回`)].filter(Boolean).join(t(', ', '、')) : t('no study', '学習なし');
      return `<span class="sd${on ? ' on' : ''}${d === todayS ? ' today' : ''}" tabindex="0" data-tip="${esc(`${fmt(d, { weekday: 'short', year: undefined })}: ${what}`)}"><i></i><small>${fmt(d, { weekday: 'narrow', day: undefined, month: undefined, year: undefined })}</small></span>`;
    }).join('');
    const msg = !n ? t('Study today to start a streak.', '今日学習すると連続記録が始まります。')
      : doneToday ? t('Today is done. Keep it going tomorrow.', '今日の分は完了。明日も続けましょう。')
      : t('Study today to keep it alive.', '今日学習すれば記録が続きます。');
    const best = longestStreak();
    return `<section class="card streak">
      <div class="streak-n"><span class="value">${n}</span><span class="unit">${t('day streak', '日連続')}</span></div>
      <div class="streak-side">
        <div class="streak-days" aria-label="${t('Last 14 days', '直近14日間')}">${dots}</div>
        <div class="muted small">${msg} ${t(`Longest streak: ${best} ${best === 1 ? 'day' : 'days'}.`, `最長記録：${best}日。`)}</div>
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
    const names = JA ? ['月', '火', '水', '木', '金', '土', '日'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const rows = g.map((row, d) => `<span class="hm-day">${names[d]}</span>` + row.map((v, h) => {
      const pct = v ? Math.round(18 + 82 * (v / max)) : 0;
      return `<span class="hm-c" tabindex="0" style="${v ? `background:color-mix(in srgb, var(--kanji) ${pct}%, var(--track))` : ''}" data-tip="${esc(`${names[d]} ${String(h).padStart(2, '0')}:00–${String(h + 1).padStart(2, '0')}:00 · ${v ? t(fmtDur(Math.max(1, v)) + ' ' + unit, unit + ' ' + fmtDur(Math.max(1, v))) : t('nothing', 'なし')}`)}"></span>`;
    }).join('')).join('');
    const axis = '<span></span>' + Array.from({ length: 24 }, (_, h) => `<span class="hm-h">${h % 3 === 0 ? String(h).padStart(2, '0') : ''}</span>`).join('');
    return `<div class="hm">${rows}${axis}</div>
      <div class="hm-legend"><span>${t('Less', '少')}</span>${[0, 18, 45, 72, 100].map((p) => `<i style="${p ? `background:color-mix(in srgb, var(--kanji) ${p}%, var(--track))` : ''}"></i>`).join('')}<span>${t('More', '多')} · ${t('busiest hour: ', '最も多い時間帯：')}${fmtDur(max)}</span></div>`;
  }

  const NOSESS = `<p class="muted">${t('No sessions logged yet. Add a row to the study log sheet and it shows up here.', 'まだ記録がありません。学習記録のシートに行を追加すると、ここに表示されます。')}</p>`;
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
        ticks.push(`<span style="left:${pos(n).toFixed(2)}%">${d.toLocaleDateString(LOC, { month: 'short', year: d.getUTCMonth() === 0 || !ticks.length ? 'numeric' : undefined, timeZone: 'UTC' })}</span>`);
      }
    }
    const todayLine = today >= t0 && today < t1 ? `<span class="tl-today" style="left:${pos(today + 0.5).toFixed(2)}%"></span>` : '';
    const rows = stages.map((s) => `
      <div class="tl-row">
        <div class="tl-label">${esc(s.st.title)}<span class="num">${num(s.learned)} / ${num(s.total)}</span></div>
        <div class="tl-track" tabindex="0" data-tip="${esc(t(`${s.st.title}: ${fmt(s.st.start)} – ${fmt(s.st.end)}, ${s.st.pace} a day. ${num(s.learned)} of ${num(s.total)} cards (${Math.round(s.frac * 100)}%). ${s.status}.`,
          `${s.st.title}：${fmt(s.st.start)}〜${fmt(s.st.end)}、1日${s.st.pace}枚。${num(s.total)}枚中${num(s.learned)}枚（${Math.round(s.frac * 100)}%）。${s.status}。`))}">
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
      return `<h3>${d === todayS ? t('Today', '今日') : fmt(d, { weekday: 'short', year: undefined })} · ${[ks.length && t(`${ks.length} kanji`, `漢字${ks.length}字`), ws.length && t(`${ws.length} words`, `単語${ws.length}語`)].filter(Boolean).join(t(', ', '、'))}</h3>
        ${ks.length ? `<div class="kgrid recent">${ks.map((k) => `<span class="k learned" lang="ja">${esc(k.k)}<small lang="en">${esc(k.kw)}</small></span>`).join('')}</div>` : ''}
        ${ws.length ? `<div class="chips" style="margin-top:8px">${ws.map((w) => `<span class="chip"><b lang="ja">${esc(w.w)}</b><span>${esc(w.m)}</span></span>`).join('')}</div>` : ''}`;
    }).join('') || `<p class="muted">${t('Nothing new in the last 7 days. Study in Anki, sync, and new kanji and words show up here.', 'この7日間に新しく覚えたものはありません。Ankiで学習して同期すると、新しい漢字と単語がここに表示されます。')}</p>`;

    const levels = LEVELS.map((l) => {
      const s = levelStats(l);
      return `<a class="level" href="level.html?level=${l}">
        <span class="name">${l}</span>
        <div class="meter-row"><span>${t('Kanji', '漢字')}</span>${meter(s.chars.length ? s.kLearned / s.chars.length : 0)}<span class="num">${num(s.kLearned)} / ${num(s.chars.length)}</span></div>
        <div class="meter-row"><span>${t('Vocab', '語彙')}</span>${meter(s.wTotal ? s.wLearned / s.wTotal : 0, 'vocab')}<span class="num">${num(s.wLearned)} / ${num(s.wTotal)}</span></div>
      </a>`;
    }).join('');

    const lastSessions = sessions.slice(-5).reverse();
    app.innerHTML = `
      ${streakCard()}
      <div class="tiles">
        <div class="tile"><div class="label">${t('Kanji learned', '学習済みの漢字')}</div><div class="value">${num(kLearned)}</div><div class="sub">${t(`of ${num(kTotal)} in the plan`, `計画の${num(kTotal)}字中`)}</div></div>
        <div class="tile"><div class="label">${t('Words learned', '学習済みの単語')}</div><div class="value">${num(wLearned)}</div><div class="sub">${t(`of ${num(wTotal)} in the plan`, `計画の${num(wTotal)}語中`)}</div></div>
        <div class="tile"><div class="label">${t('Hours logged', '記録した時間')}</div><div class="value">${hours(totalMin)}${JA ? '<small>時間</small>' : ''}</div><div class="sub">${t(`${fmtDur(avgMin)} a day on average`, `1日平均${fmtDur(avgMin)}`)}</div></div>
      </div>

      <section class="card">
        <h2>${t('Now: ', '現在：')}${esc(cur.st.title)}</h2>
        <div class="now">
          <div>
            <div class="big">${num(cur.learned)} / ${num(cur.total)} ${t('cards', '枚')}</div>
            <div style="margin:8px 0">${meter(cur.frac, cur.st.kind === 'vocab' ? 'vocab' : '')}</div>
            <div class="muted small">${esc(cur.status)}</div>
          </div>
          <dl class="facts">
            <dt>${t('Planned', '予定')}</dt><dd>${t(`${fmt(cur.st.start)} – ${fmt(cur.st.end)}, ${cur.st.pace} new cards a day`, `${fmt(cur.st.start)}〜${fmt(cur.st.end)}、1日${cur.st.pace}枚`)}</dd>
            <dt>${t('Left', '残り')}</dt><dd>${num(cur.remaining)}${t(' cards', '枚')}</dd>
            <dt>${t('Last 7 days', '直近7日間')}</dt><dd>${cur.avg ? t(cur.avg.toFixed(1) + ' new cards a day', `1日${cur.avg.toFixed(1)}枚`) : t('no new cards yet', 'まだ新規カードなし')}</dd>
            <dt>${t('At that pace', 'このペースだと')}</dt><dd>${cur.projected ? t('finishes ' + fmt(cur.projected), fmt(cur.projected) + 'に終了') : '–'}</dd>
          </dl>
        </div>
      </section>

      <section class="card">
        <h2>${t('Timeline', 'タイムライン')}</h2>
        <div class="legend"><span><i class="dot"></i>${t('Kanji (RTK)', '漢字（RTK）')}</span><span><i class="dot vocab"></i>${t('Vocab (Tango)', '語彙（Tango）')}</span><span>${t('Solid = learned · line = today', '濃い色＝学習済み · 縦線＝今日')}</span></div>
        <div class="tl">${rows}</div>
        <div class="tl-axis"><span></span><div class="tl-ticks">${ticks.join('')}</div></div>
      </section>

      <section class="card"><h2>${t('Recently learned', '最近覚えたもの')}</h2>${recent}</section>

      <section style="margin-top:16px"><div class="levels">${levels}</div></section>

      <section class="card">
        <h2>${t('Latest study sessions', '最近の学習')}</h2>
        ${lastSessions.length ? lastSessions.map((s) => `<div class="day"><h3>${fmt(s.date, { weekday: 'short' })}</h3>${sessionRow(s)}</div>`).join('') + `<p class="small"><a href="log.html">${t('Full log', 'すべての記録')}</a></p>`
          : NOSESS}
      </section>`;
  }

  function renderLevel() {
    const l = LEVELS.includes(level) ? level : 'N5';
    const s = levelStats(l);
    document.title = `${l} · ${SITE}`;
    const tile = (c) => {
      const k = kanjiByChar[c];
      if (!k) return `<span class="k off" lang="ja" tabindex="0" data-tip="${t('Not in the plan (no card in RTK Parts 01–05)', '計画外（RTK Part 01〜05にカードなし）')}">${c}</span>`;
      const where = stageById[k.s].title;
      return k.l
        ? `<span class="k learned" lang="ja" tabindex="0" data-tip="${esc(`${k.kw} · ${k.d ? t('learned ' + fmt(k.d), fmt(k.d) + 'に学習') : t('learned earlier', '以前に学習')} · ${where}`)}">${c}</span>`
        : `<span class="k" lang="ja" tabindex="0" data-tip="${esc(`${k.kw} · ${t('not learned yet', '未学習')} · ${where}`)}">${c}</span>`;
    };
    const legend = (chars) => {
      const off = chars.filter((c) => !kanjiByChar[c]).length;
      return `<div class="legend" style="margin-bottom:10px"><span><span class="k learned" style="width:18px;height:18px;display:inline-block;vertical-align:-4px"></span> ${t('learned', '学習済み')}</span><span>${t('outlined = not yet', '枠のみ＝未学習')}</span>${off ? `<span>${t(`dashed = not in the plan (${off})`, `点線＝計画外（${off}）`)}</span>` : ''}</div>`;
    };
    const stage = plan.stages.find((x) => s.ids.includes(x.id));
    const words = s.words.slice().sort((a, b) => (b.l - a.l) || (a.d && b.d ? b.d.localeCompare(a.d) : 0));

    app.innerHTML = `
      <h1>JLPT ${l}</h1>
      <section class="card">
        <h2>${t(`JLPT ${l} kanji`, `JLPT ${l}の漢字`)}</h2>
        <p class="muted small" style="margin-top:-6px">${t(`The kanji on the ${l} exam list.`, `${l}の試験範囲の漢字です。`)}</p>
        <div class="meter-row" style="margin:0 0 12px"><span>${t('Learned', '学習済み')}</span>${meter(s.chars.length ? s.kLearned / s.chars.length : 0)}<span class="num">${num(s.kLearned)} / ${num(s.chars.length)}</span></div>
        ${legend(s.chars)}
        <div class="kgrid">${s.chars.map(tile).join('')}</div>
      </section>
      ${s.bonus.length ? `<section class="card">
        <h2>${t('Bonus kanji', 'ボーナス漢字')}</h2>
        <p class="muted small" style="margin-top:-6px">${t(`Not on the ${l} exam list, but used by the ${l} vocab deck.`, `${l}の試験範囲にはありませんが、${l}の語彙デッキで使われています。`)}</p>
        <div class="meter-row" style="margin:0 0 12px"><span>${t('Learned', '学習済み')}</span>${meter(s.bLearned / s.bonus.length)}<span class="num">${num(s.bLearned)} / ${num(s.bonus.length)}</span></div>
        ${legend(s.bonus)}
        <div class="kgrid">${s.bonus.map(tile).join('')}</div>
      </section>` : ''}
      <section class="card">
        <h2>${t('Vocab', '語彙')}</h2>
        <div class="meter-row" style="margin:0 0 12px"><span>${t('Learned', '学習済み')}</span>${meter(s.wTotal ? s.wLearned / s.wTotal : 0, 'vocab')}<span class="num">${num(s.wLearned)} / ${num(s.wTotal)}</span></div>
        ${stage && stage.note ? `<p class="muted small">${esc(t(stage.note + '.', stage.note_ja || stage.note + '.'))}</p>` : ''}
        ${words.length ? `<div class="controls"><input type="search" id="q" placeholder="${t('Search words', '単語を検索')}" aria-label="${t('Search words', '単語を検索')}">
          <label><input type="checkbox" id="only"> ${t('Learned only', '学習済みのみ')}</label><span class="muted" id="count"></span></div>
          <table><thead><tr><th>${t('Word', '単語')}</th><th>${t('Reading', '読み')}</th><th>${t('Meaning', '意味')}</th><th class="num">${t('Learned', '学習日')}</th></tr></thead><tbody id="rows"></tbody></table>`
          : `<p class="muted">${t('No deck for this level yet.', 'このレベルのデッキはまだありません。')}</p>`}
      </section>`;

    if (!words.length) return;
    const draw = () => {
      const q = $('#q').value.trim().toLowerCase(), only = $('#only').checked;
      const list = words.filter((w) => (!only || w.l) && (!q || (w.w + ' ' + w.r + ' ' + w.m).toLowerCase().includes(q)));
      $('#count').textContent = t(`${num(list.length)} of ${num(words.length)} words`, `${num(words.length)}語中${num(list.length)}語`);
      $('#rows').innerHTML = list.map((w) => `<tr><td class="jp" lang="ja">${esc(w.w)}</td><td lang="ja">${esc(w.r)}</td><td>${esc(w.m)}</td><td class="num">${w.l ? (w.d ? fmt(w.d) : t('earlier', '以前')) : '<span class="muted">–</span>'}</td></tr>`).join('');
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
    const kanjiPace = paces('kanji').map(([p]) => p).join(t(' or ', 'または'));
    const list = (a) => (a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0]);
    const vocabPace = paces('vocab').map(([p, ls]) => t(`${p} a day for ${list(ls)}`, `${ls.join('・')}は1日${p}枚`)).join(t(', and ', '、'));
    const kanjiTotal = stages.filter((s) => s.st.kind === 'kanji').reduce((n, s) => n + s.total, 0);
    const last = stages[stages.length - 1];
    const steps = stages.map((s) => `<tr><td>${esc(s.st.title)}</td><td>${s.st.kind === 'kanji' ? t('Kanji', '漢字') : t('Vocab', '語彙')}</td><td class="num">${num(s.total)}</td><td class="num">${s.st.pace}</td><td class="num">${fmt(s.st.start)}${t(' – ', '〜')}${fmt(s.st.end)}</td></tr>`).join('');
    const table = `<table><thead><tr><th>${t('Stage', 'ステージ')}</th><th>${t('Type', '種類')}</th><th class="num">${t('Cards', 'カード数')}</th><th class="num">${t('New a day', '1日の新規')}</th><th class="num">${t('Planned', '予定期間')}</th></tr></thead><tbody>${steps}</tbody></table>`;
    const ANKI = '<a href="https://apps.ankiweb.net/">Anki</a>';

    app.innerHTML = JA ? `
      <h1>このサイトのしくみ</h1>
      <div class="prose">
        <p>このサイトは私の日本語学習の記録です。このページでは、数字の裏にある学習の進め方と、数字に含まれないものを説明します。</p>

        <section class="card">
          <h2>学習の進め方</h2>
          <p>ここにあるものはすべて${ANKI}で学習しています。Ankiは、忘れそうになる直前にカードをもう一度出してくれる暗記カードアプリです。2種類のデッキを交互に進めています。</p>
          <p><b><i class="dot"></i>漢字。</b>『Remembering the Kanji』という本の方法で覚えています。漢字ごとに英語のキーワードと、部品を組み合わせた短い物語を作るので、複雑な字も、すでに知っている部品の組み合わせになります。デッキは実際の日本語での使用頻度順に並んでいて、どの漢字も、その部品になる漢字より後に出てきます。新しい漢字は1日${kanjiPace}字、全部で${num(kanjiTotal)}字です。</p>
          <p><b><i class="dot vocab"></i>語彙。</b>単語は「JLPT Tango」デッキで覚えます。日本語能力試験（JLPT）のN5（最もやさしい）からN1（最も難しい）まで、レベルごとに1つあります。ほとんどの単語に例文と音声が付いています。新しいカード：${vocabPace}。</p>
          <p>この2つを交互に進めます。まず漢字をひとまとまり、次にその漢字を使うレベルの語彙です。新しいカードに加えて、毎日これまでのカードの復習があり、時間の大半は復習にかかります。</p>
          ${table}
          <p class="muted small">毎日のペースを守れば、計画は${fmt(last.st.end)}に終わります。</p>
        </section>

        <section class="card">
          <h2>試験範囲より多くの漢字を覚える理由</h2>
          <p>漢字デッキは、JLPTの各レベルで必要な範囲を大きく超えています。これはわざとです。知っている漢字が多いほど、毎日出会う日本語からすぐに学べることが増えます。</p>
          <p>各レベルのページでは、そのレベルの試験範囲の漢字が先に並びます。その下の「ボーナス漢字」は、そのレベルの試験範囲にはないものの、そのレベルの語彙で使われている漢字です。</p>
        </section>

        <section class="card">
          <h2>このサイトが数えないもの</h2>
          <p>ここの数字は、これらのデッキと学習記録を通ったものだけです。次のものは含まれません。</p>
          <ul>
            <li><b>センテンスマイニング</b>：読んだもの、見たもの、聞いたものから文を集めて、自分のカードにすること。</li>
            <li><b>実生活の日本語</b>：看板、メニュー、会話、番組、本など、暗記カードの外にあるすべて。</li>
            <li><b>文法</b>：まだ記録していません。</li>
          </ul>
          <p>どれも進捗バーにはうまく収まりませんが、本当の目的はそちらです。ここで記録している漢字と語彙は、そのための土台です。よく使う漢字と単語に慣れてしまえば、実際の日本語は知らない形が並ぶ壁ではなく、分解して学べるものになります。</p>
        </section>

        <section class="card">
          <h2>数字の出どころ</h2>
          <ul>
            <li><b>進捗</b>はAnkiから取っています。学習して同期すると、約6時間以内にこのサイトに反映されます。</li>
            <li><b>「学習済み」</b>は、カードを一度復習したという意味です。二度と忘れないという意味ではなく、Ankiが繰り返し出してくれます。</li>
            <li><b>時間・場所・メモ</b>は、学習のたびに手で書く記録から取っています。</li>
            <li><b>連続日数</b>は、記録した学習か、Ankiの復習が1回以上ある日を、計画の開始日から数えます。1日の区切りは午前4時なので、夜更かしした分は前の日に入ります。</li>
            <li><b>タイムライン</b>は、毎日のペースどおりに進んだ場合の計画です。トップページには、直近1週間の実際のペースで今のステージがいつ終わるかも出ます。</li>
          </ul>
        </section>
      </div>` : `
      <h1>How it works</h1>
      <div class="prose">
        <p>This site tracks my Japanese study. This page explains the routine behind the numbers, and what the numbers leave out.</p>

        <section class="card">
          <h2>The routine</h2>
          <p>Everything here is studied in ${ANKI}, a flashcard app that shows each card again just before I would forget it. I work through two kinds of decks, one after the other.</p>
          <p><b><i class="dot"></i>Kanji.</b> I learn kanji with the method from the book <i>Remembering the Kanji</i>. Each kanji gets an English keyword and a short story built from its parts, so a complicated character becomes a few pieces I already know. My decks are ordered by how often each kanji turns up in real Japanese, and every kanji comes after the parts it is made of. I learn ${kanjiPace} new kanji a day, ${num(kanjiTotal)} in all.</p>
          <p><b><i class="dot vocab"></i>Vocabulary.</b> Words come from the JLPT Tango decks, one for each level of the Japanese Language Proficiency Test, from N5 (easiest) to N1 (hardest). Most words come with an example sentence and audio. New cards: ${vocabPace}.</p>
          <p>The two alternate: a block of kanji first, then the vocabulary level that uses them. On top of the new cards, each day has reviews of older ones, and those take most of the time.</p>
          ${table}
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
            <li><b>The streak</b> counts days with a logged session or at least one Anki review, from the day the plan started. A day runs until 4am, so a late night still counts for the day before.</li>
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
      return `<div class="b" tabindex="0" data-tip="${esc(`${fmt(d, { weekday: 'short' })}: ${m ? fmtDur(m) : t('no study logged', '記録なし')}`)}"><i style="height:${((m / maxMin) * 100).toFixed(1)}%"></i></div>`;
    }).join('');
    const group = (key) => {
      const tot = {};
      for (const s of sessions) { const k = s[key] || t('(blank)', '（未記入）'); tot[k] = (tot[k] || 0) + (s.minutes || 0); }
      return Object.entries(tot).sort((a, b) => b[1] - a[1]).map(([k, m]) => `<tr><td>${esc(k)}</td><td class="num">${hours(m)}${t(' h', '時間')}</td></tr>`).join('');
    };
    const dayBlocks = days.map((d) => {
      const a = (anki.activity || {})[d];
      return `<div class="day"><h3>${fmt(d, { weekday: 'long' })}<span>${fmtDur(minutesByDay[d])}${a ? t(` · Anki: ${num(a.reviews)} reviews, ${a.minutes} min`, ` · Anki：復習${num(a.reviews)}回、${a.minutes}分`) : ''}</span></h3>
        ${sessions.filter((s) => s.date === d).map(sessionRow).join('')}</div>`;
    }).join('');

    app.innerHTML = `
      <h1>${t('Study log', '学習記録')}</h1>
      <div class="tiles">
        <div class="tile"><div class="label">${t('Hours logged', '記録した時間')}</div><div class="value">${hours(totalMin)}${JA ? '<small>時間</small>' : ''}</div><div class="sub">${t(`across ${num(sessions.length)} sessions`, `全${num(sessions.length)}回`)}</div></div>
        <div class="tile"><div class="label">${t('Average a day', '1日平均')}</div><div class="value">${fmtDur(avgMin)}</div><div class="sub">${t(`over all ${num(planDays)} ${planDays === 1 ? 'day' : 'days'} since ${fmt(dstr(planStart), { year: undefined })}`, `${fmt(dstr(planStart), { year: undefined })}からの${num(planDays)}日間`)}</div></div>
        <div class="tile"><div class="label">${t('Days studied', '学習した日数')}</div><div class="value">${num(studied)}${JA ? '<small>日</small>' : ''}</div><div class="sub">${studied ? t(fmtDur(totalMin / studied) + ' on an average study day', `学習した日は平均${fmtDur(totalMin / studied)}`) : t('none yet', 'まだなし')}</div></div>
        <div class="tile"><div class="label">${t('Last 7 days', '直近7日間')}</div><div class="value">${hours(weekMin)}${JA ? '<small>時間</small>' : ''}</div><div class="sub">${t('hours', '記録した時間')}</div></div>
      </div>
      <section class="card">
        <h2>${t('When I study', '学習する時間帯')}</h2>
        ${(() => {
          const a = heatmap(sessionHeat(), t('logged', '記録')), b = heatmap(anki.heat || [], t('of Anki reviews', 'Ankiの復習'));
          if (!a && !b) return `<p class="muted">${t('No study times yet. Log a session with a start and end time, or do some Anki reviews.', 'まだ時間帯のデータがありません。開始と終了の時刻を記録するか、Ankiで復習してください。')}</p>`;
          return (a ? `<h3>${t('Logged sessions', '記録した学習')}</h3>${a}` : '') + (b ? `<h3>${t(`Anki reviews since ${fmt(dstr(planStart))}`, `Ankiの復習（${fmt(dstr(planStart))}以降）`)}</h3>${b}` : '');
        })()}
      </section>
      <section class="card">
        <h2>${t('Hours a day, last 30 days', '1日の学習時間（直近30日間）')}</h2>
        <div class="bars">${bars}</div>
        <div class="bars-axis"><span>${fmt(dstr(today - span + 1), { year: undefined })}</span><span>${t('tallest bar = ', '最も高い棒＝')}${fmtDur(maxMin)}</span><span>${t('Today', '今日')}</span></div>
      </section>
      ${sessions.length ? `<section class="card"><h2>${t('Where the time went', '時間の内訳')}</h2>
        <div class="now"><table><thead><tr><th>${t('Activity', '内容')}</th><th class="num">${t('Hours', '時間')}</th></tr></thead><tbody>${group('activity')}</tbody></table>
        <table><thead><tr><th>${t('Place', '場所')}</th><th class="num">${t('Hours', '時間')}</th></tr></thead><tbody>${group('place')}</tbody></table></div></section>` : ''}
      <section class="card">
        <h2>${t('Sessions', '学習の記録')}</h2>
        ${dayBlocks || NOSESS}
      </section>`;
  }
})();
