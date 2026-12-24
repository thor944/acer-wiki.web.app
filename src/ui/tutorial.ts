import { ownedTiles } from '../core/game';
import type { GameState } from '../core/types';
import { constructingCount } from './model';

/**
 * 첫 대전 튜토리얼(M6 ③).
 * 화면 위 안내 카드가 한 단계씩 할 일을 알려 주고, 플레이어가 실제로 그 일을 하면(게임 상태가 바뀌면) 저절로 다음 단계로 넘어간다.
 * 진행은 세이브가 아니라 UI 설정 저장소(`TUTORIAL_KEY`)에 둔다 — 한 번 끝내면 새 대전에서 다시 나오지 않고,
 * 설정 > `튜토리얼 다시 보기`로 처음부터 다시 볼 수 있다.
 * 이 파일은 순수 함수만 둔다(DOM 은 AppV2 가 그린다).
 */

export const TUTORIAL_KEY = 'acres-game.tutorial';

/** 화면: 월드맵(field) · 본성 안(castle) · 외부 영토 안(holding) */
export type TutorialView = 'field' | 'castle' | 'holding';

/** 단계가 시작될 때 잰 값. 단계 완료는 이 값보다 늘었는지로 판단한다. */
export interface TutorialBase {
  tiles: number;
  marches: number;
  buildLevels: number;
  soldiers: number;
  recruits: number;
  clock: number;
}

export interface TutorialProgress {
  /** 지금 단계 번호(0부터). TUTORIAL_STEPS.length 이상이면 끝 */
  step: number;
  /** 끝냈거나 건너뜀 */
  done: boolean;
  /** 지금 단계가 시작될 때의 값(단계가 바뀌면 다시 잰다) */
  base: TutorialBase | null;
}

export interface TutorialStep {
  id: string;
  title: string;
  text: string;
  /** 이 단계를 끝낸 상태인가. 없으면 [다음] 버튼으로 넘어간다. */
  done?: (state: GameState, view: TutorialView, base: TutorialBase) => boolean;
}

export const NEW_TUTORIAL: TutorialProgress = { step: 0, done: false, base: null };

export function tutorialBase(state: GameState): TutorialBase {
  return {
    tiles: ownedTiles(state).length,
    marches: state.marches.length + (state.marchLog?.length ?? 0),
    buildLevels:
      state.buildings.reduce((n, b) => n + b.level, 0) +
      (state.holdings ?? []).reduce((n, h) => n + h.buildings.reduce((m, b) => m + b.level, 0), 0),
    soldiers: [...state.army, ...state.reserve].reduce((n, q) => n + q.count, 0),
    recruits: state.recruits.length + (state.trainings?.length ?? 0),
    clock: state.clockMinutes,
  };
}

export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  {
    id: 'start',
    title: '거점 세우기',
    text: '지도에 빛나는 후보지 중 한 곳을 눌러 거점(본성)을 세우세요. 거점이 무너지면 대전에서 집니다.',
    done: (state) => state.phase !== 'choose-start',
  },
  {
    id: 'select',
    title: '땅 살펴보기',
    text: '내 땅 테두리 바로 옆의 빈 땅을 눌러 보세요. 정보 카드에 땅 레벨·수비군이 나오고 [진입 | 점령]을 고를 수 있습니다.',
    done: (state) => {
      const i = state.selectedTile;
      return typeof i === 'number' && state.tiles[i]?.owner !== state.playerId;
    },
  },
  {
    id: 'claim',
    title: '땅 넓히기',
    text: '[점령]을 눌러 땅을 차지하세요. 쉬움 땅은 식량만 내면 바로 얻고, 수비군이 있는 땅은 부대가 출정해 싸웁니다.',
    done: (state, _view, base) => ownedTiles(state).length > base.tiles || state.marches.length + (state.marchLog?.length ?? 0) > base.marches,
  },
  {
    id: 'castle',
    title: '본성 들어가기',
    text: '왼쪽 아래 [영지로]를 눌러 본성 안으로 들어가세요.',
    done: (_state, view) => view === 'castle',
  },
  {
    id: 'build',
    title: '건물 짓기',
    text: '본성 마당에서 건물을 골라 짓거나, 본청을 눌러 거점 레벨을 올리세요. 건설은 시간이 지나면 끝납니다.',
    done: (state, _view, base) => constructingCount(state) > 0 || tutorialBase(state).buildLevels > base.buildLevels,
  },
  {
    id: 'recruit',
    title: '병사 모집',
    text: '군영(메뉴 > 병사 모집)에서 병사를 모집하세요. 모은 병사는 부대 편성에서 팀에 넣어 출정합니다.',
    done: (state, _view, base) => {
      const now = tutorialBase(state);
      return now.recruits > base.recruits || now.soldiers > base.soldiers;
    },
  },
  {
    id: 'time',
    title: '시간 보내기',
    text: '메뉴 > [시간 보내기]로 30분을 보내면 건설·모집·자원 생산이 진행됩니다. 행군은 실시간으로 움직입니다.',
    done: (state, _view, base) => state.clockMinutes >= base.clock + 30,
  },
  {
    id: 'finish',
    title: '준비 끝',
    text: '기본은 여기까지입니다. 정치(영주·왕권)는 위쪽 [직할] 표시를, 외교는 본성의 외교 건물을 누르면 열립니다. 자세한 규칙은 메뉴 > [안내]에서 볼 수 있습니다. 다른 세력보다 먼저 유적을 차지해 천하를 통일하세요!',
  },
];

