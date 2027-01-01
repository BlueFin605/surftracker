/**
 * Single-table data access for the API Lambda (table `TABLE_NAME`, keys `pk`/`sk`, expiry `ttl`).
 *
 * Handlers depend on the small `Db` interface, never on the AWS SDK, so tests inject the in-memory double from
 * `db-memory.ts` with `setDb()`. Key layout:
 *   location          pk=USER#{sub}         sk=LOC#{locationId}
 *   spot              pk=USER#{sub}         sk=SPOT#{spotId}
 *   rating            pk=USER#{sub}         sk=RATING#{ratingId}
 *   rating's day      pk=USER#{sub}         sk=RATINGDAY#{ratingId}
 *   profile           pk=USER#{sub}         sk=PROFILE
 *   assistant access  pk=AISET#{sub}        sk=ACCESS              (off, read or change)
 *   sign-in email     pk=AISET#{sub}        sk=ACCOUNT             (not under USER#, which crewmates' assistants may read)
 *   assistant calls   pk=AICALLS#{sub}      sk=DAY#{yyyy-mm-dd}    (count, ttl; the MCP server only adds to these, though AWS would let it do more)
 *   new places        pk=AICALLS#{sub}      sk=PLACES#{yyyy-mm-dd} (count, ttl; only those an assistant added)
 *   membership        pk=MEMBER#{sub}       sk=CREW                (which crew they are in)
 *   crew              pk=CREWREC#{crewId}   sk=CREW                (members, invites, version)
 *   crew's location   pk=CREW#{crewId}      sk=LOC#{locationId}
 *   crew's spot       pk=CREW#{crewId}      sk=SPOT#{spotId}
 *   conditions cache  pk=COND#{lat},{lon}   sk=DAY#{yyyy-mm-dd}    (ttl)
 *   lookup counter    pk=GLOBAL|AICALLS#{sub}  sk=USAGE#{yyyy-mm-dd}  (count, ttl; lookups from the web app and from an assistant)
 * The key builders put every personal record in its owner's partition, so another person's id is simply not found.
 * Which other partitions a person may read is decided in `crew.ts`, from their membership only.
 * Membership and crew records have partitions of their own because AWS access rules can only tell partitions apart: the
 * MCP server may write a person's records and a crew's places, and must not be able to rewrite who is in a crew.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

export interface Key {
  pk: string;
  sk: string;
}
/** A stored item: its key plus any attributes. */
export type Item = Key & Record<string, unknown>;

export class ConditionFailedError extends Error {
  constructor() {
    super('condition_failed');
    this.name = 'ConditionFailedError';
  }
}

/** What must hold for a write to happen: there is no such item yet, there is one, or there is one with these values. */
export type Condition = 'new' | 'exists' | Record<string, string | number>;

/** One step of a transaction. */
export type Write = ({ put: Item } | { remove: Key }) & { onlyIf: Condition };

/** Reads see every write that finished before them, so someone who has left a crew sees nothing more of it. */
export interface Db {
  getItem(pk: string, sk: string): Promise<Item | undefined>;
  /** Create or replace an item. Throws `ConditionFailedError` when a condition is given and does not hold. */
  putItem(item: Item, onlyIf?: Condition): Promise<void>;
  /** Remove an item (no error when it is already gone). */
  deleteItem(pk: string, sk: string): Promise<void>;
  /** Every item in a partition whose sk starts with `skPrefix`, in sk order. */
  queryItems(pk: string, skPrefix: string): Promise<Item[]>;
  /** Atomically add `by` to the item's `count` (creating it), set `ttl` (epoch seconds) and return the new count. */
  addToCounter(pk: string, sk: string, by: number, ttl: number): Promise<number>;
  /** All of the writes or none of them. Throws `ConditionFailedError` when one of the conditions does not hold. */
  transact(writes: readonly Write[]): Promise<void>;
}

export const LOCATION_PREFIX = 'LOC#';
export const SPOT_PREFIX = 'SPOT#';
export const RATING_PREFIX = 'RATING#';

export const userPk = (sub: string): string => `USER#${sub}`;
export const crewPk = (crewId: string): string => `CREW#${crewId}`;
/** Places belong to a person or to a crew, so their keys take the partition. */
export const locationKey = (pk: string, id: string): Key => ({ pk, sk: `${LOCATION_PREFIX}${id}` });
export const spotKey = (pk: string, id: string): Key => ({ pk, sk: `${SPOT_PREFIX}${id}` });
export const crewKey = (crewId: string): Key => ({ pk: `CREWREC#${crewId}`, sk: 'CREW' });
export const membershipKey = (sub: string): Key => ({ pk: `MEMBER#${sub}`, sk: 'CREW' });
export const ratingKey = (sub: string, id: string): Key => ({ pk: userPk(sub), sk: `${RATING_PREFIX}${id}` });
/** Outside RATING_PREFIX, so listing ratings does not read their days. */
/** `db` for reading only: any write is a mistake, and fails. */
export function readOnly(db: Db): Db {
  const refuse = async (): Promise<never> => {
    throw new Error('Nothing may be written here');
  };
  return {
    getItem: (pk, sk) => db.getItem(pk, sk),
    queryItems: (pk, skPrefix) => db.queryItems(pk, skPrefix),
    putItem: refuse,
    deleteItem: refuse,
    addToCounter: refuse,
    transact: refuse,
  };
}

export const ratingDayKey = (sub: string, id: string): Key => ({ pk: userPk(sub), sk: `RATINGDAY#${id}` });

