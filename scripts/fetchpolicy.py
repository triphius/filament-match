"""Serialized, cached downloads for the official color update.

One request at a time. A 429 or 503 waits for Retry-After, or for an
exponential backoff with jitter, and then tries again. Successful responses
are stored with their ETag and Last-Modified so the next run can send a
conditional request. A failure raises before the caller replaces any dataset.
"""

from __future__ import annotations

import hashlib
import json
import random
import time
import urllib.error
import urllib.request
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import urlsplit

USER_AGENT = "filament-match/0.5.1 (+https://github.com/triphius/filament-match)"
MAX_ATTEMPTS = 6
MAX_WAIT = 120.0


def host_of(url: str) -> str:
    return urlsplit(url).hostname or "unknown-host"


def backoff_seconds(attempt: int, retry_after: str | None, rng=random.random, now=None) -> float:
    """Wait after attempt N (1 on the first failure). Honor Retry-After when it is usable."""
    if retry_after:
        text = retry_after.strip()
        try:
            return min(MAX_WAIT, max(0.0, float(text)))
        except ValueError:
            if now is not None:
                try:
                    moment = parsedate_to_datetime(text).timestamp()
                    return min(MAX_WAIT, max(0.0, moment - now))
                except (TypeError, ValueError, OSError):
                    pass
    base = min(60.0, float(2 ** (attempt - 1)))
    return min(MAX_WAIT, base + rng() * min(1.0, base * 0.25))


class PoliteFetcher:
    def __init__(
        self,
        cache_dir: Path | None,
        min_interval: float = 1.25,
        sleep=time.sleep,
        opener=None,
        clock=time.time,
        rng=random.random,
        max_attempts: int = MAX_ATTEMPTS,
    ):
        self.cache_dir = Path(cache_dir) if cache_dir else None
        self.min_interval = min_interval
        self.sleep = sleep
        self.opener = opener or urllib.request.urlopen
        self.clock = clock
        self.rng = rng
        self.max_attempts = max_attempts
        self._last = 0.0
        self.requests = 0

    def get(self, url: str) -> bytes:
        meta = self._read_meta(url)
        last_error = "download failed"
        for attempt in range(1, self.max_attempts + 1):
            self._pace()
            status, body, headers = self._open(url, meta)
            self.requests += 1
            if status == 304 and meta:
                return self._cached_body(url)
            if status == 200:
                self._write_cache(url, body, headers)
                return body
            if status in (429, 503) and attempt < self.max_attempts:
                last_error = f"HTTP {status} from {host_of(url)}"
                self.sleep(backoff_seconds(attempt, header(headers, "Retry-After"), self.rng, self.clock()))
                continue
            raise SystemExit(f"HTTP {status} from {host_of(url)} after {attempt} attempt(s)")
        raise SystemExit(f"{last_error} after {self.max_attempts} attempts")

    def _pace(self) -> None:
        elapsed = self.clock() - self._last
        if self._last and elapsed < self.min_interval:
            self.sleep(self.min_interval - elapsed)
        self._last = self.clock()

    def _open(self, url: str, meta: dict | None):
        headers = {"User-Agent": USER_AGENT, "Accept": "*/*"}
        if meta:
            if meta.get("etag"):
                headers["If-None-Match"] = meta["etag"]
            if meta.get("last_modified"):
                headers["If-Modified-Since"] = meta["last_modified"]
        request = urllib.request.Request(url, headers=headers)
        try:
            with self.opener(request, timeout=60) as response:
                status = int(getattr(response, "status", None) or getattr(response, "code", 200))
                payload = response.read()
                return status, payload, getattr(response, "headers", {})
        except urllib.error.HTTPError as error:
            payload = error.read() if hasattr(error, "read") else b""
            return int(error.code), payload, getattr(error, "headers", {})
        except urllib.error.URLError as error:
            raise SystemExit(f"Download failed for {host_of(url)} ({error.reason})") from error

    def _path(self, url: str) -> tuple[Path, Path]:
        digest = hashlib.sha256(url.encode()).hexdigest()
        assert self.cache_dir is not None
        return self.cache_dir / f"{digest}.bin", self.cache_dir / f"{digest}.meta.json"

    def _read_meta(self, url: str) -> dict | None:
        if not self.cache_dir:
            return None
        _, meta_path = self._path(url)
        if not meta_path.exists():
            return None
        try:
            return json.loads(meta_path.read_text())
        except (OSError, json.JSONDecodeError):
            return None

    def _cached_body(self, url: str) -> bytes:
        body_path, _ = self._path(url)
        return body_path.read_bytes()

    def _write_cache(self, url: str, body: bytes, headers) -> None:
        if not self.cache_dir:
            return
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        body_path, meta_path = self._path(url)
        body_path.write_bytes(body)
        meta = {
            "etag": header(headers, "ETag"),
            "last_modified": header(headers, "Last-Modified"),
        }
        meta_path.write_text(json.dumps(meta))


def header(headers, name: str) -> str | None:
    if headers is None:
        return None
    if hasattr(headers, "get"):
        value = headers.get(name)
        if value:
            return str(value)
    return None
