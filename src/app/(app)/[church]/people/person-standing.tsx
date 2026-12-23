"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { TypedConfirmDialog } from "@/components/typed-confirm-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import type { PersonStandingInput } from "@/features/persons/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { cancelInvitationAction, removePersonAction, sendInvitationAction, setPersonStandingAction } from "./actions";
import { PersonExport } from "./person-export";
import { PersonConsent } from "./person-consent";
import { PersonWhatsAppAuthorization } from "./person-whatsapp-authorization";
import { type PersonView, invitationText, peopleHref } from "./person-view";

type StandingProps = { churchId: string; person: PersonView };

/** Changes the Person's standing in the Church and tells how it went; a refusal (the last administrator...) is a toast. */
function useStanding({ churchId, person }: StandingProps) {
    const t = useTranslations("People");
    const call = useServerAction();
    const router = useRouter();
    const [pending, startTransition] = useTransition();
    const run = async (input: PersonStandingInput, done: string) => {
        const result = await call(setPersonStandingAction, churchId, person.id, input, person.updatedAt);
        if (!result.ok) return result.code === "STALE_RESOURCE" ? { ...result, error: t("stale", { name: person.name }) } : result;
        toast.success(done);
        router.refresh();
        return result;
    };
    return { pending, run, startTransition };
}

/**
 * The Privacy tab, in this slice: deactivate or reactivate the Person, told it is reversible, and since when inactive;
 * below, remove their data for good, offering deactivating instead.
 */
export function PrivacyTab(props: StandingProps) {
    const t = useTranslations("People");
    const format = useFormatter();
    const { person } = props;
    const { pending, run, startTransition } = useStanding(props);
    const [confirming, setConfirming] = useState(false);

    return (
        <section className="flex max-w-prose flex-col items-start gap-3">
            {person.removalDate && (
                <p>{t("willBeRemoved", { date: format.dateTime(new Date(person.removalDate), { dateStyle: "long" }) })}</p>
            )}
            <PersonConsent {...props} />
            <PersonWhatsAppAuthorization churchId={props.churchId} person={person} />
            <PersonExport churchId={props.churchId} personId={person.id} />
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
                    {person.deactivatedAt && (
                        <p>{t("inactiveSince", { date: format.dateTime(new Date(person.deactivatedAt), { dateStyle: "long" }) })}</p>
                    )}
                    <p className="text-muted-foreground">{t("reactivateExplanation")}</p>
                    <Button
                        disabled={pending}
                        onClick={() =>
                            startTransition(async () => {
                                const result = await run({ active: true }, t("reactivated", { name: person.name }));
                                if (!result.ok) toastFailure(result);
                            })
                        }>
                        {t("reactivate")}
                    </Button>
                </>
            )}
            <RemoveData {...props} onDeactivateInstead={() => setConfirming(true)} />
        </section>
    );
}

/**
 * Removing the Person's data from the Church for good, active or not: a dialog says what goes and what stays, asks for
 * their name typed and offers deactivating instead while they are active. Once removed, back to the list.
 */
function RemoveData({ churchId, person, onDeactivateInstead }: StandingProps & { onDeactivateInstead: () => void }) {
    const t = useTranslations("People");
    const call = useServerAction();
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const [open, setOpen] = useState(false);

    const remove = async (confirmation: string) => {
        const result = await call(removePersonAction, churchId, person.id, { confirmation });
        if (!result.ok) return result;
        toast.success(t("dataRemoved", { name: person.name }));
        router.push(peopleHref(pathname, searchParams, { person: null, tab: null }), { scroll: false });
        return result;
    };

    return (
        <div className="mt-4 flex flex-col items-start gap-3 border-t pt-4">
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t("removeDataHeading")}</h3>
            <p className="text-muted-foreground">{t("removeDataExplanation")}</p>
            <Button variant="outline" className="text-destructive" onClick={() => setOpen(true)}>
                {t("removeData")}
            </Button>
            <TypedConfirmDialog
                open={open}
                onOpenChange={setOpen}
                title={t("removeDataTitle", { name: person.name })}
                description={t("removeDataDescription")}
                expected={person.name}
                label={t("removeDataConfirmLabel")}
                hint={t("removeDataConfirmHint", { name: person.name })}
                confirmLabel={t("removeDataConfirm")}
                pendingLabel={t("removing")}
                alternative={person.active ? { label: t("deactivateInstead"), onSelect: onDeactivateInstead } : undefined}
                onConfirm={remove}>
                <p>
                    <strong>{t("removeDataGoesLabel")}</strong> {t("removeDataGoes")}{" "}
                    {person.hasLogin ? t("removeDataGoesWithLogin") : t("removeDataGoesWithoutLogin")}
                </p>
                <p>
                    <strong>{t("removeDataStaysLabel")}</strong> {t("removeDataStays")}
                </p>
                <p className="text-muted-foreground">{t("removeDataIntegrations")}</p>
                {person.active && <p className="text-muted-foreground">{t("removeDataAlternative")}</p>}
            </TypedConfirmDialog>
        </div>
    );
}

type AccessTabProps = StandingProps & {
    /** The Person is the viewer: taking the role is giving it up */
    self: boolean;
    /** Whether the viewer names and removes the Church's administrators */
    canNameAdministrators: boolean;
    /** Whether the viewer invites to a login (the Church's administrators) */
    canInvite: boolean;
};

