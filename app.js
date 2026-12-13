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
    opVolume: parseFloat(localStorage.getItem("aniquiz_op_vol") || "0.6"),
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

window.updateOpVolume = function (val) {
    const v = Math.max(0, Math.min(1, parseFloat(val)));
    state.opVolume = v;
    localStorage.setItem("aniquiz_op_vol", String(v));
    const player = document.getElementById("op-audio-player");
    if (player) player.volume = v;
};

function stopOpeningAudio() {
    const player = document.getElementById("op-audio-player");
    if (player) {
        player.pause();
        player.removeAttribute("src");
        player.load();
    }
}

window.forcePlayOpeningAudio = function () {
    const player = document.getElementById("op-audio-player");
    const badge = document.getElementById("op-status-badge");
    if (!player || !player.src) return;
    player.volume = state.opVolume;
    player.play()
        .then(() => {
            if (badge) badge.textContent = "Lecture en cours...";
        })
        .catch(() => {
            if (badge) badge.textContent = "Cliquez sur Lancer l'audio";
        });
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
    if (viewId !== "view-game") {
        stopOpeningAudio();
    }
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
            const volSlider = document.getElementById("op-volume-slider");
            if (volSlider) volSlider.value = String(state.opVolume);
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
    stopOpeningAudio();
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
        stopOpeningAudio();
        showView("view-reveal");
        renderRevealScreen(room, roundIdx);
        return;
    }

    if (phase === "gameover") {
        state.lastPhase = "gameover";
        if (state.timerInterval) { clearInterval(state.timerInterval); state.timerInterval = null; }
        stopOpeningAudio();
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

    const modeVal = cfg.mode || "qcm";
    document.getElementById("cfg-mode").value = modeVal;
    document.getElementById("cfg-role").value = cfg.roleFilter || "ALL";
    document.getElementById("cfg-rounds").value = String(cfg.totalRounds || 10);
    document.getElementById("cfg-duration").value = String(cfg.roundDuration || 15);

    const isOpMode = modeVal.startsWith("op_");
    document.getElementById("cfg-role-wrapper").classList.toggle("opacity-40", isOpMode);
    document.getElementById("cfg-role").disabled = !state.isHost || isOpMode;

    document.querySelectorAll(".host-only-input").forEach((el) => {
        if (el.id === "cfg-role") return;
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

    const mode = document.getElementById("cfg-mode").value;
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
                            synonyms
                            coverImage { large medium }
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
                const altTitles = [m.title.romaji, m.title.english, ...(m.synonyms || [])].filter(Boolean);
                const cover = m.coverImage?.large || m.coverImage?.medium || "";
                mediaMap.set(m.id, { id: m.id, title, altTitles, cover });
            }
        }
    }
    return Array.from(mediaMap.values());
}

async function getAnimeCharacters(mediaId, roleFilter) {
    const query = `
        query ($mediaId: Int, $role: CharacterRole) {
            Media(id: $mediaId) {
                title { romaji english }
                characters(role: $role, sort: [FAVOURITES_DESC, ID], perPage: 15) {
                    edges {
                        role
                        node {
                            id
                            name { full native alternative }
                            image { large medium }
                        }
                    }
                }
            }
        }
    `;
    const variables = { mediaId };
    if (roleFilter === "MAIN") variables.role = "MAIN";

    const data = await fetchAniList(query, variables);
    const animeTitle = data?.Media?.title?.english || data?.Media?.title?.romaji || "Animé";
    const edges = data?.Media?.characters?.edges || [];

    return edges
        .map((e) => {
            const node = e.node;
            const img = node?.image?.large || node?.image?.medium;
            const fullName = node?.name?.full;
            if (!node?.id || !img || !fullName) return null;
            return {
                id: node.id,
                name: fullName,
                alternatives: node.name.alternative || [],
                image: img,
                role: e.role || "MAIN",
                animeTitle
            };
        })
        .filter(Boolean);
}

