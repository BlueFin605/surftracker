import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import {
  newestFirst,
  type BestPlaces,
  type ConditionsResult,
  type Crew,
  type CrewPerson,
  type ForecastDay,
  type Invite,
  type InviteDetails,
  type Location,
  type LocationForecast,
  type LocationInput,
  type LocationWithSpots,
  type NewLocationInput,
  type PlaceMatches,
  type Profile,
  type ProfileReply,
  type Rating,
  type RatingInput,
  type Spot,
  type SpotInput,
  type SurfLog,
} from '@surftracker/surf-core';
import { firstValueFrom, type Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

/** For a PATCH: null clears an optional field, and a field left out stays as it is. */
export type Patch<T> = { [K in keyof T]?: T[K] | null };

/** A rating in a list. `by` is whose it is, and is left out for the person's own. */
export type ListedRating = Rating & { by?: CrewPerson };

/** What an AI assistant may do with the person's data. */
export type AssistantAccess = 'off' | 'read' | 'change';

const url = (...parts: string[]): string => [environment.apiBaseUrl, ...parts.map(encodeURIComponent)].join('/');

/** The surftracker API. Failures reject with an HttpErrorResponse: show them with `errorText`. */
@Injectable({ providedIn: 'root' })
export class ApiClient {
  private readonly http = inject(HttpClient);

  private readonly once = <T>(reply: Observable<T>): Promise<T> => firstValueFrom(reply);

  profile(): Promise<ProfileReply> {
    return this.once(this.http.get<ProfileReply>(url('profile')));
  }
  saveProfile(profile: Profile): Promise<ProfileReply> {
    return this.once(this.http.patch<ProfileReply>(url('profile'), profile));
  }
  async saveForecastSites(forecastSites: string[]): Promise<string[]> {
    return (await this.once(this.http.patch<ProfileReply>(url('profile'), { forecastSites }))).forecastSites;
  }

  async assistantAccess(): Promise<AssistantAccess> {
    return (await this.once(this.http.get<{ access: AssistantAccess }>(url('assistant-access')))).access;
  }
  async saveAssistantAccess(access: AssistantAccess): Promise<AssistantAccess> {
    return (await this.once(this.http.patch<{ access: AssistantAccess }>(url('assistant-access'), { access }))).access;
  }

  async locations(): Promise<LocationWithSpots[]> {
    return (await this.once(this.http.get<{ locations: LocationWithSpots[] }>(url('locations')))).locations;
  }
  /** The reply has the first spot, which is made with it. */
  addLocation(input: NewLocationInput): Promise<LocationWithSpots> {
    return this.once(this.http.post<LocationWithSpots>(url('locations'), input));
  }
  changeLocation(id: string, patch: Patch<LocationInput>): Promise<Location> {
    return this.once(this.http.patch<Location>(url('locations', id), patch));
  }
  /** Without `confirm`, a location that has ratings answers 409: see `ratingCountToConfirm`. */
  async deleteLocation(id: string, confirm: boolean): Promise<void> {
    await this.once(this.http.delete(url('locations', id), { params: confirm ? { confirm } : {} }));
  }

  addSpot(locationId: string, input: SpotInput): Promise<Spot> {
    return this.once(this.http.post<Spot>(url('locations', locationId, 'spots'), input));
  }
  changeSpot(id: string, patch: Patch<SpotInput>): Promise<Spot> {
    return this.once(this.http.patch<Spot>(url('spots', id), patch));
  }
  /** As for `deleteLocation`. */
  async deleteSpot(id: string, confirm: boolean): Promise<void> {
    await this.once(this.http.delete(url('spots', id), { params: confirm ? { confirm } : {} }));
  }

  /** The person's own and the rest of their crew's, newest first. */
  async ratings(): Promise<ListedRating[]> {
    const { ratings, crewRatings } = await this.once(this.http.get<SurfLog>(url('ratings')));
    return [...ratings, ...crewRatings].sort(newestFirst);
  }
  addRating(input: RatingInput): Promise<Rating> {
    return this.once(this.http.post<Rating>(url('ratings'), input));
  }
  changeRating(id: string, patch: Patch<RatingInput>): Promise<Rating> {
    return this.once(this.http.patch<Rating>(url('ratings', id), patch));
  }
  async deleteRating(id: string): Promise<void> {
    await this.once(this.http.delete(url('ratings', id)));
  }

  /** Every hour of the day a surf was on, as kept with it. */
  ratingDay(id: string): Promise<ForecastDay> {
    return this.once(this.http.get<ForecastDay>(url('ratings', id, 'day')));
  }

  async crew(): Promise<Crew | null> {
    return (await this.once(this.http.get<{ crew: Crew | null }>(url('crew')))).crew;
  }
  async startCrew(name: string): Promise<Crew> {
    return (await this.once(this.http.post<{ crew: Crew }>(url('crew'), { name }))).crew;
  }
  inviteToCrew(): Promise<Invite> {
    return this.once(this.http.post<Invite>(url('crew', 'invites'), {}));
  }
  crewInvite(invite: string): Promise<InviteDetails> {
    return this.once(this.http.get<InviteDetails>(url('crew', 'invites', invite)));
  }
  async joinCrew(invite: string, name: string, matches: PlaceMatches): Promise<Crew> {
    return (await this.once(this.http.post<{ crew: Crew }>(url('crew', 'join'), { invite, name, matches }))).crew;
  }
  /** Takes the person out, or someone else when the person is the longest-standing member. */
  async leaveCrew(memberId: string): Promise<void> {
    await this.once(this.http.delete(url('crew', 'members', memberId)));
  }

  conditions(locationId: string, at: string): Promise<ConditionsResult> {
    return this.once(this.http.get<ConditionsResult>(url('conditions'), { params: { locationId, at } }));
  }
  /** Seven days from a date such as 2026-12-27. */
  forecast(locationId: string, from: string): Promise<LocationForecast> {
    return this.once(this.http.get<LocationForecast>(url('locations', locationId, 'forecast'), { params: { from } }));
  }
  best(date: string): Promise<BestPlaces> {
    return this.once(this.http.get<BestPlaces>(url('best'), { params: { date } }));
  }
}

interface ErrorBody {
  error?: string;
  message?: string;
  ratingCount?: number;
}
const bodyOf = (err: HttpErrorResponse): ErrorBody => (typeof err.error === 'object' && err.error !== null ? (err.error as ErrorBody) : {});

/** The number of ratings that would go too, when a delete was refused until the person confirms it. */
export function ratingCountToConfirm(err: unknown): number | undefined {
  if (!(err instanceof HttpErrorResponse) || err.status !== 409) return undefined;
  const { error, ratingCount } = bodyOf(err);
  return error === 'confirm_required' ? ratingCount : undefined;
}

export const isNotFound = (err: unknown): boolean => err instanceof HttpErrorResponse && err.status === 404;

/** Refusals that the person can do something about, by the server's code for them. */
const REFUSALS: Partial<Record<string, string>> = {
  in_use: 'Someone else in your crew has logged surfs here, so it cannot be deleted.',
  already_in_crew: 'You are already in a crew. To join or start another, leave it first from the Crew page.',
  crew_full: 'This crew is full.',
  too_many_invites: 'Your crew has made a lot of invite links this week. Send one again that still works, or wait until one runs out.',
  not_allowed: 'Only the longest-standing member can remove someone.',
  try_again: 'Someone else changed the crew at the same time. Please try again.',
};

/** What to tell the person about a failure. Anything unexpected is also logged. */
export function errorText(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    if (err.status === 0) return 'Could not reach surftracker. Check your connection and try again.';
    if (err.status === 401) return 'Please sign in again.';
    if (err.status === 404) return 'This was not found. It may have been deleted.';
    const { error, message } = bodyOf(err);
    if (error === 'validation' && message) return message;
    const refusal = REFUSALS[error ?? ''];
    if (refusal) return refusal;
  }
  console.error(err);
  return 'Something went wrong. Please try again.';
}
