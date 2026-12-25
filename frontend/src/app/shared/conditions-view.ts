import { Component, computed, input } from '@angular/core';
import type { Conditions } from '@surftracker/surf-core';
import { conditionLines } from './conditions-text';

/** Swell, period, wind and tide as a short list. */
@Component({
  selector: 'app-conditions',
  template: `
    <dl data-testid="conditions">
      @for (line of lines(); track line.label) {
        <div>
          <dt>{{ line.label }}</dt>
          <dd>{{ line.value }}</dd>
        </div>
      }
    </dl>
  `,
  styles: `
    dl {
      margin: 8px 0;
    }
    div {
      display: flex;
      gap: 8px;
    }
    dt {
      flex: 0 0 64px;
      color: var(--mat-sys-on-surface-variant);
    }
    dd {
      margin: 0;
    }
  `,
})
export class ConditionsView {
  readonly conditions = input.required<Conditions>();
  protected readonly lines = computed(() => conditionLines(this.conditions()));
}
