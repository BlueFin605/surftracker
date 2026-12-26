/** Which places are copied when a person joins or leaves a crew. No reading or writing here. */
import type { Location, PlaceMatches, Rating, Spot } from '@surftracker/surf-core';

export interface Places {
  locations: Location[];
  spots: Spot[];
}

/** Where the ratings of a person's own spot belong, by the id of that spot. */
export type Moves = Record<string, Pick<Rating, 'spotId' | 'locationId'>>;

export interface JoinPlan {
  /** Places the crew does not have yet. */
  added: Places;
  moves: Moves;
  /** Ids in the crew of every place the person came with, so they can take a copy when they leave. */
  brought: string[];
}

/**
 * A place whose id the crew already has is that place, whatever the person says: they were in this crew before. That
 * also means a move never points at a spot that itself moves, so moves can safely be made twice.
 * A match to a place the crew does not have (any more) is treated as no match.
 */
export function planJoin(mine: Places, crew: Places, matches: PlaceMatches, memberId: string): JoinPlan {
  const crewLocations = new Map(crew.locations.map((l) => [l.id, l]));
  const crewSpots = new Map(crew.spots.map((s) => [s.id, s]));
  const crewLocationFor = (id: string): Location | undefined => crewLocations.get(id) ?? crewLocations.get(matches.locations[id] ?? '');

  const plan: JoinPlan = { added: { locations: [], spots: [] }, moves: {}, brought: [] };
  for (const location of mine.locations) {
    const same = crewLocationFor(location.id);
    if (!same) plan.added.locations.push({ ...location, addedBy: memberId });
    plan.brought.push(same?.id ?? location.id);
  }
  for (const spot of mine.spots) {
    const locationId = crewLocationFor(spot.locationId)?.id ?? spot.locationId;
    const chosen = crewSpots.get(matches.spots[spot.id] ?? '');
    const same = crewSpots.get(spot.id) ?? (chosen?.locationId === locationId ? chosen : undefined);
    if (!same) plan.added.spots.push({ ...spot, locationId, addedBy: memberId });
    const to = { spotId: same?.id ?? spot.id, locationId: same?.locationId ?? locationId };
    if (to.spotId !== spot.id || to.locationId !== spot.locationId) plan.moves[spot.id] = to;
    plan.brought.push(to.spotId);
  }
  return plan;
}

/** What a person takes when they leave: the places they came with, added or rated. */
export function placesToKeep(crew: Places, ratings: readonly Rating[], member: { id: string; brought: readonly string[] }): Places {
  const isTheirs = (place: Location | Spot): boolean => place.addedBy === member.id || member.brought.includes(place.id);
  const spots = crew.spots.filter((s) => isTheirs(s) || ratings.some((r) => r.spotId === s.id));
  const locations = crew.locations.filter((l) => isTheirs(l) || spots.some((s) => s.locationId === l.id));
  const own = <P extends Location | Spot>(place: P): P => ({ ...place, addedBy: undefined });
  return { locations: locations.map(own), spots: spots.map(own) };
}
