// Cena 3D: balcão de kaiten-zushi em clima de anime aquarela. As metades do tabuleiro são esteiras de sushi.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { opponent } from './engine/game';
import type { Color, GameState, Kind, Move } from './engine/game';

const N = 8;

// ---------- paleta ----------
const PAL = {
  outline: 0x2b2230,
  rice: 0xf7f2e7, // peças brancas: arroz
  nori: 0x2c3a30, // peças pretas: alga
  salmon: 0xf28c5e, // detalhes das peças de arroz
  tamago: 0xf2c14e, // detalhes das peças de nori
  conveyLight: 0xf3ede2, // casas da esteira
  conveyDark: 0x34302f,
  midLight: 0xf6ecd8, // casas fixas do centro (cerâmica marfim)
  midDark: 0x1c1517, // (laca preta)
  lacquer: 0xc8432f, // laca vermelha da plataforma central
  counter: 0xb98c5c, // madeira do balcão sob as esteiras
  table: 0xead2a8, // tampo de hinoki
  roller: 0xc9ccd1,
  rubber: 0x5a5350,
  porcelain: 0xfbf8f1,
  target: 0x3f6fb5,
  capture: 0xd9502f,
  danger: 0xe63946,
  selected: 0xfff1b8,
  last: 0xffc96b,
};

/**
 * Tema escuro: mesma luz do dia, só a paleta muda. Cada cor de cenário tem sua versão noturna
 * (madeira escura, casas cor de ardósia, laca mais funda); peças e objetos pequenos ficam iguais.
 */
const NIGHT: Partial<Record<number, number>> = {
  [PAL.table]: 0x2b2535, // tampo: madeira escura arroxeada
  [PAL.counter]: 0x4a3529, // bloco: nogueira
  [PAL.lacquer]: 0x93281e, // laca vermelha mais funda
  [PAL.midLight]: 0x8a8299, // casas fixas claras: ardósia lilás
  [PAL.midDark]: 0x141017,
  [PAL.conveyLight]: 0x7d7590, // casas da esteira
  [PAL.conveyDark]: 0x1e1a24,
  [PAL.rubber]: 0x2a2630,
  [PAL.roller]: 0x6c6e7c,
};

// ---------- materiais ----------
// Estilo anime (cel shading): a luz do sol vira duas cores chapadas — lado iluminado e lado
// à sombra — com corte nítido, em vez do degradê realista; o brilho especular quase some.
// Peças e objetos ganham contorno fino colorido (ver outlineMat).
{
  const C = THREE.ShaderChunk as Record<string, string>;
  const src = C.lights_physical_pars_fragment;
  C.lights_physical_pars_fragment = src
    .replace(
      /(void RE_Direct_Physical\([^{]*\{\s*float dotNL = saturate\( dot\( geometryNormal, directLight\.direction \) \);)/,
      '$1\n\tdotNL = smoothstep( 0.12, 0.16, dotNL );',
    )
    .replace(
      'reflectedLight.directSpecular += irradiance * specularBRDF',
      'reflectedLight.directSpecular += 0.2 * irradiance * specularBRDF',
    );
  if (C.lights_physical_pars_fragment.split('smoothstep( 0.12').length !== 2) console.warn('cel shading: patch da luz não aplicou');
}
/** Campo de visão estreito: menos perspectiva, o tabuleiro fica "chapado" como uma ilustração. */
const FOV = 17;
const FOV_K = Math.tan(THREE.MathUtils.degToRad(15)) / Math.tan(THREE.MathUtils.degToRad(FOV / 2));

const toon = (color: number, roughness = 0.7) => {
  const m = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0 });
  m.userData.base = color; // cor do tema claro (o tema escuro troca pela de NIGHT)
  return m;
};

// ---------- cel shading (peças): duas cores chapadas — luz e sombra — com corte nítido ----------
function cel(params: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, envMapIntensity: 0.12, ...params });
  m.defines = { CEL: '' };
  return m;
}

