import { Component, model } from '@angular/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';

/** The smallest and biggest swell a person likes, as typed. */
@Component({
  selector: 'app-swell-range',
  imports: [MatFormFieldModule, MatInputModule],
  template: `
    <mat-form-field subscriptSizing="dynamic">
      <mat-label>Smallest swell</mat-label>
      <input matInput #minBox [value]="min()" inputmode="decimal" autocomplete="off" data-testid="min-swell" (input)="min.set(minBox.value)" />
      <span matTextSuffix>m</span>
    </mat-form-field>
    <mat-form-field subscriptSizing="dynamic">
      <mat-label>Biggest swell</mat-label>
      <input matInput #maxBox [value]="max()" inputmode="decimal" autocomplete="off" data-testid="max-swell" (input)="max.set(maxBox.value)" />
      <span matTextSuffix>m</span>
    </mat-form-field>
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
      margin-top: 16px;
    }
  `,
})
export class SwellRange {
  // Kept as typed, so a half-typed number is never rewritten under the person's fingers.
  readonly min = model.required<string>();
  readonly max = model.required<string>();
}
