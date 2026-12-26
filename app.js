/* Geoparty — a party trivia game that runs like a Jackbox game.
   - The TV computer (#tv) is the game server. It holds the games and the state, and shows
     the lobby, board, clues, answers and leaderboard.
   - The host's phone (#host) is a remote. It pairs with the TV using the room code + a 4-digit
     host PIN, and sends commands.
   - Players' phones (#join → #play) show their score, rank and buzzer.
   Devices talk through a free Firebase Realtime Database (set up once: see README and firebase-config.js).
   Buzzes are ranked by each player's own reaction time, measured on their phone from the
   moment their buzzer visibly unlocked ON THAT PHONE to the moment they pressed it. When the
   host unlocks doesn't matter, so a phone that gets the unlock late isn't charged for the delay.
   Each phone also tells the TV when the unlock reached it, and the TV waits for slow phones
   before naming the fastest player (see sSettleAt). */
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
const BUZZ_SETTLE_MS = 2500;   // the TV waits at least this long after the first buzz for slower phones
const BUZZ_MAX_WAIT_MS = 6000; // ...and at most this long, even if a phone never reports in
const BUZZ_UPLINK_MS = 1200;   // extra allowance for a slow phone's buzz to travel back to the TV
const EARLY_PENALTY_MS = 250;  // pressing before unlock also delays your buzzer this much
const EARLY_POINTS = 100;      // and costs this many points, every press
const MAX_CATS = 100;          // categories per game: as many as you like (this is just a safety net against typos)
const clampCats = v => Math.max(1, Math.min(MAX_CATS, Math.round(+v) || 1));
const REVEAL_MS = 4500;        // how long the answer shows on the TV before the leaderboard pops up
const INTRO_MS = 3500;         // the Round 2 splash
const FINAL_SECONDS = 30;      // the Final's thinking-time bar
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
    {v: 800, q: 'An octopus has this many hearts', a: 'What is three?', dd: true},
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
], final: {cat: 'Holiday Movies', q: 'In this 1946 film, an angel named Clarence helps George Bailey and earns his wings', a: "What is It's a Wonderful Life?"}};
const defSt = () => ({phase: 'lobby', cur: null, clueId: '', used: [], open: false, round: '', locked: [], scores: {}, reveal: null, winner: null, revealAt: 0, showKey: true, early: {},
  rnd: 1, introAt: 0, dd: null, lastRight: null, fid: '', fw: {}, fa: {}, fres: {}, fcur: null, fshowAns: false, fclueAt: 0});

let view = 'home';
let tabRole = null;   // 'tv' | 'player' | 'host' — one role per browser tab
const net = t => { $('#net').textContent = t || ''; };

/* ================================================================ PHOTOS */
// Clue photos live in this browser's IndexedDB (games only keep a short key like "img_xxx").
// They're shrunk on the way in so they load instantly on the TV.
const hasClue = cl => !!(cl && (cl.q || cl.img));
const IDB = (() => {
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('geoparty', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('img');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = (mode, fn) => open().then(db => new Promise((res, rej) => {
    const t = db.transaction('img', mode), req = fn(t.objectStore('img'));
    t.oncomplete = () => res(req && req.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  }));
  return {get: k => tx('readonly', s => s.get(k)), put: (k, v) => tx('readwrite', s => s.put(v, k)),
    del: k => tx('readwrite', s => s.delete(k)), keys: () => tx('readonly', s => s.getAllKeys())};
})();
const imgURLs = {};
async function imgURL(key) {
  if (!key) return '';
  if (imgURLs[key]) return imgURLs[key];
  const b = await IDB.get(key).catch(() => null);
  return b ? (imgURLs[key] = URL.createObjectURL(b)) : '';
}
function fillImgs(root) {   // <img data-img="key"> → load from IndexedDB once the element exists
  root.querySelectorAll('img[data-img]:not([src])').forEach(el => imgURL(el.dataset.img).then(u => { if (u) el.src = u; else el.alt = 'Photo missing'; }));
}
async function shrinkImage(blob, max, quality) {
  let src;
  try { src = await createImageBitmap(blob); }
  catch (e) {
    src = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('unreadable')); i.src = URL.createObjectURL(blob); });
  }
  const w = src.width || src.naturalWidth, h = src.height || src.naturalHeight, k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, 0, 0, c.width, c.height);
  return new Promise(r => c.toBlob(r, 'image/jpeg', quality));
}
const blobToDataURL = b => new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result); f.onerror = () => rej(f.error); f.readAsDataURL(b); });
const dataURLToBlob = async d => (await fetch(d)).blob();
const isImgData = d => typeof d === 'string' && /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(d);
async function gcImages() {   // forget photos no saved game uses any more
  const used = new Set();
  GS.list.forEach(g => eachClue(g.board, cl => cl.img && used.add(cl.img)));
  if (E) eachClue(E, cl => cl.img && used.add(cl.img));
  for (const k of await IDB.keys().catch(() => [])) if (!used.has(k)) IDB.del(k).catch(() => {});
}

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
// A game's board: {cats} is Round 1, plus optional r2: {cats} and final: {cat, q, a, img}. Clues can have dd: true.
const hasR2 = b => !!(b && b.r2 && Array.isArray(b.r2.cats) && b.r2.cats.some(c => c.clues.some(hasClue)));
const hasFinal = b => !!(b && b.final && (b.final.q || b.final.img));
function eachClue(b, fn) {   // every clue in both rounds, plus the Final
  if (!b) return;
  [b, b.r2].forEach(r => r && (r.cats || []).forEach(c => (c.clues || []).forEach(fn)));
  if (b.final) fn(b.final);
}
const countRound = r => r ? r.cats.reduce((n, c) => n + c.clues.filter(hasClue).length, 0) : 0;
const countClues = b => countRound(b) + (hasR2(b) ? countRound(b.r2) : 0);
const countDD = b => [b, b.r2].reduce((n, r) => n + (r ? r.cats.reduce((m, c) => m + c.clues.filter(cl => cl.dd && hasClue(cl)).length, 0) : 0), 0);
const gameSummary = b => `${b.cats.length} categor${b.cats.length === 1 ? 'y' : 'ies'} · ${countClues(b)} clue${countClues(b) === 1 ? '' : 's'}${hasR2(b) ? ' · Round 2' : ''}${countDD(b) ? ` · ${countDD(b)} Daily Double${countDD(b) > 1 ? 's' : ''}` : ''}${hasFinal(b) ? ' · Final' : ''}`;

