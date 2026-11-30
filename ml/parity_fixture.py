"""
Reference numbers for the TypeScript port's test (shared/analytics/fitness-model.test.ts): the
shipped model fitted in Python to a made-up rider, defined by a formula both sides can build.
"""
import json, math, sys
import numpy as np
sys.path.insert(0, __file__.rsplit("/", 1)[0])
from dataset import Athlete
from backtest import prepare
import fit_prior as fp
import backtest4 as b4

def synthetic(n=900):
    bands = np.zeros((n, 6)); best = np.full((n, 4), np.nan)
    for d in range(n):
        wd = d % 7
        if wd in (1, 4):
            continue
        season = 1 + 0.4 * math.sin(2 * math.pi * d / 365)
        endurance = 55 * season + (60 if wd == 6 else 0)
        threshold = (35 if wd in (2, 5) else 5) * season
        above = 12 if wd == 3 else 0
        bands[d, 0], bands[d, 2], bands[d, 4] = endurance, threshold, above
        if wd in (2, 3, 5, 6):
            best[d, 2] = 260 + 25 * math.sin(2 * math.pi * (d - 40) / 365) + (12 if wd == 5 else 0) + 0.02 * d
    load = bands.sum(1)
    return Athlete("synthetic", np.datetime64("2020-01-01"), load, bands, load, load / 60, best, np.full(n, 250.0))

b4.TAUS[:] = fp.TAUS
prior = {(f["tauFitness"], f["tauFatigue"]): np.array(f["slopes"]) for f in json.load(open(sys.argv[1]))["fits"]}
p = prepare(synthetic())
m = fp.Shipped(prior)
o = len(p.y)
f = m.fit(p, o)
_, t1, t2, beta, c = f
std = m.standard(p, o)
beta = beta.copy(); beta[3] = max(beta[3], 0.0)
X = b4.design_o(p, t1, t2, m.dcache)
cap = lambda d: math.exp(c + np.concatenate([X[d][:4], [math.log1p(std[0]), math.log1p(std[1])]]) @ beta)
print(json.dumps({"tauFitness": t1, "tauFatigue": t2, "slopes": [round(float(v), 6) for v in beta], "level": round(float(c), 6), "fortnight": std, "capacity": {str(d): round(cap(d), 3) for d in (300, 600, 899)}}))
