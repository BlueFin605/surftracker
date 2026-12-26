import { describe, expect, it } from 'vitest';
import { mergePatch, parseCoordinates, parseIsoTime, parseLocation, parseNewLocation, parseProfile, parseRating, parseSpot, LOCATION_FIELDS } from '../src/index';

const NOW = new Date('2026-12-25T10:00:00.000Z');
const rating = { spotId: 'spot-1', at: '2026-12-25T09:00:00Z', size: 3, breaking: 4 };

describe('location rules (FR2.1, FR5.2)', () => {
  it('accepts a trimmed name with https site links', () => {
    expect(parseLocation({ name: '  Omaha ', lat: -36.34, lon: 174.79, surflineUrl: 'https://example.com/surf', swellmapUrl: '' })).toEqual({
      ok: true,
      value: { name: 'Omaha', lat: -36.34, lon: 174.79, surflineUrl: 'https://example.com/surf' },
    });
  });

  it.each([
    [{ name: '   ' }, 'name'],
    [{ name: 'x'.repeat(81) }, 'name'],
    [{ name: 5 }, 'name'],
    [{ name: 'Omaha' }, 'lat'],
    [{ name: 'Omaha', lat: 0, lon: 181 }, 'lon'],
    [{ name: 'Omaha', lat: 0, lon: 0, surflineUrl: 'http://example.com' }, 'surflineUrl'],
    [{ name: 'Omaha', lat: 0, lon: 0, swellmapUrl: 'javascript:alert(1)' }, 'swellmapUrl'],
    [{ name: 'Omaha', lat: 0, lon: 0, swellmapUrl: 'not a link' }, 'swellmapUrl'],
    [null, 'body'],
  ])('refuses %j and names the field', (input, field) => {
    expect(parseLocation(input)).toMatchObject({ ok: false, field });
  });

  it('merges a patch: null clears an optional field, unknown fields are dropped', () => {
    const merged = mergePatch({ name: 'Omaha', surflineUrl: 'https://example.com/a' }, { surflineUrl: null, id: 'evil' }, LOCATION_FIELDS);
    expect(merged).toEqual({ name: 'Omaha' });
  });
});

describe('new location rules', () => {
  const omaha = { name: 'Omaha', lat: -36.34, lon: 174.8 };

  it('takes a direction for the first spot, which can be left out', () => {
    expect(parseNewLocation({ ...omaha, facingDeg: 60 })).toEqual({ ok: true, value: { ...omaha, facingDeg: 60 } });
    expect(parseNewLocation({ ...omaha, facingDeg: null })).toEqual({ ok: true, value: omaha });
    expect(parseLocation({ ...omaha, facingDeg: 60 })).toEqual({ ok: true, value: omaha });
  });

  it('refuses what a location or a spot would', () => {
    expect(parseNewLocation({ ...omaha, facingDeg: 360 })).toMatchObject({ ok: false, field: 'facingDeg' });
    expect(parseNewLocation({ ...omaha, name: ' ' })).toMatchObject({ ok: false, field: 'name' });
  });
});

describe('spot rules (FR2.3, FR2.5)', () => {
  it('accepts coordinates on the limits and an optional facing direction', () => {
    expect(parseSpot({ name: 'North', lat: -90, lon: 180, facingDeg: 45 })).toEqual({
      ok: true,
      value: { name: 'North', lat: -90, lon: 180, facingDeg: 45 },
    });
  });

  it.each([
    [{ lat: -90.01, lon: 0 }, 'lat'],
    [{ lat: 90.01, lon: 0 }, 'lat'],
    [{ lat: 0, lon: 180.01 }, 'lon'],
    [{ lat: 0, lon: -180.01 }, 'lon'],
    [{ lat: '1', lon: 0 }, 'lat'],
    [{ lat: Number.NaN, lon: 0 }, 'lat'],
  ])('refuses coordinates %j with a message', (coords, field) => {
    const result = parseCoordinates(coords);
    expect(result).toMatchObject({ ok: false, field });
    expect(result.ok ? '' : result.message).toMatch(/between -\d+ and \d+/);
  });

  it.each([-1, 360, 'north'])('refuses facing direction %j', (facingDeg) => {
    expect(parseSpot({ name: 'North', lat: 0, lon: 0, facingDeg })).toMatchObject({ ok: false, field: 'facingDeg' });
  });
});

