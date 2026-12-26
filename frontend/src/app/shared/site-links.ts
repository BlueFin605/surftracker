import { Component, input } from '@angular/core';
import type { Location } from '@surftracker/surf-core';

/** Links to a location's own pages on forecast sites, then to its surfcams, when it has any (FR5.2). */
@Component({
  selector: 'app-site-links',
  template: `
    @if (location(); as place) {
      <p class="actions">
        @for (link of place.forecastLinks; track $index) {
          <a [href]="link.url" target="_blank" rel="noopener" data-testid="forecast-link">{{ link.site }}</a>
        }
        @for (cam of place.surfcams; track $index) {
          <a [href]="cam.url" target="_blank" rel="noopener" data-testid="surfcam-link">{{ cam.name ? 'Surfcam: ' + cam.name : 'Surfcam' }}</a>
        }
      </p>
    }
  `,
  styles: `
    .actions {
      column-gap: 16px;
      overflow-wrap: anywhere;
    }
  `,
})
export class SiteLinks {
  readonly location = input<Location | undefined>();
}
