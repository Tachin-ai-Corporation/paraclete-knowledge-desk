#!/usr/bin/env bash
# install/install.sh — Provision & deploy paraclete-knowledge-desk onto a host Paraclete GCP project.
set -euo pipefail

PROJECT="$(gcloud config get-value project 2>/dev/null | tr -d '\r' || true)"
REGION="us-central1"
ADMIN_EMAIL=""
REPO="Tachin-ai-Corporation/paraclete-knowledge-desk"
REF="main"
AGENT_NAME=""
SPOKE_PROJECTS=()
LINK_SPOKE_PUSH=0
NO_ORG_SPOKES=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --project) PROJECT="$2"; shift 2 ;;
    --region) REGION="$2"; shift 2 ;;
    --admin) ADMIN_EMAIL="$2"; shift 2 ;;
    --agent-name) AGENT_NAME="$2"; shift 2 ;;
    --repo) REPO="$2"; shift 2 ;;
    --ref) REF="$2"; shift 2 ;;
    --allow-spoke-project) SPOKE_PROJECTS+=("$2"); shift 2 ;;
    --link-spoke-push) LINK_SPOKE_PUSH=1; shift ;;
    --no-org-spokes) NO_ORG_SPOKES=1; shift ;;
    *) echo "Unknown flag: $1" >&2; exit 1 ;;
  esac
done

if [[ -z "$PROJECT" ]]; then
  echo "Usage: install.sh --project <gcp-project> [--region <region>] [--admin <email>] [--repo <owner/name>] [--ref <ref>] [--allow-spoke-project <spoke-project>]" >&2
  exit 1
fi

export CLOUDSDK_CORE_DISABLE_PROMPTS=1

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)' | tr -d '\r')"
COMMIT="$(git -C "$ROOT_DIR" rev-parse HEAD 2>/dev/null | tr -d '\r' || echo "$REF")"
if [[ "$REF" != "main" ]]; then
  COMMIT="$REF"
fi

DB_NAME="knowledge-desk"
AR_REPO="knowledge-desk"
IMAGE="${REGION}-docker.pkg.dev/${PROJECT}/${AR_REPO}/app:${COMMIT}"
DESK_SA="knowledge-desk@${PROJECT}.iam.gserviceaccount.com"
AGENT_SA="paraclete-agent@${PROJECT}.iam.gserviceaccount.com"
DWD_SA="paraclete-dwd@${PROJECT}.iam.gserviceaccount.com"
IAP_SA="service-${PROJECT_NUMBER}@gcp-sa-iap.iam.gserviceaccount.com"
UI_SERVICE="knowledge-desk"
WORKER_SERVICE="knowledge-desk-worker"
SCHEDULER_JOB="knowledge-desk-reconcile"
ACTIVE_USER="${ADMIN_EMAIL:-$(gcloud config get-value account 2>/dev/null | tr -d '\r' || true)}"

echo "=== Installing paraclete-knowledge-desk on ${PROJECT} (${REGION}) at ${COMMIT} ==="

# 1. Enable required APIs
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  firestore.googleapis.com iap.googleapis.com iamcredentials.googleapis.com cloudscheduler.googleapis.com \
  cloudresourcemanager.googleapis.com secretmanager.googleapis.com \
  --project "$PROJECT" --quiet

# 2. Named Firestore database (`knowledge-desk`)
if ! gcloud firestore databases describe --database="$DB_NAME" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud firestore databases create --database="$DB_NAME" --location="nam5" --type="firestore-native" --project="$PROJECT" --quiet
fi

# 3. Service account + least-privilege IAM bindings (zero aiplatform.user)
if ! gcloud iam service-accounts describe "$DESK_SA" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud iam service-accounts create knowledge-desk --display-name="Paraclete Knowledge Desk" --project="$PROJECT" --quiet
fi

for role in roles/datastore.user roles/logging.logWriter roles/artifactregistry.writer roles/cloudbuild.builds.editor roles/secretmanager.admin; do
  gcloud projects add-iam-policy-binding "$PROJECT" \
    --member="serviceAccount:${DESK_SA}" --role="$role" --condition=None --quiet >/dev/null
done
gcloud iam service-accounts add-iam-policy-binding "$DWD_SA" \
  --member="serviceAccount:${DESK_SA}" --role="roles/iam.serviceAccountTokenCreator" --project="$PROJECT" --quiet >/dev/null || true
