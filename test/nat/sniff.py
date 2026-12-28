# Lists every address packets go to, as seen by a pretend home router.
#   sniff.py <file whose appearance means stop>
import socket, sys, os, json, collections
s = socket.socket(socket.AF_PACKET, socket.SOCK_RAW, socket.ntohs(3)); s.settimeout(0.5)
seen = collections.Counter()
while not os.path.exists(sys.argv[1]):
    try: p = s.recv(65535)
    except socket.timeout: continue
    if p[12:14] == b'\x08\x00':
        ihl = (p[14] & 15) * 4; proto = p[23]
        port = int.from_bytes(p[14 + ihl + 2:14 + ihl + 4], 'big') if proto in (6, 17) else 0
        seen[f"{socket.inet_ntoa(p[26:30])} -> {socket.inet_ntoa(p[30:34])} {'tcp' if proto == 6 else 'udp' if proto == 17 else proto}"] += 1
print(json.dumps(seen, indent=1))
