/**
 * Crews: who is in one, and so whose records a person may read. `openStore` is the way the routes reach shared records.
 *
 * The crew item holds its members and invites, with a version. Every change to who is in it is one transaction over that
 * item and the person's membership, so the two never disagree. Places are copied before the switch, in both directions,
 * and keep their ids. If a copy fails part way the person is still where they were, and trying again is safe.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { isSameName, type CrewPerson, type CrewRating, type Invite, type PlaceMatches, type Rating } from '@surftracker/surf-core';
import { placesToKeep, planJoin, type JoinPlan, type Moves, type Places } from './crew-places';
import { ConditionFailedError, crewKey, crewPk, membershipKey, userPk, type Db } from './db';
import { HttpError, notFound } from './router';
import { inBatches, personRecords, placeRecords, toRecord } from './store';

export const MAX_MEMBERS = 20;
const INVITE_DAYS = 7;
const MAX_INVITES = 20;
const UUID_LENGTH = 36;
const ATTEMPTS = 4;

interface Member extends CrewPerson {
  /** Never leaves the server. Others see only the id and name. */
  sub: string;
  joinedAt: string;
  /** See `JoinPlan.brought`. */
  brought: string[];
}

interface StoredCrew {
  id: string;
  version: number;
  /** Longest-standing first. The first may remove the others. */
  members: Member[];
  invites: { code: string; expiresAt: string }[];
}

interface Membership {
  crewId: string;
  memberId: string;
  /** Ratings still to be pointed at the crew's spots. Gone once that is done. */
  moves?: Moves;
}

async function readMembership(db: Db, sub: string): Promise<Membership | undefined> {
  const { pk, sk } = membershipKey(sub);
  const item = await db.getItem(pk, sk);
  return item && toRecord<Membership>(item);
}

async function readCrew(db: Db, crewId: string): Promise<StoredCrew | undefined> {
  const { pk, sk } = crewKey(crewId);
  const item = await db.getItem(pk, sk);
  return item && toRecord<StoredCrew>(item);
}

async function readPlaces(db: Db, pk: string): Promise<Places> {
  const places = placeRecords(db, pk);
  const [locations, spots] = await Promise.all([places.locations(), places.spots()]);
  return { locations, spots };
}

async function addPlaces(db: Db, pk: string, { locations, spots }: Places): Promise<void> {
  const places = placeRecords(db, pk);
  await inBatches(locations, places.addLocation);
  await inBatches(spots, places.addSpot);
}

async function removePlaces(db: Db, pk: string, { locations, spots }: Places): Promise<void> {
  const places = placeRecords(db, pk);
  await places.removeSpots(spots);
  await places.removeLocations(locations);
}

/** Tries again when someone else changed the crew in the meantime. */
async function retryOnClash<T>(attempt: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await attempt();
    } catch (err) {
      if (!(err instanceof ConditionFailedError)) throw err;
      if (i === ATTEMPTS) throw new HttpError(409, 'try_again');
    }
  }
}

/** Points a person's ratings at the crew's spots. Safe to do again after stopping part way. */
async function finishMoves(db: Db, sub: string, { moves = {}, ...membership }: Membership): Promise<void> {
  const person = personRecords(db, sub);
  const toMove = (await person.ratings()).filter(({ spotId, locationId }) => {
    const to = moves[spotId];
    return to && (to.spotId !== spotId || to.locationId !== locationId);
  });
  await inBatches(toMove, async (rating) => {
    const moved: Rating = { ...rating, ...moves[rating.spotId] };
    // The day goes first. If the rating then fails to move, the next try still moves it, and its day is already right.
    const day = await person.ratingDay(rating);
    if (day) await person.saveRatingDay(moved, day);
    try {
      await person.replaceRating(moved);
    } catch (err) {
      if (!(err instanceof HttpError)) throw err; // Otherwise it was deleted meanwhile.
    }
  });
  try {
    await db.putItem({ ...membershipKey(sub), ...membership }, { mustExist: true });
  } catch (err) {
    if (!(err instanceof ConditionFailedError)) throw err; // Otherwise they have left meanwhile.
  }
}

