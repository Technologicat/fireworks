// A fireworks display for a web browser, the same on every screen that shows it.
//
// Every screen computes the show from the wall clock alone. Time is cut into slots, each slot's shells
// come from a random generator seeded by the slot's number, and every particle's position is a closed-form
// function of time. So two browsers whose clocks agree (NTP sees to that) draw the same bursts at the same
// moment, with nothing passing between them, and a tab opened late, or brought back from the background,
// is in step from its first frame.

"use strict";

// --------------------------------------------------------------------------------
// Physical constants and the shape of the show

const G = 9.81;               // m/s²
const SOUND_SPEED = 343;      // m/s, in air at 20 °C; at −10 °C it is 325, about 5 % slower
const VIEWER_DEPTH = 350;     // m, from the viewer to the line the shells are launched along
const VIEW_W = 640;           // m, the width the shells are spread over
const VIEW_H = 300;           // m of sky up the height of any screen
const MIN_VIEW_W = 300;       // m across, at the least, on a narrow one; a phone sees the middle of the show

const SLOT = 0.25;            // s; four slots to the second, so the countdown can land on whole seconds
const MAX_RISE = 3.2;         // s, the longest a shell climbs before it bursts
const MAX_AFTER = 6.5;        // s, the longest anything lingers after its burst (willows)

const BASE_RATE = 0.9;        // shells per second, between the big moments
const COUNTDOWN = 10;         // s of one-a-second countdown shells before the target time
const FINALE = 45;            // s of finale after it
const CELEBRATION = 180;      // s after the target during which it still counts as "now"

// --------------------------------------------------------------------------------
// Deterministic randomness

// An integer hash (the finalizer of MurmurHash3), used to turn a slot number into a seed.
function hash32(a, b) {
    let h = Math.imul((a ^ 0x9e3779b9) >>> 0, 0x85ebca6b) ^ b;
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
    return (h ^ (h >>> 16)) >>> 0;
}

