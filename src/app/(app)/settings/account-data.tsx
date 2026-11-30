"use client";

import Link from "next/link";
import { DownloadIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { LastChurchAdministratorDetails } from "@/features/persons/schemas";
import { deleteAccountAction } from "./actions";

/** Privacy self-service: download everything about me, delete my account. */
export function AccountData({ email }: { email: string }) {
    const t = useTranslations("Settings");
    const format = useFormatter();
    const [open, setOpen] = useState(false);
    const [confirmEmail, setConfirmEmail] = useState("");
    const [pending, startTransition] = useTransition();
    const confirmed = confirmEmail.trim().toLowerCase() === email.toLowerCase();

    function remove() {
        startTransition(async () => {
            const result = await deleteAccountAction({ confirmEmail });
            if (!result.ok) {
                const message =
                    result.code === "LAST_CHURCH_ADMINISTRATOR"
                        ? t("deleteAccountLastAdministrator", {
                              churches: format.list((result.details as LastChurchAdministratorDetails).churches, { type: "conjunction" }),
                          })
                        : result.error;
                return void toast.error(message);
            }
            toast.success(t("accountDeleted"));
            // Full page load: nothing of the deleted account stays in the client cache
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full reload is the point
            window.location.assign("/sign-in");
        });
    }

    return (
        <>
            <Card>
                <CardHeader>
                    <CardTitle>{t("dataTitle")}</CardTitle>
                    <CardDescription>{t("dataDescription")}</CardDescription>
                </CardHeader>
                <CardContent>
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
                    <Dialog
                        open={open}
                        onOpenChange={(next) => {
                            if (pending) return;
                            setOpen(next);
                            setConfirmEmail("");
                        }}>
                        <DialogTrigger render={<Button variant="destructive" />}>{t("deleteAccount")}</DialogTrigger>
                        <DialogContent>
                            <DialogHeader>
                                <DialogTitle>{t("deleteAccountConfirmTitle")}</DialogTitle>
                                <DialogDescription>{t("deleteAccountConfirmDescription", { email })}</DialogDescription>
                            </DialogHeader>
                            <Field>
                                <FieldLabel htmlFor="confirm-email">{t("confirmEmail")}</FieldLabel>
                                <Input
                                    id="confirm-email"
                                    type="email"
                                    autoComplete="off"
                                    value={confirmEmail}
                                    onChange={(event) => setConfirmEmail(event.target.value)}
                                />
                            </Field>
                            <DialogFooter>
                                <Button variant="destructive" disabled={!confirmed || pending} onClick={remove}>
                                    {pending ? t("deletingAccount") : t("deleteAccountForever")}
                                </Button>
                            </DialogFooter>
                        </DialogContent>
                    </Dialog>
                </CardContent>
            </Card>
        </>
    );
}
