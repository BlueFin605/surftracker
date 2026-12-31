import type { CrewRating } from './crew';

/** Where the tide sits between the neighbouring low and high. */
export type TideStage = 'low' | 'mid' | 'high';

/** Surf conditions at one place and time. A missing field is "not available"; it is never a zero. */
export interface Conditions {
  swellHeightM?: number;
  swellDirectionDeg?: number;
  swellPeriodS?: number;
  windDirectionDeg?: number;
  windSpeedKmh?: number;
  tideHeightM?: number;
  tideStage?: TideStage;
  tideRising?: boolean;
}

/** What a person has said about themselves: the swell they like best, in metres. Used only by the forecast score. */
export interface Profile {
  minSwellM: number;
  maxSwellM: number;
}

/** Everything a person can set in Preferences. */
export interface Preferences extends Profile {
  /** Names of the forecast sites they look at. Offered when they link a place or note what a site said. */
  forecastSites: string[];
}

/** Reply of GET and PATCH /profile. */
export interface ProfileReply extends Preferences {
  /** False while the range is only the usual one, as the person has not saved theirs yet. */
  isSaved: boolean;
}

/** A place's own page on a forecast site. It keeps the site's name, as the person's list can change and a crew's lists differ. */
export interface ForecastLink {
  site: string;
  url: string;
}

export interface Surfcam {
  name?: string;
  url: string;
}

/** What a forecast site said about a surf, in its own words. */
export interface SiteRating {
  site: string;
  rating: string;
}

/** The fields a person can write on a location. */
export interface LocationInput {
  name: string;
  /** Where conditions are looked up for the location and all its spots. */
  lat: number;
  lon: number;
  forecastLinks?: ForecastLink[];
  surfcams?: Surfcam[];
}

/** A location to add. The direction is for the first spot, which is made with it. */
export interface NewLocationInput extends LocationInput {
  facingDeg?: number;
}

export interface Location extends LocationInput {
  id: string;
  /** The crew member who added it. Only on a crew's places. */
  addedBy?: string;
  createdAt: string;
  updatedAt: string;
}

/** The fields a person can write on a spot. */
export interface SpotInput {
  name: string;
  lat: number;
  lon: number;
  /** Compass direction the beach faces (towards the sea), 0 to 359. Used only by the forecast score. */
  facingDeg?: number;
}

export interface Spot extends SpotInput {
  id: string;
  locationId: string;
  /** As for a location. */
  addedBy?: string;
  createdAt: string;
  updatedAt: string;
}

/** The fields a person can write on a rating. Looked-up conditions are not among them. */
export interface RatingInput {
  spotId: string;
  /** UTC ISO time. */
  at: string;
  /** 1 to 9, from far too small to far too big for the person. 4 to 6 is the perfect size. */
  size: number;
  /** 1 to 9, from hardly breaking to dumping in the shallows. 5 is perfect. */
  breaking: number;
  /** 1 to 5, from not worth getting out of bed to absolutely worth the trip. */
  worthTrip: number;
  note?: string;
  corrections: Conditions;
  siteRatings?: SiteRating[];
}

export interface Rating extends Omit<RatingInput, 'worthTrip'> {
  /** As in {@link RatingInput}. Ratings from before it was asked have none. */
  worthTrip?: number;
  id: string;
  locationId: string;
  /** What the server looked up. Kept beside `corrections`; use `effectiveConditions` to read both. */
  lookedUp: Conditions;
  createdAt: string;
  updatedAt: string;
}

export interface LocationWithSpots extends Location {
  spots: Spot[];
}

/** `ok`: looked up. `beyond_forecast`: the date is further ahead than the swell forecast. `unavailable`: the lookup failed or is capped. */
export type LookupStatus = 'ok' | 'beyond_forecast' | 'unavailable';

/** Reply of GET /conditions. */
export interface ConditionsResult {
  status: LookupStatus;
  conditions: Conditions;
  /** The whole day that holds the time. */
  day: ForecastDay;
}

/** One day of a location's forecast, in the location's own time zone. `hours` is empty when nothing is known. */
export interface ForecastDay {
  date: string;
  status: LookupStatus;
  hours: HourConditions[];
}

export interface SpotWithRatings extends Spot {
  /** The person's ratings for the spot, newest first. */
  ratings: Rating[];
  /** The rest of the crew's, newest first. Kept apart, because scores use only the person's own. */
  crewRatings: CrewRating[];
}

/** Reply of GET /ratings. */
export interface SurfLog {
  ratings: Rating[];
  crewRatings: CrewRating[];
}

/** Reply of GET /locations/{id}/forecast: days in a row, whose conditions every spot shares. */
export interface LocationForecast {
  location: Location;
  days: ForecastDay[];
  spots: SpotWithRatings[];
  /** Whose scores to work out. */
  profile: Profile;
}

/** One hour of a day at a location. `localHour` is the hour of the day (0 to 23) in the location's own time zone. */
export interface HourConditions {
  at: string;
  localHour: number;
  conditions: Conditions;
}

/** `ratings`: scored from the person's own similar ratings. `forecast`: from the general score. `none`: no score possible. */
export type ScoreSource = 'ratings' | 'forecast' | 'none';

/** The best hour found for a spot and why. */
export interface SpotScore {
  source: ScoreSource;
  /** How many past ratings the score uses; 0 unless `source` is `ratings`. */
  ratingCount: number;
  /** 1 to 5. Absent when `source` is `none`. */
  score?: number;
  best?: HourConditions;
}

/** One entry in the reply of GET /best. */
export interface BestEntry extends SpotScore {
  spotId: string;
  spotName: string;
  /** Where the spot itself is, not the location whose conditions it shares. */
  lat: number;
  lon: number;
  locationId: string;
  locationName: string;
  status: LookupStatus;
  /** Set when the date is today and no daylight is left, so there is nothing to score. */
  daylightOver?: true;
}

/** A place on the Best page, with its spots best first. */
export interface BestPlace {
  locationId: string;
  locationName: string;
  spots: [BestEntry, ...BestEntry[]];
}

/** Reply of GET /best. */
export interface BestPlaces {
  date: string;
  entries: BestEntry[];
  /** What the forecast scores were worked out for. */
  profile: Profile;
}
