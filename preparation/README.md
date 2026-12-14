# preparation/

Pre-assessment hosting check, kept in the submission on purpose. Not part of the product.

- `hello-world/` — static page used to verify Vercel hosting (separate Vercel project, production URL https://vercel-hello-ebon.vercel.app).
  - Redeploy: `cd preparation/hello-world && vercel deploy --prod`
  - Env vars: `vercel env add NAME production`, then redeploy; `vercel env pull .env.local` for local use.