/**
 * The Access tab: of a Person with a login, when the login last used the Church and, for who may, the Church
 * administrator role; of a Person without one, their Invitation to a login.
 */
export function AccessTab({ canNameAdministrators, canInvite, self, ...props }: AccessTabProps) {
    if (!props.person.hasLogin) return <InvitationSection {...props} canInvite={canInvite} />;
    return <LoginSection {...props} self={self} canNameAdministrators={canNameAdministrators} />;
}

function LoginSection({ canNameAdministrators, self, ...props }: StandingProps & { canNameAdministrators: boolean; self: boolean }) {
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
                <dd>
                    {person.lastUsedAt
                        ? format.dateTime(new Date(person.lastUsedAt), { dateStyle: "long", timeStyle: "short" })
                        : t("neverUsed")}
                </dd>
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

/**
 * The Invitation of a Person without a login: invite (optionally as Church administrator) when there is none; its
 * dates with Resend and Cancel while pending (Send, for one a Church import brought); the fact and Resend once expired
 * or declined. Without an e-mail or an active Link, why they can't be invited.
 */
function InvitationSection({ churchId, person, canInvite }: StandingProps & { canInvite: boolean }) {
    const t = useTranslations("People");
    const call = useServerAction();
    const format = useFormatter();
    const router = useRouter();
    const [pending, startTransition] = useTransition();
    const [asAdministrator, setAsAdministrator] = useState(false);
    const [cancelling, setCancelling] = useState(false);
    const { invitation } = person;
    const date = (value: string) => format.dateTime(new Date(value), { dateStyle: "long", timeStyle: "short" });

    const done = (message: string) => {
        toast.success(message);
        router.refresh();
    };
    const send = (asChurchAdministrator: boolean) =>
        startTransition(async () => {
            const result = await call(sendInvitationAction, churchId, person.id, { asChurchAdministrator });
            if (result.ok) done(t("invitationSent", { email: person.email ?? "" }));
            else toastFailure(result);
        });
    const cancel = async () => {
        const result = await call(cancelInvitationAction, churchId, person.id);
        if (result.ok) done(t("invitationCancelled", { name: person.name }));
        return result;
    };

    const blocked = !person.email ? t("inviteNeedsEmail") : !person.active ? t("inviteNeedsActive") : null;

    return (
        <section className="flex max-w-prose flex-col items-start gap-3">
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t("login")}</h3>
            <p className="text-muted-foreground">{t("noLogin")}</p>
            {invitation ? (
                <>
                    <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-3 gap-y-1.5">
                        <dt className="text-muted-foreground">{t("invitation")}</dt>
                        <dd>{t(invitationText(invitation).state)}</dd>
                        {invitation.sentAt && (
                            <>
                                <dt className="text-muted-foreground">{t("invitationSentAt")}</dt>
                                <dd>{date(invitation.sentAt)}</dd>
                            </>
                        )}
                        {invitation.expiresAt && invitation.state !== "declined" && (
                            <>
                                <dt className="text-muted-foreground">
                                    {invitation.state === "pending" ? t("invitationExpiresAt") : t("invitationExpiredAt")}
                                </dt>
                                <dd>{date(invitation.expiresAt)}</dd>
                            </>
                        )}
                    </dl>
                    {invitation.asChurchAdministrator && <p className="text-muted-foreground">{t("invitationAsAdministrator")}</p>}
                    {canInvite && (
                        <>
                            <p className="text-muted-foreground">
                                {blocked ?? t(invitation.sentAt ? "resendExplanation" : "unsentExplanation")}
                            </p>
                            <div className="flex flex-wrap gap-2">
                                {!blocked && (
                                    <Button disabled={pending} onClick={() => send(invitation.asChurchAdministrator)}>
                                        {t(invitation.sentAt ? "resendInvitation" : "sendInvitation")}
                                    </Button>
                                )}
                                {invitation.state === "pending" && (
                                    <Button variant="outline" disabled={pending} onClick={() => setCancelling(true)}>
                                        {t("cancelInvitation")}
                                    </Button>
                                )}
                            </div>
                            <ConfirmDialog
                                open={cancelling}
                                onOpenChange={setCancelling}
                                title={t("cancelInvitationTitle", { name: person.name })}
                                description={t("cancelInvitationDescription")}
                                confirmLabel={t("cancelInvitation")}
                                destructive
                                onConfirm={cancel}
                            />
                        </>
                    )}
                </>
            ) : blocked ? (
                canInvite && <p className="text-muted-foreground">{blocked}</p>
            ) : (
                canInvite && (
                    <>
                        <p className="text-muted-foreground">{t("inviteExplanation")}</p>
                        <div className="flex items-center gap-2">
                            {/* Base UI renders the checkbox as a span: aria-labelledby names it */}
                            <Checkbox
                                id="invite-as-administrator"
                                aria-labelledby="invite-as-administrator-label"
                                checked={asAdministrator}
                                onCheckedChange={(checked) => setAsAdministrator(checked === true)}
                            />
                            <Label id="invite-as-administrator-label" htmlFor="invite-as-administrator" className="font-normal">
                                {t("inviteAsAdministrator")}
                            </Label>
                        </div>
                        <Button disabled={pending} onClick={() => send(asAdministrator)}>
                            {t("invite")}
                        </Button>
                    </>
                )
            )}
        </section>
    );
}
