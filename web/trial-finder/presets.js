// Descriptions of made-up patients, read by Claude Sonnet 5.5 on Nov 24, 2026 using the
// same instructions and fact list as ai/understand.js. The facts it returned are saved
// here, so trying one sends nothing. Each was run 3 times; this is one of those runs.
export const PRESETS = [
 {
  "id": "short",
  "label": "Short: \"type 2 with jardiance\"",
  "text": "type 2 with jardiance",
  "condition": "t2d",
  "facts": {}
 },
 {
  "id": "medium",
  "label": "Medium: 58, type 2, on metformin",
  "text": "I'm 58, type 2 diabetes for about 6 years, on metformin, last A1C was 8.1",
  "condition": "t2d",
  "facts": {
   "years_dx": {
    "lo": 6,
    "hi": 6
   },
   "age": {
    "lo": 58,
    "hi": 58
   },
   "hba1c": {
    "lo": 8.1,
    "hi": 8.1
   }
  }
 },
 {
  "id": "long_typos",
  "label": "Long, with typos: type 2 in Burnaby",
  "text": "Hi, im 64 and live in burnaby. Got diagnosed with type two diabetis in 2015 so about 11 yrs now. meds: metfromin 1000mg twice a day, ozempic once a week since last spring, never been on insulin. my last a1c was 7.8% in october. bmi is around 31. never had pancreatitis. no kidney problems that i know of, not on dialysis. had laser eye surgery years ago so i dont need glasses anymore lol. weight hasnt really changed, maybe 1kg.",
  "condition": "t2d",
  "facts": {
   "years_dx": {
    "lo": 11,
    "hi": 11
   },
   "area": {
    "value": "burnaby"
   },
   "age": {
    "lo": 64,
    "hi": 64
   },
   "hba1c": {
    "lo": 7.8,
    "hi": 7.8
   },
   "bmi": {
    "lo": 31,
    "hi": 31
   },
   "insulin": {
    "value": "no"
   },
   "metformin_1500": {
    "value": "yes"
   },
   "glp1": {
    "value": "now"
   },
   "pancreatitis": {
    "value": "no"
   },
   "weight_stable": {
    "value": "under3"
   },
   "dialysis": {
    "value": "no"
   }
  }
 },
 {
  "id": "af_mixed",
  "label": "AFib and heart failure, North Van",
  "text": "71 yr old guy from north van. I have afib, it comes and goes, usually stops by itself after a day or two. been on eliquis about 2 years. they tried me on flecainide but i stopped it. had an ablation in 2022 but it came back. no pacemaker. also have mild heart failure, ef was 45 on my last echo.",
  "condition": "af",
  "facts": {
   "area": {
    "value": "north_shore"
   },
   "age": {
    "lo": 71,
    "hi": 71
   },
   "lvef": {
    "lo": 45,
    "hi": 45
   },
   "hf_dx": {
    "value": "yes"
   },
   "has_af": {
    "value": "yes"
   },
   "af_type": {
    "value": "paroxysmal"
   },
   "anticoag": {
    "value": "yes"
   },
   "antiarrhythmic": {
    "value": "no"
   },
   "prior_ablation": {
    "value": "yes"
   },
   "device": {
    "value": "no"
   }
  }
 },
 {
  "id": "unsure",
  "label": "Not diagnosed yet",
  "text": "I'm 45. my doctor thinks i might have diabetes but i'm not diagnosed yet. no idea what my a1c is.",
  "condition": null,
  "facts": {
   "age": {
    "lo": 45,
    "hi": 45
   }
  }
 }
];
