# Deploying Kido Payments to Cloud Run (staging)

This puts a **staging** copy of Kido Payments on Google Cloud Run, so the user teams can test it.
It uses its own database and file bucket, and books only into the **Zoho test organisation**,
so nothing your teams do in testing touches real data.

You run every command in **Cloud Shell**, a terminal in your browser with Google Cloud's tools
already installed. You don't need to install anything on your laptop. Plan about 1½–2 hours for
the first deploy; later updates take about 10 minutes.

> Commands in this guide are for Cloud Shell (Linux). Copy them one block at a time.
> Anything in `<angle brackets>` is a value you fill in.

---

## What you need before you start

| You need | Where it comes from |
|---|---|
| A Google Cloud project with billing turned on | console.cloud.google.com → project picker. Note the **project ID** (e.g. `kido-payments`). |
| Owner or Editor access to that project | Your Google Workspace admin, if it isn't you |
| MongoDB Atlas access | cloud.mongodb.com (the same cluster you use now) |
| The Google sign-in OAuth client you use locally | Google Cloud Console → APIs & Services → Credentials |
| Your local `.env.local` values | Open `.env.local` on your laptop. You'll copy secrets from it **straight into Cloud Shell prompts**, never into chat or email. |
| Read access to the GitHub repo KidoSchools/KidoPayments | GitHub. You'll make a short-lived access token in step 7. |

---

## Step 1: Open Cloud Shell and choose the project

1. Go to <https://console.cloud.google.com>, pick your project, and click the **Activate Cloud Shell** button (`>_`) at the top right.
2. Set these once per Cloud Shell session:

```bash
export PROJECT_ID=<your-project-id>
export REGION=asia-south1            # Mumbai
export SERVICE=kido-payments-staging
export BUCKET=${PROJECT_ID}-kido-payments-staging-files
export SA=kido-payments-staging@${PROJECT_ID}.iam.gserviceaccount.com
gcloud config set project $PROJECT_ID
gcloud config set run/region $REGION
```

> If Cloud Shell restarts (it times out after a while), run this block again before carrying on.

## Step 2: Turn on the Google Cloud services the app uses

```bash
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  secretmanager.googleapis.com storage.googleapis.com iam.googleapis.com
```

This takes a minute or two.

## Step 3: Create the app's own service account

Cloud Run runs the app as this account. It gets access only to what it needs.

```bash
gcloud iam service-accounts create kido-payments-staging --display-name="Kido Payments (staging)"
gcloud projects add-iam-policy-binding $PROJECT_ID \
  --member=serviceAccount:$SA --role=roles/secretmanager.secretAccessor
```

## Step 4: Create the bucket for uploaded bills and approvals

Bills, approval emails and POs are kept here. The bucket is private; only the app can read it.

```bash
gcloud storage buckets create gs://$BUCKET --location=$REGION \
  --uniform-bucket-level-access --public-access-prevention
gcloud storage buckets add-iam-policy-binding gs://$BUCKET \
  --member=serviceAccount:$SA --role=roles/storage.objectAdmin
```

## Step 5: Set up the staging database in Atlas

Staging uses a **separate database** (`kidopayments-staging`) on the same cluster, with its own
database user that can't touch the real one.

1. In Atlas, open **Database Access → Add New Database User**:
   - Authentication: **Password**. Username: `kp-staging`. Click **Autogenerate Secure Password** and copy it somewhere safe for the next few minutes.
   - **Database User Privileges → Specific Privileges**: add `readWrite` on database `kidopayments-staging`.
   - Click **Add User**.
2. Open **Network Access**. Cloud Run doesn't have a fixed internet address, so for staging:
   - Click **Add IP Address → Allow Access from Anywhere** (`0.0.0.0/0`), with the comment "Cloud Run staging".
   - This is acceptable for staging because the database user's long password and its staging-only access protect it. For production, see "Before going live" at the end.
