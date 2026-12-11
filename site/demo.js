/* The hero's feature clips: one tab per feature. A clip plays while the player is on screen and hands
   over to the next tab when it ends. With motion reduced nothing plays by itself: the clip gets controls.
   Narrow screens get each clip's 4:5 cut (-m), framed on where the action is, instead of a shrunk window. */
(() => {
  const root = document.querySelector(".demo");
  if (!root) return;
  const tabs = [...root.querySelectorAll("[role=tab]")];
  const view = root.querySelector(".dframe");
  const video = root.querySelector("video");
  const caption = root.querySelector(".dcap");
  const list = root.querySelector("[role=tablist]");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const narrow = matchMedia("(max-width: 720px)");
  let at = 0;
  let onScreen = false;
  if (still) video.controls = true;

  const play = () => { if (onScreen && !still) video.play().catch(() => {}); };
  const show = (index, focus) => {
    at = index;
    tabs.forEach((tab, i) => { tab.setAttribute("aria-selected", String(i === at)); tab.tabIndex = i === at ? 0 : -1; });
    const tab = tabs[at];
    view.setAttribute("aria-labelledby", tab.id);
    const name = `/video/${tab.dataset.v}${narrow.matches ? "-m" : ""}`;
    video.poster = `${name}.webp`;
    video.src = `${name}.mp4`;
    caption.textContent = tab.dataset.cap;
    // A narrow strip scrolls: the tab now on keeps in view, centred, without moving the page.
    const l = list.getBoundingClientRect(), r = tab.getBoundingClientRect();
    list.scrollTo({ left: list.scrollLeft + r.left - l.left - (l.width - r.width) / 2, behavior: still ? "auto" : "smooth" });
    if (focus) tab.focus();
    play();
  };

  tabs.forEach((tab, i) => { tab.addEventListener("click", () => show(i, false)); });
  list.addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (event.key === "Home" || event.key === "End") { event.preventDefault(); show(event.key === "Home" ? 0 : tabs.length - 1, true); }
    else if (step) { event.preventDefault(); show((at + step + tabs.length) % tabs.length, true); }
  });
  narrow.addEventListener("change", () => show(at, false));
  if (narrow.matches) show(0, false);
  video.addEventListener("ended", () => { if (!still) show((at + 1) % tabs.length, false); });

  if ("IntersectionObserver" in window) {
    new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      if (onScreen) play(); else video.pause();
    }, { threshold: 0.3 }).observe(video);
  }
})();
