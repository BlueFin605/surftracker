import { Component, computed, model } from '@angular/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { compassPoint } from '@surftracker/surf-core';
import { typedNumber } from '../../shared/typed-number';

const POINTS = ['North', 'North-east', 'East', 'South-east', 'South', 'South-west', 'West', 'North-west'].map((name, i) => ({ name, degrees: i * 45 }));

/** Which way a beach faces. A compass point fills in the degrees, which can then be changed. */
@Component({
  selector: 'app-facing-fields',
  imports: [MatFormFieldModule, MatInputModule],
  template: `
    <p class="muted">
      Which way does the beach face, looking out to sea? Scores are better with this: it tells offshore wind from onshore, and which swell reaches the beach.
    </p>
    <div class="facing">
      <mat-form-field floatLabel="always">
        <mat-label>Beach faces</mat-label>
        <select matNativeControl #pointBox data-testid="facing-point" (change)="facing.set(pointBox.value)">
          @if (!point()) {
            <option [value]="facing()" selected>{{ facing().trim() ? 'Custom' : 'Not sure' }}</option>
          } @else {
            <option value="">Not sure</option>
          }
          @for (option of points; track option.degrees) {
            <option [value]="option.degrees" [selected]="option === point()">{{ option.name }}</option>
          }
        </select>
      </mat-form-field>
      <mat-form-field>
        <mat-label>In degrees (optional)</mat-label>
        <input matInput #facingBox [value]="facing()" (input)="facing.set(facingBox.value)" inputmode="numeric" autocomplete="off" data-testid="spot-facing" />
        <mat-hint>{{ hint() }}</mat-hint>
      </mat-form-field>
    </div>
  `,
  styles: `
    .facing {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
  `,
})
export class FacingFields {
  // Kept as typed, so a half-typed number is never rewritten under the person's fingers.
  readonly facing = model.required<string>();
  protected readonly points = POINTS;

  private readonly degrees = computed(() => typedNumber(this.facing()));
  protected readonly point = computed(() => POINTS.find((p) => p.degrees === this.degrees()));
  protected readonly hint = computed(() => {
    const degrees = this.degrees();
    const isCompass = degrees !== undefined && degrees >= 0 && degrees < 360;
    return isCompass ? `Faces ${compassPoint(degrees)}` : '0 is north, 90 is east';
  });
}
