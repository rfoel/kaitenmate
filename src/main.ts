import {
  allMoves,
  Color,
  configFor,
  endOfTurnSteps,
  findKing,
  GameState,
  GameStyle,
  GAME_STYLES,
  isAttacked,
  Kind,
  makeMove,
  Move,
  movesFrom,
  newGame,
  nextConveyor,
  opponent,
  piecesLeft,
  round,
  roundsUntil,
  Step,
  styleOf,
} from './engine/game';
import type { Difficulty } from './engine/ai';
import AiWorker from './ai-worker';
import { Board3D, SyncMode } from './scene3d';
import { audio } from './audio';
import { OnlineClient } from './net/client';
import type { AgentKeyInfo, ErrorCode, FeedbackContext, GameSummary, LeaderRow, LiveGame, LiveSummary, ModelRow, PlayerInfo, Profile, RobotGameMsg, RobotLevel, SavedGame, Seat, ServerMsg } from './net/protocol';
import { pack, PackedMove, Ply, randomSeed, replay, replayable, RULES_VERSION } from './engine/replay';
import { moveName } from './engine/notation';
import { CLAIM_AFTER_MS, ROBOT_RATING } from './net/rating';
import { paperDataURL, skyDataURL } from './textures';
import { ICON, maki, onigiri, robot } from './icons';
import { modelLogo } from './model-logos';
import { VERSION } from './version';
import { CHANGELOG, Release } from './changelog';
import { blogLang, blogPath } from './blog';
import { applyStatic, getLang, Lang, LANGS, setLang, t } from './i18n';
import { track } from './analytics';

// céu pintado ao fundo (ver applyTheme) e papel de aquarela por cima de tudo
document.getElementById('paper')!.style.backgroundImage = `url(${paperDataURL()})`;

// ícones desenhados (sem emoji)
document.getElementById('btn-settings')!.innerHTML = ICON.settings;
document.getElementById('rp-orbit')!.innerHTML = ICON.orbit;
document.getElementById('music-icon')!.innerHTML = ICON.music18;
document.getElementById('sfx-icon')!.innerHTML = ICON.speaker18;
document.getElementById('theme-icon')!.innerHTML = ICON.themeAuto18;
document.getElementById('btn-camera')!.innerHTML = ICON.camera;
document.getElementById('chip-conveyor')!.innerHTML = ICON.conveyor;
document.getElementById('chip-spawn')!.innerHTML = ICON.sparkle;
document.getElementById('lang-icon')!.innerHTML = ICON.globe;
document.getElementById('rules-icon')!.innerHTML = ICON.book;
document.getElementById('btn-rules-close')!.innerHTML = ICON.close;
document.getElementById('chip-new')!.innerHTML = ICON.plus;
document.getElementById('account-icon')!.innerHTML = ICON.user;
document.getElementById('chip-ranked')!.innerHTML = ICON.trophy;
document.getElementById('lb-art')!.innerHTML = ICON.trophyBig;
for (const id of ['btn-account-close', 'btn-lb-close', 'btn-hist-close', 'btn-ag-close']) document.getElementById(id)!.innerHTML = ICON.close;
document.getElementById('chip-replay')!.innerHTML = ICON.history;
for (const k of ['rpFirst', 'rpPrev', 'rpPlay', 'rpNext', 'rpLast'] as const) {
  document.getElementById(k.replace('rp', 'rp-').toLowerCase())!.innerHTML = ICON[k];
}
/** Troca o desenho do avatar só quando muda (kind identifica o desenho). */
function setAvatar(who: 'me' | 'opp', kind: string, html: () => string) {
  const el = document.getElementById(`avatar-${who}`)!;
  if (el.dataset.kind === kind) return;
  el.innerHTML = html();
  el.dataset.kind = kind;
}
setAvatar('me', 'onigiri', () => onigiri('neutral', 40));

const GLYPH: Record<Kind, string> = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };
const glyph = (k: Kind) => GLYPH[k] + '︎'; // força o glifo de texto (sem emoji)

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- estado ----------

type Mode = 'ai' | 'online';
type OnlinePhase = 'idle' | 'queue' | 'waiting' | 'playing';

let mode: Mode = 'ai';
let myColor: Color = 'w';
let state: GameState = newGame();
let selected: number | null = null;
let busy = false;
let thinking = false;
let gameToken = 0;
/** Nível escolhido para o PRÓXIMO jogo (card "Novo jogo"); a partida em andamento usa gameLevel. */
let difficulty: Difficulty = (localStorage.getItem('difficulty') as Difficulty) || 'medium';
/** O cartão "Novo jogo" aberto durante uma partida (ver renderNewGame). */
let newGameOpen = false;
let gameLevel: Difficulty = difficulty;
/** Estilo das partidas contra o robô (o ranqueado é sempre competitivo). */
const savedStyle = localStorage.getItem('kaitenmate:style') as GameStyle | null;
let robotStyle: GameStyle = savedStyle && GAME_STYLES.includes(savedStyle) ? savedStyle : 'random';
/** Nome do estilo na língua de quem joga. */
const styleName = (st: GameStyle) => (st === 'chess' ? t().styleChess : st === 'competitive' ? t().styleCompetitive : t().styleRandom);
let prevQueues: Record<string, string> = {};

let onlinePhase: OnlinePhase = 'idle';
let roomCode = '';
let opponentPresent = false;
let opponentAway = false;
let reconnecting = false;
let reconnectTries = 0;
let rematchAsked = false; // o oponente já pediu revanche (texto do modal de resultado)

// ranqueada
let rankedSeats: Record<Color, Seat> | null = null; // jogadores da partida atual (null = partida casual)
let rated: { before: number; after: number } | null = null; // minha nota antes/depois (fim de ranqueada)
let wonBy: 'left' | 'away' | null = null; // vitória sem último lance
let canClaim = false; // o oponente sumiu há tempo suficiente para pegar a vitória
let claimTimer: number | undefined;
let lastSavedId: string | null = null; // partida que acabou de terminar (botão "ver replay")
let endTracked = -1; // gameToken da última partida cujo fim já foi contado no analytics

// conta (a sessão é um token guardado no navegador; o perfil fica em cache para aparecer na hora)
const SESSION_KEY = 'kaitenmate:session';
const PROFILE_KEY = 'kaitenmate:profile';
const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string | null) => {
    try {
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch {
      /* sem storage */
    }
  },
};
let session: string | null = store.get(SESSION_KEY);
let profile: Profile | null = (() => {
  try {
    return session ? (JSON.parse(store.get(PROFILE_KEY) ?? 'null') as Profile | null) : null;
  } catch {
    return null;
  }
})();

// lugar reservado em cada sala (sessionStorage: sobrevive ao refresh, mas cada aba é um jogador)
const seatKey = (code: string) => `kaitenmate:seat:${code}`;
const getSeat = (code: string) => sessionStorage.getItem(seatKey(code)) ?? undefined;
const setSeat = (code: string, token: string) => sessionStorage.setItem(seatKey(code), token);
const clearSeat = (code: string) => sessionStorage.removeItem(seatKey(code));
const joinSala = (code: string) => net.send({ t: 'join', code, token: getSeat(code), v: VERSION, session: session ?? undefined });

// Partida contra o robô salva no navegador (continua depois do refresh), com o seed e os lances:
// no fim ela vai para o servidor, que refaz os lances antes de salvar no histórico.
const AI_SAVE = 'kaitenmate:ai';
interface RobotLog {
  seed: number;
  moves: PackedMove[];
  /** Níveis que o robô usou (trocar no meio = "mixed"). */
  levels: Difficulty[];
  /** Versão das regras com que a partida começou (ausente = 1). */
  rules?: number;
  sent?: boolean;
  /** O servidor confirmou que esta partida vale nota (robot-rated). */
  rated?: boolean;
}
let robotLog: RobotLog | null = null;
function saveLocal() {
  if (mode === 'ai' && !replaying) store.set(AI_SAVE, JSON.stringify({ state, log: robotLog }));
}
function loadLocal(): { state: GameState; log: RobotLog | null } | null {
  try {
    const raw = JSON.parse(store.get(AI_SAVE) ?? 'null');
    // formato antigo: só o estado, sem lances (essa partida não vai para o histórico)
    const s = (raw && 'log' in raw ? raw.state : raw) as GameState | null;
    if (!s || s.winner || !Array.isArray(s.board) || !s.captures || !s.config) return null;
    return { state: s, log: raw?.log ?? null };
  } catch {
    return null;
  }
}

function robotSaveMsg(log: RobotLog, style: GameStyle = styleOf(state)): RobotGameMsg {
  const level: RobotLevel = log.levels.length === 1 ? log.levels[0] : log.levels.length ? 'mixed' : gameLevel;
  return { t: 'save-robot-game', v: VERSION, session: session ?? undefined, seed: log.seed, difficulty: level, style, moves: log.moves, rules: log.rules ?? 1 };
}

/** Fim de partida contra o robô: manda para o histórico (anônima se não tiver conta). */
function uploadRobotGame() {
  const log = robotLog;
  if (mode !== 'ai' || !log || log.sent || !state.winner) return;
  log.sent = true;
  net.send(robotSaveMsg(log));
}

/** Fila de animações vindas do servidor (para não atropelar uma na outra). */
let playback: Promise<void> = Promise.resolve();

/** Build da Cassette (cassette.gg, `pnpm build:cassette`): o jogo roda num frame sem origem, então os links que saem
 * do jogo (sala, replay, guia dos agentes) apontam para o site */
const SITE = import.meta.env.MODE === 'cassette' ? 'https://kaitenmate.com' : location.origin;
const worker = new AiWorker();
const board = new Board3D($('stage'), onSquare);
board.onSound = (name) => audio.play(name);

// ---------- tema claro/escuro ----------
// "auto" segue o aparelho (prefers-color-scheme); escolhido nos Ajustes do topo.
type ThemePref = 'auto' | 'light' | 'dark';
const THEME_KEY = 'kaitenmate:theme';
const THEME_PREFS: ThemePref[] = ['auto', 'light', 'dark'];
let themePref: ThemePref = THEME_PREFS.find((x) => x === localStorage.getItem(THEME_KEY)) ?? 'auto';
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
const skies: Partial<Record<'light' | 'dark', string>> = {};
function applyTheme() {
  const dark = themePref === 'dark' || (themePref === 'auto' && darkQuery.matches);
  const name = dark ? 'dark' : 'light';
  document.documentElement.dataset.theme = name;
  document.body.style.backgroundImage = `url(${(skies[name] ??= skyDataURL(dark))})`;
  board.setTheme(dark);
}
darkQuery.addEventListener('change', applyTheme);
applyTheme();
document.querySelectorAll<HTMLButtonElement>('#theme .pill').forEach((b) => {
  b.addEventListener('click', () => {
    const pref = b.dataset.t as ThemePref;
    if (pref === themePref) return;
    themePref = pref;
    if (themePref === 'auto') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, themePref);
    track('tema_trocado', { tema: themePref });
    applyTheme();
    renderChrome();
  });
});

// ---------- ajustes (idioma, música, som, tema): um menu no topo, com nome em cada opção ----------
const settingsOpen = () => !$('settings-panel').hidden;
function setSettings(open: boolean) {
  $('settings-panel').hidden = !open;
  $('btn-settings').setAttribute('aria-expanded', String(open));
  $('btn-settings').classList.toggle('active', open);
}
$('btn-settings').addEventListener('click', () => {
  setSettings(!settingsOpen());
  if (settingsOpen()) track('ajustes_abertos');
});
// clicar fora fecha (dentro do menu, não: trocar o tema ou o som não deve fechá-lo)
document.addEventListener('pointerdown', (e) => {
  if (settingsOpen() && !(e.target as HTMLElement).closest('.settings')) setSettings(false);
});
const net = new OnlineClient(onServer, onDisconnect);

// ---------- controles ----------

document.addEventListener('pointerdown', () => audio.unlock());

document.querySelectorAll<HTMLButtonElement>('#difficulty .pill').forEach((b) => {
  b.addEventListener('click', () => {
    if (difficulty !== b.dataset.d) track('dificuldade_alterada', { dificuldade: b.dataset.d });
    // vale para o próximo jogo: a partida em andamento continua no nível em que começou
    difficulty = b.dataset.d as Difficulty;
    localStorage.setItem('difficulty', difficulty);
    renderChrome();
  });
});

document.querySelectorAll<HTMLButtonElement>('#style .pill').forEach((b) => {
  b.addEventListener('click', () => {
    const style = b.dataset.s as GameStyle;
    if (style === robotStyle) return;
    // vale para o próximo jogo (botão "Começar novo jogo")
    robotStyle = style;
    localStorage.setItem('kaitenmate:style', style);
    track('estilo_alterado', { estilo: style });
    renderChrome();
  });
});

document.querySelectorAll<HTMLButtonElement>('#mode .tab').forEach((b) => {
  b.addEventListener('click', () => setMode(b.dataset.m as Mode));
});

$('btn-music').addEventListener('click', () => {
  audio.unlock();
  audio.setMusic(!audio.musicOn);
  renderChrome();
});
$('btn-sfx').addEventListener('click', () => {
  audio.setSfx(!audio.sfxOn);
  renderChrome();
});

