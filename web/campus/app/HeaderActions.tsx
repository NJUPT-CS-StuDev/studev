import tokens from '../../../design/tokens.json';
import { appearanceName, nextAppearance, type Appearance } from '../world/appearance';

const symbols = {
    auto: <><circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor" /></>,
    light: <><circle cx="12" cy="12" r="3.6" /><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M5.6 18.4l1.6-1.6M16.8 7.2l1.6-1.6" /></>,
    dark: <><path d="M19.5 14.5A7.8 7.8 0 0 1 9.5 4.5a7.8 7.8 0 1 0 10 10Z" /></>,
};

/** The visible icon and its accessible name follow the same root attribute before and after hydration. */
export function HeaderActions() {
    return <>
        <button className="theme-entry" type="button" data-theme-toggle>
            {(Object.keys(symbols) as Appearance[]).map(mode =>
                <svg key={mode} className={'theme-' + mode} viewBox="0 0 24 24" role="img">
                    <title>{`外观为${appearanceName[mode]}，切换到${appearanceName[nextAppearance[mode]]}`}</title>
                    {symbols[mode]}
                </svg>)}
        </button>
        <button className="site-share-entry" type="button" data-share-studev aria-label="分享 StuDev"><svg viewBox="0 0 24 24" aria-hidden="true"><path d={tokens.glyph.share} /></svg></button>
    </>;
}
