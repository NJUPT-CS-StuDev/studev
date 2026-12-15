import { initialize, type Inline } from 'docstream';

let ready: Promise<void> | undefined;
/** The kernel, loaded once. */
export const docReady = () => ready ??= initialize().catch(error => { ready = undefined; throw error; });

/** An inline run as plain text, for recognising what a paragraph is. */
export const plainText = (inlines: Inline[]): string => inlines.map(inline => 'text' in inline ? inline.text : inline.type === 'math' ? inline.tex : inline.type === 'image' ? inline.alt : 'children' in inline ? plainText(inline.children) : inline.type === 'break' ? '\n' : '').join('');
