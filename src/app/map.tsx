/** Hosts the Leaflet map, location selection, and walking-navigation session UI. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Image,
  TextInput,
  Pressable,
  ScrollView,
  StyleSheet,
  Alert,
  Keyboard,
  PanResponder,
  Animated,
  Dimensions,
} from 'react-native';
import { WebView } from 'react-native-webview';
import * as Location from 'expo-location';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  getWalkingRoute,
  type WalkingRoute,
} from '../lib/walkingDirections';

import * as Speech from 'expo-speech';

import {
  CAMPUS_CENTER,
  campusLocations,
} from '../../data/campusLocations';

import {
  getCurrentProfile,
  LocalProfile,
} from '../lib/localProfile';
import { useSettings } from '../context/SettingsContext';
import type { MapPreferences } from '../context/SettingsContext';
import {
  getSavedLocationIds,
  updateSavedLocationIds,
} from '../lib/savedLocations';
import {
  shouldReplaceSelection,
  shouldClearRouteOnFocus,
} from '../lib/navigation/selectionGuard';
import { RouteRequestRevision } from '../lib/navigation/routeRequestRevision';
import { USER_LOCATION_MARKER_SCRIPT } from '../lib/navigation/userLocationMarkerScript';

const BLUE = '#1A73E8';

  type Coordinates = {
    latitude: number;
    longitude: number;
  };

  function calculateDistanceMeters(
    a: Coordinates,
    b: Coordinates
  ): number {
    const earthRadius = 6371000;

    const toRadians = (value: number) =>
      (value * Math.PI) / 180;

    const lat1 = toRadians(a.latitude);
    const lat2 = toRadians(b.latitude);

    const deltaLat = toRadians(b.latitude - a.latitude);
    const deltaLon = toRadians(b.longitude - a.longitude);

    const value =
      Math.sin(deltaLat / 2) ** 2 +
      Math.cos(lat1) *
        Math.cos(lat2) *
        Math.sin(deltaLon / 2) ** 2;

    return earthRadius *
      2 *
      Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
  }

  function calculateBearingDegrees(from: Coordinates, to: Coordinates): number {
    const toRadians = (value: number) => (value * Math.PI) / 180;
    const toDegrees = (value: number) => (value * 180) / Math.PI;
    const latitude1 = toRadians(from.latitude);
    const latitude2 = toRadians(to.latitude);
    const deltaLongitude = toRadians(to.longitude - from.longitude);
    const y = Math.sin(deltaLongitude) * Math.cos(latitude2);
    const x =
      Math.cos(latitude1) * Math.sin(latitude2) -
      Math.sin(latitude1) * Math.cos(latitude2) * Math.cos(deltaLongitude);
    return (toDegrees(Math.atan2(y, x)) + 360) % 360;
  }

  function smoothBearing(previous: number | null, next: number): number {
    if (previous === null) return next;
    const delta = ((next - previous + 540) % 360) - 180;
    return (previous + delta * 0.3 + 360) % 360;
  }

  function findNearestRoutePoint(
    position: Coordinates,
    route: WalkingRoute
  ) {
    let nearestIndex = 0;
    let nearestDistance = Infinity;

    route.coordinates.forEach((point, index) => {
      const distance = calculateDistanceMeters(
        position,
        point
      );

      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestIndex = index;
      }
    });

    return {
      index: nearestIndex,
      distance: nearestDistance,
    };
  }

  function calculateRemainingDistance(
    route: WalkingRoute,
    startIndex: number
  ): number {
    let total = 0;

    for (
      let index = startIndex;
      index < route.coordinates.length - 1;
      index++
    ) {
      total += calculateDistanceMeters(
        route.coordinates[index],
        route.coordinates[index + 1]
      );
    }

    return total;
  }

  function formatDistance(distance: number): string {
    if (distance >= 1000) {
      return `${(distance / 1000).toFixed(2)} km`;
    }

    return `${Math.round(distance)} m`;
  }

// Leaflet + OpenStreetMap. No Google Maps API key required.
function createMapHtml(preferences: MapPreferences) {
  const locationsJson = JSON.stringify(campusLocations)
    .replace(/</g, '\\u003c');
  const preferencesJson = JSON.stringify(preferences)
    .replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport"
    content="width=device-width, initial-scale=1.0, maximum-scale=1.0">
  <link rel="stylesheet"
    href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
  <style>
    html, body, #map {
      height: 100%;
      width: 100%;
      margin: 0;
      padding: 0;
      background: #e7edf2;
    }
    .leaflet-container {
      font-family: Arial, sans-serif;
    }
    .leaflet-div-icon.campus-marker-container,
    .leaflet-div-icon.user-location-container {
      background: transparent;
      border: 0;
    }
    .campus-marker {
      position: relative;
      display: grid;
      width: 34px;
      height: 34px;
      place-items: center;
      transform: scale(1);
      transform-origin: center;
      transition: transform 180ms ease;
    }
    .marker-icon {
      box-sizing: border-box;
      display: flex;
      width: 34px;
      height: 34px;
      align-items: center;
      justify-content: center;
      border-radius: 10px;
      box-shadow: 0 1px 3px rgba(15, 23, 42, 0.16);
      transition: outline 180ms ease, box-shadow 180ms ease;
    }
    .marker-icon svg {
      display: block;
      width: 20px;
      height: 20px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .category-academic .category-icon {
      background: #DBEAFE;
      color: #2563EB;
    }
    .category-office .category-icon {
      background: #FFEDD5;
      color: #EA580C;
    }
    .category-food .category-icon {
      background: #DCFCE7;
      color: #16A34A;
    }
    .category-facility .category-icon {
      background: #F3E8FF;
      color: #9333EA;
    }
    .category-custom .category-icon {
      background: #FCE7F3;
      color: #BE185D;
    }
    .destination-icon {
      display: none;
      background: #2563EB;
      color: #FFFFFF;
    }
    .campus-marker.selected:not(.destination) {
      transform: scale(1.14);
    }
    .campus-marker.selected:not(.destination) .category-icon {
      outline: 2px solid currentColor;
      outline-offset: 2px;
      box-shadow: 0 2px 7px rgba(15, 23, 42, 0.24);
    }
    .campus-marker.destination {
      transform: scale(1.16);
    }
    .campus-marker.destination .category-icon {
      display: none;
    }
    .campus-marker.destination .destination-icon {
      display: flex;
      outline: 2px solid #FFFFFF;
      box-shadow: 0 0 0 3px #2563EB, 0 2px 7px rgba(15, 23, 42, 0.24);
    }
    .marker-label {
      position: absolute;
      z-index: 1;
      bottom: calc(100% + 7px);
      left: 50%;
      display: none;
      max-width: 190px;
      padding: 5px 8px;
      transform: translateX(-50%);
      border: 1px solid rgba(15, 23, 42, 0.1);
      border-radius: 8px;
      background: #FFFFFF;
      color: #172B4D;
      box-shadow: 0 2px 6px rgba(15, 23, 42, 0.16);
      font-size: 11px;
      font-weight: 700;
      line-height: 14px;
      overflow: hidden;
      pointer-events: none;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .campus-marker.selected .marker-label,
    .campus-marker.destination .marker-label {
      display: block;
    }
    .user-walker {
      position: relative;
      width: 42px;
      height: 48px;
    }
    .walker-shadow {
      position: absolute;
      left: 10px;
      bottom: 5px;
      width: 22px;
      height: 8px;
      border-radius: 50%;
      background: rgba(15, 23, 42, 0.28);
      filter: blur(1px);
    }
    .walker-heading {
      position: absolute;
      inset: 0;
      transform-origin: 50% 80%;
      transition: transform 280ms ease-out;
      will-change: transform;
    }
    .walker-character {
      position: absolute;
      inset: 1px 3px 4px;
      display: grid;
      place-items: center;
      transform-origin: 50% 90%;
      animation: walker-idle 2.2s ease-in-out infinite;
    }
    .walker-svg {
      width: 36px;
      height: 44px;
      overflow: visible;
      filter: drop-shadow(0 1px 1px rgba(15, 23, 42, 0.3));
    }
    .walker-head {
      fill: #F7CDAA;
      stroke: #FFFFFF;
      stroke-width: 1.5;
    }
    .walker-torso,
    .walker-arm,
    .walker-leg,
    .walker-backpack {
      fill: none;
      stroke-linecap: round;
      stroke-linejoin: round;
      stroke-width: 4.2;
    }
    .walker-torso {
      stroke: #2563EB;
    }
    .walker-arm {
      stroke: #F7CDAA;
      transform-box: fill-box;
      transform-origin: 50% 0;
    }
    .walker-leg {
      stroke: #334155;
      transform-box: fill-box;
      transform-origin: 50% 0;
    }
    .walker-backpack {
      stroke: #F59E0B;
      stroke-width: 3;
    }
    .walker-character.is-moving {
      animation: walker-bob 420ms ease-in-out infinite;
    }
    .walker-character.is-moving .walker-arm-left,
    .walker-character.is-moving .walker-leg-right {
      animation: walker-step-forward 420ms ease-in-out infinite alternate;
    }
    .walker-character.is-moving .walker-arm-right,
    .walker-character.is-moving .walker-leg-left {
      animation: walker-step-back 420ms ease-in-out infinite alternate;
    }
    @keyframes walker-idle {
      0%, 100% { transform: translateY(0); }
      50% { transform: translateY(-1px); }
    }
    @keyframes walker-bob {
      0%, 100% { transform: translateY(0) scaleY(1); }
      50% { transform: translateY(-1.5px) scaleY(1.015); }
    }
    @keyframes walker-step-forward {
      from { transform: rotate(-24deg); }
      to { transform: rotate(24deg); }
    }
    @keyframes walker-step-back {
      from { transform: rotate(24deg); }
      to { transform: rotate(-24deg); }
    }
  </style>
</head>
<body>
<div id="map"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
  ${USER_LOCATION_MARKER_SCRIPT}

  const initialLocations = ${locationsJson};
  let mapPreferences = ${preferencesJson};
  let showCampusMarkers = mapPreferences.showMarkers;
  let showCurrentLocation = mapPreferences.showCurrentLocation;

  const map = L.map('map', {
    zoomControl: false
  }).setView(
    [${CAMPUS_CENTER.latitude}, ${CAMPUS_CENTER.longitude}],
    mapPreferences.defaultZoom
  );

  L.control.zoom({ position: 'bottomleft' }).addTo(map);

  let tileLayer;
  const markers = new Map();
  let userLocationController = null;
  let walkingRouteLayer = null;
  let walkingRouteCasingLayer = null;
  let traveledRouteLayer = null;
  let navigationActive = false;
  let activeNavigationSession = null;
  let followingUser = true;

  userLocationController = createUserLocationMarkerController(L, map, {
    now: () => Date.now(),
    frameNow: () => performance.now(),
    requestFrame: callback => requestAnimationFrame(callback),
    cancelFrame: frame => cancelAnimationFrame(frame),
    maximumAccuracyMeters: 40,
    maximumReadingAgeMs: 15000,
    maximumFutureSkewMs: 5000,
    getActiveSession: () => activeNavigationSession,
    isFollowingUser: () => followingUser,
    isLocationVisible: () => showCurrentLocation || navigationActive,
  });

  function setBaseLayer(type) {
    if (tileLayer) map.removeLayer(tileLayer);

    if (type === 'satellite') {
      tileLayer = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: 'Tiles &copy; Esri',
          maxZoom: 19
        }
      );
    } else {
      tileLayer = L.tileLayer(
        'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        {
          attribution: '&copy; OpenStreetMap contributors',
          maxZoom: 19
        }
      );
    }

    tileLayer.addTo(map);
  }

  setBaseLayer(mapPreferences.mapType);

  function sendMessage(data) {
    window.ReactNativeWebView.postMessage(JSON.stringify(data));
  }

  const categoryMarkerIcons = {
    academic: {
      className: 'academic',
      svg: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 9 9-5 9 5"/><path d="M4 10h16"/><path d="M6 10v8M10 10v8M14 10v8M18 10v8"/><path d="M4 20h16"/></svg>'
    },
    office: {
      className: 'office',
      svg: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="18" height="14" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M3 12h18"/><path d="M10 12v2h4v-2"/></svg>'
    },
    food: {
      className: 'food',
      svg: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3v7"/><path d="M4 3v3a3 3 0 0 0 6 0V3"/><path d="M7 9v12"/><path d="M17 3v18"/><path d="M17 3c-2.5 2-3 5-3 8h3"/></svg>'
    },
    facility: {
      className: 'facility',
      svg: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 21v-4h6v4"/><path d="M8 7h1M15 7h1M8 11h1M15 11h1"/></svg>'
    }
  };
  const customMarkerIcons = {
    home: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7"/><path d="M5 9v12h14V9"/><path d="M9 21v-7h6v7"/></svg>',
    briefcase: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="18" height="14" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M3 12h18M10 12v2h4v-2"/></svg>',
    beer: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h12v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z"/><path d="M17 10h2a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><path d="M5 5c0-2 2-2 2 0s2 2 2 0 2-2 2 0 2 2 2 0 2-2 2 0"/></svg>',
    bakery: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 13a8 8 0 0 1 16 0v7H4z"/><path d="M4 13h16M8 9v2M12 7v3M16 9v2"/></svg>',
    help: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.6 9a2.5 2.5 0 1 1 4.7 1.2c-.8 1.1-2.3 1.4-2.3 3"/><path d="M12 17h.01"/></svg>',
    'home-heart': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7"/><path d="M5 9v12h14V9"/><path d="M12 17s-3-1.8-3-3.5a1.7 1.7 0 0 1 3-1.1 1.7 1.7 0 0 1 3 1.1C15 15.2 12 17 12 17z"/></svg>',
    coffee: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h14v8a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z"/><path d="M18 11h1a2 2 0 0 1 0 4h-1M8 3c-1 1 1 1 0 3M13 3c-1 1 1 1 0 3"/></svg>'
  };
  const destinationMarkerSvg =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V5"/><path d="M5 5h14l-2 4 2 4H5"/></svg>';

  function createCampusMarkerIcon(place) {
    const category = String(place.category || '').toLowerCase();
    // Custom places use their own glyph instead of inheriting a campus category icon.
    const icon = place.markerIcon
      ? {
          className: 'custom',
          svg: customMarkerIcons[place.markerIcon] ||
            categoryMarkerIcons.facility.svg
        }
      : categoryMarkerIcons[category] || categoryMarkerIcons.facility;

    return L.divIcon({
      className: 'campus-marker-container',
      html: '<div class="campus-marker category-' + icon.className + '">' +
        '<span class="marker-icon category-icon">' + icon.svg + '</span>' +
        '<span class="marker-icon destination-icon">' + destinationMarkerSvg + '</span>' +
        '<span class="marker-label"></span>' +
        '</div>',
      iconSize: [36, 36],
      iconAnchor: [18, 18],
      popupAnchor: [0, -20]
    });
  }

  function updateCampusMarkerVisual(marker) {
    const iconElement = marker.getElement();
    const markerElement = iconElement &&
      iconElement.querySelector('.campus-marker');

    if (!markerElement) return;

    markerElement.classList.toggle('selected', marker._campusSelected);
    markerElement.classList.toggle('destination', marker._campusDestination);
    markerElement.querySelector('.marker-label').textContent =
      marker._campusPlace.name;
    marker.setZIndexOffset(
      marker._campusSelected || marker._campusDestination ? 1000 : 0
    );
  }

  function setCampusData(locations, selectedId, destinationId) {
    const visibleIds = new Set();
    const selectedKey = selectedId == null ? null : String(selectedId);
    const destinationKey = destinationId == null ? null : String(destinationId);

    locations.forEach(place => {
      const id = String(place.id);
      visibleIds.add(id);

      let marker = markers.get(id);
      if (!marker) {
        marker = L.marker(
          [place.latitude, place.longitude],
          { icon: createCampusMarkerIcon(place) }
        );
        marker.bindPopup(
          '<b>' + escapeHtml(place.name) + '</b><br>' +
          escapeHtml(place.category)
        );
        marker.on('click', () => {
          // A single map tap cannot distinguish markers at exactly the same point.
          const overlappingIds = [];
          const clickedPosition = marker.getLatLng();
          markers.forEach((candidate, candidateId) => {
            const candidatePosition = candidate.getLatLng();
            if (
              Math.abs(candidatePosition.lat - clickedPosition.lat) < 0.00000001 &&
              Math.abs(candidatePosition.lng - clickedPosition.lng) < 0.00000001
            ) {
              overlappingIds.push(candidateId);
            }
          });
          if (overlappingIds.length > 1) {
            sendMessage({ type: 'overlappingMarkers', ids: overlappingIds });
          } else {
            sendMessage({ type: 'marker', id: id });
          }
        });
        markers.set(id, marker);
        marker._campusCategory = place.category;
      } else {
        marker.setLatLng([place.latitude, place.longitude]);
        marker.setPopupContent(
          '<b>' + escapeHtml(place.name) + '</b><br>' +
          escapeHtml(place.category)
        );

        if (marker._campusCategory !== place.category) {
          marker.setIcon(createCampusMarkerIcon(place));
          marker._campusCategory = place.category;
        }
      }

      marker._campusPlace = place;
      marker._campusSelected = id === selectedKey;
      marker._campusDestination = id === destinationKey;

      if (showCampusMarkers || marker._campusDestination) {
        marker.addTo(map);
        updateCampusMarkerVisual(marker);
      } else {
        map.removeLayer(marker);
      }
    });

    markers.forEach((marker, id) => {
      if (visibleIds.has(id) || marker._campusDestination) return;

      marker.closePopup();
      marker.off();
      map.removeLayer(marker);
      markers.delete(id);
    });
  }

  function setMapPreferences(preferences) {
    mapPreferences = preferences;
    showCampusMarkers = preferences.showMarkers;
    showCurrentLocation = preferences.showCurrentLocation;

    setBaseLayer(preferences.mapType);
    markers.forEach(marker => {
      if (showCampusMarkers || marker._campusDestination) {
        marker.addTo(map);
        updateCampusMarkerVisual(marker);
      } else {
        map.removeLayer(marker);
      }
    });

    userLocationController?.setVisible(false);

    map.setZoom(preferences.defaultZoom);
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[char]);
  }

  function focusLocation(lat, lng, zoom) {
    map.flyTo([lat, lng], zoom || 19, { duration: 0.5 });
  }

  function showUserLocation(lat, lng, accuracyMeters, timestampMs) {
    updateUserLocation(
      lat,
      lng,
      false,
      navigationActive ? activeNavigationSession : null,
      accuracyMeters || 5,
      timestampMs || Date.now(),
      null,
      false,
      true
    );
    if (showCurrentLocation && !navigationActive) focusLocation(lat, lng, 18);
  }

  function updateUserLocation(
    lat,
    lng,
    follow,
    sessionId,
    accuracyMeters,
    timestampMs,
    headingDegrees,
    moving,
    forceVisible
  ) {
    return userLocationController.update(
      lat,
      lng,
      follow,
      sessionId,
      accuracyMeters,
      timestampMs,
      forceVisible,
      headingDegrees,
      moving
    );
  }

  function drawWalkingRoute(coordinates, fit) {
    if (!coordinates || coordinates.length < 2) {
      clearWalkingRoute();
      return;
    }

    const points = coordinates.map(point => [
      point.latitude,
      point.longitude
    ]);

    if (walkingRouteCasingLayer) {
      walkingRouteCasingLayer.setLatLngs(points);
    } else {
      walkingRouteCasingLayer = L.polyline(points, {
        color: '#FFFFFF',
        weight: 11,
        opacity: 0.95,
        lineCap: 'round',
        lineJoin: 'round'
      }).addTo(map);
    }

    if (walkingRouteLayer) {
      walkingRouteLayer.setLatLngs(points);
    } else {
      walkingRouteLayer = L.polyline(points, {
        color: '#1A73E8',
        weight: 7,
        opacity: 0.9,
        lineCap: 'round',
        lineJoin: 'round'
      }).addTo(map);
    }

    if (fit) {
      map.fitBounds(walkingRouteLayer.getBounds(), {
        padding: [45, 45],
        maxZoom: 19
      });
    }
  }

  function setNavigationActive(active, sessionId) {
    navigationActive = active;
    activeNavigationSession = active ? sessionId : null;
    if (active) {
      userLocationController?.ensureVisible();
    } else {
      userLocationController?.setCharacterMotion(false, null);
      userLocationController?.setVisible(false);
    }
  }

  function setFollowingUser(active) {
    followingUser = active;
  }

  function recenterUser() {
    const position = userLocationController?.getPosition();
    if (!position) return false;
    followingUser = true;
    map.stop();
    map.panTo([position.latitude, position.longitude], {
      animate: true,
      duration: 0.35
    });
    sendMessage({ type: 'followResumed' });
    return true;
  }

  function clearWalkingRoute() {
    if (walkingRouteCasingLayer) {
      map.removeLayer(walkingRouteCasingLayer);
      walkingRouteCasingLayer = null;
    }
    if (walkingRouteLayer) {
      map.removeLayer(walkingRouteLayer);
      walkingRouteLayer = null;
    }
    if (traveledRouteLayer) {
      map.removeLayer(traveledRouteLayer);
      traveledRouteLayer = null;
    }
  }

  function updateRouteProgress(traveledCoordinates) {
    if (!walkingRouteLayer) return;

    if (!traveledCoordinates || traveledCoordinates.length < 2) {
      if (traveledRouteLayer) {
        map.removeLayer(traveledRouteLayer);
        traveledRouteLayer = null;
      }
      return;
    }

    const points = traveledCoordinates.map(point => [
      point.latitude,
      point.longitude
    ]);

    if (traveledRouteLayer) {
      traveledRouteLayer.setLatLngs(points);
    } else {
      traveledRouteLayer = L.polyline(points, {
        color: '#9AA3AF',
        weight: 7,
        opacity: 0.85,
        lineCap: 'round',
        lineJoin: 'round'
      }).addTo(map);
    }
  }

  map.on('click', () => {
    sendMessage({ type: 'mapPress' });
  });
  map.on('dragstart', () => {
    if (!navigationActive || !followingUser) return;
    followingUser = false;
    map.stop();
    sendMessage({ type: 'followPaused' });
  });

  window.setCampusData = setCampusData;
  window.focusLocation = focusLocation;
  window.showUserLocation = showUserLocation;
  window.setMapPreferences = setMapPreferences;
  window.updateUserLocation = updateUserLocation;
  window.drawWalkingRoute = drawWalkingRoute;
  window.clearWalkingRoute = clearWalkingRoute;
  window.setNavigationActive = setNavigationActive;
  window.setFollowingUser = setFollowingUser;
  window.recenterUser = recenterUser;
  window.updateRouteProgress = updateRouteProgress;

  setCampusData(initialLocations, null, null);
</script>
</body>
</html>`;
}

export default function CampusMapScreen() {
  const { locationId } = useLocalSearchParams<{
    locationId?: string;
  }>();
  const {
    colors,
    mapPreferences,
    t,
    updateMapPreferences,
  } = useSettings();
  const mapRef = useRef<WebView<unknown>>(null);


  const [mapReady, setMapReady] = useState(false);
  const [mapLoadId, setMapLoadId] = useState(0);
  const [query, setQuery] = useState('');
  const [selected, setSelected] =
    useState<(typeof campusLocations)[number] | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [category, setCategory] = useState('All');
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [currentProfile, setCurrentProfile] = useState<LocalProfile | null>(null);
  const [savedLoaded, setSavedLoaded] = useState(false);
  const [walkingRoute, setWalkingRoute] =
    useState<WalkingRoute | null>(null);
  const [activeDestination, setActiveDestination] =
    useState<(typeof campusLocations)[number] | null>(null);
  const [navigationStatus, setNavigationStatus] =
    useState<'IDLE' | 'ROUTE_PREVIEW' | 'NAVIGATING' | 'ARRIVED' | 'ENDING'>('IDLE');
  const [gpsStatus, setGpsStatus] =
    useState<'Acquiring GPS' | 'GPS Ready' | 'Weak GPS Signal' | 'GPS Signal Lost' | 'Recalculating Route' | 'Offline' | 'Destination Reached'>('Acquiring GPS');
  const [arrivalVisible, setArrivalVisible] = useState(false);

  const [routeLoading, setRouteLoading] = useState(false);
  const [isNavigating, setIsNavigating] = useState(false);
  const [isRerouting, setIsRerouting] = useState(false);
  const [manualRecalculating, setManualRecalculating] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [followPaused, setFollowPaused] = useState(false);

  const [activeStepIndex, setActiveStepIndex] = useState(0);

  const [remainingDistance, setRemainingDistance] = useState(0);

  const [offRoute, setOffRoute] = useState(false);

  // Three-position draggable bottom sheet.
  const [sheetLevel, setSheetLevel] = useState(0);
  const sheetExpanded = sheetLevel > 0;
  const displayedPlace =
    isNavigating || arrivalVisible
      ? activeDestination ?? selected
      : selected;
  const screenHeight = Dimensions.get('window').height;

  const sheetSnapPoints = useMemo(
    () => {
      const peekHeight = Math.min(340, Math.round(screenHeight * 0.44));
      const middleHeight = Math.max(
        peekHeight + 56,
        Math.round(screenHeight * 0.48)
      );
      const expandedHeight = Math.max(
        middleHeight + 56,
        Math.round(screenHeight * 0.78)
      );

      return [peekHeight, middleHeight, expandedHeight];
    },
    [screenHeight]
  );

  const [sheetHeight] = useState(
    () => new Animated.Value(sheetSnapPoints[0])
  );
  const sheetHeightRef = useRef(sheetSnapPoints[0]);
  const sheetStartHeightRef = useRef(sheetSnapPoints[0]);

  useEffect(() => {
    const listenerId = sheetHeight.addListener(({ value }) => {
      sheetHeightRef.current = value;
    });

    return () => {
      sheetHeight.removeListener(listenerId);
    };
  }, [sheetHeight]);

  const snapSheet = useCallback(
    (level: number) => {
      const safeLevel = Math.max(0, Math.min(2, level));
      const targetHeight = sheetSnapPoints[safeLevel];

      setSheetLevel(safeLevel);

      Animated.spring(sheetHeight, {
        toValue: targetHeight,
        useNativeDriver: false,
        damping: 26,
        stiffness: 220,
        mass: 0.8,
      }).start();
    },
    [sheetHeight, sheetSnapPoints]
  );

  // Keep compatibility with the existing calls throughout map.tsx.
  const setSheetExpanded = useCallback(
    (expanded: boolean) => {
      snapSheet(expanded ? 2 : 0);
    },
    [snapSheet]
  );

  const categories = useMemo(
    () => [
      'All',
      ...Array.from(new Set(campusLocations.map(place => place.category))).sort(),
    ],
    []
  );

  const sheetPanResponder = useMemo(
    () =>
      // PanResponder reads these refs only from gesture callbacks, not during render.
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_event, gestureState) =>
          Math.abs(gestureState.dy) > 5,
        onPanResponderGrant: () => {
          sheetStartHeightRef.current = sheetHeightRef.current;
        },
        onPanResponderMove: (_event, gestureState) => {
          const nextHeight = Math.max(
            sheetSnapPoints[0],
            Math.min(
              sheetSnapPoints[2],
              sheetStartHeightRef.current - gestureState.dy
            )
          );

          sheetHeight.setValue(nextHeight);
        },
        onPanResponderRelease: (_event, gestureState) => {
          const projectedHeight =
            sheetHeightRef.current - gestureState.vy * 160;

          let closestLevel = 0;
          let closestDifference = Infinity;

          sheetSnapPoints.forEach((point, index) => {
            const difference = Math.abs(point - projectedHeight);

            if (difference < closestDifference) {
              closestDifference = difference;
              closestLevel = index;
            }
          });

          snapSheet(closestLevel);
        },
        onPanResponderTerminate: () => {
          snapSheet(sheetLevel);
        },
      }),
    [sheetHeight, sheetSnapPoints, snapSheet, sheetLevel]
  );

  const locationSubscription =
    useRef<Location.LocationSubscription | null>(null);

  const lastHandledLocationId = useRef<string | null>(null);
  const activeStepRef = useRef(0);

  const walkingRouteRef = useRef<WalkingRoute | null>(walkingRoute);
  const selectedRef = useRef<typeof selected>(selected);
  const activeDestinationRef =
    useRef<(typeof campusLocations)[number] | null>(activeDestination);
  const navigationSessionRef = useRef(0);
  const routeRequestRevisionRef = useRef(new RouteRequestRevision());
  const lastKnownGpsRef = useRef<{
    latitude: number;
    longitude: number;
    accuracyMeters: number;
    timestampMs: number;
    headingDegrees: number | null;
    moving: boolean;
  } | null>(null);
  const lastRestoredLocationMapLoadIdRef = useRef(-1);
  const lastCharacterGpsRef = useRef<{
    latitude: number;
    longitude: number;
    timestampMs: number;
  } | null>(null);
  const movingStateRef = useRef(false);
  const movingReadingsRef = useRef(0);
  const stationaryReadingsRef = useRef(0);
  const characterHeadingRef = useRef<number | null>(null);

  const offRouteCountRef = useRef(0);
  const rerouteInProgressRef = useRef(false);
  const lastRerouteAtRef = useRef(0);

  const [mapHtml] = useState(() => createMapHtml(mapPreferences));

  // Shared navigation exit used by End Navigation, arrival, and GPS failures.
  function finishNavigation() {
    navigationSessionRef.current += 1;
    locationSubscription.current?.remove();
    locationSubscription.current = null;

    setIsNavigating(false);
    setFollowPaused(false);
    setFocusMode(false);
    setOffRoute(false);
    setIsRerouting(false);
    setNavigationStatus('IDLE');
    setGpsStatus('Acquiring GPS');
    setActiveDestination(null);
    activeDestinationRef.current = null;
    setSelected(null);
    setWalkingRoute(null);
    walkingRouteRef.current = null;
    routeRequestRevisionRef.current.invalidate();

    offRouteCountRef.current = 0;
    rerouteInProgressRef.current = false;

    Speech.stop();
  }

  function stopNavigation() {
    setNavigationStatus('ENDING');
    Alert.alert(
      'End navigation?',
      'Your active walking route and navigation guidance will be stopped.',
      [
        { text: 'Continue Navigation', style: 'cancel', onPress: () => setNavigationStatus('NAVIGATING') },
        { text: 'End Navigation', style: 'destructive', onPress: finishNavigation },
      ]
    );
  }

  function finishArrival() {
    setArrivalVisible(false);
    finishNavigation();
  }

  const rerouteFromCurrentLocation = useCallback(
    async (currentPosition: Coordinates) => {
      if (rerouteInProgressRef.current) return;

      const now = Date.now();

      if (now - lastRerouteAtRef.current < 15000) {
        return;
      }

      const destinationPlace = activeDestinationRef.current;
      if (!destinationPlace) return;

      const session = navigationSessionRef.current;

      rerouteInProgressRef.current = true;
      lastRerouteAtRef.current = now;
      setIsRerouting(true);

      try {
        Speech.stop();

        Speech.speak(
          'You are off route. Recalculating your walking route.',
          { language: 'en-US', rate: 0.95 }
        );

        const destination: Coordinates = {
          latitude: destinationPlace.latitude,
          longitude: destinationPlace.longitude,
        };

        const requestRevision =
          routeRequestRevisionRef.current.begin();
        const newRoute = await getWalkingRoute(
          currentPosition,
          destination
        );

        if (
          session !== navigationSessionRef.current ||
          !routeRequestRevisionRef.current.isCurrent(requestRevision)
        ) {
          return;
        }

        walkingRouteRef.current = newRoute;
        setWalkingRoute(newRoute);

        activeStepRef.current = 0;
        setActiveStepIndex(0);
        setRemainingDistance(newRoute.distance);

        offRouteCountRef.current = 0;
        setOffRoute(false);
        setGpsStatus('GPS Ready');

        const firstInstruction =
          newRoute.steps[0]?.instruction ??
          'Follow the new blue route.';

        Speech.stop().then(() => {
          Speech.speak(
            `A new route is ready. ${firstInstruction}`,
            {
              language: 'en-US',
              rate: 0.95,
              pitch: 1.0,
            }
          );
        });
      } catch (error) {
        console.error('Automatic rerouting failed:', error);
        setGpsStatus('Offline');

        Speech.stop().then(() => {
          Speech.speak(
            'I could not calculate a new route. Please try again.',
            { language: 'en-US' }
          );
        });
      } finally {
        rerouteInProgressRef.current = false;
        setIsRerouting(false);
      }
    },
    []
  );

  // Manual route recalculation from the user's current GPS location.
  async function recalculateRoute() {
    if (
      !isNavigating ||
      !activeDestinationRef.current ||
      rerouteInProgressRef.current ||
      manualRecalculating
    ) {
      return;
    }

    const session = navigationSessionRef.current;
    setManualRecalculating(true);
    setIsRerouting(true);
    rerouteInProgressRef.current = true;

    try {
      const permission =
        await Location.requestForegroundPermissionsAsync();

      if (!permission.granted) {
        Alert.alert(
          'Location permission required',
          'Allow location access to recalculate your route.'
        );
        return;
      }

      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });

      if (session !== navigationSessionRef.current) return;

      const currentPosition: Coordinates = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      };

      const destinationPlace = activeDestinationRef.current;

      const requestRevision =
        routeRequestRevisionRef.current.begin();
      const newRoute = await getWalkingRoute(currentPosition, {
        latitude: destinationPlace.latitude,
        longitude: destinationPlace.longitude,
      });

      if (
        session !== navigationSessionRef.current ||
        !routeRequestRevisionRef.current.isCurrent(requestRevision)
      ) {
        return;
      }

      walkingRouteRef.current = newRoute;
      setWalkingRoute(newRoute);

      activeStepRef.current = 0;
      setActiveStepIndex(0);
      setRemainingDistance(newRoute.distance);
      setOffRoute(false);
      setGpsStatus('GPS Ready');
      offRouteCountRef.current = 0;
      lastRerouteAtRef.current = Date.now();

      Speech.stop().then(() => {
        Speech.speak('Route recalculated.', {
          language: 'en-US',
          rate: 0.95,
        });
      });
    } catch (error) {
      console.error('Manual recalculation failed:', error);
      Alert.alert(
        'Could not recalculate route',
        error instanceof Error ? error.message : 'Please try again.'
      );
    } finally {
      rerouteInProgressRef.current = false;
      setManualRecalculating(false);
      setIsRerouting(false);
    }
  }

  useEffect(() => {
    walkingRouteRef.current = walkingRoute;
  }, [walkingRoute]);

  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);

  useEffect(() => {
    activeDestinationRef.current = activeDestination;
  }, [activeDestination]);

  useEffect(() => {
    if (
      !isNavigating ||
      !walkingRouteRef.current ||
      !selectedRef.current
    ) {
      return;
    }

    const session = navigationSessionRef.current;

    let cancelled = false;

    async function startGpsTracking() {
      const permission =
        await Location.requestForegroundPermissionsAsync();

      if (!permission.granted) {
        Alert.alert(
          'Location permission required',
          'GPS permission is needed for walking navigation.'
        );
        setGpsStatus('GPS Signal Lost');
        return;
      }

      const subscription = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.High,
          timeInterval: 1500,
          distanceInterval: 3,
        },
        position => {
          if (cancelled || session !== navigationSessionRef.current) {
            return;
          }

          const route = walkingRouteRef.current;
          const destinationPlace = activeDestinationRef.current;

          if (!route || !destinationPlace) {
            return;
          }

          const currentPosition: Coordinates = {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          };

          // Ignore inaccurate GPS readings for navigation decisions.
          const gpsAccuracy = position.coords.accuracy ?? 999;

          if (
            !Number.isFinite(gpsAccuracy) ||
            gpsAccuracy <= 0 ||
            gpsAccuracy > 40 ||
            !Number.isFinite(position.timestamp)
          ) {
            setGpsStatus('Weak GPS Signal');
            return;
          }
          setGpsStatus('GPS Ready');

          const timestampMs = position.timestamp;
          const previousGps = lastCharacterGpsRef.current;
          const elapsedSeconds = previousGps
            ? (timestampMs - previousGps.timestampMs) / 1000
            : 0;
          const displacement = previousGps
            ? calculateDistanceMeters(previousGps, currentPosition)
            : 0;
          const speed = position.coords.speed;
          let movementReading: boolean | null = null;
          if (Number.isFinite(speed) && speed !== null && speed >= 0) {
            if (speed >= 0.8) movementReading = true;
            else if (speed <= 0.3) movementReading = false;
          } else if (
            previousGps &&
            elapsedSeconds > 0.3 &&
            elapsedSeconds < 15
          ) {
            const estimatedSpeed = displacement / elapsedSeconds;
            if (displacement >= 2.5 && estimatedSpeed >= 0.8) {
              movementReading = true;
            } else if (estimatedSpeed <= 0.25) {
              movementReading = false;
            }
          }

          if (movementReading === true) {
            movingReadingsRef.current += 1;
            stationaryReadingsRef.current = 0;
            if (movingReadingsRef.current >= 2) {
              movingStateRef.current = true;
            }
          } else if (movementReading === false) {
            stationaryReadingsRef.current += 1;
            movingReadingsRef.current = 0;
            if (stationaryReadingsRef.current >= 3) {
              movingStateRef.current = false;
            }
          }

          const sensorHeading = position.coords.heading;
          const headingIsReliable =
            gpsAccuracy <= 25 &&
            Number.isFinite(sensorHeading) &&
            sensorHeading !== null &&
            sensorHeading >= 0 &&
            (typeof speed === 'number' && Number.isFinite(speed)
              ? speed >= 0.8
              : displacement >= 2.5);
          const derivedHeadingIsReliable =
            gpsAccuracy <= 25 &&
            previousGps !== null &&
            displacement >= 2.5 &&
            elapsedSeconds > 0.3 &&
            elapsedSeconds < 15 &&
            displacement / elapsedSeconds >= 0.8;
          if (headingIsReliable) {
            characterHeadingRef.current = smoothBearing(
              characterHeadingRef.current,
              sensorHeading
            );
          } else if (derivedHeadingIsReliable && previousGps) {
            characterHeadingRef.current = smoothBearing(
              characterHeadingRef.current,
              calculateBearingDegrees(previousGps, currentPosition)
            );
          }

          const characterReading = {
            ...currentPosition,
            accuracyMeters: gpsAccuracy,
            timestampMs,
            headingDegrees: characterHeadingRef.current,
            moving: movingStateRef.current,
          };
          lastKnownGpsRef.current = characterReading;
          lastCharacterGpsRef.current = {
            ...currentPosition,
            timestampMs,
          };

          mapRef.current?.injectJavaScript(
            `window.updateUserLocation(
              ${currentPosition.latitude},
              ${currentPosition.longitude},
              true,
              ${session},
              ${gpsAccuracy},
              ${timestampMs},
              ${characterReading.headingDegrees ?? 'null'},
              ${characterReading.moving},
              true
            ); true;`
          );

          // Find the closest point on the current route.
          const nearest = findNearestRoutePoint(
            currentPosition,
            route
          );

          // Update remaining distance.
          const remaining = calculateRemainingDistance(
            route,
            nearest.index
          );

          setRemainingDistance(remaining);

          const traveled = route.coordinates
            .slice(0, nearest.index + 1)
            .concat(currentPosition);

          mapRef.current?.injectJavaScript(
            `window.updateRouteProgress(${JSON.stringify(traveled)}); true;`
          );

          // Check if the user has reached the destination.
          const destination: Coordinates = {
            latitude: destinationPlace.latitude,
            longitude: destinationPlace.longitude,
          };

          const destinationDistance = calculateDistanceMeters(
            currentPosition,
            destination
          );

          if (destinationDistance <= 15) {
            setArrivalVisible(true);
            setNavigationStatus('ARRIVED');
            setGpsStatus('Destination Reached');
            setIsNavigating(false);
            setOffRoute(false);
            setIsRerouting(false);
            locationSubscription.current?.remove();
            locationSubscription.current = null;
            routeRequestRevisionRef.current.invalidate();

            Speech.stop().then(() => {
              Speech.speak(
                `You have arrived at ${destinationPlace.name}.`,
                { language: 'en-US' }
              );
            });

            return;
          }

          // Use GPS accuracy to adjust the off-route threshold.
          const offRouteThreshold = Math.max(
            35,
            gpsAccuracy * 1.5
          );

          // Count consecutive off-route readings.
          if (nearest.distance > offRouteThreshold) {
            offRouteCountRef.current += 1;
          } else {
            offRouteCountRef.current = 0;
            setOffRoute(false);
          }

          // Three consecutive readings trigger automatic rerouting.
          if (offRouteCountRef.current >= 3) {
            setOffRoute(true);
            setGpsStatus('Recalculating Route');
            void rerouteFromCurrentLocation(currentPosition);
            return;
          }

          let nextStepIndex = activeStepRef.current;

          while (nextStepIndex < route.steps.length - 1) {
            const currentStep = route.steps[nextStepIndex];
            const stepEndIndex = currentStep.wayPoints[1];

            if (
              stepEndIndex > 0 &&
              nearest.index >= stepEndIndex - 2
            ) {
              nextStepIndex++;
            } else {
              break;
            }
          }

          if (nextStepIndex !== activeStepRef.current) {
            activeStepRef.current = nextStepIndex;
            setActiveStepIndex(nextStepIndex);

            const nextInstruction =
              route.steps[nextStepIndex]?.instruction;

            if (nextInstruction) {
              Speech.stop().then(() => {
                Speech.speak(nextInstruction, {
                  language: 'en-US',
                  rate: 0.95,
                  pitch: 1.0,
                });
              });
            }
          }
        }
      );

      if (cancelled) {
        subscription.remove();
        return;
      }

      locationSubscription.current = subscription;
    }

    startGpsTracking().catch(error => {
      console.error('GPS tracking error:', error);
      setGpsStatus('GPS Signal Lost');

      Alert.alert(
        'Navigation error',
        'GPS is unavailable. Your route is still saved; restore location access to continue live guidance.'
      );
    });

    return () => {
      cancelled = true;

      locationSubscription.current?.remove();
      locationSubscription.current = null;
    };
  }, [isNavigating, rerouteFromCurrentLocation]);

  useFocusEffect(
    useCallback(() => {
      let active = true;

      async function refreshMapData() {
        try {
          const [profile, savedIds] = await Promise.all([
            getCurrentProfile(),
            getSavedLocationIds(),
          ]);
          if (active) {
            setCurrentProfile(profile);
            setSavedIds(savedIds);
            setSavedLoaded(true);
          }
        } catch (error) {
          console.error('Could not refresh map data:', error);
          if (active) {
            Alert.alert('Error', 'Could not load your profile or saved locations.');
          }
        }
      }

      void refreshMapData();

      return () => {
        active = false;
      };
    }, [])
  );

  const filtered = useMemo(() => {
    return campusLocations.filter(place => {
      const matchesCategory =
        category === 'All' || place.category === category;

      const matchesSearch = place.name
        .toLowerCase()
        .includes(query.trim().toLowerCase());

      return matchesCategory && matchesSearch;
    });
  }, [query, category]);

  const mapLocations = useMemo(() => {
    // Keep an open selection and the protected navigation destination visible
    // even when the current search or category filter excludes them.
    const retainedPlaces = [
      selected,
      (isNavigating || arrivalVisible) ? activeDestination : null,
    ].filter(
      (place): place is (typeof campusLocations)[number] => place !== null
    );
    const retainedIds = new Set(filtered.map(place => String(place.id)));
    const additionalPlaces = retainedPlaces.filter(place => {
      const id = String(place.id);
      if (retainedIds.has(id)) return false;
      retainedIds.add(id);
      return true;
    });

    return [...filtered, ...additionalPlaces];
  }, [filtered, selected, isNavigating, arrivalVisible, activeDestination]);

  // Update markers without reloading the map.
  useEffect(() => {
    if (!mapReady) return;

    const data = JSON.stringify(mapLocations).replace(/</g, '\\u003c');

    const selectedId = JSON.stringify(
      selected ? String(selected.id) : null
    );
    const destinationId = JSON.stringify(
      (isNavigating || arrivalVisible) && activeDestination
        ? String(activeDestination.id)
        : null
    );

    mapRef.current?.injectJavaScript(
      `window.setCampusData(${data}, ${selectedId}, ${destinationId}); true;`
    );
  }, [mapLocations, selected, activeDestination, isNavigating, arrivalVisible, mapReady, mapLoadId]);

  useEffect(() => {
    if (!mapReady) return;

    mapRef.current?.injectJavaScript(
      `window.setMapPreferences(${JSON.stringify(mapPreferences)}); true;`
    );
  }, [mapPreferences, mapReady, mapLoadId]);

  async function toggleMapType() {
    try {
      await updateMapPreferences({
        mapType:
          mapPreferences.mapType === 'standard' ? 'satellite' : 'standard',
      });
    } catch (error) {
      console.error('Could not update map type:', error);
      Alert.alert(
        'Could not change map style',
        error instanceof Error ? error.message : 'Please try again.'
      );
    }
  }

  // Draw or remove the walking route on the Leaflet map.
  useEffect(() => {
    if (!mapReady) return;

    if (!walkingRoute) {
      mapRef.current?.injectJavaScript(
        'window.clearWalkingRoute(); true;'
      );
      return;
    }

    const coordinatesJson = JSON.stringify(
      walkingRoute.coordinates
    ).replace(/</g, '\\u003c');

    mapRef.current?.injectJavaScript(
      `window.drawWalkingRoute(${coordinatesJson}, true); true;`
    );
  }, [walkingRoute, mapReady, mapLoadId]);

  useEffect(() => {
    if (!mapReady) return;

    mapRef.current?.injectJavaScript(
      `window.setNavigationActive(
        ${isNavigating},
        ${isNavigating ? navigationSessionRef.current : 'null'}
      );
      window.setFollowingUser(${isNavigating && !followPaused}); true;`
    );
  }, [isNavigating, followPaused, mapReady, mapLoadId]);

  useEffect(() => {
    if (
      !mapReady ||
      lastRestoredLocationMapLoadIdRef.current === mapLoadId
    ) {
      return;
    }
    lastRestoredLocationMapLoadIdRef.current = mapLoadId;
    const reading = lastKnownGpsRef.current;
    if (!reading) return;

    mapRef.current?.injectJavaScript(
      `window.updateUserLocation(
        ${reading.latitude},
        ${reading.longitude},
        ${isNavigating && !followPaused},
        ${isNavigating ? navigationSessionRef.current : 'null'},
        ${reading.accuracyMeters},
        ${reading.timestampMs},
        ${reading.headingDegrees ?? 'null'},
        ${reading.moving},
        true
      ); true;`
    );
  }, [mapReady, mapLoadId, isNavigating, followPaused]);

  async function toggleSaved(placeId: string | number) {
    if (!savedLoaded) {
      Alert.alert('Please wait', 'Saved locations are still loading.');
      return;
    }

    const id = String(placeId);
    const previous = savedIds;

    const updated = previous.includes(id)
      ? previous.filter(item => item !== id)
      : [...previous, id];

    setSavedIds(updated);

    try {
      await updateSavedLocationIds(updated);
    } catch (error) {
      setSavedIds(previous);
      console.error('Could not save location:', error);
      Alert.alert('Save failed', 'Could not save this location.');
    }
  }

  function focusLocation(place: (typeof campusLocations)[number]) {
    if (shouldClearRouteOnFocus(isNavigating)) {
      setWalkingRoute(null);
      setSelected(place);
    }
    setSheetExpanded(false);
    setQuery('');
    Keyboard.dismiss();

    mapRef.current?.injectJavaScript(
      `window.focusLocation(${place.latitude}, ${place.longitude}, 19); true;`
    );
  }

  useFocusEffect(
    useCallback(() => {
      if (
        !mapReady ||
        typeof locationId !== 'string' ||
        lastHandledLocationId.current === locationId
      ) {
        return;
      }

      const place = campusLocations.find(
        item => String(item.id) === locationId
      );

      if (!place) return;

      lastHandledLocationId.current = locationId;
      if (!isNavigating) {
        setWalkingRoute(null);
        setSelected(place);
      }
      setSheetExpanded(false);
      setQuery('');

      mapRef.current?.injectJavaScript(
        `window.focusLocation(${place.latitude}, ${place.longitude}, 19); true;`
      );
    }, [mapReady, locationId, setSheetExpanded, isNavigating])
  );

  async function locateMe() {
    try {
      const permission =
        await Location.requestForegroundPermissionsAsync();

      if (!permission.granted) {
        Alert.alert(
          'Location permission',
          'Allow location access to find your position.'
        );
        return;
      }

      const position = await Location.getCurrentPositionAsync({});
      const accuracyMeters = position.coords.accuracy ?? 999;
      const timestampMs = position.timestamp || Date.now();
      lastKnownGpsRef.current = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracyMeters,
        timestampMs,
        headingDegrees: null,
        moving: false,
      };
      lastCharacterGpsRef.current = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        timestampMs,
      };

      mapRef.current?.injectJavaScript(
        `window.showUserLocation(
          ${position.coords.latitude},
          ${position.coords.longitude},
          ${accuracyMeters},
          ${timestampMs}
        ); true;`
      );
    } catch (error) {
      console.error('Location error:', error);

      Alert.alert(
        'Location unavailable',
        'Check your device location settings and try again.'
      );
    }
  }

  function resumeGpsFollow() {
    setFollowPaused(false);
    mapRef.current?.injectJavaScript(
      'window.setFollowingUser(true); window.recenterUser(); true;'
    );
  }

  function startNavigation() {
    if (!walkingRoute || !selected) {
      Alert.alert(
        'No walking route',
        'Calculate a walking route first.'
      );
      return;
    }

    activeStepRef.current = 0;
    offRouteCountRef.current = 0;
    rerouteInProgressRef.current = false;
    lastRerouteAtRef.current = 0;

    setActiveStepIndex(0);
    setRemainingDistance(walkingRoute.distance);
    setOffRoute(false);
    setActiveDestination(selected);
    activeDestinationRef.current = selected;
    setNavigationStatus('NAVIGATING');
    setGpsStatus('Acquiring GPS');

    navigationSessionRef.current += 1;
    routeRequestRevisionRef.current.invalidate();
    setIsNavigating(true);
    setFollowPaused(false);
    snapSheet(1);

    mapRef.current?.injectJavaScript(
      `window.setNavigationActive(true, ${navigationSessionRef.current});
       window.setFollowingUser(true);
       window.recenterUser();
       window.updateRouteProgress(null); true;`
    );

    const firstInstruction =
      walkingRoute.steps[0]?.instruction;

    Speech.stop().then(() => {
      Speech.speak(
        `Starting walking navigation to ${selected.name}. ${
          firstInstruction || 'Follow the blue route.'
        }`,
        {
          language: 'en-US',
          rate: 0.95,
          pitch: 1.0,
        }
      );
    });
  }

  async function openDirections() {
    if (!selected || routeLoading) return;

    try {
      setRouteLoading(true);
      const requestRevision =
        routeRequestRevisionRef.current.begin();
      const destinationPlace = selected;

      // Request permission to access the user's location.
      const permission =
        await Location.requestForegroundPermissionsAsync();

      if (!permission.granted) {
        Alert.alert(
          'Location permission required',
          'Allow location access to calculate your walking route.'
        );
        return;
      }

      // Get the user's current GPS position.
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });

      const start = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      };
      const accuracyMeters = position.coords.accuracy ?? 999;
      const timestampMs = position.timestamp || Date.now();
      lastKnownGpsRef.current = {
        ...start,
        accuracyMeters,
        timestampMs,
        headingDegrees: null,
        moving: false,
      };
      lastCharacterGpsRef.current = { ...start, timestampMs };

      // Destination is the selected campus location.
      const destination = {
        latitude: destinationPlace.latitude,
        longitude: destinationPlace.longitude,
      };

      // Show the user's current location on the map.
      mapRef.current?.injectJavaScript(
        `window.showUserLocation(
          ${start.latitude},
          ${start.longitude},
          ${accuracyMeters},
          ${timestampMs}
        ); true;`
      );

      // Request a pedestrian route.
      const route = await getWalkingRoute(
        start,
        destination
      );

      if (!routeRequestRevisionRef.current.isCurrent(requestRevision)) {
        return;
      }

      setWalkingRoute(route);
      setNavigationStatus(isNavigating ? 'NAVIGATING' : 'ROUTE_PREVIEW');

    } catch (error) {
      console.error('Walking route error:', error);

      Alert.alert(
        'Unable to calculate route',
        error instanceof Error
          ? error.message
          : 'Please check your internet connection and try again.'
      );
    } finally {
      setRouteLoading(false);
    }
  }

  function showAllLocations() {
    setDrawerOpen(false);
    if (!isNavigating) {
      setSelected(null);
    }
    setQuery('');
    setCategory('All');
  }

  function handleMapMessage(event: { nativeEvent: { data: string } }) {
    try {
      const message = JSON.parse(event.nativeEvent.data);

      if (message.type === 'followPaused') {
        setFollowPaused(true);
      }

      if (message.type === 'followResumed') {
        setFollowPaused(false);
      }

      if (message.type === 'overlappingMarkers') {
        if (!shouldReplaceSelection(isNavigating) || !Array.isArray(message.ids)) {
          return;
        }
        const overlappingPlaces = campusLocations.filter(place =>
          message.ids.includes(String(place.id))
        );
        if (overlappingPlaces.length > 1) {
          Alert.alert(
            'Choose a location',
            'These places share the same map position.',
            [
              { text: 'Cancel', style: 'cancel' },
              ...overlappingPlaces.map(place => ({
                text: place.name,
                onPress: () => focusLocation(place),
              })),
            ]
          );
        }
        return;
      }

      if (message.type === 'marker') {
        const place = campusLocations.find(
          item => String(item.id) === String(message.id)
        );

        if (place && shouldReplaceSelection(isNavigating)) {
          setWalkingRoute(null);
          setSheetExpanded(false);
          setSelected(place);
        }
      }

      if (message.type === 'mapPress') {
        if (shouldReplaceSelection(isNavigating)) {
          setSelected(null);
        }
      }

      
    } catch (error) {
      console.error('Map message error:', error);
    }
  }

  return (
    <SafeAreaView
      style={[styles.safe, { backgroundColor: colors.background }]}
      edges={['top']}
    >
      <View style={styles.container}>
        <WebView<unknown>
          ref={mapRef}
          source={{ html: mapHtml }}
          style={styles.webMap}
          originWhitelist={['*']}
          javaScriptEnabled
          domStorageEnabled
          onLoadEnd={() => {
            setMapReady(true);
            setMapLoadId(id => id + 1);
          }}
          onMessage={handleMapMessage}
          mixedContentMode="compatibility"
          onError={() => {
            Alert.alert(
              'Map loading error',
              'Check your internet connection and reload the app.'
            );
          }}
        />

        {/* TOP BAR */}
        {!focusMode && (
        <View style={styles.topBar}>
            <Pressable
              style={[
                styles.iconButton,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}
              onPress={() => setDrawerOpen(true)}
              accessibilityRole="button"
              accessibilityLabel="Open menu"
            >
              <Ionicons name="menu" size={24} color={colors.text} />
            </Pressable>

            <View
              style={[
                styles.searchBox,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}
            >
              <Ionicons name="search" size={19} color={colors.secondaryText} />

              <TextInput
                style={[styles.searchInput, { color: colors.text }]}
                placeholder="Search buildings or places"
                placeholderTextColor={colors.secondaryText}
                value={query}
                onChangeText={setQuery}
                returnKeyType="search"
                accessibilityLabel="Search campus locations"
              />

              {query.length > 0 && (
                <Pressable
                  onPress={() => setQuery('')}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Clear search"
                >
                  <Ionicons
                    name="close-circle"
                    size={20}
                    color={colors.secondaryText}
                  />
                </Pressable>
              )}
            </View>
        </View>
        )}

        {!focusMode && query.length === 0 && (
          <View style={styles.categories}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.categoryList}
            >
              {categories.map(item => {
                const isActive = category === item;

                return (
                  <Pressable
                    key={item}
                    style={[
                      styles.chip,
                      isActive
                        ? styles.activeChip
                        : {
                            backgroundColor: colors.card,
                            borderColor: colors.border,
                          },
                    ]}
                    onPress={() => setCategory(item)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isActive }}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        { color: isActive ? '#FFFFFF' : colors.mutedText },
                      ]}
                    >
                      {item}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        )}

        {/* SEARCH RESULTS */}
        {!focusMode && query.length > 0 && (
          <View
            style={[
              styles.results,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <ScrollView keyboardShouldPersistTaps="handled">
              {filtered.map(place => (
                <Pressable
                  key={String(place.id)}
                  style={[
                    styles.resultRow,
                    { borderBottomColor: colors.border },
                  ]}
                  onPress={() => focusLocation(place)}
                >
                  <Ionicons name="location" size={21} color={BLUE} />

                  <View style={{ flex: 1 }}>
                    <Text style={[styles.resultName, { color: colors.text }]}>
                      {place.name}
                    </Text>

                    <Text style={[styles.resultCategory, { color: colors.secondaryText }]}>
                      {place.category}
                    </Text>
                  </View>

                  {savedIds.includes(String(place.id)) && (
                    <Ionicons
                      name="bookmark"
                      size={18}
                      color={BLUE}
                    />
                  )}
                </Pressable>
              ))}

              {filtered.length === 0 && (
                <Text style={[styles.empty, { color: colors.secondaryText }]}>
                  No places match “{query}”.
                </Text>
              )}
            </ScrollView>
          </View>
        )}

        {/* MAP CONTROLS */}
        {!focusMode && query.length === 0 && (
          <View style={styles.mapControls}>
            <Pressable
              style={[
                styles.mapControlButton,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}
              onPress={locateMe}
              accessibilityRole="button"
              accessibilityLabel="Show my location"
            >
              <Ionicons name="locate" size={23} color={BLUE} />
            </Pressable>

            <Pressable
              style={[
                styles.mapControlButton,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}
              onPress={() => void toggleMapType()}
              accessibilityRole="button"
              accessibilityLabel="Change map style"
            >
              <Ionicons
                name="layers-outline"
                size={23}
                color={colors.text}
              />
            </Pressable>
          </View>
        )}

        {isNavigating && followPaused && (
          <View
            style={[
              styles.recenterControl,
              {
                top: focusMode
                  ? Math.round(screenHeight * 0.5)
                  : query.length > 0
                    ? 140
                    : 205,
              },
            ]}
            pointerEvents="box-none"
          >
            <Pressable
              style={[
                styles.recenterButton,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}
              onPress={resumeGpsFollow}
              accessibilityRole="button"
              accessibilityLabel="Resume GPS follow and recenter map"
            >
              <Ionicons name="navigate" size={18} color={BLUE} />
              <Text style={[styles.recenterButtonText, { color: colors.text }]}>
                Recenter
              </Text>
            </Pressable>
          </View>
        )}

        {/* SELECTED LOCATION — compact by default, expandable by dragging the handle */}
        {displayedPlace && !focusMode && (
          <Animated.View
            style={[
              styles.placeCard,
              { backgroundColor: colors.card, borderColor: colors.border },
              { height: sheetHeight },
            ]}
          >
            <View
              style={styles.sheetHandleArea}
              {...sheetPanResponder.panHandlers}
            >
              <View
                style={[styles.handle, { backgroundColor: colors.border }]}
              />
            </View>

            <View style={styles.locationInfo}>
              {displayedPlace.image && (
                <Image
                  source={displayedPlace.image}
                  style={[
                    styles.locationPhoto,
                    sheetLevel === 0 && styles.locationPhotoPeek,
                  ]}
                  resizeMode="cover"
                  accessibilityLabel={`${displayedPlace.name} photo`}
                />
              )}

              <View style={styles.placeHeader}>
                <View
                  style={[styles.placeIcon, { backgroundColor: colors.surface }]}
                >
                  <Ionicons name="location" size={22} color={BLUE} />
                </View>

                <View style={styles.placeTitleContainer}>
                  <Text
                    style={[styles.locationTitle, { color: colors.text }]}
                    numberOfLines={2}
                  >
                    {displayedPlace.name}
                  </Text>
                  <Text
                    style={[styles.locationCategory, { color: BLUE }]}
                    numberOfLines={1}
                  >
                    {displayedPlace.category} · USTP CDO
                  </Text>
                </View>

                {!isNavigating && !arrivalVisible && (
                  <Pressable
                    style={[
                      styles.closePlaceButton,
                      { backgroundColor: colors.surface },
                    ]}
                    onPress={() => {
                      setSelected(null);
                      setWalkingRoute(null);
                      setSheetExpanded(false);
                    }}
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel="Close place and clear walking route"
                  >
                    <Ionicons name="close" size={21} color={colors.secondaryText} />
                  </Pressable>
                )}
              </View>

              {sheetLevel >= 1 && (
                <Text
                  style={[
                    styles.locationDescription,
                    { color: colors.secondaryText },
                  ]}
                >
                  {displayedPlace.description}
                </Text>
              )}
            </View>

            {walkingRoute ? (
              <View
                style={[
                  styles.compactRouteRow,
                  { backgroundColor: colors.surface },
                ]}
              >
                <View style={styles.compactMetric}>
                  <Ionicons name="walk-outline" size={18} color={BLUE} />
                  <Text style={[styles.compactMetricText, { color: colors.text }]}>
                    {isNavigating
                      ? formatDistance(remainingDistance)
                      : formatDistance(walkingRoute.distance)}
                  </Text>
                </View>
                <View
                  style={[
                    styles.metricDivider,
                    { backgroundColor: colors.border },
                  ]}
                />
                <View style={styles.compactMetric}>
                  <Ionicons name="time-outline" size={18} color={BLUE} />
                  <Text style={[styles.compactMetricText, { color: colors.text }]}>
                    {Math.ceil(walkingRoute.duration / 60)} min
                  </Text>
                </View>
                {isNavigating && (
                  <View style={styles.activePill}>
                    <View style={styles.activeDot} />
                    <Text style={styles.activePillText}>LIVE</Text>
                  </View>
                )}
              </View>
            ) : null}

            {isNavigating && walkingRoute && (
              <View style={styles.compactInstruction}>
                <Ionicons name="walk" size={18} color={BLUE} />
                <Text
                  style={[
                    styles.compactInstructionText,
                    { color: colors.text },
                  ]}
                  numberOfLines={2}
                >
                  {walkingRoute.steps[activeStepIndex]?.instruction ??
                    'Continue following the blue route.'}
                </Text>
              </View>
            )}

            <View style={styles.compactActions}>
              {isNavigating ? (
                <>
                  <Pressable
                    style={styles.focusModeButton}
                    onPress={() => setFocusMode(true)}
                    accessibilityRole="button"
                    accessibilityLabel="Enter focus mode"
                  >
                    <Ionicons name="scan" size={18} color="#FFFFFF" />
                    <Text style={styles.focusModeButtonText}>Focus Mode</Text>
                  </Pressable>

                  <Pressable
                    style={styles.expandDirectionsButton}
                    onPress={() => snapSheet(2)}
                    accessibilityRole="button"
                    accessibilityLabel="Expand walking directions"
                  >
                    <Ionicons name="list" size={18} color="#FFFFFF" />
                    <Text style={styles.expandDirectionsButtonText}>
                      Show Directions
                    </Text>
                  </Pressable>

                  <Pressable
                    style={styles.stopNavigationButtonCompact}
                    onPress={stopNavigation}
                  >
                    <Ionicons name="stop-circle" size={18} color="#FFFFFF" />
                    <Text style={styles.stopNavigationText}>End Navigation</Text>
                  </Pressable>
                </>
              ) : (
                <>
                  {walkingRoute ? (
                    <>
                      <Pressable
                        style={styles.startNavigationAction}
                        onPress={startNavigation}
                        accessibilityRole="button"
                        accessibilityLabel="Start walking navigation"
                      >
                        <Ionicons name="play" size={18} color="#FFFFFF" />
                        <Text style={styles.startNavigationActionText}>
                          Start Navigation
                        </Text>
                      </Pressable>
                      <Pressable
                        style={[
                          styles.refreshRouteAction,
                          { backgroundColor: colors.surface },
                        ]}
                        onPress={openDirections}
                        disabled={routeLoading}
                        accessibilityRole="button"
                        accessibilityLabel="Refresh walking route"
                      >
                        <Ionicons
                          name={routeLoading ? 'hourglass-outline' : 'refresh'}
                          size={19}
                          color={BLUE}
                        />
                      </Pressable>
                    </>
                  ) : (
                    <>
                      <Pressable
                        style={styles.directionsButton}
                        onPress={openDirections}
                        disabled={routeLoading}
                      >
                        <Ionicons
                          name={routeLoading ? 'hourglass-outline' : 'navigate'}
                          size={18}
                          color="#FFFFFF"
                        />
                        <Text style={styles.directionsText}>
                          {routeLoading ? 'Finding Route...' : 'Walking Route'}
                        </Text>
                      </Pressable>
                      <Pressable
                        style={[
                          styles.saveButton,
                          { backgroundColor: colors.surface },
                        ]}
                        onPress={() => toggleSaved(displayedPlace.id)}
                      >
                        <Ionicons
                          name={
                            savedIds.includes(String(displayedPlace.id))
                              ? 'bookmark'
                              : 'bookmark-outline'
                          }
                          size={18}
                          color={BLUE}
                        />
                        <Text style={styles.saveText}>
                          {savedIds.includes(String(displayedPlace.id)) ? 'Saved' : 'Save'}
                        </Text>
                      </Pressable>
                    </>
                  )}
                </>
              )}
            </View>

            {sheetExpanded && (
              <ScrollView
                style={styles.expandedSheetContent}
                showsVerticalScrollIndicator={false}
                nestedScrollEnabled
              >
                {walkingRoute && (
                  <View
                    style={[
                      styles.expandedRouteSummary,
                      { backgroundColor: colors.surface },
                    ]}
                  >
                    <View style={styles.routeInfo}>
                      <Ionicons name="walk" size={20} color={BLUE} />
                      <View>
                        <Text style={[styles.routeValue, { color: colors.text }]}>
                          {formatDistance(
                            isNavigating
                              ? remainingDistance
                              : walkingRoute.distance
                          )}
                        </Text>
                        <Text style={[styles.routeLabel, { color: colors.secondaryText }]}>
                          {isNavigating ? 'Remaining distance' : 'Walking distance'}
                        </Text>
                      </View>
                    </View>
                    <View style={styles.routeInfo}>
                      <Ionicons name="time-outline" size={20} color={BLUE} />
                      <View>
                        <Text style={[styles.routeValue, { color: colors.text }]}>
                          {Math.ceil(walkingRoute.duration / 60)} min
                        </Text>
                        <Text style={[styles.routeLabel, { color: colors.secondaryText }]}>
                          Estimated time
                        </Text>
                      </View>
                    </View>
                  </View>
                )}

                {isNavigating && walkingRoute && (
                  <View
                    style={[
                      styles.navigationPanel,
                      { backgroundColor: colors.surface },
                    ]}
                  >
                    <View style={styles.navigationHeader}>
                      <Ionicons name="walk" size={21} color={BLUE} />
                      <Text style={styles.navigationTitle}>
                        WALKING NAVIGATION ACTIVE
                      </Text>
                      <Pressable
                        style={styles.recalculateIcon}
                        onPress={recalculateRoute}
                        disabled={manualRecalculating || isRerouting}
                        accessibilityRole="button"
                        accessibilityLabel="Recalculate route"
                      >
                        <Ionicons
                          name={
                            manualRecalculating
                              ? 'hourglass-outline'
                              : 'refresh'
                          }
                          size={18}
                          color={BLUE}
                        />
                      </Pressable>
                    </View>

                    <Text style={[styles.nextInstruction, { color: colors.text }]}>
                      {walkingRoute.steps[activeStepIndex]?.instruction ??
                        'Continue following the blue route.'}
                    </Text>

                    <View style={styles.navigationDistance}>
                      <Text style={[styles.remainingLabel, { color: colors.secondaryText }]}>
                        Remaining distance
                      </Text>
                      <Text style={[styles.remainingValue, { color: colors.text }]}>
                        {formatDistance(remainingDistance)}
                      </Text>
                    </View>

                    {offRoute && (
                      <View
                        style={[
                          styles.offRouteWarning,
                          { backgroundColor: colors.selected },
                        ]}
                      >
                        <Ionicons name="warning" size={18} color="#D97706" />
                        <Text style={[styles.offRouteText, { color: colors.text }]}>
                          {isRerouting
                            ? 'Recalculating your walking route...'
                            : 'You are away from the walking route. A new route will be calculated.'}
                        </Text>
                      </View>
                    )}
                  </View>
                )}

                {isNavigating && walkingRoute && (
                  <View style={styles.stepsList}>
                    <Text style={[styles.stepsListTitle, { color: colors.text }]}>
                      Walking directions
                    </Text>

                    {walkingRoute.steps.map((step, index) => {
                      const isCurrent = index === activeStepIndex;
                      const isCompleted = index < activeStepIndex;

                      return (
                        <View
                          key={`step-${index}`}
                          style={[
                            styles.stepRow,
                            isCurrent && {
                              backgroundColor: colors.selected,
                            },
                          ]}
                        >
                          <View
                            style={[
                              styles.stepNumber,
                              isCurrent && styles.currentStepNumber,
                              !isCurrent &&
                                !isCompleted && {
                                  backgroundColor: colors.border,
                                },
                              isCompleted && styles.completedStepNumber,
                            ]}
                          >
                            <Ionicons
                              name={
                                isCompleted
                                  ? 'checkmark'
                                  : isCurrent
                                    ? 'navigate'
                                    : 'walk-outline'
                              }
                              size={16}
                              color={
                                isCurrent || isCompleted
                                  ? '#FFFFFF'
                                  : colors.secondaryText
                              }
                            />
                          </View>

                          <Text
                            style={[
                              styles.stepInstruction,
                              { color: colors.secondaryText },
                              isCurrent && styles.currentStepInstruction,
                              isCurrent && { color: colors.text },
                              isCompleted && { color: colors.secondaryText },
                            ]}
                          >
                            {step.instruction}
                          </Text>

                          {isCurrent && (
                            <View style={styles.stepNowBadge}>
                              <Text style={styles.stepNowText}>NOW</Text>
                            </View>
                          )}
                        </View>
                      );
                    })}
                  </View>
                )}

                {!isNavigating && (
                  <View style={styles.expandedSecondaryActions}>
                    <Pressable
                      style={[
                        styles.expandedSaveButton,
                        { backgroundColor: colors.surface },
                      ]}
                      onPress={() => toggleSaved(displayedPlace.id)}
                    >
                      <Ionicons
                        name={
                          savedIds.includes(String(displayedPlace.id))
                            ? 'bookmark'
                            : 'bookmark-outline'
                        }
                        size={18}
                        color={BLUE}
                      />
                      <Text style={styles.saveText}>
                        {savedIds.includes(String(displayedPlace.id))
                          ? 'Saved'
                          : 'Save location'}
                      </Text>
                    </Pressable>

                    {walkingRoute && (
                      <Pressable
                        style={[
                          styles.clearRouteButton,
                          { backgroundColor: colors.surface },
                        ]}
                        onPress={() => setWalkingRoute(null)}
                      >
                        <Ionicons
                          name="close-circle-outline"
                          size={18}
                          color={colors.secondaryText}
                        />
                        <Text
                          style={[
                            styles.clearRouteText,
                            { color: colors.secondaryText },
                          ]}
                        >
                          Clear route
                        </Text>
                      </Pressable>
                    )}
                  </View>
                )}

                {isNavigating && offRoute && (
                  <Text
                    style={[
                      styles.expandedHint,
                      { color: colors.secondaryText },
                    ]}
                  >
                    Keep the app open while walking so GPS guidance can continue.
                  </Text>
                )}
              </ScrollView>
            )}
          </Animated.View>
        )}

        {!displayedPlace && !focusMode && (
          <View
            style={[
              styles.placeCard,
              styles.emptyPlaceCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <View
              style={[styles.handle, { backgroundColor: colors.border }]}
            />
            <Text
              style={[
                styles.emptyPlaceCardText,
                { color: colors.secondaryText },
              ]}
            >
              Choose a place on the map
            </Text>
          </View>
        )}

        {focusMode && isNavigating && walkingRoute && displayedPlace && (
          <View style={styles.focusModeContainer} pointerEvents="box-none">
            <View style={styles.focusTopRow}>
              <View
                style={[
                  styles.focusLiveBadge,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}
              >
                <View style={styles.focusLiveDot} />
                <View>
                  <Text style={styles.focusLiveText}>
                    {navigationStatus === 'ARRIVED'
                      ? 'DESTINATION REACHED'
                      : navigationStatus === 'ENDING'
                        ? 'ENDING NAVIGATION'
                        : 'NAVIGATION ACTIVE'}
                  </Text>
                  <Text
                    style={[
                      styles.focusLiveCaption,
                      { color: colors.secondaryText },
                    ]}
                  >
                    {gpsStatus === 'GPS Ready'
                      ? followPaused
                        ? 'Follow paused · Recenter available'
                        : 'Following location'
                      : gpsStatus}
                  </Text>
                </View>
              </View>

              <Pressable
                style={[
                  styles.exitFocusButton,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}
                onPress={() => setFocusMode(false)}
                accessibilityRole="button"
                accessibilityLabel="Exit focus mode"
              >
                <Ionicons name="scan-outline" size={19} color={colors.text} />
                <Text style={[styles.exitFocusText, { color: colors.text }]}>
                  Exit Focus
                </Text>
              </Pressable>
            </View>

            <View
              style={[
                styles.focusInstructionCard,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}
            >
              <View style={styles.focusInstructionHeader}>
                <Text
                  style={[styles.focusEyebrow, { color: colors.secondaryText }]}
                >
                  NEXT DIRECTION
                </Text>
                <Text
                  style={[
                    styles.focusStepCount,
                    { color: colors.secondaryText },
                  ]}
                >
                  {walkingRoute.steps.length > 0
                    ? `STEP ${Math.min(activeStepIndex + 1, walkingRoute.steps.length)} OF ${walkingRoute.steps.length}`
                    : 'ROUTE GUIDANCE'}
                </Text>
              </View>

              <View style={styles.focusInstructionRow}>
                <View style={styles.focusDirectionIcon}>
                  <Ionicons name="walk" size={21} color={BLUE} />
                </View>
                <Text style={[styles.focusInstruction, { color: colors.text }]}>
                  {walkingRoute.steps[activeStepIndex]?.instruction ??
                    'Continue following the blue route.'}
                </Text>
              </View>

              {offRoute && (
                <View style={styles.focusWarning}>
                  <Ionicons name="warning" size={19} color="#D97706" />
                  <Text style={styles.focusWarningText}>
                    {isRerouting
                      ? 'Recalculating your route...'
                      : 'You are off route. Recalculating shortly.'}
                  </Text>
                </View>
              )}
            </View>

            <View
              style={[
                styles.focusBottomCard,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}
            >
              <View style={styles.focusDestinationHeader}>
                <View style={styles.focusDestinationIcon}>
                  <Ionicons name="location" size={19} color={BLUE} />
                </View>
                <View style={styles.focusDestinationCopy}>
                  <Text
                    style={[
                      styles.focusDestinationLabel,
                      { color: colors.secondaryText },
                    ]}
                  >
                    DESTINATION
                  </Text>
                  <Text
                    style={[styles.focusDestination, { color: colors.text }]}
                    numberOfLines={2}
                  >
                    {displayedPlace.name}
                  </Text>
                </View>
              </View>

              <View
                style={[
                  styles.focusMetrics,
                  { borderColor: colors.border },
                ]}
              >
                <View style={styles.focusMetric}>
                  <Text style={[styles.focusMetricValue, { color: BLUE }]}>
                    {formatDistance(remainingDistance)}
                  </Text>
                  <Text
                    style={[
                      styles.focusMetricLabel,
                      { color: colors.secondaryText },
                    ]}
                  >
                    DISTANCE LEFT
                  </Text>
                </View>
                <View
                  style={[
                    styles.focusMetricDivider,
                    { backgroundColor: colors.border },
                  ]}
                />
                <View style={styles.focusMetric}>
                  <Text style={[styles.focusMetricValue, { color: BLUE }]}>
                    {Math.ceil(walkingRoute.duration / 60)} min
                  </Text>
                  <Text
                    style={[
                      styles.focusMetricLabel,
                      { color: colors.secondaryText },
                    ]}
                  >
                    ESTIMATED TIME
                  </Text>
                </View>
              </View>

              <Pressable
                style={[
                  styles.recalculateButton,
                  { backgroundColor: colors.surface },
                  (manualRecalculating || isRerouting) && { opacity: 0.6 },
                ]}
                onPress={recalculateRoute}
                disabled={manualRecalculating || isRerouting}
                accessibilityRole="button"
                accessibilityLabel="Recalculate route"
              >
                <Ionicons
                  name={manualRecalculating ? 'hourglass-outline' : 'refresh'}
                  size={19}
                  color={BLUE}
                />
                <Text style={styles.recalculateText}>
                  {manualRecalculating ? 'Recalculating...' : 'Recalculate Route'}
                </Text>
              </Pressable>

              <Pressable
                style={styles.focusEndButton}
                onPress={stopNavigation}
                accessibilityRole="button"
                accessibilityLabel="End navigation"
              >
                <Ionicons name="stop-circle" size={20} color="#FFFFFF" />
                <Text style={styles.focusEndButtonText}>End Navigation</Text>
              </Pressable>
            </View>
          </View>
        )}

        {arrivalVisible && activeDestination && (
          <View style={styles.arrivalOverlay}>
            <View
              style={[
                styles.arrivalCard,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}
            >
              <View style={styles.arrivalIcon}>
                <Ionicons name="flag" size={28} color="#FFFFFF" />
              </View>
              <Text style={[styles.arrivalTitle, { color: colors.text }]}>
                You have arrived
              </Text>
              <Text
                style={[styles.arrivalDestination, { color: colors.secondaryText }]}
              >
                {activeDestination.name}
              </Text>
              <Pressable
                style={styles.arrivalFinishButton}
                onPress={finishArrival}
                accessibilityRole="button"
                accessibilityLabel="Finish navigation"
              >
                <Text style={styles.arrivalFinishText}>Finish</Text>
              </Pressable>
            </View>
          </View>
        )}

        {/* SIDE DRAWER */}
        {drawerOpen && !focusMode && (
          <View style={styles.drawerOverlay}>
            <Pressable
              style={styles.scrim}
              onPress={() => setDrawerOpen(false)}
            />

            <View style={[styles.drawer, { backgroundColor: colors.card }]}>
              <View
                style={[
                  styles.drawerHeader,
                  { backgroundColor: colors.surface },
                ]}
              >
                <View style={styles.drawerBrandRow}>
                  <View style={styles.drawerLogo}>
                    <Ionicons
                      name="school"
                      size={27}
                      color="#FFFFFF"
                    />
                  </View>

                  <View style={{ flex: 1 }}>
                    <Text
                      style={[styles.drawerTitle, { color: colors.text }]}
                    >
                      TRAILBLAZING
                    </Text>

                    <Text
                      style={[
                        styles.drawerSubtitle,
                        { color: colors.secondaryText },
                      ]}
                    >
                      USTP CAMPUS MAPS
                    </Text>
                  </View>
                </View>

                <Pressable
                  style={[
                    styles.drawerProfileRow,
                    { borderTopColor: colors.border },
                  ]}
                  onPress={() => {
                    setDrawerOpen(false);
                    router.push('/profile');
                  }}
                >
                  <View
                    style={[
                      styles.drawerAvatar,
                      {
                        backgroundColor: colors.card,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.drawerAvatarText,
                        { color: colors.text },
                      ]}
                    >
                      {(currentProfile?.name || 'Guest')
                        .trim()
                        .split(/\s+/)
                        .slice(0, 2)
                        .map(part => part[0]?.toUpperCase() ?? '')
                        .join('') || 'U'}
                    </Text>
                  </View>

                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        styles.drawerProfileName,
                        { color: colors.text },
                      ]}
                      numberOfLines={1}
                    >
                      {currentProfile?.name ?? 'Local profile'}
                    </Text>

                    <Text
                      style={[
                        styles.drawerProfileEmail,
                        { color: colors.secondaryText },
                      ]}
                      numberOfLines={1}
                    >
                      {currentProfile?.email ?? 'Tap to set up your profile'}
                    </Text>
                  </View>

                  <Ionicons
                    name="chevron-forward"
                    size={18}
                    color={colors.secondaryText}
                  />
                </Pressable>
              </View>

              <DrawerItem
                icon="person-circle-outline"
                label="My Profile"
                onPress={() => {
                  setDrawerOpen(false);
                  router.push('/profile');
                }}
              />

              <DrawerItem
                icon="map-outline"
                label="Campus Map"
                onPress={showAllLocations}
              />

              <DrawerItem
                icon="business-outline"
                label="Explore Buildings"
                onPress={() => {
                  setDrawerOpen(false);
                  router.push('/explore');
                }}
              />



              <DrawerItem
                icon="bookmark-outline"
                label={`Saved Locations (${savedIds.length})`}
                onPress={() => {
                  setDrawerOpen(false);
                  router.push('/saved');
                }}
              />

              <DrawerItem
                icon="information-circle-outline"
                label="About USTP"
                onPress={() => {
                  setDrawerOpen(false);
                  router.push('/about');
                }}
              />

              <DrawerItem
                icon="settings-outline"
                label={t('settings')}
                onPress={() => {
                  setDrawerOpen(false);
                  router.push('/settings');
                }}
              />

              <Text style={[styles.version, { color: colors.secondaryText }]}>
                Version 1.0 · Student project
              </Text>
            </View>
          </View>
        )}
      </View>
    </SafeAreaView>
  );
}

function DrawerItem({
  icon,
  label,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
}) {
  const { colors } = useSettings();

  return (
    <Pressable
      style={styles.drawerItem}
      onPress={onPress}
    >
      <Ionicons
        name={icon}
        size={22}
        color={colors.secondaryText}
      />

      <Text style={[styles.drawerLabel, { color: colors.mutedText }]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  container: {
    flex: 1,
    backgroundColor: '#E7EDF2',
  },
  webMap: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#E7EDF2',
  },
  arrivalOverlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 30,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.32)',
    padding: 24,
  },
  arrivalCard: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
    padding: 24,
  },
  arrivalIcon: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#16834A',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  arrivalTitle: {
    fontSize: 24,
    fontWeight: '900',
  },
  arrivalDestination: {
    fontSize: 16,
    fontWeight: '700',
    marginTop: 6,
    textAlign: 'center',
  },
  arrivalFinishButton: {
    height: 52,
    width: '100%',
    borderRadius: 14,
    backgroundColor: BLUE,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 20,
  },
  arrivalFinishText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '900',
  },
  topBar: {
    position: 'absolute',
    top: 12,
    left: 14,
    right: 14,
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    zIndex: 6,
  },
  iconButton: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    borderWidth: 1,
  },
  searchBox: {
    flex: 1,
    height: 52,
    borderRadius: 17,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    elevation: 4,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#263746',
  },
  results: {
    position: 'absolute',
    top: 72,
    left: 14,
    right: 14,
    maxHeight: 320,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    elevation: 8,
    zIndex: 11,
    overflow: 'hidden',
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 15,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F0F2F5',
  },
  resultName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#263746',
  },
  resultCategory: {
    fontSize: 11,
    color: '#8491A1',
    marginTop: 3,
  },
  empty: {
    padding: 16,
    color: '#718096',
  },
  mapControls: {
    position: 'absolute',
    right: 16,
    top: 137,
    gap: 10,
    zIndex: 5,
  },
  mapControlButton: {
    width: 48,
    height: 48,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 5,
    shadowColor: '#102A43',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 5,
  },
  recenterControl: {
    position: 'absolute',
    right: 16,
    zIndex: 20,
  },
  recenterButton: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 22,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    elevation: 6,
    shadowColor: '#102A43',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 5,
  },
  recenterButtonText: {
    fontSize: 13,
    fontWeight: '800',
  },
  categories: {
    position: 'absolute',
    top: 78,
    left: 0,
    right: 0,
    zIndex: 5,
  },
  categoryList: {
    gap: 9,
    paddingHorizontal: 14,
    paddingVertical: 3,
  },
  chip: {
    paddingHorizontal: 15,
    paddingVertical: 9,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    elevation: 4,
  },
  activeChip: {
    backgroundColor: BLUE,
    borderColor: BLUE,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#435267',
  },
  activeChipText: {
    color: '#FFFFFF',
  },
  savedBanner: {
    position: 'absolute',
    top: 145,
    left: 12,
    right: 12,
    minHeight: 44,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    elevation: 4,
  },
  savedBannerText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    color: '#263746',
  },
  showAllText: {
    fontSize: 12,
    fontWeight: '800',
    color: BLUE,
  },
  placeCard: {
    position: 'absolute',
    bottom: 12,
    left: 14,
    right: 14,
    backgroundColor: '#FFFFFF',
    borderRadius: 25,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingBottom: 16,
    paddingTop: 7,
    elevation: 12,
    shadowColor: '#102A43',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.2,
    shadowRadius: 14,
    zIndex: 9,
    overflow: 'hidden',
  },
  emptyPlaceCard: {
    height: 82,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  emptyPlaceCardText: {
    fontSize: 13,
    fontWeight: '700',
  },
  locationInfo: {
    width: '100%',
    gap: 8,
  },
  locationPhoto: {
    width: '100%',
    height: 190,
    borderRadius: 17,
    backgroundColor: '#E5E7EB',
  },
  locationPhotoPeek: {
    height: 100,
  },
  locationTitle: {
    fontSize: 18,
    fontWeight: '900',
  },
  locationCategory: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: 2,
  },
  locationDescription: {
    fontSize: 13,
    lineHeight: 20,
  },
  sheetHandleArea: {
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 4,
    backgroundColor: '#D2DCE8',
  },
  placeTitleContainer: {
    flex: 1,
    minWidth: 0,
  },
  closePlaceButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F4F7FA',
  },
  compactDescription: {
    color: '#718096',
    fontSize: 11,
    marginTop: 8,
    marginLeft: 55,
  },
  compactRouteRow: {
    minHeight: 42,
    marginTop: 10,
    paddingHorizontal: 11,
    borderRadius: 13,
    backgroundColor: '#F1F6FF',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
  },
  compactMetric: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  compactMetricText: {
    color: '#263746',
    fontSize: 13,
    fontWeight: '800',
  },
  metricDivider: {
    width: 1,
    height: 22,
    backgroundColor: '#D9E5F3',
  },
  activePill: {
    marginLeft: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#E1F5E9',
    borderRadius: 20,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  activeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#16834A',
  },
  activePillText: {
    color: '#16834A',
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  compactInstruction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    marginTop: 10,
    paddingHorizontal: 2,
  },
  compactInstructionText: {
    flex: 1,
    color: '#24364B',
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '700',
  },
  compactActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    marginTop: 11,
  },
  stopNavigationButtonCompact: {
    flex: 1,
    height: 43,
    backgroundColor: '#D93025',
    borderRadius: 12,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  expandedSheetContent: {
    flex: 1,
    minHeight: 0,
    marginTop: 8,
  },
  expandedRouteSummary: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: '#F1F6FF',
    borderRadius: 13,
    padding: 12,
    marginTop: 12,
  },
  expandedSecondaryActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
    marginBottom: 3,
  },
  expandedSaveButton: {
    flex: 1,
    height: 42,
    borderRadius: 11,
    backgroundColor: '#EAF2FF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  clearRouteButton: {
    flex: 1,
    height: 42,
    borderRadius: 11,
    backgroundColor: '#F3F5F7',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  clearRouteText: {
    color: '#64748B',
    fontSize: 12,
    fontWeight: '700',
  },
  expandedHint: {
    color: '#718096',
    fontSize: 10,
    marginTop: 10,
  },
  placeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  placeIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#EAF2FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  placeName: {
    fontSize: 16,
    fontWeight: '800',
    color: '#1D2D40',
  },
  placeCategory: {
    fontSize: 11,
    color: '#7B8999',
    marginTop: 4,
  },
  description: {
    fontSize: 12,
    lineHeight: 18,
    color: '#68778D',
    marginTop: 12,
  },
  photo: {
    width: '100%',
    height: 160,
    borderRadius: 14,
    marginTop: 12,
  },
  photoPlaceholder: {
    width: '100%',
    height: 160,
    borderRadius: 14,
    marginTop: 12,
    backgroundColor: '#EAF2FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 15,
  },
  directionsButton: {
    flex: 1,
    height: 45,
    borderRadius: 13,
    backgroundColor: BLUE,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  directionsText: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  startNavigationAction: {
    flex: 1,
    minHeight: 47,
    borderRadius: 14,
    backgroundColor: '#16834A',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    paddingHorizontal: 12,
  },
  startNavigationActionText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '900',
  },
  refreshRouteAction: {
    width: 48,
    height: 47,
    borderRadius: 14,
    backgroundColor: '#EAF2FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveButton: {
    paddingHorizontal: 18,
    height: 45,
    borderRadius: 13,
    backgroundColor: '#EAF2FF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  saveText: {
    color: BLUE,
    fontWeight: '800',
  },
  drawerOverlay: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
    zIndex: 20,
  },
  scrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(12,25,42,0.35)',
  },
  drawer: {
    width: '82%',
    maxWidth: 330,
    height: '100%',
    backgroundColor: '#FFFFFF',
    paddingTop: 25,
    paddingHorizontal: 18,
    elevation: 12,
  },
  drawerHeader: {
    backgroundColor: '#EAF2FF',
    borderRadius: 18,
    padding: 18,
    marginBottom: 17,
  },
  drawerBrandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 16,
  },
  drawerLogo: {
    width: 47,
    height: 47,
    borderRadius: 15,
    backgroundColor: BLUE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  drawerProfileRow: {
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#DCE7F5',
  },
  drawerAvatar: {
    width: 39,
    height: 39,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#D5E4F8',
  },
  drawerAvatarText: {
    color: BLUE,
    fontSize: 13,
    fontWeight: '900',
  },
  drawerProfileName: {
    color: '#172B4D',
    fontSize: 13,
    fontWeight: '800',
  },
  drawerProfileEmail: {
    color: '#718096',
    fontSize: 10,
    marginTop: 3,
  },
  drawerTitle: {
    fontSize: 19,
    fontWeight: '900',
    color: '#172B4D',
  },
  drawerSubtitle: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.5,
    color: '#718096',
    marginTop: 4,
  },
  drawerItem: {
    minHeight: 49,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 15,
    paddingHorizontal: 12,
  },
  drawerLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#435267',
  },
  version: {
    position: 'absolute',
    bottom: 22,
    left: 30,
    fontSize: 11,
    color: '#A0AAB6',
  },

  routeSummary: {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  backgroundColor: '#EAF2FF',
  borderRadius: 14,
  padding: 12,
  marginTop: 13,
},

