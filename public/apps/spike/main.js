// SPIKE ARENA client: connection, prediction, Volleyball-Legends-style controls and HUD.
import { VolleyScene } from './scene.js';
import {
  RULES, TEAMS, ROLES, SPECIAL, createPlayer, createBall, stepPlayer, stepBall,
  applyHit, aimTarget, predictLanding, servePosition, jump, ballInReach, clamp, teamSide,
  startDive, activateAbility, nearNetBlock,
} from './shared/rules.js';

const $ = (sel) => document.querySelector(sel);
const el = {
  menu: $('#menu'), menuStatus: $('#menu-status'), join: $('#join'), name: $('#player-name'),
  room: $('#room-code'), modes: document.querySelectorAll('.mode-chip'), roles: document.querySelectorAll('.role-card'),
  hud: $('#hud'), scoreA: $('#score-a'), scoreB: $('#score-b'), serveA: $('#serve-a'), serveB: $('#serve-b'),
  phase: $('#phase-text'), target: $('#score-target'), roleLabel: $('#role-label'),
  abilityFill: $('#ability-fill'), abilityLabel: $('#ability-label'),
  touches: document.querySelectorAll('#touches i'), ping: $('#net-ping'), fps: $('#net-fps'), roomLabel: $('#room-label'),
  gauge: $('#serve-gauge'), gaugeFill: $('#serve-gauge-fill'), gaugeMark: $('#serve-gauge-mark'),
  hint: $('#hint'), callout: $('#callout'), toast: $('#toast'),
  vignette: $('#vignette'), matchPoint: $('#match-point'), rallyTicker: $('#rally-ticker'), rallySec: $('#rally-sec'),
  result: $('#result'), resultTitle: $('#result-title'), resultScore: $('#result-score'),
  resultSub: $('#result-sub'), rematch: $('#rematch'), leave: $('#leave'),
  stick: $('#stick'), knob: $('#stick-knob'), jumpBtn: $('#btn-jump'), hitBtn: $('#btn-hit'),
  setBtn: $('#btn-set'), diveBtn: $('#btn-dive'), abilityBtn: $('#btn-ability'),
  touch: $('#touch-controls'), sound: $('#btn-sound'), exit: $('#btn-exit'), invite: $('#invite'),
};

const app = {
  ws: null,
  id: 0,
  team: 0,
  slot: 0,
  code: '',
  role: 'spiker',
  seats: 2,
  joined: false,
  wanted: false,
  retry: null,
  seq: 0,
  roster: [],
  ships: new Map(),
  me: null,
  ball: createBall(),
  phase: 'serve',
  score: [0, 0],
  serving: 0,
  serverId: 0,
  touches: 0,
  lastHitId: 0,
  aim: { x: 0, z: 4.5 },
  gauge: { active: false, value: 0, dir: 1, since: 0 },
  tossSent: false,
  specialWanted: false,
  lastLocalHit: 0,
  pendingJump: false,
  keys: new Set(),
  touchMove: { x: 0, y: 0 },
  lastInputSent: 0,
  ping: 0,
  fps: 60,
  frames: 0,
  fpsAt: performance.now(),
  soundOn: true,
  toastTimer: 0,
  calloutTimer: 0,
  rallyStart: 0,
  landing: null,
  danger: 0,
  lastBeat: 0,
};

let scene = null;

/* ------------------------------------------------------------------ sound */

class Sfx {
  constructor() {
    this.ctx = null;
    this.noise = null;
  }

