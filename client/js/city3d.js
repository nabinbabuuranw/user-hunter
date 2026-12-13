// USER HUNTER — EXTREME · Three.js city built from shared generateCity()
import * as THREE from 'three';
import { generateCity, zoneAt } from '/shared/city.js';
import { WORLD, EXTRACTION } from '/shared/constants.js';

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  return tex;
}

/** Zoned open-world ground: districts, streets, river, parks. */
function groundTexture(city) {
  const S = 2048, scale = S / WORLD.size, half = WORLD.half;
  const px = v => (v + half) * scale;
  const ZONE_FILL = {
    downtown: '#232a26', forest: '#1d3320', hills: '#2a3d2a', market: '#33302a',
    park: '#274a2e', village: '#2e3d2c', meadow: '#33512f', river: '#1d4e5e',
  };
  return canvasTexture(S, S, (g) => {
    // district base colours (block by block)
    for (let bx = -half; bx < half; bx += city.block)
      for (let bz = -half; bz < half; bz += city.block) {
        g.fillStyle = ZONE_FILL[zoneAt(bx + 20, bz + 20)] || '#232a26';
        g.fillRect(px(bx), px(bz), city.block * scale + 1, city.block * scale + 1);
      }
    // downtown + market + village block plots & streets
    for (let bx = -half + 20; bx < half; bx += city.block)
      for (let bz = -half + 20; bz < half; bz += city.block) {
        const zone = zoneAt(bx, bz);
        if (zone === 'downtown' || zone === 'market' || zone === 'village') {
          g.fillStyle = zone === 'market' ? '#3d382e' : '#2c3a30';
          g.fillRect(px(bx - 14), px(bz - 14), 28 * scale, 28 * scale);
        }
      }
    // main roads: cross through downtown + ring road + bridge approaches
    g.fillStyle = '#1b211d';
    g.fillRect(px(-7), px(-half), 14 * scale, WORLD.size * scale);       // N-S avenue (over bridge)
    g.fillRect(px(-half), px(-7), WORLD.size * scale, 14 * scale);       // E-W avenue
    g.fillRect(px(193), px(120), 14 * scale, 240 * scale);               // east bridge road
    g.strokeStyle = 'rgba(230,240,220,0.45)'; g.lineWidth = 2; g.setLineDash([10, 12]);
    g.beginPath(); g.moveTo(px(0), 0); g.lineTo(px(0), S); g.stroke();
    g.beginPath(); g.moveTo(0, px(0)); g.lineTo(S, px(0)); g.stroke();
    g.setLineDash([]);
    // lane dashes on downtown grid
    g.fillStyle = 'rgba(230,240,220,0.4)';
    for (let x = -180 + city.block; x < 180; x += city.block)
      for (let z = -180 + 3; z < 180; z += 8) g.fillRect(px(x) - 1, px(z), 2, 4 * scale);
    for (let z = -180 + city.block; z < 180; z += city.block)
      for (let x = -180 + 3; x < 180; x += 8) g.fillRect(px(x), px(z) - 1, 4 * scale, 2);
    // river water with banks
    const grad = g.createLinearGradient(0, px(city.river.zMin), 0, px(city.river.zMax));
    grad.addColorStop(0, '#2a6b7d'); grad.addColorStop(0.5, '#1d4e5e'); grad.addColorStop(1, '#2a6b7d');
    g.fillStyle = grad;
    g.fillRect(0, px(city.river.zMin), S, (city.river.zMax - city.river.zMin) * scale);
    g.fillStyle = 'rgba(194,178,128,0.55)'; // sandy banks
    g.fillRect(0, px(city.river.zMin) - 3, S, 3);
    g.fillRect(0, px(city.river.zMax), S, 3);
    // parks / camo ground
    for (const c of city.camoZones) {
      const cg = g.createRadialGradient(px(c.x), px(c.z), 2, px(c.x), px(c.z), c.r * scale);
      cg.addColorStop(0, 'rgba(46,94,52,0.85)'); cg.addColorStop(1, 'rgba(46,94,52,0)');
      g.fillStyle = cg; g.beginPath(); g.arc(px(c.x), px(c.z), c.r * scale, 0, 7); g.fill();
    }
    // central plaza
    g.fillStyle = '#39463c'; g.beginPath(); g.arc(px(0), px(0), 24 * scale, 0, 7); g.fill();
    g.strokeStyle = 'rgba(182,240,156,0.7)'; g.lineWidth = 3;
    g.beginPath(); g.arc(px(0), px(0), 24 * scale, 0, 7); g.stroke();
    // extraction pads
    for (const e of city.extractionZones) {
      g.strokeStyle = 'rgba(182,240,156,0.9)'; g.lineWidth = 3;
      g.beginPath(); g.arc(px(e.x), px(e.z), e.r * scale, 0, 7); g.stroke();
    }
    // speckle for texture at ground level
    for (let i = 0; i < 14000; i++) {
      g.fillStyle = `rgba(${140 + Math.random() * 80},${160 + Math.random() * 60},140,${Math.random() * 0.07})`;
      g.fillRect(Math.random() * S, Math.random() * S, 2, 2);
    }
  });
}

