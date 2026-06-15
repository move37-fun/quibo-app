/**
 * Query Cache Utility
 *
 * Provides in-memory caching for frequently accessed database queries
 * to reduce database load and improve response times.
 *
 * Features:
 * - TTL (Time-To-Live) based expiration
 * - Automatic cache invalidation
 * - Type-safe cache keys
 * - Memory-efficient with size limits
 */

interface CacheEntry<T> {
  data: T;
  timestamp: number;
  ttl: number; // Time-to-live in milliseconds
  lastAccessed: number; // Last access time for LRU eviction
}

class QueryCache {
  private cache: Map<string, CacheEntry<any>> = new Map();
  private pendingRequests: Map<string, Promise<any>> = new Map(); // Track pending requests for deduplication
  private maxSize: number = 1000; // Maximum number of cache entries
  private defaultTTL: number = 5 * 60 * 1000; // 5 minutes default TTL

  /**
   * Get a cached value if it exists and hasn't expired
   * Updates lastAccessed time for LRU eviction
   */
  get<T>(key: string): T | null {
    const entry = this.cache.get(key);

    if (!entry) {
      return null;
    }

    // Check if entry has expired
    const now = Date.now();
    if (now - entry.timestamp > entry.ttl) {
      this.cache.delete(key);
      return null;
    }

    // Update last accessed time for LRU eviction
    entry.lastAccessed = now;

    return entry.data as T;
  }

  /**
   * Set a value in the cache with optional TTL
   * Uses LRU eviction when cache is full
   */
  set<T>(key: string, data: T, ttl?: number): void {
    // If cache is full, remove least recently used entry (LRU)
    if (this.cache.size >= this.maxSize) {
      this.evictLRU();
    }

    const now = Date.now();
    this.cache.set(key, {
      data,
      timestamp: now,
      lastAccessed: now,
      ttl: ttl || this.defaultTTL,
    });
  }

  /**
   * Evict the least recently used entry from the cache
   */
  private evictLRU(): void {
    let lruKey: string | null = null;
    let lruTime = Infinity;

    for (const [key, entry] of this.cache.entries()) {
      if (entry.lastAccessed < lruTime) {
        lruTime = entry.lastAccessed;
        lruKey = key;
      }
    }

    if (lruKey) {
      this.cache.delete(lruKey);
    }
  }

  /**
   * Delete a specific cache entry
   */
  delete(key: string): void {
    this.cache.delete(key);
  }

  /**
   * Delete all cache entries matching a prefix (useful for invalidation)
   */
  deleteByPrefix(prefix: string): void {
    const keysToDelete: string[] = [];
    for (const key of this.cache.keys()) {
      if (key.startsWith(prefix)) {
        keysToDelete.push(key);
      }
    }
    keysToDelete.forEach((key) => this.cache.delete(key));
  }

  /**
   * Clear all cache entries
   */
  clear(): void {
    this.cache.clear();
  }

  /**
   * Get cache statistics
   */
  getStats(): { size: number; maxSize: number } {
    return {
      size: this.cache.size,
      maxSize: this.maxSize,
    };
  }

  /**
   * Clean up expired entries (call periodically)
   */
  cleanup(): void {
    const now = Date.now();
    const keysToDelete: string[] = [];

    for (const [key, entry] of this.cache.entries()) {
      if (now - entry.timestamp > entry.ttl) {
        keysToDelete.push(key);
      }
    }

    keysToDelete.forEach((key) => this.cache.delete(key));
  }

  /**
   * Get a pending request if it exists (for deduplication)
   */
  getPendingRequest<T>(key: string): Promise<T> | null {
    return (this.pendingRequests.get(key) as Promise<T>) || null;
  }

  /**
   * Set a pending request (for deduplication)
   */
  setPendingRequest<T>(key: string, request: Promise<T>): void {
    this.pendingRequests.set(key, request);
  }

  /**
   * Clear a pending request (after completion or error)
   */
  clearPendingRequest(key: string): void {
    this.pendingRequests.delete(key);
  }
}

