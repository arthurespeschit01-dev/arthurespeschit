import { describe, it, expect } from "vitest";
import fixture from "./recurrence-db-fixture.json";
import { nextCycle, projectOccurrences, recurrenceSummary, presetOf } from "@/lib/taskRecurrence";

describe("nextCycle", () => {
  it("dá a mesma data que a função do banco (agency_task_next_cycle)", () => {
    for (const [anchor, kind, n, days, after, expected] of fixture as [string, string, number, number[], string, string][])
      expect([anchor, kind, n, days, after, nextCycle(anchor, { recurrence: kind, recurrence_interval: n, recurrence_days: days }, after)])
        .toEqual([anchor, kind, n, days, after, expected]);
  });
});

describe("recorrência em texto e previsão", () => {
  const weekdays = { recurrence: "weekly", recurrence_interval: 1, recurrence_days: [1, 2, 3, 4, 5] };
  it("resume a regra", () => {
    expect(recurrenceSummary(weekdays)).toBe("Dias úteis (seg a sex)");
    expect(recurrenceSummary({ recurrence: "weekly", recurrence_interval: 1, recurrence_days: [3, 1] })).toBe("Toda segunda e quarta");
    expect(recurrenceSummary({ recurrence: "monthly", recurrence_interval: 2, recurrence_days: [10] })).toBe("A cada 2 meses, dia 10");
  });
  it("prevê as próximas datas e respeita a data final", () => {
    expect(projectOccurrences("2027-01-04", weekdays, "2027-01-04", "2027-01-11")).toEqual(["2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08", "2027-01-11"]);
    expect(projectOccurrences("2027-01-04", weekdays, "2027-01-04", "2027-01-11", "2027-01-06")).toEqual(["2027-01-05", "2027-01-06"]);
  });
  it("reconhece o atalho", () => {
    expect(presetOf(weekdays)).toBe("weekdays");
    expect(presetOf({ recurrence: "weekly", recurrence_interval: 2, recurrence_days: [] })).toBe("biweekly");
    expect(presetOf({ recurrence: "weekly", recurrence_interval: 1, recurrence_days: [1, 3] })).toBe("custom");
  });
});
