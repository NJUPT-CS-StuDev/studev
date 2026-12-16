// Every classroom at a moment: with no words, the rooms dimension of search lists them all,
// and being complete it falls into buildings and floors by itself.
import { useMemo } from 'react';
import { TextFilter, TextPicker } from '@hicancan/linen-ui';
import { world } from '../../../design/strings.json';
import { useSource } from '@/app/useSource';
import type { Room } from '@/world/facts';
import { loadRoomDay, loadRoomIndex } from '@/world/data';
import { unplaced } from '@/world/names';
import { isClassroom, makeRoomReader } from '@/world/rooms';
import { addDays, dateLabel, hm, minutesOf, momentNow, momentText, parseMoment, WEEKDAYS, weekdayOf } from '@/world/time';
import { useUrl } from '@/app/useUrl';
import { Back, Chevron } from '@/ui/Icons';

const byNumber = new Intl.Collator('zh-CN', { numeric: true });
const CAMPUSES = ['仙林', '三牌楼', '锁金'];

export function RoomsBrowse() {
    const { params, set } = useUrl();
    const index = useSource(loadRoomIndex);
    const rooms = useMemo(() => index.state === 'available' ? index.value.rooms.filter(isClassroom) : null, [index]);
    const periods = index.state === 'available' ? index.value.periods : [];
    const now = momentNow();
    const moment = parseMoment(params.get('t'), now);
    const campus = CAMPUSES.includes(params.get('campus') ?? '') ? params.get('campus')! : CAMPUSES[0]!;
    const building = params.get('in');
    const everything = params.get('all') === '1';
    const day = useSource(loadRoomDay, moment.date);
    const read = useMemo(() => index.state === 'available' ? makeRoomReader(index.value.periods) : null, [index]);
    const file = day.state === 'available' ? day.value : null;
    const groups = useMemo(() => {
        if (!rooms || !read) return [];
        const buildings = new Map<string, Map<string, { room: Room; state: ReturnType<typeof read> }[]>>();
        for (const room of rooms) {
            if (room.campus !== campus) continue;
            const floors = buildings.get(room.building) ?? new Map();
            buildings.set(room.building, floors);
            floors.set(room.floor, [...(floors.get(room.floor) ?? []), { room, state: read(file, room.id, moment.min) }]);
        }
        return [...buildings.entries()].sort(([left], [right]) => byNumber.compare(left, right)).map(([name, floors]) => {
            const all = [...floors.values()].flat();
            return { name, total: all.length, free: all.filter(row => !row.state.busy).length,
                floors: [...floors.entries()].sort(([left], [right]) => byNumber.compare(left, right)).map(([floor, rows]) => ({ floor, rows: rows.sort((left, right) => byNumber.compare(left.room.number, right.room.number)) })) };
        });
    }, [campus, file, moment.min, read, rooms]);
    if (index.state === 'unavailable' || day.state === 'unavailable') return <div className="empty">
        <p>暂时无法查询教室空闲情况</p>
        <button className="text-action" onClick={() => {
            if (index.state === 'unavailable') index.retry();
            if (day.state === 'unavailable') day.retry();
        }}>重试</button>
    </div>;
    if (!rooms || !read || day.state !== 'available') return <div className="empty" aria-busy="true" />;
    const go = (patch: Record<string, string | null>) => set(patch);
    const at = (date: string, min: number) => go({ t: date === now.date && min === now.min ? null : momentText({ date, min }) });
    const running = periods.find(period => minutesOf(period.start) <= moment.min && moment.min < minutesOf(period.end));
    const shown = groups.filter(group => !building || group.name === building);
    return (
        <div className="rooms">
            <div className="rooms-when">
                <button className="ib" aria-label="前一天" onClick={() => at(addDays(moment.date, -1), moment.min)}><Back /></button>
                <b>{hm(moment.min)}</b><span>{moment.date === now.date ? '今天' : WEEKDAYS[weekdayOf(moment.date)]} {dateLabel(moment.date)}</span>
                <button className="ib" aria-label="后一天" onClick={() => at(addDays(moment.date, 1), moment.min)}><Chevron /></button>
                {(moment.date !== now.date || moment.min !== now.min) && <button className="ib" onClick={() => go({ t: null })}>现在</button>}
            </div>
            <div className="refine">
                <TextPicker label="节次" placeholder="选择节次" selected={running?.start ?? ''}
                    items={periods.map(({ start, end, period }) => ({ key: start, label: `第 ${period} 节`, note: `${start}–${end}` }))}
                    onSelect={start => at(moment.date, minutesOf(start))} />
                <TextFilter label="校区" selected={campus} items={CAMPUSES.map(name => ({ key: name, label: name }))}
                    onSelect={name => go({ campus: name === CAMPUSES[0] ? null : name, in: null })} />
                <TextPicker label="教学楼" selected={building ?? ''} onSelect={name => go({ in: name || null })}
                    items={[{ key: '', label: '全部教学楼' }, ...groups.map(({ name, free, total }) => ({
                        key: name, label: name, note: `${free} / ${total} 间空闲`,
                    }))]} />
                <TextFilter label="教室状态" selected={everything ? 'all' : 'free'}
                    items={[{ key: 'free', label: '只看空教室' }, { key: 'all', label: '全部教室' }]}
                    onSelect={value => go({ all: value === 'all' ? '1' : null })} />
            </div>
            {!file ? <div className="empty">{world.roomDayUnknown}</div> : shown.map(group => (
                <section key={group.name}>
                    <h3 className="rooms-b">{group.name}<span><b>{group.free}</b> / {group.total} 间空闲</span></h3>
                    {group.floors.map(({ floor, rows }) => {
                        const visible = everything ? rows : rows.filter(row => !row.state.busy);
                        return visible.length > 0 && <div className="rooms-f" key={floor}>
                            <span className="rooms-fn">{floor}</span>
                            <div className="rooms-g">{visible.map(({ room, state }) => (
                                <a key={room.id} className={`rt ${state.tier}`} href={unplaced(room.id) ? `/?who=room:${encodeURIComponent(room.id)}&scale=day&t=${moment.date}` : `/map/?place=${encodeURIComponent(room.id)}&t=${momentText(moment)}`}>
                                    <b>{room.number}</b><small>{state.busy ? '有课' : `到 ${hm(state.until)}`}</small>
                                </a>
                            ))}</div>
                        </div>;
                    })}
                </section>
            ))}
        </div>
    );
}
