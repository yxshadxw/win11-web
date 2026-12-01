// SPIKE ARENA online matches, modelled on Volleyball Legends' flow: authoritative
// 30 Hz volleyball, 20 Hz snapshots, 3-touch rallies, two-stage serves, style abilities.
import { randomInt } from 'node:crypto';
import { upgrade } from './websocket.mjs';
import {
  BALL, RULES, TEAMS, SPECIAL, ROLES, createPlayer, createBall, stepPlayer, stepBall,
  applyHit, tossServe, autoServe, activateAbility, startDive, divePickup, rallyWinner, scorePoint,
  resetRally, botThink, jump, teamSide, servePosition, clamp,
} from './public/apps/spike/shared/rules.js';

const TICK_MS = 1000 / 30;
const SNAPSHOT_MS = 1000 / 20;
const PUBLIC_ROOM = 'COURT';
const BOT_ROLES = ['spiker', 'setter', 'blocker', 'libero'];

const rooms = new Map();
const joinsByIp = new Map();
let nextId = 1;
let ticker = null;

const nowMs = () => Date.now();
const r2 = (n) => Math.round(n * 100) / 100;
const r3 = (n) => Math.round(n * 1000) / 1000;

const sanitizeRoom = (code) => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
const sanitizeName = (name) => String(name || '')
  .replace(/[\u0000-\u001f<>]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, 14);

function send(ws, msg) {
  if (!ws) return;
  try {
    if (ws.bufferedAmount > 512 * 1024) return;
    const text = JSON.stringify(msg);
    if (ws.sendText) ws.sendText(text);
    else ws.send(text);
  } catch { /* socket already closed */ }
}

function broadcastHumans(room, msg) {
  for (const h of room.humans.values()) if (h.ready) send(h.ws, msg);
}

function roster(room) {
  return room.state.players.map((p) => ({
    id: p.id, name: p.name, team: p.team, slot: p.slot, role: p.role, bot: !!p.bot,
  }));
}

function pushEvent(room, event) {
  room.events.push(event);
  if (room.events.length > 140) room.events.splice(0, room.events.length - 140);
}

function roomOf(code, seats) {
  let room = rooms.get(code);
  if (!room) {
    room = {
      code,
      seats: clamp(Number(seats) || 2, 1, 4),
      humans: new Map(),
      bots: new Map(),
      events: [],
      lastSnap: 0,
      createdAt: nowMs(),
    };
    room.state = {
      phase: 'serve',
      score: [0, 0],
      serving: 0,
      serverId: 0,
      touches: 0,
      lastHitTeam: -1,
      lastHitId: 0,
      players: [],
      ball: createBall(),
      seats: room.seats,
      serveAt: 0,
      tossAt: 0,
      phaseEndsAt: 0,
      winner: -1,
      rally: 0,
    };
    rooms.set(code, room);
  }
  return room;
}

function seatRoom(room) {
  const st = room.state;
  const seats = room.seats;
  const humans = [...room.humans.values()];
  const teams = Array.from({ length: 2 }, () => []);
  for (const h of humans) {
    let team = teams[0].length <= teams[1].length ? 0 : 1;
    if (teams[team].length >= seats) team = 1 - team;
    if (teams[team].length >= seats) continue;
    teams[team].push(h);
  }
  for (const h of humans) {
    const team = teams[0].includes(h) ? 0 : 1;
    h.team = team;
    h.slot = teams[team].indexOf(h);
    h.color = TEAMS[team].color;
    h.yaw = team === 0 ? 0 : Math.PI;
  }

  const next = [...humans];
  let botIndex = 0;
  for (let team = 0; team < 2; team++) {
    for (let slot = 0; slot < seats; slot++) {
      const human = teams[team][slot];
      if (human) continue;
      const key = `${team}:${slot}`;
      let bot = room.bots.get(key);
      if (!bot) {
        const id = 30_000 + nextId++;
        const role = BOT_ROLES[(slot + team * 2) % BOT_ROLES.length];
        bot = createPlayer(id, `AI ${ROLES[role].name}`, team, slot, role, true);
        bot.ws = null;
        bot.ready = true;
        bot.input = { mx: 0, mz: 0 };
        room.bots.set(key, bot);
        pushEvent(room, { e: 'join', id: bot.id, name: bot.name, team, bot: true });
      }
      bot.team = team;
      bot.slot = slot;
      botIndex++;
      next.push(bot);
    }
  }
  for (const [key, bot] of [...room.bots]) {
    const [team, slot] = key.split(':').map(Number);
    if (teams[team][slot] || slot >= seats) {
      room.bots.delete(key);
      pushEvent(room, { e: 'leave', id: bot.id, name: bot.name, team });
    }
  }
  st.players = next;
  broadcastHumans(room, { t: 'roster', list: roster(room) });
}

