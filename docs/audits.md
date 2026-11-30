# Accuracy audits of the trial specs

The 561 trials added in November 2026 were written by Claude Opus 5.5 agents in 19 batches (see [area_spec_guide.md](area_spec_guide.md)). The checker proves the format is right (every quote is real, every question exists, every check is well formed), but it can't prove a check means what the trial means. So two separate reviewers each audited 100 randomly drawn checks, comparing each one against the trial's wording and, where needed, the trial's full criteria.

A check can go wrong in two directions. **Over-strict** means it could mark someone "not met" when the trial doesn't rule them out. That's the serious kind, because a real person might give up on a trial they could join. **Lenient** means it passes someone the study team would still look at more closely. That's minor, because the study team checks everything at screening anyway.

## Round 1 ([audit_sample.json](../data/area/audit_sample.json))

- 87 correct, 7 minor, 6 serious.
- No check pointed the wrong way (an exclusion passing the people it excludes), and no numbers or units were wrong.
- All 6 serious problems were over-strict. Two came from the shared pregnancy question, which bundled "planning a pregnancy" with pregnant and breastfeeding, so trials that only exclude pregnancy also failed people who were planning one. The others were a time window ("steroids in the 2 weeks before cell collection" failed anyone on steroids today), a question broader than the line (any immunotherapy for any cancer, not just this one), a missed subtype (Richter transformation), and "in another study" standing in for "an investigational drug in the last 4 weeks".

## Round 2 ([audit_sample_2.json](../data/area/audit_sample_2.json)), a fresh sample after the round 1 fixes

- 80 correct, 14 minor, 6 serious.
- Again no wrong-way checks.
- The serious ones were again over-strict. Planning a pregnancy was still failed where a line mentioned contraception but not planning. "Brain spread that isn't treated or is growing" also covered untreated spread with no symptoms, which some trials allow. The shared "other cancer" question didn't carry the usual skin-cancer exception into the question itself. Remission was failed for "relapsed or refractory" (someone treated after a relapse is still relapsed). And "in another study" was still standing in for "investigational drug".

## What changed

Fixes that apply to every trial are rules in `fix_test` in [`scripts/build_area.py`](../scripts/build_area.py):

- The pregnancy question now has four answers: pregnant now, breastfeeding, planning a pregnancy, none of these. A line rules out breastfeeding only when its wording mentions breastfeeding or lactation, and planning only when it says plan, intend, wish or "become pregnant". A contraception rule leaves planning for the study team.
- Brain spread has a separate "not treated yet, no symptoms" answer, which goes to the study team unless the trial excludes all brain spread.
- Being in another study only fails a line that is about taking part in another study.
- The "other cancer" question now names the condition ("Apart from type 2 diabetes, have you had any cancer?") and says to leave out skin cancers other than melanoma.
- The immunotherapy question now asks about checkpoint drugs by name, including ipilimumab.
- Exclusion sections that just say "None" no longer become a row.

One-off fixes from both audits are in [data/area/overrides.json](../data/area/overrides.json), matched by trial and row.

## Round 3 ([audit_sample_3.json](../data/area/audit_sample_3.json), [results](../data/area/audit_3_results.json)), after the all-of-Canada expansion

The page grew from 578 to 3,300 trials. The 2,722 new trials were written by Claude Opus 5.5 agents in 76 more batches (b20 to b95), with the round 1 and 2 lessons added to the writer guide. Round 3 drew 200 checks at random from those new trials (seeded, from the built page data, so every build rule was already applied) and split them between two reviewers running Claude Fable 5.2, a different model from the writers.

- 181 correct, 16 minor, 3 serious.
- No check pointed the wrong way, and no numbers or units were wrong.
- Over-strict checks fell from about 6% in rounds 1 and 2 to 1.5%. Every pregnancy, other-cancer and other-study row in the sample was right.
- The 3 serious findings:
  - A "no immune-weakening medicine within 14 days before the first dose" line failed anyone on a steroid today. They could stop in time.
  - An "autoimmune disease needing systemic treatment" line used the shared question, which a person using only a cream would answer yes.
  - A "TURP within 6 months of radiation" line counted from today, though radiation in that trial starts months later.

Fixes:

- A new `fix_test` rule: when a line's window ends at a future date ("within 14 days before the first dose", "prior to randomization"), a medicine question can't fail anyone. The study team checks whether the person can stop in time.
- The shared autoimmune question now says creams and ointments don't count.
- The TURP row has an override.

Minor findings were mostly shared questions slightly broader than a line: the stroke question includes mini-strokes, the English question includes reading, and the smoking question includes vaping. Agents mostly left such lines open instead of failing people, so they show as more open questions rather than wrong answers.

These are small samples, so treat them as an estimate. In rounds 1 and 2 about 6% of checks were over-strict before the fixes, and 1.5% in round 3. The round 3 fixes haven't been re-measured.
