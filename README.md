# Apex Luxury Motors — Automobile Showroom Registration & Management System

A full-stack, Firebase-powered **Automobile Showroom Registration & Management System** built with **HTML5**, **CSS3**, **Vanilla JavaScript (ES Modules)**, **Firebase Authentication**, and **Cloud Firestore**.

---

## Key Features

- **Role-Based Access Control (Admin & Customer)**:
  - **Administrators** manage customers, vehicle inventory, bookings, transactional stock updates, and showroom KPIs.
  - **Customers** browse the luxury vehicle catalogue, complete personal registration, place vehicle bookings, cancel pending reservations, print booking receipts, and update their profile.
- **Firebase Authentication**:
  - Sign up, login, show/hide password toggles, password strength indicator, forgot-password email reset, persistent login sessions, protected route gating, and clean error handling.
- **Real-Time Cloud Firestore Operations**:
  - Live `onSnapshot` listeners across Dashboard, Customers, Vehicles, and Bookings.
  - **Transactional Inventory Management (`runTransaction`)** with a `stockDeducted` guard so confirming or cancelling bookings updates vehicle stock atomically without duplicate deductions or restocks.
- **Luxury UI & Productivity Tools**:
  - Obsidian Black, Pure White, and Metallic Crimson Red theme with **Dark / Light Mode** toggle.
  - Search, multi-criteria filtering, sorting, pagination, CSV export, confirmation modals, toast notifications, Indian Rupee (`₹`) formatting, printable booking receipts, and a custom `404.html` page.

---

## Project Folder Structure

```text
automobile-showroom/
├── index.html
├── login.html
├── signup.html
├── dashboard.html
├── customers.html
├── vehicles.html
├── bookings.html
├── profile.html
├── 404.html
├── css/
│   ├── style.css
│   ├── auth.css
│   └── dashboard.css
├── js/
│   ├── firebase-config.js
│   ├── auth.js
│   ├── dashboard.js
│   ├── customers.js
│   ├── vehicles.js
│   ├── bookings.js
│   └── profile.js
├── assets/
│   └── images/
├── firestore.rules
├── firestore.indexes.json
├── firebase.json
└── README.md
```

---

## Step-by-Step Firebase Setup

1. **Create a Firebase Project**
   - Go to [Firebase Console](https://console.firebase.google.com/) and click **Add project**.
   - Enter a project name (e.g., `apex-luxury-motors`) and complete project creation.

2. **Enable Firebase Authentication**
   - In the left sidebar, open **Build > Authentication > Get started**.
   - Under **Sign-in method**, enable **Email/Password** and click **Save**.

3. **Create Cloud Firestore Database**
   - Open **Build > Firestore Database > Create database**.
   - Choose your region (e.g., `asia-south1` for Mumbai) and start in **production mode** (you will deploy `firestore.rules` in step 6).

4. **Register Web App & Add Config**
   - Go to **Project Settings (gear icon) > General > Your apps > Web (`</>`)**.
   - Register an app nickname and copy the `firebaseConfig` object.
   - Open [`js/firebase-config.js`](js/firebase-config.js) and replace the placeholder values inside `firebaseConfig`:
     ```js
     export const firebaseConfig = {
       apiKey: '...',
       authDomain: '...',
       projectId: '...',
       storageBucket: '...',
       messagingSenderId: '...',
       appId: '...'
     };
     ```

5. **Configure Your First Administrator (Secure Method)**
   - Client-side sign-up always assigns `role: "customer"` and Firestore Security Rules block users from elevating their own role.
   - To create your first administrator:
     1. Run the app locally and register an account via `signup.html`.
     2. Open **Firebase Console > Firestore Database > Data**.
     3. Open the `users` collection and select your newly created user document (matching your Firebase Auth UID).
     4. Edit the `role` field from `"customer"` to `"admin"` and click **Update**.
   - Refresh `dashboard.html` — you now have full Administrator access!

6. **Load Sample Vehicle Inventory**
   - Once signed in as an Administrator, click **Load Sample Vehicles** on `dashboard.html` (or **Load Sample Data** on `vehicles.html`) to populate Firestore with 6 pre-configured luxury vehicles.

---

## Running Locally

Because this project uses native ES Modules (`<script type="module">`), serve the folder over HTTP rather than opening files directly via `file://`.

Using Node.js:
```bash
npx serve .
```

Or using Python 3:
```bash
python -m http.server 5500
```

Or using Firebase CLI local hosting emulator:
```bash
npm install -g firebase-tools
firebase login
firebase init # Select Firestore & Hosting, keep existing firestore.rules and firebase.json
firebase emulators:start
```

Then open `http://localhost:5500` (or the port printed in your terminal).

---

## Deploying to Firebase Hosting & Firestore

1. Install and authenticate the Firebase CLI if you haven't already:
   ```bash
   npm install -g firebase-tools
   firebase login
   ```
2. Associate the directory with your Firebase project:
   ```bash
   firebase use --add
   ```
3. Deploy Firestore rules, indexes, and Hosting files together:
   ```bash
   firebase deploy
   ```
   Or deploy only rules/hosting individually:
   ```bash
   firebase deploy --only firestore
   firebase deploy --only hosting
   ```
