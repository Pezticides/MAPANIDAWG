/** Lists user-defined destinations that participate in the shared campus-location model. */
import type { CampusLocation } from './campusLocations';

// Custom destinations use the same location model as campus buildings so
// search, category filters, favorites, and route requests can share one list.
export const customLocations: CampusLocation[] = [
  {
    id: 'custom-home',
    name: 'HOME',
    category: 'Custom',
    description: 'BALAY NI DAWG',
    latitude: 8.453117959176941,
    longitude: 124.62624312973698,
    isApproximate: true,
    markerIcon: 'home',
  },
  // These entries intentionally share coordinates; the map presents a chooser
  // so either destination remains independently selectable.
  {
    id: 'custom-rpm-building',
    name: 'RPM BUILDING',
    category: 'Custom',
    description: 'TRABAHOAN NI DAWG',
    latitude: 8.453117959176941,
    longitude: 124.62624312973698,
    isApproximate: true,
    markerIcon: 'briefcase',
  },
  {
    id: 'custom-sports-zone',
    name: 'Sports Zone',
    category: 'Custom',
    description: "Imnanan ni DAWG Let's Get Get DRUNK",
    latitude: 8.471939877460423,
    longitude: 124.64466091925453,
    isApproximate: true,
    markerIcon: 'beer',
  },
  {
    id: 'custom-raypons-puto',
    name: "RAYPON's PUTO",
    category: 'Custom',
    description: 'PUTO FACTORY ni DAWG',
    latitude: 8.480460084647301,
    longitude: 124.64756103376396,
    isApproximate: true,
    markerIcon: 'bakery',
  },
  {
    id: 'custom-aw-mag-unsa',
    name: 'AW MAG UNSA PAMANTA DARI?',
    category: 'Custom',
    description: 'No additional description',
    latitude: 8.481776463391341,
    longitude: 124.64835583008119,
    isApproximate: true,
    markerIcon: 'help',
  },
  {
    id: 'custom-second-home',
    name: '2ND HOME',
    category: 'Custom',
    description: 'Balay ni Mayang EsMEriNGhoY',
    latitude: 8.481081484895912,
    longitude: 124.64318614545833,
    isApproximate: true,
    markerIcon: 'home-heart',
  },
  {
    id: 'custom-starbucks',
    name: "STAR BUCK's",
    category: 'Custom',
    description: 'KAPEHANAN SA MGA BOANG',
    latitude: 8.457051245197448,
    longitude: 124.62447175375172,
    isApproximate: true,
    markerIcon: 'coffee',
  },
];
