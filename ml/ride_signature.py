"""
Ride signatures: does what each ride shows (its power curve, its heart rate, its NP) tell
fitness better than the load it adds up to?

The shipped model reads each ride's power second by second, but only as load (TSS by the
intensity it was ridden at) and as its best 20 minutes. This asks whether a model that also reads
each ride's signature forecasts better, 1-4 weeks out:

  power curve   the best 5 s, 1, 5, 20 and 60 minutes of the last 2, 6 and 13 weeks, against the
                last six weeks' best 20 minutes (the curve's shape, and whether it's moving); the best
                10 minutes of the last 2 and 6 weeks (an interval session's best work: 5 x 10 minutes
                at threshold shows there, not in its best 20 minutes, which take in the recoveries)
  NP            the highest NP of a ride of an hour or more, 2 and 6 weeks
  heart rate    the heart rate during the best 5, 10 and 20 minutes (was the best a maximal effort?),
                the highest 20- and 5-minute heart rates, the power ridden per heart rate at the best
                10 and 20 minutes, efficiency factor (NP / average HR) against what the rider's own
                intensity would predict (aerobic fitness, read off easy rides as well as hard ones),
                and decoupling on long rides; heart rate as a share of the rider's highest
                1-minute heart rate of the year
  load          what the trees had before: fitness and fatigue by intensity, recent bests, days
                since the best, the shipped model's change, and the riding ahead (in the app,
                TrainerRoad's plan)

Gradient-boosted trees (LightGBM) on each feature set, trained on fortnights ridden near one's best
(L1, the log of the best 20 minutes against the six-week best; a correction to the shipped forecast
was tried too, and the 80th percentile of all fortnights before it). Trained on the 318 OpenData
riders not held out (with their heart rate, as GoldenCheetah's metrics carry it), chosen on a quarter
of those, and scored as every round has been: the best 20 minutes of the fortnight around the day,
in fortnights ridden near one's best, mean absolute %, at 7, 14, 21 and 28 days, on you (an origin
every day) and on the 106 riders held out (an origin every week). Then cross-validated over all 424
(--cv: every rider tested once, by trees that never saw them, with paired 95 % intervals), and the
app's trees exported (--export: trained on all 424, 150 rounds, three seeds averaged).

  python3 ml/ride_signature.py <opendata rides dir> <your export dir> [results.json] [--save dir] [--cv | --export model.json]
"""
from __future__ import annotations
import gzip, json, math, os, sys, time
import numpy as np

sys.path.insert(0, __file__.rsplit("/", 1)[0])
from dataset import Athlete, build, _num  # noqa: E402
from backtest import FEATURES, prepare  # noqa: E402
from backtest2 import near_best  # noqa: E402
import backtest4 as b4  # noqa: E402
from fit_prior import TAUS  # noqa: E402
import four_weeks as fw  # noqa: E402

MMP = (5, 15, 30, 60, 120, 180, 300, 480, 600, 900, 1200, 1800, 2700, 3600)
HRP = (60, 120, 180, 300, 480, 600, 1200)
HRA = (60, 300, 600, 1200)
H4 = fw.H4


class Sig:
    """What each day's rides showed, beyond their load: one row per day, as dataset.build() counts days."""

    def __init__(self, n):
        self.mmp = np.full((n, len(MMP)), np.nan)    # the day's best power at MMP
        self.npx = np.full((n, 2), np.nan)           # the day's highest NP, rides of 20+ and 60+ minutes
        self.hrp = np.full((n, len(HRP)), np.nan)    # the day's best average heart rate at HRP
        self.hra = np.full((n, len(HRA)), np.nan)    # heart rate during the day's best power at HRA
        self.rides = []                              # (day, EF, NP, decoupling, seconds) of rides with power and HR


def bike(rides):
    """The rides dataset.build() reads: rides with power long enough for a 20-minute best."""
    return [r for r in rides if r.get("date") and (r.get("sport") in ("Bike", "", None, "ride")) and r.get("best") and _num((r["best"] or {}).get("1200") or (r["best"] or {}).get(1200))]


