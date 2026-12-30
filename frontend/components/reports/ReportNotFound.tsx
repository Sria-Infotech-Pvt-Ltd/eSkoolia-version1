import { ErpTitle } from "@/components/common/ErpPage";
type ReportNotFoundProps = {
  title?: string;
};

export default function ReportNotFound({ title = "Report" }: ReportNotFoundProps) {
  return (
    <div className="erp-frame erp-frame--solo legacy-panel">
      <ErpTitle title={title} />

      <section className="admin-visitor-area up_st_admin_visitor">
        <div className="container-fluid p-0">
          <div className="white-box rounded-[var(--radius)] border border-[var(--line)] bg-[var(--surface)] p-4">
            <h3 className="m-0 mb-2">Report not found</h3>
            <p className="m-0 text-[13px] text-[var(--text-muted)]">
              This report is not configured yet. Please check the selected report link.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
