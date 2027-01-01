import { specs } from '../spec';
import { buildRuin } from '../core/victory';
import { buildResultOverlay } from './result-view';
import { skinDom, skinText } from './naming';
import { clockRuns, jobMark } from '../core/clock';
import { advanceSeconds, advanceTime, autoStart, canClaim, chooseStart, createGame, factionTerritoryCount, passable } from '../core/game';
import { rerollOptions, toggleOptionLock } from '../core/exclusive';
import { pickDraft, rerollDraft } from '../core/draft';
import { proclaimPolicy } from '../core/governance';
import { acquireHero, embodyHero, craftEquipment, deploySquad, equipItem, promoteSquad, recallSquad, recraftEquipment, recruitSoldiers, redrawHero, refineEquipment, refineEquipmentWithFixer, startConstruction, trainSquad, trainSquadWithScroll, undoRecraft } from '../core/management';
import {
  MARCH_KIND_LABEL,
  armyGarrisoned,
  fmtDuration,
  marchPosition,
  marchSpeedOptions,
  nowSec,
  sortieTargets,
  squadsAt,
  startAttackMarch,
  startClaimMarch,
  startRecall,
  startReturnArmy,
  startStationMarch,
  startTransfer,
} from '../core/march';
import { idleSquads, marchCarries, teamKey } from '../core/squads';
import { capitalAnchor, capitalIndex, outposts, startHoldingBuild, syncCastleLayout, tileLevel, tileLevelTier } from '../core/territory';
import { buildCastleView, buildScoutView, buildHoldingView, type YardSelection } from './territory-view';
import {
  clampCamera,
  distance,
  easeOutCubic,
  lerpCamera,
  midpoint,
  pinchCamera,
  revealTileCamera,
  sameCameraSpot,
  type Reach,
  screenToTile,
  tileToScreen,
  zoomAt,
  type Camera,
  type PinchStart,
  type ScreenPoint,
  type Viewport,
} from '../core/view';
import { BrowserStorage, hasSave, loadGame, saveGame } from '../core/save';
import { OFFLINE_SUMMARY_MIN_SECONDS, offlineSeconds, settleOffline, type OfflineSummary } from '../core/offline';
import { buildOfflineSummary } from './offline-summary';
import { SoundEngine, soundCues, soundSnapshot, type SoundSnapshot } from './sound';
import { FpsMeter, fpsText } from './fps';

/** 칸이 화면 왼쪽 이 x(px)보다 왼쪽이면 팝업을 좌우로 뒤집는다(정보 카드를 칸 오른쪽에). */
const POPUP_FLIP_X = 170;
/** 칸이 화면 위 이 y(px)보다 위면 말풍선을 칸 아래에 띄운다. */
const POPUP_BELOW_Y = 120;
import {
  DEFAULT_SKIN_ID,
  ManifestSprites,
  SpriteLoader,
  drawWeatherLayer,
  difficultyName,
  displayName,
  getSkin,
  rewardLabels,
  seasonTheme,
  skins,
  stepParticles,
  t,
  uiTheme,
  weatherParticles,
  type Particle,
  type ParticlePreset,
  type SeasonId,
  type Skin,
} from '../skins';
import { renderMap, type MarchOverlay } from '../skins/default/renderer';
import { drawMarchLayer } from '../skins/default/march-layer';
import { interpolatedNow, representativeSoldier } from '../skins/default/march-motion';
import { invalidateTerrainLayer } from '../skins/default/terrain-layer';
import type { GameState } from '../core/types';
import { buildHud, paletteVars } from './hud';
import { nextMarchDrawer, type MarchDrawerEvent } from './hud-layout';
import { buildModal, type ModalHandlers, type ModalModel } from './modal';
import { button, el, span } from './dom';
import {
  DEFAULT_UI_SETTINGS,
  buildHudModel,
  marchSummary,
  fmtClock,
  normalizeSettings,
  tileInfo,
  weatherView,
  type UiSettings,
} from './model';
import { panelFor, type PanelContext, type PanelId } from './panels';
import { applyRecruitUi, resetRecruitUi } from './recruit-panel';
import { runCheat } from './cheat-panel';
import { resourceShortcutTile } from '../core/recruit-view';
import { buildTilePopup } from './popup';
import { buildBattleOverlay, type BattleViewOptions } from './battle-view';
import type { BattleReport } from '../core/types';
import { buildDispatchModal, type DispatchViewState } from './dispatch-view';
import { buildProductionPopup } from './production-view';
import { buildChestPopup } from './troops-panel';
import { defaultSelection, dispatchArmies, dispatchKind, launchDispatch, predictBattle, toggleSelection } from '../core/dispatch';
import { battleEntry } from '../core/battle-log';
import { claimOpenedChests, openPendingChests, rewardText } from '../core/treasure';
import type { ProductionResource } from '../core/production';
import { marchingJoints } from '../core/joint-attack';

const storage = new BrowserStorage();
const SAVE_FAILED_TEXT = '저장하지 못했습니다. 기기 저장 공간을 확인해 주세요.';
const SETTINGS_KEY = 'acres-game.ui';

/**
 * 화면 오케스트레이터.
 * - 게임 규칙은 `src/core` 에만 있다(이 클래스는 함수를 호출할 뿐 계산하지 않는다).
 * - 보이는 것은 `src/skins` 에서 온다(테마·계절·날씨·스프라이트·명칭).
 * - 세로 9:16 무대 위에 캔버스 → 날씨 레이어 → HUD → 팝업 → 모달 순으로 겹친다.
 */
