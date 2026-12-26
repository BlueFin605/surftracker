import { DOCUMENT, DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MAX_CREW_NAME, parseCrewName, type Crew, type CrewMember } from '@surftracker/surf-core';
import { ApiClient, errorText, isNotFound } from '../../core/api/api-client';
import { Confirm } from '../../shared/confirm-dialog';

/** The people who see each other's logs: starting a crew, inviting to it, and leaving it. */
@Component({
  selector: 'app-crew',
  imports: [DatePipe, MatButtonModule, MatFormFieldModule, MatInputModule],
  template: `
    <h1>Crew</h1>
    @if (crew(); as current) {
      <p>Everyone here sees everyone's places, ratings and notes. Only you can change your ratings.</p>
      <ul class="plain-list">
        @for (member of current.members; track member.id) {
          <li class="card member" data-testid="member">
            <div>
              <strong>{{ member.name }}</strong>
              @if (member.isYou) {
                (you)
              }
              <div class="muted">Joined {{ member.joinedAt | date: 'd MMM y' }}</div>
            </div>
            @if (canRemove() && !member.isYou) {
              <button mat-button type="button" [disabled]="busy()" [attr.aria-label]="'Remove ' + member.name" data-testid="remove-member" (click)="remove(member)">Remove</button>
            }
          </li>
        }
      </ul>

      <h2>Invite someone</h2>
      <p>Anyone who opens the link can join for the next 7 days, so send it only to people you want to share with. They choose whether to share or just use the app.</p>
      @if (link(); as made) {
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>Invite link</mat-label>
          <input matInput #linkBox readonly [value]="made.url" data-testid="invite-link" (focus)="linkBox.select()" />
        </mat-form-field>
        <p class="muted">Works until {{ made.expiresAt | date: 'EEE d MMM, HH:mm' }}.</p>
        <div class="actions">
          <button mat-flat-button type="button" data-testid="copy-invite" (click)="copy(made.url)">Copy link</button>
          @if (canShare) {
            <button mat-stroked-button type="button" data-testid="share-invite" (click)="share(made.url)">Share</button>
          }
        </div>
      } @else {
        <button mat-flat-button type="button" [disabled]="busy()" data-testid="make-invite" (click)="invite()">Make an invite link</button>
      }
      @if (copied(); as message) {
        <p role="status" data-testid="copied">{{ message }}</p>
      }

      <h2>Leave</h2>
      <p>Your ratings disappear from the crew. You keep them, with your own copy of the places you added or rated.</p>
      <button mat-stroked-button type="button" [disabled]="busy()" data-testid="leave-crew" (click)="leave()">Leave the crew</button>
    } @else if (loaded()) {
      <p>Share your surf log with friends. Everyone in a crew sees everyone's places, ratings and notes, including people who are invited later. You can leave at any time.</p>
      <form novalidate (submit)="start($event)">
        <mat-form-field>
          <mat-label>Your name in the crew</mat-label>
          <input matInput #nameBox [value]="name()" [maxLength]="maxName" autocomplete="nickname" data-testid="crew-name" (input)="name.set(nameBox.value)" />
        </mat-form-field>
        <button mat-flat-button type="submit" [disabled]="busy()" data-testid="start-crew">Start a crew</button>
      </form>
      <p class="muted">To join a crew that a friend has started, ask them for an invite link.</p>
    } @else if (!error()) {
      <p role="status">Loading...</p>
    }
    @if (error(); as message) {
      <p role="alert" class="error">{{ message }}</p>
    }
  `,
  styles: `
    .member {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .member > div {
      min-width: 0;
    }
  `,
})
export class CrewPage {
  private readonly api = inject(ApiClient);
  private readonly confirm = inject(Confirm);
  private readonly window = inject(DOCUMENT).defaultView!;

  protected readonly maxName = MAX_CREW_NAME;
  protected readonly loaded = signal(false);
  protected readonly crew = signal<Crew | null>(null);
  protected readonly name = signal('');
  protected readonly link = signal<{ url: string; expiresAt: string } | null>(null);
  protected readonly copied = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly canRemove = computed(() => this.crew()?.members[0]?.isYou === true);
  protected readonly canShare = 'share' in this.window.navigator;

  constructor() {
    void this.run(() => this.load());
  }

  private async load(): Promise<void> {
    this.crew.set(await this.api.crew());
    this.loaded.set(true);
  }

  protected async start(event: Event): Promise<void> {
    event.preventDefault();
    const name = parseCrewName({ name: this.name() });
    if (!name.ok) {
      this.error.set(name.message);
      return;
    }
    await this.run(async () => this.crew.set(await this.api.startCrew(name.value)));
  }

  protected async invite(): Promise<void> {
    await this.run(async () => {
      const { invite, expiresAt } = await this.api.inviteToCrew();
      this.link.set({ url: `${this.window.location.origin}/join/${invite}`, expiresAt });
    });
  }

  protected async copy(url: string): Promise<void> {
    try {
      await this.window.navigator.clipboard.writeText(url);
      this.copied.set('Link copied.');
    } catch (err: unknown) {
      console.warn('The link could not be copied', err);
      this.copied.set('The link could not be copied. Select it above and copy it yourself.');
    }
  }

  protected async share(url: string): Promise<void> {
    try {
      await this.window.navigator.share({ title: 'surftracker', text: 'Join my crew on surftracker', url });
    } catch (err: unknown) {
      const isCancelled = err instanceof DOMException && err.name === 'AbortError';
      if (!isCancelled) this.error.set('The link could not be shared. Copy it instead.');
    }
  }

  protected async leave(): Promise<void> {
    const you = this.crew()?.members.find((m) => m.isYou);
    if (!you || !(await this.confirm.ask('Leave the crew?', "You will no longer see each other's surfs. To come back, you need an invite link.", 'Leave'))) return;
    await this.run(async () => {
      await this.api.leaveCrew(you.id);
      this.crew.set(null);
      this.forgetLink();
    });
  }

  protected async remove(member: CrewMember): Promise<void> {
    const message = `${member.name} keeps their own ratings. Every invite link made so far stops working.`;
    if (!(await this.confirm.ask(`Remove ${member.name}?`, message, 'Remove'))) return;
    await this.run(async () => {
      await this.api.leaveCrew(member.id);
      this.forgetLink();
      await this.load();
    });
  }

  private forgetLink(): void {
    this.link.set(null);
    this.copied.set('');
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await action();
    } catch (err: unknown) {
      this.error.set(isNotFound(err) ? await this.catchUp() : errorText(err));
    } finally {
      this.busy.set(false);
    }
  }

  /** The crew has changed since it was shown. Shows it as it is now, and gives what to say. */
  private async catchUp(): Promise<string> {
    this.forgetLink();
    try {
      await this.load();
    } catch (err: unknown) {
      return errorText(err);
    }
    return this.crew() ? 'The crew has changed. This is how it is now.' : 'You are not in this crew any more.';
  }
}
