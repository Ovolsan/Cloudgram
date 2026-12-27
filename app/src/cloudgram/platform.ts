import { type } from '@tauri-apps/plugin-os';

const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

function osType(): string {
    try { return inTauri ? type() : 'web'; } catch { return 'web'; }
}

export const isAndroid = osType() === 'android';
/** Настольная программа со своей рамкой окна (на Android окна и рамки нет). */
export const hasDesktopWindow = inTauri && !isAndroid && osType() !== 'ios';
