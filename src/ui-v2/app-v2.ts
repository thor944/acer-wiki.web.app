/**
 * v2 화면 오케스트레이터(1단계: 월드맵).
 *
 * 게임 상태·세이브·규칙 호출은 기존 `App` 이 그대로 맡고, 이 클래스는 **월드맵 화면만** 새 UI 레이어로 그린다.
 * - 월드맵(field): v2 캔버스 렌더러 + 상단/우측/하단 HUD + 타일 정보 카드
 * - 영지 화면(interior)·모달·출정·전투 보고·결과 화면: 기존 UI 를 그대로 띄운다(2단계 이후 교체 예정)
 */
import { advanceTime } from '../core/game';
import { fmtDuration, marchPosition, nowSec, sortieTargets } from '../core/march';
import { BrowserStorage, saveGame } from '../core/save';
import type { GameState } from '../core/types';
import { clampCamera, tileToScreen } from '../core/view';
import { specs } from '../spec';
import { t, uiTheme } from '../skins';
import { App } from '../ui/app';
import { buildBattleOverlay } from '../ui/battle-view';
import { el, span } from '../ui/dom';
import { paletteVars } from '../ui/hud';
import { nextMarchDrawer } from '../ui/hud-layout';
import { buildHudModel, weatherView } from '../ui/model';
import { skinDom, skinText } from '../ui/naming';
import { buildProductionPopup } from '../ui/production-view';
import { buildResultOverlay } from '../ui/result-view';
import { buildBottomHud, buildQueueRail, buildTopHud, patchHud } from './hud';
import { buildRecruitWindow } from './recruit-window';
import { buildTileCard } from './tile-card';
import { garrisonTeams, tileCardModel, worldHudModel, type TileCardButton, type WorldHudModel } from './world-model';
import { renderMarches, renderWorld, type MarchLine } from './world-renderer';

const storage = new BrowserStorage();

export class AppV2 extends App {
  /** 우상단 2×2 메뉴 드롭다운 펼침 */
  private menuOpen = false;

  private isField(): boolean {
    return this.viewMode === 'field';
  }

  private v2HudModel(state: GameState): WorldHudModel {
    const hud = buildHudModel(this.skin, state, weatherView(this.skin, state, this.settings), 'field');
    hud.marchOpen = this.marchOpen;
    return worldHudModel(this.skin, state, hud);
  }

  private hudHandlers() {
    return { action: (id: string) => this.onHudAction(id) };
  }

  // ── 화면 구성

