import type { FrequencyFigures, FrequencyReport, ParticipationReport, SwapHistoryReport } from "@/features/reports/schemas";

// Fixed Report rows for the file renderers' tests (CSV, xlsx, PDF): accented pt-BR and es-419 names, a name a
// spreadsheet would run as a formula, folded and deleted rows.

export const participation: ParticipationReport = {
    filters: {
        from: "2028-06-01",
        to: "2028-06-30",
        includeGuests: true,
        ministries: [
            { id: "m1", name: "Música", deleted: false },
            { id: "m2", name: "Recepção", deleted: true },
        ],
        sort: "name:asc",
    },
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

export const frequency: FrequencyReport = {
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

const service = (id: string, name: string, localDate: string, endsNextDay = false) => ({
    id,
    name,
    localDate,
    startTime: "09:00",
    endTime: "11:00",
    endsNextDay,
    timeZone: "America/Sao_Paulo",
});

export const swapHistory: SwapHistoryReport = {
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
