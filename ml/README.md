# How the fitness model was chosen

The question: from the rides you've done, how much fitter does each one make you — day by day — and
where will your FTP be in 2 to 12 weeks if you ride the plan TrainerRoad has written? This folder
is the investigation behind the answer the app ships: data from 424 other riders and from you,
eight kinds of model tried against each other, and the one that won, fitted in Python and ported to
TypeScript ([`shared/analytics/fitness-model.ts`](../shared/analytics/fitness-model.ts)).

Nothing here holds your data. Your history is exported to a folder you choose; the OpenData sample
is downloaded the same way. Neither is committed.

## Data

- **Other riders: [GoldenCheetah OpenData](https://osf.io/6hfpz/)**, the public, anonymised
  ride histories of GoldenCheetah users (6,613 athletes, 116 GB). A random sample of 800 athletes
  with archives under 120 MB (seed 7) was downloaded; each archive's ride summaries were kept and
  the 1 Hz files thrown away. 794 downloaded, and **424 riders with power and enough history
  (1,241 rider-years)** were usable.
- **You**: every ride with power, its 1 Hz power, best power at 1, 5, 20 and 60 minutes, plus
  sleep, aerobic fitness and TrainerRoad's plan, exported from the app's database.

Both are turned into the same daily series ([`dataset.py`](dataset.py)): each day's load (TSS),
split by intensity against the FTP the rider *could have known that morning* (95 % of the best
20 minutes of the 90 days before — no day sees its own future), and the day's best 20 minutes.

## What's being predicted, and how it's scored

**Target:** the best 20 minutes ridden in the fortnight around a day (day − 7 to day + 7, with at
least two days of riding). **Forecasts** are made every 7 days from the riding before that day
only, 14, 28, 56 and 84 days ahead.

A fortnight of easy riding doesn't show what you can do, and no model should be blamed for that,
so the score that matters is **in fortnights ridden near one's best** (the fortnight's best within
5 % of the best of the 16 weeks around it): mean absolute error, %. Scored on your history, and
on the quarter of OpenData riders (106) held out of training.

## What was tried

| | Off by, on average — you (2 / 4 / 8 / 12 weeks) | — 106 riders held out |
|---|---|---|
| **The model the app ships** (population prior + fitted to the rider, below) | **5.0 / 5.5 / 6.1 / 6.7 %** | 7.8 / 8.0 / 8.4 / 8.1 % |
| The app's previous model (20-min capacity from long-term load) | 5.4 / 5.9 / 6.4 / 7.7 % | 8.0 / 8.7 / 10.1 / 11.1 % |
| Best of the last 6 weeks (nothing changes) | 5.3 / 5.6 / 8.4 / 9.8 % | 5.9 / 7.1 / 9.0 / 9.9 % |
| Gradient-boosted trees (LightGBM, 318 riders, 80th-percentile objective) | 6.2 / 7.0 / 8.7 / 9.9 % | **6.2 / 6.8 / 7.7 / 7.6 %** |
| Recurrent network (GRU pretrained on 318 riders; for you, fine-tuned) | 7.8 / 8.6 / 10.2 / 10.8 % | 8.0 / 8.9 / 8.8 / 8.8 % |
| Fitness–fatigue, pooled (no frontier, below) | 8.6 / 9.1 / 9.1 / 9.4 % | 8.7 / 9.2 / 9.2 / 9.1 % |
| Pretrained time-series foundation model (Chronos-Bolt small, zero-shot) | 14.5 / 15.9 / 18.0 / 18.5 % | – |

Your near-best fortnights are few (56–62 forecasts per horizon), so differences of half a
percentage point on you are suggestive, not proof.

What it showed:

1. **Fine-tuning and pretrained models didn't help.** A GRU pretrained on 318 riders and then
   fine-tuned on you, and Chronos-Bolt (a forecasting model pretrained on a large corpus of public time series), did
   worse than simple training-load models. They learn what comes next in a series; they don't
   know that load causes fitness, and there's too little data per rider to learn it.
