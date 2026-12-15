# Memory baseline (2 GB box)

Target: total container usage under 1.6 GB idle; no OOM-kill events
(`sudo dmesg -T | grep -i -E 'oom|killed process'` returns nothing).

Local idle reference (Docker Desktop, macOS, stack just started; not the Lightsail box):
api 131 MiB, stock 150 MiB, analytics 143 MiB, mongodb 198 MiB, redis 5.6 MiB; total about 628 MiB.
Stock is below the 300 MB edgartools-risk threshold, but fill in the Lightsail row below.

Date measured: 
Box: 

## Idle

`docker stats --no-stream`

| Container | MEM USAGE / LIMIT | MEM % | CPU % |
|-----------|-------------------|-------|-------|
| mongodb   |                   |       |       |
| redis     |                   |       |       |
| api       |                   |       |       |
| analytics |                   |       |       |
| stock     |                   |       |       |
| **Total** |                   |       |       |

`free -m`

|       | total | used | free | shared | buff/cache | available |
|-------|-------|------|------|--------|------------|-----------|
| Mem   |       |      |      |        |            |           |
| Swap  |       |      |      |        |            |           |

## During one crypto backtest

`docker stats --no-stream`

| Container | MEM USAGE / LIMIT | MEM % | CPU % |
|-----------|-------------------|-------|-------|
| mongodb   |                   |       |       |
| redis     |                   |       |       |
| api       |                   |       |       |
| analytics |                   |       |       |
| stock     |                   |       |       |
| **Total** |                   |       |       |

`free -m`

|       | total | used | free | shared | buff/cache | available |
|-------|-------|------|------|--------|------------|-----------|
| Mem   |       |      |      |        |            |           |
| Swap  |       |      |      |        |            |           |

## OOM check

`dmesg` OOM events: 
