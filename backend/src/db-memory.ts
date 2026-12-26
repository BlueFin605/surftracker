import { ConditionFailedError, type Condition, type Db, type Item, type Key } from './db';

function stripUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripUndefined);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, stripUndefined(v)]),
  );
}

/**
 * In-memory `Db` test double. Like DynamoDB it drops undefined attributes, returns copies and sorts by sk.
 * Unlike DynamoDB it has no size limits, no paging and no expiry, so callers must check `ttl` themselves.
 */
export function createMemoryDb(): Db & { items: Map<string, Item> } {
  const items = new Map<string, Item>();
  const id = (pk: string, sk: string): string => `${pk}\u0000${sk}`;
  const check = ({ pk, sk }: Key, onlyIf: Condition): void => {
    const existing = items.get(id(pk, sk));
    const holds = typeof onlyIf === 'string' ? (onlyIf === 'exists') === (existing !== undefined) : Object.entries(onlyIf).every(([name, value]) => existing?.[name] === value);
    if (!holds) throw new ConditionFailedError();
  };
  return {
    items,
    getItem: async (pk, sk) => structuredClone(items.get(id(pk, sk))),
    putItem: async (item, onlyIf) => {
      if (onlyIf) check(item, onlyIf);
      items.set(id(item.pk, item.sk), stripUndefined(structuredClone(item)) as Item);
    },
    deleteItem: async (pk, sk) => {
      items.delete(id(pk, sk));
    },
    queryItems: async (pk, skPrefix) =>
      [...items.values()]
        .filter((i) => i.pk === pk && i.sk.startsWith(skPrefix))
        .sort((a, b) => (a.sk < b.sk ? -1 : 1))
        .map((i) => structuredClone(i)),
    addToCounter: async (pk, sk, by, ttl) => {
      const previous = items.get(id(pk, sk))?.count;
      const count = (typeof previous === 'number' ? previous : 0) + by;
      items.set(id(pk, sk), { pk, sk, count, ttl });
      return count;
    },
    transact: async (writes) => {
      for (const write of writes) check('put' in write ? write.put : write.remove, write.onlyIf);
      for (const write of writes) {
        if ('put' in write) items.set(id(write.put.pk, write.put.sk), stripUndefined(structuredClone(write.put)) as Item);
        else items.delete(id(write.remove.pk, write.remove.sk));
      }
    },
  };
}
