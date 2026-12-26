import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Auth } from '../../core/auth/auth';
import { openPage } from '../../testing/page';
import { FaqPage } from './faq';
import { FAQ } from './faq-entries';

describe('FAQ page', () => {
  const scrolledTo: string[] = [];

  beforeEach(() => {
    scrolledTo.length = 0;
    // jsdom has no scrolling.
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolledTo.push(this.id || this.tagName);
    };
  });

  function open(url: string, signedIn = false) {
    TestBed.overrideProvider(Auth, { useValue: { isAuthenticated: signal(signedIn) } });
    return openPage([{ path: 'faq', component: FaqPage }], url, {});
  }
  const openIds = () => [...document.querySelectorAll('details[open]')].map((d) => d.id);

  it('shows every question, closed, from the top', async () => {
    const page = await open('/faq');
    const shown = page.all('faq-entry').map((entry) => entry.querySelector('summary')?.textContent);
    expect(shown).toEqual(FAQ.map((entry) => entry.question));
    expect(openIds()).toEqual([]);
    expect(scrolledTo).toEqual(['HTML']);
  });

  it('opens the question named in the address, and goes to it', async () => {
    const page = await open('/faq#safety');
    expect(openIds()).toEqual(['safety']);
    expect(page.get('faq-entry').ownerDocument.getElementById('safety')?.textContent).toContain('It knows nothing about rips');
    expect(scrolledTo).toEqual(['safety']);
  });

  it('shows every question, closed, when the address names one that is not there', async () => {
    const page = await open('/faq#gone');
    expect(page.all('faq-entry')).toHaveLength(FAQ.length);
    expect(openIds()).toEqual([]);
  });

  it('gives visitors a way to the landing page and to sign in, which signed-in people do not need', async () => {
    const page = await open('/faq');
    expect(page.get('faq-home').getAttribute('href')).toBe('/');
    expect(page.get('faq-sign-in').getAttribute('href')).toBe('/signin');
    TestBed.resetTestingModule();
    expect((await open('/faq', true)).all('faq-home')).toHaveLength(0);
  });

  it('has a different id for each question', () => {
    expect(new Set(FAQ.map((entry) => entry.id)).size).toBe(FAQ.length);
  });
});
