export interface FaqEntry {
  /** Opens the question from an address: /faq#safety. Links may be shared, so do not change one. */
  id: string;
  question: string;
  answer: string;
  onLanding?: boolean;
}

/** Every question, in order. The FAQ page shows them all, the landing page those marked for it. */
export const FAQ: readonly FaqEntry[] = [
  {
    id: 'what',
    question: 'What is surftracker?',
    answer:
      'A log of your surfs that helps you choose where to go next. It fills in the swell, wind and tide for each surf, and ranks your places for a day.',
    onLanding: true,
  },
  {
    id: 'scores',
    question: 'How are the scores worked out?',
    answer:
      'If you have rated a spot in similar conditions, its score comes from those ratings. Otherwise it comes from the forecast: the size of the swell against the range you like, the time between waves, and the wind. One bad part pulls the whole score down.',
    onLanding: true,
  },
  {
    id: 'other-sites',
    question: 'Why is the score different from other surf forecasting sites?',
    answer:
      "Each site has its own forecast and its own way of scoring. surftracker's score is for you: it uses the swell you like and your own past surfs. It never reads their pages. You can note what they said when you log a surf.",
    onLanding: true,
  },
  {
    id: 'links',
    question: 'Can I add links to other sites and surfcams?',
    answer:
      'Yes. Add links to your favourite surf forecasting sites on each place, and to any surfcams there. They then show when you check the place or log a surf. Choose which forecasting sites you use in Preferences.',
  },
  {
    id: 'safety',
    question: 'Does a good score mean it is safe?',
    answer:
      'No. A score says how good the surf should be for you. It knows nothing about rips, rocks, crowds or how you are on the day. Check the conditions yourself.',
    onLanding: true,
  },
  {
    id: 'privacy',
    question: 'Who can see what I log?',
    answer:
      'Only you, unless you join a crew. Then everyone in the crew, including people who join later, sees all your places, ratings and notes. Your email address is never shown to them.',
    onLanding: true,
  },
  {
    id: 'leaving',
    question: 'What happens if I leave a crew?',
    answer: 'Your ratings disappear from the crew and stay with you, along with your own copy of the places you brought, added or rated.',
  },
  {
    id: 'no-forecast',
    question: 'Why is there no forecast, or no tide?',
    answer:
      'Swell is forecast about 8 to 11 days ahead, so later days have no ranking. Tides come from a model and may be missing for older dates. There is also a daily limit on lookups. If it is reached, conditions come back the next day.',
  },
  {
    id: 'navigation',
    question: 'Can I use the tide for navigation?',
    answer: 'No. It is modelled for a wide area, not measured at your beach.',
  },
  {
    id: 'install',
    question: 'How do I install it?',
    answer:
      "On Android or a computer, choose Install app or Add to Home screen in the browser's menu. On an iPhone, open it in Safari and choose Share, then Add to Home Screen.",
    onLanding: true,
  },
  {
    id: 'cost',
    question: 'Is it free?',
    answer: 'Yes. It is a personal project and has no charge.',
  },
];
