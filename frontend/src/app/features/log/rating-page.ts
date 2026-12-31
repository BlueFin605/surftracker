import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Router, RouterLink } from '@angular/router';
import { BREAKING_SCALE, SIZE_SCALE, isSameName, parseRating, type Conditions, type ConditionsResult, type ForecastDay, type LocationWithSpots, type LookupStatus, type Rating, type RatingInput } from '@surftracker/surf-core';
import { ApiClient, errorText, type ListedRating, type Patch } from '../../core/api/api-client';
import { Confirm } from '../../shared/confirm-dialog';
import { DataCredit } from '../../shared/data-credit';
import { loadForecastSites, type LoadedSites } from '../../shared/forecast-sites';
import { fromLocalInput, toLocalInput } from '../../shared/local-time';
import { SiteLinks } from '../../shared/site-links';
import { ConditionsForm } from './conditions-form';
import { LoggedDay } from './logged-day';
import { ScalePicker } from './scale-picker';
import { SharedRating } from './shared-rating';
import { WorthPicker } from './worth-picker';

/** Logs a rating (`ratingId` is `new`) or changes one. A crew member's is only shown. */
@Component({
  selector: 'app-rating-page',
  imports: [RouterLink, MatButtonModule, MatFormFieldModule, MatInputModule, ConditionsForm, DataCredit, LoggedDay, ScalePicker, SharedRating, SiteLinks, WorthPicker],
  templateUrl: './rating-page.html',
})
export class RatingPage {
  readonly ratingId = input.required<string>();
  /** Location to start with, from links on other pages. */
  readonly locationId = input<string | undefined>();

  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);
  private readonly confirm = inject(Confirm);

  /** Someone else's rating, with its place. The form is then not used. */
  protected readonly theirs = signal<{ rating: ListedRating; place: string } | null>(null);
  protected readonly isNew = computed(() => this.ratingId() === 'new');
  protected readonly locations = signal<LocationWithSpots[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly saved = signal<string | null>(null);
  protected readonly busy = signal(false);

  protected readonly chosenLocation = signal('');
  protected readonly spotId = signal('');
  /** Value of the date-time box, in the device's time zone. */
  protected readonly when = signal(toLocalInput(new Date().toISOString()));
  protected readonly sizeScale = SIZE_SCALE;
  protected readonly breakingScale = BREAKING_SCALE;
  protected readonly size = signal<number | undefined>(undefined);
  protected readonly breaking = signal<number | undefined>(undefined);
  protected readonly worthTrip = signal<number | undefined>(undefined);
  protected readonly note = signal('');

  protected readonly loadedSites = signal<LoadedSites>({ sites: [] });
  /** The sites that the rating had something from when it was opened. */
  private readonly ratedSites = signal<readonly string[]>([]);
  /** What each forecast site said, by its name. */
  protected readonly said = signal<ReadonlyMap<string, string>>(new Map());
  /** The person's sites, then any others the rating has. One in both goes by its name in the rating. */
  protected readonly siteBoxes = computed(() => {
    const [sites, rated] = [this.loadedSites().sites, this.ratedSites()];
    return [...sites.map((site) => rated.find((r) => isSameName(r, site)) ?? site), ...rated.filter((r) => !sites.some((site) => isSameName(r, site)))];
  });

  protected readonly lookedUp = signal<Conditions>({});
  protected readonly corrections = signal<Conditions>({});
  protected readonly lookup = signal<LookupStatus | 'waiting' | 'running'>('waiting');

  /** The day around the surf, and the time it was found for. */
  protected readonly surfDay = signal<{ day: ForecastDay; at: string } | null>(null);

  protected readonly location = computed(() => this.locations()?.find((l) => l.id === this.chosenLocation()));
  protected readonly spots = computed(() => this.location()?.spots ?? []);
  protected readonly withSpots = computed(() => this.locations()?.filter((l) => l.spots.length > 0) ?? []);
  /** Names of the places that cannot be chosen. */
  protected readonly withoutSpots = computed(() => (this.locations() ?? []).filter((l) => l.spots.length === 0).map((l) => l.name).join(', '));
  protected readonly latest = toLocalInput(new Date().toISOString());

  private readonly moment = computed(
    () => {
      const at = fromLocalInput(this.when());
      return this.spotId() && at ? { locationId: this.chosenLocation(), at } : null;
    },
    { equal: (a, b) => a?.locationId === b?.locationId && a?.at === b?.at },
  );
  /** The location and time whose conditions are already on the page. Its spots share them. */
  private shownMoment: { locationId: string; at: string } | null = null;
  private lookups = 0;

  constructor() {
    effect(() => {
      const id = this.ratingId();
      untracked(() => void this.load(id));
    });
    effect(() => {
      const moment = this.moment();
      if (moment) untracked(() => void this.lookUp(moment.locationId, moment.at));
    });
  }

  private async load(id: string): Promise<void> {
    this.theirs.set(null);
    try {
      const [locations, ratings, loadedSites] = await Promise.all([this.api.locations(), id === 'new' ? [] : this.api.ratings(), loadForecastSites(this.api)]);
      this.loadedSites.set(loadedSites);
      if (id === 'new') {
        const start = locations.find((l) => l.id === this.locationId() && l.spots.length > 0);
        const only = locations.filter((l) => l.spots.length > 0);
        this.chooseLocation(start ?? (only.length === 1 ? only[0] : undefined));
      } else {
        const rating = ratings.find((r) => r.id === id);
        if (!rating) {
          this.error.set('This rating was not found. It may have been deleted.');
          return;
        }
        if (rating.by) {
          const location = locations.find((l) => l.id === rating.locationId);
          const spot = location?.spots.find((s) => s.id === rating.spotId);
          this.theirs.set({ rating, place: [spot?.name, location?.name].filter(Boolean).join(', ') });
          return;
        }
        this.show(rating);
      }
      this.locations.set(locations);
    } catch (err: unknown) {
      this.error.set(errorText(err));
    }
  }

  private show(rating: Rating): void {
    this.when.set(toLocalInput(rating.at));
    this.chosenLocation.set(rating.locationId);
    this.spotId.set(rating.spotId);
    this.size.set(rating.size);
    this.breaking.set(rating.breaking);
    this.worthTrip.set(rating.worthTrip);
    this.note.set(rating.note ?? '');
    const siteRatings = rating.siteRatings ?? [];
    this.ratedSites.set(siteRatings.map((r) => r.site));
    this.said.set(new Map(siteRatings.map((r) => [r.site, r.rating])));
    this.corrections.set(rating.corrections);
    this.showStored(rating);
  }

  /** Uses the conditions stored with a rating, so opening it does not look them up again. */
  private showStored({ id, at: savedAt, locationId, lookedUp }: Rating): void {
    if (Object.keys(lookedUp).length === 0) {
      // Saved during an outage: worth another try. The lookup shows the day, and asking for the rating's own has it kept.
      this.api.ratingDay(id).catch((err: unknown) => console.warn("The surf's day could not be kept", err));
      return;
    }
    this.lookedUp.set(lookedUp);
    this.lookup.set('ok');
    const at = fromLocalInput(this.when());
    if (at) this.shownMoment = { locationId, at };
    void this.showStoredDay(id, savedAt);
  }

  private async showStoredDay(id: string, at: string): Promise<void> {
    const turn = this.lookups;
    try {
      const day = await this.api.ratingDay(id);
      if (turn === this.lookups) this.surfDay.set({ day, at }); // Otherwise the time or location has changed since.
    } catch (err: unknown) {
      console.warn("The surf's day could not be loaded", err); // The rest of the page does not need it.
    }
  }

  protected noteSite(site: string, rating: string): void {
    this.said.update((said) => new Map(said).set(site, rating));
  }

  protected pickLocation(id: string): void {
    this.chooseLocation(this.locations()?.find((l) => l.id === id));
  }

  private chooseLocation(location: LocationWithSpots | undefined): void {
    this.chosenLocation.set(location?.id ?? '');
    this.spotId.set(location?.spots[0]?.id ?? '');
  }

  private async lookUp(locationId: string, at: string): Promise<void> {
    if (this.shownMoment?.locationId === locationId && this.shownMoment.at === at) return;
    const turn = ++this.lookups;
    this.shownMoment = { locationId, at };
    this.lookup.set('running');
    this.surfDay.set(null);
    let found: Omit<ConditionsResult, 'day'> & { day?: ForecastDay } = { status: 'unavailable', conditions: {} };
    try {
      found = await this.api.conditions(locationId, at);
    } catch (err: unknown) {
      console.warn('The conditions lookup failed', err); // The rating can still be saved without them.
    }
    if (turn !== this.lookups) return; // The person has chosen another location or time since.
    this.lookedUp.set(found.conditions);
    this.lookup.set(found.status);
    this.surfDay.set(found.day ? { day: found.day, at } : null);
  }

  private input(): RatingInput | null {
    const checked = parseRating(
      {
        spotId: this.spotId(),
        at: fromLocalInput(this.when()),
        size: this.size(),
        breaking: this.breaking(),
        worthTrip: this.worthTrip(),
        note: this.note(),
        corrections: this.corrections(),
        siteRatings: this.siteBoxes().map((site) => ({ site, rating: this.said().get(site) })),
      },
      new Date(),
    );
    if (checked.ok) return checked.value;
    this.error.set(this.messageFor(checked.field, checked.message));
    return null;
  }

  private messageFor(field: string, message: string): string {
    if (field === 'spotId') return 'Choose a location and a spot.';
    if (field === 'size') return 'Choose a size score from 1 to 9.';
    if (field === 'breaking') return 'Choose how it was breaking, from 1 to 9.';
    if (field === 'worthTrip') return 'Say whether it was worth the trip.';
    return message;
  }

  protected async save(event: Event, addAnother: boolean): Promise<void> {
    event.preventDefault();
    this.error.set(null);
    this.saved.set(null);
    const input = this.input();
    if (!input) return;
    await this.run(async () => {
      if (this.isNew()) {
        await this.api.addRating(input);
      } else {
        // Null tells the server to clear a box the person has emptied.
        const { note = null, siteRatings = null } = input;
        const patch: Patch<RatingInput> = { ...input, note, siteRatings };
        await this.api.changeRating(this.ratingId(), patch);
      }
      if (addAnother) this.startAnother();
      else await this.router.navigate(['/log']);
    });
  }

  /** FR3.3: the location, spot and time stay, ready to be changed; what was said about the last surf does not. */
  private startAnother(): void {
    this.size.set(undefined);
    this.breaking.set(undefined);
    this.worthTrip.set(undefined);
    this.note.set('');
    this.said.set(new Map());
    this.corrections.set({});
    this.saved.set('Saved. Change the spot or time to add another.');
  }

  protected async remove(): Promise<void> {
    if (!(await this.confirm.ask('Delete this rating?', 'This cannot be undone.', 'Delete'))) return;
    await this.run(async () => {
      await this.api.deleteRating(this.ratingId());
      await this.router.navigate(['/log']);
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
