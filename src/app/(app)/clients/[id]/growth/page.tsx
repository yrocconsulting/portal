import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { WhiteLabelBadge } from "@/components/badges";
import { requireStaff } from "@/lib/auth";
import { loadGrowth } from "@/lib/growth";
import { createClient } from "@/lib/supabase/server";
import { GrowthBoard } from "./board";

export async function generateMetadata({ params }: PageProps<"/clients/[id]/growth">): Promise<Metadata> {
  const { id } = await params;
  const supabase = await createClient();
  const { data } = await supabase.from("clients").select("name").eq("id", id).maybeSingle();
  return { title: data ? `${data.name}: growth` : "Growth" };
}

/** A client's growth over time: AI visibility, Google Search and Google Maps, week by week. */
export default async function GrowthPage({ params }: PageProps<"/clients/[id]/growth">) {
  await requireStaff();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const { data: c } = await supabase.from("clients").select("id, name, domain, tracking_domain, gsc_site_url, white_label, industry").eq("id", id).maybeSingle();
  if (!c) notFound();
  const data = await loadGrowth(c);

  return (
    <div className="space-y-6">
      <div>
        <Link href={`/clients/${c.id}`} className="text-sm text-muted hover:text-ink">
          ← {c.name}
        </Link>
        <h1 className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-bold">
          Growth {c.white_label && <WhiteLabelBadge />}
        </h1>
        <p className="mt-1 text-sm text-muted">
          AI visibility{data.domain ? ` (${data.domain})` : ""}, Google Search{data.site ? ` (${data.site.replace(/^sc-domain:/, "")})` : ""} and Google Maps, week by week.
        </p>
      </div>
      <GrowthBoard data={data} clientName={c.name} industry={c.industry} whiteLabel={!!c.white_label} />
    </div>
  );
}
