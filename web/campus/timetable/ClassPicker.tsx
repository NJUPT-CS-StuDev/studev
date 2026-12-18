import { Input, InputGroup } from '@hicancan/linen-ui';
import { useMemo, useState } from 'react';
import { useSource } from '@/app/useSource';
import { writePreferences } from '@/world/preferences';
import { help } from '@/world/config';
import { academicData } from '@/world/data';
import { schedule as words } from '../../../design/strings.json';
import { Magnifier } from '@/ui/Icons';

const fold = (value: string) => value.normalize('NFKC').toUpperCase().replace(/\s+/g, '');

export function ClassPicker({ term, onPicked }: { term: string; onPicked: () => void }) {
    const { loadClasses, timetablePublished } = academicData(term);
    const source = useSource(timetablePublished ? loadClasses : undefined);
    const classes = source.state === 'available' ? source.value : [];
    const [query, setQuery] = useState('');
    const matches = useMemo(() => {
        const needle = fold(query);
        if (!needle) return [];
        return classes.filter(item => fold(`${item.name} ${item.major ?? ''}`).includes(needle)).slice(0, 30);
    }, [classes, query]);
    if (!timetablePublished) return <div className="wrap narrow picker"><p role="status">{words.classUnavailable}</p></div>;
    return (
        <div className="wrap narrow picker">
            {source.state === 'unavailable' || (source.state === 'available' && !classes.length)
                ? <p role="status">{words.classUnavailable}</p> : help.classHint && <p>{help.classHint}</p>}
            {source.state === 'unavailable' && <button className="text-action" onClick={source.retry}>重试</button>}
            <InputGroup className="sfield"><Magnifier /><Input value={query} autoFocus placeholder="比如 B240402" aria-label="班号或专业" enterKeyHint="search" onChange={event => setQuery(event.target.value)} /></InputGroup>
            {matches.map(item => (
                <button key={item.id} className="res" onClick={() => { writePreferences(current => ({ ...current, class: item.name })); onPicked(); }}>
                    <span className="m"><span className="a">{item.name}</span><span className="b">{[item.major, item.campus, item.students ? `${item.students} 人` : ''].filter(Boolean).join(' · ')}</span></span>
                </button>
            ))}
            {query && classes.length > 0 && !matches.length && <p className="empty">{words.noClass}</p>}
        </div>
    );
}
