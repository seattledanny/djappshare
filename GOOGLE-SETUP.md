# Turn on "Continue with Google" (5 steps, about 10 minutes)

**Already done 12/19:** Google Cloud project `dj-appshare`, client "DJ AppShare web", both keys set on the Worker. Google turns on with the round 2 deploy. Keep this file for a re-do (new keys, new domain).

The code is already live-ready. The Google button stays hidden until the two keys below are set.
Only the owner of the site's Google account can make these keys.

## 1. Make a Google Cloud project
Go to https://console.cloud.google.com/ and sign in with the Google account that should own the sign-in.
Top bar: project picker > **New project**. Name it `DJ AppShare`. Press **Create**, then pick it in the top bar.

## 2. Set up the consent screen (what people see when they press the button)
Left menu: **APIs & Services > OAuth consent screen** (Google may call it **Google Auth Platform > Branding**).
- User type: **External**.
- App name: `DJ AppShare`. Support email: your email.
- App domain / home page: `https://www.djappshare.org`. Authorized domain: `djappshare.org`.
- Scopes: only `openid`, `email`, `profile` (the basic ones, no review needed).
- Press **Publish app** (status "In production"), so anyone can sign in, not just test users.
  Don't upload a logo: a logo makes Google review the app first.

## 3. Make the OAuth client
Left menu: **APIs & Services > Credentials > Create credentials > OAuth client ID**.
- Application type: **Web application**. Name: `DJ AppShare web`.
- **Authorized redirect URIs**, add exactly these two (no trailing slash):
  - `https://www.djappshare.org/api/auth/google/callback/` (with the slash at the end)
  - `http://localhost:8787/api/auth/google/callback/` (only for local testing; you can leave it out)
- Authorized JavaScript origins: leave empty (not needed).
- Press **Create**. Google shows a **Client ID** (ends in `.apps.googleusercontent.com`) and a **Client secret**. Keep that window open.

## 4. Put the two keys on the site (as secrets, never in a file)
On the Mac mini, in Terminal:

```
cd ~/app-sharing
npx wrangler secret put GOOGLE_CLIENT_ID --cwd ~/app-sharing
npx wrangler secret put GOOGLE_CLIENT_SECRET --cwd ~/app-sharing
```

Each one asks you to paste the value. Paste, press Return. Setting a secret updates the live site by itself; no deploy needed.

## 5. Check it
- Open https://www.djappshare.org/api/me : it should say `"google":true`.
- Open the site, press **Sign in**: "Continue with Google" is at the top. Try it with your own Google account.
- If something is wrong, take it back off: `npx wrangler secret delete GOOGLE_CLIENT_ID --cwd ~/app-sharing` (the button hides again).

## What the site does with Google
- Asks only for your name, email and photo (`openid email profile`). Never your password, contacts or anything else.
- Only works if Google has verified the email.
- Same verified email as an existing DJ AppShare account (email or GitHub sign-up) = the same account, not a second one.
- Your Google photo is used as your picture until you upload your own.
