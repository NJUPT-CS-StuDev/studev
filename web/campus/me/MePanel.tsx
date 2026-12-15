import { useState, type ReactNode } from 'react';
import { BookOpen, CalendarDays, Download, FilePlus2, GraduationCap, Info, MessageCircle, ScrollText, ShieldCheck, SlidersHorizontal, SunMoon, Users } from 'lucide-react';
import type { CachedAccount } from '../../platform/auth-status';
import { APPEARANCES, readAppearance, setAppearance, type Appearance } from '@/world/appearance';
import { DATA_RELEASE } from '@/world/config';
import { formLink, PRODUCT_CONFIG } from '@/world/product';
import { Sheet } from '@/ui/Sheet';
import { TextAction } from '@/ui/Controls';
import { usePreferences } from '@/app/usePreferences';
import { Menu } from './Menu';
import '../campus.css';

const panels = {
    timetable: { title: '课表设置', load: () => import('./TimetableSettings').then(m => m.default) },
    schedule: { title: '日程管理', load: () => import('../timetable/personal/PersonalSheet').then(m => m.ScheduleFromMenu) },
};
type Panel = keyof typeof panels;
type Content = Awaited<ReturnType<typeof panels[Panel]['load']>>;
const imports = new Map<Panel, Promise<Content>>();
function load(key: Panel) {
    if (!imports.has(key)) imports.set(key, panels[key].load().catch(e => { imports.delete(key); throw e; }));
    return imports.get(key)!;
}

export default function MePanel({ account, face, onClose }: { account: CachedAccount | null; face: ReactNode; onClose: () => void }) {
    const [{ section, Content, failed }, show] = useState<{
        section: 'home' | 'about' | Panel; Content?: Content; failed?: boolean;
    }>({ section: 'home' });
    const { prefs } = usePreferences(true);
    const [appearance, setLook] = useState<Appearance>(readAppearance);
    const back = () => show({ section: 'home' });
    function open(section: Panel) {
        const request = { section };
        show(request);
        // The visitor can go back and open another item before this import finishes.
        const finish = (result: { Content: Content } | { failed: true }) =>
            show(current => current === request ? { section, ...result } : current);
        void load(section).then(Content => finish({ Content }), () => finish({ failed: true }));
    }
    function panel(key: Panel) {
        return { open: () => open(key), warm: () => { void load(key).catch(() => {}); } };
    }
    if (section === 'timetable' || section === 'schedule') {
        if (Content) return <Content prefs={prefs} onBack={back} onClose={onClose} />;
        return <Sheet menu={section} title={panels[section].title} onBack={back} onClose={onClose}>
            {failed ? <div className="empty"><p>暂时打不开，请检查网络。</p><TextAction refresh onClick={() => open(section)}>重试</TextAction></div>
                : <p className="empty" role="status">正在加载…</p>}
        </Sheet>;
    }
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
            schedule: { icon: CalendarDays, ...(prefs.class && { detail: prefs.class }), ...panel('schedule') },
            timetable: { icon: SlidersHorizontal, ...panel('timetable') },
            appearance: { icon: SunMoon, control: <div className="choice">{APPEARANCES.map(([value, label]) =>
                <button key={value} aria-pressed={value === appearance} className={value === appearance ? 'on' : ''} onClick={() => { setLook(value); setAppearance(value); }}>{value === 'auto' ? '跟随系统' : label}</button>)}</div> },
            feedback: { icon: MessageCircle, href: formLink('feedback', { where: '网页 · 个人中心' }) },
            contribute: { icon: FilePlus2, href: formLink('data') },
            members: account ? { icon: Users, href: '/members/' } : undefined,
            club: { icon: GraduationCap, href: '/club/' },
            download: { icon: Download, href: PRODUCT_CONFIG.DOWNLOAD.PAGE },
            about: { icon: Info, detail: PRODUCT_CONFIG.VERSION, open: () => show({ section: 'about' }) },
        }} />
    </Sheet>;
}
