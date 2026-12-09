/* Nano CRM — iCalendar (RFC 5545) export for tasks. Stable UID = task id, so re-importing updates instead of duplicating. */
(function (NC) {
  'use strict';
  const L = (c) => NC.i18n.label(c).one;
  const app = () => NC.config.get().app_name || 'CRM';
  /** Stable UID host: Nano installs keep "nano-crm" so re-imported events update instead of duplicating. */
  const uidHost = () => (NC.config.get().template === 'agriculture-nano' ? 'nano-crm' : 'crm');
  const U = NC.util;

  function escText(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
  /** Fold lines longer than 75 octets (UTF-8), never splitting a multi-byte character. */
  function fold(line) {
    const enc = new TextEncoder(); if (enc.encode(line).length <= 75) return line;
    const out = []; let cur = ''; let curBytes = 0; let limit = 75;
    for (const ch of line) {
      const b = enc.encode(ch).length;
      if (curBytes + b > limit) { out.push(cur); cur = ''; curBytes = 0; limit = 74; }
      cur += ch; curBytes += b;
    }
    out.push(cur);
    return out.join('\r\n ');
  }
  const utcStamp = (iso) => new Date(iso || Date.now()).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const ymdCompact = (ymd) => ymd.replace(/-/g, '');

  function vevent(t) {
    if (!t.due_date) return null;
    const lines = ['BEGIN:VEVENT', 'UID:' + t.id + '@' + uidHost(), 'DTSTAMP:' + utcStamp(t.updated_at), 'LAST-MODIFIED:' + utcStamp(t.updated_at),
      'SEQUENCE:' + Math.max(0, Math.floor((new Date(t.updated_at || 0).getTime() - Date.UTC(2024, 0, 1)) / 1000))];
    if (t.due_time && /^\d{2}:\d{2}/.test(t.due_time)) {
      // Floating local time (no TZ): shows at the same wall-clock time in the user's calendar.
      const [h, m] = t.due_time.split(':').map(Number);
      const start = U.parseYmd(t.due_date); start.setHours(h, m, 0, 0);
      const end = new Date(start.getTime() + 30 * 60000);
      const f = (d) => U.localDate(d).replace(/-/g, '') + 'T' + U.pad(d.getHours()) + U.pad(d.getMinutes()) + '00';
      lines.push('DTSTART:' + f(start), 'DTEND:' + f(end));
    } else {
      lines.push('DTSTART;VALUE=DATE:' + ymdCompact(t.due_date), 'DTEND;VALUE=DATE:' + ymdCompact(U.addDays(t.due_date, 1)));
    }
    const ctx = [];
    if (t.account_id) ctx.push(L('accounts') + ': ' + NC.db.nameOf('accounts', t.account_id));
    if (t.contact_id) { const c = NC.storage.get('contacts', t.contact_id); if (c) ctx.push(L('contacts') + ': ' + U.fullName(c) + (c.phone ? ' ' + c.phone : '') + (c.email ? ' ' + c.email : '')); }
    if (t.deal_id) ctx.push(L('deals') + ': ' + NC.db.nameOf('deals', t.deal_id));
    if (t.trial_id) ctx.push(L('trials') + ': ' + NC.db.nameOf('trials', t.trial_id));
    const desc = [t.type ? NC.t('Type') + ': ' + t.type : '', t.priority ? NC.t('Priority') + ': ' + t.priority : '', ...ctx, t.description || ''].filter(Boolean).join('\n');
    lines.push('SUMMARY:' + escText((t.type && t.type !== 'Other' ? t.type + ': ' : '') + t.subject), 'DESCRIPTION:' + escText(desc),
      'STATUS:' + (t.done ? 'CANCELLED' : 'CONFIRMED'), 'TRANSP:TRANSPARENT', 'CATEGORIES:Nano CRM', 'END:VEVENT');
    return lines;
  }
  function calendar(tasks) {
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CRM//' + escText(app()) + '//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:' + escText(NC.t('{app} tasks', { app: app() }))];
    let n = 0;
    for (const t of tasks) { const ev = vevent(t); if (ev) { lines.push(...ev); n++; } }
    lines.push('END:VCALENDAR');
    return { text: lines.map(fold).join('\r\n') + '\r\n', count: n };
  }
  function downloadTask(id) {
    const t = NC.storage.get('tasks', id); if (!t) return false;
    if (!t.due_date) return false;
    const safe = t.subject.replace(/[^\w\- ]+/g, '').trim().slice(0, 40).replace(/\s+/g, '-') || 'task';
    U.download('nano-crm-' + safe + '.ics', calendar([t]).text, 'text/calendar');
    return true;
  }
  function downloadAllOpen() {
    const c = calendar(NC.storage.list('tasks').filter((t) => !t.done));
    U.download('nano-crm-open-tasks-' + U.localDate() + '.ics', c.text, 'text/calendar');
    return c.count;
  }
  NC.ics = { calendar, vevent, fold, escText, downloadTask, downloadAllOpen };
})(globalThis.NC = globalThis.NC || {});
