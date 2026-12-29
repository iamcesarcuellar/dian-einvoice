#!/bin/sh
# The Docker images this project's earlier builds left behind, and their removal: make clean-images, make nuke, make
# cloud-clean, and the functions step of scripts/deploy.sh in the local stage. An image is this project's when one of its
# references is:
#
#   - a tag of a repository compose.yaml builds, dian-einvoice-<service>;
#   - the functions' repository in the local emulator, localhost:8604/000000000000/us-east-1/dian-einvoice-local-functions:
#     make cloud-up pushes the image there, and the emulator pulls an image it runs back under that name when Docker no
#     longer has it, by digest and untagged;
#   - for an image with no reference left, the label compose puts on what it builds, com.docker.compose.project=dian-einvoice.
#
# An image that also carries a reference of anything else is never touched. Nothing is pruned and nothing is forced:
# when Docker refuses, because a container uses the image, the image stays and the script says so. The images the
# emulator's ECR keeps for a rollback live in its registry's volume, which only make cloud-clean removes.
#
#   sh scripts/images.sh list [<image>]         what remove deletes, each image with the size it frees on its own
#   sh scripts/images.sh remove [<image>]       lists, deletes and says how much it freed: every image of this project
#                                               except the :latest ones and the functions image the emulated cloud
#                                               runs, <image> (by default the one its api function runs, or else the
#                                               one make cloud-up deployed last, infra/functions/.image)
#   sh scripts/images.sh after-deploy <image>   the same for what make cloud-up builds and pushes: the functions images
#                                               except <image>, which every function runs now, and the untagged images
#                                               of cdk, functions and lambda
#   sh scripts/images.sh after-clean            once make cloud-clean removed the emulator's registry: Docker's references to
#                                               the functions' repository there, the tag make cloud-up pushed the image under
#                                               and its digest. It removes references only, never an image
#   sh scripts/images.sh remove-all             every image of this project, the :latest ones included (make nuke)
set -eu

action="${1:-list}"
image="${2:-}"
compose="docker compose --env-file backend/.env"
pushed="localhost:8604/000000000000/us-east-1/dian-einvoice-local-functions"

case "$action" in
  list | remove) scope=earlier ;;
  after-deploy) scope=cloud ;;
  after-clean) scope=pushed ;;
  remove-all) scope=all ;;
  *)
    echo "usage: sh scripts/images.sh list|remove [<image>]|after-deploy <image>|after-clean|remove-all" >&2
    exit 2
    ;;
esac

if [ "$scope" = cloud ] && [ -z "$image" ]; then
  echo "usage: sh scripts/images.sh after-deploy <image>, the image every function runs now, by digest" >&2
  exit 2
fi

# The functions image the emulated cloud runs: the one its api function runs while the emulator is up, or else the one
# make cloud-up deployed last.
if [ "$scope" = earlier ] && [ -z "$image" ]; then
  if [ -n "$($compose --profile cloud ps --status running --quiet floci 2>/dev/null)" ]; then
    image=$($compose --profile cloud run --rm --no-deps -T -e STAGE=local functions-deploy node scripts/release.mjs current-image 2>/dev/null || true)
  fi

  if [ -z "$image" ] && [ -f infra/functions/.image ]; then
    image=$(cat infra/functions/.image)
  fi
fi

digest=""
if [ "$scope" != all ]; then
  case "$image" in
    *@sha256:*) digest="${image##*@}" ;;
  esac
fi

# The repositories of the images compose.yaml builds, in every profile, between spaces. Without them no image is known
# to be this project's, so the script stops instead of saying there is nothing to remove.
if ! built=$($compose --profile '*' config --images); then
  echo "scripts/images.sh: docker compose could not list the images this project builds, so it lists and removes none." >&2
  exit 1
fi
repositories=" $(echo "$built" | sed 's/:.*//' | grep '^dian-einvoice-' | sort -u | tr '\n' ' ')"

# The kind of a repository, the same in every awk program below: project, functions or other.
kinds='
  function repository(reference) { sub(/@.*$/, "", reference); sub(/:[^:\/]*$/, "", reference); return reference }
  function kind(name) {
    if (name == pushed) return "functions"
    if (index(repositories, " " name " ") > 0) return "project"
    return "other"
  }'

# Every image with a reference of this project (--all: Docker hides an untagged one that keeps a digest), then every one
# with no tag that compose built for it.
ids=$({
  docker image ls --all --no-trunc --format '{{.ID}} {{.Repository}}' | awk -v repositories="$repositories" -v pushed="$pushed" "$kinds"'
    kind($2) != "other" { print $1 }'
  docker image ls --no-trunc --quiet --filter dangling=true --filter label=com.docker.compose.project=dian-einvoice
} | sort -u)

