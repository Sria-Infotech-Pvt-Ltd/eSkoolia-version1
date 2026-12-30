"use client";
import { ErpTitle } from "@/components/common/ErpPage";

type AdministrationPlaceholderPanelProps = {
  title: string;
};

export function AdministrationPlaceholderPanel({ title }: AdministrationPlaceholderPanelProps) {
  return (
    <div className="erp-frame erp-frame--solo legacy-panel">
      <ErpTitle title={title} />

      <section className="admin-visitor-area up_st_admin_visitor">
        <div className="container-fluid p-0">
          <div
            className="white-box"
            style={{
              background: "var(--surface)",
              border: "1px solid var(--line)",
              borderRadius: "var(--radius)",
              padding: 16,
            }}
          >
            <h3 style={{ marginTop: 0, marginBottom: 10 }}>{title}</h3>
            <p style={{ margin: 0, color: "var(--text-muted)" }}>
              This page is not ready yet.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
