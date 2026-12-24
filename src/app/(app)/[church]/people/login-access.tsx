"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { type StandingProps, useStanding } from "./use-standing";

/** The Access tab of a Person with a login: when it last used the Church and, for who may, the Church administrator role. */
export function LoginAccess({ canNameAdministrators, self, ...props }: StandingProps & { canNameAdministrators: boolean; self: boolean }) {
    const t = useTranslations("People");
    const format = useFormatter();
    const { person } = props;
    const { run } = useStanding(props);
    const confirm = useConfirmDialog();
    // What was asked, kept while the dialog closes: by then the role has changed, and the question would turn around
    const [giving, setGiving] = useState(false);

    return (
        <section className="flex max-w-prose flex-col items-start gap-3">
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t("login")}</h3>
            <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-3 gap-y-1.5">
                <dt className="text-muted-foreground">{t("lastUsed")}</dt>
                <dd>{person.lastUsedAt ? format.dateTime(new Date(person.lastUsedAt), "tableTime") : t("neverUsed")}</dd>
                <dt className="text-muted-foreground">{t("role")}</dt>
                <dd>{person.churchAdministrator ? t("badgeChurchAdministrator") : t("noRole")}</dd>
            </dl>
            {canNameAdministrators && person.active && (
                <>
                    <Button
                        variant={person.churchAdministrator ? "outline" : "default"}
                        onClick={() => {
                            setGiving(!person.churchAdministrator);
                            confirm.show();
                        }}>
                        {person.churchAdministrator ? t("removeAdministrator") : t("makeAdministrator")}
                    </Button>
                    <ConfirmDialog
                        open={confirm.open}
                        onOpenChange={confirm.onOpenChange}
                        title={t(giving ? "makeAdministratorTitle" : "removeAdministratorTitle", { name: person.name })}
                        description={t(
                            giving
                                ? "makeAdministratorDescription"
                                : self
                                  ? "removeOwnAdministratorDescription"
                                  : "removeAdministratorDescription",
                        )}
                        confirmLabel={giving ? t("makeAdministrator") : t("removeAdministrator")}
                        destructive={!giving}
                        onConfirm={() =>
                            run(
                                { churchAdministrator: giving },
                                t(giving ? "administratorAdded" : "administratorRemoved", { name: person.name }),
                            )
                        }
                    />
                </>
            )}
            {!person.active && <p className="text-muted-foreground">{t("inactiveNoRole")}</p>}
        </section>
    );
}
