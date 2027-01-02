import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { levelOf, type Profile } from '@surftracker/surf-core';

/** Whose taste the forecast scores are for, with the way to change it. */
@Component({
  selector: 'app-score-note',
  imports: [RouterLink],
  template: `<p class="muted" data-testid="score-note">Forecast scores are for {{ text() }}. <a routerLink="/settings">Change</a></p>`,
})
export class ScoreNote {
  readonly profile = input.required<Profile>();
  protected readonly text = computed(() => {
    const { minSwellM, maxSwellM } = this.profile();
    const range = `${minSwellM === maxSwellM ? '' : `${minSwellM} to `}${maxSwellM} m of swell`;
    const level = levelOf(this.profile());
    return level ? `${range} (${level.name.toLowerCase()})` : range;
  });
}
