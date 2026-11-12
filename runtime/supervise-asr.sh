# The app keeps the write end of stdin open for the lifetime of this engine.
# A native application quit or crash closes the pipe even if its exit hooks never run.
socket_dir=$1
shift
exec 3<&0
"$@" </dev/null 3<&- &
engine=$!
(
  IFS= read -r unused <&3 || :
  kill -TERM "$engine" 2>/dev/null || :
) &
watcher=$!
wait "$engine"
engine_result=$?
kill "$watcher" 2>/dev/null || :
wait "$watcher" 2>/dev/null || :
if [ -n "$socket_dir" ]; then
  /bin/rm -f "$socket_dir/asr.sock"
  /bin/rmdir "$socket_dir" 2>/dev/null || :
fi
exit "$engine_result"
