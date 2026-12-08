/* Meeting Bot: the transcript of every meeting you host.
 *
 * Set up once ("Join and transcribe every meeting I host"). From then on, when this device hosts a
 * meeting, GifOS wakes this app (gifos.meet.onHostWake) and it joins as a declared bot seat. It
 * records only while the host's signed recording order stands (every page in the meeting shows the
 * notice from that order). Each person is recorded on their own, cut at their pauses and labelled with
 * their seat's name and language. When the meeting ends the clips are written down here with the
 * Speech to text model you picked (Whisper on this device by default), placed in time with the
 * pictures of shared screens, kept in this app, and the audio is thrown away and checked gone. Until every clip is
 * written the audio is kept on this device, encrypted, and the write-down is retried; the host sees it pending.
 */
(function () {
  'use strict';
  var POLL_MS = 2000, ORDER_WAIT_MS = 45000, HOST_GONE_MS = 60000, EMPTY_MS = 20000;
  // Out of the room while the order stands (a password change sends every guest to the door): the host's page wakes
  // this bot again with the room's new password. Past this long outside, the bot stops and keeps what it has.
  var DOOR_MS = HOST_GONE_MS;
  var T = window.MeetingTranscriber = { active: {}, log: [], audioHeld: 0, last: null };
  var el = function (id) { return document.getElementById(id); };
  if (!gifos.meet || typeof gifos.meet.hostBot !== 'function' || typeof gifos.meet.onHostWake !== 'function') {
    el('hb-on').disabled = true;
    el('hb-status').textContent = 'Transcribing the meetings you host needs a newer GifOS (0.9.28.36 or later).';
    return;
  }
  var setupDb = gifos.db('hostbot'), meetDb = gifos.db('meetings'), shotDb = gifos.db('shots');
  function note(text) {
    T.log.push({ at: Date.now(), text: text });
    if (T.log.length > 60) T.log.shift();
    var s = el('hb-status'); if (s) s.textContent = text;
  }

  // SETUP. The OS keeps the switch and where the bot runs (it wakes the app here, or summons the hosted bot); the app
  // keeps the bot's name. Hosted is offered only when this device holds a hosted bot plan or pass (the OS answers
  // hosted: true) on a GifOS that can fetch hosted results; a device already set to Hosted still sees its choice.
  var canHost = typeof gifos.meet.hostedResults === 'function' && typeof gifos.meet.hostedDone === 'function';
  var hostHeld = false;   // the OS's last answer: a hosted bot plan or pass is held here
  function whereNow() { return el('hb-where-hosted').checked ? 'hosted' : 'local'; }
  function paintSetup(r) {
    el('hb-on').checked = !!(r && r.on);
    if (r && r.name) el('hb-name').value = r.name;
    if (r && typeof r.hosted === 'boolean') hostHeld = r.hosted;
    var hosted = !!(r && r.where === 'hosted');
    el('hb-where-hosted-row').hidden = !(canHost && (hostHeld || hosted));
    el('hb-where-hosted').checked = hosted; el('hb-where-local').checked = !hosted;
    el('hb-hosted-note').hidden = !hosted;
    el('hb-look').hidden = !(hosted && canHost);
  }
  function saveSetup() {
    var on = el('hb-on').checked;
    var name = (el('hb-name').value || '').trim() || 'Meeting Bot';
    var where = whereNow();
    return gifos.meet.hostBot({ on: on, name: name, where: where }).then(function (r) {
      paintSetup(r);
      setupDb.put({ id: 'setup', name: name }).catch(function () {});
      note(!r.on ? 'Off: meetings you host are not transcribed.' : r.where === 'hosted' ? name + ' joins every meeting you host from a GifOS server and transcribes it.' : name + ' joins and transcribes every meeting you host on this device.');
      return r;
    }, function (e) { el('hb-on').checked = false; note(String(e && e.message || e)); });
  }
  el('hb-on').addEventListener('change', saveSetup);
  el('hb-name').addEventListener('change', function () { if (el('hb-on').checked) saveSetup(); });
  el('hb-where-local').addEventListener('change', function () { paintSetup({ on: el('hb-on').checked, where: 'local' }); if (el('hb-on').checked) saveSetup(); });
  el('hb-where-hosted').addEventListener('change', function () { paintSetup({ on: el('hb-on').checked, where: 'hosted' }); if (el('hb-on').checked) saveSetup(); });
  el('hb-look').addEventListener('click', function () { lookHosted(true); });
  setupDb.get('setup').then(function (row) { if (row && row.name) el('hb-name').value = row.name; }).catch(function () {});
  gifos.meet.hostBot().then(function (r) { paintSetup(r); if (r && r.where === 'hosted' && canHost) lookHosted(false); }).catch(function () {});

  // ONE HOSTED MEETING.
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function botName() { return (el('hb-name').value || '').trim() || 'Meeting Bot'; }
  function joinFor(job) {
    job.joinedPw = job.password;
    return gifos.meet.join(job.link, job.password, botName(), { bot: true, guest: true, hb: job.claim ? { claim: job.claim } : undefined });
  }
  function record(w) {
    var room = String(w.room || w.link || '');
    if (!w.link) return;
    var cur = T.active[room];
    if (cur) {
      // The same order's wake again: the host's page hands the room's password as it is now. A job of another order
      // is left alone.
      if (cur.tok === w.tok) { cur.password = w.password || ''; if (w.claim) cur.claim = w.claim; cur.wakes = (cur.wakes || 0) + 1; }
      return;
    }
    // hosted: this bot runs on a pool box (the hosted bot add-on): it stays while the order stands, after the host leaves.
    var job = T.active[room] = { room: room, tok: w.tok, link: w.link, password: w.password || '', claim: w.claim || '', host: w.host || '', started: Date.now(), clips: [], captions: [], id: '', seen: {}, phase: 'joining', wakes: 1, hosted: w.hosted === true };
    note('Joining ' + (w.host ? w.host + "'s" : 'your') + ' meeting to transcribe it.');
    return joinFor(job).then(function (sess) {
      job.id = sess.meetingId;
      // Keep the room's transcript on this seat: the share pictures are taken only where a transcript is kept.
      return gifos.meet.transcribe(job.id, false).catch(function () {});
    }).then(function () { return waitOrder(job); }).then(function (ok) {
      if (!ok) { note('No recording order from the host came, so nothing was recorded.'); return leave(job).then(function () { return null; }); }
      job.phase = 'recording';
      job.order = ok;
      paintActive();
      note('Recording: ' + (ok.by || 'the host') + "'s order is shown to everyone in the meeting.");
      return gifos.meet.speakers(job.id, true).then(function () { return watch(job); });
    }).then(function (r) {
      if (job.phase === 'joining') delete T.active[room];
      return r;
    }, function (e) {
      note('The meeting bot stopped: ' + String(e && e.message || e));
      if (job.phase === 'recording') { job.why = 'The meeting bot stopped.'; return end(job); }
      delete T.active[room];
      return leave(job);
    });
  }
  function waitOrder(job) {
    var until = Date.now() + ORDER_WAIT_MS;
    var step = function () {
      return gifos.meet.hostOrder(job.id).then(function (o) {
        if (o && o.on && o.tok === job.tok) return o;
        if (Date.now() > until) return null;
        return wait(1000).then(step);
      }, function () { return Date.now() > until ? null : wait(1000).then(step); });
    };
    return step();
  }
  function pull(job) {
    return gifos.meet.speakerClips(job.id).then(function (r) {
      (r.clips || []).forEach(function (c) { job.clips.push(c); job.seen[c.id] = { name: c.name, lang: c.lang }; });
      T.audioHeld = countAudio();
    });
  }
  // Back in after a password change: a new session with the password the host's latest wake carried. The clips so far
  // stay in this job; the new seat records from here on.
  function rejoin(job) {
    note('Back to the meeting with the password the host gave this bot.');
    var old = job.id;
    // The old seat is at the door; it is let go (a few seconds at most: a reloading session may not answer).
    return (old ? Promise.race([gifos.meet.leave(old).catch(function () {}), wait(3000)]) : Promise.resolve()).then(function () { return joinFor(job); }).then(function (sess) {
      job.id = sess.meetingId;
      return gifos.meet.transcribe(job.id, false).catch(function () {});
    }).then(function () { return gifos.meet.speakers(job.id, true); }).then(function () { job.rejoins = (job.rejoins || 0) + 1; }, function (e) { note('Could not get back in yet: ' + String(e && e.message || e)); });
  }
  function watch(job) {
    var hostGoneAt = 0, emptyAt = 0, outAt = 0;
    var loop = function () {
      if (job.phase !== 'recording') return null;
      return wait(POLL_MS).then(function () { return pull(job).catch(function () {}); }).then(function () { return gifos.meet.hostOrder(job.id).catch(function () { return { on: false, inRoom: false }; }); }).then(function (o) {
        var now = Date.now();
        // Outside the room (the door, a reload) this seat cannot see the order: that is not the host stopping it.
        var blind = !!o && 'inRoom' in o && !o.on && o.tok !== job.tok;   // at the door, or in but the order not heard yet
        if (blind) {
          outAt = outAt || now;
          if (now - outAt > DOOR_MS) { job.why = o.inRoom ? 'The host stopped the recording.' : 'The bot could not get back into the meeting.'; return end(job); }
          if (job.password !== job.joinedPw) return rejoin(job).then(loop);
          return loop();
        }
        outAt = 0;
        // Seen withdrawn (its own tok, off) or replaced by another order. A GifOS without the three answers (no inRoom)
        // reads absence as the end, as before.
        if (!o || !o.on || o.tok !== job.tok) { job.why = 'The host stopped the recording.'; return end(job); }
        hostGoneAt = o.hostHere ? 0 : (hostGoneAt || now);
        emptyAt = o.people > 0 ? 0 : (emptyAt || now);
        if (hostGoneAt && !job.hosted && now - hostGoneAt > HOST_GONE_MS) { job.why = 'The host left.'; return end(job); }
        if (emptyAt && now - emptyAt > EMPTY_MS) { job.why = 'Everyone left.'; return end(job); }
        paintActive();
        return loop();
      }, function (e) { job.why = 'The meeting ended (' + String(e && e.message || e) + ').'; return end(job); });
    };
    return loop();
  }
  function leave(job) { return job.id ? gifos.meet.leave(job.id).catch(function () {}) : Promise.resolve(); }
  function end(job) {
    if (job.phase !== 'recording') return null;
    job.phase = 'ending';
    note(job.why + ' Finishing the transcript.');
    var shots = [];
    return gifos.meet.speakers(job.id, false).catch(function () {})
      .then(function () { return pull(job).catch(function () {}); })
      .then(function () { return gifos.meet.shots(job.id).then(function (r) { shots = (r && r.shots) || []; }, function () {}); })
      .then(function () { return gifos.meet.speakerClips(job.id).then(function (r) { job.sessionHeld = r.held || 0; }, function () { job.sessionHeld = 0; }); })
      .then(function () { return leave(job); })
      .then(function () { job.shots = shots; return finish(job); });
  }

  // AFTER THE MEETING: keep the audio (encrypted, on this device), write each clip down, keep the transcript, and drop
  // each clip's audio only once its line is saved. A clip the speech model cannot write yet (its model could not be
  // downloaded, the engine failed, or it gave no words for speech) keeps its audio and is tried again with a growing
  // wait, after a restart of the app too. The host sees "Transcript pending" and can retry at once. Held audio is
  // bounded: HOLD_MAX_MS old at most, HOLD_MAX_BYTES on this device at most (the oldest meeting gives way first).
  var STT_BACKOFF_MS = [10000, 30000, 60000, 120000, 300000, 600000, 1800000];
  var HOLD_MAX_MS = 7 * 24 * 3600 * 1000, HOLD_MAX_BYTES = 256 * 1024 * 1024, CLIP_TRIES = 4;
  var RESUME_MS = 2000;   // a reopened app lets the meeting page settle before it writes a pending meeting down
  var heldDb = gifos.db('held'), keyDb = gifos.db('heldkeys');
  T.held = {};      // meeting id -> clips still held on this device
  T.timers = {};    // meeting id -> the next retry
  T.running = {};   // meeting id -> a write-down in progress
  function names(job) {
    var out = [];
    Object.keys(job.seen).forEach(function (k) { var n = job.seen[k].name; if (n && out.indexOf(n) < 0) out.push(n); });
    if (job.host && out.indexOf(job.host) < 0) out.push(job.host);
    return out;
  }
  function countAudio() {
    var n = 0;
    Object.keys(T.active).forEach(function (k) { (T.active[k].clips || []).forEach(function (c) { if (c && c.bytes) n++; }); });
    Object.keys(T.held).forEach(function (k) { n += T.held[k] || 0; });
    return n;
  }
  // The held audio is sealed with a key of its own per meeting (AES-GCM). The key is deleted first when the meeting
  // is done, so any copy of the audio left behind on the disk cannot be read.
  function u8(b) { return b instanceof Uint8Array ? b : new Uint8Array(b && b.buffer ? b.buffer.slice(b.byteOffset || 0, (b.byteOffset || 0) + b.byteLength) : b); }
  function meetingKey(id, make) {
    return keyDb.get(id).then(function (row) {
      if (row && row.raw) return u8(row.raw);
      if (!make) return null;
      var raw = crypto.getRandomValues(new Uint8Array(32));
      return keyDb.put({ id: id, raw: raw }).then(function () { return raw; });
    }).then(function (raw) { return raw ? crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']) : null; });
  }
  function seal(key, bytes) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, u8(bytes)).then(function (ct) { return { iv: iv, data: new Uint8Array(ct) }; });
  }
  function unseal(key, row) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: u8(row.iv) }, key, u8(row.data)); }
  function clipKey(c) { return String(c.at) + '|' + String(c.id); }
  function heldOf(id) {
    return heldDb.getAll().then(function (rows) { return (rows || []).filter(function (r) { return r && r.meeting === id; }).sort(function (a, b) { return a.at - b.at; }); });
  }
  function dropHeld(id, rows) {
    return Promise.all(rows.map(function (r) { return heldDb.delete(r.id).catch(function () {}); })).then(function () { return heldOf(id); }).then(function (left) {
      T.held[id] = left.length;
      if (!left.length) { delete T.held[id]; return keyDb.delete(id).catch(function () {}).then(function () { return 0; }); }
      return left.length;
    });
  }
  // Keep every clip before anything is written down: the audio survives a failed model, a crash or a closed tab.
  function hold(id, clips) {
    return meetingKey(id, true).then(function (key) {
      var n = 0, bytes = 0;
      var next = function () {
        if (n >= clips.length) return Promise.resolve(bytes);
        var c = clips[n++];
        if (!c.bytes) return next();
        return seal(key, c.bytes).then(function (s) {
          bytes += s.data.length;
          return heldDb.put({ id: id + '_c' + n, meeting: id, k: clipKey(c), at: c.at, end: c.end, sid: c.id, name: c.name || '', lang: c.lang || '', mime: c.mime || '', iv: s.iv, data: s.data, tries: 0 });
        }).then(function () { c.bytes = null; T.held[id] = (T.held[id] || 0) + 1; T.audioHeld = countAudio(); return next(); });
      };
      return next();
    });
  }
  // The bound: drop the oldest pending meetings' audio until this device holds at most HOLD_MAX_BYTES, and any held
  // longer than HOLD_MAX_MS. Their unwritten clips stand in from the meeting's captions, said so in the transcript.
  function bound(keepId) {
    return meetDb.getAll().then(function (all) {
      var pend = (all || []).filter(function (r) { return r && r.status === 'pending'; }).sort(function (a, b) { return a.started - b.started; });
      var total = pend.reduce(function (s, r) { return s + ((r.pending && r.pending.bytes) || 0); }, 0), now = Date.now(), out = [];
      pend.forEach(function (r) {
        var old = now - ((r.pending && r.pending.since) || r.ended || now) > HOLD_MAX_MS;
        if (r.id !== keepId && (old || total > HOLD_MAX_BYTES)) { total -= (r.pending && r.pending.bytes) || 0; out.push(expire(r, old ? 'held too long' : 'room for newer meetings')); }
      });
      return Promise.all(out);
    });
  }
  function expire(rec, why) {
    return heldOf(rec.id).then(function (rows) {
      clearTimeout(T.timers[rec.id]); delete T.timers[rec.id];
      return keyDb.delete(rec.id).catch(function () {}).then(function () { return dropHeld(rec.id, rows); }).then(function () {
        rows.forEach(function (r) { rec.lines.push(standIn(rec, r, 'The audio was deleted unwritten (' + why + ').')); });
        rec.lines.sort(function (a, b) { return a.at - b.at; });
        rec.status = 'done'; rec.lost = rows.length;
        rec.audio = { deleted: true, page: 0, app: 0, at: Date.now() };
        delete rec.pending; delete rec.captions;
        return meetDb.put(rec);
      });
    });
  }
  // A clip the speech model could not write: the meeting's own caption lines from that person at that time stand in
  // (said so in the line).
  function standIn(rec, r, error) {
    var from = (rec.captions || []).filter(function (x) { return x.by === r.name && x.at >= r.at - 2000 && x.at <= r.end + 6000 && !x.used; });
    from.forEach(function (x) { x.used = true; });
    var text = from.map(function (x) { return x.text; }).join(' ').trim();
    return { k: r.k, at: r.at, end: r.end, byId: r.sid, by: r.name || 'Someone', lang: r.lang || '', text: text, src: text ? 'captions' : '', error: error };
  }
  var clean = function (t) { return String(t || '').replace(/\[[^\]]*\]|\([^)]*\)|[♪♫*]/g, ' ').replace(/\s+/g, ' ').trim(); };
  // One write-down attempt over a meeting's held clips. Each written clip's line is saved, then its audio is dropped.
  // Two failures in a row stop the attempt, and the next one waits (STT_BACKOFF_MS). A failure counts as a try of the
  // clip's own only when the engine is shown to work (other clips were written in that attempt, or the engine answered
  // with no words, or the clip's sealed audio cannot be read); a model that cannot load never uses up a clip's tries.
  // After CLIP_TRIES of its own the clip stands in from the captions and its audio goes.
  function writeDown(id) {
    if (T.running[id]) return T.running[id];
    clearTimeout(T.timers[id]); delete T.timers[id];
    var p = Promise.all([meetDb.get(id), heldOf(id), meetingKey(id, false)]).then(function (got) {
      var rec = got[0], rows = got[1], key = got[2];
      if (!rec) return null;
      if (!rows.length) return settle(rec, []);
      if (!key) return expire(rec, 'its key is gone').then(function () { return settle(rec, []); });
      // Each attempt starts two clips further on, so two clips that cannot be written never hold back the rest.
      var from = (2 * ((rec.pending && rec.pending.tries) || 0)) % rows.length;
      rows = rows.slice(from).concat(rows.slice(0, from));
      var prompt = (rec.prompt || '');
      var wrote = 0, failsInRow = 0, failed = [], n = 0, error = '';
      var step = function () {
        if (n >= rows.length || failsInRow >= 2) return Promise.resolve();
        var r = rows[n++];
        note('Writing down ' + n + ' of ' + rows.length + (rec.pending && rec.pending.tries ? ' (try ' + (rec.pending.tries + 1) + ')' : '') + (r.name ? ' (' + r.name + ')' : '') + '…');
        return unseal(key, r).catch(function (e) { e = e instanceof Error ? e : new Error(String(e)); e.clip = true; throw e; }).then(function (bytes) {
          return gifos.ai.stt({ bytes: bytes, mime: r.mime, language: r.lang || 'auto', prompt: prompt });
        }).then(function (out) {
          var text = clean(out && out.text), silent = !!(out && out.raw && out.raw.silent);
          // The engine answered, so the model works: this failure is the clip's own.
          if (!text && !silent) { var nw = new Error('No words came back for speech.'); nw.clip = true; throw nw; }
          return { text: text, out: out };
        }).then(function (w) {
          var text = w.text, out = w.out;
          if (text) rec.lines.push({ k: r.k, at: r.at, end: r.end, byId: r.sid, by: r.name || 'Someone', lang: (out && out.language) || r.lang || '', text: text });
          rec.lines.sort(function (a, b) { return a.at - b.at; });
          wrote++; failsInRow = 0;
          // The line is saved first; only then is this clip's audio dropped.
          return meetDb.put(rec).then(function () { return dropHeld(id, [r]); }).then(function () { T.audioHeld = countAudio(); });
        }, function (e) { failsInRow++; error = String(e && e.message || e); r.own = !!(e && e.clip); failed.push(r); }).then(step);
      };
      return step().then(function () {
        // A failure is the clip's own when other clips were written in this attempt, or the engine answered for it.
        var own = failed.filter(function (r) { return wrote || r.own; });
        if (!own.length) return settle(rec, null, error);
        var gone = [];
        return Promise.all(own.map(function (r) {
          delete r.own;
          r.tries = (r.tries || 0) + 1;
          if (r.tries >= CLIP_TRIES) { gone.push(r); rec.lines.push(standIn(rec, r, error || 'not written')); return null; }
          return heldDb.put(r).catch(function () {});
        })).then(function () { rec.lines.sort(function (a, b) { return a.at - b.at; }); return meetDb.put(rec); })
          .then(function () { return gone.length ? dropHeld(id, gone) : null; })
          .then(function () { return heldOf(id); }).then(function (left) { return settle(rec, left, error); });
      });
    });
    T.running[id] = p;
    var off = function () { delete T.running[id]; };
    p.then(off, off);
    return p.catch(function (e) { note('Writing down stopped: ' + String(e && e.message || e)); return meetDb.get(id).then(function (rec) { return rec ? settle(rec, null, String(e && e.message || e)) : null; }); });
  }
  // left: the clips still held ([] = none, null = read them). Done when none is left; pending (with the next retry
  // scheduled) otherwise. Never "ready" with clips unwritten.
  function settle(rec, left, error) {
    return (left ? Promise.resolve(left) : heldOf(rec.id)).then(function (rows) {
      var said = rec.lines.filter(function (l) { return l.text; }).length;
      if (!rows.length) {
        return keyDb.delete(rec.id).catch(function () {}).then(function () {
          delete T.held[rec.id];
          rec.status = 'done';
          // The audio check: none of this meeting's clips is left in the meeting page nor held in this app.
          rec.audio = { deleted: (rec.sessionHeld || 0) === 0, page: rec.sessionHeld || 0, app: 0, at: Date.now() };
          delete rec.pending; delete rec.captions;
          return meetDb.put(rec);
        }).then(function () {
          T.last = rec; T.audioHeld = countAudio();
          note('Transcript ready: ' + said + ' lines, ' + rec.shots.length + ' pictures. ' + (rec.audio.deleted ? 'The audio is deleted.' : 'Audio still held: check.'));
          return rec;
        });
      }
      var pend = rec.pending || {};
      var tries = (pend.tries || 0) + 1, wait = STT_BACKOFF_MS[Math.min(tries - 1, STT_BACKOFF_MS.length - 1)];
      rec.status = 'pending';
      rec.pending = { since: pend.since || Date.now(), tries: tries, next: Date.now() + wait, clips: rows.length, bytes: rows.reduce(function (s, r) { return s + ((r.data && r.data.length) || 0); }, 0), error: error || pend.error || '' };
      rec.audio = { deleted: false, held: rows.length, page: rec.sessionHeld || 0, app: countAudio(), at: Date.now() };
      return meetDb.put(rec).then(function () {
        T.last = rec; T.held[rec.id] = rows.length; T.audioHeld = countAudio();
        schedule(rec.id, wait);
        note('Transcript pending: ' + rows.length + ' of ' + (rows.length + said) + ' parts are not written yet' + (error ? ' (' + error + ')' : '') + '. Will retry in ' + Math.round(wait / 1000) + ' s; the audio is kept, encrypted, on this device until then.');
        return rec;
      });
    });
  }
  function schedule(id, ms) {
    clearTimeout(T.timers[id]);
    T.timers[id] = setTimeout(function () { delete T.timers[id]; writeDown(id); }, ms);
  }
  function finish(job) {
    var shots = job.shots || [];
    var id = 'm' + job.started.toString(36);
    job.clips.sort(function (a, b) { return a.at - b.at; });
    var rec = {
      id: id, room: job.room, host: job.host, bot: (job.order && job.order.bot) || '',
      orderBy: (job.order && job.order.by) || '', started: job.started, ended: Date.now(),
      speakers: Object.keys(job.seen).map(function (k) { return { id: k, name: job.seen[k].name, lang: job.seen[k].lang }; }),
      lines: [], shots: shots.map(function (s, n) { return { id: id + '_s' + n, at: s.at, name: s.name || '', w: s.w, h: s.h, mime: s.mime }; }),
      captions: job.captions || [], prompt: names(job).join(', '), sessionHeld: job.sessionHeld || 0,
      status: 'pending', pending: { since: Date.now(), tries: 0, clips: job.clips.length, bytes: 0 },
      audio: { deleted: false, held: job.clips.length, page: job.sessionHeld || 0, app: 0, at: Date.now() },
      why: job.why || ''
    };
    return Promise.all(shots.map(function (s, n) { return shotDb.put({ id: id + '_s' + n, meeting: id, mime: s.mime, bytes: new Uint8Array(s.bytes) }); }))
      .then(function () { return meetDb.put(rec); })
      .then(function () { return hold(id, job.clips); })
      .then(function (bytes) {
        job.clips.length = 0;
        delete T.active[job.room];
        paintActive();
        rec.pending.bytes = bytes;
        return meetDb.put(rec);
      })
      .then(function () { return bound(id); })
      .then(function () { return writeDown(id); });
  }
  // Pick up where a closed tab left off: every pending meeting is tried again shortly after the app opens.
  meetDb.getAll().then(function (all) {
    (all || []).forEach(function (r) {
      if (!r || r.status !== 'pending') return;
      T.held[r.id] = (r.pending && r.pending.clips) || 0;
      schedule(r.id, Math.max(RESUME_MS, Math.min(((r.pending && r.pending.next) || 0) - Date.now(), STT_BACKOFF_MS[0])));
    });
    T.audioHeld = countAudio();
    return bound('');
  }).catch(function () {});
  T.retry = writeDown;
  gifos.meet.onHostWake(function (w) { record(w); });
  // The meeting's live caption lines, kept only as a stand-in for a clip the speech model could not write.
  gifos.meet.onTranscriptLine(function (ev) {
    Object.keys(T.active).forEach(function (k) {
      var j = T.active[k];
      if (j.id && ev && ev.meetingId === j.id && ev.line && ev.line.text && !ev.line.self) j.captions.push({ at: ev.line.at || Date.now(), by: ev.line.by || '', text: String(ev.line.text) });
    });
  });

  // REVIEW: the meetings kept here, newest first.
  function fmtTime(ms) { var d = new Date(ms); return d.toLocaleString(); }
  function clock(ms, from) { var s = Math.max(0, Math.round((ms - from) / 1000)); return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); }
  function paintActive() {
    var box = el('hb-active'); if (!box) return;
    var keys = Object.keys(T.active);
    box.textContent = keys.length ? keys.map(function (k) { var j = T.active[k]; return (j.phase === 'recording' ? 'Recording ' : 'Joining ') + (j.host ? j.host + "'s meeting" : 'a meeting') + ' · ' + Object.keys(j.seen).length + ' speakers'; }).join('\n') : '';
  }
  function merged(rec) {
    var items = rec.lines.filter(function (l) { return l.text; }).map(function (l) { return { kind: 'line', at: l.at, l: l }; });
    rec.shots.forEach(function (s) { items.push({ kind: 'shot', at: s.at, s: s }); });
    items.sort(function (a, b) { return a.at - b.at || (a.kind === 'shot' ? -1 : 1); });
    return items;
  }
  function paintList(all) {
    var box = el('hb-list'); if (!box) return;
    while (box.firstChild) box.removeChild(box.firstChild);
    all = (all || []).slice().sort(function (a, b) { return b.started - a.started; });
    if (!all.length) { box.textContent = 'No meetings yet.'; return; }
    all.forEach(function (rec) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'meet hb-item'; b.dataset.id = rec.id;
      b.textContent = fmtTime(rec.started) + ' · ' + (rec.speakers || []).length + ' speakers · ' + rec.lines.filter(function (l) { return l.text; }).length + ' lines · ' + rec.shots.length + ' pictures' + (rec.status === 'pending' ? ' · ' + pendingText(rec) : '');
      b.onclick = function () { open(rec.id); };
      box.appendChild(b);
      if (rec.status === 'pending') box.appendChild(retryButton(rec));
    });
  }
  meetDb.subscribe(paintList);
  function pendingText(rec) {
    var p = rec.pending || {}, left = p.next ? Math.max(0, Math.round((p.next - Date.now()) / 1000)) : 0;
    return 'Transcript pending: ' + (p.clips || 0) + ' parts not written yet' + (T.running[rec.id] ? ', writing now' : left ? ', will retry in ' + left + ' s' : ', will retry') + '. The audio is kept, encrypted, until it is written.';
  }
  function retryButton(rec) {
    var r = document.createElement('button');
    r.type = 'button'; r.className = 'hb-retry'; r.dataset.id = rec.id; r.textContent = 'Retry now';
    r.onclick = function () { r.disabled = true; writeDown(rec.id); };
    return r;
  }
  function shotUrl(s) { return shotDb.get(s.id).then(function (r) { return r ? URL.createObjectURL(new Blob([r.bytes], { type: r.mime || 'image/jpeg' })) : ''; }); }
  function open(id) {
    return meetDb.get(id).then(function (rec) {
      var box = el('hb-view'); if (!rec || !box) return;
      while (box.firstChild) box.removeChild(box.firstChild);
      var h = document.createElement('h3'); h.textContent = fmtTime(rec.started); box.appendChild(h);
      var meta = document.createElement('p'); meta.className = 'muted';
      meta.textContent = 'Recorded on ' + (rec.orderBy || 'the host') + "'s order. Speakers: " + (rec.speakers || []).map(function (s) { return s.name + (s.lang ? ' (' + s.lang + ')' : ''); }).join(', ') + '. ' + (rec.status === 'pending' ? pendingText(rec) : rec.audio && rec.audio.deleted ? 'Audio deleted.' : 'Audio not confirmed deleted.');
      box.appendChild(meta);
      if (rec.status === 'pending') { var rp = document.createElement('p'); rp.appendChild(retryButton(rec)); box.appendChild(rp); }
      var row = document.createElement('p');
      var dl = document.createElement('button'); dl.type = 'button'; dl.id = 'hb-download'; dl.textContent = 'Download (.zip)'; dl.onclick = function () { download(rec); };
      var del = document.createElement('button'); del.type = 'button'; del.textContent = 'Delete'; del.onclick = function () { remove(rec).then(function () { while (box.firstChild) box.removeChild(box.firstChild); }); };
      row.appendChild(dl); row.appendChild(document.createTextNode(' ')); row.appendChild(del); box.appendChild(row);
      var list = document.createElement('div'); list.id = 'hb-transcript'; box.appendChild(list);
      merged(rec).forEach(function (it) {
        var p = document.createElement('div');
        if (it.kind === 'line') {
          p.className = 'hb-line'; p.dataset.lang = it.l.lang || '';
          var b = document.createElement('b'); b.textContent = it.l.by; p.appendChild(b);
          p.appendChild(document.createTextNode(' [' + clock(it.l.at, rec.started) + (it.l.lang ? ' · ' + it.l.lang : '') + '] ' + it.l.text));
        } else {
          p.className = 'hb-shot';
          var cap = document.createElement('div'); cap.className = 'muted'; cap.textContent = '[' + clock(it.at, rec.started) + '] ' + (it.s.name ? it.s.name + "'s screen" : 'Shared screen'); p.appendChild(cap);
          var img = document.createElement('img'); img.alt = cap.textContent; img.style.cssText = 'max-width:100%;border-radius:8px;border:1px solid #2c2c44';
          shotUrl(it.s).then(function (u) { if (u) img.src = u; });
          p.appendChild(img);
        }
        list.appendChild(p);
      });
    });
  }
  function remove(rec) {
    return Promise.all(rec.shots.map(function (s) { return shotDb.delete(s.id).catch(function () {}); })).then(function () { return meetDb.delete(rec.id); });
  }

  // DOWNLOAD: transcript.txt, transcript.md, transcript.html and shots/, in one .zip (stored, no compression).
  var CRC = (function () { var t = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u) { var c = 0xFFFFFFFF; for (var i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function zip(files) {
    var enc = new TextEncoder(), parts = [], dir = [], off = 0;
    files.forEach(function (f) {
      var name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
      var h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      var d = new DataView(new ArrayBuffer(46));
      d.setUint32(0, 0x02014b50, true); d.setUint16(4, 20, true); d.setUint16(6, 20, true); d.setUint16(8, 0x0800, true);
      d.setUint32(16, crc, true); d.setUint32(20, data.length, true); d.setUint32(24, data.length, true); d.setUint16(28, name.length, true); d.setUint32(42, off, true);
      dir.push(new Uint8Array(d.buffer), name);
      off += 30 + name.length + data.length;
    });
    var size = dir.reduce(function (n, u) { return n + u.length; }, 0);
    var e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
    return new Blob(parts.concat(dir, [new Uint8Array(e.buffer)]), { type: 'application/zip' });
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function build(rec) {
    var title = 'Meeting ' + fmtTime(rec.started);
    var head = 'Recorded for a transcript on ' + (rec.orderBy || 'the host') + "'s order (shown to everyone in the meeting). " + (rec.status === 'pending' ? 'This transcript is not finished yet: the audio is kept, encrypted, until every part is written, then deleted.' : 'The audio was deleted after the transcript was made.');
    var txt = [title, head, ''], md = ['# ' + title, '', '_' + head + '_', ''], html = ['<!doctype html><meta charset="utf-8"><title>' + esc(title) + '</title><h1>' + esc(title) + '</h1><p><i>' + esc(head) + '</i></p>'];
    var files = [], shotFiles = {};
    merged(rec).forEach(function (it, n) {
      var t = clock(it.at, rec.started);
      if (it.kind === 'line') {
        var l = it.l, tag = l.lang ? ' (' + l.lang + ')' : '';
        txt.push('[' + t + '] ' + l.by + tag + ': ' + l.text);
        md.push('**' + l.by + '**' + tag + ' [' + t + ']: ' + l.text, '');
        html.push('<p lang="' + esc(l.lang || '') + '"><b>' + esc(l.by) + '</b>' + esc(tag) + ' [' + t + ']: ' + esc(l.text) + '</p>');
      } else {
        var file = 'shots/' + ('00' + n).slice(-3) + '-' + t.replace(':', 'm') + 's.jpg';
        files.push({ id: it.s.id, name: file });
        shotFiles[it.s.id] = file;
        var cap = (it.s.name ? it.s.name + "'s screen" : 'Shared screen');
        txt.push('[' + t + '] (' + cap + ': ' + file + ')');
        md.push('![' + cap + ' at ' + t + '](' + file + ')', '');
        html.push('<figure><img src="' + file + '" alt="' + esc(cap) + '" style="max-width:100%"><figcaption>' + esc(cap) + ' [' + t + ']</figcaption></figure>');
      }
    });
    return Promise.all(files.map(function (f) { return shotDb.get(f.id).then(function (r) { return { name: f.name, data: r ? new Uint8Array(r.bytes) : new Uint8Array(0) }; }); })).then(function (shots) {
      // transcript.json: the record itself (lines, speakers, pictures and where each picture is in this zip), so another
      // copy of this app (a hosted bot's result) files it exactly as a meeting kept here.
      var record = JSON.stringify(Object.assign({}, rec, { v: 1, shotFiles: shotFiles }));
      return zip([{ name: 'transcript.txt', data: txt.join('\n') + '\n' }, { name: 'transcript.md', data: md.join('\n') + '\n' }, { name: 'transcript.html', data: html.join('\n') + '\n' }, { name: 'transcript.json', data: record }].concat(shots));
    });
  }
  function download(rec) {
    return build(rec).then(function (blob) { return gifos.file.save('transcript-' + new Date(rec.started).toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.zip', 'application/zip', blob); });
  }
  // HOSTED RESULTS: the hosted bot's transcript zips, fetched by GifOS (opened and checked there, still kept on the
  // server), filed here exactly as a meeting kept on this device, then deleted on the server. lookHosted(all): all asks
  // every hosted bot server (Look for results); otherwise the ones this device used and the usual one.
  function unzip(bytes) {
    var u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
    var at = -1;
    for (var i = u.length - 22; i >= 0 && i >= u.length - 65557; i--) if (dv.getUint32(i, true) === 0x06054b50) { at = i; break; }
    if (at < 0) return Promise.reject(new Error('Not a transcript file.'));
    var n = dv.getUint16(at + 10, true), p = dv.getUint32(at + 16, true), out = {}, jobs = [], dec = new TextDecoder();
    for (var k = 0; k < n; k++) {
      if (p + 46 > u.length || dv.getUint32(p, true) !== 0x02014b50) return Promise.reject(new Error('Not a transcript file.'));
      var method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      var name = dec.decode(u.subarray(p + 46, p + 46 + nl));
      var start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
      var data = u.slice(start, start + csize);
      jobs.push((function (name, method, data) {
        if (method === 0) { out[name] = data; return Promise.resolve(); }
        if (method === 8 && typeof DecompressionStream === 'function') return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer().then(function (b) { out[name] = new Uint8Array(b); });
        return Promise.resolve();
      })(name, method, data));
      p += 46 + nl + xl + cl;
    }
    return Promise.all(jobs).then(function () { return out; });
  }
  function fileHosted(item) {
    return unzip(item.bytes).then(function (files) {
      var raw = files['transcript.json'];
      if (!raw) throw new Error('This result has no transcript in it.');
      var rec = JSON.parse(new TextDecoder().decode(raw));
      var job = files['job.json'] ? JSON.parse(new TextDecoder().decode(files['job.json'])) : {};
      var id = 'h' + String(item.job || job.job || Date.now().toString(36)).replace(/[^A-Za-z0-9_-]/g, '');
      var shotFiles = rec.shotFiles || {};
      var shots = (rec.shots || []).map(function (s, n) { return { from: s.id, s: { id: id + '_s' + n, at: s.at, name: s.name || '', w: s.w, h: s.h, mime: s.mime } }; });
      var out = {
        id: id, room: rec.room || job.room || '', host: rec.host || job.host || '', bot: rec.bot || job.botName || '', orderBy: rec.orderBy || '',
        started: +rec.started || +job.started || Date.now(), ended: +rec.ended || +job.ended || Date.now(),
        speakers: Array.isArray(rec.speakers) ? rec.speakers : [], lines: Array.isArray(rec.lines) ? rec.lines : [],
        shots: shots.map(function (x) { return x.s; }), audio: rec.audio || { deleted: true },
        why: rec.why || (job.stopped ? 'Stopped: ' + job.stopped + '.' : ''), hosted: { box: item.box, job: item.job, stopped: job.stopped || '', gaps: job.gaps || [] }
      };
      return Promise.all(shots.map(function (x) {
        var b = files[shotFiles[x.from]];
        return b ? shotDb.put({ id: x.s.id, meeting: id, mime: x.s.mime || 'image/jpeg', bytes: b }) : null;
      })).then(function () { return meetDb.put(out); }).then(function () { return out; });
    });
  }
  var looking = null;
  function lookHosted(all) {
    if (looking) return looking;
    if (all) note('Looking for hosted results\u2026');
    looking = gifos.meet.hostedResults({ all: !!all }).then(function (items) {
      var n = 0;
      return (items || []).reduce(function (p, it) {
        return p.then(function () { return fileHosted(it); }).then(function () { n++; return gifos.meet.hostedDone(it).catch(function () {}); }, function (e) { note('A hosted result could not be filed: ' + String(e && e.message || e)); });
      }, Promise.resolve()).then(function () {
        if (n) note(n === 1 ? 'One hosted transcript arrived.' : n + ' hosted transcripts arrived.');
        else if (all) note('No new hosted results.');
        return n;
      });
    }, function (e) { if (all) note('Could not look for hosted results: ' + String(e && e.message || e)); return 0; }).then(function (n) { looking = null; return n; });
    return looking;
  }
  T.open = open; T.build = build; T.record = record; T.list = function () { return meetDb.getAll(); }; T.unzip = unzip; T.fileHosted = fileHosted; T.lookHosted = lookHosted;
})();
