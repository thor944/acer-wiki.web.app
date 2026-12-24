import type { ColorVision } from '../ui/model';
import { V2_MAP, V2_TOKENS } from './tokens';

/**
 * 지도·행군 캔버스가 쓰는 '편' 색(내 땅·동맹·남의 땅·내 행군).
 * 기본은 초록·파랑·빨강이라 적록 색약에서는 내 땅과 남의 땅이 구별되지 않는다.
 * 색약 안전(`safe`)은 색약 안전 팔레트(Okabe–Ito 파랑·주황, Tol 자주)로 바꾸고, 남의 땅 경계를 점선으로 그려 색 말고도 구별되게 한다.
 */
export interface SideColors {
  mine: string;
  ally: string;
  enemy: string;
  /** 내 행군 선·표식 */
  march: string;
  /** 남의 땅 경계를 점선으로 그리는가 */
  enemyDashed: boolean;
}

export const SIDE_COLORS: Readonly<Record<ColorVision, SideColors>> = {
  normal: { mine: V2_MAP.mineLine, ally: V2_MAP.allyLine, enemy: V2_MAP.enemyLine, march: V2_TOKENS.green, enemyDashed: false },
  safe: { mine: '#0072B2', ally: '#882255', enemy: '#D55E00', march: '#0072B2', enemyDashed: true },
};

let active: ColorVision = 'normal';

/** 지금 색 보기 설정을 바꾼다(앱이 설정을 읽거나 바꿀 때 부른다). */
export function setColorVision(vision: ColorVision): void {
  active = SIDE_COLORS[vision] ? vision : 'normal';
}

export function colorVision(): ColorVision {
  return active;
}

export function sideColors(): SideColors {
  return SIDE_COLORS[active];
}

/**
 * 색각 이상 흉내(Machado 2009, 심도 1.0). 테스트에서 '색약 안전' 색끼리 색약 눈에도 떨어져 보이는지 재는 데 쓴다.
 * 결과는 sRGB 0~255.
 */
export function simulateCvd(hex: string, kind: 'protan' | 'deutan' | 'tritan'): [number, number, number] {
  const M: Record<typeof kind, number[][]> = {
    protan: [
      [0.152286, 1.052583, -0.204868],
      [0.114503, 0.786281, 0.099216],
      [-0.003882, -0.048116, 1.051998],
    ],
    deutan: [
      [0.367322, 0.860646, -0.227968],
      [0.280085, 0.672501, 0.047413],
      [-0.01182, 0.04294, 0.968881],
    ],
    tritan: [
      [1.255528, -0.076749, -0.178779],
      [-0.078411, 0.930809, 0.147602],
      [0.004733, 0.691367, 0.3039],
    ],
  };
  const n = parseInt(hex.slice(1), 16);
  const lin = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const m = M[kind];
  const out = m.map((row) => Math.min(1, Math.max(0, row[0] * lin[0] + row[1] * lin[1] + row[2] * lin[2])));
  const enc = out.map((c) => Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)));
  return [enc[0], enc[1], enc[2]];
}
