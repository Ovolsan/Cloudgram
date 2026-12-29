// Значок облака слева вверху: открывает окно передач. Пока идёт загрузка в облако,
// стрелка в облаке плывёт вверх, пока идёт скачивание на устройство — вниз.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { tr } from './strings';

export const BRAND_SLOT_ID = 'cg-brand-slot';

export function CloudButton({ uploading, downloading, active, open, onClick }: {
    uploading: boolean;
    downloading: boolean;
    active: number;
    open: boolean;
    onClick: () => void;
}) {
    const [host, setHost] = useState<HTMLElement | null>(null);
    useEffect(() => {
        const find = () => setHost(document.getElementById(BRAND_SLOT_ID));
        find();
        // Место для значка может появиться позже (строка заголовка или полоса вкладок).
        const timer = window.setInterval(find, 1000);
        return () => window.clearInterval(timer);
    }, []);
    const mode = uploading ? 'up' : downloading ? 'down' : 'idle';
    const title = mode === 'up' ? tr('transfersUp') : mode === 'down' ? tr('transfersDown') : tr('transfersIdle');
    const button = (
        <button type="button" className={`cg-cloud-btn ${mode}${open ? ' open' : ''}`} title={active ? `${title}: ${active}` : title} aria-label={title} aria-expanded={open} onClick={onClick}>
            <svg viewBox="0 0 32 24" width="30" height="22" aria-hidden="true">
                <path className="cg-cloud-shape" d="M9 21h15a6 6 0 0 0 .6-11.97A8 8 0 0 0 9.2 7.1 7 7 0 0 0 9 21Z" />
                <g className="cg-cloud-arrow">
                    <path d="M16 17V9" />
                    <path d={mode === 'down' ? 'M12.5 13.5 16 17l3.5-3.5' : 'M12.5 12.5 16 9l3.5 3.5'} />
                </g>
            </svg>
            {active > 0 && <span className="cg-cloud-count">{active}</span>}
        </button>
    );
    return host ? createPortal(button, host) : null;
}
