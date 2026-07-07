document.addEventListener('DOMContentLoaded', () => {

    /* --- User Profile & Logout --- */
    fetch('/api/me')
        .then(r => r.json())
        .then(data => {
            if (data.logged_in) {
                document.getElementById('userName').textContent = data.name;
                document.getElementById('userEmail').textContent = data.email;
                document.getElementById('userAvatar').textContent = data.name.charAt(0).toUpperCase();
                const greetEl = document.getElementById('greetName');
                if (greetEl) greetEl.textContent = data.name.split(' ')[0];
            }
        })
        .catch(() => { });

    /* --- Live Clock --- */
    function updateClock() {
        const now = new Date();
        const timeEl = document.getElementById('liveTime');
        const dateEl = document.getElementById('liveDate');
        if (timeEl) timeEl.textContent = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
        if (dateEl) dateEl.textContent = now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
    }
    updateClock();
    setInterval(updateClock, 10000);

    document.getElementById('logoutBtn').addEventListener('click', async () => {
        const btn = document.getElementById('logoutBtn');
        btn.style.transform = 'scale(0.9)';
        try {
            await fetch('/api/logout', { method: 'POST' });
        } catch (e) { }
        window.location.href = '/login';
    });

    /* --- Navigation Handling with smooth transitions --- */
    const navItems = document.querySelectorAll('.nav-menu li');
    const sections = document.querySelectorAll('.view-section');

    navItems.forEach(item => {
        item.addEventListener('click', () => {
            navItems.forEach(n => n.classList.remove('active'));
            item.classList.add('active');

            const target = item.getAttribute('data-view');
            sections.forEach(s => {
                s.classList.add('hidden');
                s.style.animation = '';
            });
            const el = document.getElementById(target);
            el.classList.remove('hidden');
            el.style.animation = 'fadeSlideIn 0.5s cubic-bezier(0.4, 0, 0.2, 1) forwards';

            if (target === 'trains') fetchTrains(1);
            if (target === 'dashboard') {
                fetchLRUStats();
                animateStatCounters();
            }
            if (target === 'network_map') renderNetworkMap();
            if (target === 'wallet') { fetchWallet(); loadUpiStatus(); }
            if (target === 'bookings') fetchBookings();
            if (target === 'account') loadAccountData();
            if (target === 'help') fetchComplaints();
            if (target === 'book') refreshBookingWalletDisplay();
        });
    });

    /* --- Ripple Effect on Glass Cards --- */
    document.addEventListener('click', (e) => {
        const card = e.target.closest('.glass-card');
        if (!card) return;

        const ripple = document.createElement('div');
        ripple.classList.add('ripple');
        const rect = card.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        ripple.style.left = x + 'px';
        ripple.style.top = y + 'px';
        ripple.style.width = ripple.style.height = '20px';
        card.appendChild(ripple);
        setTimeout(() => ripple.remove(), 700);
    });

    /* --- Animated Counter for Stat Cards --- */
    function animateStatCounters() {
        document.querySelectorAll('.stat-info h3').forEach(el => {
            const text = el.textContent;
            const match = text.match(/^(\d+)/);
            if (match) {
                const target = parseInt(match[1]);
                const suffix = text.replace(match[1], '');
                let current = 0;
                const step = Math.max(1, Math.floor(target / 30));
                const interval = setInterval(() => {
                    current += step;
                    if (current >= target) {
                        current = target;
                        clearInterval(interval);
                    }
                    el.textContent = current + suffix;
                }, 25);
            }
        });
    }

    /* --- Tooltip on Nav Items --- */
    navItems.forEach(item => {
        item.addEventListener('mouseenter', () => {
            item.style.transition = 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)';
        });
    });

    /* --- Global Data --- */
    let stationCache = [];
    let availableTrains = []; // trains for current route

    fetch('/api/stations')
        .then(r => r.json())
        .then(data => {
            stationCache = data;
            const ops = `<option value="" disabled selected>Select Station...</option>` +
                data.map(s => `<option value="${s.id}">${s.name} (${s.code})</option>`).join('');
            document.getElementById('r_source').innerHTML = ops;
            document.getElementById('r_dest').innerHTML = ops;
            document.getElementById('b_source').innerHTML = ops;
            document.getElementById('b_dest').innerHTML = ops;
            document.getElementById('fc_source').innerHTML = ops;
            document.getElementById('fc_dest').innerHTML = ops;
        });

    // Set date picker default to today
    const dateInput = document.getElementById('b_date');
    const today = new Date();
    const todayStr = today.toISOString().split('T')[0];
    dateInput.value = todayStr;
    dateInput.min = todayStr;

    /* --- Dynamic Train Search on Source/Dest Change --- */
    function fetchTrainsForRoute() {
        const src = document.getElementById('b_source').value;
        const dst = document.getElementById('b_dest').value;
        const trainSelect = document.getElementById('b_train');
        const searchingEl = document.getElementById('trainSearching');
        const countEl = document.getElementById('trainCount');
        const infoPanel = document.getElementById('trainInfoPanel');

        if (!src || !dst || src === dst) {
            trainSelect.innerHTML = '<option value="" disabled selected>\u2190 Select source \u0026 destination first</option>';
            trainSelect.disabled = true;
            countEl.textContent = '';
            infoPanel.classList.add('hidden');
            availableTrains = [];
            return;
        }

        searchingEl.classList.remove('hidden');
        trainSelect.innerHTML = '<option value="" disabled selected>Loading...</option>';
        trainSelect.disabled = true;

        fetch('/api/trains_for_route', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ source: src, dest: dst })
        })
            .then(r => r.json())
            .then(trains => {
                availableTrains = trains;
                searchingEl.classList.add('hidden');

                if (trains.length === 0) {
                    trainSelect.innerHTML = '<option value="" disabled selected>No trains found</option>';
                    trainSelect.disabled = true;
                    countEl.textContent = '(0 found)';
                    return;
                }

                countEl.textContent = `(${trains.length} found)`;
                trainSelect.innerHTML = '<option value="" disabled selected>Choose a train...</option>' +
                    trains.map((t, i) =>
                        `<option value="${i}">${t.name} | ${t.type} | \u20B9${t.fare} | Seats: ${t.seats}</option>`
                    ).join('');
                trainSelect.disabled = false;
            })
            .catch(() => {
                searchingEl.classList.add('hidden');
                trainSelect.innerHTML = '<option value="" disabled selected>Error loading trains</option>';
                countEl.textContent = '';
            });
    }

    document.getElementById('b_source').addEventListener('change', fetchTrainsForRoute);
    document.getElementById('b_dest').addEventListener('change', fetchTrainsForRoute);

    /* --- Show Train Details on Selection --- */
    document.getElementById('b_train').addEventListener('change', () => {
        const idx = parseInt(document.getElementById('b_train').value);
        const panel = document.getElementById('trainInfoPanel');
        const content = document.getElementById('trainInfoContent');

        if (isNaN(idx) || !availableTrains[idx]) {
            panel.classList.add('hidden');
            return;
        }

        const t = availableTrains[idx];
        panel.classList.remove('hidden');
        panel.style.animation = 'fadeSlideIn 0.4s ease forwards';

        const seatColor = t.seats > 50 ? 'var(--success)' : (t.seats > 0 ? 'var(--warning)' : 'var(--danger)');
        const seatLabel = t.seats > 50 ? 'Available' : (t.seats > 0 ? 'Limited' : 'Sold Out');

        content.innerHTML = `
            <div style="display:flex; align-items:center; gap:0.6rem; margin-bottom:1rem;">
                <span style="
                    background: var(--primary-lighter);
                    color: var(--primary);
                    padding: 0.3rem 0.8rem;
                    border-radius: 8px;
                    font-size: 0.82rem;
                    font-weight: 700;
                ">${t.type}</span>
                <span style="font-size:0.85rem; color:var(--text-muted)">#${t.no}</span>
            </div>
            <h4 style="font-size:1.3rem; font-weight:800; margin-bottom:1rem; color:var(--text-main);">${t.name}</h4>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:1rem;">
                <div style="background:var(--bg-surface,#faf8ff); padding:0.8rem; border-radius:10px; border:1px solid var(--glass-border);">
                    <small style="color:var(--text-muted); text-transform:uppercase; font-weight:600; font-size:0.7rem;">Departure</small>
                    <p style="font-weight:800; font-size:1.1rem; color:var(--primary);">${t.departure || '--'}</p>
                    <small style="color:var(--text-dim); font-size:0.75rem;">${t.source || ''}</small>
                </div>
                <div style="background:var(--bg-surface,#faf8ff); padding:0.8rem; border-radius:10px; border:1px solid var(--glass-border);">
                    <small style="color:var(--text-muted); text-transform:uppercase; font-weight:600; font-size:0.7rem;">Arrival</small>
                    <p style="font-weight:800; font-size:1.1rem; color:var(--primary);">${t.arrival || '--'}</p>
                    <small style="color:var(--text-dim); font-size:0.75rem;">${t.destination || ''}</small>
                </div>
                <div style="background:var(--bg-surface,#faf8ff); padding:0.8rem; border-radius:10px; border:1px solid var(--glass-border);">
                    <small style="color:var(--text-muted); text-transform:uppercase; font-weight:600; font-size:0.7rem;">Fare</small>
                    <p style="font-weight:800; font-size:1.2rem; color:var(--text-main);">\u20B9${t.fare}</p>
                </div>
                <div style="background:var(--bg-surface,#faf8ff); padding:0.8rem; border-radius:10px; border:1px solid var(--glass-border);">
                    <small style="color:var(--text-muted); text-transform:uppercase; font-weight:600; font-size:0.7rem;">Seats</small>
                    <p style="font-weight:800; font-size:1.2rem; color:${seatColor};">${t.seats} <small style="font-weight:600; font-size:0.75rem;">${seatLabel}</small></p>
                </div>
            </div>
        `;
    });

    fetchLRUStats();
    animateStatCounters();

    /* --- Network Map (Leaflet) --- */
    let mapLoaded = false;
    let leafMap = null;
    let routeLayer = null;

    function renderNetworkMap() {
        if (mapLoaded) {
            setTimeout(() => leafMap.invalidateSize(), 100);
            return;
        }

        fetch('/api/graph_data')
            .then(r => r.json())
            .then(data => {
                leafMap = L.map('visNetwork', { zoomControl: true, attributionControl: true }).setView([22.5, 80.5], 5);

                // Indian Railways styled map tiles
                L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
                    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors © <a href="https://carto.com/">CARTO</a> | Indian Railways Network',
                    subdomains: 'abcd',
                    maxZoom: 18
                }).addTo(leafMap);

                // Zone color mapping (Indian Railways zones)
                const zoneColors = {
                    'CR': '#e74c3c', 'ER': '#3498db', 'NR': '#2ecc71', 'NER': '#9b59b6',
                    'NFR': '#f39c12', 'SR': '#1abc9c', 'SCR': '#e67e22', 'SER': '#34495e',
                    'SWR': '#16a085', 'WR': '#8e44ad', 'WCR': '#c0392b', 'NCR': '#27ae60',
                    'NWR': '#d35400', 'SECR': '#2980b9', 'ECR': '#7f8c8d', 'ECoR': '#2c3e50'
                };

                const nodesMap = {};
                const stationMarkers = {};
                const bounds = [];

                // Draw track lines first (below markers)
                data.edges.forEach(e => {
                    if (nodesMap[e.from] && nodesMap[e.to]) {
                        L.polyline([nodesMap[e.from], nodesMap[e.to]], {
                            color: '#7c3aed',
                            weight: 2,
                            opacity: 0.55,
                        }).addTo(leafMap).bindTooltip(
                            `<b>${e.label}</b>`,
                            { sticky: true, className: 'rail-tooltip' }
                        );
                    }
                });

                // Add station markers
                data.nodes.forEach(n => {
                    if (n.lat && n.lon) {
                        nodesMap[n.id] = [n.lat, n.lon];
                        bounds.push([n.lat, n.lon]);

                        // Determine zone for color (fallback to purple)
                        const zone = n.zone || '';
                        const color = zoneColors[zone] || '#7c3aed';

                        const marker = L.circleMarker([n.lat, n.lon], {
                            radius: 6,
                            fillColor: color,
                            color: '#ffffff',
                            weight: 2,
                            opacity: 1,
                            fillOpacity: 0.9
                        }).addTo(leafMap);

                        marker.bindPopup(`
                            <div style="font-family:Outfit,sans-serif;min-width:160px;padding:4px;">
                                <div style="display:flex;align-items:center;gap:6px;margin-bottom:6px;">
                                    <div style="width:12px;height:12px;border-radius:50%;background:${color};flex-shrink:0;"></div>
                                    <b style="font-size:14px;color:#1a1a2e;">${n.label}</b>
                                </div>
                                <table style="font-size:12px;color:#555;width:100%;border-collapse:collapse;">
                                    <tr><td style="padding:2px 0;color:#888;">Station ID</td><td style="padding:2px 0;font-weight:600;">${n.id}</td></tr>
                                    ${zone ? `<tr><td style="padding:2px 0;color:#888;">Zone</td><td style="padding:2px 0;font-weight:600;color:${color};">${zone}</td></tr>` : ''}
                                </table>
                            </div>
                        `, { maxWidth: 220 });

                        marker.on('mouseover', function () { this.setRadius(9); });
                        marker.on('mouseout', function () { this.setRadius(6); });

                        stationMarkers[n.id] = marker;
                    }
                });

                // Now draw edges (after building nodesMap)
                data.edges.forEach(e => {
                    if (nodesMap[e.from] && nodesMap[e.to]) {
                        L.polyline([nodesMap[e.from], nodesMap[e.to]], {
                            color: '#7c3aed',
                            weight: 2,
                            opacity: 0.5,
                        }).addTo(leafMap);
                    }
                });

                // Fit map to stations
                if (bounds.length > 0) leafMap.fitBounds(bounds, { padding: [30, 30] });

                // Zone legend
                const legendHtml = `
                    <div style="background:white;padding:10px 14px;border-radius:10px;box-shadow:0 2px 12px rgba(0,0,0,0.15);font-family:Outfit,sans-serif;font-size:12px;max-height:200px;overflow-y:auto;">
                        <b style="display:block;margin-bottom:6px;color:#1a1a2e;font-size:13px;">🚂 Railway Zones</b>
                        ${Object.entries(zoneColors).map(([z, c]) => `<div style="display:flex;align-items:center;gap:6px;margin:3px 0;"><div style="width:10px;height:10px;border-radius:2px;background:${c};"></div><span style="color:#444;">${z}</span></div>`).join('')}
                    </div>`;
                const legend = L.control({ position: 'bottomright' });
                legend.onAdd = () => {
                    const d = L.DomUtil.create('div');
                    d.innerHTML = legendHtml;
                    return d;
                };
                legend.addTo(leafMap);

                // Stats control
                const statsHtml = `
                    <div style="background:white;padding:10px 14px;border-radius:10px;box-shadow:0 2px 12px rgba(0,0,0,0.15);font-family:Outfit,sans-serif;font-size:12px;">
                        <b style="color:#7c3aed;font-size:14px;">🛤 Network Stats</b><br>
                        <span style="color:#444;">${data.nodes.length} Stations</span><br>
                        <span style="color:#444;">${data.edges.length} Routes</span>
                    </div>`;
                const statsCtrl = L.control({ position: 'topleft' });
                statsCtrl.onAdd = () => { const d = L.DomUtil.create('div'); d.innerHTML = statsHtml; return d; };
                statsCtrl.addTo(leafMap);

                mapLoaded = true;
            });
    }

    /* --- LRU Cache Module --- */
    function fetchLRUStats() {
        fetch('/api/recent_searches')
            .then(r => r.json())
            .then(data => {
                document.getElementById('lruStats').innerHTML = `
                <div class="metrics-row" style="margin-bottom:1rem;">
                    <div class="m-box">
                        <h4 style="font-size:1.1rem">${data.size}/${data.capacity}</h4><span>Items</span>
                    </div>
                    <div class="m-box">
                        <h4 style="font-size:1.1rem; color:var(--success)">${data.hits}</h4><span style="color:var(--success)">Hits</span>
                    </div>
                    <div class="m-box">
                        <h4 style="font-size:1.1rem; color:var(--danger)">${data.misses}</h4><span style="color:var(--danger)">Misses</span>
                    </div>
                </div>
            `;
                const lst = document.getElementById('lruList');
                if (data.items.length === 0) {
                    lst.innerHTML = `<li style="text-align:center; color:var(--text-dim); padding:1.5rem; font-style:italic;">No recent searches yet</li>`;
                    return;
                }
                lst.innerHTML = data.items.map((i, idx) => `
                <li style="
                    padding:0.9rem 1rem;
                    background: var(--bg-surface);
                    border: 1px solid var(--glass-border);
                    border-radius:12px;
                    margin-bottom:0.5rem;
                    display:flex;
                    justify-content:space-between;
                    align-items:center;
                    cursor:default;
                    transition: all 0.3s ease;
                    animation: fadeSlideIn 0.3s ease forwards;
                    animation-delay: ${idx * 0.05}s;
                " onmouseover="this.style.background='var(--primary-lighter)'; this.style.borderColor='var(--primary-light)'; this.style.transform='translateX(4px)'"
                   onmouseout="this.style.background='var(--bg-surface)'; this.style.borderColor='var(--glass-border)'; this.style.transform='translateX(0)'">
                    <span><b style="color:var(--text-main)">${i.query}</b><br><small style="color:var(--text-muted)">${i.algo}</small></span>
                    <span style="color:var(--primary); font-weight:800; font-size:0.95rem">${i.dist} km</span>
                </li>
            `).join('');
            });
    }

    /* --- Routing Module --- */
    document.getElementById('routeForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const src = document.getElementById('r_source').value;
        const dest = document.getElementById('r_dest').value;
        const algo = document.getElementById('r_algo').value;
        const btn = document.getElementById('searchRouteBtn');

        if (src === dest) return alert("Source and Destination can't be same");

        btn.textContent = 'Searching...';
        btn.style.opacity = '0.7';

        fetch('/api/route', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ source: src, dest: dest, algo: algo })
        })
            .then(r => r.json())
            .then(data => {
                btn.textContent = 'Find Route';
                btn.style.opacity = '1';

                if (data.error) return alert(data.error);

                document.getElementById('resAlgo').textContent = data.algo || algo;
                document.getElementById('resDist').textContent = data.distance;
                document.getElementById('resNodes').textContent = data.nodes_explored || "Cached";

                const badge = document.getElementById('resCachedBadge');
                if (data.cached) {
                    badge.classList.remove('hidden');
                    badge.textContent = "Cached ⚡";
                } else {
                    badge.classList.add('hidden');
                }

                const rawNodes = data.path || data.raw.path;
                const tl = document.getElementById('resTimeline');
                tl.innerHTML = rawNodes.map((p, idx) => `<div class="t-item" style="--i:${idx}">${p.name}</div>`).join('');

                document.getElementById('routeResult').classList.remove('hidden');
                fetchLRUStats();
            });
    });

    /* --- Trains Module --- */
    document.getElementById('sortTrainsBtn').addEventListener('click', () => {
        const btn = document.getElementById('sortTrainsBtn');
        btn.textContent = 'Loading...';
        fetchTrains(document.getElementById('t_sort').value).then(() => {
            btn.textContent = 'Apply Sort';
        });
    });

    function fetchTrains(sortParam) {
        return fetch('/api/trains?sort=' + sortParam)
            .then(r => r.json())
            .then(data => {
                const tb = document.getElementById('trainTableBody');
                tb.innerHTML = data.map((t, idx) => `
                    <tr style="animation: fadeSlideIn 0.3s ease forwards; animation-delay: ${idx * 0.04}s; opacity:0;">
                        <td style="font-weight:700; color:var(--primary)">${t.no}</td>
                        <td style="font-weight:600">${t.name}</td>
                        <td><span style="
                            background: var(--primary-lighter);
                            color: var(--primary);
                            padding: 0.3rem 0.8rem;
                            border-radius: 8px;
                            font-size: 0.85rem;
                            font-weight: 700;
                        ">${t.type}</span></td>
                        <td style="font-weight:700; color:${t.seats > 50 ? 'var(--success)' : (t.seats > 0 ? 'var(--warning)' : 'var(--danger)')}">${t.seats}</td>
                        <td style="font-weight:700">₹${t.fare}</td>
                    </tr>
                `).join('');
            });
    }

    /* --- Book Module --- */
    // Show wallet balance in booking section
    function refreshBookingWalletDisplay() {
        fetch('/api/wallet').then(r => r.json()).then(data => {
            const el = document.getElementById('bookWalletBal');
            if (el) el.textContent = '₹' + data.balance.toLocaleString('en-IN');
        }).catch(() => { });
    }

    document.getElementById('bookForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const sSelect = document.getElementById('b_source');
        const dSelect = document.getElementById('b_dest');
        const trainIdx = parseInt(document.getElementById('b_train').value);
        const selectedTrain = availableTrains[trainIdx];
        const travelDate = document.getElementById('b_date').value;
        const pax = parseInt(document.getElementById('b_pax').value) || 1;

        if (!selectedTrain) { alert('Please select a train'); return; }
        if (selectedTrain.seats < pax) {
            const bx = document.getElementById('bookResult');
            bx.classList.remove('hidden');
            bx.className = 'alert';
            bx.style.borderColor = 'var(--danger)';
            bx.style.background = 'var(--danger-bg, #fff0f0)';
            bx.innerHTML = `<div style="display:flex;align-items:center;gap:0.7rem;"><ion-icon name="alert-circle-outline" style="font-size:1.6rem;color:var(--danger);"></ion-icon><span style="color:var(--danger);font-weight:700;">Only ${selectedTrain.seats} seat(s) available — not enough for ${pax} passenger(s).</span></div>`;
            return;
        }

        const total = selectedTrain.fare * pax;
        // Store booking context for payment modal
        window._pendingBooking = {
            source_name: sSelect.options[sSelect.selectedIndex].text,
            dest_name: dSelect.options[dSelect.selectedIndex].text,
            train_name: selectedTrain.name,
            train_no: selectedTrain.no,
            fare: selectedTrain.fare,
            passengers: pax,
            date: travelDate,
            total: total,
            trainIdx: trainIdx
        };
        openPaymentModal(window._pendingBooking);
    });

    // ─── Seat Allocation Helper ─────────────────────────────────
    function allocateSeats(count, trainNo) {
        // Generate seat numbers based on train number seed for consistency
        const coaches = ['S1', 'S2', 'S3', 'B1', 'B2', 'A1'];
        const seed = (trainNo || '').toString().split('').reduce((a, c) => a + c.charCodeAt(0), 0);
        const coachIdx = seed % coaches.length;
        const coach = coaches[coachIdx];
        const startSeat = (seed % 60) + 1;
        const seats = [];
        for (let i = 0; i < count; i++) {
            const seatNum = ((startSeat + i - 1) % 72) + 1;
            const berths = ['LB', 'MB', 'UB', 'SL', 'SU'];
            const berth = berths[seatNum % berths.length];
            seats.push(`${coach}/${seatNum} (${berth})`);
        }
        return seats;
    }

    // ─── Passenger Form Builder ─────────────────────────────────
    function buildPassengerForms(booking) {
        const container = document.getElementById('passengerForms');
        const seats = allocateSeats(booking.passengers, booking.train_no);
        let html = '';
        for (let i = 0; i < booking.passengers; i++) {
            html += `
            <div class="pax-form-card" style="background:#f8fafc;border:1.5px solid #e2e8f0;border-radius:14px;padding:1rem;">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.75rem;">
                    <b style="color:#4f46e5;font-size:0.9rem;">Passenger ${i + 1}</b>
                    <span style="background:#eef2ff;color:#4f46e5;font-size:0.75rem;font-weight:700;padding:3px 10px;border-radius:20px;">
                        🪑 Seat: ${seats[i]}
                    </span>
                </div>
                <div style="display:grid;grid-template-columns:1fr 80px;gap:0.6rem;margin-bottom:0.6rem;">
                    <div>
                        <label style="font-size:0.75rem;font-weight:700;color:#64748b;display:block;margin-bottom:0.3rem;">Full Name *</label>
                        <input id="pax_name_${i}" type="text" placeholder="Enter full name" required
                            style="width:100%;padding:0.6rem 0.8rem;border:1.5px solid #e2e8f0;border-radius:10px;font-size:0.88rem;box-sizing:border-box;outline:none;transition:border 0.2s;"
                            onfocus="this.style.borderColor='#4f46e5'" onblur="this.style.borderColor='#e2e8f0'">
                    </div>
                    <div>
                        <label style="font-size:0.75rem;font-weight:700;color:#64748b;display:block;margin-bottom:0.3rem;">Age *</label>
                        <input id="pax_age_${i}" type="number" placeholder="Age" min="1" max="120" required
                            style="width:100%;padding:0.6rem 0.8rem;border:1.5px solid #e2e8f0;border-radius:10px;font-size:0.88rem;box-sizing:border-box;outline:none;transition:border 0.2s;"
                            onfocus="this.style.borderColor='#4f46e5'" onblur="this.style.borderColor='#e2e8f0'">
                    </div>
                </div>
                <div>
                    <label style="font-size:0.75rem;font-weight:700;color:#64748b;display:block;margin-bottom:0.3rem;">Gender *</label>
                    <div style="display:flex;gap:0.5rem;">
                        ${['Male', 'Female', 'Other'].map(g => `
                        <label style="cursor:pointer;flex:1;">
                            <input type="radio" name="pax_gender_${i}" value="${g}" style="display:none;" ${g === 'Male' ? 'checked' : ''}>
                            <div class="gender-opt" data-pax="${i}" data-val="${g}"
                                style="text-align:center;padding:0.45rem;border-radius:9px;border:1.5px solid ${g === 'Male' ? '#4f46e5' : '#e2e8f0'};background:${g === 'Male' ? '#eef2ff' : '#fff'};font-size:0.8rem;font-weight:600;color:${g === 'Male' ? '#4f46e5' : '#475569'};transition:all 0.18s;cursor:pointer;">
                                ${g}
                            </div>
                        </label>`).join('')}
                    </div>
                </div>
            </div>`;
        }
        container.innerHTML = html;

        // Gender radio toggle styling
        container.querySelectorAll('.gender-opt').forEach(div => {
            div.addEventListener('click', () => {
                const paxIdx = div.dataset.pax;
                container.querySelectorAll(`.gender-opt[data-pax="${paxIdx}"]`).forEach(d => {
                    d.style.borderColor = '#e2e8f0';
                    d.style.background = '#fff';
                    d.style.color = '#475569';
                    const radio = d.closest('label').querySelector('input[type=radio]');
                    if (radio) radio.checked = false;
                });
                div.style.borderColor = '#4f46e5';
                div.style.background = '#eef2ff';
                div.style.color = '#4f46e5';
                const radio = div.closest('label').querySelector('input[type=radio]');
                if (radio) radio.checked = true;
            });
        });

        // Store allocated seats in booking context
        window._allocatedSeats = seats;
    }

    // ─── Step Navigation ────────────────────────────────────────
    window.goToPayment = function () {
        const booking = window._pendingBooking;
        if (!booking) return;

        // Validate all passenger fields
        const passengers = [];
        for (let i = 0; i < booking.passengers; i++) {
            const name = (document.getElementById(`pax_name_${i}`)?.value || '').trim();
            const age = parseInt(document.getElementById(`pax_age_${i}`)?.value || '0');
            const gender = document.querySelector(`input[name="pax_gender_${i}"]:checked`)?.value || 'Male';
            if (!name) { alert(`Please enter name for Passenger ${i + 1}`); return; }
            if (!age || age < 1 || age > 120) { alert(`Please enter a valid age for Passenger ${i + 1}`); return; }
            passengers.push({ name, age, gender, seat: window._allocatedSeats[i] });
        }
        window._pendingBooking.passengerDetails = passengers;

        // Switch to step 2
        document.getElementById('step1Panel').style.display = 'none';
        document.getElementById('step2Panel').style.display = 'block';
        document.getElementById('modalTitle').textContent = 'Payment';
        document.getElementById('modalSubtitle').textContent = `${booking.passengers} passenger(s) · Seats allocated`;
        document.getElementById('stepLine').style.width = '100%';
        document.getElementById('step2dot').style.background = '#fff';
        document.getElementById('step2dot').style.color = '#4f46e5';

        // Fetch wallet balance & render payment subform
        fetch('/api/wallet').then(r => r.json()).then(w => {
            document.getElementById('pm_walletBalLabel').textContent = `Balance: ₹${w.balance.toLocaleString('en-IN')}`;
            const warn = document.getElementById('pm_walletWarn');
            if (w.balance < booking.total) {
                warn.style.display = 'block';
                const upiRadio = document.querySelector('input[name="pay_method"][value="UPI"]');
                if (upiRadio) { upiRadio.checked = true; highlightMethod('UPI'); renderSubform('UPI'); }
            } else {
                warn.style.display = 'none';
                highlightMethod('Wallet'); renderSubform('Wallet');
            }
        });

        document.querySelectorAll('.pm-method-card').forEach(card => {
            card.onclick = () => {
                const method = card.dataset.method;
                const radio = card.closest('label').querySelector('input[type=radio]');
                if (radio) radio.checked = true;
                highlightMethod(method);
                renderSubform(method);
            };
        });
    };

    window.backToPassengers = function () {
        document.getElementById('step1Panel').style.display = 'block';
        document.getElementById('step2Panel').style.display = 'none';
        document.getElementById('modalTitle').textContent = 'Passenger Details';
        document.getElementById('modalSubtitle').textContent = '';
        document.getElementById('stepLine').style.width = '0%';
        document.getElementById('step2dot').style.background = 'rgba(255,255,255,0.25)';
        document.getElementById('step2dot').style.color = '#fff';
    };

    // ─── Payment Modal ─────────────────────────────────────────
    window.openPaymentModal = function (booking) {
        const modal = document.getElementById('paymentModal');
        modal.style.display = 'flex';
        document.getElementById('pm_route').textContent = `${booking.source_name} → ${booking.dest_name}`;
        document.getElementById('pm_traindate').textContent = `${booking.train_name} • ${booking.passengers} Pax • ${booking.date}`;
        document.getElementById('pm_fare').textContent = `₹${booking.total.toLocaleString('en-IN')}`;

        // Always start at Step 1
        document.getElementById('step1Panel').style.display = 'block';
        document.getElementById('step2Panel').style.display = 'none';
        document.getElementById('modalTitle').textContent = 'Passenger Details';
        document.getElementById('modalSubtitle').textContent = '';
        document.getElementById('stepLine').style.width = '0%';
        document.getElementById('step2dot').style.background = 'rgba(255,255,255,0.25)';
        document.getElementById('step2dot').style.color = '#fff';

        // Build passenger forms with seat allocation
        buildPassengerForms(booking);
    };

    window.closePaymentModal = function () {
        document.getElementById('paymentModal').style.display = 'none';
    };

    function highlightMethod(method) {
        document.querySelectorAll('.pm-method-card').forEach(c => {
            c.classList.toggle('selected', c.dataset.method === method);
            c.style.borderColor = c.dataset.method === method ? '#4f46e5' : '#e2e8f0';
            c.style.background = c.dataset.method === method ? '#f0f0ff' : '#f8fafc';
        });
    }

    function renderSubform(method) {
        const area = document.getElementById('pm_subform');
        if (method === 'Wallet') {
            area.innerHTML = `
            <div style="background:#f0f0ff;border-radius:12px;padding:0.9rem 1rem;display:flex;align-items:center;gap:0.7rem;">
                <span style="font-size:1.6rem;">👛</span>
                <div>
                    <p style="margin:0;font-weight:700;color:#4f46e5;font-size:0.9rem;">Pay from Wallet</p>
                    <p style="margin:0;font-size:0.78rem;color:#64748b;">Amount will be instantly deducted from your wallet balance.</p>
                </div>
            </div>`;
        } else if (method === 'UPI') {
            fetch('/api/wallet/upi/status').then(r => r.json()).then(s => {
                const placeholder = s.connected ? s.upi_id : 'yourname@upi';
                area.innerHTML = `
                <div style="background:#f0fdf4;border-radius:12px;padding:1rem;">
                    <label style="font-size:0.8rem;font-weight:700;color:#64748b;display:block;margin-bottom:0.4rem;">UPI ID</label>
                    <input id="pm_upiId" type="text" value="${s.connected ? s.upi_id : ''}" placeholder="${placeholder}"
                        style="width:100%;padding:0.65rem 0.9rem;border:1.5px solid #bbf7d0;border-radius:10px;font-size:0.9rem;box-sizing:border-box;outline:none;">
                    <p style="font-size:0.75rem;color:#64748b;margin:0.4rem 0 0;">Enter your UPI ID (e.g. name@okicici)</p>
                </div>`;
            });
        } else if (method === 'Card') {
            area.innerHTML = `
            <div style="background:#fffbeb;border-radius:12px;padding:1rem;display:flex;flex-direction:column;gap:0.6rem;">
                <label style="font-size:0.8rem;font-weight:700;color:#64748b;">Card Number</label>
                <input id="pm_cardNum" type="text" maxlength="19" placeholder="1234 5678 9012 3456" oninput="this.value=this.value.replace(/[^0-9]/g,'').replace(/(.{4})/g,'$1 ').trim()"
                    style="padding:0.65rem 0.9rem;border:1.5px solid #fde68a;border-radius:10px;font-size:0.9rem;letter-spacing:1px;outline:none;">
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.6rem;">
                    <div>
                        <label style="font-size:0.8rem;font-weight:700;color:#64748b;display:block;margin-bottom:0.3rem;">Expiry</label>
                        <input id="pm_cardExp" type="text" maxlength="5" placeholder="MM/YY" oninput="this.value=this.value.replace(/[^0-9\/]/g,'').replace(/^(\d{2})(\d)/,'$1/$2')"
                            style="width:100%;padding:0.65rem 0.9rem;border:1.5px solid #fde68a;border-radius:10px;font-size:0.9rem;box-sizing:border-box;outline:none;">
                    </div>
                    <div>
                        <label style="font-size:0.8rem;font-weight:700;color:#64748b;display:block;margin-bottom:0.3rem;">CVV</label>
                        <input id="pm_cardCvv" type="password" maxlength="3" placeholder="•••"
                            style="width:100%;padding:0.65rem 0.9rem;border:1.5px solid #fde68a;border-radius:10px;font-size:0.9rem;box-sizing:border-box;outline:none;">
                    </div>
                </div>
            </div>`;
        } else if (method === 'NetBanking') {
            const banks = ['State Bank of India', 'HDFC Bank', 'ICICI Bank', 'Axis Bank', 'Kotak Bank', 'Punjab National Bank', 'Bank of Baroda'];
            area.innerHTML = `
            <div style="background:#f0f9ff;border-radius:12px;padding:1rem;">
                <label style="font-size:0.8rem;font-weight:700;color:#64748b;display:block;margin-bottom:0.4rem;">Select Your Bank</label>
                <select id="pm_bank" style="width:100%;padding:0.65rem 0.9rem;border:1.5px solid #bae6fd;border-radius:10px;font-size:0.9rem;outline:none;background:#fff;">
                    ${banks.map(b => `<option>${b}</option>`).join('')}
                </select>
                <p style="font-size:0.75rem;color:#64748b;margin:0.4rem 0 0;">You will be redirected to your bank's login page (simulated).</p>
            </div>`;
        }
    }

    window.submitPayment = function () {
        const booking = window._pendingBooking;
        if (!booking) return;
        const method = document.querySelector('input[name="pay_method"]:checked')?.value || 'Wallet';
        const btn = document.getElementById('pm_payBtn');

        const payload = { ...booking, pay_mode: method, passenger_details: booking.passengerDetails || [], seats: window._allocatedSeats || [] };
        if (method === 'UPI') {
            const upiVal = document.getElementById('pm_upiId')?.value.trim();
            if (!upiVal || !upiVal.includes('@')) { alert('Please enter a valid UPI ID'); return; }
            payload.upi_id = upiVal;
        } else if (method === 'Card') {
            const num = (document.getElementById('pm_cardNum')?.value || '').replace(/\s/g, '');
            const exp = document.getElementById('pm_cardExp')?.value || '';
            const cvv = document.getElementById('pm_cardCvv')?.value || '';
            if (num.length < 16) { alert('Please enter a valid 16-digit card number'); return; }
            if (!exp.match(/^\d{2}\/\d{2}$/)) { alert('Please enter a valid expiry (MM/YY)'); return; }
            if (cvv.length < 3) { alert('Please enter a valid CVV'); return; }
            payload.card_last4 = num.slice(-4);
        } else if (method === 'NetBanking') {
            payload.bank_name = document.getElementById('pm_bank')?.value || 'Bank';
        }

        btn.textContent = '⏳ Processing Payment...';
        btn.style.opacity = '0.7';
        btn.disabled = true;

        // Simulate slight delay for realism
        setTimeout(() => {
            fetch('/api/book', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            })
                .then(r => r.json().then(j => ({ status: r.status, data: j })))
                .then(({ status, data }) => {
                    btn.textContent = 'Pay & Confirm Booking';
                    btn.style.opacity = '1';
                    btn.disabled = false;
                    closePaymentModal();

                    const bx = document.getElementById('bookResult');
                    bx.classList.remove('hidden');

                    if (data.error) {
                        bx.className = 'alert';
                        bx.style.borderColor = 'var(--danger)';
                        bx.style.background = 'var(--danger-bg, #fff0f0)';
                        bx.style.animation = 'alertSlideIn 0.4s ease';
                        if (data.insufficient_funds) {
                            bx.innerHTML = `
                        <div style="display:flex;align-items:flex-start;gap:0.8rem;">
                            <ion-icon name="wallet-outline" style="font-size:2rem;color:var(--danger);flex-shrink:0;margin-top:0.2rem;"></ion-icon>
                            <div>
                                <b style="color:var(--danger);font-size:1rem;">Insufficient Wallet Balance</b>
                                <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:0.5rem;margin-top:0.8rem;">
                                    <div style="background:#fff;padding:0.6rem;border-radius:8px;text-align:center;">
                                        <small style="color:var(--text-muted);font-weight:600;font-size:0.7rem;">REQUIRED</small>
                                        <p style="font-weight:800;color:var(--danger);">₹${data.required?.toLocaleString('en-IN')}</p>
                                    </div>
                                    <div style="background:#fff;padding:0.6rem;border-radius:8px;text-align:center;">
                                        <small style="color:var(--text-muted);font-weight:600;font-size:0.7rem;">YOUR BALANCE</small>
                                        <p style="font-weight:800;color:var(--warning);">₹${data.balance?.toLocaleString('en-IN')}</p>
                                    </div>
                                    <div style="background:#fff;padding:0.6rem;border-radius:8px;text-align:center;">
                                        <small style="color:var(--text-muted);font-weight:600;font-size:0.7rem;">ADD MORE</small>
                                        <p style="font-weight:800;color:var(--primary);">₹${data.shortage?.toLocaleString('en-IN')}</p>
                                    </div>
                                </div>
                                <button onclick="document.querySelector('[data-view=\\'wallet\\']').click()" style="margin-top:0.8rem;background:var(--primary);color:white;border:none;padding:0.5rem 1.2rem;border-radius:8px;cursor:pointer;font-weight:700;font-size:0.88rem;">
                                    Add Money to Wallet →
                                </button>
                            </div>
                        </div>`;
                        } else {
                            bx.innerHTML = `<div style="display:flex;align-items:center;gap:0.7rem;"><ion-icon name="alert-circle-outline" style="font-size:1.6rem;color:var(--danger);"></ion-icon><span style="color:var(--danger);font-weight:700;">${data.error}</span></div>`;
                        }
                        return;
                    }

                    // Update local seat count
                    if (availableTrains[booking.trainIdx]) {
                        availableTrains[booking.trainIdx].seats -= booking.passengers;
                        const trainSelect = document.getElementById('b_train');
                        const opt = trainSelect.options[trainSelect.selectedIndex];
                        if (opt) {
                            const t = availableTrains[booking.trainIdx];
                            opt.textContent = `${t.name} | ${t.type} | ₹${t.fare} | Seats: ${t.seats}`;
                        }
                        document.getElementById('b_train').dispatchEvent(new Event('change'));
                    }

                    refreshBookingWalletDisplay();

                    const payIcons = { Wallet: '👛', UPI: '📱', Card: '💳', NetBanking: '🏦' };
                    bx.className = 'alert success';
                    bx.style.borderColor = '';
                    bx.style.background = '';
                    bx.style.animation = 'alertSlideIn 0.4s ease';
                    bx.innerHTML = `
                <div style="display:flex;align-items:center;gap:0.8rem;margin-bottom:0.8rem;">
                    <ion-icon name="checkmark-circle" style="font-size:1.8rem;color:var(--success);"></ion-icon>
                    <strong style="font-size:1.1rem;">Booking Confirmed!</strong>
                    <small style="color:var(--text-muted);margin-left:auto;">${payIcons[data.pay_mode] || ''} ${data.pay_mode}</small>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.5rem 1.5rem;margin-top:0.5rem;">
                    <p>PNR: <b style="color:var(--primary);font-size:1.05rem;letter-spacing:0.5px">${data.pnr}</b></p>
                    <p>Status: <b style="color:${data.status === 'CONFIRMED' ? 'var(--success)' : 'var(--warning)'};font-weight:800">${data.status}</b></p>
                    <p>Train: <b>${data.train}</b></p>
                    <p>Date: <b>${booking.date}</b></p>
                    <p>Fare Paid: <b style="color:var(--primary)">₹${data.fare?.toLocaleString('en-IN')}</b></p>
                    <p>Payment: <b>${data.pay_mode}</b></p>
                    <p style="grid-column:span 2">Route: <b style="color:var(--primary)">${data.source} → ${data.dest}</b></p>
                    <p style="grid-column:span 2">Seats: <b style="color:var(--primary)">${(window._allocatedSeats || []).join(", ") || "Auto-assigned"}</b></p>
                </div>`;
                    window._pendingBooking = null;
                })
                .catch(() => {
                    btn.textContent = 'Pay & Confirm Booking';
                    btn.style.opacity = '1';
                    btn.disabled = false;
                    alert('Network error. Please try again.');
                });
        }, 1200);
    };

    // Close modal on backdrop click
    document.getElementById('paymentModal').addEventListener('click', function (e) {
        if (e.target === this) closePaymentModal();
    });

    /* --- PNR Module --- */
    document.getElementById('pnrForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const pnr = document.getElementById('pnrInput').value;

        fetch('/api/pnr/' + pnr)
            .then(r => r.json().then(j => ({ status: r.status, data: j })))
            .then(({ status, data }) => {
                const bx = document.getElementById('pnrResult');
                bx.classList.remove('hidden');
                bx.style.animation = 'ticketReveal 0.5s ease';
                if (status !== 200 || data.error) {
                    bx.innerHTML = `
                    <div style="text-align:center; padding:1rem;">
                        <ion-icon name="alert-circle-outline" style="font-size:2.5rem; color:var(--danger);"></ion-icon>
                        <p style="color:var(--danger); font-weight:600; margin-top:0.5rem;">${data.error || "Not found"}</p>
                    </div>
                `;
                    return;
                }
                bx.innerHTML = `
                <div class="t-header">
                    <h2>PNR: ${data.pnr}</h2>
                    <span class="t-status ${data.status.includes('WAITLISTED') ? 'WAITLISTED' : ''}">${data.status}</span>
                </div>
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:1rem; margin-top:1rem;">
                    <div>
                        <small style="color:var(--text-muted); text-transform:uppercase; font-weight:600; font-size:0.75rem;">Train</small>
                        <p style="font-weight:700; color:var(--text-main)">${data.train}</p>
                    </div>
                    <div>
                        <small style="color:var(--text-muted); text-transform:uppercase; font-weight:600; font-size:0.75rem;">Passengers</small>
                        <p style="font-weight:700; color:var(--text-main)">${data.passengers}</p>
                    </div>
                    <div style="grid-column:span 2;">
                        <small style="color:var(--text-muted); text-transform:uppercase; font-weight:600; font-size:0.75rem;">Route</small>
                        <p style="font-weight:700; color:var(--primary)">${data.source} → ${data.dest}</p>
                    </div>
                </div>
            `;
            });
    });
    /* --- Network Module Removed --- */
    /* --- Interactive Input Focus Glow --- */
    document.querySelectorAll('select, input, textarea').forEach(el => {
        el.addEventListener('focus', () => {
            const parent = el.closest('.input-group');
            if (parent) {
                const label = parent.querySelector('label');
                if (label) label.style.color = 'var(--primary)';
            }
        });
        el.addEventListener('blur', () => {
            const parent = el.closest('.input-group');
            if (parent) {
                const label = parent.querySelector('label');
                if (label) label.style.color = '';
            }
        });
    });

    /* ========================================
       ACCOUNT MODULE
       ======================================== */
    function loadAccountData() {
        fetch('/api/me').then(r => r.json()).then(data => {
            if (data.logged_in) {
                document.getElementById('profileName').textContent = data.name;
                document.getElementById('profileEmail').textContent = data.email;
                document.getElementById('profileAvatarLg').textContent = data.name.charAt(0).toUpperCase();
                document.getElementById('editName').value = data.name;
            }
        });
        fetch('/api/bookings').then(r => r.json()).then(d => {
            document.getElementById('pStatBookings').textContent = d.length;
        }).catch(() => { });
        fetch('/api/wallet').then(r => r.json()).then(d => {
            document.getElementById('pStatWallet').textContent = '\u20B9' + d.balance;
        }).catch(() => { });
        fetch('/api/complaints').then(r => r.json()).then(d => {
            document.getElementById('pStatComplaints').textContent = d.length;
        }).catch(() => { });
    }

    document.getElementById('updateNameForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const name = document.getElementById('editName').value.trim();
        fetch('/api/profile/update', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name })
        }).then(r => r.json()).then(data => {
            const res = document.getElementById('nameUpdateResult');
            res.classList.remove('hidden');
            if (data.success) {
                res.innerHTML = '<div class="alert success"><b>Name updated!</b></div>';
                document.getElementById('userName').textContent = data.name;
                document.getElementById('userAvatar').textContent = data.name.charAt(0).toUpperCase();
                document.getElementById('profileName').textContent = data.name;
                document.getElementById('profileAvatarLg').textContent = data.name.charAt(0).toUpperCase();
            } else {
                res.innerHTML = `<div class="alert" style="border-color:var(--danger);background:var(--danger-bg);color:var(--danger);">${data.error}</div>`;
            }
        });
    });

    document.getElementById('changePasswordForm').addEventListener('submit', (e) => {
        e.preventDefault();
        fetch('/api/profile/password', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                old_password: document.getElementById('oldPassword').value,
                new_password: document.getElementById('newPassword').value
            })
        }).then(r => r.json()).then(data => {
            const res = document.getElementById('pwUpdateResult');
            res.classList.remove('hidden');
            if (data.success) {
                res.innerHTML = '<div class="alert success"><b>Password changed successfully!</b></div>';
                document.getElementById('changePasswordForm').reset();
            } else {
                res.innerHTML = `<div class="alert" style="border-color:var(--danger);background:var(--danger-bg);color:var(--danger);">${data.error}</div>`;
            }
        });
    });

    /* ========================================
       WALLET MODULE
       ======================================== */
    function fetchWallet() {
        fetch('/api/wallet').then(r => r.json()).then(data => {
            document.getElementById('walletBalance').textContent = '\u20B9' + data.balance.toLocaleString('en-IN');
            const txnEl = document.getElementById('walletTransactions');
            if (data.transactions.length === 0) {
                txnEl.innerHTML = '<p style="text-align:center; color:var(--text-dim); padding:2rem; font-style:italic;">No transactions yet</p>';
                return;
            }
            txnEl.innerHTML = data.transactions.map((t, idx) => `
                <div class="txn-item" style="animation: fadeSlideIn 0.3s ease forwards; animation-delay: ${idx * 0.04}s; opacity:0;">
                    <div style="display:flex; align-items:center; gap:0.8rem;">
                        <div class="txn-icon ${t.type}">
                            <ion-icon name="${t.type === 'credit' ? 'arrow-down-outline' : 'arrow-up-outline'}"></ion-icon>
                        </div>
                        <div>
                            <b style="color:var(--text-main); font-size:0.92rem;">${t.desc}</b><br>
                            <small style="color:var(--text-dim);">${t.time}</small>
                        </div>
                    </div>
                    <span class="txn-amount ${t.type}">${t.type === 'credit' ? '+' : '-'}\u20B9${t.amount.toLocaleString('en-IN')}</span>
                </div>
            `).join('');
        });
    }

    // Preset amount buttons
    document.querySelectorAll('.preset-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('selected'));
            btn.classList.add('selected');
            document.getElementById('walletAmount').value = btn.dataset.amount;
        });
    });

    document.getElementById('addMoneyForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const amount = parseInt(document.getElementById('walletAmount').value);
        const res = document.getElementById('walletAddResult');
        fetch('/api/wallet/add', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ amount })
        }).then(r => r.json()).then(data => {
            res.classList.remove('hidden');
            if (data.success) {
                res.innerHTML = `<div class="alert success"><b>\u20B9${amount.toLocaleString('en-IN')} added!</b> New balance: \u20B9${data.balance.toLocaleString('en-IN')}</div>`;
                document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('selected'));
                document.getElementById('addMoneyForm').reset();
                fetchWallet();
            } else {
                res.innerHTML = `<div class="alert" style="border-color:var(--danger);background:var(--danger-bg);color:var(--danger);">${data.error}</div>`;
            }
        });
    });

    /* ========================================
       UPI WALLET MODULE
       ======================================== */
    function loadUpiStatus() {
        fetch('/api/wallet/upi/status').then(r => r.json()).then(data => {
            if (data.connected) {
                document.getElementById('upiDisconnected').classList.add('hidden');
                document.getElementById('upiConnected').classList.remove('hidden');
                document.getElementById('upiIdDisplay').textContent = data.upi_id;
            } else {
                document.getElementById('upiDisconnected').classList.remove('hidden');
                document.getElementById('upiConnected').classList.add('hidden');
            }
        }).catch(() => { });
    }

    document.getElementById('upiConnectForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const upiId = document.getElementById('upiIdInput').value.trim();
        const res = document.getElementById('upiResult');
        fetch('/api/wallet/upi/connect', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ upi_id: upiId })
        }).then(r => r.json()).then(data => {
            res.classList.remove('hidden');
            if (data.success) {
                res.innerHTML = '<div class="alert success"><b>UPI Connected!</b> ' + data.upi_id + '</div>';
                loadUpiStatus();
            } else {
                res.innerHTML = `<div class="alert" style="border-color:var(--danger);background:var(--danger-bg);color:var(--danger);">${data.error}</div>`;
            }
        });
    });

    document.getElementById('upiDisconnectBtn').addEventListener('click', () => {
        if (!confirm('Disconnect UPI?')) return;
        fetch('/api/wallet/upi/disconnect', { method: 'POST' }).then(r => r.json()).then(() => {
            loadUpiStatus();
            document.getElementById('upiResult').classList.add('hidden');
        });
    });

    document.getElementById('upiPayForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const amount = parseInt(document.getElementById('upiPayAmount').value);
        const btn = document.getElementById('upiPayBtn');
        const res = document.getElementById('upiResult');
        btn.textContent = 'Processing...';
        btn.style.opacity = '0.7';
        fetch('/api/wallet/upi/pay', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ amount })
        }).then(r => r.json()).then(data => {
            btn.textContent = 'Pay Now';
            btn.style.opacity = '1';
            res.classList.remove('hidden');
            if (data.success) {
                res.innerHTML = `<div class="alert success"><b>Payment Successful!</b> TXN: ${data.txn_id}</div>`;
                const qrArea = document.getElementById('qrCodeArea');
                try {
                    const qr = qrcode(0, 'M');
                    qr.addData(data.qr_data);
                    qr.make();
                    qrArea.innerHTML = qr.createImgTag(4, 8) + '<small style="color:var(--text-muted); margin-top:0.5rem;">Scan to verify</small>';
                } catch (err) {
                    qrArea.innerHTML = '<small style="color:var(--success);">Payment verified</small>';
                }
                fetchWallet();
                document.getElementById('upiPayForm').reset();
            } else {
                res.innerHTML = `<div class="alert" style="border-color:var(--danger);background:var(--danger-bg);color:var(--danger);">${data.error}</div>`;
            }
        });
    });

    /* ========================================
       BOOKINGS MODULE
       ======================================== */
    function fetchBookings() {
        fetch('/api/bookings').then(r => r.json()).then(bookings => {
            const el = document.getElementById('bookingsList');
            if (bookings.length === 0) {
                el.innerHTML = '<p style="text-align:center; color:var(--text-dim); padding:3rem; font-style:italic;">No bookings yet. Book your first ticket!</p>';
                return;
            }
            el.innerHTML = bookings.map((b, idx) => `
                <div class="booking-card" style="animation: fadeSlideIn 0.3s ease forwards; animation-delay: ${idx * 0.05}s; opacity:0;">
                    <div>
                        <div style="display:flex; align-items:center; gap:0.6rem; margin-bottom:0.5rem;">
                            <b style="color:var(--primary); font-size:1rem; letter-spacing:0.5px;">${b.pnr}</b>
                            <span class="booking-status ${b.status}">${b.status}</span>
                        </div>
                        <p style="font-weight:700; color:var(--text-main);">${b.train || ''}</p>
                        <p style="color:var(--text-muted); font-size:0.88rem; margin-top:0.3rem;">${b.source} \u2192 ${b.dest} \u2022 ${b.passengers} pax \u2022 ${b.date || ''}</p>
                        <p style="color:var(--text-dim); font-size:0.8rem; margin-top:0.2rem;">Fare: \u20B9${b.fare || 0} \u2022 ${b.pay_mode || 'Online'} \u2022 ${b.booked_at || ''}</p>
                    </div>
                    <div>
                        ${b.status !== 'CANCELLED' ? `<button class="cancel-btn" onclick="cancelBooking('${b.pnr}')">Cancel</button>` : '<span style="color:var(--text-dim); font-size:0.85rem;">Cancelled</span>'}
                    </div>
                </div>
            `).join('');
        });
    }

    // Make cancelBooking global
    window.cancelBooking = function (pnr) {
        if (!confirm('Cancel ticket ' + pnr + '? Fare will be refunded to wallet.')) return;
        fetch('/api/cancel/' + pnr, { method: 'POST' })
            .then(r => r.json())
            .then(data => {
                if (data.success) {
                    alert('Ticket cancelled! \u20B9' + data.refund + ' refunded to wallet.');
                    fetchBookings();
                } else {
                    alert(data.error || 'Cancel failed');
                }
            });
    };

    /* ========================================
       FARE CALCULATOR MODULE
       ======================================== */
    document.getElementById('fareForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const src = document.getElementById('fc_source').value;
        const dst = document.getElementById('fc_dest').value;
        const btn = document.getElementById('calcFareBtn');
        if (src === dst) return alert("Source and destination can't be the same");
        btn.textContent = 'Calculating...';
        btn.style.opacity = '0.7';
        fetch('/api/fare_estimate', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ source: src, dest: dst })
        }).then(r => r.json()).then(data => {
            btn.textContent = 'Calculate Fare';
            btn.style.opacity = '1';
            if (data.error) return alert(data.error);
            document.getElementById('fareDistance').textContent = data.distance;
            document.getElementById('fareSleeper').textContent = '\u20B9' + data.sleeper;
            document.getElementById('fareAc3').textContent = '\u20B9' + data.ac3;
            document.getElementById('fareAc2').textContent = '\u20B9' + data.ac2;
            document.getElementById('fareAc1').textContent = '\u20B9' + data.ac1;
            const panel = document.getElementById('fareResult');
            panel.classList.remove('hidden');
            panel.style.animation = 'fadeSlideIn 0.4s ease forwards';
        });
    });

    /* ========================================
       COMPLAINTS MODULE
       ======================================== */
    document.getElementById('complaintForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const subject = document.getElementById('cmpSubject').value;
        const message = document.getElementById('cmpMessage').value;
        fetch('/api/complaint', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ subject, message })
        }).then(r => r.json()).then(data => {
            const res = document.getElementById('complaintResult');
            res.classList.remove('hidden');
            if (data.success) {
                res.innerHTML = `<div class="alert success"><b>Complaint submitted!</b> ID: ${data.id}</div>`;
                document.getElementById('complaintForm').reset();
                fetchComplaints();
            }
        });
    });

    function fetchComplaints() {
        fetch('/api/complaints').then(r => r.json()).then(complaints => {
            const el = document.getElementById('complaintsList');
            if (complaints.length === 0) {
                el.innerHTML = '<p style="text-align:center; color:var(--text-dim); padding:1.5rem; font-style:italic;">No complaints filed</p>';
                return;
            }
            el.innerHTML = complaints.map((c, idx) => `
                <div class="complaint-item" style="animation: fadeSlideIn 0.3s ease forwards; animation-delay: ${idx * 0.05}s; opacity:0;">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.4rem;">
                        <b style="color:var(--primary); font-size:0.88rem;">${c.id}</b>
                        <span class="complaint-status">${c.status}</span>
                    </div>
                    <p style="font-weight:600; color:var(--text-main);">${c.subject}</p>
                    <p style="font-size:0.85rem; color:var(--text-muted); margin-top:0.3rem;">${c.message}</p>
                    <small style="color:var(--text-dim);">${c.time}</small>
                </div>
            `).join('');
        });
    }

});