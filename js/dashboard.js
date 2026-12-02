/**
 * Apex Luxury Motors — Dashboard Overview Controller
 */
import {
  collection,
  onSnapshot,
  query,
  orderBy,
  where,
  writeBatch,
  doc,
  getDocs,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {
  db,
  SAMPLE_VEHICLES,
  formatINR,
  formatDate,
  escapeHtml,
  getStatusBadgeClass,
  showToast
} from './firebase-config.js';
import { requireAuth, mapFirebaseError } from './auth.js';

let currentRole = 'customer';
let currentUser = null;
let allCustomers = [];
let allVehicles = [];
let allBookings = [];

function renderKPIs() {
  const kpiGrid = document.getElementById('kpiGrid');
  if (!kpiGrid) return;

  const availableModels = allVehicles.filter((v) => v.status === 'Available' && Number(v.stock) > 0);
  const totalStockUnits = allVehicles.reduce((sum, v) => sum + Math.max(0, Number(v.stock) || 0), 0);

  const pendingCount = allBookings.filter((b) => b.status === 'Pending').length;
  const confirmedCount = allBookings.filter((b) => b.status === 'Confirmed').length;
  const deliveredBookings = allBookings.filter((b) => b.status === 'Delivered');
  const completedRevenue = deliveredBookings.reduce((sum, b) => sum + (Number(b.vehiclePrice) || 0), 0);

  if (currentRole === 'admin') {
    kpiGrid.innerHTML = `
      <article class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Registered Customers</span>
          <span class="kpi-icon">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>
          </span>
        </div>
        <div class="kpi-value">${allCustomers.length}</div>
        <div class="kpi-sub">Active client records in Firestore</div>
      </article>

      <article class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Available Vehicles</span>
          <span class="kpi-icon">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 17H3a1 1 0 0 1-1-1v-4l2.4-5.2A2 2 0 0 1 6.2 5.6h11.6a2 2 0 0 1 1.8 1.2L22 12v4a1 1 0 0 1-1 1h-2"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/></svg>
          </span>
        </div>
        <div class="kpi-value">${totalStockUnits}</div>
        <div class="kpi-sub">${availableModels.length} available models of ${allVehicles.length} total</div>
      </article>

      <article class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Total Vehicle Bookings</span>
          <span class="kpi-icon">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
          </span>
        </div>
        <div class="kpi-value">${allBookings.length}</div>
        <div class="kpi-sub">${confirmedCount} confirmed allocations</div>
      </article>

      <article class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Completed Sales</span>
          <span class="kpi-icon">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>
          </span>
        </div>
        <div class="kpi-value">${deliveredBookings.length}</div>
        <div class="kpi-sub">${escapeHtml(formatINR(completedRevenue))} delivered value</div>
      </article>

      <article class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Pending Bookings</span>
          <span class="kpi-icon">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
          </span>
        </div>
        <div class="kpi-value">${pendingCount}</div>
        <div class="kpi-sub">Awaiting confirmation</div>
      </article>
    `;
  } else {
    kpiGrid.innerHTML = `
      <article class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">My Vehicle Bookings</span>
        </div>
        <div class="kpi-value">${allBookings.length}</div>
        <div class="kpi-sub">Total reservations placed</div>
      </article>

      <article class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Pending Bookings</span>
        </div>
        <div class="kpi-value">${pendingCount}</div>
        <div class="kpi-sub">Awaiting showroom approval</div>
      </article>

      <article class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Confirmed Allocations</span>
        </div>
        <div class="kpi-value">${confirmedCount}</div>
        <div class="kpi-sub">Reserved in showroom fleet</div>
      </article>

      <article class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Delivered Vehicles</span>
        </div>
        <div class="kpi-value">${deliveredBookings.length}</div>
        <div class="kpi-sub">${totalStockUnits} showroom units available to browse</div>
      </article>
    `;
  }
}

function renderRecentBookings() {
  const tbody = document.getElementById('recentBookingsBody');
  if (!tbody) return;

  const recent = allBookings.slice(0, 6);
  if (!recent.length) {
    tbody.innerHTML = `<tr><td colspan="4" class="text-muted">No bookings recorded yet.</td></tr>`;
    return;
  }

  tbody.innerHTML = recent
    .map(
      (b) => `
      <tr>
        <td>
          <span class="mono" style="font-weight:600;">${escapeHtml(b.bookingId)}</span>
          <div class="text-muted" style="font-size:0.76rem;">${escapeHtml(b.customerName || 'Client')}</div>
        </td>
        <td>${escapeHtml(b.vehicleLabel || 'Vehicle')}</td>
        <td class="mono">${escapeHtml(formatINR(b.bookingAmount))}</td>
        <td><span class="badge ${getStatusBadgeClass(b.status)}">${escapeHtml(b.status)}</span></td>
      </tr>
    `
    )
    .join('');
}

function renderBookingStats() {
  const container = document.getElementById('bookingStatsBars');
  const revEl = document.getElementById('totalBookingRevenue');
  if (!container) return;

  const total = allBookings.length || 1;
  const statuses = [
    { key: 'Pending', cls: 'fill-warning' },
    { key: 'Confirmed', cls: 'fill-info' },
    { key: 'Delivered', cls: 'fill-success' },
    { key: 'Cancelled', cls: 'fill-danger' }
  ];

  const activeValue = allBookings
    .filter((b) => b.status !== 'Cancelled')
    .reduce((sum, b) => sum + (Number(b.vehiclePrice) || 0), 0);

  if (revEl) {
    revEl.textContent = `Pipeline Value: ${formatINR(activeValue)}`;
  }

  if (!allBookings.length) {
    container.innerHTML = `<p class="text-muted">No booking statistics available yet.</p>`;
    return;
  }

  container.innerHTML = statuses
    .map(({ key, cls }) => {
      const count = allBookings.filter((b) => b.status === key).length;
      const pct = Math.round((count / total) * 100);
      return `
        <div class="stat-bar-item">
          <div class="stat-bar-header">
            <span>${escapeHtml(key)}</span>
            <span>${count} (${pct}%)</span>
          </div>
          <div class="stat-bar-track">
            <div class="stat-bar-fill ${cls}" style="width:${pct}%"></div>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderRecentCustomers() {
  const tbody = document.getElementById('recentCustomersBody');
  if (!tbody || currentRole !== 'admin') return;

  const recent = allCustomers.slice(0, 6);
  if (!recent.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="text-muted">No customer registrations yet.</td></tr>`;
    return;
  }

  tbody.innerHTML = recent
    .map(
      (c) => `
      <tr>
        <td class="mono">${escapeHtml(c.customerId)}</td>
        <td>
          <strong>${escapeHtml(c.fullName)}</strong>
          <div class="text-muted" style="font-size:0.76rem;">${escapeHtml(c.email)}</div>
        </td>
        <td>${escapeHtml(c.city)}</td>
        <td>${escapeHtml(c.preferredVehicle || '—')}</td>
        <td><span class="badge badge-neutral">${escapeHtml(c.paymentPreference)}</span></td>
        <td>${escapeHtml(formatDate(c.registrationDate || c.createdAt))}</td>
      </tr>
    `
    )
    .join('');
}

async function seedSampleVehicles() {
  const btn = document.getElementById('seedVehiclesBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Seeding...';
  }
  try {
    const existingSnap = await getDocs(collection(db, 'vehicles'));
    const existingIds = new Set(existingSnap.docs.map((d) => d.data().vehicleId));
    const batch = writeBatch(db);
    let added = 0;

    SAMPLE_VEHICLES.forEach((v) => {
      if (!existingIds.has(v.vehicleId)) {
        const ref = doc(collection(db, 'vehicles'));
        batch.set(ref, {
          ...v,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        added++;
      }
    });

    if (added === 0) {
      showToast('All sample vehicles are already present in inventory.', 'info');
    } else {
      await batch.commit();
      showToast(`${added} sample luxury vehicles added to Firestore.`, 'success', 'Inventory Seeded');
    }
  } catch (err) {
    showToast(mapFirebaseError(err), 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Load Sample Vehicles';
    }
  }
}

async function initDashboard() {
  const { user, profile } = await requireAuth();
  currentUser = user;
  currentRole = profile.role === 'admin' ? 'admin' : 'customer';

  renderKPIs();
  renderRecentBookings();
  renderBookingStats();

  if (currentRole === 'admin') {
    document.getElementById('adminQuickBar')?.classList.remove('hidden');
    document.getElementById('recentRegistrationsCard')?.classList.remove('hidden');
    renderRecentCustomers();
    document.getElementById('seedVehiclesBtn')?.addEventListener('click', seedSampleVehicles);

    onSnapshot(
      query(collection(db, 'customers'), orderBy('createdAt', 'desc')),
      (snap) => {
        allCustomers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        renderKPIs();
        renderRecentCustomers();
      },
      (err) => showToast(mapFirebaseError(err), 'error')
    );

    onSnapshot(
      query(collection(db, 'bookings'), orderBy('createdAt', 'desc')),
      (snap) => {
        allBookings = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        renderKPIs();
        renderRecentBookings();
        renderBookingStats();
      },
      (err) => showToast(mapFirebaseError(err), 'error')
    );
  } else {
    document.getElementById('customerWelcomeBar')?.classList.remove('hidden');
    const titleEl = document.getElementById('recentPrimaryTitle');
    if (titleEl) titleEl.textContent = 'My Recent Bookings';

    onSnapshot(
      query(collection(db, 'bookings'), where('userId', '==', currentUser.uid)),
      (snap) => {
        allBookings = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
        renderKPIs();
        renderRecentBookings();
        renderBookingStats();
      },
      (err) => showToast(mapFirebaseError(err), 'error')
    );
  }

  onSnapshot(
    collection(db, 'vehicles'),
    (snap) => {
      allVehicles = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderKPIs();
    },
    (err) => showToast(mapFirebaseError(err), 'error')
  );
}

initDashboard();
