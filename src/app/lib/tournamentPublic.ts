// What the public tournament pages are told about a match: names, round, court, score and the
// points of the set in play. No ids of people and no contact details. Used by the full tournament
// answer (`api/tournaments-native/[id]`) and the small "scores right now" answer
// (`api/tournaments/[id]/live`), so both always have the same shape.
export function publicMatch(match: any) {
  return {
    _id: match._id.toString(),
    // Support both old (team1/team2) and new (player1Name/player2Name) field names
    team1: match.team1 || match.player1Name || 'TBD',
    team2: match.team2 || match.player2Name || 'TBD',
    player1Name: match.player1Name || match.team1 || 'TBD',
    player2Name: match.player2Name || match.team2 || 'TBD',
    player1Partner: match.player1Partner || '',
    player2Partner: match.player2Partner || '',
    player1TeamId: match.player1TeamId || '',
    player2TeamId: match.player2TeamId || '',
    category: match.category || '',
    matchCode: match.matchCode || `M${match.matchNumber}`,
    matchNumber: match.matchNumber,
    status: match.status,
    round: match.round,
    scheduledTime: match.scheduledTime,
    venue: match.venue || '',
    courtNumber: match.courtNumber || '',
    score: match.score || { player1Sets: 0, player2Sets: 0, sets: [] },
    liveScore: match.liveScore || null,
    winnerName: match.winnerName || '',
    nextMatchNumber: match.nextMatchNumber || null,
    nextMatchSlot: match.nextMatchSlot || null,
    stage: match.stage || 'knockout',
    tournamentId: match.tournamentId.toString(),
  };
}

/**
 * What anyone may read about a registration: who plays, in what, for which club. Phone numbers,
 * emails, fees, payment references and the linked account are staff-only.
 */
export const PUBLIC_PLAYER_FIELDS = "name category clubName partner partnerName teamName eventType sex registeredAt tournamentId";
