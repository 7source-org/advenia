import { z } from "zod";
import {
    addAssignmentSchema,
    applyMonthAutoFillSchema,
    applySingleAutoFillSchema,
    autoFillPreviewSchema,
    autoFillResultSchema,
    listSchedulesQuery,
    monthAutoFillPreviewQuery,
    monthPublishPreviewQuery,
    monthPublishPreviewSchema,
    monthPublishResultSchema,
    monthlyScheduleSchema,
    monthSheetsQuery,
    moveAssignmentSchema,
    myAssignmentsQuery,
    myAssignmentsSchema,
    publishMonthSchema,
    respondToAssignmentSchema,
    saveCoverageSchema,
    scheduleAssignmentParams,
    scheduleCandidatesQuery,
    scheduleCandidatesSchema,
    scheduleMonthSchema,
    scheduleParams,
    scheduleSchema,
    singleAutoFillPreviewQuery,
    unifiedScheduleSchema,
    sheetMonthQuery,
} from "@/features/schedules/schemas";
import { serviceChurchParams, serviceParams } from "@/features/services/schemas";
import { ErrorResponseSchema, authenticated, registerPeopleList, registry } from "@/lib/openapi";

const path = "/api/v1/churches/{id}/schedules";
const detail = `${path}/{serviceId}/{ministryId}`;
const noTranslation = ((key: string) => key) as never;
const Schedule = scheduleSchema.meta({ id: "Schedule" });
const ScheduleMonth = scheduleMonthSchema.meta({ id: "ScheduleMonth" });
const SaveCoverage = saveCoverageSchema(noTranslation).meta({ id: "SaveScheduleCoverage" });
const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);
const common = {
    400: error("Invalid parameters, query or request body"),
    401: error("Missing or invalid credentials"),
    403: error("Missing permission or API key scope"),
    404: error("Church, Service or Ministry plan out of reach"),
    429: error("Rate limit exceeded"),
};
const writeErrors = {
    ...common,
    409: error("Service unavailable or Idempotency-Key in use"),
    412: error("Stale Schedule view"),
};
const versioned = {
    ...json("Schedule or unsaved plan", Schedule),
    headers: { ETag: { schema: { type: "string" as const } } },
};
const versionHeader = z.object({ "If-Match": z.string().optional() });

registry.registerPath({
    method: "get",
    path,
    tags: ["Schedules"],
    summary: "List the Church's monthly Schedules",
    description:
        "Defaults to the current Church month. Services appear on their local start dates. People with an active Church Link see published Schedules and can filter by Ministry. Authorised managers also see absent plans and private Drafts for their Ministries.",
    security: authenticated,
    request: { params: serviceChurchParams, query: listSchedulesQuery },
    responses: { 200: json("Monthly Services and Schedules", ScheduleMonth), ...common },
});

registry.registerPath({
    method: "get",
    path: `${path}/{serviceId}`,
    tags: ["Schedules"],
    summary: "Read a Service's Unified Schedule",
    description:
        "Every Published Schedule of one Service, its Ministries in name order, for anyone who may see the Church's Schedules: each Position as communicated at publication, the people who hold it now (Pending or Confirmed alike, without their status) and its vacancies. Someone who declined is left out and their place counts as a vacancy. While the Church requires Consent, someone awaiting it has `awaitingConsent: true` and a null `person` unless the reader sees their name on that Ministry's Schedule; a removed person has `removed: true` and a null `person`. `unpublished` names the Ministries the Service expects without a Published Schedule, only for Church administrators and Ministry leaders. `canPrint` tells whether the reader may generate the sheet. A cancelled Service is answered with its status. Answered in full (no pagination). The format follows the `Accept` header, in its quality order: JSON (`application/json`, also for a missing header or `*/*`) or PDF (`application/pdf`, sent as an attachment), the A4 sheet to pin on the notice board, for Church administrators and Ministry leaders only. The sheet is in the Church's default language, with names only: a vacancy, a person awaiting a Consent the Church requires (whoever generates it) and a removed person are each a blank line. Each sheet counts against a budget of 20 a minute per login and is recorded in the Church's audit log (`schedule.sheetGenerated`).",
    security: authenticated,
    request: { params: serviceParams },
    responses: {
        200: {
            description: "The Unified Schedule",
            content: {
                "application/json": { schema: unifiedScheduleSchema },
                "application/pdf": { schema: { type: "string", format: "binary", description: "The sheet to print" } },
            },
        },
        ...common,
        403: error("Missing permission or API key scope; as PDF, also whoever neither administers the Church nor leads a Ministry"),
        404: error("Church or Service out of reach, or nothing published at it for a reader who may not print"),
        406: error("REPORT_FORMAT_NOT_ACCEPTABLE: the `Accept` header asks for neither JSON nor PDF"),
        409: error("As PDF: SCHEDULE_SERVICE_CANCELLED, the Service was cancelled; SCHEDULE_NOTHING_PUBLISHED, no Schedule to print"),
    },
});

