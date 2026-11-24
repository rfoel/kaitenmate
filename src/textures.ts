// Texturas procedurais (canvas) — borracha com bolinhas em relevo (tipo piso de ônibus).
import * as THREE from 'three';

const STUDS = 4; // bolinhas por lado de cada casa

function canvas(size: number) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')!] as const;
}

function tex(c: HTMLCanvasElement, srgb: boolean) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export interface Rubber {
  map: THREE.Texture;
  bump: THREE.Texture;
  rough: THREE.Texture;
}

/** Uma casa de borracha: grade de bolinhas em relevo + granulado fino. */
export function studRubber(): Rubber {
  const S = 256, step = S / STUDS, r = step * 0.26;

  // cor: quase branca (multiplica a cor da casa), bolinhas com luz em cima e sombra embaixo
  const [c, ctx] = canvas(S);
  ctx.fillStyle = '#f1f1f1';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < S * S * 0.25; i++) {
    const v = Math.random() < 0.5 ? 255 : 0;
    ctx.fillStyle = `rgba(${v},${v},${v},${Math.random() * 0.03})`;
    ctx.fillRect(Math.random() * S, Math.random() * S, 1, 1);
  }
  // borda da casa levemente mais escura (borracha gasta nas bordas)
  const edge = ctx.createRadialGradient(S / 2, S / 2, S * 0.3, S / 2, S / 2, S * 0.75);
  edge.addColorStop(0, 'rgba(0,0,0,0)');
  edge.addColorStop(1, 'rgba(0,0,0,0.06)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, S, S);

  // relevo: bolinhas brancas suaves sobre preto
  const [b, bctx] = canvas(S);
  bctx.fillStyle = '#000';
  bctx.fillRect(0, 0, S, S);
  // rugosidade: bolinhas um pouco mais lisas (gastas pelo uso)
  const [g, gctx] = canvas(S);
  gctx.fillStyle = '#e6e6e6';
  gctx.fillRect(0, 0, S, S);

  for (let y = 0; y < STUDS; y++) {
    for (let x = 0; x < STUDS; x++) {
      const cx = (x + 0.5) * step, cy = (y + 0.5) * step;
      const h = bctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      h.addColorStop(0, '#fff');
      h.addColorStop(1, '#000');
      bctx.fillStyle = h;
      bctx.beginPath();
      bctx.arc(cx, cy, r, 0, Math.PI * 2);
      bctx.fill();

      const shade = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
      shade.addColorStop(0, 'rgba(255,255,255,0.14)');
      shade.addColorStop(1, 'rgba(0,0,0,0.05)');
      ctx.fillStyle = shade;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();

      gctx.fillStyle = '#d2d2d2';
      gctx.beginPath();
      gctx.arc(cx, cy, r * 0.7, 0, Math.PI * 2);
      gctx.fill();
    }
  }
  return { map: tex(c, true), bump: tex(b, false), rough: tex(g, false) };
}
