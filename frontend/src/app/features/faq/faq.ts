import { DOCUMENT, Component, afterRenderEffect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Auth } from '../../core/auth/auth';
import { FAQ } from './faq-entries';
import { FaqList } from './faq-list';

/** Every question, for anyone, signed in or not. An address such as /faq#safety opens that one. */
@Component({
  selector: 'app-faq',
  imports: [RouterLink, MatButtonModule, FaqList],
  template: `
    <!-- Signed-in people have the header and tabs instead. -->
    @if (!auth.isAuthenticated()) {
      <nav class="actions visitor" aria-label="Main">
        <a mat-button routerLink="/" data-testid="faq-home">About surftracker</a>
        <a mat-button routerLink="/signin" data-testid="faq-sign-in">Sign in</a>
      </nav>
    }
    <h1>Questions and answers</h1>
    <app-faq-list [entries]="entries" [openId]="fragment()" />
  `,
  styles: `
    .visitor {
      justify-content: space-between;
      margin: 0 -12px 16px;
    }
  `,
})
export class FaqPage {
  protected readonly auth = inject(Auth);
  protected readonly entries = FAQ;
  protected readonly fragment = toSignal(inject(ActivatedRoute).fragment, { initialValue: null });

  constructor() {
    const document = inject(DOCUMENT);
    // The router keeps the last page's scroll position, which could be the foot of the landing page.
    afterRenderEffect(() => {
      const id = this.fragment();
      const asked = id === null ? null : document.getElementById(id);
      (asked ?? document.documentElement).scrollIntoView();
    });
  }
}
