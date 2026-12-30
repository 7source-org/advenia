#!/usr/bin/env bash
# Starts the production images the way an Instance does and checks they work together: migrations on an empty database,
# readiness (database and storage), the name read at runtime, the PDF reader and the graceful shutdown.
#   scripts/image-smoke.sh <application image> <migrate image>
# Needs Docker with Compose. It uses its own compose project and free ports, and removes everything it created.
set -euo pipefail

APP_IMAGE="${1:?application image}"
MIGRATE_IMAGE="${2:?migrate image}"
PROJECT="advenia-smoke-$$"
APP="${PROJECT}-app"
ENV_FILE="$(mktemp)"

# Port 0 publishes on any free port: nothing here uses them, containers talk over the project's network
export POSTGRES_USER=postgres POSTGRES_PASSWORD=postgres POSTGRES_DB=app POSTGRES_PORT=0 STORAGE_S3_PORT=0
export STORAGE_S3_BUCKET=app STORAGE_S3_ACCESS_KEY_ID=devaccesskey STORAGE_S3_SECRET_ACCESS_KEY=devsecretkey
compose() { docker compose --env-file /dev/null --project-name "${PROJECT}" "$@"; }

finish() {
    local status=$?
    if [[ ${status} -ne 0 ]]; then docker logs "${APP}" 2>&1 | tail -n 50 || true; fi
    docker rm --force "${APP}" > /dev/null 2>&1 || true
    compose down --volumes > /dev/null 2>&1 || true
    rm -f "${ENV_FILE}"
}
trap finish EXIT

cat > "${ENV_FILE}" << ENV
NEXT_PUBLIC_APP_URL=https://smoke.example.com
NEXT_PUBLIC_APP_NAME=Smoke Church
BETTER_AUTH_URL=https://smoke.example.com
BETTER_AUTH_SECRET=smoke-test-secret-never-used-anywhere-else
AUTH_SIGN_UP_ENABLED=false
DATABASE_URL=postgresql://postgres:postgres@postgres:5432/app
STORAGE_S3_ENDPOINT=http://seaweedfs:8333
STORAGE_S3_BUCKET=app
STORAGE_S3_ACCESS_KEY_ID=devaccesskey
STORAGE_S3_SECRET_ACCESS_KEY=devsecretkey
STORAGE_S3_FORCE_PATH_STYLE=true
ENV

compose up --detach --wait postgres seaweedfs
NETWORK="${PROJECT}_default"

echo "── Migrations"
docker run --rm --network "${NETWORK}" --env-file "${ENV_FILE}" "${MIGRATE_IMAGE}"

echo "── Application"
docker run --detach --name "${APP}" --network "${NETWORK}" --env-file "${ENV_FILE}" "${APP_IMAGE}" > /dev/null
request() { docker exec "${APP}" wget -qO- "http://127.0.0.1:3000$1"; }
ready=""
for _ in $(seq 1 30); do
    if ready="$(request /api/health/ready 2> /dev/null)"; then break; fi
    sleep 2
done
echo "readiness: ${ready:-no answer}"
grep -q '"status":"ok"' <<< "${ready}"

# Read whole before the search: `grep -q` closes the pipe at the first match, which fails the request
page="$(request /sign-in)"
grep -q "Smoke Church" <<< "${page}"
echo "name read at runtime: ok"

# The assistant reads PDF sources with PDF.js, whose worker is loaded by a path the build does not see
docker exec --interactive "${APP}" node --input-type=module > /dev/null << 'JS'
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>",
    "<</Length 38>>stream\nBT /F 12 Tf 20 100 Td (Smoke PDF) Tj ET\nendstream",
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
];
const body = objects.map((object, index) => `${index + 1} 0 obj\n${object}\nendobj\n`).join("");
const data = new TextEncoder().encode(`%PDF-1.4\n${body}trailer<</Size 6/Root 1 0 R>>\n%%EOF`);
const page = await (await getDocument({ data }).promise).getPage(1);
const text = (await page.getTextContent()).items.map((item) => item.str).join("");
if (text !== "Smoke PDF") throw new Error(`PDF text: ${text}`);
JS
echo "PDF reader: ok"

docker stop --time 40 "${APP}" > /dev/null
test "$(docker inspect "${APP}" --format '{{.State.ExitCode}}')" = 0
echo "graceful shutdown: ok"
