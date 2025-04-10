// Game flow and state management

function handlePresenceUpdate(presence) {
    console.log("Presence updated:", presence);
    const peers = gameState.room.peers;
    const roomState = gameState.room.roomState;
    // Check if roomState and hostClientId exist before proceeding
    if (!roomState || !roomState.hostClientId) {
        console.log("Waiting for room state initialization...");
        // Update UI with basic presence info even before full state is ready
        renderPlayers(peers, presence);
        return;
    }

    const iAmHost = gameState.room.clientId === roomState.hostClientId;

    // Update player rendering (now happens after potential host actions)
    renderPlayers(
        peers,
        presence,
        roomState.aiPlayers,
        roomState.teams,
        roomState.scores,
        roomState.vampires
    );

    if (iAmHost) {
        const humanPlayerIds = Object.keys(peers);
        const currentTeams = roomState.teams || {};
        let updatedTeams = { ...currentTeams };
        let needsUpdate = false;

        // 1. Assign teams to new human players
        humanPlayerIds.forEach(clientId => {
            if (!updatedTeams[clientId]) {
                const teamCounts = calculateTeamCounts(updatedTeams, GAME_CONFIG.TEAM_IDS);
                const smallestTeam = GAME_CONFIG.TEAM_IDS.reduce((a, b) => teamCounts[a] <= teamCounts[b] ? a : b);
                updatedTeams[clientId] = smallestTeam;
                console.log(`Host assigned ${peers[clientId]?.username} to Team ${smallestTeam}`);
                needsUpdate = true;
            }
        });

        // 2. Remove disconnected players from teams
        Object.keys(updatedTeams).forEach(clientId => {
            // Only remove if not a peer AND not an AI player
            if (!peers[clientId] && !(roomState.aiPlayers || {})[clientId]) {
                console.log(`Host removing ${clientId} from teams`);
                delete updatedTeams[clientId];
                needsUpdate = true;
            }
        });

        // 3. Check if AI players need adjustment
        // Run AI management only during specific phases or when human count changes substantially
        // For simplicity, we run it here, but it could be optimized.
        const aiUpdate = manageAiPlayers(roomState, peers);
        if (aiUpdate) {
            needsUpdate = true;
            // Merge AI team assignments, prioritizing existing human assignments
            updatedTeams = { ...aiUpdate.teams, ...updatedTeams };
        }

        // 4. Update room state if changes occurred
        if (needsUpdate) {
            const updateObj = { teams: updatedTeams };
            if (aiUpdate) {
                updateObj.aiPlayers = aiUpdate.aiPlayers;
            }
            console.log("Host updating room state due to presence change:", updateObj);
            gameState.room.updateRoomState(updateObj);
            // Note: checkGameStartCondition will run when this state update is processed by handleRoomStateUpdate
        }
    }

    // Update UI based on potentially updated local state (before network round trip)
    // This provides slightly faster UI feedback for player joins/leaves
    updateUIBasedOnState(roomState, presence);

    // DO NOT check start condition here - wait for the state update to confirm AI changes etc.
    // checkGameStartCondition(); // REMOVED
}

function handleRoomStateUpdate(roomState) {
    console.log("Room state updated:", roomState);
    if (!roomState) {
        console.warn("Received null/undefined room state");
        return;
    }

    // Update UI based on the new state
    updateUIBasedOnState(roomState, gameState.room.presence);

    // Host checks start condition *after* state change, ensuring AI additions are reflected
    // Also check game over condition
    checkGameStatus();
}

