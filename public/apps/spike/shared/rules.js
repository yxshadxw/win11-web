// Shared volleyball rules for SPIKE ARENA, modelled on the flow of Roblox's
// Volleyball Legends: three touches, no consecutive touches with teammates, a two-stage
// serve power gauge, LMB bump/spike, Q set/block, Ctrl dive and an F "style" ability.
// Imported by both the browser and the server, so no DOM/THREE here.

export const COURT = {
  halfW: 4.5,
  halfD: 9,
  netH: 2.43,
  attack: 3,
  postX: 4.85,
  freeX: 5.6,
  freeBack: 10.6,
};

export const BALL = { r: 0.14, gravity: -11.5, drag: 0.04, maxSpeed: 42 };

export const MOVE = {
  speed: 6.4,
  accel: 46,
  jump: 5.7,
  gravity: -14.5,
  reachHigh: 1.55,
  diveSpeed: 8.5,
  diveMs: 420,
  diveReach: 2.15,
};

export const ROLES = {
  spiker: {
    id: 'spiker', name: '스파이커', short: 'SP', power: 1.16, speed: 1.0, jump: 1.02, reach: 1.0,
    ability: '번개 스파이크', abilityDesc: '다음 스파이크가 번개를 두르고 강해집니다',
  },
  setter: {
    id: 'setter', name: '세터', short: 'ST', power: 0.94, speed: 1.04, jump: 1.0, reach: 1.08,
    ability: '완벽한 세트', abilityDesc: '다음 세트가 공격하기 좋은 위치로 정확히 떠오릅니다',
  },
  blocker: {
    id: 'blocker', name: '블로커', short: 'BL', power: 1.0, speed: 0.96, jump: 1.16, reach: 1.05,
    ability: '철벽 블록', abilityDesc: '다음 블록의 범위와 반발력이 커집니다',
  },
  libero: {
    id: 'libero', name: '리베로', short: 'LB', power: 0.92, speed: 1.1, jump: 0.98, reach: 1.2,
    ability: '질풍 다이브', abilityDesc: '다음 다이브가 훨씬 멀리, 더 낮게 닿습니다',
  },
};

export const RULES = {
  target: 15,
  winBy: 2,
  cap: 25,
  maxTouches: 3,
  serveTossMs: 900,
  serveGaugeMs: 1150,
  serveWindow: 9,
  pointPause: 2.0,
  matchPause: 8,
  oppositeDoubleTouch: true,
};

export const TEAMS = [
  { id: 0, name: '코발트', color: 0x2f6bff, accent: 0x9bd2ff, side: -1 },
  { id: 1, name: '앰버', color: 0xffa229, accent: 0xffe08a, side: 1 },
];

export const SPECIAL = {
  max: 100,
  bump: 9,
  set: 11,
  spike: 16,
  block: 20,
  perfect: 8,
  passive: 0.8,
  lifeMs: 14000,
};

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export function teamSide(team) {
  return team === 0 ? -1 : 1;
}

/* ------------------------------------------------------------------ court */

export function homePosition(team, slot, seats = 4) {
  const side = teamSide(team);
  const layouts = {
    1: [{ x: 0, z: 4.6 }],
    2: [{ x: -2.1, z: 4.6 }, { x: 2.1, z: 4.6 }],
    3: [{ x: -2.2, z: 3.2 }, { x: 2.2, z: 3.2 }, { x: 0, z: 7.2 }],
    4: [{ x: -2.2, z: 2.4 }, { x: 2.2, z: 2.4 }, { x: -2.2, z: 6.6 }, { x: 2.2, z: 6.6 }],
  };
  const rows = layouts[clamp(seats, 1, 4)] || layouts[4];
  const row = rows[slot % rows.length];
  return { x: row.x, z: side * row.z };
}

export function servePosition(team, slot) {
  const side = teamSide(team);
  const x = slot % 2 === 0 ? -1.6 : 1.6;
  return { x, z: side * (COURT.halfD + 0.75) };
}

export function inCourt(x, z) {
  return Math.abs(x) <= COURT.halfW && Math.abs(z) <= COURT.halfD;
}

/* --------------------------------------------------------------- players */

