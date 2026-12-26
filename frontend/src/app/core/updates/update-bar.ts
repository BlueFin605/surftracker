import { Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { AppUpdates } from './app-updates';

/** Says a new version is out and offers it. Always in the page, so a screen reader announces it when it fills. */
@Component({
  selector: 'app-update-bar',
  imports: [MatButtonModule],
  template: `
    <div role="status">
      @if (updates.offered()) {
        <div class="bar" data-testid="update-bar">
          <span>A new version is ready. Updating loses anything you have not saved.</span>
          <span class="buttons">
            <button mat-flat-button type="button" data-testid="update-now" (click)="updates.update()">Update</button>
            <button mat-button type="button" data-testid="update-later" (click)="updates.later()">Later</button>
          </span>
        </div>
      }
    </div>
  `,
  styles: `
    .bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px 16px;
      padding: 8px 16px;
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
    .buttons {
      display: flex;
      gap: 8px;
    }
  `,
})
export class UpdateBar {
  protected readonly updates = inject(AppUpdates);
}
