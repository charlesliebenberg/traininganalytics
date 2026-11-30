"""
Round two: the models that did best in round one, against a neural network pre-trained on the
OpenData riders and fine-tuned on the athlete, a pre-trained time-series foundation model, an
ensemble, and a lighter way to personalise the trees (a shrunk offset rather than more trees).

Scored three ways: the mean error over every forecast; the median (what a typical forecast
misses by); and the mean over fortnights where the athlete rode near their best (the best 20
minutes within 5 % of their best of the surrounding four months), where the target is closest
to what the athlete could actually do rather than what they chose to ride.
"""
from __future__ import annotations
import json, math, pickle, sys, time
import numpy as np

sys.path.insert(0, __file__.rsplit("/", 1)[0])
from dataset import Athlete  # noqa: E402,F401  (the pickle refers to it)
from backtest import (H, FEATURES, Banister, Capacity, Chronos, GBM, Persistence, Prepared, band_groups, gbm_features, gbm_table, pooled_prior, prepare, samples)  # noqa: E402


def near_best(p: Prepared, t: int) -> bool:
    lo, hi = max(0, t - 56), min(len(p.b20), t + 57)
    w = p.b20[lo:hi]
    return bool(np.isfinite(w).any() and p.y[t] >= 0.95 * np.nanmax(w))


class Ensemble:
    def __init__(self, models, name):
        self.models, self.name = models, name

    def predict(self, p, o, h):
        return float(np.exp(np.mean([math.log(m.predict(p, o, h)) for m in self.models])))


