# preparation/

Pre-assessment scaffolding only. Not part of the product or the submission.

- `hello-world/` — static page used to verify Vercel hosting (separate Vercel project, production URL https://vercel-hello-ebon.vercel.app).
  - Redeploy: `cd preparation/hello-world && vercel deploy --prod`
  - Env vars: `vercel env add NAME production`, then redeploy; `vercel env pull .env.local` for local use.

Delete this whole directory before the timed work starts (or before packaging the submission).