async function getAnimeOpeningFromAnimeThemes(media) {
    const url = `${ANIMETHEMES_ENDPOINT}/anime?filter[has]=resources&filter[site]=AniList&filter[external_id]=${media.id}&include=animethemes.animethemeentries.videos.audio,animethemes.song.artists`;
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) return null;
    const json = await res.json();
    const animeObj = json?.anime?.[0];
    if (!animeObj || !Array.isArray(animeObj.animethemes)) return null;

    const openings = animeObj.animethemes.filter((t) => t.type === "OP");
    if (openings.length === 0) return null;

    const chosenOp = openings[Math.floor(Math.random() * openings.length)];
    const entries = chosenOp.animethemeentries || [];
    let audioUrl = null;
    let videoUrl = null;

    for (const entry of entries) {
        for (const vid of entry.videos || []) {
            if (vid.audio?.link && !audioUrl) audioUrl = vid.audio.link;
            if (vid.link && !videoUrl) videoUrl = vid.link;
        }
    }

    const playableUrl = audioUrl || videoUrl;
    if (!playableUrl) return null;

    const songTitle = chosenOp.song?.title || "Opening inconnu";
    const artists = (chosenOp.song?.artists || []).map((a) => a.name).filter(Boolean).join(", ");
    const opLabel = chosenOp.slug || "OP";

    return {
        audioUrl: playableUrl,
        opLabel,
        songTitle: artists ? `${songTitle} — ${artists}` : songTitle
    };
}

function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

window.startMultiplayerGame = async function () {
    sfx.click();
    if (!state.isHost || !state.roomCode) return;

    const cfg = state.roomData?.settings || {};
    const pool = cfg.mergedAniListPool || [];
    if (pool.length === 0) {
        showToast("Liste AniList manquante", "Ajoutez au moins un pseudo AniList (le vôtre ou un compte supplémentaire) avant de lancer.", "warn");
        return;
    }

    for (const p of state.players) {
        await updateDoc(doc(db, "rooms", state.roomCode, "players", p.uid), {
            score: 0,
            answeredRound: -1,
            lastPointsEarned: 0,
            lastAnswerCorrect: false,
            lastAnswerLabel: "",
            lastResponseTimeMs: null
        });
    }

    await updateDoc(doc(db, "rooms", state.roomCode), {
        phase: "building",
        roundIndex: 0,
        deck: [],
        history: []
    });
};

