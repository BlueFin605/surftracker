import type { LookupStatus } from '@surftracker/surf-core';

/** What to say when there are no conditions to show, or an empty string when there are (FR6.3). */
export function lookupText(status: LookupStatus): string {
  if (status === 'beyond_forecast') return 'This date is further ahead than the swell forecast reaches (about 8 to 11 days).';
  return status === 'unavailable' ? 'The conditions are not available right now. Try again later.' : '';
}
