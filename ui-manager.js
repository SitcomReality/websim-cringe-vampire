// UI rendering and management

function updateUIBasedOnState(roomState, presence) {
    if (!roomState) {
        console.warn("updateUIBasedOnState called with null roomState");
        return;
    }

    const phase = roomState.gamePhase || 'loading';
    const myClientId = gameState.room?.clientId; // Handle case where room might not be initialized yet
    const myPresence = myClientId ? (presence[myClientId] || {}) : {};
    const teams = roomState.teams || {};
    const scores = roomState.scores || {};
    const teamScores = roomState.teamScores || { A: 0, B: 0 };
    const isHost = myClientId === roomState.hostClientId;

    console.log(`Updating UI for phase: ${phase}, Is Host: ${isHost}`);
    container.dataset.phase = phase;

    // Add/remove is-host class for CSS styling
    if (isHost) {
        container.classList.add('is-host');
    } else {
        container.classList.remove('is-host');
    }

    // Update scores
    updateScoreDisplay(myPresence.score || scores[myClientId] || 0, teamScores); // Use roomState score as fallback

    // Update Scenario
    if (phase === 'game-over' && roomState.gameWinner) {
         const winner = roomState.gameWinner;
         const allPlayers = { ...(gameState.room?.peers || {}), ...(roomState.aiPlayers || {}) };
         if (winner.type === 'player') {
             const winnerName = allPlayers[winner.id]?.username || 'Someone';
             scenarioText.textContent = `GAME OVER! ${winnerName} is the ultimate Cringe Vampire!`;
         } else if (winner.type === 'team') {
             scenarioText.textContent = `GAME OVER! Team ${winner.id} achieves peak cringe!`;
         } else {
              scenarioText.textContent = `GAME OVER!`;
         }
    } else {
        scenarioText.textContent = roomState.scenario || (phase === 'waiting' ? 'Waiting for players...' : 'Loading scenario...');
    }

    // Update Player List (including AI and Teams)
    renderPlayers(gameState.room.peers, presence, roomState.aiPlayers || {}, teams, scores, roomState.vampires || {});

    // Update Input Area
    updateInputArea(phase, myPresence);

    // Update Submissions Area
    updateSubmissionsArea(phase, roomState);

    // Update Results Area
    updateResultsArea(phase, roomState, teams);

    // Handle Timers
    updateTimers(phase, roomState);

    // Update Waiting Overlay
    updateWaitingOverlay(phase, gameState.room.peers, roomState.aiPlayers || {}, isHost);
    
    // Update vampire animation if needed
    if (phase === 'results' && roomState.results) {
        if (roomState.results.winnerClientId === myClientId) {
            showVampireAnimation();
        }
    }
}

function updateScoreDisplay(myScore, teamScores) {
    // Update player's score
    playerScoreElement.textContent = myScore || 0;
    
    // Update team scores
    const teamScoreElements = document.querySelectorAll('.team-score span');
    teamScoreElements[0].textContent = teamScores.A || 0;
    teamScoreElements[1].textContent = teamScores.B || 0;
}

function renderPlayers(peers, presence, aiPlayers = {}, teams = {}, scores = {}, vampires = {}) {
    playerList.innerHTML = ''; // Clear existing players
    
    const room = gameState.room;
    const myTeam = teams[room.clientId];

    // Sort players by team, then by human/AI, then by name
    const allPlayerIds = [...Object.keys(peers), ...Object.keys(aiPlayers)];
    allPlayerIds.sort((a, b) => {
        // First by team - put my team first
        const teamA = teams[a] || '';
        const teamB = teams[b] || '';
        if (teamA === myTeam && teamB !== myTeam) return -1;
        if (teamA !== myTeam && teamB === myTeam) return 1;
        if (teamA !== teamB) return teamA.localeCompare(teamB);
        
        // Then human before AI
        const aIsAI = aiPlayers[a] !== undefined;
        const bIsAI = aiPlayers[b] !== undefined;
        if (aIsAI !== bIsAI) return aIsAI ? 1 : -1;
        
        // Then by name
        const nameA = (peers[a]?.username || aiPlayers[a]?.username || '');
        const nameB = (peers[b]?.username || aiPlayers[b]?.username || '');
        return nameA.localeCompare(nameB);
    });

    // Render all players
    for (const clientId of allPlayerIds) {
        const isAI = aiPlayers[clientId] !== undefined;
        const player = isAI ? aiPlayers[clientId] : peers[clientId];
        if (!player) continue; // Skip if player data is missing
        
        const playerPresence = isAI ? { status: 'waiting' } : (presence[clientId] || {});
        const team = teams[clientId];
        const score = scores[clientId] || 0;
        const isVampire = vampires[clientId] || playerPresence.isVampire;
        
        playerList.appendChild(createPlayerCard(
            clientId, 
            player.username, 
            isAI ? null : player.avatarUrl, 
            playerPresence.status, 
            team, 
            isAI,
            score,
            isVampire,
            clientId === room.clientId
        ));
    }
}