gcloud iam service-accounts add-iam-policy-binding "$DESK_SA" \
  --member="serviceAccount:${DESK_SA}" --role="roles/iam.serviceAccountTokenCreator" --project="$PROJECT" --quiet >/dev/null
gcloud iam service-accounts add-iam-policy-binding "$DESK_SA" \
  --member="serviceAccount:${DESK_SA}" --role="roles/iam.serviceAccountUser" --project="$PROJECT" --quiet >/dev/null
gcloud storage buckets add-iam-policy-binding "gs://${PROJECT}-paraclete" \
  --member="serviceAccount:${DESK_SA}" --role="roles/storage.objectAdmin" --quiet >/dev/null 2>&1 || true

# Best-effort read-only organization browser binding for automatic sibling Paraclete agent discovery
PARENT_INFO="$(gcloud projects describe "$PROJECT" --format='value(parent.type,parent.id)' 2>/dev/null | tr -d '\r' || true)"
PARENT_TYPE="${PARENT_INFO%%$'\t'*}"
PARENT_ID="${PARENT_INFO#*$'\t'}"
if [[ "$PARENT_TYPE" == "organization" && -n "$PARENT_ID" ]]; then
  gcloud organizations add-iam-policy-binding "$PARENT_ID" \
    --member="serviceAccount:${DESK_SA}" --role="roles/browser" --condition=None --quiet >/dev/null 2>&1 || true
fi

if [[ -n "$ACTIVE_USER" && "$ACTIVE_USER" == *@* ]]; then
  gcloud iam service-accounts add-iam-policy-binding "$DESK_SA" \
    --member="user:${ACTIVE_USER}" --role="roles/iam.serviceAccountTokenCreator" --project="$PROJECT" --quiet >/dev/null || true
  gcloud iam service-accounts add-iam-policy-binding "$DWD_SA" \
    --member="user:${ACTIVE_USER}" --role="roles/iam.serviceAccountTokenCreator" --project="$PROJECT" --quiet >/dev/null || true
fi

# 4. Artifact Registry + Cloud Build from pushed public commit using DESK_SA
if ! gcloud artifacts repositories describe "$AR_REPO" --location="$REGION" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud artifacts repositories create "$AR_REPO" --repository-format=docker --location="$REGION" \
    --description="Paraclete Knowledge Desk container images" --project="$PROJECT" --quiet
fi

if ! gcloud artifacts docker images describe "$IMAGE" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud builds submit "https://github.com/${REPO}" \
    --git-source-revision="${COMMIT}" \
    --config="$ROOT_DIR/cloudbuild.json" \
    --substitutions="_IMAGE=${REGION}-docker.pkg.dev/${PROJECT}/${AR_REPO}/app,_COMMIT=${COMMIT}" \
    --service-account="projects/${PROJECT}/serviceAccounts/${DESK_SA}" \
    --region="$REGION" --project="$PROJECT" --quiet
fi

# 5. Discover host Paraclete metadata + build env vars
ACCESS_TOKEN="$(gcloud auth print-access-token | tr -d '\r\n')"
AGENT_METADATA="$(curl -sS -H "Authorization: Bearer ${ACCESS_TOKEN}" "https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/agent/instance" || true)"
ORG_METADATA="$(curl -sS -H "Authorization: Bearer ${ACCESS_TOKEN}" "https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/${DB_NAME}/documents/org_settings/default" || true)"
VM_METADATA_JSON="$(gcloud compute instances list --project="$PROJECT" --filter="name=paraclete" --format="json(metadata.items)" 2>/dev/null || echo '[]')"
DASHBOARD_URL="$(gcloud run services describe paraclete --region="$REGION" --project="$PROJECT" --format='value(status.url)' 2>/dev/null | tr -d '\r' || true)"
if [[ -z "$AGENT_NAME" ]]; then
  AGENT_NAME="$(AGENT_METADATA="$AGENT_METADATA" ORG_METADATA="$ORG_METADATA" VM_METADATA_JSON="$VM_METADATA_JSON" node -e '
    const inst = JSON.parse(process.env.AGENT_METADATA || "{}");
    const org = JSON.parse(process.env.ORG_METADATA || "{}");
    let vmName = "";
    try {
      const vms = JSON.parse(process.env.VM_METADATA_JSON || "[]");
      const items = vms?.[0]?.metadata?.items || [];
      vmName = items.find((i) => i.key === "paraclete-agent-name")?.value || "";
    } catch {}
    const fromInst = inst.fields?.agent_name?.stringValue || "";
    const fromOrg = org.fields?.agentName?.stringValue || "";
    const resolved = fromInst || vmName || (fromOrg && fromOrg !== "Knowledge Curator" ? fromOrg : "") || "Knowledge Curator";
    console.log(resolved.trim());
  ' 2>/dev/null | tr -d '\r' || echo 'Knowledge Curator')"
