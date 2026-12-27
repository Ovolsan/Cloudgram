// Просьба поддержать автора: через 48 часов после первого запуска сверху по центру появляется плашка.
// Щелчок по ней открывает окно с тремя кнопками: Patreon, «Позже» (снова через 96 часов), «Никогда».
import { useEffect, useState } from 'react';
import { openUrl } from '@tauri-apps/plugin-opener';
import { Heart, X } from 'lucide-react';
import { HOUR, supportPrefs } from './prefs';
import { tr } from './strings';

export const PATREON_URL = 'https://www.patreon.com/cw/Ovolya';
const FIRST_DELAY = 48 * HOUR;
const LATER_DELAY = 96 * HOUR;

export function SupportBanner() {
    const prefs = supportPrefs.use();
    const [now, setNow] = useState(() => Date.now());
    const [open, setOpen] = useState(false);

    useEffect(() => {
        if (!supportPrefs.get().firstSeen) supportPrefs.set(p => ({ ...p, firstSeen: Date.now(), nextAt: Date.now() + FIRST_DELAY }));
        const timer = window.setInterval(() => setNow(Date.now()), 60_000);
        return () => window.clearInterval(timer);
    }, []);

    const due = !prefs.never && prefs.nextAt > 0 && now >= prefs.nextAt;
    if (!due) return null;

    const later = () => { supportPrefs.set(p => ({ ...p, nextAt: Date.now() + LATER_DELAY })); setOpen(false); };
    const never = () => { supportPrefs.set(p => ({ ...p, never: true })); setOpen(false); };
    const patreon = () => {
        void openUrl(PATREON_URL).catch(() => window.open(PATREON_URL, '_blank', 'noopener'));
        later();
    };

    return (
        <div className="cg-support-wrap">
            {!open ? (
                <button type="button" className="cg-support-pill" onClick={() => setOpen(true)}>
                    <Heart size={14} /> {tr('supportPill')}
                </button>
            ) : (
                <div className="cg-support-panel" role="dialog" aria-label={tr('supportTitle')}>
                    <button type="button" className="cg-support-x" aria-label={tr('close')} onClick={() => setOpen(false)}><X size={14} /></button>
                    <div className="cg-support-title"><Heart size={16} /> {tr('supportTitle')}</div>
                    <p className="cg-support-text">{tr('supportText')}</p>
                    <div className="cg-support-actions">
                        <button type="button" className="cg-btn primary" onClick={patreon}>{tr('supportPatreon')}</button>
                        <button type="button" className="cg-btn" onClick={later}>{tr('supportLater')}</button>
                        <button type="button" className="cg-btn" onClick={never}>{tr('supportNever')}</button>
                    </div>
                </div>
            )}
        </div>
    );
}