describe('rating rules (FR3.1, FR3.2, FR3.5, FR4.3, FR5.1)', () => {
  it('accepts a full rating and normalises the time to UTC', () => {
    const result = parseRating(
      {
        ...rating,
        at: '2026-12-25T22:00:00+13:00',
        note: ' Clean ',
        surflineRating: 'Fair',
        swellmapRating: '6/10',
        corrections: { swellHeightM: 1.4, tideStage: 'mid', tideRising: false, windSpeedKmh: null },
      },
      NOW,
    );
    expect(result).toEqual({
      ok: true,
      value: {
        spotId: 'spot-1',
        at: '2026-12-25T09:00:00.000Z',
        size: 3,
        breaking: 4,
        note: 'Clean',
        surflineRating: 'Fair',
        swellmapRating: '6/10',
        corrections: { swellHeightM: 1.4, tideStage: 'mid', tideRising: false },
      },
    });
  });

  it('accepts now and refuses any later time', () => {
    expect(parseRating({ ...rating, at: NOW.toISOString() }, NOW).ok).toBe(true);
    expect(parseRating({ ...rating, at: '2026-12-25T10:00:01Z' }, NOW)).toMatchObject({ ok: false, field: 'at' });
  });

  it.each(['size', 'breaking'])('requires %s to be a whole number from 1 to 9', (field) => {
    for (const bad of [0, 10, 2.5, '3', undefined, null]) {
      expect(parseRating({ ...rating, [field]: bad }, NOW)).toMatchObject({ ok: false, field });
    }
    for (const good of [1, 9]) expect(parseRating({ ...rating, [field]: good }, NOW).ok).toBe(true);
  });

  it('limits the note to 1,000 characters', () => {
    expect(parseRating({ ...rating, note: 'x'.repeat(1000) }, NOW).ok).toBe(true);
    expect(parseRating({ ...rating, note: 'x'.repeat(1001) }, NOW)).toMatchObject({ ok: false, field: 'note' });
  });

  it.each([
    [{ swellHeightM: -1 }, 'corrections.swellHeightM'],
    [{ swellDirectionDeg: 361 }, 'corrections.swellDirectionDeg'],
    [{ tideStage: 'full' }, 'corrections.tideStage'],
    [{ tideRising: 'yes' }, 'corrections.tideRising'],
    ['big', 'corrections'],
  ])('refuses the correction %j', (corrections, field) => {
    expect(parseRating({ ...rating, corrections }, NOW)).toMatchObject({ ok: false, field });
  });

  it('ignores looked-up values sent by the caller', () => {
    const result = parseRating({ ...rating, lookedUp: { swellHeightM: 9 }, userId: 'someone' }, NOW);
    expect(result.ok && Object.keys(result.value)).toEqual(['spotId', 'at', 'size', 'breaking', 'corrections']);
  });
});

describe('parseIsoTime', () => {
  it.each(['2026-02-30T10:00:00Z', '2026-12-25', '2026-12-25T10:00:00', 'yesterday', 12])('refuses %j', (at) => {
    expect(parseIsoTime(at)).toMatchObject({ ok: false, field: 'at' });
  });
});

describe('profile rules', () => {
  it('accepts a range, including one where both ends are the same', () => {
    expect(parseProfile({ minSwellM: 0.5, maxSwellM: 1, sub: 'evil' })).toEqual({ ok: true, value: { minSwellM: 0.5, maxSwellM: 1 } });
    expect(parseProfile({ minSwellM: 1, maxSwellM: 1 })).toMatchObject({ ok: true });
  });

  it.each([
    [{ maxSwellM: 1 }, 'minSwellM'],
    [{ minSwellM: 0, maxSwellM: 1 }, 'minSwellM'],
    [{ minSwellM: '0.5', maxSwellM: 1 }, 'minSwellM'],
    [{ minSwellM: 0.5, maxSwellM: 11 }, 'maxSwellM'],
    [{ minSwellM: 2, maxSwellM: 1 }, 'maxSwellM'],
    [null, 'body'],
  ])('refuses %j and names the field', (input, field) => {
    expect(parseProfile(input)).toMatchObject({ ok: false, field });
  });
});
