/** Protects the active route from incidental map-selection changes. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  shouldReplaceSelection,
  shouldClearRouteOnFocus,
} from './selectionGuard.ts';

test('map interactions do not replace selection during navigation', () => {
  assert.equal(shouldReplaceSelection(true), false);
  assert.equal(shouldReplaceSelection(false), true);
});

test('focus does not clear route during navigation', () => {
  assert.equal(shouldClearRouteOnFocus(true), false);
  assert.equal(shouldClearRouteOnFocus(false), true);
});