"""
How well does each model predict what you'll be able to do weeks ahead, from the training you
actually did?

The question every model answers is the same: standing on day o, knowing everything ridden
before it and the training that's going to be ridden in the next h days (in production that's
TrainerRoad's plan; here, what was actually ridden), what is the best 20 minutes the athlete
will ride in the fortnight around day o + h? Scored as the absolute error in percent, over
origins every week through each athlete's history, at 2, 4, 8 and 12 weeks.

Models:
  persistence   the best 20 minutes of the last four weeks, carried forward
  capacity      this app's current model: long-term load -> capacity (85th-percentile envelope)
  banister      fitness-fatigue (impulse-response) fitted to the athlete alone
  banister-z    the same, with fitness split by the intensity the load was ridden at
  pooled        banister-z with its response learned across all OpenData riders, then
                fitted to the athlete with the population as its prior (pre-train, fine-tune)
  gbm           gradient-boosted trees trained on OpenData riders, used as they are
  gbm-tuned     the same, fine-tuned on the athlete's own history before each origin
  chronos       a pre-trained time-series foundation model (Chronos-Bolt), zero-shot
"""
from __future__ import annotations
import math, pickle, sys, time
from dataclasses import dataclass
import numpy as np
from scipy.signal import lfilter

sys.path.insert(0, __file__.rsplit("/", 1)[0])
from dataset import Athlete, DURS  # noqa: E402

H = (14, 28, 56, 84)
J20 = DURS.index(1200)


# ---------- the series every model reads ----------
def kernel(x: np.ndarray, tau: float) -> np.ndarray:
    """Impulse response as of each morning: sum over earlier days of load * exp(-age / tau)."""
    a = math.exp(-1.0 / tau)
    y = lfilter([0.0, a], [1.0, -a], x)  # y[d] = a*y[d-1] + a*x[d-1]
    return y


def window_max(b: np.ndarray, half: int = 7, need: int = 2) -> np.ndarray:
    """The best 20 minutes in the fortnight around each day, where at least `need` days had one."""
    n = len(b)
    out = np.full(n, np.nan)
    finite = np.isfinite(b)
    for d in range(n):
        lo, hi = max(0, d - half), min(n, d + half + 1)
        if finite[lo:hi].sum() >= need:
            out[d] = np.nanmax(b[lo:hi])
    return out


@dataclass
class Prepared:
    a: Athlete
    y: np.ndarray            # target proxy per day (fortnight max of 20-min best)
    recent: np.ndarray       # the best 20 min of the 28 days before each morning (else 90)
    b20: np.ndarray


def prepare(a: Athlete) -> Prepared:
    b20 = a.best[:, J20]
    y = window_max(b20)
    n = len(b20)
    recent = np.full(n, np.nan)
    for d in range(n):
        for span in (28, 90):
            w = b20[max(0, d - span):d]
            if np.isfinite(w).any():
                recent[d] = np.nanmax(w)
                break
    return Prepared(a, y, recent, b20)


def samples(p: Prepared, first=180, step=7):
    n = len(p.y)
    for o in range(first, n - 8, step):
        if not np.isfinite(p.recent[o]):
            continue
        for h in H:
            t = o + h
            if t + 8 < n and np.isfinite(p.y[t]):
                yield o, h


# ---------- models ----------
class Persistence:
    name = "persistence"

    def predict(self, p: Prepared, o: int, h: int) -> float:
        return p.recent[o]


