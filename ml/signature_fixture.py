"""
Reference numbers for the TypeScript port of the ride-signature model (server/ride-signature.test.ts):
a made-up rider's days and rides, the features ml/ride_signature.py reads from them at a few
mornings, and what the exported trees make of them. Both sides compute from the same inputs, so
the port is checked feature by feature.

  python3 ml/signature_fixture.py server/models/ride-signature.json server/ride-signature.fixture.json
"""
import json, math, sys
import numpy as np

sys.path.insert(0, __file__.rsplit("/", 1)[0])
from dataset import Athlete  # noqa: E402
from backtest import prepare  # noqa: E402
import ride_signature as rs  # noqa: E402
import four_weeks as fw  # noqa: E402

N = 420
START = np.datetime64("2025-01-01")


def rider():
    """Five rides a week (two on some days), a long one on the seventh; heart rate missing for seven weeks."""
    rides = []
    for d in range(N):
        if d % 7 in (0, 4):
            continue
        for k in range(2 if d % 11 == 0 else 1):
            s = math.sin(2 * math.pi * d / 90)
            hard = d % 7 == 2 and k == 0
            t = 14400.0 if d % 7 == 6 else 3600.0 + 1800 * ((d + k) % 3)
            npw = 200 + 30 * s + (40 if hard else 0) - 15 * k
            b20 = 280 + 25 * math.sin(2 * math.pi * (d - 40) / 365) + 0.02 * d + (15 if hard else 0) - 20 * k
            best = {"5": 800 + 50 * s, "60": 420 + 20 * s + (25 if hard else 0), "300": 330 + 15 * s + (20 if hard else 0), "1200": b20}
            best["600"] = 0.45 * best["300"] + 0.55 * b20 + (8 if hard else 0)
            if t >= 3600:
                best["3600"] = b20 * (0.92 if t > 3600 else 0.97)
            r = {"date": str(START + np.timedelta64(d, "D")), "sport": "Bike", "t": t, "np": npw, "best": best}
            if not 280 <= d < 330 and d % 13 != 5:
                hr = 128 + 0.12 * npw + 5 * math.sin(d / 13)
                top = 182 + 6 * math.sin(d / 50) + (6 if hard else 0)
                r |= {"hr": hr, "hrmax": top + 4, "hrp": {"60": top, "300": top - 6, "1200": top - 11 - (4 if t > 5000 else 0)}, "hra": {"300": top - 8, "600": top - 10 - 3 * math.cos(d / 9), "1200": top - 13}}
                if t >= 4500 and d % 5 != 1:
                    r["dec"] = 2 + 3 * math.sin(d / 17)
            rides.append(round3(r))
    return rides


def round3(x):
    """Inputs to three decimals: the fixture holds them as both sides read them."""
    if isinstance(x, dict):
        return {k: round3(v) for k, v in x.items()}
    return round(x, 3) if isinstance(x, float) else x


def days(rides):
    """The daily series as the app hands it over: load by band (below, around, above threshold), best 20 minutes, threshold."""
    load = np.zeros(N)
    bands = np.zeros((N, 3))
    best = np.full(N, np.nan)
    for r in rides:
        d = int((np.datetime64(r["date"]) - START).astype(int))
        x = r["np"] / 250
        tss = r["t"] * x * x / 36
        split = (0.7, 0.25, 0.05) if r["np"] > 220 else (0.9, 0.1, 0.0)
        bands[d] += np.array(split) * tss
        load[d] += tss
        b = r["best"]["1200"]
        if not b <= best[d]:
            best[d] = b
    ftp = np.full(N, np.nan)
    first = best[np.isfinite(best)][0] * 0.95
    for d in range(N):
        w = best[max(0, d - 90):d]
        ftp[d] = 0.95 * np.nanmax(w) if np.isfinite(w).any() else first
    return np.round(load, 4), np.round(bands, 4), best, np.round(ftp, 4)


class Capacity:
    """The fitness model's capacity on each morning, as the fixture states it."""

    def at(self, p, o, t):
        return 300 * (1 + 0.0004 * t) * (1 + 0.01 * math.sin(t / 20))


if __name__ == "__main__":
    model = json.load(open(sys.argv[1]))
    rides = rider()
    load, bands, best, ftp = days(rides)
    six = np.zeros((N, 6))
    six[:, 0], six[:, 2], six[:, 4] = bands[:, 0], bands[:, 1], bands[:, 2]
    best4 = np.full((N, 4), np.nan)
    best4[:, 2] = best
    a = Athlete("fixture", START, load, six, load, load / 60, best4, ftp)
    p = prepare(a)
    s = rs.signature(rides, a)
    cap = Capacity()
    cols = model["features"]
    points = []
    for o in (120, 200, 300, 330, 365, 391):
        for h in (7, 28):
            x = np.concatenate([fw.features(p, o, h, cap, {}), rs.sig_features(s, p, o)])
            x = x[[rs.COLS.index(c) for c in cols]]
            raw = rs.predict_exported(model, x)
            b6 = rs.anchor(p, o)
            points.append({"o": o, "h": h, "capNow": cap.at(p, o, o), "capThen": cap.at(p, o, o + h), "anchor": b6,
                           "features": [None if not np.isfinite(v) else float(v) for v in x], "raw": raw, "forecast": b6 * math.exp(raw)})
    out = {"start": str(START), "days": {"load": load.tolist(), "bands": bands.tolist(), "best20": [None if not np.isfinite(v) else float(v) for v in best], "ftp": ftp.tolist()},
           "rides": rides, "points": points}
    json.dump(out, open(sys.argv[2], "w"), separators=(",", ":"))
    nan = sum(v is None for pt in points for v in pt["features"])
    print(f"{len(points)} mornings, {len(cols)} features each ({nan} missing, as some must be); forecasts {min(pt['forecast'] for pt in points):.0f}-{max(pt['forecast'] for pt in points):.0f} W")
