// Core game state and initialization

const GAME_CONFIG = {
    SUBMIT_TIME_LIMIT: 45, // seconds
    RESULTS_DISPLAY_TIME: 15, // seconds
    MIN_PLAYERS: 2, // Minimum total players (human + AI) to start/continue
    TARGET_PLAYERS: 4, // Ideal number of players; AI will fill up to this if needed
    MAX_AI_PLAYERS: 3, // Don't add more AI than this
    TEAM_IDS: ['A', 'B'], // Possible teams
    TEAM_COLORS: { A: '#ff79c6', B: '#8be9fd' }, // Corresponds to CSS
    VAMPIRE_THRESHOLD: 3, // Score needed to become a vampire
    ROUND_POINTS: {
        WIN: 3,       // Points for winning a round
        TEAM_WIN: 1,  // Points for team member winning
    },
    AUTO_START_DELAY: 5000, // ms to wait before auto-starting new round (Increased slightly)
    SCORE_TO_WIN: 15  // Score needed to win the game
};

// Global state
const gameState = {
    room: null,
    timerInterval: null, // For round timing (submit, results)
    startGameTimeout: null, // For the delay before starting game from waiting
    lastWinner: null,
    pendingAiResponses: {},
    vampireAnimation: null,
    sounds: {
        submit: null,
        win: null,
        cringe: null
    },
    gameOver: false
};

// Initialize game and connection
async function initializeGame() {
    console.log("Initializing game...");
    container.dataset.phase = 'loading';
    waitingOverlay.textContent = 'Connecting...';

    try {
        // Initialize room connection
        gameState.room = new WebsimSocket();
        const room = gameState.room;

        await room.initialize();
        console.log("Connected! Client ID:", room.clientId);
        waitingOverlay.textContent = 'Joining room...';

        // Set up subscriptions
        room.subscribePresence(handlePresenceUpdate);
        room.subscribeRoomState(handleRoomStateUpdate);
        room.subscribePresenceUpdateRequests(handlePresenceUpdateRequest);
        room.onmessage = handleMessage;

        // Host election / joining logic
        // Use a small delay to allow initial presence/state sync
        await new Promise(resolve => setTimeout(resolve, 200));

        const currentRoomState = room.roomState;
        const currentPeers = room.peers;
        let isHost = false;

        if (!currentRoomState?.hostClientId) {
             // Potential race condition: multiple clients might try to become host.
             // Use sorted IDs to deterministically elect the host.
             const sortedPeerIds = Object.keys(currentPeers).sort();
             if (sortedPeerIds.length > 0 && sortedPeerIds[0] === room.clientId) {
                console.log("No host found. Electing myself as host.");
                isHost = true;
                // Host initializes essential room state
                // Using updateRoomState will merge, ensure we set defaults correctly
                room.updateRoomState({
                    hostClientId: room.clientId,
                    gamePhase: 'waiting',
                    scenario: null,
                    submissions: {}, // Use empty objects instead of null
                    results: null,
                    roundStartTime: null,
                    teams: {},
                    aiPlayers: {},
                    scores: {},
                    teamScores: { A: 0, B: 0 },
                    roundNumber: 0,
                    vampires: {},
                    gameWinner: null
                });
             } else {
                 console.log("Waiting for host to initialize state...");
             }
        } else {
            console.log("Host already exists:", currentRoomState.hostClientId);
            // If I am the host reconnecting, maybe assert control? For now, just log.
            if (currentRoomState.hostClientId === room.clientId) {
                isHost = true;
                console.log("Reconnected as host.");
                 // Ensure essential state fields exist if reconnecting as host
                 // Merging should handle this, but belt-and-suspenders approach:
                 room.updateRoomState({
                     hostClientId: room.clientId, // Re-assert host
                     gamePhase: currentRoomState.gamePhase || 'waiting',
                     teams: currentRoomState.teams || {},
                     aiPlayers: currentRoomState.aiPlayers || {},
                     scores: currentRoomState.scores || {},
                     teamScores: currentRoomState.teamScores || { A: 0, B: 0 },
                     vampires: currentRoomState.vampires || {},
                     gameWinner: currentRoomState.gameWinner || null,
                     submissions: currentRoomState.submissions || {},
                     roundNumber: currentRoomState.roundNumber || 0
                 });
            }
             // Update UI based on existing state immediately
             updateUIBasedOnState(currentRoomState, room.presence);
        }


        // Initialize my own presence with default values if not already set
        const myCurrentPresence = room.presence[room.clientId] || {};
        room.updatePresence({
            status: myCurrentPresence.status || 'waiting',
            score: myCurrentPresence.score || 0,
            isVampire: myCurrentPresence.isVampire || false
        });

         // Perform initial UI update and state check after setup
         handleRoomStateUpdate(room.roomState); // Trigger initial state processing
         handlePresenceUpdate(room.presence); // Trigger initial presence processing

        // Initialize sounds
        initSounds();

        console.log("Initialization complete.");
        // Waiting overlay will be hidden by updateUIBasedOnState when phase changes from 'loading'/'waiting'

    } catch (error) {
        console.error("Initialization failed:", error);
        waitingOverlay.textContent = `Connection failed: ${error.message}. Please refresh.`;
        container.dataset.phase = 'error'; // Add an error phase for clarity
    }
}