/** The crew a person is in, and who they are in it. Undefined when they are in none. */
export async function crewOf(db: Db, sub: string): Promise<{ crew: StoredCrew; me: Member } | undefined> {
  // The two reads can fall either side of a change, so a mismatch is read again.
  return retryOnClash(async () => {
    const membership = await readMembership(db, sub);
    if (!membership) return undefined;
    if (membership.moves) await finishMoves(db, sub, membership);
    const crew = await readCrew(db, membership.crewId);
    const me = crew?.members.find((m) => m.id === membership.memberId);
    if (!crew || !me) throw new ConditionFailedError();
    return { crew, me };
  });
}

/** Everything a person may use: their own ratings, the places they own or share, and the rest of the crew's ratings. */
export async function openStore(db: Db, sub: string) {
  const mine = await crewOf(db, sub);
  const others = (mine?.crew.members ?? [])
    .filter((m) => m.id !== mine?.me.id)
    .map((m) => ({ by: { id: m.id, name: m.name }, records: personRecords(db, m.sub) }));
  return {
    ...personRecords(db, sub),
    ...placeRecords(db, mine ? crewPk(mine.crew.id) : userPk(sub)),
    /** Goes on the places added to a crew. */
    addedBy: mine && { addedBy: mine.me.id },

    async crewRatings(): Promise<CrewRating[]> {
      const each = await Promise.all(others.map(async ({ by, records }) => (await records.ratings()).map((rating) => ({ ...rating, by }))));
      return each.flat();
    },
    /** A crew member's rating with its day, if that was kept. */
    async crewRating(id: string | undefined) {
      const found = await Promise.all(others.map(async ({ records }) => ({ records, rating: await records.ratingIfAny(id) })));
      for (const { records, rating } of found) if (rating) return { rating, day: await records.ratingDay(rating) };
      throw notFound();
    },
  };
}
export type Store = Awaited<ReturnType<typeof openStore>>;

async function requireNoCrew(db: Db, sub: string): Promise<void> {
  if (await readMembership(db, sub)) throw new HttpError(409, 'already_in_crew');
}

/** Copies the person's places into the crew, then puts them in it. */
async function enter(db: Db, sub: string, crew: StoredCrew, person: Pick<Member, 'id' | 'name' | 'joinedAt'>, plan: JoinPlan): Promise<void> {
  await addPlaces(db, crewPk(crew.id), plan.added);
  const members = [...crew.members, { ...person, sub, brought: plan.brought }];
  const membership: Membership = { crewId: crew.id, memberId: person.id, moves: Object.keys(plan.moves).length > 0 ? plan.moves : undefined };
  await db.transact([
    { put: { ...crewKey(crew.id), ...crew, members, version: crew.version + 1 }, onlyIf: crew.version === 0 ? 'new' : { version: crew.version } },
    { put: { ...membershipKey(sub), ...membership }, onlyIf: 'new' },
  ]);
}

export async function startCrew(db: Db, sub: string, name: string, now: Date): Promise<void> {
  await requireNoCrew(db, sub);
  const crew: StoredCrew = { id: randomUUID(), version: 0, members: [], invites: [] };
  const person = { id: randomUUID(), name, joinedAt: now.toISOString() };
  const plan = planJoin(await readPlaces(db, userPk(sub)), { locations: [], spots: [] }, { locations: {}, spots: {} }, person.id);
  try {
    await enter(db, sub, crew, person, plan);
  } catch (err) {
    if (!(err instanceof ConditionFailedError)) throw err;
    await removePlaces(db, crewPk(crew.id), plan.added); // Nothing else knows this crew's id.
    throw new HttpError(409, 'already_in_crew');
  }
}

