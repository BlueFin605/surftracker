/**
 * A stand-in for STS and DynamoDB's access check: an in-memory table reached only as far as the real policy of the data
 * role (infrastructure/mcp-data-policy.json) allows the session's tags.
 */
import { readFileSync } from 'node:fs';
import type { Db } from '../../src/db';
import { savedResponses } from './open-meteo-fake';
import { sessions, type ScopeSettings } from '../../src/mcp/user-scope';

interface Statement {
  Sid: string;
  Effect: 'Allow' | 'Deny';
  Action: string[];
  Condition: Record<string, { 'dynamodb:LeadingKeys': string[] | string }>;
}
const POLICY = (JSON.parse(readFileSync(new URL('../../../infrastructure/mcp-data-policy.json', import.meta.url), 'utf8')) as { Statement: Statement[] }).Statement;
/** The read role: the same, without writing a person's or a crew's records. The stack derives it the same way. */
const READ_ONLY = new Set(['OwnRecords', 'CrewPlaces']);

export const READ_ROLE = 'role/read';
export const DATA_ROLE = 'role/data';

export function allows(role: string, tags: Record<string, string>, action: string, pk: string): boolean {
  const matching = POLICY.filter((s) => {
    const actions = role === READ_ROLE && READ_ONLY.has(s.Sid) ? s.Action.filter((a) => !/Put|Update/.test(a)) : s.Action;
    if (!actions.includes(`dynamodb:${action}`)) return false;
    const [operator, condition] = Object.entries(s.Condition).find(([name]) => name !== 'Null')!;
    const keys = [condition['dynamodb:LeadingKeys']].flat().map((key) => key.replace(/\$\{aws:PrincipalTag\/(\w+), 'none'\}/g, (_, tag: string) => tags[tag] ?? 'none'));
    return keys.some((key) => (operator.endsWith('StringLike') ? pk.startsWith(key.slice(0, -1)) : pk === key));
  });
  return matching.length > 0 && !matching.some((s) => s.Effect === 'Deny');
}

export interface Assumed {
  role: string;
  tags: Record<string, string>;
}

export function ruled(table: Db, now: () => Date = () => new Date(), fetchImpl: typeof fetch = savedResponses()) {
  const assumed: Assumed[] = [];
  const denied: string[] = [];
  const settings: ScopeSettings = {
    readRoleArn: READ_ROLE,
    dataRoleArn: DATA_ROLE,
    now,
    fetch: fetchImpl,
    async assume(role, _name, tags) {
      assumed.push({ role, tags });
      return { accessKeyId: 'k', secretAccessKey: 's', sessionToken: String(assumed.length - 1), expiration: new Date(now().getTime() + 900_000) };
    },
    connect({ sessionToken }) {
      const { role, tags } = assumed[Number(sessionToken)]!;
      const check = (action: string, pk: string) => {
        if (allows(role, tags, action, pk)) return;
        denied.push(`${action} ${pk}`);
        throw Object.assign(new Error(`not allowed: ${action} ${pk}`), { name: 'AccessDeniedException' });
      };
      return {
        getItem: async (pk, sk) => (check('GetItem', pk), table.getItem(pk, sk)),
        queryItems: async (pk, prefix) => (check('Query', pk), table.queryItems(pk, prefix)),
        putItem: async (item, onlyIf) => (check('PutItem', item.pk), table.putItem(item, onlyIf)),
        deleteItem: async (pk, sk) => (check('DeleteItem', pk), table.deleteItem(pk, sk)),
        addToCounter: async (pk, sk, by, ttl) => (check('UpdateItem', pk), table.addToCounter(pk, sk, by, ttl)),
        transact: async (writes) => {
          for (const write of writes) check('put' in write ? 'PutItem' : 'DeleteItem', 'put' in write ? write.put.pk : write.remove.pk);
          return table.transact(writes);
        },
      };
    },
  };
  return { open: sessions(settings), assumed, denied, settings };
}
