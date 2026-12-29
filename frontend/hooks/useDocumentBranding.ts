"use client";

import { useEffect, useState } from "react";
import { EMPTY_PRINT_BRANDING, loadPrintBranding, type DeclarationType, type PrintBranding } from "@/lib/document-branding";

export type DocumentBrandingType = DeclarationType;

interface UseDocumentBrandingResult {
  /** data: URL PNG of the school's configured header — null until loaded (or on fetch failure). */
  headerImageDataUrl: string | null;
  /** The school's declaration text for this document type, or the caller's fallback if not yet set. */
  declarationText: string;
  /** Everything loaded, for the helpers in lib/document-branding. */
  branding: PrintBranding;
  loading: boolean;
}

/**
 * The school's document header plus its declaration for one document type
 * (Settings > Document Branding). This is the one place every print/PDF
 * feature gets them from — never build or store a local copy.
 */
export function useDocumentBranding(type: DocumentBrandingType, fallbackDeclaration = ""): UseDocumentBrandingResult {
  const [branding, setBranding] = useState<PrintBranding>(EMPTY_PRINT_BRANDING);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void loadPrintBranding().then((loaded) => {
      if (cancelled) return;
      setBranding(loaded);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return {
    headerImageDataUrl: branding.headerImageDataUrl,
    declarationText: branding.declarations[type] || fallbackDeclaration,
    branding,
    loading,
  };
}
