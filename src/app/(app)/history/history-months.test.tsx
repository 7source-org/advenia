import { screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import type { AssignmentHistoryEntry } from "@/features/reports/schemas";
import { renderWithIntl } from "@test/helpers/render";
import { HistoryMonths } from "./history-months";

const entry = (id: string, service: Partial<AssignmentHistoryEntry["service"]>): AssignmentHistoryEntry => ({
    id,
    service: {
        ...{ id: `s-${id}`, name: `Service ${id}`, localDate: "2026-11-07", startTime: "19:30", endTime: "21:00" },
        ...{ endsNextDay: false, timeZone: "America/Sao_Paulo" },
        ...service,
    },
    church: { id: "c1", name: "Central", slug: "central", deactivated: false },
    ministry: { id: "m1", name: "Sound", deleted: false },
    positionName: null,
    status: "served",
});
const entries = [
    entry("c", { localDate: "2026-12-05" }),
    entry("b", { localDate: "2026-11-28", endTime: "00:30", endsNextDay: true }),
    entry("a", {}),
];

it.each([
    ["en", "November 2026", /7:30\sPM – 9:00\sPM/, /7:30\sPM – 12:30\sAM \(next day\)/],
    ["pt-BR", "Novembro de 2026", /19:30 – 21:00/, /19:30 – 00:30 \(dia seguinte\)/],
    ["es-419", "Noviembre de 2026", /7:30\sp\.m\. – 9:00\sp\.m\./, /7:30\sp\.m\. – 12:30\sa\.m\. \(día siguiente\)/],
] as const)("writes months and hours as %s does, in the Church's own hours", (locale, november, hours, overnight) => {
    // A reader far from the Church: the hours do not move with them
    renderWithIntl(<HistoryMonths entries={entries} />, locale, "Asia/Tokyo");
    expect(screen.getAllByRole("heading", { level: 2 }).map(({ textContent }) => textContent)[1]).toBe(november);
    const [later, earlier] = within(screen.getByRole("region", { name: november })).getAllByRole("listitem");
    expect(later).toHaveTextContent(overnight);
    expect(earlier).toHaveTextContent(hours);
    expect(earlier).toHaveTextContent("(America/Sao_Paulo)");
});