  ensure() {
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      const len = Math.floor(this.ctx.sampleRate * 0.5);
      const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
      this.noise = buffer;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  tone(freq, dur, type = 'sine', gain = 0.08, slide = 0) {
    if (!app.soundOn) return;
    this.ensure();
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), this.ctx.currentTime + dur);
    g.gain.setValueAtTime(gain, this.ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + dur);
    osc.connect(g).connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + dur);
  }

  noiseHit(gain = 0.18, freq = 900, dur = 0.16) {
    if (!app.soundOn) return;
    this.ensure();
    if (!this.ctx || !this.noise) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    filter.Q.value = 0.9;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(filter).connect(g).connect(this.ctx.destination);
    src.start();
    src.stop(this.ctx.currentTime + dur);
  }

  hit(kind, special) {
    if (kind === 'spike') {
      this.tone(special ? 220 : 320, 0.16, 'sawtooth', 0.07, -180);
      this.tone(72, 0.26, 'sine', special ? 0.16 : 0.1, -26);
      this.noiseHit(special ? 0.34 : 0.22, 1600, 0.2);
    } else if (kind === 'serve') {
      this.tone(520, 0.12, 'triangle', 0.06, -220);
      this.noiseHit(0.12, 1200, 0.12);
    } else if (kind === 'block') {
      this.tone(140, 0.2, 'square', 0.07, -60);
      this.noiseHit(0.3, 500, 0.24);
    } else if (kind === 'dive') {
      this.noiseHit(0.16, 340, 0.2);
    } else {
      this.noiseHit(0.14, 750, 0.14);
    }
  }

  point(mine) {
    this.tone(mine ? 660 : 220, 0.22, 'triangle', 0.09, mine ? 240 : -80);
    setTimeout(() => this.tone(mine ? 880 : 180, 0.28, 'triangle', 0.07, 120), 110);
    this.cheer();
  }

  /** Continuous crowd bed; level 0..1 raises the roar as a rally gets tense. */
  crowdStart() {
    this.ensure();
    if (!this.ctx || this.crowdGain) return;
    const len = Math.floor(this.ctx.sampleRate * 2);
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      data[i] = last * 3.2;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 780;
    const g = this.ctx.createGain();
    g.gain.value = 0.015;
    src.connect(lp).connect(g).connect(this.ctx.destination);
    src.start();
    this.crowdGain = g;
  }

  crowd(level) {
    if (!this.crowdGain || !app.soundOn) return;
    const t = this.ctx.currentTime;
    if (t - (this.lastCrowd || 0) < 0.2) return;
    this.lastCrowd = t;
    this.crowdGain.gain.setTargetAtTime(0.012 + level * 0.075, t, 0.3);
  }

  cheer() {
    if (!this.crowdGain || !app.soundOn) return;
    const t = this.ctx.currentTime;
    this.crowdGain.gain.cancelScheduledValues(t);
    this.crowdGain.gain.setValueAtTime(0.16, t);
    this.crowdGain.gain.setTargetAtTime(0.03, t + 0.7, 0.8);
  }

  heartbeat() {
    this.tone(56, 0.14, 'sine', 0.1, -14);
    setTimeout(() => this.tone(48, 0.12, 'sine', 0.07, -10), 140);
  }

  perfect() {
    this.tone(1180, 0.16, 'sine', 0.06, 320);
  }

  ability() {
    this.tone(420, 0.5, 'sawtooth', 0.05, 620);
    setTimeout(() => this.tone(880, 0.4, 'sine', 0.05, 240), 90);
  }
}

const sfx = new Sfx();

/* -------------------------------------------------------------- connection */

function connect() {
  const name = (el.name.value || '').trim();
  const room = (el.room.value || 'COURT').trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'COURT';
  app.role = document.querySelector('.role-card.selected')?.dataset.role || 'spiker';
  app.seats = Number(document.querySelector('.mode-chip.selected')?.dataset.mode || 2);
  app.code = room;
  app.wanted = true;
  el.menuStatus.textContent = '코트에 입장하는 중…';
  el.join.disabled = true;

  if (app.ws) { try { app.ws.onclose = null; app.ws.close(); } catch { /* ignore */ } }
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const query = new URLSearchParams({ room, name, role: app.role, mode: String(app.seats) });
  let ws;
  try {
    ws = new WebSocket(`${proto}//${location.host}/api/spike/ws?${query}`, 'spike');
  } catch {
    el.menuStatus.textContent = '연결을 만들 수 없습니다.';
    el.join.disabled = false;
    return;
  }
  app.ws = ws;

  ws.onopen = () => {
    el.menuStatus.textContent = '선수 입장 대기 중…';
    const debug = new URLSearchParams(location.search).has('debug') ? '&debug=1' : '';
    history.replaceState(null, '', `?room=${encodeURIComponent(room)}&mode=${app.seats}${debug}`);
  };

  ws.onmessage = async (event) => {
    let msg;
    try {
      const raw = typeof event.data === 'string' ? event.data : await event.data.text();
      msg = JSON.parse(raw);
    } catch { return; }
    receive(msg);
  };

  ws.onclose = () => {
    app.ws = null;
    if (!app.wanted) return;
    el.menuStatus.textContent = '연결이 끊겼습니다. 다시 연결하는 중…';
    clearTimeout(app.retry);
    app.retry = setTimeout(() => { if (app.wanted) connect(); }, 1800);
  };

  ws.onerror = () => {
    el.menuStatus.textContent = '서버에 연결할 수 없습니다.';
    el.join.disabled = false;
  };
}

