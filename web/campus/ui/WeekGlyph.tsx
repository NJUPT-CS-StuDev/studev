/** Which half-days of the week a list of lessons falls on: enough to recognise a timetable. */
export function WeekGlyph({ slots }: { slots: { weekday: number; period: number }[] }) {
    const on = new Set(slots.filter(slot => slot.weekday <= 5).map(slot => (slot.period <= 5 ? 0 : slot.period <= 9 ? 1 : 2) * 5 + slot.weekday - 1));
    return <span className="glyph" aria-hidden="true">{Array.from({ length: 15 }, (_, index) => <i key={index} className={on.has(index) ? 'b' : ''} />)}</span>;
}
