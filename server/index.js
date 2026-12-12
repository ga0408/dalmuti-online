const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { DalmutiGame } = require('./gameEngine');
const { BOT_NAMES } = require('./constants');
const aiBot = require('./aiBot');

const PORT = process.env.PORT || 3000;

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
});

app.use(
  express.static(path.join(__dirname, '..', 'public'), {
    setHeaders(res, filePath) {
      if (/\.(html|css|js)$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      }
    },
  })
);

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, rooms: rooms.size });
});

// Room registry: roomCode -> { game, roomName, isPublic, botTimer, chat: [] }
const rooms = new Map();
// Socket lookup: socketId -> { roomCode, playerId }
const socketSessions = new Map();

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return `DM${Date.now().toString(36).slice(-4).toUpperCase()}`;
}

function generateId(prefix = 'p') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function getPublicRoomsList() {
  const list = [];
  for (const [code, room] of rooms.entries()) {
    if (!room.isPublic) continue;
    const humanPlayers = room.game.players.filter((p) => !p.isBot && p.connected).length;
    const connectedSpectators = room.game.spectators.filter((s) => s.connected).length;
    if (humanPlayers + connectedSpectators === 0) continue;
    list.push({
      roomCode: code,
      roomName: room.roomName,
      ruleMode: room.game.ruleMode,
      phase: room.game.phase,
      playerCount: room.game.players.length,
      spectatorCount: room.game.spectators.length,
      maxPlayers: 8,
      hostName: room.game.getMember(room.game.hostId)?.name || '호스트',
    });
  }
  return list;
}

function broadcastRoomsList() {
  io.emit('rooms_list', getPublicRoomsList());
}

function broadcastRoomState(roomCode) {
  const room = rooms.get(roomCode);
  if (!room) return;

  for (const player of room.game.players) {
    if (!player.isBot && player.socketId && player.connected) {
      io.to(player.socketId).emit('game_state', room.game.getStateForPlayer(player.id));
    }
  }
  for (const spec of room.game.spectators) {
    if (spec.socketId && spec.connected) {
      io.to(spec.socketId).emit('game_state', room.game.getStateForPlayer(spec.id));
    }
  }
  scheduleBotActions(roomCode);
}

function clearBotTimer(room) {
  if (room && room.botTimer) {
    clearTimeout(room.botTimer);
    room.botTimer = null;
  }
}

function scheduleBotActions(roomCode) {
  const room = rooms.get(roomCode);
  if (!room) return;
  clearBotTimer(room);

  const game = room.game;

  // Check if any humans (players or spectators) are still connected; if none, stop scheduling
  const hasHumans =
    game.players.some((p) => !p.isBot && p.connected) ||
    game.spectators.some((s) => s.connected);
  if (!hasHumans) return;

  if (game.phase === 'revolution' && game.revolutionCandidateId) {
    const cand = game.getPlayer(game.revolutionCandidateId);
    if (cand && cand.isBot) {
      room.botTimer = setTimeout(() => {
        if (!rooms.has(roomCode)) return;
        const declare = aiBot.decideRevolution(game, cand.id);
        game.resolveRevolution(cand.id, declare);
        broadcastRoomState(roomCode);
      }, 1200);
    }
    return;
  }

  if (game.phase === 'taxation' && game.taxState) {
    const pendingBotPair = game.taxState.pairs.find((pair) => {
      if (pair.done) return false;
      const dalmuti = game.getPlayer(pair.dalmutiId);
      return dalmuti && dalmuti.isBot;
    });
    if (pendingBotPair) {
      room.botTimer = setTimeout(() => {
        if (!rooms.has(roomCode)) return;
        const dalmuti = game.getPlayer(pendingBotPair.dalmutiId);
        if (!dalmuti || game.phase !== 'taxation') return;
        const cardIds = aiBot.chooseTaxReturn(dalmuti.hand, pendingBotPair.count);
        game.submitTaxReturn(dalmuti.id, cardIds);
        broadcastRoomState(roomCode);
      }, 950);
    }
    return;
  }

  if (game.phase === 'playing') {
    const currentPlayer = game.players[game.currentTurnIndex];
    if (currentPlayer && currentPlayer.isBot) {
      const delay = 850 + Math.floor(Math.random() * 450);
      room.botTimer = setTimeout(() => {
        if (!rooms.has(roomCode)) return;
        if (game.phase !== 'playing') return;
        const active = game.players[game.currentTurnIndex];
        if (!active || active.id !== currentPlayer.id) return;

        // In "우리룰" mode, check if bot wants to declare in-game Revolution
        if (
          game.ruleMode === 'house' &&
          !game.isReversed &&
          aiBot.shouldDeclareInGameRevolution(active.hand)
        ) {
          game.declareInGameRevolution(active.id);
          broadcastRoomState(roomCode);
          return;
        }

        const chosenIds = aiBot.choosePlay(active.hand, game.table, game.isReversed);
        if (chosenIds && chosenIds.length > 0) {
          const res = game.playCards(active.id, chosenIds);
          if (!res.ok) {
            // Fallback safety: pass if possible, else play first card
            if (game.table) {
              game.passTurn(active.id);
            } else if (active.hand.length > 0) {
              game.playCards(active.id, [active.hand[0].id]);
            }
          }
        } else {
          if (game.table) {
            game.passTurn(active.id);
          } else if (active.hand.length > 0) {
            game.playCards(active.id, [active.hand[0].id]);
          }
        }
        broadcastRoomState(roomCode);
      }, delay);
    }
  }
}

