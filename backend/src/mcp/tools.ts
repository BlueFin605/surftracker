/**
 * The tools. Each takes its data from a `ReadStore` opened for the signed-in person, so no argument says whose data to
 * read. A reply names its fields one by one: nothing else of a record, such as a link, gets out.
 *
 * Before a tool runs: access has to be on, a tool that writes needs `change`, and the call is counted.
 */
import { effectiveConditions, newestFirst, type CrewRating, type LocationWithSpots, type Rating } from '@surftracker/surf-core';
import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import type { ReadStore } from '../crew';
import type { Session } from './user-scope';
import { HttpError } from '../router';
import { listPlaces, surfLog } from '../views';

type ErrorCode = 'not_found' | 'invalid_argument' | 'access_off' | 'read_only' | 'limit_reached' | 'try_again' | 'internal';

export const CALLS_A_DAY = 1000;
const MAX_REPLY_BYTES = 100_000;
const ASSISTANTS_PAGE = 'the AI assistants page, in the account menu of Surf Tracker';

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

/** A reply is at most 100 KB. This leaves room for what is around the list and for escaping inside the MCP message. */
const MAX_LIST_BYTES = 80_000;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

const LINK = /\b(?:https?:\/\/|www\.)\S+|\b(?:[\w-]+\.)+[a-z]{2,}\/\S*/gi;
/** Text a person wrote, which may hold a link. */
const written = (text: string): string => text.replace(LINK, '[link removed]');

const paging = {
  cursor: z.string().max(200).optional().describe('nextCursor from the reply before, to get the next page'),
  limit: z.number().int().min(1).max(MAX_LIMIT).optional().describe(`How many to return, at most ${MAX_LIMIT}; ${DEFAULT_LIMIT} when left out`),
};

