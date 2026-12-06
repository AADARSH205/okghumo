"""Small process-local rate limiter for abuse-prone public endpoints.

This is deliberately dependency-free so local demos remain easy to run. Deployments
with more than one API worker should additionally enforce equivalent limits at the
edge or replace this store with a shared Redis-backed implementation.
"""

import re
from collections import defaultdict, deque
from time import monotonic
from typing import Deque, Dict, Optional, Pattern, Sequence, Tuple


class SlidingWindowRateLimiter:
    def __init__(self) -> None:
        self._events: Dict[Tuple[str, str], Deque[float]] = defaultdict(deque)
        self._windows: Dict[Tuple[str, str], int] = {}
        self._last_prune: float = monotonic()

    def _prune_stale(self, now: float) -> None:
        if (now - self._last_prune) < 60.0 and len(self._events) < 512:
            return
        self._last_prune = now
        stale_keys = []
        for key, events in list(self._events.items()):
            win = self._windows.get(key, 60)
            cutoff = now - win
            while events and events[0] <= cutoff:
                events.popleft()
            if not events:
                stale_keys.append(key)
        for key in stale_keys:
            self._events.pop(key, None)
            self._windows.pop(key, None)

    def allow(self, scope: str, client_id: str, limit: int, window_seconds: int) -> tuple[bool, int]:
        now = monotonic()
        self._prune_stale(now)
        key = (scope, client_id)
        self._windows[key] = max(self._windows.get(key, 0), int(window_seconds))
        events = self._events[key]
        cutoff = now - window_seconds
        while events and events[0] <= cutoff:
            events.popleft()
        if len(events) >= limit:
            retry_after = max(1, int(window_seconds - (now - events[0])) + 1)
            return False, retry_after
        events.append(now)
        return True, 0


def match_rate_limit(
    path: str,
    exact_rules: Dict[str, Tuple[int, int]],
    pattern_rules: Sequence[Tuple[Pattern[str], str, Tuple[int, int]]],
) -> Optional[Tuple[str, Tuple[int, int]]]:
    if path in exact_rules:
        return path, exact_rules[path]
    for pattern, scope_name, rule in pattern_rules:
        if pattern.fullmatch(path):
            return scope_name, rule
    return None


rate_limiter = SlidingWindowRateLimiter()
