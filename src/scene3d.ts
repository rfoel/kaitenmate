// Cena 3D do tabuleiro: Three.js com materiais suaves e clima aconchegante. As metades do tabuleiro são esteiras.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Rubber, studRubber } from './textures';
import type { Color, GameState, Kind, Move } from './engine/game';

const N = 8;

// ---------- paleta ----------
const PAL = {
  outline: 0x2b2230,
  white: 0xf6eedf,
  black: 0x4a4266,
  gold: 0xf2c14e,
  conveyLight: 0xe3eccb,
  conveyDark: 0xa9c48d,
  midLight: 0xf8e2a8,
  midDark: 0xe9bc6a,
  wood: 0x9a6744,
  table: 0xe8c9a0,
  roller: 0x8d99ae,
  frame: 0x6f9a8d,
  rubber: 0x4a4038,
  steel: 0xb8b2a7,
  target: 0x5aa9e6,
  capture: 0xe76f51,
  danger: 0xe63946,
  selected: 0xfff1b8,
  last: 0xffc96b,
};

// ---------- materiais ----------
const toon = (color: number, roughness = 0.7) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness: 0 });

function part(geom: THREE.BufferGeometry, mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const m = new THREE.Mesh(geom, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  g.add(m);
  return g;
}

// ---------- modelos das peças (torno + extrusão) ----------
type P = [number, number];
const BASE: P[] = [[0, 0], [0.37, 0], [0.38, 0.05], [0.35, 0.1], [0.27, 0.13]];
function arc(cy: number, r: number, a0: number, a1: number, steps = 8): P[] {
  const out: P[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = THREE.MathUtils.degToRad(a0 + ((a1 - a0) * i) / steps);
    out.push([Math.max(0, r * Math.cos(a)), cy + r * Math.sin(a)]);
  }
  return out;
}
const lathe = (pts: P[]) =>
  new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), 28);

interface Parts { geom: THREE.BufferGeometry; pos?: [number, number, number]; gold?: boolean; eye?: boolean; rotY?: number }

function kindParts(kind: Kind): Parts[] {
  switch (kind) {
    case 'P':
      // peão esguio: base menor, haste longa afinando, colarinho e cabeça redonda
      return [{
        geom: lathe([
          [0, 0], [0.29, 0], [0.3, 0.04], [0.28, 0.08], [0.21, 0.1], // base
          [0.19, 0.13], [0.14, 0.19], [0.105, 0.32], [0.09, 0.42], // haste
          [0.155, 0.44], [0.155, 0.475], [0.075, 0.5], // colarinho
          ...arc(0.6, 0.115, -40, 90, 10), // cabeça
        ]),
      }];
    case 'R': {
      const parts: Parts[] = [{ geom: lathe([...BASE, [0.25, 0.16], [0.2, 0.22], [0.19, 0.52], [0.27, 0.58], [0.27, 0.72], [0, 0.72]]) }];
      const merlon = new RoundedBoxGeometry(0.13, 0.12, 0.13, 2, 0.025);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        parts.push({ geom: merlon, pos: [Math.cos(a) * 0.19, 0.77, Math.sin(a) * 0.19], rotY: -a });
      }
      return parts;
    }
    case 'B':
      return [
        { geom: lathe([...BASE, [0.24, 0.16], [0.16, 0.24], [0.12, 0.5], [0.2, 0.53], [0.2, 0.56], [0.09, 0.58], ...arc(0.72, 0.15, -55, 75), [0.05, 0.88], [0, 0.89]]) },
        { geom: new THREE.SphereGeometry(0.055, 16, 12), pos: [0, 0.93, 0], gold: true },
      ];
    case 'Q': {
      const parts: Parts[] = [
        { geom: lathe([...BASE, [0.26, 0.16], [0.18, 0.26], [0.13, 0.62], [0.23, 0.66], [0.23, 0.7], [0.15, 0.72], [0.21, 0.86], [0, 0.84]]) },
        { geom: new THREE.SphereGeometry(0.075, 16, 12), pos: [0, 0.92, 0], gold: true },
      ];
      const bead = new THREE.SphereGeometry(0.045, 12, 10);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        parts.push({ geom: bead, pos: [Math.cos(a) * 0.19, 0.87, Math.sin(a) * 0.19], gold: true });
      }
      return parts;
    }
    case 'K':
      return [
        { geom: lathe([...BASE, [0.27, 0.16], [0.19, 0.26], [0.14, 0.66], [0.24, 0.7], [0.24, 0.74], [0.16, 0.76], [0.21, 0.9], [0, 0.92]]) },
        { geom: new RoundedBoxGeometry(0.08, 0.26, 0.08, 2, 0.02), pos: [0, 1.04, 0], gold: true },
        { geom: new RoundedBoxGeometry(0.2, 0.08, 0.08, 2, 0.02), pos: [0, 1.07, 0], gold: true },
      ];
    case 'N': {
      const s = new THREE.Shape();
      s.moveTo(-0.17, 0.14);
      s.lineTo(0.17, 0.14);
      s.lineTo(0.1, 0.4);
      s.quadraticCurveTo(0.3, 0.46, 0.3, 0.56);
      s.quadraticCurveTo(0.3, 0.66, 0.2, 0.68);
      s.lineTo(0.08, 0.8);
      s.lineTo(0.04, 0.92);
      s.lineTo(-0.04, 0.82);
      s.quadraticCurveTo(-0.22, 0.74, -0.22, 0.5);
      s.quadraticCurveTo(-0.22, 0.3, -0.17, 0.14);
      const head = new THREE.ExtrudeGeometry(s, {
        depth: 0.2, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.035, bevelSegments: 3, curveSegments: 10,
      });
      head.translate(0, 0, -0.1);
      return [
        { geom: lathe([...BASE, [0.25, 0.16], [0.2, 0.2], [0, 0.2]]) },
        { geom: head },
        // olhinhos dos dois lados da cabeça
        { geom: new THREE.SphereGeometry(0.035, 10, 8), pos: [0.12, 0.63, 0.145], eye: true },
        { geom: new THREE.SphereGeometry(0.035, 10, 8), pos: [0.12, 0.63, -0.145], eye: true },
      ];
    }
  }
}

