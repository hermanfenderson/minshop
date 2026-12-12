import { describe, expect, it } from 'vitest';
import { parseLatLng } from './map';

describe('parseLatLng', () => {
  it('reads a pair or a map link', () => {
    expect(parseLatLng('40.9516, 17.3022')).toEqual({ lat: 40.9516, lng: 17.3022 });
    expect(parseLatLng('40.9516 17.3022')).toEqual({ lat: 40.9516, lng: 17.3022 });
    expect(parseLatLng('https://www.google.com/maps/place/X/@40.9516,17.3022,17z')).toEqual({ lat: 40.9516, lng: 17.3022 });
    expect(parseLatLng('https://maps.google.com/?q=40.9516,17.3022')).toEqual({ lat: 40.9516, lng: 17.3022 });
    expect(parseLatLng('https://www.openstreetmap.org/#map=18/40.9516/17.3022')).toEqual({ lat: 40.9516, lng: 17.3022 });
    expect(parseLatLng('https://www.openstreetmap.org/?mlat=40.9516&mlon=17.3022')).toEqual({ lat: 40.9516, lng: 17.3022 });
  });
  it('refuses what has no point', () => {
    expect(parseLatLng('')).toBeNull();
    expect(parseLatLng('Via Roma 1, Monopoli')).toBeNull();
    expect(parseLatLng('140, 17')).toBeNull();
  });
});
