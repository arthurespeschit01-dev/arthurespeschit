import { describe, it, expect } from "vitest";
import { contactKey, filterLeads, leadSummary, relativeTime, whatsappDigits } from "@/lib/workspaceCrm";
import type { WorkspaceLead, WorkspaceStage } from "@/lib/clientWorkspaces";

const lead = (p: Partial<WorkspaceLead>): WorkspaceLead => ({
  id: "1", workspace_id: "w", pipeline_id: "p", stage_id: "a", name: "Ana", phone: "", email: "",
  value: 0, notes: "", created_at: "2026-12-29T10:00:00Z", ...p,
});
const stages = [
  { id: "a", kind: "open" },
  { id: "g", kind: "won" },
  { id: "x", kind: "lost" },
] as WorkspaceStage[];

describe("CRM", () => {
  it("telefone com e sem o 9 é o mesmo contato", () => {
    expect(contactKey("5531988887777")).toBe(contactKey("553188887777"));
    expect(contactKey("5531988887777")).not.toBe(contactKey("5531988887778"));
    expect(contactKey("120363@g.us")).toBe("120363@g.us");
    expect(whatsappDigits("(31) 98888-7777")).toBe("5531988887777");
  });
  it("filtra por busca, origem, tag e responsável", () => {
    const leads = [
      lead({ id: "1", name: "Ana", source_type: "whatsapp", tags: ["vip"], assignee_user_id: "u1" }),
      lead({ id: "2", name: "Bruno", source_type: "form" }),
    ];
    expect(filterLeads(leads, { search: "bru" }).map((l) => l.id)).toEqual(["2"]);
    expect(filterLeads(leads, { source: "whatsapp", tag: "vip" }).map((l) => l.id)).toEqual(["1"]);
    expect(filterLeads(leads, { mine: "u2" })).toEqual([]);
    expect(filterLeads(leads, { source: "manual" })).toEqual([]);
  });
  it("resume os leads do período", () => {
    const s = leadSummary(
      [
        lead({ id: "1", value: 100, source_type: "whatsapp" }),
        lead({ id: "2", stage_id: "g", value: 50, created_at: "2026-01-01T00:00:00Z" }),
        lead({ id: "3", stage_id: "x", source_type: "form" }),
      ],
      stages,
      Date.parse("2026-12-01T00:00:00Z"),
    );
    expect(s).toMatchObject({ fresh: 2, bySource: { whatsapp: 1, form: 1 }, open: 1, won: 1, lost: 1, openValue: 100, wonValue: 50 });
  });
  it("mostra tempo relativo", () => {
    const now = Date.parse("2026-12-29T12:00:00Z");
    expect(relativeTime("2026-12-29T10:00:00Z", now)).toBe("há 2h");
    expect(relativeTime("2026-12-29T11:55:00Z", now)).toBe("há 5 min");
  });
});

import { messageLabel } from "@/lib/workspaceCrm";
describe("messageLabel", () => {
  it("troca marcador por texto e mantém mensagem normal", () => {
    expect(messageLabel("[sticker]")).toBe("Figurinha");
    expect(messageLabel("oi")).toBe("oi");
  });
});

import { stageColor } from "@/lib/workspaceCrm";
describe("stageColor", () => {
  it("respeita cor escolhida e dá cor própria à padrão", () => {
    expect(stageColor({ color: "#123456" }, 0)).toBe("#123456");
    expect(stageColor({ color: "#8B5CF6", kind: "won" }, 3)).toBe("#22c55e");
    expect(stageColor({ color: "#8b5cf6", kind: "open" }, 1)).toBe("#3b82f6");
  });
});

import { whatsappWindow } from "@/lib/workspaceCrm";
describe("whatsappWindow", () => {
  const now = Date.parse("2026-12-31T12:00:00Z");
  it("aberta até 24h depois da última mensagem do contato", () => {
    expect(whatsappWindow("2026-12-31T02:00:00Z", now)).toEqual({ open: true, hoursLeft: 14 });
    expect(whatsappWindow("2026-12-30T11:00:00Z", now).open).toBe(false);
    expect(whatsappWindow(null, now).open).toBe(false);
  });
});
