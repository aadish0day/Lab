"""Victim workstation: talks to the web and FTP servers in cleartext every 30s.

Adapted from gh0st-nemesis/pentestlab (MIT): fixed the target IPs to match the
compose network and added a real FTP login so there is FTP traffic to steal.
"""
import time
from ftplib import FTP

import requests

WEB = "http://10.50.100.20"
FTP_HOST = "10.50.100.21"


def send_credentials():
    while True:
        try:
            print("[*] HTTP login...")
            requests.post(f"{WEB}/login", data={
                "username": "admin",
                "password": "FLAG{MITM_HTTP_CREDENTIALS_CAPTURED}",
            }, timeout=5)

            print("[*] API request with bearer token...")
            requests.get(f"{WEB}/api/data", headers={
                "Authorization": "Bearer secret_api_token_FLAG{MITM_API_TOKEN}",
                "X-Secret-Header": "FLAG{MITM_SECRET_HEADER}",
            }, timeout=5)

            print("[*] Money transfer...")
            requests.post(f"{WEB}/api/transfer", json={
                "from_account": "12345678",
                "to_account": "87654321",
                "amount": 10000,
                "pin": "FLAG{MITM_SENSITIVE_DATA}",
            }, timeout=5)

            print("[*] FTP login...")
            ftp = FTP(FTP_HOST, timeout=5)
            ftp.login("ftpuser", "ftp_secret_pass")
            ftp.retrlines("RETR secret.txt", lambda _: None)
            ftp.quit()
        except Exception as e:
            print(f"[-] {e}")
        time.sleep(30)


if __name__ == "__main__":
    print("=== Victim Client Started ===")
    time.sleep(10)
    send_credentials()
