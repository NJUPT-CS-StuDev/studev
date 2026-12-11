import { useEffect, useState } from 'react';
import strings from '../../../design/strings.json';
import { gameDestinationHref, loadGameDestinations } from '../game/destinations';
import type { CampusEvent } from '@/world/events';
import { unplaced } from '@/world/names';
import { momentText } from '@/world/time';

type LocationEvent = Pick<CampusEvent, 'date' | 'start' | 'room'> & {
    meeting?: { room: string | null }; lab?: { room: string | null }; exam?: { room: string | null };
};

// event.room may be raw display text. Only the matching academic room field is a candidate ID.
function roomId(event: LocationEvent) {
    const id = (event.meeting ?? event.lab ?? event.exam)?.room;
    return id && id === event.room && !unplaced(id) ? id : undefined;
}

export function LocationActions({ event, destinations }: { event: LocationEvent; destinations?: ReadonlySet<string> }) {
    if (!event.room || unplaced(event.room)) return <div style={{ height: 12 }} />;
    const id = roomId(event);
    const game = destinations && id ? gameDestinationHref(id, destinations) : undefined;
    return <div className="btns">
        <a className="btn" href={`/map/?place=${encodeURI(event.room)}&t=${momentText({ date: event.date, min: event.start })}`}>在地图上看</a>
        <a className="btn go" href={`/map/?nav=${encodeURI(event.room)}`}>去这里</a>
        {game && <a className="btn" href={game} data-astro-reload data-astro-prefetch="false">{strings.world.goInGame}</a>}
    </div>;
}

/** Discover optional game metadata only on opening a placed event, never on the timetable's first draw. */
export function EventLocationActions({ event }: { event: LocationEvent }) {
    const [destinations, setDestinations] = useState<ReadonlySet<string>>();
    const eligible = !!roomId(event);
    useEffect(() => {
        if (!eligible) return;
        let live = true;
        void loadGameDestinations().then(value => { if (live) setDestinations(value); }, () => {});
        return () => { live = false; };
    }, [eligible]);
    return <LocationActions event={event} destinations={destinations} />;
}
