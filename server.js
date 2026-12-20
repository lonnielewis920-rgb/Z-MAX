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

const rooms = {};
const MAX_HP = 1000;

function broadcastRoom(code) {
  if (!rooms[code]) return;
  io.to(code).emit('roomUpdate', {
    roomCode: code,
    players: Object.values(rooms[code].players)
  });
}

// Auto-regen: +80 HP every 7 seconds without taking a hit
setInterval(() => {
  const now = Date.now();
  for (const code of Object.keys(rooms)) {
    let changed = false;
    for (const p of Object.values(rooms[code].players)) {
      if (p.hp > 0 && p.hp < MAX_HP && now - p.lastHitAt >= 7000) {
        p.hp = Math.min(MAX_HP, p.hp + 80);
        p.lastHitAt = now;
        io.to(p.id).emit('hpSync', { hp: p.hp, healed: true });
        changed = true;
      }
    }
    if (changed) broadcastRoom(code);
  }
}, 1000);

io.on('connection', (socket) => {
  socket.on('joinRoom', ({ roomCode, name, team }) => {
    const code = (roomCode || 'AR01').toUpperCase().trim();
    if (!rooms[code]) rooms[code] = { players: {}, matchOver: false };

    socket.join(code);
    socket.data.roomCode = code;

    rooms[code].players[socket.id] = {
      id: socket.id,
      name: (name || 'Hunter').slice(0, 14),
      team: team || 'PURPLE',
      hp: MAX_HP,
      score: 0,
      lastHitAt: Date.now()
    };

    rooms[code].matchOver = false;
    broadcastRoom(code);
  });

  socket.on('registerHit', ({ damage, weapon }) => {
    const code = socket.data.roomCode;
    if (!code || !rooms[code] || rooms[code].matchOver) return;

    const shooter = rooms[code].players[socket.id];
    if (!shooter || shooter.hp <= 0) return;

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
    const dmg = Math.min(500, Math.max(10, Number(damage) || 50));
    target.hp = Math.max(0, target.hp - dmg);
    target.lastHitAt = Date.now();

    io.to(target.id).emit('tookDamage', { hp: target.hp, from: shooter.name, dmg, weapon });
    io.to(target.id).emit('hpSync', { hp: target.hp, healed: false });

    if (target.hp === 0) {
      shooter.score += 1;
      rooms[code].matchOver = true;
      io.to(shooter.id).emit('matchResult', { result: 'VICTORY', opponent: target.name });
      io.to(target.id).emit('matchResult', { result: 'DEFEAT', opponent: shooter.name });
    }

    broadcastRoom(code);
  });

  socket.on('rematch', () => {
    const code = socket.data.roomCode;
    if (!code || !rooms[code]) return;
    rooms[code].matchOver = false;
    for (const p of Object.values(rooms[code].players)) {
      p.hp = MAX_HP;
      p.lastHitAt = Date.now();
      io.to(p.id).emit('hpSync', { hp: MAX_HP, healed: false });
    }
    io.to(code).emit('matchReset');
    broadcastRoom(code);
  });

  socket.on('disconnect', () => {
    const code = socket.data.roomCode;
    if (code && rooms[code] && rooms[code].players[socket.id]) {
      delete rooms[code].players[socket.id];
      broadcastRoom(code);
      if (Object.keys(rooms[code].players).length === 0) delete rooms[code];
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Light Wars AR running on port', PORT));
