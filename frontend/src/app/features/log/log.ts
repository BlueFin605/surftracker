import { Component, Injectable, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { ApiClient, errorText, type ListedRating } from '../../core/api/api-client';
import { DataCredit } from '../../shared/data-credit';
import { HiddenPeople, PeopleFilter, isShared } from '../../shared/people-filter';
import { RatingCard } from '../../shared/rating-card';

/** Whether the log shows only the surfs still to be answered. Kept while the app is open, so it is still so on return from one of them. */
@Injectable({ providedIn: 'root' })
export class UnansweredOnly {
  readonly on = signal(false);
}

/** Every rating, the person's own and their crew's, newest first; or only the person's own that do not say whether they were worth the trip. */
@Component({
  selector: 'app-log',
  imports: [RouterLink, MatButtonModule, DataCredit, PeopleFilter, RatingCard],
  template: `
    <h1>Surf log</h1>
    <p><a mat-flat-button routerLink="/log/new" data-testid="add-rating">Log a surf</a></p>
    @if (ratings(); as all) {
      @if (unanswered().length > 0 || only.on()) {
        <p>
          <button mat-stroked-button type="button" data-testid="unanswered-toggle" (click)="only.on.set(!only.on())">
            {{ only.on() ? 'Show all surfs' : 'No answer yet (' + unanswered().length + ')' }}
          </button>
        </p>
      }
      @if (!only.on()) {
        <app-people-filter [ratings]="all" />
      } @else if (unanswered().length > 0) {
        <p class="muted">Your surfs that do not say whether they were worth the trip. Open one to answer.</p>
      }
      <ul class="plain-list">
        @for (rating of shown(); track rating.id) {
          <li class="card" data-testid="rating"><app-rating-card [rating]="rating" [place]="places().get(rating.spotId) ?? ''" [named]="shared()" /></li>
        } @empty {
          <li class="notice">{{ only.on() ? 'All your surfs are answered.' : all.length > 0 ? 'Everyone is hidden. Tap a name to show their surfs.' : 'Nothing logged yet.' }}</li>
        }
      </ul>
      <app-data-credit />
    } @else if (!error()) {
      <p role="status">Loading...</p>
    }
    @if (error(); as message) {
      <p role="alert" class="error">{{ message }}</p>
    }
  `,
})
export class Log {
  private readonly api = inject(ApiClient);
  private readonly hidden = inject(HiddenPeople);
  protected readonly ratings = signal<ListedRating[] | null>(null);
  /** Names of the places by the id of the spot. */
  protected readonly places = signal<ReadonlyMap<string, string>>(new Map());
  protected readonly only = inject(UnansweredOnly);
  protected readonly unanswered = computed(() => (this.ratings() ?? []).filter((r) => !r.by && r.worthTrip === undefined));
  protected readonly shown = computed(() => (this.only.on() ? this.unanswered() : this.hidden.shown(this.ratings() ?? [])));
  protected readonly shared = computed(() => isShared(this.ratings() ?? []));
  protected readonly error = signal<string | null>(null);

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      const [locations, ratings] = await Promise.all([this.api.locations(), this.api.ratings()]);
      this.places.set(new Map(locations.flatMap((l) => l.spots.map((s) => [s.id, `${s.name}, ${l.name}`] as const))));
      this.ratings.set(ratings);
    } catch (err: unknown) {
      this.error.set(errorText(err));
    }
  }
}
