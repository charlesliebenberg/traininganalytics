"""
Round four: separate how fit you are from whether you showed it.

The best 20 minutes of a fortnight is only as high as the hardest riding in it. Fitted to it
directly, a fitness-fatigue model reads "rode a lot this week" as a boost (that's when the big
efforts happen) — so its fatigue term turns positive, and a taper would look like losing power.

Here the fortnight's riding is part of the model's observation side: how many days were ridden
and how many had real work at threshold or above (25+ TSS of it). Those are known ahead from the
plan (in production, TrainerRoad's). Capacity is then read at a standard fortnight — eight days
ridden, three of them hard — so it means "what you'd do when you go for it", and fatigue is free
to take power away, as it does.
"""
from __future__ import annotations
import json, math, pickle, sys
import numpy as np

sys.path.insert(0, __file__.rsplit("/", 1)[0])
from dataset import Athlete  # noqa: E402,F401
from backtest import Capacity, Persistence, Prepared, band_groups, kernel, prepare, samples, weighted_ridge  # noqa: E402
from backtest2 import score, table  # noqa: E402
from backtest3 import Persistence6, PooledFrontier, wquantile  # noqa: E402

TAUS = [(28, 7), (28, 11), (42, 7), (42, 11), (42, 15), (63, 7), (63, 11), (63, 15)]
STANDARD = (8, 3)  # days ridden, hard days, in the fortnight


def opportunity(p: Prepared):
    """Days ridden and hard days in the fortnight around each day."""
    g = band_groups(p.a.bands)
    rode = (p.a.load > 5).astype(float)
    hard = ((g[:, 1] + g[:, 2]) >= 25).astype(float)
    k = np.ones(15)
    return np.convolve(rode, k, "same"), np.convolve(hard, k, "same")


def design_o(p: Prepared, t1, t2, cache):
    key = (id(p), t1, t2)
    if key not in cache:
        g = band_groups(p.a.bands)
        fit = np.column_stack([kernel(g[:, k], t1) for k in range(3)]) / 1000.0
        fat = kernel(p.a.load, t2)[:, None] / 1000.0
        r, h = opportunity(p)
        cache[key] = np.column_stack([fit, -fat, np.log1p(r), np.log1p(h)])
    return cache[key]


def pooled_prior_o(train):
    prior = {}
    cache = {}
    for t1, t2 in TAUS:
        XX, YY = [], []
        for p in train:
            idx = np.arange(60, len(p.y))
            idx = idx[np.isfinite(p.y[idx])]
            if len(idx) < 30:
                continue
            X = design_o(p, t1, t2, cache)[idx]
            y = np.log(p.y[idx])
            XX.append(X - X.mean(0)); YY.append(y - y.mean())
        X = np.vstack(XX); y = np.concatenate(YY)
        prior[(t1, t2)] = np.linalg.solve(X.T @ X + 1e-3 * len(y) * np.eye(X.shape[1]), X.T @ y)
    return prior


class Opportunity:
    """Pooled frontier with the fortnight's riding on the observation side."""

    def __init__(self, prior, q=0.85, strength=4.0, half_life=180.0, read="actual", name=None):
        self.prior, self.q, self.k, self.hl, self.read = prior, q, strength, half_life, read
        self.name = name or f"opportunity-{read}"
        self.cache, self.dcache = {}, {}

    def fit(self, p, o):
        key = (id(p), o // 28)
        if key in self.cache:
            return self.cache[key]
        idx = np.arange(60, max(60, o - 8))
        idx = idx[np.isfinite(p.y[idx])]
        best = None
        if len(idx) >= 20:
            w = np.exp(-(o - idx) / 365.0)
            wl = np.exp(-(o - idx) / self.hl)
            for (t1, t2), pr in self.prior.items():
                X = design_o(p, t1, t2, self.dcache)[idx]
                y = np.log(p.y[idx])
                beta, c, loss = weighted_ridge(X, y, w, 1e-3, pr, self.k)
                if best is None or loss < best[0]:
                    best = (loss, t1, t2, beta, wquantile(y - X @ beta, wl, self.q))
        self.cache[key] = best
        return best

    def predict(self, p, o, h):
        f = self.fit(p, o)
        if f is None:
            return p.recent[o]
        _, t1, t2, beta, c = f
        x = design_o(p, t1, t2, self.dcache)[o + h].copy()
        if self.read == "standard":
            x[4], x[5] = math.log1p(STANDARD[0]), math.log1p(STANDARD[1])
        return float(math.exp(c + x @ beta))


if __name__ == "__main__":
    from backtest import pooled_prior
    data = pickle.load(open(sys.argv[1], "rb"))
    gc = [prepare(a) for a in data["gc"]]
    me = prepare(data["me"])
    rng = np.random.default_rng(7)
    order = rng.permutation(len(gc))
    test = [gc[i] for i in order[: len(gc) // 4]]
    train = [gc[i] for i in order[len(gc) // 4:]]
    prior_o = pooled_prior_o(train)
    print("the response learned across riders, with the fortnight's riding on the observation side (per 1000 TSS; log1p of days):")
    for (t1, t2), b in sorted(prior_o.items()):
        print(f"  fitness {t1:>2} d, fatigue {t2:>2} d: <90% {b[0]:+.3f}, 90-120% {b[1]:+.3f}, >120% {b[2]:+.3f}, fatigue {b[3]:+.3f} | days ridden {b[4]:+.3f}, hard days {b[5]:+.3f}")
    models = [Persistence6(), Capacity(), PooledFrontier(pooled_prior(train), q=0.85, strength=4.0, name="pooled-frontier"),
              Opportunity(prior_o), Opportunity(prior_o, read="standard")]
    res_me = score(models, [me])
    table(res_me, "Me")
    res_gc = score(models, test, every=3)
    table(res_gc, f"OpenData riders held out ({len(test)})")
    if len(sys.argv) > 2:
        json.dump({"me": {k: {s: {str(h): float(np.mean(v)) if v else None for h, v in r[s].items()} for s in r} for k, r in res_me.items()},
                   "gc": {k: {s: {str(h): float(np.mean(v)) if v else None for h, v in r[s].items()} for s in r} for k, r in res_gc.items()}}, open(sys.argv[2], "w"), indent=1)
