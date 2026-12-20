const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));

// In-memory rooms: { [roomCode]: { players: { [socketId]: { id, name, team, hp, score } } } }
const rooms = {};

function broadcastRoom(roomCode) {
  if (!rooms[roomCode]) return;
  const playersList = Object.values(rooms[roomCode].players);
  io.to(roomCode).emit('roomUpdate', playersList);
}

io.on('connection', (socket) => {
  console.log('Player connected:', socket.id);

  socket.on('joinRoom', ({ roomCode, name, team }) => {
    const code = (roomCode || 'DEMO').toUpperCase().trim();
    if (!rooms[code]) {
      rooms[code] = { players: {} };
    }

    socket.join(code);
    socket.data.roomCode = code;

    rooms[code].players[socket.id] = {
      id: socket.id,
      name: (name || 'Hunter').slice(0, 14),
      team: team || 'PURPLE',
      hp: 100,
      score: 0
    };

    broadcastRoom(code);
  });

  // Triggered when a player lands a hit using MediaPipe detection
  socket.on('registerHit', ({ targetTeam }) => {
    const code = socket.data.roomCode;
    if (!code || !rooms[code]) return;

    const shooter = rooms[code].players[socket.id];
    if (!shooter || shooter.hp <= 0) return;

    // MVP Hit Logic: applies damage to an active opponent (in the same room)
    const enemies = Object.values(rooms[code].players).filter(
      (p) => p.id !== socket.id && p.hp > 0 && (!targetTeam || p.team === targetTeam)
    );

    if (enemies.length === 0) return;

    const target = enemies[0]; // Next version can add color-jersey/QR matching
    target.hp = Math.max(0, target.hp - 25);

    io.to(target.id).emit('tookDamage', { hp: target.hp, from: shooter.name });

    if (target.hp === 0) {
      shooter.score += 1;
      io.to(code).emit('killFeed', `${shooter.name} eliminated ${target.name}`);

      // Respawn target after 4 seconds
      setTimeout(() => {
        if (rooms[code] && rooms[code].players[target.id]) {
          rooms[code].players[target.id].hp = 100;
          io.to(target.id).emit('respawned');
          broadcastRoom(code);
        }
      }, 4000);
    }

    broadcastRoom(code);
  });

  socket.on('disconnect', () => {
    const code = socket.data.roomCode;
    if (code && rooms[code] && rooms[code].players[socket.id]) {
      delete rooms[code].players[socket.id];
      broadcastRoom(code);
      if (Object.keys(rooms[code].players).length === 0) {
        delete rooms[code];
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Light Wars AR server running on port ${PORT}`);
});
