#!/bin/bash
# The whole app, between two pretend homes, with a list of everyone it talked to.
#   nat.sh [upnp|plain for Ann's router]
cd "$(dirname "$0")"
export NODE_PATH=${NODE_PATH:-$(npm root -g)}
id=7; d=$(mktemp -d); homes=../nat/homes.sh
$homes down $id
$homes up $id ${1:-upnp} plain > $d/setup.log 2>&1 || { cat $d/setup.log; exit 1; }
for r in a b; do ip netns exec r$r$id python3 ../nat/sniff.py $d/stop > $d/sniff-$r.json & done
ip netns exec ha$id timeout 45 node through-routers.js ann $d & a=$!
ip netns exec hb$id timeout 45 node through-routers.js bo $d & b=$!
wait $a; ra=$?; wait $b; rb=$?
touch $d/stop; wait
$homes down $id
echo "everyone the two PCs talked to:"
python3 - $d <<'PY'
import json, sys, re
seen = {}
for r in 'ab':
    for k, n in json.load(open(f'{sys.argv[1]}/sniff-{r}.json')).items(): seen[k] = seen.get(k, 0) + n
ok = {'5.5.5.10', '5.5.5.20', '192.168.1.1', '192.168.1.50', '192.168.1.60', '239.255.255.250', '224.0.0.22', '0.0.0.0'} # the last three never leave the house
bad = 0
for k, n in sorted(seen.items(), key=lambda x: -x[1]):
    known = all(ip in ok for ip in re.findall(r'\d+\.\d+\.\d+\.\d+', k))
    bad += not known
    print(f"  {'' if known else 'UNKNOWN '}{k}: {n} packets")
sys.exit(1 if bad else 0)
PY
rs=$?
echo "ann=$ra bo=$rb strangers=$rs"; [ $ra$rb$rs = 000 ]
