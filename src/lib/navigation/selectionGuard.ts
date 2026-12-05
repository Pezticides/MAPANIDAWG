export function shouldReplaceSelection(isNavigating: boolean): boolean {
  return !isNavigating;
}

export function shouldClearRouteOnFocus(isNavigating: boolean): boolean {
  return !isNavigating;
}