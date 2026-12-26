/**
 * The crew a person shares their log with.
 *   GET    /crew                     {crew: {members: [{id, name, joinedAt, isYou}]}}, or {crew: null}
 *   POST   /crew                     {name} -> 201 as GET; 409 already_in_crew
 *   POST   /crew/invites             201 {invite, expiresAt}; anyone in the crew may; 409 too_many_invites
 *   GET    /crew/invites/{invite}    {members: [name], nearby: [{mine, crew: [location with spots]}]}
 *   POST   /crew/join                {invite, name, matches?: {locations, spots}} -> 201 as GET /crew
 *   DELETE /crew/members/{id}        204: leave, or remove someone; 403 unless the longest-standing member
 * An invite that is wrong, expired or cancelled answers 404. Nothing here gives out an email address or a login id.
 */
import { NEARBY_KM, parseCrewName, parsePlaceMatches, placesWithin, type Crew, type InviteDetails } from '@surftracker/surf-core';
import type { ApiDeps } from '../api';
import { createInvite, crewOf, joinCrew, leaveCrew, readInvite, startCrew } from '../crew';
import type { Db } from '../db';
import { MAX_ID_LENGTH, notFound, route, valueOf, type Route } from '../router';
import { withSpots } from './places';

async function crewReply(db: Db, sub: string): Promise<{ crew: Crew | null }> {
  const mine = await crewOf(db, sub);
  if (!mine) return { crew: null };
  return { crew: { members: mine.crew.members.map(({ id, name, joinedAt }) => ({ id, name, joinedAt, isYou: id === mine.me.id })) } };
}

export function crewRoutes({ db, now }: ApiDeps): Route[] {
  return [
    route('GET', '/crew', async ({ sub }) => ({ status: 200, body: await crewReply(db(), sub) })),

    route('POST', '/crew', async ({ sub, body }) => {
      await startCrew(db(), sub, valueOf(parseCrewName(body)), now());
      return { status: 201, body: await crewReply(db(), sub) };
    }),

    route('POST', '/crew/invites', async ({ sub }) => ({ status: 201, body: await createInvite(db(), sub, now()) })),

    route('GET', '/crew/invites/{invite}', async ({ sub, params }) => {
      const { members, mine, crew } = await readInvite(db(), sub, params.invite ?? '', now());
      const theirs = withSpots(crew);
      const nearby = withSpots(mine)
        .map((location) => ({ mine: location, crew: placesWithin(location, theirs, NEARBY_KM) }))
        // One that the crew has already, from when they were in it before, is the same place whatever they say.
        .filter(({ mine: { id }, crew: near }) => near.length > 0 && !theirs.some((l) => l.id === id));
      const body: InviteDetails = { members, nearby };
      return { status: 200, body };
    }),

    route('POST', '/crew/join', async ({ sub, body }) => {
      const name = valueOf(parseCrewName(body)); // Also makes sure that the body is an object.
      const { invite, matches } = body as { invite?: unknown; matches?: unknown };
      if (typeof invite !== 'string' || invite.length > MAX_ID_LENGTH) throw notFound();
      await joinCrew(db(), sub, { invite, name, matches: valueOf(parsePlaceMatches(matches)) }, now());
      return { status: 201, body: await crewReply(db(), sub) };
    }),

    route('DELETE', '/crew/members/{id}', async ({ sub, params }) => {
      await leaveCrew(db(), sub, params.id ?? '');
      return { status: 204 };
    }),
  ];
}