function createPlayerCard(id, username, avatarUrl, status, team, isAI, score, isVampire, isCurrentPlayer) {
    const playerCard = document.createElement('div');
    playerCard.classList.add('player-card');
    if (isAI) playerCard.classList.add('ai-player');
    if (isVampire) playerCard.classList.add('vampire');
    if (isCurrentPlayer) playerCard.classList.add('current-player');
    
    playerCard.dataset.clientId = id;
    if (team) playerCard.dataset.team = team;

    // Avatar
    const avatar = document.createElement('img');
    avatar.classList.add('player-avatar');
    avatar.src = avatarUrl || `https://api.dicebear.com/8.x/bottts${isAI ? '-neutral' : ''}/svg?seed=${username}`;
    avatar.alt = username;

    // Username
    const usernameSpan = document.createElement('span');
    usernameSpan.classList.add('player-username');
    usernameSpan.textContent = username + (isCurrentPlayer ? ' (You)' : '');

    // Status indicator
    const statusSpan = document.createElement('span');
    statusSpan.classList.add('player-status');
    const currentPhase = gameState.room.roomState?.gamePhase;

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

    // Score display
    if (score > 0) {
        const scoreElement = document.createElement('div');
        scoreElement.classList.add('player-score');
        scoreElement.textContent = score;
        playerCard.appendChild(scoreElement);
    }

    playerCard.appendChild(avatar);
    playerCard.appendChild(usernameSpan);
    playerCard.appendChild(statusSpan);
    
    return playerCard;
}

function updateInputArea(phase, myPresence) {
    const alreadySubmitted = myPresence.status === 'submitted';
    responseInput.disabled = phase !== 'submitting' || alreadySubmitted;
    submitButton.disabled = phase !== 'submitting' || alreadySubmitted;
    
    // Update input field based on phase
    if (phase !== 'submitting') {
        responseInput.value = '';
        responseInput.placeholder = 'Waiting for next round...';
    } else if (alreadySubmitted) {
        responseInput.value = '(You have submitted your response)';
        responseInput.placeholder = 'Waiting for others...';
    } else {
        responseInput.value = ''; // Clear any previous content
        responseInput.placeholder = 'Enter your cringiest response...';
    }
}

function updateSubmissionsArea(phase, roomState) {
    submissionList.innerHTML = ''; // Clear previous submissions
    judgingStatus.textContent = ''; // Clear judging status
    
    if (phase === 'judging' || phase === 'results') {
        if (phase === 'judging') {
            judgingStatus.textContent = 'The Cringe Vampire is judging...';
        }

        const submissions = roomState.submissions || {};
        const allPlayers = { 
            ...gameState.room.peers, 
            ...(roomState.aiPlayers || {}) 
        };
        const teams = roomState.teams || {};
        const winnerClientId = phase === 'results' ? roomState.results?.winnerClientId : null;

        // Display submissions (anonymized during judging)
        const submissionIds = Object.keys(submissions);
        for (let i = 0; i < submissionIds.length; i++) {
            const playerId = submissionIds[i];
            const item = document.createElement('div');
            item.classList.add('submission-item');
            
            // Add winner class if this is the winning submission
            if (phase === 'results' && playerId === winnerClientId) {
                item.classList.add('winner');
            }
            
            const playerInfo = allPlayers[playerId];
            const playerName = playerInfo?.username || 'Unknown Player';
            const playerTeam = teams[playerId];

            // Anonymize during judging unless it's the results phase
            const displayName = phase === 'results' ? 
                `${playerName} (Team ${playerTeam || '?'})` : 
                `Submission ${i + 1}`;

            // Show the response text
            const responseText = submissions[playerId];
            item.textContent = phase === 'results' ? 
                `${displayName}: ${responseText}` : 
                responseText;
                
            // Add team color indicator
            if (playerTeam && GAME_CONFIG.TEAM_COLORS[playerTeam]) {
                item.style.borderLeft = `4px solid ${GAME_CONFIG.TEAM_COLORS[playerTeam]}`;
                item.style.paddingLeft = '8px';
            }
            
            submissionList.appendChild(item);
        }
    }
}

