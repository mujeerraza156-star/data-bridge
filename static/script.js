import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getFirestore, doc, setDoc, getDoc, onSnapshot, updateDoc, arrayUnion, arrayRemove } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

// --- Firebase Configuration ---
const firebaseConfig = {
    apiKey: "AIzaSyAsmBc5dmoiyHucF1zjFlH4ObO3mAeGZCQ",
    authDomain: "data-transfer-b5b5e.firebaseapp.com",
    projectId: "data-transfer-b5b5e",
    storageBucket: "data-transfer-b5b5e.firebasestorage.app",
    messagingSenderId: "5214195641",
    appId: "1:5214195641:web:83f8ef22cb939a57f77068",
    measurementId: "G-5C88MPEEV9"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

// --- Constants ---
const MAX_FILE_SIZE = 700 * 1024; // 700KB Limit for Firestore documents
const ROOM_EXPIRY_MS = 24 * 60 * 60 * 1000; // 24 Hours

// --- State ---
let currentRoomId = null;
let unsubscribe = null;
let isUpdatingLocally = false;
let elements = {};

// --- Initialization ---
window.addEventListener('DOMContentLoaded', () => {
    elements = {
        landing: document.getElementById('landing-view'),
        room: document.getElementById('room-view'),
        createBtn: document.getElementById('create-room-btn'),
        joinBtn: document.getElementById('join-room-btn'),
        joinInput: document.getElementById('join-room-id'),
        backBtn: document.getElementById('back-btn'),
        roomIdDisplay: document.getElementById('display-room-id'),
        sharedText: document.getElementById('shared-text'),
        fileInput: document.getElementById('file-upload'),
        fileList: document.getElementById('file-list'),
        syncStatus: document.getElementById('sync-status'),
        fileSyncStatus: document.getElementById('file-sync-status'),
        copyBtn: document.getElementById('copy-link-btn'),
        qrBtn: document.getElementById('qr-btn'),
        qrModal: document.getElementById('qr-modal'),
        closeModal: document.querySelector('.close-modal'),
        qrCanvas: document.getElementById('qr-canvas'),
        qrUrl: document.getElementById('qr-url')
    };

    setupEventListeners();

    const hash = window.location.hash.substring(1).toUpperCase();
    if (hash && hash.length > 3) {
        joinRoom(hash);
    }
});

function setupEventListeners() {
    elements.createBtn.addEventListener('click', async () => {
        elements.createBtn.disabled = true;
        elements.createBtn.innerText = "Creating...";
        
        const roomId = generateRoomId();
        try {
            await setDoc(doc(db, "rooms", roomId), {
                text: "",
                files: [],
                createdAt: Date.now()
            });
            joinRoom(roomId);
        } catch (err) {
            console.error("Firebase Error:", err);
            alert('Error creating room. Check your Firestore Rules.');
            elements.createBtn.disabled = false;
            elements.createBtn.innerText = "Create Secure Room";
        }
    });

    elements.joinBtn.addEventListener('click', () => {
        const id = elements.joinInput.value.trim().toUpperCase();
        if (id) joinRoom(id);
    });

    elements.backBtn.addEventListener('click', () => {
        if (unsubscribe) unsubscribe();
        window.location.hash = '';
        switchView('landing');
        elements.createBtn.disabled = false;
        elements.createBtn.innerText = "Create Secure Room";
    });

    elements.sharedText.addEventListener('input', () => {
        isUpdatingLocally = true;
        clearTimeout(window.debounceTimer);
        
        window.debounceTimer = setTimeout(async () => {
            if (!currentRoomId) return;
            try {
                await updateDoc(doc(db, "rooms", currentRoomId), {
                    text: elements.sharedText.value
                });
                setTimeout(() => { isUpdatingLocally = false; }, 500);
            } catch (err) {
                console.error("Update failed:", err);
            }
        }, 500);
    });

    elements.fileInput.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file || !currentRoomId) return;

        if (file.size > MAX_FILE_SIZE) {
            alert("File too large for database! Max size is 700KB. For larger files, you need Firebase Storage.");
            e.target.value = '';
            return;
        }

        try {
            elements.fileSyncStatus.innerText = "Converting & Saving...";
            elements.fileSyncStatus.classList.add('active');
            
            // Convert file to Base64 string
            const base64Data = await fileToBase64(file);

            await updateDoc(doc(db, "rooms", currentRoomId), {
                files: arrayUnion({
                    id: crypto.randomUUID(),
                    name: file.name,
                    data: base64Data, // Stored directly in Firestore
                    size: file.size,
                    type: file.type,
                    timestamp: Date.now()
                })
            });

            elements.fileSyncStatus.innerText = "Saved!";
            setTimeout(() => {
                elements.fileSyncStatus.innerText = "";
                elements.fileSyncStatus.classList.remove('active');
            }, 1000);
        } catch (err) {
            console.error("Upload failed:", err);
            elements.fileSyncStatus.innerText = "";
            elements.fileSyncStatus.classList.remove('active');
            alert('Save failed: ' + err.message);
        }
        e.target.value = '';
    });

    elements.copyBtn.addEventListener('click', () => {
        navigator.clipboard.writeText(window.location.href);
        elements.copyBtn.innerText = 'Copied!';
        setTimeout(() => elements.copyBtn.innerText = 'Copy Link', 2000);
    });

    elements.qrBtn.addEventListener('click', () => {
        const url = window.location.href;
        elements.qrUrl.innerText = url;
        QRCode.toCanvas(elements.qrCanvas, url, { width: 250 }, () => {
            elements.qrModal.classList.add('active');
        });
    });

    elements.closeModal.addEventListener('click', () => elements.qrModal.classList.remove('active'));
}

