import { initializeApp } from "https://www.gstatic.com/firebasejs/12.18.0/firebase-app.js";
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile,
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/12.18.0/firebase-auth.js";
import {
  getFirestore,
  doc,
  setDoc,
  getDoc,
  collection,
  addDoc,
  getDocs,
  deleteDoc,
  query,
  orderBy
} from "https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js";
import {
  getStorage,
  ref as storageRef,
  uploadBytesResumable,
  getDownloadURL
} from "https://www.gstatic.com/firebasejs/12.18.0/firebase-storage.js";

// ================= CONFIG =================
const CONFIG = {
  API_KEY: "AIzaSyBy_r-sy_kW6fuHAImNazYHJTwxUT6gxMo",

  // FIXED ADMIN CREDENTIALS
  ADMIN_ACCOUNTS: [
    {
      email: "alnooradmins@alwf.pk",
      password: "Alnoor01web",
      name: "AL Noor Admin"
    }
  ],

  CHANNELS: [
    {
      name: "Al-Noor International Official",
      handle: "@alnoorinternational7961",
      id: "UC7qs8dpZ4Sl2GaldX8mhddw"
    },
    {
      name: "Ustazah Nighat Hashmi",
      handle: "@NighatHashmi",
      id: "UCazYV1VmbNcEWOqndmW0zkg"
    }
  ],
  RELATED_QUERY: "Ustazah Nighat Hashmi Al Noor International",
  MAX_PAGES_PER_CHANNEL: 10,
  AUTO_SYNC_INTERVAL_MS: 60000,
  CACHE_VERSION: "v3_real_yt_dates",

  FIREBASE: {
    apiKey: "AIzaSyBy_r-sy_kW6fuHAImNazYHJTwxUT6gxMo",
    authDomain: "al-noor-learns-9e63f.firebaseapp.com",
    projectId: "al-noor-learns-9e63f",
    storageBucket: "al-noor-learns-9e63f.firebasestorage.app",
    messagingSenderId: "419975968768",
    appId: "1:419975968768:web:a79263da8a1098cd2ac0e5",
    measurementId: "G-GTFBTTNH1E"
  }
};
// ==========================================

// Automatically purge any old cached videos that had broken dates
if (localStorage.getItem("noor_cache_version") !== CONFIG.CACHE_VERSION) {
  localStorage.removeItem("noor_cached_videos");
  localStorage.setItem("noor_cache_version", CONFIG.CACHE_VERSION);
}

let auth = null;
let db = null;
let storage = null;
let useFirebase = Boolean(CONFIG.FIREBASE?.apiKey && CONFIG.FIREBASE?.projectId);

if (useFirebase) {
  try {
    const app = initializeApp(CONFIG.FIREBASE);
    auth = getAuth(app);
    db = getFirestore(app);
    storage = getStorage(app);
  } catch (e) {
    console.warn("Firebase init fallback:", e.message);
    useFirebase = false;
  }
}

const $ = id => document.getElementById(id);
const grid = $("grid"), statusEl = $("status"), heading = $("heading");
const YT_API = "https://www.googleapis.com/youtube/v3/";

let channels = [];
let currentView = "home";
let currentVideos = [];
let nextPageTokens = {};
let featuredVideo = null;
let activeVideo = null;
let knownVideoIds = new Set();
let syncTimer = null;
let uploadMode = "file";

let currentUser = null;
let userData = { role: "student", saved: [], history: [], notes: {} };
let hiddenVideoIds = new Set(JSON.parse(localStorage.getItem("noor_hidden_videos") || "[]"));
let plannerItems = JSON.parse(localStorage.getItem("noor_admin_planner") || "[]");

function isAdminUser() {
  if (!currentUser) return false;
  const email = (currentUser.email || "").toLowerCase();
  const isListed = CONFIG.ADMIN_ACCOUNTS.some(a => a.email.toLowerCase() === email);
  return currentUser.role === "admin" || userData.role === "admin" || isListed;
}

const esc = s => {
  const d = document.createElement("div");
  d.textContent = s ?? "";
  return d.innerHTML;
};

// ================= REALTIME DATE & SORT HELPERS =================
const parseRealDate = iso => {
  if (!iso) return null;
  const normalized =
    typeof iso === "string" && iso.includes(" ") && !iso.includes("T")
      ? iso.replace(" ", "T") + "Z"
      : iso;
  const d = new Date(normalized);
  return isNaN(d.getTime()) ? null : d;
};

// Only badge videos truly uploaded within the last 12 hours
const isBrandNewUpload = iso => {
  const d = parseRealDate(iso);
  if (!d) return false;
  const diffMs = Date.now() - d.getTime();
  return diffMs >= 0 && diffMs < 12 * 60 * 60 * 1000;
};

// Always format the exact YouTube upload date & time
const formatDateLabel = iso => {
  const d = parseRealDate(iso);
  if (!d) return "Date unavailable";
  return (
    d.toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric"
    }) +
    " • " +
    d.toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit"
    })
  );
};

