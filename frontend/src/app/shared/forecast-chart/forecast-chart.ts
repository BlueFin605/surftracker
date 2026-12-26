import { Component, DestroyRef, afterNextRender, afterRenderEffect, computed, inject, input, model, output, signal, viewChild, type ElementRef } from '@angular/core';
import type { Conditions, ForecastDay, Profile, SpotWithRatings } from '@surftracker/surf-core';
import { bestOfDay, clock, conditionsAt, daylightTides, shortDate, spotRows, swellText, tideText, windText, type Moment } from './forecast-model';

const GUTTER = 62;
const HEADING_HEIGHT = 64;
const DAY_GAP = 10;
/** Narrowest and widest an hour's column may be. */
const COLUMN = { week: { min: 26, max: 40 }, day: { min: 18, max: 44 } };

const ROWS_TOP = 22;
const ROW = 26;
/** Room above the times for the label of a marked time, and half its width. */
const MARK_HEIGHT = 22;
const MARK_HALF = 46;

/** Where a plot sits, measured from the end of the spot rows. Its caption goes above it. */
interface Plot {
  top: number;
  height: number;
}
const WIND: Plot = { top: 34, height: 70 };
const SWELL: Plot = { top: 140, height: 70 };
const PERIOD_Y = 228;
const TIDE: Plot = { top: 270, height: 66 };
const PLOTS_HEIGHT = 346;
const CAPTION_ABOVE = 28;

interface Scale {
  low: number;
  high: number;
}
interface Point {
  x: number;
  y: number;
}

/**
 * Scores for each spot, then wind, swell and tide, stacked under one row of times. With several days it scrolls
 * sideways and each day has a heading that opens it; with one day it can be read by sliding a finger across.
 */
@Component({
  selector: 'app-forecast-chart',
  templateUrl: './forecast-chart.html',
  styleUrl: './forecast-chart.scss',
})
export class ForecastChart {
  readonly days = input.required<readonly ForecastDay[]>();
  readonly spots = input.required<readonly SpotWithRatings[]>();
  readonly profile = input.required<Profile>();
  /** Hours to show for each day, evenly spaced. */
  readonly hours = input.required<readonly number[]>();
  /** Changed here at once, so quick key presses each start from the last. */
  readonly selected = model.required<Moment>();
  /** With one day: an hour to point out with a line and a label, such as 8.5 for a surf at 08:30. */
  readonly marked = input<number>();
  readonly markedLabel = input('Your surf');
  readonly dayOpened = output<string>();

  protected readonly gutter = GUTTER;
  protected readonly gap = DAY_GAP;
  protected readonly cellHeight = ROW - 4;
  protected readonly time = clock;

  private readonly frame = viewChild.required<ElementRef<HTMLElement>>('frame');
  private readonly scroller = viewChild.required<ElementRef<HTMLElement>>('scroller');
  private readonly frameWidth = signal(0);

  protected readonly isWeek = computed(() => this.days().length > 1);
  protected readonly headingHeight = computed(() => (this.isWeek() ? HEADING_HEIGHT : 0));
  protected readonly column = computed(() => {
    const { min, max } = this.isWeek() ? COLUMN.week : COLUMN.day;
    const room = this.frameWidth() - GUTTER - (this.isWeek() ? this.days().length * DAY_GAP : 0);
    return Math.min(max, Math.max(min, Math.floor(room / (this.days().length * this.hours().length))));
  });
  protected readonly dayWidth = computed(() => this.hours().length * this.column() + (this.isWeek() ? DAY_GAP : 0));
  protected readonly width = computed(() => this.days().length * this.dayWidth());
  protected readonly dayBands = computed(() => this.days().map((_, d) => d * this.dayWidth()));

  protected readonly rows = computed(() => spotRows(this.spots(), this.days(), this.hours(), this.profile()));
  protected readonly timesTop = computed(() => (this.marked() === undefined ? 0 : MARK_HEIGHT));
  private readonly plotsTop = computed(() => this.timesTop() + ROWS_TOP + this.rows().length * ROW);
  protected readonly height = computed(() => this.plotsTop() + PLOTS_HEIGHT);
  protected readonly periodY = computed(() => this.plotsTop() + PERIOD_Y);
  protected readonly headings = computed(() => this.days().map((day) => ({ date: day.date, label: shortDate(day.date), best: bestOfDay(day, this.spots(), this.profile()) })));

  /** Every column, left to right. */
  protected readonly moments = computed(() =>
    this.days().flatMap((day, d) => this.hours().map((hour) => ({ date: day.date, hour, x: this.x(d, hour), conditions: conditionsAt(day, hour) }))),
  );
  protected readonly selectedIndex = computed(() => {
    const { date, hour } = this.selected();
    return Math.max(0, this.moments().findIndex((m) => m.date === date && m.hour === hour));
  });
  private readonly current = computed(() => this.moments().at(this.selectedIndex()));
  protected readonly selectedX = computed(() => this.current()?.x ?? 0);

