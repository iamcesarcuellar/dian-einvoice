#!/bin/sh
# The queue sampler of the load test (compose service queue-sampler of compose.load.yaml), in the image of redis. Once a
# second it appends one line of JSON to queue.ndjson in the scenario's folder: the jobs of Laravel's default queue that
# are ready, delayed and reserved, how long the oldest ready job has waited (its createdAt, in whole seconds), and the
# memory Redis uses, read by one script inside Redis, so they are one moment. Beside them, Redis's clock (TIME) and the
# time since the machine started (/proc/uptime), read just before and just after: e2e/load/summary.mjs compares the
# two clocks. Then the kernel's tick and frequency (adjtimex of BusyBox, without options, which only reads them): how
# much slower or faster than its counter the kernel runs its clock. A line has no tick when they could not be read: an
# image without adjtimex, or a kernel that refuses it. The one-second pause sets the sampling period; nothing waits on it.
set -u

: "${LOAD_DIR:?LOAD_DIR is empty: scripts/load.sh sets it}"
: "${QUEUE_KEY:?QUEUE_KEY is empty}"
out="$LOAD_DIR/queue.ndjson"

script='
local now = redis.call("TIME")
local queue = KEYS[1]
local oldest = -1
local head = redis.call("LINDEX", queue, 0)
if head then
  local ok, job = pcall(cjson.decode, head)
  if ok and type(job) == "table" and tonumber(job.createdAt) then
    oldest = tonumber(now[1]) - tonumber(job.createdAt)
  end
end
local memory = string.match(redis.call("INFO", "memory"), "used_memory:(%d+)")
return cjson.encode({
  s = tonumber(now[1]), us = tonumber(now[2]),
  ready = redis.call("LLEN", queue),
  delayed = redis.call("ZCARD", queue .. ":delayed"),
  reserved = redis.call("ZCARD", queue .. ":reserved"),
  oldest = oldest,
  memory = tonumber(memory or -1)
})'

# The kernel's tick (microseconds) and frequency (parts per million times 65536) as two fields and a comma, or nothing.
kernel() {
  adjtimex 2> /dev/null | awk '
    { for (i = 1; i < NF; i++) { if ($i == "tick:") tick = $(i + 1); if ($i == "freq.adjust:") freq = $(i + 1) } }
    END { if (tick ~ /^[0-9]+$/ && freq ~ /^-?[0-9]+$/) printf "\"tick\":%s,\"freq\":%s,", tick, freq }'
}

# A second whose script failed leaves no line, and the error goes to the container's log: the summary counts the gaps.
while :; do
  read -r before idle < /proc/uptime
  sample=$(redis-cli -h redis --no-auth-warning EVAL "$script" 1 "$QUEUE_KEY")
  read -r after idle < /proc/uptime
  case $sample in
    '{'*'}') printf '{"up":%s,"up_after":%s,%s%s\n' "$before" "$after" "$(kernel)" "${sample#\{}" >> "$out" ;;
    *) printf 'queue sampler: %s\n' "$sample" >&2 ;;
  esac
  sleep 1
done
