import { WebSocket, WebSocketServer } from 'ws';
import { v4 as uuidv4 } from 'uuid';
import { shuffle } from 'lodash';

// Types for players and rooms
interface Player {
  id: string;
  name: string;
  socket: WebSocket;
}

class Room {
  players: Player[] = [];
  onlyHostHasPermissions: boolean = false;
  roundNumber: number = -1;

  constructor(readonly host: WebSocket, readonly advanced: boolean) {}

  getNextName() {
    return `Гость ${this.players.length + 1}`;
  }
}

type Color = 'red' | 'blue' | 'gray';

interface Role {
  color: Color;
  name?: string;
  description?: string;
}

type generateRoles = (players: number, burying: 'yes' | 'no') => Role[];

interface RoundsSetup {
  // roundTimers: [number, number, number, number | null, number | null];
  rounds: {
    timer: number;
    hostages: number;
  }[];
}

const ROUND_SETUPS: {
  minPlayers: number;
  setup: RoundsSetup;
}[] = [
  {
    minPlayers: 6,
    setup: {
      rounds: [
        { timer: 3 * 60, hostages: 1 },
        { timer: 2 * 60, hostages: 1 },
        { timer: 1 * 60, hostages: 1 },
      ],
    },
  },
  {
    minPlayers: 11,
    setup: {
      rounds: [
        { timer: 5 * 60, hostages: 2 },
        { timer: 4 * 60, hostages: 2 },
        { timer: 3 * 60, hostages: 1 },
        { timer: 2 * 60, hostages: 1 },
        { timer: 1 * 60, hostages: 1 },
      ],
    },
  },
  {
    minPlayers: 14,
    setup: {
      rounds: [
        { timer: 5 * 60, hostages: 3 },
        { timer: 4 * 60, hostages: 2 },
        { timer: 3 * 60, hostages: 2 },
        { timer: 2 * 60, hostages: 1 },
        { timer: 1 * 60, hostages: 1 },
      ],
    },
  },
  {
    minPlayers: 18,
    setup: {
      rounds: [
        { timer: 5 * 60, hostages: 4 },
        { timer: 4 * 60, hostages: 3 },
        { timer: 3 * 60, hostages: 2 },
        { timer: 2 * 60, hostages: 1 },
        { timer: 1 * 60, hostages: 1 },
      ],
    },
  },
  {
    minPlayers: 22,
    setup: {
      rounds: [
        { timer: 5 * 60, hostages: 5 },
        { timer: 4 * 60, hostages: 4 },
        { timer: 3 * 60, hostages: 3 },
        { timer: 2 * 60, hostages: 2 },
        { timer: 1 * 60, hostages: 1 },
      ],
    },
  },
];

function getRoundSetup(players: number, rounds: number): RoundsSetup {
  let roundIndex = 0;
  while (
    roundIndex < ROUND_SETUPS.length - 1 &&
    ROUND_SETUPS[roundIndex + 1].minPlayers <= players
  ) {
    roundIndex++;
  }
  const setup = ROUND_SETUPS[roundIndex].setup;
  return {
    rounds: setup.rounds.slice(-rounds),
  };
}

const ROLES: Record<string, Role> = {
  Blue: {
    color: 'blue',
  },
  Red: {
    color: 'red',
  },
  President: {
    color: 'blue',
    name: 'Президент',
  },
  Bomber: {
    color: 'red',
    name: 'Бомбер',
  },
  Gambler: {
    color: 'gray',
    name: 'Гадалка',
    description:
      'У тебя нет необходимости придерживаться какой-либо команды. Но в конце игры тебе придется угадать, какая из команд победила. Угадаешь - победил.',
  },
};

const getMinPlayers = (room: Room): number => {
  return 3;
};

const generateBaseRoles: generateRoles = (players, burying) => {
  if (players < 3) throw Error();
  const roles: Role[] = [ROLES.President, ROLES.Bomber];
  if (players % 2) {
    roles.push(ROLES.Gambler);
  }
  let agentPairs = (players - roles.length) / 2;
  while (agentPairs--) {
    roles.push(ROLES.Blue, ROLES.Red);
  }
  return shuffle(roles);
};

// Map roomId to Room
const rooms = new Map<string, Room>();

// Helper to send JSON messages
function sendMessage(socket: WebSocket, type: string, data: any) {
  socket.send(JSON.stringify({ type, ...data }));
}

// Broadcast updated player list to host and players
function broadcastPlayers(room: Room) {
  const playersList = room.players.map(({ id, name }) => ({ id, name }));
  sendMessage(room.host, 'players-update', { players: playersList });
  room.players.forEach((player) =>
    sendMessage(player.socket, 'players-update', { players: playersList })
  );
}

function getRoomId(minValue: number = 1000, maxValue: number = 9999): string {
  return String(Math.floor(Math.random() * (maxValue - minValue)) + minValue);
}

const wss = new WebSocketServer({ port: 8080 });