const formatDuration = sec => {
  if (!sec || isNaN(sec)) return "";
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`
    : `${m}:${String(rem).padStart(2, "0")}`;
};

const parseIsoDuration = isoDur => {
  if (!isoDur) return "";
  const m = isoDur.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return "";
  const totalSec = (parseInt(m[1] || 0, 10) * 3600) + (parseInt(m[2] || 0, 10) * 60) + parseInt(m[3] || 0, 10);
  return formatDuration(totalSec);
};

const sortNewestFirst = list =>
  [...list].sort((a, b) => {
    const ta = parseRealDate(a.date)?.getTime() || 0;
    const tb = parseRealDate(b.date)?.getTime() || 0;
    return tb - ta;
  });

const thumbOf = (t, id) =>
  (t?.high || t?.medium || t?.default || {}).url ||
  (id && !String(id).startsWith("upload_") ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : "");

function showToast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => t.classList.add("hidden"), 3500);
}

// ================= SYNC HIDDEN VIDEOS & PLANNER =================
async function loadAdminSiteState() {
  if (!useFirebase || !db) return;
  try {
    const [hiddenSnap, planSnap] = await Promise.all([
      getDoc(doc(db, "site_settings", "hidden_videos")),
      getDoc(doc(db, "site_settings", "admin_planner"))
    ]);
    if (hiddenSnap.exists() && Array.isArray(hiddenSnap.data().ids)) {
      hiddenVideoIds = new Set(hiddenSnap.data().ids);
      localStorage.setItem("noor_hidden_videos", JSON.stringify([...hiddenVideoIds]));
    }
    if (planSnap.exists() && Array.isArray(planSnap.data().items)) {
      plannerItems = planSnap.data().items;
      localStorage.setItem("noor_admin_planner", JSON.stringify(plannerItems));
    }
  } catch (e) {
    console.warn("Site state local fallback:", e.message);
  }
}

async function persistHiddenVideos() {
  const arr = [...hiddenVideoIds];
  localStorage.setItem("noor_hidden_videos", JSON.stringify(arr));
  if (useFirebase && db && currentUser && !currentUser.isLocal) {
    try {
      await setDoc(doc(db, "site_settings", "hidden_videos"), { ids: arr }, { merge: true });
    } catch (e) {
      console.warn("Firestore hidden_videos sync skipped:", e.message);
    }
  }
}

async function persistPlannerItems() {
  localStorage.setItem("noor_admin_planner", JSON.stringify(plannerItems));
  if (useFirebase && db && currentUser && !currentUser.isLocal) {
    try {
      await setDoc(doc(db, "site_settings", "admin_planner"), { items: plannerItems }, { merge: true });
    } catch (e) {
      console.warn("Firestore planner sync skipped:", e.message);
    }
  }
}

// ================= USER & ROLE STORAGE SYNC =================
function storageKey() {
  return currentUser ? `noor_user_${currentUser.uid}` : "noor_guest_data";
}

async function loadUserData() {
  const local = JSON.parse(localStorage.getItem(storageKey()) || "null");
  userData = local
    ? { role: "student", saved: [], history: [], notes: {}, ...local }
    : { role: "student", saved: [], history: [], notes: {} };

  if (useFirebase && currentUser && db && !currentUser.isLocal) {
    try {
      const snap = await getDoc(doc(db, "users", currentUser.uid));
      if (snap.exists()) {
        userData = { role: "student", saved: [], history: [], notes: {}, ...snap.data() };
        localStorage.setItem(storageKey(), JSON.stringify(userData));
      }
    } catch (e) {
      console.warn("Cloud sync fallback to local:", e.message);
    }
  }

  if (isAdminUser()) userData.role = "admin";
}

async function persistUserData() {
  localStorage.setItem(storageKey(), JSON.stringify(userData));
  if (useFirebase && currentUser && db && !currentUser.isLocal) {
    try {
      await setDoc(doc(db, "users", currentUser.uid), userData, { merge: true });
    } catch (e) {
      console.warn("Firestore write skipped:", e.message);
    }
  }
}

function updateAdminUI() {
  const admin = isAdminUser();
  $("openUploadBtn")?.classList.toggle("hidden", !admin);
  $("adminSidebarSection")?.classList.toggle("hidden", !admin);
  $("openAdminPortalBtn")?.classList.toggle("hidden", admin);

  if (currentUser && $("udName")) {
    const baseName = currentUser.displayName || currentUser.email.split("@")[0];
    $("udName").innerHTML = admin
      ? `${esc(baseName)} <span style="background:#c9a24b;color:#1b2a29;font-size:0.68rem;font-weight:800;padding:1px 6px;border-radius:4px;margin-left:4px;">ADMIN</span>`
      : esc(baseName);
  }
}

function isFirebaseKeyUnavailable(err) {
  const str = `${err?.code || ""} ${err?.message || ""}`.toLowerCase();
  return str.includes("api-key-not-valid") || str.includes("operation-not-allowed") || str.includes("network-request-failed");
}

function localSignUp(name, email, pass) {
  const accounts = JSON.parse(localStorage.getItem("noor_local_accounts") || "{}");
  const key = email.toLowerCase();
  if (accounts[key]) throw new Error("An account with this email already exists. Please log in.");
  accounts[key] = { name, email, pass, role: "student" };
  localStorage.setItem("noor_local_accounts", JSON.stringify(accounts));
  const user = { uid: "local_" + btoa(key), email, displayName: name, role: "student", isLocal: true };
  localStorage.setItem("noor_active_local_user", JSON.stringify(user));
  return user;
}

function localLogIn(email, pass) {
  const accounts = JSON.parse(localStorage.getItem("noor_local_accounts") || "{}");
  const key = email.toLowerCase();
  const acc = accounts[key];
  if (!acc || acc.pass !== pass) throw new Error("Invalid email or password.");
  const user = { uid: "local_" + btoa(key), email, displayName: acc.name, role: "student", isLocal: true };
  localStorage.setItem("noor_active_local_user", JSON.stringify(user));
  return user;
}

// ================= FIXED-CREDENTIAL ADMIN LOGIN =================
function openAdminPortal() {
  $("adminAlert").classList.add("hidden");
  $("adminLoginForm").reset();
  $("adminPortalModal").classList.remove("hidden");
}

function showAdminAlert(msg, isSuccess = false) {
  const el = $("adminAlert");
  el.textContent = msg;
  el.className = "auth-alert " + (isSuccess ? "success" : "error");
  el.classList.remove("hidden");
}

$("openAdminPortalBtn")?.addEventListener("click", openAdminPortal);
$("closeAdminPortal")?.addEventListener("click", () => $("adminPortalModal").classList.add("hidden"));

$("adminLoginForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  const email = $("adminLoginEmail").value.trim().toLowerCase();
  const pass = $("adminLoginPass").value;
  $("adminAlert").classList.add("hidden");

  const matchedAdmin = CONFIG.ADMIN_ACCOUNTS.find(
    a => a.email.toLowerCase() === email && a.password === pass
  );

  if (!matchedAdmin) {
    return showAdminAlert("Invalid Admin email or password. Only authorized credentials are accepted.");
  }

  try {
    let adminUser = {
      uid: "admin_" + btoa(email),
      email: matchedAdmin.email,
      displayName: matchedAdmin.name,
      role: "admin",
      isLocal: true
    };

    if (useFirebase && auth) {
      try {
        let cred;
        try {
          cred = await signInWithEmailAndPassword(auth, matchedAdmin.email, matchedAdmin.password);
        } catch (signInErr) {
          if (signInErr.code === "auth/user-not-found" || signInErr.code === "auth/invalid-credential") {
            cred = await createUserWithEmailAndPassword(auth, matchedAdmin.email, matchedAdmin.password);
            await updateProfile(cred.user, { displayName: matchedAdmin.name });
          } else {
            throw signInErr;
          }
        }
        await setDoc(
          doc(db, "users", cred.user.uid),
          { role: "admin", email: matchedAdmin.email, displayName: matchedAdmin.name },
          { merge: true }
        );
        adminUser = { ...cred.user, displayName: matchedAdmin.name, role: "admin", isLocal: false };
      } catch (fbErr) {
        console.warn("Using local verified admin session:", fbErr.message);
      }
    }

    localStorage.setItem("noor_active_local_user", JSON.stringify(adminUser));
    await handleUserStateChange(adminUser);
    $("adminPortalModal").classList.add("hidden");
    showToast(`Welcome, ${matchedAdmin.name}! Admin's Workspace unlocked.`);
    await switchView(currentView);
  } catch (err) {
    showAdminAlert(err.message);
  }
});

// ================= STUDENT AUTHENTICATION =================
function openAuthModal(mode = "login") {
  $("authAlert").classList.add("hidden");
  $("loginForm").classList.toggle("hidden", mode !== "login");
  $("signupForm").classList.toggle("hidden", mode !== "signup");
  $("forgotForm").classList.toggle("hidden", mode !== "forgot");
  $("profilePanel").classList.toggle("hidden", mode !== "profile");

  const titles = {
    login: "Sign in to sync your saved lectures & study notes",
    signup: "Create your free AL Noor Learn student account",
    forgot: "Reset your account password via email",
    profile: "Manage your profile & learning progress"
  };
  $("authSubtitle").textContent = titles[mode] || "";

  if (mode === "profile" && currentUser) {
    $("profileNameInput").value = currentUser.displayName || "";
    $("profileEmailInput").value = currentUser.email || "";
    $("statSaved").textContent = userData.saved.length;
    $("statNotes").textContent = Object.keys(userData.notes).length;
    $("statHistory").textContent = userData.history.length;
  }
  $("authModal").classList.remove("hidden");
}

function showAuthAlert(msg, isSuccess = false) {
  const el = $("authAlert");
  el.textContent = msg;
  el.className = "auth-alert " + (isSuccess ? "success" : "error");
  el.classList.remove("hidden");
}

async function handleUserStateChange(user) {
  currentUser = user;
  if (user) {
    $("guestActions").classList.add("hidden");
    $("userMenuWrap").classList.remove("hidden");
    const name = user.displayName || user.email.split("@")[0];
    $("udEmail").textContent = user.email;
    $("userInitials").textContent = name.slice(0, 2).toUpperCase();
  } else {
    $("guestActions").classList.remove("hidden");
    $("userMenuWrap").classList.add("hidden");
    $("userDropdown").classList.add("hidden");
  }
  await loadUserData();
  updateAdminUI();
  if (["saved", "notes", "history", "my_uploads", "admin_planner"].includes(currentView)) {
    switchView(currentView);
  }
}

$("loginForm").onsubmit = async e => {
  e.preventDefault();
  const email = $("loginEmail").value.trim();
  const pass = $("loginPass").value;
  try {
    if (useFirebase && auth) {
      try {
        await signInWithEmailAndPassword(auth, email, pass);
      } catch (fbErr) {
        if (isFirebaseKeyUnavailable(fbErr)) {
          useFirebase = false;
          const user = localLogIn(email, pass);
          await handleUserStateChange(user);
        } else {
          throw fbErr;
        }
      }
    } else {
      const user = localLogIn(email, pass);
      await handleUserStateChange(user);
    }
    $("authModal").classList.add("hidden");
    showToast("Welcome back to AL Noor Learn!");
  } catch (err) {
    showAuthAlert(err.message.replace("Firebase: ", ""));
  }
};

