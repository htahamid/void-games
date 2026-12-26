import { db } from './firebase.js';
import { ref, set, get, update, onValue } from 'firebase/database';
const base = (code, round) => `numberGuesses/${code}/${round}`;
export function listenGuesses(code, round, id, host, callback, error) {
    return onValue(ref(db, base(code, round) + (host ? '' : '/' + id)), s => callback(s.val()), error);
}
export function submitGuess(code, round, id, value) {
    return set(ref(db, base(code, round) + '/' + id), value);
}
export async function revealGuesses(code, round, answer) {
    const b = ref(db, `rooms/${code}/buzzer`);
    const current = (await get(b)).val();
    if (current?.mode !== 'closest' || current.round !== round || current.open || current.reveal) throw Error('Close submissions first.');
    const guesses = (await get(ref(db, base(code, round)))).val() || {};
    await update(b, { reveal: { answer, guesses } });
}