// Tommy Ettinger's mulberry32: small, fast, and good enough for sparks.
function mulberry32(seed) {
    return function () {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// A slot number is about 7·10⁹ at present, past 32 bits, so it is hashed in two halves.
function rngFor(slot, salt) {
    const lo = slot % 4294967296;
    const hi = Math.floor(slot / 4294967296);
    return mulberry32(hash32(hash32(lo, hi), salt));
}

// --------------------------------------------------------------------------------
// Motion under gravity and linear drag
//
// With drag proportional to velocity, dv/dt = −k v − g ŷ, which integrates in closed form. Writing
// E(τ) = (1 − e^{−kτ}) / k for the distance factor,
//
//     v(τ) = v₀ e^{−kτ} − (g/k)(1 − e^{−kτ}) ŷ
//     p(τ) = p₀ + v₀ E(τ) − (g/k)(τ − E(τ)) ŷ
//
// As τ → ∞ the vertical speed tends to −g/k, the terminal velocity: a heavy drag (willow) falls slowly and
// droops, a light one (palm) arcs. Linear rather than quadratic drag is a simplification, and the price of
// having positions as functions of time rather than as the result of stepping.

const out = { x: 0, y: 0 };   // reused, so the hot loop allocates nothing

function position(x0, y0, vx, vy, k, tau) {
    const E = (1 - Math.exp(-k * tau)) / k;
    out.x = x0 + vx * E;
    out.y = y0 + vy * E - (G / k) * (tau - E);
    return out;
}

function velocity(vx, vy, k, tau) {
    const e = Math.exp(-k * tau);
    out.x = vx * e;
    out.y = vy * e - (G / k) * (1 - e);
    return out;
}

// The launch speed that puts a shell at height h after rising for t seconds: solve p(t) = h for v₀,
//     v₀ = (h + (g/k)(t − E(t))) / E(t).
function launchSpeed(h, k, t) {
    const E = (1 - Math.exp(-k * t)) / k;
    return (h + (G / k) * (t - E)) / E;
}

// --------------------------------------------------------------------------------
// Colours and shells

const COLORS = {
    red: [255, 60, 50], orange: [255, 140, 30], gold: [255, 196, 90], green: [70, 255, 120],
    blue: [70, 150, 255], cyan: [90, 230, 255], violet: [180, 100, 255], pink: [255, 100, 200],
    white: [255, 250, 235], silver: [205, 215, 255],
};
const BRIGHT = ["red", "orange", "green", "blue", "cyan", "violet", "pink", "white", "gold"];

const SHELL_K = 0.5;          // 1/s, drag on a shell while it climbs

// Per kind: particle count, burst speed (m/s), drag (1/s), life (s), length of the streak behind each
// spark (s: it runs through where the spark was that long ago). Without gravity a spark would coast
// speed / k metres, which is the burst's radius: 50–100 m, as for a real 3–6 inch shell.
const KINDS = {
    peony:         { n: 110, speed: 85, k: 1.4, life: 2.1, streak: 0.12 },
    chrysanthemum: { n: 130, speed: 90, k: 1.1, life: 2.5, streak: 0.22 },
    willow:        { n: 90,  speed: 75, k: 1.6, life: 5.0, streak: 0.5 },
    ring:          { n: 72,  speed: 85, k: 1.4, life: 2.0, streak: 0.12 },
    palm:          { n: 9,   speed: 60, k: 0.6, life: 2.8, streak: 0.4 },
    crossette:     { n: 6,   speed: 60, k: 0.9, life: 0.75, streak: 0.15 },   // then each splits in four
    glitter:       { n: 100, speed: 75, k: 1.6, life: 2.6, streak: 0.05 },
};
const KIND_WEIGHTS = [
    ["peony", 4], ["chrysanthemum", 3], ["willow", 2], ["ring", 2], ["palm", 2], ["crossette", 2], ["glitter", 2],
];

function pick(r, weighted) {
    let total = 0;
    for (const [, w] of weighted) total += w;
    let u = r() * total;
    for (const [v, w] of weighted) { if ((u -= w) < 0) return v; }
    return weighted[weighted.length - 1][0];
}

function pickColor(r) { return BRIGHT[Math.floor(r() * BRIGHT.length)]; }

function makeShell(r, burstTime, opts) {
    const kind = opts.kind || pick(r, KIND_WEIGHTS);
    const rise = opts.rise || 2.0 + r() * 1.1;
    const h = opts.h || 120 + r() * 80;
    const x0 = opts.x0 !== undefined ? opts.x0 : (r() - 0.5) * 0.84 * VIEW_W;
    const vx0 = (r() - 0.5) * 16;
    const vy0 = launchSpeed(h, SHELL_K, rise);
    const p = position(x0, 0, vx0, vy0, SHELL_K, rise);
    const bx = p.x, by = p.y;
    const v = velocity(vx0, vy0, SHELL_K, rise);
    let c0 = opts.color || pickColor(r);
    if (kind === "willow" || kind === "palm") c0 = r() < 0.7 ? "gold" : "silver";
    if (kind === "glitter") c0 = r() < 0.5 ? "white" : "silver";
    const c1 = r() < 0.3 ? pickColor(r) : c0;    // some shells have a second colour in one hemisphere
    return {
        burst: burstTime, launch: burstTime - rise, rise, kind, c0, c1,
        x0, vx0, vy0, bx, by, bvx: v.x, bvy: v.y,
        z: (r() - 0.5) * 300,                    // m, nearer or farther than the launch line; heard, not seen
        size: opts.size || 0.8 + r() * 0.5,
        whistle: r() < 0.18,
        seed: Math.floor(r() * 4294967296),
        particles: null, soundLaunch: false, soundBurst: false,
    };
}

// The particles are generated on first need and kept; they come from the shell's own seed, so every
// screen gets the same ones, though nothing depends on that.
function particlesOf(s) {
    if (s.particles) return s.particles;
    const r = mulberry32(s.seed);
    const K = KINDS[s.kind];
    const n = Math.round(K.n * (0.7 + 0.3 * s.size));
    const speed = K.speed * Math.sqrt(s.size);
    const ps = [];
    // A ring lies in a plane tilted towards or away from the viewer, so it is seen as an ellipse.
    const tilt = r() * Math.PI, spin = r() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
        let dx, dy, dz;
        if (s.kind === "ring") {
            const a = (i / n) * Math.PI * 2;
            const u = Math.cos(a), w = Math.sin(a) * Math.cos(tilt);
            dx = u * Math.cos(spin) - w * Math.sin(spin);
            dy = u * Math.sin(spin) + w * Math.cos(spin);
            dz = Math.sin(a) * Math.sin(tilt);
        } else {
            // Uniform on the sphere (Archimedes: z uniform, azimuth uniform). Dropping z projects it,
            // which is why a real peony is denser at its rim.
            dz = 2 * r() - 1;
            const a = r() * Math.PI * 2, rr = Math.sqrt(1 - dz * dz);
            dx = rr * Math.cos(a); dy = rr * Math.sin(a);
        }
        const sp = speed * (s.kind === "ring" ? 1 : 0.85 + 0.15 * r());
        ps.push({
            vx: s.bvx + dx * sp, vy: s.bvy + dy * sp,
            life: K.life * (0.85 + 0.3 * r()),
            color: dz > 0 ? s.c1 : s.c0,
            phase: r(),
            split: s.kind === "crossette" ? Math.floor(r() * 4) * (Math.PI / 8) : 0,
        });
    }
    s.particles = ps;
    return ps;
}

// --------------------------------------------------------------------------------
// The programme: how many shells burst in a slot, and which

function rate(dt) {   // shells per second, dt seconds from the target time
    if (dt < -60) return BASE_RATE;
    if (dt < -COUNTDOWN) return BASE_RATE + (2.6 - BASE_RATE) * (dt + 60) / (60 - COUNTDOWN);
    if (dt < 0) return 0;                                            // the countdown holds the sky alone
    if (dt < FINALE) return 7 - 4 * (dt / FINALE);
    if (dt < 120) return 1.6;
    return BASE_RATE;
}

function planSlot(slot, target) {
    const t = slot * SLOT;
    const rel = Math.round((t - target) / SLOT);   // slots from the target; exact, both being on the grid
    const r = rngFor(slot, 1);
    const shells = [];
    if (rel >= -COUNTDOWN * 4 && rel < 0) {
        if (rel % 4 === 0) {                        // one small silver ring for each second counted down
            const n = -rel / 4;                     // 10 … 1
            shells.push(makeShell(r, t, {
                kind: "ring", color: "silver", size: 0.5 + 0.03 * (COUNTDOWN - n),
                x0: (n - COUNTDOWN / 2 - 0.5) * -0.07 * VIEW_W, h: 150, rise: 2.4,
            }));
        }
    } else if (rel === 0) {                         // the target itself: a salvo across the whole sky
        for (let i = 0; i < 15; i++) {
            shells.push(makeShell(r, t, {
                x0: (i / 14 - 0.5) * 0.9 * VIEW_W, size: 1.3, h: 150 + 40 * Math.sin(i * 0.9), rise: 2.6,
            }));
        }
    } else {
        const lambda = rate(t - target) * SLOT;
        const n = Math.floor(lambda) + (r() < lambda % 1 ? 1 : 0);
        const big = t - target >= 0 && t - target < FINALE;
        for (let i = 0; i < n; i++) shells.push(makeShell(r, t + r() * SLOT * 0.9, big ? { size: 1.0 + 0.4 * r() } : {}));
    }
    return shells;
}

// --------------------------------------------------------------------------------
// Target time

function parseTarget(s) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(s || "");
    if (!m || +m[1] > 23 || +m[2] > 59) return null;
    return [+m[1], +m[2]];
}

