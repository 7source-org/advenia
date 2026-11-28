"use client";

import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import type { PersonStandingInput } from "@/features/persons/schemas";
import { setPersonStandingAction } from "./actions";
import type { PersonView } from "./person-view";

type StandingProps = { churchId: string; person: PersonView };

/** Changes the Person's standing in the Church and tells how it went; a refusal (the last administrator...) is a toast. */
function useStanding({ churchId, person }: StandingProps) {
    const t = useTranslations("People");
    const router = useRouter();
    const [pending, startTransition] = useTransition();
    const run = async (input: PersonStandingInput, done: string) => {
        const result = await setPersonStandingAction(churchId, person.id, input, person.updatedAt);
        if (!result.ok) {
            toast.error(result.code === "STALE_RESOURCE" ? t("stale", { name: person.name }) : result.error);
            return;
        }
        toast.success(done);
        router.refresh();
    };
    return { pending, run, startTransition };
}

/** The Privacy tab, in this slice: deactivate or reactivate the Person, told it is reversible. */
export function PrivacyTab(props: StandingProps) {
    const t = useTranslations("People");
    const { person } = props;
    const { pending, run, startTransition } = useStanding(props);
    const [confirming, setConfirming] = useState(false);

    return (
        <section className="flex max-w-prose flex-col items-start gap-3">
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t("standing")}</h3>
            {person.active ? (
                <>
                    <p className="text-muted-foreground">{t("deactivateExplanation")}</p>
                    <Button variant="destructive" onClick={() => setConfirming(true)}>
                        {t("deactivate")}
                    </Button>
                    <ConfirmDialog
                        open={confirming}
                        onOpenChange={setConfirming}
                        title={t("deactivateTitle", { name: person.name })}
                        description={t("deactivateExplanation")}
                        confirmLabel={t("deactivate")}
                        destructive
                        onConfirm={() => run({ active: false }, t("deactivated", { name: person.name }))}
                    />
                </>
            ) : (
                <>
                    <p className="text-muted-foreground">{t("reactivateExplanation")}</p>
                    <Button
                        disabled={pending}
                        onClick={() => startTransition(() => run({ active: true }, t("reactivated", { name: person.name })))}>
                        {t("reactivate")}
                    </Button>
                </>
            )}
        </section>
    );
}

/**
 * The Access tab of a Person with a login: when the login last used the Church and, for who may, the Church
 * administrator role (the Invitation of a Person without a login comes with Invitations).
 */
export function AccessTab({ canNameAdministrators, ...props }: StandingProps & { canNameAdministrators: boolean }) {
    const t = useTranslations("People");
    const format = useFormatter();
    const { person } = props;
    const { pending, run, startTransition } = useStanding(props);

    return (
        <section className="flex max-w-prose flex-col items-start gap-3">
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t("login")}</h3>
            <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-3 gap-y-1.5">
                <dt className="text-muted-foreground">{t("lastUsed")}</dt>
                <dd>
                    {person.lastUsedAt
                        ? format.dateTime(new Date(person.lastUsedAt), { dateStyle: "long", timeStyle: "short" })
                        : t("neverUsed")}
                </dd>
                <dt className="text-muted-foreground">{t("role")}</dt>
                <dd>{person.churchAdministrator ? t("badgeChurchAdministrator") : t("noRole")}</dd>
            </dl>
            {canNameAdministrators &&
                person.active &&
                (person.churchAdministrator ? (
                    <Button
                        variant="outline"
                        disabled={pending}
                        onClick={() =>
                            startTransition(() => run({ churchAdministrator: false }, t("administratorRemoved", { name: person.name })))
                        }>
                        {t("removeAdministrator")}
                    </Button>
                ) : (
                    <Button
                        disabled={pending}
                        onClick={() =>
                            startTransition(() => run({ churchAdministrator: true }, t("administratorAdded", { name: person.name })))
                        }>
                        {t("makeAdministrator")}
                    </Button>
                ))}
            {!person.active && <p className="text-muted-foreground">{t("inactiveNoRole")}</p>}
        </section>
    );
}