// Renamed from checkGameStartCondition to checkGameStatus for clarity
function checkGameStatus() {
    const room = gameState.room;
    // Ensure room and roomState are fully initialized
     if (!room || !room.roomState || !room.roomState.hostClientId) {
        console.log("checkGameStatus: Waiting for room state initialization.");
        return;
    }

    const { gamePhase, hostClientId, aiPlayers, teams, scores = {}, teamScores = {}, gameWinner } = room.roomState;
    const numHumans = Object.keys(room.peers).length;
    const numAI = Object.keys(aiPlayers || {}).length;
    const totalPlayers = numHumans + numAI;

    // Only the host initiates state transitions
    if (room.clientId !== hostClientId) return;

    // Check if game is already over
    if (gamePhase === 'game-over' || gameWinner) {
        // Potentially add a restart button or logic here later
        console.log("Game is over. Winner:", gameWinner);
         updateUIBasedOnState(room.roomState, room.presence); // Ensure UI shows game over state
        return;
    }

    // Check if game should start
    if (gamePhase === 'waiting' && totalPlayers >= GAME_CONFIG.MIN_PLAYERS) {
        console.log(`Enough players (${totalPlayers}), host preparing to start the game.`);
        // Use a short delay before starting to let players see who's joined
        clearTimers(); // Clear any previous start timer
        console.log(`Host setting ${GAME_CONFIG.AUTO_START_DELAY}ms timer to start round.`);
        gameState.startGameTimeout = setTimeout(() => { // Use distinct name
            // Check again if still host and in waiting phase before auto-starting
             if (gameState.room && gameState.room.clientId === gameState.room.roomState?.hostClientId && gameState.room.roomState?.gamePhase === 'waiting') {
                 console.log("Auto-start timer finished, starting new round.");
                 startNewRound();
             } else {
                 console.log("Auto-start timer finished, but conditions changed. Not starting automatically.");
             }
        }, GAME_CONFIG.AUTO_START_DELAY);
        // Update UI immediately to show "Starting soon..." and the button for the host
        updateWaitingOverlay('waiting', room.peers, aiPlayers || {}, true); // Explicitly pass true for isHost here
    }
    // Check if we fell below min players while waiting
    else if (gamePhase === 'waiting' && totalPlayers < GAME_CONFIG.MIN_PLAYERS) {
        console.log(`Not enough players (${totalPlayers}), cancelling auto-start timer if active.`);
        clearTimers(); // Cancel any pending start
        updateWaitingOverlay('waiting', room.peers, aiPlayers || {}); // Update UI
    }
    // Check if all humans left during an active game
    else if (gamePhase !== 'waiting' && numHumans < 1) {
        console.log("No human players left, returning to waiting state.");
        clearTimers();
        room.updateRoomState({
            // Don't re-elect host, keep the current one (likely an AI if host left)
            // hostClientId: room.clientId, // Re-affirm host - NO, keep existing host if possible
            gamePhase: 'waiting',
            scenario: null,
            submissions: null,
            results: null,
            roundStartTime: null,
            scores: {},
            teamScores: { A: 0, B: 0 },
            roundNumber: 0,
            vampires: {},
            gameWinner: null // Ensure game winner is cleared
            // Keep aiPlayers and teams as they might be needed immediately
        });
    }
}