class BiasedGBM:
    """The population's trees, with the athlete's typical miss (from their forecasts already
    resolved before the origin) taken off, shrunk toward none when there are few of them."""

    def __init__(self, gbm: GBM, name="gbm-offset", strength=20.0):
        self.g, self.name, self.k = gbm, name, strength
        self.memo = {}

    def predict(self, p, o, h):
        key = (id(p), o // 28)
        if key not in self.memo:
            r = []
            for o2, h2 in samples(p):
                if o2 + h2 + 8 < o:
                    r.append(math.log(p.y[o2 + h2]) - math.log(self.g.predict(p, o2, h2)))
            self.memo[key] = sum(r) / (len(r) + self.k) if r else 0.0
        return self.g.predict(p, o, h) * math.exp(self.memo[key])


# ---------- a sequence model: pre-trained on the riders, fine-tuned on the athlete ----------
SEQ = 182


def seq_input(p: Prepared, o: int, h: int):
    """The 26 weeks before the origin day by day (load by intensity, and the best 20 minutes
    against the recent best when there was one), and the load ahead summarised."""
    a = p.a
    g = band_groups(a.bands)
    lo = o - SEQ
    x = np.zeros((SEQ, 5), dtype=np.float32)
    s = slice(max(0, lo), o)
    k = SEQ - (o - max(0, lo))
    x[k:, 0:3] = g[s] / 100.0
    b = p.b20[s]
    rel = np.log(b / p.recent[o])
    x[k:, 3] = np.where(np.isfinite(rel), rel, 0.0)
    x[k:, 4] = np.isfinite(b)
    fut = g[o:o + h] / 100.0
    side = np.array([h / 84.0, *fut.mean(0), *(fut[-14:].mean(0) if len(fut) >= 14 else fut.mean(0))], dtype=np.float32)
    return x, side


def seq_table(ps, before=None, every=1):
    X, S, Y = [], [], []
    for p in ps:
        for k, (o, h) in enumerate(samples(p)):
            if k % every or (before is not None and o + h + 8 >= before):
                continue
            x, s = seq_input(p, o, h)
            X.append(x); S.append(s); Y.append(math.log(p.y[o + h]) - math.log(p.recent[o]))
    return np.array(X), np.array(S), np.array(Y, dtype=np.float32)


def make_net():
    import torch
    from torch import nn

    class Net(nn.Module):
        def __init__(self):
            super().__init__()
            self.gru = nn.GRU(5, 32, batch_first=True)
            self.head = nn.Sequential(nn.Linear(32 + 7, 32), nn.ReLU(), nn.Linear(32, 1))

        def forward(self, x, s):
            _, hdn = self.gru(x)
            return self.head(torch.cat([hdn[-1], s], 1)).squeeze(1)

    return Net()


def train_net(net, X, S, Y, epochs, lr, seed=0):
    import torch
    torch.manual_seed(seed)
    opt = torch.optim.Adam(net.parameters(), lr=lr)
    Xt, St, Yt = torch.tensor(X), torch.tensor(S), torch.tensor(Y)
    n = len(Yt)
    for _ in range(epochs):
        perm = torch.randperm(n)
        for i in range(0, n, 256):
            j = perm[i:i + 256]
            opt.zero_grad()
            loss = torch.nn.functional.l1_loss(net(Xt[j], St[j]), Yt[j])
            loss.backward()
            opt.step()
    return net


class Sequence:
    def __init__(self, net, name="gru", tune=False):
        self.net, self.name, self.tune = net, name, tune
        self.tuned = {}

    def model_for(self, p, o):
        if not self.tune:
            return self.net
        key = (id(p), o // 91)
        if key not in self.tuned:
            import copy
            X, S, Y = seq_table([p], before=o)
            if len(Y) < 30:
                self.tuned[key] = self.net
            else:
                net = copy.deepcopy(self.net)
                for prm in net.gru.parameters():
                    prm.requires_grad_(False)  # keep what the riders taught it; adjust the head
                self.tuned[key] = train_net(net, X, S, Y, epochs=8, lr=1e-3)
        return self.tuned[key]

    def predict(self, p, o, h):
        import torch
        x, s = seq_input(p, o, h)
        net = self.model_for(p, o)  # fine-tuning needs gradients: outside no_grad
        with torch.no_grad():
            r = float(net(torch.tensor(x[None]), torch.tensor(s[None]))[0])
        return float(p.recent[o] * math.exp(r))


def score(models, ps, every=1):
    out = {m.name: {"all": {h: [] for h in H}, "best": {h: [] for h in H}} for m in models}
    for p in ps:
        for k, (o, h) in enumerate(samples(p)):
            if k % every:
                continue
            y = p.y[o + h]
            nb = near_best(p, o + h)
            for m in models:
                e = abs(m.predict(p, o, h) - y) / y
                out[m.name]["all"][h].append(e)
                if nb:
                    out[m.name]["best"][h].append(e)
    return out


def table(res, title):
    print(f"\n{title}")
    print(f"{'':<16}{'mean error':^36}{'median error':^36}{'near their best':^36}")
    print(f"{'model':<16}" + ("".join(f"{f'{h // 7} wk':>9}" for h in H)) * 3)
    for name, r in res.items():
        row = "".join(f"{100 * np.mean(r['all'][h]):>8.1f}%" for h in H)
        row += "".join(f"{100 * np.median(r['all'][h]):>8.1f}%" for h in H)
        row += "".join(f"{100 * np.mean(r['best'][h]):>8.1f}%" if r['best'][h] else f"{'–':>9}" for h in H)
        print(f"{name:<16}{row}")
    k = next(iter(res.values()))
    print(f"{'forecasts':<16}" + "".join(f"{len(k['all'][h]):>9}" for h in H) * 2 + "".join(f"{len(k['best'][h]):>9}" for h in H))


if __name__ == "__main__":
    import lightgbm as lgb
    import torch
    torch.set_num_threads(4)
    data = pickle.load(open(sys.argv[1], "rb"))
    out = sys.argv[2]
    gc = [prepare(a) for a in data["gc"]]
    me = prepare(data["me"])
    rng = np.random.default_rng(7)
    order = rng.permutation(len(gc))
    test = [gc[i] for i in order[: len(gc) // 4]]
    train = [gc[i] for i in order[len(gc) // 4:]]

    prior = pooled_prior(train)
    cache = {}
    X, y = gbm_table(train, cache)
    booster = lgb.train({"objective": "l1", "learning_rate": 0.05, "num_leaves": 31, "min_data_in_leaf": 200, "feature_fraction": 0.8, "bagging_fraction": 0.8, "bagging_freq": 1, "verbose": -1}, lgb.Dataset(X, y, feature_name=FEATURES), num_boost_round=600)
    gbm = GBM(booster); gbm.cache = cache

    t0 = time.time()
    Xs, Ss, Ys = seq_table(train)
    net = train_net(make_net(), Xs, Ss, Ys, epochs=6, lr=2e-3)
    print(f"gru pre-trained on {len(Ys)} rider forecasts in {time.time() - t0:.0f}s")

    pooled = Banister(split=True, prior=prior, prior_strength=0.5, name="pooled")
    pooled_flat = Banister(split=False, prior=pooled_prior(train, split=False), prior_strength=0.5, name="pooled-1band")
    models = [Persistence(), Capacity(), pooled, pooled_flat, gbm, BiasedGBM(gbm), Sequence(net), Sequence(net, name="gru-tuned", tune=True),
              Ensemble([pooled, gbm], "pooled+gbm")]
    if "--chronos" in sys.argv:
        models.append(Chronos())

    res_me = score(models, [me])
    table(res_me, "Me")
    res_gc = score([m for m in models if m.name not in ("gru-tuned", "chronos")], test, every=3)
    table(res_gc, f"OpenData riders held out ({len(test)})")
    json.dump({"me": {k: {s: {str(h): float(np.mean(v)) if v else None for h, v in r[s].items()} for s in r} for k, r in res_me.items()},
               "gc": {k: {s: {str(h): float(np.mean(v)) if v else None for h, v in r[s].items()} for s in r} for k, r in res_gc.items()}}, open(out, "w"), indent=1)
