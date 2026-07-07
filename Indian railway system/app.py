import json
import os
import random
import sqlite3
import string
import subprocess
from datetime import datetime
from collections import OrderedDict
from functools import wraps
from flask import Flask, render_template, request, jsonify, session, redirect, url_for

app = Flask(__name__)
app.secret_key = os.environ.get('SECRET_KEY', 'indian-railways-super-secret-key-2026')
BACKEND_EXE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'backend', 'engine.exe')

# ============================================================
# DATABASE SETUP — SQLite (single file, no extra dependencies)
# railways.db is created automatically next to app.py
# ============================================================
from werkzeug.security import generate_password_hash, check_password_hash

DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'railways.db')

def get_db():
    """Open a SQLite connection with dict-like row access."""
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn

def init_db():
    """Create all tables on first run. Safe to call every startup."""
    with get_db() as conn:
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS users (
                email         TEXT PRIMARY KEY,
                name          TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                created_at    TEXT DEFAULT (datetime('now','localtime'))
            );

            CREATE TABLE IF NOT EXISTS wallets (
                email   TEXT PRIMARY KEY REFERENCES users(email) ON DELETE CASCADE,
                balance INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS wallet_transactions (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                email       TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
                type        TEXT NOT NULL CHECK(type IN ('credit','debit')),
                amount      INTEGER NOT NULL,
                description TEXT NOT NULL,
                created_at  TEXT DEFAULT (datetime('now','localtime'))
            );

            CREATE TABLE IF NOT EXISTS upi_accounts (
                email    TEXT PRIMARY KEY REFERENCES users(email) ON DELETE CASCADE,
                upi_id   TEXT NOT NULL,
                verified INTEGER NOT NULL DEFAULT 1
            );

            CREATE TABLE IF NOT EXISTS tickets (
                pnr         TEXT PRIMARY KEY,
                email       TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
                source      TEXT NOT NULL,
                dest        TEXT NOT NULL,
                train       TEXT NOT NULL,
                train_no    TEXT NOT NULL DEFAULT '',
                passengers  INTEGER NOT NULL DEFAULT 1,
                fare        INTEGER NOT NULL DEFAULT 0,
                travel_date TEXT NOT NULL DEFAULT '',
                status      TEXT NOT NULL DEFAULT 'CONFIRMED',
                pay_mode    TEXT NOT NULL DEFAULT 'Wallet',
                note        TEXT NOT NULL DEFAULT 'Wallet Payment',
                wallet_balance_after INTEGER NOT NULL DEFAULT 0,
                booked_at   TEXT DEFAULT (datetime('now','localtime')),
                passengers_json TEXT NOT NULL DEFAULT '[]'
            );

            CREATE TABLE IF NOT EXISTS train_seats (
                train_no TEXT PRIMARY KEY,
                seats    INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS complaints (
                id         TEXT PRIMARY KEY,
                email      TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
                subject    TEXT NOT NULL,
                message    TEXT NOT NULL,
                status     TEXT NOT NULL DEFAULT 'Under Review',
                created_at TEXT DEFAULT (datetime('now','localtime'))
            );
        """)
        conn.commit()
    # Migration: ensure every existing user has a wallet row (handles old DBs)
    with get_db() as conn:
        conn.execute("""
            INSERT OR IGNORE INTO wallets (email, balance)
            SELECT email, 0 FROM users
        """)
        # Migration: add passengers_json column if it doesn't exist yet
        cols = [r[1] for r in conn.execute("PRAGMA table_info(tickets)").fetchall()]
        if 'passengers_json' not in cols:
            conn.execute("ALTER TABLE tickets ADD COLUMN passengers_json TEXT NOT NULL DEFAULT '[]'")
        conn.commit()
    print(f"[DB] Database ready → {DB_PATH}")

init_db()

# ─── helpers ────────────────────────────────────────────────

def db_get_wallet(email):
    with get_db() as conn:
        row = conn.execute("SELECT balance FROM wallets WHERE email=?", (email,)).fetchone()
        balance = row["balance"] if row else 0
        txns = conn.execute(
            "SELECT type, amount, description, created_at FROM wallet_transactions "
            "WHERE email=? ORDER BY id DESC LIMIT 50", (email,)
        ).fetchall()
        return {
            "balance": balance,
            "transactions": [{"type": t["type"], "amount": t["amount"],
                               "desc": t["description"], "time": t["created_at"]} for t in txns]
        }

def db_wallet_balance(email):
    with get_db() as conn:
        row = conn.execute("SELECT balance FROM wallets WHERE email=?", (email,)).fetchone()
        return row["balance"] if row else 0

def db_wallet_credit(conn, email, amount, desc):
    # Ensure user exists before inserting wallet row (avoids FK constraint error)
    user_exists = conn.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone()
    if not user_exists:
        raise ValueError(f"Cannot credit wallet: user '{email}' not found in users table.")
    # INSERT OR IGNORE safely — wallet row may already exist (created at registration)
    conn.execute("INSERT OR IGNORE INTO wallets (email, balance) VALUES (?, 0)", (email,))
    conn.execute("UPDATE wallets SET balance = balance + ? WHERE email=?", (amount, email))
    conn.execute("INSERT INTO wallet_transactions (email,type,amount,description) VALUES (?,?,?,?)",
                 (email, "credit", amount, desc))

def db_wallet_debit(conn, email, amount, desc):
    """Deduct from wallet inside an existing connection. Returns new balance."""
    conn.execute("UPDATE wallets SET balance = balance - ? WHERE email=?", (amount, email))
    conn.execute("INSERT INTO wallet_transactions (email,type,amount,description) VALUES (?,?,?,?)",
                 (email, "debit", amount, desc))
    row = conn.execute("SELECT balance FROM wallets WHERE email=?", (email,)).fetchone()
    return row["balance"]

def db_get_seats(train_no):
    with get_db() as conn:
        row = conn.execute("SELECT seats FROM train_seats WHERE train_no=?", (str(train_no),)).fetchone()
        return row["seats"] if row else None

def db_set_seats(conn, train_no, seats):
    conn.execute("INSERT OR REPLACE INTO train_seats (train_no, seats) VALUES (?,?)",
                 (str(train_no), seats))

def ticket_row_to_dict(row):
    try:
        pax_list = json.loads(row["passengers_json"]) if row["passengers_json"] else []
    except Exception:
        pax_list = []
    return {
        "pnr": row["pnr"], "source": row["source"], "dest": row["dest"],
        "train": row["train"], "train_no": row["train_no"],
        "passengers": row["passengers"], "fare": row["fare"],
        "date": row["travel_date"], "status": row["status"],
        "pay_mode": row["pay_mode"], "note": row["note"],
        "wallet_balance_after": row["wallet_balance_after"],
        "booked_at": row["booked_at"],
        "passengers_list": pax_list,
    }

# ============================================================
# LOGIN REQUIRED DECORATOR
# ============================================================
def login_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        if 'user_email' not in session:
            if request.path.startswith('/api/'):
                return jsonify({"error": "Authentication required"}), 401
            return redirect(url_for('login_page'))
        return f(*args, **kwargs)
    return decorated

# ============================================================
# AUTH ROUTES
# ============================================================
@app.route('/login')
def login_page():
    if 'user_email' in session:
        return redirect(url_for('index'))
    return render_template('login.html')

@app.route('/api/register', methods=['POST'])
def register():
    data = request.json
    name     = data.get('name', '').strip()
    email    = data.get('email', '').strip().lower()
    password = data.get('password', '')

    if not name or not email or not password:
        return jsonify({"error": "All fields are required."}), 400
    if len(password) < 6:
        return jsonify({"error": "Password must be at least 6 characters."}), 400
    if '@' not in email or '.' not in email:
        return jsonify({"error": "Please enter a valid email address."}), 400

    with get_db() as conn:
        exists = conn.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone()
        if exists:
            return jsonify({"error": "An account with this email already exists."}), 409
        conn.execute("INSERT INTO users (name,email,password_hash) VALUES (?,?,?)",
                     (name, email, generate_password_hash(password)))
        conn.execute("INSERT INTO wallets (email, balance) VALUES (?,0)", (email,))
        conn.commit()

    return jsonify({"success": True, "message": "Account created successfully!"})

@app.route('/api/login', methods=['POST'])
def login():
    data     = request.json
    email    = data.get('email', '').strip().lower()
    password = data.get('password', '')

    if not email or not password:
        return jsonify({"error": "Email and password are required."}), 400

    with get_db() as conn:
        user = conn.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()

    if not user or not check_password_hash(user['password_hash'], password):
        return jsonify({"error": "Invalid email or password."}), 401

    session['user_email'] = user['email']
    session['user_name']  = user['name']
    session.permanent = True
    return jsonify({"success": True, "name": user['name']})

@app.route('/api/logout', methods=['POST'])
def logout():
    session.clear()
    return jsonify({"success": True})

@app.route('/api/me', methods=['GET'])
def get_current_user():
    if 'user_email' in session:
        return jsonify({"logged_in": True,
                        "name": session.get('user_name', ''),
                        "email": session.get('user_email', '')})
    return jsonify({"logged_in": False}), 401

# ============================================================
# LRU CACHE — Recent Searches (intentionally in-memory)
# ============================================================
class LRUCache:
    def __init__(self, capacity: int):
        self.cache    = OrderedDict()
        self.capacity = capacity
        self.hits     = 0
        self.misses   = 0

    def get(self, key):
        if key not in self.cache:
            self.misses += 1
            return None
        self.hits += 1
        self.cache.move_to_end(key)
        return self.cache[key]

    def put(self, key, value):
        if key in self.cache:
            self.cache.move_to_end(key)
        self.cache[key] = value
        if len(self.cache) > self.capacity:
            self.cache.popitem(last=False)

    def get_stats(self):
        items = [{"query": k, "algo": v['algo'], "dist": v['dist']}
                 for k, v in reversed(self.cache.items())]
        return {"capacity": self.capacity, "size": len(self.cache),
                "hits": self.hits, "misses": self.misses, "items": items}

search_cache = LRUCache(10)

def generate_pnr():
    return "PNR" + "".join(random.choices(string.digits, k=7))

@app.route('/')
@login_required
def index():
    return render_template('index.html')

# ============================================================
# DATASET PARSER
# ============================================================
import re, heapq

DATASET_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'backend', 'dataset.h')

def _parse_dataset():
    stations, edges, trains = [], [], []
    try:
        with open(DATASET_FILE, 'r', encoding='utf-8') as f:
            content = f.read()

        for m in re.finditer(
            r'g\.addStation\(\s*"([^"]+)"\s*,\s*"([^"]+)"\s*,\s*"([^"]+)"\s*,\s*"([^"]+)"\s*,'
            r'\s*"([^"]+)"\s*,\s*"([^"]+)"\s*,\s*(\d+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)', content):
            stations.append({
                "id": m.group(1), "name": m.group(2), "code": m.group(3),
                "city": m.group(4), "state": m.group(5), "zone": m.group(6),
                "platforms": int(m.group(7)), "lat": float(m.group(8)), "lon": float(m.group(9))
            })

        for m in re.finditer(
            r'g\.addEdge\(\s*"([^"]+)"\s*,\s*"([^"]+)"\s*,\s*(\d+)\s*,\s*(\d+)\s*\)', content):
            edges.append({"from": m.group(1), "to": m.group(2),
                          "weight": int(m.group(3)), "time": int(m.group(4)),
                          "label": f"{m.group(3)} km"})

        for m in re.finditer(
            r'g\.addTrain\(\s*(\d+)\s*,\s*"([^"]+)"\s*,\s*"([^"]+)"\s*,\s*"([^"]+)"\s*,'
            r'\s*"([^"]+)"\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*"([^"]+)"\s*,\s*"([^"]+)"\s*\)', content):
            trains.append({
                "no": m.group(1), "name": m.group(2), "type": m.group(3),
                "source": m.group(4), "destination": m.group(5),
                "seats": int(m.group(6)), "fare": int(m.group(7)),
                "speed": int(m.group(8)), "departure": m.group(9), "arrival": m.group(10)
            })
    except Exception as e:
        print(f"[WARNING] Could not parse dataset.h: {e}")
    return stations, edges, trains

FALLBACK_STATIONS, FALLBACK_EDGES, FALLBACK_TRAINS = _parse_dataset()
print(f"[DATASET] Loaded {len(FALLBACK_STATIONS)} stations, "
      f"{len(FALLBACK_EDGES)} routes, {len(FALLBACK_TRAINS)} trains")

# Seed train_seats table from dataset (only inserts rows that don't exist yet)
with get_db() as _conn:
    for _t in FALLBACK_TRAINS:
        _conn.execute(
            "INSERT OR IGNORE INTO train_seats (train_no, seats) VALUES (?,?)",
            (str(_t['no']), _t['seats'])
        )
    _conn.commit()

# ─── backend / routing helpers ───────────────────────────────

def _run_backend(args):
    try:
        res = subprocess.run([BACKEND_EXE] + args, capture_output=True, text=True, timeout=10)
        if res.returncode == 0 and res.stdout.strip():
            return json.loads(res.stdout)
    except Exception:
        pass
    return None

def _dijkstra_fallback(source, dest):
    adj = {}
    for e in FALLBACK_EDGES:
        adj.setdefault(e["from"], []).append((e["to"], e["weight"]))
        adj.setdefault(e["to"],   []).append((e["from"], e["weight"]))
    all_ids = {s["id"] for s in FALLBACK_STATIONS}
    if source not in all_ids or dest not in all_ids:
        return None
    dist = {sid: float('inf') for sid in all_ids}
    prev = {sid: None for sid in all_ids}
    dist[source] = 0
    pq = [(0, source)]
    explored = 0
    while pq:
        d, u = heapq.heappop(pq)
        if d > dist[u]: continue
        explored += 1
        if u == dest: break
        for v, w in adj.get(u, []):
            nd = d + w
            if nd < dist[v]:
                dist[v] = nd; prev[v] = u
                heapq.heappush(pq, (nd, v))
    if dist[dest] == float('inf'): return None
    path, node = [], dest
    while node:
        s = next((s for s in FALLBACK_STATIONS if s["id"] == node), None)
        path.append({"id": node, "name": s["name"] if s else node})
        node = prev[node]
    path.reverse()
    return {"algo": "dijkstra", "distance": dist[dest],
            "nodes_explored": explored, "path": path}

# ============================================================
# STATION / TRAIN / ROUTE ROUTES
# ============================================================
@app.route('/api/stations', methods=['GET'])
@login_required
def get_stations():
    data = _run_backend(["stations"])
    return jsonify(data if data else FALLBACK_STATIONS)

@app.route('/api/trains', methods=['GET'])
@login_required
def get_trains():
    sort_by = request.args.get('sort', '1')
    data = _run_backend(["sort_trains", sort_by])
    trains = data if data else list(FALLBACK_TRAINS)
    if not data:
        trains.sort(key=lambda t: t['fare'] if sort_by == '1' else -t['seats'])
    # Inject live seat counts from DB
    for t in trains:
        live = db_get_seats(t['no'])
        if live is not None:
            t['seats'] = live
    return jsonify(trains)

@app.route('/api/trains_for_route', methods=['POST'])
@login_required
def get_trains_for_route():
    data   = request.json
    source = data.get('source', '')
    dest   = data.get('dest', '')
    if not source or not dest:
        return jsonify([])

    all_trains = _run_backend(["sort_trains", "1"]) or list(FALLBACK_TRAINS)
    route_stations = {source, dest}
    route_data = _run_backend(["route", source, dest, "dijkstra"]) or _dijkstra_fallback(source, dest)
    if route_data and "path" in route_data:
        for node in route_data["path"]:
            route_stations.add(node["id"])

    matching = [t for t in all_trains
                if t.get('source') in route_stations or t.get('destination') in route_stations]
    result = matching if matching else all_trains
    for t in result:
        live = db_get_seats(t['no'])
        if live is not None:
            t['seats'] = live
    return jsonify(result)

@app.route('/api/route', methods=['POST'])
@login_required
def find_route():
    data   = request.json
    source = data.get('source')
    dest   = data.get('dest')
    algo   = data.get('algo', 'dijkstra')

    cache_key     = f"{source}-{dest}-{algo}"
    cached_result = search_cache.get(cache_key)
    if cached_result:
        cached_result['cached'] = True
        return jsonify(cached_result)

    result = _run_backend(["route", source, dest, algo]) or _dijkstra_fallback(source, dest)
    if not result:
        return jsonify({"error": "No route found between these stations."}), 404

    result['cached'] = False
    if "error" not in result:
        search_cache.put(cache_key, {"algo": result['algo'], "dist": result['distance'], "raw": result})
    return jsonify(result)

@app.route('/api/recent_searches', methods=['GET'])
@login_required
def get_recent_searches():
    return jsonify(search_cache.get_stats())

@app.route('/api/network', methods=['GET'])
@login_required
def get_network():
    data = _run_backend(["network"])
    return jsonify(data if data else {"stations": len(FALLBACK_STATIONS), "connections": len(FALLBACK_EDGES)})

@app.route('/api/graph_data', methods=['GET'])
@login_required
def get_graph_data():
    data = _run_backend(["graph_data"])
    if data: return jsonify(data)
    nodes = [{"id": s["id"], "label": s["name"], "lat": s["lat"], "lon": s["lon"]}
             for s in FALLBACK_STATIONS]
    return jsonify({"nodes": nodes, "edges": FALLBACK_EDGES})

# ============================================================
# BOOKING — persisted to SQLite
# ============================================================
@app.route('/api/book', methods=['POST'])
@login_required
def book_ticket():
    data        = request.json
    email       = session['user_email']
    train_no    = data.get('train_no', '')
    pax         = int(data.get('passengers', 1))
    pax_details = data.get('passengers_list', [])   # [{name, age}, ...]

    # Find train object
    train_obj = next((t for t in FALLBACK_TRAINS if str(t['no']) == str(train_no)), None)
    if not train_obj:
        train_obj = next((t for t in FALLBACK_TRAINS if t['name'] == data.get('train_name', '')), None)

    with get_db() as conn:
        # --- Seat availability check ---
        if train_obj:
            row = conn.execute("SELECT seats FROM train_seats WHERE train_no=?",
                               (str(train_obj['no']),)).fetchone()
            current_seats = row["seats"] if row else train_obj['seats']
            if current_seats < pax:
                return jsonify({
                    "error": f"Not enough seats. Only {current_seats} seat(s) left."
                }), 400
        else:
            current_seats = None

        fare     = int(data.get('fare', train_obj['fare'] if train_obj else 500))
        total    = fare * pax
        pay_mode = data.get('pay_mode', 'Wallet')

        # Wallet balance check
        if pay_mode == 'Wallet':
            bal_row = conn.execute("SELECT balance FROM wallets WHERE email=?", (email,)).fetchone()
            balance = bal_row["balance"] if bal_row else 0
            if balance < total:
                shortage = total - balance
                return jsonify({
                    "error": (f"Insufficient wallet balance. You need \u20b9{total} "
                              f"but have \u20b9{balance}. Please add \u20b9{shortage} more."),
                    "insufficient_funds": True,
                    "required": total, "balance": balance, "shortage": shortage
                }), 402

        pnr    = generate_pnr()
        status = "CONFIRMED"
        if current_seats is not None and current_seats <= 10:
            status = "WAITLISTED" if random.random() < 0.4 else "CONFIRMED"

        # --- Assign seat numbers to each passenger ---
        coaches   = ['S1','S2','S3','A1','A2','B1','B2']
        berths    = ['Lower','Middle','Upper','Side Lower','Side Upper']
        base_seat = max(1, (current_seats or 72) - pax + 1)
        enriched_pax = []
        for i in range(pax):
            p        = pax_details[i] if i < len(pax_details) else {}
            coach    = coaches[i % len(coaches)]
            seat_num = base_seat + i
            enriched_pax.append({
                "name":   p.get('name', f'Passenger {i+1}'),
                "age":    p.get('age', ''),
                "seat":   f"{coach}/{seat_num}",
                "berth":  berths[seat_num % 5],
                "status": status
            })
        passengers_json_str = json.dumps(enriched_pax)

        # Payment processing
        if pay_mode == 'Wallet':
            new_balance = db_wallet_debit(conn, email, total, f"Ticket {pnr} - {data.get('train_name','')}")
            pay_note = "Wallet Payment"
        elif pay_mode == 'UPI':
            upi_row  = conn.execute("SELECT upi_id FROM upi_accounts WHERE email=?", (email,)).fetchone()
            upi_id   = upi_row["upi_id"] if upi_row else data.get('upi_id', 'user@upi')
            pay_note = f"UPI Payment via {upi_id}"
            db_wallet_credit(conn, email, total, f"UPI Payment received for Ticket {pnr}")
            new_balance = db_wallet_debit(conn, email, total, f"Ticket {pnr} - {data.get('train_name','')}")
        elif pay_mode == 'Card':
            card_last4 = data.get('card_last4', '****')
            pay_note   = f"Card Payment (**** {card_last4})"
            db_wallet_credit(conn, email, total, f"Card Payment received for Ticket {pnr}")
            new_balance = db_wallet_debit(conn, email, total, f"Ticket {pnr} - {data.get('train_name','')}")
        elif pay_mode == 'NetBanking':
            bank_name  = data.get('bank_name', 'Bank')
            pay_note   = f"NetBanking via {bank_name}"
            db_wallet_credit(conn, email, total, f"NetBanking Payment received for Ticket {pnr}")
            new_balance = db_wallet_debit(conn, email, total, f"Ticket {pnr} - {data.get('train_name','')}")
        else:
            new_balance = 0
            pay_note = "Online Payment"

        # Deduct seats
        if train_obj:
            new_seats = (current_seats or train_obj['seats']) - pax
            db_set_seats(conn, str(train_obj['no']), new_seats)

        booked_at = datetime.now().strftime("%d %b %Y, %I:%M %p")

        conn.execute("""
            INSERT INTO tickets
                (pnr, email, source, dest, train, train_no, passengers,
                 fare, travel_date, status, pay_mode, note, wallet_balance_after, booked_at, passengers_json)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        """, (
            pnr, email,
            data.get('source_name', ''), data.get('dest_name', ''),
            data.get('train_name', ''), str(train_no),
            pax, total, data.get('date', ''),
            status, pay_mode, pay_note, new_balance, booked_at, passengers_json_str
        ))
        conn.commit()

    return jsonify({
        "pnr": pnr,
        "source": data.get('source_name'), "dest": data.get('dest_name'),
        "train": data.get('train_name'),   "train_no": train_no,
        "passengers": pax, "fare": total,  "date": data.get('date', ''),
        "status": status, "pay_mode": pay_mode, "note": pay_note,
        "booked_at": booked_at, "wallet_balance_after": new_balance,
        "passengers_list": enriched_pax
    })


@app.route('/api/pnr/<pnr>', methods=['GET'])
@login_required
def check_pnr(pnr):
    pnr = pnr.upper().strip()
    with get_db() as conn:
        row = conn.execute("SELECT * FROM tickets WHERE pnr=?", (pnr,)).fetchone()
    if row:
        return jsonify(ticket_row_to_dict(row))
    return jsonify({"error": "PNR Not Found!"}), 404

# ============================================================
# WALLET ROUTES — persisted to SQLite
# ============================================================
@app.route('/api/wallet', methods=['GET'])
@login_required
def get_wallet():
    return jsonify(db_get_wallet(session['user_email']))

@app.route('/api/wallet/add', methods=['POST'])
@login_required
def add_money():
    email  = session['user_email']
    amount = int(request.json.get('amount', 0))
    if amount < 100 or amount > 10000:
        return jsonify({"error": "Amount must be between ₹100 and ₹10,000"}), 400
    try:
        with get_db() as conn:
            db_wallet_credit(conn, email, amount, "Added to Wallet")
            conn.commit()
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    return jsonify({"success": True, "balance": db_wallet_balance(email)})

@app.route('/api/wallet/upi/connect', methods=['POST'])
@login_required
def connect_upi():
    email  = session['user_email']
    upi_id = request.json.get('upi_id', '').strip()
    if not upi_id or '@' not in upi_id:
        return jsonify({"error": "Please enter a valid UPI ID (e.g., user@upi)"}), 400
    with get_db() as conn:
        conn.execute("INSERT OR REPLACE INTO upi_accounts (email,upi_id,verified) VALUES (?,?,1)",
                     (email, upi_id))
        conn.commit()
    return jsonify({"success": True, "upi_id": upi_id})

@app.route('/api/wallet/upi/status', methods=['GET'])
@login_required
def upi_status():
    with get_db() as conn:
        row = conn.execute("SELECT upi_id FROM upi_accounts WHERE email=?",
                           (session['user_email'],)).fetchone()
    if row:
        return jsonify({"connected": True, "upi_id": row["upi_id"]})
    return jsonify({"connected": False})

@app.route('/api/wallet/upi/disconnect', methods=['POST'])
@login_required
def disconnect_upi():
    with get_db() as conn:
        conn.execute("DELETE FROM upi_accounts WHERE email=?", (session['user_email'],))
        conn.commit()
    return jsonify({"success": True})

@app.route('/api/wallet/upi/pay', methods=['POST'])
@login_required
def upi_pay():
    email  = session['user_email']
    amount = int(request.json.get('amount', 0))
    if amount < 1:
        return jsonify({"error": "Invalid amount"}), 400
    with get_db() as conn:
        row = conn.execute("SELECT upi_id FROM upi_accounts WHERE email=?", (email,)).fetchone()
        if not row:
            return jsonify({"error": "No UPI ID connected"}), 400
        upi_id = row["upi_id"]
        txn_id   = "TXN" + "".join(random.choices(string.digits, k=10))
        upi_link = (f"upi://pay?pa=irctc@sbi&pn=IndianRailways"
                    f"&am={amount}&cu=INR&tn=WalletTopUp-{txn_id}")
        db_wallet_credit(conn, email, amount, f"UPI Top-up via {upi_id}")
        conn.commit()
    return jsonify({
        "success": True, "txn_id": txn_id,
        "upi_link": upi_link, "balance": db_wallet_balance(email),
        "qr_data": upi_link
    })

# ============================================================
# BOOKING HISTORY & CANCEL — persisted to SQLite
# ============================================================
@app.route('/api/bookings', methods=['GET'])
@login_required
def get_bookings():
    email = session['user_email']
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM tickets WHERE email=? ORDER BY booked_at DESC", (email,)
        ).fetchall()
    return jsonify([ticket_row_to_dict(r) for r in rows])

@app.route('/api/cancel/<pnr>', methods=['POST'])
@login_required
def cancel_ticket(pnr):
    email = session['user_email']
    pnr   = pnr.upper().strip()

    with get_db() as conn:
        row = conn.execute("SELECT * FROM tickets WHERE pnr=?", (pnr,)).fetchone()
        if not row:
            return jsonify({"error": "PNR not found"}), 404
        if row["status"] == "CANCELLED":
            return jsonify({"error": "Already cancelled"}), 400

        refund   = row["fare"]
        train_no = row["train_no"]
        pax      = row["passengers"]

        # Mark cancelled
        conn.execute("UPDATE tickets SET status='CANCELLED' WHERE pnr=?", (pnr,))

        # Restore seats (capped at original capacity from dataset)
        if train_no:
            seat_row = conn.execute("SELECT seats FROM train_seats WHERE train_no=?",
                                    (train_no,)).fetchone()
            orig_cap = next((t['seats'] for t in FALLBACK_TRAINS
                             if str(t['no']) == str(train_no)), None)
            current = seat_row["seats"] if seat_row else 0
            new_seats = min(current + pax, orig_cap) if orig_cap else current + pax
            db_set_seats(conn, train_no, new_seats)

        # Refund to wallet
        if refund > 0:
            db_wallet_credit(conn, email, refund, f"Refund for {pnr}")

        conn.commit()

    return jsonify({"success": True, "refund": refund})

# ============================================================
# PROFILE ROUTES — persisted to SQLite
# ============================================================
@app.route('/api/profile/update', methods=['POST'])
@login_required
def update_profile():
    email    = session['user_email']
    new_name = request.json.get('name', '').strip()
    if not new_name:
        return jsonify({"error": "Name cannot be empty"}), 400
    with get_db() as conn:
        conn.execute("UPDATE users SET name=? WHERE email=?", (new_name, email))
        conn.commit()
    session['user_name'] = new_name
    return jsonify({"success": True, "name": new_name})

@app.route('/api/profile/password', methods=['POST'])
@login_required
def change_password():
    email  = session['user_email']
    data   = request.json
    old_pw = data.get('old_password', '')
    new_pw = data.get('new_password', '')
    if len(new_pw) < 6:
        return jsonify({"error": "New password must be at least 6 characters"}), 400
    with get_db() as conn:
        user = conn.execute("SELECT password_hash FROM users WHERE email=?", (email,)).fetchone()
    if not user or not check_password_hash(user['password_hash'], old_pw):
        return jsonify({"error": "Current password is incorrect"}), 401
    with get_db() as conn:
        conn.execute("UPDATE users SET password_hash=? WHERE email=?",
                     (generate_password_hash(new_pw), email))
        conn.commit()
    return jsonify({"success": True})

# ============================================================
# FARE CALCULATOR
# ============================================================
@app.route('/api/fare_estimate', methods=['POST'])
@login_required
def fare_estimate():
    data   = request.json
    source = data.get('source')
    dest   = data.get('dest')
    res    = subprocess.run([BACKEND_EXE, "route", source, dest, "dijkstra"],
                            capture_output=True, text=True)
    try:
        route = json.loads(res.stdout)
        dist  = float(route.get("distance", 0))
        return jsonify({
            "distance": dist,
            "sleeper": round(dist * 0.65 + 120),
            "ac3":     round(dist * 1.1  + 250),
            "ac2":     round(dist * 1.6  + 450),
            "ac1":     round(dist * 2.4  + 800),
        })
    except Exception:
        return jsonify({"error": "Could not calculate fare"}), 500

# ============================================================
# COMPLAINTS — persisted to SQLite
# ============================================================
@app.route('/api/complaint', methods=['POST'])
@login_required
def submit_complaint():
    email = session['user_email']
    data  = request.json
    cid   = "CMP" + "".join(random.choices(string.digits, k=6))
    with get_db() as conn:
        conn.execute(
            "INSERT INTO complaints (id,email,subject,message,status) VALUES (?,?,?,?,?)",
            (cid, email, data.get('subject', ''), data.get('message', ''), 'Under Review')
        )
        conn.commit()
    return jsonify({"success": True, "id": cid})

@app.route('/api/complaints', methods=['GET'])
@login_required
def get_complaints():
    email = session['user_email']
    with get_db() as conn:
        rows = conn.execute(
            "SELECT id, subject, message, status, created_at FROM complaints "
            "WHERE email=? ORDER BY created_at DESC", (email,)
        ).fetchall()
    return jsonify([{
        "id": r["id"], "subject": r["subject"], "message": r["message"],
        "status": r["status"], "time": r["created_at"]
    } for r in rows])

if __name__ == '__main__':
    app.run(debug=True, port=5000)