def signature(rides, a: Athlete) -> Sig:
    n = len(a.load)
    s = Sig(n)
    for r in bike(rides):
        d = int((np.datetime64(r["date"][:10]) - a.start).astype(int))
        if not 0 <= d < n:
            continue
        best = r.get("best") or {}
        got = lambda m, k: _num(m.get(str(k), m.get(k)))
        for j, dur in enumerate(MMP):
            v = got(best, dur)
            if v and 30 < v < 2500 and not v <= s.mmp[d, j]:
                s.mmp[d, j] = v
                if dur in HRA:
                    h = got(r.get("hra") or {}, dur)
                    s.hra[d, HRA.index(dur)] = h if h and 60 < h < 230 else np.nan
        for j, dur in enumerate(HRP):
            h = got(r.get("hrp") or {}, dur)
            if h and 60 < h < 230 and not h <= s.hrp[d, j]:
                s.hrp[d, j] = h
        t, npw, hr = _num(r.get("t")) or 0.0, _num(r.get("np")), _num(r.get("hr"))
        if npw and 30 < npw < 800:
            if t >= 1200 and not npw <= s.npx[d, 0]:
                s.npx[d, 0] = npw
            if t >= 3600 and not npw <= s.npx[d, 1]:
                s.npx[d, 1] = npw
            if hr and 70 < hr < 210 and t >= 1800:
                dec = _num(r.get("dec"))
                s.rides.append((d, npw / hr, npw, dec if dec is not None and -30 < dec < 60 else np.nan, t))
    s.rides = np.array(s.rides, dtype=float).reshape(-1, 5)
    return s


def nanmax(w):
    return float(np.nanmax(w)) if w.size and np.isfinite(w).any() else np.nan


SIG_CURVE = [f"c{d}_{w}" for d in (5, 60, 300, 1200, 3600) for w in (14, 42, 90)] + ["np60_14", "np60_42", "np20_42", "hard42"]
SIG_HR = ["hr_at20", "hr_at5", "hr_at20_14", "hrp20", "hrp5", "w_per_hr20", "ef14", "ef42", "ef_slope", "dec42", "hr_share"]
# ten minutes: an interval session's best work (5 x 10 minutes at threshold shows here, not in its best 20 minutes, which take
# in the recoveries), and the heart rate it took: the most power per heart rate at a best 10 minutes, 6 and 2 weeks
SIG_TEN = ["c600_14", "c600_42", "hr_at10", "w_per_hr10", "w_per_hr10_14", "w_per_hr20_14"]


def anchor(p, o: int) -> float:
    """The last six weeks' best 20 minutes; without one, the best of the last 28 (else 90) days."""
    b6 = fw.best6(p, o)
    return b6 if np.isfinite(b6) else float(p.recent[o])


