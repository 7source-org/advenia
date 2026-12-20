#!/usr/bin/env bash
# E2E against a production build (`next build` + `next start`), as the CI does with its image: no page compiles on
# first access, so the full suite runs much faster than against `next dev`. Same tests, same settings
# (tests/e2e/server.env), same assertions — only the server differs. Arguments go to Playwright
# (`npm run test:e2e:prod -- tests/e2e/specs/people.spec.ts`). Pass `--no-build` (or `E2E_SKIP_BUILD=1`) to reuse the
# existing `.next` build when only `tests/e2e/` changed or when repeating specs
# (`npm run test:e2e:prod -- --no-build tests/e2e/specs/people.spec.ts`). Needs `docker compose up -d` and a
# seeded database.
set -euo pipefail

# One run at a time per checkout: a second one would rebuild `.next` under the first, and the two suites together
# overload the machine into timeouts. Released when this script ends, however it ends.
LOCK_FILE="${TMPDIR:-/tmp}/advenia-e2e-$(pwd | cksum | cut -d' ' -f1).lock"
exec 9> "${LOCK_FILE}"
if ! flock -n 9; then
    echo "Another test:e2e:prod run is in progress in this checkout: wait for it to finish instead of starting a second one." >&2
    exit 1
fi

SKIP_BUILD="${E2E_SKIP_BUILD:-0}"
PW_ARGS=()
PREVIOUS=""
for arg in "$@"; do
    if [[ "${arg}" == "--no-build" ]]; then
        SKIP_BUILD=1
    elif [[ "${arg}" == "--" ]]; then
        # A second `--` would make Playwright ignore the specs and options after it and run the whole suite
        continue
    else
        # A spec that matches no file is a mistake: say so now, not after the build
        if [[ "${arg}" == *.spec.ts* && "${arg}" != -* && ! "${PREVIOUS}" =~ ^(-g|--grep|--grep-invert)$ ]]; then
            SPEC="${arg%%.spec.ts*}.spec.ts"
            if [[ ! -f "${SPEC}" ]] && ! compgen -G "tests/e2e/specs/*${SPEC##*/}" > /dev/null; then
                echo "No such spec: ${arg}" >&2
                exit 1
            fi
        fi
        PW_ARGS+=("${arg}")
    fi
    PREVIOUS="${arg}"
done

PORT=3000
BASE_URL="http://localhost:${PORT}"
PID_FILE=".next/e2e-server.pid"

# Reclaim an orphaned server from an earlier interrupted run of this script, never a foreign server.
if [[ -f "${PID_FILE}" ]]; then
    OLD_PID="$(cat "${PID_FILE}" 2>/dev/null || true)"
    if [[ -n "${OLD_PID}" ]] && kill -0 "${OLD_PID}" 2>/dev/null; then
        OLD_CMD="$(ps -o args= -p "${OLD_PID}" 2>/dev/null || true)"
        if [[ "${OLD_CMD}" == *"next"* ]]; then
            kill -TERM -- "-${OLD_PID}" 2>/dev/null || kill -TERM "${OLD_PID}" 2>/dev/null || true
            for _ in $(seq 1 10); do
                kill -0 "${OLD_PID}" 2>/dev/null || break
                sleep 0.5
            done
        fi
    fi
    rm -f "${PID_FILE}"
fi

# Never take over a server someone else started (another project, or your own `npm run dev`)
if (echo > "/dev/tcp/127.0.0.1/${PORT}") 2>/dev/null; then
    echo "Port ${PORT} is in use: stop that server first (it may belong to another project)." >&2
    exit 1
fi

# The server under test gets the test-only settings, as `playwright.config.ts` gives `npm run dev`
set -a
# shellcheck source=/dev/null
source tests/e2e/server.env
set +a

# Match CI: apply any committed migrations to the app database before starting the production server.
npx prisma migrate deploy

if [[ "${SKIP_BUILD}" == "1" ]]; then
    if [[ ! -f ".next/BUILD_ID" ]]; then
        echo "--no-build requested, but no production build exists (.next/BUILD_ID missing): run without --no-build first." >&2
        exit 1
    fi
else
    rm -rf .next/cache
    npm run build
fi

# Its own process group (setsid): `next start` forks `next-server`, and the whole group is stopped together
setsid npx next start --port "${PORT}" --keepAliveTimeout "${KEEP_ALIVE_TIMEOUT}" > .next/e2e-server.log 2>&1 &
SERVER_PID=$!
echo "${SERVER_PID}" > "${PID_FILE}"
# Stopped however the run ends (success, failure, Ctrl+C)
trap 'kill -TERM -- "-${SERVER_PID}" 2>/dev/null || true; wait "${SERVER_PID}" 2>/dev/null || true; rm -f "${PID_FILE}"' EXIT

for _ in $(seq 1 60); do
    curl -fs "${BASE_URL}/api/health" > /dev/null && break
    kill -0 "${SERVER_PID}" 2>/dev/null || { cat .next/e2e-server.log >&2; exit 1; }
    sleep 1
done
curl -fs "${BASE_URL}/api/health" > /dev/null || { echo "The server did not answer in 60s (.next/e2e-server.log)." >&2; exit 1; }

E2E_BASE_URL="${BASE_URL}" E2E_SERVER_LOG=.next/e2e-server.log npx playwright test ${PW_ARGS[@]+"${PW_ARGS[@]}"}
