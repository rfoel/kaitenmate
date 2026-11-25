// Ícones e avatares em SVG, no estilo do jogo (sem emoji).

const INK = '#3b3330';
const RICE = '#fbf7ee';
const RICE_EDGE = '#e3d6bf';
const NORI = '#24302a';
const SALMON = '#f28c5e';
const BLUSH = '#f4b7b0';
const LACQUER = '#d2553a';
const TAMAGO = '#f2c14e';

const svg = (body: string, size = 48) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true">${body}</svg>`;

export type Mood = 'happy' | 'neutral' | 'sad';

function face(cx: number, cy: number, mood: Mood): string {
  const eyes =
    mood === 'happy'
      ? `<path d="M${cx - 7} ${cy} q2 -3 4 0 M${cx + 3} ${cy} q2 -3 4 0" stroke="${INK}" stroke-width="2" fill="none" stroke-linecap="round"/>`
      : `<circle cx="${cx - 5}" cy="${cy}" r="1.9" fill="${INK}"/><circle cx="${cx + 5}" cy="${cy}" r="1.9" fill="${INK}"/>`;
  const mouth =
    mood === 'sad'
      ? `<path d="M${cx - 3} ${cy + 6} q3 -3 6 0" stroke="${INK}" stroke-width="2" fill="none" stroke-linecap="round"/>`
      : mood === 'happy'
        ? `<path d="M${cx - 3.5} ${cy + 3.5} q3.5 4 7 0" stroke="${INK}" stroke-width="2" fill="${LACQUER}" stroke-linecap="round"/>`
        : `<path d="M${cx - 3} ${cy + 4} q3 2.5 6 0" stroke="${INK}" stroke-width="2" fill="none" stroke-linecap="round"/>`;
  const blush = `<circle cx="${cx - 9}" cy="${cy + 3}" r="2.2" fill="${BLUSH}"/><circle cx="${cx + 9}" cy="${cy + 3}" r="2.2" fill="${BLUSH}"/>`;
  return eyes + mouth + blush;
}

/** Você: onigiri. */
export function onigiri(mood: Mood = 'neutral', size = 48): string {
  return svg(
    `<path d="M24 5c3 0 5 2 7 5l11 20c3 6-1 12-7 12H13c-6 0-10-6-7-12l11-20c2-3 4-5 7-5z" fill="${RICE}" stroke="${RICE_EDGE}" stroke-width="2"/>
     <rect x="15.5" y="31" width="17" height="11" rx="2" fill="${NORI}"/>
     ${face(24, 22, mood)}`,
    size,
  );
}

/** Oponente online: maki. */
export function maki(mood: Mood = 'neutral', size = 48): string {
  return svg(
    `<circle cx="24" cy="25" r="19" fill="${NORI}"/>
     <circle cx="24" cy="25" r="15" fill="${RICE}"/>
     <circle cx="24" cy="15.5" r="3.4" fill="${SALMON}"/>
     ${face(24, 25, mood)}`,
    size,
  );
}

/** Robô: cabecinha de lata com antena de tamago. */
export function robot(mood: Mood = 'neutral', size = 48): string {
  const eyes =
    mood === 'happy'
      ? `<path d="M15 25 q3 -4 6 0 M27 25 q3 -4 6 0" stroke="${TAMAGO}" stroke-width="2.6" fill="none" stroke-linecap="round"/>`
      : `<rect x="15" y="22" width="6" height="5" rx="2.5" fill="${TAMAGO}"/><rect x="27" y="22" width="6" height="5" rx="2.5" fill="${TAMAGO}"/>`;
  return svg(
    `<line x1="24" y1="10" x2="24" y2="4.5" stroke="${INK}" stroke-width="2.2" stroke-linecap="round"/>
     <circle cx="24" cy="4.5" r="3" fill="${LACQUER}"/>
     <rect x="7" y="10" width="34" height="30" rx="10" fill="#dfe3ea" stroke="#c3c9d3" stroke-width="2"/>
     <rect x="11" y="17" width="26" height="14" rx="7" fill="${NORI}"/>
     ${eyes}
     <rect x="18" y="34" width="12" height="2.6" rx="1.3" fill="#b5bcc8"/>
     <circle cx="5.5" cy="25" r="3" fill="#c3c9d3"/><circle cx="42.5" cy="25" r="3" fill="#c3c9d3"/>`,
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
