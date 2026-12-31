import { sanitizeDisplayName } from '../../utils/displayName';
import { clearImageMemoryCaches } from '../../services/imagePreviewCache';
import { renameKind, sourceFolder } from '../../services/fileIdentity';
import { lazy, useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import { ORGANIZE_FILES_EVENT } from '../../services/workspace';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import {
    closestCenter,
    type CollisionDetection,
    DndContext,
    DragEndEvent,
    DragOverlay,
    DragStartEvent,
    KeyboardSensor,
    MouseSensor,
    TouchSensor,
    pointerWithin,
    useSensor,
    useSensors,
} from '@dnd-kit/core';
import { arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';

import { TelegramFile, BandwidthStats, type SmartView, type StorageInsightResult, type DriveGuideAccountProgress, type DriveGuideFileRef } from '../../types';
import type { DriveGuideRecovery } from '../../services/driveGuide';
import type { WorkspaceHubTab } from '../workspace/WorkspaceHub';
import { formatBytes, isMediaFile, isPdfFile, isArchiveFile, isImageFile, copyToClipboard } from '../../utils';

// Components
import { Sidebar } from './dashboard/Sidebar';
import { TopBar } from './dashboard/TopBar';
import { SavedMessagesTabs } from './dashboard/SavedMessagesTabs';
import { FileExplorer, type SortDirection, type SortField } from './dashboard/FileExplorer';
import { ExternalDropBlocker } from './dashboard/ExternalDropBlocker';
import type { SettingsTab } from './dashboard/SettingsModal';
import { LazyFeatureBoundary } from '../shared/LazyFeatureBoundary';
import { SyncDashboard } from './sync/SyncDashboard';
import { Files, ArrowLeft, ArrowRight, ArrowUp, RefreshCw, Upload, FolderUp, Globe, FolderPlus, Download, ClipboardCopy, Columns2, FolderInput, Pencil, Trash2, Link2, Tag, Share2, List, LayoutGrid, PanelRight, Library, ArrowDownUp, Settings, SunMoon, Keyboard, HelpCircle, LayoutDashboard, CheckSquare, HardDriveDownload } from 'lucide-react';
import { layout, layoutEditing, type PanelSide } from '../../cloudgram/prefs';
import { ToolZoneBar, LayoutEditPalette, type ToolDef } from '../../cloudgram/ToolZones';
import { Breadcrumb, folderName, InfoPanel, StatusBar, useNavHistory, useSecondPane } from '../../cloudgram/Panes';
import { TagDialog, TagFilter } from '../../cloudgram/TagUi';
import { rememberTagged, setTagOwner, taggedItems, tagsMatching, tagsOf, useTags, type TagTarget } from '../../cloudgram/tags';
import { copyMessageLinks } from '../../cloudgram/links';
import { tr } from '../../cloudgram/strings';
import { TitleTabs, type PaneLocation } from '../../cloudgram/Tabs';
import { CloudButton } from '../../cloudgram/CloudButton';
import { usePacking } from '../../cloudgram/packing';
import { useTheme } from '../../context/ThemeContext';
import { userFacingError } from '../../services/userFacingError';

// Hooks
import { useTelegramConnection } from '../../hooks/useTelegramConnection';
import { useFileOperations } from '../../hooks/useFileOperations';
import { useFileUpload } from '../../hooks/useFileUpload';
import { TelegramCooldownBanner } from '../shared/TelegramCooldownBanner';
import { useFileDownload } from '../../hooks/useFileDownload';
import { useFileSharing } from '../../hooks/useFileSharing';
import { useKeyboardShortcuts } from '../../hooks/useKeyboardShortcuts';
import { useGlobalFileSearch } from '../../hooks/useGlobalFileSearch';
import { useSettings } from '../../context/SettingsContext';
import { useActionScope } from '../../hooks/useActionScope';
import { useSupporter } from '../../context/SupporterContext';
import { DEFAULT_SEARCH_FILTERS, filterAndRankFiles, type FileSearchFilters } from '../../services/fileSearch';
import { driveGuideProgressFor, newDriveGuideProgress, sameDriveGuideFile } from '../../services/driveGuide';
import { markDesktopFrontendReady, markDesktopFrontendUnready, type DesktopNavigationRequest } from '../../services/desktopLifecycle';
import { fileQueryKey, invalidateFolderFileQueries, refreshFolderFiles, updateFileQueryData } from '../../services/fileListRefresh';
import { getAdjacentPreview, previewFileKey, samePreviewFile as sameFile } from '../../services/previewNavigation';
import i18n from '../../i18n';

const LazyTransferCenter = lazy(() => import('./dashboard/TransferCenter').then(module => ({ default: module.TransferCenter })));
const LazySavedLinks = lazy(() => import('./dashboard/SavedLinks'));
const LazyBulkShareResults = lazy(() => import('./dashboard/BulkShareResults').then(module => ({ default: module.BulkShareResults })));
const LazyRenameFolderModal = lazy(() => import('./dashboard/RenameFolderModal').then(module => ({ default: module.RenameFolderModal })));
const LazyShareDialog = lazy(() => import('./dashboard/ShareDialog').then(module => ({ default: module.ShareDialog })));
const RemoteUploadModal = lazy(() => import('./dashboard/RemoteUploadModal').then(module => ({ default: module.RemoteUploadModal })));
const LazyPreviewModal = lazy(() => import('./dashboard/PreviewModal').then((module) => ({ default: module.PreviewModal })));
const LazyMediaPlayer = lazy(() => import('./dashboard/MediaPlayer').then((module) => ({ default: module.MediaPlayer })));
const LazyPdfViewer = lazy(() => import('./dashboard/PdfViewer').then((module) => ({ default: module.PdfViewer })));
const LazyArchiveViewerModal = lazy(() => import('./dashboard/ArchiveViewerModal').then((module) => ({ default: module.ArchiveViewerModal })));
const LazySettingsModal = lazy(() => import('./dashboard/SettingsModal').then((module) => ({ default: module.SettingsModal })));
const LazyHelpCenterDialog = lazy(() => import('./dashboard/HelpCenterDialog').then((module) => ({ default: module.HelpCenterDialog })));
const LazyWorkspaceHub = lazy(() => import('../workspace/WorkspaceHub').then(module => ({ default: module.WorkspaceHub })));
const LazyMoveToFolderModal = lazy(() => import('./dashboard/MoveToFolderModal').then(module => ({ default: module.MoveToFolderModal })));
const LazyRenameFileModal = lazy(() => import('./dashboard/RenameFileModal').then(module => ({ default: module.RenameFileModal })));
const LazyKeyboardShortcutsDialog = lazy(() => import('./dashboard/KeyboardShortcutsDialog').then(module => ({ default: module.KeyboardShortcutsDialog })));
const LazyDriveConceptTour = lazy(() => import('./dashboard/DriveConceptTour').then(module => ({ default: module.DriveConceptTour })));
const LazyFirstFileGuide = lazy(() => import('./dashboard/FirstFileGuide').then(module => ({ default: module.FirstFileGuide })));

export function Dashboard({ onLogout }: { onLogout: () => void }) {
    const queryClient = useQueryClient();
    const { t } = useTranslation();
    const [workspaceKeys, setWorkspaceKeys] = useState<string[] | null>(null);
    const [workspaceInitialTab, setWorkspaceInitialTab] = useState<WorkspaceHubTab>('library');
    const [workspaceInitialQuery, setWorkspaceInitialQuery] = useState('');
    useEffect(() => {
        const organize = (event: Event) => {
            setWorkspaceInitialTab('library');
            setWorkspaceInitialQuery('');
            setWorkspaceKeys((event as CustomEvent<{ keys: string[] }>).detail.keys);
        };
        window.addEventListener(ORGANIZE_FILES_EVENT, organize);
        return () => window.removeEventListener(ORGANIZE_FILES_EVENT, organize);
    }, []);


    const {
        store, folders, groups, activeFolderId, setActiveFolderId, isSyncing, isConnected,
        handleLogout, handleSyncFolders, handleCreateFolder, handleFolderDelete,
        handleFolderRename, handleFolderToggleVisibility, handleExportFolderInvite,
        handleCreateGroup, handleDeleteGroup, handleUpdateGroup, handleAssignFolderToGroup,
        handleReorderFolders, handleUpdateGroupOrder,
        accountId,
    } = useTelegramConnection(onLogout);


    useEffect(() => {
        let closed = false;
        let stop: (() => void) | undefined;
        void listen<{ ownerId: string; folderId: number | null }>('file-inventory-changed', ({ payload }) => {
            if (closed || payload.ownerId !== accountId) return;
            clearImageMemoryCaches();
            void queryClient.invalidateQueries({ queryKey: fileQueryKey(payload.ownerId, payload.folderId), exact: true });
        }).then(unlisten => { if (closed) unlisten(); else stop = unlisten; });
        return () => { closed = true; stop?.(); };
    }, [accountId, queryClient]);

    const { settings, updateSetting, updateSettings, isLoaded: settingsLoaded } = useSettings();
    const driveGuideByAccountRef = useRef(settings.driveGuideByAccount);
    driveGuideByAccountRef.current = settings.driveGuideByAccount;
    const accountIdRef = useRef(accountId);
    accountIdRef.current = accountId;
    const updateDriveGuide = useCallback((ownerId: string, update: (progress: DriveGuideAccountProgress) => DriveGuideAccountProgress) => {
        if (accountIdRef.current !== ownerId) return;
        const previous = driveGuideByAccountRef.current ?? {};
        const progress = previous[ownerId] ?? newDriveGuideProgress();
        const next = { ...previous, [ownerId]: update(progress) };
        driveGuideByAccountRef.current = next;
        updateSetting('driveGuideByAccount', next);
    }, [updateSetting]);
    const guideProgress = accountId ? driveGuideProgressFor(settings, accountId) : undefined;
    const showFirstFileGuide = Boolean(guideProgress && !guideProgress.dismissed);
    const captureMutationScope = useActionScope(accountId);
    const { status: supporterStatus } = useSupporter();

    useEffect(() => {
        if (sessionStorage.getItem('telegram-drive-recovered-session') !== 'true') return;
        sessionStorage.removeItem('telegram-drive-recovered-session');
        const timer = window.setTimeout(() => {
            toast.success('We recovered your session — transfers are still queued.');
        }, 500);
        return () => window.clearTimeout(timer);
    }, []);
    const lay = layout.use();
    const [narrow, setNarrow] = useState(() => window.innerWidth < 900);
    useEffect(() => {
        const onResize = () => setNarrow(window.innerWidth < 900);
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);
    const secondPaneOn = lay.secondPane !== 'off' && !narrow;
    const [activePane, setActivePane] = useState<'a' | 'b'>('a');
    const [paneRoot, setPaneRoot] = useState(false);
    const viewMode = settings.viewMode;
    const setViewMode = (mode: 'grid' | 'list') => updateSetting('viewMode', mode);

    const [previewFile, setPreviewFile] = useState<TelegramFile | null>(null);
    const [selectedIds, setSelectedIds] = useState<number[]>([]);
    const [moveRequest, setMoveRequest] = useState<{ ownerId: string; files: TelegramFile[] } | null>(null);
    const showMoveModal = moveRequest?.ownerId === accountId;
    const [showSettings, setShowSettings] = useState(false);
    const settingsModuleRequested = useRef(false);
    if (showSettings) settingsModuleRequested.current = true;
    const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>('general');
    const [focusSupporter, setFocusSupporter] = useState(false);
    const [transferCenterOpenRequest, setTransferCenterOpenRequest] = useState(0);
    const [transfersOpen, setTransfersOpen] = useState(false);
    const packingJobs = usePacking();
    const [crossFocus, setCrossFocus] = useState<string | null>(null);
    useEffect(() => { if (transferCenterOpenRequest > 0) setTransfersOpen(true); }, [transferCenterOpenRequest]);
    useEffect(() => {
        if (!transfersOpen) return;
        const onDown = (event: PointerEvent) => {
            const target = event.target as HTMLElement | null;
            if (target?.closest('.cg-transfers-pop, .cg-cloud-btn, [role="dialog"], [data-sonner-toaster]')) return;
            setTransfersOpen(false);
        };
        window.addEventListener('pointerdown', onDown, true);
        return () => window.removeEventListener('pointerdown', onDown, true);
    }, [transfersOpen]);
    const [showShortcuts, setShowShortcuts] = useState(false);
    const [showHelp, setShowHelp] = useState(false);
    const [pendingGuideAction, setPendingGuideAction] = useState<{ ownerId: string; file: DriveGuideFileRef; action: 'open' } | null>(null);
    const [guideActionBusy, setGuideActionBusy] = useState(false);
    const [createFolderRequest, setCreateFolderRequest] = useState(0);
    const [activeSmartView, setActiveSmartView] = useState<SmartView | null>('recents');
    const [linksOwner, setLinksOwner] = useState<string | null>(null);
    const savedMessages = !!accountId && activeFolderId === null && activeSmartView === null;
    const viewingLinks = savedMessages && linksOwner === accountId;
    const [linkToolbar, setLinkToolbar] = useState<HTMLDivElement | null>(null);
    const [linkView, setLinkView] = useState<'list' | 'grid'>('list');
    const [insightSummary, setInsightSummary] = useState<{ scope: string; count: number; complete: boolean } | null>(null);
    const [searchTerm, setSearchTerm] = useState("");
    const [tagFilter, setTagFilter] = useState<string[]>([]);
    const [rootView, setRootView] = useState(false);
    const tagState = useTags();
    const matchedTags = useMemo(() => tagsMatching(searchTerm, tagState), [searchTerm, tagState]);
    const tagCross = tagFilter.length > 0 || matchedTags.length > 0;
    const [searchFilters, setSearchFilters] = useState<FileSearchFilters>(DEFAULT_SEARCH_FILTERS);
    const search = useGlobalFileSearch(searchTerm, searchFilters, accountId);
    const searchResults = search.results;
    const updateSearchResult = search.updateResult;
    const [folderSyncProgress, setFolderSyncProgress] = useState({ active: false, count: 0 });
    const fileLoadSequenceRef = useRef(0);
    const fileLoadScope = JSON.stringify([accountId, activeSmartView, activeFolderId]);
    const fileLoadScopeRef = useRef({ key: fileLoadScope, generation: 0 });
    if (fileLoadScopeRef.current.key !== fileLoadScope) {
        fileLoadScopeRef.current = { key: fileLoadScope, generation: fileLoadScopeRef.current.generation + 1 };
    }
    useEffect(() => {
        setFolderSyncProgress({ active: false, count: 0 });
        return () => { fileLoadSequenceRef.current++; };
    }, [fileLoadScope]);
    useEffect(() => {
        if (!accountId || activeSmartView || viewingLinks) return;
        let disposed = false;
        const touch = () => {
            void invoke<boolean>('cmd_touch_file_inventory', { ownerId: accountId, folderId: activeFolderId }).then(present => {
                if (!present && !disposed) void invalidateFolderFileQueries(queryClient, activeFolderId, accountId);
            }).catch(() => {});
        };
        touch();
        const timer = window.setInterval(touch, 60_000);
        return () => { disposed = true; window.clearInterval(timer); };
    }, [accountId, activeFolderId, activeSmartView, queryClient, viewingLinks]);
    useEffect(() => {
        let disposed = false;
        let revision = 0;
        const refreshAccess = () => {
            if (disposed) return;
            const request = ++revision;
            clearImageMemoryCaches();
            fileLoadScopeRef.current.generation++;
            fileLoadSequenceRef.current++;
            const keepPlain = (file: TelegramFile | null) => file?.encryption_state === 'encrypted_unlocked' ? null : file;
            setPreviewFile(keepPlain);
            setPlayingFile(keepPlain);
            setPdfFile(keepPlain);
            setArchiveViewFile(keepPlain);
            setPreviewContextFiles(files => files.some(file => !keepPlain(file)) ? [] : files);
            setInternalDrag(null);
            setRenameRequest(request => request && renameKind(request.file) === 'alias' ? null : request);
            setMoveRequest(null);
            setFolderSyncProgress({ active: false, count: 0 });
            void queryClient.cancelQueries({ queryKey: ['files'] }).then(() => {
                if (disposed || revision !== request) return;
                queryClient.setQueriesData<TelegramFile[]>({ queryKey: ['files'] }, files =>
                    files?.filter(file => file.encryption_state !== 'encrypted_unlocked'));
                void queryClient.invalidateQueries({ queryKey: ['files'] });
            });
        };
        // Import can replace an already unlocked vault. The boolean alone cannot detect that.
        const listeners = ['vault-locked', 'vault-unlocked'].map(event => listen(event, refreshAccess));
        return () => {
            disposed = true;
            listeners.forEach(listener => void listener.then(stop => stop()));
        };
    }, [accountId, queryClient]);
    const [cardScale, setCardScale] = useState(1.0);
    const sortField: SortField = settings.fileSortField;
    const sortDirection: SortDirection = settings.fileSortDirection;
    const [internalDrag, setInternalDrag] = useState<{ ownerId: string; fileIds: number[]; files: TelegramFile[]; label: string; isCurrent: () => boolean } | null>(null);
    const dragSensors = useSensors(
        // Мышь — сразу после сдвига; палец и стилус — после короткого удержания,
        // иначе касание прокручивает список и перенос обрывается.
        useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
        useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 10 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
    );

    const handleSortChange = (field: SortField) => {
        if (field === sortField) {
            updateSettings({
                fileSortField: field,
                fileSortDirection: sortDirection === 'asc' ? 'desc' : 'asc',
            });
            return;
        }
        updateSettings({ fileSortField: field, fileSortDirection: 'asc' });
    };
    const [showRemoteUpload, setShowRemoteUpload] = useState(false);
    const [playingFile, setPlayingFile] = useState<TelegramFile | null>(null);
    const [localPreview, setLocalPreview] = useState<{ key: string; path: string } | null>(null);
    const [pdfFile, setPdfFile] = useState<TelegramFile | null>(null);
    const [archiveViewFile, setArchiveViewFile] = useState<TelegramFile | null>(null);
    const {
        shareFile, shareOwnerId, setShareFile, bulkShareLinks, bulkShareLoading, bulkShareCopied,
        setBulkShareLinks, createBulkShares, handleCopyBulkLink, handleNativeShareBulkLink,
    } = useFileSharing(accountId, activeFolderId);
    const [previewContextFiles, setPreviewContextFiles] = useState<TelegramFile[]>([]);
    const [previewContextIndex, setPreviewContextIndex] = useState(-1);
    const [renameFolder, setRenameFolder] = useState<{ id: number; name: string } | null>(null);
    const [renameRequest, setRenameRequest] = useState<{ ownerId: string; file: TelegramFile } | null>(null);
    const renameFileTarget = renameRequest?.ownerId === accountId ? renameRequest.file : null;
    const moveFileTarget = showMoveModal && moveRequest?.files.length === 1 ? moveRequest.files[0] : null;
    useEffect(() => { setSelectedIds([]); setMoveRequest(null); setRenameRequest(null); setInternalDrag(null); }, [accountId]);

    useEffect(() => {
        let cancelled = false;
        let unlisten: (() => void) | undefined;
        let unlistenBackgroundHint: (() => void) | undefined;
        const initializeBridge = async () => {
            const [disposeNavigation, disposeBackgroundHint] = await Promise.all([
                listen<DesktopNavigationRequest>('desktop-navigation-request', ({ payload }) => {
                    if (payload.target === 'transfers') {
                        setTransferCenterOpenRequest(value => value + 1);
                    } else if (payload.target === 'settings') {
                        setSettingsInitialTab('general');
                        setShowSettings(true);
                    }
                }),
                listen('desktop-background-hint', () => {
                    toast.info(t('settings.desktop_background_hint'));
                }),
            ]);
            if (cancelled) {
                disposeNavigation();
                disposeBackgroundHint();
                return;
            }
            unlisten = disposeNavigation;
            unlistenBackgroundHint = disposeBackgroundHint;
            await markDesktopFrontendReady();
        };
        void initializeBridge().catch(() => {
            // Browser previews do not expose the desktop event or command bridge.
        });
        return () => {
            cancelled = true;
            unlisten?.();
            unlistenBackgroundHint?.();
            void markDesktopFrontendUnready().catch(() => {});
        };
    }, [t]);

    useEffect(() => {
        const openSettings = (event: Event) => {
            const tab = (event as CustomEvent<{ tab?: SettingsTab }>).detail?.tab ?? 'general';
            setSettingsInitialTab(tab);
            setShowSettings(true);
        };
        window.addEventListener('telegram-drive-open-settings', openSettings);
        return () => window.removeEventListener('telegram-drive-open-settings', openSettings);
    }, []);

    const { data: allFiles = [], isLoading, error } = useQuery({
        queryKey: fileQueryKey(accountId, activeFolderId, activeSmartView ?? 'folder'),
        queryFn: async ({ signal }) => {
            if (!accountId) throw new Error('ACCOUNT_REQUIRED');
            const requestSequence = ++fileLoadSequenceRef.current;
            const generation = fileLoadScopeRef.current.generation;
            const isCurrent = () => !signal.aborted
                && fileLoadScopeRef.current.generation === generation
                && fileLoadSequenceRef.current === requestSequence;
            const check = () => { if (!isCurrent()) throw new DOMException('File refresh was cancelled', 'AbortError'); };
            if (activeSmartView) {
                let localFiles: TelegramFile[];
                if (activeSmartView === 'offline') {
                    localFiles = await invoke<TelegramFile[]>('cmd_get_offline_files', { ownerId: accountId, limit: 250 });
                } else if (activeSmartView === 'large' || activeSmartView === 'old' || activeSmartView === 'duplicates') {
                    const insight = await invoke<StorageInsightResult>('cmd_get_storage_insight', {
                        view: activeSmartView,
                        ownerId: accountId,
                        largeThresholdBytes: 100 * 1024 * 1024,
                        oldFileDays: 365,
                    });
                    check();
                    setInsightSummary({ scope: fileLoadScope, count: insight.scanned_count, complete: insight.complete });
                    localFiles = insight.files;
                } else {
                    localFiles = await invoke<TelegramFile[]>('cmd_get_file_activity', { ownerId: accountId, view: activeSmartView, limit: 250 });
                }
                check();
                return localFiles.map((file) => ({ ...file, sizeStr: formatBytes(file.size), type: 'file' as const }));
            }
            const queryKey = fileQueryKey(accountId, activeFolderId);
            return refreshFolderFiles({
                ownerId: accountId,
                folderId: activeFolderId,
                requestId: `desktop-${crypto.randomUUID()}`,
                signal,
                isCurrent,
                cachedFiles: queryClient.getQueryData<TelegramFile[]>(queryKey),
                onFiles: files => queryClient.setQueryData(queryKey, files),
                onProgress: setFolderSyncProgress,
            });
        },
        enabled: !!store && !!accountId && !viewingLinks,
        staleTime: 5 * 60_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    });

    const filteringFiles = searchTerm.trim().length > 0 || searchFilters.type !== 'all' || searchFilters.size !== 'any' || searchFilters.date !== 'any';
    const displayedFiles = useMemo(() => {
        if (searchFilters.scope === 'all') return searchResults;
        return filterAndRankFiles(allFiles, searchTerm, searchFilters);
    }, [allFiles, searchResults, searchTerm, searchFilters]);
    const isCrossFolderView = activeSmartView !== null
        || searchFilters.scope === 'all'
        || tagCross
        || rootView;
    useEffect(() => { if (isCrossFolderView) setSelectedIds([]); }, [isCrossFolderView]);

    const handleManualSync = useCallback(async () => {
        await handleSyncFolders();
        if (activeSmartView === null) {
            await queryClient.invalidateQueries({
                queryKey: fileQueryKey(accountId, activeFolderId),
                exact: true,
            });
        }
    }, [accountId, activeFolderId, activeSmartView, handleSyncFolders, queryClient]);

    const { data: bandwidth, isError: accountingUnavailable } = useQuery({
        queryKey: ['bandwidth'],
        queryFn: () => invoke<BandwidthStats>('cmd_get_bandwidth'),
        retry: false,
        refetchInterval: 5000,
        enabled: !!store
    });


    const { uploadQueue, handleManualUpload, handleFolderUpload, handleDropUpload, handleUrlUpload, clearFinished: clearUploads, cancelAll: cancelUploads, pauseAll: pauseUploads, resumeAll: resumeUploads, cancelItem: cancelUploadItem, retryItem: retryUploadItem, retryFailed: retryFailedUploads, retryingFailed: retryingFailedUploads } = useFileUpload(activeFolderId, store, undefined, undefined, accountId ?? undefined);
    const { downloadQueue, queueDownload, queueBulkDownload, clearFinished: clearDownloads, cancelAll: cancelDownloads, pauseAll: pauseDownloads, resumeAll: resumeDownloads, cancelItem: cancelDownloadItem, retryItem: retryDownloadItem } = useFileDownload(store, undefined, undefined, accountId ?? undefined);

    // Keep the user's sort and expanded state across empty queues. Native
    // navigation can also request the panel before any transfers arrive.
    const transferCenterRequested = useRef(false);
    if (transfersOpen) transferCenterRequested.current = true;

    useEffect(() => {
        if (!settingsLoaded || !accountId || driveGuideProgressFor(settings, accountId)) return;
        // Before 4.3, driveTourSeen recorded a completed onboarding tour.
        // Preserve those returning profiles without introducing a blocking guide.
        updateDriveGuide(accountId, progress => settings.driveTourSeen ? { ...progress, dismissed: true } : progress);
    }, [settingsLoaded, accountId, settings.driveTourSeen, settings.driveGuideByAccount, updateDriveGuide]);

    useEffect(() => {
        if (!accountId || !guideProgress || guideProgress.uploadedFile) return;
        const upload = uploadQueue
            .filter(item => item.ownerId === accountId && item.status === 'success' && item.origin !== 'folder_sync'
                && Number.isSafeInteger(item.messageId) && (item.messageId ?? 0) > 0 && (item.createdAt ?? 0) >= guideProgress.startedAt)
            .sort((left, right) => (right.createdAt ?? 0) - (left.createdAt ?? 0))[0];
        if (!upload || upload.messageId === undefined) return;
        const file = { folderId: upload.folderId ?? null, messageId: upload.messageId };
        updateDriveGuide(accountId, progress => progress.uploadedFile ? progress : { ...progress, uploadedFile: file });
    }, [accountId, guideProgress?.startedAt, guideProgress?.uploadedFile?.messageId, uploadQueue, updateDriveGuide]);

    useEffect(() => {
        if (!accountId || !guideProgress?.uploadedFile || guideProgress.downloaded) return;
        const downloaded = downloadQueue.some(item => item.ownerId === accountId && item.status === 'success'
            && (item.createdAt ?? 0) >= guideProgress.startedAt
            && sameDriveGuideFile(guideProgress.uploadedFile, { folderId: item.folderId ?? null, messageId: item.messageId }));
        if (downloaded) updateDriveGuide(accountId, progress => progress.downloaded ? progress : { ...progress, downloaded: true });
    }, [accountId, guideProgress?.startedAt, guideProgress?.uploadedFile?.messageId, guideProgress?.downloaded, downloadQueue, updateDriveGuide]);

    useEffect(() => {
        if (!accountId || !guideProgress?.uploadedFile || !guideProgress.downloaded || guideProgress.opened) return;
        const openedFile = previewFile ?? playingFile ?? pdfFile ?? archiveViewFile;
        if (!openedFile) return;
        const opened = { folderId: sourceFolder(openedFile, activeFolderId), messageId: openedFile.id };
        if (sameDriveGuideFile(guideProgress.uploadedFile, opened)) {
            updateDriveGuide(accountId, progress => progress.opened ? progress : { ...progress, opened: true });
            if (guideActionBusy) setGuideActionBusy(false);
        }
    }, [accountId, activeFolderId, guideProgress?.uploadedFile?.messageId, guideProgress?.downloaded, guideProgress?.opened,
        previewFile, playingFile, pdfFile, archiveViewFile, guideActionBusy, updateDriveGuide]);

    const {
        handleDelete, handleBulkDelete, handleBulkDownload,
        handleMoveFiles, handleRenameFile: renameOwnedFile, handleDownloadFolder

    } = useFileOperations(activeFolderId, selectedIds, setSelectedIds, displayedFiles, queueBulkDownload, accountId);

    const handleBulkShare = useCallback(() => createBulkShares(
        displayedFiles.filter(file => selectedIds.includes(file.id) && file.type !== 'folder'),
        () => setSelectedIds([]),
    ), [createBulkShares, displayedFiles, selectedIds]);

    const handleSelectAll = useCallback(() => {
        if (isCrossFolderView) {
            toast.info('Open a folder to select multiple files safely.');
            return;
        }
        setSelectedIds(displayedFiles.map(f => f.id));
    }, [displayedFiles, isCrossFolderView]);

    const handleKeyboardDelete = useCallback(() => {
        if (selectedIds.length > 0) {
            handleBulkDelete();
        }
    }, [selectedIds, handleBulkDelete]);

    const handleEscape = useCallback(() => {
        lastClickedIndexRef.current = -1;
        setSelectedIds([]);
        setSearchTerm("");
        setPreviewFile(null);
        setPlayingFile(null);
        setPdfFile(null);
        setArchiveViewFile(null);
    }, []);

    const handleFocusSearch = useCallback(() => {
        const searchInput = document.querySelector('input[data-file-search]') as HTMLInputElement;
        if (searchInput) {
            searchInput.focus();
            searchInput.select();
        }
    }, []);

    const handleEnter = useCallback(() => {
        if (selectedIds.length === 1) {
            const selected = displayedFiles.find(f => f.id === selectedIds[0]);
            if (selected) {
                if (selected.type === 'folder') {
                    setActiveFolderId(selected.id);
                } else {
                    handlePreview(selected, displayedFiles);
                }
            }
        }
    }, [selectedIds, displayedFiles, setActiveFolderId]);


    useLayoutEffect(() => {
        lastClickedIndexRef.current = -1;
        setLinksOwner(null);
        setSelectedIds([]);
        setMoveRequest(null);
        setSearchTerm("");
        setPreviewFile(null);
        setPlayingFile(null);
        setPdfFile(null);
        setPreviewContextFiles([]);
        setPreviewContextIndex(-1);
        setArchiveViewFile(null);
    }, [accountId, activeFolderId, activeSmartView]);


    const lastClickedIndexRef = useRef<number>(-1);

    const clearSelection = useCallback(() => {
        lastClickedIndexRef.current = -1;
        setSelectedIds([]);
    }, []);

    const handleFileClick = (e: React.MouseEvent, file: TelegramFile, orderedFiles: TelegramFile[] = []) => {
        e.stopPropagation();
        const filesSource = orderedFiles.length > 0 ? orderedFiles : displayedFiles;
        if (isCrossFolderView) {
            if (file.type === 'folder') {
                clearSelection();
                setRootView(false);
                setTagFilter([]);
                if (matchedTags.length) setSearchTerm('');
                setActiveSmartView(null);
                setActiveFolderId(file.id);
            } else {
                // Щелчок выбирает файл для панели сведений, двойной щелчок открывает его.
                setCrossFocus(`${file.folder_id ?? 'home'}:${file.id}`);
                setSelectedIds([file.id]);
            }
            return;
        }

        const id = file.id;
        const currentIndex = filesSource.findIndex(candidate => sameFile(candidate, file));

        if (e.shiftKey && lastClickedIndexRef.current >= 0) {
            // Shift+Click: range select from last clicked to current
            const start = Math.min(lastClickedIndexRef.current, currentIndex);
            const end = Math.max(lastClickedIndexRef.current, currentIndex);
            const rangeIds = filesSource.slice(start, end + 1).map(f => f.id);
            setSelectedIds(rangeIds);
        } else if (e.metaKey || e.ctrlKey) {
            // Ctrl/Cmd+Click: toggle individual file
            lastClickedIndexRef.current = currentIndex;
            setSelectedIds(ids => ids.includes(id) ? ids.filter(i => i !== id) : [...ids, id]);
        } else {
            // Plain click: select single file
            lastClickedIndexRef.current = currentIndex;
            setSelectedIds([id]);
        }
    }

    const handleToggleSelection = useCallback((id: number) => {
        setSelectedIds(ids => ids.includes(id) ? ids.filter(i => i !== id) : [...ids, id]);
    }, []);

    const handleFileMove = useCallback((file: TelegramFile) => {
        if (!accountId || !captureMutationScope()()) return;
        setMoveRequest({ ownerId: accountId, files: [{ ...file, folder_id: sourceFolder(file, activeFolderId) }] });
    }, [accountId, activeFolderId, captureMutationScope]);

    const handleOpenBulkMove = useCallback(() => {
        if (!accountId || !captureMutationScope()()) return;
        const files = displayedFiles.filter(file => selectedIds.includes(file.id))
            .map(file => ({ ...file, folder_id: sourceFolder(file, activeFolderId) }));
        if (files.length && files.length === selectedIds.length) setMoveRequest({ ownerId: accountId, files });
    }, [accountId, activeFolderId, captureMutationScope, displayedFiles, selectedIds]);

    const handleRename = useCallback((file: TelegramFile) => {
        if (!accountId || !captureMutationScope()()) return;
        if (!renameKind(file)) return;
        setRenameRequest({ ownerId: accountId, file: { ...file, folder_id: sourceFolder(file, activeFolderId) } });
    }, [accountId, activeFolderId, captureMutationScope]);

    const handleRenameSubmit = useCallback(async (newName: string) => {
        if (!renameRequest || renameRequest.ownerId !== accountId || !captureMutationScope()()) return;
        if (!await renameOwnedFile(renameRequest.file, newName)) throw new Error('ACCOUNT_CHANGED');
    }, [accountId, captureMutationScope, renameOwnedFile, renameRequest]);

    const handleKeyboardDownload = useCallback(() => {
        if (selectedIds.length > 0) {
            handleBulkDownload();
        }
    }, [selectedIds, handleBulkDownload]);

    const handleKeyboardShare = useCallback(() => {
        if (selectedIds.length > 0) {
            handleBulkShare();
        }
    }, [selectedIds, handleBulkShare]);

    const handleKeyboardRename = useCallback(() => {
        if (selectedIds.length === 1) {
            const selected = displayedFiles.find(f => f.id === selectedIds[0]);
            if (selected && selected.type !== 'folder') {
                handleRename(selected);
            }
        }
    }, [selectedIds, displayedFiles, handleRename]);

    useKeyboardShortcuts({
        onSelectAll: handleSelectAll,
        onDelete: handleKeyboardDelete,
        onEscape: handleEscape,
        onSearch: handleFocusSearch,
        onEnter: handleEnter,
        onDownload: handleKeyboardDownload,
        onShare: handleKeyboardShare,
        onRename: handleKeyboardRename,
        onShowShortcuts: () => setShowShortcuts(true),
        enabled: !viewingLinks && !previewFile && !playingFile && !pdfFile && !archiveViewFile
            && !showMoveModal && !showSettings && !showShortcuts && !showHelp && workspaceKeys === null
            && !showRemoteUpload && !shareFile && !bulkShareLinks
            && settings.driveTourSeen && !showFirstFileGuide
            && !(secondPaneOn && activePane === 'b')
    });

    const handlePreview = (file: TelegramFile, orderedFiles?: TelegramFile[], localPath?: string) => {
        setLocalPreview(localPath ? { key: previewFileKey(file), path: localPath } : null);
        if (localPath && !isMediaFile(file.name) && !isPdfFile(file.name) && !isImageFile(file.name)) {
            setPlayingFile(null); setPreviewFile(null); setPdfFile(null); setArchiveViewFile(null);
            void invoke('cmd_open_file_externally', { path: localPath }).catch(() => toast.error(t('workspace.preview_failed')));
            return;
        }
        const sourceFolderId = sourceFolder(file, activeFolderId);
        const openedOwner = accountId;
        const openedGeneration = fileLoadScopeRef.current.generation;
        if (openedOwner) void invoke('cmd_record_file_opened', {
            ownerId: openedOwner,
            folderId: sourceFolderId,
            messageId: file.id,
            fileName: file.name,
            fileSize: file.size,
            mimeType: file.mime_type ?? null,
            fileExt: file.file_ext ?? null,
            createdAt: file.created_at ?? null,
            encryptionState: file.encryption_state ?? 'plain',
        }).then(() => {
            if (fileLoadScopeRef.current.generation === openedGeneration) return queryClient.invalidateQueries({
                queryKey: ['files', 'recents'], predicate: query => query.queryKey[query.queryKey.length - 1] === openedOwner,
            });
        }).catch(() => {});
        const contextFiles = (localPath ? [file] : orderedFiles || displayedFiles).filter((f) => f.type !== 'folder');
        const contextIndex = contextFiles.findIndex((candidate) => sameFile(candidate, file));

        setPreviewContextFiles(contextFiles);
        setPreviewContextIndex(contextIndex);

        const isMedia = isMediaFile(file.name);
        const isPdf = isPdfFile(file.name);
        const isArchive = isArchiveFile(file.name);

        if (isArchive) {
            setArchiveViewFile(file);
            setPreviewFile(null);
            setPlayingFile(null);
            setPdfFile(null);
        } else if (isMedia) {
            setPlayingFile(file);
            setPreviewFile(null);
            setPdfFile(null);
            setArchiveViewFile(null);
        } else if (isPdf) {
            setPdfFile(file);
            setPreviewFile(null);
            setPlayingFile(null);
            setArchiveViewFile(null);
        } else {
            setPreviewFile(file);
            setPlayingFile(null);
            setPdfFile(null);
            setArchiveViewFile(null);
        }
    };

    const runFirstFileGuideAction = (action: 'download' | 'open') => {
        if (!accountId || !guideProgress?.uploadedFile || guideActionBusy) return;
        setLinksOwner(null);
        const fileRef = guideProgress.uploadedFile;
        setGuideActionBusy(true);
        if (action === 'download') {
            const matchingUpload = uploadQueue.find(item => item.ownerId === accountId && item.messageId === fileRef.messageId
                && (item.folderId ?? null) === fileRef.folderId);
            const filename = matchingUpload?.path.split('\\').join('/').split('/').pop() || `telegram-file-${fileRef.messageId}`;
            void queueDownload(fileRef.messageId, filename, fileRef.folderId, matchingUpload?.totalBytes)
                .finally(() => setGuideActionBusy(false));
            return;
        }
        setPendingGuideAction({ ownerId: accountId, file: fileRef, action });
        setSearchTerm('');
        setActiveSmartView(null);
        setActiveFolderId(fileRef.folderId);
    };

    useEffect(() => {
        if (!pendingGuideAction) return;
        if (pendingGuideAction.ownerId !== accountId) {
            setPendingGuideAction(null);
            setGuideActionBusy(false);
            return;
        }
        if (activeSmartView !== null || activeFolderId !== pendingGuideAction.file.folderId) return;
        const file = displayedFiles.find(candidate => candidate.id === pendingGuideAction.file.messageId
            && sourceFolder(candidate, activeFolderId) === pendingGuideAction.file.folderId);
        if (!file) return;
        handlePreview(file, displayedFiles);
        setPendingGuideAction(null);
    }, [pendingGuideAction, accountId, activeSmartView, activeFolderId, displayedFiles, queueDownload, handlePreview]);

    useEffect(() => {
        setPendingGuideAction(null);
        setGuideActionBusy(false);
    }, [accountId]);

    const guideRecovery = useMemo(() => {
        if (!accountId || !guideProgress) return undefined;
        const issue = [...uploadQueue, ...downloadQueue]
            .filter(item => item.ownerId === accountId && (item.createdAt ?? 0) >= guideProgress.startedAt)
            .sort((left, right) => (right.createdAt ?? 0) - (left.createdAt ?? 0))
            .find(item => ['error', 'cancelled', 'waiting_for_network', 'waiting_for_unlock', 'cooldown'].includes(item.status)
                || (!('filename' in item) && item.status === 'verifying'));
        if (!issue) return undefined;
        const category = issue.errorCategory;
        const recovery: DriveGuideRecovery = issue.status === 'verifying' ? 'verification'
            : issue.status === 'cooldown' || category === 'rate_limit' || (issue.retryAt ?? 0) > Date.now() ? 'backoff'
                : issue.status === 'waiting_for_network' || category === 'network' ? 'network'
                    : issue.status === 'waiting_for_unlock' || category === 'unlock' ? 'unlock'
                        : category === 'source_missing' ? 'source_missing'
                            : category === 'storage' ? 'storage'
                                : category === 'interrupted' ? 'interrupted' : 'other';
        const localName = !('filename' in issue) ? issue.path.split(/[\\/]/).pop() : issue.filename;
        return { kind: recovery, retryAt: issue.retryAt, search: recovery === 'interrupted' ? localName : undefined };
    }, [accountId, guideProgress?.startedAt, uploadQueue, downloadQueue]);

    const dismissFirstFileGuide = () => {
        if (accountId) updateDriveGuide(accountId, progress => ({ ...progress, dismissed: true }));
        updateSetting('driveTourSeen', true);
    };

    const openHelpFromGuide = () => {
        dismissFirstFileGuide();
        setShowHelp(true);
    };

    const openGuideSettings = (tab: SettingsTab) => {
        setGuideActionBusy(true);
        setSettingsInitialTab(tab);
        setShowSettings(true);
    };

    const openGuideWorkspace = (tab: WorkspaceHubTab, query = '') => {
        setGuideActionBusy(true);
        setWorkspaceInitialTab(tab);
        setWorkspaceInitialQuery(query);
        setWorkspaceKeys([]);
    };

    const openGuideTransfers = () => {
        dismissFirstFileGuide();
        setTransferCenterOpenRequest(value => value + 1);
    };

    const handleFirstFileGuideUpload = async () => {
        if (guideActionBusy) return;
        setGuideActionBusy(true);
        try { await handleManualUpload(); }
        finally { setGuideActionBusy(false); }
    };

    const resumeFirstFileGuide = () => {
        if (!accountId) return;
        updateDriveGuide(accountId, progress => ({ ...progress, dismissed: false }));
        updateSetting('driveTourSeen', true);
        setShowHelp(false);
    };

    const navigatePreview = useCallback((step: 1 | -1) => {
        const next = getAdjacentPreview(
            previewContextFiles,
            previewFile ?? playingFile ?? pdfFile ?? archiveViewFile,
            step,
        );
        if (!next) return;
        const nextFile = next.file;
        setPreviewContextIndex(next.index);

        const isMedia = isMediaFile(nextFile.name);
        const isPdf = isPdfFile(nextFile.name);
        const isArchive = isArchiveFile(nextFile.name);

        if (isArchive) {
            setArchiveViewFile(nextFile);
            setPreviewFile(null);
            setPlayingFile(null);
            setPdfFile(null);
        } else if (isMedia) {
            setPlayingFile(nextFile);
            setPreviewFile(null);
            setPdfFile(null);
            setArchiveViewFile(null);
        } else if (isPdf) {
            setPdfFile(nextFile);
            setPreviewFile(null);
            setPlayingFile(null);
            setArchiveViewFile(null);
        } else {
            setPreviewFile(nextFile);
            setPlayingFile(null);
            setPdfFile(null);
            setArchiveViewFile(null);
        }
    }, [previewContextFiles, previewFile, playingFile, pdfFile, archiveViewFile]);

    const handleNextPreview = useCallback(() => {
        navigatePreview(1);
    }, [navigatePreview]);

    const handlePrevPreview = useCallback(() => {
        navigatePreview(-1);
    }, [navigatePreview]);

    const previewNeighborFiles = useCallback(() => {
        if (previewContextFiles.length === 0) {
            return { nextFile: null as TelegramFile | null, prevFile: null as TelegramFile | null };
        }

        const currentFile = previewFile ?? playingFile ?? pdfFile ?? archiveViewFile;
        if (!currentFile) {
            return { nextFile: null as TelegramFile | null, prevFile: null as TelegramFile | null };
        }

        const currentIdx = previewContextFiles.findIndex((file) => sameFile(file, currentFile));
        if (currentIdx === -1) {
            return { nextFile: null as TelegramFile | null, prevFile: null as TelegramFile | null };
        }

        const nextIdx = (currentIdx + 1) % previewContextFiles.length;
        const prevIdx = (currentIdx - 1 + previewContextFiles.length) % previewContextFiles.length;

        return {
            nextFile: previewContextFiles[nextIdx] || null,
            prevFile: previewContextFiles[prevIdx] || null,
        };
    }, [previewContextFiles, previewFile, playingFile, pdfFile, archiveViewFile]);

    const handleInternalDragStart = (event: DragStartEvent) => {
        const isCurrent = captureMutationScope();
        if (!accountId || !isCurrent() || event.active.data.current?.kind !== 'telegram-files') return;
        const fileIds = event.active.data.current.fileIds;
        if (!Array.isArray(fileIds) || fileIds.length === 0) return;
        const ids = fileIds.filter((id): id is number => typeof id === 'number');
        // Файлы второй панели перетаскиваются из её списка.
        const fromSecond = String(event.active.data.current.pane ?? '').startsWith('pane-second');
        const files = (fromSecond ? paneFiles : displayedFiles).filter(file => ids.includes(file.id))
            .map(file => ({ ...file, folder_id: sourceFolder(file, fromSecond ? pane.folderId : activeFolderId) }));
        if (files.length !== ids.length) return;
        setInternalDrag({ ownerId: accountId, fileIds: ids, files, isCurrent, label: String(event.active.data.current.label || '') });
    };

    // Цель — то, что под курсором: папка, панель или пункт боковой панели.
    // Ближайший центр выбирал соседние папки вместо панели, куда бросили файл.
    const pointerFirst: CollisionDetection = (args) => {
        // Без курсора (перенос клавиатурой) — ближайшая цель.
        return args.pointerCoordinates ? pointerWithin(args) : closestCenter(args);
    };

    const handleInternalDragEnd = async (event: DragEndEvent) => {
        const { active, over } = event;
        const drag = internalDrag;
        setInternalDrag(null);
        if (!over || !captureMutationScope()()) return;

        const activeKind = active.data.current?.kind;
        const overKind = over.data.current?.kind;

        if (activeKind === 'telegram-files') {
            if (!drag || drag.ownerId !== accountId || !drag.isCurrent()) return;
            const fileIds = drag.fileIds;
            const targetFolderId = over.data.current?.folderId;
            const isFolderTarget = overKind === 'sidebar-folder' || overKind === 'content-folder';
            if (isFolderTarget && Array.isArray(fileIds) && (targetFolderId === null || typeof targetFolderId === 'number')) {
                // Отпустили в той же панели — ничего не переносим.
                if (drag.files.every(file => file.folder_id === targetFolderId)) return;
                const moved = await handleMoveFiles(drag.files, targetFolderId, () => { setSelectedIds([]); pane.setSelectedIds([]); }, true);
                if (moved && accountId) void queryClient.invalidateQueries({ queryKey: fileQueryKey(accountId, targetFolderId), exact: true });
            }
            return;
        }

        if (activeKind === 'sidebar-folder') {
            const draggedFolderId = active.data.current?.folderId;
            if (typeof draggedFolderId !== 'number') return;

            if (overKind === 'sidebar-group') {
                const groupId = over.data.current?.groupId;
                await handleAssignFolderToGroup(draggedFolderId, typeof groupId === 'number' ? groupId : null);
                return;
            }

            if (overKind === 'sidebar-folder') {
                const overFolderId = over.data.current?.folderId;
                if (typeof overFolderId !== 'number' || draggedFolderId === overFolderId) return;
                const oldIndex = folders.findIndex(folder => folder.id === draggedFolderId);
                const newIndex = folders.findIndex(folder => folder.id === overFolderId);
                if (oldIndex !== -1 && newIndex !== -1) {
                    await handleReorderFolders(arrayMove(folders, oldIndex, newIndex));
                }
            }
            return;
        }

        if (activeKind === 'sidebar-group' && overKind === 'sidebar-group') {
            const draggedGroupId = active.data.current?.groupId;
            const overGroupId = over.data.current?.groupId;
            if (typeof draggedGroupId !== 'number' || typeof overGroupId !== 'number' || draggedGroupId === overGroupId) return;
            const oldIndex = groups.findIndex(group => group.id === draggedGroupId);
            const newIndex = groups.findIndex(group => group.id === overGroupId);
            if (oldIndex !== -1 && newIndex !== -1) {
                await handleUpdateGroupOrder(arrayMove(groups, oldIndex, newIndex));
            }
        }
    };

    const currentFolderName = activeFolderId === null
        ? t('common.saved_messages')
        : folders.find(f => f.id === activeFolderId)?.name || t('common.folders');
    const currentViewName = activeSmartView
        ? ({
            recents: t('common.recents'),
            favorites: t('common.favorites'),
            pinned: t('common.pinned'),
            offline: t('common.offline_files'),
            large: t('common.large_files'),
            old: t('common.old_files'),
            duplicates: t('common.duplicates'),
        } as const)[activeSmartView]
        : sanitizeDisplayName(currentFolderName);

    const updateActivityFlag = useCallback(async (file: TelegramFile, flag: 'favorite' | 'pinned') => {
        if (!accountId) return;
        const generation = fileLoadScopeRef.current.generation;
        const nextValue = flag === 'favorite' ? !file.is_favorite : !file.is_pinned;
        try {
        await invoke('cmd_set_file_activity_flag', {
            ownerId: accountId,
            folderId: sourceFolder(file, activeFolderId),
            messageId: file.id,
            fileName: file.name,
            fileSize: file.size,
            mimeType: file.mime_type ?? null,
            fileExt: file.file_ext ?? null,
            createdAt: file.created_at ?? null,
            encryptionState: file.encryption_state ?? 'plain',
            flag,
            value: nextValue,
        });
        if (generation !== fileLoadScopeRef.current.generation) return;
        const patch = flag === 'favorite' ? { is_favorite: nextValue } : { is_pinned: nextValue };
        updateSearchResult(file, patch);
        updateFileQueryData(
            queryClient,
            sourceFolder(file, activeFolderId),
            new Set([file.id]),
            current => ({ ...current, ...patch }),
            accountId,
        );
        await queryClient.invalidateQueries({
            queryKey: ['files', flag === 'favorite' ? 'favorites' : 'pinned'],
            predicate: query => query.queryKey[query.queryKey.length - 1] === accountId,
        });
        toast.success(flag === 'favorite'
            ? (nextValue ? i18n.t('navigation_copy.favorite_added') : i18n.t('navigation_copy.favorite_removed'))
            : (nextValue ? i18n.t("common.pinned") : i18n.t('navigation_copy.unpinned')));
        } catch {
            if (generation === fileLoadScopeRef.current.generation) toast.error(t('common.operation_failed'));
        }
    }, [accountId, activeFolderId, queryClient, t, updateSearchResult]);



    // ---------- Cloudgram: файловый менеджер с двумя панелями ----------
    setTagOwner(accountId);
    const editingLayout = layoutEditing.use().on;
    const { toggleTheme } = useTheme();
    const infoOn = lay.info !== 'hidden' && !narrow;
    const pane = useSecondPane(accountId, secondPaneOn, queueBulkDownload);
    const goFolderB = (id: number | null) => { setPaneRoot(false); pane.setFolderId(id); };
    // Папка из боковой панели открывается в активной панели.
    const openFromSidebar = (id: number | null) => {
        if (secondPaneOn && activePane === 'b') { goFolderB(id); return; }
        setRootView(false); setTagFilter([]); setActiveFolderId(id);
    };
    const paneB = secondPaneOn && activePane === 'b';
    const [tagDialog, setTagDialog] = useState<{ targets: TagTarget[]; title: string } | null>(null);
    const fileTarget = (file: TelegramFile, folder: number | null): TagTarget => file.type === 'folder'
        ? { kind: 'folder', folderId: file.id, name: folders.find(f => f.id === file.id)?.name ?? file.name }
        : { kind: 'file', folderId: sourceFolder(file, folder), messageId: file.id, name: file.name, size: file.size, file };
    // Сведения о помеченных файлах и папках сохраняются, чтобы показывать их по тегу из любой папки.
    useEffect(() => {
        rememberTagged([
            ...displayedFiles.map(file => fileTarget(file, activeFolderId)),
            ...folders.map(folder => ({ kind: 'folder' as const, folderId: folder.id, name: folder.name })),
        ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [displayedFiles, folders, tagState.map]);
    const folderItems = useMemo<TelegramFile[]>(() => folders.map(folder => ({
        id: folder.id, name: folder.name, size: 0, sizeStr: '', type: 'folder', folder_id: null,
    })), [folders]);
    const paneFiles = paneRoot ? folderItems : pane.files;
    const shownFiles = useMemo(() => {
        const seen = new Set<string>();
        const unique = (list: TelegramFile[]) => list.filter(file => {
            const key = file.type === 'folder' ? `f:${file.id}` : `${file.folder_id ?? 'home'}:${file.id}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
        const named = (file: TelegramFile) => file.type === 'folder'
            ? { ...file, name: folders.find(f => f.id === file.id)?.name || file.name }
            : file;
        const known = (file: TelegramFile) => file.type !== 'folder' || folders.some(f => f.id === file.id);
        const withFolder = (file: TelegramFile) => file.type === 'folder' ? file : { ...file, folder_id: sourceFolder(file, activeFolderId) };
        const base = rootView ? folderItems : displayedFiles;
        if (tagFilter.length) {
            const local = base.filter(file => tagsOf(fileTarget(file, activeFolderId), tagState).some(tag => tagFilter.includes(tag.id))).map(withFolder);
            return unique([...local, ...taggedItems(tagFilter, tagState).map(named).filter(known)]);
        }
        if (matchedTags.length) {
            const ids = matchedTags.map(tag => tag.id);
            return unique([...base.map(withFolder), ...taggedItems(ids, tagState).map(named).filter(known)]);
        }
        return base;
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [displayedFiles, folderItems, rootView, tagFilter, matchedTags, tagState, activeFolderId, folders]);
    const smartViewLabels: Record<SmartView, string> = {
        recents: t('common.recents'),
        favorites: t('common.favorites'),
        pinned: t('common.pinned'),
        offline: t('common.offline_files'),
        large: t('common.large_files'),
        old: t('common.old_files'),
        duplicates: t('common.duplicates'),
    };
    const tabLabel = (location: PaneLocation) => location.view === 'root'
        ? tr('allFolders')
        : location.view
        ? smartViewLabels[location.view as SmartView] ?? location.view
        : location.folderId === null
            ? t('common.saved_messages')
            : sanitizeDisplayName(folders.find(f => f.id === location.folderId)?.name || t('common.folders'));
    const openTabLocation = (location: PaneLocation) => {
        setLinksOwner(null);
        setTagFilter([]);
        setRootView(location.view === 'root');
        setActiveFolderId(location.folderId);
        setActiveSmartView(location.view && location.view in smartViewLabels ? location.view as SmartView : null);
    };
    const navA = useNavHistory(activeSmartView ? null : activeFolderId, id => { setLinksOwner(null); setActiveSmartView(null); setActiveFolderId(id); });
    const goFolderA = (id: number | null) => { setLinksOwner(null); setRootView(false); setTagFilter([]); setActiveSmartView(null); setActiveFolderId(id); };
    const goRootA = () => { setLinksOwner(null); setTagFilter([]); setActiveSmartView(null); setRootView(true); };
    useEffect(() => {
        const open = (event: Event) => {
            const id = (event as CustomEvent<{ folderId: number }>).detail?.folderId;
            if (typeof id !== 'number') return;
            if (lay.secondPane === 'off') layout.set(p => ({ ...p, secondPane: 'right' }));
            goFolderB(id);
            setActivePane('b');
        };
        window.addEventListener('cg-open-in-pane', open);
        return () => window.removeEventListener('cg-open-in-pane', open);
    });
    const selectedA = useMemo(() => isCrossFolderView
        ? displayedFiles.filter(file => `${file.folder_id ?? 'home'}:${file.id}` === crossFocus && selectedIds.includes(file.id))
        : displayedFiles.filter(file => selectedIds.includes(file.id)), [displayedFiles, selectedIds, isCrossFolderView, crossFocus]);
    const selectedB = useMemo(() => paneFiles.filter(file => pane.selectedIds.includes(file.id)), [paneFiles, pane.selectedIds]);
    const activeSelection = paneB ? selectedB : selectedA;
    const activePaneFolder = paneB ? pane.folderId : activeFolderId;
    const otherPaneFolder = paneB ? (activeSmartView ? null : activeFolderId) : pane.folderId;

    const openTags = (files: TelegramFile[], folder: number | null) => {
        if (!files.length) return;
        setTagDialog({ targets: files.map(file => fileTarget(file, folder)), title: files.length === 1 ? tr('tagsFor', { name: sanitizeDisplayName(files[0].name) }) : tr('tagsForMany', { count: files.length }) });
    };
    const copyLinks = (files: TelegramFile[], folder: number | null) => void copyMessageLinks(files, file => sourceFolder(file, folder), folders);

    /** Копирование или перенос файлов из одной панели в другую. */
    const transferToPane = async (mode: 'copy' | 'move', files: TelegramFile[], from: number | null, to: number | null) => {
        const list = files.filter(file => file.type !== 'folder').map(file => ({ ...file, folder_id: sourceFolder(file, from) }));
        if (!accountId || !list.length) return;
        if (from === to) { toast.info(tr('samePane')); return; }
        const refreshTarget = () => queryClient.invalidateQueries({ queryKey: fileQueryKey(accountId, to), exact: true });
        if (mode === 'move') {
            const ok = await handleMoveFiles(list, to, () => { setSelectedIds([]); pane.setSelectedIds([]); }, true);
            if (ok) void refreshTarget();
            return;
        }
        const multipart = list.filter(file => file.is_multipart);
        const ordinary = list.filter(file => !file.is_multipart);
        try {
            for (const file of multipart) await handleMoveFiles([file], to, undefined, false, true);
            if (ordinary.length) {
                const count = await invoke<number>('cmd_copy_files', { ownerId: accountId, messageIds: ordinary.map(file => file.id), sourceFolderId: from, targetFolderId: to });
                toast.success(tr('copied', { count }));
            }
            void refreshTarget();
        } catch (error) {
            const text = String(error);
            toast.error(text.includes('COPY_PROTECTED_UNSUPPORTED') ? tr('copyProtected') : userFacingError(error, t));
        }
    };
    const transferActive = (mode: 'copy' | 'move') => void transferToPane(mode, activeSelection, activePaneFolder, otherPaneFolder);

    // Клавиши файлового менеджера: F5 — копировать, F6 — перенести в другую панель, Tab — сменить панель,
    // Alt+← / Alt+→ — назад / вперёд, Alt+↑ — к «Избранному», Ctrl+Shift+C — ссылка, F7 — новая папка.
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement;
            if (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
            if (previewFile || playingFile || pdfFile || archiveViewFile || showSettings || tagDialog) return;
            const nav = paneB ? pane.history : navA;
            if (event.key === 'F5' && secondPaneOn) { event.preventDefault(); transferActive('copy'); }
            else if (event.key === 'F6' && secondPaneOn) { event.preventDefault(); transferActive('move'); }
            else if (event.key === 'F7') { event.preventDefault(); setCreateFolderRequest(value => value + 1); }
            else if (event.key === 'Tab' && secondPaneOn && !event.ctrlKey && !event.altKey) { event.preventDefault(); setActivePane(p => (p === 'a' ? 'b' : 'a')); }
            else if (event.altKey && event.key === 'ArrowLeft') { event.preventDefault(); nav.back(); }
            else if (event.altKey && event.key === 'ArrowRight') { event.preventDefault(); nav.forward(); }
            else if (event.altKey && event.key === 'ArrowUp') { event.preventDefault(); if (paneB) goFolderB(null); else goFolderA(null); }
            else if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'c') { event.preventDefault(); copyLinks(activeSelection, activePaneFolder); }
            else if (paneB && (event.key === 'Delete')) { event.preventDefault(); void pane.ops.handleBulkDelete(); }
            else if (paneB && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') { event.preventDefault(); pane.setSelectedIds(paneFiles.map(file => file.id)); }
            else if (paneB && event.key === 'Enter' && selectedB.length === 1) {
                event.preventDefault();
                const file = selectedB[0];
                if (file.type === 'folder') goFolderB(file.id); else handlePreview(file, paneFiles);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    });

    useEffect(() => {
        const rescan = () => void handleManualSync();
        window.addEventListener('cg-rescan-folders', rescan);
        return () => window.removeEventListener('cg-rescan-folders', rescan);
    }, [handleManualSync]);
    const hasSel = activeSelection.length > 0;
    const tools = new Map<string, ToolDef>();
    const tool = (id: string, label: string, icon: React.ReactNode, onClick: () => void, extra: Partial<ToolDef> = {}) => tools.set(id, { id, label, icon, onClick, ...extra });
    const ti = 'h-4 w-4';
    tool('back', tr('back'), <ArrowLeft className={ti} />, () => (paneB ? pane.history : navA).back(), { disabled: !(paneB ? pane.history : navA).canBack });
    tool('forward', tr('forward'), <ArrowRight className={ti} />, () => (paneB ? pane.history : navA).forward(), { disabled: !(paneB ? pane.history : navA).canForward });
    tool('up', tr('up'), <ArrowUp className={ti} />, () => (paneB ? goFolderB(null) : goFolderA(null)));
    tool('refresh', tr('refresh'), <RefreshCw className={`${ti} ${isSyncing ? 'animate-spin' : ''}`} />, () => void handleManualSync(), { disabled: isSyncing });
    tool('upload', tr('upload'), <Upload className={ti} />, () => void handleManualUpload());
    tool('uploadFolder', tr('uploadFolder'), <FolderUp className={ti} />, () => void handleFolderUpload());
    tool('downloadFolder', tr('downloadFolder'), <HardDriveDownload className={ti} />, () => void handleDownloadFolder(), { disabled: paneB });
    tool('remoteUpload', tr('remoteUpload'), <Globe className={ti} />, () => setShowRemoteUpload(true));
    tool('newFolder', tr('newFolder'), <FolderPlus className={ti} />, () => setCreateFolderRequest(value => value + 1));
    tool('download', tr('download'), <Download className={ti} />, () => (paneB ? pane.ops.handleBulkDownload() : handleBulkDownload()), { disabled: !hasSel });
    tool('copyToPane', `${tr('copyToPane')} (F5)`, <ClipboardCopy className={ti} />, () => transferActive('copy'), { disabled: !hasSel || !secondPaneOn });
    tool('moveToPane', `${tr('moveToPane')} (F6)`, <Columns2 className={ti} />, () => transferActive('move'), { disabled: !hasSel || !secondPaneOn });
    tool('moveTo', tr('moveTo'), <FolderInput className={ti} />, () => {
        if (!paneB) { handleOpenBulkMove(); return; }
        if (accountId && selectedB.length) setMoveRequest({ ownerId: accountId, files: selectedB.map(file => ({ ...file, folder_id: sourceFolder(file, pane.folderId) })) });
    }, { disabled: !hasSel });
    tool('rename', tr('rename'), <Pencil className={ti} />, () => { if (activeSelection.length === 1) handleRename({ ...activeSelection[0], folder_id: sourceFolder(activeSelection[0], activePaneFolder) }); }, { disabled: activeSelection.length !== 1 });
    tool('delete', tr('delete'), <Trash2 className={ti} />, () => void (paneB ? pane.ops.handleBulkDelete() : handleBulkDelete()), { disabled: !hasSel });
    tool('copyLink', `${tr('copyLink')} (Ctrl+Shift+C)`, <Link2 className={ti} />, () => copyLinks(activeSelection, activePaneFolder), { disabled: !hasSel || activePaneFolder === null });
    tool('tags', tr('tags'), <Tag className={ti} />, () => openTags(activeSelection, activePaneFolder), { disabled: !hasSel });
    tool('share', tr('share'), <Share2 className={ti} />, () => (paneB ? (selectedB[0] && setShareFile(selectedB[0])) : handleBulkShare()), { disabled: !hasSel });
    tool('selectAll', tr('selectAll'), <CheckSquare className={ti} />, () => (paneB ? pane.setSelectedIds(paneFiles.map(file => file.id)) : handleSelectAll()));
    tool('viewList', tr('viewList'), <List className={ti} />, () => setViewMode('list'), { active: viewMode === 'list' });
    tool('viewGrid', tr('viewGrid'), <LayoutGrid className={ti} />, () => setViewMode('grid'), { active: viewMode === 'grid' });
    tool('secondPane', tr('secondPane'), <Columns2 className={ti} />, () => layout.set(p => ({ ...p, secondPane: p.secondPane === 'off' ? 'right' : 'off' })), { active: lay.secondPane !== 'off' });
    tool('infoPanel', tr('infoPanel'), <PanelRight className={ti} />, () => layout.set(p => ({ ...p, info: p.info === 'hidden' ? 'right' : 'hidden' })), { active: lay.info !== 'hidden' });
    tool('library', tr('library'), <Library className={ti} />, () => { setWorkspaceInitialTab('library'); setWorkspaceInitialQuery(''); setWorkspaceKeys([]); });
    tool('transfers', tr('transfers'), <ArrowDownUp className={ti} />, () => setTransfersOpen(value => !value));
    tool('settings', tr('settings'), <Settings className={ti} />, () => { setSettingsInitialTab('general'); setShowSettings(true); });
    tool('theme', tr('theme'), <SunMoon className={ti} />, toggleTheme);
    tool('shortcuts', tr('shortcuts'), <Keyboard className={ti} />, () => setShowShortcuts(true));
    tool('help', tr('help'), <HelpCircle className={ti} />, () => setShowHelp(true));
    tool('layoutEdit', tr('layoutEdit'), <LayoutDashboard className={ti} />, () => layoutEditing.set({ on: !layoutEditing.get().on }), { active: editingLayout });

    const backgroundMenu = (forB: boolean) => [
        { id: 'upload', label: tr('upload'), icon: <Upload className={ti} />, onSelect: () => void handleManualUpload() },
        { id: 'folder', label: tr('uploadFolder'), icon: <FolderUp className={ti} />, onSelect: () => void handleFolderUpload() },
        { id: 'new', label: tr('newFolder'), icon: <FolderPlus className={ti} />, onSelect: () => setCreateFolderRequest(value => value + 1) },
        { id: 'refresh', label: tr('refresh'), icon: <RefreshCw className={ti} />, onSelect: () => void handleManualSync() },
        { id: 'all', label: tr('selectAll'), icon: <CheckSquare className={ti} />, onSelect: () => (forB ? pane.setSelectedIds(paneFiles.map(file => file.id)) : handleSelectAll()) },
        { id: 'view', label: viewMode === 'list' ? tr('viewGrid') : tr('viewList'), icon: viewMode === 'list' ? <LayoutGrid className={ti} /> : <List className={ti} />, onSelect: () => setViewMode(viewMode === 'list' ? 'grid' : 'list') },
        { id: 'layout', label: tr('layoutEdit'), icon: <LayoutDashboard className={ti} />, onSelect: () => layoutEditing.set({ on: true }) },
        { id: 'settings', label: tr('settings'), icon: <Settings className={ti} />, onSelect: () => setShowSettings(true) },
    ];

    /** Перетаскивание границы панели. */
    const startResize = (event: React.PointerEvent, apply: (dx: number, dy: number, rect: DOMRect) => void) => {
        event.preventDefault();
        const sx = event.clientX, sy = event.clientY;
        const rect = (event.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
        const move = (ev: PointerEvent) => apply(ev.clientX - sx, ev.clientY - sy, rect);
        const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); document.body.classList.remove('cg-resizing'); };
        document.body.classList.add('cg-resizing');
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
    };
    const startWidth = useRef({ sidebar: lay.sidebarWidth, info: lay.infoWidth, split: lay.paneSplit });
    const beginResize = (event: React.PointerEvent, kind: 'sidebar' | 'info' | 'split') => {
        startWidth.current = { sidebar: lay.sidebarWidth, info: lay.infoWidth, split: lay.paneSplit };
        startResize(event, (dx, dy, rect) => {
            const base = startWidth.current;
            if (kind === 'sidebar') layout.set(p => ({ ...p, sidebarWidth: Math.round(Math.min(480, Math.max(180, base.sidebar + (p.sidebar === 'left' ? dx : -dx)))) }));
            else if (kind === 'info') layout.set(p => ({ ...p, infoWidth: Math.round(Math.min(560, Math.max(200, base.info + (p.info === 'right' ? -dx : dx)))) }));
            else layout.set(p => {
                const total = p.secondPane === 'bottom' ? rect.height : rect.width;
                const delta = (p.secondPane === 'bottom' ? dy : dx) / Math.max(1, total);
                return { ...p, paneSplit: Math.min(0.85, Math.max(0.15, base.split + delta)) };
            });
        });
    };
    /** Кнопки перемещения окна интерфейса в режиме настройки. */
    const panelEditBar = (label: string, value: string, options: { value: string; label: string }[], onChange: (value: string) => void) => editingLayout && (
        <div className="cg-panel-edit">
            <span>{label}</span>
            {options.map(option => (
                <button key={option.value} type="button" className={`cg-btn small${value === option.value ? ' primary' : ''}`} onClick={() => onChange(option.value)}>{option.label}</button>
            ))}
        </div>
    );
    const sideOptions = [{ value: 'left', label: tr('sideLeft') }, { value: 'right', label: tr('sideRight') }, { value: 'hidden', label: tr('sideHidden') }];
    const previewNeighbors = previewNeighborFiles();

    return (
        <DndContext
            key={accountId ?? 'signed-out'}
            sensors={dragSensors}
            collisionDetection={pointerFirst}
            onDragStart={handleInternalDragStart}
            onDragCancel={() => setInternalDrag(null)}
            onDragEnd={handleInternalDragEnd}
        >
            <div className="desktop-shell cg-shell relative flex h-full w-full flex-col overflow-hidden bg-app-canvas">
                <SyncDashboard />
                {accountId && <TelegramCooldownBanner key={accountId} ownerId={accountId} uploads={uploadQueue} downloads={downloadQueue} />}

            <ExternalDropBlocker
                currentFolderName={currentViewName}
                enabled={isConnected && !viewingLinks}
                onFilesDropped={(paths, point) => {
                    // Файлы из проводника уходят в папку той панели, над которой их отпустили.
                    const target = point
                        ? document.elementsFromPoint(point.x, point.y).map(node => (node as HTMLElement).closest?.('[data-cg-pane]')).find(Boolean) as HTMLElement | undefined
                        : undefined;
                    const which = target?.dataset.cgPane ?? (secondPaneOn ? activePane : 'a');
                    if (which === 'b' && secondPaneOn && !paneRoot) return handleDropUpload(paths, pane.folderId);
                    return handleDropUpload(paths);
                }}
                onUploadClick={handleManualUpload}
            />

            <>
                {showMoveModal && moveRequest && (
                    <LazyFeatureBoundary><LazyMoveToFolderModal
                        folders={folders}
                        fileName={moveFileTarget?.name}
                        onClose={() => setMoveRequest(current => current === moveRequest ? null : current)}
                        canCopy={moveFileTarget?.is_multipart}
                        onSelect={(targetFolderId, copy) => {
                            if (moveRequest.ownerId !== accountId || !captureMutationScope()()) return;
                            if (moveRequest.files.some(file => file.is_multipart)) setMoveRequest(null);
                            void handleMoveFiles(moveRequest.files, targetFolderId, () => {
                                setSelectedIds([]);
                                setMoveRequest(current => current === moveRequest ? null : current);
                            }, false, copy);
                        }}
                        activeFolderId={sourceFolder(moveRequest.files[0], activeFolderId)}
                        key={`move:${moveRequest.ownerId}`}
                    /></LazyFeatureBoundary>
                )}
                {playingFile && (
                    <LazyFeatureBoundary key={`media:${previewFileKey(playingFile)}`}>
                        <LazyMediaPlayer
                            file={playingFile}
                            onClose={() => setPlayingFile(null)}
                            onPlayFile={file => handlePreview(file, previewContextFiles)}
                            onNext={handleNextPreview}
                            onPrev={handlePrevPreview}
                            currentIndex={previewContextIndex}
                            totalItems={previewContextFiles.length}
                            activeFolderId={sourceFolder(playingFile, activeFolderId)}
                            localPath={localPreview?.key === previewFileKey(playingFile) ? localPreview.path : undefined}
                        />
                    </LazyFeatureBoundary>
                )}
                {pdfFile && (
                    <LazyFeatureBoundary key={`pdf:${previewFileKey(pdfFile)}`}>
                        <LazyPdfViewer
                            file={pdfFile}
                            onClose={() => setPdfFile(null)}
                            onNext={handleNextPreview}
                            onPrev={handlePrevPreview}
                            currentIndex={previewContextIndex}
                            totalItems={previewContextFiles.length}
                            activeFolderId={sourceFolder(pdfFile, activeFolderId)}
                            localPath={localPreview?.key === previewFileKey(pdfFile) ? localPreview.path : undefined}
                        />
                    </LazyFeatureBoundary>
                )}
                {showRemoteUpload && (
                    <LazyFeatureBoundary>
                        <RemoteUploadModal
                            isOpen={showRemoteUpload}
                            onClose={() => setShowRemoteUpload(false)}
                            folders={folders}
                            onUpload={handleUrlUpload}
                            key="remote-upload-modal"
                        />
                    </LazyFeatureBoundary>
                )}
            </>

            {lay.statusBar === 'top' && (
                <StatusBar files={paneB ? paneFiles : shownFiles} selected={activeSelection}
                    folderName={paneB ? folderName(pane.folderId, folders) : currentViewName}
                    extra={<>{isSyncing && <span>{tr('refresh')}…</span>}{uploadQueue.some(item => item.status === 'uploading') && <span>↑ {uploadQueue.filter(item => item.status === 'uploading').length}</span>}{downloadQueue.some(item => item.status === 'downloading') && <span>↓ {downloadQueue.filter(item => item.status === 'downloading').length}</span>}</>} />
            )}
            <CloudButton
                uploading={packingJobs.some(job => job.state === 'packing') || uploadQueue.some(item => ['uploading', 'encrypting', 'verifying'].includes(item.status))}
                downloading={downloadQueue.some(item => ['downloading', 'decrypting', 'verifying'].includes(item.status))}
                active={packingJobs.filter(job => job.state === 'packing').length + uploadQueue.filter(item => !['success', 'error', 'cancelled'].includes(item.status)).length
                    + downloadQueue.filter(item => !['success', 'error', 'cancelled'].includes(item.status)).length}
                open={transfersOpen}
                onClick={() => setTransfersOpen(value => !value)}
            />
            <ToolZoneBar zone="title" tools={tools} />
            <TitleTabs
                current={{ folderId: activeFolderId, view: rootView ? 'root' : activeSmartView }}
                labelOf={tabLabel}
                onOpen={openTabLocation}
            />
            <ToolZoneBar zone="top" tools={tools} className="cg-toolbar" />
            <div className="cg-workspace">
                <ToolZoneBar zone="left" tools={tools} vertical className="cg-toolbar side" />
                {lay.sidebar === 'left' && !narrow && (
                    <div className="cg-sidebar-slot">
                        {panelEditBar(tr('panelSidebar'), lay.sidebar, sideOptions, value => layout.set(p => ({ ...p, sidebar: value as PanelSide })))}
                <Sidebar
                    ownerId={accountId}
                    folders={folders}
                    groups={groups}
                    activeFolderId={secondPaneOn && activePane === 'b' ? pane.folderId : activeFolderId}
                    setActiveFolderId={openFromSidebar}
                    onDelete={handleFolderDelete}
                    onRename={(id, name) => setRenameFolder({ id, name })}
                    onToggleVisibility={async (id, _name, isPublic) => {
                        try {
                            await handleFolderToggleVisibility(id, !isPublic);
                            queryClient.invalidateQueries({ queryKey: ['folders'] });
                        } catch { /* toast handled in hook */ }
                    }}
                    onExportInvite={async (id, _name) => {
                        try {
                            const info = await handleExportFolderInvite(id);
                            try {
                                await copyToClipboard(info.link);
                                toast.success(i18n.t('navigation_copy.invite_copied', { link: info.link }));
                            } catch (e) {
                                toast.error(i18n.t('navigation_copy.clipboard_error', { error: String(e) }));
                            }
                        } catch { /* backend error already toasted in hook */ }
                    }}
                    onCreate={handleCreateFolder}
                    isSyncing={isSyncing}
                    isConnected={isConnected}
                    onSync={() => void handleManualSync()}
                    onLogout={handleLogout}
                    bandwidth={accountingUnavailable ? null : bandwidth ?? null}
                    accountingUnavailable={accountingUnavailable}
                    onAssignFolderToGroup={handleAssignFolderToGroup}
                    onCreateGroup={handleCreateGroup}
                    onUpdateGroup={handleUpdateGroup}
                    onDeleteGroup={handleDeleteGroup}
                    createFolderRequest={createFolderRequest}
                    activeSmartView={secondPaneOn && activePane === 'b' ? null : activeSmartView}
                    onSmartViewChange={view => { setLinksOwner(null); setRootView(false); setTagFilter([]); setActiveSmartView(view); }}
                    width={lay.sidebarWidth}
                    side={(lay.sidebar as PanelSide) === 'right' ? 'right' : 'left'}
                />
                        <div className="cg-resize-edge" data-side="left" onPointerDown={event => beginResize(event, 'sidebar')} />
                    </div>
                )}
                {narrow && lay.sidebar !== 'hidden' && (
                <Sidebar
                    ownerId={accountId}
                    folders={folders}
                    groups={groups}
                    activeFolderId={secondPaneOn && activePane === 'b' ? pane.folderId : activeFolderId}
                    setActiveFolderId={openFromSidebar}
                    onDelete={handleFolderDelete}
                    onRename={(id, name) => setRenameFolder({ id, name })}
                    onToggleVisibility={async (id, _name, isPublic) => {
                        try {
                            await handleFolderToggleVisibility(id, !isPublic);
                            queryClient.invalidateQueries({ queryKey: ['folders'] });
                        } catch { /* toast handled in hook */ }
                    }}
                    onExportInvite={async (id, _name) => {
                        try {
                            const info = await handleExportFolderInvite(id);
                            try {
                                await copyToClipboard(info.link);
                                toast.success(i18n.t('navigation_copy.invite_copied', { link: info.link }));
                            } catch (e) {
                                toast.error(i18n.t('navigation_copy.clipboard_error', { error: String(e) }));
                            }
                        } catch { /* backend error already toasted in hook */ }
                    }}
                    onCreate={handleCreateFolder}
                    isSyncing={isSyncing}
                    isConnected={isConnected}
                    onSync={() => void handleManualSync()}
                    onLogout={handleLogout}
                    bandwidth={accountingUnavailable ? null : bandwidth ?? null}
                    accountingUnavailable={accountingUnavailable}
                    onAssignFolderToGroup={handleAssignFolderToGroup}
                    onCreateGroup={handleCreateGroup}
                    onUpdateGroup={handleUpdateGroup}
                    onDeleteGroup={handleDeleteGroup}
                    createFolderRequest={createFolderRequest}
                    activeSmartView={secondPaneOn && activePane === 'b' ? null : activeSmartView}
                    onSmartViewChange={view => { setLinksOwner(null); setRootView(false); setTagFilter([]); setActiveSmartView(view); }}
                    width={lay.sidebarWidth}
                    side={(lay.sidebar as PanelSide) === 'right' ? 'right' : 'left'}
                />
                )}
                {infoOn && lay.info === 'left' && (
                <aside className="cg-info-panel" style={{ width: lay.infoWidth }}>
                    {panelEditBar(tr('panelInfo'), lay.info, sideOptions, value => layout.set(p => ({ ...p, info: value as PanelSide })))}
                    <div className="cg-resize-edge" data-side={lay.info} onPointerDown={event => beginResize(event, 'info')} />
                    <InfoPanel
                        files={paneB ? paneFiles : shownFiles}
                        selected={activeSelection}
                        folderId={activePaneFolder}
                        folderLabel={!paneB && activeSmartView ? currentViewName : undefined}
                        folders={folders}
                        onOpen={file => (file.type === 'folder' ? (paneB ? goFolderB(file.id) : goFolderA(file.id)) : handlePreview(file, paneB ? paneFiles : shownFiles))}
                        onDownload={files => files.forEach(file => void queueDownload(file.id, file.name, sourceFolder(file, activePaneFolder), file.size, file.encryption_state ?? file.encryption?.state))}
                        onTags={files => openTags(files, activePaneFolder)}
                        onCopyLink={files => copyLinks(files, activePaneFolder)}
                    />
                </aside>
                )}
                <section aria-label={currentViewName} className={`cg-panes${lay.secondPane === 'bottom' ? ' vertical' : ''}`}>
                    <div data-cg-pane="a" className={`cg-pane${secondPaneOn && activePane === 'a' ? ' active' : ''}`} style={{ flex: secondPaneOn ? `${lay.paneSplit} 1 0` : '1 1 0' }} onPointerDownCapture={() => setActivePane('a')}>
                        <TopBar
                            breadcrumb={<Breadcrumb folders={folders} folderId={activeSmartView ? null : activeFolderId} label={rootView ? tr('allFolders') : activeSmartView ? currentViewName : undefined} onNavigate={goFolderA} onRoot={goRootA} />}
                            extra={<TagFilter value={tagFilter} onChange={setTagFilter} />}
                            linkTools={viewingLinks ? <div className="flex min-w-0 flex-1 items-center gap-2" ref={setLinkToolbar} /> : null}
                            tabs={savedMessages && <SavedMessagesTabs links={viewingLinks} onChange={links => {
                                if (links) {
                                    clearSelection();
                                    setInternalDrag(null);
                                    setPendingGuideAction(null);
                                    setGuideActionBusy(false);
                                }
                                setLinksOwner(links ? accountId : null);
                            }} />}
                            currentFolderName={currentViewName}
                            viewMode={viewingLinks ? linkView : viewMode}
                            setViewMode={viewingLinks ? setLinkView : setViewMode}
                            cardScale={cardScale}
                            onCardScaleChange={setCardScale}
                            sortField={sortField}
                            sortDirection={sortDirection}
                            onSortChange={handleSortChange}
                            searchTerm={searchTerm}
                            onSearchChange={setSearchTerm}
                            searchFilters={searchFilters}
                            onSearchFiltersChange={setSearchFilters}
                        />
                        {savedMessages && <div id="saved-links-panel" role="tabpanel" aria-labelledby="saved-links-tab"
                            className={viewingLinks ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
                            {viewingLinks && linkToolbar && <LazyFeatureBoundary nonModal>
                                <LazySavedLinks key={accountId} ownerId={accountId} connected={isConnected} toolbar={linkToolbar} view={linkView} />
                            </LazyFeatureBoundary>}
                        </div>}
                        {/* Keep the file virtualizer and its scroll position while Links is open. */}
                        <div className={viewingLinks ? 'hidden' : 'contents'} inert={viewingLinks}
                            {...(savedMessages ? { role: 'tabpanel', id: 'saved-files-panel', 'aria-labelledby': 'saved-files-tab' } : {})}>
                        {!search.enabled && filteringFiles && (
                            <div className="px-3 pb-0 pt-3">
                                <h2 className="text-ui font-medium text-app-text-secondary">
                                    {displayedFiles.length.toLocaleString()} result{displayedFiles.length === 1 ? '' : 's'}{searchTerm.trim() ? <> for <span className="text-app-accent">"{searchTerm}"</span></> : null}
                                </h2>
                            </div>
                        )}
                        {insightSummary?.scope === fileLoadScope && !insightSummary.complete && <p role="status" className="px-3 text-xs text-app-text-secondary">{t('workspace.search_partial', { count: insightSummary.count })}</p>}
                        {search.enabled && (
                            <div className="flex items-center gap-2 px-3 text-ui text-app-text-secondary">
                                {search.error ? <span role="alert">{t('workspace.error_operation')}</span> :
                                    <span role="status">{search.busy ? t('common.loading') :
                                        !displayedFiles.length && search.complete && !search.more ? t('workspace.no_matches') :
                                        t(search.complete ? 'workspace.search_complete' : 'workspace.search_partial', { count: search.total }) + (search.offline ? ' · ' + t('settings.offline') : '')}</span>}
                                {(search.more || search.error) && <button type="button" className="quiet-control" disabled={search.busy} onClick={search.request}>
                                    {t(search.error ? 'common.retry' : 'workspace.show_more')}
                                </button>}
                            </div>
                        )}
                        <FileExplorer
                            key={accountId ?? 'signed-out'}
                            folders={folders}
                            files={shownFiles}
                            loading={search.enabled ? search.busy && !displayedFiles.length : isLoading && allFiles.length === 0}
                            error={search.enabled ? null : error}
                            showEmptyFolder={!filteringFiles && !search.enabled}
                            viewMode={viewMode}
                            selectedIds={selectedIds}
                            activeFolderId={activeFolderId}
                            onFileClick={handleFileClick}
                            onDelete={handleDelete}
                            onDownload={(file) => queueDownload(file.id, file.name, sourceFolder(file, activeFolderId), file.size, file.encryption_state ?? file.encryption?.state)}
                            onPreview={handlePreview}
                            onManualUpload={handleManualUpload}
                            onFolderUpload={handleFolderUpload}
                            showFolderUpload={settings.zipFolders}
                            onToggleSelection={handleToggleSelection}
                            onShare={setShareFile}
                            onRename={handleRename}
                            onFileMove={handleFileMove}
                            cardScale={cardScale}
                            sortField={sortField}
                            sortDirection={sortDirection}
                            onSortChange={handleSortChange}
                            onToggleFavorite={(file) => void updateActivityFlag(file, 'favorite')}
                            onTogglePinned={(file) => void updateActivityFlag(file, 'pinned')}
                            syncProgress={search.enabled ? undefined : folderSyncProgress}
                            selectionDisabled={isCrossFolderView}
                            onTags={file => openTags(selectedIds.includes(file.id) ? selectedA : [file], activeFolderId)}
                            onCopyLink={file => copyLinks(selectedIds.includes(file.id) ? selectedA : [file], activeFolderId)}
                            onCopyToPane={secondPaneOn ? file => void transferToPane('copy', selectedIds.includes(file.id) ? selectedA : [file], activeFolderId, pane.folderId) : undefined}
                            onMoveToPane={secondPaneOn ? file => void transferToPane('move', selectedIds.includes(file.id) ? selectedA : [file], activeFolderId, pane.folderId) : undefined}
                            backgroundMenu={backgroundMenu(false)}
                            dropFolderId={isCrossFolderView ? undefined : activeFolderId}
                            dropId="pane-main"
                        />
                        </div>
                    </div>
                    {secondPaneOn && (
                        <>
                            <div className="cg-pane-splitter" onPointerDown={event => beginResize(event, 'split')} />
                            <div data-cg-pane="b" className={`cg-pane${activePane === 'b' ? ' active' : ''}`} style={{ flex: `${1 - lay.paneSplit} 1 0` }} onPointerDownCapture={() => setActivePane('b')}>
                                {panelEditBar(tr('panelSecond'), lay.secondPane, [{ value: 'right', label: tr('sideRight') }, { value: 'bottom', label: tr('sideBottom') }, { value: 'off', label: tr('sideOff') }], value => layout.set(p => ({ ...p, secondPane: value as 'right' | 'bottom' | 'off' })))}
                                <header className="cg-pane-header">
                                    <div className="cg-breadcrumb-wrap"><Breadcrumb folders={folders} folderId={pane.folderId} label={paneRoot ? tr('allFolders') : undefined} onNavigate={goFolderB} onRoot={() => { setPaneRoot(true); pane.setSelectedIds([]); }} /></div>
                                </header>
                                <FileExplorer
                                    key={`second:${accountId ?? 'signed-out'}`}
                                    folders={folders}
                                    files={paneFiles}
                                    loading={!paneRoot && pane.isLoading && paneFiles.length === 0}
                                    error={pane.error}
                                    viewMode={viewMode}
                                    selectedIds={pane.selectedIds}
                                    activeFolderId={pane.folderId}
                                    onFileClick={(event, file, ordered) => { if (file.type === 'folder') goFolderB(file.id); else pane.click(event, file, ordered); }}
                                    onDelete={pane.ops.handleDelete}
                                    onDownload={file => queueDownload(file.id, file.name, sourceFolder(file, pane.folderId), file.size, file.encryption_state ?? file.encryption?.state)}
                                    onPreview={(file, ordered) => handlePreview(file, ordered ?? paneFiles)}
                                    onManualUpload={handleManualUpload}
                                    onFolderUpload={handleFolderUpload}
                                    showFolderUpload={false}
                                    onToggleSelection={id => pane.setSelectedIds(ids => (ids.includes(id) ? ids.filter(other => other !== id) : [...ids, id]))}
                                    onShare={setShareFile}
                                    onRename={handleRename}
                                    onFileMove={handleFileMove}
                                    cardScale={cardScale}
                                    sortField={sortField}
                                    sortDirection={sortDirection}
                                    onSortChange={handleSortChange}
                                    onToggleFavorite={file => void updateActivityFlag(file, 'favorite')}
                                    onTogglePinned={file => void updateActivityFlag(file, 'pinned')}
                                    onTags={file => openTags(pane.selectedIds.includes(file.id) ? selectedB : [file], pane.folderId)}
                                    onCopyLink={file => copyLinks(pane.selectedIds.includes(file.id) ? selectedB : [file], pane.folderId)}
                                    onCopyToPane={file => void transferToPane('copy', pane.selectedIds.includes(file.id) ? selectedB : [file], pane.folderId, activeSmartView ? null : activeFolderId)}
                                    onMoveToPane={file => void transferToPane('move', pane.selectedIds.includes(file.id) ? selectedB : [file], pane.folderId, activeSmartView ? null : activeFolderId)}
                                    backgroundMenu={backgroundMenu(true)}
                                    dropFolderId={paneRoot ? undefined : pane.folderId}
                                    dropId="pane-second"
                                />
                            </div>
                        </>
                    )}
                </section>
                {infoOn && lay.info === 'right' && (
                <aside className="cg-info-panel" style={{ width: lay.infoWidth }}>
                    {panelEditBar(tr('panelInfo'), lay.info, sideOptions, value => layout.set(p => ({ ...p, info: value as PanelSide })))}
                    <div className="cg-resize-edge" data-side={lay.info} onPointerDown={event => beginResize(event, 'info')} />
                    <InfoPanel
                        files={paneB ? paneFiles : shownFiles}
                        selected={activeSelection}
                        folderId={activePaneFolder}
                        folderLabel={!paneB && activeSmartView ? currentViewName : undefined}
                        folders={folders}
                        onOpen={file => (file.type === 'folder' ? (paneB ? goFolderB(file.id) : goFolderA(file.id)) : handlePreview(file, paneB ? paneFiles : shownFiles))}
                        onDownload={files => files.forEach(file => void queueDownload(file.id, file.name, sourceFolder(file, activePaneFolder), file.size, file.encryption_state ?? file.encryption?.state))}
                        onTags={files => openTags(files, activePaneFolder)}
                        onCopyLink={files => copyLinks(files, activePaneFolder)}
                    />
                </aside>
                )}
                {lay.sidebar === 'right' && !narrow && (
                    <div className="cg-sidebar-slot">
                        {panelEditBar(tr('panelSidebar'), lay.sidebar, sideOptions, value => layout.set(p => ({ ...p, sidebar: value as PanelSide })))}
                        <div className="cg-resize-edge" data-side="right" onPointerDown={event => beginResize(event, 'sidebar')} />
                <Sidebar
                    ownerId={accountId}
                    folders={folders}
                    groups={groups}
                    activeFolderId={secondPaneOn && activePane === 'b' ? pane.folderId : activeFolderId}
                    setActiveFolderId={openFromSidebar}
                    onDelete={handleFolderDelete}
                    onRename={(id, name) => setRenameFolder({ id, name })}
                    onToggleVisibility={async (id, _name, isPublic) => {
                        try {
                            await handleFolderToggleVisibility(id, !isPublic);
                            queryClient.invalidateQueries({ queryKey: ['folders'] });
                        } catch { /* toast handled in hook */ }
                    }}
                    onExportInvite={async (id, _name) => {
                        try {
                            const info = await handleExportFolderInvite(id);
                            try {
                                await copyToClipboard(info.link);
                                toast.success(i18n.t('navigation_copy.invite_copied', { link: info.link }));
                            } catch (e) {
                                toast.error(i18n.t('navigation_copy.clipboard_error', { error: String(e) }));
                            }
                        } catch { /* backend error already toasted in hook */ }
                    }}
                    onCreate={handleCreateFolder}
                    isSyncing={isSyncing}
                    isConnected={isConnected}
                    onSync={() => void handleManualSync()}
                    onLogout={handleLogout}
                    bandwidth={accountingUnavailable ? null : bandwidth ?? null}
                    accountingUnavailable={accountingUnavailable}
                    onAssignFolderToGroup={handleAssignFolderToGroup}
                    onCreateGroup={handleCreateGroup}
                    onUpdateGroup={handleUpdateGroup}
                    onDeleteGroup={handleDeleteGroup}
                    createFolderRequest={createFolderRequest}
                    activeSmartView={secondPaneOn && activePane === 'b' ? null : activeSmartView}
                    onSmartViewChange={view => { setLinksOwner(null); setRootView(false); setTagFilter([]); setActiveSmartView(view); }}
                    width={lay.sidebarWidth}
                    side={(lay.sidebar as PanelSide) === 'right' ? 'right' : 'left'}
                />
                    </div>
                )}
                <ToolZoneBar zone="right" tools={tools} vertical className="cg-toolbar side" />
            </div>
            <ToolZoneBar zone="bottom" tools={tools} className="cg-toolbar bottom" />
            {lay.statusBar === 'bottom' && (
                <>
                    {editingLayout && panelEditBar(tr('panelStatus'), lay.statusBar, [{ value: 'top', label: tr('sideTop') }, { value: 'bottom', label: tr('sideBottom') }, { value: 'hidden', label: tr('sideHidden') }], value => layout.set(p => ({ ...p, statusBar: value as 'top' | 'bottom' | 'hidden' })))}
                <StatusBar files={paneB ? paneFiles : shownFiles} selected={activeSelection}
                    folderName={paneB ? folderName(pane.folderId, folders) : currentViewName}
                    extra={<>{isSyncing && <span>{tr('refresh')}…</span>}{uploadQueue.some(item => item.status === 'uploading') && <span>↑ {uploadQueue.filter(item => item.status === 'uploading').length}</span>}{downloadQueue.some(item => item.status === 'downloading') && <span>↓ {downloadQueue.filter(item => item.status === 'downloading').length}</span>}</>} />
                </>
            )}
                {transferCenterRequested.current && (
                    <LazyFeatureBoundary nonModal>
                        <LazyTransferCenter
                            openRequest={transferCenterOpenRequest}
                            open={transfersOpen}
                            onClose={() => setTransfersOpen(false)}
                            strictOrder={settings.strictUploadOrder}
                            uploads={uploadQueue}
                            downloads={downloadQueue}
                            folders={folders}
                            onClearUploads={clearUploads}
                            onCancelUploads={cancelUploads}
                            onPauseUploads={pauseUploads}
                            onResumeUploads={resumeUploads}
                            onCancelUpload={cancelUploadItem}
                            onRetryUpload={retryUploadItem}
                            onRetryFailedUploads={() => void retryFailedUploads()}
                            retryingFailedUploads={retryingFailedUploads}
                            onClearDownloads={clearDownloads}
                            onCancelDownloads={cancelDownloads}
                            onPauseDownloads={pauseDownloads}
                            onResumeDownloads={resumeDownloads}
                            onCancelDownload={cancelDownloadItem}
                            onRetryDownload={retryDownloadItem}
                        />
                    </LazyFeatureBoundary>
                )}
            <LayoutEditPalette tools={tools} />
            {tagDialog && <TagDialog targets={tagDialog.targets} title={tagDialog.title} onClose={() => setTagDialog(null)} />}

            {workspaceKeys !== null && <LazyFeatureBoundary><LazyWorkspaceHub folders={folders} initialKeys={workspaceKeys} initialTab={workspaceInitialTab} initialQuery={workspaceInitialQuery}
                onClose={() => { setWorkspaceKeys(null); setGuideActionBusy(false); }}
                onOpen={(file, orderedFiles, localPath) => handlePreview(file, orderedFiles, localPath)}
                onFolder={id => { setWorkspaceKeys(null); setGuideActionBusy(false); setLinksOwner(null); setActiveSmartView(null); setActiveFolderId(id); }} /></LazyFeatureBoundary>}

            {previewFile && (
                <LazyFeatureBoundary key={`preview:${previewFileKey(previewFile)}`}>
                    <LazyPreviewModal
                        file={previewFile}
                        onDownload={() => queueDownload(previewFile.id, previewFile.name, sourceFolder(previewFile, activeFolderId), previewFile.size, previewFile.encryption_state ?? previewFile.encryption?.state)}
                        activeFolderId={sourceFolder(previewFile, activeFolderId)}
                        localPath={localPreview?.key === previewFileKey(previewFile) ? localPreview.path : undefined}
                        onClose={() => setPreviewFile(null)}
                        onNext={handleNextPreview}
                        onPrev={handlePrevPreview}
                        currentIndex={previewContextIndex}
                        totalItems={previewContextFiles.length}
                        nextFile={previewNeighbors.nextFile}
                        prevFile={previewNeighbors.prevFile}
                    />
                </LazyFeatureBoundary>
            )}

            {archiveViewFile && (
                <LazyFeatureBoundary key={`archive:${previewFileKey(archiveViewFile)}`}>
                    <LazyArchiveViewerModal
                        file={archiveViewFile}
                        activeFolderId={sourceFolder(archiveViewFile, activeFolderId)}
                        folders={folders}
                        onClose={() => setArchiveViewFile(null)}
                        onNext={handleNextPreview}
                        onPrev={handlePrevPreview}
                        currentIndex={previewContextIndex}
                        totalItems={previewContextFiles.length}
                        nextFile={previewNeighbors.nextFile}
                        prevFile={previewNeighbors.prevFile}
                    />
                </LazyFeatureBoundary>
            )}


            {settingsModuleRequested.current && (
                <LazyFeatureBoundary>
                    <LazySettingsModal
                        ownerId={accountId}
                        isOpen={showSettings}
                        onClose={() => { setShowSettings(false); setFocusSupporter(false); setGuideActionBusy(false); }}
                        initialTab={settingsInitialTab}
                        focusSupporter={focusSupporter}
                    />
                </LazyFeatureBoundary>
            )}

            {showShortcuts && <LazyFeatureBoundary><LazyKeyboardShortcutsDialog onClose={() => setShowShortcuts(false)} /></LazyFeatureBoundary>}

            {settingsLoaded && supporterStatus.state !== 'loading' && !settings.driveTourSeen && (
                <LazyFeatureBoundary>
                    <LazyDriveConceptTour
                        onFinish={() => updateSetting('driveTourSeen', true)}
                        onSkip={dismissFirstFileGuide}
                        onOpenHelp={openHelpFromGuide}
                    />
                </LazyFeatureBoundary>
            )}

            {settingsLoaded && settings.driveTourSeen && accountId && guideProgress && !guideProgress.dismissed && !guideActionBusy && (
                <LazyFeatureBoundary>
                    <LazyFirstFileGuide
                        progress={guideProgress}
                        recovery={guideRecovery?.kind}
                        retryAt={guideRecovery?.retryAt}
                        actionPending={guideActionBusy}
                        onUpload={handleFirstFileGuideUpload}
                        onDownload={() => runFirstFileGuideAction('download')}
                        onOpen={() => runFirstFileGuideAction('open')}
                        onDismiss={dismissFirstFileGuide}
                        onHelp={openHelpFromGuide}
                        onOpenProxySettings={() => openGuideSettings('proxy')}
                        onOpenEncryptionSettings={() => openGuideSettings('encryption')}
                        onOpenDeviceStorage={() => openGuideWorkspace('storage')}
                        onReviewLibrary={() => openGuideWorkspace('library', guideRecovery?.search ?? '')}
                        onOpenTransfers={openGuideTransfers}
                    />
                </LazyFeatureBoundary>
            )}

            {showHelp && <LazyFeatureBoundary><LazyHelpCenterDialog onClose={() => setShowHelp(false)} onResumeGuide={resumeFirstFileGuide} /></LazyFeatureBoundary>}

            {shareFile && shareOwnerId && (
                <LazyFeatureBoundary>
                    <LazyShareDialog
                        ownerId={shareOwnerId}
                        file={shareFile}
                        onClose={() => setShareFile(null)}
                        folders={folders}
                        activeFolderId={activeFolderId}
                        onOpenSettings={() => { setShareFile(null); setSettingsInitialTab('webdav'); setShowSettings(true); }}
                    />
                </LazyFeatureBoundary>
            )}

            {renameFolder && (
                <LazyFeatureBoundary>
                    <LazyRenameFolderModal
                        folderId={renameFolder.id}
                        currentName={renameFolder.name}
                        onRename={handleFolderRename}
                        onClose={() => setRenameFolder(null)}
                    />
                </LazyFeatureBoundary>
            )}

            {renameFileTarget && (
                <LazyFeatureBoundary><LazyRenameFileModal
                    fileName={renameFileTarget.name}
                    localOnly={renameKind(renameFileTarget) === 'alias'}
                    onRename={handleRenameSubmit}
                    onClose={() => setRenameRequest(current => current === renameRequest ? null : current)}
                /></LazyFeatureBoundary>
            )}

            {bulkShareLinks && (
                <LazyFeatureBoundary>
                    <LazyBulkShareResults
                        links={bulkShareLinks}
                        loading={bulkShareLoading}
                        copied={bulkShareCopied}
                        onClose={() => setBulkShareLinks(null)}
                        onCopy={handleCopyBulkLink}
                        onShare={handleNativeShareBulkLink}
                    />
                </LazyFeatureBoundary>
            )}
                <DragOverlay dropAnimation={null}>
                    {internalDrag && internalDrag.ownerId === accountId && (
                        <div className="flex max-w-xs items-center gap-2 rounded-lg border border-app-accent/40 bg-app-surface px-3 py-2 text-sm font-medium text-app-text shadow-2xl">
                            <Files className="h-4 w-4 shrink-0 text-app-accent" />
                            <span className="truncate"><bdi dir="auto">{sanitizeDisplayName(internalDrag.label)}</bdi></span>
                            {internalDrag.fileIds.length > 1 && (
                                <span className="rounded-full bg-app-accent px-1.5 py-0.5 text-[10px] font-bold text-app-accent-contrast">
                                    {internalDrag.fileIds.length}
                                </span>
                            )}
                        </div>
                    )}
                </DragOverlay>
            </div>
        </DndContext>
    );
}
