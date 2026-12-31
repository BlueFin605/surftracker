import { describe, expect, it } from 'vitest';
import { mergePatch, parseCoordinates, parseForecastSites, parseIsoTime, parseLocation, parseNewLocation, parseProfile, parseRating, parseSpot, LOCATION_FIELDS } from '../src/index';

const NOW = new Date('2026-12-25T10:00:00.000Z');
const rating = { spotId: 'spot-1', at: '2026-12-25T09:00:00Z', size: 3, breaking: 4 };

describe('location rules (FR2.1, FR5.2)', () => {
  const omaha = { name: 'Omaha', lat: -36.34, lon: 174.79 };

  it('accepts a trimmed name with https links to forecast sites and surfcams', () => {
    const forecastLinks = [{ site: ' Windguru ', url: ' https://example.com/surf ' }];
    const surfcams = [{ name: ' North end ', url: 'https://example.com/cam' }, { name: '', url: 'https://example.com/cam2' }];
    expect(parseLocation({ ...omaha, name: '  Omaha ', forecastLinks, surfcams })).toEqual({
      ok: true,
      value: {
        ...omaha,
        forecastLinks: [{ site: 'Windguru', url: 'https://example.com/surf' }],
        surfcams: [{ name: 'North end', url: 'https://example.com/cam' }, { url: 'https://example.com/cam2' }],
      },
    });
  });

  it('drops links left blank, and leaves out a list with nothing in it', () => {
    expect(parseLocation({ ...omaha, forecastLinks: [{ site: 'Windguru', url: ' ' }], surfcams: [{ url: '' }] })).toEqual({ ok: true, value: omaha });
    expect(parseLocation({ ...omaha, forecastLinks: null, surfcams: [] })).toEqual({ ok: true, value: omaha });
  });

  it('takes 10 links of a kind and no more', () => {
    const cams = (count: number) => Array.from({ length: count }, () => ({ url: 'https://example.com/cam' }));
    expect(parseLocation({ ...omaha, surfcams: cams(10) }).ok).toBe(true);
    expect(parseLocation({ ...omaha, surfcams: cams(11) })).toMatchObject({ ok: false, field: 'surfcams' });
  });

  it('names the site or surfcam in the message about its link', () => {
    expect(parseLocation({ ...omaha, forecastLinks: [{ site: 'Windguru', url: 'example.com' }] })).toMatchObject({ message: 'The Windguru link must start with https://' });
    expect(parseLocation({ ...omaha, surfcams: [{ name: 'North end', url: '' }] })).toMatchObject({ message: 'The North end surfcam needs a link.' });
  });

  it.each([
    [{ name: '   ' }, 'name'],
    [{ name: 'x'.repeat(81) }, 'name'],
    [{ name: 5 }, 'name'],
    [{ name: 'Omaha' }, 'lat'],
    [{ name: 'Omaha', lat: 0, lon: 181 }, 'lon'],
    [{ name: 'Omaha', lat: 0, lon: 0, forecastLinks: [{ site: 'Windguru', url: 'http://example.com' }] }, 'forecastLinks'],
    [{ name: 'Omaha', lat: 0, lon: 0, forecastLinks: [{ url: 'https://example.com' }] }, 'forecastLinks'],
    [{ name: 'Omaha', lat: 0, lon: 0, forecastLinks: 'https://example.com' }, 'forecastLinks'],
    [{ name: 'Omaha', lat: 0, lon: 0, forecastLinks: ['https://example.com'] }, 'forecastLinks'],
    [{ name: 'Omaha', lat: 0, lon: 0, surfcams: [{ url: 'javascript:alert(1)' }] }, 'surfcams'],
    [{ name: 'Omaha', lat: 0, lon: 0, surfcams: [{ url: 'not a link' }] }, 'surfcams'],
    [null, 'body'],
  ])('refuses %j and names the field', (input, field) => {
    expect(parseLocation(input)).toMatchObject({ ok: false, field });
  });

  it('merges a patch: null clears an optional field, unknown fields are dropped', () => {
    const merged = mergePatch({ name: 'Omaha', surfcams: [{ url: 'https://example.com/a' }] }, { surfcams: null, id: 'evil' }, LOCATION_FIELDS);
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
        siteRatings: [{ site: 'Windguru', rating: ' Fair ' }, { site: 'MetService', rating: '' }],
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
        siteRatings: [{ site: 'Windguru', rating: 'Fair' }],
        corrections: { swellHeightM: 1.4, tideStage: 'mid', tideRising: false },
      },
    });
  });

  it('refuses a site rating that is too long, has no site, or is given twice', () => {
    const withRatings = (...siteRatings: unknown[]) => parseRating({ ...rating, siteRatings }, NOW);
    expect(withRatings({ site: 'Windguru', rating: 'x'.repeat(41) })).toMatchObject({ field: 'siteRatings', message: 'The Windguru rating must be 1 to 40 characters.' });
    expect(withRatings({ rating: 'Fair' })).toMatchObject({ ok: false, field: 'siteRatings' });
    expect(withRatings({ site: 'Windguru', rating: '1' }, { site: 'windguru', rating: '2' })).toMatchObject({ ok: false, field: 'siteRatings' });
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

  it('takes worthTrip as a whole number from 1 to 5, and may be left out', () => {
    for (const worthTrip of [1, 5]) expect(parseRating({ ...rating, worthTrip }, NOW)).toMatchObject({ ok: true, value: { worthTrip } });
    for (const worthTrip of [undefined, null]) {
      const result = parseRating({ ...rating, worthTrip }, NOW);
      expect(result.ok && 'worthTrip' in result.value).toBe(false);
    }
    for (const worthTrip of [0, 6, 2.5, '3', true]) {
      expect(parseRating({ ...rating, worthTrip }, NOW)).toMatchObject({ ok: false, field: 'worthTrip' });
    }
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

describe('forecast site rules', () => {
  it('accepts names, trimmed, and an empty list', () => {
    expect(parseForecastSites([' Windguru ', 'Surfline'])).toEqual({ ok: true, value: ['Windguru', 'Surfline'] });
    expect(parseForecastSites([])).toEqual({ ok: true, value: [] });
  });

  it.each([
    { given: undefined },
    { given: 'Windguru' },
    { given: [''] },
    { given: [5] },
    { given: ['x'.repeat(41)] },
    { given: ['Windguru', ' windguru'] },
    { given: Array.from({ length: 11 }, (_, i) => `Site ${i}`) },
  ])('refuses $given', ({ given }) => {
    expect(parseForecastSites(given)).toMatchObject({ ok: false, field: 'forecastSites' });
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
