#!/bin/bash
# Two pretend homes on a pretend internet. Needs root, iproute2, nftables, miniupnpd.
#   homes.sh up <id> <a: upnp|plain> <b: upnp|plain>    homes.sh down <id>
# PCs live in namespaces ha<id> and hb<id>. Public addresses 5.5.5.10 and 5.5.5.20.
set -e
id=$2
if [ "$1" = down ]; then
  for n in ra rb; do [ -f /run/upnp-$n$id.pid ] && kill "$(cat /run/upnp-$n$id.pid)" 2>/dev/null || true; rm -f /run/upnp-$n$id.*; done
  for n in net ra rb ha hb; do ip netns del $n$id 2>/dev/null || true; done
  exit 0
fi
ip netns add net$id
ip -n net$id link add name hub type bridge
ip -n net$id link set hub up
home() { # letter, public ip, pc ip, upnp|plain
  local r=r$1$id h=h$1$id
  ip netns add $r; ip netns add $h
  ip link add wan netns $r type veth peer name home-$1 netns net$id
  ip link add lan netns $r type veth peer name eth0 netns $h
  ip -n net$id link set home-$1 master hub; ip -n net$id link set home-$1 up
  ip -n $r addr add $2/24 dev wan; ip -n $r addr add 192.168.1.1/24 dev lan
  ip -n $h addr add $3/24 dev eth0
  for l in lo wan lan; do ip -n $r link set $l up; done
  ip -n $h link set lo up; ip -n $h link set eth0 up
  ip -n $h route add default via 192.168.1.1
  ip netns exec $r sysctl -qw net.ipv4.ip_forward=1
  # What a normal home router does: share one address, drop anything uninvited.
  # The miniupnpd chains are where it adds the ports that PCs ask for.
  ip netns exec $r nft -f - <<RULES
table inet filter {
  chain miniupnpd { }
  chain prerouting_miniupnpd { }
  chain postrouting_miniupnpd { }
  chain input { type filter hook input priority 0; policy accept;
    iifname "wan" ct state established,related accept
    iifname "wan" drop
  }
  chain forward { type filter hook forward priority 0; policy drop;
    ct state established,related accept
    iifname "lan" oifname "wan" accept
    iifname "wan" jump miniupnpd
  }
  chain prerouting { type nat hook prerouting priority -100; iifname "wan" jump prerouting_miniupnpd; }
  chain postrouting { type nat hook postrouting priority 100;
    oifname "wan" jump postrouting_miniupnpd
    oifname "wan" masquerade
  }
}
RULES
  if [ $4 = upnp ]; then
    cat > /run/upnp-$r.conf <<CONF
ext_ifname=wan
listening_ip=lan
upnp_table_name=filter
upnp_nat_table_name=filter
upnp_forward_chain=miniupnpd
upnp_nat_chain=prerouting_miniupnpd
upnp_nat_postrouting_chain=postrouting_miniupnpd
enable_upnp=yes
secure_mode=yes
uuid=00000000-0000-0000-0000-00000000000$([ $1 = a ] && echo 1 || echo 2)
allow 1024-65535 192.168.1.0/24 1024-65535
deny 0-65535 0.0.0.0/0 0-65535
CONF
    ip netns exec $r miniupnpd -f /run/upnp-$r.conf -P /run/upnp-$r.pid
  fi
}
home a 5.5.5.10 192.168.1.50 $3
home b 5.5.5.20 192.168.1.60 $4
