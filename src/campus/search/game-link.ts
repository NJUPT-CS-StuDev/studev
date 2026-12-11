import { gameDestinationHref } from '../game/destinations';

/** Only the places search namespace carries canonical IDs from the world index. */
export function gamePlaceHref(result: { source: string; id: string }, destinations: ReadonlySet<string>): string | undefined {
    const prefix = 'places/';
    if (result.source === 'places' && result.id.startsWith(prefix))
        return gameDestinationHref(result.id.slice(prefix.length), destinations);
}
