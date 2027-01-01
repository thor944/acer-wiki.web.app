import { parsePixelArt, pixelArtSvg, type PixelArt } from '../skins/assets/pixel';

/**
 * HUD·팝업 픽셀 아이콘(자체 제작).
 * 글자 격자는 `skins/assets/pixel.ts` 팔레트를 쓴다. 아이콘은 장식이며,
 * 버튼의 이름은 화면 낭독용 텍스트(`.sr`)와 aria-label 로 남긴다.
 */
const ICON_ROWS = {
  food: ['.y.y.y.', 'yYyYyYy', '.yYyYy.', '..yYy..', '...N...', '..kNk..', '...N...', '..yNy..', '.y.N.y.', 'y..N..y'],
  wood: ['..NNNNNNYYY.', '.NnnnnnnYyyY', 'NnnnnnnYyoyY', 'NNnnnnnYyyyY', '.NNNNNNNYYY.'],
  stone: ['....kkkk....', '..kkswsslk..', '.ksssssslSk.', 'kssslssslSk.', 'ksslssssllSk', 'kslllssslSSk', '.kSSSSSSSSk.', '..kkkkkkkk..'],
  coin: ['...kkkkk...', '..kyyyyyk..', '.kyyYYYyyk.', 'kyyYkkkYyyk', 'kyyYk.kYyyk', 'kyyYkkkYyyk', '.kyyYYYyyk.', '..kyyyyyk..', '...kkkkk...'],
  iron: ['...kkkkkk..', '..kiiiiiik.', '.kiwiiiiIk.', 'kiiiiiiIIk.', 'kIIIIIIIk..', 'kkkkkkkkk..'],
  fixer: ['..kkkkk..', '.kiiiiik.', 'kiwk.kiik', 'kik...kik', 'kik...kik', 'kiik.kiIk', '.kiiiiIk.', '..kkkkk..', '...kik...', '...kIk...', '....k....'],
  ingot: ['.k.....k.', 'kwk...kwk', 'kwwkkkwwk', 'kwwwwwwlk', '.kllllllk', '..kkkkkk.'],
  levelUp: ['..r...r..', '..rR.Rr..', '...rRr...', '...kkk...', '..kyyyk..', '.kyYyYyk.', '.kyyYyyk.', '.kyYyYyk.', '..kyyyk..', '...kkk...'],
  sun: ['....y....', '.y.....y.', '...yyy...', '..yyyyy..', 'y.yyyyy.y', '..yyyyy..', '...yyy...', '.y.....y.', '....y....'],
  cloud: ['...wwww.....', '..wwwwww.ww.', '.wwwwwwwwwww', 'wwwwwwwwwwww', '.llllllllll.', '..b..b..b...', '.b..b..b....'],
  snow: ['....w....', '.w..w..w.', '..w.w.w..', '...www...', 'wwwwwwwww', '...www...', '..w.w.w..', '.w..w..w.', '....w....'],
  menu: ['wwww.wwww', 'wyyw.wyyw', 'wyyw.wyyw', 'wwww.wwww', '.........', 'wwww.wwww', 'wyyw.wyyw', 'wyyw.wyyw', 'wwww.wwww'],
  alliance: ['...kkkk...', '..kyyyyk..', '..kyyyyk..', '..kyyyyk..', '...kyyk...', '.kkyyyykk.', 'kyyyyyyyyk', 'kyyyyyyyyk', 'kkkkkkkkkk'],
  help: ['kkkkkkkkkk', 'kwwwwwwwwk', '.kwwrrwwk.', '.kwrwwrwk.', '.kwwwrwwk.', '.kwwwwwwk.', '.kwwwrwwk.', 'kwwwwwwwwk', 'kkkkkkkkkk'],
  alert: ['kkkkkkkkkkk', 'kwkwwwwwkwk', 'kwwkwwwkwwk', 'kwwwkrkwwwk', 'kwwwwkwwwwk', 'kwwwwwwwwwk', 'kkkkkkkkkkk'],
  ranking: ['kkkkkkkkk', 'kyyyyyyyk', 'yyYyyyYyy', 'kyyyyyyyk', '.kyyyyyk.', '..kyyyk..', '...kyk...', '...kyk...', '..kkkkk..', '.kyyyyyk.', '.kkkkkkk.'],
  event: ['...ww...', '..wkkw..', '..krrk..', '.krrrrk.', 'krrRrrrk', 'krrwwrrk', 'krRrrRrk', '.kRRRRk.', '..kkkk..'],
  archive: ['...kk....', '..koook..', '...kok...', '.koooook.', 'koooyoook', 'kooyyyook', 'koooyoook', '.koooook.', '..kkkkk..'],
  capital: ['k.k.k..k.k.k', 'kkkkk..kkkkk', 'kwwwk..kwwwk', 'kwwwkkkkwwwk', 'kwwwwwwwwwwk', 'kwwwwkkwwwwk', 'kwwwkNNkwwwk', 'kwwwkNNkwwwk', 'kkkkkkkkkkkk'],
  chat: ['.kkkkkkkkk.', 'kwwwwwwwwwk', 'kwbwwwwwbwk', 'kwwwwwwwwwk', 'kwwwwbbwwwk', '.kkwkkkkkk.', '..kk.......'],
  interior: ['.....kk.....', '....krrk....', '...krrrrk...', '..krrrrrrk..', '.kkkkkkkkkk.', '..kwwwwwwk..', '..kwkkwwwk..', '..kwkNkwwk..', '..kkkkkkkk..'],
  field: ['....kkk....', '...kgggk...', '..kgggGgk..', '.kggGgggGk.', '.kgggggggk.', '..kGgggGk..', '...kkNkk...', '.....N.....', '....kNk....'],
  heroes: ['....r.....', '...krk....', '..kllllk..', '.klwlllSk.', '.kllllllk.', '.kkkkkkkk.', '.kyykkyyk.', '.kyyyyyyk.', '..kyyyyk..', '...kkkk...'],
  shop: ['rwrwrwrwrw', 'rwrwrwrwrw', 'kkkkkkkkkk', '.kN....Nk.', '.kN....Nk.', '.kNyyyyNk.', 'kkkkkkkkkk', '.kNNNNNNk.'],
  minimap: ['kkkkkkkkkk', 'kwwgwwwbwk', 'kwgggwbbwk', 'kwwgwwbwwk', 'kwwwrwwwwk', 'kwwrrrwgwk', 'kwwwrwgggk', 'kkkkkkkkkk'],
  army: ['..k.....k..', '.kyk...kyk.', '.kyk...kyk.', 'kllllkllllk', 'klbblkkbblk', 'klbblkkbblk', 'kllllkllllk', '.kllk.kllk.'],
  hammer: ['kkkkkk....', 'klllllk...', 'kllllllk..', 'kkkkkk.kk.', '....kNk...', '....kNk...', '....kNk...', '....kNk...', '....kkk...'],
  heart: ['.kk...kk.', 'krrk.krrk', 'krwrkrrrk', 'krrrrrrrk', '.krrrrrk.', '..krrrk..', '...krk...', '....k....'],
  flag: ['kk......', 'kNrrrrk.', 'kNrrRrrk', 'kNrrrrk.', 'kNkkkk..', 'kN......', 'kN......', 'kk......'],
  shield: ['kkkkkkkk', 'kggggggk', 'kgwggggk', 'kggggggk', '.kggggk.', '..kggk..', '...kk...'],
  helmet: ['..kkkk..', '.kllllk.', 'kllwlllk', 'kkkkkkkk', '.kyyyyk.', '.kyyyyk.', '..kkkk..'],
  enter: ['....kk....', '...kggk...', '..kggggk..', '.kggggggk.', 'kkkkkkkkkk', '.kwwwwwwk.', '.kwwkkwwk.', '.kwwkNwwk.', '.kkkkkkkk.'],
  march: ['..kkkkk..', '..kyyyk..', '..kyyyk..', 'kkkyyykkk', 'kyyyyyyyk', '.kyyyyyk.', '..kyyyk..', '...kyk...', '....k....'],
  attack: ['k.......k', 'kwk...kwk', '.kwk.kwk.', '..kwkwk..', '...kwk...', '..kwkwk..', '.NkN.NkN.', 'NN.....NN'],
  ruin: ['k.k.k.k.k', 'kkkkkkkkk', '.kskssk..', '.kskssk..', '.kskssk..', '.kskssk..', 'kkkkkkkkk', 'ksssssssk', 'kkkkkkkkk'],
  hourglass: ['kkkkkkk', 'kwwwwwk', '.kyyyk.', '..kyk..', '.kwywk.', 'kwyyywk', 'kkkkkkk'],
  wheel: ['....rrr....', '..kkkrkkk..', '.kyykwkrrk.', '.kyyykrrrk.', 'kwwkykrkwwk', 'kwwwkNkwwwk', 'kwwkrkykwwk', '.krrrkyyyk.', '.krrkwkyyk.', '..kkkkkkk..'],
  // 전장 상태창 효과 아이콘
  lifesteal: ['....k....', '...krk...', '...krk...', '..krrrk..', '.krrwrrk.', '.krwrrRk.', '.krrrrRk.', '..kRRRk..', '...kkk...'],
  drained: ['.kk...kk.', 'kRRk.kRRk', 'kRRRkRRRk', 'kRRRRkRRk', '.kRRkRRk.', '..kRkRk..', '...kRk...', '....r....', '....r....'],
  stun: ['y...y...y', '.y..y..y.', '..yyyyy..', 'yyyYYYyyy', '..yyyyy..', '.y..y..y.', 'y...y...y'],
  debuff: ['...kkk...', '...krk...', '...krk...', '...krk...', 'kkkkrkkkk', '.krrrrrk.', '..krrrk..', '...krk...', '....k....'],
  scroll: ['.kkkkkkkk.', 'knwwwwwwnk', '.kwkkkkwk.', '.kwwwwwwk.', '.kwkkkkwk.', '.kwwwwwwk.', 'knwwwwwwnk', '.kkkkkkkk.'],
} as const;

export type IconId = keyof typeof ICON_ROWS;

const cache = new Map<string, PixelArt>();

export function iconArt(id: IconId): PixelArt {
  let art = cache.get(id);
  if (!art) {
    art = parsePixelArt(ICON_ROWS[id]);
    cache.set(id, art);
  }
  return art;
}

export function hasIcon(id: string): id is IconId {
  return id in ICON_ROWS;
}

/** 아이콘 SVG 를 담은 장식용 span. */
export function icon(id: IconId, className = 'px-icon'): HTMLSpanElement {
  const node = document.createElement('span');
  node.className = `icon-wrap icon-${id}`;
  node.setAttribute('aria-hidden', 'true');
  node.innerHTML = pixelArtSvg(iconArt(id), className);
  return node;
}

/** 날씨 id → 아이콘 */
export function weatherIcon(id: string): IconId {
  if (id === 'rain' || id === 'storm') return 'cloud';
  if (id === 'snow') return 'snow';
  return 'sun';
}

export const ICON_IDS = Object.keys(ICON_ROWS) as IconId[];
