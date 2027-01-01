import { GetCommand, PutCommand, QueryCommand, UpdateCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import { createMemoryDb } from '../src/db-memory';
import { ConditionFailedError, conditionsKey, createDynamoDb, locationKey, ratingKey, spotKey, usageKey, userPk, type Db } from '../src/db';

/** Records every command and answers from a queue, so the DynamoDB requests can be checked without AWS. */
function fakeClient(replies: unknown[]) {
  const sent: { name: string; input: Record<string, unknown> }[] = [];
  const client = {
    send: (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      sent.push({ name: command.constructor.name, input: command.input });
      const reply = replies.shift();
      return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply ?? {});
    },
  } as unknown as DynamoDBDocumentClient;
  return { client, sent };
}

describe('key builders', () => {
  it('put every record under its owner (FR1.2)', () => {
    expect(locationKey(userPk('u1'), 'a')).toEqual({ pk: 'USER#u1', sk: 'LOC#a' });
    expect(spotKey(userPk('u1'), 'b')).toEqual({ pk: 'USER#u1', sk: 'SPOT#b' });
    expect(ratingKey('u1', 'c')).toEqual({ pk: 'USER#u1', sk: 'RATING#c' });
  });

  it('share the conditions cache by rounded place, and never make a "-0.00" twin of "0.00"', () => {
    expect(conditionsKey(-36.341, 174.789, '2026-12-27')).toEqual({ pk: 'COND#-36.34,174.79', sk: 'DAY#2026-12-27' });
    expect(conditionsKey(-0.001, 0.001, '2026-12-27').pk).toBe('COND#0.00,0.00');
  });

  it('keep the app-wide counter apart from each person', () => {
    expect(usageKey(undefined, '2026-12-25')).toEqual({ pk: 'GLOBAL', sk: 'USAGE#2026-12-25' });
    expect(usageKey('u1', '2026-12-25')).toEqual({ pk: 'AICALLS#u1', sk: 'USAGE#2026-12-25' });
  });
});

describe('in-memory Db', () => {
  it('returns only the asked-for partition and prefix, as copies', async () => {
    const db: Db = createMemoryDb();
    await db.putItem({ ...locationKey(userPk('u1'), 'b'), name: 'B' });
    await db.putItem({ ...locationKey(userPk('u1'), 'a'), name: 'A', note: undefined });
    await db.putItem({ ...spotKey(userPk('u1'), 's'), name: 'S' });
    await db.putItem({ ...locationKey(userPk('u2'), 'z'), name: 'Z' });
    const found = await db.queryItems(userPk('u1'), 'LOC#');
    expect(found).toEqual([
      { pk: 'USER#u1', sk: 'LOC#a', name: 'A' },
      { pk: 'USER#u1', sk: 'LOC#b', name: 'B' },
    ]);
    found[0]!.name = 'changed';
    expect((await db.getItem('USER#u1', 'LOC#a'))?.name).toBe('A');
  });

  it('refuses to replace an item that has gone', async () => {
    const db = createMemoryDb();
    await expect(db.putItem({ ...ratingKey('u1', 'r') }, 'exists')).rejects.toBeInstanceOf(ConditionFailedError);
  });

  it('adds to a counter', async () => {
    const db = createMemoryDb();
    expect(await db.addToCounter('GLOBAL', 'USAGE#d', 2, 99)).toBe(2);
    expect(await db.addToCounter('GLOBAL', 'USAGE#d', 2, 99)).toBe(4);
    expect(db.items.size).toBe(1);
  });
});

