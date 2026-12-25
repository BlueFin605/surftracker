import { Component, input, model } from '@angular/core';

const SCORES = [1, 2, 3, 4, 5] as const;

/** One score from 1 to 5, as five radio buttons. */
@Component({
  selector: 'app-score-picker',
  template: `
    <fieldset>
      <legend>{{ label() }} <span class="muted">({{ hint() }})</span></legend>
      @for (score of scores; track score) {
        <label [class.chosen]="value() === score">
          <input
            type="radio"
            [name]="field()"
            [value]="score"
            [checked]="value() === score"
            [attr.data-testid]="field() + '-' + score"
            (change)="value.set(score)"
          />
          {{ score }}
        </label>
      }
    </fieldset>
  `,
  styles: `
    fieldset {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin: 0 0 16px;
      padding: 0;
      border: 0;
    }
    legend {
      margin-bottom: 6px;
      padding: 0;
    }
    label {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      flex: 1 1 48px;
      min-height: 44px;
      border: 1px solid var(--mat-sys-outline);
      border-radius: 8px;
      cursor: pointer;
    }
    label:focus-within {
      outline: 2px solid var(--mat-sys-primary);
      outline-offset: 2px;
    }
    .chosen {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
      font-weight: 600;
    }
    input {
      margin: 0;
    }
  `,
})
export class ScorePicker {
  readonly label = input.required<string>();
  readonly hint = input.required<string>();
  /** Radio group name, and the start of each button's test id. */
  readonly field = input.required<string>();
  readonly value = model<number | undefined>();
  protected readonly scores = SCORES;
}
