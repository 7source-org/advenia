import type { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { reportCsv } from "./csv";
import { type ReportLabels, reportLabels } from "./labels";
import type { FrequencyReport, ParticipationReport, SwapHistoryReport } from "./schemas";
import { frequencyDocument, participationDocument, schedulesDocument, swapHistoryDocument } from "./tables";
import { frequency, participation, schedules, swapHistory } from "@test/helpers/report-fixtures";

const church = { name: "Igreja Adventista Central" };
const participationCsv = (report: ParticipationReport, labels: ReportLabels) =>
    reportCsv(participationDocument(report, labels, church).table);
const frequencyCsv = (report: FrequencyReport, labels: ReportLabels) => reportCsv(frequencyDocument(report, labels, church).table);
const swapHistoryCsv = (report: SwapHistoryReport, labels: ReportLabels, options: { timeZone: string; withReason: boolean }) =>
    reportCsv(swapHistoryDocument(report, labels, { church, ...options }).table);

/** The file's bytes: whether it starts with the UTF-8 byte order mark, and its text after it. */
async function read(stream: Readable) {
    const bytes = await buffer(stream);
    return { bom: bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), lines: bytes.subarray(3).toString("utf8").split("\n") };
}

describe("participationCsv", () => {
    it("writes UTF-8 with a BOM, translated headers and one row per person, the folded rows named", async () => {
        const csv = await read(participationCsv(participation, await reportLabels("pt-BR")));

        expect(csv.bom).toBe(true);
        expect(csv.lines).toEqual([
            "Pessoa,Observações,Serviu,Confirmadas (a realizar),Pendentes/Sem resposta,Recusadas",
            "João Gonçalves,,2,1,0,0",
            '"Iñaki, ""el Pastor""",Convidado; Inativo,1,0,1,0',
            // A name read as a formula by a spreadsheet is kept as text
            "'=cmd(),,0,0,0,0",
            "Aguardando consentimento,,0,0,1,0",
            "Pessoa removida,,0,0,0,1",
            "",
        ]);
    });

    it("writes Spanish headers and marks for es-419", async () => {
        const csv = await read(participationCsv(participation, await reportLabels("es-419")));

        expect(csv.lines[0]).toBe("Persona,Observaciones,Sirvió,Confirmadas (por realizar),Pendientes/Sin respuesta,Rechazadas");
        expect(csv.lines).toContain("Persona eliminada,,0,0,0,1");
    });
});

describe("frequencyCsv", () => {
    it("writes one row per Ministry and one per Position beneath it, rates as percentages, empty without a base", async () => {
        const csv = await read(frequencyCsv(frequency, await reportLabels("pt-BR")));

        expect(csv.bom).toBe(true);
        expect(csv.lines).toEqual([
            "Ministério,Função,Cultos,Meta,Preenchidas,Em aberto,Acima da meta,Confirmadas,Pendentes,Recusadas,Taxa de confirmação (%),Taxa de recusa (%)",
            "Música,,2,4,3,1,0,2,1,0,66.7,0",
            "Música,Geral,1,1,1,0,0,1,0,0,100,0",
            "Música,Teclado,1,3,2,1,0,1,1,0,50,0",
            "Recepção (Excluído),,0,0,0,0,0,0,0,0,,",
            "",
        ]);
    });

    it("writes Spanish headers for es-419", async () => {
        const csv = await read(frequencyCsv(frequency, await reportLabels("es-419")));

        expect(csv.lines[0]).toBe(
            "Ministerio,Función,Cultos,Meta,Cubiertos,Vacantes,Sobre la meta,Confirmadas,Pendientes,Rechazadas,Tasa de confirmación (%),Tasa de rechazo (%)",
        );
        expect(csv.lines[2]).toBe("Música,General,1,1,1,0,0,1,0,0,100,0");
    });
});

