import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, signInAnonymously, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
    getFirestore, doc, setDoc, getDoc, updateDoc, deleteDoc,
    onSnapshot, collection, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const state = {
    user: null,
    nickname: localStorage.getItem("aniquiz_nick") || "",
    anilistUser: localStorage.getItem("aniquiz_anilist") || "",
    roomCode: null,
    isHost: false,
    roomData: null,
    players: [],
    myAnswer: null,
    usedHint: false,
    questionStartTime: null,
    timerInterval: null,
    soundEnabled: localStorage.getItem("aniquiz_sound") !== "false",
    unsubRoom: null,
    unsubPlayers: null,
    lastPhase: null,
    lastRoundIndex: -1,
    isBuildingDeck: false
};

let app, auth, db;
try {
    if (!firebaseConfig || !firebaseConfig.apiKey || firebaseConfig.apiKey === "demo") {
        throw new Error("Clé API Firebase manquante ou invalide.");
    }
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
} catch (err) {
    console.error("Erreur initialisation Firebase:", err);
    showFatalConnectionError("Configuration Firebase invalide ou absente.");
}

const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
function playTone(freq, duration = 0.14, type = "sine", volume = 0.08) {
    if (!state.soundEnabled) return;
    try {
        if (audioCtx.state === "suspended") audioCtx.resume();
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
        gain.gain.setValueAtTime(volume, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + duration);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start();
        osc.stop(audioCtx.currentTime + duration);
    } catch (_) {}
}

const sfx = {
    click: () => playTone(520, 0.07, "triangle", 0.05),
    correct: () => { playTone(587.33, 0.1, "sine", 0.09); setTimeout(() => playTone(880, 0.18, "sine", 0.09), 90); },
    wrong: () => playTone(190, 0.22, "sawtooth", 0.07),
    tick: () => playTone(740, 0.04, "sine", 0.03),
    fanfare: () => {
        [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
            setTimeout(() => playTone(f, 0.18, "triangle", 0.09), idx * 110);
        });
    }
};

window.toggleSound = function () {
    state.soundEnabled = !state.soundEnabled;
    localStorage.setItem("aniquiz_sound", String(state.soundEnabled));
    updateSoundIcon();
    if (state.soundEnabled) sfx.click();
};

function updateSoundIcon() {
    const icon = document.getElementById("sound-icon");
    if (!icon) return;
    icon.className = state.soundEnabled ? "fa-solid fa-volume-high text-sm text-ani-blue" : "fa-solid fa-volume-xmark text-sm text-ani-muted";
}

function showToast(title, message, variant = "info") {
    const banner = document.getElementById("toast-banner");
    const icon = document.getElementById("toast-icon");
    const titleEl = document.getElementById("toast-title");
    const msgEl = document.getElementById("toast-message");

    const styles = {
        info: { box: "bg-ani-blue/15 border-ani-blue/40 text-blue-100", icon: "fa-solid fa-circle-info text-ani-blue" },
        success: { box: "bg-ani-green/15 border-ani-green/40 text-emerald-100", icon: "fa-solid fa-circle-check text-ani-green" },
        warn: { box: "bg-ani-gold/15 border-ani-gold/40 text-amber-100", icon: "fa-solid fa-triangle-exclamation text-ani-gold" },
        error: { box: "bg-red-500/15 border-red-500/40 text-red-200", icon: "fa-solid fa-circle-exclamation text-red-400" }
    };
    const s = styles[variant] || styles.info;
    banner.className = `mb-6 p-4 rounded-xl border flex items-start gap-3 animate-fade-in shadow-xl ${s.box}`;
    icon.className = `${s.icon} mt-0.5 text-lg`;
    titleEl.textContent = title;
    msgEl.textContent = message;
    banner.classList.remove("hidden");
}

window.hideToast = function () {
    document.getElementById("toast-banner").classList.add("hidden");
};

function showFatalConnectionError(detail) {
    document.getElementById("view-auth-loading").classList.add("hidden");
    showToast("Erreur de connexion", `Impossible de se connecter au serveur multijoueur. ${detail || ""}`, "error");
}

