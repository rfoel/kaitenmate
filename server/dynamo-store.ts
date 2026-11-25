// Store no DynamoDB (Lambda). Tabela única pk/sk + índice Leaderboard (lb, rating). Ver sst.config.ts.
import { ConditionalCheckFailedException, DynamoDBClient, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  QueryCommandInput,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { Cond, Item, Store } from './app';

function condition(cond?: Cond) {
  if (!cond) return {};
  if ('absent' in cond) return { ConditionExpression: 'attribute_not_exists(pk)' };
  if ('exists' in cond) return { ConditionExpression: 'attribute_exists(pk)' };
  return {
    ConditionExpression: '#cf = :cv',
    ExpressionAttributeNames: { '#cf': cond.field },
    ExpressionAttributeValues: { ':cv': cond.equals },
  };
}

/** false se a condição falhou; outros erros sobem. */
async function guarded(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return true;
  } catch (e) {
    if (e instanceof ConditionalCheckFailedException || e instanceof TransactionCanceledException) return false;
    throw e;
  }
}

export class DynamoStore implements Store {
  private db = DynamoDBDocumentClient.from(new DynamoDBClient({}));

  constructor(private table: string) {}

  async get(pk: string, sk: string) {
    const r = await this.db.send(new GetCommand({ TableName: this.table, Key: { pk, sk }, ConsistentRead: true }));
    return (r.Item as Item) ?? null;
  }

  put(item: Item, cond?: Cond) {
    return guarded(() => this.db.send(new PutCommand({ TableName: this.table, Item: item, ...condition(cond) })));
  }

  remove(pk: string, sk: string, cond?: Cond) {
    return guarded(() => this.db.send(new DeleteCommand({ TableName: this.table, Key: { pk, sk }, ...condition(cond) })));
  }

  async update(pk: string, sk: string, change: { add?: Record<string, number>; set?: Record<string, unknown> }) {
    const names: Record<string, string> = {};
    const values: Record<string, unknown> = {};
    const parts: string[] = [];
    const adds = Object.entries(change.add ?? {}).map(([f, n], i) => {
      names[`#a${i}`] = f;
      values[`:a${i}`] = n;
      return `#a${i} :a${i}`;
    });
    const sets = Object.entries(change.set ?? {}).map(([f, v], i) => {
      names[`#s${i}`] = f;
      values[`:s${i}`] = v;
      return `#s${i} = :s${i}`;
    });
    if (adds.length) parts.push(`ADD ${adds.join(', ')}`);
    if (sets.length) parts.push(`SET ${sets.join(', ')}`);
    const r = await this.db.send(
      new UpdateCommand({
        TableName: this.table,
        Key: { pk, sk },
        UpdateExpression: parts.join(' '),
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
        ReturnValues: 'ALL_NEW',
      }),
    );
    return r.Attributes as Item;
  }

  private async queryAll(input: Omit<QueryCommandInput, 'TableName'>) {
    const items: Item[] = [];
    let count = 0;
    let start: Record<string, unknown> | undefined;
    do {
      const r = await this.db.send(new QueryCommand({ TableName: this.table, ...input, ExclusiveStartKey: start }));
      items.push(...((r.Items as Item[]) ?? []));
      count += r.Count ?? 0;
      start = r.LastEvaluatedKey;
    } while (start);
    return { items, count };
  }

  async query(pk: string) {
    return (await this.queryAll({ KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': pk }, ConsistentRead: true })).items;
  }

  async page(pk: string, limit: number, before?: string) {
    const r = await this.db.send(
      new QueryCommand({
        TableName: this.table,
        KeyConditionExpression: before === undefined ? 'pk = :pk' : 'pk = :pk AND sk < :b',
        ExpressionAttributeValues: before === undefined ? { ':pk': pk } : { ':pk': pk, ':b': before },
        ScanIndexForward: false,
        Limit: limit,
      }),
    );
    return (r.Items as Item[]) ?? [];
  }

  takeAll(keys: { pk: string; sk: string }[]) {
    return guarded(() =>
      this.db.send(
        new TransactWriteCommand({
          TransactItems: keys.map((Key) => ({
            Delete: { TableName: this.table, Key, ConditionExpression: 'attribute_exists(pk)' },
          })),
        }),
      ),
    );
  }

  async topRated(limit: number, board = 'LB') {
    const r = await this.db.send(
      new QueryCommand({
        TableName: this.table,
        IndexName: 'Leaderboard',
        KeyConditionExpression: 'lb = :lb',
        ExpressionAttributeValues: { ':lb': board },
        ScanIndexForward: false,
        Limit: limit,
      }),
    );
    return (r.Items as Item[]) ?? [];
  }

  async countAbove(rating: number, board = 'LB') {
    const r = await this.queryAll({
      IndexName: 'Leaderboard',
      KeyConditionExpression: 'lb = :lb AND rating > :r',
      ExpressionAttributeValues: { ':lb': board, ':r': rating },
      Select: 'COUNT',
    });
    return r.count;
  }
}
