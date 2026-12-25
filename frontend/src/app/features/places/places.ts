import { Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Router, RouterLink } from '@angular/router';
import { parseLocation, type LocationWithSpots } from '@surftracker/surf-core';
import { ApiClient, errorText } from '../../core/api/api-client';

/** The person's locations, and a box to add another. */
@Component({
  selector: 'app-places',
  imports: [RouterLink, MatButtonModule, MatFormFieldModule, MatInputModule],
  template: `
    <h1>Places</h1>
    @if (locations(); as list) {
      <ul class="plain-list">
        @for (location of list; track location.id) {
          <li class="card" data-testid="location">
            <a [routerLink]="['/places', location.id]" data-testid="location-link">{{ location.name }}</a>
            <div class="muted">{{ spotNames(location) }}</div>
          </li>
        } @empty {
          <li class="notice">No places yet. Add a location, such as a beach, then pin the spots you surf there.</li>
        }
      </ul>

      <h2>Add a location</h2>
      <form novalidate (submit)="add($event, name.value)">
        <mat-form-field>
          <mat-label>Name</mat-label>
          <input matInput #name maxlength="80" autocomplete="off" data-testid="new-location-name" />
        </mat-form-field>
        <button mat-flat-button type="submit" [disabled]="busy()" data-testid="add-location">Add location</button>
      </form>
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
  private readonly router = inject(Router);
  protected readonly locations = signal<LocationWithSpots[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);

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
    return location.spots.length === 0 ? 'No spots yet' : location.spots.map((s) => s.name).join(', ');
  }

  protected async add(event: Event, name: string): Promise<void> {
    event.preventDefault();
    const input = parseLocation({ name });
    if (!input.ok) {
      this.error.set(input.message);
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const location = await this.api.addLocation(input.value);
      await this.router.navigate(['/places', location.id]);
    } catch (err: unknown) {
      this.error.set(errorText(err));
    } finally {
      this.busy.set(false);
    }
  }
}
