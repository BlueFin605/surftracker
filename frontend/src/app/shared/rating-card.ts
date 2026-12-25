import { DatePipe } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BREAKING_SCALE, SIZE_SCALE, describeScore, effectiveConditions, type Band, type Rating } from '@surftracker/surf-core';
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
      @for (tag of tags(); track tag.name) {
        <span class="tag side-{{ tag.side }}" [attr.data-testid]="tag.name.toLowerCase()">{{ tag.name }} {{ tag.score }}: {{ tag.text }}</span>
      }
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
      gap: 6px;
      margin: 4px 0;
    }
    .tag {
      padding: 2px 10px;
      border-radius: 12px;
      background: var(--side-color);
      color: var(--side-text);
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

  protected readonly tags = computed(() => [this.tag('Size', SIZE_SCALE, this.rating().size), this.tag('Breaking', BREAKING_SCALE, this.rating().breaking)]);
  protected readonly conditions = computed(() => effectiveConditions(this.rating().lookedUp, this.rating().corrections));
  protected readonly siteRatings = computed(() => {
    const { surflineRating, swellmapRating } = this.rating();
    return [surflineRating && `Surfline: ${surflineRating}`, swellmapRating && `SwellMap: ${swellmapRating}`].filter(Boolean).join(', ');
  });

  private tag(name: string, scale: readonly Band[], score: number) {
    const { side, text } = describeScore(scale, score);
    return { name, score, side, text: text.toLowerCase() };
  }
}