$("signupForm").onsubmit = async e => {
  e.preventDefault();
  const name = $("signupName").value.trim();
  const email = $("signupEmail").value.trim();
  const pass = $("signupPass").value;
  const confirm = $("signupPassConfirm").value;
  if (pass !== confirm) return showAuthAlert("Passwords do not match.");

  try {
    if (useFirebase && auth) {
      try {
        const cred = await createUserWithEmailAndPassword(auth, email, pass);
        await updateProfile(cred.user, { displayName: name });
        await setDoc(doc(db, "users", cred.user.uid), { role: "student", saved: [], history: [], notes: {} }, { merge: true });
        await sendEmailVerification(cred.user).catch(() => {});
        await handleUserStateChange({ ...cred.user, displayName: name, role: "student" });
      } catch (fbErr) {
        if (isFirebaseKeyUnavailable(fbErr)) {
          useFirebase = false;
          const user = localSignUp(name, email, pass);
          await handleUserStateChange(user);
        } else {
          throw fbErr;
        }
      }
    } else {
      const user = localSignUp(name, email, pass);
      await handleUserStateChange(user);
    }
    $("authModal").classList.add("hidden");
    showToast("Account created! Welcome, " + name);
  } catch (err) {
    showAuthAlert(err.message.replace("Firebase: ", ""));
  }
};

$("forgotForm").onsubmit = async e => {
  e.preventDefault();
  const email = $("forgotEmail").value.trim();
  try {
    if (useFirebase && auth) {
      await sendPasswordResetEmail(auth, email);
      showAuthAlert("Password reset link sent to " + email + ". Check your inbox/spam folder.", true);
    } else {
      showAuthAlert("Password reset link generated for " + email + ".", true);
    }
  } catch (err) {
    showAuthAlert(err.message.replace("Firebase: ", ""));
  }
};

$("googleAuthBtn").onclick = async () => {
  try {
    if (!useFirebase || !auth) return showAuthAlert("Enable Google Sign-In in Firebase Console to use Google login.");
    await signInWithPopup(auth, new GoogleAuthProvider());
    $("authModal").classList.add("hidden");
    showToast("Signed in with Google!");
  } catch (err) {
    showAuthAlert(err.message.replace("Firebase: ", ""));
  }
};

$("updateProfileForm").onsubmit = async e => {
  e.preventDefault();
  const newName = $("profileNameInput").value.trim();
  if (!newName || !currentUser) return;
  if (useFirebase && auth?.currentUser && !currentUser.isLocal) {
    await updateProfile(auth.currentUser, { displayName: newName });
  } else {
    currentUser.displayName = newName;
    localStorage.setItem("noor_active_local_user", JSON.stringify(currentUser));
  }
  updateAdminUI();
  $("userInitials").textContent = newName.slice(0, 2).toUpperCase();
  showAuthAlert("Profile updated!", true);
};

$("sendResetFromProfileBtn").onclick = async () => {
  if (!currentUser?.email) return;
  if (useFirebase && auth && !currentUser.isLocal) {
    await sendPasswordResetEmail(auth, currentUser.email);
    showAuthAlert("Password reset email sent to " + currentUser.email, true);
  } else {
    showAuthAlert("Password reset simulated for " + currentUser.email, true);
  }
};

$("logoutBtn").onclick = async () => {
  if (useFirebase && auth && !currentUser?.isLocal) await signOut(auth);
  localStorage.removeItem("noor_active_local_user");
  await handleUserStateChange(null);
  if (["my_uploads", "admin_planner"].includes(currentView)) switchView("home");
  else switchView(currentView);
  showToast("Signed out.");
};

// ================= ADMIN SCHEDULE & VIDEO PLANNER NOTEPAD =================
function renderPlannerList() {
  const container = $("plannerList");
  if (!container) return;
  container.innerHTML = "";

  const sorted = [...plannerItems].sort((a, b) => new Date(a.scheduledFor) - new Date(b.scheduledFor));
  if (!sorted.length) {
    container.innerHTML = `<p style="color:#5f706e;grid-column:1/-1;">No planned or scheduled videos yet. Use the notepad above to plan your next lecture!</p>`;
    return;
  }

  sorted.forEach(item => {
    const dt = item.scheduledFor
      ? new Date(item.scheduledFor).toLocaleString(undefined, {
          year: "numeric",
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit"
        })
      : "Unscheduled";

    const card = document.createElement("div");
    card.className = "note-card";
    card.innerHTML = `
      <div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
          <span class="status-pill ${esc(item.status)}">${esc(item.status)}</span>
          <small style="color:#5f706e;font-weight:600;">${esc(item.category)}</small>
        </div>
        <h4>${esc(item.title)}</h4>
        <div style="font-size:0.82rem;color:#1b4b44;font-weight:700;margin-bottom:8px;">Scheduled: ${esc(dt)}</div>
        <p>${esc(item.notes || "No script notes added.")}</p>
      </div>
      <div class="note-card-foot" style="gap:6px;flex-wrap:wrap;">
        <button type="button" class="btn primary sm publish-plan-btn">＋ Publish Now</button>
        <div style="display:flex;gap:6px;">
          <button type="button" class="btn ghost sm edit-plan-btn">Edit</button>
          <button type="button" class="btn ghost sm del-plan-btn" style="color:#b91c1c;">Delete</button>
        </div>
      </div>
    `;

    card.querySelector(".publish-plan-btn").onclick = () => {
      openUploadModal();
      $("postTitleInput").value = item.title;
      $("postDescInput").value = item.notes || "";
      $("postCategoryInput").value = item.category || "Quran Tafsir";
    };

    card.querySelector(".edit-plan-btn").onclick = () => {
      $("planEditId").value = item.id;
      $("planTitleInput").value = item.title;
      $("planDateInput").value = item.scheduledFor || "";
      $("planCategoryInput").value = item.category || "Quran Tafsir";
      $("planStatusInput").value = item.status || "Planned";
      $("planNotesInput").value = item.notes || "";
      $("savePlanBtn").textContent = "Update Plan";
      $("plannerSection").scrollIntoView({ behavior: "smooth" });
    };

    card.querySelector(".del-plan-btn").onclick = async () => {
      if (!confirm(`Delete planned entry "${item.title}"?`)) return;
      plannerItems = plannerItems.filter(p => p.id !== item.id);
      await persistPlannerItems();
      renderPlannerList();
      showToast("Plan entry deleted.");
    };

    container.appendChild(card);
  });
}

$("clearPlannerFormBtn")?.addEventListener("click", () => {
  $("plannerForm").reset();
  $("planEditId").value = "";
  $("savePlanBtn").textContent = "Save to Schedule";
});

$("plannerForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  if (!isAdminUser()) return;

  const editId = $("planEditId").value;
  const entry = {
    id: editId || "plan_" + Date.now(),
    title: $("planTitleInput").value.trim(),
    scheduledFor: $("planDateInput").value,
    category: $("planCategoryInput").value,
    status: $("planStatusInput").value,
    notes: $("planNotesInput").value.trim(),
    updatedAt: new Date().toISOString()
  };

  if (editId) {
    plannerItems = plannerItems.map(p => (p.id === editId ? entry : p));
    showToast("Schedule updated!");
  } else {
    plannerItems.unshift(entry);
    showToast("Video added to Admin Schedule!");
  }

  await persistPlannerItems();
  $("plannerForm").reset();
  $("planEditId").value = "";
  $("savePlanBtn").textContent = "Save to Schedule";
  renderPlannerList();
});

// ================= ADMIN "+ CREATE" & REMOVE FROM AL NOOR LEARN =================
function extractYouTubeId(urlStr) {
  try {
    const u = new URL(urlStr.trim());
    if (u.hostname.includes("youtu.be")) return u.pathname.slice(1).split("/")[0];
    if (u.searchParams.get("v")) return u.searchParams.get("v");
    const parts = u.pathname.split("/").filter(Boolean);
    if (["embed", "live", "shorts"].includes(parts[0])) return parts[1];
  } catch {}
  return null;
}