def sig_features(s: Sig, p, o: int) -> np.ndarray:
    """Everything known the morning of day o, scaled to the last six weeks' best 20 minutes."""
    b6 = anchor(p, o)
    lb = math.log(b6) if np.isfinite(b6) and b6 > 0 else np.nan
    rel = lambda v: math.log(v) - lb if np.isfinite(v) and v > 0 and np.isfinite(lb) else np.nan
    out = []
    for dur in (5, 60, 300, 1200, 3600):
        j = MMP.index(dur)
        for w in (14, 42, 90):
            out.append(rel(nanmax(s.mmp[max(0, o - w):o, j])))
    out += [rel(nanmax(s.npx[max(0, o - 14):o, 1])), rel(nanmax(s.npx[max(0, o - 42):o, 1])), rel(nanmax(s.npx[max(0, o - 42):o, 0]))]
    w20 = s.mmp[max(0, o - 42):o, MMP.index(1200)]
    out.append(float(np.sum(w20 >= 0.9 * b6)) if np.isfinite(b6) else np.nan)

    # heart rate, as a share of the year's highest 1-minute heart rate
    top = nanmax(s.hrp[max(0, o - 365):o, 0])
    share = lambda h: h / top if np.isfinite(h) and np.isfinite(top) and top > 0 else np.nan

    def hr_at(dur, w):
        seg = s.mmp[max(0, o - w):o, MMP.index(dur)]
        if not np.isfinite(seg).any():
            return np.nan
        return share(s.hra[max(0, o - w) + int(np.nanargmax(seg)), HRA.index(dur)])

    out += [hr_at(1200, 42), hr_at(300, 42), hr_at(1200, 14)]
    out += [share(nanmax(s.hrp[max(0, o - 42):o, HRP.index(1200)])), share(nanmax(s.hrp[max(0, o - 42):o, HRP.index(300)]))]
    # the most power per heart rate at a best 20 minutes: a sub-maximal best still says something
    lo = max(0, o - 42)
    p20, h20 = s.mmp[lo:o, MMP.index(1200)], s.hra[lo:o, HRA.index(1200)]
    ok = np.isfinite(p20) & np.isfinite(h20)
    out.append(float(np.max(np.log(p20[ok] / b6) - np.log(h20[ok] / top))) if ok.any() and np.isfinite(top) and np.isfinite(b6) else np.nan)
    # efficiency factor against the rider's own intensity: log EF = a + b * (NP / threshold) over the year
    R = s.rides
    yr = R[(R[:, 0] >= o - 365) & (R[:, 0] < o)] if len(R) else R
    ef14 = ef42 = slope = np.nan
    if len(yr) >= 15:
        f = p.a.ftp[yr[:, 0].astype(int)]
        x, y = yr[:, 2] / f, np.log(yr[:, 1])
        good = np.isfinite(x) & np.isfinite(y)
        if good.sum() >= 15 and np.ptp(x[good]) > 0.05:
            b, a = np.polyfit(x[good], y[good], 1)
            res = y - (a + b * x)
            slope = b
            for w, k in ((14, 0), (42, 1)):
                m = good & (yr[:, 0] >= o - w)
                if m.sum() >= 2:
                    if k == 0:
                        ef14 = float(np.median(res[m]))
                    else:
                        ef42 = float(np.median(res[m]))
    out += [ef14, ef42, slope]
    long = R[(R[:, 0] >= o - 42) & (R[:, 0] < o) & (R[:, 4] >= 4500)] if len(R) else R
    dd = long[:, 3][np.isfinite(long[:, 3])] if len(long) else np.array([])
    out.append(float(np.median(dd)) if len(dd) >= 2 else np.nan)
    rode = np.isfinite(s.mmp[lo:o, MMP.index(1200)]).sum()
    withhr = len(np.unique(R[(R[:, 0] >= lo) & (R[:, 0] < o), 0])) if len(R) else 0
    out.append(withhr / rode if rode else np.nan)

    # ten minutes (SIG_TEN)
    j10 = MMP.index(600)
    out += [rel(nanmax(s.mmp[max(0, o - 14):o, j10])), rel(nanmax(s.mmp[max(0, o - 42):o, j10])), hr_at(600, 42)]

    def w_per_hr(dur, w):
        a = max(0, o - w)
        pw, hh = s.mmp[a:o, MMP.index(dur)], s.hra[a:o, HRA.index(dur)]
        ok = np.isfinite(pw) & np.isfinite(hh)
        return float(np.max(np.log(pw[ok] / b6) - np.log(hh[ok] / top))) if ok.any() and np.isfinite(top) and np.isfinite(b6) else np.nan

    out += [w_per_hr(600, 42), w_per_hr(600, 14), w_per_hr(1200, 14)]
    return np.array(out, dtype=float)


# ---------- one table of every forecast to make ----------
class Geo:
    """The shipped forecast of the 20 minutes ridden in a hard fortnight: the model's change, on a level halfway
    between the last six weeks' best and the model's own."""

    name = "shipped"

    def __init__(self, m):
        self.m = m

    def predict(self, p, o, h):
        a = fw.best6(p, o)
        now, then = self.m.at(p, o, o), self.m.at(p, o, o + h)
        if now is None:
            return a if np.isfinite(a) else p.recent[o]
        if not np.isfinite(a):
            return then
        return math.sqrt(a * now) * then / now


OLD = FEATURES + fw.EXTRA
COLS = OLD + SIG_CURVE + SIG_HR + SIG_TEN


