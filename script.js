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
const MIN_PLAYERS = 3; // Minimum total players (human + AI) to start/continue
const TARGET_PLAYERS = 4; // Ideal number of players; AI will fill up to this if needed
const MAX_AI_PLAYERS = TARGET_PLAYERS; // Don't add more AI than this
const TEAM_IDS = ['A', 'B']; // Possible teams
const TEAM_COLORS = { A: '#ff79c6', B: '#8be9fd' }; // Corresponds to CSS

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
        // room.subscribePresenceUpdateRequests(handlePresenceUpdateRequest);
        // room.onmessage = handleMessage;

        // Initial setup based on current state
        handlePresenceUpdate(room.presence); // Render initial players
        handleRoomStateUpdate(room.roomState); // Apply initial game state

        // Host election / joining logic
        const initialPeers = Object.keys(room.peers).length;
        if (!room.roomState.hostClientId && initialPeers > 0) {
             const sortedPeers = Object.keys(room.peers).sort();
             if (sortedPeers[0] === room.clientId) {
                 console.log("Electing myself as host.");
                 // Host initializes essential room state if missing
                 room.updateRoomState({
                     hostClientId: room.clientId,
                     gamePhase: 'waiting',
                     scenario: null,
                     submissions: null,
                     results: null,
                     roundStartTime: null,
                     teams: {}, // Initialize teams object
                     aiPlayers: {}, // Initialize AI players object
                 });
             }
         } else {
             // Ensure I have a team assigned if joining an existing game
             if(room.roomState.hostClientId && !room.roomState.teams?.[room.clientId]) {
                 console.log("Requesting team assignment from host.");
                 // The host will assign a team in handlePresenceUpdate
             }
             // Update UI based on potentially existing state
             updateUIBasedOnState(room.roomState, room.presence);
         }

    } catch (error) {
        console.error("Initialization failed:", error);
        waitingOverlay.textContent = 'Connection failed. Please refresh.';
    }
}

function handlePresenceUpdate(presence) {
    console.log("Presence updated:", presence);
    const peers = room.peers;
    const roomState = room.roomState;
    const iAmHost = room.clientId === roomState?.hostClientId;

    // Update player rendering first
    renderPlayers(peers, presence, roomState?.aiPlayers, roomState?.teams);

    if (iAmHost) {
        const humanPlayerIds = Object.keys(peers);
        const currentAiPlayers = roomState.aiPlayers || {};
        const currentTeams = roomState.teams || {};
        let updatedAiPlayers = { ...currentAiPlayers };
        let updatedTeams = { ...currentTeams };
        let needsUpdate = false;

        // 1. Assign teams to new human players
        humanPlayerIds.forEach(clientId => {
            if (!updatedTeams[clientId]) {
                const teamCounts = calculateTeamCounts(updatedTeams, TEAM_IDS);
                const smallestTeam = TEAM_IDS.reduce((a, b) => teamCounts[a] <= teamCounts[b] ? a : b);
                updatedTeams[clientId] = smallestTeam;
                console.log(`Host assigned ${peers[clientId]?.username} to Team ${smallestTeam}`);
                needsUpdate = true;
            }
        });

        // 2. Remove disconnected players from teams
        Object.keys(updatedTeams).forEach(clientId => {
             if (!peers[clientId] && !updatedAiPlayers[clientId]) { // If not a peer and not an AI
                 console.log(`Host removing ${clientId} from teams`);
                 delete updatedTeams[clientId];
                 needsUpdate = true;
             }
         });


        // 3. Check if AI players need adjustment (only in waiting or post-results phase)
        const totalPlayers = humanPlayerIds.length + Object.keys(updatedAiPlayers).length;
        const humanPlayerCount = humanPlayerIds.length;

        if (roomState.gamePhase === 'waiting' || roomState.gamePhase === 'results') {
             if (humanPlayerCount > 0 && totalPlayers < MIN_PLAYERS) {
                 // Add AI players
                 const neededAI = MIN_PLAYERS - totalPlayers;
                 let addedCount = 0;
                 for (let i = 0; i < MAX_AI_PLAYERS && addedCount < neededAI; i++) {
                     const aiId = `ai-${i}`;
                     if (!updatedAiPlayers[aiId]) {
                         const teamCounts = calculateTeamCounts(updatedTeams, TEAM_IDS);
                         const smallestTeam = TEAM_IDS.reduce((a, b) => teamCounts[a] <= teamCounts[b] ? a : b);
                         updatedAiPlayers[aiId] = { username: generateAiName() };
                         updatedTeams[aiId] = smallestTeam;
                         console.log(`Host added AI player ${aiId} (${updatedAiPlayers[aiId].username}) to Team ${smallestTeam}`);
                         needsUpdate = true;
                         addedCount++;
                     }
                 }
             } else if (humanPlayerCount >= MIN_PLAYERS && Object.keys(updatedAiPlayers).length > 0) {
                 // Remove surplus AI players if enough humans joined
                 const aiToRemove = totalPlayers - Math.max(MIN_PLAYERS, humanPlayerCount); // Remove AI if humans alone meet MIN
                 let removedCount = 0;
                 const aiPlayerIds = Object.keys(updatedAiPlayers);
                 for(let i = aiPlayerIds.length - 1; i >= 0 && removedCount < aiToRemove; i--) {
                     const aiId = aiPlayerIds[i];
                     console.log(`Host removing surplus AI player ${aiId}`);
                     delete updatedAiPlayers[aiId];
                     delete updatedTeams[aiId];
                     needsUpdate = true;
                     removedCount++;
                 }
             }
         }

        // 4. Update room state if changes occurred
        if (needsUpdate) {
            room.updateRoomState({ aiPlayers: updatedAiPlayers, teams: updatedTeams });
        }

        // 5. Check start condition (now considers AI players implicitly via updated state)
        checkGameStartCondition();
    }

    // Update UI elements potentially affected by player counts/status
    updateUIBasedOnState(roomState, presence);
}


