// Ícones e avatares em SVG, no estilo do jogo (sem emoji).

// Mesma linguagem dos objetos 3D da mesa (chá, sushi, shoyu): contorno marrom grosso, cores chapadas
// e uma sombra de borda dura no lado de baixo/direita (o sol vem da esquerda), sem degradê.
const OUT = '#3d2a1f'; // contorno (igual ao dos objetos 3D)
const SW = 2.4; // espessura do contorno no viewBox 48
const RICE = '#fbf7ee';
const RICE_SH = '#e4d6bd';
const NORI = '#2c3a30';
const NORI_SH = '#1c2620';
const SALMON = '#f28c5e';
const SALMON_SH = '#d96a3e';
const BLUSH = '#f4b7b0';
const LACQUER = '#d2553a';
const LACQUER_SH = '#a83c26';
const TAMAGO = '#f2c14e';
const TIN = '#dfe3ea';
const TIN_SH = '#b7bfcc';

const svg = (body: string, size = 48) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true">${body}</svg>`;

/**
 * Forma com sombra chapada: preenche, desenha a sombra (recortada pela própria forma) e contorna por cima.
 * `shadow` é um caminho grande deslocado para baixo/direita; só a parte dentro da forma aparece.
 */
let clipSeq = 0;
function shaded(name: string, shape: string, fill: string, shade: string, shadow: string): string {
  // id único por chamada: o mesmo avatar aparece várias vezes na página, às vezes dentro de algo escondido
  const id = `${name}-${++clipSeq}`;
  return `<clipPath id="${id}">${shape}</clipPath>
    ${shape.replace('/>', ` fill="${fill}"/>`)}
    <g clip-path="url(#${id})"><path d="${shadow}" fill="${shade}"/></g>
    ${shape.replace('/>', ` fill="none" stroke="${OUT}" stroke-width="${SW}" stroke-linejoin="round"/>`)}`;
}

export type Mood = 'happy' | 'neutral' | 'sad';

function face(cx: number, cy: number, mood: Mood, ink = OUT): string {
  const eyes =
    mood === 'happy'
      ? `<path d="M${cx - 7} ${cy} q2 -3 4 0 M${cx + 3} ${cy} q2 -3 4 0" stroke="${ink}" stroke-width="2.2" fill="none" stroke-linecap="round"/>`
      : `<circle cx="${cx - 5}" cy="${cy}" r="2" fill="${ink}"/><circle cx="${cx + 5}" cy="${cy}" r="2" fill="${ink}"/>`;
  const mouth =
    mood === 'sad'
      ? `<path d="M${cx - 3} ${cy + 6} q3 -3 6 0" stroke="${ink}" stroke-width="2.2" fill="none" stroke-linecap="round"/>`
      : mood === 'happy'
        ? `<path d="M${cx - 3.5} ${cy + 3.5} q3.5 4 7 0z" stroke="${ink}" stroke-width="2" fill="${LACQUER}" stroke-linejoin="round"/>`
        : `<path d="M${cx - 3} ${cy + 4} q3 2.5 6 0" stroke="${ink}" stroke-width="2.2" fill="none" stroke-linecap="round"/>`;
  const blush = `<ellipse cx="${cx - 9}" cy="${cy + 3}" rx="2.4" ry="1.7" fill="${BLUSH}"/><ellipse cx="${cx + 9}" cy="${cy + 3}" rx="2.4" ry="1.7" fill="${BLUSH}"/>`;
  return eyes + mouth + blush;
}

/** Você: onigiri. */
export function onigiri(mood: Mood = 'neutral', size = 48): string {
  const rice = `<path d="M24 5c3 0 5 2 7 5l11 20c3 6-1 12-7 12H13c-6 0-10-6-7-12l11-20c2-3 4-5 7-5z"/>`;
  const nori = `<rect x="15.5" y="31" width="17" height="11" rx="2"/>`;
  return svg(
    shaded('oni-r', rice, RICE, RICE_SH, 'M34 4 C30 18 34 30 48 34 V48 H0 V44 C14 46 30 42 34 4z') +
      shaded('oni-n', nori, NORI, NORI_SH, 'M28 30 H34 V44 H28z') +
      `<path d="M15 21 q1.5 -5 5 -9" stroke="#fff" stroke-width="2" stroke-linecap="round" fill="none" opacity="0.9"/>` +
      face(24, 22, mood),
    size,
  );
}

/** Oponente online: maki visto de cima. */
export function maki(mood: Mood = 'neutral', size = 48): string {
  return svg(
    shaded('mak-n', `<circle cx="24" cy="25" r="19"/>`, NORI, NORI_SH, 'M48 4 C36 16 38 34 22 46 H48z') +
      shaded('mak-r', `<circle cx="24" cy="25" r="14.5"/>`, RICE, RICE_SH, 'M40 10 C32 22 34 34 20 42 H40z') +
      shaded('mak-s', `<circle cx="24" cy="15.5" r="3.6"/>`, SALMON, SALMON_SH, 'M28 11 C26 15 27 18 22 20 H28z') +
      face(24, 26, mood),
    size,
  );
}