2. **Trees were the most accurate on other riders, not on you.** LightGBM trained on 318 riders
   beat everything on the held-out ones, but was 1–3 points worse on your history, and it can't
   say what any single ride did. The model the app ships was the most accurate on you at every
   horizon and beat the previous model on both.
3. **A fortnight's best measures opportunity as well as capacity.** Fitted naively, fatigue came out
   *adding* power: riders show their best when they ride hard and often, which also makes them
   tired. Two counts on the observation side fix it — days ridden and hard days (25 + TSS at
   threshold or above) in the fortnight — and the model then reads your capacity at *your* kind
   of good fortnight (for you, 7 days ridden, 5 of them hard).
4. **Predict the frontier, not the average.** The level is the 85th percentile of the rider's
   residuals (recent ones weighted, half-life 180 days): what you can do when you go for it.

## The model

For each day, log 20-minute capacity =

> level + Σ over intensity *b* of slope_b × fitness_b + slope_f × fatigue + (days ridden, hard days terms)

where fitness_b is the rider's TSS ridden below 90 %, at 90–120 % and above 120 % of FTP,
each through an exponential kernel (time constant 28 or 42 days), and fatigue is all TSS through a
short kernel (7–15 days). The slopes are learned across all 424 riders (the **prior**), then fitted
to the rider by ridge regression *towards* the prior (strength 4, recent days weighted, half-life
365 days) — the "pretrain on public data, fine-tune on mine" idea, in a form small enough to fit
in the browser and explain ride by ride. Time constants are picked per rider by weighted loss, and
fatigue isn't allowed to add power.

The typical rider's response to 1,000 TSS ridden, the morning after (fitness time constant 42
days): riding below threshold about +6 % of capacity, around threshold +5 %, above it +1 %, less
about 1 % of fatigue that's gone in a fortnight or so. Per TSS, steady riding builds about as
much FTP as threshold work. These are associations within riders over time, not an experiment,
and not a training prescription.

**The range** shown with every forecast is measured: the spread of log(actual / forecast) in
near-best fortnights for riders the model hadn't learned from (4-fold cross-validation over all
424), by horizon. Half of forecasts landed in the darker band, four in five in the lighter one.
The app anchors the model's level to the FTP every other page uses today, so the forecast is
centred on the model's path; the backtest's median miss (about −2 % at every horizon) is a level
offset, which the anchoring replaces.

**On all fortnights** (easy ones included), the shipped model is off by 10.2–10.5 % on you
against the previous model's 9.7–10.2 %: it forecasts what you can do when you ride hard, not what
an easy fortnight will happen to show.

## Four weeks ahead (ml/four_weeks.py)

TrainerRoad's planned TSS is only final for the next four weeks, so the app forecasts no further.
Everything was scored again for that window: 7, 14, 21 and 28 days ahead, on you with a forecast
made every day (430–460 near-best forecasts per horizon, instead of about 60), and on the same
106 held-out riders. LightGBM was retrained for these horizons, with the model's own forecast among
its inputs.

| Off by, near-best fortnights (7 / 14 / 21 / 28 days) | You | 106 riders held out |
|---|---|---|
| **The model's change, on a level halfway between your 6-week best and the model's own** | **3.7 / 4.0 / 4.1 / 4.3 %** | 5.2 / 5.5 / 5.8 / 6.1 % |
| The model and your 6-week best, averaged (geometric mean) | 3.8 / 4.1 / 4.3 / 4.5 % | **5.1 / 5.4 / 5.7 / 6.0 %** |
| The model's change on your 6-week best | 4.4 / 4.6 / 4.6 / 4.8 % | 5.4 / 5.8 / 6.3 / 6.7 % |
| The model's change on a best that fades 1 % a week (as the app's FTP does) | 4.9 / 4.9 / 4.9 / 5.0 % | 6.1 / 6.4 / 6.7 / 7.0 % |
| Best of the last 6 weeks | 4.6 / 5.0 / 5.2 / 5.3 % | 5.5 / 5.9 / 6.5 / 7.0 % |
| The model alone, at its own level | 4.9 / 5.2 / 5.3 / 5.5 % | 7.1 / 7.3 / 7.5 / 7.6 % |
| LightGBM, retrained for 1–4 weeks | 5.4 / 5.6 / 6.0 / 6.1 % | 5.5 / 5.6 / 5.9 / 6.1 % |
| The app's previous model | 4.9 / 5.2 / 5.6 / 5.8 % | 7.3 / 7.8 / 8.2 / 8.5 % |

