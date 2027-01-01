/**
 * Crews: who is in one, and so whose records a person may read. `openStore` is the way the routes reach shared records,
 * and the MCP server uses `openReadStore`, which writes nothing, and `openChangeStore`, which also saves surfs and places
 * but never finishes a join or deletes.
 *
 * The crew item holds its members and invites, with a version. Every change to who is in it is one transaction over that
 * item and the person's membership, so the two never disagree. Places are copied and keep their ids:
 *   - Joining copies them after the transaction, so a crew never gets the places of someone who did not join. What is
 *     still to be done is on the membership, and the next request from anyone in the crew does it.
 *   - Leaving copies them before it, and deletes nothing until it has succeeded.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { isSameName, type CrewPerson, type CrewRating, type Invite, type Location, type PlaceMatches, type Rating, type Spot } from '@surftracker/surf-core';
import { placesToKeep, planJoin, type JoinPlan, type Places } from './crew-places';
import { ConditionFailedError, crewKey, crewPk, membershipKey, readOnly, userPk, type Db } from './db';
import { HttpError, notFound } from './router';
import { inBatches, personRecords, placeRecords, toRecord } from './store';

export const MAX_MEMBERS = 20;
const INVITE_DAYS = 7;
export const MAX_INVITES = 20;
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
  /** Places still to be copied to the crew, and ratings still to be pointed at its spots. Gone once that is done. */
  toDo?: Pick<JoinPlan, 'added' | 'moves'>;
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

/**
 * Copies a person's places to the crew, then points their ratings at the crew's spots. Safe to do again after stopping
 * part way, and by several requests at once: nothing changed since is overwritten.
 */
async function finishJoining(db: Db, sub: string, { toDo, ...membership }: Membership): Promise<void> {
  if (!toDo) return;
  const { added, moves } = toDo;
  const crewPlaces = placeRecords(db, crewPk(membership.crewId));
  await inBatches(added.locations, crewPlaces.addLocationIfNew);
  await inBatches(added.spots, crewPlaces.addSpotIfNew);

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
      await person.replaceRating(moved, { spotId: rating.spotId, locationId: rating.locationId });
    } catch (err) {
      if (!(err instanceof HttpError)) throw err; // Otherwise it was moved or deleted meanwhile.
    }
  });
  try {
    await db.putItem({ ...membershipKey(sub), ...membership }, { memberId: membership.memberId });
  } catch (err) {
    if (!(err instanceof ConditionFailedError)) throw err; // Otherwise they have left meanwhile.
  }
}

/**
 * Called for each membership that is read, the person's own or a crewmate's. False when their places and ratings are
 * not ready to be read, because their joining is unfinished.
 */
type MakeReady = (db: Db, sub: string, membership: Membership) => Promise<boolean>;

/** Finishes an unfinished join, so everyone is always ready. */
const finishing: MakeReady = async (db, sub, membership) => {
  await finishJoining(db, sub, membership);
  return true;
};

/** Writes nothing, so whoever has not finished joining is not ready. */
const asItIs: MakeReady = async (_db, _sub, { toDo }) => !toDo;

const UNFINISHED = 'Open Surf Tracker once to finish joining your crew, then try again.';

async function membershipOf(db: Db, sub: string, makeReady: MakeReady): Promise<{ crew: StoredCrew; me: Member } | undefined> {
  // The two reads can fall either side of a change, so a mismatch is read again.
  return retryOnClash(async () => {
    const membership = await readMembership(db, sub);
    if (!membership) return undefined;
    const crew = await readCrew(db, membership.crewId);
    const me = crew?.members.find((m) => m.id === membership.memberId);
    if (!crew || !me) throw new ConditionFailedError();
    // A membership that names someone else's place in a crew gives nothing. This comes before anything is written.
    if (me.sub !== sub) return undefined;
    // Their own places are not all in the crew yet, so what they would be shown is incomplete.
    if (!(await makeReady(db, sub, membership))) throw new HttpError(409, 'join_unfinished', { message: UNFINISHED });
    return { crew, me };
  });
}

/** The crew a person is in, and who they are in it. Undefined when they are in none. */
export const crewOf = (db: Db, sub: string): Promise<{ crew: StoredCrew; me: Member } | undefined> => membershipOf(db, sub, finishing);

/** `gone` when they have left since the crew was read. */
async function standingOf(db: Db, crewId: string, member: Member, makeReady: MakeReady): Promise<'ready' | 'unfinished' | 'gone'> {
  const membership = await readMembership(db, member.sub);
  if (membership?.crewId !== crewId || membership.memberId !== member.id) return 'gone';
  return (await makeReady(db, member.sub, membership)) ? 'ready' : 'unfinished';
}