3. Your staging connection string is your current one with the new user and database:

   `mongodb+srv://kp-staging:<password>@cluster0.h1w42zd.mongodb.net/kidopayments-staging?retryWrites=true&w=majority&appName=Cluster0`

## Step 6: Store the secrets in Secret Manager

Secrets never go into the code or the container; Cloud Run reads them from Secret Manager.

Paste this helper into Cloud Shell first. It **asks for the value without showing it** and keeps
it out of the command history:

```bash
put_secret() {
  read -rsp "Value for $1 (hidden, press Enter when done): " VAL; echo
  printf '%s' "$VAL" | gcloud secrets create "$1" --data-file=- --replication-policy=automatic 2>/dev/null \
    || printf '%s' "$VAL" | gcloud secrets versions add "$1" --data-file=-
  unset VAL
}
```

Then create each secret. When asked, paste the value (from `.env.local` unless noted):

```bash
put_secret kp-staging-mongodb-uri        # the staging connection string from step 5
put_secret kp-staging-google-client-secret
put_secret kp-staging-gemini-api-key
put_secret kp-staging-zoho-client-id
put_secret kp-staging-zoho-client-secret
put_secret kp-staging-zoho-refresh-token
put_secret kp-staging-bank-kido-account   # BANK_KIDO_ACCOUNT from .env.local
put_secret kp-staging-bank-amelio-account # BANK_AMELIO_ACCOUNT from .env.local
```

Make a **new** session secret for staging (don't reuse your laptop's):

```bash
openssl rand -base64 48 | tr -d '\n' | gcloud secrets create kp-staging-session-secret --data-file=-
```

If staging should send emails (see "What I need from you"), also:

```bash
put_secret kp-staging-smtp-pass
```

## Step 7: Get the code into Cloud Shell

The repo is private, so GitHub needs a token:

1. On GitHub: **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
   - Repository access: **Only select repositories → KidoSchools/KidoPayments**.
   - Permissions: **Contents: Read-only**. Expiry: 7 days.
2. In Cloud Shell:

```bash
git clone https://github.com/KidoSchools/KidoPayments.git
cd KidoPayments
```

When it asks for a username, type your GitHub username; for the password, paste the token.

## Step 8: Write the staging settings file

These are the settings that aren't secret. Create the file in Cloud Shell. It stays there and is
never committed:

```bash
cat > ~/kp-staging.env.yaml <<EOF
APP_URL: "https://placeholder.example"
MONGODB_DB: "kidopayments-staging"
ALLOWED_EMAIL_DOMAIN: "kidoschools.in"
BOOTSTRAP_ADMIN_EMAILS: "<your-email>@kidoschools.in"
ALLOW_FIRST_ADMIN_SELF_APPROVAL: "true"   # testing only: lets you approve your own bills; never set in production
SESSION_HOURS: "12"
GOOGLE_CLIENT_ID: "<from .env.local>"
GEMINI_MODEL: "gemini-3.5-flash"
STORAGE_DRIVER: "gcs"
GCS_BUCKET: "${BUCKET}"
MAX_UPLOAD_MB: "10"
MAIL_FROM: "Kido Payments <finance.india@kidoschools.in>"
SMTP_HOST: ""
SMTP_PORT: "587"
SMTP_USER: ""
ZOHO_ACCOUNTS_URL: "https://accounts.zoho.in"
ZOHO_API_BASE: "https://www.zohoapis.in/books/v3"
ZOHO_KIDO_ORG_ID: "<test organisation ID>"
ZOHO_AMELIO_ORG_ID: "<test organisation ID>"
BANK_IFSC_PREFIX: "UTIB"
EOF
nano ~/kp-staging.env.yaml   # fill in the <...> values; Ctrl+O, Enter, Ctrl+X to save and exit
```

- Leave `SMTP_HOST` empty to keep emails off. They're then only recorded in the app's outbox.
- `APP_URL` gets its real value in step 10.

