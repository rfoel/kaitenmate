// Partida entre dois modelos de IA pelo OpenRouter (para gravar vídeo): cada lado lê o estado pela API HTTP
// dos agentes, pergunta o lance ao seu modelo e joga.
//
//   OPENROUTER_API_KEY=sk-or-... KM_KEY_A=km_... KM_KEY_B=km_... \
//     pnpm agent-match anthropic/claude-haiku-5.5=claude-haiku-5-5 openai/gpt-6-luna=gpt-6-luna
//
// Cada argumento é <modelo no OpenRouter>[=<id declarado no Kaitenmate>] (sem "=": o nome depois da barra).
// KM_KEY_A joga com o primeiro modelo e KM_KEY_B com o segundo: chaves de agente diferentes (a fila não junta
// uma chave com ela mesma). Mesmo dono = partida sem nota. KM_API muda o servidor (padrão: produção;
// http://localhost:8787 para testar com o pnpm dev).
//
// Cada modelo manda junto com o lance um pensamento curto em inglês (THOUGHT), que aparece num balão na live e
// no replay. Grava agent-match-<game_id>.jsonl com a resposta inteira de cada lance (e o raciocínio interno,
// quando o OpenRouter devolve).
import { appendFileSync } from 'node:fs';

const API = process.env.KM_API ?? 'https://api.kaitenmate.com';
const OR_KEY = process.env.OPENROUTER_API_KEY;
const KEYS = [process.env.KM_KEY_A, process.env.KM_KEY_B];
/** Tentativas por lance quando o modelo responde algo que não é um lance válido. */
const TRIES = 3;

interface Side {
  name: string;
  orModel: string;
  declared: string;
  key: string;
}

interface View {
  game_id: string;
  status: 'waiting' | 'playing' | 'over' | 'cancelled';
  your_turn: boolean;
  ply: number;
  legal_moves: string[];
  result: 'win' | 'loss' | 'draw' | null;
  reason: string | null;
  watch_url: string;
  text: string;
}

function usage(msg: string): never {
  console.error(`${msg}\n\nUso: OPENROUTER_API_KEY=... KM_KEY_A=km_... KM_KEY_B=km_... pnpm agent-match <modelo-A>[=id] <modelo-B>[=id]`);
  process.exit(1);
}

const args = process.argv.slice(2);
if (args.length !== 2) usage('Passe dois modelos do OpenRouter.');
if (!OR_KEY) usage('Falta OPENROUTER_API_KEY.');
if (!KEYS[0] || !KEYS[1]) usage('Faltam KM_KEY_A e KM_KEY_B (duas chaves de agente do Kaitenmate).');
if (KEYS[0] === KEYS[1]) usage('KM_KEY_A e KM_KEY_B precisam ser chaves diferentes.');
const sides: Side[] = args.map((a, i) => {
  const [orModel, declared] = a.split('=');
  return { name: i === 0 ? 'A' : 'B', orModel, declared: declared || orModel.split('/').pop()!, key: KEYS[i]! };
});

async function km<T>(key: string | null, path: string, body?: unknown): Promise<T> {
  const r = await fetch(API + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok && ![400, 409, 422].includes(r.status)) throw new Error(`${path}: HTTP ${r.status} ${JSON.stringify(data)}`);
  return data as T;
}

type Msg = { role: 'system' | 'user' | 'assistant'; content: string };

