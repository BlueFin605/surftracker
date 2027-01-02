export interface NavItem {
  link: string;
  label: string;
  testId: string;
  /** Still reachable while a new person is being set up; the others would only lead back to the setup. */
  openDuringSetup?: boolean;
}

export const PLACES: readonly NavItem[] = [
  { link: '/best', label: 'Best', testId: 'nav-best' },
  { link: '/check', label: 'Check', testId: 'nav-check' },
  { link: '/log', label: 'Log', testId: 'nav-log' },
  { link: '/places', label: 'Places', testId: 'nav-places' },
];

/** Places opened only now and then: after the main places in the sidebar, and among the More items on a phone. */
export const EXTRA_PLACES: readonly NavItem[] = [{ link: '/crew', label: 'Crew', testId: 'nav-crew' }];

/** The links among the More items, in order. Sign out, the email and the version follow them (`account-row.ts`). */
export const MORE_LINKS: readonly NavItem[] = [
  { link: '/settings', label: 'Settings', testId: 'nav-settings' },
  { link: '/faq', label: 'FAQ', testId: 'nav-faq', openDuringSetup: true },
];

export const availableItems = (items: readonly NavItem[], settingUp: boolean): readonly NavItem[] => (settingUp ? items.filter((i) => i.openDuringSetup) : items);
