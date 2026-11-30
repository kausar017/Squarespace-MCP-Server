import type { WebsiteMap } from "./reconnaissance-types.js";

export interface CachedWebsiteMap {
  readonly map: WebsiteMap;
  readonly cachedAt: string;
  readonly lastInspectedAt: string;
  readonly isPartial: boolean;
  readonly websiteId: string;
}

export class WebsiteMapCache {
  private readonly cache = new Map<string, CachedWebsiteMap>();

  get(websiteId: string): CachedWebsiteMap | undefined {
    return this.cache.get(websiteId);
  }

  set(websiteId: string, map: WebsiteMap): CachedWebsiteMap {
    const now = new Date().toISOString();
    const cached: CachedWebsiteMap = {
      map,
      cachedAt: now,
      lastInspectedAt: map.website.inspectedAt,
      isPartial: map.completeness !== "complete",
      websiteId,
    };
    this.cache.set(websiteId, cached);
    return cached;
  }

  invalidate(websiteId: string): void {
    this.cache.delete(websiteId);
  }

  clear(): void {
    this.cache.clear();
  }

  has(websiteId: string): boolean {
    return this.cache.has(websiteId);
  }
}
