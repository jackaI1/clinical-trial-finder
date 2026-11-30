# Writing trial specs for the trial finder

The trial finder (jacklai.ca/projects/trial-finder) helps a patient see which recruiting trials in Canada they might fit. For each trial it shows every requirement in plain English, marks each one as met, not met, still a question, or "for the study team", and shows the trial's own wording beside it. It asks the person a few tile questions (never typing) and never guesses.

You turn a batch of real ClinicalTrials.gov trials into a spec file the page can run. Accuracy matters more than speed: a wrong check can tell a real patient they don't qualify for a trial they could join.

## Files

- Your input: `data/area/batches/<batch>.json`. Each trial has its title, summary, conditions, registry age/sex, some of its recruiting Canadian sites and the full `eligibilityCriteria` text.
- Your output: `data/area/specs/<batch>.json`. Build it in chunks: write a fragment file `{"facts": {...}, "trials": {...}}` (in /tmp or your scratch folder), then run `python3 scripts/spec_add.py <batch> <fragment>`. Later entries replace earlier ones with the same key, so you can fix a trial by re-adding it.
- Check after every chunk: `python3 scripts/check_spec.py data/area/specs/<batch>.json --partial`. When done, the check without `--partial` must show 0 errors. Fix coverage warnings too.
- Questions you can reuse: `python3 scripts/facts_catalog.py` lists every one (the shared ones in `facts_core.json` and `facts_demo.json`, plus the ones other batches wrote). `python3 scripts/facts_catalog.py her2 breast` filters by words; `python3 scripts/facts_catalog.py --full <id>` shows one in full. Groups: `data/area/groups.json`.
- Don't print the whole batch file at once. Print one trial at a time, e.g. `python3 -c "import json;t=json.load(open('data/area/batches/b07.json'))['trials'];print(json.dumps(t[0],indent=1,ensure_ascii=False))"`.
- Only write to your own spec file and your own fragments. Don't edit any other file in the repository.

## One trial

```json
"NCT06678841": {
  "groups": ["hf"],
  "short": "Personalized pacing for heart failure with normal pumping",
  "summary": "Tests whether a pacemaker set to a personalized heart rate helps people with heart failure whose pumping strength is normal. For comparison, some people get a pacemaker set to pace very little.",
  "kind": "Tests a device or procedure",
  "setting": "community",
  "reqs": [
    {"kind": "need", "text": "Age 40 or older", "src": "Age ≥ 40 years", "test": ["age", ">=", 40], "say": "You need to be at least 40."},
    {"kind": "need", "text": "Ejection fraction 50% or higher in the last 12 months", "src": "Documented EF ≥50% within the preceding 12 months", "test": ["lvef", ">=", 50], "say": "Your ejection fraction needs to be at least 50%."},
    {"kind": "need", "text": "On steady heart failure medicines for at least 30 days", "src": "Patient is on stable guideline indicated HF medical therapy", "test": null},
    {"kind": "cant", "text": "A pacemaker, defibrillator or other pacing device (now, before, or planned)", "src": "Patient has a previously implanted", "test": ["device", "map", {"no": true}], "say": "You can't take part if you have, had or plan a pacemaker, defibrillator or other device that paces the heart."},
    {"kind": "cant", "text": "Being pregnant now", "src": "Current pregnancy (requirement", "test": ["pregnant", "map", {"no": true}], "say": "You can't take part if you're pregnant."},
    {"kind": "cant", "text": "BMI over 45", "src": "Severe obesity defined as BMI", "test": ["bmi", "<=", 45], "say": "You can't take part if your BMI is over 45."},
    {"kind": "cant", "text": "Advanced kidney disease (eGFR under 30)", "src": "End Stage Renal Disease (CKD 4 or greater)", "test": ["egfr", ">=", 30], "say": "You can't take part if your eGFR is under 30."}
  ]
}
```

### Fields

