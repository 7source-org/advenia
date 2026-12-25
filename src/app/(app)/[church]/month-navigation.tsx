import { Temporal } from "@js-temporal/polyfill";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { LinkPendingIcon, NavigationLink } from "@/components/layout/link-pending";
import { buttonVariants } from "@/components/ui/button";
import { CurrentMonthLink } from "./current-month-link";

type MonthNavigationProps = {
    /** The month on screen ("YYYY-MM") */
    month: string;
    /** The Church's month today */
    currentMonth: string;
    /** The id of the month's title, which names what is below it */
    titleId: string;
    /** The address of the page in a month, with the filters it keeps */
    hrefOf: (month: string) => string;
};

/** The month of Services or Schedules, the ways to the ones beside it and, from any other, the way back to the current one. */
export function MonthNavigation({ month, currentMonth, titleId, hrefOf }: MonthNavigationProps) {
    const t = useTranslations("Services");
    const format = useFormatter();
    const shown = Temporal.PlainYearMonth.from(month);
    const previous = shown.subtract({ months: 1 });
    const next = shown.add({ months: 1 });
    const arrow = buttonVariants({ variant: "outline", size: "icon" });

    return (
        <div className="flex flex-wrap items-center gap-2">
            {previous.year > 0 && (
                <NavigationLink href={hrefOf(previous.toString())} prefetch={false} aria-label={t("previousMonth")} className={arrow}>
                    <LinkPendingIcon>
                        <ChevronLeftIcon />
                    </LinkPendingIcon>
                </NavigationLink>
            )}
            {next.year <= 9999 && (
                <NavigationLink href={hrefOf(next.toString())} prefetch={false} aria-label={t("nextMonth")} className={arrow}>
                    <LinkPendingIcon>
                        <ChevronRightIcon />
                    </LinkPendingIcon>
                </NavigationLink>
            )}
            <h2 id={titleId} tabIndex={-1} className="px-1 text-lg font-semibold">
                {format.dateTime(new Date(`${month}-01T00:00:00Z`), { month: "long", year: "numeric", timeZone: "UTC" })}
            </h2>
            {month !== currentMonth && <CurrentMonthLink href={hrefOf(currentMonth)} titleId={titleId} />}
        </div>
    );
}
