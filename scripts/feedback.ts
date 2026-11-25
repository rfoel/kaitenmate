// Feedback dos jogadores (site) e, no futuro, dos agentes de IA (MCP).
//   npm run feedback -- [meses=1] [--json]
//
// Mostra do mais novo para o mais antigo: quando, de onde (web/agent), tipo, quem e o texto.
// --json imprime um por linha (JSONL), para filtrar ou mandar para outra ferramenta.
import type { Item, Store } from '../server/app';
import { lastMonths } from './ai-stats';

export async function listFeedback(store: Store, months: string[]): Promise<Item[]> {
  const rows = (await Promise.all(months.map((m) => store.query(`FEEDBACK#${m}`)))).flat();
  return rows.sort((a, b) => (a.sk < b.sk ? 1 : -1));
}

async function main() {
  const { Resource } = await import('sst');
  const { DynamoStore } = await import('../server/dynamo-store');
  const store = new DynamoStore(Resource.Table.name);
  const months = lastMonths(Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 1));
  const rows = await listFeedback(store, months);

  if (process.argv.includes('--json')) {
    for (const r of rows) {
      const { pk, sk, context, ...rest } = r;
      console.log(JSON.stringify({ ...rest, context: JSON.parse((context as string) || '{}') }));
    }
    return;
  }
  console.log(`Feedback (${months.at(-1)} a ${months[0]}): ${rows.length}\n`);
  for (const r of rows) {
    const who = (r.username as string) || (r.agent as string) || (r.userId ? 'conta sem username' : 'convidado');
    const when = new Date(r.at as number).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    console.log(`── ${when} · ${r.source} · ${r.kind} · ${who} · v${r.version}${r.contact ? ` · ${r.contact}` : ''}`);
    console.log(String(r.text).replace(/^/gm, '   '));
    const ctx = Object.entries(JSON.parse((r.context as string) || '{}'));
    if (ctx.length) console.log(`   [${ctx.map(([k, v]) => `${k}=${v}`).join(' ')}]`);
    console.log();
  }
}

if (process.argv[1]?.endsWith('feedback.ts')) main();
