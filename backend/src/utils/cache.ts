import Redis from 'ioredis';
import { config } from '../config';
import { logger } from './logger';

let redisClient: Redis | null = null;

// Initialize Redis client if enabled in config
if (config.redis.enabled) {
  try {
    redisClient = new Redis({
      host: config.redis.host,
      port: config.redis.port,
      password: config.redis.password,
      db: config.redis.db,
      keyPrefix: config.redis.keyPrefix,
    });

    redisClient.on('error', (err) => {
      logger.error('Redis connection error:', err);
    });

    redisClient.on('connect', () => {
      logger.info('Redis connected successfully');
    });
  } catch (error) {
    logger.error('Failed to initialize Redis client:', error);
    redisClient = null;
  }
}

/**
 * Get data from cache
 * @param key Cache key
 * @returns Cached data or null if not found
 */
export const getCache = async <T>(key: string): Promise<T | null> => {
  if (!redisClient) {
    return null;
  }

  try {
    const data = await redisClient.get(key);
    if (!data) {
      return null;
    }

    return JSON.parse(data) as T;
  } catch (error) {
    logger.error(`Error getting cache for key ${key}:`, error);
    return null;
  }
};

/**
 * Set data in cache
 * @param key Cache key
 * @param data Data to cache
 * @param ttl Time to live in seconds (default: 1 hour)
 * @returns true if successful, false otherwise
 */
export const setCache = async <T>(
  key: string,
  data: T,
  ttl: number = 3600
): Promise<boolean> => {
  if (!redisClient) {
    return false;
  }

  try {
    await redisClient.set(key, JSON.stringify(data), 'EX', ttl);
    return true;
  } catch (error) {
    logger.error(`Error setting cache for key ${key}:`, error);
    return false;
  }
};

/**
 * Delete data from cache
 * @param key Cache key
 * @returns true if successful, false otherwise
 */
export const deleteCache = async (key: string): Promise<boolean> => {
  if (!redisClient) {
    return false;
  }

  try {
    await redisClient.del(key);
    return true;
  } catch (error) {
    logger.error(`Error deleting cache for key ${key}:`, error);
    return false;
  }
};

/**
 * Delete multiple keys matching a pattern
 * @param pattern Pattern to match keys (e.g., 'user:*')
 * @returns Number of keys deleted
 */
export const deleteByPattern = async (pattern: string): Promise<number> => {
  if (!redisClient) {
    return 0;
  }

  try {
    const keys = await redisClient.keys(pattern);
    if (keys.length === 0) {
      return 0;
    }

    const count = await redisClient.del(keys);
    return count;
  } catch (error) {
    logger.error(`Error deleting cache by pattern ${pattern}:`, error);
    return 0;
  }
};

/**
 * Cache middleware for Express
 * @param keyFn Function to generate cache key from request
 * @param ttl Time to live in seconds (default: 1 hour)
 */
export const cacheMiddleware = (
  keyFn: (req: any) => string,
  ttl: number = 3600
) => {
  return async (req: any, res: any, next: any) => {
    if (!redisClient || req.method !== 'GET') {
      return next();
    }

    const key = keyFn(req);

    try {
      const cachedData = await getCache(key);
      if (cachedData) {
        return res.json(cachedData);
      }

      // Store the original res.json method
      const originalJson = res.json;

      // Override res.json method to cache the response
      res.json = function (data: any) {
        // Cache the data
        setCache(key, data, ttl).catch((err) => {
          logger.error(`Error caching response for key ${key}:`, err);
        });

        // Call the original json method
        return originalJson.call(this, data);
      };

      next();
    } catch (error) {
      logger.error(`Cache middleware error for key ${key}:`, error);
      next();
    }
  };
};

/**
 * Clear all cache
 * @returns true if successful, false otherwise
 */
export const clearAllCache = async (): Promise<boolean> => {
  if (!redisClient) {
    return false;
  }

  try {
    await redisClient.flushdb();
    logger.info('Cache cleared successfully');
    return true;
  } catch (error) {
    logger.error('Error clearing cache:', error);
    return false;
  }
};

/**
 * Get Redis client instance
 * @returns Redis client or null if not initialized
 */
export const getRedisClient = (): Redis | null => {
  return redisClient;
};

/**
 * Check if Redis is connected
 * @returns true if connected, false otherwise
 */
export const isRedisConnected = (): boolean => {
  return redisClient !== null && redisClient.status === 'ready';
};

/**
 * Close Redis connection
 */
export const closeRedisConnection = async (): Promise<void> => {
  if (redisClient) {
    await redisClient.quit();
    logger.info('Redis connection closed');
  }
};