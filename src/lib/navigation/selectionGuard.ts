/** Centralizes guards that prevent map interactions from replacing active navigation. */
export function shouldReplaceSelection(isNavigating: boolean): boolean {
  return !isNavigating;
}

export function shouldClearRouteOnFocus(isNavigating: boolean): boolean {
  return !isNavigating;
}