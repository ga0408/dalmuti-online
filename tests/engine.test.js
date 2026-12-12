const assert = require('assert');
const { DalmutiGame, createDeck, validatePlay } = require('../server/gameEngine');
const aiBot = require('../server/aiBot');

function testDeckComposition() {
  const deck = createDeck();
  assert.strictEqual(deck.length, 80, 'Deck must have exactly 80 cards');
  for (let rank = 1; rank <= 12; rank++) {
    const count = deck.filter((c) => c.rank === rank).length;
    assert.strictEqual(count, rank, `Rank ${rank} must have ${rank} cards`);
  }
  const jesters = deck.filter((c) => c.rank === 13).length;
  assert.strictEqual(jesters, 2, 'Deck must have 2 Jesters');
  console.log('✅ testDeckComposition passed');
}

function testPlayValidation() {
  const hand = [
    { id: 'c_5_0', rank: 5 },
    { id: 'c_5_1', rank: 5 },
    { id: 'c_8_0', rank: 8 },
    { id: 'c_13_0', rank: 13 },
    { id: 'c_13_1', rank: 13 },
  ];

  // Lead with 5 + jester = two 5s
  const r1 = validatePlay(hand, ['c_5_0', 'c_13_0'], null);
  assert.strictEqual(r1.valid, true);
  assert.strictEqual(r1.playRank, 5);
  assert.strictEqual(r1.count, 2);

  // Mixed normal ranks must fail
  const r2 = validatePlay(hand, ['c_5_0', 'c_8_0'], null);
  assert.strictEqual(r2.valid, false);

  // Follow two 8s with two 5s -> valid
  const table = { playRank: 8, count: 2 };
  const r3 = validatePlay(hand, ['c_5_0', 'c_5_1'], table);
  assert.strictEqual(r3.valid, true);

  // Follow two 8s with one 5 -> invalid count
  const r4 = validatePlay(hand, ['c_5_0'], table);
  assert.strictEqual(r4.valid, false);

  // Follow two 8s with two Jesters (rank 13) -> invalid rank
  const r5 = validatePlay(hand, ['c_13_0', 'c_13_1'], table);
  assert.strictEqual(r5.valid, false);

  // Lead with Jesters alone -> valid (rank 13)
  const r6 = validatePlay(hand, ['c_13_0', 'c_13_1'], null);
  assert.strictEqual(r6.valid, true);
  assert.strictEqual(r6.playRank, 13);

  console.log('✅ testPlayValidation passed');
}

function testFullMultiRoundSimulation() {
  const game = new DalmutiGame('TEST01', 'p1');
  for (let i = 1; i <= 5; i++) {
    const res = game.addPlayer({ id: `p${i}`, name: `Player${i}`, isBot: true });
    assert.strictEqual(res.ok, true);
  }

  assert.strictEqual(game.startGame().ok, true);
  assert.strictEqual(game.phase, 'playing');

  // Play 3 full rounds with AI bots
  for (let roundNum = 1; roundNum <= 3; roundNum++) {
    assert.strictEqual(game.round, roundNum);

    if (game.phase === 'revolution') {
      const candId = game.revolutionCandidateId;
      const declare = aiBot.decideRevolution(game, candId);
      assert.strictEqual(game.resolveRevolution(candId, declare).ok, true);
    }

    if (game.phase === 'taxation') {
      const pairs = [...game.taxState.pairs];
      for (const pair of pairs) {
        const dalmuti = game.getPlayer(pair.dalmutiId);
        const returnIds = aiBot.chooseTaxReturn(dalmuti.hand, pair.count);
        assert.strictEqual(game.submitTaxReturn(dalmuti.id, returnIds).ok, true);
      }
      assert.strictEqual(game.phase, 'playing');
    }

    let steps = 0;
    while (game.phase === 'playing') {
      steps++;
      assert(steps < 2000, 'Game loop exceeded safety limit');
      const active = game.players[game.currentTurnIndex];
      const chosen = aiBot.choosePlay(active.hand, game.table);
      if (chosen && chosen.length > 0) {
        const r = game.playCards(active.id, chosen);
        assert.strictEqual(r.ok, true, `AI play failed: ${r.reason}`);
      } else {
        const r = game.passTurn(active.id);
        assert.strictEqual(r.ok, true, `AI pass failed: ${r.reason}`);
      }
    }

    assert.strictEqual(game.phase, 'round_end');
    assert.strictEqual(game.finishOrder.length, 5);

    if (roundNum < 3) {
      assert.strictEqual(game.startNextRound().ok, true);
    }
  }

  console.log('✅ testFullMultiRoundSimulation (3 full rounds, 5 bots) passed');
}

