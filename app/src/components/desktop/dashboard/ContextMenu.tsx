import { sanitizeDisplayName } from '../../../utils/displayName';
import { Eye, HardDrive, Trash2, FolderOpen, Pencil, Play, FileText, Link, Copy, ArrowRightLeft, Star, Pin, Tag, LayoutList, ClipboardCopy, Columns2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { TelegramFile, TelegramFolder } from '../../../types';
import { describeFileActions } from './fileActionDescriptors';
import { requestFileOrganization } from '../../../services/workspace';
import { RadialMenu, type RadialItem } from '../../../cloudgram/RadialMenu';
import { tr } from '../../../cloudgram/strings';

interface ContextMenuProps {
    x: number;
    y: number;
    file: TelegramFile;
    onClose: () => void;
    onDownload: () => void;
    onDelete: () => void;
    onPreview: () => void;
    onShare?: () => void;
    onRename?: () => void;
    onMove?: () => void;
    folders?: TelegramFolder[];
    activeFolderId?: number | null;
    onToggleFavorite?: () => void;
    onTogglePinned?: () => void;
    onTags?: () => void;
    onCopyLink?: () => void;
    onCopyToPane?: () => void;
    onMoveToPane?: () => void;
}

/** Действия с файлом — круговым меню вокруг курсора. */
export function ContextMenu({ x, y, file, onClose, onDownload, onDelete, onPreview, onShare, onRename, onMove, activeFolderId, onToggleFavorite, onTogglePinned, onTags, onCopyLink, onCopyToPane, onMoveToPane }: ContextMenuProps) {
    const { t } = useTranslation();
    const actions = describeFileActions(file);
    const icon = 'h-4 w-4';
    const items: RadialItem[] = [];
    const add = (item: RadialItem | false | undefined) => { if (item) items.push(item); };

    add(actions.isFolder
        ? { id: 'open', label: t('files.open'), icon: <FolderOpen className={icon} />, onSelect: onPreview }
        : actions.previewAction === 'play'
            ? { id: 'open', label: t('common.play'), icon: <Play className={icon} />, onSelect: onPreview }
            : actions.previewAction === 'view_pdf'
                ? { id: 'open', label: t('files.view_pdf'), icon: <FileText className={icon} />, onSelect: onPreview }
                : { id: 'open', label: t('files.preview'), icon: <Eye className={icon} />, onSelect: onPreview });
    add({ id: 'download', label: t('files.download'), icon: <HardDrive className={icon} />, onSelect: onDownload });
    add(!actions.isFolder && onCopyLink && { id: 'link', label: tr('copyLink'), icon: <Copy className={icon} />, onSelect: onCopyLink });
    add(onTags && { id: 'tags', label: tr('tags'), icon: <Tag className={icon} />, onSelect: onTags });
    add(actions.canRename && onRename && { id: 'rename', label: t('files.rename'), icon: <Pencil className={icon} />, onSelect: onRename });
    add(actions.canMove && onMove && { id: 'move', label: t('files.move_to_folder'), icon: <ArrowRightLeft className={icon} />, onSelect: onMove });
    add(actions.canMove && onMoveToPane && { id: 'move-pane', label: tr('moveToPane'), icon: <Columns2 className={icon} />, onSelect: onMoveToPane });
    add(actions.canMove && onCopyToPane && { id: 'copy-pane', label: tr('copyToPane'), icon: <ClipboardCopy className={icon} />, onSelect: onCopyToPane });
    add(!actions.isFolder && onToggleFavorite && { id: 'fav', label: file.is_favorite ? tr('unfavorite') : tr('favorite'), icon: <Star className={icon} />, onSelect: onToggleFavorite });
    add(!actions.isFolder && onTogglePinned && { id: 'pin', label: file.is_pinned ? tr('unpin') : tr('pin'), icon: <Pin className={icon} />, onSelect: onTogglePinned });
    add(actions.canShare && onShare && { id: 'share', label: t('files.share_link'), icon: <Link className={icon} />, onSelect: onShare });
    add(!actions.isFolder && { id: 'organize', label: t('workspace.organize_file'), icon: <LayoutList className={icon} />, onSelect: () => requestFileOrganization(file, activeFolderId ?? null) });
    add({ id: 'delete', label: t('files.delete'), icon: <Trash2 className={icon} />, danger: true, onSelect: onDelete });

    return <RadialMenu x={x} y={y} title={sanitizeDisplayName(file.name)} items={items} onClose={onClose} />;
}
