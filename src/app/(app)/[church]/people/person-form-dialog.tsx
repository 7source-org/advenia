"use client";

import { PencilIcon, UserPlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormDialog } from "@/components/form-dialog";
import { OnDemand, preloadOnApproach } from "@/components/on-demand";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import type { MinistryOption, PersonView } from "./person-view";

// Only the buttons and the dialogs' titles come with the page. The forms, with the schemas, the phone library and the photo
// framing, arrive when someone approaches a button.
const loadRegisterForm = () => import("./register-person-form");
const loadEditForm = () => import("./edit-person-form");
const loadEditLoginForm = () => import("./edit-login-person-form");

const dialogClass = "max-h-[90vh] overflow-y-auto sm:max-w-lg";

/** What every form of a Person needs from the page. */
export type PersonFormProps = {
    churchId: string;
    /** The Church's country: the phone starts at its prefix */
    country: string;
    /** Whether the registrant or editor writes notes (the Church's administrators) */
    canWriteNotes: boolean;
};

export type RegisterPersonFormProps = PersonFormProps & {
    /** The Church's People list, where a Person opens */
    peoplePath: string;
    /**
     * Whether the registrant manages the Church's people (its administrators): invites, gives the church office and
     * may register someone in no Ministry. A Ministry leader registers into at least one of theirs, and nothing more
     */
    canManage: boolean;
    /** The Ministries the registrant may add people to, offered as checkboxes */
    ministries: MinistryOption[];
    /** Checked when the dialog opens (the Ministry it was opened from) */
    defaultMinistryIds?: string[];
    /** Open the new Person in People afterwards (default); false stays on the page */
    openAfterRegister?: boolean;
};

export type EditPersonFormProps = PersonFormProps & { peoplePath: string; person: PersonView };

export type EditLoginPersonFormProps = PersonFormProps & { person: PersonView };

/** A form's fields while its code arrives. */
function FormSkeleton() {
    const t = useTranslations("Common");
    return (
        <div className="grid gap-5">
            <p role="status" className="sr-only">
                {t("loading")}
            </p>
            {Array.from({ length: 5 }, (_, index) => (
                <div key={index} className="grid gap-2">
                    <Skeleton className="h-4 w-32" />
                    <Skeleton className="h-8 w-full" />
                </div>
            ))}
        </div>
    );
}

/** Registering a Person: the button atop the People list (and on a Ministry page) and its dialog. */
export function RegisterPersonDialog(props: RegisterPersonFormProps) {
    const t = useTranslations("People");
    return (
        <FormDialog
            className={dialogClass}
            trigger={
                <Button {...preloadOnApproach(loadRegisterForm)}>
                    <UserPlusIcon /> {t("register")}
                </Button>
            }>
            <DialogHeader>
                <DialogTitle>{t("register")}</DialogTitle>
                <DialogDescription>{t("registerDescription")}</DialogDescription>
            </DialogHeader>
            <OnDemand load={loadRegisterForm} fallback={<FormSkeleton />} takesFocus>
                {({ RegisterPersonForm }) => <RegisterPersonForm {...props} />}
            </OnDemand>
        </FormDialog>
    );
}

/**
 * Editing a Person (the Church's administrators). A Person with a login keeps their own name and contacts, so their form
 * has only what the Church keeps about them.
 */
export function EditPersonDialog(props: EditPersonFormProps) {
    const t = useTranslations("People");
    return (
        <FormDialog
            className={dialogClass}
            trigger={
                <Button variant="outline" size="sm" {...preloadOnApproach(props.person.hasLogin ? loadEditLoginForm : loadEditForm)}>
                    <PencilIcon /> {t("edit")}
                </Button>
            }>
            <EditPerson {...props} />
        </FormDialog>
    );
}

/** The Person as the page had them when the dialog opened: also which of the two forms, whatever a refresh brings. */
function EditPerson({ person: current, peoplePath, ...props }: EditPersonFormProps) {
    const t = useTranslations("People");
    const [person] = useState(current);
    return (
        <>
            <DialogHeader>
                <DialogTitle>{t("editTitle", { name: person.name })}</DialogTitle>
                <DialogDescription>{t(person.hasLogin ? "editLoginDescription" : "editDescription")}</DialogDescription>
            </DialogHeader>
            {person.hasLogin ? (
                <OnDemand load={loadEditLoginForm} fallback={<FormSkeleton />} takesFocus>
                    {({ EditLoginPersonForm }) => <EditLoginPersonForm {...props} person={person} />}
                </OnDemand>
            ) : (
                <OnDemand load={loadEditForm} fallback={<FormSkeleton />} takesFocus>
                    {({ EditPersonForm }) => <EditPersonForm {...props} peoplePath={peoplePath} person={person} />}
                </OnDemand>
            )}
        </>
    );
}
