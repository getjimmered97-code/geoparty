/* Geoparty — a party trivia game that runs like a Jackbox game.
   - The TV computer (#tv) is the game server. It holds the games and the state, and shows
     the lobby, board, clues, answers and leaderboard.
   - The host's phone (#host) is a remote. It pairs with the TV using the room code + a 4-digit
     host PIN, and sends commands.
   - Players' phones (#join → #play) show their score, rank and buzzer.
   Devices talk through a free Firebase Realtime Database (set up once: see README and firebase-config.js).
   Buzzes are ranked by each player's own reaction time, measured on their phone from the
   moment their buzzer visibly unlocked to the moment they pressed it. */
(() => {
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = n => (n < 0 ? '−$' : '$') + Math.abs(n).toLocaleString();
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const clone = o => JSON.parse(JSON.stringify(o));
const ord = n => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};
const roomCode = () => String(Math.floor(Math.random() * 10000)).padStart(4, '0');   // 4-digit room code players type
const newPin = () => String(Math.floor(Math.random() * 1000000)).padStart(6, '0');  // 6-digit host PIN, so it never looks like a room code
const cleanCode = s => String(s || '').replace(/\D/g, '').slice(0, 4);
const cleanPin = s => String(s || '').replace(/\D/g, '').slice(0, 6);
const base = () => location.origin + location.pathname;
const params = () => new URLSearchParams(location.search);
const VIEWS = ['home', 'tv', 'join', 'play', 'host', 'games', 'edit'];
const BUZZ_SETTLE_MS = 1500;   // the TV waits this long after the first buzz for slower phones
const EARLY_PENALTY_MS = 250;  // pressing before unlock also delays your buzzer this much
const EARLY_POINTS = 100;      // and costs this many points, every press
const MAX_CATS = 100;          // categories per game: as many as you like (this is just a safety net against typos)
const clampCats = v => Math.max(1, Math.min(MAX_CATS, Math.round(+v) || 1));
const REVEAL_MS = 4500;        // how long the answer shows on the TV before the leaderboard pops up
const qr = text => { try { if (!window.qrcode) return ''; const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({cellSize: 4, margin: 0, scalable: true}); } catch (e) { return ''; } };
const setHTML = (el, h) => { if (el.__h !== h) { el.__h = h; el.innerHTML = h; } };   // skip identical re-renders (keeps animations calm)

const SAMPLE = {cats: [
  {name: 'Winter Holidays', clues: [
    {v: 200, q: "This reindeer with a glowing nose leads Santa's sleigh", a: 'Who is Rudolph?'},
    {v: 400, q: 'Hanukkah lasts this many nights', a: 'What is eight?'},
    {v: 600, q: 'In the carol, this is what my true love gave to me on the first day of Christmas', a: 'What is a partridge in a pear tree?'},
    {v: 800, q: 'This green Dr. Seuss character tried to steal Christmas', a: 'Who is the Grinch?'},
    {v: 1000, q: 'Kwanzaa begins on this date', a: 'What is December 26?'}]},
  {name: 'Animal Kingdom', clues: [
    {v: 200, q: 'This is the largest animal that has ever lived', a: 'What is the blue whale?'},
    {v: 400, q: 'A group of these birds is called a parliament', a: 'What are owls?'},
    {v: 600, q: 'This flightless bird is the fastest runner on two legs', a: 'What is the ostrich?'},
    {v: 800, q: 'An octopus has this many hearts', a: 'What is three?'},
    {v: 1000, q: 'This Australian mammal lays eggs and has a duck-like bill', a: 'What is the platypus?'}]},
  {name: 'Kitchen Table', clues: [
    {v: 200, q: 'Guacamole is made mostly from this fruit', a: 'What is the avocado?'},
    {v: 400, q: 'Sushi rice is seasoned with this kind of vinegar', a: 'What is rice vinegar?'},
    {v: 600, q: "This Italian phrase meaning 'to the tooth' describes perfectly cooked pasta", a: 'What is al dente?'},
    {v: 800, q: 'The spice saffron comes from this flower', a: 'What is the crocus?'},
    {v: 1000, q: "This scale measures a pepper's heat", a: 'What is the Scoville scale?'}]},
  {name: 'Science Lab', clues: [
    {v: 200, q: 'This planet is known as the Red Planet', a: 'What is Mars?'},
    {v: 400, q: 'H2O is the chemical formula for this', a: 'What is water?'},
    {v: 600, q: "This gas makes up most of Earth's atmosphere", a: 'What is nitrogen?'},
    {v: 800, q: 'This is the hardest natural substance on Earth', a: 'What is diamond?'},
    {v: 1000, q: 'Light from the Sun takes about this many minutes to reach Earth', a: 'What is eight?'}]},
  {name: 'Around the World', clues: [
    {v: 200, q: 'This is the largest ocean on Earth', a: 'What is the Pacific?'},
    {v: 400, q: 'Machu Picchu is in this country', a: 'What is Peru?'},
    {v: 600, q: 'This river flows north through Egypt into the Mediterranean', a: 'What is the Nile?'},
    {v: 800, q: 'This country has the most people in the world', a: 'What is India?'},
    {v: 1000, q: 'This is the smallest country in the world by area', a: 'What is Vatican City?'}]}
]};
const defSt = () => ({phase: 'lobby', cur: null, clueId: '', used: [], open: false, round: '', locked: [], scores: {}, reveal: null, winner: null, revealAt: 0, showKey: true, early: {}});

let view = 'home';
let tabRole = null;   // 'tv' | 'player' | 'host' — one role per browser tab
const net = t => { $('#net').textContent = t || ''; };

/* ========================================================== GAMES LIBRARY */
// Every game is saved in this browser: [{id, name, updated, board}]. One is "active" (the one the host plays).
const blankBoard = (n = 5, m = 5) => ({cats: Array.from({length: n}, () => ({name: '', clues: Array.from({length: m}, (_, r) => ({v: (r + 1) * 200, q: '', a: ''}))}))});
const GS = {list: LS.get('fj.games', null), active: LS.get('fj.activeGame', null), editing: LS.get('fj.editing', null), confirm: {}};
if (!Array.isArray(GS.list) || !GS.list.length) {
  const old = LS.get('fj.board', null);   // board saved by the earlier one-game version
  GS.list = [{id: newId(), name: old ? 'My game' : 'Sample game', updated: Date.now(), board: old || clone(SAMPLE)}];
}
const gameById = id => GS.list.find(g => g.id === id);
if (!gameById(GS.active)) GS.active = GS.list[0].id;
const activeGame = () => gameById(GS.active) || GS.list[0];
const saveGames = () => { LS.set('fj.games', GS.list); LS.set('fj.activeGame', GS.active); LS.set('fj.editing', GS.editing); };
saveGames();
const countClues = b => b.cats.reduce((n, c) => n + c.clues.filter(cl => cl.q).length, 0);

// Text format: "# Category" lines, then "clue | answer" or "value | clue | answer" per line.
function parseText(t) {
  const cats = [], warn = [];
  let cur = null;
  for (const raw of String(t).split(/\r?\n/)) {
    const line = raw.trim(); if (!line) continue;
    if (line.startsWith('#')) { cur = {name: line.replace(/^#+\s*/, ''), clues: []}; cats.push(cur); continue; }
    if (!cur) { cur = {name: 'Category ' + (cats.length + 1), clues: []}; cats.push(cur); }
    let parts = line.split('|').map(x => x.trim()), v = null;
    if (parts.length >= 3 && /^\$?\d+$/.test(parts[0])) { v = +parts[0].replace('$', ''); parts = parts.slice(1); }
    cur.clues.push({v: v ?? (cur.clues.length + 1) * 200, q: parts[0] || '', a: parts.slice(1).join(' / ')});
  }
  if (cats.length > MAX_CATS) warn.push(`Only the first ${MAX_CATS} categories are kept (you have ${cats.length}).`);
  cats.slice(0, MAX_CATS).forEach(c => { if (c.clues.length > 6) warn.push(`"${c.name}" has ${c.clues.length} clues; only the first 6 are kept.`); });
  const board = {cats: cats.slice(0, MAX_CATS).map(c => ({name: c.name, clues: c.clues.slice(0, 6)}))};
  const noAns = board.cats.reduce((n, c) => n + c.clues.filter(cl => cl.q && !cl.a).length, 0);
  if (noAns) warn.push(`${noAns} clue${noAns > 1 ? 's have' : ' has'} no answer yet (add "| answer" to the line).`);
  return {board, warn};
}
const toText = b => b.cats.map(c => '# ' + c.name + '\n' + c.clues.map(cl => `${cl.v} | ${String(cl.q).replace(/\|/g, '/')} | ${String(cl.a).replace(/\|/g, '/')}`).join('\n')).join('\n\n');
function previewText(t, el) {
  if (!t.trim()) { el.textContent = ''; return null; }
  const {board, warn} = parseText(t);
  el.innerHTML = `<b>${board.cats.length} categor${board.cats.length === 1 ? 'y' : 'ies'}, ${countClues(board)} clues.</b> ` + warn.map(w => `<span class="warn">${esc(w)}</span>`).join(' ');
  return board;
}



/* ================================================================ FIREBASE */
// Every device signs in to Firebase anonymously (no accounts) and talks through one realtime database.
// rooms/<code>/  meta (who the TV is) · secret (host PIN) · pub (what players see) · ctl (what the host remote sees)
//                players · online · buzz · early · remotes · cmds
const CFG = window.GEOPARTY_FIREBASE || null;
const configured = () => !!(CFG && CFG.apiKey && CFG.databaseURL && !/PASTE|YOUR_/i.test(CFG.apiKey + CFG.databaseURL));
const TS = () => firebase.database.ServerValue.TIMESTAMP;
const clean = o => JSON.parse(JSON.stringify(o));                        // Firebase refuses undefined values
const arr = x => Array.isArray(x) ? x.filter(v => v != null) : x && typeof x === 'object' ? Object.values(x) : [];   // Firebase drops empty arrays
let fbP = null, rdb = null, myUid = null, fbOnline = false, everOnline = false;
function fb() {
  if (fbP) return fbP;
  fbP = (async () => {
    if (!window.firebase) throw new Error('lib');
    if (!configured()) throw new Error('config');
    if (!firebase.apps.length) firebase.initializeApp(CFG);
    const cred = await firebase.auth().signInAnonymously();
    myUid = cred.user.uid;
    rdb = firebase.database();
    rdb.ref('.info/connected').on('value', s => { fbOnline = !!s.val(); if (fbOnline) everOnline = true; onConn(); });
    return rdb;
  })();
  fbP.catch(() => { fbP = null; });
  return fbP;
}
function fbErr(e) {
  const m = String((e && (e.code || e.message)) || e);
  if (m === 'lib') return "Couldn't load Firebase. Check the internet connection, then reload.";
  if (m === 'config') return 'Geoparty isn\'t connected to Firebase yet: fill in firebase-config.js (see the README).';
  if (/admin-restricted|operation-not-allowed/.test(m)) return 'Anonymous sign-in is turned off. In Firebase, go to Authentication → Sign-in method and enable Anonymous.';
  if (/unauthorized-domain|requests-from-referer/.test(m)) return "Firebase doesn't allow this website yet. In Firebase, add it under Authentication → Settings → Authorized domains.";
  if (/api-key|invalid-api-key/.test(m)) return 'The apiKey in firebase-config.js looks wrong. Copy it again from Firebase.';
  if (/PERMISSION_DENIED|permission/i.test(m)) return 'Firebase said "permission denied". Check that the database rules from the README are published.';
  if (/network/i.test(m)) return "Can't reach Firebase. Check the internet connection. Retrying…";
  return 'Firebase problem: ' + m;
}

/* ================================================================ TV SERVER */
const S = {
  room: null, pin: null, status: '', started: false, live: false, offs: [], online: {}, remoteCount: 0, lastPub: '', lastCtl: '', pubT: null,
  board: activeGame().board,
  game: LS.get('gp.game', null) || {st: defSt(), players: {}, buzz: {round: '', map: {}, first: 0}}
};
S.game.st = {...defSt(), ...S.game.st};
if (!S.game.buzz) S.game.buzz = {round: '', map: {}, first: 0};
const sSave = () => LS.set('gp.game', S.game);
const sOn = id => !!S.online[id];
const sClue = () => { const c = S.game.st.cur; return c ? S.board.cats[c.c]?.clues?.[c.r] : null; };
const sAnswer = () => sClue()?.a || '';
const sUsed = () => { const c = S.game.st.cur; return [...new Set([...(S.game.st.used || []), c.c + '-' + c.r])]; };
const sPlayers = () => Object.entries(S.game.players).map(([id, p]) => ({id, name: p.name, score: S.game.st.scores[id] || 0, on: sOn(id)}));
function sRanked() {
  const st = S.game.st, b = S.game.buzz;
  if (!st.round || b.round !== st.round) return [];
  return Object.entries(b.map).filter(([id]) => S.game.players[id])
    .map(([id, ms]) => ({id, ms, name: S.game.players[id].name, out: (st.locked || []).includes(id)}))
    .sort((a, b) => a.ms - b.ms);
}
const sSettled = () => { const b = S.game.buzz; return !!b.first && b.round === S.game.st.round && Date.now() - b.first >= BUZZ_SETTLE_MS; };
const sBoardLeft = () => S.board.cats.reduce((n, c, ci) => n + c.clues.filter((cl, ri) => cl.q && !(S.game.st.used || []).includes(ci + '-' + ri)).length, 0);
function sPub() {
  const st = S.game.st, cl = sClue();
  return {room: S.room, phase: st.phase, cur: cl ? {cat: S.board.cats[st.cur.c].name, v: cl.v} : null,
    open: st.open, round: st.round, clueId: st.clueId, locked: st.locked || [], winner: st.winner,
    players: sPlayers().map(({id, name, score}) => ({id, name, score}))};
}
function sCtl() {
  return {room: S.room, st: S.game.st, board: S.board, players: sPlayers(), buzz: sRanked(),
    settled: sSettled(), left: sBoardLeft(), games: GS.list.map(g => ({id: g.id, name: g.name})), active: GS.active, gameName: activeGame().name};
}
function broadcast() {
  if (view === 'tv') render();
  if (!S.live || S.pubT) return;
  S.pubT = setTimeout(() => {        // bundle bursts of changes into one write
    S.pubT = null;
    const base = 'rooms/' + S.room, p = JSON.stringify(sPub()), k = JSON.stringify(sCtl());
    if (p !== S.lastPub) { S.lastPub = p; rdb.ref(base + '/pub').set(JSON.parse(p)).catch(e => { S.status = fbErr(e); render(); }); }
    if (k !== S.lastCtl) { S.lastCtl = k; rdb.ref(base + '/ctl').set(JSON.parse(k)).catch(() => {}); }
  }, 30);
}
function sSet(patch) {
  const st = {...S.game.st, ...patch};
  if (st.round !== S.game.buzz.round) S.game.buzz = {round: st.round, map: {}, first: 0};
  S.game.st = st; sSave(); broadcast();
}
function serverStart() {
  if (tabRole && tabRole !== 'tv') return false;
  tabRole = 'tv';
  if (S.started) return true;
  S.started = true; S.status = 'Connecting to Firebase…'; render();
  fb().then(claimRoom).catch(e => {
    S.status = fbErr(e); render();
    if (String(e && e.message) !== 'config') setTimeout(() => { S.started = false; if (view === 'tv') render(); }, 5000);
  });
  return true;
}
async function claimRoom() {
  let room = LS.get('gp.room', null); if (!/^\d{4}$/.test(room || '')) room = roomCode();
  let pin = LS.get('gp.pin', null); if (!/^\d{6}$/.test(pin || '')) pin = newPin();
  const old = LS.get('gp.room', null);
  for (let i = 0; ; i++) {
    const meta = (await rdb.ref('rooms/' + room + '/meta').once('value')).val();
    if (meta && meta.tv === myUid) { await rdb.ref('rooms/' + room).update({'meta/at': TS(), 'secret/pin': pin}); break; }   // our own room, after a reload
    if (!meta || !(meta.at > Date.now() - 12 * 3600e3)) {   // free, or left over from an old game
      try { await rdb.ref('rooms/' + room).set({meta: {tv: myUid, at: TS()}, secret: {pin}}); break; } catch (e) { if (i > 6) throw e; }
    }
    if (i > 8) throw new Error('No free room code. Try again in a minute.');
    room = roomCode();
  }
  if (room !== old) { S.game.players = {}; sSave(); }   // a new room starts with no players
  S.room = room; S.pin = pin; LS.set('gp.room', room); LS.set('gp.pin', pin);
  const base = 'rooms/' + room;
  await Promise.all([rdb.ref(base + '/cmds').remove(), rdb.ref(base + '/early').remove()]);   // nothing stale from before a reload
  const on = (path, ev, fn) => { const r = rdb.ref(base + '/' + path); r.on(ev, fn, e => { S.status = fbErr(e); render(); }); S.offs.push(() => r.off()); };
  on('players', 'value', s => {
    const v = s.val() || {}, p = {};
    for (const [id, x] of Object.entries(v)) if (x && x.name) p[id] = {name: String(x.name).slice(0, 16)};
    const fresh = Object.keys(p).some(id => !S.game.players[id]);
    S.game.players = p; sSave(); if (fresh) sound('join'); broadcast();
  });
  on('online', 'value', s => { S.online = s.val() || {}; broadcast(); });
  on('remotes', 'value', s => {
    const n = Object.values(s.val() || {}).filter(r => r && r.on && String(r.pin) === S.pin).length;
    const more = n > S.remoteCount; S.remoteCount = n;
    if (more) { sound('join'); if (S.game.st.showKey) { sSet({showKey: false}); return; } }
    broadcast();
  });
  on('buzz', 'value', s => { for (const [pid, b] of Object.entries(s.val() || {})) recordBuzz(pid, b || {}); });
  on('early', 'child_added', s => { const e = s.val() || {}; s.ref.remove(); applyEarly(e.uid, e.clueId); });
  on('cmds', 'child_added', s => { const m = s.val() || {}; s.ref.remove(); sCmd(m); });
  S.live = true; S.status = ''; S.lastPub = S.lastCtl = ''; broadcast(); render();
}
setInterval(() => { if (S.live && S.room) rdb.ref('rooms/' + S.room + '/meta/at').set(TS()).catch(() => {}); }, 10 * 60e3);   // keep the room claimed
function recordBuzz(pid, b) {
  const st = S.game.st;
  // A buzz counts if it belongs to the current round, even if it lands after the host locked.
  if (!b.round || b.round !== st.round || st.phase !== 'clue' || (st.locked || []).includes(pid) || !S.game.players[pid]) return;
  if (S.game.buzz.round !== st.round) S.game.buzz = {round: st.round, map: {}, first: 0};
  if (pid in S.game.buzz.map) return;
  S.game.buzz.map[pid] = Math.max(0, Math.min(60000, Math.round(+b.ms || 0)));
  if (!S.game.buzz.first) {
    S.game.buzz.first = Date.now();
    const rd = st.round;
    setTimeout(() => { if (S.game.st.round === rd) { broadcast(); sound('buzz'); } }, BUZZ_SETTLE_MS + 30);
  }
  sSave(); broadcast();
}
function applyEarly(pid, clueId) {
  // Pressed before the unlock. Only counts if, on the TV, this clue is up and buzzers are still locked.
  const st = S.game.st;
  if (st.phase !== 'clue' || st.open || clueId !== st.clueId || !S.game.players[pid] || (st.locked || []).includes(pid)) return;
  sSet({scores: {...st.scores, [pid]: (st.scores[pid] || 0) - EARLY_POINTS}, early: {...(st.early || {}), [pid]: ((st.early || {})[pid] || 0) + 1}});
}
async function sNewRoom() {
  const old = S.room;
  S.offs.forEach(f => f()); S.offs = []; S.live = false; S.remoteCount = 0; S.online = {};
  LS.set('gp.room', null); LS.set('gp.pin', null);
  if (old) await rdb.ref('rooms/' + old).remove().catch(() => {});
  S.status = 'Opening a new room…'; render();
  try { await claimRoom(); sSet({showKey: true}); } catch (e) { S.status = fbErr(e); render(); }
}
function sCmd(m) {
  const st = S.game.st, v = +(sClue()?.v) || 0, id = String(m.id || '');
  const toBoard = {phase: 'board', cur: null, open: false, round: '', locked: [], reveal: null, winner: null};
  switch (m.c) {
    case 'start': sSet(toBoard); break;
    case 'pick': {
      const cl = S.board.cats[m.ci]?.clues?.[m.ri];
      if (st.phase !== 'board' || !cl || !cl.q || (st.used || []).includes(m.ci + '-' + m.ri)) return;
      sSet({phase: 'clue', cur: {c: m.ci, r: m.ri}, clueId: newId(), open: false, round: '', locked: [], reveal: null, winner: null, early: {}});
      break;
    }
    case 'toggle':
      if (st.phase !== 'clue') return;
      if (st.open) sSet({open: false}); else { sSet({open: true, round: st.round || newId()}); sound('open'); }
      break;
    case 'clearbuzz': if (st.phase === 'clue') sSet({open: false, round: ''}); break;
    case 'right':
      if (st.phase !== 'clue' || !S.game.players[id]) return;
      sSet({scores: {...st.scores, [id]: (st.scores[id] || 0) + v}, phase: 'reveal', open: false, reveal: sAnswer(), winner: id, used: sUsed(), revealAt: Date.now()});
      sound('right'); break;
    case 'wrong':
      if (st.phase !== 'clue' || !S.game.players[id]) return;
      sSet({scores: {...st.scores, [id]: (st.scores[id] || 0) - v}, locked: [...new Set([...(st.locked || []), id])]});
      sound('wrong'); break;
    case 'nobody':
      if (st.phase !== 'clue') return;
      sSet({phase: 'reveal', open: false, reveal: sAnswer(), winner: null, used: sUsed(), revealAt: Date.now()}); sound('none'); break;
    case 'board': sSet(toBoard); break;
    case 'scores': sSet({phase: 'scores', open: false}); break;
    case 'final': sSet({phase: 'final', cur: null, open: false, round: ''}); sound('right'); break;
    case 'again': sSet({...defSt(), showKey: false}); break;   // scores and board reset, players stay, back to the lobby
    case 'adj': if (S.game.players[id]) sSet({scores: {...st.scores, [id]: (st.scores[id] || 0) + (+m.d || 0)}}); break;
    case 'kick': {
      rdb.ref('rooms/' + S.room + '/players/' + id).remove().catch(() => {});
      const scores = {...st.scores}; delete scores[id];
      delete S.game.players[id]; sSet({scores}); break;
    }
    case 'use': useGame(m.id); break;
    case 'showkey': sSet({showKey: !!m.v}); break;
  }
}

/* ----- TV sounds (simple synth, no files) ----- */
let AC = null, muted = LS.get('gp.mute', false);
function sound(k) {
  if (muted || tabRole !== 'tv') return;
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    if (AC.state === 'suspended') AC.resume();
    const notes = {open: [[784, .09], [1047, .14]], buzz: [[196, .28, 'square']], right: [[523, .1], [659, .1], [784, .22]],
      wrong: [[233, .38, 'sawtooth']], none: [[392, .18], [311, .3]], join: [[880, .07], [1175, .09]]}[k];
    let t = AC.currentTime;
    for (const [f, d, type] of notes) {
      const o = AC.createOscillator(), g = AC.createGain();
      o.type = type || 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.22, t + .01); g.gain.exponentialRampToValueAtTime(.0001, t + d);
      o.connect(g).connect(AC.destination); o.start(t); o.stop(t + d + .02); t += d;
    }
  } catch (e) {}
}

/* ----- TV screens ----- */
function boardHTML(board, used, pick) {
  if (!board?.cats?.length) return '<div class="empty">This game has no clues yet.</div>';
  const n = board.cats.length, rows = Math.max(1, ...board.cats.map(c => c.clues?.length || 0)), u = new Set(used || []);
  let h = `<div class="${pick ? 'mini' : 'board'}" style="--n:${n};--r:${rows}">` + board.cats.map(c => `<div class="cat">${esc(c.name)}</div>`).join('');
  for (let r = 0; r < rows; r++) board.cats.forEach((c, ci) => {
    const cl = c.clues?.[r], k = ci + '-' + r, gone = u.has(k) || !cl || !cl.q;
    h += pick && !gone ? `<button class="cell" data-c="pick" data-ci="${ci}" data-ri="${r}" aria-label="${esc(c.name)} for ${esc(cl.v)}">${esc(cl.v)}</button>`
      : `<div class="cell${gone ? ' used' : ''}">${gone ? '' : (pick ? '' : '$') + esc(cl.v)}</div>`;
  });
  return h + '</div>';
}
function rankList(ps) {   // ties share a rank
  const sorted = [...ps].sort((a, b) => b.score - a.score);
  let last = null, rank = 0;
  return sorted.map((p, i) => { if (p.score !== last) { rank = i + 1; last = p.score; } return {...p, rank}; });
}
function leaderHTML(title) {
  const ps = rankList(sPlayers()), max = Math.max(1, ...ps.map(p => Math.abs(p.score)));
  return `<div class="leader"><h1>${esc(title)}</h1>` + (ps.length ? ps.slice(0, 10).map((p, i) =>
    `<div class="lrow${p.rank === 1 && p.score > 0 ? ' first' : ''}" style="--d:${i * 90}ms"><span class="lrank">${p.rank}</span><span class="lname">${esc(p.name)}</span><span class="lbar"><i class="${p.score < 0 ? 'neg' : ''}" style="width:${p.score ? Math.max(2, Math.abs(p.score) / max * 100) : 0}%"></i></span><b class="${p.score < 0 ? 'neg' : ''}">${money(p.score)}</b></div>`).join('')
    : '<p class="waiting" style="text-align:center">No players</p>') + '</div>';
}
function finalHTML() {
  const ps = rankList(sPlayers()), top = ps.filter(p => p.rank === 1);
  const champ = !ps.length ? '' : top.length > 1 ? `<div class="crown">It's a tie!</div><div class="champ">${top.map(p => esc(p.name)).join(' & ')}</div>`
    : `<div class="crown">Your Geoparty champion</div><div class="champ">${esc(top[0].name)}</div>`;
  return `<div class="leader final">${champ}<div class="champs">${ps.length ? money(top[0].score) : ''}</div>` +
    ps.slice(0, 8).map((p, i) => `<div class="lrow" style="--d:${600 + i * 90}ms"><span class="lrank">${p.rank}</span><span class="lname">${esc(p.name)}</span><span></span><b class="${p.score < 0 ? 'neg' : ''}">${money(p.score)}</b></div>`).join('') + '</div>';
}
function hostCardHTML() {
  const st = S.game.st;
  if (S.remoteCount && !st.showKey) return '<div class="hostcard ok">Host remote connected</div>';
  const url = base() + '?r=' + S.room + '&k=' + S.pin + '#host';
  return `<div class="hostcard"><div class="qr">${qr(url)}</div><div><div><b>Host:</b> scan this with your phone to get the controls.</div>
    <div>Or open the site, choose Host remote, and enter room <b>${esc(S.room)}</b> with host PIN <b>${esc(S.pin)}</b>.</div></div></div>`;
}
let revealTimer = null;
function renderTV() {
  const scr = $('#tvScreen');
  if (!serverStart()) { setHTML(scr, '<div class="narrow"><div class="empty">This tab is already a player or a host remote. Open the TV screen in its own tab.</div></div>'); return; }
  const st = S.game.st, ph = st.phase;
  let h = '';
  if (ph === 'lobby') {
    const ps = sPlayers();
    h = `<div class="lobby"><div class="lobbymain">
        <h1 class="logo">Geoparty</h1>
        <p class="lead">On your phone, go to</p>
        <div class="url">${esc(base().replace(/^https?:\/\//, '').replace(/\/$/, ''))}</div>
        <p class="lead">and enter the code</p>
        <div class="roomcode">${esc(S.room)}</div>
      </div><div class="lobbyside">
        <h2>Players${ps.length ? ' · ' + ps.length : ''}</h2>
        <div class="chips">${ps.length ? ps.map(p => `<span class="chip${p.on ? '' : ' off'}">${esc(p.name)}</span>`).join('') : '<p class="waiting">Waiting for players to join…</p>'}</div>
        ${hostCardHTML()}
        <p class="waiting">${S.remoteCount ? 'The host starts the game from their phone.' : 'Waiting for the host remote.'} Game: <b>${esc(activeGame().name)}</b></p>
      </div></div>`;
  } else if (ph === 'board') {
    h = `<div class="tvboard">${boardHTML(S.board, st.used, false)}</div>`;
  } else if ((ph === 'clue' || ph === 'reveal') && sClue() && !(ph === 'reveal' && Date.now() - st.revealAt >= REVEAL_MS)) {
    const cl = sClue(), cat = S.board.cats[st.cur.c];
    let extra = '';
    if (ph === 'reveal') {
      const w = S.game.players[st.winner];
      extra = `<p class="ans">${esc(st.reveal || '')}</p>` + (w ? `<p class="who">${esc(w.name)} +${money(+cl.v || 0)}</p>` : '<p class="who none">No one got it</p>');
      clearTimeout(revealTimer); revealTimer = setTimeout(render, REVEAL_MS - (Date.now() - st.revealAt) + 30);
    } else {
      const top = sSettled() ? sRanked().find(p => !p.out) : null;
      extra = top ? `<div class="buzzname">${esc(top.name)}</div>` : st.open ? '<div class="openlbl">BUZZERS OPEN</div>' : '';
    }
    h = `<div class="tvclue${ph === 'clue' && st.open ? ' open' : ''}"><div class="cm"><span>${esc(cat.name)}</span><b>$${esc(cl.v)}</b></div><p class="q">${esc(cl.q)}</p>${extra}</div>`;
  } else if (ph === 'reveal' || ph === 'scores') {
    h = leaderHTML('Leaderboard');
  } else if (ph === 'final') {
    h = finalHTML();
  } else h = `<div class="tvboard">${boardHTML(S.board, st.used, false)}</div>`;
  if (ph !== 'lobby' && (st.showKey || !S.remoteCount)) h += `<div class="tvkey">${hostCardHTML()}</div>`;
  if (S.status) h += `<div class="tvstatus">${esc(S.status)}</div>`;
  else if (S.started && !S.live) h += `<div class="tvstatus">Opening the room…</div>`;
  h += `<div class="tvbar"><span>Join at ${esc(base().replace(/^https?:\/\//, ''))} · code <b>${esc(S.room)}</b></span><span class="sp"></span>
    <button data-tv="key">${st.showKey ? 'Hide host code' : 'Show host code'}</button>
    <button data-tv="mute">${muted ? 'Sound: off' : 'Sound: on'}</button>
    <button data-tv="fs">Full screen</button>
    <button data-tv="newroom">New room code</button>
    <a href="#games" style="color:#cdd3ff;font-size:14px">Games</a></div>`;
  setHTML(scr, h);
}
$('#tvScreen').addEventListener('click', e => {
  try { AC = AC || new (window.AudioContext || window.webkitAudioContext)(); if (AC.state === 'suspended') AC.resume(); } catch (x) {}
  const b = e.target.closest('[data-tv]'); if (!b) return;
  const a = b.dataset.tv;
  if (a === 'key') sSet({showKey: !S.game.st.showKey});
  else if (a === 'mute') { muted = !muted; LS.set('gp.mute', muted); render(); }
  else if (a === 'fs') { try { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); } catch (x) {} }
  else if (a === 'newroom') {
    if (b.dataset.sure) sNewRoom();
    else { b.dataset.sure = '1'; b.textContent = 'Everyone will need the new code. Click again.'; setTimeout(() => { $('#tvScreen').__h = null; render(); }, 4000); }
  }
});

/* ============================================ PHONE CLIENT (player or host remote) */
const CL = {room: null, role: null, status: '', live: false, bye: false, denied: false, joinedOnce: false, offs: [], retryT: null};
const P = {pid: null, name: LS.get('fj.name', '')};
const CTL = LS.get('gp.ctl', null) || {room: '', pin: ''};
let M = null;    // latest public state (players)
let CD = null;   // latest host-remote state
const cBase = () => 'rooms/' + CL.room;
const normPub = v => ({room: v.room, phase: v.phase || 'lobby', cur: v.cur || null, open: !!v.open, round: v.round || '', clueId: v.clueId || '',
  locked: arr(v.locked), winner: v.winner || null, players: arr(v.players)});
const normBoard = b => ({cats: arr(b && b.cats).map(c => ({name: c.name || '', clues: arr(c.clues).map(cl => ({v: cl.v || 0, q: cl.q || '', a: cl.a || ''}))}))});
const normCtl = v => ({...v, st: {...defSt(), ...(v.st || {}), used: arr(v.st && v.st.used), locked: arr(v.st && v.st.locked), scores: (v.st && v.st.scores) || {}, early: (v.st && v.st.early) || {}},
  board: normBoard(v.board), players: arr(v.players), buzz: arr(v.buzz), games: arr(v.games)});

function clientStop() { CL.offs.forEach(f => f()); CL.offs = []; clearTimeout(CL.retryT); CL.retryT = null; CL.live = false; }
function clientStart(room, role) {
  if (tabRole && tabRole !== role) return false;
  tabRole = role;
  if (CL.room === room && CL.role === role && (CL.live || CL.retryT)) {
    if (CL.bye || CL.denied) { CL.bye = false; CL.denied = false; clientStop(); clientGo(); }
    else if (role === 'player' && CL.live) pWriteMe().catch(() => {});
    return true;
  }
  clientStop();
  CL.room = room; CL.role = role; CL.bye = false; CL.denied = false; CL.joinedOnce = false; M = null; CD = null;
  if (role === 'player') LS.set('fj.lastRoom', room);
  clientGo();
  return true;
}
async function clientGo() {
  clearTimeout(CL.retryT); CL.retryT = null;
  const room = CL.room, retry = ms => { CL.retryT = setTimeout(() => { if (CL.room === room) clientGo(); }, ms); };
  CL.status = 'Connecting to Firebase…'; render();
  try { await fb(); } catch (e) { CL.status = fbErr(e); render(); if (String(e && e.message) !== 'config') retry(5000); return; }
  if (CL.room !== room) return;
  P.pid = myUid;
  CL.status = `Looking for room ${room}…`; render();
  let meta = null;
  try { meta = (await rdb.ref(cBase() + '/meta').once('value')).val(); } catch (e) { CL.status = fbErr(e); render(); retry(5000); return; }
  if (CL.room !== room) return;
  if (!meta) { CL.status = `Can't find room ${room}. Check the 4-digit code on the TV. Retrying…`; render(); retry(3000); return; }
  const on = (path, ev, fn) => { const r = rdb.ref(path); r.on(ev, fn, e => { CL.status = fbErr(e); render(); }); CL.offs.push(() => r.off()); };
  if (CL.role === 'player') {
    try { await pWriteMe(); } catch (e) { CL.status = fbErr(e); render(); retry(5000); return; }
    on(cBase() + '/pub', 'value', s => { const v = s.val(); M = v ? normPub(v) : null; syncBuzz(); render(); });
    on(cBase() + '/players/' + myUid, 'value', s => {
      if (s.exists()) CL.joinedOnce = true;
      else if (CL.joinedOnce && !CL.bye) { CL.bye = true; clientStop(); rdb.ref(cBase() + '/online/' + myUid).remove().catch(() => {}); M = null; syncBuzz(); render(); }
    });
  } else {
    try { await rdb.ref(cBase() + '/remotes/' + myUid).set({pin: CTL.pin, on: true}); }
    catch (e) { if (/permission/i.test(String(e && (e.code || e.message)))) { CL.denied = true; CL.status = ''; render(); return; } CL.status = fbErr(e); render(); retry(5000); return; }
    rdb.ref(cBase() + '/remotes/' + myUid + '/on').onDisconnect().remove();
    on(cBase() + '/ctl', 'value', s => { const v = s.val(); CD = v ? normCtl(v) : null; render(); });
  }
  CL.live = true; CL.status = ''; render();
}
async function pWriteMe() {
  await rdb.ref(cBase() + '/players/' + myUid).set({name: P.name, at: TS()});
  const o = rdb.ref(cBase() + '/online/' + myUid);
  await o.onDisconnect().remove(); await o.set(true);
}
function onConn() {
  // Firebase reconnects by itself; afterwards, say we're here again.
  if (tabRole === 'player' && CL.live) {
    if (fbOnline) { const o = rdb.ref(cBase() + '/online/' + myUid); o.onDisconnect().remove(); o.set(true).catch(() => {}); CL.status = ''; }
    else if (everOnline) CL.status = 'Lost the internet connection. Reconnecting…';
  } else if (tabRole === 'host' && CL.live) {
    if (fbOnline) { const r = rdb.ref(cBase() + '/remotes/' + myUid); r.child('on').onDisconnect().remove(); r.set({pin: CTL.pin, on: true}).catch(() => {}); CL.status = ''; }
    else if (everOnline) CL.status = 'Lost the internet connection. Reconnecting…';
  } else if (tabRole === 'tv' && S.live) {
    S.status = fbOnline ? '' : everOnline ? 'Lost the internet connection. Reconnecting…' : S.status;
  }
  render();
}
function sendBuzz(round, ms) {
  rdb.ref(cBase() + '/buzz/' + myUid).set({round, ms}).catch(() => {
    note = `Your buzz didn't reach the TV. Tell the host your time: ${(ms / 1000).toFixed(3)} s`; paintBuzz();
  });
}
const sendCmd = m => { if (CL.live) rdb.ref(cBase() + '/cmds').push(clean({...m, by: myUid})).catch(e => { CL.status = fbErr(e); render(); }); };

/* ----- buzzer: reaction time measured on this phone ----- */
let buzzState = 'off', armedRound = null, doneRound = null, earlyFor = null, t0 = 0, myMs = null, note = '', early = 0, earlyClue = null;
const joined = () => tabRole === 'player' && !CL.bye && !!M && M.players.some(p => p.id === P.pid);
function syncBuzz() {
  const st = M;
  if (st && st.clueId !== earlyClue) { earlyClue = st.clueId; early = 0; }
  if (!(view === 'play' && joined() && st.phase === 'clue')) { armedRound = null; buzzState = 'off'; note = ''; paintBuzz(); return; }
  if (st.locked.includes(P.pid)) { armedRound = null; buzzState = 'out'; paintBuzz(); return; }
  if (st.open && st.round) {
    if (st.round === doneRound) { buzzState = 'sent'; paintBuzz(); return; }
    if (armedRound !== st.round) {
      const rd = st.round, pen = earlyFor === st.clueId;
      earlyFor = null; armedRound = rd; buzzState = 'wait'; paintBuzz();
      // The clock starts on the frame where the unlocked buzzer is drawn on THIS screen.
      requestAnimationFrame(() => {
        if (armedRound !== rd) return;
        if (pen) {
          t0 = performance.now();
          setTimeout(() => { if (armedRound === rd && buzzState === 'wait') { buzzState = 'live'; note = ''; paintBuzz(); } }, EARLY_PENALTY_MS);
        } else { buzzState = 'live'; note = ''; paintBuzz(); t0 = performance.now(); }
      });
    }
    return;
  }
  armedRound = null;
  buzzState = st.round && st.round === doneRound ? 'sent' : 'locked';
  paintBuzz();
}
function paintBuzz() {
  const b = $('#buzz'); if (!b) return;
  $('#buzzWrap').hidden = buzzState === 'off';
  const show = buzzState === 'wait' ? 'locked' : buzzState;
  b.className = 'buzz ' + show;
  b.textContent = {locked: 'LOCKED', live: 'BUZZ!', sent: 'IN!', out: 'OUT'}[show] || '';
  $('#buzzMsg').textContent = note || (show === 'live' ? 'Tap now!'
    : show === 'sent' ? `Buzzed in ${(myMs / 1000).toFixed(3)} s after unlock`
    : show === 'out' ? "You're out for this clue" : 'Listen to the clue. Wait for the unlock.');
}
function press(e) {
  if (e) e.preventDefault();
  if (buzzState === 'live' && armedRound) {
    const ms = Math.max(0, Math.round(performance.now() - t0)), rd = armedRound;
    armedRound = null; doneRound = rd; myMs = ms; buzzState = 'sent'; note = ''; paintBuzz();
    try { navigator.vibrate && navigator.vibrate(40); } catch (x) {}
    sendBuzz(rd, ms);
  } else if (buzzState === 'locked' && M?.phase === 'clue' && !M.open) {
    earlyFor = M.clueId; early++;
    note = `Too early! −$${EARLY_POINTS}${early > 1 ? ' (×' + early + ')' : ''}. Wait for the unlock.`; paintBuzz();
    if (CL.live) rdb.ref(cBase() + '/early').push({uid: myUid, clueId: M.clueId}).catch(() => {});
    try { navigator.vibrate && navigator.vibrate([30, 40, 30]); } catch (x) {}
  }
}
$('#buzz').addEventListener('pointerdown', press);
$('#buzz').addEventListener('keydown', e => { if (e.key === 'Enter') press(e); });
addEventListener('keydown', e => {
  if (view === 'play' && e.code === 'Space' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) { if (!e.repeat) press(e); else e.preventDefault(); }
});

/* ----- player phone screen ----- */
function renderPlay() {
  if (tabRole && tabRole !== 'player') { setHTML($('#meCard'), ''); setHTML($('#meStatus'), '<div class="empty">This tab is already the TV or the host remote. Join from a phone.</div>'); $('#buzzWrap').hidden = true; return; }
  if (!tabRole && P.name && LS.get('fj.lastRoom', '')) clientStart(LS.get('fj.lastRoom', ''), 'player');   // came back after a refresh
  if (!CL.room || !P.name || tabRole !== 'player') { location.hash = 'join'; return; }
  if (CL.bye) { setHTML($('#meCard'), ''); setHTML($('#meStatus'), '<div class="empty">The host removed you from the game. <a href="#join">Join again</a></div>'); $('#buzzWrap').hidden = true; return; }
  const m = M;
  if (!m) { setHTML($('#meCard'), `<div class="mename">${esc(P.name)}</div>`); setHTML($('#meStatus'), `<p class="mute">${esc(CL.status || 'Connecting…')}</p>`); paintBuzz(); return; }
  const ranks = rankList(m.players), me = ranks.find(p => p.id === P.pid);
  const score = me?.score || 0;
  setHTML($('#meCard'), `<div class="mename">${esc(P.name)}</div><div class="merank">${me && m.players.length > 1 && m.phase !== 'lobby' ? ord(me.rank) + ' of ' + m.players.length : 'Room ' + esc(m.room || CL.room)}</div><div class="mescore${score < 0 ? ' neg' : ''}">${money(score)}</div>`);
  let s = '';
  const v = m.cur ? money(+m.cur.v || 0) : '';
  if (CL.status) s = `<p class="mute">${esc(CL.status)}</p>`;
  else if (m.phase === 'lobby') s = "You're in! Watch the TV. The game starts soon.";
  else if (m.phase === 'board') s = 'The host is picking a clue…';
  else if (m.phase === 'clue') s = m.cur ? `<div class="mecat">${esc(m.cur.cat)} · <b>${v}</b></div>` : '';
  else if (m.phase === 'reveal') s = m.winner === P.pid ? `<span class="good">Correct! +${v}</span>`
    : m.locked.includes(P.pid) ? `<span class="badc">Not quite. −${v}</span>`
    : m.winner ? `${esc(m.players.find(p => p.id === m.winner)?.name || 'Someone')} got it.` : 'No one got that one.';
  else if (m.phase === 'scores') s = me ? `You're in ${ord(me.rank)} place. Check the TV!` : '';
  else if (m.phase === 'final') s = me ? (me.rank === 1 ? '<span class="good">You won!</span>' : `You finished ${ord(me.rank)}.`) : 'Game over!';
  setHTML($('#meStatus'), s);
  paintBuzz();
}
function renderJoin() {
  const ci = $('#joinCode'), ni = $('#joinName');
  if (document.activeElement !== ci && !ci.value) ci.value = cleanCode(params().get('r')) || LS.get('fj.lastRoom', '') || '';
  if (document.activeElement !== ni && !ni.value) ni.value = P.name;
  $('#joinMsg').textContent = tabRole && tabRole !== 'player' ? 'This tab is the TV or the host remote. Join from a phone or another tab.' : '';
}
$('#joinForm').addEventListener('submit', e => {
  e.preventDefault();
  if (tabRole && tabRole !== 'player') { $('#joinMsg').textContent = 'Open the join page on a phone or in its own tab.'; return; }
  const code = cleanCode($('#joinCode').value), name = $('#joinName').value.trim().slice(0, 16);
  if (code.length !== 4) { $('#joinMsg').textContent = 'The room code is the 4 digits on the TV.'; return; }
  if (!name) return;
  P.name = name; LS.set('fj.name', name);
  if (CL.room !== code) doneRound = null;
  clientStart(code, 'player');
  location.hash = 'play';
});

/* ----- host remote ----- */
const cConfirm = {};
function renderHostRemote() {
  const form = $('#ctlForm'), body = $('#ctlBody');
  if (tabRole && tabRole !== 'host') { form.hidden = true; setHTML(body, '<div class="empty">This tab is already the TV or a player. Open the host remote on your phone.</div>'); return; }
  const pr = params();
  if (!tabRole && pr.get('k') && cleanCode(pr.get('r'))) { CTL.room = cleanCode(pr.get('r')); CTL.pin = cleanPin(pr.get('k')); LS.set('gp.ctl', CTL); }
  if (!tabRole && CTL.room && CTL.pin) clientStart(CTL.room, 'host');
  if (tabRole !== 'host' || CL.denied) {
    form.hidden = false; setHTML(body, '');
    if (!$('#ctlCode').value) $('#ctlCode').value = CTL.room || '';
    $('#ctlMsg').textContent = CL.denied ? "That PIN doesn't match. Check the host code on the TV." : '';
    return;
  }
  form.hidden = true;
  const d = CD;
  if (!d) { setHTML(body, `<div class="empty">${esc(CL.status || 'Linked. Waiting for the TV to answer…')}</div>`); return; }
  const st = d.st, ph = st.phase, now = Date.now();
  let h = `<div class="ctop"><div><b>${esc(d.gameName)}</b><span>Room ${esc(d.room)} · ${d.players.length} player${d.players.length === 1 ? '' : 's'}</span></div><span class="cstat${CL.status ? ' warn' : ''}">${esc(CL.status || 'Connected')}</span></div>`;
  const cl = st.cur ? d.board.cats[st.cur.c]?.clues?.[st.cur.r] : null, cat = st.cur ? d.board.cats[st.cur.c] : null;
  const clueBox = (withAns) => cl ? `<div class="cclue"><div class="cm"><span>${esc(cat.name)}</span><b>$${esc(cl.v)}</b></div><p class="q">${esc(cl.q)}</p>${withAns ? `<div><div class="lab">Correct response</div><div class="ansh">${esc(cl.a) || '<span class="mute">No answer saved</span>'}</div></div>` : ''}</div>` : '';
  if (ph === 'lobby') {
    h += `<h2>Lobby</h2><div class="pchips">${d.players.length ? d.players.map(p => `<span>${esc(p.name)}</span>`).join('') : '<span class="mute" style="background:none">No players yet: they join with the code on the TV.</span>'}</div>
      <label>Game to play<select data-c="use">${d.games.map(g => `<option value="${esc(g.id)}"${g.id === d.active ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label>
      <button class="pri big" data-c="start">Start game</button>`;
  } else if (ph === 'board') {
    h += d.left ? `<h2>Pick a clue</h2>${d.board.cats.length > 5 ? `<div class="lab">${d.board.cats.length} categories: swipe the board sideways to see them all →</div>` : ''}${boardHTML(d.board, st.used, true)}` : '<h2>Board cleared!</h2>';
    h += `<div class="row"><button data-c="scores">Show leaderboard</button><button class="${d.left ? '' : 'pri big'}" data-c="final">End game</button></div>`;
  } else if (ph === 'clue') {
    h += clueBox(true);
    h += `<button class="big ${st.open ? 'bad' : 'ok'}" data-c="toggle">${st.open ? 'Lock buzzers' : 'Unlock buzzers'}</button>`;
    const list = d.buzz;
    h += `<div class="lab">${list.length ? (d.settled ? 'Fastest reaction first' : 'Waiting a moment for slower phones…') : st.open ? 'Buzzers open, waiting for buzzes' : 'Read the clue aloud, then unlock.'}</div>`;
    let rank = 0;
    h += list.map(p => {
      if (!p.out) rank++;
      const top = d.settled && !p.out && rank === 1;
      return `<div class="br${top ? ' top' : ''}${p.out ? ' x' : ''}"><span class="rk">${p.out ? '✗' : rank}</span><span>${esc(p.name)}</span><span class="ms">${(p.ms / 1000).toFixed(3)} s</span>` +
        (p.out ? '<span></span><span></span>' : `<button class="ok" data-c="right" data-id="${esc(p.id)}" aria-label="${esc(p.name)} is right">✓</button><button class="bad" data-c="wrong" data-id="${esc(p.id)}" aria-label="${esc(p.name)} is wrong">✗</button>`) + '</div>';
    }).join('');
    const outNoBuzz = (st.locked || []).filter(id => !list.some(p => p.id === id)).map(id => d.players.find(p => p.id === id)?.name).filter(Boolean);
    if (outNoBuzz.length) h += `<div class="lab">Out: ${outNoBuzz.map(esc).join(', ')}</div>`;
    const early = Object.entries(st.early || {}).map(([id, n]) => { const p = d.players.find(x => x.id === id); return p ? `${esc(p.name)} ×${n}` : ''; }).filter(Boolean);
    if (early.length) h += `<div class="lab">Pressed early (−$${EARLY_POINTS} each): ${early.join(', ')}</div>`;
    h += `<div class="row"><button data-c="clearbuzz">Clear buzzes</button><button data-c="nobody">No one, reveal</button></div>`;
  } else if (ph === 'reveal') {
    const w = d.players.find(p => p.id === st.winner);
    h += clueBox(true) + `<p>${w ? `<b>${esc(w.name)}</b> got it.` : 'No one got it.'} The TV shows the answer, then the leaderboard.</p>
      <button class="pri big" data-c="board">Back to the board</button>`;
  } else if (ph === 'scores') {
    h += `<h2>Leaderboard is up</h2><button class="pri big" data-c="board">Back to the board</button>`;
  } else if (ph === 'final') {
    h += `<h2>Game over</h2><p>Final scores are on the TV.</p><button class="pri big" data-c="again">Play again (back to lobby)</button><button data-c="board">Oops, back to the board</button>`;
  }
  // players, scores and settings
  const ranks = rankList(d.players);
  h += `<details class="more"${cConfirm.open ? ' open' : ''}><summary>Players and scores</summary>` +
    (ranks.length ? ranks.map(p => {
      const kick = cConfirm['kick' + p.id] > now;
      return `<div class="pr"><span class="dot${p.on ? ' on' : ''}" title="${p.on ? 'Connected' : 'Offline'}"></span><span>${esc(p.name)}</span><b class="${p.score < 0 ? 'neg' : ''}">${money(p.score)}</b><button data-c="adj" data-d="-100" data-id="${esc(p.id)}" aria-label="Minus 100">−</button><button data-c="adj" data-d="100" data-id="${esc(p.id)}" aria-label="Plus 100">+</button><button data-c="kick" data-id="${esc(p.id)}" class="${kick ? 'bad' : ''}" aria-label="Remove ${esc(p.name)}">${kick ? 'Sure?' : '✕'}</button></div>`;
    }).join('') : '<p class="mute">No players yet.</p>') +
    `<hr><button data-c="showkey" data-v="${st.showKey ? '' : '1'}">${st.showKey ? 'Hide host code on TV' : 'Show host code on TV'}</button>` +
    (ph !== 'lobby' ? `<button data-c="again" class="${cConfirm.again > now ? 'bad' : ''}">${cConfirm.again > now ? 'Tap again: reset scores and go to lobby' : 'Reset game and go to lobby'}</button>` : '') +
    `</details>`;
  setHTML(body, h);
}
$('#ctlBody').addEventListener('toggle', e => { if (e.target.matches('details.more')) cConfirm.open = e.target.open; }, true);
$('#ctlBody').addEventListener('click', e => {
  const b = e.target.closest('button[data-c]'); if (!b || !CL.live) return;
  const c = b.dataset.c, id = b.dataset.id;
  if (c === 'kick' || c === 'again') {
    const key = c === 'kick' ? 'kick' + id : 'again';
    if (!(cConfirm[key] > Date.now()) && (c === 'kick' || CD?.st.phase !== 'final')) {
      cConfirm[key] = Date.now() + 4000; $('#ctlBody').__h = null; render();
      setTimeout(() => { $('#ctlBody').__h = null; render(); }, 4100); return;
    }
    cConfirm[key] = 0;
  }
  const msg = {t: 'cmd', c, id};
  if (c === 'pick') { msg.ci = +b.dataset.ci; msg.ri = +b.dataset.ri; }
  if (c === 'adj') msg.d = +b.dataset.d;
  if (c === 'showkey') msg.v = !!b.dataset.v;
  sendCmd(msg);
  try { navigator.vibrate && navigator.vibrate(15); } catch (x) {}
});
$('#ctlBody').addEventListener('change', e => { if (e.target.dataset.c === 'use') sendCmd({c: 'use', id: e.target.value}); });
$('#ctlForm').addEventListener('submit', e => {
  e.preventDefault();
  const room = cleanCode($('#ctlCode').value), pin = cleanPin($('#ctlPin').value);
  if (room.length !== 4 || pin.length !== 6) { $('#ctlMsg').textContent = 'Enter the 4-digit room code and the 6-digit host PIN from the TV.'; return; }
  if (tabRole && tabRole !== 'host') return;
  CTL.room = room; CTL.pin = pin; LS.set('gp.ctl', CTL);
  clientStart(room, 'host'); render();
});

/* ================================================================ GAMES VIEW */
function useGame(id) {
  const g = gameById(id); if (!g) return;
  GS.active = id; saveGames();
  S.board = g.board;
  const fresh = {cur: null, clueId: '', used: [], open: false, round: '', locked: [], reveal: null, winner: null};
  if (!['lobby', 'final'].includes(S.game.st.phase)) fresh.phase = 'board';   // scores are kept
  if (S.live) sSet(fresh); else { S.game.st = {...S.game.st, ...fresh}; sSave(); }
}
function addGame(name, board) {
  const g = {id: newId(), name: name || 'Untitled game', updated: Date.now(), board};
  GS.list.unshift(g); saveGames(); return g;
}
function downloadGame(g) {
  const blob = new Blob([JSON.stringify({name: g.name, cats: g.board.cats}, null, 2)], {type: 'application/json'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (g.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'geoparty-game') + '.json';
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const gMsg = t => { $('#gMsg').textContent = t || ''; };
function renderGames() {
  const now = Date.now();
  $('#gList').innerHTML = GS.list.map(g => {
    const active = g.id === GS.active, del = GS.confirm[g.id] > now;
    const date = new Date(g.updated).toLocaleDateString(undefined, {month: 'short', day: 'numeric'});
    return `<article class="gcard${active ? ' active' : ''}">
      ${active ? '<span class="badge">On the TV</span>' : ''}
      <h2>${esc(g.name)}</h2>
      <div class="gmeta">${g.board.cats.length} categor${g.board.cats.length === 1 ? 'y' : 'ies'} · ${countClues(g.board)} clue${countClues(g.board) === 1 ? '' : 's'} · edited ${esc(date)}</div>
      <div class="gcats">${g.board.cats.map(c => `<span>${esc(c.name || 'Untitled')}</span>`).join('')}</div>
      <div class="gact">
        ${active ? `<button class="pri" data-g="host" data-id="${g.id}">Open TV screen</button>` : `<button class="pri" data-g="use" data-id="${g.id}">Play this on the TV</button>`}
        <button data-g="edit" data-id="${g.id}">Edit</button>
        <button data-g="dup" data-id="${g.id}">Duplicate</button>
        <button data-g="export" data-id="${g.id}">Export</button>
        <button data-g="del" data-id="${g.id}" class="${del ? 'bad' : ''}">${del ? 'Really delete?' : 'Delete'}</button>
      </div></article>`;
  }).join('');
}
$('#gList').addEventListener('click', e => {
  const b = e.target.closest('[data-g]'); if (!b) return;
  const id = b.dataset.id, g = gameById(id), act = b.dataset.g; if (!g) return;
  gMsg('');
  if (act === 'use') { useGame(id); location.hash = 'tv'; }
  else if (act === 'host') location.hash = 'tv';
  else if (act === 'edit') { GS.editing = id; saveGames(); location.hash = 'edit'; }
  else if (act === 'dup') { addGame(g.name + ' (copy)', clone(g.board)); gMsg(`Made a copy of "${g.name}".`); renderGames(); }
  else if (act === 'export') downloadGame(g);
  else if (act === 'del') {
    if (GS.confirm[id] > Date.now()) {
      GS.list = GS.list.filter(x => x.id !== id);
      if (!GS.list.length) GS.list = [{id: newId(), name: 'Sample game', updated: Date.now(), board: clone(SAMPLE)}];
      if (GS.active === id) useGame(GS.list[0].id);
      if (GS.editing === id) GS.editing = null;
      saveGames(); gMsg(`Deleted "${g.name}".`); renderGames();
    } else { GS.confirm[id] = Date.now() + 4000; renderGames(); setTimeout(() => view === 'games' && renderGames(), 4100); }
  }
});
const howNow = () => document.querySelector('input[name=how]:checked').value;
function syncHow() { $('#gText').hidden = howNow() !== 'text'; $('#gBlank').hidden = howNow() !== 'blank'; }
$('#gNewPanel').addEventListener('change', e => { if (e.target.name === 'how') syncHow(); });
$('#gNew').addEventListener('click', () => {
  const p = $('#gNewPanel'); p.hidden = false; syncHow(); $('#gName').focus(); p.scrollIntoView({block: 'nearest'});
});
$('#gCancel').addEventListener('click', () => { $('#gNewPanel').hidden = true; });
$('#gPaste').addEventListener('input', () => previewText($('#gPaste').value, $('#gPreview')));
$('#gNewPanel').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('#gName').value.trim() || 'Untitled game', how = howNow();
  let board;
  if (how === 'text') {
    board = previewText($('#gPaste').value, $('#gPreview'));
    if (!board || !board.cats.length) { $('#gPreview').innerHTML = '<span class="warn">Paste or type at least one category and clue first.</span>'; return; }
  } else if (how === 'blank') board = blankBoard(clampCats($('#gN').value), +$('#gM').value);
  else board = clone(SAMPLE);
  const g = addGame(name, board);
  $('#gNewPanel').reset(); $('#gPreview').textContent = ''; $('#gNewPanel').hidden = true;
  GS.editing = g.id; saveGames(); location.hash = 'edit';
});
$('#gImport').addEventListener('change', async e => {
  const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
  try {
    const raw = JSON.parse(await f.text()), b = validBoard(raw.board || raw);
    if (!b) throw 0;
    addGame(String(raw.name || f.name.replace(/\.json$/i, '')).slice(0, 60), b);
    gMsg(`Imported "${GS.list[0].name}".`); renderGames();
  } catch (x) { gMsg("That file isn't a game export."); }
});

/* ================================================================ EDITOR */
let ed = null, edDirty = false, edFor = null;
const blankClue = r => ({v: (r + 1) * 200, q: '', a: ''});
function validBoard(b) {
  if (!b || !Array.isArray(b.cats) || !b.cats.length) return null;
  return {cats: b.cats.slice(0, MAX_CATS).map(c => ({name: String(c?.name ?? ''), clues: (Array.isArray(c?.clues) ? c.clues : []).slice(0, 6).map((cl, r) => ({v: +cl?.v || (r + 1) * 200, q: String(cl?.q ?? ''), a: String(cl?.a ?? '')}))}))};
}
const edGame = () => gameById(GS.editing) || activeGame();
function loadEd() {
  const g = edGame();
  if (edDirty && ed && edFor === g.id) { edNote(); return; }
  edDirty = false; edFor = g.id; ed = clone(g.board);
  $('#edTitle').value = g.name; $('#edPaste').hidden = true;
  drawEd(); edNote(); $('#edStatus').textContent = 'All changes saved';
}
function edNote() {
  const n = $('#edNote');
  if (edFor === GS.active) { n.hidden = true; return; }
  n.hidden = false;
  n.innerHTML = `<span>You're editing a game that isn't the one on the TV (<b>${esc(activeGame().name)}</b>).</span><button type="button" id="edUse">Play this one on the TV</button>`;
}
$('#edNote').addEventListener('click', e => {
  if (e.target.id !== 'edUse') return;
  if (edDirty) save();
  useGame(edFor); location.hash = 'tv';
});
function drawEd() {
  const n = ed.cats.length, m = Math.max(1, ...ed.cats.map(c => c.clues.length));
  if (document.activeElement !== $('#edN')) $('#edN').value = n;
  $('#edM').innerHTML = [1, 2, 3, 4, 5, 6].map(i => `<option${i === m ? ' selected' : ''}>${i}</option>`).join('');
  $('#edGrid').innerHTML = ed.cats.map((c, ci) => `<fieldset><legend>Category ${ci + 1}</legend>
    <input data-f="name" data-c="${ci}" value="${esc(c.name)}" placeholder="Category name" aria-label="Category ${ci + 1} name">
    ${c.clues.map((cl, ri) => `<div class="edc"><div class="v">$<input type="number" inputmode="numeric" min="0" step="100" data-f="v" data-c="${ci}" data-r="${ri}" value="${esc(cl.v)}" aria-label="Value"></div>
      <textarea data-f="q" data-c="${ci}" data-r="${ri}" placeholder="Clue (what's read aloud)" aria-label="Clue">${esc(cl.q)}</textarea>
      <input data-f="a" data-c="${ci}" data-r="${ri}" value="${esc(cl.a)}" placeholder="Correct response" aria-label="Correct response"></div>`).join('')}
  </fieldset>`).join('');
}
const dirty = () => { edDirty = true; $('#edStatus').textContent = 'Unsaved changes'; };
$('#edGrid').addEventListener('input', e => {
  const t = e.target, f = t.dataset.f; if (!f || !ed) return;
  const c = ed.cats[+t.dataset.c];
  if (f === 'name') c.name = t.value; else c.clues[+t.dataset.r][f] = t.value;
  dirty();
});
$('#edTitle').addEventListener('input', dirty);
function resizeEd() {
  const n = clampCats($('#edN').value), m = +$('#edM').value;
  $('#edN').value = n;
  while (ed.cats.length < n) ed.cats.push({name: '', clues: []});
  ed.cats.length = n;
  ed.cats.forEach(c => { while (c.clues.length < m) c.clues.push(blankClue(c.clues.length)); c.clues.length = m; });
  dirty(); drawEd();
}
$('#edN').addEventListener('change', resizeEd);
$('#edM').addEventListener('change', resizeEd);
function save() {
  const g = gameById(edFor);
  if (!g) { $('#edStatus').textContent = 'This game was deleted. Go back to Games.'; return; }
  g.board = {cats: ed.cats.map(c => ({name: c.name.trim(), clues: c.clues.map(cl => ({v: +cl.v || 0, q: String(cl.q).trim(), a: String(cl.a).trim()}))}))};
  g.name = $('#edTitle').value.trim() || 'Untitled game';
  g.updated = Date.now(); saveGames();
  edDirty = false;
  if (g.id === GS.active) { S.board = g.board; if (tabRole === 'tv') broadcast(); }
  $('#edStatus').textContent = 'Saved' + (g.id === GS.active && tabRole === 'tv' ? ' — the TV board is updated' : '');
}
$('#edSave').addEventListener('click', save);
addEventListener('keydown', e => { if (view === 'edit' && (e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save(); } });
$('#edPasteBtn').addEventListener('click', () => {
  $('#edPaste').hidden = false; $('#edPasteText').value = toText(ed); $('#edPastePreview').textContent = ''; $('#edPasteText').focus();
});
$('#edPasteText').addEventListener('input', () => previewText($('#edPasteText').value, $('#edPastePreview')));
$('#edPasteCancel').addEventListener('click', () => { $('#edPaste').hidden = true; });
$('#edPasteApply').addEventListener('click', () => {
  const b = previewText($('#edPasteText').value, $('#edPastePreview'));
  if (!b || !b.cats.length) { $('#edPastePreview').innerHTML = '<span class="warn">Nothing to apply yet.</span>'; return; }
  ed = b; drawEd(); dirty(); $('#edPaste').hidden = true; $('#edStatus').textContent = 'Applied — press Save to keep it';
});


/* ================================================================ ROUTER */
function render() {
  net(view === 'tv' ? '' : (tabRole === 'player' || tabRole === 'host') && view !== 'play' && view !== 'host' ? CL.status : '');
  if (view === 'tv') renderTV();
  else if (view === 'play') renderPlay();
  else if (view === 'host') renderHostRemote();
  else if (view === 'join') renderJoin();
  else if (view === 'games') renderGames();
  else if (view === 'home') $('#setupNote').hidden = configured();
}
function route() {
  let v = location.hash.slice(1);
  if (!VIEWS.includes(v)) v = params().get('k') ? 'host' : params().get('r') ? 'join' : 'home';
  if (view === 'edit' && v !== 'edit' && edDirty) save();   // never lose edits when leaving the page
  view = v;
  document.body.dataset.v = v;
  document.querySelectorAll('section[data-v]').forEach(s => s.hidden = s.dataset.v !== v);
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.dataset.n === v || (v === 'edit' && a.dataset.n === 'games')));
  if (v === 'edit') loadEd();
  syncBuzz(); render();
}
addEventListener('hashchange', route);
addEventListener('beforeunload', e => {
  if (edDirty || (tabRole === 'tv' && Object.keys(S.online).length)) { e.preventDefault(); e.returnValue = ''; }
});
route();
})();
