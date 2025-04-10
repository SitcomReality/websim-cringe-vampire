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
    waitingOverlay.textContent = 'Connecting...'; // Start with "Connecting..."

    try {
        // Initialize room connection
        gameState.room = new WebsimSocket();
        const room = gameState.room;

        await room.initialize();
        console.log("Connected! Client ID:", room.clientId);
        waitingOverlay.textContent = 'Joining room...'; // Change message *after* successful connection

        // Set up subscriptions BEFORE attempting host election/state init
        room.subscribePresence(handlePresenceUpdate);
        room.subscribeRoomState(handleRoomStateUpdate);
        room.subscribePresenceUpdateRequests(handlePresenceUpdateRequest);
        room.onmessage = handleMessage;

        // Fetch the latest state and peers *after* initializing and setting up subscriptions
        // This ensures we have the most recent data before making decisions.
        const currentRoomState = room.roomState;
        const currentPeers = room.peers;
        let isHost = false;

        console.log("Initial Room State on join:", currentRoomState);
        console.log("Initial Peers on join:", currentPeers);


        // Host election / joining logic
        if (!currentRoomState?.hostClientId) {
            // Deterministically elect the host based on sorted client IDs.
            // Add a check for currentPeers existence.
            const peerIds = currentPeers ? Object.keys(currentPeers) : [];
            const sortedPeerIds = peerIds.sort();

            console.log("Sorted Peer IDs for host election:", sortedPeerIds);

            // Only attempt to become host if the peer list is not empty AND I am the first ID.
            if (sortedPeerIds.length > 0 && sortedPeerIds[0] === room.clientId) {
                console.log("No host found. Attempting to elect myself as host.");
                // Update the room state to claim host role and initialize game state.
                // Note: updateRoomState is fire-and-forget, state sync will confirm.
                room.updateRoomState({
                    hostClientId: room.clientId,
                    gamePhase: 'waiting', // Initialize phase
                    scenario: null,
                    submissions: {},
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
                 // We assume immediate host status locally, but rely on state sync for confirmation.
                isHost = true;
                console.log("Sent update to claim host role and initialize state.");
                // Immediately reflect host status locally for UI (will be corrected by state sync if needed)
                 container.classList.add('is-host');
                 // Manually trigger AI check for the new host
                 const aiUpdate = manageAiPlayers({ gamePhase: 'waiting', aiPlayers: {}, teams: {}, hostClientId: room.clientId }, currentPeers);
                 if(aiUpdate) {
                     console.log("Initial AI Management update:", aiUpdate);
                     room.updateRoomState(aiUpdate);
                 }

            } else if (sortedPeerIds.length === 0) {
                 console.log("No peers found yet, waiting for state/presence updates.");
                 // This might happen if the client initializes very quickly. Subscriptions should handle updates.
             }
            else {
                console.log("No host found, but I am not the first client. Waiting for host to initialize state.");
                // The state subscription will handle receiving the initialized state from the actual host.
            }
        } else {
            // Host already exists
            console.log("Host already exists:", currentRoomState.hostClientId);
            if (currentRoomState.hostClientId === room.clientId) {
                isHost = true;
                console.log("Reconnected as host.");
                 container.classList.add('is-host'); // Ensure host UI is set
                 // Re-assert host and ensure default fields exist (merge with existing state)
                 // This helps if the state somehow got corrupted or is missing fields.
                 room.updateRoomState({
                     hostClientId: room.clientId, // Re-assert host role
                     // Merge essential fields, using existing values as defaults
                     gamePhase: currentRoomState.gamePhase || 'waiting',
                     teams: currentRoomState.teams || {},
                     aiPlayers: currentRoomState.aiPlayers || {},
                     scores: currentRoomState.scores || {},
                     teamScores: currentRoomState.teamScores || { A: 0, B: 0 },
                     vampires: currentRoomState.vampires || {},
                     gameWinner: currentRoomState.gameWinner || null,
                     submissions: currentRoomState.submissions || {},
                     roundNumber: currentRoomState.roundNumber || 0,
                     scenario: currentRoomState.scenario || null,
                     results: currentRoomState.results || null,
                     roundStartTime: currentRoomState.roundStartTime || null
                 });
                  // Manually trigger AI check on reconnect if in waiting phase
                 if (currentRoomState.gamePhase === 'waiting') {
                     const aiUpdate = manageAiPlayers(currentRoomState, currentPeers);
                     if (aiUpdate) {
                        console.log("Host Reconnect AI Management update:", aiUpdate);
                        room.updateRoomState(aiUpdate);
                     }
                 }
            } else {
                console.log(`Joined as non-host. Current host: ${currentRoomState.hostClientId}`);
                container.classList.remove('is-host'); // Ensure non-host UI
            }
             // Update UI based on the state received *immediately* after connecting
             // This helps show the correct state faster than waiting for the first subscription update.
             updateUIBasedOnState(currentRoomState, room.presence);
        }

        // Initialize my own presence with default values if not already set
        // Ensure this happens *after* potential host initialization
        const myCurrentPresence = room.presence[room.clientId] || {};
        const myTeam = room.roomState?.teams?.[room.clientId]; // Get assigned team if available
        room.updatePresence({
            status: myCurrentPresence.status || 'waiting', // Default status
            score: myCurrentPresence.score || 0,
            isVampire: myCurrentPresence.isVampire || false,
            team: myTeam // Include team in presence if known
        });

        // Initialize sounds
        initSounds();

        console.log("Initialization sequence complete. Waiting for state/presence updates via subscriptions.");
        // The waiting overlay should be hidden by updateUIBasedOnState triggered by subscriptions
        // or the immediate call above if state was already present.

    } catch (error) {
        console.error("Initialization failed:", error);
        // Display a more specific error message if possible
        const errorMsg = error instanceof Error ? error.message : String(error);
        waitingOverlay.textContent = `Connection failed: ${errorMsg}. Please refresh.`;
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