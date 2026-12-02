/**
 * Apex Luxury Motors — Customer Registration & Management Controller
 */
import {
  collection,
  doc,
  addDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  where,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {
  db,
  generateId,
  formatDate,
  escapeHtml,
  showToast,
  confirmDialog,
  exportToCSV
} from './firebase-config.js';
import { requireAuth, mapFirebaseError } from './auth.js';

let currentUser = null;
let currentRole = 'customer';
let customers = [];
let vehicles = [];
let editingCustomerDocId = null;
let selfCustomerDocId = null;
let currentPage = 1;
const PAGE_SIZE = 8;

function validateCustomerPayload(data) {
  if (!data.fullName || data.fullName.length < 2) {
    return 'Full name must be at least 2 characters.';
  }
  if (!data.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
    return 'Please enter a valid email address.';
  }
  if (!/^\d{10}$/.test(data.mobile)) {
    return 'Mobile number must be exactly 10 digits.';
  }
  if (!data.address || data.address.length < 5) {
    return 'Please enter a complete residential address.';
  }
  if (!data.city || data.city.length < 2) {
    return 'Please enter a valid city name.';
  }
  if (!/^\d{6}$/.test(data.pinCode)) {
    return 'PIN code must be exactly 6 digits.';
  }
  return null;
}

function populatePreferredVehicleSelects() {
  const optionsHtml =
    '<option value="">Select preferred vehicle (optional)</option>' +
    vehicles
      .map((v) => {
        const label = `${v.brand} ${v.model} (${v.year})`;
        return `<option value="${escapeHtml(label)}">${escapeHtml(label)}</option>`;
      })
      .join('');

  ['selfPrefVehicle', 'custPrefVehicleInput'].forEach((id) => {
    const select = document.getElementById(id);
    if (!select) return;
    const prev = select.value;
    select.innerHTML = optionsHtml;
    if (prev) select.value = prev;
  });
}

/* ==========================================================================
   Customer Self-Registration Mode
   ========================================================================== */

function bindSelfRegistration(user, profile) {
  const section = document.getElementById('customerSelfSection');
  section?.classList.remove('hidden');

  const idInput = document.getElementById('selfCustId');
  const regDateInput = document.getElementById('selfRegDate');
  const badge = document.getElementById('selfCustomerIdBadge');
  const form = document.getElementById('selfCustomerForm');

  idInput.value = generateId('CUS');
  regDateInput.value = formatDate(new Date());
  document.getElementById('selfFullName').value = profile.fullName || '';
  document.getElementById('selfEmail').value = user.email || '';

  onSnapshot(
    query(collection(db, 'customers'), where('userId', '==', user.uid)),
    (snap) => {
      if (!snap.empty) {
        const docSnap = snap.docs[0];
        selfCustomerDocId = docSnap.id;
        const c = docSnap.data();
        idInput.value = c.customerId;
        regDateInput.value = formatDate(c.registrationDate || c.createdAt);
        badge.textContent = c.customerId;
        document.getElementById('selfFullName').value = c.fullName || '';
        document.getElementById('selfEmail').value = c.email || '';
        document.getElementById('selfMobile').value = c.mobile || '';
        document.getElementById('selfCity').value = c.city || '';
        document.getElementById('selfAddress').value = c.address || '';
        document.getElementById('selfPin').value = c.pinCode || '';
        document.getElementById('selfPrefVehicle').value = c.preferredVehicle || '';
        document.getElementById('selfPayPref').value = c.paymentPreference || 'Full Payment';
      }
    },
    (err) => showToast(mapFirebaseError(err), 'error')
  );

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      customerId: idInput.value.trim(),
      userId: user.uid,
      fullName: document.getElementById('selfFullName').value.trim(),
      email: document.getElementById('selfEmail').value.trim(),
      mobile: document.getElementById('selfMobile').value.trim(),
      city: document.getElementById('selfCity').value.trim(),
      address: document.getElementById('selfAddress').value.trim(),
      pinCode: document.getElementById('selfPin').value.trim(),
      preferredVehicle: document.getElementById('selfPrefVehicle').value,
      paymentPreference: document.getElementById('selfPayPref').value
    };

    const errMsg = validateCustomerPayload(payload);
    if (errMsg) {
      showToast(errMsg, 'warning', 'Validation');
      return;
    }

    const btn = document.getElementById('saveSelfCustomerBtn');
    btn.disabled = true;
    btn.textContent = 'Saving...';

    try {
      if (selfCustomerDocId) {
        await updateDoc(doc(db, 'customers', selfCustomerDocId), {
          ...payload,
          updatedAt: serverTimestamp()
        });
        showToast('Your customer registration details have been updated.', 'success');
      } else {
        await addDoc(collection(db, 'customers'), {
          ...payload,
          registrationDate: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        showToast('Customer registration completed successfully!', 'success');
      }
    } catch (err) {
      showToast(mapFirebaseError(err), 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save Registration';
    }
  });
}

/* ==========================================================================
   Administrator Customer Directory Mode
   ========================================================================== */

function getFilteredCustomers() {
  const search = (document.getElementById('custSearchInput')?.value || '').trim().toLowerCase();
  const payFilter = document.getElementById('custPaymentFilter')?.value || '';
  const sort = document.getElementById('custSortSelect')?.value || 'newest';

  let list = customers.filter((c) => {
    const matchSearch =
      !search ||
      [c.customerId, c.fullName, c.email, c.mobile, c.city, c.preferredVehicle]
        .filter(Boolean)
        .some((f) => f.toLowerCase().includes(search));
    const matchPay = !payFilter || c.paymentPreference === payFilter;
    return matchSearch && matchPay;
  });

  if (sort === 'name-asc') {
    list = [...list].sort((a, b) => (a.fullName || '').localeCompare(b.fullName || ''));
  } else if (sort === 'city-asc') {
    list = [...list].sort((a, b) => (a.city || '').localeCompare(b.city || ''));
  }

  return list;
}

function renderCustomersTable() {
  const tbody = document.getElementById('customersTableBody');
  const countBadge = document.getElementById('customerCountBadge');
  const paginationEl = document.getElementById('customersPagination');
  if (!tbody) return;

  const filtered = getFilteredCustomers();
  if (countBadge) countBadge.textContent = String(filtered.length);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  if (currentPage > totalPages) currentPage = totalPages;

  const start = (currentPage - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(start, start + PAGE_SIZE);

  if (!pageItems.length) {
    tbody.innerHTML = `<tr><td colspan="8"><div class="empty-state"><p>No matching customer records found.</p></div></td></tr>`;
    if (paginationEl) paginationEl.innerHTML = '';
    return;
  }

  tbody.innerHTML = pageItems
    .map(
      (c) => `
      <tr>
        <td class="mono" style="font-weight:600;">${escapeHtml(c.customerId)}</td>
        <td>
          <strong>${escapeHtml(c.fullName)}</strong>
          <div class="text-muted" style="font-size:0.76rem;">${escapeHtml(c.email)}</div>
        </td>
        <td class="mono">${escapeHtml(c.mobile)}</td>
        <td>
          ${escapeHtml(c.city)}
          <div class="text-muted mono" style="font-size:0.75rem;">PIN: ${escapeHtml(c.pinCode)}</div>
        </td>
        <td>${escapeHtml(c.preferredVehicle || '—')}</td>
        <td><span class="badge badge-neutral">${escapeHtml(c.paymentPreference)}</span></td>
        <td>${escapeHtml(formatDate(c.registrationDate || c.createdAt))}</td>
        <td>
          <div class="table-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-view-customer="${escapeHtml(c.id)}">View</button>
            <button type="button" class="btn btn-secondary btn-sm" data-edit-customer="${escapeHtml(c.id)}">Edit</button>
            <button type="button" class="btn btn-danger btn-sm" data-delete-customer="${escapeHtml(c.id)}">Delete</button>
          </div>
        </td>
      </tr>
    `
    )
    .join('');

  if (paginationEl) {
    paginationEl.innerHTML = `
      <span>Showing ${start + 1}&ndash;${Math.min(start + PAGE_SIZE, filtered.length)} of ${filtered.length}</span>
      <div class="pagination-controls">
        <button type="button" class="btn btn-secondary btn-sm" ${currentPage <= 1 ? 'disabled' : ''} id="custPrevPage">Previous</button>
        <span style="padding:0 0.5rem;">Page ${currentPage} of ${totalPages}</span>
        <button type="button" class="btn btn-secondary btn-sm" ${currentPage >= totalPages ? 'disabled' : ''} id="custNextPage">Next</button>
      </div>
    `;

    document.getElementById('custPrevPage')?.addEventListener('click', () => {
      if (currentPage > 1) {
        currentPage--;
        renderCustomersTable();
      }
    });
    document.getElementById('custNextPage')?.addEventListener('click', () => {
      if (currentPage < totalPages) {
        currentPage++;
        renderCustomersTable();
      }
    });
  }

  tbody.querySelectorAll('[data-view-customer]').forEach((btn) => {
    btn.addEventListener('click', () => openViewCustomerModal(btn.dataset.viewCustomer));
  });
  tbody.querySelectorAll('[data-edit-customer]').forEach((btn) => {
    btn.addEventListener('click', () => openCustomerModal(btn.dataset.editCustomer));
  });
  tbody.querySelectorAll('[data-delete-customer]').forEach((btn) => {
    btn.addEventListener('click', () => deleteCustomerRecord(btn.dataset.deleteCustomer));
  });
}

function openCustomerModal(docId = null) {
  const modal = document.getElementById('customerModal');
  const titleEl = document.getElementById('customerModalTitle');
  const form = document.getElementById('adminCustomerForm');
  form?.reset();

  editingCustomerDocId = docId;

  if (docId) {
    const c = customers.find((item) => item.id === docId);
    if (!c) return;
    titleEl.textContent = `Edit Customer (${c.customerId})`;
    document.getElementById('custIdInput').value = c.customerId || '';
    document.getElementById('custRegDateInput').value = formatDate(c.registrationDate || c.createdAt);
    document.getElementById('custNameInput').value = c.fullName || '';
    document.getElementById('custEmailInput').value = c.email || '';
    document.getElementById('custMobileInput').value = c.mobile || '';
    document.getElementById('custCityInput').value = c.city || '';
    document.getElementById('custAddressInput').value = c.address || '';
    document.getElementById('custPinInput').value = c.pinCode || '';
    document.getElementById('custPrefVehicleInput').value = c.preferredVehicle || '';
    document.getElementById('custPayPrefInput').value = c.paymentPreference || 'Full Payment';
  } else {
    titleEl.textContent = 'Register New Customer';
    document.getElementById('custIdInput').value = generateId('CUS');
    document.getElementById('custRegDateInput').value = formatDate(new Date());
  }

  modal?.classList.add('open');
}

function openViewCustomerModal(docId) {
  const c = customers.find((item) => item.id === docId);
  if (!c) return;
  const body = document.getElementById('viewCustomerBody');
  body.innerHTML = `
    <div class="receipt-grid">
      <div><div class="receipt-item-label">Customer ID</div><div class="receipt-item-val mono">${escapeHtml(c.customerId)}</div></div>
      <div><div class="receipt-item-label">Registration Date</div><div class="receipt-item-val">${escapeHtml(formatDate(c.registrationDate || c.createdAt))}</div></div>
      <div><div class="receipt-item-label">Full Name</div><div class="receipt-item-val">${escapeHtml(c.fullName)}</div></div>
      <div><div class="receipt-item-label">Email Address</div><div class="receipt-item-val">${escapeHtml(c.email)}</div></div>
      <div><div class="receipt-item-label">Mobile Number</div><div class="receipt-item-val mono">${escapeHtml(c.mobile)}</div></div>
      <div><div class="receipt-item-label">City &amp; PIN</div><div class="receipt-item-val">${escapeHtml(c.city)} &mdash; ${escapeHtml(c.pinCode)}</div></div>
      <div style="grid-column:1/-1;"><div class="receipt-item-label">Residential Address</div><div class="receipt-item-val">${escapeHtml(c.address)}</div></div>
      <div><div class="receipt-item-label">Preferred Vehicle</div><div class="receipt-item-val">${escapeHtml(c.preferredVehicle || 'Not specified')}</div></div>
      <div><div class="receipt-item-label">Payment Preference</div><div class="receipt-item-val">${escapeHtml(c.paymentPreference)}</div></div>
    </div>
  `;
  document.getElementById('viewCustomerModal')?.classList.add('open');
}

async function deleteCustomerRecord(docId) {
  const c = customers.find((item) => item.id === docId);
  if (!c) return;

  const confirmed = await confirmDialog({
    title: 'Delete Customer Record',
    message: `Are you sure you want to delete ${c.fullName} (${c.customerId})? This action cannot be undone.`,
    confirmText: 'Delete Customer',
    danger: true
  });
  if (!confirmed) return;

  try {
    await deleteDoc(doc(db, 'customers', docId));
    showToast('Customer record deleted.', 'success');
  } catch (err) {
    showToast(mapFirebaseError(err), 'error');
  }
}

function bindAdminCustomers() {
  document.getElementById('adminCustomersSection')?.classList.remove('hidden');
  document.getElementById('openAddCustomerBtn')?.classList.remove('hidden');

  const titleEl = document.getElementById('customersPageTitle');
  if (titleEl) titleEl.textContent = 'Customer Management';

  document.getElementById('openAddCustomerBtn')?.addEventListener('click', () => openCustomerModal(null));

  document.querySelectorAll('[data-close-customer-modal]').forEach((btn) => {
    btn.addEventListener('click', () => document.getElementById('customerModal')?.classList.remove('open'));
  });
  document.querySelectorAll('[data-close-view-customer]').forEach((btn) => {
    btn.addEventListener('click', () => document.getElementById('viewCustomerModal')?.classList.remove('open'));
  });

  ['custSearchInput', 'custPaymentFilter', 'custSortSelect'].forEach((id) => {
    const el = document.getElementById(id);
    el?.addEventListener('input', () => {
      currentPage = 1;
      renderCustomersTable();
    });
    el?.addEventListener('change', () => {
      currentPage = 1;
      renderCustomersTable();
    });
  });

  document.getElementById('exportCustomersCsvBtn')?.addEventListener('click', () => {
    const filtered = getFilteredCustomers();
    if (!filtered.length) {
      showToast('No customer records to export.', 'warning');
      return;
    }
    exportToCSV(
      'apex-customers.csv',
      ['Customer ID', 'Full Name', 'Email', 'Mobile', 'Address', 'City', 'PIN Code', 'Preferred Vehicle', 'Payment Preference', 'Registration Date'],
      filtered.map((c) => [
        c.customerId,
        c.fullName,
        c.email,
        c.mobile,
        c.address,
        c.city,
        c.pinCode,
        c.preferredVehicle || '',
        c.paymentPreference,
        formatDate(c.registrationDate || c.createdAt)
      ])
    );
    showToast('Customers exported to CSV.', 'success');
  });

  document.getElementById('adminCustomerForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      customerId: document.getElementById('custIdInput').value.trim(),
      fullName: document.getElementById('custNameInput').value.trim(),
      email: document.getElementById('custEmailInput').value.trim(),
      mobile: document.getElementById('custMobileInput').value.trim(),
      city: document.getElementById('custCityInput').value.trim(),
      address: document.getElementById('custAddressInput').value.trim(),
      pinCode: document.getElementById('custPinInput').value.trim(),
      preferredVehicle: document.getElementById('custPrefVehicleInput').value,
      paymentPreference: document.getElementById('custPayPrefInput').value
    };

    const errMsg = validateCustomerPayload(payload);
    if (errMsg) {
      showToast(errMsg, 'warning', 'Validation');
      return;
    }

    const btn = document.getElementById('saveAdminCustomerBtn');
    btn.disabled = true;
    btn.textContent = 'Saving...';

    try {
      if (editingCustomerDocId) {
        await updateDoc(doc(db, 'customers', editingCustomerDocId), {
          ...payload,
          updatedAt: serverTimestamp()
        });
        showToast('Customer record updated.', 'success');
      } else {
        await addDoc(collection(db, 'customers'), {
          ...payload,
          userId: null,
          createdBy: currentUser.uid,
          registrationDate: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        showToast('New customer registered successfully.', 'success');
      }
      document.getElementById('customerModal')?.classList.remove('open');
    } catch (err) {
      showToast(mapFirebaseError(err), 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save Customer';
    }
  });

  onSnapshot(
    query(collection(db, 'customers'), orderBy('createdAt', 'desc')),
    (snap) => {
      customers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderCustomersTable();
    },
    (err) => showToast(mapFirebaseError(err), 'error')
  );
}

async function initCustomersPage() {
  const { user, profile } = await requireAuth();
  currentUser = user;
  currentRole = profile.role === 'admin' ? 'admin' : 'customer';

  onSnapshot(collection(db, 'vehicles'), (snap) => {
    vehicles = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    populatePreferredVehicleSelects();
  });

  if (currentRole === 'admin') {
    bindAdminCustomers();
  } else {
    const titleEl = document.getElementById('customersPageTitle');
    if (titleEl) titleEl.textContent = 'My Customer Registration';
    bindSelfRegistration(user, profile);
  }
}

initCustomersPage();
