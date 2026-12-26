import { Component, computed, effect, inject, signal, viewChild, type ElementRef } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { DEFAULT_PROFILE, LEVELS, parseProfile, type NewLocationInput, type Profile } from '@surftracker/surf-core';
import { ApiClient, errorText } from '../../core/api/api-client';
import { HOME_URL } from '../../core/auth/auth';
import { Setup } from '../../core/setup/setup';
import { SwellRange } from '../../shared/swell-range';
import { typedNumber } from '../../shared/typed-number';
import { LocationForm } from '../places/location-form';

const OWN = 'own';

/** Guides a new person through their level and first place, then says what each page is for. */
@Component({
  selector: 'app-welcome',
  imports: [RouterLink, MatButtonModule, LocationForm, SwellRange],
  template: `
    @switch (step()) {
      @case ('level') {
        <h1 #heading tabindex="-1">Welcome to surftracker</h1>
        <p>First, what swell do you like? The app scores the forecast for it. You can change this later in Preferences.</p>
        <form novalidate (submit)="saveLevel($event)">
          <fieldset>
            <legend>Your level</legend>
            @for (level of levels; track level.name) {
              <label [class.chosen]="choice() === level.name">
                <input type="radio" name="level" [checked]="choice() === level.name" [attr.data-testid]="'level-' + level.name.toLowerCase()" (change)="choose(level.name)" />
                <span>
                  <strong>{{ level.name }}</strong>
                  <span class="muted"> {{ level.range.minSwellM }} to {{ level.range.maxSwellM }} m of swell</span>
                </span>
              </label>
            }
            <label [class.chosen]="choice() === own">
              <input type="radio" name="level" [checked]="choice() === own" data-testid="level-own" (change)="choose(own)" />
              <strong>My own numbers</strong>
            </label>
          </fieldset>
          @if (choice() === own) {
            <app-swell-range [(min)]="min" [(max)]="max" />
          }
          <p class="muted">Scores are about how good the surf is, not whether it is safe for you.</p>
          <div class="actions">
            <button mat-flat-button type="submit" [disabled]="busy()" data-testid="save-level">Next</button>
            <button mat-button type="button" [disabled]="busy()" data-testid="skip-level" (click)="save(usual)">Skip</button>
          </div>
        </form>
      }
      @case ('place') {
        <h1 #heading tabindex="-1">Add your first place</h1>
        <p>Add a beach you surf. It starts with one spot, where you can log surfs, and you can add more spots later.</p>
        <app-location-form [busy]="busy()" (saved)="addPlace($event)" (problem)="error.set($event)">
          <button mat-button type="button" [disabled]="busy()" data-testid="skip-place" (click)="show('ready')">Skip</button>
        </app-location-form>
      }
      @case ('ready') {
        <h1 #heading tabindex="-1">You are ready</h1>
        <ul class="plain-list">
          <li class="card"><strong>Best</strong> ranks your places for a day.</li>
          <li class="card"><strong>Check</strong> shows a week of swell, wind and tide at one place.</li>
          <li class="card"><strong>Log</strong> is where you rate your surfs. The more you log, the more the scores suit you.</li>
          <li class="card"><strong>Places</strong> holds your beaches and the spots at each.</li>
        </ul>
        @if (hasPlace()) {
          <a mat-flat-button [routerLink]="homeUrl" data-testid="finish">See the best places</a>
        } @else {
          <p class="notice">You have no places yet, and the other pages need one.</p>
          <div class="actions">
            <a mat-flat-button routerLink="/places/new" data-testid="add-first-place">Add a place</a>
            <a mat-button [routerLink]="homeUrl" data-testid="finish">Look around first</a>
          </div>
        }
      }
    }
    @if (error(); as message) {
      <p role="alert" class="error">{{ message }}</p>
    }
  `,
  styles: `
    h1:focus {
      outline: none;
    }
    fieldset {
      margin: 0;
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
      padding: 0 16px;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 12px;
      cursor: pointer;
    }
    label:focus-within {
      outline: 2px solid var(--mat-sys-primary);
      outline-offset: 2px;
    }
    .chosen {
      border-color: var(--mat-sys-primary);
      background: var(--mat-sys-secondary-container);
    }
  `,
})
export class Welcome {
  private readonly api = inject(ApiClient);
  private readonly setup = inject(Setup);
  protected readonly levels = LEVELS;
  protected readonly own = OWN;
  protected readonly usual = DEFAULT_PROFILE;
  protected readonly homeUrl = HOME_URL;

  protected readonly step = signal<'level' | 'place' | 'ready'>('level');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Name of a level, or `own`. Nothing is chosen for the person, as a wrong level gives them wrong scores. */
  protected readonly choice = signal('');
  protected readonly min = signal(String(DEFAULT_PROFILE.minSwellM));
  protected readonly max = signal(String(DEFAULT_PROFILE.maxSwellM));
  private readonly range = computed(() =>
    parseProfile(LEVELS.find((l) => l.name === this.choice())?.range ?? { minSwellM: typedNumber(this.min()), maxSwellM: typedNumber(this.max()) }),
  );
  protected readonly hasPlace = signal(false);

  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');

  constructor() {
    // Each step starts at its top, and a screen reader says where the person is.
    effect(() => this.heading()?.nativeElement.focus());
  }

  protected choose(choice: string): void {
    this.choice.set(choice);
    this.error.set(null);
  }

  protected show(step: 'place' | 'ready'): void {
    this.error.set(null);
    this.step.set(step);
  }

  protected async saveLevel(event: Event): Promise<void> {
    event.preventDefault();
    const range = this.range();
    if (!this.choice()) this.error.set('Choose your level, or skip this.');
    else if (!range.ok) this.error.set(range.message);
    else await this.save(range.value);
  }

  protected async save(profile: Profile): Promise<void> {
    await this.run(async () => {
      await this.api.saveProfile(profile);
      this.setup.finish();
      this.hasPlace.set(await this.findsPlaces());
      this.show(this.hasPlace() ? 'ready' : 'place');
    });
  }

  /** Theirs from before, or their crew's. A failure must not keep them on the level step, where Skip would replace the level just saved. */
  private async findsPlaces(): Promise<boolean> {
    try {
      return (await this.api.locations()).length > 0;
    } catch (err: unknown) {
      console.warn('Could not check for places', err);
      return false;
    }
  }

  protected async addPlace(input: NewLocationInput): Promise<void> {
    await this.run(async () => {
      await this.api.addLocation(input);
      this.hasPlace.set(true);
      this.show('ready');
    });
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await action();
    } catch (err: unknown) {
      this.error.set(errorText(err));
    } finally {
      this.busy.set(false);
    }
  }
}
