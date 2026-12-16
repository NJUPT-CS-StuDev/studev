import { termLabel } from '@/world/semester';
import { TextPicker } from '@hicancan/linen-ui';
import { SCHOOL_YEAR } from '@/world/config';

export function SemesterChoice({ selected, active, onSelect }: {
    selected: string; active: string; onSelect: (start: string) => void;
}) {
    if (SCHOOL_YEAR.length < 2) return null;
    return <TextPicker label="切换学期" className="termmode" selected={selected} onSelect={onSelect}
        items={SCHOOL_YEAR.map(({ term }) => {
            const current = term.term === active;
            const name = termLabel(term.term);
            return {
                key: term.weeks[0]!.start,
                name: name + (current ? '，本学期' : ''),
                label: name, note: current ? '本学期' : undefined,
            };
        })} />;
}
