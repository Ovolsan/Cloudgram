// Откуда взят файл загрузки: исходные пути для подробностей в окне передач.
// Для архива это файлы и папки, которые в него упакованы.
const KEY = 'cg-upload-sources-v1';
const LIMIT = 300;

type Entry = { paths: string[]; at: number };

function read(): Record<string, Entry> {
    try { return JSON.parse(localStorage.getItem(KEY) || '{}') as Record<string, Entry>; } catch { return {}; }
}

export function rememberUploadSources(ids: string[], paths: string[]) {
    const all = read();
    const at = Date.now();
    for (const id of ids) all[id] = { paths, at };
    const entries = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, LIMIT);
    try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries))); } catch { /* без истории путей */ }
}

export function uploadSources(id: string): string[] | null {
    return read()[id]?.paths ?? null;
}
