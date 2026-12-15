import { readAppearance, setAppearance, nextAppearance } from '../campus/world/appearance';

// One listener on the document: the header is replaced when an app page swaps in.
document.addEventListener('click', event => {
    if (!(event.target instanceof Element) || !event.target.closest('[data-theme-toggle]')) return;
    setAppearance(nextAppearance[readAppearance()]);
});

// An app page swapping in brings its own <html>: carry over what this page has learned about itself (appearance,
// sign-in, the AI's state), which the first load set by script and the new markup does not have.
document.addEventListener('astro:before-swap', event => {
    const { newDocument } = event as Event & { newDocument: Document };
    const from = document.documentElement, to = newDocument.documentElement;
    for (const name of from.getAttributeNames()) if (name.startsWith('data-')) to.setAttribute(name, from.getAttribute(name) ?? '');
});
