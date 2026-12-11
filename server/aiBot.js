const { getSeatRole } = require('./constants');

/**
 * Group a hand into normal rank buckets (Map<rank, Card[]>) and jesters (Card[]).
 */
function groupHand(hand) {
  const groups = new Map();
  const jesters = [];
  for (const card of hand) {
    if (card.rank === 13) {
      jesters.push(card);
    } else {
      if (!groups.has(card.rank)) groups.set(card.rank, []);
      groups.get(card.rank).push(card);
    }
  }
  return { groups, jesters };
}

/**
 * Decide whether AI bot should declare classic pre-tax Revolution.
 */
function decideRevolution(game, botId) {
  const idx = game.getPlayerIndex(botId);
  const role = getSeatRole(idx, game.players.length);
  if (role.key === 'greater_peon') return true;
  if (role.key === 'lesser_peon') return true;
  if (role.key === 'merchant') return true;
  return false;
}

/**
 * Decide whether AI bot should declare "우리룰" in-game Revolution (reversing 12 > ... > 1).
 */
function shouldDeclareInGameRevolution(hand) {
  const jesters = hand.filter((c) => c.rank === 13);
  if (jesters.length < 2) return false;
  const normals = hand.filter((c) => c.rank !== 13);
  if (normals.length === 0) return true; // Wins immediately!
  const avgRank = normals.reduce((sum, c) => sum + c.rank, 0) / normals.length;
  // If bot has mostly high-numbered (normally weak) cards, reversing makes them super strong!
  return avgRank >= 7.2;
}

/**
 * Choose which `count` cards Dalmuti AI returns to Peon during taxation.
 */
function chooseTaxReturn(hand, count) {
  const { groups } = groupHand(hand);

  const scored = hand.map((card) => {
    if (card.rank === 13) {
      return { card, unwanted: -100 };
    }
    const groupSize = (groups.get(card.rank) || []).length;
    let unwanted = card.rank * 10 - groupSize * 8;
    if (card.rank <= 4) unwanted -= 50;
    return { card, unwanted };
  });

  scored.sort((a, b) => b.unwanted - a.unwanted);
  return scored.slice(0, count).map((s) => s.card.id);
}

/**
 * Helper: "weakness" score of a rank (higher = weaker card we want to shed first).
 * Normal mode: 12 is weakest (12), 1 is strongest (1).
 * Reversed mode: 1 is weakest (12), 12 is strongest (1).
 */
function rankWeakness(rank, isReversed) {
  return isReversed ? 13 - rank : rank;
}

/**
 * Choose cards to play (returns array of card IDs) or null to Pass.
 */
function choosePlay(hand, table, isReversed = false) {
  if (!hand || hand.length === 0) return null;

  const { groups, jesters } = groupHand(hand);
  const ranks = Array.from(groups.keys()).sort((a, b) =>
    isReversed ? b - a : a - b
  ); // strongest first

  // LEADING A NEW TRICK
  if (!table) {
    if (ranks.length === 0) {
      return jesters.map((c) => c.id);
    }
    if (ranks.length === 1) {
      return [...groups.get(ranks[0]), ...jesters].map((c) => c.id);
    }

    let bestRank = ranks[ranks.length - 1];
    let bestScore = -Infinity;

    for (const rank of ranks) {
      const cards = groups.get(rank);
      const weakness = rankWeakness(rank, isReversed);
      let score = weakness * 3 + cards.length * 5;
      // Protect top 3 strongest ranks while hand is still large
      if (weakness <= 3 && hand.length > 5) score -= 25;
      if (score > bestScore) {
        bestScore = score;
        bestRank = rank;
      }
    }

    return groups.get(bestRank).map((c) => c.id);
  }

  // FOLLOWING AN EXISTING TRICK
  const neededCount = table.count;
  const tableRank = table.playRank;

  const beatsTable = (rank) => {
    if (tableRank === 13) return true; // Any 1..12 beats Jester alone
    return isReversed ? rank > tableRank : rank < tableRank;
  };

  const candidates = [];

  for (const rank of ranks) {
    if (!beatsTable(rank)) continue;
    const cards = groups.get(rank);

    if (cards.length === neededCount) {
      candidates.push({
        cardIds: cards.map((c) => c.id),
        rank,
        jestersUsed: 0,
        splitPenalty: 0,
        emptiesHand: hand.length === neededCount,
      });
    } else if (cards.length > neededCount) {
      candidates.push({
        cardIds: cards.slice(0, neededCount).map((c) => c.id),
        rank,
        jestersUsed: 0,
        splitPenalty: cards.length - neededCount,
        emptiesHand: false,
      });
    } else if (cards.length + jesters.length >= neededCount) {
      const jNeeded = neededCount - cards.length;
      candidates.push({
        cardIds: [...cards, ...jesters.slice(0, jNeeded)].map((c) => c.id),
        rank,
        jestersUsed: jNeeded,
        splitPenalty: 0,
        emptiesHand: hand.length === neededCount,
      });
    }
  }

  if (candidates.length === 0) {
    return null;
  }

  const winningMove = candidates.find((c) => c.emptiesHand);
  if (winningMove) return winningMove.cardIds;

  candidates.sort((a, b) => {
    const scoreA = rankWeakness(a.rank, isReversed) * 4 - a.jestersUsed * 14 - a.splitPenalty * 7;
    const scoreB = rankWeakness(b.rank, isReversed) * 4 - b.jestersUsed * 14 - b.splitPenalty * 7;
    return scoreB - scoreA;
  });

  const best = candidates[0];

  if (hand.length > 6 && best.jestersUsed >= 2 && rankWeakness(best.rank, isReversed) > 6) {
    return null;
  }

  return best.cardIds;
}

module.exports = {
  decideRevolution,
  shouldDeclareInGameRevolution,
  chooseTaxReturn,
  choosePlay,
};