/** Makes a link that anyone can join with until it expires. The text is the crew's id, then a secret code. */
export async function createInvite(db: Db, sub: string, now: Date): Promise<Invite> {
  const code = randomBytes(16).toString('hex');
  const expiresAt = new Date(now.getTime() + INVITE_DAYS * 86_400_000).toISOString();
  return retryOnClash(async () => {
    const mine = await crewOf(db, sub);
    if (!mine) throw notFound();
    const { crew } = mine;
    const valid = crew.invites.filter((i) => i.expiresAt > now.toISOString()).slice(1 - MAX_INVITES);
    const changed = { ...crewKey(crew.id), ...crew, invites: [...valid, { code, expiresAt }], version: crew.version + 1 };
    await db.transact([{ put: changed, onlyIf: { version: crew.version } }]);
    return { invite: `${crew.id}-${code}`, expiresAt };
  });
}

/** The crew an invite is for. A wrong, expired or cancelled one is not found. */
async function invitedTo(db: Db, invite: string, now: Date): Promise<StoredCrew> {
  const crew = await readCrew(db, invite.slice(0, UUID_LENGTH));
  const code = invite.slice(UUID_LENGTH + 1);
  if (!crew?.invites.some((i) => i.code === code && i.expiresAt > now.toISOString())) throw notFound();
  return crew;
}

/** The names in the crew, and the places on both sides. */
export async function readInvite(db: Db, sub: string, invite: string, now: Date): Promise<{ members: string[]; mine: Places; crew: Places }> {
  const crew = await invitedTo(db, invite, now);
  await requireNoCrew(db, sub);
  const [mine, places] = await Promise.all([readPlaces(db, userPk(sub)), readPlaces(db, crewPk(crew.id))]);
  return { members: crew.members.map((m) => m.name), mine, crew: places };
}

export async function joinCrew(db: Db, sub: string, asked: { invite: string; name: string; matches: PlaceMatches }, now: Date): Promise<void> {
  const person = { id: randomUUID(), name: asked.name, joinedAt: now.toISOString() };
  await retryOnClash(async () => {
    const crew = await invitedTo(db, asked.invite, now);
    await requireNoCrew(db, sub);
    if (crew.members.length >= MAX_MEMBERS) throw new HttpError(409, 'crew_full');
    if (crew.members.some((m) => isSameName(m.name, person.name))) {
      throw new HttpError(400, 'validation', { field: 'name', message: 'Someone in this crew already has that name. Choose another.' });
    }
    const [mine, places] = await Promise.all([readPlaces(db, userPk(sub)), readPlaces(db, crewPk(crew.id))]);
    // Places copied by an attempt that fails are left there: another attempt by the same person may be relying on them.
    await enter(db, sub, crew, person, planJoin(mine, places, asked.matches, person.id));
  });
}

/** Takes a member out: themself, or anyone when asked by the longest-standing member. */
export async function leaveCrew(db: Db, sub: string, memberId: string): Promise<void> {
  await retryOnClash(async () => {
    const mine = await crewOf(db, sub);
    const leaver = mine?.crew.members.find((m) => m.id === memberId);
    if (!mine || !leaver) throw notFound();
    const { crew, me } = mine;
    const isRemoval = leaver.id !== me.id;
    if (isRemoval && crew.members[0]?.id !== me.id) throw new HttpError(403, 'not_allowed');
    if (isRemoval) await crewOf(db, leaver.sub); // Finishes moving their ratings, which decide the places they keep.

    const [places, ratings, old] = await Promise.all([
      readPlaces(db, crewPk(crew.id)),
      personRecords(db, leaver.sub).ratings(),
      readPlaces(db, userPk(leaver.sub)), // From before they joined, and out of date.
    ]);
    await removePlaces(db, userPk(leaver.sub), old);
    await addPlaces(db, userPk(leaver.sub), placesToKeep(places, ratings, leaver));

    const members = crew.members.filter((m) => m.id !== leaver.id);
    // Someone who was removed must not get back in with a link they still have.
    const invites = isRemoval ? [] : crew.invites;
    const onlyIf = { version: crew.version };
    await db.transact([
      members.length > 0 ? { put: { ...crewKey(crew.id), ...crew, members, invites, version: crew.version + 1 }, onlyIf } : { remove: crewKey(crew.id), onlyIf },
      { remove: membershipKey(leaver.sub), onlyIf: 'exists' },
    ]);
    if (members.length === 0) await removePlaces(db, crewPk(crew.id), places);
  });
}
