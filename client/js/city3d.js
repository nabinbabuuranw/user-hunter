// USER HUNTER — EXTREME · Three.js city built from shared generateCity()
import * as THREE from 'three';
import { generateCity } from '/shared/city.js';
import { WORLD, EXTRACTION } from '/shared/constants.js';

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  return tex;
}

/** Street-grid ground: asphalt, block plots, park green, lane markings. */
function groundTexture(city) {
  const S = 1024, scale = S / WORLD.size, half = WORLD.half;
  const px = v => (v + half) * scale;
  return canvasTexture(S, S, (g) => {
    g.fillStyle = '#232a26'; g.fillRect(0, 0, S, S);                       // asphalt
    // block plots
    for (let bx = -half + 20; bx < half; bx += city.block)
      for (let bz = -half + 20; bz < half; bz += city.block) {
        g.fillStyle = '#2c3a30';
        g.fillRect(px(bx - 14), px(bz - 14), 28 * scale, 28 * scale);
      }
    // parks / camo ground
    for (const c of city.camoZones) {
      const grad = g.createRadialGradient(px(c.x), px(c.z), 2, px(c.x), px(c.z), c.r * scale);
      grad.addColorStop(0, 'rgba(46,94,52,0.95)'); grad.addColorStop(1, 'rgba(46,94,52,0)');
      g.fillStyle = grad; g.beginPath(); g.arc(px(c.x), px(c.z), c.r * scale, 0, 7); g.fill();
    }
    // lane dashes along street centrelines
    g.fillStyle = 'rgba(230,240,220,0.5)';
    for (let x = -half + city.block; x < half; x += city.block)
      for (let z = -half + 3; z < half; z += 8) g.fillRect(px(x) - 1, px(z), 2, 4 * scale);
    for (let z = -half + city.block; z < half; z += city.block)
      for (let x = -half + 3; x < half; x += 8) g.fillRect(px(x), px(z) - 1, 4 * scale, 2);
    // extraction pads
    for (const e of city.extractionZones) {
      g.strokeStyle = 'rgba(182,240,156,0.9)'; g.lineWidth = 3;
      g.beginPath(); g.arc(px(e.x), px(e.z), e.r * scale, 0, 7); g.stroke();
    }
    // speckle for texture at ground level
    for (let i = 0; i < 9000; i++) {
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
    this.scene.fog = new THREE.FogExp2(0x0a1710, 0.005);
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.1, 420);
    this.camera.position.set(0, 26, 34);
    this.renderer = new THREE.WebGLRenderer({ antialias: quality !== 'low', powerPreference: 'high-performance' });
    container.appendChild(this.renderer.domElement);

    this.hemi = new THREE.HemisphereLight(0xcfe8d8, 0x14261a, 0.8);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff2d8, 1.8);
    this.sun.position.set(60, 90, 40);
    this.scene.add(this.sun, this.sun.target);

    this._buildGround(); this._buildBuildings(); this._buildProps();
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
    if (this.buildingMesh) { this.buildingMesh.castShadow = shadows; this.buildingMesh.receiveShadow = shadows; }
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
    const apron = new THREE.Mesh(new THREE.CircleGeometry(420, 40),
      new THREE.MeshStandardMaterial({ color: 0x10231a, roughness: 1 }));
    apron.rotation.x = -Math.PI / 2; apron.position.y = -0.06;
    this.scene.add(apron);
  }
  _buildBuildings() {
    const { map, emissive } = facadeTextures();
    this.windowMat = new THREE.MeshStandardMaterial({
      map, emissiveMap: emissive, emissive: 0xffffff, emissiveIntensity: 0.5, roughness: 0.85 });
    const geo = new THREE.BoxGeometry(1, 1, 1); geo.translate(0, 0.5, 0);
    const list = this.city.buildings;
    this.buildingMesh = new THREE.InstancedMesh(geo, this.windowMat, list.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
    list.forEach((b, i) => {
      m.compose(new THREE.Vector3(b.x, 0, b.z), q, new THREE.Vector3(b.w, b.h, b.d));
      this.buildingMesh.setMatrixAt(i, m);
      col.setHSL(0.36 + (i % 7) * 0.012, 0.22, 0.5 + ((i * 37) % 10) * 0.035);
      this.buildingMesh.setColorAt(i, col);
    });
    this.buildingMesh.instanceMatrix.needsUpdate = true;
    if (this.buildingMesh.instanceColor) this.buildingMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.buildingMesh);
    // rooftop rim lights (cheap skyline detail)
    const rimGeo = new THREE.BoxGeometry(1, 0.18, 1); rimGeo.translate(0, 0.5, 0);
    const rim = new THREE.InstancedMesh(rimGeo,
      new THREE.MeshStandardMaterial({ color: 0x1c3325, emissive: 0xb6f09c, emissiveIntensity: 0.35 }), list.length);
    list.forEach((b, i) => {
      m.compose(new THREE.Vector3(b.x, b.h, b.z), q, new THREE.Vector3(b.w + 0.15, 1, b.d + 0.15));
      rim.setMatrixAt(i, m);
    });
    this.scene.add(rim);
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
    this._instanced(new THREE.CylinderGeometry(0.14, 0.2, 2.2, 6),
      new THREE.MeshStandardMaterial({ color: 0x4a3826, roughness: 1 }),
      trees.map(t => ({ x: t.x, y: 1.1, z: t.z })));
    const canopyCol = new THREE.Color();
    this.treeCanopy = this._instanced(new THREE.IcosahedronGeometry(1.9, 1),
      new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true }),
      trees.map(t => ({
        x: t.x, y: 3.4 + rnd(t.x, t.z, 1) * 1.2, z: t.z,
        s: 0.85 + rnd(t.x, t.z, 2) * 0.7, ry: rnd(t.x, t.z, 3) * 6.28,
        color: canopyCol.clone().setHSL(0.33 + rnd(t.x, t.z, 4) * 0.05, 0.5, 0.2 + rnd(t.x, t.z, 5) * 0.12),
      })));
    // camo bushes — the hiding spots, readable at a glance
    const bushes = [];
    for (const c of this.city.camoZones) {
      const n = Math.max(4, Math.round(c.r * 1.1));
      for (let i = 0; i < n; i++) {
        const a = rnd(c.x, c.z, i) * Math.PI * 2, r = Math.sqrt(rnd(c.z, c.x, i + 9)) * c.r * 0.92;
        bushes.push({
          x: c.x + Math.cos(a) * r, y: 0.55, z: c.z + Math.sin(a) * r,
          sx: 1.3 + rnd(c.x, i, 2) * 1.4, sy: 0.9 + rnd(c.z, i, 3) * 0.7, sz: 1.3 + rnd(i, c.x, 4) * 1.4,
          ry: a, color: canopyCol.clone().setHSL(0.34, 0.55, 0.16 + rnd(i, c.z, 6) * 0.1),
        });
      }
    }
    this._instanced(new THREE.IcosahedronGeometry(1, 1),
      new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true, transparent: true, opacity: 0.94 }), bushes);
    this._instanced(new THREE.BoxGeometry(1.4, 1.4, 1.4),
      new THREE.MeshStandardMaterial({ color: 0x6b5636, roughness: 0.9 }),
      crates.map((c, i) => ({ x: c.x, y: 0.7, z: c.z, ry: rnd(c.x, c.z, i) * 1.2, s: 0.8 + rnd(c.z, c.x, i) * 0.7 })));
    // lamps: pole + emissive head (material shared with weather for night glow)
    this._instanced(new THREE.CylinderGeometry(0.07, 0.09, 4.6, 6),
      new THREE.MeshStandardMaterial({ color: 0x2b3530, roughness: 0.6, metalness: 0.5 }),
      lamps.map(l => ({ x: l.x, y: 2.3, z: l.z })));
    this.lampMat = new THREE.MeshStandardMaterial({ color: 0xfff6d8, emissive: 0xffdf9e, emissiveIntensity: 0.4 });
    this._instanced(new THREE.SphereGeometry(0.24, 10, 8), this.lampMat,
      lamps.map(l => ({ x: l.x, y: 4.7, z: l.z })));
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
    const mat = new THREE.MeshBasicMaterial({ color: 0xb6f09c, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false });
    for (const [x, z, ry] of [[0, -half, 0], [0, half, 0], [-half, 0, Math.PI / 2], [half, 0, Math.PI / 2]]) {
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(WORLD.size, 7), mat);
      wall.position.set(x, 3.5, z); wall.rotation.y = ry;
      this.scene.add(wall);
    }
  }
  update(dt) {
    this._t += dt;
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