function pickServer(room, team) {
  const st = room.state;
  const last = st.players.find((p) => p.id === st.lastHitId && p.team === team);
  if (last) return last.id;
  const candidates = st.players.filter((p) => p.team === team);
  if (!candidates.length) return 0;
  const humans = candidates.filter((p) => !p.bot);
  const pool = humans.length ? humans : candidates;
  return pool[randomInt(pool.length)].id;
}

function startServe(room) {
  const st = room.state;
  st.lastHitTeam = -1;
  st.lastHitId = 0;
  st.serverId = pickServer(room, st.serving);
  resetRally(st);
  st.serveAt = nowMs();
  st.phaseEndsAt = 0;
  pushEvent(room, { e: 'serve', id: st.serverId, team: st.serving });
}

function awardPoint(room, team, reason) {
  const st = room.state;
  if (st.phase === 'point' || st.phase === 'over') return;
  st.phase = 'point';
  st.phaseEndsAt = nowMs() + RULES.pointPause * 1000;
  const result = scorePoint(st, team);
  st.serving = team;
  st.serverId = pickServer(room, team);
  pushEvent(room, { e: 'point', team, reason, score: [...st.score], x: r2(st.ball.x), z: r2(st.ball.z) });
  if (result.over) {
    st.phase = 'over';
    st.phaseEndsAt = nowMs() + RULES.matchPause * 1000;
    st.winner = result.leader;
    st.serving = result.leader;
    pushEvent(room, { e: 'over', team: result.leader, score: [...st.score] });
  }
}

function restartMatch(room) {
  const st = room.state;
  st.score = [0, 0];
  st.serving = 0;
  st.winner = -1;
  st.lastHitTeam = -1;
  st.lastHitId = 0;
  st.rally = 0;
  startServe(room);
  pushEvent(room, { e: 'restart' });
}

function ballNear(player, ball) {
  return Math.hypot(ball.x - player.x, ball.y - (player.y + 1.55), ball.z - player.z) <= 2.45;
}

function pushHitEvent(room, p, res) {
  const ball = room.state.ball;
  pushEvent(room, {
    e: 'hit', id: p.id, team: p.team, kind: res.kind, type: res.kind,
    perfect: res.perfect, special: res.special, power: r2(res.power || 0),
    x: r2(ball.x), y: r2(ball.y), z: r2(ball.z),
  });
}

function handleHit(room, player, msg) {
  const st = room.state;
  const now = nowMs();
  if (st.phase !== 'serve' && st.phase !== 'rally') return { ok: false, reason: 'phase' };
  let kind = String(msg.kind || 'bump');
  if (!['serve', 'bump', 'set', 'spike', 'block'].includes(kind)) kind = 'bump';

  if (st.phase === 'serve') {
    if (st.serverId !== player.id || kind !== 'serve') {
      send(player.ws, { t: 'miss', seq: msg.seq || 0, reason: 'notserver' });
      return { ok: false, reason: 'notserver' };
    }
    if (!st.tossAt) tossServe(st, now);
    if (now < st.tossAt + 80) return { ok: false, reason: 'toss' };
  } else if (!ballNear(player, st.ball)) {
    send(player.ws, { t: 'miss', seq: msg.seq || 0, reason: 'reach' });
    return { ok: false, reason: 'reach' };
  }

  const abilityAvailable = player.abilityActive;
  const res = applyHit(st, player, kind, msg.aim, msg.power, abilityAvailable, now);
  if (!res.ok) {
    send(player.ws, { t: 'miss', seq: msg.seq || 0, reason: res.reason });
    return res;
  }
  if (st.phase === 'serve') st.phase = 'rally';
  st.rally += 1;
  pushHitEvent(room, player, res);
  return res;
}

