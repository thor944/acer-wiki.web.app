/** 장비 아이콘(자체 도트). 장비 66종을 모양 10가지로 나눠 그린다. */
import { parsePixelArt, pixelArtSvg, type PixelArt } from '../skins/assets/pixel';
import type { Equipment } from '../spec/types';
import { el } from '../ui/dom';

const ART: Record<string, string[]> = {
  sword: ['.........kkk', '........klwk', '.......klwk.', '......klwk..', '.....klwk...', '.k..klwk....', 'kYkklwk.....', '.kYYkk......', '..kYk.......', '.knkYk......', 'knk..k......', 'kk..........'],
  axe: ['....kkkk....', '...kllllk.k.', '..kllwlnkkk.', '..klwlnknk..', '..kklnknk...', '...kknnk....', '....knk.....', '...knk......', '..knk.......', '.knk........', 'knk.........', 'kk..........'],
  spear: ['........kkkk', '.......klwwk', '.......kwlwk', '......krklk.', '.....krrkk..', '....knrk....', '...knk......', '..knk.......', '.knk........', 'knk.........', 'kk..........', '............'],
  bow: ['..kkkkk.....', '.knnnnnkk...', '..kkkkNnnk..', '...w..kkNnk.', '...w....kNk.', 'kkkwkkkkkkrk', 'klnwnnnnnnrk', 'kkkwkkkkkkrk', '...w....kNk.', '...w..kkNnk.', '..kkkkNnnk..', '.kkkkkkkk...'],
  shield: ['.kkkkkkkkkk.', 'knnnnnnnnnnk', 'knYYYkkYYYnk', 'knYllkkllYnk', 'knYlkyykllnk', 'knkkyyyykknk', 'knkkyyyykknk', 'knYlkyyklYnk', '.knYlkklYnk.', '.knnYllYnnk.', '..kknnnnkk..', '....kkkk....'],
  armor: ['..kkk..kkk..', '.klllkkllIk.', 'klwlllllllIk', 'klklllllIkIk', 'kkkrrrrrrkkk', '..klIlIlIk..', '..kIlIlIlk..', '..klIlIlIk..', '..kIlIlIlk..', '..krrrrrrk..', '..kkkkkkkk..', '............'],
  banner: ['.kkkkkkkkk..', '.kYrrrrrrrk.', '.kYrryyrrk..', '.kYryyyyrrk.', '.kYrryyrrk..', '.kYrrrrrrrk.', '.kYkkkkkkk..', '.kYk........', '.kYk........', '.kYk........', '.kYk........', '.kkk........'],
  hammer: ['...kkkkk....', '..kIllllk...', '.kIllwllk...', '.kIllllkk...', '..kIlllnnk..', '...kkkkknnk.', '......kknnk.', '.......knnnk', '........knnk', '.........kk.', '............', '............'],
  charm: ['....kkkk....', '...kyyyyk...', '..kyk..kyk..', '..kyk..kyk..', '...kyyyyk...', '....krrk....', '..kkggggkk..', '.kghhggggGk.', '.kghggggGGk.', '.kgggggGGGk.', '..kkGGGGkk..', '....kkkk....'],
  boots: ['...kkkkk....', '...kYYYk....', '...knnnk....', '...knnnk....', '...knnnk....', '...knnnkk...', '..knnnnnkkk.', '..knnnnnnnnk', '..knnnnnnnNk', '..kNNNNNNNNk', '..kkkkkkkkkk', '............'],
};

const SHAPES: [string, RegExp][] = [
  ['bow', /활|궁|쇠뇌/],
  ['armor', /갑옷|호심경|허리띠/],
  ['shield', /방패/],
  ['banner', /깃발|군기/],
  ['boots', /신발/],
  ['hammer', /망치|낭아봉|유성추|지팡이|추$/],
  ['axe', /도끼|부$|황월/],
  ['spear', /창|극|삭|과$|구겸/],
  ['charm', /옥패|영락|모래시계|조롱박|정심회|분심계|다트|적금순|가시공|천기산/],
];

const cache = new Map<string, PixelArt>();

export function equipmentShape(item: Equipment): string {
  return SHAPES.find(([, re]) => re.test(item.name))?.[0] ?? 'sword';
}

export function equipmentIcon(item: Equipment, className: string): HTMLElement {
  const shape = equipmentShape(item);
  const art = cache.get(shape) ?? parsePixelArt(ART[shape]);
  cache.set(shape, art);
  const node = el('span', { className });
  node.dataset.shape = shape;
  node.setAttribute('aria-hidden', 'true');
  node.innerHTML = pixelArtSvg(art, 'v2-px');
  return node;
}
