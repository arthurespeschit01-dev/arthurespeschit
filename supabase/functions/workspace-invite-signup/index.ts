// Cria a conta de quem recebeu um convite de equipe. O cadastro público fica desligado no Auth;
// o token do convite (64 hex, enviado por e-mail) prova o e-mail. A conta nova vira "só subconta"
// pelo trigger a_workspace_invited_identity, antes do trigger que criaria uma agência.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.103.2";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers });
const db = createClient(Deno.env.get("SUPABASE_URL") || "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "", {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return reply({ error: "Método não permitido." }, 405);
  try {
    const { token, password } = await req.json().catch(() => ({}));
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return reply({ error: "Link inválido." }, 400);
    if (typeof password !== "string" || password.length < 8 || password.length > 72)
      return reply({ error: "A senha precisa ter entre 8 e 72 caracteres." }, 400);
    const { data: invite } = await db
      .from("agency_workspace_invitations")
      .select("email,status,expires_at,workspace_id")
      .eq("token", token)
      .maybeSingle();
    if (!invite || invite.status !== "pending" || Date.parse(invite.expires_at) < Date.now())
      return reply({ error: "Convite inválido, expirado ou já usado." }, 400);
    const { data: ok } = await db.rpc("agency_workspace_available", { p_workspace: invite.workspace_id });
    if (!ok) return reply({ error: "Subconta indisponível." }, 400);
    const { error } = await db.auth.admin.createUser({ email: invite.email, password, email_confirm: true });
    if (error)
      return reply({
        error: /already|registered|exists/i.test(error.message)
          ? "Este e-mail já tem conta. Use a opção Entrar."
          : "Não foi possível criar a conta.",
      }, 400);
    return reply({ ok: true });
  } catch {
    return reply({ error: "Não foi possível criar a conta." }, 500);
  }
});
