// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { makeUnit, simulateBattle } from '../src/core/battle';
import { mulberry32 } from '../src/core/rng';
import { attachRoster, bannersAt, buildReplayTimeline } from '../src/core/battle-replay';
import { buildReplayArena, replayControllerOf } from '../src/ui/battle-replay-view';
import { getSkin } from '../src/skins';
import type { CombatEffect } from '../src/core/effects';

/** 군기 다시보기: 꽂힌 칸에 깃발이 서고, 맞을 때마다 HP 가 줄고, 부서지면 사라진다. */
function dropBattle() {
  const fx: CombatEffect[] = [{ kind: 'bannerDrop', value: 3, scope: 'unit' }];
  const weak = makeUnit('long_spear', 1, 'defender', 'd', { effects: fx });
  weak.hp = weak.hpMax = 1;
  const killer = makeUnit('long_sword', 6, 'attacker', 'a');
  const back = makeUnit('heavy_shield', 6, 'defender', 'e');
  back.hp = back.hpMax = 99999;
  back.moveRange = 0;
  killer.startCell = { col: 4, row: 6, r: 0 };
  weak.startCell = { col: 4, row: 5, r: 0 };
  back.startCell = { col: 0, row: 0, r: 0 };
  const atk = [killer];
  const def = [weak, back];
  const report = simulateBattle(atk, def, specs.battle, mulberry32(2), { maxRounds: 10 });
  return attachRoster(report, atk, def);
}

describe('군기 다시보기', () => {
  it('타임라인: 꽂힘 시각·HP·세 번 맞고 부서짐', () => {
    const tl = buildReplayTimeline(dropBattle());
    expect(tl.banners).toHaveLength(1);
    const b = tl.banners[0];
    // 공격전 = 왼쪽이 공격 편, 군기는 방어 편 것(row 는 화면 기준 그대로)
    expect(b).toMatchObject({ side: 'defender', left: false, col: 4, row: 5, hpMax: 3 });
    expect(b.hits).toHaveLength(3);
    expect(b.until).toBe(b.hits[2]);
    expect(bannersAt(tl, b.at - 1)).toHaveLength(0);
    expect(bannersAt(tl, b.at).map((x) => x.hp)).toEqual([3]);
    expect(bannersAt(tl, b.hits[0]).map((x) => x.hp)).toEqual([2]);
    expect(bannersAt(tl, b.hits[1]).map((x) => x.hp)).toEqual([1]);
    expect(bannersAt(tl, b.hits[2])).toHaveLength(0);
  });

  it('전장: 깃발 노드가 나타나 HP 를 보이고 부서지면 없어진다', () => {
    const report = dropBattle();
    const tl = buildReplayTimeline(report);
    const b = tl.banners[0];
    const arena = buildReplayArena(getSkin('korea'), report, (_id, fb) => fb, { autoplay: false, restart: true })!;
    document.body.append(arena);
    const ctl = replayControllerOf(arena)!;
    expect(arena.querySelector('.war-banner')).toBeNull();
    ctl.play();
    ctl.advance(b.at + 1);
    const flag = arena.querySelector<HTMLElement>('.war-banner.foe');
    expect(flag?.dataset.hp).toBe('3');
    expect(flag?.style.left).toBe(`${((4 + 0.5) * 100) / 9}%`);
    ctl.advance(b.hits[0] - b.at);
    expect(arena.querySelector<HTMLElement>('.war-banner')?.dataset.hp).toBe('2');
    ctl.skip();
    expect(arena.querySelector('.war-banner')).toBeNull();
    arena.remove();
  });
});
