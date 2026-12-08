// Imports the contract (openapi.ts) of each route group. When creating a new route, add it here.
import "@/app/api/health/openapi";
import "@/app/api/v1/instance/openapi";
import "@/app/api/v1/users/openapi";
import "@/app/api/v1/churches/openapi";
import "@/app/api/v1/me/preferences/openapi";
import "@/app/api/v1/me/avatar/openapi";
import "@/app/api/v1/me/email/openapi";
import "@/app/api/v1/churches/[id]/webhooks/openapi";
import "@/app/api/v1/churches/[id]/service-series/openapi";
import "@/app/api/v1/churches/[id]/services/openapi";
import "@/app/api/v1/churches/[id]/schedules/openapi";
import "@/app/api/v1/churches/[id]/ministries/openapi";
import "@/app/api/v1/churches/[id]/ministries/[ministryId]/leaders/openapi";
import "@/app/api/v1/churches/[id]/ministries/[ministryId]/people/openapi";
import "@/app/api/v1/churches/[id]/ministries/[ministryId]/positions/openapi";
import "@/app/api/v1/churches/[id]/ministry-catalog/openapi";
import "@/app/api/v1/churches/[id]/persons/openapi";
import "@/app/api/v1/churches/[id]/privacy-notice/openapi";
import "@/app/api/v1/invitations/openapi";
import "@/app/api/v1/audit-logs/openapi";
import "@/app/api/v1/me/export/openapi";
import "@/app/api/v1/me/sessions/openapi";
import "@/app/api/v1/me/notifications/openapi";
import "@/app/api/v1/response-links/openapi";
import "@/app/api/v1/stop-reminders/openapi";
import "@/app/api/v1/uploads/openapi";

import "@/app/api/v1/consent/openapi";
import "@/app/api/v1/consent-management/openapi";
import "@/app/api/v1/me/churches/openapi";
import "@/app/api/v1/me/unavailabilities/openapi";
import "@/app/api/v1/churches/[id]/persons/[personId]/unavailabilities/openapi";

import "@/app/api/v1/churches/[id]/retention-preview/openapi";
import "@/app/api/v1/churches/[id]/delivery-log/openapi";
import "@/app/api/v1/churches/[id]/swaps/openapi";
import "@/app/api/v1/churches/[id]/home/openapi";
