import { useEffect, useState } from "react";
import { apiRequestWithRefreshResponse } from "@/lib/api-auth";

/** /media is served with JWT auth, so an <img src> can't load it directly. Returns "" until (or unless) the photo loads. */
export function useStaffPhotoUrl(photo?: string | null): string {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!photo) { setUrl(""); return; }
    let objectUrl = "";
    let cancelled = false;
    let path = photo;
    if (/^https?:\/\//i.test(photo)) {
      try { const u = new URL(photo); path = u.pathname + u.search; } catch { /* keep as-is */ }
    }
    apiRequestWithRefreshResponse(path, { silent401: true })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!blob || cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => setUrl(""));
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [photo]);
  return url;
}