  protected override renderGame(): void {
    const state = this.state;
    if (!state) return;
    if (!this.isField()) {
      super.renderGame();
      return;
    }
    this.stopWeather();
    this.stopMarchAnim();
    this.root.replaceChildren();
    this.marchOpen = nextMarchDrawer(this.marchOpen, { type: 'marches', count: state.marches.length });
    const view = weatherView(this.skin, state, this.settings);

    const wrap = el('div', { className: 'v2-root' });
    // 기존 모달·출정·전투 보고가 쓰는 --ui-* 변수
    wrap.setAttribute('style', paletteVars(uiTheme(this.skin)));
    wrap.dataset.skin = this.skinId;
    const stage = el('div', { className: 'stage v2-stage' });
    stage.dataset.view = 'field';
    stage.dataset.season = view.season.id;
    stage.dataset.phase = state.phase;
    this.stage = stage;
    stage.addEventListener('pointerdown', (event) => {
      const target = event.target as Element | null;
      if (this.marchOpen) {
        const inside = !!target?.closest?.('.march-list, [data-action="toggle-march"]');
        this.applyMarchDrawer({ type: 'pointer', inside });
      }
      if (this.menuOpen && !target?.closest?.('.v2-top-right')) this.setMenu(false);
    });

    const canvas = el('canvas', { className: 'map-canvas v2-map' });
    const marchCanvas = el('canvas', { className: 'march-canvas v2-march' });
    marchCanvas.setAttribute('aria-hidden', 'true');
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.marchCanvas = marchCanvas;
    this.marchCtx = marchCanvas.getContext('2d');
    // v2 월드맵은 날씨 파티클을 쓰지 않는다.
    this.weatherCanvas = null;
    this.weatherCtx = null;

    const model = this.v2HudModel(state);
    stage.append(
      canvas,
      marchCanvas,
      buildTopHud(model, this.hudHandlers(), this.menuOpen),
      buildQueueRail(model, this.hudHandlers()),
      buildBottomHud(model, this.hudHandlers()),
    );
    if (state.phase === 'choose-start') {
      stage.append(el('div', { className: 'v2-hint', textContent: t(this.skin, 'chooseStartHint', '후보를 눌러 거점을 세우세요.') }));
    }
    const marchList = this.buildMarchList();
    if (marchList) stage.append(marchList);

    // 기존 UI 오버레이(2단계 이후 교체)
    if (this.report) {
      stage.append(
        buildBattleOverlay(
          this.skin,
          this.report,
          {
            close: () => {
              this.report = null;
              this.reportOptions = {};
              this.renderGame();
            },
          },
          this.reportOptions,
        ),
      );
    }
    if (state.victory.result && !this.resultDismissed) {
      stage.append(
        buildResultOverlay(this.skin, state.victory.result, state.playerId, {
          newGame: () => this.backToTitle(),
          close: () => {
            this.resultDismissed = true;
            this.renderGame();
          },
        }),
      );
    }
    if (this.dispatch) stage.append(this.buildDispatchNode());
    if (this.production) {
      stage.append(
        buildProductionPopup(this.skin, state, this.production, {
          tab: (resource) => {
            this.production = resource;
            this.renderGame();
          },
          close: () => {
            this.production = null;
            this.renderGame();
          },
        }),
      );
    }
    if (this.panel) stage.append(this.buildModalNode());
    if (this.chestOpen) stage.append(this.buildChestNode());

    wrap.append(stage);
    skinDom(this.skin, wrap);
    this.root.append(wrap);

    this.attachCanvasEvents(canvas);
    this.resize();
    this.observeStageSize(stage);
    this.draw();
    this.drawPopup();
    if (this.toastText) this.showToast(this.toastText, true);
    this.syncTicker();
  }

  // ── 그리기

  protected override draw(): void {
    if (!this.isField()) {
      super.draw();
      return;
    }
    if (this.drawFrame !== null) {
      if (typeof window !== 'undefined') window.cancelAnimationFrame?.(this.drawFrame);
      this.drawFrame = null;
    }
    const canvas = this.canvas;
    const state = this.state;
    if (!canvas || !state) return;
    const view = this.viewport(canvas);
    const g = this.grid();
    this.camera = clampCamera(this.camera, view, g.w, g.h, g.tilePx);
    const ctx = this.ctx;
    if (!ctx) return;
    renderWorld(ctx, state, {
      camera: this.camera,
      viewport: view,
      tilePx: g.tilePx,
      mapW: g.w,
      mapH: g.h,
      selected: state.phase === 'choose-start' ? null : state.selectedTile,
      candidates: state.phase === 'choose-start' ? state.startCandidates : [],
      sortieTargets: this.sortieMode ? sortieTargets(state) : [],
      teams: garrisonTeams(state),
    });
    this.drawMarches();
    this.syncMarchAnim();
  }

  protected override drawMarches(timeMs = clockMs()): void {
    if (!this.isField()) {
      super.drawMarches(timeMs);
      return;
    }
    const canvas = this.marchCanvas;
    const ctx = this.marchCtx;
    const state = this.state;
    if (!canvas || !ctx) return;
    const view = this.viewport(canvas);
    if (typeof ctx.clearRect === 'function') ctx.clearRect(0, 0, view.width, view.height);
    if (!state || state.marches.length === 0) return;
    renderMarches(ctx, this.marchLines(state), { camera: this.camera, viewport: view, tilePx: specs.map.grid.tilePx, timeMs });
  }

