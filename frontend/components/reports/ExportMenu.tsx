"use client";

import { Download } from "lucide-react";
import { ErpMenu } from "@/components/common/ErpMenu";
import { FILES, type ReportFile } from "./reportFiles";

export function ExportMenu({ busy, disabled, primary, onPick }: { busy: boolean; disabled?: boolean; primary?: boolean; onPick: (file: ReportFile) => void }) {
  return (
    <ErpMenu
      className={`erp-btn${primary ? " erp-btn--primary" : ""}`} disabled={busy || disabled} icon={<Download size={13} aria-hidden />} label={busy ? "Preparing…" : "Export"}
    >
      {FILES.map((file) => (
        <button key={file.format} type="button" className="erp-menu__item" onClick={() => onPick(file)}>
          <file.Icon size={16} aria-hidden /><span><strong>{file.label}</strong><small>{file.hint}</small></span>
        </button>
      ))}
    </ErpMenu>
  );
}
