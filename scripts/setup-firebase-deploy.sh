#!/usr/bin/env bash
# One-time setup: lets GitHub Actions publish database.rules.json to the Firebase
# Realtime Database WITHOUT any password or key file ("keyless", Workload Identity Federation).
#
# Run it ONCE, as the Google Cloud project owner, in Cloud Shell (https://shell.cloud.google.com):
#
#   curl -fsSL https://raw.githubusercontent.com/katelynhallinan2003-cell/VTT/main/scripts/setup-firebase-deploy.sh | bash
#
# It is safe to run again: every step checks whether it already exists.
#
# What it creates in project vttproject-6df2f:
#   - a custom role with ONE permission: firebasedatabase.instances.update
#   - a service account "github-rules-deployer" that has only that role
#   - a Workload Identity pool + GitHub provider that only accepts tokens from
#     katelynhallinan2003-cell/VTT on refs/heads/main (matched by name AND by GitHub's numeric ids)
#   - permission for exactly that repository to act as the service account
#
# At the end it prints the two identifiers the workflow needs. They are not secrets.

set -euo pipefail

PROJECT_ID="vttproject-6df2f"
GITHUB_REPO="katelynhallinan2003-cell/VTT"
GITHUB_REPO_ID="1466214403"      # numeric ids stop a renamed or re-created repo taking over the name
GITHUB_OWNER_ID="261866080"
BRANCH_REF="refs/heads/main"

ROLE_ID="githubRulesDeployer"
SA_NAME="github-rules-deployer"
SA_EMAIL="${SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
POOL_ID="vtt-github"
PROVIDER_ID="vtt-github-main"

echo "==> Project ${PROJECT_ID}"
gcloud config set project "${PROJECT_ID}" >/dev/null
PROJECT_NUMBER="$(gcloud projects describe "${PROJECT_ID}" --format='value(projectNumber)')"

echo "==> Turning on the APIs the sign-in needs"
gcloud services enable \
  iam.googleapis.com \
  iamcredentials.googleapis.com \
  sts.googleapis.com \
  cloudresourcemanager.googleapis.com

echo "==> Custom role ${ROLE_ID} (firebasedatabase.instances.update only)"
if ! gcloud iam roles describe "${ROLE_ID}" --project="${PROJECT_ID}" >/dev/null 2>&1; then
  gcloud iam roles create "${ROLE_ID}" --project="${PROJECT_ID}" \
    --title="GitHub rules deployer" \
    --description="Publish Realtime Database rules from GitHub Actions" \
    --permissions="firebasedatabase.instances.update" \
    --stage=GA
fi

echo "==> Service account ${SA_EMAIL}"
if ! gcloud iam service-accounts describe "${SA_EMAIL}" >/dev/null 2>&1; then
  gcloud iam service-accounts create "${SA_NAME}" \
    --display-name="GitHub rules deployer" \
    --description="Publishes database.rules.json from GitHub Actions. No keys."
  sleep 10   # a new service account takes a moment to be visible to IAM
fi

echo "==> Give the service account that one role"
gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
  --member="serviceAccount:${SA_EMAIL}" \
  --role="projects/${PROJECT_ID}/roles/${ROLE_ID}" \
  --condition=None >/dev/null

echo "==> Workload Identity pool ${POOL_ID}"
if ! gcloud iam workload-identity-pools describe "${POOL_ID}" --location=global >/dev/null 2>&1; then
  gcloud iam workload-identity-pools create "${POOL_ID}" --location=global \
    --display-name="VTT GitHub"
fi

echo "==> GitHub provider ${PROVIDER_ID} (main branch of ${GITHUB_REPO} only)"
CONDITION="assertion.repository == '${GITHUB_REPO}' && assertion.repository_id == '${GITHUB_REPO_ID}' && assertion.repository_owner_id == '${GITHUB_OWNER_ID}' && assertion.ref == '${BRANCH_REF}'"
MAPPING="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref"
if gcloud iam workload-identity-pools providers describe "${PROVIDER_ID}" \
     --workload-identity-pool="${POOL_ID}" --location=global >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers update-oidc "${PROVIDER_ID}" \
    --workload-identity-pool="${POOL_ID}" --location=global \
    --attribute-mapping="${MAPPING}" \
    --attribute-condition="${CONDITION}"
else
  gcloud iam workload-identity-pools providers create-oidc "${PROVIDER_ID}" \
    --workload-identity-pool="${POOL_ID}" --location=global \
    --display-name="GitHub Actions (main)" \
    --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="${MAPPING}" \
    --attribute-condition="${CONDITION}"
fi

echo "==> Let that repository (and nothing else) act as the service account"
gcloud iam service-accounts add-iam-policy-binding "${SA_EMAIL}" \
  --role="roles/iam.workloadIdentityUser" \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL_ID}/attribute.repository/${GITHUB_REPO}" \
  >/dev/null

PROVIDER_NAME="$(gcloud iam workload-identity-pools providers describe "${PROVIDER_ID}" \
  --workload-identity-pool="${POOL_ID}" --location=global --format='value(name)')"

cat <<EOF

=====================================================================
Done. No password or key was created. Send these two lines back:

Service account email:
  ${SA_EMAIL}

Workload Identity Provider:
  ${PROVIDER_NAME}
=====================================================================
EOF