async function hostBuildAndStartDeck(room) {
    const cfg = room.settings || {};
    const pool = cfg.mergedAniListPool || [];
    const statuses = cfg.statuses || ["COMPLETED", "CURRENT"];
    const roleFilter = cfg.roleFilter || "ALL";
    const totalRounds = cfg.totalRounds || 10;
    const mode = cfg.mode || "qcm";
    const isOpMode = mode.startsWith("op_");

    const statusText = document.getElementById("building-status-text");
    const progressBar = document.getElementById("building-progress-bar");

    try {
        statusText.textContent = `Récupération des listes AniList (${pool.join(", ")})...`;
        progressBar.style.width = "20%";

        const mediaMap = new Map();
        for (const username of pool) {
            try {
                const list = await getUserAnimeList(username, statuses);
                for (const m of list) {
                    if (!mediaMap.has(m.id)) {
                        mediaMap.set(m.id, { ...m, sourceUser: username });
                    }
                }
            } catch (e) {
                console.warn(`Impossible de charger la liste de ${username}:`, e);
            }
        }

        const allMedia = Array.from(mediaMap.values());
        if (allMedia.length < 4) {
            throw new Error("Il faut au moins 4 animés différents dans les listes sélectionnées.");
        }

        let deck = [];

        if (isOpMode) {
            const candidates = shuffleArray(allMedia).slice(0, Math.min(35, allMedia.length));
            statusText.textContent = `Recherche des openings audio (${candidates.length} animés analysés)...`;
            progressBar.style.width = "55%";

            const opPool = [];
            for (let i = 0; i < candidates.length && opPool.length < totalRounds; i++) {
                const media = candidates[i];
                try {
                    const opData = await getAnimeOpeningFromAnimeThemes(media);
                    if (opData) {
                        opPool.push({
                            kind: "opening",
                            id: media.id,
                            name: media.title,
                            alternatives: media.altTitles || [],
                            image: media.cover,
                            animeTitle: media.title,
                            sourceUser: media.sourceUser,
                            audioUrl: opData.audioUrl,
                            opLabel: opData.opLabel,
                            songTitle: opData.songTitle
                        });
                    }
                } catch (_) {}
                await new Promise((r) => setTimeout(r, 140));
            }

            if (opPool.length < 2) {
                throw new Error("Pas assez d'openings audio trouvés sur AnimeThemes pour ces listes.");
            }

            progressBar.style.width = "90%";
            statusText.textContent = "Finalisation du Blind Test...";

            const allAnimeTitles = allMedia.map((m) => m.title);
            deck = shuffleArray(opPool).slice(0, Math.min(totalRounds, opPool.length)).map((item) => {
                const distractors = shuffleArray(allAnimeTitles.filter((t) => t !== item.name)).slice(0, 3);
                const options = shuffleArray([item.name, ...distractors]);
                return { ...item, options };
            });
        } else {
            const sampledMedia = shuffleArray(allMedia).slice(0, Math.min(28, allMedia.length));
            statusText.textContent = `Extraction des personnages sur ${sampledMedia.length} animés...`;
            progressBar.style.width = "55%";

            const charPool = [];
            const seenCharIds = new Set();

            for (let i = 0; i < sampledMedia.length; i++) {
                const media = sampledMedia[i];
                try {
                    const chars = await getAnimeCharacters(media.id, roleFilter);
                    for (const c of chars) {
                        if (!seenCharIds.has(c.id)) {
                            seenCharIds.add(c.id);
                            charPool.push({
                                kind: "character",
                                ...c,
                                sourceUser: media.sourceUser
                            });
                        }
                    }
                } catch (_) {}
                if (i % 4 === 0) {
                    await new Promise((r) => setTimeout(r, 120));
                }
            }

            if (charPool.length < 4) {
                throw new Error("Pas assez de personnages trouvés pour créer un quiz.");
            }

            progressBar.style.width = "90%";
            statusText.textContent = "Finalisation des manches...";

            const chosen = shuffleArray(charPool).slice(0, Math.min(totalRounds, charPool.length));
            const allNames = charPool.map((c) => c.name);

            deck = chosen.map((c) => {
                const distractors = shuffleArray(allNames.filter((n) => n !== c.name)).slice(0, 3);
                const options = shuffleArray([c.name, ...distractors]);
                return {
                    kind: "character",
                    id: c.id,
                    name: c.name,
                    alternatives: c.alternatives || [],
                    image: c.image,
                    role: c.role,
                    animeTitle: c.animeTitle,
                    sourceUser: c.sourceUser,
                    options
                };
            });
        }

        progressBar.style.width = "100%";
        await updateDoc(doc(db, "rooms", state.roomCode), {
            phase: "playing",
            roundIndex: 0,
            roundStartedAt: serverTimestamp(),
            deck,
            history: []
        });
    } catch (err) {
        console.error("Erreur génération deck:", err);
        showToast("Erreur de préparation", err.message || "Impossible de générer la partie.", "error");
        await updateDoc(doc(db, "rooms", state.roomCode), { phase: "lobby" });
    }
}

