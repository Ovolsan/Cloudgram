// Применяет пользовательские цвета и шрифт поверх выбранной темы.
import { appearance, COLOR_TOKENS, layoutEditing, type AppearancePrefs } from './prefs';

const STYLE_ID = 'cg-appearance';
const SAFE_COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\))$/i;
const SAFE_FONT = /^[\p{L}\p{N}\s"',\-_.]{1,200}$/u;

export function isSafeColor(value: string): boolean {
    return SAFE_COLOR.test(value.trim());
}

function css(prefs: AppearancePrefs): string {
    const vars: string[] = [];
    for (const token of COLOR_TOKENS) {
        const value = prefs.colors[token.id];
        if (value && isSafeColor(value)) vars.push(`${token.var}: ${value.trim()} !important;`);
    }
    const font = SAFE_FONT.test(prefs.fontFamily) ? prefs.fontFamily : '"Segoe UI", Arial, sans-serif';
    const mono = SAFE_FONT.test(prefs.monoFont) ? prefs.monoFont : 'Consolas, monospace';
    const size = Math.min(22, Math.max(10, Number(prefs.fontSize) || 14));
    vars.push(`--cg-font: ${font};`, `--cg-mono: ${mono};`, `--cg-font-size: ${size}px;`);
    // Пользовательские значения стоят с !important: тема пишет свои переменные прямо в style корня.
    return `:root:root { ${vars.join(' ')} }`;
}

function apply(prefs: AppearancePrefs) {
    let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
    if (!style) {
        style = document.createElement('style');
        style.id = STYLE_ID;
        document.head.append(style);
    }
    style.textContent = css(prefs);
}

let installed = false;
export function installAppearance() {
    if (installed) return;
    installed = true;
    if (layoutEditing.get().on) layoutEditing.set({ on: false });
    apply(appearance.get());
    appearance.subscribe(() => apply(appearance.get()));
}
