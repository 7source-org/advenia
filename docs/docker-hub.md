# Advenia

Open source, self-hosted system by 7Source for the local administration of Seventh-day Adventist churches: ministry
schedules, members, ministries, swaps, reports and notifications by e-mail and WhatsApp. One installation serves one or
many churches, in English, Portuguese and Spanish.

- **Website and documentation**: [advenia.7source.org](https://advenia.7source.org)
- **Installation guide**: [English](https://advenia.7source.org/en/docs/installation) ·
  [Português](https://advenia.7source.org/pt/docs/instalacao) ·
  [Español](https://advenia.7source.org/es/docs/instalacion)
- **Source code and issues**: [github.com/7source-org/advenia](https://github.com/7source-org/advenia)

## Tags

Every release has two images, which must always be used at the same version:

| Tag                                         | Use                                                                 |
| ------------------------------------------- | ------------------------------------------------------------------- |
| `latest`, `<major>.<minor>`, `<version>`    | The application, on port `3000`                                     |
| The same with `-migrate`: `latest-migrate`… | Applies the database migrations and exits. Run it before each start |

Both support `linux/amd64` and `linux/arm64`. In production, prefer a fixed version to `latest`.

## What it needs

- **PostgreSQL 18**. The optional Church knowledge of the assistant also needs the `pgvector` extension, included in the
  `pgvector/pgvector:pg18` image.
- **A private S3-compatible bucket**: SeaweedFS, MinIO, AWS S3, Cloudflare R2 or another.
- **An e-mail service** (SMTP or Resend), for invitations, notifications and confirming accounts.
- **An HTTPS reverse proxy** in production.

Redis and a message broker are not needed.

## Quick start

This runs everything on your computer, with a test inbox (Mailpit) that catches every e-mail.

**1.** Create a folder with a file named `.env`. Write the values without quotes:

```dotenv
# Address people open in the browser
NEXT_PUBLIC_APP_URL=http://localhost:3000
BETTER_AUTH_URL=http://localhost:3000
NEXT_PUBLIC_APP_NAME=Advenia

# Generate with: openssl rand -base64 32
BETTER_AUTH_SECRET=

# This account becomes the administrator when it signs up
AUTH_ADMIN_EMAILS=you@example.org
AUTH_SIGN_UP_ENABLED=true
AUTH_REQUIRE_EMAIL_VERIFICATION=true

# Database: the same password in both lines (openssl rand -hex 24)
POSTGRES_PASSWORD=change-this-password
DATABASE_URL=postgresql://postgres:change-this-password@postgres:5432/advenia

# File storage: choose the two keys (openssl rand -hex 24)
STORAGE_S3_ENDPOINT=http://seaweedfs:8333
STORAGE_S3_BUCKET=advenia
STORAGE_S3_ACCESS_KEY_ID=change-this-access-key
STORAGE_S3_SECRET_ACCESS_KEY=change-this-secret-key
STORAGE_S3_FORCE_PATH_STYLE=true

# E-mail: the test inbox. Use your own server in production
SMTP_HOST=mailpit
SMTP_PORT=1025
EMAIL_FROM=Advenia <no-reply@example.org>
```

**2.** In the same folder, create `compose.yml`:

```yaml
services:
    app:
        image: 7source/advenia:latest
        restart: unless-stopped
        stop_grace_period: 35s
        env_file: .env
        ports:
            - "127.0.0.1:3000:3000"
        depends_on:
            migrate:
                condition: service_completed_successfully
            seaweedfs:
                condition: service_started

    migrate:
        image: 7source/advenia:latest-migrate
        env_file: .env
        depends_on:
            postgres:
                condition: service_healthy

    postgres:
        image: pgvector/pgvector:pg18
        restart: unless-stopped
        environment:
            POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
            POSTGRES_DB: advenia
        volumes:
            - postgres-data:/var/lib/postgresql
        healthcheck:
            test: ["CMD", "pg_isready", "-h", "127.0.0.1", "-U", "postgres", "-d", "advenia"]
            interval: 5s
            timeout: 5s
            retries: 12

    seaweedfs:
        image: chrislusf/seaweedfs:latest
        restart: unless-stopped
        command: mini -dir=/data -s3.config=/etc/seaweedfs/s3.json -bucket=${STORAGE_S3_BUCKET} -admin.ui=false
        volumes:
            - seaweedfs-data:/data
        configs:
            - source: seaweedfs-s3
              target: /etc/seaweedfs/s3.json

    mailpit:
        image: axllent/mailpit:latest
        ports:
            - "127.0.0.1:8025:8025"

volumes:
    postgres-data:
    seaweedfs-data:

configs:
    seaweedfs-s3:
        content: |
            {
              "identities": [
                {
                  "name": "advenia",
                  "credentials": [
                    {
                      "accessKey": "${STORAGE_S3_ACCESS_KEY_ID}",
                      "secretKey": "${STORAGE_S3_SECRET_ACCESS_KEY}"
                    }
                  ],
                  "actions": ["Admin", "Read", "Write", "List", "Tagging"]
                }
              ]
            }
```

**3.** Start it and check that the database and the storage answer:

```bash
docker compose up -d
curl http://localhost:3000/api/health/ready
# {"status":"ok","checks":{"database":"ok","storage":"ok"}}
```

**4.** Create your account at `http://localhost:3000/sign-up` with the e-mail in `AUTH_ADMIN_EMAILS`, and open the
confirmation link in the test inbox, at `http://localhost:8025`. You are the administrator: create the first Church.

**5.** To let people in only by invitation, set `AUTH_SIGN_UP_ENABLED=false` and run `docker compose up -d` again.

### Going to production

- Set `NEXT_PUBLIC_APP_URL` and `BETTER_AUTH_URL` to your public `https://` address, and put a reverse proxy in front of
  port `3000`.
- Set your own e-mail server in `SMTP_*` and `EMAIL_FROM`, and remove `mailpit` from `compose.yml`.
- Back up the database and the bucket together.

The [installation guide](https://advenia.7source.org/en/docs/installation) has the proxy configuration, managed databases
and storage, and how to run several containers.

### With your own database and storage

```bash
docker run --rm --env-file .env 7source/advenia:latest-migrate
docker run -d --name advenia --env-file .env --stop-timeout 35 -p 127.0.0.1:3000:3000 7source/advenia:latest
```

## Environment variables

Every variable is read when the container starts, `NEXT_PUBLIC_*` included: the same image serves any address and name.
If one is missing or invalid, every page answers with error 500 and `docker logs` says which. `docker run --env-file`
keeps quotes as part of the value, so write values without them.

### Required

| Variable                       | What it is                                                                               |
| ------------------------------ | ---------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_APP_URL`          | Public address, such as `https://advenia.example.org`                                    |
| `NEXT_PUBLIC_APP_NAME`         | Name of your installation, such as `Advenia`                                             |
| `BETTER_AUTH_URL`              | The same address as `NEXT_PUBLIC_APP_URL`                                                |
| `BETTER_AUTH_SECRET`           | Secret of at least 32 characters: `openssl rand -base64 32`. Keep it between upgrades    |
| `DATABASE_URL`                 | `postgresql://user:password@host:5432/database`. The only one the `-migrate` image needs |
| `STORAGE_S3_BUCKET`            | Name of the private bucket                                                               |
| `STORAGE_S3_ACCESS_KEY_ID`     | Access key of the bucket                                                                 |
| `STORAGE_S3_SECRET_ACCESS_KEY` | Secret key of the bucket                                                                 |

### Storage

| Variable                         | Default     | What it does                                                              |
| -------------------------------- | ----------- | ------------------------------------------------------------------------- |
| `STORAGE_S3_ENDPOINT`            | AWS S3      | Address of the storage server. Required for anything other than AWS       |
| `STORAGE_S3_REGION`              | `us-east-1` | Region of the bucket                                                      |
| `STORAGE_S3_FORCE_PATH_STYLE`    | `false`     | `true` for SeaweedFS and MinIO                                            |
| `STORAGE_MAX_FILE_SIZE_MB`       | `25`        | Largest upload. Keep your proxy's body size limit above it                |
| `CHURCH_IMPORT_MAX_FILE_SIZE_MB` | `1024`      | Largest file when importing a Church from another installation, to `2047` |

### E-mail

Without `SMTP_HOST` or Resend, no e-mail is sent.

| Variable                | Default                  | What it does                                                                                     |
| ----------------------- | ------------------------ | ------------------------------------------------------------------------------------------------ |
| `EMAIL_TRANSPORT`       | `smtp`                   | `smtp` or `resend`                                                                               |
| `EMAIL_FROM`            | `no-reply@example.com`   | Sender: an address or `Name <address>`                                                           |
| `SMTP_HOST`             |                          | SMTP server                                                                                      |
| `SMTP_PORT`             | `587`                    | SMTP port                                                                                        |
| `SMTP_SECURE`           | `false`                  | `true` for implicit TLS (port `465`). `false` uses STARTTLS when offered                         |
| `SMTP_USER`             |                          | SMTP user                                                                                        |
| `SMTP_PASSWORD`         |                          | SMTP password                                                                                    |
| `RESEND_API_KEY`        |                          | Required with `resend`, which also requires `EMAIL_FROM`                                         |
| `RESEND_WEBHOOK_SECRET` |                          | Required with `resend`: signing secret of its webhook to `<your address>/api/v1/webhooks/resend` |
| `RESEND_TIMEOUT_MS`     | `10000`                  | Time limit of each call to Resend                                                                |
| `RESEND_API_URL`        | `https://api.resend.com` | Resend's address. It receives the API key: leave it as it is                                     |

### Accounts and sign-in

| Variable                                                   | Default  | What it does                                                                                 |
| ---------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------- |
| `AUTH_ADMIN_EMAILS`                                        |          | E-mails, separated by commas, that become administrators when they sign up                   |
| `AUTH_SIGN_UP_ENABLED`                                     | `true`   | `false` lets people in only by invitation                                                    |
| `AUTH_REQUIRE_EMAIL_VERIFICATION`                          | `false`  | New accounts confirm their e-mail first. Must be `true` in the case below                    |
| `AUTH_GOOGLE_CLIENT_ID`, `AUTH_GOOGLE_CLIENT_SECRET`       |          | Sign in with Google                                                                          |
| `AUTH_MICROSOFT_CLIENT_ID`, `AUTH_MICROSOFT_CLIENT_SECRET` |          | Sign in with Microsoft                                                                       |
| `AUTH_MICROSOFT_TENANT_ID`                                 | `common` | Microsoft accounts accepted: `common`, `organizations`, `consumers` or one organization's ID |
| `AUTH_GITHUB_CLIENT_ID`, `AUTH_GITHUB_CLIENT_SECRET`       |          | Sign in with GitHub                                                                          |

With open sign-up, using `AUTH_ADMIN_EMAILS` or any of these providers requires `AUTH_REQUIRE_EMAIL_VERIFICATION=true`:
the application does not work without it. The callback address of a provider is
`<your address>/api/auth/callback/<google|microsoft|github>`.

### Language and time zone

| Variable               | Default | What it does                                                                            |
| ---------------------- | ------- | --------------------------------------------------------------------------------------- |
| `APP_DEFAULT_LOCALE`   | `en`    | `en`, `pt-BR` or `es-419`, when neither the person nor the browser tells the language   |
| `APP_DEFAULT_TIMEZONE` | `UTC`   | Time zone when neither the person nor the browser tells it, such as `America/Sao_Paulo` |

### Database and background jobs

| Variable                            | Default | What it does                                                                                  |
| ----------------------------------- | ------- | --------------------------------------------------------------------------------------------- |
| `DATABASE_POOL_MAX`                 | `10`    | Connections per container. The sum must stay below the server's `max_connections`             |
| `DATABASE_STATEMENT_TIMEOUT_MS`     | `30000` | Cancels queries that take longer. `0` for no limit                                            |
| `JOBS_WORKER_ENABLED`               | `true`  | Sends e-mails and notifications and runs scheduled work. Keep it on in at least one container |
| `NOTIFICATION_QUIET_WINDOW_SECONDS` | `600`   | How long a person's changes wait for others, to go out in one notification                    |

### Proxy, security and shutdown

| Variable                        | Default | What it does                                                                               |
| ------------------------------- | ------- | ------------------------------------------------------------------------------------------ |
| `TRUSTED_PROXY_HOPS`            | `1`     | Number of proxies in front of the container. `0` when there is none                        |
| `RATE_LIMIT_ENABLED`            | `true`  | Limits repeated requests and sign-in attempts. Never turn it off in production             |
| `API_CORS_ORIGINS`              |         | Other sites, separated by commas, whose pages may call the API                             |
| `API_DOCS_ENABLED`              | `false` | Publishes the API reference at `/api-docs`                                                 |
| `WEBHOOKS_ALLOW_LOCAL_URLS`     | `false` | Lets webhooks reach `http://` and private addresses. Keep it off in production             |
| `EVOLUTION_ALLOW_LOCAL_URLS`    | `false` | Lets EvolutionAPI (WhatsApp) be on a private network                                       |
| `SHUTDOWN_DRAIN_SECONDS`        | `5`     | Time for open requests to finish when the container stops                                  |
| `SHUTDOWN_JOBS_TIMEOUT_SECONDS` | `20`    | Time for background jobs to finish after that. Docker's stop time must be longer than both |

### Logs and monitoring

| Variable                          | Default                | What it does                                                         |
| --------------------------------- | ---------------------- | -------------------------------------------------------------------- |
| `LOG_LEVEL`                       | `info`                 | `trace`, `debug`, `info`, `warn`, `error` or `fatal`                 |
| `AUDIT_LOG_ENABLED`               | `true`                 | Records who did what                                                 |
| `AUDIT_LOG_RETENTION_DAYS`        | `365`                  | Days the audit log is kept. `0` for ever                             |
| `WEBHOOK_DELIVERY_RETENTION_DAYS` | `30`                   | Days the history of webhook deliveries is kept                       |
| `METRICS_TOKEN`                   |                        | Token to read `/api/metrics` (Prometheus). Without it, answers `401` |
| `OTEL_EXPORTER_OTLP_ENDPOINT`     |                        | OpenTelemetry collector (OTLP over HTTP). Off when empty             |
| `OTEL_SERVICE_NAME`               | `NEXT_PUBLIC_APP_NAME` | Name of the service in the traces                                    |

### Assistant

The assistant is optional. Its AI provider and key are set in the application, by the administrator, and so are the
WhatsApp providers.

| Variable                          | Default                       | What it does                                                            |
| --------------------------------- | ----------------------------- | ----------------------------------------------------------------------- |
| `AI_LOCAL_URLS`                   |                               | Exact addresses, separated by commas, of AI servers on your own network |
| `ASSISTANT_DOCS_URL`              | `https://advenia.7source.org` | Documentation the assistant learns the guides from                      |
| `ASSISTANT_FETCH_TIMEOUT_SECONDS` | `15`                          | Time limit to read a public page                                        |
| `ASSISTANT_FETCH_MAX_MB`          | `5`                           | Largest public page it reads                                            |

## Upgrading

Back up the database and the bucket, and read the
[changelog](https://github.com/7source-org/advenia/blob/main/CHANGELOG.md). Then, with the `compose.yml` above:

```bash
docker compose pull
docker compose up -d
```

The migrations run before the new version starts. If you use fixed versions, change both images to the same one first.

## Health checks

| Address             | Answers                                        |
| ------------------- | ---------------------------------------------- |
| `/api/health`       | The application is running                     |
| `/api/health/ready` | The database and the storage are answering too |
| `/api/metrics`      | Prometheus metrics, with `METRICS_TOKEN`       |

## License

[Apache License 2.0](https://github.com/7source-org/advenia/blob/main/LICENSE). Report security problems as described in
the [security policy](https://github.com/7source-org/advenia/blob/main/SECURITY.md).