function send(obj) {
  if (!app.ws || app.ws.readyState !== 1) return;
  app.ws.send(JSON.stringify(obj));
}

function receive(msg) {
  if (msg.t === 'welcome') {
    app.id = msg.id;
    app.team = msg.team;
    app.slot = msg.slot;
    app.code = msg.code;
    app.seats = msg.seats || app.seats;
    app.roster = msg.roster || [];
    app.role = msg.role || app.role;
    app.joined = true;
    app.me = createPlayer(msg.id, msg.name, msg.team, msg.slot, app.role, false);
    app.ball = createBall();
    app.phase = msg.ph || 'serve';
    app.score = msg.score || [0, 0];
    el.join.disabled = false;
    el.menuStatus.textContent = '';
    el.menu.hidden = true;
    el.hud.hidden = false;
    el.result.hidden = true;
    el.roomLabel.textContent = msg.code;
    el.target.textContent = `${RULES.target}점`;
    scene.setTeam(msg.team);
    scene.setRoster(app.roster);
    syncShips();
    toast(`${TEAMS[msg.team].name} 팀 입장 · ${app.seats}v${app.seats}${app.roster.some((p) => p.bot) ? ' · AI 선수 충원' : ''}`);
    sfx.tone(520, 0.14, 'triangle', 0.05, 180);
    sfx.crowdStart();
    sfx.crowd(0.28);
    return;
  }
  if (msg.t === 'roster') {
    app.roster = msg.list || [];
    scene.setRoster(app.roster);
    syncShips();
    return;
  }
  if (msg.t === 'pong') {
    if (typeof msg.ts === 'number') app.ping = Math.max(0, Math.round(performance.now() - msg.ts));
    return;
  }
  if (msg.t === 'err') {
    app.wanted = false;
    el.menu.hidden = false;
    el.menuStatus.textContent = msg.msg || '접속이 거부되었습니다.';
    el.join.disabled = false;
    return;
  }
  if (msg.t === 'miss') {
    const why = msg.reason;
    if (why === 'jump') showCallout('점프하고 스파이크!', 'info', 800);
    else if (why === 'double') showCallout('연속 터치 금지', 'bad', 800);
    else if (why === 'touches') showCallout('터치 초과', 'bad', 800);
    else if (why === 'reach') showCallout('공이 멀다', 'bad', 600);
    else showCallout('지금은 안 됩니다', 'bad', 600);
    return;
  }
  if (msg.t === 's') receiveSnapshot(msg);
}

function syncShips() {
  const ids = new Set(app.roster.map((p) => p.id));
  for (const id of [...app.ships.keys()]) if (!ids.has(id)) app.ships.delete(id);
  for (const p of app.roster) {
    if (!app.ships.has(p.id)) {
      app.ships.set(p.id, {
        id: p.id, team: p.team, role: p.role, x: 0, z: 0, y: 0, vx: 0, vz: 0,
        grounded: true, meter: 0, ability: false, dive: false,
        tx: 0, tz: 0, ty: 0, tMeter: 0, tAbility: false, tDive: false,
      });
    }
    const ship = app.ships.get(p.id);
    ship.team = p.team;
    ship.role = p.role;
  }
}

