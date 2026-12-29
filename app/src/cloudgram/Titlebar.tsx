// Своя рамка окна: верхняя строка служит заголовком — за пустое место перетаскивает окно,
// двойной щелчок разворачивает, справа кнопки «свернуть / развернуть / закрыть».
import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Copy, Minus, Square, X } from 'lucide-react';
import { windowPrefs } from './prefs';
import { hasDesktopWindow } from './platform';
import { tr } from './strings';
import { TITLE_TABS_ID } from './Tabs';
import { BRAND_SLOT_ID } from './CloudButton';

export const TITLE_TOOLS_ID = 'cg-title-tools';

export function Titlebar() {
    const [maximized, setMaximized] = useState(false);
    useEffect(() => {
        if (!hasDesktopWindow) return;
        document.body.classList.add('custom-frame');
        const win = getCurrentWindow();
        const sync = () => void win.isMaximized().then(setMaximized).catch(() => undefined);
        sync();
        const stop = win.onResized(sync);
        return () => { void stop.then(off => off()); document.body.classList.remove('custom-frame'); };
    }, []);
    if (!hasDesktopWindow) return <div id={TITLE_TOOLS_ID} hidden />;

    const win = getCurrentWindow();
    const onMouseDown = (event: React.MouseEvent) => {
        if (event.button !== 0) return;
        const target = event.target as HTMLElement;
        if (target.closest('button, input, select, a, [data-tool], .cg-zone, [role="tab"]')) return;
        const prefs = windowPrefs.get();
        if (event.detail === 2 && prefs.dblClickMaximize) { void win.toggleMaximize(); return; }
        if (prefs.dragTitlebar) void win.startDragging();
    };
    return (
        <div className="cg-titlebar" onMouseDown={onMouseDown}>
            <div id={BRAND_SLOT_ID} className="cg-brand-slot" />
            <div id={TITLE_TOOLS_ID} className="cg-title-tools" />
            <div id={TITLE_TABS_ID} className="cg-title-tabs" />
            <div className="cg-win-controls">
                <button type="button" tabIndex={-1} className="cg-win-btn" title={tr('minimize')} onClick={() => void win.minimize()}><Minus size={12} strokeWidth={1.5} /></button>
                <button type="button" tabIndex={-1} className="cg-win-btn" title={maximized ? tr('restore') : tr('maximize')} onClick={() => void win.toggleMaximize()}>
                    {maximized ? <Copy size={10} strokeWidth={1.5} /> : <Square size={10} strokeWidth={1.5} />}
                </button>
                <button type="button" tabIndex={-1} className="cg-win-btn close" title={tr('close')} onClick={() => void win.close()}><X size={12} strokeWidth={1.5} /></button>
            </div>
        </div>
    );
}
