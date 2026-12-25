import { Component, model } from '@angular/core';
import { SIZE_BANDS } from '@surftracker/surf-core';

/** How the size suited the person: nine radio buttons in three named, coloured rows. */
@Component({
  selector: 'app-size-picker',
  template: `
    <fieldset>
      <legend>Size of surf <span class="muted">(for you)</span></legend>
      @for (band of bands; track band.name) {
        <div class="band size-{{ band.name }}">
          <span aria-hidden="true">{{ band.label }}</span>
          @for (score of band.scores; track score) {
            <label [class.chosen]="value() === score">
              <input
                type="radio"
                name="size"
                [value]="score"
                [checked]="value() === score"
                [attr.aria-label]="score + ', ' + band.label"
                [attr.data-testid]="'size-' + score"
                (change)="value.set(score)"
              />
              {{ score }}
            </label>
          }
        </div>
      }
    </fieldset>
  `,
  styles: `
    fieldset {
      margin: 0 0 16px;
      padding: 0;
      border: 0;
    }
    legend {
      margin-bottom: 6px;
      padding: 0;
    }
    .band {
      display: grid;
      grid-template-columns: 6.5rem repeat(3, minmax(0, 1fr));
      align-items: center;
      gap: 8px;
      margin-bottom: 8px;
      padding-left: 8px;
      border-left: 6px solid var(--size-color);
    }
    label {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      min-height: 44px;
      border: 2px solid var(--size-color);
      border-radius: 8px;
      cursor: pointer;
    }
    label:focus-within {
      outline: 2px solid var(--mat-sys-primary);
      outline-offset: 2px;
    }
    .chosen {
      background: var(--size-color);
      color: var(--size-text);
      font-weight: 600;
    }
    input {
      margin: 0;
      accent-color: var(--size-text);
    }
  `,
})
export class SizePicker {
  readonly value = model<number | undefined>();
  protected readonly bands = SIZE_BANDS;
}