  private marchLines(state: GameState): MarchLine[] {
    const now = nowSec(state);
    return state.marches.map((m) => {
      const pos = marchPosition(state, m);
      return {
        id: m.id,
        pos: { x: pos.x, y: pos.y },
        ahead: m.path.filter((wp) => wp.at > now).map((wp) => ({ x: state.tiles[wp.index].x, y: state.tiles[wp.index].y })),
        timer: fmtDuration(Math.max(0, m.arriveAt - now)),
      };
    });
  }

  /** 선택 하이라이트는 캔버스(코너 브래킷)가 그린다. */
  protected override positionHighlight(): void {
    if (!this.isField()) {
      super.positionHighlight();
      return;
    }
    this.stage?.querySelector('.tile-highlight')?.remove();
  }

  // ── 타일 정보 카드

  protected override drawPopup(): void {
    if (!this.isField()) {
      super.drawPopup();
      return;
    }
    const stage = this.stage;
    const state = this.state;
    if (!stage || !state) return;
    stage.querySelector('.v2-tile-card')?.remove();
    if (state.phase !== 'playing') return;
    const model = tileCardModel(this.skin, state, state.selectedTile);
    if (!model) return;
    const card = buildTileCard(model, {
      action: (button, index) => this.onCardAction(button, index),
      close: () => this.closePopup(),
    });
    stage.append(skinDom(this.skin, card));
  }

  private onCardAction(button: TileCardButton, index: number): void {
    if (button.action.startsWith('open:')) {
      this.onHudAction(button.action);
      return;
    }
    this.onTileAction(button.action, index);
  }

  protected override closePopup(): void {
    if (!this.isField()) {
      super.closePopup();
      return;
    }
    if (this.state) this.state.selectedTile = null;
    this.stage?.querySelector('.v2-tile-card')?.remove();
    this.draw();
  }

  /** 카드는 화면에 고정되므로 칸에서 뻗는 팝업 거리는 없다. */
  protected override popupReach(): { left: number; right: number; top: number; bottom: number } {
    if (!this.isField()) return super.popupReach();
    return { left: 0, right: 0, top: 0, bottom: 0 };
  }

  /** 고른 칸이 상단 HUD·하단 HUD·타일 카드·우측 큐에 가리지 않게 할 안전 영역. */
  protected override hudBounds(canvas: HTMLElement): { left: number; right: number; top: number; bottom: number } {
    if (!this.isField()) return super.hudBounds(canvas);
    const box = canvas.getBoundingClientRect();
    const bounds = { left: 8, right: 8, top: 8, bottom: 8 };
    const stage = this.stage;
    if (!stage || box.height <= 0) return bounds;
    for (const node of Array.from(stage.querySelectorAll<HTMLElement>('.v2-top'))) {
      const r = node.getBoundingClientRect();
      if (r.height > 0) bounds.top = Math.max(bounds.top, r.bottom - box.top + 8);
    }
    for (const node of Array.from(stage.querySelectorAll<HTMLElement>('.v2-bottom, .v2-tile-card'))) {
      const r = node.getBoundingClientRect();
      if (r.height > 0) bounds.bottom = Math.max(bounds.bottom, box.bottom - r.top + 8);
    }
    const rail = stage.querySelector<HTMLElement>('.v2-queue')?.getBoundingClientRect();
    if (rail && rail.width > 0) bounds.right = Math.max(bounds.right, box.right - rail.left + 4);
    return bounds;
  }

  // ── HUD 액션

  private setMenu(open: boolean): void {
    this.menuOpen = open;
    const state = this.state;
    const top = this.stage?.querySelector('.v2-top');
    if (!state || !top) return;
    top.replaceWith(skinDom(this.skin, buildTopHud(this.v2HudModel(state), this.hudHandlers(), open)));
  }

  /** `병사 모집` 탭은 v2 창으로, 그 밖의 모달은 기존 화면으로. */
  protected override buildModalNode(): HTMLElement {
    const panel = this.panel;
    if (panel?.id === 'building' && panel.tab === 'recruit' && this.state) {
      return skinDom(
        this.skin,
        buildRecruitWindow(this.panelContext(), {
          act: (action) => this.onModalAction(action),
          tab: (id) => {
            this.panel = { id: 'building', tab: id };
            this.renderGame();
          },
          close: () => this.closePanel(),
        }),
      );
    }
    return super.buildModalNode();
  }

