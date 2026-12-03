const BACK_TO_TOP_THRESHOLD = 320;

export function shouldShowBackToTop(scrollY, threshold = BACK_TO_TOP_THRESHOLD) {
  const current = Number(scrollY);
  return Number.isFinite(current) && current >= threshold;
}

let updateFn = null;

export function updateBackToTop() {
  updateFn?.();
}

export function initBackToTop() {
  if (typeof document === "undefined" || updateFn) return;

  const backToTop = document.createElement("button");
  backToTop.id = "back-to-top";
  backToTop.type = "button";
  backToTop.className = "back-to-top";
  backToTop.setAttribute("aria-label", "맨 위로 이동");
  backToTop.title = "맨 위로 이동";
  backToTop.inert = true;
  backToTop.setAttribute("aria-hidden", "true");
  backToTop.innerHTML =
    '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>';
  backToTop.onclick = () => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
  };
  document.body.append(backToTop);

  let rafId = 0;

  const sync = () => {
    rafId = 0;
    const isArticle = !document.body.classList.contains("is-spreadsheet");
    const visible = isArticle && shouldShowBackToTop(window.scrollY);
    backToTop.inert = !visible;
    backToTop.setAttribute("aria-hidden", String(!visible));
    backToTop.classList.toggle("is-visible", visible);
  };

  const scheduleSync = () => {
    if (rafId) return;
    rafId = requestAnimationFrame(sync);
  };

  updateFn = scheduleSync;
  window.addEventListener("scroll", scheduleSync, { passive: true });
  window.addEventListener("resize", scheduleSync, { passive: true });
  scheduleSync();
}
