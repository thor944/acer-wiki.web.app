import type { DiplomacyState } from './diplomacy';
import type { PoliticsState } from './politics';
import type { DifficultyDef, MapSpec } from '../spec/types';

export type TerrainId = 'plain' | 'forest' | 'hill' | 'water' | 'mountain';
export type PlotId = 'crop' | 'wood' | 'stone' | 'iron';
export type FactionKind = 'player' | 'ai';
export type LordSize = 'small' | 'medium' | 'large';
export type GamePhase = 'choose-start' | 'playing' | 'victory' | 'defeat';

export interface Plot {
  kind: PlotId;
  level: number;
}

export interface Beast {
  name: string;
  level: number;
  hp: number;
  atk: number;
  moveRange: number;
  attackRange: number;
}

export interface Tile {
  index: number;
  x: number;
  y: number;
  terrain: TerrainId;
  plot: Plot | null;
  structure: string | null;
  beast: Beast | null;
  owner: string | null;
  protectionUntil: number;
  /** 원작 땅 hp(내구도) 남은 값. 없으면 아직 안 깎임(landAttr hp 그대로). */
  landHp?: number;
}

export interface Faction {
  id: string;
  name: string;
  kind: FactionKind;
  size: LordSize | 'player';
  capital: number;
  aggression: number;
  growthPerHour: number;
  hpMul: number;
  atkMul: number;
  color: string;
  /** AI 세력 소유 병력(M3). 플레이어 세력은 0. */
  troops: number;
  /** AI 세력 군량(M3). 확장·유지비에 쓰인다. */
  food: number;
  /** 이 시각까지 플레이어를 공격하지 않는다(방어 성공 후 휴전). */
  truceUntil: number;
  /** 다음 침공 계획 시각 */
  nextInvasionAt: number;
  /** 다음 AI 간 교전 시각 */
  nextSkirmishAt: number;
  /** 확장 몫 누적(틱이 짧아도 확장이 사라지지 않게 소수점을 모은다) */
  expandCarry?: number;
  /** M5: 소속 연맹의 맹주 세력 id(맹주는 자기 id, 플레이어는 없음) */
  leaderId?: string | null;
  /** M5: 맹주 거점 함락 등으로 대전에서 이탈한 시각 */
  eliminatedAt?: number | null;
  /** AI 초소·성주성(플레이어는 state.holdings). 짓는 중이면 buildEndsAt */
  outposts?: AiOutpost[];
  /** 정치 3단계: 내 영주들이 일으킨 반란군(외교·확장·AI 간 교전 없이 수도로만 진군한다) */
  rebel?: boolean;
  /** AI 초소 자재(목재+석재 합) */
  materials?: number;
}

/** AI 세력 초소 한 곳. level 0 + buildEndsAt = 새로 짓는 중. */
export interface AiOutpost {
  index: number;
  level: number;
  buildEndsAt: number | null;
}

/** 공동 공격 한 건(diplomacy.json jointAttack). 시각은 게임 초(clockMinutes × 60 + subSeconds). */
export interface JointAttack {
  id: number;
  /** 요청을 받아들인 동맹 */
  allyId: string;
  /** 함께 칠 땅 */
  targetIndex: number;
  /** 요청할 때의 땅 주인(도착했을 때 바뀌었으면 싸우지 않고 돌아간다) */
  targetOwner: string;
  /** 동맹이 보낸 병력 */
  troops: number;
  requestedAt: number;
  /** 동맹 군대 도착 시각 */
  arriveAt: number;
  /** 동맹 군대가 떠난 칸(요청할 때 목표에 가장 가까운 동맹 땅, 지도 표시용) */
  fromIndex?: number;
  /** 동맹 군대가 아직 가는 중인가 */
  marching: boolean;
  /** 앞 전투들에서 살아남은 수비군 수(아직 싸우지 않았으면 null) */
  defendersLeft: number | null;
  /** 땅을 차지한 쪽(플레이어 id·동맹 id, 아직이면 null) */
  capturedBy: string | null;
  /** 이 시각이 지나면 수비 피해가 이어지지 않는다(동맹 도착·결판 뒤 carryOverMinutes) */
  expiresAt: number;
}