registry.registerPath({
    method: "get",
    path: `${path}/monthly`,
    tags: ["Schedules"],
    summary: "Read a Ministry's Monthly Schedule",
    description:
        "The Published Schedules of one Ministry at the Services of a month (`month`, YYYY-MM), by local date and start time, for Church administrators and the Ministry's leaders. Positions and people as on the Unified Schedule: each Position as communicated at publication, who holds it now without their status, and its vacancies. An overnight Service is on its start date; cancelled Services are left out. `unpublished` lists the month's Services that expect the Ministry and have no Published Schedule of it. Answered in full (no pagination). The format follows the `Accept` header, in its quality order: JSON (`application/json`, also for a missing header or `*/*`) or PDF (`application/pdf`, sent as an attachment), the A4 sheet to pin on the notice board. The sheet is in the Church's default language, with names only: a vacancy, a person awaiting a Consent the Church requires (whoever generates it) and a removed person are each a blank line. Each sheet counts against a budget of 20 a minute per login, shared with the Unified Schedule's, and is recorded in the Church's audit log (`schedule.sheetGenerated`). Without `ministryId`, PDF only (also for a missing header or `*/*`): one file with the sheets of every Ministry with something published that month, in name order, each starting on a page, for Church administrators only. It counts once against the budget and is one entry in the audit log.",
    security: authenticated,
    request: { params: serviceChurchParams, query: monthSheetsQuery },
    responses: {
        200: {
            description: "The Monthly Schedule",
            content: {
                "application/json": { schema: monthlyScheduleSchema },
                "application/pdf": { schema: { type: "string", format: "binary", description: "The sheet to print" } },
            },
        },
        ...common,
        403: error(
            "API key scope, or a reader who neither administers the Church nor leads a Ministry; without `ministryId`, whoever does not administer the Church",
        ),
        404: error("Church out of reach, or MINISTRY_NOT_FOUND: no such Ministry, or one the reader does not lead"),
        406: error("REPORT_FORMAT_NOT_ACCEPTABLE: the `Accept` header asks for neither JSON nor PDF, or not for PDF without `ministryId`"),
        409: error("As PDF: SCHEDULE_NOTHING_PUBLISHED, no Schedule to print"),
    },
});

registry.registerPath({
    method: "get",
    path: `${path}/unified`,
    tags: ["Schedules"],
    summary: "Print the Unified Schedules of a month",
    description:
        "One PDF (the only format, also for a missing `Accept` header or `*/*`) with the notice-board sheet of every Service of the month (`month`, YYYY-MM) that has a Published Schedule, by local date and start time, each starting on a page, for Church administrators only. Each sheet is the one `GET /churches/{id}/schedules/{serviceId}` answers as PDF; cancelled Services are left out. `GET /churches/{id}/schedules?month=` tells what is not published yet. The file counts once against the budget of 20 sheets a minute per login and is one entry in the Church's audit log (`schedule.sheetGenerated`).",
    security: authenticated,
    request: { params: serviceChurchParams, query: sheetMonthQuery },
    responses: {
        200: {
            description: "The sheets to print",
            content: { "application/pdf": { schema: { type: "string", format: "binary", description: "The sheets to print" } } },
        },
        ...common,
        403: error("API key scope, or a reader who does not administer the Church"),
        404: error("Church out of reach"),
        406: error("REPORT_FORMAT_NOT_ACCEPTABLE: the `Accept` header does not ask for PDF"),
        409: error("SCHEDULE_NOTHING_PUBLISHED, no Schedule to print that month"),
    },
});

registry.registerPath({
    method: "get",
    path: detail,
    tags: ["Schedules"],
    summary: "Read a Ministry's Schedule for a dated Service",
    description:
        "Returns a published Schedule to anyone with Church access, omitting contacts and masking names awaiting consent outside the authorised audience. Includes `pendingSwap` on published Assignments only for authorized viewers (the two parties, leaders of that Ministry, Church administrators and Instance administrator), omitting it for everyone else, plus `canInitiateSwap` on the caller's own eligible Assignments and `proposeSwapAssignmentId` on legally swappable colleague Assignments. Returns an absent plan or private Draft only to authorised managers (and absent plans to Instance administrators). Reading leaves an absent plan unsaved.",
    security: authenticated,
    request: { params: scheduleParams },
    responses: { 200: versioned, ...common },
});

