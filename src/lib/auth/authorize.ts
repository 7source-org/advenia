import { ApiError } from "@/lib/api/errors";
import { type ChurchPermission, type ChurchRole, type Permission, type Role, can } from "./permissions";

/** Throws 403 (translated in the UI through `Errors.codes.FORBIDDEN`) when the actor lacks the permission. */
export function authorize(actor: { role: Role }, permission: Permission): void;
/** Same, for a Church permission of the actor's Church context (resolve it first: out of reach is a 404). */
export function authorize(context: { churchRoles: readonly ChurchRole[] }, permission: ChurchPermission): void;
export function authorize(subject: { role: Role } | { churchRoles: readonly ChurchRole[] }, permission: Permission | ChurchPermission) {
    const allowed = "churchRoles" in subject ? can(subject, permission as ChurchPermission) : can(subject, permission as Permission);
    if (!allowed) throw ApiError.forbidden(`Missing permission: ${permission}`);
}
