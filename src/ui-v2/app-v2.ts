/**
 * v2 화면 오케스트레이터(1단계: 월드맵 · 2단계: 영지 안).
 *
 * 게임 상태·세이브·규칙 호출은 기존 `App` 이 그대로 맡고, 이 클래스는 화면만 새 UI 레이어로 그린다.
 * - 월드맵(field): v2 캔버스 렌더러 + 상단/우측/하단 HUD + 타일 정보 카드
 * - 영지 안(본성): v2 성 장면 + 하단 HUD + 건물 정보/건물 목록 창 + 행군 목록/건설 대기열 팝업
 * - 외부 영토·정찰 화면·출정·전투 보고·결과 화면: 기존 UI 를 그대로 띄운다(다음 단계에서 교체 예정)
 */
import { advanceTime } from '../core/game';
import { dispatchArmies, predictBattle, toggleSelection } from '../core/dispatch';
import { claimOpenedChests, openPendingChests, rewardText } from '../core/treasure';
import { proclaimPolicy, resetGovernanceOffer } from '../core/governance';
import { dissolveAllianceWith, giftToFaction, proposeAllianceTo, proposePactTo, proposeTreatyTo } from '../core/embassy';
import type { GiftResource, HostageRank } from '../core/diplomacy';
import { startHeal } from '../core/hospital';
import { jointMarchPosition, marchingJoints, requestJointAttack } from '../core/joint-attack';
import { tradeWithAlly } from '../core/market';
import { startPolicyResearch } from '../core/policy-research';
import { marchCarries, teamKey } from '../core/squads';
import { fmtDuration, marchPosition, nowSec, sortieTargets, squadBase, startRecall, startTransfer } from '../core/march';
import type { BattleReport, GameState } from '../core/types';
import { capitalIndex, isHoldingTile, startHoldingBuild } from '../core/territory';
import { clampCamera, tileToScreen } from '../core/view';
import { specs } from '../spec';
import { rewardLabels, t, uiTheme } from '../skins';
import { App, TOAST_KEEP_MS, TOAST_MS } from '../ui/app';
import { buildBattleOverlay } from '../ui/battle-view';
import { el, patchText, span } from '../ui/dom';
import { paletteVars } from '../ui/hud';
import { nextMarchDrawer } from '../ui/hud-layout';
import { buildHudModel, tileInfo, weatherView } from '../ui/model';
import { skinDom, skinText } from '../ui/naming';
import { buildResultOverlay } from '../ui/result-view';
import { allArmiesModel, chestCardModel, dispatchWindowModel, localArmyModel, productionWindowModel, reportCards, territoryTabModel } from './army-model';
import { buildChestCard, buildDispatchWindow, buildLocalArmyWindow, buildProductionWindow, buildTroopsWindow, type TroopsTabId } from './army-window';
import { soldierCardModel, teamOptions } from './soldier-model';
import { buildSoldierWindow, type SoldierPopup } from './soldier-window';
import { buildBattleScreen } from './battle-screen';
import { equipItem, trainSquadWithScroll, unequipItem } from '../core/management';
import { buildBottomHud, buildQueueRail, buildTopHud, patchHud } from './hud';
import { buildBuildListWindow, buildBuildingInfoWindow } from './building-window';
import { buildGovernanceWindow, governanceUi, governanceWindowModel, resetGovernanceUi } from './governance-window';
import { buildDiplomacyWindow, DIP_FILTERS, diplomacyUi, diplomacyWindowModel, resetDiplomacyUi, type DipFilter } from './diplomacy-window';
import { buildMarketWindow, marketUi, marketWindowModel, resetMarketUi } from './market-window';
import { buildHospitalWindow, hospitalUi, hospitalWindowModel, resetHospitalUi } from './hospital-window';
import { buildDrillWindow, drillUiAction, drillWindowModel, resetDrillUi } from './drill-window';
import { buildHeroHallWindow, heroHallModel, heroHallUiAction, resetHeroHallUi } from './hero-hall-window';
import { buildExclusiveWindow, buildGearWindow, exclusiveWindowModel, gearWindowModel, resetSmithyUi, smithyUiAction } from './smithy-window';
import { buildResearchWindow, researchUi, researchWindowModel, resetResearchUi } from './research-window';
import { buildHoldingScene } from './holding-view';
import { holdingBuildListModel, holdingGarrisonModel, holdingSceneModel } from './holding-model';
import { buildGarrisonWindow } from './garrison-window';
import { buildingInfoModel, buildingTabs, buildListModel, buildQueueModel, castleSceneModel, interiorHudModel, marchListModel } from './interior-model';
import { buildCastleScene, patchCastleTimers, buildInteriorBottom, patchInteriorBottom } from './interior-view';
import { buildBuildQueuePopup, buildMarchListPopup } from './queue-popups';
import { buildRecruitWindow } from './recruit-window';
import { buildTileCard } from './tile-card';
import { garrisonTeams, tileCardModel, worldHudModel, type TileCardButton, type WorldHudModel } from './world-model';
import { renderConstructionSites, renderMarches, renderRoutes, renderWorld, type MarchLine, type RouteLine } from './world-renderer';
import { constructionSites } from './build-motion';
import { worldMapModel } from './world-map-model';
import { setColorVision } from './palette';
import { buildWorldMapWindow } from './world-map-window';
import { buildWheelWindow, WHEEL_SPIN_MS, wheelAngle, wheelUi, wheelWindowModel, resetWheelUi } from './wheel-window';
import { canSpinWheel, spinWheel } from '../core/wheel';
import { buildDelegationWindow, buildRoutePickBar, delegationUi, delegationWindowModel, resetDelegationUi } from './delegation-window';
import { FORECAST_TEXT, canAddTarget, delegationQueues, remainingRoutes, routePoint, setDelegationAutoChest, setDelegationTeams, startDelegation, stopDelegation, type RoutePoint } from '../core/delegation';
import { buildPoliticsWindow, politicsUi, politicsWindowModel, resetPoliticsUi } from './politics-window';
import { proposeAppointment, resolveAppointment, type AppointmentChoice, type SuccessionMarriage } from '../core/politics';
import { answerDemand, answerSuccession, arrangeMarriage, grantLord, pardonRebel, suppressLord, takeHostage, type DemandChoice } from '../core/rebellion';
import { breakTreaty } from '../core/marriage';
import {
  NEW_TUTORIAL,
  TUTORIAL_KEY,
  advanceTutorial,
  nextTutorialStep,
  normalizeTutorial,
  skipTutorial,
  tutorialCard,
  type TutorialProgress,
  type TutorialView,
} from '../ui/tutorial';
import { buildTutorialCard } from './tutorial-card';

/** 건물 창 기능 탭: 거점·병원·예조·저잣거리·관청 · 대장간(장비/전용) · 연병장 · 사당 */
const SHEET_TABS = ['policy', 'heal', 'diplo', 'trade', 'research', 'gear', 'exclusive', 'train', 'heroes'] as const;
type SheetTab = (typeof SHEET_TABS)[number];

/** v2 창·팝업(한 번에 하나). */
export type V2Sheet =
  | { kind: 'info'; id: string; /** 둘째·셋째 탭(SHEET_TABS), 없으면 건물 정보 */ tab?: SheetTab }
  | { kind: 'list'; cell: number | null }
  /** 외부 영토(초소·성주성) 건물 목록 */
  | { kind: 'holding'; index: number }
  /** 외부 영토 주둔 부대(보내기·소환) */
  | { kind: 'garrison'; index: number }
  | { kind: 'marches' }
  | { kind: 'builds' }
  /** 전체 지도(양피지): 노란 핀 좌표 */
  | { kind: 'worldmap'; x: number; y: number }
  /** 정치(영주 분봉): 직할/한도·왕권·임명 건의·영주·신하 */
  | { kind: 'politics' }
  /** 랜덤 돌림판 */
  | { kind: 'wheel' }
  /** 군대 위탁(대기열 1·2·3) */
  | { kind: 'delegate' }
  /** 병사 상태 창(영지 안 군영 병사 · 군대 창 병사 그림을 눌렀을 때) */
  | { kind: 'soldier'; id: string; popup?: SoldierPopup }
  | null;

