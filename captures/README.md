# Captures

JSON files exported by the probe (`#/probe`) and, later, the bench test (`#/bench`). Each file holds the GATT
inventory and a timestamped log of every read, write and notification. They are committed so real trainer behaviour
can be replayed in tests.

Naming: `opencycle-<kind>-<timestamp>.json`. Rename to e.g. `h3-probe-2026-12-12.json` if you like.
