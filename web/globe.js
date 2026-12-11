(function () {
  if (window.AyviaGlobe) return;

  function init(canvasId) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = null;
    let rotY = 0.4;
    let mouseX = 0;
    let mouseY = 0;

    // Build deterministic Fibonacci sphere + clustered continental weights for realistic dot distribution
    const points = [];
    const N = 920;
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < N; i++) {
      const y = 1 - (i / (N - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * i;
      const x = Math.cos(theta) * r;
      const z = Math.sin(theta) * r;

      // Pseudo-continental density modulation so clusters look like lit cities & landmasses
      const wave =
        Math.sin(x * 3.4 + 0.6) * Math.cos(y * 2.8 - 0.4) +
        0.55 * Math.sin(z * 4.7 - x * 2.1) +
        0.35 * Math.cos(y * 6.2 + z * 3.1);
      const bright = wave > 0.12 ? (wave > 0.68 ? 1.0 : 0.65) : 0.22;
      const size = wave > 0.68 ? 1.75 : wave > 0.12 ? 1.2 : 0.75;
      points.push({ x, y, z, bright, size, phase: (i * 0.37) % (Math.PI * 2) });
    }

    // Orbit ring particles
    const orbits = [
      { tiltX: 0.36, tiltZ: -0.22, radiusMul: 1.34, speed: 0.28, count: 84 },
      { tiltX: -0.28, tiltZ: 0.18, radiusMul: 1.56, speed: -0.19, count: 96 },
      { tiltX: 0.12, tiltZ: 0.42, radiusMul: 1.18, speed: 0.36, count: 56 },
    ];

    // Background subtle stars
    const stars = [];
    for (let i = 0; i < 65; i++) {
      stars.push({
        x: (Math.sin(i * 12.9898) * 43758.5453) % 1,
        y: (Math.sin(i * 78.233) * 19341.123) % 1,
        a: 0.15 + ((i * 17) % 10) * 0.04,
        r: (i % 3 === 0 ? 1.2 : 0.75),
      });
    }

    function resize() {
      const parent = canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      width = Math.max(280, Math.floor(rect.width));
      height = Math.max(240, Math.floor(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = width + 'px';
      canvas.style.height = height + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function project(x, y, z, cx, cy, R, tiltX) {
      const cosT = Math.cos(tiltX);
      const sinT = Math.sin(tiltX);
      const ry = y * cosT - z * sinT;
      const rz = y * sinT + z * cosT;
      const persp = 3.2 / (3.2 - rz * 0.85);
      return {
        px: cx + x * R * persp,
        py: cy + ry * R * persp,
        z: rz,
        scale: persp,
      };
    }

    function drawFrame(ts) {
      const t = (ts || 0) * 0.001;
      ctx.clearRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = height * 0.52;
      const R = Math.min(width * 0.31, height * 0.41, 175);

      // Subtle starfield dust
      for (let i = 0; i < stars.length; i++) {
        const s = stars[i];
        const sx = Math.abs(s.x) * width;
        const sy = Math.abs(s.y) * height;
        ctx.fillStyle = 'rgba(244, 218, 130, ' + s.a.toFixed(2) + ')';
        ctx.fillRect(sx, sy, s.r, s.r);
      }

      // Soft atmospheric gold corona behind sphere
      const corona = ctx.createRadialGradient(cx, cy - R * 0.25, R * 0.2, cx, cy, R * 1.65);
      corona.addColorStop(0, 'rgba(244, 218, 130, 0.22)');
      corona.addColorStop(0.45, 'rgba(201, 154, 46, 0.1)');
      corona.addColorStop(1, 'rgba(8, 9, 13, 0)');
      ctx.fillStyle = corona;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.65, 0, Math.PI * 2);
      ctx.fill();

      // Core obsidian sphere silhouette + rim highlight
      const sphereGrad = ctx.createRadialGradient(cx - R * 0.2, cy - R * 0.45, R * 0.1, cx, cy, R);
      sphereGrad.addColorStop(0, 'rgba(42, 32, 14, 0.92)');
      sphereGrad.addColorStop(0.55, 'rgba(14, 15, 21, 0.95)');
      sphereGrad.addColorStop(1, 'rgba(6, 7, 11, 0.98)');
      ctx.fillStyle = sphereGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(230, 194, 86, 0.26)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.stroke();

      // North crown flare
      const crown = ctx.createRadialGradient(cx, cy - R * 0.96, 1, cx, cy - R * 0.96, R * 0.48);
      crown.addColorStop(0, 'rgba(255, 244, 200, 0.72)');
      crown.addColorStop(0.35, 'rgba(230, 194, 86, 0.22)');
      crown.addColorStop(1, 'rgba(230, 194, 86, 0)');
      ctx.fillStyle = crown;
      ctx.beginPath();
      ctx.arc(cx, cy - R * 0.96, R * 0.48, 0, Math.PI * 2);
      ctx.fill();

      const yaw = rotY + mouseX * 0.25;
      const tilt = 0.22 + mouseY * 0.14;
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);

      // Draw back-hemisphere & front-hemisphere globe dots
      for (let i = 0; i < points.length; i++) {
        const pt = points[i];
        const rx = pt.x * cosY - pt.z * sinY;
        const rz = pt.x * sinY + pt.z * cosY;
        const pr = project(rx, pt.y, rz, cx, cy, R, tilt);
        if (pr.z < -0.15) continue;

        const depthAlpha = Math.max(0.08, Math.min(1, (pr.z + 0.3) * 0.85));
        const twinkle = reduced ? 1 : 0.82 + 0.18 * Math.sin(t * 2.1 + pt.phase);
        const alpha = pt.bright * depthAlpha * twinkle;
        if (alpha < 0.06) continue;

        ctx.fillStyle = pt.bright > 0.85
          ? 'rgba(255, 238, 178, ' + alpha.toFixed(2) + ')'
          : 'rgba(222, 176, 72, ' + alpha.toFixed(2) + ')';
        const dotR = pt.size * (0.7 + 0.35 * pr.scale);
        ctx.beginPath();
        ctx.arc(pr.px, pr.py, dotR, 0, Math.PI * 2);
        ctx.fill();
      }

      // Draw orbital gold rings + glowing nodes
      for (let o = 0; o < orbits.length; o++) {
        const orb = orbits[o];
        const oR = R * orb.radiusMul;
        const cosZ = Math.cos(orb.tiltZ);
        const sinZ = Math.sin(orb.tiltZ);
        const cosX = Math.cos(orb.tiltX + mouseY * 0.08);
        const sinX = Math.sin(orb.tiltX + mouseY * 0.08);

        ctx.beginPath();
        for (let s = 0; s <= orb.count; s++) {
          const ang = (s / orb.count) * Math.PI * 2;
          let ox = Math.cos(ang) * oR;
          let oz = Math.sin(ang) * oR;
          let oy = 0;

          // Tilt around X
          const ty = oy * cosX - oz * sinX;
          const tz = oy * sinX + oz * cosX;
          oy = ty; oz = tz;

          // Tilt around Z
          const tx = ox * cosZ - oy * sinZ;
          const ty2 = ox * sinZ + oy * cosZ;
          ox = tx; oy = ty2;

          const persp = 3.2 / (3.2 - (oz / R) * 0.45);
          const sx = cx + ox * persp;
          const sy = cy + oy * persp;
          if (s === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.strokeStyle = o === 0 ? 'rgba(244, 218, 130, 0.34)' : 'rgba(230, 194, 86, 0.18)';
        ctx.lineWidth = o === 0 ? 1.25 : 0.9;
        ctx.stroke();

        // Moving luminous orbital beacon on each ring
        const beaconCount = o === 0 ? 2 : 1;
        for (let b = 0; b < beaconCount; b++) {
          const bAng = t * orb.speed + b * Math.PI + o * 1.4;
          let bx = Math.cos(bAng) * oR;
          let bz = Math.sin(bAng) * oR;
          let by = 0;
          const bty = by * cosX - bz * sinX;
          const btz = by * sinX + bz * cosX;
          by = bty; bz = btz;
          const btx = bx * cosZ - by * sinZ;
          const bty2 = bx * sinZ + by * cosZ;
          bx = btx; by = bty2;

          const bPersp = 3.2 / (3.2 - (bz / R) * 0.45);
          const px = cx + bx * bPersp;
          const py = cy + by * bPersp;

          const g = ctx.createRadialGradient(px, py, 0.5, px, py, 10);
          g.addColorStop(0, 'rgba(255, 248, 215, 0.95)');
          g.addColorStop(0.4, 'rgba(230, 194, 86, 0.45)');
          g.addColorStop(1, 'rgba(230, 194, 86, 0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(px, py, 10, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (!reduced) {
        rotY += 0.0028;
        rafId = requestAnimationFrame(drawFrame);
      }
    }

    function onPointerMove(e) {
      if (reduced) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      mouseX = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      mouseY = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    }

    resize();
    window.addEventListener('resize', resize);
    canvas.parentElement && canvas.parentElement.addEventListener('pointermove', onPointerMove);

    if (reduced) {
      drawFrame(0);
    } else {
      rafId = requestAnimationFrame(drawFrame);
    }

    return {
      destroy() {
        if (rafId) cancelAnimationFrame(rafId);
        window.removeEventListener('resize', resize);
      },
    };
  }

  window.AyviaGlobe = { init };
})();
