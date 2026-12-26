import { Component, input, linkedSignal, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { parseLocation, parseNewLocation, type Location, type NewLocationInput } from '@surftracker/surf-core';
import { typedNumber } from '../../shared/typed-number';
import { FacingFields } from './facing-fields';
import { PinFields } from './pin-fields';

/** The boxes for a location: name, pin and links. A new one also has the direction for its first spot. */
@Component({
  selector: 'app-location-form',
  imports: [MatButtonModule, MatFormFieldModule, MatInputModule, FacingFields, PinFields],
  template: `
    <form novalidate (submit)="submit($event, name.value, surfline.value, swellmap.value)">
      <mat-form-field>
        <mat-label>Name</mat-label>
        <input matInput #name [value]="location()?.name ?? ''" maxlength="80" autocomplete="off" data-testid="location-name" />
      </mat-form-field>
      <p class="muted">Pin the water in front of the beach. Every spot here shares the conditions at this pin.</p>
      <app-pin-fields [(lat)]="lat" [(lon)]="lon" (problem)="problem.emit($event)" />
      @if (!location()) {
        <app-facing-fields [(facing)]="facing" />
      }
      <mat-form-field>
        <mat-label>Surfline page (optional)</mat-label>
        <input matInput #surfline type="url" [value]="location()?.surflineUrl ?? ''" placeholder="https://" data-testid="surfline-url" />
      </mat-form-field>
      <mat-form-field>
        <mat-label>SwellMap page (optional)</mat-label>
        <input matInput #swellmap type="url" [value]="location()?.swellmapUrl ?? ''" placeholder="https://" data-testid="swellmap-url" />
      </mat-form-field>
      <div class="actions">
        <button mat-flat-button type="submit" [disabled]="busy()" data-testid="save-location">{{ location() ? 'Save' : 'Add location' }}</button>
        <ng-content />
      </div>
    </form>
  `,
})
export class LocationForm {
  readonly location = input<Location | null>(null);
  readonly busy = input(false);
  readonly saved = output<NewLocationInput>();
  /** What is wrong with the boxes, or null when that no longer applies. */
  readonly problem = output<string | null>();

  protected readonly lat = linkedSignal(() => String(this.location()?.lat ?? ''));
  protected readonly lon = linkedSignal(() => String(this.location()?.lon ?? ''));

  protected readonly facing = signal('');

  protected submit(event: Event, name: string, surflineUrl: string, swellmapUrl: string): void {
    event.preventDefault();
    const typed = { name, lat: typedNumber(this.lat()), lon: typedNumber(this.lon()), surflineUrl, swellmapUrl };
    const checked = this.location() ? parseLocation(typed) : parseNewLocation({ ...typed, facingDeg: typedNumber(this.facing()) });
    this.problem.emit(checked.ok ? null : checked.message);
    if (checked.ok) this.saved.emit(checked.value);
  }
}