function handleRoomStateUpdate(roomState) {
    console.log("Room state updated:", roomState);
    if (!roomState) {
        console.warn("Received null/undefined room state");
        return;
    }
    // Update UI fully based on the new state
    updateUIBasedOnState(roomState, room.presence);

    // Host checks start condition after state change
    checkGameStartCondition();
}


function checkGameStartCondition() {
     const { gamePhase, hostClientId, aiPlayers, teams } = room.roomState || {};
     const numHumans = Object.keys(room.peers).length;
     const numAI = Object.keys(aiPlayers || {}).length;
     const totalPlayers = numHumans + numAI;

     // Only the host initiates state transitions from 'waiting'
    if (room.clientId !== hostClientId) return;

    if (gamePhase === 'waiting' && totalPlayers >= MIN_PLAYERS) {
        console.log(`Enough players (${totalPlayers}), host starting the game.`);
        startNewRound();
    } else if (gamePhase !== 'waiting' && numHumans < 1) { // Need at least 1 human to continue
         console.log("No human players left, returning to waiting state.");
         clearTimers();
         room.updateRoomState({
             gamePhase: 'waiting',
             scenario: null,
             submissions: null,
             results: null,
             roundStartTime: null,
             aiPlayers: {}, // Clear AI on reset
             teams: {},     // Clear teams on reset
         });
     } else if (gamePhase !== 'waiting' && totalPlayers < MIN_PLAYERS && numHumans > 0) {
         console.log(`Not enough players (${totalPlayers}), but humans present. Waiting might add AI.`);
         // The presence update handler should add AI if needed during 'results' phase,
         // otherwise, game might pause or behavior depends on design.
         // For now, we only add AI in 'waiting' or 'results'. If players drop mid-round, the round continues.
     }
}

function calculateTeamCounts(teams, teamIds) {
    const counts = {};
    teamIds.forEach(id => counts[id] = 0);
    for (const clientId in teams) {
        if (counts[teams[clientId]] !== undefined) {
            counts[teams[clientId]]++;
        }
    }
    return counts;
}

function generateAiName() {
    const adjectives = ["Wacky", "Silly", "Goofy", "Cheeky", "Bumbling", "Awkward", "Clumsy"];
    const nouns = ["Bot", "Robot", "Android", "Cyborg", "Machine", "Automaton", "Droid"];
    return `${adjectives[Math.floor(Math.random() * adjectives.length)]} ${nouns[Math.floor(Math.random() * nouns.length)]}`;
}

// --- UI Rendering ---

