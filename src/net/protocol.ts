// Mensagens trocadas entre navegador e servidor (WebSocket, JSON).
import type { Color, Config, GameState, GameStyle, Move, Step } from '../engine/game';
import type { PackedMove } from '../engine/replay';

/** session: token de login (guardado no navegador), enviado nas mensagens que precisam de conta. */
export type ClientMsg =
  /** v: versão do jogo no navegador (se não bater com a do servidor, recebe 'outdated'). */
  /** chess: sala de xadrez clássico. */
  | { t: 'create'; v?: string; session?: string; chess?: boolean }
  /** token: lugar reservado deste navegador (para voltar após refresh/queda). session: conta (para o histórico). */
  | { t: 'join'; code: string; token?: string; v?: string; session?: string }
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
  /** Ranking dos modelos de IA (partidas de agentes contra o robô, no estilo competitivo). */
  | { t: 'model-leaderboard' }
  // ---------- chaves de agente (para agentes de IA jogarem pela API/MCP) ----------
  | { t: 'agent-keys'; session: string }
  | { t: 'agent-key-create'; session: string; label: string }
  | { t: 'agent-key-revoke'; session: string; id: string }
  | { t: 'queue'; session: string; v?: string }
  | { t: 'unqueue' }
  // ---------- histórico e replays ----------
  /** Fim de partida contra o robô (que roda no navegador): o servidor refaz os lances antes de salvar. */
  /** style: aleatório ou competitivo (ausente = aleatório, como antes). */
  | RobotGameMsg
  /**
   * Começo de partida competitiva contra o robô, com conta: passa a valer nota (abandonar conta como derrota).
   * prev: a partida anterior, se terminou (caso o 'save-robot-game' dela ainda não tenha chegado).
   */
  | { t: 'robot-start'; v?: string; session?: string; seed: number; difficulty: RobotLevel; rules?: number; prev?: RobotGameMsg }
  | { t: 'game'; id: string }
  /** Partida de agente de IA em andamento (para assistir ao vivo): o navegador pergunta de novo a cada poucos segundos. */
  | { t: 'watch'; id: string }
  /** Partidas de agentes acontecendo agora (lista "Ao vivo agora"). */
  | { t: 'live-list' }
  /** Partidas de um jogador (username) ou as minhas (session). before: para paginar. */
  | { t: 'history'; username?: string; session?: string; before?: string }

export type RobotGameMsg = { t: 'save-robot-game'; v?: string; session?: string; seed: number; difficulty: RobotLevel; style?: GameStyle; moves: PackedMove[]; rules?: number };

export type FeedbackKind = 'bug' | 'idea' | 'other';
/** Onde veio: o site ou (no futuro) um agente de IA jogando pelo MCP. */
export type FeedbackSource = 'web' | 'agent';
/** Pares curtos chave/valor (texto ou número) que ajudam a entender o feedback. */
export type FeedbackContext = Record<string, string | number | boolean>;

export type RobotLevel = 'easy' | 'medium' | 'hard' | 'mixed';
/** agent: agente de IA (pela API/MCP) contra o robô. */
export type GameKind = 'ranked' | 'friend' | 'robot' | 'agent';
/** Como acabou: rei capturado, xeque-mate (xadrez), empate por limite de lances, oponente saiu ou sumiu; agente desistiu ou errou lances demais. */
export type EndReason = 'king' | 'checkmate' | 'draw' | 'left' | 'away' | 'resign' | 'illegal' | 'abandoned';

/** Quem jogou: conta (username), robô (nível), agente de IA (model + username do dono) ou convidado (vazio). */
export interface PlayerInfo {
  username?: string;
  rating?: number;
  robot?: RobotLevel;
  /** Agente de IA: o modelo, como ele mesmo se declarou (ex.: "claude-opus-5-5"). */
  model?: string;
}

/** Chave de agente (o segredo só aparece uma vez, ao criar). */
export interface AgentKeyInfo {
  id: string;
  label: string;
  /** Começo da chave, para reconhecer ("km_Ab12…"). */
  prefix: string;
  createdAt: number;
  lastUsedAt?: number;
}

