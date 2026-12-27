// Панели кнопок с настраиваемым расположением. В режиме настройки любую кнопку можно перетащить
// в строку заголовка, на верхнюю, нижнюю, левую или правую панель или убрать в «Скрытые».
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { DEFAULT_TOOLS, layout, layoutEditing, TOOL_ZONES, type ToolZone } from './prefs';
import { RadialMenu } from './RadialMenu';
import { tr, type CgKey } from './strings';
import { TITLE_TOOLS_ID } from './Titlebar';
import { hasDesktopWindow } from './platform';

export interface ToolDef {
    id: string;
    label: string;
    icon: ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    active?: boolean;
    /** Свой вид кнопки (например, выпадающий список). */
    render?: () => ReactNode;
}

const ZONE_LABEL: Record<ToolZone, CgKey> = {
    title: 'zoneTitle', top: 'zoneTop', left: 'zoneLeft', right: 'zoneRight', bottom: 'zoneBottom', hidden: 'zoneHidden',
};

/** Раскладка с инструментами, которых нет в сохранённой: новые встают на своё стандартное место. */
function resolvedLayout(saved: Record<ToolZone, string[]>, tools: Map<string, ToolDef>): Record<ToolZone, string[]> {
    const placed = new Set(TOOL_ZONES.flatMap(zone => saved[zone] ?? []));
    const result = Object.fromEntries(TOOL_ZONES.map(zone => [zone, [...(saved[zone] ?? [])]])) as Record<ToolZone, string[]>;
    for (const id of tools.keys()) {
        if (placed.has(id)) continue;
        const home = TOOL_ZONES.find(zone => DEFAULT_TOOLS[zone].includes(id)) ?? 'hidden';
        result[home].push(id);
    }
    return result;
}

interface DragState { zone: ToolZone; index: number; x: number; y: number; target: { zone: ToolZone; index: number } | null }

function zoneAt(x: number, y: number): HTMLElement | null {
    for (const element of document.elementsFromPoint(x, y)) {
        const zone = (element as HTMLElement).closest?.('.cg-zone[data-zone]') as HTMLElement | null;
        if (zone) return zone;
    }
    return null;
}

function indexIn(zoneElement: HTMLElement, x: number, y: number): number {
    const items = [...zoneElement.querySelectorAll(':scope > [data-tool-index]')] as HTMLElement[];
    const vertical = zoneElement.classList.contains('vertical');
    for (const item of items) {
        const r = item.getBoundingClientRect();
        if (vertical ? y < r.top + r.height / 2 : (y < r.bottom && x < r.left + r.width / 2) || y < r.top) return Number(item.dataset.toolIndex);
    }
    return items.length;
}

let dragState: DragState | null = null;
const dragListeners = new Set<() => void>();
function setDrag(next: DragState | null) { dragState = next; dragListeners.forEach(l => l()); }
function useDrag() {
    const [, force] = useState(0);
    useEffect(() => { const l = () => force(n => n + 1); dragListeners.add(l); return () => { dragListeners.delete(l); }; }, []);
    return dragState;
}

function moveTool(from: { zone: ToolZone; index: number }, to: { zone: ToolZone; index: number }, tools: Map<string, ToolDef>) {
    layout.set(prefs => {
        const next = resolvedLayout(prefs.tools, tools);
        const [id] = next[from.zone].splice(from.index, 1);
        if (id === undefined) return prefs;
        let index = to.index;
        if (from.zone === to.zone && from.index < index) index -= 1;
        next[to.zone].splice(Math.max(0, Math.min(index, next[to.zone].length)), 0, id);
        return { ...prefs, tools: next };
    });
}