function showView(viewId) {
    ["view-auth-loading", "view-home", "view-lobby", "view-building", "view-game", "view-reveal", "view-gameover"].forEach((id) => {
        document.getElementById(id).classList.toggle("hidden", id !== viewId);
    });
}

function updateHeaderSession() {
    const badge = document.getElementById("header-room-badge");
    const codeEl = document.getElementById("header-room-code");
    const leaveBtn = document.getElementById("leave-room-btn");

    if (state.roomCode) {
        badge.classList.remove("hidden");
        badge.classList.add("flex");
        codeEl.textContent = state.roomCode;
        leaveBtn.classList.remove("hidden");
    } else {
        badge.classList.add("hidden");
        badge.classList.remove("flex");
        leaveBtn.classList.add("hidden");
    }
}

if (auth && db) {
    onAuthStateChanged(auth, async (user) => {
        if (user) {
            state.user = user;
            document.getElementById("player-uid-badge").textContent = `ID: ${user.uid.slice(0, 8)}`;
            document.getElementById("player-nickname").value = state.nickname;
            document.getElementById("player-anilist").value = state.anilistUser;
            updateSoundIcon();

            const urlParams = new URLSearchParams(window.location.search);
            const roomParam = (urlParams.get("room") || "").trim().toUpperCase();
            if (roomParam) {
                document.getElementById("join-code-input").value = roomParam;
            }

            showView("view-home");
        }
    });

    signInAnonymously(auth).catch((err) => {
        console.error("Erreur d'authentification:", err);
        showFatalConnectionError("Vérifiez que l'authentification Anonyme est activée dans Firebase.");
    });
}

function generateRoomCode() {
    const num = Math.floor(1000 + Math.random() * 9000);
    return `ANI-${num}`;
}

function readProfileInputs() {
    const nick = document.getElementById("player-nickname").value.trim();
    const ani = document.getElementById("player-anilist").value.trim();
    if (!nick) {
        showToast("Pseudo requis", "Veuillez entrer un pseudo en jeu avant de continuer.", "warn");
        document.getElementById("player-nickname").focus();
        return null;
    }
    state.nickname = nick;
    state.anilistUser = ani;
    localStorage.setItem("aniquiz_nick", nick);
    localStorage.setItem("aniquiz_anilist", ani);
    return { nick, ani };
}