export const assistantKey = (sub: string): Key => ({ pk: `AISET#${sub}`, sk: 'ACCESS' });
export const accountKey = (sub: string): Key => ({ pk: assistantKey(sub).pk, sk: 'ACCOUNT' });

/** Calls an assistant made for a person on one UTC day. */
export const assistantCallsKey = (sub: string, utcDate: string): Key => ({ pk: `AICALLS#${sub}`, sk: `DAY#${utcDate}` });
/** Places an assistant added for a person on one UTC day. */
export const assistantPlacesKey = (sub: string, utcDate: string): Key => ({ pk: assistantCallsKey(sub, utcDate).pk, sk: `PLACES#${utcDate}` });

export const profileKey = (sub: string): Key => ({ pk: userPk(sub), sk: 'PROFILE' });

/** Coordinates to 0.01 degrees (about 1 km), well inside the source's own grid of several kilometres. */
const round = (degrees: number): string => {
  const fixed = degrees.toFixed(2);
  return fixed === '-0.00' ? '0.00' : fixed;
};
export const conditionsKey = (lat: number, lon: number, date: string): Key => ({ pk: `COND#${round(lat)},${round(lon)}`, sk: `DAY#${date}` });

/**
 * Lookup counter for one UTC day: of one person, or of the whole app when `sub` is undefined. A person's is beside their
 * assistant calls, as Read only may not write in their own partition.
 */
export const usageKey = (sub: string | undefined, utcDate: string): Key => ({
  pk: sub === undefined ? 'GLOBAL' : assistantCallsKey(sub, utcDate).pk,
  sk: `USAGE#${utcDate}`,
});

function toExpression(onlyIf: Condition) {
  if (typeof onlyIf === 'string') return { ConditionExpression: onlyIf === 'new' ? 'attribute_not_exists(pk)' : 'attribute_exists(pk)' };
  const fields = Object.entries(onlyIf);
  return {
    ConditionExpression: fields.map(([name]) => `#${name} = :${name}`).join(' AND '),
    ExpressionAttributeNames: Object.fromEntries(fields.map(([name]) => [`#${name}`, name])),
    ExpressionAttributeValues: Object.fromEntries(fields.map(([name, value]) => [`:${name}`, value])),
  };
}

function toTransactItem(tableName: string, write: Write) {
  const condition = toExpression(write.onlyIf);
  return 'put' in write
    ? { Put: { TableName: tableName, Item: write.put, ...condition } }
    : { Delete: { TableName: tableName, Key: write.remove, ...condition } };
}

/** True when a condition did not hold, or another write to the same item was under way. */
function isClash(err: unknown): boolean {
  if (!(err instanceof Error) || err.name !== 'TransactionCanceledException') return false;
  const reasons = (err as { CancellationReasons?: { Code?: string }[] }).CancellationReasons ?? [];
  return reasons.some((r) => r.Code === 'ConditionalCheckFailed' || r.Code === 'TransactionConflict');
}

/** DynamoDB-backed `Db`. The SDK itself honours `AWS_ENDPOINT_URL` for local development. */
export function createDynamoDb(tableName = process.env.TABLE_NAME ?? '', client?: DynamoDBDocumentClient): Db {
  const doc = client ?? DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
  return {
    async getItem(pk, sk) {
      const res = await doc.send(new GetCommand({ TableName: tableName, Key: { pk, sk }, ConsistentRead: true }));
      return res.Item as Item | undefined;
    },
    async putItem(item, onlyIf) {
      try {
        await doc.send(new PutCommand({ TableName: tableName, Item: item, ...(onlyIf && toExpression(onlyIf)) }));
      } catch (err) {
        if (err instanceof Error && err.name === 'ConditionalCheckFailedException') throw new ConditionFailedError();
        throw err;
      }
    },
    async deleteItem(pk, sk) {
      await doc.send(new DeleteCommand({ TableName: tableName, Key: { pk, sk } }));
    },
    async queryItems(pk, skPrefix) {
      const items: Item[] = [];
      let start: Record<string, unknown> | undefined;
      do {
        const res = await doc.send(
          new QueryCommand({
            TableName: tableName,
            KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
            ExpressionAttributeValues: { ':pk': pk, ':prefix': skPrefix },
            ExclusiveStartKey: start,
            ConsistentRead: true,
          }),
        );
        items.push(...((res.Items ?? []) as Item[]));
        start = res.LastEvaluatedKey;
      } while (start);
      return items;
    },
    async addToCounter(pk, sk, by, ttl) {
      const res = await doc.send(
        new UpdateCommand({
          TableName: tableName,
          Key: { pk, sk },
          UpdateExpression: 'ADD #count :by SET #ttl = :ttl',
          ExpressionAttributeNames: { '#count': 'count', '#ttl': 'ttl' },
          ExpressionAttributeValues: { ':by': by, ':ttl': ttl },
          ReturnValues: 'UPDATED_NEW',
        }),
      );
      const count: unknown = res.Attributes?.count;
      if (typeof count !== 'number') throw new Error('counter update returned no count');
      return count;
    },
    async transact(writes) {
      try {
        await doc.send(new TransactWriteCommand({ TransactItems: writes.map((write) => toTransactItem(tableName, write)) }));
      } catch (err) {
        if (isClash(err)) throw new ConditionFailedError();
        throw err;
      }
    },
  };
}

let current: Db | undefined;

/** The process-wide Db, created from the environment on first use. */
export function getDb(): Db {
  return (current ??= createDynamoDb());
}

/** Test hook: use this Db (undefined goes back to the default). */
export function setDb(db: Db | undefined): void {
  current = db;
}
