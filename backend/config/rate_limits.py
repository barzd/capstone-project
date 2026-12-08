import hashlib
import time

from django.core.cache import cache


def exceeds_rate(scope, identity, limit, window):
    """Count requests for an identity within a fixed window in seconds."""
    bucket, elapsed = divmod(int(time.time()), window)
    digest = hashlib.sha256(str(identity).encode()).hexdigest()
    key = f"rate:{scope}:{bucket}:{digest}"
    if cache.add(key, 1, timeout=window - elapsed + 1):
        return False
    try:
        return cache.incr(key) > limit
    except ValueError:
        # The key can disappear between add and incr if the cache evicts it.
        cache.add(key, 1, timeout=window - elapsed + 1)
        return False
