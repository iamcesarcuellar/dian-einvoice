#!/bin/sh
# The load test: make load, make load-scenario, make load-up and make load-down run this script.
#
#   sh scripts/load.sh all                both scenarios, steps then sustained, each from nothing to nothing
#   sh scripts/load.sh scenario <name>    one scenario from nothing to nothing: steps, sustained, or smoke (CI's)
#   sh scripts/load.sh up                 the load's stack with its setup, left up until make load-down
#   sh scripts/load.sh down               remove the load's stack: its containers, its network and its volumes
#
# Each scenario starts the local stack as make up starts it, without the web app, in a compose project of its own,
# dian-einvoice-load (compose.yaml with compose.load.yaml, which says what changes), with its own containers, network
# and volumes, and removes it at the end, also when the run fails or is interrupted: everything is removed by that
# project name. It never builds an image: it uses the :latest images of make up. It refuses to start while the local
# stack, the emulated cloud or another load is up, so it runs alone.
#
# A scenario: the machine's profile (scripts/load/machine.sh); the stack, its migrations and the containers' limits;
# the samplers, once a second, of the containers (scripts/load/containers.sh, on the host), the queue and the
# database (compose services queue-sampler and db-sampler); the setup (scripts/load/prepare.js, k6); the wait for the
# chain to take the setup's invoices to the DIAN simulator; the measured load (scripts/load/mix.js, k6), one minute a
# step for steps, which stops at the first step that breaks an objective (e2e/load/summary.mjs step); the wait for the
# chain to finish; what the product check reads (scripts/load/collect.js, k6); and the summary with the product check
# (e2e/load/summary.mjs scenario), with the containers' states (docker inspect). The raw data and summary.json go to
# load-results/run-<number>/<scenario>/, which git ignores. The waits watch the samplers' lines as they come, and give
# up after drain_seconds of config.json, or at once when a container of the stack has stopped; the product check then
# reads what there is, and the scenario fails. The steps also end at a step during which a container of the stack
# stopped: the stack is then no longer the one measured.
set -eu

PROJECT=dian-einvoice-load
RESULTS=load-results

compose() {
  docker compose --env-file backend/.env -p "$PROJECT" -f compose.yaml -f compose.load.yaml "$@"
}

say() {
  printf 'load: %s\n' "$*"
}

die() {
  printf 'load: %s\n' "$*" >&2
  exit 1
}

usage() {
  printf 'usage: sh scripts/load.sh all | scenario <steps|sustained|smoke> | up | down\n' >&2
  exit 2
}

# Removes every container, the network and every volume of the load's project, those an interrupted run left
# included, and nothing else.
remove_stack() {
  compose --profile load --profile e2e down --volumes --remove-orphans --timeout 10
}

host_sampler=''
leave_up=0

stop_host_sampler() {
  if [ -n "$host_sampler" ]; then
    kill "$host_sampler" 2>/dev/null || true
    wait "$host_sampler" 2>/dev/null || true
    host_sampler=''
  fi
}

# On every exit, the end of a run, a failure or an interruption (Ctrl-C, a signal): the host sampler stops and the
# stack goes, unless make load-up asked to leave it up and got there.
finish() {
  status=$?
  trap - EXIT INT TERM HUP
  stop_host_sampler
  if [ "$leave_up" = 0 ] && [ -n "$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT")$(docker volume ls -q --filter "label=com.docker.compose.project=$PROJECT")" ]; then
    say 'removing the load stack'
    remove_stack || status=1
  fi
  exit "$status"
}

preflight() {
  [ -f backend/.env ] && grep -Eq '^APP_KEY=.+' backend/.env || die 'backend/.env has no application key yet: run make up once first.'
  [ -d backend/vendor ] || die 'backend/vendor is missing: run make up once first, which installs it.'
  for service in api worker relay simulator; do
    docker image inspect "dian-einvoice-$service:latest" > /dev/null 2>&1 || die "the image dian-einvoice-$service:latest is missing: run make up once, which builds it; the load never builds."
  done
  if [ -n "$(docker ps -q --filter label=com.docker.compose.project=dian-einvoice --filter label=com.docker.compose.service=floci)$(docker ps -q --filter label=dian-einvoice=floci)" ]; then
    die 'the emulated cloud is up. Run make down first: the load starts a stack of its own and runs alone, so it measures only that stack.'
  fi
  if [ -n "$(docker ps -q --filter label=com.docker.compose.project=dian-einvoice)" ]; then
    die 'the local stack is up. Run make down first: the load starts a stack of its own and runs alone, so it measures only that stack.'
  fi
  if [ -n "$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT")" ]; then
    die 'a load stack is already up. make load-down removes it.'
  fi
}

