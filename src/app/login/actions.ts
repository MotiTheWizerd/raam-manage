"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import {
  clearSessionCookie,
  getCurrentUser,
  logAuthEvent,
  setSessionCookie,
} from "@/lib/auth";

export type LoginState = {
  error?: string;
  errorAt?: number;
};

function fail(error: string): LoginState {
  return { error, errorAt: Date.now() };
}

export async function login(
  _prev: LoginState,
  formData: FormData
): Promise<LoginState> {
  const idRaw = String(formData.get("user_id") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  const id = parseInt(idRaw, 10);
  if (Number.isNaN(id)) return fail("משתמש לא חוקי");
  if (!password) return fail("נא להזין סיסמה");

  const row = db
    .prepare(
      `SELECT id, password FROM users WHERE id = ? AND is_active = 1`
    )
    .get(id) as { id: number; password: string | null } | undefined;

  if (!row || row.password !== password) {
    await logAuthEvent("login-failed", { user: id });
    return fail("סיסמה שגויה");
  }

  await setSessionCookie(row.id);
  await logAuthEvent("login", { user: row.id });
  redirect("/");
}

// `reason` comes from a hidden input: "manual" (the יציאה button), "shift-now"
// (ShiftGuard's התנתק עכשיו) or "shift-auto" (ShiftGuard's countdown).
export async function logout(formData?: FormData): Promise<void> {
  const user = await getCurrentUser();
  await logAuthEvent("logout", {
    user: user?.id,
    name: user?.lobbyist_name,
    reason: String(formData?.get("reason") ?? "unknown"),
  });
  await clearSessionCookie();
  redirect("/login");
}