// The next time the clock reads hh:mm, except that one that has just passed still counts for a while,
// so the celebration is not cut off by the countdown to tomorrow's.
function targetEpoch(hm, nowSec) {
    const d = new Date(nowSec * 1000);
    d.setHours(hm[0], hm[1], 0, 0);
    let t = d.getTime() / 1000;
    if (t < nowSec - CELEBRATION) {
        d.setDate(d.getDate() + 1);
        t = d.getTime() / 1000;
    }
    return t;
}

// --------------------------------------------------------------------------------
// Sound, synthesized: no sample files

const audio = {
    ctx: null, master: null, noise: null, muted: false,

    start() {
        if (this.ctx) return;
        const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
        const comp = ctx.createDynamicsCompressor();   // so the finale does not clip
        comp.threshold.value = -20; comp.ratio.value = 6;
        this.master = ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 0.9;
        this.master.connect(comp).connect(ctx.destination);
        const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        this.noise = buf;
    },

    setMuted(m) {
        this.muted = m;
        if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.05);
    },

    noiseThrough(at, dur, filterType, f0, f1, q, amp, attack, offset) {
        const ctx = this.ctx;
        const src = ctx.createBufferSource();
        src.buffer = this.noise;
        const f = ctx.createBiquadFilter();
        f.type = filterType; f.Q.value = q;
        f.frequency.setValueAtTime(f0, at);
        if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, at + dur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, at);
        g.gain.linearRampToValueAtTime(amp, at + attack);
        g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
        src.connect(f).connect(g).connect(this.master);
        src.start(at, offset || Math.random() * 1.5);
        src.stop(at + dur + 0.05);
    },

    // Farther is quieter (1/r) and duller: air absorbs the high frequencies first.
    boom(at, dist, size) {
        const ctx = this.ctx;
        const amp = Math.min(1.2, 0.9 * size * (VIEWER_DEPTH / dist));
        const bright = Math.max(500, 3200 * (VIEWER_DEPTH / dist) ** 2);
        this.noiseThrough(at, 1.4 * size, "lowpass", bright, 110, 0.7, amp, 0.006);
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.setValueAtTime(75, at);
        o.frequency.exponentialRampToValueAtTime(32, at + 0.45);
        g.gain.setValueAtTime(0.0001, at);
        g.gain.linearRampToValueAtTime(amp * 0.9, at + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, at + 0.6);
        o.connect(g).connect(this.master);
        o.start(at); o.stop(at + 0.65);
        // An echo off the treeline across the field.
        this.noiseThrough(at + 0.45 + Math.random() * 0.4, 1.0, "lowpass", 700, 120, 0.7, amp * 0.22, 0.04);
    },

    thump(at, dist) {
        this.noiseThrough(at, 0.16, "bandpass", 220, 120, 1.2, 0.5 * (VIEWER_DEPTH / dist), 0.004);
    },

    whistle(at, dur, dist) {
        const ctx = this.ctx;
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = "triangle";
        o.frequency.setValueAtTime(1100 + Math.random() * 300, at);
        o.frequency.exponentialRampToValueAtTime(2600 + Math.random() * 600, at + dur);
        const amp = 0.035 * (VIEWER_DEPTH / dist);
        g.gain.setValueAtTime(0.0001, at);
        g.gain.linearRampToValueAtTime(amp, at + 0.15);
        g.gain.setValueAtTime(amp, at + dur * 0.8);
        g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
        o.connect(g).connect(this.master);
        o.start(at); o.stop(at + dur + 0.05);
    },

    crackle(at, dur, dist) {
        const amp = 0.28 * (VIEWER_DEPTH / dist);
        for (let i = 0; i < 70; i++) {
            const t = at + dur * Math.sqrt(Math.random());   // thickening towards the end
            this.noiseThrough(t, 0.012 + Math.random() * 0.015, "highpass", 1800, 1800, 0.7, amp * (0.4 + Math.random()), 0.001);
        }
    },
};