window.handleCreateRoom = async function () {
    sfx.click();
    const profile = readProfileInputs();
    if (!profile || !state.user) return;

    const btn = document.getElementById("create-room-btn");
    btn.disabled = true;
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i><span>Création...</span>`;

    try {
        let code = generateRoomCode();
        let roomRef = doc(db, "rooms", code);
        let snap = await getDoc(roomRef);
        let tries = 0;
        while (snap.exists() && tries < 5) {
            code = generateRoomCode();
            roomRef = doc(db, "rooms", code);
            snap = await getDoc(roomRef);
            tries++;
        }

        const initialPool = profile.ani ? [profile.ani] : [];

        await setDoc(roomRef, {
            code,
            hostUid: state.user.uid,
            phase: "lobby",
            createdAt: serverTimestamp(),
            settings: {
                statuses: ["COMPLETED", "CURRENT"],
                mode: "qcm",
                roleFilter: "ALL",
                totalRounds: 10,
                roundDuration: 15,
                extraAniListUsers: [],
                mergedAniListPool: initialPool
            },
            roundIndex: 0,
            roundStartedAt: null,
            deck: [],
            history: []
        });

        await setDoc(doc(db, "rooms", code, "players", state.user.uid), {
            uid: state.user.uid,
            nickname: profile.nick,
            anilistUser: profile.ani || "",
            score: 0,
            answeredRound: -1,
            lastPointsEarned: 0,
            lastAnswerCorrect: false,
            lastAnswerLabel: "",
            lastResponseTimeMs: null,
            joinedAt: serverTimestamp()
        });

        subscribeToRoom(code, true);
        hideToast();
    } catch (err) {
        console.error("Erreur création salon:", err);
        showToast("Erreur salon", "Impossible de créer le salon. Vérifiez les règles Firestore.", "error");
    } finally {
        btn.disabled = false;
        btn.innerHTML = `<i class="fa-solid fa-plus-circle"></i><span>Créer un nouveau salon</span>`;
    }
};

window.handleJoinRoom = async function (event) {
    if (event) event.preventDefault();
    sfx.click();
    const profile = readProfileInputs();
    if (!profile || !state.user) return;

    const rawCode = document.getElementById("join-code-input").value.trim().toUpperCase();
    if (!rawCode) {
        showToast("Code manquant", "Entrez un code de salon (ex: ANI-4829).", "warn");
        return;
    }

    const btn = document.getElementById("join-room-btn");
    btn.disabled = true;
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i><span>Connexion...</span>`;

    try {
        const roomRef = doc(db, "rooms", rawCode);
        const roomSnap = await getDoc(roomRef);
        if (!roomSnap.exists()) {
            showToast("Salon introuvable", `Aucun salon actif avec le code ${rawCode}.`, "error");
            return;
        }

        await setDoc(doc(db, "rooms", rawCode, "players", state.user.uid), {
            uid: state.user.uid,
            nickname: profile.nick,
            anilistUser: profile.ani || "",
            score: 0,
            answeredRound: -1,
            lastPointsEarned: 0,
            lastAnswerCorrect: false,
            lastAnswerLabel: "",
            lastResponseTimeMs: null,
            joinedAt: serverTimestamp()
        }, { merge: true });

        const isHost = roomSnap.data().hostUid === state.user.uid;
        subscribeToRoom(rawCode, isHost);
        hideToast();
    } catch (err) {
        console.error("Erreur rejoindre salon:", err);
        showToast("Erreur connexion", "Impossible de rejoindre ce salon.", "error");
    } finally {
        btn.disabled = false;
        btn.innerHTML = `<i class="fa-solid fa-arrow-right-to-bracket"></i><span>Rejoindre la partie</span>`;
    }
};

function subscribeToRoom(code, isHost) {
    cleanupSubscriptions();
    state.roomCode = code;
    state.isHost = isHost;
    updateHeaderSession();

    const roomRef = doc(db, "rooms", code);
    state.unsubRoom = onSnapshot(roomRef, (snap) => {
        if (!snap.exists()) {
            showToast("Salon fermé", "Le salon a été supprimé ou fermé.", "warn");
            leaveCurrentRoom(true);
            return;
        }
        const data = snap.data();
        state.roomData = data;
        state.isHost = data.hostUid === state.user.uid;
        handleRoomStateChange(data);
    }, (err) => {
        console.error("Erreur écoute salon:", err);
        showToast("Connexion interrompue", "Perte de synchronisation avec le salon.", "error");
    });

    const playersCol = collection(db, "rooms", code, "players");
    state.unsubPlayers = onSnapshot(playersCol, (querySnap) => {
        const list = [];
        querySnap.forEach((d) => list.push(d.data()));
        list.sort((a, b) => (b.score || 0) - (a.score || 0));
        state.players = list;

        if (state.isHost && state.roomData?.phase === "lobby") {
            recomputeMergedAniListPool();
        }

        renderLobbyPlayers();
        renderGameLeaderboard();
    });
}

function cleanupSubscriptions() {
    if (state.unsubRoom) { state.unsubRoom(); state.unsubRoom = null; }
    if (state.unsubPlayers) { state.unsubPlayers(); state.unsubPlayers = null; }
    if (state.timerInterval) { clearInterval(state.timerInterval); state.timerInterval = null; }
}

window.leaveCurrentRoom = async function (silent = false) {
    if (!silent) sfx.click();
    const code = state.roomCode;
    const uid = state.user?.uid;
    cleanupSubscriptions();

    if (code && uid && db) {
        try {
            await deleteDoc(doc(db, "rooms", code, "players", uid));
            if (state.isHost) {
                const otherPlayer = state.players.find((p) => p.uid !== uid);
                if (otherPlayer) {
                    await updateDoc(doc(db, "rooms", code), { hostUid: otherPlayer.uid });
                } else {
                    await deleteDoc(doc(db, "rooms", code));
                }
            }
        } catch (_) {}
    }

    state.roomCode = null;
    state.isHost = false;
    state.roomData = null;
    state.players = [];
    state.lastPhase = null;
    state.lastRoundIndex = -1;
    updateHeaderSession();
    showView("view-home");
};

