# Agent Guidelines for eBay Management

## Commit Subjects

- This rule applies to every agent and every commit, including documentation and cleanup.
- Write each subject in sentence case, with 5–10 words and fewer than 60 characters.
- Lead with a concrete action and name the actual change or outcome.
- Give it a light, witty turn like the examples below; keep the meaning clear and never force a joke.
- Use a fresh phrase for each commit. Avoid generic subjects, conventional prefixes, ticket-only titles, and recycled wording.
- Before committing, count the words and check the character limit.
- CI checks every pushed commit and pull request for word count, character limit, sentence case, forbidden prefixes, and unique subjects. Agents must still keep the wording specific and lightly witty.

Good examples:

- `Keep stale branch builds off the runway`
- `Let inbound cartons find the right dock`
- `Give inventory moves a cleaner audit trail`
- `Let verified images take the final mile`
- `Give empty states one clear voice`

## Versioning for Shipped Updates

- Every shipped application update must increment the semantic version in `package.json` and add a dated entry for that version in `docs/CHANGELOG.md`.
- Use patch versions for fixes and UI changes, minor versions for backward-compatible features, and major versions for breaking changes.
- KVM4 Docker image tags must include the matching app version. The Settings page reads the displayed version from `package.json`; verify it after deployment.

## Strict UI Guidelines: No AI Helper / Placeholder / Testing Copy

All agents working on this codebase MUST strictly follow these rules:

### 1. No Subtitles Under Page Headings
- Do NOT add generic AI-generated subtitles, summary captions, or descriptive helper text under `<h1>`, `<h2>`, or page headers.
- **FORBIDDEN EXAMPLES**:
  - `Real-time returns, receiving, inspection, inventory, and shipping flow`
  - `Returns, receiving, inspection, inventory, and shipping`
  - `Returns and warehouse operations`
  - Any similar generic descriptive phrases underneath headers.
- Page headings must remain clean, direct, and uncluttered (e.g., just `<h1>Operations overview</h1>` or `<h1>RMA management</h1>`).

### 2. No Filler Description Text on Metric / KPI Cards
- Do NOT add filler subtitles, descriptions, or explanatory notes underneath KPI numbers or metric cards.
- **FORBIDDEN EXAMPLES**:
  - `Across all eBay accounts`
  - `Awaiting physical inspection`
  - `Requires supervisor or scrap sign-off` / `Requires supervisor sign-off`
  - `Ready for allocation`
  - `Returns and shipping activity`
  - `Returns created`
  - `Orders departed`
- Metric cards should display only their title and tabular value (plus optional badge or icon). Do not inject explanatory caption strings.

### 3. No Duplicate Messaging in Empty States
- Do NOT stack redundant headings and subheadings in empty states or tables (e.g., displaying "No eBay accounts to show" followed immediately by "No eBay accounts have been added yet.").
- Use a single, concise statement for empty states (e.g., `<p>No eBay accounts added.</p>` or `<p>No eBay accounts match your search.</p>`).
- Never duplicate the title and description with slight phrasing variations.

### 4. Professional Warehouse Management Tone
- Keep UI text concise, functional, and uncluttered.
- Never add decorative AI boilerplate, mock helper copy, or prototype commentary.
- Display actual operational data and purposeful actions only.
