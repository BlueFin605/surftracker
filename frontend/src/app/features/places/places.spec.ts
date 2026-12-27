import { HttpErrorResponse } from '@angular/common/http';
import { getDebugNode } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import type * as L from 'leaflet';
import { aLocation, aRating, aSpot, openPage } from '../../testing/page';
import { LocationPage } from './location-page';
import { MapPicker } from './map-picker';
import { NewLocation } from './new-location';
import { Places } from './places';
import { SpotPage } from './spot-page';

const needsConfirm = (ratingCount: number) => new HttpErrorResponse({ status: 409, error: { error: 'confirm_required', ratingCount } });
const address = () => TestBed.inject(Router).url;

describe('Places (FR2.1)', () => {
  const open = (url: string, api: object) =>
    openPage(
      [
        { path: 'places', component: Places },
        { path: 'places/new', component: NewLocation },
      ],
      url,
      { profile: jest.fn().mockResolvedValue({ forecastSites: ['Surfline', 'Windguru'] }), locations: jest.fn().mockResolvedValue([]), ...api },
    );

  it('lists locations with their spots, and shows a failed load', async () => {
    const page = await open('/places', { locations: jest.fn().mockResolvedValue([aLocation()]) });
    expect(page.all('location')[0].textContent).toMatch(/Omaha\s*North end/);
    TestBed.resetTestingModule();
    const failed = await open('/places', { locations: jest.fn().mockRejectedValue(new HttpErrorResponse({ status: 0 })) });
    expect(failed.alert()).toContain('Could not reach surftracker');
  });

  it('says what a location without a spot is missing, and leads to adding one', async () => {
    const page = await open('/places', { locations: jest.fn().mockResolvedValue([aLocation({ spots: [] })]) });
    expect(page.text()).toContain('Add one to log surfs here and to see this place in Best.');
    expect(page.get('add-missing-spot').getAttribute('href')).toBe('/places/l1/spots/new');
  });

  it('adds a location with the direction its beach faces, by compass point or degrees', async () => {
    const addLocation = jest.fn().mockResolvedValue({ id: 'l2' });
    const page = await open('/places/new', { addLocation });
    const chosen = () => page.get<HTMLSelectElement>('facing-point').selectedOptions[0].text;
    expect(chosen()).toBe('Not sure');
    await page.fill('location-name', 'Piha');
    await page.fill('pin-lat', '-36.95');
    await page.fill('pin-lon', '174.46');
    await page.fill('facing-point', '225');
    expect(page.get<HTMLInputElement>('spot-facing').value).toBe('225');
    await page.fill('spot-facing', '250');
    expect(chosen()).toBe('Custom');
    await page.fill('spot-facing', '400');
    await page.click('save-location');
    expect(page.alert()).toBe('The facing direction must be a number between 0 and 359.');
    await page.fill('facing-point', '270');
    expect(chosen()).toBe('West');
    await page.click('save-location');
    expect(addLocation).toHaveBeenCalledWith({ name: 'Piha', lat: -36.95, lon: 174.46, facingDeg: 270 });
  });

  it('adds a location with its pin, and refuses one without a name or a pin', async () => {
    const addLocation = jest.fn().mockResolvedValue({ id: 'l2' });
    const page = await open('/places/new', { addLocation });
    expect(page.all('open-in-maps')).toHaveLength(0); // There is no pin yet.
    await page.click('save-location');
    expect(page.alert()).toBe('Name must be 1 to 80 characters.');
    await page.fill('location-name', '  Piha ');
    await page.click('save-location');
    expect(page.alert()).toBe('Latitude must be a number between -90 and 90.');
    expect(addLocation).not.toHaveBeenCalled();
    await page.fill('pin-lat', '-36.95');
    await page.fill('pin-lon', '174.46');
    await page.click('save-location');
    expect(addLocation).toHaveBeenCalledWith({ name: 'Piha', lat: -36.95, lon: 174.46 });
    expect(address()).toBe('/places/l2');
  });

  it('adds forecast sites from the list, and surfcams with or without a name', async () => {
    const addLocation = jest.fn().mockResolvedValue({ id: 'l2' });
    const page = await open('/places/new', { addLocation });
    await page.fill('location-name', 'Piha');
    await page.fill('pin-lat', '-36.95');
    await page.fill('pin-lon', '174.46');
    for (const url of ['https://example.com/a', 'https://example.com/b']) {
      await page.click('add-forecast-link');
      await page.fill(`forecast-url-${page.all('forecast-row').length - 1}`, url);
    }
    await page.fill('forecast-site-0', 'Windguru');
    await page.fill('forecast-site-1', 'Surfline');
    for (let i = 0; i < 3; i++) await page.click('add-surfcam');
    await page.fill('surfcam-url-0', 'https://example.com/cam');
    await page.fill('surfcam-url-1', 'https://example.com/cam2');
    await page.fill('surfcam-name-1', 'North end');
    await page.click('save-location');
    expect(addLocation).toHaveBeenCalledWith({
      name: 'Piha',
      lat: -36.95,
      lon: 174.46,
      forecastLinks: [
        { site: 'Windguru', url: 'https://example.com/a' },
        { site: 'Surfline', url: 'https://example.com/b' },
      ],
      surfcams: [{ url: 'https://example.com/cam' }, { name: 'North end', url: 'https://example.com/cam2' }],
    });
  });

  it("offers the usual forecast sites when the person's cannot be loaded, and none when they have none", async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const page = await open('/places/new', { profile: jest.fn().mockRejectedValue(new Error('x')) });
    await page.click('add-forecast-link');
    expect([...page.get<HTMLSelectElement>('forecast-site-0').options].map((o) => o.value)).toEqual(['Surfline', 'SwellMap']);
    expect(page.get('sites-problem').textContent).toContain('could not be loaded');
    TestBed.resetTestingModule();
    const none = await open('/places/new', { profile: jest.fn().mockResolvedValue({ forecastSites: [] }) });
    expect(none.all('add-forecast-link')).toHaveLength(0);
    expect(none.all('add-surfcam')).toHaveLength(1);
    warn.mockRestore();
  });

  it('takes a site spelled with other capitals as the same one', async () => {
    const linked = aLocation({ forecastLinks: [{ site: 'surfline', url: 'https://example.com/a' }] });
    const page = await openPage([{ path: 'places/:locationId', component: LocationPage }], '/places/l1', {
      profile: jest.fn().mockResolvedValue({ forecastSites: ['Surfline', 'Windguru'] }),
      locations: jest.fn().mockResolvedValue([linked]),
    });
    expect([...page.get<HTMLSelectElement>('forecast-site-0').options].map((o) => o.value)).toEqual(['surfline', 'Windguru']);
    await page.click('add-forecast-link');
    expect(page.get<HTMLSelectElement>('forecast-site-1').value).toBe('Windguru');
    expect(page.all('sites-problem')).toHaveLength(0);
  });

  it('asks before adding a beach that the crew has close by', async () => {
    const addLocation = jest.fn().mockResolvedValue({ id: 'l2' });
    const locations = jest.fn().mockResolvedValue([aLocation({ addedBy: 'm2' })]);
    const page = await open('/places/new', { addLocation, locations });
    await page.fill('location-name', 'Omaha Beach');
    await page.fill('pin-lat', '-36.341');
    await page.fill('pin-lon', '174.801');
    await page.click('save-location');
    expect(document.querySelector('mat-dialog-container')?.textContent).toContain('Your crew already has Omaha close by');
    await page.click('confirm-cancel');
    expect(addLocation).not.toHaveBeenCalled();
    await page.click('save-location');
    await page.click('confirm-ok');
    expect(addLocation).toHaveBeenCalled();
  });

  it('shows why a location could not be added', async () => {
    const page = await open('/places/new', { addLocation: jest.fn().mockRejectedValue(new HttpErrorResponse({ status: 0 })) });
    await page.fill('location-name', 'Piha');
    await page.fill('pin-lat', '-36.95');
    await page.fill('pin-lon', '174.46');
    await page.click('save-location');
    expect(page.alert()).toContain('Could not reach surftracker');
  });
});

