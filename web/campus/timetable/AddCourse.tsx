import { useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { Menu } from '@/me/Menu';
import { Sheet } from '@/ui/Sheet';
import { academicData } from '@/world/data';
import { schedule as words } from '../../../design/strings.json';
import { CustomCourses } from './CustomCourses';

export function AddCourse({ semester, onBack, onClose, onAdded }: { semester: string; onBack?: () => void; onClose: () => void; onAdded: () => void }) {
    const [custom, setCustom] = useState(false);
    const { term, periods } = academicData(semester);
    if (custom) return <CustomCourses term={term.term} weeks={term.weeks.length} periods={periods.length}
        onBack={() => setCustom(false)} onClose={onAdded} />;
    return <Sheet menu="add" title={words.addLesson} onBack={onBack} onClose={onClose}>
        <Menu page="add" actions={{
            catalog: { icon: Search, href: '/search/?scope=academic&source=courses&within=term/' + term.term },
            custom: { icon: Plus, open: () => setCustom(true) },
        }} />
    </Sheet>;
}