export function createPlayer(id, name, team, slot, role, bot = false) {
  const home = homePosition(team, slot);
  return {
    id, name, team, slot,
    role: ROLES[role] ? role : 'spiker',
    bot,
    x: home.x, z: home.z, y: 0,
    vx: 0, vz: 0, vy: 0,
    grounded: true,
    yaw: team === 0 ? 0 : Math.PI,
    meter: 0,
    abilityActive: false,
    abilityAt: 0,
    diveUntil: 0,
    diveDir: { x: 0, z: 0 },
    lastActionAt: 0,
    lastAction: '',
    hits: 0,
    color: TEAMS[team].color,
  };
}

export function createBall() {
  return { x: 0, y: 1.2, z: 0, vx: 0, vy: 0, vz: 0, held: true, live: false, lastHitTeam: -1, lastHitId: 0 };
}

export function clampPlayerToCourt(p) {
  const side = teamSide(p.team);
  const minZ = side < 0 ? -COURT.freeBack : 0.55;
  const maxZ = side < 0 ? -0.55 : COURT.freeBack;
  p.z = clamp(p.z, minZ, maxZ);
  p.x = clamp(p.x, -COURT.freeX, COURT.freeX);
}

export function stepPlayer(p, input, dt) {
  const role = ROLES[p.role] || ROLES.spiker;
  const speed = MOVE.speed * role.speed;
  const mx = clamp(input.mx || 0, -1, 1);
  const mz = clamp(input.mz || 0, -1, 1);
  const len = Math.hypot(mx, mz);
  const tx = len > 1 ? (mx / len) * speed : mx * speed;
  const tz = len > 1 ? (mz / len) * speed : mz * speed;
  const diving = p.diveUntil && p.diveUntil > input.now;
  const accel = MOVE.accel * (diving ? 0.2 : p.grounded ? 1 : 0.45) * dt;

  if (diving) {
    p.vx = p.diveDir.x * MOVE.diveSpeed;
    p.vz = p.diveDir.z * MOVE.diveSpeed;
  } else {
    p.vx += clamp(tx - p.vx, -accel, accel);
    p.vz += clamp(tz - p.vz, -accel, accel);
  }
  if (p.grounded && !diving) {
    const drag = Math.exp(-8 * dt);
    p.vx *= drag;
    p.vz *= drag;
  }

  p.x += p.vx * dt;
  p.z += p.vz * dt;

  if (!p.grounded) {
    p.vy += MOVE.gravity * dt;
    p.y += p.vy * dt;
    if (p.y <= 0) {
      p.y = 0;
      p.vy = 0;
      p.grounded = true;
    }
  }

  if (Math.abs(p.vx) > 0.4 || Math.abs(p.vz) > 0.4) {
    if (!diving) p.yaw = Math.atan2(p.vx, p.vz);
  }
  clampPlayerToCourt(p);
  if (p.meter < SPECIAL.max && !p.abilityActive) {
    p.meter = Math.min(SPECIAL.max, p.meter + SPECIAL.passive * dt);
  }
  return p;
}

export function jump(p) {
  if (!p.grounded) return false;
  const role = ROLES[p.role] || ROLES.spiker;
  p.vy = MOVE.jump * role.jump;
  p.grounded = false;
  p.y = 0.001;
  return true;
}

export function startDive(state, p, now) {
  if (!p.grounded || now - p.lastActionAt < 350) return false;
  const side = teamSide(p.team);
  // Dive toward the ball if it is on this side, otherwise straight ahead.
  let dx = state.ball.x - p.x;
  let dz = state.ball.z - p.z;
  const len = Math.hypot(dx, dz) || 1;
  if (len < 0.4 || state.ball.z * side < -1) {
    dx = 0;
    dz = side * 0.2;
  }
  const dl = Math.hypot(dx, dz) || 1;
  p.diveDir = { x: dx / dl, z: dz / dl };
  p.diveUntil = now + MOVE.diveMs;
  p.lastActionAt = now;
  p.lastAction = 'dive';
  return true;
}

export function contactSphere(p) {
  const role = ROLES[p.role] || ROLES.spiker;
  return { x: p.x, y: p.y + MOVE.reachHigh, z: p.z, r: 1.52 * role.reach };
}

