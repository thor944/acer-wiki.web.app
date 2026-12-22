/** v2 도트 그림 공용: 글자 격자 패턴과 도형 도우미. */

export type Pattern = { rows: string[]; colors: Record<string, string> };

export const OUTLINE = '#5A3E2E';

/** 글자 격자를 만드는 작은 도우미(큰 건물·산을 손으로 줄 맞추지 않고 도형으로 그린다). */
export class Grid {
  readonly cells: string[][];
  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.cells = Array.from({ length: h }, () => Array.from({ length: w }, () => '.'));
  }
  set(x: number, y: number, ch: string): void {
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.cells[y][x] = ch;
  }
  rect(x0: number, y0: number, x1: number, y1: number, ch: string): void {
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) this.set(x, y, ch);
  }
  /** 가운데 cx, 위 반폭 → 아래 반폭으로 넓어지는 사다리꼴(기와지붕). */
  trap(cx: number, y0: number, y1: number, top: number, bottom: number, ch: string): void {
    for (let y = y0; y <= y1; y += 1) {
      const t = y1 === y0 ? 1 : (y - y0) / (y1 - y0);
      const half = Math.round(top + (bottom - top) * t);
      this.rect(Math.round(cx - half), y, Math.round(cx + half) - 1, y, ch);
    }
  }
  /** 비어 있는 칸 중 그림과 맞닿은 칸에 외곽선을 친다. */
  outline(ch = 'k'): this {
    const marks: [number, number][] = [];
    for (let y = 0; y < this.h; y += 1)
      for (let x = 0; x < this.w; x += 1) {
        if (this.cells[y][x] !== '.') continue;
        const near = [
          [x - 1, y],
          [x + 1, y],
          [x, y - 1],
          [x, y + 1],
        ].some(([nx, ny]) => this.cells[ny]?.[nx] !== undefined && this.cells[ny][nx] !== '.' && this.cells[ny][nx] !== ch);
        if (near) marks.push([x, y]);
      }
    for (const [x, y] of marks) this.cells[y][x] = ch;
    return this;
  }
  pattern(colors: Record<string, string>): Pattern {
    return { rows: this.cells.map((r) => r.join('')), colors };
  }
}
