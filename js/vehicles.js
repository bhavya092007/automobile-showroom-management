/**
 * Apex Luxury Motors — Vehicle Inventory & Public Catalogue Controller
 * Serves both `index.html` (Public Showroom) and `vehicles.html` (Admin/Customer Portal).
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
  writeBatch,
  getDocs,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {
  db,
  isFirebaseConfigured,
  SAMPLE_VEHICLES,
  DEFAULT_VEHICLE_IMAGE,
  formatINR,
  escapeHtml,
  sanitizeImageUrl,
  generateId,
  getStatusBadgeClass,
  showToast,
  confirmDialog,
  exportToCSV
} from './firebase-config.js';
import { requireAuth, initPublicNav, mapFirebaseError } from './auth.js';

let vehicles = [];
let currentRole = 'customer';
let editingVehicleDocId = null;
let adminViewMode = 'table'; // 'table' | 'grid'
let currentPage = 1;
const PAGE_SIZE = 9;

/* ==========================================================================
   Shared Filtering & Quick-View Specs Modal
   ========================================================================== */

function populateBrandFilter(selectId, sourceList) {
  const select = document.getElementById(selectId);
  if (!select) return;
  const current = select.value;
  const brands = [...new Set(sourceList.map((v) => v.brand).filter(Boolean))].sort();
  select.innerHTML =
    '<option value="">All Brands</option>' +
    brands.map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join('');
  if (current && brands.includes(current)) select.value = current;
}

function filterAndSortVehicles(sourceList, { searchId, brandId, priceId, statusId, sortId }) {
  const search = (document.getElementById(searchId)?.value || '').trim().toLowerCase();
  const brand = document.getElementById(brandId)?.value || '';
  const priceRange = document.getElementById(priceId)?.value || '';
  const status = statusId ? document.getElementById(statusId)?.value || '' : '';
  const sort = document.getElementById(sortId)?.value || 'newest';

  let [minP, maxP] = [0, Infinity];
  if (priceRange) {
    const parts = priceRange.split('-').map(Number);
    minP = parts[0] || 0;
    maxP = parts[1] || Infinity;
  }

  let filtered = sourceList.filter((v) => {
    const matchesSearch =
      !search ||
      [v.vehicleId, v.brand, v.model, v.type, v.fuelType, v.transmission, v.color]
        .filter(Boolean)
        .some((f) => f.toLowerCase().includes(search));
    const matchesBrand = !brand || v.brand === brand;
    const price = Number(v.price) || 0;
    const matchesPrice = price >= minP && price <= maxP;
    const matchesStatus = !status || v.status === status;
    return matchesSearch && matchesBrand && matchesPrice && matchesStatus;
  });

  if (sort === 'price-asc') {
    filtered = [...filtered].sort((a, b) => Number(a.price) - Number(b.price));
  } else if (sort === 'price-desc') {
    filtered = [...filtered].sort((a, b) => Number(b.price) - Number(a.price));
  } else if (sort === 'name-asc') {
    filtered = [...filtered].sort((a, b) => `${a.brand} ${a.model}`.localeCompare(`${b.brand} ${b.model}`));
  } else {
    filtered = [...filtered].sort((a, b) => Number(b.year) - Number(a.year));
  }

  return filtered;
}

