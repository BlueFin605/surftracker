/**
 * One person's way into the table. The MCP function's own role has no access to it: for each person it assumes a data
 * role tagged with what has been proved about them so far, which is all AWS then lets through (mcp-data-policy.json):
 *   1. their account id, which opens their own records, among them which crew they say they are in;
 *   2. that crew, which opens its record and places;
 *   3. once that record names them, the other members, to read only.
 * The one file in `src/mcp` that may build the database client.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { AssumeRoleCommand, STSClient } from '@aws-sdk/client-sts';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { readEmail } from '../account';
import { readAssistantAccess, type AssistantAccess } from '../assistant-access';
import { createConditionsLookup, type ConditionsLookup } from '../conditions/lookup';
import { openChangeStore, openReadStore, type ChangeStore, type ReadStore } from '../crew';
import { assistantCallsKey, assistantPlacesKey, createDynamoDb, crewKey, membershipKey, type Db, type Item, type Key } from '../db';
import { checkAccess } from './replies';

const SESSION_SECONDS = 900;
/** A session is not used in its last minute. */
const MARGIN_MS = 60_000;
const MAX_CACHED = 100;
/** The policy has tags `m1` to `m19`. */
const MAX_OTHERS = 19;

export interface Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  expiration: Date;
}

export interface ScopeSettings {
  /** May change nothing of the person's: used until they are known to allow changes. */
  readRoleArn: string;
  dataRoleArn: string;
  assume: (roleArn: string, sessionName: string, tags: Record<string, string>) => Promise<Credentials>;
  connect: (credentials: Credentials) => Db;
  /** For the weather services. */
  fetch: typeof fetch;
  now: () => Date;
}

/** What the server has for one request by a signed-in person. */
export interface Session {
  sub: string;
  access: AssistantAccess;
  /** Counts one call, and returns how many that makes today (UTC). */
  countCall(): Promise<number>;
  /** The email they sign in to the web app with, once it has been seen. */
  email(): Promise<string | undefined>;
  store(): Promise<ReadStore>;
  /** Fails unless the person allows changes. */
  changeStore(): Promise<ChangeStore>;
  /** Counts one place added, and returns how many that makes today (UTC). */
  countNewPlace(): Promise<number>;
  /** Saves what it finds and counts its lookups, in Read only too: neither is the person's own record. */
  conditions: ConditionsLookup;
  now(): Date;
}
export type OpenSession = (sub: string) => Promise<Session>;

interface Proven {
  crew?: { id: string; memberId: string };
  others: string[];
}

