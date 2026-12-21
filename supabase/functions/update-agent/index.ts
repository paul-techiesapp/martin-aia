// supabase/functions/update-agent/index.ts
// Admin-side agent/unit editing. A plain table update from the browser cannot
// touch auth.users, so changing a unit's email there left the login on the old
// address ("Invalid login credentials" with the new one). This function keeps
// the login email and agents.email in step.
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

function mapUniqueViolation(
  error: { code?: string; message?: string | null }
): { field: string; error: string } | null {
  if (error.code !== "23505") return null;
  const msg = error.message ?? "";
  if (msg.includes("agents_email_key")) return { field: "email", error: "This email is already in use" };
  if (msg.includes("agents_phone_key")) return { field: "phone", error: "This phone number is already in use" };
  if (msg.includes("agents_agent_code_key")) return { field: "agent_code", error: "This agent code is already in use" };
  if (msg.includes("agents_nric_unique") || msg.includes("agents_nric_key")) {
    return { field: "nric", error: "This NRIC is already in use" };
  }
  return null;
}

const ALLOWED_FIELDS = [
  "name",
  "email",
  "phone",
  "nric",
  "agent_code",
  "unit_name",
  "tier_id",
  "status",
  "is_unit_manager",
  "parent_agent_id",
];

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json(401, { error: "Unauthorized" });

    const token = authHeader.replace("Bearer ", "");
    const { data: { user: caller }, error: authError } = await createClient(
      supabaseUrl,
      supabaseAnonKey
    ).auth.getUser(token);

    // Admin check uses app_metadata (set only by the service role), never the
    // user-settable user_metadata, to prevent self-escalation via auth.updateUser.
    if (authError || !caller || caller.app_metadata?.role !== "admin") {
      return json(403, { error: "Only admins can update agents" });
    }

    const { id, ...fields } = (await req.json()) as Record<string, unknown> & { id?: string };
    if (!id) return json(400, { error: "id is required" });

    const updates: Record<string, unknown> = {};
    for (const key of ALLOWED_FIELDS) if (key in fields) updates[key] = fields[key];
    if (typeof updates.email === "string") updates.email = updates.email.trim();
    if ("nric" in updates && updates.nric === "") updates.nric = null;
    if (Object.keys(updates).length === 0) return json(400, { error: "No fields to update" });

    const { data: target, error: targetError } = await supabase
      .from("agents")
      .select("id, user_id, email")
      .eq("id", id)
      .single();
    if (targetError || !target) return json(404, { error: "Agent not found" });

    // Sync the login email first so a failure leaves the agents row untouched.
    // Compared against the real auth email (not agents.email) so re-saving a
    // row that had already drifted repairs its login too.
    let previousAuthEmail: string | null = null;
    if (typeof updates.email === "string" && updates.email && target.user_id) {
      const { data: authUser, error: getUserError } = await supabase.auth.admin.getUserById(
        target.user_id
      );
      if (getUserError || !authUser?.user) {
        return json(400, { error: getUserError?.message || "Login account not found for this agent" });
      }
      const currentAuthEmail = authUser.user.email ?? "";
      if (currentAuthEmail.toLowerCase() !== updates.email.toLowerCase()) {
        // GoTrue answers a duplicate email with a bare "Error updating user",
        // so catch the common case (another agent has it) here for a clear
        // field error. ilike = case-insensitive; its wildcards are escaped.
        const { data: clash } = await supabase
          .from("agents")
          .select("id")
          .ilike("email", updates.email.replace(/[\\%_]/g, "\\$&"))
          .neq("id", id)
          .limit(1);
        if (clash && clash.length > 0) {
          return json(409, { field: "email", error: "This email is already in use" });
        }
        const { error: authUpdateError } = await supabase.auth.admin.updateUserById(
          target.user_id,
          { email: updates.email, email_confirm: true }
        );
        if (authUpdateError) {
          const alreadyExists =
            authUpdateError.code === "email_exists" ||
            authUpdateError.message?.toLowerCase().includes("already");
          return json(
            alreadyExists ? 409 : 400,
            alreadyExists
              ? { field: "email", error: "Email is already registered" }
              : { error: authUpdateError.message || "Failed to update login email" }
          );
        }
        previousAuthEmail = currentAuthEmail;
      }
    }

    const { data: agent, error: updateError } = await supabase
      .from("agents")
      .update(updates)
      .eq("id", id)
      .select()
      .single();

    if (updateError) {
      // Put the login email back so it cannot diverge from agents.email.
      if (previousAuthEmail) {
        const { error: rollbackError } = await supabase.auth.admin.updateUserById(target.user_id, {
          email: previousAuthEmail,
          email_confirm: true,
        });
        if (rollbackError) console.error("update-agent rollback failed:", rollbackError.message);
      }
      const mapped = mapUniqueViolation(updateError);
      return json(
        mapped ? 409 : 400,
        mapped ?? { error: updateError.message || "Failed to update agent record" }
      );
    }

    return json(200, { success: true, agent });
  } catch (error) {
    console.error("update-agent error:", error);
    return json(500, { error: "Internal server error" });
  }
});