function updateResultsArea(phase, roomState, teams) {
    resultsArea.style.borderColor = 'transparent'; // Reset border
    
    if (phase === 'results' && roomState.results) {
        const { winnerClientId, winningResponse, judgement } = roomState.results;
        const allPlayers = { 
            ...gameState.room.peers, 
            ...(roomState.aiPlayers || {}) 
        };
        const winnerInfo = allPlayers[winnerClientId];
        const winnerUsername = winnerInfo?.username || 'Unknown Player';
        const winnerTeam = teams[winnerClientId];
        const isVampire = roomState.vampires?.[winnerClientId] || 
                         gameState.room.presence[winnerClientId]?.isVampire;

        // Display winner info
        winnerAnnouncement.textContent = `${winnerUsername}${isVampire ? ' 🧛' : ''} wins the cringe round!`;
        winnerAnnouncement.textContent += winnerTeam ? ` (Team ${winnerTeam})` : '';
        winningResponse.textContent = winningResponse || '';
        judgementText.textContent = judgement || '';

        // Add team-colored border to results area
        if (winnerTeam && GAME_CONFIG.TEAM_COLORS[winnerTeam]) {
            resultsArea.style.borderColor = GAME_CONFIG.TEAM_COLORS[winnerTeam];
            resultsArea.style.borderWidth = '2px';
            resultsArea.style.borderStyle = 'solid';
        }
    } else {
        winnerAnnouncement.textContent = '';
        winningResponse.textContent = '';
        judgementText.textContent = '';
    }
}

function updateTimers(phase, roomState) {
    clearTimers(); // Clear existing timers
    
    if ((phase === 'submitting' || phase === 'results') && roomState.roundStartTime) {
        const startTime = roomState.roundStartTime;
        const timeLimit = phase === 'submitting' ? 
            GAME_CONFIG.SUBMIT_TIME_LIMIT : 
            GAME_CONFIG.RESULTS_DISPLAY_TIME;
            
        startTimer(startTime, timeLimit, () => {
            // Timer callback - only host transitions state
            if (gameState.room.clientId === roomState.hostClientId) {
                if (phase === 'submitting') {
                    console.log("Submission time ended, host starting judging.");
                    startJudging();
                } else if (phase === 'results') {
                    console.log("Results display time ended, host starting new round.");
                    startNewRound();
                }
            }
        });
    } else {
        timerText.textContent = ''; // Clear timer text if not in timed phase
    }
}

function updateWaitingOverlay(phase, peers, aiPlayers, isHost) {
    const numHumans = Object.keys(peers).length;
    const numAI = Object.keys(aiPlayers).length;
    const totalPlayers = numHumans + numAI;
    const waitingText = waitingOverlay.querySelector('p');
    const startButton = document.getElementById('start-now-button');

    if (!waitingText || !startButton) return; // Safety check

    let showStartButton = false;

    if (phase === 'waiting') {
        if (totalPlayers >= GAME_CONFIG.MIN_PLAYERS) {
            waitingText.textContent = `Starting game soon... (${totalPlayers} players)`;
            // Show start button only for the host when enough players are present
            showStartButton = isHost;
        } else {
            waitingText.textContent = `Waiting for players... (${totalPlayers}/${GAME_CONFIG.MIN_PLAYERS})`;
        }
    } else if (phase === 'loading') {
        waitingText.textContent = 'Loading game...';
    } else if (phase === 'starting') { // Added a temporary state display
         waitingText.textContent = `Starting game soon... (${totalPlayers} players)`;
         // Keep button visible if host clicked it or during auto-start countdown
         showStartButton = isHost;
    }

    // Control visibility based on phase and host status
    if (showStartButton && phase === 'waiting' && totalPlayers >= GAME_CONFIG.MIN_PLAYERS) {
        startButton.style.display = 'block';
    } else {
        startButton.style.display = 'none';
    }
}

