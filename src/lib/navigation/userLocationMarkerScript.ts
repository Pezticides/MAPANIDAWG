/** Injected Leaflet controller for the animated GPS character and follow camera. */
export const USER_LOCATION_MARKER_SCRIPT = String.raw`
function createUserLocationMarkerController(L, map, options) {
  let marker = null;
  let animationFrame = null;
  let animationRevision = 0;
  let targetPosition = null;
  let characterMoving = false;
  let characterHeading = null;

  function updateCharacter(moving, headingDegrees) {
    if (typeof moving === 'boolean') {
      characterMoving = moving;
    }
    if (
      Number.isFinite(headingDegrees) &&
      headingDegrees >= 0 &&
      headingDegrees <= 360
    ) {
      const nextHeading = headingDegrees % 360;
      if (characterHeading === null) {
        characterHeading = nextHeading;
      } else {
        const delta = ((nextHeading - characterHeading + 540) % 360) - 180;
        characterHeading = (characterHeading + delta * 0.3 + 360) % 360;
      }
    }

    if (!marker) return;
    const element = marker.getElement ? marker.getElement() : null;
    const character = element && element.querySelector('.walker-character');
    const orientation = element && element.querySelector('.walker-heading');
    if (character) {
      character.classList.toggle('is-moving', characterMoving);
    }
    if (orientation && characterHeading !== null) {
      orientation.style.transform = 'rotate(' + characterHeading + 'deg)';
    }
  }

  function isValidCoordinate(latitude, longitude) {
    return Number.isFinite(latitude) &&
      Number.isFinite(longitude) &&
      latitude >= -90 &&
      latitude <= 90 &&
      longitude >= -180 &&
      longitude <= 180;
  }

  function isFreshReading(timestampMs) {
    const now = options.now();
    return Number.isFinite(timestampMs) &&
      timestampMs > 0 &&
      now - timestampMs <= options.maximumReadingAgeMs &&
      timestampMs - now <= options.maximumFutureSkewMs;
  }

  function distanceMeters(from, to) {
    const radians = value => value * Math.PI / 180;
    const latitude1 = radians(from.latitude);
    const latitude2 = radians(to.latitude);
    const deltaLatitude = radians(to.latitude - from.latitude);
    const deltaLongitude = radians(to.longitude - from.longitude);
    const value =
      Math.sin(deltaLatitude / 2) ** 2 +
      Math.cos(latitude1) * Math.cos(latitude2) *
        Math.sin(deltaLongitude / 2) ** 2;
    return 6371008.8 * 2 *
      Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
  }

  function setVisible(forceVisible) {
    if (!marker) return;
    if (forceVisible || options.isLocationVisible()) {
      marker.addTo(map);
    } else {
      map.removeLayer(marker);
    }
  }

  function ensureVisible() {
    if (marker && options.isLocationVisible()) {
      marker.addTo(map);
    }
  }

  function createMarker(position) {
    marker = L.marker([position.latitude, position.longitude], {
      icon: L.divIcon({
        className: 'user-location-container',
        html: '<div class="user-walker">' +
          '<span class="walker-shadow"></span>' +
          '<span class="walker-heading">' +
          '<span class="walker-character">' +
          '<svg class="walker-svg" viewBox="0 0 36 44" aria-hidden="true">' +
          '<circle class="walker-head" cx="18" cy="7" r="5.2"/>' +
          '<path class="walker-torso" d="M18 14v12"/>' +
          '<path class="walker-arm walker-arm-left" d="M18 16 10 23"/>' +
          '<path class="walker-arm walker-arm-right" d="M18 16 26 23"/>' +
          '<path class="walker-leg walker-leg-left" d="M18 26 11 38"/>' +
          '<path class="walker-leg walker-leg-right" d="M18 26 25 38"/>' +
          '<path class="walker-backpack" d="M22 15v7"/>' +
          '</svg>' +
          '</span>' +
          '</span>' +
          '</div>',
        iconSize: [42, 48],
        iconAnchor: [21, 39],
      }),
      zIndexOffset: 2000,
    });
    marker.bindPopup('Your location');
    targetPosition = { ...position };
  }

  function cancelAnimation() {
    animationRevision += 1;
    if (animationFrame !== null) {
      options.cancelFrame(animationFrame);
      animationFrame = null;
    }
    targetPosition = null;
  }

  function animateTo(position) {
    if (!marker) return;
    if (
      targetPosition &&
      targetPosition.latitude === position.latitude &&
      targetPosition.longitude === position.longitude
    ) {
      return;
    }

    cancelAnimation();
    targetPosition = { ...position };
    const start = marker.getLatLng();
    const from = { latitude: start.lat, longitude: start.lng };
    const distance = distanceMeters(from, position);
    if (distance < 0.2) {
      marker.setLatLng([position.latitude, position.longitude]);
      return;
    }

    const revision = animationRevision;
    const startedAt = options.frameNow();
    const durationMs = Math.min(350, Math.max(100, distance * 15));

    const animate = timestamp => {
      if (revision !== animationRevision || !marker) return;
      const progress = Math.min(1, (timestamp - startedAt) / durationMs);
      const eased = progress * (2 - progress);
      marker.setLatLng([
        from.latitude + (position.latitude - from.latitude) * eased,
        from.longitude + (position.longitude - from.longitude) * eased,
      ]);

      if (progress < 1) {
        animationFrame = options.requestFrame(animate);
      } else {
        animationFrame = null;
      }
    };

    animationFrame = options.requestFrame(animate);
  }

  function update(
    latitude,
    longitude,
    follow,
    sessionId,
    accuracyMeters,
    timestampMs,
    forceVisible,
    headingDegrees,
    moving
  ) {
    const activeSession = options.getActiveSession();
    if (
      (activeSession !== null && sessionId !== activeSession) ||
      (sessionId !== null && sessionId !== activeSession) ||
      !isValidCoordinate(latitude, longitude) ||
      !Number.isFinite(accuracyMeters) ||
      accuracyMeters <= 0 ||
      accuracyMeters > options.maximumAccuracyMeters ||
      !isFreshReading(timestampMs)
    ) {
      return false;
    }

    const position = { latitude, longitude };
    if (!marker) {
      createMarker(position);
    } else {
      animateTo(position);
    }
    setVisible(forceVisible);
    updateCharacter(moving, headingDegrees);

    if (
      follow &&
      sessionId !== null &&
      sessionId === activeSession &&
      options.isFollowingUser()
    ) {
      map.panTo([latitude, longitude], {
        animate: true,
        duration: 0.3,
      });
    }

    return true;
  }

  function restore(latitude, longitude, accuracyMeters, sessionId) {
    if (
      sessionId !== options.getActiveSession() ||
      !isValidCoordinate(latitude, longitude) ||
      !Number.isFinite(accuracyMeters) ||
      accuracyMeters <= 0 ||
      accuracyMeters > options.maximumAccuracyMeters
    ) {
      return false;
    }

    const position = { latitude, longitude };
    if (!marker) {
      createMarker(position);
    } else {
      cancelAnimation();
      marker.setLatLng([latitude, longitude]);
      targetPosition = position;
    }
    setVisible(true);

    if (options.isFollowingUser()) {
      map.panTo([latitude, longitude], {
        animate: true,
        duration: 0.3,
      });
    }
    return true;
  }

  return {
    update,
    restore,
    setCharacterMotion(moving, headingDegrees) {
      updateCharacter(moving, headingDegrees);
    },
    setVisible,
    ensureVisible,
    cancelAnimation,
    getPosition() {
      if (!marker) return null;
      const position = marker.getLatLng();
      return { latitude: position.lat, longitude: position.lng };
    },
    getMarker() {
      return marker;
    },
    getCharacterState() {
      return {
        moving: characterMoving,
        headingDegrees: characterHeading,
      };
    },
  };
}
`;