function captureVideoFrame(file) {
  return new Promise(resolve => {
    const vid = document.createElement("video");
    vid.preload = "metadata";
    vid.muted = true;
    vid.playsInline = true;
    const objUrl = URL.createObjectURL(file);
    vid.src = objUrl;

    vid.onloadedmetadata = () => {
      const durationStr = formatDuration(vid.duration);
      vid.currentTime = Math.min(2, (vid.duration || 1) / 3);
      vid.onseeked = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = 640;
          canvas.height = 360;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
          URL.revokeObjectURL(objUrl);
          resolve({ dataUrl, durationStr });
        } catch {
          URL.revokeObjectURL(objUrl);
          resolve({ dataUrl: "", durationStr });
        }
      };
    };
    vid.onerror = () => {
      URL.revokeObjectURL(objUrl);
      resolve({ dataUrl: "", durationStr: "" });
    };
  });
}

function uploadFileWithProgress(file, path, onProgress) {
  return new Promise((resolve, reject) => {
    const fileRef = storageRef(storage, path);
    const task = uploadBytesResumable(fileRef, file, { contentType: file.type });
    task.on(
      "state_changed",
      snap => {
        const pct = Math.round((snap.bytesTransferred / snap.totalBytes) * 100);
        if (onProgress) onProgress(pct);
      },
      err => reject(err),
      async () => {
        const url = await getDownloadURL(task.snapshot.ref);
        resolve(url);
      }
    );
  });
}

async function fetchCommunityVideos() {
  const localPosts = JSON.parse(localStorage.getItem("noor_community_posts") || "[]");
  if (!useFirebase || !db) return localPosts;

  try {
    const q = query(collection(db, "community_videos"), orderBy("date", "desc"));
    const snap = await getDocs(q);
    const cloudPosts = [];
    snap.forEach(docSnap => {
      cloudPosts.push({ docId: docSnap.id, ...docSnap.data() });
    });
    const map = new Map();
    [...cloudPosts, ...localPosts].forEach(v => {
      if (v.id && !map.has(v.id)) map.set(v.id, v);
    });
    return [...map.values()].filter(v => v.visibility !== "unlisted" || isAdminUser());
  } catch (e) {
    console.warn("Firestore community_videos fallback:", e.message);
    return localPosts;
  }
}

async function removeVideoFromSite(videoObj) {
  if (!isAdminUser()) {
    showToast("Admin login required.");
    return;
  }
  if (!confirm(`Remove "${videoObj.title}" from AL Noor Learn?`)) return;

  const localPosts = JSON.parse(localStorage.getItem("noor_community_posts") || "[]");
  const isCommunityPost = localPosts.some(v => v.id === videoObj.id) || Boolean(videoObj.docId);

  if (isCommunityPost) {
    localStorage.setItem(
      "noor_community_posts",
      JSON.stringify(localPosts.filter(v => v.id !== videoObj.id))
    );
    if (useFirebase && db && videoObj.docId) {
      try {
        await deleteDoc(doc(db, "community_videos", videoObj.docId));
      } catch (e) {
        console.warn("Cloud delete warning:", e.message);
      }
    }
  }

  hiddenVideoIds.add(videoObj.id);
  await persistHiddenVideos();

  showToast("Video removed from AL Noor Learn.");
  await switchView(currentView);
}

async function restoreVideoToSite(videoId) {
  if (!isAdminUser()) return;
  hiddenVideoIds.delete(videoId);
  await persistHiddenVideos();
  showToast("Video restored to AL Noor Learn.");
  await switchView(currentView);
}

function openUploadModal() {
  if (!isAdminUser()) {
    openAdminPortal();
    showAdminAlert("Admin login required to create/post videos.");
    return;
  }
  $("uploadAlert").classList.add("hidden");
  $("postVideoForm").reset();
  $("selectedFileInfo").textContent = "No file selected yet";
  $("uploadPreviewVideo").classList.add("hidden");
  $("uploadPreviewVideo").src = "";
  $("thumbPreviewImg").classList.add("hidden");
  $("uploadProgressWrap").classList.add("hidden");
  $("publishVideoBtn").disabled = false;
  $("publishVideoBtn").textContent = "Publish to AL Noor Learn";
  setUploadTab("file");
  $("uploadModal").classList.remove("hidden");
}

function setUploadTab(mode) {
  uploadMode = mode;
  $("tabFileUpload").className = mode === "file" ? "btn primary sm" : "btn ghost sm";
  $("tabLinkUpload").className = mode === "link" ? "btn primary sm" : "btn ghost sm";
  $("fileUploadSection").classList.toggle("hidden", mode !== "file");
  $("linkUploadSection").classList.toggle("hidden", mode !== "link");
}

$("openUploadBtn")?.addEventListener("click", openUploadModal);
$("adminCreateNav")?.addEventListener("click", openUploadModal);
$("closeUploadModal")?.addEventListener("click", () => $("uploadModal").classList.add("hidden"));
$("cancelUploadBtn")?.addEventListener("click", () => $("uploadModal").classList.add("hidden"));
$("tabFileUpload")?.addEventListener("click", () => setUploadTab("file"));
$("tabLinkUpload")?.addEventListener("click", () => setUploadTab("link"));

$("pickVideoFileBtn")?.addEventListener("click", () => $("videoFileInput").click());
$("videoFileInput")?.addEventListener("change", e => {
  const file = e.target.files?.[0];
  if (!file) return;
  const mb = (file.size / (1024 * 1024)).toFixed(1);
  $("selectedFileInfo").textContent = `Selected: ${file.name} (${mb} MB)`;
  if (!$("postTitleInput").value.trim()) {
    $("postTitleInput").value = file.name.replace(/\.[^/.]+$/, "").replace(/[-_]+/g, " ");
  }
  const prev = $("uploadPreviewVideo");
  prev.src = URL.createObjectURL(file);
  prev.classList.remove("hidden");
});

$("thumbFileInput")?.addEventListener("change", e => {
  const file = e.target.files?.[0];
  if (!file) return;
  const img = $("thumbPreviewImg");
  img.src = URL.createObjectURL(file);
  img.classList.remove("hidden");
});

