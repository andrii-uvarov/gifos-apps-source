/* CRM — daily work screens: dashboard, pipeline (kanban), tasks. */
(function (NC) {
  'use strict';
  const U = NC.util; const S = NC.storage; const D = NC.db; const ui = NC.ui; const { html, raw } = U;
  const V = ui.views;
  const T = (k, p) => NC.t(k, p); const Lb = (c) => NC.i18n.label(c); const lw = (s) => NC.i18n.lower(s);
  const productLabel = (o) => (o === 'Both' ? T('Both') : (o || ''));

  const weighted = (d) => (Number(d.amount_usd) || 0) * (Number(d.probability) || 0) / 100;
  /** Open stages of every pipeline (pipeline name in front when there are several). Totals cover all open deals. */
  function pipelineByStage(deals) {
    const many = NC.config.pipelines().length > 1;
    return NC.config.allStages().filter((s) => s.kind === 'open').map((s) => {
      const ds = deals.filter((d) => D.inStage(d, s));
      return { stage: many ? NC.config.pipeline(s.pipeline_id).name + ' · ' + s.name : s.name, count: ds.length, total: ds.reduce((a, d) => a + (d.amount_usd || 0), 0), weighted: ds.reduce((a, d) => a + weighted(d), 0) };
    });
  }
  NC.pipelineByStage = pipelineByStage;

  // ---------- Calendar buttons ----------
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ics]');
    if (b) { if (NC.ics.downloadTask(b.dataset.ics)) ui.toast(T('Calendar file downloaded')); else ui.toast(T('Give the task a due date first'), { error: true }); }
    if (e.target.closest('[data-ics-all]')) { const n = NC.ics.downloadAllOpen(); ui.toast(T('{n} open task(s) exported to calendar', { n })); }
  });

  // ---------- Dashboard ----------
  V.dashboard = {
    render() {
      const today = U.localDate();
      const open = S.list('deals').filter((d) => D.stageKind(d.stage, d.pipeline_id) === 'open');
      const rows = pipelineByStage(open);
      const total = rows.reduce((a, r) => a + r.total, 0); const wsum = rows.reduce((a, r) => a + r.weighted, 0);
      const max = Math.max(1, ...rows.map((r) => r.total));
      const tasks = S.list('tasks').filter((t) => !t.done && t.due_date && t.due_date <= today);
      const overdue = tasks.filter((t) => t.due_date < today);
      const notes = S.list('notes').sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 15);
      const closingSoon = open.filter((d) => d.expected_close && d.expected_close <= U.addDays(today, 30)).sort((a, b) => a.expected_close.localeCompare(b.expected_close)).slice(0, 8);
      const empty = !S.count('accounts');
      return html`${ui.backupBanner()}${ui.storageWarning()}
        <div class="page-head"><div><h1>${T('Dashboard')}</h1><div class="meta">${new Date().toLocaleDateString(U.fmt.locale || undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</div></div>
          <div class="head-actions"><button type="button" class="btn" data-new="tasks" data-open="no">+ ${Lb('tasks').one}</button><button type="button" class="btn primary" data-new="deals">+ ${Lb('deals').one}</button></div></div>
        ${empty ? html`<div class="banner info"><span>👋 ${T('Welcome to {app}. Start by adding a {type}, or import your Zoho CRM data.', { app: NC.config.get().app_name || 'CRM', type: lw(Lb('accounts').one) })}</span><span><button type="button" class="btn small" data-new="accounts">+ ${Lb('accounts').one}</button> <a class="btn small" href="#/data">${T('Import / Export')}</a> <a class="btn small" href="#/help">${T('Help')}</a></span></div>` : ''}
        <div class="tiles">
          <a class="tile" href="#/pipeline"><div class="tile-n">${U.money(total)}</div><div class="tile-l">${T('Open pipeline')} · ${NC.i18n.labelN('deals', open.length)}</div></a>
          <a class="tile" href="#/pipeline"><div class="tile-n">${U.money(wsum)}</div><div class="tile-l">${T('Weighted pipeline')}</div></a>
          <a class="tile ${tasks.length - overdue.length ? '' : ''}" href="#/tasks/today"><div class="tile-n">${tasks.length - overdue.length}</div><div class="tile-l">${T('{types} due today', { types: Lb('tasks').title })}</div></a>
          <a class="tile ${overdue.length ? 'alert' : ''}" href="#/tasks/overdue"><div class="tile-n">${overdue.length}</div><div class="tile-l">${T('Overdue')}</div></a></div>
        <div class="detail-grid"><div class="col-main">
          <section class="card section"><div class="section-head"><h2>${T('Due today & overdue')} <span class="count">${tasks.length}</span></h2><a class="btn small" href="#/tasks">${T('All {types}', { types: lw(Lb('tasks').title) })}</a></div>
            ${tasks.length ? ui.taskList(tasks) : html`<p class="muted">${T('Nothing due.')} 🎉</p>`}</section>
          <section class="card section"><div class="section-head"><h2>${T('Recent activity')}</h2></div>${ui.timeline(notes, { showAccount: true, limit: 15 })}</section>
        </div><div class="col-side">
          <section class="card section"><div class="section-head"><h2>${T('Pipeline by stage')}</h2><a class="btn small" href="#/pipeline">${T('Kanban')}</a></div>
            <div class="table-wrap"><table class="report"><thead><tr><th>${T('Stage')}</th><th class="num">${Lb('deals').title}</th><th class="num">${T('Amount')}</th><th class="num">${T('Weighted')}</th></tr></thead>
            <tbody>${rows.map((r) => html`<tr><td>${r.stage}<div class="bar" style="width:${(100 * r.total / max).toFixed(1)}%"></div></td><td class="num">${r.count}</td><td class="num">${U.money(r.total)}</td><td class="num">${U.money(r.weighted)}</td></tr>`)}</tbody>
            <tfoot><tr><td>${T('Total')}</td><td class="num">${open.length}</td><td class="num">${U.money(total)}</td><td class="num">${U.money(wsum)}</td></tr></tfoot></table></div></section>
          <section class="card section"><h2>${T('Closing in the next 30 days')}</h2>${closingSoon.length ? html`<ul class="mini">${closingSoon.map((d) => html`<li>${ui.link('deals', d.id)} <span class="muted">· ${D.nameOf('accounts', d.account_id)}</span><div class="muted"><span class="${d.expected_close < today ? 'od' : ''}">${U.fmtDate(d.expected_close)}</span> · ${U.money(d.amount_usd)} · ${d.stage}</div></li>`)}</ul>` : html`<p class="muted">${T('Nothing closing soon.')}</p>`}</section>
        </div></div>`;
    },
  };

  // ---------- Pipeline ----------
  const CARD_LIMIT = 60;
  V.pipeline = {
    render() {
      const st = ui.listState('pipeline', { f: { closedDays: '90' } });
      const pipes = NC.config.pipelines(); const pipe = NC.config.pipeline(st.f.pipe); ui.state.pipelineId = pipe.id;
      const today = U.localDate();
      const owners = [...new Set(S.list('deals').map((d) => d.owner).filter(Boolean))].sort();
      const regions = [...new Set(S.list('accounts').map((a) => a.region || a.country).filter(Boolean))].sort();
      const cutoff = st.f.closedDays ? new Date(Date.now() - Number(st.f.closedDays) * 86400000).toISOString() : '';
      const accRegion = (d) => { const a = S.get('accounts', d.account_id); return a ? a.region || a.country || '' : ''; };
      const deals = S.list('deals').filter((d) => D.dealPipelineId(d) === pipe.id && (!st.f.product || d.product === st.f.product) && (!st.f.owner || d.owner === st.f.owner) && (!st.f.region || accRegion(d) === st.f.region)
        && (D.stageKind(d.stage, d.pipeline_id) === 'open' || !cutoff || String(d.closed_at || d.updated_at) >= cutoff));
      const sel = (key, label, opts, allLabel, display) => html`<label class="filter"><select data-filter="pipeline:${key}" aria-label="${label}"><option value="">${allLabel || T('{label}: all', { label })}</option>${opts.map((o) => { const v = Array.isArray(o) ? o[0] : o; const l = Array.isArray(o) ? o[1] : (display ? display(o) : o); return html`<option value="${v}" ${st.f[key] === v ? 'selected' : ''}>${l}</option>`; })}</select></label>`;
      return html`<div class="page-head"><h1>${T('Pipeline')}</h1><div class="head-actions"><a class="btn" href="#/deals">${T('List view')}</a><button type="button" class="btn primary" data-new="deals">${T('+ New {type}', { type: lw(Lb('deals').one) })}</button></div></div>
        <div class="toolbar">${pipes.length > 1 ? html`<label class="filter"><select data-filter="pipeline:pipe" aria-label="${T('Pipeline')}">${pipes.map((p) => html`<option value="${p.id}" ${p.id === pipe.id ? 'selected' : ''}>${p.name}</option>`)}</select></label>` : ''}${NC.config.catalogItems(true).length ? sel('product', NC.config.get().catalog.label || T('Product'), NC.config.allProductNames(), null, productLabel) : ''}${sel('owner', T('Owner'), owners)}${sel('region', T('Region'), regions)}
          ${sel('closedDays', T('Closed'), [['30', T('Won/Lost: last 30 days')], ['90', T('Won/Lost: last 90 days')], ['365', T('Won/Lost: last year')]], T('Won/Lost: all time'))}</div>
        <p class="muted small hint-touch">${T('Drag cards between columns, or use "Move to…" on a card.')}</p>
        <div class="kanban" role="list">${pipe.stages.map((s) => {
          const ds = deals.filter((d) => d.stage === s.name).sort((a, b) => String(a.expected_close || '9999').localeCompare(String(b.expected_close || '9999')));
          const total = ds.reduce((a, d) => a + (d.amount_usd || 0), 0);
          return html`<section class="kcol kind-${s.kind}" data-drop-stage="${s.name}" role="listitem" aria-label="${s.name}">
            <header class="kcol-head"><div><b>${s.name}</b> <span class="count">${ds.length}</span></div><div class="kcol-sum">${U.money(total)}${s.kind === 'open' ? html` <span class="muted" title="${T('Weighted')}">· ${T('w')} ${U.money(ds.reduce((a, d) => a + weighted(d), 0))}</span>` : ''}</div></header>
            <div class="kcards">${ds.slice(0, CARD_LIMIT).map((d) => {
              const od = s.kind === 'open' && d.expected_close && d.expected_close < today;
              return html`<article class="kcard ${od ? 'overdue' : ''}" draggable="true" data-deal="${d.id}">
                <a class="kcard-title" href="#/deal/${encodeURIComponent(d.id)}" draggable="false">${d.name}</a>
                <div class="muted small">${D.nameOf('accounts', d.account_id)}</div>
                <div class="kcard-meta"><b>${U.money(d.amount_usd)}</b> ${d.product ? ui.badge(productLabel(d.product), 'type') : ''}</div>
                <div class="kcard-foot"><span class="small ${od ? 'od' : 'muted'}">${od ? '⚠️ ' + T('Overdue') + ' · ' : ''}${d.expected_close ? U.fmtDate(d.expected_close) : T('No close date')}</span>${ui.moveMenu(d)}</div></article>`;
            })}${ds.length > CARD_LIMIT ? html`<a class="btn small" href="#/deals">${T('+{n} more in list view', { n: ds.length - CARD_LIMIT })}</a>` : ''}${!ds.length ? html`<div class="kempty">${T('Empty')}</div>` : ''}</div></section>`;
        })}</div>`;
    },
    after(root) {
      let dragId = null;
      root.querySelectorAll('.kcard').forEach((c) => {
        c.addEventListener('dragstart', (e) => { dragId = c.dataset.deal; e.dataTransfer.setData('text/plain', dragId); e.dataTransfer.effectAllowed = 'move'; c.classList.add('dragging'); });
        c.addEventListener('dragend', () => { c.classList.remove('dragging'); root.querySelectorAll('.kcol.over').forEach((k) => k.classList.remove('over')); });
      });
      root.querySelectorAll('[data-drop-stage]').forEach((col) => {
        col.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; col.classList.add('over'); });
        col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); });
        col.addEventListener('drop', async (e) => {
          e.preventDefault(); col.classList.remove('over');
          const id = e.dataTransfer.getData('text/plain') || dragId; if (id) await ui.changeStage(id, col.dataset.dropStage);
        });
      });
    },
  };

  // ---------- Tasks ----------
  V.tasks = {
    render(route) {
      const tab = route.id || 'today';
      const st = ui.listState('tasks', {});
      const today = U.localDate(); const q = U.norm(st.q);
      const all = S.list('tasks').filter((t) => (!q || U.norm(t.subject + ' ' + (t.description || '') + ' ' + D.nameOf('accounts', t.account_id)).includes(q)) && (!st.f.type || t.type === st.f.type));
      const buckets = {
        today: all.filter((t) => !t.done && t.due_date === today),
        overdue: all.filter((t) => !t.done && t.due_date && t.due_date < today),
        upcoming: all.filter((t) => !t.done && (!t.due_date || t.due_date > today)),
        done: all.filter((t) => t.done),
      };
      const sortOpen = (l) => l.sort((a, b) => String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')) || String(a.due_time || '').localeCompare(String(b.due_time || '')) || (b.priority === 'High') - (a.priority === 'High'));
      let list = tab === 'done' ? buckets.done.sort((a, b) => String(b.done_at || '').localeCompare(String(a.done_at || ''))) : sortOpen(buckets[tab] || []);
      const shown = list.slice(0, st.limit);
      const tabs = [['today', T('Today')], ['overdue', T('Overdue')], ['upcoming', T('Upcoming')], ['done', T('Done')]];
      // group upcoming by date for readability
      let body;
      if (!list.length) body = ui.empty(T({ today: 'Nothing due today', overdue: 'Nothing overdue', upcoming: 'Nothing upcoming', done: 'Nothing completed yet' }[tab]), tab === 'today' ? T('Enjoy the quiet, or plan a follow-up.') : '');
      else body = html`<section class="card section"><ul class="tasks">${shown.map((t) => ui.taskRow(t))}</ul>${ui.moreButton('tasks', shown.length, list.length)}</section>`;
      return html`<div class="page-head"><h1>${Lb('tasks').title}</h1><div class="head-actions">${NC.config.moduleOn('calendar_ics') ? html`<button type="button" class="btn" data-ics-all>📅 ${T('Export open tasks (.ics)')}</button>` : ''}<button type="button" class="btn primary" data-new="tasks" data-open="no">${T('+ New {type}', { type: lw(Lb('tasks').one) })}</button></div></div>
        <div class="tabs" role="tablist">${tabs.map(([k, l]) => html`<a role="tab" class="tab ${k === tab ? 'active' : ''} ${k === 'overdue' && buckets.overdue.length ? 'alert' : ''}" href="#/tasks/${k}" aria-selected="${k === tab}">${l} <span class="count">${buckets[k].length}</span></a>`)}</div>
        <div class="toolbar"><input type="search" id="task_q" data-search="tasks" value="${st.q}" placeholder="${T('Search…')}" aria-label="${T('Search')}">
          <label class="filter"><select data-filter="tasks:type" aria-label="${T('Type')}"><option value="">${T('{label}: all', { label: T('Type') })}</option>${D.options('task_types').map((o) => html`<option value="${o}" ${st.f.type === o ? 'selected' : ''}>${o}</option>`)}</select></label></div>
        ${body}`;
    },
  };
})(globalThis.NC = globalThis.NC || {});