// Singleton instance
const queryCache = new QueryCache();

// Cleanup expired entries every minute (skip under Jest so the interval does not keep the process open).
if (typeof setInterval !== "undefined" && process.env.NODE_ENV !== "test") {
  setInterval(() => {
    queryCache.cleanup();
  }, 60 * 1000);
}

/**
 * Cache key generators for different query types
 */
export const CacheKeys = {
  guide: (id: string) => `guide:${id}`,
  guideDetails: (id: string, userId?: string | null) =>
    `guide:details:${id}:${userId || "anonymous"}`,
  guideRatings: (id: string) => `guide:ratings:${id}`,
  guideInteractionStats: (id: string) => `guide:stats:${id}`,
  userGuides: (userId: string) => `user:guides:${userId}`,
  exploreGuides: (filters: string) => `explore:guides:${filters}`,
  profile: (id: string) => `profile:${id}`,
  userLikes: (userId: string) => `user:likes:${userId}`,
  userSaves: (userId: string) => `user:saves:${userId}`,
  categoriesAll: () => "categories:all",
  place: (id: string) => `place:${id}`,
  placeTranslations: (placeId: string, langCode: string) =>
    `place:translations:${placeId}:${langCode}`,
  guideTranslations: (guideId: string) => `guide:translations:${guideId}`,
  /** Prefix for place list rows + uncategorized count; pair with `invalidatePlaceListsCache(userId)`. */
  placeListsPrefix: (userId: string) => `placeLists:${userId}:`,
} as const;

/**
 * Cache a query result with automatic key generation
 * Includes request deduplication to prevent duplicate simultaneous requests
 */
export async function cacheQuery<T>(
  key: string,
  queryFn: () => Promise<T>,
  ttl?: number,
): Promise<T> {
  // Check cache first
  const cached = queryCache.get<T>(key);
  if (cached !== null) {
    return cached;
  }

  // Check if request is already pending (deduplication)
  const pending = queryCache.getPendingRequest<T>(key);
  if (pending) {
    return pending;
  }

  // Start new request
  const request = queryFn()
    .then((result) => {
      // Cache the result
      queryCache.set(key, result, ttl);
      // Remove from pending requests
      queryCache.clearPendingRequest(key);
      return result;
    })
    .catch((error) => {
      // Remove from pending requests on error
      queryCache.clearPendingRequest(key);
      throw error;
    });

  // Track pending request
  queryCache.setPendingRequest(key, request);

  return request;
}

/**
 * Invalidate cache entries for a guide (when guide is updated)
 */
export function invalidateGuideCache(guideId: string): void {
  queryCache.deleteByPrefix(`guide:${guideId}`);
  queryCache.deleteByPrefix(`explore:guides:`); // Invalidate explore cache
}

/**
 * Invalidate cache entries for a user (when user data changes)
 */
export function invalidateUserCache(userId: string): void {
  queryCache.deleteByPrefix(`user:guides:${userId}`);
  queryCache.delete(CacheKeys.profile(userId));
}

/**
 * Invalidate user interaction caches (likes/saves) after like/save/unsave actions.
 */
export function invalidateUserInteractionsCache(userId: string): void {
  queryCache.delete(CacheKeys.userLikes(userId));
  queryCache.delete(CacheKeys.userSaves(userId));
}

/**
 * Clears cached place lists and uncategorized counts for a user (after list/saved-place mutations).
 */
export function invalidatePlaceListsCache(userId: string): void {
  queryCache.deleteByPrefix(CacheKeys.placeListsPrefix(userId));
}

/**
 * Synchronous read of a valid (non-expired) cache entry — for UI hydration before async fetch.
 */
export function peekCachedQuery<T>(key: string): T | null {
  return queryCache.get<T>(key);
}

/**
 * Invalidate all caches (use sparingly, e.g., on logout)
 */
export function invalidateAllCache(): void {
  queryCache.clear();
}

/**
 * Get cache statistics (for debugging/monitoring)
 */
export function getCacheStats() {
  return queryCache.getStats();
}

export default queryCache;
