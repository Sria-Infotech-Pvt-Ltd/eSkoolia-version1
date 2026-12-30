import { ErpTitle } from "@/components/common/ErpPage";
type StudentInfoPlaceholderPanelProps = {
  title: string;
};

/**
 * Modern ERP page shell:
 *   h-full flex-col  → fills the viewport-locked <main> area
 *   header shrink-0  → fixed page header (title + breadcrumb)
 *   content flex-1 overflow-y-auto → the only scrollable region
 *
 * No legacy classes (legacy-panel / container-fluid / white-box /
 * admin-visitor-area / mb-20) — those created min-height / margin conflicts
 * that fought the dashboard shell's scroll model.
 */
export function StudentInfoPlaceholderPanel({ title }: StudentInfoPlaceholderPanelProps) {
  return (
    <div className="erp-frame erp-frame--solo">
      <ErpTitle title={title} />

      <section>
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h3 className="m-0 mb-2 text-base font-semibold text-slate-900">{title}</h3>
          <p className="m-0 text-sm leading-relaxed text-slate-600">
            This page is not ready yet.
          </p>
        </div>
      </section>
    </div>
  );
}