function setupRoundForPlayer(room, roundIdx) {
    const deck = room.deck || [];
    const card = deck[roundIdx];
    if (!card) return;

    state.myAnswer = null;
    state.usedHint = false;
    state.questionStartTime = Date.now();

    const cfg = room.settings || {};
    const totalRounds = deck.length;
    const duration = cfg.roundDuration || 15;
    const mode = cfg.mode || "qcm";
    const isOpRound = card.kind === "opening" || mode.startsWith("op_");
    const isTextMode = mode === "text" || mode === "op_text";

    document.getElementById("game-round-current").textContent = String(roundIdx + 1);
    document.getElementById("game-round-total").textContent = String(totalRounds);

    const me = state.players.find((p) => p.uid === state.user?.uid);
    document.getElementById("game-my-score").textContent = `${me?.score || 0} pts`;

    const charStage = document.getElementById("game-character-stage");
    const opStage = document.getElementById("game-op-stage");

    if (isOpRound) {
        charStage.classList.add("hidden");
        opStage.classList.remove("hidden");
        opStage.classList.add("flex");

        const opHintBtn = document.getElementById("op-hint-btn");
        const opHintBox = document.getElementById("op-hint-box");
        opHintBtn.disabled = false;
        opHintBtn.classList.remove("opacity-50", "cursor-not-allowed");
        opHintBox.classList.add("hidden");
        document.getElementById("op-hint-song").textContent = `${card.opLabel || "OP"} — ${card.songTitle || "Inconnu"}`;

        const audioPlayer = document.getElementById("op-audio-player");
        const badge = document.getElementById("op-status-badge");
        if (audioPlayer && card.audioUrl) {
            audioPlayer.src = card.audioUrl;
            audioPlayer.volume = state.opVolume;
            audioPlayer.currentTime = 0;
            audioPlayer.play()
                .then(() => {
                    if (badge) badge.textContent = "Lecture en cours...";
                })
                .catch(() => {
                    if (badge) badge.textContent = "Cliquez sur Lancer l'audio";
                });
        }
    } else {
        stopOpeningAudio();
        opStage.classList.add("hidden");
        opStage.classList.remove("flex");
        charStage.classList.remove("hidden");

        const imgEl = document.getElementById("game-char-image");
        imgEl.src = card.image;
        imgEl.alt = "Personnage à deviner";
        document.getElementById("game-role-pill").textContent = card.role === "MAIN" ? "PRINCIPAL" : "SECONDAIRE";

        const hintBtn = document.getElementById("game-hint-btn");
        const hintBox = document.getElementById("game-hint-box");
        hintBtn.disabled = false;
        hintBtn.classList.remove("opacity-50", "cursor-not-allowed");
        hintBox.classList.add("hidden");
        document.getElementById("game-hint-anime").textContent = card.animeTitle;
    }

    const feedbackEl = document.getElementById("game-answered-feedback");
    feedbackEl.classList.add("hidden");
    feedbackEl.textContent = "";

    const qcmBox = document.getElementById("game-qcm-container");
    const textForm = document.getElementById("game-text-form");
    const textInput = document.getElementById("game-text-input");
    const textBtn = document.getElementById("game-text-submit-btn");
    const textHelper = document.getElementById("game-text-helper");

    if (isTextMode) {
        qcmBox.classList.add("hidden");
        qcmBox.classList.remove("grid");
        textForm.classList.remove("hidden");
        textInput.value = "";
        textInput.placeholder = isOpRound ? "Tapez le titre de l'animé (anglais ou romaji)..." : "Tapez le prénom, nom ou nom complet...";
        textHelper.textContent = isOpRound
            ? "Titre anglais, romaji ou synonyme officiel accepté (accents et majuscules ignorés)."
            : "Les accents et majuscules sont ignorés ; le prénom ou le nom seul peut suffire.";
        textInput.disabled = false;
        textBtn.disabled = false;
        setTimeout(() => textInput.focus(), 100);
    } else {
        textForm.classList.add("hidden");
        qcmBox.classList.remove("hidden");
        qcmBox.classList.add("grid");
        qcmBox.innerHTML = (card.options || []).map((opt) => `
            <button type="button" onclick="submitQcmAnswer('${escapeJsString(opt)}')" class="qcm-option-btn p-4 rounded-xl bg-ani-input hover:bg-ani-surfaceLight border border-white/10 hover:border-ani-blue text-left text-sm font-bold text-white transition-all flex items-center justify-between gap-2">
                <span>${escapeHtml(opt)}</span>
                <i class="fa-solid fa-chevron-right text-xs text-ani-muted"></i>
            </button>
        `).join("");
    }

    startRoundTimer(duration, roundIdx);
}

