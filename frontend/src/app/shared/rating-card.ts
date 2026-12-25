import { DatePipe } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { effectiveConditions, sizeBand, type Rating } from '@surftracker/surf-core';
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
    <div class="scores">
      @if (size(); as size) {
        <span class="size size-{{ size.band.name }}" data-testid="size">Size {{ size.score }}: {{ size.band.label.toLowerCase() }}</span>
      } @else {
        <span class="muted" data-testid="size">Size not scored</span>
      }
      <span><strong>Quality {{ rating().quality }}</strong>&ngsp;<span class="muted">out of 5</span></span>
    </div>
    <app-conditions [conditions]="conditions()" />
    @if (siteRatings(); as text) {
      <div class="muted">{{ text }}</div>
    }
    @if (rating().note; as note) {
      <div class="note">{{ note }}</div>
    }
  `,
  styles: `
    .scores {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 12px;
      margin: 4px 0;
    }
    span.size {
      padding: 2px 10px;
      border-radius: 12px;
      background: var(--size-color);
      color: var(--size-text);
      font-weight: 600;
    }
    .note {
      white-space: pre-line;
    }
  `,
})
export class RatingCard {
  readonly rating = input.required<Rating>();
  /** Where it was, for lists that cover more than one spot. */
  readonly place = input('');

  protected readonly size = computed(() => {
    const score = this.rating().sizeFit;
    return score === undefined ? undefined : { score, band: sizeBand(score) };
  });
  protected readonly conditions = computed(() => effectiveConditions(this.rating().lookedUp, this.rating().corrections));
  protected readonly siteRatings = computed(() => {
    const { surflineRating, swellmapRating } = this.rating();
    return [surflineRating && `Surfline: ${surflineRating}`, swellmapRating && `SwellMap: ${swellmapRating}`].filter(Boolean).join(', ');
  });
}
