// SPIKE ARENA court: a bright indoor volleyball gym rendered with three.js.
// Drawing only -- rules and timing live in shared/rules.js.
import * as THREE from 'three';
import { COURT, TEAMS, BALL, teamSide } from './shared/rules.js';

const WOOD = 0xc9a06b;
const COURT_BLUE = 0x1f6a86;
const WALL = 0x101b2e;

function ballTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f7f5ef';
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#2f6bff';
  ctx.beginPath();
  ctx.ellipse(64, 64, 42, 90, 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffb02e';
  ctx.beginPath();
  ctx.ellipse(196, 64, 42, 90, -0.3, 0, Math.PI * 2);
  ctx.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function netTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 512, 128);
  ctx.strokeStyle = 'rgba(238,246,255,0.55)';
  ctx.lineWidth = 2;
  for (let x = 0; x <= 512; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 128);
    ctx.stroke();
  }
  for (let y = 0; y <= 128; y += 22) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function bannerTexture(team) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const info = TEAMS[team];
  ctx.fillStyle = team === 0 ? '#12295c' : '#4a2a08';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = team === 0 ? '#7fb4ff' : '#ffd27a';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, 240, 112);
  ctx.fillStyle = team === 0 ? '#cfe3ff' : '#ffe6b0';
  ctx.font = 'bold 46px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(team === 0 ? 'COBALT' : 'AMBER', 128, 78);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makePlayer(team, role, seed) {
  const group = new THREE.Group();
  const teamInfo = TEAMS[team];
  const jersey = new THREE.MeshStandardMaterial({ color: teamInfo.color, roughness: 0.6, metalness: 0.05 });
  const accent = new THREE.MeshStandardMaterial({ color: teamInfo.accent, roughness: 0.45, emissive: teamInfo.accent, emissiveIntensity: 0.2 });
  const skin = new THREE.MeshStandardMaterial({ color: [0xf0c39a, 0xc98a5c, 0x8d5a37, 0xf6d9bb][seed % 4], roughness: 0.85 });
  const shorts = new THREE.MeshStandardMaterial({ color: 0x121a2c, roughness: 0.8 });
  const hairMat = new THREE.MeshStandardMaterial({ color: [0x241a16, 0x3a2a1c, 0x120f0d, 0x5a3a20][seed % 4], roughness: 0.95 });

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.27, 0.5, 4, 12), jersey);
  torso.position.y = 1.3;
  torso.castShadow = true;
  group.add(torso);

  const hips = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.28, 0.32), shorts);
  hips.position.y = 0.92;
  hips.castShadow = true;
  group.add(hips);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.19, 16, 12), skin);
  head.position.y = 1.82;
  head.castShadow = true;
  group.add(head);

  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), hairMat);
  hair.position.y = 1.86;
  group.add(hair);

  const arms = [];
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.3, 1.52, 0);
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.46, 4, 8), skin);
    arm.position.y = -0.28;
    arm.castShadow = true;
    pivot.add(arm);
    const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.095, 0.16, 4, 8), jersey);
    sleeve.position.y = -0.1;
    pivot.add(sleeve);
    group.add(pivot);
    arms.push(pivot);
  }

  const legs = [];
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.16, 0.88, 0);
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.105, 0.58, 4, 8), skin);
    leg.position.y = -0.36;
    leg.castShadow = true;
    pivot.add(leg);
    const sock = new THREE.Mesh(new THREE.CapsuleGeometry(0.115, 0.18, 4, 8), accent);
    sock.position.y = -0.62;
    pivot.add(sock);
    group.add(pivot);
    legs.push(pivot);
  }

  const badge = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.035, 6, 20), accent);
  badge.position.set(0, 1.42, 0.22);
  group.add(badge);

  const aura = new THREE.Mesh(
    new THREE.RingGeometry(0.36, 0.46, 32),
    new THREE.MeshBasicMaterial({ color: teamInfo.accent, transparent: true, opacity: 0.55, side: THREE.DoubleSide }),
  );
  aura.rotation.x = -Math.PI / 2;
  aura.position.y = 0.03;
  aura.visible = false;
  group.add(aura);

  group.userData = { arms, legs, torso, head, aura, role, seed, team, anim: 0, swing: 0 };
  return group;
}

