const { CARD_INFO, getSeatRole } = require('./constants');

function createDeck() {
  const deck = [];
  for (let rank = 1; rank <= 12; rank++) {
    for (let i = 0; i < rank; i++) {
      deck.push({ id: `c_${rank}_${i}`, rank });
    }
  }
  deck.push({ id: 'c_13_0', rank: 13 });
  deck.push({ id: 'c_13_1', rank: 13 });
  return deck;
}

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function sortHand(hand, isReversed = false) {
  return [...hand].sort((a, b) => {
    // Keep Jesters (13) at the far right in both modes
    if (a.rank === 13 && b.rank !== 13) return 1;
    if (b.rank === 13 && a.rank !== 13) return -1;
    if (a.rank !== b.rank) {
      return isReversed ? b.rank - a.rank : a.rank - b.rank;
    }
    return a.id.localeCompare(b.id);
  });
}

/**
 * Validate a play against the current table state.
 * Returns { valid: true, playRank, count, cards } or { valid: false, reason }
 */
function validatePlay(hand, cardIds, table, isReversed = false) {
  if (!Array.isArray(cardIds) || cardIds.length === 0) {
    return { valid: false, reason: '낼 카드를 선택해주세요.' };
  }

  const uniqueIds = new Set(cardIds);
  if (uniqueIds.size !== cardIds.length) {
    return { valid: false, reason: '중복된 카드가 포함되어 있습니다.' };
  }

  const handMap = new Map(hand.map((c) => [c.id, c]));
  const cards = [];
  for (const id of cardIds) {
    const card = handMap.get(id);
    if (!card) {
      return { valid: false, reason: '손패에 없는 카드입니다.' };
    }
    cards.push(card);
  }

  const normals = cards.filter((c) => c.rank !== 13);
  const jesters = cards.filter((c) => c.rank === 13);

  let playRank;
  if (normals.length > 0) {
    playRank = normals[0].rank;
    for (const c of normals) {
      if (c.rank !== playRank) {
        return { valid: false, reason: '같은 계급(숫자)의 카드만 함께 낼 수 있습니다. (어릿광대는 와일드카드)' };
      }
    }
  } else {
    // Only jesters
    playRank = 13;
  }

  const count = cards.length;

  if (table) {
    if (count !== table.count) {
      return { valid: false, reason: `현재 테이블과 같은 장수(${table.count}장)를 내야 합니다.` };
    }
    // Jesters alone (13) are always the weakest rank even in reversed mode
    if (playRank === 13) {
      return { valid: false, reason: '어릿광대 단독으로는 테이블의 카드를 이길 수 없습니다.' };
    }
    if (table.playRank !== 13) {
      if (!isReversed && playRank >= table.playRank) {
        return {
          valid: false,
          reason: `현재 테이블(${table.playRank} ${CARD_INFO[table.playRank].name})보다 더 낮은 숫자를 내야 합니다.`,
        };
      }
      if (isReversed && playRank <= table.playRank) {
        return {
          valid: false,
          reason: `역전 모드! 현재 테이블(${table.playRank} ${CARD_INFO[table.playRank].name})보다 더 높은 숫자를 내야 합니다.`,
        };
      }
    }
  }

  return {
    valid: true,
    playRank,
    count,
    cards: sortHand(cards, isReversed),
    jesterCount: jesters.length,
  };
}

class DalmutiGame {
  constructor(roomCode, hostId, ruleMode = 'house') {
    this.roomCode = roomCode;
    this.hostId = hostId;
    this.ruleMode = ruleMode === 'classic' ? 'classic' : 'house'; // 'house' (우리룰) | 'classic' (정통 룰)
    this.haloRule = this.ruleMode === 'house'; // ✨ 후광: 2라운드~ 1등(대달무티)이 먼저 완료 시 꼴등(대농노)에게 선공
    this.taxConfig = [2, 1]; // Array of tribute card counts per rank tier: index 0 = 1st<->last, index 1 = 2nd<->2nd-last, index 2 = 3rd<->3rd-last
    this.hasRankings = false; // True once at least 1 round finished so lobby shows rankings & next round applies tribute
    this.isReversed = false; // True after in-game Revolution in 'house' mode (12 > ... > 1)
    this.phase = 'lobby'; // 'lobby' | 'revolution' | 'taxation' | 'playing' | 'round_end'
    this.round = 0;
    this.players = []; // Ordered by seatIndex (0 = Great Dalmuti ... N-1 = Greater Peon)
    this.spectators = []; // { id, name, socketId, connected }
    this.table = null; // { playRank, count, cards, playedById, playedByName }
    this.lastPlayPlayerId = null;
    this.lastPlaySeatIndex = -1;
    this.passedSinceLastPlay = new Set();
    this.currentTurnIndex = 0;
    this.finishOrder = []; // player IDs in order of finishing this round
    this.revolutionCandidateId = null;
    this.revolutionInfo = null; // { triggered, greater, byId, byName }
    this.taxState = null; // { pairs: [ { dalmutiId, peonId, count, peonCards, dalmutiCards, done } ] }
    this.lastTaxSummary = null;
    this.roundHistory = [];
    this.logs = [];
    this.lastAction = null; // For UI animations/toasts
    this.createdAt = Date.now();
  }