describe('LocationPage (FR2.1, FR2.4, FR5.2)', () => {
  const open = (api: object) =>
    openPage([{ path: 'places/:locationId', component: LocationPage }], '/places/l1', {
      locations: jest.fn().mockResolvedValue([
        aLocation({
          forecastLinks: [
            { site: 'MetService', url: 'https://example.com/a' },
            { site: 'Surfline', url: 'https://example.com/b' },
          ],
          surfcams: [{ name: 'North end', url: 'https://example.com/cam' }],
        }),
      ]),
      profile: jest.fn().mockResolvedValue({ forecastSites: ['Surfline', 'Windguru'] }),
      ...api,
    });

  it('renames it and changes its links, dropping one removed and one left blank', async () => {
    const changeLocation = jest.fn().mockResolvedValue(aLocation({ name: 'Omaha Beach' }));
    const page = await open({ changeLocation });
    await page.fill('location-name', 'Omaha Beach');
    await page.fill('pin-lat', '-36.36');
    expect(page.get<HTMLSelectElement>('forecast-site-0').value).toBe('MetService'); // Not on the person's own list.
    await page.click('remove-forecast-0');
    expect(page.get<HTMLSelectElement>('forecast-site-0').value).toBe('Surfline');
    expect(page.get<HTMLInputElement>('forecast-url-0').value).toBe('https://example.com/b');
    await page.click('add-forecast-link');
    await page.click('remove-surfcam-0');
    await page.click('save-location');
    expect(changeLocation).toHaveBeenCalledWith('l1', { name: 'Omaha Beach', lat: -36.36, lon: 174.8, forecastLinks: [{ site: 'Surfline', url: 'https://example.com/b' }], surfcams: null });
    expect(page.text()).toContain('Saved.');
    await page.fill('location-name', '');
    await page.click('save-location');
    expect(page.alert()).toBe('Name must be 1 to 80 characters.');
    expect(page.text()).not.toContain('Saved.');
  });

  it("opens the place's own pin in Google Maps", async () => {
    expect((await open({})).get('open-in-maps').getAttribute('href')).toContain('query=-36.34%2C174.8');
  });

  it('leaves the direction to its spots', async () => {
    expect((await open({})).all('spot-facing')).toHaveLength(0);
  });

  it('refuses a link that is not https', async () => {
    const changeLocation = jest.fn();
    const page = await open({ changeLocation });
    await page.fill('forecast-url-1', 'http://example.com');
    await page.click('save-location');
    expect(page.alert()).toBe('The Surfline link must start with https://');
    expect(changeLocation).not.toHaveBeenCalled();
  });

  it('states the number of ratings before deleting them', async () => {
    const deleteLocation = jest.fn().mockRejectedValueOnce(needsConfirm(3)).mockResolvedValueOnce(undefined);
    const page = await open({ deleteLocation });
    await page.click('delete-location');
    await page.click('confirm-ok');
    expect(document.querySelector('mat-dialog-container')?.textContent).toContain('Delete Omaha and 3 ratings?');
    expect(deleteLocation.mock.calls).toEqual([['l1', false]]);
    await page.click('confirm-ok');
    expect(deleteLocation.mock.calls).toEqual([['l1', false], ['l1', true]]);
    expect(address()).toBe('/places');
  });

  it('deletes nothing when the person cancels', async () => {
    const deleteLocation = jest.fn();
    const page = await open({ deleteLocation });
    await page.click('delete-location');
    await page.click('confirm-cancel');
    expect(deleteLocation).not.toHaveBeenCalled();
    expect(address()).toBe('/places/l1');
  });
});