## Step 9: Build and deploy

From the `KidoPayments` folder in Cloud Shell:

```bash
gcloud run deploy $SERVICE --source . \
  --service-account=$SA \
  --env-vars-file=$HOME/kp-staging.env.yaml \
  --set-secrets=MONGODB_URI=kp-staging-mongodb-uri:latest,SESSION_SECRET=kp-staging-session-secret:latest,GOOGLE_CLIENT_SECRET=kp-staging-google-client-secret:latest,GEMINI_API_KEY=kp-staging-gemini-api-key:latest,ZOHO_CLIENT_ID=kp-staging-zoho-client-id:latest,ZOHO_CLIENT_SECRET=kp-staging-zoho-client-secret:latest,ZOHO_REFRESH_TOKEN=kp-staging-zoho-refresh-token:latest,BANK_KIDO_ACCOUNT=kp-staging-bank-kido-account:latest,BANK_AMELIO_ACCOUNT=kp-staging-bank-amelio-account:latest \
  --allow-unauthenticated \
  --port=8080 --memory=1Gi --cpu=1 \
  --min-instances=0 --max-instances=3 \
  --timeout=600
```

- The first time, it asks to create an Artifact Registry repository: answer **Y**.
- The build runs in Google Cloud and takes 5–10 minutes. The last line shows the **Service URL**, something like `https://kido-payments-staging-123456789.asia-south1.run.app`.
- `--allow-unauthenticated` lets the page open in a browser. The app still requires Google sign-in with a `kidoschools.in` account, and an admin must approve each person.
- `--timeout=600` gives slow jobs (reading a large bill file, the accuracy check) up to 10 minutes.
- If you added `kp-staging-smtp-pass`, append `,SMTP_PASS=kp-staging-smtp-pass:latest` to `--set-secrets`.

## Step 10: Tell the app its own address

```bash
URL=$(gcloud run services describe $SERVICE --format='value(status.url)')
echo $URL
sed -i "s#^APP_URL:.*#APP_URL: \"$URL\"#" ~/kp-staging.env.yaml   # keeps your file in step
gcloud run services update $SERVICE --update-env-vars=APP_URL=$URL
```

> `--update-env-vars` changes only `APP_URL`; every other setting and secret stays as it is.
> Use the same flag later to change one setting, e.g. `--update-env-vars=SMTP_HOST=smtp-relay.gmail.com`.

## Step 11: Allow Google sign-in on the new address

1. Google Cloud Console (the project that holds your OAuth client) → **APIs & Services → Credentials** → open the **Web application** client you use locally.
2. Under **Authorised JavaScript origins**, add the Service URL (e.g. `https://kido-payments-staging-123456789.asia-south1.run.app`).
3. Under **Authorised redirect URIs**, add the Service URL followed by `/api/auth/callback/google`.
4. Click **Save**. It can take a few minutes to start working.
5. Under **OAuth consent screen**, check that **User type** is **Internal**, so only kidoschools.in accounts can sign in.

## Step 12: First sign-in and smoke test

1. Open the Service URL. `<URL>/api/health` should show `{"ok":true}`.
2. Sign in with the email you put in `BOOTSTRAP_ADMIN_EMAILS`. You become the first admin, with every role, and you are your own Level 1 and Level 2 approver, so you can try the whole flow alone. Under **Admin → People**, set your base cost centre.
3. Load the masters into the staging database: **Admin → Cost centres → Import CSV** (`cost-centres v2.csv`), then **Admin → Cost categories → Import CSV**. Or ask me to load them; see "What I need from you".
4. **Admin → Category learning**: choose both Zoho bill files, import, then **Check accuracy**.
5. Try the full flow with your own account:
   - Upload a real bill and check it's read.
   - Submit it, approve it, then add it to a payment run.
   - Download the bank file.

## Step 13: Hand over to the testers

