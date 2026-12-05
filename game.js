/* ============================================================
   game.js — Nova Strike, a top-down space shooter
   Canvas rendering + vanilla JS game loop. No build step.
   ============================================================ */

(() => {
  "use strict";

  const SCORE_KEY = "novaStrike.highscores.v1";
  const MAX_SCORES = 10;

  /* ---------- canvas setup ---------- */

  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");
  let W = 0, H = 0, DPR = 1;

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.floor(W * DPR);
    canvas.height = Math.floor(H * DPR);
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  window.addEventListener("resize", resize);
  resize();

  /* ---------- tiny sound engine ---------- */

  let audioCtx = null;
  let muted = false;

  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
  }

  function beep(freq, dur, type, vol, slideTo) {
    if (muted || !audioCtx) return;
    const t0 = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type || "square";
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), t0 + dur);
    gain.gain.setValueAtTime(vol || 0.15, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + dur);
  }

  const sfx = {
    shoot: () => beep(760, 0.07, "square", 0.05, 420),
    hit: () => beep(140, 0.18, "sawtooth", 0.12, 60),
    explosion: () => beep(220, 0.32, "sawtooth", 0.16, 30),
    powerup: () => {
      beep(520, 0.09, "triangle", 0.12, 760);
      setTimeout(() => beep(760, 0.12, "triangle", 0.1, 1040), 70);
    },
    life: () => beep(180, 0.4, "sawtooth", 0.18, 40),
    wave: () => {
      beep(440, 0.12, "triangle", 0.1, 440);
      setTimeout(() => beep(660, 0.16, "triangle", 0.1, 660), 110);
    },
  };

  /* ---------- input ---------- */

  const keys = new Set();
  const pointer = { x: W / 2, y: H / 2, active: false, firing: false, hasMoved: false };

  const MOVE_KEYS = new Set([
    "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
    "KeyW", "KeyA", "KeyS", "KeyD",
  ]);

  window.addEventListener("keydown", (e) => {
    if (e.code === "Space") e.preventDefault();
    keys.add(e.code);
    if (e.code === "Escape" || e.code === "KeyP") togglePause();
  });
  window.addEventListener("keyup", (e) => keys.delete(e.code));

  function canvasPos(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  }

  canvas.addEventListener("pointermove", (e) => {
    const p = canvasPos(e.clientX, e.clientY);
    pointer.x = p.x;
    pointer.y = p.y;
    pointer.hasMoved = true;
  });
  canvas.addEventListener("pointerdown", (e) => {
    const p = canvasPos(e.clientX, e.clientY);
    pointer.x = p.x;
    pointer.y = p.y;
    pointer.hasMoved = true;
    pointer.firing = true;
    e.preventDefault();
  });
  window.addEventListener("pointerup", () => { pointer.firing = false; });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  function keyboardVector() {
    let x = 0, y = 0;
    if (keys.has("ArrowLeft") || keys.has("KeyA")) x -= 1;
    if (keys.has("ArrowRight") || keys.has("KeyD")) x += 1;
    if (keys.has("ArrowUp") || keys.has("KeyW")) y -= 1;
    if (keys.has("ArrowDown") || keys.has("KeyS")) y += 1;
    return { x, y, active: x !== 0 || y !== 0 };
  }

  /* ---------- starfield ---------- */

  const starLayers = [];
  function buildStars() {
    starLayers.length = 0;
    const layerDefs = [
      { count: 70, speed: 28, size: [0.6, 1.3], alpha: 0.5 },
      { count: 45, speed: 60, size: [1, 2], alpha: 0.75 },
      { count: 25, speed: 110, size: [1.4, 2.6], alpha: 1 },
    ];
    for (const def of layerDefs) {
      const stars = [];
      for (let i = 0; i < def.count; i++) {
        stars.push({
          x: Math.random() * W,
          y: Math.random() * H,
          r: def.size[0] + Math.random() * (def.size[1] - def.size[0]),
        });
      }
      starLayers.push({ stars, speed: def.speed, alpha: def.alpha });
    }
  }
  buildStars();

  function updateStars(dt) {
    for (const layer of starLayers) {
      for (const s of layer.stars) {
        s.y += layer.speed * dt;
        if (s.y > H) {
          s.y = -2;
          s.x = Math.random() * W;
        }
      }
    }
  }

  function drawStars() {
    ctx.save();
    for (const layer of starLayers) {
      ctx.fillStyle = `rgba(200, 230, 255, ${layer.alpha})`;
      for (const s of layer.stars) {
        ctx.globalAlpha = layer.alpha;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  /* ---------- game state ---------- */

  const game = {
    state: "start", // start | playing | paused | gameover
    score: 0,
    lives: 3,
    wave: 0,
    shakeTime: 0,
    shakeMag: 0,
  };

  let player = null;
  let bullets = [], enemyBullets = [], enemies = [], powerups = [], particles = [], popups = [], flashes = [];
  let waveQueue = [], waveSpawnTimer = 0, waveIntermission = 0, enemiesAliveOrQueued = 0;
  let powerupSpawnTimer = 10;
  let lastTime = 0;

  function resetGame() {
    player = {
      x: W / 2,
      y: H - 110,
      vx: 0,
      vy: 0,
      r: 15,
      baseSpeed: 420,
      baseAccel: 2600,
      invuln: 0,
      shootCd: 0,
      trail: 0,
      power: { multi: 0, shield: 0, speed: 0 },
    };
    bullets = [];
    enemyBullets = [];
    enemies = [];
    powerups = [];
    particles = [];
    popups = [];
    flashes = [];
    waveQueue = [];
    waveSpawnTimer = 0;
    waveIntermission = 1.2;
    enemiesAliveOrQueued = 0;
    powerupSpawnTimer = 10;

    game.score = 0;
    game.lives = 3;
    game.wave = 0;
    game.shakeTime = 0;
    updateHud();
  }

  /* ---------- enemy wave design ---------- */

  const ENEMY_TYPES = {
    drone: { r: 16, hp: 1, speed: [90, 130], score: 10, color: "#ff6b6b" },
    zigzag: { r: 14, hp: 1, speed: [110, 150], score: 15, color: "#ffb14d" },
    gunner: { r: 20, hp: 3, speed: [55, 85], score: 25, color: "#c87bff" },
    boss: { r: 50, hp: 0, speed: [35, 35], score: 300, color: "#ff4d9e" },
  };

  function startWave(n) {
    game.wave = n;
    waveIntermission = 0;
    showWaveBanner("WAVE " + n);
    sfx.wave();

    waveQueue = [];
    if (n % 5 === 0) {
      waveQueue.push({ type: "boss", hp: 50 + n * 6 });
      for (let i = 0; i < Math.min(3, Math.floor(n / 5)); i++) {
        waveQueue.push({ type: "drone" });
      }
    } else {
      const count = 6 + Math.floor(n * 1.6);
      for (let i = 0; i < count; i++) {
        const r = Math.random();
        let type = "drone";
        if (n >= 2 && r < 0.22) type = "gunner";
        else if (n >= 1 && r < 0.55) type = "zigzag";
        waveQueue.push({ type });
      }
    }
    enemiesAliveOrQueued = waveQueue.length;
    waveSpawnTimer = 0;
  }

  function spawnEnemyFromQueueEntry(entry) {
    const def = ENEMY_TYPES[entry.type];
    const speed = def.speed[0] + Math.random() * (def.speed[1] - def.speed[0]);
    const diffScale = 1 + game.wave * 0.035;
    const e = {
      type: entry.type,
      x: entry.type === "boss" ? W / 2 : 40 + Math.random() * (W - 80),
      y: entry.type === "boss" ? -70 : -30,
      vx: 0,
      vy: speed * diffScale,
      r: def.r,
      hp: entry.hp || def.hp,
      maxHp: entry.hp || def.hp,
      score: def.score,
      color: def.color,
      sineBase: Math.random() * Math.PI * 2,
      age: 0,
      fireTimer: 1 + Math.random(),
      dir: Math.random() < 0.5 ? -1 : 1,
    };
    if (entry.type === "boss") {
      e.vy = 0;
      e.targetY = 120;
      e.fireTimer = 1;
    }
    enemies.push(e);
  }

  function updateWaves(dt) {
    if (waveIntermission > 0) {
      waveIntermission -= dt;
      if (waveIntermission <= 0) startWave(game.wave + 1);
      return;
    }
    if (waveQueue.length > 0) {
      waveSpawnTimer -= dt;
      if (waveSpawnTimer <= 0) {
        spawnEnemyFromQueueEntry(waveQueue.shift());
        waveSpawnTimer = 0.45 + Math.random() * 0.4;
      }
    } else if (enemiesAliveOrQueued <= 0 && enemies.length === 0) {
      waveIntermission = 2.2;
    }
  }

  /* ---------- powerups ---------- */

  const POWER_DEFS = {
    multi: { color: "#ffd34d", dur: 8, label: "MULTI" },
    shield: { color: "#4df0ff", dur: 10, label: "SHIELD" },
    speed: { color: "#6bff7a", dur: 8, label: "SPEED" },
  };

  function spawnPowerup(x, y) {
    const types = Object.keys(POWER_DEFS);
    const type = types[Math.floor(Math.random() * types.length)];
    powerups.push({ x, y, type, vy: 70, r: 13, age: 0, life: 9 });
  }

  function applyPowerup(type) {
    const def = POWER_DEFS[type];
    player.power[type] = def.dur;
    sfx.powerup();
    addPopup(player.x, player.y - 30, def.label, def.color);
  }

  /* ---------- particles / popups / flashes ---------- */

  function addExplosion(x, y, color, count) {
    for (let i = 0; i < (count || 14); i++) {
      const a = Math.random() * Math.PI * 2;
      const speed = 60 + Math.random() * 220;
      particles.push({
        x, y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        life: 0.35 + Math.random() * 0.4,
        age: 0,
        r: 1.5 + Math.random() * 2.5,
        color: color || "#ffcf6b",
      });
    }
  }

  function addPopup(x, y, text, color) {
    popups.push({ x, y, text, color, age: 0, life: 0.9 });
  }

  function addMuzzleFlash(x, y, angle) {
    flashes.push({ x, y, angle, age: 0, life: 0.08 });
  }

  /* ---------- player ---------- */

  function updatePlayer(dt) {
    const kb = keyboardVector();
    const speedMul = player.power.speed > 0 ? 1.55 : 1;
    const speed = player.baseSpeed * speedMul;
    const accel = player.baseAccel * speedMul;

    if (kb.active) {
      const len = Math.hypot(kb.x, kb.y) || 1;
      const tx = (kb.x / len) * speed;
      const ty = (kb.y / len) * speed;
      player.vx += (tx - player.vx) * Math.min(1, accel * dt / speed);
      player.vy += (ty - player.vy) * Math.min(1, accel * dt / speed);
    } else if (pointer.hasMoved) {
      const dx = pointer.x - player.x;
      const dy = pointer.y - player.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 2) {
        const follow = Math.min(1, 9 * dt);
        player.vx = (dx / dt) * follow * 0.16 + player.vx * (1 - follow);
        player.vy = (dy / dt) * follow * 0.16 + player.vy * (1 - follow);
        const vlen = Math.hypot(player.vx, player.vy);
        if (vlen > speed) {
          player.vx = (player.vx / vlen) * speed;
          player.vy = (player.vy / vlen) * speed;
        }
      } else {
        player.vx *= 0.8;
        player.vy *= 0.8;
      }
    } else {
      player.vx *= Math.max(0, 1 - 10 * dt);
      player.vy *= Math.max(0, 1 - 10 * dt);
    }

    player.x += player.vx * dt;
    player.y += player.vy * dt;
    player.x = Math.max(player.r + 4, Math.min(W - player.r - 4, player.x));
    player.y = Math.max(player.r + 4, Math.min(H - player.r - 4, player.y));

    for (const k of Object.keys(player.power)) {
      if (player.power[k] > 0) player.power[k] = Math.max(0, player.power[k] - dt);
    }
    if (player.invuln > 0) player.invuln -= dt;

    player.shootCd -= dt;
    const wantsFire = keys.has("Space") || pointer.firing;
    if (wantsFire && player.shootCd <= 0) {
      fireBullets();
      player.shootCd = 0.14;
    }

    player.trail += dt;
  }

  function fireBullets() {
    sfx.shoot();
    const tipY = player.y - player.r;
    if (player.power.multi > 0) {
      const spread = [-0.32, 0, 0.32];
      for (const a of spread) {
        bullets.push({
          x: player.x + Math.sin(a) * 10,
          y: tipY,
          vx: Math.sin(a) * 260,
          vy: -700,
          r: 3.5,
        });
      }
      addMuzzleFlash(player.x - 10, tipY, -0.32);
      addMuzzleFlash(player.x, tipY, 0);
      addMuzzleFlash(player.x + 10, tipY, 0.32);
    } else {
      bullets.push({ x: player.x, y: tipY, vx: 0, vy: -760, r: 3.5 });
      addMuzzleFlash(player.x, tipY, 0);
    }
  }

  function hurtPlayer() {
    if (player.invuln > 0 || player.power.shield > 0) return false;
    game.lives -= 1;
    player.invuln = 1.6;
    sfx.hit();
    addExplosion(player.x, player.y, "#ff6b6b", 20);
    shake(0.3, 10);
    updateHud();
    if (game.lives <= 0) {
      gameOver();
    }
    return true;
  }

  function shake(time, mag) {
    game.shakeTime = Math.max(game.shakeTime, time);
    game.shakeMag = Math.max(game.shakeMag, mag);
  }

  /* ---------- bullets / enemies update ---------- */

  function updateBullets(dt) {
    for (const b of bullets) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
    }
    bullets = bullets.filter((b) => b.y > -20 && b.x > -20 && b.x < W + 20);

    for (const b of enemyBullets) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
    }
    enemyBullets = enemyBullets.filter((b) => b.y < H + 20 && b.y > -20 && b.x > -20 && b.x < W + 20);
  }

  function updateEnemies(dt) {
    for (const e of enemies) {
      e.age += dt;
      if (e.type === "drone") {
        e.x += Math.sin(e.age * 2 + e.sineBase) * 28 * dt;
        e.y += e.vy * dt;
      } else if (e.type === "zigzag") {
        e.x += Math.sin(e.age * 4 + e.sineBase) * 160 * dt;
        e.y += e.vy * dt;
      } else if (e.type === "gunner") {
        e.y += e.vy * dt * (e.y < H * 0.45 ? 1 : 0.15);
        e.x += Math.sin(e.age * 1.3 + e.sineBase) * 40 * dt;
        e.fireTimer -= dt;
        if (e.fireTimer <= 0 && e.y > 0) {
          fireEnemyBullet(e, 260);
          e.fireTimer = 1.6 + Math.random() * 0.8;
        }
      } else if (e.type === "boss") {
        if (e.y < e.targetY) {
          e.y += 60 * dt;
        } else {
          e.x += Math.sin(e.age * 0.8) * 90 * dt;
          e.x = Math.max(e.r + 10, Math.min(W - e.r - 10, e.x));
        }
        e.fireTimer -= dt;
        if (e.fireTimer <= 0 && e.y >= e.targetY - 5) {
          fireEnemyBurst(e, 3, 230);
          e.fireTimer = 1.1;
        }
      }
      e.x = Math.max(e.r, Math.min(W - e.r, e.x));
    }

    for (const e of enemies) {
      if (e.y - e.r > H + 20 && e.type !== "boss") {
        e.hp = -999; // let it get cleaned below without score
      }
    }

    const before = enemies.length;
    enemies = enemies.filter((e) => e.hp > -500);
    enemiesAliveOrQueued -= before - enemies.length;
  }

  function fireEnemyBullet(e, speed) {
    const dx = player.x - e.x;
    const dy = player.y - e.y;
    const len = Math.hypot(dx, dy) || 1;
    enemyBullets.push({
      x: e.x, y: e.y,
      vx: (dx / len) * speed,
      vy: (dy / len) * speed,
      r: 4,
    });
  }

  function fireEnemyBurst(e, count, speed) {
    const dx = player.x - e.x;
    const dy = player.y - e.y;
    const baseAngle = Math.atan2(dy, dx);
    const spread = 0.28;
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0 : (i / (count - 1)) * 2 - 1;
      const a = baseAngle + t * spread;
      enemyBullets.push({
        x: e.x, y: e.y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        r: 4.5,
      });
    }
  }

  /* ---------- powerup items update ---------- */

  function updatePowerupItems(dt) {
    for (const p of powerups) {
      p.y += p.vy * dt;
      p.age += dt;
    }
    powerups = powerups.filter((p) => p.age < p.life && p.y < H + 20);

    powerupSpawnTimer -= dt;
    if (powerupSpawnTimer <= 0 && game.state === "playing") {
      spawnPowerup(40 + Math.random() * (W - 80), -20);
      powerupSpawnTimer = 13 + Math.random() * 6;
    }
  }

  /* ---------- particles / popups update ---------- */

  function updateFx(dt) {
    for (const p of particles) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
    }
    particles = particles.filter((p) => p.age < p.life);

    for (const p of popups) {
      p.age += dt;
      p.y -= 26 * dt;
    }
    popups = popups.filter((p) => p.age < p.life);

    for (const f of flashes) f.age += dt;
    flashes = flashes.filter((f) => f.age < f.life);

    if (game.shakeTime > 0) game.shakeTime -= dt;
  }

  /* ---------- collisions ---------- */

  function dist2(ax, ay, bx, by) {
    const dx = ax - bx, dy = ay - by;
    return dx * dx + dy * dy;
  }

  function checkCollisions() {
    // player bullets vs enemies
    for (const b of bullets) {
      for (const e of enemies) {
        if (b.hit) continue;
        const rr = (b.r + e.r) * (b.r + e.r);
        if (dist2(b.x, b.y, e.x, e.y) < rr) {
          b.hit = true;
          e.hp -= 1;
          if (e.hp <= 0) killEnemy(e);
          break;
        }
      }
    }
    bullets = bullets.filter((b) => !b.hit);

    // player vs enemies
    for (const e of enemies) {
      const rr = (player.r + e.r) * (player.r + e.r);
      if (dist2(player.x, player.y, e.x, e.y) < rr) {
        if (player.power.shield > 0) {
          if (e.type !== "boss") killEnemy(e, true);
        } else {
          const hurt = hurtPlayer();
          if (hurt && e.type !== "boss") killEnemy(e, true);
        }
      }
    }

    // enemy bullets vs player
    for (const b of enemyBullets) {
      const rr = (player.r + b.r) * (player.r + b.r);
      if (dist2(player.x, player.y, b.x, b.y) < rr) {
        if (player.power.shield > 0) {
          b.hit = true;
        } else {
          if (hurtPlayer()) b.hit = true;
        }
      }
    }
    enemyBullets = enemyBullets.filter((b) => !b.hit);

    // player vs powerups
    for (const p of powerups) {
      const rr = (player.r + p.r) * (player.r + p.r);
      if (dist2(player.x, player.y, p.x, p.y) < rr) {
        p.collected = true;
        applyPowerup(p.type);
      }
    }
    powerups = powerups.filter((p) => !p.collected);
  }

  function killEnemy(e, silent) {
    e.hp = -999;
    if (!silent) {
      game.score += e.score;
      addPopup(e.x, e.y, "+" + e.score, "#bdf0ff");
      updateHud();
      if (Math.random() < (e.type === "boss" ? 1 : 0.1)) {
        spawnPowerup(e.x, e.y);
      }
    }
    addExplosion(e.x, e.y, e.color, e.type === "boss" ? 50 : 16);
    sfx.explosion();
    if (e.type === "boss") shake(0.5, 14);
    enemiesAliveOrQueued -= 1;
  }

  /* ---------- rendering ---------- */

  function drawShip(p) {
    const blinking = p.invuln > 0 && Math.floor(p.invuln * 14) % 2 === 0;
    if (blinking) return;

    ctx.save();
    ctx.translate(p.x, p.y);

    // engine glow
    const flicker = 0.6 + Math.sin(p.trail * 26) * 0.4;
    const grad = ctx.createRadialGradient(0, p.r + 2, 0, 0, p.r + 2, 16);
    grad.addColorStop(0, `rgba(120, 200, 255, ${0.55 * flicker})`);
    grad.addColorStop(1, "rgba(120, 200, 255, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, p.r + 2, 16, 0, Math.PI * 2);
    ctx.fill();

    ctx.shadowColor = "#7fe3ff";
    ctx.shadowBlur = 14;
    ctx.fillStyle = "#bfeeff";
    ctx.beginPath();
    ctx.moveTo(0, -p.r);
    ctx.lineTo(p.r * 0.85, p.r * 0.9);
    ctx.lineTo(0, p.r * 0.5);
    ctx.lineTo(-p.r * 0.85, p.r * 0.9);
    ctx.closePath();
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.fillStyle = "#39b6e8";
    ctx.beginPath();
    ctx.arc(0, -p.r * 0.1, p.r * 0.32, 0, Math.PI * 2);
    ctx.fill();

    if (p.power.shield > 0) {
      const pulse = 0.5 + 0.5 * Math.sin(p.trail * 6);
      ctx.strokeStyle = `rgba(77, 240, 255, ${0.5 + 0.3 * pulse})`;
      ctx.lineWidth = 2;
      ctx.shadowColor = "#4df0ff";
      ctx.shadowBlur = 16;
      ctx.beginPath();
      ctx.arc(0, 0, p.r + 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    ctx.restore();
  }

  function drawEnemy(e) {
    ctx.save();
    ctx.translate(e.x, e.y);
    ctx.shadowColor = e.color;
    ctx.shadowBlur = 10;
    ctx.fillStyle = e.color;

    if (e.type === "boss") {
      ctx.beginPath();
      ctx.moveTo(0, e.r);
      ctx.lineTo(e.r, -e.r * 0.4);
      ctx.lineTo(e.r * 0.5, -e.r);
      ctx.lineTo(-e.r * 0.5, -e.r);
      ctx.lineTo(-e.r, -e.r * 0.4);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(0, e.r);
      ctx.lineTo(e.r * 0.86, -e.r * 0.7);
      ctx.lineTo(0, -e.r * 0.25);
      ctx.lineTo(-e.r * 0.86, -e.r * 0.7);
      ctx.closePath();
      ctx.fill();
    }
    ctx.shadowBlur = 0;
    ctx.restore();

    if (e.maxHp > 1) {
      const w = e.r * 1.8;
      const pct = Math.max(0, e.hp / e.maxHp);
      ctx.fillStyle = "rgba(0,0,0,0.4)";
      ctx.fillRect(e.x - w / 2, e.y - e.r - 12, w, 4);
      ctx.fillStyle = pct > 0.5 ? "#6bff7a" : pct > 0.25 ? "#ffd34d" : "#ff6b6b";
      ctx.fillRect(e.x - w / 2, e.y - e.r - 12, w * pct, 4);
    }
  }

  function drawBullets() {
    ctx.save();
    ctx.shadowBlur = 8;
    ctx.shadowColor = "#9fe8ff";
    ctx.fillStyle = "#d8f7ff";
    for (const b of bullets) {
      ctx.beginPath();
      ctx.ellipse(b.x, b.y, b.r * 0.8, b.r * 1.8, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowColor = "#ff8f6b";
    ctx.fillStyle = "#ffcf9e";
    for (const b of enemyBullets) {
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawMuzzleFlashes() {
    for (const f of flashes) {
      const t = 1 - f.age / f.life;
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(f.angle);
      ctx.globalAlpha = t;
      ctx.fillStyle = "#fff6c8";
      ctx.shadowColor = "#ffd34d";
      ctx.shadowBlur = 16 * t;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-6, 14 * t);
      ctx.lineTo(6, 14 * t);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  function drawPowerups() {
    for (const p of powerups) {
      const def = POWER_DEFS[p.type];
      const blink = p.age > p.life - 2.5 && Math.floor(p.age * 8) % 2 === 0;
      if (blink) continue;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.age * 1.6);
      ctx.shadowColor = def.color;
      ctx.shadowBlur = 14;
      ctx.strokeStyle = def.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = (Math.PI / 2) * i;
        const px = Math.cos(a) * p.r;
        const py = Math.sin(a) * p.r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawParticles() {
    for (const p of particles) {
      const t = 1 - p.age / p.life;
      ctx.globalAlpha = Math.max(0, t);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * t, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawPopups() {
    ctx.save();
    ctx.font = "bold 13px 'Courier New', monospace";
    ctx.textAlign = "center";
    for (const p of popups) {
      const t = 1 - p.age / p.life;
      ctx.globalAlpha = Math.max(0, t);
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 8;
      ctx.fillText(p.text, p.x, p.y);
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function render() {
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#03060c";
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    if (game.shakeTime > 0) {
      const m = game.shakeMag * (game.shakeTime / 0.5);
      ctx.translate((Math.random() - 0.5) * m, (Math.random() - 0.5) * m);
    }

    drawStars();
    drawPowerups();
    for (const e of enemies) drawEnemy(e);
    drawBullets();
    drawMuzzleFlashes();
    drawParticles();
    if (game.state === "playing" || game.state === "paused") drawShip(player);
    drawPopups();

    ctx.restore();
  }

  /* ---------- hud ---------- */

  const hud = {
    score: document.getElementById("score-val"),
    best: document.getElementById("best-val"),
    lives: document.getElementById("lives"),
    waveBanner: document.getElementById("wave-banner"),
    powerupBar: document.getElementById("powerup-bar"),
  };

  function getScores() {
    try {
      return JSON.parse(localStorage.getItem(SCORE_KEY)) || [];
    } catch {
      return [];
    }
  }

  function bestScore() {
    const s = getScores();
    return s.length ? s[0].score : 0;
  }

  function updateHud() {
    hud.score.textContent = game.score;
    hud.best.textContent = Math.max(bestScore(), game.score);
    hud.lives.innerHTML = "";
    for (let i = 0; i < Math.max(0, game.lives); i++) {
      hud.lives.innerHTML += "🚀";
    }
  }

  let waveBannerTimer = 0;
  function showWaveBanner(text) {
    hud.waveBanner.textContent = text;
    hud.waveBanner.classList.remove("hidden");
    hud.waveBanner.style.opacity = "1";
    waveBannerTimer = 1.8;
  }

  function updateWaveBanner(dt) {
    if (waveBannerTimer > 0) {
      waveBannerTimer -= dt;
      if (waveBannerTimer <= 0.5) {
        hud.waveBanner.style.opacity = String(Math.max(0, waveBannerTimer / 0.5));
      }
      if (waveBannerTimer <= 0) hud.waveBanner.classList.add("hidden");
    }
  }

  function updatePowerupBar() {
    hud.powerupBar.innerHTML = "";
    for (const key of Object.keys(POWER_DEFS)) {
      const t = player.power[key];
      if (t > 0) {
        const def = POWER_DEFS[key];
        const pct = Math.max(0, Math.min(1, t / def.dur));
        const chip = document.createElement("div");
        chip.className = "powerup-chip " + key;
        chip.innerHTML =
          `<span class="chip-dot ${key}"></span>` +
          `<span class="chip-bar-track"><span class="chip-bar-fill" style="width:${pct * 100}%"></span></span>`;
        hud.powerupBar.appendChild(chip);
      }
    }
  }

  /* ---------- high scores UI ---------- */

  function renderHighscoreList(container, highlightIndex) {
    const scores = getScores();
    if (!scores.length) {
      container.innerHTML = '<div class="hs-title">NO SCORES YET — BE THE FIRST</div>';
      return;
    }
    let html = '<div class="hs-title">TOP PILOTS</div>';
    scores.forEach((s, i) => {
      const me = i === highlightIndex ? " me" : "";
      html += `<div class="hs-row${me}"><span class="hs-rank">${i + 1}.</span><span class="hs-name">${escapeHtml(s.name)}</span><span class="hs-score">${s.score}</span></div>`;
    });
    container.innerHTML = html;
  }

  function escapeHtml(str) {
    const d = document.createElement("div");
    d.textContent = str;
    return d.innerHTML;
  }

  function qualifiesForHighscore(score) {
    const scores = getScores();
    if (score <= 0) return false;
    if (scores.length < MAX_SCORES) return true;
    return score > scores[scores.length - 1].score;
  }

  function saveHighscore(name, score) {
    const scores = getScores();
    scores.push({ name: name.slice(0, 12) || "PILOT", score });
    scores.sort((a, b) => b.score - a.score);
    scores.length = Math.min(scores.length, MAX_SCORES);
    localStorage.setItem(SCORE_KEY, JSON.stringify(scores));
    return scores.findIndex((s) => s.score === score);
  }

  /* ---------- screens / state transitions ---------- */

  const screens = {
    start: document.getElementById("start-screen"),
    pause: document.getElementById("pause-screen"),
    gameover: document.getElementById("gameover-screen"),
  };

  function showScreen(name) {
    for (const k of Object.keys(screens)) {
      screens[k].classList.toggle("hidden", k !== name);
    }
    if (!name) {
      for (const k of Object.keys(screens)) screens[k].classList.add("hidden");
    }
  }

  function startGame() {
    ensureAudio();
    resetGame();
    game.state = "playing";
    showScreen(null);
    startWave(1);
  }

  function togglePause() {
    if (game.state === "playing") {
      game.state = "paused";
      showScreen("pause");
    } else if (game.state === "paused") {
      game.state = "playing";
      showScreen(null);
    }
  }

  function gameOver() {
    game.state = "gameover";
    document.getElementById("final-score").textContent = "Score: " + game.score;
    const qualifies = qualifiesForHighscore(game.score);
    const isNewBest = game.score > bestScore();
    document.getElementById("new-best").classList.toggle("hidden", !isNewBest);
    const nameEntry = document.getElementById("name-entry");
    const list = document.getElementById("gameover-highscores");
    if (qualifies) {
      nameEntry.classList.remove("hidden");
      list.innerHTML = "";
      document.getElementById("name-input").value = "";
      setTimeout(() => document.getElementById("name-input").focus(), 50);
    } else {
      nameEntry.classList.add("hidden");
      renderHighscoreList(list, -1);
    }
    showScreen("gameover");
  }

  document.getElementById("start-btn").addEventListener("click", startGame);
  document.getElementById("retry-btn").addEventListener("click", startGame);
  document.getElementById("resume-btn").addEventListener("click", togglePause);
  document.getElementById("restart-btn").addEventListener("click", startGame);
  document.getElementById("pause-btn").addEventListener("click", () => {
    if (game.state === "playing" || game.state === "paused") togglePause();
  });

  const muteBtn = document.getElementById("mute-btn");
  muteBtn.addEventListener("click", () => {
    muted = !muted;
    muteBtn.textContent = "Sound: " + (muted ? "Off" : "On");
  });

  document.getElementById("submit-name-btn").addEventListener("click", submitName);
  document.getElementById("name-input").addEventListener("keydown", (e) => {
    if (e.code === "Enter") submitName();
  });

  function submitName() {
    const input = document.getElementById("name-input");
    const name = (input.value || "PILOT").trim().toUpperCase() || "PILOT";
    const idx = saveHighscore(name, game.score);
    document.getElementById("name-entry").classList.add("hidden");
    renderHighscoreList(document.getElementById("gameover-highscores"), idx);
    updateHud();
  }

  renderHighscoreList(document.getElementById("start-highscores"), -1);

  /* ---------- main loop ---------- */

  function frame(now) {
    requestAnimationFrame(frame);
    if (!lastTime) lastTime = now;
    let dt = (now - lastTime) / 1000;
    lastTime = now;
    dt = Math.min(dt, 0.05);

    updateStars(dt);

    if (game.state === "playing") {
      updatePlayer(dt);
      updateWaves(dt);
      updateBullets(dt);
      updateEnemies(dt);
      updatePowerupItems(dt);
      checkCollisions();
      updateFx(dt);
      updateWaveBanner(dt);
      updatePowerupBar();
    }

    render();
  }

  updateHud();
  requestAnimationFrame(frame);
})();
