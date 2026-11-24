import {
  allMoves,
  Color,
  endOfTurnSteps,
  findKing,
  GameState,
  isAttacked,
  Kind,
  makeMove,
  Move,
  movesFrom,
  newGame,
  opponent,
  round,
  roundsUntil,
  Step,
} from './engine/game';
import type { Difficulty } from './engine/ai';
import AiWorker from './ai.worker?worker';
import { Board3D, SyncMode } from './scene3d';
import { audio } from './audio';
import { OnlineClient } from './net/client';
import type { ServerMsg } from './net/protocol';
import { paperDataURL, skyDataURL } from './textures';
import { ICON, maki, onigiri, robot } from './icons';
import { VERSION } from './version';
import { CHANGELOG, Release } from './changelog';
import { applyStatic, getLang, Lang, LANGS, setLang, t } from './i18n';

// céu pintado ao fundo e papel de aquarela por cima de tudo
document.body.style.backgroundImage = `url(${skyDataURL()})`;
document.getElementById('paper')!.style.backgroundImage = `url(${paperDataURL()})`;

// ícones desenhados (sem emoji)
document.getElementById('btn-music')!.innerHTML = ICON.music;
document.getElementById('btn-sfx')!.innerHTML = ICON.speaker;
document.getElementById('btn-camera')!.innerHTML = ICON.camera;
document.getElementById('chip-conveyor')!.innerHTML = ICON.conveyor;
document.getElementById('chip-spawn')!.innerHTML = ICON.sparkle;
document.getElementById('lang-icon')!.innerHTML = ICON.globe;
document.getElementById('rules-icon')!.innerHTML = ICON.book;
document.getElementById('btn-rules-close')!.innerHTML = ICON.close;
document.getElementById('news-icon')!.innerHTML = ICON.sparkle18;
document.getElementById('avatar-me')!.innerHTML = onigiri('neutral', 40);

const GLYPH: Record<Kind, string> = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };
const glyph = (k: Kind) => GLYPH[k] + '︎'; // força o glifo de texto (sem emoji)

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- estado ----------

type Mode = 'ai' | 'online';
type OnlinePhase = 'idle' | 'waiting' | 'playing';

let mode: Mode = 'ai';
let myColor: Color = 'w';
let state: GameState = newGame();
let selected: number | null = null;
let busy = false;
let thinking = false;
let gameToken = 0;
let difficulty: Difficulty = (localStorage.getItem('difficulty') as Difficulty) || 'medium';
let prevQueues: Record<string, string> = {};

let onlinePhase: OnlinePhase = 'idle';
let roomCode = '';
let opponentPresent = false;
let opponentAway = false;
let reconnecting = false;
let reconnectTries = 0;
let rematchAsked = false; // o oponente já pediu revanche (texto do modal de resultado)

// lugar reservado em cada sala (sessionStorage: sobrevive ao refresh, mas cada aba é um jogador)
const seatKey = (code: string) => `kaitenmate:seat:${code}`;
const getSeat = (code: string) => sessionStorage.getItem(seatKey(code)) ?? undefined;
const setSeat = (code: string, token: string) => sessionStorage.setItem(seatKey(code), token);
const clearSeat = (code: string) => sessionStorage.removeItem(seatKey(code));
const joinSala = (code: string) => net.send({ t: 'join', code, token: getSeat(code), v: VERSION });

// partida contra o robô salva no navegador (continua depois do refresh)
const AI_SAVE = 'kaitenmate:ai';
function saveLocal() {
  if (mode === 'ai') localStorage.setItem(AI_SAVE, JSON.stringify(state));
}
function loadLocal(): GameState | null {
  try {
    const s = JSON.parse(localStorage.getItem(AI_SAVE) ?? 'null') as GameState | null;
    if (!s || s.winner || !Array.isArray(s.board) || !s.captures || !s.config) return null;
    return s;
  } catch {
    return null;
  }
}

/** Fila de animações vindas do servidor (para não atropelar uma na outra). */
let playback: Promise<void> = Promise.resolve();

const worker = new AiWorker();
const board = new Board3D($('stage'), onSquare);
board.onSound = (name) => audio.play(name);
const net = new OnlineClient(onServer, onDisconnect);

// ---------- controles ----------

document.addEventListener('pointerdown', () => audio.unlock());

