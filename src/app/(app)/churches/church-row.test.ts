import { expect, test } from "vitest";
import type { ChurchListItem } from "@/features/churches/schemas";
import { toChurchRow } from "./church-row";

const church: ChurchListItem = {
    id: "church-1",
    name: "Nairobi Central",
    slug: "nairobi-central",
    timeZone: "Africa/Nairobi",
    country: "KE",
    defaultLanguage: "en",
    active: true,
    requireConsent: true,
    retentionMonths: 24,
    confirmationDeadlineDays: 3,
    reminderDays: [7, 1],
    dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com", phone: "+254712345678" },
    createdAt: new Date("2026-01-02T03:04:05Z"),
    updatedAt: new Date("2026-02-03T04:05:06Z"),
    activePersonCount: 12,
    administratorCount: 2,
    importedAt: null,
    importActivatedAt: null,
    whatsApp: { provider: "meta", status: "connected" },
};

test("a row of the Church list has only what its table and its actions use", () => {
    expect(toChurchRow(church, "pt-BR")).toStrictEqual({
        id: "church-1",
        name: "Nairobi Central",
        slug: "nairobi-central",
        countryName: "Quênia",
        active: true,
        createdAt: new Date("2026-01-02T03:04:05Z"),
        updatedAt: "2026-02-03T04:05:06.000Z",
        activePersonCount: 12,
        administratorCount: 2,
        importedAt: null,
        importActivatedAt: null,
        whatsApp: { provider: "meta", status: "connected" },
    });
});