function receiveSnapshot(snap) {
  const prevPhase = app.phase;
  app.phase = snap.ph;
  if (snap.ph === 'rally' && prevPhase !== 'rally') app.rallyStart = performance.now();
  if (snap.ph === 'point' || snap.ph === 'over') { app.rallyStart = 0; app.danger = 0; }
  app.score = snap.sc;
  app.serving = snap.srv;
  app.serverId = snap.srvId;
  app.touches = snap.tou;
  if (snap.ph !== 'serve') app.gauge.active = false;
  if (!app.gauge.active) app.tossSent = !!snap.toss;

  const now = performance.now();
  const recentHit = now - app.lastLocalHit < 320;
  const b = snap.b;
  if (snap.held) {
    app.ball.x = b[0];
    app.ball.y = b[1];
    app.ball.z = b[2];
    app.ball.vx = 0; app.ball.vy = 0; app.ball.vz = 0;
    app.ball.held = true;
  } else if (!recentHit || Math.hypot(app.ball.x - b[0], app.ball.y - b[1], app.ball.z - b[2]) > 2.4) {
    app.ball.x = b[0]; app.ball.y = b[1]; app.ball.z = b[2];
    app.ball.vx = b[3]; app.ball.vy = b[4]; app.ball.vz = b[5];
    app.ball.held = false;
  } else {
    app.ball.x += (b[0] - app.ball.x) * 0.08;
    app.ball.y += (b[1] - app.ball.y) * 0.08;
    app.ball.z += (b[2] - app.ball.z) * 0.08;
  }

  for (const p of snap.pl) {
    const [id, team, slot, x, z, y, yaw, meter, grounded, ability, dive] = p;
    if (id === app.id && app.me) {
      const err = Math.hypot(app.me.x - x, app.me.z - z);
      if (err > 1.5) {
        app.me.x = x; app.me.z = z; app.me.y = y; app.me.vx = 0; app.me.vz = 0;
      } else {
        app.me.x += (x - app.me.x) * 0.16;
        app.me.z += (z - app.me.z) * 0.16;
      }
      app.me.y = Math.max(0, y);
      app.me.meter = meter;
      app.me.abilityActive = !!ability;
      app.me.team = team;
      app.me.slot = slot;
      continue;
    }
    let ship = app.ships.get(id);
    if (!ship) {
      ship = {
        id, team, role: 'spiker', x, z, y, vx: 0, vz: 0, grounded: true, meter, ability: !!ability, dive: !!dive,
        tx: x, tz: z, ty: y, tMeter: meter, tAbility: !!ability, tDive: !!dive,
      };
      app.ships.set(id, ship);
    }
    ship.team = team;
    ship.slot = slot;
    ship.tx = x; ship.tz = z; ship.ty = y;
    ship.tMeter = meter;
    ship.tAbility = !!ability;
    ship.tDive = !!dive;
    ship.grounded = !!grounded;
    if (Math.hypot(ship.x - x, ship.z - z) > 6) {
      ship.x = x; ship.z = z; ship.y = y;
    }
  }

  for (const ev of snap.ev || []) handleEvent(ev);
}

/* ----------------------------------------------------------------- events */

function handleEvent(ev) {
  if (ev.e === 'hit') {
    scene.fxHit({ id: ev.id, team: ev.team, kind: ev.kind || ev.type, special: ev.special, x: ev.x, y: ev.y, z: ev.z });
    sfx.hit(ev.kind || ev.type, ev.special);
    if (ev.id === app.id) {
      app.lastLocalHit = performance.now();
      if (ev.perfect) {
        showCallout('완벽한 타이밍!', 'good', 850);
        sfx.perfect();
      }
      if (ev.special) showCallout(ROLES[app.role].ability, 'super', 1200);
    }
    return;
  }
  if (ev.e === 'point') {
    const mine = ev.team === app.team;
    app.score = ev.score;
    const why = ev.reason === 'out' ? '아웃' : ev.reason === 'floor' ? '' : ev.reason || '';
    showCallout(`${TEAMS[ev.team].name} 득점${why ? ` · ${why}` : ''}`, mine ? 'good' : 'bad', 1500);
    scene.fxPoint(ev.team);
    sfx.point(mine);
    if (!mine) {
      el.hud.classList.remove('flash-red');
      void el.hud.offsetWidth;
      el.hud.classList.add('flash-red');
    }
    return;
  }
  if (ev.e === 'serve') {
    app.gauge.active = false;
    app.tossSent = false;
    if (ev.id === app.id) showCallout('서브!', 'info', 900);
    return;
  }
  if (ev.e === 'ability') {
    if (ev.id === app.id) {
      showCallout(ROLES[app.role].ability, 'super', 1300);
      sfx.ability();
    } else {
      toast(`${ev.role ? ROLES[ev.role]?.name || '상대' : '상대'}의 능력 발동!`);
    }
    return;
  }
  if (ev.e === 'dive') {
    if (ev.id === app.id) scene.fxDive(app.me.x, app.me.z, app.team);
    return;
  }
  if (ev.e === 'over') {
    const mine = ev.team === app.team;
    el.result.hidden = false;
    el.resultTitle.textContent = mine ? '승리!' : '패배';
    el.resultTitle.dataset.win = mine ? '1' : '0';
    el.resultScore.textContent = `${ev.score[0]} : ${ev.score[1]}`;
    el.resultSub.textContent = `${TEAMS[ev.team].name} 팀이 세트를 가져갔습니다.`;
    showCallout(mine ? 'VICTORY' : 'DEFEAT', mine ? 'good' : 'bad', 2400);
    sfx.point(mine);
    return;
  }
  if (ev.e === 'restart') {
    el.result.hidden = true;
    showCallout('새 세트', 'info', 1400);
    return;
  }
  if (ev.e === 'join' && !ev.bot) toast(`${ev.name} 님이 입장했습니다`);
  if (ev.e === 'leave' && !ev.bot) toast(`${ev.name} 님이 나갔습니다`);
}

