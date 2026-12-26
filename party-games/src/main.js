import { listenGuesses, submitGuess, revealGuesses } from "./closestGuess.js";
import { parseGuess, rankGuesses } from "./gameLogic.js";
import { auth, db } from "./firebase.js";
import { signInAnonymously } from "firebase/auth";
import { ref, get, onValue } from "firebase/database";
import { createRoom, changeScore, closeRoom, kickPlayer } from "./host.js";
import { joinRoom, leaveRoom } from "./player.js";
import { startGame, listenToRoom, selectMode, resetBuzzer, closeBuzzers, reopenAfterWrong, buzzIn } from "./buzzer.js";
import { MODES, CARD_VERSION, CARDS, HAND, cardPhase, cardStatus, canRequestCard, canApproveCard, canBuzz, rankedEntries, ordinal } from "./gameLogic.js";
import { listenToCards, beginChallengePhase, activateCard, answerRequest } from "./gameChangers.js";
import "./game-upgrade.css";

const $ = id => document.getElementById(id);
const hostBtn = $("host-btn"), joinBtn = $("join-btn"), menu = $("menu");
const joinScreen = $("join-screen"), joinForm = $("join-form"), backBtn = $("back-btn"), submitJoin = $("submit-join");
const lobby = $("lobby"), roomCodeDisplay = $("room-code"), playerList = $("player-list"), startBtn = $("start-btn");
const gamePanel = $("game-panel"), gameStatus = $("game-status"), buzzBtn = $("buzz-btn"), resetBtn = $("reset-btn"), leaveBtn = $("leave-btn");
const required = { hostBtn, joinBtn, menu, joinScreen, joinForm, backBtn, submitJoin, lobby, roomCodeDisplay, playerList, startBtn, gamePanel, gameStatus, buzzBtn, resetBtn, leaveBtn };
for (const [name, node] of Object.entries(required)) {
    if (!node) throw Error("Missing HTML element: " + name + ". See README for the original IDs.");
}

let roomState = null, currentRoom = null, isHost = false, cardState = null, cardsLoaded = false;
let unsubscribeRoom = null, unsubscribeCards = null;
let authenticated = false, connected = false, busy = false, restoring = true, lastRound = null;
const sessionKey = "party-games.activeRoom";
const uid = () => auth.currentUser?.uid;

function node(tag, text, cls) {
    const e = document.createElement(tag);
    if (text !== undefined) e.textContent = text;
    if (cls) e.className = cls;
    return e;
}
function button(text, handler, cls = "vg-secondary") {
    const b = node("button", text, cls);
    b.type = "button";
    b.disabled = busy || !connected;
    b.addEventListener("click", handler);
    return b;
}
function info(text) { const p = node("p", text, "vg-note"); return p; }
const connectionStatus = node("p", "Connecting to Firebase…", "vg-connection");
connectionStatus.setAttribute("role", "status");
menu.before(connectionStatus);

// Add new controls to the existing layout instead of replacing index.html.
const hostModes = node("div", undefined, "vg-modes");
const modeLabel = node("label", "Buzzer mode");
modeLabel.htmlFor = "vg-mode";
const modeSelect = node("select");
modeSelect.id = "vg-mode";
for (const [key, name] of Object.entries(MODES)) {
    const option = node("option", name);
    option.value = key;
    modeSelect.append(option);
}
const targetWrap = node("label", "Target seconds");
const targetInput = node("input");
targetInput.type = "number";
targetInput.min = "5";
targetInput.max = "60";
targetInput.step = "1";
targetInput.value = "15";
targetWrap.append(targetInput);
const stopBtn = button("Close Buzzers", () => action(() => closeBuzzers(currentRoom, roomState.buzzer)));
const wrongBtn = button("Incorrect — Reopen", () => action(() => reopenAfterWrong(currentRoom, roomState.buzzer)), "vg-danger");
hostModes.append(modeLabel, modeSelect, targetWrap, stopBtn, wrongBtn);
resetBtn.before(hostModes);

