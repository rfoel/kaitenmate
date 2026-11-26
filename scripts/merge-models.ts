// Junta no ranking de modelos as entradas do mesmo modelo escrito de jeitos diferentes (modelKey em
// server/agents.ts), por exemplo "claude-haiku-5.5" e "claude-haiku-5-5". Sem --apply, só mostra.
//   pnpm exec sst shell --stage production -- pnpm exec tsx scripts/merge-models.ts [--apply]
//
// A entrada que fica é a da chave nova (ou a com mais partidas) e mantém o nome dela. Partidas, vitórias,
// derrotas, empates e lances inválidos somam; a nota recebe o que cada outra entrada ganhou ou perdeu
// desde a nota inicial.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { Resource } from 'sst';
import { modelKey } from '../server/agents';
import { DynamoStore } from '../server/dynamo-store';
import { START_RATING } from '../src/net/rating';

const apply = process.argv.includes('--apply');
const table = Resource.Table.name;
const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const store = new DynamoStore(table);

type ModelItem = { pk: string; sk: string; model: string; rating: number; games: number; wins: number; losses: number; draws: number; illegal: number };

const items: ModelItem[] = [];
let start: Record<string, any> | undefined;
do {
  const page = await client.send(
    new ScanCommand({
      TableName: table,
      FilterExpression: 'begins_with(pk, :p)',
      ExpressionAttributeValues: { ':p': 'MODEL#' },
      ExclusiveStartKey: start,
    }),
  );
  items.push(...((page.Items ?? []) as ModelItem[]));
  start = page.LastEvaluatedKey;
} while (start);

const groups = new Map<string, ModelItem[]>();
for (const item of items) groups.set(modelKey(item.model), [...(groups.get(modelKey(item.model)) ?? []), item]);

let changed = 0;
for (const [key, group] of groups) {
  const pk = `MODEL#${key}`;
  if (group.length === 1 && group[0].pk === pk) continue;
  changed++;
  const base = group.find((i) => i.pk === pk) ?? [...group].sort((a, b) => b.games - a.games)[0];
  const sum = (f: 'games' | 'wins' | 'losses' | 'draws' | 'illegal') => group.reduce((n, i) => n + (i[f] ?? 0), 0);
  const rating = base.rating + group.filter((i) => i !== base).reduce((n, i) => n + (i.rating - START_RATING), 0);
  const merged = { ...base, pk, rating, games: sum('games'), wins: sum('wins'), losses: sum('losses'), draws: sum('draws'), illegal: sum('illegal') };
  console.log(`${group.map((i) => `${i.pk} (${i.games} partidas, ${i.rating})`).join(' + ')} -> ${pk} "${merged.model}" (${merged.games} partidas, ${merged.rating})`);
  if (!apply) continue;
  await store.put(merged);
  for (const old of group) if (old.pk !== pk) await store.remove(old.pk, old.sk);
}
console.log(changed ? (apply ? `${changed} juntados.` : `${changed} para juntar. Rode com --apply.`) : 'Nada para juntar.');
