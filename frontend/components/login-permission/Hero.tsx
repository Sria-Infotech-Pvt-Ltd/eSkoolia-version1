import { ErpTitle } from "@/components/common/ErpPage";
import type { PortalTab } from '@/lib/login-permission/types';

const TAB_META: Record<PortalTab, { title: string; subtitle: string; badge: string; badgeColor: string }> = {
  teacher: {
    title: 'Teaching Staff',
    subtitle: 'Manage login access and credentials for all teachers and class teachers.',
    badge: 'Teacher Portal',
    badgeColor: 'bg-[var(--pu-soft,#EEEAFF)] text-[var(--pu,#6D4AFF)]',
  },
  principal: {
    title: 'Principals & Leadership',
    subtitle: 'Manage login access and credentials for principals, vice principals, and HODs.',
    badge: 'Admin Console',
    badgeColor: 'bg-indigo-50 text-indigo-700',
  },
  student: {
    title: 'Students',
    subtitle: 'Manage login access and portal credentials for enrolled students.',
    badge: 'Student Portal',
    badgeColor: 'bg-sky-50 text-sky-700',
  },
  parent: {
    title: 'Parents & Guardians',
    subtitle: 'Manage login access and credentials for parents and guardians.',
    badge: 'Parent Portal',
    badgeColor: 'bg-rose-50 text-rose-700',
  },
  driver: {
    title: 'Drivers & Transport Staff',
    subtitle: 'Manage login access and credentials for transport and driver staff.',
    badge: 'Transport Role',
    badgeColor: 'bg-orange-50 text-orange-700',
  },
  staff: {
    title: 'Admin & Support Staff',
    subtitle: 'Manage login access and credentials for administrative and support staff.',
    badge: 'Admin Console',
    badgeColor: 'bg-slate-100 text-slate-700',
  },
};

interface Props {
  activeTab: PortalTab;
}

export function Hero({ activeTab }: Props) {
  const meta = TAB_META[activeTab];
  return (
    <ErpTitle title="Login" accent="Credentials" sub={meta.subtitle}
      actions={<span className={`text-[10px] font-bold px-2.5 py-1 rounded-full tracking-wide uppercase ${meta.badgeColor}`}>{meta.badge}</span>} />
  );
}
