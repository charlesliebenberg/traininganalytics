"""
Four weeks ahead. TrainerRoad's planned TSS is only real for the next four weeks, so the app
forecasts no further than that. Which forecast is best 1 to 4 weeks out?

  persistence-6wk  the best 20 minutes of the last six weeks: nothing changes
  previous         the app's previous capacity model (long-term load)
  shipped          the fitness model as shipped, at its own level
  anchored-6wk     the shipped model's change from today, applied to the last six weeks' best
  anchored-decay   the same, applied to a best that fades at most 1 % a week (as the app's own FTP
                   estimate does): how the app uses the model, anchored to today's FTP
  blend            the geometric mean of shipped and persistence-6wk
  gbm              LightGBM (80th-percentile objective) on load, the plan ahead, recent bests and the
                   shipped model's change, trained on the 318 riders not held out

Scored as before: the best 20 minutes of the fortnight around the day, in fortnights ridden near
one's best, mean absolute %, at 7, 14, 21 and 28 days; on you (an origin every day) and on the
106 OpenData riders held out (an origin every week). As in every round, the load between the
forecast and the day is what was actually ridden: in the app, TrainerRoad's plan stands in for it.

  python3 ml/four_weeks.py <dataset.pkl> [results.json] [--ranges]

--ranges also measures the winner's error by horizon with 4-fold cross-validation over all 424
riders, as fit_prior.py does for the shipped model, and prints it in fitness-prior.ts's shape.
"""
from __future__ import annotations
import json, math, pickle, sys, time
import numpy as np

sys.path.insert(0, __file__.rsplit("/", 1)[0])
from dataset import Athlete  # noqa: E402,F401  (the pickle refers to it)
from backtest import FEATURES, Capacity, gbm_features, prepare  # noqa: E402
from backtest2 import near_best  # noqa: E402
from backtest3 import Persistence6  # noqa: E402
import backtest4 as b4  # noqa: E402
from fit_prior import TAUS, Shipped  # noqa: E402

H4 = (7, 14, 21, 28)


def samples4(p, first=180, step=7):
    n = len(p.y)
    for o in range(first, n - 8, step):
        if not np.isfinite(p.recent[o]):
            continue
        for h in H4:
            t = o + h
            if t + 8 < n and np.isfinite(p.y[t]):
                yield o, h


def best6(p, o):
    w = p.b20[max(0, o - 42):o]
    return float(np.nanmax(w)) if np.isfinite(w).any() else float("nan")


def decayed(p, o):
    """The best 20 minutes of the last 26 weeks, each faded 1 % a week since it was ridden."""
    lo = max(0, o - 182)
    w = p.b20[lo:o]
    if not np.isfinite(w).any():
        return float("nan")
    age = (o - np.arange(lo, o)) / 7.0
    return float(np.nanmax(w * 0.99 ** age))


class Shipped4(Shipped):
    def at(self, p, o, t):
        """The model fitted that morning (day o), read on day t."""
        f = self.fit(p, o)
        if f is None:
            return None
        _, t1, t2, beta, c = f
        beta = beta.copy()
        beta[3] = max(beta[3], 0.0)
        x = b4.design_o(p, t1, t2, self.dcache)[t].copy()
        s = self.standard(p, o)
        x[4], x[5] = math.log1p(s[0]), math.log1p(s[1])
        return float(math.exp(c + x @ beta))

    def predict(self, p, o, h):
        v = self.at(p, o, o + h)
        return v if v is not None else p.recent[o]


class Anchored:
    """The model's change from today, on an anchor read from the rides themselves."""

    def __init__(self, model, anchor, name):
        self.m, self.anchor, self.name = model, anchor, name

    def predict(self, p, o, h):
        a = self.anchor(p, o)
        if not np.isfinite(a):
            return self.m.predict(p, o, h)
        now, then = self.m.at(p, o, o), self.m.at(p, o, o + h)
        return a if now is None else a * then / now


class Blend:
    def __init__(self, a, b, name):
        self.a, self.b, self.name = a, b, name

    def predict(self, p, o, h):
        return math.sqrt(self.a.predict(p, o, h) * self.b.predict(p, o, h))


EXTRA = ["log_best6", "log_decayed", "model_change", "model_gap"]


def features(p, o, h, model, cache):
    base = gbm_features(p, o, h, cache)
    b6, dc = best6(p, o), decayed(p, o)
    now, then = model.at(p, o, o), model.at(p, o, o + h)
    change = math.log(then / now) if now and then else 0.0
    gap = math.log(now / b6) if now and np.isfinite(b6) and b6 > 0 else 0.0
    return np.concatenate([base, [math.log(b6) if np.isfinite(b6) else np.nan, math.log(dc) if np.isfinite(dc) else np.nan, change, gap]])


