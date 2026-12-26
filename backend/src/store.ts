/** The records in one partition: a person's own, or a crew's places. `crew.ts` decides whose may be used. */
import { DEFAULT_PROFILE, type ForecastDay, type Location, type Preferences, type Profile, type Rating, type Spot } from '@surftracker/surf-core';
import {
  ConditionFailedError,
  LOCATION_PREFIX,
  RATING_PREFIX,
  SPOT_PREFIX,
  locationKey,
  profileKey,
  ratingDayKey,
  ratingKey,
  spotKey,
  userPk,
  type Condition,
  type Db,
  type Item,
  type Key,
} from './db';
import { currentLocation, currentRating } from './older-records';
import { MAX_ID_LENGTH, notFound } from './router';

/** How many writes run at once when there are many. */
const BATCH = 25;

export async function inBatches<T>(records: readonly T[], action: (record: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < records.length; i += BATCH) await Promise.all(records.slice(i, i + BATCH).map(action));
}

export function toRecord<T>(item: Item): T {
  const record: Record<string, unknown> = { ...item };
  delete record.pk;
  delete record.sk;
  return record as T;
}

/** The operations on one kind of record in one partition. `current` brings an older record up to date as it is read. */
function recordsOf<T extends { id: string }>(db: Db, pk: string, prefix: string, keyFor: (id: string) => Key, current: (record: T) => T = (record) => record) {
  const get = async (id: string | undefined): Promise<T | undefined> => {
    if (!id || id.length > MAX_ID_LENGTH) return undefined;
    const item = await db.getItem(pk, keyFor(id).sk);
    return item && current(toRecord<T>(item));
  };
  return {
    get,
    find: async (id: string | undefined): Promise<T> => {
      const record = await get(id);
      if (!record) throw notFound();
      return record;
    },
    list: async (): Promise<T[]> => (await db.queryItems(pk, prefix)).map((item) => current(toRecord<T>(item))),
    add: (record: T): Promise<void> => db.putItem({ ...keyFor(record.id), ...record }),
    /** Leaves one that is there already as it is. */
    addIfNew: async (record: T): Promise<void> => {
      try {
        await db.putItem({ ...keyFor(record.id), ...record }, 'new');
      } catch (err) {
        if (!(err instanceof ConditionFailedError)) throw err;
      }
    },
    /** Saves an edit. A record deleted since it was read stays deleted and answers 404, as does one without the values in `onlyIf`. */
    replace: async (record: T, onlyIf: Condition = 'exists'): Promise<void> => {
      try {
        await db.putItem({ ...keyFor(record.id), ...record }, onlyIf);
      } catch (err) {
        if (err instanceof ConditionFailedError) throw notFound();
        throw err;
      }
    },
    remove: (gone: readonly T[]): Promise<void> => inBatches(gone, ({ id }) => db.deleteItem(pk, keyFor(id).sk)),
  };
}

/** Locations and spots: a person's own (`userPk`) or a crew's (`crewPk`). */
export function placeRecords(db: Db, pk: string) {
  const locations = recordsOf<Location>(db, pk, LOCATION_PREFIX, (id) => locationKey(pk, id), currentLocation);
  const spots = recordsOf<Spot>(db, pk, SPOT_PREFIX, (id) => spotKey(pk, id));
  return {
    location: locations.find,
    locations: locations.list,
    addLocation: locations.add,
    /** Both or neither, as a location without a spot is of little use. */
    addLocationWithSpot: (location: Location, spot: Spot): Promise<void> =>
      db.transact([
        { put: { ...locationKey(pk, location.id), ...location }, onlyIf: 'new' },
        { put: { ...spotKey(pk, spot.id), ...spot }, onlyIf: 'new' },
      ]),
    addLocationIfNew: locations.addIfNew,
    replaceLocation: locations.replace,
    removeLocations: locations.remove,

    spot: spots.find,
    spots: spots.list,
    addSpot: spots.add,
    addSpotIfNew: spots.addIfNew,
    replaceSpot: spots.replace,
    removeSpots: spots.remove,
  };
}

/** A rating's day, with the time and location it was looked up for. */
type KeptDay = Pick<Rating, 'at' | 'locationId'> & { day: ForecastDay };

/** One person's ratings and preferences. */
export function personRecords(db: Db, sub: string) {
  const ratings = recordsOf<Rating>(db, userPk(sub), RATING_PREFIX, (id) => ratingKey(sub, id), currentRating);
  return {
    rating: ratings.find,
    ratingIfAny: ratings.get,
    ratings: ratings.list,
    addRating: ratings.add,
    replaceRating: ratings.replace,
    async removeRatings(gone: readonly Rating[]): Promise<void> {
      await inBatches(gone, ({ id }) => db.deleteItem(userPk(sub), ratingDayKey(sub, id).sk));
      await ratings.remove(gone);
    },

    /** The day kept with a rating. Undefined when there is none, or it is from before the rating changed time or location. */
    async ratingDay({ id, at, locationId }: Rating): Promise<ForecastDay | undefined> {
      const { pk, sk } = ratingDayKey(sub, id);
      const item = await db.getItem(pk, sk);
      const kept = item && toRecord<KeptDay>(item);
      return kept?.at === at && kept.locationId === locationId ? kept.day : undefined;
    },
    /** Keeps a day with a rating for good. One missing its swell or wind is not kept. */
    async saveRatingDay({ id, at, locationId }: Rating, day: ForecastDay): Promise<void> {
      const isWhole = (['swellHeightM', 'windSpeedKmh'] as const).every((field) => day.hours.some((h) => h.conditions[field] !== undefined));
      const kept: KeptDay = { at, locationId, day };
      if (isWhole) await db.putItem({ ...ratingDayKey(sub, id), ...kept });
    },

    /** Only what the person has saved themself. */
    async savedPreferences(): Promise<Partial<Preferences>> {
      const { pk, sk } = profileKey(sub);
      const item = await db.getItem(pk, sk);
      return item ? toRecord<Partial<Preferences>>(item) : {};
    },
    /** What the forecast score needs. */
    async profile(): Promise<Profile> {
      const { minSwellM, maxSwellM } = { ...DEFAULT_PROFILE, ...(await this.savedPreferences()) };
      return { minSwellM, maxSwellM };
    },
    savePreferences: (preferences: Partial<Preferences>) => db.putItem({ ...profileKey(sub), ...preferences }),
  };
}

/** Oldest first, so lists keep the order things were added in. */
export const byCreated = (a: { createdAt: string; id: string }, b: { createdAt: string; id: string }): number =>
  a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
