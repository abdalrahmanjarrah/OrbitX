import React, { useEffect, useRef } from "react";

/**
 * StarBackground — full-page night sky behind the landing page.
 *
 * Canvas-rendered (not DOM nodes): two depth layers of twinkling stars plus
 * occasional shooting stars with fading trails, over soft nebula glows.
 * The section backgrounds are translucent, so this sky reads through the
 * whole page like the galaxy hero's own sky. Honors prefers-reduced-motion
 * (static field, no meteors), caps DPR at 1.5, and pauses when the tab is
 * hidden. The parent (LandingPage) skips this entirely on software-only
 * rendering devices via isSoftwareOnlyRendering().
 */

interface StarDot {
  x: number; // normalized 0..1
  y: number;
  r: number;
  phase: number;
  speed: number;
  color: string;
  baseAlpha: number;
}

interface Meteor {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  len: number;
}

const STAR_COLORS = ["255,255,255", "199,210,254", "165,180,252", "251,207,232"];

export default function StarBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const DPR = Math.min(window.devicePixelRatio || 1, 1.5);
    let width = window.innerWidth;
    let height = window.innerHeight;
    let stars: StarDot[] = [];
    let meteors: Meteor[] = [];
    let rafId = 0;
    let nextMeteorAt = performance.now() + 2200 + Math.random() * 2500;

    const buildStars = () => {
      const count = Math.min(320, Math.max(150, Math.floor((width * height) / 5500)));
      stars = Array.from({ length: count }, () => {
        const depth = Math.random();
        return {
          x: Math.random(),
          y: Math.random(),
          r: 0.5 + depth * 1.7,
          phase: Math.random() * Math.PI * 2,
          speed: 0.4 + Math.random() * 1.4,
          color: STAR_COLORS[Math.floor(Math.random() * STAR_COLORS.length)],
          baseAlpha: 0.55 + depth * 0.45,
        };
      });
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * DPR);
      canvas.height = Math.round(height * DPR);
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      buildStars();
      if (reducedMotion) drawStars(0);
    };

    const drawStars = (t: number) => {
      ctx.clearRect(0, 0, width, height);
      for (const s of stars) {
        const tw = reducedMotion ? 0.85 : 0.7 + 0.3 * Math.sin(t * s.speed + s.phase);
        ctx.globalAlpha = Math.max(0.08, Math.min(1, s.baseAlpha * tw));
        ctx.fillStyle = `rgb(${s.color})`;
        ctx.beginPath();
        ctx.arc(s.x * width, s.y * height, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const spawnMeteor = (now: number) => {
      const fromTop = Math.random() < 0.7;
      const meteor: Meteor = {
        x: width * (0.35 + Math.random() * 0.65),
        y: fromTop ? Math.random() * height * 0.35 : Math.random() * height * 0.5,
        vx: -(380 + Math.random() * 180),
        vy: 170 + Math.random() * 80,
        age: 0,
        life: 900 + Math.random() * 500,
        len: 120 + Math.random() * 80,
      };
      meteors.push(meteor);
      nextMeteorAt = now + 3000 + Math.random() * 4500;
    };

    const drawMeteors = (dt: number, now: number) => {
      meteors = meteors.filter((m) => m.age < m.life);
      if (!reducedMotion && now >= nextMeteorAt && meteors.length < 2) {
        spawnMeteor(now);
      }
      for (const m of meteors) {
        m.age += dt;
        m.x += (m.vx * dt) / 1000;
        m.y += (m.vy * dt) / 1000;
        const p = m.age / m.life;
        const fade = p < 0.12 ? p / 0.12 : Math.max(0, 1 - (p - 0.12) / 0.88);
        const speed = Math.hypot(m.vx, m.vy) || 1;
        const tx = m.x - (m.vx / speed) * m.len;
        const ty = m.y - (m.vy / speed) * m.len;
        const grad = ctx.createLinearGradient(m.x, m.y, tx, ty);
        grad.addColorStop(0, `rgba(255,255,255,${0.9 * fade})`);
        grad.addColorStop(0.4, `rgba(199,210,254,${0.45 * fade})`);
        grad.addColorStop(1, "rgba(199,210,254,0)");
        ctx.strokeStyle = grad;
        ctx.lineWidth = 2.6;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(m.x, m.y);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        const glow = ctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, 9);
        glow.addColorStop(0, `rgba(255,255,255,${0.85 * fade})`);
        glow.addColorStop(0.35, `rgba(199,210,254,${0.4 * fade})`);
        glow.addColorStop(1, "rgba(199,210,254,0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(m.x, m.y, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `rgba(255,255,255,${fade})`;
        ctx.beginPath();
        ctx.arc(m.x, m.y, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    let lastTs = 0;
    const frame = (ts: number) => {
      const dt = lastTs ? Math.min(ts - lastTs, 50) : 16;
      lastTs = ts;
      if (!document.hidden) {
        drawStars(ts / 1000);
        drawMeteors(dt, ts);
      }
      rafId = requestAnimationFrame(frame);
    };

    resize();
    if (!reducedMotion) {
      rafId = requestAnimationFrame(frame);
    }
    window.addEventListener("resize", resize);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return (
    <div className="fixed inset-0 z-0 overflow-hidden pointer-events-none" aria-hidden="true">
      {/* Soft nebula glows (radial gradients — GPU-cheap, no filter) */}
      <div
        className="absolute top-[-20%] left-[-10%] w-[50vw] h-[50vw] rounded-full opacity-50 animate-[pulse_8s_ease-in-out_infinite]"
        style={{
          background:
            "radial-gradient(circle, rgba(99,102,241,0.28) 0%, rgba(99,102,241,0.09) 40%, rgba(99,102,241,0) 70%)",
        }}
      />
      <div
        className="absolute bottom-[-10%] right-[-10%] w-[60vw] h-[60vw] rounded-full opacity-50 animate-[pulse_10s_ease-in-out_infinite_reverse]"
        style={{
          background:
            "radial-gradient(circle, rgba(217,70,239,0.18) 0%, rgba(217,70,239,0.06) 45%, rgba(217,70,239,0) 70%)",
        }}
      />
      <div
        className="absolute top-[30%] left-[60%] w-[40vw] h-[40vw] rounded-full opacity-40 animate-[pulse_12s_ease-in-out_infinite]"
        style={{
          background:
            "radial-gradient(circle, rgba(56,189,248,0.20) 0%, rgba(56,189,248,0.06) 45%, rgba(56,189,248,0) 70%)",
        }}
      />
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />
    </div>
  );
}
