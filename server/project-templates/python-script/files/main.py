"""Rolls two dice many times and draws how often each total comes up."""

import random
from collections import Counter

# Change these first.
ROLLS = 10_000
SIDES = 6


def roll_pair() -> int:
    return random.randint(1, SIDES) + random.randint(1, SIDES)


counts = Counter(roll_pair() for _ in range(ROLLS))
top = max(counts.values())

print(f"{ROLLS:,} rolls of two {SIDES}-sided dice\n")
for total in sorted(counts):
    bar = "#" * round(counts[total] / top * 40)
    print(f"{total:>3}  {bar} {counts[total] / ROLLS:.1%}")
