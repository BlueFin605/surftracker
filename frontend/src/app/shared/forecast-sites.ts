import { DEFAULT_FORECAST_SITES } from '@surftracker/surf-core';
import type { ApiClient } from '../core/api/api-client';

/** The forecast sites the person looks at. A form is still of use without them, so a failure gives the usual ones. */
export async function loadForecastSites(api: ApiClient): Promise<readonly string[]> {
  try {
    return (await api.profile()).forecastSites;
  } catch (err: unknown) {
    console.warn('The forecast sites could not be loaded', err);
    return DEFAULT_FORECAST_SITES;
  }
}
