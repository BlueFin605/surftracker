import { Component, computed, input, model } from '@angular/core';
import type { Band } from '@surftracker/surf-core';

/** One score from 1 to 9, as three named, coloured rows of radio buttons. Scores with words of their own show them. */
@Component({
  selector: 'app-scale-picker',
  template: `
    <fieldset>
      <legend>{{ label() }}</legend>
      @for (band of scale(); track band.side) {
        <div class="band side-{{ band.side }}" [class.worded]="worded()">
          <span class="name" aria-hidden="true">{{ band.label }}</span>
          @for (option of band.scores; track option.score) {
            <label [class.chosen]="value() === option.score">
              <span class="number">
                <input
                  type="radio"
                  [name]="field()"
                  [value]="option.score"
                  [checked]="value() === option.score"
                  [attr.aria-label]="option.score + ', ' + band.label + (option.text ? ': ' + option.text : '')"
                  [attr.data-testid]="field() + '-' + option.score"
                  (change)="value.set(option.score)"
                />
                {{ option.score }}
              </span>
              @if (option.text) {
                <span class="text">{{ option.text }}</span>
              }
            </label>
          }
        </div>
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
    .band {
      display: grid;
      grid-template-columns: 6.5rem repeat(3, minmax(0, 1fr));
      align-items: center;
      gap: 8px;
      margin-bottom: 8px;
      padding-left: 8px;
      border-left: 6px solid var(--side-color);
    }
    .worded {
      grid-template-columns: repeat(3, minmax(0, 1fr));
      align-items: stretch;
      gap: 4px 8px;
      margin-bottom: 12px;
    }
    .worded .name {
      grid-column: 1 / -1;
    }
    label {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 44px;
      border: 2px solid var(--side-color);
      border-radius: 8px;
      cursor: pointer;
    }
    .worded label {
      justify-content: flex-start;
      padding: 6px 4px;
    }
    label:focus-within {
      outline: 2px solid var(--mat-sys-primary);
      outline-offset: 2px;
    }
    .chosen {
      background: var(--side-color);
      color: var(--side-text);
      font-weight: 600;
    }
    .number {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .text {
      font-size: 0.875rem;
      line-height: 1.25;
      text-align: center;
    }
    input {
      margin: 0;
      accent-color: var(--side-text);
    }
  `,
})
export class ScalePicker {
  readonly label = input.required<string>();
  /** Radio group name, and the start of each button's test id. */
  readonly field = input.required<string>();
  readonly scale = input.required<readonly Band[]>();
  readonly value = model<number | undefined>();
  protected readonly worded = computed(() => this.scale().some((band) => band.scores.some((s) => s.text)));
}