export class App {
  protected root: HTMLElement;
  protected skin: Skin = getSkin(DEFAULT_SKIN_ID);
  protected skinId = DEFAULT_SKIN_ID;
  protected state: GameState | null = null;
  protected camera: Camera = { x: 24, y: 24, zoom: 1 };
  /** 선택한 칸을 안전 영역으로 데려오는 카메라 패닝(requestAnimationFrame id). 드래그·핀치·휠이 시작되면 취소한다. */
  protected panFrame: number | null = null;
  /** 주둔지에서 출정할 칸 고르기 중(맞닿은 출정 가능 칸을 점선으로 띄운다) */
  protected sortieMode = false;
  /** requestDraw 로 예약한 그리기(requestAnimationFrame id). 바로 그리면 취소한다. */
  protected drawFrame: number | null = null;
  /** 마지막 전투 결과(전장 오버레이). 닫으면 null. */
  protected report: BattleReport | null = null;
  /** 전투 보고 탭에서 연 리플레이의 첫 탭·처음부터 재생 */
  protected reportOptions: BattleViewOptions = {};
  /** 타일 [점령] → `군대 선택` 출정 모달 */
  protected dispatch: DispatchViewState | null = null;
  /** 보물상자 2단계 팝업(열기 → 수령) */
  protected chestOpen = false;
  /** 자원바 → `생산량 정보` 팝업(보고 있는 자원 탭) */
  protected production: ProductionResource | null = null;
  protected canvas: HTMLCanvasElement | null = null;
  protected ctx: CanvasRenderingContext2D | null = null;
  protected weatherCanvas: HTMLCanvasElement | null = null;
  /** 행군만 그리는 겹친 캔버스(지도 위·날씨 아래). 행군이 움직일 때 지도 본체는 다시 그리지 않는다. */
  protected marchCanvas: HTMLCanvasElement | null = null;
  protected marchCtx: CanvasRenderingContext2D | null = null;
  /** 행군 애니메이션 루프(requestAnimationFrame id). 행군이 있을 때만 돈다. */
  protected marchFrame: number | null = null;
  /** 마지막 게임 틱 시각(performance.now) — 틱 사이 위치를 메우는 기준 */
  protected lastTickAt = 0;
  protected marchSprites: ManifestSprites | null = null;
  protected weatherCtx: CanvasRenderingContext2D | null = null;
  protected toastText = '';
  protected toastTimer: number | null = null;
  /** 결과 화면을 `지도 보기`로 닫았는지(새 대전/불러오기 때 초기화) */
  protected resultDismissed = false;
  protected dragging: { x: number; y: number; camX: number; camY: number; moved: number } | null = null;
  protected settings: UiSettings = DEFAULT_UI_SETTINGS;
  protected viewMode: 'field' | 'interior' = 'field';
  /** 월드맵 행군 드로어 펼침 여부(기본 접힘, `행군` 버튼으로 토글) */
  protected marchOpen = false;
  /** 진입한 영토(본성이면 거점 타일) */
  protected territoryIndex: number | null = null;
  protected yardSel: YardSelection = null;
  protected transferDraft: { soldierId: string | null; count: number } = { soldierId: null, count: 0 };
  /** 행군 실시간 진행 타이머 */
  protected ticker: ReturnType<typeof setInterval> | null = null;
  protected panel: { id: PanelId; tab?: string } | null = null;
  protected panelHistory: { id: PanelId; tab?: string }[] = [];
  protected readonly loader = new SpriteLoader({
    onReady: () => {
      // 새 그림이 들어왔으니 저장해 둔 지형 레이어를 버리고 다시 그린다.
      invalidateTerrainLayer();
      this.draw();
    },
  });
  protected particles: Particle[] = [];
  protected preset: ParticlePreset | null = null;
  protected particleKey = '';
  protected frameId: number | null = null;
  protected lastFrameTime = 0;
  protected stage: HTMLElement | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    this.settings = this.readSettings();
    this.applyAccessibility();
    this.applyAudio();
    this.applyFps();
    // 버튼을 누르면 짧은 딸깍 소리(효과음 설정을 따른다)
    root.addEventListener('click', (event) => {
      const target = event.target as Element | null;
      if (target?.closest?.('button:not([disabled])')) this.sound.play('tap');
    });
    if (typeof document !== 'undefined') {
      document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && this.panel) this.closePanel();
      });
      // 앱이 백그라운드로 가거나(안드로이드 홈·앱 전환) 탭을 닫을 때 지금 대전을 저장한다.
      // 행군 실시간 진행은 도착 때만 저장하므로, 이것이 없으면 재시작 후 그 사이 진행이 사라진다.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          // 백그라운드 동안은 실시간 진행을 멈추고, 돌아오면 비운 시간을 정산한다(오프라인 정산).
          this.hiddenAtMs = Date.now();
          if (this.ticker !== null) {
            clearInterval(this.ticker);
            this.ticker = null;
          }
          this.flushSave();
        } else if (this.hiddenAtMs !== null) {
          const away = offlineSeconds(this.hiddenAtMs, Date.now());
          this.hiddenAtMs = null;
          if (this.state) {
            this.settleAway(this.state, away);
            this.renderGame();
            this.syncTicker();
          }
        }
      });
      globalThis.addEventListener?.('pagehide', () => this.flushSave());
    }
  }

  // ── FPS 표시(M6 ⑤): 화면 렌더와 따로 도는 requestAnimationFrame 루프. 화면을 다시 그려도 지워지지 않게 body 에 붙인다.
  protected readonly fps = new FpsMeter();
  private fpsFrame: number | null = null;
  private fpsNode: HTMLElement | null = null;
  private fpsShownAt = 0;

  protected applyFps(): void {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const on = this.settings.showFps && typeof window.requestAnimationFrame === 'function';
    if (!on) {
      if (this.fpsFrame !== null) window.cancelAnimationFrame?.(this.fpsFrame);
      this.fpsFrame = null;
      this.fpsNode?.remove();
      this.fpsNode = null;
      this.fps.reset();
      return;
    }
    if (!this.fpsNode) {
      this.fpsNode = el('div', { className: 'fps-meter', textContent: fpsText(this.fps.stats()) });
      this.fpsNode.setAttribute('aria-hidden', 'true');
      document.body.append(this.fpsNode);
    }
    if (this.fpsFrame !== null) return;
    const loop = (now: number) => {
      this.fps.frame(now);
      // 글자는 0.5초마다만 바꾼다(측정 자체가 프레임을 먹지 않게).
      if (now - this.fpsShownAt >= 500 && this.fpsNode) {
        this.fpsShownAt = now;
        this.fpsNode.textContent = fpsText(this.fps.stats());
      }
      this.fpsFrame = window.requestAnimationFrame(loop);
    };
    this.fpsFrame = window.requestAnimationFrame(loop);
  }

  // ── 효과음(M6 ④)
  protected readonly sound = new SoundEngine();
  /** 마지막으로 소리를 고른 상태 요약(대전을 새로 열면 null → 다음 저장은 기준만 잰다) */
  protected soundMark: SoundSnapshot | null = null;

  protected applyAudio(): void {
    this.sound.enabled = this.settings.sound;
    this.sound.volume = this.settings.soundVolume;
  }

  /** 지난 저장 뒤 일어난 일(점령·건설·출정·전투·경보·결과)에 맞는 소리를 울린다. */
  protected playCues(state: GameState): void {
    const next = soundSnapshot(state);
    for (const id of soundCues(this.soundMark, next, state)) this.sound.play(id);
    this.soundMark = next;
  }

  /** 저장이 실패한 상태인가(실패를 한 번만 알리고, 다시 성공하면 풀린다). */
  protected saveFailed = false;

  /** 대전을 저장한다. 저장소가 가득 차 실패하면 처음 한 번 알린다. */
  protected persist(state: GameState): Promise<boolean> {
    this.playCues(state);
    state.savedAtMs = Date.now();
    return saveGame(state, storage).then((ok) => {
      if (!ok && !this.saveFailed) this.showToast(SAVE_FAILED_TEXT);
      this.saveFailed = !ok;
      return ok;
    });
  }

  /** `저장` 버튼: 결과를 매번 알린다. */
  protected saveManually(): void {
    const state = this.state;
    if (!state) return;
    void this.persist(state).then((ok) => {
      if (ok) this.showToast('저장했습니다.');
      else this.showToast(SAVE_FAILED_TEXT);
    });
  }

  /** 백그라운드로 간 실제 시각(ms). 돌아오면 그 사이를 정산한다. */
  protected hiddenAtMs: number | null = null;
  /** 복귀 요약 카드 */
  protected offlineNode: HTMLElement | null = null;
  /** 마지막 오프라인 정산 요약(테스트·디버그용) */
  lastOfflineSummary: OfflineSummary | null = null;

  /** 비운 시간(초)을 정산하고, 1분 이상이면 요약 카드를 띄운다. */
  protected settleAway(state: GameState, seconds: number): OfflineSummary | null {
    const summary = settleOffline(state, seconds);
    if (!summary) return null;
    this.lastOfflineSummary = summary;
    void this.persist(state);
    if (summary.seconds >= OFFLINE_SUMMARY_MIN_SECONDS && typeof document !== 'undefined') {
      this.offlineNode?.remove();
      this.offlineNode = buildOfflineSummary(summary, () => {
        this.offlineNode?.remove();
        this.offlineNode = null;
      });
      document.body.append(this.offlineNode);
    }
    return summary;
  }

  /** 백그라운드 전환·페이지 닫힘 때 지금 대전을 저장한다. */
  flushSave(): void {
    if (this.state) void this.persist(this.state);
  }

  async start(): Promise<void> {
    const saved = await hasSave(storage);
    this.renderTitle(saved);
  }

  // ── 설정 저장(UI 전용, 세이브와 분리)
  protected readSettings(): UiSettings {
    try {
      const raw = globalThis.localStorage?.getItem(SETTINGS_KEY);
      return normalizeSettings(raw ? JSON.parse(raw) : null);
    } catch {
      return DEFAULT_UI_SETTINGS;
    }
  }

  protected writeSettings(): void {
    try {
      globalThis.localStorage?.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      // 저장할 수 없는 환경(사생활 보호 모드 등)에서는 조용히 넘어간다.
    }
  }

  protected updateSettings(patch: Partial<UiSettings>): void {
    this.settings = { ...this.settings, ...patch };
    this.writeSettings();
    this.applyAccessibility();
    this.applyAudio();
    this.applyFps();
    this.renderGame();
  }

  /**
   * 접근성 설정을 문서 전체에 건다(제목 화면·모달 포함).
   * - 글자 크기: `--text-scale` (CSS 의 모든 font-size 가 이 배율을 곱한다)
   * - 색 보기: `data-vision` (CSS 토큰의 초록·빨강을 색약 안전 색으로 바꾼다)
   */
  protected applyAccessibility(): void {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.style.setProperty('--text-scale', String(this.settings.textScale));
    root.dataset.vision = this.settings.colorVision;
  }

  protected selectSkin(id: string): void {
    this.skin = getSkin(id);
    this.skinId = this.skin.id;
    this.loader.clear();
    this.renderGame();
  }

  // ── 제목 화면 (한지 양피지 톤)
  protected renderTitle(hasSaved: boolean): void {
    this.root.replaceChildren();
    // 정식 타이틀은 스킨 문자열이 정한다(브라우저 탭·앱 이름도 같은 값으로 맞춘다).
    if (typeof document !== 'undefined') document.title = t(this.skin, 'title', '아사달 연대기');
    const screen = el('div', { className: 'screen title-screen' });
    screen.dataset.skin = this.skinId;

    const crest = el('div', { className: 'title-crest' }, [
      el('div', { className: 'title-seal', textContent: t(this.skin, 'seal', '阿') }),
      el('p', { className: 'title-era', textContent: t(this.skin, 'era', '삼국시대 ~ 조선 · 한반도') }),
    ]);
    const heading = el('h1', { className: 'title-name', textContent: t(this.skin, 'title', '아사달 연대기') });
    const lead = el('p', {
      className: 'title-lead',
      textContent: t(this.skin, 'titleLead', '한 칸의 땅에서 읍성을 세우고, 군사를 모아 나라를 세우세요.'),
    });
    const specLine = el('p', {
      className: 'hint title-spec',
      textContent: `${t(this.skin, 'chooseDifficulty')} · 스펙 ${specs.soldiers.specVersion} · 병종 ${specs.soldiers.soldiers.length}종 · 영웅 ${specs.heroes.heroes.length}명 · 장비 ${specs.equipment.equipment.length}종 · 정책 ${specs.policies.policies.length}종`,
    });

    const sheet = el('section', { className: 'title-sheet' }, [crest, heading, lead, specLine]);

    const list = el('div', { className: 'difficulty-list title-difficulties' });
    for (const d of specs.difficulty.difficulties) {
      const btn = el('button', {}, [
        el('b', { textContent: difficultyName(this.skin, d) }),
        el('small', {
          textContent: `AI 세력 소형 ${d.aiLordCount.small}/중형 ${d.aiLordCount.medium}/대형 ${d.aiLordCount.large} · 공격성 ×${d.aiAggression.toFixed(2)} · 성장 ×${d.aiGrowthPerHour}`,
        }),
      ]);
      btn.dataset.difficulty = d.id;
      btn.addEventListener('click', () => this.newGame(d.id));
      list.append(btn);
    }
    sheet.append(list);

    const actions = el('div', { className: 'controls title-actions' });
    if (hasSaved) {
      actions.append(button(t(this.skin, 'load', '불러오기'), () => void this.continueGame(), { class: 'primary title-load' }));
    }
    sheet.append(actions);

    const skinRow = el('div', { className: 'title-skins' });
    skinRow.append(span(t(this.skin, 'skinLabel', '스킨'), 'title-skins-label'));
    for (const [id, skin] of Object.entries(skins)) {
      skinRow.append(
        button(skin.name.replace(/\s*\(.*\)$/, ''), () => {
          this.skin = skin;
          this.skinId = id;
          this.loader.clear();
          this.restartView(hasSaved);
        }, { class: `chip${id === this.skinId ? ' active' : ''}`, dataset: { skin: id } }),
      );
    }
    sheet.append(skinRow);
    screen.append(sheet);
    screen.append(
      el('p', {
        className: 'title-foot',
        textContent: `${t(this.skin, 'soloMode', '싱글모드 · 오프라인')} · ${t(this.skin, 'footNote', '수치는 스펙(data/specs)이 유일한 원천입니다.')}`,
      }),
    );
    this.root.append(screen);
  }

  protected restartView(hasSaved: boolean): void {
    if (this.state) this.renderGame();
    else this.renderTitle(hasSaved);
  }

  protected newGame(difficultyId: string): void {
    this.soundMark = null;
    const seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
    // 거점은 고르지 않고 랜덤 위치에 바로 세운다(대표 지시 2026-12-26).
    this.state = autoStart(createGame(difficultyId, seed));
    const cap = this.state.factions.find((f) => f.id === this.state?.playerId)?.capital ?? this.state.startCandidates[0];
    // 기본 타일 크기에서 세로 화면에 10~12칸이 들어오도록 줌 1 로 시작한다.
    if (cap !== undefined) this.camera = { x: this.state.tiles[cap].x, y: this.state.tiles[cap].y, zoom: 1 };
    this.viewMode = 'field';
    this.panel = null;
    this.panelHistory = [];
    this.resultDismissed = false;
    void this.persist(this.state);
    this.renderGame();
  }

  protected async continueGame(): Promise<void> {
    this.soundMark = null;
    const loaded = await loadGame(storage);
    if (!loaded) {
      this.showToast('저장된 게임을 읽을 수 없습니다.');
      return;
    }
    this.state = loaded;
    // 꺼져 있던 동안을 정산한다(시간 상한 없음, 창고 한도까지).
    this.settleAway(loaded, offlineSeconds(loaded.savedAtMs, Date.now()));
    this.resultDismissed = false;
    this.panel = null;
    this.panelHistory = [];
    const cap = loaded.factions.find((f) => f.id === loaded.playerId)?.capital ?? 0;
    if (cap >= 0) this.camera = { x: loaded.tiles[cap].x, y: loaded.tiles[cap].y, zoom: 1 };
    this.renderGame();
  }

  protected backToTitle(): void {
    this.soundMark = null;
    this.state = null;
    this.syncTicker();
    this.panel = null;
    this.resultDismissed = false;
    void this.start();
  }

  // ── 게임 화면
  protected renderGame(): void {
    const state = this.state;
    if (!state) return;
    this.stopWeather();
    this.stopMarchAnim();
    this.root.replaceChildren();

    const view = weatherView(this.skin, state, this.settings);
    this.marchOpen = nextMarchDrawer(this.marchOpen, { type: 'marches', count: state.marches.length });
    const model = this.hudModel(state, view);

    const wrap = el('div', { className: 'game' });
    wrap.setAttribute('style', paletteVars(uiTheme(this.skin)));
    // 화면 맞춤(설정): fill = PC 창·모바일 기기 화면을 꽉 채움, portrait = 세로 9:16 고정
    wrap.dataset.fit = this.settings.screenFit;
    const stage = el('div', { className: 'stage' });
    stage.dataset.season = view.season.id;
    stage.dataset.weather = view.weather.id;
    stage.dataset.view = this.viewMode;
    this.stage = stage;
    // 행군 드로어: 드로어·행군 버튼 바깥을 누르면 접는다.
    stage.addEventListener('pointerdown', (event) => {
      if (!this.marchOpen) return;
      const target = event.target as Element | null;
      const inside = !!target?.closest?.('.march-list, [data-action="toggle-march"]');
      this.applyMarchDrawer({ type: 'pointer', inside });
    });

    const canvas = el('canvas', { className: 'map-canvas' });
    const weatherCanvas = el('canvas', { className: 'weather-canvas' });
    const marchCanvas = el('canvas', { className: 'march-canvas' });
    marchCanvas.setAttribute('aria-hidden', 'true');
    this.marchCanvas = marchCanvas;
    this.marchCtx = marchCanvas.getContext('2d');
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.weatherCanvas = weatherCanvas;
    this.weatherCtx = weatherCanvas.getContext('2d');

    const hud = buildHud(model, uiTheme(this.skin), { action: (id) => this.onHudAction(id) });

    const log = el('div', { className: 'log' });
    for (const entry of state.log.slice(-4)) {
      log.append(el('div', { className: entry.kind, textContent: `[${fmtClock(entry.at)}] ${entry.text}` }));
    }

    const controls = el('div', { className: 'controls' });
    const timeBtn = button(t(this.skin, 'endTurn', '시간 보내기'), () => {
      const hadResult = state.victory.result !== null;
      const beforeThreats = state.invasion.threats.length;
      const beforeRecords = state.invasion.records.length;
      const beforeMarch = this.marchMark();
      advanceTime(state, 30);
      this.noteArrivals(beforeMarch);
      void this.persist(state);
      const record = state.invasion.records[0];
      const defenseHappened = state.invasion.records.length > beforeRecords && record;
      if (defenseHappened && state.lastReport?.defense) this.report = state.lastReport;
      this.renderGame();
      if (defenseHappened && record) {
        this.showToast(
          record.won
            ? `방어 성공 — ${state.factions.find((f) => f.id === record.factionId)?.name ?? record.factionId} 격퇴 (아군 손실 ${record.defenderLosses}기)`
            : `영지 상실 — (${state.tiles[record.targetIndex]?.x ?? 0},${state.tiles[record.targetIndex]?.y ?? 0}) 함락`,
        );
      } else if (state.invasion.threats.length > beforeThreats) {
        this.showToast('봉수대 경보: 적의 침공이 포착되었습니다.');
      }
      if (state.victory.result && !hadResult) {
        this.resultDismissed = false;
        this.renderGame();
      } else if (state.phase === 'defeat') this.showToast('거점이 함락되어 패배했습니다.');
    });
    const saveBtn = button(t(this.skin, 'save', '저장'), () => {
      this.saveManually();
    });
    const newBtn = button(t(this.skin, 'newGame', '새 게임'), () => this.backToTitle());
    controls.append(timeBtn, saveBtn, newBtn);
    if (state.phase === 'playing') {
      const on = this.settings.levelOverlay;
      const levelBtn = button(t(this.skin, 'levelOverlay', '난이도'), () => {
        this.updateSettings({ levelOverlay: !this.settings.levelOverlay });
        this.showToast(this.settings.levelOverlay ? '난이도 보기: 쉬움(초록)→입문→일반→어려움→지옥(빨강)' : '난이도 보기 끔');
      }, {
        class: `level-overlay-toggle${on ? ' on' : ''}`,
        dataset: { action: 'level-overlay' },
        aria: { 'aria-pressed': on ? 'true' : 'false' },
      });
      controls.prepend(levelBtn);
    }
    if (state.phase === 'choose-start') {
      controls.prepend(span(t(this.skin, 'chooseStartHint', '후보를 눌러 거점을 세우세요.'), 'hint'));
    }

    stage.append(canvas, marchCanvas, weatherCanvas, hud, log, controls);
    if (this.viewMode === 'interior') stage.append(this.buildTerritory());
    const marchList = this.buildMarchList();
    if (marchList) stage.append(marchList);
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
    if (this.toastText) stage.append(el('div', { className: 'toast', textContent: this.toastText }));

    wrap.append(stage);
    if (this.panel) wrap.append(this.buildModalNode());
    if (this.chestOpen) wrap.append(this.buildChestNode());
    // 코어 로그·전장 보고·결과 화면 등에 남은 원작 명칭을 스킨 명칭으로 바꾼다.
    skinDom(this.skin, wrap);
    this.root.append(wrap);

    this.attachCanvasEvents(canvas);
    this.resize();
    this.observeStageSize(stage);
    this.draw();
    this.drawPopup();
    this.syncWeather(true);
    if (this.toastText) this.showToast(this.toastText, true);
    this.syncTicker();
  }

  // ── 영토 진입 화면(본성 마당 · 외부 영토 배치)

  protected buildTerritory(): HTMLElement {
    const state = this.state;
    if (!state) return el('div');
    const capital = capitalIndex(state);
    const index = this.territoryIndex ?? capital;
    const handlers = {
      back: () => this.setView('field'),
      select: (sel: YardSelection) => {
        this.yardSel = sel;
        this.renderGame();
      },
      build: (id: string) => this.onYardBuild(id),
      holdingBuild: (idx: number, id: string) => {
        const result = startHoldingBuild(state, idx, id);
        if (!result.ok) {
          this.showToast(`지을 수 없습니다: ${result.reason ?? ''}`);
          return;
        }
        this.yardSel = { kind: 'building', id };
        void this.persist(state);
        this.showToast('건설을 시작했습니다.');
        this.renderGame();
      },
      transfer: (idx: number, soldierId: string, count: number) => {
        const result = startTransfer(state, idx, soldierId, count);
        if (!result.ok || !result.march) {
          this.showToast(`보낼 수 없습니다: ${result.reason ?? ''}`);
          return;
        }
        this.transferDraft = { soldierId, count: 0 };
        void this.persist(state);
        this.showToast(`${count}기 이동 시작 · 도착 ${fmtDuration(result.march.arriveAt - result.march.departAt)}`);
        this.renderGame();
      },
      recall: (idx: number) => {
        const result = startRecall(state, idx);
        if (!result.ok || !result.march) {
          this.showToast(`소환할 수 없습니다: ${result.reason ?? ''}`);
          return;
        }
        void this.persist(state);
        this.showToast(`본성으로 소환 · 도착 ${fmtDuration(result.march.arriveAt - result.march.departAt)}`);
        this.renderGame();
      },
      openPanel: (id: 'building' | 'army', tab?: string) => this.openPanel(id, tab),
      tileAction: (id: string, idx: number) => {
        const marches = state.marches.length;
        const owner = state.tiles[idx]?.owner ?? null;
        const report = state.lastReport;
        this.onTileAction(id, idx);
        // 출정·확장(수비군 전투 포함)이 일어나면 필드로 돌아가 행군·전투 결과를 보여 준다.
        if (state.marches.length > marches || (state.tiles[idx]?.owner ?? null) !== owner || state.lastReport !== report) this.setView('field');
      },
    };
    if (index === capital || index < 0 || !state.tiles[index]) {
      syncCastleLayout(state);
      return buildCastleView(this.skin, state, this.yardSel, handlers);
    }
    // 아직 내 땅이 아니면 정찰 화면(수비군·야수를 보여 주고 점령 버튼)
    if (state.tiles[index].owner !== state.playerId) return buildScoutView(this.skin, state, index, handlers);
    return buildHoldingView(this.skin, state, index, this.yardSel, handlers, this.transferDraft);
  }

  /** 본성: 건설 팝업·건물 시트에서 짓기/올리기. 건물은 스펙에 정해진 자기 자리에 선다. */
  protected onYardBuild(id: string): void {
    const state = this.state;
    if (!state) return;
    const result = startConstruction(state, id);
    if (!result.ok) {
      this.showToast(`지을 수 없습니다: ${result.reason ?? ''}`);
      return;
    }
    syncCastleLayout(state);
    this.yardSel = { kind: 'building', id };
    void this.persist(state);
    this.showToast(this.buildStartedText(state, id));
    this.renderGame();
  }

  /** 영토 화면으로 들어간다(본성이면 마당, 외부 영토면 배치 칸). */
  protected enterTerritory(index: number): void {
    this.territoryIndex = index;
    this.yardSel = null;
    this.transferDraft = { soldierId: null, count: 0 };
    this.setView('interior');
  }

  // ── 행군 목록 · 실시간 진행

  protected buildMarchList(): HTMLElement | null {
    const state = this.state;
    if (!state || state.marches.length === 0) return null;
    const box = el('div', { className: 'march-list' });
    box.id = 'march-drawer';
    // 월드맵에서는 `행군` 버튼으로 펼치는 드로어, 영지 화면에서는 우상단 작은 남은 시간 표시.
    if (this.viewMode === 'field') {
      box.dataset.open = this.marchOpen ? 'true' : 'false';
      box.setAttribute('role', 'region');
      box.setAttribute('aria-label', t(this.skin, 'marching', '행군'));
      box.hidden = !this.marchOpen;
    }
    const head = el('div', { className: 'march-head' }, [span(`${t(this.skin, 'marching', '행군')} ${state.marches.length}`, 'march-title')]);
    const speed = button(`×${this.settings.marchSpeed}`, () => this.cycleMarchSpeed(), {
      class: 'march-speed',
      dataset: { action: 'march-speed' },
      aria: { 'aria-label': `행군 배속 ×${this.settings.marchSpeed}` },
    });
    head.append(speed);
    if (this.viewMode === 'field') {
      head.append(
        button('×', () => this.applyMarchDrawer({ type: 'close' }), {
          class: 'march-close',
          title: '닫기',
          dataset: { action: 'close-march' },
          aria: { 'aria-label': '행군 목록 닫기' },
        }),
      );
    }
    box.append(head);
    for (const march of [...state.marches].sort((a, b) => a.arriveAt - b.arriveAt)) {
      const from = state.tiles[march.from];
      const to = state.tiles[march.to];
      const item = el('div', { className: `march-item ${march.kind}` });
      item.dataset.march = String(march.id);
      const line = el('div', { className: 'march-line' }, [
        span(MARCH_KIND_LABEL[march.kind], 'march-kind'),
        span(`(${from.x},${from.y})→(${to.x},${to.y})`, 'march-route'),
        span('', 'march-eta'),
      ]);
      const meta = `${march.tiles}칸 · ${march.secondsPerTile}초/칸${march.speedMul > 1 ? ` · 초소 ×${march.speedMul} (기본 ${fmtDuration(march.baseSeconds)})` : ''}`;
      const bar = el('div', { className: 'march-bar' }, [el('i')]);
      item.append(line, span(meta, 'march-meta'), bar);
      box.append(item);
    }
    this.updateMarchList(box);
    return box;
  }

  protected hudModel(state: GameState, view: ReturnType<typeof weatherView>): ReturnType<typeof buildHudModel> {
    const model = buildHudModel(this.skin, state, view, this.viewMode);
    model.marchOpen = this.viewMode === 'field' && this.marchOpen;
    model.inCastle = this.viewMode === 'interior' && (this.territoryIndex === null || this.territoryIndex === capitalIndex(state));
    return model;
  }

  /** 행군 드로어 상태를 바꾸고, 다시 그리지 않고 드로어·버튼 표시만 고친다. */
  protected applyMarchDrawer(event: MarchDrawerEvent): void {
    const next = nextMarchDrawer(this.marchOpen, event);
    if (next === this.marchOpen) return;
    this.marchOpen = next;
    const stage = this.stage;
    if (!stage) return;
    const drawer = stage.querySelector<HTMLElement>('.march-list');
    if (drawer && this.viewMode === 'field') {
      drawer.dataset.open = next ? 'true' : 'false';
      drawer.hidden = !next;
    }
    for (const btn of stage.querySelectorAll<HTMLElement>('[data-action="toggle-march"]')) {
      btn.setAttribute('aria-expanded', next ? 'true' : 'false');
      btn.classList.toggle('on', next);
    }
  }

  /** 카운트다운·진행 막대만 고친다(1초마다). */
  protected updateMarchList(root: ParentNode | null = this.stage): void {
    const state = this.state;
    if (!state || !root) return;
    const now = nowSec(state);
    for (const item of root.querySelectorAll<HTMLElement>('.march-item')) {
      const march = state.marches.find((m) => String(m.id) === item.dataset.march);
      if (!march) continue;
      const left = Math.max(0, march.arriveAt - now);
      const eta = item.querySelector('.march-eta');
      if (eta) eta.textContent = fmtDuration(left);
      const fill = item.querySelector<HTMLElement>('.march-bar i');
      if (fill) fill.style.width = `${Math.round(marchPosition(state, march).progress * 100)}%`;
    }
    // 월드맵 `행군` 버튼 아래 최단 남은 시간
    const eta = root.querySelector<HTMLElement>('[data-action="toggle-march"] .dock-eta');
    if (eta) {
      const next = marchSummary(state).nextLabel;
      eta.textContent = next;
      eta.hidden = !next;
    }
  }

  protected cycleMarchSpeed(): void {
    const options = marchSpeedOptions();
    const next = options[(options.indexOf(this.settings.marchSpeed) + 1) % options.length] ?? 1;
    this.updateSettings({ marchSpeed: next });
    this.showToast(`행군 배속 ×${next}`);
  }

  /** 기다리는 일(행군·건설·모집·훈련·치료·연구)이 있으면 1초마다 게임 시간을 배속만큼 흘린다. */
  protected syncTicker(): void {
    const state = this.state;
    const active = !!state && clockRuns(state);
    if (active && this.ticker === null) {
      this.lastTickAt = clockMs();
      this.ticker = setInterval(() => this.tick(), 1000);
    }
    if (!active && this.ticker !== null) {
      clearInterval(this.ticker);
      this.ticker = null;
    }
  }

  protected marchMark(): string {
    const state = this.state;
    const top = state?.marchLog[0];
    return `${state?.marchLog.length ?? 0}:${top ? `${top.id}:${top.kind}` : ''}:${state?.invasion.records.length ?? 0}`;
  }

  /**
   * 행군 도착을 아래 작은 글로 알린다(대표 지시 2027-01-01: 전투 영상·점령 결과 창을 강제로 띄우지 않는다).
   * 전투는 군대 > 전투 보고에서 다시 볼 수 있다. 알릴 것이 있었으면 true.
   */
  protected noteArrivals(before: string): boolean {
    const state = this.state;
    if (!state || this.marchMark() === before) return false;
    const record = state.marchLog[0];
    if (record) this.toastText = `${MARCH_KIND_LABEL[record.kind]} 도착 · ${record.text}`;
    return true;
  }

  tick(): void {
    const state = this.state;
    if (!state) {
      this.syncTicker();
      return;
    }
    const before = this.marchMark();
    const minute = state.clockMinutes;
    const jobs = jobMark(state);
    advanceSeconds(state, this.settings.marchSpeed);
    this.lastTickAt = clockMs();
    // 건설·모집 등이 끝났으면 그 자리에서 저장하고 화면을 새로 그린다.
    if (this.noteArrivals(before) || jobMark(state) !== jobs || state.victory.result || state.phase !== 'playing') {
      void this.persist(state);
      this.renderGame();
      return;
    }
    if (state.clockMinutes !== minute) {
      // 분이 바뀌면 HUD(시계·자원)만 새로 그린다.
      const hud = this.stage?.querySelector('.hud');
      if (hud) {
        const model = this.hudModel(state, weatherView(this.skin, state, this.settings));
        hud.replaceWith(skinDom(this.skin, buildHud(model, uiTheme(this.skin), { action: (id) => this.onHudAction(id) })));
      }
    }
    this.updateMarchList();
    if (this.viewMode === 'field') this.draw();
    this.syncTicker();
  }

  protected setView(mode: 'field' | 'interior'): void {
    this.viewMode = mode;
    this.marchOpen = nextMarchDrawer(this.marchOpen, { type: 'view', mode });
    if (this.state) this.state.selectedTile = null;
    this.renderGame();
  }

  // ── 캔버스 상호작용
  /** 현재 대전 지도의 격자 크기(v4 세이브는 48×48, 새 대전은 600×600, 예전 세이브는 300×300). */
  protected grid(): { w: number; h: number; tilePx: number } {
    const g = this.state?.mapSpec.grid ?? specs.map.grid;
    return { w: g.mvpWidth, h: g.mvpHeight, tilePx: specs.map.grid.tilePx };
  }

  /**
   * 카메라를 옮긴다. `coalesce` 면 바로 그리지 않고 다음 화면 갱신 때 한 번만 그린다
   * (끌기·핀치 중 pointermove 가 한 프레임에 여러 번 와도 지도는 한 번만 그리게).
   */
  protected setCamera(next: Camera, canvas: HTMLElement, coalesce = false): void {
    const g = this.grid();
    this.camera = clampCamera(next, this.viewport(canvas), g.w, g.h, g.tilePx);
    this.stage?.querySelector('.popup')?.remove();
    if (coalesce) this.requestDraw();
    else this.draw();
  }

  /** 다음 화면 갱신 때 한 번 그린다. requestAnimationFrame 이 없으면 바로 그린다. */
  protected requestDraw(): void {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      this.draw();
      return;
    }
    if (this.drawFrame !== null) return;
    this.drawFrame = window.requestAnimationFrame(() => {
      this.drawFrame = null;
      this.draw();
    });
  }

  /** 지정한 지점(휠 커서, 없으면 화면 가운데)을 기준으로 확대/축소한다. 줌은 두 손가락 핀치와 휠로만 한다. */
  protected zoomBy(factor: number, anchor?: ScreenPoint): void {
    const canvas = this.canvas;
    if (!canvas || !this.state) return;
    this.cancelPan();
    const view = this.viewport(canvas);
    const point = anchor ?? { x: view.width / 2, y: view.height / 2 };
    this.setCamera(zoomAt(this.camera, view, this.grid().tilePx, factor, point), canvas);
    if (this.state.selectedTile !== null) this.drawPopup();
  }

  protected attachCanvasEvents(canvas: HTMLCanvasElement): void {
    // 활성 포인터(손가락/마우스)들의 화면 좌표. 두 개가 되면 핀치 줌.
    const pointers = new Map<number, ScreenPoint>();
    let pinch: PinchStart | null = null;
    // 핀치를 한 번이라도 했으면 마지막 손가락을 뗄 때 탭으로 처리하지 않는다.
    let gestureWasPinch = false;

    const startDrag = (point: ScreenPoint): void => {
      this.dragging = { x: point.x, y: point.y, camX: this.camera.x, camY: this.camera.y, moved: 0 };
    };
    const startPinch = (): void => {
      const [a, b] = [...pointers.values()];
      pinch = { camera: { ...this.camera }, mid: midpoint(a, b), dist: Math.max(1, distance(a, b)) };
      this.dragging = null;
      gestureWasPinch = true;
    };

    canvas.addEventListener('pointerdown', (e) => {
      if (!this.state) return;
      const point = this.eventPoint(canvas, e);
      if (this.state.phase === 'choose-start') {
        const tile = screenToTile(point.x, point.y, this.camera, this.viewport(canvas), this.grid().tilePx);
        const idx = this.tileIndex(tile.x, tile.y);
        if (idx !== null && this.state.startCandidates.includes(idx)) {
          chooseStart(this.state, idx);
          void this.persist(this.state);
          this.renderGame();
        }
        return;
      }
      // 손가락이 닿는 순간 진행 중인 패닝을 멈춘다(끌기·핀치가 카메라를 바로 넘겨받는다).
      this.cancelPan();
      try {
        // 손가락이 캔버스 밖으로 나가도 끌기/핀치가 이어지게 한다.
        canvas.setPointerCapture?.(e.pointerId);
      } catch {
        /* 합성 이벤트(테스트) 등 캡처할 수 없는 포인터는 무시 */
      }
      pointers.set(e.pointerId, point);
      if (pointers.size === 1) {
        gestureWasPinch = false;
        startDrag(point);
      } else if (pointers.size === 2) {
        startPinch();
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!this.state || !pointers.has(e.pointerId)) return;
      const point = this.eventPoint(canvas, e);
      pointers.set(e.pointerId, point);
      if (pinch && pointers.size >= 2) {
        const [a, b] = [...pointers.values()];
        this.setCamera(pinchCamera(pinch, midpoint(a, b), distance(a, b), this.viewport(canvas), this.grid().tilePx), canvas, true);
        return;
      }
      const drag = this.dragging;
      if (!drag) return;
      // 화면 1px 이동 = 1/(tilePx·zoom) 타일: 어떤 배율에서도 손가락 아래 지점이 따라온다.
      const scale = this.grid().tilePx * this.camera.zoom;
      drag.moved = Math.max(drag.moved, Math.abs(point.x - drag.x) + Math.abs(point.y - drag.y));
      if (drag.moved > 6) {
        this.setCamera({ ...this.camera, x: drag.camX - (point.x - drag.x) / scale, y: drag.camY - (point.y - drag.y) / scale }, canvas, true);
      }
    });

    const release = (e: PointerEvent, cancelled: boolean): void => {
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      if (pointers.size >= 2) {
        startPinch();
        return;
      }
      if (pointers.size === 1) {
        // 핀치 중 한 손가락을 떼면 남은 손가락으로 이어서 끌기
        pinch = null;
        startDrag([...pointers.values()][0]);
        return;
      }
      pinch = null;
      const wasDrag = (this.dragging?.moved ?? 0) > 6;
      this.dragging = null;
      if (cancelled || wasDrag || gestureWasPinch || !this.state || this.state.phase === 'choose-start') return;
      // 탭: 손을 뗀 지점의 타일을 고른다.
      const { x, y } = this.eventPoint(canvas, e);
      const tile = screenToTile(x, y, this.camera, this.viewport(canvas), this.grid().tilePx);
      const idx = this.tileIndex(tile.x, tile.y);
      if (idx !== null) this.selectTile(idx);
    };
    canvas.addEventListener('pointerup', (e) => release(e, false));
    canvas.addEventListener('pointercancel', (e) => release(e, true));

    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.cancelPan();
        // 트랙패드 핀치(ctrlKey)는 deltaY 가 작으므로 연속 배율로, 마우스 휠은 한 칸에 1.15배.
        const factor = e.ctrlKey ? Math.exp(-e.deltaY / 100) : e.deltaY < 0 ? 1.15 : 1 / 1.15;
        this.zoomBy(factor, this.eventPoint(canvas, e));
      },
      { passive: false },
    );
    // iOS Safari/WebView 의 페이지 확대 제스처를 막는다(지도 핀치와 충돌 방지).
    for (const type of ['gesturestart', 'gesturechange']) {
      canvas.addEventListener(type, (e) => e.preventDefault(), { passive: false });
    }
  }

  protected selectTile(index: number): void {
    if (!this.state) return;
    // 거점 2×2 는 4칸 어디를 눌러도 거점 1칸으로 고른다(대표 요청 2026-12-26).
    if (this.state.phase === 'playing') index = capitalAnchor(this.state, index);
    // 출정 칸 고르기 중 다른 곳(출정 가능한 칸 밖)을 누르면 고르기를 끝낸다.
    if (this.sortieMode && !sortieTargets(this.state).includes(index)) this.sortieMode = false;
    this.state.selectedTile = index;
    this.draw();
    this.drawPopup();
    this.revealTile(index);
  }

  /**
   * 고른 칸이 화면 가장자리(HUD·하단 바·우측 아이콘 바 근처)에 걸리면
   * 안전 영역 안쪽으로 들어올 만큼만 카메라를 ease-out 으로 옮긴다. 팝업은 매 프레임 칸에 붙어 따라온다.
   */
  protected revealTile(index: number): void {
    const canvas = this.canvas;
    const state = this.state;
    const tile = state?.tiles[index];
    if (!canvas || !state || !tile) return;
    this.cancelPan();
    const g = this.grid();
    const view = this.viewport(canvas);
    const from = clampCamera(this.camera, view, g.w, g.h, g.tilePx);
    // 팝업(말풍선·정보 카드·진입/점령 토글)이 칸에서 뻗는 거리. 옮긴 뒤 팝업이 좌우로 뒤집히면 거울로 바꿔 다시 잰다.
    const reach = this.popupReach();
    const bounds = this.hudBounds(canvas);
    let to = revealTileCamera(from, view, g.tilePx, tile.x, tile.y, g.w, g.h, undefined, reach, bounds);
    const flipNow = tileToScreen(tile.x, tile.y, from, view, g.tilePx).x < POPUP_FLIP_X;
    const flipAfter = tileToScreen(tile.x, tile.y, to, view, g.tilePx).x < POPUP_FLIP_X;
    if (flipNow !== flipAfter) {
      to = revealTileCamera(from, view, g.tilePx, tile.x, tile.y, g.w, g.h, undefined, { ...reach, left: reach.right, right: reach.left }, bounds);
    }
    if (sameCameraSpot(from, to, g.tilePx)) return;
    const reduce =
      typeof window === 'undefined' ||
      typeof window.requestAnimationFrame !== 'function' ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const apply = (cam: Camera): void => {
      this.camera = clampCamera(cam, view, g.w, g.h, g.tilePx);
      this.draw();
      if (this.state?.selectedTile === index) this.drawPopup();
    };
    if (reduce) {
      apply(to);
      return;
    }
    // 이동 거리에 따라 200~260ms
    const px = Math.hypot(to.x - from.x, to.y - from.y) * g.tilePx * from.zoom;
    const duration = 200 + Math.min(60, px * 0.25);
    let start: number | null = null;
    const frame = (now: number): void => {
      if (this.state !== state || state.selectedTile !== index) {
        this.panFrame = null;
        return;
      }
      if (start === null) start = now;
      const t = Math.min(1, (now - start) / duration);
      apply(lerpCamera(from, to, easeOutCubic(t)));
      this.panFrame = t < 1 ? window.requestAnimationFrame(frame) : null;
    };
    this.panFrame = window.requestAnimationFrame(frame);
  }

  /**
   * 팝업이 피해야 할 지도 위 HUD 띠(캔버스 기준 px): 위쪽 자원·시계 줄의 아래끝, 아래쪽 퀘스트·로그·버튼 줄의 위끝.
   * 좌우는 화면 끝에서 8px. HUD 를 못 찾으면 사방 8px.
   */
  protected hudBounds(canvas: HTMLElement): { left: number; right: number; top: number; bottom: number } {
    const box = canvas.getBoundingClientRect();
    const bounds = { left: 8, right: 8, top: 8, bottom: 8 };
    const stage = this.stage;
    if (!stage || box.height <= 0) return bounds;
    for (const el of Array.from(stage.querySelectorAll<HTMLElement>('.res-bars, .res-side, .gold-row, .clock-row, .weather-bar, .match-status'))) {
      const r = el.getBoundingClientRect();
      if (r.height > 0 && r.bottom < box.top + box.height / 2) bounds.top = Math.max(bounds.top, r.bottom - box.top + 6);
    }
    for (const el of Array.from(stage.querySelectorAll<HTMLElement>('.quest-bar, .log, .controls, .hud-left'))) {
      const r = el.getBoundingClientRect();
      if (r.height > 0 && r.top > box.top + box.height / 2) bounds.bottom = Math.max(bounds.bottom, box.bottom - r.top + 6);
    }
    return bounds;
  }

  /** 지금 떠 있는 팝업이 칸 가운데(팝업 기준점)에서 상하좌우로 뻗은 거리(px). 팝업이 없으면 0. */
  protected popupReach(): Reach {
    const popup = this.stage?.querySelector<HTMLElement>('.popup');
    if (!popup) return { left: 0, right: 0, top: 0, bottom: 0 };
    const anchor = popup.getBoundingClientRect();
    const reach = { left: 0, right: 0, top: 0, bottom: 0 };
    for (const child of Array.from(popup.children)) {
      const r = child.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      reach.left = Math.max(reach.left, anchor.left - r.left);
      reach.right = Math.max(reach.right, r.right - anchor.left);
      reach.top = Math.max(reach.top, anchor.top - r.top);
      reach.bottom = Math.max(reach.bottom, r.bottom - anchor.top);
    }
    return reach;
  }

  protected cancelPan(): void {
    if (this.panFrame !== null && typeof window !== 'undefined') window.cancelAnimationFrame?.(this.panFrame);
    this.panFrame = null;
  }

  protected closePopup(): void {
    if (this.state) this.state.selectedTile = null;
    this.stage?.querySelector('.popup')?.remove();
    this.draw();
  }

  /** 선택 타일 팝업만 다시 그린다(지도·HUD 는 그대로 둔다). */
  protected drawPopup(): void {
    const stage = this.stage;
    const state = this.state;
    if (!stage || !state) return;
    stage.querySelector('.popup')?.remove();
    const info = tileInfo(this.skin, state, state.selectedTile);
    if (!info) return;
    const tile = state.tiles[info.index];
    const screen = tileToScreen(tile.x, tile.y, this.camera, this.viewport(stage), specs.map.grid.tilePx);
    const popup = buildTilePopup(
      info,
      {
        x: screen.x,
        y: screen.y,
        below: screen.y < POPUP_BELOW_Y,
        tile: specs.map.grid.tilePx * this.camera.zoom,
        flip: screen.x < POPUP_FLIP_X,
      },
      {
        action: (id, index) => this.onTileAction(id, index),
        close: () => this.closePopup(),
      },
    );
    stage.append(skinDom(this.skin, popup));
  }

  protected onTileAction(id: string, index: number): void {
    const state = this.state;
    if (!state) return;
    if (id === 'expand') {
      this.onClaim(index);
      return;
    }
    if (id === 'enter') {
      this.enterTerritory(index);
      return;
    }
    if (id === 'build-ruin') {
      const result = buildRuin(state, index);
      if (!result.ok) {
        this.showToast(`유적을 건설할 수 없습니다: ${result.reason ?? ''}`);
        return;
      }
      this.showToast(`유적 건설 시작 · ${result.minutes}분 뒤 완료`);
      void this.persist(state);
      this.renderGame();
      return;
    }
    if (id === 'sortie') {
      // 주둔지에서 출정: 맞닿은 칸 중 공격·점령할 수 있는 곳을 점선으로 띄우고, 그 칸을 눌러 출정한다.
      const targets = sortieTargets(state);
      if (targets.length === 0) {
        this.showToast(t(this.skin, 'noSortieTarget', '주둔지와 맞닿은 칸 중 출정할 곳이 없습니다'));
        return;
      }
      this.sortieMode = true;
      state.selectedTile = null;
      this.showToast(`${t(this.skin, 'sortiePick', '점선 칸을 눌러 출정하세요')} · ${targets.length}곳`);
      this.renderGame();
      return;
    }
    if (id === 'return-army') {
      // 주둔지에서 누르면 그 칸의 팀, 본성에서 누르면 주둔 중인 팀 전부를 불러들인다.
      const here = squadsAt(state, index).map(teamKey);
      const result = startReturnArmy(state, index !== capitalIndex(state) && here.length > 0 ? here : undefined);
      if (!result.ok || !result.march) {
        this.showToast(`귀환할 수 없습니다: ${result.reason ?? ''}`);
        return;
      }
      this.sortieMode = false;
      this.showToast(`${t(this.skin, 'returnArmy', '본성 귀환')} · 도착 ${fmtDuration(result.march.arriveAt - result.march.departAt)}`);
      state.selectedTile = null;
      void this.persist(state);
      this.renderGame();
      return;
    }
    if (id === 'station') {
      const result = startStationMarch(state, index);
      if (!result.ok || !result.march) {
        this.showToast(`부대를 옮길 수 없습니다: ${result.reason ?? ''}`);
        return;
      }
      this.sortieMode = false;
      this.showToast(`${t(this.skin, 'stationArmy', '부대 이동')} · ${result.march.tiles}칸 · 도착 ${fmtDuration(result.march.arriveAt - result.march.departAt)}`);
      state.selectedTile = null;
      void this.persist(state);
      this.renderGame();
      return;
    }
    if (id === 'attack') {
      // 9만 에이커식: [점령] → `군대 선택` 모달에서 군대를 고르고 [확인]하면 출정한다.
      this.sortieMode = false;
      this.openDispatch(index);
      return;
    }
  }

  // ── 출정 모달(군대 선택)

  protected openDispatch(index: number): void {
    const state = this.state;
    if (!state) return;
    const cards = dispatchArmies(state, index);
    this.dispatch = { index, selected: defaultSelection(cards), prediction: null };
    state.selectedTile = null;
    this.renderGame();
  }

  protected buildDispatchNode(): HTMLElement {
    const state = this.state;
    const view = this.dispatch;
    if (!state || !view) return el('div');
    return buildDispatchModal(this.skin, state, view, {
      toggle: (armyId) => {
        if (!this.dispatch) return;
        this.dispatch.selected = toggleSelection(dispatchArmies(state, view.index), this.dispatch.selected, armyId);
        this.renderGame();
      },
      predict: () => {
        if (!this.dispatch) return;
        this.dispatch.prediction = predictBattle(state, view.index, undefined, this.dispatch.selected);
        this.renderGame();
      },
      closePrediction: () => {
        if (!this.dispatch) return;
        this.dispatch.prediction = null;
        this.renderGame();
      },
      close: () => {
        this.dispatch = null;
        this.renderGame();
      },
      confirm: () => this.confirmDispatch(),
    });
  }

  /** [확인]: 고른 팀들을 공격·점령 행군으로 보낸다(같은 시각에 닿아 함께 싸운다). */
  protected confirmDispatch(): void {
    const state = this.state;
    const view = this.dispatch;
    if (!state || !view) return;
    if (view.selected.length === 0) {
      this.showToast('출정할 군대를 고르세요.');
      return;
    }
    this.dispatch = null;
    const index = view.index;
    if (dispatchKind(state, index) === 'attack') this.launchAttack(index, view.selected);
    else this.launchClaim(index, view.selected);
    if (this.viewMode === 'interior' && state.marches.length > 0) this.setView('field');
  }

  protected launchAttack(index: number, selected?: readonly string[]): void {
    const state = this.state;
    if (!state) return;
    // v6: 점령 = 출정. 도착하면 전투가 벌어지고, 이기면 그 칸에 주둔한다(지면 본성으로 돌아온다).
    const result = selected ? launchDispatch(state, index, selected) : startAttackMarch(state, index);
    this.sortieMode = false;
    if (!result.ok || !result.march) {
      this.showToast(`출정할 수 없습니다: ${result.reason ?? ''}`);
      this.renderGame();
      return;
    }
    const march = result.march;
    this.showToast(
      `출정 · ${march.tiles}칸 · 도착 ${fmtDuration(march.arriveAt - march.departAt)}${march.via !== null ? ` (초소 ×${march.speedMul} 경유, 기본 ${fmtDuration(march.baseSeconds)})` : ''}`,
    );
    state.selectedTile = null;
    void this.persist(state);
    this.renderGame();
  }

  protected onClaim(target?: number): void {
    const state = this.state;
    if (!state) return;
    if (state.phase === 'choose-start') {
      this.showToast('먼저 시작 거점을 고르세요.');
      return;
    }
    const idx = target ?? state.selectedTile;
    if (idx === null || idx === undefined) {
      this.showToast('확장할 인접 타일을 먼저 선택하세요.');
      return;
    }
    const check = canClaim(state, idx);
    if (!check.ok) {
      this.showToast(`점령할 수 없습니다: ${check.reason}`);
      state.log.push({ at: state.clockMinutes, text: `점령 불가: ${check.reason}`, kind: 'error' });
      this.renderGame();
      return;
    }
    // 빈 땅 점령도 출전 부대가 행군해 도착해야 이뤄진다 → `군대 선택` 모달에서 [확인].
    this.sortieMode = false;
    this.openDispatch(idx);
  }

  protected launchClaim(idx: number, selected?: readonly string[]): void {
    const state = this.state;
    if (!state) return;
    // 빈 땅 점령도 출전 부대가 행군해 도착해야 이뤄진다(거점 4칸 이내는 빠르다).
    const result = selected ? launchDispatch(state, idx, selected) : startClaimMarch(state, idx);
    this.sortieMode = false;
    if (!result.ok || !result.march) {
      this.showToast(`점령할 수 없습니다: ${result.reason ?? ''}`);
      this.renderGame();
      return;
    }
    const march = result.march;
    this.showToast(`${t(this.skin, 'claimMarch', '점령 출정')} · ${march.tiles}칸 · 도착 ${fmtDuration(march.arriveAt - march.departAt)}`);
    state.selectedTile = null;
    void this.persist(state);
    this.renderGame();
  }

  // ── 보물상자 2단계 팝업

  protected buildChestNode(): HTMLElement {
    const state = this.state;
    if (!state) return el('div');
    return skinDom(
      this.skin,
      buildChestPopup(this.skin, state, {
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

  // ── HUD 액션
  protected onHudAction(action: string): void {
    if (action.startsWith('open:')) {
      this.openPanel(action.slice(5) as PanelId);
      return;
    }
    if (action.startsWith('production:')) {
      const resource = action.slice('production:'.length) as ProductionResource;
      this.production = resource === 'wood' || resource === 'stone' ? resource : 'food';
      this.renderGame();
      return;
    }
    if (action === 'toggle-march') {
      if (!this.marchOpen && (this.state?.marches.length ?? 0) === 0) {
        this.showToast(t(this.skin, 'noMarch', '진행 중인 행군이 없습니다.'));
        return;
      }
      this.applyMarchDrawer({ type: 'toggle' });
      return;
    }
    if (action === 'toggle-view') {
      if (this.viewMode === 'field' && this.state) this.enterTerritory(capitalIndex(this.state));
      else this.setView('field');
      return;
    }
    if (action === 'jump-capital') {
      const state = this.state;
      if (!state) return;
      const capital = state.factions.find((f) => f.id === state.playerId)?.capital ?? -1;
      if (capital < 0) {
        this.showToast('아직 거점이 없습니다.');
        return;
      }
      this.camera = { x: state.tiles[capital].x, y: state.tiles[capital].y, zoom: 1.3 };
      this.draw();
      this.showToast('내 거점으로 이동했습니다.');
      return;
    }
    if (action === 'close-modal') {
      this.closePanel();
    }
  }

  // ── 모달
  protected panelContext(): PanelContext {
    const state = this.state;
    if (!state) throw new Error('no state');
    return {
      skin: this.skin,
      state,
      settings: this.settings,
      skinId: this.skinId,
      updateSettings: (patch) => this.updateSettings(patch),
      selectSkin: (id) => this.selectSkin(id),
      focusTile: (index) => this.focusTile(index),
      act: (action) => this.onModalAction(action),
    };
  }

  protected focusTile(index: number): void {
    const state = this.state;
    if (!state) return;
    const tile = state.tiles[index];
    if (!tile) return;
    this.camera = { x: tile.x, y: tile.y, zoom: Math.max(1.1, this.camera.zoom) };
    this.panel = null;
    if (state.phase !== 'choose-start') state.selectedTile = capitalAnchor(state, index);
    this.renderGame();
  }

  protected openPanel(id: PanelId, tab?: string): void {
    if (this.panel) this.panelHistory.push({ ...this.panel });
    this.panel = tab ? { id, tab } : { id };
    this.renderGame();
  }

  protected closePanel(): void {
    this.panel = null;
    resetRecruitUi();
    this.renderGame();
  }

  /** 영지 탭 바로가기: 메인 화면 = 본성 화면, 식량·목재·석재 = 월드맵에서 그 자원지로 카메라 이동. */
  protected onTerritoryShortcut(target: string): void {
    const state = this.state;
    if (!state) return;
    this.panelHistory = [];
    resetRecruitUi();
    if (target === 'main') {
      this.panel = null;
      this.enterTerritory(capitalIndex(state));
      return;
    }
    const index = resourceShortcutTile(state, target);
    if (index === null) {
      this.showToast('찾을 수 있는 자원지가 없습니다.');
      return;
    }
    this.viewMode = 'field';
    this.focusTile(index);
  }


  protected buildModalNode(): HTMLElement {
    const panel = this.panel;
    if (!panel) return el('div');
    const result = panelFor(panel.id, this.panelContext(), panel.tab);
    const model: ModalModel = {
      panelId: panel.id,
      title: result.title,
      ...(result.subtitle ? { subtitle: result.subtitle } : {}),
      tabs: result.tabs,
      activeTab: result.activeTab,
      body: result.body,
      undoLabel: t(this.skin, 'undo', '되돌리기'),
      undoDisabled: this.panelHistory.length === 0,
      ...(result.cta ? { cta: result.cta } : {}),
      ...(result.note ? { note: result.note } : {}),
    };
    const handlers: ModalHandlers = {
      selectTab: (tabId) => {
        this.panel = { id: panel.id, tab: tabId };
        this.renderGame();
      },
      action: (actionId) => this.onModalAction(actionId),
      close: () => this.closePanel(),
    };
    return buildModal(model, handlers);
  }

  /** 설정 > 튜토리얼 다시 보기. 안내 카드는 v2 화면(AppV2)이 그린다. */
  protected restartTutorial(): void {
    this.showToast('튜토리얼은 새 화면에서 볼 수 있습니다.');
  }

  protected onModalAction(actionId: string): void {
    const state = this.state;
    if (!state) return;
    if (actionId === 'tutorial:restart') {
      this.restartTutorial();
      return;
    }
    if (actionId === 'undo') {
      const prev = this.panelHistory.pop();
      if (!prev) {
        this.showToast('되돌릴 단계가 없습니다.');
        return;
      }
      this.panel = prev;
      this.renderGame();
      return;
    }
    if (actionId === 'noop' || actionId === 'cta') return;
    if (actionId.startsWith('cheat:')) {
      const [, op, value] = parseAction(actionId);
      const result = runCheat(this.skin, state, op, value);
      if (result) {
        this.showToast(result.text);
        if (result.ok) void this.persist(state);
      }
      this.renderGame();
      return;
    }
    if (actionId === 'open-army') {
      this.openPanel('army');
      return;
    }
    // 병사 모집 탭 화면 안 선택(부대·병종·후보·수량): 저장하지 않고 다시 그리기만 한다.
    if (actionId.startsWith('rui:')) {
      const [, key, value] = parseAction(actionId);
      if (applyRecruitUi(key, value)) this.renderGame();
      return;
    }
    // 영지 탭 하단 바로가기: 메인 화면(본성) · 식량/목재/석재(월드맵 자원지)
    if (actionId.startsWith('territory:')) {
      this.onTerritoryShortcut(actionId.slice('territory:'.length));
      return;
    }
    // 군대 창: 필터 칩 · 보물상자 · 전투 보고(통계/다시보기)
    if (actionId.startsWith('troops-filter:')) {
      this.panel = { id: 'troops', tab: actionId.endsWith(':local') ? 'armies:local' : 'armies' };
      this.renderGame();
      return;
    }
    if (actionId === 'chest:popup') {
      this.chestOpen = true;
      this.renderGame();
      return;
    }
    if (actionId.startsWith('report:')) {
      const [, mode, id] = actionId.split(':');
      const entry = battleEntry(state, Number(id));
      if (!entry) {
        this.showToast('전투 기록을 찾을 수 없습니다.');
        return;
      }
      this.report = entry.report;
      this.reportOptions = mode === 'stats' ? { replayTab: 'stats' } : { replayTab: 'field', restart: true };
      this.panel = null;
      this.panelHistory = [];
      this.renderGame();
      return;
    }

    const [verb, a, b] = parseAction(actionId);
    let result: { ok: boolean; reason: string | null } = { ok: false, reason: '알 수 없는 동작' };
    switch (verb) {
      case 'build':
        result = startConstruction(state, a);
        break;
      case 'recruit':
        // `recruit:<병종>:<수>:army:<팀 열쇠>` = 끝나면 그 팀에 바로 넣는다(v2 모집 창).
        result = recruitSoldiers(state, a, Number(b ?? 1), { intoArmy: actionId.split(':')[3] === 'army', team: actionId.split(':')[4] });
        break;
      case 'draft':
        result = a === 'reroll' ? rerollDraft(state) : a === 'pick' ? pickDraft(state, Number(b ?? -1)) : result;
        break;
      case 'deploy':
        result = deploySquad(state, a, Number(b ?? 1));
        break;
      case 'recall':
        result = recallSquad(state, a, Number(b ?? 1));
        break;
      case 'train':
        result = trainSquad(state, a);
        break;
      case 'trainScroll':
        result = trainSquadWithScroll(state, a);
        break;
      case 'promote':
        result = promoteSquad(state, a);
        break;
      case 'hero':
        result = acquireHero(state, a);
        break;
      case 'embody':
        result = embodyHero(state, a, b ?? '');
        break;
      case 'craft':
        result = craftEquipment(state, a);
        break;
      case 'refine':
        result = refineEquipment(state, a);
        break;
      case 'refineFixer':
        result = refineEquipmentWithFixer(state, a);
        break;
      case 'recraft':
        result = recraftEquipment(state, a);
        break;
      case 'recraftUndo':
        result = undoRecraft(state, a);
        break;
      case 'optReroll':
        result = rerollOptions(state, a);
        break;
      case 'optLock':
        result = toggleOptionLock(state, a, Number(b ?? 0));
        break;
      case 'redraw':
        result = redrawHero(state, a);
        break;
      case 'equip':
        result = equipItem(state, a, b ?? '');
        break;
      case 'policy':
        result = proclaimPolicy(state, a);
        break;
      default:
        break;
    }
    if (!result.ok) {
      this.showToast(result.reason ?? '실행할 수 없습니다.');
      return;
    }
    this.showToast(verb === 'build' ? this.buildStartedText(state, a) : this.actionLabel(verb));
    void this.persist(state);
    this.renderGame();
  }

  /** 건설을 바로 시작했는지, 슬롯이 차서 대기열에 넣었는지 알린다. */
  private buildStartedText(state: GameState, id: string): string {
    return state.buildQueue?.includes(id) ? t(this.skin, 'buildQueued', '건설을 대기열에 넣었습니다.') : this.actionLabel('build');
  }

  protected actionLabel(verb: string): string {
    const labels: Record<string, string> = {
      build: t(this.skin, 'buildStarted', '건설을 시작했습니다.'),
      recruit: t(this.skin, 'recruitStarted', '모집을 시작했습니다.'),
      deploy: t(this.skin, 'deployDone', '부대에 배치했습니다.'),
      recall: t(this.skin, 'recallDone', '예비 병력으로 되돌렸습니다.'),
      train: t(this.skin, 'trainStarted', '훈련을 시작했습니다.'),
      trainScroll: t(this.skin, 'trainDone', '훈련했습니다.'),
      promote: t(this.skin, 'promoteDone', '승급했습니다.'),
      refineFixer: t(this.skin, 'refineDone', '제련했습니다.'),
      hero: t(this.skin, 'acquireDone', '영웅을 공봉했습니다.'),
      embody: t(this.skin, 'embodyDone', '영웅이 빙의했습니다.'),
      craft: t(this.skin, 'craftDone', '장비를 제작했습니다.'),
      recraft: t(this.skin, 'recraftDone', '장비를 재제작했습니다.'),
      recraftUndo: t(this.skin, 'recraftUndone', '재제작 전으로 되돌렸습니다.'),
      optReroll: t(this.skin, 'optionRerollDone', '옵션을 다시 뽑았습니다.'),
      optLock: t(this.skin, 'optionLockDone', '옵션 고정을 바꿨습니다.'),
      redraw: t(this.skin, 'redrawDone', '초상화를 다시 그렸습니다.'),
      refine: t(this.skin, 'refineDone', '제련했습니다.'),
      equip: t(this.skin, 'equipDone', '장비를 장착했습니다.'),
      policy: t(this.skin, 'policyStarted', '정책 반포를 시작했습니다.'),
    };
    return labels[verb] ?? '완료했습니다.';
  }

  // ── 렌더
  protected eventPoint(canvas: HTMLCanvasElement, e: PointerEvent | WheelEvent): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  protected viewport(canvas: HTMLElement): Viewport {
    const rect = canvas.getBoundingClientRect();
    return { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
  }

  protected tileIndex(x: number, y: number): number | null {
    const { w, h } = this.grid();
    if (x < 0 || y < 0 || x >= w || y >= h) return null;
    return y * w + x;
  }

  protected season(): SeasonId {
    if (!this.state) return 'spring';
    return weatherView(this.skin, this.state, this.settings).season.id;
  }

  /** 창 크기 변경·화면 회전·주소창 접힘 등으로 무대 크기가 바뀌면 캔버스 해상도를 다시 맞춘다. */
  protected stageObserver: ResizeObserver | null = null;
  protected stageSize = '';

  protected observeStageSize(stage: HTMLElement): void {
    this.stageObserver?.disconnect();
    this.stageObserver = null;
    const rect = stage.getBoundingClientRect();
    this.stageSize = `${Math.round(rect.width)}x${Math.round(rect.height)}`;
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', () => this.resize(), { once: true });
      return;
    }
    const observer = new ResizeObserver((entries) => {
      const box = entries[entries.length - 1]?.contentRect;
      if (!box || this.stage !== stage || !stage.isConnected) return;
      const size = `${Math.round(box.width)}x${Math.round(box.height)}`;
      if (size === this.stageSize) return;
      this.stageSize = size;
      this.resize();
      this.drawPopup();
    });
    observer.observe(stage);
    this.stageObserver = observer;
  }

  protected resize(): void {
    const canvas = this.canvas;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    for (const target of [this.canvas, this.marchCanvas, this.weatherCanvas]) {
      if (!target) continue;
      const rect = target.getBoundingClientRect();
      target.width = Math.max(1, Math.floor(rect.width * dpr));
      target.height = Math.max(1, Math.floor(rect.height * dpr));
      const ctx = target.getContext('2d');
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, target.width, target.height);
      }
    }
    this.weatherCtx = this.weatherCanvas?.getContext('2d') ?? null;
    this.marchCtx = this.marchCanvas?.getContext('2d') ?? null;
    this.draw();
    this.syncWeather(true);
  }

  protected draw(): void {
    if (this.drawFrame !== null) {
      if (typeof window !== 'undefined') window.cancelAnimationFrame?.(this.drawFrame);
      this.drawFrame = null;
    }
    const canvas = this.canvas;
    const ctx = this.ctx;
    const state = this.state;
    if (!canvas || !state) return;
    const view = this.viewport(canvas);
    const g = this.grid();
    this.camera = clampCamera(this.camera, view, g.w, g.h, g.tilePx);
    if (!ctx) {
      this.positionHighlight();
      return;
    }
    const season = this.season();
    const sprites = new ManifestSprites(this.skin.assets, this.loader, season);
    this.marchSprites = sprites;
    renderMap(ctx, state, this.skin, {
      camera: this.camera,
      viewport: view,
      tilePx: specs.map.grid.tilePx,
      // 대전 중 선택은 깜빡이는 .tile-highlight 브래킷이 맡는다(캔버스에도 그리면 깜빡임이 안 보인다).
      // 시작 위치 고르기 단계에서만 캔버스가 고정 브래킷을 그린다.
      selected: state.phase === 'choose-start' ? state.selectedTile : null,
      candidates: state.phase === 'choose-start' ? state.startCandidates : [],
      season,
      sprites,
      outposts: outposts(state).map((h) => h.index),
      stationed: (() => {
        // 주둔 중인 팀 표식: 첫 주둔 칸(그 칸의 팀 병력 합).
        const first = state.phase === 'playing' && armyGarrisoned(state) ? idleSquads(state).find((q) => typeof q.at === 'number')?.at : undefined;
        return typeof first === 'number'
          ? {
              index: first,
              troops: squadsAt(state, first).reduce((n, q) => n + q.count, 0),
              color: state.factions.find((f) => f.id === state.playerId)?.color,
            }
          : null;
      })(),
      sortieTargets: this.sortieMode ? sortieTargets(state) : [],
      tierOverlay:
        this.settings.levelOverlay && state.phase === 'playing'
          ? (index) => {
              const tile = state.tiles[index];
              // 내 땅·지나갈 수 없는 칸(물·산)은 칠하지 않는다.
              if (!tile || tile.owner === state.playerId || !passable(specs.map, tile)) return null;
              return { color: tileLevelTier(tileLevel(state, index)).tier.color };
            }
          : undefined,
    });
    this.drawMarches();
    this.syncMarchAnim();
    this.positionHighlight();
  }

  /**
   * 선택한 영토 네 모서리에 흰 코너 브래킷을 띄우고 계속 깜빡이게 한다(CSS 애니메이션 — 지도는 다시 그리지 않는다).
   * 카메라가 움직이거나 줌이 바뀔 때마다 draw() 끝에서 자리를 맞춘다.
   */
  protected positionHighlight(): void {
    const stage = this.stage;
    const canvas = this.canvas;
    const state = this.state;
    if (!stage || !canvas) return;
    let mark = stage.querySelector<HTMLElement>('.tile-highlight');
    const index = state && state.phase !== 'choose-start' ? state.selectedTile : null;
    if (index === null || index === undefined || !state?.tiles[index]) {
      mark?.remove();
      return;
    }
    if (!mark) {
      mark = el('div', { className: 'tile-highlight' });
      mark.setAttribute('aria-hidden', 'true');
      // 날씨 레이어 위, HUD·팝업 아래
      const weather = stage.querySelector('.weather-canvas');
      if (weather?.nextSibling) stage.insertBefore(mark, weather.nextSibling);
      else stage.append(mark);
    }
    const tile = state.tiles[index];
    const cell = this.grid().tilePx * this.camera.zoom;
    const p = tileToScreen(tile.x, tile.y, this.camera, this.viewport(canvas), this.grid().tilePx);
    mark.dataset.tile = String(index);
    // tileToScreen 은 칸의 가운데(렌더러와 같은 기준)
    // 칸 밖으로 6% 내어 영토 경계선과 겹치지 않는 테를 두른다(캔버스 브래킷과 같은 기준).
    const out = Math.max(1, cell * 0.06);
    mark.style.left = `${p.x - cell / 2 - out}px`;
    mark.style.top = `${p.y - cell / 2 - out}px`;
    mark.style.width = `${cell + out * 2}px`;
    mark.style.height = `${cell + out * 2}px`;
    mark.style.setProperty('--cell', `${cell}px`);
  }

  /** 날씨 레이어: 날씨/계절/설정이 바뀔 때만 파티클을 다시 만들고, 프레임마다 진행시킨다. */
  protected syncWeather(force = false): void {
    const canvas = this.weatherCanvas;
    const ctx = this.weatherCtx;
    const state = this.state;
    if (!canvas || !state) return;
    const view = weatherView(this.skin, state, this.settings);
    const key = `${view.weather.id}|${view.season.id}|${view.enabled ? 'on' : 'off'}`;
    const viewport = this.viewport(canvas);
    if (force || key !== this.particleKey) {
      this.particleKey = key;
      this.stopWeather();
      if (!ctx || !view.enabled) {
        this.preset = null;
        this.particles = [];
        return;
      }
      const made = weatherParticles(view.weather.id, viewport, state.seed + view.weather.slot);
      this.preset = made.preset;
      this.particles = made.particles;
      this.drawWeather();
      this.startWeather();
    }
  }

  protected drawWeather(): void {
    const ctx = this.weatherCtx;
    const canvas = this.weatherCanvas;
    if (!ctx || !canvas) return;
    const viewport = this.viewport(canvas);
    ctx.clearRect(0, 0, viewport.width, viewport.height);
    if (!this.preset || this.particles.length === 0) return;
    const season = this.season();
    drawWeatherLayer(ctx, this.particles, this.preset, {
      width: viewport.width,
      height: viewport.height,
      tint: seasonTheme(this.skin, season).particleTint,
      intensity: 1,
    });
  }

  protected startWeather(): void {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return;
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    this.lastFrameTime = 0;
    const frame = (now: number) => {
      if (!this.preset) return;
      const dt = this.lastFrameTime === 0 ? 0.016 : (now - this.lastFrameTime) / 1000;
      this.lastFrameTime = now;
      const canvas = this.weatherCanvas;
      if (!canvas) return;
      stepParticles(this.particles, this.preset, this.viewport(canvas), dt, Math.random);
      this.drawWeather();
      this.frameId = window.requestAnimationFrame(frame);
    };
    this.frameId = window.requestAnimationFrame(frame);
  }

  /** 지금 게임 상태의 행군을 지도 겹침용 데이터로 바꾼다(경로 칸 좌표 + 칸별 도착 시각). */
  protected marchOverlays(state: GameState): MarchOverlay[] {
    const now = nowSec(state);
    const capital = capitalIndex(state);
    return state.marches.map((m) => {
      const pos = marchPosition(state, m);
      const idx = m.path.findIndex((wp) => wp.at >= now);
      const step = idx <= 0 ? 0 : idx - 1;
      const fromCapital = m.from === capital;
      const fast = m.speedMul > 1 && (fromCapital ? step < m.fastTiles : step >= m.tiles - m.fastTiles);
      // 출정·귀환은 출전 부대(army)가 움직이고, 주둔 이동·소환은 싣고 가는 병력(troops)이다.
      const troops = m.usesArmy && m.troops.length === 0 ? state.army.filter((q) => marchCarries(m, teamKey(q))) : m.troops;
      return {
        id: m.id,
        // 지도 렌더러는 점령 출정을 출정과 같은 모양으로 그린다.
        kind: m.kind === 'claim' ? ('attack' as const) : m.kind === 'station' ? ('transfer' as const) : m.kind,
        points: m.path.map((wp) => ({ x: state.tiles[wp.index].x, y: state.tiles[wp.index].y })),
        times: m.path.map((wp) => wp.at),
        pos: { x: pos.x, y: pos.y },
        fast,
        arriveAt: m.arriveAt,
        soldierId: representativeSoldier(troops),
        troops: troops.reduce((n, t) => n + t.count, 0),
        label: MARCH_KIND_LABEL[m.kind],
      };
    });
  }

  /** 행군 겹침 캔버스만 다시 그린다(지도 본체·지형 레이어 캐시는 건드리지 않는다). */
  protected drawMarches(timeMs = clockMs()): void {
    const canvas = this.marchCanvas;
    const ctx = this.marchCtx;
    const state = this.state;
    if (!canvas || !ctx) return;
    const view = this.viewport(canvas);
    if (typeof ctx.clearRect === 'function') ctx.clearRect(0, 0, view.width, view.height);
    if (!state || state.marches.length === 0 || this.viewMode !== 'field') return;
    // 시계가 흐르는 동안(티커 작동 중)에만 다음 틱까지 미리 당겨 그린다.
    const speed = this.ticker !== null ? this.settings.marchSpeed : 0;
    drawMarchLayer(ctx, this.marchOverlays(state), {
      camera: this.camera,
      viewport: view,
      tilePx: specs.map.grid.tilePx,
      sprites: this.marchSprites ?? undefined,
      now: interpolatedNow(nowSec(state), timeMs - this.lastTickAt, speed),
      timeMs,
      reduced: prefersReducedMotion(),
    });
  }

  /** 행군이 보일 때만 애니메이션 루프를 돌리고, 없으면 멈춘다(동작 줄이기면 돌리지 않는다). */
  /** 지도 위에 계속 움직이는 것(행군·동맹 행군 등)이 있으면 애니메이션 루프를 돈다. */
  protected hasMapMotion(state: GameState): boolean {
    return state.marches.length > 0 || marchingJoints(state).length > 0;
  }

  protected syncMarchAnim(): void {
    const state = this.state;
    const want =
      !!state &&
      this.hasMapMotion(state) &&
      this.viewMode === 'field' &&
      !!this.marchCanvas?.isConnected &&
      typeof window !== 'undefined' &&
      typeof window.requestAnimationFrame === 'function' &&
      !prefersReducedMotion();
    if (!want) {
      this.stopMarchAnim();
      return;
    }
    if (this.marchFrame !== null) return;
    const frame = (now: number) => {
      this.marchFrame = null;
      this.drawMarches(now);
      this.syncMarchAnim();
    };
    this.marchFrame = window.requestAnimationFrame(frame);
  }

  protected stopMarchAnim(): void {
    if (this.marchFrame !== null && typeof window !== 'undefined') window.cancelAnimationFrame?.(this.marchFrame);
    this.marchFrame = null;
  }

  protected stopWeather(): void {
    if (this.frameId !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame?.(this.frameId);
    }
    this.frameId = null;
  }

  protected showToast(text: string, keep = false): void {
    this.toastText = text;
    const stage = this.stage;
    if (!stage) return;
    stage.querySelector('.toast')?.remove();
    stage.append(el('div', { className: 'toast', textContent: skinText(this.skin, text) }));
    // 화면을 다시 그려 이어 보여 주는 글(keep)도 시간이 지나면 사라진다.
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastText = '';
      this.stage?.querySelector('.toast')?.remove();
    }, keep ? TOAST_KEEP_MS : TOAST_MS);
  }
}