async function startNewRound() {
    // Double check host status in case of race conditions
    if (!gameState.room || gameState.room.clientId !== gameState.room.roomState?.hostClientId) {
        console.log("startNewRound called, but not the host. Aborting.");
        return;
    }
    console.log("Host executing startNewRound...");

    clearTimers(); // Clear any lingering timers (like the startGameTimeout)

    // Check if any team or player has won the game *before* starting the new round
    const { scores = {}, teamScores = {} } = gameState.room.roomState;
    const gameWinner = checkForGameWinner(scores, teamScores);

    if (gameWinner) {
        // Handle game over
        console.log("Game over! Winner:", gameWinner);
        gameState.room.updateRoomState({
            gamePhase: 'game-over',
            gameWinner: gameWinner,
            scenario: null,
            submissions: null,
            results: null,
            roundStartTime: null
            // Keep scores, teams etc. for final display
        });
         updateUIBasedOnState(gameState.room.roomState, gameState.room.presence); // Ensure game over UI updates
        return; // Stop the round start process
    }

    // Reset relevant player statuses in presence for the new round (e.g., submitted status)
    // Note: updatePresence is client-specific, so this only resets the host's status.
    // We might need a mechanism to reset all players' status if required, possibly via roomState.
    // For now, 'status' seems mainly used for 'submitted', which gets cleared implicitly by phase change.
    // gameState.room.updatePresence({ status: 'waiting' }); // Revisit if needed

    // Update state for loading phase
    gameState.room.updateRoomState({
        gamePhase: 'loading',
        scenario: null,
        submissions: {}, // Clear submissions for the new round
        results: null,   // Clear previous results
        roundStartTime: null,
        roundNumber: (gameState.room.roomState.roundNumber || 0) + 1
        // Keep scores, teams, vampires, gameWinner (until explicitly checked)
    });

    // Fetch new scenario
    try {
        console.log("Host generating scenario...");
        const scenario = await generateScenario();
        console.log("Host received scenario:", scenario);

        // Update room state with the new scenario and start submission phase
        gameState.room.updateRoomState({
            gamePhase: 'submitting',
            scenario: scenario,
            roundStartTime: Date.now(),
            submissions: {}, // Ensure submissions are reset here too
        });
        console.log("Host set game phase to 'submitting'");

    } catch (error) {
        console.error("Failed to get scenario:", error);
        // Revert to waiting state on error
        gameState.room.updateRoomState({
            gamePhase: 'waiting',
            scenario: 'Error starting round. Waiting to try again.',
            roundStartTime: null,
            roundNumber: gameState.room.roomState.roundNumber, // Don't increment round number on failure
        });
    }
}

async function startJudging() {
     if (!gameState.room || gameState.room.clientId !== gameState.room.roomState?.hostClientId) {
        console.log("startJudging called, but not the host. Aborting.");
        return;
    }
    console.log("Host starting judging phase...");
    clearTimers(); // Clear submission timer

    // Set phase to judging first
    gameState.room.updateRoomState({ gamePhase: 'judging' });

    // Generate AI responses FOR AI PLAYERS WHO HAVEN'T SUBMITTED YET
    // Pass current submissions to avoid overwriting human/early AI submissions
    const aiResponses = await generateAiResponses(
        gameState.room.clientId,
        gameState.room.roomState.submissions || {}
    );

    // Combine human and AI submissions
    const finalSubmissions = {
        ...(gameState.room.roomState.submissions || {}),
        ...aiResponses // Merge generated AI responses (won't overwrite existing keys)
    };

     // Update room state with the complete list of submissions *before* judging
    // This ensures all clients see all submissions during the judging phase display
    gameState.room.updateRoomState({ submissions: finalSubmissions });


    // Judge the responses
    try {
        console.log("Host judging final submissions:", finalSubmissions);
        const judgingResult = await judgeResponses(
            gameState.room.roomState.scenario,
            finalSubmissions,
            gameState.room.roomState.teams || {}
        );

        if (!judgingResult || !judgingResult.winnerClientId) {
             // Handle case where judging failed to produce a winner
            console.error("AI Judging failed to return a valid winner.");
             // Option 1: Pick random winner from submissions
            const submissionKeys = Object.keys(finalSubmissions);
            if (submissionKeys.length > 0) {
                const randomWinnerId = submissionKeys[Math.floor(Math.random() * submissionKeys.length)];
                judgingResult.winnerClientId = randomWinnerId;
                judgingResult.winningResponse = finalSubmissions[randomWinnerId];
                judgingResult.judgement = (judgingResult.judgement || "") + " (AI judge faltered, random winner chosen!)";
                console.log("Falling back to random winner:", randomWinnerId);
            } else {
                // No submissions, declare no winner for the round
                 console.log("No submissions, no winner this round.");
                 gameState.room.updateRoomState({
                    gamePhase: 'results', // Still go to results phase
                    results: { winnerClientId: null, winningResponse: "N/A", judgement: "No submissions were made!" },
                    roundStartTime: Date.now(), // Start results timer
                    // No score updates needed
                 });
                 return; // Exit startJudging early
            }
        }

        // Update scores
        const { scores, vampires, teamScores } = updateScores(
            judgingResult.winnerClientId,
            gameState.room.roomState // Pass the current full state
        );

        // Show results
        gameState.room.updateRoomState({
            gamePhase: 'results',
            results: judgingResult,
            roundStartTime: Date.now(), // Start results timer
            scores: scores,
            teamScores: teamScores,
            vampires: vampires,
            // Make sure submissions are still present for display during results
            submissions: finalSubmissions
        });

        // If winner is a human player, request score update via presence
        if (judgingResult.winnerClientId && !gameState.room.roomState.aiPlayers?.[judgingResult.winnerClientId]) {
            gameState.room.requestPresenceUpdate(judgingResult.winnerClientId, {
                type: 'adjust-score',
                amount: GAME_CONFIG.ROUND_POINTS.WIN
            });
            // Team members are handled within updateScores
        }

        // Broadcast animation event
        gameState.room.send({
            type: "cringe-animation",
            winnerClientId: judgingResult.winnerClientId,
            // Include position for potential screen-space animation trigger
            x: Math.random() * window.innerWidth,
            y: Math.random() * window.innerHeight,
        });

    } catch (error) {
        console.error("Failed during judging process:", error);
        // Revert to waiting state on critical judging failure
        gameState.room.updateRoomState({
            gamePhase: 'waiting',
            scenario: 'Error judging responses. Waiting to try again.',
            roundStartTime: null,
            results: null, // Clear results
        });
    }
}

