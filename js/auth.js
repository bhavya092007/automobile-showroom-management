/**
 * Apex Luxury Motors — Authentication, Role Resolution & Shell Controller
 */
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  updateProfile,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  doc,
  getDoc,
  setDoc,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {
  auth,
  db,
  isFirebaseConfigured,
  showToast,
  toggleTheme,
  escapeHtml
} from './firebase-config.js';

/**
 * Map Firebase Auth & Firestore error codes to clear user-friendly messages.
 */
export function mapFirebaseError(error) {
  const code = error?.code || '';
  const map = {
    'auth/invalid-email': 'Please enter a valid email address.',
    'auth/user-disabled': 'This account has been disabled. Contact the showroom administrator.',
    'auth/user-not-found': 'No account found with this email address.',
    'auth/wrong-password': 'Incorrect password. Please try again.',
    'auth/invalid-credential': 'Invalid email or password. Please check your credentials.',
    'auth/email-already-in-use': 'An account with this email already exists.',
    'auth/weak-password': 'Password should be at least 6 characters long.',
    'auth/too-many-requests': 'Too many failed attempts. Please wait a moment and try again.',
    'auth/network-request-failed': 'Network error. Please check your internet connection.',
    'auth/requires-recent-login': 'Please sign out and sign in again before changing your password.',
    'permission-denied': 'You do not have permission to perform this action.'
  };
  return map[code] || error?.message || 'An unexpected error occurred. Please try again.';
}

/**
 * Safely validate redirect query parameter (prevent open redirects).
 */
function getSafeRedirectUrl(fallback = 'dashboard.html') {
  const params = new URLSearchParams(window.location.search);
  const target = params.get('redirect');
  if (!target) return fallback;
  const allowedPages = [
    'dashboard.html',
    'customers.html',
    'vehicles.html',
    'bookings.html',
    'profile.html',
    'index.html'
  ];
  const basePage = target.split('?')[0];
  if (allowedPages.includes(basePage) && !target.includes('://') && !target.startsWith('//')) {
    return target;
  }
  return fallback;
}

/**
 * Fetch or bootstrap the user profile document in `users/{uid}`.
 * Role always defaults to 'customer' on client creation (enforced by Firestore Rules).
 */
export async function fetchUserProfile(user) {
  const userRef = doc(db, 'users', user.uid);
  const snap = await getDoc(userRef);
  if (snap.exists()) {
    return { uid: user.uid, ...snap.data() };
  }
  const fallbackProfile = {
    uid: user.uid,
    fullName: user.displayName || user.email?.split('@')[0] || 'Showroom User',
    email: user.email || '',
    role: 'customer',
    phone: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  await setDoc(userRef, fallbackProfile);
  return { ...fallbackProfile, role: 'customer' };
}

/**
 * Protect private pages: redirect to login.html if unauthenticated.
 * Returns { user, profile } once ready.
 */
export function requireAuth() {
  return new Promise((resolve) => {
    const gate = document.getElementById('authGate');

    if (window.location.protocol === 'file:') {
      if (gate) {
        gate.innerHTML = `
          <div class="card" style="max-width:540px;padding:1.75rem;text-align:center;">
            <h2 style="margin-bottom:0.6rem;">Local Web Server Required</h2>
            <p class="text-secondary" style="margin-bottom:1rem;">
              ES Modules and Firebase Authentication cannot run over <code class="mono">file://</code>. Start a local server such as <code class="mono">npx serve .</code> or VS Code Live Server and open <code class="mono">http://localhost:...</code>.
            </p>
          </div>
        `;
      }
      return;
    }

    if (!isFirebaseConfigured()) {
      if (gate) {
        gate.innerHTML = `
          <div class="card" style="max-width:520px;padding:1.75rem;text-align:center;">
            <h2 style="margin-bottom:0.6rem;">Firebase Configuration Required</h2>
            <p class="text-secondary" style="margin-bottom:1rem;">
              Update <code class="mono">js/firebase-config.js</code> with your Firebase project credentials before signing in.
            </p>
            <a href="index.html" class="btn btn-primary">Return to Showroom</a>
          </div>
        `;
      }
      return;
    }

    let resolved = false;
    const timeoutId = setTimeout(() => {
      if (!resolved && gate) {
        gate.innerHTML = `
          <div class="card" style="max-width:540px;padding:1.75rem;text-align:center;">
            <h2 style="margin-bottom:0.6rem;">Connection Taking Longer Than Usual</h2>
            <p class="text-secondary" style="margin-bottom:1rem;">
              Unable to verify your Firebase session. Check your internet connection, ensure Firestore is enabled in Firebase Console, and verify <code class="mono">js/firebase-config.js</code>.
            </p>
            <div style="display:flex;gap:0.75rem;justify-content:center;flex-wrap:wrap;">
              <button type="button" class="btn btn-primary" onclick="window.location.reload()">Retry</button>
              <a href="login.html" class="btn btn-outline">Go to Login</a>
            </div>
          </div>
        `;
      }
    }, 9000);

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      unsubscribe();
      if (!user) {
        resolved = true;
        clearTimeout(timeoutId);
        const currentPage = window.location.pathname.split('/').pop() || 'dashboard.html';
        const fullTarget = currentPage + window.location.search;
        window.location.replace(`login.html?redirect=${encodeURIComponent(fullTarget)}`);
        return;
      }
      try {
        const profile = await fetchUserProfile(user);
        resolved = true;
        clearTimeout(timeoutId);
        hydrateAppShell(user, profile);
        if (gate) gate.classList.add('hidden');
        resolve({ user, profile });
      } catch (err) {
        resolved = true;
        clearTimeout(timeoutId);
        const msg = mapFirebaseError(err);
        showToast(msg, 'error', 'Session Error');
        if (gate) {
          gate.innerHTML = `
            <div class="card" style="max-width:540px;padding:1.75rem;text-align:center;">
              <h2 style="margin-bottom:0.6rem;color:var(--danger);">Unable to Load Profile</h2>
              <p class="text-secondary" style="margin-bottom:0.85rem;">${escapeHtml(msg)}</p>
              <p class="text-muted" style="font-size:0.82rem;margin-bottom:1.25rem;">
                Make sure Cloud Firestore is created in Firebase Console and your <code class="mono">firestore.rules</code> are published.
              </p>
              <div style="display:flex;gap:0.75rem;justify-content:center;flex-wrap:wrap;">
                <button type="button" class="btn btn-primary" onclick="window.location.reload()">Retry</button>
                <button type="button" class="btn btn-outline" id="gateLogoutBtn">Sign Out</button>
              </div>
            </div>
          `;
          document.getElementById('gateLogoutBtn')?.addEventListener('click', handleLogout);
        }
      }
    });
  });
}