registry.registerPath({
    method: "patch",
    path: detail,
    tags: ["Schedules"],
    summary: "Set or clear an explicit staffing target",
    description:
        "The first saved override creates a private Draft. Send null to inherit the Service target. Send the ETag in If-Match to protect a concurrent edit.",
    security: authenticated,
    request: { params: scheduleParams, headers: versionHeader, body: { content: { "application/json": { schema: SaveCoverage } } } },
    responses: { 200: versioned, ...writeErrors },
});

const Candidates = scheduleCandidatesSchema.meta({ id: "ScheduleCandidates" });
const AddAssignment = addAssignmentSchema(noTranslation).meta({ id: "AddScheduleAssignment" });
const MoveAssignment = moveAssignmentSchema(noTranslation).meta({ id: "MoveScheduleAssignment" });
const assignmentErrors = {
    ...writeErrors,
    409: error("Service unavailable, Position occupied by this Person, Assignment declined, or Idempotency-Key in use"),
};

registerPeopleList(
    {
        method: "get",
        path: `${detail}/candidates`,
        tags: ["Schedules"],
        summary: "List active people to assign to a Position",
        description:
            "The active people of this Church. Each candidate carries their `state` for this Service and its `conflicts`: `available` people come first, then (when `positionId` names an active explicit Position of the Ministry) Ministry people qualified for that Position, then other people who serve in the Ministry, then non-Ministry people, then by name. The period and reason of an Unavailability stay on that resource (`GET /churches/{id}/persons/{personId}/unavailabilities`), under its permissions. Contacts follow the reader's existing People permissions.",
        security: authenticated,
        request: { params: scheduleParams, query: scheduleCandidatesQuery },
        responses: { 200: json("A page of candidates", Candidates), ...common },
    },
    {
        summary: "Search active people to assign to a Position",
        schema: "SearchScheduleCandidates",
        matches: "matches the name only, never the e-mail",
    },
);

registry.registerPath({
    method: "post",
    path: `${detail}/assignments`,
    tags: ["Schedules"],
    summary: "Add a Person to a Schedule Position",
    description:
        "Creates a Draft if absent; adds as pending (and requests consent where applicable) on a published Schedule before the Service starts. Repeating the same active Assignment keeps one place occupied by this Person.",
    security: authenticated,
    request: {
        params: scheduleParams,
        headers: versionHeader,
        body: { content: { "application/json": { schema: AddAssignment } } },
    },
    responses: { 201: versioned, ...assignmentErrors },
});

const assignment = `${detail}/assignments/{assignmentId}`;

registry.registerPath({
    method: "patch",
    path: assignment,
    tags: ["Schedules"],
    summary: "Move an Assignment to a different Position",
    description:
        "Moves an active Assignment on a Draft or published Schedule before the Service starts. Preserves the existing response on a published Schedule and rejects declined Assignments.",
    security: authenticated,
    request: {
        params: scheduleAssignmentParams,
        headers: versionHeader,
        body: { content: { "application/json": { schema: MoveAssignment } } },
    },
    responses: { 200: versioned, ...assignmentErrors },
});

registry.registerPath({
    method: "delete",
    path: assignment,
    tags: ["Schedules"],
    summary: "Remove an Assignment",
    description:
        "Removes an active Assignment on a Draft or published Schedule before the Service starts. Removing the last active Assignment keeps a published Schedule visible with vacancies. Rejects declined Assignments.",
    security: authenticated,
    request: { params: scheduleAssignmentParams, headers: versionHeader },
    responses: {
        204: { description: "Assignment removed" },
        ...writeErrors,
        409: error("Service unavailable, Assignment declined, or Idempotency-Key in use"),
    },
});

registry.registerPath({
    method: "delete",
    path: detail,
    tags: ["Schedules"],
    summary: "Discard a Draft or remove a published Schedule",
    description:
        "Discards a private Draft or logically removes a published Schedule before the Service starts. Removing a published Schedule hides it and allows unlinking the Ministry or deleting the Service.",
    security: authenticated,
    request: { params: scheduleParams, headers: versionHeader },
    responses: { 204: { description: "Schedule discarded, removed or absent" }, ...writeErrors },
});

