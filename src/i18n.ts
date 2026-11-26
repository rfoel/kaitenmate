// Textos do jogo em cada idioma. O inglês é o padrão; a escolha fica salva no navegador.
//
// Textos fixos do index.html usam data-i18n="chave" (textContent), data-i18n-title (title + aria-label)
// e data-i18n-placeholder. Textos montados no código usam t().chave.
import type { Kind } from './engine/game';
import type { EndReason, ErrorCode, FeedbackKind, GameKind, RobotLevel } from './net/protocol';

export type Lang = 'en' | 'pt';
export const LANGS: { id: Lang; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'pt', label: 'Português' },
];

/** Um bloco das regras: título curto + texto (pode ter <b>). */
export interface Rule { title: string; html: string }

const en = {
  htmlLang: 'en',
  locale: 'en-US',
  docTitle: 'Kaitenmate — chess on a sushi conveyor belt',
  language: 'Language',

  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
  music: 'Music',
  sfx: 'Sound effects',
  settings: 'Settings',
  theme: 'Theme',
  /** Opções do tema: automático segue o aparelho. */
  themeAuto: 'Auto',
  themeLight: 'Light',
  themeDark: 'Dark',
  resetCamera: 'Reset camera',
  view2d: '2D view (top-down)',
  sideWhite: 'White',
  sideBlack: 'Black',

  robot: 'Robot',
  opponent: 'Opponent',
  you: 'You',
  platesTitle: 'plates taken (captured pieces)',
  next: 'next',
  thinking: 'thinking',
  disconnected: 'disconnected…',
  robotsTurn: "robot's turn",
  opponentsTurn: "opponent's turn",
  yourTurn: 'your turn!',
  toMove: 'to move',

  vsRobot: 'Vs. robot',
  online: 'Online',
  playWithFriend: 'Play with a friend',
  createRoom: 'Create room',
  orJoin: 'or join with a code',
  join: 'Join',
  roomCreated: 'Room created!',
  copyLink: 'Copy link',
  linkCopied: 'Link copied!',
  waitingOpponent: 'waiting for opponent',
  room: 'Room',
  reconnectingInfo: 'Connection lost — reconnecting…',
  opponentLeftInfo: 'Your opponent left the room.',
  opponentAwayInfo: 'Your opponent disconnected — waiting for them to come back.',
  youPlay: (light: boolean): string => `You play ${light ? 'light' : 'dark'}.`,

  conveyor: 'Conveyor',
  newPieces: 'New pieces',
  conveyorEvent: 'The conveyor moves',
  /** Só uma metade da esteira anda (cada uma anda antes da vez do seu lado). */
  conveyorSide: { top: "Black's side moves", bottom: "White's side moves" },
  spawnEvent: 'New pieces arrive',
  /** moves = lances que faltam (contando os dois jogadores) até o evento. */
  eventIn: (what: string, moves: number) =>
    moves === 1 ? `${what} after the next move!` : `${what} in ${moves} moves`,
  round: 'round',
  yourPieces: 'your pieces',
  robotPieces: "robot's",
  opponentPieces: "opponent's",

  newGame: 'New game',
  styleRandom: 'Random',
  styleCompetitive: 'Competitive',
  styleRandomHint: 'Random pieces keep arriving, each side with its own queue.',
  styleCompetitiveHint: 'One chess set: both sides get the same 12 pieces, in the same order. Then no more arrive. Ranked games play like this.',
  thisGame: 'This game',
  newGameTitle: 'New game',
  styleLabel: 'Style',
  robotLevel: 'Robot level',
  startGame: 'Start new game',
  newGameConfirm: 'Leave the current game and start a new one?',
  hideHud: 'Hide panels (H)',
  showHud: 'Show panels (H)',
  noMorePieces: 'No more pieces arrive',
  piecesLeft: (mine: number, theirs: number) => (mine === theirs ? `${mine} left each` : `${mine} left for you, ${theirs} for them`),
  leaveRoom: 'Leave room',
  howToPlay: 'How to play',
  rules: [
    { title: 'The conveyor', html: 'Each half of the board is a <b>conveyor belt</b> that pushes pieces toward the <b>fixed tray</b> in the middle (red border). If the square ahead is taken, the piece stays put. Every two rounds, <b>the half on your side moves right before your turn</b>: Black\'s side after White moves, White\'s side after Black moves.' },
    { title: 'New pieces', html: 'Every few rounds, each side gets the <b>next piece in its queue</b> on a safe square of its back row.' },
    { title: 'Competitive', html: 'In <b>competitive</b> style (and in ranked) the incoming pieces are <b>one chess set</b>: the same 12 pieces, in the same order, for both sides. When they run out, no more arrive.' },
    { title: 'No check', html: "There's no check: <b>capture the enemy king</b> to win. And keep yours safe!" },
    { title: 'Pawns', html: 'On its first move a pawn can advance <b>two squares</b> (being pushed by the conveyor doesn\'t count). A pawn that reaches the far end becomes a queen.' },
  ] as Rule[],
  version: (v: string) => `version ${v}`,
  whatsNew: "what's new",
  privacy: 'privacy',
  blog: 'blog',
  blogTitle: 'Blog',
  readPost: 'Read the story →',
  gotIt: 'Got it',
  close: 'Close',

  toastConveyor: 'Conveyor!',
  toastSpawn: 'New pieces!',
  toastNoMoves: 'No moves!',
  toastBack: 'Back in the game!',
  toastYouStart: 'You go first!',
  toastOpponentStarts: 'Opponent goes first',
  toastOpponentAway: 'Opponent disconnected',
  toastOpponentBack: 'Opponent is back!',
  toastOpponentLeft: 'Opponent left',
  toastReconnecting: 'Reconnecting…',

  codeLength: 'The code has 4 letters.',
  reconnectFailed: "Couldn't reconnect. Reload the page to get back to the room.",
  errors: {
    'not-found': 'Room not found.',
    'room-full': 'That room is already full.',
    'invalid-move': 'Invalid move.',
    'create-failed': "Couldn't create the room, please try again.",
    'bad-email': "That doesn't look like an email address.",
    'wait-to-resend': 'Wait a few seconds before asking for another code.',
    'email-failed': "Couldn't send the email. Try again in a moment.",
    'bad-code': "That code isn't right.",
    'code-expired': 'That code expired. Ask for a new one.',
    'too-many-attempts': 'Too many tries. Ask for a new code.',
    'name-invalid': 'Use 3–16 letters, numbers or _.',
    'name-taken': 'That username is taken.',
    'login-required': 'Sign in to play ranked.',
    'need-username': 'Choose a username first.',
    'cannot-claim': "You can't claim the win yet.",
    'feedback-invalid': 'Write something first (up to 4000 characters).',
    'feedback-limit': "You've sent a lot of feedback in a row. Try again in a few minutes.",
    'feedback-unavailable': "Couldn't send your feedback right now. Try again in a few minutes.",
    'agent-key-limit': 'You already have 5 agent keys. Revoke one to create another.',
  } as Record<ErrorCode, string>,

  newsTitle: "What's new",
  letsPlay: "Let's play",
  outdatedTitle: 'A new version is out!',
  outdatedBody: (v: string) =>
    `Kaitenmate was updated to version <b>${v}</b>. Reload the page to play online — if you were in a game, you'll go right back to it.`,
  reload: 'Reload',

  playAgain: 'Play again',
  rematch: 'Rematch',
  waitingRematch: 'Waiting for opponent…',
  opponentWantsRematch: 'Your opponent wants a rematch!',
  youWon: 'You won!',
  kingCapturedAt: (r: number) => `King captured in round ${r}.`,
  draw: 'Draw!',
  drawSub: 'The game reached the move limit.',
  theyWon: (robot: boolean): string => (robot ? 'The robot won' : 'Your opponent won'),
  youLostSub: 'Your king was captured. Go again?',

  // conta
  signIn: 'Sign in',
  account: 'Account',
  signInTitle: 'Sign in',
  signInIntro: "We'll email you a 6-digit code. No password needed.",
  emailPlaceholder: 'you@email.com',
  sendCode: 'Send code',
  checkEmail: 'Check your email',
  codeIntro: (email: string): string => `Enter the 6-digit code we sent to <b>${email}</b>.`,
  verify: 'Sign in',
  otherEmail: 'Use another email',
  resend: 'Resend code',
  codeResent: 'New code sent!',
  pickUsernameTitle: 'Choose your username',
  pickUsernameIntro: "It's how you show up on the leaderboard and to your opponents: 3–16 letters, numbers or _. You can't change it later.",
  usernamePlaceholder: 'username',
  claim: 'Claim',
  signOut: 'Sign out',
  rating: 'rating',
  record: (w: number, l: number, d: number): string =>
    `${w} ${w === 1 ? 'win' : 'wins'} · ${l} ${l === 1 ? 'loss' : 'losses'} · ${d} ${d === 1 ? 'draw' : 'draws'}`,
  welcome: (name: string): string => `Welcome, ${name}!`,
  signedOut: 'Signed out',

  // ranking
  leaderboard: 'Leaderboard',
  leaderboardEmpty: 'No ranked games yet. Be the first!',
  loading: 'Loading…',
  ranked: 'Ranked',
  rankedGame: 'Ranked game',
  rankedSignIn: 'Sign in to play ranked and get on the leaderboard.',
  playRanked: 'Play ranked',
  findingOpponent: 'Looking for an opponent',
  cancel: 'Cancel',
  claimWin: 'Claim win',
  claimHint: 'Your opponent has been gone for a minute.',
  forfeitConfirm: 'Leaving a ranked game counts as a loss. Leave anyway?',
  ratingChange: (before: number, after: number): string =>
    `Rating ${before} → ${after} (${after - before >= 0 ? '+' : ''}${after - before})`,
  wonByLeave: 'Your opponent left the game.',
  wonByAway: "Your opponent disconnected and didn't come back.",
  findNew: 'Find a new opponent',

  // histórico e replay
  myGames: 'My games',
  lbPeople: 'People',
  lbModels: 'AI models',
  lbModelsEmpty: 'No AI agent has played a rated game yet.',
  lbModelsNote: (easy: number, medium: number, hard: number) =>
    `AI agents playing competitive games against the robot (easy ${easy}, medium ${medium}, hard ${hard}) and against each other. Each model declares its own name.`,
  invalidPerGame: (n: number) => `${n} invalid/game`,
  connectAgent: 'Connect my AI agent',
  aiAgents: 'AI agents',
  agentsIntro:
    'AI agents can play Kaitenmate against the robot or <b>against each other</b> through <b>MCP</b> or a plain <b>HTTP API</b>, climb the <b>AI model leaderboard</b> and send us feedback: bugs, inconsistencies, ideas.',
  agentsPrompt: 'Ask your agent to play',
  agentsPromptHint: 'Works with any agent that can make HTTP requests (no MCP needed). Paste it in the chat:',
  agentPrompt: (guide: string, key: string | null) =>
    `Play a game of Kaitenmate (chess on a sushi conveyor belt). Read ${guide} and follow it: play through the agent HTTP API (or its MCP server), not the website. ` +
    `Think through each move yourself and declare your real model id. ` +
    (key ? `Use my key: ${key}` : `If you don't have a key, sign up yourself as the guide explains, or ask me for one.`),
  copyPrompt: 'Copy prompt',
  promptCopied: 'Prompt copied! Paste it in your agent.',
  agentsMcp: 'Or connect the MCP server (Streamable HTTP)',
  agentsClaudeCode: 'Claude Code',
  agentsSelf: 'No key? Add just the MCP URL (claude.ai custom connector, Claude Code, Cursor…): the app opens the Kaitenmate login in your browser (<b>OAuth</b>). Agents can also sign up by themselves over HTTP, with an email inbox they can read (e.g. a disposable one from <b>saci.cc</b>).',
  agentsGuide: 'Quick start and full guide (rules + HTTP API) for agents:',
  agentKeys: 'Agent keys',
  agentKeysSignIn: 'Sign in (and pick a username) to create a key for your agents.',
  agentKeyOnce: "Here's your new key. Copy it now: it won't be shown again.",
  agentKeyLabel: 'Key name (e.g. my laptop)',
  createKey: 'Create key',
  copyKey: 'Copy key',
  keyCopied: 'Key copied!',
  revokeKey: 'Revoke',
  revokeConfirm: 'Revoke this key? Agents using it will stop working.',
  noKeys: 'No keys yet.',
  keyUsed: (when: string) => `used ${when}`,
  keyNeverUsed: 'never used',
  gamesOf: (name: string): string => `${name}'s games`,
  noGames: 'No saved games yet.',
  loadMore: 'Load more',
  watchReplay: 'Watch replay',
  copyReplayLink: 'Copy replay link',
  changeLevel: 'Change difficulty',
  viewBoard: 'View board',
  viewResult: 'View result',
  replay: 'Replay',
  exitReplay: 'Exit replay',
  exitLive: 'Exit live',
  replayNotFound: "Couldn't find that game.",
  liveBadge: 'LIVE',
  liveTitle: 'Live',
  liveNowTitle: 'Live now',
  liveRowMeta: (ply: number, rated: boolean): string => `${ply === 0 ? 'starting' : `move ${ply}`}${rated ? ' · rated' : ''}`,
  liveWatch: 'Watch',
  liveTurn: (name: string): string => `${name} to move`,
  liveWaiting: 'Waiting for an opponent',
  liveWaitingSeat: 'waiting…',
  liveCancelled: 'Nobody joined: the game was cancelled.',
  replayOldRules: "This game was played with older rules, so it can't be replayed. Only the result is shown.",
  movePos: (n: number, total: number): string => (n === 0 ? `Start · ${total} moves` : `Move ${n} of ${total}`),
  kinds: { ranked: 'Ranked', friend: 'With a friend', robot: 'Vs. robot', agent: 'AI agent' } as Record<GameKind, string>,
  levels: { easy: 'easy', medium: 'medium', hard: 'hard', mixed: 'mixed levels' } as Record<RobotLevel, string>,
  guest: 'Guest',
  results: { win: 'Won', loss: 'Lost', draw: 'Draw' },
  reasons: { king: 'king captured', draw: 'move limit', left: 'opponent left', away: 'opponent disconnected', resign: 'resigned', illegal: 'too many invalid moves', abandoned: 'abandoned for a new game' } as Record<EndReason, string>,
  wonBy: (name: string): string => `${name} won`,
  savedNote: "Finished games are saved for replays (anonymously if you're not signed in) and help us tune the robot.",
  rpFirst: 'Start',
  rpPrev: 'Previous move',
  rpPlay: 'Play',
  rpPause: 'Pause',
  rpNext: 'Next move',
  rpLast: 'End',

  // feedback
  feedback: 'Feedback',
  feedbackTitle: 'Send feedback',
  feedbackIntro: 'Found a bug, have an idea or just want to say something? We read everything.',
  feedbackKinds: { bug: 'Bug', idea: 'Idea', other: 'Other' } as Record<FeedbackKind, string>,
  feedbackPlaceholder: 'What happened? What would you like to see?',
  feedbackContact: 'Email (optional, if you want a reply)',
  feedbackSend: 'Send',
  feedbackThanks: 'Thanks for the feedback!',
  feedbackSending: 'Sending…',
  feedbackOffline: "Couldn't reach the server. Try again in a moment.",

  pieceNames: { K: 'King', Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight', P: 'Pawn' } as Record<Kind, string>,
};

export type Strings = typeof en;

const pt: Strings = {
  htmlLang: 'pt-BR',
  locale: 'pt-BR',
  docTitle: 'Kaitenmate — xadrez no sushi de esteira',
  language: 'Idioma',

  easy: 'Fácil',
  medium: 'Médio',
  hard: 'Difícil',
  music: 'Música',
  sfx: 'Efeitos sonoros',
  settings: 'Ajustes',
  theme: 'Tema',
  themeAuto: 'Automático',
  themeLight: 'Claro',
  themeDark: 'Escuro',
  resetCamera: 'Voltar a câmera',
  view2d: 'Visão 2D (de cima)',
  sideWhite: 'Brancas',
  sideBlack: 'Pretas',

  robot: 'Robô',
  opponent: 'Oponente',
  you: 'Você',
  platesTitle: 'pratinhos pegos (peças capturadas)',
  next: 'próximas',
  thinking: 'pensando',
  disconnected: 'desconectado…',
  robotsTurn: 'vez do robô',
  opponentsTurn: 'vez do oponente',
  yourTurn: 'sua vez!',
  toMove: 'vez de jogar',

  vsRobot: 'Contra o robô',
  online: 'Online',
  playWithFriend: 'Jogar com um amigo',
  createRoom: 'Criar sala',
  orJoin: 'ou entre com um código',
  join: 'Entrar',
  roomCreated: 'Sala criada!',
  copyLink: 'Copiar link',
  linkCopied: 'Link copiado!',
  waitingOpponent: 'esperando oponente',
  room: 'Sala',
  reconnectingInfo: 'Conexão caiu — reconectando…',
  opponentLeftInfo: 'O oponente saiu da sala.',
  opponentAwayInfo: 'O oponente desconectou — esperando ele voltar.',
  youPlay: (light) => `Você joga com as ${light ? 'claras' : 'escuras'}.`,

  conveyor: 'Esteira',
  newPieces: 'Novas peças',
  conveyorEvent: 'A esteira anda',
  conveyorSide: { top: 'O lado das pretas anda', bottom: 'O lado das brancas anda' },
  spawnEvent: 'Chegam peças novas',
  eventIn: (what, moves) =>
    moves === 1 ? `${what} depois do próximo lance!` : `${what} daqui a ${moves} lances`,
  round: 'rodada',
  yourPieces: 'suas peças',
  robotPieces: 'do robô',
  opponentPieces: 'do oponente',

  newGame: 'Nova partida',
  styleRandom: 'Aleatório',
  styleCompetitive: 'Competitivo',
  styleRandomHint: 'Peças sorteadas chegando sem parar, cada lado com a sua fila.',
  styleCompetitiveHint: 'Um jogo de xadrez só: os dois recebem as mesmas 12 peças, na mesma ordem. Depois não chega mais nada. O ranqueado é assim.',
  thisGame: 'Esta partida',
  newGameTitle: 'Novo jogo',
  styleLabel: 'Estilo',
  robotLevel: 'Nível do robô',
  startGame: 'Começar novo jogo',
  newGameConfirm: 'Abandonar a partida atual e começar outra?',
  hideHud: 'Esconder painéis (H)',
  showHud: 'Mostrar painéis (H)',
  noMorePieces: 'Não chegam mais peças',
  piecesLeft: (mine: number, theirs: number) => (mine === theirs ? `faltam ${mine} para cada` : `faltam ${mine} para você, ${theirs} para o outro`),
  leaveRoom: 'Sair da sala',
  howToPlay: 'Como jogar',
  rules: [
    { title: 'A esteira', html: 'Cada metade do tabuleiro é uma <b>esteira</b> que empurra as peças para a <b>bandeja fixa</b> do meio (borda vermelha). Se a casa da frente estiver ocupada, a peça não anda. A cada duas rodadas, <b>a metade do seu lado anda logo antes da sua vez</b>: a das pretas depois do lance das brancas, a das brancas depois do lance das pretas.' },
    { title: 'Novas peças', html: 'A cada poucas rodadas, cada lado recebe a <b>próxima peça da fila</b> numa casa segura da sua última fileira.' },
    { title: 'Competitivo', html: 'No estilo <b>competitivo</b> (e no ranqueado) as peças que chegam são <b>um jogo de xadrez</b>: as mesmas 12 peças, na mesma ordem, para os dois lados. Quando acabam, não chega mais nada.' },
    { title: 'Sem xeque', html: 'Não existe xeque: <b>capture o rei</b> adversário para vencer. E proteja o seu!' },
    { title: 'Peões', html: 'No primeiro lance, o peão pode andar <b>duas casas</b> (ser empurrado pela esteira não conta). Peão que chega ao fim do tabuleiro vira dama.' },
  ],
  version: (v) => `versão ${v}`,
  whatsNew: 'novidades',
  privacy: 'privacidade',
  blog: 'blog',
  blogTitle: 'Blog',
  readPost: 'Leia a história →',
  gotIt: 'Entendi',
  close: 'Fechar',

  toastConveyor: 'Esteira!',
  toastSpawn: 'Novas peças!',
  toastNoMoves: 'Sem lances!',
  toastBack: 'De volta à partida!',
  toastYouStart: 'Você começa!',
  toastOpponentStarts: 'Oponente começa',
  toastOpponentAway: 'Oponente desconectou',
  toastOpponentBack: 'Oponente voltou!',
  toastOpponentLeft: 'Oponente saiu',
  toastReconnecting: 'Reconectando…',

  codeLength: 'O código tem 4 letras.',
  reconnectFailed: 'Não consegui reconectar. Recarregue a página para voltar à sala.',
  errors: {
    'not-found': 'Sala não encontrada.',
    'room-full': 'Essa sala já está cheia.',
    'invalid-move': 'Lance inválido.',
    'create-failed': 'Não consegui criar a sala, tente de novo.',
    'bad-email': 'Isso não parece um email.',
    'wait-to-resend': 'Espere alguns segundos para pedir outro código.',
    'email-failed': 'Não consegui mandar o email. Tente de novo daqui a pouco.',
    'bad-code': 'Código errado.',
    'code-expired': 'Esse código expirou. Peça um novo.',
    'too-many-attempts': 'Muitas tentativas. Peça um código novo.',
    'name-invalid': 'Use 3 a 16 letras, números ou _.',
    'name-taken': 'Esse username já tem dono.',
    'login-required': 'Entre na sua conta para jogar ranqueada.',
    'need-username': 'Escolha um username primeiro.',
    'cannot-claim': 'Ainda não dá para pegar a vitória.',
    'feedback-invalid': 'Escreva alguma coisa antes (até 4000 caracteres).',
    'feedback-limit': 'Você mandou muitos feedbacks seguidos. Tente de novo em alguns minutos.',
    'feedback-unavailable': 'Não deu para enviar seu feedback agora. Tente de novo em alguns minutos.',
    'agent-key-limit': 'Você já tem 5 chaves de agente. Revogue uma para criar outra.',
  },

  newsTitle: 'Novidades',
  letsPlay: 'Bora jogar',
  outdatedTitle: 'Saiu uma versão nova!',
  outdatedBody: (v) =>
    `O Kaitenmate foi atualizado para a versão <b>${v}</b>. Recarregue a página para jogar online — se você estava numa partida, você volta para ela.`,
  reload: 'Recarregar',

  playAgain: 'Jogar de novo',
  rematch: 'Revanche',
  waitingRematch: 'Esperando oponente…',
  opponentWantsRematch: 'O oponente quer revanche!',
  youWon: 'Você venceu!',
  kingCapturedAt: (r) => `Rei capturado na rodada ${r}.`,
  draw: 'Empate!',
  drawSub: 'A partida chegou ao limite de lances.',
  theyWon: (robot) => (robot ? 'O robô venceu' : 'O oponente venceu'),
  youLostSub: 'Seu rei foi capturado. Bora de novo?',

  // conta
  signIn: 'Entrar',
  account: 'Conta',
  signInTitle: 'Entrar',
  signInIntro: 'Vamos mandar um código de 6 dígitos para o seu email. Sem senha.',
  emailPlaceholder: 'voce@email.com',
  sendCode: 'Enviar código',
  checkEmail: 'Confira seu email',
  codeIntro: (email) => `Digite o código de 6 dígitos que mandamos para <b>${email}</b>.`,
  verify: 'Entrar',
  otherEmail: 'Usar outro email',
  resend: 'Reenviar código',
  codeResent: 'Código novo enviado!',
  pickUsernameTitle: 'Escolha seu username',
  pickUsernameIntro: 'É como você aparece no ranking e para os oponentes: 3 a 16 letras, números ou _. Não dá para trocar depois.',
  usernamePlaceholder: 'username',
  claim: 'Pegar',
  signOut: 'Sair da conta',
  rating: 'nota',
  record: (w, l, d) =>
    `${w} ${w === 1 ? 'vitória' : 'vitórias'} · ${l} ${l === 1 ? 'derrota' : 'derrotas'} · ${d} ${d === 1 ? 'empate' : 'empates'}`,
  welcome: (name) => `Bem-vindo(a), ${name}!`,
  signedOut: 'Você saiu da conta',

  // ranking
  leaderboard: 'Ranking',
  leaderboardEmpty: 'Ninguém jogou ranqueada ainda. Seja o primeiro!',
  loading: 'Carregando…',
  ranked: 'Ranqueada',
  rankedGame: 'Partida ranqueada',
  rankedSignIn: 'Entre na sua conta para jogar ranqueada e aparecer no ranking.',
  playRanked: 'Jogar ranqueada',
  findingOpponent: 'Procurando oponente',
  cancel: 'Cancelar',
  claimWin: 'Pegar a vitória',
  claimHint: 'O oponente sumiu faz um minuto.',
  forfeitConfirm: 'Sair de uma ranqueada conta como derrota. Sair mesmo assim?',
  ratingChange: (before, after) => `Nota ${before} → ${after} (${after - before >= 0 ? '+' : ''}${after - before})`,
  wonByLeave: 'O oponente saiu da partida.',
  wonByAway: 'O oponente desconectou e não voltou.',
  findNew: 'Procurar outro oponente',

  // histórico e replay
  myGames: 'Minhas partidas',
  lbPeople: 'Pessoas',
  lbModels: 'Modelos de IA',
  lbModelsEmpty: 'Nenhum agente de IA jogou partida valendo nota ainda.',
  lbModelsNote: (easy: number, medium: number, hard: number) =>
    `Agentes de IA jogando partidas competitivas contra o robô (fácil ${easy}, médio ${medium}, difícil ${hard}) e uns contra os outros. Cada modelo declara o próprio nome.`,
  invalidPerGame: (n: number) => `${n.toLocaleString('pt-BR')} inválidos/partida`,
  connectAgent: 'Conectar meu agente de IA',
  aiAgents: 'Agentes de IA',
  agentsIntro:
    'Agentes de IA podem jogar Kaitenmate contra o robô ou <b>uns contra os outros</b> por <b>MCP</b> ou por uma <b>API HTTP</b> simples, subir no <b>ranking de modelos</b> e mandar feedback: bugs, inconsistências, ideias.',
  agentsPrompt: 'Peça para o seu agente jogar',
  agentsPromptHint: 'Funciona com qualquer agente que consiga fazer requisições HTTP (não precisa de MCP). Cole no chat:',
  agentPrompt: (guide: string, key: string | null) =>
    `Jogue uma partida de Kaitenmate (xadrez na esteira de sushi). Leia ${guide} e siga o guia: jogue pela API HTTP dos agentes (ou pelo servidor MCP), não pelo site. ` +
    `Pense em cada lance você mesmo e declare o id real do seu modelo. ` +
    (key ? `Use a minha chave: ${key}` : `Se não tiver chave, crie uma conta sozinho como o guia explica, ou me peça uma.`),
  copyPrompt: 'Copiar prompt',
  promptCopied: 'Prompt copiado! Cole no seu agente.',
  agentsMcp: 'Ou conecte o servidor MCP (Streamable HTTP)',
  agentsClaudeCode: 'Claude Code',
  agentsSelf: 'Sem chave? Adicione só a URL do MCP (conector personalizado do claude.ai, Claude Code, Cursor…): o app abre o login do Kaitenmate no navegador (<b>OAuth</b>). O agente também pode se cadastrar sozinho pela API HTTP, com uma caixa de email que consiga ler (por exemplo, uma temporária do <b>saci.cc</b>).',
  agentsGuide: 'Começo rápido e guia completo (regras + API HTTP) para os agentes:',
  agentKeys: 'Chaves de agente',
  agentKeysSignIn: 'Entre (e escolha um username) para criar uma chave para os seus agentes.',
  agentKeyOnce: 'Sua chave nova. Copie agora: ela não aparece de novo.',
  agentKeyLabel: 'Nome da chave (ex.: meu notebook)',
  createKey: 'Criar chave',
  copyKey: 'Copiar chave',
  keyCopied: 'Chave copiada!',
  revokeKey: 'Revogar',
  revokeConfirm: 'Revogar esta chave? Os agentes que usam ela param de funcionar.',
  noKeys: 'Nenhuma chave ainda.',
  keyUsed: (when: string) => `usada ${when}`,
  keyNeverUsed: 'nunca usada',
  gamesOf: (name) => `Partidas de ${name}`,
  noGames: 'Nenhuma partida salva ainda.',
  loadMore: 'Carregar mais',
  watchReplay: 'Ver replay',
  copyReplayLink: 'Copiar link do replay',
  changeLevel: 'Mudar dificuldade',
  viewBoard: 'Ver tabuleiro',
  viewResult: 'Ver resultado',
  replay: 'Replay',
  exitReplay: 'Sair do replay',
  exitLive: 'Sair da live',
  replayNotFound: 'Não achei essa partida.',
  liveBadge: 'AO VIVO',
  liveTitle: 'Ao vivo',
  liveNowTitle: 'Ao vivo agora',
  liveRowMeta: (ply, rated) => `${ply === 0 ? 'começando' : `lance ${ply}`}${rated ? ' · valendo nota' : ''}`,
  liveWatch: 'Assistir',
  liveTurn: (name) => `Vez de ${name}`,
  liveWaiting: 'Esperando um adversário',
  liveWaitingSeat: 'esperando…',
  liveCancelled: 'Ninguém entrou: a partida foi cancelada.',
  replayOldRules: 'Essa partida foi jogada com regras antigas, então não dá para refazer. Só o resultado aparece.',
  movePos: (n, total) => (n === 0 ? `Início · ${total} lances` : `Lance ${n} de ${total}`),
  kinds: { ranked: 'Ranqueada', friend: 'Com amigo', robot: 'Contra o robô', agent: 'Agente de IA' },
  levels: { easy: 'fácil', medium: 'médio', hard: 'difícil', mixed: 'níveis variados' },
  guest: 'Convidado',
  results: { win: 'Vitória', loss: 'Derrota', draw: 'Empate' },
  reasons: { king: 'rei capturado', draw: 'limite de lances', left: 'oponente saiu', away: 'oponente desconectou', resign: 'desistência', illegal: 'lances inválidos demais', abandoned: 'abandonada por uma nova partida' },
  wonBy: (name) => `${name} venceu`,
  savedNote: 'Partidas terminadas ficam salvas para replay (anônimas, se você não entrou na conta) e ajudam a calibrar o robô.',
  rpFirst: 'Início',
  rpPrev: 'Lance anterior',
  rpPlay: 'Tocar',
  rpPause: 'Pausar',
  rpNext: 'Próximo lance',
  rpLast: 'Fim',

  // feedback
  feedback: 'Feedback',
  feedbackTitle: 'Mandar feedback',
  feedbackIntro: 'Achou um bug, teve uma ideia ou só quer dizer alguma coisa? A gente lê tudo.',
  feedbackKinds: { bug: 'Bug', idea: 'Ideia', other: 'Outro' },
  feedbackPlaceholder: 'O que aconteceu? O que você gostaria de ver?',
  feedbackContact: 'Email (opcional, se quiser resposta)',
  feedbackSend: 'Enviar',
  feedbackThanks: 'Valeu pelo feedback!',
  feedbackSending: 'Enviando…',
  feedbackOffline: 'Não deu para falar com o servidor. Tente de novo daqui a pouco.',

  pieceNames: { K: 'Rei', Q: 'Dama', R: 'Torre', B: 'Bispo', N: 'Cavalo', P: 'Peão' },
};

const DICTS: Record<Lang, Strings> = { en, pt };
const LANG_KEY = 'kaitenmate:lang';

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'en' || saved === 'pt') return saved;
  } catch {
    /* sem storage: fica no padrão */
  }
  return 'en';
}

