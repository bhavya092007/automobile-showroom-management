/**
 * Apex Luxury Motors — Firebase Configuration & Shared Utilities
 * Modular Firebase SDK v10.14.1
 */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { getFirestore } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

// Replace these placeholder values with your Firebase project's Web App config
// from Firebase Console -> Project Settings -> General -> Your apps.
export const firebaseConfig = {
  apiKey: "AIzaSyD61asYKGRXes3kDR6BVzcZlzTK9hM-Hhk",
  authDomain: "apex-luxury-motors.firebaseapp.com",
  projectId: "apex-luxury-motors",
  storageBucket: "apex-luxury-motors.firebasestorage.app",
  messagingSenderId: "756220781564",
  appId: "1:756220781564:web:9376682c0ca33705be4879"
};

export const isFirebaseConfigured = () => {
  return Boolean(
    firebaseConfig.apiKey &&
    !firebaseConfig.apiKey.startsWith('YOUR_') &&
    firebaseConfig.projectId &&
    !firebaseConfig.projectId.startsWith('YOUR_')
  );
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

export const DEFAULT_VEHICLE_IMAGE = 'assets/images/car-sedan-red.jpg';

/**
 * Sample luxury automobile fleet for initial showroom seeding.
 */
export const SAMPLE_VEHICLES = [
  {
    vehicleId: 'VEH-2026-1001',
    brand: 'Aurelia',
    model: 'Strada V8 Competizione',
    year: 2026,
    type: 'Sedan',
    fuelType: 'Petrol',
    transmission: 'DCT',
    color: 'Metallic Crimson Red',
    price: 7850000,
    stock: 4,
    imageUrl: 'assets/images/car-sedan-red.jpg',
    status: 'Available'
  },
  {
    vehicleId: 'VEH-2026-1002',
    brand: 'Bavaria',
    model: 'X-Line Sovereign',
    year: 2026,
    type: 'SUV',
    fuelType: 'Hybrid',
    transmission: 'Automatic',
    color: 'Graphite Pearl Metallic',
    price: 9400000,
    stock: 3,
    imageUrl: 'assets/images/car-hybrid-graphite.jpg',
    status: 'Available'
  },
  {
    vehicleId: 'VEH-2026-1003',
    brand: 'Vanguard',
    model: 'Volt GT RS',
    year: 2026,
    type: 'Electric',
    fuelType: 'Electric',
    transmission: 'Automatic',
    color: 'Obsidian Black',
    price: 12400000,
    stock: 2,
    imageUrl: 'assets/images/car-ev-black.jpg',
    status: 'Available'
  },
  {
    vehicleId: 'VEH-2026-1004',
    brand: 'Stuttgart',
    model: '911 Carrera Atelier',
    year: 2025,
    type: 'Coupe',
    fuelType: 'Petrol',
    transmission: 'DCT',
    color: 'Titanium Silver',
    price: 14200000,
    stock: 2,
    imageUrl: 'assets/images/car-coupe-silver.jpg',
    status: 'Available'
  },
  {
    vehicleId: 'VEH-2026-1005',
    brand: 'Monarch',
    model: 'Velox Urban Crossover',
    year: 2026,
    type: 'SUV',
    fuelType: 'Hybrid',
    transmission: 'CVT',
    color: 'Graphite Metallic',
    price: 3250000,
    stock: 6,
    imageUrl: 'assets/images/car-hybrid-graphite.jpg',
    status: 'Available'
  },
  {
    vehicleId: 'VEH-2026-1006',
    brand: 'Cresta',
    model: 'Tourer Executive',
    year: 2025,
    type: 'Sedan',
    fuelType: 'Diesel',
    transmission: 'Automatic',
    color: 'Crimson Pearl',
    price: 2490000,
    stock: 5,
    imageUrl: 'assets/images/car-sedan-red.jpg',
    status: 'Available'
  }
];

/**
 * Format number in Indian Rupee (INR) notation.
 */
const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0
});

export function formatINR(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '₹0';
  return inrFormatter.format(num);
}

/**
 * Format Firestore Timestamp, Date, or ISO string.
 */
export function formatDate(value) {
  if (!value) return '—';
  let dateObj;
  if (typeof value?.toDate === 'function') {
    dateObj = value.toDate();
  } else if (value instanceof Date) {
    dateObj = value;
  } else {
    dateObj = new Date(value);
  }
  if (Number.isNaN(dateObj.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  }).format(dateObj);
}

/**
 * Return YYYY-MM-DD for HTML date inputs.
 */
