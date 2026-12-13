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
let onlineUsers = 0;

io.on('connection', (socket) => {
  onlineUsers++;
  io.emit('onlineCount', onlineUsers);

  socket.on('disconnect', () => {
    onlineUsers--;
    io.emit('onlineCount', onlineUsers);
    
    // Cleanup rooms if a user disconnects
    for (let roomId in activeRooms) {
      let room = activeRooms[roomId];
      if (room.p1Id === socket.id) room.p1Id = null;
      if (room.p2Id === socket.id) room.p2Id = null;
    }
  });

  socket.on('joinRoom', (roomId) => {
    if (activeRooms[roomId] && activeRooms[roomId].p1Id && activeRooms[roomId].p2Id) {
      socket.emit('roomFull', 'This room is already full!');
      return;
    } else if (!activeRooms[roomId]) {
      activeRooms[roomId] = {
        p1Pos: 0, p2Pos: 0, turn: 1,
        p1Id: null, p2Id: null,
        chatHistory: [],
        rpsP1Choice: null, rpsP2Choice: null,
        tttBoard: ["", "", "", "", "", "", "", "", ""],
        c4Board: [
          ["", "", "", "", "", "", ""], ["", "", "", "", "", "", ""], ["", "", "", "", "", "", ""],
          ["", "", "", "", "", "", ""], ["", "", "", "", "", "", ""], ["", "", "", "", "", "", ""]
        ],
        c4Turn: 1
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

    io.to(roomId).emit('syncGames', activeRooms[roomId]);
  });

  socket.on('leaveRoom', (roomId) => {
    socket.leave(roomId);
    if (activeRooms[roomId]) {
      if (activeRooms[roomId].p1Id === socket.id) activeRooms[roomId].p1Id = null;
      if (activeRooms[roomId].p2Id === socket.id) activeRooms[roomId].p2Id = null;
      socket.to(roomId).emit('systemMsg', 'The other player has left the room.');
      io.to(roomId).emit('syncGames', activeRooms[roomId]);
    }
  });

  socket.on('typing', (data) => { socket.to(data.roomId).emit('playerTyping', data.isTyping); });
  
  socket.on('chat message', (data) => {
    const room = activeRooms[data.roomId];
    if (room) {
      const msgData = { text: data.msg, senderId: socket.id };
      room.chatHistory.push(msgData);
      if (room.chatHistory.length > 50) room.chatHistory.shift(); 
      io.to(data.roomId).emit('chat message', msgData);
    }
  });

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

  socket.on('makeMove', (data) => {
    const room = activeRooms[data.roomId];
    if (!room) return;
    room.tttBoard = data.board;
    room.turn = data.turn;

    const winPatterns = [[0,1,2], [3,4,5], [6,7,8], [0,3,6], [1,4,7], [2,5,8], [0,4,8], [2,4,6]];
    let winner = null, winLine = null;
    for (let pattern of winPatterns) {
      const [a,b,c] = pattern;
      if (room.tttBoard[a] && room.tttBoard[a] === room.tttBoard[b] && room.tttBoard[a] === room.tttBoard[c]) {
        winner = room.tttBoard[a]; winLine = pattern; break;
      }
    }
    io.to(data.roomId).emit('gameUpdate', { board: room.tttBoard, turn: room.turn, winner: winner, winLine: winLine });
  });

  socket.on('c4Drop', (data) => {
    const room = activeRooms[data.roomId];
    if (!room) return;
    
    let isP1 = room.p1Id === socket.id;
    let myTurn = isP1 ? 1 : 2;
    if (room.c4Turn !== myTurn) return;

    let col = data.col;
    let placed = false;
    for (let row = 5; row >= 0; row--) {
      if (room.c4Board[row][col] === "") {
        room.c4Board[row][col] = isP1 ? "red" : "yellow";
        placed = true;
        break;
      }
    }

    if (placed) {
      room.c4Turn = room.c4Turn === 1 ? 2 : 1;
      let winner = checkC4Win(room.c4Board);
      io.to(data.roomId).emit('c4Update', { board: room.c4Board, turn: room.c4Turn, winner: winner });
    }
  });

  socket.on('resetC4', (roomId) => {
    if (activeRooms[roomId]) {
      activeRooms[roomId].c4Board = [["", "", "", "", "", "", ""], ["", "", "", "", "", "", ""], ["", "", "", "", "", "", ""], ["", "", "", "", "", "", ""], ["", "", "", "", "", "", ""], ["", "", "", "", "", "", ""]];
      activeRooms[roomId].c4Turn = 1;
      io.to(roomId).emit('c4Update', { board: activeRooms[roomId].c4Board, turn: 1, winner: null });
    }
  });

  socket.on('draw', (data) => { socket.to(data.roomId).emit('drawData', data); });
  socket.on('clearBoard', (roomId) => { socket.to(roomId).emit('clearBoardData'); });

  socket.on('rollSnakesDice', (roomId) => {
    const room = activeRooms[roomId];
    if (!room) return;
    let rolled = Math.floor(Math.random() * 6) + 1;
    let currentPlayer = room.turn;
    let currentPos = currentPlayer === 1 ? room.p1Pos : room.p2Pos;
    let newPos = currentPos + rolled;
    if (newPos > 100) newPos = 100; 
    const ladders = { 2: 23, 4: 15, 8: 34, 21: 42, 28: 84, 36: 44, 51: 67, 71: 91, 80: 100 };
    const snakes = { 98: 40, 84: 58, 87: 49, 73: 15, 64: 24, 54: 34, 46: 5, 31: 9, 17: 7 };
    if (ladders[newPos]) newPos = ladders[newPos];
    if (snakes[newPos]) newPos = snakes[newPos];
    if (currentPlayer === 1) room.p1Pos = newPos; else room.p2Pos = newPos;
    let isWinner = (newPos === 100);
    room.turn = currentPlayer === 1 ? 2 : 1;
    io.to(roomId).emit('snakesRolled', { rolled: rolled, gameData: room, winner: isWinner ? currentPlayer : null });
  });

  socket.on('resetSnakes', (roomId) => {
    if (activeRooms[roomId]) {
      activeRooms[roomId].p1Pos = 0; activeRooms[roomId].p2Pos = 0; activeRooms[roomId].turn = 1;
      io.to(roomId).emit('syncGames', activeRooms[roomId]);
    }
  });
});

function checkC4Win(board) {
  for (let r = 0; r < 6; r++) { for (let c = 0; c < 4; c++) { if (board[r][c] !== "" && board[r][c] === board[r][c+1] && board[r][c] === board[r][c+2] && board[r][c] === board[r][c+3]) return board[r][c]; } }
  for (let c = 0; c < 7; c++) { for (let r = 0; r < 3; r++) { if (board[r][c] !== "" && board[r][c] === board[r+1][c] && board[r][c] === board[r+2][c] && board[r][c] === board[r+3][c]) return board[r][c]; } }
  for (let r = 0; r < 3; r++) { for (let c = 0; c < 4; c++) { if (board[r][c] !== "" && board[r][c] === board[r+1][c+1] && board[r][c] === board[r+2][c+2] && board[r][c] === board[r+3][c+3]) return board[r][c]; } }
  for (let r = 0; r < 3; r++) { for (let c = 3; c < 7; c++) { if (board[r][c] !== "" && board[r][c] === board[r+1][c-1] && board[r][c] === board[r+2][c-2] && board[r][c] === board[r+3][c-3]) return board[r][c]; } }
  return null;
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => { console.log(`Server running on port ${PORT}`); });