function startTimer(startTime, durationSeconds, onEndCallback) {
    const endTime = startTime + durationSeconds * 1000;

    function updateTimer() {
        const now = Date.now();
        const timeLeft = Math.max(0, Math.ceil((endTime - now) / 1000));
        timerText.textContent = `Time left: ${timeLeft}s`;

        if (now >= endTime) {
            clearInterval(gameState.timerInterval);
            gameState.timerInterval = null;
            timerText.textContent = "Time's up!";
            if (onEndCallback) onEndCallback();
        }
    }

    clearTimers(); // Ensure no double timers
    updateTimer(); // Initial call
    gameState.timerInterval = setInterval(updateTimer, 1000);
}

function showVampireAnimation() {
    const vampireContainer = document.getElementById('vampire-animation');
    if (!vampireContainer) return;
    
    // Clear previous animation
    vampireContainer.innerHTML = '';
    vampireContainer.classList.add('active');
    
    // Create vampire SVG elements
    for (let i = 0; i < 5; i++) {
        const vampire = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        vampire.classList.add('vampire-svg');
        vampire.setAttribute('viewBox', '0 0 24 24');
        vampire.style.left = `${Math.random() * 80 + 10}%`;
        vampire.style.top = `${Math.random() * 80 + 10}%`;
        vampire.style.animationDelay = `${Math.random() * 1}s`;
        
        // Add vampire path
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute('d', 'M12,1L8,5H11V14H13V5H16M19,22H5V11H3V22C3,23.1 3.9,24 5,24H19C20.1,24 21,23.1 21,22V11H19V22Z');
        vampire.appendChild(path);
        
        vampireContainer.appendChild(vampire);
    }
    
    // Play cringe sound
    playSound('cringe');
    
    // Hide after animation completes
    setTimeout(() => {
        vampireContainer.classList.remove('active');
    }, 3000);
}

function createCringeAnimation(x, y) {
    // Create a floating score popup
    const popup = document.createElement('div');
    popup.classList.add('score-popup');
    popup.textContent = '+1 CRINGE!';
    popup.style.left = `${x}px`;
    popup.style.top = `${y}px`;
    
    document.body.appendChild(popup);
    
    // Remove after animation completes
    setTimeout(() => {
        document.body.removeChild(popup);
    }, 1500);
}

// Handle the submission button click
submitButton.addEventListener('click', handleSubmitResponse);

// Allow submitting with Enter key
responseInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault(); // Prevent newline
        handleSubmitResponse();
    }
});

function handleSubmitResponse() {
    const response = responseInput.value.trim();
    if (!response || 
        gameState.room.roomState?.gamePhase !== 'submitting' || 
        gameState.room.presence[gameState.room.clientId]?.status === 'submitted') {
        return; // Don't submit if empty, wrong phase, or already submitted
    }

    console.log("Submitting response:", response);
    submitButton.disabled = true;
    responseInput.disabled = true;
    responseInput.value = '(You have submitted your response)';

    // Update presence first to show immediate feedback
    gameState.room.updatePresence({ status: 'submitted' });

    // Update room state with the submission
    const currentSubmissions = gameState.room.roomState.submissions || {};
    gameState.room.updateRoomState({
        submissions: {
            ...currentSubmissions,
            [gameState.room.clientId]: response
        }
    });
    
    // Play submit sound
    playSound('submit');
    
    // Create submit animation
    const submitRect = submitButton.getBoundingClientRect();
    createCringeAnimation(
        submitRect.left + submitRect.width / 2,
        submitRect.top
    );
}

// Add event listener for the start now button
const startNowButton = document.getElementById('start-now-button');
if (startNowButton) {
    startNowButton.addEventListener('click', handleStartNow);
}

function handleStartNow() {
    console.log("Start Now button clicked by host.");
    // Ensure the user is actually the host before proceeding
    if (gameState.room && gameState.room.clientId === gameState.room.roomState?.hostClientId) {
        clearTimers(); // Clear the auto-start timer
        startNewRound(); // Start the round immediately
    } else {
        console.warn("Start Now button clicked, but user is not the host.");
    }
}