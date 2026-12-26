import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Router, RouterLink } from '@angular/router';
import { compassPoint, parseSpot, type Spot } from '@surftracker/surf-core';
import { ApiClient, errorText, type ListedRating } from '../../core/api/api-client';
import { Confirm } from '../../shared/confirm-dialog';
import { HiddenPeople, PeopleFilter, isShared } from '../../shared/people-filter';
import { RatingCard } from '../../shared/rating-card';
import { typedNumber } from '../../shared/typed-number';
import type { Point } from './map-picker';
import { PinFields } from './pin-fields';

/** Adds a spot (`spotId` is `new`), or changes one and lists the surfs logged there. */
@Component({
  selector: 'app-spot-page',
  imports: [RouterLink, MatButtonModule, MatFormFieldModule, MatInputModule, PeopleFilter, PinFields, RatingCard],
  template: `
    <p><a [routerLink]="['/places', locationId()]">Back to the location</a></p>
    <h1>{{ isNew() ? 'Add a spot' : 'Change spot' }}</h1>
    @if (ready()) {
      <form novalidate (submit)="save($event)">
        <mat-form-field>
          <mat-label>Name</mat-label>
          <input matInput #nameBox [value]="name()" (input)="name.set(nameBox.value)" maxlength="80" autocomplete="off" data-testid="spot-name" />
        </mat-form-field>

        <app-pin-fields [(lat)]="lat" [(lon)]="lon" [start]="start()" (problem)="error.set($event)" />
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
      @if (ratings(); as all) {
        <h2>Surfs here</h2>
        <app-people-filter [ratings]="all" />
        <ul class="plain-list">
          @for (rating of shown(); track rating.id) {
            <li class="card" data-testid="rating"><app-rating-card [rating]="rating" [named]="shared()" /></li>
          } @empty {
            <li class="notice">{{ all.length > 0 ? 'Everyone is hidden. Tap a name to show their surfs.' : 'Nothing logged here yet.' }}</li>
          }
        </ul>
      }
    } @else if (!error()) {
      <p role="status">Loading...</p>
    }
    @if (error(); as message) {
      <p role="alert" class="error">{{ message }}</p>
    }
  `,
  styles: `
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
  private readonly hidden = inject(HiddenPeople);

  protected readonly isNew = computed(() => this.spotId() === 'new');
  protected readonly ready = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  /** The surfs logged here. Null for a new spot. */
  protected readonly ratings = signal<ListedRating[] | null>(null);
  protected readonly shown = computed(() => this.hidden.shown(this.ratings() ?? []));
  protected readonly shared = computed(() => isShared(this.ratings() ?? []));

  // Kept as typed, so a half-typed number is never rewritten under the person's fingers.
  protected readonly name = signal('');
  protected readonly lat = signal('');
  protected readonly lon = signal('');
  protected readonly facing = signal('');

  /** The location's pin, where the map opens for a new spot. */
  protected readonly start = signal<Point | null>(null);

  protected readonly facingHint = computed(() => {
    const degrees = typedNumber(this.facing());
    const isCompass = degrees !== undefined && degrees >= 0 && degrees < 360;
    return isCompass ? `Faces ${compassPoint(degrees)}` : 'Looking out to sea: 0 is north, 90 is east. Used to tell offshore wind from onshore, and which swell reaches it.';
  });

  constructor() {
    effect(() => void this.load(this.spotId()));
  }

  private async load(id: string): Promise<void> {
    try {
      const location = (await this.api.locations()).find((l) => l.id === this.locationId());
      if (id === 'new' && location) {
        this.start.set(location);
        this.ready.set(true);
        return;
      }
      const spot = location?.spots.find((s) => s.id === id);
      if (spot) {
        this.show(spot);
        this.ratings.set((await this.api.ratings()).filter((r) => r.spotId === id));
      } else this.error.set(`This ${location ? 'spot' : 'location'} was not found. It may have been deleted.`);
    } catch (err: unknown) {
      this.error.set(errorText(err));
    }
  }

  private show(spot: Spot): void {
    this.name.set(spot.name);
    this.lat.set(String(spot.lat));
    this.lon.set(String(spot.lon));
    this.facing.set(spot.facingDeg === undefined ? '' : String(spot.facingDeg));
    this.ready.set(true);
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
