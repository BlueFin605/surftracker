import { Component, computed, input, model, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { parseCoordinates } from '@surftracker/surf-core';
import { mapsUrl } from '../../shared/maps-link';
import { typedNumber } from '../../shared/typed-number';
import { MapPicker, type Point } from './map-picker';

/** Sets one pair of coordinates from a pin on the map, the device's position, or typing. */
@Component({
  selector: 'app-pin-fields',
  imports: [MatButtonModule, MatFormFieldModule, MatInputModule, MapPicker],
  template: `
    <app-map-picker [point]="point()" [start]="start()" (picked)="place($event)" />
    <div class="actions position">
      <button mat-stroked-button type="button" [disabled]="locating()" data-testid="use-my-position" (click)="useMyPosition()">
        {{ locating() ? 'Finding you...' : 'Use my position' }}
      </button>
      @if (point(); as pin) {
        <a mat-stroked-button [href]="mapsUrl(pin)" target="_blank" rel="noopener" data-testid="open-in-maps">Open in Google Maps</a>
      }
      <span class="muted">Tap the map, use your position, or type the coordinates.</span>
    </div>
    <mat-form-field>
      <mat-label>Latitude (-90 to 90)</mat-label>
      <input matInput #latBox [value]="lat()" (input)="lat.set(latBox.value)" autocomplete="off" data-testid="pin-lat" />
    </mat-form-field>
    <mat-form-field>
      <mat-label>Longitude (-180 to 180)</mat-label>
      <input matInput #lonBox [value]="lon()" (input)="lon.set(lonBox.value)" autocomplete="off" data-testid="pin-lon" />
    </mat-form-field>
  `,
  styles: `
    .position {
      margin: 12px 0 20px;
    }
  `,
})
export class PinFields {
  // Kept as typed, so a half-typed number is never rewritten under the person's fingers.
  readonly lat = model.required<string>();
  readonly lon = model.required<string>();
  /** Where the map opens while there is no pin. */
  readonly start = input<Point | null>(null);
  /** What went wrong finding a position, or null once there is a new pin. */
  readonly problem = output<string | null>();

  protected readonly mapsUrl = mapsUrl;
  protected readonly locating = signal(false);

  /** The pin, whenever the boxes hold real coordinates. */
  protected readonly point = computed<Point | null>(
    () => {
      const checked = parseCoordinates({ lat: typedNumber(this.lat()), lon: typedNumber(this.lon()) });
      return checked.ok ? checked.value : null;
    },
    { equal: (a, b) => a?.lat === b?.lat && a?.lon === b?.lon },
  );

  protected place({ lat, lon }: Point): void {
    this.lat.set(String(lat));
    this.lon.set(String(lon));
    this.problem.emit(null);
  }

  protected useMyPosition(): void {
    if (!('geolocation' in navigator)) {
      this.problem.emit('This device cannot give its position. Use the map or type the coordinates.');
      return;
    }
    this.locating.set(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        this.locating.set(false);
        this.place({ lat: Number(coords.latitude.toFixed(5)), lon: Number(coords.longitude.toFixed(5)) });
      },
      (err) => {
        this.locating.set(false);
        const denied = err.code === err.PERMISSION_DENIED;
        this.problem.emit(`${denied ? 'Your position is not shared with this site.' : 'Your position could not be found.'} Use the map or type the coordinates.`);
      },
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }
}
