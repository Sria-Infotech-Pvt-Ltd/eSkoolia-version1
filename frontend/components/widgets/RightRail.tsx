'use client';
import { usePermissions } from '@/hooks/usePermissions';
import { useWidgetStore, widgetAllowed } from '@/lib/widgetStore';
import { FEATURES } from '@/lib/featureFlags';
import { MorningBrief } from './cockpit/MorningBrief';
import { SmartTodoList } from './cockpit/SmartTodoList';
import { WeekAhead } from './cockpit/WeekAhead';
import { NotificationsInbox } from './cockpit/NotificationsInbox';
import { CallsQueue } from './cockpit/CallsQueue';
import { QuickBroadcast } from './cockpit/QuickBroadcast';
import { UpcomingEvents } from '@/components/calendar/UpcomingEvents';
import { PinnedNotes } from './cockpit/PinnedNotes';

export function RightRail({ className }: { className?: string }) {
  const { isEnabled: isSwitchedOn } = useWidgetStore();
  const { can } = usePermissions();
  const isEnabled = (id: string) => isSwitchedOn(id) && widgetAllowed(id, can);
  return (
    <aside style={{ display: 'flex', flexDirection: 'column', gap: 14 }} className={className}>
      {FEATURES.aiMorningBrief && isEnabled('morning-brief') && <MorningBrief />}
      {isEnabled('smart-todo')     && <SmartTodoList />}
      {isEnabled('week-ahead')     && <WeekAhead />}
      {isEnabled('academic-strip') && <UpcomingEvents href="/academics/calendar" />}
      {isEnabled('notifications')  && <NotificationsInbox />}
      {isEnabled('calls-queue')    && <CallsQueue />}
      {isEnabled('broadcast')      && <QuickBroadcast />}
      {isEnabled('pinned-notes')   && <PinnedNotes />}
    </aside>
  );
}