/** A page of `sorted`, starting after the item the cursor names, so what is added or removed meanwhile does not shift it. */
function page<T>(sorted: readonly T[], keyOf: (item: T) => string, { cursor, limit = DEFAULT_LIMIT }: { cursor?: string | undefined; limit?: number | undefined }) {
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

const leftOut = (store: ReadStore) =>
  store.leftOut.length === 0
    ? {}
    : {
        leftOut: store.leftOut.map(({ name }) => written(name)),
        leftOutNote: 'Nothing of these crew members is shown. They need to open Surf Tracker once to finish joining.',
      };

const place = ({ id, name, lat, lon, spots }: LocationWithSpots) => ({
  locationId: id,
  name: written(name),
  lat,
  lon,
  spots: spots.map((spot) => ({ spotId: spot.id, name: written(spot.name), lat: spot.lat, lon: spot.lon, facingDeg: spot.facingDeg })),
});

async function places(store: ReadStore, args: { cursor?: string | undefined; limit?: number | undefined }) {
  const { items, ...next } = page((await listPlaces(store)).map(place), (p) => p.locationId, args);
  return { places: items, ...next, ...leftOut(store) };
}

async function ratings(store: ReadStore, { locationId, ...args }: { locationId?: string | undefined; cursor?: string | undefined; limit?: number | undefined }) {
  // Someone else's place is not found, like one that does not exist.
  if (locationId !== undefined) await store.location(locationId);
  const [log, known] = await Promise.all([surfLog(store, locationId), listPlaces(store)]);
  const locations = new Map(known.map((l) => [l.id, written(l.name)]));
  const spots = new Map(known.flatMap((l) => l.spots.map((s) => [s.id, written(s.name)] as const)));
  const one = (rating: Rating, by?: CrewRating['by']) => ({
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
    siteRatings: rating.siteRatings?.map((s) => ({ site: written(s.site), rating: written(s.rating) })),
  });
  const all: { rating: Rating; by?: CrewRating['by'] }[] = [...log.ratings.map((rating) => ({ rating })), ...log.crewRatings.map(({ by, ...rating }) => ({ rating, by }))];
  // The web app's order, then the id, so it is the same every time.
  all.sort((a, b) => newestFirst(a.rating, b.rating) || a.rating.id.localeCompare(b.rating.id));
  const newest = all.map(({ rating, by }) => one(rating, by));
  const { items, ...next } = page(newest, (r) => r.ratingId, args);
  return { ratings: items, ...next, ...leftOut(store) };
}

async function whoami(session: Session) {
  const email = await session.email();
  // An error, so that not knowing never looks like an empty account.
  if (email === undefined) throw new ToolError('not_found', `The email of this account is not known yet. Open ${ASSISTANTS_PAGE}, then ask again.`);
  return { email };
}

/** What the assistant is told about a failure. Anything unexpected is only named in the log, without its message. */
function failure(tool: string, err: unknown): { error: ErrorCode; message: string } {
  if (err instanceof ToolError) return { error: err.code, message: err.message };
  if (err instanceof HttpError) {
    if (err.status === 404) return { error: 'not_found', message: 'There is nothing with that id.' };
    if (err.code === 'join_unfinished') return { error: 'try_again', message: String(err.details['message']) };
    if (err.code === 'try_again') return { error: 'try_again', message: 'The crew was changing. Ask again.' };
  }
  console.error(`The tool ${tool} failed: ${err instanceof Error ? err.name : typeof err}`);
  return { error: 'internal', message: 'Surf Tracker could not do that.' };
}

/** A tool as written here. `run` is given who is asking, and works none of it out itself. */
export interface Tool {
  name: string;
  title: string;
  description: string;
  args: z.ZodRawShape;
  writes?: boolean;
  run?(store: ReadStore, args: never, who: { sub: string; canWrite: boolean }): Promise<object>;
  /** In place of `run`, for an answer from the person's own record: it works whatever state their crew is in. */
  own?(session: Session): Promise<object>;
}

export const TOOLS: readonly Tool[] = [
  { name: 'list_places', title: 'List surf places', description: "Lists the person's surf places, or their crew's, each with its spots, oldest first.", args: paging, run: places },
  {
    name: 'list_ratings',
    title: 'List logged surfs',
    description:
      "Lists logged surfs, newest first: the person's own (mine) and their crew's (by). size is 1 to 9, far too small to far too big " +
      'for whoever logged it, with 4 to 6 just right. breaking is 1 to 9, hardly breaking to dumping in the shallows, with 5 perfect. ' +
      'worthTrip is 1 to 5.',
    args: { locationId: z.string().max(100).optional().describe('Only this place, from list_places'), ...paging },
    run: ratings,
  },
  {
    name: 'whoami',
    title: 'Which account this is',
    description: 'The email of the Surf Tracker account you are connected to. Check it when a list is unexpectedly empty: it may be the wrong account.',
    args: {},
    own: whoami,
  },
];

/**
 * The arguments as the assistant is told of them, unknown ones refused. They are checked in the tool's own run rather
 * than by the SDK, so that a refusal has the same shape as every other error.
 */
function advertised(schema: z.ZodType) {
  return { '~standard': { ...schema['~standard'], validate: (value: unknown) => ({ value }) } } as unknown as z.ZodType;
}

/** `called` is the tool this request asks for: one that writes is otherwise not offered to a person who may only read. */
export function registerTools(server: McpServer, session: Session, tools: readonly Tool[], called: string | undefined): void {
  const who = { sub: session.sub, canWrite: session.access === 'change' };

  async function attempt(tool: Tool, args: unknown): Promise<string> {
    if (session.access === 'off') throw new ToolError('access_off', `Assistant access is off. Turn it on in ${ASSISTANTS_PAGE}.`);
    if (tool.writes && !who.canWrite) throw new ToolError('read_only', `Assistant access is read only. Change it in ${ASSISTANTS_PAGE}.`);
    if ((await session.countCall()) > CALLS_A_DAY) {
      throw new ToolError('limit_reached', `The ${CALLS_A_DAY} calls for today are used up. It starts again at midnight UTC.`);
    }
    const parsed = z.strictObject(tool.args).safeParse(args ?? {});
    if (!parsed.success) {
      const names = parsed.error.issues.flatMap((issue) => (issue.code === 'unrecognized_keys' ? issue.keys : issue.path.map(String)));
      throw new ToolError('invalid_argument', `Not usable: ${names.join(', ').slice(0, 200)}.`);
    }
    const answer = tool.own ? await tool.own(session) : await tool.run!(await session.store(), parsed.data as never, who);
    const reply = JSON.stringify(answer);
    if (Buffer.byteLength(JSON.stringify(reply)) > MAX_REPLY_BYTES) throw new ToolError('internal', 'The reply would be too large.');
    return reply;
  }

  for (const tool of tools) {
    if (tool.writes && !who.canWrite && called !== tool.name) continue;
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: advertised(z.strictObject(tool.args)),
        annotations: tool.writes
          ? { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
          : { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async (args: unknown) => {
        const started = Date.now();
        const done = (outcome: string) => console.log(JSON.stringify({ evt: 'tool', tool: tool.name, outcome, durationMs: Date.now() - started }));
        try {
          const text = await attempt(tool, args);
          done('ok');
          return { content: [{ type: 'text' as const, text }] };
        } catch (err) {
          const problem = failure(tool.name, err);
          done(problem.error);
          return { content: [{ type: 'text' as const, text: JSON.stringify(problem) }], isError: true };
        }
      },
    );
  }
}