describe("swapHistoryCsv", () => {
    it("writes one row per request with translated kinds, outcomes and Void reasons, instants in the Church's time zone", async () => {
        const csv = await read(
            swapHistoryCsv(swapHistory, await reportLabels("pt-BR"), { timeZone: "America/Sao_Paulo", withReason: true }),
        );

        expect(csv.bom).toBe(true);
        expect(csv.lines).toEqual([
            "Pedido em,Tipo,Desfecho,Motivo da anulação,Ministério,Pedido por,Culto de quem pediu,Data do culto de quem pediu,Função de quem pediu,Pedido a,Culto pedido em troca,Data do culto pedido em troca,Função pedida em troca,Respondido em,Motivo",
            "2028-06-01 23:30,Troca,Aceito,,Música,João Gonçalves,Culto de Sábado,2028-06-10 09:00–11:00,Geral,Iñaki (Convidado; Inativo),Culto Jovem,2028-06-17 09:00–11:00,Operação,2028-06-03 09:00,Viagem à família",
            "2028-06-01 09:00,Repasse,Anulado,Um culto envolvido foi cancelado.,Som (Excluído),Pessoa removida,Vigília,2028-06-10 09:00–11:00 (dia seguinte),Operador,Aguardando consentimento,,,,,",
            "",
        ]);
    });

    it("leaves the reason column out for a viewer who may not read reasons", async () => {
        const csv = await read(
            swapHistoryCsv(swapHistory, await reportLabels("es-419"), { timeZone: "America/Sao_Paulo", withReason: false }),
        );

        expect(csv.lines[0]).not.toContain("Motivo,");
        expect(csv.lines[0]!.endsWith("Respondido el")).toBe(true);
        expect(csv.lines.join("\n")).not.toContain("Viagem");
    });
});

describe("schedulesCsv", () => {
    it("writes one row per Assignment, and one for a Position nobody holds and for a cancelled Service", async () => {
        const csv = await read(reportCsv(schedulesDocument(schedules, await reportLabels("pt-BR"), church).table));

        expect(csv.bom).toBe(true);
        expect(csv.lines).toEqual([
            "Data,Horário,Culto,Ministério,Função,Meta,Preenchidas,Em aberto,Acima da meta,Pessoa,Observações,Situação",
            "2028-06-10,09:00–11:00,Culto de Sábado,Música,Geral,1,2,0,1,João Gonçalves,,Confirmada",
            "2028-06-10,09:00–11:00,Culto de Sábado,Música,Geral,1,2,0,1,Iñaki Muñoz,Convidado; Inativo,Sem resposta",
            "2028-06-10,09:00–11:00,Culto de Sábado,Música,Geral,1,2,0,1,Pessoa removida,,Recusada",
            "2028-06-10,09:00–11:00,Culto de Sábado,Música,Teclado,2,0,2,0,,,",
            "2028-06-10,09:00–11:00,Culto de Sábado,Recepção (Excluído),Portão,1,1,0,0,Aguardando consentimento,,Pendente",
            "2028-06-16,09:00–11:00 (dia seguinte),Vigília,,,,,,,,,Cancelado",
            "",
        ]);
    });
});

describe("reportCsv properties", () => {
    it("always emits a UTF-8 BOM and escapes spreadsheet formula prefixes", async () => {
        const formulaPrefixArb = fc.constantFrom("=", "+", "-", "@");
        const safeTextArb = fc.string({ maxLength: 40 }).filter((s) => !s.includes("\r") && !s.includes("\n"));

        await fc.assert(
            fc.asyncProperty(
                formulaPrefixArb,
                safeTextArb,
                fc.option(fc.integer({ min: -1000, max: 1000 }), { nil: null }),
                async (prefix, rest, num) => {
                    const payload = `${prefix}${rest}`;
                    const csv = await read(
                        reportCsv({
                            columns: [
                                { label: "Name", type: "text", width: 20 },
                                { label: "Count", type: "number", width: 10 },
                            ],
                            rows: [{ cells: [payload, num] }],
                        }),
                    );

                    expect(csv.bom).toBe(true);
                    expect(csv.lines[0]).toBe("Name,Count");
                    const dataRow = csv.lines[1]!;
                    // Unquoted starts with '=, '+, '-, '@ ; quoted starts with "'=, "'+, "'-, "'@
                    expect(dataRow.startsWith(`'${prefix}`) || dataRow.startsWith(`"'${prefix}`)).toBe(true);
                },
            ),
            { numRuns: 60 },
        );
    });

    it("never throws for arbitrary text, numbers, nulls and dateTime cells", async () => {
        const cellTextArb = fc.option(fc.string({ maxLength: 60 }), { nil: null });
        await fc.assert(
            fc.asyncProperty(fc.array(cellTextArb, { minLength: 1, maxLength: 10 }), async (values) => {
                const csv = await read(
                    reportCsv({
                        columns: [
                            { label: "Text", type: "text", width: 20 },
                            { label: "When", type: "dateTime", width: 20 },
                        ],
                        rows: values.map((v) => ({ cells: [v, "2026-05-02T09:30"] })),
                    }),
                );

                expect(csv.bom).toBe(true);
                expect(csv.lines[0]).toBe("Text,When");
                expect(csv.lines.join("\n")).toContain("2026-05-02 09:30");
                expect(csv.lines.join("\n")).not.toContain("2026-05-02T09:30");
            }),
            { numRuns: 50 },
        );
    });
});