/**
 * Redirect authenticated users away from login.html / signup.html.
 */
export function redirectIfAuthenticated() {
  if (!isFirebaseConfigured()) return;
  onAuthStateChanged(auth, (user) => {
    if (user) {
      window.location.replace(getSafeRedirectUrl('dashboard.html'));
    }
  });
}

/**
 * Hydrate sidebar, user avatar, role badges, theme buttons, and logout button.
 */
function hydrateAppShell(user, profile) {
  const isAdmin = profile?.role === 'admin';
  const displayName = profile?.fullName || user.displayName || user.email || 'User';
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('') || 'U';

  document.querySelectorAll('[data-user-name]').forEach((el) => {
    el.textContent = displayName;
  });

  document.querySelectorAll('[data-user-role]').forEach((el) => {
    el.textContent = isAdmin ? 'Administrator' : 'Customer';
  });

  document.querySelectorAll('[data-user-avatar]').forEach((el) => {
    el.textContent = initials;
  });

  document.querySelectorAll('[data-role-badge]').forEach((el) => {
    el.textContent = isAdmin ? 'Administrator' : 'Customer';
    el.className = `badge ${isAdmin ? 'badge-accent' : 'badge-info'}`;
  });

  // Adjust navigation labels for Customer vs Admin
  const customersNav = document.querySelector('[data-nav="customers"]');
  if (customersNav) {
    const labelSpan = customersNav.querySelector('span');
    if (labelSpan) labelSpan.textContent = isAdmin ? 'Customers' : 'My Registration';
  }

  const vehiclesNav = document.querySelector('[data-nav="vehicles"]');
  if (vehiclesNav) {
    const labelSpan = vehiclesNav.querySelector('span');
    if (labelSpan) labelSpan.textContent = isAdmin ? 'Vehicle Inventory' : 'Vehicle Catalogue';
  }

  const bookingsNav = document.querySelector('[data-nav="bookings"]');
  if (bookingsNav) {
    const labelSpan = bookingsNav.querySelector('span');
    if (labelSpan) labelSpan.textContent = isAdmin ? 'Bookings' : 'My Bookings';
  }

  // Highlight active sidebar link
  const currentFile = window.location.pathname.split('/').pop() || 'dashboard.html';
  document.querySelectorAll('.sidebar-link[href]').forEach((link) => {
    if (link.getAttribute('href') === currentFile) {
      link.classList.add('active');
    }
  });

  // Bind logout buttons
  document.querySelectorAll('[data-logout-btn]').forEach((btn) => {
    btn.addEventListener('click', handleLogout);
  });

  // Bind theme toggles
  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => toggleTheme());
  });

  // Mobile sidebar drawer
  const sidebar = document.getElementById('appSidebar');
  const overlay = document.getElementById('sidebarOverlay');
  const openBtn = document.getElementById('mobileMenuBtn');
  const closeBtn = document.getElementById('sidebarCloseBtn');

  const closeSidebar = () => {
    sidebar?.classList.remove('open');
    overlay?.classList.remove('open');
  };

  openBtn?.addEventListener('click', () => {
    sidebar?.classList.add('open');
    overlay?.classList.add('open');
  });

  closeBtn?.addEventListener('click', closeSidebar);
  overlay?.addEventListener('click', closeSidebar);
}

