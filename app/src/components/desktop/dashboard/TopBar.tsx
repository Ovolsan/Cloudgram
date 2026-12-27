import type { ReactNode } from 'react';
import { sanitizeDisplayName } from '../../../utils/displayName';
import { ArrowDown, ArrowUp, ArrowUpDown, LayoutGrid, List, SlidersHorizontal, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../../../context/SettingsContext';
import { Button, IconButton, MenuPanel, SearchField, Select } from '../../ui';
import type { SortDirection, SortField } from './FileExplorer';
import { DEFAULT_SEARCH_FILTERS, type FileSearchFilters } from '../../../services/fileSearch';
import { stopControlShortcuts, useTopBarController } from './useTopBarController';
import { tr } from '../../../cloudgram/strings';

const toolbarIcon = 'h-4 w-4';
const filterField = 'search-filter-field text-xs font-medium text-app-text-secondary';

interface TopBarProps {
    /** Адресная строка (путь к папке). */
    breadcrumb?: ReactNode;
    /** Дополнительные элементы справа от поиска (фильтр по тегам). */
    extra?: ReactNode;
    tabs?: ReactNode;
    linkTools?: ReactNode;
    currentFolderName: string;
    viewMode: 'grid' | 'list';
    setViewMode: (mode: 'grid' | 'list') => void;
    cardScale: number;
    onCardScaleChange: (scale: number) => void;
    sortField: SortField;
    sortDirection: SortDirection;
    onSortChange: (field: SortField) => void;
    searchTerm: string;
    onSearchChange: (term: string) => void;
    searchFilters: FileSearchFilters;
    onSearchFiltersChange: (filters: FileSearchFilters) => void;
}

/** Адресная строка файловой панели: путь, поиск, фильтры, сортировка и вид. */
export function TopBar({
    breadcrumb, extra, tabs, linkTools, currentFolderName: rawFolderName, viewMode, setViewMode, cardScale, onCardScaleChange,
    sortField, sortDirection, onSortChange, searchTerm, onSearchChange, searchFilters, onSearchFiltersChange,
}: TopBarProps) {
    const { t } = useTranslation();
    const { settings } = useSettings();
    const {
        showViewOptions, showSearchFilters, viewRef, filterRef, filterButtonRef, closeSearchFilters, onFilterKeyDown,
        toggleSearchFilters, toggleViewOptions,
    } = useTopBarController(settings.proxyEnabled, settings.proxyLiveStateEnabled);
    const hasSearchFilters = Object.entries(searchFilters).some(([key, value]) => value !== DEFAULT_SEARCH_FILTERS[key as keyof FileSearchFilters]);
    const currentFolderName = sanitizeDisplayName(rawFolderName);
    const searchScopeLabel = searchFilters.scope === 'all' ? t('workspace.all_folders') : currentFolderName;
    const searchLabel = tr('search', { name: searchScopeLabel });

    return (
        <header className="cg-pane-header relative" onClick={event => event.stopPropagation()} onKeyDown={stopControlShortcuts}>
            <div className="cg-breadcrumb-wrap">{breadcrumb}</div>
            {tabs}
            <div className="relative flex min-w-0 items-center gap-1" onKeyDown={onFilterKeyDown}>
                {linkTools || <>
                    <SearchField data-file-search aria-label={searchLabel} containerClassName="cg-search min-w-0" placeholder={searchLabel}
                        value={searchTerm} onChange={event => onSearchChange(event.target.value)} />
                    <IconButton ref={filterButtonRef} data-file-filter-trigger label={t('common.search_filters')} size="sm"
                        aria-haspopup="dialog" aria-controls={showSearchFilters ? 'search-filter-panel' : undefined}
                        data-active={hasSearchFilters} onClick={toggleSearchFilters} aria-expanded={showSearchFilters}
                        className={`search-filter-trigger ${hasSearchFilters ? 'text-app-accent' : ''}`}>
                        <SlidersHorizontal className={toolbarIcon} />
                    </IconButton>
                </>}
                {extra}
                {!linkTools && <div className="relative" ref={viewRef}>
                    <IconButton size="sm" label={t('ui_copy.sort_files')} onClick={toggleViewOptions} aria-expanded={showViewOptions}>
                        <ArrowUpDown className={toolbarIcon} />
                    </IconButton>
                    {showViewOptions && (
                        <MenuPanel className="file-sort-menu absolute end-0 top-9 z-30 w-64">
                            <div className="px-2 pb-2 pt-1 text-badge font-medium text-app-text-tertiary">{t('ui_copy.sort_files')}</div>
                            <div className="grid grid-cols-3 gap-1" role="group" aria-label={t('ui_copy.sort_files')}>
                                {(['name', 'size', 'date'] as const).map(field => (
                                    <button key={field} type="button" aria-pressed={sortField === field} onClick={() => onSortChange(field)} className={`quiet-control flex h-8 min-w-0 items-center justify-center gap-1 px-1.5 text-metadata font-medium ${sortField === field ? 'bg-app-selected text-app-accent' : 'text-app-text-secondary hover:text-app-text'}`}>
                                        <span className="truncate">{t(`common.${field}`)}</span>
                                        {sortField === field && (sortDirection === 'asc' ? <ArrowUp className="h-3 w-3 shrink-0" /> : <ArrowDown className="h-3 w-3 shrink-0" />)}
                                    </button>
                                ))}
                            </div>
                            {viewMode === 'grid' && <>
                                <div className="my-1 h-px bg-app-border-subtle" />
                                <div className="flex h-8 items-center gap-1 px-1">
                                    <IconButton size="xs" label="-" onClick={() => onCardScaleChange(Math.max(0.5, cardScale - 0.25))} disabled={cardScale <= 0.5}><ZoomOut className={toolbarIcon} /></IconButton>
                                    <input type="range" min="0.5" max="2" step="0.25" value={cardScale} onChange={event => onCardScaleChange(parseFloat(event.target.value))} className="h-1 min-w-0 flex-1 cursor-pointer" aria-label={t('ui_copy.thumbnail_size')} />
                                    <IconButton size="xs" label="+" onClick={() => onCardScaleChange(Math.min(2, cardScale + 0.25))} disabled={cardScale >= 2}><ZoomIn className={toolbarIcon} /></IconButton>
                                    <span className="w-9 text-end text-badge tabular-nums text-app-text-tertiary">{Math.round(cardScale * 100)}%</span>
                                </div>
                            </>}
                        </MenuPanel>
                    )}
                </div>}
                <div className="flex items-center" role="group" aria-label={`${t('files.switch_list')} / ${t('files.switch_grid')}`}>
                    {(['list', 'grid'] as const).map(mode => (
                        <IconButton key={mode} size="sm" label={t(mode === 'grid' ? 'files.switch_grid' : 'files.switch_list')} aria-pressed={viewMode === mode}
                            className={viewMode === mode ? 'text-app-accent' : ''} onClick={() => setViewMode(mode)}>
                            {mode === 'grid' ? <LayoutGrid className={toolbarIcon} /> : <List className={toolbarIcon} />}
                        </IconButton>
                    ))}
                </div>
                        {!linkTools && showSearchFilters && (
                            <div ref={filterRef} id="search-filter-panel" role="dialog" aria-label={t('common.search_filters')} className="quiet-menu search-filter-panel absolute end-0 top-full z-30 max-h-[calc(100dvh-12rem)]!">
                                <div className="flex items-center justify-between border-b border-app-border-subtle px-4 py-2">
                                    <span className="text-ui font-semibold text-app-text">{t('common.search_filters')}</span>
                                    <IconButton size="xs" label={t('common.close')} onClick={closeSearchFilters}><X className={toolbarIcon} /></IconButton>
                                </div>
                                <div className="grid gap-3 p-4">
                                    <label className={filterField}>{t('ui_copy.search_scope')}
                                        <Select value={searchFilters.scope} onChange={(event) => onSearchFiltersChange({ ...searchFilters, scope: event.target.value as FileSearchFilters['scope'] })} className="search-filter-select">
                                            <option value="folder">{t('ui_copy.current_scope')}</option>
                                            <option value="all">{t('ui_copy.global_scope')}</option>
                                        </Select>
                                    </label>
                                    <label className={filterField}>{t('workspace.file_type')}
                                        <Select value={searchFilters.type} onChange={(event) => onSearchFiltersChange({ ...searchFilters, type: event.target.value as FileSearchFilters['type'] })} className="search-filter-select">
                                            <option value="all">{t('workspace.types.all')}</option><option value="image">{t('workspace.types.image')}</option><option value="video">{t('workspace.types.video')}</option><option value="audio">{t('workspace.types.audio')}</option><option value="document">{t('workspace.types.document')}</option><option value="archive">{t('workspace.types.archive')}</option><option value="other">{t('workspace.types.other')}</option>
                                        </Select>
                                    </label>
                                    <label className={filterField}>{t('common.size')}
                                        <Select value={searchFilters.size} onChange={(event) => onSearchFiltersChange({ ...searchFilters, size: event.target.value as FileSearchFilters['size'] })} className="search-filter-select">
                                            <option value="any">{t('workspace.sizes.any')}</option><option value="small">{t('workspace.sizes.small')}</option><option value="medium">{t('workspace.sizes.medium')}</option><option value="large">{t('workspace.sizes.large')}</option>
                                        </Select>
                                    </label>
                                    <label className={filterField}>{t('common.date')}
                                        <Select value={searchFilters.date} onChange={(event) => onSearchFiltersChange({ ...searchFilters, date: event.target.value as FileSearchFilters['date'] })} className="search-filter-select">
                                            <option value="any">{t('workspace.dates.any')}</option><option value="7d">{t('workspace.dates.7d')}</option><option value="30d">{t('workspace.dates.30d')}</option><option value="1y">{t('workspace.dates.1y')}</option>
                                        </Select>
                                    </label>
                                    <label className={filterField}>{t('workspace.protection')}
                                        <Select aria-label={t('workspace.protection')} value={searchFilters.protection ?? 'any'} onChange={event => onSearchFiltersChange({ ...searchFilters, protection: event.target.value as FileSearchFilters['protection'] })} className="search-filter-select">
                                            <option value="any">{t('common.all')}</option><option value="plain">{t('workspace.protection_plain')}</option><option value="protected">{t('settings.protected')}</option><option value="locked">{t('workspace.protection_locked')}</option><option value="unlocked">{t('workspace.protection_unlocked')}</option>
                                        </Select>
                                    </label>
                                </div>
                                <div className="border-t border-app-border-subtle p-3">
                                    <Button className="w-full" onClick={() => onSearchFiltersChange(DEFAULT_SEARCH_FILTERS)}>{t('ui_copy.reset_filters')}</Button>
                                </div>
                            </div>
                        )}
            </div>
        </header>
    );
}
