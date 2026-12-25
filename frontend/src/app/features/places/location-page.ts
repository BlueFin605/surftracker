import { Component, effect, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Router, RouterLink } from '@angular/router';
import { parseLocation, type LocationWithSpots } from '@surftracker/surf-core';
import { ApiClient, errorText } from '../../core/api/api-client';
import { Confirm } from '../../shared/confirm-dialog';

/** One location: its spots, its name and links, and deleting it. */
@Component({
  selector: 'app-location-page',
  imports: [RouterLink, MatButtonModule, MatFormFieldModule, MatInputModule],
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
          <li class="notice">No spots yet. Add one to log a surf or see conditions here.</li>
        }
      </ul>
      <a mat-flat-button routerLink="spots/new" data-testid="add-spot">Add a spot</a>

      <h2>Name and links</h2>
      <form novalidate (submit)="save($event, name.value, surfline.value, swellmap.value)">
        <mat-form-field>
          <mat-label>Name</mat-label>
          <input matInput #name [value]="place.name" maxlength="80" autocomplete="off" data-testid="location-name" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Surfline page (optional)</mat-label>
          <input matInput #surfline type="url" [value]="place.surflineUrl ?? ''" placeholder="https://" data-testid="surfline-url" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>SwellMap page (optional)</mat-label>
          <input matInput #swellmap type="url" [value]="place.swellmapUrl ?? ''" placeholder="https://" data-testid="swellmap-url" />
        </mat-form-field>
        <div class="actions">
          <button mat-flat-button type="submit" [disabled]="busy()" data-testid="save-location">Save</button>
          <button mat-button type="button" [disabled]="busy()" data-testid="delete-location" (click)="remove(place)">Delete location</button>
        </div>
      </form>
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

  protected async save(event: Event, name: string, surflineUrl: string, swellmapUrl: string): Promise<void> {
    event.preventDefault();
    this.saved.set(false);
    const checked = parseLocation({ name, surflineUrl, swellmapUrl });
    if (!checked.ok) {
      this.error.set(checked.message);
      return;
    }
    await this.run(async () => {
      const { surflineUrl: surfline = null, swellmapUrl: swellmap = null } = checked.value;
      const changed = await this.api.changeLocation(this.locationId(), { name: checked.value.name, surflineUrl: surfline, swellmapUrl: swellmap });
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