What it showed:

1. **The model's change is right; its level isn't the best one to start from.** Taking a share
   of the model's change (none, a quarter, half, three quarters) made every anchored forecast
   worse, on you and on the other riders: the full change is best. What helps is the starting
   level: halfway (geometrically) between what you've ridden in the last six weeks and what the
   model says you're capable of.
2. **Trees retrained for four weeks didn't win.** LightGBM came close on the held-out riders at three
   and four weeks, and was the furthest off on you.
3. **So the app:** carries today's FTP forward by the model's full change (the FTP line), with its
   uncertainty measured for exactly that, at 7–28 days (`fit_prior.py`, 4-fold over all 424 riders);
   and gives the 20 minutes you'd ride in a hard fortnight then from the best forecast above.
   The FTP line starts from your FTP, a threshold rather than a best 20 minutes, which is why its
   own row isn't the lowest.

## Ride signatures (ml/ride_signature.py)

The fitness model reads each ride as load (TSS by intensity) and its best 20 minutes. This round
asked whether a model that also reads what each ride *showed* — its power curve, its NP, its heart
rate — forecasts the 20 minutes you'd ride in a hard fortnight better, one to four weeks ahead
(TrainerRoad's AI FTP Detection reads every ride's power in the same spirit). The answer is in the
app as a second opinion beside the fitness model.

**Data.** The OpenData sample was fetched again (`opendata_fetch.py`), keeping GoldenCheetah's
heart-rate metrics as well: each ride's best 1–20 minutes of heart rate, the heart rate during its
best 1, 5, 10 and 20 minutes of power, efficiency factor (NP ÷ average heart rate) and TRIMP.
102,292 of the 424 riders' rides have power and heart rate. Your export adds the same from the
app's 1 Hz streams.

**What it reads**, the morning of the forecast, with power against the last six weeks' best 20
minutes and heart rate as a share of the year's highest 1-minute heart rate:

- **power curve:** the best 5 s, 1, 5, 20 and 60 minutes of the last 2, 6 and 13 weeks; the best 10
  minutes of the last 2 and 6 weeks; the highest NP of a ride of an hour or more (2 and 6 weeks)
  and of 20 minutes or more (6 weeks); and how many days in six weeks came within 10 % of that best;
- **heart rate:** during the best 5, 10 and 20 minutes (was the best a maximal effort?); the
  highest 5- and 20-minute heart rates; the most power per heart rate at a best 10 or 20 minutes,
  over 2 and 6 weeks (a sub-maximal session still says something); efficiency factor against what
  the rider's own intensity predicts, 2 and 6 weeks, and its slope; decoupling on rides over 75
  minutes; how much of the riding had heart rate;
- **load**, as the trees had it before: fitness and fatigue by intensity, recent bests, days since
  the best, the fitness model's change, and the riding ahead (in the app, TrainerRoad's plan).

The best 10 minutes came last, from a test case: a 5 × 10-minute session, ridden at a lower heart
rate than the same power had taken days before, moved nothing, because a session's best 20
minutes take in its recoveries.

**How.** LightGBM, trained on fortnights ridden near one's best (L1 loss, the target the log of the
best 20 minutes against the six-week best), 150 rounds (in cross-validation over all 424 riders,
100 to 800 were within 0.07 points of each other), three seeds averaged. The app runs the 450
trees exported from Python ([`server/models/ride-signature.json`](../server/models/ride-signature.json))
on the same 60 features, computed in TypeScript
([`shared/analytics/ride-signature.ts`](../shared/analytics/ride-signature.ts)) and checked against
Python's feature by feature (`signature_fixture.py`).

