import { parsePixelArt, type PixelArt } from '../assets/pixel';

/**
 * 필드 지도용 픽셀 스프라이트(자체 제작).
 * 타일 바닥 위 장식(풀·조약돌·꽃), 자원지(건초더미·덤불·바위·철광), 지형(숲·산·물),
 * 구조물(봉수대·폐허·요새), 야수를 문자열 격자로 정의한다.
 */

const art = (rows: string[], palette?: Record<string, string>): PixelArt => parsePixelArt(rows, palette);

export const FIELD_SPRITES = {
  tuft: art(['..G...G.', '.G.G.G..', '.G..G.G.']),
  tuftLight: art(['.h...h..', 'h.h.h.h.', '.h..h...']),
  pebbles: art(['.kk....', 'kssk...', '.kk.kk.', '...kslk', '....kk.']),
  flower: art(['.p.', 'pyp', '.p.']),
  crop: art([
    '.kkkkkkk..........',
    'kyyyyyyyk.........',
    'kyYyyYyyk..kkkkkkk.',
    'kyyyyyyyk.kyyyyyyyk',
    'kYyyYyyYk.kyYyyYyyk',
    'kkkkkkkkk.kyyyyyyyk',
    '..........kYyyYyyYk',
    '..........kkkkkkkkk',
  ]),
  wood: art([
    '...kkkk.....',
    '..kgggGk....',
    '.kghgggkkk..',
    '.kgggggkggk.',
    'kgGgggkghggk',
    'kggggGkgggGk',
    '.kGgggkggggk',
    '..kkNkkkGGk.',
    '...kNk.kNk..',
  ]),
  stone: art([
    '....kkkk....',
    '..kkswsslk..',
    '.ksssssslSk.',
    'kssslssslSk.',
    'ksslssssllSk',
    'kslllssslSSk',
    '.kSSSSSSSSk.',
    '..kkkkkkkk..',
  ]),
  iron: art([
    '....kkkk....',
    '..kkiiiiIk..',
    '.kiioiiiIIk.',
    'kiiiiiiiiIk.',
    'kiIiiioiiIIk',
    'kiIIiiiiIIIk',
    '.kIIIIIIIIk.',
    '..kkkkkkkk..',
  ]),
  tree: art([
    '....kkk....',
    '...kgggk...',
    '..kghgGgk..',
    '.kgGgggggk.',
    '.kggghgGgk.',
    'kgggGgggggk',
    'kGggggggGgk',
    '.kGGgggGGk.',
    '..kkkNkkk..',
    '....kNk....',
  ]),
  mountain: art([
    '......kk......',
    '.....kwwk.....',
    '....kwwsskk...',
    '...kwssssssk..',
    '..kssssslSSsk.',
    '.kssslssssSSSk',
    'kssssssSSSSSSk',
    'kkkkkkkkkkkkkk',
  ]),
  watchtower: art([
    '.kkkkkk.',
    'krrrrrrk',
    '.kNNNNk.',
    '.kNwwNk.',
    '.kNNNNk.',
    '.kN..Nk.',
    '.kN..Nk.',
    'kkk..kkk',
  ]),
  ruin: art([
    'k....k....',
    'kk..kk..k.',
    'ksk.ksk.kk',
    'kssksssksk',
    'ksssssssSk',
    'kkkkkkkkkk',
  ]),
  fortress: art([
    'k.k.k..k.k.k',
    'kkkkk..kkkkk',
    'ksssk..ksssk',
    'ksssskksssSk',
    'kssssssssSSk',
    'ksssskksssSk',
    'ksssk..kssSk',
    'kkkkkkkkkkkk',
  ]),
  beast: art([
    '..kk.kk...',
    '.kNNkNNk..',
    'kNNNNNNNk.',
    'kNwkNNwkNk',
    'kNNNNNNNNk',
    'kNNnnnnNNk',
    '.kNNNNNNk.',
    '.kk.kk.kk.',
  ]),
} as const;

export type FieldSpriteId = keyof typeof FIELD_SPRITES;