const cardsPanel = node("section", undefined, "vg-cards");
cardsPanel.hidden = true;
gamePanel.after(cardsPanel);


const guessPanel = node("section", undefined, "vg-guess");
guessPanel.hidden = true;
buzzBtn.after(guessPanel);
const guessInput = node("input");
guessInput.type = "number"; guessInput.step = "any";
guessInput.setAttribute("aria-label", "Numerical answer");
const guessSubmit = button("Submit answer", () => {
    const n = parseGuess(guessInput.value);
    if (n === null) return alert("Enter a valid number.");
    const round = roomState.buzzer.round;
    action(() => submitGuess(currentRoom, round, uid(), n), "Unable to submit guess.");
}, "vg-primary");
const guessStatus = info("");
const guessResults = node("div");
guessPanel.append(guessInput, guessSubmit, guessStatus, guessResults);
let guessUnsub = null, guessKey = null, guessData = null, guessLoaded = false;
function stopGuessListener() {
    guessUnsub?.(); guessUnsub = null; guessKey = null; guessData = null; guessLoaded = false;
}
function syncGuessListener(b) {
    const key = currentRoom + ":" + b.round;
    if (key === guessKey) return;
    stopGuessListener(); guessKey = key; guessInput.value = "";
    guessUnsub = listenGuesses(currentRoom, b.round, uid(), isHost, data => {
        if (guessKey !== key) return;
        guessData = data; guessLoaded = true; renderGuess();
    }, error => { console.error(error); guessLoaded = false; renderGuess(); });
}
function renderGuess() {
    const b = roomState?.buzzer;
    if (b?.mode !== "closest") return;
    guessPanel.hidden = false;
    const players = roomState.players || {};
    const revealed = b.reveal;
    guessResults.replaceChildren();
    guessInput.hidden = !!revealed || (!isHost && (!b.open || guessData !== null));
    guessInput.placeholder = isHost ? "Correct answer (private until reveal)" : "Your guess";
    guessInput.disabled = busy || !connected || !guessLoaded;
    guessSubmit.hidden = isHost || guessInput.hidden;
    guessSubmit.disabled = busy || !connected || !guessLoaded;
    if (revealed) {
        guessStatus.textContent = "Correct answer: " + revealed.answer;
        const rows = rankGuesses(revealed.guesses, revealed.answer, players);
        const worst = rows.at(-1)?.difference;
        const losers = rows.filter(r => r.difference === worst);
        for (const r of rows) guessResults.append(node("p", `${players[r.id].name}: ${r.value} (off by ${Number(r.difference.toPrecision(12))})`, r.difference === worst ? "vg-guess-last" : ""));
        guessResults.append(info(!rows.length ? "No submissions." : losers.length > 1 ? "Tie for furthest — use a tiebreaker." : players[losers[0].id].name + " is furthest."));
    } else if (isHost) {
        const count = Object.keys(players).filter(id => Object.hasOwn(guessData || {}, id)).length;
        guessStatus.textContent = guessLoaded ? `${count} / ${Object.keys(players).length} submitted` : "Loading submissions…";
        for (const [id,p] of Object.entries(players)) guessResults.append(info(p.name + (Object.hasOwn(guessData || {}, id) ? " — submitted" : " — waiting")));
        if (!b.open) {
            const reveal = button("Reveal Results", () => {
                const answer = parseGuess(guessInput.value);
                if (answer === null) return alert("Enter the correct answer.");
                if (count < Object.keys(players).length && !confirm("Some players have not submitted. Reveal anyway?")) return;
                action(() => revealGuesses(currentRoom, b.round, answer));
            }, "vg-primary");
            reveal.disabled ||= !guessLoaded || count === 0;
            guessResults.append(reveal);
        }
    } else guessStatus.textContent = !guessLoaded ? "Loading…" : guessData !== null ? "Answer submitted: " + guessData : b.open ? "Submit once. Answers stay private." : "Waiting for the host.";
}

function readTarget() {
    const n = Number(targetInput.value);
    if (!Number.isInteger(n) || n < 5 || n > 60) throw Error("Choose a target between 5 and 60 seconds.");
    return n;
}

