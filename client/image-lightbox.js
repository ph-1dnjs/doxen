const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;

export function clampZoom(value, min = MIN_ZOOM, max = MAX_ZOOM) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 1;
  return Math.min(max, Math.max(min, Math.round(num * 100) / 100));
}

export function isZoomableImage(img) {
  if (!img || img.tagName !== "IMG") return false;
  if (!img.getAttribute("src")) return false;
  if (img.hasAttribute("data-no-lightbox")) return false;
  if (img.closest("a, .diagram-card, .image-lightbox")) return false;
  return true;
}

let modal = null;

function ensureModal() {
  if (modal) return modal;

  const dialog = document.createElement("dialog");
  dialog.className = "image-lightbox media-viewer-dialog";
  dialog.setAttribute("aria-label", "이미지 확대 보기");
  dialog.innerHTML = `
    <div class="media-viewer-head">
      <div class="media-viewer-title">
        <span class="media-viewer-badge">이미지</span>
        <strong class="image-lightbox-caption"></strong>
      </div>
      <div class="media-viewer-actions">
        <button type="button" data-fullscreen aria-label="전체화면" title="전체화면"><span class="media-viewer-icon media-viewer-icon-fullscreen" aria-hidden="true"></span></button>
        <button type="button" data-close aria-label="닫기" title="닫기 (Esc)"><span class="media-viewer-icon media-viewer-icon-close" aria-hidden="true"></span></button>
      </div>
    </div>
    <div class="media-viewer-body">
      <div class="image-lightbox-stage">
        <img class="image-lightbox-img" alt="" draggable="false" />
      </div>
      <div class="media-viewer-dock" role="toolbar" aria-label="이미지 확대 및 맞춤 도구">
        <button type="button" data-zoom-out aria-label="축소" title="축소 (−)">−</button>
        <button type="button" data-zoom-reset class="media-viewer-scale" aria-label="100% 크기로 초기화" title="100%로 초기화"><output aria-live="polite">100%</output></button>
        <button type="button" data-zoom-in aria-label="확대" title="확대 (+)">+</button>
        <span class="media-viewer-divider" aria-hidden="true"></span>
        <button type="button" data-zoom-fit aria-pressed="true">화면 맞춤</button>
      </div>
    </div>
  `;
  document.body.append(dialog);

  const captionEl = dialog.querySelector(".image-lightbox-caption");
  const scaleEl = dialog.querySelector("output");
  const stageEl = dialog.querySelector(".image-lightbox-stage");
  const dockEl = dialog.querySelector(".media-viewer-dock");
  const imgEl = dialog.querySelector(".image-lightbox-img");
  const outBtn = dialog.querySelector("[data-zoom-out]");
  const inBtn = dialog.querySelector("[data-zoom-in]");
  const resetBtn = dialog.querySelector("[data-zoom-reset]");
  const fitBtn = dialog.querySelector("[data-zoom-fit]");
  const fullscreenBtn = dialog.querySelector("[data-fullscreen]");
  const closeBtn = dialog.querySelector("[data-close]");

  let zoom = 1;
  let tx = 0;
  let ty = 0;
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let ownsFullscreen = false;
  let previousOverflow = "";

  function applyTransform() {
    if (zoom <= 1) {
      tx = 0;
      ty = 0;
    }
    imgEl.style.transform = `translate(${tx}px, ${ty}px) scale(${zoom})`;
    scaleEl.textContent = `${Math.round(zoom * 100)}%`;
    stageEl.classList.toggle("is-zoomed", zoom > 1);
    outBtn.disabled = zoom <= MIN_ZOOM;
    inBtn.disabled = zoom >= MAX_ZOOM;
    fitBtn.setAttribute("aria-pressed", String(zoom === 1 && tx === 0 && ty === 0));
  }

  function resetToFit() {
    zoom = 1;
    tx = 0;
    ty = 0;
    applyTransform();
  }

  function setZoom(next) {
    zoom = clampZoom(next);
    applyTransform();
  }

  const fullscreenChanged = () => {
    if (!document.fullscreenElement) ownsFullscreen = false;
    dialog.classList.toggle("is-fullscreen", ownsFullscreen);
    const label = ownsFullscreen ? "전체화면 종료" : "전체화면";
    fullscreenBtn.setAttribute("aria-label", label);
    fullscreenBtn.title = label;
  };
  document.addEventListener("fullscreenchange", fullscreenChanged);

  dockEl.addEventListener("click", (event) => event.stopPropagation());
  outBtn.onclick = () => setZoom(zoom - ZOOM_STEP);
  inBtn.onclick = () => setZoom(zoom + ZOOM_STEP);
  resetBtn.onclick = resetToFit;
  fitBtn.onclick = resetToFit;
  closeBtn.onclick = () => dialog.close();
  fullscreenBtn.onclick = async () => {
    try {
      if (ownsFullscreen && document.fullscreenElement) await document.exitFullscreen();
      else {
        await document.documentElement.requestFullscreen();
        ownsFullscreen = true;
        fullscreenChanged();
      }
    } catch {
      // Ignore fullscreen denial in restricted contexts.
    }
  };

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog || event.target === stageEl) dialog.close();
  });

  dialog.addEventListener("close", () => {
    if (ownsFullscreen && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    document.body.style.overflow = previousOverflow;
  });

  imgEl.addEventListener("dblclick", (event) => {
    event.stopPropagation();
    if (zoom === 1) setZoom(2);
    else resetToFit();
  });

  stageEl.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const delta = event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
      setZoom(zoom + delta);
    },
    { passive: false },
  );

  imgEl.addEventListener("pointerdown", (event) => {
    if (zoom <= 1) return;
    dragging = true;
    startX = event.clientX - tx;
    startY = event.clientY - ty;
    imgEl.setPointerCapture?.(event.pointerId);
    stageEl.classList.add("is-dragging");
  });

  imgEl.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    tx = event.clientX - startX;
    ty = event.clientY - startY;
    applyTransform();
  });

  const endDrag = () => {
    dragging = false;
    stageEl.classList.remove("is-dragging");
  };
  imgEl.addEventListener("pointerup", endDrag);
  imgEl.addEventListener("pointercancel", endDrag);

  dialog.addEventListener("keydown", (event) => {
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      setZoom(zoom + ZOOM_STEP);
    } else if (event.key === "-") {
      event.preventDefault();
      setZoom(zoom - ZOOM_STEP);
    } else if (event.key === "0") {
      event.preventDefault();
      resetToFit();
    }
  });

  modal = {
    open(src, alt) {
      imgEl.src = src;
      imgEl.alt = alt || "";
      captionEl.textContent = alt || "이미지";
      resetToFit();
      if (!dialog.open) {
        previousOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        dialog.showModal();
      }
    },
    close() {
      if (dialog.open) dialog.close();
    },
  };
  return modal;
}

export function closeImageLightbox() {
  modal?.close();
}

export function enhanceImageLightbox(articleEl) {
  if (!articleEl) return 0;
  let count = 0;

  for (const img of articleEl.querySelectorAll("img")) {
    if (!isZoomableImage(img) || img.classList.contains("lightbox-trigger")) continue;
    const alt = img.getAttribute("alt")?.trim() || "";
    img.classList.add("lightbox-trigger");
    img.tabIndex = 0;
    img.setAttribute("role", "button");
    img.setAttribute("aria-label", alt ? `${alt} 확대 보기` : "이미지 확대 보기");

    const open = () => ensureModal().open(img.currentSrc || img.src, alt);
    img.addEventListener("click", open);
    img.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        open();
      }
    });
    count += 1;
  }

  return count;
}
