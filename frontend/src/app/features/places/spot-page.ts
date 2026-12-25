import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Router, RouterLink } from '@angular/router';
import { compassPoint, parseCoordinates, parseSpot, type Spot } from '@surftracker/surf-core';
import { ApiClient, errorText } from '../../core/api/api-client';
import { Confirm } from '../../shared/confirm-dialog';
import { MapPicker, type Point } from './map-picker';

/** A typed number. Blank stays undefined, never zero; anything else unreadable becomes NaN, which the rules refuse. */
const typedNumber = (text: string): number | undefined => (text.trim() === '' ? undefined : Number(text));

/** Adds a spot (`spotId` is `new`) or changes one. The pin, the device's position and the boxes all set the same coordinates. */
@Component({
  selector: 'app-spot-page',
  imports: [RouterLink, MatButtonModule, MatFormFieldModule, MatInputModule, MapPicker],
  template: `
    <p><a [routerLink]="['/places', locationId()]">Back to the location</a></p>
    <h1>{{ isNew() ? 'Add a spot' : 'Change spot' }}</h1>
    @if (ready()) {
      <form novalidate (submit)="save($event)">
        <mat-form-field>
          <mat-label>Name</mat-label>
          <input matInput #nameBox [value]="name()" (input)="name.set(nameBox.value)" maxlength="80" autocomplete="off" data-testid="spot-name" />
        </mat-form-field>

        <app-map-picker [point]="point()" (picked)="place($event)" />
        <div class="actions position">
          <button mat-stroked-button type="button" [disabled]="locating()" data-testid="use-my-position" (click)="useMyPosition()">
            {{ locating() ? 'Finding you...' : 'Use my position' }}
          </button>
          <span class="muted">Tap the map, use your position, or type the coordinates.</span>
        </div>

        <mat-form-field>
          <mat-label>Latitude (-90 to 90)</mat-label>
          <input matInput #latBox [value]="lat()" (input)="lat.set(latBox.value)" autocomplete="off" data-testid="spot-lat" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Longitude (-180 to 180)</mat-label>
          <input matInput #lonBox [value]="lon()" (input)="lon.set(lonBox.value)" autocomplete="off" data-testid="spot-lon" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Direction the beach faces, in degrees (optional)</mat-label>
          <input matInput #facingBox [value]="facing()" (input)="facing.set(facingBox.value)" inputmode="numeric" autocomplete="off" data-testid="spot-facing" />
          <mat-hint>{{ facingHint() }}</mat-hint>
        </mat-form-field>

        <div class="actions save">
          <button mat-flat-button type="submit" [disabled]="busy()" data-testid="save-spot">Save spot</button>
          @if (!isNew()) {
            <button mat-button type="button" [disabled]="busy()" data-testid="delete-spot" (click)="remove()">Delete spot</button>
          }
        </div>
      </form>
    } @else if (!error()) {
      <p role="status">Loading...</p>
    }
    @if (error(); as message) {
      <p role="alert" class="error">{{ message }}</p>
    }
  `,
  styles: `
    .position {
      margin: 12px 0 20px;
    }
    .save {
      margin-top: 16px;
    }
  `,
})
export class SpotPage {
  readonly locationId = input.required<string>();
  readonly spotId = input.required<string>();

  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);
  private readonly confirm = inject(Confirm);

  protected readonly isNew = computed(() => this.spotId() === 'new');
  protected readonly ready = signal(false);
  protected readonly busy = signal(false);
  protected readonly locating = signal(false);
  protected readonly error = signal<string | null>(null);

  // Kept as typed, so a half-typed number is never rewritten under the person's fingers.
  protected readonly name = signal('');
  protected readonly lat = signal('');
  protected readonly lon = signal('');
  protected readonly facing = signal('');

  /** The pin, whenever the boxes hold real coordinates. */
  protected readonly point = computed<Point | null>(
    () => {
      const checked = parseCoordinates({ lat: typedNumber(this.lat()), lon: typedNumber(this.lon()) });
      return checked.ok ? checked.value : null;
    },
    { equal: (a, b) => a?.lat === b?.lat && a?.lon === b?.lon },
  );

  protected readonly facingHint = computed(() => {
    const degrees = typedNumber(this.facing());
    const isCompass = degrees !== undefined && degrees >= 0 && degrees < 360;
    return isCompass ? `Faces ${compassPoint(degrees)}` : 'Looking out to sea: 0 is north, 90 is east. Used to tell offshore wind from onshore.';
  });

  constructor() {
    effect(() => void this.load(this.spotId()));
  }

  private async load(id: string): Promise<void> {
    if (id === 'new') {
      this.ready.set(true);
      return;
    }
    try {
      const spot = (await this.api.locations()).flatMap((l) => l.spots).find((s) => s.id === id);
      if (spot) this.show(spot);
      else this.error.set('This spot was not found. It may have been deleted.');
    } catch (err: unknown) {
      this.error.set(errorText(err));
    }
  }

  private show(spot: Spot): void {
    this.name.set(spot.name);
    this.place(spot);
    this.facing.set(spot.facingDeg === undefined ? '' : String(spot.facingDeg));
    this.ready.set(true);
  }

  protected place({ lat, lon }: Point): void {
    this.lat.set(String(lat));
    this.lon.set(String(lon));
    this.error.set(null);
  }

  protected useMyPosition(): void {
    if (!('geolocation' in navigator)) {
      this.error.set('This device cannot give its position. Use the map or type the coordinates.');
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
        this.error.set(`${denied ? 'Your position is not shared with this site.' : 'Your position could not be found.'} Use the map or type the coordinates.`);
      },
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const checked = parseSpot({
      name: this.name(),
      lat: typedNumber(this.lat()),
      lon: typedNumber(this.lon()),
      facingDeg: typedNumber(this.facing()),
    });
    if (!checked.ok) {
      this.error.set(checked.message);
      return;
    }
    await this.run(async () => {
      if (this.isNew()) await this.api.addSpot(this.locationId(), checked.value);
      else await this.api.changeSpot(this.spotId(), { ...checked.value, facingDeg: checked.value.facingDeg ?? null });
      await this.router.navigate(['/places', this.locationId()]);
    });
  }

  protected async remove(): Promise<void> {
    await this.run(async () => {
      const deleted = await this.confirm.deletePlace(this.name(), (confirm) => this.api.deleteSpot(this.spotId(), confirm));
      if (deleted) await this.router.navigate(['/places', this.locationId()]);
    });
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await action();
    } catch (err: unknown) {
      this.error.set(errorText(err));
    } finally {
      this.busy.set(false);
    }
  }
}