export class AppV2 extends App {
  /** 우상단 2×2 메뉴 드롭다운 펼침 */
  private menuOpen = false;
  /** 열려 있는 v2 창·팝업 */
  protected sheet: V2Sheet = null;
  /** 지도에서 위탁 경로를 찍는 중(대기열 번호·찍은 지점). 다른 창이나 화면으로 가면 끝난다. */
  private routePick: { state: GameState; queue: number; points: RoutePoint[] } | null = null;
  /** 지금 화면에 붙어 있는 창·모달 노드(남은 시간만 고칠 때 쓴다) */
  private sheetNode: HTMLElement | null = null;
  private panelNode: HTMLElement | null = null;

  /** 본성(영지 안) 화면인가. 외부 영토·정찰 화면은 기존 UI 를 쓴다. */
  private isCastle(): boolean {
    const state = this.state;
    if (this.viewMode !== 'interior' || !state) return false;
    const index = this.territoryIndex ?? capitalIndex(state);
    return index === capitalIndex(state) || index < 0 || !state.tiles[index];
  }

  /** 내 외부 영토(초소·성주성) 안 화면인가. 남의 땅 정찰 화면은 기존 UI 를 쓴다. */
  private isHolding(): boolean {
    const state = this.state;
    if (this.viewMode !== 'interior' || !state || this.territoryIndex === null) return false;
    return isHoldingTile(state, this.territoryIndex);
  }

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

  // ── 튜토리얼(M6 ③): 화면 위 안내 카드. 진행은 UI 저장소(TUTORIAL_KEY)에 둔다.
  private tutorialProgress: TutorialProgress | null = null;

  protected get tutorial(): TutorialProgress {
    if (!this.tutorialProgress) {
      try {
        const raw = globalThis.localStorage?.getItem(TUTORIAL_KEY);
        this.tutorialProgress = normalizeTutorial(raw ? JSON.parse(raw) : null);
      } catch {
        this.tutorialProgress = { ...NEW_TUTORIAL };
      }
    }
    return this.tutorialProgress;
  }

  protected set tutorial(next: TutorialProgress) {
    this.tutorialProgress = next;
    try {
      globalThis.localStorage?.setItem(TUTORIAL_KEY, JSON.stringify(next));
    } catch {
      // 저장할 수 없는 환경이면 이번 실행 동안만 기억한다.
    }
  }

  private tutorialView(): TutorialView {
    return this.isCastle() ? 'castle' : this.isHolding() ? 'holding' : 'field';
  }

  /** 지금 상태로 튜토리얼을 앞으로 밀고, 안내 카드를 다시 그린다. */
  protected syncTutorial(): void {
    const state = this.state;
    const stage = this.stage;
    if (!state) return;
    const next = advanceTutorial(this.tutorial, state, this.tutorialView());
    if (next !== this.tutorial) this.tutorial = next;
    if (!stage) return;
    stage.querySelector('.v2-tutorial')?.remove();
    // 전투 화면·대전 결과·창(모달·v2 창·보물상자) 위에는 띄우지 않는다. 창을 닫으면 다시 그린다.
    if (this.report || state.victory.result || this.panel || this.sheet || this.chestOpen || this.picking()) return;
    const card = tutorialCard(this.tutorial);
    if (card) stage.append(buildTutorialCard(card, (action) => this.onTutorialAction(action)));
  }

  private onTutorialAction(action: 'next' | 'skip'): void {
    const state = this.state;
    if (!state) return;
    if (action === 'skip') {
      this.tutorial = skipTutorial(this.tutorial);
      this.showToast('튜토리얼을 건너뛰었습니다. 설정에서 다시 볼 수 있습니다.');
    } else {
      this.tutorial = nextTutorialStep(this.tutorial, state);
    }
    this.syncTutorial();
  }

  /** 설정 > 튜토리얼 다시 보기 */
  protected override restartTutorial(): void {
    this.tutorial = { ...NEW_TUTORIAL };
    this.closePanel();
    this.syncTutorial();
  }

  /** 접근성: 문서 속성(글자 크기·CSS 색)에 더해 지도·행군 캔버스 편 색도 바꾼다. */
  protected override applyAccessibility(): void {
    super.applyAccessibility();
    setColorVision(this.settings.colorVision);
  }

  // ── 화면 구성

  /** 자동으로 한 번 띄운 상속 재확인(사망한 영주·턴). 닫아도 [상속] 대기 버튼으로 다시 연다. */
  private successionShown = '';

  /** 상속 재확인이 새로 올라오면 정치 창을 띄운다. 전투·결과·다른 창을 보는 중이면 그것을 닫은 뒤에 뜬다. */
  private openPendingSuccession(state: GameState): void {
    const s = state.politics?.pendingSuccession;
    if (!s || state.phase !== 'playing') return;
    const key = `${state.seed}:${s.deadLord.lordId}:${s.turn}`;
    if (this.successionShown === key) return;
    if (this.picking()) return;
    if (this.sheet?.kind !== 'politics' && (this.report || state.victory.result || this.panel || this.sheet || this.chestOpen)) return;
    this.successionShown = key;
    this.menuOpen = false;
    this.sheet = { kind: 'politics' };
  }

