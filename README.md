# paraclete-knowledge-desk

Co-hosted organizational Knowledge Curation Hub, 1-click Human Review Cockpit, Source-to-Precedent Contradiction Tracker, and direct **Knowledge Curator** Copilot workspace for [Paraclete](https://github.com/Tachin-ai-Corporation/paraclete).

## Architecture

- **Zero standalone model calls:** `paraclete-knowledge-desk` is a pure deterministic workspace, queue, and REST API (`no Vertex AI or Gemini SDKs`). All intelligence, PII scrubbing, quote grounding, contradiction detection, and conversational Q&A run inside one real Paraclete instance (`--role knowledge-curator`).
- **Dual Cloud Run deployment:**
  - `knowledge-desk`: IAP-protected Next.js human cockpit (`Overview`, `Inbox`, `Reviews`, `Conflicts & Chases`, `Sources`, `Precedents`, `Audit`, plus persistent **Ask Curator** Copilot drawer).
  - `knowledge-desk-worker`: Google-signed OIDC API + 15-minute Cloud Scheduler reconcile target (`roles/run.invoker` granted to `paraclete-agent@`, `knowledge-desk@`, and authorized spoke service accounts).
- **Dual Firestore databases:**
  - `(default)`: Published canon (`company_sources`, `company_precedents`), `intake`, `messages`, `threads`, `work`, and `config/addons`.
  - `knowledge-desk`: Curation state (`kb_submissions`, `kb_reviews`, `kb_contradictions`, `kb_owner_chases`, `kb_audit_events`, `kb_audit_days`, `org_settings`, `users`).

## Install

```bash
./install/install.sh --project your-gcp-project --region us-central1 --allow-spoke-project spoke-gcp-project
```

## Local verification

```bash
npm ci
npm test
npm run build
```
