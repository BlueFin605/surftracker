import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { openPage } from '../../testing/page';
import { FAQ } from '../faq/faq-entries';
import { Landing } from './landing';

describe('Landing page', () => {
  const open = () => openPage([{ path: '', pathMatch: 'full', component: Landing }], '/', {});

  it('says what the app does, how it works and who sees what', async () => {
    const page = await open();
    expect(page.all('landing-feature')).toHaveLength(4);
    expect(page.all('landing-step')).toHaveLength(3);
    expect(page.get('landing-privacy').textContent).toContain('Only you can see what you log');
    expect(page.all('data-credit')).toHaveLength(1); // Open-Meteo's licence asks for it.
  });

  it('answers the main questions and leads to the rest', async () => {
    const page = await open();
    const shown = page.all('faq-entry').map((entry) => entry.id);
    expect(shown).toEqual(FAQ.filter((entry) => entry.onLanding).map((entry) => entry.id));
    expect(shown.length).toBeLessThan(FAQ.length);
    expect(page.get('landing-faq').getAttribute('href')).toBe('/faq');
  });

  it('leads to sign-in from the top and the bottom', async () => {
    const page = await open();
    expect(page.get('landing-sign-in').getAttribute('href')).toBe('/signin');
    expect(page.get('landing-sign-in-again').getAttribute('href')).toBe('/signin');
  });

  it('describes every picture, and has the file for it', async () => {
    await open();
    const pictures = [...document.querySelectorAll('img')];
    expect(pictures).toHaveLength(5);
    for (const picture of pictures) {
      expect(picture.alt).not.toBe('');
      expect(existsSync(join(__dirname, '../../../../public', picture.getAttribute('src') ?? ''))).toBe(true);
    }
  });
});