function buildVehicleCardHTML(v, isPublic = false) {
  const stock = Math.max(0, Number(v.stock) || 0);
  const canBook = v.status === 'Available' && stock > 0;
  const imgUrl = sanitizeImageUrl(v.imageUrl);
  const bookHref = v.id ? `bookings.html?vehicleId=${encodeURIComponent(v.id)}` : 'bookings.html';

  return `
    <article class="vehicle-card">
      <div class="vehicle-card-media">
        <img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(`${v.brand} ${v.model}`)}" loading="lazy" onerror="this.src='${DEFAULT_VEHICLE_IMAGE}'" />
        <span class="badge ${getStatusBadgeClass(v.status)} vehicle-card-badge">${escapeHtml(v.status)}</span>
        <span class="vehicle-card-year">${escapeHtml(String(v.year))}</span>
      </div>
      <div class="vehicle-card-body">
        <div>
          <div class="vehicle-card-brand">${escapeHtml(v.brand)} &bull; ${escapeHtml(v.type)}</div>
          <h3 class="vehicle-card-title">${escapeHtml(v.model)}</h3>
        </div>

        <div class="vehicle-specs-row">
          <div class="vehicle-spec">
            <span class="vehicle-spec-label">Fuel</span>
            <span class="vehicle-spec-val">${escapeHtml(v.fuelType)}</span>
          </div>
          <div class="vehicle-spec">
            <span class="vehicle-spec-label">Gearbox</span>
            <span class="vehicle-spec-val">${escapeHtml(v.transmission)}</span>
          </div>
          <div class="vehicle-spec">
            <span class="vehicle-spec-label">Stock</span>
            <span class="vehicle-spec-val">${stock} ${stock === 1 ? 'Unit' : 'Units'}</span>
          </div>
        </div>

        <div class="vehicle-card-footer">
          <div>
            <div class="vehicle-price">${escapeHtml(formatINR(v.price))}</div>
            <div class="vehicle-stock-note">${escapeHtml(v.color)}</div>
          </div>
          <div style="display:flex;gap:0.45rem;">
            <button type="button" class="btn btn-secondary btn-sm" data-specs-id="${escapeHtml(v.id || v.vehicleId)}">Specs</button>
            ${
              canBook
                ? `<a href="${bookHref}" class="btn btn-primary btn-sm">Book Now</a>`
                : `<button type="button" class="btn btn-outline btn-sm" disabled>${isPublic ? 'Unavailable' : 'Out of Stock'}</button>`
            }
          </div>
        </div>
      </div>
    </article>
  `;
}

function openSpecsModal(vehicle) {
  if (!vehicle) return;
  const modal = document.getElementById('vehicleSpecsModal');
  const titleEl = document.getElementById('specsModalTitle');
  const bodyEl = document.getElementById('specsModalBody');
  const bookBtn = document.getElementById('specsBookNowBtn');

  titleEl.textContent = `${vehicle.brand} ${vehicle.model}`;
  const imgUrl = sanitizeImageUrl(vehicle.imageUrl);
  const stock = Math.max(0, Number(vehicle.stock) || 0);
  const canBook = vehicle.status === 'Available' && stock > 0;

  bodyEl.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:1.15rem;">
      <div class="image-preview-box" style="border-style:solid;">
        <img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(vehicle.model)}" onerror="this.src='${DEFAULT_VEHICLE_IMAGE}'" />
      </div>
      <div class="receipt-grid" style="margin-bottom:0;">
        <div><div class="receipt-item-label">Vehicle ID</div><div class="receipt-item-val mono">${escapeHtml(vehicle.vehicleId)}</div></div>
        <div><div class="receipt-item-label">Ex-Showroom Price</div><div class="receipt-item-val">${escapeHtml(formatINR(vehicle.price))}</div></div>
        <div><div class="receipt-item-label">Manufacturing Year</div><div class="receipt-item-val">${escapeHtml(String(vehicle.year))}</div></div>
        <div><div class="receipt-item-label">Vehicle Type</div><div class="receipt-item-val">${escapeHtml(vehicle.type)}</div></div>
        <div><div class="receipt-item-label">Fuel Type</div><div class="receipt-item-val">${escapeHtml(vehicle.fuelType)}</div></div>
        <div><div class="receipt-item-label">Transmission</div><div class="receipt-item-val">${escapeHtml(vehicle.transmission)}</div></div>
        <div><div class="receipt-item-label">Exterior Colour</div><div class="receipt-item-val">${escapeHtml(vehicle.color)}</div></div>
        <div><div class="receipt-item-label">Availability</div><div class="receipt-item-val"><span class="badge ${getStatusBadgeClass(vehicle.status)}">${escapeHtml(vehicle.status)} (${stock} units)</span></div></div>
      </div>
    </div>
  `;

  if (bookBtn) {
    if (canBook) {
      bookBtn.classList.remove('hidden');
      bookBtn.href = vehicle.id ? `bookings.html?vehicleId=${encodeURIComponent(vehicle.id)}` : 'bookings.html';
    } else {
      bookBtn.classList.add('hidden');
    }
  }

  modal?.classList.add('open');
}

function bindSpecsModalClose() {
  const modal = document.getElementById('vehicleSpecsModal');
  document.getElementById('closeSpecsModal')?.addEventListener('click', () => modal?.classList.remove('open'));
  document.getElementById('closeSpecsFooterBtn')?.addEventListener('click', () => modal?.classList.remove('open'));
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) modal.classList.remove('open');
  });
}

/* ==========================================================================
   Public Catalogue Mode (index.html)
   ========================================================================== */

function initPublicCataloguePage() {
  initPublicNav();
  bindSpecsModalClose();

  let displayList = [...SAMPLE_VEHICLES];

  const renderPublic = () => {
    populateBrandFilter('publicBrandFilter', displayList);
    const filtered = filterAndSortVehicles(displayList, {
      searchId: 'publicSearchInput',
      brandId: 'publicBrandFilter',
      priceId: 'publicPriceFilter',
      sortId: 'publicSortSelect'
    });

    const grid = document.getElementById('publicCatalogueGrid');
    const countEl = document.getElementById('catalogueResultCount');
    const heroModels = document.getElementById('heroModelsCount');
    const heroStock = document.getElementById('heroStockCount');

    if (heroModels) heroModels.textContent = String(displayList.length);
    if (heroStock) {
      heroStock.textContent = String(displayList.reduce((sum, v) => sum + Math.max(0, Number(v.stock) || 0), 0));
    }
    if (countEl) {
      countEl.textContent = `Showing ${filtered.length} of ${displayList.length} vehicles`;
    }

    if (!filtered.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;"><p>No vehicles match your search or filters.</p></div>`;
      return;
    }

    grid.innerHTML = filtered.map((v) => buildVehicleCardHTML(v, true)).join('');
    grid.querySelectorAll('[data-specs-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = displayList.find((v) => (v.id || v.vehicleId) === btn.dataset.specsId);
        openSpecsModal(target);
      });
    });
  };

  ['publicSearchInput', 'publicBrandFilter', 'publicPriceFilter', 'publicSortSelect'].forEach((id) => {
    const el = document.getElementById(id);
    el?.addEventListener('input', renderPublic);
    el?.addEventListener('change', renderPublic);
  });

  if (isFirebaseConfigured()) {
    onSnapshot(
      query(collection(db, 'vehicles'), orderBy('createdAt', 'desc')),
      (snap) => {
        if (!snap.empty) {
          displayList = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        } else {
          displayList = [...SAMPLE_VEHICLES];
        }
        renderPublic();
      },
      () => {
        displayList = [...SAMPLE_VEHICLES];
        renderPublic();
      }
    );
  } else {
    renderPublic();
  }
}