function syncMenu() {
    const disabled = !authenticated || !connected || restoring || busy;
    hostBtn.disabled = disabled;
    joinBtn.disabled = disabled;
    submitJoin.disabled = disabled;
    backBtn.disabled = busy;
    connectionStatus.hidden = authenticated && connected && !restoring;
    connectionStatus.textContent = restoring ? "Connecting / restoring saved lobby…" : !authenticated ? "Authentication unavailable. Refresh to retry." : "Offline — waiting for Firebase.";
}

function refreshView() {
    syncMenu();
    if (roomState) renderRoom(roomState);
}

async function action(fn, message = "Unable to complete this action.") {
    if (busy || !connected || !authenticated) return;
    busy = true;
    refreshView();
    try {
        await fn();
    } catch (error) {
        console.error(message, error);
        alert(message + "\n" + (error.message || error.code || ""));
    } finally {
        busy = false;
        refreshView();
    }
}

function stopListeners() {
    stopGuessListener();
    unsubscribeRoom?.();
    unsubscribeCards?.();
    unsubscribeRoom = null;
    unsubscribeCards = null;
}
function returnToMenu() {
    stopListeners();
    localStorage.removeItem(sessionKey);
    currentRoom = null;
    roomState = null;
    cardState = null;
    cardsLoaded = false;
    isHost = false;
    lastRound = null;
    menu.hidden = false;
    joinScreen.hidden = true;
    lobby.hidden = true;
    gamePanel.hidden = true;
    leaveBtn.hidden = true;
    cardsPanel.hidden = true;
    guessPanel.hidden = true;
    startBtn.disabled = true;
    playerList.replaceChildren();
    roomCodeDisplay.textContent = "";
    joinForm.reset();
    syncMenu();
}

function showLobby(code) {
    stopListeners();
    roomState = null;
    cardState = null;
    cardsLoaded = false;
    lastRound = null;
    currentRoom = code;
    localStorage.setItem(sessionKey, JSON.stringify({ roomCode: code, userId: uid() }));
    menu.hidden = true;
    joinScreen.hidden = true;
    lobby.hidden = false;
    leaveBtn.hidden = false;
    leaveBtn.textContent = isHost ? "Close Lobby" : "Leave Lobby";
    startBtn.hidden = !isHost;
    startBtn.disabled = true;
    roomCodeDisplay.textContent = code;
    cardsPanel.hidden = gamePanel.hidden = true;

    unsubscribeRoom = listenToRoom(code, room => {
        if (currentRoom !== code) return;
        if (!room || (!isHost && !room.players?.[uid()])) {
            returnToMenu();
            alert("The lobby was closed or you are no longer in it.");
            return;
        }
        roomState = room;
        renderRoom(room);
    }, error => {
        if (currentRoom !== code) return;
        console.error("Room listener:", error);
        returnToMenu();
        alert("You were removed from the lobby, or the host closed it.");
    });

    unsubscribeCards = listenToCards(code, uid(), isHost, cards => {
        if (currentRoom !== code) return;
        cardState = cards;
        cardsLoaded = true;
        renderCards();
    }, error => {
        // Room deletion also cancels the private-card listener.
        if (currentRoom === code) console.error("Game Changer listener:", error);
    });
}

