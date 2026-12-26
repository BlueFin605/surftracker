/** One person's locations, spots, ratings and profile. Every read and write is inside their own partition. */
import { DEFAULT_PROFILE, type ForecastDay, type Location, type Profile, type Rating, type Spot } from '@surftracker/surf-core';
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
  type Db,
  type Item,
  type Key,
} from './db';
import { MAX_ID_LENGTH, notFound } from './router';

type KeyFor = (sub: string, id: string) => Key;

/** How many deletes run at once when a location or spot takes its ratings with it. */
const DELETE_BATCH = 25;

function toRecord<T>(item: Item): T {
  const record: Record<string, unknown> = { ...item };
  delete record.pk;
  delete record.sk;
  return record as T;
}

/** A rating's day, with the time and location it was looked up for. */
type KeptDay = Pick<Rating, 'at' | 'locationId'> & { day: ForecastDay };

export function createStore(db: Db, sub: string) {
  async function find<T>(keyFor: KeyFor, id: string | undefined): Promise<T> {
    if (!id || id.length > MAX_ID_LENGTH) throw notFound();
    const { pk, sk } = keyFor(sub, id);
    const item = await db.getItem(pk, sk);
    if (!item) throw notFound();
    return toRecord<T>(item);
  }

  const list = async <T>(prefix: string): Promise<T[]> => (await db.queryItems(userPk(sub), prefix)).map((item) => toRecord<T>(item));

  const add = <T extends { id: string }>(keyFor: KeyFor, record: T): Promise<void> => db.putItem({ ...keyFor(sub, record.id), ...record });

  /** Saves an edit. A record deleted since it was read stays deleted and answers 404. */
  async function replace<T extends { id: string }>(keyFor: KeyFor, record: T): Promise<void> {
    try {
      await db.putItem({ ...keyFor(sub, record.id), ...record }, { mustExist: true });
    } catch (err) {
      if (err instanceof ConditionFailedError) throw notFound();
      throw err;
    }
  }

  async function removeAll(keyFor: KeyFor, records: readonly { id: string }[]): Promise<void> {
    for (let i = 0; i < records.length; i += DELETE_BATCH) {
      const keys = records.slice(i, i + DELETE_BATCH).map((r) => keyFor(sub, r.id));
      await Promise.all(keys.map(({ pk, sk }) => db.deleteItem(pk, sk)));
    }
  }

  return {
    location: (id: string | undefined) => find<Location>(locationKey, id),
    locations: () => list<Location>(LOCATION_PREFIX),
    addLocation: (record: Location) => add(locationKey, record),
    replaceLocation: (record: Location) => replace(locationKey, record),
    removeLocations: (records: readonly Location[]) => removeAll(locationKey, records),

    spot: (id: string | undefined) => find<Spot>(spotKey, id),
    spots: () => list<Spot>(SPOT_PREFIX),
    addSpot: (record: Spot) => add(spotKey, record),
    replaceSpot: (record: Spot) => replace(spotKey, record),
    removeSpots: (records: readonly Spot[]) => removeAll(spotKey, records),

    rating: (id: string | undefined) => find<Rating>(ratingKey, id),
    ratings: () => list<Rating>(RATING_PREFIX),
    addRating: (record: Rating) => add(ratingKey, record),
    replaceRating: (record: Rating) => replace(ratingKey, record),
    async removeRatings(records: readonly Rating[]): Promise<void> {
      await removeAll(ratingDayKey, records);
      await removeAll(ratingKey, records);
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

    async profile(): Promise<Profile> {
      const { pk, sk } = profileKey(sub);
      const item = await db.getItem(pk, sk);
      return item ? toRecord<Profile>(item) : DEFAULT_PROFILE;
    },
    saveProfile: (profile: Profile) => db.putItem({ ...profileKey(sub), ...profile }),
  };
}

/** Oldest first, so lists keep the order things were added in. */
export const byCreated = (a: { createdAt: string; id: string }, b: { createdAt: string; id: string }): number =>
  a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
