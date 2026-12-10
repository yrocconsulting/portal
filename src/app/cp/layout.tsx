import type { Metadata } from "next";
import { getClientSession } from "@/lib/client-portal/auth";
import { cpBase } from "@/lib/client-portal/base";
import { clientSignOut } from "./actions";

export const metadata: Metadata = {
  title: { default: "Client Review", template: "%s | Yroc Consulting Client Review" },
  robots: { index: false, follow: false },
};

/** Client review portal shell: Yroc header, the client's name, sign out. No staff navigation. */
export default async function ClientPortalLayout({ children }: LayoutProps<"/cp">) {
  const [s, base] = await Promise.all([getClientSession(), cpBase()]);
  return (
    <div className="min-h-screen bg-bg">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <a href={`${base}/`} className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="Yroc Consulting" className="h-9 w-auto" />
            <span className="hidden border-l border-line pl-3 text-sm font-semibold text-muted sm:inline">Client Review</span>
          </a>
          {s && (
            <div className="flex items-center gap-3 text-sm">
              <span className="text-muted">
                <b className="text-ink">{s.clientName}</b>
                <span className="hidden sm:inline"> · {s.name || s.email}</span>
              </span>
              <form action={clientSignOut}>
                <button className="btn-ghost py-1.5 text-xs">Sign out</button>
              </form>
            </div>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8">{children}</main>
      <footer className="mx-auto max-w-5xl px-4 pb-10 text-xs text-muted">Questions? Reply to the email we sent you, or contact your account manager.</footer>
    </div>
  );
}
