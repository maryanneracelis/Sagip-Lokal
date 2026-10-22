import { initializeApp } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-firestore.js";

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
    apiKey: "AIzaSyBraDrKdW6FN7kTyC6HqkHMheiCv-PBqCA",
    authDomain: "sagiplokal.firebaseapp.com",
    projectId: "sagiplokal",
    storageBucket: "sagiplokal.firebasestorage.app",
    messagingSenderId: "228643161778",
    appId: "1:228643161778:web:755ff74bcd72746e796bab",
    measurementId: "G-HP31MF3Y1J"
  };

// Initialize Firebase
const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);
