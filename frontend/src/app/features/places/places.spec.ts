import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import type * as L from 'leaflet';
import { aLocation, aSpot, openPage } from '../../testing/page';
import { LocationPage } from './location-page';
import { MapPicker } from './map-picker';
import { Places } from './places';
import { SpotPage } from './spot-page';

const needsConfirm = (ratingCount: number) => new HttpErrorResponse({ status: 409, error: { error: 'confirm_required', ratingCount } });
const address = () => TestBed.inject(Router).url;

describe('Places (FR2.1)', () => {
  const open = (api: object) => openPage([{ path: 'places', component: Places }], '/places', api);

  it('lists locations with their spots, and adds one', async () => {
    const addLocation = jest.fn().mockResolvedValue({ id: 'l2' });
    const page = await open({ locations: jest.fn().mockResolvedValue([aLocation()]), addLocation });
    expect(page.all('location')[0].textContent).toMatch(/Omaha\s*North end/);
    await page.fill('new-location-name', '  Piha ');
    await page.click('add-location');
    expect(addLocation).toHaveBeenCalledWith({ name: 'Piha' });
    expect(address()).toBe('/places/l2');
  });

  it('refuses a blank name and shows a failed load', async () => {
    const addLocation = jest.fn();
    const page = await open({ locations: jest.fn().mockResolvedValue([]), addLocation });
    await page.click('add-location');
    expect(page.alert()).toBe('Name must be 1 to 80 characters.');
    expect(addLocation).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    const failed = await open({ locations: jest.fn().mockRejectedValue(new HttpErrorResponse({ status: 0 })) });
    expect(failed.alert()).toContain('Could not reach surftracker');
  });
});

describe('LocationPage (FR2.1, FR2.4, FR5.2)', () => {
  const open = (api: object) =>
    openPage([{ path: 'places/:locationId', component: LocationPage }], '/places/l1', {
      locations: jest.fn().mockResolvedValue([aLocation({ surflineUrl: 'https://example.com/a' })]),
      ...api,
    });

  it('renames it and changes its links, clearing the one left blank', async () => {
    const changeLocation = jest.fn().mockResolvedValue(aLocation({ name: 'Omaha Beach' }));
    const page = await open({ changeLocation });
    await page.fill('location-name', 'Omaha Beach');
    await page.fill('surfline-url', '');
    await page.fill('swellmap-url', 'https://example.com/b');
    await page.click('save-location');
    expect(changeLocation).toHaveBeenCalledWith('l1', { name: 'Omaha Beach', surflineUrl: null, swellmapUrl: 'https://example.com/b' });
    expect(page.text()).toContain('Saved.');
  });

  it('refuses a link that is not https', async () => {
    const changeLocation = jest.fn();
    const page = await open({ changeLocation });
    await page.fill('swellmap-url', 'http://example.com');
    await page.click('save-location');
    expect(page.alert()).toBe('The SwellMap link must start with https://');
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
  const open = (url: string, api: object) => openPage([{ path: 'places/:locationId/spots/:spotId', component: SpotPage }], url, api);

  it('adds a spot from typed coordinates and a facing direction', async () => {
    const addSpot = jest.fn().mockResolvedValue(aSpot());
    const page = await open('/places/l1/spots/new', { addSpot });
    await page.fill('spot-name', 'North end');
    await page.fill('spot-lat', '-36.34');
    await page.fill('spot-lon', '174.79');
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
    await page.fill('spot-lat', lat);
    await page.fill('spot-lon', lon);
    await page.click('save-spot');
    expect(page.alert()).toBe(message);
    expect(addSpot).not.toHaveBeenCalled();
  });

  it("uses the device's position, or says why it cannot", async () => {
    const getCurrentPosition = jest.fn<void, [PositionCallback, PositionErrorCallback]>();
    Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition }, configurable: true });
    const page = await open('/places/l1/spots/new', {});
    await page.click('use-my-position');
    const [found, failed] = getCurrentPosition.mock.calls[0];
    found({ coords: { latitude: -36.3412345, longitude: 174.7898765 } } as GeolocationPosition);
    await page.settle();
    expect([page.get<HTMLInputElement>('spot-lat').value, page.get<HTMLInputElement>('spot-lon').value]).toEqual(['-36.34123', '174.78988']);
    failed({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError);
    await page.settle();
    expect(page.alert()).toContain('not shared');
  });

  it('moves an existing spot and clears its facing direction', async () => {
    const changeSpot = jest.fn().mockResolvedValue(aSpot());
    const locations = jest.fn().mockResolvedValue([aLocation({ spots: [aSpot({ facingDeg: 45 })] })]);
    const page = await open('/places/l1/spots/s1', { locations, changeSpot });
    expect(page.get<HTMLInputElement>('spot-name').value).toBe('North end');
    await page.fill('spot-lat', '-36.35');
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
