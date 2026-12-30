// Упаковка в архив перед загрузкой: состояние для окна передач и значка облака.
import { useSyncExternalStore } from 'react';

export interface PackingJob {
    id: string;
    name: string;
    processed: number;
    total: number;
    current: string;
    state: 'packing' | 'done' | 'failed' | 'cancelled';
    error?: string;
    volumes?: number;
    startedAt: number;
}

let jobs: PackingJob[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());

export const packing = {
    get: () => jobs,
    add(job: PackingJob) { jobs = [job, ...jobs]; emit(); },
    update(id: string, patch: Partial<PackingJob>) {
        jobs = jobs.map(job => (job.id === id ? { ...job, ...patch } : job));
        emit();
    },
    clearFinished() { jobs = jobs.filter(job => job.state === 'packing'); emit(); },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
};

export function usePacking(): PackingJob[] {
    return useSyncExternalStore(packing.subscribe, packing.get, packing.get);
}
