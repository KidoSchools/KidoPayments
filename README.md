# Kido Payments

Upload, approve and pay vendor bills at Kido.

- **Requesters** upload a bill. Gemini reads it, and the requester checks the details, picks the cost centre(s) and category, and submits.
- **Approvers** approve, send back or reject at Level 1. Level 2 is added when the approval rules require it.
- **Finance** checks TDS, downloads the bank upload file for each payment run, then records the UTRs.
- **Admins** manage people, roles, cost centres and categories, vendors, the approval rules and the payment-run schedule.

Stack: Next.js 16 (App Router, with API routes in the same app), MongoDB (Atlas) through Mongoose, Google sign-in, Gemini for reading bills, and Google Cloud Storage for files. It is deployed to Cloud Run.

## Secrets

**Never commit secrets.** All configuration comes from environment variables:

- Locally, values go in `.env.local`, which git ignores.
- On Cloud Run, values are set as environment variables, with secrets held in Secret Manager.

`.env.example` lists every variable and is the only env file in git.

## Run it locally

You need Node 22 or later.

```powershell
npm install
Copy-Item .env.example .env.local   # then fill in the values
npm run dev                          # http://localhost:3000
```

Minimum values in `.env.local`:

| Variable | What |
| --- | --- |
| `MONGODB_URI`, `MONGODB_DB` | Atlas connection string and database name |
| `SESSION_SECRET` | 32+ random characters: `node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"` |
| `BOOTSTRAP_ADMIN_EMAILS` | Google emails that become admins the first time they sign in |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth client (see below) |

Optional values:

- `GEMINI_API_KEY`, or Vertex AI settings: bill reading. Without them, requesters type the details themselves.
- `SMTP_*`: emails. Without SMTP, emails are only logged to the outbox collection.
- `GCS_BUCKET`: file storage on Cloud Run.

> On Windows with Smart App Control on, Next's native compiler is blocked. `scripts/next.mjs` switches to the WebAssembly compiler automatically, so `npm run dev` and `npm run build` work without changing any security settings.

### Try every role without Google (sandbox)

The sandbox runs on a throwaway in-memory database and never touches Atlas:

```powershell
npm run sandbox       # terminal 1: starts the sandbox database and prints sign-in lines
```

```powershell
npm run dev:sandbox   # terminal 2: the app on http://localhost:3100, using the sandbox
```

1. Open http://localhost:3100.
2. Paste one of the printed `document.cookie = …` lines into the browser console (F12) and reload.
3. You are now signed in as that person: admin, Level 1 or Level 2 approver, finance, or requester.

Stopping the sandbox deletes its data.

## Google sign-in setup

1. In Google Cloud Console, go to **APIs & Services → Credentials → Create credentials → OAuth client ID → Web application**.
2. Add the **Authorised redirect URIs**:
   - `http://localhost:3000/api/auth/callback/google` (local)
   - `https://<your-cloud-run-url>/api/auth/callback/google`
   - `https://payments.kidoschools.in/api/auth/callback/google` (custom domain)
3. On the OAuth consent screen, choose **Internal** so that only `@kidoschools.in` accounts can sign in.
4. Put the client ID and secret in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

### How sign-in works

- Only verified `@kidoschools.in` accounts get in.
- Anyone else from Kido who signs in shows up under **Admin → People** as waiting for access, until an admin gives them a role.
- Emails in `BOOTSTRAP_ADMIN_EMAILS` become admins the first time they sign in.

## Tests

```powershell
npm test            # unit, API and component tests (in-memory MongoDB)
npm run typecheck
npm run lint
```

## Deploy to Cloud Run

```powershell
gcloud builds submit --tag asia-south1-docker.pkg.dev/<project>/kido/kido-payments
```

```powershell
gcloud run deploy kido-payments --image asia-south1-docker.pkg.dev/<project>/kido/kido-payments --region asia-south1 --allow-unauthenticated --set-env-vars "APP_URL=https://payments.kidoschools.in,MONGODB_DB=kidopayments,STORAGE_DRIVER=gcs,GCS_BUCKET=<bucket>,ALLOWED_EMAIL_DOMAIN=kidoschools.in,GOOGLE_GENAI_USE_VERTEXAI=true,GOOGLE_CLOUD_PROJECT=<project>,GOOGLE_CLOUD_LOCATION=asia-south1,GOOGLE_CLIENT_ID=<id>,BOOTSTRAP_ADMIN_EMAILS=<email>,SMTP_HOST=<host>,SMTP_USER=<user>" --set-secrets "MONGODB_URI=mongodb-uri:latest,SESSION_SECRET=session-secret:latest,GOOGLE_CLIENT_SECRET=google-client-secret:latest,SMTP_PASS=smtp-pass:latest"
```

Grant the Cloud Run service account:

- **Storage Object Admin** on the bucket.
- **Vertex AI User**, if you use Vertex for bill reading.
- **Secret Manager Secret Accessor**.

In Atlas, allow Cloud Run's egress. The simplest options are a Serverless VPC connector with a static IP added to the Atlas IP access list, or Atlas private endpoints.

### Custom domain

1. Map `payments.kidoschools.in` to the service with `gcloud beta run domain-mappings create`, or put a load balancer in front.
2. Add the DNS records it shows.
3. Set `APP_URL` to `https://payments.kidoschools.in` and add the matching redirect URI to the OAuth client.

`APP_URL` is used for:

- sign-in redirects,
- secure cookies,
- CORS (only the app's own origin, plus `ALLOWED_ORIGINS`, may call the API).

## Bank upload file

**Payment Run → Download bank file** currently writes a generic CSV with these columns:

- Payment Date
- Beneficiary Name
- Account Number
- IFSC
- Amount
- Reference (the bill number)
- Invoice No
- Beneficiary Email

It will be switched to the bank's own template once that is placed in `docs/bank-template/` (use dummy account numbers in the sample). The bank's confirmation file is matched back to bills by the bill number in its reference column.

## Not yet included

- Zoho Books sync (planned).
