/**
 * How much an AI assistant may do with a person's data. Only the web API writes it; the MCP server reads it on every call.
 * It has a partition of its own, so the server's access to a person's records does not let it turn itself on.
 */
import { assistantKey, type Db } from './db';

const LEVELS = ['off', 'read', 'change'] as const;
export type AssistantAccess = (typeof LEVELS)[number];

export const isAssistantAccess = (value: unknown): value is AssistantAccess => LEVELS.includes(value as AssistantAccess);

/** `off` until the person turns it on, and for anything stored that is not a level. */
export async function readAssistantAccess(db: Db, sub: string): Promise<AssistantAccess> {
  const { pk, sk } = assistantKey(sub);
  const access = (await db.getItem(pk, sk))?.['access'];
  return isAssistantAccess(access) ? access : 'off';
}

export const saveAssistantAccess = (db: Db, sub: string, access: AssistantAccess): Promise<void> => db.putItem({ ...assistantKey(sub), access });
