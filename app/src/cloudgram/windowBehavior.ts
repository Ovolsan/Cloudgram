// Поведение окна: перенос правой+левой кнопкой, поверх окон, запоминание размера и положения.
import { availableMonitors, getCurrentWindow, PhysicalPosition, PhysicalSize } from '@tauri-apps/api/window';
import { windowPrefs } from './prefs';
import { hasDesktopWindow } from './platform';

let suppressContextUntil = 0;

/** Правая кнопка отпущена после переноса окна — её меню показывать не нужно. */
export function contextMenuSuppressed(): boolean {
    return Date.now() < suppressContextUntil;
}

async function restoreGeometry() {
    const prefs = windowPrefs.get();
    const saved = prefs.geometry;
    if (!prefs.rememberGeometry || !saved) return;
    const win = getCurrentWindow();
    try {
        const monitors = await availableMonitors();
        const visible = monitors.some(m => saved.x + 80 > m.position.x && saved.x < m.position.x + m.size.width - 80
            && saved.y >= m.position.y - 8 && saved.y < m.position.y + m.size.height - 60);
        if (!visible) return;
        if (saved.width >= 400 && saved.height >= 300) await win.setSize(new PhysicalSize(saved.width, saved.height));
        await win.setPosition(new PhysicalPosition(saved.x, saved.y));
        if (saved.maximized) await win.maximize();
    } catch { /* окно останется где было */ }
}

let saveTimer = 0;
function scheduleSave() {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(async () => {
        if (!windowPrefs.get().rememberGeometry) return;
        const win = getCurrentWindow();
        try {
            const [maximized, minimized] = await Promise.all([win.isMaximized(), win.isMinimized()]);
            if (minimized) return;
            const current = windowPrefs.get().geometry;
            if (maximized) {
                if (current) windowPrefs.set(p => ({ ...p, geometry: { ...current, maximized: true } }));
                return;
            }
            const [position, size] = await Promise.all([win.outerPosition(), win.innerSize()]);
            windowPrefs.set(p => ({ ...p, geometry: { x: position.x, y: position.y, width: size.width, height: size.height, maximized: false } }));
        } catch { /* не запомнится — не страшно */ }
    }, 500);
}

let installed = false;
export function installWindowBehavior() {
    if (installed || !hasDesktopWindow) return;
    installed = true;
    const win = getCurrentWindow();

    // Зажата правая кнопка, нажата левая — окно идёт за мышью.
    window.addEventListener('mousedown', event => {
        if (!windowPrefs.get().rmbLmbDrag || event.button !== 0 || (event.buttons & 2) === 0) return;
        event.preventDefault();
        event.stopPropagation();
        suppressContextUntil = Date.now() + 4000;
        void win.startDragging().catch(() => undefined);
    }, true);
    // Правая кнопка отпускается после переноса: её меню не открываем.
    window.addEventListener('contextmenu', event => {
        if (!contextMenuSuppressed()) return;
        suppressContextUntil = 0;
        event.preventDefault();
        event.stopImmediatePropagation();
    }, true);
    window.addEventListener('mouseup', event => {
        if (event.button === 2 && suppressContextUntil) window.setTimeout(() => { suppressContextUntil = 0; }, 300);
    }, true);

    let onTop: boolean | null = null;
    const applyOnTop = () => {
        const next = windowPrefs.get().alwaysOnTop;
        if (next === onTop) return;
        onTop = next;
        void win.setAlwaysOnTop(next).catch(() => undefined);
    };
    applyOnTop();
    windowPrefs.subscribe(applyOnTop);

    void restoreGeometry().finally(() => {
        void win.onMoved(scheduleSave);
        void win.onResized(scheduleSave);
    });
}
