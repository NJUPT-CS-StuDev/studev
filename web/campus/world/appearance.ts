import { writePreferences } from './preferences';
// Appearance stays on this device and applies before the first paint.
export type Appearance = 'auto' | 'light' | 'dark';
export const nextAppearance: Record<Appearance, Appearance> = { auto: 'light', light: 'dark', dark: 'auto' };
export const appearanceName: Record<Appearance, string> = { auto: '跟随系统', light: '浅色', dark: '深色' };
export const APPEARANCES: [Appearance, string][] = [['auto', '自动'], ['light', '浅色'], ['dark', '深色']];

export const readAppearance = (): Appearance => {
    const value = document.documentElement.dataset.appearance;
    return value === 'light' || value === 'dark' ? value : 'auto';
};

export function setAppearance(appearance: Appearance) {
    writePreferences(current => { const { appearance: _, ...rest } = current; return appearance === 'auto' ? rest : { ...rest, appearance }; });
    show(appearance);
}

/** Shows an appearance without keeping it: for the active local profile. */
export function show(appearance: Appearance) {
    const root = document.documentElement;
    root.dataset.appearance = appearance;
    const theme = appearance === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : appearance;
    root.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute('content', meta.getAttribute(`data-${theme}`) ?? '');
    document.dispatchEvent(new CustomEvent('site:theme-change'));
}