export function ballInReach(p, ball, scale = 1) {
  const s = contactSphere(p);
  const d = Math.hypot(ball.x - s.x, ball.y - s.y, ball.z - s.z);
  return d <= s.r * scale;
}

export function onOwnSide(p, ball) {
  return ball.z * teamSide(p.team) >= -0.35;
}

export function nearNetBlock(p, ball) {
  return Math.abs(ball.z) < 1.35 && ball.y > COURT.netH - 0.35 && Math.abs(p.z) < 1.7 && p.y > 0.05;
}

/* ----------------------------------------------------------------- hits */

export function launchVelocity(from, target, time) {
  const t = Math.max(0.18, time);
  return {
    vx: (target.x - from.x) / t,
    vy: (target.y - from.y - 0.5 * BALL.gravity * t * t) / t,
    vz: (target.z - from.z) / t,
  };
}

export function aimTarget(team, aim) {
  const side = teamSide(team);
  const x = clamp(Number(aim?.x) || 0, -COURT.halfW - 1.2, COURT.halfW + 1.2);
  const z = Number(aim?.z) || 0;
  if (z * side >= 0) return { x, z: -side * Math.max(1.2, Math.abs(z) || 4) };
  return { x, z: clamp(z, -COURT.halfD - 1.5, COURT.halfD + 1.5) };
}

export function touchTiming(p, ball) {
  const s = contactSphere(p);
  const d = Math.hypot(ball.x - s.x, ball.y - s.y, ball.z - s.z);
  return { distance: d, perfect: d < s.r * 0.42, timing: clamp(1 - d / (s.r * 1.25), 0, 1) };
}

/** Flight time for a serve that clears the net and lands on `target`. */
export function serveFlightTime(ball, target, fromY) {
  const dz = target.z - ball.z;
  if (Math.abs(dz) < 0.5) return 1.15;
  const k = Math.abs(ball.z / dz);
  const clearance = COURT.netH + 0.18;
  const num = clearance - fromY - k * (0.3 - fromY);
  const den = 0.5 * BALL.gravity * k * (1 - k) * -1; // gravity is negative: -g/2 * k(1-k)
  if (den <= 0.0001) return 1.1;
  const tMin = Math.sqrt(Math.max(0.05, num / den));
  return clamp(tMin * 1.18, 0.8, 2.1);
}

