import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { workspaceOperation } from "@/lib/workspaceCommercial";
import { defaultOptOutPhrases } from "../../../supabase/functions/_shared/workspace-whatsapp-preferences";
export default function WorkspaceWhatsAppOptOut({
  workspace,
}: {
  workspace: string;
}) {
  const { user } = useAuth(),
    [enabled, setEnabled] = useState(true),
    [phrases, setPhrases] = useState(defaultOptOutPhrases.join("\n")),
    [leadFilter, setLeadFilter] = useState(true),
    [leadPhrases, setLeadPhrases] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const q = useQuery({
    queryKey: ["workspace-whatsapp-preferences", user?.id, workspace],
    queryFn: () =>
      workspaceOperation<{
        optout_enabled: boolean;
        phrases: string[];
        lead_filter: boolean;
        lead_phrases: string[];
      }>(
        "whatsapp_preferences",
        { workspace_id: workspace },
      ),
    refetchOnWindowFocus: false,
  });
  useEffect(() => {
    if (q.data) {
      setEnabled(q.data.optout_enabled ?? true);
      setPhrases((q.data.phrases || defaultOptOutPhrases).join("\n"));
      setLeadFilter(q.data.lead_filter ?? true);
      setLeadPhrases((q.data.lead_phrases || []).join("\n"));
    }
  }, [q.data]);
  const save = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await workspaceOperation("save_whatsapp_preferences", {
        workspace_id: workspace,
        values: {
          optout_enabled: enabled,
          phrases: phrases
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean),
          lead_filter: leadFilter,
          lead_phrases: leadPhrases
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean),
        },
      });
      await q.refetch();
      setMessage("Preferências salvas.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
    <section className="rounded-xl border bg-card p-4 space-y-4">
      <div className="flex justify-between gap-3">
        <div>
          <h3 className="font-semibold">Quem vira lead novo</h3>
          <p className="text-sm text-muted-foreground">
            Com o filtro ligado, só entra no CRM quem veio de anúncio da Meta,
            de link rastreado ou mandou uma das frases abaixo. Família, amigos
            e fornecedores continuam nas conversas, mas não viram lead nem
            recebem a IA.
          </p>
        </div>
        <Switch
          aria-label="Filtrar quem vira lead"
          checked={leadFilter}
          disabled={busy || q.isPending}
          onCheckedChange={setLeadFilter}
        />
      </div>
      <label className="block text-sm space-y-2">
        <span>Frases de entrada (uma por linha)</span>
        <Textarea
          aria-label="Frases de entrada"
          rows={5}
          value={leadPhrases}
          disabled={!leadFilter}
          onChange={(e) => setLeadPhrases(e.target.value)}
          maxLength={5050}
          placeholder={"vim pelo site\nvim pelo anúncio"}
        />
      </label>
      <p className="text-xs text-muted-foreground">
        Basta a mensagem conter a frase. Ignora maiúsculas e acentos. Use a
        mesma frase no botão de WhatsApp do site e no texto pronto dos
        anúncios.
      </p>
      <div className="flex justify-end">
        <Button disabled={busy || q.isPending} onClick={() => void save()}>
          Salvar entrada de leads
        </Button>
      </div>
    </section>
    <section className="rounded-xl border bg-card p-4 space-y-4">
      <div className="flex justify-between gap-3">
        <div>
          <h3 className="font-semibold">Descadastro automático</h3>
          <p className="text-sm text-muted-foreground">
            Quem responder uma destas frases deixa de receber mensagens
            automáticas.
          </p>
        </div>
        <Switch
          aria-label="Ativar descadastro automático"
          checked={enabled}
          disabled={busy || q.isPending}
          onCheckedChange={setEnabled}
        />
      </div>
      <label className="block text-sm space-y-2">
        <span>Frases</span>
        <Textarea
          aria-label="Frases de descadastro"
          rows={7}
          value={phrases}
          onChange={(e) => setPhrases(e.target.value)}
          maxLength={5050}
        />
      </label>
      <p className="text-xs text-muted-foreground">
        Uma frase por linha. Ignora diferenças de maiúsculas e acentos. O
        histórico é preservado, e a equipe ainda pode responder manualmente ao
        contato.
      </p>
      <div className="flex justify-between items-center gap-3">
        <span className="text-xs text-muted-foreground">
          {phrases.split("\n").filter((s) => s.trim()).length} frases
        </span>
        <div className="flex gap-2">
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setPhrases(defaultOptOutPhrases.join("\n"));
              setEnabled(true);
            }}
          >
            Restaurar padrão
          </Button>
          <Button disabled={busy || q.isPending} onClick={() => void save()}>
            Salvar descadastro
          </Button>
        </div>
      </div>
      {(error || q.error) && (
        <p role="alert" className="text-sm text-destructive">
          {error || q.error?.message}
        </p>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </section>
    </>
  );
}
