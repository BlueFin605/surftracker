import { Component } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { DataCredit } from '../../shared/data-credit';

/** Public page at `/` for people who are not signed in. */
@Component({
  selector: 'app-landing',
  imports: [RouterLink, MatButtonModule, DataCredit],
  template: `
    <h1>surftracker</h1>
    <p>Keep a log of your surfs, and use it to choose where to go next.</p>
    <ul>
      <li>Pin your spots on a map.</li>
      <li>Rate the size of each surf and how it was breaking. The swell, wind and tide are filled in for you, and you can correct them.</li>
      <li>Pick a date and see which of your spots look best, based on how you rated them in similar conditions.</li>
    </ul>
    <p>Only you can see what you log, unless you share it with a crew: a group of friends who see each other's surfs.</p>
    <a mat-flat-button routerLink="/signin" data-testid="landing-sign-in">Sign in or sign up</a>
    <app-data-credit />
  `,
})
export class Landing {}
