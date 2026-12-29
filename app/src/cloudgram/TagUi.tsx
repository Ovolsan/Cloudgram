// Окно выбора тегов, метки тегов в строках и фильтр по тегам.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Plus, Tag, X } from 'lucide-react';
import { createTag, setTag, TAG_COLORS, tagsOf, useTags, type TagTarget } from './tags';
import { tr } from './strings';

export function TagChips({ target, max = 3 }: { target: TagTarget; max?: number }) {
    const state = useTags();
    const tags = tagsOf(target, state);
    if (!tags.length) return null;
    return (
        <span className="cg-tag-chips">
            {tags.slice(0, max).map(tag => <span key={tag.id} className="cg-tag" style={{ background: tag.color }} title={tag.name}>{tag.name}</span>)}
            {tags.length > max && <span className="cg-tag more" title={tags.slice(max).map(t => t.name).join(', ')}>+{tags.length - max}</span>}
        </span>
    );
}

export function TagDialog({ targets, title, onClose }: { targets: TagTarget[]; title: string; onClose: () => void }) {
    const state = useTags();
    const [name, setName] = useState('');
    const [color, setColor] = useState(TAG_COLORS[state.defs.length % TAG_COLORS.length]);
    const count = (id: string) => targets.filter(target => tagsOf(target, state).some(tag => tag.id === id)).length;
    const add = () => {
        if (!name.trim()) return;
        const def = createTag(name, color);
        setTag(targets, def.id, true);
        setName('');
        setColor(TAG_COLORS[(state.defs.length + 1) % TAG_COLORS.length]);
    };
    return createPortal(
        <div className="cg-modal-back" onPointerDown={event => { if (event.target === event.currentTarget) onClose(); }}>
            <div className="cg-modal" role="dialog" aria-label={title} onKeyDown={event => { if (event.key === 'Escape') onClose(); }}>
                <div className="cg-modal-head"><Tag size={16} /><span>{title}</span>
                    <button type="button" className="cg-icon-btn" aria-label={tr('close')} onClick={onClose}><X size={16} /></button></div>
                <div className="cg-tag-list">
                    {!state.defs.length && <p className="cg-muted">{tr('noTags')}</p>}
                    {state.defs.map(def => {
                        const n = count(def.id);
                        const all = n === targets.length;
                        return (
                            <button key={def.id} type="button" className={`cg-tag-row${all ? ' on' : n ? ' some' : ''}`} onClick={() => setTag(targets, def.id, !all)}>
                                <span className="cg-check">{all ? <Check size={13} /> : n ? '–' : ''}</span>
                                <span className="cg-tag" style={{ background: def.color }}>{def.name}</span>
                            </button>
                        );
                    })}
                </div>
                <div className="cg-tag-new">
                    <input autoFocus={window.matchMedia?.('(pointer: fine)').matches ?? true} value={name} maxLength={40} placeholder={tr('tagName')} onChange={event => setName(event.target.value)}
                        onKeyDown={event => { if (event.key === 'Enter') add(); }} />
                    <div className="cg-swatches">
                        {TAG_COLORS.map(c => <button key={c} type="button" aria-label={c} className={`cg-swatch${c === color ? ' on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} />)}
                    </div>
                    <button type="button" className="cg-btn" onClick={add} disabled={!name.trim()}><Plus size={14} /> {tr('create')}</button>
                </div>
                <div className="cg-modal-foot"><button type="button" className="cg-btn primary" onClick={onClose}>{tr('done')}</button></div>
            </div>
        </div>,
        document.body,
    );
}

/** Выпадающий список тегов для фильтра файлов. Пустой выбор — без фильтра. */
export function TagFilter({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
    const state = useTags();
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    // Закрывается нажатием вне списка. Уход указателя закрывает его только для мыши:
    // палец «уходит» сразу после касания, и список закрывался раньше, чем срабатывал выбор.
    useEffect(() => {
        if (!open) return;
        const close = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
        window.addEventListener('pointerdown', close, true);
        return () => window.removeEventListener('pointerdown', close, true);
    }, [open]);
    if (!state.defs.length) return null;
    const active = value.filter(id => state.defs.some(def => def.id === id));
    return (
        <div className="cg-tag-filter" ref={ref}>
            <button type="button" className={`cg-tbtn${active.length ? ' active' : ''}`} title={tr('filterByTag')} onClick={() => setOpen(o => !o)}>
                <Tag size={15} />{active.length ? <span className="cg-badge">{active.length}</span> : null}
            </button>
            {open && (
                <div className="cg-dropdown" onPointerLeave={event => { if (event.pointerType === 'mouse') setOpen(false); }}>
                    <button type="button" className="cg-menu-row" onClick={() => { onChange([]); setOpen(false); }}>{tr('allTags')}</button>
                    {state.defs.map(def => {
                        const on = active.includes(def.id);
                        return (
                            <button key={def.id} type="button" className="cg-menu-row" onClick={() => onChange(on ? active.filter(id => id !== def.id) : [...active, def.id])}>
                                <span className="cg-check">{on ? <Check size={13} /> : ''}</span>
                                <span className="cg-tag" style={{ background: def.color }}>{def.name}</span>
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