export function applyHit(state, p, kind, aim, power = 0.6, useAbility = false, now = 0) {
  const ball = state.ball;
  const role = ROLES[p.role] || ROLES.spiker;
  const side = teamSide(p.team);
  const teamMates = state.players.filter((q) => q.team === p.team).length;
  const pw = clamp(Number(power) || 0, 0, 1);
  const timing = touchTiming(p, ball);
  const ability = !!useAbility && p.abilityActive;
  const target = aimTarget(p.team, aim);
  let launch;
  let special = false;

  if (kind !== 'serve') {
    if (kind === 'block') {
      if (!nearNetBlock(p, ball)) return { ok: false, reason: 'block' };
    } else {
      if (!onOwnSide(p, ball)) return { ok: false, reason: 'side' };
      if (state.touches >= RULES.maxTouches) return { ok: false, reason: 'touches' };
      if (state.touches > 0 && state.lastHitId === p.id && teamMates > 1) return { ok: false, reason: 'double' };
    }
  }
  if (now - (p.lastActionAt || 0) < 110) return { ok: false, reason: 'spam' };

  const timingK = timing.perfect ? 0.94 : 1 + (1 - timing.timing) * 0.07;

  if (kind === 'serve') {
    const y0 = Math.max(1.6, ball.y);
    const t = serveFlightTime(ball, target, y0) * (1.12 - pw * 0.22) * timingK / role.power;
    launch = launchVelocity({ x: ball.x, y: y0, z: ball.z }, { x: target.x, y: 0.35, z: target.z }, t);
    state.touches = 1;
  } else if (kind === 'spike') {
    if (p.grounded) return { ok: false, reason: 'jump' };
    if (ball.y < 1.55) return { ok: false, reason: 'low' };
    special = ability && (p.role === 'spiker' || p.role === 'blocker');
    const t = (0.46 - pw * 0.1) * timingK * (special ? 0.78 : 1) / role.power;
    launch = launchVelocity(ball, { x: target.x, y: 0.3, z: target.z }, t);
    state.touches += 1;
  } else if (kind === 'block') {
    special = ability && p.role === 'blocker';
    const reachX = special ? 1.9 : 1.35;
    const target2 = {
      x: clamp(ball.x * 0.3, -COURT.halfW, COURT.halfW),
      y: 0.35,
      z: -side * (special ? 5.6 : 4.4),
    };
    launch = launchVelocity(ball, target2, special ? 0.4 : 0.58);
    state.touches = 0;
    if (Math.abs(ball.x - p.x) > reachX) return { ok: false, reason: 'block' };
  } else if (kind === 'set') {
    special = ability && p.role === 'setter';
    const t = special ? 0.85 : 1.05;
    launch = launchVelocity(ball, {
      x: clamp(p.x * 0.2 + (special ? 0 : (Math.random() - 0.5) * 0.7), -1.7, 1.7),
      y: special ? 4.9 : 4.35,
      z: side * 1.15,
    }, t);
    state.touches += 1;
  } else {
    const dive = p.diveUntil && now < p.diveUntil + 60;
    launch = launchVelocity(ball, {
      x: clamp(p.x * 0.4, -2.3, 2.3),
      y: dive ? 3.9 : 3.35,
      z: side * (dive ? 1.2 : 2.1),
    }, dive ? 0.82 : 0.95);
    state.touches += 1;
  }

  if (!launch) return { ok: false, reason: 'kind' };

  // Power already lives in the chosen flight time, so the launch velocity is used as-is:
  // scaling all three components again would undershoot the aim point and drop serves into
  // the net.
  const powerK = (0.9 + pw * 0.2) * role.power * timingK;
  ball.vx = launch.vx;
  ball.vz = launch.vz;
  ball.vy = launch.vy;
  const speed = Math.hypot(ball.vx, ball.vy, ball.vz);
  if (speed > BALL.maxSpeed) {
    const s = BALL.maxSpeed / speed;
    ball.vx *= s; ball.vy *= s; ball.vz *= s;
  }
  ball.held = false;
  ball.live = true;
  ball.lastHitTeam = p.team;
  ball.lastHitId = p.id;
  state.lastHitTeam = p.team;
  state.lastHitId = p.id;

  p.lastActionAt = now;
  p.lastAction = kind;
  p.hits += 1;
  if (ability && special) {
    p.abilityActive = false;
    p.abilityAt = 0;
  }
  const gain = kind === 'block' ? SPECIAL.block : kind === 'spike' ? SPECIAL.spike : kind === 'set' ? SPECIAL.set : SPECIAL.bump;
  p.meter = clamp(p.meter + gain + (timing.perfect ? SPECIAL.perfect : 0), 0, SPECIAL.max);

  return { ok: true, kind, perfect: timing.perfect, special, power: powerK, timing: timing.timing };
}

export function activateAbility(p, now = 0) {
  if (p.meter < SPECIAL.max) return false;
  p.meter = 0;
  p.abilityActive = true;
  p.abilityAt = now;
  return true;
}

/** Automatic low-ball pickup while diving (Legends' dive is a catch, not a button combo). */
export function divePickup(state, p, now) {
  if (!p.diveUntil || now > p.diveUntil + 80) return false;
  const ball = state.ball;
  const role = ROLES[p.role] || ROLES.spiker;
  const radius = (p.abilityActive && p.role === 'libero' ? 2.9 : MOVE.diveReach) * (role.reach * 0.9);
  const d = Math.hypot(ball.x - p.x, ball.z - p.z);
  if (d > radius || ball.y > 2.0) return false;
  if (!onOwnSide(p, ball)) return false;
  if (state.touches >= RULES.maxTouches) return false;
  if (state.touches > 0 && state.lastHitId === p.id && state.players.filter((q) => q.team === p.team).length > 1) return false;
  const side = teamSide(p.team);
  const launch = launchVelocity(ball, { x: clamp(p.x * 0.3, -2, 2), y: 4.0, z: side * 1.4 }, 0.9);
  ball.vx = launch.vx;
  ball.vy = launch.vy;
  ball.vz = launch.vz;
  ball.held = false;
  ball.live = true;
  ball.lastHitTeam = p.team;
  ball.lastHitId = p.id;
  state.touches += 1;
  state.lastHitTeam = p.team;
  state.lastHitId = p.id;
  p.meter = clamp(p.meter + SPECIAL.bump, 0, SPECIAL.max);
  p.lastActionAt = now;
  p.lastAction = 'dive';
  if (p.abilityActive && p.role === 'libero') { p.abilityActive = false; }
  p.diveUntil = 0;
  return true;
}