1. Send the Service URL to the testers.
2. Each tester signs in with their kidoschools.in Google account. They then appear under **Admin → People** as waiting for access.
3. Give each one their roles (Requester, Approver L1/L2, Finance) and a base cost centre.

---

## Updating staging after new changes

In Cloud Shell:

```bash
cd ~/KidoPayments && git pull
gcloud run deploy $SERVICE --source . --region=$REGION
```

The second deploy keeps all the settings and secrets from before. To change a secret later, run
`put_secret <name>` again, then redeploy so the app picks up the new version.

## When something goes wrong

- **Logs:** Cloud Console → Cloud Run → `kido-payments-staging` → **Logs**. Or run `gcloud run services logs read $SERVICE --limit=100`.
- **Roll back to the previous version:** Cloud Run → the service → **Revisions** → pick the earlier revision → **Manage traffic** → 100%.
- **The app won't start and the logs say "Invalid configuration":** a setting is missing or wrong. The log line names it.
- **Sign-in fails with `redirect_uri_mismatch`:** the redirect URI in step 11 doesn't exactly match the Service URL + `/api/auth/callback/google`.
- **Database "bad auth":** the password in the `kp-staging-mongodb-uri` secret is wrong. Store it again with `put_secret` and redeploy.

## Cost

At testing volume, staging should cost very little:
- Cloud Run with `--min-instances=0` stops when nobody is using it.
- The bucket, secrets and builds cost cents.
- Gemini is billed on your Gemini key, per bill read.

The trade-off is a first page load of a few seconds after a quiet spell. To avoid it, use
`--min-instances=1`, which keeps one small instance running all the time and costs more.

## Before going live (production, later)

- **Leave out `ALLOW_FIRST_ADMIN_SELF_APPROVAL`** (or set it to "false"), so nobody can approve their own bills.
- A separate service (`kido-payments`), database (`kidopayments`), bucket and secrets. Repeat this guide with "staging" removed from the names.
- **Fixed outgoing IP for Atlas:** set up a Serverless VPC connector + Cloud NAT with a reserved static IP, and allow only that IP in Atlas Network Access instead of `0.0.0.0/0`.
- Real Zoho organisation IDs (Kid-O and Amelio) instead of the test organisation.
- A custom address such as `payments.kidoschools.in` (Cloud Run → **Manage custom domains**). Add it to the OAuth client as in step 11.
- `--min-instances=1`, so the first person each morning doesn't wait.
- Email turned on (SMTP) so approvers get notified.

---

## What I need from you

Decide these before you start. None of them are secrets.

1. **The Google Cloud project ID**, and confirmation that billing is on. Is Mumbai (`asia-south1`) the right region?
2. **The staging address:** the default `…run.app` address, or a custom one such as `payments-staging.kidoschools.in`? A custom address needs a DNS record added by whoever manages kidoschools.in.
3. **Emails in staging:** should testers get real emails (approval requests, sent-back notices)? If yes, which sending method?
   - Google Workspace **SMTP relay** (`smtp-relay.gmail.com`; your Workspace admin allows it), or
   - a sender mailbox with an **app password**. Which mailbox?

   If no, they're only recorded in the app's outbox.
4. **The test organisation in Zoho** for staging (same Zoho credentials as on your laptop), unless you want staging connected to something else.
5. **Testers:** the names, kidoschools.in emails and roles (Requester / Approver L1 / Approver L2 / Finance) and base cost centres. I can add them all at once, so nobody waits for approval one by one.
6. **Masters and past bills in the staging database:** should I load the cost centres, categories and 2,614 past bills for you? If yes:
   - Put the **staging** connection string (step 5) in a new file `.env.staging` in the project folder on your laptop, as one line: `MONGODB_URI=<staging connection string>`.
   - `.env.staging` is already kept out of git. Tell me when it's there; I never need to see the value.

Once you've done steps 1–11, send me the Service URL and I'll check the health page and sign-in page from here.
