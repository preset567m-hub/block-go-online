const fs = require("fs");
const path = require("path");
const http = require("http");
const express = require("express");
const { Server } = require("socket.io");

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "db.json");

const BLOCK_SIZE = 48;
const WORLD_MIN_X = -48;
const WORLD_MAX_X = 48;
const SURFACE_Y = 12;
const LAVA_START_Y = 31;
const MAX_Y = 36;

const BIOMES = new Set(["forest", "desert", "snow", "jungle", "magical"]);
const LOCK_TIER = {
  ruby_lock: { rank: 1, name: "Ruby Lock" },
  gold_lock: { rank: 2, name: "Gold Lock" },
  world_lock: { rank: 3, name: "World Lock" }
};
const PLACEABLE_BLOCKS = new Set(["dirt", "rock", "lava"]);

const db = {
  accounts: {}, // key: lowercased name -> { name, gender, custom, inventory, createdAt }
  worlds: {}    // key: worldName -> worldData
};

function createDefaultCustomization(gender = "male") {
  return {
    gender: gender === "female" ? "female" : "male",
    hairStyle: gender === "female" ? "long" : "messy",
    hairColor: "#451a03",
    outfit: "ranger",
    accessory: "scarf"
  };
}

function createDefaultInventory() {
  return {
    ruby_lock: 2,
    gold_lock: 2,
    world_lock: 3,
    dirt: 20,
    rock: 10,
    lava: 5,
    jacket: 1
  };
}

function normalizeInventory(inv) {
  const out = inv && typeof inv === "object" ? inv : createDefaultInventory();
  const defaults = createDefaultInventory();
  for (const [k, v] of Object.entries(defaults)) {
    if (!Number.isFinite(out[k])) out[k] = v;
  }
  return out;
}

function loadDB() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(DB_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
      if (parsed.accounts && typeof parsed.accounts === "object") db.accounts = parsed.accounts;
      if (parsed.worlds && typeof parsed.worlds === "object") db.worlds = parsed.worlds;
      console.log(`[DB] Loaded ${Object.keys(db.accounts).length} accounts, ${Object.keys(db.worlds).length} worlds.`);
    }
  } catch (err) {
    console.error("[DB] Failed to load db.json:", err.message);
  }
}

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
      const tmp = DB_FILE + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(db));
      fs.renameSync(tmp, DB_FILE);
    } catch (err) {
      console.error("[DB] Failed to save db.json:", err.message);
    }
  }, 500);
}

// Deterministic world generator matching block-go-v23.html
function pseudoHash(x, y) {
  const n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  const h = (n ^ (n >>> 13)) >>> 0;
  return (Math.imul(h, 1274126177) >>> 0) / 4294967296;
}