// Each sound is scheduled once, a moment before it is due. One already past when it is first seen
// (the tab was in the background) is dropped rather than played late in a heap.
function scheduleSounds(s, now) {
    const ctx = audio.ctx;
    if (!ctx || ctx.state !== "running") return;
    const lead = 0.3, late = 0.1;
    const toAudio = (wall) => ctx.currentTime + Math.max(0, wall - now);
    if (!s.soundLaunch) {
        const d = Math.hypot(s.x0, VIEWER_DEPTH + s.z);
        const at = s.launch + d / SOUND_SPEED;
        if (at < now - late) s.soundLaunch = true;
        else if (at < now + lead) {
            audio.thump(toAudio(at), d);
            if (s.whistle) audio.whistle(toAudio(at), s.rise * 0.85, d);
            s.soundLaunch = true;
        }
    }
    if (!s.soundBurst) {
        const d = Math.hypot(s.bx, s.by, VIEWER_DEPTH + s.z);
        const at = s.burst + d / SOUND_SPEED;    // about a second after the flash, as it should be
        if (at < now - late) s.soundBurst = true;
        else if (at < now + lead) {
            audio.boom(toAudio(at), d, s.size);
            if (s.kind === "glitter") audio.crackle(toAudio(at + 0.5), 1.8, d);
            s.soundBurst = true;
        }
    }
}