/* ---------------------------------------------------------------- physics */

export function stepBall(ball, dt) {
  if (ball.held) return 0;
  const prevZ = ball.z;
  const drag = Math.exp(-BALL.drag * dt);
  ball.vx *= drag;
  ball.vz *= drag;
  ball.vy += BALL.gravity * dt;
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;
  ball.z += ball.vz * dt;

  let crossed = 0;
  if (prevZ !== 0 && Math.sign(prevZ) !== Math.sign(ball.z)) {
    const t = Math.abs(prevZ) / Math.max(1e-5, Math.abs(prevZ) + Math.abs(ball.z));
    const yAtNet = ball.y - ball.vy * dt * (1 - t);
    if (Math.abs(ball.x) <= COURT.postX + 0.2 && yAtNet < COURT.netH + BALL.r) {
      ball.z = Math.sign(prevZ) * 0.03;
      ball.vz *= -0.28;
      ball.vx *= 0.55;
      ball.vy = Math.min(ball.vy, 0) * 0.4 - 0.6;
    } else {
      crossed = Math.sign(ball.z);
    }
  }

  const speed = Math.hypot(ball.vx, ball.vy, ball.vz);
  if (speed > BALL.maxSpeed) {
    const s = BALL.maxSpeed / speed;
    ball.vx *= s; ball.vy *= s; ball.vz *= s;
  }
  return crossed;
}

export function predictLanding(ball, maxTime = 4) {
  const sim = { x: ball.x, y: ball.y, z: ball.z, vx: ball.vx, vy: ball.vy, vz: ball.vz, held: false };
  const dt = 1 / 30;
  let t = 0;
  while (t < maxTime) {
    stepBall(sim, dt);
    t += dt;
    if (sim.y <= BALL.r) {
      return { x: sim.x, z: sim.z, t, inCourt: inCourt(sim.x, sim.z), side: sim.z < 0 ? 0 : 1 };
    }
    if (Math.abs(sim.x) > 30 || Math.abs(sim.z) > 30) break;
  }
  return { x: sim.x, z: sim.z, t, inCourt: false, side: sim.z < 0 ? 0 : 1 };
}

export function rallyWinner(state, x, z) {
  if (!inCourt(x, z)) return state.lastHitTeam === 0 ? 1 : 0;
  return z < 0 ? 1 : 0;
}

export function scorePoint(state, team) {
  state.score[team] += 1;
  const [a, b] = state.score;
  const diff = Math.abs(a - b);
  const over = (Math.max(a, b) >= RULES.target && diff >= RULES.winBy) || Math.max(a, b) >= RULES.cap;
  return { over, leader: a > b ? 0 : b > a ? 1 : -1, diff };
}

/* ---------------------------------------------------------------- phases */

export function resetRally(state) {
  const team = state.serving;
  const side = teamSide(team);
  const server = state.players.find((p) => p.team === team && p.id === state.serverId)
    || state.players.find((p) => p.team === team)
    || state.players[0];
  for (const p of state.players) {
    const home = p.id === server.id ? servePosition(team, p.slot) : homePosition(p.team, p.slot, state.seats || 4);
    p.x = home.x;
    p.z = home.z;
    p.y = 0;
    p.vx = 0; p.vz = 0; p.vy = 0;
    p.grounded = true;
    p.lastActionAt = 0;
    p.diveUntil = 0;
    p.abilityActive = false;
  }
  state.serverId = server.id;
  state.touches = 0;
  state.lastHitId = 0;
  state.phase = 'serve';
  state.tossAt = 0;
  state.ball = { x: server.x + 0.45, y: 1.9, z: server.z - side * 0.55, vx: 0, vy: 0, vz: 0, held: true, live: false, lastHitTeam: -1, lastHitId: 0 };
  state.phaseEndsAt = 0;
}

