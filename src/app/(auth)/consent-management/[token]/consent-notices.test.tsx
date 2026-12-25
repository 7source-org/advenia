import { screen } from "@testing-library/react";
import { expect, it } from "vitest";
import type { PrivacyNotice } from "@/features/privacy/schemas";
import { renderWithIntl } from "@test/helpers/render";
import { ConsentNotices } from "./consent-notices";

const notice = (version: number, more: Partial<PrivacyNotice> = {}): PrivacyNotice => ({
    church: { id: "church", name: "Central", slug: "central" },
    version,
    publishedAt: new Date("2026-03-01T12:00:00Z"),
    language: "en",
    languages: ["en", "pt-BR"],
    summary: version === 1 ? null : `Changes of ${version}`,
    html: `<p>Text ${version}</p>`,
    dataProtectionContact: null,
    ...more,
});
const titles = () => screen.getAllByRole("heading", { level: 2 }).map((title) => title.textContent);

it("shows the same notice once, marked as both, with no changes to tell", () => {
    renderWithIntl(<ConsentNotices consented={notice(2)} current={notice(2)} />);
    expect(titles()).toEqual(["The notice you consented to, which is still the current one"]);
    expect(screen.getByText("Text 2")).toBeInTheDocument();
    expect(screen.queryByText(/What changed/)).not.toBeInTheDocument();
});

it("shows both when the text consented to is of another language, which is no change", () => {
    renderWithIntl(<ConsentNotices consented={notice(2, { language: "pt-BR" })} current={notice(2)} />);
    expect(titles()).toEqual(["Current privacy notice", "The notice you consented to"]);
    expect(screen.queryByText(/What changed/)).not.toBeInTheDocument();
});

it("tells what changed in the current one, as the text the Church wrote, in its only language", () => {
    const summary = "Novo contato <b>\nPrazo menor";
    renderWithIntl(<ConsentNotices consented={notice(1)} current={notice(2, { summary, languages: ["pt-BR"] })} />);
    expect(screen.getByText("What changed in version 2")).toBeInTheDocument();
    const told = screen.getByText((_text, element) => element?.textContent === summary);
    expect(told).toHaveAttribute("lang", "pt-BR");
    expect(told).toHaveClass("whitespace-pre-line");
    expect(screen.queryByText(/other versions/)).not.toBeInTheDocument();
});

it("does not present one summary as everything that changed when versions were skipped, nor guess its language", () => {
    renderWithIntl(<ConsentNotices consented={notice(1)} current={notice(4)} />);
    expect(screen.getByText("Changes of 4")).not.toHaveAttribute("lang");
    expect(screen.getByText(/^There were other versions between the one you consented to and this one/)).toBeInTheDocument();
});