describe('DynamoDB Db', () => {
  it('follows every page of a query', async () => {
    const { client, sent } = fakeClient([{ Items: [{ sk: 'LOC#a' }], LastEvaluatedKey: { pk: 'p' } }, { Items: [{ sk: 'LOC#b' }] }]);
    const items = await createDynamoDb('t', client).queryItems('USER#u1', 'LOC#');
    expect(items).toEqual([{ sk: 'LOC#a' }, { sk: 'LOC#b' }]);
    expect(sent.map((s) => s.name)).toEqual([QueryCommand.name, QueryCommand.name]);
    expect(sent[1]!.input).toMatchObject({ TableName: 't', ExclusiveStartKey: { pk: 'p' } });
  });

  it('turns a failed condition into ConditionFailedError and passes other errors on', async () => {
    const failed = Object.assign(new Error('x'), { name: 'ConditionalCheckFailedException' });
    const { client, sent } = fakeClient([failed, new Error('throttled')]);
    const db = createDynamoDb('t', client);
    await expect(db.putItem({ pk: 'a', sk: 'b' }, 'exists')).rejects.toBeInstanceOf(ConditionFailedError);
    await expect(db.putItem({ pk: 'a', sk: 'b' })).rejects.toThrow('throttled');
    expect(sent[0]).toMatchObject({ name: PutCommand.name, input: { ConditionExpression: 'attribute_exists(pk)' } });
    expect(sent[1]!.input.ConditionExpression).toBeUndefined();
  });

  it('adds to a counter in one atomic update and returns the new total', async () => {
    const { client, sent } = fakeClient([{ Attributes: { count: 7 } }, { Item: { pk: 'a', sk: 'b' } }]);
    const db = createDynamoDb('t', client);
    expect(await db.addToCounter('GLOBAL', 'USAGE#d', 2, 99)).toBe(7);
    expect(sent[0]).toMatchObject({ name: UpdateCommand.name, input: { ExpressionAttributeValues: { ':by': 2, ':ttl': 99 } } });
    expect(await db.getItem('a', 'b')).toEqual({ pk: 'a', sk: 'b' });
    expect(sent[1]!.name).toBe(GetCommand.name);
  });
});

describe('transactions', () => {
  const cancelled = (...codes: string[]) =>
    Object.assign(new Error('cancelled'), { name: 'TransactionCanceledException', CancellationReasons: codes.map((Code) => ({ Code })) });
  const crew = { pk: 'CREWREC#c', sk: 'CREW', version: 2 };
  const membership = { pk: 'MEMBER#u1', sk: 'CREW' };

  it('ask DynamoDB to write everything only if every condition holds', async () => {
    const { client, sent } = fakeClient([]);
    await createDynamoDb('t', client).transact([
      { put: crew, onlyIf: { version: 1 } },
      { remove: membership, onlyIf: 'exists' },
    ]);
    const isVersion = { ConditionExpression: '#version = :version', ExpressionAttributeNames: { '#version': 'version' }, ExpressionAttributeValues: { ':version': 1 } };
    expect(sent[0]).toEqual({
      name: 'TransactWriteCommand',
      input: {
        TransactItems: [
          { Put: { TableName: 't', Item: crew, ...isVersion } },
          { Delete: { TableName: 't', Key: membership, ConditionExpression: 'attribute_exists(pk)' } },
        ],
      },
    });
  });

  it('tell a clash from any other failure', async () => {
    const { client } = fakeClient([cancelled('None', 'ConditionalCheckFailed'), cancelled('TransactionConflict'), cancelled('ValidationError')]);
    const db = createDynamoDb('t', client);
    const write = () => db.transact([{ put: crew, onlyIf: 'new' }]);
    await expect(write()).rejects.toBeInstanceOf(ConditionFailedError);
    await expect(write()).rejects.toBeInstanceOf(ConditionFailedError);
    await expect(write()).rejects.toThrow('cancelled');
  });

  it('and single writes can depend on the values that are there', async () => {
    const { client, sent } = fakeClient([]);
    await createDynamoDb('t', client).putItem(crew, { spotId: 's', locationId: 'l' });
    expect(sent[0]!.input).toMatchObject({
      ConditionExpression: '#spotId = :spotId AND #locationId = :locationId',
      ExpressionAttributeNames: { '#spotId': 'spotId', '#locationId': 'locationId' },
      ExpressionAttributeValues: { ':spotId': 's', ':locationId': 'l' },
    });
    const db = createMemoryDb();
    await db.putItem({ ...crew, spotId: 's' });
    await expect(db.putItem(crew, { spotId: 'other' })).rejects.toBeInstanceOf(ConditionFailedError);
    await db.putItem(crew, { spotId: 's' });
    expect([...db.items.values()]).toEqual([crew]);
  });

  it('write nothing in memory either when one condition fails', async () => {
    const db = createMemoryDb();
    await db.putItem(crew);
    const swap = (version: number) =>
      db.transact([
        { put: membership, onlyIf: 'new' },
        { remove: crew, onlyIf: { version } },
      ]);
    await expect(swap(1)).rejects.toBeInstanceOf(ConditionFailedError);
    expect([...db.items.values()]).toEqual([crew]);
    await swap(2);
    expect([...db.items.values()]).toEqual([membership]);
  });
});
