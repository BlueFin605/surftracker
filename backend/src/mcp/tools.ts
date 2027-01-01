/**
 * The tools. Each takes its data from stores opened for the signed-in person, so no argument says whose data to use.
 *
 * Before a tool runs: access has to be on, a tool that writes needs `change`, and the call is counted.
 */
import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import type { ReadStore } from '../crew';
import { HttpError } from '../router';
import { findBestSpots, getForecast, places, ratings } from './read-tools';
import { paging, ToolError, type ErrorCode } from './replies';
import type { Session } from './user-scope';

export const CALLS_A_DAY = 1000;
const MAX_REPLY_BYTES = 100_000;
const ASSISTANTS_PAGE = 'the AI assistants page, in the account menu of Surf Tracker';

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
    if (err.code === 'validation') return { error: 'invalid_argument', message: String(err.details['message']) };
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
  /** In place of `run`, for a tool that needs more than the store, or must work whatever state the person's crew is in. */
  own?(session: Session, args: never): Promise<object>;
}

const placeId = z.string().max(100);
const HOW_SCORED =
  'score is 1 to 5 for the best daylight hour, and says nothing about safety. scoredFrom says where it comes from: ratings is how ' +
  'much similar surfs (similarSurfs of them) were worth the trip to this person, forecast is a general score for their preferredSwell, ' +
  'none is no score. forecast beyond_forecast is a date too far ahead, and unavailable a failed lookup. Times are local to the place.';

export const TOOLS: readonly Tool[] = [
  { name: 'list_places', title: 'List surf places', description: "Lists the person's surf places, or their crew's, each with its spots, oldest first.", args: paging, run: places },
  {
    name: 'list_ratings',
    title: 'List logged surfs',
    description:
      "Lists logged surfs, newest first: the person's own (mine) and their crew's (by). size is 1 to 9, far too small to far too big " +
      'for whoever logged it, with 4 to 6 just right. breaking is 1 to 9, hardly breaking to dumping in the shallows, with 5 perfect. ' +
      'worthTrip is 1 to 5.',
    args: { locationId: placeId.optional().describe('Only this place, from list_places'), ...paging },
    run: ratings,
  },
  {
    name: 'find_best_spots',
    title: 'Find the best spots for a day',
    description: `Ranks the person's spots, best first, for one day. For today the hours that have passed are left out. ${HOW_SCORED}`,
    args: { date: z.string().max(10).describe('The day, such as 2026-12-27'), ...paging },
    own: findBestSpots,
  },
  {
    name: 'get_forecast',
    title: 'Get the forecast for a place',
    description:
      `Seven days at one place: swell, wind and tide through each day, and every spot's score for each day, hours that have passed included. ${HOW_SCORED}`,
    args: { locationId: placeId.describe('From list_places'), from: z.string().max(10).describe('The first day, such as 2026-12-27'), ...paging },
    own: getForecast,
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
    const answer = tool.own ? await tool.own(session, parsed.data as never) : await tool.run!(await session.store(), parsed.data as never, who);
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
