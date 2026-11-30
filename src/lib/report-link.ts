/**
 * Where client report links point. Yroc-branded reports: yrocconsulting.com/reports/<token>, which the
 * website serves by fetching the portal's /r/<token> page (theme/yroc/inc/client-reports.php in the
 * website repo). White-label reports stay on the portal's own /r/ link, because a yrocconsulting.com
 * address would show the client it's Yroc. Old /r/ links keep working either way.
 * REPORT_LINK_BASE overrides the website base (for example a staging site).
 */
export function reportLinkBase(origin: string, whiteLabel: boolean): string {
  if (whiteLabel) return `${origin}/r`;
  const site = process.env.REPORT_LINK_BASE?.trim() || (process.env.VERCEL_ENV === "production" ? "https://yrocconsulting.com/reports" : "");
  return (site || `${origin}/r`).replace(/\/$/, "");
}
