import { describe, expect, it } from 'vitest';
import { distanceKm, isSameName, likelyLocation, likelySpot, parseCrewName, parsePlaceMatches, placesWithin, type LocationWithSpots, type Spot } from '../src';

const CREATED = { createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' };
const OMAHA = { lat: -36.34, lon: 174.79 };
/** `north` is in thousandths of a degree, each about 111 m. */
const pin = (north: number) => ({ lat: OMAHA.lat + north / 1000, lon: OMAHA.lon });
const spot = (id: string, name: string, north = 0): Spot => ({ id, name, locationId: 'l', ...pin(north), ...CREATED });
const location = (id: string, north = 0): LocationWithSpots => ({ id, name: id, ...pin(north), spots: [], ...CREATED });

describe('distances', () => {
  it('are over the ground, also across the date line', () => {
    expect(distanceKm(OMAHA, OMAHA)).toBe(0);
    expect(distanceKm(pin(0), pin(9))).toBeCloseTo(1, 2);
    expect(distanceKm({ lat: 0, lon: 179.99 }, { lat: 0, lon: -179.99 })).toBeCloseTo(2.2, 1);
  });

  it('pick the places near a pin, nearest first', () => {
    expect(placesWithin(OMAHA, [location('far', 100), location('b', 20), location('a', 10)], 5).map((l) => l.id)).toEqual(['a', 'b']);
  });
});

describe('places that are probably the same', () => {
  it('are the same record, else the nearest location close by', () => {
    const mine = location('mine');
    expect(likelyLocation({ mine, crew: [location('a', 5), location('mine', 30)] })?.id).toBe('mine');
    expect(likelyLocation({ mine, crew: [location('a', 5), location('b', 6)] })?.id).toBe('a');
    expect(likelyLocation({ mine, crew: [location('a', 30)] })).toBeUndefined();
  });

  it('are spots with the same name, else within 300 m', () => {
    const mine = spot('mine', 'North end');
    expect(likelySpot(mine, [spot('near', 'Bar', 1), spot('named', ' north END ', 9)])?.id).toBe('named');
    expect(likelySpot(mine, [spot('near', 'Bar', 2)])?.id).toBe('near');
    expect(likelySpot(mine, [spot('far', 'Bar', 4)])).toBeUndefined();
  });
});

describe('input', () => {
  it('takes a name of 1 to 30 characters', () => {
    expect(parseCrewName({ name: ' Sam ' })).toEqual({ ok: true, value: 'Sam' });
    for (const bad of [undefined, {}, { name: ' ' }, { name: 'x'.repeat(31) }]) expect(parseCrewName(bad).ok).toBe(false);
    expect(isSameName('Sam ', 'sam')).toBe(true);
  });

  it('takes the places that are the same by id, or none', () => {
    expect(parsePlaceMatches(undefined)).toEqual({ ok: true, value: { locations: {}, spots: {} } });
    expect(parsePlaceMatches({ locations: { a: 'b' } })).toEqual({ ok: true, value: { locations: { a: 'b' }, spots: {} } });
    expect(parsePlaceMatches({ spots: { a: 1 } })).toMatchObject({ ok: false, field: 'matches.spots' });
    expect(parsePlaceMatches([])).toMatchObject({ ok: false, field: 'matches' });
  });
});
