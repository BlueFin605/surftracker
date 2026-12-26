/** A crew: people who see each other's logs. Which places are the same, and the rules for a name. */
import type { LocationWithSpots, Rating, Spot } from './types';

/** Someone in a crew, as the others see them. */
export interface CrewPerson {
  id: string;
  name: string;
}

export interface CrewMember extends CrewPerson {
  joinedAt: string;
  isYou: boolean;
}

export interface Crew {
  /** Longest-standing first. The first one can remove the others. */
  members: CrewMember[];
}

/** Another crew member's rating. Never used for scores: what size is right differs between people. */
export interface CrewRating extends Rating {
  by: CrewPerson;
}

/** Reply of POST /crew/invites. */
export interface Invite {
  invite: string;
  expiresAt: string;
}

/** One of the person's locations, and the crew's locations near it, nearest first. */
export interface NearbyPlaces {
  mine: LocationWithSpots;
  crew: LocationWithSpots[];
}

/** Reply of GET /crew/invites/{invite}. */
export interface InviteDetails {
  members: string[];
  nearby: NearbyPlaces[];
}

/** Which of the crew's places the person's own are, by id. A place left out is a different one. */
export interface PlaceMatches {
  locations: Record<string, string>;
  spots: Record<string, string>;
}

/** The person's locations are shown beside the crew's locations this near. */
export const NEARBY_KM = 5;
/** Locations this near are probably the same beach. */
export const SAME_LOCATION_KM = 2;
/** Spots this near are probably the same spot. */
export const SAME_SPOT_KM = 0.3;

interface Pin {
  lat: number;
  lon: number;
}

const EARTH_RADIUS_KM = 6371;
const radians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Distance over the ground (haversine). */
export function distanceKm(a: Pin, b: Pin): number {
  const half = (from: number, to: number): number => Math.sin(radians(to - from) / 2) ** 2;
  const h = half(a.lat, b.lat) + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * half(a.lon, b.lon);
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The places within a distance, nearest first. */
export function placesWithin<P extends Pin>(pin: Pin, places: readonly P[], km: number): P[] {
  return places
    .map((place) => ({ place, away: distanceKm(pin, place) }))
    .filter(({ away }) => away <= km)
    .sort((a, b) => a.away - b.away)
    .map(({ place }) => place);
}

/** Capitals and spaces around a name do not make it a different one. */
export const isSameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The crew's spot that is probably this one: the one with its name, otherwise the nearest close by. */
export const likelySpot = (spot: Spot, crewSpots: readonly Spot[]): Spot | undefined =>
  crewSpots.find((s) => s.id === spot.id) ?? crewSpots.find((s) => isSameName(s.name, spot.name)) ?? placesWithin(spot, crewSpots, SAME_SPOT_KM)[0];

/** The crew's location that is probably this one. `crew` is nearest first. */
export const likelyLocation = ({ mine, crew }: NearbyPlaces): LocationWithSpots | undefined =>
  crew.find((l) => l.id === mine.id) ?? crew.find((l) => distanceKm(mine, l) <= SAME_LOCATION_KM);
