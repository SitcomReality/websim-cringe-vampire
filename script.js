const room = new WebsimSocket();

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

const SUBMIT_TIME_LIMIT = 45; // seconds
const RESULTS_DISPLAY_TIME = 15; // seconds
const MIN_PLAYERS = 2;

let timerInterval = null;
let roundTimeout = null;

// --- Game State Management ---

async function initializeGame() {
    console.log("Initializing game...");
    container.dataset.phase = 'loading';
    waitingOverlay.textContent = 'Connecting...';
    try {
        await room.initialize();
        console.log("Connected! Client ID:", room.clientId);
        console.log("Initial Room State:", room.roomState);
        console.log("Initial Presence:", room.presence);
        console.log("Initial Peers:", room.peers);

        room.subscribePresence(handlePresenceUpdate);
        room.subscribeRoomState(handleRoomStateUpdate);
        // room.subscribePresenceUpdateRequests(handlePresenceUpdateRequest); // Not needed for this version
        // room.onmessage = handleMessage; // Not needed for this version

        // Initial setup based on current state
        handlePresenceUpdate(room.presence);
        handleRoomStateUpdate(room.roomState);

        // Am I the first player? Become the host.
        if (Object.keys(room.peers).length === 1 && !room.roomState.hostClientId) {
           console.log("I am the first player, becoming host.");
           room.updateRoomState({ hostClientId: room.clientId, gamePhase: 'waiting' });
           // The room state update will trigger starting the game if enough players join.
        } else if (!room.roomState.hostClientId && Object.keys(room.peers).length > 0) {
            // If there's no host but players exist, elect the first player alphabetically
            const sortedPeers = Object.keys(room.peers).sort();
             if (sortedPeers[0] === room.clientId) {
                 console.log("Electing myself as host.");
                 room.updateRoomState({ hostClientId: room.clientId, gamePhase: 'waiting' });
             }
        }

        // Join existing game if in progress
         updateUIBasedOnState(room.roomState, room.presence);

    } catch (error) {
        console.error("Initialization failed:", error);
        waitingOverlay.textContent = 'Connection failed. Please refresh.';
    }
}

function handlePresenceUpdate(presence) {
    console.log("Presence updated:", presence);
    renderPlayers(room.peers, presence);
    // Host checks if enough players are present to start/continue
    checkGameStartCondition();
    updateUIBasedOnState(room.roomState, presence); // Update UI elements affected by player status
}

function handleRoomStateUpdate(roomState) {
    console.log("Room state updated:", roomState);
    if (!roomState) {
        console.warn("Received null/undefined room state");
        return;
    }
    updateUIBasedOnState(roomState, room.presence);
    checkGameStartCondition(); // Re-check if the phase allows starting
}

function checkGameStartCondition() {
     const numPlayers = Object.keys(room.peers).length;
     const { gamePhase, hostClientId } = room.roomState;

     // Only the host initiates state transitions from 'waiting'
    if (room.clientId !== hostClientId) return;

    if (gamePhase === 'waiting' && numPlayers >= MIN_PLAYERS) {
        console.log("Enough players, host starting the game.");
        startNewRound();
    } else if (gamePhase !== 'waiting' && numPlayers < MIN_PLAYERS) {
         console.log("Not enough players, returning to waiting state.");
         clearTimers();
         room.updateRoomState({
             gamePhase: 'waiting',
             scenario: null,
             submissions: null,
             results: null,
             roundStartTime: null,
         });
    }
}


// --- UI Rendering ---

function renderPlayers(peers, presence) {
    playerList.innerHTML = ''; // Clear existing players
    for (const clientId in peers) {
        const peer = peers[clientId];
        const playerPresence = presence[clientId] || {};
        const playerCard = document.createElement('div');
        playerCard.classList.add('player-card');
        playerCard.dataset.clientId = clientId;

        const avatar = document.createElement('img');
        avatar.classList.add('player-avatar');
        avatar.src = peer.avatarUrl || `https://api.dicebear.com/8.x/initials/svg?seed=${peer.username}`; // Fallback avatar
        avatar.alt = peer.username;

        const usernameSpan = document.createElement('span');
        usernameSpan.textContent = peer.username;

        const statusSpan = document.createElement('span');
        statusSpan.classList.add('player-status');
        if (playerPresence.status === 'submitted') {
            statusSpan.textContent = '✅'; // Submitted
            statusSpan.title = "Submitted";
        } else if (room.roomState?.gamePhase === 'submitting' && playerPresence.status !== 'submitted') {
            statusSpan.textContent = '🤔'; // Thinking/Waiting
            statusSpan.title = "Thinking...";
        } else {
             statusSpan.textContent = ''; // No status needed outside submission phase or if submitted
        }


        playerCard.appendChild(avatar);
        playerCard.appendChild(usernameSpan);
        playerCard.appendChild(statusSpan);
        playerList.appendChild(playerCard);
    }
}