function stepRoom(room, now) {
  const st = room.state;
  if (!st.players.length) return;
  const dt = TICK_MS / 1000;
  // Self-heal: a room seated before it had a server must not stall on the serve phase.
  if (st.phase === 'serve' && !st.players.some((p) => p.id === st.serverId)) startServe(room);

  if (st.phase === 'serve') {
    const server = st.players.find((p) => p.id === st.serverId);
    if (server) {
      const rise = st.tossAt ? Math.min(1, (now - st.tossAt) / RULES.serveTossMs) : 0;
      st.ball.x = server.x + 0.45;
      st.ball.z = server.z - teamSide(server.team) * 0.55;
      st.ball.y = 1.9 + rise * 1.2;
      st.ball.vx = 0; st.ball.vy = 0; st.ball.vz = 0;
      st.ball.held = true;
    }
    if (now >= st.serveAt + RULES.serveWindow * 1000) {
      const res = autoServe(st, now);
      if (res && res.ok) {
        st.phase = 'rally';
        const server2 = st.players.find((p) => p.id === st.serverId);
        if (server2) pushHitEvent(room, server2, res);
      }
    }
  } else if (st.phase === 'rally') {
    const crossed = stepBall(st.ball, dt);
    if (crossed) {
      st.touches = 0;
      st.lastHitId = 0;
    }
    if (st.ball.y <= BALL.r && st.ball.y > -4) {
      awardPoint(room, rallyWinner(st, st.ball.x, st.ball.z), 'floor');
    } else if (Math.abs(st.ball.x) > 26 || Math.abs(st.ball.z) > 26) {
      awardPoint(room, st.lastHitTeam === 0 ? 1 : 0, 'out');
    } else if (now - (st.rallyStart || now) > 40_000) {
      awardPoint(room, st.lastHitTeam === 0 ? 1 : 0, 'timeout');
    }
  } else if (st.phase === 'point') {
    if (now >= st.phaseEndsAt) startServe(room);
  } else if (st.phase === 'over') {
    if (now >= st.phaseEndsAt) restartMatch(room);
  }

  for (const p of st.players) {
    if (p.abilityActive && now > p.abilityAt + SPECIAL.lifeMs) p.abilityActive = false;
    if (st.phase === 'serve' && p.id === st.serverId) {
      if (p.bot) {
        const brain = botThink(st, p, now);
        stepPlayer(p, { ...brain.input, now }, dt);
        if (brain.kind === 'serve') {
          if (p.meter >= SPECIAL.max) activateAbility(p, now);
          const res = applyHit(st, p, 'serve', brain.aim, brain.power, p.abilityActive, now);
          if (res.ok) {
            st.phase = 'rally';
            pushHitEvent(room, p, res);
          }
        }
      } else {
        stepPlayer(p, { mx: (p.input?.mx || 0) * 0.5, mz: 0, now }, dt);
      }
      const home = servePosition(p.team, p.slot);
      p.z = home.z;
      p.y = 0;
      p.grounded = true;
      continue;
    }

    if (p.bot) {
      const brain = botThink(st, p, now);
      p.input = brain.input;
      if (brain.input.jump) jump(p);
      if (brain.dive) startDive(st, p, now);
      stepPlayer(p, { ...brain.input, now }, dt);
      if (brain.kind) {
        if (brain.ability && p.meter >= SPECIAL.max) activateAbility(p, now);
        const res = applyHit(st, p, brain.kind, brain.aim, brain.power, p.abilityActive, now);
        if (res.ok) {
          if (st.phase === 'serve') st.phase = 'rally';
          st.rally += 1;
          pushHitEvent(room, p, res);
        }
      }
    } else {
      if (p.input?.jump) {
        jump(p);
        p.input.jump = false;
      }
      stepPlayer(p, { ...(p.input || { mx: 0, mz: 0 }), now }, dt);
    }

    if (p.diveUntil && now <= p.diveUntil + 90) {
      if (divePickup(st, p, now)) {
        pushEvent(room, {
          e: 'hit', id: p.id, team: p.team, kind: 'dive', type: 'dive',
          x: r2(st.ball.x), y: r2(st.ball.y), z: r2(st.ball.z), perfect: false, special: false,
        });
        if (st.phase === 'serve') st.phase = 'rally';
      }
    }
  }

  if (st.phase === 'rally' && !st.rallyStart) st.rallyStart = now;
  if (st.phase !== 'rally') st.rallyStart = 0;

  if (now - room.lastSnap >= SNAPSHOT_MS) {
    room.lastSnap = now;
    sendSnapshot(room, now);
  }
}

