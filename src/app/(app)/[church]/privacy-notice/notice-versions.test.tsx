import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { NoticeVersions } from "./notice-versions";

vi.mock("next/navigation", async (original) => ({
    ...(await original<object>()),
    usePathname: () => "/central/privacy-notice",
    useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
    useSearchParams: () => new URLSearchParams(),
}));

const pagination = { total: 1, page: 1, pageSize: 20 };

describe("NoticeVersions (PE-21, PE-22)", () => {
    it("links each language tab to a panel and marks the text and tab with their own language", async () => {
        const user = userEvent.setup();
        renderWithIntl(
            <NoticeVersions
                defaultLanguage="en"
                pagination={pagination}
                data={[
                    {
                        number: 2,
                        publishedAt: "2026-03-01T12:00:00.000Z",
                        publishedBy: { id: "u1", name: "Admin" },
                        summary: "Added Portuguese",
                        texts: { en: "<p>English notice.</p>", "pt-BR": "<p>Aviso em português.</p>" },
                        retentionMonths: 24,
                        fromReadyText: false,
                    },
                ]}
            />,
        );

        await user.click(screen.getByRole("button", { name: "Read version 2" }));
        const dialog = await screen.findByRole("dialog", { name: "Version 2" });

        const enTab = within(dialog).getByRole("tab", { name: "English" });
        const ptTab = within(dialog).getByRole("tab", { name: "Português (Brasil)" });
        expect(enTab).toHaveAttribute("lang", "en");
        expect(ptTab).toHaveAttribute("lang", "pt-BR");

        const enPanel = within(dialog).getByRole("tabpanel");
        expect(enTab).toHaveAttribute("aria-controls", enPanel.id);
        expect(within(enPanel).getByText("English notice.").closest("[lang]")).toHaveAttribute("lang", "en");

        await user.click(ptTab);
        const ptPanel = within(dialog).getByRole("tabpanel");
        expect(ptTab).toHaveAttribute("aria-controls", ptPanel.id);
        expect(within(ptPanel).getByText("Aviso em português.").closest("[lang]")).toHaveAttribute("lang", "pt-BR");
    });

    it("marks a single-language version text with its own language", async () => {
        const user = userEvent.setup();
        renderWithIntl(
            <NoticeVersions
                defaultLanguage="en"
                pagination={pagination}
                data={[
                    {
                        number: 1,
                        publishedAt: "2026-03-01T12:00:00.000Z",
                        publishedBy: { id: "u1", name: "Admin" },
                        summary: null,
                        texts: { "pt-BR": "<p>Somente português.</p>" },
                        retentionMonths: 24,
                        fromReadyText: false,
                    },
                ]}
            />,
        );

        await user.click(screen.getByRole("button", { name: "Read version 1" }));
        const dialog = await screen.findByRole("dialog", { name: "Version 1" });
        expect(within(dialog).getByText("Somente português.").closest("[lang]")).toHaveAttribute("lang", "pt-BR");
    });
});
