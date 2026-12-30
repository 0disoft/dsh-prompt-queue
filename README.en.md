# DSH Prompt Queue

> **1.4.1** · Before upgrading, reconcile pending requests in 0.x, close all 0.x clients and hosts and back up the profile. Unsent work migrates on hold. The old runs.sqlite retains plaintext. Never replay an old queue after cutover.

[English](README.en.md) · [한국어](README.md) · [简体中文](README.zh-Hans.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

A web client plugin for DeepSeek Harness `>=0.3.0-rc.4`.

**Native queue** is the default. It appends a whole list or combination to DSH, even during a run. Up to 100 turns may wait, excluding the current turn. If the batch does not fit, nothing is added. Manage queued messages in the chat. Select **Advanced run** for per-turn dispatch, review points, conditional repeats and PQ recovery.

Advanced runs continue after the previous request completes successfully and the session becomes idle. To continue when you reopen the same session, opt in before starting each run (off by default). Separately, opt in to continue with the window closed for this run only. This is off by default and requires the DSH host to stay running. Uncheck during a run to pause after the current turn. Host restarts clear consent. Review points, manual pauses, other input and uncertain results still require your attention.

**Shared review** is off by default. Before starting an advanced run, allow review and control on other owner screens in the same profile. At a review point, close the first screen and approve the displayed next message from another. Edits refresh the target. Only the first competing approval or stop takes effect. Background execution requires separate consent.

**Schedule in multiple chats** is available under Add to queue in an advanced run. Select at least two active runs you control in one profile. Enable shared review in other windows. Check the shared text and available slots. If any chat changes or exceeds its limit, none are reserved. After confirmation each chat sends and handles reviews independently.

**Grouped dispatch** rotates which ready chat goes first. Message order within a chat is unchanged. Reviews, external input and uncertain outcomes still block automatic submission. Set `PQ_PROFILE_DISPATCH=0` and restart the DSH host to restore independent scheduling.

Use **Compare changes** before saving or importing to check changed turns and review positions in each list and combination. Select a linked prompt to inspect it. Open or refresh **Run summaries** to check transferred turns in the same record. Only verified DSH completions count. Missing history or expired batch links can leave results unverified. Timing covers advanced execution only.

**Check submission** · If a reply is lost, PQ looks up the batch ID without resending. Retry start only wakes DSH. Check chat and queue before closing an uncertain batch. Closing also retires a transferring advanced run. A new run creates a new batch. Acceptance does not mean completion. Receipts store IDs, a digest and status without prompt bodies. Resolved entries expire on the next native queue request after seven days. Unresolved entries stay until checked.

> TUI and subagents are not supported.

## Features

- **Lists and sequences**: Reusable prompt lists, a shared source library, and ordered combinations of lists
- **Quick run**: Search, pin, access recent items, and launch runs from the **PQ** panel beside the composer
- **Dynamic values and conditional repeats**: `{{step}}`, `{{repeat_index}}`, runtime inputs (`{{input.<name>}}`), and early stopping after two consecutive clean reports
- **Review gates and run control**: Saved approval pauses, editing/inserting remaining prompts mid-run, stopping remaining prompts, and cancelling the active turn
- **Recovery and conflict merging**: SQLite-backed run recovery, host-side multi-window execution guard, and row-level merge proposals for save conflicts
- **Sharing and summaries**: JSON v1/v2 and structure-only JSON import/export, plus optional run summary retention with A/B comparison
- **Localized UI**: English, Korean, Simplified Chinese, Hindi, Spanish, and French

## Install

Requirements: Node.js `22.13+`, npm, DeepSeek Harness `>=0.3.0-rc.4`

```sh
npm ci
npm test
npm pack
dsh plugin --profile web add ./0disoft-dsh-prompt-queue-1.4.1.tgz
```

Restart the web profile after installation. To remove the plugin (saved lists are kept):

```sh
dsh plugin --profile web remove @0disoft/dsh-prompt-queue
```

## Quick Start

1. Open **PQ** beside the composer in a regular session.
2. Select a default list or choose **New list** to enter a name, prompt text, and repeat count. **Save** writes to `prompt-queue/presets.json` in the DSH profile.
3. Open **Preview** to verify the order and final text, then click **Queue N turns in DSH**. Unsaved edits are applied to the current run.

   Check pending turns and remaining capacity. The server rechecks capacity on submission. Choose **Start advanced run** for reviews or conditional repeats. **Copy diagnostics** on hold and recovery screens includes only the plugin version, mode, step number and reason code.

4. **Advanced run** · Closing the panel keeps the queue running. Use **Stop remaining prompts** to prevent subsequent sends, or **Cancel current turn** to also request cancellation of the active turn.

### Default Lists

| Name | Max turns | Contents |
|---|---:|---|
| Park walk invitation | 6 | Walk invitation draft → questions and answers → final invitation |
| Book club invitation | 6 | Book club draft → questions and answers → final invitation |
| Polish the wording | 6 | Title, opening, key details, plain language, closing, one-line summary |
| Explore alternatives | 15 | 5 title variations and 2 variations for each remaining step |
| Park walk with variations | 21 | Park walk invitation → Explore alternatives |
| Book club with variations | 21 | Book club invitation → Explore alternatives |

## Editing Lists and Quick Run

- **Delete list** shows the affected sequences and review points. Unlinking also deletes any sequence left empty. **Delete all default examples** preserves custom and imported items, edited examples and their dependencies. You can delete the last list and undo before saving.
- **Quick run (`PQ`)**: Filters by list/sequence name and shared source titles. Use `↑`/`↓` to select and `Enter` to run (opens the input step first when run inputs are enabled). Pressing `Enter` during IME composition does not trigger selection. Click **Preview** to inspect messages before sending.
- **Pins and recent runs**: Saved lists can be pinned to the top with **Pin list**. Lists whose first message is accepted by DSH appear under **Recent runs** (up to 8 IDs, excluding pinned items).
- **Management view (`Settings → Prompt Queue` / `Manage lists`)**: Select a list on the left and edit one step at a time on the right. Configure pauses under **Review points** and duplicate or delete under **List settings**. Nothing is sent from Settings.
- **Shared source library**: Promote an inline row with **Save as source** to reuse it across rows. Use **Detach as copy** to edit a row independently. Open **Impact · active links** to compare draft changes, affected active lists/sequences, changed turns, and review positions. Deleting a source lets you keep independent copies or replace it with another source.
- **Prompts and sequences** — Use **＋ New prompt** to save a name and text without creating a list. In **New sequence**, use **＋ Link prompt** and **＋ Link list** in any order. You can repeat either item. Sequences cannot contain other sequences. Removing a step keeps its original. Unlink or replace directly linked prompts before deleting them.
- **Row controls and preview**: Reorder rows with arrows and uncheck to skip an entire row (disabled rows still require valid text and repeat counts). **Preview** supports one-off edits to individual repeated turns; these edits are cleared when running or returning to the editor.
- **Undo / Redo**: Use ↶/↷ for unsaved edits in the editor. Continuous typing in one field and batch imports each count as one step; native `Ctrl+Z` still works inside text fields. History stays in memory while the editor is open (up to 20 edits, 8 MiB serialized) and clears on successful save.
- **Language**: Select **Automatic · DSH** or a supported language at the top of PQ. Automatic mode checks the DSH language when opening the panel (falling back to the browser language); unsupported languages fall back to English. Manual choices persist in the browser and lock during active runs or recovery. Changing language never translates saved lists or recovery messages. To add default lists in another language, switch language and use **Manage lists → Import and export JSON → Add default lists**.

## Variables, Run Inputs, and Conditional Repeats

### Static Variables

Enable **Use variables** on a row to substitute these 1-based tokens (no other variables are interpreted):

- `{{step}}`: Row number within the regular list (including disabled rows)
- `{{repeat_index}}`: Repeat iteration number within that row

### Run Inputs

Enable **Run inputs** on a row and place tokens such as `{{input.place}}` in the text.

- Names must start with a letter or `_`, followed by letters, combining marks, digits, `_`, or `-` (max 64 characters, case-sensitive).
- Each name is requested once across an entire sequence, in the order: input → preview → run.
- Tokens inside supplied values are not substituted again.
- Supplied values are excluded from lists, exports, and summaries, but the rendered prompt is sent to the model and stored in plain text in `runs-v2.sqlite` for recovery. Do not enter secrets.
- Only exports containing rows with run inputs enabled are written as JSON v2.

### Conditional Early Stopping

On rows with 3–5 repeats, enable **Stop after two consecutive clean results** (applies to sequences as well; appended instructions appear in preview).

- A turn counts as clean only when it completes normally and the **last line** of its final assistant response is exactly `{"pq_result":"none"}`.
- `{"pq_result":"found"}`, malformed output, cancellations, other turns, tool calls, code fences, and responses containing conflicting markers do not count as clean.
- Two consecutive clean results skip only the remaining consecutive repeats of that row, stopping before review points, inserted prompts, or one-off edited messages.
- Counts are never shared across rows or sequence steps, and manually marking an uncertain previous request complete does not count as clean.

## Review Points and Run Control

- **Saved review points**: Add review points to regular lists or sequences to pause before approval on future runs. **End of list** in a sequence tracks the last enabled row of that linked list, while row ends track repeat counts. If a linked list, row, or fixed iteration is removed or disabled, reassign or delete the review point. Multiple reviews on the same turn are approved together, and a review after the final turn completes automatically.
- **In-flight controls**:
  - **Pause / Resume**: Lets the active turn finish while holding the next submission.
  - **Approve and continue**: Sends the next prompt waiting at a review point.
  - **Manage remaining messages**: Reorder, edit, skip, or toggle reviews on unsent rows, and use **Insert next prompt** to prepend a prompt. Editing automatically pauses the queue.
  - **Add to queue** — Append a saved list or sequence during a run. Only unsent turns count. If the entire batch cannot fit in the queue or the 8 MiB checkpoint, nothing is added. Four 22-turn sequences leave 87 pending after the first send, so another 22 cannot fit. Reorder or remove queued batches. Reviews and recovery stay in the same run.
  - **Stop remaining prompts**: Discards the remaining queue.
  - **Cancel current turn**: Confirms the active turn belongs to PQ, requests cancellation from DSH, and stops remaining sends (already applied changes are not reverted).
- **External input handling**: If another pending message is detected in DSH, auto-advance pauses until the session returns to idle. If request ownership becomes unclear or another input mixes into the current turn, the run stops.

## Recovery and Save Conflicts

### Run Recovery

1. After reloading the app or page, open **PQ** in the **same profile and session**.
2. If a saved run exists, review the evidence for the previous request, projected completed/skipped/pending counts, automatic skips, review holds, and the next prompt text.
3. If the request is still running, wait for it to finish and click **Recheck history**. If completion is uncertain, check the conversation and actual results before choosing **Mark previous request complete** or **Skip previous request** (neither resends the previous request).
4. Click **Recover run**, then **Resume** or **Approve and continue** to send remaining messages. **Discard record** deletes only the saved run record.

By default, one screen controls an advanced run. Shared review lets other screens in the same profile participate. A screen disconnects after 15 seconds without contact. Submitted turns continue. With all screens closed, only runs started with background execution can send another turn. Review points still require approval.

### Save Conflicts

When multiple windows edit the same profile, the first save becomes the latest version. Subsequent conflicting saves open **Resolve save conflicts**:

- If only different rows in the same list changed, a merged proposal is shown under **Preview combined list**.
- Overlapping row edits or changes to order, review points, variable declarations, linked sources, or sequences require choosing between your draft and the latest saved copy.
- Missing references or duplicate names block saving. Use **Save a full copy of my draft** to add your entire draft under new IDs (subject to the same size limits). If another save arrives during review, the comparison restarts from the new baseline.

## Import, Export, and Run Summaries

### JSON Import and Export

| Format | Identifier (`format`) | Included | Excluded |
|---|---|---|---|
| Prompt Queue JSON v1 / v2 | `dsh-prompt-queue` | Selected lists with dependencies, or everything (`v2` when run inputs are declared) | Run history, profile metadata, supplied input values |
| Structure-only JSON v1 | `dsh-prompt-queue-structure` | Order, repeat counts, enabled status, source links, review positions | Names, prompt text, original IDs, variable/input declarations, early stop |

- Imports are previewed before **Add to lists → Save**. Items are added as independent copies with numbered names on collisions and never auto-run.
- Structure-only imports assign numbered names; fill each shared source once and every inline row (including disabled rows) before saving.

### Run Summaries

**Keep run summaries** under **Run summaries** at the top of PQ is off by default. When enabled, up to the 20 most recent runs started afterward are retained.

- Stored: initial step order, stop reason, completed/manually skipped/automatically skipped/unfinished counts, elapsed time (including waits and recovery), and conditional repeat outcome codes
- Excluded: prompts, replies, file paths, tokens, list names, and session IDs
- Disabling retention and confirming deletion clears active and stored summaries (recovery records and presets remain).
- Select two records as `A` and `B` to compute `B − A` locally. Equal step counts also show position-by-position comparisons. Reloading or disabling retention clears the selection.

## Storage and Limits

### Profile Storage (`prompt-queue/`)

| File | Purpose | Notes |
|---|---|---|
| `presets.json` | Lists, shared sources, sequences, and review points | Plain text |
| `presets.v1.backup.json` | Automatic backup created before the first save of a legacy v1 file | Plain text; save is rejected if an existing backup differs from the source |
| `presets.lock.sqlite` | Serializes conflict checks and file replacement per profile | Not used by external editors or older hosts |
| `runs-v2.sqlite` | Recovery checkpoints and optional run summary tables | Recovery prompts stored in plain text (cleared on completion, stop, or discard) |
| `preferences.sqlite` | Pinned and recent run IDs | Excluded from JSON backups |

### Limits

| Item | Limit |
|---|---|
| Pending turns | 100 |
| Profile file / JSON import file | 2 MiB |
| Shared sources per file | 2,000 |
| Lists + sequences per file | 500 |
| Run save request body (UTF-8 JSON) | 8 MiB |
| Editor undo / redo history | 20 edits / 8 MiB serialized (in memory) |
| Retained run summaries | 20 most recent |
| Recent runs shown | 8 most recent |

The host checks command IDs and revisions. A lost reply triggers a receipt lookup without resending the command.

## Limitations

- Submission checks require receipt confirmation, a matching user message for the request ID, normal turn completion, and idle state. Turn completion does not guarantee the model's work succeeded.
- Conditional early stopping relies on the model's report and cannot guarantee the absence of defects.
- Automatic retry and exactly-once execution are not guaranteed. Network interruptions may leave DSH acceptance and local persistence out of sync.
- No new requests are sent while the client is closed. Requests already sent may continue running in DSH.
- Runs stop if required session, event, cancel, or request ID contracts are missing, or if the final message structure for a conditional turn cannot be verified.
- New submissions require an exclusive host lock and a compatible client.
- `presets.json`, `presets.v1.backup.json`, active records in `runs-v2.sqlite`, and JSON v1/v2 exports store prompts in plain text. Avoid storing or entering secrets.
- Composer slots and event contracts can change across DSH versions. Web checks do not certify the desktop UI.

## Development and Verification

Run `npm run typecheck` to check JS and JSX in src. `npm run smoke` requires the baseline host `0.3.0-rc.4`. Test newer builds separately as candidates. A gap in event sequence numbers stops automatic dispatch. Check the result in the same session before recovery.

```sh
npm run typecheck
npm test                   # Build and run unit tests
npm run benchmark:storage  # Measure 15/21/100-turn save requests and bytes (enforces 699,209-byte cap at 21 turns)
npm run smoke              # Install into a temporary web profile and run mock-model E2E checks (DSH + Chrome required)
npm run benchmark          # Run storage, preview p95, session notification, and queue/recovery checks
```

Host check environment variables and flags:

- `DSH_HOST_DIR`: Path to the baseline DSH installation (defaults to the standard Windows path)
- `DSH_CANDIDATE_DIR`: Path to a separate candidate DSH installation (tested with the same `.tgz` SHA-256 in a fresh temporary profile per host)
- `npm run smoke -- --require-candidate`: Requires both baseline and candidate checks to pass. Results are written to `dist/host-checks.json`; passing candidate checks does not change the support range automatically.