# The next run's folder: load-results/run-<number>, one more than the highest there.
new_run() {
  mkdir -p "$RESULTS"
  last=0
  for folder in "$RESULTS"/run-*; do
    [ -d "$folder" ] || continue
    number=${folder##*/run-}
    case $number in
      '' | *[!0-9]*) continue ;;
    esac
    number=$(expr "$number" + 0)
    if [ "$number" -gt "$last" ]; then
      last=$number
    fi
  done
  run="$RESULTS/run-$(printf '%03d' $((last + 1)))"
  mkdir "$run"
  # The configuration the run used, and the commit it ran on, with the count of uncommitted changes.
  cp scripts/load/config.json "$run/config.json"
  printf '{"commit":"%s","uncommitted_changes":%s}\n' "$(git rev-parse HEAD 2> /dev/null || printf unknown)" "$(git status --porcelain 2> /dev/null | wc -l | tr -d ' ')" > "$run/run.json"
}

# The stack of make up, without the web app: the database, Redis and the mailbox, then the API and the simulator once
# they answer their health checks, the migrations, and the two workers and the relay.
#
# Every step that must succeed says so with || die: the scenarios run as part of an AND-OR list, where sh ignores
# set -e.
stack_up() {
  compose up -d --wait db redis mail || die 'the database, Redis or the mailbox did not start.'
  compose up -d --wait api simulator || die 'the API or the simulator did not start.'
  compose exec -T api php artisan migrate --force --no-interaction || die 'the migrations failed.'
  compose up -d worker relay || die 'the workers or the relay did not start.'
}

# What a reader of the figures must know about the backend: PHP and its settings, the server, and Laravel's view of
# its environment (php artisan about), read in the stack's api container.
settings() {
  php=$(compose exec -T api php -r 'echo json_encode(["version" => PHP_VERSION, "thread_safe" => (bool) PHP_ZTS, "ini" => array_map("ini_get", array_combine($n = ["opcache.enable", "opcache.enable_cli", "opcache.validate_timestamps", "opcache.jit", "opcache.jit_buffer_size", "memory_limit", "max_execution_time", "display_errors", "zend.assertions"], $n)), "xdebug" => extension_loaded("xdebug"), "pcov" => extension_loaded("pcov")]);') || return 1
  server=$(compose exec -T api frankenphp version) || return 1
  about=$(compose exec -T api php artisan about --json) || return 1
  printf '{"image_target":"development","php":%s,"server":"%s","laravel":%s}\n' "$php" "$(printf '%s' "$server" | sed 's/["\\]//g')" "$about"
}

# The Redis list of the queue's ready jobs, as the api container's configuration names it: the Redis prefix, then
# queues: and the queue's name. Its delayed and reserved jobs are in the sorted sets <list>:delayed and <list>:reserved.
queue_key() {
  compose exec -T api php -r 'require "vendor/autoload.php"; $app = require "bootstrap/app.php"; $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap(); echo config("database.redis.options.prefix"), "queues:", config("queue.connections.redis.queue");'
}

# A k6 run of scripts/load: <script> <folder> [more options of docker compose run]. The folder is under the run's.
k6_run() {
  script=$1
  folder=$2
  shift 2
  mkdir -p "$folder"
  compose --profile load run --rm --no-deps -T -e "LOAD_OUT=/results/${folder#"$RESULTS"/}" "$@" k6 run --quiet --log-format raw "/load/$script"
}

# One measured load: <folder> <label> <rate> <seconds>. Every request's line goes to requests.ndjson.
k6_mix() {
  mkdir -p "$1"
  compose --profile load run --rm --no-deps -T -e "LOAD_OUT=/results/${1#"$RESULTS"/}" -e "LOAD_LABEL=$2" -e "LOAD_RATE=$3" -e "LOAD_SECONDS=$4" \
    k6 run --quiet --log-format raw --console-output "/results/${1#"$RESULTS"/}/requests.ndjson" /load/mix.js
}

