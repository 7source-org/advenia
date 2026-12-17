---
paths:
    - "src/lib/integrations/**"
---

# External integrations

## Outbound: calling another system

1. **Config**: base URL, credentials and timeouts as variables in `src/lib/env.ts` + `.env.example` (secrets never in
   code or logs). When the Instance administrator manages credentials in Settings, the feature service owns their
   storage. Credentials are write-only inputs and responses report setup state.
2. **Client** in `src/lib/integrations/<provider>/client.ts`:
    - `fetch` with `AbortSignal.timeout(...)` on every call;
    - retries with exponential backoff only for idempotent requests and retryable failures (network, 429, 5xx);
    - validate every response with zod (`schemas.ts` next to the client): never trust external payloads;
    - map failures to `ApiError` with specific codes (e.g. `WHATSAPP_PROVIDER_UNAVAILABLE`, 502/503) + translations;
    - log calls with `getLogger()` (method, path, status, duration) without secrets or personal data.
3. **Use it only from services** (`src/features/...`), never from pages or components. Audit side effects; slow calls
   go to a job (`enqueue`).
4. **Tests**: unit-test the client with `vi.stubGlobal("fetch", ...)` (success, timeout, retry, invalid payload). E2E
   never hits the real provider: point the base URL env to a local fake or stub the service.
5. **Health**: if the app can't work without the provider, add it to `/api/health/ready`.

## Inbound: webhooks

See "Inbound webhooks" in `api-first.md`: signature verification, idempotency, fast response.

## Architecture

An integration that shapes the architecture (a queue, a message broker, a new datastore) updates `AGENTS.md`,
`.claude/rules/` and the README with it, and gets an ADR in `docs/adr/`.

Assistant inference, including synthetic checks and fallbacks, goes through the assistant gateway
([ADR 0011](../../docs/adr/0011-assistant-ai-gateway.md)). Only its adapter calls the AI SDK.