export function ToolZoneBar({ zone, tools, vertical = false, className = '' }: { zone: ToolZone; tools: Map<string, ToolDef>; vertical?: boolean; className?: string }) {
    const prefs = layout.use();
    const editing = layoutEditing.use().on;
    const drag = useDrag();
    const [menu, setMenu] = useState<{ x: number; y: number; index: number | null } | null>(null);
    const ids = resolvedLayout(prefs.tools, tools)[zone];
    const visible = ids.some(id => id !== '|' && tools.has(id));
    if (!visible && !editing) return null;

    const startDrag = (event: React.PointerEvent, index: number) => {
        if (!editing || event.button !== 0) return;
        event.preventDefault();
        const sx = event.clientX, sy = event.clientY;
        let moved = false;
        const move = (ev: PointerEvent) => {
            if (!moved && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 4) return;
            moved = true;
            const el = zoneAt(ev.clientX, ev.clientY);
            const target = el ? { zone: el.dataset.zone as ToolZone, index: indexIn(el, ev.clientX, ev.clientY) } : null;
            setDrag({ zone, index, x: ev.clientX, y: ev.clientY, target });
        };
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', up);
            const state = dragState;
            setDrag(null);
            if (moved && state?.target) moveTool({ zone, index }, state.target, tools);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
    };

    const items = ids.map((id, index) => {
        const dropBefore = drag?.target?.zone === zone && drag.target.index === index;
        const dragging = drag?.zone === zone && drag.index === index;
        const cls = `${dropBefore ? ' drop-before' : ''}${dragging ? ' dragging' : ''}`;
        if (id === '|') return <div key={`sep-${index}`} data-tool-index={index} data-tool="|" className={`cg-tsep${cls}`} onPointerDown={e => startDrag(e, index)} />;
        const tool = tools.get(id);
        if (!tool) return null;
        if (tool.render && !editing) return <div key={id} data-tool-index={index} data-tool={id} className="cg-tool-slot">{tool.render()}</div>;
        return (
            <button key={id} type="button" data-tool-index={index} data-tool={id} title={tool.label} aria-label={tool.label}
                disabled={!editing && tool.disabled} className={`cg-tbtn${tool.active ? ' active' : ''}${cls}`}
                onPointerDown={e => startDrag(e, index)}
                onClick={() => { if (!editing) tool.onClick?.(); }}>
                {tool.icon}
            </button>
        );
    });
    const dropAtEnd = drag?.target?.zone === zone && drag.target.index >= ids.length;

    const bar = (
        <div className={`cg-zone cg-zone-${zone}${vertical ? ' vertical' : ''}${!visible ? ' is-empty' : ''}${dropAtEnd ? ' drop-end' : ''} ${className}`}
            data-zone={zone} data-label={tr(ZONE_LABEL[zone])}
            onContextMenu={event => {
                if (!editing) return;
                event.preventDefault();
                event.stopPropagation();
                const item = (event.target as HTMLElement).closest('[data-tool-index]') as HTMLElement | null;
                setMenu({ x: event.clientX, y: event.clientY, index: item ? Number(item.dataset.toolIndex) : null });
            }}>
            {items}
            {menu && (
                <RadialMenu x={menu.x} y={menu.y} title={tr(ZONE_LABEL[zone])} onClose={() => setMenu(null)} items={[
                    { id: 'add', label: tr('addSeparator'), onSelect: () => layout.set(p => {
                        const next = resolvedLayout(p.tools, tools);
                        next[zone].splice(menu.index === null ? next[zone].length : menu.index + 1, 0, '|');
                        return { ...p, tools: next };
                    }) },
                    { id: 'remove', label: tr('removeSeparator'), disabled: menu.index === null || ids[menu.index] !== '|', onSelect: () => layout.set(p => {
                        const next = resolvedLayout(p.tools, tools);
                        if (menu.index !== null && next[zone][menu.index] === '|') next[zone].splice(menu.index, 1);
                        return { ...p, tools: next };
                    }) },
                ]} />
            )}
        </div>
    );

    if (zone === 'title' && hasDesktopWindow) {
        const host = document.getElementById(TITLE_TOOLS_ID);
        return host ? createPortal(bar, host) : null;
    }
    return bar;
}

/** Плавающая подсказка режима настройки со «Скрытыми» кнопками. */
export function LayoutEditPalette({ tools }: { tools: Map<string, ToolDef> }) {
    const editing = layoutEditing.use().on;
    const drag = useDrag();
    if (!editing) return null;
    return createPortal(
        <div className="cg-edit-palette">
            <div className="cg-edit-hint">{tr('layoutHint')}</div>
            <ToolZoneBar zone="hidden" tools={tools} />
            <div className="cg-edit-actions">
                <button type="button" className="cg-btn" onClick={() => layout.set(p => ({ ...p, tools: structuredClone(DEFAULT_TOOLS) }))}>{tr('layoutReset')}</button>
                <button type="button" className="cg-btn primary" onClick={() => layoutEditing.set({ on: false })}>{tr('layoutStop')}</button>
            </div>
            {drag && <div className="cg-drag-ghost" style={{ left: drag.x + 8, top: drag.y + 8 }}>{tools.get(resolvedLayout(layout.get().tools, tools)[drag.zone][drag.index])?.icon ?? '|'}</div>}
        </div>,
        document.body,
    );
}