function renderPlayers(peers, presence, aiPlayers = {}, teams = {}) {
    playerList.innerHTML = ''; // Clear existing players

    // Render human players
    for (const clientId in peers) {
        const peer = peers[clientId];
        const playerPresence = presence[clientId] || {};
        const team = teams[clientId];
        playerList.appendChild(createPlayerCard(clientId, peer.username, peer.avatarUrl, playerPresence.status, team, false));
    }

    // Render AI players
    for (const aiId in aiPlayers) {
        const ai = aiPlayers[aiId];
        const team = teams[aiId];
        // AI status is implicitly derived from game phase, or managed by host if needed
        const aiStatus = room.roomState?.submissions?.[aiId] ? 'submitted' : 'waiting'; // Simple status for AI
        playerList.appendChild(createPlayerCard(aiId, ai.username, null, aiStatus, team, true));
    }
}

function createPlayerCard(id, username, avatarUrl, status, team, isAI) {
    const playerCard = document.createElement('div');
    playerCard.classList.add('player-card');
    if (isAI) playerCard.classList.add('ai-player');
    playerCard.dataset.clientId = id;
    if (team) playerCard.dataset.team = team;

    const avatar = document.createElement('img');
    avatar.classList.add('player-avatar');
    // Use different fallback for AI?
    avatar.src = avatarUrl || `https://api.dicebear.com/8.x/bottts${isAI ? '-neutral' : ''}/svg?seed=${username}`;
    avatar.alt = username;

    const usernameSpan = document.createElement('span');
    usernameSpan.classList.add('player-username');
    usernameSpan.textContent = username;

    const statusSpan = document.createElement('span');
    statusSpan.classList.add('player-status');
    const currentPhase = room.roomState?.gamePhase;

    if (currentPhase === 'submitting') {
        if (status === 'submitted') {
            statusSpan.textContent = '✅';
            statusSpan.title = "Submitted";
        } else {
            statusSpan.textContent = '🤔';
            statusSpan.title = "Thinking...";
        }
    } else {
        statusSpan.textContent = ''; // Clear status in other phases
    }


    playerCard.appendChild(avatar);
    playerCard.appendChild(usernameSpan);
    playerCard.appendChild(statusSpan);
    return playerCard;
}