function startRoundTimer(durationSec, roundIdx) {
    if (state.timerInterval) clearInterval(state.timerInterval);
    const timerText = document.getElementById("game-timer-text");
    const timerFill = document.getElementById("game-timer-bar-fill");

    const updateDisplay = () => {
        const elapsedSec = (Date.now() - state.questionStartTime) / 1000;
        const remaining = Math.max(0, Math.ceil(durationSec - elapsedSec));
        const pct = Math.max(0, Math.min(100, ((durationSec - elapsedSec) / durationSec) * 100));

        timerText.textContent = `${remaining}s`;
        timerText.className = remaining <= 4
            ? "font-mono font-black text-xl text-ani-pink animate-pulse"
            : "font-mono font-black text-xl text-white";
        timerFill.style.height = `${pct}%`;

        if (remaining > 0 && remaining <= 3 && !state.myAnswer) {
            sfx.tick();
        }

        if (elapsedSec >= durationSec) {
            clearInterval(state.timerInterval);
            state.timerInterval = null;
            if (!state.myAnswer) {
                recordPlayerAnswer(false, "Temps écoulé", 0);
            }
            if (state.isHost && state.roomData?.phase === "playing" && state.roomData?.roundIndex === roundIdx) {
                setTimeout(() => revealCurrentRound(roundIdx), 600);
            }
        }
    };

    updateDisplay();
    state.timerInterval = setInterval(updateDisplay, 250);
}

window.requestHint = function () {
    if (state.usedHint || state.myAnswer) return;
    sfx.click();
    state.usedHint = true;
    const btn = document.getElementById("game-hint-btn");
    btn.disabled = true;
    btn.classList.add("opacity-50", "cursor-not-allowed");
    document.getElementById("game-hint-box").classList.remove("hidden");
};

window.requestOpHint = function () {
    if (state.usedHint || state.myAnswer) return;
    sfx.click();
    state.usedHint = true;
    const btn = document.getElementById("op-hint-btn");
    btn.disabled = true;
    btn.classList.add("opacity-50", "cursor-not-allowed");
    document.getElementById("op-hint-box").classList.remove("hidden");
};

window.submitQcmAnswer = function (chosenOption) {
    if (state.myAnswer) return;
    const roundIdx = state.roomData?.roundIndex ?? 0;
    const card = state.roomData?.deck?.[roundIdx];
    if (!card) return;

    const isCorrect = normalizeName(chosenOption) === normalizeName(card.name);
    document.querySelectorAll(".qcm-option-btn").forEach((btn) => {
        btn.disabled = true;
        btn.classList.add("opacity-60");
    });
    recordPlayerAnswer(isCorrect, chosenOption, calculatePoints(isCorrect));
};

window.submitTextAnswer = function (event) {
    event.preventDefault();
    if (state.myAnswer) return;
    const input = document.getElementById("game-text-input");
    const guess = input.value.trim();
    if (!guess) return;

    const roundIdx = state.roomData?.roundIndex ?? 0;
    const card = state.roomData?.deck?.[roundIdx];
    if (!card) return;

    const isCorrect = card.kind === "opening"
        ? isGuessMatchingAnime(guess, card)
        : isGuessMatchingCharacter(guess, card);

    input.disabled = true;
    document.getElementById("game-text-submit-btn").disabled = true;
    recordPlayerAnswer(isCorrect, guess, calculatePoints(isCorrect));
};

function calculatePoints(isCorrect) {
    if (!isCorrect) return 0;
    const durationMs = ((state.roomData?.settings?.roundDuration || 15) * 1000);
    const elapsedMs = Math.max(0, Math.min(durationMs, Date.now() - (state.questionStartTime || Date.now())));
    const speedRatio = Math.max(0.25, 1 - (elapsedMs / durationMs) * 0.75);
    let pts = Math.round(1000 * speedRatio);
    if (state.usedHint) pts = Math.round(pts * 0.7);
    return Math.max(100, pts);
}

