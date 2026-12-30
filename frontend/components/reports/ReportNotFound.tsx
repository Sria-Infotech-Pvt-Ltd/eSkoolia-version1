import Link from "next/link";
import { ErpPage } from "@/components/common/ErpPage";

export default function ReportNotFound({ title = "Report" }: { title?: string }) {
  return (
    <ErpPage title={title}>
      <div className="erp-empty">
        <strong>There is no report at this address</strong>
        <span>It may have been renamed.</span>
        <Link href="/reports" className="erp-btn">See all reports</Link>
      </div>
    </ErpPage>
  );
}