function updateUIBasedOnState(roomState, presence) {
    const phase = roomState?.gamePhase || 'loading';
    const myClientId = room.clientId;
    const myPresence = presence[myClientId] || {};
    const iAmHost = myClientId === roomState?.hostClientId;
    const aiPlayers = roomState?.aiPlayers || {};
    const teams = roomState?.teams || {};

    console.log(`Updating UI for phase: ${phase}`);
    container.dataset.phase = phase;

     // Update Scenario
    scenarioText.textContent = roomState?.scenario || (phase === 'waiting' ? 'Waiting for players...' : 'Loading scenario...');

    // Update Player List (including AI and Teams)
    renderPlayers(room.peers, presence, aiPlayers, teams);

    // Update Input Area
    const alreadySubmitted = myPresence.status === 'submitted';
    responseInput.disabled = phase !== 'submitting' || alreadySubmitted;
    submitButton.disabled = phase !== 'submitting' || alreadySubmitted;
    // Clear input if moving to a new round/phase where input isn't relevant
    if (phase !== 'submitting') {
        responseInput.value = '';
    } else if (alreadySubmitted) {
        // Keep existing text if already submitted (or show placeholder)
         responseInput.value = '(You have submitted your response)';
    } else {
        // Clear placeholder if it's submission time and not yet submitted
        responseInput.value = ''; // Clear any previous placeholder
        responseInput.placeholder = 'Enter your cringiest response...';
    }


     // Update Submissions Area
     submissionList.innerHTML = ''; // Clear previous submissions
     judgingStatus.textContent = ''; // Clear judging status initially
     if (phase === 'judging' || phase === 'results') {
         if(phase === 'judging') judgingStatus.textContent = 'AI is judging the cringe...';

         const submissions = roomState?.submissions || {};
         const allPlayers = { ...room.peers, ...aiPlayers }; // Combine human and AI for display lookup

         for(const playerId in submissions) {
             const item = document.createElement('div');
             item.classList.add('submission-item');
             const playerInfo = allPlayers[playerId] || room.peers[playerId] || aiPlayers[playerId]; // Get player info
             const playerName = playerInfo?.username || (playerId.startsWith('ai-') ? 'AI Player' : 'Anon');
             const playerTeam = teams[playerId];

             // Anonymize during judging unless it's the results phase
             const displayName = phase === 'results' ? `${playerName}` : `Response ${Object.keys(submissions).indexOf(playerId) + 1}`; // Show name in results

             item.textContent = phase === 'results' ? `${displayName}: ${submissions[playerId]}` : submissions[playerId];
             if(phase === 'results' && playerTeam) {
                 item.style.borderLeft = `4px solid ${TEAM_COLORS[playerTeam] || '#aaa'}`;
                 item.style.paddingLeft = '8px';
             }
             submissionList.appendChild(item);
         }
     }

     // Update Results Area
     resultsArea.style.borderColor = 'transparent'; // Reset border
     if (phase === 'results' && roomState?.results) {
         const { winnerClientId, winningResponse: response, judgement } = roomState.results;
         const allPlayers = { ...room.peers, ...aiPlayers };
         const winnerInfo = allPlayers[winnerClientId] || room.peers[winnerClientId] || aiPlayers[winnerClientId];
         const winnerUsername = winnerInfo?.username || (winnerClientId?.startsWith('ai-') ? 'An AI' : 'Someone');
         const winnerTeam = teams[winnerClientId];

         winnerAnnouncement.textContent = `${winnerUsername} wins the cringe round!`;
         winningResponse.textContent = response || '';
         judgementText.textContent = judgement || '';

         if(winnerTeam && TEAM_COLORS[winnerTeam]) {
             resultsArea.style.borderColor = TEAM_COLORS[winnerTeam];
             resultsArea.style.borderWidth = '2px';
             resultsArea.style.borderStyle = 'solid';
         }

     } else {
         winnerAnnouncement.textContent = '';
         winningResponse.textContent = '';
         judgementText.textContent = '';
     }


    // Handle Timers
    clearTimers(); // Clear existing timers before setting new ones
    if ((phase === 'submitting' || phase === 'results') && roomState?.roundStartTime) {
        const startTime = roomState.roundStartTime;
        const timeLimit = phase === 'submitting' ? SUBMIT_TIME_LIMIT : RESULTS_DISPLAY_TIME;
        startTimer(startTime, timeLimit, () => {
             // Timer callback - only host transitions state
             if (iAmHost) {
                 if (phase === 'submitting') {
                     console.log("Submission time ended, host starting judging.");
                     startJudging(); // Host triggers judging
                 } else if (phase === 'results') {
                      console.log("Results display time ended, host starting new round.");
                     startNewRound(); // Host triggers next round
                 }
             }
        });
    } else {
         timerText.textContent = ''; // Clear timer text if not in timed phase
    }

    // Update Waiting Overlay
     const numHumans = Object.keys(room.peers).length;
     const numAI = Object.keys(aiPlayers).length;
     const totalPlayers = numHumans + numAI;
     if (phase === 'waiting') {
         waitingOverlay.textContent = `Waiting for players... (${totalPlayers}/${MIN_PLAYERS})`;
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
    if (room.clientId !== room.roomState?.hostClientId) return; // Host only

    console.log("Host starting new round...");
    clearTimers();

    // Reset player statuses - each client should do this on phase change
    room.updatePresence({ status: 'waiting' }); // Reset my own status

    // Update state for loading phase
    room.updateRoomState({
        gamePhase: 'loading',
        scenario: null,
        submissions: {}, // Clear submissions
        results: null, // Clear results
        roundStartTime: null,
        // Keep teams and AI players as they are unless adjustment is needed (handled by presence update)
    });

    // Fetch new scenario
    try {
        const completion = await websim.chat.completions.create({
             messages: [
                {
                    role: "system",
                    content: `You generate awkward or slightly embarrassing social scenarios suitable for a cringe comedy game. Keep them relatively short (1-2 sentences) and open-ended. Respond *only* with JSON matching this schema: {"scenario": "The scenario text."}`,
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
            submissions: {}, // Ensure submissions are empty
        });

    } catch (error) {
        console.error("Failed to get scenario from AI:", error);
        room.updateRoomState({
             gamePhase: 'waiting',
             scenario: 'Error generating scenario. Waiting to try again.',
             roundStartTime: null,
             submissions: {},
             results: null,
         });
    }
}

function handleSubmitResponse() {
    const response = responseInput.value.trim();
    if (!response || room.roomState?.gamePhase !== 'submitting' || room.presence[room.clientId]?.status === 'submitted') {
        return; // Don't submit if empty, wrong phase, or already submitted
    }

    console.log("Submitting response:", response);
    submitButton.disabled = true;
    responseInput.disabled = true;
    responseInput.value = '(You have submitted your response)'; // UI feedback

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

}
submitButton.addEventListener('click', handleSubmitResponse);
responseInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault(); // Prevent newline
        handleSubmitResponse();
    }
});

