// @vitest-environment node
import { describe, expect, it } from "vitest";
import { frequency, participation, schedules, swapHistory } from "@test/helpers/report-fixtures";
import { readXlsx, valuesOf } from "@test/helpers/xlsx";
import { reportXlsx } from "./xlsx";
import { type ReportLabels, reportLabels } from "./labels";
import type { FrequencyReport, ParticipationReport, SwapHistoryReport } from "./schemas";
import { frequencyDocument, participationDocument, schedulesDocument, swapHistoryDocument } from "./tables";

const church = { name: "Igreja Adventista Central" };

const participationXlsx = (report: ParticipationReport, labels: ReportLabels, at: { name: string }) =>
    reportXlsx(participationDocument(report, labels, at));
const frequencyXlsx = (report: FrequencyReport, labels: ReportLabels, at: { name: string }) =>
    reportXlsx(frequencyDocument(report, labels, at));
const swapHistoryXlsx = (
    report: SwapHistoryReport,
    labels: ReportLabels,
    options: { church: { name: string }; timeZone: string; withReason: boolean },
) => reportXlsx(swapHistoryDocument(report, labels, options));

describe("participationXlsx", () => {
    it("names the Church, Report, period and filters above a bold header row frozen with them, then typed cells", async () => {
        const sheet = readXlsx(await participationXlsx(participation, await reportLabels("pt-BR"), church));

        expect(sheet.sheetName).toBe("Participação por pessoa");
        expect(sheet.rows.slice(0, 6).map(valuesOf)).toEqual([
            ["Igreja Adventista Central"],
            ["Participação por pessoa"],
            ["Período: 1 de junho de 2028 a 30 de junho de 2028"],
            ["Ministérios: Música, Recepção (Excluído)"],
            ["Convidados incluídos"],
            [],
        ]);
        expect(sheet.rows[0]![0]!.bold).toBe(true);
        expect(valuesOf(sheet.rows[6])).toEqual([
            "Pessoa",
            "Observações",
            "Serviu",
            "Confirmadas (a realizar)",
            "Pendentes/Sem resposta",
            "Recusadas",
        ]);
        expect(sheet.rows[6]!.every((cell) => cell?.bold)).toBe(true);
        // Everything down to the header row stays in view while scrolling
        expect(sheet.frozenRows).toBe(7);
        expect(sheet.columnWidths).toHaveLength(6);

        expect(sheet.rows.slice(7).map(valuesOf)).toEqual([
            ["João Gonçalves", null, 2, 1, 0, 0],
            ['Iñaki, "el Pastor"', "Convidado; Inativo", 1, 0, 1, 0],
            ["=cmd()", null, 0, 0, 0, 0],
            ["Aguardando consentimento", null, 0, 0, 1, 0],
            ["Pessoa removida", null, 0, 0, 0, 1],
        ]);
        expect(sheet.rows[8]!.map((cell) => cell?.type)).toEqual(["string", "string", "number", "number", "number", "number"]);
        // A name a spreadsheet would run as a formula is plain text
        expect(sheet.rows[9]![0]).toMatchObject({ value: "=cmd()", type: "string", bold: false });
    });

    it("writes Spanish headers, title and filters for es-419", async () => {
        const sheet = readXlsx(
            await participationXlsx(
                { ...participation, filters: { ...participation.filters, includeGuests: false } },
                await reportLabels("es-419"),
                church,
            ),
        );

        expect(sheet.sheetName).toBe("Participación por persona");
        expect(valuesOf(sheet.rows[4])).toEqual(["Invitados no incluidos"]);
        expect(valuesOf(sheet.rows[6])[0]).toBe("Persona");
        expect(valuesOf(sheet.rows[11])[0]).toBe("Persona eliminada");
    });
});

