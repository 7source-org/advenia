import { type Page, expect } from "@playwright/test";

/** The Welcome phrase on the screen, whichever it is. */
export const phraseOf = (page: Page) => page.locator("[data-slot='welcome-phrase']");

/** The screen shows the phrase the API answers for its subject, and only that one. */
export async function expectPhraseOf(page: Page, subject: string, { language = "en", timeZone = "UTC" } = {}) {
    const { phrases } = await (await page.request.get(`/api/v1/welcome-phrases?${new URLSearchParams({ language, timeZone })}`)).json();
    const { phrase, emoji, verse, reference, translation } = phrases.find((each: { subject: string }) => each.subject === subject);

    await expect(phraseOf(page)).toHaveCount(1);
    await expect(phraseOf(page).getByRole("paragraph")).toHaveText([`${phrase} ${emoji}`, `${verse} ${reference} (${translation})`]);
    await expect(phraseOf(page).locator("[aria-hidden='true']")).toHaveText(emoji);
    await expect(phraseOf(page).getByText(verse, { exact: true })).toBeVisible();
}
