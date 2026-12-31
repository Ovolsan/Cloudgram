// Разделы настроек Cloudgram: оформление, расположение, окно, каналы и файлы.
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Trash2 } from 'lucide-react';
import { appearance, COLOR_TOKENS, DEFAULT_LAYOUT, DEFAULT_TOOLS, layout, layoutEditing, uploadPrefs, windowPrefs, type ColorTokenId, type PanelSide } from './prefs';
import { isSafeColor } from './appearance';
import { deleteTag, TAG_COLORS, updateTag, useTags } from './tags';
import { tr, type CgKey } from './strings';
import { isAndroid } from './platform';

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
    return (
        <div className="cg-set-row">
            <label>{label}</label>
            <input type="checkbox" className="cg-switch" checked={checked} aria-label={label} onChange={event => onChange(event.target.checked)} />
        </div>
    );
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
    return (
        <div className="cg-seg">
            {options.map(option => <button key={option.value} type="button" className={value === option.value ? 'on' : ''} onClick={() => onChange(option.value)}>{option.label}</button>)}
        </div>
    );
}

/** Текущий цвет переменной (без пользовательской замены), чтобы показать его в поле выбора. */
function computedColor(variable: string): string {
    const probe = document.createElement('span');
    probe.style.color = `var(${variable})`;
    probe.style.display = 'none';
    document.body.append(probe);
    const rgb = getComputedStyle(probe).color;
    probe.remove();
    const match = rgb.match(/-?\d*\.?\d+(e-?\d+)?/g);
    if (!match || match.length < 3) return '#000000';
    // color-mix() возвращает «color(srgb 0.1 0.1 0.1)» с долями, rgb() — числа 0–255.
    const scale = rgb.startsWith('color(') ? 255 : 1;
    return `#${match.slice(0, 3).map(v => Math.max(0, Math.min(255, Math.round(Number(v) * scale))).toString(16).padStart(2, '0')).join('')}`;
}

const GROUP_LABEL: Record<string, CgKey> = {
    base: 'groupBase', chrome: 'groupChrome', text: 'groupText', accent: 'groupAccent', lines: 'groupLines', status: 'groupStatus', menus: 'groupMenus',
};

