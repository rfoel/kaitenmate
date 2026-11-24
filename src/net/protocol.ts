// Mensagens trocadas entre navegador e servidor (WebSocket, JSON).
import type { Color, GameState, Move, Step } from '../engine/game';

export type ClientMsg =
  | { t: 'create' }
  | { t: 'join'; code: string }
  | { t: 'move'; move: Move | null }
  | { t: 'rematch' }
  | { t: 'leave' };

export type ServerMsg =
  | { t: 'created'; code: string }
  | { t: 'start'; code: string; color: Color; state: GameState }
  | { t: 'turn'; after: GameState; steps: Step[] }
  | { t: 'rematch-wait' }
  | { t: 'opponent-left' }
  | { t: 'error'; message: string };

export const WS_PATH = '/ws';
