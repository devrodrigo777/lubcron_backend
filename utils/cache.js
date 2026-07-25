/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

class MemoryCache {
  constructor() {
    this.cache = new Map();
    // Periodically prune expired items every 1 minute
    this.pruneInterval = setInterval(() => this.prune(), 60000);
    if (this.pruneInterval.unref) {
      this.pruneInterval.unref(); // Don't block Node process from exiting
    }
  }

  /**
   * Set cache entry
   * @param {string} key
   * @param {any} value
   * @param {number} ttlSeconds
   */
  set(key, value, ttlSeconds = 60) {
    const expiresAt = Date.now() + (ttlSeconds * 1000);
    this.cache.set(key, { value, expiresAt });
    console.log(`[SmartCache] SET key="${key}" TTL=${ttlSeconds}s`);
  }

  /**
   * Get cache entry. Automatically deletes expired entries.
   * @param {string} key
   * @returns {any|null}
   */
  get(key) {
    const entry = this.cache.get(key);
    if (!entry) {
      console.log(`[SmartCache] MISS key="${key}"`);
      return null;
    }
    if (Date.now() > entry.expiresAt) {
      console.log(`[SmartCache] EXPIRED key="${key}"`);
      this.cache.delete(key);
      return null;
    }
    console.log(`[SmartCache] HIT key="${key}"`);
    return entry.value;
  }

  /**
   * Delete specific key
   * @param {string} key
   */
  del(key) {
    if (this.cache.has(key)) {
      this.cache.delete(key);
      console.log(`[SmartCache] DEL key="${key}"`);
    }
  }

  /**
   * Delete keys starting with prefix
   * @param {string} prefix
   */
  delByPrefix(prefix) {
    let deletedCount = 0;
    for (const key of this.cache.keys()) {
      if (key.startsWith(prefix)) {
        this.cache.delete(key);
        deletedCount++;
      }
    }
    if (deletedCount > 0) {
      console.log(`[SmartCache] INVALIDATE prefix="${prefix}" removed ${deletedCount} key(s)`);
    }
  }

  /**
   * Clean expired entries
   */
  prune() {
    const now = Date.now();
    let prunedCount = 0;
    for (const [key, entry] of this.cache.entries()) {
      if (now > entry.expiresAt) {
        this.cache.delete(key);
        prunedCount++;
      }
    }
    if (prunedCount > 0) {
      console.log(`[SmartCache] PRUNED ${prunedCount} expired entries automatically`);
    }
  }

  /**
   * Clear all cache entries
   */
  clear() {
    this.cache.clear();
    console.log(`[SmartCache] CLEAR all entries`);
  }
}

const cacheInstance = new MemoryCache();
module.exports = cacheInstance;
