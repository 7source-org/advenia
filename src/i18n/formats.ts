import { type Formats, createFormatter } from "next-intl";
import type { Locale } from "./config";

/**
 * The three ways Advenia writes a date (.claude/rules/ui.md), in the reader's language and always with the month in letters:
 * `table` and `tableTime` in lists, cells and wherever there is an hour, `text` in a sentence or a heading. `tableTime` takes
 * its hour from `timeStyle`, as the hours written alone do ("09:05" in Portuguese, never "9:05").
 */
export const formats = {
    dateTime: {
        table: { day: "numeric", month: "short", year: "numeric" },
        tableTime: { dateStyle: "medium", timeStyle: "short" },
        text: { day: "numeric", month: "long", year: "numeric" },
    },
} satisfies Formats;

/** What `useFormatter` and `getFormatter` give a page, for what is written outside one: an e-mail, a file, an assistant's answer. */
export const formatterFor = (locale: Locale, timeZone: string) => createFormatter({ locale, timeZone, formats });