export class VolleyScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0x121d33, 62, 150);

    this.camera = new THREE.PerspectiveCamera(58, 1, 0.1, 400);
    this.camera.position.set(0, 8.8, -14.6);

    this.players = new Map();
    this.raycaster = new THREE.Raycaster();
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.55);
    this.effects = [];
    this.time = 0;
    this.team = 0;
    this.shake = 0;
    this.punch = 0;

    this.buildGym();
    this.buildCourt();
    this.buildBall();
    this.buildMarkers();
    this.resize();
  }

  buildGym() {
    const room = new THREE.Mesh(
      new THREE.BoxGeometry(48, 20, 58),
      new THREE.MeshStandardMaterial({ color: 0x162135, roughness: 1, side: THREE.BackSide }),
    );
    room.position.y = 10;
    this.scene.add(room);

    // Ceiling: dark with a faint bounce, no bright strips near the low camera line.
    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(48, 58),
      new THREE.MeshStandardMaterial({ color: 0x0e1728, emissive: 0x1b2b45, emissiveIntensity: 0.5, side: THREE.DoubleSide }),
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = 19.4;
    this.scene.add(ceiling);

    // Stands: tiers of seats on both sides, with a handful of coloured fans.
    const seatGeo = new THREE.BoxGeometry(0.55, 0.4, 0.55);
    const seatMat = new THREE.MeshStandardMaterial({ color: 0x26344f, roughness: 0.9 });
    const count = 2 * 6 * 34;
    const seats = new THREE.InstancedMesh(seatGeo, seatMat, count);
    const dummy = new THREE.Object3D();
    const colors = new THREE.Color();
    const palette = [0x2f6bff, 0xffa229, 0xffffff, 0x8b5cf6, 0x38bdf8];
    let n = 0;
    for (const side of [-1, 1]) {
      for (let tier = 0; tier < 6; tier++) {
        for (let row = 0; row < 34; row++) {
          dummy.position.set(side * (11.4 + tier * 0.9), 0.75 + tier * 0.66, -25 + row * 1.5);
          dummy.rotation.y = side * -0.2;
          dummy.updateMatrix();
          seats.setMatrixAt(n, dummy.matrix);
          colors.setHex(Math.random() < 0.3 ? palette[(n * 7) % palette.length] : 0x2b3a58);
          seats.setColorAt(n, colors);
          n++;
        }
      }
    }
    seats.instanceMatrix.needsUpdate = true;
    if (seats.instanceColor) seats.instanceColor.needsUpdate = true;
    this.scene.add(seats);

    // Solid base under the stands so the rows do not look like floating boxes.
    for (const side of [-1, 1]) {
      const base = new THREE.Mesh(new THREE.BoxGeometry(6.4, 1.2, 52), new THREE.MeshStandardMaterial({ color: 0x1a2338, roughness: 0.95 }));
      base.position.set(side * 14.4, 0.6, 0);
      this.scene.add(base);
    }

    // Back walls behind each baseline, plus the team banners.
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x24374f, emissive: 0x33527d, emissiveIntensity: 0.55, roughness: 0.9 });
    for (const side of [-1, 1]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(38, 9, 0.5), wallMat);
      wall.position.set(0, 4.5, side * 27.6);
      this.scene.add(wall);
    }

    for (const team of [0, 1]) {
      const banner = new THREE.Mesh(
        new THREE.PlaneGeometry(7.5, 3.6),
        new THREE.MeshStandardMaterial({ map: bannerTexture(team), roughness: 0.9 }),
      );
      banner.position.set(0, 6.2, team === 0 ? -27.2 : 27.2);
      banner.rotation.y = team === 0 ? 0 : Math.PI;
      this.scene.add(banner);
    }

    // Lit wall bands so the hall reads as a gym instead of a black void.
    const bandMat = new THREE.MeshStandardMaterial({ color: 0x24344f, emissive: 0x38557f, emissiveIntensity: 0.6 });
    for (const side of [-1, 1]) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.5, 52), bandMat);
      band.position.set(side * 23.6, 7.4, 0);
      this.scene.add(band);
    }

    this.scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x3a2d22, 0.75));
    const key = new THREE.DirectionalLight(0xfff3dc, 2.2);
    key.position.set(8, 24, 10);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -20;
    key.shadow.camera.right = 20;
    key.shadow.camera.top = 24;
    key.shadow.camera.bottom = -24;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 90;
    key.shadow.bias = -0.0006;
    this.scene.add(key);
    this.keyLight = key;

    // Hard key spots over each half: shadows and contrast read as a real arena.
    for (const zPos of [-9.5, 9.5]) {
      const spot = new THREE.SpotLight(0xfff0d2, 95, 46, 0.62, 0.55, 1.4);
      spot.position.set(0, 17.4, zPos);
      spot.target.position.set(0, 0, zPos * 0.35);
      this.scene.add(spot);
      this.scene.add(spot.target);
    }

    const fill = new THREE.DirectionalLight(0x9cc4ff, 0.55);
    fill.position.set(-14, 12, -16);
    this.scene.add(fill);
    const fill2 = new THREE.DirectionalLight(0xffc98a, 0.4);
    fill2.position.set(14, 10, 16);
    this.scene.add(fill2);
  }

  buildCourt() {
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(60, 70),
      new THREE.MeshStandardMaterial({ color: WOOD, roughness: 0.72 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    ground.receiveShadow = true;
    this.scene.add(ground);

    const courtInner = new THREE.Mesh(
      new THREE.PlaneGeometry(COURT.halfW * 2, COURT.halfD * 2),
      new THREE.MeshStandardMaterial({ color: COURT_BLUE, roughness: 0.6 }),
    );
    courtInner.rotation.x = -Math.PI / 2;
    courtInner.position.y = 0.009;
    courtInner.receiveShadow = true;
    this.scene.add(courtInner);

    const lineMat = new THREE.MeshStandardMaterial({ color: 0xfdfaf3, roughness: 0.55 });
    const addLine = (w, d, x, z) => {
      const line = new THREE.Mesh(new THREE.PlaneGeometry(w, d), lineMat);
      line.rotation.x = -Math.PI / 2;
      line.position.set(x, 0.014, z);
      this.scene.add(line);
    };
    addLine(0.09, COURT.halfD * 2, -COURT.halfW, 0);
    addLine(0.09, COURT.halfD * 2, COURT.halfW, 0);
    addLine(COURT.halfW * 2, 0.09, 0, -COURT.halfD);
    addLine(COURT.halfW * 2, 0.09, 0, COURT.halfD);
    addLine(COURT.halfW * 2, 0.09, 0, 0);
    addLine(COURT.halfW * 2, 0.07, 0, -COURT.attack);
    addLine(COURT.halfW * 2, 0.07, 0, COURT.attack);

    const postMat = new THREE.MeshStandardMaterial({ color: 0xd94a2a, metalness: 0.5, roughness: 0.4 });
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.095, 3.0, 12), postMat);
      post.position.set(side * COURT.postX, 1.5, 0);
      post.castShadow = true;
      this.scene.add(post);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.4, 0.08, 16), postMat);
      base.position.set(side * COURT.postX, 0.04, 0);
      this.scene.add(base);
    }

    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(COURT.postX * 2 - 0.1, 1.0),
      new THREE.MeshStandardMaterial({
        map: netTexture(), transparent: true, alphaTest: 0.12, side: THREE.DoubleSide, roughness: 0.9,
      }),
    );
    panel.position.set(0, COURT.netH - 0.5, 0);
    this.scene.add(panel);

    const tape = new THREE.Mesh(
      new THREE.BoxGeometry(COURT.postX * 2, 0.09, 0.06),
      new THREE.MeshStandardMaterial({ color: 0xfaf6ec, roughness: 0.5 }),
    );
    tape.position.set(0, COURT.netH, 0);
    this.scene.add(tape);
    const cord = new THREE.Mesh(
      new THREE.CylinderGeometry(0.02, 0.02, COURT.postX * 2, 6),
      new THREE.MeshStandardMaterial({ color: 0xd8d8d8 }),
    );
    cord.rotation.z = Math.PI / 2;
    cord.position.set(0, COURT.netH + 0.03, 0);
    this.scene.add(cord);
  }

  buildBall() {
    this.ball = new THREE.Mesh(
      new THREE.SphereGeometry(BALL.r * 1.35, 24, 18),
      new THREE.MeshStandardMaterial({ map: ballTexture(), roughness: 0.5 }),
    );
    this.ball.castShadow = true;
    this.scene.add(this.ball);

    this.ballShadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.22, 24),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3 }),
    );
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.ballShadow.position.y = 0.02;
    this.scene.add(this.ballShadow);

    const trailGeo = new THREE.BufferGeometry();
    this.trailPoints = new Float32Array(22 * 3);
    trailGeo.setAttribute('position', new THREE.BufferAttribute(this.trailPoints, 3));
    this.trail = new THREE.Line(
      trailGeo,
      new THREE.LineBasicMaterial({ color: 0xfff2c4, transparent: true, opacity: 0.0 }),
    );
    this.trail.frustumCulled = false;
    this.scene.add(this.trail);
    this.trailHistory = [];
  }

  buildMarkers() {
    const ring = (color, radius, tube) => new THREE.Mesh(
      new THREE.RingGeometry(radius - tube, radius, 40),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
    );

    this.aimMarker = ring(0xffffff, 0.55, 0.06);
    this.aimMarker.rotation.x = -Math.PI / 2;
    this.aimMarker.position.y = 0.03;
    this.scene.add(this.aimMarker);

    this.landingMarker = ring(0xff4d6d, 0.75, 0.08);
    this.landingMarker.rotation.x = -Math.PI / 2;
    this.landingMarker.position.y = 0.025;
    this.landingMarker.visible = false;
    this.scene.add(this.landingMarker);

    this.landingDot = new THREE.Mesh(
      new THREE.CircleGeometry(0.16, 20),
      new THREE.MeshBasicMaterial({ color: 0xff4d6d, transparent: true, opacity: 0.7 }),
    );
    this.landingDot.rotation.x = -Math.PI / 2;
    this.landingDot.position.y = 0.026;
    this.landingDot.visible = false;
    this.scene.add(this.landingDot);
  }

  setRoster(list) {
    const seen = new Set();
    for (const entry of list) {
      seen.add(entry.id);
      let group = this.players.get(entry.id);
      if (!group) {
        group = makePlayer(entry.team, entry.role, entry.id);
        this.scene.add(group);
        this.players.set(entry.id, group);
      }
      group.userData.role = entry.role;
      group.userData.team = entry.team;
    }
    for (const [id, group] of [...this.players]) {
      if (seen.has(id)) continue;
      this.scene.remove(group);
      this.players.delete(id);
    }
  }

  setTeam(team) {
    this.team = team ?? 0;
  }

  resize() {
    const width = Math.max(320, this.canvas.clientWidth || window.innerWidth);
    const height = Math.max(240, this.canvas.clientHeight || window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /** Screen point -> a point on the floor at net height (used for aiming a shot). */
  aimFromScreen(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.groundPlane, hit)) return null;
    return { x: hit.x, z: hit.z };
  }

  fxHit({ id, team, kind, special, x = 0, y = 1.5, z = 0 }) {
    if (this.effects.length > 24) return;
    const color = special ? 0xb68cff : (TEAMS[team]?.accent ?? 0xffffff);
    const flash = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 12, 10),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55 }),
    );
    flash.position.set(x, y, z);
    this.scene.add(flash);
    this.effects.push({ mesh: flash, life: 0.24, max: 0.24, kind: 'flash', grow: kind === 'spike' ? 3.4 : 1.8 });

    if (kind === 'spike' || kind === 'serve') {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.3, 0.42, 32),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
      );
      ring.position.set(x, y, z);
      ring.rotation.x = -Math.PI / 2;
      this.scene.add(ring);
      this.effects.push({ mesh: ring, life: 0.4, max: 0.4, kind: 'ring', grow: special ? 6 : 3.6 });
    }
    if (special) this.lightningBurst(x, y, z);

    const player = this.players.get(id);
    if (player) player.userData.anim = 0.4;
    this.shake = Math.min(0.9, this.shake + (special ? 0.55 : kind === 'spike' ? 0.3 : kind === 'block' ? 0.25 : 0.08));
    this.hitPunch(special ? 1.1 : kind === 'spike' ? 0.72 : kind === 'block' ? 0.55 : 0.12);
  }

  lightningBurst(x, y, z) {
    const points = [];
    for (let i = 0; i < 8; i++) {
      points.push(new THREE.Vector3(
        x + (Math.random() - 0.5) * 2.4,
        y + (Math.random() - 0.5) * 2.2,
        z + (Math.random() - 0.5) * 2.4,
      ));
    }
    const geo = new THREE.BufferGeometry().setFromPoints(points);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xd2b0ff, transparent: true, opacity: 1 }));
    this.scene.add(line);
    this.effects.push({ mesh: line, life: 0.28, max: 0.28, kind: 'flash', grow: 1 });
  }

  fxDive(x, z, team) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.4, 0.55, 30),
      new THREE.MeshBasicMaterial({ color: TEAMS[team]?.accent ?? 0xffffff, transparent: true, opacity: 0.7, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, 0.03, z);
    this.scene.add(ring);
    this.effects.push({ mesh: ring, life: 0.45, max: 0.45, kind: 'ring', grow: 3 });
  }

  /** Camera punch: a fast zoom + shake beat that sells the impact of a spike. */
  hitPunch(strength = 0.6) {
    this.punch = Math.min(1.5, this.punch + strength);
  }

  crowdFlash() {
    for (let i = 0; i < 16; i++) {
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.18, 0.18),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 }),
      );
      const side = i % 2 ? 1 : -1;
      mesh.position.set(side * (10 + Math.random() * 4), 1.2 + Math.random() * 4.4, -22 + Math.random() * 44);
      mesh.rotation.y = side * -0.9;
      this.scene.add(mesh);
      this.effects.push({ mesh, life: 0.35 + Math.random() * 0.35, max: 0.7, kind: 'flash', grow: 1.4 });
    }
  }

  fxPoint(team) {
    const color = TEAMS[team]?.color ?? 0xffffff;
    this.crowdFlash();
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.2, 1.5, 48),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.5, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(0, 0.03, 0);
    this.scene.add(ring);
    this.effects.push({ mesh: ring, life: 1.0, max: 1.0, kind: 'ring', grow: 7 });
  }

  update(dt, view) {
    this.time += dt;

    const side = teamSide(this.team);
    const self = view.players.find((p) => p.id === view.selfId);
    const ball = view.ball;

    // Third-person camera: ride your own player's shoulder and lean into the ball, so an
    // incoming spike reads as a huge object in your face instead of a distant diorama.
    const anchorX = (self ? self.x * 0.55 : 0) + 0.95 + (ball.x - (self ? self.x : 0)) * 0.12;
    let anchorZ = (self ? self.z : side * 4.2) + side * 5.9;
    anchorZ = side < 0 ? Math.min(anchorZ, -1.2) : Math.max(anchorZ, 1.2);
    const anchorY = 2.95 + (self ? self.y * 0.45 : 0) + Math.max(0, ball.y - 2) * 0.14;

    this.punch = Math.max(0, this.punch - dt * 3.2);
    const follow = 1 - Math.exp(-7 * dt);
    this.camera.position.x += (anchorX - this.camera.position.x) * follow;
    this.camera.position.y += (anchorY - this.camera.position.y) * follow;
    this.camera.position.z += (anchorZ - this.camera.position.z) * follow;

    this.shake = Math.max(0, this.shake - dt * 3.2);
    const shakeAmt = this.shake + this.punch * 0.16;
    if (shakeAmt > 0.001) {
      this.camera.position.x += (Math.random() - 0.5) * shakeAmt * 0.45;
      this.camera.position.y += (Math.random() - 0.5) * shakeAmt * 0.45;
      this.camera.position.z += (Math.random() - 0.5) * shakeAmt * 0.25;
    }

    const fov = 62 - this.punch * 15;
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }

    const lookX = ball.x * 0.62 + (self ? self.x * 0.15 : 0);
    const lookY = Math.min(4.6, Math.max(1.15, ball.y * 0.7 + 0.5));
    const lookZ = ball.z * 0.6 + side * 1.2;
    this.camera.lookAt(lookX, lookY, lookZ);

    for (const p of view.players) {
      const group = this.players.get(p.id);
      if (!group) continue;
      group.position.set(p.x, p.y, p.z);
      group.rotation.y = p.team === 0 ? 0 : Math.PI;
      group.rotation.x = 0;

      const speed = Math.hypot(p.vx || 0, p.vz || 0);
      const run = Math.min(1, speed / 5);
      const swing = Math.sin(this.time * 11 + p.id) * 0.55 * run;
      const arms = group.userData.arms;
      const legs = group.userData.legs;

      if (p.dive) {
        group.rotation.x = -1.15;
        group.position.y = p.y + 0.55;
        arms[0].rotation.x = -2.9;
        arms[1].rotation.x = -2.9;
        legs[0].rotation.x = 0.5;
        legs[1].rotation.x = -0.2;
      } else if (!p.grounded) {
        const blocking = Math.abs(p.z) < 1.6;
        arms[0].rotation.x = blocking ? -3.0 : -2.5;
        arms[1].rotation.x = blocking ? -3.0 : -2.5;
        legs[0].rotation.x = 0.5;
        legs[1].rotation.x = -0.3;
      } else {
        arms[0].rotation.x = -0.15 + swing * 0.8;
        arms[1].rotation.x = -0.15 - swing * 0.8;
        legs[0].rotation.x = swing;
        legs[1].rotation.x = -swing;
      }

      group.userData.anim = Math.max(0, (group.userData.anim || 0) - dt);
      if (group.userData.anim > 0) {
        const k = group.userData.anim / 0.4;
        arms[0].rotation.x = -2.7 * k;
        arms[1].rotation.x = -2.7 * k;
      }

      const aura = group.userData.aura;
      if (aura) {
        aura.visible = !!p.ability || (p.meter || 0) >= 100;
        if (aura.visible) {
          const s = 1 + Math.sin(this.time * 5) * 0.12;
          aura.scale.setScalar(s);
          aura.material.opacity = (p.ability ? 0.85 : 0.45) + Math.sin(this.time * 5) * 0.18;
        }
      }
    }

    this.ball.position.set(ball.x, ball.y, ball.z);
    this.ball.rotation.x += dt * 6;
    this.ball.rotation.z += dt * 3.5;
    this.ballShadow.position.set(ball.x, 0.021, ball.z);
    const height = Math.max(0, ball.y);
    this.ballShadow.scale.setScalar(1 + height * 0.35);
    this.ballShadow.material.opacity = Math.max(0.05, 0.34 - height * 0.03);

    const speed = Math.hypot(ball.vx, ball.vy, ball.vz);
    const prev = this.trailHistory[this.trailHistory.length - 1];
    // A reset / serve teleport must not leave a line stretching across the arena.
    if (prev && Math.hypot(ball.x - prev[0], ball.y - prev[1], ball.z - prev[2]) > 5) this.trailHistory.length = 0;
    this.trailHistory.push([ball.x, ball.y, ball.z]);
    if (this.trailHistory.length > 22) this.trailHistory.shift();
    while (this.trailHistory.length < 22) this.trailHistory.push([ball.x, ball.y, ball.z]);
    this.trailPoints.set(this.trailHistory.flat());
    this.trail.geometry.attributes.position.needsUpdate = true;
    this.trail.material.opacity = Math.min(0.9, Math.max(0, (speed - 12) / 26));

    this.aimMarker.position.set(view.aim.x, 0.03, view.aim.z);
    this.aimMarker.material.color.setHex(TEAMS[this.team]?.accent ?? 0xffffff);
    this.aimMarker.material.opacity = view.phase === 'serve' || view.phase === 'rally' ? 0.8 : 0.2;
    this.aimMarker.scale.setScalar(1 + Math.sin(this.time * 6) * 0.12);

    const landing = view.landing;
    const showLanding = !!landing && !ball.held && ball.y > 0.6 && view.phase === 'rally';
    this.landingMarker.visible = showLanding;
    this.landingDot.visible = showLanding;
    if (showLanding) {
      this.landingMarker.position.set(landing.x, 0.025, landing.z);
      this.landingDot.position.set(landing.x, 0.026, landing.z);
      const color = landing.side === this.team ? 0x63e6a8 : 0xff4d6d;
      this.landingMarker.material.color.setHex(color);
      this.landingDot.material.color.setHex(color);
    }

    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      fx.life -= dt;
      const k = Math.max(0, fx.life / fx.max);
      const base = fx.kind === 'flash' ? 0.55 : 0.6;
      fx.mesh.scale.setScalar(1 + (1 - k) * fx.grow);
      fx.mesh.material.opacity = base * k;
      if (fx.life <= 0) {
        this.scene.remove(fx.mesh);
        fx.mesh.geometry.dispose();
        fx.mesh.material.dispose();
        this.effects.splice(i, 1);
      }
    }

    this.renderer.render(this.scene, this.camera);
  }
}
