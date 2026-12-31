'use client';
import { useState } from 'react';
import { Greeting } from '@/components/home/Greeting';
import { SetupNote } from '@/components/home/SetupNote';
import { PlanNote } from '@/components/home/PlanNote';
import { QuickAccessGrid } from '@/components/home/QuickAccessGrid';
import { RecentsRow } from '@/components/home/RecentsRow';
import { ModuleGrid } from '@/components/home/ModuleGrid';
import { SectionLabel } from '@/components/home/SectionLabel';
import { ManagePinsModal } from '@/components/home/ManagePinsModal';
import { useUserPrefs, type PinItem } from '@/lib/userPrefs';
import { quickPages } from '@/lib/quick-pages';
import { useVisiblePages } from '@/hooks/useVisiblePages';
import { usePermissions } from '@/hooks/usePermissions';
import { useWidgetStore, widgetAllowed } from '@/lib/widgetStore';
import { useVisibleModules } from '@/hooks/useVisibleModules';
import { LeftRail } from '@/components/widgets/LeftRail';
import { RightRail } from '@/components/widgets/RightRail';

function HomeCenter() {
  const { prefs, updatePrefs } = useUserPrefs();
  const menuPages = useVisiblePages();
  const [managePinsOpen, setManagePinsOpen] = useState(false);
  // Until someone chooses their own, they get the shortcuts that fit their role's menu.
  const pins: PinItem[] = prefs.pins ?? quickPages(menuPages).map(({ path, label, modId }) => ({ path, label, modId }));
  const addPin = (pin: PinItem) => { if (!pins.some(p => p.path === pin.path)) updatePrefs({ pins: [...pins, pin] }); };
  const removePin = (path: string) => updatePrefs({ pins: pins.filter(p => p.path !== path) });
  const visiblePins = pins.filter(pin => menuPages.some(page => page.path === pin.path));
  // Accurate count: same filter ModuleGrid applies
  const visibleModuleCount = useVisibleModules().length;

  return (
    <div style={{ minWidth: 0 }}>
      <Greeting />
      <SetupNote />
      <PlanNote />

      {prefs.showQuickAccess !== false && (
        <>
          <SectionLabel
            title="Quick Access"
            pinned={visiblePins.length}
            action="Manage"
            onAction={() => setManagePinsOpen(true)}
          />
          {visiblePins.length > 0
            ? <QuickAccessGrid pins={visiblePins} onRemove={removePin} />
            : (
              <div style={{
                textAlign: 'center', padding: '20px 0',
                fontSize: 12.5, color: 'var(--ink-3)',
                border: '1.5px dashed var(--bd)', borderRadius: 12,
              }}>
                No pinned pages yet — click <strong>Manage →</strong> to add some
              </div>
            )
          }
        </>
      )}

      {prefs.showRecents !== false && <RecentsRow />}
      <SectionLabel title="All Modules" count={visibleModuleCount} />
      <ModuleGrid />

      {managePinsOpen && (
        <ManagePinsModal
          pins={pins}
          onAdd={addPin}
          onRemove={removePin}
          onClose={() => setManagePinsOpen(false)}
        />
      )}
    </div>
  );
}

export default function HomePage() {
  const { isEnabled: isSwitchedOn } = useWidgetStore();
  const { can } = usePermissions();
  const isEnabled = (id: string) => isSwitchedOn(id) && widgetAllowed(id, can);
  const showLeft  = isEnabled('attendance') || isEnabled('sickbay') || isEnabled('busfleet') || isEnabled('feestoday') || isEnabled('staffleave');
  const showRight = isEnabled('morning-brief') || isEnabled('smart-todo') || isEnabled('week-ahead') || isEnabled('notifications') || isEnabled('calls-queue') || isEnabled('broadcast') || isEnabled('pinned-notes');

  return (
    <div
      data-left={showLeft ? 'on' : 'off'}
      data-right={showRight ? 'on' : 'off'}
      style={{
        display: 'grid',
        gap: 28,
        maxWidth: 1680,
        margin: '0 auto',
        padding: '24px 28px 56px',
        gridTemplateColumns: '1fr',
      }}
      className="home-grid"
    >
      {/*
        Always render both rail divs so the center column never reflowss.
        Empty rails collapse to 0px via CSS custom properties on the grid.
      */}
      <div className="home-left-rail" style={{ minWidth: 0, overflow: 'hidden' }}>
        {showLeft && <LeftRail />}
      </div>
      <HomeCenter />
      <div className="home-right-rail" style={{ minWidth: 0, overflow: 'hidden' }}>
        {showRight && <RightRail />}
      </div>

      <style>{`
        /* Mobile: single column, the right rail under the main content */
        .home-left-rail  { display: none; }
        .home-right-rail { display: block; }

        /* ≥1024px: left rail beside the main content, right rail still under it */
        @media (min-width: 1024px) {
          .home-grid {
            grid-template-columns: 272px 1fr !important;
            gap: 32px !important;
          }
          .home-left-rail  { display: block !important; }
          .home-right-rail { grid-column: 2; }

          /* Left rail off → collapse it, center stays locked */
          .home-grid[data-left="off"] {
            grid-template-columns: 0px 1fr !important;
          }
        }

        /* ≥1360px: both rails active — center is always locked at 1fr */
        @media (min-width: 1360px) {
          .home-right-rail { grid-column: auto; }
          .home-grid {
            grid-template-columns: 280px 1fr 340px !important;
            gap: 32px !important;
          }
          /* Each rail collapses independently — center 1fr never changes */
          .home-grid[data-left="off"]  { grid-template-columns: 0px 1fr 340px !important; }
          .home-grid[data-right="off"] { grid-template-columns: 280px 1fr 0px !important; }
          .home-grid[data-left="off"][data-right="off"] {
            grid-template-columns: 0px 1fr 0px !important;
          }
        }

        @media (min-width: 1560px) {
          .home-grid {
            grid-template-columns: 296px 1fr 360px !important;
            gap: 36px !important;
          }
          .home-grid[data-left="off"]  { grid-template-columns: 0px 1fr 360px !important; }
          .home-grid[data-right="off"] { grid-template-columns: 296px 1fr 0px !important; }
          .home-grid[data-left="off"][data-right="off"] {
            grid-template-columns: 0px 1fr 0px !important;
          }
        }
      `}</style>
    </div>
  );
}