// "Novo jogo" fica recolhido enquanto a partida contra o robô está em andamento: o que vale para a próxima
// (estilo e nível) não se mistura com o cartão "Esta partida". Antes do 1º lance e no fim, fica aberto.
function renderNewGame() {
  const collapsible = mode === 'ai' && !replaying && !state.winner && state.ply > 0;
  const open = !collapsible || newGameOpen;
  $('newgame-form').hidden = !open;
  const toggle = $<HTMLButtonElement>('btn-newgame-toggle');
  toggle.disabled = !collapsible;
  toggle.setAttribute('aria-expanded', String(open));
  $('newgame-card').classList.toggle('collapsed', !open);
}
$('btn-newgame-toggle').addEventListener('click', () => {
  newGameOpen = !newGameOpen;
  if (newGameOpen) track('novo_jogo_aberto');
  renderNewGame();
});

$('btn-new').addEventListener('click', () => {
  if (state.ply > 0 && !state.winner && !confirm(robotLog?.rated ? t().newGameRatedConfirm : t().newGameConfirm)) return;
  trackAbandon('nova_partida');
  startLocalGame();
  renderChrome();
});

// ---------- modo gravação (replay/live para vídeo) ----------
// Modo gravação (?clean=1, ou o botão no cartão do replay): só o tabuleiro e os cartões dos jogadores, sem barra,
// painel, botões nem cursor; o replay se controla pelo teclado (espaço toca/pausa, setas andam um lance, Home volta
// ao início, Esc sai do modo). Velocidade (?speed=<ms>, ou os botões 1× ½× ¼×): pausa entre os lances ao tocar o
// replay ou acompanhar a live. Os dois ficam no link enquanto o replay está aberto.
const urlParams = new URLSearchParams(location.search);
let cleanMode = urlParams.get('clean') === '1';
const DEFAULT_PAUSE_MS = 450;
/** Velocidades dos botões do replay: rótulo e pausa entre os lances. */
const REPLAY_SPEEDS = [
  { label: '1×', ms: DEFAULT_PAUSE_MS },
  { label: '½×', ms: 1200 },
  { label: '¼×', ms: 2400 },
];
const speedParam = Number(urlParams.get('speed'));
/** Câmera balançando em volta da mesa no replay/live (?orbit=1, botão no cartão do replay ou tecla O). */
let orbitOn = urlParams.get('orbit') === '1';
let replayPauseMs = urlParams.has('speed') && Number.isFinite(speedParam) ? Math.max(0, Math.min(10_000, speedParam)) : DEFAULT_PAUSE_MS;
if (cleanMode) document.documentElement.classList.add('clean');

/** Link do replay/live com as opções de gravação (?clean, ?speed) que estiverem ligadas. */
function replayQuery(kind: 'replay' | 'live', id: string) {
  return (
    `?${kind}=${encodeURIComponent(id)}${cleanMode ? '&clean=1' : ''}${orbitOn ? '&orbit=1' : ''}` +
    `${replayPauseMs !== DEFAULT_PAUSE_MS ? `&speed=${replayPauseMs}` : ''}`
  );
}

// ---------- esconder o HUD (só o tabuleiro e os cartões dos jogadores) ----------
const HUD_KEY = 'kaitenmate:hud-hidden';
// no modo gravação fica sempre escondido (sem salvar a escolha)
let hudHidden = cleanMode || localStorage.getItem(HUD_KEY) === '1';
/** Liga/desliga o modo gravação (sem mexer na escolha salva de esconder o painel). */
function setClean(on: boolean) {
  if (cleanMode === on) return;
  cleanMode = on;
  document.documentElement.classList.toggle('clean', on);
  hudHidden = on || localStorage.getItem(HUD_KEY) === '1';
  document.documentElement.classList.toggle('hud-hidden', hudHidden);
  if (replaying) history.replaceState(null, '', replayQuery(liveNow(replaying) ? 'live' : 'replay', replaying.game.id));
  renderChrome();
  updateInsets();
  render();
}
function setHud(hidden: boolean) {
  if (cleanMode) return;
  hudHidden = hidden;
  if (hidden) localStorage.setItem(HUD_KEY, '1');
  else localStorage.removeItem(HUD_KEY);
  document.documentElement.classList.toggle('hud-hidden', hidden);
  renderChrome();
  updateInsets();
}
$('btn-hud').addEventListener('click', () => {
  setHud(!hudHidden);
  track('hud_alternado', { escondido: hudHidden });
});
document.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'h' || e.metaKey || e.ctrlKey || e.altKey) return;
  const el = e.target as HTMLElement;
  if (el.closest('input, textarea, select, [contenteditable]')) return;
  if (!matchMedia('(min-width: 901px)').matches) return;
  setHud(!hudHidden);
});
$('btn-again').addEventListener('click', () => {
  track('jogar_de_novo_clicado', { modo: gameMode() });
  if (mode === 'ai') startLocalGame();
  else if (rankedSeats) {
    leaveRoom();
    playRanked();
  } else {
    net.send({ t: 'rematch' });
    const b = $('btn-again');
    b.textContent = t().waitingRematch;
    b.setAttribute('disabled', '');
  }
});
$('btn-copy-replay').addEventListener('click', async () => {
  if (!lastSavedId) return;
  track('link_replay_copiado');
  const url = `${SITE}/?replay=${encodeURIComponent(lastSavedId)}`;
  const b = $('btn-copy-replay');
  try {
    await navigator.clipboard.writeText(url);
    b.textContent = t().linkCopied;
  } catch {
    b.textContent = url;
  }
  setTimeout(() => (b.textContent = t().copyReplayLink), 2000);
});
$('btn-level').addEventListener('click', () => {
  track('mudar_dificuldade_clicado');
  hideModal();
  if (hudHidden) setHud(false);
  $('newgame-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
});
$('btn-view-board').addEventListener('click', () => {
  track('ver_tabuleiro_clicado');
  hideModal();
});
// depois de fechar o modal, o cartão da partida traz de volta o resultado
$('game-meta').addEventListener('click', () => {
  if (!state.winner || replaying) return;
  $('modal').classList.remove('hidden');
  fillResult();
});
$('btn-create').addEventListener('click', () => {
  setOnlineError('');
  net.send({ t: 'create', v: VERSION, session: session ?? undefined });
  track('sala_criada');
});
$('btn-create-chess').addEventListener('click', () => {
  setOnlineError('');
  net.send({ t: 'create', v: VERSION, session: session ?? undefined, chess: true });
  track('sala_criada', { estilo: 'chess' });
});
$('btn-join').addEventListener('click', joinFromInput);
$<HTMLInputElement>('input-code').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') joinFromInput();
});
$('btn-copy').addEventListener('click', async () => {
  track('link_sala_copiado');
  const url = `${SITE}/?room=${roomCode}`;
  try {
    await navigator.clipboard.writeText(url);
    $('btn-copy').textContent = t().linkCopied;
  } catch {
    $('btn-copy').textContent = url;
  }
  setTimeout(() => ($('btn-copy').textContent = t().copyLink), 2000);
});
for (const id of ['btn-leave', 'btn-modal-leave']) {
  $(id).addEventListener('click', () => {
    // sair de uma ranqueada em andamento é desistir
    if (rankedSeats && onlinePhase === 'playing' && !state.winner && !confirm(t().forfeitConfirm)) return;
    leaveRoom();
  });
}
$('btn-camera').addEventListener('click', () => board.resetCamera());

// o tabuleiro é enquadrado no espaço que a interface deixa livre
/** Largura da coluna dos cartões dos jogadores no desktop, se não der para medir (cartão de até 360px + margem). */
const CARDS_W = 384;
/** Folga entre o tabuleiro e a interface dos lados (cartões à esquerda, painel à direita). */
const SIDE_GAP = 16;
// visão 2D (de cima, peças deitadas): sempre no celular; no computador é uma escolha que fica salva
const VIEW_2D_KEY = 'kaitenmate:2d';
let view2d = localStorage.getItem(VIEW_2D_KEY) === '1';
function renderView2d() {
  $('btn-2d').classList.toggle('active', view2d);
  $('btn-2d').setAttribute('aria-pressed', String(view2d));
}
function updateInsets() {
  const desktop = matchMedia('(min-width: 901px)').matches;
  const side = document.querySelector<HTMLElement>('.side')!;
  board.setFlat(!desktop || view2d); // no celular e na visão 2D: de cima, peças deitadas, sem girar
  // no desktop os cartões ficam à esquerda, em coluna (topo e base). Em 2D, só o tabuleiro: em cima só a barra
  // do topo e embaixo uma folga (o 3D, em perspectiva, guarda mais espaço para a mesa em volta)
  if (desktop) {
    // mede as bordas de verdade (os cartões encolhem em telas menores e o painel tem margem)
    const stage = $('stage').getBoundingClientRect();
    const opp = $('card-opp').getBoundingClientRect();
    const me = $('card-me').getBoundingClientRect();
    const panel = side.getBoundingClientRect();
    const right = panel.width && panel.left < stage.right ? stage.right - panel.left + SIDE_GAP : side.offsetWidth;
    if (view2d) {
      // 2D: o tabuleiro ocupa a altura toda, então fica entre os cartões (à esquerda) e o painel
      const cards = Math.max(opp.right, me.right);
      const left = cards > stage.left ? cards - stage.left + SIDE_GAP : CARDS_W;
      return board.setInsets({ top: 84, bottom: 28, left, right });
    }
    // 3D: os cartões ficam só nos cantos de cima e de baixo, então o tabuleiro usa a largura toda até o painel
    // e, na altura, fica entre os cartões (pelo menos a folga da barra do topo e da mesa embaixo)
    const top = Math.max(150, opp.height ? opp.bottom - stage.top : 0);
    const bottom = Math.max(100, me.height ? stage.bottom - me.top : 0);
    return board.setInsets({ top, bottom, left: SIDE_GAP, right });
  }
  // no celular os cartões dos jogadores ficam por cima do palco: enquadra o tabuleiro entre eles
  const stage = $('stage').getBoundingClientRect();
  const top = $('card-opp').getBoundingClientRect().bottom - stage.top + 6;
  const bottom = stage.bottom - $('card-me').getBoundingClientRect().top + 6;
  board.setInsets({ top: Math.max(0, top), left: 0, right: 0, bottom: Math.max(0, bottom) });
}
$('btn-2d').addEventListener('click', () => {
  view2d = !view2d;
  if (view2d) localStorage.setItem(VIEW_2D_KEY, '1');
  else localStorage.removeItem(VIEW_2D_KEY);
  track('visao_2d_alternada', { ativa: view2d });
  renderView2d();
  updateInsets();
});
window.addEventListener('resize', updateInsets);
// no celular o enquadramento depende da altura dos cartões, que muda depois de abrir (fontes chegando, nome em
// duas linhas, fila aparecendo): mede de novo sempre que o palco ou um cartão muda de tamanho
{
  let queued = false;
  const again = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => ((queued = false), updateInsets()));
  };
  const watch = new ResizeObserver(again);
  for (const id of ['stage', 'card-opp', 'card-me']) watch.observe($(id));
  watch.observe(document.querySelector<HTMLElement>('.side')!);
  document.fonts?.ready.then(again);
}
renderView2d();
updateInsets();
document.documentElement.classList.toggle('hud-hidden', hudHidden);

// ---------- render ----------

function renderChrome() {
  document.querySelectorAll<HTMLButtonElement>('#difficulty .pill').forEach((b) => {
    b.classList.toggle('active', b.dataset.d === difficulty);
  });
  document.querySelectorAll<HTMLButtonElement>('#mode .tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.m === mode);
  });
  document.querySelectorAll<HTMLButtonElement>('#style .pill').forEach((b) => {
    b.classList.toggle('active', b.dataset.s === robotStyle);
  });
  $('style-hint').textContent = robotStyle === 'chess' ? t().styleChessHint : robotStyle === 'competitive' ? t().styleCompetitiveHint : t().styleRandomHint;
  {
    // resumo da partida em andamento (o card "Novo jogo" mostra o que vale para a próxima)
    const tr = t();
    const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
    const st = styleName(styleOf(state));
    const meta = $('game-meta');
    const finished = !!state.winner && !replaying;
    meta.textContent = finished
      ? tr.viewResult
      : mode === 'ai' && !replaying
        ? `${cap(tr.levels[gameLevel])} · ${st}${robotLog?.rated ? ` · ${tr.ratedTag}` : ''}`
        : st;
    meta.classList.toggle('link', finished);
  }
  $('btn-music').setAttribute('aria-checked', String(audio.musicOn));
  $('btn-sfx').setAttribute('aria-checked', String(audio.sfxOn));
  document.querySelectorAll<HTMLButtonElement>('#theme .pill').forEach((b) => {
    b.classList.toggle('active', b.dataset.t === themePref);
  });
  $('btn-hud').innerHTML = hudHidden ? ICON.eye : ICON.eyeOff;
  $('btn-hud').title = hudHidden ? t().showHud : t().hideHud;

  const online = mode === 'online';
  $('mode').hidden = !!replaying;
  $('replay-card').hidden = !replaying;
  $('newgame-card').hidden = online || !!replaying;
  $('online-card').hidden = !online;
  renderLiveList();
  $('btn-leave').hidden = !online || onlinePhase === 'idle' || onlinePhase === 'queue';
  $('online-idle').hidden = onlinePhase !== 'idle';
  $('online-queue').hidden = onlinePhase !== 'queue';
  $('online-waiting').hidden = onlinePhase !== 'waiting';
  $('online-playing').hidden = onlinePhase !== 'playing';
  $('room-code').textContent = roomCode;
  const tr = t();
  $('playing-title').textContent = rankedSeats ? tr.rankedGame : `${tr.room} ${roomCode}`;
  $('claim').hidden = !(canClaim && opponentAway && rankedSeats && !state.winner);
  const named = profile?.username;
  $('account-label').textContent = named ?? (profile ? tr.account : tr.signIn);
  $('btn-account').classList.toggle('signed', !!profile);
  $('btn-account').title = named ?? (profile ? tr.account : tr.signIn);
  $('ranked-me').innerHTML = named
    ? `<b>${escapeHtml(named)}</b> · ${profile!.rating}`
    : escapeHtml(tr.rankedSignIn);
  $('queue-who').textContent = named ? `${named} · ${profile!.rating}` : '';
  $('online-info').textContent = reconnecting
    ? tr.reconnectingInfo
    : !opponentPresent
      ? tr.opponentLeftInfo
      : opponentAway
        ? tr.opponentAwayInfo
        : tr.youPlay(myColor === 'w');

  setAvatar('me', 'onigiri', () => onigiri('neutral', 40));
  setAvatar('opp', online ? 'maki' : 'robot', () => (online ? maki('neutral', 40) : robot('neutral', 40)));
  const opp = rankedSeats?.[opponent(myColor)];
  $('name-opp').textContent = opp ? `${opp.username} · ${opp.rating}` : online ? tr.opponent : tr.robot;
  const me = rankedSeats?.[myColor];
  $('name-me').textContent = me ? `${me.username} · ${me.rating}` : tr.you;
  if (replaying) renderReplayChrome();
  $('stat-opp-label').textContent = online ? tr.opponentPieces : tr.robotPieces;
}