function renderRoom(room) {
    const players = room.players || {};
    const b = room.buzzer;
    const playing = room.status === "playing";
    const legacy = !b?.mode || !b?.claim || room.cardVersion !== CARD_VERSION; // close old lobbies and create a new one
    startBtn.hidden = !isHost || playing;
    startBtn.disabled = busy || !connected || room.cardVersion !== CARD_VERSION || Object.keys(players).length === 0;
    leaveBtn.disabled = busy || !connected;
    gamePanel.hidden = !playing;

    displayPlayers(players, legacy ? null : b);
    if (!playing || legacy || b.mode !== "closest") { stopGuessListener(); guessPanel.hidden = true; }
    if (!playing) {
        renderCards();
        return;
    }
    hostModes.hidden = !isHost;
    buzzBtn.hidden = isHost || b.mode === "closest";
    resetBtn.hidden = !isHost;
    if (legacy) {
        gameStatus.textContent = "Old lobby — close it and create a new one for the new Game Changers.";
        buzzBtn.disabled = resetBtn.disabled = modeSelect.disabled = stopBtn.disabled = wrongBtn.disabled = true;
        cardsPanel.hidden = true;
        return;
    }
    modeSelect.value = Object.hasOwn(MODES, b.mode) ? b.mode : "";
    modeSelect.disabled = busy || !connected;
    if (lastRound !== b.round) {
        targetInput.value = b.target || 15;
        lastRound = b.round;
    }
    targetWrap.hidden = b.mode !== "estimate";
    stopBtn.textContent = b.mode === "closest" ? "Close Submissions" : "Close Buzzers";
    targetInput.disabled = busy || !connected;
    stopBtn.disabled = busy || !connected || !b.open;
    wrongBtn.hidden = b.mode !== "trivia" || !b.claim.winnerId;
    wrongBtn.disabled = busy || !connected;
    resetBtn.disabled = busy || !connected;
    resetBtn.textContent = b.open ? "Reset Buzzers" : "Open / Start Buzzers";

    if (b.mode === "closest") {
        resetBtn.textContent = b.open ? "Reset Question" : b.reveal ? "Next Question" : "Open Submissions";
        gameStatus.textContent = b.reveal ? "Results revealed" : b.open ? "Enter your guess" : "Submissions closed";
        syncGuessListener(b);
        renderGuess();
        renderCards();
        return;
    }
    if (!connected) gameStatus.textContent = "Disconnected — please wait.";
    else if (!Object.hasOwn(MODES, b.mode)) gameStatus.textContent = "Select another buzzer mode to continue.";
    else if (!b.open) gameStatus.textContent = "Wait for the host to start.";
    else if (b.mode === "trivia") gameStatus.textContent =
        b.claim.winnerId && !players[b.claim.winnerId]
            ? "Buzzers locked — the previous player left. Reset to continue."
            : b.claim.winnerId ? "Buzzers locked" : "Buzzers open";
    else if (b.mode === "estimate") gameStatus.textContent = `Buzz at ${b.target} seconds.`;
    else gameStatus.textContent = "Buzz to claim your place in line.";

    let label = "BUZZ!";
    if (b.mode === "trivia" && b.claim.winnerId === uid()) label = "FIRST!";
    else if (b.excluded?.[uid()]) label = "WAIT";
    else if (b.mode === "trivia" && b.claim.winnerId) label = "LOCKED";
    else if (b.entries?.[uid()]) {
        const rank = b.mode === "finish" ? rankedEntries(b, players).find(e => e.id === uid())?.rank : null;
        label = rank ? ordinal(rank).toUpperCase() + " IN LINE" : "RECORDED";
    }
    else if (!b.open) label = "WAIT";
    buzzBtn.textContent = label;
    buzzBtn.disabled = busy || !connected || !canBuzz(b, uid());
    renderCards();
}