fi

COMMON_ENV="KNOWLEDGE_DESK_PROJECT=${PROJECT},KNOWLEDGE_DESK_PROJECT_NUMBER=${PROJECT_NUMBER},KNOWLEDGE_DESK_REGION=${REGION},KNOWLEDGE_DESK_DB=${DB_NAME},KNOWLEDGE_DESK_SA=${DESK_SA},PARACLETE_AGENT_SA=${AGENT_SA},KNOWLEDGE_DESK_DWD_SA=${DWD_SA},PARACLETE_BUCKET=${PROJECT}-paraclete,PARACLETE_AGENT_NAME=${AGENT_NAME},PARACLETE_DASHBOARD_URL=${DASHBOARD_URL}"

# 6. Deploy OIDC-authenticated worker service (`knowledge-desk-worker`)
gcloud run deploy "$WORKER_SERVICE" \
  --image="$IMAGE" \
  --region="$REGION" \
  --project="$PROJECT" \
  --service-account="$DESK_SA" \
  --no-allow-unauthenticated \
  --ingress=all \
  --set-env-vars="${COMMON_ENV},KNOWLEDGE_DESK_SERVICE=${WORKER_SERVICE}" \
  --memory=1Gi --cpu=1 --min-instances=0 --max-instances=3 --quiet

WORKER_URL="$(gcloud run services describe "$WORKER_SERVICE" --region="$REGION" --project="$PROJECT" --format='value(status.url)' | tr -d '\r')"

for member in "serviceAccount:${AGENT_SA}" "serviceAccount:${DESK_SA}"; do
  gcloud run services add-iam-policy-binding "$WORKER_SERVICE" --region="$REGION" --project="$PROJECT" \
    --member="$member" --role="roles/run.invoker" --quiet >/dev/null
done
if [[ -n "$ACTIVE_USER" && "$ACTIVE_USER" == *@* ]]; then
  gcloud run services add-iam-policy-binding "$WORKER_SERVICE" --region="$REGION" --project="$PROJECT" \
    --member="user:${ACTIVE_USER}" --role="roles/run.invoker" --quiet >/dev/null || true
fi

# Grant cross-project read-only Hub access strictly on Hub `$PROJECT` (`roles/datastore.viewer` + `roles/browser` + `roles/run.invoker` + `roles/storage.objectViewer`)
DISCOVERED_AGENTS_JSON="$(gcloud projects list --filter="labels.paraclete:*" --format="json(projectId,name,labels)" 2>/dev/null || echo "[]")"
AUTO_SPOKES_RAW="$(PROJECT="$PROJECT" NO_ORG_SPOKES="$NO_ORG_SPOKES" ORG_METADATA="$ORG_METADATA" DISCOVERED_AGENTS_JSON="$DISCOVERED_AGENTS_JSON" node -e '
  const set = new Set();
  try {
    const org = JSON.parse(process.env.ORG_METADATA || "{}");
    for (const v of (org.fields?.allowedSpokeProjects?.arrayValue?.values || [])) {
      const p = String(v?.stringValue || "").trim();
      if (p && p !== process.env.PROJECT) set.add(p);
    }
  } catch {}
  if (process.env.NO_ORG_SPOKES !== "1") {
    try {
      for (const a of (JSON.parse(process.env.DISCOVERED_AGENTS_JSON || "[]") || [])) {
        const p = String(a?.projectId || "").trim();
        if (p && p !== process.env.PROJECT) set.add(p);
      }
    } catch {}
  }
  console.log([...set].join("\n"));
' 2>/dev/null || true)"
while IFS= read -r discovered_spoke; do
  [[ -z "$discovered_spoke" ]] && continue
  SPOKE_PROJECTS+=("$discovered_spoke")
done <<< "$AUTO_SPOKES_RAW"