describe("frequencyXlsx", () => {
    it("writes each Ministry's row in bold above its Positions', rates as numbers, empty without a base", async () => {
        const sheet = readXlsx(await frequencyXlsx(frequency, await reportLabels("pt-BR"), church));

        expect(sheet.sheetName).toBe("Frequência por ministério");
        expect(valuesOf(sheet.rows[3])).toEqual(["Ministérios: Nenhum"]);
        expect(valuesOf(sheet.rows[6])).toEqual([
            "Ministério",
            "Função",
            "Cultos",
            "Meta",
            "Preenchidas",
            "Em aberto",
            "Acima da meta",
            "Confirmadas",
            "Pendentes",
            "Recusadas",
            "Taxa de confirmação (%)",
            "Taxa de recusa (%)",
        ]);
        expect(sheet.rows.slice(7).map(valuesOf)).toEqual([
            ["Música", null, 2, 4, 3, 1, 0, 2, 1, 0, 66.7, 0],
            ["Música", "Geral", 1, 1, 1, 0, 0, 1, 0, 0, 100, 0],
            ["Música", "Teclado", 1, 3, 2, 1, 0, 1, 1, 0, 50, 0],
            ["Recepção (Excluído)", null, 0, 0, 0, 0, 0, 0, 0, 0],
        ]);
        expect(sheet.rows[7]![0]!.bold).toBe(true);
        expect(sheet.rows[8]![0]!.bold).toBe(false);
        expect(sheet.rows[7]![10]).toMatchObject({ value: 66.7, type: "number", format: "0.0" });
    });
});

describe("swapHistoryXlsx", () => {
    it("writes request and answer instants as dates and times in the Church's time zone, with the outcome and kind filters", async () => {
        const sheet = readXlsx(
            await swapHistoryXlsx(
                { ...swapHistory, filters: { ...swapHistory.filters, outcome: ["accepted", "void"], kind: [] } },
                await reportLabels("pt-BR"),
                { church, timeZone: "America/Sao_Paulo", withReason: true },
            ),
        );

        expect(sheet.sheetName).toBe("Histórico de trocas");
        expect(sheet.rows.slice(2, 8).map(valuesOf)).toEqual([
            ["Período: 1 de junho de 2028 a 30 de junho de 2028"],
            ["Ministérios: Nenhum"],
            ["Convidados incluídos"],
            ["Desfechos: Aceito, Anulado"],
            ["Tipos: Trocas e repasses"],
            [],
        ]);
        expect(sheet.frozenRows).toBe(9);
        expect(valuesOf(sheet.rows[8]).at(-1)).toBe("Motivo");
        expect(valuesOf(sheet.rows[9])).toEqual([
            "2028-06-01T23:30",
            "Troca",
            "Aceito",
            null,
            "Música",
            "João Gonçalves",
            "Culto de Sábado",
            "2028-06-10 09:00–11:00",
            "Geral",
            "Iñaki (Convidado; Inativo)",
            "Culto Jovem",
            "2028-06-17 09:00–11:00",
            "Operação",
            "2028-06-03T09:00",
            "Viagem à família",
        ]);
        expect(sheet.rows[9]![0]).toMatchObject({ type: "date", format: "yyyy-mm-dd hh:mm" });
        expect(valuesOf(sheet.rows[10]).slice(0, 4)).toEqual([
            "2028-06-01T09:00",
            "Repasse",
            "Anulado",
            "Um culto envolvido foi cancelado.",
        ]);
    });

    it("leaves the reason column out for a viewer who may not read reasons", async () => {
        const sheet = readXlsx(
            await swapHistoryXlsx(swapHistory, await reportLabels("es-419"), { church, timeZone: "America/Sao_Paulo", withReason: false }),
        );

        expect(valuesOf(sheet.rows[8]).at(-1)).toBe("Respondido el");
        expect(sheet.rows.flat().some((cell) => String(cell?.value).includes("Viagem"))).toBe(false);
    });
});

describe("schedulesXlsx", () => {
    it("writes the same rows as the CSV, dates as dates and coverage as numbers, in es-419", async () => {
        const sheet = readXlsx(await reportXlsx(schedulesDocument(schedules, await reportLabels("es-419"), church)));

        expect(sheet.sheetName).toBe("Turnos por período");
        expect(valuesOf(sheet.rows[6])).toEqual([
            "Fecha",
            "Horario",
            "Culto",
            "Ministerio",
            "Función",
            "Meta",
            "Cubiertos",
            "Vacantes",
            "Sobre la meta",
            "Persona",
            "Observaciones",
            "Estado",
        ]);
        expect(sheet.frozenRows).toBe(7);
        const rows = sheet.rows.slice(7);
        expect(rows).toHaveLength(6);
        expect(rows[0]![0]!.type).toBe("date");
        expect(valuesOf(rows[0]).slice(4)).toEqual(["General", 1, 2, 0, 1, "João Gonçalves", null, "Confirmada"]);
        expect(valuesOf(rows[3]).slice(4, 9)).toEqual(["Teclado", 2, 0, 2, 0]);
        expect(valuesOf(rows[5]).at(-1)).toBe("Cancelado");
    });
});
