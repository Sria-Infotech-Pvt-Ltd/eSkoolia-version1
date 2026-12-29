import { apiRequestWithRefreshResponse } from "@/lib/api-auth";
import { mediaPath } from "@/components/shared/AuthImage";

/**
 * Opens an uploaded file in a new tab. Uploaded files are served only to
 * signed-in users and a plain link cannot send the sign-in header, so it fails.
 * Call it straight from the click: the tab has to open before the file arrives,
 * or the browser blocks it. Returns false when the file could not be opened.
 */
export async function openUploadedFile(url: string): Promise<boolean> {
  const tab = window.open("", "_blank");
  if (!tab) return false;
  const path = mediaPath(url);
  if (!path) {
    tab.location.href = url;
    return true;
  }
  try {
    const response = await apiRequestWithRefreshResponse(path, { silent401: true });
    if (!response.ok) throw new Error(String(response.status));
    tab.location.href = URL.createObjectURL(await response.blob());
    return true;
  } catch {
    tab.close();
    return false;
  }
}
