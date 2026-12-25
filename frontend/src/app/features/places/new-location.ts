import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { LocationInput } from '@surftracker/surf-core';
import { ApiClient, errorText } from '../../core/api/api-client';
import { LocationForm } from './location-form';

/** Adds a location, then opens it so its spots can be added. */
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
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async add(input: LocationInput): Promise<void> {
    this.busy.set(true);
    try {
      const { id } = await this.api.addLocation(input);
      await this.router.navigate(['/places', id]);
    } catch (err: unknown) {
      this.error.set(errorText(err));
    } finally {
      this.busy.set(false);
    }
  }
}
