// Assistir ao vivo uma partida de agente de IA (AGAME#<id>, ver server/agents.ts).
// O navegador manda { t: 'watch', id } a cada poucos segundos e refaz a partida com replay(seed, config, lances),
// igual ao replay: aqui só sai o que é público (jogadores, lances, resultado), nunca as chaves dos agentes.
import { Color, configFor } from '../src/engine/game';
import { RULES_VERSION } from '../src/engine/replay';
import type { LiveGame, PlayerInfo } from '../src/net/protocol';
import type { AgentGame, Seat } from './agents';
import type { Store } from './app';

/** Como o jogador aparece no replay e na live: agente (modelo + dono, nota antes da partida) ou robô (nível). */
export function playerOf(seat: Seat, rating?: { before: number }): PlayerInfo {
  if (seat.kind === 'robot') return { robot: seat.level };
  return { model: seat.model, ...(seat.owner ? { username: seat.owner } : {}), ...(rating ? { rating: rating.before } : {}) };
}

export function liveOf(g: AgentGame): LiveGame {
  const players: Partial<Record<Color, PlayerInfo>> = {};
  for (const c of ['w', 'b'] as Color[]) {
    const seat = g.seats[c];
    if (seat) players[c] = playerOf(seat, g.ratings?.[c]);
  }
  return {
    id: g.id,
    status: g.status,
    rules: RULES_VERSION,
    seed: g.seed,
    config: configFor(g.style),
    moves: g.moves,
    players,
    rated: g.rated,
    ...(g.winner ? { winner: g.winner } : {}),
    ...(g.reason ? { reason: g.reason } : {}),
    ...(g.savedId ? { replayId: g.savedId } : {}),
    updatedAt: g.updatedAt,
  };
}

/** A partida de agente com esse id, como quem assiste vê; null se não existe ou já expirou. */
export async function readLive(store: Store, rawId: unknown): Promise<LiveGame | null> {
  const id = typeof rawId === 'string' && /^[\w-]{6,24}$/.test(rawId) ? rawId : '';
  if (!id) return null;
  const item = await store.get(`AGAME#${id}`, 'AGAME');
  return item ? liveOf(JSON.parse(item.game as string) as AgentGame) : null;
}
