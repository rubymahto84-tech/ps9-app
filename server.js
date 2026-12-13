const express = require('express');
const { createServer } = require('node:http');
const { join } = require('node:path');
const { Server } = require('socket.io');

const app = express();
const server = createServer(app);
const io = new Server(server);

app.get('/', (req, res) => {
  res.sendFile(join(__dirname, 'index.html'));
});

const activeRooms = {};

io.on('connection', (socket) => {
  
  // Join Room
  socket.on('joinRoom', (roomId) => {
    if (!activeRooms[roomId]) {
      activeRooms[roomId] = {
        p1Pos: 0, p2Pos: 0, turn: 1,
        p1Id: null, p2Id: null,
        chatHistory: [],
        rpsP1Choice: null, rpsP2Choice: null
      };
    }

    socket.join(roomId);

    if (!activeRooms[roomId].p1Id) {
      activeRooms[roomId].p1Id = socket.id;
    } else if (!activeRooms[roomId].p2Id && activeRooms[roomId].p1Id !== socket.id) {
      activeRooms[roomId].p2Id = socket.id;
    }

    socket.emit('joinSuccess', { 
      playerNumber: activeRooms[roomId].p1Id === socket.id ? 1 : 2, 
      gameData: activeRooms[roomId],
      chatHistory: activeRooms[roomId].chatHistory 
    });

    io.to(roomId).emit('syncSnakes', activeRooms[roomId]);
  });

  // Chat
  socket.on('chat message', (data) => {
    const room = activeRooms[data.roomId];
    if (room) {
      room.chatHistory.push(data.msg);
      if (room.chatHistory.length > 50) room.chatHistory.shift(); 
      io.to(data.roomId).emit('chat message', data.msg);
    }
  });

  // Rock Paper Scissors
  socket.on('rpsChoice', (data) => {
    const room = activeRooms[data.roomId];
    if (!room) return;

    let isP1 = room.p1Id === socket.id;
    let isP2 = room.p2Id === socket.id;

    if (isP1) room.rpsP1Choice = data.choice;
    if (isP2) room.rpsP2Choice = data.choice;

    if (room.rpsP1Choice && room.rpsP2Choice) {
      io.to(room.p1Id).emit('rpsResult', { opponentChoice: room.rpsP2Choice });
      io.to(room.p2Id).emit('rpsResult', { opponentChoice: room.rpsP1Choice });
      
      room.rpsP1Choice = null;
      room.rpsP2Choice = null;
    }
  });

  // Tic-Tac-Toe
  socket.on('makeMove', (data) => { io.to(data.roomId).emit('gameUpdate', data); });
  socket.on('resetGame', (roomId) => { io.to(roomId).emit('resetGame'); });

  // Snakes & Ladders (100 Squares)
  socket.on('rollSnakesDice', (roomId) => {
    const room = activeRooms[roomId];
    if (!room) return;

    let rolled = Math.floor(Math.random() * 6) + 1;
    let currentPlayer = room.turn;
    let currentPos = currentPlayer === 1 ? room.p1Pos : room.p2Pos;
    
    // Add the roll to the current position
    let newPos = currentPos + rolled;
    
    // Max position is 100
    if (newPos > 100) newPos = 100; 

    // The 100-Square Snakes & Ladders Map
    const ladders = { 2: 23, 4: 15, 8: 34, 21: 42, 28: 84, 36: 44, 51: 67, 71: 91, 80: 100 };
    const snakes = { 98: 40, 84: 58, 87: 49, 73: 15, 64: 24, 54: 34, 46: 5, 31: 9, 17: 7 };
    
    // Check if the new position hits a ladder or snake
    if (ladders[newPos]) newPos = ladders[newPos];
    if (snakes[newPos]) newPos = snakes[newPos];

    // Save the new position
    if (currentPlayer === 1) room.p1Pos = newPos;
    else room.p2Pos = newPos;

    // Switch turn
    room.turn = currentPlayer === 1 ? 2 : 1;
    
    // Send the update to both players
    io.to(roomId).emit('snakesRolled', { rolled: rolled, gameData: room });
  });

  socket.on('resetSnakes', (roomId) => {
    if (activeRooms[roomId]) {
      activeRooms[roomId].p1Pos = 0; 
      activeRooms[roomId].p2Pos = 0; 
      activeRooms[roomId].turn = 1;
      io.to(roomId).emit('syncSnakes', activeRooms[roomId]);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});