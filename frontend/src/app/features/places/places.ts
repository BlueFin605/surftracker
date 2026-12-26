import { Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import type { LocationWithSpots } from '@surftracker/surf-core';
import { ApiClient, errorText } from '../../core/api/api-client';

/** The person's locations. */
@Component({
  selector: 'app-places',
  imports: [RouterLink, MatButtonModule],
  template: `
    <h1>Places</h1>
    @if (locations(); as list) {
      <ul class="plain-list">
        @for (location of list; track location.id) {
          <li class="card" data-testid="location">
            <a [routerLink]="['/places', location.id]" data-testid="location-link">{{ location.name }}</a>
            @if (location.spots.length > 0) {
              <div class="muted">{{ spotNames(location) }}</div>
            } @else {
              <p>No spots yet. Add one to log surfs here and to see this place in Best.</p>
              <a mat-stroked-button [routerLink]="['/places', location.id, 'spots', 'new']" data-testid="add-missing-spot">Add a spot</a>
            }
          </li>
        } @empty {
          <li class="notice">No places yet. Add a location, such as a beach. It starts with one spot, and you can add more.</li>
        }
      </ul>

      <a mat-flat-button routerLink="new" data-testid="add-location">Add a location</a>
    } @else if (!error()) {
      <p role="status">Loading...</p>
    }
    @if (error(); as message) {
      <p role="alert" class="error">{{ message }}</p>
    }
  `,
})
export class Places {
  private readonly api = inject(ApiClient);
  protected readonly locations = signal<LocationWithSpots[] | null>(null);
  protected readonly error = signal<string | null>(null);

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      this.locations.set(await this.api.locations());
    } catch (err: unknown) {
      this.error.set(errorText(err));
    }
  }

  protected spotNames(location: LocationWithSpots): string {
    return location.spots.map((s) => s.name).join(', ');
  }
}