routeInfo: {
  flexDirection: 'row',
  alignItems: 'center',
  gap: 8,
},

routeValue: {
  fontSize: 14,
  fontWeight: '800',
  color: '#1D2D40',
},

routeLabel: {
  fontSize: 10,
  color: '#718096',
  marginTop: 2,
},
  startNavigationButton: {
    height: 48,
    borderRadius: 13,
    backgroundColor: '#16834A',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    marginTop: 13,
  },
  startNavigationText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  recalculateButton: {
    minHeight: 46,
    borderRadius: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 10,
  },

  recalculateText: {
    color: BLUE,
    fontWeight: '800',
    fontSize: 13,
  },

  recalculateIcon: {
    marginLeft: 'auto',
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },

  navigationPanel: {
    backgroundColor: '#F1F6FF',
    borderRadius: 15,
    padding: 13,
    marginTop: 13,
  },
  navigationHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  navigationTitle: {
    color: BLUE,
    fontSize: 11,
    fontWeight: '900',
  },
  nextInstruction: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1D2D40',
    lineHeight: 22,
    marginTop: 12,
  },
  navigationDistance: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#DCE7F5',
  },
  remainingLabel: {
    color: '#718096',
    fontSize: 12,
  },
  remainingValue: {
    color: BLUE,
    fontWeight: '900',
    fontSize: 16,
  },
  offRouteWarning: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFF4DF',
    padding: 10,
    borderRadius: 10,
    marginTop: 12,
  },
  offRouteText: {
    flex: 1,
    color: '#92400E',
    fontSize: 11,
    lineHeight: 16,
  },
  stopNavigationButton: {
    height: 44,
    backgroundColor: '#D93025',
    borderRadius: 11,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    marginTop: 13,
  },
  stopNavigationText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  expandDirectionsButton: {
    flex: 1,
    height: 43,
    backgroundColor: '#16834A',
    borderRadius: 12,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 7,
  },
  expandDirectionsButtonText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  focusModeButton: {
    flex: 1,
    height: 43,
    backgroundColor: '#16834A',
    borderRadius: 12,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 7,
  },
  focusModeButtonText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  focusModeContainer: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'flex-start',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 20,
    zIndex: 15,
  },
  focusTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  focusLiveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: 1,
    elevation: 5,
    shadowColor: '#102A43',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.14,
    shadowRadius: 7,
  },
  focusLiveDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: '#16834A',
  },
  focusLiveText: {
    color: '#16834A',
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  focusLiveCaption: {
    fontSize: 10,
    marginTop: 2,
  },
  exitFocusButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 15,
    borderWidth: 1,
    elevation: 5,
  },
  exitFocusText: {
    fontSize: 12,
    fontWeight: '800',
  },
  focusInstructionCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 13,
    elevation: 6,
    shadowColor: '#102A43',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.14,
    shadowRadius: 8,
  },
  focusInstructionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    marginBottom: 8,
  },
  focusEyebrow: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.5,
  },
  focusStepCount: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  focusInstructionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  focusDirectionIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: '#EAF2FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  focusInstruction: {
    flex: 1,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '800',
  },
  focusWarning: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFF4DF',
    borderRadius: 11,
    padding: 8,
    marginTop: 9,
  },
  focusWarningText: {
    flex: 1,
    color: '#92400E',
    fontSize: 11,
    fontWeight: '700',
  },
  focusBottomCard: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 19,
    elevation: 8,
    shadowColor: '#102A43',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.18,
    shadowRadius: 12,
    marginTop: 'auto',
  },
  focusDestinationHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  focusDestinationIcon: {
    width: 44,
    height: 44,
    borderRadius: 15,
    backgroundColor: '#EAF2FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  focusDestinationCopy: {
    flex: 1,
    minWidth: 0,
  },
  focusDestinationLabel: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.5,
  },
  focusDestination: {
    fontSize: 17,
    fontWeight: '900',
    marginTop: 3,
  },
  focusMetrics: {
    flexDirection: 'row',
    alignItems: 'stretch',
    marginTop: 17,
    marginBottom: 16,
    paddingVertical: 14,
    borderTopWidth: 1,
    borderBottomWidth: 1,
  },
  focusMetric: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  focusMetricValue: {
    fontSize: 20,
    fontWeight: '900',
  },
  focusMetricLabel: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.6,
    marginTop: 5,
    textAlign: 'center',
  },
  focusMetricDivider: {
    alignSelf: 'stretch',
    width: 1,
  },
  focusEndButton: {
    height: 48,
    backgroundColor: '#D93025',
    borderRadius: 13,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  focusEndButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '900',
  },
  stepsList: {
    marginTop: 18,
    paddingBottom: 18,
  },
  stepsListTitle: {
    fontSize: 15,
    fontWeight: '900',
    color: '#1D2D40',
    marginBottom: 12,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 12,
    marginBottom: 5,
  },
  currentStepRow: {
    backgroundColor: '#EAF2FF',
  },
  stepNumber: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  currentStepNumber: {
    backgroundColor: BLUE,
  },
  completedStepNumber: {
    backgroundColor: '#16834A',
  },
  stepInstruction: {
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
    color: '#64748B',
    fontWeight: '600',
  },
  currentStepInstruction: {
    color: '#1D2D40',
    fontWeight: '900',
  },
  completedStepInstruction: {
    color: '#94A3B8',
  },
  stepNowBadge: {
    backgroundColor: BLUE,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  stepNowText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '900',
  },
});