function updateUIBasedOnState(roomState, presence) {
    const phase = roomState?.gamePhase || 'loading';
    const myPresence = presence[room.clientId] || {};
    const iAmHost = room.clientId === roomState?.hostClientId;

    console.log(`Updating UI for phase: ${phase}`);
    container.dataset.phase = phase;

     // Update Scenario
    scenarioText.textContent = roomState?.scenario || (phase === 'waiting' ? 'Waiting for players...' : 'Loading scenario...');

    // Update Player Statuses (already happens in renderPlayers via presence update)
    renderPlayers(room.peers, presence);


    // Update Input Area
    const alreadySubmitted = myPresence.status === 'submitted';
    responseInput.disabled = phase !== 'submitting' || alreadySubmitted;
    submitButton.disabled = phase !== 'submitting' || alreadySubmitted;
    responseInput.value = alreadySubmitted ? '(You have submitted your response)' : '';

     // Update Submissions Area
     submissionList.innerHTML = ''; // Clear previous submissions
     if (phase === 'judging' || phase === 'results') {
         judgingStatus.textContent = 'AI is judging the cringe...';
         const submissions = roomState?.submissions || {};
         for(const clientId in submissions) {
             const item = document.createElement('div');
             item.classList.add('submission-item');
             // Anonymize during judging unless it's the results phase
             const displayName = phase === 'results' ? (room.peers[clientId]?.username || 'Anon') : 'Submitted Response';
             item.textContent = phase === 'results' ? `${displayName}: ${submissions[clientId]}` : submissions[clientId];
             submissionList.appendChild(item);
         }
     } else {
         judgingStatus.textContent = '';
     }

     // Update Results Area
     if (phase === 'results' && roomState?.results) {
         const { winnerClientId, winningResponse: response, judgement } = roomState.results;
         const winnerUsername = room.peers[winnerClientId]?.username || 'Someone';
         winnerAnnouncement.textContent = `${winnerUsername} wins the cringe round!`;
         winningResponse.textContent = response || '';
         judgementText.textContent = judgement || '';
     } else {
         winnerAnnouncement.textContent = '';
         winningResponse.textContent = '';
         judgementText.textContent = '';
     }


    // Handle Timers
    clearTimers(); // Clear existing timers before setting new ones
    if (phase === 'submitting' || phase === 'results') {
        const startTime = roomState?.roundStartTime || Date.now();
        const timeLimit = phase === 'submitting' ? SUBMIT_TIME_LIMIT : RESULTS_DISPLAY_TIME;
        startTimer(startTime, timeLimit, () => {
             // Timer callback - only host transitions state
             if (iAmHost) {
                 if (phase === 'submitting') {
                     console.log("Submission time ended, starting judging.");
                     startJudging();
                 } else if (phase === 'results') {
                      console.log("Results display time ended, starting new round.");
                     startNewRound();
                 }
             }
        });
    } else {
         timerText.textContent = ''; // Clear timer text if not in timed phase
    }

    // Update Waiting Overlay
     if (phase === 'waiting') {
         waitingOverlay.textContent = `Waiting for players... (${Object.keys(room.peers).length}/${MIN_PLAYERS})`;
     } else if (phase === 'loading') {
          waitingOverlay.textContent = 'Loading...';
     }

}

// --- Timers ---

function startTimer(startTime, durationSeconds, onEndCallback) {
    const endTime = startTime + durationSeconds * 1000;

    function updateTimer() {
        const now = Date.now();
        const timeLeft = Math.max(0, Math.ceil((endTime - now) / 1000));
        timerText.textContent = `Time left: ${timeLeft}s`;

        if (now >= endTime) {
            clearInterval(timerInterval);
            timerInterval = null;
            timerText.textContent = "Time's up!";
            if (onEndCallback) onEndCallback();
        }
    }

    clearTimers(); // Ensure no double timers
    updateTimer(); // Initial call
    timerInterval = setInterval(updateTimer, 1000);
}

function clearTimers() {
    if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
    }
     if (roundTimeout) {
        clearTimeout(roundTimeout);
        roundTimeout = null;
    }
}


// --- Game Flow Logic ---

