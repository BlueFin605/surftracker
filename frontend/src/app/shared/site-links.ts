import { Component, input } from '@angular/core';
import type { Location } from '@surftracker/surf-core';

/** Links to a location's own Surfline and SwellMap pages, when it has them (FR5.2). */
@Component({
  selector: 'app-site-links',
  template: `
    @if (location(); as place) {
      <p class="actions">
        @if (place.surflineUrl; as url) {
          <a [href]="url" target="_blank" rel="noopener" data-testid="surfline-link">Surfline page</a>
        }
        @if (place.swellmapUrl; as url) {
          <a [href]="url" target="_blank" rel="noopener" data-testid="swellmap-link">SwellMap page</a>
        }
      </p>
    }
  `,
})
export class SiteLinks {
  readonly location = input<Location | undefined>();
}