async function handleRoomStateChange(room) {
    const phase = room.phase;
    const roundIdx = room.roundIndex ?? 0;

    if (phase === "lobby") {
        state.lastPhase = "lobby";
        state.lastRoundIndex = -1;
        showView("view-lobby");
        renderLobbySettings(room);
        renderLobbyPlayers();
        return;
    }

    if (phase === "building") {
        state.lastPhase = "building";
        showView("view-building");
        if (state.isHost && !state.isBuildingDeck) {
            state.isBuildingDeck = true;
            await hostBuildAndStartDeck(room);
            state.isBuildingDeck = false;
        }
        return;
    }

    if (phase === "playing") {
        const isNewRound = state.lastPhase !== "playing" || state.lastRoundIndex !== roundIdx;
        state.lastPhase = "playing";
        state.lastRoundIndex = roundIdx;
        showView("view-game");
        if (isNewRound) {
            setupRoundForPlayer(room, roundIdx);
        }
        renderGameLeaderboard();
        return;
    }

    if (phase === "reveal") {
        state.lastPhase = "reveal";
        if (state.timerInterval) { clearInterval(state.timerInterval); state.timerInterval = null; }
        showView("view-reveal");
        renderRevealScreen(room, roundIdx);
        return;
    }

    if (phase === "gameover") {
        state.lastPhase = "gameover";
        if (state.timerInterval) { clearInterval(state.timerInterval); state.timerInterval = null; }
        showView("view-gameover");
        renderGameOverScreen(room);
    }
}

function renderLobbySettings(room) {
    const cfg = room.settings || {};
    document.getElementById("lobby-room-code").textContent = room.code;
    document.getElementById("lobby-role-tag").textContent = state.isHost ? "Hôte" : "Joueur";
    document.getElementById("lobby-role-tag").className = state.isHost
        ? "px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase bg-ani-gold/20 text-ani-gold border border-ani-gold/30"
        : "px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase bg-ani-blue/15 text-ani-blue border border-ani-blue/30";

    const me = state.players.find((p) => p.uid === state.user?.uid);
    const myAniInput = document.getElementById("lobby-my-anilist-input");
    if (document.activeElement !== myAniInput) {
        myAniInput.value = me?.anilistUser || state.anilistUser || "";
    }

    const statuses = cfg.statuses || ["COMPLETED", "CURRENT"];
    document.querySelectorAll('input[name="cfg-status"]').forEach((cb) => {
        cb.checked = statuses.includes(cb.value);
        cb.disabled = !state.isHost;
    });

    const modeVal = cfg.mode === "text" ? "text" : "qcm";
    document.getElementById("cfg-mode").value = modeVal;
    document.getElementById("cfg-role").value = cfg.roleFilter || "ALL";
    document.getElementById("cfg-rounds").value = String(cfg.totalRounds || 10);
    document.getElementById("cfg-duration").value = String(cfg.roundDuration || 15);

    document.querySelectorAll(".host-only-input").forEach((el) => {
        el.disabled = !state.isHost;
    });

    document.getElementById("host-add-anilist-box").classList.toggle("hidden", !state.isHost);
    document.getElementById("host-start-game-btn").classList.toggle("hidden", !state.isHost);
    document.getElementById("guest-waiting-banner").classList.toggle("hidden", state.isHost);
    document.getElementById("config-lock-badge").innerHTML = state.isHost
        ? `<i class="fa-solid fa-crown text-ani-gold mr-1"></i>Vous contrôlez les paramètres`
        : `<i class="fa-solid fa-lock mr-1"></i>Contrôlé par l'hôte`;

    const pool = cfg.mergedAniListPool || [];
    const extraUsers = cfg.extraAniListUsers || [];
    document.getElementById("pool-count-badge").textContent = `${pool.length} compte${pool.length > 1 ? "s" : ""}`;

    const tagsEl = document.getElementById("anilist-pool-tags");
    if (pool.length === 0) {
        tagsEl.innerHTML = `<span class="text-xs text-ani-muted italic">Aucun pseudo AniList renseigné pour le moment.</span>`;
    } else {
        tagsEl.innerHTML = pool.map((username) => {
            const isExtra = extraUsers.some((u) => u.toLowerCase() === username.toLowerCase());
            const removeBtn = state.isHost && isExtra
                ? `<button type="button" onclick="removeExtraAniListUser('${escapeHtml(username)}')" class="ml-1.5 text-ani-pink hover:text-white"><i class="fa-solid fa-xmark"></i></button>`
                : "";
            return `<span class="inline-flex items-center px-2.5 py-1 rounded-lg bg-ani-blue/15 border border-ani-blue/30 text-ani-blue text-xs font-bold">
                <i class="fa-solid fa-user-check mr-1.5 text-[10px]"></i>${escapeHtml(username)}${removeBtn}
            </span>`;
        }).join("");
    }
}