export function sessions(settings: ScopeSettings): OpenSession {
  const { readRoleArn, dataRoleArn, assume, connect, fetch, now } = settings;
  if (!readRoleArn || !dataRoleArn) throw new Error('The data roles are not configured');
  // Keyed on role and every tag, so a changed member list never reuses what an earlier one opened. It holds the
  // promise, so reads made at the same time share one assume.
  const cache = new Map<string, Promise<{ db: Db; expiresAt: number }>>();

  function connected(roleArn: string, tags: Record<string, string>): Promise<Db> {
    const key = JSON.stringify([roleArn, tags]);
    const open = async () => {
      const name = `mcp-${tags['userId']!.replace(/[^\w+=,.@-]/g, '')}`.slice(0, 64);
      const credentials = await assume(roleArn, name, tags);
      return { db: connect(credentials), expiresAt: credentials.expiration.getTime() };
    };
    const keep = () => {
      const opening = open();
      cache.delete(key);
      if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
      cache.set(key, opening);
      // A failure is not kept.
      opening.catch(() => cache.get(key) === opening && cache.delete(key));
      return opening;
    };
    const held = cache.get(key);
    if (!held) return keep().then(({ db }) => db);
    return held.then((hit) => {
      if (hit.expiresAt - MARGIN_MS > now().getTime()) return hit.db;
      // Another read may have renewed it while this one waited.
      return (cache.get(key) === held ? keep() : cache.get(key)!).then(({ db }) => db);
    });
  }

  /** A `Db` that learns from what is read through it which tags to ask for next. */
  function scoped(sub: string, roleArn: () => string): Db {
    const proven: Proven = { others: [] };
    const tags = (): Record<string, string> => ({
      userId: sub,
      ...(proven.crew && { crewId: proven.crew.id }),
      ...Object.fromEntries(proven.others.map((other, i) => [`m${i + 1}`, other])),
    });
    const db = () => connected(roleArn(), tags());

    function learn(pk: string, item: Item | undefined): void {
      if (pk === membershipKey(sub).pk) {
        proven.crew = item && { id: String(item['crewId']), memberId: String(item['memberId']) };
        proven.others = [];
      } else if (proven.crew && pk === crewKey(proven.crew.id).pk) {
        const members = (item?.['members'] ?? []) as { id: string; sub: string }[];
        // A membership that names someone else's place in a crew opens nothing of it.
        if (members.find((m) => m.id === proven.crew!.memberId)?.sub !== sub) {
          delete proven.crew;
          proven.others = [];
          return;
        }
        const others = members.filter((m) => m.sub !== sub).map((m) => m.sub).sort();
        if (others.length > MAX_OTHERS) throw new Error('The crew is larger than the data role allows for');
        proven.others = others;
      }
    }

    const refuse = async (): Promise<never> => {
      throw new Error('The assistant server may not do that');
    };
    return {
      async getItem(pk, sk) {
        const item = await (await db()).getItem(pk, sk);
        learn(pk, item);
        return item;
      },
      queryItems: async (pk, skPrefix) => (await db()).queryItems(pk, skPrefix),
      addToCounter: async (pk, sk, by, ttl) => (await db()).addToCounter(pk, sk, by, ttl),
      putItem: async (item, onlyIf) => (await db()).putItem(item, onlyIf),
      deleteItem: refuse,
      transact: async (writes) => (writes.every((write) => 'put' in write) ? (await db()).transact(writes) : refuse()),
    };
  }

  return async (sub) => {
    let roleArn = readRoleArn;
    const db = scoped(sub, () => roleArn);
    const access = await readAssistantAccess(db, sub);
    if (access === 'change') roleArn = dataRoleArn;
    const countOne = async (keyFor: (sub: string, utcDate: string) => Key): Promise<number> => {
      const today = now();
      const { pk, sk } = keyFor(sub, today.toISOString().slice(0, 10));
      return db.addToCounter(pk, sk, 1, Math.floor(today.getTime() / 1000) + 2 * 86_400);
    };
    return {
      sub,
      access,
      countCall: () => countOne(assistantCallsKey),
      countNewPlace: () => countOne(assistantPlacesKey),
      email: () => readEmail(db, sub),
      store: () => openReadStore(db, sub),
      async changeStore() {
        // Read again: a save opens the store once more after a slow lookup, and access may have been turned off meanwhile.
        checkAccess(access === 'change' ? await readAssistantAccess(db, sub) : access, true);
        return openChangeStore(db, sub);
      },
      conditions: createConditionsLookup({ db: () => db, fetch, now }),
      now,
    };
  };
}

/** The AWS halves of `ScopeSettings`. */
export function awsSettings(tableName: string): Pick<ScopeSettings, 'assume' | 'connect' | 'fetch' | 'now'> {
  const sts = new STSClient({});
  return {
    async assume(RoleArn, RoleSessionName, tags) {
      const Tags = Object.entries(tags).map(([Key, Value]) => ({ Key, Value }));
      const { Credentials: c } = await sts.send(new AssumeRoleCommand({ RoleArn, RoleSessionName, DurationSeconds: SESSION_SECONDS, Tags }));
      if (!c?.AccessKeyId || !c.SecretAccessKey || !c.SessionToken || !c.Expiration) throw new Error('No credentials came back');
      return { accessKeyId: c.AccessKeyId, secretAccessKey: c.SecretAccessKey, sessionToken: c.SessionToken, expiration: c.Expiration };
    },
    connect: ({ accessKeyId, secretAccessKey, sessionToken }) =>
      createDynamoDb(
        tableName,
        DynamoDBDocumentClient.from(new DynamoDBClient({ credentials: { accessKeyId, secretAccessKey, sessionToken } }), {
          marshallOptions: { removeUndefinedValues: true },
        }),
      ),
    fetch: globalThis.fetch,
    now: () => new Date(),
  };
}
