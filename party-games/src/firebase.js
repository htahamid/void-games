// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getDatabase } from "firebase/database";
import { getAuth } from "firebase/auth";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
const firebaseConfig = {
  apiKey: "AIzaSyCA2bSTy1u_GaUaOZ_FG8hYhnC0oiz37mg",
  authDomain: "party-games-df9c2.firebaseapp.com",
  projectId: "party-games-df9c2",
  storageBucket: "party-games-df9c2.firebasestorage.app",
  messagingSenderId: "793426776213",
  appId: "1:793426776213:web:1933af6a64e238809f8b9c"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);

export const db = getDatabase(app);
export const auth = getAuth(app);