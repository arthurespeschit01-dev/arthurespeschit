// O token já é validado pelo getUser da função; aqui só lemos o nível de 2FA (aal) da sessão.
export function sem2fa(req: Request): boolean {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  try {
    let part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    part += "=".repeat((4 - (part.length % 4)) % 4);
    const payload = JSON.parse(atob(part));
    return payload.role === "authenticated" && payload.aal !== "aal2";
  } catch {
    return true;
  }
}
