import { ApiError } from "@/lib/api/errors";
import { type Permission, type Role, can } from "./permissions";

/** Throws 403 (translated in the UI through `Errors.codes.FORBIDDEN`) when the actor lacks the permission. */
export function authorize(actor: { role: Role }, permission: Permission) {
    if (!can(actor, permission)) throw ApiError.forbidden(`Missing permission: ${permission}`);
}
