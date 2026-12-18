// The one way in. Everything searchable is one document in one index, so a query has one
// ranking, one set of highlights and one way to page, here and in the app.
import { Input, InputGroup, TextFilter, TextPicker, Tabs } from '@hicancan/linen-ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { type SearchClient, type FilterOptions, type SearchFilters, type SearchResult, type SortMode } from 'wasm-search';
import type { TeachingMeeting } from '@/world/facts';
import { termLabel } from '@/world/semester';
import { semesterOn } from '@/world/config';
import { academicData, loadRoomIndex, loadRoomDay } from '@/world/data';
import { courseName, roomLabel } from '@/world/names';
import { makeRoomReader } from '@/world/rooms';
import { addDays, hm, momentNow, WEEKDAYS } from '@/world/time';
import { checkCampusUpdate } from '@/world/config';
import { searchClient } from '@/world/search';
import { useUrl, useWide } from '@/app/useUrl';
import { Back, Chevron, Magnifier } from '@/ui/Icons';
import { Sheet } from '@/ui/Sheet';
import { WeekGlyph } from '@/ui/WeekGlyph';
import { CampusHeader } from '@/app/CampusHeader';
import { campusConfig } from '../../../campus.config';
import { RoomsBrowse } from './RoomsBrowse';
import { loadGameDestinations } from '../game/assets';
import { gamePlaceHref } from './game-link';
import strings from '../../../design/strings.json';
import '../campus.css';

const PAGE_SIZE = 10;
const NO_DESTINATIONS: ReadonlySet<string> = new Set();
const CHANNELS = campusConfig.search.channels as readonly { id: string; label: string; sources?: readonly string[]; excluded?: readonly string[]; dated?: boolean; categories?: Readonly<Record<string, string>> }[];
const ENTITIES = new Set(Object.keys(campusConfig.search.entities));
/** Labels a crawl carries over from list pages that name no section of the site. */
const NOT_SECTIONS = new Set(['Direct detail links', '显示更多', '更多', '查看更多', 'More']);
const SINCE = [['', '全部时间'], ['3', '近三天'], ['7', '近一周'], ['30', '近一月'], ['365', '近一年']] as const;
/** A filter belongs to the dimension that shows it: time only where things have dates. */
const hasTime = (channel: { id: string; dated?: boolean }) => Boolean(channel.dated) || channel.id === 'all';

/** Marks the kernel's ranges, which count Unicode scalar values. */
function Marked({ text, ranges }: { text: string; ranges: [number, number][] }) {
    if (!ranges.length) return <>{text}</>;
    const scalars = Array.from(text);
    const out: React.ReactNode[] = [];
    let cursor = 0;
    for (const [start, end] of ranges) {
        if (start > cursor) out.push(scalars.slice(cursor, start).join(''));
        out.push(<mark key={start}>{scalars.slice(start, end).join('')}</mark>);
        cursor = end;
    }
    out.push(scalars.slice(cursor).join(''));
    return <>{out}</>;
}

