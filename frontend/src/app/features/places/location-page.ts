import { Component, effect, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink } from '@angular/router';
import type { LocationInput, LocationWithSpots } from '@surftracker/surf-core';
import { ApiClient, errorText } from '../../core/api/api-client';
import { Confirm } from '../../shared/confirm-dialog';
import { LocationForm } from './location-form';

/** One location: its spots, its name, pin and links, and deleting it. */
@Component({
  selector: 'app-location-page',
  imports: [RouterLink, MatButtonModule, LocationForm],
  template: `
    <p><a routerLink="/places">All places</a></p>
    @if (location(); as place) {
      <h1>{{ place.name }}</h1>
      <div class="actions">
        <a mat-stroked-button routerLink="/check" [queryParams]="{ locationId: place.id }" data-testid="check-location">Check conditions</a>
        <a mat-stroked-button routerLink="/log/new" [queryParams]="{ locationId: place.id }" data-testid="log-here">Log a surf</a>
      </div>

      <h2>Spots</h2>
      <ul class="plain-list">
        @for (spot of place.spots; track spot.id) {
          <li class="card" data-testid="spot">
            <a [routerLink]="['spots', spot.id]" data-testid="spot-link">{{ spot.name }}</a>
            <div class="muted">{{ spot.lat }}, {{ spot.lon }}</div>
          </li>
        } @empty {
          <li class="notice">No spots yet. Add one to log surfs here and to see this place in Best.</li>
        }
      </ul>
      <a mat-flat-button routerLink="spots/new" data-testid="add-spot">Add a spot</a>

      <h2>Name, pin and links</h2>
      <app-location-form [location]="place" [busy]="busy()" (saved)="save($event)" (problem)="saved.set(false); error.set($event)">
        <button mat-button type="button" [disabled]="busy()" data-testid="delete-location" (click)="remove(place)">Delete location</button>
      </app-location-form>
      @if (saved()) {
        <p role="status">Saved.</p>
      }
    } @else if (!error()) {
      <p role="status">Loading...</p>
    }
    @if (error(); as message) {
      <p role="alert" class="error">{{ message }}</p>
    }
  `,
})
export class LocationPage {
  readonly locationId = input.required<string>();

  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);
  private readonly confirm = inject(Confirm);
  protected readonly location = signal<LocationWithSpots | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly saved = signal(false);

  constructor() {
    effect(() => void this.load(this.locationId()));
  }

  private async load(id: string): Promise<void> {
    try {
      const found = (await this.api.locations()).find((l) => l.id === id);
      this.location.set(found ?? null);
      this.error.set(found ? null : 'This location was not found. It may have been deleted.');
    } catch (err: unknown) {
      this.error.set(errorText(err));
    }
  }

  protected async save(input: LocationInput): Promise<void> {
    this.saved.set(false);
    await this.run(async () => {
      const { forecastLinks = null, surfcams = null } = input; // Null tells the server that there are none left.
      const changed = await this.api.changeLocation(this.locationId(), { ...input, forecastLinks, surfcams });
      this.location.update((current) => ({ ...changed, spots: current?.spots ?? [] }));
      this.saved.set(true);
    });
  }

  protected async remove(place: LocationWithSpots): Promise<void> {
    await this.run(async () => {
      const deleted = await this.confirm.deletePlace(place.name, (confirm) => this.api.deleteLocation(place.id, confirm));
      if (deleted) await this.router.navigate(['/places']);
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
