import { getLocale, getNow, getTimeZone } from "next-intl/server";
import { KeptWhileOpen } from "@/components/kept-while-open";
import type { WelcomeSubject } from "@/features/welcome-phrases/schemas";
import { fullReference, welcomePhraseAt } from "@/features/welcome-phrases/service";
import type { Locale } from "@/i18n/config";
import { cn } from "@/lib/utils";

type WelcomePhraseProps = {
    subject: WelcomeSubject;
    /** Of a page written in someone else's language than the reader's, as a Response link; default: the reader's */
    language?: Locale;
    className?: string;
};

/**
 * The Welcome phrase of a screen, after its content: at the bottom of the window on a short page (`mt-auto`, so it must
 * be a direct child of the column that fills it), at the end of a long one. Each page renders its own, never a layout:
 * a layout is kept between pages and would show the phrase of an earlier one. It stays the same while the page is open,
 * unless the language changes. The time zone does not change it: on a first visit the browser reports its own a moment
 * after the page opened, and the phrase would change by itself.
 *
 * No heading or landmark; screen readers skip the emoji and printing leaves it out.
 */
export async function WelcomePhrase({ subject, language: pageLanguage, className }: WelcomePhraseProps) {
    const [language, timeZone, now] = await Promise.all([pageLanguage ?? getLocale(), getTimeZone(), getNow()]);
    const { phrase, emoji, verse, reference, translation } = welcomePhraseAt(now, subject, { language, timeZone });
    const source = fullReference(reference, translation);

    return (
        <KeptWhileOpen key={language}>
            <div
                data-slot="welcome-phrase"
                className={cn("mx-auto mt-auto flex w-full max-w-xl flex-col gap-1 pt-8 text-center text-balance print:hidden", className)}>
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
