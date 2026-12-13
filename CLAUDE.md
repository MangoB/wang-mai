# wang-mai — notes for Claude / agents

Read `docs/development.md` first: file layout, local emulator setup, tests. Scope: `docs/requirements.md`; status: `docs/roadmap.md`.

## How the owner wants work done (every time, without being reminded)
- Review the plan first and assume the owner's ideas may have blind spots. Research the web for current facts, recommendations and fresh approaches.
- Score each source by credibility (tiers in `docs/research/2026-12-review.md`) and weight emphasis accordingly.
- Use the relevant skills; for big reviews, use a small team of agents (e.g. UX research, UI audit, tech review).
- Look for strong design examples so the result follows principles without being generic or dull. Visual hierarchy rules: `docs/design-system.md`.
- Order: settle the flow → canvas (Design artifact "ว่างไหม") → code. Once a review passes, start the next phase.

## Git
- `main` holds finished, tested work only. Work on a branch; merge into `main` as one clean commit per feature.
- Drafts, mockups and experiments stay off `main`.
- `npm test` (rules) and `npm run test:e2e` (browser) must pass before merging; CI runs both on every push.
- Commit messages describe what the change delivers, not the back-and-forth.

## Code
- UI copy is Thai. Keep it plain and short.
- No build step: Vue 3 + Firebase loaded via import map in `index.html`. Components are JS objects with `template` strings in `src/components/`. No `.vue` files or npm deps unless the project moves to Vite.
- The app lives in `index.html` + `src/` at the site root. v1 `people`/`places` stay read-only until deleted (see `docs/decisions/0001`).
- UI words follow `docs/glossary.md` (a gang is `rooms` in code).
- All Firebase access lives in `src/store.js`. Components call store functions only.
- Changing stored fields means updating the `store.js`, `firestore.rules` (+ a test in `tests/rules.test.mjs`) and `docs/data-model.md` together. Rules are published separately (console or `firebase deploy --only firestore:rules`); tell the user when they need republishing.
- `src/lib/*` is dependency-free; test changes there with node.
- Style through the CSS tokens in `src/style.css`; keep light and dark working and the layout usable at 400px.
- Deploy: push to `main` → GitHub Actions → https://mangob.github.io/wang-mai/

## Security
- The production API key allows only the production domains. Never add localhost to it, to a reCAPTCHA key or to Auth authorized domains. Develop against the Firebase Emulator.
- Never commit App Check debug tokens, service-account keys or any other secret. Secrets go in GitHub Secrets only.
- Never store user emails in Firestore.
