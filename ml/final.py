"""
The final comparison: the model the app ships against the forecasts it replaces, on your own
history and on OpenData riders held out of the prior (the same quarter backtest4.py holds out).

  python3 ml/final.py <dataset.pkl> [results.json]
"""
from __future__ import annotations
import json, pickle, sys
import numpy as np

sys.path.insert(0, __file__.rsplit("/", 1)[0])
from dataset import Athlete  # noqa: E402,F401
from backtest import Capacity, prepare  # noqa: E402
from backtest2 import score, table  # noqa: E402
from backtest3 import Persistence6  # noqa: E402
import backtest4 as b4  # noqa: E402
from fit_prior import TAUS, Shipped  # noqa: E402

if __name__ == "__main__":
    b4.TAUS[:] = TAUS
    data = pickle.load(open(sys.argv[1], "rb"))
    gc = [prepare(a) for a in data["gc"]]
    me = prepare(data["me"])
    order = np.random.default_rng(7).permutation(len(gc))
    test = [gc[i] for i in order[: len(gc) // 4]]
    train = [gc[i] for i in order[len(gc) // 4:]]
    models = [Persistence6(), Capacity(), Shipped(b4.pooled_prior_o(train))]
    res_me = score(models, [me])
    table(res_me, "Me")
    res_gc = score(models, test, every=3)
    table(res_gc, f"OpenData riders held out ({len(test)})")
    if len(sys.argv) > 2:
        dump = lambda res: {k: {s: {str(h): float(np.mean(v)) if v else None for h, v in r[s].items()} | {f"n{h}": len(v) for h, v in r[s].items()} for s in r} for k, r in res.items()}
        json.dump({"me": dump(res_me), "gc": dump(res_gc)}, open(sys.argv[2], "w"), indent=1)
