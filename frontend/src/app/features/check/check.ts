import { Component, computed, effect, inject, input, linkedSignal, signal, untracked } from '@angular/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { RouterLink } from '@angular/router';
import type { LocationCheck, LocationWithSpots } from '@surftracker/surf-core';
import { ApiClient, errorText } from '../../core/api/api-client';
import { ConditionsView } from '../../shared/conditions-view';
import { DataCredit } from '../../shared/data-credit';
import { fromLocalInput, toLocalInput } from '../../shared/local-time';
import { lookupText } from '../../shared/lookup-text';
import { RatingCard } from '../../shared/rating-card';
import { SiteLinks } from '../../shared/site-links';

/** Conditions for a location at one time, now or ahead, with past ratings from similar conditions first (FR6). */
@Component({
  selector: 'app-check',
  imports: [RouterLink, MatFormFieldModule, MatInputModule, ConditionsView, DataCredit, RatingCard, SiteLinks],
  template: `
    <h1>Check a location</h1>
    @if (locations(); as list) {
      @if (list.length === 0) {
        <p class="notice">Add a location first. <a routerLink="/places">Go to Places</a></p>
      } @else {
        <mat-form-field floatLabel="always">
          <mat-label>Location</mat-label>
          <select matNativeControl #locationBox data-testid="check-location" (change)="chosen.set(locationBox.value)">
            <option value="" [selected]="chosen() === ''"></option>
            @for (option of list; track option.id) {
              <option [value]="option.id" [selected]="option.id === chosen()">{{ option.name }}</option>
            }
          </select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Date and time (your device's time)</mat-label>
          <input matInput #whenBox type="datetime-local" [value]="when()" data-testid="check-when" (change)="when.set(whenBox.value)" />
        </mat-form-field>
        <app-site-links [location]="location()" />
      }
    } @else if (!error()) {
      <p role="status">Loading...</p>
    }

    @if (loading()) {
      <p role="status">Looking up the conditions...</p>
    }
    @if (result(); as check) {
      @for (item of check.spots; track item.spot.id) {
        <section class="card" data-testid="spot-check">
          <h2>{{ item.spot.name }}</h2>
          @if (textFor(item.status); as text) {
            <p class="notice" data-testid="lookup-message">{{ text }}</p>
          }
          @if (hasConditions(item.conditions)) {
            <app-conditions [conditions]="item.conditions" />
          }
          <h3>Your past ratings</h3>
          <ul class="plain-list">
            @for (rating of item.ratings; track rating.id) {
              <li class="past" data-testid="past-rating">
                @if (rating.similar) {
                  <strong class="similar">Similar conditions</strong>
                }
                <app-rating-card [rating]="rating" />
              </li>
            } @empty {
              <li class="muted">None yet for this spot.</li>
            }
          </ul>
        </section>
      } @empty {
        <p class="notice">This location has no spots yet. <a [routerLink]="['/places', check.location.id]">Add a spot</a></p>
      }
    }
    @if (error(); as message) {
      <p role="alert" class="error">{{ message }}</p>
    }
    <app-data-credit />
  `,
  styles: `
    h2 {
      margin-top: 0;
    }
    h3 {
      margin: 12px 0 4px;
      font-size: 1rem;
    }
    .past {
      padding: 12px 0;
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
    .similar {
      display: block;
      color: var(--mat-sys-primary);
    }
  `,
})
export class Check {
  /** From the address, so other pages can link to a location and time. */
  readonly locationId = input<string | undefined>();
  readonly at = input<string | undefined>();

  private readonly api = inject(ApiClient);
  protected readonly locations = signal<LocationWithSpots[] | null>(null);
  protected readonly result = signal<LocationCheck | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly chosen = linkedSignal(() => this.locationId() ?? '');
  protected readonly when = linkedSignal(() => {
    const given = Date.parse(this.at() ?? '');
    return toLocalInput(new Date(Number.isNaN(given) ? Date.now() : given).toISOString());
  });
  protected readonly location = computed(() => this.locations()?.find((l) => l.id === this.chosen()));
  protected readonly textFor = lookupText;
  private requests = 0;

  constructor() {
    void this.loadLocations();
    effect(() => {
      const [id, at] = [this.chosen(), fromLocalInput(this.when())];
      untracked(() => void this.check(id, at));
    });
  }

  protected hasConditions(conditions: object): boolean {
    return Object.keys(conditions).length > 0;
  }

  private async loadLocations(): Promise<void> {
    try {
      const locations = await this.api.locations();
      this.locations.set(locations);
      if (this.chosen() === '' && locations.length === 1) this.chosen.set(locations[0].id);
    } catch (err: unknown) {
      this.error.set(errorText(err));
    }
  }

  private async check(id: string, at: string | undefined): Promise<void> {
    const request = ++this.requests;
    this.result.set(null);
    this.loading.set(false);
    if (!id || !at) return;
    this.error.set(null);
    this.loading.set(true);
    try {
      const result = await this.api.check(id, at);
      if (request === this.requests) this.result.set(result); // Otherwise the person has asked for something else since.
    } catch (err: unknown) {
      if (request === this.requests) this.error.set(errorText(err));
    } finally {
      if (request === this.requests) this.loading.set(false);
    }
  }
}
