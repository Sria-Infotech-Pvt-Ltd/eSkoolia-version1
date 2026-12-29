"use client";

import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { StaffProfile } from "@/components/hr/StaffProfile";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { extractListData } from "@/lib/pagination";
import { usePermissions } from "@/hooks/usePermissions";

interface StaffListRow {
  id: number;
  full_name: string;
  staff_no: string;
  designation_name: string | null;
  department_name: string | null;
}

const cardStyle: React.CSSProperties = {
  background: "var(--bg-1)",
  border: "1px solid var(--bd)",
  borderRadius: 18,
  boxShadow: "var(--sh-1, none)",
  padding: "22px 24px",
  marginBottom: 18,
};

export function StaffProfilePanel() {
  const { me, can } = usePermissions();
  const isAdmin = can("human_resource.staff.view");
  // usePermissions() starts with me === null while identity is still loading,
  // during which can() conservatively returns false — don't treat that as a
  // real "not admin" verdict, or an admin briefly flashes the self-view fetch
  // (and its "no profile linked" error) before flipping to the picker.
  const identityReady = me !== null;

  const [staffList, setStaffList] = useState<StaffListRow[]>([]);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  // Admin: load the staff picker list once.
  useEffect(() => {
    if (!identityReady || !isAdmin) return;
    apiRequestWithRefresh<{ results?: StaffListRow[] } | StaffListRow[]>("/api/v1/hr/staff/?page_size=1000")
      .then((data) => setStaffList(extractListData(data)))
      .catch(() => setStaffList([]));
  }, [identityReady, isAdmin]);

  const filteredStaff = staffList.filter((s) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return s.full_name?.toLowerCase().includes(q) || s.staff_no?.toLowerCase().includes(q);
  });

  return (
    <div>
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: "var(--ink-1)" }}>Staff Profile</h1>
        <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--ink-3)" }}>
          {isAdmin
            ? "Details, classes, attendance, leave and documents of any staff member."
            : "Your details, classes, attendance, leave and documents."}
        </p>
      </div>

      {isAdmin && (
        <div style={cardStyle}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
            <Search size={14} color="var(--ink-3)" />
            <input
              placeholder="Search staff by name or staff no…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{
                flex: 1,
                height: 36,
                border: "1px solid var(--bd-2)",
                borderRadius: 9,
                padding: "0 12px",
                fontSize: 13,
                background: "var(--bg-2)",
                color: "var(--ink-1)",
              }}
            />
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, maxHeight: 160, overflowY: "auto" }}>
            {filteredStaff.map((s) => (
              <button
                key={s.id}
                onClick={() => setSelectedId(s.id)}
                style={{
                  padding: "7px 12px",
                  borderRadius: 9,
                  border: `1px solid ${selectedId === s.id ? "var(--pu, #6D4AFF)" : "var(--bd-2)"}`,
                  background: selectedId === s.id ? "var(--pu-soft, #EEEAFF)" : "var(--bg-2)",
                  color: selectedId === s.id ? "var(--pu-deep, #4F35CC)" : "var(--ink-1)",
                  fontSize: 12.5,
                  fontWeight: 550,
                  cursor: "pointer",
                }}
              >
                {s.full_name} · {s.staff_no}
              </button>
            ))}
            {filteredStaff.length === 0 && (
              <span style={{ fontSize: 12.5, color: "var(--ink-3)" }}>No staff match this search.</span>
            )}
          </div>
        </div>
      )}

      {identityReady && !isAdmin && <StaffProfile />}
      {isAdmin && (selectedId ? <StaffProfile staffId={selectedId} /> : (
        <div style={{ ...cardStyle, textAlign: "center", color: "var(--ink-3)" }}>Select a staff member above to view their profile.</div>
      ))}
    </div>
  );
}
