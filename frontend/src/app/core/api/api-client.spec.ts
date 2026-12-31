import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import { ApiClient, errorText, ratingCountToConfirm } from './api-client';

const API = environment.apiBaseUrl;

describe('ApiClient', () => {
  it('calls the routes the server has', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const api = TestBed.inject(ApiClient);
    const server = TestBed.inject(HttpTestingController);
    const replies = Promise.all([api.locations(), api.deleteSpot('s 1', false), api.deleteLocation('l1', true), api.conditions('l1', '2026-12-25T00:00:00Z'), api.profile(), api.saveProfile({ minSwellM: 1, maxSwellM: 2 })]);
    server.expectOne({ method: 'GET', url: `${API}/locations` }).flush({ locations: [] });
    server.expectOne({ method: 'DELETE', url: `${API}/spots/s%201` }).flush(null);
    server.expectOne({ method: 'DELETE', url: `${API}/locations/l1?confirm=true` }).flush(null);
    server.expectOne((r) => r.url === `${API}/conditions` && r.params.get('locationId') === 'l1' && r.params.get('at') === '2026-12-25T00:00:00Z').flush({});
    server.expectOne({ method: 'GET', url: `${API}/profile` }).flush({});
    const saved = server.expectOne({ method: 'PATCH', url: `${API}/profile` });
    expect(saved.request.body).toEqual({ minSwellM: 1, maxSwellM: 2 });
    saved.flush({});
    expect((await replies)[0]).toEqual([]);
    server.verify();
  });
  it('reads and changes what an AI assistant may do', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const api = TestBed.inject(ApiClient);
    const server = TestBed.inject(HttpTestingController);
    const replies = Promise.all([api.assistantAccess(), api.saveAssistantAccess('read')]);
    server.expectOne({ method: 'GET', url: `${API}/assistant-access` }).flush({ access: 'off' });
    const saved = server.expectOne({ method: 'PATCH', url: `${API}/assistant-access` });
    expect(saved.request.body).toEqual({ access: 'read' });
    saved.flush({ access: 'read' });
    expect(await replies).toEqual(['off', 'read']);
    server.verify();
  });
});

describe('the crew', () => {
  it("merges everyone's ratings, newest first, and calls the crew routes", async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const api = TestBed.inject(ApiClient);
    const server = TestBed.inject(HttpTestingController);
    const matches = { locations: {}, spots: {} };
    const replies = Promise.all([api.ratings(), api.crew(), api.joinCrew('abc-1', 'Sam', matches), api.leaveCrew('m1')]);
    const rating = (id: string, day: number) => ({ id, at: `2026-12-0${day}T00:00:00.000Z`, createdAt: '2026-12-26T00:00:00.000Z' });
    server.expectOne({ method: 'GET', url: `${API}/ratings` }).flush({ ratings: [rating('c', 3), rating('a', 1)], crewRatings: [rating('b', 2)] });
    server.expectOne({ method: 'GET', url: `${API}/crew` }).flush({ crew: null });
    const joined = server.expectOne({ method: 'POST', url: `${API}/crew/join` });
    expect(joined.request.body).toEqual({ invite: 'abc-1', name: 'Sam', matches });
    joined.flush({ crew: { members: [] } });
    server.expectOne({ method: 'DELETE', url: `${API}/crew/members/m1` }).flush(null);
    const [ratings, crew] = await replies;
    expect(ratings.map((r) => r.id)).toEqual(['c', 'b', 'a']);
    expect(crew).toBeNull();
    server.verify();
  });
});

describe('error text', () => {
  const failure = (status: number, error: unknown = null) => new HttpErrorResponse({ status, error });

  it("shows the server's own message for bad input, and plain words otherwise", () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(errorText(failure(400, { error: 'validation', field: 'at', message: 'The time cannot be in the future.' }))).toBe('The time cannot be in the future.');
    expect(errorText(failure(409, { error: 'crew_full' }))).toBe('This crew is full.');
    expect(errorText(failure(0))).toContain('Could not reach');
    expect(log).not.toHaveBeenCalled();
    expect(errorText(failure(500, { error: 'internal' }))).toBe('Something went wrong. Please try again.');
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it('finds the rating count only in a confirmation request', () => {
    expect(ratingCountToConfirm(failure(409, { error: 'confirm_required', ratingCount: 3 }))).toBe(3);
    expect(ratingCountToConfirm(failure(409, { error: 'other' }))).toBeUndefined();
    expect(ratingCountToConfirm(new Error('x'))).toBeUndefined();
  });
});
