import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from 'react';
import { Back, Cross } from './Icons';

interface SheetOwner { close: () => void; leaving: boolean }
const sheetOwners: SheetOwner[] = [];
let sheetEntry: { id: number; page: string } | null = null;
let sheetSequence = 0;
let sheetCleanup = 0;
let pendingSheetNavigation: { kind: 'dismiss' | 'release'; owner: SheetOwner } | null = null;
let sheetListening = false;
let sheetOpener: HTMLElement | null = null;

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
    if (sheetOpener?.isConnected) sheetOpener.focus();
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
    } else sheetOwners.at(-1)?.close();
    finishSheetListeners();
}

function sheetKey(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !sheetOwners.length) return;
    event.preventDefault();
    if (pendingSheetNavigation) return;
    const owner = sheetOwners.at(-1)!;
    if (sheetEntry !== null && history.state?.sheet === sheetEntry.id) {
        pendingSheetNavigation = { kind: 'dismiss', owner };
        history.back();
    } else owner.close();
}

/** A sheet from the bottom on phones, a centred card on wide screens. Back closes it. */
/** A sheet over the page. `top` sits above the title; `className` and `style` dress the sheet, as a tile's colour does. */
export function Sheet({ title, top, className, style, onClose, onBack, children }: { title?: ReactNode; top?: ReactNode; className?: string; style?: CSSProperties; onClose: () => void; onBack?: () => void; children: ReactNode }) {
    const titleId = useId();
    const closing = useRef(onClose);
    closing.current = onClose;
    const panel = useRef<HTMLElement>(null);
    const owner = useRef<SheetOwner | null>(null);
    useEffect(() => {
        sheetCleanup++;
        sheetOpener ??= document.activeElement as HTMLElement | null;
        const current: SheetOwner = { close: () => closing.current(), leaving: false };
        owner.current = current;
        sheetOwners.push(current);
        if (!sheetListening) {
            addEventListener('studev:before-popstate', sheetPopped);
            addEventListener('keydown', sheetKey);
            sheetListening = true;
        }
        ensureSheetEntry();
        panel.current?.focus();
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
    // A Back or Escape may move from a detail to its list without unmounting this Sheet.
    useEffect(() => { if (owner.current === sheetOwners.at(-1)) ensureSheetEntry(); });
    return (
        <div className="sd sheet-wrap" role="dialog" aria-modal="true" aria-labelledby={title ? titleId : undefined}>
            <button className="scrim" aria-label="关闭" onClick={onClose} />
            <section className={`sheet ${className ?? ''}`} style={style} ref={panel} tabIndex={-1} onClick={event => {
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
