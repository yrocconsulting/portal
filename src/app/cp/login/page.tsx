import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getClientSession } from "@/lib/client-portal/auth";
import { cpBase } from "@/lib/client-portal/base";
import { SignInForm } from "./form";

export const metadata: Metadata = { title: "Sign in" };

export default async function ClientLogin() {
  if (await getClientSession()) redirect(`${await cpBase()}/`);
  return (
    <div className="mx-auto max-w-sm py-6">
      <h1 className="text-2xl font-bold">Sign in to review</h1>
      <p className="mt-1 text-sm text-muted">Use your email address and the password we gave you.</p>
      <SignInForm />
    </div>
  );
}