async function generateAiResponses(hostClientId) {
    if (room.clientId !== hostClientId) return {}; // Only host generates

    const { scenario, aiPlayers, submissions } = room.roomState;
    if (!scenario || !aiPlayers || Object.keys(aiPlayers).length === 0) {
        return {}; // No scenario or AI players
    }

    const aiResponses = {};
    const aiPromises = [];

    console.log("Host generating AI responses...");

    for (const aiId in aiPlayers) {
        // Check if AI already submitted (e.g., if judging was triggered early somehow)
        if (submissions && submissions[aiId]) {
            aiResponses[aiId] = submissions[aiId]; // Keep existing submission
            continue;
        }

        const aiPlayer = aiPlayers[aiId];
        aiPromises.push(
            websim.chat.completions.create({
                messages: [
                    {
                        role: "system",
                        content: `You are playing a cringe comedy game. Given a scenario, provide a short, awkward, or slightly embarrassing response trying to be funny-cringe. Your persona is "${aiPlayer.username}". Keep it brief. Respond *only* with the response text, no extra commentary.`,
                    },
                    { role: "user", content: `Scenario: ${scenario}\n\nYour response:` }
                ]
            }).then(completion => {
                 console.log(`AI response from ${aiPlayer.username} (${aiId}):`, completion.content);
                 // Basic filtering/cleanup
                 let response = completion.content.replace(/["“”]/g, ''); // Remove quotes sometimes added by AI
                 if(response.toLowerCase().startsWith("response:")) response = response.substring(9).trim();
                 aiResponses[aiId] = response || "Uh..."; // Fallback response
            }).catch(error => {
                console.error(`Failed to get response for AI ${aiId}:`, error);
                aiResponses[aiId] = "... (AI malfunctioned)"; // Error response
            })
        );
    }

    await Promise.all(aiPromises);
    console.log("AI responses generated:", aiResponses);
    return aiResponses;
}


async function startJudging() {
     if (room.clientId !== room.roomState?.hostClientId) return; // Host only

    console.log("Host starting judging phase...");
    clearTimers(); // Stop submission timer

    // Ensure phase is set to judging before generating AI responses
    room.updateRoomState({ gamePhase: 'judging' });

    // Host generates responses for any AI players that haven't "submitted"
    const aiResponses = await generateAiResponses(room.clientId);

    // Combine human and AI submissions
    const finalSubmissions = {
        ...(room.roomState.submissions || {}),
        ...aiResponses // Overwrite placeholder/missing AI
    };

    // Only host calls AI
    try {
        console.log("Sending to AI for judgement:", { scenario: room.roomState.scenario, submissions: finalSubmissions });
        const completion = await websim.chat.completions.create({
             messages: [
                {
                    role: "system",
                    content: `You are an expert judge of cringe humor. Given a scenario and several user responses (provided as a JSON object mapping clientIds to responses), identify the *single* cringiest response. Explain your reasoning briefly. Respond *only* with JSON matching this schema: {"winnerClientId": "The clientId of the user who submitted the cringiest response", "winningResponse": "The text of the cringiest response", "judgement": "Your brief reasoning for why it's the cringiest."}`,
                },
                {
                    role: "user",
                    content: `Scenario: ${room.roomState.scenario}\n\nSubmissions:\n${JSON.stringify(finalSubmissions)}\n\nIdentify the cringiest response.`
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
        room.updateRoomState({
            gamePhase: 'waiting', // Go back to waiting on error
            scenario: 'Error judging responses. Waiting to try again.',
            roundStartTime: null,
        });
    }
}

initializeGame();