# Sizes as Docker gives them (1000 bytes to the kB), to bytes and back.
bytes() {
  echo "$1" | awk '{ n = $0 + 0; unit = $0; sub(/^[0-9.]+/, "", unit); f = 1; if (unit == "kB") f = 1e3; else if (unit == "MB") f = 1e6; else if (unit == "GB") f = 1e9; else if (unit == "TB") f = 1e12; printf "%.0f\n", n * f }'
}
human() {
  awk -v b="$1" 'BEGIN { if (b >= 1e9) printf "%.2fGB\n", b / 1e9; else if (b >= 1e6) printf "%.1fMB\n", b / 1e6; else if (b >= 1e3) printf "%.1fkB\n", b / 1e3; else printf "%dB\n", b }'
}
images() {
  if [ "$1" -eq 1 ]; then echo "1 image"; else echo "$1 images"; fi
}
total() {
  bytes "$(docker system df --format '{{.Type}} {{.Size}}' | awk '$1 == "Images" { print $2 }')"
}

if [ -z "$ids" ]; then
  echo "No image of this project to remove."
  exit 0
fi

# shellcheck disable=SC2086
details=$(docker image inspect --format '{{.Id}} {{.Created}}{{range .RepoTags}} tag={{.}}{{end}}{{range .RepoDigests}} digest={{.}}{{end}}' $ids)
# make cloud-clean removed the emulator's registry, so Docker lets go of its references to the functions' repository
# there: the tag make cloud-up pushed the image under, and its digest. A reference goes only from an image that keeps
# one of this project's repositories, as dian-einvoice-lambda:latest does, so no image is deleted. An image that only
# that repository names stays for make clean-images, and the script says so.
if [ "$scope" = pushed ]; then
  pushes=$(echo "$details" | awk -v repositories="$repositories" -v pushed="$pushed" "$kinds"'
    {
      own = ""; project = 0; foreign = 0
      for (i = 3; i <= NF; i++) {
        reference = substr($i, index($i, "=") + 1); k = kind(repository(reference))
        if (k == "functions") own = own " " reference; else if (k == "project") project++; else foreign++
      }
      decision = foreign > 0 ? "foreign" : (project > 0 ? "untag" : "alone")
      count = split(own, names, " ")
      for (i = 1; i <= count; i++) print decision, names[i]
    }')

  if [ -z "$pushes" ]; then
    echo "Docker holds no reference to the functions' repository in the emulator."
    exit 0
  fi

  echo "$pushes" | while read -r decision reference; do
    if [ "$decision" = foreign ]; then
      echo "Kept $reference: its image also carries a reference of something else."
    elif [ "$decision" = alone ]; then
      echo "Kept $reference: its image has no other reference. make clean-images removes it."
    elif docker image inspect "$reference" >/dev/null 2>&1; then
      # Docker drops a repository's digest with its last tag: the reference may be gone already.
      if reason=$(docker image rm "$reference" 2>&1 >/dev/null); then
        echo "Removed $reference."
      else
        echo "Kept $reference: $reason"
      fi
    fi
  done
  exit 0
fi

# The service an image with no reference was built for: those come from compose, with its labels.
services=$(echo "$details" | awk 'NF == 2 { print $1 }' | while read -r id; do
  docker image inspect --format '{{.Id}} {{index .Config.Labels "com.docker.compose.service"}}' "$id"
done)
sizes=$(docker system df -v --format '{{range .Images}}{{.ID}} {{.UniqueSize}}{{println}}{{end}}')

# One line per image: what to do with it (remove, latest, deployed, foreign or skip), its id, the day it was created,
# the bytes it frees on its own, what it was built for, and its references, tags first.
plan=$(printf '%s\n--\n%s\n--\n%s\n' "$sizes" "$services" "$details" | awk -v scope="$scope" -v digest="$digest" -v repositories="$repositories" -v pushed="$pushed" "$kinds"'
  function bytes(text,   n, unit) { n = text + 0; unit = text; sub(/^[0-9.]+/, "", unit); return n * (unit == "kB" ? 1e3 : unit == "MB" ? 1e6 : unit == "GB" ? 1e9 : unit == "TB" ? 1e12 : 1) }
  $0 == "--" { section++; next }
  section == 0 { if (!($1 in size)) size[$1] = bytes($2); next }
  section == 1 { service[$1] = $2; next }
  {
    latest = 0; deployed = 0; foreign = 0; functions = 0; references = ""
    for (i = 3; i <= NF; i++) {
      type = substr($i, 1, index($i, "=") - 1); reference = substr($i, index($i, "=") + 1); k = kind(repository(reference))
      if (k == "other") foreign = 1
      if (k == "functions") functions = 1
      if (type == "tag" && k == "project" && reference ~ /:latest$/) latest = 1
      if (type == "digest" && k == "functions" && digest != "" && substr(reference, length(reference) - length(digest) + 1) == digest) deployed = 1
      references = references " " reference
    }
    built = ($1 in service) && service[$1] != "" ? service[$1] : "-"
    if (foreign) decision = "foreign"
    else if (scope != "all" && latest) decision = "latest"
    else if (scope != "all" && deployed) decision = "deployed"
    else if (scope == "cloud" && !functions && !(references == "" && (built == "cdk" || built == "functions" || built == "lambda"))) decision = "skip"
    else decision = "remove"
    printf "%s %s %s %.0f %s%s\n", decision, $1, substr($2, 1, 10), ($1 in size) ? size[$1] : 0, built, references
  }' | sort -k3,3 -k2,2)

removable=$(echo "$plan" | awk '$1 == "remove"' | wc -l | tr -d ' ')
case "$scope" in
  earlier) heading="This project's images that make clean-images removes, with the size each one frees on its own:" ;;
  cloud) heading="The images earlier deployments of the emulated cloud left behind, with the size each one frees on its own:" ;;
  all) heading="Every image of this project, with the size each one frees on its own:" ;;
