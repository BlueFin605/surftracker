import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import type { Crew, InviteDetails } from '@surftracker/surf-core';
import { aLocation, aSpot, openPage } from '../../testing/page';
import { CrewPage } from './crew';
import { JoinPage } from './join';

const failure = (status: number, error: object = {}) => new HttpErrorResponse({ status, error });
const JOINED = '2026-12-26T00:00:00.000Z';
const crewOf = (you: string, ...names: string[]): Crew => ({ members: names.map((name) => ({ id: `id-${name}`, name, joinedAt: JOINED, isYou: name === you })) });

describe('CrewPage', () => {
  const open = (crew: Crew | null, api: object = {}) => openPage([{ path: 'crew', component: CrewPage }], '/crew', { crew: jest.fn().mockResolvedValue(crew), ...api });

  it('starts a crew with the name others will see', async () => {
    const startCrew = jest.fn().mockResolvedValue(crewOf('Dean', 'Dean'));
    const page = await open(null, { startCrew });
    await page.click('start-crew');
    expect(page.alert()).toBe('Your name must be 1 to 30 characters.');
    expect(startCrew).not.toHaveBeenCalled();
    await page.fill('crew-name', ' Dean ');
    await page.click('start-crew');
    expect(startCrew).toHaveBeenCalledWith('Dean');
    expect(page.get('member').textContent).toMatch(/Dean\s+\(you\)/);
    expect(page.alert()).toBeUndefined();
  });

  it('makes an invite link and copies it, or says that it could not', async () => {
    const writeText = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const page = await open(crewOf('Dean', 'Dean'), { inviteToCrew: jest.fn().mockResolvedValue({ invite: 'abc-1', expiresAt: '2027-01-02T00:00:00.000Z' }) });
    await page.click('make-invite');
    const url = `${location.origin}/join/abc-1`;
    expect(page.get<HTMLInputElement>('invite-link').value).toBe(url);
    await page.click('copy-invite');
    expect(writeText).toHaveBeenCalledWith(url);
    expect(page.get('copied').textContent).toBe('Link copied.');
    await page.click('copy-invite');
    expect(page.get('copied').textContent).toContain('could not be copied');
    warn.mockRestore();
  });

  it('leaves only after a yes', async () => {
    const leaveCrew = jest.fn().mockResolvedValue(undefined);
    const page = await open(crewOf('Sam', 'Dean', 'Sam'), { leaveCrew });
    expect(page.all('remove-member')).toHaveLength(0); // Only the longest-standing member can.
    await page.click('leave-crew');
    await page.click('confirm-cancel');
    expect(leaveCrew).not.toHaveBeenCalled();
    await page.click('leave-crew');
    await page.click('confirm-ok');
    expect(leaveCrew).toHaveBeenCalledWith('id-Sam');
    expect(page.all('start-crew')).toHaveLength(1);
  });

  it('lets the longest-standing member remove someone', async () => {
    const leaveCrew = jest.fn().mockResolvedValue(undefined);
    const crew = jest.fn().mockResolvedValueOnce(crewOf('Dean', 'Dean', 'Sam')).mockResolvedValue(crewOf('Dean', 'Dean'));
    const page = await open(null, { crew, leaveCrew });
    await page.click('remove-member');
    expect(document.querySelector('mat-dialog-container')?.textContent).toContain('Remove Sam?');
    await page.click('confirm-ok');
    expect(leaveCrew).toHaveBeenCalledWith('id-Sam');
    expect(page.all('member')).toHaveLength(1);
  });

  it('catches up when the person was removed while the page was open', async () => {
    const crew = jest.fn().mockResolvedValueOnce(crewOf('Sam', 'Dean', 'Sam')).mockResolvedValue(null);
    const page = await open(null, { crew, inviteToCrew: jest.fn().mockRejectedValue(failure(404)) });
    await page.click('make-invite');
    expect(page.alert()).toBe('You are not in this crew any more.');
    expect(page.all('member')).toHaveLength(0);
    expect(page.all('start-crew')).toHaveLength(1);
  });

  it('shows a failed load, and no form to start a crew', async () => {
    const page = await open(null, { crew: jest.fn().mockRejectedValue(failure(0)) });
    expect(page.alert()).toContain('Could not reach surftracker');
    expect(page.all('start-crew')).toHaveLength(0);
  });
});

