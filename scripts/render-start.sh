#!/usr/bin/env bash
# Render startup script for Spyro Studio (chat only).
set -euo pipefail

echo "[render] Starting Spyro Studio..."

# Writable workspace + config directories (Render free tier is ephemeral).
mkdir -p /tmp/spyro-workspace
mkdir -p /tmp/spyro-config

# Point the server at writable paths (no root-owned ~/.claude-free).
export HOME=/tmp/spyro-home
mkdir -p "$HOME/.claude-free"
mkdir -p "$HOME/claude-projects"

# The server reads PORT from the environment (Render sets it).
echo "[render] PORT=${PORT:-8791}"
echo "[render] PROVIDER=${PROVIDER:-nvidia}"
echo "[render] MODEL=${MODEL:-nvidia/nemotron-3.5-lightning-30b-a3b}"

# Start the compiled server (binds 0.0.0.0 because CLAUDE_FREE_DESKTOP is unset).
exec node server/dist/index.js
