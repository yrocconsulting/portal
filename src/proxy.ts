import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { requestOrigin } from "@/lib/origin";
import { supabaseKey, supabaseUrl } from "@/lib/supabase/env";

// Machine endpoints check their own secrets: /api/email/* (Microsoft), /api/cron/* (Vercel Cron),
// /api/prt/* (the website's weekly job).
// /r/<token> is a published client report: readable by anyone with the secret link.
// /cp is the client review portal (its own sign-in, see src/lib/client-portal/auth.ts).
const PUBLIC_PATHS = ["/login", "/auth/", "/api/email/", "/api/cron/", "/api/prt/", "/r/", "/cp"];

/** The client review portal's own address. Everything on it is served from /cp, nothing else. */
export const CLIENT_PORTAL_HOST = (process.env.CLIENT_PORTAL_HOST || "clients.yrocconsulting.com").toLowerCase();

/** Refreshes the Supabase session on every request and sends signed-out visitors to /login. */
export async function proxy(request: NextRequest) {
  // clients.yrocconsulting.com: only the client review portal, never the staff app.
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "").split(":")[0].toLowerCase();
  if (host === CLIENT_PORTAL_HOST) {
    const path = request.nextUrl.pathname;
    if (path === "/cp" || path.startsWith("/cp/")) {
      const url = new URL(path.slice(3) || "/", requestOrigin(request));
      url.search = request.nextUrl.search;
      return NextResponse.redirect(url);
    }
    const url = request.nextUrl.clone();
    url.pathname = `/cp${path === "/" ? "" : path}`;
    return NextResponse.rewrite(url);
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(supabaseUrl(), supabaseKey(), {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers ?? {}).forEach(([k, v]) => response.headers.set(k, v));
      },
    },
  });

  const { data } = await supabase.auth.getClaims();
  const path = request.nextUrl.pathname;
  const isPublic = PUBLIC_PATHS.some((p) => path === p || path.startsWith(p));

  if (!data?.claims && !isPublic) {
    const url = new URL("/login", requestOrigin(request));
    if (path !== "/") url.searchParams.set("next", path + request.nextUrl.search);
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|logo.png|.*\\.(?:png|jpg|jpeg|svg|webp|ico|woff2)$).*)"],
};
