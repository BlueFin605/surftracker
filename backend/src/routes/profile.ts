/**
 * What a person has said about themselves. The forecast scores use it.
 *   GET   /profile   {minSwellM, maxSwellM, isSaved}, the intermediate range until the person saves their own
 *   PATCH /profile   either or both ends -> 200 profile
 */
import { DEFAULT_PROFILE, PROFILE_FIELDS, mergePatch, parseProfile, type ProfileReply } from '@surftracker/surf-core';
import type { ApiDeps } from '../api';
import { patchBody, route, valueOf, type Route } from '../router';
import { personRecords } from '../store';

export function profileRoutes({ db }: ApiDeps): Route[] {
  return [
    route('GET', '/profile', async ({ sub }) => {
      const saved = await personRecords(db(), sub).savedProfile();
      return { status: 200, body: { ...(saved ?? DEFAULT_PROFILE), isSaved: saved !== undefined } satisfies ProfileReply };
    }),

    route('PATCH', '/profile', async ({ sub, body }) => {
      const store = personRecords(db(), sub);
      const profile = valueOf(parseProfile(mergePatch(await store.profile(), patchBody(body), PROFILE_FIELDS)));
      await store.saveProfile(profile);
      return { status: 200, body: profile };
    }),
  ];
}
