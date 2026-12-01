#!/usr/bin/env bash
set -euo pipefail

digest=${1:?Pass a frontend image digest}
registry_user=${2:?Pass the registry username}
[[ "$digest" =~ ^sha256:[0-9a-f]{64}$ && "$registry_user" =~ ^[A-Za-z0-9_-]+$ ]]
root=/srv/typstoria/frontend
image="ghcr.io/typstoria/frontend@$digest"
umask 077
exec 9>"$root/deploy.lock"
flock -x 9

DOCKER_CONFIG=$(mktemp -d)
export DOCKER_CONFIG
trap 'rm -rf -- "$DOCKER_CONFIG"; rm -f -- "$root/.image-next"' EXIT
docker login ghcr.io --username "$registry_user" --password-stdin

compose() {
  TYPSTORIA_FRONTEND_IMAGE=$1 docker compose --project-name typstoria-frontend \
    --file "$root/compose.yaml" "${@:2}"
}

previous=''
if [[ -s "$root/image" ]]; then
  previous=$(cat "$root/image")
  [[ "$previous" =~ ^ghcr\.io/typstoria/frontend@sha256:[0-9a-f]{64}$ ]]
fi
compose "$image" pull frontend
if ! compose "$image" up -d --wait --wait-timeout 45 frontend; then
  if [[ -n "$previous" && "$previous" != "$image" ]]; then
    compose "$previous" up -d --wait --wait-timeout 45 frontend
  elif [[ -z "$previous" ]]; then
    compose "$image" rm --stop --force frontend
  fi
  exit 1
fi
printf '%s\n' "$image" > "$root/.image-next"
mv -f -- "$root/.image-next" "$root/image"
