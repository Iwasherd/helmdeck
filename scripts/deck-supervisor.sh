#!/usr/bin/env bash
set -uo pipefail

if [ "$#" -eq 0 ]; then
  echo "Usage: deck-supervisor.sh command [args...]" >&2
  exit 64
fi

log_file="${DECK_SUPERVISOR_LOG:-/dev/null}"
restart_delay="${DECK_RESTART_DELAY_SECONDS:-2}"
max_restart_delay="${DECK_RESTART_MAX_DELAY_SECONDS:-30}"
stable_seconds="${DECK_RESTART_STABLE_SECONDS:-60}"
active_pid=""
stop_requested=0

log_supervisor() {
  printf '[supervisor] %s %s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$*" >>"$log_file"
}

request_stop() {
  stop_requested=1
  if [ -n "$active_pid" ]; then
    kill -TERM "$active_pid" 2>/dev/null || true
  fi
}

trap request_stop INT TERM HUP

delay="$restart_delay"
while true; do
  started_at="$(date +%s)"
  "$@" >>"$log_file" 2>&1 &
  active_pid=$!
  log_supervisor "started pid=$active_pid"

  status=0
  if wait "$active_pid"; then
    status=0
  else
    status=$?
  fi
  active_pid=""

  if [ "$stop_requested" -eq 1 ]; then
    log_supervisor "stop requested"
    exit 0
  fi
  if [ "$status" -eq 0 ]; then
    log_supervisor "exited normally; automatic restart disabled for this exit"
    exit 0
  fi

  ended_at="$(date +%s)"
  runtime=$((ended_at - started_at))
  if [ "$runtime" -ge "$stable_seconds" ]; then
    delay="$restart_delay"
  fi
  log_supervisor "crashed status=$status runtime=${runtime}s; restarting in ${delay}s"

  sleep "$delay" &
  active_pid=$!
  if ! wait "$active_pid"; then
    :
  fi
  active_pid=""
  if [ "$stop_requested" -eq 1 ]; then
    log_supervisor "stop requested during restart delay"
    exit 0
  fi

  next_delay=$((delay * 2))
  if [ "$next_delay" -gt "$max_restart_delay" ]; then
    next_delay="$max_restart_delay"
  fi
  delay="$next_delay"
done
