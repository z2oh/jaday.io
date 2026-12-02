"""Summarizes DevTools traces from tools/trace.ps1 into page-load metrics.

Usage: python tools/trace_summary.py TRACE.json [TRACE.json ...]

Times are milliseconds from the main frame's navigation start.
"""

import json
import sys
from collections import defaultdict
from urllib.parse import urlparse


def summarize(path):
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    events = data["traceEvents"] if isinstance(data, dict) else data

    # The renderer of interest is the one that navigated to an http(s) page.
    nav = next(
        (e for e in events if e.get("name") == "navigationStart"
         and e.get("args", {}).get("data", {}).get("documentLoaderURL", "").startswith("http")
         and e["args"]["data"].get("isLoadingMainFrame")),
        None,
    )
    if nav is None:
        raise SystemExit(f"{path}: no main-frame navigation found")
    pid, t0 = nav["pid"], nav["ts"]
    ms = lambda ts: round((ts - t0) / 1000)

    def first(name):
        e = next((e for e in events if e.get("name") == name and e["pid"] == pid and e["ts"] >= t0), None)
        return ms(e["ts"]) if e else None

    lcp = [e for e in events if e.get("name") == "largestContentfulPaint::Candidate" and e["pid"] == pid]
    cls = sum(e["args"]["data"].get("weighted_score_delta", e["args"]["data"].get("score", 0))
              for e in events if e.get("name") == "LayoutShift" and e["pid"] == pid
              and not e["args"]["data"].get("had_recent_input"))

    # Network: requests and bytes per host/type, and when the last image finished.
    requests = {}
    for e in events:
        data = e.get("args", {}).get("data", {})
        if e.get("name") == "ResourceSendRequest" and data.get("url", "").startswith("http"):
            requests[data["requestId"]] = {"url": data["url"], "start": e["ts"]}
        elif e.get("name") == "ResourceFinish" and data.get("requestId") in requests:
            requests[data["requestId"]].update(end=e["ts"], bytes=data.get("encodedDataLength", 0))
        elif e.get("name") == "ResourceReceiveResponse" and data.get("requestId") in requests:
            requests[data["requestId"]].update(cached=data.get("fromCache", False) or data.get("fromServiceWorker", False),
                                               status=data.get("statusCode"))

    by_kind = defaultdict(lambda: [0, 0])
    for r in requests.values():
        url = urlparse(r["url"])
        kind = url.path.rsplit(".", 1)[-1].lower() if "." in url.path.rsplit("/", 1)[-1] else "other"
        by_kind[kind][0] += 1
        by_kind[kind][1] += r.get("bytes", 0)

    long_tasks = [e for e in events if e.get("name") == "RunTask" and e["pid"] == pid
                  and e.get("dur", 0) > 50_000 and e["ts"] >= t0]

    return {
        "trace": path,
        "url": nav["args"]["data"]["documentLoaderURL"],
        "fcp_ms": first("firstContentfulPaint"),
        "lcp_ms": ms(lcp[-1]["ts"]) if lcp else None,
        "dom_content_loaded_ms": first("domContentLoadedEventEnd"),
        "load_ms": first("loadEventEnd"),
        "cls": round(cls, 4),
        "requests": len(requests),
        "kb_transferred": round(sum(r.get("bytes", 0) for r in requests.values()) / 1024),
        "by_type": {k: f"{n} req / {round(b / 1024)} KB" for k, (n, b) in sorted(by_kind.items(), key=lambda kv: -kv[1][1])},
        "long_tasks": len(long_tasks),
        "long_task_ms": round(sum(e["dur"] for e in long_tasks) / 1000),
    }


if __name__ == "__main__":
    for path in sys.argv[1:]:
        print(json.dumps(summarize(path), indent=2))
