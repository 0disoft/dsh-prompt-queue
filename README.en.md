# DSH Prompt Queue 0.13

[English](README.en.md) · [한국어](README.md) · [简体中文](README.zh-Hans.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

Queue reusable prompts in one DeepSeek Harness 0.3.0-rc.4 web session. Each message starts a separate turn after the previous turn finishes. Use a regular idle session. TUI and subagents are unsupported.

## v0.24 · Prompt Queue

DSH checks now report settings access, input substitution, interrupted run recovery, cancellation and legacy list loading per installation. Support remains pinned to 0.3.0-rc.4. Web checks do not certify the desktop UI.

Run summaries are off by default. Select A and B to compare completed, manually skipped, automatically skipped and unfinished steps and elapsed time (B − A) locally. Equal step counts allow comparison by position. Tasks may differ and elapsed time may include waits and reviews. Refreshing or disabling retention clears the selection.

When two windows edit different rows of one list, review the proposed combined list and row numbers before saving. You can still choose either version. Overlapping edits or changes to order, review points, variable declarations, linked sources or combinations require a manual choice. A newer save triggers another comparison.

After interruption, open **PQ** in the same session. Check the evidence for the previous request, projected counts, automatic skips, review holds and next message. If completion is uncertain, check your work before marking it complete or skipped. Neither choice resends the previous request. Resume or approve separately to send the next message.

Enable **Run inputs** on a row and insert `{{input.place}}`. Enter asks for each name once across a combination. Preview the result before running. Values are literal and stay out of lists, exports and summaries. Running sends the final text to the model and stores it in plain text for recovery. Avoid secrets. Only exports with input declarations use JSON v2. Structure sharing omits declarations.

**Share structure only** exports the selection. **Share all structures** includes every list and combination. These files reveal order, repetitions, enabled status, links and review positions. They omit names, text, original IDs, variable substitution and early stopping. Import assigns numbered names. Fill each shared source once and each direct row, including disabled rows. Preview, add and save.

Quick run reuses search results while you move with the arrow keys. When editing long lists, the editor reuses byte counts for unchanged text and recalculates the plan when linked sources or review points change.

Expand **Impact** in the shared source editor to compare saved and edited text in the current draft order. Check active lists and combinations, changed turns and review points. New sources show all active uses. When opened from a row, **Detach as copy** copies the edit into that row. Confirm to restore the saved shared text. Title edits remain, and combinations still use that list.

Use ↶ Undo and ↷ Redo for unsaved edits. Typing in one field counts as one edit, as does a batch import. Ctrl+Z in text fields stays native. History stays in memory while the editor is open (up to 20 edits and 8 MiB serialized), clears on successful save and leaves running queues unchanged.

Select a step or focus it with Tab to see its full title and up to two lines of text. Quick run shows the first enabled step, maximum turns and review status.

Open **Settings → Prompt Queue** to manage lists. Pick a list, select one step and change its prompt or repeat count. Expand **Review points** or **List settings** for advanced controls. Save before leaving. In a conversation, open **PQ**, type to filter, use ↑/↓ to select, and press Enter to run. Select **Preview** to inspect messages first. **Manage lists** opens the same editor inside PQ.

## Start a run

1. Click **PQ** beside the composer. **Automatic · DSH** follows the host language when you open the panel, then the browser if unavailable. Unsupported languages fall back to English. A manual selection is remembered locally.
2. Pick a list or choose **＋ New list**. Draft a park walk or book club invitation in six turns. Try **Polish the wording** for six edits or **Explore alternatives** for 15 variations. A combined example runs 21 turns.
3. Use **Preview** to check every message before running. The examples ask for text in chat. Your saved prompts stay local to the profile until you send or export them.
4. Start the run in the target session. Closing the panel keeps the queue running. **Stop remaining prompts** prevents the next send. **Cancel current turn** also asks DSH to interrupt the active turn.

## Lists and recovery

- A linked source updates every row using it. Detach a copy to edit independently. Enable variables for `{{step}}` and `{{repeat_index}}`, the original row and repeat numbers starting at 1.
- A review point pauses until approval. For 3–5 repeats, early stop skips remaining repeats after two consecutive clean reports from the model. Check the findings yourself.
- **Save** writes all lists as plain text in the DSH profile. Avoid secrets. Changing language never rewrites saved text. Use **Import and export JSON → Add default lists**, inspect the copies, then add and save them. Standard v1 exports include linked text and paths.
- Limits are 100 turns, 2 MiB of lists and 8 MiB per run. After a reload, open PQ and check the last request before recovering. PQ does not resend uncertain requests. Optional summaries retain up to 20 runs without prompts or replies.

## Install

Use Node.js 22.13+ and npm. Restart the web profile after installing. Remove with `dsh plugin --profile web remove @0disoft/dsh-prompt-queue`. Saved lists remain.

```sh
npm ci
npm test
npm pack
dsh plugin --profile web add ./0disoft-dsh-prompt-queue-0.24.0.tgz
```
