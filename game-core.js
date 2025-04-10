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
    AUTO_START_DELAY: 3000, // ms to wait before auto-starting new round
    SCORE_TO_WIN: 15  // Score needed to win the game
};

// Global state
const gameState = {
    room: null,
    timerInterval: null,
    roundTimeout: null,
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
        
        // Set up subscriptions
        room.subscribePresence(handlePresenceUpdate);
        room.subscribeRoomState(handleRoomStateUpdate);
        room.subscribePresenceUpdateRequests(handlePresenceUpdateRequest);
        room.onmessage = handleMessage;

        // Initial setup based on current state
        handlePresenceUpdate(room.presence);
        handleRoomStateUpdate(room.roomState);

        // Host election / joining logic
        const initialPeers = Object.keys(room.peers).length;
        if (!room.roomState.hostClientId && initialPeers > 0) {
            const sortedPeers = Object.keys(room.peers).sort();
            if (sortedPeers[0] === room.clientId) {
                console.log("Electing myself as host.");
                // Host initializes essential room state
                room.updateRoomState({
                    hostClientId: room.clientId,
                    gamePhase: 'waiting',
                    scenario: null,
                    submissions: null,
                    results: null,
                    roundStartTime: null,
                    teams: {}, 
                    aiPlayers: {},
                    scores: {},
                    teamScores: { A: 0, B: 0 },
                    roundNumber: 0,
                    vampires: {}
                });
            }
        } else {
            // Update UI based on potentially existing state
            updateUIBasedOnState(room.roomState, room.presence);
        }

        // Initialize my own presence with default values
        room.updatePresence({
            status: 'waiting',
            score: room.presence[room.clientId]?.score || 0,
            isVampire: room.presence[room.clientId]?.isVampire || false
        });

        // Initialize sounds
        initSounds();

    } catch (error) {
        console.error("Initialization failed:", error);
        waitingOverlay.textContent = 'Connection failed. Please refresh.';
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
            break;
            
        case "disconnected":
            console.log(`Client disconnected: ${data.clientId}, ${data.username}`);
            break;
            
        case "cringe-animation":
            if (data.clientId !== gameState.room.clientId) {
                // Show animation for other players' wins
                createCringeAnimation(data.x, data.y);
            }
            break;
            
        default:
            console.log("Received event:", data);
    }
}

function handlePresenceUpdateRequest(updateRequest, fromClientId) {
    const room = gameState.room;
    const clientPresence = room.presence[room.clientId];
    
    if (updateRequest.type === 'adjust-score') {
        // Handle score adjustment requests
        room.updatePresence({
            score: (clientPresence.score || 0) + updateRequest.amount
        });
        
        // Check if player should become a vampire
        if ((clientPresence.score + updateRequest.amount) >= GAME_CONFIG.VAMPIRE_THRESHOLD && !clientPresence.isVampire) {
            room.updatePresence({
                isVampire: true
            });
            
            // Send vampire status update
            room.send({
                type: "status-update",
                status: "vampire",
                clientId: room.clientId,
                username: room.peers[room.clientId].username
            });
        }
    }
}

function clearTimers() {
    if (gameState.timerInterval) {
        clearInterval(gameState.timerInterval);
        gameState.timerInterval = null;
    }
    
    if (gameState.roundTimeout) {
        clearTimeout(gameState.roundTimeout);
        gameState.roundTimeout = null;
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