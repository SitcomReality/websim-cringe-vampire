// UI Module (ui.js)
import { TEAM_COLORS, SUBMIT_TIME_LIMIT, RESULTS_DISPLAY_TIME } from './constants.js';
import { startNewRound, startJudging } from './gameLogic.js'; // Import host functions needed for timer callbacks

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
const teamAScoreSpan = document.getElementById('team-A-score');
const teamBScoreSpan = document.getElementById('team-B-score');


let timerInterval = null;
let roundTimeout = null; // Not strictly needed if using interval timer end

export function renderPlayers() {
    const peers = window.room.peers || {};
    const presence = window.room.presence || {};
    const aiPlayers = window.room.roomState?.aiPlayers || {};
    const teams = window.room.roomState?.teams || {};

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
        // If submissions exist, check if this AI has submitted
        const aiStatus = window.room.roomState?.submissions?.[aiId] ? 'submitted' : 'waiting';
        playerList.appendChild(createPlayerCard(aiId, ai.username, null, aiStatus, team, true));
    }
}

function createPlayerCard(id, username, avatarUrl, status, team, isAI) {
    const playerCard = document.createElement('div');
    playerCard.classList.add('player-card');
    if (isAI) playerCard.classList.add('ai-player');
    playerCard.dataset.clientId = id;
    if (team) {
        playerCard.dataset.team = team;
        playerCard.style.borderColor = TEAM_COLORS[team] || '#4a5a84'; // Use team color or default
    }


    const avatar = document.createElement('img');
    avatar.classList.add('player-avatar');
    // Use different fallback for AI?
    avatar.src = avatarUrl || `https://api.dicebear.com/8.x/bottts${isAI ? '-neutral' : ''}/svg?seed=${encodeURIComponent(username)}`;
    avatar.alt = username;

    const usernameSpan = document.createElement('span');
    usernameSpan.classList.add('player-username');
    usernameSpan.textContent = username;

    const statusSpan = document.createElement('span');
    statusSpan.classList.add('player-status');
    const currentPhase = window.room.roomState?.gamePhase;

    if (currentPhase === 'submitting') {
        // Status applies to both humans (from presence) and AI (derived)
        if (status === 'submitted') {
            statusSpan.textContent = '✅';
            statusSpan.title = "Submitted";
        } else {
             // Check if it's the current player's card and they haven't submitted
             if (id === window.room.clientId && status !== 'submitted') {
                 statusSpan.textContent = '🤔';
                 statusSpan.title = "Thinking...";
             } else if (id !== window.room.clientId) { // Other players/AI not submitted
                 statusSpan.textContent = '🤔';
                 statusSpan.title = "Thinking...";
             }
        }
    } else if (currentPhase === 'judging') {
         statusSpan.textContent = '🗳️'; // Indicate submission locked/being judged
         statusSpan.title = "Response Submitted";
    }
     else {
        statusSpan.textContent = ''; // Clear status in other phases (waiting, results, loading)
    }


    playerCard.appendChild(avatar);
    playerCard.appendChild(usernameSpan);
    playerCard.appendChild(statusSpan);
    return playerCard;
}


