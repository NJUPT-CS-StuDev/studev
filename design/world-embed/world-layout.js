// Presentation only. The host must permit only its trusted origin.
(() => {
    if (window.top !== window || !['/world', '/world/'].includes(location.pathname) ||
        new URLSearchParams(location.search).get('embed') !== 'app') return;
    const mount = () => {
        if (!document.documentElement) return false;
        if (document.getElementById('studev-native-world-layout')) return true;
        const style = document.createElement('style');
        style.id = 'studev-native-world-layout';
        style.textContent = `
            html, body:has(> main.main-fill) { height: 100% !important; min-height: 0 !important; }
            html { scrollbar-gutter: auto !important; }
            body:has(> main.main-fill) { padding-bottom: 0 !important; }
            .world-game-pane .world-game { min-height: 0 !important; }
            body > .site-header, body > .phone-tabs, .world-game-tools > .world-modes { display: none !important; }
        `;
        document.documentElement.append(style);
        return true;
    };
    if (!mount()) {
        const observer = new MutationObserver(() => { if (mount()) observer.disconnect(); });
        observer.observe(document, { childList: true, subtree: true });
    }
})();