esac

if [ "$removable" -eq 0 ]; then
  echo "No image of this project to remove."
else
  echo "$heading"
  echo "$plan" | awk '$1 == "remove" {
    name = NF > 5 ? $6 : "untagged, built for " $5
    size = $4 >= 1e9 ? sprintf("%.2fGB", $4 / 1e9) : $4 >= 1e6 ? sprintf("%.1fMB", $4 / 1e6) : $4 >= 1e3 ? sprintf("%.1fkB", $4 / 1e3) : sprintf("%dB", $4)
    printf "  %9s  %s  %s  %s\n", size, $3, substr($2, 8, 12), name
  }'
  own=$(echo "$plan" | awk '$1 == "remove" { own += $4 } END { printf "%.0f\n", own }')
  if [ "$removable" -eq 1 ]; then
    echo "1 image, $(human "$own") of its own."
  else
    echo "$removable images, $(human "$own") of their own."
  fi
fi

# What stays, and why.
if [ "$scope" = earlier ]; then
  kept="the $(echo "$plan" | awk '$1 == "latest"' | wc -l | tr -d ' ') :latest images"
  if [ -n "$digest" ] && echo "$plan" | grep -v '^remove ' | grep -q "@$digest"; then
    kept="$kept, and the functions image deployed, $(echo "$digest" | cut -c1-19)"
  fi
  echo "It keeps $kept."
fi
echo "$plan" | awk '$1 == "foreign" { name = NF > 5 ? $6 : $2; printf "It keeps %s: it also carries a reference of something else.\n", name }'

if [ "$action" = list ] || [ "$removable" -eq 0 ]; then
  exit 0
fi

before=$(total)
removed=0
refused=0
while read -r decision id created size built references; do
  [ "$decision" = remove ] || continue
  name="${references%% *}"
  [ -n "$name" ] || name="$(echo "$id" | cut -c8-19), untagged, built for $built"
  reason=""

  if [ -z "$references" ]; then
    reason=$(docker image rm "$id" 2>&1 >/dev/null) || true
  else
    # Every reference, tags first: the last one deletes the image, unless a container uses it.
    for reference in $references; do
      if docker image inspect "$reference" >/dev/null 2>&1; then
        reason=$(docker image rm "$reference" 2>&1 >/dev/null) || true
      fi
    done
  fi

  if docker image inspect "$id" >/dev/null 2>&1; then
    refused=$((refused + 1))
    echo "Kept $name: ${reason:-Docker did not remove it.}"
  else
    removed=$((removed + 1))
    echo "Removed $name."
  fi
done <<EOF
$plan
EOF

after=$(total)
freed=$(awk -v before="$before" -v after="$after" 'BEGIN { printf "%.0f\n", (before > after ? before - after : 0) }')
summary="Removed $(images "$removed")"
if [ "$refused" -gt 0 ]; then
  summary="$summary, and kept $refused that Docker refused to remove"
fi
echo "$summary. Freed $(human "$freed"): Docker's images took $(human "$before") before, and take $(human "$after") now."
