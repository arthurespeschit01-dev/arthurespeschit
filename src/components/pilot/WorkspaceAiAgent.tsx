import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { workspaceDb } from "@/lib/clientWorkspaces";
import { workspaceOperation, selectClass } from "@/lib/workspaceCommercial";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

interface Agent {
  enabled: boolean;
  name: string;
  company: string;
  tone: string;
  questions: string[];
  never_do: string;
  qualify_rule: string;
  handoff_when: string;
  qualified_stage_id?: string | null;
  disqualified_stage_id?: string | null;
  handoff_stage_id?: string | null;
  handoff_message: string;
  max_replies: number;
  resume_minutes: number | null;
  test_phones: string[];
  instructions: string;
  goal: string;
  model: string;
}
type Knowledge = { id: string; title: string; kind: string; source: string | null; chars: number };
type Msg = { de: "cliente" | "empresa"; texto: string };

export default function WorkspaceAiAgent({ workspace }: { workspace: string }) {
  const { user } = useAuth(),
    [a, setA] = useState<Agent | null>(null),
    [questions, setQuestions] = useState(""),
    [phones, setPhones] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [chat, setChat] = useState<Msg[]>([]),
    [typed, setTyped] = useState(""),
    [status, setStatus] = useState(""),
    [kTitle, setKTitle] = useState(""),
    [kText, setKText] = useState(""),
    [kUrl, setKUrl] = useState("");
  const q = useQuery({
    queryKey: ["workspace-ai-agent", user?.id, workspace],
    queryFn: async () => {
      const [agent, stages, threads, knowledge] = await Promise.all([
        workspaceOperation<Agent>("ai_agent", { workspace_id: workspace }),
        workspaceDb
          .from("agency_workspace_stages")
          .select("id,name,position,pipeline:agency_workspace_pipelines(name)")
          .eq("workspace_id", workspace)
          .order("position"),
        workspaceDb
          .from("agency_workspace_ai_threads")
          .select("status")
          .eq("workspace_id", workspace),
        workspaceOperation<Knowledge[]>("ai_knowledge", { workspace_id: workspace }),
      ]);
      if (stages.error) throw stages.error;
      return {
        agent,
        stages: (stages.data || []) as unknown as {
          id: string;
          name: string;
          pipeline: { name: string } | null;
        }[],
        threads: (threads.data || []) as { status: string }[],
        knowledge,
      };
    },
    refetchOnWindowFocus: false,
  });
  useEffect(() => {
    if (q.data && !a) {
      setA(q.data.agent);
      setQuestions((q.data.agent.questions || []).join("\n"));
      setPhones((q.data.agent.test_phones || []).join("\n"));
    }
  }, [q.data, a]);
  if (!a)
    return (
      <p className="text-sm text-muted-foreground">
        {q.error ? (q.error as Error).message : "Carregando agente…"}
      </p>
    );
  const set = (k: keyof Agent, v: unknown) => setA({ ...a, [k]: v });
  const values = (enabled = a.enabled) => ({
    ...a,
    enabled,
    questions: questions.split("\n").map((s) => s.trim()).filter(Boolean),
    test_phones: phones.split("\n").map((s) => s.trim()).filter(Boolean),
  });
  const save = async (enabled = a.enabled) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const r = await workspaceOperation<Agent>("save_ai_agent", {
        workspace_id: workspace,
        values: values(enabled),
      });
      setA(r);
      setMessage(r.enabled ? "IA salva e ligada." : "IA salva (desligada).");
      await q.refetch();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const test = async (next: Msg[]) => {
    setBusy(true);
    setError("");
    try {
      const r = await workspaceOperation<{
        reply: string;
        status: string;
        temperature: string;
      }>("test_ai_agent", {
        workspace_id: workspace,
        values: values(),
        conversation: next,
      });
      setChat([...next, { de: "empresa", texto: r.reply }]);
      setStatus(`Status: ${r.status} · temperatura: ${r.temperature}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const knowledge = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await workspaceOperation("add_ai_knowledge", { workspace_id: workspace, ...body });
      setKTitle("");
      setKText("");
      setKUrl("");
      setMessage("Adicionado à base de conhecimento.");
      await q.refetch();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const upload = (file: File) => {
    if (file.size > 10 * 1024 * 1024) return setError("Arquivo maior que 10 MB.");
    const reader = new FileReader();
    reader.onload = () =>
      void knowledge({
        kind: "arquivo",
        name: file.name,
        title: kTitle || file.name,
        data: String(reader.result).split(",")[1] || "",
      });
    reader.readAsDataURL(file);
  };
  const stageSelect = (k: "qualified_stage_id" | "disqualified_stage_id" | "handoff_stage_id", label: string) => (
    <label className="text-sm block">
      {label}
      <select
        className={selectClass}
        value={a[k] || ""}
        onChange={(e) => set(k, e.target.value || null)}
      >
        <option value="">Não mover</option>
        {q.data?.stages.map((s) => (
          <option key={s.id} value={s.id}>
            {(s.pipeline?.name ? s.pipeline.name + " · " : "") + s.name}
          </option>
        ))}
      </select>
    </label>
  );
  const counts = (q.data?.threads || []).reduce<Record<string, number>>(
    (m, t) => ({ ...m, [t.status]: (m[t.status] || 0) + 1 }),
    {},
  );
  return (
    <div className="space-y-4">
      <section className="border rounded-xl p-4 space-y-3">
        <div className="flex justify-between gap-3">
          <div>
            <h3 className="font-semibold">Atendente de IA (vendedora)</h3>
            <p className="text-sm text-muted-foreground">
              Atende como uma vendedora treinada com a base de conhecimento
              desta empresa: conversa, tira dúvidas, contorna objeções e leva o
              lead ao objetivo. Responde só leads novos (anúncio, formulário,
              link rastreado ou frase de entrada), grava o que descobriu no
              lead, move a etapa e passa para a equipe com um resumo. Para
              assim que alguém da equipe escrever na conversa.
            </p>
          </div>
          <Switch
            aria-label="Ligar atendente de IA"
            checked={a.enabled}
            disabled={busy}
            onCheckedChange={(v) => void save(v)}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          Usa a chave do AI Gateway da aba de conversões pela IA (precisa estar
          salva e ativa). Em atendimento: {counts.active || 0} · com a equipe:{" "}
          {(counts.human || 0) + (counts.handoff || 0) + (counts.limit || 0)} ·
          qualificados: {counts.qualified || 0} · desqualificados:{" "}
          {counts.disqualified || 0} · com erro: {counts.error || 0}
        </p>
        <label className="text-sm block">
          Nome da atendente
          <Input value={a.name} maxLength={60} onChange={(e) => set("name", e.target.value)} />
        </label>
        <label className="text-sm block">
          Sobre a empresa (o que vende, preços que pode dizer, endereço, horário)
          <Textarea rows={6} maxLength={8000} value={a.company} onChange={(e) => set("company", e.target.value)} />
        </label>
        <label className="text-sm block">
          Objetivo da conversa
          <Input maxLength={2000} value={a.goal} placeholder="Ex.: agendar uma reunião de diagnóstico com o lead qualificado" onChange={(e) => set("goal", e.target.value)} />
        </label>
        <label className="text-sm block">
          Como ela deve atender e vender (roteiro, argumentos, objeções, regras)
          <Textarea
            rows={10}
            maxLength={20000}
            value={a.instructions}
            placeholder={"Ex.: Comece se apresentando e perguntando como pode ajudar.\nSe o lead achar caro, mostre o retorno que outros clientes tiveram.\nSempre convide para uma reunião quando ele demonstrar interesse."}
            onChange={(e) => set("instructions", e.target.value)}
          />
        </label>
        <label className="text-sm block">
          Modelo de IA
          <select className={selectClass} value={a.model} onChange={(e) => set("model", e.target.value)}>
            <option value="openai/gpt-5.4-mini">Equilibrado (recomendado)</option>
            <option value="openai/gpt-5.4">Mais inteligente (custa mais)</option>
            <option value="openai/gpt-5.4-nano">Econômico</option>
          </select>
        </label>
        <label className="text-sm block">
          O que ela precisa descobrir no meio da conversa (opcional, um por linha)
          <Textarea
            rows={5}
            value={questions}
            placeholder={"Qual procedimento você procura?\nPara quando você pensa em fazer?\nQual bairro você mora?"}
            onChange={(e) => setQuestions(e.target.value)}
          />
        </label>
        <label className="text-sm block">
          Quando é qualificado
          <Textarea rows={2} maxLength={2000} value={a.qualify_rule} placeholder="Ex.: quer fazer nos próximos 30 dias e mora na região." onChange={(e) => set("qualify_rule", e.target.value)} />
        </label>
        <label className="text-sm block">
          Jeito de falar
          <Input maxLength={2000} value={a.tone} placeholder="Ex.: simpática, direta, trata por você" onChange={(e) => set("tone", e.target.value)} />
        </label>
        <label className="text-sm block">
          Nunca faz
          <Textarea rows={2} maxLength={2000} value={a.never_do} placeholder="Ex.: dar desconto, prometer resultado, falar de concorrente" onChange={(e) => set("never_do", e.target.value)} />
        </label>
        <label className="text-sm block">
          Passa para a equipe quando
          <Textarea rows={2} maxLength={2000} value={a.handoff_when} placeholder="Ex.: pedir desconto, quiser agendar, falar de reclamação" onChange={(e) => set("handoff_when", e.target.value)} />
        </label>
        <div className="grid md:grid-cols-3 gap-3">
          {stageSelect("qualified_stage_id", "Qualificado vai para")}
          {stageSelect("disqualified_stage_id", "Desqualificado vai para")}
          {stageSelect("handoff_stage_id", "Passou para a equipe vai para")}
        </div>
        <label className="text-sm block">
          Mensagem ao passar para a equipe (quando bate o limite)
          <Input maxLength={1000} value={a.handoff_message} onChange={(e) => set("handoff_message", e.target.value)} />
        </label>
        <div className="grid md:grid-cols-2 gap-3">
          <label className="text-sm block">
            Máximo de respostas da IA por conversa
            <Input type="number" min={1} max={60} value={a.max_replies} onChange={(e) => set("max_replies", Number(e.target.value))} />
          </label>
          <label className="text-sm block">
            Volta a responder após a equipe ficar em silêncio (minutos)
            <Input
              type="number"
              min={5}
              max={10080}
              placeholder="Vazio = só volta pelo botão na conversa"
              value={a.resume_minutes ?? ""}
              onChange={(e) => set("resume_minutes", e.target.value ? Number(e.target.value) : null)}
            />
          </label>
        </div>
        <label className="text-sm block">
          Só responder estes números (teste) — um por linha, com DDI e DDD. Vazio = todos os leads novos.
          <Textarea rows={2} value={phones} placeholder="5531999999999" onChange={(e) => setPhones(e.target.value)} />
        </label>
        <div className="flex justify-end">
          <Button disabled={busy} onClick={() => void save()}>
            Salvar atendente
          </Button>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {message && <p role="status" className="text-sm">{message}</p>}
      </section>
      <section className="border rounded-xl p-4 space-y-3">
        <h3 className="font-semibold">Base de conhecimento</h3>
        <p className="text-sm text-muted-foreground">
          Tudo o que a IA sabe sobre esta empresa: produtos, preços, políticas,
          perguntas frequentes, roteiro de vendas. Adicione textos, arquivos
          (PDF, DOCX, TXT) ou o site. Ela só responde com base nisso.
        </p>
        <div className="space-y-2">
          {(q.data?.knowledge || []).map((k) => (
            <div key={k.id} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
              <span className="truncate">
                {k.kind === "site" ? "🌐" : k.kind === "arquivo" ? "📄" : "📝"} {k.title}
                <span className="text-xs text-muted-foreground"> · {Math.round(k.chars / 1000)} mil caracteres</span>
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  if (!window.confirm(`Remover "${k.title}" da base?`)) return;
                  void workspaceOperation("delete_ai_knowledge", { workspace_id: workspace, id: k.id }).then(() => q.refetch(), (e) => setError((e as Error).message));
                }}
              >
                Remover
              </Button>
            </div>
          ))}
          {!q.data?.knowledge?.length && <p className="text-sm text-muted-foreground">Nada na base ainda.</p>}
        </div>
        <Input placeholder="Título (ex.: Tabela de preços, Perguntas frequentes)" value={kTitle} maxLength={200} onChange={(e) => setKTitle(e.target.value)} />
        <Textarea rows={5} placeholder="Cole aqui um texto (ex.: serviços, preços, condições, roteiro de vendas)" value={kText} onChange={(e) => setKText(e.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || kText.trim().length < 10} onClick={() => void knowledge({ kind: "texto", title: kTitle, content: kText })}>
            Adicionar texto
          </Button>
          <label className="inline-flex">
            <input
              type="file"
              className="hidden"
              accept=".pdf,.docx,.txt,.md,.csv"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) upload(f);
              }}
            />
            <span className="inline-flex h-10 items-center rounded-md border px-4 text-sm cursor-pointer">Enviar arquivo</span>
          </label>
        </div>
        <div className="flex gap-2">
          <Input placeholder="https://site-da-empresa.com.br" value={kUrl} onChange={(e) => setKUrl(e.target.value)} />
          <Button variant="outline" disabled={busy || !kUrl.trim()} onClick={() => void knowledge({ kind: "site", title: kTitle, url: kUrl.trim() })}>
            Ler site
          </Button>
        </div>
      </section>
      <section className="border rounded-xl p-4 space-y-3">
        <h3 className="font-semibold">Testar uma conversa</h3>
        <p className="text-sm text-muted-foreground">
          Simula a conversa com a configuração da tela, sem enviar nada no
          WhatsApp. Gasta créditos da chave.
        </p>
        <div className="space-y-2 max-h-80 overflow-auto">
          {chat.map((m, i) => (
            <p
              key={i}
              className={`text-sm rounded-lg px-3 py-2 w-fit max-w-[85%] whitespace-pre-wrap ${m.de === "empresa" ? "bg-primary/10" : "bg-muted ml-auto"}`}
            >
              {m.texto}
            </p>
          ))}
        </div>
        {status && <p className="text-xs text-muted-foreground">{status}</p>}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!typed.trim()) return;
            const next = [...chat, { de: "cliente" as const, texto: typed.trim() }];
            setChat(next);
            setTyped("");
            void test(next);
          }}
        >
          <Input value={typed} placeholder="Escreva como se fosse o lead" onChange={(e) => setTyped(e.target.value)} />
          <Button disabled={busy}>Enviar</Button>
          <Button type="button" variant="ghost" onClick={() => { setChat([]); setStatus(""); }}>
            Limpar
          </Button>
        </form>
      </section>
    </div>
  );
}
