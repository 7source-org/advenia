"use client";

import Link from "next/link";
import { DownloadIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { useConfirmDialog } from "@/components/confirm-dialog";
import { TypedConfirmDialog } from "@/components/typed-confirm-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { LastChurchAdministratorDetails } from "@/features/persons/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { deleteAccountAction } from "./actions";

/** Privacy self-service: download everything about me, delete my account. */
export function AccountData({ email }: { email: string }) {
    const t = useTranslations("Settings");
    const call = useServerAction();
    const format = useFormatter();
    const confirm = useConfirmDialog();

    async function remove(typed: string) {
        const result = await call(deleteAccountAction, { confirmEmail: typed.trim() });
        if (!result.ok) {
            if (result.code !== "LAST_CHURCH_ADMINISTRATOR") return result;
            const { churches } = result.details as LastChurchAdministratorDetails;
            return {
                ...result,
                error: t("deleteAccountLastAdministrator", { churches: format.list(churches, { type: "conjunction" }) }),
            };
        }
        toast.success(t("accountDeleted"));
        // Full page load: nothing of the deleted account stays in the client cache
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full reload is the point
        window.location.assign("/sign-in");
        return result;
    }

    return (
        <>
            <Card>
                <CardHeader>
                    <CardTitle>{t("dataTitle")}</CardTitle>
                    <CardDescription>{t("dataDescription")}</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-wrap gap-2">
                    <Link href="/settings/churches" className={buttonVariants({ variant: "outline" })}>
                        {t("myChurches")}
                    </Link>
                    <Link href="/settings/export" className={buttonVariants({ variant: "outline" })}>
                        {t("printExport")}
                    </Link>
                    {/* Same endpoint integrations use (GET /api/v1/me/export): the session cookie authenticates it */}
                    <a href="/api/v1/me/export" download className={buttonVariants({ variant: "outline" })}>
                        <DownloadIcon /> {t("exportData")}
                    </a>
                </CardContent>
            </Card>
            <Card className="border-destructive/50">
                <CardHeader>
                    <CardTitle>{t("deleteAccountTitle")}</CardTitle>
                    <CardDescription>{t("deleteAccountDescription")}</CardDescription>
                </CardHeader>
                <CardContent>
                    <Button variant="destructive" onClick={confirm.show}>
                        {t("deleteAccount")}
                    </Button>
                    <TypedConfirmDialog
                        open={confirm.open}
                        onOpenChange={confirm.onOpenChange}
                        title={t("deleteAccountConfirmTitle")}
                        description={t("deleteAccountConfirmDescription")}
                        expected={email}
                        ignoreCase
                        label={t("confirmEmail")}
                        hint={t("deleteAccountConfirmHint", { email })}
                        confirmLabel={t("deleteAccountForever")}
                        pendingLabel={t("deletingAccount")}
                        onConfirm={remove}
                    />
                </CardContent>
            </Card>
        </>
    );
}