describe('SpotPage (FR2.2, FR2.3, FR2.5)', () => {
  const open = (url: string, api: object) =>
    openPage([{ path: 'places/:locationId/spots/:spotId', component: SpotPage }], url, {
      locations: jest.fn().mockResolvedValue([aLocation()]),
      ratings: jest.fn().mockResolvedValue([]),
      ...api,
    });

  it('adds a spot from typed coordinates and a facing direction', async () => {
    const addSpot = jest.fn().mockResolvedValue(aSpot());
    const page = await open('/places/l1/spots/new', { addSpot });
    await page.fill('spot-name', 'North end');
    await page.fill('pin-lat', '-36.34');
    await page.fill('pin-lon', '174.79');
    await page.fill('spot-facing', '45');
    expect(page.text()).toContain('Faces NE');
    await page.click('save-spot');
    expect(addSpot).toHaveBeenCalledWith('l1', { name: 'North end', lat: -36.34, lon: 174.79, facingDeg: 45 });
    expect(address()).toBe('/places/l1');
  });

  it.each([
    ['91', '174', 'Latitude must be a number between -90 and 90.'],
    ['-36', '-181', 'Longitude must be a number between -180 and 180.'],
    ['', '174', 'Latitude must be a number between -90 and 90.'],
    ['north', '174', 'Latitude must be a number between -90 and 90.'],
  ])('refuses latitude %j with longitude %j', async (lat, lon, message) => {
    const addSpot = jest.fn();
    const page = await open('/places/l1/spots/new', { addSpot });
    await page.fill('spot-name', 'X');
    await page.fill('pin-lat', lat);
    await page.fill('pin-lon', lon);
    await page.click('save-spot');
    expect(page.alert()).toBe(message);
    expect(addSpot).not.toHaveBeenCalled();
  });

  it("starts a further spot with the first one's direction", async () => {
    const spots = [aSpot({ facingDeg: 90 }), aSpot({ id: 's2', facingDeg: 10 })];
    const page = await open('/places/l1/spots/new', { locations: jest.fn().mockResolvedValue([aLocation({ spots })]) });
    expect(page.get<HTMLInputElement>('spot-facing').value).toBe('90');
    expect(page.get<HTMLSelectElement>('facing-point').selectedOptions[0].text).toBe('East');
  });

  it("uses the device's position, or says why it cannot", async () => {
    const getCurrentPosition = jest.fn<void, [PositionCallback, PositionErrorCallback]>();
    Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition }, configurable: true });
    const page = await open('/places/l1/spots/new', {});
    await page.click('use-my-position');
    const [found, failed] = getCurrentPosition.mock.calls[0];
    found({ coords: { latitude: -36.3412345, longitude: 174.7898765 } } as GeolocationPosition);
    await page.settle();
    expect([page.get<HTMLInputElement>('pin-lat').value, page.get<HTMLInputElement>('pin-lon').value]).toEqual(['-36.34123', '174.78988']);
    failed({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError);
    await page.settle();
    expect(page.alert()).toContain('not shared');
  });

  it('says when the location for a new spot is gone', async () => {
    const page = await open('/places/gone/spots/new', {});
    expect(page.alert()).toBe('This location was not found. It may have been deleted.');
    expect(page.all('pin-lat')).toHaveLength(0);
  });

  it("opens the map at the location's pin for a new spot", async () => {
    await open('/places/l1/spots/new', {});
    const map = (getDebugNode(document.querySelector('app-map-picker'))!.componentInstance as { map: L.Map }).map;
    expect(map.getCenter().lat).toBeCloseTo(-36.34, 2);
    expect(map.getZoom()).toBe(14);
  });

  it('opens the pin in Google Maps, following it as it moves', async () => {
    const page = await open('/places/l1/spots/s1', { locations: jest.fn().mockResolvedValue([aLocation({ spots: [aSpot({ lat: -36.34123, lon: 174.78988 })] })]) });
    const link = () => page.get<HTMLAnchorElement>('open-in-maps');
    expect(link().href).toBe('https://www.google.com/maps/search/?api=1&query=-36.34123%2C174.78988');
    expect([link().target, link().rel]).toEqual(['_blank', 'noopener']);
    await page.fill('pin-lat', '-36.35');
    expect(link().href).toContain('query=-36.35%2C174.78988');
  });

  it.each(['', '-', '91'])('has no Google Maps button while the latitude is %j', async (lat) => {
    const page = await open('/places/l1/spots/s1', {});
    expect(page.all('open-in-maps')).toHaveLength(1);
    await page.fill('pin-lat', lat);
    expect(page.all('open-in-maps')).toHaveLength(0);
  });

  it('lists the surfs logged there and nowhere else', async () => {
    localStorage.clear();
    const sams = { ...aRating({ id: 'r2' }), by: { id: 'm2', name: 'Sam' } };
    const page = await open('/places/l1/spots/s1', { ratings: jest.fn().mockResolvedValue([sams, aRating(), aRating({ id: 'r3', spotId: 's2' })]) });
    expect(page.all('who').map((el) => el.textContent)).toEqual(['Sam', 'You']);
    expect(page.all('person')).toHaveLength(2);
  });

  it('says why a spot that others have rated is not deleted', async () => {
    const page = await open('/places/l1/spots/s1', { deleteSpot: jest.fn().mockRejectedValue(new HttpErrorResponse({ status: 409, error: { error: 'in_use' } })) });
    await page.click('delete-spot');
    await page.click('confirm-ok');
    expect(page.alert()).toContain('Someone else in your crew has logged surfs here');
  });

  it('moves an existing spot and clears its facing direction', async () => {
    const changeSpot = jest.fn().mockResolvedValue(aSpot());
    const locations = jest.fn().mockResolvedValue([aLocation({ spots: [aSpot({ facingDeg: 45 })] })]);
    const page = await open('/places/l1/spots/s1', { locations, changeSpot });
    expect(page.get<HTMLInputElement>('spot-name').value).toBe('North end');
    await page.fill('pin-lat', '-36.35');
    await page.fill('spot-facing', '');
    await page.click('save-spot');
    expect(changeSpot).toHaveBeenCalledWith('s1', { name: 'North end', lat: -36.35, lon: 174.79, facingDeg: null });
  });
});

describe('MapPicker (FR2.3)', () => {
  it('reports where the map was tapped, and credits OpenStreetMap', async () => {
    const fixture = TestBed.createComponent(MapPicker);
    const picked = jest.fn();
    fixture.componentInstance.picked.subscribe(picked);
    fixture.detectChanges();
    await fixture.whenStable();
    const map = (fixture.componentInstance as unknown as { map: L.Map }).map;
    map.fire('click', { latlng: { wrap: () => ({ lat: -36.3412345, lng: 174.7898765 }) } });
    expect(picked).toHaveBeenCalledWith({ lat: -36.34123, lon: 174.78988 });
    fixture.componentRef.setInput('point', { lat: -36.34123, lon: 174.78988 });
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.map-pin')).toHaveLength(1);
    expect(el.textContent).toContain('OpenStreetMap');
  });
});