/** 랜덤 돌림판 장부(wheel.json). */
export interface WheelState {
  /** 마지막으로 돌린 게임 날(첫날 1) */
  day: number;
  /** 그날 돌린 횟수 */
  used: number;
  /** 다음 보상 ×3 대기 중 */
  boosted: boolean;
  /** 돌림판 보상·치트로 창고 한도를 넘긴 자원의 보유량. 이 양까지는 시간이 흘러도 깎지 않는다. */
  held?: Record<string, number>;
}

/** 저잣거리 하루 장부(diplomacy.json market). 날이 바뀌면 비운다. */
export interface MarketState {
  /** 장부의 날(`d<일>`) */
  day: string;
  /** 오늘 쓴 거래량(내는 쪽 가치 합) */
  usedValue: number;
  /** 세력별 오늘 산 양(상대 재고 차감) */
  bought: Record<string, Record<string, number>>;
  /** 세력별 오늘 거래로 오른 우호도 */
  relationGained: Record<string, number>;
  /** 상인이 돌아오는 시각(게임 분). 없거나 지났으면 거래할 수 있다. */
  merchantBackAt?: number;
}

export interface Resources {
  food: number;
  wood: number;
  stone: number;
  iron: number;
  ingot: number;
  coin: number;
  /** 경험치 두루마리: 훈련 비용 대신 쓴다(목재 자원지 보물상자) */
  scroll: number;
  /** 승급패: 훈련 없이 병종 레벨 +1(목재 자원지 상급 보물상자) */
  levelUp: number;
  /** 고정기: 제련 때 철 대신 쓴다(석재 자원지 보물상자) */
  fixer: number;
}

/**
 * 부대(편성 단위). 병종 1종이 한 부대이며, 영웅 1명이 빙의하고 장비를 장착한다.
 * `army` 는 출전 부대, `reserve` 는 징집해 대기 중인 병력이다.
 */
export interface SquadUnit {
  /** 팀 열쇠(같은 병종의 둘째 팀부터: `long_spear~2`). 없으면 병종 id 가 열쇠다. `squads.ts teamKey` 로 읽는다. */
  id?: string;
  soldierId: string;
  level: number;
  count: number;
  heroId: string | null;
  equipmentIds: string[];
  /** 이 팀이 주둔한 칸(본성이 아닌 내 땅). 없거나 null 이면 본성. */
  at?: number | null;
}

/** 거점 건물. level 0 = 미건설, buildEndsAt 이 있으면 건설/업그레이드 진행 중. */
export interface BuildingState {
  id: string;
  level: number;
  buildEndsAt: number | null;
}

/** 징집 대기열. 끝나면 reserve 로 들어간다. */
/** 진행 중인 훈련: 끝나면 해당 병종(부대·예비 모두)의 레벨이 toLevel 이 된다. */
export interface TrainingOrder {
  /** 팀 열쇠(그 병종의 첫 팀·예비 병력은 병종 id 그대로) */
  soldierId: string;
  toLevel: number;
  endsAt: number;
}

export interface RecruitOrder {
  id: string;
  soldierId: string;
  count: number;
  level: number;
  endsAt: number;
  /** 끝나면 예비 대신 부대에 바로 넣는다(같은 병종 부대 충원 → 빈 슬롯에 새 부대 → 넘치면 예비) */
  intoArmy?: boolean;
  /** 들어갈 팀 열쇠(아직 없는 열쇠면 새 팀). 없으면 예전 규칙(그 병종의 팀). */
  team?: string;
}

/** 재능 1칸: 단계와 heroes.json talents[tier] 의 인덱스. 같은 재능이 여러 칸이면 중첩이다. */
export interface TalentPick {
  tier: 'basic' | 'intermediate' | 'advanced';
  index: number;
}

/** 보유 영웅. */
export interface HeroState {
  id: string;
  level: number;
  acquiredAt: number;
  /** M4: 초상화 급수(management.talent.grades 의 인덱스, 0 = 7급) */
  grade: number;
  /** M4: 현재 급수에서 다시 그린 횟수(천장 계산) */
  redraws: number;
  /** M4: 누적 다시 그리기 횟수(난수 시드) */
  draws: number;
  /** M4: 현재 재능 칸 */
  talents: TalentPick[];
}

