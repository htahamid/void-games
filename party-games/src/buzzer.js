import { db } from "./firebase.js";
import { ref, set, update, onValue, runTransaction, serverTimestamp } from "firebase/database";
import { makeBuzzer, canBuzz, MODES } from "./gameLogic.js";

const path = code => `rooms/${code}/buzzer`;

export async function startGame(code) {
    // First trivia question is immediately open.
    await update(ref(db, "rooms/" + code), {
        status: "playing", cardPhase: 1, buzzer: makeBuzzer(1, "trivia", true, 15, serverTimestamp())
    });
}

export function listenToRoom(code, callback, onError) {
    return onValue(ref(db, "rooms/" + code), s => callback(s.val()), onError);
}

export async function selectMode(code, current, mode, target = 15) {
    if (!Object.hasOwn(MODES, mode)) throw Error("Unknown mode");
    await set(ref(db, path(code)), makeBuzzer((current?.round || 0) + 1, mode, false, Number(target) || 15));
}

export async function resetBuzzer(code, current, target = current?.target || 15) {
    await set(ref(db, path(code)), makeBuzzer((current?.round || 0) + 1,
        Object.hasOwn(MODES, current?.mode) ? current.mode : "trivia", true, Number(target) || 15, serverTimestamp()));
}

export async function closeBuzzers(code, current) {
    if (!current) return;
    await update(ref(db, path(code)), { open: false });
}

export async function reopenAfterWrong(code, current) {
    const id = current?.claim?.winnerId;
    if (!id || current.mode !== "trivia") return;
    await set(ref(db, path(code)), makeBuzzer(current.round + 1, "trivia", true,
        current.target, serverTimestamp(), { ...(current.excluded || {}), [id]: true }));
}

export async function buzzIn(code, userId, current) {
    if (!canBuzz(current, userId)) return false;
    if (current.mode === "trivia") {
        const claimRef = ref(db, path(code) + "/claim");
        const result = await runTransaction(claimRef, claim => {
            if (!claim || claim.round !== current.round || claim.winnerId) return;
            return { round: current.round, winnerId: userId };
        }, { applyLocally: false });
        return result.committed;
    }
    // One server timestamp per player per round. Rule checks round and identity.
    await set(ref(db, path(code) + "/entries/" + userId), {
        round: current.round, at: serverTimestamp()
    });
    return true;
}
