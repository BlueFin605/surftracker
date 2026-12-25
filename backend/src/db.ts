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
 *   conditions cache  pk=COND#{lat},{lon}   sk=DAY#{yyyy-mm-dd}    (ttl)
 *   lookup counter    pk=GLOBAL|USER#{sub}  sk=USAGE#{yyyy-mm-dd}  (count, ttl)
 * The key builders put every personal record in its owner's partition, so another person's id is simply not found.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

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

export interface Db {
  getItem(pk: string, sk: string): Promise<Item | undefined>;
  /** Create or replace an item. With `mustExist`, throws `ConditionFailedError` when there is nothing to replace. */
  putItem(item: Item, options?: { mustExist?: boolean }): Promise<void>;
  /** Remove an item (no error when it is already gone). */
  deleteItem(pk: string, sk: string): Promise<void>;
  /** Every item in a partition whose sk starts with `skPrefix`, in sk order. */
  queryItems(pk: string, skPrefix: string): Promise<Item[]>;
  /** Atomically add `by` to the item's `count` (creating it), set `ttl` (epoch seconds) and return the new count. */
  addToCounter(pk: string, sk: string, by: number, ttl: number): Promise<number>;
}

export const LOCATION_PREFIX = 'LOC#';
export const SPOT_PREFIX = 'SPOT#';
export const RATING_PREFIX = 'RATING#';

export const userPk = (sub: string): string => `USER#${sub}`;
export const locationKey = (sub: string, id: string): Key => ({ pk: userPk(sub), sk: `${LOCATION_PREFIX}${id}` });
export const spotKey = (sub: string, id: string): Key => ({ pk: userPk(sub), sk: `${SPOT_PREFIX}${id}` });
export const ratingKey = (sub: string, id: string): Key => ({ pk: userPk(sub), sk: `${RATING_PREFIX}${id}` });
/** Outside RATING_PREFIX, so listing ratings does not read their days. */
export const ratingDayKey = (sub: string, id: string): Key => ({ pk: userPk(sub), sk: `RATINGDAY#${id}` });

export const profileKey = (sub: string): Key => ({ pk: userPk(sub), sk: 'PROFILE' });

/** Coordinates to 0.01 degrees (about 1 km), well inside the source's own grid of several kilometres. */
const round = (degrees: number): string => {
  const fixed = degrees.toFixed(2);
  return fixed === '-0.00' ? '0.00' : fixed;
};
export const conditionsKey = (lat: number, lon: number, date: string): Key => ({ pk: `COND#${round(lat)},${round(lon)}`, sk: `DAY#${date}` });

/** Lookup counter for one UTC day: of one person, or of the whole app when `sub` is undefined. */
export const usageKey = (sub: string | undefined, utcDate: string): Key => ({
  pk: sub === undefined ? 'GLOBAL' : userPk(sub),
  sk: `USAGE#${utcDate}`,
});

/** DynamoDB-backed `Db`. The SDK itself honours `AWS_ENDPOINT_URL` for local development. */
export function createDynamoDb(tableName = process.env.TABLE_NAME ?? '', client?: DynamoDBDocumentClient): Db {
  const doc = client ?? DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
  return {
    async getItem(pk, sk) {
      const res = await doc.send(new GetCommand({ TableName: tableName, Key: { pk, sk } }));
      return res.Item as Item | undefined;
    },
    async putItem(item, options) {
      try {
        await doc.send(
          new PutCommand({
            TableName: tableName,
            Item: item,
            ...(options?.mustExist ? { ConditionExpression: 'attribute_exists(pk)' } : {}),
          }),
        );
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
