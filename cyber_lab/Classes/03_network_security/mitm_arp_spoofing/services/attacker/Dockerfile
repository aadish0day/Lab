FROM kalilinux/kali-rolling
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      dsniff ettercap-text-only tcpdump tshark nmap netcat-openbsd curl \
      python3-scapy net-tools iproute2 iptables arping \
    && rm -rf /var/lib/apt/lists/*
CMD ["sleep", "infinity"]