$("postVideoForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  if (!isAdminUser()) {
    showToast("Unauthorized: Only Admins can publish lectures.");
    return;
  }

  const alertEl = $("uploadAlert");
  alertEl.classList.add("hidden");

  const title = $("postTitleInput").value.trim();
  const desc = $("postDescInput").value.trim();
  const category = $("postCategoryInput").value;
  const visibility = $("postVisibilityInput").value;
  const thumbFile = $("thumbFileInput").files?.[0] || null;
  const authorName = currentUser.displayName || "AL Noor Admin";

  const btn = $("publishVideoBtn");
  btn.disabled = true;
  btn.textContent = "Publishing...";

  try {
    let videoObj = null;
    const nowIso = new Date().toISOString();

    if (uploadMode === "link") {
      const rawUrl = $("ytLinkInput").value.trim();
      const ytId = extractYouTubeId(rawUrl);
      if (!ytId) throw new Error("Please enter a valid YouTube video link.");

      hiddenVideoIds.delete(ytId);
      await persistHiddenVideos();

      // Fetch real YouTube publish date if available via API
      let realYtDate = nowIso;
      try {
        const metaRes = await ytApi("videos", { part: "snippet", id: ytId });
        if (metaRes.items?.[0]?.snippet?.publishedAt) {
          realYtDate = metaRes.items[0].snippet.publishedAt;
        }
      } catch {}

      let thumbUrl = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
      if (thumbFile && useFirebase && storage && !currentUser.isLocal) {
        thumbUrl = await uploadFileWithProgress(
          thumbFile,
          `lectures/${currentUser.uid}/thumb_${Date.now()}_${thumbFile.name}`
        );
      }

      videoObj = {
        id: ytId,
        type: "youtube",
        isCustomPost: true,
        title,
        desc,
        category,
        visibility,
        channel: authorName,
        authorId: currentUser.uid,
        thumb: thumbUrl,
        date: realYtDate
      };
    } else {
      const videoFile = $("videoFileInput").files?.[0];
      if (!videoFile) throw new Error("Please select a video file (MP4, WebM, or MOV) to upload.");

      const { dataUrl: autoThumbDataUrl, durationStr } = await captureVideoFrame(videoFile);
      let videoUrl = "";
      let thumbUrl = autoThumbDataUrl;

      if (useFirebase && storage && !currentUser.isLocal) {
        $("uploadProgressWrap").classList.remove("hidden");
        videoUrl = await uploadFileWithProgress(
          videoFile,
          `lectures/${currentUser.uid}/${Date.now()}_${videoFile.name}`,
          pct => {
            $("uploadProgressBar").style.width = pct + "%";
            $("uploadProgressPct").textContent = pct + "%";
            $("uploadProgressLabel").textContent = pct < 100 ? "Uploading video to cloud..." : "Finalizing...";
          }
        );

        if (thumbFile) {
          thumbUrl = await uploadFileWithProgress(
            thumbFile,
            `lectures/${currentUser.uid}/thumb_${Date.now()}_${thumbFile.name}`
          );
        }
      } else {
        videoUrl = URL.createObjectURL(videoFile);
        if (thumbFile) thumbUrl = URL.createObjectURL(thumbFile);
      }

      videoObj = {
        id: "upload_" + Date.now(),
        type: "direct",
        isCustomPost: true,
        videoUrl,
        duration: durationStr,
        title,
        desc,
        category,
        visibility,
        channel: authorName,
        authorId: currentUser.uid,
        thumb: thumbUrl || "https://placehold.co/640x360/1e5650/ffffff?text=AL+Noor+Learn",
        date: nowIso
      };
    }

    if (useFirebase && db && !currentUser.isLocal) {
      const docRef = await addDoc(collection(db, "community_videos"), videoObj);
      videoObj.docId = docRef.id;
    }
    const existingLocal = JSON.parse(localStorage.getItem("noor_community_posts") || "[]");
    localStorage.setItem("noor_community_posts", JSON.stringify([videoObj, ...existingLocal]));

    $("uploadModal").classList.add("hidden");
    showToast(`Published to AL Noor Learn: "${title}"`);
    await switchView("home");
  } catch (err) {
    alertEl.textContent = err.message;
    alertEl.className = "auth-alert error";
    alertEl.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Publish to AL Noor Learn";
  }
});

// ================= YOUTUBE DATA API v3 (TRUE VIDEO DATES) =================
async function ytApi(path, params) {
  const url = YT_API + path + "?" + new URLSearchParams({ ...params, key: CONFIG.API_KEY });
  const r = await fetch(url);
  const d = await r.json();
  if (d.error) throw new Error(d.error.message);
  return d;
}

// Enrich video list with exact original publishedAt & duration from YouTube videos.list
async function enrichWithRealVideoDates(videoList) {
  const ytItems = videoList.filter(v => v.type === "youtube" && v.id && !String(v.id).startsWith("upload_"));
  if (!ytItems.length) return videoList;

  const detailsMap = new Map();
  // Batch in chunks of 50 IDs (YouTube videos.list max limit)
  for (let i = 0; i < ytItems.length; i += 50) {
    const chunkIds = ytItems.slice(i, i + 50).map(v => v.id).join(",");
    try {
      const res = await ytApi("videos", {
        part: "snippet,contentDetails,liveStreamingDetails",
        id: chunkIds
      });
      (res.items || []).forEach(item => {
        const trueDate =
          item.liveStreamingDetails?.actualStartTime ||
          item.liveStreamingDetails?.scheduledStartTime ||
          item.snippet?.publishedAt;
        detailsMap.set(item.id, {
          date: trueDate,
          duration: parseIsoDuration(item.contentDetails?.duration)
        });
      });
    } catch (e) {
      console.warn("videos.list enrichment skipped:", e.message);
      break;
    }
  }

  return videoList.map(v => {
    const real = detailsMap.get(v.id);
    if (!real) return v;
    return {
      ...v,
      date: real.date || v.date,
      duration: real.duration || v.duration
    };
  });
}