function render(syncMode: SyncMode | null = null, spawned: number[] = []) {
  const s = state;
  if (syncMode) board.sync(s, syncMode, spawned);

  const danger: number[] = [];
  for (const c of ['w', 'b'] as Color[]) {
    const k = findKing(s, c);
    if (k >= 0 && isAttacked(s, k, opponent(c))) danger.push(k);
  }
  board.setHighlights({
    selected,
    targets: selected !== null ? movesFrom(s, selected) : [],
    last: s.lastMove,
    danger,
  });

  const opp = opponent(myColor);
  // no replay/live não importa o modo de fundo (online sem sala não pode apagar a vez de quem joga)
  const waitingForGame = !replaying && mode === 'online' && onlinePhase !== 'playing';
  for (const [who, c] of [['me', myColor], ['opp', opp]] as const) {
    renderQueue(who, c);
    // com que cor joga (na live e no replay é o único jeito de saber quem é quem)
    const side = $(`side-${who}`);
    side.textContent = c === 'w' ? t().sideWhite : t().sideBlack;
    side.className = `side-tag ${c}`;
    $(`card-${who}`).classList.toggle('turn', !waitingForGame && !s.winner && s.turn === c);
    $(`stat-${who}`).textContent = String(s.board.filter((p) => p?.color === c).length);
    // pratinhos: peças que este jogador capturou (o prato tem a cor de quem perdeu a peça)
    const plates = $(`plates-${who}`);
    const n = String(s.captures[c].length);
    const num = plates.querySelector('.plates-n')!;
    if (num.textContent !== n) {
      if (num.textContent !== '' && Number(n) > Number(num.textContent)) {
        plates.classList.remove('bump');
        void plates.offsetWidth;
        plates.classList.add('bump');
      }
      num.textContent = n;
    }
    plates.querySelector('.plate-icon')!.className = `plate-icon ${opponent(c)}`;
  }

  const st = $('status-opp');
  const tr = t();
  if (thinking) st.innerHTML = `<span class="dots"><span></span><span></span><span></span></span>${tr.thinking}`;
  else if (waitingForGame) st.textContent = '';
  else if (mode === 'online' && opponentAway) st.textContent = tr.disconnected;
  else st.textContent = s.turn === opp && !s.winner ? (mode === 'ai' ? tr.robotsTurn : tr.opponentsTurn) : '';
  $('status-me').textContent = !waitingForGame && s.turn === myColor && !s.winner && !busy ? tr.yourTurn : '';
  if (replaying) {
    st.textContent = $('status-me').textContent = '';
    const atEnd = !!replaying.plies && replaying.at >= replaying.plies.length;
    // acabou (rei capturado, desistência, tempo…) e a tela está no último lance: o resultado no cartão de quem
    // venceu (empate: nos dois). Live cancelada não tem resultado.
    // (no último lance, só depois da animação: a captura do rei aparece antes do resultado)
    const over = atEnd && !busy && !liveNow(replaying) && replaying.live !== 'cancelled';
    if (!over && !s.winner) {
      // de quem é a vez na posição da tela; ao vivo e no último lance: ele está pensando no próximo
      const el = $(s.turn === myColor ? 'status-me' : 'status-opp');
      if (liveNow(replaying) && atEnd) el.innerHTML = `<span class="dots"><span></span><span></span><span></span></span>${tr.thinking}`;
      else el.textContent = tr.toMove;
    } else if (over) {
      const g = replaying.game;
      const res = `${g.winner === 'draw' ? tr.results.draw : tr.results.win} · ${tr.reasons[g.reason]}`;
      for (const [who, c] of [['me', myColor], ['opp', opp]] as const) {
        if (g.winner === 'draw' || g.winner === c) $(`status-${who}`).textContent = res;
      }
    }
    renderResultBanner(over ? s : null);
  } else renderResultBanner(null);

  const cfg = s.config;
  // xadrez clássico: sem esteira e sem fila (o CSS esconde os contadores)
  document.body.classList.toggle('chess', !!cfg.chess);
  if (!cfg.chess) {
    renderEvent('conveyor', s, cfg.conveyorEvery, cfg.conveyorOffset);
    renderEvent('spawn', s, cfg.spawnEvery, cfg.spawnOffset);
  }
  $('stat-round').textContent = String(round(s) + 1);
  renderNewGame();
}

function renderQueue(who: 'me' | 'opp', c: Color) {
  const q = state.queues[c];
  const key = c + q.join('') + getLang();
  const box = $(`queue-${who}`);
  if (key === prevQueues[who] && box.childElementCount) return;
  const changed = prevQueues[who]?.[0] === c && prevQueues[who]?.endsWith(getLang());
  prevQueues[who] = key;
  // fila vazia (competitivo, as peças acabaram): nem o rótulo "próximas"
  box.innerHTML = q.length ? `<span class="queue-label">${t().next}</span>` : '';
  q.forEach((k, i) => {
    const el = document.createElement('div');
    el.className = `token ${c}${i === 0 ? ' next' : ''}${changed && i === q.length - 1 ? ' fresh' : ''}`;
    el.textContent = glyph(k);
    el.title = t().pieceNames[k];
    box.appendChild(el);
  });
}

/** Contagem em lances (não em rodadas): uma bolinha por lance, que enche a cada jogada. */
function renderEvent(kind: 'conveyor' | 'spawn', s: GameState, every: number, offset: number) {
  const total = 2 * every;
  const tr = t();
  let left: number; // 1..total
  let what: string;
  if (kind === 'conveyor') {
    // a esteira pode andar depois do lance de qualquer um (cada metade antes da vez do seu lado)
    const next = nextConveyor(s)!;
    left = next.moves;
    what = next.half === 'both' ? tr.conveyorEvent : tr.conveyorSide[next.half];
  } else {
    // peças novas chegam no fim da rodada, depois do lance das pretas
    left = 2 - (s.ply % 2) + 2 * roundsUntil(s, every, offset);
    what = tr.spawnEvent;
  }
  const box = $(`bar-${kind}`);
  if (box.childElementCount !== total) box.innerHTML = '<span class="pip"></span>'.repeat(total);
  [...box.children].forEach((pip, i) => {
    pip.classList.toggle('on', i < total - left);
    pip.classList.toggle('soon', left === 1 && i === total - 1);
  });
  let text = tr.eventIn(what, left);
  if (kind === 'spawn') {
    // competitivo: as peças acabam
    const mine = piecesLeft(s, myColor);
    const theirs = piecesLeft(s, opponent(myColor));
    if (mine !== null && theirs !== null) {
      if (!mine && !theirs) {
        text = tr.noMorePieces;
        [...box.children].forEach((pip) => pip.classList.remove('on', 'soon'));
      } else text += ` · ${tr.piecesLeft(mine, theirs)}`;
    }
  }
  $(`txt-${kind}`).textContent = text;
}

/** ms: quanto tempo fica na tela (padrão: a animação curta de sempre). */
function toast(text: string, color: 'green' | 'gold', ms?: number) {
  const t = $('toast');
  t.textContent = text;
  t.className = `toast ${color === 'gold' ? 'gold' : ''}`;
  t.style.animationDuration = ms ? `${ms}ms` : '';
  void t.offsetWidth; // reinicia a animação
  t.classList.add('show');
}

// ---------- fluxo do jogo (comum aos dois modos) ----------

function canAct() {
  if (replaying || busy || state.winner || state.turn !== myColor) return false;
  return mode === 'ai' || (onlinePhase === 'playing' && opponentPresent);
}

function onSquare(i: number) {
  if (!canAct()) return;
  if (selected !== null) {
    const options = movesFrom(state, selected).filter((m) => m.to === i);
    if (options.length > 1) {
      // xadrez: promoção, escolhe a peça
      choosePromotion(options);
      return;
    }
    if (options[0]) {
      submitMove(options[0]);
      return;
    }
  }
  const p = state.board[i];
  const next = p && p.color === myColor && selected !== i ? i : null;
  if (next !== null) audio.play('select');
  selected = next;
  render();
}

/** Xadrez: o peão chegou à última fileira; quem joga escolhe a peça (os lances diferem só em promo). */
function choosePromotion(options: Move[]) {
  const box = $('promo');
  box.innerHTML = `<div class="promo-title">${escapeHtml(t().promoteTo)}</div>`;
  for (const m of options) {
    const b = document.createElement('button');
    b.className = `token ${myColor}`;
    b.textContent = glyph(m.promo!);
    b.title = t().pieceNames[m.promo!];
    b.addEventListener('click', () => {
      box.hidden = true;
      if (canAct()) submitMove(m);
    });
    box.appendChild(b);
  }
  const cancel = document.createElement('button');
  cancel.className = 'promo-cancel';
  cancel.textContent = '×';
  cancel.addEventListener('click', () => (box.hidden = true));
  box.appendChild(cancel);
  box.hidden = false;
}

function submitMove(m: Move | null) {
  $('promo').hidden = true;
  selected = null;
  if (mode === 'ai') {
    playLocal(m);
  } else {
    busy = true; // espera o servidor confirmar
    render();
    net.send({ t: 'move', move: m });
  }
}

/** Anima um lance + efeitos de fim de rodada. Retorna false se a partida mudou no meio. */
async function animateTurn(after: GameState, steps: Step[]): Promise<boolean> {
  const token = gameToken;
  busy = true;
  selected = null;
  state = after;
  render('move');
  await sleep(520);
  if (token !== gameToken) return false;
  for (const step of steps) {
    await animateStep(step);
    if (token !== gameToken) return false;
  }
  busy = false;
  return true;
}

async function animateStep(step: Step) {
  if (step.kind === 'conveyor') {
    toast(t().toastConveyor, 'green');
    audio.play('conveyor');
    await sleep(250);
    board.pulseConveyor(step.half);
    state = step.state;
    render('conveyor');
    await sleep(700);
  } else {
    toast(t().toastSpawn, 'gold');
    audio.play('spawn');
    await sleep(250);
    state = step.state;
    render('spawn', step.spawned);
    await sleep(850);
  }
}

/** Depois de cada lance: fim de jogo, vez de quem, passar a vez se não houver lances. */
async function afterTurn() {
  saveLocal();
  if (state.winner) {
    uploadRobotGame();
    trackEnd();
    showResult();
    return;
  }
  render();
  if (state.turn === myColor) {
    if (!allMoves(state).length) {
      const token = gameToken;
      toast(t().toastNoMoves, 'gold');
      await sleep(900);
      if (token === gameToken) submitMove(null);
    }
  } else if (mode === 'ai') {
    aiTurn();
  }
}

// ---------- modo contra o robô ----------

async function playLocal(m: Move | null) {
  if (robotLog && !robotLog.moves.length) {
    track('partida_iniciada', { modo: 'robo', dificuldade: gameLevel });
    startRated();
  }
  robotLog?.moves.push(pack(m));
  const after = makeMove(state, m);
  if (await animateTurn(after, endOfTurnSteps(after))) afterTurn();
}

function aiTurn() {
  const token = gameToken;
  thinking = true;
  render();
  const started = performance.now();
  worker.onmessage = async (e: MessageEvent<{ id: number; move: Move | null }>) => {
    if (e.data.id !== token || token !== gameToken) return;
    const wait = 500 - (performance.now() - started);
    if (wait > 0) await sleep(wait);
    if (token !== gameToken) return;
    thinking = false;
    playLocal(e.data.move);
  };
  if (robotLog && !robotLog.levels.includes(gameLevel)) robotLog.levels.push(gameLevel);
  worker.postMessage({ id: token, state, difficulty: gameLevel, seed: robotLog?.seed });
}

