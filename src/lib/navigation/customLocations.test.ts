/** Guards the custom destination list and the independently selectable shared-coordinate pair. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { customLocations } from '../../../data/customLocations.ts';

test('all seven custom destinations remain available and independently searchable', () => {
  const expectedNames = [
    'HOME',
    'RPM BUILDING',
    'Sports Zone',
    "RAYPON's PUTO",
    'AW MAG UNSA PAMANTA DARI?',
    '2ND HOME',
    "STAR BUCK's",
  ];

  assert.deepEqual(
    customLocations.map(location => location.name),
    expectedNames
  );
  assert.deepEqual(
    customLocations.map(location => [location.latitude, location.longitude]),
    [
      [8.453117959176941, 124.62624312973698],
      [8.453117959176941, 124.62624312973698],
      [8.471939877460423, 124.64466091925453],
      [8.480460084647301, 124.64756103376396],
      [8.481776463391341, 124.64835583008119],
      [8.481081484895912, 124.64318614545833],
      [8.457051245197448, 124.62447175375172],
    ]
  );
  assert.equal(new Set(customLocations.map(location => location.id)).size, 7);
  assert.ok(
    expectedNames.every(name =>
      customLocations.some(location =>
        location.name.toLowerCase().includes(name.toLowerCase())
      )
    )
  );
  assert.ok(
    customLocations.every(
      location =>
        location.category === 'Custom' &&
        location.markerIcon &&
        Number.isFinite(location.latitude) &&
        Number.isFinite(location.longitude) &&
        location.latitude >= -90 &&
        location.latitude <= 90 &&
        location.longitude >= -180 &&
        location.longitude <= 180
    )
  );
});

test('HOME and RPM BUILDING preserve separate ids at the same coordinates', () => {
  const home = customLocations.find(location => location.id === 'custom-home');
  const work = customLocations.find(
    location => location.id === 'custom-rpm-building'
  );

  assert.ok(home);
  assert.ok(work);
  assert.notEqual(home.id, work.id);
  assert.equal(home.name, 'HOME');
  assert.equal(work.name, 'RPM BUILDING');
  assert.equal(home.latitude, work.latitude);
  assert.equal(home.longitude, work.longitude);
});
