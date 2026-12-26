import { db } from "./firebase.js";
import { ref, set, get, remove } from "firebase/database";

export async function joinRoom(roomCode, userId, name) {
    const playerRef = ref(db, `rooms/${roomCode}/players/${userId}`);
    const snapshot = await get(playerRef);
    if (snapshot.exists()) return; // Preserve score and name on rejoin.
    await set(playerRef, { name: name.trim(), score: 0 });
}
export function leaveRoom(roomCode, userId) {
    // Keep any dealt card record until the host closes the lobby, to prevent
    // leaving/rejoining to get another card during the same phase.
    return remove(ref(db, `rooms/${roomCode}/players/${userId}`));
}
