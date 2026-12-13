/**
 * 문자열 격자 픽셀 아트.
 *
 * 한 글자 = 한 픽셀, `.` 은 투명. 팔레트 글자는 `PIXEL_PALETTE` 를 쓰고 스프라이트별로 덮어쓸 수 있다.
 * 같은 줄에서 같은 색이 이어지면 한 덩어리(run)로 묶어, Canvas 는 `fillRect` 몇 번으로,
 * DOM 은 `<rect>` 몇 개짜리 SVG 로 그린다. 이미지 파일·DOM 없이도 동작한다(테스트·서버 렌더 공용).
 */

export const PIXEL_PALETTE: Record<string, string> = {
  k: '#3b2a1e', // 외곽선
  w: '#fff7e3', // 흰색
  y: '#f4c542', // 노랑
  Y: '#c98f1d', // 짙은 노랑
  o: '#e58a2e', // 주황
  r: '#d9473a', // 빨강
  R: '#8e2b22', // 짙은 빨강
  g: '#7cbf4e', // 초록
  G: '#3f7f35', // 짙은 초록
  h: '#a6d46e', // 밝은 초록
  b: '#6fb3e0', // 파랑
  B: '#2f6e9e', // 짙은 파랑
  s: '#d3cec0', // 밝은 돌
  l: '#a7a29a', // 돌
  S: '#7d776b', // 짙은 돌
  n: '#b07a45', // 갈색
  N: '#6e4628', // 짙은 갈색
  p: '#f2a8c0', // 분홍
  i: '#5d6b78', // 철
  I: '#3d4752', // 짙은 철
};

export interface PixelRun {
  x: number;
  y: number;
  w: number;
  color: string;
}

export interface PixelArt {
  width: number;
  height: number;
  runs: PixelRun[];
}

export function parsePixelArt(rows: readonly string[], palette: Record<string, string> = {}): PixelArt {
  const width = Math.max(0, ...rows.map((r) => r.length));
  const runs: PixelRun[] = [];
  rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const ch = row[x];
      if (ch === '.' || ch === ' ') {
        x += 1;
        continue;
      }
      let end = x + 1;
      while (end < row.length && row[end] === ch) end += 1;
      const color = palette[ch] ?? PIXEL_PALETTE[ch];
      if (color) runs.push({ x, y, w: end - x, color });
      x = end;
    }
  });
  return { width, height: rows.length, runs };
}

/** (x,y) 에 한 변 `size` 정사각형 안으로 비율을 지켜 그린다(아래 가운데 정렬). */
export function drawPixelArt(
  ctx: CanvasRenderingContext2D,
  art: PixelArt,
  x: number,
  y: number,
  size: number,
): void {
  if (art.width === 0 || art.height === 0) return;
  const px = size / Math.max(art.width, art.height);
  const ox = x + (size - art.width * px) / 2;
  const oy = y + (size - art.height * px);
  let last = '';
  for (const run of art.runs) {
    if (run.color !== last) {
      ctx.fillStyle = run.color;
      last = run.color;
    }
    // 이웃 픽셀 사이 틈이 보이지 않게 반 픽셀씩 겹친다
    ctx.fillRect(ox + run.x * px, oy + run.y * px, run.w * px + 0.5, px + 0.5);
  }
}

/** 인라인 SVG 문자열(UI 아이콘용). */
export function pixelArtSvg(art: PixelArt, className = 'px-icon'): string {
  const rects = art.runs
    .map((r) => `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="1" fill="${r.color}"/>`)
    .join('');
  return (
    `<svg class="${className}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${art.width} ${art.height}"` +
    ` shape-rendering="crispEdges" aria-hidden="true" focusable="false">${rects}</svg>`
  );
}