let calloutTimeout = 0;
function showCallout(text, kind = 'info', ms = 1200) {
  el.callout.textContent = text;
  el.callout.className = `callout show ${kind}`;
  clearTimeout(calloutTimeout);
  calloutTimeout = setTimeout(() => { el.callout.className = 'callout'; }, ms);
}

let toastTimeout = 0;
function toast(text) {
  el.toast.textContent = text;
  el.toast.classList.add('show');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => el.toast.classList.remove('show'), 2600);
}

/* ------------------------------------------------------------------ input */

function inputVector() {
  let forward = 0;
  let right = 0;
  if (app.keys.has('w') || app.keys.has('arrowup')) forward += 1;
  if (app.keys.has('s') || app.keys.has('arrowdown')) forward -= 1;
  if (app.keys.has('d') || app.keys.has('arrowright')) right += 1;
  if (app.keys.has('a') || app.keys.has('arrowleft')) right -= 1;
  forward += -app.touchMove.y;
  right += app.touchMove.x;
  const side = teamSide(app.team);
  return {
    mx: clamp(right * (side < 0 ? 1 : -1), -1, 1),
    mz: clamp(forward * side, -1, 1),
  };
}

function bindInput() {
  window.addEventListener('keydown', (e) => {
    const key = e.key.toLowerCase();
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) e.preventDefault();
    if (e.repeat) return;
    if (key === ' ') app.pendingJump = true;
    if (key === 'q') secondaryAction();
    if (key === 'control' || key === 'x') diveAction();
    if (key === 'f') abilityAction();
    app.keys.add(key);
  });
  window.addEventListener('keyup', (e) => app.keys.delete(e.key.toLowerCase()));
  window.addEventListener('blur', () => app.keys.clear());

  const canvas = $('#scene');
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (!app.joined) return;
    sfx.ensure();
    if (e.pointerType === 'touch') updateAimFromPointer(e.clientX, e.clientY);
    primaryAction();
  });
  canvas.addEventListener('pointermove', (e) => {
    updateAimFromPointer(e.clientX, e.clientY);
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  el.stick.addEventListener('pointerdown', (e) => {
    el.stick.setPointerCapture(e.pointerId);
    moveStick(e);
  });
  el.stick.addEventListener('pointermove', (e) => { if (e.buttons) moveStick(e); });
  const endStick = () => { app.touchMove.x = 0; app.touchMove.y = 0; el.knob.style.transform = 'translate(-50%, -50%)'; };
  el.stick.addEventListener('pointerup', endStick);
  el.stick.addEventListener('pointercancel', endStick);

  const tap = (node, fn) => node?.addEventListener('pointerdown', (e) => { e.preventDefault(); fn(); });
  tap(el.jumpBtn, () => { app.pendingJump = true; });
  tap(el.hitBtn, primaryAction);
  tap(el.setBtn, secondaryAction);
  tap(el.diveBtn, diveAction);
  tap(el.abilityBtn, abilityAction);
}

function moveStick(e) {
  const rect = el.stick.getBoundingClientRect();
  const dx = (e.clientX - rect.left - rect.width / 2) / (rect.width / 2);
  const dy = (e.clientY - rect.top - rect.height / 2) / (rect.height / 2);
  const len = Math.hypot(dx, dy) || 1;
  const k = Math.min(1, len) / len;
  app.touchMove.x = dx * k;
  app.touchMove.y = dy * k;
  el.knob.style.transform = `translate(calc(-50% + ${dx * k * 34}px), calc(-50% + ${dy * k * 34}px))`;
}

function updateAimFromPointer(clientX, clientY) {
  const point = scene.aimFromScreen(clientX, clientY);
  if (!point) return;
  app.aim = aimTarget(app.team, point);
}

/* ---------------------------------------------------------------- actions */

function localState() {
  return {
    phase: app.phase,
    serverId: app.serverId,
    touches: app.touches,
    lastHitId: app.lastHitId,
    ball: app.ball,
    lastHitTeam: -1,
    players: app.roster.map((p) => ({ id: p.id, team: p.team })),
  };
}

function primaryAction() {
  if (!app.joined || !app.me) return;
  if (app.phase === 'serve') {
    if (app.serverId !== app.id) return;
    if (!app.gauge.active) {
      // First press: toss the ball and start the power gauge.
      app.gauge.active = true;
      app.gauge.value = 0;
      app.gauge.dir = 1;
      app.gauge.since = performance.now();
      app.tossSent = true;
      send({ t: 'toss' });
      sfx.tone(380, 0.12, 'triangle', 0.05, 160);
      return;
    }
    // Second press: strike with whatever power the needle is on.
    const power = app.gauge.value;
    app.gauge.active = false;
    sendHit('serve', power, true);
    return;
  }
  if (app.phase !== 'rally') return;
  if (app.me.grounded) sendHit('bump', 0.6);
  else sendHit('spike', 0.85);
}

function secondaryAction() {
  if (!app.joined || !app.me || app.phase !== 'rally') return;
  if (app.me.grounded) sendHit('set', 0.7);
  else sendHit('block', 0.85);
}

function diveAction() {
  if (!app.joined || !app.me || app.phase !== 'rally') return;
  const st = localState();
  if (!startDive(st, app.me, Date.now())) return;
  send({ t: 'dive' });
  scene.fxDive(app.me.x, app.me.z, app.team);
  sfx.hit('dive');
}

function abilityAction() {
  if (!app.joined || !app.me) return;
  if (app.me.meter < SPECIAL.max || app.me.abilityActive) {
    if (app.me.abilityActive) showCallout('능력 사용 대기 중', 'info', 700);
    else showCallout('능력 게이지 부족', 'info', 700);
    return;
  }
  if (!activateAbility(app.me, Date.now())) return;
  send({ t: 'ability' });
  showCallout(`${ROLES[app.role].ability} 발동!`, 'super', 1200);
  sfx.ability();
}

function sendHit(kind, power, isServe = false) {
  if (!app.me) return;
  const st = localState();
  if (!isServe) {
    const reachable = kind === 'block'
      ? nearNetBlock(app.me, app.ball) || ballInReach(app.me, app.ball, 1.4)
      : ballInReach(app.me, app.ball, 1.45);
    if (!reachable) {
      showCallout(kind === 'block' ? '블록 위치가 아닙니다' : '공이 멀다', 'bad', 650);
      return;
    }
    if (kind === 'spike' && app.me.grounded) {
      showCallout('점프하고 스파이크!', 'info', 800);
      return;
    }
  }
  const result = applyHit(st, app.me, kind, app.aim, power, app.me.abilityActive, Date.now());
  if (!result.ok) {
    if (result.reason === 'touches') showCallout('터치 초과', 'bad', 700);
    else if (result.reason === 'double') showCallout('연속 터치 금지', 'bad', 800);
    else if (result.reason === 'jump') showCallout('점프하고 스파이크!', 'info', 800);
    else if (result.reason === 'side') showCallout('내 코트의 공만 칠 수 있습니다', 'bad', 800);
    else showCallout('지금은 안 됩니다', 'bad', 650);
    return;
  }
  app.lastLocalHit = performance.now();
  send({ t: 'hit', seq: ++app.seq, kind, aim: { x: app.aim.x, z: app.aim.z }, power });
  scene.fxHit({
    id: app.id, team: app.team, kind: result.kind, special: result.special,
    x: app.ball.x, y: app.ball.y, z: app.ball.z,
  });
  sfx.hit(result.kind, result.special);
}

/* ------------------------------------------------------------------- loop */

function frame(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - (frame.last || now)) / 1000));
  frame.last = now;

  if (app.gauge.active) {
    const span = RULES.serveGaugeMs;
    app.gauge.value = 0.5 - 0.5 * Math.cos(((now - app.gauge.since) / span) * Math.PI * 2);
  }

  if (app.joined && app.me) {
    const input = inputVector();
    const wantJump = app.pendingJump;
    if (now - app.lastInputSent > 32) {
      app.lastInputSent = now;
      send({ t: 'in', seq: ++app.seq, mx: input.mx, mz: input.mz, j: wantJump ? 1 : 0 });
      app.pendingJump = false;
    }

    const frozen = app.phase === 'point' || app.phase === 'over';
    if (!frozen) {
      if (app.phase === 'serve' && app.serverId === app.id) {
        stepPlayer(app.me, { mx: input.mx * 0.5, mz: 0, now: Date.now() }, dt);
        app.me.z = servePosition(app.team, app.slot).z;
        app.me.y = 0;
        app.me.grounded = true;
      } else {
        if (wantJump) jump(app.me);
        stepPlayer(app.me, { ...input, now: Date.now() }, dt);
      }
      if (!app.ball.held) stepBall(app.ball, dt);
    }

    if (now - (app.pingAt || 0) > 2500) {
      app.pingAt = now;
      send({ t: 'ping', ts: now });
    }
  }

  const k = 1 - Math.exp(-16 * dt);
  for (const ship of app.ships.values()) {
    ship.x += (ship.tx - ship.x) * k;
    ship.z += (ship.tz - ship.z) * k;
    ship.y += (ship.ty - ship.y) * k;
    ship.meter += (ship.tMeter - ship.meter) * k * 0.4;
    ship.ability = ship.tAbility;
    ship.dive = ship.tDive;
  }

  const players = [];
  for (const entry of app.roster) {
    if (entry.id === app.id && app.me) {
      players.push({
        id: app.id, team: app.team, role: app.role,
        x: app.me.x, z: app.me.z, y: app.me.y,
        vx: app.me.vx, vz: app.me.vz, grounded: app.me.grounded,
        meter: app.me.meter, ability: app.me.abilityActive,
        dive: app.me.diveUntil > Date.now(),
      });
      continue;
    }
    const ship = app.ships.get(entry.id);
    if (!ship) continue;
    players.push({
      id: entry.id, team: ship.team, role: ship.role,
      x: ship.x, z: ship.z, y: ship.y,
      vx: 0, vz: 0, grounded: ship.grounded, meter: ship.meter,
      ability: ship.ability, dive: ship.dive,
    });
  }

  const landing = app.ball.held ? null : predictLanding(app.ball, 2.4);
  app.landing = landing;
  const incoming = landing && !app.ball.held && landing.side === app.team && landing.t < 1.15;
  app.danger = incoming ? clamp(1 - landing.t / 1.15, 0, 1) : 0;
  if (app.danger > 0.5 && now - app.lastBeat > 380) {
    app.lastBeat = now;
    sfx.heartbeat();
  }
  const rally = app.rallyStart ? Math.min(0.35, (now - app.rallyStart) / 14000) : 0;
  sfx.crowd(0.3 + rally + app.danger * 0.45);

  scene.update(dt, {
    players,
    selfId: app.id,
    ball: app.ball,
    aim: app.aim,
    landing,
    phase: app.phase,
  });

  updateHud(now);
  requestAnimationFrame(frame);
}

