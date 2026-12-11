import io
import sys
import unittest
import urllib.error
from email.message import Message
from pathlib import Path
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts.fetchpolicy import PoliteFetcher, backoff_seconds


class Headers(Message):
    pass


def http_error(status: int, headers: dict | None = None, body: bytes = b""):
    message = Headers()
    for key, value in (headers or {}).items():
        message[key] = value
    return urllib.error.HTTPError("https://example.test/a", status, "error", message, io.BytesIO(body))


class Response:
    def __init__(self, status: int, body: bytes, headers: dict | None = None):
        self.status = status
        self._body = body
        self.headers = headers or {}

    def read(self):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False


class BackoffTest(unittest.TestCase):
    def test_honors_retry_after(self):
        self.assertEqual(backoff_seconds(3, "7", rng=lambda: 0), 7)

    def test_exponential_backoff_with_jitter(self):
        self.assertEqual(backoff_seconds(1, None, rng=lambda: 0.5), 1.125)
        self.assertEqual(backoff_seconds(3, None, rng=lambda: 0), 4.0)

    def test_429_then_success_keeps_the_body(self):
        calls = {"n": 0}
        waits = []

        def opener(_request, timeout=60):
            calls["n"] += 1
            if calls["n"] == 1:
                raise http_error(429, {"Retry-After": "0"})
            return Response(200, b"pdf-bytes", {"ETag": '"abc"'})

        with TemporaryDirectory() as tmp:
            fetcher = PoliteFetcher(
                Path(tmp),
                min_interval=0,
                sleep=waits.append,
                opener=opener,
                clock=lambda: 1000,
                rng=lambda: 0,
            )
            self.assertEqual(fetcher.get("https://us.store.bambulab.com/products/pla-basic-filament"), b"pdf-bytes")
        self.assertEqual(calls["n"], 2)
        self.assertEqual(waits, [0.0])

    def test_conditional_request_uses_the_cached_body(self):
        seen = {}

        def opener(request, timeout=60):
            seen["etag"] = request.get_header("If-none-match")
            raise http_error(304)

        with TemporaryDirectory() as tmp:
            fetcher = PoliteFetcher(Path(tmp), min_interval=0, sleep=lambda _s: None, opener=lambda *_a, **_k: Response(200, b"cached", {"ETag": '"v1"'}), clock=lambda: 50, rng=lambda: 0)
            self.assertEqual(fetcher.get("https://wiki.polymaker.com/file.xlsx"), b"cached")
            fetcher.opener = opener
            self.assertEqual(fetcher.get("https://wiki.polymaker.com/file.xlsx"), b"cached")
        self.assertEqual(seen["etag"], '"v1"')

    def test_exhausted_429_names_the_status_and_host(self):
        def opener(_request, timeout=60):
            raise http_error(429, {"Retry-After": "0"})

        fetcher = PoliteFetcher(None, min_interval=0, sleep=lambda _s: None, opener=opener, clock=lambda: 1, rng=lambda: 0, max_attempts=2)
        with self.assertRaises(SystemExit) as raised:
            fetcher.get("https://us.store.bambulab.com/products/pla-matte")
        self.assertIn("HTTP 429", str(raised.exception))
        self.assertIn("us.store.bambulab.com", str(raised.exception))
        self.assertNotIn("?", str(raised.exception))


if __name__ == "__main__":
    unittest.main()
