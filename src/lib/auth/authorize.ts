import { ApiError } from "@/lib/api/errors";
import type { Actor } from "./index";
import {
    type ChurchPermission,
    type ChurchRole,
    type MinistryPermission,
    type MinistryRole,
    type Permission,
    type Role,
    can,
} from "./permissions";

/** Throws 403 (translated in the UI through `Errors.codes.FORBIDDEN`) when the actor lacks the permission. */
export function authorize(actor: { role: Role }, permission: Permission): void;
/** Same, for a Church permission of the actor's Church context (resolve it first: out of reach is a 404). */
export function authorize(context: { churchRoles: readonly ChurchRole[] }, permission: ChurchPermission): void;
/** Same, for a Ministry permission of the actor's Ministry context. */
export function authorize(context: { ministryRoles: readonly MinistryRole[] }, permission: MinistryPermission): void;
export function authorize(
    subject: { role: Role } | { churchRoles: readonly ChurchRole[] } | { ministryRoles: readonly MinistryRole[] },
    permission: Permission | ChurchPermission | MinistryPermission,
) {
    // can() dispatches on the subject; its overloads only exist to keep each subject with its own permissions
    if (!can(subject as never, permission as never)) throw ApiError.forbidden(`Missing permission: ${permission}`);
}

/** Same as `authorize`, for what only a signed-in person may do: an API key is refused whoever it belongs to. */
export function authorizeInSession(actor: Actor, permission: Permission): void;
export function authorizeInSession(context: { actor: Actor; churchRoles: readonly ChurchRole[] }, permission: ChurchPermission): void;
export function authorizeInSession(
    subject: Actor | { actor: Actor; churchRoles: readonly ChurchRole[] },
    permission: Permission | ChurchPermission,
) {
    const { via } = "actor" in subject ? subject.actor : subject;
    if (via !== "session") throw ApiError.forbidden("This requires a signed-in session", "SESSION_REQUIRED");
    authorize(subject as never, permission as never);
}
