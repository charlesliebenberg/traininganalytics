"""
One daily series per athlete, built the same way for GoldenCheetah OpenData riders and for this
app's athlete, so a model trained on one runs on the other.

For each day: the load ridden, split by intensity relative to the athlete's threshold *as it
could have been known that morning* (95 % of the best 20 minutes of the 90 days before, so no
day sees its own future), and the best power at 1, 5, 20 and 60 minutes of any ride that day.
Only rides with power count: they're what capacity can be read from.
"""
from __future__ import annotations
import gzip, json, math, os, sys
from dataclasses import dataclass
import numpy as np

# intensity bands as fractions of threshold: recovery, endurance, tempo/sweet spot, threshold, VO2+, anaerobic
BANDS = [0.0, 0.75, 0.90, 1.05, 1.20, 1.50, 99.0]
DURS = (60, 300, 1200, 3600)


@dataclass
class Athlete:
    id: str
    start: np.datetime64          # day 0
    load: np.ndarray              # [days] TSS
    bands: np.ndarray             # [days, 6] TSS by intensity band (sums to ~load)
    kj: np.ndarray                # [days] work, kJ
    hours: np.ndarray             # [days] riding time
    best: np.ndarray              # [days, 4] best power at DURS that day (nan when no ride)
    ftp: np.ndarray               # [days] the threshold as known that morning
    weight: float | None = None
    yob: int | None = None
    gender: str | None = None


def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def build(rides: list[dict], aid: str, yob=None, gender=None) -> Athlete | None:
    """rides: dicts with date, sport, t (s), work (kJ), np, ap, best {dur: W}, pdist [[watts, s], ...]"""
    bike = [r for r in rides if r.get("date") and (r.get("sport") in ("Bike", "", None, "ride")) and r.get("best") and _num((r["best"] or {}).get("1200") or (r["best"] or {}).get(1200))]
    if len(bike) < 40:
        return None
    dates = np.array([np.datetime64(r["date"][:10]) for r in bike])
    order = np.argsort(dates, kind="stable")
    bike = [bike[i] for i in order]
    dates = dates[order]
    start, end = dates[0], dates[-1]
    n = int((end - start).astype(int)) + 1
    if n < 120:
        return None
    best = np.full((n, len(DURS)), np.nan)
    load = np.zeros(n); bands = np.zeros((n, len(BANDS) - 1)); kj = np.zeros(n); hours = np.zeros(n)
    day = (dates - start).astype(int)
    b20 = np.full(n, np.nan)
    for r, d in zip(bike, day):
        for j, dur in enumerate(DURS):
            v = _num((r["best"] or {}).get(str(dur), (r["best"] or {}).get(dur)))
            if v and 30 < v < 2500 and (np.isnan(best[d, j]) or v > best[d, j]):
                best[d, j] = v
    b20 = best[:, 2]
    # the threshold known each morning: 95 % of the best 20 min over the 90 days before (not that day)
    ftp = np.full(n, np.nan)
    window = []
    last = np.nan
    from collections import deque
    q: deque = deque()
    for d in range(n):
        while q and q[0][0] < d - 90:
            q.popleft()
        if q:
            last = 0.95 * max(v for _, v in q)
        ftp[d] = last
        if not np.isnan(b20[d]):
            q.append((d, b20[d]))
    # before the first 20-minute effort is known, use the first one (a small look-ahead, only at the very start)
    first = b20[~np.isnan(b20)][0] * 0.95
    ftp = np.where(np.isnan(ftp), first, ftp)
    for r, d in zip(bike, day):
        t = _num(r.get("t")) or 0.0
        if t <= 0 or t > 16 * 3600:
            continue
        f = ftp[d]
        pd = r.get("pdist")
        if pd:
            secs = 0.0
            tss_b = np.zeros(len(BANDS) - 1)
            for w, s in pd:
                w = float(w) + 5.0   # the bin's middle
                s = float(s)
                if s <= 0:
                    continue
                x = w / f
                k = min(np.searchsorted(BANDS, x, side="right") - 1, len(BANDS) - 2)
                tss_b[k] += s * x * x / 36.0
                secs += s
            # a power histogram counts zeros and coasting; scale to the ride's moving time
            if secs > 0:
                tss_b *= min(2.0, t / secs) if secs < t else 1.0
            # the histogram's mean-square under-counts what NP says the ride cost: put the gap on the bands in proportion
            npw = _num(r.get("np"))
            if npw and npw > 0:
                tss_np = t * (npw / f) ** 2 / 36.0
                s0 = tss_b.sum()
                if s0 > 0:
                    tss_b *= tss_np / s0
            bands[d] += tss_b
            load[d] += tss_b.sum()
        else:
            npw = _num(r.get("np")) or _num(r.get("ap"))
            if npw:
                x = npw / f
                tss = t * x * x / 36.0
                k = min(np.searchsorted(BANDS, x * 0.85, side="right") - 1, len(BANDS) - 2)
                bands[d, max(0, k)] += tss
                load[d] += tss
        kj[d] += _num(r.get("work")) or 0.0
        hours[d] += t / 3600.0
    # clip absurd days (bad power meters, multi-day files)
    cap = 600.0
    over = load > cap
    if over.any():
        bands[over] *= (cap / load[over])[:, None]
        load[over] = cap
    return Athlete(aid, start, load, bands, kj, hours, best, ftp, yob=int(yob) if str(yob or "").isdigit() else None, gender=gender)


def load_opendata(folder: str) -> list[Athlete]:
    out = []
    for name in sorted(os.listdir(folder)):
        if not name.endswith(".json.gz"):
            continue
        try:
            j = json.load(gzip.open(os.path.join(folder, name), "rt"))
        except Exception:
            continue
        a = build(j["rides"], j["id"], j.get("yob"), j.get("gender"))
        if a is not None:
            out.append(a)
    return out


def load_me(folder: str) -> Athlete:
    rides = json.load(open(os.path.join(folder, "rides.json")))
    for r in rides:
        r["best"] = {str(k): v for k, v in (r.get("best") or {}).items()}
    a = build(rides, "me")
    assert a is not None
    return a


if __name__ == "__main__":
    import pickle
    gc_folder, me_folder, out = sys.argv[1], sys.argv[2], sys.argv[3]
    gc = load_opendata(gc_folder)
    me = load_me(me_folder)
    pickle.dump({"gc": gc, "me": me}, open(out, "wb"))
    days = sum(len(a.load) for a in gc)
    print(f"{len(gc)} OpenData athletes usable, {days/365:.0f} athlete-years; me: {len(me.load)} days, {np.isfinite(me.best[:, 2]).sum()} days with a 20-min best")
