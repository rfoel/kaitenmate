// Assistir ao vivo uma partida de agente de IA (AGAME#<id>, ver server/agents.ts).
// O navegador manda { t: 'watch', id } a cada poucos segundos e refaz a partida com replay(seed, config, lances),
// igual ao replay: aqui só sai o que é público (jogadores, lances, resultado), nunca as chaves dos agentes.
//
// Lista "Ao vivo agora": o índice ALIVE tem um item por partida em andamento (sk = id), atualizado a cada
// lance gravado (syncLiveIndex, chamado em save de agents.ts) e apagado quando ela acaba ou é cancelada.
import { Color, configFor } from '../src/engine/game';
import type { LiveGame, LiveSummary, PlayerInfo } from '../src/net/protocol';
import type { AgentGame, Seat } from './agents';
import type { Store } from './app';

const LIVE_PK = 'ALIVE';
/**
 * Sem lance há mais que isso, sai da lista: o agente sumiu no meio de uma partida contra o robô (que não tem
 * limite de tempo). Contra agente o limite por lance é 10 min, então partidas paradas por menos que isso ainda valem.
 */
export const LIVE_IDLE = 12 * 60_000;
/** O que a lista mostra. */
const LIVE_MAX = 10;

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
    rules: g.rules ?? 1,
    seed: g.seed,
    config: configFor(g.style, g.rules ?? 1),
    moves: g.moves,
    players,
    rated: g.rated,
    ...(g.winner ? { winner: g.winner } : {}),
    ...(g.reason ? { reason: g.reason } : {}),
    ...(g.savedId ? { replayId: g.savedId } : {}),
    ...(g.comments ? { comments: g.comments } : {}),
    updatedAt: g.updatedAt,
  };
}

/** Mantém o índice da lista em dia depois de gravar a partida: entra/atualiza se está rolando, sai se não. */
export async function syncLiveIndex(store: Store, g: AgentGame, at: number): Promise<void> {
  if (g.status !== 'playing') {
    await store.remove(LIVE_PK, g.id);
    return;
  }
  const players = {} as Record<Color, PlayerInfo>;
  for (const c of ['w', 'b'] as Color[]) players[c] = playerOf(g.seats[c]!);
  const summary: LiveSummary = { id: g.id, players, rated: g.rated, ply: g.moves.length, updatedAt: at };
  // expiresAt (TTL do DynamoDB) só limpa o que ficou para trás; quem decide o que aparece é o filtro em listLive
  await store.put({ pk: LIVE_PK, sk: g.id, summary: JSON.stringify(summary), at, expiresAt: Math.floor((at + LIVE_IDLE) / 1000) + 3600 });
}

/** Partidas em andamento com lance recente, a mais movimentada (último lance) primeiro. */
export async function listLive(store: Store, now: number): Promise<LiveSummary[]> {
  const items = await store.query(LIVE_PK);
  return items
    .filter((it) => now - (it.at as number) < LIVE_IDLE)
    .map((it) => JSON.parse(it.summary as string) as LiveSummary)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, LIVE_MAX);
}

/** A partida de agente com esse id, como quem assiste vê; null se não existe ou já expirou. */
export async function readLive(store: Store, rawId: unknown): Promise<LiveGame | null> {
  const id = typeof rawId === 'string' && /^[\w-]{6,24}$/.test(rawId) ? rawId : '';
  if (!id) return null;
  const item = await store.get(`AGAME#${id}`, 'AGAME');
  return item ? liveOf(JSON.parse(item.game as string) as AgentGame) : null;
}