def table_of(ps, sigs, shipped, step):
    """Rows of (rider, origin, horizon): features, the target, the baselines, and what to score them on."""
    rows, X = [], []
    cache = {}
    geo = Geo(shipped)
    for i, (p, s) in enumerate(zip(ps, sigs)):
        by_o = {}
        load = p.a.load
        for o, h in fw.samples4(p, step=step):
            b6 = anchor(p, o)
            if o not in by_o:
                by_o[o] = sig_features(s, p, o)
            x = np.concatenate([fw.features(p, o, h, shipped, cache), by_o[o]])
            past, ahead = load[max(0, o - 42):o].mean(), load[o:o + 14].mean()
            brk = past > 20 and ahead < 0.4 * past
            hr = bool(by_o[o][len(SIG_CURVE) + SIG_HR.index("hr_share")] >= 0.5)   # heart rate on at least half the days ridden in the last six weeks
            rows.append((i, o, h, p.y[o + h], b6, geo.predict(p, o, h), near_best(p, o + h), brk, hr))
            X.append(x)
    R = np.array(rows, dtype=float)
    return {"rider": R[:, 0].astype(int), "o": R[:, 1].astype(int), "h": R[:, 2].astype(int), "y": R[:, 3], "b6": R[:, 4], "geo": R[:, 5],
            "near": R[:, 6].astype(bool), "brk": R[:, 7].astype(bool), "hr": R[:, 8].astype(bool), "X": np.array(X, dtype=float)}


def subset(T, m):
    return {k: (v[m] if isinstance(v, np.ndarray) else v) for k, v in T.items()}


# ---------- the trees ----------
PARAMS = {"learning_rate": 0.05, "num_leaves": 31, "min_data_in_leaf": 200, "feature_fraction": 0.8, "bagging_fraction": 0.8, "bagging_freq": 1, "verbose": -1, "num_threads": 4, "seed": 7}
WAYS = {
    "near": dict(objective="l1", near=True, base="b6"),
    "fix": dict(objective="l1", near=True, base="geo"),
}
SETS = {"load": OLD, "curve": OLD + SIG_CURVE, "signature": OLD + SIG_CURVE + SIG_HR, "intervals": COLS}


def fit_trees(T, cols, way, rounds, seed=7):
    import lightgbm as lgb
    w = WAYS[way]
    m = T["near"] if w["near"] else np.ones(len(T["y"]), bool)
    idx = [COLS.index(c) for c in cols]
    y = np.log(T["y"][m]) - np.log(T[w["base"]][m])
    params = PARAMS | {"objective": w["objective"], "seed": seed} | ({"alpha": w["alpha"]} if "alpha" in w else {})
    return lgb.train(params, lgb.Dataset(T["X"][m][:, idx], y, feature_name=cols), num_boost_round=rounds)


def forecast(booster, T, cols, way, rounds=None):
    idx = [COLS.index(c) for c in cols]
    return T[WAYS[way]["base"]] * np.exp(booster.predict(T["X"][:, idx], num_iteration=rounds))


def pct(pred, T, m):
    """Off by, on average, as a share of what was ridden (as every round before)."""
    m = m & np.isfinite(pred) & (pred > 0)
    return 100 * float(np.mean(np.abs(pred[m] / T["y"][m] - 1))) if m.any() else float("nan")


def personal(pred, T, k=10.0, span=365):
    """Each rider's own offset, learned as they go: the median miss of the forecasts already checked (their fortnight
    known to be near-best, which takes 8 weeks after it), over the last year, shrunk toward none."""
    out = pred.copy()
    for r in np.unique(T["rider"]):
        idx = np.where(T["rider"] == r)[0]
        o, h, near = T["o"][idx], T["h"][idx], T["near"][idx]
        e = np.log(T["y"][idx] / pred[idx])
        known = o + h + 57
        for a, i in enumerate(idx):
            m = near & (known <= o[a]) & (o >= o[a] - span)
            if m.any():
                n = m.sum()
                out[i] = pred[i] * math.exp(float(np.median(e[m])) * n / (n + k))
    return out


def scores(preds, T, where="near"):
    out = {}
    for name, v in preds.items():
        out[name] = {}
        for h in H4:
            m = T["near"] & (T["h"] == h)
            if where == "brk":
                m &= T["brk"]
            elif where == "hr":
                m &= T["hr"]
            out[name][h] = pct(v, T, m)
    n = {h: int((T["near"] & (T["h"] == h) & (T["brk"] if where == "brk" else T["hr"] if where == "hr" else True)).sum()) for h in H4}
    return out, n


