import { z } from "zod";
import {
    markedNotificationsSchema,
    myNotificationSchema,
    myNotificationsPageSchema,
    myNotificationsQuery,
    unreadNotificationsSchema,
} from "@/features/notifications/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });

registry.registerPath({
    method: "get",
    path: "/api/v1/me/notifications",
    tags: ["Notifications"],
    summary: "List your Notifications",
    description:
        "The signed-in person's in-app Notifications across all their Churches, newest first, each with the Church it came from and the Assignments it stated. Deactivated and deleted Churches' are left out; Notifications expire after 90 days, read or not. `unread=true` lists only the unread ones.",
    security: authenticated,
    request: { query: myNotificationsQuery },
    responses: {
        200: json("A page of Notifications", myNotificationsPageSchema),
        400: error("Invalid query"),
        401: error("Missing or invalid credentials"),
    },
});

registry.registerPath({
    method: "get",
    path: "/api/v1/me/notifications/unread-count",
    tags: ["Notifications"],
    summary: "Count your unread Notifications",
    security: authenticated,
    responses: {
        200: json("How many are unread", unreadNotificationsSchema),
        401: error("Missing or invalid credentials"),
    },
});

registry.registerPath({
    method: "post",
    path: "/api/v1/me/notifications/{id}/read",
    tags: ["Notifications"],
    summary: "Mark one of your Notifications as read",
    description: "Already read: unchanged.",
    security: authenticated,
    request: { params: z.object({ id: z.string() }) },
    responses: {
        200: json("The Notification, read", myNotificationSchema),
        401: error("Missing or invalid credentials"),
        403: error("An API key without the write scope"),
        404: error("Not one of your Notifications (NOTIFICATION_NOT_FOUND)"),
    },
});

registry.registerPath({
    method: "post",
    path: "/api/v1/me/notifications/read-all",
    tags: ["Notifications"],
    summary: "Mark all your Notifications as read",
    security: authenticated,
    responses: {
        200: json("How many were marked", markedNotificationsSchema),
        401: error("Missing or invalid credentials"),
        403: error("An API key without the write scope"),
    },
});