function updateScores(winnerClientId, roomState) {
    const scores = { ...(roomState.scores || {}) };
    const teamScores = { ...(roomState.teamScores || { A: 0, B: 0 }) };
    const vampires = { ...(roomState.vampires || {}) };
    const teams = roomState.teams || {};
    
    // Update winner's score
    scores[winnerClientId] = (scores[winnerClientId] || 0) + GAME_CONFIG.ROUND_POINTS.WIN;
    
    // Check if winner becomes a vampire
    if (scores[winnerClientId] >= GAME_CONFIG.VAMPIRE_THRESHOLD) {
        vampires[winnerClientId] = true;
    }
    
    // Update team score
    const winnerTeam = teams[winnerClientId];
    if (winnerTeam && teamScores[winnerTeam] !== undefined) {
        teamScores[winnerTeam] += GAME_CONFIG.ROUND_POINTS.WIN;
        
        // Award points to team members
        for (const clientId in teams) {
            if (clientId !== winnerClientId && teams[clientId] === winnerTeam) {
                scores[clientId] = (scores[clientId] || 0) + GAME_CONFIG.ROUND_POINTS.TEAM_WIN;
                
                // Check if team member becomes a vampire
                if (scores[clientId] >= GAME_CONFIG.VAMPIRE_THRESHOLD) {
                    vampires[clientId] = true;
                }
                
                // If player is human, request score update
                if (!roomState.aiPlayers?.[clientId]) {
                    gameState.room.requestPresenceUpdate(clientId, {
                        type: 'adjust-score',
                        amount: GAME_CONFIG.ROUND_POINTS.TEAM_WIN
                    });
                }
            }
        }
    }
    
    return { scores, vampires, teamScores };
}

function checkForGameWinner(scores, teamScores) {
    // Check if any player has won
    for (const clientId in scores) {
        if (scores[clientId] >= GAME_CONFIG.SCORE_TO_WIN) {
            return { type: 'player', id: clientId };
        }
    }
    
    // Check if any team has won
    for (const team in teamScores) {
        if (teamScores[team] >= GAME_CONFIG.SCORE_TO_WIN) {
            return { type: 'team', id: team };
        }
    }
    
    return null;
}