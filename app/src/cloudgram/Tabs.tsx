// Вкладки как в OneCommander: каждая хранит место левой панели (папку или раздел).
// На компьютере они стоят в строке заголовка, пустое место рядом по-прежнему
// перетаскивает окно. Ctrl+T — новая, Ctrl+W — закрыть, Ctrl+Tab — следующая.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, X } from 'lucide-react';
import { createStore } from './store';
import { hasDesktopWindow } from './platform';
import { tr } from './strings';

export const TITLE_TABS_ID = 'cg-title-tabs';

export interface PaneLocation { folderId: number | null; view: string | null }
export interface PaneTab extends PaneLocation { id: string }

export const tabsStore = createStore('cg-tabs-v1', { tabs: [] as PaneTab[], active: '' });

const newId = () => Math.random().toString(36).slice(2, 10);
const same = (a: PaneLocation, b: PaneLocation) => a.folderId === b.folderId && a.view === b.view;

export function TitleTabs({ current, labelOf, onOpen }: {
    current: PaneLocation;
    labelOf: (location: PaneLocation) => string;
    onOpen: (location: PaneLocation) => void;
}) {
    const { tabs, active } = tabsStore.use();
    const [host, setHost] = useState<HTMLElement | null>(null);
    useEffect(() => { if (hasDesktopWindow) setHost(document.getElementById(TITLE_TABS_ID)); }, []);

    // Текущее место всегда записывается в активную вкладку.
    useEffect(() => {
        const state = tabsStore.get();
        const tab = state.tabs.find(item => item.id === state.active);
        if (!tab) {
            const first = { id: newId(), ...current };
            tabsStore.set({ tabs: [...state.tabs, first], active: first.id });
            return;
        }
        if (!same(tab, current)) {
            tabsStore.set({ ...state, tabs: state.tabs.map(item => item.id === tab.id ? { ...item, ...current } : item) });
        }
    }, [current.folderId, current.view]); // eslint-disable-line react-hooks/exhaustive-deps

    const activate = (tab: PaneTab) => {
        tabsStore.set(state => ({ ...state, active: tab.id }));
        if (!same(tab, current)) onOpen({ folderId: tab.folderId, view: tab.view });
    };
    const add = () => {
        const tab = { id: newId(), ...current };
        tabsStore.set(state => {
            const index = state.tabs.findIndex(item => item.id === state.active);
            const next = [...state.tabs];
            next.splice(index + 1, 0, tab);
            return { tabs: next, active: tab.id };
        });
    };
    const close = (id: string) => {
        const state = tabsStore.get();
        if (state.tabs.length <= 1) return;
        const index = state.tabs.findIndex(item => item.id === id);
        const next = state.tabs.filter(item => item.id !== id);
        if (id !== state.active) { tabsStore.set({ ...state, tabs: next }); return; }
        const neighbour = next[Math.min(index, next.length - 1)];
        tabsStore.set({ tabs: next, active: neighbour.id });
        if (!same(neighbour, current)) onOpen({ folderId: neighbour.folderId, view: neighbour.view });
    };

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (!event.ctrlKey || event.altKey || event.metaKey) return;
            const target = event.target as HTMLElement | null;
            if (target?.closest('input, textarea, [contenteditable="true"]')) return;
            const key = event.key.toLowerCase();
            const state = tabsStore.get();
            if (key === 't' || key === 'е') { event.preventDefault(); add(); }
            else if (key === 'w' || key === 'ц') { event.preventDefault(); close(state.active); }
            else if (key === 'tab' && state.tabs.length > 1) {
                event.preventDefault();
                const index = state.tabs.findIndex(item => item.id === state.active);
                const step = event.shiftKey ? -1 : 1;
                activate(state.tabs[(index + step + state.tabs.length) % state.tabs.length]);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    });

    const strip = (
        <div className="cg-tabs" role="tablist" aria-label={tr('tabs')}>
            {tabs.map(tab => (
                <div
                    key={tab.id}
                    role="tab"
                    aria-selected={tab.id === active}
                    tabIndex={0}
                    className={`cg-tab${tab.id === active ? ' active' : ''}`}
                    title={labelOf(tab)}
                    onMouseDown={event => { if (event.button === 1) { event.preventDefault(); close(tab.id); } }}
                    onClick={() => activate(tab)}
                    onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(tab); } }}
                >
                    <span className="cg-tab-label">{labelOf(tab)}</span>
                    {tabs.length > 1 && (
                        <button type="button" className="cg-tab-close" title={tr('closeTab')} onClick={event => { event.stopPropagation(); close(tab.id); }}>
                            <X size={12} strokeWidth={1.75} />
                        </button>
                    )}
                </div>
            ))}
            <button type="button" className="cg-tab-add" title={tr('newTab')} onClick={add}><Plus size={15} strokeWidth={1.75} /></button>
        </div>
    );

    if (hasDesktopWindow) return host ? createPortal(strip, host) : null;
    return <div className="cg-tabs-inline"><div id="cg-brand-slot" className="cg-brand-slot" />{strip}</div>;
}