function displayPlayers(players, b) {
    playerList.replaceChildren(info(Object.keys(players).length + " players"));
    const rankings = new Map(rankedEntries(b, players).map(e => [e.id, e]));
    const nameCounts = new Map();
    for (const p of Object.values(players)) {
        const name = p.name.trim().toLowerCase();
        nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
    }
    const sorted = Object.entries(players).sort((a, c) => {
        if (b?.mode === "finish") {
            const aRank = rankings.get(a[0])?.rank ?? Infinity;
            const cRank = rankings.get(c[0])?.rank ?? Infinity;
            if (aRank !== cRank) return aRank - cRank;
        }
        return c[1].score - a[1].score;
    });
    for (const [id, p] of sorted) {
        const row = node("div", undefined, "player-card");
        const identity = node("div", undefined, "vg-identity");
        identity.append(node("span", p.name + (id === uid() ? " (You)" : "")));
        const duplicate = nameCounts.get(p.name.trim().toLowerCase()) > 1;
        const shortId = id.slice(-4);
        if (duplicate) identity.append(node("span", "ID: " + shortId, "vg-result"));
        if (isHost) {
            const kick = button("Kick", () => {
                const label = p.name + (duplicate ? " (ID: " + shortId + ")" : "");
                if (confirm("Remove " + label + " from the lobby? Their score will be lost.")) {
                    action(() => kickPlayer(currentRoom, id), "Unable to kick player.");
                }
            }, "vg-kick");
            kick.setAttribute("aria-label", "Kick " + p.name + (duplicate ? " ID " + shortId : ""));
            identity.append(kick);
        }
        if (b?.mode === "trivia" && b.claim.winnerId === id) {
            row.classList.add("vg-first");
            identity.append(node("span", "FIRST", "vg-first-badge"));
        } else if (b?.mode === "trivia" && b.excluded?.[id]) {
            row.classList.add("vg-excluded");
            identity.append(node("span", "Out for this question", "vg-result"));
        }
        const result = rankings.get(id);
        // Finish Order is a queue, never an elapsed-time display.
        if (b?.mode === "finish") {
            const rank = node("span", result ? ordinal(result.rank) : "—", "vg-queue-rank");
            if (result) row.classList.add("vg-queued");
            else rank.setAttribute("aria-label", "Not buzzed yet");
            row.append(rank);
        } else if (result && b?.mode === "estimate" && (isHost || !b.open)) {
            const time = (result.ms / 1000).toFixed(2) + " s";
            identity.append(node("span", `#${result.rank} · ${time} (off ${(result.metric/1000).toFixed(2)} s)`, "vg-result"));
        }
        row.append(identity, node("span", String(p.score ?? 0), "player-score"));
        if (isHost) {
            const controls = node("div", undefined, "score-controls");
            const minus = button("−", () => action(() => changeScore(currentRoom,id,-1)), "score-minus");
            const plus = button("+", () => action(() => changeScore(currentRoom,id,1)), "score-plus");
            minus.setAttribute("aria-label", "Subtract point from " + p.name);
            plus.setAttribute("aria-label", "Add point to " + p.name);
            controls.append(minus, plus);
            row.append(controls);
        }
        playerList.append(row);
    }
}

// The three cards are always the same. Their status follows the game phase.
const STATUS_LABELS = {
    ready: "Ready", requested: "Requested", used: "Used",
    locked: "Locked", expired: "Expired", unavailable: "Unavailable"
};

function renderCardInfo(key) {
    const card = CARDS[key];
    const section = node("div", undefined, "vg-card-summary");
    section.append(node("strong", card.name), info(card.text));
    return section;
}

