const MAX_BYTES = 10 * 1024 * 1024; // 10MB

const els = {
  maxSizeText: document.querySelector("#maxSizeText"),
  dropzone: document.querySelector("#dropzone"),
  fileInput: document.querySelector("#fileInput"),
  fileMeta: document.querySelector("#fileMeta"),
  statusText: document.querySelector("#statusText"),
  statusProgress: document.querySelector("#statusProgress"),
  statusBar: document.querySelector(".status__bar"),
  statusBarFill: document.querySelector(".status__barFill"),
  statusPct: document.querySelector("#statusPct"),
  origPreview: document.querySelector("#origPreview"),
  origInfo: document.querySelector("#origInfo"),
  tilesInfo: document.querySelector("#tilesInfo"),
  tilesGrid: document.querySelector("#tilesGrid"),
  btnZip: document.querySelector("#btnZip"),
  btnReset: document.querySelector("#btnReset"),
};

/** @type {{file: File, baseName: string, imageUrl: string, image: HTMLImageElement, tiles: Tile[]} | null} */
let state = null;

/** @typedef {{row:number,col:number,width:number,height:number,blob:Blob,url:string,filename:string}} Tile */

els.maxSizeText.textContent = formatBytes(MAX_BYTES);

setupUploadUX();
setupActions();
renderEmpty();

function setupUploadUX() {
  const dz = els.dropzone;
  const input = els.fileInput;

  // input 覆盖在 dropzone 上，点击会自然触发；这里仅处理点击落在容器其它区域的情况
  dz.addEventListener("click", (e) => {
    if (e.target === input) return;
    input.click();
  });
  dz.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      input.click();
    }
  });
  input.addEventListener("click", (e) => e.stopPropagation());

  input.addEventListener("change", async () => {
    const file = input.files?.[0] ?? null;
    if (!file) return;
    await handleFile(file);
    input.value = "";
  });

  dz.addEventListener("dragover", (e) => {
    e.preventDefault();
    dz.classList.add("is-dragover");
  });
  dz.addEventListener("dragleave", () => dz.classList.remove("is-dragover"));
  dz.addEventListener("drop", async (e) => {
    e.preventDefault();
    dz.classList.remove("is-dragover");
    const file = e.dataTransfer?.files?.[0] ?? null;
    if (!file) return;
    await handleFile(file);
  });
}

function setupActions() {
  els.btnReset.addEventListener("click", () => {
    cleanupState();
    renderEmpty();
  });

  els.btnZip.addEventListener("click", async () => {
    if (!state?.tiles?.length) return;
    await downloadZip(state);
  });
}

async function handleFile(file) {
  const validation = validateFile(file);
  els.fileMeta.textContent = validation.metaText;

  if (!validation.ok) {
    setStatus(`文件不可用：${validation.reason}`, { tone: "bad" });
    return;
  }

  cleanupState();
  setBusy(true);
  setProgress(0, "正在读取图片…");

  const baseName = sanitizeBaseName(file.name);
  const imageUrl = URL.createObjectURL(file);

  try {
    const img = await loadImage(imageUrl);
    state = { file, baseName, imageUrl, image: img, tiles: [] };

    renderOriginal(img, file);

    setProgress(10, "正在切割九宫格…");
    const tiles = await sliceToNine(img, file, baseName, (pct) =>
      setProgress(10 + pct * 0.8, "正在切割九宫格…"),
    );
    state.tiles = tiles;

    renderTiles(tiles);
    setProgress(100, `完成：已生成 ${tiles.length} 张图片，可单张下载或一键打包。`);
    setBusy(false);
  } catch (err) {
    console.error(err);
    cleanupState();
    setBusy(false);
    setStatus("处理失败：图片解析或切割出错，请换一张图片重试。", { tone: "bad" });
  }
}

