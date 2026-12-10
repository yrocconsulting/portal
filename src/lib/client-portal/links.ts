/**
 * Download links for Google files (no server needed: Google serves them when the file's sharing is
 * "Anyone with the link"). Returns null for other links.
 */
export function googleDownloads(url: string | null): { label: string; href: string }[] | null {
  if (!url) return null;
  const m = url.match(/docs\.google\.com\/(document|spreadsheets|presentation)\/d\/([A-Za-z0-9_-]+)/);
  if (m) {
    const [, kind, id] = m;
    const base = `https://docs.google.com/${kind}/d/${id}/export?format=`;
    if (kind === "document") return [{ label: "Download PDF", href: `${base}pdf` }, { label: "Download Word", href: `${base}docx` }];
    if (kind === "spreadsheets") return [{ label: "Download PDF", href: `${base}pdf` }, { label: "Download Excel", href: `${base}xlsx` }];
    return [{ label: "Download PDF", href: `${base}pdf` }, { label: "Download PowerPoint", href: `${base}pptx` }];
  }
  const f = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([A-Za-z0-9_-]+)/);
  if (f) return [{ label: "Download", href: `https://drive.google.com/uc?export=download&id=${f[1]}` }];
  return null;
}

export const KIND_LABEL: Record<string, string> = {
  press_release: "Press release",
  article: "Article",
  strategy: "Strategy",
  image: "Image",
  social: "Social post",
  website: "Website page",
  other: "Document",
};

export const STATUS_LABEL: Record<string, string> = { pending: "Waiting for your review", needs_review: "Needs review", approved: "Approved" };
