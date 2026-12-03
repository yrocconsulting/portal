"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type Item = { href: string; label: string; icon: React.ReactNode };

const I = {
  home: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  ticket: <path d="M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4zM13 5v14" />,
  clients: <path d="M3 21V7l9-4 9 4v14M9 21v-6h6v6M7 10h.01M12 10h.01M17 10h.01" />,
  inbox: <path d="M22 12h-6l-2 3h-4l-2-3H2M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />,
  visibility: <path d="M3 3v18h18M7 15l4-4 3 3 5-6" />,
  search: <path d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.35-4.35" />,
  reports: <path d="M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 15l2.5 2.5L16 12" />,
  ads: <path d="M4 10v4a1 1 0 0 0 1 1h2l5 4V5L7 9H5a1 1 0 0 0-1 1zM16 8.5a4.5 4.5 0 0 1 0 7M18.5 6a8 8 0 0 1 0 12" />,
  grid: <path d="M4 4h4v4H4zM10 4h4v4h-4zM16 4h4v4h-4zM4 10h4v4H4zM10 10h4v4h-4zM16 10h4v4h-4zM4 16h4v4H4zM10 16h4v4h-4zM16 16h4v4h-4z" />,
  gbp: <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />,
  drafts: <path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" />,
  revenue: <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />,
  onboarding: <path d="M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9" />,
  team: <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />,
};

function Icon({ d }: { d: React.ReactNode }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {d}
    </svg>
  );
}

type NavItem = Item & { child?: boolean };

export function Nav({ isAdmin }: { isAdmin: boolean }) {
  const path = usePathname();
  const items: NavItem[] = [
    { href: "/", label: "Dashboard", icon: <Icon d={I.home} /> },
    { href: "/tickets", label: "Tickets", icon: <Icon d={I.ticket} /> },
    { href: "/clients", label: "Clients", icon: <Icon d={I.clients} /> },
    // Client tools, shown under Clients.
    { href: "/reports", label: "Monthly reports", icon: <Icon d={I.reports} />, child: true },
    { href: "/visibility", label: "AI visibility", icon: <Icon d={I.visibility} />, child: true },
    { href: "/search-console", label: "Search Console", icon: <Icon d={I.search} />, child: true },
    { href: "/business-profiles", label: "Business Profiles", icon: <Icon d={I.gbp} />, child: true },
    { href: "/local-rankings", label: "Local rankings", icon: <Icon d={I.grid} />, child: true },
    { href: "/ads", label: "Facebook Ads", icon: <Icon d={I.ads} />, child: true },
    { href: "/drafts", label: "Content drafts", icon: <Icon d={I.drafts} />, child: true },
    ...(isAdmin ? [{ href: "/revenue", label: "Revenue", icon: <Icon d={I.revenue} />, child: true }] : []),
    { href: "/inbox", label: "Inbox", icon: <Icon d={I.inbox} /> },
    { href: "/onboarding", label: "Onboarding", icon: <Icon d={I.onboarding} /> },
    ...(isAdmin ? [{ href: "/team", label: "Team", icon: <Icon d={I.team} /> }] : []),
  ];
  const isActive = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`) || (href === "/reports" && path.startsWith("/packages")));
  return (
    <nav className="flex gap-1 overflow-x-auto md:flex-col">
      {items.map((it) => {
        const active = isActive(it.href);
        return (
          <Link
            key={it.href}
            href={it.href}
            className={`flex items-center whitespace-nowrap rounded-lg font-medium transition ${
              it.child ? "gap-2.5 py-1.5 pr-3 pl-3 text-[13px] md:ml-6 md:border-l md:border-white/10 md:rounded-l-none md:pl-3" : "gap-3 px-3 py-2 text-sm"
            } ${active ? "bg-white/10 text-white" : "text-white/65 hover:bg-white/5 hover:text-white"}`}
          >
            <span className={`${active ? "text-green" : ""} ${it.child ? "[&>svg]:h-4 [&>svg]:w-4" : ""}`}>{it.icon}</span>
            {it.label}
          </Link>
        );
      })}
    </nav>
  );
}