/* -------------------------------------------------------------------- HUD */

function updateHud(now) {
  if (!app.joined) return;
  el.scoreA.textContent = app.score[0];
  el.scoreB.textContent = app.score[1];
  el.serveA.hidden = app.serving !== 0;
  el.serveB.hidden = app.serving !== 1;
  el.hud.style.setProperty('--danger', (app.danger || 0).toFixed(2));

  const live = app.phase === 'rally' && app.rallyStart > 0;
  el.rallyTicker.hidden = !live;
  if (live) el.rallySec.textContent = ((now - app.rallyStart) / 1000).toFixed(1);

  const matchPoint = Math.max(app.score[0], app.score[1]) >= RULES.target - 1 && app.phase !== 'over';
  el.matchPoint.hidden = !matchPoint;
  if (matchPoint) {
    const leading = app.score[app.team] >= app.score[1 - app.team];
    el.matchPoint.textContent = leading ? 'MATCH POINT' : '위기 · 상대 매치 포인트';
  }

  let phaseText;
  if (app.phase === 'serve') {
    if (app.serverId === app.id) phaseText = app.gauge.active ? '파워를 맞춰 다시 클릭!' : '내 서브 · 클릭으로 토스';
    else phaseText = `${TEAMS[app.serving]?.name || ''} 서브`;
  } else if (app.phase === 'rally') phaseText = '랠리';
  else if (app.phase === 'point') phaseText = '득점!';
  else phaseText = '세트 종료';
  if (el.phase.textContent !== phaseText) el.phase.textContent = phaseText;

  const role = ROLES[app.role] || ROLES.spiker;
  if (el.roleLabel.textContent !== role.name) el.roleLabel.textContent = role.name;

  const meter = Math.round(app.me?.meter || 0);
  el.abilityFill.style.width = `${Math.min(100, meter)}%`;
  el.abilityFill.dataset.ready = meter >= 100 && !app.me?.abilityActive ? '1' : '0';
  if (app.me?.abilityActive) el.abilityLabel.textContent = `${role.ability} 준비`;
  else el.abilityLabel.textContent = meter >= 100 ? 'F 능력 발동' : `${meter}%`;

  const left = Math.max(0, RULES.maxTouches - app.touches);
  el.touches.forEach((dot, i) => { dot.dataset.on = i < left ? '1' : '0'; });

  el.gauge.hidden = !app.gauge.active;
  if (app.gauge.active) {
    el.gaugeFill.style.width = `${Math.round(app.gauge.value * 100)}%`;
    el.gaugeMark.style.left = `${Math.round(app.gauge.value * 100)}%`;
  }

  const canHit = app.phase === 'rally';
  let hint = '';
  if (app.phase === 'serve' && app.serverId === app.id) {
    hint = app.gauge.active ? '원하는 파워에서 클릭! (오른쪽일수록 강한 서브)' : '클릭으로 공을 토스하세요';
  } else if (app.phase === 'serve') {
    hint = '상대 서브를 기다리는 중…';
  } else if (canHit && ballInReach(app.me, app.ball, 1.4)) {
    hint = app.me.grounded ? '클릭 범프 · Q 세트' : '클릭 스파이크 · Q 블록';
  } else if (canHit) {
    hint = '공 아래로 이동 · Ctrl 다이브 · Space 점프';
  }
  if (el.hint.textContent !== hint) el.hint.textContent = hint;

  el.ping.textContent = `${app.ping}ms`;
  el.fps.textContent = `${app.fps}fps`;

  app.frames++;
  if (now - app.fpsAt > 500) {
    app.fps = Math.round((app.frames * 1000) / (now - app.fpsAt));
    app.frames = 0;
    app.fpsAt = now;
  }
}

