"""Shared memory budget for reusable reports and renderer data. Sizes are estimates."""
from collections import OrderedDict
import threading
import time
import weakref

from cache_diagnostics import watch, evict
from map_images import available_memory

MIB = 1 << 20


class MemoryBudget:
    def __init__(self):
        self.lock = threading.RLock()
        self.groups = weakref.WeakSet()
        self.limit = 256 * MIB
        self.next_sample = 0
        watch('service.memory-budget', self, lambda b: dict(limit=b.limit))

    def trim(self):
        # Called with the pool lock held. No callback takes a report or renderer lock.
        now = time.monotonic()
        if now >= self.next_sample:
            self.next_sample = now + 1
            available = available_memory()
            if available:
                self.limit = min(1536 * MIB, max(16 * MIB, (available - 512 * MIB) // 6))
        groups = tuple(self.groups)
        total = sum(group.bytes for group in groups)
        while total > self.limit:
            group = max((g for g in groups if g.items), key=lambda g: g.bytes / g.share)
            total -= group.discard(next(iter(group.items)), capacity=True)


class MemoryCache:
    def __init__(self, budget, name, share):
        self.budget, self.name, self.share = budget, name, share
        self.items = OrderedDict()
        self.bytes = 0
        with budget.lock:
            budget.groups.add(self)
        watch(name, self, lambda c: dict(entries=len(c), bytes=c.bytes))

    def __len__(self):
        return len(self.items)

    def get(self, key):
        with self.budget.lock:
            if time.monotonic() >= self.budget.next_sample:
                self.budget.trim()
            entry = self.items.get(key)
            if entry is not None:
                self.items.move_to_end(key)
                return entry[0]

    def put(self, key, value, size):
        with self.budget.lock:
            if time.monotonic() >= self.budget.next_sample:
                self.budget.trim()
            self.discard(key)
            if size > self.budget.limit:
                return value
            self.items[key] = value, size
            self.bytes += size
            self.budget.trim()
        return value

    def resize(self, key, value, size):
        with self.budget.lock:
            entry = self.items.get(key)
            if entry is not None and entry[0] is value:
                if size > self.budget.limit:
                    self.discard(key, capacity=True)
                    return
                self.items[key] = value, size
                self.bytes += size - entry[1]
            self.budget.trim()

    def discard(self, key, capacity=False):
        with self.budget.lock:
            entry = self.items.pop(key, None)
            if entry is None:
                return 0
            self.bytes -= entry[1]
            if capacity:
                evict(self.name, entry[1])
            return entry[1]

    def clear(self):
        with self.budget.lock:
            self.items.clear()
            self.bytes = 0


memory_budget = MemoryBudget()