/* ==========================================================================
   Authenticated Vehicles Portal (vehicles.html)
   ========================================================================== */

function renderAuthenticatedVehicles() {
  populateBrandFilter('vehBrandFilter', vehicles);

  const filtered = filterAndSortVehicles(vehicles, {
    searchId: 'vehSearchInput',
    brandId: 'vehBrandFilter',
    priceId: 'vehPriceFilter',
    statusId: 'vehStatusFilter',
    sortId: 'vehSortSelect'
  });

  const countBadge = document.getElementById('vehicleCountBadge');
  if (countBadge) countBadge.textContent = String(filtered.length);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  if (currentPage > totalPages) currentPage = totalPages;

  const start = (currentPage - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(start, start + PAGE_SIZE);

  const tableSection = document.getElementById('vehiclesTableSection');
  const gridSection = document.getElementById('vehiclesGridSection');
  const showTable = currentRole === 'admin' && adminViewMode === 'table';

  tableSection?.classList.toggle('hidden', !showTable);
  gridSection?.classList.toggle('hidden', showTable);

  if (showTable) {
    const tbody = document.getElementById('vehiclesTableBody');
    const pagEl = document.getElementById('vehiclesTablePagination');

    if (!pageItems.length) {
      tbody.innerHTML = `<tr><td colspan="8"><div class="empty-state"><p>No vehicles in inventory yet. Click "+ Add Vehicle" or "Load Sample Data".</p></div></td></tr>`;
      pagEl.innerHTML = '';
      return;
    }

    tbody.innerHTML = pageItems
      .map((v) => {
        const imgUrl = sanitizeImageUrl(v.imageUrl);
        return `
        <tr>
          <td>
            <div style="display:flex;align-items:center;gap:0.75rem;">
              <img class="vehicle-thumb" src="${escapeHtml(imgUrl)}" alt="${escapeHtml(v.model)}" onerror="this.src='${DEFAULT_VEHICLE_IMAGE}'" />
              <div>
                <strong>${escapeHtml(v.brand)} ${escapeHtml(v.model)}</strong>
                <div class="text-muted" style="font-size:0.76rem;">${escapeHtml(v.type)}</div>
              </div>
            </div>
          </td>
          <td>
            <span class="mono" style="font-weight:600;">${escapeHtml(v.vehicleId)}</span>
            <div class="text-muted" style="font-size:0.76rem;">${escapeHtml(String(v.year))}</div>
          </td>
          <td>${escapeHtml(v.fuelType)} &bull; ${escapeHtml(v.transmission)}</td>
          <td>${escapeHtml(v.color)}</td>
          <td class="mono" style="font-weight:600;">${escapeHtml(formatINR(v.price))}</td>
          <td class="mono">${Math.max(0, Number(v.stock) || 0)}</td>
          <td><span class="badge ${getStatusBadgeClass(v.status)}">${escapeHtml(v.status)}</span></td>
          <td>
            <div class="table-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-edit-veh="${escapeHtml(v.id)}">Edit</button>
              <button type="button" class="btn btn-danger btn-sm" data-delete-veh="${escapeHtml(v.id)}">Delete</button>
            </div>
          </td>
        </tr>
      `;
      })
      .join('');

    renderPaginationBar(pagEl, filtered.length, start, totalPages);

    tbody.querySelectorAll('[data-edit-veh]').forEach((btn) => {
      btn.addEventListener('click', () => openVehicleModal(btn.dataset.editVeh));
    });
    tbody.querySelectorAll('[data-delete-veh]').forEach((btn) => {
      btn.addEventListener('click', () => deleteVehicleRecord(btn.dataset.deleteVeh));
    });
  } else {
    const grid = document.getElementById('vehiclesCardGrid');
    const pagEl = document.getElementById('vehiclesGridPagination');

    if (!pageItems.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;"><p>No matching vehicles found in showroom inventory.</p></div>`;
      pagEl.innerHTML = '';
      return;
    }

    grid.innerHTML = pageItems.map((v) => buildVehicleCardHTML(v, false)).join('');
    renderPaginationBar(pagEl, filtered.length, start, totalPages);

    grid.querySelectorAll('[data-specs-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = vehicles.find((v) => v.id === btn.dataset.specsId);
        openSpecsModal(target);
      });
    });
  }
}

