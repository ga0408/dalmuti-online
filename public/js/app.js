(() => {
  const socket = io();

  // App state
  let currentState = null;
  let currentRoomName = '';
  let selectedCardIds = new Set();
  let lastRenderedActionKey = null;
  let wasMyTurn = false;
  let turnBannerTimer = null;
  const BASE_TITLE = '달무티 온라인 | The Great Dalmuti';

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(msg, isError = false) {
    const container = $('toast-container');
    const el = document.createElement('div');
    el.className = `toast${isError ? ' error' : ''}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s';
      setTimeout(() => el.remove(), 260);
    }, 2600);
  }

  function switchView(viewName) {
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    $(`view-${viewName}`).classList.add('active');
  }

  // ==================== INIT & URL PARAMS ====================
  const savedNick = localStorage.getItem('dalmuti_nick');
  if (savedNick) {
    $('input-nickname').value = savedNick;
  }

  const params = new URLSearchParams(window.location.search);
  const invitedRoom = params.get('room');
  if (invitedRoom) {
    $('input-room-code').value = invitedRoom.toUpperCase();
    showToast(`방 코드 ${invitedRoom.toUpperCase()} 초대 링크로 접속했습니다. 닉네임을 입력 후 입장하세요!`);
  }

  function getNickname() {
    const nick = $('input-nickname').value.trim();
    if (!nick) {
      showToast('닉네임을 먼저 입력해주세요.', true);
      $('input-nickname').focus();
      return null;
    }
    localStorage.setItem('dalmuti_nick', nick);
    return nick;
  }

  // ==================== HOME EVENTS ====================
  $('btn-create-room').addEventListener('click', () => {
    const nickname = getNickname();
    if (!nickname) return;
    const roomName = $('input-room-name').value.trim();
    const isPublic = $('check-public').checked;
    const ruleMode = $('select-rule-mode').value;

    socket.emit('create_room', { nickname, roomName, isPublic, ruleMode }, (res) => {
      if (!res.ok) {
        showToast(res.reason || '방 생성에 실패했습니다.', true);
        return;
      }
      currentRoomName = res.roomName;
      clearChatBoxes();
      updateUrlRoom(res.roomCode);
      showToast(`방이 생성되었습니다! (코드: ${res.roomCode})`);
    });
  });

  $('btn-join-room').addEventListener('click', () => {
    const nickname = getNickname();
    if (!nickname) return;
    const roomCode = $('input-room-code').value.trim().toUpperCase();
    if (!roomCode) {
      showToast('방 코드를 입력해주세요.', true);
      $('input-room-code').focus();
      return;
    }
    joinRoomByCode(roomCode, nickname, false);
  });

  $('btn-spectate-room').addEventListener('click', () => {
    const nickname = getNickname();
    if (!nickname) return;
    const roomCode = $('input-room-code').value.trim().toUpperCase();
    if (!roomCode) {
      showToast('관전할 방 코드를 입력해주세요.', true);
      $('input-room-code').focus();
      return;
    }
    joinRoomByCode(roomCode, nickname, true);
  });

  function joinRoomByCode(roomCode, nickname, asSpectator = false) {
    socket.emit('join_room', { roomCode, nickname, asSpectator }, (res) => {
      if (!res.ok) {
        showToast(res.reason || '방 입장에 실패했습니다.', true);
        return;
      }
      currentRoomName = res.roomName;
      clearChatBoxes();
      updateUrlRoom(res.roomCode);
      if (res.isSpectator) {
        showToast('👁️ 관전자로 입장했습니다!');
      }
    });
  }

  function updateUrlRoom(code) {
    const url = new URL(window.location.href);
    if (code) url.searchParams.set('room', code);
    else url.searchParams.delete('room');
    window.history.replaceState({}, '', url.toString());
  }

  $('btn-refresh-rooms').addEventListener('click', () => {
    socket.emit('list_rooms');
  });

  socket.on('rooms_list', (rooms) => {
    const listEl = $('public-rooms-list');
    if (!rooms || rooms.length === 0) {
      listEl.innerHTML = '<div class="empty-state">현재 열려있는 공개 방이 없습니다. 새 방을 만들어보세요!</div>';
      return;
    }

    listEl.innerHTML = '';
    rooms.forEach((r) => {
      const row = document.createElement('div');
      row.className = 'room-row';
      const inGame = r.phase !== 'lobby';
      const canJoinPlay = !inGame && r.playerCount < 8;
      const ruleText = r.ruleMode === 'classic' ? '📜 정통 룰' : '🔥 우리룰';
      const specText = r.spectatorCount > 0 ? ` · 👁️ ${r.spectatorCount}` : '';
      row.innerHTML = `
        <div class="room-row-info">
          <strong>${escapeHtml(r.roomName)}</strong>
          <div class="room-row-meta">${ruleText} · 코드: ${escapeHtml(r.roomCode)} · 방장: ${escapeHtml(r.hostName)} · 인원: ${r.playerCount}/${r.maxPlayers}${specText} · ${inGame ? '게임 중' : '대기 중'}</div>
        </div>
        <div class="room-row-actions">
          ${canJoinPlay ? '<button class="btn btn-primary btn-sm btn-join-public">입장</button>' : ''}
          <button class="btn btn-secondary btn-sm btn-spec-public">👁️ 관전</button>
        </div>
      `;
      const joinBtn = row.querySelector('.btn-join-public');
      if (joinBtn) {
        joinBtn.addEventListener('click', () => {
          const nickname = getNickname();
          if (!nickname) return;
          joinRoomByCode(r.roomCode, nickname, false);
        });
      }
      row.querySelector('.btn-spec-public').addEventListener('click', () => {
        const nickname = getNickname();
        if (!nickname) return;
        joinRoomByCode(r.roomCode, nickname, true);
      });
      listEl.appendChild(row);
    });
  });

  // ==================== LOBBY EVENTS ====================
  $('btn-copy-code').addEventListener('click', () => {
    if (!currentState) return;
    navigator.clipboard?.writeText(currentState.roomCode).then(() => {
      showToast(`방 코드 ${currentState.roomCode} 복사됨!`);
    });
  });

  $('btn-copy-link').addEventListener('click', () => {
    if (!currentState) return;
    const inviteUrl = `${window.location.origin}/?room=${currentState.roomCode}`;
    navigator.clipboard?.writeText(inviteUrl).then(() => {
      showToast('초대 링크가 복사되었습니다! 친구에게 공유하세요.');
    });
  });

  function leaveRoom() {
    socket.emit('leave_room');
    currentState = null;
    selectedCardIds.clear();
    updateUrlRoom(null);
    switchView('home');
    socket.emit('list_rooms');
  }

  $('btn-lobby-leave').addEventListener('click', leaveRoom);
  $('btn-game-leave').addEventListener('click', () => {
    if (currentState && currentState.isSpectator) {
      leaveRoom();
      return;
    }
    if (confirm('게임에서 나가시겠습니까? (진행 중 나가면 AI가 대리 진행합니다)')) {
      leaveRoom();
    }
  });

  $('btn-toggle-spectator').addEventListener('click', () => {
    if (!currentState) return;
    const to = currentState.isSpectator ? 'player' : 'spectator';
    socket.emit('switch_seat_role', { to }, (res) => {
      if (res && !res.ok) showToast(res.reason, true);
    });
  });

  $('lobby-rule-select').addEventListener('change', (e) => {
    socket.emit('set_rule_mode', { ruleMode: e.target.value }, (res) => {
      if (res && !res.ok) showToast(res.reason, true);
    });
  });

  $('check-halo-rule').addEventListener('change', (e) => {
    socket.emit('set_halo_rule', { enabled: e.target.checked }, (res) => {
      if (res && !res.ok) showToast(res.reason, true);
    });
  });

  function emitTaxConfigFromUI() {
    const tierCount = Number($('tax-tier-count').value) || 0;
    const taxConfig = [];
    for (let i = 0; i < tierCount; i++) {
      taxConfig.push(Number($(`tax-count-${i}`).value) || 1);
    }
    socket.emit('set_tax_config', { taxConfig }, (res) => {
      if (res && !res.ok) showToast(res.reason, true);
    });
  }

  $('tax-tier-count').addEventListener('change', () => {
    // When increasing tier count, give sensible defaults (1st:2, 2nd:1, 3rd:1)
    emitTaxConfigFromUI();
  });
  [0, 1, 2].forEach((idx) => {
    $(`tax-count-${idx}`).addEventListener('change', emitTaxConfigFromUI);
  });

  $('btn-reset-rankings').addEventListener('click', () => {
    if (confirm('이전 라운드 순위와 점수를 초기화하고 첫 판(공물 없음)부터 다시 시작할까요?')) {
      socket.emit('reset_rankings', {}, (res) => {
        if (res && !res.ok) showToast(res.reason, true);
      });
    }
  });

  $('btn-add-bot').addEventListener('click', () => {
    socket.emit('add_bot', {}, (res) => {
      if (res && !res.ok) showToast(res.reason, true);
    });
  });

  $('btn-start-game').addEventListener('click', () => {
    socket.emit('start_game', {}, (res) => {
      if (res && !res.ok) showToast(res.reason, true);
    });
  });

  // ==================== GAME ACTION EVENTS ====================
  $('btn-house-revolution').addEventListener('click', () => {
    if (!currentState || !currentState.canDeclareHouseRevolution) return;
    socket.emit('declare_in_game_revolution', {}, (res) => {
      if (res && !res.ok) {
        showToast(res.reason, true);
      } else {
        selectedCardIds.clear();
      }
    });
  });

  $('btn-clear-selection').addEventListener('click', () => {
    selectedCardIds.clear();
    renderHandAndControls();
  });

  $('btn-play').addEventListener('click', () => {
    if (!currentState || selectedCardIds.size === 0) return;
    const ids = Array.from(selectedCardIds);

    // During taxation, the main gold button also submits the tax return!
    const pendingTax = getMyPendingTaxPair(currentState);
    if (pendingTax) {
      submitTaxCards(ids);
      return;
    }

    socket.emit('play_cards', { cardIds: ids }, (res) => {
      if (res && !res.ok) {
        showToast(res.reason, true);
      } else {
        selectedCardIds.clear();
      }
    });
  });

  $('btn-pass').addEventListener('click', () => {
    socket.emit('pass_turn', {}, (res) => {
      if (res && !res.ok) showToast(res.reason, true);
      else selectedCardIds.clear();
    });
  });

  $('btn-rev-declare').addEventListener('click', () => {
    socket.emit('declare_revolution', { declare: true }, (res) => {
      if (res && !res.ok) showToast(res.reason, true);
    });
  });

  $('btn-rev-skip').addEventListener('click', () => {
    socket.emit('declare_revolution', { declare: false }, (res) => {
      if (res && !res.ok) showToast(res.reason, true);
    });
  });

  function submitTaxCards(ids) {
    socket.emit('submit_tax', { cardIds: ids }, (res) => {
      if (res && !res.ok) {
        showToast(res.reason, true);
      } else {
        selectedCardIds.clear();
        showToast('💰 공물 교환 카드를 제출했습니다!');
      }
    });
  }

  $('btn-tax-submit').addEventListener('click', () => {
    submitTaxCards(Array.from(selectedCardIds));
  });

  $('btn-next-round').addEventListener('click', () => {
    selectedCardIds.clear();
    socket.emit('next_round', {}, (res) => {
      if (res && !res.ok) showToast(res.reason, true);
    });
  });

  $('btn-back-lobby').addEventListener('click', () => {
    selectedCardIds.clear();
    socket.emit('return_to_lobby', {});
  });

  // ==================== UI CONTROLS (SOUND, RULES, SIDEBAR, REACTIONS) ====================
  $('btn-toggle-sound').addEventListener('click', () => {
    const on = SoundFX.toggle();
    $('btn-toggle-sound').innerHTML = on
      ? '🔊<span class="hide-mobile"> 효과음</span>'
      : '🔇<span class="hide-mobile"> 음소거</span>';
  });

  function openRules() {
    $('modal-rules').classList.remove('hidden');
  }
  function closeRules() {
    $('modal-rules').classList.add('hidden');
  }
  $('btn-home-rules').addEventListener('click', openRules);
  $('btn-game-rules').addEventListener('click', openRules);
  $('btn-close-rules').addEventListener('click', closeRules);
  document.querySelector('#modal-rules .modal-backdrop').addEventListener('click', closeRules);

  function isSidebarOpen() {
    const sidebar = $('game-sidebar');
    if (window.innerWidth <= 860) {
      return sidebar.classList.contains('mobile-open');
    }
    return !sidebar.classList.contains('collapsed');
  }

  function setSidebarOpen(open) {
    const sidebar = $('game-sidebar');
    const backdrop = $('sidebar-backdrop');
    const isMobile = window.innerWidth <= 860;
    if (isMobile) {
      sidebar.classList.toggle('mobile-open', open);
      sidebar.classList.toggle('collapsed', !open);
      backdrop.classList.toggle('hidden', !open);
    } else {
      sidebar.classList.toggle('collapsed', !open);
      sidebar.classList.remove('mobile-open');
      backdrop.classList.add('hidden');
    }
    if (open) {
      $('chat-unread-dot').classList.add('hidden');
    }
  }

  // Collapse sidebar by default on mobile so the game table is never blocked
  if (window.innerWidth <= 860) {
    setSidebarOpen(false);
  }

  $('btn-toggle-sidebar').addEventListener('click', () => {
    setSidebarOpen(!isSidebarOpen());
  });

  $('btn-close-sidebar').addEventListener('click', () => setSidebarOpen(false));
  $('sidebar-backdrop').addEventListener('click', () => setSidebarOpen(false));

  document.querySelectorAll('.sidebar-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.sidebar-tab').forEach((t) => t.classList.remove('active'));
      document.querySelectorAll('.sidebar-pane').forEach((p) => p.classList.remove('active'));
      tab.classList.add('active');
      $(`tab-${tab.dataset.tab}`).classList.add('active');
    });
  });

  document.querySelectorAll('.react-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      socket.emit('quick_reaction', {
        emoji: btn.dataset.emoji,
        label: btn.dataset.label,
      });
    });
  });

  socket.on('quick_reaction', ({ name, emoji, label }) => {
    const layer = $('reactions-layer');
    if (!layer) return;
    const el = document.createElement('div');
    el.className = 'floating-reaction';
    el.style.left = `${30 + Math.random() * 40}%`;
    el.textContent = `${emoji} ${name}: ${label}`;
    layer.appendChild(el);
    setTimeout(() => el.remove(), 2300);
  });

  // ==================== CHAT ====================
  function clearChatBoxes() {
    $('lobby-chat-messages').innerHTML = '';
    $('game-chat-messages').innerHTML = '';
  }

  function appendChatMsg(msg) {
    const isMine = currentState && msg.playerId === currentState.myId;
    const html = `<div class="chat-msg${isMine ? ' mine' : ''}"><span class="chat-author">${escapeHtml(msg.name)}</span><span>${escapeHtml(msg.text)}</span></div>`;
    [$('lobby-chat-messages'), $('game-chat-messages')].forEach((box) => {
      if (!box) return;
      box.insertAdjacentHTML('beforeend', html);
      box.scrollTop = box.scrollHeight;
    });
  }

  socket.on('chat_history', (history) => {
    clearChatBoxes();
    (history || []).forEach(appendChatMsg);
  });

  socket.on('chat_message', (msg) => {
    appendChatMsg(msg);
    if (!isSidebarOpen() && currentState && msg.playerId !== currentState.myId) {
      $('chat-unread-dot').classList.remove('hidden');
    }
  });

  function bindChatForm(formId, inputId) {
    $(formId).addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $(inputId);
      const text = input.value.trim();
      if (!text) return;
      socket.emit('chat_message', { text });
      input.value = '';
    });
  }
  bindChatForm('lobby-chat-form', 'lobby-chat-input');
  bindChatForm('game-chat-form', 'game-chat-input');

  // ==================== STATE UPDATES & RENDERING ====================
  socket.on('game_state', (state) => {
    const prevPhase = currentState ? currentState.phase : null;
    currentState = state;

    // Clean out any selected card IDs no longer in hand
    const myHandIds = new Set(state.myHand.map((c) => c.id));
    for (const id of Array.from(selectedCardIds)) {
      if (!myHandIds.has(id)) selectedCardIds.delete(id);
    }

    // Trigger sound effects based on lastAction
    handleActionSounds(state, prevPhase);

    if (state.phase === 'lobby') {
      switchView('lobby');
      renderLobby(state);
    } else {
      if (prevPhase === 'lobby' && window.innerWidth <= 860) {
        setSidebarOpen(false);
      }
      switchView('game');
      renderGame(state);
    }
  });

  function handleActionSounds(state, prevPhase) {
    const action = state.lastAction;
    const actionKey = action ? JSON.stringify(action) + state.logs.length : null;
    if (action && actionKey !== lastRenderedActionKey) {
      lastRenderedActionKey = actionKey;
      if (action.type === 'play') SoundFX.cardPlay(action.count);
      else if (action.type === 'pass') SoundFX.pass();
      else if (action.type === 'trick_win') SoundFX.trickWin();
      else if (action.type === 'halo') {
        SoundFX.trickWin();
        showToast(`🌟 후광 발동! 1등 ${action.byName} 님이 먼저 완료하여 꼴등 ${action.winnerName} 님이 선공을 받습니다!`);
      } else if (action.type === 'house_revolution') {
        SoundFX.revolution();
        showToast(`🔥 레볼루션 발동! ${action.playerName} 님이 순위를 역전시켰습니다! (이제 12가 최강!)`);
      } else if (action.type === 'revolution' || action.type === 'greater_revolution') {
        SoundFX.revolution();
        showToast(
          action.type === 'greater_revolution'
            ? `🔥 대혁명 발발! ${action.playerName} 님이 신분을 뒤집었습니다!`
            : `⚔️ 혁명 발발! ${action.playerName} 님으로 인해 세금이 면제됩니다!`
        );
      } else if (action.type === 'tax_complete') {
        SoundFX.tax();
        showToast('💰 세금 교환이 완료되었습니다!');
      } else if (action.type === 'round_end') {
        SoundFX.roundEnd();
      }
    }

    const isMyTurnNow = state.phase === 'playing' && state.currentTurnPlayerId === state.myId;
    if (isMyTurnNow && !wasMyTurn) {
      SoundFX.yourTurn();
      triggerYourTurnEffect(state);
    }
    if (!isMyTurnNow) {
      document.title = BASE_TITLE;
    }
    wasMyTurn = isMyTurnNow;

    if (prevPhase !== 'taxation' && state.phase === 'taxation') {
      SoundFX.tax();
    }
  }

  function triggerYourTurnEffect(state) {
    document.title = '⚡ [내 차례!] 달무티 온라인';
    if (navigator.vibrate) {
      try {
        navigator.vibrate([80, 50, 120]);
      } catch (_e) {}
    }

    const banner = $('your-turn-banner');
    const sub = $('your-turn-sub');
    if (!banner) return;

    if (state.canDeclareHouseRevolution) {
      sub.textContent = '🃏 조커 2장 보유! 레볼루션 선언 가능!';
    } else if (!state.table) {
      sub.textContent = state.isReversed
        ? '🔄 역전 선공! 12가 최강입니다!'
        : '👑 선공 차례! 원하는 계급을 내세요!';
    } else {
      sub.textContent = state.isReversed
        ? `🔄 역전! ${state.table.playRank}보다 높은 숫자 ${state.table.count}장!`
        : `${state.table.playRank}보다 낮은 숫자 ${state.table.count}장 내기!`;
    }

    // Restart CSS animation cleanly
    banner.classList.remove('hidden');
    const inner = banner.querySelector('.your-turn-inner');
    if (inner) {
      inner.style.animation = 'none';
      // Force reflow
      void inner.offsetWidth;
      inner.style.animation = '';
    }

    if (turnBannerTimer) clearTimeout(turnBannerTimer);
    turnBannerTimer = setTimeout(() => {
      banner.classList.add('hidden');
    }, 1600);
  }

  function getRankEmoji(rankIdx, total) {
    if (rankIdx === 0) return '👑';
    if (rankIdx === 1) return '⚜️';
    if (rankIdx === total - 1) return '⛓️';
    if (rankIdx === total - 2 && total >= 4) return '🪓';
    return '🏅';
  }

  function renderTributePreview(state) {
    const taxConfig = state.taxConfig || [2, 1];
    const isHost = state.hostId === state.myId;
    const hasRankings = Boolean(state.hasRankings);
    const n = state.players.length;
    const maxPairs = Math.floor(n / 2);

    // Status badge
    const statusBadge = $('lobby-round-status');
    if (hasRankings) {
      statusBadge.textContent = `제 ${state.round + 1} 라운드 예정 · 공물 적용`;
      statusBadge.className = 'badge badge-gold';
    } else {
      statusBadge.textContent = '첫 판 (1라운드는 공물 없음)';
      statusBadge.className = 'badge badge-dark';
    }

    // Host editor controls
    const editor = $('tax-host-editor');
    editor.classList.toggle('hidden', !isHost);
    if (isHost) {
      $('tax-tier-count').value = String(taxConfig.length);
      $('tax-counts-row').classList.toggle('hidden', taxConfig.length === 0);
      [0, 1, 2].forEach((idx) => {
        const wrap = $(`tax-count-wrap-${idx}`);
        const sel = $(`tax-count-${idx}`);
        const active = idx < taxConfig.length;
        wrap.classList.toggle('hidden', !active);
        if (active) sel.value = String(taxConfig[idx]);
      });
    }

    // Preview list (visible to everyone!)
    const previewEl = $('lobby-tribute-preview');
    previewEl.innerHTML = '';

    if (taxConfig.length === 0) {
      previewEl.innerHTML = '<div class="tribute-note">공물 없이 모든 라운드를 진행합니다.</div>';
      return;
    }

    const note = document.createElement('div');
    note.className = 'tribute-note';
    note.textContent = hasRankings
      ? `다음 판(제 ${state.round + 1} 라운드) 시작 시 아래 공물이 교환됩니다:`
      : '첫 판(1라운드)은 공물 없이 진행되며, 2라운드부터 아래 공물이 적용됩니다:';
    previewEl.appendChild(note);

    const tierLabels = ['👑 1등 ↔ ⛓️ 꼴등', '⚜️ 2등 ↔ 🪓 뒤에서 2등', '🏅 3등 ↔ 🪓 뒤에서 3등'];

    taxConfig.forEach((count, i) => {
      const row = document.createElement('div');
      const applicable = i < maxPairs;
      row.className = `tribute-row${applicable ? '' : ' inactive'}`;

      if (hasRankings && applicable) {
        const dalmuti = state.players[i];
        const peon = state.players[n - 1 - i];
        row.innerHTML = `
          <span><strong>${getRankEmoji(i, n)} ${i + 1}등 ${escapeHtml(dalmuti.name)}</strong> ← <strong>${getRankEmoji(n - 1 - i, n)} ${n - i}등 ${escapeHtml(peon.name)}</strong></span>
          <span class="tribute-count-pill">최고 카드 ${count}장</span>
        `;
      } else {
        const minPlayersNeeded = (i + 1) * 2;
        row.innerHTML = `
          <span><strong>${tierLabels[i] || `${i + 1}등 ↔ 뒤에서 ${i + 1}등`}</strong>${applicable ? '' : ` <span class="hint-inline">(${minPlayersNeeded}인 이상 적용)</span>`}</span>
          <span class="tribute-count-pill">${count}장 교환</span>
        `;
      }
      previewEl.appendChild(row);
    });
  }

  function renderLobby(state) {
    $('lobby-room-name').textContent = currentRoomName || `방 ${state.roomCode}`;
    $('lobby-room-code').textContent = state.roomCode;
    $('lobby-player-count').textContent = state.players.length;

    const isHouse = state.ruleMode !== 'classic';
    const ruleBadge = $('lobby-rule-badge');
    ruleBadge.textContent = isHouse ? '🔥 우리룰 (숫자 역전)' : '📜 정통 룰';
    ruleBadge.className = `badge ${isHouse ? 'badge-crimson' : 'badge-dark'}`;
    $('lobby-rule-select').value = state.ruleMode || 'house';

    const haloOn = Boolean(state.haloRule);
    $('lobby-halo-badge').classList.toggle('hidden', !haloOn);
    $('check-halo-rule').checked = haloOn;

    const isHost = state.hostId === state.myId;
    const grid = $('lobby-players-grid');
    grid.innerHTML = '';

    for (let i = 0; i < 8; i++) {
      const p = state.players[i];
      const seat = document.createElement('div');
      if (p) {
        seat.className = `lobby-seat${p.id === state.myId ? ' is-me' : ''}`;
        const rankHtml = state.hasRankings
          ? `<span class="seat-rank-badge">${getRankEmoji(i, state.players.length)} ${i + 1}등${p.role ? ` · ${p.role.shortName}` : ''}</span>`
          : '';
        const scoreText = state.hasRankings ? ` · ${p.score}점` : '';
        seat.innerHTML = `
          <div class="seat-left">
            <div class="seat-avatar">${p.isBot ? '🤖' : (p.isHost ? '👑' : '🧑')}</div>
            <div>
              <div>${rankHtml}<strong>${escapeHtml(p.name)}</strong></div>
              <div class="hint-inline">${p.isHost ? '방장' : (p.isBot ? 'AI 봇' : '플레이어')}${scoreText}</div>
            </div>
          </div>
          ${isHost && p.isBot ? `<button class="btn btn-ghost btn-xs remove-bot-btn">제거</button>` : ''}
        `;
        if (isHost && p.isBot) {
          seat.querySelector('.remove-bot-btn').addEventListener('click', () => {
            socket.emit('remove_bot', { botId: p.id });
          });
        }
      } else {
        seat.className = 'lobby-seat empty';
        seat.innerHTML = `
          <div class="seat-left">
            <div class="seat-avatar">＋</div>
            <div class="hint-inline">빈 자리 (${i + 1})</div>
          </div>
        `;
      }
      grid.appendChild(seat);
    }

    // Render spectators box
    const spectators = state.spectators || [];
    $('lobby-spectator-count').textContent = spectators.length;
    const specListEl = $('lobby-spectators-list');
    if (spectators.length === 0) {
      specListEl.innerHTML = '<span class="hint-inline">현재 관전자가 없습니다.</span>';
    } else {
      specListEl.innerHTML = spectators
        .map(
          (s) =>
            `<span class="spectator-chip${s.id === state.myId ? ' is-me' : ''}">👁️ ${escapeHtml(s.name)}${s.isHost ? ' 👑' : ''}</span>`
        )
        .join('');
    }
    const toggleSpecBtn = $('btn-toggle-spectator');
    toggleSpecBtn.textContent = state.isSpectator ? '🪑 플레이어로 참가' : '👁️ 관전석으로 이동';
    toggleSpecBtn.disabled = state.isSpectator && state.players.length >= 8;

    renderTributePreview(state);

    $('lobby-host-controls').classList.toggle('hidden', !isHost);
    $('lobby-guest-notice').classList.toggle('hidden', isHost);
    $('btn-reset-rankings').classList.toggle('hidden', !(isHost && state.hasRankings));
    $('btn-add-bot').disabled = state.players.length >= 8;
    $('btn-start-game').disabled = state.players.length < 3;
    $('btn-start-game').textContent = state.hasRankings
      ? `⚔️ 제 ${state.round + 1} 라운드 시작`
      : '⚔️ 게임 시작';
  }

  function renderGame(state) {
    // Top HUD
    $('hud-round').textContent = `제 ${state.round} 라운드`;
    $('hud-room-code').textContent = state.roomCode;
    const isHouse = state.ruleMode !== 'classic';
    $('hud-rule-badge').textContent = isHouse ? '🔥 우리룰' : '📜 정통 룰';
    $('hud-rule-badge').className = `badge ${isHouse ? 'badge-crimson' : 'badge-dark'}`;
    $('hud-reversed-badge').classList.toggle('hidden', !state.isReversed);
    const specBadge = $('hud-spectator-badge');
    const specCount = (state.spectators || []).length;
    if (state.isSpectator) {
      specBadge.textContent = `👁️ 관전 중 (${specCount}명)`;
      specBadge.classList.remove('hidden');
    } else if (specCount > 0) {
      specBadge.textContent = `👁️ 관전 ${specCount}명`;
      specBadge.classList.remove('hidden');
    } else {
      specBadge.classList.add('hidden');
    }
    document.querySelector('.game-stage').classList.toggle('reversed-mode', Boolean(state.isReversed));

    const phaseLabels = {
      revolution: '🔥 혁명 선언 단계',
      taxation: '💰 세금 징수 단계',
      playing: state.currentTurnPlayerId === state.myId
        ? '✨ 당신의 차례입니다!'
        : `🃏 ${state.players.find((p) => p.id === state.currentTurnPlayerId)?.name || ''} 님의 차례`,
      round_end: '🏆 라운드 종료',
    };
    $('hud-phase-banner').textContent = phaseLabels[state.phase] || '';

    // Turn glow & spotlight effects
    const isMyTurn = state.phase === 'playing' && state.currentTurnPlayerId === state.myId;
    $('turn-edge-glow').classList.toggle('hidden', !isMyTurn);
    document.querySelector('.player-dock').classList.toggle('my-turn-active', isMyTurn);

    // Opponents bar (everyone except me, ordered clockwise from after me)
    renderOpponents(state);

    // Center Table
    renderTableCenter(state);

    // Overlays
    renderRevolutionOverlay(state);
    renderTaxOverlay(state);
    renderRoundEndOverlay(state);

    // My status & Hand & Controls
    renderHandAndControls();

    // Logs
    const logList = $('game-log-list');
    logList.innerHTML = state.logs
      .map((l) => `<div class="log-item log-${escapeHtml(l.type)}">${escapeHtml(l.text)}</div>`)
      .join('');
    logList.scrollTop = logList.scrollHeight;
  }

  function renderOpponents(state) {
    const bar = $('opponents-bar');
    bar.innerHTML = '';

    const myIdx = state.players.findIndex((p) => p.id === state.myId);
    const ordered = [];
    if (state.isSpectator || myIdx === -1) {
      // Spectators see ALL players in seat order (1st -> last)
      state.players.forEach((p) => ordered.push(p));
    } else {
      for (let offset = 1; offset < state.players.length; offset++) {
        ordered.push(state.players[(myIdx + offset) % state.players.length]);
      }
    }

    ordered.forEach((p) => {
      const el = document.createElement('div');
      const isDone = p.finishedRank !== null;
      el.className = `opponent-card${p.isCurrentTurn ? ' active-turn' : ''}${isDone ? ' finished' : ''}`;

      let statusTag = '';
      if (isDone) {
        statusTag = `<span class="opp-status-tag done">🏅 ${p.finishedRank}등 완료</span>`;
      } else if (p.isCurrentTurn) {
        statusTag = `<span class="opp-status-tag turn">차례</span>`;
      } else if (p.hasPassed) {
        statusTag = `<span class="opp-status-tag pass">패스</span>`;
      }

      el.innerHTML = `
        <div class="opp-top">
          <span class="opp-role">${p.role ? `${p.role.emoji} ${p.role.shortName}` : ''}</span>
          <span class="opp-score">${p.score}점</span>
        </div>
        <div class="opp-name">${p.isBot ? '🤖 ' : ''}${escapeHtml(p.name)}</div>
        <div class="opp-bottom">
          <span class="opp-cards-badge">🃏 ${p.cardCount}장</span>
          ${statusTag}
        </div>
      `;
      bar.appendChild(el);
    });
  }

  function renderTableCenter(state) {
    const cardsEl = $('table-cards');
    const statusEl = $('table-status');
    const metaEl = $('table-meta');
    cardsEl.innerHTML = '';

    if (!state.table) {
      const turnPlayer = state.players.find((p) => p.id === state.currentTurnPlayerId);
      statusEl.textContent =
        state.phase === 'playing' && turnPlayer
          ? `✨ 새로운 선공 · ${turnPlayer.name} 님이 원하는 계급을 냅니다`
          : '테이블이 비어 있습니다';
      metaEl.textContent = '';
      return;
    }

    const rankMeta = CARD_META[state.table.playRank];
    statusEl.textContent = `현재 테이블: ${state.table.playRank === 13 ? '어릿광대 (13)' : `${state.table.playRank} ${rankMeta.name}`} × ${state.table.count}장`;
    metaEl.textContent = state.isReversed
      ? `낸 사람: ${state.table.playedByName} · 🔄 역전 모드! 더 높은 숫자 ${state.table.count}장으로 이기세요!`
      : `낸 사람: ${state.table.playedByName} · 더 낮은 숫자 ${state.table.count}장으로 이기세요!`;

    state.table.cards.forEach((card) => {
      cardsEl.appendChild(createCardElement(card, { interactive: false }));
    });
  }

  function renderRevolutionOverlay(state) {
    const overlay = $('overlay-revolution');
    if (state.phase !== 'revolution' || !state.revolution) {
      overlay.classList.add('hidden');
      return;
    }

    overlay.classList.remove('hidden');
    const rev = state.revolution;
    $('rev-title').textContent = rev.isGreater ? '🔥 대혁명의 기회!' : '⚔️ 혁명의 기회!';
    $('rev-desc').textContent = rev.isMe
      ? rev.isGreater
        ? '위대한 농노로서 어릿광대 2장을 모두 보유했습니다! 대혁명을 선언하면 모든 신분이 완전히 뒤집히고 세금이 면제됩니다!'
        : '어릿광대 2장을 모두 보유했습니다! 혁명을 선언하면 이번 라운드 세금이 모두 면제됩니다.'
      : `${rev.candidateName} 님이 어릿광대 2장을 보유하여 ${rev.isGreater ? '대혁명' : '혁명'} 선언을 고민 중입니다...`;

    $('btn-rev-declare').textContent = rev.isGreater ? '🔥 대혁명 선언!' : '⚔️ 혁명 선언!';
    $('rev-actions').classList.toggle('hidden', !rev.isMe);
    $('rev-waiting').classList.toggle('hidden', rev.isMe);
  }

  function getMyPendingTaxPair(state) {
    if (!state || state.phase !== 'taxation' || !state.tax) return null;
    return state.tax.pairs.find((p) => p.dalmutiId === state.myId && !p.done) || null;
  }

  function renderTaxOverlay(state) {
    const overlay = $('overlay-tax');
    if (state.phase !== 'taxation' || !state.tax) {
      overlay.classList.add('hidden');
      return;
    }

    overlay.classList.remove('hidden');
    const pairsEl = $('tax-pairs-status');
    pairsEl.innerHTML = '';

    state.tax.pairs.forEach((pair) => {
      const row = document.createElement('div');
      row.className = 'tax-pair-row';
      const dRank = pair.dalmutiRank || (pair.tier === 'great' ? 1 : 2);
      const pRank = pair.peonRank || state.players.length;
      const emoji = dRank === 1 ? '👑' : (dRank === 2 ? '⚜️' : '🏅');
      const label = `${emoji} ${dRank}등 ↔ ${pRank}등 (${pair.count}장)`;
      row.innerHTML = `
        <span><strong>${label}</strong> · ${escapeHtml(pair.dalmutiName)} ↔ ${escapeHtml(pair.peonName)}</span>
        <span class="badge ${pair.done ? 'badge-gold' : 'badge-dark'}">${pair.done ? '완료' : '선택 중'}</span>
      `;
      pairsEl.appendChild(row);
    });

    const myPair = getMyPendingTaxPair(state);
    const myDonePair = state.tax.pairs.find((p) => p.dalmutiId === state.myId && p.done);
    const myPeonPair = state.tax.pairs.find((p) => p.peonId === state.myId);

    const promptEl = $('tax-my-prompt');
    const peonNoticeEl = $('tax-peon-notice');
    const waitNoticeEl = $('tax-waiting-notice');

    promptEl.classList.add('hidden');
    peonNoticeEl.classList.add('hidden');
    waitNoticeEl.classList.add('hidden');

    if (myPair) {
      promptEl.classList.remove('hidden');
      $('tax-prompt-text').textContent = `${myPair.peonName} 님의 가장 작은 숫자 ${myPair.count}장이 내 손패에 들어왔습니다! (받은 패 포함해 돌려줄 ${myPair.count}장을 선택하세요)`;
      const preview = $('tax-received-preview');
      preview.innerHTML = '';
      (myPair.peonCards || []).forEach((c) => {
        preview.appendChild(createCardElement(c, { small: true, badgeText: '받음' }));
      });
      $('btn-tax-submit').disabled = selectedCardIds.size !== myPair.count;
      $('btn-tax-submit').textContent = `공물 교환 확정 (${selectedCardIds.size}/${myPair.count}장)`;
    } else if (myDonePair) {
      waitNoticeEl.classList.remove('hidden');
    } else if (myPeonPair) {
      peonNoticeEl.classList.remove('hidden');
      $('tax-peon-text').textContent = `${myPeonPair.dalmutiName} 님에게 아래 가장 작은 숫자 ${myPeonPair.count}장이 자동 납부됩니다:`;
      const preview = $('tax-peon-preview');
      preview.innerHTML = '';
      (myPeonPair.peonCards || []).forEach((c) => {
        preview.appendChild(createCardElement(c, { small: true, badgeText: '자동' }));
      });
    }
  }

  function renderRoundEndOverlay(state) {
    const overlay = $('overlay-round-end');
    if (state.phase !== 'round_end' || !state.latestRoundResults) {
      overlay.classList.add('hidden');
      return;
    }

    overlay.classList.remove('hidden');
    $('round-end-title').textContent = `제 ${state.round} 라운드 종료!`;
    const tableEl = $('round-end-table');
    tableEl.innerHTML = '';

    state.latestRoundResults.forEach((r) => {
      const row = document.createElement('div');
      row.className = `result-row${r.rank === 1 ? ' first-place' : ''}`;
      let deltaHtml = '<span class="delta-same">─ 유지</span>';
      if (r.rankDelta > 0) deltaHtml = `<span class="delta-up">▲ ${r.rankDelta} 상승</span>`;
      else if (r.rankDelta < 0) deltaHtml = `<span class="delta-down">▼ ${Math.abs(r.rankDelta)} 하락</span>`;

      row.innerHTML = `
        <strong>${r.rank}등</strong>
        <div>
          <strong>${r.isBot ? '🤖 ' : ''}${escapeHtml(r.name)}</strong>
          <div class="hint-inline">${r.newRole.emoji} ${r.newRole.name}</div>
        </div>
        ${deltaHtml}
        <strong>+${r.pointsGained}점 (${r.totalScore}점)</strong>
      `;
      tableEl.appendChild(row);
    });

    // Next round tribute preview right on Round End screen
    const previewBox = $('round-end-tribute-preview');
    const taxConfig = state.taxConfig || [2, 1];
    const results = state.latestRoundResults;
    const maxPairs = Math.floor(results.length / 2);
    const activeCount = Math.min(taxConfig.length, maxPairs);
    if (activeCount === 0) {
      previewBox.innerHTML = '<strong>💰 다음 라운드 공물:</strong> 없음';
    } else {
      const lines = ['<strong>💰 다음 라운드 공물 예정:</strong>'];
      for (let i = 0; i < activeCount; i++) {
        const dalmuti = results[i];
        const peon = results[results.length - 1 - i];
        lines.push(
          `<div>${getRankEmoji(i, results.length)} ${i + 1}등 <strong>${escapeHtml(dalmuti.name)}</strong> ← 최고 카드 <strong>${taxConfig[i]}장</strong> ← ${results.length - i}등 <strong>${escapeHtml(peon.name)}</strong></div>`
        );
      }
      previewBox.innerHTML = lines.join('');
    }

    const isHost = state.hostId === state.myId;
    $('round-end-host-actions').classList.toggle('hidden', !isHost);
    $('round-end-guest-wait').classList.toggle('hidden', isHost);
  }

  function renderHandAndControls() {
    if (!currentState) return;
    const state = currentState;

    const isSpec = Boolean(state.isSpectator);
    $('spectator-dock-bar').classList.toggle('hidden', !isSpec);
    $('player-dock-main').classList.toggle('hidden', isSpec);
    if (isSpec) return;

    const me = state.players.find((p) => p.id === state.myId);

    if (me) {
      $('my-role-badge').textContent = me.role ? `${me.role.emoji} ${me.role.name}` : '대기 중';
      $('my-name-label').textContent = me.name;
      $('my-score-label').textContent = `${me.score}점`;
      $('my-turn-indicator').classList.toggle('hidden', !me.isCurrentTurn);
    }

    const handEl = $('my-hand');
    handEl.innerHTML = '';

    const pendingTax = getMyPendingTaxPair(state);
    const isMyTurn = state.phase === 'playing' && state.currentTurnPlayerId === state.myId;
    const canInteract = isMyTurn || Boolean(pendingTax);

    const receivedTaxIds = new Set(
      pendingTax && pendingTax.peonCards ? pendingTax.peonCards.map((c) => c.id) : []
    );

    if (state.myHand.length === 0) {
      const msg = document.createElement('div');
      msg.className = 'hand-empty-msg';
      msg.textContent = me && me.finishedRank
        ? `🎉 ${me.finishedRank}등으로 손패를 모두 털었습니다!`
        : '카드가 없습니다.';
      handEl.appendChild(msg);
    } else {
      state.myHand.forEach((card) => {
        const cardEl = createCardElement(card, {
          selected: selectedCardIds.has(card.id),
          interactive: true,
          badgeText: receivedTaxIds.has(card.id) ? '받음' : null,
        });

        cardEl.addEventListener('click', () => {
          toggleCardSelection(card, pendingTax);
        });

        cardEl.addEventListener('dblclick', () => {
          if (pendingTax) return;
          smartSelectSameRank(card.rank);
        });

        handEl.appendChild(cardEl);
      });
    }

    // Update buttons & feedback
    const feedbackEl = $('play-feedback');
    const playBtn = $('btn-play');
    const passBtn = $('btn-pass');
    const clearBtn = $('btn-clear-selection');
    const revBtn = $('btn-house-revolution');

    clearBtn.disabled = selectedCardIds.size === 0;
    revBtn.classList.toggle('hidden', !state.canDeclareHouseRevolution);

    if (pendingTax) {
      const ready = selectedCardIds.size === pendingTax.count;
      playBtn.disabled = !ready;
      playBtn.textContent = `💰 공물 확정 (${selectedCardIds.size}/${pendingTax.count})`;
      passBtn.disabled = true;
      feedbackEl.className = 'play-feedback valid';
      feedbackEl.textContent = ready
        ? `✅ ${pendingTax.count}장 선택 완료! [💰 공물 확정] 버튼을 누르세요.`
        : `💰 돌려줄 카드(아무 카드나) ${pendingTax.count}장을 선택하세요 (${selectedCardIds.size}/${pendingTax.count})`;
      $('btn-tax-submit').disabled = !ready;
      $('btn-tax-submit').textContent = `공물 교환 확정 (${selectedCardIds.size}/${pendingTax.count}장)`;
      return;
    }

    playBtn.textContent = '카드 내기';

    if (state.phase === 'taxation') {
      playBtn.disabled = true;
      passBtn.disabled = true;
      feedbackEl.className = 'play-feedback';
      feedbackEl.textContent = '💰 공물 교환이 완료되기를 기다리는 중...';
      return;
    }

    if (!isMyTurn) {
      playBtn.disabled = true;
      passBtn.disabled = true;
      feedbackEl.className = 'play-feedback';
      if (state.phase === 'playing') {
        const turnPlayer = state.players.find((p) => p.id === state.currentTurnPlayerId);
        feedbackEl.textContent = turnPlayer ? `${turnPlayer.name} 님의 차례를 기다리는 중...` : '';
      } else {
        feedbackEl.textContent = '';
      }
      return;
    }

    passBtn.disabled = !state.table;

    const validation = clientValidatePlay(state.myHand, Array.from(selectedCardIds), state.table, state.isReversed);
    if (selectedCardIds.size === 0) {
      playBtn.disabled = true;
      feedbackEl.className = 'play-feedback';
      if (state.canDeclareHouseRevolution) {
        feedbackEl.textContent = '🃏 조커 2장 보유 중! [🔥 레볼루션 선언!] 또는 카드를 선택하세요.';
      } else if (state.table) {
        feedbackEl.textContent = state.isReversed
          ? `🔄 역전 모드! ${state.table.playRank}보다 높은 숫자 ${state.table.count}장을 선택하거나 패스하세요.`
          : `${state.table.playRank}보다 낮은 숫자 ${state.table.count}장을 선택하거나 패스하세요.`;
      } else {
        feedbackEl.textContent = state.isReversed
          ? '🔄 역전 모드 선공! (12가 최강, 1이 최약)'
          : '선공입니다! 낼 카드를 선택하세요.';
      }
    } else if (validation.valid) {
      playBtn.disabled = false;
      feedbackEl.className = 'play-feedback valid';
      feedbackEl.textContent = `✅ ${validation.summary}`;
    } else {
      playBtn.disabled = true;
      feedbackEl.className = 'play-feedback invalid';
      feedbackEl.textContent = `⚠️ ${validation.reason}`;
    }
  }

  function toggleCardSelection(card, pendingTax) {
    if (currentState && currentState.phase === 'taxation' && !pendingTax) {
      return;
    }
    SoundFX.select();
    if (selectedCardIds.has(card.id)) {
      selectedCardIds.delete(card.id);
    } else {
      if (pendingTax && selectedCardIds.size >= pendingTax.count) {
        // Replace oldest selection if at limit
        const first = selectedCardIds.values().next().value;
        selectedCardIds.delete(first);
      }
      selectedCardIds.add(card.id);
    }
    renderHandAndControls();
  }

  function smartSelectSameRank(rank) {
    if (!currentState) return;
    SoundFX.select();
    const sameRankCards = currentState.myHand.filter((c) => c.rank === rank);
    selectedCardIds.clear();

    const limit = currentState.table ? currentState.table.count : sameRankCards.length;
    sameRankCards.slice(0, limit).forEach((c) => selectedCardIds.add(c.id));
    renderHandAndControls();
  }
})();
