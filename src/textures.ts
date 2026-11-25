// Texturas procedurais (canvas) para o tema kaiten-zushi em aquarela.
import * as THREE from 'three';

function canvas(w: number, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!] as const;
}

function tex(c: HTMLCanvasElement, srgb: boolean) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function blotch(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

/** Desenha nas 9 posições (com deslocamento ±S): o que passa da borda reaparece do outro lado. */
function tiled(S: number, draw: (dx: number, dy: number) => void) {
  for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) draw(dx, dy);
}

function grain(ctx: CanvasRenderingContext2D, w: number, h: number, amount: number, alpha: number) {
  for (let i = 0; i < w * h * amount; i++) {
    const v = Math.random() < 0.5 ? 255 : 0;
    ctx.fillStyle = `rgba(${v},${v},${v},${Math.random() * alpha})`;
    ctx.fillRect(Math.random() * w, Math.random() * h, 1, 1);
  }
}

export interface PaintTex {
  map: THREE.Texture;
  bump: THREE.Texture;
}

/**
 * Casa pintada em aquarela: lavagem irregular e grão de papel (emenda sem costura).
 * Quase branca — multiplica a cor da casa.
 */
export function watercolorTile(): PaintTex {
  const S = 256;
  const [c, ctx] = canvas(S);
  ctx.fillStyle = '#f4f4f4';
  ctx.fillRect(0, 0, S, S);
  // lavagem irregular: muitas manchas pequenas e fracas (nada de anel marcado)
  for (let i = 0; i < 60; i++) {
    const light = Math.random() < 0.5;
    const x = Math.random() * S, y = Math.random() * S, r = 15 + Math.random() * 45;
    tiled(S, (dx, dy) => blotch(ctx, x + dx, y + dy, r, light ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.035)'));
  }
  grain(ctx, S, S, 0.3, 0.05);

  const [b, bctx] = canvas(S);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, S, S);
  grain(bctx, S, S, 0.6, 0.25);
  return { map: tex(c, true), bump: tex(b, false) };
}

/** Arroz de sushi: grãozinhos ovais claros em relevo. */
export function riceTexture(): PaintTex {
  const S = 256;
  const [c, ctx] = canvas(S);
  const [b, bctx] = canvas(S);
  ctx.fillStyle = '#f1ece1';
  ctx.fillRect(0, 0, S, S);
  bctx.fillStyle = '#000';
  bctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 520; i++) {
    const x = Math.random() * S, y = Math.random() * S, a = Math.random() * Math.PI;
    for (const [target, fill] of [[ctx, `rgba(255,255,255,${0.4 + Math.random() * 0.4})`], [bctx, `rgba(255,255,255,${0.5 + Math.random() * 0.5})`]] as const) {
      target.save();
      target.translate(x, y);
      target.rotate(a);
      target.fillStyle = fill;
      target.beginPath();
      target.ellipse(0, 0, 6, 2.6, 0, 0, Math.PI * 2);
      target.fill();
      target.restore();
    }
  }
  return { map: tex(c, true), bump: tex(b, false) };
}

/** Nori (alga): verde quase preto com fibrinhas mais claras. */
export function noriTexture(): PaintTex {
  const S = 256;
  const [c, ctx] = canvas(S);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 900; i++) {
    const x = Math.random() * S, y = Math.random() * S, len = 4 + Math.random() * 14, a = Math.random() * Math.PI;
    ctx.strokeStyle = `rgba(${Math.random() < 0.5 ? '160,200,150' : '0,0,0'},${Math.random() * 0.25})`;
    ctx.lineWidth = 0.6 + Math.random();
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    ctx.stroke();
  }
  const [b, bctx] = canvas(S);
  bctx.drawImage(c, 0, 0);
  return { map: tex(c, true), bump: tex(b, false) };
}

/** Papel de aquarela para cobrir a tela inteira (aplicado em "multiply" por cima de tudo). */
export function paperDataURL(): string {
  const S = 512;
  const [c, ctx] = canvas(S);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 30; i++) {
    const x = Math.random() * S, y = Math.random() * S, r = 60 + Math.random() * 140;
    tiled(S, (dx, dy) => blotch(ctx, x + dx, y + dy, r, 'rgba(120,90,60,0.035)'));
  }
  // fibras do papel
  for (let i = 0; i < 1400; i++) {
    const x = Math.random() * S, y = Math.random() * S, a = Math.random() * Math.PI, len = 3 + Math.random() * 10;
    ctx.strokeStyle = `rgba(110,90,70,${Math.random() * 0.07})`;
    ctx.lineWidth = 0.7;
    tiled(S, (dx, dy) => {
      ctx.beginPath();
      ctx.moveTo(x + dx, y + dy);
      ctx.quadraticCurveTo(x + dx + Math.cos(a) * len * 0.5 + 2, y + dy + Math.sin(a) * len * 0.5, x + dx + Math.cos(a) * len, y + dy + Math.sin(a) * len);
      ctx.stroke();
    });
  }
  grain(ctx, S, S, 0.5, 0.07);
  return c.toDataURL();
}

