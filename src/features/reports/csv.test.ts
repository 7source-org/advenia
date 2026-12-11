import type { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { describe, expect, it } from "vitest";
import { participationCsv } from "./csv";
import { reportLabels } from "./labels";
import type { ParticipationReport } from "./schemas";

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
