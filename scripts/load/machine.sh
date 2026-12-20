#!/bin/sh
# The machine's profile for the load test's summary, written by scripts/load.sh at the start of each scenario. It prints
# one object of JSON and nothing else about the machine: no user, no host name, no path.
#
#   sh scripts/load/machine.sh                 the processor, the memory and the swap, the disk, the system and Docker,
#                                              plus the count of the running containers and the memory they use,
#                                              together
#   sh scripts/load/machine.sh limits <name>   the memory limit and the processor limits of each container of the
#                                              compose project <name>, by service and number
#
# The disk is the file system of the repository and of Docker's data, by size only. The system is its name and version,
# the kernel's version and the kernel's clock source, the counter its clock rests on (null when it cannot be read);
# under Windows the only thing said is that it is WSL 2. The other containers are only counted and their memory added
# up from their cgroups, never named.
set -eu

if [ "${1:-}" = limits ]; then
  project=$2
  ids=$(docker ps -q --filter "label=com.docker.compose.project=$project")
  printf '['
  separator=''
  if [ -n "$ids" ]; then
    # shellcheck disable=SC2086 # one argument per id
    docker inspect --format '{{index .Config.Labels "com.docker.compose.service"}} {{index .Config.Labels "com.docker.compose.container-number"}} {{.HostConfig.Memory}} {{.HostConfig.NanoCpus}} {{.HostConfig.CpuQuota}} {{.HostConfig.CpuPeriod}}' $ids |
      sort | while read -r service number memory nanocpus quota period; do
        printf '%s{"name":"%s-%s","memory_limit":%s,"nano_cpus":%s,"cpu_quota":%s,"cpu_period":%s}' "$separator" "$service" "${number:-1}" "$memory" "$nanocpus" "$quota" "$period"
        separator=','
      done
  fi
  printf ']\n'
  exit 0
fi

# Sizes in bytes of the file system holding a path; null when it cannot be read.
disk() {
  df -Pk "$1" 2>/dev/null | awk 'NR == 2 { printf "{\"size\":%d,\"used\":%d,\"available\":%d}", $2 * 1024, $3 * 1024, $4 * 1024; found = 1 } END { if (!found) printf "null" }'
}

model=$(awk -F ': ' '/^model name/ { print $2; exit }' /proc/cpuinfo | sed 's/["\\]//g')
processors=$(grep -c '^processor' /proc/cpuinfo)
memory=$(awk '/^MemTotal:/ { printf "%d", $2 * 1024 }' /proc/meminfo)
swap=$(awk '/^SwapTotal:/ { printf "%d", $2 * 1024 }' /proc/meminfo)
system=$(. /etc/os-release && printf '%s' "${PRETTY_NAME:-$NAME}" | sed 's/["\\]//g')
release=$(uname -r)
kernel=${release%%-*}
case $release in
  *WSL2*) wsl='"WSL 2"' ;;
  *) wsl=null ;;
esac
clock_source=$(tr -cd 'A-Za-z0-9_-' 2> /dev/null < /sys/devices/system/clocksource/clocksource0/current_clocksource || true)
if [ -n "$clock_source" ]; then
  clock_source="\"$clock_source\""
else
  clock_source=null
fi
engine=$(docker version --format '{{.Server.Version}}')
compose=$(docker compose version --short)
cgroup=$(docker info --format '{{.CgroupVersion}} {{.CgroupDriver}}')
root=$(docker info --format '{{.DockerRootDir}}')

count=0
used=0
for dir in /sys/fs/cgroup/system.slice/docker-*.scope /sys/fs/cgroup/docker/*; do
  [ -f "$dir/memory.current" ] || continue
  read -r current < "$dir/memory.current" || continue
  count=$((count + 1))
  used=$((used + current))
done

printf '{"processor":{"model":"%s","count":%s},"memory":%s,"swap":%s,"disk":{"repository":%s,"docker":%s},' \
  "$model" "$processors" "$memory" "${swap:-null}" "$(disk .)" "$(disk "$root")"
printf '"system":{"name":"%s","kernel":"%s","windows":%s,"clock_source":%s},' "$system" "$kernel" "$wsl" "$clock_source"
printf '"docker":{"engine":"%s","compose":"%s","cgroup_version":"%s","cgroup_driver":"%s"},' "$engine" "$compose" "${cgroup%% *}" "${cgroup#* }"
printf '"other_containers":{"count":%s,"memory":%s}}\n' "$count" "$used"