/** Céu de fim de tarde com nuvens fofas pintadas (ou, no tema escuro, céu de noite com estrelas e lua). */
export function skyDataURL(dark = false): string {
  const W = 1600, H = 1000;
  const [c, ctx] = canvas(W, H);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  const stops = dark ? ['#121831', '#222446', '#392c4e', '#4a3450'] : ['#8ec5e8', '#cfe6f0', '#fbe3c8', '#f7cfa8'];
  g.addColorStop(0, stops[0]);
  g.addColorStop(0.55, stops[1]);
  g.addColorStop(0.8, stops[2]);
  g.addColorStop(1, stops[3]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  if (dark) {
    // estrelas (mais no alto), lua cheia com halo e nuvens finas iluminadas por baixo
    for (let i = 0; i < 260; i++) {
      const y = Math.pow(Math.random(), 1.6) * H * 0.75, x = Math.random() * W, r = Math.random() < 0.08 ? 1.8 : 0.5 + Math.random();
      ctx.fillStyle = `rgba(255,248,230,${0.35 + Math.random() * 0.6})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    const mx = W * 0.78, my = H * 0.2, mr = 46;
    blotch(ctx, mx, my, mr * 4, 'rgba(255,236,200,0.16)');
    const mg = ctx.createRadialGradient(mx - mr * 0.3, my - mr * 0.3, mr * 0.2, mx, my, mr);
    mg.addColorStop(0, '#fffaf0');
    mg.addColorStop(1, '#f3e3c4');
    ctx.fillStyle = mg;
    ctx.beginPath();
    ctx.arc(mx, my, mr, 0, Math.PI * 2);
    ctx.fill();
    for (let i = 0; i < 5; i++) {
      const cx = Math.random() * W, cy = 260 + Math.random() * 380;
      for (let j = 0; j < 8; j++) blotch(ctx, cx + (Math.random() - 0.5) * 300, cy + (Math.random() - 0.5) * 40, 60 + Math.random() * 60, 'rgba(120,110,170,0.12)');
    }
    grain(ctx, W, H, 0.05, 0.05);
    return c.toDataURL('image/jpeg', 0.9);
  }
  // nuvens: aglomerados de círculos com sombra azulada embaixo
  const cloud = (cx: number, cy: number, scale: number) => {
    const puffs = 9 + Math.floor(Math.random() * 6);
    const pts: [number, number, number][] = [];
    for (let i = 0; i < puffs; i++) {
      const px = cx + (Math.random() - 0.5) * 260 * scale;
      const py = cy - Math.random() * 70 * scale;
      pts.push([px, py, (40 + Math.random() * 55) * scale]);
    }
    for (const [px, py, r] of pts) blotch(ctx, px, py + r * 0.35, r * 1.15, 'rgba(140,160,200,0.35)');
    for (const [px, py, r] of pts) {
      const gg = ctx.createRadialGradient(px - r * 0.3, py - r * 0.4, r * 0.1, px, py, r);
      gg.addColorStop(0, 'rgba(255,255,255,1)');
      gg.addColorStop(0.7, 'rgba(255,250,245,0.95)');
      gg.addColorStop(1, 'rgba(255,245,240,0)');
      ctx.fillStyle = gg;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }
  };
  for (let i = 0; i < 7; i++) cloud(Math.random() * W, 180 + Math.random() * 420, 0.6 + Math.random() * 0.8);
  grain(ctx, W, H, 0.05, 0.05);
  return c.toDataURL('image/jpeg', 0.9);
}

/** Seigaiha (ondas do mar em escamas): padrão japonês clássico, bem sutil, para as casas fixas. */
export function seigaihaTexture(): THREE.Texture {
  const S = 256, r = S / 8; // 4 ondas por casa
  const [c, ctx] = canvas(S);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, S, S);
  ctx.lineWidth = 2;
  // de cima para baixo: cada fileira cobre a de trás (como escamas)
  for (let row = -1; row <= S / (r / 2) + 1; row++) {
    const y = row * (r / 2);
    const ox = row % 2 ? r : 0;
    for (let x = -2 * r + ox; x <= S + 2 * r; x += 2 * r) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(x, y, r, Math.PI, 0);
      ctx.fill();
      for (let k = 1; k <= 3; k++) {
        ctx.strokeStyle = `rgba(0,0,0,${0.1 - k * 0.015})`;
        ctx.beginPath();
        ctx.arc(x, y, (r * k) / 3.2, Math.PI, 0);
        ctx.stroke();
      }
    }
  }
  grain(ctx, S, S, 0.2, 0.04);
  return tex(c, true);
}
