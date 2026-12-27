// Ссылки на сообщения Telegram: у публичного канала — t.me/имя/номер, у закрытого — t.me/c/номер_канала/номер.
// У «Избранного» ссылок на сообщения нет.
import { toast } from 'sonner';
import type { TelegramFile, TelegramFolder } from '../types';
import { copyToClipboard } from '../utils';
import { tr } from './strings';

export function messageLink(folderId: number | null, messageId: number, folders: TelegramFolder[]): string | null {
    if (folderId === null || messageId <= 0) return null;
    const folder = folders.find(candidate => candidate.id === folderId);
    if (folder?.username) return `https://t.me/${folder.username}/${messageId}`;
    // В папках хранится внутренний номер канала, без префикса -100.
    const bare = String(Math.abs(folderId));
    return `https://t.me/c/${bare}/${messageId}`;
}

export async function copyMessageLinks(files: TelegramFile[], folderOf: (file: TelegramFile) => number | null, folders: TelegramFolder[]) {
    const links = files.filter(file => file.type !== 'folder').map(file => messageLink(folderOf(file), file.id, folders)).filter((link): link is string => Boolean(link));
    if (!links.length) { toast.info(tr('linkUnavailable')); return; }
    try {
        await copyToClipboard(links.join('\n'));
        toast.success(links.length === 1 ? tr('linkCopied') : tr('linksCopied', { count: links.length }));
    } catch {
        toast.error(tr('copyFailed'));
    }
}
