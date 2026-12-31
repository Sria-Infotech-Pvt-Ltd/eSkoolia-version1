import { apiRequestWithRefreshResponse, type RequestOptions } from "@/lib/api-auth";

const saved = (url: string) => setTimeout(() => URL.revokeObjectURL(url), 120_000); // the print window and a slow save still need it

export async function fetchFile(path: string, options?: RequestOptions): Promise<Blob> {
  const response = await apiRequestWithRefreshResponse(path, options);
  if (!response.ok) throw new Error("The file could not be made. Please try again.");
  return response.blob();
}

/** Save the file the server made. */
export async function downloadPdf(path: string, name: string) {
  const url = URL.createObjectURL(await fetchFile(path));
  const link = Object.assign(document.createElement("a"), { href: url, download: `${name.replace(/\//g, "-")}.pdf` });
  document.body.appendChild(link);
  link.click();
  link.remove();
  saved(url);
}

/** Open the print window on the same file, so the paper is exactly what is downloaded. */
export async function printPdf(path: string) {
  const url = URL.createObjectURL(await fetchFile(path));
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0";
  frame.onload = () => {
    try {
      frame.contentWindow!.focus();
      frame.contentWindow!.print();
    } catch {
      window.open(url, "_blank"); // a browser that does not print from a frame shows the file with its own print button
    }
  };
  frame.src = url;
  document.body.appendChild(frame);
  setTimeout(() => frame.remove(), 120_000);
  saved(url);
}
