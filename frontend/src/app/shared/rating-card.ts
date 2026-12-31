import { DatePipe } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BREAKING_SCALE, SIZE_SCALE, WORTH_TRIP_ANSWERS, describeScore, effectiveConditions, type Band } from '@surftracker/surf-core';
import type { ListedRating } from '../core/api/api-client';
import { ConditionsView } from './conditions-view';

/**
 * One past rating: when, whether it was worth the trip, the size and breaking, the conditions with any corrections applied, and the note.
 * In a list with other people's, also whose it is.
 */
@Component({
  selector: 'app-rating-card',
  imports: [ConditionsView, DatePipe, RouterLink],
  template: `
    <a [routerLink]="['/log', rating().id]" data-testid="rating-link">{{ rating().at | date: 'EEE d MMM y, HH:mm' }}</a>
    @if (named()) {
      <span class="who" data-testid="who">{{ rating().by?.name ?? 'You' }}</span>
    }
    @if (place()) {
      <div>{{ place() }}</div>
    }
    @if (worthTrip(); as answer) {
      <div class="worth" data-testid="worth-trip">{{ answer }}</div>
    } @else {
      <div class="muted" data-testid="worth-trip">Not answered: was it worth the trip?</div>
    }
    <div class="scores">
      @for (tag of tags(); track tag.name) {
        <span class="tag side-{{ tag.side }}" [attr.data-testid]="tag.name.toLowerCase()">{{ tag.name }} {{ tag.score }}: {{ tag.text }}</span>
      }
    </div>
    <app-conditions [conditions]="conditions()" />
    @if (siteRatings(); as text) {
      <div class="muted" data-testid="site-ratings">{{ text }}</div>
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
      gap: 6px;
      margin: 4px 0;
    }
    .worth {
      margin-top: 4px;
      font-weight: 600;
    }
    .tag {
      padding: 2px 10px;
      border-radius: 12px;
      background: var(--side-color);
      color: var(--side-text);
      font-weight: 600;
    }
    .who {
      display: inline-block;
      margin-left: 8px;
      padding: 2px 10px;
      border-radius: 12px;
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
      font-weight: 600;
    }
    .note {
      white-space: pre-line;
    }
  `,
})
export class RatingCard {
  readonly rating = input.required<ListedRating>();
  /** Where it was, for lists that cover more than one spot. */
  readonly place = input('');
  /** Shows whose it is. */
  readonly named = input(false);

  protected readonly tags = computed(() => [this.tag('Size', SIZE_SCALE, this.rating().size), this.tag('Breaking', BREAKING_SCALE, this.rating().breaking)]);
  protected readonly worthTrip = computed(() => {
    const worth = this.rating().worthTrip;
    return worth ? `${WORTH_TRIP_ANSWERS[worth - 1]} (${worth} of ${WORTH_TRIP_ANSWERS.length})` : undefined;
  });
  protected readonly conditions = computed(() => effectiveConditions(this.rating().lookedUp, this.rating().corrections));
  protected readonly siteRatings = computed(() => (this.rating().siteRatings ?? []).map(({ site, rating }) => `${site}: ${rating}`).join(', '));

  private tag(name: string, scale: readonly Band[], score: number) {
    const { side, text } = describeScore(scale, score);
    return { name, score, side, text: text.toLowerCase() };
  }
}