wss.on('connection', (ws: WebSocket) => {
  console.log('connection');
  ws.on('message', (message) => {
    try {
      const { type, payload } = JSON.parse(message.toString());

      switch (type) {
        case 'create-room': {
          console.log('create-room');
          let roomId: string = getRoomId();
          const { advanced, playerName } = payload;
          while (rooms[roomId]) {
            roomId = getRoomId();
          }
          const room = new Room(ws, advanced);
          rooms.set(roomId, room);
          (ws as any).roomId = roomId;
          (ws as any).isHost = true;

          if (playerName === null) {
            sendMessage(ws, 'room-created', { roomId });
          } else {
            const player: Player = {
              id: uuidv4(),
              name: playerName,
              socket: ws,
            };
            room.players.push(player);
            (ws as any).playerId = player.id;
            sendMessage(ws, 'room-created', {
              roomId,
              playerId: player.id,
              playerName: player.name,
            });
            broadcastPlayers(room);
          }
          break;
        }

        case 'join-room': {
          console.log('join-room');
          const { roomId, playerName = null } = payload;
          const room = rooms.get(roomId);
          if (!room) {
            sendMessage(ws, 'error', { message: 'Room does not exist' });
            return;
          }
          const player: Player = {
            id: uuidv4(),
            name: playerName ?? room.getNextName(),
            socket: ws,
          };
          room.players.push(player);
          (ws as any).roomId = roomId;
          (ws as any).playerId = player.id;
          sendMessage(ws, 'joined-room', {
            roomId,
            playerId: player.id,
            playerName: player.name,
          });
          broadcastPlayers(room);
          break;
        }

        case 'update-player': {
          console.log('update-player');
          const { roomId, playerId, playerName } = payload;
          const room = rooms.get(roomId);
          if (!room) {
            sendMessage(ws, 'error', { message: 'Room does not exist' });
            return;
          }
          const player = room.players.find((player) => player.id === playerId);
          if (!player) {
            sendMessage(ws, 'error', { message: 'Player does not exist' });
            return;
          }

          player.name = playerName;

          (ws as any).roomId = roomId;
          (ws as any).playerId = player.id;
          broadcastPlayers(room);
          break;
        }

        case 'stop-game': {
          console.log('stop-game');
          const roomId = (ws as any).roomId;
          const room = rooms.get(roomId);
          if (!room) {
            sendMessage(ws, 'error', { message: 'No room found' });
            return;
          }
          if (room.onlyHostHasPermissions && ws !== room.host) {
            sendMessage(ws, 'error', { message: 'Only host can stop game' });
            return;
          }

          for (let i = 0; i < room.players.length; i++) {
            sendMessage(room.players[i].socket, 'game-stop', {});
          }

          break;
        }

        case 'restart-game': {
          console.log('restart-game');
          const roomId = (ws as any).roomId;
          const room = rooms.get(roomId);
          if (!room) {
            sendMessage(ws, 'error', { message: 'No room found' });
            return;
          }
          if (room.onlyHostHasPermissions && ws !== room.host) {
            sendMessage(ws, 'error', { message: 'Only host can start game' });
            return;
          }

          const minPlayers = getMinPlayers(room);
          if (room.players.length < minPlayers) {
            sendMessage(ws, 'error', {
              message: `Too less players (${room.players.length}), required at least: ${minPlayers}`,
            });
            return;
          }

          const roles = generateBaseRoles(room.players.length, 'yes');
          const setup = getRoundSetup(room.players.length, 3);

          for (let i = 0; i < room.players.length; i++) {
            const role = roles[i];
            sendMessage(room.players[i].socket, 'secret-role', { role, setup });
          }
          sendMessage(room.host, 'game-started', { setup });

          break;
        }

        case 'start-game': {
          console.log('start-game');
          const roomId = (ws as any).roomId;
          const room = rooms.get(roomId);
          if (!room) {
            sendMessage(ws, 'error', { message: 'No room found' });
            return;
          }
          if (room.onlyHostHasPermissions && ws !== room.host) {
            sendMessage(ws, 'error', { message: 'Only host can start game' });
            return;
          }

          const minPlayers = getMinPlayers(room);
          if (room.players.length < minPlayers) {
            sendMessage(ws, 'error', {
              message: `Too less players (${room.players.length}), required at least: ${minPlayers}`,
            });
            return;
          }

          const roles = generateBaseRoles(room.players.length, 'yes');
          const setup = getRoundSetup(room.players.length, 3);

          for (let i = 0; i < room.players.length; i++) {
            const role = roles[i];
            sendMessage(room.players[i].socket, 'secret-role', { role, setup });
          }
          sendMessage(room.host, 'game-started', { setup });
          break;
        }

        case 'start-timer': {
          console.log('start-timer');
          const roomId = (ws as any).roomId;
          const room = rooms.get(roomId);
          if (!room) {
            sendMessage(ws, 'error', { message: 'No room found' });
            return;
          }
          if (room.onlyHostHasPermissions && ws !== room.host) {
            sendMessage(ws, 'error', { message: 'Only host can start timer' });
            return;
          }

          room.roundNumber++;

          for (let i = 0; i < room.players.length; i++) {
            sendMessage(room.players[i].socket, 'timer-start', {
              roundNumber: room.roundNumber,
            });
          }
          break;
        }

        default:
          sendMessage(ws, 'error', { message: 'Unknown message type' });
      }
    } catch (e) {
      sendMessage(ws, 'error', { message: 'Invalid message format' });
    }
  });

  ws.on('close', () => {
    const roomId = (ws as any).roomId;
    if (!roomId) return;

    const room = rooms.get(roomId);
    if (!room) return;

    if ((ws as any).isHost) {
      // Inform players and delete room if host disconnects
      room.players.forEach((p) => sendMessage(p.socket, 'room-closed', {}));
      rooms.delete(roomId);
    } else {
      room.players = room.players.filter((p) => p.socket !== ws);
      broadcastPlayers(room);
    }
  });
});

console.log('TypeScript WebSocket server running on ws://localhost:8080');
