#!/usr/bin/env bash
set -euo pipefail

target=${1:?Choose a deployment target}
case "$target" in
  frontend|backend) ;;
  *) exit 2 ;;
esac
read -r action digest registry_user extra <<< "${SSH_ORIGINAL_COMMAND:-}"
[[ "$action" == "deploy-$target" && -z "$extra" ]]
[[ "$digest" =~ ^sha256:[0-9a-f]{64}$ && "$registry_user" =~ ^[A-Za-z0-9_-]+$ ]]
exec sudo -n -- "/usr/local/libexec/typstoria/publish-$target" "$digest" "$registry_user"