document.querySelectorAll<HTMLButtonElement>('#difficulty .pill').forEach((b) => {
  b.addEventListener('click', () => {
    difficulty = b.dataset.d as Difficulty;
    localStorage.setItem('difficulty', difficulty);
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

$('btn-new').addEventListener('click', startLocalGame);
$('btn-again').addEventListener('click', () => {
  if (mode === 'ai') startLocalGame();
  else {
    net.send({ t: 'rematch' });
    const b = $('btn-again');
    b.textContent = t().waitingRematch;
    b.setAttribute('disabled', '');
  }
});
$('btn-create').addEventListener('click', () => {
  setOnlineError('');
  net.send({ t: 'create', v: VERSION });
});
$('btn-join').addEventListener('click', joinFromInput);
$<HTMLInputElement>('input-code').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') joinFromInput();
});
$('btn-copy').addEventListener('click', async () => {
  const url = `${location.origin}${location.pathname}?room=${roomCode}`;
  try {
    await navigator.clipboard.writeText(url);
    $('btn-copy').textContent = t().linkCopied;
  } catch {
    $('btn-copy').textContent = url;
  }
  setTimeout(() => ($('btn-copy').textContent = t().copyLink), 2000);
});
for (const id of ['btn-leave', 'btn-modal-leave']) $(id).addEventListener('click', leaveRoom);
$('btn-camera').addEventListener('click', () => board.resetCamera());

// o tabuleiro é enquadrado no espaço que a interface deixa livre
function updateInsets() {
  const desktop = matchMedia('(min-width: 901px)').matches;
  const side = document.querySelector<HTMLElement>('.side')!;
  board.setInsets(desktop ? { top: 150, right: side.offsetWidth, bottom: 100 } : { top: 70, right: 0, bottom: 90 });
}
window.addEventListener('resize', updateInsets);
updateInsets();
// a dica some depois que a pessoa gira a câmera pela primeira vez
$('stage').addEventListener('pointermove', (e) => {
  if (e.buttons) $('cam-hint').classList.add('gone');
});

// ---------- render ----------

function renderChrome() {
  document.querySelectorAll<HTMLButtonElement>('#difficulty .pill').forEach((b) => {
    b.classList.toggle('active', b.dataset.d === difficulty);
  });
  document.querySelectorAll<HTMLButtonElement>('#mode .tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.m === mode);
  });
  $('btn-music').classList.toggle('off', !audio.musicOn);
  $('btn-sfx').classList.toggle('off', !audio.sfxOn);

  const online = mode === 'online';
  $('difficulty').hidden = online;
  $('online-card').hidden = !online;
  $('btn-new').hidden = online;
  $('btn-leave').hidden = !online || onlinePhase === 'idle';
  $('online-idle').hidden = onlinePhase !== 'idle';
  $('online-waiting').hidden = onlinePhase !== 'waiting';
  $('online-playing').hidden = onlinePhase !== 'playing';
  $('room-code').textContent = roomCode;
  $('room-code-2').textContent = roomCode;
  const tr = t();
  $('online-info').textContent = reconnecting
    ? tr.reconnectingInfo
    : !opponentPresent
      ? tr.opponentLeftInfo
      : opponentAway
        ? tr.opponentAwayInfo
        : tr.youPlay(myColor === 'w');

  const oppAvatar = online ? maki('neutral', 40) : robot('neutral', 40);
  if ($('avatar-opp').dataset.kind !== String(online)) {
    $('avatar-opp').innerHTML = oppAvatar;
    $('avatar-opp').dataset.kind = String(online);
  }
  $('name-opp').textContent = online ? tr.opponent : tr.robot;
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
  const waitingForGame = mode === 'online' && onlinePhase !== 'playing';
  for (const [who, c] of [['me', myColor], ['opp', opp]] as const) {
    renderQueue(who, c);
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

  const cfg = s.config;
  renderEvent('conveyor', roundsUntil(s, cfg.conveyorEvery, cfg.conveyorOffset), cfg.conveyorEvery);
  renderEvent('spawn', roundsUntil(s, cfg.spawnEvery, cfg.spawnOffset), cfg.spawnEvery);
  $('stat-round').textContent = String(round(s) + 1);
}

function renderQueue(who: 'me' | 'opp', c: Color) {
  const q = state.queues[c];
  const key = c + q.join('') + getLang();
  const box = $(`queue-${who}`);
  if (key === prevQueues[who] && box.childElementCount) return;
  const changed = prevQueues[who]?.[0] === c && prevQueues[who]?.endsWith(getLang());
  prevQueues[who] = key;
  box.innerHTML = `<span class="queue-label">${t().next}</span>`;
  q.forEach((k, i) => {
    const el = document.createElement('div');
    el.className = `token ${c}${i === 0 ? ' next' : ''}${changed && i === q.length - 1 ? ' fresh' : ''}`;
    el.textContent = glyph(k);
    el.title = t().pieceNames[k];
    box.appendChild(el);
  });
}

function renderEvent(kind: 'conveyor' | 'spawn', until: number, every: number) {
  const pct = ((every - until) / every) * 100;
  $(`bar-${kind}`).style.width = `${pct}%`;
  const tr = t();
  $(`txt-${kind}`).textContent = tr.eventIn(kind === 'conveyor' ? tr.conveyorEvent : tr.spawnEvent, until);
}

function toast(text: string, color: 'green' | 'gold') {
  const t = $('toast');
  t.textContent = text;
  t.className = `toast ${color === 'gold' ? 'gold' : ''}`;
  void t.offsetWidth; // reinicia a animação
  t.classList.add('show');
}

// ---------- fluxo do jogo (comum aos dois modos) ----------

function canAct() {
  if (busy || state.winner || state.turn !== myColor) return false;
  return mode === 'ai' || (onlinePhase === 'playing' && opponentPresent);
}

function onSquare(i: number) {
  if (!canAct()) return;
  if (selected !== null) {
    const mv = movesFrom(state, selected).find((m) => m.to === i);
    if (mv) {
      submitMove(mv);
      return;
    }
  }
  const p = state.board[i];
  const next = p && p.color === myColor && selected !== i ? i : null;
  if (next !== null) audio.play('select');
  selected = next;
  render();
}

function submitMove(m: Move | null) {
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
    board.pulseConveyor();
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
  worker.postMessage({ id: token, state, difficulty });
}

function resetBoard(s: GameState, color: Color) {
  gameToken++;
  thinking = false;
  busy = false;
  selected = null;
  state = s;
  myColor = color;
  prevQueues = {};
  board.setPerspective(color);
  board.clear();
  hideModal();
  render('reset');
}

function startLocalGame() {
  resetBoard(newGame(), 'w');
  saveLocal();
}

// ---------- modo online ----------

function setMode(m: Mode) {
  if (m === mode) return;
  if (mode === 'online') leaveRoom();
  mode = m;
  renderChrome();
  if (m === 'ai') startLocalGame();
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
  if (onlinePhase !== 'idle') net.send({ t: 'leave' });
  if (roomCode) clearSeat(roomCode);
  reconnecting = false;
  opponentAway = false;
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
      playback = Promise.resolve();
      history.replaceState(null, '', `?room=${msg.code}`);
      setOnlineError('');
      resetBoard(msg.state, msg.color);
      renderChrome();
      if (msg.resumed) {
        toast(t().toastBack, 'green');
        afterTurn(); // mostra o resultado se já acabou, ou passa a vez se não houver lances
      } else toast(msg.color === 'w' ? t().toastYouStart : t().toastOpponentStarts, 'green');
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
      renderChrome();
      render();
      toast(t().toastOpponentAway, 'gold');
      break;
    case 'opponent-back':
      opponentAway = false;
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
    case 'error':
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
        const notes = r[lang];
        return `<div class="news-release"><h3>${escapeHtml(notes.title)}<small>v${r.version} · ${formatDate(r.date)}</small></h3>
          <ul>${notes.changes.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ul></div>`;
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
}

function openRules() {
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
  if (!$('rules').classList.contains('hidden')) closeRules();
  else if (!$('news').classList.contains('hidden') && infoDismissable) closeInfo();
});

{
  // quem já jogou uma versão anterior vê só o que mudou desde então
  const seen = localStorage.getItem(SEEN_VERSION);
  localStorage.setItem(SEEN_VERSION, VERSION);
  const fresh = seen ? CHANGELOG.filter((r) => cmpVersion(r.version, seen) > 0) : [];
  if (fresh.length) setTimeout(() => showNews(fresh), 900);
}

// ---------- idioma ----------

const langSelect = $<HTMLSelectElement>('lang');
langSelect.innerHTML = LANGS.map((l) => `<option value="${l.id}">${l.label}</option>`).join('');
langSelect.value = getLang();
langSelect.addEventListener('change', () => {
  setLang(langSelect.value as Lang);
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
  if (!$('modal').classList.contains('hidden')) fillResult();
}

// ---------- fim de jogo ----------

function hideModal() {
  $('modal').classList.add('hidden');
  rematchAsked = false;
  const again = $('btn-again');
  again.removeAttribute('disabled');
  again.textContent = mode === 'online' ? t().rematch : t().playAgain;
  $('btn-modal-leave').hidden = mode !== 'online';
}

/** Textos do modal de resultado (separado para refazer na troca de idioma). */
function fillResult() {
  const tr = t();
  const w = state.winner;
  const title = $('modal-title');
  if (w === myColor) {
    title.textContent = tr.youWon;
    $('modal-sub').textContent = tr.kingCapturedAt(round(state));
  } else if (w === 'draw') {
    title.textContent = tr.draw;
    $('modal-sub').textContent = tr.drawSub;
  } else {
    title.textContent = tr.theyWon(mode === 'ai');
    $('modal-sub').textContent = tr.youLostSub;
  }
  if (rematchAsked) $('modal-sub').textContent = tr.opponentWantsRematch;
  const again = $('btn-again');
  if (again.hasAttribute('disabled')) again.textContent = tr.waitingRematch;
  else again.textContent = mode === 'online' ? tr.rematch : tr.playAgain;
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
const params = new URLSearchParams(location.search);
const salaParam = params.get('room') ?? params.get('sala'); // ?sala= era o link antigo
if (salaParam) {
  setMode('online');
  const code = salaParam.toUpperCase();
  $<HTMLInputElement>('input-code').value = code;
  roomCode = code;
  joinSala(code);
} else {
  const saved = loadLocal();
  if (saved) {
    resetBoard(saved, 'w');
    afterTurn(); // se era a vez do robô, ele joga
  } else startLocalGame();
}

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
