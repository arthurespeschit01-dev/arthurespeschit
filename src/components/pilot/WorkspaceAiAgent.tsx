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
  reply_mode: "new" | "all" | "test";
  role: "vender" | "qualificar" | "duvidas";
  disclose_ai: boolean;
  notify_email: string | null;
  ignored_phones: string[];
  handoff_keywords: string[];
  followup_minutes: number[];
}
type Knowledge = { id: string; title: string; kind: string; chars: number };
type Msg = { de: "cliente" | "empresa"; texto: string };
const TABS = [
  ["resumo", "Resumo"],
  ["sabe", "O que sabe"],
  ["atende", "Como atende"],
  ["chama", "Quando te chama"],
  ["followup", "Follow-up"],
  ["responde", "Quem responde"],
  ["testar", "Testar conversa"],
] as const;
const lines = (t: string) => t.split("\n").map((s) => s.trim()).filter(Boolean);
const chip = (on: boolean) =>
  `rounded-full border px-3 py-1.5 text-sm ${on ? "bg-primary text-primary-foreground border-primary" : "hover:bg-muted"}`;

export default function WorkspaceAiAgent({ workspace }: { workspace: string }) {
  const { user } = useAuth(),
    [tab, setTab] = useState<(typeof TABS)[number][0]>("resumo"),
    [a, setA] = useState<Agent | null>(null),
    [text, setText] = useState({ questions: "", test: "", ignored: "", keywords: "" }),
    [key, setKey] = useState(""),
    [busy, setBusy] = useState(false),
    [dirty, setDirty] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [chat, setChat] = useState<Msg[]>([]),
    [typed, setTyped] = useState(""),
    [status, setStatus] = useState(""),
    [k, setK] = useState({ title: "", text: "", url: "" });
  const q = useQuery({
    queryKey: ["workspace-ai-agent", user?.id, workspace],
    queryFn: async () => {
      const [agent, settings, stages, threads, knowledge] = await Promise.all([
        workspaceOperation<Agent>("ai_agent", { workspace_id: workspace }),
        workspaceOperation<{ enabled: boolean; configured: boolean; daily_limit: number }>("ai_settings", { workspace_id: workspace }),
        workspaceDb
          .from("agency_workspace_stages")
          .select("id,name,position,pipeline:agency_workspace_pipelines(name)")
          .eq("workspace_id", workspace)
          .order("position"),
        workspaceDb.from("agency_workspace_ai_threads").select("status").eq("workspace_id", workspace),
        workspaceOperation<Knowledge[]>("ai_knowledge", { workspace_id: workspace }),
      ]);
      if (stages.error) throw stages.error;
      return {
        agent,
        settings,
        stages: (stages.data || []) as unknown as { id: string; name: string; pipeline: { name: string } | null }[],
        threads: (threads.data || []) as { status: string }[],
        knowledge,
      };
    },
    refetchOnWindowFocus: false,
  });
  useEffect(() => {
    if (q.data && !a) {
      const g = q.data.agent;
      setA(g);
      setText({
        questions: (g.questions || []).join("\n"),
        test: (g.test_phones || []).join("\n"),
        ignored: (g.ignored_phones || []).join("\n"),
        keywords: (g.handoff_keywords || []).join("\n"),
      });
    }
  }, [q.data, a]);
  if (!a)
    return <p className="text-sm text-muted-foreground">{q.error ? (q.error as Error).message : "Carregando atendente…"}</p>;
  const set = <K extends keyof Agent>(f: K, v: Agent[K]) => {
    setA({ ...a, [f]: v });
    setDirty(true);
  };
  const setT = (f: keyof typeof text, v: string) => {
    setText({ ...text, [f]: v });
    setDirty(true);
  };
  const values = (enabled = a.enabled) => ({
    ...a,
    enabled,
    questions: lines(text.questions),
    test_phones: lines(text.test),
    ignored_phones: lines(text.ignored),
    handoff_keywords: lines(text.keywords),
  });
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
      setMessage(ok);
      await q.refetch();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const save = (enabled = a.enabled) =>
    run(async () => {
      const r = await workspaceOperation<Agent>("save_ai_agent", { workspace_id: workspace, values: values(enabled) });
      setA(r);
      setDirty(false);
    }, enabled ? "Atendente salva e ligada." : "Atendente salva.");
  const addKnowledge = (body: Record<string, unknown>) =>
    run(async () => {
      await workspaceOperation("add_ai_knowledge", { workspace_id: workspace, ...body });
      setK({ title: "", text: "", url: "" });
    }, "Adicionado ao que ela sabe.");
  const upload = (file: File) => {
    if (file.size > 10 * 1024 * 1024) return setError("Arquivo maior que 10 MB.");
    const reader = new FileReader();
    reader.onload = () =>
      void addKnowledge({ kind: "arquivo", name: file.name, title: k.title || file.name, data: String(reader.result).split(",")[1] || "" });
    reader.readAsDataURL(file);
  };
  const test = async (next: Msg[]) => {
    setBusy(true);
    setError("");
    try {
      const r = await workspaceOperation<{ reply: string; status: string; temperature: string; summary: string }>("test_ai_agent", {
        workspace_id: workspace,
        values: values(),
        conversation: next,
      });
      setChat([...next, { de: "empresa", texto: r.reply }]);
      setStatus(`Situação: ${r.status} · temperatura: ${r.temperature}${r.summary ? " · " + r.summary : ""}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const stageName = (id?: string | null) => q.data?.stages.find((s) => s.id === id)?.name || "não move";
  const stageSelect = (f: "qualified_stage_id" | "disqualified_stage_id" | "handoff_stage_id", label: string) => (
    <label className="text-sm block">
      {label}
      <select className={selectClass} value={a[f] || ""} onChange={(e) => set(f, e.target.value || null)}>
        <option value="">Não mover</option>
        {q.data?.stages.map((s) => (
          <option key={s.id} value={s.id}>
            {(s.pipeline?.name ? s.pipeline.name + " · " : "") + s.name}
          </option>
        ))}
      </select>
    </label>
  );
  const keyReady = !!q.data?.settings.configured && !!q.data?.settings.enabled;
  const missing = [
    !keyReady && "Conectar a chave da IA (aba Resumo)",
    !a.company.trim() && !a.instructions.trim() && !q.data?.knowledge.length && "Ensinar sobre a empresa (aba O que sabe)",
    !a.notify_email && "Definir o e-mail que recebe o aviso (aba Quando te chama)",
  ].filter(Boolean) as string[];
  const counts = (q.data?.threads || []).reduce<Record<string, number>>((m, t) => ({ ...m, [t.status]: (m[t.status] || 0) + 1 }), {});
  const followOptions: [number, string][] = [[60, "1 hora"], [240, "4 horas"], [720, "12 horas"], [1380, "23 horas"]];

  return (
    <div className="space-y-4">
      <section className="border rounded-xl p-4 space-y-3 bg-card">
        <div className="flex flex-wrap items-center gap-3 justify-between">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-lg bg-primary/15 text-primary grid place-items-center font-bold">{a.name.slice(0, 1).toUpperCase()}</div>
            <div>
              <input
                aria-label="Nome da atendente"
                className="bg-transparent font-semibold text-lg outline-none border-b border-transparent focus:border-primary"
                value={a.name}
                maxLength={60}
                onChange={(e) => set("name", e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Em atendimento: {counts.active || 0} · com a equipe: {(counts.human || 0) + (counts.handoff || 0) + (counts.limit || 0)} · qualificados: {counts.qualified || 0} · desqualificados: {counts.disqualified || 0}
                {counts.error ? ` · com erro: ${counts.error}` : ""}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Button variant="outline" size="sm" onClick={() => setTab("testar")}>
              Testar uma conversa
            </Button>
            <label className="flex items-center gap-2 text-sm">
              {a.enabled ? "Ligada" : "Desligada"}
              <Switch aria-label="Ligar atendente" checked={a.enabled} disabled={busy || (!a.enabled && missing.length > 0)} onCheckedChange={(v) => void save(v)} />
            </label>
          </div>
        </div>
        {missing.length > 0 && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            <p className="font-medium">Falta para ligar:</p>
            <ul className="list-disc pl-5">{missing.map((m) => <li key={m}>{m}</li>)}</ul>
          </div>
        )}
        <div role="tablist" className="flex flex-wrap gap-1">
          {TABS.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={chip(tab === id)} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
      </section>

      <section className="border rounded-xl p-4 space-y-4 bg-card">
        {tab === "resumo" && (
          <>
            <dl className="grid sm:grid-cols-[160px_1fr] gap-x-4 gap-y-3 text-sm">
              <dt className="text-xs uppercase text-muted-foreground">Foco</dt>
              <dd>{{ vender: "Apresentar e vender", qualificar: "Entender e passar para a equipe", duvidas: "Tirar dúvidas" }[a.role]}{a.goal ? ` · ${a.goal}` : ""}</dd>
              <dt className="text-xs uppercase text-muted-foreground">Jeito</dt>
              <dd>{a.tone || "Não definido"}</dd>
              <dt className="text-xs uppercase text-muted-foreground">Sabe</dt>
              <dd>{q.data?.knowledge.length || 0} itens na base{a.company ? " + texto da empresa" : ""}</dd>
              <dt className="text-xs uppercase text-muted-foreground">Descobre</dt>
              <dd>{lines(text.questions).join(" · ") || "Nada específico"}</dd>
              <dt className="text-xs uppercase text-muted-foreground">Chama a equipe</dt>
              <dd>{a.notify_email ? `Aviso para ${a.notify_email}` : "Ninguém recebe o aviso ainda"} · qualificado vai para {stageName(a.qualified_stage_id)}</dd>
              <dt className="text-xs uppercase text-muted-foreground">Responde</dt>
              <dd>{{ new: "Só leads novos (anúncio, formulário, link ou frase de entrada)", all: "Todos os leads do CRM", test: "Só números de teste" }[a.reply_mode]}</dd>
            </dl>
            <div className="border-t pt-4 space-y-2">
              <p className="font-medium text-sm">Chave da IA (Vercel AI Gateway)</p>
              <p className="text-xs text-muted-foreground">É a conta que paga a IA para pensar e responder (centavos por mensagem). {q.data?.settings.configured ? "Chave salva." : "Nenhuma chave salva."} {q.data?.settings.enabled ? "Ativa." : "Desativada."}</p>
              <div className="flex flex-wrap gap-2">
                <Input type="password" autoComplete="new-password" className="max-w-md" placeholder={q.data?.settings.configured ? "Chave salva · cole outra para trocar" : "Cole a chave da Vercel"} value={key} onChange={(e) => setKey(e.target.value)} />
                <Button
                  disabled={busy || (!key && keyReady)}
                  onClick={() =>
                    void run(async () => {
                      await workspaceOperation("save_ai_settings", { workspace_id: workspace, values: { api_key: key, enabled: true, daily_limit: q.data?.settings.daily_limit || 300 } });
                      setKey("");
                    }, "Chave da IA salva e ativa.")
                  }
                >
                  {keyReady ? "Trocar chave" : "Salvar e ativar"}
                </Button>
              </div>
            </div>
          </>
        )}

        {tab === "sabe" && (
          <>
            <label className="text-sm block">
              Sobre a empresa (o que vende, para quem, diferenciais, endereço, horário)
              <Textarea rows={6} maxLength={8000} value={a.company} onChange={(e) => set("company", e.target.value)} />
            </label>
            <div className="space-y-2">
              <p className="font-medium text-sm">Base de conhecimento</p>
              <p className="text-xs text-muted-foreground">Tabela de preços, perguntas frequentes, catálogo, políticas, roteiro de vendas. Ela só responde com o que estiver aqui.</p>
              {(q.data?.knowledge || []).map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                  <span className="truncate">
                    {item.kind === "site" ? "Site" : item.kind === "arquivo" ? "Arquivo" : "Texto"} · {item.title}
                    <span className="text-xs text-muted-foreground"> · {Math.max(1, Math.round(item.chars / 1000))} mil caracteres</span>
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => window.confirm(`Remover "${item.title}"?`) && void run(() => workspaceOperation("delete_ai_knowledge", { workspace_id: workspace, id: item.id }), "Removido.")}
                  >
                    Remover
                  </Button>
                </div>
              ))}
              {!q.data?.knowledge.length && <p className="text-sm text-muted-foreground">Nada na base ainda.</p>}
            </div>
            <Input placeholder="Título (ex.: Tabela de preços)" value={k.title} maxLength={200} onChange={(e) => setK({ ...k, title: e.target.value })} />
            <Textarea rows={5} placeholder="Cole um texto" value={k.text} onChange={(e) => setK({ ...k, text: e.target.value })} />
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy || k.text.trim().length < 10} onClick={() => void addKnowledge({ kind: "texto", title: k.title, content: k.text })}>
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
                <span className="inline-flex h-10 items-center rounded-md border px-4 text-sm cursor-pointer">Enviar arquivo (PDF, Word, TXT)</span>
              </label>
            </div>
            <div className="flex gap-2">
              <Input placeholder="https://site-da-empresa.com.br" value={k.url} onChange={(e) => setK({ ...k, url: e.target.value })} />
              <Button variant="outline" disabled={busy || !k.url.trim()} onClick={() => void addKnowledge({ kind: "site", title: k.title, url: k.url.trim() })}>
                Ler site
              </Button>
            </div>
          </>
        )}

        {tab === "atende" && (
          <>
            <div className="space-y-2">
              <p className="text-xs uppercase text-muted-foreground">O que ela faz</p>
              <div className="flex flex-wrap gap-2">
                {([["vender", "Apresentar e vender"], ["qualificar", "Entender e passar para a equipe"], ["duvidas", "Tirar dúvidas"]] as const).map(([v, l]) => (
                  <button key={v} className={chip(a.role === v)} onClick={() => set("role", v)}>
                    {l}
                  </button>
                ))}
              </div>
            </div>
            <label className="text-sm block">
              Objetivo da conversa
              <Input maxLength={2000} value={a.goal} placeholder="Ex.: agendar uma reunião de diagnóstico" onChange={(e) => set("goal", e.target.value)} />
            </label>
            <div className="space-y-2">
              <p className="text-xs uppercase text-muted-foreground">Jeito de falar</p>
              <div className="flex flex-wrap gap-2">
                {["Próximo e caloroso", "Profissional", "Leve, de WhatsApp", "Direto e objetivo"].map((t) => (
                  <button key={t} className={chip(a.tone.includes(t))} onClick={() => set("tone", a.tone.includes(t) ? a.tone.replace(t, "").replace(/^[,\s]+|[,\s]+$/g, "").replace(/,\s*,/g, ",") : [a.tone, t].filter(Boolean).join(", "))}>
                    {t}
                  </button>
                ))}
              </div>
              <Input maxLength={2000} value={a.tone} onChange={(e) => set("tone", e.target.value)} />
            </div>
            <label className="flex items-center justify-between gap-3 text-sm">
              Diz que é assistente virtual na primeira mensagem
              <Switch checked={a.disclose_ai} onCheckedChange={(v) => set("disclose_ai", v)} />
            </label>
            <label className="text-sm block">
              O que ela descobre no meio da conversa (um por linha)
              <Textarea rows={4} value={text.questions} placeholder={"O que a pessoa procura\nPara quando precisa\nOrçamento"} onChange={(e) => setT("questions", e.target.value)} />
            </label>
            <label className="text-sm block">
              Quando é qualificado
              <Textarea rows={2} maxLength={2000} value={a.qualify_rule} onChange={(e) => set("qualify_rule", e.target.value)} />
            </label>
            <label className="text-sm block">
              Roteiro e argumentos de venda (como responder objeções, o que oferecer, regras)
              <Textarea rows={8} maxLength={20000} value={a.instructions} onChange={(e) => set("instructions", e.target.value)} />
            </label>
            <label className="text-sm block">
              O que ela nunca faz
              <Textarea rows={2} maxLength={2000} value={a.never_do} placeholder="Ex.: dar desconto, prometer resultado, falar de concorrente" onChange={(e) => set("never_do", e.target.value)} />
            </label>
            <label className="text-sm block">
              Modelo de IA
              <select className={selectClass} value={a.model} onChange={(e) => set("model", e.target.value)}>
                <option value="openai/gpt-5.4-mini">Equilibrado (recomendado)</option>
                <option value="openai/gpt-5.4">Mais inteligente (custa mais)</option>
                <option value="openai/gpt-5.4-nano">Econômico</option>
              </select>
            </label>
          </>
        )}

        {tab === "chama" && (
          <>
            <label className="text-sm block">
              O aviso vai para (e-mail que recebe nome, situação e resumo do lead)
              <Input type="email" value={a.notify_email || ""} placeholder="voce@empresa.com.br" onChange={(e) => set("notify_email", e.target.value || null)} />
            </label>
            <label className="text-sm block">
              Ela chama a equipe quando
              <Textarea rows={3} maxLength={2000} value={a.handoff_when} placeholder="Ex.: pedir uma pessoa, pedir desconto, quiser marcar horário, reclamar" onChange={(e) => set("handoff_when", e.target.value)} />
            </label>
            <label className="text-sm block">
              Palavras que chamam a equipe na hora, sem a IA responder (uma por linha)
              <Textarea rows={3} value={text.keywords} placeholder={"procon\nadvogado\nreclamação"} onChange={(e) => setT("keywords", e.target.value)} />
            </label>
            <label className="text-sm block">
              Mensagem ao passar para a equipe
              <Input maxLength={1000} value={a.handoff_message} onChange={(e) => set("handoff_message", e.target.value)} />
            </label>
            <div className="grid md:grid-cols-3 gap-3">
              {stageSelect("qualified_stage_id", "Qualificado vai para")}
              {stageSelect("disqualified_stage_id", "Desqualificado vai para")}
              {stageSelect("handoff_stage_id", "Passou para a equipe vai para")}
            </div>
            <label className="text-sm block max-w-xs">
              Máximo de respostas da IA por conversa
              <Input type="number" min={1} max={60} value={a.max_replies} onChange={(e) => set("max_replies", Number(e.target.value))} />
            </label>
          </>
        )}

        {tab === "followup" && (
          <>
            <p className="text-sm text-muted-foreground">
              Se o lead parar de responder, ela retoma a conversa sozinha, escrevendo a partir do que foi falado. Até 3 tentativas, sempre dentro das 24h da última mensagem do lead (regra do WhatsApp). Para quando o lead responde ou a equipe assume.
            </p>
            <div className="flex flex-wrap gap-2">
              {followOptions.map(([m, l]) => {
                const on = a.followup_minutes.includes(m);
                return (
                  <button
                    key={m}
                    className={chip(on)}
                    onClick={() => set("followup_minutes", on ? a.followup_minutes.filter((x) => x !== m) : [...a.followup_minutes, m].sort((x, y) => x - y).slice(0, 3))}
                  >
                    Depois de {l}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">{a.followup_minutes.length ? `${a.followup_minutes.length} tentativa(s) configurada(s).` : "Sem follow-up."}</p>
          </>
        )}

        {tab === "responde" && (
          <>
            <div className="space-y-2">
              <p className="text-xs uppercase text-muted-foreground">Para quem</p>
              <div className="flex flex-wrap gap-2">
                {([["new", "Só leads novos"], ["all", "Todos os leads do CRM"], ["test", "Só números de teste"]] as const).map(([v, l]) => (
                  <button key={v} className={chip(a.reply_mode === v)} onClick={() => set("reply_mode", v)}>
                    {l}
                  </button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Lead novo = veio de anúncio, formulário, link rastreado ou mandou uma frase de entrada (configurada no WhatsApp). Família e contatos pessoais não viram lead, então ela nunca responde.
              </p>
            </div>
            {(a.reply_mode === "test" || !!text.test) && (
              <label className="text-sm block">
                Números de teste (com DDI e DDD, um por linha){a.reply_mode !== "test" && " · enquanto houver número aqui, ela só responde estes"}
                <Textarea rows={2} value={text.test} placeholder="5531999999999" onChange={(e) => setT("test", e.target.value)} />
              </label>
            )}
            <label className="text-sm block">
              Números com quem ela nunca conversa (família, fornecedores)
              <Textarea rows={3} value={text.ignored} placeholder="5531999999999" onChange={(e) => setT("ignored", e.target.value)} />
            </label>
            <p className="text-xs text-muted-foreground">Enquanto um funil da Central estiver conversando com o contato, ela não responde. Quando alguém da equipe escreve, ela para naquela conversa.</p>
            <label className="text-sm block max-w-sm">
              Volta a responder depois de a equipe ficar em silêncio por
              <select className={selectClass} value={a.resume_minutes ?? ""} onChange={(e) => set("resume_minutes", e.target.value ? Number(e.target.value) : null)}>
                <option value="">Nunca (só pelo botão na conversa)</option>
                <option value="30">30 minutos</option>
                <option value="60">1 hora</option>
                <option value="240">4 horas</option>
                <option value="1440">24 horas</option>
              </select>
            </label>
          </>
        )}

        {tab === "testar" && (
          <>
            <p className="text-sm text-muted-foreground">Simula a conversa com o que está na tela, sem enviar nada no WhatsApp. Gasta centavos da chave.</p>
            <div className="space-y-2 max-h-96 overflow-auto">
              {chat.map((m, i) => (
                <p key={i} className={`text-sm rounded-lg px-3 py-2 w-fit max-w-[85%] whitespace-pre-wrap ${m.de === "empresa" ? "bg-primary/10" : "bg-muted ml-auto"}`}>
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
          </>
        )}

        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {message && <p role="status" className="text-sm">{message}</p>}
      </section>

      {dirty && (
        <div className="sticky bottom-4 flex justify-center">
          <div className="flex items-center gap-3 rounded-xl border bg-card shadow-lg px-4 py-2 text-sm">
            Alterações não salvas
            <Button size="sm" variant="ghost" onClick={() => { setA(null); setDirty(false); void q.refetch(); }}>
              Descartar
            </Button>
            <Button size="sm" disabled={busy} onClick={() => void save()}>
              Salvar
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
