# Memory baseline (2 GB box)

Target: total container usage under 1.5 GB idle; no OOM-kill events
(`sudo dmesg -T | grep -i -E 'oom|killed process'` returns nothing).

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
| **Total** |                   |       |       |

`free -m`

|       | total | used | free | shared | buff/cache | available |
|-------|-------|------|------|--------|------------|-----------|
| Mem   |       |      |      |        |            |           |
| Swap  |       |      |      |        |            |           |

## OOM check

`dmesg` OOM events: 
