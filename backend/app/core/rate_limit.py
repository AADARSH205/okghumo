"""Small process-local rate limiter for abuse-prone public endpoints.

This is deliberately dependency-free so local demos remain easy to run. Deployments
with more than one API worker should additionally enforce equivalent limits at the
edge or replace this store with a shared Redis-backed implementation.
"""

from collections import defaultdict, deque
from time import monotonic
from typing import Deque, Dict, Tuple


class SlidingWindowRateLimiter:
    def __init__(self) -> None:
        self._events: Dict[Tuple[str, str], Deque[float]] = defaultdict(deque)

    def allow(self, scope: str, client_id: str, limit: int, window_seconds: int) -> tuple[bool, int]:
        now = monotonic()
        events = self._events[(scope, client_id)]
        cutoff = now - window_seconds
        while events and events[0] <= cutoff:
            events.popleft()
        if len(events) >= limit:
            retry_after = max(1, int(window_seconds - (now - events[0])) + 1)
            return False, retry_after
        events.append(now)
        return True, 0


rate_limiter = SlidingWindowRateLimiter()
