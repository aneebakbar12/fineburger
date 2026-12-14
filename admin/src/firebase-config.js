// Firebase Configuration
// Get these from: Firebase Console > Project Settings > General > Your apps > SDK setup and configuration

import { initializeApp } from 'firebase/app';
import {
    initializeFirestore,
    persistentLocalCache,
    persistentMultipleTabManager
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import { getAuth } from 'firebase/auth';
import { getFunctions } from 'firebase/functions';

const firebaseConfig = {
    apiKey: "AIzaSyA5PAdRbFyVFkQqcqg2Z18R9i84jISIMUQ",
    authDomain: "fineburger-b1d65.firebaseapp.com",
    projectId: "fineburger-b1d65",
    storageBucket: "fineburger-b1d65.firebasestorage.app",
    messagingSenderId: "835843894036",
    appId: "1:835843894036:web:2807cd0178ad0ea53e7001",
    measurementId: "G-VRBTEWBJE2"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);

// Initialize services with auto-detect long polling (prevents WebChannel hangs on restricted networks)
// and IndexedDB local cache (instant load on revisit)
export const db = initializeFirestore(app, {
    experimentalAutoDetectLongPolling: true,
    localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager()
    })
});
export const storage = getStorage(app);
export const auth = getAuth(app);
export const functions = getFunctions(app);

export default app;