const partsCache = new Map<Kind, Parts[]>();
const MATS: Record<Color | 'gold' | 'eye', THREE.Material> = {
  w: toon(PAL.white, 0.45),
  b: toon(PAL.black, 0.45),
  gold: new THREE.MeshStandardMaterial({ color: PAL.gold, roughness: 0.3, metalness: 0.45 }),
  eye: toon(PAL.outline, 0.3),
};

function buildPiece(kind: Kind, color: Color): THREE.Group {
  if (!partsCache.has(kind)) partsCache.set(kind, kindParts(kind));
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.scale.setScalar(1.15);
  root.add(body);
  partsCache.get(kind)!.forEach((p) => {
    const mat = p.eye ? MATS.eye : p.gold ? MATS.gold : MATS[color];
    const g = part(p.geom, mat);
    if (p.pos) g.position.set(...p.pos);
    if (p.rotY) g.rotation.y = p.rotY;
    body.add(g);
  });
  // cavalos ficam de perfil para a câmera: brancos olham para a direita, pretos para a esquerda
  if (color === 'b') body.rotation.y = Math.PI;
  return root;
}

// ---------- utilidades ----------
const sqPos = (i: number) => new THREE.Vector3((i % N) - (N - 1) / 2, 0, Math.floor(i / N) - (N - 1) / 2);
// Esteira: cada metade é um laço de placas (uma placa = uma fileira) que dá a volta em dois tambores.
const BELT_ROWS = N / 2 - 1; // fileiras visíveis por esteira
const BELT_R = 1 / Math.PI; // raio da curva no tambor (meia volta = exatamente 1 casa)
const BELT_LOOP = 2 * BELT_ROWS + 2; // comprimento do laço, em casas
const BELT_Y = -0.06; // centro das placas (o topo fica em y = 0)
const TABLE_Y = -1.6; // tampo da mesa
const PLINTH_TOP = -0.79; // topo do bloco de madeira (logo abaixo da volta de baixo da esteira)

const RUBBER = studRubber();
// as casas da esteira são extrudadas: o UV do topo vai de -0.47 a 0.47 — desloca para centralizar as bolinhas
const BELT_RUBBER: Rubber = {
  map: RUBBER.map.clone(),
  bump: RUBBER.bump.clone(),
  rough: RUBBER.rough.clone(),
};
for (const t of [BELT_RUBBER.map, BELT_RUBBER.bump, BELT_RUBBER.rough]) t.offset.set(0.5, -0.09);
/** Material de casa: borracha com bolinhas em relevo (tipo piso de ônibus). */
function rubberTile(color: number, tex: Rubber = RUBBER) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.85,
    map: tex.map,
    bumpMap: tex.bump,
    bumpScale: 1.2,
    roughnessMap: tex.rough,
  });
}
const BELT_MS = 560;

/** Malha que é deformada a cada quadro para seguir a curva da esteira. */
interface BentPart {
  mesh: THREE.Mesh;
  base: Float32Array; // posições originais (x = coluna, y = espessura, z = ao longo da esteira)
  baseN: Float32Array; // normais originais
}

