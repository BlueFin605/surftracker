import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { SAME_LOCATION_KM, placesWithin, type LocationInput, type NewLocationInput } from '@surftracker/surf-core';
import { ApiClient, errorText } from '../../core/api/api-client';
import { Confirm } from '../../shared/confirm-dialog';
import { LocationForm } from './location-form';

/** Adds a location with its first spot, then opens it so more can be added. */
@Component({
  selector: 'app-new-location',
  imports: [RouterLink, LocationForm],
  template: `
    <p><a routerLink="/places">All places</a></p>
    <h1>Add a location</h1>
    <app-location-form [busy]="busy()" (saved)="add($event)" (problem)="error.set($event)" />
    @if (error(); as message) {
      <p role="alert" class="error">{{ message }}</p>
    }
  `,
})
export class NewLocation {
  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);
  private readonly confirm = inject(Confirm);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async add(input: NewLocationInput): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      if (!(await this.isWanted(input))) return;
      const { id } = await this.api.addLocation(input);
      await this.router.navigate(['/places', id]);
    } catch (err: unknown) {
      this.error.set(errorText(err));
    } finally {
      this.busy.set(false);
    }
  }

  /** Asks before adding a beach that the crew probably has already, as its logs would then be split over two. */
  private async isWanted(input: LocationInput): Promise<boolean> {
    const crewPlaces = (await this.api.locations()).filter((l) => l.addedBy);
    const [near] = placesWithin(input, crewPlaces, SAME_LOCATION_KM);
    return !near || this.confirm.ask('Is this the same place?', `Your crew already has ${near.name} close by. If it is the same beach, add your spot there instead.`, 'Add it anyway');
  }
}