async function recordPlayerAnswer(isCorrect, answerLabel, pointsEarned) {
    const roundIdx = state.roomData?.roundIndex ?? 0;
    const responseTimeMs = Math.max(0, Date.now() - (state.questionStartTime || Date.now()));
    state.myAnswer = { isCorrect, answerLabel, pointsEarned };

    if (isCorrect) sfx.correct();
    else sfx.wrong();

    const fb = document.getElementById("game-answered-feedback");
    fb.classList.remove("hidden");
    if (isCorrect) {
        fb.className = "p-4 rounded-xl bg-ani-green/15 border border-ani-green/35 text-center text-sm font-bold text-emerald-200";
        fb.textContent = `Bonne réponse (+${pointsEarned} pts) ! En attente des autres joueurs...`;
    } else {
        fb.className = "p-4 rounded-xl bg-red-500/15 border border-red-500/35 text-center text-sm font-bold text-red-200";
        fb.textContent = `${answerLabel === "Temps écoulé" ? "Temps écoulé !" : "Mauvaise réponse."} En attente des autres joueurs...`;
    }

    if (!state.roomCode || !state.user) return;
    const me = state.players.find((p) => p.uid === state.user.uid);
    const newScore = (me?.score || 0) + pointsEarned;
    document.getElementById("game-my-score").textContent = `${newScore} pts`;

    try {
        await updateDoc(doc(db, "rooms", state.roomCode, "players", state.user.uid), {
            score: newScore,
            answeredRound: roundIdx,
            lastPointsEarned: pointsEarned,
            lastAnswerCorrect: isCorrect,
            lastAnswerLabel: answerLabel,
            lastResponseTimeMs: responseTimeMs
        });
    } catch (err) {
        console.error("Erreur enregistrement réponse:", err);
    }
}

function renderGameLeaderboard() {
    const listEl = document.getElementById("game-live-leaderboard");
    const countEl = document.getElementById("game-answered-count");
    if (!listEl || !countEl) return;

    const roundIdx = state.roomData?.roundIndex ?? 0;
    const answeredCount = state.players.filter((p) => p.answeredRound === roundIdx).length;
    countEl.textContent = `${answeredCount}/${state.players.length} ont répondu`;

    listEl.innerHTML = state.players.map((p, idx) => {
        const hasAnswered = p.answeredRound === roundIdx;
        const statusBadge = hasAnswered
            ? `<span class="px-2 py-0.5 rounded-md bg-ani-green/20 text-ani-green text-[11px] font-bold"><i class="fa-solid fa-check"></i></span>`
            : `<span class="px-2 py-0.5 rounded-md bg-white/5 text-ani-muted text-[11px]"><i class="fa-regular fa-hourglass-half"></i></span>`;

        return `
            <div class="flex items-center justify-between p-3 rounded-xl bg-ani-input/80 border border-white/5">
                <div class="flex items-center gap-2.5 min-w-0">
                    <span class="font-mono text-xs font-bold text-ani-muted w-4">#${idx + 1}</span>
                    <span class="font-bold text-sm text-white truncate">${escapeHtml(p.nickname)}</span>
                </div>
                <div class="flex items-center gap-2.5 shrink-0">
                    <span class="font-display font-extrabold text-sm text-ani-blue">${p.score || 0}</span>
                    ${statusBadge}
                </div>
            </div>
        `;
    }).join("");

    if (
        state.isHost &&
        state.roomData?.phase === "playing" &&
        state.players.length > 0 &&
        answeredCount >= state.players.length
    ) {
        setTimeout(() => revealCurrentRound(roundIdx), 500);
    }
}

async function revealCurrentRound(roundIdx) {
    if (!state.isHost || !state.roomCode || state.roomData?.phase !== "playing" || state.roomData?.roundIndex !== roundIdx) {
        return;
    }
    await updateDoc(doc(db, "rooms", state.roomCode), {
        phase: "reveal"
    });
}

