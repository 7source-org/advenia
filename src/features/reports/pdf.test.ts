// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readPdf } from "@test/helpers/pdf";
import { busyService, choirService, frequency, participation, schedules, swapHistory } from "@test/helpers/report-fixtures";
import { reportPdf } from "./pdf";
import { type ReportLabels, reportLabels } from "./labels";
import type { FrequencyReport, ParticipationReport, ParticipationRow, SchedulesReport, SwapHistoryReport } from "./schemas";
import { frequencyDocument, participationDocument, schedulesDocument, swapHistoryDocument } from "./tables";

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
        expect(page).toContain("1 jun 2028, 11:30 p.m.");
        // The Services' dates, with the month in letters too
        expect(page).toMatch(/10 jun 2028 9:00\sa\.m\. – 11:00\sa\.m\./);
        expect(page).toMatch(/9:00\sa\.m\. – 11:00\sa\.m\. \(día siguiente\)/);
        expect(page).not.toContain("09:00");
        expect(page).not.toMatch(/2028-06|\d\/06/);
        expect(page).not.toContain("Viagem");
    });
});

describe("schedulesPdf", () => {
    const schedulesPdf = async (report: SchedulesReport, locale: "en" | "pt-BR" | "es-419") => {
        const labels = await reportLabels(locale);
        return readPdf(await reportPdf(schedulesDocument(report, labels, church), labels));
    };

    it("groups the notice board by Service: its date and hours, Ministries, Positions with their coverage and people", async () => {
        const pdf = await schedulesPdf(schedules, "pt-BR");

        expect(pdf.fonts).toEqual(["Outfit-Regular", "Outfit-SemiBold"]);
        expect(pdf.pages).toHaveLength(1);
        const [page] = pdf.pages;
        const expected = [
            "Escalas por período",
            "Período: 1 de junho de 2028 a 30 de junho de 2028",
            "Ministérios: Música, Recepção (Excluído)",
            "Culto de Sábado",
            "Sábado, 10 de junho de 2028 · 09:00 – 11:00",
            "Música",
            "Geral",
            "2 de 1 preenchidas · 1 acima da meta",
            "João Gonçalves Confirmada",
            "Iñaki Muñoz (Convidado; Inativo) Sem resposta",
            "Pessoa removida Recusada",
            "Teclado",
            "0 de 2 preenchidas · 2 em aberto",
            "Recepção (Excluído)",
            "Portão",
            "Aguardando consentimento Pendente",
            "Vigília (Cancelado)",
            "Sexta-feira, 16 de junho de 2028 · 09:00 – 11:00 (dia seguinte)",
            "Página 1 de 1",
        ];
        for (const text of expected) expect(page).toContain(text);
        // In the Report's order: each one found after the one before it
        let place = 0;
        for (const text of expected.slice(expected.indexOf("Culto de Sábado"))) {
            expect(page!.slice(place)).toContain(text);
            place = page!.indexOf(text, place) + text.length;
        }
    });

    it("keeps a Service whole on one page when it fits, moving it to the next", async () => {
        const services = ["2028-06-03", "2028-06-10", "2028-06-17"].map((date, index) =>
            busyService(`s${index}`, `Culto ${index + 1}`, date, 14),
        );
        const { pages } = await schedulesPdf({ ...schedules, services }, "pt-BR");

        expect(pages.length).toBeGreaterThan(1);
        for (const { name } of services) {
            const [page, ...others] = pages.filter((text) => text.includes(name));
            expect(others).toEqual([]);
            // Each one's 14 Positions on the page of its heading
            const after = page!.slice(page!.indexOf(name));
            expect(after).toContain("Voz 14");
        }
    });

    it("repeats a Service's heading on every page it runs onto when it does not fit on one, losing no one", async () => {
        const { pages } = await schedulesPdf({ ...schedules, services: [busyService("s", "Culto longo", "2028-06-10", 90)] }, "es-419");

        expect(pages.length).toBeGreaterThan(1);
        pages.forEach((page, index) => {
            expect(page).toContain(`Página ${index + 1} de ${pages.length}`);
            expect(page).toContain("Igreja Adventista Central");
        });
        const running = pages.filter((page) => page.includes("Voz "));
        expect(running.length).toBeGreaterThan(1);
        for (const page of running) expect(page).toContain("Culto longo");
        const text = pages.join(" ");
        for (let index = 1; index <= 90; index += 1) expect(text).toContain(`Voz ${index} 1 de 1`);
    });

    it("names a Position again beside its people when they run onto another page, starting where its Service starts", async () => {
        for (const people of [30, 46, 48, 50, 120]) {
            const { pages } = await schedulesPdf({ ...schedules, services: [choirService("s", "Cantata", "2028-06-10", people)] }, "pt-BR");

            const singing = pages.filter((page) => page.includes("Cantor "));
            for (const page of singing) {
                const before = page.slice(0, page.indexOf("Cantor "));
                expect(before).toContain("Cantata");
                expect(before).toContain("Coral");
            }
            // No page with the Service's heading and no one under it
            expect(pages.filter((page) => page.includes("Cantata"))).toEqual(singing);
            const text = `${pages.join(" ")} `;
            for (let index = 1; index <= people; index += 1) expect(text.split(`Cantor ${index} `)).toHaveLength(2);
            expect(text.split(`${people} de ${people} preenchidas`)).toHaveLength(2);
        }
    });

    it("says so when the period has no Published Schedule", async () => {
        const { pages } = await schedulesPdf({ ...schedules, services: [] }, "en");

        expect(pages[0]).toContain("No Published Schedules for these filters");
    });
});
