/**
 * v2 건물 이미지(사용자 제공 PNG를 다듬은 것) — `public/sprites/v2/buildings/<id>.png`.
 *
 * 192×192 투명 PNG, 가로 가운데 · 바닥선 고정(아래 3px 여백), 2px 짙은 외곽선.
 * 이미지가 없는 건물이나 불러오기에 실패하면 `building-art.ts` 의 도트로 대신 그린다.
 *
 * 원본 파일 → 우리 건물 id
 *   office → research(관청) · shrine → heroHall(사당) · stable → stable(마방) · training_ground → drill(연병장)
 *   wall → castleWall(성벽) · warehouse → warehouse(창고) · arsenal → factory(화기청) · barracks → barracks(군영)
 *   beacon → watchtower(봉수대) · blacksmith → smithy(대장간) · garrison → frontier(진·관) · granary → barn(곡창)
 *   hospital → hospital(혜민서) · market → unionMarket(저잣거리) · ministry_rites → embassy(예조)
 *   farm · lumber · quarry 는 영지 안 건물이 아니라 외부 영토 자원 건물이라 `holdingImageUrl` 로 따로 쓴다.
 */
export const BUILDING_IMAGE_SIZE = 192;

export const BUILDING_IMAGE_IDS: readonly string[] = [
  'barn', 'warehouse', 'barracks', 'stable', 'smithy', 'research', 'drill', 'heroHall',
  'embassy', 'frontier', 'watchtower', 'factory', 'unionMarket', 'castleWall', 'hospital',
];

/** 건물 이미지 경로(없는 id 는 null). 거점은 성 그림(`capital-*.png`)을 따로 쓴다. */
export function buildingImageUrl(id: string): string | null {
  return BUILDING_IMAGE_IDS.includes(id) ? `sprites/v2/buildings/${id}.png` : null;
}

/** 외부 영토 자원 건물 이미지(192×192 투명 PNG, `public/sprites/v2/holding/<id>.png`). 농장 = 목장 그림. */
export const HOLDING_IMAGE_IDS: readonly string[] = ['farm', 'lumberMill', 'quarry'];

export function holdingImageUrl(id: string): string | null {
  return HOLDING_IMAGE_IDS.includes(id) ? `sprites/v2/holding/${id}.png` : null;
}

/**
 * 영지 안 내성 본전 그림(사용자 제공 256×256 투명 PNG, 알파 0/255 정리). 영지 화면의 거점 슬롯에만 쓴다.
 * 월드맵·건물 정보 창의 거점은 외성까지 그린 성 그림(`capital-*.png`)을 그대로 쓴다.
 */
export const INNER_PALACE_URL = 'sprites/v2/inner-palace.png';
export const INNER_PALACE_SIZE = 256;
