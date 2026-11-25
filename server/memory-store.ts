// Store em memória para o servidor Node (server/index.ts). Mesmo comportamento do DynamoDB,
// inclusive as condições de escrita. Reiniciar o servidor apaga tudo (salas, contas, ranking).
import type { Cond, Item, Store } from './app';

const keyOf = (pk: string, sk: string) => `${pk}\u0000${sk}`;
const clone = <T>(v: T): T => structuredClone(v);

function matches(cur: Item | undefined, cond?: Cond): boolean {
  if (!cond) return true;
  if ('absent' in cond) return !cur;
  if ('exists' in cond) return !!cur;
  return !!cur && cur[cond.field] === cond.equals;
}

export class MemoryStore implements Store {
  private items = new Map<string, Item>();

  async get(pk: string, sk: string) {
    const it = this.items.get(keyOf(pk, sk));
    return it ? clone(it) : null;
  }

  async put(item: Item, cond?: Cond) {
    const k = keyOf(item.pk, item.sk);
    if (!matches(this.items.get(k), cond)) return false;
    this.items.set(k, clone(item));
    return true;
  }

  async remove(pk: string, sk: string, cond?: Cond) {
    const k = keyOf(pk, sk);
    if (!matches(this.items.get(k), cond)) return false;
    this.items.delete(k);
    return true;
  }

  async update(pk: string, sk: string, change: { add?: Record<string, number>; set?: Record<string, unknown> }) {
    const k = keyOf(pk, sk);
    const it: Item = this.items.get(k) ?? { pk, sk };
    for (const [f, n] of Object.entries(change.add ?? {})) it[f] = ((it[f] as number) ?? 0) + n;
    Object.assign(it, change.set ?? {});
    this.items.set(k, it);
    return clone(it);
  }

  async query(pk: string) {
    return [...this.items.values()].filter((it) => it.pk === pk).map(clone);
  }

  async page(pk: string, limit: number, before?: string) {
    return [...this.items.values()]
      .filter((it) => it.pk === pk && (before === undefined || it.sk < before))
      .sort((a, b) => (a.sk < b.sk ? 1 : a.sk > b.sk ? -1 : 0))
      .slice(0, limit)
      .map(clone);
  }

  async takeAll(keys: { pk: string; sk: string }[]) {
    if (!keys.every(({ pk, sk }) => this.items.has(keyOf(pk, sk)))) return false;
    for (const { pk, sk } of keys) this.items.delete(keyOf(pk, sk));
    return true;
  }

  private ranked(board: string) {
    return [...this.items.values()].filter((it) => it.lb === board);
  }

  async topRated(limit: number, board = 'LB') {
    return this.ranked(board)
      .sort((a, b) => (b.rating as number) - (a.rating as number))
      .slice(0, limit)
      .map(clone);
  }

  async countAbove(rating: number, board = 'LB') {
    return this.ranked(board).filter((it) => (it.rating as number) > rating).length;
  }
}