/** 보유 장비 1개(인스턴스). 능력치는 스펙 범위에서 뽑아 고정한다. */
export interface EquipmentInst {
  id: string;
  itemId: string;
  refine: number;
  hp: number;
  atk: number;
  equippedSoldierId: string | null;
  /** M4: 붙은 효과(일반 장비 2개 — 대전 효과 풀에서, 전용 무기 1개 — 자기 효과)와 굴림값 */
  effects: EquipmentEffectRef[];
  /** M4: 재제작 횟수 */
  recrafts: number;
  /** M4: 재제작 성장치 %(명광 갑옷·백참도: management.craft.growthStats 순서) */
  growth: number[];
  /** 전용 무기 랜덤 옵션 슬롯(management.exclusiveOptions). 일반 장비는 없다. */
  options?: ExclusiveOption[];
  /** 전용 무기 옵션 리롤 횟수(난수 시드) */
  optionRerolls?: number;
  /** 효과를 마지막으로 굴린 시각(제작·재제작, 분). 시간 깃발의 계절 성장 기준. 없으면 0(대전 시작). */
  effectsRolledAt?: number;
  /** 마지막 재제작 직전 값(되돌리기 1회용). 되돌리거나 제작 직후면 없다. */
  before?: { hp: number; atk: number; effects: EquipmentEffectRef[]; effectsRolledAt?: number };
}

/** 전용 무기 랜덤 옵션 1칸: 옵션 풀 id + 굴린 수치 + 고정기 잠금 여부. */
export interface ExclusiveOption {
  id: string;
  value: number;
  locked: boolean;
}

/** 장비에 붙은 효과 1개: equipment-effects.json 의 항목 id + 0~1 굴림값. */
export interface EquipmentEffectRef {
  itemId: string;
  roll: number;
}

/** M4: 정책(천추백련·전쟁 준비·군웅 집결)으로 받은 무료 사용권. */
export interface Freebies {
  craft: number;
  recruit: number;
  train: number;
  /** 무료 부상병 치료권(정책 뛰어난 의술). 예전 세이브에는 없다(save.ts normalize 가 0으로 채운다). */
  heal: number;
}

/** 병원 치료 1건. 끝나면 같은 레벨로 예비 병력에 돌아온다. */
export interface HealOrder {
  id: string;
  soldierId: string;
  level: number;
  count: number;
  endsAt: number;
}

/** 병원 상태: 치료를 기다리는 부상병과 치료 대기열. */
export interface HospitalState {
  wounded: TroopStack[];
  heals: HealOrder[];
  /** 부상 판정 횟수(결정적 난수 시드) */
  rolls: number;
  /** 다음 치료 id */
  seq: number;
}

/** 연구소 정책 연구 1건(management.json policy). */
/** 위탁 경로의 한 지점. owner = 찍을 때의 땅 주인(달라지면 멈춘다). */
export interface DelegationTarget {
  index: number;
  owner: string | null;
}

/** 군대 위탁 대기열 하나(core/delegation.ts). */
export interface DelegationQueue {
  /** 팀(병종 id, 최대 5) */
  teams: string[];
  /** 경로(찍은 순서, 최대 6) */
  targets: DelegationTarget[];
  /** 지금 향하는 지점 번호(0부터) */
  step: number;
  running: boolean;
  /** 지금 지점으로 출정해 결과를 기다리는 중 */
  sent: boolean;
  /** 지금 지점을 다시 친 횟수(내구도가 남았을 때) */
  retries: number;
  /** 고급 설정: 위탁으로 얻은 보물상자 자동 수령 */
  autoChest: boolean;
  /** 지금 상태 한 줄(기다리는 이유·멈춘 이유) */
  note: string | null;
  /** 기록(최근 것부터) */
  records: { at: number; text: string; index?: number; won?: boolean }[];
}

export interface PolicyResearchState {
  /** 정책 id(내정으로 반포한 것) */
  id: string;
  /** 연구로 올린 효과 레벨(반포 기본 1레벨보다 높을 때만 의미가 있다) */
  level: number;
  /** 연구 중이면 끝나는 시각(분), 아니면 null */
  researchingUntil: number | null;
}

