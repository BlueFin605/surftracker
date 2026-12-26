import { Component, computed, inject, model, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MAX_LINKS, MAX_SITE_NAME, isSameName, type ForecastLink, type Surfcam } from '@surftracker/surf-core';
import { ApiClient } from '../../core/api/api-client';
import { loadForecastSites, type LoadedSites } from '../../shared/forecast-sites';

/** A place's links to forecast sites, each picked from the person's list, and to surfcams. Kept as typed: the form checks them. */
@Component({
  selector: 'app-link-fields',
  imports: [MatButtonModule, MatFormFieldModule, MatInputModule],
  template: `
    <h3>Forecast sites (optional)</h3>
    <p class="muted">Link to this beach on the sites you look at. Choose which sites are offered here in Preferences.</p>
    @if (loaded().problem; as problem) {
      <p role="status" class="notice" data-testid="sites-problem">{{ problem }}</p>
    }
    @for (link of forecastLinks(); track $index) {
      <div class="card" role="group" [attr.aria-label]="'Forecast site ' + ($index + 1)" data-testid="forecast-row">
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>Site</mat-label>
          <select matNativeControl #siteBox [attr.data-testid]="'forecast-site-' + $index" (change)="changeLink($index, { site: siteBox.value })">
            @for (site of offered(link.site); track site) {
              <option [value]="site" [selected]="site === link.site">{{ site }}</option>
            }
          </select>
        </mat-form-field>
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>Link</mat-label>
          <input matInput #linkBox type="url" [value]="link.url" placeholder="https://" [attr.data-testid]="'forecast-url-' + $index" (input)="changeLink($index, { url: linkBox.value })" />
        </mat-form-field>
        <button mat-button type="button" [attr.aria-label]="'Remove the ' + link.site + ' link'" [attr.data-testid]="'remove-forecast-' + $index" (click)="removeLink($index)">Remove</button>
      </div>
    }
    @if (sites().length > 0 && forecastLinks().length < max) {
      <button mat-stroked-button type="button" data-testid="add-forecast-link" (click)="addLink()">Add forecast site</button>
    }

    <h3>Surfcams (optional)</h3>
    @for (cam of surfcams(); track $index) {
      <div class="card" role="group" [attr.aria-label]="'Surfcam ' + ($index + 1)" data-testid="surfcam-row">
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>Link</mat-label>
          <input matInput #camBox type="url" [value]="cam.url" placeholder="https://" [attr.data-testid]="'surfcam-url-' + $index" (input)="changeCam($index, { url: camBox.value })" />
        </mat-form-field>
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>Name (optional), such as North end</mat-label>
          <input matInput #nameBox [value]="cam.name ?? ''" [attr.maxlength]="maxName" autocomplete="off" [attr.data-testid]="'surfcam-name-' + $index" (input)="changeCam($index, { name: nameBox.value })" />
        </mat-form-field>
        <button mat-button type="button" [attr.aria-label]="'Remove surfcam ' + (cam.name || $index + 1)" [attr.data-testid]="'remove-surfcam-' + $index" (click)="removeCam($index)">Remove</button>
      </div>
    }
    @if (surfcams().length < max) {
      <button mat-stroked-button type="button" data-testid="add-surfcam" (click)="addCam()">Add surfcam</button>
    }
  `,
  styles: `
    :host {
      display: block;
      margin-bottom: 24px;
    }
    h3 {
      margin: 16px 0 8px;
      font-size: 1rem;
    }
    mat-form-field {
      margin-bottom: 8px;
    }
  `,
})
export class LinkFields {
  readonly forecastLinks = model.required<ForecastLink[]>();
  readonly surfcams = model.required<Surfcam[]>();

  protected readonly max = MAX_LINKS;
  protected readonly maxName = MAX_SITE_NAME;
  protected readonly loaded = signal<LoadedSites>({ sites: [] });
  protected readonly sites = computed(() => this.loaded().sites);

  constructor() {
    void loadForecastSites(inject(ApiClient)).then((loaded) => this.loaded.set(loaded));
  }

  /** The person's sites, and the link's own when that is not one of them. One in both goes by its name in the link. */
  protected offered(current: string): readonly string[] {
    const isListed = this.sites().some((site) => isSameName(site, current));
    return isListed ? this.sites().map((site) => (isSameName(site, current) ? current : site)) : [current, ...this.sites()];
  }

  protected addLink(): void {
    const linked = this.forecastLinks().map((link) => link.site);
    const site = this.sites().find((s) => !linked.some((name) => isSameName(name, s))) ?? this.sites()[0];
    this.forecastLinks.update((links) => [...links, { site, url: '' }]);
  }
  protected changeLink(index: number, change: Partial<ForecastLink>): void {
    this.forecastLinks.update((links) => links.map((link, i) => (i === index ? { ...link, ...change } : link)));
  }
  protected removeLink(index: number): void {
    this.forecastLinks.update((links) => links.filter((_, i) => i !== index));
  }

  protected addCam(): void {
    this.surfcams.update((cams) => [...cams, { url: '' }]);
  }
  protected changeCam(index: number, change: Partial<Surfcam>): void {
    this.surfcams.update((cams) => cams.map((cam, i) => (i === index ? { ...cam, ...change } : cam)));
  }
  protected removeCam(index: number): void {
    this.surfcams.update((cams) => cams.filter((_, i) => i !== index));
  }
}