export function normalizeTutorial(raw: unknown): TutorialProgress {
  const src = (raw ?? {}) as Partial<TutorialProgress>;
  const step = Number.isInteger(src.step) && (src.step as number) >= 0 ? (src.step as number) : 0;
  const b = src.base as Partial<TutorialBase> | null | undefined;
  const keys: (keyof TutorialBase)[] = ['tiles', 'marches', 'buildLevels', 'soldiers', 'recruits', 'clock'];
  const base = b && keys.every((k) => typeof b[k] === 'number') ? (b as TutorialBase) : null;
  return { step: Math.min(step, TUTORIAL_STEPS.length), done: src.done === true || step >= TUTORIAL_STEPS.length, base };
}

/**
 * 지금 상태로 진행을 앞으로 민다. 끝낸 단계는 연달아 건너뛰고(한 번에 여러 단계를 해냈을 때),
 * 새 단계에 들어갈 때 기준값을 다시 잰다. 바뀌지 않았으면 같은 객체를 돌려준다.
 */
export function advanceTutorial(progress: TutorialProgress, state: GameState, view: TutorialView): TutorialProgress {
  if (progress.done) return progress;
  let { step, base } = progress;
  let changed = false;
  if (!base) {
    base = tutorialBase(state);
    changed = true;
  }
  while (step < TUTORIAL_STEPS.length) {
    const done = TUTORIAL_STEPS[step].done;
    if (!done || !done(state, view, base)) break;
    step += 1;
    base = tutorialBase(state);
    changed = true;
  }
  if (!changed) return progress;
  return { step, done: step >= TUTORIAL_STEPS.length, base };
}

/** [다음]·[완료] 버튼: 수동 단계(완료 조건 없음)만 넘긴다. */
export function nextTutorialStep(progress: TutorialProgress, state: GameState): TutorialProgress {
  if (progress.done) return progress;
  const step = progress.step + 1;
  return { step, done: step >= TUTORIAL_STEPS.length, base: tutorialBase(state) };
}

export function skipTutorial(progress: TutorialProgress): TutorialProgress {
  return { ...progress, done: true };
}

/** 안내 카드에 그릴 내용(끝났으면 null) */
export interface TutorialCardModel {
  id: string;
  title: string;
  text: string;
  /** "3 / 8" */
  progress: string;
  /** 완료 조건이 없는 단계면 [다음]/[완료] 버튼을 보인다 */
  manual: boolean;
  last: boolean;
}

export function tutorialCard(progress: TutorialProgress): TutorialCardModel | null {
  if (progress.done || progress.step >= TUTORIAL_STEPS.length) return null;
  const step = TUTORIAL_STEPS[progress.step];
  return {
    id: step.id,
    title: step.title,
    text: step.text,
    progress: `${progress.step + 1} / ${TUTORIAL_STEPS.length}`,
    manual: !step.done,
    last: progress.step === TUTORIAL_STEPS.length - 1,
  };
}