# e2e/load/summary.mjs in the browser tooling's image, on the load's network, with load-results/ at /results.
summary() {
  compose --profile e2e run --rm --no-deps -T e2e node load/summary.mjs "$@"
}

# Waits until the chain has finished: no document waiting for the DIAN, no outbox event left to publish, and an empty
# queue (ready, delayed and reserved), on three samples in a row. It watches the host sampler's lines as they come and
# reads the queue's and the database's latest lines with each. It returns 3 after <seconds>, and 5 at once when a
# container of the stack that was running at the scenario's start has stopped, since the chain cannot finish without
# it; it stops the run when a sampler stops, the host sampler included.
wait_for_chain() {
  folder=$1
  cap=$2
  what=$3
  say "waiting for the chain to finish $what (at most $cap seconds)"
  code=0
  # The host sampler's lines drive the wait: should it stop writing, tail ends a minute past the cap, and the wait fails.
  timeout "$((cap + 60))" tail -n 0 -F "$folder/containers.ndjson" 2> /dev/null | awk -v cap="$cap" -v containers="$folder/containers.ndjson" -v database="$folder/database.ndjson" -v queue="$folder/queue.ndjson" '
    function field(line, name,   found) {
      if (match(line, "\"" name "\": ?-?[0-9.]+")) { found = substr(line, RSTART, RLENGTH); sub(/^[^:]*: ?/, "", found); return found + 0 }
      return -1
    }
    function latest(file,   line, last) {
      last = ""
      while ((getline line < file) > 0) last = line
      close(file)
      return last
    }
    # The containers of the stack: those in the first line of the host sampler, except for the runs of k6, of the
    # summary and of the storage setup, which end by themselves.
    BEGIN {
      if ((getline first < containers) > 0) {
        while (match(first, /"name":"[^"]*"/)) {
          name = substr(first, RSTART + 8, RLENGTH - 9)
          first = substr(first, RSTART + RLENGTH)
          if (name !~ /^(k6|e2e|init)-/) stack[name] = 1
        }
      }
      close(containers)
    }
    {
      for (name in stack) if (index($0, "\"name\":\"" name "\"") == 0) { printf "load: %s stopped, so the chain cannot finish\n", name; done = 1; exit 5 }
      up = field($0, "up")
      if (start == "") start = up
      d = latest(database); q = latest(queue)
      if (d == "" || q == "") { if (up - start > 30) { print "load: the samplers wrote nothing in 30 seconds"; done = 1; exit 4 } ; next }
      if (up - field(d, "up") > 15 || up - field(q, "up") > 15) { print "load: a sampler stopped writing"; done = 1; exit 4 }
      if (field(d, "waiting") == 0 && field(d, "outbox") == 0 && field(q, "ready") == 0 && field(q, "delayed") == 0 && field(q, "reserved") == 0) {
        if (++quiet >= 3) { done = 1; exit 0 }
      } else quiet = 0
      if (up - start > cap) { printf "load: %d documents still waiting and %d jobs in the queue after %d seconds\n", field(d, "waiting"), field(q, "ready") + field(q, "delayed") + field(q, "reserved"), cap; done = 1; exit 3 }
    }
    # The lines ended before any verdict: tail stopped, so the host sampler wrote nothing for a minute past the cap.
    END { if (!done) { print "load: the host sampler stopped writing"; exit 4 } }' || code=$?
  [ "$code" != 4 ] || die "the samplers stopped while waiting for the chain to finish $what."
  return "$code"
}

# The state of each container of the load's project (docker inspect), at the end of a scenario: for one that stopped,
# its exit code and whether the kernel killed it for memory.
container_states() {
  ids=$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT")
  if [ -z "$ids" ]; then
    printf '[]\n'
    return 0
  fi
  # shellcheck disable=SC2086 # the ids are words
  docker inspect --format '{"name":"{{index .Config.Labels "com.docker.compose.service"}}-{{index .Config.Labels "com.docker.compose.container-number"}}","status":"{{.State.Status}}","exit_code":{{.State.ExitCode}},"oom_killed":{{.State.OOMKilled}},"restarts":{{.RestartCount}}}' $ids |
    awk 'BEGIN { printf "[" } { printf "%s%s", (NR > 1 ? "," : ""), $0 } END { print "]" }'
}