SPOKE_CSV=""
SEEN_SPOKES=","
for spoke in "${SPOKE_PROJECTS[@]}"; do
  [[ -z "$spoke" ]] && continue
  [[ "$SEEN_SPOKES" == *",$spoke,"* ]] && continue
  SEEN_SPOKES="${SEEN_SPOKES}${spoke},"
  SPOKE_CSV="${SPOKE_CSV:+${SPOKE_CSV},}${spoke}"
  for sa_prefix in paraclete-agent legal-desk support-desk; do
    sa_member="serviceAccount:${sa_prefix}@${spoke}.iam.gserviceaccount.com"
    gcloud projects add-iam-policy-binding "$PROJECT" \
      --member="$sa_member" --role="roles/datastore.viewer" --condition=None --quiet >/dev/null 2>&1 || true
    gcloud projects add-iam-policy-binding "$PROJECT" \
      --member="$sa_member" --role="roles/browser" --condition=None --quiet >/dev/null 2>&1 || true
    gcloud run services add-iam-policy-binding "$WORKER_SERVICE" --region="$REGION" --project="$PROJECT" \
      --member="$sa_member" --role="roles/run.invoker" --quiet >/dev/null 2>&1 || true
    gcloud storage buckets add-iam-policy-binding "gs://${PROJECT}-paraclete" \
      --member="$sa_member" --role="roles/storage.objectViewer" --quiet >/dev/null 2>&1 || true
  done
  if [[ "$LINK_SPOKE_PUSH" -eq 1 ]]; then
    gcloud projects add-iam-policy-binding "$spoke" \
      --member="serviceAccount:${DESK_SA}" --role="roles/datastore.user" --condition=None --quiet >/dev/null 2>&1 || true
  fi
done

# 7. Deploy Direct-IAP human portal (`knowledge-desk`)
gcloud beta services identity create --service=iap.googleapis.com --project="$PROJECT" --quiet >/dev/null 2>&1 || true
if ! gcloud run deploy "$UI_SERVICE" \
  --image="$IMAGE" \
  --region="$REGION" \
  --project="$PROJECT" \
  --service-account="$DESK_SA" \
  --no-allow-unauthenticated \
  --iap \
  --ingress=all \
  --set-env-vars="${COMMON_ENV},KNOWLEDGE_DESK_SERVICE=${UI_SERVICE},KNOWLEDGE_DESK_WORKER_URL=${WORKER_URL}" \
  --memory=1Gi --cpu=1 --min-instances=0 --max-instances=3 --quiet; then
  echo "Note: Retrying Cloud Run UI deploy without --iap"
  gcloud run deploy "$UI_SERVICE" \
    --image="$IMAGE" \
    --region="$REGION" \
    --project="$PROJECT" \
    --service-account="$DESK_SA" \
    --no-allow-unauthenticated \
    --ingress=all \
    --set-env-vars="${COMMON_ENV},KNOWLEDGE_DESK_SERVICE=${UI_SERVICE},KNOWLEDGE_DESK_WORKER_URL=${WORKER_URL}" \
    --memory=1Gi --cpu=1 --min-instances=0 --max-instances=3 --quiet
fi

UI_URL="$(gcloud run services describe "$UI_SERVICE" --region="$REGION" --project="$PROJECT" --format='value(status.url)' | tr -d '\r')"

gcloud run services update "$WORKER_SERVICE" --region="$REGION" --project="$PROJECT" \
  --update-env-vars="KNOWLEDGE_DESK_WORKER_URL=${WORKER_URL},KNOWLEDGE_DESK_URL=${UI_URL}" --quiet >/dev/null
gcloud run services update "$UI_SERVICE" --region="$REGION" --project="$PROJECT" \
  --update-env-vars="KNOWLEDGE_DESK_WORKER_URL=${WORKER_URL},KNOWLEDGE_DESK_URL=${UI_URL}" --quiet >/dev/null

gcloud run services add-iam-policy-binding "$UI_SERVICE" --region="$REGION" --project="$PROJECT" \
  --member="serviceAccount:${IAP_SA}" --role="roles/run.invoker" --quiet >/dev/null || true
gcloud iap web add-iam-policy-binding --resource-type=cloud-run --region="$REGION" --service="$UI_SERVICE" \
  --project="$PROJECT" --member="serviceAccount:${DESK_SA}" --role="roles/iap.admin" --quiet >/dev/null 2>&1 || true

