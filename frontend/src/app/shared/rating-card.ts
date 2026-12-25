import { DatePipe } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { effectiveConditions, type Rating } from '@surftracker/surf-core';
import { ConditionsView } from './conditions-view';

/** One past rating: when, the scores, the conditions with any corrections applied, and the note. */
@Component({
  selector: 'app-rating-card',
  imports: [ConditionsView, DatePipe, RouterLink],
  template: `
    <a [routerLink]="['/log', rating().id]" data-testid="rating-link">{{ rating().at | date: 'EEE d MMM y, HH:mm' }}</a>
    @if (place()) {
      <div>{{ place() }}</div>
    }
    <div><strong>Size {{ rating().size }}, quality {{ rating().quality }}</strong> <span class="muted">out of 5</span></div>
    <app-conditions [conditions]="conditions()" />
    @if (siteRatings(); as text) {
      <div class="muted">{{ text }}</div>
    }
    @if (rating().note; as note) {
      <div class="note">{{ note }}</div>
    }
  `,
  styles: `
    .note {
      white-space: pre-line;
    }
  `,
})
export class RatingCard {
  readonly rating = input.required<Rating>();
  /** Where it was, for lists that cover more than one spot. */
  readonly place = input('');

  protected readonly conditions = computed(() => effectiveConditions(this.rating().lookedUp, this.rating().corrections));
  protected readonly siteRatings = computed(() => {
    const { surflineRating, swellmapRating } = this.rating();
    return [surflineRating && `Surfline: ${surflineRating}`, swellmapRating && `SwellMap: ${swellmapRating}`].filter(Boolean).join(', ');
  });
}
