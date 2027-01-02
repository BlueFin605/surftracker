import { DOCUMENT } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { environment } from '../../../environments/environment';
import { ApiClient, errorText, type AssistantAccess } from '../../core/api/api-client';
import { ACCESS_LABELS } from '../../shared/access-labels';

/** Where the MCP server answers: the web API's own address with /mcp, as the server expects it. */
const ADDRESS = `${environment.apiBaseUrl}/mcp`;

/** What an AI assistant may do with the person's surf log, and how to connect one. */
@Component({
  selector: 'app-assistants',
  imports: [MatButtonModule],
  template: `
    <h1>AI assistants</h1>
    <p>You can connect an AI assistant, such as Claude, and ask it about your surfing. It is off until you turn it on here.</p>

    @if (ready()) {
      <form data-testid="ai-access" (submit)="save($event)">
        <fieldset [disabled]="busy()">
          <legend>What an assistant may do</legend>
          @for (option of options; track option.value) {
            <label [class.chosen]="choice() === option.value">
              <input type="radio" name="access" [value]="option.value" [checked]="choice() === option.value" [attr.data-testid]="'access-' + option.value" (change)="choose(option.value)" />
              <span>
                <strong>{{ option.label }}</strong>
                <span class="muted detail">{{ option.detail }}</span>
              </span>
            </label>
          }
        </fieldset>
        <button mat-flat-button type="submit" [disabled]="busy()" data-testid="save-access">Save</button>
      </form>
    } @else if (!error()) {
      <p role="status">Loading...</p>
    }
    @if (saved()) {
      <p role="status" data-testid="saved">Saved.</p>
    }
    @if (error(); as message) {
      <p role="alert" class="error">{{ message }}</p>
    }

    <h2>What an assistant can see and do</h2>
    <p>When it is on, it can read:</p>
    <ul>
      <li>your places and their spots, including where they are on the map</li>
      <li>your logged surfs: when, your scores, notes, the conditions, and any forecast site ratings you added</li>
      <li>your own email address, so it can tell you which account it is connected to</li>
      <li>if you are in a crew, the same for your crew, with each person's name</li>
    </ul>
    <p data-testid="provider-note">
      What it reads, including your crewmates' names and notes, is sent to your AI provider (the company that runs your assistant). Your crewmates' email addresses are never sent.
    </p>
    <p>
      With Read and change it can also log surfs for you, change surfs you have logged, and add or change places and spots (at most 10 new ones a day). In a crew these are the crew's
      places, and your crew will see what the assistant writes, the same as what you write.
    </p>
    <p>An assistant cannot delete anything.</p>

    <h2>Address</h2>
    <p class="card address" data-testid="mcp-address">{{ address }}</p>
    <button mat-stroked-button type="button" data-testid="copy-address" (click)="copy()">Copy</button>
    @if (copied(); as message) {
      <p role="status" data-testid="copied">{{ message }}</p>
    }

    <h2>Connect Claude</h2>
    <ol>
      <li>In Claude, open Settings, then Connectors.</li>
      <li>Choose Add custom connector and paste the address.</li>
      <li>Choose Connect and sign in the way you sign in to surftracker.</li>
    </ol>

    <h2>Connect Claude Code</h2>
    <ol>
      <li>
        Run this:
        <code class="card address" data-testid="claude-code-command">claude mcp add --transport http surftracker {{ address }}</code>
      </li>
      <li>In Claude Code, type <code>/mcp</code> and sign in.</li>
    </ol>
  `,
  styles: `
    fieldset {
      min-width: 0;
      margin: 0 0 8px;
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
      padding: 8px 16px;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 12px;
      cursor: pointer;
    }
    label.chosen {
      border-color: var(--mat-sys-primary);
      background: var(--mat-sys-secondary-container);
    }
    input {
      flex: none;
      width: 20px;
      height: 20px;
    }
    .detail {
      display: block;
    }
    .address {
      display: block;
      user-select: all;
      overflow-wrap: anywhere;
    }
    li {
      margin-bottom: 4px;
    }
  `,
})
export class AssistantsPage {
  private readonly api = inject(ApiClient);
  private readonly window = inject(DOCUMENT).defaultView!;
  protected readonly address = ADDRESS;
  protected readonly options: readonly { value: AssistantAccess; label: string; detail: string }[] = [
    { value: 'off', label: ACCESS_LABELS.off, detail: 'An assistant gets nothing, even one already connected.' },
    { value: 'read', label: ACCESS_LABELS.read, detail: 'It can look, and change nothing.' },
    { value: 'change', label: ACCESS_LABELS.change, detail: 'It can also log surfs, and add or change places.' },
  ];

  protected readonly ready = signal(false);
  protected readonly choice = signal<AssistantAccess>('off');
  protected readonly busy = signal(false);
  protected readonly saved = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly copied = signal('');

  constructor() {
    void this.load();
  }

  protected choose(value: AssistantAccess): void {
    this.choice.set(value);
    this.saved.set(false);
    this.error.set(null);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    this.saved.set(false);
    this.error.set(null);
    this.busy.set(true);
    try {
      this.choice.set(await this.api.saveAssistantAccess(this.choice()));
      this.saved.set(true);
    } catch (err: unknown) {
      this.error.set(errorText(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async copy(): Promise<void> {
    this.copied.set('');
    try {
      await this.window.navigator.clipboard.writeText(this.address);
      this.copied.set('Address copied.');
    } catch (err: unknown) {
      console.warn('The address could not be copied', err);
      this.copied.set('The address could not be copied. Select it above and copy it yourself.');
    }
  }

  private async load(): Promise<void> {
    try {
      this.choice.set(await this.api.assistantAccess());
      this.ready.set(true);
    } catch (err: unknown) {
      this.error.set(errorText(err));
    }
  }
}
