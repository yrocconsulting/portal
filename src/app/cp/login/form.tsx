"use client";

import { useActionState } from "react";
import { clientSignIn } from "../actions";

export function SignInForm() {
  const [state, action, pending] = useActionState(clientSignIn, {});
  return (
    <form action={action} className="card mt-5 space-y-3 p-5">
      <div>
        <label className="label" htmlFor="email">
          Email
        </label>
        <input id="email" name="email" type="email" autoComplete="email" required className="field" />
      </div>
      <div>
        <label className="label" htmlFor="password">
          Password
        </label>
        <input id="password" name="password" type="password" autoComplete="current-password" required className="field" />
      </div>
      {state.error && <p className="text-sm text-red-700">{state.error}</p>}
      <button className="btn-primary w-full" disabled={pending}>
        {pending ? "Signing in..." : "Sign in"}
      </button>
    </form>
  );
}