/** Casa da esteira: retângulo arredondado extrudado com várias fatias ao longo do comprimento (para dobrar liso). */
function plateGeometry(): THREE.BufferGeometry {
  const w = 0.88, h = 0.06, r = 0.02;
  const sh = new THREE.Shape();
  sh.moveTo(-w / 2 + r, -h / 2);
  sh.lineTo(w / 2 - r, -h / 2);
  sh.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
  sh.lineTo(w / 2, h / 2 - r);
  sh.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
  sh.lineTo(-w / 2 + r, h / 2);
  sh.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
  sh.lineTo(-w / 2, -h / 2 + r);
  sh.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
  const g = new THREE.ExtrudeGeometry(sh, {
    depth: 0.82, steps: 10, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.03, bevelSegments: 2, curveSegments: 3,
  });
  g.translate(0, 0, -0.41); // fica de -0.45 a 0.45 em z, 0.94 x 0.12 no corte
  return g;
}

interface Belt {
  dir: 1 | -1; // sentido em z da parte de cima
  zOuter: number; // borda externa (onde as placas surgem)
  zInner: number; // borda do centro (onde as placas mergulham)
  slats: BentPart[][]; // uma placa por fileira (8 casas + borracha), que dobra nos tambores
  plateMats: THREE.MeshStandardMaterial[][]; // [placa][coluna] — cor recalculada para manter o xadrez
  spinners: THREE.Object3D[]; // tambores e cubos que giram junto
  offset: number;
  from: number;
  start: number;
}

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const easeOutBack = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
function easeOutBounce(t: number) {
  const n = 7.5625, d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
}

interface Tween {
  update(t: number): void; // t em 0..1
  start: number;
  dur: number;
  done?: () => void;
  /** Objeto animado (para não brigar com a flutuação da peça selecionada). */
  obj?: THREE.Object3D;
}

interface PieceObj { group: THREE.Group; kind: Kind; sq: number }

export type SyncMode = 'move' | 'conveyor' | 'spawn' | 'reset';

export interface Highlights {
  selected: number | null;
  targets: Move[];
  last: Move | null;
  danger: number[];
}

