import { updateUIBasedOnState, clearTimers } from './ui.js';
import { startNewRound, startJudging, calculateTeamCounts } from './gameLogic.js';
import { generateAiResponses, generateAiName } from './ai.js'; 
import { MIN_PLAYERS, MAX_AI_PLAYERS, SUBMIT_TIME_LIMIT, RESULTS_DISPLAY_TIME, TEAM_IDS } from './constants.js';

const room = new WebsimSocket();
window.room = room; 

const responseInput = document.getElementById('response-input');
const submitButton = document.getElementById('submit-button');
const waitingOverlay = document.getElementById('waiting-overlay');
const container = document.querySelector('.container');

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

        updateUIBasedOnState(); 

        room.subscribePresence(handlePresenceUpdate);
        room.subscribeRoomState(handleRoomStateUpdate);
        
        const initialPeers = Object.keys(room.peers).length;
        if (!room.roomState?.hostClientId && initialPeers > 0) {
             const sortedPeers = Object.keys(room.peers).sort();
             if (sortedPeers[0] === room.clientId) {
                 console.log("Electing myself as host.");
                 const initialTeams = {};
                 initialTeams[room.clientId] = TEAM_IDS[0]; 

                 room.updateRoomState({
                     hostClientId: room.clientId,
                     gamePhase: 'waiting', 
                     scenario: null,
                     submissions: null,
                     results: null,
                     roundStartTime: null,
                     teams: initialTeams, 
                     aiPlayers: {}, 
                     teamScores: { A: 0, B: 0 }, 
                 });
             }
         } else if (room.roomState?.hostClientId && !room.roomState.teams?.[room.clientId]) {
             console.log("Waiting for team assignment from host.");
         }

         checkGameStartOrTransition();


    } catch (error) {
        console.error("Initialization failed:", error);
        waitingOverlay.textContent = 'Connection failed. Please refresh.';
        container.dataset.phase = 'error'; 
    }
}

function handlePresenceUpdate(presence) {
    console.log("Presence updated:", presence);
    const peers = room.peers;
    const roomState = room.roomState;
    const iAmHost = room.clientId === roomState?.hostClientId;

    if (iAmHost && roomState) { 
        const humanPlayerIds = Object.keys(peers);
        const currentAiPlayers = roomState.aiPlayers || {};
        const currentTeams = roomState.teams || {};
        let updatedAiPlayers = { ...currentAiPlayers };
        let updatedTeams = { ...currentTeams };
        let needsUpdate = false;
        const activeGamePhases = ['submitting', 'judging']; 

        humanPlayerIds.forEach(clientId => {
            if (!updatedTeams[clientId]) {
                const teamCounts = calculateTeamCounts(updatedTeams, TEAM_IDS);
                const smallestTeam = TEAM_IDS.reduce((a, b) => teamCounts[a] <= teamCounts[b] ? a : b);
                updatedTeams[clientId] = smallestTeam;
                console.log(`Host assigned ${peers[clientId]?.username} to Team ${smallestTeam}`);
                needsUpdate = true;
            }
        });

        Object.keys(updatedTeams).forEach(clientId => {
             if (!peers[clientId] && !updatedAiPlayers[clientId]) {
                 console.log(`Host removing ${clientId} from teams`);
                 delete updatedTeams[clientId];
                 needsUpdate = true;
             }
         });

        if (roomState.gamePhase === 'waiting' || roomState.gamePhase === 'results') {
             let addedAICount = 0;
             let removedAICount = 0;
             if (humanPlayerIds.length > 0 && humanPlayerIds.length + Object.keys(updatedAiPlayers).length < MIN_PLAYERS) {
                 const neededAI = MIN_PLAYERS - humanPlayerIds.length - Object.keys(updatedAiPlayers).length;
                 for (let i = 0; i < MAX_AI_PLAYERS && addedAICount < neededAI; i++) {
                     const aiId = `ai-${Date.now()}-${i}`; 
                     if (!updatedAiPlayers[aiId]) {
                         const teamCounts = calculateTeamCounts(updatedTeams, TEAM_IDS);
                         const smallestTeam = TEAM_IDS.reduce((a, b) => teamCounts[a] <= teamCounts[b] ? a : b);
                         updatedAiPlayers[aiId] = { username: generateAiName() };
                         updatedTeams[aiId] = smallestTeam;
                         console.log(`Host added AI player ${aiId} (${updatedAiPlayers[aiId].username}) to Team ${smallestTeam}`);
                         needsUpdate = true;
                         addedAICount++;
                     }
                 }
             }
             else if (humanPlayerIds.length >= MIN_PLAYERS && Object.keys(updatedAiPlayers).length > 0) {
                 const currentTotal = humanPlayerIds.length + Object.keys(updatedAiPlayers).length;
                 const aiToRemove = currentTotal - Math.max(MIN_PLAYERS, humanPlayerIds.length);
                 const aiPlayerIds = Object.keys(updatedAiPlayers);
                 for(let i = aiPlayerIds.length - 1; i >= 0 && removedAICount < aiToRemove; i--) {
                     const aiId = aiPlayerIds[i];
                     console.log(`Host removing surplus AI player ${aiId}`);
                     delete updatedAiPlayers[aiId];
                     delete updatedTeams[aiId]; 
                     needsUpdate = true;
                     removedAICount++;
                 }
             }
         }

        if (needsUpdate) {
            room.updateRoomState({ aiPlayers: updatedAiPlayers, teams: updatedTeams });
        }
    }

    updateUIBasedOnState();

    if (iAmHost) {
         checkGameStartOrTransition();
     }
}

