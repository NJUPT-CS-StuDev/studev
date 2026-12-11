const XIANLIN_PLACES = 'places/仙林/';

/** The game models Xianlin sites, not timetable rooms or other campuses. */
export function gamePlaceHref(result: { source: string; id: string }): string | undefined {
    if (result.source !== 'places' || !result.id.startsWith(XIANLIN_PLACES) || result.id.length === XIANLIN_PLACES.length) return;
    return `/world/?${new URLSearchParams({ at: result.id.slice('places/'.length) })}`;
}
