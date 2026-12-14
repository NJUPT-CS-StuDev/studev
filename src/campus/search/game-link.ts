/** Only the places search namespace carries canonical IDs from the world index. */
export function gamePlaceHref(result: { source: string; id: string }, destinations: ReadonlySet<string>): string | undefined {
    const prefix = 'places/';
    if (result.source !== 'places' || !result.id.startsWith(prefix)) return;
    const at = result.id.slice(prefix.length);
    if (destinations.has(at)) return `/world/?${new URLSearchParams({ at })}`;
}
