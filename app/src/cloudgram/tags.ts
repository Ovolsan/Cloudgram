// Теги для файлов и папок. Хранятся на устройстве, отдельно для каждого аккаунта Telegram.
import { createStore } from './store';

export interface TagDef { id: string; name: string; color: string }
interface TagState { defs: TagDef[]; map: Record<string, string[]> }

export const tagStore = createStore<TagState>('cg-tags-v1', { defs: [], map: {} });
export const TAG_COLORS = ['#5aa9ff', '#51cf66', '#fcc419', '#ff6b6b', '#cc5de8', '#22b8cf', '#ff922b', '#94d82d', '#f06595', '#868e96'];

let owner = 'local';
export function setTagOwner(id: string | null | undefined) { owner = id || 'local'; }

export type TagTarget = { kind: 'file'; folderId: number | null; messageId: number; name?: string; size?: number } | { kind: 'folder'; folderId: number };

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
        for (const target of targets) {
            const ids = new Set(idsOf(target, { ...state, map }));
            if (on) ids.add(tagId); else ids.delete(tagId);
            for (const key of [tagKey(target), identityKey(target)]) {
                if (!key) continue;
                if (ids.size) map[key] = [...ids]; else delete map[key];
            }
        }
        return { ...state, map };
    });
}

export function useTags() {
    return tagStore.use();
}