function resetBoard(s: GameState, color: Color) {
  gameToken++;
  lastSavedId = null;
  rated = null;
  thinking = false;
  busy = false;
  selected = null;
  state = s;
  myColor = color;
  prevQueues = {};
  board.setSpectator(false);
  board.setOrbit(false);
  board.setChess(!!s.config.chess);
  board.setPerspective(color);
  board.clear();
  hideModal();
  render('reset');
}

/** A partida anterior valia nota e terminou: vai junto no robot-start, caso o salvamento dela não tenha chegado. */
let prevRated: RobotGameMsg | undefined;

function startLocalGame() {
  const seed = randomSeed();
  // sent = terminou e foi mandada (só a competitiva vale nota)
  if (robotLog?.rated && robotLog.sent) prevRated = robotSaveMsg(robotLog, 'competitive');
  gameLevel = difficulty;
  newGameOpen = false;
  robotLog = { seed, moves: [], levels: [], rules: RULES_VERSION };
  resetBoard(newGame(seed, configFor(robotStyle)), 'w');
  saveLocal();
}

/**
 * No primeiro lance de uma competitiva com conta, avisa o servidor: a partida passa a valer nota (ele responde
 * robot-rated) e abandoná-la conta como derrota. Só no lance, para trocar de partida antes dele não custar nada.
 */
function startRated() {
  if (!robotLog || !session || !profile?.username || styleOf(state) !== 'competitive' || robotLog.rules !== RULES_VERSION) return;
  net.send({ t: 'robot-start', v: VERSION, session, seed: robotLog.seed, difficulty: gameLevel, rules: RULES_VERSION, prev: prevRated });
  prevRated = undefined;
}

/** Volta para a partida de antes (robô salvo no navegador, ou o tabuleiro de enfeite do online). */
function restoreGame() {
  if (mode === 'ai') {
    const saved = loadLocal();
    if (saved) {
      robotLog = saved.log;
      gameLevel = (saved.log?.levels.at(-1) as Difficulty | undefined) ?? difficulty;
      resetBoard(saved.state, 'w');
      if (saved.state.winner) endTracked = gameToken; // já foi contada antes de recarregar
      afterTurn(); // se era a vez do robô, ele joga
    } else startLocalGame();
  } else resetBoard(newGame(), 'w');
  renderChrome();
}

// ---------- modo online ----------

function setMode(m: Mode) {
  if (m === mode) return;
  if (mode === 'online') leaveRoom();
  mode = m;
  renderChrome();
  // volta para a partida contra o robô de antes (abandonar uma que vale nota conta como derrota)
  if (m === 'ai') restoreGame();
  else {
    // tabuleiro de enfeite enquanto não começa a partida
    resetBoard(newGame(), 'w');
    setTimeout(() => $('input-code').focus(), 50);
  }
}

function joinFromInput() {
  const code = $<HTMLInputElement>('input-code').value.trim().toUpperCase();
  if (code.length !== 4) {
    setOnlineError(() => t().codeLength);
    return;
  }
  setOnlineError('');
  joinSala(code);
}

function leaveRoom() {
  trackAbandon('saiu_da_sala');
  if (onlinePhase !== 'idle') net.send({ t: 'leave' });
  if (roomCode) clearSeat(roomCode);
  reconnecting = false;
  opponentAway = false;
  rankedSeats = null;
  setCanClaim(false);
  onlinePhase = 'idle';
  roomCode = '';
  opponentPresent = false;
  gameToken++;
  busy = false;
  hideModal();
  history.replaceState(null, '', location.pathname);
  renderChrome();
  render();
}

/** Guarda como montar o texto (e não o texto), para acompanhar a troca de idioma. */
let onlineError: () => string = () => '';
function setOnlineError(msg: (() => string) | '') {
  onlineError = msg || (() => '');
  $('online-error').textContent = onlineError();
}

function onServer(msg: ServerMsg) {
  switch (msg.t) {
    case 'created':
      reconnecting = false;
      reconnectTries = 0;
      setSeat(msg.code, msg.token);
      onlinePhase = 'waiting';
      roomCode = msg.code;
      history.replaceState(null, '', `?room=${msg.code}`);
      renderChrome();
      break;
    case 'start':
      reconnecting = false;
      reconnectTries = 0;
      setSeat(msg.code, msg.token);
      onlinePhase = 'playing';
      roomCode = msg.code;
      opponentPresent = true;
      if (!msg.resumed) opponentAway = false;
      rankedSeats = msg.ranked ?? null;
      rated = null;
      wonBy = null;
      setCanClaim(false);
      if (rankedSeats && opponentAway) watchClaim();
      playback = Promise.resolve();
      history.replaceState(null, '', `?room=${msg.code}`);
      setOnlineError('');
      resetBoard(msg.state, msg.color);
      renderChrome();
      if (msg.resumed) {
        if (msg.state.winner) endTracked = gameToken; // já foi contada antes de cair
        toast(t().toastBack, 'green');
        afterTurn(); // mostra o resultado se já acabou, ou passa a vez se não houver lances
      } else {
        toast(msg.color === 'w' ? t().toastYouStart : t().toastOpponentStarts, 'green');
        track('partida_iniciada', { modo: gameMode() });
      }
      break;
    case 'turn': {
      const token = gameToken;
      playback = playback.then(async () => {
        if (token !== gameToken) return;
        if (await animateTurn(msg.after, msg.steps)) await afterTurn();
      });
      break;
    }
    case 'rematch-wait':
      rematchAsked = true;
      $('modal-sub').textContent = t().opponentWantsRematch;
      break;
    case 'outdated':
      reconnecting = false;
      showOutdated(msg.version);
      break;
    case 'opponent-away':
      opponentAway = true;
      if (rankedSeats) watchClaim();
      renderChrome();
      render();
      toast(t().toastOpponentAway, 'gold');
      break;
    case 'opponent-back':
      opponentAway = false;
      setCanClaim(false);
      renderChrome();
      render();
      toast(t().toastOpponentBack, 'green');
      break;
    case 'opponent-left':
      opponentAway = false;
      opponentPresent = false;
      renderChrome();
      render();
      toast(t().toastOpponentLeft, 'gold');
      break;
    case 'forfeit': {
      const token = gameToken;
      playback = playback.then(async () => {
        if (token !== gameToken) return;
        state = msg.state;
        wonBy = msg.reason;
        setCanClaim(false);
        await afterTurn();
      });
      break;
    }
    case 'rated': {
      const token = gameToken;
      const mine = msg.changes[myColor];
      // depois da animação do último lance (o modal de resultado já está montado)
      playback = playback.then(() => {
        if (token !== gameToken) return;
        rated = { before: mine.before, after: mine.after };
        if (profile) setProfile({ ...profile, rating: mine.after });
        if (session) net.send({ t: 'me', session }); // vitórias/derrotas atualizadas
        fillResult();
      });
      break;
    }
    case 'queued':
      onlinePhase = 'queue';
      renderChrome();
      break;
    case 'robot-rated':
      if (robotLog && robotLog.seed === msg.seed) {
        robotLog.rated = true;
        saveLocal();
        renderChrome();
      }
      break;
    case 'game-saved':
      // pode chegar antes do modal de resultado aparecer (ele abre com um atraso)
      lastSavedId = msg.id;
      $('btn-replay').hidden = false;
      $('btn-copy-replay').hidden = false;
      break;
    case 'game':
      onGame(msg);
      break;
    case 'live':
      onLive(msg);
      break;
    case 'live-list':
      liveList = msg.games;
      renderLiveList();
      break;
    case 'history':
      onHistory(msg);
      break;
    case 'login-sent':
    case 'login-ok':
    case 'profile':
    case 'logged-out':
    case 'leaderboard':
      onAccount(msg);
      break;
    case 'model-leaderboard':
      modelData = msg.top;
      renderLeaderboard();
      break;
    case 'agent-keys':
      onAgentKeys(msg);
      break;
    case 'error':
      if (msg.code === 'agent-key-limit' || (msg.code === 'need-username' && agentsOpen())) {
        $('ag-error').textContent = t().errors[msg.code];
        break;
      }
      if (ACCOUNT_ERRORS.includes(msg.code)) {
        onAccountError(msg.code);
        break;
      }
      if (msg.code === 'cannot-claim') {
        toast(t().errors['cannot-claim'], 'gold');
        break;
      }
      busy = false;
      if (msg.code === 'not-found' && roomCode) {
        // a sala acabou (expirou ou todos saíram): esquece o lugar
        clearSeat(roomCode);
        reconnecting = false;
        onlinePhase = 'idle';
        roomCode = '';
        history.replaceState(null, '', location.pathname);
        renderChrome();
      }
      setOnlineError(() => t().errors[msg.code] ?? '');
      render();
      break;
  }
}

/** A conexão caiu: tenta voltar para a mesma sala sozinho (o lugar está reservado). */
function onDisconnect() {
  // na fila: o servidor tirou a gente ao cair, entra de novo
  if (mode === 'online' && onlinePhase === 'queue') {
    setTimeout(() => onlinePhase === 'queue' && playRanked(), 1000);
    return;
  }
  if (mode !== 'online' || onlinePhase === 'idle' || !roomCode) return;
  if (reconnectTries >= 8) {
    reconnecting = false;
    onlinePhase = 'idle';
    opponentPresent = false;
    setOnlineError(() => t().reconnectFailed);
    renderChrome();
    render();
    return;
  }
  if (!reconnecting) toast(t().toastReconnecting, 'gold');
  reconnecting = true;
  renderChrome();
  const code = roomCode;
  const delay = Math.min(15000, 500 * 2 ** reconnectTries++);
  setTimeout(() => {
    if (reconnecting && roomCode === code) joinSala(code);
  }, delay);
}

// ---------- conta, fila ranqueada e ranking ----------

type AccStep = 'email' | 'code' | 'name' | 'profile';
let accStep: AccStep = 'email';
let loginEmail = '';
let accError: ErrorCode | null = null;
/** Clicou em "Jogar ranqueada" sem conta/username: entra na fila assim que terminar. */
let pendingQueue = false;
let lbData: { top: LeaderRow[]; me: LeaderRow | null } | null = null;

const ACCOUNT_ERRORS: ErrorCode[] = [
  'bad-email', 'wait-to-resend', 'email-failed', 'bad-code', 'code-expired', 'too-many-attempts', 'login-limit',
  'name-invalid', 'name-taken', 'login-required', 'need-username',
];

function setProfile(p: Profile | null) {
  if (profile && !p) forgetFeedbackChat();
  profile = p;
  syncFeedbackEmail();
  store.set(PROFILE_KEY, p ? JSON.stringify(p) : null);
  renderChrome();
  if (!$('account').classList.contains('hidden')) renderAccount();
  if (agentsOpen()) {
    if (p && session && !agentKeys) net.send({ t: 'agent-keys', session });
    renderAgents();
  }
}

function setSession(s: string | null) {
  session = s;
  store.set(SESSION_KEY, s);
}

const accountOpen = () => !$('account').classList.contains('hidden');

function openAccount() {
  accStep = !profile ? (accStep === 'code' && loginEmail ? 'code' : 'email') : profile.username ? 'profile' : 'name';
  accError = null;
  renderAccount();
  $('account').classList.remove('hidden');
  const focus = { email: 'in-email', code: 'in-code', name: 'in-name', profile: '' }[accStep];
  if (focus) setTimeout(() => $(focus).focus(), 50);
}

function closeAccount() {
  $('account').classList.add('hidden');
  pendingQueue = false;
}

function renderAccount() {
  const tr = t();
  for (const step of ['email', 'code', 'name', 'profile'] as AccStep[]) $(`acc-${step}`).hidden = step !== accStep;
  $('account-art').innerHTML = onigiri(accStep === 'profile' ? 'happy' : 'neutral', 72);
  $('code-intro').innerHTML = tr.codeIntro(escapeHtml(loginEmail));
  $('acc-error').textContent = accError ? tr.errors[accError] : '';
  if (profile) {
    $('prof-name').textContent = profile.username ?? '';
    $('prof-rating').textContent = String(profile.rating);
    $('prof-stats').textContent = tr.record(profile.wins, profile.losses, profile.draws);
    $('prof-email').textContent = profile.email;
  }
}

function onAccountError(code: ErrorCode) {
  // pediu ranqueada sem conta ou sem username: abre o login no passo certo
  if (code === 'login-required') {
    setSession(null);
    setProfile(null);
  }
  if (code === 'login-required' || code === 'need-username') {
    if (onlinePhase === 'queue') onlinePhase = 'idle';
    pendingQueue = true;
    renderChrome();
    openAccount();
    return;
  }
  accError = code;
  if (!accountOpen()) openAccount();
  else renderAccount();
}

function welcome() {
  hideAccount();
  if (profile?.username) toast(t().welcome(profile.username), 'green');
  if (pendingQueue) {
    pendingQueue = false;
    if (mode !== 'online') setMode('online');
    playRanked();
  }
}
const hideAccount = () => $('account').classList.add('hidden');