function renderPaginationBar(container, totalCount, start, totalPages) {
  if (!container) return;
  container.innerHTML = `
    <span>Showing ${start + 1}&ndash;${Math.min(start + PAGE_SIZE, totalCount)} of ${totalCount}</span>
    <div class="pagination-controls">
      <button type="button" class="btn btn-secondary btn-sm" ${currentPage <= 1 ? 'disabled' : ''} data-page-prev>Previous</button>
      <span style="padding:0 0.5rem;">Page ${currentPage} of ${totalPages}</span>
      <button type="button" class="btn btn-secondary btn-sm" ${currentPage >= totalPages ? 'disabled' : ''} data-page-next>Next</button>
    </div>
  `;
  container.querySelector('[data-page-prev]')?.addEventListener('click', () => {
    if (currentPage > 1) {
      currentPage--;
      renderAuthenticatedVehicles();
    }
  });
  container.querySelector('[data-page-next]')?.addEventListener('click', () => {
    if (currentPage < totalPages) {
      currentPage++;
      renderAuthenticatedVehicles();
    }
  });
}

function updateImagePreview(url) {
  const preview = document.getElementById('vehImagePreview');
  if (!preview) return;
  const safe = sanitizeImageUrl(url);
  preview.innerHTML = `<img src="${escapeHtml(safe)}" alt="Vehicle Preview" onerror="this.src='${DEFAULT_VEHICLE_IMAGE}'" />`;
}