if [[ -n "$ACTIVE_USER" && "$ACTIVE_USER" == *@* ]]; then
  gcloud run services add-iam-policy-binding "$UI_SERVICE" --region="$REGION" --project="$PROJECT" \
    --member="user:${ACTIVE_USER}" --role="roles/run.invoker" --quiet >/dev/null || true
  gcloud iap web add-iam-policy-binding --resource-type=cloud-run --service="$UI_SERVICE" --region="$REGION" \
    --member="user:${ACTIVE_USER}" --role="roles/iap.httpsResourceAccessor" --project="$PROJECT" --quiet >/dev/null 2>&1 || true
fi

# 8. 15-minute Cloud Scheduler reconciliation job
RECONCILE_URI="${WORKER_URL}/api/internal/cron/reconcile"
if gcloud scheduler jobs describe "$SCHEDULER_JOB" --location="$REGION" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud scheduler jobs update http "$SCHEDULER_JOB" --location="$REGION" --project="$PROJECT" \
    --schedule="*/15 * * * *" --uri="$RECONCILE_URI" --http-method=POST \
    --oidc-service-account-email="$DESK_SA" --oidc-token-audience="$WORKER_URL" --quiet
else
  gcloud scheduler jobs create http "$SCHEDULER_JOB" --location="$REGION" --project="$PROJECT" \
    --schedule="*/15 * * * *" --uri="$RECONCILE_URI" --http-method=POST \
    --oidc-service-account-email="$DESK_SA" --oidc-token-audience="$WORKER_URL" --quiet
fi

# 9. Seed Firestore settings, admin user, and register addon in host Paraclete `(default)/config/addons`
DOMAIN_PART="${ACTIVE_USER##*@}"
INTAKE_MAIL="$(curl -sS -H "Authorization: Bearer ${ACCESS_TOKEN}" "https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/config/workspace_account" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')||'{}'); console.log(d.fields?.account?.stringValue || '');" 2>/dev/null | tr -d '\r\n' || true)"
[[ -z "$INTAKE_MAIL" ]] && INTAKE_MAIL="kb@${DOMAIN_PART:-example.com}"

