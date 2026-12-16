from pyftpdlib.authorizers import DummyAuthorizer
from pyftpdlib.handlers import FTPHandler
from pyftpdlib.servers import FTPServer
import os

os.makedirs('/app/files', exist_ok=True)

with open('/app/files/secret.txt', 'w') as f:
    f.write("FTP Secret File\n")
    f.write("FLAG{MITM_FTP_CREDENTIALS}\n")
    f.write("User: ftpuser\n")
    f.write("Pass: ftp_secret_pass\n")

authorizer = DummyAuthorizer()
authorizer.add_user('ftpuser', 'ftp_secret_pass', '/app/files', perm='elradfmw')
authorizer.add_user('admin', 'FLAG{MITM_FTP_ADMIN_PASS}', '/app/files', perm='elradfmw')

handler = FTPHandler
handler.authorizer = authorizer
handler.banner = "Corporate FTP Server - Cleartext Protocol!"
handler.passive_ports = range(60000, 60100)

server = FTPServer(('0.0.0.0', 21), handler)
print("=== FTP Server Started ===")
print("WARNING: FTP transmits credentials in cleartext!")
server.serve_forever()
