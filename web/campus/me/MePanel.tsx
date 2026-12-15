import { useState, type ReactNode } from 'react';
import { BookOpen, CalendarDays, ClipboardList, Download, GraduationCap, Info, ScrollText, ShieldCheck, SunMoon, Users } from 'lucide-react';
import type { CachedAccount } from '../../platform/auth-status';
import { AppearanceMenu } from './AppearanceMenu';
import { DATA_RELEASE } from '@/world/config';
import { ordering, schedule } from '../../../design/strings.json';
import { PRODUCT_CONFIG } from '@/world/product';
import { Sheet } from '@/ui/Sheet';
import { TextAction } from '@/ui/Controls';
import { usePreferences } from '@/app/usePreferences';
import { Menu } from './Menu';
import '../campus.css';

const loadSchedule = () => import('../timetable/personal/PersonalSheet').then(m => m.ScheduleFromMenu);
type Panel = { section: 'home' | 'about' | 'appearance' } |
    { section: 'schedule'; Content?: Awaited<ReturnType<typeof loadSchedule>>; failed?: boolean };

export default function MePanel({ account, face, onClose }: { account: CachedAccount | null; face: ReactNode; onClose: () => void }) {
    const [panel, show] = useState<Panel>({ section: 'home' });
    const { section } = panel;
    const { prefs } = usePreferences(true);
    const back = () => show({ section: 'home' });
    function openSchedule() {
        const request = { section: 'schedule' } as const;
        show(request);
        const finish = (next: Panel) => show(current => current === request ? next : current);
        void loadSchedule().then(Content => finish({ ...request, Content }), () => finish({ ...request, failed: true }));
    }
    if (section === 'schedule') {
        if (panel.Content) return <panel.Content prefs={prefs} onBack={back} onClose={onClose} />;
        return <Sheet menu="schedule" title={schedule.management} onBack={back} onClose={onClose}>
            {panel.failed ? <div className="empty"><p>暂时打不开，请检查网络。</p><TextAction refresh onClick={openSchedule}>重试</TextAction></div>
                : <p className="empty" role="status">正在加载…</p>}
        </Sheet>;
    }
    if (section === 'appearance') return <AppearanceMenu onBack={back} onClose={onClose} />;
    if (section === 'about') return <Sheet menu="about" title="关于 StuDev" onBack={back} onClose={onClose}>
        <p className="menu-version">StuDev {PRODUCT_CONFIG.VERSION} · 校园数据 {DATA_RELEASE.data_version}</p>
        <Menu page="about" actions={{
            intro: { icon: Info, href: '/about/' },
            credits: { icon: BookOpen, href: '/terms/#world-credits' },
            terms: { icon: ScrollText, href: '/terms/' },
            privacy: { icon: ShieldCheck, href: '/privacy/' },
        }} />
    </Sheet>;
    return <Sheet menu="profile" className="profile-menu" onClose={onClose} title={<a className="account-link" href="/account/">
        {face}<span>{account?.nickname || (account ? '我的账号' : '未登录')}<small>{account ? '账号与安全' : '登录或注册'}</small></span>
    </a>}>
        <Menu page="profile" actions={{
            schedule: { icon: CalendarDays, ...(prefs.class && { detail: prefs.class }), open: openSchedule, warm: () => { void loadSchedule().catch(() => {}); } },
            appearance: { icon: SunMoon, open: () => show({ section: 'appearance' }) },
            forms: { icon: ClipboardList, href: '/forms/', note: ordering.forms },
            members: account ? { icon: Users, href: '/members/' } : undefined,
            club: { icon: GraduationCap, href: '/club/' },
            download: { icon: Download, href: PRODUCT_CONFIG.DOWNLOAD.PAGE },
            about: { icon: Info, detail: PRODUCT_CONFIG.VERSION, open: () => show({ section: 'about' }) },
        }} />
    </Sheet>;
}