/** Facade: dark concrete + lit/unlit window grid (used as map + emissiveMap). */
function facadeTextures() {
  const cols = 8, rows = 14;
  const lit = [];
  for (let i = 0; i < cols * rows; i++) lit.push(Math.random());
  const map = canvasTexture(256, 448, (g, w, h) => {
    g.fillStyle = '#31453a'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.14})`; g.fillRect(Math.random() * w, Math.random() * h, 14, 14); }
    const cw = w / cols, ch = h / rows;
    for (let x = 0; x < cols; x++) for (let y = 0; y < rows; y++) {
      const on = lit[y * cols + x] > 0.45;
      g.fillStyle = on ? '#d8e8c8' : '#16241c';
      g.fillRect(x * cw + 5, y * ch + 6, cw - 10, ch - 12);
    }
  });
  const emissive = canvasTexture(256, 448, (g, w, h) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    const cw = w / cols, ch = h / rows;
    for (let x = 0; x < cols; x++) for (let y = 0; y < rows; y++) {
      if (lit[y * cols + x] <= 0.45) continue;
      g.fillStyle = lit[y * cols + x] > 0.85 ? '#ffe2a8' : '#cfe8b0';
      g.fillRect(x * cw + 5, y * ch + 6, cw - 10, ch - 12);
    }
  });
  return { map, emissive };
}

export class CityScene {
  constructor(container, quality = 'med') {
    this.container = container;
    this.city = generateCity();
    this.quality = quality;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0a1710);
    this.scene.fog = new THREE.FogExp2(0x0a1710, 0.0021);
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.1, 1100);
    this.camera.position.set(0, 26, 34);
    this.renderer = new THREE.WebGLRenderer({ antialias: quality !== 'low', powerPreference: 'high-performance' });
    container.appendChild(this.renderer.domElement);

    this.hemi = new THREE.HemisphereLight(0xcfe8d8, 0x14261a, 0.8);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff2d8, 1.8);
    this.sun.position.set(60, 90, 40);
    this.scene.add(this.sun, this.sun.target);

    this._chunks = []; // {mesh, x, z, r} distance-culled instanced groups
    this._buildGround(); this._buildBuildings(); this._buildProps(); this._buildRiver();
    this._buildExtraction(); this._buildBoundary();
    this.setQuality(quality);
    this.resize();
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    this._t = 0;
  }
  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }
  setQuality(q) {
    this.quality = q;
    const cap = q === 'low' ? 1 : q === 'high' ? 2 : 1.5;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
    const shadows = q === 'high';
    this.renderer.shadowMap.enabled = shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.sun.castShadow = shadows;
    if (shadows) {
      this.sun.shadow.mapSize.set(2048, 2048);
      Object.assign(this.sun.shadow.camera, { left: -55, right: 55, top: 55, bottom: -55, near: 10, far: 220 });
      this.sun.shadow.bias = -0.0006;
      this.sun.shadow.camera.updateProjectionMatrix();
    }
    for (const m of this.buildingMeshes || []) { m.castShadow = shadows; m.receiveShadow = shadows; }
    if (this.ground) this.ground.receiveShadow = shadows;
    if (this.treeCanopy) this.treeCanopy.castShadow = shadows;
    this.resize();
  }
  _buildGround() {
    const tex = groundTexture(this.city);
    this.ground = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD.size, WORLD.size),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.96, metalness: 0 }));
    this.ground.rotation.x = -Math.PI / 2;
    this.scene.add(this.ground);
    // outer apron so the horizon isn't void
    const apron = new THREE.Mesh(new THREE.CircleGeometry(950, 40),
      new THREE.MeshStandardMaterial({ color: 0x10231a, roughness: 1 }));
    apron.rotation.x = -Math.PI / 2; apron.position.y = -0.06;
    this.scene.add(apron);
  }
  /** Split transforms into 240m chunks; far chunks are hidden each frame. */
  _chunked(geo, mat, transforms, viewDist = 330) {
    const CH = 240, groups = new Map();
    for (const t of transforms) {
      const key = `${Math.floor((t.x + WORLD.half) / CH)},${Math.floor((t.z + WORLD.half) / CH)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    }
    const meshes = [];
    for (const list of groups.values()) {
      const mesh = this._instanced(geo, mat, list);
      const cx = list.reduce((a, t) => a + t.x, 0) / list.length;
      const cz = list.reduce((a, t) => a + t.z, 0) / list.length;
      this._chunks.push({ mesh, x: cx, z: cz, r: viewDist });
      meshes.push(mesh);
    }
    return meshes;
  }
  _buildBuildings() {
    const { map, emissive } = facadeTextures();
    this.windowMat = new THREE.MeshStandardMaterial({
      map, emissiveMap: emissive, emissive: 0xffffff, emissiveIntensity: 0.5, roughness: 0.85 });
    const geo = new THREE.BoxGeometry(1, 1, 1); geo.translate(0, 0.5, 0);
    const col = new THREE.Color();
    const towers = [], low = [];
    this.city.buildings.forEach((b, i) => {
      const t = {
        x: b.x, y: 0, z: b.z, sx: b.w, sy: b.h, sz: b.d,
        color: col.clone().setHSL(
          b.kind === 'stall' ? 0.09 : b.kind === 'house' || b.kind === 'cabin' ? 0.07 : 0.36 + (i % 7) * 0.012,
          b.kind === 'tower' ? 0.22 : 0.4, 0.5 + ((i * 37) % 10) * 0.035),
      };
      (b.kind === 'tower' ? towers : low).push(t);
    });
    this.buildingMeshes = [
      ...this._chunked(geo, this.windowMat, towers, 520),
      ...this._chunked(geo, new THREE.MeshStandardMaterial({ roughness: 0.9 }), low, 340),
    ];
    this.buildingMesh = this.buildingMeshes[0];
    // rooftop rim lights on towers (cheap skyline detail)
    const rimGeo = new THREE.BoxGeometry(1, 0.18, 1); rimGeo.translate(0, 0.5, 0);
    this._chunked(rimGeo,
      new THREE.MeshStandardMaterial({ color: 0x1c3325, emissive: 0xb6f09c, emissiveIntensity: 0.35 }),
      towers.map(t => ({ x: t.x, y: t.sy, z: t.z, sx: t.sx + 0.15, sy: 1, sz: t.sz + 0.15 })), 520);
    // stall canopies (colourful market roofs)
    const stalls = this.city.props.filter(p => p.type === 'stall');
    const canopyCol = new THREE.Color();
    this._chunked(new THREE.ConeGeometry(4.4, 1.6, 4),
      new THREE.MeshStandardMaterial({ roughness: 0.85, flatShading: true }),
      stalls.map((st, i) => ({
        x: st.x, y: 4.0, z: st.z, ry: Math.PI / 4, s: st.s || 1,
        color: canopyCol.clone().setHSL((i * 0.137) % 1, 0.55, 0.42),
      })), 340);
  }
  _instanced(geo, mat, transforms) {
    const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, transforms.length));
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    transforms.forEach((t, i) => {
      e.set(t.rx || 0, t.ry || 0, t.rz || 0); q.setFromEuler(e);
      m.compose(new THREE.Vector3(t.x, t.y || 0, t.z), q,
        new THREE.Vector3(t.sx ?? t.s ?? 1, t.sy ?? t.s ?? 1, t.sz ?? t.s ?? 1));
      mesh.setMatrixAt(i, m);
      if (t.color) mesh.setColorAt(i, t.color);
    });
    mesh.count = transforms.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.scene.add(mesh);
    return mesh;
  }
  _buildProps() {
    const trees = this.city.props.filter(p => p.type === 'tree');
    const crates = this.city.props.filter(p => p.type === 'crate');
    const lamps = this.city.props.filter(p => p.type === 'lamp');
    // deterministic pseudo-random from position so all clients match
    const rnd = (x, z, k) => { const v = Math.sin(x * 127.1 + z * 311.7 + k * 74.7) * 43758.5453; return v - Math.floor(v); };
    this._chunked(new THREE.CylinderGeometry(0.14, 0.2, 2.2, 6),
      new THREE.MeshStandardMaterial({ color: 0x4a3826, roughness: 1 }),
      trees.map(t => ({ x: t.x, y: 1.1, z: t.z, s: t.s || 1 })), 300);
    const canopyCol = new THREE.Color();
    this.treeCanopies = this._chunked(new THREE.IcosahedronGeometry(1.9, 1),
      new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true }),
      trees.map(t => ({
        x: t.x, y: 3.4 + rnd(t.x, t.z, 1) * 1.2, z: t.z,
        s: (0.85 + rnd(t.x, t.z, 2) * 0.7) * (t.s || 1), ry: rnd(t.x, t.z, 3) * 6.28,
        color: canopyCol.clone().setHSL(0.33 + rnd(t.x, t.z, 4) * 0.05, 0.5, 0.2 + rnd(t.x, t.z, 5) * 0.12),
      })), 300);
    this.treeCanopy = this.treeCanopies[0];
    // camo bushes — the hiding spots, readable at a glance
    const bushes = [];
    for (const c of this.city.camoZones) {
      const n = Math.max(3, Math.round(c.r * 0.55));
      for (let i = 0; i < n; i++) {
        const a = rnd(c.x, c.z, i) * Math.PI * 2, r = Math.sqrt(rnd(c.z, c.x, i + 9)) * c.r * 0.92;
        bushes.push({
          x: c.x + Math.cos(a) * r, y: 0.55, z: c.z + Math.sin(a) * r,
          sx: 1.3 + rnd(c.x, i, 2) * 1.4, sy: 0.9 + rnd(c.z, i, 3) * 0.7, sz: 1.3 + rnd(i, c.x, 4) * 1.4,
          ry: a, color: canopyCol.clone().setHSL(0.34, 0.55, 0.16 + rnd(i, c.z, 6) * 0.1),
        });
      }
    }
    this._chunked(new THREE.IcosahedronGeometry(1, 1),
      new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true, transparent: true, opacity: 0.94 }), bushes, 260);
    this._chunked(new THREE.BoxGeometry(1.4, 1.4, 1.4),
      new THREE.MeshStandardMaterial({ color: 0x6b5636, roughness: 0.9 }),
      crates.map((c, i) => ({ x: c.x, y: 0.7, z: c.z, ry: rnd(c.x, c.z, i) * 1.2, s: 0.8 + rnd(c.z, c.x, i) * 0.7 })), 260);
    // rocks + hills (visual landmarks / cover silhouettes)
    const rocks = this.city.props.filter(p => p.type === 'rock');
    this._chunked(new THREE.DodecahedronGeometry(1.1, 0),
      new THREE.MeshStandardMaterial({ color: 0x5a655c, roughness: 1, flatShading: true }),
      rocks.map((r, i) => ({ x: r.x, y: 0.5, z: r.z, ry: rnd(r.x, r.z, i) * 6.28, s: (r.s || 1) * 1.2 })), 300);
    const hills = this.city.props.filter(p => p.type === 'hill');
    this._chunked(new THREE.ConeGeometry(16, 11, 9),
      new THREE.MeshStandardMaterial({ color: 0x2c4a30, roughness: 1, flatShading: true }),
      hills.map(h => ({ x: h.x, y: 5.5 * (h.s || 1), z: h.z, sx: h.s || 1, sy: h.s || 1, sz: h.s || 1 })), 620);
    // lamps: pole + emissive head (material shared with weather for night glow)
    this._chunked(new THREE.CylinderGeometry(0.07, 0.09, 4.6, 6),
      new THREE.MeshStandardMaterial({ color: 0x2b3530, roughness: 0.6, metalness: 0.5 }),
      lamps.map(l => ({ x: l.x, y: 2.3, z: l.z })), 300);
    this.lampMat = new THREE.MeshStandardMaterial({ color: 0xfff6d8, emissive: 0xffdf9e, emissiveIntensity: 0.4 });
    this._chunked(new THREE.SphereGeometry(0.24, 10, 8), this.lampMat,
      lamps.map(l => ({ x: l.x, y: 4.7, z: l.z })), 300);
  }
  _buildRiver() {
    const { river, bridges } = this.city;
    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD.size, river.zMax - river.zMin),
      new THREE.MeshStandardMaterial({
        color: 0x1d5e73, roughness: 0.25, metalness: 0.1, transparent: true, opacity: 0.88,
      }));
    water.rotation.x = -Math.PI / 2;
    water.position.set(0, 0.04, (river.zMin + river.zMax) / 2);
    this.scene.add(water);
    this.water = water;
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x4c4234, roughness: 0.9 });
    const railMat = new THREE.MeshStandardMaterial({ color: 0x2b3530, roughness: 0.6, metalness: 0.4 });
    for (const b of bridges) {
      const w = b.xMax - b.xMin, d = b.zMax - b.zMin;
      const deck = new THREE.Mesh(new THREE.BoxGeometry(w, 0.5, d), deckMat);
      deck.position.set((b.xMin + b.xMax) / 2, 0.28, (b.zMin + b.zMax) / 2);
      this.scene.add(deck);
      for (const side of [b.xMin + 0.3, b.xMax - 0.3]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.0, d), railMat);
        rail.position.set(side, 1.0, (b.zMin + b.zMax) / 2);
        this.scene.add(rail);
      }
    }
  }
  _buildExtraction() {
    this.extractionGroup = new THREE.Group();
    this.extractionRings = [];
    this.setExtractionZones(this.city.extractionZones);
    this.scene.add(this.extractionGroup);
    this.extractionOpen = false;
  }
  /** Server may override zone positions on game:started. */
  setExtractionZones(zones) {
    while (this.extractionGroup.children.length) {
      const c = this.extractionGroup.children.pop();
      c.geometry?.dispose(); this.extractionGroup.remove(c);
    }
    this.extractionRings = [];
    for (const z of zones || []) {
      const r = z.r || EXTRACTION.radius;
      const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.45, r, 48),
        new THREE.MeshBasicMaterial({ color: 0xb6f09c, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2; ring.position.set(z.x, 0.06, z.z);
      const beacon = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.92, r * 0.92, 26, 32, 1, true),
        new THREE.MeshBasicMaterial({ color: 0xb6f09c, transparent: true, opacity: 0.05, side: THREE.DoubleSide, depthWrite: false }));
      beacon.position.set(z.x, 13, z.z);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 3.4, 8),
        new THREE.MeshStandardMaterial({ color: 0x223528, emissive: 0xb6f09c, emissiveIntensity: 0.6 }));
      post.position.set(z.x, 1.7, z.z);
      this.extractionGroup.add(ring, beacon, post);
      this.extractionRings.push({ ring, beacon, post, x: z.x, z: z.z, r });
    }
    this.setExtractionOpen(this.extractionOpen);
  }
  setExtractionOpen(open) {
    this.extractionOpen = !!open;
    for (const e of this.extractionRings) {
      e.ring.material.color.set(open ? 0xb6f09c : 0x5a7a63);
      e.beacon.material.opacity = open ? 0.13 : 0.03;
      e.post.material.emissiveIntensity = open ? 2.2 : 0.5;
    }
  }
  _buildBoundary() {
    const half = WORLD.half;
    const mat = new THREE.MeshBasicMaterial({ color: 0xb6f09c, transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false });
    for (const [x, z, ry] of [[0, -half, 0], [0, half, 0], [-half, 0, Math.PI / 2], [half, 0, Math.PI / 2]]) {
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(WORLD.size, 9), mat);
      wall.position.set(x, 4.5, z); wall.rotation.y = ry;
      this.scene.add(wall);
    }
    // glowing fence posts so the edge reads clearly from far away
    const posts = [];
    for (let v = -half; v <= half; v += 24) {
      posts.push({ x: v, y: 1.6, z: -half }, { x: v, y: 1.6, z: half },
        { x: -half, y: 1.6, z: v }, { x: half, y: 1.6, z: v });
    }
    this._chunked(new THREE.CylinderGeometry(0.12, 0.12, 3.2, 6),
      new THREE.MeshStandardMaterial({ color: 0x223528, emissive: 0xb6f09c, emissiveIntensity: 0.9 }),
      posts, 420);
  }
  update(dt, focus = null) {
    this._t += dt;
    if (this.water) this.water.material.opacity = 0.84 + Math.sin(this._t * 1.7) * 0.05;
    // distance culling for chunked instancing (low-end Android friendly)
    const fx = focus?.x ?? this.camera.position.x, fz = focus?.z ?? this.camera.position.z;
    for (const c of this._chunks) {
      const d = Math.hypot(c.x - fx, c.z - fz);
      c.mesh.visible = d < c.r + 170; // chunk radius allowance
    }
    const pulse = 0.5 + Math.sin(this._t * (this.extractionOpen ? 4.2 : 1.4)) * 0.5;
    for (const e of this.extractionRings) {
      e.ring.material.opacity = this.extractionOpen ? 0.55 + pulse * 0.4 : 0.22 + pulse * 0.12;
      const s = 1 + (this.extractionOpen ? pulse * 0.05 : 0);
      e.ring.scale.set(s, s, 1);
      e.beacon.rotation.y += dt * 0.4;
    }
  }
  render() { this.renderer.render(this.scene, this.camera); }
  dispose() {
    window.removeEventListener('resize', this._onResize);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