  addLog(text, type = 'info') {
    const entry = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      text,
      type,
      ts: Date.now(),
    };
    this.logs.push(entry);
    if (this.logs.length > 60) {
      this.logs.shift();
    }
    return entry;
  }

  addPlayer({ id, name, isBot = false, socketId = null }) {
    if (this.phase !== 'lobby') {
      return { ok: false, reason: '이미 게임이 진행 중인 방입니다.' };
    }
    if (this.players.length >= 8) {
      return { ok: false, reason: '방이 가득 찼습니다. (최대 8명)' };
    }
    if (this.players.some((p) => p.id === id)) {
      return { ok: false, reason: '이미 참가한 플레이어입니다.' };
    }

    const player = {
      id,
      name: name.trim().slice(0, 14) || '플레이어',
      isBot,
      socketId,
      connected: true,
      hand: [],
      score: 0,
      prevRole: null,
      finishedRank: null, // 1-based rank when finished in current round
    };

    this.players.push(player);
    this.addLog(`${player.name}${isBot ? ' (AI)' : ''} 님이 입장했습니다.`, 'join');
    return { ok: true, player };
  }

  addSpectator({ id, name, socketId = null }) {
    if (this.spectators.some((s) => s.id === id) || this.players.some((p) => p.id === id)) {
      return { ok: false, reason: '이미 방에 참가 중입니다.' };
    }
    const spectator = {
      id,
      name: name.trim().slice(0, 14) || '관전자',
      socketId,
      connected: true,
    };
    this.spectators.push(spectator);
    this.addLog(`👁️ ${spectator.name} 님이 관전자로 입장했습니다.`, 'join');
    return { ok: true, spectator };
  }

  getSpectator(spectatorId) {
    return this.spectators.find((s) => s.id === spectatorId) || null;
  }

  getMember(memberId) {
    return this.getPlayer(memberId) || this.getSpectator(memberId);
  }

  switchToSpectator(playerId) {
    if (this.phase !== 'lobby') {
      return { ok: false, reason: '대기실에서만 관전석으로 이동할 수 있습니다.' };
    }
    const idx = this.players.findIndex((p) => p.id === playerId);
    if (idx === -1) return { ok: false, reason: '플레이어 목록에 없습니다.' };
    const player = this.players[idx];
    if (player.isBot) return { ok: false, reason: 'AI 봇은 관전할 수 없습니다.' };

    this.players.splice(idx, 1);
    this.spectators.push({
      id: player.id,
      name: player.name,
      socketId: player.socketId,
      connected: player.connected,
    });
    this.addLog(`👁️ ${player.name} 님이 관전석으로 이동했습니다.`, 'info');
    return { ok: true };
  }

  switchToPlayer(spectatorId) {
    if (this.phase !== 'lobby') {
      return { ok: false, reason: '대기실에서만 플레이어로 참가할 수 있습니다.' };
    }
    if (this.players.length >= 8) {
      return { ok: false, reason: '플레이어 자리가 가득 찼습니다. (최대 8명)' };
    }
    const idx = this.spectators.findIndex((s) => s.id === spectatorId);
    if (idx === -1) return { ok: false, reason: '관전자 목록에 없습니다.' };
    const spec = this.spectators[idx];

    this.spectators.splice(idx, 1);
    this.players.push({
      id: spec.id,
      name: spec.name,
      isBot: false,
      socketId: spec.socketId,
      connected: spec.connected,
      hand: [],
      score: 0,
      prevRole: null,
      finishedRank: null,
    });
    this.addLog(`🪑 ${spec.name} 님이 플레이어로 참가했습니다.`, 'join');
    return { ok: true };
  }

  reassignHostIfNeeded(leavingId) {
    if (this.hostId !== leavingId) return;
    const nextHumanPlayer = this.players.find((p) => !p.isBot && p.connected);
    if (nextHumanPlayer) {
      this.hostId = nextHumanPlayer.id;
      return;
    }
    const nextSpectator = this.spectators.find((s) => s.connected);
    if (nextSpectator) {
      this.hostId = nextSpectator.id;
      return;
    }
    this.hostId = this.players[0]?.id || null;
  }

  removePlayer(playerId) {
    // Check spectator list first
    const specIdx = this.spectators.findIndex((s) => s.id === playerId);
    if (specIdx !== -1) {
      const removed = this.spectators.splice(specIdx, 1)[0];
      this.addLog(`👁️ ${removed.name} 님이 관전을 종료했습니다.`, 'leave');
      this.reassignHostIfNeeded(playerId);
      return { ok: true, removed, convertedToBot: false, wasSpectator: true };
    }

    const idx = this.players.findIndex((p) => p.id === playerId);
    if (idx === -1) return { ok: false };

    const removed = this.players[idx];
    if (this.phase === 'lobby') {
      this.players.splice(idx, 1);
      this.addLog(`${removed.name} 님이 퇴장했습니다.`, 'leave');
      this.reassignHostIfNeeded(playerId);
      return { ok: true, removed, convertedToBot: false };
    }

    // Mid-game: convert disconnected human to AI bot so the game never stalls!
    removed.isBot = true;
    removed.connected = false;
    removed.socketId = null;
    if (!removed.name.endsWith('(AI)')) {
      removed.name = `${removed.name}(AI)`;
    }
    this.addLog(`${removed.name} 님이 연결이 끊어져 AI가 대리 진행합니다.`, 'system');
    this.reassignHostIfNeeded(playerId);
    return { ok: true, removed, convertedToBot: true };
  }

  getPlayer(playerId) {
    return this.players.find((p) => p.id === playerId) || null;
  }

  getPlayerIndex(playerId) {
    return this.players.findIndex((p) => p.id === playerId);
  }

  startGame() {
    if (this.phase !== 'lobby') {
      return { ok: false, reason: '이미 게임이 시작되었습니다.' };
    }
    if (this.players.length < 3) {
      return { ok: false, reason: '최소 3명 이상의 플레이어가 필요합니다. (권장 4~8명)' };
    }

    if (!this.hasRankings) {
      // First game: randomize initial seating, Round 1 has no tribute
      this.players = shuffle(this.players);
      this.round = 0;
      this.players.forEach((p) => {
        p.score = 0;
        p.prevRole = null;
      });
      this.addLog('게임이 시작되었습니다! 첫 판은 공물 없이 초기 계급 추첨으로 진행됩니다.', 'system');
    } else {
      // Subsequent game from lobby: keep established rankings and apply tribute!
      this.addLog('기존 순위를 유지한 채 다음 라운드를 시작합니다! (공물 적용)', 'system');
    }

    return this.startNextRound();
  }

  returnToLobby() {
    if (this.phase === 'round_end' && this.finishOrder.length === this.players.length) {
      const prevRoles = new Map();
      this.players.forEach((p, idx) => {
        prevRoles.set(p.id, getSeatRole(idx, this.players.length));
      });
      const byId = new Map(this.players.map((p) => [p.id, p]));
      this.players = this.finishOrder.map((id) => {
        const p = byId.get(id);
        p.prevRole = prevRoles.get(id);
        return p;
      });
      this.hasRankings = true;
    }

    this.phase = 'lobby';
    this.table = null;
    this.isReversed = false;
    this.taxState = null;
    this.revolutionCandidateId = null;
    this.players.forEach((p) => {
      p.hand = [];
      p.finishedRank = null;
    });
    this.addLog(
      this.hasRankings
        ? '대기실로 돌아왔습니다. 이전 라운드 순위가 유지됩니다.'
        : '대기실로 돌아왔습니다.',
      'system'
    );
    return { ok: true };
  }

  resetRankings() {
    if (this.phase !== 'lobby') {
      return { ok: false, reason: '대기실에서만 순위를 초기화할 수 있습니다.' };
    }
    this.hasRankings = false;
    this.round = 0;
    this.finishOrder = [];
    this.roundHistory = [];
    this.players.forEach((p) => {
      p.score = 0;
      p.prevRole = null;
    });
    this.addLog('🔄 순위와 점수가 초기화되었습니다. 다음 게임은 첫 판(공물 없음)으로 시작합니다.', 'system');
    return { ok: true };
  }

  setTaxConfig(config) {
    if (this.phase !== 'lobby' && this.phase !== 'round_end') {
      return { ok: false, reason: '대기실이나 라운드 종료 화면에서만 공물 설정을 변경할 수 있습니다.' };
    }
    if (!Array.isArray(config)) {
      return { ok: false, reason: '유효하지 않은 공물 설정입니다.' };
    }
    // Up to 3 tiers (1st, 2nd, 3rd), each 1..4 cards
    const sanitized = config
      .slice(0, 3)
      .map((n) => Math.max(1, Math.min(4, Math.floor(Number(n) || 1))));
    this.taxConfig = sanitized;

    const desc =
      sanitized.length === 0
        ? '공물 없음'
        : sanitized.map((c, idx) => `${idx + 1}등(${c}장)`).join(', ');
    this.addLog(`💰 공물 설정이 [${desc}]으로 변경되었습니다.`, 'tax');
    return { ok: true, taxConfig: this.taxConfig };
  }

  startNextRound() {
    if (this.phase !== 'lobby' && this.phase !== 'round_end') {
      return { ok: false, reason: '현재 라운드를 시작할 수 없습니다.' };
    }

    // If coming from round_end, reorder players by finishOrder
    if (this.phase === 'round_end' && this.finishOrder.length === this.players.length) {
      const prevRoles = new Map();
      this.players.forEach((p, idx) => {
        prevRoles.set(p.id, getSeatRole(idx, this.players.length));
      });
      const byId = new Map(this.players.map((p) => [p.id, p]));
      this.players = this.finishOrder.map((id) => {
        const p = byId.get(id);
        p.prevRole = prevRoles.get(id);
        return p;
      });
    }

    this.round += 1;
    this.isReversed = false;
    this.table = null;
    this.lastPlayPlayerId = null;
    this.lastPlaySeatIndex = -1;
    this.passedSinceLastPlay = new Set();
    this.finishOrder = [];
    this.revolutionCandidateId = null;
    this.revolutionInfo = null;
    this.taxState = null;
    this.lastTaxSummary = null;
    this.lastAction = null;

    // Reset hands and deal 80 cards evenly starting from Great Dalmuti
    const deck = shuffle(createDeck());
    this.players.forEach((p) => {
      p.hand = [];
      p.finishedRank = null;
    });

    for (let i = 0; i < deck.length; i++) {
      this.players[i % this.players.length].hand.push(deck[i]);
    }
    this.players.forEach((p) => {
      p.hand = sortHand(p.hand);
    });

    this.addLog(`=== 제 ${this.round} 라운드 시작 ===`, 'round');

    // Round 1 skips revolution & taxation
    if (this.round === 1) {
      this.enterPlayingPhase();
      return { ok: true, phase: this.phase };
    }

    // Round 2+: In 'classic' mode, check pre-taxation Revolution if anyone holds both Jesters
    if (this.ruleMode === 'classic') {
      const jesterHolder = this.players.find(
        (p) => p.hand.filter((c) => c.rank === 13).length === 2
      );

      if (jesterHolder) {
        this.phase = 'revolution';
        this.revolutionCandidateId = jesterHolder.id;
        const seatIdx = this.getPlayerIndex(jesterHolder.id);
        const isGreater = seatIdx === this.players.length - 1;
        this.addLog(
          `🃏 ${jesterHolder.name} 님이 어릿광대 2장을 모두 보유했습니다! ${isGreater ? '대혁명' : '혁명'} 선언 여부를 결정 중...`,
          'revolution'
        );
        return { ok: true, phase: this.phase };
      }
    }

    this.enterTaxationPhase();
    return { ok: true, phase: this.phase };
  }

  setRuleMode(mode) {
    if (this.phase !== 'lobby') {
      return { ok: false, reason: '대기실에서만 룰을 변경할 수 있습니다.' };
    }
    const nextMode = mode === 'classic' ? 'classic' : 'house';
    this.ruleMode = nextMode;
    this.addLog(
      `⚙️ 게임 룰이 [${nextMode === 'house' ? '우리룰 (조커 2장 레볼루션 · 숫자 역전)' : '정통 룰 (세금 면제 혁명)'}]으로 변경되었습니다.`,
      'system'
    );
    return { ok: true, ruleMode: this.ruleMode };
  }

  setHaloRule(enabled) {
    if (this.phase !== 'lobby') {
      return { ok: false, reason: '대기실에서만 후광 룰을 변경할 수 있습니다.' };
    }
    this.haloRule = Boolean(enabled);
    this.addLog(
      `✨ 후광 룰이 [${this.haloRule ? '켜짐 (2R~ 1등 먼저 완료 시 꼴등 선공)' : '꺼짐'}]으로 변경되었습니다.`,
      'system'
    );
    return { ok: true, haloRule: this.haloRule };
  }

  /**
   * House rule ("우리룰"): On your turn during 'playing', if you hold both Jesters (rank 13),
   * declare Revolution! Consumes both Jesters, clears table, reverses card strength (12 > ... > 1),
   * and keeps lead (or passes lead to next active player if hand becomes empty).
   */
  declareInGameRevolution(playerId) {
    if (this.ruleMode !== 'house') {
      return { ok: false, reason: '우리룰 모드에서만 사용할 수 있습니다.' };
    }
    if (this.phase !== 'playing') {
      return { ok: false, reason: '지금은 레볼루션을 선언할 수 없습니다.' };
    }
    if (this.isReversed) {
      return { ok: false, reason: '이번 라운드에는 이미 레볼루션이 발동되었습니다.' };
    }
    const currentPlayer = this.players[this.currentTurnIndex];
    if (!currentPlayer || currentPlayer.id !== playerId) {
      return { ok: false, reason: '자신의 차례에만 레볼루션을 선언할 수 있습니다.' };
    }
    const jesters = currentPlayer.hand.filter((c) => c.rank === 13);
    if (jesters.length < 2) {
      return { ok: false, reason: '어릿광대(조커) 2장을 모두 보유해야 레볼루션을 선언할 수 있습니다.' };
    }

    // Consume both Jesters
    currentPlayer.hand = currentPlayer.hand.filter((c) => c.rank !== 13);
    this.isReversed = true;
    this.table = null;
    this.lastPlayPlayerId = null;
    this.lastPlaySeatIndex = -1;
    this.passedSinceLastPlay = new Set();

    // Resort everyone's hand for reversed order (12 -> 1)
    this.players.forEach((p) => {
      p.hand = sortHand(p.hand, true);
    });

    this.revolutionInfo = {
      triggered: true,
      greater: false,
      inGame: true,
      byId: currentPlayer.id,
      byName: currentPlayer.name,
    };

    this.addLog(
      `🔥 레볼루션 발동! ${currentPlayer.name} 님이 조커 2장으로 숫자 순위를 역전시켰습니다! (이제 12 농노가 최강!)`,
      'revolution'
    );

    this.lastAction = {
      type: 'house_revolution',
      playerId: currentPlayer.id,
      playerName: currentPlayer.name,
    };

    // Check if player went out by spending the 2 Jesters
    if (currentPlayer.hand.length === 0) {
      this.finishOrder.push(currentPlayer.id);
      currentPlayer.finishedRank = this.finishOrder.length;
      const newRole = getSeatRole(currentPlayer.finishedRank - 1, this.players.length);
      this.addLog(
        `🎉 ${currentPlayer.name} 님이 레볼루션과 함께 ${currentPlayer.finishedRank}등으로 완료했습니다! (다음 신분: ${newRole.emoji} ${newRole.name})`,
        'finish'
      );

      const activePlayers = this.players.filter((p) => p.hand.length > 0);
      if (activePlayers.length <= 1) {
        if (activePlayers.length === 1) {
          const lastPlayer = activePlayers[0];
          this.finishOrder.push(lastPlayer.id);
          lastPlayer.finishedRank = this.finishOrder.length;
        }
        this.finishRound();
        return { ok: true, roundEnded: true };
      }

      // Next active player leads the reversed table
      this.currentTurnIndex = this.findNextActiveIndex(this.currentTurnIndex);
    }

    // If currentPlayer still has cards, they keep the turn as the new leader!
    return { ok: true, roundEnded: false };
  }

  resolveRevolution(playerId, declare) {
    if (this.phase !== 'revolution') {
      return { ok: false, reason: '혁명 단계가 아닙니다.' };
    }
    if (playerId !== this.revolutionCandidateId) {
      return { ok: false, reason: '혁명 권한이 없습니다.' };
    }

    const seatIdx = this.getPlayerIndex(playerId);
    const player = this.players[seatIdx];
    const isGreater = seatIdx === this.players.length - 1;

    if (declare) {
      if (isGreater) {
        // Greater Revolution: Reverse entire seating order!
        this.players.reverse();
        this.revolutionInfo = {
          triggered: true,
          greater: true,
          byId: player.id,
          byName: player.name,
        };
        this.addLog(
          `🔥 대혁명 발발! ${player.name} 님이 신분을 완전히 뒤집었습니다! 세금이 면제됩니다!`,
          'revolution'
        );
      } else {
        this.revolutionInfo = {
          triggered: true,
          greater: false,
          byId: player.id,
          byName: player.name,
        };
        this.addLog(
          `⚔️ 혁명 발발! ${player.name} 님의 혁명으로 이번 라운드 세금이 면제됩니다!`,
          'revolution'
        );
      }
      this.lastAction = {
        type: isGreater ? 'greater_revolution' : 'revolution',
        playerId: player.id,
        playerName: player.name,
      };
      this.revolutionCandidateId = null;
      this.enterPlayingPhase();
      return { ok: true, declared: true, greater: isGreater };
    } else {
      this.revolutionInfo = { triggered: false };
      this.revolutionCandidateId = null;
      this.addLog(`${player.name} 님이 혁명을 포기했습니다. 세금 징수를 진행합니다.`, 'info');
      this.enterTaxationPhase();
      return { ok: true, declared: false };
    }
  }

  enterTaxationPhase() {
    const n = this.players.length;
    const maxPairs = Math.floor(n / 2);
    const activeTiers = Math.min(this.taxConfig.length, maxPairs);
    const pairs = [];

    for (let i = 0; i < activeTiers; i++) {
      const count = this.taxConfig[i];
      if (!count || count <= 0) continue;

      const dalmuti = this.players[i];
      const peon = this.players[n - 1 - i];
      if (!dalmuti || !peon || dalmuti.id === peon.id) continue;

      // Best cards for Peon: lowest rank numbers (1..12, Jesters 13 sorted last)
      const peonBest = sortHand(peon.hand, false).slice(0, count);
      const peonBestIds = new Set(peonBest.map((c) => c.id));

      // Transfer Peon's best cards into Dalmuti's hand IMMEDIATELY so Dalmuti chooses from full hand (including received cards!)
      peon.hand = peon.hand.filter((c) => !peonBestIds.has(c.id));
      dalmuti.hand = sortHand([...dalmuti.hand, ...peonBest], false);

      pairs.push({
        tier: i + 1, // 1 = 1st<->last, 2 = 2nd<->2nd-last, 3 = 3rd<->3rd-last
        dalmutiRank: i + 1,
        peonRank: n - i,
        dalmutiId: dalmuti.id,
        dalmutiName: dalmuti.name,
        peonId: peon.id,
        peonName: peon.name,
        count,
        peonCards: peonBest,
        dalmutiCards: null,
        done: false,
      });
    }

    if (pairs.length === 0) {
      this.addLog('💰 공물 설정이 없어 바로 라운드를 시작합니다.', 'tax');
      this.enterPlayingPhase();
      return;
    }

    this.phase = 'taxation';
    this.taxState = { pairs };
    this.addLog('💰 공물(세금) 교환 단계입니다. 상위 순위 플레이어가 돌려줄 카드를 선택합니다.', 'tax');
  }

  submitTaxReturn(dalmutiId, cardIds) {
    if (this.phase !== 'taxation' || !this.taxState) {
      return { ok: false, reason: '세금 징수 단계가 아닙니다.' };
    }

    const pair = this.taxState.pairs.find((p) => p.dalmutiId === dalmutiId);
    if (!pair) {
      return { ok: false, reason: '세금을 교환할 대상이 아닙니다.' };
    }
    if (pair.done) {
      return { ok: false, reason: '이미 세금 교환을 완료했습니다.' };
    }
    if (!Array.isArray(cardIds) || cardIds.length !== pair.count) {
      return { ok: false, reason: `정확히 ${pair.count}장의 카드를 선택해야 합니다.` };
    }

    const uniqueIds = new Set(cardIds);
    if (uniqueIds.size !== pair.count) {
      return { ok: false, reason: '중복된 카드는 선택할 수 없습니다.' };
    }

    const dalmuti = this.getPlayer(dalmutiId);
    const peon = this.getPlayer(pair.peonId);
    const handMap = new Map(dalmuti.hand.map((c) => [c.id, c]));
    const selected = [];
    for (const id of cardIds) {
      const card = handMap.get(id);
      if (!card) return { ok: false, reason: '손패에 없는 카드입니다.' };
      selected.push(card);
    }

    // Transfer Dalmuti's chosen return cards to Peon immediately
    const returnIdSet = new Set(cardIds);
    dalmuti.hand = sortHand(dalmuti.hand.filter((c) => !returnIdSet.has(c.id)), false);
    peon.hand = sortHand([...peon.hand, ...selected], false);

    pair.dalmutiCards = sortHand(selected, false);
    pair.done = true;

    // Check if all tax pairs are done
    if (this.taxState.pairs.every((p) => p.done)) {
      this.executeTaxSwap();
    }

    return { ok: true, allDone: this.phase === 'playing' };
  }

  executeTaxSwap() {
    const summaries = this.taxState.pairs.map((pair) => {
      this.addLog(
        `💰 ${pair.peonName} ↔ ${pair.dalmutiName} 공물 교환 완료 (${pair.count}장)`,
        'tax'
      );
      return {
        tier: pair.tier,
        dalmutiId: pair.dalmutiId,
        dalmutiName: pair.dalmutiName,
        peonId: pair.peonId,
        peonName: pair.peonName,
        count: pair.count,
        peonCards: pair.peonCards,
        dalmutiCards: pair.dalmutiCards,
      };
    });

    this.lastTaxSummary = summaries;
    this.taxState = null;
    this.lastAction = { type: 'tax_complete' };
    this.enterPlayingPhase();
  }

  enterPlayingPhase() {
    this.phase = 'playing';
    this.table = null;
    this.lastPlayPlayerId = null;
    this.lastPlaySeatIndex = -1;
    this.passedSinceLastPlay = new Set();
    this.currentTurnIndex = 0; // Great Dalmuti always leads first!
    this.addLog(
      `👑 ${this.players[0].name} (위대한 달무티) 님의 선공으로 라운드를 시작합니다.`,
      'turn'
    );
  }

  getActivePlayerCount() {
    return this.players.filter((p) => p.hand.length > 0).length;
  }

  findNextActiveIndex(fromIndex) {
    const n = this.players.length;
    for (let offset = 1; offset <= n; offset++) {
      const idx = (fromIndex + offset) % n;
      if (this.players[idx].hand.length > 0) {
        return idx;
      }
    }
    return -1;
  }

  findNextEligibleInTrickIndex(fromIndex) {
    const n = this.players.length;
    for (let offset = 1; offset <= n; offset++) {
      const idx = (fromIndex + offset) % n;
      const p = this.players[idx];
      if (p.hand.length > 0 && !this.passedSinceLastPlay.has(p.id)) {
        return idx;
      }
    }
    return -1;
  }

  findLowestRankActiveIndex() {
    for (let i = this.players.length - 1; i >= 0; i--) {
      if (this.players[i].hand.length > 0) {
        return i;
      }
    }
    return -1;
  }

  resolveTrickEnd() {
    const winner = this.getPlayer(this.lastPlayPlayerId);
    let nextLeaderIdx;
    let haloTriggered = false;

    if (winner && winner.hand.length > 0) {
      nextLeaderIdx = this.getPlayerIndex(winner.id);
      this.addLog(`✨ ${winner.name} 님이 트릭을 가져갑니다! 새로운 선공을 시작합니다.`, 'trick');
    } else if (
      this.haloRule &&
      this.round >= 2 &&
      winner &&
      this.lastPlaySeatIndex === 0 &&
      this.finishOrder[0] === winner.id
    ) {
      // ✨ 후광: 2라운드부터 1등(대달무티)이 가장 먼저 완료하면 꼴등(대농노)에게 선공!
      nextLeaderIdx = this.findLowestRankActiveIndex();
      haloTriggered = true;
      const nextLeader = this.players[nextLeaderIdx];
      this.addLog(
        `🌟 후광 발동! 1등 ${winner.name} 님이 먼저 완료하여 꼴등 ${nextLeader.name} 님에게 선공이 넘어갑니다!`,
        'finish'
      );
    } else {
      nextLeaderIdx = this.findNextActiveIndex(this.lastPlaySeatIndex);
      const nextLeader = this.players[nextLeaderIdx];
      this.addLog(
        `✨ 모두 패스! ${nextLeader.name} 님이 새로운 선공을 이어받습니다.`,
        'trick'
      );
    }

    this.table = null;
    this.lastPlayPlayerId = null;
    this.lastPlaySeatIndex = -1;
    this.passedSinceLastPlay = new Set();
    this.currentTurnIndex = nextLeaderIdx;
    this.lastAction = haloTriggered
      ? {
          type: 'halo',
          byName: winner.name,
          winnerId: this.players[nextLeaderIdx].id,
          winnerName: this.players[nextLeaderIdx].name,
        }
      : {
          type: 'trick_win',
          winnerId: this.players[nextLeaderIdx].id,
          winnerName: this.players[nextLeaderIdx].name,
        };
  }

  playCards(playerId, cardIds) {
    if (this.phase !== 'playing') {
      return { ok: false, reason: '지금은 카드를 낼 수 있는 단계가 아닙니다.' };
    }

    const currentPlayer = this.players[this.currentTurnIndex];
    if (!currentPlayer || currentPlayer.id !== playerId) {
      return { ok: false, reason: '당신의 차례가 아닙니다.' };
    }

    const validation = validatePlay(currentPlayer.hand, cardIds, this.table, this.isReversed);
    if (!validation.valid) {
      return { ok: false, reason: validation.reason };
    }

    // Remove played cards from hand
    const playedIdSet = new Set(cardIds);
    currentPlayer.hand = currentPlayer.hand.filter((c) => !playedIdSet.has(c.id));

    // Update table (NOTE: do NOT clear passedSinceLastPlay — passed players stay out until next lead!)
    this.table = {
      playRank: validation.playRank,
      count: validation.count,
      cards: validation.cards,
      playedById: currentPlayer.id,
      playedByName: currentPlayer.name,
    };
    this.lastPlayPlayerId = currentPlayer.id;
    this.lastPlaySeatIndex = this.currentTurnIndex;

    const rankInfo = CARD_INFO[validation.playRank];
    const jesterNote = validation.jesterCount > 0 && validation.playRank !== 13
      ? ` (광대 ${validation.jesterCount}장 포함)`
      : '';
    this.addLog(
      `🃏 ${currentPlayer.name}: [${validation.playRank} ${rankInfo.name}] × ${validation.count}장${jesterNote}`,
      'play'
    );

    this.lastAction = {
      type: 'play',
      playerId: currentPlayer.id,
      playerName: currentPlayer.name,
      playRank: validation.playRank,
      count: validation.count,
      cards: validation.cards,
    };

    // Did this player go out (empty hand)?
    let finishedNow = false;
    if (currentPlayer.hand.length === 0) {
      finishedNow = true;
      this.finishOrder.push(currentPlayer.id);
      currentPlayer.finishedRank = this.finishOrder.length;
      const newRole = getSeatRole(currentPlayer.finishedRank - 1, this.players.length);
      this.addLog(
        `🎉 ${currentPlayer.name} 님이 ${currentPlayer.finishedRank}등으로 완료했습니다! (다음 신분: ${newRole.emoji} ${newRole.name})`,
        'finish'
      );
      this.lastAction.finishedRank = currentPlayer.finishedRank;
    }

    // Check if round is over (only 1 active player left)
    const activePlayers = this.players.filter((p) => p.hand.length > 0);
    if (activePlayers.length <= 1) {
      if (activePlayers.length === 1) {
        const lastPlayer = activePlayers[0];
        this.finishOrder.push(lastPlayer.id);
        lastPlayer.finishedRank = this.finishOrder.length;
      }
      this.finishRound();
      return { ok: true, roundEnded: true, finishedNow };
    }

    // Check if any other active non-passed player remains in this trick
    const eligibleOthers = this.players.filter(
      (p) => p.hand.length > 0 && p.id !== this.lastPlayPlayerId && !this.passedSinceLastPlay.has(p.id)
    );
    if (eligibleOthers.length === 0) {
      this.resolveTrickEnd();
      return { ok: true, roundEnded: false, finishedNow, trickCleared: true };
    }

    this.currentTurnIndex = this.findNextEligibleInTrickIndex(this.currentTurnIndex);

    return { ok: true, roundEnded: false, finishedNow };
  }

  passTurn(playerId) {
    if (this.phase !== 'playing') {
      return { ok: false, reason: '지금은 패스할 수 있는 단계가 아닙니다.' };
    }

    const currentPlayer = this.players[this.currentTurnIndex];
    if (!currentPlayer || currentPlayer.id !== playerId) {
      return { ok: false, reason: '당신의 차례가 아닙니다.' };
    }

    if (!this.table) {
      return { ok: false, reason: '선공 차례에는 패스할 수 없습니다. 카드를 내주세요.' };
    }

    this.passedSinceLastPlay.add(currentPlayer.id);
    this.addLog(`⏭️ ${currentPlayer.name} 패스`, 'pass');
    this.lastAction = {
      type: 'pass',
      playerId: currentPlayer.id,
      playerName: currentPlayer.name,
    };

    // Check if all other active players have passed in this trick
    const eligibleOthers = this.players.filter(
      (p) => p.hand.length > 0 && p.id !== this.lastPlayPlayerId && !this.passedSinceLastPlay.has(p.id)
    );

    if (eligibleOthers.length === 0) {
      this.resolveTrickEnd();
      return { ok: true, trickCleared: true };
    }

    // Advance to next active player who has NOT passed in this trick
    this.currentTurnIndex = this.findNextEligibleInTrickIndex(this.currentTurnIndex);
    return { ok: true, trickCleared: false };
  }

  finishRound() {
    this.phase = 'round_end';
    this.hasRankings = true;
    const n = this.players.length;
    const roundResults = this.finishOrder.map((id, rankIdx) => {
      const p = this.getPlayer(id);
      const oldIdx = this.getPlayerIndex(id);
      const oldRole = getSeatRole(oldIdx, n);
      const newRole = getSeatRole(rankIdx, n);
      const pointsGained = n - 1 - rankIdx; // Dalmuti gets N-1 points, Greater Peon gets 0
      p.score += pointsGained;
      return {
        playerId: p.id,
        name: p.name,
        isBot: p.isBot,
        rank: rankIdx + 1,
        oldRole,
        newRole,
        rankDelta: oldIdx - rankIdx, // positive = promoted, negative = demoted
        pointsGained,
        totalScore: p.score,
      };
    });

    this.roundHistory.push({
      round: this.round,
      results: roundResults,
    });

    this.addLog(`🏁 제 ${this.round} 라운드 종료! 1등: ${roundResults[0].name}`, 'round');
    this.lastAction = { type: 'round_end', winnerName: roundResults[0].name };
  }

  /**
   * Build a player-specific view of the game state (hiding other players' cards).
   */
  getStateForPlayer(viewerId) {
    const n = this.players.length;
    const viewer = this.getPlayer(viewerId);

    const playersView = this.players.map((p, idx) => ({
      id: p.id,
      name: p.name,
      isBot: p.isBot,
      connected: p.connected,
      seatIndex: idx,
      role: this.phase === 'lobby' && !this.hasRankings ? null : getSeatRole(idx, n),
      cardCount: p.hand.length,
      score: p.score,
      finishedRank: p.finishedRank,
      isHost: p.id === this.hostId,
      isCurrentTurn: this.phase === 'playing' && idx === this.currentTurnIndex,
      hasPassed: this.passedSinceLastPlay.has(p.id),
    }));

    // Taxation view for the viewer
    let taxView = null;
    if (this.phase === 'taxation' && this.taxState) {
      taxView = {
        pairs: this.taxState.pairs.map((pair) => ({
          tier: pair.tier,
          dalmutiRank: pair.dalmutiRank,
          peonRank: pair.peonRank,
          dalmutiId: pair.dalmutiId,
          dalmutiName: pair.dalmutiName,
          peonId: pair.peonId,
          peonName: pair.peonName,
          count: pair.count,
          done: pair.done,
          // Only show exact peon cards to the Dalmuti receiving them or the Peon giving them
          peonCards:
            viewerId === pair.dalmutiId || viewerId === pair.peonId ? pair.peonCards : null,
          dalmutiCards:
            viewerId === pair.dalmutiId ? pair.dalmutiCards : null,
        })),
      };
    }

    // Private tax summary (only reveal exact exchanged cards to participants)
    let taxSummaryView = null;
    if (this.lastTaxSummary) {
      taxSummaryView = this.lastTaxSummary.map((s) => ({
        tier: s.tier,
        dalmutiId: s.dalmutiId,
        dalmutiName: s.dalmutiName,
        peonId: s.peonId,
        peonName: s.peonName,
        count: s.count,
        peonCards: viewerId === s.dalmutiId || viewerId === s.peonId ? s.peonCards : null,
        dalmutiCards: viewerId === s.dalmutiId || viewerId === s.peonId ? s.dalmutiCards : null,
      }));
    }

    // Revolution view
    let revolutionView = null;
    if (this.phase === 'revolution' && this.revolutionCandidateId) {
      const candIdx = this.getPlayerIndex(this.revolutionCandidateId);
      const cand = this.players[candIdx];
      revolutionView = {
        candidateId: cand.id,
        candidateName: cand.name,
        isGreater: candIdx === n - 1,
        isMe: viewerId === cand.id,
      };
    }

    const isSpectator = Boolean(!viewer && this.getSpectator(viewerId));
    const spectatorsView = this.spectators.map((s) => ({
      id: s.id,
      name: s.name,
      isHost: s.id === this.hostId,
    }));

    return {
      roomCode: this.roomCode,
      hostId: this.hostId,
      ruleMode: this.ruleMode,
      haloRule: this.haloRule,
      taxConfig: this.taxConfig,
      hasRankings: this.hasRankings,
      isReversed: this.isReversed,
      phase: this.phase,
      round: this.round,
      players: playersView,
      spectators: spectatorsView,
      isSpectator,
      myId: viewerId,
      myHand: viewer ? sortHand(viewer.hand, this.isReversed) : [],
      canDeclareHouseRevolution:
        this.ruleMode === 'house' &&
        this.phase === 'playing' &&
        !this.isReversed &&
        this.players[this.currentTurnIndex]?.id === viewerId &&
        Boolean(viewer && viewer.hand.filter((c) => c.rank === 13).length >= 2),
      table: this.table,
      currentTurnPlayerId:
        this.phase === 'playing' && this.players[this.currentTurnIndex]
          ? this.players[this.currentTurnIndex].id
          : null,
      revolution: revolutionView,
      revolutionInfo: this.revolutionInfo,
      tax: taxView,
      lastTaxSummary: taxSummaryView,
      latestRoundResults:
        this.roundHistory.length > 0
          ? this.roundHistory[this.roundHistory.length - 1].results
          : null,
      logs: this.logs.slice(-30),
      lastAction: this.lastAction,
    };
  }
}

module.exports = {
  DalmutiGame,
  createDeck,
  shuffle,
  sortHand,
  validatePlay,
};
