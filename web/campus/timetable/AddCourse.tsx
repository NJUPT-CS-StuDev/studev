import { useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { Menu } from '@/me/Menu';
import { Sheet } from '@/ui/Sheet';
import { SEMESTER } from '@/world/config';
import { schedule as words } from '../../../design/strings.json';
import { CustomCourses } from './CustomCourses';

export function AddCourse({ onBack, onClose, onAdded }: { onBack?: () => void; onClose: () => void; onAdded: () => void }) {
    const [custom, setCustom] = useState(false);
    const { term, periods } = SEMESTER;
    if (custom) return <CustomCourses term={term.term} weeks={term.weeks.length} periods={periods.length}
        onBack={() => setCustom(false)} onClose={onAdded} />;
    return <Sheet menu="add" title={words.addLesson} onBack={onBack} onClose={onClose}>
        <Menu page="add" actions={{
            catalog: { icon: Search, href: '/search/?scope=course' },
            custom: { icon: Plus, open: () => setCustom(true) },
        }} />
    </Sheet>;
}
