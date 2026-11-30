import "server-only";

/**
 * Local Falcon API (read only). Every call is a form POST with the account's api_key. The portal only
 * lists locations and scan reports; it never runs scans or searches (those spend credits).
 * LOCALFALCON_API_BASE points tests at a local stand-in.
 */

export const lfConfigured = () => !!process.env.LOCALFALCON_API_KEY?.trim();
const base = () => (process.env.LOCALFALCON_API_BASE || "https://api.localfalcon.com").replace(/\/$/, "");

type Envelope<T> = { code?: number; success?: boolean; message?: string | false; data?: T };

async function call<T>(path: string, params: Record<string, string | number | undefined>): Promise<T> {
  return (await callRaw<T>(path, params)).data;
}

async function callRaw<T>(path: string, params: Record<string, string | number | undefined>): Promise<{ status: number; data: T }> {
  const key = process.env.LOCALFALCON_API_KEY?.trim();
  if (!key) throw new Error("Local Falcon isn't set up: add LOCALFALCON_API_KEY in Vercel.");
  const body = new URLSearchParams({ api_key: key });
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") body.set(k, String(v));
  const res = await fetch(`${base()}${path}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body });
  const json = (await res.json().catch(() => ({}))) as Envelope<T>;
  if (!res.ok || json.success === false) {
    const msg = typeof json.message === "string" && json.message ? json.message : res.statusText;
    throw new Error(
      res.status === 401 || res.status === 403
        ? `Local Falcon refused the API key (${msg}). Check LOCALFALCON_API_KEY and that the plan includes API access.`
        : res.status === 429
          ? "Local Falcon says too many requests. The next sync will try again."
          : `Local Falcon: ${msg || res.status}`,
    );
  }
  return { status: res.status, data: (json.data ?? {}) as T };
}

/** Follows next_token until there are no more pages (or the page cap is hit). */
async function all<T>(path: string, key: string, params: Record<string, string | number | undefined>, maxPages: number): Promise<T[]> {
  const out: T[] = [];
  let next: string | undefined;
  for (let i = 0; i < maxPages; i++) {
    const data = await call<Record<string, unknown> & { next_token?: string }>(path, { ...params, limit: 100, next_token: next });
    out.push(...(((data[key] as T[] | undefined) ?? []) as T[]));
    next = data.next_token || undefined;
    if (!next) break;
  }
  return out;
}

export type LfLocation = { place_id: string; name: string; address?: string; url?: string; gbp_location_id?: string | false };
export type LfReport = {
  report_key: string;
  timestamp?: string;
  date?: string;
  type?: string;
  platform?: string;
  place_id: string;
  location?: { name?: string; address?: string; url?: string };
  keyword: string;
  grid_size?: string;
  radius?: string;
  measurement?: string;
  data_points?: string;
  found_in?: string;
  arp?: string;
  atrp?: string;
  solv?: string;
  image?: string;
  heatmap?: string;
  public_url?: string;
};

export type LfReportDetail = LfReport & {
  lat?: string;
  lng?: string;
  unique_competitors?: number | string;
  data_points?: { lat: string; lng: string; found?: boolean; rank?: number | false; results?: { rank: number; place_id: string; name: string }[] }[];
};

/** The full scan report (rank at every grid point). Null while Local Falcon is still processing it. */
export async function getReport(reportKey: string): Promise<LfReportDetail | null> {
  const r = await callRaw<LfReportDetail>(`/v1/reports/${encodeURIComponent(reportKey)}/`, { report_key: reportKey });
  return r.status === 202 || !Array.isArray(r.data?.data_points) ? null : r.data;
}

export const listLocations = () => all<LfLocation>("/v1/locations/", "locations", {}, 20);

/** Scan reports since a date (YYYY-MM-DD), newest first. */
export const listReports = (since: string) => {
  const [y, m, d] = since.split("-");
  return all<LfReport>("/v1/reports/", "reports", { start_date: `${m}/${d}/${y}` }, 50);
};
