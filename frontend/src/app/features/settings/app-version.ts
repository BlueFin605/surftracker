import { Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { environment } from '../../../environments/environment';
import { AppUpdates } from '../../core/updates/app-updates';

/** Which version is running, and a way to look for a newer one. */
@Component({
  selector: 'app-version',
  imports: [MatButtonModule],
  template: `
    <h2>About</h2>
    <p data-testid="app-version">Version {{ version }}, built {{ builtOn }}</p>
    @if (updates.ready()) {
      <p class="muted">A new version is ready. Updating loses anything you have not saved.</p>
      <button mat-stroked-button type="button" data-testid="update-from-settings" (click)="updates.update()">Update</button>
    } @else if (updates.canCheck) {
      <button mat-stroked-button type="button" [disabled]="checking()" data-testid="check-for-updates" (click)="check()">Check for updates</button>
    }
    <p role="status" class="muted" data-testid="update-check">{{ result() }}</p>
  `,
})
export class AppVersion {
  protected readonly updates = inject(AppUpdates);
  protected readonly version = environment.version;
  protected readonly builtOn = environment.builtOn;
  protected readonly checking = signal(false);
  protected readonly result = signal('');

  protected async check(): Promise<void> {
    this.checking.set(true);
    this.result.set('Checking...');
    try {
      this.result.set((await this.updates.check()) ? '' : 'You have the latest version.');
    } catch (err: unknown) {
      console.warn('Could not look for a new version', err);
      this.result.set('Could not check. Are you online?');
    } finally {
      this.checking.set(false);
    }
  }
}