  protected readonly mark = computed(() => {
    const hour = this.marked();
    if (hour === undefined) return undefined;
    const x = Math.min(this.width() - 1, this.x(0, hour));
    // In pieces, so it does not run through the captions.
    const pieces = [
      [MARK_HEIGHT - 4, this.plotsTop()],
      ...[WIND, SWELL, TIDE].map(({ top, height }) => [this.plotsTop() + top, this.plotsTop() + top + height]),
    ];
    const line = pieces.map(([from, to]) => `M${x} ${from}V${to}`).join('');
    return { line, left: Math.min(this.width() - 2 * MARK_HALF, Math.max(0, x - MARK_HALF)), width: 2 * MARK_HALF, label: `${this.markedLabel()} ${clock(hour)}` };
  });

  protected readonly cells = computed(() =>
    this.rows().flatMap((row, r) =>
      row.days.flatMap((cells, d) =>
        cells.map((cell, i) => ({
          x: this.x(d, this.hours()[i]),
          y: this.rowTop(r),
          text: cell.score === undefined ? '' : String(Math.round(cell.score)),
          strength: (cell.score ?? 0) * 0.11,
          own: cell.source === 'ratings',
          best: cell.best && !this.isWeek(),
        })),
      ),
    ),
  );

  /** Every hour between the first and last column of each day, so the lines keep peaks that fall between columns. */
  private readonly lineHours = computed(() => {
    const [first, last] = [this.hours()[0], this.hours()[this.hours().length - 1]];
    return this.days().map((day) => day.hours.filter((h) => h.localHour >= first && h.localHour <= last));
  });
  private readonly windScale = computed<Scale>(() => ({ low: 0, high: Math.max(20, Math.ceil(Math.max(0, ...this.valuesOf('windSpeedKmh')) / 10) * 10) }));
  private readonly swellScale = computed<Scale>(() => ({ low: 0, high: Math.max(1, Math.ceil(Math.max(0, ...this.valuesOf('swellHeightM')) * 2) / 2) }));
  private readonly tideScale = computed<Scale>(() => {
    const levels = this.valuesOf('tideHeightM');
    if (levels.length === 0) return { low: 0, high: 1 };
    const low = Math.floor(Math.min(...levels) * 2) / 2;
    return { low, high: Math.max(low + 0.5, Math.ceil(Math.max(...levels) * 2) / 2) };
  });

  protected readonly ticks = computed(() => {
    const ends = (plot: Plot, scale: Scale, unit: string) => [scale.low, scale.high].map((v) => ({ y: this.y(plot, scale, v), label: `${v} ${unit}` }));
    return [...ends(WIND, this.windScale(), 'km/h'), ...ends(SWELL, this.swellScale(), 'm'), ...ends(TIDE, this.tideScale(), 'm')];
  });

  protected readonly windLine = computed(() => this.line(WIND, this.windScale(), (c) => c.windSpeedKmh));
  protected readonly swellLine = computed(() => this.line(SWELL, this.swellScale(), (c) => c.swellHeightM));
  protected readonly swellArea = computed(() => this.line(SWELL, this.swellScale(), (c) => c.swellHeightM, true));
  protected readonly tideLine = computed(() => this.line(TIDE, this.tideScale(), (c) => c.tideHeightM));

  /** On the lines, pointing the way the wind and swell are going. Their directions say where they come from. */
  protected readonly arrows = computed(() =>
    this.moments().flatMap(({ x, conditions: c }) => {
      const arrow = (kind: string, plot: Plot, scale: Scale, value: number | undefined, from: number | undefined) =>
        value === undefined || from === undefined ? [] : [{ kind, transform: `translate(${x} ${this.y(plot, scale, value)}) rotate(${from + 180})` }];
      return [
        ...arrow('wind', WIND, this.windScale(), c.windSpeedKmh, c.windDirectionDeg),
        ...arrow('swell', SWELL, this.swellScale(), c.swellHeightM, c.swellDirectionDeg),
      ];
    }),
  );
  protected readonly periods = computed(() =>
    this.moments().flatMap(({ x, conditions: { swellPeriodS } }) => (swellPeriodS === undefined ? [] : [{ x, text: `${Math.round(swellPeriodS)}` }])),
  );
  /** High and low tide times, in the day view only. */
  protected readonly turns = computed(() => {
    if (this.isWeek()) return [];
    return this.days().flatMap(daylightTides).map(({ hour, heightM, high }) => {
      const [x, y] = [this.x(0, hour), this.y(TIDE, this.tideScale(), heightM)];
      const labelX = Math.min(this.width() - 28, Math.max(28, x));
      return { x, y, labelX, labelY: high ? y + 20 : y - 10, label: `${high ? 'High' : 'Low'} ${clock(hour)}` };
    });
  });

