import { ANIMATION_MODULE_TYPE, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding, type Routes } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ForecastDay, LocationWithSpots, Rating, Spot } from '@surftracker/surf-core';
import { ApiClient } from '../core/api/api-client';

@Component({ template: '' })
class Elsewhere {}

type ApiDouble = Partial<Record<keyof ApiClient, jest.Mock>>;

/** Shows one page inside a router, over a double of the API. Any other address shows an empty page. */
export async function openPage(routes: Routes, url: string, api: ApiDouble) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([...routes, { path: '**', component: Elsewhere }], withComponentInputBinding()),
      { provide: ApiClient, useValue: api },
      { provide: ANIMATION_MODULE_TYPE, useValue: 'NoopAnimations' }, // Dialogs open and close at once.
    ],
  });
  const harness = await RouterTestingHarness.create(url);
  const settle = async (): Promise<void> => {
    // Twice: a finished call often shows something that then settles in turn.
    for (let i = 0; i < 2; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      await harness.fixture.whenStable();
    }
  };
  await settle();

  /** The element with a test id, in the page or in a dialog over it. */
  const get = <T extends HTMLElement = HTMLElement>(testId: string): T => {
    const found = document.querySelector<T>(`[data-testid="${testId}"]`);
    if (!found) throw new Error(`Nothing on the page has data-testid="${testId}"`);
    return found;
  };

  return {
    get,
    settle,
    all: (testId: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)],
    text: () => (harness.routeNativeElement?.textContent ?? '').replace(/\s+/g, ' '),
    alert: () => document.querySelector('[role="alert"]')?.textContent.trim(),
    async click(testId: string): Promise<void> {
      get(testId).click();
      await settle();
    },
    /** Types into a box, or picks from a list, the way a browser reports it. */
    async fill(testId: string, value: string): Promise<void> {
      const box = get<HTMLInputElement>(testId);
      box.value = value;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      box.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
    },
  };
}

const CREATED = { createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' };

export const aSpot = (over: Partial<Spot> = {}): Spot => ({
  id: 's1',
  locationId: 'l1',
  name: 'North end',
  lat: -36.34,
  lon: 174.79,
  ...CREATED,
  ...over,
});

export const aLocation = (over: Partial<LocationWithSpots> = {}): LocationWithSpots => ({
  id: 'l1',
  name: 'Omaha',
  lat: -36.34,
  lon: 174.8,
  spots: [aSpot()],
  ...CREATED,
  ...over,
});

/** A day from midnight at a place 13 hours ahead of UTC, with the swell rising by 0.1 m an hour. */
export const aDay = (over: Partial<ForecastDay> = {}): ForecastDay => ({
  date: '2026-12-21',
  status: 'ok',
  hours: Array.from({ length: 24 }, (_, localHour) => ({
    at: new Date(Date.UTC(2026, 11, 20, 11 + localHour)).toISOString(),
    localHour,
    conditions: { swellHeightM: localHour / 10, windSpeedKmh: 10, tideHeightM: 1 },
  })),
  ...over,
});

export const aRating = (over: Partial<Rating> = {}): Rating => ({
  id: 'r1',
  spotId: 's1',
  locationId: 'l1',
  at: '2026-12-20T20:00:00.000Z',
  size: 5,
  breaking: 4,
  worthTrip: 4,
  lookedUp: { swellHeightM: 0.5, swellDirectionDeg: 45 },
  corrections: {},
  ...CREATED,
  ...over,
});
