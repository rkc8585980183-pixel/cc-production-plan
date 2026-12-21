# Bakery PO Automation (Next.js + Supabase + Vercel)

## 1. Supabase Setup
1. Create a new Supabase project.
2. Open **SQL Editor** and run `supabase/schema.sql`.
3. Create your Admin user under **Authentication → Users**.
4. Promote that user to admin via SQL Editor:
   ```sql
   update public.profiles set role = 'admin' where email = 'YOUR_EMAIL';
   ```

## 2. Local / Vercel Env Vars
Copy `.env.example` to `.env.local` (and add the same keys in Vercel Project Settings):
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`

## 3. GitHub & Vercel Deploy
```bash
git init
git add .
git commit -m "Initial Bakery PO Automation app"
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```
Then import the repo in Vercel and click **Deploy**.