function Result({ result, destinations, roomState, onCourse }: { result: SearchResult; destinations: ReadonlySet<string>; roomState: (id: string) => { busy: boolean; text: string } | null; onCourse: (result: SearchResult) => void }) {
    const title = <Marked text={result.title} ranges={result.titleHighlights ?? []} />;
    // A file's page often has no text but the file's own name, which says nothing new.
    const says = (text: string) => text.replace(/\.[a-z0-9]{1,5}$/i, '').trim();
    const adds = result.snippet && says(result.snippet) !== says(result.title) && !result.attachments.some(file => says(file.name) === says(result.snippet!));
    const snippet = adds ? <Marked text={result.snippet!} ranges={result.snippetHighlights ?? []} /> : null;
    if (ENTITIES.has(result.source)) {
        const room = result.source === 'rooms' ? roomState(result.id.slice('rooms/'.length)) : null;
        const body = <>
            <span className="kind">{result.sourceName}</span>
            <span className="m">
                <span className="a">{title}{result.section ? <small>{result.section}</small> : null}</span>
                {room ? <span className="b"><span className={`state-dot ${room.busy ? 'busy' : ''}`} />{room.text}</span> : result.source !== 'places' && snippet ? <span className="b">{snippet}</span> : null}
            </span>
            <Chevron />
        </>;
        const game = gamePlaceHref(result, destinations);
        if (game) return <div className="hit-with-game">
            <a className="hit entity" href={result.url}>{body}</a>
            <a className="game-action" href={game} data-astro-reload data-astro-prefetch="false">{strings.world.goInGame}</a>
        </div>;
        return result.source === 'courses'
            ? <button className="hit entity" onClick={() => onCourse(result)}>{body}</button>
            : <a className="hit entity" href={result.url}>{body}</a>;
    }
    const date = result.publishedAt ?? result.updatedAt;
    const section = result.section && !NOT_SECTIONS.has(result.section) ? result.section : null;
    const internal = result.url.startsWith('/');
    const link = (children: React.ReactNode, className?: string) => internal
        ? <a className={className} href={result.url}>{children}</a>
        : <a className={className} href={result.url} target="_blank" rel="noopener noreferrer">{children}</a>;
    const file = result.kind === 'file' ? extensionOf(result.url) : null;
    // A file result can include itself in the source's attachment list.
    const attachments = result.attachments.filter(item => item.url !== result.url);
    return (
        <article className="hit doc">
            {link(<>
                <SiteMark name={internal ? 'StuDev' : result.sourceName} studev={internal} />
                <span className="site-text">
                    <span className="site-name">{internal ? 'StuDev' : result.sourceName}</span>
                    <span className="site-url">{[hostOf(result.url), section].filter(Boolean).join(' › ')}</span>
                </span>
            </>, 'site')}
            <h3>{file && <span className="file-type">{file}</span>}{link(title)}</h3>
            {snippet ? <p>{date && <span className="when">{dateText(date)} — </span>}{snippet}</p> : result.snippet === null ? <p className="wait" aria-hidden="true" /> : date ? <p><span className="when">{dateText(date)}</span></p> : null}
            {attachments.length > 0 && <div className="files">
                {attachments.slice(0, 4).map(file => <a key={file.url} href={file.url} title={file.name} target="_blank" rel="noopener noreferrer">
                    <span className="file-type">{(file.extension ?? extensionOf(file.url) ?? '文件').toUpperCase()}</span>
                    <span className="file-name">{says(file.name)}</span>
                </a>)}
                {attachments.length > 4 && <span>等 {attachments.length} 个附件</span>}
            </div>}
        </article>
    );
}

/** A source's mark: the first character of its own name on a tone of its own, so one site always looks the same. */
function SiteMark({ name, studev }: { name: string; studev: boolean }) {
    if (studev) return <span className="site-mark studev" aria-hidden="true"><img src="/favicon.svg" alt="" /></span>;
    const short = name.split(/\s*\/\s*/).at(-1) ?? name;
    let hash = 0;
    for (const char of short) hash = (hash * 31 + char.codePointAt(0)!) % 360;
    return <span className="site-mark" style={{ '--hue': hash } as React.CSSProperties} aria-hidden="true">{Array.from(short)[0]}</span>;
}

