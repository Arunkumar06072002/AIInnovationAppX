# AI Day Wallet

A shared journal for Inita and Arun: every call, the amount invested, and the profit or loss.
Works as a website and as an installable app.

## Start

```powershell
npm install
npm start
```

Open http://localhost:4500 and enter the PIN. Settings live in `.env` (see `.env.example`).

## How money is counted

- **Existing money**: the call reuses money you already put in, so your own money does not go up.
- **Existing money + new money**: investing 40,000 when 20,000 is already in counts 20,000 as new.
- **Invested** adds up every call. **Own money put in** counts only new money.

## PIN

`DEFAULT_PIN` works until the first reset. "Forgot or reset PIN" emails a link to the owner;
opening it is the approval, and lets you choose a new PIN. The link works once, for 30 minutes.
The hosted site sends it through EmailJS with the notification template of the portfolio's contact form.
`email-templates/emailjs-notification.html` is a version with its own design for PIN resets; to use it,
paste it into that template, with the subject
`{{title}}{{^title}}New portfolio message from {{from_name}}{{/title}}` and the sender name
`{{sender}}{{^sender}}Portfolio{{/sender}}`. The app already sends the values for both versions. The
EmailJS account must be set to Hybrid (Account > Security), and Render needs its private key in
`EMAILJS_PRIVATE_KEY`. Without the key, if sending fails, or on a local copy, the link is printed in the server log (the Logs page on Render).
Changing the PIN signs every device out.

## Use it on phones

- **Same Wi-Fi**: set `HOST=0.0.0.0` in `.env`, restart, and open the "Same Wi-Fi" address it prints.
  This computer must stay on.
- **Anywhere**: host it with `render.yaml` and a free MongoDB Atlas database. Render's free plan
  blocks normal email (SMTP), which is why the app sends through EmailJS's web API.

To install it as an app, use the browser's "Install app" or "Add to Home screen". Phones only offer
a full install over https, which hosting gives you; on Wi-Fi you get a home screen shortcut.

## When the server is asleep

Render's free plan stops the server after a quiet spell. The app still opens from the copy saved on
the device and shows a **Start server** button, then opens by itself once the server is up. The first
visit on a new device has no saved copy, so Render shows its own loading page instead. A suspended or
failed service can only be fixed in the Render dashboard.

## Activity log

**Log** shows the latest 200 entries added, changed or deleted. Everyone shares one PIN, so it shows
whose entry it was, not who made the change.

## Android app

`android/build.sh` makes `AI-Day-Wallet.apk`, a small app that opens the live site. It needs the Android
SDK and a JDK. Website updates show up in the app without reinstalling it. The signing key lives in
`android/keys/`, which is not in git: keep it, because updates to the app must be signed with the same key.

## Data

Saved in `data/` on this computer, or in MongoDB when `MONGODB_URI` is set. To back up, copy `data/`.

`npm audit` reports issues in packages used by `exceljs` for reading and unzipping files.
This app only writes Excel files and never opens uploaded ones.