  protected override onHudAction(action: string): void {
    if (action === 'v2:recruit') {
      if (this.menuOpen) this.menuOpen = false;
      this.openPanel('building', 'recruit');
      return;
    }
    if (!this.isField()) {
      super.onHudAction(action);
      return;
    }
    if (action === 'v2:menu') {
      this.setMenu(!this.menuOpen);
      return;
    }
    if (this.menuOpen) this.setMenu(false);
    if (action === 'v2:advance') {
      this.advanceHalfHour();
      return;
    }
    if (action === 'v2:save') {
      const state = this.state;
      if (state) void saveGame(state, storage).then(() => this.showToast('저장했습니다.'));
      return;
    }
    if (action === 'v2:title') {
      this.backToTitle();
      return;
    }
    if (action === 'chest:popup') {
      if ((this.state?.chests ?? []).length === 0) {
        this.showToast(t(this.skin, 'noChest', '받을 보상이 없습니다.'));
        return;
      }
      this.chestOpen = true;
      this.renderGame();
      return;
    }
    super.onHudAction(action);
  }

  /** 기존 `시간 보내기`(30분)와 같은 동작. */
  private advanceHalfHour(): void {
    const state = this.state;
    if (!state) return;
    const hadResult = state.victory.result !== null;
    const beforeRecords = state.invasion.records.length;
    const beforeThreats = state.invasion.threats.length;
    const beforeMarch = this.marchMark();
    advanceTime(state, 30);
    this.noteArrivals(beforeMarch);
    void saveGame(state, storage);
    const record = state.invasion.records[0];
    const defense = state.invasion.records.length > beforeRecords && record;
    if (defense && state.lastReport?.defense) this.report = state.lastReport;
    if (state.victory.result && !hadResult) this.resultDismissed = false;
    this.renderGame();
    if (defense && record) {
      const name = state.factions.find((f) => f.id === record.factionId)?.name ?? record.factionId;
      const at = state.tiles[record.targetIndex];
      this.showToast(record.won ? `방어 성공 — ${name} 격퇴` : `영지 상실 — (${at?.x ?? 0},${at?.y ?? 0}) 함락`);
    } else if (state.invasion.threats.length > beforeThreats) {
      this.showToast('봉수대 경보: 적의 침공이 포착되었습니다.');
    } else if (state.phase === 'defeat') {
      this.showToast('거점이 함락되어 패배했습니다.');
    } else {
      this.showToast(`${t(this.skin, 'endTurn', '시간 보내기')} · 30분`);
    }
  }

  // ── 실시간 갱신 · 토스트

  override tick(): void {
    super.tick();
    const state = this.state;
    const stage = this.stage;
    if (!state || !stage || !this.isField() || !stage.querySelector('.v2-top')) return;
    patchHud(stage, this.v2HudModel(state));
  }

  protected override showToast(text: string, keep = false): void {
    const slot = this.isField() ? this.stage?.querySelector<HTMLElement>('.v2-toast-slot') : null;
    if (!slot) {
      super.showToast(text, keep);
      return;
    }
    this.toastText = text;
    slot.replaceChildren(el('div', { className: 'v2-toast' }, [span(skinText(this.skin, text))]));
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    if (!keep) {
      this.toastTimer = window.setTimeout(() => {
        this.toastText = '';
        slot.replaceChildren();
      }, 2600);
    }
  }

  /** 테스트·디버그용: 지금 선택 칸의 화면 좌표(px). */
  selectedScreenPoint(): { x: number; y: number } | null {
    const state = this.state;
    const canvas = this.canvas;
    if (!state || !canvas || state.selectedTile === null) return null;
    const tile = state.tiles[state.selectedTile];
    return tile ? tileToScreen(tile.x, tile.y, this.camera, this.viewport(canvas), specs.map.grid.tilePx) : null;
  }
}

function clockMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