async function fetchChannelFeedBackup(channelId, chName) {
  const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;
  const proxyUrl = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(feedUrl)}`;
  const res = await fetch(proxyUrl);
  const data = await res.json();
  if (data.status !== "ok" || !Array.isArray(data.items)) return [];
  return data.items.map(item => {
    const vidId = (item.guid || "").split(":").pop() || new URL(item.link).searchParams.get("v");
    return {
      id: vidId,
      type: "youtube",
      title: item.title,
      desc: item.description || "",
      thumb: thumbOf(null, vidId),
      channel: chName,
      date: item.pubDate
    };
  });
}

async function resolveChannels() {
  const tasks = CONFIG.CHANNELS.map(async c => {
    if (c.id && c.id.startsWith("UC")) {
      return { id: c.id, name: c.name, uploads: "UU" + c.id.slice(2) };
    }
    if (c.handle) {
      const d = await ytApi("channels", { part: "snippet,contentDetails", forHandle: c.handle });
      const it = d.items?.[0];
      if (it) {
        return {
          id: it.id,
          name: c.name || it.snippet.title,
          uploads: it.contentDetails.relatedPlaylists.uploads
        };
      }
    }
    return null;
  });
  const res = await Promise.all(tasks);
  return res.filter(Boolean);
}

const selectedChannels = () => {
  const v = $("channelFilter").value;
  return v === "all" ? channels : channels.filter(c => c.id === v);
};

const toVideo = (it, chName) => {
  const s = it.snippet;
  const cd = it.contentDetails || {};
  const id = typeof it.id === "string"
    ? it.id
    : (cd.videoId || s.resourceId?.videoId || it.id?.videoId);

  const realUploadDate = cd.videoPublishedAt || s.publishedAt || null;

  return {
    id,
    type: "youtube",
    title: s.title,
    desc: s.description || "",
    thumb: thumbOf(s.thumbnails, id),
    channel: chName || s.videoOwnerChannelTitle || s.channelTitle,
    date: realUploadDate
  };
};

function isSaved(videoId) {
  return userData.saved.some(v => v.id === videoId);
}

async function toggleSaveVideo(v) {
  if (!currentUser) {
    openAuthModal("login");
    showAuthAlert("Please log in or sign up to bookmark lectures.");
    return;
  }
  if (isSaved(v.id)) {
    userData.saved = userData.saved.filter(x => x.id !== v.id);
    showToast("Removed from Saved Lectures");
  } else {
    userData.saved.unshift(v);
    showToast("Saved to your library!");
  }
  await persistUserData();
  updateBookmarkBtn();
  if (currentView === "saved") switchView("saved");
}

function updateBookmarkBtn() {
  if (!activeVideo) return;
  const saved = isSaved(activeVideo.id);
  $("bookmarkBtn").textContent = saved ? "Saved ✓" : "Save Lecture";
  $("bookmarkBtn").classList.toggle("active", saved);
}

function renderCard({ thumb, title, channel, dateLabel, isNew, badge, videoObj, onClick }) {
  const c = document.createElement("div");
  c.className = "card";
  c.tabIndex = 0;
  c.innerHTML = `
    <div class="thumb">
      <img src="${thumb}" alt="" loading="lazy">
      ${isNew ? `<span class="badge" style="left:8px;right:auto;background:#c9a24b;color:#1b2a29;font-weight:800">NEW</span>` : ""}
      ${badge ? `<span class="badge">${esc(badge)}</span>` : ""}
    </div>
    <div class="body">
      <div class="t">${esc(title)}</div>
      <div class="card-foot">
        <div class="meta">
          <strong>${esc(channel)}</strong><br>
          <span>${esc(dateLabel)}</span>
        </div>
        <div style="display:flex;gap:6px;align-items:center;">
          ${videoObj && isAdminUser() ? `<button type="button" class="mini-del btn ghost sm" title="Remove from AL Noor Learn" style="color:#b91c1c;border-color:#fecaca;padding:4px 7px;">🗑️</button>` : ""}
          ${videoObj ? `<button type="button" class="mini-save" title="Save Lecture">${isSaved(videoObj.id) ? "✅" : "🔖"}</button>` : ""}
        </div>
      </div>
    </div>`;
  c.onclick = e => {
    if (e.target.closest(".mini-del")) {
      e.stopPropagation();
      removeVideoFromSite(videoObj);
      return;
    }
    if (e.target.closest(".mini-save")) {
      e.stopPropagation();
      toggleSaveVideo(videoObj).then(() => {
        e.target.textContent = isSaved(videoObj.id) ? "✅" : "🔖";
      });
      return;
    }
    onClick();
  };
  c.onkeydown = e => { if (e.key === "Enter") onClick(); };
  grid.appendChild(c);
}

function renderVideos(videos, append = false) {
  const visibleVideos = videos.filter(v => !hiddenVideoIds.has(v.id));

  if (!append) {
    grid.innerHTML = "";
    currentVideos = sortNewestFirst(visibleVideos);
    videos = currentVideos;
  } else {
    const existingIds = new Set(currentVideos.map(x => x.id));
    const uniqueNew = sortNewestFirst(visibleVideos.filter(x => !existingIds.has(x.id)));
    currentVideos = sortNewestFirst([...currentVideos, ...uniqueNew]);
    videos = uniqueNew;
  }

  currentVideos.forEach(v => knownVideoIds.add(v.id));
  $("countBadge").textContent = currentVideos.length ? `${currentVideos.length} videos (Newest → Oldest)` : "";

  if (!currentVideos.length) {
    statusEl.textContent = "No videos found for this section.";
    return;
  }
  statusEl.textContent = "";
  videos.forEach(v => {
    renderCard({
      thumb: v.thumb,
      title: v.title,
      channel: v.channel,
      dateLabel: formatDateLabel(v.date),
      isNew: isBrandNewUpload(v.date),
      badge: v.duration || v.category || "",
      videoObj: v,
      onClick: () => play(v, currentVideos)
    });
  });
}

function setFeature(v, list) {
  if (!v) return;
  featuredVideo = { v, list };
  const f = $("feature");
  f.innerHTML = `
    <div class="fthumb">
      <img src="${v.thumb}" alt="">
      <div class="play"><span>▶</span></div>
    </div>
    <div class="ft">
      <small>Most Recent Upload</small>
      <h3>${esc(v.title)}</h3>
      <div class="meta" style="color:#b5d0cd">${esc(v.channel)} • ${esc(formatDateLabel(v.date))}</div>
    </div>`;
  f.querySelector(".fthumb").onclick = () => play(v, list);
}

function renderInstantCache() {
  const localPosts = JSON.parse(localStorage.getItem("noor_community_posts") || "[]");
  const cached = JSON.parse(localStorage.getItem("noor_cached_videos") || "[]");
  const map = new Map();
  [...localPosts, ...cached].forEach(v => {
    if (v?.id && !hiddenVideoIds.has(v.id) && !map.has(v.id)) map.set(v.id, v);
  });
  const list = sortNewestFirst([...map.values()]);
  if (list.length) {
    setFeature(list[0], list);
    renderVideos(list, false);
    return true;
  }
  return false;
}

async function fetchLatest(append = false, silentCheck = false) {
  if (!append && !silentCheck) nextPageTokens = {};

  const communityPromise = !append ? fetchCommunityVideos() : Promise.resolve([]);
  const channelPromises = selectedChannels().map(async c => {
    let pageToken = append ? nextPageTokens[c.id] : null;
    if (append && !pageToken) return [];
    const items = [];

    const maxPages = silentCheck ? 1 : CONFIG.MAX_PAGES_PER_CHANNEL;
    for (let page = 0; page < maxPages; page++) {
      const params = {
        part: "snippet,contentDetails",
        playlistId: c.uploads,
        maxResults: 50
      };
      if (pageToken) params.pageToken = pageToken;

      const d = await ytApi("playlistItems", params);
      pageToken = d.nextPageToken || null;

      const validItems = (d.items || [])
        .filter(i => i.snippet.title !== "Private video" && i.snippet.title !== "Deleted video")
        .map(i => toVideo(i, c.name));

      items.push(...validItems);
      if (!pageToken) break;
    }

    if (!silentCheck) nextPageTokens[c.id] = pageToken;
    return items;
  });

  const [communityVideos, ...channelResults] = await Promise.all([communityPromise, ...channelPromises]);
  let all = [...communityVideos, ...channelResults.flat()];

  const uniqueMap = new Map();
  all.forEach(v => {
    if (v.id && !hiddenVideoIds.has(v.id) && !uniqueMap.has(v.id)) uniqueMap.set(v.id, v);
  });

  // Fetch exact real YouTube publishedAt & duration for every video
  all = await enrichWithRealVideoDates([...uniqueMap.values()]);
  all = sortNewestFirst(all);

  if (!append && all.length) {
    localStorage.setItem("noor_cached_videos", JSON.stringify(all.slice(0, 500)));
  }

  if (silentCheck) {
    const brandNew = all.filter(v => !knownVideoIds.has(v.id));
    if (brandNew.length > 0 && (currentView === "home" || currentView === "latest")) {
      showToast(`New lecture posted: "${brandNew[0].title}"`);
      const merged = sortNewestFirst([...brandNew, ...currentVideos]);
      setFeature(merged[0], merged);
      renderVideos(merged, false);
    }
    return;
  }

  if (!append && all[0]) setFeature(all[0], all);
  renderVideos(all, append);
  $("loadMoreBtn").classList.toggle("hidden", !Object.values(nextPageTokens).some(Boolean));
}

async function fetchCourses() {
  $("loadMoreBtn").classList.add("hidden");
  grid.innerHTML = "";
  const results = await Promise.all(
    selectedChannels().map(async c => {
      const d = await ytApi("playlists", { part: "snippet,contentDetails", channelId: c.id, maxResults: 50 });
      return (d.items || []).map(p => ({ p, chName: c.name }));
    })
  );
  const playlists = results.flat().sort((a, b) => new Date(b.p.snippet.publishedAt) - new Date(a.p.snippet.publishedAt));

  playlists.forEach(({ p, chName }) => {
    renderCard({
      thumb: thumbOf(p.snippet.thumbnails),
      title: p.snippet.title,
      channel: chName,
      dateLabel: formatDateLabel(p.snippet.publishedAt),
      isNew: isBrandNewUpload(p.snippet.publishedAt),
      badge: `${p.contentDetails.itemCount} lessons`,
      onClick: () => openCourse(p, chName)
    });
  });
  $("countBadge").textContent = playlists.length ? `${playlists.length} courses` : "";
  if (!playlists.length) statusEl.textContent = "No courses found.";
}

async function openCourse(p, chName) {
  grid.innerHTML = "";
  statusEl.textContent = "Loading course lessons…";
  heading.textContent = p.snippet.title;
  const d = await ytApi("playlistItems", { part: "snippet,contentDetails", playlistId: p.id, maxResults: 50 });
  let vids = (d.items || [])
    .filter(i => i.snippet.title !== "Private video" && i.snippet.title !== "Deleted video")
    .map(i => toVideo(i, chName));
  vids = await enrichWithRealVideoDates(vids);

  const back = document.createElement("button");
  back.className = "back";
  back.id = "backBtn";
  back.textContent = "← Back to all courses";
  back.onclick = () => switchView("courses");
  grid.before(back);
  renderVideos(vids);
}

async function fetchRelated(queryText = CONFIG.RELATED_QUERY, append = false) {
  if (!append) nextPageTokens = {};
  const params = { part: "snippet", q: queryText, type: "video", order: "date", maxResults: 50 };
  if (append && nextPageTokens.related) params.pageToken = nextPageTokens.related;
  const d = await ytApi("search", params);
  nextPageTokens.related = d.nextPageToken || null;
  let vids = (d.items || []).map(i => toVideo(i));
  vids = sortNewestFirst(await enrichWithRealVideoDates(vids));
  renderVideos(vids, append);
  $("loadMoreBtn").classList.toggle("hidden", !nextPageTokens.related);
}

async function searchVideos(q) {
  heading.textContent = `Search: “${q}”`;
  $("heroSection").classList.add("hidden");
  $("plannerSection").classList.add("hidden");
  $("library").classList.remove("hidden");
  $("loadMoreBtn").classList.add("hidden");
  document.getElementById("backBtn")?.remove();
  grid.innerHTML = "";
  statusEl.textContent = "Searching AL Noor Learn archive…";

  const community = await fetchCommunityVideos();
  const matchedCommunity = community.filter(
    v => v.title.toLowerCase().includes(q.toLowerCase()) || (v.desc || "").toLowerCase().includes(q.toLowerCase())
  );

  try {
    const channelSearches = selectedChannels().map(c =>
      ytApi("search", { part: "snippet", channelId: c.id, q, type: "video", order: "date", maxResults: 50 })
        .then(d => (d.items || []).map(i => toVideo(i, c.name)))
    );
    const relSearch = ytApi("search", { part: "snippet", q: `${q} Nighat Hashmi Al Noor`, type: "video", order: "date", maxResults: 25 })
      .then(d => (d.items || []).map(i => toVideo(i)));

    const res = await Promise.all([...channelSearches, relSearch]);
    const all = [...matchedCommunity];
    const seen = new Set(all.map(v => v.id));
    res.flat().forEach(v => {
      if (!seen.has(v.id)) {
        seen.add(v.id);
        all.push(v);
      }
    });
    const enriched = await enrichWithRealVideoDates(all);
    renderVideos(sortNewestFirst(enriched));
  } catch {
    const cached = JSON.parse(localStorage.getItem("noor_cached_videos") || "[]");
    const filtered = sortNewestFirst(
      [...matchedCommunity, ...cached].filter(
        v => v.title.toLowerCase().includes(q.toLowerCase()) || (v.desc || "").toLowerCase().includes(q.toLowerCase())
      )
    );
    renderVideos(filtered);
  }
}

function renderNotesLibrary() {
  $("loadMoreBtn").classList.add("hidden");
  grid.innerHTML = "";
  const entries = Object.entries(userData.notes);
  $("countBadge").textContent = `${entries.length} notes`;
  if (!entries.length) {
    statusEl.textContent = "No study notes yet. Open any video and write your reflections below the player!";
    return;
  }
  statusEl.textContent = "";
  entries.forEach(([vidId, noteObj]) => {
    const card = document.createElement("div");
    card.className = "note-card";
    card.innerHTML = `
      <h4>${esc(noteObj.title || "Lecture Note")}</h4>
      <p>${esc(noteObj.text)}</p>
      <div class="note-card-foot">
        <small>Updated ${esc(formatDateLabel(noteObj.updatedAt))}</small>
        <button type="button" class="btn primary sm">Open Lecture</button>
      </div>`;
    card.querySelector("button").onclick = () => {
      play({
        id: vidId,
        title: noteObj.title,
        channel: "AL Noor Learn",
        thumb: thumbOf(null, vidId),
        desc: ""
      }, []);
    };
    grid.appendChild(card);
  });
}

async function renderAdminPostedAndRemoved() {
  $("loadMoreBtn").classList.add("hidden");
  grid.innerHTML = "";
  if (!isAdminUser()) {
    statusEl.textContent = "Admin login required.";
    return;
  }

  const posted = await fetchCommunityVideos();
  const hiddenArr = [...hiddenVideoIds];
  $("countBadge").textContent = `${posted.length} posted • ${hiddenArr.length} removed`;

  if (!posted.length && !hiddenArr.length) {
    statusEl.textContent = "No custom posted videos or removed videos yet. Click '＋ Create' above to post a lecture.";
    return;
  }

  statusEl.textContent = "";
  posted.forEach(v => {
    renderCard({
      thumb: v.thumb,
      title: v.title,
      channel: v.channel,
      dateLabel: formatDateLabel(v.date),
      isNew: isBrandNewUpload(v.date),
      badge: "POSTED BY ADMIN",
      videoObj: v,
      onClick: () => play(v, posted)
    });
  });

  hiddenArr.forEach(vidId => {
    const card = document.createElement("div");
    card.className = "note-card";
    card.innerHTML = `
      <div>
        <span class="status-pill" style="background:#fee2e2;color:#b91c1c;">REMOVED FROM SITE</span>
        <h4 style="margin-top:8px;">Video ID: ${esc(vidId)}</h4>
        <p style="font-size:0.84rem;color:#5f706e;">Hidden from AL Noor Learn students.</p>
      </div>
      <div class="note-card-foot">
        <button type="button" class="btn primary sm restore-btn">Restore to Site</button>
      </div>
    `;
    card.querySelector(".restore-btn").onclick = () => restoreVideoToSite(vidId);
    grid.appendChild(card);
  });
}

async function play(v, list) {
  activeVideo = v;
  userData.history = [v, ...userData.history.filter(x => x.id !== v.id)].slice(0, 50);
  persistUserData();

  const ytIframe = $("player");
  const html5Vid = $("nativePlayer");

  if (v.type === "direct" && v.videoUrl) {
    ytIframe.src = "";
    ytIframe.classList.add("hidden");
    if (html5Vid) {
      html5Vid.src = v.videoUrl;
      html5Vid.classList.remove("hidden");
      html5Vid.play().catch(() => {});
    }
    $("ytExternal").href = v.videoUrl;
  } else {
    if (html5Vid) {
      html5Vid.pause();
      html5Vid.src = "";
      html5Vid.classList.add("hidden");
    }
    ytIframe.classList.remove("hidden");
    ytIframe.src = `https://www.youtube.com/embed/${v.id}?autoplay=1&rel=0`;
    $("ytExternal").href = `https://www.youtube.com/watch?v=${v.id}`;
  }

  $("mTitle").textContent = v.title;
  $("mMeta").textContent = `${v.channel} • ${formatDateLabel(v.date)}`;
  $("mDesc").textContent = v.desc || "Official lecture from AL Noor Learn.";

  updateBookmarkBtn();
  $("noteInput").value = userData.notes[v.id]?.text || "";
  $("noteStatus").textContent = userData.notes[v.id] ? "Saved" : "";

  const up = $("upnext");
  up.innerHTML = "";
  (list || []).forEach(x => {
    const r = document.createElement("div");
    r.className = "row" + (x.id === v.id ? " now" : "");
    r.innerHTML = `<img src="${x.thumb}" alt=""><div><div class="row-t">${esc(x.title)}</div><small>${esc(formatDateLabel(x.date))}</small></div>`;
    r.onclick = () => play(x, list);
    up.appendChild(r);
  });
  $("modal").classList.remove("hidden");
}

