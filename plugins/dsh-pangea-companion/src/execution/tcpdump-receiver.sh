# Invoked over one non-PTY SSH channel under a device-side timeout.
# stdin is exactly one binary followed by a commit line (or EOF on cancellation).
LC_ALL=C
export LC_ALL
umask 077
set -f
size=$1
hash=$2
marker=$3
filter=$4
shift 4
near=$marker
no_promisc=-p
if [ "$1" = --mixed ]; then
    near=$2
    shift 2
    # Mixed mode needs nearest-bridge multicast even when the NIC has no
    # subscription. Let tcpdump request it for the lifetime of its socket.
    no_promisc=
fi
dir=/tmp/pangea-link-$marker
tool=$dir/tcpdump
listeners=
readers=
pipes=

cleanup() {
    rc=$?
    trap '' HUP INT TERM PIPE
    # Some shells deliver TERM while read still has an empty IFS.
    IFS=' '
    trap - EXIT
    # Only our own children. Early EOF can arrive before the reader and writer
    # finish opening their FIFO or installing signal handlers. No data is
    # committed on this path, so neither child needs a graceful drain.
    if [ "$rc" != 0 ]; then
        for pid in $listeners $readers; do kill -KILL "$pid" 2>/dev/null || :; done
    else
        for pid in $listeners; do kill -TERM "$pid" 2>/dev/null || rc=52; done
    fi
    # Unlink first, even if a driver hangs when the socket is closed.
    for pipe in $pipes; do rm -f "$pipe" || rc=53; done
    rm -f "$tool" && rmdir "$dir" || rc=53
    for pid in $listeners $readers; do
        wait "$pid" || { [ "$rc" != 0 ] || rc=52; }
    done
    [ ! -e "$dir" ] && [ "$rc" != 53 ] || exit 53
    printf 'CLEAN\n'
    exit "$rc"
}

# Only forward a matching marker and the source index. No pcap or output files.
report() {
    received=0
    counted=no
    while IFS= read -r line; do
        case "$line" in
            *"listening on $1, link-type EN10MB"*) printf 'READY %s\n' "$1" ;;
            *0x0000:*)
                payload=$(printf '%s' "${line#*0x0000:}" | tr -d '[:space:]')
                case "$payload" in "$marker"????????|"$near"????????) printf 'HIT %s %s\n' "$1" "$payload" ;; *) return 1 ;; esac
                received=$((received + 1)) ;;
            *" packets captured"|*" packet captured") [ "${line%% *}" = "$received" ] || return 1
                counted=yes ;;
            *" dropped by kernel") [ "${line%% *}" = 0 ] && [ "$counted" = yes ] || return 1
                printf 'END %s\n' "$1"
                return 0 ;;
        esac
    done
    return 1
}

for cmd in sha256sum head mkfifo chmod rm rmdir tr; do command -v "$cmd" >/dev/null || exit 50; done
trap '' PIPE HUP INT TERM
mkdir "$dir" || exit 50
trap cleanup EXIT
# timeout can signal both the shell and its process group. Ignore the
# second TERM before entering the EXIT trap so cleanup cannot be cut short.
trap 'trap "" HUP INT TERM; exit 54' HUP INT TERM
printf 'UPLOAD\n' || exit 54
timeout 25 head -c "$size" >"$tool" || exit 51
actual=$(sha256sum "$tool") || exit 51
[ "${actual%% *}" = "$hash" ] && chmod 700 "$tool" || exit 51
printf 'UPLOADED\n' || exit 54

for nic do
    pipe=$dir/rx-$nic
    pipes="$pipes $pipe"
    mkfifo "$pipe" || exit 52
    # Register both children before acting on a termination signal.
    interrupted=no
    trap 'interrupted=yes' HUP INT TERM
    (report "$nic" || { printf 'ERROR %s\n' "$nic"; exit 1; }) <"$pipe" &
    readers="$readers $!"
    "$tool" $no_promisc -Q in -t -nn -l --immediate-mode -s 30 -x -i "$nic" "$filter" >"$pipe" 2>&1 </dev/null &
    listeners="$listeners $!"
    trap 'trap "" HUP INT TERM; exit 54' HUP INT TERM
    [ "$interrupted" = no ] || exit 54
done
read -r request && [ "$request" = FINISH ] || exit 54
exit 0