def show(title, res, n):
    print(f"\n{title}: off by, on average, near-best fortnights at " + " / ".join(f"{h}" for h in H4) + " days")
    for name, r in res.items():
        print(f"  {name:<22}" + "".join(f"{r[h]:>7.1f}%" for h in H4))
    print(f"  {'forecasts':<22}" + "".join(f"{n[h]:>8}" for h in H4))


def export_trees(booster, cols, way, meta) -> dict:
    """The trees as flat arrays for the app (shared/analytics/ride-signature.ts): per tree, for each split its feature,
    threshold, missing-value handling (0 none: NaN reads as 0; 2 NaN: goes the default way) and default side, and its
    children (a negative child ~i is leaf i)."""
    trees = []
    for info in booster.dump_model()["tree_info"]:
        f, t, m, dl, l, r, v = [], [], [], [], [], [], []

        def walk(n):
            if "leaf_value" in n:
                v.append(n["leaf_value"])
                return ~(len(v) - 1)
            i = len(f)
            assert n["decision_type"] == "<=" and n["missing_type"] in ("None", "Zero", "NaN")
            f.append(n["split_feature"]); t.append(float(n["threshold"])); m.append({"None": 0, "Zero": 1, "NaN": 2}[n["missing_type"]]); dl.append(int(n["default_left"]))
            l.append(0); r.append(0)
            l[i] = walk(n["left_child"])
            r[i] = walk(n["right_child"])
            return i

        root = walk(info["tree_structure"])
        trees.append({"f": f, "t": t, "m": m, "dl": dl, "l": l, "r": r, "v": [float(f"{x:.9g}") for x in v]} if root >= 0 else {"f": [], "t": [], "m": [], "dl": [], "l": [], "r": [], "v": [float(f"{v[0]:.9g}")]})
    return {"features": cols, "base": WAYS[way]["base"], **meta, "trees": trees}


def predict_exported(model, x) -> float:
    """The app's evaluation of the exported trees, in Python: the parity check for export_trees."""
    out = 0.0
    for tr in model["trees"]:
        if not tr["f"]:
            out += tr["v"][0]
            continue
        i = 0
        while True:
            v = x[tr["f"][i]]
            if math.isnan(v) and tr["m"][i] != 2:
                v = 0.0
            if (tr["m"][i] == 1 and abs(v) <= 1e-35) or (tr["m"][i] == 2 and math.isnan(v)):
                nxt = tr["l"][i] if tr["dl"][i] else tr["r"][i]
            else:
                nxt = tr["l"][i] if v <= tr["t"][i] else tr["r"][i]
            if nxt < 0:
                out += tr["v"][~nxt]
                break
            i = nxt
    return out


