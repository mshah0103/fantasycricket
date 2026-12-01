# M0 close-out: run-out credit rule (option c) and merge

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline). Steps use checkbox (`- [ ]`) syntax. Work on branch `m0-data-foundation`.

**Goal:** Make the code follow the commissioner's 2026-11-26 decision (spec §5.6, revised): a run-out's 8 points go to the **first-named fielder**. Regenerate the derived data and report, then merge M0 into `main`.

**Spec:** `docs/superpowers/specs/2026-11-21-cricket-fantasy-mvp-design.md` §5.6, §7.2, §12.1 and §18. This file was revised 2026-11-26 and is **uncommitted** in the working tree. Commit it first (Task 1).

## The rule (spec §5.6)

- Sportmonks: credit `catch_stump_player_id`. If that is null, credit `runout_by_id`. If both are null, no one is credited and the run-out is flagged `runout_fielder_missing`.
- A second named fielder (`runout_by_id` when both are present) gets 0.
- Cricsheet (2008–2012): the import already maps one fielder to the `catch_stump_player_id` slot and two or more fielders to both null (ruling R14). Under the new rule:
  - single-fielder run-outs **become credited**;
  - multi-fielder run-outs stay flagged.
  - Do not change the Cricsheet mapping.
- Everything goes through the one function `runOutCreditedFielder` (`packages/sportmonks/src/fieldMap.ts`). Don't duplicate the rule anywhere else.

## Global constraints

- Don't edit golden values (Marsh 185, Inglis 120, Bumrah 124 half-points). They must still pass.
- Never commit `.env` or anything under `data/`.
- Every commit ends with the session's attribution trailer.
- `pnpm test && pnpm typecheck` must pass at every commit (202 tests before this plan).

---

### Task 1: Commit the revised spec

- [ ] `git add docs/superpowers/specs/2026-11-21-cricket-fantasy-mvp-design.md docs/superpowers/plans/2026-11-30-m0-runout-closeout.md`
- [ ] `git commit -m "docs: spec revisions 2026-11-25 (UI concepts) and 2026-11-26 (run-out credit, position mapping)"`

### Task 2: Change the rule (TDD)

**Files:** `packages/sportmonks/src/fieldMap.ts`, `packages/sportmonks/test/normalize-batting.test.ts`

- [ ] **Failing test first.** Replace the test "credits a run-out to runout_by_id only" (normalize-batting.test.ts, around line 92) with "credits the first-named fielder (spec §5.6, 2026-11-26)". It asserts:
  - `{ runout_by_id: 662, catch_stump_player_id: 3806 }` → `'3806'`
  - `{ runout_by_id: null, catch_stump_player_id: 227 }` → `'227'`
  - `{ runout_by_id: 662, catch_stump_player_id: null }` → `'662'`
  - `{ runout_by_id: null, catch_stump_player_id: null }` → `null`
- [ ] Run `pnpm vitest run packages/sportmonks/test/normalize-batting.test.ts`. Expected: FAIL.
- [ ] Implement: `return String(catch_stump_player_id ?? runout_by_id)`, or `null` when both are null. Update the doc comment to cite spec §5.6 (2026-11-26) and FIELD_MAP §5.2.
- [ ] Update FIELD_MAP.md §5.2 to state the decided rule. Keep the observed facts that are already there.

### Task 3: Bring the other tests in line with the new rule

Run `pnpm test` and fix each failure **by reasoning from the rule above**. Don't paste in whatever value the code now produces. Expected changes:

- [ ] **`packages/sportmonks/test/gates.test.ts`**, "is read from runOutCreditedFielder" (around line 147): the derived header and sentence now describe the fallback rule. Probe `describeRunOutRule()` for the exact wording. It already handles both cases. If its wording can't express "first-named, else second", fix `describeRunOutRule`, not the test.
- [ ] **`packages/sportmonks/test/end-to-end.test.ts`** (around line 87): under the new rule, m29 has no `runout_fielder_missing` flag. In m29 every run-out names at least one fielder. Expected: every fixture has `[]`. Verify against the fixture before changing the test.
- [ ] **`packages/cricsheet/test/normalize.test.ts`**, "no run-out is credited" (around line 100): single-fielder Cricsheet run-outs are now credited. In m29, Mohit Sharma's run-out is "run out (Santner)", so Santner gets 1 run-out. Ashutosh Sharma's (Rickelton, Jacks) and Kuldeep Yadav's (Bawa sub, Rickelton) stay flagged. Rename the test and assert exactly that.
- [ ] **`packages/cricsheet/test/cross-source.test.ts`**, m29 (around line 68): recompute the expected differences from the rule.
  - Sportmonks now credits Jacks (Ashutosh Sharma) and Bawa (Kuldeep Yadav).
  - Cricsheet flags both, because each names 2 fielders.
  - Santner is credited by both sources.
  - So the expected differences are Jacks +16 half-points and Bawa +16 half-points, and Rickelton has **no** difference.
  - If Bawa (a substitute) has no record on one side, report that rather than skipping it. Any other difference is a bug: stop and report it.
- [ ] **Cricsheet `import.test.ts` and `link.test.ts`:** adjust flag counts only where a single-fielder run-out is now credited. Each change must be explained by the rule.
- [ ] `pnpm test && pnpm typecheck`. All pass.
- [ ] Commit: `feat(scoring-data): run-out credit to first-named fielder (spec §5.6, 2026-11-26)`

### Task 4: Regenerate the data and report

From the repo root:

- [ ] `pnpm sm:build-history`, then `pnpm cs:import --years 2008,2009,2010,2011,2012`. Run both twice, and confirm the outputs are byte-identical (sha256 of `data/history/*`).
- [ ] `pnpm sm:gates --write docs/sportmonks-verification.md`. The hand-written part below `<!-- END GENERATED -->` must stay intact.
- [ ] Sanity check:
  - In Gate 1, the "Credited (current rule)" column should be about 99% for every Sportmonks season. Only the 7 "Neither" run-outs in 2013–2026 should be uncredited.
  - Cricsheet `runout_fielder_missing` counts per year should drop to the multi-fielder run-outs only.
  - Report the before and after numbers.
- [ ] Edit the hand-written **Spec impact** item 1:
  - change "(decision needed)" to "(decided 2026-11-26: option (c), first-named fielder)";
  - keep the evidence, and replace the options list with one line on what was chosen and why;
  - mark item 3 (positions) as decided too: mapping as proposed, manual adjustments at auction time.
- [ ] Commit: `docs: verification report after run-out rule decision`

### Task 5: Review and merge

- [ ] Run superpowers:requesting-code-review on `b5a63d9..HEAD`.
- [ ] Then superpowers:finishing-a-development-branch. The preferred outcome is to push and open a PR from `m0-data-foundation` into `main`, then merge it once the commissioner approves.

## Done when

- `runOutCreditedFielder` implements spec §5.6 (2026-11-26), and all tests and typecheck pass.
- `docs/sportmonks-verification.md` is regenerated, with Spec impact items 1 and 3 marked decided.
- The PR to `main` is open, or merged.
- **Not in scope:** Plan 2 (M1), recordings, gate 8.