function renderCards() {
    if (!roomState || !roomState.buzzer?.mode || roomState.buzzer.mode === "closest") {
        cardsPanel.hidden = true;
        return;
    }
    cardsPanel.hidden = false;
    cardsPanel.replaceChildren(node("h2", "Game Changers"));
    if (roomState.cardVersion !== CARD_VERSION) {
        cardsPanel.append(info("Old lobby. Close it and create a fresh lobby for the new cards."));
        return;
    }
    const phase = cardPhase(roomState);
    const phaseText = phase === 0 ? "Waiting for the game to start" : phase === 1 ? "Trivia phase" : "Challenge phase";
    cardsPanel.append(info(phaseText));

    if (isHost) {
        if (phase === 0) {
            cardsPanel.append(info("Each player automatically receives these three cards when the game starts."));
            for (const key of HAND) cardsPanel.append(renderCardInfo(key));
            return;
        }
        if (phase === 1) {
            cardsPanel.append(button("Begin Challenge Phase", () => {
                if (confirm("Begin the challenge phase? Any unused trivia cards will expire. This cannot be undone.")) {
                    action(() => beginChallengePhase(currentRoom), "Unable to start the challenge phase.");
                }
            }, "vg-primary"));
            cardsPanel.append(info("Keep trivia active across both PowerPoint boards. Begin the challenge phase only after trivia is finished."));
        } else cardsPanel.append(info("Callout is active. Group-wide Gamble is handled separately by the host."));
        if (!cardsLoaded) { cardsPanel.append(info("Loading player cards…")); return; }
        const players = Object.entries(roomState.players || {});
        const hostCards = cardState || {};
        // Surface pending requests at the top; keep all player card statuses visible below.
        const pending = node("div", undefined, "vg-request-list");
        let pendingCount = 0;
        for (const [id, p] of players) {
            for (const key of HAND) {
                const record = hostCards[id]?.[key];
                if (cardStatus(roomState, record, key) !== "requested") continue;
                const card = CARDS[key];
                const eligible = canApproveCard(roomState, record, id, key);
                pendingCount++;
                const item = node("div", undefined, "vg-card-request");
                item.append(node("strong", p.name + " — " + card.name), info(card.text));
                if (!eligible) item.append(info("This request is from an earlier question. Decline to return the card."));
                const actions = node("div", undefined, "vg-card-actions");
                const approve = button("Approve", () => action(() => answerRequest(currentRoom, id, key, true)), "vg-primary");
                approve.disabled ||= !eligible;
                actions.append(approve,
                    button("Decline", () => action(() => answerRequest(currentRoom, id, key, false)), "vg-danger"));
                item.append(actions);
                pending.append(item);
            }
        }
        cardsPanel.append(node("h3", "Requests"), pendingCount ? pending : info("No pending requests."));
        const guide = node("details", undefined, "vg-card-pool");
        guide.append(node("summary", "Card rules"));
        for (const key of HAND) guide.append(renderCardInfo(key));
        guide.append(info("Approval consumes a card. Apply rewards, penalties, and challenge results using the existing score controls."));
        cardsPanel.append(guide);
        cardsPanel.append(node("h3", "Player cards"));
        for (const [id, player] of players) {
            const row = node("div", undefined, "vg-card-request");
            row.append(node("strong", player.name));
            const list = node("div", undefined, "vg-card-status-list");
            for (const key of HAND) {
                const status = cardStatus(roomState, hostCards[id]?.[key], key);
                const line = node("div", undefined, "vg-card-status-row");
                line.append(node("span", CARDS[key].name), node("span", STATUS_LABELS[status], "vg-card-status vg-status-" + status));
                list.append(line);
            }
            row.append(list); cardsPanel.append(row);
        }
        return;
    }

    if (!cardsLoaded) { cardsPanel.append(info("Loading your cards…")); return; }
    const hand = cardState || {};
    for (const key of HAND) {
        const card = CARDS[key];
        const record = hand[key];
        const status = cardStatus(roomState, record, key);
        const item = node("div", undefined, "vg-hand-card vg-hand-" + status);
        const heading = node("div", undefined, "vg-card-heading");
        heading.append(node("h3", card.name), node("span", STATUS_LABELS[status], "vg-card-status vg-status-" + status));
        item.append(heading, node("p", card.text));
        if (status === "ready") {
            const allowed = canRequestCard(roomState, record, uid(), key);
            const use = button("Use Card", () => {
                const expectedRound = roomState.buzzer?.round;
                if (confirm("Request to use " + card.name + "?")) {
                    action(() => activateCard(currentRoom, uid(), key, expectedRound), "Unable to request this card.");
                }
            }, "vg-primary");
            use.disabled ||= !allowed;
            item.append(use);
            if (!allowed && key === "double_trivia") item.append(info("Available after you buzz first."));
        } else if (status === "requested") {
            item.append(info("Waiting for host approval…"));
        } else if (status === "locked") {
            item.append(info(card.phase === 1 ? "Unlocks when trivia starts." : "Unlocks in the challenge phase."));
        } else if (status === "expired") item.append(info("Trivia has ended."));
        else if (status === "used") item.append(info("Already used."));
        cardsPanel.append(item);
    }
}

hostBtn.addEventListener("click", () => action(async () => {
    currentRoom = await createRoom(uid());
    isHost = true;
    showLobby(currentRoom);
}, "Unable to create room."));