// Text format:
//   # Category                     (Round 1 categories)
//   200 | clue | answer            ([DD] or [photo] can start the clue)
//   ## Round 2                     (then more # categories)
//   ## Final                       (then "# Category" and one "clue | answer" line)
const TAG = /^\[(photo|dd|daily double)\]\s*/i;
function parseText(t) {
  const r1 = [], r2 = [], warn = [];
  let sect = 'r1', cur = null, final = null, sawR2 = false;
  for (const raw of String(t).split(/\r?\n/)) {
    const line = raw.trim(); if (!line) continue;
    if (line.startsWith('##')) {
      if (/final/i.test(line)) { sect = 'final'; final = final || {cat: '', q: '', a: ''}; }
      else if (/2/.test(line)) { sect = 'r2'; sawR2 = true; }
      else sect = 'r1';
      cur = null; continue;
    }
    if (line.startsWith('#')) {
      const name = line.replace(/^#+\s*/, '');
      if (sect === 'final') final.cat = name;
      else { cur = {name, clues: []}; (sect === 'r2' ? r2 : r1).push(cur); }
      continue;
    }
    let parts = line.split('|').map(x => x.trim()), v = null;
    if (parts.length >= 3 && /^\$?\d+$/.test(parts[0])) { v = +parts[0].replace('$', ''); parts = parts.slice(1); }
    let q = parts[0] || '', photo = false, dd = false, m;
    while ((m = q.match(TAG))) { if (/photo/i.test(m[1])) photo = true; else dd = true; q = q.slice(m[0].length); }
    const a = parts.slice(1).join(' / ');
    if (sect === 'final') { if (!final.q && !final.photo) Object.assign(final, {q, a, ...(photo ? {photo} : {})}); continue; }
    const list = sect === 'r2' ? r2 : r1;
    if (!cur) { cur = {name: 'Category ' + (list.length + 1), clues: []}; list.push(cur); }
    cur.clues.push({v: v ?? (cur.clues.length + 1) * (sect === 'r2' ? 400 : 200), q, a, ...(photo ? {photo} : {}), ...(dd ? {dd} : {})});
  }
  const trim = (cats, label) => {
    if (cats.length > MAX_CATS) warn.push(`${label}: only the first ${MAX_CATS} categories are kept.`);
    cats.slice(0, MAX_CATS).forEach(c => { if (c.clues.length > 6) warn.push(`"${c.name}" has ${c.clues.length} clues; only the first 6 are kept.`); });
    return cats.slice(0, MAX_CATS).map(c => ({name: c.name, clues: c.clues.slice(0, 6)}));
  };
  const board = {cats: trim(r1, 'Round 1')};
  if (sawR2 && r2.length) board.r2 = {cats: trim(r2, 'Round 2')};
  if (final && (final.q || final.photo)) board.final = final;
  else if (final) warn.push('The Final needs a "clue | answer" line under its # category.');
  const noAns = [board, board.r2].reduce((n, r) => n + (r ? r.cats.reduce((k, c) => k + c.clues.filter(cl => cl.q && !cl.a).length, 0) : 0), 0);
  if (noAns) warn.push(`${noAns} clue${noAns > 1 ? 's have' : ' has'} no answer yet (add "| answer" to the line).`);
  return {board, warn};
}
const clueLine = cl => `${cl.v} | ${cl.dd ? '[DD] ' : ''}${cl.img ? '[photo] ' : ''}${String(cl.q).replace(/\|/g, '/')} | ${String(cl.a).replace(/\|/g, '/')}`;
const catsText = cats => cats.map(c => '# ' + c.name + '\n' + c.clues.map(clueLine).join('\n')).join('\n\n');
const toText = b => catsText(b.cats)
  + (b.r2 ? '\n\n## Round 2\n\n' + catsText(b.r2.cats) : '')
  + (b.final ? `\n\n## Final\n# ${b.final.cat || ''}\n${b.final.img ? '[photo] ' : ''}${String(b.final.q || '').replace(/\|/g, '/')} | ${String(b.final.a || '').replace(/\|/g, '/')}` : '');
function previewText(t, el) {
  if (!t.trim()) { el.textContent = ''; return null; }
  const {board, warn} = parseText(t);
  el.innerHTML = `<b>${esc(gameSummary(board))}.</b> ` + warn.map(w => `<span class="warn">${esc(w)}</span>`).join(' ');
  return board;
}
const keepPhotos = (nb, ob) => {   // after "Edit as text": a [photo] tag keeps the photo that was in the same spot
  [[nb, ob], [nb.r2, ob && ob.r2]].forEach(([n, o]) => n && n.cats.forEach((c, ci) => c.clues.forEach((cl, ri) => {
    const old = o && o.cats[ci]?.clues?.[ri]?.img;
    if (cl.photo && old) cl.img = old;
    delete cl.photo;
  })));
  if (nb.final) { if (nb.final.photo && ob && ob.final && ob.final.img) nb.final.img = ob.final.img; delete nb.final.photo; }
  return nb;
};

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
// map: real buzzes (ms after that phone's own unlock) · seen: when each phone's unlock report reached the TV
// seenT: last report id per phone · openAt: when the TV unlocked · first: when the first buzz arrived
function newBuzz(round) { return {round, map: {}, first: 0, seen: {}, seenT: {}, openAt: 0}; }
const S = {
  room: null, pin: null, status: '', started: false, live: false, offs: [], online: {}, remoteCount: 0, lastPub: '', lastCtl: '', pubT: null, settleT: null, pdata: {},
  board: activeGame().board,
  game: LS.get('gp.game', null) || {st: defSt(), players: {}, buzz: newBuzz('')}
};
S.game.st = {...defSt(), ...S.game.st};
S.game.buzz = {...newBuzz(''), ...(S.game.buzz || {})};
const sSave = () => LS.set('gp.game', S.game);
const RB = () => (S.game.st.rnd === 2 && hasR2(S.board)) ? S.board.r2 : S.board;   // the board of the round being played
const roundMax = () => Math.max(0, ...RB().cats.flatMap(c => c.clues.map(cl => +cl.v || 0)));
const ddMaxFor = id => Math.max(S.game.st.scores[id] || 0, roundMax());              // Daily Double: up to your score or the round's top value
const finalMaxFor = id => Math.max(0, S.game.st.scores[id] || 0);                    // Final: up to your score
const clampAmt = (a, lo, hi) => Math.max(lo, Math.min(hi, Math.round(+a || 0)));
const validFw = id => { const w = S.pdata[id]?.fw; return w && w.g === S.game.st.fid ? clampAmt(w.amt, 0, finalMaxFor(id)) : null; };
const validFa = id => { const a = S.pdata[id]?.fa; return a && a.g === S.game.st.fid ? String(a.text || '').slice(0, 120) : null; };
const sOn = id => !!S.online[id];
const sClue = () => { const c = S.game.st.cur; return c ? RB().cats[c.c]?.clues?.[c.r] : null; };
const sAnswer = () => sClue()?.a || '';
const sUsed = () => { const c = S.game.st.cur; return [...new Set([...(S.game.st.used || []), c.c + '-' + c.r])]; };
const sPlayers = () => Object.entries(S.game.players).map(([id, p]) => ({id, name: p.name, score: S.game.st.scores[id] || 0, on: sOn(id)}));
function sRanked() {
  const st = S.game.st, b = S.game.buzz;
  if (!st.round || b.round !== st.round) return [];
  return Object.entries(b.map).filter(([id]) => S.game.players[id])
    .map(([id, ms]) => ({id, ms, name: S.game.players[id].name, out: (st.locked || []).includes(id), lag: sLag(id)}))
    .sort((a, b) => a.ms - b.ms);
}
// How long the unlock took to reach a phone and be reported back (TV → phone → TV), in ms. Null if unknown.
const sLag = id => { const b = S.game.buzz, t = b.seen[id]; return t && b.openAt && t >= b.openAt ? t - b.openAt : null; };
// Every player's unlock delay for the host's remote, once the buzzers have been unlocked for this clue
const sLags = () => { const st = S.game.st, b = S.game.buzz;
  if (st.phase !== 'clue' || !b.openAt || b.round !== st.round) return [];
  return Object.entries(S.game.players).map(([id, p]) => ({name: p.name, lag: sLag(id), on: sOn(id), buzzed: id in b.map})); };
// Players who could still buzz but haven't yet
const sPending = () => { const st = S.game.st, b = S.game.buzz;
  return Object.keys(S.game.players).filter(id => sOn(id) && !(st.locked || []).includes(id) && !(id in b.map)); };
// When the TV may name the fastest player. Each phone that hasn't buzzed yet gets its own window:
// it could only still win by pressing within the leader's time after ITS unlock, so we wait until
// (when its unlock report arrived) + (leader's time) + (travel allowance). A phone that never
// reported its unlock gets the full maximum wait. If everyone who can buzz has buzzed, no wait.
function sSettleAt() {
  const st = S.game.st, b = S.game.buzz;
  if (!b.first || b.round !== st.round) return null;
  const lead = sRanked().find(p => !p.out);
  if (!lead) return null;
  const pend = sPending();
  if (!pend.length) return b.first;
  let at = b.first + BUZZ_SETTLE_MS;
  for (const id of pend) at = Math.max(at, b.seen[id] ? b.seen[id] + lead.ms + BUZZ_UPLINK_MS : b.first + BUZZ_MAX_WAIT_MS);
  return Math.min(at, b.first + BUZZ_MAX_WAIT_MS);
}
const sSettled = () => { const at = sSettleAt(); return at != null && Date.now() >= at; };
// Re-check when the current wait ends, so the TV names the winner (with a sound) right on time.
function sArmSettle() {
  clearTimeout(S.settleT);
  const at = sSettleAt(), rd = S.game.st.round;
  if (at == null) return;
  const left = at - Date.now();
  if (left <= 0) { if (S.game.buzz.named !== rd) { S.game.buzz.named = rd; sound('buzz'); } return; }
  S.settleT = setTimeout(() => { if (S.game.st.round === rd) { broadcast(); sArmSettle(); } }, left + 30);
}
const sBoardLeft = () => RB().cats.reduce((n, c, ci) => n + c.clues.filter((cl, ri) => hasClue(cl) && !(S.game.st.used || []).includes(ci + '-' + ri)).length, 0);
function sPub() {
  const st = S.game.st, cl = sClue(), fin = S.board.final;
  return {room: S.room, phase: st.phase, cur: cl ? {cat: RB().cats[st.cur.c].name, v: cl.v} : null,
    open: st.open, round: st.round, clueId: st.clueId, locked: st.locked || [], winner: st.winner,
    rnd: st.rnd, dd: st.dd ? {pid: st.dd.pid || '', wager: st.dd.wager ?? -1} : null, ddMax: roundMax(),
    fid: st.fid, fcat: fin && ['fwager', 'fclue', 'freveal'].includes(st.phase) ? fin.cat || '' : '', fres: st.fres || {},
    players: sPlayers().map(({id, name, score}) => ({id, name, score}))};
}
function sCtl() {
  const ids = Object.keys(S.game.players);
  return {room: S.room, st: S.game.st, board: RB(), players: sPlayers(), buzz: sRanked(),
    settled: sSettled(), lags: sLags(), waitFor: sSettled() ? [] : sPending().map(id => S.game.players[id].name), left: sBoardLeft(), games: GS.list.map(g => ({id: g.id, name: g.name})), active: GS.active, gameName: activeGame().name,
    hasR2: hasR2(S.board), hasFinal: hasFinal(S.board), fin: S.board.final || null, ddMax: roundMax(),
    fwIn: ids.filter(id => validFw(id) != null), faIn: ids.filter(id => validFa(id) != null)};
}
function broadcast() {
  if (view === 'tv') render();
  if (!S.live || S.pubT) return;
  S.pubT = setTimeout(() => {        // bundle bursts of changes into one write
    S.pubT = null;
    const base = 'rooms/' + S.room, p = JSON.stringify(sPub()), k = JSON.stringify(sCtl());
    if (p !== S.lastPub) { S.lastPub = p; rdb.ref(base + '/pub').set(JSON.parse(p)).catch(e => { S.status = fbErr(e); render(); }); }
    if (k !== S.lastCtl) { S.lastCtl = k; rdb.ref(base + '/ctl').update(JSON.parse(k)).catch(() => {}); }
  }, 30);
}
function sSet(patch) {
  const st = {...S.game.st, ...patch};
  if (st.round !== S.game.buzz.round) S.game.buzz = newBuzz(st.round);
  S.game.st = st; sSave(); broadcast(); sArmSettle();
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
    const v = s.val() || {}, p = {}, pd = {};
    for (const [id, x] of Object.entries(v)) if (x && x.name) { p[id] = {name: String(x.name).slice(0, 16)}; pd[id] = {ddw: x.ddw, fw: x.fw, fa: x.fa}; }
    const fresh = Object.keys(p).some(id => !S.game.players[id]);
    S.game.players = p; S.pdata = pd; sSave(); if (fresh) sound('join');
    const st = S.game.st;   // a Daily Double wager typed on the player's phone
    if (st.phase === 'dd' && st.dd && st.dd.pid && st.dd.wager == null) {
      const w = pd[st.dd.pid]?.ddw;
      if (w && w.clueId === st.clueId) { setDDWager(w.amt); return; }
    }
    broadcast();
  });
  on('online', 'value', s => { S.online = s.val() || {}; broadcast(); sArmSettle(); });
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
  if (S.game.buzz.round !== st.round) S.game.buzz = newBuzz(st.round);
  const bz = S.game.buzz;
  if (pid in bz.map) return;
  if (+b.ms < 0) {   // not a buzz: this phone reporting that the unlock reached it
    if (b.t && bz.seenT[pid] === b.t) return;
    bz.seenT[pid] = b.t || 0; bz.seen[pid] = Date.now();
    sArmSettle(); broadcast(); return;
  }
  bz.map[pid] = Math.max(0, Math.min(60000, Math.round(+b.ms || 0)));
  if (!bz.first) bz.first = Date.now();
  sSave(); broadcast(); sArmSettle();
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
async function sendRemotePhoto(key) {   // a small copy of the clue photo for the host remote
  if (!S.live) return;
  const r = rdb.ref('rooms/' + S.room + '/ctl/img');
  if (!key) { r.remove().catch(() => {}); return; }
  try {
    const b = await IDB.get(key); if (!b) return r.remove();
    const small = await shrinkImage(b, 480, 0.7);
    await r.set({key, data: await blobToDataURL(small)});
  } catch (e) { r.remove().catch(() => {}); }
}
function setDDWager(amt) {
  const st = S.game.st; if (st.phase !== 'dd' || !st.dd || !st.dd.pid) return;
  const max = ddMaxFor(st.dd.pid);
  sSet({phase: 'clue', dd: {pid: st.dd.pid, wager: clampAmt(amt, Math.min(5, max), max)}});
}
function sCmd(m) {
  const st = S.game.st, v = +(sClue()?.v) || 0, id = String(m.id || '');
  const toBoard = {phase: 'board', cur: null, open: false, round: '', locked: [], reveal: null, winner: null, dd: null, introAt: 0};
  if (['start', 'board', 'final', 'again', 'use', 'r2', 'fstart', 'freveal'].includes(m.c)) sendRemotePhoto(null);
  switch (m.c) {
    case 'start': sSet(toBoard); break;
    case 'pick': {
      const cl = RB().cats[m.ci]?.clues?.[m.ri];
      if (st.phase !== 'board' || !hasClue(cl) || (st.used || []).includes(m.ci + '-' + m.ri)) return;
      sendRemotePhoto(cl.img);
      const base = {cur: {c: m.ci, r: m.ri}, clueId: newId(), open: false, round: '', locked: [], reveal: null, winner: null, early: {}, introAt: 0};
      if (cl.dd) { sSet({...base, phase: 'dd', dd: {pid: null, wager: null}}); sound('dd'); }
      else sSet({...base, phase: 'clue', dd: null});
      break;
    }
    case 'toggle':
      if (st.phase !== 'clue' || st.dd) return;
      if (st.open) sSet({open: false}); else { sSet({open: true, round: st.round || newId()}); S.game.buzz.openAt = Date.now(); S.game.buzz.seen = {}; S.game.buzz.seenT = {}; sSave(); sArmSettle(); sound('open'); }
      break;
    case 'clearbuzz': if (st.phase === 'clue') sSet({open: false, round: ''}); break;
    case 'right': {
      if (st.phase !== 'clue' || !S.game.players[id] || (st.dd && st.dd.pid !== id)) return;
      const val = st.dd ? +st.dd.wager || 0 : v;
      sSet({scores: {...st.scores, [id]: (st.scores[id] || 0) + val}, phase: 'reveal', open: false, reveal: sAnswer(), winner: id, lastRight: id, used: sUsed(), revealAt: Date.now()});
      sound('right'); break;
    }
    case 'wrong':
      if (st.phase !== 'clue' || !S.game.players[id] || (st.dd && st.dd.pid !== id)) return;
      if (st.dd) {   // a Daily Double has only one try
        sSet({scores: {...st.scores, [id]: (st.scores[id] || 0) - (+st.dd.wager || 0)}, locked: [id], phase: 'reveal', open: false, reveal: sAnswer(), winner: null, used: sUsed(), revealAt: Date.now()});
      } else sSet({scores: {...st.scores, [id]: (st.scores[id] || 0) - v}, locked: [...new Set([...(st.locked || []), id])]});
      sound('wrong'); break;
    case 'ddpick': if (st.phase === 'dd' && S.game.players[id]) sSet({dd: {pid: id, wager: null}}); break;
    case 'ddset': setDDWager(m.d); break;
    case 'r2': if (hasR2(S.board)) { sSet({...toBoard, rnd: 2, used: [], introAt: Date.now()}); sound('dd'); } break;
    case 'fstart':
      if (!hasFinal(S.board)) return;
      sSet({...toBoard, phase: 'fwager', fid: newId(), fw: {}, fa: {}, fres: {}, fcur: null, fshowAns: false}); sound('dd'); break;
    case 'fclue': {   // lock the wagers, show the clue
      if (st.phase !== 'fwager') return;
      const fw = {}; for (const pid of Object.keys(S.game.players)) fw[pid] = validFw(pid) ?? 0;
      sendRemotePhoto(S.board.final && S.board.final.img);
      sSet({phase: 'fclue', fw, fclueAt: Date.now()}); sound('open'); break;
    }
    case 'freveal': {   // lock the answers
      if (st.phase !== 'fclue') return;
      const fa = {}; for (const pid of Object.keys(S.game.players)) fa[pid] = validFa(pid) ?? '';
      sSet({phase: 'freveal', fa, fcur: null, fres: {}}); break;
    }
    case 'fshow': if (st.phase === 'freveal' && S.game.players[id]) sSet({fcur: id}); break;
    case 'fjudge': {
      if (st.phase !== 'freveal' || !S.game.players[id] || (st.fres || {})[id]) return;
      const w = +(st.fw || {})[id] || 0, ok = !!m.v;
      sSet({scores: {...st.scores, [id]: (st.scores[id] || 0) + (ok ? w : -w)}, fres: {...(st.fres || {}), [id]: ok ? 'right' : 'wrong'}, fcur: id});
      sound(ok ? 'right' : 'wrong'); break;
    }
    case 'fans': if (st.phase === 'freveal') sSet({fshowAns: true}); break;
    case 'nobody':
      if (st.phase !== 'clue') return;
      sSet({phase: 'reveal', open: false, reveal: sAnswer(), winner: null, used: sUsed(), revealAt: Date.now()}); sound('none'); break;
    case 'board': sSet(toBoard); break;
    case 'scores': sSet({phase: 'scores', open: false}); break;
    case 'final': sSet({phase: 'final', cur: null, open: false, round: ''}); sound('right'); break;
    case 'again': sSet({...defSt(), showKey: false}); break;   // scores and board reset, players stay, back to the lobby
    case 'setscore': if (S.game.players[id] && Number.isFinite(+m.d)) sSet({scores: {...st.scores, [id]: Math.max(-1e7, Math.min(1e7, Math.round(+m.d)))}}); break;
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
      wrong: [[233, .38, 'sawtooth']], none: [[392, .18], [311, .3]], join: [[880, .07], [1175, .09]], dd: [[523, .12], [659, .12], [784, .12], [1047, .3]]}[k];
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
    const cl = c.clues?.[r], k = ci + '-' + r, gone = u.has(k) || !hasClue(cl);
    h += pick && !gone ? `<button class="cell${cl.dd ? ' ddc' : ''}" data-c="pick" data-ci="${ci}" data-ri="${r}" aria-label="${esc(c.name)} for ${esc(cl.v)}${cl.dd ? ', Daily Double' : ''}">${esc(cl.v)}${cl.dd ? '<small>DD</small>' : ''}</button>`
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
  } else if (ph === 'board' && st.introAt && Date.now() - st.introAt < INTRO_MS) {
    h = `<div class="splash"><div class="sp0">Geoparty</div><div class="sp1">Round 2</div><div class="sp3">Clue values are higher. Scores carry over.</div></div>`;
    clearTimeout(revealTimer); revealTimer = setTimeout(render, INTRO_MS - (Date.now() - st.introAt) + 30);
  } else if (ph === 'board') {
    h = `<div class="tvboard">${boardHTML(RB(), st.used, false)}</div>`;
  } else if (ph === 'dd' && sClue()) {
    const p = st.dd && S.game.players[st.dd.pid];
    h = `<div class="splash dd"><div class="sp1">Daily Double!</div><div class="sp2">${esc(RB().cats[st.cur.c].name)}</div>
      <div class="sp3">${p ? `${esc(p.name)} is making a wager…` : 'The host is choosing who answers…'}</div></div>`;
  } else if ((ph === 'clue' || ph === 'reveal') && sClue() && !(ph === 'reveal' && Date.now() - st.revealAt >= REVEAL_MS)) {
    const cl = sClue(), cat = RB().cats[st.cur.c], dd = st.dd, ddp = dd && S.game.players[dd.pid];
    const val = dd ? +dd.wager || 0 : +cl.v || 0;
    let extra = '';
    if (ph === 'reveal') {
      const w = S.game.players[st.winner];
      extra = `<p class="ans">${esc(st.reveal || '')}</p>` + (w ? `<p class="who">${esc(w.name)} +${money(val)}</p>`
        : dd && ddp ? `<p class="who bad">${esc(ddp.name)} −${money(val)}</p>` : '<p class="who none">No one got it</p>');
      clearTimeout(revealTimer); revealTimer = setTimeout(render, REVEAL_MS - (Date.now() - st.revealAt) + 30);
    } else if (dd) {
      extra = ddp ? `<div class="buzzname">${esc(ddp.name)} · ${money(val)}</div>` : '';
    } else {
      const top = sSettled() ? sRanked().find(p => !p.out) : null;
      extra = top ? `<div class="buzzname">${esc(top.name)}</div>` : st.open ? '<div class="openlbl">BUZZERS OPEN</div>' : '';
    }
    h = `<div class="tvclue${ph === 'clue' && st.open ? ' open' : ''}${cl.img ? ' hasimg' : ''}"><div class="cm"><span>${esc(cat.name)}</span><b>${dd ? 'Daily Double' : '$' + esc(cl.v)}</b></div>${cl.img ? `<img class="clueimg" data-img="${esc(cl.img)}" alt="Clue photo">` : ''}${cl.q ? `<p class="q">${esc(cl.q)}</p>` : ''}${extra}</div>`;
  } else if (ph === 'fwager') {
    const fin = S.board.final || {}, ps = sPlayers();
    h = `<div class="splash final"><div class="sp0">Final Geoparty</div><div class="sp1">${esc(fin.cat || 'Final')}</div>
      <div class="sp3">Make your wager on your phone, up to your score.</div>
      <div class="chips fchips">${ps.map(p => `<span class="chip${validFw(p.id) != null ? ' in' : ''}">${esc(p.name)}${validFw(p.id) != null ? ' ✓' : ''}</span>`).join('')}</div></div>`;
  } else if (ph === 'fclue') {
    const fin = S.board.final || {}, ps = sPlayers(), done = ps.filter(p => validFa(p.id) != null).length;
    const gone = (Date.now() - st.fclueAt) / 1000;
    h = `<div class="tvclue${fin.img ? ' hasimg' : ''}"><div class="cm"><span>Final Geoparty · ${esc(fin.cat || '')}</span><b>${done} of ${ps.length} answered</b></div>
      ${fin.img ? `<img class="clueimg" data-img="${esc(fin.img)}" alt="Clue photo">` : ''}${fin.q ? `<p class="q">${esc(fin.q)}</p>` : ''}
      <div class="fbar"><i style="animation-delay:-${Math.min(FINAL_SECONDS, gone).toFixed(2)}s"></i></div></div>`;
  } else if (ph === 'freveal') {
    const fin = S.board.final || {}, p = S.game.players[st.fcur], res = (st.fres || {})[st.fcur];
    const w = +(st.fw || {})[st.fcur] || 0, said = (st.fa || {})[st.fcur];
    h = `<div class="tvclue freveal"><div class="cm"><span>Final Geoparty · ${esc(fin.cat || '')}</span><b></b></div>
      ${p ? `<div class="fname">${esc(p.name)}</div><div class="fsaid">${said ? esc(said) : '<span class="none">(no response)</span>'}</div>
        ${res ? `<div class="fres ${res}">${res === 'right' ? 'Correct!' : 'Incorrect'} · wagered ${money(w)} · now ${money(S.game.st.scores[st.fcur] || 0)}</div>` : ''}`
        : `<div class="fname">Let's see what everyone wrote…</div>`}
      ${st.fshowAns ? `<p class="ans">Correct response: ${esc(fin.a || '')}</p>` : ''}</div>`;
  } else if (ph === 'reveal' || ph === 'scores') {
    h = leaderHTML('Leaderboard');
  } else if (ph === 'final') {
    h = finalHTML();
  } else h = `<div class="tvboard">${boardHTML(RB(), st.used, false)}</div>`;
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
  fillImgs(scr);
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
const CL = {room: null, role: null, status: '', live: false, bye: false, denied: false, joinedOnce: false, offs: [], retryT: null, me: {}};
const P = {pid: null, name: LS.get('fj.name', '')};
const CTL = LS.get('gp.ctl', null) || {room: '', pin: ''};
let M = null;    // latest public state (players)
let CD = null;   // latest host-remote state
const cBase = () => 'rooms/' + CL.room;
const normPub = v => ({room: v.room, phase: v.phase || 'lobby', cur: v.cur || null, open: !!v.open, round: v.round || '', clueId: v.clueId || '',
  locked: arr(v.locked), winner: v.winner || null, players: arr(v.players), rnd: v.rnd || 1, ddMax: +v.ddMax || 0,
  dd: v.dd ? {pid: v.dd.pid || null, wager: v.dd.wager >= 0 ? +v.dd.wager : null} : null, fid: v.fid || '', fcat: v.fcat || '', fres: v.fres || {}});
const normBoard = b => ({cats: arr(b && b.cats).map(c => ({name: c.name || '', clues: arr(c.clues).map(cl => ({v: cl.v || 0, q: cl.q || '', a: cl.a || '', img: typeof cl.img === 'string' ? cl.img : '', dd: !!cl.dd}))}))});
const normCtl = v => {
  const st = v.st || {};
  return {...v, st: {...defSt(), ...st, used: arr(st.used), locked: arr(st.locked), scores: st.scores || {}, early: st.early || {},
      fw: st.fw || {}, fa: st.fa || {}, fres: st.fres || {}, dd: st.dd ? {pid: st.dd.pid || null, wager: st.dd.wager ?? null} : null},
    board: normBoard(v.board), players: arr(v.players), buzz: arr(v.buzz), games: arr(v.games), fwIn: arr(v.fwIn), faIn: arr(v.faIn), fin: v.fin || null};
};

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
      CL.me = s.val() || {};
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
  await rdb.ref(cBase() + '/players/' + myUid).update({name: P.name, at: TS()});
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
// Tell the TV the unlock reached this phone (ms −1 means "seen, not pressed"), so it knows how long to wait for us.
const sendSeen = round => { if (CL.live) rdb.ref(cBase() + '/buzz/' + myUid).set({round, ms: -1, t: Date.now() + '-' + Math.random().toString(36).slice(2, 6)}).catch(() => {}); };
function sendBuzz(round, ms) {
  rdb.ref(cBase() + '/buzz/' + myUid).set({round, ms}).catch(() => {
    note = `Your buzz didn't reach the TV. Tell the host your time: ${(ms / 1000).toFixed(3)} s`; paintBuzz();
  });
}
const meRef = () => rdb.ref(cBase() + '/players/' + myUid);
const sendMine = obj => { if (CL.live) meRef().update(obj).catch(e => { CL.status = fbErr(e); render(); }); };
const sendCmd = m => { if (CL.live) rdb.ref(cBase() + '/cmds').push(clean({...m, by: myUid})).catch(e => { CL.status = fbErr(e); render(); }); };