// --------------------------------------------------------------------------------
// Drawing

// Every frame is drawn from nothing, trails included: a trail is a streak through where the spark was a
// moment ago, which the closed-form motion gives for free. The usual alternative, fading the previous
// frame by a small fraction, stalls in 8-bit channels once (alpha × fraction) rounds to nothing, and
// leaves a haze of every burst there has been.
const canvas = document.getElementById("sky");
const ctx = canvas.getContext("2d");
let W = 0, H = 0, scale = 1, groundY = 0, dpr = 1;
let trees = null, stars = [], sprites = {}, skyGradient = null;
const RGB = {};
for (const [name, [r, g, b]] of Object.entries(COLORS)) RGB[name] = `rgb(${r},${g},${b})`;

function makeSprite([r, g, b]) {
    const n = 64, c = document.createElement("canvas");
    c.width = c.height = n;
    const x = c.getContext("2d");
    const grad = x.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.18, `rgba(${r},${g},${b},1)`);
    grad.addColorStop(0.45, `rgba(${r},${g},${b},0.35)`);
    grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
    x.fillStyle = grad;
    x.fillRect(0, 0, n, n);
    return c;
}

// A treeline of spruces along the bottom, which the shells rise from behind.
function makeTrees() {
    const r = mulberry32(20261231);
    const p = new Path2D();
    const unit = H / 1080;
    p.moveTo(0, H);
    let x = -10;
    while (x < W + 20) {
        const h = (25 + r() * 55) * unit * dpr, w = h * (0.32 + r() * 0.12);
        const base = groundY + (2 + r() * 6) * unit * dpr;
        p.lineTo(x, base);
        const tiers = 5;
        for (let i = 0; i < tiers; i++) {           // jagged sides, wide at the bottom, to a point
            const f0 = i / tiers, f1 = (i + 1) / tiers;
            p.lineTo(x + (w / 2) * f1 * 0.9, base - h * f1 + h * 0.06);
            p.lineTo(x + (w / 2) * f0 * 0.4 + (w / 2) * f1 * 0.5, base - h * f1);
        }
        p.lineTo(x + w / 2, base - h);
        for (let i = tiers - 1; i >= 0; i--) {
            const f0 = i / tiers, f1 = (i + 1) / tiers;
            p.lineTo(x + w - ((w / 2) * f0 * 0.4 + (w / 2) * f1 * 0.5), base - h * f1);
            p.lineTo(x + w - (w / 2) * f1 * 0.9, base - h * f1 + h * 0.06);
        }
        p.lineTo(x + w, base);
        x += w * (0.45 + r() * 0.5);
    }
    p.lineTo(W + 20, H);
    p.closePath();
    return p;
}

function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = canvas.width = Math.floor(innerWidth * dpr);
    H = canvas.height = Math.floor(innerHeight * dpr);
    groundY = H * 0.93;
    scale = Math.min(W / MIN_VIEW_W, (groundY * 0.95) / VIEW_H);
    trees = makeTrees();
    const r = mulberry32(42);
    stars = [];
    for (let i = 0; i < 160; i++) stars.push([r() * W, r() * groundY * 0.95, 0.3 + r() * 0.7, r() * 6.28]);
    skyGradient = ctx.createLinearGradient(0, 0, 0, groundY);
    skyGradient.addColorStop(0, "#020309");
    skyGradient.addColorStop(1, "#0b1128");
}

const sx = (x) => W / 2 + x * scale;
const sy = (y) => groundY - y * scale;