export function toDateInputValue(date = new Date()) {
  const d = typeof date?.toDate === 'function' ? date.toDate() : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Escape HTML special characters to prevent XSS.
 */
export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Validate and sanitize image URLs (allow https/http or safe local assets/images path).
 */
export function sanitizeImageUrl(url) {
  if (!url || typeof url !== 'string') return DEFAULT_VEHICLE_IMAGE;
  const trimmed = url.trim();
  if (/^assets\/images\/[a-zA-Z0-9._-]+$/.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return DEFAULT_VEHICLE_IMAGE;
  }
  return DEFAULT_VEHICLE_IMAGE;
}

/**
 * Generate a readable unique business ID like CUS-2612-4819.
 */
export function generateId(prefix = 'ID') {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${yy}${mm}-${rand}`;
}

/**
 * Map status strings to badge CSS classes.
 */
export function getStatusBadgeClass(status) {
  switch (String(status || '').toLowerCase()) {
    case 'available':
    case 'delivered':
    case 'confirmed':
      return status.toLowerCase() === 'confirmed' ? 'badge-info' : 'badge-success';
    case 'pending':
    case 'reserved':
    case 'limited stock':
      return 'badge-warning';
    case 'out of stock':
    case 'cancelled':
    case 'discontinued':
      return 'badge-danger';
    default:
      return 'badge-neutral';
  }
}

/**
 * Toast notification system.
 */
function ensureToastContainer() {
  let container = document.getElementById('toastContainer');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toastContainer';
    container.className = 'toast-container';
    container.setAttribute('aria-live', 'polite');
    document.body.appendChild(container);
  }
  return container;
}

export function showToast(message, type = 'info', title = '') {
  const container = ensureToastContainer();
  const titles = {
    success: 'Success',
    error: 'Error',
    warning: 'Attention',
    info: 'Notice'
  };

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', 'status');
  toast.innerHTML = `
    <div class="toast-content">
      <div class="toast-title">${escapeHtml(title || titles[type] || 'Notice')}</div>
      <div>${escapeHtml(message)}</div>
    </div>
    <button type="button" class="toast-close" aria-label="Close notification">&times;</button>
  `;

  const closeBtn = toast.querySelector('.toast-close');
  const removeToast = () => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(8px)';
    toast.style.transition = 'opacity 160ms ease, transform 160ms ease';
    setTimeout(() => toast.remove(), 170);
  };

  closeBtn.addEventListener('click', removeToast);
  container.appendChild(toast);
  setTimeout(removeToast, 4500);
}

/**
 * Reusable Confirmation Dialog returning Promise<boolean>.
 */
export function confirmDialog({
  title = 'Confirm Action',
  message = 'Are you sure you want to proceed?',
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  danger = true
} = {}) {
  return new Promise((resolve) => {
    let modal = document.getElementById('globalConfirmModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'globalConfirmModal';
      modal.className = 'modal-backdrop';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.innerHTML = `
        <div class="modal-dialog modal-sm">
          <div class="modal-header">
            <h3 class="modal-title" id="confirmModalTitle"></h3>
            <button type="button" class="btn btn-ghost btn-icon" id="confirmModalClose" aria-label="Close">&times;</button>
          </div>
          <div class="modal-body">
            <p id="confirmModalMessage" class="text-secondary"></p>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" id="confirmModalCancel"></button>
            <button type="button" class="btn" id="confirmModalOk"></button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);
    }

    const titleEl = modal.querySelector('#confirmModalTitle');
    const msgEl = modal.querySelector('#confirmModalMessage');
    const cancelBtn = modal.querySelector('#confirmModalCancel');
    const okBtn = modal.querySelector('#confirmModalOk');
    const closeBtn = modal.querySelector('#confirmModalClose');

    titleEl.textContent = title;
    msgEl.textContent = message;
    cancelBtn.textContent = cancelText;
    okBtn.textContent = confirmText;
    okBtn.className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;

    const cleanup = (result) => {
      modal.classList.remove('open');
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      closeBtn.removeEventListener('click', onCancel);
      modal.removeEventListener('click', onBackdrop);
      resolve(result);
    };

    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onBackdrop = (e) => {
      if (e.target === modal) cleanup(false);
    };

    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
    closeBtn.addEventListener('click', onCancel);
    modal.addEventListener('click', onBackdrop);

    requestAnimationFrame(() => modal.classList.add('open'));
  });
}

/**
 * Export table records safely to CSV (UTF-8 BOM + formula-injection neutralization).
 */
export function exportToCSV(filename, headers, rows) {
  const escapeCell = (cell) => {
    let str = cell === null || cell === undefined ? '' : String(cell);
    if (/^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    str = str.replace(/"/g, '""');
    return `"${str}"`;
  };

  const csvLines = [
    headers.map(escapeCell).join(','),
    ...rows.map((row) => row.map(escapeCell).join(','))
  ];
  const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;'
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Dark / Light theme management.
 */
const THEME_KEY = 'apex_showroom_theme';

export function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const theme = saved || (prefersDark ? 'dark' : 'light');
  document.documentElement.setAttribute('data-theme', theme);
  updateThemeButtons(theme);
  return theme;
}

export function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'light';
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem(THEME_KEY, next);
  updateThemeButtons(next);
  return next;
}

function updateThemeButtons(theme) {
  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
    const label = btn.querySelector('.theme-label');
    if (label) {
      label.textContent = theme === 'dark' ? 'Light Mode' : 'Dark Mode';
    }
    btn.setAttribute('aria-pressed', String(theme === 'dark'));
    btn.title = theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode';
  });
}

// Initialize theme immediately on module load
initTheme();