registry.registerPath({
    method: "post",
    path: `${detail}/publish`,
    tags: ["Schedules"],
    summary: "Publish an eligible Draft Schedule",
    description:
        "Makes the Schedule visible to the Church, moves active Assignments to pending, requests consent where applicable and protects the Service from inherited changes and deletion. Retrying publication of an already published Schedule leaves one published Schedule and one recorded publication.",
    security: authenticated,
    request: { params: scheduleParams, headers: versionHeader },
    responses: {
        200: versioned,
        ...writeErrors,
        409: error("Schedule has publish blockers or Idempotency-Key in use"),
    },
});

const MonthlyPublishPreview = monthPublishPreviewSchema.meta({ id: "MonthlyPublishPreview" });
const PublishMonthInput = publishMonthSchema(noTranslation).meta({ id: "PublishMonthInput" });
const MonthlyPublishResult = monthPublishResultSchema.meta({ id: "MonthlyPublishResult" });
const ApplySingleAutoFillInput = applySingleAutoFillSchema.meta({ id: "ApplySingleAutoFillInput" });
const ApplyMonthAutoFillInput = applyMonthAutoFillSchema.meta({ id: "ApplyMonthAutoFillInput" });
const MyAssignments = myAssignmentsSchema.meta({ id: "MyAssignments" });
const RespondToAssignment = respondToAssignmentSchema.meta({ id: "RespondToAssignment" });

registry.registerPath({
    method: "get",
    path: `${detail}/auto-fill-preview`,
    tags: ["Schedules"],
    summary: "Preview an automatic Draft staffing proposal for a single Schedule",
    description:
        "Computes a deterministic Draft staffing proposal for one Service and one Ministry without writing anything. Preserves existing manual Assignments and coverage overrides, excludes Guests and inactive Links, strictly avoids Unavailabilities, overlapping Service Assignments and duplicate Positions in the same Service, balances 90-day Ministry load and recency, and returns a SHA-256 `fingerprint` to pass when applying. Increment `variant` to explore alternative tie-break combinations.",
    security: authenticated,
    request: { params: scheduleParams, query: singleAutoFillPreviewQuery },
    responses: { 200: json("Automatic Draft staffing preview", autoFillPreviewSchema), ...common },
});

registry.registerPath({
    method: "post",
    path: `${detail}/auto-fill`,
    tags: ["Schedules"],
    summary: "Apply a previewed automatic Draft staffing proposal to a single Schedule",
    description:
        "Revalidates permissions and recomputes the preview and `fingerprint` under lock before writing. Refuses concurrent changes with 409 SCHEDULE_PREVIEW_STALE carrying the refreshed preview in `details.preview`. Creates the Draft Schedule if absent, inserts only `draft` Assignments preserving existing manual Assignments, emits no publication Notifications or webhooks, and records one anonymized `schedule.autoFilled` audit entry.",
    security: authenticated,
    request: {
        params: scheduleParams,
        body: { content: { "application/json": { schema: ApplySingleAutoFillInput } } },
    },
    responses: {
        200: json("Applied automatic Draft staffing summary", autoFillResultSchema),
        ...common,
        409: error("Schedule state changed since preview (details.preview carries the fresh preview) or Idempotency-Key in use"),
    },
});

registry.registerPath({
    method: "get",
    path: `${path}/my-assignments`,
    tags: ["Schedules"],
    summary: "List the signed-in Person's upcoming published Assignments in this Church",
    description:
        "Returns upcoming published Assignments for the caller's active Link in this Church, including those on Services in progress until the Service ends, those awaiting consent, an additive `pendingSwap` summary when a Pending Swap or Handover exists, and computed `canInitiateSwap` / `swapBlocker` flags. Drafts and other people's Assignments are excluded.",
    security: authenticated,
    request: { params: serviceChurchParams, query: myAssignmentsQuery },
    responses: { 200: json("Upcoming published Assignments for the caller", MyAssignments), ...common },
});

registry.registerPath({
    method: "post",
    path: `${assignment}/respond`,
    tags: ["Schedules"],
    summary: "Confirm or decline the caller's own published Assignment",
    description:
        "Allows the assigned Person to confirm or decline while the Service is active, its hours are resolved and it has not ended, including while consent is pending. Declining frees the place immediately and cannot be confirmed again without a new Assignment. Send the publishedAt value returned by the Schedule or My Assignments. After republication or a change to announced Service hours this value is required and a response to a previous publication is rejected. Repeating the same response to the current publication is idempotent.",
    security: authenticated,
    request: {
        params: scheduleAssignmentParams,
        body: { content: { "application/json": { schema: RespondToAssignment } } },
    },
    responses: {
        200: versioned,
        ...common,
        409: error(
            "Service cancelled, hours pending, Service ended, publication changed, Assignment already declined or Idempotency-Key in use",
        ),
    },
});

