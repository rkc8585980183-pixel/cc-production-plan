import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { email, password, full_name, role, allowed_tabs } = body;

    if (!email || !password) {
      return NextResponse.json({ error: "Email and password are required." }, { status: 400 });
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!url || !serviceKey) {
      return NextResponse.json(
        {
          error:
            "SUPABASE_SERVICE_ROLE_KEY is not configured in Vercel/Env. Add it to create users directly from this screen, or create the user in Supabase Authentication → Users and edit their access below.",
        },
        { status: 500 }
      );
    }

    const adminClient = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data, error } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: full_name || email.split("@")[0] },
    });

    if (error || !data.user) {
      return NextResponse.json({ error: error?.message || "Failed to create user." }, { status: 400 });
    }

    const { error: profileErr } = await adminClient
      .from("profiles")
      .upsert(
        {
          id: data.user.id,
          email,
          full_name: full_name || email.split("@")[0],
          role: role || "planner",
          allowed_tabs: Array.isArray(allowed_tabs) && allowed_tabs.length
            ? allowed_tabs
            : ["dashboard", "import", "export", "catalog", "hampers", "history"],
        },
        { onConflict: "id" }
      );

    if (profileErr) {
      return NextResponse.json({ error: profileErr.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true, user_id: data.user.id });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
