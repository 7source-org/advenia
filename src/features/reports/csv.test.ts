import type { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { describe, expect, it } from "vitest";
import { frequencyCsv, participationCsv, swapHistoryCsv } from "./csv";
import { reportLabels } from "./labels";
import type { FrequencyFigures, FrequencyReport, ParticipationReport, SwapHistoryReport } from "./schemas";

/** The file's bytes: whether it starts with the UTF-8 byte order mark, and its text after it. */
async function read(stream: Readable) {
    const bytes = await buffer(stream);
    return { bom: bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), lines: bytes.subarray(3).toString("utf8").split("\n") };
}

const participation: ParticipationReport = {
    filters: { from: "2028-06-01", to: "2028-06-30", includeGuests: true, ministries: [], sort: "name:asc" },
    totals: { served: 3, confirmedUpcoming: 1, pendingOrNoResponse: 2, declined: 1 },
    rows: [
        {
            person: { id: "p1", name: "João Gonçalves", guest: false, inactive: false },
            removed: false,
            awaitingConsent: false,
            served: 2,
            confirmedUpcoming: 1,
            pendingOrNoResponse: 0,
            declined: 0,
        },
        {
            person: { id: "p2", name: 'Iñaki, "el Pastor"', guest: true, inactive: true },
            removed: false,
            awaitingConsent: false,
            served: 1,
            confirmedUpcoming: 0,
            pendingOrNoResponse: 1,
            declined: 0,
        },
        {
            person: { id: "p3", name: "=cmd()", guest: false, inactive: false },
            removed: false,
            awaitingConsent: false,
            served: 0,
            confirmedUpcoming: 0,
            pendingOrNoResponse: 0,
            declined: 0,
        },
        { person: null, removed: false, awaitingConsent: true, served: 0, confirmedUpcoming: 0, pendingOrNoResponse: 1, declined: 0 },
        { person: null, removed: true, awaitingConsent: false, served: 0, confirmedUpcoming: 0, pendingOrNoResponse: 0, declined: 1 },
    ],
};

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

const figures = (overrides: Partial<FrequencyFigures>): FrequencyFigures => ({
    services: 2,
    target: 4,
    filled: 3,
    vacant: 1,
    overTarget: 0,
    confirmed: 2,
    pending: 1,
    declined: 0,
    confirmationRate: 2 / 3,
    declineRate: 0,
    ...overrides,
});

const frequency: FrequencyReport = {
    filters: { from: "2028-06-01", to: "2028-06-30", includeGuests: true, ministries: [], sort: "name:asc" },
    totals: figures({}),
    ministries: [
        {
            id: "m1",
            name: "Música",
            deleted: false,
            ...figures({}),
            positions: [
                {
                    positionId: "implicit",
                    name: null,
                    ...figures({ services: 1, target: 1, filled: 1, vacant: 0, confirmed: 1, pending: 0, confirmationRate: 1 }),
                },
                {
                    positionId: "p1",
                    name: "Teclado",
                    ...figures({ services: 1, target: 3, filled: 2, vacant: 1, confirmed: 1, pending: 1, confirmationRate: 0.5 }),
                },
            ],
        },
        {
            id: "m2",
            name: "Recepção",
            deleted: true,
            ...figures({
                services: 0,
                target: 0,
                filled: 0,
                vacant: 0,
                confirmed: 0,
                pending: 0,
                confirmationRate: null,
                declineRate: null,
            }),
            positions: [],
        },
    ],
};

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

const service = (id: string, name: string, localDate: string, endsNextDay = false) => ({
    id,
    name,
    localDate,
    startTime: "09:00",
    endTime: "11:00",
    endsNextDay,
    timeZone: "America/Sao_Paulo",
});

const swapHistory: SwapHistoryReport = {
    filters: { from: "2028-06-01", to: "2028-06-30", includeGuests: true, ministries: [], outcome: [], kind: [], sort: "requestedAt:desc" },
    rows: [
        {
            id: "s1",
            kind: "swap",
            outcome: "accepted",
            voidReason: null,
            // 2028-06-01 23:30 in São Paulo
            requestedAt: "2028-06-02T02:30:00.000Z",
            resolvedAt: "2028-06-03T12:00:00.000Z",
            ministry: { id: "m1", name: "Música", deleted: false },
            requester: {
                person: { id: "p1", name: "João Gonçalves", guest: false, inactive: false },
                removed: false,
                awaitingConsent: false,
            },
            recipient: { person: { id: "p2", name: "Iñaki", guest: true, inactive: true }, removed: false, awaitingConsent: false },
            requesterAssignment: { service: service("v1", "Culto de Sábado", "2028-06-10"), positionName: null },
            targetAssignment: { service: service("v2", "Culto Jovem", "2028-06-17"), positionName: "Operação" },
            reason: "Viagem à família",
        },
        {
            id: "s2",
            kind: "handover",
            outcome: "void",
            voidReason: "serviceCancelled",
            requestedAt: "2028-06-01T12:00:00.000Z",
            resolvedAt: null,
            ministry: { id: "m2", name: "Som", deleted: true },
            requester: { person: null, removed: true, awaitingConsent: false },
            recipient: { person: null, removed: false, awaitingConsent: true },
            requesterAssignment: { service: service("v3", "Vigília", "2028-06-10", true), positionName: "Operador" },
            targetAssignment: null,
            reason: null,
        },
    ],
};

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
