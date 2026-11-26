// Equilíbrio entre as cores: robô contra robô, mesma dificuldade dos dois lados, e a taxa de vitória por cor.
// Serve para ver se a esteira dá vantagem às brancas (ela anda depois do lance das pretas, então as brancas
// reagem primeiro ao tabuleiro empurrado) e para testar regras alternativas antes de mudar o jogo.
//
//   npx tsx scripts/balance.ts [--games 300] [--level medium] [--style random|competitive|both]
//                              [--rules round,split,alternate,kingsafe] [--workers 8] [--seed 1]
//
// Regras (Config.conveyorTiming / kingSafePush em src/engine/game.ts):
//   split      a atual (regras v2): a metade das pretas anda depois do lance das brancas, a das brancas depois
//              do lance das pretas
//   round      a das regras v1: a esteira inteira anda depois do lance das pretas
//   alternate  a esteira inteira anda ora depois das brancas, ora depois das pretas
//   kingsafe   a v1, mas o empurrão nunca leva o rei para uma casa atacada
//   pawns      a atual, mas o aleatório começa com rei + 3 peões (regras v2) em vez do começo sorteado (v3)
//
// Os mesmos seeds valem para todas as regras (partidas pareadas) e o sorteio do robô também usa seed,
// então rodar de novo com os mesmos argumentos dá o mesmo resultado.
import { fork } from 'node:child_process';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { chooseMove, Difficulty } from '../src/engine/ai';
import { applyMove, Config, configFor, GameStyle, newGame, Winner } from '../src/engine/game';

const RULES = {
  split: { conveyorTiming: 'split' },
  round: { conveyorTiming: 'round' },
  alternate: { conveyorTiming: 'alternate' },
  kingsafe: { conveyorTiming: 'round', kingSafePush: true },
  pawns: { conveyorTiming: 'split', randomStart: false },
} satisfies Record<string, Partial<Config>>;
type Rule = keyof typeof RULES;

interface Job {
  rule: Rule;
  style: GameStyle;
  level: Difficulty;
  seed: number;
}
interface Result extends Job {
  winner: Winner;
  plies: number;
}

/** mulberry32, para o sorteio do robô (chooseMove usa Math.random) ser reproduzível. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    let t = (a = (a + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function play(job: Job): Result {
  Math.random = seeded(job.seed ^ 0x9e3779b9);
  let s = newGame(job.seed, { ...configFor(job.style), ...RULES[job.rule] });
  while (!s.winner) s = applyMove(s, chooseMove(s, job.level));
  return { ...job, winner: s.winner, plies: s.ply };
}

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

async function main() {
  const games = Number(arg('games', '300'));
  const level = arg('level', 'medium') as Difficulty;
  const styleArg = arg('style', 'random');
  const styles: GameStyle[] = styleArg === 'both' ? ['random', 'competitive'] : [styleArg as GameStyle];
  const rules = arg('rules', 'round,split').split(',') as Rule[];
  const workers = Number(arg('workers', String(Math.max(1, cpus().length - 1))));
  const seed0 = Number(arg('seed', '1'));
  for (const r of rules) if (!(r in RULES)) throw new Error(`regra desconhecida: ${r} (use ${Object.keys(RULES).join(', ')})`);

  const jobs: Job[] = [];
  for (let i = 0; i < games; i++)
    for (const style of styles) for (const rule of rules) jobs.push({ rule, style, level, seed: (seed0 * 1_000_003 + i) >>> 0 });

  console.log(`${jobs.length} partidas (${games} por regra e estilo), robô ${level} contra robô ${level}, ${workers} processos\n`);
  const results: Result[] = [];
  const started = Date.now();
  let next = 0;
  const self = fileURLToPath(import.meta.url);

  await Promise.all(
    Array.from({ length: Math.min(workers, jobs.length) }, () => {
      const child = fork(self, [], { env: { ...process.env, BALANCE_WORKER: '1' }, execArgv: ['--import', 'tsx'] });
      return new Promise<void>((resolve, reject) => {
        const feed = () => child.send(next < jobs.length ? jobs[next++] : 'done');
        child.on('message', (r: Result) => {
          results.push(r);
          if (results.length % 50 === 0 || results.length === jobs.length) {
            const secs = (Date.now() - started) / 1000;
            process.stderr.write(`\r${results.length}/${jobs.length} em ${secs.toFixed(0)} s`);
          }
          feed();
        });
        child.on('exit', (code) => (code ? reject(new Error(`processo saiu com ${code}`)) : resolve()));
        feed();
      });
    }),
  );
  process.stderr.write('\n\n');
  report(results, styles, rules);
}

// ---------- relatório ----------

/** Intervalo de 95% (Wilson) para uma proporção. */
function wilson(k: number, n: number): [number, number] {
  if (!n) return [0, 1];
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [c - h, c + h];
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

function report(results: Result[], styles: GameStyle[], rules: Rule[]) {
  const rows: string[][] = [['estilo', 'regra', 'partidas', 'brancas', 'pretas', 'empates', 'brancas entre decididas (IC 95%)', 'lances']];
  for (const style of styles)
    for (const rule of rules) {
      const rs = results.filter((r) => r.style === style && r.rule === rule);
      const w = rs.filter((r) => r.winner === 'w').length;
      const b = rs.filter((r) => r.winner === 'b').length;
      const d = rs.length - w - b;
      const [lo, hi] = wilson(w, w + b);
      const plies = rs.reduce((a, r) => a + r.plies, 0) / (rs.length || 1);
      rows.push([style, rule, String(rs.length), pct(w / rs.length), pct(b / rs.length), pct(d / rs.length), `${pct(w / (w + b || 1))} (${pct(lo)}–${pct(hi)})`, plies.toFixed(0)]);
    }
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  for (const [i, r] of rows.entries()) {
    console.log(r.map((c, j) => (j < 2 ? c.padEnd(widths[j]) : c.padStart(widths[j]))).join('  '));
    if (i === 0) console.log(widths.map((w) => '-'.repeat(w)).join('  '));
  }
  console.log('\nO intervalo inteiro acima de 55% = vantagem das brancas que vem da regra, não do acaso.');
}

// ---------- entrada: o processo filho joga o que o pai mandar ----------

if (process.env.BALANCE_WORKER) {
  process.on('message', (job: Job | 'done') => {
    if (job === 'done') return process.exit(0);
    process.send!(play(job));
  });
} else {
  await main();
}
