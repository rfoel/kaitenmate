// Mensagens trocadas entre navegador e servidor (WebSocket, JSON).
import type { Color, GameState, Move, Step } from '../engine/game';

export type ClientMsg =
  | { t: 'create' }
  /** token: lugar reservado deste navegador (para voltar após refresh/queda). */
  | { t: 'join'; code: string; token?: string }
  | { t: 'move'; move: Move | null }
  | { t: 'rematch' }
  | { t: 'leave' }
  /** Mantém a conexão viva (o API Gateway derruba conexões paradas por 10 min). */
  | { t: 'ping' };

export type ServerMsg =
  | { t: 'created'; code: string; token: string }
  /** resumed: voltou para uma partida em andamento (refresh/queda). */
  | { t: 'start'; code: string; color: Color; state: GameState; token: string; resumed?: boolean }
  | { t: 'turn'; after: GameState; steps: Step[] }
  | { t: 'rematch-wait' }
  | { t: 'opponent-left' }
  /** O oponente caiu, mas o lugar dele continua reservado. */
  | { t: 'opponent-away' }
  | { t: 'opponent-back' }
  | { t: 'error'; message: string };

export const WS_PATH = '/ws';
