/**
 * One-off: moves crew and membership records from where they were first kept to keys of their own.
 *   membership   pk=USER#{sub}    sk=CREW   ->   pk=MEMBER#{sub}
 *   crew         pk=CREW#{id}     sk=CREW   ->   pk=CREWREC#{id}
 * Safe to run again: each record moves in one transaction, and a moved one is not found a second time.
 * Run it with `scripts/move-crew-records.ts`. Delete both once the live records have moved.
 */
import { ConditionFailedError, crewKey, membershipKey, type Condition, type Db, type Item, type Key } from './db';

export interface Move {
  from: string;
  to: string;
}
export interface Skipped extends Move {
  why: string;
}

const OLD = [
  // Memberships go first: with a membership and no crew a person can change nothing, the other way round they could start a second crew.
  { prefix: 'USER#', keyFor: membershipKey, unchanged: 'memberId' },
  { prefix: 'CREW#', keyFor: crewKey, unchanged: 'version' },
] as const;

/** Why a record was not moved. */
async function reason(db: Db, to: Key): Promise<string> {
  return (await db.getItem(to.pk, to.sk))
    ? 'there is already a record at the new key: the old one is left for you to look at'
    : 'it changed while being moved: run again';
}

/** `found` is every item whose sk is `CREW`. Without `apply` nothing is written, and `moved` lists what would be. */
export async function moveCrewRecords(db: Db, found: readonly Item[], { apply }: { apply: boolean }): Promise<{ moved: Move[]; skipped: Skipped[] }> {
  const moved: Move[] = [];
  const skipped: Skipped[] = [];
  for (const { prefix, keyFor, unchanged } of OLD) {
    for (const { pk, sk } of found.filter((i) => i.sk === 'CREW' && i.pk.startsWith(prefix))) {
      const to = keyFor(pk.slice(prefix.length));
      const move: Move = { from: pk, to: to.pk };
      if (!apply) {
        moved.push(move);
        continue;
      }
      const item = await db.getItem(pk, sk);
      if (!item) continue;
      const onlyIf: Condition = { [unchanged]: item[unchanged] as string | number };
      try {
        await db.transact([
          { put: { ...item, ...to }, onlyIf: 'new' },
          { remove: { pk, sk }, onlyIf },
        ]);
        moved.push(move);
      } catch (err) {
        if (!(err instanceof ConditionFailedError)) throw err;
        skipped.push({ ...move, why: await reason(db, to) });
      }
    }
  }
  return { moved, skipped };
}
