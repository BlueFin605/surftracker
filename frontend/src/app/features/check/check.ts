import { Component, computed, effect, inject, input, linkedSignal, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Router, RouterLink } from '@angular/router';
import { newestFirst, parseDate, similarFirst, type LocationForecast, type LocationWithSpots } from '@surftracker/surf-core';
import { ApiClient, errorText, type ListedRating } from '../../core/api/api-client';
import { ConditionsView } from '../../shared/conditions-view';
import { DataCredit } from '../../shared/data-credit';
import { ForecastChart } from '../../shared/forecast-chart/forecast-chart';
import { addDays, toLocalDate } from '../../shared/local-time';
import { lookupText } from '../../shared/lookup-text';
import { MapsLink } from '../../shared/maps-link';
import { HiddenPeople, PeopleFilter, isShared } from '../../shared/people-filter';
import { RatingCard } from '../../shared/rating-card';
import { ScoreNote } from '../../shared/score-note';
import { SiteLinks } from '../../shared/site-links';
import { DAY_HOURS, FORECAST_DAYS, WEEK_HOURS, clock, conditionsAt, nearestHour, shortDate, weekStart, type Moment } from '../../shared/forecast-chart/forecast-model';

/**
 * A location's forecast through a week, or through one day with past ratings from similar conditions first (FR6).
 * In a crew those are everyone's, but the scores come only from the person's own.
 */