function onAccount(msg: Extract<ServerMsg, { t: 'login-sent' | 'login-ok' | 'profile' | 'logged-out' | 'leaderboard' }>) {
  switch (msg.t) {
    case 'login-sent': {
      const again = accStep === 'code' && loginEmail === msg.email;
      loginEmail = msg.email;
      accStep = 'code';
      accError = null;
      const code = $<HTMLInputElement>('in-code');
      code.value = msg.devCode ?? ''; // servidor local de desenvolvimento: já vem preenchido
      renderAccount();
      if (again) toast(t().codeResent, 'green');
      track(again ? 'codigo_login_reenviado' : 'codigo_login_enviado');
      setTimeout(() => code.focus(), 50);
      break;
    }
    case 'login-ok':
      track('login_concluido', { conta_nova: !msg.profile.username });
      setSession(msg.session);
      setProfile(msg.profile);
      if (msg.profile.username) welcome();
      else {
        accStep = 'name';
        accError = null;
        renderAccount();
        setTimeout(() => $('in-name').focus(), 50);
      }
      break;
    case 'profile': {
      const claimed = !profile?.username && !!msg.profile.username;
      setProfile(msg.profile);
      if (claimed) track('cadastro_concluido');
      if (claimed && accountOpen() && accStep === 'name') welcome();
      break;
    }
    case 'logged-out': {
      const was = !!profile;
      setSession(null);
      setProfile(null);
      accStep = 'email';
      if (accountOpen()) renderAccount();
      if (was) toast(t().signedOut, 'gold');
      break;
    }
    case 'leaderboard':
      lbData = { top: msg.top, me: msg.me };
      renderLeaderboard();
      break;
  }
}

$('btn-account').addEventListener('click', openAccount);
$('btn-account-close').addEventListener('click', closeAccount);
$('acc-email').addEventListener('submit', (e) => {
  e.preventDefault();
  accError = null;
  renderAccount();
  net.send({ t: 'login-start', email: $<HTMLInputElement>('in-email').value, lang: getLang() });
});
$('acc-code').addEventListener('submit', (e) => {
  e.preventDefault();
  net.send({ t: 'login-verify', email: loginEmail, code: $<HTMLInputElement>('in-code').value });
});
$('btn-other-email').addEventListener('click', () => {
  accStep = 'email';
  accError = null;
  renderAccount();
  $('in-email').focus();
});
$('btn-resend').addEventListener('click', () => net.send({ t: 'login-start', email: loginEmail, lang: getLang() }));
$('acc-name').addEventListener('submit', (e) => {
  e.preventDefault();
  if (session) net.send({ t: 'claim-username', session, username: $<HTMLInputElement>('in-name').value.trim() });
});
$('btn-signout').addEventListener('click', () => {
  if (session) net.send({ t: 'logout', session });
  track('logout');
  closeAccount();
});
$('btn-prof-games').addEventListener('click', () => {
  closeAccount();
  openHistory(null);
});
$('btn-prof-lb').addEventListener('click', () => {
  closeAccount();
  openLeaderboard();
});
$('btn-prof-agents').addEventListener('click', () => {
  closeAccount();
  openAgents();
});

// ---- agentes de IA (chaves para a API/MCP) ----

const AGENT_API = import.meta.env.DEV ? 'http://localhost:8787' : 'https://api.kaitenmate.com';
// porta de entrada dos agentes (llms.txt, gerado no build a partir de server/agent-guide.ts)
const AGENT_GUIDE_URL = `${SITE}/llms.txt`;
const agentPrompt = () => t().agentPrompt(AGENT_GUIDE_URL, newAgentKey);
let agentKeys: AgentKeyInfo[] | null = null;
/** Chave recém-criada (só aparece uma vez). */
let newAgentKey: string | null = null;
const agentsOpen = () => !$('agents').classList.contains('hidden');

function openAgents() {
  track('agentes_aberto');
  newAgentKey = null;
  agentKeys = null;
  $('ag-error').textContent = '';
  $('agents').classList.remove('hidden');
  if (session && profile) net.send({ t: 'agent-keys', session });
  renderAgents();
}
function closeAgents() {
  newAgentKey = null; // não fica guardada na tela
  $('agents').classList.add('hidden');
}

function onAgentKeys(msg: Extract<ServerMsg, { t: 'agent-keys' }>) {
  agentKeys = msg.keys;
  if (msg.created) newAgentKey = msg.created;
  $('ag-error').textContent = '';
  renderAgents();
}

function renderAgents() {
  const tr = t();
  const key = newAgentKey ?? 'km_...';
  $('ag-mcp').textContent = `${AGENT_API}/mcp\nAuthorization: Bearer ${key}`;
  $('ag-cc').textContent = `claude mcp add --transport http kaitenmate ${AGENT_API}/mcp --header "Authorization: Bearer ${key}"`;
  $('ag-prompt').textContent = agentPrompt();
  $('ag-guide').innerHTML = `${escapeHtml(tr.agentsGuide)} <a href="${AGENT_GUIDE_URL}" target="_blank" rel="noopener">${AGENT_GUIDE_URL.replace(/^https?:\/\//, '')}</a>`;
  const signed = !!(session && profile?.username);
  $('ag-signed-out').hidden = signed;
  $('ag-signed-in').hidden = !signed;
  $('ag-new').hidden = !newAgentKey;
  $('ag-secret').textContent = newAgentKey ?? '';
  if (!signed) return;
  $('ag-keys').innerHTML = !agentKeys
    ? `<li class="ag-empty">${tr.loading}</li>`
    : agentKeys.length
      ? agentKeys
          .map(
            (k) =>
              `<li><span class="ag-key-main"><b>${escapeHtml(k.label)}</b><small>${escapeHtml(k.prefix)} · ${fmtDate(k.createdAt)} · ` +
              `${k.lastUsedAt ? escapeHtml(tr.keyUsed(fmtDate(k.lastUsedAt))) : tr.keyNeverUsed}</small></span>` +
              `<button class="link-btn" data-revoke="${escapeHtml(k.id)}">${tr.revokeKey}</button></li>`,
          )
          .join('')
      : `<li class="ag-empty">${tr.noKeys}</li>`;
}

$('btn-ag-close').addEventListener('click', closeAgents);
$('agents').addEventListener('click', (e) => e.target === e.currentTarget && closeAgents());
$('btn-ag-signin').addEventListener('click', () => {
  closeAgents();
  openAccount();
});
$('ag-create').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!session) return;
  net.send({ t: 'agent-key-create', session, label: $<HTMLInputElement>('in-ag-label').value });
  $<HTMLInputElement>('in-ag-label').value = '';
});
$('ag-keys').addEventListener('click', (e) => {
  const id = (e.target as HTMLElement).closest<HTMLElement>('[data-revoke]')?.dataset.revoke;
  if (!id || !session || !confirm(t().revokeConfirm)) return;
  net.send({ t: 'agent-key-revoke', session, id });
});
$('btn-ag-prompt').addEventListener('click', async () => {
  track('agentes_prompt_copiado');
  try {
    await navigator.clipboard.writeText(agentPrompt());
    toast(t().promptCopied, 'green');
  } catch {
    // sem permissão: o prompt está na tela para copiar à mão
  }
});
$('btn-ag-copy').addEventListener('click', async () => {
  if (!newAgentKey) return;
  try {
    await navigator.clipboard.writeText(newAgentKey);
    toast(t().keyCopied, 'green');
  } catch {
    // sem permissão: a chave está na tela para copiar à mão
  }
});

// ---- fila ----

function playRanked() {
  if (!session || !profile?.username) {
    track('ranqueada_pediu_conta');
    pendingQueue = true;
    openAccount();
    return;
  }
  setOnlineError('');
  onlinePhase = 'queue';
  renderChrome();
  net.send({ t: 'queue', session, v: VERSION });
  track('fila_ranqueada_entrou');
}

$('btn-queue').addEventListener('click', playRanked);
$('btn-unqueue').addEventListener('click', () => {
  net.send({ t: 'unqueue' });
  track('fila_ranqueada_saiu');
  onlinePhase = 'idle';
  renderChrome();
});

// ---- pegar a vitória quando o oponente some numa ranqueada ----

function setCanClaim(v: boolean) {
  clearTimeout(claimTimer);
  canClaim = v;
  renderChrome();
}
function watchClaim() {
  clearTimeout(claimTimer);
  // um segundinho a mais que o servidor, para não chegar antes da hora
  claimTimer = window.setTimeout(() => setCanClaim(true), CLAIM_AFTER_MS + 1000);
}
$('btn-claim').addEventListener('click', () => net.send({ t: 'claim-win' }));

// ---- ranking ----

let lbBoard: 'people' | 'models' = 'people';
let modelData: ModelRow[] | null = null;

function openLeaderboard(board: 'people' | 'models' = 'people') {
  track('ranking_aberto', { lista: board === 'models' ? 'modelos' : 'pessoas' });
  lbBoard = board;
  lbData = null;
  modelData = null;
  renderLeaderboard();
  $('leaderboard').classList.remove('hidden');
  net.send(board === 'models' ? { t: 'model-leaderboard' } : { t: 'leaderboard', session: session ?? undefined });
}
document.querySelectorAll<HTMLButtonElement>('#lb-tabs .tab').forEach((b) => {
  b.addEventListener('click', () => b.dataset.b !== lbBoard && openLeaderboard(b.dataset.b as 'people' | 'models'));
});
$('btn-lb-agents').addEventListener('click', () => {
  closeLeaderboard();
  openAgents();
});
const closeLeaderboard = () => $('leaderboard').classList.add('hidden');

function renderLeaderboard() {
  const tr = t();
  document.querySelectorAll<HTMLButtonElement>('#lb-tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.b === lbBoard));
  $('lb-models-foot').hidden = lbBoard !== 'models';
  $('lb-people-note').hidden = lbBoard !== 'people';
  $('lb-people-note').textContent = tr.lbPeopleNote(ROBOT_RATING.easy, ROBOT_RATING.medium, ROBOT_RATING.hard);
  if (lbBoard === 'models') {
    $('lb-me').innerHTML = '';
    $('lb-models-note').textContent = tr.lbModelsNote(ROBOT_RATING.easy, ROBOT_RATING.medium, ROBOT_RATING.hard);
    $('lb-list').innerHTML = !modelData
      ? `<li class="lb-empty">${tr.loading}</li>`
      : modelData.length
        ? modelData
            .map(
              (m) =>
                `<li class="lb-model"><span class="lb-rank">${m.rank}</span><span class="lb-name">${escapeHtml(m.model)}` +
                `<small>${escapeHtml(tr.invalidPerGame(m.illegalPerGame))}</small></span>` +
                `<span class="lb-rec">${m.wins}–${m.losses}${m.draws ? `–${m.draws}` : ''}</span><span class="lb-rating">${m.rating}</span></li>`,
            )
            .join('')
        : `<li class="lb-empty">${tr.lbModelsEmpty}</li>`;
    return;
  }
  const row = (r: LeaderRow, me = false) =>
    `<li class="${me ? 'me' : ''}" data-user="${escapeHtml(r.username)}"><span class="lb-rank">${r.rank}</span><span class="lb-name">${escapeHtml(r.username)}</span>` +
    `<span class="lb-rec">${r.wins}–${r.losses}${r.draws ? `–${r.draws}` : ''}</span><span class="lb-rating">${r.rating}</span></li>`;
  if (!lbData) {
    $('lb-list').innerHTML = `<li class="lb-empty">${tr.loading}</li>`;
    $('lb-me').innerHTML = '';
    return;
  }
  const mine = profile?.username;
  $('lb-list').innerHTML = lbData.top.length
    ? lbData.top.map((r) => row(r, r.username === mine)).join('')
    : `<li class="lb-empty">${tr.leaderboardEmpty}</li>`;
  // eu fora do top: aparece embaixo
  const me = lbData.me;
  $('lb-me').innerHTML = me && !lbData.top.some((r) => r.username === me.username) ? `<ol class="lb-list">${row(me, true)}</ol>` : '';
}

$('btn-leaderboard').addEventListener('click', () => openLeaderboard());
$('btn-lb-close').addEventListener('click', closeLeaderboard);
$('leaderboard').addEventListener('click', (e) => e.target === e.currentTarget && closeLeaderboard());
$('account').addEventListener('click', (e) => e.target === e.currentTarget && closeAccount());

// ---------- histórico e replay ----------

const fmtDate = (at: number) => {
  const d = new Date(at);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(t().locale, { day: 'numeric', month: 'short', year: sameYear ? undefined : 'numeric' });
};
const playerName = (p: PlayerInfo) => {
  const tr = t();
  if (p.model) return p.username ? `${p.model} (${p.username})` : p.model;
  return p.username ?? (p.robot ? `${tr.robot} · ${tr.levels[p.robot]}` : tr.guest);
};
const withRating = (p: PlayerInfo) => (p.rating ? `${playerName(p)} · ${p.rating}` : playerName(p));

// ---- lista de partidas ----

let histData: { username: string | null; mine: boolean; games: GameSummary[]; next: string | null; loading: boolean } | null = null;

function openHistory(username: string | null) {
  track('historico_aberto', { proprio: username === null });
  histData = { username, mine: !username, games: [], next: null, loading: true };
  renderHistory();
  $('history').classList.remove('hidden');
  requestHistory();
}
const closeHistory = () => $('history').classList.add('hidden');

function requestHistory(before?: string) {
  if (!histData) return;
  histData.loading = true;
  net.send(
    histData.mine
      ? { t: 'history', session: session ?? undefined, before }
      : { t: 'history', username: histData.username!, before },
  );
}

function onHistory(msg: Extract<ServerMsg, { t: 'history' }>) {
  const h = histData;
  if (!h) return;
  // resposta de outra lista (abriu outro jogador no meio)
  if (!h.mine && msg.username && msg.username.toLowerCase() !== h.username?.toLowerCase()) return;
  if (msg.username) h.username = msg.username;
  h.games.push(...msg.games);
  h.next = msg.next;
  h.loading = false;
  renderHistory();
}

function renderHistory() {
  const h = histData;
  if (!h) return;
  const tr = t();
  $('hist-title').textContent = h.mine ? tr.myGames : tr.gamesOf(h.username ?? '');
  const rows = h.games.map((g) => {
    const res = g.winner === 'draw' ? 'draw' : g.winner === g.color ? 'win' : 'loss';
    const delta = g.delta === undefined ? '' : `<span class="hist-delta ${g.delta >= 0 ? 'up' : 'down'}">${g.delta >= 0 ? '+' : ''}${g.delta}</span>`;
    return `<li><button class="hist-row" data-id="${escapeHtml(g.id)}">
      <span class="hist-res ${res}">${tr.results[res]}</span>
      <span class="hist-main"><b>${escapeHtml(withRating(g.opponent))}</b><small>${tr.kinds[g.kind]} · ${tr.reasons[g.reason]} · ${fmtDate(g.endedAt)}</small></span>
      ${delta}</button></li>`;
  });
  $('hist-list').innerHTML = rows.length
    ? rows.join('')
    : `<li class="hist-empty">${h.loading ? tr.loading : tr.noGames}</li>`;
  $('hist-more').hidden = !h.next || h.loading;
}

$('btn-hist-close').addEventListener('click', closeHistory);
$('history').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) return closeHistory();
  const row = (e.target as HTMLElement).closest<HTMLElement>('[data-id]');
  if (row) {
    closeHistory();
    openReplay(row.dataset.id!);
  }
});
$('hist-more').addEventListener('click', () => histData?.next && requestHistory(histData.next));
// ranking: clicar num jogador abre as partidas dele
$('leaderboard').addEventListener('click', (e) => {
  const row = (e.target as HTMLElement).closest<HTMLElement>('[data-user]');
  if (!row) return;
  closeLeaderboard();
  openHistory(row.dataset.user!);
});

