/**
 * Apex Luxury Motors — User Profile & Password Controller
 */
import {
  updateProfile,
  updatePassword,
  EmailAuthProvider,
  reauthenticateWithCredential
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  doc,
  updateDoc,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { db, formatDate, showToast } from './firebase-config.js';
import { requireAuth, initPasswordToggles, mapFirebaseError } from './auth.js';

async function initProfilePage() {
  const { user, profile } = await requireAuth();
  initPasswordToggles();

  document.getElementById('profileHeaderEmail').textContent = user.email || '';
  document.getElementById('profileJoinedDate').textContent = formatDate(profile.createdAt || user.metadata?.creationTime);

  document.getElementById('profFullName').value = profile.fullName || user.displayName || '';
  document.getElementById('profEmail').value = user.email || '';
  document.getElementById('profPhone').value = profile.phone || '';
  document.getElementById('profUid').value = user.uid;

  document.getElementById('profileDetailsForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fullName = document.getElementById('profFullName').value.trim();
    const phone = document.getElementById('profPhone').value.trim();

    if (fullName.length < 2) {
      showToast('Full name must be at least 2 characters.', 'warning');
      return;
    }
    if (phone && !/^\d{10}$/.test(phone)) {
      showToast('Phone number must be 10 digits.', 'warning');
      return;
    }

    const btn = document.getElementById('saveProfileBtn');
    btn.disabled = true;
    btn.textContent = 'Updating...';

    try {
      await updateProfile(user, { displayName: fullName });
      await updateDoc(doc(db, 'users', user.uid), {
        fullName,
        phone,
        updatedAt: serverTimestamp()
      });

      document.querySelectorAll('[data-user-name]').forEach((el) => {
        el.textContent = fullName;
      });

      showToast('Profile updated successfully.', 'success');
    } catch (err) {
      showToast(mapFirebaseError(err), 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Update Profile';
    }
  });

  document.getElementById('changePasswordForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const currentPassword = document.getElementById('currentPassword').value;
    const newPassword = document.getElementById('newPassword').value;
    const confirmNew = document.getElementById('confirmNewPassword').value;

    if (!currentPassword) {
      showToast('Enter your current password.', 'warning');
      return;
    }
    if (newPassword.length < 6) {
      showToast('New password must be at least 6 characters.', 'warning');
      return;
    }
    if (newPassword !== confirmNew) {
      showToast('New passwords do not match.', 'warning');
      return;
    }

    const btn = document.getElementById('changePasswordBtn');
    btn.disabled = true;
    btn.textContent = 'Updating...';

    try {
      const credential = EmailAuthProvider.credential(user.email, currentPassword);
      await reauthenticateWithCredential(user, credential);
      await updatePassword(user, newPassword);
      document.getElementById('changePasswordForm').reset();
      showToast('Password updated successfully.', 'success');
    } catch (err) {
      showToast(mapFirebaseError(err), 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Update Password';
    }
  });
}

initProfilePage();