/** Whose records a person may read, and the reads that take in the whole crew. */
async function reach(db: Db, sub: string, makeReady: MakeReady) {
  const mine = await membershipOf(db, sub, makeReady);
  const others: { by: CrewPerson; records: ReturnType<typeof personRecords> }[] = [];
  const leftOut: CrewPerson[] = [];
  if (mine) {
    const members = mine.crew.members.filter((m) => m.id !== mine.me.id);
    const standings = await Promise.all(members.map((m) => standingOf(db, mine.crew.id, m, makeReady)));
    for (const [i, { id, name, sub }] of members.entries()) {
      if (standings[i] === 'ready') others.push({ by: { id, name }, records: personRecords(db, sub) });
      if (standings[i] === 'unfinished') leftOut.push({ id, name });
    }
  }
  return {
    mine,
    placesPk: mine ? crewPk(mine.crew.id) : userPk(sub),
    /** Crewmates who have not finished joining, so nothing of theirs is shown. */
    leftOut,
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

/** Everything a person may use: their own ratings, the places they own or share, and the rest of the crew's ratings. */
export async function openStore(db: Db, sub: string) {
  const { mine, placesPk, crewRatings, crewRating } = await reach(db, sub, finishing);
  return {
    ...personRecords(db, sub),
    ...placeRecords(db, placesPk),
    /** Goes on the places added to a crew. */
    addedBy: mine && { addedBy: mine.me.id },
    crewRatings,
    crewRating,
  };
}
export type Store = Awaited<ReturnType<typeof openStore>>;

/**
 * The reads of `openStore`, and nothing else: for the MCP server, which must not change anything by looking. A person
 * whose own join is unfinished gets `join_unfinished`, and a crewmate with one is named in `leftOut`.
 */
export async function openReadStore(db: Db, sub: string) {
  const reading = readOnly(db);
  const { placesPk, leftOut, crewRatings, crewRating } = await reach(reading, sub, asItIs);
  const { location, locations, spot, spots } = placeRecords(reading, placesPk);
  const { rating, ratingIfAny, ratings, ratingDay, savedPreferences, profile } = personRecords(reading, sub);
  return { location, locations, spot, spots, rating, ratingIfAny, ratings, ratingDay, savedPreferences, profile, crewRatings, crewRating, leftOut };
}
export type ReadStore = Awaited<ReturnType<typeof openReadStore>>;

/** What adding and changing needs. Nothing in it deletes. */
export type ChangeStore = Pick<
  Store,
  'addedBy' | 'location' | 'locations' | 'spot' | 'spots' | 'rating' | 'addRating' | 'replaceRating' | 'saveRatingDay' | 'addLocationWithSpot' | 'replaceLocation' | 'addSpot' | 'replaceSpot'
>;

/** For the MCP server, when the person allows changes. Like `openReadStore`, it never finishes a join. */
export async function openChangeStore(db: Db, sub: string): Promise<ChangeStore> {
  const { mine, placesPk } = await reach(readOnly(db), sub, asItIs);
  const { location, locations, spot, spots, addLocationWithSpot, replaceLocation, addSpot, replaceSpot } = placeRecords(db, placesPk);
  const { rating, addRating, replaceRating, saveRatingDay } = personRecords(db, sub);
  const addedBy = mine && { addedBy: mine.me.id };
  return { addedBy, location, locations, spot, spots, rating, addRating, replaceRating, saveRatingDay, addLocationWithSpot, replaceLocation, addSpot, replaceSpot };
}

async function requireNoCrew(db: Db, sub: string): Promise<void> {
  if (await readMembership(db, sub)) throw new HttpError(409, 'already_in_crew');
}

/** Puts the person in the crew. `finishJoining` does the rest. */
async function enter(db: Db, sub: string, crew: StoredCrew, person: Pick<Member, 'id' | 'name' | 'joinedAt'>, plan: JoinPlan): Promise<void> {
  const members = [...crew.members, { ...person, sub, brought: plan.brought }];
  const membership: Membership = { crewId: crew.id, memberId: person.id, toDo: { added: plan.added, moves: plan.moves } };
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
    throw err instanceof ConditionFailedError ? new HttpError(409, 'already_in_crew') : err;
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
    const valid = crew.invites.filter((i) => i.expiresAt > now.toISOString());
    if (valid.length >= MAX_INVITES) throw new HttpError(409, 'too_many_invites');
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
    if (isRemoval) await crewOf(db, leaver.sub); // Finishes their joining: their ratings decide the places they keep.

    const [places, ratings, old] = await Promise.all([
      readPlaces(db, crewPk(crew.id)),
      personRecords(db, leaver.sub).ratings(),
      readPlaces(db, userPk(leaver.sub)), // From before they joined, and out of date.
    ]);
    const kept = placesToKeep(places, ratings, leaver);
    await addPlaces(db, userPk(leaver.sub), kept);

    const members = crew.members.filter((m) => m.id !== leaver.id);
    // Someone who was removed must not get back in with a link they still have.
    const invites = isRemoval ? [] : crew.invites;
    const onlyIf = { version: crew.version };
    await db.transact([
      members.length > 0 ? { put: { ...crewKey(crew.id), ...crew, members, invites, version: crew.version + 1 }, onlyIf } : { remove: crewKey(crew.id), onlyIf },
      { remove: membershipKey(leaver.sub), onlyIf: 'exists' },
    ]);
    // One added from another tab while they were joining never reached the crew, so it is not out of date.
    const isOutOfDate = (place: Location | Spot): boolean => place.createdAt < leaver.joinedAt && ![...kept.locations, ...kept.spots].some((k) => k.id === place.id);
    await removePlaces(db, userPk(leaver.sub), { locations: old.locations.filter(isOutOfDate), spots: old.spots.filter(isOutOfDate) });
    if (members.length === 0) await removePlaces(db, crewPk(crew.id), places);
  });
}