/* ----- buzzer: reaction time measured on this phone ----- */
let buzzState = 'off', armedRound = null, doneRound = null, earlyFor = null, t0 = 0, myMs = null, note = '', early = 0, earlyClue = null;
const joined = () => tabRole === 'player' && !CL.bye && !!M && M.players.some(p => p.id === P.pid);
function syncBuzz() {
  const st = M;
  if (st && st.clueId !== earlyClue) { earlyClue = st.clueId; early = 0; }
  if (!(view === 'play' && joined() && st.phase === 'clue' && !st.dd)) { armedRound = null; buzzState = 'off'; note = ''; paintBuzz(); return; }
  if (st.locked.includes(P.pid)) { armedRound = null; buzzState = 'out'; paintBuzz(); return; }
  if (st.open && st.round) {
    if (st.round === doneRound) { buzzState = 'sent'; paintBuzz(); return; }
    if (armedRound !== st.round) {
      const rd = st.round, pen = earlyFor === st.clueId;
      earlyFor = null; armedRound = rd; buzzState = 'wait'; paintBuzz(); sendSeen(rd);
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
    // Use the moment the finger touched the screen, not when this code got to run (a busy phone can lag).
    const now = performance.now(), ts = e && e.timeStamp > 0 && e.timeStamp <= now + 1 && e.timeStamp >= t0 ? e.timeStamp : now;
    const ms = Math.max(0, Math.round(ts - t0)), rd = armedRound;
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
  const dd = m.dd, mine = dd && dd.pid === P.pid, ddName = dd && dd.pid ? esc(m.players.find(p => p.id === dd.pid)?.name || 'Someone') : '';
  const v = money(dd && dd.wager != null ? dd.wager : m.cur ? +m.cur.v || 0 : 0);
  const fres = m.fres[P.pid];
  if (CL.status) s = `<p class="mute">${esc(CL.status)}</p>`;
  else if (m.phase === 'lobby') s = "You're in! Watch the TV. The game starts soon.";
  else if (m.phase === 'board') s = m.rnd === 2 ? 'Round 2! The host is picking a clue…' : 'The host is picking a clue…';
  else if (m.phase === 'dd') s = mine ? '<span class="good">Daily Double! It\'s all yours.</span>' : dd && dd.pid ? `${ddName} has the Daily Double.` : 'Daily Double! The host is choosing who answers.';
  else if (m.phase === 'clue' && dd) s = mine ? `<div class="mecat">Your Daily Double · <b>${v}</b></div>Say your answer out loud to the host.` : `${ddName} is answering the Daily Double for ${v}.`;
  else if (m.phase === 'clue') s = m.cur ? `<div class="mecat">${esc(m.cur.cat)} · <b>${v}</b></div>` : '';
  else if (m.phase === 'reveal') s = m.winner === P.pid ? `<span class="good">Correct! +${v}</span>`
    : m.locked.includes(P.pid) ? `<span class="badc">Not quite. −${v}</span>`
    : m.winner ? `${esc(m.players.find(p => p.id === m.winner)?.name || 'Someone')} got it.` : dd ? `${ddName} missed the Daily Double.` : 'No one got that one.';
  else if (m.phase === 'scores') s = me ? `You're in ${ord(me.rank)} place. Check the TV!` : '';
  else if (m.phase === 'fwager') s = `<div class="mecat">Final Geoparty · <b>${esc(m.fcat)}</b></div>`;
  else if (m.phase === 'fclue') s = '<div class="mecat">Final Geoparty</div>Read the clue on the TV and write your response.';
  else if (m.phase === 'freveal') s = fres === 'right' ? '<span class="good">Your Final response was right!</span>' : fres === 'wrong' ? '<span class="badc">Your Final response was wrong.</span>' : 'Watch the TV as the responses are revealed.';
  else if (m.phase === 'final') s = me ? (me.rank === 1 ? '<span class="good">You won!</span>' : `You finished ${ord(me.rank)}.`) : 'Game over!';
  setHTML($('#meStatus'), s);
  renderMeForm(m, score);
  paintBuzz();
}
// Wager and answer boxes: only rebuilt when the step changes, so typing is never interrupted.
function renderMeForm(m, score) {
  const box = $('#meForm');
  let mode = '', h = '', msg = '';
  if (!CL.status && m.phase === 'dd' && m.dd && m.dd.pid === P.pid && m.dd.wager == null) {
    const max = Math.max(score, m.ddMax), min = Math.min(5, max);
    mode = 'dd:' + m.clueId;
    h = `<form class="meform" novalidate data-form="dd"><label>Your wager ($${min.toLocaleString()} to $${max.toLocaleString()})<input type="number" inputmode="numeric" min="${min}" max="${max}" step="1" required></label>
      <button class="pri big" type="submit">Lock in wager</button><p class="mute formmsg"></p></form>`;
  } else if (!CL.status && m.phase === 'fwager') {
    const max = Math.max(0, score), w = CL.me.fw && CL.me.fw.g === m.fid ? CL.me.fw.amt : null;
    mode = 'fw:' + m.fid + ':' + max;
    h = `<form class="meform" novalidate data-form="fw"><label>Your Final wager ($0 to $${max.toLocaleString()})<input type="number" inputmode="numeric" min="0" max="${max}" step="1" required value="${w ?? ''}"></label>
      <button class="pri big" type="submit">Lock in wager</button><p class="mute formmsg"></p></form>`;
    msg = w != null ? `Locked in: ${money(w)}. You can change it until the clue appears.` : max === 0 ? "Your score isn't above $0, so you can only wager $0. You still get to answer!" : '';
  } else if (!CL.status && m.phase === 'fclue') {
    const a = CL.me.fa && CL.me.fa.g === m.fid ? CL.me.fa.text : '';
    mode = 'fa:' + m.fid;
    h = `<form class="meform" novalidate data-form="fa"><label>Your response<input type="text" maxlength="120" autocomplete="off" placeholder="What is…" value="${esc(a)}"></label>
      <button class="pri big" type="submit">Send response</button><p class="mute formmsg"></p></form>`;
    msg = a ? 'Sent! You can change it until the host reveals the responses.' : '';
  }
  if (box.dataset.mode !== mode) { box.dataset.mode = mode; box.innerHTML = h; }
  const fm = box.querySelector('.formmsg'); if (fm && msg && !fm.dataset.sticky) fm.textContent = msg;
}
$('#meForm').addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target, kind = f.dataset.form, inp = f.querySelector('input'), msg = f.querySelector('.formmsg'), m = M; if (!m) return;
  const me = m.players.find(p => p.id === P.pid), score = me?.score || 0;
  if (kind === 'dd' || kind === 'fw') {
    const max = kind === 'dd' ? Math.max(score, m.ddMax) : Math.max(0, score), min = kind === 'dd' ? Math.min(5, max) : 0, amt = Math.round(+inp.value);
    if (!(amt >= min && amt <= max)) { msg.textContent = `Pick a number from $${min.toLocaleString()} to $${max.toLocaleString()}.`; return; }
    if (kind === 'dd') { sendMine({ddw: {clueId: m.clueId, amt}}); msg.textContent = `Wager sent: ${money(amt)}. Get ready!`; }
    else { sendMine({fw: {g: m.fid, amt}}); msg.textContent = `Locked in: ${money(amt)}. You can change it until the clue appears.`; }
  } else if (kind === 'fa') {
    const text = inp.value.trim().slice(0, 120);
    if (!text) { msg.textContent = 'Type a response first.'; return; }
    sendMine({fa: {g: m.fid, text}}); msg.textContent = 'Sent! You can change it until the host reveals the responses.';
  }
  try { navigator.vibrate && navigator.vibrate(30); } catch (x) {}
});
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
  const photo = cl && cl.img ? (CD.img && CD.img.key === cl.img && isImgData(CD.img.data) ? `<img class="cimg" src="${esc(CD.img.data)}" alt="Clue photo">` : '<div class="lab">Photo clue (loading the photo…)</div>') : '';
  const clueBox = (withAns) => cl ? `<div class="cclue"><div class="cm"><span>${esc(cat.name)}</span><b>${cl.dd ? 'Daily Double' : '$' + esc(cl.v)}</b></div>${photo}${cl.q ? `<p class="q">${esc(cl.q)}</p>` : ''}${withAns ? `<div><div class="lab">Correct response</div><div class="ansh">${esc(cl.a) || '<span class="mute">No answer saved</span>'}</div></div>` : ''}</div>` : '';
  if (ph === 'lobby') {
    h += `<h2>Lobby</h2><div class="pchips">${d.players.length ? d.players.map(p => `<span>${esc(p.name)}</span>`).join('') : '<span class="mute" style="background:none">No players yet: they join with the code on the TV.</span>'}</div>
      <label>Game to play<select data-c="use">${d.games.map(g => `<option value="${esc(g.id)}"${g.id === d.active ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label>
      <button class="pri big" data-c="start">Start game</button>`;
  } else if (ph === 'board') {
    const rlab = d.hasR2 ? `Round ${st.rnd} · ` : '';
    h += d.left ? `<h2>${rlab}Pick a clue</h2>${d.board.cats.length > 5 ? `<div class="lab">${d.board.cats.length} categories: swipe the board sideways to see them all →</div>` : ''}${boardHTML(d.board, st.used, true)}<div class="lab">Squares marked DD are Daily Doubles (only you can see that).</div>` : `<h2>${rlab}Board cleared!</h2>`;
    const r2Next = d.hasR2 && st.rnd === 1, finNext = d.hasFinal && !r2Next;
    h += `<div class="row"><button data-c="scores">Show leaderboard</button>
      ${r2Next ? `<button class="${d.left ? '' : 'pri big'}" data-c="r2">Start Round 2</button>` : ''}
      ${finNext ? `<button class="${d.left ? '' : 'pri big'}" data-c="fstart">Go to Final Geoparty</button>` : ''}
      <button class="${d.left || r2Next || finNext ? '' : 'pri big'}" data-c="final">End game</button></div>`;
  } else if (ph === 'dd') {
    const who = st.dd && d.players.find(p => p.id === st.dd.pid);
    h += `<h2>Daily Double!</h2>` + clueBox(true);
    if (!who) {
      const ranks = rankList(d.players), sug = st.lastRight && d.players.some(p => p.id === st.lastRight) ? st.lastRight : ranks[0]?.id;
      h += `<div class="lab">Who answers it? Usually whoever got the last clue right.</div>
        <div class="ddpick">${ranks.map(p => `<button class="${p.id === sug ? 'pri' : ''}" data-c="ddpick" data-id="${esc(p.id)}">${esc(p.name)} · ${money(p.score)}${p.id === st.lastRight ? ' (last right)' : ''}</button>`).join('') || '<p class="mute">No players yet.</p>'}</div>`;
    } else {
      const max = Math.max(who.score, d.ddMax);
      h += `<p>Waiting for <b>${esc(who.name)}</b> to type a wager on their phone (up to ${money(max)}).</p>
        <div class="row ddset"><label>Or enter it for them<input id="ddAmt" type="number" inputmode="numeric" min="0" max="${max}"></label><button data-c="ddset">Set wager</button></div>
        <div class="lab">Wrong person?</div><div class="ddpick">${d.players.filter(p => p.id !== who.id).map(p => `<button data-c="ddpick" data-id="${esc(p.id)}">${esc(p.name)}</button>`).join('')}</div>`;
    }
  } else if (ph === 'clue' && st.dd) {
    const who = d.players.find(p => p.id === st.dd.pid), w = +st.dd.wager || 0;
    h += clueBox(true) + `<p><b>${esc(who?.name || '?')}</b> wagered <b>${money(w)}</b>. Read the clue, then judge their answer.</p>
      <div class="row"><button class="ok big" data-c="right" data-id="${esc(st.dd.pid)}">✓ Right +${money(w)}</button><button class="bad big" data-c="wrong" data-id="${esc(st.dd.pid)}">✗ Wrong −${money(w)}</button></div>`;
  } else if (ph === 'fwager') {
    const fin = d.fin || {};
    h += `<h2>Final Geoparty</h2><div class="cclue"><div class="cm"><span>Category</span></div><p class="q">${esc(fin.cat || '')}</p></div>
      <div class="lab">Wagers in: ${d.fwIn.length} of ${d.players.length}</div>
      <div class="pchips">${rankList(d.players).map(p => `<span class="${d.fwIn.includes(p.id) ? 'in' : ''}">${esc(p.name)} ${d.fwIn.includes(p.id) ? '✓' : '…'}</span>`).join('')}</div>
      <p class="mute">Anyone who hasn't wagered when you show the clue wagers $0.</p>
      <button class="pri big" data-c="fclue">Show the Final clue</button>`;
  } else if (ph === 'fclue') {
    const fin = d.fin || {};
    const fphoto = fin.img ? (CD.img && CD.img.key === fin.img && isImgData(CD.img.data) ? `<img class="cimg" src="${esc(CD.img.data)}" alt="Clue photo">` : '<div class="lab">Photo clue (loading the photo…)</div>') : '';
    h += `<div class="cclue"><div class="cm"><span>Final · ${esc(fin.cat || '')}</span></div>${fphoto}${fin.q ? `<p class="q">${esc(fin.q)}</p>` : ''}<div><div class="lab">Correct response</div><div class="ansh">${esc(fin.a || '')}</div></div></div>
      <div class="lab">Responses in: ${d.faIn.length} of ${d.players.length}. The TV shows a ${FINAL_SECONDS}-second bar.</div>
      <button class="pri big" data-c="freveal">Reveal responses</button>`;
  } else if (ph === 'freveal') {
    const fin = d.fin || {}, order = [...d.players].sort((a, b) => a.score - b.score);
    h += `<h2>Final responses</h2><div class="lab">Correct response: <b>${esc(fin.a || '')}</b>. Lowest score first: show each response on the TV, then judge it.</div>`;
    h += order.map(p => {
      const res = st.fres[p.id], w = +st.fw[p.id] || 0, said = st.fa[p.id] || '';
      return `<div class="frow${st.fcur === p.id ? ' cur' : ''}"><div><b>${esc(p.name)}</b> · wagered ${money(w)}<div class="fsaidr">${said ? esc(said) : '<i class="mute">(no response)</i>'}</div></div>
        <div class="fact">${res ? `<span class="${res === 'right' ? 'good' : 'badc'}">${res === 'right' ? '✓ +' : '✗ −'}${money(w)}</span>`
          : st.fcur === p.id ? `<button class="ok" data-c="fjudge" data-id="${esc(p.id)}" data-v="1">✓</button><button class="bad" data-c="fjudge" data-id="${esc(p.id)}" data-v="">✗</button>`
          : `<button data-c="fshow" data-id="${esc(p.id)}">Show</button>`}</div></div>`;
    }).join('');
    h += `<div class="row"><button data-c="fans" ${st.fshowAns ? 'disabled' : ''}>Show correct response on TV</button><button class="pri big" data-c="final">Final scores</button></div>`;
  } else if (ph === 'clue') {
    h += clueBox(true);
    h += `<button class="big ${st.open ? 'bad' : 'ok'}" data-c="toggle">${st.open ? 'Lock buzzers' : 'Unlock buzzers'}</button>`;
    const list = d.buzz;
    h += `<div class="lab">${list.length ? (d.settled ? 'Fastest reaction first' : arr(d.waitFor).length ? `Waiting for slower phones: ${arr(d.waitFor).map(esc).join(', ')}…` : 'Waiting a moment for slower phones…') : st.open ? 'Buzzers open, waiting for buzzes' : 'Read the clue aloud, then unlock.'}</div>`;
    let rank = 0;
    h += list.map(p => {
      if (!p.out) rank++;
      const top = d.settled && !p.out && rank === 1;
      return `<div class="br${top ? ' top' : ''}${p.out ? ' x' : ''}"><span class="rk">${p.out ? '✗' : rank}</span><span>${esc(p.name)}</span><span class="ms">${(p.ms / 1000).toFixed(3)} s${p.lag != null && p.lag >= 1000 ? `<small class="lag" title="How long the unlock took to reach this phone and come back. Their time doesn't include it.">lag ${(p.lag / 1000).toFixed(1)} s</small>` : ''}</span>` +
        (p.out ? '<span></span><span></span>' : `<button class="ok" data-c="right" data-id="${esc(p.id)}" aria-label="${esc(p.name)} is right">✓</button><button class="bad" data-c="wrong" data-id="${esc(p.id)}" aria-label="${esc(p.name)} is wrong">✗</button>`) + '</div>';
    }).join('');
    const outNoBuzz = (st.locked || []).filter(id => !list.some(p => p.id === id)).map(id => d.players.find(p => p.id === id)?.name).filter(Boolean);
    if (outNoBuzz.length) h += `<div class="lab">Out: ${outNoBuzz.map(esc).join(', ')}</div>`;
    const early = Object.entries(st.early || {}).map(([id, n]) => { const p = d.players.find(x => x.id === id); return p ? `${esc(p.name)} ×${n}` : ''; }).filter(Boolean);
    const lags = arr(d.lags);
    if (lags.length) h += `<div class="lags"><div class="lab">Time for the unlock to reach each phone (not counted in buzz times)</div>${lags.map(p =>
      `<span class="${p.lag != null && p.lag >= 1000 ? 'slow' : ''}">${esc(p.name)}: ${p.lag != null ? (p.lag / 1000).toFixed(2) + ' s' : !p.on ? 'offline' : p.buzzed ? 'buzzed' : 'waiting…'}</span>`).join('')}</div>`;
    if (early.length) h += `<div class="lab">Pressed early (−$${EARLY_POINTS} each): ${early.join(', ')}</div>`;
    h += `<div class="row"><button data-c="clearbuzz">Clear buzzes</button><button data-c="nobody">No one, reveal</button></div>`;
  } else if (ph === 'reveal') {
    const w = d.players.find(p => p.id === st.winner), ddw = st.dd && d.players.find(p => p.id === st.dd.pid);
    h += clueBox(true) + `<p>${w ? `<b>${esc(w.name)}</b> got it.` : ddw ? `<b>${esc(ddw.name)}</b> missed the Daily Double.` : 'No one got it.'} The TV shows the answer, then the leaderboard.</p>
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
      return `<div class="pr"><span class="dot${p.on ? ' on' : ''}" title="${p.on ? 'Connected' : 'Offline'}"></span><span>${esc(p.name)}</span><label class="scorein${p.score < 0 ? ' neg' : ''}">$<input type="number" step="1" inputmode="decimal" data-c="setscore" data-id="${esc(p.id)}" value="${p.score}" aria-label="${esc(p.name)}'s score"></label><button data-c="kick" data-id="${esc(p.id)}" class="${kick ? 'bad' : ''}" aria-label="Remove ${esc(p.name)}">${kick ? 'Sure?' : '✕'}</button></div>`;
    }).join('') : '<p class="mute">No players yet.</p>') +
    `<hr><button data-c="showkey" data-v="${st.showKey ? '' : '1'}">${st.showKey ? 'Hide host code on TV' : 'Show host code on TV'}</button>` +
    (ph !== 'lobby' ? `<button data-c="again" class="${cConfirm.again > now ? 'bad' : ''}">${cConfirm.again > now ? 'Tap again: reset scores and go to lobby' : 'Reset game and go to lobby'}</button>` : '') +
    `</details>`;
  const ae = document.activeElement;
  if (ae && (ae.id === 'ddAmt' || ae.dataset?.c === 'setscore') && body.contains(ae)) { body.__h = null; return; }   // don't redraw while you type a wager or a score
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
  if (c === 'showkey' || c === 'fjudge') msg.v = !!b.dataset.v;
  if (c === 'ddset') { const a = $('#ddAmt'); if (!a || a.value === '') return; msg.d = +a.value; }
  sendCmd(msg);
  try { navigator.vibrate && navigator.vibrate(15); } catch (x) {}
});
$('#ctlBody').addEventListener('change', e => {
  if (e.target.dataset.c === 'use') sendCmd({c: 'use', id: e.target.value});
  if (e.target.dataset.c === 'setscore') {   // type a new total, then press Enter or tap away
    const v = e.target.value.trim();
    if (v !== '' && Number.isFinite(+v) && CL.live) sendCmd({c: 'setscore', id: e.target.dataset.id, d: Math.round(+v)});
    else { $('#ctlBody').__h = null; render(); }
  }
});
$('#ctlBody').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.c === 'setscore') { e.preventDefault(); e.target.blur(); } });
$('#ctlBody').addEventListener('focusin', e => { if (e.target.dataset.c === 'setscore') setTimeout(() => e.target.select(), 0); });   // tap a score to replace it
$('#ctlBody').addEventListener('focusout', e => { if (e.target.dataset.c === 'setscore') setTimeout(() => { $('#ctlBody').__h = null; render(); }, 0); });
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
  const fresh = {cur: null, clueId: '', used: [], open: false, round: '', locked: [], reveal: null, winner: null, rnd: 1, dd: null, introAt: 0};
  if (!['lobby', 'final'].includes(S.game.st.phase)) fresh.phase = 'board';   // scores are kept
  S.game.st.rnd = 1;
  if (S.live) sSet(fresh); else { S.game.st = {...S.game.st, ...fresh}; sSave(); }
}
function addGame(name, board) {
  const g = {id: newId(), name: name || 'Untitled game', updated: Date.now(), board};
  GS.list.unshift(g); saveGames(); return g;
}
async function downloadGame(g) {
  const b = clone(g.board);
  const pack = async cl => { if (cl.img) { const x = await IDB.get(cl.img).catch(() => null); if (x) cl.imgData = await blobToDataURL(x); delete cl.img; } };
  const all = []; eachClue(b, cl => all.push(cl));
  for (const cl of all) await pack(cl);
  const blob = new Blob([JSON.stringify({name: g.name, ...b}, null, 2)], {type: 'application/json'});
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
      <div class="gmeta">${esc(gameSummary(g.board))} · edited ${esc(date)}</div>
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
      saveGames(); gMsg(`Deleted "${g.name}".`); renderGames(); gcImages();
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
    if (board) keepPhotos(board, null);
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
    const raw = JSON.parse(await f.text()), src = raw.board || raw;
    const all = []; if (Array.isArray(src.cats)) eachClue(src, cl => cl && all.push(cl));
    for (const cl of all) {
      if (isImgData(cl.imgData)) { const key = 'img_' + newId(); await IDB.put(key, await dataURLToBlob(cl.imgData)); cl.img = key; }
      delete cl.imgData;
    }
    const b = validBoard(src);
    if (!b) throw 0;
    addGame(String(raw.name || f.name.replace(/\.json$/i, '')).slice(0, 60), b);
    gMsg(`Imported "${GS.list[0].name}".`); renderGames();
  } catch (x) { gMsg("That file isn't a game export."); }
});