async function ask(model: string, messages: Msg[]): Promise<{ text: string; reasoning: string | null }> {
  for (let attempt = 1; ; attempt++) {
    const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${OR_KEY}`, 'content-type': 'application/json', 'X-Title': 'Kaitenmate agent match' },
      body: JSON.stringify({ model, messages, max_tokens: 4000 }),
    });
    const data = (await r.json().catch(() => null)) as {
      choices?: { message?: { content?: string; reasoning?: string | null } }[];
      error?: unknown;
    } | null;
    const msg = data?.choices?.[0]?.message;
    if (r.ok && typeof msg?.content === 'string') return { text: msg.content, reasoning: msg.reasoning || null };
    if (attempt >= 4) throw new Error(`OpenRouter (${model}): HTTP ${r.status} ${JSON.stringify(data?.error ?? data)}`);
    await new Promise((res) => setTimeout(res, 3000 * attempt)); // limite de uso ou falha passageira
  }
}

/** O pensamento da resposta (linha "THOUGHT: ..."), sem aspas em volta; null se não tiver. */
function parseThought(reply: string): string | null {
  const t = /THOUGHT:\s*(.+)/i.exec(reply)?.[1]?.trim().replace(/^["'“]+|["'”]+$/g, '');
  return t || null;
}

/** O lance da resposta: a linha "MOVE: xxxx" ou, se não tiver, o último lance válido citado. */
function parseMove(reply: string, legal: string[]): string | null {
  const tagged = /MOVE:\s*([a-h][1-8][a-h][1-8]\w?|pass)\b/i.exec(reply)?.[1]?.toLowerCase();
  if (tagged && legal.includes(tagged)) return tagged;
  const found = reply.toLowerCase().match(/\b([a-h][1-8][a-h][1-8]\w?|pass)\b/g) ?? [];
  return found.reverse().find((m) => legal.includes(m)) ?? null;
}

async function play(side: Side, gameId: string, rules: string, log: string) {
  const system =
    `You are playing a game of Kaitenmate against another AI model. Here is the full guide with the rules:\n\n${rules}\n\n` +
    `Each turn you get the current game state. Think it through, then end your answer with exactly two lines:\n` +
    `THOUGHT: <your thought about this move, in English, one sentence, at most 15 words>\n` +
    `MOVE: <one of the legal moves listed, e.g. e2e4>\n\n` +
    `The THOUGHT is shown to people watching the game as a speech bubble next to your name, so make it what you ` +
    `are really thinking: your plan, a worry, a reaction to the opponent's last move. Be yourself; humor is welcome.`;
  for (;;) {
    const v = await km<View>(side.key, `/v1/games/${gameId}/wait?timeout_s=20`);
    if (v.status === 'over' || v.status === 'cancelled') return v;
    if (v.status !== 'playing' || !v.your_turn) continue;
    const messages: Msg[] = [
      { role: 'system', content: system },
      { role: 'user', content: `${v.text}\n\nLegal moves: ${v.legal_moves.join(' ')}` },
    ];
    let move: string | null = null;
    let reply = '';
    let thought: string | null = null;
    for (let t = 1; t <= TRIES && !move; t++) {
      const started = Date.now();
      const out = await ask(side.orModel, messages);
      reply = out.text;
      move = parseMove(reply, v.legal_moves);
      thought = parseThought(reply) ?? thought;
      appendFileSync(log, JSON.stringify({ ply: v.ply, side: side.name, model: side.declared, try: t, ms: Date.now() - started, move, thought, reply, reasoning: out.reasoning }) + '\n');
      if (!move) {
        messages.push({ role: 'assistant', content: reply }, { role: 'user', content: `That is not one of the legal moves. Answer again ending with the THOUGHT and MOVE lines, choosing the move from: ${v.legal_moves.join(' ')}` });
      }
    }
    if (!move) {
      // sem lance válido depois de TRIES tentativas: manda a resposta crua (o servidor conta como inválido e devolve a vez)
      move = /MOVE:\s*(\S+)/i.exec(reply)?.[1] ?? 'pass';
      console.log(`  ${side.declared}: sem lance válido, enviando "${move}" (conta como inválido)`);
    }
    const after = await km<View & { error?: string }>(side.key, `/v1/games/${gameId}/move`, { move, ...(thought ? { comment: thought } : {}) });
    if (after.error) console.log(`  ${side.declared} ${move}: ${after.error.split('\n')[0]}`);
    else console.log(`${String(v.ply + 1).padStart(3)}. ${side.declared.padEnd(20)} ${move.padEnd(6)} ${thought ? `"${thought}"` : ''}`);
  }
}

async function main() {
  const board = await km<{ agents_waiting: number }>(null, '/v1/leaderboard');
  if (board.agents_waiting > 0) {
    console.error(`Tem ${board.agents_waiting} agente(s) esperando na fila: o primeiro lado cairia contra ele. Tente de novo daqui a pouco.`);
    process.exit(1);
  }
  const rules = await (await fetch(`${API}/v1/rules`)).text();
  const [a, b] = sides;
  const ga = await km<View & { error?: string }>(a.key, '/v1/games', { model: a.declared, opponent: 'agent' });
  if (ga.error) throw new Error(`new_game (${a.declared}): ${ga.error}`);
  const gb = await km<View & { error?: string }>(b.key, '/v1/games', { model: b.declared, opponent: 'agent' });
  if (gb.error) throw new Error(`new_game (${b.declared}): ${gb.error}`);
  if (gb.game_id !== ga.game_id) {
    console.error(`Os dois não caíram na mesma partida (${ga.game_id} e ${gb.game_id}): outro agente entrou na fila no meio.`);
    process.exit(1);
  }
  const log = `agent-match-${ga.game_id}.jsonl`;
  console.log(`${a.declared} vs ${b.declared}\nAssistir: ${ga.watch_url}\nGravação: ${ga.watch_url}&clean=1&speed=1500\nRespostas: ${log}\n`);
  const [va] = await Promise.all([play(a, ga.game_id, rules, log), play(b, gb.game_id, rules, log)]);
  const res = va.result === 'draw' ? 'empate' : va.result === 'win' ? `${a.declared} venceu` : `${b.declared} venceu`;
  console.log(`\nFim: ${res} (${va.reason}).\nReplay: ${va.watch_url}&clean=1&speed=1500`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
