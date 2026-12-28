"use client";

import { useEffect, useState, type ImgHTMLAttributes, type ReactNode } from "react";
import { apiRequestWithRefreshResponse } from "@/lib/api-auth";

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & {
  src: string | null | undefined;
  /** Shown while loading and when the file cannot be opened, for example the initials. */
  fallback?: ReactNode;
};

/** "/media/..." of an uploaded file, or null for a preview or a picture from another site. */
export function mediaPath(src: string): string | null {
  if (/^(data|blob):/i.test(src)) return null;
  const at = src.indexOf("/media/");
  return at === -1 ? null : src.slice(at);
}

/**
 * Uploaded files are served only to signed-in users, and a plain <img> cannot send the sign-in header.
 * This loads the file with the header and shows it. Previews and outside pictures are shown directly.
 */
export function AuthImage({ src, fallback = null, alt = "", ...rest }: Props) {
  const path = src ? mediaPath(src) : null;
  const [loaded, setLoaded] = useState<{ path: string; url: string } | null>(null);

  useEffect(() => {
    if (!path) return;
    let active = true;
    let url = "";
    apiRequestWithRefreshResponse(path, { silent401: true })
      .then((response) => response.blob())
      .then((blob) => {
        if (!active) return;
        url = URL.createObjectURL(blob);
        setLoaded({ path, url });
      })
      .catch(() => {
        if (active) setLoaded(null);
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);

  const shown = path ? (loaded?.path === path ? loaded.url : "") : src;
  if (!shown) return <>{fallback}</>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img {...rest} src={shown} alt={alt} />;
}
