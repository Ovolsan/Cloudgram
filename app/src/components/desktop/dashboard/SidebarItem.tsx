import { sanitizeDisplayName } from '../../../utils/displayName';
import { useState } from 'react';
import { MoreVertical, Globe, Pencil, Trash2, EyeOff, Eye, Link, FolderOpen, Columns2, Tag, Layers } from 'lucide-react';
import { RadialMenu } from '../../../cloudgram/RadialMenu';
import { TagChips, TagDialog } from '../../../cloudgram/TagUi';
import { tr } from '../../../cloudgram/strings';
import { useTranslation } from 'react-i18next';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

import { FolderGroup } from '../../../types';
import { useSidebarFolderMenu } from './useSidebarFolderMenu';

export function sidebarRowClass(active: boolean, collapsed: boolean) {
    return `quiet-control flex min-h-8 w-full items-center text-start text-ui ${collapsed ? 'justify-center' : 'gap-2.5 px-2.5'} ${active
        ? 'bg-app-selected font-semibold text-[color:color-mix(in_srgb,var(--color-app-accent)_70%,var(--color-app-text))]'
        : 'font-medium text-app-text-secondary hover:text-app-text'}`;
}

interface SidebarItemProps {
    icon: React.ElementType;
    color?: string;
    label: string;
    active: boolean;
    onClick: () => void;
    onDelete?: () => void;
    folderId: number | null;
    isPublic?: boolean;
    onRename?: () => void;
    onToggleVisibility?: () => void;
    onExportInvite?: () => void;
    collapsed?: boolean;
    groups?: FolderGroup[];
    onAssignFolderToGroup?: (folderId: number, groupId: number | null) => void;
}

/**
 * Sortable sidebar folder and drop target for pointer/keyboard file moves.
 */
export function SidebarItem({
    icon: Icon, color, label, active = false, onClick, onDelete, folderId, isPublic, onRename, onToggleVisibility, onExportInvite, collapsed = false,
    groups = [], onAssignFolderToGroup
}: SidebarItemProps) {
    const { t } = useTranslation();

    const {
        attributes,
        listeners,
        setNodeRef,
        transform,
        transition,
        isDragging,
        isOver,
        active: dragActive,
    } = useSortable({
        id: folderId !== null ? `folder-${folderId}` : 'saved-messages',
        data: { kind: 'sidebar-folder', folderId },
        disabled: folderId === null ? { draggable: true, droppable: false } : false,
    });

    const style = folderId !== null ? {
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.4 : undefined,
    } : undefined;

    const hasFolderActions = onDelete && folderId !== null;
    const [tagging, setTagging] = useState(false);
    const {
        menuPosition,
        triggerRef,
        openFromTrigger,
        openFromContextMenu,
        runAndClose,
    } = useSidebarFolderMenu(Boolean(hasFolderActions));
    const isFileDragOver = isOver && dragActive?.data.current?.kind === 'telegram-files';
    const dragCount = Array.isArray(dragActive?.data.current?.fileIds)
        ? dragActive.data.current.fileIds.length
        : 0;

    return (
        <div
            ref={setNodeRef}
            style={style}
            {...attributes}
            {...listeners}
            aria-disabled={undefined}
            role={hasFolderActions && !collapsed ? 'group' : attributes.role}
            aria-label={label}
            aria-current={active ? 'page' : undefined}
            onKeyDown={event => {
                if (event.target !== event.currentTarget) return;
                if (!dragActive && (event.key === 'Enter' || (folderId === null && event.key === ' '))) {
                    event.preventDefault();
                    onClick();
                } else {
                    listeners?.onKeyDown?.(event);
                }
            }}
            onClick={onClick}
            title={label}
            onContextMenu={openFromContextMenu}
            className={`${sidebarRowClass(active || isFileDragOver, collapsed)} group cursor-pointer select-none ${isFileDragOver ? 'ring-2 ring-app-accent' : ''}`}
        >
            <Icon
                className={`h-4 w-4 shrink-0 ${folderId !== null ? 'fill-current text-app-accent' : ''}`}
                fillOpacity={0.14}
                style={color ? { color } : undefined}
            />
            {!collapsed && <span className="flex-1 truncate text-start"><bdi dir="auto">{label}</bdi></span>}
            {!collapsed && folderId !== null && <TagChips target={{ kind: 'folder', folderId }} max={2} />}
            {isFileDragOver && dragCount > 1 && (
                <span className="flex-shrink-0 px-1.5 py-0.5 bg-telegram-primary text-white text-[10px] font-bold rounded-full leading-none min-w-[18px] text-center">
                    {dragCount}
                </span>
            )}
            {isPublic && !collapsed && (
                <Globe className="h-3 w-3 shrink-0 text-app-success" />
            )}
            {onDelete && !collapsed && (
                <button
                    type="button"
                    ref={triggerRef}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={openFromTrigger}
                    aria-expanded={!!menuPosition}
                    className="quiet-control flex h-7 w-7 shrink-0 items-center justify-center text-app-text-tertiary group-hover:text-app-text hover:bg-app-hover"
                    title={t('files.folder_settings')}
                    aria-label={t('files.folder_settings')}
                >
                    <MoreVertical className="h-3.5 w-3.5" />
                </button>
            )}

            {/* Круговое меню папки */}
            {menuPosition && (
                <RadialMenu x={menuPosition.x} y={menuPosition.y} title={label} onClose={() => runAndClose()} items={[
                    { id: 'open', label: tr('open'), icon: <FolderOpen className="h-4 w-4" />, onSelect: onClick },
                    ...(folderId !== null ? [{ id: 'pane', label: tr('secondPane'), icon: <Columns2 className="h-4 w-4" />, onSelect: () => window.dispatchEvent(new CustomEvent('cg-open-in-pane', { detail: { folderId } })) }] : []),
                    ...(onRename ? [{ id: 'rename', label: t('files.rename'), icon: <Pencil className="h-4 w-4" />, onSelect: onRename }] : []),
                    ...(folderId !== null ? [{ id: 'tags', label: tr('tags'), icon: <Tag className="h-4 w-4" />, onSelect: () => setTagging(true) }] : []),
                    ...(onToggleVisibility ? [{ id: 'visibility', label: isPublic ? t('files.make_private') : t('files.make_public'), icon: isPublic ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />, onSelect: onToggleVisibility }] : []),
                    ...(onExportInvite ? [{ id: 'invite', label: t('files.copy_link'), icon: <Link className="h-4 w-4" />, onSelect: onExportInvite }] : []),
                    ...(onAssignFolderToGroup && folderId !== null && groups.length > 0 ? [
                        { id: 'group-none', label: `${t('files.move_to_group')}: ${t('common.unassigned')}`, icon: <Layers className="h-4 w-4" />, onSelect: () => onAssignFolderToGroup(folderId, null) },
                        ...groups.map(group => ({ id: `group-${group.id}`, label: `${t('files.move_to_group')}: ${sanitizeDisplayName(group.name)}`, icon: <span className="cg-dot" style={{ background: group.color_hex }} />, onSelect: () => onAssignFolderToGroup(folderId, group.id) })),
                    ] : []),
                    ...(onDelete ? [{ id: 'delete', label: t('files.delete'), icon: <Trash2 className="h-4 w-4" />, danger: true, onSelect: onDelete }] : []),
                ]} />
            )}
            {tagging && folderId !== null && <TagDialog targets={[{ kind: 'folder', folderId }]} title={tr('tagsFor', { name: label })} onClose={() => setTagging(false)} />}
        </div>
    )
}