function strSeed(text) {
  const s = String(text);
  if (/^\d+$/.test(s)) return Number(s) >>> 0;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function mulberry(a) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateBiomeWorldData(name, ownerName, biomeKey) {
  const biome = BIOMES.has(biomeKey) ? biomeKey : "forest";
  const seedNum = strSeed(name.trim());
  const R = mulberry(seedNum);
  const ra = (a, b) => a + (b - a) * R();
  const sh = (x, y) => pseudoHash(x + (seedNum & 0xffff), y + (seedNum >>> 16));

  const vnoise = (x, y, salt) => {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = x - x0, fy = y - y0;
    const a = sh(x0 + salt, y0), b = sh(x0 + 1 + salt, y0);
    const c = sh(x0 + salt, y0 + 1), d = sh(x0 + 1 + salt, y0 + 1);
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };

  const rockScale = ra(0.28, 0.5);
  const lavaScale = ra(0.3, 0.55);
  const rockBias = ra(-0.04, 0.06);
  const rockDepth0 = 3;
  const lavaRows = MAX_Y - LAVA_START_Y + 1;
  const blocks = {};

  for (let x = WORLD_MIN_X; x <= WORLD_MAX_X; x++) {
    blocks[`${x},${SURFACE_Y}`] = "turf";
    for (let y = SURFACE_Y + 1; y <= MAX_Y; y++) {
      const depth = y - SURFACE_Y;
      let type = "dirt";
      if (depth >= rockDepth0) {
        const t = Math.max(0, Math.min(1, (depth - rockDepth0 + 1) / (LAVA_START_Y - SURFACE_Y - rockDepth0 + 1)));
        const pRock = 0.05 + 0.44 * Math.pow(t, 1.1) + rockBias;
        const n = vnoise(x * rockScale, y * rockScale * 1.15, 31) * 0.6 + sh(x, y + 101) * 0.4;
        if (n < pRock) type = "rock";
      }
      if (y >= LAVA_START_Y) {
        const u = (y - LAVA_START_Y + 1) / lavaRows;
        const pLava = Math.min(0.42, 0.06 + 0.38 * Math.pow(u, 1.1));
        const n2 = vnoise(x * lavaScale, y * lavaScale * 1.3, 977) * 0.3 + sh(x, y + 555) * 0.7;
        if (n2 < pLava) type = "lava";
        else if (type !== "rock" && sh(x, y + 7) < 0.3 + 0.2 * u) type = "rock";
      }
      blocks[`${x},${y}`] = type;
    }
  }

  return {
    name: name.trim(),
    seed: name.trim(),
    owner: ownerName,
    biome,
    blocks,
    props: {},
    trees: [],
    door: { gx: 0, gy: SURFACE_Y - 1 },
    lock: null,
    visits: 0,
    visitedBy: [],
    createdAt: Date.now(),
    decorClean: true,
    ver: 23
  };
}

function canModifyWorld(w, accountName) {
  if (!w || !w.lock) return true;
  return Boolean(accountName && w.lock.owner === accountName);
}

function isWhiteDoorAt(w, gx, gy) {
  return Boolean(w && w.door && w.door.gx === gx && w.door.gy === gy);
}

function isValidTileCoord(gx, gy) {
  return Number.isInteger(gx) && Number.isInteger(gy) && gx >= WORLD_MIN_X && gx <= WORLD_MAX_X && gy >= 0 && gy <= MAX_Y;
}

loadDB();

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" }
});

app.use(express.static(path.join(__dirname, "public")));
app.get("/health", (_req, res) => {
  res.json({ ok: true, worlds: Object.keys(db.worlds).length, online: io.engine.clientsCount });
});

// Track active players per world: worldName -> Map<socketId, playerObj>
const worldPlayers = new Map();
const SERVER_START_MS = Date.now();
function getSharedTimeOfDay() {
  const elapsedSec = (Date.now() - SERVER_START_MS) / 1000;
  return (0.28 + elapsedSec / 90) % 1;
}

function getWorldOnlineCount(worldName) {
  const m = worldPlayers.get(worldName);
  return m ? m.size : 0;
}

function getWorldsSummary() {
  return Object.values(db.worlds).map((w) => ({
    name: w.name,
    owner: w.owner,
    biome: w.biome || "forest",
    visits: w.visits || 1,
    visitedBy: Array.isArray(w.visitedBy) ? w.visitedBy : [],
    lock: w.lock || null,
    onlineCount: getWorldOnlineCount(w.name)
  }));
}

function leaveCurrentWorld(socket) {
  const wName = socket.data.worldName;
  if (!wName) return;
  socket.leave("world:" + wName);
  const m = worldPlayers.get(wName);
  if (m) {
    m.delete(socket.id);
    if (m.size === 0) worldPlayers.delete(wName);
  }
  socket.to("world:" + wName).emit("player:left", { id: socket.id });
  socket.data.worldName = null;
  io.emit("worlds:sync", getWorldsSummary());
}

