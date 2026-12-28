#!/bin/bash
# Can two PCs behind ordinary home routers reach each other with no server?
cd "$(dirname "$0")"
out=$(mktemp -d); failed=0
scenario() { # id, routerA, routerB, expected, what, args for a -- args for b
  local id=$1 a=$2 b=$3 want=$4 what=$5; shift 5
  local forA=() ; while [ "$1" != -- ]; do forA+=("$1"); shift; done; shift
  mkdir $out/$id
  if ! timeout 10 ./homes.sh up $id $a $b > $out/$id/setup.log 2>&1; then
    echo "NOT-OK $what: could not set up"; tail -3 $out/$id/setup.log; ./homes.sh down $id; return
  fi
  ip netns exec ha$id node peer.js Ann $out/$id "${forA[@]}" > $out/$id/a.log 2>&1 &
  ip netns exec hb$id node peer.js Bo $out/$id "$@" > $out/$id/b.log 2>&1 &
  wait
  ./homes.sh down $id
  local got=offline; grep -q 'Ann END online' $out/$id/a.log && grep -q 'Bo END online' $out/$id/b.log && got=online
  echo "$([ $got = $want ] && echo ok || echo NOT-OK) $what: $got"
  sed 's/^/     /' $out/$id/setup.log $out/$id/a.log $out/$id/b.log
}
scenario 1 upnp  plain online  "only Ann's router opens ports, one code" -- --read Ann > $out/1.txt &
scenario 2 plain upnp  online  "only Bo's router opens ports, codes both ways" --read Bo -- --read Ann > $out/2.txt &
scenario 3 plain plain online  "no router help, both typed their address, codes both ways" --read Bo --address 5.5.5.10 -- --read Ann --address 5.5.5.20 > $out/3.txt &
scenario 4 plain plain offline "no router help and nobody typed an address (cannot work)" --read Bo -- --read Ann > $out/4.txt &
wait
cat $out/[1-4].txt
! grep -q NOT-OK $out/[1-4].txt
