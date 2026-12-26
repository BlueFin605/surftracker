import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Router, RouterLink } from '@angular/router';
import { MAX_CREW_NAME, likelyLocation, likelySpot, parseCrewName, type InviteDetails, type LocationWithSpots, type NearbyPlaces } from '@surftracker/surf-core';
import { ApiClient, errorText, isNotFound } from '../../core/api/api-client';
import { HOME_URL } from '../../core/auth/auth';

/** Ids of the crew's places by the ids of the person's own, or '' for a different place. */
type Picks = Record<string, string>;

const spotPicks = (mine: LocationWithSpots, theirs: LocationWithSpots | undefined): Picks =>
  Object.fromEntries(mine.spots.map((s) => [s.id, (theirs && likelySpot(s, theirs.spots)?.id) ?? '']));

/** Where an invite link leads: what joining means, which places are the same, and the choice to share or not. */
@Component({
  selector: 'app-join',
  imports: [RouterLink, MatButtonModule, MatFormFieldModule, MatInputModule],
  template: `
    <h1>You are invited</h1>
    @if (details(); as found) {
      <p data-testid="crew-names">
        In this crew: <strong>{{ found.members.join(', ') }}</strong>
      </p>
      <p class="notice">
        If you join, everyone in the crew sees all your places, ratings and notes, and you see theirs. That includes people who are invited later. Your email address is never shown.
        You can leave at any time.
      </p>
      <form novalidate (submit)="join($event)">
        <mat-form-field>
          <mat-label>Your name in the crew</mat-label>
          <input matInput #nameBox [value]="name()" [maxLength]="maxName" autocomplete="nickname" data-testid="crew-name" (input)="name.set(nameBox.value)" />
        </mat-form-field>

        @if (found.nearby.length > 0) {
          <h2>Are these the same places?</h2>
          <p>The crew shares one list of places. Your ratings move to the ones that match, and your other places are added.</p>
        }
        @for (pair of found.nearby; track pair.mine.id) {
          <section class="card" data-testid="nearby">
            <mat-form-field floatLabel="always" subscriptSizing="dynamic">
              <mat-label>Your {{ pair.mine.name }} is</mat-label>
              <select matNativeControl #locationBox data-testid="match-location" (change)="pickLocation(pair, locationBox.value)">
                <option value="" [selected]="!locations()[pair.mine.id]">A different place</option>
                @for (option of pair.crew; track option.id) {
                  <option [value]="option.id" [selected]="option.id === locations()[pair.mine.id]">{{ option.name }}</option>
                }
              </select>
            </mat-form-field>
            @for (choice of spotChoices(pair); track choice.spot.id) {
              <mat-form-field floatLabel="always" subscriptSizing="dynamic" class="spot">
                <mat-label>Your spot {{ choice.spot.name }} is</mat-label>
                <select matNativeControl #spotBox data-testid="match-spot" (change)="pickSpot(choice.spot.id, spotBox.value)">
                  <option value="" [selected]="!spots()[choice.spot.id]">A different spot</option>
                  @for (option of choice.options; track option.id) {
                    <option [value]="option.id" [selected]="option.id === spots()[choice.spot.id]">{{ option.name }}</option>
                  }
                </select>
              </mat-form-field>
            }
          </section>
        }

        <div class="actions">
          <button mat-flat-button type="submit" [disabled]="busy()" data-testid="join-crew">Join and share logs</button>
          <a mat-stroked-button [routerLink]="homeUrl" data-testid="just-use">Just use the app</a>
        </div>
      </form>
    } @else if (!error()) {
      <p role="status">Loading...</p>
    }
    @if (error(); as message) {
      <p role="alert" class="error">{{ message }}</p>
      @if (!details()) {
        <p><a [routerLink]="homeUrl">Go to the app</a></p>
      }
    }
  `,
  styles: `
    .spot {
      margin-top: 12px;
    }
  `,
})
export class JoinPage {
  readonly invite = input.required<string>();

  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);
  protected readonly maxName = MAX_CREW_NAME;
  protected readonly homeUrl = HOME_URL;

  protected readonly details = signal<InviteDetails | null>(null);
  protected readonly name = signal('');
  protected readonly locations = signal<Picks>({});
  protected readonly spots = signal<Picks>({});
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  /** What is sent: only the places that match. */
  private readonly matches = computed(() => {
    const chosen = (picks: Picks): Picks => Object.fromEntries(Object.entries(picks).filter(([, id]) => id));
    return { locations: chosen(this.locations()), spots: chosen(this.spots()) };
  });

  constructor() {
    effect(() => {
      const invite = this.invite();
      untracked(() => void this.load(invite));
    });
  }

  private async load(invite: string): Promise<void> {
    try {
      const details = await this.api.crewInvite(invite);
      for (const pair of details.nearby) this.pickLocation(pair, likelyLocation(pair)?.id ?? '');
      this.details.set(details);
    } catch (err: unknown) {
      this.fail(err);
    }
  }

  private matched(pair: NearbyPlaces): LocationWithSpots | undefined {
    return pair.crew.find((l) => l.id === this.locations()[pair.mine.id]);
  }

  /** The person's spots, each with the crew's spots it could be. None unless the location is the same and has some. */
  protected spotChoices(pair: NearbyPlaces) {
    const options = this.matched(pair)?.spots ?? [];
    return options.length > 0 ? pair.mine.spots.map((spot) => ({ spot, options })) : [];
  }

  /** The spots are filled in again to suit, as they are only the same when the location is. */
  protected pickLocation(pair: NearbyPlaces, id: string): void {
    this.locations.update((picks) => ({ ...picks, [pair.mine.id]: id }));
    this.spots.update((picks) => ({ ...picks, ...spotPicks(pair.mine, this.matched(pair)) }));
  }

  protected pickSpot(mine: string, theirs: string): void {
    this.spots.update((picks) => ({ ...picks, [mine]: theirs }));
  }

  protected async join(event: Event): Promise<void> {
    event.preventDefault();
    const name = parseCrewName({ name: this.name() });
    if (!name.ok) {
      this.error.set(name.message);
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.joinCrew(this.invite(), name.value, this.matches());
      await this.router.navigate(['/log']);
    } catch (err: unknown) {
      this.fail(err);
    } finally {
      this.busy.set(false);
    }
  }

  private fail(err: unknown): void {
    this.error.set(isNotFound(err) ? 'This invite link does not work any more. Ask for a new one.' : errorText(err));
  }
}
