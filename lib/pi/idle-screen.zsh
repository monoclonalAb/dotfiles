#!/bin/zsh -f
# Plays the parked Pi's screen (still, or the graph's animation), which bin/pi
# starts in the background once the terminal is on the alternate screen in raw
# mode, and stops on a key or click.
#
#   zsh -f idle-screen.zsh <idle-screen.mjs> <session file> [closed at, epoch seconds]
#
# 1. idle-screen.mjs works out the frames for the terminal's size (one for the
#    still card; a loop of about 50 KB for the graph) and exits; this keeps them.
# 2. It writes the first frame whole, then each frame's changes at the rate
#    idle-screen.mjs gave (12 a second), looping, with zsh's own timer: no program
#    starts per frame, and zsh holds a few MB where a running Node would hold ~60.
# 3. After a resize to a new size it asks idle-screen.mjs again and starts over.
#    The wrapper passes each resize on as SIGUSR1: a zsh that is not interactive
#    never runs a TRAPWINCH. The trap comes first, before a resize can arrive.
# It quits when the wrapper is gone (its parent changes) or the terminal is.
TRAPUSR1() { load }
zmodload zsh/zselect zsh/system zsh/datetime || exit 1
script=$1 session=$2 closed=${3-}
integer parent=$sysparams[ppid] frame=0
typeset -a loop
float step=1 next
size=
exec 3>&1  # the terminal, for stty: inside $(...) stdout is a pipe

# Frames for the terminal's size, unless that is what is already showing.
load() {
    local now
    now=$(stty size <&3 2>/dev/null) || return 0
    [[ $now == $size ]] && return 0
    size=$now
    loop=("${(@0)$(node $script ${size% *} ${size#* } $session $closed 2>/dev/null)}")
    (( $#loop >= 2 && loop[1] > 0 )) || { loop=(); return 0; }
    step=$(( 1.0 / loop[1] ))
    print -rn -- "$loop[2]" 2>/dev/null || exit 0
    frame=3
    next=$EPOCHREALTIME
}

load
while :; do
    (( next += step ))
    # A frame late or more (a slow terminal, a resize): carry on from now.
    (( next < EPOCHREALTIME - step )) && next=$EPOCHREALTIME
    integer wait=$(( (next - EPOCHREALTIME) * 100 + 0.5 ))
    (( wait > 0 )) && zselect -t $wait 2>/dev/null  # a signal ends it early; its trap runs next
    (( sysparams[ppid] == parent )) || exit 0
    (( $#loop > 2 )) || continue
    print -rn -- "$loop[frame]" 2>/dev/null || exit 0
    (( frame = frame < $#loop ? frame + 1 : 3 ))
done