class Capacity:
    """This app's current forecast: capacity = a + b * long-term load, an 85th-percentile envelope of weekly bests."""
    name = "capacity"
    taus = (42, 90, 180, 365, 730)

    def __init__(self):
        self.cache = {}

    def fit(self, p: Prepared, o: int):
        key = (id(p), o // 28)
        if key in self.cache:
            return self.cache[key]
        best = None
        n_weeks = o // 7
        wk = np.array([np.nanmax(p.b20[w * 7:(w + 1) * 7]) if np.isfinite(p.b20[w * 7:(w + 1) * 7]).any() else np.nan for w in range(n_weeks)])
        for tau in self.taus:
            ltl = lfilter([1.0 / tau], [1.0, -(1 - 1.0 / tau)], p.a.load)[: n_weeks * 7]
            xs = ltl[np.arange(n_weeks) * 7 + 6]
            m = np.isfinite(wk)
            if m.sum() < 12:
                continue
            fit = quantile_line(xs[m], wk[m], 0.85)
            loss = pinball(wk[m] - (fit[0] + fit[1] * xs[m]), 0.85)
            if best is None or loss < best[0]:
                best = (loss, tau, fit)
        self.cache[key] = best
        return best

    def predict(self, p: Prepared, o: int, h: int) -> float:
        f = self.fit(p, o)
        if f is None:
            return p.recent[o]
        _, tau, (a0, b) = f
        ltl = lfilter([1.0 / tau], [1.0, -(1 - 1.0 / tau)], p.a.load)
        return max(50.0, a0 + b * ltl[o + h - 1])


def pinball(r, q):
    return float(np.mean(np.maximum(q * r, (q - 1) * r)))


def quantile_line(x, y, q, iters=60):
    """Quantile regression of a line by iteratively reweighted least squares."""
    X = np.column_stack([np.ones_like(x), x])
    beta = np.linalg.lstsq(X, y, rcond=None)[0]
    for _ in range(iters):
        r = y - X @ beta
        w = np.where(r >= 0, q, 1 - q) / np.maximum(np.abs(r), 1e-3)
        W = np.sqrt(w)
        beta = np.linalg.lstsq(X * W[:, None], y * W, rcond=None)[0]
    return beta


def band_groups(bands: np.ndarray) -> np.ndarray:
    """Six intensity bands into three: below tempo, tempo to threshold, above threshold."""
    return np.column_stack([bands[:, 0] + bands[:, 1], bands[:, 2] + bands[:, 3], bands[:, 4] + bands[:, 5]])


def design(a: Athlete, tau1: float, tau2: float, split: bool) -> np.ndarray:
    """Fitness (one or per intensity group) and fatigue, as of each morning, in thousands of TSS."""
    if split:
        g = band_groups(a.bands)
        fit = np.column_stack([kernel(g[:, k], tau1) for k in range(3)])
    else:
        fit = kernel(a.load, tau1)[:, None]
    fat = kernel(a.load, tau2)[:, None]
    return np.column_stack([fit, -fat]) / 1000.0


class Banister:
    """log(performance) = c + fitness gains - fatigue, fitted to the athlete's own days before the origin."""

    def __init__(self, split=False, taus1=(28, 42, 63), taus2=(7, 11, 15), ridge=1e-3, prior=None, prior_strength=0.0, name=None):
        self.split, self.taus1, self.taus2, self.ridge = split, taus1, taus2, ridge
        self.prior, self.k = prior, prior_strength
        self.name = name or ("banister-z" if split else "banister")
        self.cache = {}

    def fit(self, p: Prepared, o: int):
        key = (id(p), o // 28)
        if key in self.cache:
            return self.cache[key]
        idx = np.arange(60, max(60, o - 8))
        idx = idx[np.isfinite(p.y[idx])]
        best = None
        if len(idx) >= 20:
            # recent days count more: a baseline that drifts (age, years off) is followed
            w = np.exp(-(o - idx) / 365.0)
            for t1 in self.taus1:
                for t2 in self.taus2:
                    if t2 >= t1:
                        continue
                    X = design(p.a, t1, t2, self.split)[idx]
                    y = np.log(p.y[idx])
                    beta, c, loss = weighted_ridge(X, y, w, self.ridge, self.prior.get((t1, t2)) if self.prior else None, self.k)
                    if best is None or loss < best[0]:
                        best = (loss, t1, t2, beta, c)
        self.cache[key] = best
        return best

    def predict(self, p: Prepared, o: int, h: int) -> float:
        f = self.fit(p, o)
        if f is None:
            return p.recent[o]
        _, t1, t2, beta, c = f
        X = design(p.a, t1, t2, self.split)
        return float(np.exp(c + X[o + h] @ beta))


def weighted_ridge(X, y, w, lam, prior=None, k=0.0):
    """Weighted least squares for slopes (shrunk toward `prior` with strength k) and an intercept."""
    sw = w / w.sum()
    xm = sw @ X
    ym = sw @ y
    Xc = X - xm
    yc = y - ym
    A = (Xc * w[:, None]).T @ Xc
    b = (Xc * w[:, None]).T @ yc
    p = np.zeros(X.shape[1]) if prior is None else prior
    kk = k * w.sum()
    beta = np.linalg.solve(A + (lam * w.sum() + kk) * np.eye(X.shape[1]), b + kk * p)
    c = ym - xm @ beta
    r = y - (c + X @ beta)
    return beta, c, float(np.sum(w * r * r) / w.sum())


def pooled_prior(train: list[Prepared], split=True, taus1=(28, 42, 63), taus2=(7, 11, 15)):
    """The response learned across riders: one set of slopes per (tau1, tau2), from each rider's
    days against their own mean (so riders' levels don't masquerade as training effects)."""
    prior = {}
    for t1 in taus1:
        for t2 in taus2:
            if t2 >= t1:
                continue
            XX, YY = [], []
            for p in train:
                idx = np.arange(60, len(p.y))
                idx = idx[np.isfinite(p.y[idx])]
                if len(idx) < 30:
                    continue
                X = design(p.a, t1, t2, split)[idx]
                y = np.log(p.y[idx])
                XX.append(X - X.mean(0))
                YY.append(y - y.mean())
            X = np.vstack(XX)
            y = np.concatenate(YY)
            beta = np.linalg.solve(X.T @ X + 1e-3 * len(y) * np.eye(X.shape[1]), X.T @ y)
            prior[(t1, t2)] = beta
    return prior


# ---------- gradient boosting ----------
FEATURES = ["h", "log_recent", "log_r90", "log_r365", "days_ride28", "ctl7", "ctl42", "ctl90", "ctl365",
            "lo42", "mid42", "hi42", "fut_mean", "fut_lo", "fut_mid", "fut_hi", "ctl42_t", "ctl7_t", "ctl90_t", "since_best"]


def gbm_features(p: Prepared, o: int, h: int, cache: dict) -> np.ndarray:
    a = p.a
    if id(a) not in cache:
        g = band_groups(a.bands)
        e = lambda x, t: lfilter([1.0 / t], [1.0, -(1 - 1.0 / t)], x)
        cache[id(a)] = {t: e(a.load, t) for t in (7, 42, 90, 365)} | {("g", k): e(g[:, k], 42) for k in range(3)} | {"g": g}
    c = cache[id(a)]
    b20 = p.b20
    def mx(span):
        w = b20[max(0, o - span):o]
        return np.nanmax(w) if np.isfinite(w).any() else np.nan
    r = p.recent[o]
    since = np.nan
    w = b20[max(0, o - 365):o]
    if np.isfinite(w).any():
        top = np.nanmax(w)
        hit = np.where(w >= 0.98 * top)[0]
        since = len(w) - hit[-1]
    fut = a.load[o:o + h]
    gf = c["g"][o:o + h]
    tot = max(1e-6, gf.sum())
    return np.array([
        h, math.log(r), math.log(mx(90) if np.isfinite(mx(90)) else r), math.log(mx(365) if np.isfinite(mx(365)) else r),
        np.isfinite(b20[max(0, o - 28):o]).sum(), c[7][o - 1], c[42][o - 1], c[90][o - 1], c[365][o - 1],
        c[("g", 0)][o - 1], c[("g", 1)][o - 1], c[("g", 2)][o - 1],
        fut.mean(), gf[:, 0].sum() / tot, gf[:, 1].sum() / tot, gf[:, 2].sum() / tot,
        c[42][o + h - 1], c[7][o + h - 1], c[90][o + h - 1], since,
    ])


def gbm_table(ps: list[Prepared], cache: dict, before: int | None = None):
    X, y = [], []
    for p in ps:
        for o, h in samples(p):
            if before is not None and o + h + 8 >= before:
                continue
            X.append(gbm_features(p, o, h, cache))
            y.append(math.log(p.y[o + h]) - math.log(p.recent[o]))
    return np.array(X), np.array(y)


class GBM:
    def __init__(self, booster, name="gbm", tune_rounds=0):
        self.booster, self.name, self.tune_rounds = booster, name, tune_rounds
        self.cache, self.tuned = {}, {}

    def model_for(self, p: Prepared, o: int):
        if not self.tune_rounds:
            return self.booster
        key = (id(p), o // 28)
        if key not in self.tuned:
            import lightgbm as lgb
            X, y = gbm_table([p], self.cache, before=o)
            if len(y) < 30:
                self.tuned[key] = self.booster
            else:
                ds = lgb.Dataset(X, y, feature_name=FEATURES, free_raw_data=False)
                self.tuned[key] = lgb.train({"objective": "l1", "learning_rate": 0.05, "num_leaves": 7, "min_data_in_leaf": 10, "verbose": -1, "feature_fraction": 0.8}, ds, num_boost_round=self.tune_rounds, init_model=self.booster)
        return self.tuned[key]

    def predict(self, p: Prepared, o: int, h: int) -> float:
        x = gbm_features(p, o, h, self.cache)[None, :]
        return float(p.recent[o] * math.exp(self.model_for(p, o).predict(x)[0]))


# ---------- a pre-trained foundation model ----------
class Chronos:
    name = "chronos"

    def __init__(self):
        import torch
        from chronos import BaseChronosPipeline
        self.torch = torch
        self.pipe = BaseChronosPipeline.from_pretrained("amazon/chronos-bolt-small", device_map="cpu", torch_dtype=torch.float32)
        self.cache = {}

    def predict(self, p: Prepared, o: int, h: int) -> float:
        key = (id(p), o)
        if key not in self.cache:
            # the weekly best 20 minutes up to the origin, gaps carried forward
            weeks = o // 7
            wk = np.array([np.nanmax(p.b20[o - (weeks - i) * 7:o - (weeks - i - 1) * 7]) if np.isfinite(p.b20[o - (weeks - i) * 7:o - (weeks - i - 1) * 7]).any() else np.nan for i in range(weeks)])
            last = np.nan
            for i in range(len(wk)):
                if np.isnan(wk[i]):
                    wk[i] = last
                else:
                    last = wk[i]
            wk = wk[np.isfinite(wk)][-260:]
            if len(wk) < 8:
                self.cache[key] = None
            else:
                q, mean = self.pipe.predict_quantiles(self.torch.tensor(wk, dtype=self.torch.float32), prediction_length=13, quantile_levels=[0.5])
                self.cache[key] = mean[0].numpy()
        f = self.cache[key]
        if f is None:
            return p.recent[o]
        return float(f[min(len(f) - 1, h // 7 - 1)])


# ---------- scoring ----------
def score(models, ps: list[Prepared], every=1):
    res = {m.name: {h: [] for h in H} for m in models}
    for p in ps:
        for k, (o, h) in enumerate(samples(p)):
            if k % every:
                continue
            y = p.y[o + h]
            for m in models:
                yh = m.predict(p, o, h)
                res[m.name][h].append(abs(yh - y) / y)
    return res


def table(res, title):
    print(f"\n{title}: mean absolute error, % of the target")
    print(f"{'model':<14}" + "".join(f"{f'{h // 7} wk':>9}" for h in H) + f"{'n':>8}")
    for name, by in res.items():
        print(f"{name:<14}" + "".join(f"{100 * np.mean(by[h]):>8.1f}%" for h in H) + f"{len(by[H[0]]):>8}")


if __name__ == "__main__":
    import lightgbm as lgb
    data = pickle.load(open(sys.argv[1], "rb"))
    use_chronos = "--chronos" in sys.argv
    gc = [prepare(a) for a in data["gc"]]
    me = prepare(data["me"])
    rng = np.random.default_rng(7)
    order = rng.permutation(len(gc))
    test = [gc[i] for i in order[: len(gc) // 4]]
    train = [gc[i] for i in order[len(gc) // 4:]]
    print(f"OpenData: {len(train)} riders to learn from, {len(test)} held out; me: {sum(1 for _ in samples(me))} forecasts")

    t0 = time.time()
    prior = pooled_prior(train)
    print(f"pooled response learned in {time.time() - t0:.0f}s")
    cache = {}
    X, y = gbm_table(train, cache)
    print(f"gbm: {len(y)} training samples")
    booster = lgb.train({"objective": "l1", "learning_rate": 0.05, "num_leaves": 31, "min_data_in_leaf": 200, "feature_fraction": 0.8, "bagging_fraction": 0.8, "bagging_freq": 1, "verbose": -1}, lgb.Dataset(X, y, feature_name=FEATURES), num_boost_round=600)

    models = [Persistence(), Capacity(), Banister(split=False), Banister(split=True)]
    for k in (0.5, 2.0, 8.0):
        models.append(Banister(split=True, prior=prior, prior_strength=k, name=f"pooled-k{k:g}"))
    g = GBM(booster)
    g.cache = cache
    gt = GBM(booster, name="gbm-tuned", tune_rounds=40)
    gt.cache = cache
    models += [g, gt]
    if use_chronos:
        models.append(Chronos())

    table(score(models, [me]), "Me")
    table(score([m for m in models if m.name not in ("gbm-tuned", "chronos")], test, every=3), f"OpenData riders held out ({len(test)})")
    pickle.dump({"prior": prior, "booster": booster.model_to_string()}, open(sys.argv[2] if len(sys.argv) > 2 and not sys.argv[2].startswith("--") else "/tmp/fitness-models.pkl", "wb"))
