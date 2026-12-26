/**
 * Locations and ratings written when the app knew two forecast sites by name. They are changed to the present shape
 * whenever they are read, and are stored in it the next time they are saved.
 */
import type { ForecastLink, Location, Rating, SiteRating } from '@surftracker/surf-core';

type OlderLocation = Location & { surflineUrl?: string; swellmapUrl?: string };
type OlderRating = Rating & { surflineRating?: string; swellmapRating?: string };

export function currentLocation({ surflineUrl, swellmapUrl, ...location }: OlderLocation): Location {
  const older: ForecastLink[] = [];
  if (surflineUrl) older.push({ site: 'Surfline', url: surflineUrl });
  if (swellmapUrl) older.push({ site: 'SwellMap', url: swellmapUrl });
  return older.length > 0 ? { ...location, forecastLinks: [...older, ...(location.forecastLinks ?? [])] } : location;
}

export function currentRating({ surflineRating, swellmapRating, ...rating }: OlderRating): Rating {
  const older: SiteRating[] = [];
  if (surflineRating) older.push({ site: 'Surfline', rating: surflineRating });
  if (swellmapRating) older.push({ site: 'SwellMap', rating: swellmapRating });
  return older.length > 0 ? { ...rating, siteRatings: [...older, ...(rating.siteRatings ?? [])] } : rating;
}
