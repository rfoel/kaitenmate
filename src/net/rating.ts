// Ranking: Elo e regras de username. Puro, usado no navegador e no servidor.

export const START_RATING = 1200;

/** Nota fixa do robô em cada nível: é contra ela que os modelos de IA ganham ou perdem pontos. */
export const ROBOT_RATING = { easy: 800, medium: 1200, hard: 1600 } as const;

/** Quanto a nota muda: mais rápido nas primeiras partidas, até achar o nível da pessoa. */
export const kFactor = (games: number) => (games < 20 ? 40 : 24);

/** Variação de nota de A contra B. score: 1 = A venceu, 0.5 = empate, 0 = A perdeu. */
export function eloDelta(ratingA: number, ratingB: number, score: number, k: number): number {
  const expected = 1 / (1 + 10 ** ((ratingB - ratingA) / 400));
  return Math.round(k * (score - expected));
}

export const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;
const RESERVED = new Set(['admin', 'administrator', 'kaitenmate', 'moderator', 'mod', 'robot', 'robo', 'support', 'system', 'null', 'undefined']);

export function validUsername(name: unknown): name is string {
  return typeof name === 'string' && USERNAME_RE.test(name) && !RESERVED.has(name.toLowerCase());
}

/** Quanto tempo o oponente precisa estar fora numa ranqueada para você poder reivindicar a vitória. */
export const CLAIM_AFTER_MS = 60_000;