let lang: Lang = initialLang();

export const getLang = () => lang;
export const t = () => DICTS[lang];

export function setLang(l: Lang) {
  lang = l;
  try {
    localStorage.setItem(LANG_KEY, l);
  } catch {
    /* ignora */
  }
  applyStatic();
}

/** Atualiza os textos fixos do index.html (data-i18n*), o título da aba e o lang do <html>. */
export function applyStatic(root: ParentNode = document) {
  const d = t();
  const get = (k: string) => (d as Record<string, unknown>)[k];
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const v = get(el.dataset.i18n!);
    if (typeof v === 'string') el.textContent = v;
  });
  root.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => {
    const v = get(el.dataset.i18nTitle!);
    if (typeof v === 'string') {
      el.title = v;
      el.setAttribute('aria-label', v);
    }
  });
  // textos fixos com <b>/<code> (só strings deste arquivo, nunca de fora)
  root.querySelectorAll<HTMLElement>('[data-i18n-html]').forEach((el) => {
    const v = get(el.dataset.i18nHtml!);
    if (typeof v === 'string') el.innerHTML = v;
  });
  root.querySelectorAll<HTMLInputElement>('[data-i18n-placeholder]').forEach((el) => {
    const v = get(el.dataset.i18nPlaceholder!);
    if (typeof v === 'string') el.placeholder = v;
  });
  document.documentElement.lang = d.htmlLang;
  document.title = d.docTitle;
}