@Component({
  selector: 'app-check',
  imports: [RouterLink, MatButtonModule, MatFormFieldModule, MatInputModule, ConditionsView, DataCredit, ForecastChart, MapsLink, PeopleFilter, RatingCard, ScoreNote, SiteLinks],
  template: `
    <h1>Check a location</h1>
    @if (locations(); as list) {
      @if (list.length === 0) {
        <p class="notice">Add a location first. <a routerLink="/places">Go to Places</a></p>
      } @else {
        <div class="choices">
          <mat-form-field floatLabel="always" subscriptSizing="dynamic">
            <mat-label>Location</mat-label>
            <select matNativeControl #locationBox data-testid="check-location" (change)="choose(locationBox.value)">
              <option value="" [selected]="chosen() === ''"></option>
              @for (option of list; track option.id) {
                <option [value]="option.id" [selected]="option.id === chosen()">{{ option.name }}</option>
              }
            </select>
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Date</mat-label>
            <input matInput #dateBox type="date" [value]="selected().date" data-testid="check-date" (change)="goTo(dateBox.value)" />
          </mat-form-field>
        </div>
        <app-site-links [location]="location()" />
      }
    } @else if (!error()) {
      <p role="status">Loading...</p>
    }

    @if (isDay() && chosen()) {
      <div class="day-bar">
        <button mat-stroked-button type="button" data-testid="back-to-week" (click)="open(selected().date, false)">Week</button>
        <h2 data-testid="day-title">{{ dateText(selected().date) }}</h2>
        <button mat-stroked-button type="button" aria-label="Previous day" data-testid="previous-day" (click)="open(dayFrom(-1), true)">&lsaquo;</button>
        <button mat-stroked-button type="button" aria-label="Next day" data-testid="next-day" (click)="open(dayFrom(1), true)">&rsaquo;</button>
      </div>
    }
    @if (loading()) {
      <p role="status">Looking up the conditions...</p>
    }
    @if (forecast(); as found) {
      @if (message(); as text) {
        <p class="notice" data-testid="lookup-message">{{ text }}</p>
      }
      <p class="moment" data-testid="selected-time">{{ dateText(shown().date) }}, {{ time(shown().hour) }}</p>
      <app-forecast-chart
        [days]="shownDays()"
        [spots]="found.spots"
        [profile]="found.profile"
        [hours]="hours()"
        [selected]="shown()"
        (selectedChange)="selected.set($event)"
        (dayOpened)="open($event, true)"
      />
      @if (found.spots.length > 0) {
        <p class="muted">Scores are out of 5. A dot marks a score from your own ratings; the rest come from the forecast.</p>
        <app-score-note [profile]="found.profile" />
      } @else {
        <p class="notice">Add a spot to see scores here. <a [routerLink]="['/places', found.location.id]">Go to {{ found.location.name }}</a></p>
      }

      @if (isDay()) {
        @if (hasConditions()) {
          <h2>At {{ time(shown().hour) }}</h2>
          <app-conditions [conditions]="conditions()" />
        }
        <app-people-filter [ratings]="pastRatings()" />
        @for (spot of ratedSpots(); track spot.id) {
          <section class="card" data-testid="spot-ratings">
            <h2>{{ spot.name }}</h2>
            <app-maps-link [spot]="spot" />
            <h3>Past ratings</h3>
            <ul class="plain-list">
              @for (rating of spot.past; track rating.id) {
                <li class="past" data-testid="past-rating">
                  @if (rating.similar) {
                    <strong class="similar">Similar conditions</strong>
                  }
                  <app-rating-card [rating]="rating" [named]="shared()" />
                </li>
              } @empty {
                <li class="muted">None to show for this spot.</li>
              }
            </ul>
          </section>
        }
      } @else {
        <p class="muted">Tap a day's heading for every hour and past ratings.</p>
      }
    }
    @if (error(); as message) {
      <p role="alert" class="error">{{ message }}</p>
    }
    <app-data-credit />
  `,
  styles: `
    .choices {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
      margin-bottom: 12px;
    }
    .day-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-top: 12px;
    }
    .day-bar h2 {
      flex: 1;
      margin: 0;
      text-align: center;
    }
    .moment {
      margin: 12px 0 8px;
      font-weight: 600;
    }
    section h2 {
      margin-top: 0;
    }
    h3 {
      margin: 12px 0 4px;
      font-size: 1rem;
    }
    .past {
      padding: 12px 0;
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
    .similar {
      display: block;
      color: var(--mat-sys-primary);
    }
  `,
})
export class Check {
  // From the address, so other pages can link to a day, and the browser's back button leaves the day view.
  readonly locationId = input<string | undefined>();
  readonly date = input<string | undefined>();
  readonly hour = input<string | undefined>();
  readonly view = input<string | undefined>();

  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);
  private readonly hidden = inject(HiddenPeople);
  protected readonly locations = signal<LocationWithSpots[] | null>(null);
  protected readonly forecast = signal<LocationForecast | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);

  private readonly today = toLocalDate(new Date().toISOString());
  /** Stays as it was when the address names no location, as when going back to where this page was opened. */
  protected readonly chosen = linkedSignal<string | undefined, string>({
    source: () => this.locationId(),
    computation: (id, previous) => id ?? previous?.value ?? '',
  });
  protected readonly location = computed(() => this.locations()?.find((l) => l.id === this.chosen()));
  protected readonly isDay = computed(() => this.view() === 'day');

  /** The date and hour being looked at. Whatever the address leaves out stays as it was. */
  protected readonly selected = linkedSignal<{ date?: string; hour?: string }, Moment>({
    source: () => ({ date: this.date(), hour: this.hour() }),
    computation: ({ date, hour }, previous) => {
      const given = parseDate(date);
      return {
        date: given.ok ? given.value : (previous?.value.date ?? this.today),
        hour: nearestHour(DAY_HOURS, Number(hour ?? previous?.value.hour ?? new Date().getHours())),
      };
    },
  });
  /** First day loaded. It only moves when the selected date is outside the week. */
  private readonly from = linkedSignal<string, string>({
    source: () => this.selected().date,
    computation: (date, previous) => {
      const isLoaded = previous && date >= previous.value && date < addDays(previous.value, FORECAST_DAYS);
      return isLoaded ? previous.value : weekStart(date, this.today);
    },
  });

  protected readonly hours = computed(() => (this.isDay() ? DAY_HOURS : WEEK_HOURS));
  /** The selected time, moved to the nearest hour on the chart. */
  protected readonly shown = computed<Moment>(() => ({ date: this.selected().date, hour: nearestHour(this.hours(), this.selected().hour) }));
  private readonly day = computed(() => this.forecast()?.days.find((d) => d.date === this.selected().date));
  protected readonly shownDays = computed(() => {
    const day = this.day();
    return this.isDay() && day ? [day] : (this.forecast()?.days ?? []);
  });
  protected readonly conditions = computed(() => conditionsAt(this.day(), this.shown().hour));
  protected readonly hasConditions = computed(() => Object.keys(this.conditions()).length > 0);
  /** Everyone's at this location, newest first. */
  protected readonly pastRatings = computed<ListedRating[]>(() => (this.forecast()?.spots ?? []).flatMap((s) => [...s.ratings, ...s.crewRatings]).sort(newestFirst));
  protected readonly shared = computed(() => isShared(this.pastRatings()));
  protected readonly ratedSpots = computed(() => {
    const shown = this.hidden.shown(this.pastRatings());
    return (this.forecast()?.spots ?? []).map(({ id, name, lat, lon }) => ({ id, name, lat, lon, past: similarFirst(shown.filter((r) => r.spotId === id), this.conditions()) }));
  });

  /** Why some or all of the days shown have no swell. */
  protected readonly message = computed(() => {
    const statuses = this.shownDays().map((d) => d.status);
    if (statuses.includes('unavailable')) return lookupText('unavailable');
    if (!statuses.includes('beyond_forecast')) return '';
    return statuses.includes('ok') ? 'The swell forecast reaches about 8 to 11 days ahead, so the later days have none yet.' : lookupText('beyond_forecast');
  });
  protected readonly dateText = shortDate;
  protected readonly time = clock;
  private requests = 0;
  /** Goes up to ask again after a failed request. */
  private readonly retries = signal(0);

  constructor() {
    void this.loadLocations();
    effect(() => {
      const [id, from] = [this.chosen(), this.from()];
      this.retries();
      untracked(() => void this.load(id, from));
    });
  }

  /** Kept in the address too, so going back from a day stays at this location. */
  protected choose(locationId: string): void {
    this.chosen.set(locationId);
    this.open(this.selected().date, this.isDay());
  }

  protected dayFrom(days: number): string {
    return addDays(this.selected().date, days);
  }

  protected goTo(typed: string): void {
    const date = parseDate(typed);
    if (date.ok) this.open(date.value, this.isDay());
    else this.error.set(date.message);
  }

  /** Shows a date in the week or on its own. Moving between days replaces the address, so back returns to the week. */
  protected open(date: string, asDay: boolean): void {
    this.error.set(null);
    if (!this.forecast() && !this.loading()) this.retries.update((n) => n + 1);
    this.selected.update(({ hour }) => ({ date, hour }));
    const queryParams = { locationId: this.chosen(), date, view: asDay ? 'day' : null };
    void this.router.navigate(['/check'], { queryParams, replaceUrl: asDay === this.isDay() });
  }

  private async loadLocations(): Promise<void> {
    try {
      const locations = await this.api.locations();
      this.locations.set(locations);
      if (this.chosen() === '' && locations.length === 1) this.chosen.set(locations[0].id);
    } catch (err: unknown) {
      this.error.set(errorText(err));
    }
  }

  private async load(id: string, from: string): Promise<void> {
    const request = ++this.requests;
    this.forecast.set(null);
    this.loading.set(false);
    if (!id) return;
    this.error.set(null);
    this.loading.set(true);
    try {
      const forecast = await this.api.forecast(id, from);
      if (request === this.requests) this.forecast.set(forecast); // Otherwise the person has asked for something else since.
    } catch (err: unknown) {
      if (request === this.requests) this.error.set(errorText(err));
    } finally {
      if (request === this.requests) this.loading.set(false);
    }
  }
}
