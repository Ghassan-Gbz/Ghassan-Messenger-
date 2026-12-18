# GBZ Chat — Final Checklist (≈5 minutes)

1. **Copy Owner UID (once):** Firebase Console → Authentication → Users → copy the *User UID* of your owner account.
   (Register that account in the app first with your real email, then verify the email.)
2. **Verify the owner email:** open the verification mail (Settings → Account → "Not verified…" resends it), or use the "Resend Verification Email" helper on the hidden gate.
3. **Paste rules:** Firebase Console → Firestore Database → Rules → paste `firestore.rules`, replace **only** `REPLACE_WITH_OWNER_UID` and `REPLACE_WITH_OWNER_EMAIL`, then **Publish**.
4. **Indexes:** Firestore → Indexes → create from `firestore.indexes.json` (or `firebase deploy --only firestore:indexes`). Two composite indexes + one collection-group field override. Wait until they show "Enabled".
5. **Auth:** Authentication → Sign-in method → Email/Password **enabled** (default). Google stays hidden until you flip the switch in the Owner Console.
   If you ever enable Google: turn it on in the Console and add your GitHub Pages domain (`<user>.github.io`) under Authentication → Settings → Authorized domains.
6. **Deploy:**
   - **GitHub Pages:** push all files to a repo (any subfolder is fine — all paths are relative) → Settings → Pages → deploy from branch.
   - **Capacitor/WebView:** copy the files into the `www` folder (`webDir`), `npx cap add android && npx cap sync`. No build step.
7. **Open the hidden Owner Console:** Settings → About → tap the *Version* or *Developer* line 7× within 3 s, or visit `…/index.html#/__gbz_vault__`. Sign in with the verified owner account.

## File tree
```
index.html          styles.css          manifest.json      sw.js
firebase-config.js  fb.js               utils.js           emoji.js
app.js              chat.js             social.js          owner.js
firestore.rules     firestore.indexes.json                 SETUP.md
```

## Quota notes (Spark)
- Messages: latest 30 per open thread + "Load older" cursor; only the open thread, the chat list and `/app_config/main` are live listeners (plus the open contact's profile doc for presence).
- Presence heartbeat: every 60 s while the tab is visible (and on visibility change). Choosing "Nobody" for Last seen stops heartbeats.
- Security rules use a few `get()` lookups per write (membership, ban flag); those count as reads.
- Images are compressed on-device to ≤ 35 KB; rules reject anything over 50,000 characters or not WebP/JPEG data URLs.
