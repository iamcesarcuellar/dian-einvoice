#!/bin/sh
# The database sampler of the load test (compose service db-sampler of compose.load.yaml), in the image of mysql. Once
# a second it appends one line of JSON to database.ndjson in the scenario's folder, over one connection that stays
# open: the connections and the threads running; the row lock waits now, their count and the milliseconds they took
# so far; the deadlocks and the lock wait timeouts; the queries and the slow queries so far; the documents still in
# the chain (pending, generated, signed or sending) and how long ago the oldest of them was issued; the documents the
# DIAN has answered or the chain gave up on (accepted, rejected or failed), and those accepted; the deliveries to the
# customer done, pending and failed; the payments; the outbox events not published yet; and the failed jobs. Beside
# them, the database's clock (NOW(6)) and the time since the machine started (/proc/uptime), which marks the line. The
# one-second pause sets the sampling period; nothing waits on it.
set -u

: "${LOAD_DIR:?LOAD_DIR is empty: scripts/load.sh sets it}"
out="$LOAD_DIR/database.ndjson"

status() { printf "(SELECT VARIABLE_VALUE + 0 FROM performance_schema.global_status WHERE VARIABLE_NAME = '%s')" "$1"; }
metric() { printf "(SELECT COUNT FROM information_schema.INNODB_METRICS WHERE NAME = '%s')" "$1"; }

waiting="electronic_status IN ('pending', 'generated', 'signed', 'sending')"
answered="electronic_status IN ('accepted', 'rejected', 'failed')"

opening="SELECT JSON_OBJECT('up', "
rest=", 'real', UNIX_TIMESTAMP(NOW(6)),
 'connections', $(status Threads_connected), 'running', $(status Threads_running),
 'lock_waits_now', $(status Innodb_row_lock_current_waits), 'lock_waits', $(status Innodb_row_lock_waits),
 'lock_wait_ms', $(status Innodb_row_lock_time), 'deadlocks', $(metric lock_deadlocks), 'lock_timeouts', $(metric lock_timeouts),
 'questions', $(status Questions), 'slow_queries', $(status Slow_queries),
 'waiting', (SELECT COUNT(*) FROM documents WHERE $waiting),
 'oldest_waiting', (SELECT UNIX_TIMESTAMP(NOW()) - UNIX_TIMESTAMP(MIN(issued_at)) FROM documents WHERE $waiting),
 'answered', (SELECT COUNT(*) FROM documents WHERE $answered),
 'accepted', (SELECT COUNT(*) FROM documents WHERE electronic_status = 'accepted'),
 'delivered', (SELECT COUNT(*) FROM documents WHERE delivery_status = 'delivered'),
 'delivery_pending', (SELECT COUNT(*) FROM documents WHERE delivery_status = 'pending'),
 'delivery_failed', (SELECT COUNT(*) FROM documents WHERE delivery_status = 'failed'),
 'payments', (SELECT COUNT(*) FROM payments),
 'outbox', (SELECT COUNT(*) FROM outbox_events WHERE published_at IS NULL),
 'failed_jobs', (SELECT COUNT(*) FROM failed_jobs));"

# --force: a query that fails (the error goes to the container's log) leaves no line for that second, and the next
# one runs; the summary counts the gaps.
while :; do
  read -r up idle < /proc/uptime
  printf '%s%s%s\n' "$opening" "$up" "$rest"
  sleep 1
done | mysql -h db -uroot --batch --raw --skip-column-names --unbuffered --force dian_einvoice >> "$out"