/** Raise the ball for the jump serve (first press of the two-stage serve). */
export function tossServe(state, now) {
  if (state.phase !== 'serve' || state.tossAt) return false;
  state.tossAt = now;
  return true;
}

export function autoServe(state, now) {
  const server = state.players.find((p) => p.id === state.serverId);
  if (!server) return null;
  if (!state.tossAt) state.tossAt = now - RULES.serveTossMs;
  const side = teamSide(server.team);
  const aim = { x: (Math.random() - 0.5) * 5.5, z: -side * (4.5 + Math.random() * 4) };
  return applyHit(state, server, 'serve', aim, 0.72, false, now);
}

/* ------------------------------------------------------------------ bots */

export function botThink(state, bot, now) {
  const ball = state.ball;
  const side = teamSide(bot.team);
  const input = { mx: 0, mz: 0, jump: false, now };
  const out = { input, kind: '', aim: { x: 0, z: -side * 4.5 }, power: 0.65, ability: false, dive: false };
  const teammates = state.players.filter((p) => p.team === bot.team).length;
  const canTouch = state.touches < RULES.maxTouches && !(state.touches > 0 && state.lastHitId === bot.id && teammates > 1);

  if (state.phase === 'serve') {
    const home = servePosition(bot.team, bot.slot);
    input.mx = clamp((home.x - bot.x) * 0.6, -1, 1);
    if (state.serverId === bot.id) {
      if (!state.tossAt && now > (state.serveAt || 0) + 900) tossServe(state, now);
      if (state.tossAt && now > state.tossAt + RULES.serveTossMs + 150) {
        out.kind = 'serve';
        out.power = 0.7;
        out.aim = { x: (Math.random() - 0.5) * 6, z: -side * (4.5 + Math.random() * 4) };
      }
    }
    return out;
  }

  const landing = predictLanding(ball, 3.2);
  const onOurSide = ball.z * side > -0.4;
  const mine = !(state.touches > 0 && state.lastHitId === bot.id && teammates > 1);

  if (!onOurSide) {
    const home = homePosition(bot.team, bot.slot, state.seats || 4);
    input.mx = clamp((home.x - bot.x) * 0.7, -1, 1);
    input.mz = clamp((home.z - bot.z) * 0.7, -1, 1);
    const atNet = Math.abs(ball.z) < 1.7 && Math.abs(bot.z) < 2.2;
    if (atNet && ball.y > COURT.netH - 0.3 && ball.y < 4.3 && bot.grounded) {
      input.jump = true;
      if (ballInReach(bot, ball, 1.25)) {
        out.kind = 'block';
        out.power = 0.8;
        out.ability = bot.meter >= SPECIAL.max && bot.role === 'blocker';
      }
    }
    return out;
  }

  const targetX = clamp(landing.x, -COURT.halfW + 0.4, COURT.halfW - 0.4);
  const targetZ = clamp(landing.z, side < 0 ? -COURT.halfD + 0.5 : 0.6, side < 0 ? -0.6 : COURT.halfD - 0.5);
  input.mx = clamp((targetX - bot.x) * 1.4, -1, 1);
  input.mz = clamp((targetZ - bot.z) * 1.4, -1, 1);

  if (canTouch && ball.y < 1.2 && Math.hypot(ball.x - bot.x, ball.z - bot.z) < 2.6 && bot.grounded) {
    out.dive = true;
  }
  if (mine && ballInReach(bot, ball, 0.95)) {
    const canSpike = ball.y > 2.0 && Math.abs(bot.z) < 3.2;
    if (canSpike) {
      out.kind = 'spike';
      out.power = 0.9;
      out.ability = bot.meter >= SPECIAL.max && bot.role === 'spiker';
      if (bot.grounded) input.jump = true;
    } else if (state.touches === 0) {
      out.kind = 'bump';
      out.power = 0.6;
    } else {
      out.kind = 'set';
      out.power = 0.7;
      out.ability = bot.meter >= SPECIAL.max && bot.role === 'setter';
    }
    out.aim = {
      x: clamp(bot.x * -0.8 + (Math.random() - 0.5) * 3.6, -COURT.halfW + 0.4, COURT.halfW - 0.4),
      z: -side * (3.4 + Math.random() * 4.2),
    };
  }
  return out;
}