/* ------------------------------------------------------------------- boot */

function boot() {
  scene = new VolleyScene($('#scene'));
  if (new URLSearchParams(location.search).has('debug')) window.__spike = { app, scene };

  const savedName = (() => { try { return localStorage.getItem('win11web.spike.name') || ''; } catch { return ''; } })();
  if (savedName) el.name.value = savedName;
  const params = new URLSearchParams(location.search);
  const room = (params.get('room') || 'COURT').toUpperCase();
  el.room.value = /^[A-Z0-9]{1,8}$/.test(room) ? room : 'COURT';
  el.invite.textContent = `${location.origin}/apps/spike/?room=${el.room.value}`;

  el.roles.forEach((card) => {
    card.addEventListener('click', () => {
      el.roles.forEach((c) => c.classList.remove('selected'));
      card.classList.add('selected');
      app.role = card.dataset.role;
      sfx.tone(440, 0.08, 'sine', 0.04, 80);
    });
  });
  const modeParam = Number(params.get('mode'));
  if (modeParam >= 1 && modeParam <= 4) app.seats = modeParam;
  el.modes.forEach((chip) => {
    chip.classList.toggle('selected', Number(chip.dataset.mode) === app.seats);
    chip.addEventListener('click', () => {
      el.modes.forEach((c) => c.classList.remove('selected'));
      chip.classList.add('selected');
      app.seats = Number(chip.dataset.mode) || 2;
      sfx.tone(520, 0.07, 'sine', 0.04, 60);
    });
  });

  el.join.addEventListener('click', () => {
    try { localStorage.setItem('win11web.spike.name', el.name.value.trim()); } catch { /* private mode */ }
    sfx.ensure();
    connect();
  });
  el.name.addEventListener('keydown', (e) => { if (e.key === 'Enter') el.join.click(); });

  el.rematch.addEventListener('click', () => {
    send({ t: 'rematch' });
    el.resultSub.textContent = '재대결을 기다리는 중…';
  });
  el.leave.addEventListener('click', () => {
    app.wanted = false;
    if (app.ws) app.ws.close();
    app.joined = false;
    app.me = null;
    app.ships.clear();
    el.result.hidden = true;
    el.hud.hidden = true;
    el.menu.hidden = false;
    el.join.disabled = false;
    scene.setRoster([]);
  });
  el.exit.addEventListener('click', () => el.leave.click());

  el.sound.addEventListener('click', () => {
    app.soundOn = !app.soundOn;
    el.sound.dataset.on = app.soundOn ? '1' : '0';
    el.sound.textContent = app.soundOn ? '소리 켜짐' : '소리 꺼짐';
    if (app.soundOn) sfx.tone(660, 0.1, 'sine', 0.05, 120);
  });

  if (matchMedia('(pointer: coarse)').matches) {
    el.touch.hidden = false;
    el.hint.textContent = '왼쪽 스틱 이동 · 오른쪽 버튼으로 점프/타격/세트/다이브';
  }

  bindInput();
  window.addEventListener('resize', () => scene.resize());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      app.keys.clear();
      app.gauge.active = false;
      app.pendingJump = false;
    }
  });

  requestAnimationFrame(frame);
}

boot();