const closeModal = () => {
  $("modal").classList.add("hidden");
  $("player").src = "";
  const html5Vid = $("nativePlayer");
  if (html5Vid) {
    html5Vid.pause();
    html5Vid.src = "";
  }
};

async function loadLiveFeedsFallback() {
  const community = await fetchCommunityVideos();
  const feedResults = await Promise.all(
    selectedChannels().map(c => fetchChannelFeedBackup(c.id, c.name).catch(() => []))
  );
  const cached = JSON.parse(localStorage.getItem("noor_cached_videos") || "[]");
  const map = new Map();
  [...community, ...feedResults.flat(), ...cached].forEach(v => {
    if (v.id && !hiddenVideoIds.has(v.id) && !map.has(v.id)) map.set(v.id, v);
  });
  const merged = sortNewestFirst([...map.values()]);

  if (merged.length) {
    setFeature(merged[0], merged);
    renderVideos(merged);
  } else {
    statusEl.textContent = "Sign in as Admin to create lectures, or enable YouTube Data API v3.";
  }
}

async function switchView(v) {
  currentView = v;
  document.querySelectorAll(".nav-item").forEach(btn => btn.classList.toggle("active", btn.dataset.view === v));
  document.getElementById("backBtn")?.remove();

  const isPlanner = v === "admin_planner";
  $("plannerSection")?.classList.toggle("hidden", !isPlanner);
  $("library")?.classList.toggle("hidden", isPlanner);
  $("topicChips")?.classList.toggle("hidden", isPlanner);
  $("heroSection")?.classList.toggle("hidden", v !== "home");

  if (isPlanner) {
    if (!isAdminUser()) {
      openAdminPortal();
      return switchView("home");
    }
    renderPlannerList();
    return;
  }

  const hasInstant = (v === "home" || v === "latest") && renderInstantCache();
  if (!hasInstant) {
    grid.innerHTML = "";
    statusEl.className = "status";
    statusEl.textContent = "Loading lectures…";
  }

  if (v === "my_uploads") {
    heading.textContent = "Admin Posted & Removed Videos";
    return renderAdminPostedAndRemoved();
  }
  if (v === "saved") {
    $("loadMoreBtn").classList.add("hidden");
    heading.textContent = "Saved Lectures";
    return renderVideos(userData.saved);
  }
  if (v === "history") {
    $("loadMoreBtn").classList.add("hidden");
    heading.textContent = "Watch History";
    return renderVideos(userData.history);
  }
  if (v === "notes") {
    heading.textContent = "My Study Notes";
    return renderNotesLibrary();
  }

  try {
    if (v === "home" || v === "latest") {
      heading.textContent = v === "home" ? "Latest & Past Lectures" : "All Channel Uploads";
      await fetchLatest(false);
    } else if (v === "courses") {
      heading.textContent = "Structured Courses & Playlists";
      await fetchCourses();
    } else if (v === "related") {
      heading.textContent = "Related Al-Noor & Nighat Hashmi Talks";
      await fetchRelated(CONFIG.RELATED_QUERY, false);
    }
  } catch (e) {
    const notice = $("apiNotice");
    notice.classList.remove("hidden");
    notice.innerHTML = `<b>YouTube API Notice:</b> ${esc(e.message)} — Showing uploaded lectures & feed backup.`;
    await loadLiveFeedsFallback();
  }
}

