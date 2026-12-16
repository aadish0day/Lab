from flask import Flask, request, jsonify

app = Flask(__name__)

@app.route('/')
def home():
    return '''
    <html>
    <head><title>Corporate Web Server</title></head>
    <body>
    <h1>Corporate Portal</h1>
    <form action="/login" method="POST">
        <input type="text" name="username" placeholder="Username"><br>
        <input type="password" name="password" placeholder="Password"><br>
        <button type="submit">Login</button>
    </form>
    </body>
    </html>
    '''

@app.route('/login', methods=['POST'])
def login():
    username = request.form.get('username', '')
    password = request.form.get('password', '')

    print(f"[LOGIN] User: {username}, Pass: {password}")

    # In real scenario, validate credentials
    return jsonify({
        "status": "Login received",
        "username": username,
        "note": "Credentials transmitted in cleartext over HTTP!"
    })

@app.route('/api/data')
def api_data():
    auth = request.headers.get('Authorization', '')
    secret = request.headers.get('X-Secret-Header', '')

    print(f"[API] Auth: {auth}, Secret: {secret}")

    return jsonify({
        "data": "Sensitive company data",
        "users": ["admin", "manager", "employee"],
        "flag": "FLAG{MITM_API_RESPONSE}"
    })

@app.route('/api/transfer', methods=['POST'])
def transfer():
    data = request.json
    print(f"[TRANSFER] Data: {data}")

    return jsonify({
        "status": "Transfer processed",
        "transaction_id": "TXN123456",
        "flag": "FLAG{MITM_TRANSFER_INTERCEPTED}"
    })

@app.route('/secret')
def secret():
    return jsonify({
        "secret_data": "This is confidential information",
        "api_key": "sk_live_mitm_secret_key_12345",
        "database_password": "db_password_super_secret",
        "flag": "FLAG{MITM_SECRET_ENDPOINT}"
    })

if __name__ == '__main__':
    print("=== Web Server Started ===")
    print("WARNING: Running HTTP (no TLS) - vulnerable to MITM!")
    app.run(host='0.0.0.0', port=80, debug=False)
