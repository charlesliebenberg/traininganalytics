"""
Download a random sample of GoldenCheetah OpenData athletes and keep only what the models need:
per ride, its date, load (time, work, average and normalized power, the time spent at each power
level) and its best power for a set of durations, plus heart rate: the ride's average and highest,
its heart-rate curve (the best average over 1-20 minutes), the average during its best 1, 5, 10
and 20 minutes of power, and efficiency factor (NP / average HR), as GoldenCheetah's metrics carry
them. The zips (full 1 Hz files) are deleted once read.
"""
import gzip, json, os, random, sys, time, urllib.request, zipfile
from concurrent.futures import ThreadPoolExecutor

root = sys.argv[1]
n_want = int(sys.argv[2])
athletes = json.load(open(os.path.join(root, "athletes.json")))
random.Random(7).shuffle(athletes)
sample = [a for a in athletes if a["size"] < 120e6][:n_want]
out_dir = os.path.join(root, "rides")
os.makedirs(out_dir, exist_ok=True)
DURS = [5, 15, 30, 60, 120, 180, 300, 480, 600, 900, 1200, 1800, 2700, 3600]
HR_PEAK = {60: "1m_peak_hr", 120: "2m_peak_hr", 180: "3m_peak_hr", 300: "5m_peak_hr", 480: "8m_peak_hr", 600: "10m_peak_hr", 1200: "20m_peak_hr"}
HR_AT = {60: "1m_critical_power_hr", 300: "5m_critical_power_hr", 600: "10m_critical_power_hr", 1200: "20m_critical_power_hr"}

def num(v):
    if isinstance(v, list):
        v = v[0] if v else None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None

def pick(m, keys):
    out = {}
    for d, k in keys.items():
        v = num(m.get(k))
        if v is not None and v > 0:
            out[d] = v
    return out

def rides_of(meta):
    out = []
    for r in meta.get("RIDES", []):
        m = r.get("METRICS") or {}
        mmp = m.get("power_mmp") or []
        secs = m.get("power_mmp_secs") or []
        best = {}
        if mmp and secs:
            by = dict(zip(secs, mmp))
            for d in DURS:
                v = by.get(d)
                if v is not None:
                    best[d] = float(v)
        dist, bins = m.get("power_dist"), m.get("power_dist_bins")
        pdist = None
        if isinstance(dist, list) and isinstance(bins, list) and len(dist) == len(bins):
            pdist = [[float(b), float(t)] for b, t in zip(bins, dist) if num(t)]
        out.append({
            "date": (r.get("date") or "")[:10].replace("/", "-"),
            "sport": r.get("sport") or "",
            "t": num(m.get("time_riding")), "work": num(m.get("total_work")),
            "ap": num(m.get("average_power")), "np": num(m.get("coggan_np")),
            "hr": num(m.get("average_hr")), "hrmax": num(m.get("max_heartrate")),
            "w": num(m.get("athlete_weight")), "dec": num(m.get("aerobic_decoupling")),
            "ef": num(m.get("friel_efficiency_factor")), "trimp": num(m.get("trimp_points")),
            "hrp": pick(m, HR_PEAK), "hra": pick(m, HR_AT),
            "best": best, "pdist": pdist,
        })
    return out

def one(a):
    aid = a["name"].removesuffix(".zip")
    dest = os.path.join(out_dir, f"{aid}.json.gz")
    if os.path.exists(dest):
        return "skip"
    tmp = os.path.join(root, "zips", f"{aid}.zip")
    err = None
    for attempt in range(4):
        try:
            urllib.request.urlretrieve(a["download"], tmp)
            with zipfile.ZipFile(tmp) as z:
                meta = json.loads(z.read(next(n for n in z.namelist() if n.endswith(".json"))))
            ath = meta.get("ATHLETE", {})
            with gzip.open(dest, "wt") as f:
                json.dump({"id": aid, "gender": ath.get("gender"), "yob": ath.get("yob"), "rides": rides_of(meta)}, f)
            return "ok"
        except Exception as e:
            err = e
            time.sleep(3 * (attempt + 1))
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)
    return f"fail {err}"

done = 0
t0 = time.time()
with ThreadPoolExecutor(max_workers=6) as ex:
    for res in ex.map(one, sample):
        done += 1
        if done % 25 == 0 or done == len(sample) or res.startswith("fail"):
            print(f"{done}/{len(sample)} {res} {time.time()-t0:.0f}s", flush=True)
