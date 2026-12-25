import { Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import type { Rating } from '@surftracker/surf-core';
import { ApiClient, errorText } from '../../core/api/api-client';
import { DataCredit } from '../../shared/data-credit';
import { RatingCard } from '../../shared/rating-card';

/** Every rating, newest first. */
@Component({
  selector: 'app-log',
  imports: [RouterLink, MatButtonModule, DataCredit, RatingCard],
  template: `
    <h1>Surf log</h1>
    <p><a mat-flat-button routerLink="/log/new" data-testid="add-rating">Log a surf</a></p>
    @if (entries(); as list) {
      <ul class="plain-list">
        @for (entry of list; track entry.rating.id) {
          <li class="card" data-testid="rating"><app-rating-card [rating]="entry.rating" [place]="entry.place" /></li>
        } @empty {
          <li class="notice">Nothing logged yet.</li>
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
  protected readonly entries = signal<{ rating: Rating; place: string }[] | null>(null);
  protected readonly error = signal<string | null>(null);

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      const [locations, ratings] = await Promise.all([this.api.locations(), this.api.ratings()]);
      const places = new Map(locations.flatMap((l) => l.spots.map((s) => [s.id, `${s.name}, ${l.name}`] as const)));
      this.entries.set(ratings.map((rating) => ({ rating, place: places.get(rating.spotId) ?? '' })));
    } catch (err: unknown) {
      this.error.set(errorText(err));
    }
  }
}