/** Robô: cabecinha de lata com antena de laca. */
export function robot(mood: Mood = 'neutral', size = 48): string {
  const eyes =
    mood === 'happy'
      ? `<path d="M15 25 q3 -4 6 0 M27 25 q3 -4 6 0" stroke="${TAMAGO}" stroke-width="2.6" fill="none" stroke-linecap="round"/>`
      : `<rect x="15" y="22" width="6" height="5" rx="2.5" fill="${TAMAGO}"/><rect x="27" y="22" width="6" height="5" rx="2.5" fill="${TAMAGO}"/>`;
  const ear = (cx: number) => `<circle cx="${cx}" cy="25" r="3.2" fill="${TIN_SH}" stroke="${OUT}" stroke-width="${SW}"/>`;
  return svg(
    `<line x1="24" y1="11" x2="24" y2="5.5" stroke="${OUT}" stroke-width="${SW}" stroke-linecap="round"/>` +
      shaded('rob-a', `<circle cx="24" cy="5" r="3.2"/>`, LACQUER, LACQUER_SH, 'M27 1 C26 5 26 7 21 9 H28z') +
      ear(5.5) + ear(42.5) +
      shaded('rob-h', `<rect x="7.5" y="10.5" width="33" height="30" rx="10"/>`, TIN, TIN_SH, 'M48 8 C34 22 40 36 4 44 V48 H48z') +
      shaded('rob-v', `<rect x="11.5" y="17" width="25" height="14" rx="7"/>`, NORI, NORI_SH, 'M37 15 C32 22 34 28 22 33 H38z') +
      eyes +
      `<path d="M19 35.5h10" stroke="${OUT}" stroke-width="2.2" stroke-linecap="round"/>` +
      `<path d="M12 16 q2 -3 6 -3.5" stroke="#fff" stroke-width="2" stroke-linecap="round" fill="none" opacity="0.9"/>`,
    size,
  );
}

// ---------- ícones de interface (traço único, cor do texto) ----------

const line = (body: string, size = 22) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICON = {
  speaker: line('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>'),
  music: line('<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5" fill="currentColor"/><circle cx="16.5" cy="16" r="2.5" fill="currentColor"/>'),
  sun: line('<circle cx="12" cy="12" r="4" fill="currentColor"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>'),
  moon: line('<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" fill="currentColor"/>'),
  themeAuto: line('<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>'),
  eye: line('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3" fill="currentColor"/>'),
  eyeOff: line('<path d="M4 4l16 16M9.9 5.8A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3.1 3.9M6.3 7.6C3.9 9.4 2.5 12 2.5 12S6 18.5 12 18.5c1.7 0 3.2-.5 4.5-1.2"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>'),
  plus: line('<path d="M12 5v14M5 12h14"/>', 16),
  camera: line('<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4.5h4.5"/>'),
  conveyor: line('<path d="M4 9h13l-3-3M20 15H7l3 3"/>', 16),
  globe: line('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c-2.6 2.4-3.8 5.2-3.8 8.5s1.2 6.1 3.8 8.5c2.6-2.4 3.8-5.2 3.8-8.5S14.6 5.9 12 3.5z"/>', 18),
  book: line('<path d="M12 6.5C10 5 7.2 4.6 4 5v13c3.2-.4 6 0 8 1.5 2-1.5 4.8-1.9 8-1.5V5c-3.2-.4-6 0-8 1.5zM12 6.5v13"/>', 18),
  user: line('<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c.9-3.9 3.8-6 7.5-6s6.6 2.1 7.5 6"/>', 18),
  trophy: line('<path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7M10 17h4"/>', 16),
  trophyBig: line('<path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7M10 17h4"/>', 56),
  history: line('<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4.5h4.5M12 8v4.5l3 2"/>', 16),
  rpFirst: line('<path d="M6 5v14M18 6l-8 6 8 6z" fill="currentColor"/>', 18),
  rpPrev: line('<path d="M16 6l-8 6 8 6z" fill="currentColor"/>', 18),
  rpPlay: line('<path d="M8 5.5l11 6.5-11 6.5z" fill="currentColor"/>', 18),
  rpPause: line('<path d="M8 5.5v13M16 5.5v13"/>', 18),
  rpNext: line('<path d="M8 6l8 6-8 6z" fill="currentColor"/>', 18),
  rpLast: line('<path d="M18 5v14M6 6l8 6-8 6z" fill="currentColor"/>', 18),
  chat: line('<path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5h-8l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5V7A1.5 1.5 0 0 1 5 5.5z"/><path d="M8 10h8M8 13h5"/>', 16),
  close: line('<path d="M6 6l12 12M18 6L6 18"/>', 20),
  sparkle: line('<path d="M12 3c.8 4.5 2.5 6.2 7 7-4.5.8-6.2 2.5-7 7-.8-4.5-2.5-6.2-7-7 4.5-.8 6.2-2.5 7-7z" fill="currentColor"/>', 16),
  sparkle18: line('<path d="M12 3c.8 4.5 2.5 6.2 7 7-4.5.8-6.2 2.5-7 7-.8-4.5-2.5-6.2-7-7 4.5-.8 6.2-2.5 7-7z" fill="currentColor"/>', 18),
};