- `groups`: 1 to 3 group ids from groups.json, most specific first. A study that welcomes healthy people also gets `healthy`.
- `short`: a plain title, at most about 70 characters: what it tests and for whom. "Elecoglipron or semaglutide for type 2 diabetes", "Exercise program during chemotherapy for breast cancer".
- `summary`: 1 or 2 plain sentences: what is tested or compared, in whom, and whether some people get a placebo. No hype. Don't promise benefits.
- `kind`: a short phrase in this style: "Tests a new medicine against a placebo", "Compares a new medicine with one already in use", "Tests a device or procedure", "Compares two treatments already in use", "Tests a new way of adjusting standard treatment", "Tests an exercise, diet or support program", "Observational: collects information, no treatment is given", "Tests a new test or scan".
- `setting`: `community` if anyone who fits can ask to join (most trials, including cancer trials where you'd ask your oncologist); `hospital` if people are enrolled during a hospital stay, intensive care, surgery, an emergency, labour and birth, or right after an acute event (so a reader can't really sign up in advance); `clinic` if only patients of one named clinic or program can join.
- `reqs`: the requirement list. See below.

## Requirements

Cover every criterion line, inclusion first, then exclusion, in the order they appear. The page shows the share of the whole list a person has confirmed, so dropping lines would make trials look easier to join than they are.

- Fold sub-bullets into their parent line. You may merge neighbouring lines that belong together (a list of six lab limits can be one "Blood tests within the study's limits (checked at screening)" line). Skip pure headings and boilerplate like "Inclusion Criteria:".
- If a section applies to only one cohort, say so at the start of the text: "Cohort B only: ...". Those lines usually get `test: null`.
- `kind`: `need` for an inclusion line, `cant` for an exclusion line.
- `text`: one short plain phrase. For `need`, the requirement: "Age 18 or older", "Breast cancer that is HER2-positive". For `cant`, the thing that rules you out: "Being pregnant now", "Cancer that has spread to the brain and isn't treated". Explain jargon in passing: "Able to do light work or more (ECOG 0 or 1)". Keep the medical meaning exact. Canadian spelling.
- `src`: a fragment copied exactly from that line of `eligibilityCriteria`, character for character, including symbols like ≥ and any backslashes. Use at least 20 characters where the line is long enough, chosen so it points at that one line. The page uses it to show the trial's full original line.
- `test`: what the page can check from the person's answers, or `null` when only the study team can settle it (judgement calls, scans, lab work the person won't know, investigator discretion). Many lines will be `null`. That is correct and honest.
- `say`: required for every req with a test other than `["team"]`. One plain sentence. `need`: "You need to ..." or "You can only take part if ...". `cant`: "You can't take part if ...".

### How tests work

A test is `[fact, op, value]`, `["all", [tests]]`, `["any", [tests]]` or `["team"]`.

