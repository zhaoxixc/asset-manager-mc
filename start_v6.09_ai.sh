#!/usr/bin/env bash
set -euo pipefail

engine="${CONTAINER_ENGINE:-docker}"
name="${CONTAINER_NAME:-asset-manager-v6.09_ai}"
data_dir="${DATA_DIR:-/opt/asset-manager/data}"
env_file="${ENV_FILE:-/opt/asset-manager/.env}"
port="${PORT:-8092}"

if [[ ! -r "$env_file" ]]; then
  printf '无法读取环境文件：%s（可通过 ENV_FILE 指定生产配置）\n' "$env_file" >&2
  exit 1
fi
if [[ ! -d "$data_dir" ]]; then
  printf '数据目录不存在：%s（请先确认或通过 DATA_DIR 指定）\n' "$data_dir" >&2
  exit 1
fi

exec "$engine" run -d \
  --name "$name" \
  --pull=never \
  --network host \
  -v "$data_dir:/app/server/data" \
  --env-file "$env_file" \
  -e "PORT=$port" \
  --restart unless-stopped \
  docker.io/library/asset-manager:6.09_ai
