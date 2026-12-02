/**
 * Apex Luxury Motors — Vehicle Booking, Transactional Inventory & Receipt Controller
 */
import {
  collection,
  doc,
  addDoc,
  updateDoc,
  onSnapshot,
  query,
  orderBy,
  where,
  runTransaction,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {
  db,
  formatINR,
  formatDate,
  toDateInputValue,
  escapeHtml,
  generateId,
  getStatusBadgeClass,
  showToast,
  confirmDialog,
  exportToCSV
} from './firebase-config.js';
import { requireAuth, mapFirebaseError } from './auth.js';

let currentUser = null;
let currentProfile = null;
let currentRole = 'customer';
let bookings = [];
let vehicles = [];
let customers = [];
let currentPage = 1;
const PAGE_SIZE = 8;

/* ==========================================================================
   Form Selectors & Balance Calculation
   ========================================================================== */

function populateCustomerSelector() {
  const select = document.getElementById('bkgCustomerSelect');
  if (!select) return;

  if (currentRole === 'admin') {
    if (!customers.length) {
      select.innerHTML = '<option value="">No registered customers found</option>';
      return;
    }
    select.innerHTML =
      '<option value="">Select customer...</option>' +
      customers
        .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.fullName)} (${escapeHtml(c.customerId)})</option>`)
        .join('');
    select.disabled = false;
  } else {
    const selfRecord = customers[0];
    if (selfRecord) {
      select.innerHTML = `<option value="${escapeHtml(selfRecord.id)}">${escapeHtml(selfRecord.fullName)} (${escapeHtml(selfRecord.customerId)})</option>`;
      document.getElementById('customerProfilePrompt')?.classList.add('hidden');
    } else {
      select.innerHTML = `<option value="__self__">${escapeHtml(currentProfile.fullName || currentUser.email)} (Account Profile)</option>`;
      document.getElementById('customerProfilePrompt')?.classList.remove('hidden');
    }
    select.disabled = true;
  }
}

function populateVehicleSelector(preselectId = '') {
  const select = document.getElementById('bkgVehicleSelect');
  if (!select) return;

  const currentVal = preselectId || select.value;
  const available = vehicles.filter((v) => v.status === 'Available' && Number(v.stock) > 0);

  if (!available.length) {
    select.innerHTML = '<option value="">No vehicles currently in stock</option>';
    updatePricingFields();
    return;
  }

  select.innerHTML =
    '<option value="">Select a vehicle...</option>' +
    available
      .map(
        (v) =>
          `<option value="${escapeHtml(v.id)}">${escapeHtml(v.brand)} ${escapeHtml(v.model)} (${escapeHtml(String(v.year))}) — ${escapeHtml(formatINR(v.price))} [${v.stock} in stock]</option>`
      )
      .join('');

  if (currentVal && available.some((v) => v.id === currentVal)) {
    select.value = currentVal;
  }
  updatePricingFields();
}

function updatePricingFields() {
  const vehicleId = document.getElementById('bkgVehicleSelect')?.value;
  const vehicle = vehicles.find((v) => v.id === vehicleId);

  const priceHidden = document.getElementById('bkgVehiclePriceInput');
  const priceDisplay = document.getElementById('bkgVehiclePriceDisplay');
  const bookingAmtInput = document.getElementById('bkgAmountInput');
  const remainingDisplay = document.getElementById('bkgRemainingDisplay');

  const price = vehicle ? Number(vehicle.price) || 0 : 0;
  if (priceHidden) priceHidden.value = String(price);
  if (priceDisplay) priceDisplay.value = formatINR(price);

  const bookingAmt = Math.max(0, Number(bookingAmtInput?.value) || 0);
  const remaining = Math.max(0, price - bookingAmt);
  if (remainingDisplay) {
    remainingDisplay.value = bookingAmt > price ? 'Exceeds price' : formatINR(remaining);
  }
}

/* ==========================================================================
   Transactional Status Updates (Prevent Duplicate Stock Mutations)
   ========================================================================== */

async function updateBookingStatusTransaction(bookingDocId, targetStatus) {
  const booking = bookings.find((b) => b.id === bookingDocId);
  if (!booking) return;

  if (booking.status === targetStatus) {
    showToast(`Booking is already ${targetStatus}.`, 'info');
    return;
  }

  // Customers can only cancel their own Pending booking
  if (currentRole !== 'admin') {
    if (targetStatus !== 'Cancelled' || booking.status !== 'Pending') {
      showToast('Only showroom administrators can confirm or deliver bookings.', 'warning');
      return;
    }
    const ok = await confirmDialog({
      title: 'Cancel Booking',
      message: `Cancel your pending booking ${booking.bookingId}?`,
      confirmText: 'Yes, Cancel Booking',
      danger: true
    });
    if (!ok) return;

    try {
      await updateDoc(doc(db, 'bookings', bookingDocId), {
        status: 'Cancelled',
        updatedAt: serverTimestamp()
      });
      showToast('Booking cancelled.', 'success');
    } catch (err) {
      showToast(mapFirebaseError(err), 'error');
    }
    return;
  }

  const confirmed = await confirmDialog({
    title: `Mark Booking as ${targetStatus}`,
    message: `Update ${booking.bookingId} (${booking.vehicleLabel}) from "${booking.status}" to "${targetStatus}"? Inventory stock will be updated transactionally.`,
    confirmText: `Confirm ${targetStatus}`,
    danger: targetStatus === 'Cancelled'
  });
  if (!confirmed) return;

  try {
    await runTransaction(db, async (tx) => {
      const bookingRef = doc(db, 'bookings', bookingDocId);
      const bookingSnap = await tx.get(bookingRef);
      if (!bookingSnap.exists()) throw new Error('Booking no longer exists.');

      const bData = bookingSnap.data();
      const currentlyDeducted = Boolean(bData.stockDeducted);
      const vehicleRef = doc(db, 'vehicles', bData.vehicleDocId);
      const vehicleSnap = await tx.get(vehicleRef);

      let nextStockDeducted = currentlyDeducted;

      if (targetStatus === 'Confirmed' || targetStatus === 'Delivered') {
        if (!currentlyDeducted) {
          if (!vehicleSnap.exists()) throw new Error('Linked vehicle record not found.');
          const vData = vehicleSnap.data();
          const currentStock = Number(vData.stock) || 0;
          if (currentStock < 1) {
            throw new Error(`Insufficient stock for ${vData.brand} ${vData.model}.`);
          }
          const newStock = currentStock - 1;
          tx.update(vehicleRef, {
            stock: newStock,
            status: newStock === 0 ? 'Out of Stock' : 'Available',
            updatedAt: serverTimestamp()
          });
          nextStockDeducted = true;
        }
      } else if (targetStatus === 'Cancelled') {
        if (currentlyDeducted && vehicleSnap.exists()) {
          const vData = vehicleSnap.data();
          const currentStock = Number(vData.stock) || 0;
          const newStock = currentStock + 1;
          tx.update(vehicleRef, {
            stock: newStock,
            status: vData.status === 'Out of Stock' && newStock > 0 ? 'Available' : vData.status,
            updatedAt: serverTimestamp()
          });
          nextStockDeducted = false;
        }
      } else if (targetStatus === 'Pending') {
        if (currentlyDeducted && vehicleSnap.exists()) {
          const vData = vehicleSnap.data();
          const currentStock = Number(vData.stock) || 0;
          const newStock = currentStock + 1;
          tx.update(vehicleRef, {
            stock: newStock,
            status: vData.status === 'Out of Stock' && newStock > 0 ? 'Available' : vData.status,
            updatedAt: serverTimestamp()
          });
          nextStockDeducted = false;
        }
      }

      tx.update(bookingRef, {
        status: targetStatus,
        stockDeducted: nextStockDeducted,
        updatedAt: serverTimestamp()
      });
    });

    showToast(`Booking ${booking.bookingId} updated to ${targetStatus}.`, 'success');
  } catch (err) {
    showToast(err.message || mapFirebaseError(err), 'error');
  }
}

async function deleteBookingTransaction(bookingDocId) {
  const booking = bookings.find((b) => b.id === bookingDocId);
  if (!booking) return;

  const ok = await confirmDialog({
    title: 'Delete Booking Record',
    message: `Delete booking ${booking.bookingId}? If stock was deducted, 1 unit will be restored atomically.`,
    confirmText: 'Delete Booking',
    danger: true
  });
  if (!ok) return;

  try {
    await runTransaction(db, async (tx) => {
      const bookingRef = doc(db, 'bookings', bookingDocId);
      const bSnap = await tx.get(bookingRef);
      if (!bSnap.exists()) return;
      const bData = bSnap.data();

      if (bData.stockDeducted && bData.vehicleDocId) {
        const vehRef = doc(db, 'vehicles', bData.vehicleDocId);
        const vSnap = await tx.get(vehRef);
        if (vSnap.exists()) {
          const vData = vSnap.data();
          const newStock = (Number(vData.stock) || 0) + 1;
          tx.update(vehRef, {
            stock: newStock,
            status: vData.status === 'Out of Stock' ? 'Available' : vData.status,
            updatedAt: serverTimestamp()
          });
        }
      }

      tx.delete(bookingRef);
    });
    showToast('Booking deleted successfully.', 'success');
  } catch (err) {
    showToast(mapFirebaseError(err), 'error');
  }
}

/* ==========================================================================
   Table Rendering, Receipt Printing & CSV Export
   ========================================================================== */

function getFilteredBookings() {
  const search = (document.getElementById('bookingSearchInput')?.value || '').trim().toLowerCase();
  const status = document.getElementById('bookingStatusFilter')?.value || '';
  const sort = document.getElementById('bookingSortSelect')?.value || 'newest';

  let list = bookings.filter((b) => {
    const matchSearch =
      !search ||
      [b.bookingId, b.customerName, b.customerId, b.vehicleLabel, b.paymentMethod]
        .filter(Boolean)
        .some((f) => f.toLowerCase().includes(search));
    const matchStatus = !status || b.status === status;
    return matchSearch && matchStatus;
  });

  if (sort === 'amount-desc') {
    list = [...list].sort((a, b) => Number(b.vehiclePrice) - Number(a.vehiclePrice));
  } else if (sort === 'delivery-asc') {
    list = [...list].sort((a, b) => String(a.expectedDeliveryDate).localeCompare(String(b.expectedDeliveryDate)));
  }

  return list;
}

function renderBookingsTable() {
  const tbody = document.getElementById('bookingsTableBody');
  const countBadge = document.getElementById('bookingCountBadge');
  const pagEl = document.getElementById('bookingsPagination');
  if (!tbody) return;

  const filtered = getFilteredBookings();
  if (countBadge) countBadge.textContent = String(filtered.length);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  if (currentPage > totalPages) currentPage = totalPages;

  const start = (currentPage - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(start, start + PAGE_SIZE);

  if (!pageItems.length) {
    tbody.innerHTML = `<tr><td colspan="8"><div class="empty-state"><p>No bookings found. Click "+ Book a Vehicle" to create a reservation.</p></div></td></tr>`;
    if (pagEl) pagEl.innerHTML = '';
    return;
  }

  tbody.innerHTML = pageItems
    .map((b) => {
      const adminStatusSelect =
        currentRole === 'admin'
          ? `<select class="form-control" style="padding:0.32rem 0.5rem;font-size:0.78rem;width:auto;" data-status-select="${escapeHtml(b.id)}" aria-label="Update booking status">
              ${['Pending', 'Confirmed', 'Delivered', 'Cancelled']
                .map((s) => `<option value="${s}" ${b.status === s ? 'selected' : ''}>${s}</option>`)
                .join('')}
            </select>`
          : '';

      const customerCancelBtn =
        currentRole !== 'admin' && b.status === 'Pending'
          ? `<button type="button" class="btn btn-danger btn-sm" data-cancel-own="${escapeHtml(b.id)}">Cancel</button>`
          : '';

      const adminDeleteBtn =
        currentRole === 'admin'
          ? `<button type="button" class="btn btn-danger btn-sm" data-delete-booking="${escapeHtml(b.id)}">Delete</button>`
          : '';

      return `
      <tr>
        <td>
          <span class="mono" style="font-weight:600;">${escapeHtml(b.bookingId)}</span>
          <div class="text-muted" style="font-size:0.74rem;">${b.stockDeducted ? 'Stock Locked' : 'No Stock Lock'}</div>
        </td>
        <td>
          <strong>${escapeHtml(b.customerName)}</strong>
          <div class="text-muted mono" style="font-size:0.75rem;">${escapeHtml(b.customerId || 'Account')}</div>
        </td>
        <td>${escapeHtml(b.vehicleLabel)}</td>
        <td>
          <div>Booked: ${escapeHtml(formatDate(b.bookingDate))}</div>
          <div class="text-muted" style="font-size:0.76rem;">Delivery: ${escapeHtml(formatDate(b.expectedDeliveryDate))}</div>
        </td>
        <td class="mono">
          <div>${escapeHtml(formatINR(b.vehiclePrice))}</div>
          <div class="text-muted" style="font-size:0.75rem;">Paid: ${escapeHtml(formatINR(b.bookingAmount))} &bull; Bal: ${escapeHtml(formatINR(b.remainingAmount))}</div>
        </td>
        <td>${escapeHtml(b.paymentMethod)}</td>
        <td><span class="badge ${getStatusBadgeClass(b.status)}">${escapeHtml(b.status)}</span></td>
        <td>
          <div class="table-actions" style="flex-wrap:wrap;">
            <button type="button" class="btn btn-secondary btn-sm" data-receipt-id="${escapeHtml(b.id)}">Receipt</button>
            ${adminStatusSelect}
            ${customerCancelBtn}
            ${adminDeleteBtn}
          </div>
        </td>
      </tr>
    `;
    })
    .join('');

  if (pagEl) {
    pagEl.innerHTML = `
      <span>Showing ${start + 1}&ndash;${Math.min(start + PAGE_SIZE, filtered.length)} of ${filtered.length}</span>
      <div class="pagination-controls">
        <button type="button" class="btn btn-secondary btn-sm" ${currentPage <= 1 ? 'disabled' : ''} id="bkgPrevPage">Previous</button>
        <span style="padding:0 0.5rem;">Page ${currentPage} of ${totalPages}</span>
        <button type="button" class="btn btn-secondary btn-sm" ${currentPage >= totalPages ? 'disabled' : ''} id="bkgNextPage">Next</button>
      </div>
    `;
    document.getElementById('bkgPrevPage')?.addEventListener('click', () => {
      if (currentPage > 1) {
        currentPage--;
        renderBookingsTable();
      }
    });
    document.getElementById('bkgNextPage')?.addEventListener('click', () => {
      if (currentPage < totalPages) {
        currentPage++;
        renderBookingsTable();
      }
    });
  }

  tbody.querySelectorAll('[data-receipt-id]').forEach((btn) => {
    btn.addEventListener('click', () => openReceiptModal(btn.dataset.receiptId));
  });

  tbody.querySelectorAll('[data-status-select]').forEach((sel) => {
    sel.addEventListener('change', async (e) => {
      const docId = sel.dataset.statusSelect;
      const prev = bookings.find((b) => b.id === docId)?.status;
      await updateBookingStatusTransaction(docId, e.target.value);
      // Restore selector if user cancelled confirm dialog
      const latest = bookings.find((b) => b.id === docId)?.status;
      if (latest && sel.value !== latest) sel.value = prev;
    });
  });

  tbody.querySelectorAll('[data-cancel-own]').forEach((btn) => {
    btn.addEventListener('click', () => updateBookingStatusTransaction(btn.dataset.cancelOwn, 'Cancelled'));
  });

  tbody.querySelectorAll('[data-delete-booking]').forEach((btn) => {
    btn.addEventListener('click', () => deleteBookingTransaction(btn.dataset.deleteBooking));
  });
}

function openReceiptModal(bookingDocId) {
  const b = bookings.find((item) => item.id === bookingDocId);
  if (!b) return;

  const printArea = document.getElementById('receiptPrintArea');
  printArea.innerHTML = `
    <div class="receipt-sheet">
      <div class="receipt-header">
        <div>
          <div style="font-family:var(--font-display);font-size:1.35rem;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;">Apex Luxury Motors</div>
          <div class="text-muted" style="font-size:0.82rem;">Official Automobile Showroom Booking Receipt</div>
        </div>
        <div style="text-align:right;">
          <div class="mono" style="font-weight:700;font-size:1rem;">${escapeHtml(b.bookingId)}</div>
          <span class="badge ${getStatusBadgeClass(b.status)}">${escapeHtml(b.status)}</span>
        </div>
      </div>

      <div class="receipt-grid">
        <div>
          <div class="receipt-item-label">Customer Name</div>
          <div class="receipt-item-val">${escapeHtml(b.customerName)}</div>
        </div>
        <div>
          <div class="receipt-item-label">Customer ID</div>
          <div class="receipt-item-val mono">${escapeHtml(b.customerId || 'Registered Account')}</div>
        </div>
        <div>
          <div class="receipt-item-label">Booked Vehicle</div>
          <div class="receipt-item-val">${escapeHtml(b.vehicleLabel)}</div>
        </div>
        <div>
          <div class="receipt-item-label">Vehicle ID</div>
          <div class="receipt-item-val mono">${escapeHtml(b.vehicleId || '—')}</div>
        </div>
        <div>
          <div class="receipt-item-label">Booking Date</div>
          <div class="receipt-item-val">${escapeHtml(formatDate(b.bookingDate))}</div>
        </div>
        <div>
          <div class="receipt-item-label">Expected Delivery Date</div>
          <div class="receipt-item-val">${escapeHtml(formatDate(b.expectedDeliveryDate))}</div>
        </div>
        <div>
          <div class="receipt-item-label">Payment Method</div>
          <div class="receipt-item-val">${escapeHtml(b.paymentMethod)}</div>
        </div>
        <div>
          <div class="receipt-item-label">Inventory Allocation</div>
          <div class="receipt-item-val">${b.stockDeducted ? 'Unit Reserved in Fleet' : 'Pending Allocation'}</div>
        </div>
      </div>

      <div class="receipt-summary">
        <div class="receipt-summary-row">
          <span>Ex-Showroom Vehicle Price</span>
          <span class="mono">${escapeHtml(formatINR(b.vehiclePrice))}</span>
        </div>
        <div class="receipt-summary-row">
          <span>Booking Amount Paid</span>
          <span class="mono" style="color:var(--success);font-weight:600;">- ${escapeHtml(formatINR(b.bookingAmount))}</span>
        </div>
        <div class="receipt-summary-row total">
          <span>Remaining Balance Due on Delivery</span>
          <span class="mono">${escapeHtml(formatINR(b.remainingAmount))}</span>
        </div>
      </div>

      <p class="text-muted" style="font-size:0.76rem;margin-top:1.15rem;">
        This is an electronically generated showroom booking receipt from Apex Luxury Motors. Terms and statutory taxes apply as per final invoice at delivery.
      </p>
    </div>
  `;

  document.getElementById('receiptModal')?.classList.add('open');
}

function openNewBookingModal(preselectVehicleId = '') {
  const modal = document.getElementById('bookingModal');
  const form = document.getElementById('bookingForm');
  form?.reset();

  document.getElementById('bkgIdInput').value = generateId('BKG');

  const today = toDateInputValue(new Date());
  const nextWeek = toDateInputValue(new Date(Date.now() + 7 * 86400000));
  const bDate = document.getElementById('bkgDateInput');
  const dDate = document.getElementById('bkgDeliveryDateInput');
  bDate.value = today;
  dDate.min = today;
  dDate.value = nextWeek;

  // Hide status selector for customer role (always Pending)
  const statusGroup = document.getElementById('bkgStatusGroup');
  const statusSelect = document.getElementById('bkgStatusInput');
  if (currentRole !== 'admin') {
    statusGroup?.classList.add('hidden');
    if (statusSelect) statusSelect.value = 'Pending';
  } else {
    statusGroup?.classList.remove('hidden');
  }

  populateCustomerSelector();
  populateVehicleSelector(preselectVehicleId);
  modal?.classList.add('open');
}

async function initBookingsPage() {
  const { user, profile } = await requireAuth();
  currentUser = user;
  currentProfile = profile;
  currentRole = profile.role === 'admin' ? 'admin' : 'customer';

  if (currentRole !== 'admin') {
    const titleEl = document.getElementById('bookingsPageTitle');
    if (titleEl) titleEl.textContent = 'My Vehicle Bookings';
  }

  const params = new URLSearchParams(window.location.search);
  const preselectVehicleId = params.get('vehicleId') || '';

  document.getElementById('openNewBookingBtn')?.addEventListener('click', () => openNewBookingModal(''));

  document.querySelectorAll('[data-close-booking-modal]').forEach((btn) => {
    btn.addEventListener('click', () => document.getElementById('bookingModal')?.classList.remove('open'));
  });
  document.querySelectorAll('[data-close-receipt-modal]').forEach((btn) => {
    btn.addEventListener('click', () => document.getElementById('receiptModal')?.classList.remove('open'));
  });
  document.getElementById('printReceiptBtn')?.addEventListener('click', () => window.print());

  document.getElementById('bkgVehicleSelect')?.addEventListener('change', updatePricingFields);
  document.getElementById('bkgAmountInput')?.addEventListener('input', updatePricingFields);

  ['bookingSearchInput', 'bookingStatusFilter', 'bookingSortSelect'].forEach((id) => {
    const el = document.getElementById(id);
    el?.addEventListener('input', () => {
      currentPage = 1;
      renderBookingsTable();
    });
    el?.addEventListener('change', () => {
      currentPage = 1;
      renderBookingsTable();
    });
  });

  document.getElementById('exportBookingsCsvBtn')?.addEventListener('click', () => {
    const filtered = getFilteredBookings();
    if (!filtered.length) {
      showToast('No bookings to export.', 'warning');
      return;
    }
    exportToCSV(
      'apex-bookings.csv',
      ['Booking ID', 'Customer Name', 'Customer ID', 'Vehicle', 'Booking Date', 'Expected Delivery', 'Vehicle Price', 'Booking Amount', 'Remaining Balance', 'Payment Method', 'Status'],
      filtered.map((b) => [
        b.bookingId,
        b.customerName,
        b.customerId || '',
        b.vehicleLabel,
        b.bookingDate,
        b.expectedDeliveryDate,
        b.vehiclePrice,
        b.bookingAmount,
        b.remainingAmount,
        b.paymentMethod,
        b.status
      ])
    );
    showToast('Bookings exported to CSV.', 'success');
  });

  document.getElementById('bookingForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();

    const bookingId = document.getElementById('bkgIdInput').value.trim();
    const customerSelectVal = document.getElementById('bkgCustomerSelect').value;
    const vehicleDocId = document.getElementById('bkgVehicleSelect').value;
    const bookingDate = document.getElementById('bkgDateInput').value;
    const expectedDeliveryDate = document.getElementById('bkgDeliveryDateInput').value;
    const bookingAmount = Number(document.getElementById('bkgAmountInput').value);
    const paymentMethod = document.getElementById('bkgPaymentMethodInput').value;
    const desiredStatus = currentRole === 'admin' ? document.getElementById('bkgStatusInput').value : 'Pending';

    if (!vehicleDocId) {
      showToast('Please select a vehicle.', 'warning');
      return;
    }
    const vehicle = vehicles.find((v) => v.id === vehicleDocId);
    if (!vehicle) {
      showToast('Selected vehicle not found.', 'error');
      return;
    }

    const vehiclePrice = Number(vehicle.price) || 0;
    if (!Number.isFinite(bookingAmount) || bookingAmount <= 0 || bookingAmount > vehiclePrice) {
      showToast('Booking amount must be greater than ₹0 and cannot exceed the vehicle price.', 'warning');
      return;
    }
    if (!bookingDate || !expectedDeliveryDate || expectedDeliveryDate < bookingDate) {
      showToast('Expected delivery date must be on or after the booking date.', 'warning');
      return;
    }

    let selectedCustomer = customers.find((c) => c.id === customerSelectVal);
    if (currentRole === 'admin' && !selectedCustomer) {
      showToast('Please select a registered customer.', 'warning');
      return;
    }

    const customerName = selectedCustomer?.fullName || currentProfile.fullName || currentUser.email;
    const customerId = selectedCustomer?.customerId || 'SELF-USER';
    const customerDocId = selectedCustomer?.id || null;
    const bookingOwnerUid = selectedCustomer?.userId || currentUser.uid;
    const remainingAmount = Math.max(0, vehiclePrice - bookingAmount);

    const btn = document.getElementById('saveBookingBtn');
    btn.disabled = true;
    btn.textContent = 'Processing...';

    try {
      const baseBooking = {
        bookingId,
        userId: bookingOwnerUid,
        customerDocId,
        customerId,
        customerName,
        vehicleDocId,
        vehicleId: vehicle.vehicleId,
        vehicleLabel: `${vehicle.brand} ${vehicle.model} (${vehicle.year})`,
        bookingDate,
        expectedDeliveryDate,
        vehiclePrice,
        bookingAmount,
        remainingAmount,
        paymentMethod,
        status: desiredStatus,
        stockDeducted: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      };

      if (desiredStatus === 'Confirmed') {
        await runTransaction(db, async (tx) => {
          const vRef = doc(db, 'vehicles', vehicleDocId);
          const vSnap = await tx.get(vRef);
          if (!vSnap.exists()) throw new Error('Vehicle no longer exists.');
          const vData = vSnap.data();
          const stock = Number(vData.stock) || 0;
          if (stock < 1) throw new Error('Selected vehicle is out of stock.');
          const newStock = stock - 1;
          tx.update(vRef, {
            stock: newStock,
            status: newStock === 0 ? 'Out of Stock' : 'Available',
            updatedAt: serverTimestamp()
          });
          const newBkgRef = doc(collection(db, 'bookings'));
          tx.set(newBkgRef, { ...baseBooking, stockDeducted: true });
        });
      } else {
        await addDoc(collection(db, 'bookings'), baseBooking);
      }

      showToast(`Booking ${bookingId} created successfully!`, 'success');
      document.getElementById('bookingModal')?.classList.remove('open');
    } catch (err) {
      showToast(err.message || mapFirebaseError(err), 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Submit Booking';
    }
  });

  // Real-time listeners
  let openedFromParam = false;
  onSnapshot(
    collection(db, 'vehicles'),
    (snap) => {
      vehicles = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      populateVehicleSelector(preselectVehicleId);
      if (preselectVehicleId && !openedFromParam && vehicles.length) {
        openedFromParam = true;
        openNewBookingModal(preselectVehicleId);
      }
    },
    (err) => showToast(mapFirebaseError(err), 'error')
  );

  if (currentRole === 'admin') {
    onSnapshot(
      query(collection(db, 'customers'), orderBy('createdAt', 'desc')),
      (snap) => {
        customers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        populateCustomerSelector();
      }
    );

    onSnapshot(
      query(collection(db, 'bookings'), orderBy('createdAt', 'desc')),
      (snap) => {
        bookings = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        renderBookingsTable();
      },
      (err) => showToast(mapFirebaseError(err), 'error')
    );
  } else {
    onSnapshot(
      query(collection(db, 'customers'), where('userId', '==', currentUser.uid)),
      (snap) => {
        customers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        populateCustomerSelector();
      }
    );

    onSnapshot(
      query(collection(db, 'bookings'), where('userId', '==', currentUser.uid)),
      (snap) => {
        bookings = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
        renderBookingsTable();
      },
      (err) => showToast(mapFirebaseError(err), 'error')
    );
  }
}

initBookingsPage();
