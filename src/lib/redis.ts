/**
 * Redis client for session-based demo storage
 * Sessions expire after 6 hours of inactivity
 */

import { Redis } from 'ioredis';

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const SESSION_TTL = 6 * 60 * 60; // 6 hours in seconds
const SESSION_PREFIX = 'demo:session:';
const DEFAULT_PROJECT_KEY = 'demo:default-project';

let redis: Redis | null = null;

function getRedis(): Redis {
  if (!redis) {
    redis = new Redis(REDIS_URL, {
      maxRetriesPerRequest: 3,
      lazyConnect: true,
    });
    redis.on('error', (err) => {
      console.error('Redis connection error:', err);
    });
  }
  return redis;
}

export async function getSessionProject(sessionId: string): Promise<any | null> {
  try {
    const client = getRedis();
    const key = `${SESSION_PREFIX}${sessionId}`;
    const data = await client.get(key);

    if (data) {
      // Refresh TTL on access
      await client.expire(key, SESSION_TTL);
      return JSON.parse(data);
    }

    // No session data, clone from default
    const defaultProject = await getDefaultProject();
    if (defaultProject) {
      await setSessionProject(sessionId, defaultProject);
      return defaultProject;
    }

    return null;
  } catch (error) {
    console.error('Redis get error:', error);
    return null;
  }
}

export async function setSessionProject(sessionId: string, project: any): Promise<boolean> {
  try {
    const client = getRedis();
    const key = `${SESSION_PREFIX}${sessionId}`;
    await client.setex(key, SESSION_TTL, JSON.stringify(project));
    return true;
  } catch (error) {
    console.error('Redis set error:', error);
    return false;
  }
}

export async function getDefaultProject(): Promise<any | null> {
  try {
    const client = getRedis();
    const data = await client.get(DEFAULT_PROJECT_KEY);
    return data ? JSON.parse(data) : null;
  } catch (error) {
    console.error('Redis get default error:', error);
    return null;
  }
}

export async function setDefaultProject(project: any): Promise<boolean> {
  try {
    const client = getRedis();
    await client.set(DEFAULT_PROJECT_KEY, JSON.stringify(project));
    return true;
  } catch (error) {
    console.error('Redis set default error:', error);
    return false;
  }
}

export async function resetSession(sessionId: string): Promise<boolean> {
  try {
    const client = getRedis();
    const key = `${SESSION_PREFIX}${sessionId}`;
    await client.del(key);
    return true;
  } catch (error) {
    console.error('Redis delete error:', error);
    return false;
  }
}
