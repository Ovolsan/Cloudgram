// Небольшое хранилище настроек Cloudgram в localStorage с подпиской для React.
import { useSyncExternalStore } from 'react';

export interface PersistedStore<T> {
    get(): T;
    set(next: T | ((current: T) => T)): void;
    subscribe(listener: () => void): () => void;
    use(): T;
}

export function createStore<T extends object>(key: string, defaults: T, merge?: (saved: Partial<T>) => T): PersistedStore<T> {
    const read = (): T => {
        try {
            const raw = localStorage.getItem(key);
            if (!raw) return structuredClone(defaults);
            const saved = JSON.parse(raw) as Partial<T>;
            return merge ? merge(saved) : { ...structuredClone(defaults), ...saved };
        } catch {
            return structuredClone(defaults);
        }
    };
    let value = read();
    const listeners = new Set<() => void>();
    const emit = () => listeners.forEach(listener => listener());
    window.addEventListener('storage', event => {
        if (event.key !== key) return;
        value = read();
        emit();
    });
    const store: PersistedStore<T> = {
        get: () => value,
        set(next) {
            value = typeof next === 'function' ? (next as (current: T) => T)(value) : next;
            try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* не сохранится — не страшно */ }
            emit();
        },
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        use: () => useSyncExternalStore(store.subscribe, store.get, store.get),
    };
    return store;
}