async function fileToBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = () => resolve(reader.result);
        reader.onerror = error => reject(error);
    });
}

function switchView(viewName) {
    elements.landing.classList.remove('active');
    elements.room.classList.remove('active');
    elements[viewName].classList.add('active');
}

async function joinRoom(roomId) {
    currentRoomId = roomId;
    window.location.hash = roomId;
    if (elements.roomIdDisplay) elements.roomIdDisplay.innerText = roomId;
    switchView('room');
    startRealtimeSync(roomId);
}

function startRealtimeSync(roomId) {
    if (unsubscribe) unsubscribe();

    unsubscribe = onSnapshot(doc(db, "rooms", roomId), (snapshot) => {
        if (!snapshot.exists()) return;

        const data = snapshot.data();
        const age = Date.now() - data.createdAt;
        if (age > ROOM_EXPIRY_MS) {
            alert("Room Expired (24h)");
            window.location.hash = '';
            switchView('landing');
            return;
        }

        if (!isUpdatingLocally && document.activeElement !== elements.sharedText) {
            elements.sharedText.value = data.text || "";
        }

        renderFileList(data.files || []);

        elements.syncStatus.classList.add('active');
        setTimeout(() => elements.syncStatus.classList.remove('active'), 500);
    }, (error) => {
        console.error("Sync error:", error);
    });
}

function renderFileList(files) {
    if (files.length === 0) {
        elements.fileList.innerHTML = '<div class="empty-state">No files shared yet.</div>';
        return;
    }

    elements.fileList.innerHTML = files.sort((a, b) => b.timestamp - a.timestamp).map(file => `
        <div class="file-item">
            <span class="f-icon">${getFileIcon(file.type)}</span>
            <div class="file-info">
                <span class="file-name" title="${file.name}">${file.name}</span>
                <span class="file-meta">${formatBytes(file.size)}</span>
            </div>
            <div class="file-actions">
                <a href="${file.data}" download="${file.name}" class="btn-download">Download</a>
                <button onclick="window.deleteFile('${file.id}')" class="btn-delete" title="Delete File">×</button>
            </div>
        </div>
    `).join('');
}

window.deleteFile = async function(fileId) {
    if (!currentRoomId) return;
    if (!confirm('Are you sure you want to delete this file?')) return;

    try {
        elements.fileSyncStatus.innerText = "Deleting...";
        elements.fileSyncStatus.classList.add('active');

        const roomRef = doc(db, "rooms", currentRoomId);
        const snapshot = await getDoc(roomRef);
        
        if (snapshot.exists()) {
            const files = snapshot.data().files || [];
            const fileToDelete = files.find(f => f.id === fileId);
            
            if (fileToDelete) {
                await updateDoc(roomRef, {
                    files: arrayRemove(fileToDelete)
                });
            }
        }

        elements.fileSyncStatus.innerText = "Deleted!";
        setTimeout(() => {
            elements.fileSyncStatus.innerText = "";
            elements.fileSyncStatus.classList.remove('active');
        }, 1000);
    } catch (err) {
        console.error("Delete failed:", err);
        elements.fileSyncStatus.innerText = "";
        elements.fileSyncStatus.classList.remove('active');
        alert('Delete failed: ' + err.message);
    }
};

function generateRoomId() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let id = '';
    for (let i = 0; i < 6; i++) {
        id += chars.charAt(Math.floor(Math.random() * chars.length));
        if (i === 2) id += '-';
    }
    return id;
}

function formatBytes(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function getFileIcon(type) {
    if (type?.includes('image')) return '🖼️';
    if (type?.includes('pdf')) return '📄';
    return '📁';
}
