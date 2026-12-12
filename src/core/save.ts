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
    if (!parsed || typeof parsed !== 'object') return null;
    const migrated = migrate(parsed);
    if (!migrated) return null;
    return migrated;
  } catch {
    return null;
  }
}

/**
 * 저장 포맷 마이그레이션.
 * v1(M1.5) 세이브에는 M2 의 건물·모집·영웅·장비·정책 필드가 없다.
 * 빈 값으로 채워 이어서 플레이할 수 있게 하고, 알 수 없는 버전은 버린다.
 */
export function migrate(state: GameState): GameState | null {
  if (state.version === STATE_VERSION) return normalize(state);
  if (state.version !== 1) return null;
  const upgraded: GameState = {
    ...state,
    version: STATE_VERSION,
    army: (state.army ?? []).map((squad) => ({ ...squad, heroId: squad.heroId ?? null, equipmentIds: squad.equipmentIds ?? [] })),
    reserve: state.reserve ?? [],
    buildings: state.buildings ?? [],
    recruits: state.recruits ?? [],
    heroes: state.heroes ?? [],
    equipment: state.equipment ?? [],
    policies: state.policies ?? [],
  };
  return normalize(upgraded);
}

function normalize(state: GameState): GameState {
  state.reserve = (state.reserve ?? []).map((squad) => ({ ...squad, heroId: squad.heroId ?? null, equipmentIds: squad.equipmentIds ?? [] }));
  state.army = (state.army ?? []).map((squad) => ({ ...squad, heroId: squad.heroId ?? null, equipmentIds: squad.equipmentIds ?? [] }));
  state.buildings = state.buildings ?? [];
  state.recruits = state.recruits ?? [];
  state.heroes = state.heroes ?? [];
  state.equipment = state.equipment ?? [];
  state.policies = state.policies ?? [];
  if (!state.buildings.some((b) => b.id === 'capital')) {
    state.buildings.push({ id: 'capital', level: 1, buildEndsAt: null });
  }
  return state;
}

export async function hasSave(storage: StorageAdapter): Promise<boolean> {
  const raw = await storage.getItem(SAVE_KEY);
  return !!raw;
}

export async function clearSave(storage: StorageAdapter): Promise<void> {
  await storage.removeItem(SAVE_KEY);
}