function handleRoomStateUpdate(roomState) {
    console.log("Room state updated:", roomState);
    if (!roomState) {
        console.warn("Received null/undefined room state");
        return;
    }

    updateUIBasedOnState();

    if (room.clientId === roomState.hostClientId) {
       checkGameStartOrTransition(); 
    }

    if (roomState.gamePhase === 'submitting' && room.presence[room.clientId]?.status === 'submitted') {
        console.log("New round started, resetting my status");
        room.updatePresence({ status: 'waiting' });
    }
}

function checkGameStartOrTransition() {
     if (room.clientId !== room.roomState?.hostClientId) return; 

     const { gamePhase, hostClientId, aiPlayers, teams } = room.roomState || {};
     const peers = room.peers;
     const numHumans = Object.keys(peers).length;
     const numAI = Object.keys(aiPlayers || {}).length;
     const totalPlayers = numHumans + numAI;

     if (gamePhase === 'waiting' && totalPlayers >= MIN_PLAYERS && numHumans > 0) { 
         console.log(`Host sees enough players (${totalPlayers}) in 'waiting', starting game.`);
         startNewRound(); 
     }
     else if (numHumans < 1 && gamePhase !== 'loading' && gamePhase !== 'waiting' && hostClientId) {
         console.log("Host detected no human players left, returning to waiting state.");
         clearTimers(); 
         room.updateRoomState({
             hostClientId: null, 
             gamePhase: 'waiting',
             scenario: null,
             submissions: null,
             results: null,
             roundStartTime: null,
             aiPlayers: {}, 
             teams: {},     
             teamScores: { A: 0, B: 0 }, 
         });
     }
}

function handleSubmitResponse() {
    const response = responseInput.value.trim();
    if (!response || room.roomState?.gamePhase !== 'submitting' || room.presence[room.clientId]?.status === 'submitted') {
        return; 
    }

    console.log("Submitting response:", response);
    submitButton.disabled = true;
    responseInput.disabled = true;
    responseInput.placeholder = '(Submitted)'; 

    room.updatePresence({ status: 'submitted' });

    const submissionKey = room.clientId;
    room.updateRoomState({
        [`submissions.${submissionKey}`]: response 
    });

    checkAllHumanSubmissions();
}
submitButton.addEventListener('click', handleSubmitResponse);
responseInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault(); 
        handleSubmitResponse();
    }
});

function checkAllHumanSubmissions() {
    if (room.clientId !== room.roomState?.hostClientId) return; 

    const { submissions, gamePhase } = room.roomState;
    const humanPeers = room.peers;
    const humanClientIds = Object.keys(humanPeers);

    if (gamePhase !== 'submitting') return; 

    const submittedHumanIds = humanClientIds.filter(id => submissions && submissions[id]);

    if (submittedHumanIds.length === humanClientIds.length && humanClientIds.length > 0) {
        console.log("Host detected all humans have submitted. Ending submission phase early.");
        clearTimers(); 
        startJudging(); 
    }
}

initializeGame();