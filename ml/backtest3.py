"""
Round three: predict the ceiling, not the average.

Round two showed the target mixes two things: what the athlete could do, and whether they chose
to do it that fortnight. A model fitted to every fortnight predicts a typical one, and so falls
short when the athlete does go hard — which is what race day is. Here every model predicts the
frontier instead:
  pooled-frontier  the across-riders fitness-fatigue response (pre-trained), slopes fitted to the
                   athlete with it as the prior (fine-tuned), and the level set at an upper
                   quantile of the athlete's recent days rather than their mean
  gbm-q            the trees, trained on the riders for an upper quantile of the outcome
  persistence-6wk  the best 20 minutes of the last six weeks
"""
from __future__ import annotations
import json, math, pickle, sys
import numpy as np

sys.path.insert(0, __file__.rsplit("/", 1)[0])
from dataset import Athlete  # noqa: E402,F401  (the pickle refers to it)
from backtest import (FEATURES, Banister, Capacity, GBM, Persistence, Prepared, design, gbm_table, pooled_prior, prepare, weighted_ridge)  # noqa: E402
from backtest2 import score, table  # noqa: E402


class Persistence6:
    name = "persistence-6wk"

    def predict(self, p, o, h):
        w = p.b20[max(0, o - 42):o]
        return float(np.nanmax(w)) if np.isfinite(w).any() else p.recent[o]


def wquantile(x, w, q):
    i = np.argsort(x)
    c = np.cumsum(w[i]) / w.sum()
    return float(x[i][min(len(x) - 1, np.searchsorted(c, q))])


class PooledFrontier(Banister):
    def __init__(self, prior, q=0.85, strength=0.5, half_life=180.0, split=True, name=None):
        super().__init__(split=split, prior=prior, prior_strength=strength, name=name or f"pooled-frontier-q{int(q * 100)}")
        self.q, self.hl = q, half_life

    def fit(self, p: Prepared, o: int):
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
                X = design(p.a, t1, t2, self.split)[idx]
                y = np.log(p.y[idx])
                beta, c, loss = weighted_ridge(X, y, w, self.ridge, pr, self.k)
                if best is None or loss < best[0]:
                    r = y - X @ beta
                    # the level: an upper quantile of the athlete's recent days, not their mean
                    best = (loss, t1, t2, beta, wquantile(r, wl, self.q))
        self.cache[key] = best
        return best


if __name__ == "__main__":
    import lightgbm as lgb
    data = pickle.load(open(sys.argv[1], "rb"))
    out = sys.argv[2]
    gc = [prepare(a) for a in data["gc"]]
    me = prepare(data["me"])
    rng = np.random.default_rng(7)
    order = rng.permutation(len(gc))
    test = [gc[i] for i in order[: len(gc) // 4]]
    train = [gc[i] for i in order[len(gc) // 4:]]
    prior = pooled_prior(train)
    prior1 = pooled_prior(train, split=False)
    cache = {}
    X, y = gbm_table(train, cache)
    params = {"learning_rate": 0.05, "num_leaves": 31, "min_data_in_leaf": 200, "feature_fraction": 0.8, "bagging_fraction": 0.8, "bagging_freq": 1, "verbose": -1}
    gq = GBM(lgb.train(params | {"objective": "quantile", "alpha": 0.8}, lgb.Dataset(X, y, feature_name=FEATURES), num_boost_round=600), name="gbm-q80")
    gq.cache = cache
    models = [Persistence(), Persistence6(), Capacity(), gq]
    for q in (0.75, 0.85, 0.95):
        models.append(PooledFrontier(prior, q=q))
    models.append(PooledFrontier(prior1, q=0.85, split=False, name="pooled-frontier-1band"))
    models.append(PooledFrontier(prior, q=0.85, strength=4.0, name="pooled-frontier-strong-prior"))
    res_me = score(models, [me])
    table(res_me, "Me")
    res_gc = score(models, test, every=3)
    table(res_gc, f"OpenData riders held out ({len(test)})")
    json.dump({"me": {k: {s: {str(h): float(np.mean(v)) if v else None for h, v in r[s].items()} for s in r} for k, r in res_me.items()},
               "gc": {k: {s: {str(h): float(np.mean(v)) if v else None for h, v in r[s].items()} for s in r} for k, r in res_gc.items()}}, open(out, "w"), indent=1)