function openVehicleModal(docId = null) {
  const modal = document.getElementById('vehicleModal');
  const titleEl = document.getElementById('vehicleModalTitle');
  const form = document.getElementById('vehicleForm');
  form?.reset();

  editingVehicleDocId = docId;

  if (docId) {
    const v = vehicles.find((item) => item.id === docId);
    if (!v) return;
    titleEl.textContent = `Edit Vehicle (${v.vehicleId})`;
    document.getElementById('vehIdInput').value = v.vehicleId || '';
    document.getElementById('vehBrandInput').value = v.brand || '';
    document.getElementById('vehModelInput').value = v.model || '';
    document.getElementById('vehYearInput').value = v.year || 2026;
    document.getElementById('vehTypeInput').value = v.type || 'Sedan';
    document.getElementById('vehFuelInput').value = v.fuelType || 'Petrol';
    document.getElementById('vehTransmissionInput').value = v.transmission || 'Automatic';
    document.getElementById('vehColorInput').value = v.color || '';
    document.getElementById('vehPriceInput').value = v.price || '';
    document.getElementById('vehStockInput').value = v.stock ?? 1;
    document.getElementById('vehStatusInput').value = v.status || 'Available';
    document.getElementById('vehImageUrlInput').value = v.imageUrl || DEFAULT_VEHICLE_IMAGE;
    updateImagePreview(v.imageUrl || DEFAULT_VEHICLE_IMAGE);
  } else {
    titleEl.textContent = 'Add New Vehicle';
    document.getElementById('vehIdInput').value = generateId('VEH');
    document.getElementById('vehYearInput').value = new Date().getFullYear();
    document.getElementById('vehStockInput').value = 3;
    document.getElementById('vehImageUrlInput').value = DEFAULT_VEHICLE_IMAGE;
    updateImagePreview(DEFAULT_VEHICLE_IMAGE);
  }

  modal?.classList.add('open');
}

async function deleteVehicleRecord(docId) {
  const v = vehicles.find((item) => item.id === docId);
  if (!v) return;

  const confirmed = await confirmDialog({
    title: 'Delete Vehicle',
    message: `Delete ${v.brand} ${v.model} (${v.vehicleId}) from showroom inventory?`,
    confirmText: 'Delete Vehicle',
    danger: true
  });
  if (!confirmed) return;

  try {
    await deleteDoc(doc(db, 'vehicles', docId));
    showToast('Vehicle deleted from inventory.', 'success');
  } catch (err) {
    showToast(mapFirebaseError(err), 'error');
  }
}

