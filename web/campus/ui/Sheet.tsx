import { useEffect, useId, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { Back, Cross } from './Icons';

interface SheetOwner { close: () => void; returnToParent: () => boolean; panel: HTMLElement; leaving: boolean }
const sheetOwners: SheetOwner[] = [];
let sheetEntry: { id: number; page: string } | null = null;
let sheetSequence = 0;
let sheetCleanup = 0;
let pendingSheetNavigation: { kind: 'dismiss' | 'release'; owner: SheetOwner } | null = null;
let sheetListening = false;
let sheetOpener: HTMLElement | null = null;
const menuTrail = new Map<string, { action: string; scroll: number }>();
let menuHeight = 0;

// The first button stays the anchor while its menu is replaced, even during a lazy load.
function placeMenu(panel: HTMLElement) {
    const trigger = sheetOpener?.getBoundingClientRect();
    const width = panel.parentElement!.getBoundingClientRect().right;
    const point = trigger && trigger.width > 0 && trigger.height <= 96;
    const right = point ? width - trigger.right : 20;
    const top = point ? trigger.bottom + 8 : 60;
    panel.style.setProperty('--menu-right', Math.max(14, Math.min(right, width - 384)) + 'px');
    panel.style.setProperty('--menu-top', Math.max(12, Math.min(top, innerHeight - 310)) + 'px');
}

/** Replacing one panel with another keeps one overlay entry; only leaving the last owner traverses back. */
function ensureSheetEntry() {
    if (!sheetOwners.length || sheetOwners.at(-1)?.leaving || pendingSheetNavigation || (sheetEntry !== null && history.state?.sheet === sheetEntry.id)) return;
    const { sheet: _, ...state } = history.state ?? {};
    if (history.state?.sheet !== undefined) history.replaceState(state, '', location.href);
    sheetEntry = { id: ++sheetSequence, page: location.href };
    history.pushState({ ...state, sheet: sheetEntry.id }, '', sheetEntry.page);
}

function consumeSheetEntry() {
    if (sheetEntry === null || history.state?.sheet !== sheetEntry.id || pendingSheetNavigation) return false;
    sheetEntry = null;
    for (const owner of sheetOwners) owner.leaving = true;
    return true;
}

/** A real page reached from a panel takes that panel's slot, retaining the page behind it as Back's destination. */
export function replaceSheetRoute(url: string) {
    if (!consumeSheetEntry()) return false;
    history.replaceState(null, '', url);
    return true;
}

function finishSheetListeners() {
    if (sheetOwners.length || pendingSheetNavigation || sheetEntry !== null) return;
    removeEventListener('studev:before-popstate', sheetPopped);
    removeEventListener('keydown', sheetKey);
    sheetListening = false;
    menuTrail.clear();
    menuHeight = 0;
    if (sheetOpener?.isConnected) sheetOpener.focus({ preventScroll: true });
    sheetOpener = null;
}

function sheetPopped(event: Event) {
    const pending = pendingSheetNavigation;
    const state = (event as PopStateEvent).state;
    if (!pending && (sheetEntry === null || state?.sheet === sheetEntry.id)) return;
    // Traversing the sheet's own entry stays on its page. Letting the site router handle it would
    // swap out the page and unmount the parent sheet just after the child has been closed.
    if (sheetEntry?.page === location.href) event.preventDefault();
    pendingSheetNavigation = null;
    sheetEntry = null;
    if (pending) {
        // A traversal already sent by an old owner cannot close a newly mounted panel.
        if (pending.kind === 'dismiss' && sheetOwners.includes(pending.owner)) pending.owner.close();
        else ensureSheetEntry();
    } else {
        const owner = sheetOwners.at(-1);
        if (owner && !owner.returnToParent()) owner.close();
    }
    finishSheetListeners();
}

function sheetKey(event: KeyboardEvent) {
    const owner = sheetOwners.at(-1);
    if (!owner || event.defaultPrevented || event.isComposing) return;
    if (event.key === 'Tab') {
        const items = Array.from(owner.panel.querySelectorAll<HTMLElement>('a[href],button,input,summary,textarea,select,[tabindex]'))
            .filter(item => item.tabIndex >= 0 && !item.matches(':disabled') && item.getClientRects().length);
        const index = items.indexOf(document.activeElement as HTMLElement);
        if (index < 0 || index === (event.shiftKey ? 0 : items.length - 1)) {
            event.preventDefault();
            (items.at(event.shiftKey ? -1 : 0) ?? owner.panel).focus();
        }
        return;
    }
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (pendingSheetNavigation || owner.returnToParent()) return;
    if (sheetEntry !== null && history.state?.sheet === sheetEntry.id) {
        pendingSheetNavigation = { kind: 'dismiss', owner };
        history.back();
    } else owner.close();
}

/** Menus retain their opener on desktop. A form or comparison uses the full dialog. */
export function Sheet({ menu, title, top, className, style, onClose, onBack, children }: { menu?: string; title?: ReactNode; top?: ReactNode; className?: string; style?: CSSProperties; onClose: () => void; onBack?: () => void; children: ReactNode }) {
    const titleId = useId();
    const parent = useRef(onBack);
    parent.current = onBack;
    const closing = useRef(onClose);
    closing.current = onClose;
    const panel = useRef<HTMLElement>(null);
    const owner = useRef<SheetOwner | null>(null);
    useLayoutEffect(() => {
        sheetCleanup++;
        sheetOpener ??= document.activeElement as HTMLElement | null;
        const current: SheetOwner = {
            panel: panel.current!, close: () => closing.current(), leaving: false,
            returnToParent: () => {
                if (!parent.current) return false;
                parent.current();
                return true;
            },
        };
        owner.current = current;
        sheetOwners.push(current);
        if (!sheetListening) {
            addEventListener('studev:before-popstate', sheetPopped);
            addEventListener('keydown', sheetKey);
            sheetListening = true;
        }
        ensureSheetEntry();
        current.panel.focus({ preventScroll: true });
        return () => {
            sheetOwners.splice(sheetOwners.indexOf(current), 1);
            owner.current = null;
            const cleanup = ++sheetCleanup;
            // React cleans up the outgoing panel before mounting its replacement in the same commit.
            queueMicrotask(() => {
                if (cleanup !== sheetCleanup) return;
                if (sheetOwners.length) ensureSheetEntry();
                else if (sheetEntry !== null && history.state?.sheet === sheetEntry.id && !pendingSheetNavigation) {
                    pendingSheetNavigation = { kind: 'release', owner: current };
                    history.back();
                } else if (!pendingSheetNavigation) sheetEntry = null;
                finishSheetListeners();
            });
        };
    }, []);
    useLayoutEffect(() => {
        const node = panel.current!;
        if (!menu) { menuHeight = 0; return; }
        const position = () => placeMenu(node);
        position();
        window.addEventListener('resize', position);
        const saved = menuTrail.get(menu);
        const item = saved && Array.from(node.querySelectorAll<HTMLElement>('[data-action]'))
            .find(link => link.dataset.action === saved.action);
        if (item) {
            node.scrollTop = saved.scroll;
            item.focus({ preventScroll: true });
            menuTrail.delete(menu);
        } else {
            node.scrollTop = 0;
            node.focus({ preventScroll: true });
        }
        const height = node.offsetHeight;
        const animation = menuHeight && height !== menuHeight && !matchMedia('(prefers-reduced-motion: reduce)').matches
            ? node.animate([{ height: menuHeight + 'px' }, { height: height + 'px' }], { duration: 150, easing: 'ease-out' })
            : null;
        return () => {
            animation?.cancel();
            menuHeight = node.offsetHeight;
            window.removeEventListener('resize', position);
        };
    }, [menu]);
    // A Back or Escape may move from a detail to its list without unmounting this Sheet.
    useEffect(() => { if (owner.current === sheetOwners.at(-1)) ensureSheetEntry(); });
    return (
        <div className="sd sheet-wrap" data-menu={menu} role="dialog" aria-modal="true" aria-labelledby={title ? titleId : undefined}>
            <button className="scrim" tabIndex={-1} aria-label="关闭" onClick={onClose} />
            <section className={`sheet ${className ?? ''}`} style={style} ref={panel} tabIndex={-1} onClickCapture={event => {
                const action = event.target instanceof Element && event.target.closest<HTMLElement>('[data-action]')?.dataset.action;
                if (menu && action) menuTrail.set(menu, { action, scroll: event.currentTarget.scrollTop });
            }} onClick={event => {
                const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
                if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !link || link.download || (link.target && link.target !== '_self') || !/^https?:$/.test(new URL(link.href).protocol)) return;
                if (consumeSheetEntry()) { event.preventDefault(); location.replace(link.href); }
            }}>
                {top}
                <div className={`card-h${onBack ? ' has-back' : ''}`}>{onBack && <button className="sheet-back" type="button" aria-label="返回" onClick={onBack}><Back /></button>}
                    <h2 id={titleId}>{title}</h2><button className="x" aria-label="关闭" onClick={onClose}><Cross /></button></div>
                {children}
            </section>
        </div>
    );
}
