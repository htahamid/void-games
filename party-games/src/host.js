import { db } from "./firebase.js";
import { ref, set, runTransaction, get, update } from "firebase/database";
import { makeBuzzer, CARD_VERSION } from "./gameLogic.js";

export async function createRoom(userId) {
    // Session ID makes room-code collisions fail rather than overwrite a game.
    const sessionId = globalThis.crypto?.randomUUID?.() || Date.now() + "-" + Math.random();
    for (let attempt = 0; attempt < 5; attempt++) {
        const code = String(Math.floor(1000 + Math.random() * 9000));
        try {
            await set(ref(db, "rooms/" + code), {
                hostId: userId, sessionId, status: "waiting", cardPhase: 0, cardVersion: CARD_VERSION,
                buzzer: makeBuzzer()
            });
            return code;
        } catch (e) {
            if (!/permission.denied/i.test(e.code || "") || attempt === 4) throw e;
        }
    }
}

export async function changeScore(roomCode, playerId, amount) {
    const scoreRef = ref(db, `rooms/${roomCode}/players/${playerId}/score`);
    await get(scoreRef); // populate transaction cache
    return runTransaction(scoreRef, score => {
        if (typeof score !== "number") return;
        return Math.min(9999, Math.max(0, score + amount));
    }, { applyLocally: false });
}

// Host-only by the existing room-owner Firebase rules. Keep the private
// card record so a player cannot get a new card by rejoining.
export function kickPlayer(roomCode, playerId) {
    const roomPath = `rooms/${roomCode}`;
    return update(ref(db), {
        [`${roomPath}/players/${playerId}`]: null,
        [`${roomPath}/buzzer/entries/${playerId}`]: null,
        [`${roomPath}/buzzer/excluded/${playerId}`]: null
    });
}

export function closeRoom(roomCode) {
    // Remove both room and all private card records atomically.
    return update(ref(db), {
        ["rooms/" + roomCode]: null,
        ["gameCards/" + roomCode]: null,
        ["numberGuesses/" + roomCode]: null
    });
}
