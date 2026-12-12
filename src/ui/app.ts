import { specs } from '../spec';
import { createGame, chooseStart, claimTile, advanceTime, canClaim, factionTerritoryCount, ownedTiles } from '../core/game';
import { clampCamera, screenToTile, type Camera, type Viewport } from '../core/view';
import { BrowserStorage, loadGame, saveGame, hasSave } from '../core/save';
import { displayName, getSkin, skins, t, difficultyName, soldierName } from '../skins';
import { renderMap } from '../skins/default/renderer';
import type { Skin } from '../skins/types';
import type { GameState } from '../core/types';

const storage = new BrowserStorage();

export class App {
  private root: HTMLElement;
  private skin: Skin = getSkin('default');
  private state: GameState | null = null;
  private camera: Camera = { x: 24, y: 24, zoom: 1 };
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private toastText = '';
  private toastTimer: number | null = null;
  private dragging: { x: number; y: number; camX: number; camY: number } | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  async start(): Promise<void> {
    const saved = await hasSave(storage);
    this.renderTitle(saved);
  }

  private el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, children: (Node | string)[] = []): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    Object.assign(node, props);
    for (const child of children) node.append(child);
    return node;
  }

  private renderTitle(hasSaved: boolean): void {
    this.root.replaceChildren();
    const screen = this.el('div', { className: 'screen' });
    screen.append(
      this.el('h1', { textContent: t(this.skin, 'title', '영지 쟁탈') }),
      this.el('p', { className: 'hint', textContent: `${t(this.skin, 'chooseDifficulty')} · 스펙 ${specs.soldiers.specVersion} · 병종 ${specs.soldiers.soldiers.length}종 · 영웅 ${specs.heroes.heroes.length}명 · 장비 ${specs.equipment.equipment.length}종 · 정책 ${specs.policies.policies.length}종` }),
    );

    const list = this.el('div', { className: 'difficulty-list' });
    for (const d of specs.difficulty.difficulties) {
      const btn = this.el('button', {}, [
        document.createTextNode(difficultyName(this.skin, d)),
        this.el('small', {
          textContent: `시작 후보 ${d.startCandidates}곳 · AI 세력 소형 ${d.aiLordCount.small}/중형 ${d.aiLordCount.medium}/대형 ${d.aiLordCount.large} · AI 공격성 ×${d.aiAggression.toFixed(2)} · 성장 ×${d.aiGrowthPerHour}`,
        }),
      ]);
      btn.addEventListener('click', () => this.newGame(d.id));
      list.append(btn);
    }
    screen.append(list);

    if (hasSaved) {
      const loadBtn = this.el('button', { className: 'primary', textContent: t(this.skin, 'load', '불러오기') });
      loadBtn.addEventListener('click', () => void this.continueGame());
      screen.append(loadBtn);
    }

    const skinRow = this.el('div', { className: 'controls' });
    for (const key of Object.keys(skins)) {
      const b = this.el('button', { textContent: `스킨: ${skins[key].name}` });
      b.addEventListener('click', () => {
        this.skin = skins[key];
        this.restartView(hasSaved);
      });
      skinRow.append(b);
    }
    screen.append(skinRow);
    this.root.append(screen);
  }

  private restartView(hasSaved: boolean): void {
    if (this.state) this.renderGame();
    else this.renderTitle(hasSaved);
  }

  private newGame(difficultyId: string): void {
    const seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
    this.state = createGame(difficultyId, seed);
    const cap = this.state.startCandidates[0];
    if (cap !== undefined) {
      this.camera = { x: this.state.tiles[cap].x, y: this.state.tiles[cap].y, zoom: 1.2 };
    }
    this.renderGame();
  }

  private async continueGame(): Promise<void> {
    const loaded = await loadGame(storage);
    if (!loaded) {
      this.showToast('저장된 게임을 읽을 수 없습니다.');
      return;
    }
    this.state = loaded;
    const cap = loaded.factions.find((f) => f.id === loaded.playerId)?.capital ?? 0;
    if (cap >= 0) this.camera = { x: loaded.tiles[cap].x, y: loaded.tiles[cap].y, zoom: 1.2 };
    this.renderGame();
  }

  private renderGame(): void {
    const state = this.state;
    if (!state) return;
    this.root.replaceChildren();
    const wrap = this.el('div', { className: 'game' });

    // HUD
    const hud = this.el('div', { className: 'hud' });
    const r = state.resources;
    hud.append(
      this.el('span', {}, [document.createTextNode(`${t(this.skin, 'food', '식량')} `), this.el('b', { textContent: Math.round(r.food).toString() })]),
      this.el('span', {}, [document.createTextNode(`${t(this.skin, 'wood', '목재')} `), this.el('b', { textContent: Math.round(r.wood).toString() })]),
      this.el('span', {}, [document.createTextNode(`${t(this.skin, 'stone', '석재')} `), this.el('b', { textContent: Math.round(r.stone).toString() })]),
      this.el('span', {}, [document.createTextNode(`${t(this.skin, 'iron', '철')} `), this.el('b', { textContent: Math.round(r.iron).toString() })]),
      this.el('span', {}, [document.createTextNode(`${t(this.skin, 'rewardPoint', '보상 포인트')} `), this.el('b', { textContent: String(r.rewardPoint) })]),
      this.el('span', {}, [document.createTextNode(`${t(this.skin, 'territory', '영지')} `), this.el('b', { textContent: `${ownedTiles(state).length}` })]),
      this.el('span', {}, [document.createTextNode(`${t(this.skin, 'time', '시각')} `), this.el('b', { textContent: fmtClock(state.clockMinutes) })]),
      this.el('span', {}, [
        document.createTextNode(`${t(this.skin, 'army', '부대')} `),
        this.el('b', {
          textContent: state.army.length
            ? state.army
                .map((s) => `${soldierName(this.skin, specs.soldiers.soldiers.find((x) => x.id === s.soldierId)!)} ×${s.count}(Lv${s.level})`)
                .join(', ')
            : '없음',
        }),
      ]),
    );
    wrap.append(hud);

    // 보드
    const boardWrap = this.el('div', { className: 'board-wrap' });
    const canvas = this.el('canvas');
    boardWrap.append(canvas);
    wrap.append(boardWrap);
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');

    // 컨트롤
    const controls = this.el('div', { className: 'controls' });
    const claimBtn = this.el('button', { className: 'primary', textContent: t(this.skin, 'claim', '확장') });
    claimBtn.addEventListener('click', () => this.onClaim());
    const timeBtn = this.el('button', { textContent: t(this.skin, 'endTurn', '시간 보내기') });
    timeBtn.addEventListener('click', () => {
      advanceTime(state, 30);
      void saveGame(state, storage);
      this.renderGame();
    });
    const saveBtn = this.el('button', { textContent: t(this.skin, 'save', '저장') });
    saveBtn.addEventListener('click', () => {
      void saveGame(state, storage).then(() => this.showToast('저장했습니다.'));
    });
    const newBtn = this.el('button', { textContent: t(this.skin, 'newGame', '새 게임') });
    newBtn.addEventListener('click', () => {
      this.state = null;
      void this.start();
    });
    controls.append(claimBtn, timeBtn, saveBtn, newBtn);

    if (state.phase === 'choose-start') {
      controls.prepend(
        this.el('span', { textContent: t(this.skin, 'chooseStartHint', '후보를 눌러 거점을 세우세요.'), className: 'hint' }),
      );
    }
    wrap.append(controls);

    // 로그
    const log = this.el('div', { className: 'log' });
    for (const entry of state.log.slice(-6)) {
      log.append(this.el('div', { className: entry.kind, textContent: `[${fmtClock(entry.at)}] ${entry.text}` }));
    }
    wrap.append(log);

    this.root.append(wrap);
    this.attachCanvasEvents(canvas);
    this.resize();
    window.addEventListener('resize', () => this.resize(), { once: true });
    this.draw();
    if (this.toastText) this.showToast(this.toastText, true);
  }

  private attachCanvasEvents(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.state) return;
      const { x, y } = this.eventPoint(canvas, e);
      const tile = screenToTile(x, y, this.camera, this.viewport(canvas), specs.map.grid.tilePx);
      const idx = this.tileIndex(tile.x, tile.y);
      if (this.state.phase === 'choose-start') {
        if (idx !== null && this.state.startCandidates.includes(idx)) {
          chooseStart(this.state, idx);
          void saveGame(this.state, storage);
          this.renderGame();
        }
        return;
      }
      this.dragging = { x: e.clientX, y: e.clientY, camX: this.camera.x, camY: this.camera.y };
      this.state.selectedTile = idx;
      this.draw();
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging || !this.state) return;
      const scale = specs.map.grid.tilePx * this.camera.zoom;
      const dx = (e.clientX - this.dragging.x) / scale;
      const dy = (e.clientY - this.dragging.y) / scale;
      const moved = Math.abs(e.clientX - this.dragging.x) + Math.abs(e.clientY - this.dragging.y);
      if (moved > 6) {
        this.camera = clampCamera({ ...this.camera, x: this.dragging.camX - dx, y: this.dragging.camY - dy }, this.viewport(canvas), specs.map.grid.mvpWidth, specs.map.grid.mvpHeight, specs.map.grid.tilePx);
        this.draw();
      }
    });

    canvas.addEventListener('pointerup', () => {
      this.dragging = null;
    });

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      this.camera = clampCamera({ ...this.camera, zoom: this.camera.zoom * factor }, this.viewport(canvas), specs.map.grid.mvpWidth, specs.map.grid.mvpHeight, specs.map.grid.tilePx);
      this.draw();
    }, { passive: false });
  }

  private eventPoint(canvas: HTMLCanvasElement, e: PointerEvent | WheelEvent): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private viewport(canvas: HTMLCanvasElement): Viewport {
    const rect = canvas.getBoundingClientRect();
    return { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
  }

  private tileIndex(x: number, y: number): number | null {
    const w = specs.map.grid.mvpWidth;
    const h = specs.map.grid.mvpHeight;
    if (x < 0 || y < 0 || x >= w || y >= h) return null;
    return y * w + x;
  }

  private resize(): void {
    const canvas = this.canvas;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    if (this.ctx) this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw();
  }

  private draw(): void {
    const canvas = this.canvas;
    const ctx = this.ctx;
    const state = this.state;
    if (!canvas || !ctx || !state) return;
    const view = this.viewport(canvas);
    this.camera = clampCamera(this.camera, view, specs.map.grid.mvpWidth, specs.map.grid.mvpHeight, specs.map.grid.tilePx);
    renderMap(ctx, state, this.skin, {
      camera: this.camera,
      viewport: view,
      tilePx: specs.map.grid.tilePx,
      selected: state.selectedTile,
      candidates: state.phase === 'choose-start' ? state.startCandidates : [],
    });
  }

  private onClaim(): void {
    const state = this.state;
    if (!state) return;
    if (state.phase === 'choose-start') {
      this.showToast('먼저 시작 거점을 고르세요.');
      return;
    }
    const idx = state.selectedTile;
    if (idx === null) {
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
    const result = claimTile(state, idx);
    if (result.report) {
      this.showToast(
        result.claimed
          ? `승리! ${result.report.rounds}합 · 아군 손실 ${result.report.attackerLosses} · 적 손실 ${result.report.defenderLosses}`
          : `패배… 아군 손실 ${result.report.attackerLosses}`,
      );
    } else if (result.claimed) {
      this.showToast(`점령 완료 · 식량 -${check.foodCost}`);
    }
    void saveGame(state, storage);
    this.renderGame();
  }

  private showToast(text: string, keep = false): void {
    this.toastText = text;
    const wrap = this.root.querySelector('.board-wrap');
    if (!wrap) return;
    wrap.querySelector('.toast')?.remove();
    wrap.append(this.el('div', { className: 'toast', textContent: text }));
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    if (!keep) {
      this.toastTimer = window.setTimeout(() => {
        this.toastText = '';
        wrap.querySelector('.toast')?.remove();
      }, 2600);
    }
  }
}

function fmtClock(minutes: number): string {
  const day = 1 + Math.floor(minutes / 1440);
  const hh = Math.floor((minutes % 1440) / 60);
  const mm = minutes % 60;
  return `${day}일 ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export { factionTerritoryCount, displayName };