io.on("connection", (socket) => {
  socket.data.accountKey = null;
  socket.data.worldName = null;

  socket.on("auth:login", (payload = {}, cb) => {
    const rawName = String(payload.name || "").trim().slice(0, 18);
    if (!rawName) {
      if (typeof cb === "function") cb({ ok: false, error: "Nama akun wajib diisi." });
      return;
    }
    const key = rawName.toLowerCase();
    const gender = payload.gender === "female" ? "female" : "male";
    let acc = db.accounts[key];
    if (!acc) {
      acc = {
        name: rawName,
        gender,
        inventory: createDefaultInventory(),
        custom: payload.custom && typeof payload.custom === "object"
          ? { ...createDefaultCustomization(gender), ...payload.custom, gender }
          : createDefaultCustomization(gender),
        createdAt: Date.now()
      };
      db.accounts[key] = acc;
    } else {
      acc.inventory = normalizeInventory(acc.inventory);
      if (!acc.custom) acc.custom = createDefaultCustomization(acc.gender || gender);
      if (payload.gender === "male" || payload.gender === "female") {
        acc.gender = payload.gender;
        acc.custom.gender = payload.gender;
      }
    }
    socket.data.accountKey = key;
    scheduleSave();

    if (typeof cb === "function") {
      cb({
        ok: true,
        account: acc,
        worlds: getWorldsSummary()
      });
    }
  });

  socket.on("custom:update", (payload = {}) => {
    const acc = db.accounts[socket.data.accountKey];
    if (!acc) return;
    const gender = payload.gender === "female" ? "female" : (payload.gender === "male" ? "male" : acc.gender);
    acc.gender = gender;
    acc.custom = {
      ...createDefaultCustomization(gender),
      ...(acc.custom || {}),
      ...(payload.custom || {}),
      gender
    };
    scheduleSave();

    const wName = socket.data.worldName;
    if (wName && worldPlayers.has(wName)) {
      const p = worldPlayers.get(wName).get(socket.id);
      if (p) {
        p.custom = acc.custom;
        socket.to("world:" + wName).emit("player:customUpdated", { id: socket.id, custom: acc.custom });
      }
    }
  });

  socket.on("worlds:list", (cb) => {
    if (typeof cb === "function") cb({ ok: true, worlds: getWorldsSummary() });
  });

  socket.on("world:join", (payload = {}, cb) => {
    let acc = db.accounts[socket.data.accountKey];
    if (!acc && payload.accountName) {
      const rawName = String(payload.accountName).trim().slice(0, 18);
      if (rawName) {
        const key = rawName.toLowerCase();
        const gender = payload.gender === "female" ? "female" : "male";
        acc = db.accounts[key] || {
          name: rawName,
          gender,
          inventory: createDefaultInventory(),
          custom: createDefaultCustomization(gender),
          createdAt: Date.now()
        };
        db.accounts[key] = acc;
        socket.data.accountKey = key;
      }
    }
    if (!acc) {
      if (typeof cb === "function") cb({ ok: false, error: "Silakan login akun dulu." });
      return;
    }
    const worldName = String(payload.worldName || "").trim().slice(0, 24).toUpperCase();
    if (!worldName) {
      if (typeof cb === "function") cb({ ok: false, error: "Nama world tidak valid." });
      return;
    }

    leaveCurrentWorld(socket);

    let w = db.worlds[worldName];
    if (!w) {
      w = generateBiomeWorldData(worldName, acc.name, payload.biome);
      db.worlds[worldName] = w;
    }
    if (!Array.isArray(w.visitedBy)) w.visitedBy = [];
    if (!w.visitedBy.includes(acc.name)) w.visitedBy.push(acc.name);
    w.visits = (w.visits || 0) + 1;
    scheduleSave();

    socket.data.worldName = worldName;
    socket.join("world:" + worldName);

    if (!worldPlayers.has(worldName)) worldPlayers.set(worldName, new Map());
    const door = w.door || { gx: 0, gy: SURFACE_Y - 1 };
    const playerInfo = {
      id: socket.id,
      name: acc.name,
      x: (door.gx - 1.5) * BLOCK_SIZE,
      y: (SURFACE_Y - 1) * BLOCK_SIZE,
      vx: 0,
      vy: 0,
      facing: 1,
      onGround: false,
      climbing: false,
      actionType: null,
      actionTimer: 0,
      punchTimer: 0,
      landTimer: 0,
      landHard: false,
      jacket: Boolean(payload.jacket),
      custom: acc.custom || createDefaultCustomization(acc.gender)
    };
    worldPlayers.get(worldName).set(socket.id, playerInfo);

    const others = [];
    for (const [sid, p] of worldPlayers.get(worldName).entries()) {
      if (sid !== socket.id) others.push(p);
    }

    socket.to("world:" + worldName).emit("player:joined", playerInfo);
    io.emit("worlds:sync", getWorldsSummary());

    if (typeof cb === "function") {
      cb({
        ok: true,
        world: w,
        players: others,
        timeOfDay: getSharedTimeOfDay()
      });
    }
  });

  socket.on("world:leave", () => {
    leaveCurrentWorld(socket);
  });

  socket.on("player:move", (payload = {}) => {
    const wName = socket.data.worldName;
    if (!wName || !worldPlayers.has(wName)) return;
    const p = worldPlayers.get(wName).get(socket.id);
    if (!p) return;

    if (Number.isFinite(payload.x)) p.x = payload.x;
    if (Number.isFinite(payload.y)) p.y = payload.y;
    if (Number.isFinite(payload.vx)) p.vx = payload.vx;
    if (Number.isFinite(payload.vy)) p.vy = payload.vy;
    p.facing = payload.facing === -1 ? -1 : 1;
    p.onGround = Boolean(payload.onGround);
    p.climbing = Boolean(payload.climbing);
    p.actionType = typeof payload.actionType === "string" ? payload.actionType : null;
    p.actionTimer = Number.isFinite(payload.actionTimer) ? payload.actionTimer : 0;
    p.punchTimer = Number.isFinite(payload.punchTimer) ? payload.punchTimer : 0;
    p.landTimer = Number.isFinite(payload.landTimer) ? payload.landTimer : 0;
    p.landHard = Boolean(payload.landHard);
    p.jacket = Boolean(payload.jacket);

    socket.to("world:" + wName).emit("player:moved", {
      id: socket.id,
      name: p.name,
      custom: p.custom,
      x: p.x,
      y: p.y,
      vx: p.vx,
      vy: p.vy,
      facing: p.facing,
      onGround: p.onGround,
      climbing: p.climbing,
      actionType: p.actionType,
      actionTimer: p.actionTimer,
      punchTimer: p.punchTimer,
      landTimer: p.landTimer,
      landHard: p.landHard,
      jacket: p.jacket
    });
  });

  socket.on("world:placeBlock", (payload = {}, cb) => {
    const acc = db.accounts[socket.data.accountKey];
    const w = db.worlds[socket.data.worldName];
    if (!acc || !w) return;

    const gx = Number(payload.gx), gy = Number(payload.gy);
    const blockType = String(payload.blockType || "");
    if (!isValidTileCoord(gx, gy) || !PLACEABLE_BLOCKS.has(blockType)) {
      if (typeof cb === "function") cb({ ok: false, error: "Koordinat atau tipe block tidak valid." });
      return;
    }
    if (!canModifyWorld(w, acc.name)) {
      if (typeof cb === "function") cb({ ok: false, error: "World terkunci! Kamu tidak bisa memasang block di sini." });
      return;
    }
    const inv = normalizeInventory(acc.inventory);
    if ((inv[blockType] || 0) <= 0) {
      if (typeof cb === "function") cb({ ok: false, error: `Stok ${blockType} habis!` });
      return;
    }
    const key = `${gx},${gy}`;
    if (w.blocks[key] || isWhiteDoorAt(w, gx, gy) || w.props?.[key]) {
      if (typeof cb === "function") cb({ ok: false, error: "Tempat ini sudah terisi!" });
      return;
    }
    const adjacent = [`${gx - 1},${gy}`, `${gx + 1},${gy}`, `${gx},${gy - 1}`, `${gx},${gy + 1}`].some(k => Boolean(w.blocks[k]));
    if (!adjacent) {
      if (typeof cb === "function") cb({ ok: false, error: "Pasang block di sebelah block lain!" });
      return;
    }

    w.blocks[key] = blockType;
    inv[blockType] -= 1;
    scheduleSave();

    io.to("world:" + w.name).emit("world:blockUpdated", { gx, gy, blockType, by: acc.name });
    socket.emit("account:inventory", inv);
    if (typeof cb === "function") cb({ ok: true, inventory: inv });
  });

  socket.on("world:breakTile", (payload = {}, cb) => {
    const acc = db.accounts[socket.data.accountKey];
    const w = db.worlds[socket.data.worldName];
    if (!acc || !w) return;

    const gx = Number(payload.gx), gy = Number(payload.gy);
    if (!isValidTileCoord(gx, gy) || isWhiteDoorAt(w, gx, gy)) return;
    if (!canModifyWorld(w, acc.name)) {
      if (typeof cb === "function") cb({ ok: false, error: "World terkunci! Kamu tidak bisa menghancurkan blok." });
      return;
    }

    const key = `${gx},${gy}`;
    const inv = normalizeInventory(acc.inventory);

    if (w.props && w.props[key] && !w.blocks[key]) {
      delete w.props[key];
      scheduleSave();
      io.to("world:" + w.name).emit("world:propRemoved", { gx, gy, by: acc.name });
      if (typeof cb === "function") cb({ ok: true, kind: "prop", inventory: inv });
      return;
    }

    const blockType = w.blocks[key];
    if (!blockType) return;

    delete w.blocks[key];
    if (w.props) delete w.props[key];
    if (blockType === "dirt" || blockType === "turf" || blockType === "rock" || blockType === "lava") {
      const minedItem = blockType === "turf" ? "dirt" : blockType;
      inv[minedItem] = (inv[minedItem] || 0) + 1;
    }
    scheduleSave();

    io.to("world:" + w.name).emit("world:blockRemoved", { gx, gy, oldType: blockType, by: acc.name });
    socket.emit("account:inventory", inv);
    if (typeof cb === "function") cb({ ok: true, kind: "block", oldType: blockType, inventory: inv });
  });

  socket.on("world:placeLock", (payload = {}, cb) => {
    const acc = db.accounts[socket.data.accountKey];
    const w = db.worlds[socket.data.worldName];
    if (!acc || !w) return;

    const gx = Number(payload.gx), gy = Number(payload.gy);
    const lockType = String(payload.lockType || "");
    const tier = LOCK_TIER[lockType];
    if (!tier || !isValidTileCoord(gx, gy)) return;

    if (w.lock) {
      if (typeof cb === "function") cb({ ok: false, error: `World sudah dikunci oleh ${w.lock.owner}!` });
      return;
    }
    const blockAt = w.blocks[`${gx},${gy}`];
    if (isWhiteDoorAt(w, gx, gy) || blockAt === "lava") {
      if (typeof cb === "function") cb({ ok: false, error: "Tidak bisa memasang lock di area pintu atau lava!" });
      return;
    }
    const inv = normalizeInventory(acc.inventory);
    if ((inv[lockType] || 0) <= 0) {
      if (typeof cb === "function") cb({ ok: false, error: `Stok ${tier.name} habis!` });
      return;
    }

    inv[lockType] -= 1;
    w.lock = { type: lockType, owner: acc.name, gx, gy };
    scheduleSave();

    io.to("world:" + w.name).emit("world:lockUpdated", { lock: w.lock, by: acc.name });
    io.emit("worlds:sync", getWorldsSummary());
    socket.emit("account:inventory", inv);
    if (typeof cb === "function") cb({ ok: true, lock: w.lock, inventory: inv });
  });

  socket.on("world:reclaimLock", (payload = {}, cb) => {
    const acc = db.accounts[socket.data.accountKey];
    const w = db.worlds[socket.data.worldName];
    if (!acc || !w || !w.lock) return;

    const gx = Number(payload.gx), gy = Number(payload.gy);
    if (w.lock.owner !== acc.name) {
      if (typeof cb === "function") cb({ ok: false, error: `Hanya pemilik lock (${w.lock.owner}) yang bisa mencabut lock ini!` });
      return;
    }
    if (w.lock.gx !== gx || w.lock.gy !== gy) {
      if (typeof cb === "function") cb({ ok: false, error: "Klik tepat pada posisi Lock yang terpasang!" });
      return;
    }

    const lockType = w.lock.type;
    const inv = normalizeInventory(acc.inventory);
    inv[lockType] = (inv[lockType] || 0) + 1;
    w.lock = null;
    scheduleSave();

    io.to("world:" + w.name).emit("world:lockUpdated", { lock: null, reclaimedType: lockType, by: acc.name });
    socket.emit("account:inventory", inv);
    if (typeof cb === "function") cb({ ok: true, reclaimedType: lockType, inventory: inv });
  });

  socket.on("chat:send", (payload = {}) => {
    const acc = db.accounts[socket.data.accountKey];
    const wName = socket.data.worldName;
    if (!acc || !wName) return;
    const text = String(payload.text || "").trim().slice(0, 120);
    if (!text) return;

    io.to("world:" + wName).emit("chat:message", {
      id: socket.id,
      name: acc.name,
      text,
      ts: Date.now()
    });
  });

  socket.on("disconnect", () => {
    leaveCurrentWorld(socket);
  });
});

server.listen(PORT, () => {
  console.log(`Block Go Multiplayer server running at http://localhost:${PORT}`);
});