/** 거점 내정 상태(management.json governance). */
export interface GovernanceState {
  /** 칸별 반포한 정책 id(빈 칸 null). 길이 = 정책 칸 수 */
  slots: (string | null)[];
  /** 지금 열린 칸의 후보(없으면 빈 배열) */
  choices: string[];
  /** 지금 칸에서 쓴 초기화 횟수 */
  resets: number;
}

export interface LogEntry {
  at: number;
  text: string;
  kind: 'info' | 'battle' | 'capture' | 'error' | 'invasion';
}

/** AI 가 계획한 침공 1건. 봉수대가 detectedAt 부터 경보를 띄우고 arrivesAt 에 도착한다. */
export interface PendingInvasion {
  id: number;
  factionId: string;
  targetIndex: number;
  troops: number;
  createdAt: number;
  /** 이 시각부터 HUD 경보에 보인다(봉수대 레벨이 앞당긴다). */
  detectedAt: number;
  arrivesAt: number;
  against: 'player' | 'ai';
  /** 봉수대가 포착해 로그에 남겼는가 */
  alerted?: boolean;
}

/** 방어전 1건의 결과 기록(패널·HUD 알림). */
export interface DefenseRecord {
  at: number;
  factionId: string;
  targetIndex: number;
  /** 플레이어 방어 성공 여부 */
  won: boolean;
  attackerTroops: number;
  attackerLosses: number;
  defenderLosses: number;
  captured: boolean;
  rounds: number;
}

export interface InvasionState {
  threats: PendingInvasion[];
  records: DefenseRecord[];
  nextId: number;
}

export type BattleAction = 'attack' | 'skill' | 'move' | 'heal' | 'stun' | 'debuff' | 'evade';

export interface BattleReportLine {
  round: number;
  /** 유닛 id (`long_spear#a0`) */
  attacker: string;
  attackerName: string;
  target: string;
  targetName: string;
  damage: number;
  skill: string | null;
  killed: boolean;
  action: BattleAction;
  /** 이동(move) 줄: 한 칸씩 지나간 칸 [col, row, col, row, …] (출발 칸 제외, 도착 칸 포함) */
  path?: number[];
}

export interface BattleRewards {
  food?: number;
  wood?: number;
  stone?: number;
  iron?: number;
  coin?: number;
  scroll?: number;
  levelUp?: number;
  fixer?: number;
}

/** 영토 점령 보물상자 1개를 연 결과. */
export interface ChestResult {
  grade: 'low' | 'mid' | 'high';
  name: string;
  tileLevel: number;
  rewards: BattleRewards;
}

/** 점령 보물상자 알림(2단계 연출: 열기 → 수령). 보상은 점령 때 이미 지급됐다. */
export interface PendingChest {
  id: number;
  /** 상자를 얻은 칸 */
  index: number;
  /** 얻은 시각(게임 분) */
  at: number;
  /** [열기]를 눌러 내용물을 확인했는가 */
  opened: boolean;
  /** 얻을 때 굴려 둔 결과(결정론) */
  chest: ChestResult;
}

/** 전투 보고 탭에 남기는 전투 1건. */
export interface BattleLogEntry {
  id: number;
  /** 전투 시각(게임 분) */
  at: number;
  /** 전투가 벌어진 칸 */
  index: number;
  report: BattleReport;
}

export interface BattleSummaryUnit {
  id: string;
  name: string;
  level: number;
  count: number;
  heroId: string | null;
  heroName: string | null;
  equipmentNames: string[];
}

/**
 * 전장 리플레이용 출전 유닛 명단(기록 전용 메타).
 * 전투 계산에는 쓰이지 않으며, `simulateBattle` 에 넣은 유닛의 시작 상태를 그대로 옮겨 적는다.
 */