function renderLobbyPlayers() {
    const listEl = document.getElementById("lobby-players-list");
    const countEl = document.getElementById("lobby-player-count");
    if (!listEl || !countEl) return;

    countEl.textContent = String(state.players.length);
    const hostUid = state.roomData?.hostUid;

    listEl.innerHTML = state.players.map((p) => {
        const isRoomHost = p.uid === hostUid;
        const isMe = p.uid === state.user?.uid;
        return `
            <div class="flex items-center justify-between p-3 rounded-xl bg-ani-input/80 border ${isMe ? "border-ani-blue/40" : "border-white/5"}">
                <div class="flex items-center gap-3 min-w-0">
                    <div class="w-9 h-9 rounded-xl bg-gradient-to-br from-ani-blue/25 to-ani-purple/25 flex items-center justify-center font-display font-extrabold text-sm text-white shrink-0">
                        ${escapeHtml((p.nickname || "?").slice(0, 2).toUpperCase())}
                    </div>
                    <div class="min-w-0">
                        <div class="flex items-center gap-1.5">
                            <span class="font-bold text-sm text-white truncate">${escapeHtml(p.nickname)}</span>
                            ${isRoomHost ? `<span class="px-1.5 py-0.5 rounded bg-ani-gold/20 text-ani-gold text-[10px] font-extrabold">HÔTE</span>` : ""}
                            ${isMe ? `<span class="text-[10px] text-ani-blue font-semibold">(Vous)</span>` : ""}
                        </div>
                        <div class="text-xs text-ani-muted truncate">
                            ${p.anilistUser ? `<i class="fa-solid fa-at text-[10px] text-ani-purple mr-1"></i>${escapeHtml(p.anilistUser)}` : `<span class="italic opacity-70">Pas de compte AniList</span>`}
                        </div>
                    </div>
                </div>
            </div>
        `;
    }).join("");
}

window.updateMyAniListInLobby = async function () {
    sfx.click();
    if (!state.roomCode || !state.user) return;
    const val = document.getElementById("lobby-my-anilist-input").value.trim();
    state.anilistUser = val;
    localStorage.setItem("aniquiz_anilist", val);

    try {
        await updateDoc(doc(db, "rooms", state.roomCode, "players", state.user.uid), {
            anilistUser: val
        });
        showToast("Compte mis à jour", val ? `Liste AniList associée : ${val}` : "Compte AniList retiré.", "success");
    } catch (err) {
        console.error(err);
        showToast("Erreur", "Impossible de mettre à jour votre pseudo AniList.", "error");
    }
};

async function recomputeMergedAniListPool() {
    if (!state.isHost || !state.roomCode || !state.roomData) return;
    const extra = state.roomData.settings?.extraAniListUsers || [];
    const playerUsers = state.players.map((p) => (p.anilistUser || "").trim()).filter(Boolean);

    const seen = new Set();
    const merged = [];
    for (const u of [...playerUsers, ...extra]) {
        const key = u.toLowerCase();
        if (!seen.has(key)) {
            seen.add(key);
            merged.push(u);
        }
    }

    const currentPool = state.roomData.settings?.mergedAniListPool || [];
    if (JSON.stringify(currentPool) !== JSON.stringify(merged)) {
        await updateDoc(doc(db, "rooms", state.roomCode), {
            "settings.mergedAniListPool": merged
        });
    }
}

