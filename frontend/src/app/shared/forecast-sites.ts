import { DEFAULT_FORECAST_SITES } from '@surftracker/surf-core';
import type { ApiClient } from '../core/api/api-client';

export interface LoadedSites {
  sites: readonly string[];
  /** Set when these are the usual sites, as the person's own could not be loaded. Show it beside them. */
  problem?: string;
}

/** The forecast sites the person looks at. A form is still of use without them, so a failure gives the usual ones. */
export async function loadForecastSites(api: ApiClient): Promise<LoadedSites> {
  try {
    return { sites: (await api.profile()).forecastSites };
  } catch (err: unknown) {
    console.warn('The forecast sites could not be loaded', err);
    return { sites: DEFAULT_FORECAST_SITES, problem: 'Your own list of forecast sites could not be loaded, so these are the usual ones.' };
  }
}
