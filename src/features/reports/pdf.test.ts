// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readPdf } from "@test/helpers/pdf";
import { frequency, participation, swapHistory } from "@test/helpers/report-fixtures";
import { reportPdf } from "./pdf";
import { type ReportLabels, reportLabels } from "./labels";
import type { FrequencyReport, ParticipationReport, ParticipationRow, SwapHistoryReport } from "./schemas";
import { frequencyDocument, participationDocument, swapHistoryDocument } from "./tables";

const church = { name: "Igreja Adventista Central" };

const participationPdf = (report: ParticipationReport, labels: ReportLabels, at: { name: string }) =>
    reportPdf(participationDocument(report, labels, at), labels);
const frequencyPdf = (report: FrequencyReport, labels: ReportLabels, at: { name: string }) =>
    reportPdf(frequencyDocument(report, labels, at), labels);
const swapHistoryPdf = (
    report: SwapHistoryReport,
    labels: ReportLabels,
    options: { church: { name: string }; timeZone: string; withReason: boolean },
) => reportPdf(swapHistoryDocument(report, labels, options), labels);

describe("participationPdf", () => {
    it("parses, embeds Outfit and carries the Church, Report, period, filters, table and page number in pt-BR", async () => {
        const pdf = await readPdf(await participationPdf(participation, await reportLabels("pt-BR"), church));

        expect(pdf.fonts).toEqual(["Outfit-Regular", "Outfit-SemiBold"]);
        expect(pdf.pages).toHaveLength(1);
        const [page] = pdf.pages;
        for (const text of [
            "Igreja Adventista Central",
            "Participação por pessoa",
            "Período: 1 de junho de 2028 a 30 de junho de 2028",
            "Ministérios: Música, Recepção (Excluído)",
            "Convidados incluídos",
            "Pessoa Observações Serviu Confirmadas (a realizar) Pendentes/Sem resposta Recusadas",
            "João Gonçalves 2 1 0 0",
            'Iñaki, "el Pastor" Convidado; Inativo 1 0 1 0',
            "=cmd() 0 0 0 0",
            "Aguardando consentimento 0 0 1 0",
            "Pessoa removida 0 0 0 1",
            "Página 1 de 1",
        ]) {
            expect(page).toContain(text);
        }
    });

    it("repeats the table's header row on every page, numbering the pages, in es-419", async () => {
        const rows: ParticipationRow[] = Array.from({ length: 90 }, (_, index) => ({
            person: { id: `p${index}`, name: `Iñaki Muñoz ${index}`, guest: false, inactive: false },
            removed: false,
            awaitingConsent: false,
            served: index,
            confirmedUpcoming: 0,
            pendingOrNoResponse: 0,
            declined: 0,
        }));
        const pdf = await readPdf(await participationPdf({ ...participation, rows }, await reportLabels("es-419"), church));

        expect(pdf.pages.length).toBeGreaterThan(1);
        pdf.pages.forEach((page, index) => {
            expect(page).toContain("Persona Observaciones Sirvió");
            expect(page).toContain(`Página ${index + 1} de ${pdf.pages.length}`);
            // Every page names what it is part of
            expect(page).toContain("Igreja Adventista Central");
            expect(page).toContain("Participación por persona");
        });
        expect(pdf.pages.at(-1)).toContain("Iñaki Muñoz 89 89");
    });
});

describe("frequencyPdf", () => {
    it("writes rates with the viewer's decimal separator and a dash without a base", async () => {
        const [page] = (await readPdf(await frequencyPdf(frequency, await reportLabels("pt-BR"), church))).pages;

        expect(page).toContain("Frequência por ministério");
        expect(page).toContain("Ministérios: Nenhum");
        expect(page).toContain("Música 2 4 3 1 0 2 1 0 66,7 0");
        expect(page).toContain("Música Geral 1 1 1 0 0 1 0 0 100 0");
        expect(page).toContain("Recepção (Excluído) 0 0 0 0 0 0 0 0 — —");
    });
});

describe("swapHistoryPdf", () => {
    it("writes each request with its instants in the Church's time zone and its outcome and kind filters, in es-419", async () => {
        const [page] = (
            await readPdf(
                await swapHistoryPdf(
                    { ...swapHistory, filters: { ...swapHistory.filters, outcome: [], kind: ["handover"] } },
                    await reportLabels("es-419"),
                    { church, timeZone: "America/Sao_Paulo", withReason: false },
                ),
            )
        ).pages;

        expect(page).toContain("Historial de cambios");
        expect(page).toContain("Resultados: Todos los resultados");
        expect(page).toContain("Tipos: Traspaso");
        expect(page).toContain("Respondido el");
        expect(page).toContain("João Gonçalves");
        expect(page).toContain("Período: 1 de junio de 2028 al 30 de junio de 2028");
        // 2028-06-02T02:30Z in São Paulo
        expect(page).toContain("01/06/2028, 11:30 p.m.");
        expect(page).not.toContain("Viagem");
    });
});
