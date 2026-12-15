#!/bin/sh
# The host sampler of the load test: scripts/load.sh starts it on the host beside the run and stops it at the end.
#
#   sh scripts/load/containers.sh <compose project> <output file>
#
# Once a second it appends one line of JSON to the output file, read from the files of cgroup v2 under /sys/fs/cgroup
# (each container's own: system.slice/docker-<id>.scope with Docker's systemd cgroup driver, docker/<id> with cgroupfs).
# For each container of the compose project: its service and number, and the first 12 characters of its id (each k6
# run is a container of its own with the same name); its memory now, the anonymous memory within it, which the kernel
# cannot reclaim without swap, the inactive file pages within
# it, its peak and its limit; the times it reached the limit and the processes the kernel killed for memory; its CPU
# time so far; and its processes. The other containers on the machine only as a count and totals of memory and CPU
# time: none of their names, ids or images is written. Beside them, the machine's CPU times (/proc/stat), its
# available memory (/proc/meminfo) and its load (/proc/loadavg). The time since the machine started (/proc/uptime)
# marks each line; the queue sampler's lines map it to the clock. The project's containers are named from their
# compose labels, read again only when the set of containers changes. The one-second pause sets the sampling period;
# nothing waits on it.
set -u

project=$1
out=$2
root=/sys/fs/cgroup

known=''
previous=''

# The project's containers: name_<id>=<service>-<number>, for every id docker ps lists with the project's label. All of
# them, not only the running ones: a container's cgroup appears while it starts, before docker ps lists it as running,
# and a container the refresh missed would be counted among the others until the set of containers changes again.
refresh() {
  for id in $known; do
    unset "name_$id"
  done
  known=''
  listing=$(docker ps --all --no-trunc --filter "label=com.docker.compose.project=$project" --format '{{.ID}} {{.Label "com.docker.compose.service"}} {{.Label "com.docker.compose.container-number"}}')
  while read -r id service number; do
    [ -n "$id" ] || continue
    eval "name_$id=\"\$service-\${number:-1}\""
    known="$known $id"
  done <<EOF
$listing
EOF
}

# One value of a file of key and value lines, such as memory.stat, into found: 0 when the key is missing, and a failure
# when the file is gone (its container stopped). No subshell: the sampler forks nothing but docker ps and sleep.
value_of() {
  found=0
  [ -r "$1" ] || return 1
  while read -r key value rest; do
    if [ "$key" = "$2" ]; then
      found=$value
      break
    fi
  done < "$1"
}

while :; do
  read -r up idle < /proc/uptime
  set -- "$root"/system.slice/docker-*.scope "$root"/docker/*
  if [ "$*" != "$previous" ]; then
    refresh
    previous=$*
  fi

  containers=''
  others=0
  others_memory=0
  others_cpu=0
  for dir do
    [ -f "$dir/memory.current" ] && [ -f "$dir/cpu.stat" ] || continue
    id=${dir##*/}
    id=${id#docker-}
    id=${id%.scope}
    case $id in
      *[!0-9a-f]*) continue ;;
    esac
    eval "name=\${name_$id:-}"
    read -r memory 2>/dev/null < "$dir/memory.current" || continue
    value_of "$dir/cpu.stat" usage_usec 2>/dev/null || continue
    cpu=$found
    if [ -z "$name" ]; then
      others=$((others + 1))
      others_memory=$((others_memory + memory))
      others_cpu=$((others_cpu + cpu))
      continue
    fi
    limit=null
    read -r limit 2>/dev/null < "$dir/memory.max" || limit=null
    [ "$limit" = max ] && limit=null
    peak=null
    [ -f "$dir/memory.peak" ] && { read -r peak 2>/dev/null < "$dir/memory.peak" || peak=null; }
    value_of "$dir/memory.stat" inactive_file 2>/dev/null
    inactive=$found
    value_of "$dir/memory.stat" anon 2>/dev/null
    anon=$found
    value_of "$dir/memory.events" max 2>/dev/null
    hits=$found
    value_of "$dir/memory.events" oom_kill 2>/dev/null
    kills=$found
    pids=null
    [ -f "$dir/pids.current" ] && { read -r pids 2>/dev/null < "$dir/pids.current" || pids=null; }
    short=${id%"${id#????????????}"}
    containers="$containers${containers:+,}{\"name\":\"$name\",\"id\":\"$short\",\"memory\":$memory,\"anon\":$anon,\"inactive_file\":$inactive,\"peak\":$peak,\"limit\":$limit,\"limit_hits\":$hits,\"oom_kills\":$kills,\"cpu_us\":$cpu,\"pids\":$pids}"
  done

  read -r label user nice system idle_ticks iowait irq softirq steal rest < /proc/stat
  value_of /proc/meminfo MemAvailable:
  available=$found
  read -r load1 load5 load15 rest < /proc/loadavg
  printf '{"up":%s,"containers":[%s],"others":{"count":%s,"memory":%s,"cpu_us":%s},"machine":{"cpu_ticks":[%s,%s,%s,%s,%s,%s,%s,%s],"memory_available_kb":%s,"load":[%s,%s,%s]}}\n' \
    "$up" "$containers" "$others" "$others_memory" "$others_cpu" \
    "$user" "$nice" "$system" "$idle_ticks" "$iowait" "$irq" "$softirq" "$steal" "$available" "$load1" "$load5" "$load15" >> "$out"
  sleep 1
done