export interface BattleRosterUnit {
  /** 로그의 유닛 id 와 같다(`long_spear#0-1`, `beast:멧돼지#3`) */
  id: string;
  side: 'attacker' | 'defender';
  /** 시작 최대 HP */
  hp: number;
  /** 진형 위치(0 = 앞줄) */
  pos: number;
  attackRange: number;
  classId: string;
  /* ↓ 상태창 표시용(전투 시작 전 능력치). 예전 명단에는 없을 수 있다. */
  name?: string;
  level?: number;
  atk?: number;
  attackSpeed?: number;
  moveRange?: number;
  /** 상시 흡혈률(%) — 장비·전용무기·영웅 상시 효과 합 */
  lifestealPct?: number;
  /** 액티브 스킬 적중 때만 더해지는 흡혈률(%) */
  skillLifestealPct?: number;
  /** 시작 보호막 */
  shield?: number;
  heroId?: string | null;
  heroName?: string | null;
}

export interface BattleReport {
  won: boolean;
  rounds: number;
  lines: BattleReportLine[];
  attackerLosses: number;
  defenderLosses: number;
  attackerUnits: number;
  defenderUnits: number;
  attackerSurvivors: number;
  defenderSurvivors: number;
  attackerLabel: string;
  defenderLabel: string;
  /** 출전 부대 요약(영웅·장비 포함) */
  attackerSquads: BattleSummaryUnit[];
  defenderSquads: BattleSummaryUnit[];
  /** 승리 시 점령/보상, 패배 시 null */
  rewards: BattleRewards | null;
  captured: boolean;
  /** 지형·건물 방어 보정(적 측) */
  defenderDefense: number;
  /** AI 침공 방어전이면 true(공격=AI, 수비=플레이어) */
  defense?: boolean;
  /** 적 거점을 함락해 그 세력 영지 전체를 얻었는가 */
  capitalCaptured?: boolean;
  /** 적용된 영웅 스킬 발동 요약(전장 오버레이 표시) */
  heroSkills?: string[];
  /**
   * 전장 칸(9×9) 시작 위치: 부대 키(`attacker:long_spear#0`) → [col, row, r]. r = 몸집 반지름(3×3 = 1).
   * 화면 아래 = 공격 편. 예전 보고에는 없다(리플레이가 예전 배치표로 그린다).
   */
  grid?: Record<string, [number, number, number]>;
  /** 원작 전장 장애물·벽 칸 [col, row] (계산 기준, 4단계). 없으면 빈 전장. */
  obstacles?: [number, number][];
  /** 점령으로 받은 보물상자 */
  chest?: ChestResult;
  /** 전장 리플레이용 출전 유닛 명단(없으면 텍스트 로그만 보여 준다) */
  roster?: BattleRosterUnit[];
}

/* ── M5 승리 조건 ── */

/** 유적(고도 터) 한 곳의 상태. 소유자는 타일 owner 를 따른다. */
export interface RuinState {
  index: number;
  level: number;
  /** 마지막으로 확인한 소유자(바뀌면 재점령 규칙 적용) */
  owner: string | null;
  /** 플레이어 건설 완료 시각 */
  buildEndsAt: number | null;
  /** AI 성장 누적치(1 이 되면 레벨 +1) */
  progress: number;
}

export type VictoryReason =
  | 'ruinMaxLevel'
  | 'ruinTriple'
  | 'winterSoleHolder'
  | 'winterSettlement'
  | 'finalBattle'
  | 'capitalLost';

export interface RankingRow {
  factionId: string;
  name: string;
  maxRuinLevel: number;
  totalRuinLevel: number;
  ruins: number;
  territory: number;
  eliminated: boolean;
}

export interface MatchResult {
  outcome: 'victory' | 'defeat';
  reason: VictoryReason;
  winnerId: string;
  winnerName: string;
  at: number;
  /** 플레이어 순위(1부터) */
  playerRank: number;
  rankings: RankingRow[];
  summary: {
    territory: number;
    ruins: number;
    maxRuinLevel: number;
    leadersDefeated: number;
    leadersTotal: number;
    battlesWon: number;
    defensesWon: number;
  };
}

export interface VictoryState {
  /** 대전 달력 기준 시각(새 대전 0, v4 세이브는 불러온 시각) */
  startedAt: number;
  ruins: RuinState[];
  /** 겨울 진입 판정을 끝낸 연도 */
  winterCheckedYear: number;
  result: MatchResult | null;
  battlesWon: number;
}

/* ── 영지 화면·외부 영토·행군 (v6) ── */