| Off by, near-best fortnights (7 / 14 / 21 / 28 days) | You | 106 riders held out |
|---|---|---|
| **Trees reading each ride** | **3.4 / 3.7 / 4.0 / 4.2 %** | **4.8 / 5.0 / 5.4 / 5.7 %** |
| The same trees, on load alone | 3.8 / 4.0 / 4.1 / 4.3 % | 4.9 / 5.1 / 5.4 / 5.7 % |
| The fitness model's forecast (the app's 20-minute power) | 3.7 / 4.0 / 4.1 / 4.3 % | 5.2 / 5.5 / 5.8 / 6.1 % |
| The trees and the fitness model, averaged | 3.5 / 3.7 / 3.8 / 4.1 % | 4.9 / 5.1 / 5.5 / 5.8 % |

Cross-validated over all 424 riders (4-fold: every rider tested once, by trees that never saw them;
the differences are paired, on the same forecasts, with 95 % intervals from resampling riders),
in percentage points of error at 7 / 14 / 21 / 28 days:

| Against the same trees on load alone | |
|---|---|
| + power curve and NP | −0.08 / −0.07 / −0.06 / −0.05 (interval −0.13 to −0.03 at 7 days, −0.10 to +0.01 at 28) |
| + heart rate | −0.07 / −0.07 / −0.06 / −0.05 |
| + the best 10 minutes, and the heart rate it took (shipped) | **−0.09 / −0.09 / −0.08 / −0.08** (every interval below zero) |
| the best 10 minutes against everything before it | −0.02 / −0.02 / −0.02 / −0.02 (every interval below zero) |

What it showed:

1. **Reading each ride helps, a little.** About 0.1 points, one to four weeks out, on riders the
   trees never saw; 0.1–0.4 on you.
2. **Heart rate during the best 20 minutes added almost nothing over the power curve**, even for
   riders whose six-week best was ridden at under 90 % of their top heart rate, where a sub-maximal
   best should say most. Power per heart rate at a session's best 10 minutes added a little more.
   Heart rate on one ride is a weak signal: fatigue, heat and how the effort started move it too.
3. **Most of the trees' lead over the fitness model on unseen riders is how they're trained**
   (on fortnights ridden near one's best, reading the model's change): the same trees on load
   alone come within 0.1 points. The fitness model stays the main one in the app because it says
   what each ride did; the trees can't.
4. **What the trees lean on** (share of gain): load and recent bests 53 %, power curve and NP
   28 %, heart rate 20 %.

## Reproduce

```bash
pip install numpy scipy lightgbm torch chronos-forecasting
python3 ml/opendata_list.py gc/athletes.json            # every athlete file in the OSF project
python3 ml/opendata_fetch.py gc 800                     # a random 800 (seed 7), summaries only (with heart rate)
DB_PATH=data/real.db npx tsx ml/export-athlete.ts me    # your history, from the app's database
python3 ml/dataset.py gc/rides me dataset.pkl           # both as daily series
python3 ml/backtest.py dataset.pkl                      # persistence, previous model, fitness–fatigue, pooled, LightGBM
python3 ml/backtest2.py dataset.pkl results2.json --chronos   # + GRU (pretrained, fine-tuned), Chronos, near-best scoring
python3 ml/backtest3.py dataset.pkl results3.json       # frontier (quantile) versions
python3 ml/backtest4.py dataset.pkl results4.json       # with the fortnight's riding on the observation side
python3 ml/final.py dataset.pkl results-final.json      # the shipped model against the baselines
python3 ml/four_weeks.py dataset.pkl results-4wk.json  # one to four weeks ahead: anchors, blends, retrained trees
python3 ml/fit_prior.py dataset.pkl shared/analytics/fitness-prior.ts   # the prior, and the 7–28 day ranges the app ships
python3 ml/parity_fixture.py                            # the numbers the TypeScript port is tested against
python3 ml/ride_signature.py gc/rides me results-sig.json --save sig   # ride signatures: each feature set, validated
python3 ml/ride_signature.py gc/rides me --save sig --cv               # 4-fold over all 424, paired intervals
python3 ml/ride_signature.py gc/rides me --save sig --export server/models/ride-signature.json   # the trees the app runs
python3 ml/signature_fixture.py server/models/ride-signature.json server/ride-signature.fixture.json   # their parity numbers
```
