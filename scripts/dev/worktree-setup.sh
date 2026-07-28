#!/usr/bin/env bash
# Agent-relay worktree bootstrap (referenced by .agents/agent-relay/adapter.json).
# Prepares a fresh git worktree of this repo for immediate task work with the
# exact locked toolchain. Requires Node 24.18.0 to already be on PATH.
set -euo pipefail

corepack prepare pnpm@11.17.0 --activate
pnpm install --frozen-lockfile

echo "worktree ready: $(pwd)"