function testGreaterRevolutionReversesRanks() {
  const game = new DalmutiGame('REV001', 'p1', 'classic');
  for (let i = 1; i <= 4; i++) {
    game.addPlayer({ id: `p${i}`, name: `P${i}`, isBot: false });
  }
  game.startGame();
  // Simulate end of round 1
  game.finishOrder = ['p1', 'p2', 'p3', 'p4'];
  game.finishRound();
  game.startNextRound();

  // Force Greater Peon (index 3) to hold both Jesters and enter revolution
  const greaterPeon = game.players[3];
  const greatDalmuti = game.players[0];
  game.phase = 'revolution';
  game.revolutionCandidateId = greaterPeon.id;

  const res = game.resolveRevolution(greaterPeon.id, true);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.greater, true);
  assert.strictEqual(game.players[0].id, greaterPeon.id, 'Greater Peon must become Great Dalmuti');
  assert.strictEqual(game.players[3].id, greatDalmuti.id, 'Great Dalmuti must become Greater Peon');
  assert.strictEqual(game.phase, 'playing', 'Taxation must be skipped after revolution');

  console.log('✅ testGreaterRevolutionReversesRanks passed');
}

function testHouseRuleRevolutionAndReversedRanks() {
  const game = new DalmutiGame('HOUSE1', 'p1', 'house');
  for (let i = 1; i <= 4; i++) {
    game.addPlayer({ id: `p${i}`, name: `P${i}`, isBot: false });
  }
  game.startGame();

  const leader = game.players[0];
  const nextPlayer = game.players[1];

  // Give leader both Jesters + rank 5 + rank 12
  leader.hand = [
    { id: 'c_5_0', rank: 5 },
    { id: 'c_12_0', rank: 12 },
    { id: 'c_13_0', rank: 13 },
    { id: 'c_13_1', rank: 13 },
  ];
  nextPlayer.hand = [
    { id: 'c_1_0', rank: 1 },
    { id: 'c_10_0', rank: 10 },
  ];

  // Cannot declare when it's not your turn
  const wrongTurn = game.declareInGameRevolution(nextPlayer.id);
  assert.strictEqual(wrongTurn.ok, false);

  // Leader declares house revolution on their turn
  const rev = game.declareInGameRevolution(leader.id);
  assert.strictEqual(rev.ok, true);
  assert.strictEqual(game.isReversed, true);
  assert.strictEqual(leader.hand.filter((c) => c.rank === 13).length, 0, 'Jesters must be consumed');
  assert.strictEqual(game.currentTurnIndex, 0, 'Leader keeps turn after declaring Revolution');

  // Leader leads with 5
  assert.strictEqual(game.playCards(leader.id, ['c_5_0']).ok, true);

  // Next player tries to play 1 (normally strongest) -> MUST FAIL in reversed mode!
  const failPlay = game.playCards(nextPlayer.id, ['c_1_0']);
  assert.strictEqual(failPlay.ok, false, 'Rank 1 must NOT beat rank 5 in reversed mode');

  // Next player plays 10 -> MUST SUCCEED in reversed mode!
  const okPlay = game.playCards(nextPlayer.id, ['c_10_0']);
  assert.strictEqual(okPlay.ok, true, 'Rank 10 must beat rank 5 in reversed mode');

  // Verify reversed AI bot play works cleanly
  const botChoice = aiBot.choosePlay([{ id: 'c_12_1', rank: 12 }, { id: 'c_2_0', rank: 2 }], { playRank: 10, count: 1 }, true);
  assert.deepStrictEqual(botChoice, ['c_12_1'], 'Bot must choose 12 to beat 10 in reversed mode');

  console.log('✅ testHouseRuleRevolutionAndReversedRanks passed');
}