function initSounds() {
    // Create audio contexts for sound effects
    // These could be initialized with actual audio files if available
    gameState.sounds.submit = createAudioElement('submit');
    gameState.sounds.win = createAudioElement('win');
    gameState.sounds.cringe = createAudioElement('cringe');
}

function createAudioElement(id) {
    // This is a placeholder. In a real implementation, you would use actual sound files.
    const audio = document.createElement('audio');
    audio.id = `sound-${id}`;
    audio.preload = 'auto';
    return audio;
}

function playSound(soundName) {
    const sound = gameState.sounds[soundName];
    if (sound) {
        sound.currentTime = 0;
        sound.play().catch(e => console.log("Sound play prevented by browser policy:", e));
    }
}

function handleMessage(event) {
    const data = event.data;

    switch (data.type) {
        case "connected":
            console.log(`Client connected: ${data.clientId}, ${data.username}`);
            // Presence update will handle UI changes
            break;

        case "disconnected":
            console.log(`Client disconnected: ${data.clientId}, ${data.username}`);
             // Presence update will handle UI changes and host might remove player from teams/scores
            break;

        case "cringe-animation":
             // Only trigger if I'm not the winner (host triggers their own via updateUI)
            if (data.winnerClientId !== gameState.room?.clientId) {
                createCringeAnimation(data.x, data.y);
                playSound('cringe'); // Play sound for others' wins too
            }
            break;

        // Handle potential future status updates if needed
        case "status-update":
             console.log(`Status update from ${data.username} (${data.clientId}): ${data.status}`);
             // Could be used for things like 'typing...' or specific game events
             break;

        default:
            console.log("Received unknown event:", data);
    }
}

function handlePresenceUpdateRequest(updateRequest, fromClientId) {
    const room = gameState.room;
    const clientPresence = room.presence[room.clientId];

    if (!clientPresence) {
        console.warn(`Received presence update request type ${updateRequest.type} but my presence is not defined yet.`);
        return;
    }

    if (updateRequest.type === 'adjust-score') {
        const currentScore = clientPresence.score || 0;
        const newScore = currentScore + updateRequest.amount;
        const becameVampire = newScore >= GAME_CONFIG.VAMPIRE_THRESHOLD && !(clientPresence.isVampire || false);

        console.log(`Received score adjustment request: adding ${updateRequest.amount} to score ${currentScore}. New score: ${newScore}`);

        const presenceUpdate = { score: newScore };
        if (becameVampire) {
            presenceUpdate.isVampire = true;
            console.log("Became a Cringe Vampire!");
            // Consider sending a broadcast event if needed for immediate visual feedback
            // room.send({ type: "status-update", status: "vampire", ... }); // Optional
        }

        // Update and broadcast my updated presence:
        room.updatePresence(presenceUpdate);
    } else {
        console.log(`Received unknown presence update request type: ${updateRequest.type} from ${fromClientId}`);
    }
}

function clearTimers() {
    if (gameState.timerInterval) {
        // console.log("Clearing round timer interval.");
        clearInterval(gameState.timerInterval);
        gameState.timerInterval = null;
    }
    if (gameState.startGameTimeout) { // Use the new name
        // console.log("Clearing start game timeout.");
        clearTimeout(gameState.startGameTimeout);
        gameState.startGameTimeout = null;
    }
}

// DOM Elements
const container = document.querySelector('.container');
const scenarioText = document.getElementById('scenario-text');
const timerText = document.getElementById('timer-text');
const playerList = document.getElementById('player-list');
const responseInput = document.getElementById('response-input');
const submitButton = document.getElementById('submit-button');
const submissionList = document.getElementById('submission-list');
const judgingStatus = document.getElementById('judging-status');
const resultsArea = document.getElementById('results-area');
const winnerAnnouncement = document.getElementById('winner-announcement');
const winningResponse = document.getElementById('winning-response');
const judgementText = document.getElementById('judgement-text');
const waitingOverlay = document.getElementById('waiting-overlay');
const vampireAnimation = document.getElementById('vampire-animation');
const playerScoreElement = document.querySelector('#player-score span');
const teamScores = document.querySelectorAll('.team-score span');

// Initialize the game when the page loads
document.addEventListener('DOMContentLoaded', initializeGame);