class GBM4:
    """LightGBM on the relative change from the last six weeks' best, at the 80th percentile."""

    name = "gbm"

    def __init__(self, train, model):
        import lightgbm as lgb
        self.model, self.cache = model, {}
        X, y = [], []
        for p in train:
            for o, h in samples4(p, step=7):
                b6 = best6(p, o)
                if not np.isfinite(b6):
                    continue
                X.append(features(p, o, h, model, self.cache))
                y.append(math.log(p.y[o + h]) - math.log(b6))
        self.booster = lgb.train(
            {"objective": "quantile", "alpha": 0.8, "learning_rate": 0.05, "num_leaves": 31, "min_data_in_leaf": 200, "feature_fraction": 0.8, "bagging_fraction": 0.8, "bagging_freq": 1, "verbose": -1},
            lgb.Dataset(np.array(X), np.array(y), feature_name=FEATURES + EXTRA),
            num_boost_round=500,
        )
        print(f"  gbm: {len(y)} training samples")

    def predict(self, p, o, h):
        b6 = best6(p, o)
        if not np.isfinite(b6):
            return self.model.predict(p, o, h)
        x = features(p, o, h, self.model, self.cache)[None, :]
        return float(b6 * math.exp(self.booster.predict(x)[0]))


def score(models, ps, step):
    out = {m.name: {"best": {h: [] for h in H4}, "all": {h: [] for h in H4}} for m in models}
    for p in ps:
        for o, h in samples4(p, step=step):
            y = p.y[o + h]
            nb = near_best(p, o + h)
            for m in models:
                v = m.predict(p, o, h)
                e = math.log(v / y) if v and v > 0 else float("nan")
                out[m.name]["all"][h].append(e)
                if nb:
                    out[m.name]["best"][h].append(e)
    return out


def table(res, title):
    print(f"\n{title}: off by, on average (mean absolute %, of the actual), near-best fortnights | all fortnights | median of actual against forecast, near-best")
    print(f"{'model':<16}" + "".join(f"{f'{h} d':>8}" for h in H4) + " |" + "".join(f"{f'{h} d':>8}" for h in H4) + " |" + "".join(f"{f'{h} d':>8}" for h in H4))
    pct = lambda es: 100 * float(np.nanmean(np.abs(np.expm1(np.array(es))))) if es else float("nan")
    for name, r in res.items():
        row = "".join(f"{pct(r['best'][h]):>7.1f}%" for h in H4) + " |" + "".join(f"{pct(r['all'][h]):>7.1f}%" for h in H4) + " |"
        row += "".join(f"{100 * float(np.nanmedian(np.expm1(-np.array(r['best'][h])))):>+7.1f}%" for h in H4)
        print(f"{name:<16}{row}")
    k = next(iter(res.values()))
    print(f"{'forecasts':<16}" + "".join(f"{len(k['best'][h]):>8}" for h in H4) + " |" + "".join(f"{len(k['all'][h]):>8}" for h in H4))


def summary(res):
    pct = lambda es: 100 * float(np.nanmean(np.abs(np.expm1(np.array(es))))) if es else None
    return {m: {s: {str(h): pct(r[s][h]) for h in H4} | {f"n{h}": len(r[s][h]) for h in H4} for s in r} for m, r in res.items()}


def ranges(gc, make):
    """The winner's error by horizon, 4-fold over all riders, as log(actual / forecast) quantiles."""
    order = np.random.default_rng(7).permutation(len(gc))
    errs = {h: [] for h in H4}
    for fold in range(4):
        test = [gc[i] for i in order[fold::4]]
        train = [gc[i] for k, i in enumerate(order) if k % 4 != fold]
        m = make(train)
        for p in test:
            for o, h in samples4(p, step=7):
                if near_best(p, o + h):
                    errs[h].append(math.log(p.y[o + h]) - math.log(m.predict(p, o, h)))
        print(f"  fold {fold}: {sum(len(v) for v in errs.values())} checked forecasts")
    return {str(h): {str(q): round(float(np.quantile(errs[h], q)), 4) for q in (0.1, 0.25, 0.5, 0.75, 0.9)} | {"n": len(errs[h])} for h in H4}


if __name__ == "__main__":
    t0 = time.time()
    b4.TAUS[:] = TAUS
    data = pickle.load(open(sys.argv[1], "rb"))
    out = next((a for a in sys.argv[2:] if not a.startswith("--")), None)
    gc = [prepare(a) for a in data["gc"]]
    me = prepare(data["me"])
    order = np.random.default_rng(7).permutation(len(gc))
    test = [gc[i] for i in order[: len(gc) // 4]]
    train = [gc[i] for i in order[len(gc) // 4:]]
    shipped = Shipped4(b4.pooled_prior_o(train))
    p6 = Persistence6()
    models = [p6, Capacity(), shipped, Anchored(shipped, best6, "anchored-6wk"), Anchored(shipped, decayed, "anchored-decay"), Blend(shipped, p6, "blend")]
    print(f"prior learned ({time.time() - t0:.0f}s); training the trees…")
    models.append(GBM4(train, shipped))
    print(f"trees trained ({time.time() - t0:.0f}s)")
    res_me = score(models, [me], step=1)
    table(res_me, "Me (an origin every day)")
    res_gc = score(models, test, step=7)
    table(res_gc, f"OpenData riders held out ({len(test)}, an origin every week)")
    print(f"\n({time.time() - t0:.0f}s)")
    if out:
        json.dump({"me": summary(res_me), "gc": summary(res_gc)}, open(out, "w"), indent=1)
    if "--ranges" in sys.argv:
        def make(tr):
            m = Shipped4(b4.pooled_prior_o(tr))
            return Anchored(m, decayed, "anchored-decay")
        print("\nranges for anchored-decay:")
        print(json.dumps(ranges(gc, make), indent=1))