/** Contorno "casco invertido": cópia da peça, inflada pela normal e vista só por dentro. */
/** fadeBase: afina o contorno até sumir perto da base (y≈0), onde a peça encosta no prato. */
function outlineMat(color: number, width = 0.032, fadeBase = false): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>\n\ttransformed += normalize( normal ) * ${width.toFixed(4)}${fadeBase ? ' * smoothstep( 0.05, 0.11, position.y )' : ''};`,
    );
  };
  m.customProgramCacheKey = () => `outline${width}${fadeBase}`;
  return m;
}
// normais suavizadas (vértices soldados) para o contorno não abrir nas quinas
const outlineGeoms = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
function outlineGeom(geom: THREE.BufferGeometry): THREE.BufferGeometry {
  let g = outlineGeoms.get(geom);
  if (!g) {
    const c = new THREE.BufferGeometry();
    c.setAttribute('position', geom.getAttribute('position'));
    if (geom.index) c.setIndex(geom.index);
    g = mergeVertices(c, 1e-4);
    g.computeVertexNormals();
    outlineGeoms.set(geom, g);
  }
  return g;
}
function withOutline(mesh: THREE.Mesh, mat: THREE.Material): THREE.Mesh {
  const o = new THREE.Mesh(outlineGeom(mesh.geometry), mat);
  o.raycast = () => {}; // o clique continua indo para a peça
  mesh.add(o);
  return mesh;
}
/** Contorna todas as malhas sólidas de um objeto (pula discos chatos, como o chá e o shoyu). */
function outlineAll(obj: THREE.Object3D, mat: THREE.Material) {
  const meshes: THREE.Mesh[] = [];
  obj.traverse((o) => {
    if (o instanceof THREE.Mesh && !(o.geometry instanceof THREE.CircleGeometry)) meshes.push(o);
  });
  for (const m of meshes) withOutline(m, mat);
}
// contorno dos objetos do balcão: marrom-escuro quente, um pouco mais fino que o das peças
const PROP_OUTLINE = outlineMat(0x4a3024, 0.02);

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

/**
 * UV por projeção de caixa: cada triângulo usa o plano em que ele mais "olha" (x, y ou z).
 * Assim a textura (grãos de arroz, fibras de nori) fica do mesmo tamanho em toda a peça,
 * sem esticar na haste como acontece com o UV do torno.
 */
const UV_SCALE = 1.7; // a textura cobre ~0.6 unidade
function boxUV(geom: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geom.index ? geom.toNonIndexed() : geom.clone();
  const pos = g.attributes.position as THREE.BufferAttribute;
  const uv = new Float32Array(pos.count * 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    n.subVectors(c, b).cross(a.clone().sub(b));
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    for (let k = 0; k < 3; k++) {
      const v = k === 0 ? a : k === 1 ? b : c;
      const [u, w] = ax >= ay && ax >= az ? [v.z, v.y] : ay >= az ? [v.x, v.z] : [v.x, v.y];
      uv[(i + k) * 2] = u * UV_SCALE;
      uv[(i + k) * 2 + 1] = w * UV_SCALE;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}
const MATS: Record<Color | 'accentW' | 'accentB' | 'eye', THREE.Material> = {
  w: cel({ color: PAL.rice }),
  b: cel({ color: PAL.nori }),
  accentW: cel({ color: PAL.salmon }), // "salmão" nas peças de arroz
  accentB: cel({ color: PAL.tamago }), // "tamago" nas peças de nori
  eye: cel({ color: PAL.outline }),
};
// contorno puxado da cor da peça (não preto chapado): marrom no arroz, verde-escuro na nori
const OUTLINE_MATS: Record<Color, THREE.Material> = { w: outlineMat(0x6a4f3c, 0.032, true), b: outlineMat(0x0b1410, 0.032, true) };

// pratinho de kaiten-zushi: a cor diz de quem é a peça (arroz = vermelho, nori = índigo)
const PLATE_H = 0.07;
const PLATE_GEOM = lathe([[0, 0], [0.24, 0], [0.25, 0.015], [0.23, 0.025], [0.36, 0.04], [0.43, 0.065], [0.44, PLATE_H], [0.41, PLATE_H], [0.34, 0.055], [0, 0.05]]);
const RIM_GEOM = new THREE.TorusGeometry(0.425, 0.022, 8, 40);
RIM_GEOM.rotateX(Math.PI / 2);
const PLATE_MAT = cel({ color: PAL.porcelain });
const PLATE_MATS: Record<Color, THREE.Material> = { w: PLATE_MAT, b: cel({ color: 0xdfe6f2 }) };
const RIM_MATS: Record<Color, THREE.Material> = {
  w: cel({ color: 0xd9503f }),
  b: cel({ color: 0x34509a }),
};

function buildPiece(kind: Kind, color: Color): THREE.Group {
  if (!partsCache.has(kind)) partsCache.set(kind, kindParts(kind).map((p) => ({ ...p, geom: boxUV(p.geom) })));
  const root = new THREE.Group();
  const plate = part(PLATE_GEOM, PLATE_MATS[color]);
  // prato sem contorno: é côncavo, e o casco invertido aparecia como um anel "flutuando" lá dentro
  const rim = new THREE.Mesh(RIM_GEOM, RIM_MATS[color]);
  rim.position.y = PLATE_H - 0.004;
  plate.add(rim);
  root.add(plate);
  const body = new THREE.Group();
  root.add(body);
  root.userData.body = body;
  partsCache.get(kind)!.forEach((p) => {
    const mat = p.eye ? MATS.eye : p.gold ? (color === 'w' ? MATS.accentW : MATS.accentB) : MATS[color];
    const g = part(p.geom, mat);
    if (!p.eye) withOutline(g.children[0] as THREE.Mesh, OUTLINE_MATS[color]);
    if (p.pos) g.position.set(...p.pos);
    if (p.rotY) g.rotation.y = p.rotY;
    body.add(g);
  });
  // cavalos ficam de perfil para a câmera: brancos olham para a direita, pretos para a esquerda
  if (color === 'b') body.rotation.y = Math.PI;
  const box = new THREE.Box3().setFromObject(body);
  root.userData.size = { h: box.max.y, r: Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z) };
  return root;
}

const STAND_SCALE = 0.85; // menor que o prato: a peça fica "servida" nele, com borda sobrando
/**
 * Em pé (visão 3D) ou deitada de perfil sobre o prato (visão de cima, no celular):
 * vista de cima, uma peça em pé vira só um círculo; deitada, mostra a silhueta.
 * side: de que lado está a câmera — a cabeça da peça aponta para o alto da tela.
 */
/** Balanço da câmera de vídeo: quanto vai para cada lado (graus) e quanto demora ida e volta (s). */
const ORBIT_DEG = 25;
const ORBIT_PERIOD_S = 24;

function layPiece(root: THREE.Object3D, flat: boolean, side: 1 | -1) {
  const body = root.userData.body as THREE.Group;
  const { h, r } = root.userData.size as { h: number; r: number };
  if (!flat) {
    body.rotation.x = 0;
    body.scale.setScalar(STAND_SCALE);
    body.position.set(0, 0.05, 0); // em cima do prato
    return;
  }
  const k = Math.min(STAND_SCALE, 0.8 / h); // cabe inteira no prato (0,88 de diâmetro)
  body.scale.setScalar(k);
  body.rotation.x = -side * (Math.PI / 2);
  body.position.set(0, PLATE_H + r * k * 0.8, side * (h * k) / 2);
}

// ---------- utilidades ----------
/** Vão entre cada esteira e a plataforma fixa do meio. */
const GAP = 0.3; // grande o bastante para a esteira dar a volta no tambor sem encostar na bandeja
/** Vão em uso: o das esteiras, ou 0 no tabuleiro de xadrez clássico (casas todas juntas). */
let gap = GAP;
const rowZ = (r: number) => r - (N - 1) / 2 + (r < N / 2 - 1 ? -gap : r > N / 2 ? gap : 0);
const sqPos = (i: number) => new THREE.Vector3((i % N) - (N - 1) / 2, 0, rowZ(Math.floor(i / N)));
// Esteira: cada metade é um laço de placas (uma placa = uma fileira) que dá a volta em dois tambores.
const BELT_ROWS = N / 2 - 1; // fileiras visíveis por esteira
// Curva fechada: vista de cima, a dobra é só uma faixa estreita (não parece mais uma fileira de casas)
const BELT_BEND = 0.5; // comprimento de cada meia volta no tambor, em casas (o laço precisa dar um número inteiro)
// raio menor que BELT_BEND / π: as placas se comprimem um pouco só dentro da curva (escondido pelo tambor)
const BELT_R = 0.11; // raio da curva no tambor
const BELT_LOOP = 2 * BELT_ROWS + 2 * BELT_BEND; // comprimento do laço, em casas (= número de placas)
const BELT_Y = -0.06; // centro das placas (o topo fica em y = 0)
const TABLE_Y = -1.6; // tampo da mesa
const PLINTH_TOP = BELT_Y - 2 * BELT_R - 0.09; // topo do bloco de madeira (logo abaixo da volta de baixo da esteira)

/**
 * Posição do sol pela hora local: nasce de um lado da mesa (6h), passa alto pelo lado das brancas ao meio-dia
 * e se põe do outro lado (18h). À noite (no tema claro forçado) fica parado no ponto do pôr do sol.
 * De manhã cedo lembra a luz fixa de antes: baixa e de lado, cada objeto meio claro, meio na sombra.
 */
function sunPosition(d: Date): THREE.Vector3 {
  // em dev, ?hora=8.5 simula o horário (para conferir as sombras sem esperar o relógio)
  const fake = import.meta.env.DEV ? Number(new URLSearchParams(location.search).get('hora') ?? NaN) : NaN;
  const h = Number.isFinite(fake) ? fake : d.getHours() + d.getMinutes() / 60;
  const t = THREE.MathUtils.clamp((h - 6) / 12, 0, 1); // 0 = nascer, 1 = pôr
  const el = THREE.MathUtils.degToRad(24 + 40 * Math.sin(Math.PI * t)); // 24° no horizonte, 64° ao meio-dia
  const az = THREE.MathUtils.degToRad(165 - 150 * t); // de x− (manhã) para x+ (tarde), passando por z+ (lado das brancas)
  const R = 12.5;
  return new THREE.Vector3(R * Math.cos(el) * Math.cos(az), R * Math.sin(el), R * Math.cos(el) * Math.sin(az));
}

/** Material de casa: cor chapada, sem textura (estilo anime). */
function paintedTile(color: number) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.8 });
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
    depth: 0.82, steps: 18, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.03, bevelSegments: 2, curveSegments: 3,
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

interface PieceObj { group: THREE.Group; kind: Kind; color: Color; sq: number }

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
  private camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 200);
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private belts: Belt[] = [];
  /** O tabuleiro do Kaitenmate (bloco, bandeja, esteiras) e o de xadrez clássico: um aparece de cada vez. */
  private kaitenBoard = new THREE.Group();
  private chessBoard = new THREE.Group();
  private chess = false;
  private overlays!: { selected: THREE.Mesh; last: THREE.Mesh[]; hover: THREE.Mesh };
  private pieces = new Map<number, PieceObj>();
  private tweens: Tween[] = [];
  private particles = new Set<THREE.Mesh>();
  private markers: THREE.Group[] = [];
  private dangerRings: THREE.Mesh[] = [];
  private petals!: THREE.InstancedMesh;
  private petalState: { x: number; y: number; z: number; spin: number; speed: number }[] = [];
  private hovered = -1;
  private hl: Highlights = { selected: null, targets: [], last: null, danger: [] };
  private clock = new THREE.Clock();
  private controls: OrbitControls;
  private fitDist = 20;
  private placedCamera = false;
  private userMoved = false; // a pessoa já girou/aproximou a câmera?
  /** Áreas da tela cobertas pela interface (px): o tabuleiro é enquadrado no espaço que sobra. */
  private insets = { top: 0, left: 0, right: 0, bottom: 0 };
  private downAt: { x: number; y: number } | null = null;
  private side: 1 | -1 = 1; // 1 = câmera do lado das brancas, -1 = das pretas
  /** Quem assiste (replay/live de outros): câmera de lado, brancas à esquerda e pretas à direita, sem favorecer ninguém. */
  private spectator = false;
  /** Câmera balançando devagar em volta da mesa (vídeo): para quando a pessoa gira a câmera na mão. */
  private orbit = false;
  private flat = false; // visão de cima com peças deitadas (celular)
  private shakeUntil = 0;
  /** Avisos para o áudio sincronizar com as animações. */
  onSound?: (name: 'land' | 'drop' | 'capture' | 'plate') => void;
  /** Pilhas de pratinhos no balcão: peças que cada cor capturou (a "conta" do kaiten). */
  private stacks: Record<Color, THREE.Object3D[]> = { w: [], b: [] };
  private hemi!: THREE.HemisphereLight;
  private sun!: THREE.DirectionalLight;
  /** Cores das casas da esteira no tema atual (as placas são repintadas a cada quadro). */
  private beltColors = { light: new THREE.Color(PAL.conveyLight), dark: new THREE.Color(PAL.conveyDark) };
  private dark = false;
  private sunCheckedAt = -Infinity; // última vez (relógio da cena, s) que o sol foi reposicionado

  constructor(private container: HTMLElement, private onClick: (sq: number) => void) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.12;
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
    this.controls.minDistance = 7 * FOV_K;
    this.controls.maxDistance = 32 * FOV_K;
    this.controls.maxPolarAngle = THREE.MathUtils.degToRad(80); // não deixa ir para baixo da mesa
    this.controls.rotateSpeed = 0.6;
    this.controls.addEventListener('start', () => (this.userMoved = true));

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
    this.hemi = new THREE.HemisphereLight(0xc8d2f4, 0xdcc0cc, 1.25); // sombra puxada pro lilás, como em fundo pintado
    this.scene.add(this.hemi);
    const sun = (this.sun = new THREE.DirectionalLight(0xffd9a8, 2.2));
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
    this.applyLight();
  }

  /** Tema escuro: a mesma cena com a paleta da noite (a luz quase não muda, só fica com tom de luar). */
  setTheme(dark: boolean) {
    if (dark === this.dark) return;
    this.dark = dark;
    this.applyLight();
    this.scene.traverse((o) => {
      const mats = (o as THREE.Mesh).material;
      if (!mats) return;
      for (const m of Array.isArray(mats) ? mats : [mats]) {
        const base = m.userData.base as number | undefined;
        if (base === undefined || !(m instanceof THREE.MeshStandardMaterial)) continue;
        m.color.setHex(dark ? (NIGHT[base] ?? base) : base);
      }
    });
    this.beltColors.light.setHex(dark ? NIGHT[PAL.conveyLight]! : PAL.conveyLight);
    this.beltColors.dark.setHex(dark ? NIGHT[PAL.conveyDark]! : PAL.conveyDark);
    for (const b of this.belts) this.placeBelt(b);
  }

  private applyLight() {
    if (this.dark) {
      // luar: mesma força do sol, só mais frio; parado na posição clássica (baixa e de lado)
      this.hemi.color.set(0xb4bde8);
      this.hemi.groundColor.set(0xb8a8c8);
      this.hemi.intensity = 1.25;
      this.sun.color.set(0xdfe2ff);
      this.sun.intensity = 2.2;
      this.sun.position.set(-8, 9.5, 2);
    } else {
      this.hemi.color.set(0xc8d2f4);
      this.hemi.groundColor.set(0xdcc0cc);
      this.hemi.intensity = 1.25;
      this.sun.color.set(0xffd9a8);
      this.sun.intensity = 2.2;
      this.sun.position.copy(sunPosition(new Date()));
    }
  }

  private buildBoard() {
    // mesa
    const table = new THREE.Mesh(new THREE.CylinderGeometry(40, 40, 0.4, 64), toon(PAL.table));
    table.position.y = TABLE_Y - 0.2;
    table.receiveShadow = true;
    this.scene.add(table);
    // tudo o que é montado daqui até o fim (inclusive as esteiras) vai para o grupo do tabuleiro do Kaitenmate
    const before = new Set(this.scene.children);

    // plataforma central fixa (as duas linhas do meio)
    // bloco de madeira que levanta o tabuleiro todo (esteiras apoiadas em cima)
    const wood = toon(PAL.counter);
    const lacquer = toon(PAL.lacquer, 0.3);
    const plinthH = PLINTH_TOP - TABLE_Y;
    const plinth = part(new RoundedBoxGeometry(8.4, plinthH, 7.9 + 2 * GAP, 4, 0.12), wood);
    plinth.position.y = TABLE_Y + plinthH / 2;
    outlineAll(plinth, PROP_OUTLINE);
    this.scene.add(plinth);
    // plataforma central fixa (as duas linhas do meio)
    const baseH = -0.24 - PLINTH_TOP;
    // "bandeja" de laca vermelha: base + borda elevada que ocupa o vão até as esteiras
    // borda fina encostada nas casas fixas (que vão até ±0.975); a volta da esteira começa em ±1.13 (vão 0.3 − raio 0.11 − placa)
    const RIM_Z = 1.03, RIM_D = 0.1;
    const base = part(new RoundedBoxGeometry(8.4, baseH, 2 * RIM_Z + RIM_D, 4, 0.04), lacquer);
    base.position.y = PLINTH_TOP + baseH / 2;
    outlineAll(base, PROP_OUTLINE);
    this.scene.add(base);
    const rimTop = 0.07;
    for (const z of [-RIM_Z, RIM_Z]) {
      const rail = part(new RoundedBoxGeometry(8.28, rimTop + 0.3, RIM_D, 3, 0.03), lacquer);
      rail.position.set(0, (rimTop - 0.3) / 2, z);
      outlineAll(rail, PROP_OUTLINE);
      this.scene.add(rail);
    }
    for (const x of [-4.07, 4.07]) {
      const rail = part(new RoundedBoxGeometry(0.14, rimTop + 0.3, 2 * RIM_Z + RIM_D, 3, 0.03), lacquer);
      rail.position.set(x, (rimTop - 0.3) / 2, 0);
      outlineAll(rail, PROP_OUTLINE);
      this.scene.add(rail);
    }
    const capMat = toon(0xd9b45a, 0.6);
    for (const x of [-4.07, 4.07]) {
      for (const z of [-RIM_Z, RIM_Z]) {
        const cap = part(new THREE.CylinderGeometry(0.09, 0.1, 0.06, 20), capMat);
        cap.position.set(x, rimTop + 0.02, z);
        this.scene.add(cap);
      }
    }
    // casas fixas do meio: cor chapada, como o resto
    const ceramic = (color: number) => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: 0.4 });
      m.userData.base = color;
      return m;
    };
    const ivory = ceramic(PAL.midLight), black = ceramic(PAL.midDark);
    const tileGeom = new RoundedBoxGeometry(0.95, 0.24, 0.95, 3, 0.06);
    for (const r of [N / 2 - 1, N / 2]) {
      for (let c = 0; c < N; c++) {
        const tile = new THREE.Mesh(tileGeom, (r + c) % 2 ? black : ivory);
        tile.position.copy(sqPos(r * N + c)).setY(-0.12);
        tile.receiveShadow = true;
        this.scene.add(tile);
      }
    }

    // as duas esteiras: a de cima anda para +z, a de baixo para -z (sempre rumo ao centro)
    const half = N / 2;
    this.buildBelt(1, -half - GAP, -1 - GAP);
    this.buildBelt(-1, half + GAP, 1 + GAP);
    for (const o of [...this.scene.children]) if (!before.has(o)) this.kaitenBoard.add(o);
    this.scene.add(this.kaitenBoard);
    this.buildChessBoard();
  }

  /**
   * Tabuleiro do xadrez clássico: o mesmo bloco de madeira e a mesma laca vermelha, mas com as 64 casas de
   * cerâmica juntas (sem esteiras e sem vão). Começa escondido (setChess).
   */
  private buildChessBoard() {
    const g = this.chessBoard;
    const wood = toon(PAL.counter);
    const lacquer = toon(PAL.lacquer, 0.3);
    const plinthH = PLINTH_TOP - TABLE_Y;
    const plinth = part(new RoundedBoxGeometry(8.7, plinthH, 8.7, 4, 0.12), wood);
    plinth.position.y = TABLE_Y + plinthH / 2;
    outlineAll(plinth, PROP_OUTLINE);
    g.add(plinth);
    const baseH = -0.24 - PLINTH_TOP;
    const base = part(new RoundedBoxGeometry(8.4, baseH, 8.4, 4, 0.04), lacquer);
    base.position.y = PLINTH_TOP + baseH / 2;
    outlineAll(base, PROP_OUTLINE);
    g.add(base);
    // borda de laca em volta das casas, com os pinos dourados nos cantos
    const rimTop = 0.07, E = 4.07;
    for (const z of [-E, E]) {
      const rail = part(new RoundedBoxGeometry(8.28, rimTop + 0.3, 0.14, 3, 0.03), lacquer);
      rail.position.set(0, (rimTop - 0.3) / 2, z);
      outlineAll(rail, PROP_OUTLINE);
      g.add(rail);
    }
    for (const x of [-E, E]) {
      const rail = part(new RoundedBoxGeometry(0.14, rimTop + 0.3, 8.28, 3, 0.03), lacquer);
      rail.position.set(x, (rimTop - 0.3) / 2, 0);
      outlineAll(rail, PROP_OUTLINE);
      g.add(rail);
    }
    const capMat = toon(0xd9b45a, 0.6);
    for (const x of [-E, E]) {
      for (const z of [-E, E]) {
        const cap = part(new THREE.CylinderGeometry(0.09, 0.1, 0.06, 20), capMat);
        cap.position.set(x, rimTop + 0.02, z);
        g.add(cap);
      }
    }
    const ceramic = (color: number) => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: 0.4 });
      m.userData.base = color;
      return m;
    };
    const ivory = ceramic(PAL.midLight), black = ceramic(PAL.midDark);
    const tileGeom = new RoundedBoxGeometry(0.95, 0.24, 0.95, 3, 0.06);
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const tile = new THREE.Mesh(tileGeom, (r + c) % 2 ? black : ivory);
        tile.position.set(c - (N - 1) / 2, -0.12, r - (N - 1) / 2);
        tile.receiveShadow = true;
        g.add(tile);
      }
    }
    g.visible = false;
    this.scene.add(g);
  }

  /** Troca para o tabuleiro de xadrez clássico (ou volta para o das esteiras). Depois, sincronize com 'reset'. */
  setChess(on: boolean) {
    if (on === this.chess) return;
    this.chess = on;
    gap = on ? 0 : GAP;
    this.kaitenBoard.visible = !on;
    this.chessBoard.visible = on;
  }

  private buildBelt(dir: 1 | -1, zOuter: number, zInner: number) {
    const belt: Belt = { dir, zOuter, zInner, slats: [], plateMats: [], spinners: [], offset: 0, from: 0, start: -1 };
    const yc = BELT_Y - BELT_R;

    // placas: uma por fileira, 8 casas cada; a cor de cada casa segue o xadrez do tabuleiro.
    // Cada placa é deformada para dobrar em volta dos tambores (nada fura a plataforma do meio).
    const plateGeom = plateGeometry();
    const rubberGeom = new THREE.BoxGeometry(8.0, 0.05, 0.98, 1, 1, 20);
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
        const mat = paintedTile(PAL.conveyLight);
        const p = bent(plateGeom, mat, c - (N - 1) / 2, 0);
        p.mesh.castShadow = true;
        parts.push(p);
        mats.push(mat);
      }
      belt.slats.push(parts);
      belt.plateMats.push(mats);
    }

    // tambores nas duas pontas (à mostra)
    const drumGeom = new THREE.CylinderGeometry(BELT_R - 0.08, BELT_R - 0.08, 8.05, 24);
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
    const B = BELT_BEND;
    if (s < n) {
      // em cima, andando para o centro
      return [BELT_Y, b.zOuter + d * s, 0];
    } else if (s < n + B) {
      // dobra no tambor do centro
      const th = (Math.PI * (s - n)) / B;
      return [yc + R * Math.cos(th), b.zInner + d * R * Math.sin(th), d * th];
    } else if (s < 2 * n + B) {
      // volta por baixo, de cabeça para baixo
      return [yc - R, b.zInner - d * (s - n - B), d * Math.PI];
    }
    // sobe pelo tambor de fora
    const th = (Math.PI * (s - 2 * n - B)) / B;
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
    const { light, dark } = this.beltColors;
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
    const y0 = TABLE_Y;
    const before = new Set(this.scene.children);
    // chawan / yunomi de chá verde
    const cup = new THREE.Group();
    const cupBody = part(lathe([[0, 0], [0.38, 0], [0.42, 0.06], [0.46, 0.8], [0.4, 0.8], [0.36, 0.1], [0, 0.1]]), toon(0x8fb59a, 0.35));
    cup.add(cupBody);
    const tea = new THREE.Mesh(new THREE.CircleGeometry(0.4, 28), toon(0xb9c46a, 0.2));
    tea.rotation.x = -Math.PI / 2;
    tea.position.y = 0.68;
    cup.add(tea);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.44, 0.1, 28, 1, true), toon(0x3f6f5a, 0.4));
    band.position.y = 0.55;
    cup.add(band);
    cup.position.set(6.4, y0, 4.6);
    this.scene.add(cup);

    // hashi no descanso
    const hashiMat = toon(0x9b2f25, 0.3);
    for (const dz of [-0.09, 0.09]) {
      const h = new THREE.CylinderGeometry(0.03, 0.05, 2.4, 10);
      h.rotateZ(Math.PI / 2);
      const stick = part(h, hashiMat);
      stick.position.set(6.4, y0 + 0.14, 2.6 + dz);
      stick.rotation.y = 0.15;
      this.scene.add(stick);
    }
    const rest = part(new RoundedBoxGeometry(0.3, 0.12, 0.3, 2, 0.05), toon(0xe8e1d4, 0.3));
    rest.position.set(5.6, y0 + 0.06, 2.6);
    this.scene.add(rest);

    // pratinho de shoyu
    const dish = part(lathe([[0, 0], [0.4, 0], [0.5, 0.1], [0.46, 0.1], [0.38, 0.04], [0, 0.04]]), toon(PAL.porcelain, 0.2));
    dish.position.set(-6.5, y0, 4.4);
    this.scene.add(dish);
    const soy = new THREE.Mesh(new THREE.CircleGeometry(0.38, 24), toon(0x3a1d10, 0.1));
    soy.rotation.x = -Math.PI / 2;
    soy.position.set(-6.5, y0 + 0.05, 4.4);
    this.scene.add(soy);

    // gengibre (gari)
    for (let i = 0; i < 6; i++) {
      const slice = part(new THREE.SphereGeometry(0.16, 12, 8), toon(0xf4b7b0, 0.4));
      slice.scale.set(1, 0.2, 0.8);
      slice.position.set(-5.6 + Math.random() * 0.3, y0 + 0.04 + i * 0.03, 5.0 + Math.random() * 0.3);
      slice.rotation.set(Math.random() * 0.4, Math.random() * 3, Math.random() * 0.4);
      this.scene.add(slice);
    }

    // dois sushis de enfeite esperando no balcão
    const nigiri = (x: number, z: number, fish: number, rim: number) => {
      const g = new THREE.Group();
      g.add(part(PLATE_GEOM, PLATE_MAT));
      const r = new THREE.Mesh(RIM_GEOM, toon(rim, 0.3));
      r.position.y = PLATE_H - 0.004;
      g.add(r);
      const rice = part(new RoundedBoxGeometry(0.5, 0.18, 0.26, 3, 0.08), MATS.w);
      rice.position.y = 0.14;
      g.add(rice);
      const top = part(new RoundedBoxGeometry(0.58, 0.07, 0.3, 3, 0.03), toon(fish, 0.3));
      top.position.y = 0.25;
      g.add(top);
      g.scale.setScalar(1.6);
      g.position.set(x, y0, z);
      g.rotation.y = Math.random();
      this.scene.add(g);
    };
    nigiri(-6.6, -3.6, 0xf28c5e, 0xd9503f);
    nigiri(-6.0, -5.4, 0xe8574e, 0x5b8fd6);

    for (const o of this.scene.children) if (!before.has(o)) outlineAll(o, PROP_OUTLINE);

    // pétalas de cerejeira caindo devagar
    const petal = new THREE.CircleGeometry(0.07, 8);
    petal.scale(1, 0.6, 1);
    const count = 60;
    this.petals = new THREE.InstancedMesh(
      petal,
      new THREE.MeshStandardMaterial({ color: 0xf7c6d3, roughness: 0.6, side: THREE.DoubleSide }),
      count,
    );
    this.petalState = Array.from({ length: count }, () => ({
      x: (Math.random() - 0.5) * 20,
      y: Math.random() * 8,
      z: (Math.random() - 0.5) * 16,
      spin: Math.random() * Math.PI * 2,
      speed: 0.004 + Math.random() * 0.006,
    }));
    this.scene.add(this.petals);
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
    // enquadra o tabuleiro no espaço livre (descontando barra de cima, painel lateral e cartões)
    const { top, left, right, bottom } = this.insets;
    const freeW = Math.max(200, w - left - right), freeH = Math.max(200, h - top - bottom);
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    if (this.flat) {
      // de cima, só o tabuleiro precisa caber: meia largura ≈ 4,3 (com moldura), meia altura ≈ 5 (com os tambores)
      this.fitDist = Math.max(5.1 / (tanV * (freeH / h)), 4.35 / (tanV * (freeW / h)));
    } else {
      const radius = 6.5;
      this.fitDist = Math.max(radius / (tanV * (freeH / h)), radius / (tanV * (freeW / h))) * 0.88;
    }
    // desloca a imagem para o centro do espaço livre
    this.camera.setViewOffset(w, h, (right - left) / 2, (bottom - top) / 2, w, h);
    this.camera.updateProjectionMatrix();
    if (!this.placedCamera || !this.userMoved) this.resetCamera();
  }

  setInsets(insets: { top: number; left: number; right: number; bottom: number }) {
    this.insets = insets;
    this.resize();
  }

  /** Volta a câmera para a vista padrão, do lado de quem está jogando. */
  resetCamera() {
    this.placedCamera = true;
    this.userMoved = false;
    if (this.flat) {
      // quase a pino: a inclinação mínima só define qual lado fica embaixo na tela
      this.controls.target.set(0, 0, 0);
      this.camera.position.set(0, 1, 0.04 * this.side).normalize().multiplyScalar(this.fitDist);
      this.controls.update();
      return;
    }
    this.placeCamera(this.orbitYaw());
  }

  /** Vista padrão (3D) girada yaw radianos em volta do eixo vertical. */
  private placeCamera(yaw: number) {
    const up = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3(0, 1, this.side).normalize().applyAxisAngle(up, yaw);
    this.controls.target.set(0, -0.6, 0.3 * this.side).applyAxisAngle(up, yaw);
    this.camera.position.copy(dir.multiplyScalar(this.fitDist)).add(new THREE.Vector3(0, 0, 0.3 * this.side).applyAxisAngle(up, yaw));
    this.controls.update();
  }

  /** Para onde a câmera aponta agora: de lado para quem assiste, mais o balanço (ORBIT_DEG para cada lado). */
  private orbitYaw() {
    const base = this.spectator ? (this.side * Math.PI) / 2 : 0;
    if (!this.orbit) return base;
    return base + THREE.MathUtils.degToRad(ORBIT_DEG) * Math.sin((2 * Math.PI * this.clock.getElapsedTime()) / ORBIT_PERIOD_S);
  }

  /** Câmera de quem assiste (de lado) ou de quem joga (atrás das próprias peças). */
  setSpectator(on: boolean) {
    if (on === this.spectator) return;
    this.spectator = on;
    this.resetCamera();
  }

  /** Liga/desliga o balanço da câmera (volta para a vista padrão, que é de onde ele parte). */
  setOrbit(on: boolean) {
    if (on === this.orbit) return;
    this.orbit = on;
    this.resetCamera();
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
    // desfaz o vão das esteiras antes de achar a fileira
    let z = hit.z;
    if (z < -1 - gap / 2) z += gap;
    else if (z > 1 + gap / 2) z -= gap;
    const c = Math.round(hit.x + (N - 1) / 2), r = Math.round(z + (N - 1) / 2);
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
    // mudou de tabuleiro (xadrez ⇄ Kaitenmate) sem reset: as casas mudaram de lugar, então reposiciona tudo
    if (!!s.config.chess !== this.chess) {
      this.setChess(!!s.config.chess);
      mode = 'reset';
    }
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
        layPiece(g, this.flat, this.side);
        g.position.copy(obj.group.position);
        this.scene.remove(obj.group);
        obj.group = g;
        obj.kind = p.kind;
        this.scene.add(g);
        this.popScale(g, now + 350);
      }

      if (!obj) {
        const g = buildPiece(p.kind, p.color);
        layPiece(g, this.flat, this.side);
        obj = { group: g, kind: p.kind, color: p.color, sq };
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

    const removed: { color: Color; pos: THREE.Vector3 }[] = [];
    for (const [id, obj] of this.pieces) {
      if (alive.has(id)) continue;
      this.pieces.delete(id);
      if (mode === 'move') {
        // o prato da peça capturada sai voando para a pilha de quem capturou
        obj.group.children[0].visible = false;
        removed.push({ color: obj.color, pos: obj.group.position.clone() });
      }
      this.capture(obj.group, now + (mode === 'move' ? 230 : 0));
    }
    this.syncStacks(s, removed, now);
  }

  /** Onde fica o i-ésimo prato da pilha de quem capturou (colunas de 10, ao lado do tabuleiro). */
  private stackPos(capturer: Color, i: number): THREE.Vector3 {
    const col = Math.floor(i / 10), level = i % 10;
    const side = capturer === 'w' ? 1 : -1; // à direita de quem joga
    return new THREE.Vector3(side * (5.3 + col * 1.12), TABLE_Y + level * 0.075, side * 1.4);
  }

  private makeStackPlate(victim: Color): THREE.Object3D {
    const g = part(PLATE_GEOM, PLATE_MATS[victim]);
    const rim = new THREE.Mesh(RIM_GEOM, RIM_MATS[victim]);
    rim.position.y = PLATE_H - 0.004;
    g.add(rim);
    g.scale.setScalar(1.15);
    return g;
  }

  private syncStacks(s: GameState, removed: { color: Color; pos: THREE.Vector3 }[], now: number) {
    for (const c of ['w', 'b'] as Color[]) {
      const stack = this.stacks[c];
      const target = s.captures[c].length;
      while (stack.length > target) this.scene.remove(stack.pop()!);
      while (stack.length < target) {
        const victim = opponent(c);
        const plate = this.makeStackPlate(victim);
        const dest = this.stackPos(c, stack.length);
        stack.push(plate);
        this.scene.add(plate);
        const srcIdx = removed.findIndex((r) => r.color === victim);
        if (srcIdx < 0) {
          plate.position.copy(dest);
          continue;
        }
        const from = removed.splice(srcIdx, 1)[0].pos;
        plate.position.copy(from);
        const peak = Math.max(from.y, dest.y) + 1.6;
        this.addTween({
          obj: plate, start: now + 230, dur: 700,
          update: (t) => {
            const e = easeInOut(t);
            plate.position.x = from.x + (dest.x - from.x) * e;
            plate.position.z = from.z + (dest.z - from.z) * e;
            // parábola passando pelo pico
            const y0 = from.y, y1 = dest.y;
            plate.position.y = (1 - e) * (1 - e) * y0 + 2 * (1 - e) * e * (2 * peak - (y0 + y1) / 2) + e * e * y1;
            plate.rotation.x = e * Math.PI * 2;
          },
          done: () => {
            plate.rotation.x = 0;
            this.onSound?.('plate');
          },
        });
      }
    }
  }

  clear() {
    for (const obj of this.pieces.values()) this.scene.remove(obj.group);
    this.pieces.clear();
    this.tweens = [];
    // partículas de puff no meio da animação (o done que as removeria não vai mais rodar)
    for (const m of this.particles) this.scene.remove(m);
    this.particles.clear();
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

  /** Anima a esteira: as duas metades, ou só a de cima ('top', lado das pretas, dir 1) ou a de baixo. */
  pulseConveyor(half: 'both' | 'top' | 'bottom' = 'both') {
    const now = performance.now();
    for (const b of this.belts) {
      if (half !== 'both' && (half === 'top') !== (b.dir === 1)) continue;
      b.from = b.offset = Math.round(b.offset);
      b.start = now;
    }
    this.shakeUntil = now + 380;
  }

  /** Coloca a câmera do lado de quem está jogando. */
  setPerspective(color: Color) {
    this.side = color === 'w' ? 1 : -1;
    for (const p of this.pieces.values()) layPiece(p.group, this.flat, this.side);
    this.resetCamera();
  }

  /** Visão de cima com peças deitadas (celular) ou visão 3D giratória (computador). */
  setFlat(flat: boolean) {
    if (flat === this.flat) return;
    this.flat = flat;
    this.controls.enableRotate = this.controls.enableZoom = !flat;
    for (const p of this.pieces.values()) layPiece(p.group, flat, this.side);
    this.userMoved = false;
    this.resize();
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
      done: () => this.puff(to, PAL.rice, 6),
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
      this.particles.add(m);
      this.addTween({
        start: now, dur: 450,
        update: (t) => {
          m.position.set(at.x + v.x * t, 0.15 + v.y * t, at.z + v.z * t);
          m.scale.setScalar(1 + t);
          mat.opacity = 1 - t;
        },
        done: () => { this.scene.remove(m); this.particles.delete(m); mat.dispose(); },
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
    // o sol acompanha a hora: reposiciona a cada minuto (a mudança é lenta demais para notar)
    if (!this.dark && time - this.sunCheckedAt > 60) {
      this.sunCheckedAt = time;
      this.sun.position.copy(sunPosition(new Date()));
    }

    // os done() rodam depois do filter: eles podem criar animações novas (ex.: o puff da captura),
    // que se perderiam se fossem empurradas na lista antiga enquanto o filter monta a nova
    const finished: Tween[] = [];
    this.tweens = this.tweens.filter((tw) => {
      if (now < tw.start) return true;
      const t = Math.min(1, (now - tw.start) / tw.dur);
      tw.update(t);
      if (t >= 1) {
        finished.push(tw);
        return false;
      }
      return true;
    });
    for (const tw of finished) tw.done?.();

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

    // pétalas caindo, balançando com o vento
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    const one = new THREE.Vector3(1, 1, 1), at = new THREE.Vector3();
    this.petalState.forEach((p, i) => {
      p.y -= p.speed;
      p.x += Math.sin(time * 0.7 + i) * 0.006 + 0.004;
      p.spin += 0.02;
      if (p.y < TABLE_Y + 0.05) {
        p.y = 8;
        p.x = (Math.random() - 0.5) * 20 - 3;
        p.z = (Math.random() - 0.5) * 16;
      }
      e.set(p.spin, p.spin * 0.7, Math.sin(time + i));
      m.compose(at.set(p.x, p.y, p.z), q.setFromEuler(e), one);
      this.petals.setMatrixAt(i, m);
    });
    this.petals.instanceMatrix.needsUpdate = true;

    // balanço da câmera (só no 3D e enquanto a pessoa não girou na mão)
    if (this.orbit && !this.flat && !this.userMoved) this.placeCamera(this.orbitYaw());
    else this.controls.update();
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