function sendSnapshot(room, now) {
  const st = room.state;
  const pl = st.players.map((p) => [
    p.id, p.team, p.slot, r2(p.x), r2(p.z), r2(p.y), r3(p.yaw),
    Math.round(p.meter), p.grounded ? 1 : 0, p.abilityActive ? 1 : 0,
    now < p.diveUntil ? 1 : 0,
  ]);
  const b = st.ball;
  const events = room.events;
  room.events = [];
  const base = {
    t: 's',
    ts: now,
    ph: st.phase,
    sc: st.score,
    srv: st.serving,
    srvId: st.serverId,
    tou: st.touches,
    held: b.held ? 1 : 0,
    toss: st.tossAt ? 1 : 0,
    b: [r2(b.x), r2(b.y), r2(b.z), r2(b.vx), r2(b.vy), r2(b.vz)],
    pl,
    ev: events,
    seats: room.seats,
    left: st.phase === 'point' || st.phase === 'over'
      ? Math.max(0, Math.ceil((st.phaseEndsAt - now) / 1000))
      : Math.max(0, Math.ceil((st.serveAt + RULES.serveWindow * 1000 - now) / 1000)),
  };
  for (const h of room.humans.values()) if (h.ready) send(h.ws, base);
}

function join(roomCode, name, role, seats, ws) {
  const code = sanitizeRoom(roomCode) || PUBLIC_ROOM;
  const room = roomOf(code, seats);
  if (room.humans.size >= room.seats * 2) {
    return { error: '코트가 가득 찼습니다. 다른 방 코드를 쓰세요.' };
  }
  const used = new Set([...room.humans.values()].map((h) => h.name));
  let finalName = sanitizeName(name) || `선수 ${100 + randomInt(0, 900)}`;
  if (used.has(finalName)) {
    for (let i = 2; i < 40; i++) {
      const candidate = `${finalName.slice(0, 12)} ${i}`;
      if (!used.has(candidate)) { finalName = candidate; break; }
    }
  }
  const id = nextId++;
  const player = createPlayer(id, finalName, 0, 0, ROLES[role] ? role : 'spiker', false);
  player.ws = ws;
  player.ready = false;
  player.input = { mx: 0, mz: 0, jump: false };
  player.joinedAt = nowMs();
  player.lastSeq = 0;
  room.humans.set(id, player);
  seatRoom(room);
  player.color = TEAMS[player.team].color;

  if (!room.state.serveAt) {
    room.state.serving = 0;
    startServe(room);
  } else {
    const st = room.state;
    if (st.phase === 'rally') awardPoint(room, st.lastHitTeam === 0 ? 1 : 0, 'join');
    if (st.phase !== 'point' && st.phase !== 'over') startServe(room);
  }
  pushEvent(room, { e: 'join', id: player.id, name: player.name, team: player.team, bot: false });

  player.ready = true;
  send(ws, {
    t: 'welcome',
    id,
    code,
    name: finalName,
    team: player.team,
    slot: player.slot,
    role: player.role,
    seats: room.seats,
    roster: roster(room),
    score: room.state.score,
    ph: room.state.phase,
  });
  ensureTicker();
  return { room, player };
}