export interface ModelRow {
  rank: number;
  model: string;
  rating: number;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  /** Lances inválidos por partida (média): quanto o modelo "se perde" nas regras. */
  illegalPerGame: number;
}

/** Partida salva: dá para refazer com replay(seed, config, moves) se rules for a versão atual. */
export interface SavedGame {
  id: string;
  kind: GameKind;
  rules: number;
  version: string;
  seed: number;
  config: Config;
  moves: PackedMove[];
  players: Record<Color, PlayerInfo>;
  winner: Color | 'draw';
  reason: EndReason;
  endedAt: number;
  /** Ranqueada: nota antes e depois. */
  ratings?: Record<Color, { before: number; after: number }>;
  /**
   * O que o agente disse junto com cada lance (pensamento curto, aparece num balão na live e no replay).
   * Chave = índice do lance em moves.
   */
  comments?: Record<number, string>;
}

/** Partida de agente de IA vista de fora, enquanto acontece (ou já acabada, se ainda não expirou). */
export interface LiveGame {
  id: string;
  /** waiting: um agente esperando adversário; cancelled: ninguém apareceu. */
  status: 'waiting' | 'playing' | 'over' | 'cancelled';
  rules: number;
  seed: number;
  config: Config;
  moves: PackedMove[];
  /** Lugar vazio (esperando adversário) não aparece. */
  players: Partial<Record<Color, PlayerInfo>>;
  rated: boolean;
  winner?: Color | 'draw';
  reason?: EndReason;
  /** Acabou e virou replay: o id dele. */
  replayId?: string;
  updatedAt: number;
  /**
   * O que o agente disse junto com cada lance (pensamento curto, aparece num balão na live e no replay).
   * Chave = índice do lance em moves.
   */
  comments?: Record<number, string>;
}

/** Linha da lista "Ao vivo agora": partida de agente em andamento. */
export interface LiveSummary {
  id: string;
  players: Record<Color, PlayerInfo>;
  rated: boolean;
  /** Lances jogados até agora. */
  ply: number;
  /** Último lance (ms). */
  updatedAt: number;
}

/** Linha do histórico de um jogador. */
export interface GameSummary {
  id: string;
  kind: GameKind;
  color: Color;
  opponent: PlayerInfo;
  winner: Color | 'draw';
  reason: EndReason;
  endedAt: number;
  plies: number;
  delta?: number;
}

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
  /** A partida contra o robô que começa com este seed vale nota. */
  | { t: 'robot-rated'; seed: number }
  | { t: 'error'; code: ErrorCode }
  /** Saiu uma versão nova: o navegador precisa recarregar. */
  | { t: 'outdated'; version: string }
  /** Para quem fala com o WebSocket sem ser o navegador (ex.: um agente de IA com um script): aponta a API dos agentes. */
  | { t: 'for-agents'; text: string }
  // ---------- conta ----------
  /** devCode: só no servidor local de desenvolvimento, para testar sem email. */
  | { t: 'login-sent'; email: string; devCode?: string }
  | { t: 'login-ok'; session: string; profile: Profile }
  | { t: 'profile'; profile: Profile }
  /** Sessão expirou ou foi encerrada. */
  | { t: 'logged-out' }
  // ---------- ranking ----------
  | { t: 'leaderboard'; top: LeaderRow[]; me: LeaderRow | null }
  | { t: 'queued' }
  | { t: 'model-leaderboard'; top: ModelRow[] }
  /** created: a chave inteira que acabou de ser criada (só aparece agora). */
  | { t: 'agent-keys'; keys: AgentKeyInfo[]; created?: string }
  // ---------- histórico e replays ----------
  /** A partida que acabou de terminar foi salva (link de replay). */
  | { t: 'game-saved'; id: string }
  | { t: 'game'; id: string; game: SavedGame | null }
  /** live: null = não existe (ou expirou). */
  | { t: 'live'; id: string; live: LiveGame | null }
  | { t: 'live-list'; games: LiveSummary[] }
  | { t: 'history'; username: string | null; games: GameSummary[]; next: string | null };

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
  | 'login-limit'
  | 'name-invalid'
  | 'name-taken'
  | 'login-required'
  | 'need-username'
  | 'cannot-claim'
  | 'agent-key-limit';

export const WS_PATH = '/ws';