def cross_validate(T_train, T_test, T_me, way="near", rounds=None, seeds=(7, 8, 9), folds=4):
    """Every rider tested once, by trees that never saw them (4-fold over all 424), each feature set averaged over
    three seeds; and you, by trees trained on all 424. Differences between feature sets on the same forecasts, with
    95 % intervals from resampling riders."""
    rounds = rounds or SHIP["rounds"]
    # one table of all 424 (the held-out riders numbered after the rest); flags stay flags
    T = {k: np.concatenate([v, T_test[k] + T_train["rider"].max() + 1 if k == "rider" else T_test[k]]) for k, v in T_train.items()}
    assert T["near"].dtype == bool and T["brk"].dtype == bool
    riders = np.unique(T["rider"])
    order = np.random.default_rng(7).permutation(riders)
    P = {name: np.full(len(T["y"]), np.nan) for name in SETS}
    for k in range(folds):
        test = np.isin(T["rider"], order[k::folds])
        fit = subset(T, ~test)
        tst = subset(T, test)
        for name, cols in SETS.items():
            P[name][test] = np.exp(np.mean([np.log(forecast(fit_trees(fit, cols, way, rounds, seed), tst, cols, way)) for seed in seeds], axis=0))
        print(f"  fold {k + 1} of {folds}")
    P["shipped"] = T["geo"]
    PM = {name: np.exp(np.mean([np.log(forecast(fit_trees(T, cols, way, rounds, seed), T_me, cols, way)) for seed in seeds], axis=0)) for name, cols in SETS.items()}
    PM["shipped"] = T_me["geo"]
    for name in SETS:
        PM[f"{name} + shipped"] = np.sqrt(PM[name] * T_me["geo"])
        P[f"{name} + shipped"] = np.sqrt(P[name] * T["geo"])
    sig = T["X"][:, COLS.index("hr_at20")]
    out = {}
    for title, Q, TT, extra in (("all 424 riders, each tested once (4-fold)", P, T, None),
                                 ("424 riders, their 6-week best ridden at under 90 % of their top heart rate", P, T, (sig < 0.9)),
                                 ("424 riders, their 6-week best ridden at 90 %+ of their top heart rate", P, T, (sig >= 0.9)),
                                 ("you, by trees trained on all 424", PM, T_me, None)):
        TT2 = TT if extra is None else subset(TT, extra)
        Q2 = Q if extra is None else {k: v[extra] for k, v in Q.items()}
        r, n = scores(Q2, TT2)
        show(title, r, n)
        out[title] = {"mae": r, "n": n}
    # does reading the rides help? the same forecasts, with and without, by horizon (95 % interval over riders)
    rng = np.random.default_rng(1)
    print("\nreading the rides, against load alone (and ten minutes against the rest; percentage points of error, negative is better, 95 % interval over riders):")
    for name, ref in (("curve", "load"), ("signature", "load"), ("intervals", "load"), ("intervals", "signature")):
        row = []
        for h in H4:
            m = T["near"] & (T["h"] == h)
            d = np.abs(P[name][m] / T["y"][m] - 1) - np.abs(P[ref][m] / T["y"][m] - 1)
            r = T["rider"][m]
            ur = np.unique(r)
            sums = np.array([d[r == u].sum() for u in ur]); cnt = np.array([(r == u).sum() for u in ur])
            boot = [sums[i].sum() / cnt[i].sum() for i in (rng.integers(0, len(ur), len(ur)) for _ in range(1000))]
            row.append((100 * d.mean(), 100 * np.percentile(boot, 2.5), 100 * np.percentile(boot, 97.5)))
        print(f"  {name + ' - ' + ref:<22}" + "  ".join(f"{h} d {a:+.2f} ({lo:+.2f} to {hi:+.2f})" for h, (a, lo, hi) in zip(H4, row)))
        out[f"{name} - {ref}"] = {str(h): [round(x, 3) for x in v] for h, v in zip(H4, row)}
    return out


SHIP = {"set": "intervals", "way": "near", "rounds": 150, "seeds": (7, 8, 9)}


def final(T_train, T_test, T_me, path):
    """What the app runs: the trees on every feature (load, power curve, NP, heart rate, ten minutes), 150 rounds (the
    fewest within reach of the best in 4-fold cross-validation over all 424 riders: 100-800 were within 0.07 points),
    three seeds averaged, trained on all 424. Measured as the app shows it: on the 106 held out (trees trained on the
    other 318) and on you."""
    cols, way, rounds, seeds = SETS[SHIP["set"]], SHIP["way"], SHIP["rounds"], SHIP["seeds"]
    T_all = {k: np.concatenate([v, T_test[k] + T_train["rider"].max() + 1 if k == "rider" else T_test[k]]) for k, v in T_train.items()}
    held = [fit_trees(T_train, cols, way, rounds, seed) for seed in seeds]
    ship = [fit_trees(T_all, cols, way, rounds, seed) for seed in seeds]
    avg = lambda bs, T: np.exp(np.mean([np.log(forecast(b, T, cols, way)) for b in bs], axis=0))
    r1 = lambda x: round(x, 1)
    err = {}
    for who, bs, T in (("others", held, T_test), ("me", ship, T_me)):
        P = {"trees": avg(bs, T), "shipped": T["geo"]}
        P["both"] = np.sqrt(P["trees"] * P["shipped"])
        res, n = scores(P, T)
        show(f"as shipped: {'106 held out (trees trained on the other 318)' if who == 'others' else 'you (trees trained on all 424)'}", res, n)
        err[who] = {k: [r1(res[k][h]) for h in H4] for k in P}
    gain = {c: 0.0 for c in cols}
    for b in ship:
        for c, g in zip(cols, b.feature_importance("gain")):
            gain[c] += g
    tot = sum(gain.values())
    fam = {"load": OLD, "curve": SIG_CURVE + SIG_TEN[:2], "heart": SIG_HR + SIG_TEN[2:]}
    fam = {k: [c for c in v if c in cols] for k, v in fam.items()}
    meta = {"rounds": rounds, "seeds": len(seeds), "riders": int(len(np.unique(T_all["rider"]))), "error": err,
            "families": {k: round(100 * sum(gain[c] for c in v) / tot) for k, v in fam.items()}}
    # one forest: each seed's trees, their leaves a third as much
    model = {"features": cols, "base": WAYS[way]["base"], **meta, "trees": []}
    for b in ship:
        part = export_trees(b, cols, way, {})["trees"]
        for t in part:
            t["v"] = [float(f"{x / len(ship):.9g}") for x in t["v"]]
        model["trees"] += part
    X = T_me["X"][:, [COLS.index(c) for c in cols]]
    raw = np.mean([b.predict(X) for b in ship], axis=0)
    worst = max(abs(predict_exported(model, X[i]) - raw[i]) for i in range(len(X)))
    assert worst < 1e-6, worst
    json.dump(model, open(path, "w"), separators=(",", ":"))
    print(f"\nexported {len(model['trees'])} trees to {path} ({os.path.getsize(path) / 1024:.0f} KB); largest difference from LightGBM on your {len(X)} forecasts: {worst:.1e}")
    return model


