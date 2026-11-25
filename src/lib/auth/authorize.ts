import { ApiError } from "@/lib/api/errors";
import { type ChurchPermission, type ChurchRole, type Permission, type Role, can } from "./permissions";

/** Throws 403 (translated in the UI through `Errors.codes.FORBIDDEN`) when the actor lacks the permission. */
export function authorize(actor: { role: Role }, permission: Permission): void;
/** Same, for a Church permission of the actor's Church context (resolve it first: out of reach is a 404). */
export function authorize(context: { churchRoles: readonly ChurchRole[] }, permission: ChurchPermission): void;
export function authorize(subject: { role: Role } | { churchRoles: readonly ChurchRole[] }, permission: Permission | ChurchPermission) {
    // can() dispatches on the subject; its overloads only exist to keep each subject with its own permissions
    if (!can(subject as never, permission as never)) throw ApiError.forbidden(`Missing permission: ${permission}`);
}