/** 본성 마당 배치: 건물 id → 마당 칸 번호(행 우선). 내성(거점)·성벽은 고정이라 넣지 않는다. */
export interface CastleState {
  cells: Record<string, number>;
}

/** 외부 영토 건물 1개(초소·목책·보급소). */
export interface HoldingBuilding {
  id: string;
  cell: number;
  level: number;
  buildEndsAt: number | null;
}

/** 주둔·행군 병력 묶음(영웅·장비 없이 병종·레벨·수량만). */
export interface TroopStack {
  soldierId: string;
  level: number;
  count: number;
}

/** 내 외부 영토 하나의 배치 상태. 본성 타일은 쓰지 않는다. */
export interface HoldingState {
  index: number;
  buildings: HoldingBuilding[];
  garrison: TroopStack[];
}

export type MarchKind = 'attack' | 'claim' | 'return' | 'transfer' | 'recall' | 'station';

/** 경로 위 한 칸과 그 칸에 닿는 시각(게임 초). */
export interface MarchWaypoint {
  index: number;
  at: number;
}

/**
 * 행군 1건. 시각은 모두 게임 초(clockMinutes × 60 + subSeconds).
 * attack/return 은 출전 부대(`army`)가 움직이고, transfer/recall 은 `troops` 를 싣는다.
 */
export interface MarchState {
  id: number;
  kind: MarchKind;
  from: number;
  to: number;
  /** 경유한 초소(가속 구간) 타일, 없으면 null */
  via: number | null;
  departAt: number;
  arriveAt: number;
  /** 가속 없는 1칸 이동시간(초) */
  secondsPerTile: number;
  /** 경로 칸 수(출발 칸 제외) */
  tiles: number;
  /** 초소 가속을 받은 칸 수와 배율 */
  fastTiles: number;
  speedMul: number;
  /** 가속이 없었다면 걸렸을 시간(초) — 단축 표시용 */
  baseSeconds: number;
  usesArmy: boolean;
  /** 둔전: 이미 이긴 땅에 머무는 중(도착하면 싸우지 않고 점령을 마친다). */
  garrison?: boolean;
  /** 출전 부대 행군이 옮기는 팀(병종 id). 옛 세이브는 없을 수 있다(모든 팀). */
  squad?: string;
  /** 한 번에 같은 목표로 보낸 팀 묶음: 같은 시각에 도착해 함께 싸운다. */
  group?: number;
  troops: TroopStack[];
  path: MarchWaypoint[];
}

/** 도착한 행군 기록(최근 것부터). */
export interface MarchRecord {
  id: number;
  kind: MarchKind;
  at: number;
  to: number;
  text: string;
  won?: boolean;
  captured?: boolean;
}

/** 부대 편성 랜덤 모집 상태(management.json draft). */
export interface DraftState {
  /** 모집 회차(선택지를 고를 때마다 +1) */
  round: number;
  /** 이번 회차에 쓴 다시 뽑기 횟수(무료 횟수 초과분은 비용을 냈다) */
  rerolls: number;
  /** 지금 보이는 선택지(병종 id, 중복 없음) */
  choices: string[];
  /** 해제한 병종(시작 병종 제외, 해제 순) */
  unlocked: string[];
  /** 쓴 해제 횟수(군영 unlockLevels 도달 수까지) */
  picks: number;
}

