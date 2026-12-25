import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Locale } from "@/i18n/config";
import { renderWithIntl } from "@test/helpers/render";
import { ServiceCalendar } from "./service-calendar";

type Days = Parameters<typeof ServiceCalendar>[0]["days"];
const withServices = (localDate: string, pendingStartCount = 0, pendingEndCount = 0): Days[number] => ({
    localDate,
    count: 2,
    pendingStartCount,
    pendingEndCount,
});

const calendar = (month: string, days: Days = [], locale: Locale = "en") =>
    renderWithIntl(
        <>
            <h2 id="month">{month}</h2>
            <ServiceCalendar month={month} days={days} titleId="month" />
        </>,
        locale,
    );
/** The numbers of the days in each week on screen, with "" for a day of another month */
const weeks = () =>
    within(screen.getByRole("table"))
        .getAllByRole("row")
        .slice(1)
        .map((row) =>
            within(row)
                .getAllByRole("cell")
                .map((cell) => cell.querySelector("time")?.textContent ?? ""),
        );

describe("the calendar of Services", () => {
    it.each([
        ["en", ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]],
        ["pt-BR", ["dom.", "seg.", "ter.", "qua.", "qui.", "sex.", "sáb."]],
        ["es-419", ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"]],
    ] as [Locale, string[]][])("starts on Sunday in %s", (locale, weekdays) => {
        calendar("2026-11", [], locale);

        expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(weekdays);
    });

    it("has no empty week before a month that starts on Sunday", () => {
        calendar("2026-02");

        expect(weeks()).toEqual([
            ["1", "2", "3", "4", "5", "6", "7"],
            ["8", "9", "10", "11", "12", "13", "14"],
            ["15", "16", "17", "18", "19", "20", "21"],
            ["22", "23", "24", "25", "26", "27", "28"],
        ]);
    });

    it("gives the last day its own week in a month that ends on Sunday", () => {
        calendar("2026-05");

        const shown = weeks();
        expect(shown).toHaveLength(6);
        expect(shown[0]).toEqual(["", "", "", "", "", "1", "2"]);
        expect(shown[5]).toEqual(["31", "", "", "", "", "", ""]);
    });

    it("shows the Sunday Service of a series one row below the Sabbath of the same week", () => {
        // Monday, November 9 to Sunday, November 15
        calendar("2026-11", [withServices("2026-11-14"), withServices("2026-11-15")]);

        const rows = within(screen.getByRole("table")).getAllByRole("row");
        const rowOf = (day: string) => rows.findIndex((row) => row.querySelector(`time[datetime="2026-11-${day}"]`));
        expect(rowOf("14")).toBe(2);
        expect(rowOf("15")).toBe(3);
        expect(rows[2]).toHaveTextContent("2 Services");
        expect(rows[3]).toHaveTextContent("2 Services");
    });

    it("says in plain text which hours are pending, and says nothing when none is", () => {
        const { unmount } = calendar("2026-11", [
            withServices("2026-11-01", 1, 0),
            withServices("2026-11-07"),
            withServices("2026-11-08", 2, 1),
        ]);

        const pending = screen.getByRole("list", { name: "Days with pending times" });
        expect(
            within(pending)
                .getAllByRole("listitem")
                .map((item) => item.textContent),
        ).toEqual(["November 1, 2026 · 1 pending start time", "November 8, 2026 · 2 pending start times · 1 pending end time"]);
        expect(document.querySelector("[title]")).toBeNull();
        unmount();

        calendar("2026-11", [withServices("2026-11-07")]);
        expect(screen.queryByRole("list")).toBeNull();
    });
});