  protected override renderGame(): void {
    const state = this.state;
    if (!state) return;
    this.openPendingSuccession(state);
    if (this.isCastle()) {
      this.renderCastle(state);
      return;
    }
    if (this.isHolding()) {
      this.renderHolding(state, this.territoryIndex as number);
      return;
    }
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
    this.appendOverlays(stage, state);
    this.renderRoutePick(stage);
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

  /** 전투 보고·결과·출정·생산량·모달·보물상자(기존 UI) + v2 창·팝업. */
  private appendOverlays(stage: HTMLElement, state: GameState): void {
    // 병사 그림(영지 안 군영 · 군대 창)을 누르면 병사 상태 창
    stage.addEventListener(
      'click',
      (event) => {
        const unit = (event.target as Element | null)?.closest?.<HTMLElement>('.v2-camp-unit[data-soldier], .aw-unit[data-soldier]');
        if (!unit?.dataset.soldier) return;
        event.stopPropagation();
        this.openSheet({ kind: 'soldier', id: unit.dataset.soldier });
      },
      true,
    );
    // 전투: 리플레이가 있으면 v2 전장 화면, 통계 탭·옛 보고는 기존 보고 창
    const battle = this.report && this.reportOptions.replayTab !== 'stats' ? this.buildBattleNode(this.report) : null;
    if (battle) {
      stage.classList.add('is-battle');
      stage.append(battle);
    } else if (this.report) {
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
        buildProductionWindow(this.skin, productionWindowModel(this.skin, state, this.production), {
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
    this.panelNode = this.panel ? this.buildModalNode() : null;
    if (this.panelNode) stage.append(this.panelNode);
    if (this.chestOpen) stage.append(this.buildChestNode());
    const sheet = this.buildSheet(state);
    if (sheet) stage.append(sheet);
    this.sheetNode = sheet;
    this.syncTutorial();
  }

  private buildBattleNode(report: BattleReport): HTMLElement | null {
    const node = buildBattleScreen(
      this.skin,
      report,
      {
        close: () => {
          this.report = null;
          this.reportOptions = {};
          this.renderGame();
        },
        stats: () => {
          this.reportOptions = { replayTab: 'stats' };
          this.renderGame();
        },
      },
      this.reportOptions.restart ? { restart: true } : {},
    );
    // 다시보기는 처음 한 번만 처음부터(다시 그릴 때는 이어서)
    if (this.reportOptions.restart) this.reportOptions = { replayTab: 'field' };
    return node ? skinDom(this.skin, node) : null;
  }

  private buildSoldierSheet(state: GameState, sheet: { id: string; popup?: SoldierPopup }): HTMLElement | null {
    const m = soldierCardModel(this.skin, state, sheet.id);
    if (!m) return null;
    const done = (r: { ok: boolean; reason: string | null }, ok: string) => {
      this.sheet = { kind: 'soldier', id: sheet.id };
      if (r.ok) void this.persist(state);
      this.renderGame();
      this.showToast(r.ok ? ok : (r.reason ?? ''));
    };
    return buildSoldierWindow(this.skin, m, sheet.popup ?? null, teamOptions(this.skin, state, sheet.id), {
      close: () => this.openSheet(null),
      popup: (popup) => this.openSheet({ kind: 'soldier', id: sheet.id, popup }),
      confirm: () => done(trainSquadWithScroll(state, sheet.id), `${m.name} Lv.${m.scroll.to}`),
      equip: (inst) => done(equipItem(state, inst, sheet.id), t(this.skin, 'swEquipped', '장착했습니다.')),
      unequip: (inst) => {
        unequipItem(state, inst);
        done({ ok: true, reason: null }, t(this.skin, 'swUnequipped', '장비를 뺐습니다.'));
      },
      formation: () => {
        this.sheet = null;
        this.openPanel('army');
      },
      soon: () => this.showToast(t(this.skin, 'comingSoon', '준비 중입니다.')),
    });
  }

  // ── 영지 안(본성)

  private renderCastle(state: GameState): void {
    this.stopWeather();
    this.stopMarchAnim();
    this.root.replaceChildren();
    const view = weatherView(this.skin, state, this.settings);
    const wrap = el('div', { className: 'v2-root' });
    wrap.setAttribute('style', paletteVars(uiTheme(this.skin)));
    wrap.dataset.skin = this.skinId;
    const stage = el('div', { className: 'stage v2-stage v2-interior' });
    stage.dataset.view = 'interior';
    stage.dataset.season = view.season.id;
    stage.dataset.phase = state.phase;
    this.stage = stage;
    stage.addEventListener('pointerdown', (event) => {
      const target = event.target as Element | null;
      if (this.menuOpen && !target?.closest?.('.v2-top-right')) this.setMenu(false);
    });
    // 영지 안에는 지도 캔버스가 없다.
    this.canvas = null;
    this.ctx = null;
    this.marchCanvas = null;
    this.marchCtx = null;
    this.weatherCanvas = null;
    this.weatherCtx = null;

    const model = this.v2HudModel(state);
    const handlers = this.interiorHandlers();
    stage.append(
      buildCastleScene(this.skin, castleSceneModel(this.skin, state), handlers),
      buildTopHud(model, this.hudHandlers(), this.menuOpen),
      buildQueueRail({ ...model, queue: model.queue.filter((q) => q.id === 'reward' || q.id === 'wheel' || q.id === 'delegate') }, this.hudHandlers()),
      buildInteriorBottom(interiorHudModel(this.skin, state, model.quest), handlers),
    );
    this.appendOverlays(stage, state);
    wrap.append(stage);
    skinDom(this.skin, wrap);
    this.root.append(wrap);
    if (this.toastText) this.showToast(this.toastText, true);
    this.syncTicker();
  }

  /** 외부 영토(초소·성주성) 안: 본성 화면을 작게 줄인 모양. 하단 HUD 는 본성과 같다. */
  private renderHolding(state: GameState, index: number): void {
    this.stopWeather();
    this.stopMarchAnim();
    this.root.replaceChildren();
    const view = weatherView(this.skin, state, this.settings);
    const wrap = el('div', { className: 'v2-root' });
    wrap.setAttribute('style', paletteVars(uiTheme(this.skin)));
    wrap.dataset.skin = this.skinId;
    const stage = el('div', { className: 'stage v2-stage v2-interior v2-holding' });
    stage.dataset.view = 'interior';
    stage.dataset.season = view.season.id;
    stage.dataset.phase = state.phase;
    this.stage = stage;
    stage.addEventListener('pointerdown', (event) => {
      const target = event.target as Element | null;
      if (this.menuOpen && !target?.closest?.('.v2-top-right')) this.setMenu(false);
    });
    this.canvas = null;
    this.ctx = null;
    this.marchCanvas = null;
    this.marchCtx = null;
    this.weatherCanvas = null;
    this.weatherCtx = null;
    const model = this.v2HudModel(state);
    stage.append(
      buildHoldingScene(this.skin, holdingSceneModel(this.skin, state, index), { open: (i: number) => this.openSheet({ kind: 'holding', index: i }), garrison: (i: number) => this.openSheet({ kind: 'garrison', index: i }) }),
      buildTopHud(model, this.hudHandlers(), this.menuOpen),
      buildInteriorBottom(interiorHudModel(this.skin, state, model.quest), this.interiorHandlers()),
    );
    this.appendOverlays(stage, state);
    wrap.append(stage);
    skinDom(this.skin, wrap);
    this.root.append(wrap);
    if (this.toastText) this.showToast(this.toastText, true);
    this.syncTicker();
  }

  /** 주둔 병력 보내기·소환 결과(행군은 core/march.ts). */
  private onGarrisonMove(result: { ok: boolean; reason: string | null; march: { arriveAt: number; departAt: number } | null }, done: string): void {
    const state = this.state;
    if (!state) return;
    if (!result.ok || !result.march) {
      this.showToast(result.reason ?? '보낼 수 없습니다.');
      return;
    }
    this.sheet = null;
    this.showToast(`${done} · 도착 ${fmtDuration(result.march.arriveAt - result.march.departAt)}`);
    void this.persist(state);
    this.renderGame();
  }

  /** 외부 영토 건물 건설·업그레이드(`hbuild:<칸>:<건물>`). */
  private onHoldingBuild(index: number, id: string): void {
    const state = this.state;
    if (!state) return;
    const result = startHoldingBuild(state, index, id);
    if (!result.ok) {
      this.showToast(result.reason ?? '지을 수 없습니다.');
      return;
    }
    this.showToast(t(this.skin, 'holdingBuildStarted', '건설을 시작했습니다.'));
    void this.persist(state);
    this.renderGame();
  }

  private interiorHandlers() {
    return {
      building: (id: string) => this.openSheet({ kind: 'info', id }),
      lot: (cell: number) => this.openSheet({ kind: 'list', cell }),
      action: (id: string) => this.onHudAction(id),
    };
  }

  protected openSheet(sheet: V2Sheet): void {
    if (this.menuOpen) this.menuOpen = false;
    this.routePick = null;
    if (sheet?.kind !== 'delegate' || this.sheet?.kind !== 'delegate') resetDelegationUi();
    // 다른 창으로 가거나 닫으면 내정·치료 창 안 선택을 잊는다(탭만 오가면 유지).
    const keep = sheet?.kind === 'info' && this.sheet?.kind === 'info' && sheet.id === this.sheet.id;
    if (!keep) {
      resetGovernanceUi();
      resetHospitalUi();
      resetDiplomacyUi();
      resetMarketUi();
      resetResearchUi();
      resetSmithyUi();
      resetDrillUi();
      resetHeroHallUi();
      resetWheelUi();
    }
    this.sheet = sheet;
    this.renderGame();
  }

  private sheetHandlers() {
    return {
      act: (action: string) => {
        if (action.startsWith('build:')) {
          this.sheet = null;
          this.onYardBuild(action.slice('build:'.length));
          return;
        }
        if (action.startsWith('hbuild:')) {
          const [, index, id] = action.split(':');
          this.sheet = null;
          this.onHoldingBuild(Number(index), id);
          return;
        }
        if (this.onSheetAction(action)) return;
        this.onModalAction(action);
      },
      tab: (id: string) => {
        if (id === 'recruit') {
          this.sheet = null;
          this.openPanel('building', 'recruit');
          return;
        }
        const sheet = this.sheet;
        if (sheet?.kind !== 'info') return;
        if (id === 'info') this.openSheet({ kind: 'info', id: sheet.id });
        else {
          const tab = SHEET_TABS.find((x) => x === id);
          if (tab) this.openSheet({ kind: 'info', id: sheet.id, tab });
        }
      },
      close: () => this.openSheet(null),
      soon: (label: string) => this.showToast(label),
      focus: (index: number) => {
        this.sheet = null;
        this.viewMode = 'field';
        this.focusTile(index);
      },
    };
  }

  /**
   * 내정(`gov:*`)·부상병 치료(`heal:*`) 창 동작. 처리했으면 true.
   * 고르기·접기·수량은 화면 상태만 바꾸고, 초기화·반포·치료는 규칙(core)을 부른 뒤 저장한다.
   */
  private onSheetAction(action: string): boolean {
    const state = this.state;
    if (!state) return false;
    const parts = action.split(':');
    const [verb, op] = parts;
    if (verb === 'dip') return this.onDiplomacyAction(state, parts);
    if (verb === 'mkt') return this.onMarketAction(state, parts);
    if (verb === 'smithy' || verb === 'drill' || verb === 'hall') {
      // 고르기만(화면 상태). 제작·재제작·훈련·공봉은 공용 동작(onModalAction)이 처리한다.
      const arg = parts.slice(2).join(':');
      if (verb === 'smithy') smithyUiAction(op, arg);
      else if (verb === 'drill') drillUiAction(op, arg);
      else heroHallUiAction(op, arg);
      this.renderGame();
      return true;
    }
    if (verb !== 'gov' && verb !== 'heal' && verb !== 'research') return false;
    const commit = (result: { ok: boolean; reason: string | null }, done: string): void => {
      if (!result.ok) {
        this.showToast(result.reason ?? '실행할 수 없습니다.');
        return;
      }
      this.showToast(done);
      void this.persist(state);
      this.renderGame();
    };
    if (verb === 'research') {
      if (op === 'start' && parts[2]) {
        commit(startPolicyResearch(state, parts[2]), t(this.skin, 'researchStarted', '정책 연구를 시작했습니다.'));
        return true;
      }
      if (op === 'pick') researchUi.pick = parts[2] ?? null;
      this.renderGame();
      return true;
    }
    if (verb === 'gov') {
      if (op === 'pick') governanceUi.selected = parts[2] ?? null;
      else if (op === 'fold') governanceUi.folded = true;
      else if (op === 'unfold') governanceUi.folded = false;
      else if (op === 'reset') {
        const result = resetGovernanceOffer(state);
        if (result.ok) governanceUi.selected = null;
        commit(result, t(this.skin, 'govResetDone', '후보 3개를 새로 뽑았습니다.'));
        return true;
      } else if (op === 'proclaim') {
        const id = parts[2];
        if (!id) {
          this.showToast(t(this.skin, 'govPickOne', '정책을(를) 하나 선택하세요.'));
          return true;
        }
        const result = proclaimPolicy(state, id);
        if (result.ok) resetGovernanceUi();
        commit(result, t(this.skin, 'govProclaimDone', '정책을 반포했습니다.'));
        return true;
      }
      this.renderGame();
      return true;
    }
    if (op === 'pick') {
      hospitalUi.pick = parts.length >= 4 ? `${parts[2]}:${parts[3]}` : null;
      hospitalUi.count = null;
    } else if (op === 'less' || op === 'more') {
      const m = hospitalWindowModel(state);
      hospitalUi.count = Math.max(1, Math.min(m.maxCount, m.count + (op === 'more' ? 1 : -1)));
    } else {
      const [, soldierId, level, count] = parts;
      const result = startHeal(state, soldierId, Number(level), Number(count));
      if (result.ok) hospitalUi.count = null;
      commit(result, t(this.skin, 'healStarted', '치료를 시작했습니다.'));
      return true;
    }
    this.renderGame();
    return true;
  }

  /** 예조 `외교` 탭 동작(`dip:*`). 고르기·필터·확인 팝업은 화면 상태만, 선물·제안·파기는 규칙(core)을 부른 뒤 저장한다. */
  private onDiplomacyAction(state: GameState, parts: string[]): boolean {
    // 세력 id 에 `:` 가 있어(`ai:3`) 세력 id 는 늘 맨 뒤: `dip:<op>:<id>` · `dip:gift:<자원>:<id>` · `dip:hostage:<등급>:<id>`
    const op = parts[1];
    const twoArgs = op === 'gift' || op === 'hostage';
    const extra = twoArgs ? parts[2] : undefined;
    const id = parts.slice(twoArgs ? 3 : 2).join(':');
    const commit = (result: { ok: boolean; reason: string | null }, done: string): boolean => {
      this.showToast(result.ok ? done : (result.reason ?? '실행할 수 없습니다.'));
      if (result.ok) void this.persist(state);
      this.renderGame();
      return true;
    };
    const name = state.factions.find((f) => f.id === id)?.name ?? id ?? '';
    switch (op) {
      case 'filter':
        if (DIP_FILTERS.includes(id as DipFilter)) diplomacyUi.filter = id as DipFilter;
        diplomacyUi.selected = null;
        break;
      case 'select':
        diplomacyUi.selected = id || null;
        break;
      case 'goto': {
        const index = Number(id);
        if (Number.isInteger(index) && state.tiles[index]) {
          this.sheet = null;
          this.viewMode = 'field';
          this.focusTile(index);
        }
        return true;
      }
      case 'gift':
        return commit(giftToFaction(state, id, extra as GiftResource), `${name}에 선물을 보냈습니다.`);
      case 'pact':
        return commit(proposePactTo(state, id), `${name}과(와) 불가침 조약을 맺었습니다.`);
      case 'ally':
        return commit(proposeAllianceTo(state, id), `${name}과(와) 동맹을 맺었습니다.`);
      case 'marriage':
        return commit(proposeTreatyTo(state, id, 'marriage'), `${name}과(와) 혼인 동맹을 맺었습니다.`);
      case 'hostage':
        return commit(proposeTreatyTo(state, id, 'hostage', (extra === 'heir' ? 'heir' : 'branch') as HostageRank), `${name}과(와) 인질 동맹을 맺었습니다.`);
      case 'dissolve':
      case 'break':
        diplomacyUi.confirm = id || null;
        diplomacyUi.confirmKind = op;
        break;
      case 'dissolve-yes':
        diplomacyUi.confirm = null;
        return commit(dissolveAllianceWith(state, id), `${name}과(와) 동맹을 파기했습니다.`);
      case 'break-yes':
        // 정치 4단계: 혼인·인질 조약만 깬다(파혼·인질 조약 파기 대가)
        diplomacyUi.confirm = null;
        diplomacyUi.confirmKind = 'dissolve';
        return commit(breakTreaty(state, id), `${name}과(와)의 조약을 파기했습니다.`);
      case 'cancel':
        diplomacyUi.confirm = null;
        diplomacyUi.confirmKind = 'dissolve';
        break;
      case 'joint': {
        // `dip:joint:<칸>|<동맹 id>`
        const [cell, allyId] = id.split('|');
        const result = requestJointAttack(state, allyId ?? '', Number(cell));
        const allyName = state.factions.find((f) => f.id === allyId)?.name ?? allyId ?? '';
        return commit(result, result.accepted ? `${allyName}이(가) 공동 공격을 받아들였습니다.` : `${allyName}이(가) 공동 공격 요청을 거절했습니다.`);
      }
      default:
        return false;
    }
    this.renderGame();
    return true;
  }

  /** 저잣거리 `거래` 탭 동작(`mkt:*`). */
  private onMarketAction(state: GameState, parts: string[]): boolean {
    // `mkt:<op>:<값>` · `mkt:go:<내는 품목>:<수량>:<받는 품목>:<세력 id>`(세력 id 에 `:` 가 있어 맨 뒤)
    const op = parts[1];
    const a = op === 'go' ? parts[2] : parts.slice(2).join(':');
    const [b, c] = [parts[3], parts[4]];
    const d = parts.slice(5).join(':');
    const model = () => marketWindowModel(this.skin, state);
    switch (op) {
      case 'ally':
        marketUi.ally = a ?? null;
        marketUi.amount = null;
        break;
      case 'give':
        if (a) {
          if (a === marketUi.want) marketUi.want = marketUi.give;
          marketUi.give = a;
          marketUi.amount = null;
        }
        break;
      case 'want':
        if (a && a !== marketUi.give) {
          marketUi.want = a;
          marketUi.amount = null;
        }
        break;
      case 'amt':
        marketUi.amount = Math.max(1, Math.floor(Number(a) || 1));
        break;
      case 'less':
      case 'more': {
        const m = model();
        marketUi.amount = Math.max(1, m.amount + (op === 'more' ? m.step : -m.step));
        break;
      }
      case 'max': {
        const m = model();
        if (m.max > 0) marketUi.amount = m.max;
        break;
      }
      case 'embassy':
        this.openSheet({ kind: 'info', id: 'embassy', tab: 'diplo' });
        return true;
      case 'go': {
        const result = tradeWithAlly(state, d, a, Number(b), c);
        this.showToast(result.ok ? '거래했습니다.' : (result.reason ?? '거래할 수 없습니다.'));
        if (result.ok) {
          marketUi.amount = null;
          void this.persist(state);
        }
        break;
      }
      default:
        return false;
    }
    this.renderGame();
    return true;
  }

  /** 정치 창 동작(`pol:accept|defer|reject`): 규칙(core)을 부른 뒤 저장한다. */
  private onPoliticsAction(state: GameState, action: string): void {
    const [, op, id] = action.split(':');
    if (op === 'purge' || op === 'purge-no') {
      politicsUi.confirmPurge = op === 'purge' ? (id ?? null) : null;
      this.renderGame();
      return;
    }
    if (op === 'purge-yes' && id) {
      politicsUi.confirmPurge = null;
      const war = !!state.politics?.rebellion?.war;
      const result = suppressLord(state, id);
      const started = !war && !!state.politics?.rebellion?.war;
      this.showToast(
        result.ok
          ? started
            ? t(this.skin, 'polSuppressStarted', '영주가 영지 병력으로 맞섭니다 — 토벌전이 시작되었습니다.')
            : t(this.skin, 'polPurged', '영주를 숙청하고 영지를 거두었습니다.')
          : (result.reason ?? '실행할 수 없습니다.'),
      );
      if (result.ok) void this.persist(state);
      this.renderGame();
      return;
    }
    if (op === 'succession') {
      if (id !== 'inherit' && id !== 'reclaim') return;
      const result = answerSuccession(state, id, action.split(':')[3] as SuccessionMarriage | undefined);
      this.showToast(result.ok ? (state.log[state.log.length - 1]?.text ?? t(this.skin, 'done', '완료')) : (result.reason ?? '실행할 수 없습니다.'));
      void this.persist(state);
      this.renderGame();
      return;
    }
    // 3단계 반란: 파벌 요구 응답 · 하사 · 정략혼 · 숙위 · 사면 · 매수
    const rebellionOps: Record<string, () => { ok: boolean; reason: string | null }> = {
      demand: () => answerDemand(state, id as DemandChoice),
      grant: () => grantLord(state, id ?? ''),
      marry: () => arrangeMarriage(state, id ?? ''),
      hostage: () => takeHostage(state, id ?? ''),
      amnesty: () => pardonRebel(state, id ?? '', 'amnesty'),
      bribe: () => pardonRebel(state, id ?? '', 'bribe'),
    };
    if (op in rebellionOps) {
      if (op === 'demand' && id !== 'concede' && id !== 'marry' && id !== 'refuse') return;
      const result = rebellionOps[op]();
      const last = state.log[state.log.length - 1]?.text;
      this.showToast(result.ok ? (last ?? t(this.skin, 'done', '완료')) : (result.reason ?? '실행할 수 없습니다.'));
      if (result.ok) void this.persist(state);
      this.renderGame();
      return;
    }
    const choice = action.split(':')[1] as AppointmentChoice;
    if (choice !== 'accept' && choice !== 'defer' && choice !== 'reject') return;
    const result = resolveAppointment(state, choice);
    if (!result.ok) {
      this.showToast(result.reason ?? '실행할 수 없습니다.');
    } else {
      const done = { accept: t(this.skin, 'polAccepted', '영주로 임명했습니다.'), defer: t(this.skin, 'polDeferred', '임명을 보류했습니다.'), reject: t(this.skin, 'polRejected', '임명을 거부했습니다.') };
      this.showToast(done[choice]);
      void this.persist(state);
    }
    this.renderGame();
  }

  /** 열려 있는 v2 창·팝업 DOM(없으면 null). */
  private buildSheet(state: GameState): HTMLElement | null {
    const sheet = this.sheet;
    if (!sheet) return null;
    const h = this.sheetHandlers();
    switch (sheet.kind) {
      case 'info':
        if (sheet.tab === 'policy') return skinDom(this.skin, buildGovernanceWindow(this.skin, governanceWindowModel(this.skin, state), buildingTabs(sheet.id, state), h));
        if (sheet.tab === 'diplo') return skinDom(this.skin, buildDiplomacyWindow(this.skin, diplomacyWindowModel(this.skin, state), buildingTabs(sheet.id, state), h));
        if (sheet.tab === 'trade') return skinDom(this.skin, buildMarketWindow(this.skin, marketWindowModel(this.skin, state), buildingTabs(sheet.id, state), h));
        if (sheet.tab === 'heal') return skinDom(this.skin, buildHospitalWindow(this.skin, hospitalWindowModel(state), buildingTabs(sheet.id, state), h));
        if (sheet.tab === 'research') return skinDom(this.skin, buildResearchWindow(this.skin, researchWindowModel(this.skin, state), buildingTabs(sheet.id, state), h));
        if (sheet.tab === 'gear') return skinDom(this.skin, buildGearWindow(this.skin, gearWindowModel(this.skin, state), buildingTabs(sheet.id, state), h));
        if (sheet.tab === 'exclusive') return skinDom(this.skin, buildExclusiveWindow(this.skin, exclusiveWindowModel(this.skin, state), buildingTabs(sheet.id, state), h));
        if (sheet.tab === 'train') return skinDom(this.skin, buildDrillWindow(this.skin, drillWindowModel(this.skin, state), buildingTabs(sheet.id, state), h));
        if (sheet.tab === 'heroes') return skinDom(this.skin, buildHeroHallWindow(this.skin, heroHallModel(this.skin, state), buildingTabs(sheet.id, state), h));
        return skinDom(this.skin, buildBuildingInfoWindow(this.skin, buildingInfoModel(this.skin, state, sheet.id), h));
      case 'list':
        return skinDom(this.skin, buildBuildListWindow(this.skin, buildListModel(this.skin, state, sheet.cell), h));
      case 'garrison':
        return skinDom(
          this.skin,
          buildGarrisonWindow(this.skin, holdingGarrisonModel(this.skin, state, sheet.index), {
            send: (index, soldierId, count) => this.onGarrisonMove(startTransfer(state, index, soldierId, count), `${count}기를 보냈습니다`),
            recall: (index) => this.onGarrisonMove(startRecall(state, index), '본성으로 소환합니다'),
            close: () => this.openSheet(null),
          }),
        );
      case 'holding':
        return skinDom(
          this.skin,
          buildBuildListWindow(this.skin, holdingBuildListModel(this.skin, state, sheet.index), h, {
            title: holdingSceneModel(this.skin, state, sheet.index).title,
            action: (id) => `hbuild:${sheet.index}:${id}`,
            goLabel: (c) => (/ Lv\.\d+$/.test(c.name) ? t(this.skin, 'upgrade', '업그레이드') : t(this.skin, 'construct', '건설')),
          }),
        );
      case 'marches':
        if (state.marches.length === 0) return null;
        return skinDom(
          this.skin,
          buildMarchListPopup(this.skin, marchListModel(this.skin, state, (i) => tileInfo(this.skin, state, i)?.title.replace(/ Lv\.\d+$/, '') ?? ''), h),
        );
      case 'builds':
        return skinDom(this.skin, buildBuildQueuePopup(this.skin, buildQueueModel(this.skin, state), h));
      case 'worldmap':
        return skinDom(
          this.skin,
          buildWorldMapWindow(
            this.skin,
            worldMapModel(this.skin, state),
            { pin: { x: sheet.x, y: sheet.y }, camera: this.camera, terrain: state.tiles.map((tile) => tile.terrain) },
            {
              pin: (x, y) => {
                if (this.sheet?.kind === 'worldmap') this.sheet = { kind: 'worldmap', x, y };
              },
              view: (x, y) => {
                this.sheet = null;
                this.camera = { ...this.camera, x, y };
                if (state.phase !== 'choose-start') state.selectedTile = null;
                this.renderGame();
              },
              close: () => this.openSheet(null),
            },
          ),
        );
      case 'politics':
        return skinDom(
          this.skin,
          buildPoliticsWindow(this.skin, politicsWindowModel(this.skin, state), {
            act: (action) => this.onPoliticsAction(state, action),
            close: () => {
              resetPoliticsUi();
              this.openSheet(null);
            },
          }),
        );
      case 'wheel':
        return skinDom(this.skin, buildWheelWindow(this.skin, wheelWindowModel(this.skin, state), { spin: () => this.spinWheel(state), close: () => this.openSheet(null) }));
      case 'delegate':
        return skinDom(this.skin, buildDelegationWindow(this.skin, delegationWindowModel(this.skin, state), { act: (a) => this.onDelegationAction(state, a), close: () => this.openSheet(null) }));
      case 'soldier': {
        const node = this.buildSoldierSheet(state, sheet);
        return node ? skinDom(this.skin, node) : null;
      }
      default:
        return null;
    }
  }

  // ── 군대 위탁(대기열)

  private picking(): boolean {
    return this.routePick !== null && this.routePick.state === this.state && this.isField();
  }

  private onDelegationAction(state: GameState, action: string): void {
    const [op, arg] = action.split(':');
    const queue = delegationUi.tab;
    const done = (r: { ok: boolean; reason: string | null }, text: string): void => {
      if (r.ok) void this.persist(state);
      this.renderGame();
      if (!r.ok || text) this.showToast(r.ok ? text : (r.reason ?? '실행할 수 없습니다.'));
    };
    if (op === 'tab') {
      delegationUi.tab = Number(arg);
      resetDelegationUi();
    } else if (op === 'view') {
      delegationUi.view = arg as typeof delegationUi.view;
      if (arg === 'teams') delegationUi.teams = [...delegationQueues(state)[queue].teams];
    } else if (op === 'team') {
      const on = delegationUi.teams.includes(arg);
      delegationUi.teams = on ? delegationUi.teams.filter((id) => id !== arg) : [...delegationUi.teams, arg];
    } else if (op === 'teams-ok') {
      const r = setDelegationTeams(state, queue, delegationUi.teams);
      if (r.ok) resetDelegationUi();
      done(r, '');
      return;
    } else if (op === 'chest') {
      setDelegationAutoChest(state, queue, !delegationQueues(state)[queue].autoChest);
      void this.persist(state);
    } else if (op === 'stop') {
      done(stopDelegation(state, queue), `대기열 ${queue + 1} 위탁을 멈췄습니다. 이미 떠난 팀은 그대로 도착합니다.`);
      return;
    } else if (op === 'pick') {
      this.startRoutePick(state, queue);
      return;
    }
    this.renderGame();
  }

  /** 창을 닫고 월드맵에서 지점을 찍게 한다. 카메라는 팀이 서 있는 곳으로 옮긴다. */
  private startRoutePick(state: GameState, queue: number): void {
    const home = this.routeStart(state, queue);
    this.sheet = null;
    this.panel = null;
    this.viewMode = 'field';
    this.territoryIndex = null;
    this.sortieMode = false;
    state.selectedTile = null;
    this.routePick = { state, queue, points: [] };
    if (home) this.camera = { x: home.x, y: home.y, zoom: Math.max(1.1, this.camera.zoom) };
    this.renderGame();
  }

  /** 대기열 첫 팀이 서 있는 칸(없으면 거점). */
  private routeStart(state: GameState, queue: number): { x: number; y: number } | null {
    const first = state.army.find((s) => teamKey(s) === delegationQueues(state)[queue].teams[0]);
    return state.tiles[first ? squadBase(state, first) : capitalIndex(state)] ?? null;
  }

  protected override selectTile(index: number): void {
    const pick = this.routePick;
    const state = this.state;
    if (!pick || !state || !this.picking()) {
      super.selectTile(index);
      return;
    }
    const check = canAddTarget(state, pick.points.map((p) => p.index), index);
    if (!check.ok) {
      this.showToast(check.reason ?? '찍을 수 없는 칸입니다.');
      return;
    }
    const prev = pick.points[pick.points.length - 1]?.index ?? null;
    pick.points.push(routePoint(state, delegationQueues(state)[pick.queue].teams, prev, index));
    this.refreshRoutePick();
  }

  private refreshRoutePick(): void {
    if (this.stage) this.renderRoutePick(this.stage);
    this.drawMarches();
  }

  private renderRoutePick(stage: HTMLElement): void {
    stage.querySelector('.v2-dlg-pick')?.remove();
    const pick = this.picking() ? this.routePick : null;
    stage.classList.toggle('is-picking', pick !== null);
    if (!pick) return;
    const bar = buildRoutePickBar(this.skin, pick.queue, pick.points, {
      undo: () => {
        pick.points.pop();
        this.refreshRoutePick();
      },
      cancel: () => this.openSheet({ kind: 'delegate' }),
      confirm: () => this.confirmRoute(pick),
    });
    stage.append(skinDom(this.skin, bar));
  }

  private confirmRoute(pick: { state: GameState; queue: number; points: RoutePoint[] }): void {
    const result = startDelegation(pick.state, pick.queue, pick.points.map((p) => p.index));
    if (!result.ok) {
      this.showToast(result.reason ?? '시작할 수 없습니다.');
      return;
    }
    this.routePick = null;
    void this.persist(pick.state);
    this.renderGame();
    const q = delegationQueues(pick.state)[pick.queue];
    this.showToast(q.note ? `대기열 ${pick.queue + 1}: ${q.note}` : `대기열 ${pick.queue + 1} 출발 · ${pick.points.length}곳`);
  }

  /** 지도에 그릴 위탁 경로: 찍는 중인 것 + 실행 중인 대기열의 남은 지점. */
  private routeLines(state: GameState): RouteLine[] {
    const xy = (i: number) => ({ x: state.tiles[i].x, y: state.tiles[i].y });
    const lines: RouteLine[] = remainingRoutes(state).map((r) => ({ from: null, points: r.points.map((p) => ({ ...xy(p.index), no: p.no })) }));
    const pick = this.picking() ? this.routePick : null;
    if (pick && pick.points.length > 0) {
      lines.push({
        from: this.routeStart(state, pick.queue),
        points: pick.points.map((p, i) => ({ ...xy(p.index), no: i + 1, label: p.seconds === null ? '길 없음' : FORECAST_TEXT[p.forecast], bad: p.seconds === null || p.forecast === 'lose' })),
      });
    }
    return lines;
  }

  /** 돌림판 한 번: 보상은 누를 때 바로 주고 저장한다. 회전이 끝나면 결과를 보여 준다. */
  private spinWheel(state: GameState): void {
    if (wheelUi.spin) return;
    const check = canSpinWheel(state);
    const from = wheelUi.angle;
    const result = spinWheel(state);
    if (!result) {
      this.showToast(check.reason ?? '돌릴 수 없습니다.');
      return;
    }
    void this.persist(state);
    const spin = { from, to: wheelAngle(from, result.slot), startedAt: Date.now() };
    wheelUi.result = result;
    wheelUi.spin = spin;
    wheelUi.angle = spin.to;
    this.renderGame();
    const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.setTimeout(
      () => {
        if (wheelUi.spin !== spin) return;
        wheelUi.spin = null;
        if (this.state === state && this.sheet?.kind === 'wheel') this.renderGame();
      },
      calm ? 0 : WHEEL_SPIN_MS,
    );
  }

  /** v2 월드맵은 기존 행군 드로어 대신 `행군 목록` 팝업을 쓴다. */
  protected override buildMarchList(): HTMLElement | null {
    return null;
  }

  protected override setView(mode: 'field' | 'interior'): void {
    this.sheet = null;
    this.routePick = null;
    super.setView(mode);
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
      label: (text) => skinText(this.skin, text),
      camera: this.camera,
      viewport: view,
      tilePx: g.tilePx,
      mapW: g.w,
      mapH: g.h,
      selected: state.phase === 'choose-start' ? null : state.selectedTile,
      candidates: state.phase === 'choose-start' ? state.startCandidates : [],
      sortieTargets: this.sortieMode ? sortieTargets(state) : [],
      teams: garrisonTeams(state),
      onArtReady: () => this.draw(),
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
    if (!state) return;
    const opts = { camera: this.camera, viewport: view, tilePx: specs.map.grid.tilePx, timeMs };
    // 건설 현장(망치질)은 행군 대열 아래에 그린다.
    const sites = constructionSites(state);
    if (sites.length > 0) renderConstructionSites(ctx, state, sites, opts);
    const routes = this.routeLines(state);
    if (routes.length > 0) renderRoutes(ctx, routes, opts);
    if (state.marches.length === 0 && marchingJoints(state).length === 0) return;
    renderMarches(ctx, this.marchLines(state), opts);
  }

  /** v2 월드맵은 짓는 중인 칸의 망치질도 움직인다. */
  protected override hasMapMotion(state: GameState): boolean {
    if (!this.isField()) return super.hasMapMotion(state);
    return super.hasMapMotion(state) || constructionSites(state).length > 0;
  }

  private marchLines(state: GameState): MarchLine[] {
    const now = nowSec(state);
    const own: MarchLine[] = state.marches.map((m) => {
      const pos = marchPosition(state, m);
      const tileXY = (i: number) => ({ x: state.tiles[i].x, y: state.tiles[i].y });
      const troops = (m.usesArmy ? state.army.filter((q) => marchCarries(m, teamKey(q))) : m.troops).reduce((n, s) => n + s.count, 0);
      return {
        id: m.id,
        pos: { x: pos.x, y: pos.y },
        ahead: m.path.filter((wp) => wp.at > now).map((wp) => tileXY(wp.index)),
        trail: [...m.path.filter((wp) => wp.at <= now).map((wp) => tileXY(wp.index)), { x: pos.x, y: pos.y }],
        troops,
        battle: m.kind === 'attack' || m.kind === 'claim',
        timer: fmtDuration(Math.max(0, m.arriveAt - now)),
      };
    });
    // 공동 공격으로 가는 동맹 군대: 같은 행군 모션, 파란색.
    const allies: MarchLine[] = [];
    for (const j of marchingJoints(state)) {
      const pos = jointMarchPosition(state, j);
      const goal = state.tiles[j.targetIndex];
      if (!pos) continue;
      const ally = state.factions.find((f) => f.id === j.allyId)?.name ?? j.allyId;
      const from = state.tiles[j.fromIndex ?? j.targetIndex] ?? goal;
      allies.push({ id: -j.id, pos: { x: pos.x, y: pos.y }, ahead: [{ x: goal.x, y: goal.y }], trail: [{ x: from.x, y: from.y }, { x: pos.x, y: pos.y }], troops: j.troops, battle: true, timer: `${ally} ${fmtDuration(Math.max(0, j.arriveAt - now))}`, tone: 'ally' });
    }
    return [...own, ...allies];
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
    stage.querySelector('.popup')?.remove();
    // 칸 고르기는 화면 전체를 다시 그리지 않으므로 여기서 튜토리얼('땅 살펴보기')을 민다.
    this.syncTutorial();
    if (state.phase !== 'playing') return;
    const model = tileCardModel(this.skin, state, state.selectedTile);
    if (!model) return;
    const tile = state.tiles[model.index];
    const g = this.grid();
    const p = tileToScreen(tile.x, tile.y, this.camera, this.viewport(stage), g.tilePx);
    const card = buildTileCard(model, { x: p.x, y: p.y, cell: g.tilePx * this.camera.zoom }, {
      action: (button, index) => this.onCardAction(button, index),
      close: () => this.closePopup(),
    });
    stage.append(skinDom(this.skin, card));
  }

  private onCardAction(button: TileCardButton, index: number): void {
    if (button.action.startsWith('pol:appoint:')) {
      const result = proposeAppointment(this.state!, index);
      if (!result.ok) {
        this.showToast(result.reason ?? '임명할 수 없습니다.');
        return;
      }
      this.openSheet({ kind: 'politics' });
      return;
    }
    if (button.action === 'v2:politics') {
      this.openSheet({ kind: 'politics' });
      return;
    }
    if (button.action.startsWith('diplo:')) {
      const factionId = button.action.slice('diplo:'.length);
      this.openSheet({ kind: 'info', id: 'embassy', tab: 'diplo' });
      diplomacyUi.selected = factionId;
      diplomacyUi.target = index;
      this.renderGame();
      return;
    }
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
    this.stage?.querySelector('.popup')?.remove();
    this.draw();
  }

  /** 고른 칸과 팝업이 상단 자원 바·하단 버튼에 가리지 않게 할 안전 영역. */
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
    for (const node of Array.from(stage.querySelectorAll<HTMLElement>('.v2-bottom-dock, .v2-home'))) {
      const r = node.getBoundingClientRect();
      if (r.height > 0) bounds.bottom = Math.max(bounds.bottom, box.bottom - r.top + 8);
    }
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

  /** `병사 모집` 탭·군대 창은 v2 창으로, 그 밖의 모달은 기존 화면으로. */
  protected override buildModalNode(): HTMLElement {
    const panel = this.panel;
    if (panel?.id === 'troops' && this.state) return skinDom(this.skin, this.buildArmyWindow(this.state, panel.tab));
    if (panel?.id === 'building' && panel.tab === 'recruit' && this.state) {
      return skinDom(
        this.skin,
        buildRecruitWindow(this.panelContext(), {
          act: (action) => this.onModalAction(action),
          tab: (id) => {
            if (id === 'building') {
              this.panel = null;
              this.openSheet({ kind: 'info', id: 'barracks' });
              return;
            }
            this.panel = { id: 'building', tab: id };
            this.renderGame();
          },
          close: () => this.closePanel(),
          soon: () => this.showToast(t(this.skin, 'comingSoon', '준비 중입니다.')),
        }),
      );
    }
    return super.buildModalNode();
  }

  // ── 군대 화면(3단계: army-window.ts)

  /** 군대 창: 탭 `armies`·`territory`·`reports`, `local`·`local:attack` = 현재 지역의 군대. */
  private buildArmyWindow(state: GameState, tab = 'armies'): HTMLElement {
    const common = {
      focus: (index: number) => {
        this.panel = null;
        this.panelHistory = [];
        this.viewMode = 'field';
        this.focusTile(index);
      },
      chest: () => this.onModalAction('chest:popup'),
      soon: (label: string) => this.showToast(label),
      formation: () => this.openPanel('army'),
      close: () => this.closePanel(),
    };
    if (tab.startsWith('local')) {
      const index = this.territoryIndex !== null && this.territoryIndex >= 0 ? this.territoryIndex : capitalIndex(state);
      const side = tab === 'local:attack' ? 'attack' : 'defense';
      return buildLocalArmyWindow(this.skin, localArmyModel(this.skin, state, index, side), {
        ...common,
        side: (next) => {
          this.panel = { id: 'troops', tab: next === 'attack' ? 'local:attack' : 'local' };
          this.renderGame();
        },
      });
    }
    const id: TroopsTabId = tab === 'territory' || tab === 'reports' ? tab : 'armies';
    return buildTroopsWindow(
      this.skin,
      {
        tab: id,
        ...(id === 'armies' ? { armies: allArmiesModel(this.skin, state) } : {}),
        ...(id === 'territory' ? { territory: territoryTabModel(this.skin, state) } : {}),
        ...(id === 'reports' ? { reports: reportCards(this.skin, state) } : {}),
      },
      {
        ...common,
        tab: (next) => {
          this.panel = { id: 'troops', tab: next };
          this.renderGame();
        },
        report: (mode, reportId) => this.onModalAction(`report:${mode}:${reportId}`),
        shortcut: (target) => this.onTerritoryShortcut(target),
      },
    );
  }

  /** `군대 선택`(출정) 창 — 동작(토글·예측·확인)은 기존 App 과 같다. */
  protected override buildDispatchNode(): HTMLElement {
    const state = this.state;
    const view = this.dispatch;
    if (!state || !view) return el('div');
    const redraw = (patch: Partial<typeof view> | null) => {
      this.dispatch = patch && this.dispatch ? { ...this.dispatch, ...patch } : null;
      this.renderGame();
    };
    return skinDom(
      this.skin,
      buildDispatchWindow(this.skin, dispatchWindowModel(this.skin, state, view.index, view.selected), view.prediction, {
        toggle: (armyId) => redraw({ selected: toggleSelection(dispatchArmies(state, view.index), view.selected, armyId) }),
        confirm: () => this.confirmDispatch(),
        predict: () => redraw({ prediction: predictBattle(state, view.index, undefined, view.selected) }),
        closePrediction: () => redraw({ prediction: null }),
        close: () => redraw(null),
        focus: (index) => {
          this.dispatch = null;
          this.focusTile(index);
        },
        soon: (label) => this.showToast(label),
        formation: () => {
          this.dispatch = null;
          this.openPanel('army');
        },
      }),
    );
  }

  /** 보물상자 카드(열기 → 수령) — 동작은 기존 App 과 같다. */
  protected override buildChestNode(): HTMLElement {
    const state = this.state;
    if (!state) return el('div');
    return skinDom(
      this.skin,
      buildChestCard(this.skin, chestCardModel(this.skin, state), {
        open: () => {
          openPendingChests(state);
          void this.persist(state);
          this.renderGame();
        },
        claim: () => {
          const result = claimOpenedChests(state);
          this.chestOpen = false;
          void this.persist(state);
          if (result.claimed > 0) this.showToast(`보물상자 ${result.claimed}개 수령 · ${rewardText(result.rewards, rewardLabels(this.skin))}`);
          this.renderGame();
        },
        close: () => {
          this.chestOpen = false;
          this.renderGame();
        },
      }),
    );
  }

  protected override onHudAction(action: string): void {
    if (action === 'v2:local-army') {
      if (this.menuOpen) this.menuOpen = false;
      this.openPanel('troops', 'local');
      return;
    }
    if (action === 'v2:recruit') {
      if (this.menuOpen) this.menuOpen = false;
      this.openPanel('building', 'recruit');
      return;
    }
    if (action === 'toggle-march' || action === 'v2:marches') {
      if ((this.state?.marches.length ?? 0) === 0) {
        this.showToast(t(this.skin, 'noMarch', '진행 중인 행군이 없습니다.'));
        return;
      }
      this.openSheet(this.sheet?.kind === 'marches' ? null : { kind: 'marches' });
      return;
    }
    if (action === 'v2:worldmap') {
      const cam = this.camera;
      this.openSheet(this.sheet?.kind === 'worldmap' ? null : { kind: 'worldmap', x: Math.round(cam.x), y: Math.round(cam.y) });
      return;
    }
    if (action === 'v2:politics') {
      if (this.menuOpen) this.menuOpen = false;
      this.openSheet(this.sheet?.kind === 'politics' ? null : { kind: 'politics' });
      return;
    }
    if (action === 'v2:wheel') {
      this.openSheet(this.sheet?.kind === 'wheel' ? null : { kind: 'wheel' });
      return;
    }
    if (action === 'v2:delegate') {
      this.openSheet(this.sheet?.kind === 'delegate' ? null : { kind: 'delegate' });
      return;
    }
    if (action === 'v2:builds') {
      this.openSheet(this.sheet?.kind === 'builds' ? null : { kind: 'builds' });
      return;
    }
    if (action === 'v2:build-list') {
      this.openSheet({ kind: 'list', cell: null });
      return;
    }
    if (!this.isField() && !this.isCastle()) {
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
      this.saveManually();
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
    const arrived = this.noteArrivals(beforeMarch);
    void this.persist(state);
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
    } else if (!arrived) {
      this.showToast(`${t(this.skin, 'endTurn', '시간 보내기')} · 30분`);
    }
  }

  // ── 실시간 갱신 · 토스트

  override tick(): void {
    super.tick();
    const state = this.state;
    const stage = this.stage;
    if (!state || !stage || !stage.querySelector('.v2-top')) return;
    if (this.isField()) {
      patchHud(stage, this.v2HudModel(state));
      this.refreshTimers(state);
      return;
    }
    if (this.isHolding()) {
      // 초소 안: 짓는 중이면 남은 시간을 위해 다시 그린다(창이 열려 있으면 그대로 둔다).
      patchHud(stage, this.v2HudModel(state));
      if (!this.sheet && !this.panel && stage.querySelector('.v2-holding-scene .v2-build-timer')) this.renderGame();
      else this.refreshTimers(state);
      return;
    }
    if (!this.isCastle()) return;
    const model = this.v2HudModel(state);
    patchHud(stage, model);
    if (!patchInteriorBottom(stage, interiorHudModel(this.skin, state, model.quest))) {
      this.renderGame();
      return;
    }
    if (stage.querySelector('.v2-castle-scene .v2-build-timer, .v2-tag.is-wall')) patchCastleTimers(stage, castleSceneModel(this.skin, state));
    this.refreshTimers(state);
  }

  /** 열린 창의 남은 시간을 1초마다 고친다. 목록 팝업은 통째로 바꾸고, 그 밖의 창은 글자만 옮긴다. */
  private refreshTimers(state: GameState): void {
    const kind = this.sheet?.kind;
    if (kind === 'marches' || kind === 'builds') {
      this.refreshSheet(state);
      return;
    }
    if (this.sheetNode?.isConnected && (kind === 'info' || kind === 'list' || kind === 'holding' || (kind === 'delegate' && delegationUi.view !== 'main'))) {
      const fresh = this.buildSheet(state);
      if (fresh) patchText(this.sheetNode, fresh);
    }
    // 위탁 첫 화면은 진행에 따라 버튼(멈추기 ↔ 경로 선택)이 바뀌므로 통째로 바꾼다.
    if (this.sheetNode?.isConnected && kind === 'delegate' && delegationUi.view === 'main') {
      const fresh = this.buildSheet(state);
      if (fresh && fresh.textContent !== this.sheetNode.textContent) {
        this.sheetNode.replaceWith(fresh);
        this.sheetNode = fresh;
      }
    }
    const id = this.panel?.id;
    if (this.panelNode?.isConnected && (id === 'building' || id === 'troops' || id === 'army')) patchText(this.panelNode, skinDom(this.skin, this.buildModalNode()));
  }

  /** 행군 목록·건설 대기열 팝업의 남은 시간을 새로 그린다. */
  private refreshSheet(state: GameState): void {
    const old = this.stage?.querySelector('.v2-qp-overlay');
    const next = this.buildSheet(state);
    if (old && next) old.replaceWith(next);
    else if (old) old.remove();
  }

  protected override showToast(text: string, keep = false): void {
    const slot = this.isField() || this.isCastle() || this.isHolding() ? this.stage?.querySelector<HTMLElement>('.v2-toast-slot') : null;
    if (!slot) {
      super.showToast(text, keep);
      return;
    }
    this.toastText = text;
    slot.replaceChildren(el('div', { className: 'v2-toast' }, [span(skinText(this.skin, text))]));
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastText = '';
      this.stage?.querySelector('.v2-toast-slot')?.replaceChildren();
    }, keep ? TOAST_KEEP_MS : TOAST_MS);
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