// A particle: its glow, and a streak through where it was over the last `streak` seconds, in three
// segments that dim towards the tail.
function drawParticle(color, x0, y0, vx, vy, k, tau, size, alpha, streak) {
    if (alpha <= 0.01) return;
    // `position` returns its shared `out`, which the streak's calls below overwrite: the head's screen
    // position is taken now, or the glow lands on the far end of the streak.
    const p = position(x0, y0, vx, vy, k, tau);
    const headX = sx(p.x), headY = sy(p.y);
    let hx = headX, hy = headY;
    const head = Math.min(1, alpha);
    if (streak > 0) {
        ctx.strokeStyle = RGB[color];
        ctx.lineWidth = Math.max(dpr, size * scale * 0.2);
        for (let i = 1; i <= 3; i++) {
            const tb = Math.max(0, tau - (streak * i) / 3);
            const q = position(x0, y0, vx, vy, k, tb);
            const qx = sx(q.x), qy = sy(q.y);
            ctx.globalAlpha = head * 0.5 * (1 - (i - 1) / 3);
            ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(qx, qy); ctx.stroke();
            hx = qx; hy = qy;
            if (tb === 0) break;
        }
    }
    const px = Math.max(1.5 * dpr, size * scale);
    ctx.globalAlpha = head;
    ctx.drawImage(sprites[color], headX - px / 2, headY - px / 2, px, px);
}

function drawShell(s, now) {
    if (now < s.launch) return;
    if (now < s.burst) {   // climbing: a spark with a short tail
        const tau = now - s.launch;
        drawParticle("gold", s.x0, 0, s.vx0, s.vy0, SHELL_K, tau, 4, 1, 0.25);
        return;
    }
    const tau = now - s.burst;
    const K = KINDS[s.kind];
    if (tau < 0.12) flash += (1 - tau / 0.12) * 0.05 * s.size;
    const ps = particlesOf(s);
    const sz = 4.5 * Math.sqrt(s.size);
    for (const p of ps) {
        if (s.kind === "crossette" && tau >= p.life) {          // the split: four from each
            const tt = tau - p.life;
            if (tt > 1.4) continue;
            const at = position(s.bx, s.by, p.vx, p.vy, K.k, p.life);
            const ax = at.x, ay = at.y;
            const v = velocity(p.vx, p.vy, K.k, p.life);
            const vx = v.x, vy = v.y;
            const a = Math.max(0, 1 - tt / 1.4) ** 1.3;
            for (let j = 0; j < 4; j++) {
                const ang = p.split + j * Math.PI / 2;
                drawParticle(p.color, ax, ay, vx + 30 * Math.cos(ang), vy + 30 * Math.sin(ang), 1.3, tt, sz, a, 0.15);
            }
            continue;
        }
        if (tau >= p.life) continue;
        const u = tau / p.life;
        // A crossette's comets burn at full strength until they split; everything else fades as it goes.
        let a = s.kind === "crossette" ? 1 : (1 - u) ** 1.4;
        if (s.kind === "glitter") {          // strobing: on a third of the time, at its own phase
            const on = ((tau * 7 + p.phase * 7) % 1) < 0.35;
            if (!on) continue;
            a = Math.min(1, a * 1.6);
        } else if (u > 0.7 && s.kind !== "crossette") {
            a *= 0.55 + 0.45 * Math.random(); // embers flicker as they burn out
        }
        if (s.kind === "willow") a *= 0.8;
        drawParticle(p.color, s.bx, s.by, p.vx, p.vy, K.k, tau, sz * (s.kind === "palm" ? 1.8 : 1), a, K.streak);
    }
}

// --------------------------------------------------------------------------------
// The frame loop

const cache = new Map();   // slot → its shells; for one target time
let cachedTarget = null;
let flash = 0;

function shellsAround(now, target) {
    if (target !== cachedTarget) { cache.clear(); cachedTarget = target; }
    const first = Math.ceil((now - MAX_AFTER) / SLOT), last = Math.floor((now + MAX_RISE) / SLOT);
    for (const k of cache.keys()) if (k < first) cache.delete(k);
    const all = [];
    for (let slot = first; slot <= last; slot++) {
        let ss = cache.get(slot);
        if (!ss) { ss = planSlot(slot, target); cache.set(slot, ss); }
        for (const s of ss) all.push(s);
    }
    return all;
}

