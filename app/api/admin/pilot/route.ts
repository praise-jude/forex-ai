import { z } from "zod";
import { readCredentialKey } from "@/lib/members/credentials";
import { isPilotEnabled, setPilotEnabled } from "@/lib/members/pilotStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The pilot's master switch. Off until the owner turns it on; turning it off stops all copying at once. */
export async function GET() {
  return Response.json({ enabled: await isPilotEnabled(), keyConfigured: Boolean(readCredentialKey()) });
}

export async function POST(request: Request) {
  const parsed = z.object({ enabled: z.boolean() }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid_input", message: "Send {enabled: true or false}." }, { status: 400 });
  if (parsed.data.enabled && !readCredentialKey()) {
    return Response.json({ error: "no_key", message: "Set MEMBER_CRED_KEY on the server first, so tokens can be stored encrypted." }, { status: 409 });
  }
  await setPilotEnabled(parsed.data.enabled);
  return Response.json({ enabled: parsed.data.enabled });
}
