// Настройки Cloudgram: цвета, шрифт, расположение кнопок и панелей, поведение окна, загрузка, просьба о поддержке.
import { createStore } from './store';

/** Цвета частей интерфейса, которые можно поменять. var — CSS-переменная, которую читает оформление. */
export const COLOR_TOKENS = [
    { id: 'canvas', var: '--color-app-canvas', group: 'base' },
    { id: 'sidebar', var: '--color-app-sidebar', group: 'base' },
    { id: 'surface', var: '--color-app-surface', group: 'base' },
    { id: 'raised', var: '--color-app-surface-raised', group: 'base' },
    { id: 'sunken', var: '--color-app-surface-sunken', group: 'base' },
    { id: 'titlebar', var: '--cg-titlebar', group: 'chrome' },
    { id: 'toolbar', var: '--cg-toolbar', group: 'chrome' },
    { id: 'paneHeader', var: '--cg-pane-header', group: 'chrome' },
    { id: 'listHeader', var: '--cg-list-header', group: 'chrome' },
    { id: 'statusbar', var: '--cg-statusbar', group: 'chrome' },
    { id: 'paneActive', var: '--cg-pane-active', group: 'chrome' },
    { id: 'rowAlt', var: '--cg-row-alt', group: 'chrome' },
    { id: 'text', var: '--color-app-text', group: 'text' },
    { id: 'textSecondary', var: '--color-app-text-secondary', group: 'text' },
    { id: 'textTertiary', var: '--color-app-text-tertiary', group: 'text' },
    { id: 'accent', var: '--color-app-accent', group: 'accent' },
    { id: 'accentHover', var: '--color-app-accent-hover', group: 'accent' },
    { id: 'accentContrast', var: '--color-app-accent-contrast', group: 'accent' },
    { id: 'selected', var: '--color-app-selected', group: 'accent' },
    { id: 'hover', var: '--color-app-hover', group: 'accent' },
    { id: 'border', var: '--color-app-border', group: 'lines' },
    { id: 'borderSubtle', var: '--color-app-border-subtle', group: 'lines' },
    { id: 'borderStrong', var: '--color-app-border-strong', group: 'lines' },
    { id: 'success', var: '--color-app-success', group: 'status' },
    { id: 'warning', var: '--color-app-warning', group: 'status' },
    { id: 'danger', var: '--color-app-danger', group: 'status' },
    { id: 'info', var: '--color-app-info', group: 'status' },
    { id: 'radial', var: '--cg-radial', group: 'menus' },
    { id: 'radialItem', var: '--cg-radial-item', group: 'menus' },
    { id: 'radialHover', var: '--cg-radial-hover', group: 'menus' },
    { id: 'pill', var: '--cg-pill', group: 'menus' },
    { id: 'tagText', var: '--cg-tag-text', group: 'menus' },
] as const;
export type ColorTokenId = typeof COLOR_TOKENS[number]['id'];

export interface AppearancePrefs {
    colors: Partial<Record<ColorTokenId, string>>;
    fontFamily: string;
    fontSize: number;
    monoFont: string;
}
export const appearance = createStore<AppearancePrefs>('cg-appearance-v1', {
    colors: {},
    fontFamily: '"Segoe UI", Arial, sans-serif',
    fontSize: 14,
    monoFont: 'Consolas, "Cascadia Mono", monospace',
});

export interface WindowPrefs {
    /** Зажать правую кнопку и, не отпуская её, тянуть левой — окно перемещается. */
    rmbLmbDrag: boolean;
    /** Пустые места верхней строки перетаскивают окно. */
    dragTitlebar: boolean;
    dblClickMaximize: boolean;
    alwaysOnTop: boolean;
    rememberGeometry: boolean;
    geometry?: { x: number; y: number; width: number; height: number; maximized: boolean };
}
export const windowPrefs = createStore<WindowPrefs>('cg-window-v1', {
    rmbLmbDrag: true,
    dragTitlebar: true,
    dblClickMaximize: true,
    alwaysOnTop: false,
    rememberGeometry: true,
});

export const TOOL_ZONES = ['title', 'top', 'left', 'right', 'bottom', 'hidden'] as const;
export type ToolZone = typeof TOOL_ZONES[number];
export type PanelSide = 'left' | 'right' | 'hidden';

export interface LayoutPrefs {
    tools: Record<ToolZone, string[]>;
    sidebar: PanelSide;
    info: PanelSide;
    secondPane: 'right' | 'bottom' | 'off';
    statusBar: 'bottom' | 'top' | 'hidden';
    sidebarWidth: number;
    infoWidth: number;
    /** Доля ширины (или высоты) первой файловой панели, когда открыта вторая. */
    paneSplit: number;
}
export const DEFAULT_TOOLS: Record<ToolZone, string[]> = {
    title: ['back', 'forward', 'up', '|', 'refresh'],
    top: ['upload', 'uploadFolder', 'remoteUpload', 'newFolder', '|', 'download', 'copyToPane', 'moveToPane', 'moveTo', 'rename', 'delete', '|',
        'copyLink', 'tags', 'share', '|', 'viewList', 'viewGrid', '|', 'secondPane', 'infoPanel', '|', 'library', '|', 'layoutEdit', 'settings'],
    left: [],
    right: [],
    bottom: [],
    hidden: ['transfers', 'downloadFolder', 'selectAll', 'theme', 'shortcuts', 'help'],
};
export const DEFAULT_LAYOUT: LayoutPrefs = {
    tools: DEFAULT_TOOLS,
    sidebar: 'left',
    info: 'right',
    secondPane: 'right',
    statusBar: 'bottom',
    sidebarWidth: 250,
    infoWidth: 300,
    paneSplit: 0.5,
};
export const layout = createStore<LayoutPrefs>('cg-layout-v1', DEFAULT_LAYOUT, saved => ({
    ...structuredClone(DEFAULT_LAYOUT),
    ...saved,
    tools: { ...structuredClone(DEFAULT_TOOLS), ...(saved.tools ?? {}) },
}));

/** Режим настройки расположения: не сохраняется между запусками. */
export const layoutEditing = createStore<{ on: boolean }>('cg-layout-editing-v1', { on: false });

export interface UploadPrefs {
    /** Сразу упаковывать выбранные или перенесённые файлы в архив; больше 2000 МБ — тома по 2000 МБ. */
    archiveOnUpload: boolean;
}
export const uploadPrefs = createStore<UploadPrefs>('cg-upload-v1', { archiveOnUpload: true });

export interface SupportPrefs {
    firstSeen: number;
    nextAt: number;
    never: boolean;
}
export const supportPrefs = createStore<SupportPrefs>('cg-support-v1', { firstSeen: 0, nextAt: 0, never: false });

export const HOUR = 60 * 60 * 1000;
