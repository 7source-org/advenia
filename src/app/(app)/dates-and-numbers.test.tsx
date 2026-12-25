import { screen } from "@testing-library/react";
import type { ComponentProps, ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { FilterChips } from "@/components/filter-chips";
import { AddressPager } from "@/components/pager";
import type { Locale } from "@/i18n/config";
import { renderWithIntl } from "@test/helpers/render";
import { swapHistory } from "@test/helpers/report-fixtures";
import { DeliveryLogTable } from "./[church]/delivery-log/delivery-log-table";
import { FrequencyTable } from "./[church]/reports/frequency/frequency-table";
import { ParticipationTable } from "./[church]/reports/participation/participation-table";
import { ReportTotals } from "./[church]/reports/report-header";
import { SwapHistoryTable } from "./[church]/reports/swaps/swap-history-table";
import { useAssignmentLine } from "./[church]/swaps/swap-text";
import { DeliveriesTable } from "./[church]/webhooks/[id]/deliveries-table";
import { AuditLogTable } from "./audit-log/audit-log-table";
import { ChurchesTable } from "./churches/churches-table";
import { UsersTable } from "./users/users-table";

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
    usePathname: () => "/list",
    useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./[church]/webhooks/actions", () => ({ redeliverWebhookAction: vi.fn() }));
vi.mock("./users/actions", () => ({ updateUserAction: vi.fn() }));
vi.mock("./churches/actions", () => ({}));

const createdAt = new Date("2026-04-03T09:05:00Z");
/** One row of a table, with only what the test is about: the rest of the record is not read, or shows as empty. */
const page = (row: object) => ({ data: [{ id: "1", name: "Row", createdAt, ...row }], pagination: { page: 1, pageSize: 20, total: 1 } });
const propsOf = <P,>(props: object) => props as unknown as P;

const figures = { served: 1234, confirmedUpcoming: 1234, pendingOrNoResponse: 1234, declined: 1234 };
const frequency = {
    ...{ services: 1234, target: 1234, filled: 1234, vacant: 1234, overTarget: 1234, confirmed: 1234, pending: 1234, declined: 1234 },
    ...{ confirmationRate: null, declineRate: null },
};
const deliveries = <DeliveriesTable {...propsOf<ComponentProps<typeof DeliveriesTable>>(page({ status: "succeeded", attempts: 1234 }))} />;

describe("April 3, 2026 in a table", () => {
    const tables: [string, ReactElement][] = [
        [
            "users",
            <UsersTable
                key="u"
                {...propsOf<ComponentProps<typeof UsersTable>>({ ...page({ role: "user", active: true }), sort: "name:asc" })}
            />,
        ],
        [
            "Churches",
            <ChurchesTable
                key="c"
                {...propsOf<ComponentProps<typeof ChurchesTable>>({
                    ...page({ slug: "row", country: "BR", active: true }),
                    countryNames: { BR: "Brazil" },
                    sort: "name:asc",
                })}
            />,
        ],
        [
            "audit log",
            <AuditLogTable
                key="a"
                {...propsOf<ComponentProps<typeof AuditLogTable>>({
                    ...page({ action: "user.updated", entity: "User" }),
                    sort: "createdAt:desc",
                })}
            />,
        ],
        ["webhook deliveries", deliveries],
        [
            "Delivery log",
            <DeliveryLogTable
                key="d"
                {...propsOf<ComponentProps<typeof DeliveryLogTable>>(
                    page({ kind: "schedule_published", channel: "email", status: "sent", assignments: [], recipient: { name: "Row" } }),
                )}
            />,
        ],
    ];
    const written = { en: "Apr 3, 2026", "pt-BR": "3 de abr. de 2026", "es-419": "3 abr 2026" };

    describe.each(tables)("of %s", (_name, table) => {
        it.each(Object.entries(written) as [Locale, string][])("has its month in letters in %s", (locale, date) => {
            const { container } = renderWithIntl(table, locale);

            expect(container).toHaveTextContent(date);
            expect(container).not.toHaveTextContent(/\d{1,2}\/\d{1,2}/);
        });
    });
});

describe("1234", () => {
    const places: [string, ReactElement][] = [
        ["Participation", <ParticipationTable key="p" rows={[{ person: null, removed: true, ...figures }] as never} sort="name:asc" />],
        [
            "Frequency",
            <FrequencyTable
                key="f"
                ministries={
                    [
                        {
                            ...frequency,
                            id: "m",
                            name: "Music",
                            deleted: false,
                            positions: [{ ...frequency, positionId: "p", name: "Piano" }],
                        },
                    ] as never
                }
                sort="name:asc"
            />,
        ],
        ["the figures above a Report", <ReportTotals key="t" label="Totals" items={[{ label: "Served", value: 1234 }]} />],
        ["webhook deliveries", deliveries],
        [
            "the filters with counts",
            <FilterChips key="c" label="Filters" selected="" chips={[{ key: "a", label: "All", count: 1234, href: "/" }]} />,
        ],
        ["the page number", <AddressPager key="n" pagination={{ page: 1234, pageSize: 1, total: 1234 }} />],
    ];

    describe.each(places)("in %s", (_name, place) => {
        it.each([
            ["en", "1,234"],
            ["pt-BR", "1.234"],
            ["es-419", "1,234"],
        ] as const)("follows the format of %s", (locale, number) => {
            const { container } = renderWithIntl(place, locale);

            expect(container).toHaveTextContent(number);
            expect(container).not.toHaveTextContent("1234");
        });
    });
});

describe("a Service's announced date and hours", () => {
    const service = { name: "Sabbath morning", localDate: "2026-04-03", startTime: "09:00", endTime: "23:30", endsNextDay: false };
    function Line() {
        return useAssignmentLine()({ positionName: "Operator", service } as Parameters<ReturnType<typeof useAssignmentLine>>[0]);
    }

    // 14 hours ahead of UTC and 11 behind it: a conversion would change the hours, and one of them the day
    it.each(["UTC", "Pacific/Kiritimati", "Pacific/Pago_Pago"])("do not move for a reader in %s", (timeZone) => {
        renderWithIntl(<Line />, "en", timeZone);

        expect(screen.getByText("Sabbath morning · Apr 3, 2026 · 9:00 AM – 11:30 PM · Operator")).toBeVisible();
    });

    it.each([
        ["en", /Jun 10, 2028 · 9:00\sAM – 11:00\sAM · General/, /9:00\sAM – 11:00\sAM \(next day\)/],
        ["pt-BR", /10 de jun\. de 2028 · 09:00 – 11:00 · Geral/, /09:00 – 11:00 \(dia seguinte\)/],
        ["es-419", /10 jun 2028 · 9:00\sa\.m\. – 11:00\sa\.m\. · General/, /9:00\sa\.m\. – 11:00\sa\.m\. \(día siguiente\)/],
    ] as const)("follow the hour format of %s in the Swap history", (locale, hours, overnight) => {
        renderWithIntl(<SwapHistoryTable rows={swapHistory.rows} sort="requestedAt:desc" timeZone="America/Sao_Paulo" />, locale);

        const [, accepted, voided] = screen.getAllByRole("row");
        expect(accepted).toHaveTextContent(hours);
        expect(voided).toHaveTextContent(overnight);
    });
});
