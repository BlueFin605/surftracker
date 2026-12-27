import { Component, computed, input } from '@angular/core';

interface Position {
  lat: number;
  lon: number;
}

/** Google's address for a pin. It opens the app on a phone that has it. */
export const mapsUrl = ({ lat, lon }: Position): string => `https://www.google.com/maps/search/?api=1&query=${lat}%2C${lon}`;

/** Shows a spot in Google Maps, for finding it or getting directions. */
@Component({
  selector: 'app-maps-link',
  template: `<a [href]="url()" target="_blank" rel="noopener" data-testid="open-in-maps">Open in Google Maps</a>`,
})
export class MapsLink {
  readonly spot = input.required<Position>();
  protected readonly url = computed(() => mapsUrl(this.spot()));
}
