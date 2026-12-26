import { Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { LEVELS, levelOf, parseProfile, type Profile } from '@surftracker/surf-core';
import { ApiClient, errorText } from '../../core/api/api-client';
import { AppVersion } from './app-version';
import { typedNumber } from '../../shared/typed-number';

/** The swell the person likes best. A level fills in the range, and either end can then be changed. */
@Component({
  selector: 'app-profile',
  imports: [AppVersion, MatButtonModule, MatFormFieldModule, MatInputModule],
  template: `
    <h1>Preferences</h1>
    @if (ready()) {
      <p>Forecast scores are highest for the swell you like best. Pick a level to start from, or set your own.</p>
      <form novalidate (submit)="save($event)">
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>Level</mat-label>
          <select matNativeControl #levelBox data-testid="level" (change)="choose(levelBox.value)">
            @if (!level()) {
              <option value="" selected>Custom</option>
            }
            @for (option of levels; track option.name) {
              <option [value]="option.name" [selected]="option === level()">{{ option.name }}</option>
            }
          </select>
        </mat-form-field>
        <div class="range">
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Smallest swell</mat-label>
            <input matInput #minBox [value]="min()" inputmode="decimal" autocomplete="off" data-testid="min-swell" (input)="change(min, minBox.value)" />
            <span matTextSuffix>m</span>
          </mat-form-field>
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>Biggest swell</mat-label>
            <input matInput #maxBox [value]="max()" inputmode="decimal" autocomplete="off" data-testid="max-swell" (input)="change(max, maxBox.value)" />
            <span matTextSuffix>m</span>
          </mat-form-field>
        </div>
        <p class="muted">
          This is the swell height shown on the Check page. A swell with a long period breaks bigger, so it counts as more. Scores are about how good the surf is, not whether it is
          safe for you.
        </p>
        <button mat-flat-button type="submit" [disabled]="busy()" data-testid="save-profile">Save</button>
      </form>
    } @else if (!error()) {
      <p role="status">Loading...</p>
    }
    @if (saved()) {
      <p role="status" data-testid="saved">Saved. Your scores now use this range.</p>
    }
    @if (error(); as message) {
      <p role="alert" class="error">{{ message }}</p>
    }
    <app-version />
  `,
  styles: `
    .range {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
      margin-top: 16px;
    }
  `,
})
export class ProfilePage {
  private readonly api = inject(ApiClient);
  protected readonly levels = LEVELS;
  protected readonly ready = signal(false);
  protected readonly busy = signal(false);
  protected readonly saved = signal(false);
  protected readonly error = signal<string | null>(null);

  // Kept as typed, so a half-typed number is never rewritten under the person's fingers.
  protected readonly min = signal('');
  protected readonly max = signal('');
  private readonly typed = computed(() => parseProfile({ minSwellM: typedNumber(this.min()), maxSwellM: typedNumber(this.max()) }));
  protected readonly level = computed(() => {
    const typed = this.typed();
    return typed.ok ? levelOf(typed.value) : undefined;
  });

  constructor() {
    void this.load();
  }

  protected choose(name: string): void {
    const level = LEVELS.find((l) => l.name === name);
    if (level) this.show(level.range);
    this.clearMessages();
  }

  protected change(end: typeof this.min, text: string): void {
    end.set(text);
    this.clearMessages();
  }

  private clearMessages(): void {
    this.saved.set(false);
    this.error.set(null);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    this.saved.set(false);
    const typed = this.typed();
    this.error.set(typed.ok ? null : typed.message);
    if (!typed.ok) return;
    this.busy.set(true);
    try {
      await this.api.saveProfile(typed.value);
      this.saved.set(this.typed() === typed); // Not when a number was changed while it was saving.
    } catch (err: unknown) {
      this.error.set(errorText(err));
    } finally {
      this.busy.set(false);
    }
  }

  private show({ minSwellM, maxSwellM }: Profile): void {
    this.min.set(String(minSwellM));
    this.max.set(String(maxSwellM));
  }

  private async load(): Promise<void> {
    try {
      this.show(await this.api.profile());
      this.ready.set(true);
    } catch (err: unknown) {
      this.error.set(errorText(err));
    }
  }
}
