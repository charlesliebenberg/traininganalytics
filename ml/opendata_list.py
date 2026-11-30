"""List every athlete file in the GoldenCheetah OpenData OSF project: name, size, download link."""
import json, sys, time, urllib.request
out = sys.argv[1]
url = "https://api.osf.io/v2/nodes/6hfpz/files/osfstorage/?page[size]=100"
rows = []
while url:
    for attempt in range(5):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                d = json.load(r)
            break
        except Exception as e:
            time.sleep(2 * (attempt + 1))
    else:
        raise SystemExit(f"failed: {url}")
    for f in d["data"]:
        a = f["attributes"]
        if a["kind"] == "file" and a["name"].endswith(".zip"):
            rows.append({"name": a["name"], "size": a["size"], "download": f["links"]["download"]})
    url = d["links"].get("next")
    print(len(rows), file=sys.stderr, end="\r")
json.dump(rows, open(out, "w"))
print(f"\n{len(rows)} athletes, {sum(r['size'] for r in rows)/1e9:.1f} GB in all")
