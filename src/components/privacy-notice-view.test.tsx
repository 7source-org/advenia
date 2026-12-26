import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import type { PrivacyNotice } from "@/features/privacy/schemas";
import { PrivacyNoticeView } from "./privacy-notice-view";

const notice = (overrides: Partial<PrivacyNotice> = {}): PrivacyNotice => ({
    church: { id: "church-1", name: "Central", slug: "central" },
    version: 2,
    publishedAt: new Date("2026-03-01T12:00:00Z"),
    language: "pt-BR",
    languages: ["pt-BR"],
    html: "<p>Aviso de privacidade da igreja.</p>",
    summary: null,
    dataProtectionContact: null,
    ...overrides,
});

describe("PrivacyNoticeView (PE-21, AC-21)", () => {
    it("marks the notice text with its own language even when it falls back from the page language", () => {
        renderWithIntl(<PrivacyNoticeView notice={notice({ language: "pt-BR" })} />, "en");
        const paragraph = screen.getByText("Aviso de privacidade da igreja.");
        expect(paragraph.closest("[lang]")).toHaveAttribute("lang", "pt-BR");
    });

    it("marks the collapsed notice text with its own language too", () => {
        renderWithIntl(
            <PrivacyNoticeView notice={notice({ language: "es-419", html: "<p>Aviso de privacidad.</p>" })} collapseLabel="Read notice" />,
            "en",
        );
        const paragraph = screen.getByText("Aviso de privacidad.");
        expect(paragraph.closest("[lang]")).toHaveAttribute("lang", "es-419");
    });
});