function testCustomTributeAndLobbyRankings() {
  const game = new DalmutiGame('TAX001', 'p1', 'house');
  for (let i = 1; i <= 6; i++) {
    game.addPlayer({ id: `p${i}`, name: `P${i}`, isBot: false });
  }
  // Configure 1st, 2nd, 3rd place tributes: [3, 2, 1]
  assert.strictEqual(game.setTaxConfig([3, 2, 1]).ok, true);
  assert.deepStrictEqual(game.taxConfig, [3, 2, 1]);

  // Round 1: no tribute
  game.startGame();
  assert.strictEqual(game.phase, 'playing');
  assert.strictEqual(game.round, 1);

  // Finish round 1 with specific order
  game.finishOrder = ['p6', 'p5', 'p4', 'p3', 'p2', 'p1'];
  game.finishRound();
  assert.strictEqual(game.hasRankings, true);

  // Return to lobby: rankings must be preserved in seat order!
  game.returnToLobby();
  assert.strictEqual(game.phase, 'lobby');
  assert.strictEqual(game.hasRankings, true);
  assert.strictEqual(game.players[0].id, 'p6', '1st place must stay at seat 0 in lobby');
  assert.strictEqual(game.players[5].id, 'p1', '6th place must stay at seat 5 in lobby');

  // Start next round from lobby -> Round 2 enters taxation with 3 pairs [3, 2, 1]
  game.startGame();
  assert.strictEqual(game.round, 2);
  assert.strictEqual(game.phase, 'taxation');
  assert.strictEqual(game.taxState.pairs.length, 3);
  assert.strictEqual(game.taxState.pairs[0].count, 3);
  assert.strictEqual(game.taxState.pairs[0].dalmutiId, 'p6');
  assert.strictEqual(game.taxState.pairs[0].peonId, 'p1');
  assert.strictEqual(game.taxState.pairs[1].count, 2);
  assert.strictEqual(game.taxState.pairs[2].count, 1);

  // Verify Dalmuti ALREADY has the received peon cards in hand before choosing return cards!
  const p6 = game.getPlayer('p6');
  const p1 = game.getPlayer('p1');
  const receivedIds = game.taxState.pairs[0].peonCards.map((c) => c.id);
  for (const id of receivedIds) {
    assert(p6.hand.some((c) => c.id === id), 'Received tribute card must already be in Dalmuti hand');
    assert(!p1.hand.some((c) => c.id === id), 'Tribute card must already be removed from Peon hand');
  }

  // Dalmuti can even return one of the received cards along with other cards!
  const returnSelection = [receivedIds[0], p6.hand.find((c) => !receivedIds.includes(c.id)).id, receivedIds[1]];
  assert.strictEqual(game.submitTaxReturn('p6', returnSelection).ok, true);
  assert(p1.hand.some((c) => c.id === receivedIds[0]), 'Returned card must be transferred back to Peon');

  console.log('✅ testCustomTributeAndLobbyRankings passed');
}

function testSpectatorFlow() {
  const game = new DalmutiGame('SPEC01', 'p1', 'house');
  game.addPlayer({ id: 'p1', name: 'P1', isBot: false });
  game.addPlayer({ id: 'p2', name: 'P2', isBot: false });
  game.addPlayer({ id: 'p3', name: 'P3', isBot: false });
  game.addPlayer({ id: 'p4', name: 'P4', isBot: false });

  // Switch p4 to spectator in lobby
  assert.strictEqual(game.switchToSpectator('p4').ok, true);
  assert.strictEqual(game.players.length, 3);
  assert.strictEqual(game.spectators.length, 1);

  // Switch back to player
  assert.strictEqual(game.switchToPlayer('p4').ok, true);
  assert.strictEqual(game.players.length, 4);
  assert.strictEqual(game.spectators.length, 0);

  // Start game, then join mid-game as spectator!
  assert.strictEqual(game.startGame().ok, true);
  assert.strictEqual(game.addSpectator({ id: 'spec1', name: 'Watcher' }).ok, true);

  const specState = game.getStateForPlayer('spec1');
  assert.strictEqual(specState.isSpectator, true);
  assert.strictEqual(specState.myHand.length, 0, 'Spectator must not receive player cards');
  assert.strictEqual(specState.players.length, 4, 'Spectator sees all 4 players');
  assert.strictEqual(specState.spectators.length, 1);

  console.log('✅ testSpectatorFlow passed');
}

