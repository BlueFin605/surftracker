import { Component } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { DataCredit } from '../../shared/data-credit';
import { FAQ } from '../faq/faq-entries';
import { FaqList } from '../faq/faq-list';

interface Feature {
  title: string;
  text: string;
  /** A file in public/screens, made by e2e/screenshots/capture.mjs. */
  shot: string;
  alt: string;
}

/** Public page at `/` for people who are not signed in. */
@Component({
  selector: 'app-landing',
  imports: [RouterLink, MatButtonModule, DataCredit, FaqList],
  templateUrl: './landing.html',
  styleUrl: './landing.scss',
})
export class Landing {
  protected readonly features: readonly Feature[] = [
    {
      title: 'Log each surf',
      text: 'Say if the size was right for you, how it was breaking and whether it was worth the trip. The swell, wind and tide are filled in, and you can correct them.',
      shot: 'log.png',
      alt: 'Rating a surf: choosing whether it was worth the trip',
    },
    {
      title: 'Check a beach',
      text: 'See the swell, wind and tide for the week or hour by hour, with a score for each of your spots.',
      shot: 'check.png',
      alt: 'One day at a beach, with charts of wind, swell and tide, and a score for each hour',
    },
    {
      title: 'Find the best place',
      text: 'Pick a day and your places are ranked, with the best hour at each. Your own ratings count first.',
      shot: 'spot.png',
      alt: 'A ranked place opened to show its best hour and the conditions then',
    },
    {
      title: 'Share with a crew',
      text: "Invite friends with a link. You see each other's places, surfs and notes, each with a name.",
      shot: 'crew.png',
      alt: 'A shared log with one surf from Mia and one of your own',
    },
  ];

  protected readonly steps = [
    { title: 'Pin a beach', text: 'Put it on the map and add the spots you surf there.' },
    { title: 'Rate your surfs', text: 'It takes a few taps. The more you log, the more the scores suit you.' },
    { title: 'Pick a day', text: 'See where and when to go.' },
  ];

  protected readonly questions = FAQ.filter((entry) => entry.onLanding);
}