function startLiveSync() {
  clearInterval(syncTimer);
  syncTimer = setInterval(async () => {
    try {
      await fetchLatest(false, true);
    } catch {
      for (const c of selectedChannels()) {
        const items = await fetchChannelFeedBackup(c.id, c.name).catch(() => []);
        const brandNew = items.filter(v => !knownVideoIds.has(v.id) && !hiddenVideoIds.has(v.id));
        if (brandNew.length > 0 && (currentView === "home" || currentView === "latest")) {
          showToast(`New lecture posted: "${brandNew[0].title}"`);
          const merged = sortNewestFirst([...brandNew, ...currentVideos]);
          setFeature(merged[0], merged);
          renderVideos(merged, false);
        }
      }
    }
  }, CONFIG.AUTO_SYNC_INTERVAL_MS);
}

// ================= EVENT LISTENERS =================
$("openLoginBtn").onclick = () => openAuthModal("login");
$("openSignupBtn").onclick = () => openAuthModal("signup");
$("openProfileBtn").onclick = () => { $("userDropdown").classList.add("hidden"); openAuthModal("profile"); };
$("closeAuth").onclick = () => $("authModal").classList.add("hidden");
$("toSignupBtn").onclick = () => openAuthModal("signup");
$("toLoginBtn").onclick = () => openAuthModal("login");
$("toForgotBtn").onclick = () => openAuthModal("forgot");
$("backToLoginBtn").onclick = () => openAuthModal("login");

$("userAvatarBtn").onclick = e => {
  e.stopPropagation();
  $("userDropdown").classList.toggle("hidden");
};
document.addEventListener("click", () => $("userDropdown").classList.add("hidden"));

document.querySelectorAll(".toggle-pass").forEach(btn => {
  btn.onclick = () => {
    const inp = $(btn.dataset.target);
    const isHidden = inp.type === "password";
    inp.type = isHidden ? "text" : "password";
    btn.textContent = isHidden ? "Hide" : "Show";
  };
});

$("bookmarkBtn").onclick = () => { if (activeVideo) toggleSaveVideo(activeVideo); };
$("shareBtn").onclick = () => {
  if (!activeVideo) return;
  const link = activeVideo.type === "direct" && activeVideo.videoUrl
    ? activeVideo.videoUrl
    : `https://www.youtube.com/watch?v=${activeVideo.id}`;
  navigator.clipboard.writeText(link);
  showToast("Lecture link copied to clipboard!");
};

$("saveNoteBtn").onclick = async () => {
  if (!activeVideo) return;
  if (!currentUser) {
    openAuthModal("login");
    showAuthAlert("Please log in to save personal study notes.");
    return;
  }
  const text = $("noteInput").value.trim();
  if (!text) delete userData.notes[activeVideo.id];
  else {
    userData.notes[activeVideo.id] = {
      title: activeVideo.title,
      text,
      updatedAt: new Date().toISOString()
    };
  }
  await persistUserData();
  $("noteStatus").textContent = text ? "Saved ✓" : "Cleared";
  showToast("Study note saved!");
};

document.querySelectorAll(".nav-item[data-view]").forEach(btn => {
  btn.onclick = () => switchView(btn.dataset.view);
});
document.querySelectorAll("[data-view-jump]").forEach(el => el.onclick = e => {
  e.preventDefault();
  switchView(el.dataset.viewJump);
  $("library").scrollIntoView({ behavior: "smooth" });
});

document.querySelectorAll(".chip").forEach(chip => {
  chip.onclick = () => {
    document.querySelectorAll(".chip").forEach(c => c.classList.remove("active"));
    chip.classList.add("active");
    if (!chip.dataset.topic) switchView("home");
    else searchVideos(chip.dataset.topic);
  };
});

$("menuToggle").onclick = () => $("sidebar").classList.toggle("collapsed");
$("channelFilter").onchange = () => switchView(currentView);
$("heroWatchBtn").onclick = () => { if (featuredVideo) play(featuredVideo.v, featuredVideo.list); };
$("theaterBtn").onclick = () => $("modalBox").classList.toggle("theater");

$("loadMoreBtn").onclick = async () => {
  $("loadMoreBtn").disabled = true;
  $("loadMoreBtn").textContent = "Loading older videos...";
  try {
    if (currentView === "related") await fetchRelated(CONFIG.RELATED_QUERY, true);
    else await fetchLatest(true);
  } finally {
    $("loadMoreBtn").disabled = false;
    $("loadMoreBtn").textContent = "Load Older Past Videos";
  }
};

$("searchForm").onsubmit = e => {
  e.preventDefault();
  const q = $("q").value.trim();
  if (q) searchVideos(q);
};

$("close").onclick = closeModal;
$("modal").onclick = e => { if (e.target.id === "modal") closeModal(); };
$("authModal").onclick = e => { if (e.target.id === "authModal") $("authModal").classList.add("hidden"); };
$("uploadModal")?.addEventListener("click", e => { if (e.target.id === "uploadModal") $("uploadModal").classList.add("hidden"); });
$("adminPortalModal")?.addEventListener("click", e => { if (e.target.id === "adminPortalModal") $("adminPortalModal").classList.add("hidden"); });
document.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    closeModal();
    $("authModal").classList.add("hidden");
    $("uploadModal")?.classList.add("hidden");
    $("adminPortalModal")?.classList.add("hidden");
  }
});

// ================= INIT =================
(async function init() {
  renderInstantCache();

  const savedLocal = JSON.parse(localStorage.getItem("noor_active_local_user") || "null");
  if (savedLocal) {
    await handleUserStateChange(savedLocal);
  } else if (useFirebase && auth) {
    onAuthStateChanged(auth, user => handleUserStateChange(user));
  } else {
    await handleUserStateChange(null);
  }

  const [resolved] = await Promise.all([resolveChannels(), loadAdminSiteState()]);
  channels = resolved;
  $("channelFilter").innerHTML =
    `<option value="all">All Official Channels</option>` +
    channels.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join("");

  await switchView("home");
  startLiveSync();
})();