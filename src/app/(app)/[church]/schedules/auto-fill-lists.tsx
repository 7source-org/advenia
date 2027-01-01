import { type ReactNode, useId } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import type { AutoFillPreview } from "@/features/schedules/schemas";
import { formatServiceHours } from "../services/format-service-hours";

type Service = AutoFillPreview["proposals"][number]["service"];
type ListProps<Item> = {
    preview: AutoFillPreview;
    /** Which Service and Ministry an item is about, where the preview has more than one */
    heading?: (item: Item) => ReactNode;
};

/** The preview of one Schedule: its Service and Ministry are in the page's title. */
export function SchedulePreview({ preview }: { preview: AutoFillPreview }) {
    return (
        <>
            <SuggestedList preview={preview} />
            <UnfilledList preview={preview} />
            <SkippedList preview={preview} />
        </>
    );
}

/** The preview of a month: each item says its Service and Ministry. */
export function MonthPreview({ preview }: { preview: AutoFillPreview }) {
    return (
        <>
            <SuggestedList
                preview={preview}
                heading={({ service, ministry }) => (
                    <div className="space-y-0.5">
                        <ServiceHeading service={service} ministry={ministry.name} />
                    </div>
                )}
            />
            <UnfilledList
                preview={preview}
                heading={({ service, ministryName }) => (
                    <p className="text-sm text-muted-foreground">
                        {service.name}
                        {" · "}
                        <ServiceDate service={service} />
                        {" · "}
                        {ministryName}
                    </p>
                )}
            />
            <SkippedList
                preview={preview}
                heading={({ service, ministryName }) => <ServiceHeading service={service} ministry={ministryName} />}
            />
        </>
    );
}

function ServiceDate({ service }: { service: Service }) {
    const format = useFormatter();
    return format.dateTime(new Date(`${service.localDate}T00:00:00Z`), "table", { timeZone: "UTC" });
}

function ServiceHeading({ service, ministry }: { service: Service; ministry: string }) {
    const t = useTranslations("Services");
    const format = useFormatter();
    return (
        <>
            <p className="font-medium">
                {service.name}
                {" · "}
                {ministry}
            </p>
            <p className="text-sm text-muted-foreground">
                <ServiceDate service={service} />
                {" · "}
                {formatServiceHours(format, t, service)}
            </p>
        </>
    );
}

function PreviewSection({ title, children }: { title: string; children: ReactNode }) {
    const id = useId();
    return (
        <section aria-labelledby={id} className="space-y-2">
            <h3 id={id} className="text-base font-semibold">
                {title}
            </h3>
            {children}
        </section>
    );
}

function SuggestedList({ preview, heading }: ListProps<AutoFillPreview["proposals"][number]>) {
    const t = useTranslations("Schedules");
    return (
        <PreviewSection title={t("autoFill.proposedSection", { count: preview.proposedCount })}>
            {preview.proposals.length > 0 ? (
                <ul className="divide-y rounded-md border">
                    {preview.proposals.map((group) => (
                        <li key={`${group.service.id}:${group.ministry.ministryId}`} className="space-y-2 p-3 text-base">
                            {heading?.(group)}
                            <ul className="space-y-1.5">
                                {group.assignments.map((item) => (
                                    <li
                                        key={`${item.positionId}:${item.personId}`}
                                        className="flex flex-wrap items-center justify-between gap-2">
                                        <span>
                                            <span className="font-medium">{item.positionName ?? t("implicitPosition")}</span>
                                            {" — "}
                                            {item.personName}
                                        </span>
                                        {(item.awaitingConsent || item.sameDayWarning) && (
                                            <span className="flex flex-wrap items-center gap-1">
                                                {item.awaitingConsent && <Badge variant="warning">{t("awaitingConsent")}</Badge>}
                                                {item.sameDayWarning && <Badge variant="warning">{t("autoFill.sameDayWarning")}</Badge>}
                                            </span>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="text-sm text-muted-foreground">{t("autoFill.noProposals")}</p>
            )}
        </PreviewSection>
    );
}

function UnfilledList({ preview, heading }: ListProps<AutoFillPreview["unfilled"][number]>) {
    const t = useTranslations("Schedules");
    if (preview.unfilled.length === 0) return null;
    return (
        <PreviewSection title={t("autoFill.unfilledSection", { count: preview.unfilledCount })}>
            <ul className="divide-y rounded-md border">
                {preview.unfilled.map((item) => (
                    <li
                        key={`${item.serviceId}:${item.ministryId}:${item.positionId}:${item.reason}`}
                        className="space-y-0.5 p-3 text-base">
                        {heading?.(item)}
                        <p className="font-medium">
                            {t("autoFill.unfilledItem", { position: item.positionName ?? t("implicitPosition"), count: item.count })}
                        </p>
                        <p className="text-muted-foreground">{t(`autoFill.unfilledReasons.${item.reason}`)}</p>
                    </li>
                ))}
            </ul>
        </PreviewSection>
    );
}

function SkippedList({ preview, heading }: ListProps<AutoFillPreview["skipped"][number]>) {
    const t = useTranslations("Schedules");
    if (preview.skipped.length === 0) return null;
    return (
        <PreviewSection title={t("autoFill.skippedSection", { count: preview.skippedCount })}>
            <ul className="divide-y rounded-md border">
                {preview.skipped.map((item) => (
                    <li
                        key={`${item.serviceId}:${item.ministryId}:${item.positionId ?? ""}:${item.reason}`}
                        className="space-y-0.5 p-3 text-base">
                        {heading?.(item)}
                        {item.positionId && <p className="font-medium">{item.positionName ?? t("implicitPosition")}</p>}
                        <p className="text-muted-foreground">{t(`autoFill.skipReasons.${item.reason}`)}</p>
                    </li>
                ))}
            </ul>
        </PreviewSection>
    );
}
