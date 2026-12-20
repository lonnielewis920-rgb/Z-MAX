const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  transports: ['websocket', 'polling']
});

app.use(express.static(path.join(__dirname, 'public')));

// In-memory rooms: { [roomCode]: { players: { [socketId]: { id, name, team, hp, score } } } }
const rooms = {};

function broadcastRoom(roomCode) {
  if (!rooms[roomCode]) return;
  const playersList = Object.values(rooms[roomCode].players);
  io.to(roomCode).emit('roomUpdate', {
    roomCode,
    players: playersList
  });
}

io.on('connection', (socket) => {
  console.log('Connected:', socket.id);

  socket.on('joinRoom', ({ roomCode, name, team }) => {
    const code = (roomCode || 'AR01').toUpperCase().trim();

    // Leave any previous room cleanly
    if (socket.data.roomCode && rooms[socket.data.roomCode]) {
      delete rooms[socket.data.roomCode].players[socket.id];
      socket.leave(socket.data.roomCode);
      broadcastRoom(socket.data.roomCode);
    }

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
    io.to(code).emit('killFeed', `${rooms[code].players[socket.id].name} joined ${code}`);
  });

  socket.on('registerHit', ({ damage }) => {
    const code = socket.data.roomCode;
    if (!code || !rooms[code]) return;

    const shooter = rooms[code].players[socket.id];
    if (!shooter || shooter.hp <= 0) return;

    // Target alive opponents on the opposite team (or anyone else if same team)
    let enemies = Object.values(rooms[code].players).filter(
      (p) => p.id !== socket.id && p.hp > 0 && p.team !== shooter.team
    );
    if (enemies.length === 0) {
      enemies = Object.values(rooms[code].players).filter(
        (p) => p.id !== socket.id && p.hp > 0
      );
    }
    if (enemies.length === 0) return;

    const target = enemies[0];
    const dmg = Math.min(100, Math.max(10, Number(damage) || 25));
    target.hp = Math.max(0, target.hp - dmg);

    io.to(target.id).emit('tookDamage', { hp: target.hp, from: shooter.name });

    if (target.hp === 0) {
      shooter.score += 1;
      io.to(code).emit('killFeed', `${shooter.name} eliminated ${target.name}`);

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
      const leftName = rooms[code].players[socket.id].name;
      delete rooms[code].players[socket.id];
      io.to(code).emit('killFeed', `${leftName} left the room`);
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