def importance(booster, cols, k=15):
    g = booster.feature_importance("gain")
    order = np.argsort(-g)
    tot = g.sum()
    return [(cols[i], round(100 * g[i] / tot, 1)) for i in order[:k]]


if __name__ == "__main__":
    t0 = time.time()
    b4.TAUS[:] = TAUS
    args = sys.argv[1:]
    save = export = None
    if "--save" in args:
        k = args.index("--save")
        save = args[k + 1]
        args = args[:k] + args[k + 2:]
    if "--export" in args:
        k = args.index("--export")
        export = args[k + 1]
        args = args[:k] + args[k + 2:]
    gc_dir, me_dir = args[0], args[1]
    out = args[2] if len(args) > 2 else None

    athletes, sigs = [], []
    for name in sorted(os.listdir(gc_dir)):
        if not name.endswith(".json.gz"):
            continue
        try:
            j = json.load(gzip.open(os.path.join(gc_dir, name), "rt"))
        except Exception:
            continue
        a = build(j["rides"], j["id"], j.get("yob"), j.get("gender"))
        if a is not None:
            athletes.append(a)
            sigs.append(signature(j["rides"], a))
    rides = json.load(open(os.path.join(me_dir, "rides.json")))
    for r in rides:
        r["best"] = {str(k): v for k, v in (r.get("best") or {}).items()}
    me_a = build(rides, "me")
    me_s = signature(rides, me_a)
    gc = [prepare(a) for a in athletes]
    me = prepare(me_a)
    print(f"{len(gc)} OpenData riders; {sum(len(s.rides) for s in sigs)} of their rides with power and heart rate; you: {len(me_s.rides)} ({time.time() - t0:.0f}s)")

    # the same split as every round before: seed 7, a quarter held out
    order = np.random.default_rng(7).permutation(len(gc))
    test_i = sorted(order[: len(gc) // 4])
    train_i = [i for i in order[len(gc) // 4:]]
    shipped = fw.Shipped4(b4.pooled_prior_o([gc[i] for i in train_i]))
    cached = os.path.join(save, "tables.pkl") if save else None
    if cached and os.path.exists(cached):
        import pickle
        T_train, T_test, T_me = pickle.load(open(cached, "rb"))
    else:
        T_train = table_of([gc[i] for i in train_i], [sigs[i] for i in train_i], shipped, step=7)
        T_test = table_of([gc[i] for i in test_i], [sigs[i] for i in test_i], shipped, step=7)
        T_me = table_of([me], [me_s], shipped, step=1)
        if cached:
            import pickle
            os.makedirs(save, exist_ok=True)
            pickle.dump((T_train, T_test, T_me), open(cached, "wb"))
    print(f"tables: {len(T_train['y'])} training, {len(T_test['y'])} held out, {len(T_me['y'])} yours ({time.time() - t0:.0f}s)")

    if export:
        final(T_train, T_test, T_me, export)
        sys.exit(0)
    if "--cv" in sys.argv:
        res = cross_validate(T_train, T_test, T_me)
        if out:
            json.dump(res, open(out, "w"), indent=1)
        print(f"\n({time.time() - t0:.0f}s)")
        sys.exit(0)

    # choose how to train and for how long on a quarter of the training riders
    riders = np.unique(T_train["rider"])
    val_r = set(np.random.default_rng(11).choice(riders, len(riders) // 4, replace=False).tolist())
    vm = np.array([r in val_r for r in T_train["rider"]])
    T_fit, T_val = subset(T_train, ~vm), subset(T_train, vm)
    chosen = {}
    mean = lambda P, T: float(np.mean(list(scores({"m": P}, T)[0]["m"].values())))
    print("\nvalidation (a quarter of the training riders), mean over 7-28 days, near-best:")
    for sname, cols in SETS.items():
        for way in WAYS:
            bst = fit_trees(T_fit, cols, way, 1600)
            vals = {rounds: mean(forecast(bst, T_val, cols, way, rounds), T_val) for rounds in (100, 200, 400, 800, 1200, 1600)}
            r = min(vals, key=vals.get)
            print(f"  {sname:<10} {way:<5} " + "  ".join(f"{k}: {v:.2f}%" for k, v in vals.items()))
            if sname not in chosen or vals[r] < chosen[sname][0]:
                chosen[sname] = (vals[r], way, r)
    print(f"  shipped {mean(T_val['geo'], T_val):.2f}%, persistence-6wk {mean(T_val['b6'], T_val):.2f}%")
    print("  chosen: " + ", ".join(f"{k} {w} {r} rounds" for k, (_, w, r) in chosen.items()))

    boosters = {}
    for sname, cols in SETS.items():
        _, way, rounds = chosen[sname]
        boosters[sname] = (fit_trees(T_train, cols, way, rounds), cols, way, rounds)
    if save:
        import pickle
        os.makedirs(save, exist_ok=True)
        pickle.dump({"boosters": {k: (b.model_to_string(), c, w, r) for k, (b, c, w, r) in boosters.items()}, "prior": shipped.prior}, open(os.path.join(save, "ride_signature.pkl"), "wb"))

    def predictions(T):
        P = {"persistence-6wk": T["b6"], "shipped": T["geo"]}
        for sname, (bst, cols, way, _) in boosters.items():
            P[f"trees: {sname}"] = forecast(bst, T, cols, way)
        P["trees: signature + shipped"] = np.sqrt(P["trees: signature"] * T["geo"])
        P["trees: curve + shipped"] = np.sqrt(P["trees: curve"] * T["geo"])
        P["shipped, own offset"] = personal(T["geo"], T)
        P["trees: signature, own offset"] = personal(P["trees: signature"], T)
        return P

    preds_test, preds_me = predictions(T_test), predictions(T_me)
    results = {}
    for title, P, T in (("OpenData riders held out (106, an origin every week)", preds_test, T_test), ("You (an origin every day)", preds_me, T_me)):
        for where, sub in (("near", "all near-best"), ("brk", "just before a break"), ("hr", "with heart rate recorded")):
            r, n = scores(P, T, where)
            show(f"{title}, {sub}", r, n)
            results[f"{title.split(' (')[0]} | {sub}"] = {"mae": r, "n": n}
    me26 = T_me["o"] >= int((np.datetime64("2026-01-01") - me_a.start).astype(int))
    r, n = scores({k: v[me26] for k, v in preds_me.items()}, subset(T_me, me26))
    show("You, 2026 only", r, n)
    results["You | 2026"] = {"mae": r, "n": n}
    sb, scols, _, _ = boosters["signature"]
    gain = dict(zip(scols, sb.feature_importance("gain")))
    tot = sum(gain.values())
    fam = {"load and recent bests": OLD, "power curve and NP": SIG_CURVE, "heart rate": SIG_HR}
    print("\nwhat the signature trees lean on (share of gain): " + ", ".join(f"{k} {100 * sum(gain[c] for c in v) / tot:.0f}%" for k, v in fam.items()))
    print(" ", importance(sb, scols, 20))
    print(f"\n({time.time() - t0:.0f}s)")
    if out:
        json.dump({"chosen": {k: list(v) for k, v in chosen.items()}, "results": results, "importance": importance(sb, scols, 30)}, open(out, "w"), indent=1)