function testPassedPlayerSkippedUntilNewLead() {
  const game = new DalmutiGame('PASS01', 'p1', 'house');
  for (let i = 1; i <= 4; i++) {
    game.addPlayer({ id: `p${i}`, name: `P${i}`, isBot: false });
  }
  game.startGame();

  // Fix deterministic hands for seats 0,1,2,3
  const [pA, pB, pC, pD] = game.players;
  pA.hand = [{ id: 'a1', rank: 10 }, { id: 'a2', rank: 4 }, { id: 'a3', rank: 12 }];
  pB.hand = [{ id: 'b1', rank: 2 }, { id: 'b2', rank: 11 }];
  pC.hand = [{ id: 'c1', rank: 7 }, { id: 'c2', rank: 9 }];
  pD.hand = [{ id: 'd1', rank: 11 }, { id: 'd2', rank: 12 }];

  // A leads 10
  assert.strictEqual(game.playCards(pA.id, ['a1']).ok, true);
  assert.strictEqual(game.currentTurnIndex, 1);

  // B passes -> B is out for this entire trick!
  assert.strictEqual(game.passTurn(pB.id).ok, true);
  assert.strictEqual(game.currentTurnIndex, 2);

  // C plays 7
  assert.strictEqual(game.playCards(pC.id, ['c1']).ok, true);
  assert.strictEqual(game.currentTurnIndex, 3);

  // D passes -> D is out for this entire trick!
  assert.strictEqual(game.passTurn(pD.id).ok, true);
  assert.strictEqual(game.currentTurnIndex, 0); // Back to A

  // A plays 4 -> next turn MUST skip B (already passed) and go straight to C!
  assert.strictEqual(game.playCards(pA.id, ['a2']).ok, true);
  assert.strictEqual(game.currentTurnIndex, 2, 'B already passed and must be skipped!');

  // C passes -> everyone else has passed -> trick ends, A leads fresh, B & D get turns again!
  const endRes = game.passTurn(pC.id);
  assert.strictEqual(endRes.ok, true);
  assert.strictEqual(endRes.trickCleared, true);
  assert.strictEqual(game.currentTurnIndex, 0);
  assert.strictEqual(game.passedSinceLastPlay.size, 0, 'Passed set must reset on new lead');

  // New lead: A plays 12 -> B gets a turn again!
  assert.strictEqual(game.playCards(pA.id, ['a3']).ok, true);
  assert.strictEqual(game.currentTurnIndex, 1, 'B must get a turn in the new trick');

  console.log('✅ testPassedPlayerSkippedUntilNewLead passed');
}

function testHaloRule() {
  const game = new DalmutiGame('HALO01', 'p1', 'house');
  for (let i = 1; i <= 4; i++) {
    game.addPlayer({ id: `p${i}`, name: `P${i}`, isBot: false });
  }
  assert.strictEqual(game.haloRule, true, 'Halo rule should default ON in house mode');
  game.setTaxConfig([]); // skip tax to test Round 2 directly

  // Finish Round 1 -> order p1 (1st), p2 (2nd), p3 (3rd), p4 (4th/last)
  game.startGame();
  game.finishOrder = ['p1', 'p2', 'p3', 'p4'];
  game.finishRound();

  // Start Round 2 -> seat 0 is p1 (1st), seat 3 is p4 (last)
  game.startNextRound();
  assert.strictEqual(game.round, 2);
  assert.strictEqual(game.phase, 'playing');
  assert.strictEqual(game.players[0].id, 'p1');
  assert.strictEqual(game.players[3].id, 'p4');

  // Give p1 a single rank-1 card so p1 finishes 1st immediately
  game.players[0].hand = [{ id: 'c_1_0', rank: 1 }];
  game.players[1].hand = [{ id: 'c_8_0', rank: 8 }, { id: 'c_9_0', rank: 9 }];
  game.players[2].hand = [{ id: 'c_7_0', rank: 7 }, { id: 'c_10_0', rank: 10 }];
  game.players[3].hand = [{ id: 'c_11_0', rank: 11 }, { id: 'c_12_0', rank: 12 }];

  // p1 plays last card (rank 1) and goes out 1st!
  assert.strictEqual(game.playCards('p1', ['c_1_0']).ok, true);
  assert.strictEqual(game.finishOrder[0], 'p1');

  // p2, p3, p4 all pass -> Halo triggers -> p4 (last place, index 3) MUST get the next lead!
  assert.strictEqual(game.passTurn('p2').ok, true);
  assert.strictEqual(game.passTurn('p3').ok, true);
  const res = game.passTurn('p4');
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.trickCleared, true);
  assert.strictEqual(game.currentTurnIndex, 3, 'Halo rule must give next lead to last place (p4)');
  assert.strictEqual(game.lastAction.type, 'halo');

  console.log('✅ testHaloRule passed');
}

testDeckComposition();
testPlayValidation();
testFullMultiRoundSimulation();
testGreaterRevolutionReversesRanks();
testHouseRuleRevolutionAndReversedRanks();
testCustomTributeAndLobbyRankings();
testSpectatorFlow();
testPassedPlayerSkippedUntilNewLead();
testHaloRule();
console.log('🎉 All Dalmuti engine tests passed!');