- Ops: `>=`, `>`, `<=`, `<`, `between` (`[low, high]`) for range facts; `is` (one value) and `map` (`{"value": true/false/null}`) for choice facts.
- A test returns **true when the person passes that row**. For a `need` row that means they meet it. For a `cant` row it means they are **clear of** the exclusion. "Can't be on dialysis" is `["dialysis", "is", "no"]`, not `["dialysis", "is", "yes"]`. This is the most common mistake. Check every `cant` row.
- `map` lets you say which answers pass, fail, or stay open: `["insulin", "map", {"now": true, "recent": null, "no": false}]`. A value you leave out stays open.
- A line that is partly checkable: `["all", [["egfr", ">=", 30], ["team"]]]`. It can fail on the eGFR answer but never passes on its own, because the team part stays open. Use this when the person can rule themselves out but can't confirm the whole line.
- Answers are ranges (tiles). A tile that straddles a limit leaves the line open, which is fine.
- Be conservative. Only make a row fail when the trial text clearly rules the person out given their answer. If the line has an exception ("unless approved by the investigator", "except basal cell skin cancer"), either leave it `null` or make sure the tile wording and help cover the exception. When unsure, use `null`.
- Time since diagnosis: the page asks "How long have you had {condition}?" for the condition the person picked, stored as `years_dx` in years (tiles: under 3 months, 3 to 12 months, 1 to 5, 5 to 10, over 10 years). Use it for lines like "diagnosed at least 6 months ago": `["years_dx", ">=", 0.5]`. Only use it when the line is about the trial's main condition.
- Age: use the fact `age` in years, written from the criteria text: `["age", "between", [18, 75]]`. If the text has no age line, don't add one. The page adds the registry's age range on its own.
- Time windows: the shared time facts store months or years since an event, with "never" stored as 999. "No heart attack in the last 6 months" is `cant` with `["mi_months", ">=", 6]`. "No other cancer in the past 3 years" is `["other_cancer_years", ">=", 3]` (its help text already says skin cancers don't count).

## Questions (facts)

Reuse existing facts first: run `python3 scripts/facts_catalog.py` with a few words for your topic before you add anything. Another batch's fact (like `b05_...`) is fine to use when its question and answers fit the line exactly. Add a new fact only when:

1. a typical patient could answer it from memory or their own medical records (diagnosis details, medicines they take, a test result their doctor tells them, something that happened to them), and
2. it settles a line in at least two trials in your batch, or it is a key inclusion for one trial (like a cancer subtype).

New facts go in the fragment's `"facts"` and must start with your batch prefix (in the batch file, e.g. `b07_`). Format, same as the shared ones:

```json
"b01_her2": {
  "ask": "Is your breast cancer HER2-positive?",
  "type": "choice",
  "label": "HER2 status",
  "options": [{"label": "Yes, HER2-positive", "value": "positive"}, {"label": "HER2-low", "value": "low"}, {"label": "No, HER2-negative", "value": "negative"}],
  "help": "It's in your pathology report or your oncologist can tell you.",
  "phrases": {"topic": "your HER2 status", "positive": "your cancer is HER2-positive", "low": "your cancer is HER2-low", "negative": "your cancer is HER2-negative"}
}
```

- `choice` options: 2 to 7 tiles that don't overlap and cover every case. Don't add "I don't know" or "I'd rather not say"; the page adds them.
- `range` options: `{"label", "lo", "hi"}` tiles that don't overlap, plus `phrases.v`: either a template like "your platelet count is {v}" (the tile label is filled in) or an object keyed by each tile's `lo` (as a string) with a full phrase.
- `phrases.topic`: a clause like "whether you've had radiation to the chest". Every choice value needs a phrase that completes "You can only take part if ..." / "You can't take part if ...".
- Write questions about the person, in plain words, one thing per question. Not "Are you eligible for ...".
- Don't create questions about suicide or self-harm, illegal activity, criminal history, or anything likely to distress someone. Leave those lines `null`.
- Once you've added a fact, don't rename or remove it: other writers working at the same time may already use it.
- Keep the number of new facts modest. A person answers at most 8 questions, so the best facts settle lines in many trials.

## Lessons from the accuracy audits

Two audits of the first 561 trials (docs/audits.md) found no check pointing the wrong way, but about 6 in 100 were over-strict: they could fail someone the trial doesn't rule out. Avoid these patterns:

- Pregnancy: the `pregnant` question has four answers (`pregnant`, `breastfeeding`, `planning`, `no`). Fail only what the line names. "Not pregnant" fails `pregnant` only; fail `breastfeeding` only if the line says breastfeeding, nursing or lactating; fail `planning` only if it says planning, intending or wishing to become pregnant. A contraception rule ("must use birth control") doesn't fail anyone; leave it `null` or `["team"]`.
- Time windows: "no steroids in the 2 weeks before the procedure" doesn't fail someone on steroids today. Only fail when the person's answer clearly falls inside the window the line describes.
- A question broader than the line: "no prior anti-PD-1 therapy" must not fail everyone who had any immunotherapy. Use a question whose answer matches the line exactly, or `null`.
- Brain spread: `brain_mets` answers are `no`, `treated`, `untreated` (no symptoms), `active`. Many trials allow treated or stable spread; fail only what the line excludes.
- `other_trial` is about taking part in another research study. Don't use it for lines about other medicines or treatments.
- Remission or relapse: read carefully. "Relapsed or refractory" is a need, not an exclusion.
- Exceptions: if a line says "except", "unless" or "at the investigator's discretion", the check must not fail people the exception covers.

## Before you finish

- Re-read every `cant` test once more for direction.
- The final check (`python3 scripts/check_spec.py data/area/specs/<batch>.json`) shows 0 errors.
- Reply with: trials done, total reqs, the new facts you added (ids and questions), and any trials where you were unsure about a meaning.