export { factionTerritoryCount, displayName };

/**
 * 모달 동작 id 를 (동사, 인자1, 인자2) 로 나눈다.
 * 장비 인스턴스 id 는 `eq:시드:분:순번` 처럼 ':' 를 품으므로, 장비 동작은 인스턴스 id 를 통째로 보존한다.
 */
export function parseAction(actionId: string): [string, string, string | undefined] {
  const sep = actionId.indexOf(':');
  if (sep < 0) return [actionId, '', undefined];
  const verb = actionId.slice(0, sep);
  const rest = actionId.slice(sep + 1);
  if (verb === 'refine' || verb === 'refineFixer' || verb === 'recraft' || verb === 'recraftUndo' || verb === 'optReroll') return [verb, rest, undefined];
  if (verb === 'equip' || verb === 'optLock') {
    const last = rest.lastIndexOf(':');
    return last < 0 ? [verb, rest, undefined] : [verb, rest.slice(0, last), rest.slice(last + 1)];
  }
  const [a, b] = rest.split(':');
  return [verb, a ?? '', b];
}

/** 아래 작은 글이 떠 있는 시간(ms). 도착 알림처럼 화면을 다시 그리며 띄운 글은 조금 더 길다. */
export const TOAST_MS = 2600;
export const TOAST_KEEP_MS = 4000;

/** 애니메이션 시계(ms). requestAnimationFrame 콜백 시각과 같은 기준. */
function clockMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
