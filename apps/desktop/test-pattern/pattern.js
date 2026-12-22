const canvas = document.getElementById("c");
const ctx = canvas.getContext("2d");
let frame = 0;
const start = performance.now();
function draw(now) {
  frame += 1;
  const w = canvas.width, h = canvas.height, t = (now - start) / 1000;
  ctx.fillStyle = "#0d3b2e";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#14523f";
  ctx.beginPath();
  ctx.ellipse(w / 2, h / 2, w * 0.4, h * 0.32, 0, 0, Math.PI * 2);
  ctx.fill();
  const x = w / 2 + Math.cos(t * 1.5) * w * 0.3;
  const y = h / 2 + Math.sin(t * 1.5) * h * 0.22;
  ctx.fillStyle = "#f5f5f0";
  ctx.fillRect(x - 60, y - 85, 120, 170);
  ctx.fillStyle = "#c0262d";
  ctx.font = "bold 72px -apple-system, sans-serif";
  ctx.fillText("A♥", x - 50, y + 20);
  ctx.fillStyle = "#ffffff";
  ctx.font = "48px ui-monospace, Menlo, monospace";
  ctx.fillText(`frame ${frame}`, 40, 70);
  ctx.fillText(`t = ${t.toFixed(2)} s`, 40, 130);
  ctx.fillText(new Date().toISOString(), 40, h - 40);
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
