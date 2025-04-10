// AI player and judging logic

async function generateScenario() {
    try {
        const completion = await websim.chat.completions.create({
            messages: [
                {
                    role: "system",
                    content: `You generate awkward or slightly embarrassing social scenarios suitable for a cringe comedy game called "Cringe Vampire". Keep them relatively short (1-2 sentences) and open-ended. Respond *only* with JSON matching this schema: {"scenario": "The scenario text."}`,
                },
                { role: "user", content: "Generate a new cringe scenario." }
            ],
            json: true,
        });
        
        const result = JSON.parse(completion.content);
        console.log("Generated scenario:", result.scenario);
        return result.scenario;
    } catch (error) {
        console.error("Failed to get scenario from AI:", error);
        return "You're at a party and someone mistakes you for someone else. How do you respond?";
    }
}

async function generateAiResponses(hostClientId) {
    if (gameState.room.clientId !== hostClientId) return {}; // Only host generates

    const { scenario, aiPlayers, submissions } = gameState.room.roomState;
    if (!scenario || !aiPlayers || Object.keys(aiPlayers).length === 0) {
        return {}; // No scenario or AI players
    }

    const aiResponses = {};
    const aiPromises = [];

    console.log("Host generating AI responses...");

    for (const aiId in aiPlayers) {
        // Check if AI already submitted
        if (submissions && submissions[aiId]) {
            aiResponses[aiId] = submissions[aiId]; // Keep existing submission
            continue;
        }

        const aiPlayer = aiPlayers[aiId];
        const isVampire = gameState.room.roomState.vampires?.[aiId];
        
        // Different prompts for vampires vs regular AI
        const systemPrompt = isVampire ? 
            `You are playing a cringe comedy game as a Cringe Vampire. Your goal is to create the most awkward, cringeworthy response possible to a given scenario. Your persona is "${aiPlayer.username}". Be creative, uncomfortable, and overly dramatic. Keep it brief (1-3 sentences). Respond *only* with the response text.` :
            `You are playing a cringe comedy game. Given a scenario, provide a short, awkward, or slightly embarrassing response trying to be funny-cringe. Your persona is "${aiPlayer.username}". Keep it brief (1-3 sentences). Respond *only* with the response text.`;
            
        aiPromises.push(
            websim.chat.completions.create({
                messages: [
                    { role: "system", content: systemPrompt },
                    { role: "user", content: `Scenario: ${scenario}\n\nYour response:` }
                ]
            }).then(completion => {
                console.log(`AI response from ${aiPlayer.username} (${aiId}):`, completion.content);
                // Basic filtering/cleanup
                let response = completion.content.replace(/["""]/g, '');
                if(response.toLowerCase().startsWith("response:")) {
                    response = response.substring(9).trim();
                }
                aiResponses[aiId] = response || "Uh..."; // Fallback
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

async function judgeResponses(scenario, submissions, teams) {
    try {
        console.log("Sending to AI for judgement:", { 
            scenario, submissions, teams 
        });
        
        const completion = await websim.chat.completions.create({
            messages: [
                {
                    role: "system",
                    content: `You are a Cringe Vampire who feeds on awkward, embarrassing humor. Given a scenario and several responses, identify the *single* cringiest response. Explain your judgement with dramatic vampire flair, talking about how delicious the cringe is. Respond *only* with JSON matching this schema: {"winnerClientId": "The clientId of the winner", "winningResponse": "The text of the winning response", "judgement": "Your dramatic vampire judgement explaining why it's the cringiest."}`,
                },
                {
                    role: "user",
                    content: `Scenario: ${scenario}\n\nSubmissions:\n${JSON.stringify(submissions)}\n\nTeams: ${JSON.stringify(teams)}\n\nIdentify the cringiest response.`
                }
            ],
            json: true,
        });

        const result = JSON.parse(completion.content);
        console.log("Judging result:", result);
        return result;
    } catch (error) {
        console.error("Failed to get judgement from AI:", error);
        
        // Fallback judging - select random winner
        const submissionIds = Object.keys(submissions);
        if (submissionIds.length === 0) {
            return { 
                winnerClientId: null, 
                winningResponse: "", 
                judgement: "No submissions to judge." 
            };
        }
        
        const randomWinnerId = submissionIds[Math.floor(Math.random() * submissionIds.length)];
        return {
            winnerClientId: randomWinnerId,
            winningResponse: submissions[randomWinnerId],
            judgement: "The AI judge malfunctioned, but the cringe must flow. A random winner was selected."
        };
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
    const prefixes = ["Wacky", "Silly", "Goofy", "Cheeky", "Bumbling", "Awkward", "Clumsy", "Cringe", "Weird", "Quirky"];
    const suffixes = ["Bot", "Robot", "Android", "Cyborg", "Machine", "Automaton", "Droid", "AI", "Vampire"];
    
    return `${prefixes[Math.floor(Math.random() * prefixes.length)]} ${suffixes[Math.floor(Math.random() * suffixes.length)]}`;
}

// AI player management - adding, removing, assigning teams
function manageAiPlayers(roomState, peers) {
    const currentAiPlayers = roomState.aiPlayers || {};
    const currentTeams = roomState.teams || {};
    const humanPlayerIds = Object.keys(peers);
    let updatedAiPlayers = { ...currentAiPlayers };
    let updatedTeams = { ...currentTeams };
    let needsUpdate = false;

    // Calculate current player totals
    const humanPlayerCount = humanPlayerIds.length;
    const aiPlayerCount = Object.keys(updatedAiPlayers).length;
    const totalPlayers = humanPlayerCount + aiPlayerCount;
    const hostExists = !!roomState.hostClientId; // Check if a host is set

    // Only adjust AI players in waiting or results phase, and only if a host exists
    const canAdjustAI = hostExists && (roomState.gamePhase === 'waiting' || roomState.gamePhase === 'results');

    if (canAdjustAI) {
        // Add AI if needed to reach minimum players, even if no humans are present yet
        // (as long as a host exists to manage them).
        if (totalPlayers < GAME_CONFIG.MIN_PLAYERS) {
            const targetToAdd = Math.min(
                GAME_CONFIG.MIN_PLAYERS - totalPlayers,
                GAME_CONFIG.MAX_AI_PLAYERS - aiPlayerCount
            );

            if (targetToAdd > 0) {
                // Add AI players
                // Use a stable loop approach for assigning IDs
                let addedCount = 0;
                for (let i = 0; addedCount < targetToAdd && Object.keys(updatedAiPlayers).length < GAME_CONFIG.MAX_AI_PLAYERS; i++) {
                    const aiId = `ai-${i}`;
                    if (!updatedAiPlayers[aiId]) {
                        const teamCounts = calculateTeamCounts(updatedTeams, GAME_CONFIG.TEAM_IDS);
                        const smallestTeam = GAME_CONFIG.TEAM_IDS.reduce((a, b) =>
                            teamCounts[a] <= teamCounts[b] ? a : b);

                        updatedAiPlayers[aiId] = { username: generateAiName() };
                        updatedTeams[aiId] = smallestTeam;
                        console.log(`Host added AI player ${aiId} (${updatedAiPlayers[aiId].username}) to Team ${smallestTeam}`);
                        needsUpdate = true;
                        addedCount++;
                    }
                }
            }
        }
        // Remove surplus AI ONLY if we have enough humans to meet the minimum player count without AI.
        else if (humanPlayerCount >= GAME_CONFIG.MIN_PLAYERS && aiPlayerCount > 0) {
            // Calculate how many AI to remove
            const aiToRemoveCount = Math.min(
                aiPlayerCount,
                totalPlayers - Math.max(GAME_CONFIG.MIN_PLAYERS, humanPlayerCount) // Remove down to MIN_PLAYERS or human count, whichever is higher
            );

            if (aiToRemoveCount > 0) {
                const aiIds = Object.keys(updatedAiPlayers);
                // Remove from the end of the list for stability
                for (let i = 0; i < aiToRemoveCount; i++) {
                     const aiToRemoveId = aiIds[aiIds.length - 1 - i];
                     if (aiToRemoveId && updatedAiPlayers[aiToRemoveId]) {
                         console.log(`Host removing surplus AI player ${aiToRemoveId} (${updatedAiPlayers[aiToRemoveId].username})`);
                         delete updatedAiPlayers[aiToRemoveId];
                         delete updatedTeams[aiToRemoveId];
                         needsUpdate = true;
                     }
                }
            }
        }
    }

    return needsUpdate ? { aiPlayers: updatedAiPlayers, teams: updatedTeams } : null;
}