function frame() {
    const now = Date.now() / 1000;
    const target = targetEpoch(settings.target, now);

    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.fillStyle = skyGradient;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#cfd8ff";
    for (const [x, y, b, ph] of stars) {
        ctx.globalAlpha = 0.45 * b * (0.8 + 0.2 * Math.sin(now * 1.3 + ph));
        ctx.fillRect(x, y, dpr, dpr);
    }

    // Light adds up: overlapping sparks are brighter where they cross.
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    flash = 0;
    for (const s of shellsAround(now, target)) {
        drawShell(s, now);
        scheduleSounds(s, now);
    }
    if (flash > 0) {   // the whole sky lights up for a moment at each burst
        ctx.globalAlpha = Math.min(0.25, flash);
        ctx.fillStyle = "#ffeedd";
        ctx.fillRect(0, 0, W, groundY);
    }

    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#010206";
    ctx.fill(trees);   // the path runs down to the bottom edge, so this is the ground too

    updateOverlay(now, target);
    requestAnimationFrame(frame);
}

// --------------------------------------------------------------------------------
// Countdown, settings panel, start screen

const settings = { target: [0, 0] };
const el = (id) => document.getElementById(id);

function pad(n) { return String(n).padStart(2, "0"); }

function loadSettings() {
    const q = new URLSearchParams(location.search).get("at");
    const t = parseTarget(q) || parseTarget(localStorage.getItem("fireworks.at")) || [0, 0];
    settings.target = t;
    el("at").value = `${pad(t[0])}:${pad(t[1])}`;
}

// Kept in the address, so that opening the same address elsewhere gives the same show.
function setTarget(str) {
    const t = parseTarget(str);
    if (!t) return;
    settings.target = t;
    localStorage.setItem("fireworks.at", str);
    const u = new URL(location.href);
    u.searchParams.set("at", str);
    history.replaceState(null, "", u);
}

let lastOverlay = "";
function updateOverlay(now, target) {
    const left = target - now;
    let small = "", big = "", greet = false;
    if (left > 0) {
        const s = Math.ceil(left);
        if (s <= 60) big = String(s);
        const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
        small = `${pad(settings.target[0])}:${pad(settings.target[1])} in ` +
            (hh ? `${hh} h ${pad(mm)} min` : mm ? `${mm} min ${pad(ss)} s` : `${ss} s`);
    } else {
        greet = true;
    }
    const key = `${small}|${big}|${greet}|${big && Math.ceil(left) <= COUNTDOWN}`;
    if (key === lastOverlay) return;
    lastOverlay = key;
    el("eta").textContent = small;
    const b = el("count");
    b.textContent = big;
    b.className = big ? (Math.ceil(left) <= COUNTDOWN ? "near" : "far") : "";
    el("greeting").classList.toggle("on", greet);
}

function setupUI() {
    loadSettings();
    el("at").addEventListener("change", (e) => setTarget(e.target.value));
    el("sound").addEventListener("click", () => {
        audio.setMuted(!audio.muted);
        el("sound").textContent = audio.muted ? "Sound: off" : "Sound: on";
    });
    el("full").addEventListener("click", toggleFullscreen);
    addEventListener("keydown", (e) => {
        if (e.key === "f" && e.target.tagName !== "INPUT") toggleFullscreen();
        if (e.key === "m" && e.target.tagName !== "INPUT") el("sound").click();
    });
    el("start").addEventListener("click", () => {
        audio.start();
        audio.ctx.resume();
        el("start").classList.add("gone");
    });
    // The panel keeps out of the way: it shows while the pointer moves, and fades a few seconds after.
    let hideTimer = null;
    const wake = () => {
        document.body.classList.remove("idle");
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => {
            if (!el("panel").matches(":hover, :focus-within")) document.body.classList.add("idle");
        }, 3000);
    };
    addEventListener("pointermove", wake);
    addEventListener("keydown", wake);
    wake();
}

function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
}

for (const [name, rgb] of Object.entries(COLORS)) sprites[name] = makeSprite(rgb);
addEventListener("resize", resize);
setupUI();
resize();
requestAnimationFrame(frame);