// ---- replay ----

interface ReplayView {
  game: SavedGame;
  /** null = regras antigas (não dá para refazer). */
  plies: Ply[] | null;
  start: GameState | null;
  /** Quantos lances já foram mostrados (0 = posição inicial). */
  at: number;
  playing: boolean;
  /** Partida de agente assistida ao vivo (status dela); ausente = replay comum. */
  live?: LiveGame['status'];
}
let replaying: ReplayView | null = null;

/**
 * Linha do tempo do replay tocado desde o início (para legendar o vídeo gravado): quando cada lance começou a
 * animar, em ms desde o play. Some se a pessoa pular de lance no meio. Tecla T no modo gravação baixa o JSON.
 */
let timeline: { id: string; startedAt: number; plies: { ply: number; t: number }[]; endT?: number } | null = null;
let pendingReplay: string | null = null;

function openReplay(id: string) {
  pendingReplay = id;
  net.send({ t: 'game', id });
}

// ---- ao vivo (partida de agente de IA acontecendo) ----
// O navegador pergunta pela partida a cada LIVE_POLL_MS e anima os lances novos, se estiver acompanhando o fim.

const LIVE_POLL_MS = 2000;
/** Sem resposta (conexão caiu?): pergunta de novo depois disso. */
const LIVE_RETRY_MS = 8000;
let liveWatch: { id: string; timer: number | null } | null = null;
const liveNow = (rp: ReplayView | null) => rp?.live === 'waiting' || rp?.live === 'playing';

function openLive(id: string) {
  stopLive();
  liveWatch = { id, timer: null };
  pollLive(0);
}

function stopLive() {
  if (liveWatch?.timer) clearTimeout(liveWatch.timer);
  liveWatch = null;
}

/** Próxima pergunta ao servidor. Aba escondida: só espera (volta a perguntar quando aparecer). */
function pollLive(delay = LIVE_POLL_MS) {
  const lw = liveWatch;
  if (!lw) return;
  if (lw.timer) clearTimeout(lw.timer);
  lw.timer = window.setTimeout(() => {
    if (liveWatch !== lw) return;
    if (document.hidden) return pollLive();
    net.send({ t: 'watch', id: lw.id });
    pollLive(LIVE_RETRY_MS);
  }, delay);
}

/** A partida ao vivo no formato do replay (o lugar vazio aparece como "esperando"). */
function liveToSaved(l: LiveGame): SavedGame {
  const seat = (c: Color): PlayerInfo => l.players[c] ?? { username: t().liveWaitingSeat };
  return {
    id: l.id,
    kind: 'agent',
    rules: l.rules,
    version: '',
    seed: l.seed,
    config: l.config,
    moves: l.moves,
    players: { w: seat('w'), b: seat('b') },
    winner: l.winner ?? 'draw',
    reason: l.reason ?? 'draw',
    endedAt: l.updatedAt,
    ...(l.comments ? { comments: l.comments } : {}),
  };
}

function onLive(msg: Extract<ServerMsg, { t: 'live' }>) {
  const lw = liveWatch;
  if (!lw || msg.id !== lw.id) return;
  const l = msg.live;
  const rp = replaying;
  const showing = rp?.live !== undefined && rp.game.id === lw.id;
  if (!l) {
    stopLive();
    if (!showing) {
      toast(t().replayNotFound, 'gold');
      history.replaceState(null, '', location.pathname);
    }
    return;
  }
  if (!showing) {
    startReplay(liveToSaved(l), l.status);
    track('live_aberta', { status: l.status, lances: l.moves.length });
    // ao vivo: começa na posição de agora
    if (replaying?.plies) replayGoto(replaying.plies.length);
  } else updateLive(rp!, l);
  if (l.status === 'waiting' || l.status === 'playing') pollLive();
  else stopLive(); // acabou: a página fica como replay
}

function updateLive(rp: ReplayView, l: LiveGame) {
  const wasLive = liveNow(rp);
  const shown = rp.plies?.length ?? 0;
  // quem está no último lance acompanha os próximos; quem voltou para olhar algo fica onde está
  const following = rp.at >= shown;
  rp.game = liveToSaved(l);
  rp.live = l.status;
  if (l.moves.length !== shown && replayable(l.rules)) {
    const r = replay(l.seed, l.config, l.moves);
    if (r) {
      rp.plies = r.plies;
      rp.start = r.start;
    }
  }
  if (wasLive && !liveNow(rp)) {
    history.replaceState(null, '', replayQuery('replay', l.replayId ?? l.id));
    track('live_terminou', { status: l.status, lances: l.moves.length });
  }
  renderChrome();
  renderReplay();
  if (following && !rp.playing && rp.plies && rp.at < rp.plies.length) followLive(rp);
}

/** Anima os lances que chegaram, um depois do outro (o loop pega também os que chegarem no meio). */
async function followLive(rp: ReplayView) {
  rp.playing = true;
  renderReplay();
  while (replaying === rp && rp.playing && rp.plies && rp.at < rp.plies.length) {
    if (!(await replayForward())) break;
    await sleep(replayPauseMs);
  }
  if (replaying === rp) {
    rp.playing = false;
    renderReplay();
  }
}

// ---- lista "Ao vivo agora" (partidas de agentes acontecendo) ----

const LIVE_LIST_MS = 30_000;
/** Quantas linhas aparecem no cartão (o servidor manda até 10). */
const LIVE_LIST_ROWS = 4;
let liveList: LiveSummary[] = [];

/** Aba escondida não pergunta; volta a perguntar quando aparece. */
function requestLiveList() {
  if (!document.hidden) net.send({ t: 'live-list' });
}

function renderLiveList() {
  const tr = t();
  // jogando online contra alguém ou já assistindo uma live: nada de distração
  $('live-card').hidden = !liveList.length || (mode === 'online' && onlinePhase === 'playing') || replaying?.live !== undefined;
  const watching = replaying?.live !== undefined ? replaying.game.id : null;
  $('live-list').innerHTML = liveList
    .slice(0, LIVE_LIST_ROWS)
    .map(
      (g) =>
        `<li><button class="live-row${g.id === watching ? ' active' : ''}" data-live="${escapeHtml(g.id)}">` +
        `<span class="live-vs"><b>${escapeHtml(playerName(g.players.w))}</b> <span>vs</span> <b>${escapeHtml(playerName(g.players.b))}</b></span>` +
        `<span class="live-meta">${escapeHtml(tr.liveRowMeta(g.ply, g.rated))}</span>` +
        `<span class="live-go">${g.id === watching ? tr.liveBadge : tr.liveWatch}</span>` +
        `</button></li>`,
    )
    .join('');
}

$('live-list').addEventListener('click', (e) => {
  const row = (e.target as HTMLElement).closest<HTMLElement>('[data-live]');
  if (!row || row.classList.contains('active')) return;
  track('live_aberta_da_lista');
  openLive(row.dataset.live!);
});
setInterval(requestLiveList, LIVE_LIST_MS);
document.addEventListener('visibilitychange', requestLiveList);

function onGame(msg: Extract<ServerMsg, { t: 'game' }>) {
  if (msg.id !== pendingReplay) return;
  pendingReplay = null;
  if (msg.game) startReplay(msg.game);
  else {
    toast(t().replayNotFound, 'gold');
    if (!replaying) history.replaceState(null, '', location.pathname);
  }
}

/** live: status da partida de agente assistida ao vivo (ausente = replay comum). */
function startReplay(game: SavedGame, live?: LiveGame['status']) {
  if (!live) stopLive();
  if (mode === 'online' && onlinePhase !== 'idle') leaveRoom();
  for (const id of ['history', 'leaderboard', 'account', 'agents', 'rules', 'news']) $(id).classList.add('hidden');
  const r = replayable(game.rules) ? replay(game.seed, game.config, game.moves) : null;
  // eu joguei essa partida (ou é do meu agente)? então vejo do meu lado
  const mine = (['w', 'b'] as Color[]).find((c) => profile?.username && game.players[c].username === profile.username);
  replaying = { game, plies: r?.plies ?? null, start: r?.start ?? null, at: 0, playing: false, ...(live ? { live } : {}) };
  if (!live) track('replay_aberto', { propria: !!mine, regras_antigas: !r });
  resetBoard(r ? r.start : newGame(game.seed, game.config), mine ?? 'w');
  // partida dos outros: câmera de lado, sem favorecer nenhum dos dois
  board.setSpectator(!mine);
  board.setOrbit(orbitOn);
  const inProgress = live === 'waiting' || live === 'playing';
  history.replaceState(null, '', replayQuery(inProgress ? 'live' : 'replay', game.id));
  renderChrome();
  renderReplay();
}

function exitReplay() {
  if (!replaying) return;
  stopLive();
  replaying.playing = false;
  replaying = null;
  history.replaceState(null, '', location.pathname);
  setClean(false);
  renderBubbles();
  restoreGame();
}

const frameAt = (rp: ReplayView, i: number) => (i === 0 ? rp.start! : rp.plies![i - 1].state);

/** Pula para um lance, sem animação. */
function replayGoto(i: number) {
  const rp = replaying;
  if (!rp?.plies) return;
  rp.at = Math.max(0, Math.min(rp.plies.length, i));
  timeline = null; // pulou: os tempos não valem mais
  gameToken++; // interrompe uma animação em andamento
  busy = false;
  selected = null;
  state = frameAt(rp, rp.at);
  render('reset');
  renderReplay();
}

/** Próximo lance, com a animação de sempre (lance, esteira, peças novas). */
async function replayForward(): Promise<boolean> {
  const rp = replaying;
  if (!rp?.plies || busy || rp.at >= rp.plies.length) return false;
  if (rp.playing && timeline?.id === rp.game.id) timeline.plies.push({ ply: rp.at, t: Math.round(performance.now() - timeline.startedAt) });
  const ply = rp.plies[rp.at++];
  renderReplay();
  const ok = await animateTurn(ply.after, ply.steps);
  if (ok) render();
  return ok;
}

async function replayPlay() {
  const rp = replaying;
  if (!rp?.plies) return;
  if (rp.at >= rp.plies.length) {
    if (liveNow(rp)) return; // ao vivo e no último lance: os próximos chegam sozinhos
    replayGoto(0);
  }
  if (rp.at === 0) timeline = { id: rp.game.id, startedAt: performance.now(), plies: [] };
  rp.playing = true;
  renderReplay();
  while (replaying === rp && rp.playing && rp.at < rp.plies.length) {
    if (!(await replayForward())) break;
    await sleep(replayPauseMs);
  }
  if (replaying === rp) {
    rp.playing = false;
    renderReplay();
  }
}

function replayPause() {
  if (replaying) replaying.playing = false;
  renderReplay();
}