export function updateUIBasedOnState() {
    const roomState = window.room.roomState;
    const presence = window.room.presence;
    if (!roomState || !presence) {
        console.warn("UI Update called without roomState or presence ready.");
        // Potentially show a loading/error state if appropriate
        return;
    }

    const phase = roomState.gamePhase || 'loading';
    const myClientId = window.room.clientId;
    const myPresence = presence[myClientId] || {};
    const iAmHost = myClientId === roomState.hostClientId;
    const aiPlayers = roomState.aiPlayers || {};
    const teams = roomState.teams || {};
    const teamScores = roomState.teamScores || { A: 0, B: 0 };

    console.log(`Updating UI for phase: ${phase}`);
    container.dataset.phase = phase;

     // Update Scenario
    scenarioText.textContent = roomState.scenario || (phase === 'waiting' ? 'Waiting for game to start...' : 'Loading scenario...');

    // Update Player List (including AI and Teams)
    renderPlayers(); // Uses global room object internally now

     // Update Team Scores
     teamAScoreSpan.textContent = `Team A: ${teamScores.A || 0}`;
     teamBScoreSpan.textContent = `Team B: ${teamScores.B || 0}`;
     teamAScoreSpan.style.color = TEAM_COLORS.A;
     teamBScoreSpan.style.color = TEAM_COLORS.B;


    // Update Input Area
    const alreadySubmitted = myPresence.status === 'submitted';
    const canSubmit = phase === 'submitting' && !alreadySubmitted;

    responseInput.disabled = !canSubmit;
    submitButton.disabled = !canSubmit;
    // Reset input value if moving to a new submission phase OR if not in submission phase
    if (phase === 'submitting' && !alreadySubmitted) {
        // If it's submission time and we haven't submitted, clear any old placeholder text
        if(responseInput.value === '(Submitted)' || responseInput.placeholder === '(Submitted)'){
             responseInput.value = '';
        }
        responseInput.placeholder = 'Enter your cringiest response...';
    } else if (phase !== 'submitting') {
        // Clear input and placeholder if not submission phase
        responseInput.value = '';
        responseInput.placeholder = '';
    } else if (alreadySubmitted) {
        // Keep existing text or show placeholder if already submitted in this round
        responseInput.placeholder = '(Submitted)';
    }


     // Update Submissions Area
     submissionList.innerHTML = ''; // Clear previous submissions
     judgingStatus.textContent = ''; // Clear judging status initially
     if (phase === 'judging' || phase === 'results') {
         if(phase === 'judging') judgingStatus.textContent = 'AI is judging the cringe...';

         const submissions = roomState.submissions || {};
         const allPlayers = { ...window.room.peers, ...aiPlayers }; // Combine human and AI for display lookup

         // Create a consistent order for display, e.g., based on submission order if possible, or player ID
         const playerIdsWithSubmissions = Object.keys(submissions);

         playerIdsWithSubmissions.forEach((playerId, index) => {
             const item = document.createElement('div');
             item.classList.add('submission-item');
             const playerInfo = allPlayers[playerId];
             const playerName = playerInfo?.username || (playerId.startsWith('ai-') ? 'AI Player' : 'Player');
             const playerTeam = teams[playerId];

             // Anonymize during judging unless it's the results phase
             const displayName = phase === 'results' ? `${playerName}` : `Response ${index + 1}`;

             item.textContent = phase === 'results' ? `${displayName}: ${submissions[playerId]}` : submissions[playerId];

             if(playerTeam) {
                 item.style.borderLeft = `4px solid ${TEAM_COLORS[playerTeam] || '#aaa'}`;
                 item.style.paddingLeft = '8px';
                 // Maybe add team name in results phase?
                 if (phase === 'results') {
                     item.textContent = `[Team ${playerTeam}] ${displayName}: ${submissions[playerId]}`;
                 }
             }
             submissionList.appendChild(item);
         });
     }

     // Update Results Area
     resultsArea.style.borderColor = 'transparent'; // Reset border
     if (phase === 'results' && roomState.results) {
         const { winnerClientId, winningResponse: response, judgement } = roomState.results;
         const allPlayers = { ...window.room.peers, ...aiPlayers };
         const winnerInfo = allPlayers[winnerClientId];
         const winnerUsername = winnerInfo?.username || (winnerClientId?.startsWith('ai-') ? 'An AI' : 'Someone');
         const winnerTeam = teams[winnerClientId];

         winnerAnnouncement.textContent = `${winnerUsername} wins the cringe round!`;
         winningResponse.textContent = response || '';
         judgementText.textContent = judgement || '';

         if(winnerTeam && TEAM_COLORS[winnerTeam]) {
             resultsArea.style.borderColor = TEAM_COLORS[winnerTeam];
             resultsArea.style.borderWidth = '2px';
             resultsArea.style.borderStyle = 'solid';
             // Announce winning team
             winnerAnnouncement.textContent += ` (Team ${winnerTeam})`;

         }

     } else {
         winnerAnnouncement.textContent = '';
         winningResponse.textContent = '';
         judgementText.textContent = '';
     }


    // Handle Timers
    clearTimers(); // Clear existing timers before setting new ones
    if ((phase === 'submitting' || phase === 'results') && roomState.roundStartTime) {
        const startTime = roomState.roundStartTime;
        const timeLimit = phase === 'submitting' ? SUBMIT_TIME_LIMIT : RESULTS_DISPLAY_TIME;
        startTimer(startTime, timeLimit, () => {
             // Timer callback - only host transitions state
             if (iAmHost) {
                 if (phase === 'submitting') {
                     console.log("Submission time ended, host starting judging.");
                     startJudging(); // Host triggers judging (from gameLogic.js)
                 } else if (phase === 'results') {
                      console.log("Results display time ended, host starting new round.");
                     startNewRound(); // Host triggers next round (from gameLogic.js)
                 }
             }
        });
    } else {
         timerText.textContent = ''; // Clear timer text if not in timed phase
    }

    // Update Waiting Overlay
     const numHumans = Object.keys(window.room.peers).length;
     // If phase is waiting, don't show the game area overlay, show the waiting text.
     if (phase === 'waiting') {
          waitingOverlay.style.display = 'flex'; // Ensure it's visible
          waitingOverlay.textContent = `Waiting for game to start...`; // Simpler message, relies on host logic
     } else if (phase === 'loading') {
           waitingOverlay.style.display = 'flex'; // Ensure it's visible
           waitingOverlay.textContent = 'Loading...';
     } else {
          waitingOverlay.style.display = 'none'; // Hide overlay during active game phases
     }

}

// --- Timers ---
export function startTimer(startTime, durationSeconds, onEndCallback) {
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

export function clearTimers() {
    if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
    }
     // Clear roundTimeout if it was used (though interval handles end now)
     if (roundTimeout) {
        clearTimeout(roundTimeout);
        roundTimeout = null;
    }
     // Also clear timer text immediately
    timerText.textContent = '';
}