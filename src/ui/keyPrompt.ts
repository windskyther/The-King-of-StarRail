/**
 * Kenney — Input Prompts (CC0 1.0) keycap icon helper.
 * Vector outline SVGs vendored locally in `public/assets/icons/keys/<id>.svg`
 * with explicit `viewBox="0 0 64 64"` for crisp scaling in both DOM and Canvas.
 */

export type KeyIconId =
  | 'w'
  | 'a'
  | 's'
  | 'd'
  | 'j'
  | 'k'
  | 'l'
  | 'u'
  | 'i'
  | 'r'
  | 'o'
  | 'm'
  | 'z'
  | '1'
  | '2'
  | '3'
  | '4'
  | '5'
  | 'arrow_up'
  | 'arrow_down'
  | 'arrow_left'
  | 'arrow_right'
  | 'comma'
  | 'period'
  | 'slash_forward'
  | 'semicolon'
  | 'apostrophe'
  | 'enter'
  | 'escape'
  | 'space'
  | 'tab'
  | 'delete'
  | 'ctrl'
  | 'f1'
  | 'f2';

export type KeyIconSize = 'xs' | 'sm' | 'md';

const KEY_LABELS: Record<KeyIconId, string> = {
  w: 'W',
  a: 'A',
  s: 'S',
  d: 'D',
  j: 'J',
  k: 'K',
  l: 'L',
  u: 'U',
  i: 'I',
  r: 'R',
  o: 'O',
  m: 'M',
  z: 'Z',
  '1': '1',
  '2': '2',
  '3': '3',
  '4': '4',
  '5': '5',
  arrow_up: '↑',
  arrow_down: '↓',
  arrow_left: '←',
  arrow_right: '→',
  comma: ',',
  period: '.',
  slash_forward: '/',
  semicolon: ';',
  apostrophe: "'",
  enter: 'Enter',
  escape: 'ESC',
  space: 'Space',
  tab: 'TAB',
  delete: 'Del',
  ctrl: 'Ctrl',
  f1: 'F1',
  f2: 'F2',
};

const imageCache = new Map<KeyIconId, HTMLImageElement>();

export function getKeyIconUrl(key: KeyIconId): string {
  return `./assets/icons/keys/${key}.svg`;
}

export function keyIconHtml(
  key: KeyIconId,
  label?: string,
  size: KeyIconSize = 'md',
): string {
  const alt = label ?? KEY_LABELS[key];
  return `<img class="key-icon key-icon-${size}" src="${getKeyIconUrl(key)}" alt="${alt}" title="${alt}" draggable="false" />`;
}

/**
 * Lazy-loads and returns a cached `HTMLImageElement` for drawing Kenney key icons onto Canvas.
 * Returns `null` while loading or in non-DOM environments (e.g. Vitest).
 */
export function getKeyIconImage(key: KeyIconId): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  let img = imageCache.get(key);
  if (!img) {
    img = new Image();
    img.src = getKeyIconUrl(key);
    imageCache.set(key, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}
