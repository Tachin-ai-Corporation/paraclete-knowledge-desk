#!/usr/bin/env bash
# install/uninstall.sh — Remove Knowledge Desk Cloud Run services and Cloud Scheduler job.
set -euo pipefail

PROJECT="$(gcloud config get-value project 2>/dev/null | tr -d '\r' || true)"
REGION="us-central1"
PURGE=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --project) PROJECT="$2"; shift 2 ;;
    --region) REGION="$2"; shift 2 ;;
    --purge) PURGE=1; shift ;;
    *) echo "Unknown flag: $1" >&2; exit 1 ;;
  esac
done

if [[ -z "$PROJECT" ]]; then
  echo "Usage: uninstall.sh --project <gcp-project> [--region <region>] [--purge]" >&2
  exit 1
fi

export CLOUDSDK_CORE_DISABLE_PROMPTS=1

gcloud scheduler jobs delete knowledge-desk-reconcile --location="$REGION" --project="$PROJECT" --quiet >/dev/null 2>&1 || true
gcloud run services delete knowledge-desk --region="$REGION" --project="$PROJECT" --quiet >/dev/null 2>&1 || true
gcloud run services delete knowledge-desk-worker --region="$REGION" --project="$PROJECT" --quiet >/dev/null 2>&1 || true

ACCESS_TOKEN="$(gcloud auth print-access-token | tr -d '\r\n')"
curl -sS -X PATCH -H "Authorization: Bearer ${ACCESS_TOKEN}" -H "Content-Type: application/json" \
  "https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/config/addons?updateMask.fieldPaths=knowledge_desk" \
  -d '{"fields":{"knowledge_desk":{"mapValue":{"fields":{"installed":{"booleanValue":false}}}}}}' >/dev/null || true

if [[ "$PURGE" -eq 1 ]]; then
  gcloud artifacts repositories delete knowledge-desk --location="$REGION" --project="$PROJECT" --quiet >/dev/null 2>&1 || true
  gcloud firestore databases delete --database="knowledge-desk" --project="$PROJECT" --quiet >/dev/null 2>&1 || true
fi

echo "Uninstalled Knowledge Desk services from ${PROJECT}."