function renderRevealScreen(room, roundIdx) {
    const card = room.deck?.[roundIdx];
    if (!card) return;

    document.getElementById("reveal-round-num").textContent = String(roundIdx + 1);
    document.getElementById("reveal-char-image").src = card.image || "";
    document.getElementById("reveal-char-image").alt = card.name;
    document.getElementById("reveal-char-name").textContent = card.name;

    const subtitleEl = document.getElementById("reveal-subtitle-line");
    if (card.kind === "opening") {
        subtitleEl.innerHTML = `
            <strong class="text-ani-purple">${escapeHtml(card.opLabel || "OP")}</strong> :
            <span class="text-white font-semibold">${escapeHtml(card.songTitle || "")}</span>
            ${card.sourceUser ? `<span class="text-xs ml-2 text-ani-muted/80">(Liste de ${escapeHtml(card.sourceUser)})</span>` : ""}
        `;
    } else {
        subtitleEl.innerHTML = `
            Tiré de <strong class="text-ani-blue">${escapeHtml(card.animeTitle)}</strong>
            ${card.sourceUser ? `<span class="text-xs ml-2 text-ani-muted/80">(Liste de ${escapeHtml(card.sourceUser)})</span>` : ""}
        `;
    }

    const resEl = document.getElementById("reveal-players-results");
    resEl.innerHTML = state.players.map((p) => {
        const ok = p.answeredRound === roundIdx && p.lastAnswerCorrect;
        const pts = p.answeredRound === roundIdx ? (p.lastPointsEarned || 0) : 0;
        const label = p.answeredRound === roundIdx ? (p.lastAnswerLabel || "—") : "Pas de réponse";
        return `
            <div class="p-3.5 rounded-xl bg-ani-input border ${ok ? "border-ani-green/40" : "border-white/10"} flex items-center justify-between gap-3">
                <div class="min-w-0">
                    <div class="font-bold text-sm text-white truncate">${escapeHtml(p.nickname)}</div>
                    <div class="text-xs ${ok ? "text-ani-green" : "text-ani-muted"} truncate">${escapeHtml(label)}</div>
                </div>
                <div class="font-display font-black text-base ${ok ? "text-ani-green" : "text-ani-muted"} shrink-0">
                    ${ok ? `+${pts}` : "0"} pts
                </div>
            </div>
        `;
    }).join("");

    const nextBtn = document.getElementById("host-next-round-btn");
    const autoText = document.getElementById("reveal-auto-next-text");
    const isLast = roundIdx + 1 >= (room.deck?.length || 0);
    nextBtn.innerHTML = isLast
        ? `<span>Voir le podium final</span><i class="fa-solid fa-trophy"></i>`
        : `<span>Manche suivante</span><i class="fa-solid fa-forward-step"></i>`;

    if (state.isHost) {
        nextBtn.classList.remove("hidden");
        autoText.textContent = "À vous de lancer la suite.";
    } else {
        nextBtn.classList.add("hidden");
        autoText.textContent = "En attente de l'hôte pour passer à la suite...";
    }
}

window.hostAdvanceFromReveal = async function () {
    sfx.click();
    if (!state.isHost || !state.roomCode || !state.roomData) return;
    const currentIdx = state.roomData.roundIndex ?? 0;
    const total = state.roomData.deck?.length || 0;

    if (currentIdx + 1 >= total) {
        await updateDoc(doc(db, "rooms", state.roomCode), { phase: "gameover" });
    } else {
        await updateDoc(doc(db, "rooms", state.roomCode), {
            phase: "playing",
            roundIndex: currentIdx + 1,
            roundStartedAt: serverTimestamp()
        });
    }
};