/**
 * Public navbar auth awareness (index.html & 404.html).
 */
export function initPublicNav() {
  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => toggleTheme());
  });

  const authSlot = document.getElementById('publicAuthActions');
  if (!authSlot || !isFirebaseConfigured()) return;

  onAuthStateChanged(auth, (user) => {
    if (user) {
      authSlot.innerHTML = `
        <a href="dashboard.html" class="btn btn-primary btn-sm">Dashboard</a>
        <button type="button" class="btn btn-outline btn-sm" id="publicLogoutBtn">Logout</button>
      `;
      document.getElementById('publicLogoutBtn')?.addEventListener('click', handleLogout);
    } else {
      authSlot.innerHTML = `
        <a href="login.html" class="btn btn-ghost btn-sm">Sign In</a>
        <a href="signup.html" class="btn btn-primary btn-sm">Register</a>
      `;
    }
  });
}

/**
 * Sign out and redirect to login.html.
 */
export async function handleLogout() {
  try {
    await signOut(auth);
    showToast('You have been signed out safely.', 'success', 'Signed Out');
    setTimeout(() => {
      window.location.href = 'login.html';
    }, 350);
  } catch (err) {
    showToast(mapFirebaseError(err), 'error');
  }
}

/**
 * Show/Hide password toggle helper.
 */
export function initPasswordToggles() {
  document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-toggle-password');
      const input = document.getElementById(targetId);
      if (!input) return;
      const isPassword = input.type === 'password';
      input.type = isPassword ? 'text' : 'password';
      btn.setAttribute('aria-pressed', String(isPassword));
      btn.setAttribute('aria-label', isPassword ? 'Hide password' : 'Show password');
      btn.innerHTML = isPassword
        ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`
        : `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
    });
  });
}

/* ==========================================================================
   Page Initializers for login.html and signup.html
   ========================================================================== */

function showAuthBanner(containerId, message, type = 'error') {
  const el = document.getElementById(containerId);
  if (!el) return;
  el.textContent = message;
  el.className = `auth-alert auth-alert-${type}`;
  el.classList.remove('hidden');
}

function clearAuthBanner(containerId) {
  const el = document.getElementById(containerId);
  if (!el) return;
  el.textContent = '';
  el.classList.add('hidden');
}

function setFieldError(id, msg) {
  const errEl = document.getElementById(`${id}Error`);
  const inputEl = document.getElementById(id);
  if (errEl) errEl.textContent = msg || '';
  if (inputEl) inputEl.classList.toggle('is-invalid', Boolean(msg));
}

function initLoginPage() {
  redirectIfAuthenticated();
  initPasswordToggles();

  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => toggleTheme());
  });

  const form = document.getElementById('loginForm');
  const submitBtn = document.getElementById('loginSubmitBtn');

  if (!isFirebaseConfigured()) {
    showAuthBanner(
      'loginAlert',
      'Firebase config placeholders detected in js/firebase-config.js. Add your Firebase project keys to enable authentication.'
    );
  }

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAuthBanner('loginAlert');
    setFieldError('loginEmail', '');
    setFieldError('loginPassword', '');

    const email = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value;
    const rememberMe = document.getElementById('rememberMe')?.checked ?? true;

    let valid = true;
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setFieldError('loginEmail', 'Enter a valid email address.');
      valid = false;
    }
    if (!password || password.length < 6) {
      setFieldError('loginPassword', 'Password must be at least 6 characters.');
      valid = false;
    }
    if (!valid) return;

    if (!isFirebaseConfigured()) {
      showAuthBanner('loginAlert', 'Configure Firebase in js/firebase-config.js first.');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span class="spinner spinner-sm"></span> Signing In...';

    try {
      await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence);
      await signInWithEmailAndPassword(auth, email, password);
      showToast('Welcome back to Apex Luxury Motors.', 'success', 'Authenticated');
      window.location.replace(getSafeRedirectUrl('dashboard.html'));
    } catch (err) {
      showAuthBanner('loginAlert', mapFirebaseError(err), 'error');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Sign In';
    }
  });

  // Forgot Password Modal
  const forgotBtn = document.getElementById('forgotPasswordBtn');
  const resetModal = document.getElementById('resetPasswordModal');
  const closeResetBtns = document.querySelectorAll('[data-close-reset]');
  const resetForm = document.getElementById('resetPasswordForm');

  forgotBtn?.addEventListener('click', () => {
    clearAuthBanner('resetAlert');
    const loginEmail = document.getElementById('loginEmail').value.trim();
    const resetEmailInput = document.getElementById('resetEmail');
    if (loginEmail && resetEmailInput) resetEmailInput.value = loginEmail;
    resetModal?.classList.add('open');
  });

  closeResetBtns.forEach((btn) => {
    btn.addEventListener('click', () => resetModal?.classList.remove('open'));
  });

  resetModal?.addEventListener('click', (e) => {
    if (e.target === resetModal) resetModal.classList.remove('open');
  });

  resetForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAuthBanner('resetAlert');
    const email = document.getElementById('resetEmail').value.trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showAuthBanner('resetAlert', 'Please enter a valid email address.', 'error');
      return;
    }
    const resetBtn = document.getElementById('sendResetBtn');
    resetBtn.disabled = true;
    resetBtn.textContent = 'Sending...';
    try {
      await sendPasswordResetEmail(auth, email);
      showAuthBanner(
        'resetAlert',
        `Password reset link sent to ${escapeHtml(email)}. Check your inbox.`,
        'success'
      );
    } catch (err) {
      showAuthBanner('resetAlert', mapFirebaseError(err), 'error');
    } finally {
      resetBtn.disabled = false;
      resetBtn.textContent = 'Send Reset Link';
    }
  });
}

