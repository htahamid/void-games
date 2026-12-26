// Pure game helpers (no Firebase dependency).
export const MODES = {
    trivia: "First to Buzz",
    finish: "Finish Order",
    estimate: "Time Estimation",
    closest: "Closest Guess"
};

export function makeBuzzer(round = 0, mode = "trivia", open = false, target = 15, startedAt = 0, excluded = {}) {
    return {
        mode, round, open, target,
        startedAt, claim: { round, winnerId: "" },
        ...(Object.keys(excluded).length ? { excluded } : {})
    };
}

export function canBuzz(buzzer, id) {
    if (!buzzer?.open || !id || !Object.hasOwn(MODES, buzzer.mode) || buzzer.excluded?.[id]) return false;
    if (buzzer.mode === "closest") return false;
    if (buzzer.mode === "trivia") return !buzzer.claim?.winnerId;
    return !buzzer.entries?.[id];
}

export function rankedEntries(buzzer, players = {}) {
    if (!buzzer || !["finish", "estimate"].includes(buzzer.mode)) return [];
    const offset = (entry) => Math.max(0, entry.at - buzzer.startedAt);
    const metric = (entry) => buzzer.mode === "estimate"
        ? Math.abs(offset(entry) - buzzer.target * 1000)
        : offset(entry);
    const ordered = Object.entries(buzzer.entries || {})
        .filter(([id, e]) => players[id] && e?.round === buzzer.round && Number.isFinite(e.at))
        .map(([id, e]) => ({ id, ms: offset(e), metric: metric(e) }))
        .sort((a, b) => a.metric - b.metric || a.id.localeCompare(b.id));
    return ordered.map((e, i) => ({
        ...e, rank: buzzer.mode === "estimate" && i > 0 && e.metric === ordered[i-1].metric ? ordered.findIndex(x => x.metric === e.metric) + 1 : i + 1
    }));
}

// Every player has this exact hand. No random offers or card selection.
export const CARD_VERSION = 4;
export const CARDS = {
    double_trivia: {
        name: "Double Down", phase: 1,
        text: "After buzzing first and before answering, double the question's reward. Correct: +2× its value. Wrong: lose its original value."
    },
    category: {
        name: "Board Control", phase: 1,
        text: "Choose the next trivia category and point value. Everyone can still buzz in."
    },
    callout: {
        name: "Callout", phase: 2,
        text: "Choose an opponent for an available 1v1 challenge. The winner earns 2 points."
    }
};

export const HAND = ["double_trivia", "category", "callout"];

// The phase is separate from the buzzer mode; both trivia rounds are phase 1.
export function cardPhase(room) {
    return room?.cardVersion === CARD_VERSION ? room.cardPhase || 0 : 0;
}

export function cardStatus(room, record, key) {
    if (!Object.hasOwn(CARDS, key)) return "unavailable";
    if (record?.state === "used") return "used";
    const phase = cardPhase(room), available = CARDS[key].phase;
    if (phase > available) return "expired";
    if (room?.status !== "playing" || phase < available) return "locked";
    return record?.state === "requested" ? "requested" : "ready";
}

export function canRequestCard(room, record, id, key) {
    if (record != null || !room?.players?.[id] || cardStatus(room, record, key) !== "ready") return false;
    if (key === "double_trivia") {
        return room.buzzer?.mode === "trivia" && room.buzzer.claim?.winnerId === id;
    }
    return true;
}

export function createCardRequest(room, record, id, key) {
    if (!canRequestCard(room, record, id, key)) return;
    return { state: "requested", round: key === "double_trivia" ? room.buzzer.round : 0 };
}

export function canApproveCard(room, record, id, key) {
    if (!room?.players?.[id] || cardStatus(room, record, key) !== "requested") return false;
    return key !== "double_trivia" || (
        room.buzzer?.mode === "trivia" &&
        room.buzzer.claim?.winnerId === id &&
        room.buzzer.round === record.round
    );
}

// A declined request is deleted, restoring availability. A used record persists.
export function resolveCardRequest(room, record, id, key, approved) {
    if (record?.state !== "requested") return;
    if (!approved) return null;
    if (!canApproveCard(room, record, id, key)) return;
    return { ...record, state: "used" };
}

export function ordinal(n) {
    const lastTwo = n % 100;
    if (lastTwo >= 11 && lastTwo <= 13) return n + "th";
    return n + ({1: "st", 2: "nd", 3: "rd"}[n % 10] || "th");
}

export function parseGuess(raw) {
    if (String(raw).trim() === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) && Math.abs(n) <= 1e12 ? n : null;
}
export function rankGuesses(guesses, answer, players) {
    return Object.entries(guesses || {}).filter(([id, n]) => players[id] && Number.isFinite(n))
        .map(([id, value]) => ({id, value, difference: Math.abs(value - answer)}))
        .sort((a,b) => a.difference - b.difference || a.id.localeCompare(b.id));
}
