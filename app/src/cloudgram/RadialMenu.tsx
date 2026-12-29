// Круговое меню: пункты располагаются вокруг курсора, как в играх Sims.
// Стрелки перебирают пункты, Enter выбирает, Esc закрывает.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface RadialItem {
    id: string;
    label: string;
    icon?: ReactNode;
    onSelect: () => void;
    danger?: boolean;
    disabled?: boolean;
    title?: string;
}

interface RadialMenuProps {
    x: number;
    y: number;
    title?: string;
    items: RadialItem[];
    onClose: () => void;
}

/** Пункты стоят на узком вертикальном овале прямо у курсора: подписи справа
 *  растут вправо, слева — влево, поэтому по горизонтали хватает малого отступа,
 *  а по вертикали овал растёт с числом пунктов, чтобы подписи не налезали. */
const RADIUS_X = 30;
function radiusY(count: number): number {
    return Math.max(84, count * 12);
}

export function RadialMenu({ x, y, title, items, onClose }: RadialMenuProps) {
    const ref = useRef<HTMLDivElement>(null);
    const [active, setActive] = useState(-1);
    const [center, setCenter] = useState({ x, y });

    const ry = radiusY(items.length);
    const radius = ry;
    const placed = useMemo(() => items.map((item, index) => {
        // Сдвиг на четверть шага: ни один пункт не стоит ровно сверху или снизу.
        const angle = -Math.PI / 2 + ((index + 0.25) / items.length) * Math.PI * 2;
        const cos = Math.cos(angle);
        const anchor = cos >= 0 ? 'start' : 'end';
        return { item, dx: cos * RADIUS_X, dy: Math.sin(angle) * ry, anchor };
    }), [items, ry]);

    // Меню целиком на экране: центр сдвигается от краёв.
    useLayoutEffect(() => {
        const margin = RADIUS_X + 220;
        setCenter({
            x: Math.min(Math.max(x, margin), Math.max(margin, window.innerWidth - margin)),
            y: Math.min(Math.max(y, radius + 30), Math.max(radius + 30, window.innerHeight - radius - 30)),
        });
    }, [x, y, radius]);

    useEffect(() => {
        const outside = (event: Event) => {
            if (ref.current && !ref.current.contains(event.target as Node)) onClose();
        };
        const key = (event: KeyboardEvent) => {
            const enabled = placed.map((p, i) => (p.item.disabled ? -1 : i)).filter(i => i >= 0);
            if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
            if (['ArrowRight', 'ArrowDown', 'Tab'].includes(event.key) || ['ArrowLeft', 'ArrowUp'].includes(event.key)) {
                event.preventDefault();
                if (!enabled.length) return;
                const step = ['ArrowLeft', 'ArrowUp'].includes(event.key) || (event.key === 'Tab' && event.shiftKey) ? -1 : 1;
                const pos = enabled.indexOf(active);
                setActive(enabled[(pos + step + enabled.length) % enabled.length] ?? enabled[0]);
            } else if (event.key === 'Enter' && active >= 0) {
                event.preventDefault();
                const item = placed[active]?.item;
                if (item && !item.disabled) { onClose(); item.onSelect(); }
            }
        };
        window.addEventListener('pointerdown', outside, true);
        window.addEventListener('contextmenu', outside, true);
        window.addEventListener('resize', onClose);
        window.addEventListener('keydown', key, true);
        return () => {
            window.removeEventListener('pointerdown', outside, true);
            window.removeEventListener('contextmenu', outside, true);
            window.removeEventListener('resize', onClose);
            window.removeEventListener('keydown', key, true);
        };
    }, [active, onClose, placed]);

    const hovered = placed[active];
    return createPortal(
        <div ref={ref} className="cg-radial" style={{ left: center.x, top: center.y }} role="menu" aria-label={title}
            onContextMenu={event => event.preventDefault()}>
            <div className="cg-radial-ring" style={{ width: (RADIUS_X + 170) * 2, height: radius * 2 + 50 }} />
            {hovered && <div className="cg-radial-ray" style={{ width: Math.hypot(hovered.dx, hovered.dy), transform: `rotate(${Math.atan2(hovered.dy, hovered.dx)}rad)` }} />}
            <div className="cg-radial-center" title={title} />
            {placed.map(({ item, dx, dy, anchor }, index) => (
                <button key={item.id} type="button" role="menuitem" disabled={item.disabled} title={item.title ?? item.label}
                    className={`cg-radial-item${item.danger ? ' danger' : ''}${index === active ? ' active' : ''}`}
                    style={{
                        transform: `translate(calc(${dx}px - ${anchor === 'start' ? '0%' : anchor === 'end' ? '100%' : '50%'}), calc(${dy}px - 50%))`,
                        animationDelay: `${index * 12}ms`,
                    }}
                    onPointerEnter={() => setActive(index)}
                    onPointerLeave={() => setActive(current => (current === index ? -1 : current))}
                    onClick={() => { if (item.disabled) return; onClose(); item.onSelect(); }}>
                    {item.icon}<span>{item.label}</span>
                </button>
            ))}
        </div>,
        document.body,
    );
}
