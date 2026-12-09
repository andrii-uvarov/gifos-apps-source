/* Nano CRM — report computations (pure; no DOM). */
(function (NC) {
  'use strict';
  const S = NC.storage; const D = NC.db; const U = NC.util;

  /** Local YYYY-MM of an ISO timestamp or YYYY-MM-DD date. */
  function monthOf(v) { if (!v) return null; if (U.isYmd(v)) return v.slice(0, 7); return U.localDate(new Date(v)).slice(0, 7); }
  function dateOf(v) { if (!v) return null; return U.isYmd(v) ? v : U.localDate(new Date(v)); }
  const inRange = (d, from, to) => !!d && (!from || d >= from) && (!to || d <= to);
  const weighted = (d) => (Number(d.amount_usd) || 0) * (Number(d.probability) || 0) / 100;

  /** Won/Lost by month, by closed date (local). */
  function wonLostByMonth(from, to) {
    const m = new Map();
    for (const d of S.list('deals')) {
      const k = D.stageKind(d.stage, d.pipeline_id); if (k === 'open') continue;
      const day = dateOf(d.closed_at); if (!inRange(day, from, to)) continue;
      const key = day.slice(0, 7);
      if (!m.has(key)) m.set(key, { month: key, won_count: 0, won_usd: 0, lost_count: 0, lost_usd: 0 });
      const r = m.get(key);
      if (k === 'won') { r.won_count++; r.won_usd += d.amount_usd || 0; } else { r.lost_count++; r.lost_usd += d.amount_usd || 0; }
    }
    return [...m.values()].sort((a, b) => a.month.localeCompare(b.month));
  }
  /** Open pipeline grouped by a key function. Always ALL open deals (the period filter applies to Won/Lost only),
   * so these totals equal the Dashboard open pipeline. */
  function pipelineBy(keyFn, from, to, order) {
    const m = new Map();
    for (const d of S.list('deals')) {
      if (D.stageKind(d.stage, d.pipeline_id) !== 'open') continue;
      const key = keyFn(d) || NC.t('(none)');
      if (!m.has(key)) m.set(key, { key, count: 0, amount_usd: 0, weighted_usd: 0 });
      const r = m.get(key); r.count++; r.amount_usd += d.amount_usd || 0; r.weighted_usd += weighted(d);
    }
    const rows = [...m.values()];
    if (order) rows.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
    else rows.sort((a, b) => b.amount_usd - a.amount_usd);
    return rows;
  }
  const acc = (d) => S.get('accounts', d.account_id) || {};
  const reports = {
    wonLostByMonth,
    byProduct: (f, t) => pipelineBy((d) => d.product, f, t, NC.config.allProductNames()),
    byStage: (f, t) => {
      const many = NC.config.pipelines().length > 1;
      const nameOf = (s) => (many ? NC.config.pipeline(s.pipeline_id).name + ' · ' + s.name : s.name);
      const openSt = NC.config.allStages().filter((s) => s.kind === 'open'); const open = openSt.map(nameOf);
      const rows = pipelineBy((d) => { const s = openSt.find((x) => D.inStage(d, x)); return s ? nameOf(s) : d.stage; }, f, t, open);
      // include empty stages so the funnel shape is visible
      return open.map((s) => rows.find((r) => r.key === s) || { key: s, count: 0, amount_usd: 0, weighted_usd: 0 });
    },
    byCountry: (f, t) => pipelineBy((d) => acc(d).country, f, t),
    byRegion: (f, t) => pipelineBy((d) => [acc(d).region, acc(d).country].filter(Boolean).join(', '), f, t),
  };
  NC.reports = Object.assign(reports, { monthOf, dateOf });
})(globalThis.NC = globalThis.NC || {});