function renderReplay() {
  const rp = replaying;
  if (!rp) return;
  const tr = t();
  const g = rp.game;
  const total = g.moves.length;
  let status: string;
  if (liveNow(rp)) {
    // ao vivo: de quem é a vez agora (no último lance que chegou, não no que está na tela)
    const now = rp.plies?.at(-1)?.state ?? rp.start;
    const turn = now ? tr.liveTurn(playerName(g.players[now.turn])) : '';
    status = `<span class="live-badge">${tr.liveBadge}</span> ${escapeHtml(rp.live === 'waiting' ? tr.liveWaiting : turn)}`;
  } else if (rp.live === 'cancelled') status = escapeHtml(tr.liveCancelled);
  else {
    const result = g.winner === 'draw' ? tr.results.draw : tr.wonBy(playerName(g.players[g.winner]));
    status = `${escapeHtml(result)} · ${tr.reasons[g.reason]}`;
  }
  $('replay-title').textContent = liveNow(rp) ? tr.liveTitle : tr.replay;
  $('rp-exit').textContent = liveNow(rp) ? tr.exitLive : tr.exitReplay;
  $('replay-meta').innerHTML =
    `<div class="replay-vs"><b>${escapeHtml(withRating(g.players.w))}</b> <span>vs</span> <b>${escapeHtml(withRating(g.players.b))}</b></div>` +
    `<div class="replay-result">${status}</div>` +
    `<div class="card-sub">${tr.kinds[g.kind]}${liveNow(rp) ? '' : ` · ${fmtDate(g.endedAt)}`}</div>`;
  $('replay-old').hidden = !!rp.plies;
  $('replay-player').hidden = !rp.plies;
  const slider = $<HTMLInputElement>('rp-slider');
  slider.max = String(total);
  slider.value = String(rp.at);
  $('rp-pos').textContent = tr.movePos(rp.at, total);
  $('rp-speed').innerHTML = REPLAY_SPEEDS.map(
    (v) => `<button class="pill${v.ms === replayPauseMs ? ' active' : ''}" data-ms="${v.ms}">${v.label}</button>`,
  ).join('');
  renderBubbles();
  $('rp-orbit').classList.toggle('active', orbitOn);
  $('rp-orbit').setAttribute('aria-pressed', String(orbitOn));
  const play = $('rp-play');
  play.innerHTML = rp.playing ? ICON.rpPause : ICON.rpPlay;
  play.title = rp.playing ? tr.rpPause : tr.rpPlay;
  play.setAttribute('aria-label', play.title);
}

/**
 * Aviso grande de resultado no meio da tela, no último lance de um replay (ou de uma live que acabou): quem venceu,
 * com o avatar, e como. s = posição final na tela; null esconde.
 */
/** Por que deu empate: no xadrez, cada empate tem o seu motivo; no Kaitenmate, o limite de lances. */
const drawText = (s: GameState) => (s.chess?.end && s.chess.end !== 'checkmate' ? t().chessDraws[s.chess.end] : t().drawSub);

function renderResultBanner(s: GameState | null) {
  const el = $('result-banner');
  const g = replaying?.game;
  if (!s || !g) {
    el.hidden = true;
    return;
  }
  const tr = t();
  const draw = g.winner === 'draw';
  const w = draw ? null : g.players[g.winner as Color];
  const avatar = w ? (w.model && modelLogo(w.model, 44)) || (w.robot ? robot('happy', 56) : onigiri('happy', 56)) : onigiri('neutral', 56);
  const sub = draw ? drawText(s) : g.reason === 'checkmate' ? tr.checkmateSub : g.reason === 'king' ? tr.kingCapturedAt(round(s)) : tr.reasons[g.reason].charAt(0).toUpperCase() + tr.reasons[g.reason].slice(1);
  const html =
    `<div class="rb-avatar">${avatar}</div>` +
    `<div class="rb-text"><div class="rb-title">${escapeHtml(draw ? tr.draw : `${tr.wonBy(playerName(w!))}!`)}</div>` +
    `<div class="rb-sub">${escapeHtml(sub)}</div></div>`;
  const appearing = el.hidden;
  if (el.innerHTML !== html) el.innerHTML = html;
  if (!appearing) return;
  el.hidden = false;
  if (timeline?.id === g.id && timeline.endT === undefined) timeline.endT = Math.round(performance.now() - timeline.startedAt);
  el.classList.remove('show');
  void el.offsetWidth; // reinicia a animação de entrada
  el.classList.add('show');
  // tocando (ou acompanhando a live) até o fim: comemora; abrir o replay já no fim fica quieto
  if (replaying?.playing) audio.play('win');
}

/**
 * Balões de fala dos agentes (o comentário que mandaram com o lance): cada jogador mostra o do seu último lance até
 * a posição da tela; se o último lance dele veio sem comentário, sem balão. Fora do replay/live, nenhum.
 */
function renderBubbles() {
  const rp = replaying;
  const said: Partial<Record<Color, string>> = {};
  const seen = new Set<Color>();
  const comments = rp?.plies ? rp.game.comments : undefined;
  if (rp && comments) {
    for (let i = rp.at - 1; i >= 0 && seen.size < 2; i--) {
      const who = frameAt(rp, i).turn; // quem fez o lance i
      if (seen.has(who)) continue;
      seen.add(who);
      if (comments[i]) said[who] = comments[i];
    }
  }
  for (const [who, c] of [['me', myColor], ['opp', opponent(myColor)]] as const) {
    const el = $(`bubble-${who}`);
    const text = said[c];
    if (!text) {
      el.hidden = true;
      el.textContent = '';
      continue;
    }
    if (el.textContent === text && !el.hidden) continue;
    el.textContent = text;
    el.hidden = false;
    el.classList.remove('pop');
    void el.offsetWidth; // reinicia a animação de entrada
    el.classList.add('pop');
  }
}

/** Painel e cartões dos jogadores durante o replay. */
function renderReplayChrome() {
  const g = replaying!.game;
  const opp = opponent(myColor);
  for (const id of ['newgame-card', 'online-card', 'btn-leave']) $(id).hidden = true;
  $('name-me').textContent = withRating(g.players[myColor]);
  $('name-opp').textContent = withRating(g.players[opp]);
  $('stat-opp-label').textContent = t().opponentPieces;
  // agente de IA: o logo do modelo; senão robô, ou onigiri/maki para gente
  for (const [who, c] of [['me', myColor], ['opp', opp]] as const) {
    const p = g.players[c];
    const logo = p.model ? modelLogo(p.model, 30) : null;
    if (logo) setAvatar(who, `model:${p.model}`, () => logo);
    else if (p.robot) setAvatar(who, 'robot', () => robot('neutral', 40));
    else if (who === 'me') setAvatar(who, 'onigiri', () => onigiri('neutral', 40));
    else setAvatar(who, 'maki', () => maki('neutral', 40));
  }
}