function renderGameOverScreen(room) {
    sfx.fanfare();
    const sorted = [...state.players].sort((a, b) => (b.score || 0) - (a.score || 0));

    const podiumEl = document.getElementById("podium-top3");
    const medals = [
        { rank: 1, color: "text-ani-gold border-ani-gold/40 bg-ani-gold/10", icon: "fa-crown", order: "sm:order-2 sm:scale-105" },
        { rank: 2, color: "text-slate-300 border-slate-400/30 bg-slate-400/10", icon: "fa-medal", order: "sm:order-1" },
        { rank: 3, color: "text-amber-600 border-amber-600/30 bg-amber-600/10", icon: "fa-award", order: "sm:order-3" }
    ];

    podiumEl.innerHTML = sorted.slice(0, 3).map((p, idx) => {
        const m = medals[idx];
        return `
            <div class="p-5 rounded-2xl border ${m.color} ${m.order} flex flex-col items-center space-y-2">
                <i class="fa-solid ${m.icon} text-2xl"></i>
                <span class="text-xs font-extrabold uppercase tracking-wider opacity-80">#${m.rank}</span>
                <div class="font-display font-black text-lg text-white truncate max-w-full">${escapeHtml(p.nickname)}</div>
                <div class="font-display font-black text-2xl ${m.color.split(" ")[0]}">${p.score || 0} pts</div>
            </div>
        `;
    }).join("");

    const fullRankEl = document.getElementById("final-full-ranking");
    fullRankEl.innerHTML = sorted.map((p, idx) => `
        <div class="flex items-center justify-between px-4 py-2.5 rounded-xl bg-ani-input/80 border border-white/5 text-sm">
            <div class="flex items-center gap-3">
                <span class="font-mono font-bold text-ani-muted">#${idx + 1}</span>
                <span class="font-bold text-white">${escapeHtml(p.nickname)}</span>
            </div>
            <span class="font-display font-extrabold text-ani-blue">${p.score || 0} pts</span>
        </div>
    `).join("");

    document.getElementById("host-replay-btn").classList.toggle("hidden", !state.isHost);

    const gridEl = document.getElementById("gameover-characters-grid");
    gridEl.innerHTML = (room.deck || []).map((c) => `
        <div class="rounded-xl bg-ani-input border border-white/10 overflow-hidden flex flex-col">
            <img src="${c.image}" alt="${escapeHtml(c.name)}" class="w-full h-36 object-cover">
            <div class="p-2.5 space-y-0.5">
                <div class="font-bold text-xs text-white truncate">${escapeHtml(c.name)}</div>
                <div class="text-[11px] text-ani-muted truncate">${escapeHtml(c.kind === "opening" ? (c.songTitle || c.opLabel) : c.animeTitle)}</div>
            </div>
        </div>
    `).join("");
}

window.hostReturnToLobby = async function () {
    sfx.click();
    if (!state.isHost || !state.roomCode) return;
    for (const p of state.players) {
        await updateDoc(doc(db, "rooms", state.roomCode, "players", p.uid), {
            score: 0,
            answeredRound: -1,
            lastPointsEarned: 0,
            lastAnswerCorrect: false,
            lastAnswerLabel: "",
            lastResponseTimeMs: null
        });
    }
    await updateDoc(doc(db, "rooms", state.roomCode), {
        phase: "lobby",
        roundIndex: 0,
        deck: []
    });
};

function normalizeName(str) {
    return (str || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9\s]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function isGuessMatchingCharacter(guess, card) {
    const g = normalizeName(guess);
    if (!g || g.length < 2) return false;
    const candidates = [card.name, ...(card.alternatives || [])].filter(Boolean);

    for (const cand of candidates) {
        const n = normalizeName(cand);
        if (!n) continue;
        if (g === n) return true;
        const parts = n.split(" ").filter((part) => part.length >= 3);
        if (parts.some((part) => g === part)) return true;
    }
    return false;
}

function isGuessMatchingAnime(guess, card) {
    const g = normalizeName(guess);
    if (!g || g.length < 3) return false;
    const candidates = [card.name, card.animeTitle, ...(card.alternatives || [])].filter(Boolean);

    for (const cand of candidates) {
        const n = normalizeName(cand);
        if (!n) continue;
        if (g === n) return true;
        if (g.length >= 5 && (n.includes(g) || g.includes(n))) return true;
    }
    return false;
}

function escapeHtml(str) {
    return String(str || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function escapeJsString(str) {
    return String(str || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}