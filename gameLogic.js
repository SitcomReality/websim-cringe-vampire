// Game Logic Module (gameLogic.js)
import { generateAiResponses, fetchScenario, judgeSubmissions } from './ai.js';
import { TEAM_IDS } from './constants.js';
import { clearTimers } from './ui.js'; // Need to clear timers when forcing state changes

// --- Game Flow Logic ---

export async function startNewRound() {
    const room = window.room; // Access global room object
    if (room.clientId !== room.roomState?.hostClientId) return; // Host only

    console.log("Host starting new round...");
    clearTimers();

    // Fetch new scenario first
    let scenario = 'Default scenario: Describe your most awkward handshake.'; // Fallback
    try {
        scenario = await fetchScenario();
        console.log("Generated scenario:", scenario);
    } catch (error) {
        console.error("Failed to get scenario from AI:", error);
        // Decide how to handle failure: maybe retry, use fallback, or pause game
        // For now, use fallback and proceed
        room.updateRoomState({
            scenario: 'Error generating scenario. Using fallback.',
        });
        // Don't return, try to continue with fallback
    }

    // Update room state to start the submission phase
    // Reset player statuses implicitly by changing phase (clients reset their own in handleRoomStateUpdate)
    room.updateRoomState({
        gamePhase: 'submitting',
        scenario: scenario,
        roundStartTime: Date.now(),
        submissions: {}, // Clear submissions
        results: null, // Clear results
        // Keep teams and AI players as they are unless adjustment is needed (handled by presence update)
    });
}

export async function handleSubmitResponse() {
    const room = window.room; // Access global room object
    const response = document.getElementById('response-input').value.trim();
    if (!response || room.roomState?.gamePhase !== 'submitting' || room.presence[room.clientId]?.status === 'submitted') {
        return; // Don't submit if empty, wrong phase, or already submitted
    }

    console.log("Submitting response:", response);
    document.getElementById('submit-button').disabled = true;
    document.getElementById('response-input').disabled = true;
    document.getElementById('response-input').value = '(You have submitted your response)'; // UI feedback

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

export async function startJudging() {
    const room = window.room; // Access global room object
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
        const completion = await judgeSubmissions({ scenario: room.roomState.scenario, submissions: finalSubmissions });
        const result = completion;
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