function validateFile(file) {
  const okType = /^(image\/png|image\/jpeg|image\/webp)$/i.test(file.type);
  const okSize = file.size <= MAX_BYTES;

  const metaText = `${file.name} · ${formatBytes(file.size)} · ${file.type || "unknown"}`;

  if (!okType) {
    return { ok: false, reason: "仅支持 PNG/JPG/WebP 格式", metaText };
  }
  if (!okSize) {
    return { ok: false, reason: `文件过大（最大 ${formatBytes(MAX_BYTES)}）`, metaText };
  }
  return { ok: true, reason: "", metaText };
}

function renderEmpty() {
  els.fileMeta.textContent = "";
  els.origPreview.src = "";
  els.origPreview.classList.remove("has-image");
  els.origInfo.textContent = "未选择图片";
  els.tilesInfo.textContent = "将自动切割为 3×3，共 9 张";
  els.tilesGrid.innerHTML = "";
  els.btnZip.disabled = true;
  els.btnReset.disabled = true;
  setStatus("等待上传图片。");
  hideProgress();
}

function renderOriginal(img, file) {
  els.origPreview.src = img.src;
  els.origPreview.classList.add("has-image");
  els.origInfo.textContent = `尺寸：${img.naturalWidth} × ${img.naturalHeight} px · 文件：${file.name}`;
  els.btnReset.disabled = false;
}

function renderTiles(tiles) {
  els.tilesGrid.innerHTML = "";
  const frag = document.createDocumentFragment();

  for (const t of tiles) {
    const card = document.createElement("article");
    card.className = "tile";

    const head = document.createElement("div");
    head.className = "tile__head";

    const name = document.createElement("div");
    name.className = "tile__name";
    name.title = t.filename;
    name.textContent = t.filename;

    const size = document.createElement("div");
    size.className = "tile__size";
    size.textContent = `${t.width}×${t.height}`;

    head.append(name, size);

    const imgWrap = document.createElement("div");
    imgWrap.className = "tile__imgWrap";
    const img = document.createElement("img");
    img.className = "tile__img";
    img.alt = `${t.filename} 预览`;
    img.loading = "lazy";
    img.decoding = "async";
    img.src = t.url;
    imgWrap.append(img);

    const foot = document.createElement("div");
    foot.className = "tile__foot";

    const btn = document.createElement("button");
    btn.className = "linkbtn";
    btn.type = "button";
    btn.textContent = "下载单张";
    btn.addEventListener("click", () => downloadBlob(t.blob, t.filename));

    const mono = document.createElement("div");
    mono.className = "tile__name";
    mono.textContent = `r${t.row + 1}c${t.col + 1}`;

    foot.append(btn, mono);

    card.append(head, imgWrap, foot);
    frag.append(card);
  }

  els.tilesGrid.append(frag);
  els.tilesInfo.textContent = `已生成 ${tiles.length} 张（3×3）`;
  els.btnZip.disabled = tiles.length === 0;
}

async function sliceToNine(imgEl, file, baseName, onProgress) {
  const width = imgEl.naturalWidth;
  const height = imgEl.naturalHeight;

  // 计算 3 等分，余数落在最后一列/行，确保覆盖全图且不变形
  const w0 = Math.floor(width / 3);
  const w1 = Math.floor((width - w0) / 2);
  const w2 = width - w0 - w1;

  const h0 = Math.floor(height / 3);
  const h1 = Math.floor((height - h0) / 2);
  const h2 = height - h0 - h1;

  const xs = [0, w0, w0 + w1];
  const ys = [0, h0, h0 + h1];
  const ws = [w0, w1, w2];
  const hs = [h0, h1, h2];

  const source = await toBitmap(file, imgEl);
  const tiles = [];

  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const sw = ws[c];
      const sh = hs[r];
      const sx = xs[c];
      const sy = ys[r];

      const canvas = makeCanvas(sw, sh);
      const ctx = canvas.getContext("2d", { alpha: true });
      if (!ctx) throw new Error("Canvas 2D context unavailable");

      // 高质量缩放设置（此处为 1:1 拷贝，仍可提高采样质量）
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";

      ctx.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);

      const blob = await canvasToBlob(canvas, "image/png");
      const url = URL.createObjectURL(blob);

      const filename = `${baseName}_r${r + 1}c${c + 1}.png`;
      tiles.push({ row: r, col: c, width: sw, height: sh, blob, url, filename });

      // 让出主线程，避免大图时 UI 卡顿
      await nextFrame();
      onProgress?.((tiles.length / 9) * 100);
    }
  }

  // 释放 bitmap（若支持）
  try {
    source.close?.();
  } catch {
    // ignore
  }

  return tiles;
}

