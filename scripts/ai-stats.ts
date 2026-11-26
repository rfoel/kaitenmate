// Estatísticas das partidas contra o robô, para calibrar a IA (src/engine/ai.ts).
//   pnpm exec sst shell --stage production -- pnpm exec tsx scripts/ai-stats.ts [meses=3] [--export partidas.jsonl]
//
// Por dificuldade: partidas, % de vitórias do jogador e do robô, empates e duração média (lances).
// --export grava as partidas completas (seed + lances, uma por linha) para refazer com replay() e
// ver onde a IA errou. Só conta partidas das regras atuais (RULES_VERSION).
import { writeFileSync } from 'node:fs';
import type { Store } from '../server/app';
import { RULES_VERSION } from '../src/engine/replay';

export interface LevelStats {
  games: number;
  playerWins: number;
  robotWins: number;
  draws: number;
  avgPlies: number;
}

/** Meses "AAAA-MM" de agora para trás. */
export function lastMonths(n: number, now = new Date()): string[] {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    return d.toISOString().slice(0, 7);
  });
}

export async function robotStats(store: Store, months: string[]) {
  const rows = (await Promise.all(months.map((m) => store.query(`ROBOT#${m}`)))).flat().filter((r) => r.rules === RULES_VERSION);
  const byLevel: Record<string, LevelStats> = {};
  for (const r of rows) {
    const s = (byLevel[r.difficulty as string] ??= { games: 0, playerWins: 0, robotWins: 0, draws: 0, avgPlies: 0 });
    s.games++;
    if (r.winner === 'w') s.playerWins++;
    else if (r.winner === 'b') s.robotWins++;
    else s.draws++;
    s.avgPlies += ((r.plies as number) - s.avgPlies) / s.games;
  }
  return { rows, byLevel };
}

async function main() {
  const { Resource } = await import('sst');
  const { DynamoStore } = await import('../server/dynamo-store');
  const store = new DynamoStore(Resource.Table.name);
  const months = lastMonths(Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 3));
  const { rows, byLevel } = await robotStats(store, months);

  console.log(`Partidas contra o robô (${months.at(-1)} a ${months[0]}, regras v${RULES_VERSION}): ${rows.length}\n`);
  const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : '-');
  console.table(
    Object.fromEntries(
      ['easy', 'medium', 'hard', 'mixed']
        .filter((l) => byLevel[l])
        .map((l) => {
          const s = byLevel[l];
          return [l, { partidas: s.games, 'jogador vence': pct(s.playerWins, s.games), 'robô vence': pct(s.robotWins, s.games), empates: pct(s.draws, s.games), 'lances (média)': Math.round(s.avgPlies) }];
        }),
    ),
  );

  const i = process.argv.indexOf('--export');
  if (i >= 0) {
    const file = process.argv[i + 1] ?? 'partidas-robo.jsonl';
    const games = await Promise.all(rows.map((r) => store.get(`GAME#${(r.sk as string).split('#')[1]}`, 'GAME')));
    writeFileSync(file, games.filter(Boolean).map((g) => g!.game as string).join('\n') + '\n');
    console.log(`\n${games.length} partidas em ${file}`);
  }
}

if (process.argv[1]?.endsWith('ai-stats.ts')) main();
