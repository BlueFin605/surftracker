import { Component, inject, model, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MAX_FORECAST_SITES, MAX_SITE_NAME, parseForecastSites } from '@surftracker/surf-core';
import { ApiClient, errorText } from '../../core/api/api-client';

/** The forecast sites the person looks at. Each change is saved at once. */
@Component({
  selector: 'app-forecast-sites',
  imports: [MatButtonModule, MatFormFieldModule, MatInputModule],
  template: `
    <h2>Forecast sites</h2>
    <p>The surf forecasting sites you look at. You can link each place to them, and note what they said when you log a surf.</p>
    <ul class="plain-list">
      @for (site of sites(); track site) {
        <li>
          <span data-testid="site">{{ site }}</span>
          <button mat-button type="button" [disabled]="busy()" [attr.aria-label]="'Remove ' + site" [attr.data-testid]="'remove-site-' + $index" (click)="remove(site)">Remove</button>
        </li>
      } @empty {
        <li class="muted">None yet.</li>
      }
    </ul>
    @if (sites().length < max) {
      <form novalidate (submit)="add($event)">
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>Name of another site</mat-label>
          <input matInput #nameBox [value]="name()" [attr.maxlength]="maxName" autocomplete="off" data-testid="site-name" (input)="name.set(nameBox.value)" />
        </mat-form-field>
        <button mat-stroked-button type="submit" [disabled]="busy()" data-testid="add-site">Add site</button>
      </form>
    }
    <p class="muted">Removing a site keeps the links and ratings you already have for it.</p>
    @if (error(); as message) {
      <p role="alert" class="error">{{ message }}</p>
    }
  `,
  styles: `
    li {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      min-height: 48px;
      overflow-wrap: anywhere;
    }
    mat-form-field {
      margin-bottom: 8px;
    }
  `,
})
export class ForecastSites {
  readonly sites = model.required<string[]>();
  /** Shared with the rest of the page: two saves at once could undo each other. */
  readonly busy = model(false);

  private readonly api = inject(ApiClient);
  protected readonly max = MAX_FORECAST_SITES;
  protected readonly maxName = MAX_SITE_NAME;
  protected readonly name = signal('');
  protected readonly error = signal<string | null>(null);

  protected async add(event: Event): Promise<void> {
    event.preventDefault();
    if (await this.save([...this.sites(), this.name()])) this.name.set('');
  }

  protected async remove(site: string): Promise<void> {
    await this.save(this.sites().filter((s) => s !== site));
  }

  private async save(sites: string[]): Promise<boolean> {
    const checked = parseForecastSites(sites);
    this.error.set(checked.ok ? null : checked.message);
    if (!checked.ok) return false;
    this.busy.set(true);
    try {
      this.sites.set(await this.api.saveForecastSites(checked.value));
      return true;
    } catch (err: unknown) {
      this.error.set(errorText(err));
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