const hostOf = (url: string) => { try { return url.startsWith('/') ? null : new URL(url).host; } catch { return null; } };
const extensionOf = (url: string) => /\.([a-z0-9]{2,5})(?:$|[?#])/i.exec(url)?.[1]?.toUpperCase() ?? null;
/** The day as people say it, leading the snippet the way a search page does. */
const dateText = (iso: string) => `${Number(iso.slice(0, 4))}年${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日`;

function Pages({ page, total, onPage }: { page: number; total: number; onPage: (page: number) => void }) {
    const last = Math.ceil(total / PAGE_SIZE);
    if (last <= 1) return null;
    const from = Math.max(1, Math.min(page - 4, last - 8));
    const to = Math.min(last, from + 8);
    return (
        <nav className="pages" aria-label="翻页">
            <button disabled={page <= 1} aria-label="上一页" onClick={() => onPage(page - 1)}><Back />上一页</button>
            {Array.from({ length: to - from + 1 }, (_, index) => from + index).map(number => <button key={number} className={number === page ? 'on' : ''} aria-current={number === page ? 'page' : undefined} onClick={() => onPage(number)}>{number}</button>)}
            <button disabled={page >= last} aria-label="下一页" onClick={() => onPage(page + 1)}>下一页<Chevron /></button>
        </nav>
    );
}

export default function SearchApp() {
    const wide = useWide();
    const { params, set } = useUrl();
    const query = params.get('q') ?? '';
    const channel = CHANNELS.find(item => item.id === params.get('scope')) ?? CHANNELS[0]!;
    const page = Math.max(1, Number(params.get('page')) || 1);
    const source = params.get('source');
    const category = params.get('type');
    const since = hasTime(channel) ? SINCE.find(([value]) => value === params.get('since'))?.[0] ?? '' : '';
    const today = momentNow().date;
    const within = params.get('within');
    const byTerm = within?.startsWith('term/');
    const sort: SortMode = params.get('sort') === 'date' ? 'date_desc' : 'relevance';
    const [text, setText] = useState(query);
    const [answer, setAnswer] = useState<{ key: string; results: SearchResult[]; total: number; seconds: number | null } | null>(null);
    const [failed, setFailed] = useState(false);
    const [options, setOptions] = useState<FilterOptions | null>(null);
    const [course, setCourse] = useState<SearchResult | null>(null);
    const [rooms, setRooms] = useState<((id: string) => { busy: boolean; text: string } | null) | null>(null);
    const input = useRef<HTMLInputElement>(null);
    const [client, setClient] = useState<SearchClient | null>(null);
    useEffect(() => { setClient(searchClient()); }, []);
    useEffect(() => {
        const scope = params.get('scope');
        if (scope === 'place' || params.get('source') === 'courses') input.current?.focus();
    }, [params]);
    useEffect(() => { if (client) void client.initialize().then(ready => setOptions(ready.filterOptions)).catch(() => { setFailed(true); void checkCampusUpdate(); }); }, [client]);

    const filters = useMemo<SearchFilters>(() => ({
        ...(source ? { sourceIds: [source] } : channel.sources ? { sourceIds: [...channel.sources] } : {}),
        // Several words can name one teaching class ("周浩 计算机通信"); one word would list them all.
        ...(!source && channel.excluded ? { excludedSourceIds: channel.id === 'all' && /\S\s+\S/.test(query) ? channel.excluded.filter(id => id !== 'teaching-classes') : [...channel.excluded] } : {}),
        ...(category ? { category } : {}),
        // Time means when a thing was published, never later than today.
        ...(since ? { publishedFrom: addDays(today, 1 - Number(since)), publishedTo: today, includeUndated: false }
            : !query.trim() ? { publishedTo: today, includeUndated: true } : {}),
        ...(within ? { within } : {}),
    }), [category, channel, query, since, source, today, within]);
    // With no words there is nothing to rank by: the filters decide, newest first.
    const browsing = !query.trim();
    const live = channel.id === 'room' && browsing && !within;
    const key = JSON.stringify([query.trim(), filters, sort, page]);
    useEffect(() => {
        if (!client) return;
        const trimmed = query.trim();
        if (trimmed.length === 1 || live) { setAnswer(null); return; }
        let current = true;
        const started = performance.now();
        setFailed(false);
        const pending = client.search({ query: trimmed, offset: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE, sort, filters });
        pending.response.then(done => {
            if (current) setAnswer({ key, results: done.results, total: done.totalCandidates, seconds: (performance.now() - started) / 1000 });
        }).catch(error => { if (current && !(error instanceof DOMException && error.name === 'AbortError')) { setFailed(true); void checkCampusUpdate(); } });
        return () => { current = false; client.cancel(pending.requestId); };
    }, [client, filters, key, live, page, query, sort]);

    const currentAnswer = answer?.key === key ? answer : null;
    const results = currentAnswer?.results ?? [];
    const hasPlaces = results.some(result => result.source === 'places');
    const [destinations, setDestinations] = useState<ReadonlySet<string> | null>(null);
    useEffect(() => {
        if (!hasPlaces || destinations) return;
        let current = true;
        void loadGameDestinations().then(ids => {
            if (current) setDestinations(ids);
        }).catch(() => { /* Search and its ordinary map links still work without the game. */ });
        return () => { current = false; };
    }, [hasPlaces, destinations]);
    useEffect(() => {
        if (rooms || !results.some(result => result.source === 'rooms')) return;
        void Promise.all([loadRoomIndex(), loadRoomDay(momentNow().date)]).then(([index, day]) => {
            const read = makeRoomReader(index.periods);
            const now = momentNow();
            setRooms(() => (id: string) => {
                if (!day) return null;
                const state = read(day, id, now.min);
                return { busy: state.busy, text: state.busy ? `上课中，到 ${hm(state.until)}` : `现在空闲，到 ${hm(state.until)}` };
            });
        }).catch(() => setRooms(() => () => null));
    }, [results, rooms]);

    const type = (value: string) => { setText(value); set({ q: value, page: null }); };
    const go = (patch: Record<string, string | number | null>) => { set({ page: null, ...patch }, { push: true }); };
    const onPage = (next: number) => { set({ page: next > 1 ? next : null }, { push: true }); scrollTo({ top: 0 }); };
    const sources = channel.sources && channel.sources.length > 1
        ? channel.sources.flatMap(id => {
            const label = (campusConfig.search.entities as Record<string, string>)[id] ?? options?.sources.find(item => item.id === id)?.label;
            return label ? [{ id, label }] : [];
        })
        : channel.dated ? (options?.sources ?? []).filter(item => !channel.excluded?.includes(item.id)).map(item => ({ id: item.id, label: item.label })) : [];
    const categoryLabels = channel.categories ?? {};
    const categories = (options?.categories ?? []).filter(item => categoryLabels[item.id]);
    let intent = null;
    if (/空教室|自习/.test(query)) intent = <a className="intent" href="/search/?scope=room"><span>看此刻的空教室<small>按楼和楼层，还能待多久</small></span><Chevron /></a>;
    else if (/^(考试|考表|放假|校历)/.test(query)) intent = <a className="intent" href="/?scale=term"><span>看整个学期<small>课、考试和假期在同一张表上</small></span><Chevron /></a>;
    const trimmed = query.trim();
    return (
        <div className="sd page campus-entry search">
            <div className="wrap narrow">
                <CampusHeader><InputGroup className="sfield"><Magnifier /><Input ref={input} value={text} placeholder={wide ? "搜课程、老师、班级、地点、通知、资料" : "搜索校园"} aria-label="搜索" autoComplete="off" enterKeyHint="search" onChange={event => type(event.target.value)} /></InputGroup></CampusHeader>
                {within && <button className="ib within" onClick={() => go({ within: null })}>{byTerm ? termLabel(within) : '在 ' + roomLabel(within) + ' 里'} ×</button>}
                <Tabs label="搜索范围" className="chips" items={CHANNELS.map(item => ({ key: item.id, label: item.label }))} selected={channel.id}
                    onSelect={id => {
                        const item = CHANNELS.find(item => item.id === id)!;
                        go({ scope: id === 'all' ? null : id, source: null, type: null, within: byTerm && id !== 'academic' ? null : within, since: hasTime(item) ? since || null : null });
                    }} />
                {live ? <RoomsBrowse /> : <>
                    {hasTime(channel) && <TextFilter label="时间范围" items={SINCE.map(([key, label]) => ({ key, label }))}
                        selected={since} onSelect={value => go({ since: value || null })} />}
                    {(sources.length > 0 || categories.length > 0 || (channel.dated && !browsing)) && <div className="refine">
                        {sources.length > 0 && <TextPicker label="来源" selected={source ?? ''} onSelect={value => go({ source: value || null })}
                            items={[{ key: '', label: '全部来源' }, ...sources.map(item => ({ key: item.id, label: item.label }))]} />}
                        {categories.length > 0 && <TextPicker label="类型" selected={category ?? ''} onSelect={value => go({ type: value || null })}
                            items={[{ key: '', label: '全部类型' }, ...categories.map(item => ({ key: item.id, label: categoryLabels[item.id] }))]} />}
                        {channel.dated && !browsing && <TextPicker label="排序" selected={sort === 'date_desc' ? 'date' : ''} onSelect={value => go({ sort: value || null })}
                            items={[{ key: '', label: '按相关性' }, { key: 'date', label: '按时间' }]} />}
                    </div>}
                    {trimmed.length === 1 ? <div className="empty">再多输入一个字</div> : <>
                        {currentAnswer && currentAnswer.total > 0 && <div className="tally">{browsing ? `${currentAnswer.total.toLocaleString('zh-CN')} 条，最新的在前` : `${currentAnswer.total >= 1000 ? '超过 1000' : `约 ${currentAnswer.total.toLocaleString('zh-CN')}`} 条结果`}{currentAnswer.seconds !== null ? `（${currentAnswer.seconds.toFixed(2)} 秒）` : ''}{page > 1 ? ` · 第 ${page} 页` : ''}</div>}
                        {page === 1 && intent}
                        {failed && <div className="empty">搜索暂时出了问题，请稍后重试。</div>}
                        <div className="hits">{results.map(result => <Result key={result.id} result={result} destinations={destinations ?? NO_DESTINATIONS} roomState={id => rooms?.(id) ?? null} onCourse={setCourse} />)}</div>
                        {currentAnswer?.key === key && currentAnswer.total === 0 && !failed && <div className="empty">{browsing ? '这段时间没有结果，试试扩大时间范围。' : `没有找到“${trimmed}”${channel.id !== 'all' ? '，试试切换到“全部”。' : '，试试更短的关键词。'}`}</div>}
                        {currentAnswer?.key === key && currentAnswer.total > 0 && results.length === 0 && <div className="empty">结果只有 {Math.ceil(currentAnswer.total / PAGE_SIZE)} 页</div>}
                        {currentAnswer && <Pages page={page} total={currentAnswer.total} onPage={onPage} />}
                    </>}
                </>}
            </div>
            {course && <CourseSheet name={course.title} date={new URL(course.url, location.href).searchParams.get('t')} onClose={() => setCourse(null)} />}
        </div>
    );
}

function CourseSheet({ name, date, onClose }: { name: string; date: string | null; onClose: () => void }) {
    const { loadMeetings, term } = academicData(date ? semesterOn(date).term.term : undefined);
    const start = term.weeks[0]!.start;
    const [groups, setGroups] = useState<TeachingMeeting[][] | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        let live = true;
        void loadMeetings().then(all => {
            const byClass = new Map<string, TeachingMeeting[]>();
            for (const row of all) if (courseName(row.course.name) === name) byClass.set(row.teaching_class.id, [...(byClass.get(row.teaching_class.id) ?? []), row]);
            if (live) setGroups([...byClass.values()].sort((left, right) => right.length - left.length));
        }).catch(() => { if (live) setFailed(true); });
        return () => { live = false; };
    }, [name, loadMeetings]);
    const slots = (rows: TeachingMeeting[]) => [...new Set(rows.map(row => `${WEEKDAYS[row.weekday]} ${row.periods[0]}–${row.periods.at(-1)} 节`))].slice(0, 3).join('，');
    return (
        <Sheet title={name} onClose={onClose}>
            <div className="meta">{termLabel(term.term)} · {failed ? '教学班暂时无法加载' : groups ? `${groups.length} 个教学班，点选即可预览` : '正在读取…'}</div>
            <a className="kv" href={`/?who=course:${encodeURIComponent(name)}&scale=week&t=${start}`}><span className="v">这门课的全部时段</span><Chevron /></a>
            <div className="sheet-list">{groups?.slice(0, 60).map(rows => (
                <a key={rows[0]!.teaching_class.id} className="res" href={`/?preview=${encodeURIComponent(rows[0]!.teaching_class.id)}&scale=week&t=${term.weeks.find(w => rows.some(row => row.weeks.includes(w.week)))?.start ?? start}`}>
                    <span className="m"><span className="a">{[...new Set(rows.flatMap(row => row.teachers.map(teacher => teacher.name)))].join(' ') || '教师待定'}</span><span className="b">{slots(rows)}{rows[0]!.room ? ` · ${roomLabel(rows[0]!.room)}` : ''}</span></span>
                    <WeekGlyph slots={rows.map(row => ({ weekday: row.weekday, period: row.periods[0] }))} />
                </a>
            ))}</div>
        </Sheet>
    );
}