$('rp-first').addEventListener('click', () => (replayPause(), replayGoto(0)));
$('rp-prev').addEventListener('click', () => (replayPause(), replayGoto((replaying?.at ?? 1) - 1)));
$('rp-next').addEventListener('click', () => {
  replayPause();
  // no meio de uma animação: termina ela na hora
  if (busy && replaying) replayGoto(replaying.at);
  else replayForward();
});
$('rp-last').addEventListener('click', () => (replayPause(), replayGoto(replaying?.plies?.length ?? 0)));
$('rp-play').addEventListener('click', () => (replaying?.playing ? replayPause() : replayPlay()));
$('rp-slider').addEventListener('input', (e) => {
  const to = Number((e.target as HTMLInputElement).value); // antes de pausar: a pausa redesenha o slider
  replayPause();
  replayGoto(to);
});
$('rp-exit').addEventListener('click', exitReplay);
$('rp-speed').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-ms]');
  if (!b || !replaying) return;
  replayPauseMs = Number(b.dataset.ms);
  history.replaceState(null, '', replayQuery(liveNow(replaying) ? 'live' : 'replay', replaying.game.id));
  track('replay_velocidade', { ms: replayPauseMs });
  renderReplay();
});
/** Baixa a linha do tempo do replay (partida + quando e o que aconteceu em cada lance), para legendar o vídeo. */
function downloadTimeline() {
  const rp = replaying;
  if (!rp?.plies || !rp.start || timeline?.id !== rp.game.id || !timeline.plies.length) {
    toast(t().timelineMissing, 'gold', 2500);
    return;
  }
  const plies = rp.plies;
  const name = (c: Color) => playerName(rp.game.players[c]);
  const moves = timeline.plies.map(({ ply: i, t: ms }) => {
    const before = frameAt(rp, i);
    const p = plies[i];
    const color = before.turn;
    const m = p.move;
    const piece = m ? before.board[m.from]?.kind : undefined;
    // capturas da jogada inteira (o lance e o que a esteira fez depois), pela pilha de pratinhos de cada cor
    const captured = (c: Color) => p.state.captures[c].slice(before.captures[c].length);
    const kingAttacked = (c: Color) => {
      const k = findKing(p.state, c);
      return k >= 0 && isAttacked(p.state, k, opponent(c));
    };
    return {
      ply: i,
      t_ms: ms,
      round: round(before) + 1,
      player: name(color),
      color,
      move: moveName(before, m),
      piece: piece ?? null,
      captured_by_white: captured('w'),
      captured_by_black: captured('b'),
      conveyor: p.steps.filter((s) => s.kind === 'conveyor').map((s) => s.half ?? 'both'),
      new_pieces: p.steps.some((s) => s.kind === 'spawn'),
      white_king_attacked: kingAttacked('w'),
      black_king_attacked: kingAttacked('b'),
      comment: rp.game.comments?.[i] ?? null,
    };
  });
  const out = {
    about:
      'Kaitenmate replay timeline: t_ms = when each move started animating, in ms since play was pressed; ' +
      'end_t_ms = when the winner banner appeared. Pieces: K Q R B N P.',
    replay_url: `${SITE}/?replay=${encodeURIComponent(rp.game.id)}`,
    speed_ms: replayPauseMs,
    players: { white: name('w'), black: name('b') },
    winner: rp.game.winner === 'draw' ? 'draw' : name(rp.game.winner),
    reason: rp.game.reason,
    end_t_ms: timeline.endT ?? null,
    moves,
    game: rp.game,
  };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }));
  a.download = `kaitenmate-timeline-${rp.game.id}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function toggleOrbit() {
  if (!replaying) return;
  orbitOn = !orbitOn;
  board.setOrbit(orbitOn);
  history.replaceState(null, '', replayQuery(liveNow(replaying) ? 'live' : 'replay', replaying.game.id));
  track('camera_girando', { ligada: orbitOn });
  renderReplay();
}
$('rp-orbit').addEventListener('click', toggleOrbit);
$('rp-record').addEventListener('click', () => {
  track('modo_gravacao_ligado');
  setClean(true);
  toast(t().recordHint, 'green', 3000);
});
document.addEventListener('keydown', (e) => {
  if (!cleanMode || !replaying || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape') return setClean(false);
  if (e.key.toLowerCase() === 'o') return toggleOrbit();
  if (e.key.toLowerCase() === 't') return downloadTimeline();
  if (!replaying.plies) return;
  const click = { ' ': 'rp-play', ArrowRight: 'rp-next', ArrowLeft: 'rp-prev', Home: 'rp-first', End: 'rp-last' }[e.key];
  if (!click) return;
  e.preventDefault();
  $(click).click();
});
$('rp-copy').addEventListener('click', async () => {
  if (!replaying) return;
  track('link_replay_copiado', { ao_vivo: liveNow(replaying) });
  const url = `${SITE}/?${liveNow(replaying) ? 'live' : 'replay'}=${encodeURIComponent(replaying.game.id)}`;
  try {
    await navigator.clipboard.writeText(url);
    $('rp-copy').textContent = t().linkCopied;
  } catch {
    $('rp-copy').textContent = url;
  }
  setTimeout(() => ($('rp-copy').textContent = t().copyLink), 2000);
});
$('btn-replay').addEventListener('click', () => lastSavedId && openReplay(lastSavedId));

// ---------- versão, novidades e regras ----------

const SEEN_VERSION = 'kaitenmate:version';

/** -1, 0 ou 1 comparando "x.y.z". */
function cmpVersion(a: string, b: string) {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0) ? 1 : -1;
  return 0;
}

/** Remonta o cartão de novidades/aviso aberto (para a troca de idioma). */
let redrawInfo: (() => void) | null = null;
/** O aviso de versão nova não fecha com Esc/clique fora: precisa recarregar. */
let infoDismissable = false;

function openInfo(draw: () => { title: string; body: string; button: string }, onButton: () => void, dismissable = true) {
  infoDismissable = dismissable;
  redrawInfo = () => {
    const { title, body, button } = draw();
    $('news-title').textContent = title;
    $('news-list').innerHTML = body;
    $('btn-news-ok').textContent = button;
  };
  redrawInfo();
  $('news-art').innerHTML = onigiri('happy', 84);
  $('btn-news-ok').onclick = onButton;
  $('news').classList.remove('hidden');
}

function closeInfo() {
  $('news').classList.add('hidden');
  redrawInfo = null;
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const formatDate = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString(t().locale, { day: 'numeric', month: 'short', year: 'numeric' });

function showNews(releases: Release[]) {
  openInfo(() => {
    const lang = getLang();
    const body = releases
      .map((r) => {
        const notes = r[lang] ?? r.en;
        const post = r.post ? `<a class="news-post" href="${blogPath(blogLang(lang), r.post)}" target="_blank" rel="noopener">${t().readPost}</a>` : '';
        return `<div class="news-release"><h3>${escapeHtml(notes.title)}<small>v${r.version} · ${formatDate(r.date)}</small></h3>
          <ul>${notes.changes.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ul>${post}</div>`;
      })
      .join('');
    return { title: t().newsTitle, body, button: t().letsPlay };
  }, closeInfo);
}

function showOutdated(version: string) {
  openInfo(
    () => ({
      title: t().outdatedTitle,
      body: `<p class="news-text">${t().outdatedBody(escapeHtml(version))}</p>`,
      button: t().reload,
    }),
    () => location.reload(),
    false,
  );
}

function renderRules() {
  $('rules-list').innerHTML = t()
    .rules.map((r, i) => `<li><span class="rule-n">${i + 1}</span><div><h3>${r.title}</h3><p>${r.html}</p></div></li>`)
    .join('');
  $('version-label').textContent = t().version(VERSION);
  ($('privacy-link') as HTMLAnchorElement).href = getLang() === 'pt' ? '/privacidade.html' : '/privacy.html';
  for (const id of ['blog-link', 'blog-side']) ($(id) as HTMLAnchorElement).href = blogPath(blogLang(getLang()));
}

function openRules() {
  track('regras_abertas');
  $('rules').classList.remove('hidden');
  $('btn-rules-ok').focus();
}
const closeRules = () => $('rules').classList.add('hidden');

$('btn-rules').addEventListener('click', openRules);
$('btn-news-side').addEventListener('click', () => showNews(CHANGELOG));
$('btn-rules-ok').addEventListener('click', closeRules);
$('btn-rules-close').addEventListener('click', closeRules);
$('btn-news').addEventListener('click', () => {
  closeRules();
  showNews(CHANGELOG);
});
// clicar fora do cartão ou apertar Esc fecha as janelas informativas
$('rules').addEventListener('click', (e) => e.target === e.currentTarget && closeRules());
$('news').addEventListener('click', (e) => e.target === e.currentTarget && infoDismissable && closeInfo());
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (settingsOpen()) {
    setSettings(false);
    $('btn-settings').focus();
  } else if (accountOpen()) closeAccount();
  else if (agentsOpen()) closeAgents();
  else if (!$('history').classList.contains('hidden')) closeHistory();
  else if (!$('leaderboard').classList.contains('hidden')) closeLeaderboard();
  else if (!$('rules').classList.contains('hidden')) closeRules();
  else if (!$('news').classList.contains('hidden') && infoDismissable) closeInfo();
});

{
  // quem já jogou uma versão anterior vê só o que mudou desde então
  const seen = localStorage.getItem(SEEN_VERSION);
  localStorage.setItem(SEEN_VERSION, VERSION);
  const fresh = seen ? CHANGELOG.filter((r) => cmpVersion(r.version, seen) > 0) : [];
  if (fresh.length) setTimeout(() => showNews(fresh), 900);
}

// ---------- feedback ----------
// Os links "Feedback" abrem o widget do Pegada (f.js no index.html; os links que abrem estão no formulário, no Pegada), com a conversa:
// a resposta aparece ali (e no email, se a pessoa deixar). Daqui vão o contexto da partida, o email da
// conta já preenchido e a marca de resposta nova nos links (data-pegada-unread, no style.css). Os
// agentes de IA continuam mandando pelo MCP/API (server/agents.ts).

const FEEDBACK_SITE = 'cagfzjwn';
/** Cai na mesma caixa do Pegada (email no domínio, recebido direto pelo Pegada) */
const FEEDBACK_EMAIL = 'suporte@kaitenmate.com';
type PegadaWidget = { open?: () => void; context?: () => FeedbackContext };
const pegadaWindow = window as unknown as { pegadaFeedback?: PegadaWidget };

/** Onde a pessoa estava quando mandou (ajuda a reproduzir bugs); vai junto de cada envio. */
function feedbackContext(): FeedbackContext {
  const gameLink = (id: string) => `${SITE}/?replay=${encodeURIComponent(id)}`;
  const ctx: FeedbackContext = {
    v: VERSION,
    user: profile?.username ? `@${profile.username}` : profile ? 'conta sem username' : 'convidado',
    mode,
    lang: getLang(),
    screen: `${innerWidth}x${innerHeight}`,
    ply: state.ply,
  };
  if (mode === 'ai') ctx.difficulty = gameLevel;
  if (mode === 'online' && roomCode) ctx.room = roomCode;
  if (mode === 'online') ctx.onlinePhase = onlinePhase;
  if (replaying) ctx.replay = gameLink(replaying.game.id);
  if (lastSavedId) ctx.lastGame = gameLink(lastSavedId);
  return ctx;
}
// Pode rodar antes ou depois do f.js: ele mantém o que já estiver aqui
pegadaWindow.pegadaFeedback = Object.assign(pegadaWindow.pegadaFeedback ?? {}, { context: feedbackContext });

/** Email da conta já preenchido no widget (o f.js lê o data-email do próprio script). */
function syncFeedbackEmail() {
  const script = document.querySelector<HTMLScriptElement>('script[src$="/f.js"]');
  if (!script) return;
  if (profile?.email) script.dataset.email = profile.email;
  else delete script.dataset.email;
}
syncFeedbackEmail();

/** Saiu da conta: a conversa do widget não fica para a próxima pessoa neste navegador. */
function forgetFeedbackChat() {
  try {
    localStorage.removeItem(`pegada-chat:${FEEDBACK_SITE}`);
  } catch {
    /* sem storage: não havia o que apagar */
  }
}

// O widget abre pelos próprios links (formulário no Pegada); as regras fecham antes. Sem o f.js (bloqueador,
// sem rede), os links abrem um email.
for (const id of ['btn-feedback', 'btn-rules-feedback']) {
  $(id).addEventListener('click', () => {
    closeRules();
    if (!pegadaWindow.pegadaFeedback?.open) location.href = `mailto:${FEEDBACK_EMAIL}`;
  });
}

// ---------- idioma ----------

const langSelect = $<HTMLSelectElement>('lang');
langSelect.innerHTML = LANGS.map((l) => `<option value="${l.id}">${l.label}</option>`).join('');
langSelect.value = getLang();
langSelect.addEventListener('change', () => {
  setLang(langSelect.value as Lang);
  track('idioma_alterado', { idioma: langSelect.value });
  renderTexts();
});

/** Redesenha tudo que tem texto (troca de idioma). */
function renderTexts() {
  applyStatic();
  renderRules();
  renderChrome();
  render();
  $('online-error').textContent = onlineError();
  redrawInfo?.();
  renderAccount();
  renderLeaderboard();
  renderHistory();
  renderReplay();
  renderAgents();
  if (!$('modal').classList.contains('hidden')) fillResult();
}

// ---------- fim de jogo ----------

/** Modo da partida atual, para o analytics. */
const gameMode = () => (mode === 'ai' ? 'robo' : rankedSeats ? 'ranqueada' : 'amigo');

/**
 * Partida largada no meio (a esteira frustra?): nova partida, sair da sala ou fechar a página, com algum
 * lance feito e sem vencedor. Uma vez por partida. Contra o robô, fechar a página não perde a partida
 * (ela volta ao abrir), então "fechou_a_pagina" conta quem saiu no meio, não partidas perdidas.
 */
let abandonTracked = -1;
function trackAbandon(como: 'nova_partida' | 'saiu_da_sala' | 'fechou_a_pagina') {
  const playing = mode === 'ai' || onlinePhase === 'playing';
  if (replaying || !playing || state.ply === 0 || state.winner || abandonTracked === gameToken) return;
  abandonTracked = gameToken;
  track('partida_abandonada', {
    modo: gameMode(),
    como,
    rodadas: round(state),
    lances: state.ply,
    dificuldade: mode === 'ai' ? gameLevel : undefined,
  });
}
// o p.js manda por sendBeacon, que sai mesmo com a aba fechando
addEventListener('pagehide', () => trackAbandon('fechou_a_pagina'));

/** Conta o fim da partida uma vez só (não reconta ao recarregar ou reconectar). */
function trackEnd() {
  if (replaying || endTracked === gameToken) return;
  endTracked = gameToken;
  const w = state.winner;
  track('partida_concluida', {
    modo: gameMode(),
    resultado: w === myColor ? 'vitoria' : w === 'draw' ? 'empate' : 'derrota',
    motivo:
      w === 'draw'
        ? state.chess?.end
        : mode === 'online' && wonBy
          ? wonBy === 'left'
            ? 'oponente_saiu'
            : 'oponente_sumiu'
          : state.chess
            ? 'xeque_mate'
            : 'rei_capturado',
    estilo: styleOf(state),
    rodadas: round(state),
    dificuldade: mode === 'ai' ? gameLevel : undefined,
  });
}

function hideModal() {
  $('modal').classList.add('hidden');
  rematchAsked = false;
  const again = $('btn-again');
  again.removeAttribute('disabled');
  again.textContent = mode === 'ai' ? t().playAgain : rankedSeats ? t().findNew : t().rematch;
  $('btn-modal-leave').hidden = mode !== 'online';
}

/** Textos do modal de resultado (separado para refazer na troca de idioma). */
function fillResult() {
  const tr = t();
  const w = state.winner;
  const title = $('modal-title');
  if (w === myColor) {
    title.textContent = tr.youWon;
    $('modal-sub').textContent =
      wonBy === 'left' ? tr.wonByLeave : wonBy === 'away' ? tr.wonByAway : state.chess ? tr.checkmateSub : tr.kingCapturedAt(round(state));
  } else if (w === 'draw') {
    title.textContent = tr.draw;
    $('modal-sub').textContent = drawText(state);
  } else {
    title.textContent = tr.theyWon(mode === 'ai');
    $('modal-sub').textContent = state.chess && !wonBy ? tr.youLostMate : tr.youLostSub;
  }
  if (rematchAsked) $('modal-sub').textContent = tr.opponentWantsRematch;
  $('modal-rating').textContent = rated ? tr.ratingChange(rated.before, rated.after) : '';
  $('modal-rating').className = `modal-rating ${rated ? (rated.after >= rated.before ? 'up' : 'down') : ''}`;
  $('btn-replay').hidden = !lastSavedId;
  $('btn-copy-replay').hidden = !lastSavedId;
  $('btn-level').hidden = mode !== 'ai';
  const again = $('btn-again');
  if (again.hasAttribute('disabled')) again.textContent = tr.waitingRematch;
  else again.textContent = mode === 'ai' ? tr.playAgain : rankedSeats ? tr.findNew : tr.rematch;
}

function showResult() {
  busy = false;
  render();
  const w = state.winner;
  const title = $('modal-title');
  if (w === myColor) {
    audio.play('win');
    $('modal-emoji').innerHTML = onigiri('happy', 96);
    title.className = 'modal-title win';
  } else if (w === 'draw') {
    $('modal-emoji').innerHTML = onigiri('neutral', 96);
    title.className = 'modal-title';
  } else {
    audio.play('lose');
    $('modal-emoji').innerHTML = onigiri('sad', 96);
    title.className = 'modal-title lose';
  }
  hideModal();
  fillResult();
  setTimeout(() => $('modal').classList.remove('hidden'), 700);
}

// ---------- início ----------

applyStatic();
renderRules();
renderChrome();
if (session) net.send({ t: 'me', session }); // confere a sessão salva e atualiza o perfil
requestLiveList(); // cartão "Ao vivo agora" (só aparece se tiver partida de agente rolando)
const params = new URLSearchParams(location.search);
const salaParam = params.get('room') ?? params.get('sala'); // ?sala= era o link antigo
const replayParam = params.get('replay');
const liveParam = params.get('live');
if (liveParam) {
  restoreGame(); // partida de fundo enquanto a live carrega
  openLive(liveParam);
} else if (replayParam) {
  restoreGame(); // partida de fundo enquanto o replay carrega
  openReplay(replayParam);
} else if (salaParam) {
  setMode('online');
  const code = salaParam.toUpperCase();
  $<HTMLInputElement>('input-code').value = code;
  roomCode = code;
  joinSala(code);
} else restoreGame();

// atalho para testes automatizados (só em desenvolvimento)
if (import.meta.env.DEV) {
  (window as unknown as { __game: unknown }).__game = {
    onSquare,
    getState: () => state,
    legalMoves: () => allMoves(state),
    showOutdated,
    board,
    /** Coloca uma peça de cada tipo no tabuleiro para conferir os modelos. */
    showcase() {
      const s = newGame(1);
      s.board.fill(null);
      const kinds: Kind[] = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];
      kinds.forEach((k, c) => {
        s.board[c] = { id: 100 + c, kind: k, color: 'b' };
        s.board[8 + c] = { id: 120 + c, kind: 'P', color: 'b' };
        s.board[48 + c] = { id: 140 + c, kind: 'P', color: 'w' };
        s.board[56 + c] = { id: 160 + c, kind: k, color: 'w' };
      });
      // pilhas de pratinhos de exemplo: 13 para as brancas, 5 para as pretas
      s.captures = { w: Array(13).fill('P'), b: Array(5).fill('N') };
      resetBoard(s, myColor);
    },
  };
}