/* ================================================================ EDITOR */
// E is the whole game being edited; ed is the round on screen (E itself for Round 1, E.r2 for Round 2).
let E = null, ed = null, edTab = 1, edDirty = false, edFor = null;
const blankClue = (r, base = 200) => ({v: (r + 1) * base, q: '', a: ''});
const validClue = (cl, r, base) => ({v: +cl?.v || (r + 1) * base, q: String(cl?.q ?? ''), a: String(cl?.a ?? ''),
  ...(typeof cl?.img === 'string' && cl.img ? {img: cl.img} : {}), ...(cl?.dd ? {dd: true} : {})});
const validCats = (cats, base) => cats.slice(0, MAX_CATS).map(c => ({name: String(c?.name ?? ''), clues: (Array.isArray(c?.clues) ? c.clues : []).slice(0, 6).map((cl, r) => validClue(cl, r, base))}));
function validBoard(b) {
  if (!b || !Array.isArray(b.cats) || !b.cats.length) return null;
  const out = {cats: validCats(b.cats, 200)};
  if (b.r2 && Array.isArray(b.r2.cats) && b.r2.cats.length) out.r2 = {cats: validCats(b.r2.cats, 400)};
  if (b.final && typeof b.final === 'object') out.final = {cat: String(b.final.cat ?? ''), q: String(b.final.q ?? ''), a: String(b.final.a ?? ''), ...(typeof b.final.img === 'string' && b.final.img ? {img: b.final.img} : {})};
  return out;
}
const edGame = () => gameById(GS.editing) || activeGame();
function setTab(t) {
  edTab = t;
  ed = t === 1 ? E : t === 2 ? E.r2 || null : null;
  drawEd();
}
function loadEd() {
  const g = edGame();
  if (edDirty && E && edFor === g.id) { edNote(); return; }
  edDirty = false; edFor = g.id; E = clone(g.board);
  $('#edTitle').value = g.name; $('#edPaste').hidden = true;
  setTab(1); edNote(); $('#edStatus').textContent = 'All changes saved';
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
const photoBox = (img, attrs) => `<div class="edimg">${img ? `<img data-img="${esc(img)}" alt="Clue photo"><button type="button" data-imgdel ${attrs}>Remove photo</button>` : ''}<label class="filebtn">${img ? 'Change photo' : 'Add photo'}<input type="file" accept="image/*" data-imgadd ${attrs}></label></div>`;
function drawEd() {
  const r2 = !!E.r2, fin = !!E.final;
  $('#edTabs').innerHTML = [[1, 'Round 1'], [2, r2 ? 'Round 2' : 'Round 2 (off)'], ['final', fin ? 'Final' : 'Final (off)']]
    .map(([t, l]) => `<button type="button" role="tab" aria-selected="${edTab === t}" class="${edTab === t ? 'on' : ''}" data-tab="${t}">${l}</button>`).join('');
  const sizeOn = !!ed;
  $('#edNL').hidden = $('#edML').hidden = !sizeOn;
  if (edTab === 'final') {
    $('#edGrid').innerHTML = fin ? `<fieldset class="edfinal"><legend>Final Geoparty</legend>
        <p class="mute">Everyone wagers on their phone after seeing the category, then writes a response to this one clue.</p>
        <label>Category<input data-ff="cat" value="${esc(E.final.cat || '')}" placeholder="Category name"></label>
        ${photoBox(E.final.img, 'data-final="1"')}
        <label>Clue<textarea data-ff="q" placeholder="${E.final.img ? 'Text under the photo (optional)' : "Clue (what's read aloud)"}">${esc(E.final.q || '')}</textarea></label>
        <label>Correct response<input data-ff="a" value="${esc(E.final.a || '')}" placeholder="Correct response"></label>
        <button type="button" data-final-off>Remove the Final</button></fieldset>`
      : `<div class="edsetup panel"><h2>No Final round</h2><p>Add one clue that everyone answers at the end, after wagering on their phones.</p><button class="pri" type="button" data-final-on>Add a Final</button></div>`;
    fillImgs($('#edGrid')); return;
  }
  if (!ed) {
    $('#edGrid').innerHTML = `<div class="edsetup panel"><h2>No Round 2</h2><p>Round 2 is a second board that starts when you finish Round 1. Scores carry over, and clue values are usually doubled.</p>
      <button class="pri" type="button" data-r2-on>Set up Round 2</button><p class="mute">It starts with the same number of categories and clues as Round 1, worth $400 to $${(E.cats[0]?.clues.length || 5) * 400}.</p></div>`;
    return;
  }
  const n = ed.cats.length, m = Math.max(1, ...ed.cats.map(c => c.clues.length));
  if (document.activeElement !== $('#edN')) $('#edN').value = n;
  $('#edM').innerHTML = [1, 2, 3, 4, 5, 6].map(i => `<option${i === m ? ' selected' : ''}>${i}</option>`).join('');
  $('#edGrid').innerHTML = ed.cats.map((c, ci) => `<fieldset><legend>Category ${ci + 1}</legend>
    <input data-f="name" data-c="${ci}" value="${esc(c.name)}" placeholder="Category name" aria-label="Category ${ci + 1} name">
    ${c.clues.map((cl, ri) => `<div class="edc${cl.dd ? ' isdd' : ''}"><div class="v">$<input type="number" inputmode="numeric" min="0" step="100" data-f="v" data-c="${ci}" data-r="${ri}" value="${esc(cl.v)}" aria-label="Value">
        <label class="ddbox"><input type="checkbox" data-dd data-c="${ci}" data-r="${ri}"${cl.dd ? ' checked' : ''}> Daily Double</label></div>
      ${photoBox(cl.img, `data-c="${ci}" data-r="${ri}"`)}
      <textarea data-f="q" data-c="${ci}" data-r="${ri}" placeholder="${cl.img ? 'Text under the photo (optional)' : "Clue (what's read aloud)"}" aria-label="Clue">${esc(cl.q)}</textarea>
      <input data-f="a" data-c="${ci}" data-r="${ri}" value="${esc(cl.a)}" placeholder="Correct response" aria-label="Correct response"></div>`).join('')}
  </fieldset>`).join('') + (edTab === 2 ? '<div class="edsetup"><button type="button" data-r2-off>Remove Round 2</button></div>' : '');
  fillImgs($('#edGrid'));
}
const dirty = () => { edDirty = true; $('#edStatus').textContent = 'Unsaved changes'; };
$('#edTabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) setTab(b.dataset.tab === 'final' ? 'final' : +b.dataset.tab); });
$('#edGrid').addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.ff && E.final) { E.final[t.dataset.ff] = t.value; dirty(); return; }
  const f = t.dataset.f; if (!f || !ed) return;
  const c = ed.cats[+t.dataset.c];
  if (f === 'name') c.name = t.value; else c.clues[+t.dataset.r][f] = t.value;
  dirty();
});
$('#edTitle').addEventListener('input', dirty);
$('#edGrid').addEventListener('change', async e => {
  const t = e.target;
  if (t.matches('input[data-dd]')) {
    const cl = ed.cats[+t.dataset.c].clues[+t.dataset.r];
    if (t.checked) cl.dd = true; else delete cl.dd;
    t.closest('.edc').classList.toggle('isdd', t.checked); dirty(); return;
  }
  if (!t.matches('input[data-imgadd]')) return;
  const f = t.files?.[0]; t.value = ''; if (!f) return;
  $('#edStatus').textContent = 'Adding photo…';
  try {
    const small = await shrinkImage(f, 1600, 0.85);
    if (!small) throw new Error('unreadable');
    const key = 'img_' + newId();
    await IDB.put(key, small);
    if (t.dataset.final) E.final.img = key; else ed.cats[+t.dataset.c].clues[+t.dataset.r].img = key;
    dirty(); drawEd();
  } catch (x) {
    $('#edStatus').textContent = "Couldn't read that photo. Try a JPG or PNG (iPhone HEIC photos may need converting first).";
  }
});
$('#edGrid').addEventListener('click', e => {
  const t = e.target;
  if (t.closest('[data-imgdel]')) {
    const b = t.closest('[data-imgdel]');
    if (b.dataset.final) delete E.final.img; else delete ed.cats[+b.dataset.c].clues[+b.dataset.r].img;
    dirty(); drawEd();
  } else if (t.closest('[data-r2-on]')) {
    const n = E.cats.length, m = Math.max(1, ...E.cats.map(c => c.clues.length));
    E.r2 = {cats: Array.from({length: n}, () => ({name: '', clues: Array.from({length: m}, (_, r) => blankClue(r, 400))}))};
    dirty(); setTab(2);
  } else if (t.closest('[data-r2-off]')) {
    if (!t.dataset.sure) { t.dataset.sure = '1'; t.textContent = 'Click again to delete all of Round 2'; t.classList.add('bad'); return; }
    delete E.r2; dirty(); setTab(2);
  } else if (t.closest('[data-final-on]')) {
    E.final = {cat: '', q: '', a: ''}; dirty(); drawEd();
  } else if (t.closest('[data-final-off]')) {
    if (!t.dataset.sure) { t.dataset.sure = '1'; t.textContent = 'Click again to delete the Final'; t.classList.add('bad'); return; }
    delete E.final; dirty(); drawEd();
  }
});
function resizeEd() {
  if (!ed) return;
  const n = clampCats($('#edN').value), m = +$('#edM').value, base = edTab === 2 ? 400 : 200;
  $('#edN').value = n;
  while (ed.cats.length < n) ed.cats.push({name: '', clues: []});
  ed.cats.length = n;
  ed.cats.forEach(c => { while (c.clues.length < m) c.clues.push(blankClue(c.clues.length, base)); c.clues.length = m; });
  dirty(); drawEd();
}
$('#edN').addEventListener('change', resizeEd);
$('#edM').addEventListener('change', resizeEd);
function save() {
  const g = gameById(edFor);
  if (!g) { $('#edStatus').textContent = 'This game was deleted. Go back to Games.'; return; }
  const cleanCats = cats => cats.map(c => ({name: c.name.trim(), clues: c.clues.map(cl => ({v: +cl.v || 0, q: String(cl.q).trim(), a: String(cl.a).trim(), ...(cl.img ? {img: cl.img} : {}), ...(cl.dd ? {dd: true} : {})}))}));
  const b = {cats: cleanCats(E.cats)};
  if (E.r2) b.r2 = {cats: cleanCats(E.r2.cats)};
  if (E.final) b.final = {cat: String(E.final.cat || '').trim(), q: String(E.final.q || '').trim(), a: String(E.final.a || '').trim(), ...(E.final.img ? {img: E.final.img} : {})};
  g.board = b;
  g.name = $('#edTitle').value.trim() || 'Untitled game';
  g.updated = Date.now(); saveGames();
  edDirty = false;
  if (g.id === GS.active) { S.board = g.board; if (tabRole === 'tv') broadcast(); }
  const warn = [];
  if (E.r2 && !hasR2(b)) warn.push("Round 2 has no clues yet, so it won't be played.");
  if (E.final && !hasFinal(b)) warn.push("The Final has no clue yet, so it won't be played.");
  $('#edStatus').textContent = 'Saved' + (g.id === GS.active && tabRole === 'tv' ? ' — the TV board is updated' : '') + (warn.length ? '. ' + warn.join(' ') : '');
}
$('#edSave').addEventListener('click', save);
addEventListener('keydown', e => { if (view === 'edit' && (e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save(); } });
$('#edPasteBtn').addEventListener('click', () => {
  $('#edPaste').hidden = false; $('#edPasteText').value = toText(E); $('#edPastePreview').textContent = ''; $('#edPasteText').focus();
});
$('#edPasteText').addEventListener('input', () => previewText($('#edPasteText').value, $('#edPastePreview')));
$('#edPasteCancel').addEventListener('click', () => { $('#edPaste').hidden = true; });
$('#edPasteApply').addEventListener('click', () => {
  const b = previewText($('#edPasteText').value, $('#edPastePreview'));
  if (!b || !b.cats.length) { $('#edPastePreview').innerHTML = '<span class="warn">Nothing to apply yet.</span>'; return; }
  E = keepPhotos(b, E); dirty(); $('#edPaste').hidden = true; setTab(edTab);
  $('#edStatus').textContent = 'Applied — press Save to keep it';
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