window.addExtraAniListUser = async function () {
    sfx.click();
    if (!state.isHost || !state.roomCode) return;
    const input = document.getElementById("extra-anilist-input");
    const username = input.value.trim();
    if (!username) return;

    const extra = [...(state.roomData?.settings?.extraAniListUsers || [])];
    if (!extra.some((u) => u.toLowerCase() === username.toLowerCase())) {
        extra.push(username);
        await updateDoc(doc(db, "rooms", state.roomCode), {
            "settings.extraAniListUsers": extra
        });
        setTimeout(recomputeMergedAniListPool, 150);
    }
    input.value = "";
};

window.removeExtraAniListUser = async function (username) {
    sfx.click();
    if (!state.isHost || !state.roomCode) return;
    const extra = (state.roomData?.settings?.extraAniListUsers || []).filter(
        (u) => u.toLowerCase() !== username.toLowerCase()
    );
    await updateDoc(doc(db, "rooms", state.roomCode), {
        "settings.extraAniListUsers": extra
    });
    setTimeout(recomputeMergedAniListPool, 150);
};

window.syncHostSettingsToFirestore = async function () {
    if (!state.isHost || !state.roomCode) return;
    const statuses = Array.from(document.querySelectorAll('input[name="cfg-status"]:checked')).map((el) => el.value);
    if (statuses.length === 0) {
        statuses.push("COMPLETED");
        document.querySelector('input[name="cfg-status"][value="COMPLETED"]').checked = true;
    }

    const mode = document.getElementById("cfg-mode").value === "text" ? "text" : "qcm";
    const roleFilter = document.getElementById("cfg-role").value;
    const totalRounds = parseInt(document.getElementById("cfg-rounds").value, 10) || 10;
    const roundDuration = parseInt(document.getElementById("cfg-duration").value, 10) || 15;

    await updateDoc(doc(db, "rooms", state.roomCode), {
        "settings.statuses": statuses,
        "settings.mode": mode,
        "settings.roleFilter": roleFilter,
        "settings.totalRounds": totalRounds,
        "settings.roundDuration": roundDuration
    });
};

window.copyRoomInvite = function (type) {
    sfx.click();
    if (!state.roomCode) return;
    const inviteUrl = new URL(window.location.href);
    inviteUrl.searchParams.set("room", state.roomCode);
    const textToCopy = type === "link" ? inviteUrl.toString() : state.roomCode;

    navigator.clipboard.writeText(textToCopy).then(() => {
        showToast("Copié !", type === "link" ? "Lien d'invitation copié dans le presse-papiers." : `Code ${state.roomCode} copié.`, "success");
    }).catch(() => {
        showToast("Copie manuelle", textToCopy, "info");
    });
};

async function fetchAniList(query, variables) {
    const res = await fetch(ANILIST_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({ query, variables })
    });
    if (!res.ok) {
        throw new Error(`Erreur AniList HTTP ${res.status}`);
    }
    const json = await res.json();
    if (json.errors && json.errors.length) {
        throw new Error(json.errors[0].message || "Erreur GraphQL AniList");
    }
    return json.data;
}

async function getUserAnimeList(userName, statuses) {
    const query = `
        query ($userName: String, $statuses: [MediaListStatus]) {
            MediaListCollection(userName: $userName, type: ANIME, status_in: $statuses) {
                lists {
                    entries {
                        media {
                            id
                            title { romaji english native }
                        }
                    }
                }
            }
        }
    `;
    const data = await fetchAniList(query, { userName, statuses });
    const mediaMap = new Map();
    const lists = data?.MediaListCollection?.lists || [];
    for (const list of lists) {
        for (const entry of list.entries || []) {
            if (entry?.media?.id) {
                const m = entry.media;
                const title = m.title.english || m.title.romaji || m.title.native || "Animé inconnu";
                mediaMap.set(m.id, { id: m.id, title });
            }
        }
    }
    return Array.from(mediaMap.values());