joinBtn.addEventListener("click", () => {
    menu.hidden = true;
    joinScreen.hidden = false;
});
backBtn.addEventListener("click", () => {
    joinScreen.hidden = true;
    menu.hidden = false;
});
joinForm.addEventListener("submit", e => {
    e.preventDefault();
    const name = $("player-name").value.trim(), code = $("room-input").value.trim();
    if (!name || name.length > 20 || !/^\d{4}$/.test(code)) return alert("Enter a name and 4-digit room code.");
    action(async () => {
        await joinRoom(code, uid(), name);
        isHost = false;
        showLobby(code);
    }, "Unable to join. Check the room code.");
});
startBtn.addEventListener("click", () => { if (isHost && currentRoom && roomState?.cardVersion === CARD_VERSION && roomState.status === "waiting") action(() => startGame(currentRoom)); });
modeSelect.addEventListener("change", () => {
    const mode = modeSelect.value;
    if (!isHost || !roomState || mode === roomState.buzzer.mode) return;
    action(() => selectMode(currentRoom, roomState.buzzer, mode, mode === "estimate" ? readTarget() : 15));
});
resetBtn.addEventListener("click", () => {
    if (!isHost || !roomState) return;
    if (roomState.buzzer.mode === "closest" && !roomState.buzzer.reveal && (roomState.buzzer.open || guessData != null) && !confirm("Discard current guesses and start a new question?")) return;
    action(() => resetBuzzer(currentRoom, roomState.buzzer, roomState.buzzer.mode === "estimate" ? readTarget() : 15));
});
buzzBtn.addEventListener("click", () => {
    if (isHost || !roomState || !canBuzz(roomState.buzzer, uid())) return;
    const code = currentRoom, b = roomState.buzzer, id = uid();
    action(async () => {
        try { await buzzIn(code, id, b); }
        catch (error) {
            // A legitimate simultaneous press may lose a race against another
            // player or a host reset. Do not show a disruptive alert for that.
            if (!/permission.denied/i.test(error.code || "")) throw error;
            console.log("Buzz not accepted (another player, reset or closed round).");
        }
    });
});
leaveBtn.addEventListener("click", () => {
    if (!currentRoom) return;
    if (!confirm(isHost ? "Close the lobby and delete all scores?" : "Leave the lobby? Your score will be lost.")) return;
    action(async () => {
        const code = currentRoom;
        stopListeners();
        try {
            if (isHost) await closeRoom(code);
            else await leaveRoom(code, uid());
            returnToMenu();
        } catch (e) {
            showLobby(code);
            throw e;
        }
    }, "Unable to leave lobby.");
});

onValue(ref(db, ".info/connected"), snap => {
    connected = snap.val() === true;
    refreshView();
});

async function initialize() {
    syncMenu();
    try {
        await auth.authStateReady();
        if (!auth.currentUser) await signInAnonymously(auth);
        authenticated = true;
        console.log("Connected to Firebase!");
        const raw = localStorage.getItem(sessionKey);
        if (!raw) return;
        let session;
        try { session = JSON.parse(raw); }
        catch { localStorage.removeItem(sessionKey); return; }
        if (session.userId !== uid() || !/^\d{4,6}$/.test(session.roomCode)) {
            localStorage.removeItem(sessionKey);
            return;
        }
        // Do not leave menu buttons disabled indefinitely on a stale lookup.
        let timer;
        try {
            const snapshot = await Promise.race([
                get(ref(db, "rooms/" + session.roomCode)),
                new Promise((_, reject) => { timer = setTimeout(() => reject(Error("Saved room lookup timed out")), 6000); })
            ]);
            const room = snapshot.val();
            if (room && (room.hostId === uid() || room.players?.[uid()])) {
                isHost = room.hostId === uid();
                showLobby(session.roomCode);
            } else localStorage.removeItem(sessionKey);
        } finally { clearTimeout(timer); }
    } catch (error) {
        console.error("Initialization:", error);
        if (/permission.denied/i.test(error.code || "")) localStorage.removeItem(sessionKey);
    } finally {
        restoring = false;
        refreshView();
    }
}
initialize();