function leave(player) {
  const room = player.room;
  if (!room || room.humans.get(player.id) !== player) return;
  room.humans.delete(player.id);
  const st = room.state;
  pushEvent(room, { e: 'leave', id: player.id, name: player.name, team: player.team, bot: false });
  if (room.humans.size === 0) {
    rooms.delete(room.code);
    return;
  }
  seatRoom(room);
  if (st.phase === 'rally') awardPoint(room, st.lastHitTeam === 0 ? 1 : 0, 'leave');
  startServe(room);
}

function onMessage(room, player, raw) {
  let msg;
  try { msg = JSON.parse(String(raw)); } catch { return; }
  if (!msg || typeof msg !== 'object') return;
  if (msg.t === 'in') {
    const seq = Number(msg.seq) || 0;
    if (seq && seq <= player.lastSeq) return;
    if (seq) player.lastSeq = seq;
    player.input = {
      mx: clamp(Number(msg.mx) || 0, -1, 1),
      mz: clamp(Number(msg.mz) || 0, -1, 1),
      jump: !!msg.j,
    };
    return;
  }
  if (msg.t === 'toss') {
    if (room.state.phase === 'serve' && room.state.serverId === player.id) tossServe(room.state, nowMs());
    return;
  }
  if (msg.t === 'hit') {
    handleHit(room, player, msg);
    return;
  }
  if (msg.t === 'dive') {
    if (startDive(room.state, player, nowMs())) {
      pushEvent(room, { e: 'dive', id: player.id, team: player.team });
    }
    return;
  }
  if (msg.t === 'ability') {
    if (activateAbility(player, nowMs())) {
      pushEvent(room, { e: 'ability', id: player.id, team: player.team, role: player.role });
    }
    return;
  }
  if (msg.t === 'ping') {
    send(player.ws, { t: 'pong', ts: msg.ts, sv: nowMs() });
    return;
  }
  if (msg.t === 'role' && ROLES[msg.role]) {
    player.role = msg.role;
    broadcastHumans(room, { t: 'roster', list: roster(room) });
    return;
  }
  if (msg.t === 'rematch') {
    player.rematch = true;
    const humans = [...room.humans.values()];
    if (humans.every((h) => h.rematch)) {
      for (const h of humans) h.rematch = false;
      restartMatch(room);
    }
  }
}

function tick() {
  const now = nowMs();
  for (const room of [...rooms.values()]) {
    if (room.humans.size === 0) { rooms.delete(room.code); continue; }
    try { stepRoom(room, now); } catch (err) { console.warn('[spike] tick error', err); }
  }
  if (rooms.size === 0 && ticker) {
    clearInterval(ticker);
    ticker = null;
  }
}

function ensureTicker() {
  if (ticker) return;
  ticker = setInterval(tick, TICK_MS);
  if (ticker.unref) ticker.unref();
}

export function handleSpikeSocket(req, socket, head, ip) {
  const { searchParams } = new URL(req.url, 'http://local');
  const room = sanitizeRoom(searchParams.get('room')) || PUBLIC_ROOM;
  const name = searchParams.get('name');
  const role = searchParams.get('role');
  const seats = clamp(Number(searchParams.get('mode')) || 2, 1, 4);

  const ws = upgrade(req, socket, head, { protocol: 'spike' });
  if (!ws) return;

  const key = `${ip}|${room}`;
  const bucket = joinsByIp.get(key) || { at: 0, count: 0 };
  if (nowMs() - bucket.at > 10_000) { bucket.at = nowMs(); bucket.count = 0; }
  bucket.count++;
  joinsByIp.set(key, bucket);
  if (bucket.count > 8) {
    send(ws, { t: 'err', msg: '연결이 너무 잦습니다. 잠시 후 다시 시도하세요.' });
    ws.close();
    return;
  }

  const result = join(room, name, role, seats, ws);
  if (result.error) {
    send(ws, { t: 'err', msg: result.error });
    ws.close();
    return;
  }
  const { player, room: joined } = result;
  player.room = joined;
  player.ip = ip;

  ws.onmessage = (data) => {
    try { onMessage(joined, player, data); } catch { /* never kill the room over a frame */ }
  };
  ws.onclose = () => leave(player);
}

export const __test = {
  rooms, roomOf, seatRoom, stepRoom, startServe, awardPoint, join, handleHit, ballNear, getRoom: roomOf,
};
