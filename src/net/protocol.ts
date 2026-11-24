// Mensagens trocadas entre navegador e servidor (WebSocket, JSON).
import type { Color, GameState, Move, Step } from '../engine/game';

/** session: token de login (guardado no navegador), enviado nas mensagens que precisam de conta. */
export type ClientMsg =
  /** v: versão do jogo no navegador (se não bater com a do servidor, recebe 'outdated'). */
  | { t: 'create'; v?: string }
  /** token: lugar reservado deste navegador (para voltar após refresh/queda). */
  | { t: 'join'; code: string; token?: string; v?: string }
  | { t: 'move'; move: Move | null }
  | { t: 'rematch' }
  | { t: 'leave' }
  /** Ranqueada: o oponente sumiu há mais de CLAIM_AFTER_MS, quem ficou leva a vitória. */
  | { t: 'claim-win' }
  /** Mantém a conexão viva (o API Gateway derruba conexões paradas por 10 min). */
  | { t: 'ping' }
  // ---------- conta ----------
  /** Manda um código de 6 dígitos para o email (lang: idioma do email). */
  | { t: 'login-start'; email: string; lang: string }
  | { t: 'login-verify'; email: string; code: string }
  /** Quem sou eu (ao abrir o jogo com uma sessão salva). */
  | { t: 'me'; session: string }
  | { t: 'claim-username'; session: string; username: string }
  | { t: 'logout'; session: string }
  // ---------- ranking ----------
  | { t: 'leaderboard'; session?: string }
  | { t: 'queue'; session: string; v?: string }
  | { t: 'unqueue' };

export interface Profile {
  email: string;
  /** null = ainda não escolheu (precisa escolher antes de jogar ranqueada). */
  username: string | null;
  rating: number;
  games: number;
  wins: number;
  losses: number;
  draws: number;
}

/** Jogador de uma partida ranqueada (nota no começo da partida). */
export interface Seat {
  username: string;
  rating: number;
}

export interface LeaderRow {
  rank: number;
  username: string;
  rating: number;
  wins: number;
  losses: number;
  draws: number;
}

export type ServerMsg =
  | { t: 'created'; code: string; token: string }
  /** resumed: voltou para uma partida em andamento (refresh/queda). ranked: jogadores da ranqueada. */
  | { t: 'start'; code: string; color: Color; state: GameState; token: string; resumed?: boolean; ranked?: Record<Color, Seat> }
  | { t: 'turn'; after: GameState; steps: Step[] }
  | { t: 'rematch-wait' }
  | { t: 'opponent-left' }
  /** O oponente caiu, mas o lugar dele continua reservado. */
  | { t: 'opponent-away' }
  | { t: 'opponent-back' }
  /** Você venceu sem dar o último lance: o oponente saiu ('left') ou sumiu ('away'). */
  | { t: 'forfeit'; state: GameState; reason: 'left' | 'away' }
  /** Fim de ranqueada: nota antes e depois de cada jogador. */
  | { t: 'rated'; changes: Record<Color, { username: string; before: number; after: number }> }
  | { t: 'error'; code: ErrorCode }
  /** Saiu uma versão nova: o navegador precisa recarregar. */
  | { t: 'outdated'; version: string }
  // ---------- conta ----------
  /** devCode: só no servidor local de desenvolvimento, para testar sem email. */
  | { t: 'login-sent'; email: string; devCode?: string }
  | { t: 'login-ok'; session: string; profile: Profile }
  | { t: 'profile'; profile: Profile }
  /** Sessão expirou ou foi encerrada. */
  | { t: 'logged-out' }
  // ---------- ranking ----------
  | { t: 'leaderboard'; top: LeaderRow[]; me: LeaderRow | null }
  | { t: 'queued' };

/** O texto de cada código fica no navegador (src/i18n.ts), no idioma de quem joga. */
export type ErrorCode =
  | 'not-found'
  | 'room-full'
  | 'invalid-move'
  | 'create-failed'
  | 'bad-email'
  | 'wait-to-resend'
  | 'email-failed'
  | 'bad-code'
  | 'code-expired'
  | 'too-many-attempts'
  | 'name-invalid'
  | 'name-taken'
  | 'login-required'
  | 'need-username'
  | 'cannot-claim';

export const WS_PATH = '/ws';
