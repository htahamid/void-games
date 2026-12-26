import { db } from "./firebase.js";
import { ref, get, onValue, runTransaction } from "firebase/database";
import { CARD_VERSION, CARDS, createCardRequest, resolveCardRequest } from "./gameLogic.js";

const roomPath = code => `rooms/${code}`;
const cardPath = (code, id = "", key = "") =>
    `gameCards/${code}${id ? "/" + id : ""}${key ? "/" + key : ""}`;

export function listenToCards(code, userId, host, callback, onError) {
    return onValue(ref(db, cardPath(code, host ? "" : userId)), s => callback(s.val()), onError);
}

export async function beginChallengePhase(code) {
    const room = (await get(ref(db, roomPath(code)))).val();
    if (!room || room.cardVersion !== CARD_VERSION || room.status !== "playing" || room.cardPhase !== 1) {
        throw Error("Trivia is not currently active.");
    }
    // Transact only at the phase leaf; never rewrite old buzzer timestamps or scores.
    const phaseRef = ref(db, roomPath(code) + "/cardPhase");
    await get(phaseRef);
    const result = await runTransaction(phaseRef, phase => phase === 1 ? 2 : undefined, { applyLocally: false });
    if (!result.committed) throw Error("The challenge phase could not be started.");
}

// Each card has its own transaction. An absent record means the card is unused.
// This grants every late joiner the same hand without dealing or resetting old cards.
export async function activateCard(code, id, key, expectedRound = undefined) {
    if (!Object.hasOwn(CARDS, key)) throw Error("Unknown Game Changer.");
    const room = (await get(ref(db, roomPath(code)))).val();
    if (key === "double_trivia" && room?.buzzer?.round !== expectedRound) {
        throw Error("The question changed. Double Down was not used.");
    }
    const cardRef = ref(db, cardPath(code, id, key));
    await get(cardRef);
    const result = await runTransaction(cardRef, record =>
        createCardRequest(room, record, id, key), { applyLocally: false });
    if (!result.committed) throw Error("This card is not available right now.");
}

export async function answerRequest(code, id, key, approved) {
    if (!Object.hasOwn(CARDS, key)) throw Error("Unknown Game Changer.");
    const room = (await get(ref(db, roomPath(code)))).val();
    const cardRef = ref(db, cardPath(code, id, key));
    await get(cardRef);
    const result = await runTransaction(cardRef, record =>
        resolveCardRequest(room, record, id, key, approved), { applyLocally: false });
    if (!result.committed) throw Error("This request is no longer available. Refresh or decline it.");
}
