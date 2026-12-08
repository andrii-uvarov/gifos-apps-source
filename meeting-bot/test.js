// Meeting Bot protocol: strength, KDF, and structured messages. The UI is exercised in the browser suite.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP = __dirname;
let failures = 0;
const check = (n, c, extra) => {
  console.log((c ? 'PASS' : 'FAIL') + ' — ' + n + (extra !== undefined && !c ? '  ' + extra : ''));
  if (!c) failures++;
};

const manifest = JSON.parse(fs.readFileSync(path.join(APP, 'manifest.json'), 'utf8'));
const listing = JSON.parse(fs.readFileSync(path.join(APP, 'listing.json'), 'utf8'));
const help = fs.readFileSync(path.join(APP, 'help.md'), 'utf8');
const app = fs.readFileSync(path.join(APP, 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');

check('manifest declares meet, remote, and Smartest speech', manifest.capabilities && manifest.capabilities.meet === true && manifest.capabilities.remote === true && Array.isArray(manifest.capabilities.ai) && manifest.capabilities.ai.indexOf('smartest') >= 0 && manifest.capabilities.ai.indexOf('tts') >= 0);
check('minBuild is the 0.9.23 build that ships Meet', manifest.minBuild === 2723);
check('no network capability', !manifest.capabilities.network && !manifest.capabilities.api);
check('launch keys for headless start', !!(manifest.launch && manifest.launch.mode && manifest.launch.name && manifest.launch.password));
check('listing names the app', listing.tagline && listing.categories && listing.categories.indexOf('Utilities') >= 0);
check('help covers both modes', /RUN/.test(help) && /CONTROL/.test(help) && help.length > 400);
check('app does not fetch or open a socket', !/\bfetch\s*\(/.test(app) && !/WebSocket/.test(app) && !/\beval\s*\(/.test(app));
check('page has the launch form and the control panel', /id="mode-run"/.test(html) && /id="mode-control"/.test(html) && /id="rules"/.test(html) && /id="ctrl"/.test(html));

const control = fs.readFileSync(path.join(APP, 'CONTROL.md'), 'utf8');
const tr = fs.readFileSync(path.join(APP, 'transcriber.js'), 'utf8');
check('setup: "Join and transcribe every meeting I host" with the consent line', /Join and transcribe every meeting I host/.test(html) && /responsible for getting consent to record where the law requires it/.test(html));
check('the transcriber reaches no network and loads after the app', !/\bfetch\s*\(/.test(tr) && !/WebSocket/.test(tr) && html.indexOf('transcriber.js') > html.indexOf('app.js'));
check('the host bot joins as a guest bot seat and records only on the host order with its token', /\{ bot: true, guest: true, hb: /.test(tr) && /o\.on && o\.tok === job\.tok/.test(tr));
check('each clip is written in its speaker language with the names as prompt', /language: r\.lang \|\| 'auto', prompt: prompt/.test(tr));
check('a clip\'s audio is dropped only after its line is saved', /meetDb\.put\(rec\)\.then\(function \(\) \{ return dropHeld\(id, \[r\]\)/.test(tr));
check('Speech to text is a declared AI role', manifest.capabilities.ai.indexOf('stt') >= 0);
check('the download is transcript.txt/.md/.html and shots/ in one zip', /'transcript\.txt'/.test(tr) && /'transcript\.md'/.test(tr) && /'transcript\.html'/.test(tr) && /'shots\/'/.test(tr));
check('launch key start for headless runs', !!(manifest.launch && manifest.launch.start));
check('listing has cover art on disk', listing.cover === 'screenshot.png' && fs.statSync(path.join(APP, 'screenshot.png')).size > 1000);
const API = ['start', 'status', 'list', 'create', 'join', 'leave', 'end', 'record', 'transcribe', 'say', 'people', 'transcript', 'chatFile', 'recording', 'setVoice', 'interject', 'stopSpeaking', 'raiseHand', 'setMic', 'setCamera', 'meetingState', 'snapshot', 'watch'];
const apiBlock = (app.match(/window\.MeetingBot = \{([\s\S]*?)\};/) || [])[1] || '';
const missingApi = API.filter((k) => !new RegExp('\\b' + k + ':').test(apiBlock));
check('window.MeetingBot exposes the documented methods', missingApi.length === 0, missingApi.join(','));
check('contract version is 2', /version:\s*2/.test(apiBlock));
const undocumented = API.filter((k) => control.indexOf('`' + k + '(') < 0);
check('CONTROL.md documents every method', undocumented.length === 0, undocumented.join(','));
const OPS = ['list', 'status', 'create', 'join', 'leave', 'end', 'record', 'transcribe', 'say', 'people', 'transcript', 'chat', 'recording', 'set_voice', 'interject', 'stop_speaking', 'raise_hand', 'set_mic', 'set_camera', 'meeting_state', 'snapshot', 'watch'];
const unhandled = OPS.filter((op) => app.indexOf("msg.op === '" + op + "'") < 0);
check('the bot answers every documented remote op', unhandled.length === 0, unhandled.join(','));
check('the app frame does not load the host voice engine', !/host-voice\.js/.test(html));
check('voice.js does not fetch', !/\bfetch\s*\(/.test(fs.readFileSync(path.join(APP, 'voice.js'), 'utf8')));
check('operator page is in the app', /id="ops"/.test(html) && /id="ops-stop"/.test(html) && /class="spark"/.test(html) && /id="ops-speak"/.test(html) && /Smartest/.test(html) && !/id="voice-grok"/.test(html));
const opsUndoc = OPS.filter((op) => control.indexOf('`' + op + '`') < 0);
check('CONTROL.md documents every remote op', opsUndoc.length === 0, opsUndoc.join(','));
check('CONTROL.md says how to reach the app frame', /#appmount iframe/.test(control) && /\?run=meeting-bot/.test(control));

const sandbox = {
  console, Math, Object, Array, JSON, Date, String, Number, Boolean, Error, RegExp, Promise, Uint8Array, TextEncoder,
  crypto, atob, btoa
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(APP, 'protocol.js'), 'utf8'), sandbox, { filename: 'protocol.js' });
const P = sandbox.BotProto;
check('protocol loaded', !!(P && P.strength && P.derive && P.encode && P.decode));

const weak = P.strength('bot', 'bot');
check('bot/bot is rejected', weak.ok === false, weak.reason);
check('short password is rejected', P.strength('harbor-maple', 'short').ok === false);
check('name equal to password is rejected', P.strength('harbor-maple', 'harbor-maple').ok === false);
let suggestion = P.suggest();
let guard = 0;
while (!P.strength(suggestion.name, suggestion.password).ok && guard++ < 8) suggestion = P.suggest();
check('a generated suggestion passes', P.strength(suggestion.name, suggestion.password).ok === true, JSON.stringify(suggestion));

const plain = 'join https://gifos.app/run.html#v=abc';
check('free-text join is not a protocol message', P.decode(plain) === null && P.looksLikeCommand(plain));
const encoded = P.encode({ role: 'controller', op: 'list', id: 'q1' });
const decoded = P.decode(encoded);
check('structured list round-trips with an explicit role', decoded && decoded.role === 'controller' && decoded.op === 'list' && decoded.v === 1);
check('a message without a role is ignored', P.decode('gb1 {"v":1,"op":"list"}') === null);
check('duplicate warning text is fixed', P.DUP.indexOf('already running') > 0 && P.DUP.indexOf('pick something unique') > 0);

function voiceUnits() {
  const voiceBox = { console, Math, Object, Array, JSON, Date, String, Number, Boolean, Error, RegExp, Promise };
  voiceBox.window = voiceBox;
  voiceBox.globalThis = voiceBox;
  vm.createContext(voiceBox);
  vm.runInContext(fs.readFileSync(path.join(APP, 'voice.js'), 'utf8'), voiceBox, { filename: 'voice.js' });
  const V = voiceBox.BotVoice;
  const KEY = 'sk-test-SECRET-key-9f3a';
  const pub = V.publicSettings({ respond_to_command: true, speak: true, listen: true });
  check('public settings name Smartest and carry no engine', pub.text_role === 'smartest' && pub.speak === true && pub.listen === true && !pub.llm && !pub.tts && !pub.conversation_voice);
  let bad = '';
  try { V.publicSettings({ conversation_voice: 'grok', llm: { url: 'https://api.x.ai/v1', key: KEY } }); } catch (e) { bad = e.message; }
  check('engine settings are rejected without the key', /GifOS AI settings/.test(bad) && bad.indexOf(KEY) < 0);
  check('a command addressed to the bot is not conversation', V.isCommand('hey bot, join', 'harbor') && !V.isConversation('hey bot, join', 'harbor'));
  check('a question is conversation', V.isConversation('What should we do next?', 'harbor'));
  check('scrub removes the key', V.scrub('failed ' + KEY, KEY) === 'failed [redacted]');

  const hostBox = {
    console, Math, Object, Array, JSON, Date, String, Number, Boolean, Error, RegExp, Promise,
    TextDecoder, AbortController, Uint8Array
  };
  hostBox.window = hostBox;
  hostBox.globalThis = hostBox;
  vm.createContext(hostBox);
  vm.runInContext(fs.readFileSync(path.join(APP, 'host-voice.js'), 'utf8'), hostBox, { filename: 'host-voice.js' });
  return hostVoiceCase(hostBox.HostVoice, KEY);
}

function hostVoiceCase(HostVoice, KEY) {
  const seen = [];
  let releaseSecond;
  const gate = new Promise(function (res) { releaseSecond = res; });
  let reads = 0;
  const first = 'data: {"choices":[{"delta":{"content":"Hello there. "}}]}\n\n';
  const second = 'data: {"choices":[{"delta":{"content":"More follows."}}]}\n\ndata: [DONE]\n';
  const fetchImpl = function (url, opts) {
    seen.push({ url: url, opts: opts, body: JSON.parse(opts.body) });
    return Promise.resolve({
      ok: true,
      body: {
        getReader: function () {
          return { read: function () {
            reads += 1;
            if (reads === 1) return Promise.resolve({ done: false, value: first });
            if (reads === 2) return gate.then(function () { return { done: false, value: second }; });
            return Promise.resolve({ done: true });
          } };
        }
      }
    });
  };
  const ttsCalls = [];
  const engine = HostVoice.create({
    fetch: fetchImpl,
    tts: function (req) {
      ttsCalls.push(req);
      if (ttsCalls.length === 1) releaseSecond();
      return Promise.resolve({ bytes: new Uint8Array([1]), mime: 'audio/wav' });
    },
    play: function () { return Promise.resolve(); }
  });
  const handed = engine.setVoice({
    respond_to_command: true,
    conversation_voice: 'local',
    llm: { url: 'http://127.0.0.1:9/v1', model: 'local-model', key: KEY },
    tts: { app: 'offline-tts-kokoro', voice: 'af_heart' },
    stt: { url: 'https://stt.example.test/v1' }
  });
  check('host public settings omit the key and the captions URL', JSON.stringify(handed).indexOf(KEY) < 0 && !handed.stt.url && handed.tts.voice === 'af_heart');
  return engine.converse('What should we do next?').then(function (spoken) {
    check('the chat body is only model, messages, and stream', JSON.stringify(Object.keys(seen[0].body).sort()) === JSON.stringify(['messages', 'model', 'stream']));
    check('the key is only the bearer token', seen[0].opts.headers.authorization === 'Bearer ' + KEY && JSON.stringify(seen[0].body).indexOf(KEY) < 0);
    check('the first clause is spoken before the stream ends', ttsCalls[0] && ttsCalls[0].text === 'Hello there.' && ttsCalls[0].engine === 'kokoro' && ttsCalls[0].voice === 'af_heart');
    check('the rest of the stream is spoken too', spoken.spoken === true && /More follows/.test(spoken.text));
    const boom = HostVoice.create({
      fetch: function () { return Promise.reject(new Error('nope ' + KEY)); },
      tts: function () { return Promise.resolve({}); },
      play: function () { return Promise.resolve(); }
    });
    boom.setVoice({ conversation_voice: 'local', llm: { url: 'http://127.0.0.1:9/v1', model: 'm', key: KEY }, tts: { engine: 'kokoro', voice: 'af_heart' } });
    return boom.converse('Hello?').then(function () { check('a model error is scrubbed', false); }, function (e) {
      check('a model error is scrubbed', e.message.indexOf(KEY) < 0 && /\[redacted\]/.test(e.message));
    });
  }).then(function () {
    let aborted = false;
    let mark;
    const started = new Promise(function (res) { mark = res; });
    const cut = HostVoice.create({
      fetch: function (url, opts) {
        mark();
        return new Promise(function (resolve, reject) {
          opts.signal.addEventListener('abort', function () {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      },
      tts: function () { return Promise.resolve({ bytes: new Uint8Array([1]) }); },
      play: function () { return Promise.resolve(); },
      stop: function () { aborted = true; return Promise.resolve(); }
    });
    cut.setVoice({ conversation_voice: 'local', llm: { url: 'http://127.0.0.1:9/v1', model: 'm', key: KEY }, tts: { engine: 'kokoro', voice: 'af_heart' } });
    const pending = cut.converse('Please say something now.');
    return started.then(function () { return cut.interject('Excuse me.'); }).then(function (cutIn) {
      return pending.then(function (first) {
        check('interject interrupts the bot', aborted && cutIn.spoken === true && first.stopped === true, JSON.stringify({ aborted: aborted, cutIn: cutIn, first: first }));
      });
    });
  });
}

function el(id) {
  const node = {
    id: id || '', textContent: '', className: '', hidden: false, value: '', checked: false, disabled: false,
    type: '', placeholder: '', dataset: {}, children: [], attrs: {}, style: {}, onclick: null, _html: ''
  };
  node.classList = {
    toggle: function (name, on) {
      const parts = String(node.className || '').split(/\s+/).filter(Boolean).filter(function (p) { return p !== name; });
      const has = String(node.className || '').split(/\s+/).indexOf(name) >= 0;
      const next = on == null ? !has : !!on;
      if (next) parts.push(name);
      node.className = parts.join(' ');
    }
  };
  node.appendChild = function (child) { node.children.push(child); return child; };
  node.setAttribute = function (k, v) { node.attrs[k] = String(v); };
  node.getAttribute = function (k) { return node.attrs[k]; };
  node.querySelector = function (sel) {
    if (sel === 'b') {
      const b = el('b');
      node.appendChild(b);
      return b;
    }
    return null;
  };
  Object.defineProperty(node, 'innerHTML', {
    get: function () { return node._html; },
    set: function (v) { node._html = String(v); node.children = []; }
  });
  return node;
}

function appCase() {
  const KEY = 'sk-test-SECRET-key-9f3a';
  const TTS = 'https://tts.example.test/speak';
  const STT = 'https://stt.example.test/v1';
  const ids = {};
  const made = [];
  ['warn', 'suggest', 'phase', 'log', 'ignored', 'rules', 'ops-meetings', 'ops-commands', 'ops-speak', 'ops-listen', 'ops-providers', 'ops-ear', 'ops-tail', 'ops-chat', 'ops-cmds', 'ops-errors', 'ops-stop', 'ops-ai', 'runbox', 'ctrl', 'rules-label', 'mode-control', 'mode-run', 'run-meetings', 'override', 'bot-name', 'bot-pass', 'fill', 'start', 'list-go', 'create-go', 'join-go', 'join-link', 'ctrl-meetings', 'xfer'].forEach(function (id) {
    ids[id] = el(id);
  });
  ids['mode-run'].checked = true;
  const body = el('body');
  const subs = { tr: [], pe: [], ch: [], xf: [] };
  const calls = { chat: [], voice: [], interject: [], speak: [], tts: [], aiChat: [], hand: [], mic: [], cam: [], joins: [], watch: [], cc: [], setup: [] };
  let n = 0;
  let held = null;
  const box = {
    console, Math, Object, Array, JSON, Date, String, Number, Boolean, Error, RegExp, Promise, Uint8Array, TextEncoder, TextDecoder,
    crypto, setTimeout: function (fn) { fn(); return 0; }, clearTimeout: function () {},
    setInterval: function () { return 0; }, clearInterval: function () {},
    document: {
      body: body,
      getElementById: function (id) {
        if (!ids[id]) return null;
        return ids[id];
      },
      createElement: function () {
        const node = el('');
        made.push(node);
        const orig = node;
        return orig;
      }
    }
  };
  box.document.getElementById = function (id) {
    if (ids[id]) return ids[id];
    for (let i = 0; i < made.length; i++) if (made[i].id === id) return made[i];
    return null;
  };
  box.window = box;
  box.globalThis = box;
  box.gifos = {
    launch: function () { return Promise.resolve(null); },
    db: function () { return { get: function () { return Promise.resolve(null); }, put: function () { return Promise.resolve(); } }; },
    ai: {
      models: function () { return Promise.resolve({ available: ['smartest', 'tts', 'stt'] }); },
      chat: function (req) { calls.aiChat.push(req); return Promise.resolve({ text: 'A short answer.' }); },
      tts: function (req) { calls.tts.push(req); return Promise.resolve({ bytes: new Uint8Array([9, 8, 7, 6]).buffer, mime: 'audio/wav' }); }
    },
    aiSetup: function (role) { calls.setup.push(role); return Promise.resolve(); },
    meet: {
      join: function (room, password, name, opts) {
        const id = 'mt_' + (++n);
        calls.joins.push({ id: id, opts: opts || {}, room: room });
        return Promise.resolve({ meetingId: id, room: String(room), link: 'https://gifos.app/run.html#v=' + room });
      },
      leave: function () { return Promise.resolve({}); },
      startRecording: function () { return Promise.resolve({ ok: true }); },
      stopRecording: function () { return Promise.resolve({ ok: true }); },
      getRecording: function () { return Promise.resolve({}); },
      sendChat: function (id, text) { calls.chat.push({ id: id, text: text }); return Promise.resolve({ ok: true }); },
      transcribe: function (id, on) { calls.cc.push([id, !!on]); return Promise.resolve({ ok: true, cc: !!on }); },
      sendXfer: function () { return Promise.resolve({}); },
      speak: function (id, audio) {
        calls.speak.push({ id: id, text: audio && audio.text, mime: audio && audio.mime, n: audio && audio.bytes && audio.bytes.byteLength });
        if (held) return new Promise(function (res) { held.res = res; held.id = id; held.text = audio && audio.text; });
        return Promise.resolve({ spoken: true, text: audio && audio.text });
      },
      watch: function (id, on) { calls.watch.push([id, !!on]); return Promise.resolve({ id: id, watch: !!on }); },
      interject: function (id, text) {
        calls.interject.push({ id: id, text: text });
        return Promise.resolve({ spoken: true, text: text });
      },
      converse: function () { return Promise.resolve({ spoken: true, text: 'A short answer.' }); },
      stopSpeaking: function () { return Promise.resolve({ stopped: true }); },
      raiseHand: function (id, on) { calls.hand.push([id, on]); return Promise.resolve({ ok: true }); },
      setMic: function (id, on) { calls.mic.push([id, on]); return Promise.resolve({ ok: true }); },
      // Like GifOS 0.9.25+ run.html: a camera comes on only with a blur pick.
      setCamera: function (id, on, blur) {
        if (on && blur !== 0 && blur !== 1 && blur !== 2) return Promise.reject(new Error('Pick Max blur, Min blur or No blur.'));
        calls.cam.push([id, on, blur]); return Promise.resolve({ ok: true });
      },
      onTranscriptLine: function (cb) { subs.tr.push(cb); },
      onParticipants: function (cb) { subs.pe.push(cb); },
      onChat: function (cb) { subs.ch.push(cb); },
      onXfer: function (cb) { subs.xf.push(cb); }
    }
  };
  vm.createContext(box);
  vm.runInContext(fs.readFileSync(path.join(APP, 'protocol.js'), 'utf8'), box, { filename: 'protocol.js' });
  vm.runInContext(fs.readFileSync(path.join(APP, 'voice.js'), 'utf8'), box, { filename: 'voice.js' });
  vm.runInContext(fs.readFileSync(path.join(APP, 'app.js'), 'utf8'), box, { filename: 'app.js' });
  const Bot = box.MeetingBot;
  check('MeetingBot version is 2 and still accepts 1', Bot.version === 2 && Bot.compatibleWith(1) && Bot.compatibleWith(2));
  return Bot.start({ mode: 'run', name: 'harbor-maple', password: suggestion.password, override: true, rules: 'roomcode' }).then(function (st) {
    check('run mode lists the joined meeting', st.phase === 'run' && st.connected && st.meetings.length === 1, JSON.stringify(st.meetings));
    const id = st.meetings[0].id;
    return Bot.setVoice({
      conversation_voice: 'local',
      llm: { url: 'https://api.x.ai/v1', model: 'grok-4.20-0309-non-reasoning', key: KEY },
      tts: { engine: 'http', url: TTS, voice: 'af_heart' },
      stt: { url: STT }
    }).then(function () {
      check('engine settings are refused', false);
    }, function (e) {
      const blob = e.message + JSON.stringify(Bot.status());
      check('engine settings are refused without the key or the URLs', /GifOS AI settings/.test(e.message) && blob.indexOf(KEY) < 0 && blob.indexOf(TTS) < 0 && blob.indexOf(STT) < 0);
    }).then(function () {
      return Bot.setVoice({ respond_to_command: true, speak: true, listen: true });
    }).then(function (pub) {
      const blob = JSON.stringify(pub) + JSON.stringify(Bot.status()) + ids['ops-providers'].textContent;
      check('setVoice uses Smartest and stores no key', pub.text_role === 'smartest' && pub.speak === true && pub.listen === true && pub.respond_to_command === true && !pub.llm && !pub.tts && blob.indexOf(KEY) < 0 && calls.cc.some(function (c) { return c[0] === id && c[1] === true; }), blob);
      return Bot.say(id, 'hello in chat');
    }).then(function (said) {
      check('say posts chat and does not speak', said.sent === true && calls.chat.some(function (c) { return c.text === 'hello in chat'; }) && calls.speak.length === 0 && calls.tts.every(function (t) { return t.text === box.BotVoice.FILLER; }));
      return Bot.chatFile(id).then(function (chat) {
        return Bot.transcript(id).then(function (spoken) {
          check('the bot chat is saved in the chat file', chat.lines.some(function (l) { return l.by === 'harbor-maple' && l.text === 'hello in chat'; }) && chat.text.indexOf('harbor-maple: hello in chat') >= 0 && chat.name.indexOf('chat-') === 0, JSON.stringify(chat.lines));
          check('chat is not a spoken line', !spoken.lines.some(function (l) { return l.text === 'hello in chat'; }));
        });
      }).then(function () {
        held = {};
        const pending = Bot.interject(id, 'Speaking now.');
        check('interject shows speaking', Bot.status().speaking === true && ids['ops-ear'].textContent === 'Speaking');
        return new Promise(function (res) { setTimeout(res, 0); }).then(function () {
          return Bot.stopSpeaking(id);
        }).then(function () {
          held.res({ spoken: true, text: 'Speaking now.' });
          return pending.then(function () { check('a stopped interject rejects', false); }, function (e) {
            check('a stopped interject rejects', e.message === 'Stopped.');
          });
        }).then(function () {
          held = null;
          return Bot.interject(id, 'Speaking now.');
        }).then(function (spoken) {
          check('interject speaks with GifOS speech and no URL', spoken.spoken === true && spoken.id === id && calls.tts.some(function (t) { return t.text === 'Speaking now.'; }) && calls.speak.some(function (s) { return s.text === 'Speaking now.' && s.mime === 'audio/wav' && s.n > 0; }) && calls.interject.length === 0 && JSON.stringify(calls.speak).indexOf('http') < 0);
          return Bot.transcript(id).then(function (spokenLines) {
            check('interject writes the bot into the transcript', spokenLines.lines.some(function (l) { return l.by === 'harbor-maple' && l.text === 'Speaking now.'; }), JSON.stringify(spokenLines.lines));
          const heard = [];
          const off = Bot.onTranscript(function (ev) { heard.push(ev); });
          subs.tr.forEach(function (cb) {
            cb({ meetingId: id, line: { by: 'harbor-maple', text: 'Speaking now.' } });
            cb({ meetingId: id, line: { by: 'Ada', text: 'Speaking now.' } });
            cb({ meetingId: id, line: { by: 'Ada', text: 'What should we do next?' } });
          });
          return Bot.transcript(id).then(function (t) {
            const botLines = t.lines.filter(function (l) { return l.text === 'Speaking now.'; });
            check('the bot voice is in the transcript once, attributed to the bot', botLines.length === 1 && botLines[0].by === 'harbor-maple' && t.lines.some(function (l) { return l.by === 'Ada' && l.text === 'What should we do next?'; }), JSON.stringify(t.lines));
            check('the transcript event fires for other people and not a second copy of the bot', heard.length === 1 && heard[0].by === 'Ada' && heard[0].text === 'What should we do next?');
            off();
          function allText(node) {
            let s = node && node.textContent || '';
            ((node && node.children) || []).forEach(function (c) { s += ' ' + allText(c); });
            return s;
          }
          const tail = allText(ids['ops-tail']);
            check('the operator tail shows the bot and Ada', tail.indexOf('Speaking now.') >= 0 && tail.indexOf('harbor-maple') >= 0 && tail.indexOf('Ada') >= 0 && tail.indexOf('What should we do next?') >= 0, tail);
            return Bot.chatFile(id).then(function (chat) {
              check('spoken lines stay out of the chat file', !chat.lines.some(function (l) { return l.text === 'Speaking now.' || l.text === 'What should we do next?'; }), JSON.stringify(chat.lines));
              return Bot.watch(id, true);
            }).then(function (eye) {
              check('watch opens the bot-eye tile', eye.watch === true && calls.watch.some(function (w) { return w[0] === id && w[1] === true; }));
              return Bot.raiseHand(id, true);
            }).then(function (hand) {
              return Bot.setMic(id, true).then(function (mic) {
                return Bot.setCamera(id, true).then(function (camMax) {
                  const last = calls.cam[calls.cam.length - 1];
                  check('camera on with no blur given comes on at Max blur', camMax.camera === true && camMax.blur === 'max' && last[1] === true && last[2] === 2, JSON.stringify([camMax, last]));
                  return Bot.setCamera(id, true, 'none');
                }).then(function (camClear) {
                  const last = calls.cam[calls.cam.length - 1];
                  check('an explicit No blur pick shows clear video', camClear.blur === 'none' && last[2] === 0, JSON.stringify([camClear, last]));
                  return Bot.setCamera(id, true, 'fuzzy').then(function () { return 'took'; }, function (e) { return String(e && e.message); });
                }).then(function (bad) {
                  check('an unknown blur is refused', /Pick Max blur/.test(bad), bad);
                  return Bot.setCamera(id, false);
                }).then(function () {
                  return Bot.meetingState(id).then(function (state) {
                    return Bot.snapshot(id).then(function (shot) {
                      check('hand, mic, and camera are reported', hand.hand === true && mic.mic === true && state.hand === true && state.mic === true && state.camera === false && shot.hand === true && shot.people);
                      const before = calls.hand.length + calls.mic.length + calls.cam.length + calls.speak.length;
                      return Bot.snapshot(id).then(function () {
                        check('snapshot does not change the room', calls.hand.length + calls.mic.length + calls.cam.length + calls.speak.length === before);
                        const admin = calls.joins.filter(function (j) { return j.opts && j.opts.bot && j.opts.control; })[0];
                        subs.ch.forEach(function (cb) {
                          cb({ meetingId: admin.id, control: true, text: box.BotProto.encode({
                            role: 'controller', op: 'set_voice', id: 'q-voice',
                            conversation_voice: 'grok', respond_to_command: false,
                            llm: { url: 'https://api.x.ai/v1', model: 'm', key: KEY },
                            tts: { engine: 'http', url: TTS }, stt: { url: STT }
                          }) });
                        });
                        return new Promise(function (res) { setTimeout(res, 20); });
                      });
                    });
                  });
                });
              });
            });
          });
          });
        });
      });
    });
  }).then(function () {
    const reply = calls.chat.map(function (c) { return c.text; }).join('\n');
    check('the admin reply refuses engine settings and does not echo the key', reply.indexOf(KEY) < 0 && reply.indexOf(TTS) < 0 && reply.indexOf(STT) < 0 && /GifOS AI settings/.test(reply));
    check('conversation asks Smartest', calls.aiChat.some(function (c) { return c.model === 'smartest'; }));
  });
}

// Two bots under one name, the second started after its probe missed the first.
// Every case starts one real bot from the app source and hands it a beat.
function runningBot(opts) {
  const nodes = {};
  const box = {
    console, Math, Object, Array, JSON, Date, String, Number, Boolean, Error, RegExp, Promise, Uint8Array, TextEncoder, TextDecoder,
    crypto, setTimeout: function (fn) { fn(); return 0; }, clearTimeout: function () {},
    setInterval: function () { return 0; }, clearInterval: function () {},
    document: {
      body: el('body'),
      getElementById: function (id) { return nodes[id] || (nodes[id] = el(id)); },
      createElement: function () { return el(''); }
    }
  };
  box.window = box;
  box.globalThis = box;
  const chats = [];
  const left = [];
  const joined = [];
  let n = 0;
  let workTries = 0;
  let onHeld = function () {};
  const held = new Promise(function (res) { onHeld = res; });
  const stubMeet = {
    join: function (room, password, name, o) {
      const s = { meetingId: 'mt_' + (++n), room: String(room), link: 'https://gifos.app/run.html#v=' + room };
      joined.push(s.meetingId);
      if (opts.failWork && !(o && o.control)) { workTries++; return Promise.reject(new Error('Meeting session did not start.')); }
      if (opts.holdWorkJoin && !(o && o.control)) return new Promise(function (res) { opts.holdWorkJoin.release = function () { res(s); }; onHeld(); });
      return Promise.resolve(s);
    },
    leave: function (id) { left.push(id); return Promise.resolve({}); },
    sendChat: function () { return Promise.resolve({ ok: true }); },
    onChat: function (cb) { chats.push(cb); }
  };
  box.gifos = {
    launch: function () { return Promise.resolve(null); },
    db: function () { return { get: function () { return Promise.resolve(null); }, put: function () { return Promise.resolve(); } }; },
    ai: { models: function () { return Promise.resolve({ available: [] }); } },
    meet: new Proxy(stubMeet, { get: function (t, k) { return t[k] || function () { return Promise.resolve({}); }; } })
  };
  vm.createContext(box);
  ['protocol.js', 'voice.js', 'app.js'].forEach(function (f) { vm.runInContext(fs.readFileSync(path.join(APP, f), 'utf8'), box, { filename: f }); });
  const started = box.MeetingBot.start({ mode: 'run', name: 'harbor-maple', password: suggestion.password, override: !!opts.override, rules: 'roomcode' });
  const ticks = function () { return new Promise(function (res) { setTimeout(res, 20); }); };
  // A held case waits for the bot to reach its work join (or for start to end without it), never a fixed
  // sleep: start() runs a real PBKDF2 first, which takes ~16 ms on one box and more on a slower one.
  const ready = opts.holdWorkJoin ? Promise.race([held, started.then(function () {}, function () {})]) : ticks();
  return ready.then(function () {
    const adminId = 'mt_2'; // mt_1 is the probe, which has left by now.
    return {
      Bot: box.MeetingBot, tries: function () { return workTries; }, left: left, joined: joined, started: started, ticks: ticks,
      beat: function (fields) {
        const text = box.BotProto.encode(Object.assign({ v: 1, role: 'bot', op: 'beat', instance: 'other-bot', meetings: [] }, fields));
        chats.forEach(function (cb) { cb({ control: true, meetingId: adminId, text: text }); });
      }
    };
  });
}
// stage.js: the playlist on a stub host. Files go by reference; the list moves only on a real end, resumes the same film
// at its second after a page reload, skips an unplayable file, stops with a person's Stop.
// The audio is kept until the transcript is written. A hosted meeting's clips go through the real transcriber with
// a stand-in GifOS: while the speech model cannot be downloaded every write-down fails, and the meeting must stay
// pending with its audio held (encrypted), never "ready" with empty lines; a restarted app picks it up; once the model
// arrives the retry writes every clip, and only then is the audio gone. A clip that never gives words stands in from
// the captions after its own tries, and its audio goes too.
function keepCase() {
  const MODEL_DOWN = 'The base model (encoder) is not on this device yet and could not be downloaded. Check the connection, then try again — it downloads once and stays.';
  const stores = {};   // collection -> Map: survives a "restart" (a second transcriber on the same device)
  const timers = [];
  function makeBox(ai) {
    const fake = () => {
      const e = { textContent: '', value: '', checked: false, disabled: false, dataset: {}, style: {}, children: [], firstChild: null, className: '', type: '', id: '', alt: '', src: '', innerText: '' };
      e.addEventListener = () => {};
      e.appendChild = (c) => { e.children.push(c); e.firstChild = e.children[0]; return c; };
      e.removeChild = (c) => { e.children.splice(e.children.indexOf(c), 1); e.firstChild = e.children[0] || null; return c; };
      return e;
    };
    const els = {};
    const db = (name) => {
      const m = stores[name] = stores[name] || new Map();
      const subs = [];
      const fire = () => subs.forEach((f) => f(Array.from(m.values()).map((v) => structuredClone(v))));
      return {
        put: (v) => { m.set(v.id, structuredClone(v)); fire(); return Promise.resolve(v); },
        get: (id) => Promise.resolve(m.has(id) ? structuredClone(m.get(id)) : null),
        getAll: () => Promise.resolve(Array.from(m.values()).map((v) => structuredClone(v))),
        delete: (id) => { m.delete(id); fire(); return Promise.resolve(true); },
        subscribe: (f) => { subs.push(f); fire(); return () => {}; },
      };
    };
    const enc = new TextEncoder();
    const clips = ['Ada', 'Bob', 'Ada', 'Diego', 'Bob'].map((n, i) => ({ id: 'k_' + n, name: n, lang: n === 'Diego' ? 'es' : 'en', at: 1000 + i * 5000, end: 3000 + i * 5000, mime: 'audio/webm', bytes: enc.encode('SPEECH-' + n + '-' + i).buffer }));
    let orders = 0, pulled = false;
    const meet = {
      hostBot: () => Promise.resolve({ on: true, name: 'Meeting Bot' }),
      onHostWake: () => {}, onTranscriptLine: () => {},
      join: () => Promise.resolve({ meetingId: 's1' }),
      transcribe: () => Promise.resolve(), speakers: () => Promise.resolve(), leave: () => Promise.resolve(),
      shots: () => Promise.resolve({ shots: [] }),
      hostOrder: () => Promise.resolve(++orders <= 2 ? { on: true, tok: 't1', by: 'Hana', bot: 'Meeting Bot', hostHere: true, people: 3 } : { on: false }),
      speakerClips: () => Promise.resolve(pulled ? { clips: [], held: 0 } : (pulled = true, { clips: clips, held: 0 })),
    };
    const box = {
      console, Math, Object, Array, JSON, Date, String, Number, Boolean, Error, RegExp, Promise, Uint8Array, ArrayBuffer, TextEncoder, TextDecoder, Blob, crypto,
      setTimeout: (f, ms) => { const t = setTimeout(f, ms); timers.push(t); return t; }, clearTimeout,
      URL: { createObjectURL: () => 'blob:x' },
      document: { getElementById: (id) => (els[id] = els[id] || fake()), createElement: fake, createTextNode: (t) => ({ textContent: t }), querySelectorAll: () => [] },
      gifos: { db, meet, ai: { stt: ai }, file: { save: () => Promise.resolve() } },
    };
    box.window = box; box.globalThis = box;
    vm.createContext(box);
    vm.runInContext(fs.readFileSync(path.join(APP, 'transcriber.js'), 'utf8'), box, { filename: 'transcriber.js' });
    return box;
  }
  const until = async (f, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = f(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } return null; };
  const plainIn = (rows) => rows.some((r) => Buffer.from(r.data).toString('latin1').indexOf('SPEECH-') >= 0);
  const said = (rec) => rec.lines.filter((l) => l.text);
  return (async () => {
    // 1. The model host refuses (a 429 with no CORS header): every write-down fails.
    let down = true, sttCalls = 0;
    const stt = (req) => { sttCalls++; if (down) return Promise.reject(new Error(MODEL_DOWN)); return Promise.resolve({ text: 'Heard ' + new TextDecoder().decode(req.bytes), language: req.language === 'auto' ? 'en' : req.language, raw: { silent: false } }); };
    const A = makeBox(stt);
    const T = A.MeetingTranscriber;
    T.record({ link: 'https://gifos.app/run.html#room=r1', room: 'r1', tok: 't1', host: 'Hana' });
    const pend = await until(() => T.last, 20000);
    check('with the model unreachable the meeting is PENDING, not "ready" with empty lines', !!pend && pend.status === 'pending' && said(pend).length === 0, JSON.stringify(pend && { status: pend.status, audio: pend.audio, lines: pend.lines.length }));
    if (!pend) return;
    const id = pend.id;
    const held = () => Array.from((stores.held || new Map()).values()).filter((r) => r.meeting === id);
    check('the audio is NOT deleted: all 5 clips are held on this device', pend.audio && pend.audio.deleted === false && pend.audio.held === 5 && held().length === 5, JSON.stringify(pend.audio) + ' held ' + held().length);
    check('the held audio is encrypted (no clip bytes in the clear) with a key of its own', held().length && !plainIn(held()) && stores.heldkeys && stores.heldkeys.has(id));
    check('a failing model is not hammered (at most 2 tries per attempt, not one per clip)', sttCalls <= 2, 'stt calls ' + sttCalls);
    check('a retry is scheduled, and the host is told "Transcript pending ... will retry"', !!T.timers[id] && pend.pending && pend.pending.next > Date.now() && /Transcript pending/.test(T.log[T.log.length - 1].text) && /will retry/i.test(T.log[T.log.length - 1].text), T.log[T.log.length - 1].text);
    // 2. A restarted app (same device) picks the pending meeting up.
    const B = makeBox(stt);
    const resumed = await until(() => B.MeetingTranscriber.timers[id], 3000);
    check('after a restart the app schedules the pending meeting again', !!resumed);
    Object.keys(B.MeetingTranscriber.timers).forEach((k) => clearTimeout(B.MeetingTranscriber.timers[k]));
    // 3. A second failing retry backs off further.
    const before = pend.pending.next - Date.now();
    const p2 = await T.retry(id);
    check('a failed retry keeps the audio and waits longer', p2 && p2.status === 'pending' && held().length === 5 && p2.pending.tries === 2 && (p2.pending.next - Date.now()) > before, JSON.stringify(p2 && p2.pending));
    // 4. The model arrives: the retry writes every clip; only then is the audio gone.
    down = false;
    const done = await T.retry(id);
    check('once the model is here the retry writes every clip (5 lines, none empty)', done && done.status === 'done' && said(done).length === 5 && done.lines.every((l) => l.text && !l.error), JSON.stringify(done && done.lines));
    check('then the audio is deleted and checked: no held clip, no key, nothing in the app', done && done.audio.deleted === true && done.audio.app === 0 && held().length === 0 && !stores.heldkeys.has(id) && T.audioHeld === 0, JSON.stringify(done && done.audio));
    check('the host sees "Transcript ready"', /Transcript ready: 5 lines/.test(T.log[T.log.length - 1].text), T.log[T.log.length - 1].text);
    check('a finished meeting has no retry left', !T.timers[id]);
    // 5. One clip that never gives words: its own tries, then the captions stand in and its audio goes.
    stores.meetings.clear();
    const C = makeBox((req) => { const t = new TextDecoder().decode(req.bytes); return Promise.resolve(/Diego/.test(t) ? { text: '', raw: { silent: false } } : { text: 'Heard ' + t, language: 'en', raw: {} }); });
    const TC = C.MeetingTranscriber;
    TC.record({ link: 'https://gifos.app/run.html#room=r2', room: 'r2', tok: 't1', host: 'Hana' });
    let c = await until(() => TC.last, 20000);
    check('a clip with speech but no words stays held while the rest is written', c && c.status === 'pending' && said(c).length === 4 && c.pending.clips === 1, JSON.stringify(c && c.pending));
    for (let i = 0; i < 4 && c && c.status === 'pending'; i++) c = await TC.retry(c.id);
    const heldC = Array.from(stores.held.values()).filter((r) => c && r.meeting === c.id);
    check('after its own tries it stands in from the captions, and all audio is deleted', c && c.status === 'done' && said(c).length === 4 && c.lines.some((l) => l.by === 'Diego' && l.error) && c.audio.deleted === true && heldC.length === 0, JSON.stringify(c && { status: c.status, audio: c.audio, lines: c.lines.length }));
    Object.keys(TC.timers).concat(Object.keys(T.timers)).forEach((k) => { clearTimeout(TC.timers[k]); clearTimeout(T.timers[k]); });
    timers.forEach((t) => clearTimeout(t));
  })();
}

function stageCase() {
  const src = fs.readFileSync(path.join(APP, 'stage.js'), 'utf8');
  check('stage.js reaches no network and loads after the app', !/\bfetch\s*\(/.test(src) && !/WebSocket/.test(src) && html.indexOf('stage.js') > html.indexOf('app.js'));
  check('the page has the Play videos on the Stage box', /id="stagebox"/.test(html) && /id="stage-files"[^>]*type="file"[^>]*multiple/.test(html.replace(/accept="video\/\*" /, '')));
  const calls = [];
  let subs = null;
  let failNext = '';
  const els = {};
  const elFor = (id) => els[id] || (els[id] = { id, hidden: false, disabled: false, value: '', checked: true, textContent: '', dataset: {}, files: [], innerHTML: '', appendChild() {}, onclick: null, onchange: null });
  const sb = {
    console, Promise, Math, Date, JSON, Array, String, Number, Object, Error, RegExp,
    setInterval() { return 0; },
    document: { getElementById: elFor, createElement: () => ({ dataset: {} }) },
    gifos: { meet: {
      rebroadcast(id, f, o) { calls.push(['rb', id, f.name, o.at]); if (failNext) { const m = failNext; failNext = ''; return Promise.reject(new Error(m)); } return Promise.resolve({ ok: true, dur: 100 }); },
      stopRebroadcast(id) { calls.push(['stop', id]); return Promise.resolve({ ok: true }); },
      onRebroadcast(cb) { subs = cb; }
    } },
    MeetingBot: { status: () => ({ phase: 'run', meetings: [{ id: 'mt_1', link: 'x' }] }) }
  };
  sb.window = sb;
  vm.runInNewContext(src, sb);
  const MB = sb.MeetingBot;
  const f = (name) => ({ name, size: 10 });
  const tick = () => new Promise((r) => setTimeout(r, 5));
  return MB.playlist('mt_1', [f('a.webm'), f('b.webm')], { loop: true }).then((st) => {
    check('playlist starts the first file on that meeting', calls[0][0] === 'rb' && calls[0][1] === 'mt_1' && calls[0][2] === 'a.webm' && st.on && st.index === 0, JSON.stringify(calls));
    subs({ meetingId: 'mt_1', state: 'ended', pos: 100, dur: 100 });
    return tick();
  }).then(() => {
    check('a real end plays the next file', calls[1][2] === 'b.webm' && MB.stage().index === 1, JSON.stringify(calls));
    subs({ meetingId: 'mt_1', state: 'stopped', why: 'reload', pos: 42.5 });
    return tick();
  }).then(() => {
    check('after a page reload the same film goes on at its second', calls[2][2] === 'b.webm' && calls[2][3] === 42.5, JSON.stringify(calls[2]));
    failNext = 'unplayable: That video can’t be played here.';
    subs({ meetingId: 'mt_1', state: 'ended', pos: 100, dur: 100 });
    return tick();
  }).then(() => {
    check('after the last file the list loops; an unplayable file is skipped', calls[3][2] === 'a.webm' && calls[4][2] === 'b.webm' && MB.stage().on, JSON.stringify(calls.slice(3)));
    subs({ meetingId: 'mt_1', state: 'stopped', why: 'host', pos: 3 });
    return tick();
  }).then(() => {
    const n = calls.length;
    check('a person pressing Stop on the meeting page stops the list', !MB.stage().on && calls.length === n);
    failNext = 'not-host: Only the host can rebroadcast.';
    return MB.playlist('mt_1', [f('a.webm')], {}).then(() => false, (e) => /not-host/.test(e.message));
  }).then((rej) => {
    check('not the host: the list does not start and says why', rej && !MB.stage().on && /host/.test(MB.stage().error));
    check('status() reports the stage', MB.status().stage && MB.status().stage.count === 1);
  });
}

function joinFailCase() {
  return runningBot({ failWork: true }).then(function (b) {
    return b.started.then(b.ticks).then(function () {
      const st = b.Bot.status();
      check('failed work join: 3 tries, then listed as failed', b.tries() === 3 && st.failedJoins.length === 1 && st.failedJoins[0] === 'roomcode', JSON.stringify([b.tries(), st.failedJoins]));
      check('failed work join: the reason is shown plainly', /Couldn't join roomcode/.test(st.warning) && /did not start/.test(st.warning), st.warning);
    });
  });
}
function stepDownCase() {
  const DUP_WORDS = /already running/;
  const stepsDown = function (name, fields) {
    return runningBot({}).then(function (b) {
      return b.started.then(function () {
        check(name + ': the bot was running', b.Bot.status().phase === 'run');
        const inMeetings = b.joined.slice(1);
        b.beat(fields);
        const st = b.Bot.status();
        check(name + ': it goes idle and warns', st.phase === 'idle' && !st.connected && DUP_WORDS.test(st.warning), JSON.stringify([st.phase, st.warning]));
        check(name + ': it leaves every meeting', inMeetings.every(function (id) { return b.left.indexOf(id) >= 0; }), JSON.stringify([inMeetings, b.left]));
      });
    });
  };
  return stepsDown('older beat', { since: 1000 }).then(function () {
    return stepsDown('beat without since', {});
  }).then(function () {
    return runningBot({}).then(function (b) {
      return b.started.then(function () {
        b.beat({ since: Date.now() + 3600000 });
        const st = b.Bot.status();
        check('newer beat: the older bot keeps running and warns', st.phase === 'run' && DUP_WORDS.test(st.warning), JSON.stringify([st.phase, st.warning]));
      });
    });
  }).then(function () {
    return runningBot({ override: true }).then(function (b) {
      return b.started.then(function () {
        b.beat({ since: 1000 });
        check('override: an older beat does not stop the bot', b.Bot.status().phase === 'run');
      });
    });
  }).then(function () {
    const hold = {};
    return runningBot({ holdWorkJoin: hold }).then(function (b) {
      check('in-flight join: it is still held', typeof hold.release === 'function' && b.Bot.status().phase === 'run');
      b.beat({ since: 1000 });
      hold.release();
      // start() reports the step-down as the duplicate error.
      return b.started.catch(function (e) { check('in-flight join: start reports the duplicate', DUP_WORDS.test(e.message), e.message); }).then(b.ticks).then(function () {
        const late = b.joined[b.joined.length - 1];
        check('in-flight join: a join that lands after the step-down is left', b.Bot.status().phase === 'idle' && b.left.indexOf(late) >= 0, JSON.stringify([b.joined, b.left]));
      });
    });
  });
}

check('autoJoin uses bounded retry and shows a Retry state', /joinWithRetry/.test(app) && /join-retry/.test(app) && /id="join-failed"/.test(html));
(async function () {
  const noWait = () => Promise.resolve();
  let calls = 0;
  let r = await P.joinWithRetry(() => (++calls < 3 ? Promise.reject(new Error('Meeting session did not start.')) : Promise.resolve({ meetingId: 'm1' })), { sleep: noWait });
  check('join succeeds on the 3rd try', r.ok && r.attempts === 3 && r.session.meetingId === 'm1');
  calls = 0; const seen = [];
  r = await P.joinWithRetry(() => { calls++; return Promise.reject(new Error('Meeting session did not start.')); }, { sleep: noWait, onFail: (n, m, again) => seen.push([n, again]) });
  check('join gives up after 3 tries with the plain reason', !r.ok && calls === 3 && r.error === 'Meeting session did not start.' && JSON.stringify(seen) === '[[1,true],[2,true],[3,false]]');
  const waits = [];
  await P.joinWithRetry(() => Promise.reject(new Error('x')), { tries: 3, delays: [10, 20], sleep: (ms) => { waits.push(ms); return Promise.resolve(); } });
  check('retries back off by the delay list', JSON.stringify(waits) === '[10,20]');
  r = await P.joinWithRetry(() => { throw new Error('sync boom'); }, { tries: 1, sleep: noWait });
  check('a synchronous throw is a failed try, not a crash', !r.ok && r.error === 'sync boom');
})().then(function () {
P.derive('harbor-maple', suggestion.password).then(function (a) {
  return P.derive('harbor-maple', suggestion.password).then(function (b) {
    return P.derive('harbor-maple', suggestion.password + 'x').then(function (c) {
      check('KDF room is stable and 32 hex chars', a.room === b.room && /^[a-f0-9]{32}$/.test(a.room), a.room);
      check('KDF password is stable and not the room', a.password === b.password && a.password !== a.room && /^[a-f0-9]{32}$/.test(a.password));
      check('a different password derives a different room', c.room !== a.room);
      return voiceUnits().then(appCase).then(stepDownCase).then(joinFailCase).then(stageCase).then(keepCase).then(pwBootCase).then(hostedCase).then(function () {
        console.log(failures ? ('\n' + failures + ' FAILURE(S)') : '\nALL PASS');
        process.exit(failures ? 1 : 0);
      });
    });
  });
});
}).catch(function (e) {
  console.error(e);
  process.exit(1);
});

// THE HOST'S BOT ACROSS A PASSWORD CHANGE (transcriber.js). A deterministic replay of the session the OS gives the app:
// the bot records, a password change sends its seat to the door (hostOrder: inRoom false), the host's page wakes it
// again with the new password and the same order, and the bot joins again with that password and the claim, keeping the
// clips it had. Only an order it SEES withdrawn ends the job. Fake clock: every wait is a turn of the event loop.
function pwBootCase() {
  const fake = (variant) => {
    const ev = { joins: [], leaves: [], wake: null, seq: 0 };
    const state = { inRoom: true, on: true, tok: 'hr_1', clips: 0 };
    const dbs = {};
    const els = {};
    const elOf = (id) => els[id] || (els[id] = { id, value: '', checked: false, disabled: false, textContent: '', innerHTML: '', style: {}, children: [], appendChild() {}, addEventListener() {}, querySelector() { return null; } });
    let now = 1000;
    const sb = {
      console, Math, Object, Array, JSON, String, Number, Boolean, Error, RegExp, Promise, Uint8Array, ArrayBuffer, TextEncoder, TextDecoder, Blob, crypto,
      Date: Object.assign(function () { return new Date(now); }, { now: () => now }),
      setTimeout: (f, ms) => { now += ms || 0; setImmediate(f); return 1; }, clearTimeout() {},
      document: { getElementById: elOf, createElement: () => elOf('x' + Math.random()), body: elOf('body') },
      gifos: {
        db: (name) => {   // in memory, one Map per collection (the held-audio store included)
          const m = dbs[name] = dbs[name] || new Map();
          return { put: (v) => { m.set(v.id, structuredClone(v)); return Promise.resolve(v); }, get: (id) => Promise.resolve(m.has(id) ? structuredClone(m.get(id)) : null),
            getAll: () => Promise.resolve(Array.from(m.values()).map((v) => structuredClone(v))), delete: (id) => { m.delete(id); return Promise.resolve(true); }, subscribe() { return function () {}; } };
        },
        ai: { stt: () => Promise.resolve({ text: 'hello there', language: 'en' }) },
        meet: {
          hostBot: () => Promise.resolve({ on: true, name: 'Meeting Bot' }),
          onHostWake: (cb) => { ev.wake = cb; },
          onTranscriptLine() {},
          join: (link, pw, name, o) => { ev.joins.push({ pw, claim: o && o.hb && o.hb.claim }); state.inRoom = true; return Promise.resolve({ meetingId: 'mt_' + (++ev.seq) }); },
          leave: (id) => { ev.leaves.push(id); return Promise.resolve({ ok: true }); },
          transcribe: () => Promise.resolve({}), speakers: () => Promise.resolve({ on: true, held: 0 }), shots: () => Promise.resolve({ shots: [] }),
          speakerClips: () => { const c = []; if (state.inRoom && state.clips < 40) { state.clips++; c.push({ id: 'k_ada', name: 'Ada', lang: 'en', at: now, end: now + 1000, bytes: new Uint8Array(4), mime: 'audio/webm' }); } return Promise.resolve({ clips: c, held: 0 }); },
          hostOrder: () => Promise.resolve(variant === 'old' ? (state.inRoom && state.on ? { on: true, tok: state.tok, hostHere: true, people: 1 } : { on: false })
            : !state.inRoom ? { on: false, tok: '', inRoom: false } : state.on ? { on: true, inRoom: true, tok: state.tok, hostHere: true, people: 1 } : { on: false, inRoom: true, tok: state.tok })
        }
      }
    };
    sb.window = sb; sb.globalThis = sb;
    vm.createContext(sb);
    vm.runInContext(tr, sb, { filename: 'transcriber.js' });
    return { sb, ev, state, T: sb.MeetingTranscriber, tick: (n) => new Promise((r) => { let k = 0; const go = () => (++k >= n ? r() : setImmediate(go)); go(); }) };
  };
  const run = (variant) => {
    const f = fake(variant);
    f.ev.wake({ link: 'https://x/run.html#room=r&v=v', password: '', tok: 'hr_1', claim: 'c1', host: 'Hana', room: 'r' });
    return f.tick(200).then(() => {
      f.state.inRoom = false;   // pw-boot: the seat is at the door, the old password no longer opens it
      return f.tick(30);
    }).then(() => {
      f.ev.wake({ link: 'https://x/run.html#room=r&v=v', password: 'pw1', tok: 'hr_1', claim: 'c1', host: 'Hana', room: 'r' });
      return f.tick(400);
    }).then(() => {
      const mid = { phase: (f.T.active.r || {}).phase, clips: ((f.T.active.r || {}).clips || []).length, last: f.T.last && f.T.last.why, log: f.T.log.map((x) => x.text) };
      f.state.on = false;   // the host stops the recording: seen withdrawn
      return f.tick(2000).then(() => ({ f, mid }));
    });
  };
  return run('new').then(({ f, mid }) => {
    check('pw-boot: the bot is still recording the same job after the password change', mid.phase === 'recording' && !mid.last, JSON.stringify(mid).slice(0, 200));
    check('pw-boot: it joined again with the new password and the summon claim', f.ev.joins.length === 2 && f.ev.joins[1].pw === 'pw1' && f.ev.joins[1].claim === 'c1', JSON.stringify(f.ev.joins));
    check('pw-boot: the old seat was let go', f.ev.leaves.indexOf('mt_1') >= 0, JSON.stringify(f.ev.leaves));
    const L = f.T.last;
    check('pw-boot: the order seen withdrawn ends it, with clips from before and after', !!L && /host stopped/.test(L.why) && L.lines.length >= 3, JSON.stringify(L && { why: L.why, lines: L.lines.length }));
    return run('old');
  }).then(({ f, mid }) => {
    check('pw-boot (a GifOS without the three answers): absence still ends the job, as before', /host stopped/.test(mid.last || '') || (mid.phase === 'ending' && mid.log.some((t) => /The host stopped the recording/.test(t))), JSON.stringify(mid).slice(0, 300));
  });
}

// HOSTED: the setup choice (On this device / Hosted), the download zip carries transcript.json, and a hosted result zip
// (the same zip, from a copy of this app on a GifOS server, plus job.json) is filed as a meeting kept here, then deleted
// on the server. transcriber.js runs in a vm with an in-memory gifos.db and a stand-in page.
function hostedCase() {
  check('setup offers On this device, a Hosted choice hidden until the OS says a hosted bot plan or pass is held, and Look for results', /id="hb-where-local"[^>]*> On this device/.test(html) && /<label id="hb-where-hosted-row" hidden><input[^>]*id="hb-where-hosted"[^>]*> Hosted \(on a GifOS server\)/.test(html) && /id="hb-look"[^>]*>Look for results/.test(html));
  const els = {};
  const el = (id) => els[id] || (els[id] = { id, value: '', checked: false, disabled: false, hidden: false, textContent: '', title: '', parentNode: { title: '' }, dataset: {}, style: {}, children: [], on: {}, addEventListener(t, f) { this.on[t] = f; }, appendChild(c) { this.children.push(c); return c; }, removeChild() {}, get firstChild() { return null; } });
  const dbs = {};
  const db = (name) => dbs[name] || (dbs[name] = { rows: new Map(), subs: [], put(r) { this.rows.set(r.id, r); this.subs.forEach((f) => f([...this.rows.values()])); return Promise.resolve(); }, get(id) { return Promise.resolve(this.rows.get(id) || null); }, getAll() { return Promise.resolve([...this.rows.values()]); }, delete(id) { this.rows.delete(id); return Promise.resolve(); }, subscribe(f) { this.subs.push(f); f([...this.rows.values()]); } });
  const hostBotCalls = [], done = [];
  let results = [], held = false, first = 'local';
  const gifos = { db, meet: {
    hostBot: (o) => { if (o) hostBotCalls.push(o); return Promise.resolve(o ? { on: o.on, name: o.name, where: o.where || 'local', hosted: held } : { on: true, name: 'Ada notes', where: first, hosted: held }); },
    onHostWake() {}, onTranscriptLine() {},
    hostedResults: (o) => Promise.resolve(results.splice(0)), hostedDone: (it) => { done.push(it); return Promise.resolve(true); },
  }, file: { save() {} } };
  const ctx = { window: {}, document: { getElementById: el, createElement: (t) => el('new-' + Math.random()) }, gifos, URL: { createObjectURL: () => 'blob:x' }, Blob, Response, TextEncoder, TextDecoder, DecompressionStream: globalThis.DecompressionStream, setTimeout, clearTimeout, Promise, Uint8Array, Uint32Array, DataView, ArrayBuffer, Date, JSON, Math, String, Object, Array };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(tr, ctx);
  const T = ctx.MeetingTranscriber;
  // the Hosted choice follows the OS's hosted answer (a credential carrying agentHost held here)
  return new Promise((r) => setTimeout(r, 20)).then(() => {
    check('no hosted bot plan or pass here (hosted: false) and set to this device: the Hosted choice is hidden', els['hb-where-hosted-row'].hidden === true && els['hb-where-hosted'].checked === false, els['hb-where-hosted-row'].hidden);
    held = true;
    return els['hb-where-local'].on.change();   // switched on: saved through the OS, whose answer now says hosted: true
  }).then(() => {
    check('a hosted bot plan or pass held here (hosted: true): the Hosted choice shows', els['hb-where-hosted-row'].hidden === false);
    held = false; first = 'hosted';
    vm.runInContext(tr, ctx);
    return new Promise((r) => setTimeout(r, 20));
  }).then(() => {
    check('a hosted setup paints Hosted, its note and Look for results (a device already set to Hosted keeps seeing its choice)', els['hb-where-hosted'].checked === true && els['hb-where-hosted-row'].hidden === false && els['hb-hosted-note'].hidden === false && els['hb-look'].hidden === false);
    els['hb-on'].checked = true; els['hb-where-local'].checked = false; els['hb-where-hosted'].checked = true;
    return els['hb-where-hosted'].on.change();
  }).then(() => {
    check('choosing Hosted saves where: hosted through the OS', hostBotCalls.some((c) => c.on === true && c.where === 'hosted'));
    // a meeting kept here, as the hosted bot's copy of this app writes it
    const rec = { id: 'm1', room: 'r', host: 'Ada', bot: 'Ada notes', orderBy: 'Ada', started: 1765100000000, ended: 1765100600000, speakers: [{ id: 'p1', name: 'Bob', lang: 'de' }], lines: [{ at: 1765100001000, end: 1765100003000, byId: 'p1', by: 'Bob', lang: 'de', text: 'Guten Morgen' }], shots: [{ id: 'm1_s0', at: 1765100002000, name: 'Bob', w: 2, h: 2, mime: 'image/jpeg' }], audio: { deleted: true } };
    return db('shots').put({ id: 'm1_s0', meeting: 'm1', mime: 'image/jpeg', bytes: new Uint8Array([255, 216, 1, 2, 3]) }).then(() => T.build(rec));
  }).then((blob) => blob.arrayBuffer()).then((ab) => {
    const zip = new Uint8Array(ab);
    return T.unzip(zip).then((files) => {
      check('the download zip carries transcript.json with where each picture is', !!files['transcript.json'] && JSON.parse(new TextDecoder().decode(files['transcript.json'])).shotFiles.m1_s0 === Object.keys(files).find((n) => /^shots\//.test(n)));
      db('meetings').rows.clear(); db('shots').rows.clear();
      results = [{ box: 'hb1', job: 'J0b_abcdefghijklmnopqr', subId: 'I-ADDON0001', bytes: zip }];
      els['hb-look'].on.click();
      return new Promise((r) => setTimeout(r, 50));
    });
  }).then(() => {
    const m = db('meetings').rows.get('hJ0b_abcdefghijklmnopqr');
    check('Look for results files the hosted transcript as a meeting kept here', !!m && m.lines[0].text === 'Guten Morgen' && m.speakers[0].lang === 'de' && m.hosted.box === 'hb1', m && JSON.stringify(m).slice(0, 200));
    const sh = m && db('shots').rows.get(m.shots[0].id);
    check('its picture is filed with it', !!sh && sh.bytes.length === 5 && sh.meeting === m.id);
    check('then it is deleted on the server (hostedDone with that result)', done.length === 1 && done[0].job === 'J0b_abcdefghijklmnopqr');
    results = [{ box: 'hb1', job: 'J1b_abcdefghijklmnopqr', subId: 'I-ADDON0001', bytes: new Uint8Array([1, 2, 3]) }];
    return T.lookHosted(true);
  }).then((n) => {
    check('a result that is not a transcript is not filed and not deleted', n === 0 && done.length === 1 && !db('meetings').rows.has('hJ1b_abcdefghijklmnopqr'));
    check('a hosted bot keeps recording after the host leaves (host-gone rule skipped when hosted)', /hostGoneAt && !job\.hosted/.test(tr) && /hosted: w\.hosted === true/.test(tr));
  });
}
