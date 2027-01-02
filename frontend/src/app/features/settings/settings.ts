import { Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { RouterLink } from '@angular/router';
import { LEVELS, levelOf, parseProfile, type Profile } from '@surftracker/surf-core';
import { ApiClient, errorText, type AssistantAccess } from '../../core/api/api-client';
import { Auth } from '../../core/auth/auth';
import { ACCESS_LABELS } from '../../shared/access-labels';
import { AppVersion } from './app-version';
import { ForecastSites } from './forecast-sites';
import { SwellRange } from '../../shared/swell-range';
import { typedNumber } from '../../shared/typed-number';

/**
 * The person's own choices and account. For Surf: the swell they like best, where a level fills in the range and either
 * end can then be changed, and the forecast sites they look at.
 */
@Component({
  selector: 'app-settings',
  imports: [AppVersion, ForecastSites, MatButtonModule, MatFormFieldModule, MatInputModule, RouterLink, SwellRange],
  template: `
    <h1>Settings</h1>
    <h2>Surf</h2>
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
        <app-swell-range [min]="min()" [max]="max()" (minChange)="change(min, $event)" (maxChange)="change(max, $event)" />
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
    @if (ready()) {
      <app-forecast-sites [(sites)]="forecastSites" [(busy)]="busy" />
    }
    <h2>AI assistants</h2>
    <a mat-stroked-button routerLink="/settings/assistants" data-testid="open-assistants">{{ assistantsText() }}</a>
    <h2>Account</h2>
    <p class="email" data-testid="account-email">{{ auth.user()?.email }}</p>
    <app-version />
  `,
  styles: `
    .email {
      overflow-wrap: anywhere;
    }
  `,
})
export class SettingsPage {
  private readonly api = inject(ApiClient);
  protected readonly auth = inject(Auth);
  /** Unknown while it is read, or when it cannot be: the button then opens the page, which says why. */
  private readonly access = signal<AssistantAccess | null>(null);
  protected readonly assistantsText = computed(() => {
    const access = this.access();
    return access ? `AI assistants: ${ACCESS_LABELS[access]}` : 'AI assistants';
  });
  protected readonly levels = LEVELS;
  protected readonly ready = signal(false);
  protected readonly forecastSites = signal<string[]>([]);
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
    void this.loadAccess();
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

  private async loadAccess(): Promise<void> {
    try {
      this.access.set(await this.api.assistantAccess());
    } catch (err: unknown) {
      console.warn('Could not read the assistant access', err);
    }
  }

  private async load(): Promise<void> {
    try {
      const saved = await this.api.profile();
      this.show(saved);
      this.forecastSites.set(saved.forecastSites);
      this.ready.set(true);
    } catch (err: unknown) {
      this.error.set(errorText(err));
    }
  }
}
