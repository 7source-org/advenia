"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { GuidesStatus } from "@/features/assistant/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { localeNames, type Locale } from "@/i18n/config";
import { refreshGuidesAction } from "../actions";

/** Times the page reads the status again after a refresh is queued, every few seconds. */
const checks = 10;

/** The official documentation cache: what each language holds for the installed release, and a manual refresh. */
export function GuidesCard({ status }: { status: GuidesStatus }) {
    const t = useTranslations("AI.guides");
    const call = useServerAction();
    const format = useFormatter();
    const router = useRouter();
    const [pending, start] = useTransition();
    const [watching, setWatching] = useState(0);
    /** Each language's last attempt when the refresh was asked for: a newer one everywhere means it finished */
    const [before, setBefore] = useState<(string | null)[] | null>(null);
    const done = !!before && status.languages.every((language, index) => language.attemptedAt !== before[index]);
    const checking = watching > 0 && !done;
    useEffect(() => {
        if (!checking) return;
        const timer = setTimeout(() => {
            // eslint-disable-next-line advenia/refresh-with-reason -- a job does the work after the action has answered
            router.refresh();
            setWatching((left) => left - 1);
        }, 3000);
        return () => clearTimeout(timer);
    }, [checking, watching, router]);
    const when = (value: string | null) => (value ? format.dateTime(new Date(value), "tableTime") : t("neverSynced"));
    function refresh() {
        start(async () => {
            const result = await call(refreshGuidesAction);
            if (!result.ok) {
                toastFailure(result);
                return;
            }
            toast.success(t("queued"));
            setBefore(status.languages.map((language) => language.attemptedAt));
            setWatching(checks);
        });
    }
    return (
        <Card>
            <CardHeader>
                <CardTitle>
                    <h2>{t("title")}</h2>
                </CardTitle>
                <CardDescription>{t("intro", { release: status.installedRelease })}</CardDescription>
                <CardAction>
                    <Button variant="outline" onClick={refresh} disabled={pending} aria-busy={pending || checking}>
                        {t("refresh")}
                    </Button>
                </CardAction>
            </CardHeader>
            <CardContent className="max-w-full overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                    <caption className="sr-only">{t("title")}</caption>
                    <thead>
                        <tr className="border-b text-left">
                            <th scope="col" className="py-2 pr-3 font-medium">
                                {t("language")}
                            </th>
                            <th scope="col" className="py-2 pr-3 font-medium">
                                {t("release")}
                            </th>
                            <th scope="col" className="py-2 pr-3 font-medium">
                                {t("sections")}
                            </th>
                            <th scope="col" className="py-2 pr-3 font-medium">
                                {t("synced")}
                            </th>
                            <th scope="col" className="py-2 font-medium">
                                {t("lastAttempt")}
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {status.languages.map((language) => (
                            <tr key={language.locale} className="border-b align-top last:border-0">
                                <th scope="row" className="py-2 pr-3 text-left font-medium">
                                    {localeNames[language.locale as Locale] ?? language.locale}
                                </th>
                                <td className="py-2 pr-3">
                                    {language.release ?? t("none")}
                                    {language.release && !language.compatible && (
                                        <span className="block text-xs text-muted-foreground">{t("incompatible")}</span>
                                    )}
                                    {language.discontinued && language.compatible && (
                                        <span className="block text-xs text-muted-foreground">{t("discontinued")}</span>
                                    )}
                                </td>
                                <td className="py-2 pr-3">{format.number(language.guides)}</td>
                                <td className="py-2 pr-3">{when(language.syncedAt)}</td>
                                <td className="py-2">
                                    {t(`result.${language.result}`)}
                                    {language.error && (
                                        <span className="block text-xs text-muted-foreground">{t(`error.${language.error}`)}</span>
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </CardContent>
        </Card>
    );
}