async function seedVehiclesFromPortal() {
  const btn = document.getElementById('seedSampleVehiclesBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Loading...';
  }
  try {
    const snap = await getDocs(collection(db, 'vehicles'));
    const existingIds = new Set(snap.docs.map((d) => d.data().vehicleId));
    const batch = writeBatch(db);
    let added = 0;

    SAMPLE_VEHICLES.forEach((v) => {
      if (!existingIds.has(v.vehicleId)) {
        batch.set(doc(collection(db, 'vehicles')), {
          ...v,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        added++;
      }
    });

    if (added > 0) {
      await batch.commit();
      showToast(`Added ${added} sample luxury vehicles.`, 'success');
    } else {
      showToast('Sample vehicles already exist in Firestore.', 'info');
    }
  } catch (err) {
    showToast(mapFirebaseError(err), 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Load Sample Data';
    }
  }
}

async function initAuthenticatedVehiclesPage() {
  const { profile } = await requireAuth();
  currentRole = profile.role === 'admin' ? 'admin' : 'customer';
  bindSpecsModalClose();

  const titleEl = document.getElementById('vehiclesPageTitle');
  if (currentRole === 'admin') {
    adminViewMode = 'table';
    if (titleEl) titleEl.textContent = 'Vehicle Inventory';
    document.getElementById('openAddVehicleBtn')?.classList.remove('hidden');
    document.getElementById('adminVehicleActions')?.classList.remove('hidden');

    document.getElementById('openAddVehicleBtn')?.addEventListener('click', () => openVehicleModal(null));
    document.getElementById('seedSampleVehiclesBtn')?.addEventListener('click', seedVehiclesFromPortal);

    const toggleBtn = document.getElementById('toggleVehicleViewBtn');
    toggleBtn?.addEventListener('click', () => {
      adminViewMode = adminViewMode === 'table' ? 'grid' : 'table';
      toggleBtn.textContent = adminViewMode === 'table' ? 'Card View' : 'Table View';
      renderAuthenticatedVehicles();
    });

    document.getElementById('exportVehiclesCsvBtn')?.addEventListener('click', () => {
      if (!vehicles.length) {
        showToast('No vehicles to export.', 'warning');
        return;
      }
      exportToCSV(
        'apex-vehicles.csv',
        ['Vehicle ID', 'Brand', 'Model', 'Year', 'Type', 'Fuel', 'Transmission', 'Colour', 'Price (INR)', 'Stock', 'Status'],
        vehicles.map((v) => [
          v.vehicleId,
          v.brand,
          v.model,
          v.year,
          v.type,
          v.fuelType,
          v.transmission,
          v.color,
          v.price,
          v.stock,
          v.status
        ])
      );
      showToast('Vehicles exported to CSV.', 'success');
    });

    document.querySelectorAll('[data-close-vehicle-modal]').forEach((btn) => {
      btn.addEventListener('click', () => document.getElementById('vehicleModal')?.classList.remove('open'));
    });

    document.getElementById('vehImagePreset')?.addEventListener('change', (e) => {
      if (e.target.value) {
        document.getElementById('vehImageUrlInput').value = e.target.value;
        updateImagePreview(e.target.value);
      }
    });

    document.getElementById('vehImageUrlInput')?.addEventListener('input', (e) => {
      updateImagePreview(e.target.value);
    });

    document.getElementById('vehicleForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const stock = Number(document.getElementById('vehStockInput').value);
      const price = Number(document.getElementById('vehPriceInput').value);
      const year = Number(document.getElementById('vehYearInput').value);
      let status = document.getElementById('vehStatusInput').value;

      if (stock === 0 && status === 'Available') {
        status = 'Out of Stock';
      }

      const payload = {
        vehicleId: document.getElementById('vehIdInput').value.trim(),
        brand: document.getElementById('vehBrandInput').value.trim(),
        model: document.getElementById('vehModelInput').value.trim(),
        year,
        type: document.getElementById('vehTypeInput').value,
        fuelType: document.getElementById('vehFuelInput').value,
        transmission: document.getElementById('vehTransmissionInput').value,
        color: document.getElementById('vehColorInput').value.trim(),
        price,
        stock,
        imageUrl: sanitizeImageUrl(document.getElementById('vehImageUrlInput').value),
        status
      };

      if (!payload.vehicleId || !payload.brand || !payload.model || !payload.color) {
        showToast('Please fill in all required vehicle details.', 'warning');
        return;
      }
      if (!Number.isFinite(price) || price <= 0) {
        showToast('Enter a valid vehicle price greater than 0.', 'warning');
        return;
      }
      if (!Number.isInteger(stock) || stock < 0) {
        showToast('Stock must be a non-negative integer.', 'warning');
        return;
      }

      const btn = document.getElementById('saveVehicleBtn');
      btn.disabled = true;
      btn.textContent = 'Saving...';

      try {
        if (editingVehicleDocId) {
          await updateDoc(doc(db, 'vehicles', editingVehicleDocId), {
            ...payload,
            updatedAt: serverTimestamp()
          });
          showToast('Vehicle updated successfully.', 'success');
        } else {
          await addDoc(collection(db, 'vehicles'), {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
          showToast('Vehicle added to showroom inventory.', 'success');
        }
        document.getElementById('vehicleModal')?.classList.remove('open');
      } catch (err) {
        showToast(mapFirebaseError(err), 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Save Vehicle';
      }
    });
  } else {
    adminViewMode = 'grid';
    if (titleEl) titleEl.textContent = 'Vehicle Catalogue';
  }

  ['vehSearchInput', 'vehBrandFilter', 'vehPriceFilter', 'vehStatusFilter', 'vehSortSelect'].forEach((id) => {
    const el = document.getElementById(id);
    el?.addEventListener('input', () => {
      currentPage = 1;
      renderAuthenticatedVehicles();
    });
    el?.addEventListener('change', () => {
      currentPage = 1;
      renderAuthenticatedVehicles();
    });
  });

  onSnapshot(
    query(collection(db, 'vehicles'), orderBy('createdAt', 'desc')),
    (snap) => {
      vehicles = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderAuthenticatedVehicles();
    },
    (err) => showToast(mapFirebaseError(err), 'error')
  );
}

const pageType = document.body?.dataset?.page;
if (pageType === 'public-catalogue') {
  initPublicCataloguePage();
} else if (pageType === 'vehicles') {
  initAuthenticatedVehiclesPage();
}