  protected readonly captions = computed(() => {
    const conditions = this.current()?.conditions ?? {};
    const top = (plot: Plot): number => this.plotsTop() + plot.top - CAPTION_ABOVE;
    return [
      { kind: 'wind', top: top(WIND), text: windText(conditions) },
      { kind: 'swell', top: top(SWELL), text: swellText(conditions) },
      { kind: 'tide', top: top(TIDE), text: tideText(conditions) },
    ];
  });
  /** The selected time in words, for screen readers. */
  protected readonly spoken = computed(() => {
    const moment = this.current();
    if (!moment) return '';
    const cellsInRow = this.moments().length;
    const scores = this.rows().flatMap((row, r) => {
      const { text } = this.cells()[r * cellsInRow + this.selectedIndex()];
      return text === '' ? [] : [`${row.name} ${text} out of 5`];
    });
    const mark = this.mark();
    return [`${shortDate(moment.date)} ${clock(moment.hour)}`, ...scores, ...this.captions().map((c) => c.text), ...(mark ? [mark.label] : [])].join('. ');
  });

  constructor() {
    const destroyed = inject(DestroyRef);
    afterNextRender(() => {
      const frame = this.frame().nativeElement;
      this.frameWidth.set(frame.clientWidth);
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => this.frameWidth.set(frame.clientWidth));
      observer.observe(frame);
      destroyed.onDestroy(() => observer.disconnect());
    });
    afterRenderEffect(() => this.showSelected(this.selectedX(), this.column(), this.dayWidth()));
  }

  /** Scrolls only when the selected time is out of sight, to the start of its day. */
  private showSelected(x: number, column: number, dayWidth: number): void {
    const scroller = this.scroller().nativeElement;
    const isShown = x - column / 2 >= scroller.scrollLeft && x + column / 2 <= scroller.scrollLeft + scroller.clientWidth;
    if (!isShown) scroller.scrollLeft = Math.floor(x / dayWidth) * dayWidth;
  }

  protected rowTop(row: number): number {
    return this.timesTop() + ROWS_TOP + row * ROW;
  }

  private valuesOf(field: 'windSpeedKmh' | 'swellHeightM' | 'tideHeightM'): number[] {
    return this.lineHours().flatMap((hours) => hours.map((h) => h.conditions[field]).filter((v) => v !== undefined));
  }

  private x(day: number, hour: number): number {
    const [first, second] = this.hours();
    return day * this.dayWidth() + this.column() / 2 + ((hour - first) / (second - first)) * this.column();
  }

  private y({ top, height }: Plot, { low, high }: Scale, value: number): number {
    return this.plotsTop() + top + height * (1 - (value - low) / (high - low));
  }

  /** Breaks between days and wherever a value is missing. `closed` fills each piece down to the bottom of the plot. */
  private line(plot: Plot, scale: Scale, valueOf: (c: Conditions) => number | undefined, closed = false): string {
    const pieces: Point[][] = [];
    this.lineHours().forEach((hours, d) => {
      let piece: Point[] = [];
      for (const { localHour, conditions } of hours) {
        const value = valueOf(conditions);
        if (value === undefined) {
          piece = [];
          continue;
        }
        if (piece.length === 0) pieces.push(piece);
        piece.push({ x: this.x(d, localHour), y: this.y(plot, scale, value) });
      }
    });
    const bottom = this.plotsTop() + plot.top + plot.height;
    return pieces
      .map((piece) => {
        const path = piece.map(({ x, y }, i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
        return closed ? `${path}V${bottom}H${piece[0].x.toFixed(1)}Z` : path;
      })
      .join('');
  }

  protected pickAt(event: MouseEvent): void {
    const x = event.clientX - (event.currentTarget as Element).getBoundingClientRect().left;
    this.pick(this.moments().reduce((nearest, m) => (Math.abs(m.x - x) < Math.abs(nearest.x - x) ? m : nearest)));
  }

  /** A finger, or a mouse with its button down, moving across the day view. */
  protected slide(event: PointerEvent): void {
    if (!this.isWeek() && event.buttons > 0) this.pickAt(event);
  }

  protected step(event: KeyboardEvent): void {
    const last = this.moments().length - 1;
    const steps: Partial<Record<string, number>> = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, Home: -last, End: last };
    const by = steps[event.key];
    if (by === undefined) return;
    event.preventDefault();
    this.pick(this.moments()[Math.min(last, Math.max(0, this.selectedIndex() + by))]);
  }

  private pick({ date, hour }: Moment): void {
    const now = this.selected();
    if (date !== now.date || hour !== now.hour) this.selected.set({ date, hour });
  }
}