async function downloadZip(s) {
  if (typeof window.JSZip !== "function") {
    setStatus("打包失败：JSZip 未加载，请检查网络或稍后重试。", { tone: "bad" });
    return;
  }

  const zip = new window.JSZip();
  const folder = zip.folder(`${s.baseName}_9grid`);
  if (!folder) throw new Error("zip folder create failed");

  setBusy(true);
  setProgress(0, "正在打包 ZIP…");

  for (let i = 0; i < s.tiles.length; i++) {
    const t = s.tiles[i];
    folder.file(t.filename, t.blob);
    setProgress(((i + 1) / s.tiles.length) * 100, "正在打包 ZIP…");
    await nextFrame();
  }

  const zipBlob = await zip.generateAsync(
    { type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } },
    (meta) => setProgress(meta.percent, "正在生成 ZIP…"),
  );

  downloadBlob(zipBlob, `${s.baseName}_9grid.zip`);
  setBusy(false);
  setStatus("已开始下载 ZIP。");
  hideProgress(600);
}

function cleanupState() {
  if (!state) return;
  try {
    URL.revokeObjectURL(state.imageUrl);
  } catch {
    // ignore
  }
  for (const t of state.tiles ?? []) {
    try {
      URL.revokeObjectURL(t.url);
    } catch {
      // ignore
    }
  }
  state = null;
}

function setBusy(busy) {
  els.btnZip.disabled = busy || !state?.tiles?.length;
  els.btnReset.disabled = busy || !state;
  els.dropzone.style.pointerEvents = busy ? "none" : "auto";
  els.dropzone.style.opacity = busy ? "0.85" : "1";
}

function setStatus(text, opts = {}) {
  const tone = opts.tone || "neutral";
  els.statusText.innerHTML = escapeHtml(text)
    .replaceAll("PNG", "<strong>PNG</strong>")
    .replaceAll("JPG", "<strong>JPG</strong>")
    .replaceAll("WebP", "<strong>WebP</strong>");
  els.statusText.style.color =
    tone === "bad"
      ? "color-mix(in oklab, var(--bad) 85%, var(--text) 15%)"
      : tone === "good"
        ? "color-mix(in oklab, var(--good) 80%, var(--text) 20%)"
        : "var(--muted)";
}

function setProgress(pct, text) {
  const clamped = Math.max(0, Math.min(100, pct));
  els.statusProgress.hidden = false;
  els.statusBar.setAttribute("aria-valuenow", String(Math.round(clamped)));
  els.statusBarFill.style.width = `${clamped.toFixed(1)}%`;
  els.statusPct.textContent = `${Math.round(clamped)}%`;
  if (text) setStatus(text);
}

function hideProgress(delayMs = 0) {
  if (!delayMs) {
    els.statusProgress.hidden = true;
    return;
  }
  window.setTimeout(() => (els.statusProgress.hidden = true), delayMs);
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function makeCanvas(w, h) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

function canvasToBlob(canvas, type) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (!b) reject(new Error("toBlob returned null"));
        else resolve(b);
      },
      type,
      0.92,
    );
  });
}

async function toBitmap(file, imgEl) {
  // 优先用 createImageBitmap（更快、内存更友好）
  if ("createImageBitmap" in window) {
    return await createImageBitmap(file);
  }
  // fallback：直接用 HTMLImageElement 作为 drawImage 来源
  return imgEl;
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.loading = "eager";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image load error"));
    img.src = url;
  });
}

function sanitizeBaseName(name) {
  const base = name.replace(/\.[^/.]+$/, "");
  const cleaned = base
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/\s+/g, "_")
    .slice(0, 80);
  return cleaned || "image";
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

