import type { GameState } from './types';
import { STATE_VERSION } from './game';

/** 저장소 추상화: 웹은 localStorage, 앱은 Capacitor Preferences/SQLite 를 끼워 넣는다. */
export interface StorageAdapter {
  getItem(key: string): Promise<string | null> | string | null;
  setItem(key: string, value: string): Promise<void> | void;
  removeItem(key: string): Promise<void> | void;
}

export class MemoryStorage implements StorageAdapter {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

export class BrowserStorage implements StorageAdapter {
  constructor(private readonly keyPrefix = 'acres:') {}
  getItem(key: string): string | null {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(this.keyPrefix + key);
  }
  setItem(key: string, value: string): void {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(this.keyPrefix + key, value);
  }
  removeItem(key: string): void {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(this.keyPrefix + key);
  }
}

export const SAVE_KEY = 'save:current';

export async function saveGame(state: GameState, storage: StorageAdapter): Promise<void> {
  await storage.setItem(SAVE_KEY, JSON.stringify(state));
}

export async function loadGame(storage: StorageAdapter): Promise<GameState | null> {
  const raw = await storage.getItem(SAVE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as GameState;
    if (!parsed || parsed.version !== STATE_VERSION) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function hasSave(storage: StorageAdapter): Promise<boolean> {
  const raw = await storage.getItem(SAVE_KEY);
  return !!raw;
}

export async function clearSave(storage: StorageAdapter): Promise<void> {
  await storage.removeItem(SAVE_KEY);
}
