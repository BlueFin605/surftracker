import { Component, input } from '@angular/core';
import type { Location } from '@surftracker/surf-core';
import { freshPictureUrl } from './fresh-picture';

/** Links to a location's own pages on forecast sites, then to its surfcams, when it has any (FR5.2). */
@Component({
  selector: 'app-site-links',
  template: `
    @if (location(); as place) {
      @if (place.forecastLinks?.length || place.surfcams?.length) {
        <p class="actions">
          @for (link of place.forecastLinks; track $index) {
            <a [href]="link.url" target="_blank" rel="noopener" data-testid="forecast-link">{{ link.site }}</a>
          }
          @for (cam of place.surfcams; track $index) {
            <a
              #camLink
              [href]="cam.url"
              target="_blank"
              rel="noopener"
              data-testid="surfcam-link"
              (click)="freshen(camLink, cam.url)"
              (auxclick)="freshen(camLink, cam.url)"
              >{{ cam.name ? 'Surfcam: ' + cam.name : 'Surfcam' }}</a
            >
          }
        </p>
      }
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

  /** Runs before the browser follows the link, so it opens the new address. */
  protected freshen(link: HTMLAnchorElement, url: string): void {
    const fresh = freshPictureUrl(url);
    if (fresh !== url) link.href = fresh; // Otherwise keep the address Angular has checked.
  }
}
