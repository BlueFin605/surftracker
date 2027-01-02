import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { RouterLink } from '@angular/router';
import { groupByPlace, parseDate, sourceLabel, type BestEntry, type BestPlaces, type Location } from '@surftracker/surf-core';
import { ApiClient, errorText } from '../../core/api/api-client';
import { ConditionsView } from '../../shared/conditions-view';
import { DataCredit } from '../../shared/data-credit';
import { addDays, toLocalDate } from '../../shared/local-time';
import { lookupText } from '../../shared/lookup-text';
import { MapsLink } from '../../shared/maps-link';
import { ScoreNote } from '../../shared/score-note';
import { SiteLinks } from '../../shared/site-links';

/** The person's places for one date, best first. A place opens to show its spots, each with its best hour and where the score came from (FR7). */
@Component({
  selector: 'app-best',
  imports: [RouterLink, MatButtonModule, MatFormFieldModule, MatInputModule, ConditionsView, DataCredit, MapsLink, ScoreNote, SiteLinks],
  template: `
    <h1>Best places</h1>
    <mat-form-field subscriptSizing="dynamic">
      <mat-label>Date</mat-label>
      <input matInput #dateBox type="date" [value]="date()" data-testid="best-date" (change)="date.set(dateBox.value)" />
    </mat-form-field>
    <div class="actions days">
      <button mat-stroked-button type="button" data-testid="best-today" (click)="date.set(today)">Today</button>
      <button mat-stroked-button type="button" data-testid="best-tomorrow" (click)="date.set(tomorrow)">Tomorrow</button>
    </div>

    @if (loading()) {
      <p role="status">Looking up the conditions...</p>
    }
    @if (result(); as best) {
      @if (beyondForecast()) {
        <p class="notice" data-testid="lookup-message">{{ textFor('beyond_forecast') }}</p>
      }
      @if (daylightOver()) {
        <p class="notice" data-testid="daylight-over">There is no daylight left today. Try tomorrow.</p>
      }
      @if (best.entries.length > 0) {
        <app-score-note [profile]="best.profile" />
      }
      @if (linksFailed()) {
        <p class="muted" data-testid="links-problem">The links to forecast sites and surfcams could not be loaded.</p>
      }
      <ol class="plain-list">
        @for (place of places(); track place.locationId) {
          @let top = place.spots[0];
          <li class="card" data-testid="best-entry">
            <details>
              <summary data-testid="best-place">
                <div class="top">
                  <strong>{{ $index + 1 }}. {{ place.locationName }}</strong>
                  @if (top.score !== undefined) {
                    <span class="score">{{ top.score.toFixed(1) }}<span class="muted"> / 5</span></span>
                  }
                </div>
                <div class="muted">
                  @if (top.best; as hour) {
                    Best at {{ clock(hour.localHour) }},
                  }
                  {{ place.spots.length }} {{ place.spots.length === 1 ? 'spot' : 'spots' }}
                </div>
                @if (top.status === 'unavailable') {
                  <div>{{ textFor(top.status) }}</div>
                }
              </summary>
              <ul class="plain-list">
                @for (spot of place.spots; track spot.spotId) {
                  <li class="spot" data-testid="best-spot">
                    <div class="top">
                      <strong>{{ spot.spotName }}</strong>
                      @if (spot.score !== undefined) {
                        <span class="score">{{ spot.score.toFixed(1) }}<span class="muted"> / 5</span></span>
                      }
                    </div>
                    <div class="muted" data-testid="best-source">{{ label(spot) }}</div>
                    @if (spot.best; as hour) {
                      <div>Best at {{ clock(hour.localHour) }}, local time</div>
                      <app-conditions [conditions]="hour.conditions" />
                    }
                    <div class="actions links">
                      @if (spot.best; as hour) {
                        <a routerLink="/check" [queryParams]="{ locationId: spot.locationId, date: date(), hour: hour.localHour, view: 'day' }" data-testid="best-check">See the whole day</a>
                      }
                      <app-maps-link [spot]="spot" />
                    </div>
                  </li>
                }
              </ul>
            </details>
            <app-site-links [location]="locations().get(place.locationId)" />
          </li>
        } @empty {
          <li class="notice">Only places with a spot are ranked. Add a place, or a spot to one you have. <a routerLink="/places">Go to Places</a></li>
        }
      </ol>
    }
    @if (error(); as message) {
      <p role="alert" class="error">{{ message }}</p>
    }
    <app-data-credit />
  `,
  styles: `
    .days {
      margin: 8px 0 16px;
    }
    summary {
      position: relative;
      min-height: 48px;
      padding-left: 24px;
      list-style: none;
      cursor: pointer;
    }
    summary::-webkit-details-marker {
      display: none;
    }
    summary::before {
      content: '';
      position: absolute;
      top: 6px;
      left: 2px;
      width: 8px;
      height: 8px;
      border: solid currentColor;
      border-width: 0 2px 2px 0;
      transform: rotate(-45deg);
    }
    details[open] > summary::before {
      transform: rotate(45deg);
    }
    app-site-links {
      display: block;
      padding-left: 24px;
    }
    .spot {
      padding: 12px 0 12px 24px;
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
    .links {
      gap: 8px 24px;
      margin-top: 4px;
    }
    .top {
      display: flex;
      justify-content: space-between;
      gap: 12px;
    }
    .score {
      flex: none;
      font-weight: 600;
    }
  `,
})
export class Best {
  private readonly api = inject(ApiClient);
  protected readonly today = toLocalDate(new Date().toISOString());
  protected readonly tomorrow = addDays(this.today, 1);
  protected readonly date = signal(this.today);
  protected readonly result = signal<BestPlaces | null>(null);
  protected readonly places = computed(() => groupByPlace(this.result()?.entries ?? []));
  /** Each place by id, for its links: the ranking has none. */
  protected readonly locations = signal<ReadonlyMap<string, Location>>(new Map());
  protected readonly linksFailed = signal(false);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly beyondForecast = computed(() => this.result()?.entries.some((e) => e.status === 'beyond_forecast') ?? false);
  protected readonly daylightOver = computed(() => this.places().length > 0 && this.places().every((p) => p.spots[0].daylightOver));
  protected readonly textFor = lookupText;
  private requests = 0;

  constructor() {
    void this.loadLocations();
    effect(() => {
      const date = this.date();
      untracked(() => void this.load(date));
    });
  }

  protected label(entry: BestEntry): string {
    const text = entry.daylightOver ? 'no daylight left today' : sourceLabel(entry);
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  protected clock(hour: number): string {
    return `${String(hour).padStart(2, '0')}:00`;
  }

  /** Apart from the ranking, which is still worth showing without the links. */
  private async loadLocations(): Promise<void> {
    try {
      this.locations.set(new Map((await this.api.locations()).map((l) => [l.id, l])));
    } catch (err: unknown) {
      console.warn("Could not load the places' links", err);
      this.linksFailed.set(true);
    }
  }

  private async load(typed: string): Promise<void> {
    const request = ++this.requests;
    this.result.set(null);
    this.loading.set(false);
    const date = parseDate(typed);
    this.error.set(date.ok ? null : date.message);
    if (!date.ok) return;
    this.loading.set(true);
    try {
      const result = await this.api.best(date.value);
      if (request === this.requests) this.result.set(result); // Otherwise another date has been chosen since.
    } catch (err: unknown) {
      if (request === this.requests) this.error.set(errorText(err));
    } finally {
      if (request === this.requests) this.loading.set(false);
    }
  }
}
