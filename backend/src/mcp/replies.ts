/**
 * What a tool may say. A reply names its fields one by one: nothing else of a record, such as a link, gets out.
 */
import { effectiveConditions, type CrewRating, type LocationWithSpots, type Rating, type Spot } from '@surftracker/surf-core';
import * as z from 'zod/v4';
import type { AssistantAccess } from '../assistant-access';
import type { ReadStore } from '../crew';

export type ErrorCode = 'not_found' | 'invalid_argument' | 'access_off' | 'read_only' | 'limit_reached' | 'try_again' | 'internal';

/** An error whose message the assistant may read. */
export class ToolError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ToolError';
  }
}

export const ASSISTANTS_PAGE = 'the AI assistants page, in the account menu of Surf Tracker';

/** Refuses what the person's setting does not allow. */
export function checkAccess(access: AssistantAccess, writes: boolean): void {
  if (access === 'off') throw new ToolError('access_off', `Assistant access is off. Turn it on in ${ASSISTANTS_PAGE}.`);
  if (writes && access !== 'change') throw new ToolError('read_only', `Assistant access is read only. Change it in ${ASSISTANTS_PAGE}.`);
}

/** A reply is at most 100 KB. This leaves room for what is around the list and for escaping inside the MCP message. */
const MAX_LIST_BYTES = 80_000;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

/** What stands in a reply for a link. */
export const NO_LINK = '[link removed]';
const LINK = /\b(?:https?:\/\/|www\.)\S+|\b(?:[\w-]+\.)+[a-z]{2,}\/\S*/gi;
/** Text a person wrote, which may hold a link. */
export const written = (text: string): string => text.replace(LINK, NO_LINK);

export const paging = {
  cursor: z.string().max(200).optional().describe('nextCursor from the reply before, to get the next page'),
  limit: z.number().int().min(1).max(MAX_LIMIT).optional().describe(`How many to return, at most ${MAX_LIMIT}; ${DEFAULT_LIMIT} when left out`),
};

/** A page of `sorted`, starting after the item the cursor names, so what is added or removed meanwhile does not shift it. */
export function page<T>(sorted: readonly T[], keyOf: (item: T) => string, { cursor, limit = DEFAULT_LIMIT }: { cursor?: string | undefined; limit?: number | undefined }) {
  let from = 0;
  if (cursor !== undefined) {
    const after = Buffer.from(cursor, 'base64url').toString('utf8');
    const found = sorted.findIndex((item) => keyOf(item) === after);
    if (found < 0) throw new ToolError('invalid_argument', 'That cursor is not usable any more. Start again without one.');
    from = found + 1;
  }
  const items: T[] = [];
  let bytes = 0;
  for (const item of sorted.slice(from, from + limit)) {
    bytes += Buffer.byteLength(JSON.stringify(JSON.stringify(item)));
    if (items.length > 0 && bytes > MAX_LIST_BYTES) break;
    items.push(item);
  }
  const isMore = from + items.length < sorted.length;
  return { items, ...(isMore && { nextCursor: Buffer.from(keyOf(items[items.length - 1]!)).toString('base64url') }) };
}

export const leftOut = (store: Pick<ReadStore, 'leftOut'>) =>
  store.leftOut.length === 0
    ? {}
    : {
        leftOut: store.leftOut.map(({ name }) => written(name)),
        leftOutNote: 'Nothing of these crew members is shown. They need to open Surf Tracker once to finish joining.',
      };

export const spotReply = ({ id, name, lat, lon, facingDeg }: Spot) => ({ spotId: id, name: written(name), lat, lon, facingDeg });

export const placeReply = ({ id, name, lat, lon, spots }: LocationWithSpots) => ({ locationId: id, name: written(name), lat, lon, spots: spots.map(spotReply) });

/** Gives a rating as a reply, with the names of its place and spot. */
export function ratingReplies(known: readonly LocationWithSpots[]) {
  const locations = new Map(known.map((l) => [l.id, written(l.name)]));
  const spots = new Map(known.flatMap((l) => l.spots.map((s) => [s.id, written(s.name)] as const)));
  return (rating: Rating, by?: CrewRating['by']) => ({
    ratingId: rating.id,
    mine: by === undefined,
    by: by && written(by.name),
    locationId: rating.locationId,
    location: locations.get(rating.locationId),
    spotId: rating.spotId,
    spot: spots.get(rating.spotId),
    at: rating.at,
    size: rating.size,
    breaking: rating.breaking,
    worthTrip: rating.worthTrip,
    note: rating.note === undefined ? undefined : written(rating.note),
    conditions: effectiveConditions(rating.lookedUp, rating.corrections),
    corrections: Object.keys(rating.corrections).length > 0 ? rating.corrections : undefined,
    siteRatings: rating.siteRatings?.map((s) => ({ site: written(s.site), rating: written(s.rating) })),
  });
}
