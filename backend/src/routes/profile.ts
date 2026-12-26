/**
 * What a person has said about themselves: the swell they like, which the forecast scores use, and the forecast sites they look at.
 *   GET   /profile   {minSwellM, maxSwellM, forecastSites, isSaved}, with the usual value of anything not saved yet
 *   PATCH /profile   any of those but isSaved -> 200, the same reply. A list of sites replaces the one before.
 */
import {
  DEFAULT_FORECAST_SITES,
  DEFAULT_PROFILE,
  PROFILE_FIELDS,
  mergePatch,
  parseForecastSites,
  parseProfile,
  type Preferences,
  type ProfileReply,
} from '@surftracker/surf-core';
import type { ApiDeps } from '../api';
import { patchBody, route, valueOf, type Route } from '../router';
import { personRecords } from '../store';

/** `isSaved` is about the swell only: without it a new person who has saved just their sites would never be asked. */
const replyFor = (saved: Partial<Preferences>): ProfileReply => ({
  ...DEFAULT_PROFILE,
  forecastSites: [...DEFAULT_FORECAST_SITES],
  ...saved,
  isSaved: saved.minSwellM !== undefined,
});

export function profileRoutes({ db }: ApiDeps): Route[] {
  return [
    route('GET', '/profile', async ({ sub }) => ({ status: 200, body: replyFor(await personRecords(db(), sub).savedPreferences()) })),

    route('PATCH', '/profile', async ({ sub, body }) => {
      const store = personRecords(db(), sub);
      const patch = patchBody(body);
      const saved = await store.savedPreferences();
      const changed: Partial<Preferences> = { ...saved };
      if (PROFILE_FIELDS.some((field) => Object.hasOwn(patch, field))) {
        Object.assign(changed, valueOf(parseProfile(mergePatch({ ...DEFAULT_PROFILE, ...saved }, patch, PROFILE_FIELDS))));
      }
      if ('forecastSites' in patch) changed.forecastSites = valueOf(parseForecastSites(patch.forecastSites));
      await store.savePreferences(changed);
      return { status: 200, body: replyFor(changed) };
    }),
  ];
}