registry.registerPath({
    method: "post",
    path: `${assignment}/resend`,
    tags: ["Schedules", "Notifications"],
    summary: "Resend an Assignment's Notification to its Person",
    description:
        "Sends the Person at once, without the quiet window, one Notification with the Assignment as it stands now (by e-mail, to a minor's Guardian too, and in the app for a login), and records it as what they were last told: the Assignment's `notNotified` marker clears once that Notification has an e-mail to the Person queued or sent (it returns if every attempt fails). Correcting a contact never resends by itself: call this after fixing it. The Ministry's leaders and the Church administrators (`canResend` on the Assignment). Returns the Schedule.",
    security: authenticated,
    request: { params: scheduleAssignmentParams },
    responses: {
        200: versioned,
        ...common,
        409: error(
            "NOTHING_TO_RESEND: the Assignment no longer applies (declined, its Service ended or cancelled, its Person awaiting Consent)",
        ),
    },
});

registry.registerPath({
    method: "get",
    path: `${path}/publish-preview`,
    tags: ["Schedules"],
    summary: "Preview ready and blocked Drafts for one Ministry's month",
    description:
        "Lists the Ministry's Draft Schedules in the requested month separated into ready Drafts (with composition fingerprints) and blocked Drafts with actionable reasons.",
    security: authenticated,
    request: { params: serviceChurchParams, query: monthPublishPreviewQuery },
    responses: { 200: json("Ready and blocked monthly Drafts", MonthlyPublishPreview), ...common },
});

registry.registerPath({
    method: "post",
    path: `${path}/publish-month`,
    tags: ["Schedules"],
    summary: "Publish the accepted ready Drafts for a Ministry's month",
    description:
        "Revalidates permissions and each selected Draft's fingerprint under lock before publishing. If any selected Draft changed or became blocked, publishes none and returns 409 SCHEDULE_PREVIEW_STALE with an updated preview. Retrying the same accepted selection returns the same published set without duplicate publication effects.",
    security: authenticated,
    request: {
        params: serviceChurchParams,
        body: { content: { "application/json": { schema: PublishMonthInput } } },
    },
    responses: {
        200: json("Published monthly Schedules", MonthlyPublishResult),
        ...common,
        409: error("Selected Drafts changed since preview (details.preview carries the fresh preview) or Idempotency-Key in use"),
    },
});

registry.registerPath({
    method: "get",
    path: `${path}/auto-fill-preview`,
    tags: ["Schedules"],
    summary: "Preview an automatic Draft staffing proposal for a month",
    description:
        "Prepares weekly Service series occurrences for `month` (YYYY-MM) and computes a deterministic Draft staffing proposal for either `ministryId` or every Ministry the caller manages in this Church when `ministryId` is omitted. Allocates scarcity-first across the whole month and target Ministries, tracks 90-day lookback and progressive picks dynamically, strictly avoids Unavailabilities and overlapping-Service or same-Service double-booking across Ministries, skips non-fillable items with explicit reasons, and returns a SHA-256 `fingerprint` to pass when applying.",
    security: authenticated,
    request: { params: serviceChurchParams, query: monthAutoFillPreviewQuery },
    responses: { 200: json("Automatic monthly Draft staffing preview", autoFillPreviewSchema), ...common },
});

registry.registerPath({
    method: "post",
    path: `${path}/auto-fill`,
    tags: ["Schedules"],
    summary: "Apply a previewed automatic Draft staffing proposal for a month",
    description:
        "Revalidates permissions and recomputes the monthly preview and `fingerprint` under canonical locks before writing. Rejects concurrent changes across any target Ministry or candidate with 409 SCHEDULE_PREVIEW_STALE carrying the refreshed preview in `details.preview` and commits zero partial changes. Creates missing Draft Schedules and inserts `draft` Assignments atomically, leaving Published Schedules and manual Assignments untouched, and records one anonymized `schedule.autoFilled` audit entry.",
    security: authenticated,
    request: {
        params: serviceChurchParams,
        body: { content: { "application/json": { schema: ApplyMonthAutoFillInput } } },
    },
    responses: {
        200: json("Applied automatic monthly Draft staffing summary", autoFillResultSchema),
        ...common,
        409: error("Schedule state changed since preview (details.preview carries the fresh preview) or Idempotency-Key in use"),
    },
});
