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
            gameState.room.updateRoomState(updateObj);
            // Note: checkGameStartCondition will run when this state update is processed by handleRoomStateUpdate
        }

        // 5. Check start condition -- REMOVED FROM HERE
        // We now rely on handleRoomStateUpdate to check the start condition *after* AI have potentially been added.
    }

    // Update UI based on potentially updated local state (before network round trip)
    // This provides slightly faster UI feedback for player joins/leaves
    updateUIBasedOnState(roomState, presence);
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
    checkGameStartCondition();
}

function checkGameStartCondition() {
    const room = gameState.room;
    // Ensure room and roomState are fully initialized
     if (!room || !room.roomState || !room.roomState.hostClientId) {
        console.log("checkGameStartCondition: Waiting for room state initialization.");
        return;
    }
    
    const { gamePhase, hostClientId, aiPlayers, teams } = room.roomState;
    const numHumans = Object.keys(room.peers).length;
    const numAI = Object.keys(aiPlayers || {}).length;
    const totalPlayers = numHumans + numAI;

    // Only the host initiates state transitions
    if (room.clientId !== hostClientId) return;

    if (gamePhase === 'waiting' && totalPlayers >= GAME_CONFIG.MIN_PLAYERS) {
        console.log(`Enough players (${totalPlayers}), host starting the game.`);

        // Use a short delay before starting to let players see who's joined
        clearTimers(); // Clear any previous start timer
        gameState.roundTimeout = setTimeout(() => {
            startNewRound();
        }, GAME_CONFIG.AUTO_START_DELAY);
    }
    else if (gamePhase === 'waiting' && totalPlayers < GAME_CONFIG.MIN_PLAYERS) {
        // If we are waiting and fall below min players (e.g. human leaves), cancel any pending start
        console.log(`Not enough players (${totalPlayers}), cancelling auto-start timer if active.`);
        clearTimers();
        // Update UI to show waiting status again
        updateWaitingOverlay(gamePhase, room.peers, aiPlayers || {});
    }
    else if (gamePhase !== 'waiting' && numHumans < 1) {
        // Reset if all humans leave during an active game
        console.log("No human players left, returning to waiting state.");
        clearTimers();
        room.updateRoomState({
            hostClientId: room.clientId, // Re-affirm host
            gamePhase: 'waiting',
            scenario: null,
            submissions: null,
            results: null,
            roundStartTime: null,
            scores: {},
            teamScores: { A: 0, B: 0 },
            roundNumber: 0,
            vampires: {}
            // Keep aiPlayers and teams as they might be needed immediately
        });
    }
}

async function startNewRound() {
    if (gameState.room.clientId !== gameState.room.roomState?.hostClientId) return;

    console.log("Host starting new round...");
    clearTimers();

    // Reset player statuses
    gameState.room.updatePresence({ status: 'waiting' });

    // Check if any team or player has won the game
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
        });
        return;
    }

    // Update state for loading phase
    gameState.room.updateRoomState({
        gamePhase: 'loading',
        scenario: null,
        submissions: {}, 
        results: null,
        roundStartTime: null,
        roundNumber: (gameState.room.roomState.roundNumber || 0) + 1
    });

    // Fetch new scenario
    try {
        const scenario = await generateScenario();
        
        // Update room state with the new scenario and start submission phase
        gameState.room.updateRoomState({
            gamePhase: 'submitting',
            scenario: scenario,
            roundStartTime: Date.now(),
            submissions: {},
        });

    } catch (error) {
        console.error("Failed to get scenario:", error);
        gameState.room.updateRoomState({
            gamePhase: 'waiting',
            scenario: 'Error starting game. Waiting to try again.',
            roundStartTime: null,
        });
    }
}

async function startJudging() {
    if (gameState.room.clientId !== gameState.room.roomState?.hostClientId) return;

    console.log("Host starting judging phase...");
    clearTimers();

    // Set phase to judging first
    gameState.room.updateRoomState({ gamePhase: 'judging' });

    // Generate AI responses
    const aiResponses = await generateAiResponses(gameState.room.clientId);

    // Combine human and AI submissions
    const finalSubmissions = {
        ...(gameState.room.roomState.submissions || {}),
        ...aiResponses
    };

    // Judge the responses
    try {
        const judgingResult = await judgeResponses(
            gameState.room.roomState.scenario, 
            finalSubmissions,
            gameState.room.roomState.teams || {}
        );
        
        if (!judgingResult.winnerClientId) {
            throw new Error("No winner selected by AI judge");
        }
        
        // Update scores
        const { scores, vampires, teamScores } = updateScores(
            judgingResult.winnerClientId,
            gameState.room.roomState
        );
        
        // Show results
        gameState.room.updateRoomState({
            gamePhase: 'results',
            results: judgingResult,
            roundStartTime: Date.now(),
            scores: scores,
            teamScores: teamScores,
            vampires: vampires
        });
        
        // If winner is a client player (not AI), request score update
        if (!gameState.room.roomState.aiPlayers?.[judgingResult.winnerClientId]) {
            gameState.room.requestPresenceUpdate(judgingResult.winnerClientId, {
                type: 'adjust-score',
                amount: GAME_CONFIG.ROUND_POINTS.WIN
            });
        }
        
        // Broadcast animation event
        gameState.room.send({
            type: "cringe-animation",
            winnerClientId: judgingResult.winnerClientId,
            x: window.innerWidth / 2,
            y: window.innerHeight / 2
        });

    } catch (error) {
        console.error("Failed to judge responses:", error);
        gameState.room.updateRoomState({
            gamePhase: 'waiting',
            scenario: 'Error judging responses. Waiting to try again.',
            roundStartTime: null,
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