export class Board3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private belts: Belt[] = [];
  private overlays!: { selected: THREE.Mesh; last: THREE.Mesh[]; hover: THREE.Mesh };
  private pieces = new Map<number, PieceObj>();
  private tweens: Tween[] = [];
  private markers: THREE.Group[] = [];
  private dangerRings: THREE.Mesh[] = [];
  private dust!: THREE.Points;
  private hovered = -1;
  private hl: Highlights = { selected: null, targets: [], last: null, danger: [] };
  private clock = new THREE.Clock();
  private controls: OrbitControls;
  private fitDist = 20;
  private placedCamera = false;
  private downAt: { x: number; y: number } | null = null;
  private side: 1 | -1 = 1; // 1 = câmera do lado das brancas, -1 = das pretas
  private shakeUntil = 0;
  /** Avisos para o áudio sincronizar com as animações. */
  onSound?: (name: 'land' | 'drop' | 'capture') => void;

  constructor(private container: HTMLElement, private onClick: (sq: number) => void) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.35;
    container.appendChild(this.renderer.domElement);

    this.buildLights();
    this.buildBoard();
    this.buildDecor();
    this.buildMarkers();

    const el = this.renderer.domElement;
    // câmera livre: arrastar gira em volta do tabuleiro, roda/pinça dá zoom
    this.controls = new OrbitControls(this.camera, el);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false;
    this.controls.minDistance = 7;
    this.controls.maxDistance = 32;
    this.controls.maxPolarAngle = THREE.MathUtils.degToRad(80); // não deixa ir para baixo da mesa
    this.controls.rotateSpeed = 0.6;

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();

    el.addEventListener('pointermove', (e) => this.onPointer(e, false));
    // clique = apertar e soltar quase no mesmo lugar (se arrastou, era para girar a câmera)
    el.addEventListener('pointerdown', (e) => (this.downAt = { x: e.clientX, y: e.clientY }));
    el.addEventListener('pointerup', (e) => {
      const d = this.downAt;
      this.downAt = null;
      if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) this.onPointer(e, true);
    });
    el.addEventListener('pointerleave', () => { this.hovered = -1; this.updateOverlays(); });

    this.renderer.setAnimationLoop(() => this.frame());
  }

  // ---------- montagem ----------

  private buildLights() {
    this.scene.add(new THREE.HemisphereLight(0xfff4e0, 0xc9a27a, 1.0));
    const sun = new THREE.DirectionalLight(0xffe8c7, 2.0);
    sun.position.set(-5, 12, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -9;
    sc.right = sc.top = 9;
    sc.near = 1;
    sc.far = 30;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun);
  }

  private buildBoard() {
    // mesa
    const table = new THREE.Mesh(new THREE.CylinderGeometry(40, 40, 0.4, 64), toon(PAL.table));
    table.position.y = TABLE_Y - 0.2;
    table.receiveShadow = true;
    this.scene.add(table);

    // plataforma central fixa (as duas linhas do meio)
    // bloco de madeira que levanta o tabuleiro todo (esteiras apoiadas em cima)
    const wood = toon(PAL.wood);
    const plinthH = PLINTH_TOP - TABLE_Y;
    const plinth = part(new RoundedBoxGeometry(8.4, plinthH, 7.9, 4, 0.12), wood);
    plinth.position.y = TABLE_Y + plinthH / 2;
    this.scene.add(plinth);
    // plataforma central fixa (as duas linhas do meio)
    const baseH = -0.24 - PLINTH_TOP;
    const base = part(new RoundedBoxGeometry(8.4, baseH, 2.0, 4, 0.08), wood);
    base.position.y = PLINTH_TOP + baseH / 2;
    this.scene.add(base);
    const tileGeom = new RoundedBoxGeometry(0.95, 0.24, 0.95, 3, 0.06);
    for (const r of [N / 2 - 1, N / 2]) {
      for (let c = 0; c < N; c++) {
        const dark = (r + c) % 2 === 1;
        const tile = new THREE.Mesh(tileGeom, rubberTile(dark ? PAL.midDark : PAL.midLight));
        tile.position.copy(sqPos(r * N + c)).setY(-0.12);
        tile.receiveShadow = true;
        this.scene.add(tile);
      }
    }

    // as duas esteiras: a de cima anda para +z, a de baixo para -z (sempre rumo ao centro)
    const half = N / 2;
    this.buildBelt(1, -half, -1);
    this.buildBelt(-1, half, 1);
  }

  private buildBelt(dir: 1 | -1, zOuter: number, zInner: number) {
    const belt: Belt = { dir, zOuter, zInner, slats: [], plateMats: [], spinners: [], offset: 0, from: 0, start: -1 };
    const yc = BELT_Y - BELT_R;

    // placas: uma por fileira, 8 casas cada; a cor de cada casa segue o xadrez do tabuleiro.
    // Cada placa é deformada para dobrar em volta dos tambores (nada fura a plataforma do meio).
    const plateGeom = plateGeometry();
    const rubberGeom = new THREE.BoxGeometry(8.0, 0.05, 0.98, 1, 1, 12);
    const rubber = toon(PAL.rubber, 0.9);
    const bent = (geom: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number): BentPart => {
      const g = geom.clone();
      g.translate(x, y, 0);
      const mesh = new THREE.Mesh(g, mat);
      mesh.frustumCulled = false; // a malha muda de lugar a cada quadro
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      return {
        mesh,
        base: Float32Array.from(g.attributes.position.array as Float32Array),
        baseN: Float32Array.from(g.attributes.normal.array as Float32Array),
      };
    };
    for (let i = 0; i < BELT_LOOP; i++) {
      const parts: BentPart[] = [bent(rubberGeom, rubber, 0, -0.05)];
      const mats: THREE.MeshStandardMaterial[] = [];
      for (let c = 0; c < N; c++) {
        const mat = rubberTile(PAL.conveyLight, BELT_RUBBER);
        const p = bent(plateGeom, mat, c - (N - 1) / 2, 0);
        p.mesh.castShadow = true;
        parts.push(p);
        mats.push(mat);
      }
      belt.slats.push(parts);
      belt.plateMats.push(mats);
    }

    // tambores nas duas pontas (à mostra)
    const drumGeom = new THREE.CylinderGeometry(BELT_R - 0.09, BELT_R - 0.09, 8.05, 24);
    drumGeom.rotateZ(Math.PI / 2);
    const drumMat = toon(PAL.roller, 0.5);
    for (const z of [zOuter, zInner]) {
      const drum = new THREE.Group();
      drum.add(new THREE.Mesh(drumGeom, drumMat));
      drum.position.set(0, yc, z);
      this.scene.add(drum);
      belt.spinners.push(drum);
    }

    this.belts.push(belt);
    this.placeBelt(belt);
  }

  /** Ponto do laço a uma distância s: altura, profundidade e ângulo de inclinação da correia ali. */
  private pathAt(b: Belt, s: number): [number, number, number] {
    const L = BELT_LOOP, R = BELT_R, n = BELT_ROWS, d = b.dir;
    s = ((s % L) + L) % L;
    const yc = BELT_Y - R;
    if (s < n) {
      // em cima, andando para o centro
      return [BELT_Y, b.zOuter + d * s, 0];
    } else if (s < n + 1) {
      // dobra no tambor do centro
      const th = Math.PI * (s - n);
      return [yc + R * Math.cos(th), b.zInner + d * R * Math.sin(th), d * th];
    } else if (s < 2 * n + 1) {
      // volta por baixo, de cabeça para baixo
      return [yc - R, b.zInner - d * (s - n - 1), d * Math.PI];
    }
    // sobe pelo tambor de fora
    const th = Math.PI * (s - 2 * n - 1);
    return [yc - R * Math.cos(th), b.zOuter - d * R * Math.sin(th), d * (Math.PI + th)];
  }

  /** Deforma uma placa para que siga o laço a partir da posição sc (centro da placa). */
  private bendPart(b: Belt, part: BentPart, sc: number, cache: Map<number, [number, number, number, number, number]>) {
    const pos = part.mesh.geometry.attributes.position as THREE.BufferAttribute;
    const nor = part.mesh.geometry.attributes.normal as THREE.BufferAttribute;
    const P = pos.array as Float32Array, Nn = nor.array as Float32Array;
    const { base, baseN } = part;
    for (let v = 0; v < base.length; v += 3) {
      const zl = base[v + 2];
      let e = cache.get(zl);
      if (!e) {
        const [py, pz, phi] = this.pathAt(b, sc + b.dir * zl);
        e = [py, pz, Math.cos(phi), Math.sin(phi), 0];
        cache.set(zl, e);
      }
      const [py, pz, c, sn] = e;
      const yl = base[v + 1];
      P[v] = base[v];
      P[v + 1] = py + c * yl;
      P[v + 2] = pz + sn * yl;
      const ny = baseN[v + 1], nz = baseN[v + 2];
      Nn[v] = baseN[v];
      Nn[v + 1] = ny * c - nz * sn;
      Nn[v + 2] = ny * sn + nz * c;
    }
    pos.needsUpdate = true;
    nor.needsUpdate = true;
  }

  private placeBelt(b: Belt) {
    const light = new THREE.Color(PAL.conveyLight), dark = new THREE.Color(PAL.conveyDark);
    b.slats.forEach((parts, i) => {
      const s = i + 0.5 + b.offset;
      const cache = new Map<number, [number, number, number, number, number]>();
      for (const part of parts) this.bendPart(b, part, s, cache);
      // xadrez: a cor acompanha a fileira em que a placa está; no meio do movimento, mistura as duas
      const x = (((s - 0.5) % BELT_LOOP) + BELT_LOOP) % BELT_LOOP; // 0 = fileira de fora
      const k = Math.floor(x), frac = x - k;
      const rowOf = (j: number) => (b.dir === 1 ? j : N - 1 - j);
      b.plateMats[i].forEach((mat, c) => {
        const ca = (rowOf(k) + c) % 2 ? dark : light;
        const cb = (rowOf(k + 1) + c) % 2 ? dark : light;
        mat.color.copy(ca).lerp(cb, frac);
      });
    });
    for (const sp of b.spinners) sp.rotation.x = (b.dir * b.offset) / BELT_R;
  }

  private buildDecor() {
    // vaso de planta
    const plant = new THREE.Group();
    const pot = part(new THREE.CylinderGeometry(0.55, 0.42, 0.8, 24), toon(0xd9774b));
    pot.position.y = 0.4;
    plant.add(pot);
    const soil = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.05, 24), toon(0x5b3a29));
    soil.position.y = 0.79;
    plant.add(soil);
    const leafGeom = new THREE.IcosahedronGeometry(0.42, 1);
    const leafMat = toon(0x7fb069);
    [[0, 1.3, 0, 1.1], [0.35, 1.05, 0.2, 0.8], [-0.35, 1.1, -0.1, 0.85], [0.1, 1.75, -0.1, 0.75], [-0.15, 1.05, 0.35, 0.7]].forEach(
      ([x, y, z, sc]) => {
        const leaf = part(leafGeom, leafMat);
        leaf.position.set(x, y, z);
        leaf.scale.setScalar(sc);
        plant.add(leaf);
      },
    );
    plant.position.set(-7.3, TABLE_Y, -4.2);
    this.scene.add(plant);

    // caneca
    const mug = new THREE.Group();
    const cup = part(new THREE.CylinderGeometry(0.42, 0.38, 0.85, 28), toon(0xf4a259));
    cup.position.y = 0.42;
    mug.add(cup);
    const coffee = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.02, 28), toon(0x6b4226));
    coffee.position.y = 0.8;
    mug.add(coffee);
    const handle = part(new THREE.TorusGeometry(0.22, 0.07, 10, 20), toon(0xf4a259));
    handle.position.set(0.45, 0.45, 0);
    mug.add(handle);
    mug.position.set(6.3, TABLE_Y, 5.2);
    mug.rotation.y = -0.6;
    this.scene.add(mug);

    // pilha de livros
    const books = new THREE.Group();
    [[0x6d9dc5, 0], [0xe9c46a, 0.25], [0xb56576, -0.15]].forEach(([color, rot], i) => {
      const bk = part(new RoundedBoxGeometry(1.5, 0.28, 1.05, 2, 0.05), toon(color));
      bk.position.y = 0.14 + i * 0.29;
      bk.rotation.y = rot;
      books.add(bk);
    });
    books.position.set(7.2, TABLE_Y, -3.8);
    this.scene.add(books);

    // poeirinha flutuando na luz
    const count = 70;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 18;
      pos[i * 3 + 1] = Math.random() * 6;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 14;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(
      g,
      new THREE.PointsMaterial({ color: 0xfff3d1, size: 0.07, transparent: true, opacity: 0.7, depthWrite: false }),
    );
    this.scene.add(this.dust);
  }

  private buildMarkers() {
    const dot = new THREE.CylinderGeometry(0.13, 0.13, 0.05, 24);
    const ring = new THREE.TorusGeometry(0.4, 0.05, 10, 36);
    ring.rotateX(Math.PI / 2);
    for (let i = 0; i < 32; i++) {
      const m = new THREE.Group();
      const d = part(dot, toon(PAL.target));
      d.name = 'dot';
      const r = part(ring, toon(PAL.capture));
      r.name = 'ring';
      m.add(d, r);
      m.visible = false;
      this.scene.add(m);
      this.markers.push(m);
    }
    const overlay = (color: number, opacity: number) => {
      const g = new THREE.PlaneGeometry(0.94, 0.94);
      g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
      m.visible = false;
      m.renderOrder = 1;
      this.scene.add(m);
      return m;
    };
    this.overlays = {
      last: [overlay(PAL.last, 0.45), overlay(PAL.last, 0.45)],
      selected: overlay(PAL.selected, 0.7),
      hover: overlay(0xffffff, 0.25),
    };
    for (let i = 0; i < 2; i++) {
      const dr = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.06, 10, 36), new THREE.MeshBasicMaterial({ color: PAL.danger, transparent: true }));
      dr.geometry.rotateX(Math.PI / 2);
      dr.visible = false;
      this.scene.add(dr);
      this.dangerRings.push(dr);
    }
  }

  // ---------- câmera e entrada ----------

  private resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    const aspect = w / h;
    this.camera.aspect = aspect;
    // distância que enquadra o tabuleiro em qualquer proporção de tela
    const radius = 6.0;
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    this.fitDist = Math.max(radius / tanV, radius / (tanV * aspect)) * 0.98;
    this.camera.updateProjectionMatrix();
    if (!this.placedCamera) this.resetCamera();
  }

  /** Volta a câmera para a vista padrão, do lado de quem está jogando. */
  resetCamera() {
    this.placedCamera = true;
    const dir = new THREE.Vector3(0, 1, this.side).normalize();
    this.controls.target.set(0, -0.6, 0.3 * this.side);
    this.camera.position.copy(dir.multiplyScalar(this.fitDist)).add(new THREE.Vector3(0, 0, 0.3 * this.side));
    this.controls.update();
  }

  private pick(e: PointerEvent): number {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    // peças primeiro (são altas e cobrem a casa de trás)
    const groups = [...this.pieces.values()];
    const hitP = this.raycaster.intersectObjects(groups.map((p) => p.group), true)[0];
    if (hitP) {
      let o: THREE.Object3D | null = hitP.object;
      while (o && !groups.some((p) => p.group === o)) o = o.parent;
      const found = groups.find((p) => p.group === o);
      if (found) return found.sq;
    }
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit)) return -1;
    const c = Math.round(hit.x + (N - 1) / 2), r = Math.round(hit.z + (N - 1) / 2);
    return c >= 0 && c < N && r >= 0 && r < N ? r * N + c : -1;
  }

  private onPointer(e: PointerEvent, click: boolean) {
    const sq = this.pick(e);
    if (click) {
      if (sq >= 0) this.onClick(sq);
      return;
    }
    if (sq !== this.hovered) {
      this.hovered = sq;
      this.renderer.domElement.style.cursor = sq >= 0 ? 'pointer' : 'default';
      this.updateOverlays();
    }
  }

  // ---------- API pública ----------

  sync(s: GameState, mode: SyncMode, spawned: number[] = []) {
    const now = performance.now();
    const alive = new Set<number>();
    s.board.forEach((p, sq) => {
      if (!p) return;
      alive.add(p.id);
      let obj = this.pieces.get(p.id);
      const target = sqPos(sq);

      if (obj && obj.kind !== p.kind) {
        // promoção: troca o modelo com um "pop"
        const g = buildPiece(p.kind, p.color);
        g.position.copy(obj.group.position);
        this.scene.remove(obj.group);
        obj.group = g;
        obj.kind = p.kind;
        this.scene.add(g);
        this.popScale(g, now + 350);
      }

      if (!obj) {
        const g = buildPiece(p.kind, p.color);
        obj = { group: g, kind: p.kind, sq };
        this.pieces.set(p.id, obj);
        this.scene.add(g);
        g.position.copy(target);
        if (spawned.includes(p.id)) this.dropIn(g, target, now);
        return;
      }

      if (obj.sq !== sq || mode === 'reset') {
        const from = obj.group.position.clone();
        obj.sq = sq;
        if (mode === 'move') this.hop(obj.group, from, target, now);
        else if (mode === 'conveyor') this.slide(obj.group, from, target, now);
        else obj.group.position.copy(target);
      }
    });

    for (const [id, obj] of this.pieces) {
      if (alive.has(id)) continue;
      this.pieces.delete(id);
      this.capture(obj.group, now + (mode === 'move' ? 230 : 0));
    }
  }

  clear() {
    for (const obj of this.pieces.values()) this.scene.remove(obj.group);
    this.pieces.clear();
    this.tweens = [];
  }

  setHighlights(h: Highlights) {
    this.hl = h;
    this.updateOverlays();
    this.markers.forEach((m, i) => {
      const t = h.targets[i];
      m.visible = !!t;
      if (!t) return;
      const occupied = [...this.pieces.values()].some((p) => p.sq === t.to);
      m.position.copy(sqPos(t.to)).setY(0.02);
      m.getObjectByName('dot')!.visible = !occupied;
      m.getObjectByName('ring')!.visible = occupied;
    });
    this.dangerRings.forEach((r, i) => {
      const sq = h.danger[i];
      r.visible = sq !== undefined;
      if (sq !== undefined) r.position.copy(sqPos(sq)).setY(0.03);
    });
  }

  pulseConveyor() {
    const now = performance.now();
    for (const b of this.belts) {
      b.from = b.offset = Math.round(b.offset);
      b.start = now;
    }
    this.shakeUntil = now + 380;
  }

  /** Coloca a câmera do lado de quem está jogando. */
  setPerspective(color: Color) {
    this.side = color === 'w' ? 1 : -1;
    this.resetCamera();
  }

  // ---------- animações ----------

  private addTween(t: Tween) {
    this.tweens.push(t);
  }

  private hop(g: THREE.Group, from: THREE.Vector3, to: THREE.Vector3, now: number) {
    const height = 0.5 + from.distanceTo(to) * 0.12;
    this.addTween({
      obj: g, start: now, dur: 420,
      update: (t) => {
        const e = easeInOut(t);
        g.position.lerpVectors(from, to, e);
        g.position.y = Math.sin(Math.PI * e) * height;
        // achata um pouquinho ao pousar
        const squash = t > 0.85 ? 1 - Math.sin(((t - 0.85) / 0.15) * Math.PI) * 0.12 : 1;
        g.scale.set(2 - squash, squash, 2 - squash);
      },
      done: () => this.onSound?.('land'),
    });
  }

  private slide(g: THREE.Group, from: THREE.Vector3, to: THREE.Vector3, now: number) {
    this.addTween({
      obj: g, start: now, dur: BELT_MS,
      update: (t) => {
        g.position.lerpVectors(from, to, easeInOut(t));
        // balança para trás no arranque, para frente na freada
        g.rotation.x = Math.sin(t * Math.PI * 2) * -0.07 * (to.z > from.z ? 1 : -1);
      },
    });
  }

  private dropIn(g: THREE.Group, to: THREE.Vector3, now: number) {
    g.position.set(to.x, 5, to.z);
    let landed = false;
    this.addTween({
      obj: g, start: now, dur: 750,
      update: (t) => {
        g.position.y = 5 * (1 - easeOutBounce(t));
        if (!landed && t >= 1 / 2.75) {
          landed = true;
          this.onSound?.('drop');
        }
      },
      done: () => this.puff(to, PAL.white, 6),
    });
  }

  private popScale(g: THREE.Group, at: number) {
    this.addTween({ start: at, dur: 400, update: (t) => g.scale.setScalar(0.4 + 0.6 * easeOutBack(t)) });
  }

  private capture(g: THREE.Group, at: number) {
    const p = g.position.clone();
    this.addTween({
      start: at, dur: 320,
      update: (t) => {
        g.scale.setScalar(1 - easeInOut(t));
        g.rotation.y = t * 4;
        g.position.y = p.y + t * 0.6;
      },
      done: () => {
        this.scene.remove(g);
        this.onSound?.('capture');
        this.puff(p, 0xfff1d6, 9);
      },
    });
  }

  private puff(at: THREE.Vector3, color: number, n: number) {
    const now = performance.now();
    const geom = new THREE.SphereGeometry(0.09, 8, 6);
    for (let i = 0; i < n; i++) {
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true });
      const m = new THREE.Mesh(geom, mat);
      const a = (i / n) * Math.PI * 2 + Math.random();
      const v = new THREE.Vector3(Math.cos(a), 0.6 + Math.random() * 0.6, Math.sin(a)).multiplyScalar(0.6);
      m.position.copy(at).setY(0.15);
      this.scene.add(m);
      this.addTween({
        start: now, dur: 450,
        update: (t) => {
          m.position.set(at.x + v.x * t, 0.15 + v.y * t, at.z + v.z * t);
          m.scale.setScalar(1 + t);
          mat.opacity = 1 - t;
        },
        done: () => { this.scene.remove(m); mat.dispose(); },
      });
    }
  }

  private updateOverlays() {
    const { selected, last } = this.hl;
    const place = (m: THREE.Mesh, sq: number | null | undefined) => {
      m.visible = sq !== null && sq !== undefined && sq >= 0;
      if (m.visible) m.position.copy(sqPos(sq!)).setY(0.006);
    };
    place(this.overlays.last[0], last?.from);
    place(this.overlays.last[1], last?.to);
    place(this.overlays.selected, selected);
    place(this.overlays.hover, this.hovered === selected ? -1 : this.hovered);
  }

  private frame() {
    const now = performance.now();
    const time = this.clock.getElapsedTime();

    this.tweens = this.tweens.filter((tw) => {
      if (now < tw.start) return true;
      const t = Math.min(1, (now - tw.start) / tw.dur);
      tw.update(t);
      if (t >= 1) {
        tw.done?.();
        return false;
      }
      return true;
    });

    // peça selecionada flutua
    const animating = new Set(this.tweens.map((t) => t.obj));
    for (const obj of this.pieces.values()) {
      if (animating.has(obj.group)) continue;
      const y = obj.sq === this.hl.selected ? 0.18 + Math.sin(time * 4) * 0.05 : 0;
      obj.group.position.y += (y - obj.group.position.y) * 0.3;
    }

    // marcadores pulsam
    for (const m of this.markers) if (m.visible) m.scale.setScalar(1 + Math.sin(time * 5) * 0.08);
    for (const r of this.dangerRings) {
      if (!r.visible) continue;
      r.scale.setScalar(1 + Math.sin(time * 6) * 0.12);
      (r.material as THREE.MeshBasicMaterial).opacity = 0.65 + Math.sin(time * 6) * 0.35;
    }

    // esteiras andando
    for (const b of this.belts) {
      if (b.start < 0) continue;
      const t = Math.min(1, (now - b.start) / BELT_MS);
      b.offset = b.from + easeInOut(t);
      if (t >= 1) b.start = -1;
      this.placeBelt(b);
    }

    // poeira
    const pos = this.dust.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      let y = pos.getY(i) + 0.003;
      if (y > 6) y = 0;
      pos.setY(i, y);
      pos.setX(i, pos.getX(i) + Math.sin(time * 0.5 + i) * 0.002);
    }
    pos.needsUpdate = true;

    this.controls.update();
    // tremidinha quando a esteira anda (desfeita logo depois de desenhar)
    const shake = new THREE.Vector3();
    if (now < this.shakeUntil) {
      const k = (this.shakeUntil - now) / 380;
      shake.set((Math.random() - 0.5) * 0.12 * k, (Math.random() - 0.5) * 0.12 * k, 0);
    }
    this.camera.position.add(shake);
    this.renderer.render(this.scene, this.camera);
    this.camera.position.sub(shake);
  }
}