export function AppearanceSettings() {
    const prefs = appearance.use();
    const [, refresh] = useState(0);
    useEffect(() => appearance.subscribe(() => refresh(n => n + 1)), []);
    const setColor = (id: ColorTokenId, value: string | undefined) => appearance.set(p => {
        const colors = { ...p.colors };
        if (value && isSafeColor(value)) colors[id] = value; else delete colors[id];
        return { ...p, colors };
    });
    const groups = [...new Set(COLOR_TOKENS.map(token => token.group))];
    return (
        <div className="cg-set">
            <section>
                <h4>{tr('font')}</h4>
                <div className="cg-set-row"><span className="cg-set-label">{tr('fontFamily')}</span>
                    <input className="cg-input" style={{ width: 260 }} list="cg-fonts" value={prefs.fontFamily} onChange={event => appearance.set(p => ({ ...p, fontFamily: event.target.value }))} />
                    <datalist id="cg-fonts">
                        {['"Segoe UI", Arial, sans-serif', 'Inter, sans-serif', 'Roboto, sans-serif', 'Arial, sans-serif', 'Tahoma, sans-serif', 'Verdana, sans-serif', '"Trebuchet MS", sans-serif', 'Georgia, serif', 'Consolas, monospace'].map(font => <option key={font} value={font} />)}
                    </datalist>
                </div>
                <div className="cg-set-row"><span className="cg-set-label">{tr('fontSize')}</span>
                    <input type="range" min={11} max={20} value={prefs.fontSize} onChange={event => appearance.set(p => ({ ...p, fontSize: Number(event.target.value) }))} />
                    <span className="cg-muted" style={{ width: 40 }}>{prefs.fontSize}px</span>
                </div>
                <div className="cg-set-row"><span className="cg-set-label">{tr('monoFont')}</span>
                    <input className="cg-input" style={{ width: 260 }} value={prefs.monoFont} onChange={event => appearance.set(p => ({ ...p, monoFont: event.target.value }))} />
                </div>
            </section>
            <section>
                <h4>{tr('colors')}</h4>
                <p className="cg-set-hint">{tr('colorsHint')}</p>
                {groups.map(group => (
                    <div key={group} style={{ marginTop: 10 }}>
                        <div className="cg-muted" style={{ marginBottom: 4 }}>{tr(GROUP_LABEL[group])}</div>
                        <div className="cg-color-grid">
                            {COLOR_TOKENS.filter(token => token.group === group).map(token => {
                                const custom = prefs.colors[token.id];
                                const shown = custom && /^#[0-9a-f]{6}$/i.test(custom) ? custom : computedColor(token.var);
                                return (
                                    <div key={token.id} className={`cg-color-row${custom ? ' set' : ''}`}>
                                        <span>{tr(`c_${token.id}` as CgKey)}</span>
                                        <input type="color" value={shown} aria-label={tr(`c_${token.id}` as CgKey)} onChange={event => setColor(token.id, event.target.value)} />
                                        <input type="text" value={custom ?? ''} placeholder={shown} onChange={event => setColor(token.id, event.target.value)} />
                                        <button type="button" className="cg-icon-btn" title={tr('resetColor')} disabled={!custom} onClick={() => setColor(token.id, undefined)}><Trash2 size={13} /></button>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                ))}
                <div style={{ marginTop: 12 }}><button type="button" className="cg-btn" onClick={() => appearance.set(p => ({ ...p, colors: {} }))}>{tr('resetColors')}</button></div>
            </section>
        </div>
    );
}

export function LayoutSettings({ onStartEditing }: { onStartEditing: () => void }) {
    const prefs = layout.use();
    const editing = layoutEditing.use().on;
    const sides = [{ value: 'left' as const, label: tr('sideLeft') }, { value: 'right' as const, label: tr('sideRight') }, { value: 'hidden' as const, label: tr('sideHidden') }];
    return (
        <div className="cg-set">
            <section>
                <h4>{tr('layoutEdit')}</h4>
                <p className="cg-set-hint">{tr('layoutHint')}</p>
                <div className="cg-set-row" style={{ gap: 6 }}>
                    <button type="button" className="cg-btn primary" onClick={() => { layoutEditing.set({ on: !editing }); if (!editing) onStartEditing(); }}>{editing ? tr('layoutStop') : tr('layoutStart')}</button>
                    <button type="button" className="cg-btn" onClick={() => layout.set({ ...structuredClone(DEFAULT_LAYOUT), tools: structuredClone(DEFAULT_TOOLS) })}>{tr('layoutReset')}</button>
                </div>
            </section>
            <section>
                <h4>{tr('panels')}</h4>
                <div className="cg-set-row"><span className="cg-set-label">{tr('panelSidebar')}</span>
                    <Segmented<PanelSide> value={prefs.sidebar} options={sides} onChange={value => layout.set(p => ({ ...p, sidebar: value }))} /></div>
                <div className="cg-set-row"><span className="cg-set-label">{tr('panelInfo')}</span>
                    <Segmented<PanelSide> value={prefs.info} options={sides} onChange={value => layout.set(p => ({ ...p, info: value }))} /></div>
                <div className="cg-set-row"><span className="cg-set-label">{tr('panelSecond')}</span>
                    <Segmented value={prefs.secondPane} options={[{ value: 'right' as const, label: tr('sideRight') }, { value: 'bottom' as const, label: tr('sideBottom') }, { value: 'off' as const, label: tr('sideOff') }]}
                        onChange={value => layout.set(p => ({ ...p, secondPane: value }))} /></div>
                <div className="cg-set-row"><span className="cg-set-label">{tr('panelStatus')}</span>
                    <Segmented value={prefs.statusBar} options={[{ value: 'top' as const, label: tr('sideTop') }, { value: 'bottom' as const, label: tr('sideBottom') }, { value: 'hidden' as const, label: tr('sideHidden') }]}
                        onChange={value => layout.set(p => ({ ...p, statusBar: value }))} /></div>
            </section>
        </div>
    );
}

export function WindowSettings() {
    const prefs = windowPrefs.use();
    const set = (patch: Partial<typeof prefs>) => windowPrefs.set(p => ({ ...p, ...patch }));
    return (
        <div className="cg-set">
            <section>
                <Switch label={tr('wRmbLmb')} checked={prefs.rmbLmbDrag} onChange={value => set({ rmbLmbDrag: value })} />
                <Switch label={tr('wDragTitle')} checked={prefs.dragTitlebar} onChange={value => set({ dragTitlebar: value })} />
                <Switch label={tr('wDblMax')} checked={prefs.dblClickMaximize} onChange={value => set({ dblClickMaximize: value })} />
                <Switch label={tr('wOnTop')} checked={prefs.alwaysOnTop} onChange={value => set({ alwaysOnTop: value })} />
                <Switch label={tr('wRemember')} checked={prefs.rememberGeometry} onChange={value => set({ rememberGeometry: value })} />
            </section>
        </div>
    );
}

export function FilesSettings({ onRescan }: { onRescan: () => void }) {
    const upload = uploadPrefs.use();
    const tags = useTags();
    const [template, setTemplate] = useState('');
    const [saved, setSaved] = useState('');
    useEffect(() => {
        void invoke<string>('cmd_get_folder_template').then(value => { setTemplate(value); setSaved(value); }).catch(() => undefined);
    }, []);
    const save = async () => {
        try {
            await invoke('cmd_set_folder_template', { template });
            setSaved(template);
            toast.success(tr('templateSaved'));
            onRescan();
        } catch (error) {
            toast.error(String(error).replace(/^\[FOLDER_TEMPLATE_INVALID\]\s*/, ''));
        }
    };
    const [logPath, setLogPath] = useState('');
    const openLog = async () => {
        try {
            const path = await invoke<string>('cmd_open_log_folder');
            setLogPath(path);
            if (isAndroid) toast.success(tr('logSaved') + path);
        } catch (error) {
            toast.error(String(error));
        }
    };
    return (
        <div className="cg-set">
            <section>
                <h4>{tr('logTitle')}</h4>
                <p className="cg-set-hint">{tr('logHint')}</p>
                <div className="cg-set-row" style={{ gap: 6 }}>
                    <button type="button" className="cg-btn" onClick={() => void openLog()}>{isAndroid ? tr('logSave') : tr('logOpen')}</button>
                    {logPath && <code style={{ userSelect: 'text', overflowWrap: 'anywhere' }}>{logPath}</code>}
                </div>
            </section>
            <section>
                <h4>{tr('template')}</h4>
                <p className="cg-set-hint">{tr('templateHint')}</p>
                <div className="cg-set-row" style={{ gap: 6 }}>
                    <input className="cg-input" style={{ flex: 1 }} value={template} maxLength={64} onChange={event => setTemplate(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void save(); }} />
                    <button type="button" className="cg-btn primary" disabled={!template.trim() || template === saved} onClick={() => void save()}>{tr('templateSave')}</button>
                </div>
            </section>
            <section>
                <Switch label={tr('archiveOnUpload')} checked={upload.archiveOnUpload} onChange={value => uploadPrefs.set({ archiveOnUpload: value })} />
                <p className="cg-set-hint">{tr('archiveHint')}</p>
            </section>
            <section>
                <h4>{tr('tagsManage')}</h4>
                {!tags.defs.length && <p className="cg-set-hint">{tr('noTags')}</p>}
                {tags.defs.map(def => (
                    <div key={def.id} className="cg-set-row" style={{ gap: 6 }}>
                        <input className="cg-input" style={{ flex: 1 }} value={def.name} maxLength={40} onChange={event => updateTag(def.id, { name: event.target.value })} />
                        <div className="cg-swatches">
                            {TAG_COLORS.map(color => <button key={color} type="button" aria-label={color} className={`cg-swatch${def.color === color ? ' on' : ''}`} style={{ background: color }} onClick={() => updateTag(def.id, { color })} />)}
                        </div>
                        <button type="button" className="cg-icon-btn" title={tr('delete')} onClick={() => { if (window.confirm(tr('tagDeleteConfirm', { name: def.name }))) deleteTag(def.id); }}><Trash2 size={14} /></button>
                    </div>
                ))}
            </section>
        </div>
    );
}
