import { Component, computed, input, model } from '@angular/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { TIDE_STAGES, compassPoint, type Conditions, type NumericCondition } from '@surftracker/surf-core';

type Field = keyof Conditions;
type Value = Conditions[Field];

const NUMBERS: { key: NumericCondition; label: string }[] = [
  { key: 'swellHeightM', label: 'Swell height (m)' },
  { key: 'swellDirectionDeg', label: 'Swell from (degrees)' },
  { key: 'swellPeriodS', label: 'Swell period (seconds)' },
  { key: 'windSpeedKmh', label: 'Wind speed (km/h)' },
  { key: 'windDirectionDeg', label: 'Wind from (degrees)' },
  { key: 'tideHeightM', label: 'Tide height (m)' },
];

const wordsFor = (key: Field, value: Value): string => {
  if (typeof value === 'boolean') return value ? 'rising' : 'falling';
  return typeof value === 'number' && key.endsWith('Deg') ? `${value}, ${compassPoint(value)}` : String(value);
};

/**
 * The conditions of a rating. Each box starts with the looked-up value. Changing it makes a correction, which is kept
 * beside the looked-up value; emptying it goes back to the looked-up value.
 *
 * Boxes report when the person leaves them, not on every key, so a box is never refilled while they are typing in it.
 */
@Component({
  selector: 'app-conditions-form',
  imports: [MatFormFieldModule, MatInputModule],
  template: `
    <div class="grid">
      @for (field of numbers; track field.key) {
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>{{ field.label }}</mat-label>
          <input
            matInput
            #box
            type="number"
            step="any"
            [value]="textOf(field.key)"
            [attr.data-testid]="field.key"
            (change)="correctNumber(field.key, box)"
          />
          <mat-hint [attr.data-testid]="field.key + '-state'">{{ stateOf(field.key) }}</mat-hint>
        </mat-form-field>
      }
      <!-- A list filled in after it appears does not lift its label, which would cover the value. -->
      <mat-form-field subscriptSizing="dynamic" floatLabel="always">
        <mat-label>Tide</mat-label>
        <select matNativeControl #stage data-testid="tideStage" (change)="correct('tideStage', stageFrom(stage.value))">
          <option value="" [selected]="valueOf('tideStage') === undefined"></option>
          @for (option of stages; track option) {
            <option [value]="option" [selected]="valueOf('tideStage') === option">{{ option }}</option>
          }
        </select>
        <mat-hint data-testid="tideStage-state">{{ stateOf('tideStage') }}</mat-hint>
      </mat-form-field>
      <mat-form-field subscriptSizing="dynamic" floatLabel="always">
        <mat-label>Tide direction</mat-label>
        <select matNativeControl #rising data-testid="tideRising" (change)="correct('tideRising', rising.value === '' ? undefined : rising.value === 'rising')">
          <option value="" [selected]="valueOf('tideRising') === undefined"></option>
          <option value="rising" [selected]="valueOf('tideRising') === true">rising</option>
          <option value="falling" [selected]="valueOf('tideRising') === false">falling</option>
        </select>
        <mat-hint data-testid="tideRising-state">{{ stateOf('tideRising') }}</mat-hint>
      </mat-form-field>
    </div>
  `,
  styles: `
    .grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
      align-items: start;
    }
  `,
})
export class ConditionsForm {
  readonly lookedUp = input.required<Conditions>();
  /** False while a lookup is running, so nothing is called "not available" too early. */
  readonly settled = input.required<boolean>();
  readonly corrections = model.required<Conditions>();

  protected readonly numbers = NUMBERS;
  protected readonly stages = TIDE_STAGES;
  private readonly effective = computed<Conditions>(() => ({ ...this.lookedUp(), ...this.corrections() }));

  protected valueOf(key: Field): Value {
    return this.effective()[key];
  }

  protected textOf(key: NumericCondition): string {
    return String(this.effective()[key] ?? '');
  }

  protected stateOf(key: Field): string {
    const found = this.lookedUp()[key];
    const corrected = this.corrections()[key] !== undefined;
    if (corrected) return found === undefined ? 'Typed in' : `Corrected (looked up: ${wordsFor(key, found)})`;
    if (found !== undefined) return key.endsWith('Deg') ? `Looked up: ${wordsFor(key, found)}` : 'Looked up';
    return this.settled() ? 'Not available: you can enter it' : '';
  }

  protected stageFrom(text: string): Conditions['tideStage'] {
    return TIDE_STAGES.find((s) => s === text);
  }

  protected correctNumber(key: NumericCondition, box: HTMLInputElement): void {
    const typed = box.value.trim();
    this.correct(key, typed === '' ? undefined : Number(typed));
    box.value = this.textOf(key); // Emptying a box, or typing the looked-up value, shows the looked-up value again.
  }

  /** Records a correction. A blank, or the value that was looked up, is not one. */
  protected correct(key: Field, value: Value): void {
    const next: Conditions = { ...this.corrections() };
    if (value === undefined || value === this.lookedUp()[key]) delete next[key];
    else Object.assign(next, { [key]: value });
    this.corrections.set(next);
  }
}