async function startNewRound() {
    console.log("Host starting new round...");
    clearTimers();

     // Reset player statuses for the new round
     const presenceUpdate = {};
     Object.keys(room.presence).forEach(clientId => {
         presenceUpdate[clientId] = { ...room.presence[clientId], status: 'waiting' };
     });
     // It's generally better for each client to manage their own presence,
     // but resetting status via roomState might be simpler here if needed, or trigger via event.
     // For now, let's rely on clients resetting their own state when phase changes.
     // We will reset our own status below.

     room.updatePresence({ status: 'waiting' }); // Reset my own status


    room.updateRoomState({
        gamePhase: 'loading', // Show loading while fetching scenario
        scenario: null,
        submissions: null,
        results: null,
        roundStartTime: null,
    });

    // Fetch new scenario (only host does this)
    try {
        const completion = await websim.chat.completions.create({
             messages: [
                {
                    role: "system",
                    content: `You generate awkward or slightly embarrassing social scenarios suitable for a cringe comedy game. Keep them relatively short and open-ended. Respond *only* with JSON matching this schema: {"scenario": "The scenario text."}`,
                },
                { role: "user", content: "Generate a new cringe scenario." }
            ],
            json: true,
        });
        const result = JSON.parse(completion.content);
        console.log("Generated scenario:", result.scenario);

        // Update room state with the new scenario and start submission phase
        room.updateRoomState({
            gamePhase: 'submitting',
            scenario: result.scenario,
            roundStartTime: Date.now(), // Set start time for the timer
            submissions: {}, // Reset submissions explicitly
        });

    } catch (error) {
        console.error("Failed to get scenario from AI:", error);
        // Handle error - maybe retry or set a default scenario
        room.updateRoomState({
             gamePhase: 'waiting', // Go back to waiting on error
             scenario: 'Error generating scenario. Waiting to try again.',
             roundStartTime: null,
         });
    }
}

function handleSubmitResponse() {
    const response = responseInput.value.trim();
    if (!response) return;

    console.log("Submitting response:", response);
    submitButton.disabled = true;
    responseInput.disabled = true;

    // Update presence first to show immediate feedback
    room.updatePresence({ status: 'submitted' });

    // Update room state with the submission
    const currentSubmissions = room.roomState.submissions || {};
    room.updateRoomState({
        submissions: {
            ...currentSubmissions,
            [room.clientId]: response
        }
    });

     // Check if all active players have submitted (Host only)
     checkAllSubmitted();
}
submitButton.addEventListener('click', handleSubmitResponse);
responseInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault(); // Prevent newline
        handleSubmitResponse();
    }
});

function checkAllSubmitted() {
    if (room.clientId !== room.roomState.hostClientId) return; // Only host checks

    const { submissions } = room.roomState;
    const activePlayers = Object.keys(room.peers); // Consider all connected players as active for now

    if (submissions && Object.keys(submissions).length >= activePlayers.length) {
        console.log("All players submitted, starting judging.");
        startJudging();
    } else {
        console.log(`Waiting for submissions: ${Object.keys(submissions || {}).length}/${activePlayers.length}`);
    }
}


async function startJudging() {
    console.log("Host starting judging phase...");
    clearTimers(); // Stop submission timer

    room.updateRoomState({ gamePhase: 'judging' });

    const { scenario, submissions } = room.roomState;
    if (!submissions || Object.keys(submissions).length === 0) {
         console.log("No submissions to judge, starting new round.");
         startNewRound(); // Or go to results with a 'no winner' message
         return;
     }

     // Only host calls AI
     if (room.clientId === room.roomState.hostClientId) {
         try {
            console.log("Sending to AI for judgement:", { scenario, submissions });
            const completion = await websim.chat.completions.create({
                 messages: [
                    {
                        role: "system",
                        content: `You are an expert judge of cringe humor. Given a scenario and several user responses (provided as a JSON object mapping clientIds to responses), identify the *single* cringiest response. Explain your reasoning briefly. Respond *only* with JSON matching this schema: {"winnerClientId": "The clientId of the user who submitted the cringiest response", "winningResponse": "The text of the cringiest response", "judgement": "Your brief reasoning for why it's the cringiest."}`,
                    },
                    {
                        role: "user",
                        content: `Scenario: ${scenario}\n\nSubmissions:\n${JSON.stringify(submissions)}\n\nIdentify the cringiest response.`
                    }
                ],
                json: true,
            });

            const result = JSON.parse(completion.content);
            console.log("Judging result:", result);
            room.updateRoomState({
                gamePhase: 'results',
                results: result,
                roundStartTime: Date.now()
            });

        } catch (error) {
            console.error("Failed to get judgement from AI:", error);
            // Handle error - maybe retry or go back to waiting state
            room.updateRoomState({
                gamePhase: 'waiting', // Go back to waiting on error
                scenario: 'Error judging responses. Waiting to try again.',
                roundStartTime: null,
            });
        }
    }
}

initializeGame();