function cleanupRoomIfEmpty(roomCode) {
  const room = rooms.get(roomCode);
  if (!room) return;
  const connectedHumans =
    room.game.players.filter((p) => !p.isBot && p.connected).length +
    room.game.spectators.filter((s) => s.connected).length;
  if (connectedHumans === 0) {
    clearBotTimer(room);
    rooms.delete(roomCode);
    broadcastRoomsList();
  }
}

function leaveCurrentRoom(socket) {
  const session = socketSessions.get(socket.id);
  if (!session) return;
  const { roomCode, playerId } = session;
  socketSessions.delete(socket.id);
  socket.leave(roomCode);

  const room = rooms.get(roomCode);
  if (!room) return;

  room.game.removePlayer(playerId);
  cleanupRoomIfEmpty(roomCode);
  if (rooms.has(roomCode)) {
    broadcastRoomState(roomCode);
    broadcastRoomsList();
  }
}

io.on('connection', (socket) => {
  socket.emit('rooms_list', getPublicRoomsList());

  socket.on('list_rooms', () => {
    socket.emit('rooms_list', getPublicRoomsList());
  });

  socket.on('create_room', ({ nickname, roomName, isPublic = true, ruleMode = 'house' }, cb) => {
    leaveCurrentRoom(socket);

    const cleanNick = String(nickname || '').trim().slice(0, 14) || '귀족';
    const cleanRoomName = String(roomName || '').trim().slice(0, 24) || `${cleanNick}의 왕궁`;
    const roomCode = generateRoomCode();
    const playerId = generateId('u');

    const game = new DalmutiGame(roomCode, playerId, ruleMode);
    game.addPlayer({ id: playerId, name: cleanNick, isBot: false, socketId: socket.id });

    rooms.set(roomCode, {
      game,
      roomName: cleanRoomName,
      isPublic: Boolean(isPublic),
      botTimer: null,
      chat: [],
    });

    socketSessions.set(socket.id, { roomCode, playerId });
    socket.join(roomCode);

    if (typeof cb === 'function') {
      cb({ ok: true, roomCode, playerId, roomName: cleanRoomName });
    }
    broadcastRoomState(roomCode);
    broadcastRoomsList();
  });

  socket.on('join_room', ({ roomCode, nickname, asSpectator = false }, cb) => {
    const code = String(roomCode || '').trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      if (typeof cb === 'function') cb({ ok: false, reason: '존재하지 않는 방 코드입니다.' });
      return;
    }

    leaveCurrentRoom(socket);

    const cleanNick = String(nickname || '').trim().slice(0, 14) || '방랑자';
    const playerId = generateId('u');

    // Automatically join as spectator if requested, or if game is already in progress, or if seats are full
    const joinAsSpec =
      Boolean(asSpectator) ||
      room.game.phase !== 'lobby' ||
      room.game.players.length >= 8;

    const res = joinAsSpec
      ? room.game.addSpectator({ id: playerId, name: cleanNick, socketId: socket.id })
      : room.game.addPlayer({ id: playerId, name: cleanNick, isBot: false, socketId: socket.id });

    if (!res.ok) {
      if (typeof cb === 'function') cb({ ok: false, reason: res.reason });
      return;
    }

    socketSessions.set(socket.id, { roomCode: code, playerId });
    socket.join(code);

    if (typeof cb === 'function') {
      cb({
        ok: true,
        roomCode: code,
        playerId,
        roomName: room.roomName,
        isSpectator: joinAsSpec,
      });
    }
    socket.emit('chat_history', room.chat.slice(-40));
    broadcastRoomState(code);
    broadcastRoomsList();
  });

  socket.on('switch_seat_role', ({ to }, cb) => {
    const session = socketSessions.get(socket.id);
    if (!session) return;
    const room = rooms.get(session.roomCode);
    if (!room) return;

    const res =
      to === 'spectator'
        ? room.game.switchToSpectator(session.playerId)
        : room.game.switchToPlayer(session.playerId);

    if (typeof cb === 'function') cb(res);
    if (res.ok) {
      broadcastRoomState(session.roomCode);
      broadcastRoomsList();
    }
  });

  socket.on('leave_room', () => {
    leaveCurrentRoom(socket);
  });

  socket.on('add_bot', (_payload, cb) => {
    const session = socketSessions.get(socket.id);
    if (!session) return;
    const room = rooms.get(session.roomCode);
    if (!room || room.game.hostId !== session.playerId) {
      if (typeof cb === 'function') cb({ ok: false, reason: '방장만 AI 봇을 추가할 수 있습니다.' });
      return;
    }

    const usedNames = new Set(room.game.players.map((p) => p.name));
    const availableName =
      BOT_NAMES.find((n) => !usedNames.has(n)) || `기사 ${room.game.players.length + 1}`;
    const botId = generateId('bot');

    const res = room.game.addPlayer({
      id: botId,
      name: availableName,
      isBot: true,
      socketId: null,
    });

    if (typeof cb === 'function') cb(res);
    if (res.ok) {
      broadcastRoomState(session.roomCode);
      broadcastRoomsList();
    }
  });

  socket.on('remove_bot', ({ botId }, cb) => {
    const session = socketSessions.get(socket.id);
    if (!session) return;
    const room = rooms.get(session.roomCode);
    if (!room || room.game.hostId !== session.playerId) return;

    const target = room.game.getPlayer(botId);
    if (!target || !target.isBot || room.game.phase !== 'lobby') return;

    room.game.removePlayer(botId);
    if (typeof cb === 'function') cb({ ok: true });
    broadcastRoomState(session.roomCode);
    broadcastRoomsList();
  });

  socket.on('start_game', (_payload, cb) => {
    const session = socketSessions.get(socket.id);
    if (!session) return;
    const room = rooms.get(session.roomCode);
    if (!room || room.game.hostId !== session.playerId) {
      if (typeof cb === 'function') cb({ ok: false, reason: '방장만 게임을 시작할 수 있습니다.' });
      return;
    }

    const res = room.game.startGame();
    if (typeof cb === 'function') cb(res);
    if (res.ok) {
      broadcastRoomState(session.roomCode);
      broadcastRoomsList();
    }
  });

  socket.on('next_round', (_payload, cb) => {
    const session = socketSessions.get(socket.id);
    if (!session) return;
    const room = rooms.get(session.roomCode);
    if (!room || room.game.hostId !== session.playerId) {
      if (typeof cb === 'function') cb({ ok: false, reason: '방장만 다음 라운드를 시작할 수 있습니다.' });
      return;
    }

    const res = room.game.startNextRound();
    if (typeof cb === 'function') cb(res);
    if (res.ok) {
      broadcastRoomState(session.roomCode);
    }
  });

  socket.on('return_to_lobby', (_payload, cb) => {
    const session = socketSessions.get(socket.id);
    if (!session) return;
    const room = rooms.get(session.roomCode);
    if (!room || room.game.hostId !== session.playerId) return;

    clearBotTimer(room);
    room.game.returnToLobby();
    if (typeof cb === 'function') cb({ ok: true });
    broadcastRoomState(session.roomCode);
    broadcastRoomsList();
  });

  socket.on('set_tax_config', ({ taxConfig }, cb) => {
    const session = socketSessions.get(socket.id);
    if (!session) return;
    const room = rooms.get(session.roomCode);
    if (!room || room.game.hostId !== session.playerId) {
      if (typeof cb === 'function') cb({ ok: false, reason: '방장만 공물 설정을 변경할 수 있습니다.' });
      return;
    }

    const res = room.game.setTaxConfig(taxConfig);
    if (typeof cb === 'function') cb(res);
    if (res.ok) {
      broadcastRoomState(session.roomCode);
    }
  });

  socket.on('reset_rankings', (_payload, cb) => {
    const session = socketSessions.get(socket.id);
    if (!session) return;
    const room = rooms.get(session.roomCode);
    if (!room || room.game.hostId !== session.playerId) {
      if (typeof cb === 'function') cb({ ok: false, reason: '방장만 순위를 초기화할 수 있습니다.' });
      return;
    }

    const res = room.game.resetRankings();
    if (typeof cb === 'function') cb(res);
    if (res.ok) {
      broadcastRoomState(session.roomCode);
    }
  });

  socket.on('set_rule_mode', ({ ruleMode }, cb) => {
    const session = socketSessions.get(socket.id);
    if (!session) return;
    const room = rooms.get(session.roomCode);
    if (!room || room.game.hostId !== session.playerId) {
      if (typeof cb === 'function') cb({ ok: false, reason: '방장만 룰을 변경할 수 있습니다.' });
      return;
    }

    const res = room.game.setRuleMode(ruleMode);
    if (typeof cb === 'function') cb(res);
    if (res.ok) {
      broadcastRoomState(session.roomCode);
      broadcastRoomsList();
    }
  });

  socket.on('set_halo_rule', ({ enabled }, cb) => {
    const session = socketSessions.get(socket.id);
    if (!session) return;
    const room = rooms.get(session.roomCode);
    if (!room || room.game.hostId !== session.playerId) {
      if (typeof cb === 'function') cb({ ok: false, reason: '방장만 후광 룰을 변경할 수 있습니다.' });
      return;
    }

    const res = room.game.setHaloRule(enabled);
    if (typeof cb === 'function') cb(res);
    if (res.ok) {
      broadcastRoomState(session.roomCode);
    }
  });

  socket.on('declare_in_game_revolution', (_payload, cb) => {
    const session = socketSessions.get(socket.id);
    if (!session) return;
    const room = rooms.get(session.roomCode);
    if (!room) return;

    const res = room.game.declareInGameRevolution(session.playerId);
    if (typeof cb === 'function') cb(res);
    if (res.ok) {
      broadcastRoomState(session.roomCode);
    }
  });

  socket.on('declare_revolution', ({ declare }, cb) => {
    const session = socketSessions.get(socket.id);
    if (!session) return;
    const room = rooms.get(session.roomCode);
    if (!room) return;

    const res = room.game.resolveRevolution(session.playerId, Boolean(declare));
    if (typeof cb === 'function') cb(res);
    if (res.ok) {
      broadcastRoomState(session.roomCode);
    }
  });

  socket.on('submit_tax', ({ cardIds }, cb) => {
    const session = socketSessions.get(socket.id);
    if (!session) return;
    const room = rooms.get(session.roomCode);
    if (!room) return;

    const res = room.game.submitTaxReturn(session.playerId, cardIds);
    if (typeof cb === 'function') cb(res);
    if (res.ok) {
      broadcastRoomState(session.roomCode);
    }
  });

  socket.on('play_cards', ({ cardIds }, cb) => {
    const session = socketSessions.get(socket.id);
    if (!session) return;
    const room = rooms.get(session.roomCode);
    if (!room) return;

    const res = room.game.playCards(session.playerId, cardIds);
    if (typeof cb === 'function') cb(res);
    if (res.ok) {
      broadcastRoomState(session.roomCode);
    }
  });

  socket.on('pass_turn', (_payload, cb) => {
    const session = socketSessions.get(socket.id);
    if (!session) return;
    const room = rooms.get(session.roomCode);
    if (!room) return;

    const res = room.game.passTurn(session.playerId);
    if (typeof cb === 'function') cb(res);
    if (res.ok) {
      broadcastRoomState(session.roomCode);
    }
  });

  socket.on('chat_message', ({ text }) => {
    const session = socketSessions.get(socket.id);
    if (!session) return;
    const room = rooms.get(session.roomCode);
    if (!room) return;

    const member = room.game.getMember(session.playerId);
    if (!member) return;
    const isSpec = Boolean(room.game.getSpectator(session.playerId));

    const clean = String(text || '').trim().slice(0, 180);
    if (!clean) return;

    const msg = {
      id: generateId('m'),
      playerId: member.id,
      name: isSpec ? `👁️ ${member.name}` : member.name,
      text: clean,
      ts: Date.now(),
    };
    room.chat.push(msg);
    if (room.chat.length > 80) room.chat.shift();
    io.to(session.roomCode).emit('chat_message', msg);
  });

  socket.on('quick_reaction', ({ emoji, label }) => {
    const session = socketSessions.get(socket.id);
    if (!session) return;
    const room = rooms.get(session.roomCode);
    if (!room) return;
    const member = room.game.getMember(session.playerId);
    if (!member) return;

    io.to(session.roomCode).emit('quick_reaction', {
      playerId: member.id,
      name: member.name,
      emoji: String(emoji || '👏').slice(0, 4),
      label: String(label || '').slice(0, 20),
    });
  });

  socket.on('disconnect', () => {
    leaveCurrentRoom(socket);
  });
});

server.listen(PORT, () => {
  console.log(`👑 달무티 웹게임 서버가 http://localhost:${PORT} 에서 실행 중입니다.`);
});
