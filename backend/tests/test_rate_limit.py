from app.core.rate_limit import SlidingWindowRateLimiter


def test_sliding_window_blocks_then_reports_retry_delay():
    limiter = SlidingWindowRateLimiter()
    assert limiter.allow("login", "127.0.0.1", 2, 60) == (True, 0)
    assert limiter.allow("login", "127.0.0.1", 2, 60) == (True, 0)

    allowed, retry_after = limiter.allow("login", "127.0.0.1", 2, 60)
    assert allowed is False
    assert retry_after >= 1


def test_sliding_window_is_scoped_by_client_and_endpoint():
    limiter = SlidingWindowRateLimiter()
    assert limiter.allow("login", "client-a", 1, 60) == (True, 0)
    assert limiter.allow("login", "client-a", 1, 60)[0] is False
    assert limiter.allow("login", "client-b", 1, 60) == (True, 0)
    assert limiter.allow("mcp", "client-a", 1, 60) == (True, 0)
