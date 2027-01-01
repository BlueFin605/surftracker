/**
 * What a person can add and change, put to a store. The web API's routes and the MCP server's tools both use these, so a
 * value is checked, and conditions looked up, the same way whoever asks.
 */
import { randomUUID } from 'node:crypto';
import {
  LOCATION_FIELDS,
  mergePatch,
  parseLocation,
  parseNewLocation,
  parseRating,
  parseSpot,
  RATING_FIELDS,
  SPOT_FIELDS,
  type ForecastDay,
  type Location,
  type LocationWithSpots,
  type Rating,
  type Spot,
} from '@surftracker/surf-core';
import type { ConditionsLookup } from './conditions/lookup';
import type { ChangeStore } from './crew';
import { patchBody, valueOf } from './router';

export interface Changing {
  sub: string;
  /** Opens what the person may use, as it is now. */
  open: () => Promise<ChangeStore>;
  conditions: ConditionsLookup;
  now: () => Date;
  /** Called once a new place is known to be right, before it is saved. Throws to stop it. */
  beforeNewPlace?: () => Promise<void>;
}

/** A failure is only logged: the rating matters more, and GET /ratings/{id}/day tries again. */
export async function keepDay(store: Pick<ChangeStore, 'saveRatingDay'>, rating: Rating, day: ForecastDay): Promise<void> {
  try {
    await store.saveRatingDay(rating, day);
  } catch (err: unknown) {
    // By name only: a refusal from AWS spells out whose session it was.
    console.error("A rating's day could not be kept", err instanceof Error ? err.name : typeof err);
  }
}

/** A lookup can take seconds. In that time the person can be removed from their crew, or the spot deleted: then it is not found. */
async function storeAfterLookup({ open }: Changing, spotId: string): Promise<ChangeStore> {
  const store = await open();
  await store.spot(spotId);
  return store;
}

export async function logSurf(changing: Changing, body: unknown): Promise<Rating> {
  const { sub, open, conditions, now } = changing;
  const store = await open();
  const input = valueOf(parseRating(body, now()));
  const spot = await store.spot(input.spotId);
  const lookup = await conditions.at(sub, await store.location(spot.locationId), input.at);
  const at = now().toISOString();
  const rating: Rating = { id: randomUUID(), locationId: spot.locationId, ...input, lookedUp: lookup.conditions, createdAt: at, updatedAt: at };
  const latest = await storeAfterLookup(changing, spot.id);
  await latest.addRating(rating);
  await keepDay(latest, rating, lookup.day);
  return rating;
}

export async function changeRating(changing: Changing, id: string | undefined, patch: unknown): Promise<Rating> {
  const { sub, open, conditions, now } = changing;
  const store = await open();
  const current = await store.rating(id);
  const input = valueOf(parseRating(mergePatch(current, patchBody(patch), RATING_FIELDS), now()));
  const spot = await store.spot(input.spotId);
  const isSameMoment = spot.locationId === current.locationId && input.at === current.at;
  // A rating saved during an outage has nothing looked up yet, so an edit also gives it another chance.
  const hasLookedUp = Object.keys(current.lookedUp).length > 0;
  const lookup = isSameMoment && hasLookedUp ? undefined : await conditions.at(sub, await store.location(spot.locationId), input.at);
  const rating: Rating = {
    id: current.id,
    locationId: spot.locationId,
    ...input,
    lookedUp: lookup?.conditions ?? current.lookedUp,
    createdAt: current.createdAt,
    updatedAt: now().toISOString(),
  };
  if (lookup) await storeAfterLookup(changing, spot.id);
  await store.replaceRating(rating);
  if (lookup) await keepDay(store, rating, lookup.day);
  return rating;
}

/** A location comes with its first spot, which has the same name and pin, and the facing direction. */
export async function addLocation({ open, now, beforeNewPlace }: Changing, body: unknown): Promise<LocationWithSpots> {
  const at = now().toISOString();
  const { facingDeg, ...input } = valueOf(parseNewLocation(body));
  const store = await open();
  const added = { ...store.addedBy, createdAt: at, updatedAt: at };
  const location: Location = { id: randomUUID(), ...input, ...added };
  const { name, lat, lon } = input;
  const spot: Spot = { id: randomUUID(), locationId: location.id, name, lat, lon, facingDeg, ...added };
  await beforeNewPlace?.();
  await store.addLocationWithSpot(location, spot);
  return { ...location, spots: [spot] };
}

export async function changeLocation({ open, now }: Changing, id: string | undefined, patch: unknown): Promise<Location> {
  const store = await open();
  const { id: locationId, createdAt, addedBy, ...current } = await store.location(id);
  const input = valueOf(parseLocation(mergePatch(current, patchBody(patch), LOCATION_FIELDS)));
  const location: Location = { id: locationId, ...input, addedBy, createdAt, updatedAt: now().toISOString() };
  await store.replaceLocation(location);
  return location;
}

export async function addSpot({ open, now, beforeNewPlace }: Changing, locationId: string | undefined, body: unknown): Promise<Spot> {
  const store = await open();
  const location = await store.location(locationId);
  const at = now().toISOString();
  const spot: Spot = { id: randomUUID(), locationId: location.id, ...valueOf(parseSpot(body)), ...store.addedBy, createdAt: at, updatedAt: at };
  await beforeNewPlace?.();
  await store.addSpot(spot);
  return spot;
}

export async function changeSpot({ open, now }: Changing, id: string | undefined, patch: unknown): Promise<Spot> {
  const store = await open();
  const { id: spotId, locationId, createdAt, addedBy, ...current } = await store.spot(id);
  const input = valueOf(parseSpot(mergePatch(current, patchBody(patch), SPOT_FIELDS)));
  const spot: Spot = { id: spotId, locationId, ...input, addedBy, createdAt, updatedAt: now().toISOString() };
  await store.replaceSpot(spot);
  return spot;
}