export interface GameState {
  version: number;
  /** 마지막 저장 실제 시각(epoch ms). 다시 켤 때 오프라인 정산에 쓴다(core/offline). */
  savedAtMs?: number;
  /** 경제 규모(생산·비용 1/10 개편) 판. 없으면 개편 전 세이브 — 불러올 때 자원·자원 건물을 옮긴다. */
  econVersion?: number;
  seed: number;
  difficultyId: string;
  mapSpec: Pick<MapSpec, 'grid'>;
  tiles: Tile[];
  factions: Faction[];
  playerId: string;
  resources: Resources;
  clockMinutes: number;
  phase: GamePhase;
  startCandidates: number[];
  /** 출전 부대 */
  army: SquadUnit[];
  /** 옛 세이브: 출전 부대 전체의 주둔 칸. 지금은 팀마다 `SquadUnit.at` 을 쓰고, 불러올 때 옮긴다. */
  armyAt?: number | null;
  /** 징집 후 대기 중인 병력 */
  reserve: SquadUnit[];
  /** 시작 영지(거점 2×2) 칸 번호. 직할에서 1칸으로 센다. 예전 세이브에는 없다(지금의 거점 2×2 로 본다). */
  startTiles?: number[];
  buildings: BuildingState[];
  /** 대기 중인 본성 건설(건물 id, 넣은 순서). 비용은 이미 냈다. 예전 세이브에는 없다. */
  buildQueue?: string[];
  recruits: RecruitOrder[];
  /** 부대 편성 랜덤 모집(3지선다) 상태. 예전 세이브에는 없다(save.ts normalize 가 채운다). */
  draft?: DraftState;
  /** 진행 중인 훈련(병종당 1개) */
  trainings: TrainingOrder[];
  heroes: HeroState[];
  equipment: EquipmentInst[];
  /** 병원(부상병·치료). 예전 세이브에는 없다(save.ts normalize 가 채운다). */
  hospital?: HospitalState;
  /** 거점 내정(정책 칸·반포). 정책을 얻는 유일한 길이다(연구소·정책 연구는 없앴다). 예전 세이브에는 없다(save.ts normalize 가 채운다). */
  governance?: GovernanceState;
  /** 연구소(관청) 정책 연구: 내정으로 반포한 정책의 연구 레벨(2·3)과 진행 중 연구. 없으면 연구 없음. */
  policyResearch?: PolicyResearchState[];
  /** 외교(예조): 세력 관계·신뢰·배신·소문·연합. 예전 v7 세이브에는 없다(save.ts normalize 가 채운다). */
  diplomacy?: DiplomacyState;
  /** 정치(영주 분봉·왕권, 아사달 전용 확장). 없으면 처음 쓸 때 만든다(politics.ensurePolitics). */
  politics?: PoliticsState;
  /** 저잣거리 오늘 거래 장부. 예전 v7 세이브에는 없다(save.ts normalize 가 채운다). */
  market?: MarketState;
  /** 랜덤 돌림판. 예전 세이브에는 없다(아직 안 돌린 것으로 본다). */
  wheel?: WheelState;
  /** 군대 위탁 대기열(최대 3개). 예전 세이브에는 없다(처음 쓸 때 만든다). */
  delegation?: DelegationQueue[];
  /** 공동 공격 목록(진행 중·최근 결판). 없는 예전 세이브는 빈 목록 */
  jointAttacks?: JointAttack[];
  /** 동맹별 다음 공동 공격 요청 가능 시각(게임 분) */
  jointCooldowns?: Record<string, number>;
  selectedTile: number | null;
  log: LogEntry[];
  lastReport: BattleReport | null;
  difficulty: DifficultyDef;
  /** AI 침공·방어 상태(M3) */
  invasion: InvasionState;
  /** M4: 무료 제작·모집·훈련권 */
  freebies: Freebies;
  /** M5: 유적·결산·결과 */
  victory: VictoryState;
  /** v6: 분 아래 초(0~59). 행군이 초 단위로 움직인다. */
  subSeconds: number;
  /** 군주 체력(원작 체력 소모). value 는 atMinute 시각 기준 값, 없으면 가득. */
  stamina?: { value: number; atMinute: number };
  /** v6: 본성 마당 배치 */
  castle: CastleState;
  /** v6: 외부 영토 배치·주둔 */
  holdings: HoldingState[];
  /** v6: 진행 중 행군 */
  marches: MarchState[];
  /** v6: 도착한 행군 기록 */
  marchLog: MarchRecord[];
  /** v6: 다음 행군 id */
  marchSeq: number;
  /** 세션 메모리 전용: 점령 보물상자 알림(보상은 이미 지급, 열기·수령은 연출). 세이브에 넣지 않는다. */
  chests?: PendingChest[];
  chestSeq?: number;
  /** 세션 메모리 전용: 전투 보고 기록(최근 것부터). 세이브에 넣지 않는다. */
  battleLog?: BattleLogEntry[];
  battleSeq?: number;
  /** 검&방패 견습 용사: 멧돼지 기사 처치 누적(돌파 스택, 레벨별 상한은 쓸 때 자른다) */
  breakthroughStacks?: number;
}
