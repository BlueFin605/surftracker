import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import type { ForecastDay } from '@surftracker/surf-core';
import { ApiClient, type ListedRating } from '../../core/api/api-client';
import { DataCredit } from '../../shared/data-credit';
import { RatingCard } from '../../shared/rating-card';
import { LoggedDay } from './logged-day';

/** Another crew member's rating, to read. Only they can change it. */
@Component({
  selector: 'app-shared-rating',
  imports: [DataCredit, LoggedDay, RatingCard],
  template: `
    <div class="card" data-testid="shared-rating"><app-rating-card [rating]="rating()" [place]="place()" [named]="true" /></div>
    @if (day(); as found) {
      <app-logged-day [day]="found" [at]="rating().at" label="Surf" />
    }
    <app-data-credit />
  `,
})
export class SharedRating {
  readonly rating = input.required<ListedRating>();
  readonly place = input('');

  private readonly api = inject(ApiClient);
  protected readonly day = signal<ForecastDay | null>(null);

  constructor() {
    effect(() => {
      const { id } = this.rating();
      untracked(() => void this.loadDay(id));
    });
  }

  private async loadDay(id: string): Promise<void> {
    this.day.set(null);
    try {
      const day = await this.api.ratingDay(id);
      if (this.rating().id === id) this.day.set(day);
    } catch (err: unknown) {
      console.warn("The surf's day could not be loaded", err); // The rating can be read without it.
    }
  }
}
