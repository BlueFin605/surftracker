/**
 * What a person has said about themselves. The forecast scores use it.
 *   GET   /profile   {minSwellM, maxSwellM}, the intermediate range until the person saves their own
 *   PATCH /profile   either or both of those -> 200 profile
 */
import { PROFILE_FIELDS, mergePatch, parseProfile } from '@surftracker/surf-core';
import type { ApiDeps } from '../api';
import { patchBody, route, valueOf, type Route } from '../router';
import { personRecords } from '../store';

export function profileRoutes({ db }: ApiDeps): Route[] {
  return [
    route('GET', '/profile', async ({ sub }) => ({ status: 200, body: await personRecords(db(), sub).profile() })),

    route('PATCH', '/profile', async ({ sub, body }) => {
      const store = personRecords(db(), sub);
      const profile = valueOf(parseProfile(mergePatch(await store.profile(), patchBody(body), PROFILE_FIELDS)));
      await store.saveProfile(profile);
      return { status: 200, body: profile };
    }),
  ];
}
