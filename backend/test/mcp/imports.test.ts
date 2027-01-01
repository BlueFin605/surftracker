/** Tools work through the same functions as the web API: nothing in `src/mcp` reaches the database itself. */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const MCP = fileURLToPath(new URL('../../src/mcp/', import.meta.url));
/** The one file that may build the database client, scoped to the person asking. */
const MAY_BUILD_THE_CLIENT = 'user-scope.ts';
const DATABASE = /^(\.\.\/)+(db|db-memory|store|older-records)$|^@aws-sdk\/(client|lib)-dynamodb$/;
/** From `crew`, only the stores that never finish a join and cannot delete. */
const FROM_CREW = new Set(['openReadStore', 'ReadStore', 'openChangeStore', 'ChangeStore']);

function breaches(file: string, source: string): string[] {
  const found: string[] = [];
  for (const [, names, from] of source.matchAll(/\b(?:import|export)\b\s*(?:type\s+)?([^'";]*?)\s*(?:from\s*)?\(?\s*['"]([^'"]+)['"]/g)) {
    if (DATABASE.test(from!) && file !== MAY_BUILD_THE_CLIENT) found.push(`${file} imports ${from}`);
    if (/^(\.\.\/)+crew$/.test(from!)) {
      const named = /^\{([^}]*)\}$/.exec(names!.trim())?.[1]?.split(',').map((n) => n.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]!);
      if (!named || !named.filter(Boolean).every((n) => FROM_CREW.has(n))) found.push(`${file} imports ${names} from ${from}`);
    }
  }
  return found;
}

describe('what src/mcp imports', () => {
  it('never reaches the database layer', () => {
    const files = readdirSync(MCP, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(0);
    expect(files.flatMap((f) => breaches(f, readFileSync(MCP + f, 'utf8')))).toEqual([]);
  });

  it.each([
    `import { createDynamoDb } from '../db';`,
    `import type { Db } from "../db";`,
    `import {\n  personRecords,\n} from '../store';`,
    `const db = await import('../db');`,
    `import '../db-memory';`,
    `export * from '../store';`,
    `import { GetCommand } from '@aws-sdk/lib-dynamodb';`,
    `import { openStore } from '../crew';`,
    `import * as crew from '../crew';`,
  ])('would catch %s', (line) => {
    expect(breaches('server.ts', line)).not.toEqual([]);
  });

  it('allows the stores made for it', () => {
    expect(breaches('server.ts', `import { openChangeStore, openReadStore, type ReadStore } from '../crew';\nimport { listPlaces } from '../views';`)).toEqual([]);
  });
});
