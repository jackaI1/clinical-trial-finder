# Accuracy audits of the Metro Vancouver specs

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

These are small samples, so treat them as an estimate. In both rounds about 6% of checks were over-strict before the fixes. The fixes target the patterns behind every serious finding, but they haven't been re-measured with a third sample.
