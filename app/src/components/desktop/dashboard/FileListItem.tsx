import type { ReactNode } from 'react';
import type { TelegramFile } from '../../../types';

// Строки таблицы и её шапка используют одни и те же колонки: значок, имя, тип, размер, дата, теги, меню.
// Узкая панель прячет тип, дату и теги (правила cg-cols в cloudgram.css зависят от ширины панели, а не окна).
export const fileListColumns = 'cg-cols';

interface FileListItemProps {
    file: TelegramFile;
    name: string;
    size: string;
    date: string;
    art: ReactNode;
    badges: ReactNode;
    actions: ReactNode;
    tags: ReactNode;
}

export function fileTypeLabel(file: TelegramFile): string {
    if (file.type === 'folder') return '';
    const ext = file.file_ext || file.name.split('.').pop() || '';
    return ext && ext !== file.name ? ext.toLowerCase() : '';
}

export function FileListItem({ file, name, size, date, art, badges, actions, tags }: FileListItemProps) {
    return (
        <>
            <div className="relative flex h-5 w-5 items-center justify-center overflow-hidden">{art}</div>
            <div className="flex min-w-0 items-center gap-2">
                <span className="truncate text-ui text-app-text"><bdi dir="auto" title={name}>{name}</bdi></span>
                <span className="flex shrink-0 items-center gap-1.5 overflow-hidden whitespace-nowrap text-metadata text-app-text-secondary">{badges}</span>
            </div>
            <div className="cg-c-type truncate text-metadata uppercase text-app-text-tertiary">{fileTypeLabel(file)}</div>
            <div className="truncate text-end text-metadata tabular-nums text-app-text-secondary">{size}</div>
            <div className="cg-c-date truncate text-end text-metadata tabular-nums text-app-text-secondary" title={file.created_at}>{date || '—'}</div>
            <div className="cg-c-tags min-w-0 overflow-hidden">{tags}</div>
            <div className="flex items-center justify-end">{actions}</div>
        </>
    );
}
