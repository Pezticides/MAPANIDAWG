/** Owns GPS subscription cleanup across navigation start, stop, and replacement. */
export type RemovableSubscription = {
  remove(): void;
};

export class NavigationTrackingLifecycle {
  private active = false;
  private routeRevision = 0;
  private generation = 0;
  private subscription: RemovableSubscription | null = null;

  activate(): number {
    this.generation += 1;
    this.active = true;
    this.routeRevision += 1;
    this.subscription?.remove();
    this.subscription = null;
    return this.generation;
  }

  attachSubscription(
    subscription: RemovableSubscription,
    generation = this.generation
  ): boolean {
    if (!this.active || generation !== this.generation) {
      subscription.remove();
      return false;
    }

    this.subscription?.remove();
    this.subscription = subscription;
    return true;
  }

  deactivate(generation?: number): void {
    if (generation !== undefined && generation !== this.generation) {
      return;
    }

    this.active = false;
    this.routeRevision += 1;
    this.subscription?.remove();
    this.subscription = null;
  }

  beginRouteRequest(): number {
    this.routeRevision += 1;
    return this.routeRevision;
  }

  isRequestCurrent(revision: number): boolean {
    return this.active && revision === this.routeRevision;
  }

  isActive(): boolean {
    return this.active;
  }
}