ACCESS_TOKEN="$ACCESS_TOKEN" PROJECT="$PROJECT" INTAKE_MAIL="$INTAKE_MAIL" UI_URL="$UI_URL" WORKER_URL="$WORKER_URL" ACTIVE_USER="$ACTIVE_USER" DOMAIN_PART="$DOMAIN_PART" AGENT_NAME="$AGENT_NAME" DASHBOARD_URL="$DASHBOARD_URL" SPOKE_CSV="$SPOKE_CSV" DISCOVERED_AGENTS_JSON="$DISCOVERED_AGENTS_JSON" node -e '
async function main() {
  const token = process.env.ACCESS_TOKEN;
  const project = process.env.PROJECT;
  const dbUrl = `https://firestore.googleapis.com/v1/projects/${project}/databases/knowledge-desk/documents`;
  const defUrl = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;
  const hdr = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const spokes = String(process.env.SPOKE_CSV || "").split(",").map((s) => s.trim()).filter(Boolean);

  await fetch(`${dbUrl}/org_settings/default`, {
    method: "PATCH",
    headers: hdr,
    body: JSON.stringify({
      fields: {
        inboxAddress: { stringValue: process.env.INTAKE_MAIL },
        agentName: { stringValue: process.env.AGENT_NAME || "Knowledge Curator" },
        agentDashboardUrl: { stringValue: process.env.DASHBOARD_URL || "" },
        accessMode: { stringValue: "domain" },
        defaultUrl: { stringValue: process.env.UI_URL },
        defaultFreshnessDays: { integerValue: "90" },
        wakeCuratorOnIntake: { booleanValue: true },
        allowedSpokeProjects: { arrayValue: { values: spokes.map((s) => ({ stringValue: s })) } },
        allowedDomains: { arrayValue: { values: process.env.DOMAIN_PART ? [{ stringValue: process.env.DOMAIN_PART }] : [] } }
      }
    })
  });

  if (process.env.ACTIVE_USER) {
    const email = process.env.ACTIVE_USER.toLowerCase();
    await fetch(`${dbUrl}/users/${encodeURIComponent(email)}`, {
      method: "PATCH",
      headers: hdr,
      body: JSON.stringify({
        fields: {
          email: { stringValue: email },
          name: { stringValue: email.split("@")[0] },
          role: { stringValue: "admin" },
          status: { stringValue: "active" },
          active: { booleanValue: true }
        }
      })
    });
  }

  const addonRes = await fetch(`${defUrl}/config/addons?updateMask.fieldPaths=knowledge_desk`, {
    method: "PATCH",
    headers: hdr,
    body: JSON.stringify({
      fields: {
        knowledge_desk: {
          mapValue: {
            fields: {
              installed: { booleanValue: true },
              title: { stringValue: "Knowledge Desk" },
              label: { stringValue: "Knowledge Desk" },
              description: { stringValue: "Organizational knowledge curation workspace backed by the Knowledge Curator Paraclete agent" },
              status: { stringValue: "ready" },
              version: { stringValue: "0.2.4" },
              url: { stringValue: process.env.UI_URL },
              default_url: { stringValue: process.env.UI_URL },
              worker_url: { stringValue: process.env.WORKER_URL },
              api_url: { stringValue: process.env.WORKER_URL },
              inbox_email: { stringValue: process.env.INTAKE_MAIL },
              curator_role: { stringValue: "knowledge-curator" },
              hub_project: { stringValue: project },
              custom_domain: { nullValue: null },
              updated_at: { stringValue: new Date().toISOString() }
            }
          }
        }
      }
    })
  });
  if (!addonRes.ok) throw new Error(`config/addons patch failed: ${addonRes.status} ${await addonRes.text()}`);

  const discoveredRaw = process.env.DISCOVERED_AGENTS_JSON || "[]";
  let discovered = [];
  try { discovered = JSON.parse(discoveredRaw); } catch {}
  for (const agent of discovered) {
    const pid = String(agent?.projectId || "").trim();
    if (!pid || pid === project) continue;
    const role = String(agent?.agentRole || agent?.labels?.paraclete || "").trim();
    const roleDefaults = {
      "legal-advisor": { category: "legal", layer: "pulse" },
      "support-specialist": { category: "customer", layer: "pulse" },
      "executive-assistant": { category: "strategy", layer: "pulse" },
      "devops-engineer": { category: "operations", layer: "pulse" },
      "security-engineer": { category: "security", layer: "pulse" },
      "product-manager": { category: "product", layer: "pulse" },
      "finance-analyst": { category: "finance", layer: "pulse" },
    }[role] || { category: "general", layer: "pulse" };
    const safeId = `agent_${pid.replace(/[^A-Za-z0-9_-]/g, "_")}`;
    let agentName = String(agent?.agentName || agent?.name || "").replace(/^paraclete[\s-]+/i, "").trim();
    if (!agentName) agentName = pid;
    let mailbox = String(agent?.mailbox || "").trim().toLowerCase();
    let finalRole = role;
    try {
      const siblingBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(pid)}/databases/(default)/documents`;
      const [instRes, wsRes] = await Promise.all([
        fetch(`${siblingBase}/agent/instance`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null),
        fetch(`${siblingBase}/config/workspace_account`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null),
      ]);
      if (instRes?.ok) {
        const inst = await instRes.json();
        if (inst?.fields?.agent_name?.stringValue) agentName = inst.fields.agent_name.stringValue;
        if (inst?.fields?.role?.stringValue) finalRole = inst.fields.role.stringValue;
      }
      if (wsRes?.ok) {
        const ws = await wsRes.json();
        if (ws?.fields?.account?.stringValue) mailbox = ws.fields.account.stringValue.toLowerCase();
      }
    } catch {}
    await fetch(`${dbUrl}/kb_discovered_agents/${encodeURIComponent(safeId)}`, {
      method: "PATCH",
      headers: hdr,
      body: JSON.stringify({
        fields: {
          id: { stringValue: safeId },
          projectId: { stringValue: pid },
          agentName: { stringValue: agentName },
          agentRole: { stringValue: finalRole },
          mailbox: { stringValue: mailbox },
          mailboxVerified: { booleanValue: Boolean(mailbox) },
          defaultCategory: { stringValue: roleDefaults.category },
          defaultLayer: { stringValue: roleDefaults.layer },
          source: { stringValue: "installer" },
          discoveredAt: { stringValue: new Date().toISOString() },
          updatedAt: { stringValue: new Date().toISOString() },
        }
      })
    }).catch(() => {});
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
'

echo "=== Knowledge Desk Deployed ==="
echo "UI URL:     ${UI_URL}"
echo "Worker URL: ${WORKER_URL}"
echo "Inbox:      ${INTAKE_MAIL}"
