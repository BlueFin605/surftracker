import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { RouterLink } from '@angular/router';
import { parseDate, sourceLabel, type BestEntry, type BestPlaces } from '@surftracker/surf-core';
import { ApiClient, errorText } from '../../core/api/api-client';
import { ConditionsView } from '../../shared/conditions-view';
import { DataCredit } from '../../shared/data-credit';
import { addDays, toLocalDate } from '../../shared/local-time';
import { lookupText } from '../../shared/lookup-text';
import { ScoreNote } from '../../shared/score-note';

/** The person's spots for one date, best first, each with its best hour and where the score came from (FR7). */
@Component({
  selector: 'app-best',
  imports: [RouterLink, MatButtonModule, MatFormFieldModule, MatInputModule, ConditionsView, DataCredit, ScoreNote],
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
      @if (best.entries.length > 0) {
        <app-score-note [profile]="best.profile" />
      }
      <ol class="plain-list">
        @for (entry of best.entries; track entry.spotId) {
          <li class="card" data-testid="best-entry">
            <div class="top">
              <strong>{{ $index + 1 }}. {{ entry.spotName }}, {{ entry.locationName }}</strong>
              @if (entry.score !== undefined) {
                <span class="score">{{ entry.score.toFixed(1) }}<span class="muted"> / 5</span></span>
              }
            </div>
            <div class="muted" data-testid="best-source">{{ label(entry) }}</div>
            @if (entry.best; as hour) {
              <div>Best at {{ clock(hour.localHour) }}, local time</div>
              <app-conditions [conditions]="hour.conditions" />
              <a routerLink="/check" [queryParams]="{ locationId: entry.locationId, date: date(), hour: hour.localHour, view: 'day' }" data-testid="best-check">See the whole day</a>
            } @else if (entry.status === 'unavailable') {
              <div>{{ textFor(entry.status) }}</div>
            }
          </li>
        } @empty {
          <li class="notice">Add a location and its spots to see them ranked. <a routerLink="/places">Go to Places</a></li>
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
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly beyondForecast = computed(() => this.result()?.entries.some((e) => e.status === 'beyond_forecast') ?? false);
  protected readonly textFor = lookupText;
  private requests = 0;

  constructor() {
    effect(() => {
      const date = this.date();
      untracked(() => void this.load(date));
    });
  }

  protected label(entry: BestEntry): string {
    const text = sourceLabel(entry);
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  protected clock(hour: number): string {
    return `${String(hour).padStart(2, '0')}:00`;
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