describe('JoinPage', () => {
  const mine = aLocation({ id: 'm1', name: 'Omaha Beach', spots: [aSpot({ id: 'm-bar', name: 'The bar' }), aSpot({ id: 'm-south', name: 'South', lat: -36.4 })] });
  const theirs = aLocation({ spots: [aSpot(), aSpot({ id: 's2', name: 'south', lat: -36.36 })] });
  const further = aLocation({ id: 'l2', name: 'Tawharanui', lat: -36.37, spots: [] });
  const details: InviteDetails = { members: ['Dean', 'Alex'], nearby: [{ mine, crew: [theirs, further] }] };
  const joining = () => jest.fn().mockResolvedValue(crewOf('Sam', 'Dean', 'Sam'));
  const open = (api: object) =>
    openPage([{ path: 'join/:invite', component: JoinPage }], '/join/abc-1', { crewInvite: jest.fn().mockResolvedValue(details), joinCrew: joining(), ...api });
  type Page = Awaited<ReturnType<typeof open>>;
  const values = (page: Page, testId: string) => page.all(testId).map((el) => (el as HTMLSelectElement).value);

  it('says who will see what, fills in the places that are probably the same, and joins', async () => {
    const joinCrew = joining();
    const page = await open({ joinCrew });
    expect(page.get('crew-names').textContent).toContain('Dean, Alex');
    expect(page.text()).toContain('people who are invited later');
    expect(values(page, 'match-location')).toEqual(['l1']);
    expect(values(page, 'match-spot')).toEqual(['s1', 's2']); // By distance, and by name.
    await page.fill('match-spot', ''); // The first of them.
    await page.click('join-crew');
    expect(page.alert()).toBe('Your name must be 1 to 30 characters.');
    await page.fill('crew-name', 'Sam');
    await page.click('join-crew');
    expect(joinCrew).toHaveBeenCalledWith('abc-1', 'Sam', { locations: { m1: 'l1' }, spots: { 'm-south': 's2' } });
    expect(TestBed.inject(Router).url).toBe('/log');
  });

  it('forgets the spots when the location is a different place', async () => {
    const joinCrew = joining();
    const page = await open({ joinCrew });
    await page.fill('match-location', '');
    expect(page.all('match-spot')).toHaveLength(0);
    await page.fill('crew-name', 'Sam');
    await page.click('join-crew');
    expect(joinCrew).toHaveBeenCalledWith('abc-1', 'Sam', { locations: {}, spots: {} });
  });

  it('lets a person use the app without sharing', async () => {
    const page = await open({});
    expect(page.get('just-use').getAttribute('href')).toBe('/best');
  });

  it('explains a link that no longer works, a crew already joined, and a name that is taken', async () => {
    const gone = await open({ crewInvite: jest.fn().mockRejectedValue(failure(404, { error: 'not_found' })) });
    expect(gone.alert()).toBe('This invite link does not work any more. Ask for a new one.');
    TestBed.resetTestingModule();
    const already = await open({ crewInvite: jest.fn().mockRejectedValue(failure(409, { error: 'already_in_crew' })) });
    expect(already.alert()).toContain('You are already in a crew');
    TestBed.resetTestingModule();
    const taken = await open({ joinCrew: jest.fn().mockRejectedValue(failure(400, { error: 'validation', field: 'name', message: 'Choose another.' })) });
    await taken.fill('crew-name', 'Dean');
    await taken.click('join-crew');
    expect(taken.alert()).toBe('Choose another.');
    expect(taken.all('join-crew')).toHaveLength(1);
  });
});