# One scenario, from nothing to nothing: <name>, under the run's folder.
scenario() {
  name=$1
  folder="$run/$name"
  inside="/results/${folder#"$RESULTS"/}"
  mkdir -p "$folder"

  say "$name: the machine's profile"
  sh scripts/load/machine.sh > "$folder/machine.json" || die "$name: the machine's profile failed."
  say "$name: the stack (compose project $PROJECT)"
  stack_up
  sh scripts/load/machine.sh limits "$PROJECT" > "$folder/limits.json" || die "$name: the containers' limits could not be read."
  settings > "$folder/settings.json" || die "$name: the backend's settings could not be read."
  QUEUE_KEY=$(queue_key) || die "$name: the queue's Redis key could not be read."
  case $QUEUE_KEY in
    *queues:?*) ;;
    *) die "$name: the queue's Redis key is not one: $QUEUE_KEY" ;;
  esac

  # The samplers write to the scenario's folder (compose.load.yaml reads LOAD_DIR and QUEUE_KEY).
  export LOAD_DIR="$inside" QUEUE_KEY
  compose --profile load up -d queue-sampler db-sampler || die "$name: the samplers did not start."
  sh scripts/load/containers.sh "$PROJECT" "$folder/containers.ndjson" &
  host_sampler=$!

  plan=$(summary plan "$inside" "$name") || die "$name: config.json has no plan for it."
  # shellcheck disable=SC2086 # the plan is numbers: the drain's cap, the seconds of a run, then the rates
  set -- $plan
  cap=$1
  seconds=$2
  shift 2

  say "$name: the setup"
  k6_run prepare.js "$folder" || die "$name: the setup failed."
  wait_for_chain "$folder" "$cap" "the setup's invoices" || die "$name: the chain did not finish the setup's invoices, so nothing was measured."

  if [ "$name" = steps ]; then
    index=0
    for rate do
      index=$((index + 1))
      label=$(printf 'step-%02d' "$index")
      say "steps: $label, $rate operations a second for $seconds seconds"
      k6_mix "$folder/$label" "steps-$index" "$rate" "$seconds" || die "steps: k6 failed in $label."
      code=0
      summary step "$inside" "$label" || code=$?
      case $code in
        0) ;;
        1) say "steps: the steps stop at $label"; break ;;
        *) die "steps: the summary of $label failed." ;;
      esac
    done
  else
    say "$name: $1 operations a second for $seconds seconds"
    k6_mix "$folder/run" "$name" "$1" "$seconds" || die "$name: k6 failed."
  fi

  # When the chain does not finish, the product check still reads what there is, and says what was left.
  drained=0
  wait_for_chain "$folder" "$cap" 'the measured load' || drained=$?
  [ "$drained" = 0 ] || say "$name: the chain did not finish the measured load; the product check reads what there is."
  say "$name: what the product check reads"
  k6_run collect.js "$folder" || die "$name: what the product check reads could not be read."

  # The host sampler first, so its last line still has the other samplers among the stack's containers.
  stop_host_sampler
  compose --profile load stop queue-sampler db-sampler || die "$name: the samplers did not stop."
  container_states > "$folder/states.json" || die "$name: the containers' states could not be read."

  say "$name: the summary and the product check"
  code=0
  summary scenario "$inside" || code=$?
  [ "$drained" = 0 ] || code=1

  say "$name: removing the load stack"
  remove_stack || die "$name: the load stack could not be removed."
  return "$code"
}

[ $# -ge 1 ] || usage
command=$1

case $command in
  down)
    remove_stack
    exit 0
    ;;
  all | scenario | up) ;;
  *) usage ;;
esac

preflight
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP
new_run

case $command in
  all)
    failed=''
    for name in steps sustained; do
      scenario "$name" || failed="$failed $name"
    done
    say "results: $run"
    [ -z "$failed" ] || die "failed:$failed (summary.json in each scenario's folder says why)."
    ;;
  scenario)
    [ $# -eq 2 ] || usage
    case $2 in
      steps | sustained | smoke) ;;
      *) usage ;;
    esac
    scenario "$2" || die "$2 failed (summary.json in its folder says why)."
    say "results: $run/$2"
    ;;
  up)
    folder="$run/up"
    mkdir -p "$folder"
    stack_up
    say 'the setup'
    k6_run prepare.js "$folder" || die 'the setup failed.'
    leave_up=1
    say "the load stack is up, with its setup: compose project $PROJECT, no published port. make load-down removes it."
    ;;
esac
