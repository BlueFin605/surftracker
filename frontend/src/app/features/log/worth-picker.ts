import { Component, model } from '@angular/core';
import { WORTH_TRIP_ANSWERS } from '@surftracker/surf-core';

/** Whether the surf was worth the trip: five answers as radio buttons, none chosen for the person. */
@Component({
  selector: 'app-worth-picker',
  template: `
    <fieldset>
      <legend>Was it worth the trip?</legend>
      @for (answer of answers; track answer; let i = $index) {
        <label [class.chosen]="value() === i + 1">
          <input type="radio" name="worthTrip" [value]="i + 1" [checked]="value() === i + 1" [attr.data-testid]="'worth-' + (i + 1)" (change)="value.set(i + 1)" />
          {{ answer }}
        </label>
      }
    </fieldset>
  `,
  styles: `
    fieldset {
      margin: 0 0 24px;
      padding: 0;
      border: 0;
    }
    legend {
      margin-bottom: 8px;
      padding: 0;
    }
    label {
      display: flex;
      align-items: center;
      gap: 12px;
      min-height: 48px;
      margin-bottom: 8px;
      padding: 4px 12px;
      border: 2px solid var(--mat-sys-outline);
      border-radius: 8px;
      cursor: pointer;
    }
    label:focus-within {
      outline: 2px solid var(--mat-sys-primary);
      outline-offset: 2px;
    }
    .chosen {
      border-color: var(--mat-sys-primary);
      background: var(--mat-sys-primary);
      color: var(--mat-sys-on-primary);
      font-weight: 600;
    }
    input {
      flex: none;
      margin: 0;
    }
    .chosen input {
      accent-color: var(--mat-sys-on-primary);
    }
  `,
})
export class WorthPicker {
  readonly answers = WORTH_TRIP_ANSWERS;
  readonly value = model<number | undefined>();
}
