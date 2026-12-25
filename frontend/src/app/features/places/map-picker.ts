import { Component, DestroyRef, afterNextRender, effect, inject, input, output, viewChild, type ElementRef } from '@angular/core';
import * as L from 'leaflet';

export interface Point {
  lat: number;
  lon: number;
}

/** Shown before there is a pin: New Zealand, whole. */
const START: L.LatLngTuple = [-41, 173];
const START_ZOOM = 5;
const PIN_ZOOM = 14;

/** 5 decimals is about a metre, and keeps the coordinate boxes readable. */
const round = (degrees: number): number => Math.round(degrees * 1e5) / 1e5;

/**
 * A map to place one pin on: tap to put it down, drag it to move it. Everything it does can also be done with the
 * coordinate boxes beside it, which is the way in for keyboard and screen-reader users.
 */
@Component({
  selector: 'app-map-picker',
  template: `<div #map class="map" role="application" aria-label="Map. Tap to place the pin, or type the coordinates below." data-testid="map"></div>`,
  styles: `
    .map {
      height: 300px;
      border-radius: 12px;
      /* Keeps Leaflet's own layers under the app's bars. */
      isolation: isolate;
    }
  `,
})
export class MapPicker {
  readonly point = input<Point | null>(null);
  /** Where to open while there is no pin. */
  readonly start = input<Point | null>(null);
  readonly picked = output<Point>();

  private readonly host = viewChild.required<ElementRef<HTMLElement>>('map');
  private map?: L.Map;
  private marker?: L.Marker;

  constructor() {
    afterNextRender(() => this.createMap());
    effect(() => {
      const start = this.start();
      if (start && !this.marker) this.map?.setView([start.lat, start.lon], PIN_ZOOM);
    });
    effect(() => this.showPin(this.point()));
    inject(DestroyRef).onDestroy(() => this.map?.remove());
  }

  private createMap(): void {
    const start = this.start();
    this.map = L.map(this.host().nativeElement).setView(start ? [start.lat, start.lon] : START, start ? PIN_ZOOM : START_ZOOM);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(this.map);
    this.map.on('click', (event: L.LeafletMouseEvent) => this.pick(event.latlng));
    this.showPin(this.point());
  }

  private pick(at: L.LatLng): void {
    const { lat, lng } = at.wrap(); // A map scrolled round the world gives longitudes past 180.
    this.picked.emit({ lat: round(lat), lon: round(lng) });
  }

  private showPin(point: Point | null): void {
    if (!this.map) return;
    if (!point) {
      this.marker?.remove();
      this.marker = undefined;
      return;
    }
    const at: L.LatLngTuple = [point.lat, point.lon];
    if (this.marker) {
      this.marker.setLatLng(at);
      if (!this.map.getBounds().contains(at)) this.map.panTo(at);
      return;
    }
    // A drawn pin: Leaflet's default one is an image whose address does not survive bundling.
    const icon = L.divIcon({
      className: 'map-pin',
      html: '<svg viewBox="0 0 24 36" width="30" height="45" aria-hidden="true"><path d="M12 0a12 12 0 0 0-12 12c0 9 12 24 12 24s12-15 12-24A12 12 0 0 0 12 0z" fill="#b3261e" stroke="#fff"/><circle cx="12" cy="12" r="4.5" fill="#fff"/></svg>',
      iconSize: [30, 45],
      iconAnchor: [15, 45],
    });
    const marker = L.marker(at, { icon, draggable: true, alt: 'Pin', keyboard: false }).addTo(this.map);
    marker.on('dragend', () => this.pick(marker.getLatLng()));
    this.marker = marker;
    this.map.setView(at, Math.max(this.map.getZoom(), PIN_ZOOM));
  }
}
