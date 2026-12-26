import { Component, computed, input, linkedSignal } from '@angular/core';
import { DEFAULT_PROFILE, type ForecastDay } from '@surftracker/surf-core';
import { ForecastChart } from '../../shared/forecast-chart/forecast-chart';
import { clock, hourOfDay, hoursAround, nearestHour, shortDate, type Moment } from '../../shared/forecast-chart/forecast-model';

/** The whole day around a surf, with a line at the time it was. Other hours can still be read by sliding across. */
@Component({
  selector: 'app-logged-day',
  imports: [ForecastChart],
  template: `
    @if (surfHour() !== undefined) {
      <section data-testid="logged-day">
        <h3>{{ date(day().date) }}</h3>
        <p class="muted" data-testid="reading">Showing {{ time(selected().hour) }}. Slide across for other times.</p>
        <app-forecast-chart [days]="[day()]" [spots]="[]" [profile]="profile" [hours]="hours()" [marked]="surfHour()" [markedLabel]="label()" [(selected)]="selected" />
      </section>
    }
  `,
  styles: `
    section {
      margin-bottom: 16px;
    }
    h3 {
      margin: 12px 0 4px;
      font-size: 1rem;
    }
  `,
})
export class LoggedDay {
  readonly day = input.required<ForecastDay>();
  /** When the surf was, as UTC ISO time. */
  readonly at = input.required<string>();
  /** What the line is called. */
  readonly label = input('Your surf');

  /** Undefined when nothing is known about the day, or the time is not in it. */
  protected readonly surfHour = computed(() => hourOfDay(this.day(), this.at()));
  protected readonly hours = computed(() => hoursAround(this.surfHour() ?? 0));
  /** Starts at the hour whose conditions were saved with the surf: the nearest one, with half past going up. */
  protected readonly selected = linkedSignal<Moment>(() => ({ date: this.day().date, hour: nearestHour(this.hours(), Math.round(this.surfHour() ?? 0)) }));
  /** The chart needs one for its scores, and there are none here. */
  protected readonly profile = DEFAULT_PROFILE;
  protected readonly date = shortDate;
  protected readonly time = clock;
}
