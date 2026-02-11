const WebSocket = require('ws');
const wss = new WebSocket.Server({ port: 8080 });

console.log('🎮 Сервер крестиков-ноликов запущен!');
console.log('📍 Адрес: ws://localhost:8080');
console.log('📡 Ожидаю подключений...\n');

// Храним комнаты: { roomId: { players: [], host, board, turn, gameActive, roomName } }
const rooms = new Map();

// Функция для получения списка публичных комнат
function getPublicRooms() {
  const publicRooms = [];
  
  for (const [roomId, room] of rooms) {
    if (room.players.length === 1 && !room.gameActive) {
      publicRooms.push({
        id: roomId,
        players: room.players.length,
        maxPlayers: 2,
        hostName: room.players[0].name,
        roomName: room.roomName || `Комната ${roomId}`
      });
    }
  }
  
  return publicRooms;
}

// Рассылаем обновленный список комнат всем подключенным игрокам
function broadcastRoomList() {
  const publicRooms = getPublicRooms();
  const roomListMessage = JSON.stringify({
    type: 'room_list',
    rooms: publicRooms
  });
  
  // Отправляем всем подключенным клиентам
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(roomListMessage);
    }
  });
}

wss.on('connection', (ws) => {
  console.log('👉 Новый игрок подключился');
  
  let playerRoom = null;
  let playerName = 'Игрок';
  let isInGame = false;

  // Отправляем текущий список комнат новому игроку
  setTimeout(() => {
    if (ws.readyState === WebSocket.OPEN && !isInGame) {
      ws.send(JSON.stringify({
        type: 'room_list',
        rooms: getPublicRooms()
      }));
    }
  }, 100);

  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(data);
      console.log(`📨 ${msg.type} от ${playerName}`);

      switch (msg.type) {
        case 'create_room':
          if (playerRoom) {
            ws.send(JSON.stringify({ 
              type: 'error', 
              message: 'Вы уже находитесь в комнате' 
            }));
            return;
          }
          
          playerName = msg.nickname || 'Игрок';
          const roomId = Math.random().toString(36).substr(2, 6).toUpperCase();
          
          rooms.set(roomId, {
            players: [{ ws, name: playerName }],
            host: ws,
            board: Array(9).fill(''),
            turn: 'X',
            gameActive: false,
            roomName: msg.roomName || `Комната ${playerName}`
          });
          
          playerRoom = roomId;
          isInGame = false;
          
          ws.send(JSON.stringify({
            type: 'room_created',
            roomId: roomId,
            roomName: msg.roomName || `Комната ${playerName}`
          }));
          
          console.log(`✅ Создана комната: ${roomId} (${playerName})`);
          broadcastRoomList();
          break;

        case 'join_room':
          if (playerRoom) {
            ws.send(JSON.stringify({ 
              type: 'error', 
              message: 'Вы уже находитесь в комнате' 
            }));
            return;
          }
          
          playerName = msg.nickname || 'Игрок';
          const room = rooms.get(msg.roomId);
          
          if (!room) {
            ws.send(JSON.stringify({ 
              type: 'error', 
              message: 'Комната не найдена' 
            }));
            return;
          }
          
          if (room.players.length >= 2) {
            ws.send(JSON.stringify({ 
              type: 'error', 
              message: 'Комната уже полна' 
            }));
            return;
          }
          
          if (room.gameActive) {
            ws.send(JSON.stringify({ 
              type: 'error', 
              message: 'Игра уже началась' 
            }));
            return;
          }
          
          // Добавляем второго игрока
          room.players.push({ ws, name: playerName });
          playerRoom = msg.roomId;
          isInGame = true;
          
          console.log(`👤 ${playerName} присоединился к комнате ${msg.roomId}`);
          
          // Уведомляем первого игрока
          room.players[0].ws.send(JSON.stringify({
            type: 'player_joined',
            opponent: playerName,
            roomId: msg.roomId
          }));
          
          // Убираем комнату из списка ожидания
          broadcastRoomList();
          
          // Через 1 секунду начинаем игру
          setTimeout(() => {
            room.gameActive = true;
            
            // Отправляем сообщение о начале игры обоим игрокам
            room.players.forEach((p, i) => {
              p.ws.send(JSON.stringify({
                type: 'game_start',
                roomId: msg.roomId,
                isHost: i === 0,
                yourTurn: i === 0,
                opponent: i === 0 ? playerName : room.players[0].name,
                symbol: i === 0 ? 'X' : 'O',
                roomName: room.roomName
              }));
            });
            
            console.log(`🎮 Игра началась в комнате ${msg.roomId}: ${room.players[0].name} (X) vs ${playerName} (O)`);
          }, 1000);
          break;

        case 'get_rooms':
          ws.send(JSON.stringify({
            type: 'room_list',
            rooms: getPublicRooms()
          }));
          break;

        case 'make_move':
          if (!playerRoom) return;
          
          const gameRoom = rooms.get(playerRoom);
          if (!gameRoom || !gameRoom.gameActive) return;
          
          const playerIdx = gameRoom.players.findIndex(p => p.ws === ws);
          if (playerIdx === -1) return;
          
          const symbol = playerIdx === 0 ? 'X' : 'O';
          
          // Проверяем, чей сейчас ход
          if (gameRoom.turn !== symbol) {
            ws.send(JSON.stringify({ type: 'error', message: 'Не ваш ход' }));
            return;
          }
          
          // Проверяем, свободна ли клетка
          if (gameRoom.board[msg.index] !== '') {
            ws.send(JSON.stringify({ type: 'error', message: 'Клетка занята' }));
            return;
          }
          
          // Делаем ход
          gameRoom.board[msg.index] = symbol;
          gameRoom.turn = symbol === 'X' ? 'O' : 'X';
          
          console.log(`🎯 ${playerName} поставил ${symbol} на ${msg.index}`);
          
          // Отправляем обновление обоим игрокам
          gameRoom.players.forEach((p, idx) => {
            p.ws.send(JSON.stringify({
              type: 'move',
              board: gameRoom.board,
              turn: gameRoom.turn,
              yourTurn: idx === (symbol === 'X' ? 1 : 0),
              lastMove: { index: msg.index, player: symbol }
            }));
          });
          
          // Проверяем конец игры
          const winner = checkWinner(gameRoom.board);
          if (winner || gameRoom.board.every(cell => cell !== '')) {
            gameRoom.gameActive = false;
            
            gameRoom.players.forEach(player => {
              player.ws.send(JSON.stringify({
                type: 'game_over',
                winner: winner || 'draw',
                board: gameRoom.board
              }));
            });
            
            console.log(`🏁 Игра окончена в комнате ${playerRoom}. Победитель: ${winner || 'ничья'}`);
            
            // Удаляем комнату через 5 секунд после окончания игры
            setTimeout(() => {
              if (rooms.has(playerRoom)) {
                rooms.delete(playerRoom);
                console.log(`🗑️ Комната ${playerRoom} удалена`);
                broadcastRoomList();
              }
            }, 5000);
          }
          break;

        case 'ping':
          ws.send(JSON.stringify({ type: 'pong' }));
          break;

        case 'leave_room':
          if (playerRoom && rooms.has(playerRoom)) {
            const leaveRoom = rooms.get(playerRoom);
            leaveRoom.players = leaveRoom.players.filter(p => p.ws !== ws);
            
            if (leaveRoom.players.length === 0) {
              rooms.delete(playerRoom);
              console.log(`🗑️ Комната ${playerRoom} удалена (все игроки вышли)`);
            } else {
              // Уведомляем оставшегося игрока
              leaveRoom.players[0].ws.send(JSON.stringify({
                type: 'opponent_left'
              }));
              console.log(`👋 Игрок вышел из комнаты ${playerRoom}, остался 1 игрок`);
              
              // Если игра не началась, возвращаем комнату в список
              if (!leaveRoom.gameActive && leaveRoom.players.length === 1) {
                broadcastRoomList();
              }
            }
          }
          playerRoom = null;
          isInGame = false;
          
          // Отправляем обновленный список комнат
          setTimeout(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({
                type: 'room_list',
                rooms: getPublicRooms()
              }));
            }
          }, 100);
          break;

        case 'cancel_room':
          if (playerRoom && rooms.has(playerRoom)) {
            const cancelRoom = rooms.get(playerRoom);
            // Только хост может отменить комнату
            if (cancelRoom.host === ws && cancelRoom.players.length === 1) {
              rooms.delete(playerRoom);
              console.log(`❌ Комната ${playerRoom} отменена хостом`);
              broadcastRoomList();
              
              ws.send(JSON.stringify({
                type: 'room_cancelled'
              }));
              
              playerRoom = null;
              isInGame = false;
            }
          }
          break;
      }
    } catch (e) {
      console.log('❌ Ошибка обработки сообщения:', e.message);
    }
  });

  ws.on('close', () => {
    console.log(`👋 Игрок отключился: ${playerName}`);
    
    if (playerRoom && rooms.has(playerRoom)) {
      const room = rooms.get(playerRoom);
      room.players = room.players.filter(p => p.ws !== ws);
      
      if (room.players.length === 0) {
        rooms.delete(playerRoom);
        console.log(`🗑️ Комната ${playerRoom} удалена (все отключились)`);
        broadcastRoomList();
      } else if (room.players.length === 1) {
        // Уведомляем оставшегося игрока
        room.players[0].ws.send(JSON.stringify({
          type: 'opponent_left'
        }));
        console.log(`⚠️ Игрок отключился от комнаты ${playerRoom}, уведомляем оставшегося`);
        
        // Если игра не началась, возвращаем комнату в список ожидания
        if (!room.gameActive) {
          broadcastRoomList();
        }
      }
    }
    
    // Обновляем список комнат для всех
    broadcastRoomList();
  });
});

// Функция проверки победителя
function checkWinner(board) {
  const winPatterns = [
    [0,1,2], [3,4,5], [6,7,8],
    [0,3,6], [1,4,7], [2,5,8],
    [0,4,8], [2,4,6]
  ];
  
  for (const pattern of winPatterns) {
    const [a, b, c] = pattern;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return board[a]; // 'X' или 'O'
    }
  }
  return null;
}

// Периодическая очистка пустых комнат
setInterval(() => {
  let cleanedCount = 0;
  
  for (const [roomId, room] of rooms) {
    if (room.players.length === 0) {
      rooms.delete(roomId);
      cleanedCount++;
    }
  }
  
  if (cleanedCount > 0) {
    console.log(`🧹 Очищено ${cleanedCount} пустых комнат`);
  }
}, 60000); // Каждую минуту

console.log('✅ Сервер готов к работе!');