function initSignupPage() {
  redirectIfAuthenticated();
  initPasswordToggles();

  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => toggleTheme());
  });

  const passwordInput = document.getElementById('signupPassword');
  const strengthBars = document.querySelectorAll('.strength-bar');
  const strengthLabel = document.getElementById('passwordStrengthLabel');

  passwordInput?.addEventListener('input', () => {
    const val = passwordInput.value;
    let score = 0;
    if (val.length >= 6) score++;
    if (val.length >= 10) score++;
    if (/[A-Z]/.test(val) && /[0-9]/.test(val)) score++;
    if (/[^A-Za-z0-9]/.test(val)) score++;

    const labels = ['Enter a password', 'Weak', 'Fair', 'Good', 'Strong'];
    const classes = ['', 'weak', 'fair', 'strong', 'strong'];
    strengthBars.forEach((bar, i) => {
      bar.className = 'strength-bar';
      if (i < score) bar.classList.add(classes[score]);
    });
    if (strengthLabel) {
      strengthLabel.textContent = val ? `Strength: ${labels[score]}` : 'Minimum 6 characters';
    }
  });

  if (!isFirebaseConfigured()) {
    showAuthBanner(
      'signupAlert',
      'Firebase config placeholders detected in js/firebase-config.js. Add your Firebase project keys to enable sign up.'
    );
  }

  const form = document.getElementById('signupForm');
  const submitBtn = document.getElementById('signupSubmitBtn');

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAuthBanner('signupAlert');
    ['signupName', 'signupEmail', 'signupPassword', 'signupConfirm'].forEach((id) =>
      setFieldError(id, '')
    );

    const fullName = document.getElementById('signupName').value.trim();
    const email = document.getElementById('signupEmail').value.trim();
    const password = document.getElementById('signupPassword').value;
    const confirmPassword = document.getElementById('signupConfirm').value;
    const agreeTerms = document.getElementById('agreeTerms')?.checked;

    let valid = true;
    if (fullName.length < 2) {
      setFieldError('signupName', 'Enter your full name (at least 2 characters).');
      valid = false;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setFieldError('signupEmail', 'Enter a valid email address.');
      valid = false;
    }
    if (password.length < 6) {
      setFieldError('signupPassword', 'Password must be at least 6 characters.');
      valid = false;
    }
    if (confirmPassword !== password) {
      setFieldError('signupConfirm', 'Passwords do not match.');
      valid = false;
    }
    if (!agreeTerms) {
      showAuthBanner('signupAlert', 'Please accept the showroom privacy terms to continue.', 'error');
      valid = false;
    }
    if (!valid) return;

    if (!isFirebaseConfigured()) {
      showAuthBanner('signupAlert', 'Configure Firebase in js/firebase-config.js first.');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span class="spinner spinner-sm"></span> Creating Account...';

    try {
      const credential = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(credential.user, { displayName: fullName });

      // Never allow client signup to assign admin role
      await setDoc(doc(db, 'users', credential.user.uid), {
        uid: credential.user.uid,
        fullName,
        email,
        role: 'customer',
        phone: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      showToast('Account created successfully!', 'success', 'Welcome');
      window.location.replace('dashboard.html');
    } catch (err) {
      showAuthBanner('signupAlert', mapFirebaseError(err), 'error');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Create Account';
    }
  });
}

// Auto-initialize based on page data attribute
const pageType = document.body?.dataset?.page;
if (pageType === 'login') {
  initLoginPage();
} else if (pageType === 'signup') {
  initSignupPage();
}
