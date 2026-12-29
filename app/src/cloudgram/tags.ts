// Теги для файлов и папок. Хранятся на устройстве, отдельно для каждого аккаунта Telegram.
import { createStore } from './store';
import type { TelegramFile } from '../types';

export interface TagDef { id: string; name: string; color: string }
/** Что известно о помеченном объекте, чтобы показать его вне его папки. */
export type TagSnapshot = Pick<TelegramFile, 'id' | 'name' | 'size' | 'sizeStr' | 'created_at' | 'mime_type' | 'file_ext' | 'type' | 'folder_id'>;
interface TagState { defs: TagDef[]; map: Record<string, string[]>; items?: Record<string, TagSnapshot> }

export const tagStore = createStore<TagState>('cg-tags-v1', { defs: [], map: {}, items: {} });
export const TAG_COLORS = ['#5aa9ff', '#51cf66', '#fcc419', '#ff6b6b', '#cc5de8', '#22b8cf', '#ff922b', '#94d82d', '#f06595', '#868e96'];

let owner = 'local';
export function setTagOwner(id: string | null | undefined) { owner = id || 'local'; }

export type TagTarget =
    | { kind: 'file'; folderId: number | null; messageId: number; name?: string; size?: number; file?: TelegramFile }
    | { kind: 'folder'; folderId: number; name?: string };

function snapshotOf(target: TagTarget): TagSnapshot | null {
    if (target.kind === 'folder') {
        return { id: target.folderId, name: target.name ?? '', size: 0, sizeStr: '', type: 'folder', folder_id: null };
    }
    const file = target.file;
    if (!file) return null;
    return {
        id: file.id, name: file.name, size: file.size, sizeStr: file.sizeStr, created_at: file.created_at,
        mime_type: file.mime_type, file_ext: file.file_ext, type: 'file', folder_id: target.folderId,
    };
}

export function tagKey(target: TagTarget): string {
    return target.kind === 'folder' ? `${owner}|f|${target.folderId}` : `${owner}|${target.folderId ?? 's'}|${target.messageId}`;
}

/** Запасной ключ по имени и размеру: после перемещения у файла новый номер сообщения, а теги должны остаться. */
function identityKey(target: TagTarget): string | null {
    return target.kind === 'file' && target.name ? `${owner}|n|${target.name}|${target.size ?? 0}` : null;
}

function idsOf(target: TagTarget, state: TagState): string[] {
    const direct = state.map[tagKey(target)];
    if (direct) return direct;
    const identity = identityKey(target);
    return (identity && state.map[identity]) || [];
}

export function tagsOf(target: TagTarget, state = tagStore.get()): TagDef[] {
    const ids = idsOf(target, state);
    return ids.map(id => state.defs.find(def => def.id === id)).filter((def): def is TagDef => Boolean(def));
}

export function createTag(name: string, color?: string): TagDef {
    const clean = name.trim().slice(0, 40);
    const existing = tagStore.get().defs.find(def => def.name.toLowerCase() === clean.toLowerCase());
    if (existing) return existing;
    const def: TagDef = { id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: clean, color: color ?? TAG_COLORS[tagStore.get().defs.length % TAG_COLORS.length] };
    tagStore.set(state => ({ ...state, defs: [...state.defs, def] }));
    return def;
}

export function updateTag(id: string, patch: Partial<Omit<TagDef, 'id'>>) {
    tagStore.set(state => ({ ...state, defs: state.defs.map(def => (def.id === id ? { ...def, ...patch } : def)) }));
}

export function deleteTag(id: string) {
    tagStore.set(state => {
        const map: Record<string, string[]> = {};
        for (const [key, ids] of Object.entries(state.map)) {
            const rest = ids.filter(tag => tag !== id);
            if (rest.length) map[key] = rest;
        }
        return { defs: state.defs.filter(def => def.id !== id), map };
    });
}

/** Ставит (on = true) или снимает тег сразу с нескольких объектов. */
export function setTag(targets: TagTarget[], tagId: string, on: boolean) {
    tagStore.set(state => {
        const map = { ...state.map };
        const items = { ...(state.items ?? {}) };
        for (const target of targets) {
            const ids = new Set(idsOf(target, { ...state, map }));
            if (on) ids.add(tagId); else ids.delete(tagId);
            for (const key of [tagKey(target), identityKey(target)]) {
                if (!key) continue;
                if (ids.size) map[key] = [...ids]; else delete map[key];
            }
            const key = tagKey(target);
            const snapshot = snapshotOf(target);
            if (!ids.size) delete items[key];
            else if (snapshot) items[key] = snapshot;
        }
        return { ...state, map, items };
    });
}

/** Запоминает сведения о помеченных объектах, которые видны сейчас (для тегов, поставленных до этой версии). */
export function rememberTagged(targets: TagTarget[]) {
    const state = tagStore.get();
    const items = state.items ?? {};
    const missing = targets.filter(target => {
        const key = tagKey(target);
        if (!state.map[key]?.length) return false;
        const saved = items[key];
        const snapshot = snapshotOf(target);
        return snapshot && (!saved || saved.name !== snapshot.name || saved.size !== snapshot.size);
    });
    if (!missing.length) return;
    tagStore.set(current => {
        const next = { ...(current.items ?? {}) };
        for (const target of missing) {
            const snapshot = snapshotOf(target);
            if (snapshot) next[tagKey(target)] = snapshot;
        }
        return { ...current, items: next };
    });
}

/** Теги, чьё название содержит текст поиска (без учёта регистра и знака #). */
export function tagsMatching(query: string, state = tagStore.get()): TagDef[] {
    const text = query.trim().replace(/^#/, '').toLowerCase();
    if (!text) return [];
    return state.defs.filter(def => def.name.toLowerCase().includes(text));
}

/** Все помеченные объекты текущего аккаунта, где есть хотя бы один из тегов, во всех папках. */
export function taggedItems(tagIds: string[], state = tagStore.get()): TelegramFile[] {
    if (!tagIds.length) return [];
    const prefix = `${owner}|`;
    const items = state.items ?? {};
    const result: TelegramFile[] = [];
    for (const [key, ids] of Object.entries(state.map)) {
        if (!key.startsWith(prefix) || key.startsWith(`${prefix}n|`)) continue;
        if (!ids.some(id => tagIds.includes(id))) continue;
        const snapshot = items[key];
        if (snapshot) { result.push({ ...snapshot }); continue; }
        const folderMatch = /^.*\|f\|(-?\d+)$/.exec(key);
        if (folderMatch) result.push({ id: Number(folderMatch[1]), name: '', size: 0, sizeStr: '', type: 'folder', folder_id: null });
    }
    return result;
}

export function useTags() {
    return tagStore.use();
}
