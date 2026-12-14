import { getLocale, getNow, getTimeZone } from "next-intl/server";
import { KeptWhileOpen } from "@/components/kept-while-open";
import type { WelcomeSubject } from "@/features/welcome-phrases/schemas";
import { welcomePhraseAt } from "@/features/welcome-phrases/service";

/**
 * The Welcome phrase of a screen, after its content: at the bottom of the window on a short page (`mt-auto`, so it must
 * be a direct child of the column that fills it), at the end of a long one. Each page renders its own, never a layout:
 * a layout is kept between pages and would show the phrase of an earlier one. It stays the same while the page is open,
 * unless the language or the time zone changes.
 *
 * No heading or landmark; screen readers skip the emoji and printing leaves it out.
 */
export async function WelcomePhrase({ subject }: { subject: WelcomeSubject }) {
    const [language, timeZone, now] = await Promise.all([getLocale(), getTimeZone(), getNow()]);
    const { phrase, emoji, verse, reference, translation } = welcomePhraseAt(now, subject, { language, timeZone });
    const source = `${reference} (${translation})`;

    return (
        <KeptWhileOpen key={`${language}|${timeZone}`}>
            <div
                data-slot="welcome-phrase"
                className="mx-auto mt-auto flex w-full max-w-xl flex-col gap-1 pt-8 text-center text-balance print:hidden">
                <p className="font-medium">
                    {phrase} <span aria-hidden="true">{emoji}</span>
                </p>
                <p className="text-sm text-muted-foreground">
                    <i>{verse}</i> <span className="whitespace-nowrap">{source}</span>
                </p>
            </div>
        </KeptWhileOpen>
    );
}
