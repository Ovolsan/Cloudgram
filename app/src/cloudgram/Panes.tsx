// Части интерфейса файлового менеджера: адресная строка, вторая панель, панель сведений, строка состояния.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Cloud, Copy, Download, Folder, FolderOpen, Tag } from 'lucide-react';
import type { TelegramFile, TelegramFolder } from '../types';
import { fileQueryKey, refreshFolderFiles } from '../services/fileListRefresh';
import { useFileOperations } from '../hooks/useFileOperations';
import { sanitizeDisplayName } from '../utils/displayName';
import { formatBytes } from '../utils';
import { getCachedThumbnail, loadThumbnail } from '../services/imagePreviewCache';
import { FileTypeIcon } from '../components/shared/FileTypeIcon';
import { fileTypeLabel } from '../components/desktop/dashboard/FileListItem';
import { TagChips } from './TagUi';
import { messageLink } from './links';
import { tr } from './strings';
import i18n from '../i18n';

export function folderName(folderId: number | null, folders: TelegramFolder[]): string {
    if (folderId === null) return tr('savedMessages');
    return sanitizeDisplayName(folders.find(folder => folder.id === folderId)?.name ?? String(folderId));
}

/** Путь к папке: «Cloudgram › Папка». По щелчку на последнем звене — список всех папок для перехода. */
export function Breadcrumb({ folders, folderId, label, onNavigate, onRoot }: { folders: TelegramFolder[]; folderId: number | null; label?: string; onNavigate: (id: number | null) => void; onRoot?: () => void }) {
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!open) return;
        const close = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
        window.addEventListener('pointerdown', close, true);
        return () => window.removeEventListener('pointerdown', close, true);
    }, [open]);
    return (
        <div className="cg-breadcrumb" ref={ref}>
            <button type="button" className="cg-crumb" title={tr('allFolders')} onClick={() => (onRoot ? onRoot() : onNavigate(null))}><Cloud size={14} /> {tr('brand')}</button>
            <ChevronRight size={13} className="cg-crumb-sep" />
            <button type="button" className="cg-crumb current" onClick={() => setOpen(o => !o)} title={label ?? folderName(folderId, folders)}>
                <span className="truncate">{label ?? folderName(folderId, folders)}</span><ChevronDown size={13} />
            </button>
            {open && (
                <div className="cg-dropdown cg-crumb-list">
                    {onRoot && <button type="button" className="cg-menu-row" onClick={() => { onRoot(); setOpen(false); }}><Folder size={14} /> {tr('allFolders')}</button>}
                    <button type="button" className="cg-menu-row" onClick={() => { onNavigate(null); setOpen(false); }}><Cloud size={14} /> {tr('savedMessages')}</button>
                    {folders.map(folder => (
                        <button key={folder.id} type="button" className={`cg-menu-row${folder.id === folderId ? ' on' : ''}`} onClick={() => { onNavigate(folder.id); setOpen(false); }}>
                            <Folder size={14} /> <span className="truncate">{sanitizeDisplayName(folder.name)}</span>
                            <TagChips target={{ kind: 'folder', folderId: folder.id }} max={2} />
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

/** История переходов одной панели: назад, вперёд. */
export function useNavHistory(current: number | null, go: (id: number | null) => void) {
    const [state, setState] = useState<{ back: (number | null)[]; forward: (number | null)[] }>({ back: [], forward: [] });
    const last = useRef(current);
    const internal = useRef(false);
    useEffect(() => {
        if (last.current === current) return;
        const previous = last.current;
        last.current = current;
        if (internal.current) { internal.current = false; return; }
        setState(s => ({ back: [...s.back.slice(-49), previous], forward: [] }));
    }, [current]);
    return {
        canBack: state.back.length > 0,
        canForward: state.forward.length > 0,
        back() {
            const target = state.back[state.back.length - 1];
            if (target === undefined) return;
            internal.current = true;
            setState(s => ({ back: s.back.slice(0, -1), forward: [current, ...s.forward] }));
            go(target);
        },
        forward() {
            const target = state.forward[0];
            if (target === undefined) return;
            internal.current = true;
            setState(s => ({ back: [...s.back, current], forward: s.forward.slice(1) }));
            go(target);
        },
    };
}

const PANE_KEY = 'cg-second-pane-folder-v1';

/** Вторая файловая панель: своя папка, свой список и выделение. */
export function useSecondPane(ownerId: string | null, enabled: boolean, queueBulkDownload: (files: TelegramFile[], folderId: number | null) => void) {
    const queryClient = useQueryClient();
    const [folderId, setFolderIdState] = useState<number | null>(() => {
        try { const saved = JSON.parse(localStorage.getItem(PANE_KEY) || 'null'); return typeof saved === 'number' ? saved : null; } catch { return null; }
    });
    const [selectedIds, setSelectedIds] = useState<number[]>([]);
    const setFolderId = (id: number | null) => {
        setFolderIdState(id);
        setSelectedIds([]);
        try { localStorage.setItem(PANE_KEY, JSON.stringify(id)); } catch { /* не запомнится */ }
    };
    useEffect(() => { setSelectedIds([]); }, [ownerId]);
    const queryKey = fileQueryKey(ownerId, folderId);
    const { data: files = [], isLoading, error } = useQuery({
        queryKey,
        queryFn: ({ signal }) => {
            if (!ownerId) throw new Error('ACCOUNT_REQUIRED');
            return refreshFolderFiles({
                ownerId,
                folderId,
                requestId: `pane-${crypto.randomUUID()}`,
                signal,
                isCurrent: () => !signal.aborted,
                cachedFiles: queryClient.getQueryData<TelegramFile[]>(queryKey),
                onFiles: next => queryClient.setQueryData(queryKey, next),
                onProgress: () => undefined,
            });
        },
        enabled: enabled && Boolean(ownerId),
        staleTime: 5 * 60_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    });
    const ops = useFileOperations(folderId, selectedIds, setSelectedIds, files, queueBulkDownload, ownerId);
    const history = useNavHistory(folderId, setFolderId);
    const lastClicked = useRef(-1);
    const click = (event: React.MouseEvent, file: TelegramFile, ordered: TelegramFile[]) => {
        event.stopPropagation();
        const index = ordered.findIndex(candidate => candidate.id === file.id);
        if (event.shiftKey && lastClicked.current >= 0) {
            const [a, b] = [Math.min(lastClicked.current, index), Math.max(lastClicked.current, index)];
            setSelectedIds(ordered.slice(a, b + 1).map(f => f.id));
        } else if (event.ctrlKey || event.metaKey) {
            lastClicked.current = index;
            setSelectedIds(ids => (ids.includes(file.id) ? ids.filter(id => id !== file.id) : [...ids, file.id]));
        } else {
            lastClicked.current = index;
            setSelectedIds([file.id]);
        }
    };
    return { folderId, setFolderId, files, isLoading, error: error as Error | null, selectedIds, setSelectedIds, ops, history, click };
}
export type SecondPane = ReturnType<typeof useSecondPane>;

function Thumb({ file, folderId }: { file: TelegramFile; folderId: number | null }) {
    const [src, setSrc] = useState<string | null>(() => getCachedThumbnail(file.id, folderId));
    const image = /\.(jpe?g|png|gif|webp|bmp|mp4|mkv|webm|mov|m4v)$/i.test(file.name) && !file.is_multipart
        && (file.encryption_state ?? 'plain') === 'plain';
    useEffect(() => {
        if (!image) { setSrc(null); return; }
        let cancelled = false;
        const cached = getCachedThumbnail(file.id, folderId);
        if (cached) { setSrc(cached); return; }
        void loadThumbnail(file.id, folderId).then(result => { if (!cancelled) setSrc(result); }).catch(() => undefined);
        return () => { cancelled = true; };
    }, [file.id, folderId, image]);
    if (src) return <img src={src} alt="" className="cg-info-thumb" />;
    return <div className="cg-info-icon">{file.type === 'folder' ? <Folder size={48} /> : <FileTypeIcon filename={file.name} className="h-12 w-12" />}</div>;
}

/** Панель сведений: выбранный файл, его теги и ссылка; при нескольких — их число и общий размер. */
export function InfoPanel({ files, selected, folderId, folderLabel, folders, onOpen, onDownload, onTags, onCopyLink }: {
    folderLabel?: string;
    files: TelegramFile[];
    selected: TelegramFile[];
    folderId: number | null;
    folders: TelegramFolder[];
    onOpen: (file: TelegramFile) => void;
    onDownload: (files: TelegramFile[]) => void;
    onTags: (files: TelegramFile[]) => void;
    onCopyLink: (files: TelegramFile[]) => void;
}) {
    const total = useMemo(() => selected.reduce((sum, f) => sum + (f.size || 0), 0), [selected]);
    const folderTotal = useMemo(() => files.reduce((sum, f) => sum + (f.size || 0), 0), [files]);
    const one = selected.length === 1 ? selected[0] : null;
    const source = (file: TelegramFile) => (file.folder_id === undefined ? folderId : file.folder_id);
    let body: ReactNode;
    if (one) {
        const link = messageLink(source(one), one.id, folders);
        body = (
            <>
                <Thumb file={one} folderId={source(one)} />
                <div className="cg-info-name" title={one.name}><bdi dir="auto">{sanitizeDisplayName(one.name)}</bdi></div>
                <dl className="cg-info-list">
                    <dt>{tr('type')}</dt><dd>{fileTypeLabel(one).toUpperCase() || '—'}</dd>
                    <dt>{tr('size')}</dt><dd>{one.type === 'folder' ? '—' : formatBytes(one.size || 0)}</dd>
                    <dt>{tr('date')}</dt><dd>{one.created_at ? new Date(one.created_at).toLocaleString(i18n.language) : '—'}</dd>
                    <dt>{tr('folder')}</dt><dd>{folderName(source(one), folders)}</dd>
                    <dt>{tr('tags')}</dt><dd><TagChips target={{ kind: 'file', folderId: source(one), messageId: one.id, name: one.name, size: one.size }} max={20} /></dd>
                    {link && <><dt>Telegram</dt><dd className="cg-info-link" title={link}>{link}</dd></>}
                </dl>
                <div className="cg-info-actions">
                    <button type="button" className="cg-btn" onClick={() => onOpen(one)}><FolderOpen size={14} /> {tr('open')}</button>
                    <button type="button" className="cg-btn" onClick={() => onDownload([one])}><Download size={14} /> {tr('download')}</button>
                    <button type="button" className="cg-btn" onClick={() => onTags([one])}><Tag size={14} /> {tr('tags')}</button>
                    <button type="button" className="cg-btn" disabled={!link} onClick={() => onCopyLink([one])}><Copy size={14} /> {tr('link')}</button>
                </div>
            </>
        );
    } else if (selected.length > 1) {
        body = (
            <>
                <div className="cg-info-icon"><Folder size={48} /></div>
                <div className="cg-info-name">{tr('selected', { count: selected.length, size: formatBytes(total) })}</div>
                <div className="cg-info-actions">
                    <button type="button" className="cg-btn" onClick={() => onDownload(selected)}><Download size={14} /> {tr('download')}</button>
                    <button type="button" className="cg-btn" onClick={() => onTags(selected)}><Tag size={14} /> {tr('tags')}</button>
                    <button type="button" className="cg-btn" disabled={folderId === null} onClick={() => onCopyLink(selected)}><Copy size={14} /> {tr('link')}</button>
                </div>
            </>
        );
    } else {
        body = (
            <>
                <div className="cg-info-icon"><Folder size={48} /></div>
                <div className="cg-info-name">{folderLabel ?? folderName(folderId, folders)}</div>
                <div className="cg-muted">{tr('items', { count: files.length })} · {formatBytes(folderTotal)}</div>
                <dl className="cg-info-list">
                    {folderId !== null && !folderLabel && <><dt>{tr('tags')}</dt><dd><TagChips target={{ kind: 'folder', folderId }} max={20} /></dd></>}
                </dl>
            </>
        );
    }
    return <div className="cg-info">{body}</div>;
}

export function StatusBar({ files, selected, folderName: name, extra }: { files: TelegramFile[]; selected: TelegramFile[]; folderName: string; extra?: ReactNode }) {
    const size = selected.reduce((sum, f) => sum + (f.size || 0), 0);
    return (
        <div className="cg-statusbar">
            <span className="truncate">{name}</span>
            <span>{tr('items', { count: files.length })}</span>
            {selected.length > 0 && <span>{tr('selected', { count: selected.length, size: formatBytes(size) })}</span>}
            <span className="ms-auto flex items-center gap-3">{extra}</span>
        </div>
    );
}
