/**
 * Animated Swipe Navigation for Home Assistant (MIT)
 * https://github.com/kyler-frazier/hass-animated-swipe-navigation
 */

const VERSION = "0.0.0-dev"; // replaced by the release workflow

(() => {
  if (window.__animatedSwipeNavigation) return; // e.g. added as a resource twice
  window.__animatedSwipeNavigation = VERSION;

  console.info(
    `%c ANIMATED-SWIPE-NAVIGATION %c ${VERSION} `,
    "color: #fff; background: #03a9f4; font-weight: 700;",
    "color: #03a9f4; background: #fff; font-weight: 700;",
  );

  const CONFIG_KEY = "animated_swipe_nav";
  const DEFAULTS = {
    enable: true,
    wrap: true,
    swipe_amount: 15, // % of screen width
    skip_hidden: true,
    skip_subviews: true,
    skip_tabs: [],
    liquid: true,
    haptics: true,
    opacity: 0.75,
    bubble_color: "#272a2f",
    bubble_active_color: "#3e4149",
    icon_color: "#b4b7bf",
    icon_active_color: "rgba(255, 255, 255, .85)",
    view_fade: 0.5, // opacity the view loses at the drag limit
    drag_limit: 30, // % of screen width the view can be dragged, at most
    follow_ms: 25, // how closely the view and bubble follow the finger (spring time constant)
  };

  const SLIDE_TAU = 45; // ms; spring time constant of the slide after release, and of the way back
  const SWAP_TIMEOUT_MS = 500; // longest wait for Home Assistant to show the new view
  const Y_FOLLOW = 0.25; // share of the finger's vertical movement the bubble follows
  const R = 28; // ball radius
  const GAP = 14; // ball's distance from the wall once out
  const BOX_W = 200,
    BOX_H = 340,
    WALL = 40; // bubble's box; wall sits WALL px inside it
  const MOUND_H = [120, 45]; // wall mound half-height: at rest -> once the ball is out
  const MOUND_W = [30, 8]; // mound protrusion: peak -> at the threshold (thin neck)
  const SNAP_MS = 130; // neck pinch-off duration
  const STRETCH = 1.2; // ball's width at full tension, x its height shrinks by
  const BOUNCE_MS = 440;
  const BOUNCE = [135, 210]; // ball wobble after the snap: decay time, period (ms)
  const BOUNCE_AMP = 1.1; // wobble size, x the stretch at the threshold
  const GROW = 0.2; // the ball grows by up to this much when pulled past the threshold
  const FINISH_MS = 90; // a fast swipe let go short of the bubble: it pops out over this
  const MELT = 12; // shapes closer than this melt together (px)
  const GRID = 3; // outline is traced on a grid this fine (px)
  const FLICK_MS = 50; // swipes that snap sooner never show water
  const WATER_LAG_MS = 50; // time constant
  const CATCHUP_MS = 50; // lag shrinks to 0 over this
  const DECIDE_PX = 10; // movement before a touch counts as horizontal or vertical

  // Controls that need horizontal drags themselves
  const SKIP = [
    "ha-slider",
    "ha-control-slider",
    "input[type=range]",
    "#slider",
    ".range-slider",
    "ha-tabs",
    "ha-tab-group",
    "sl-tab-group",
    "mwc-tab-bar",
    "paper-tabs",
    "ha-sidebar",
    ".swiper",
    "#swiper",
    "hui-map-card",
    "ha-map",
    ".badges-scroll",
  ].join(",");

  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");

  let g = null; // current gesture
  let ui = null;
  let slide = null; // running slide between views
  let stopSwap = null; // stops waiting for the last navigation's view swap, ending its exit
  let pendingExit = null; // the old view's exit, until Home Assistant swaps views
  let anim = 0; // rAF id of the release animation
  let follow = null;
  let popId = 0; // lets a new bubble invalidate a stale fade-out
  // Bubble state, kept separate from the gesture so animations can finish after release
  let bub = null;

  const clamp01 = (v) => Math.min(Math.max(v, 0), 1);

  // Critically damped spring: x moving at v heads for `to`; returns both after dt seconds.
  // Exact for any dt, so a slow frame can't make it overshoot.
  const springStep = (x, v, to, tau, dt) => {
    if (tau <= 0) return [to, 0];
    const w = 1000 / tau;
    const e = x - to;
    const c = v + w * e;
    const k = Math.exp(-w * dt);
    return [to + (e + c * dt) * k, (v - w * c * dt) * k];
  };

  // The same spring from x (px, moving at v px/s) to `to`, as animation timing, so the slide
  // runs off the main thread while Home Assistant builds the new view
  const springTiming = (x, v, to, tau) => {
    const w = 1000 / tau;
    const d = to - x;
    const u = d ? v / d : 0;
    const left = (t) => (1 + (w - u) * t) * Math.exp(-w * t); // share of d still to go
    let end = 0.05;
    while ((1 + Math.abs(w - u) * end) * Math.exp(-w * end) * Math.abs(d) > 0.5) end += 0.01;
    const n = 30;
    const at = Array.from({ length: n + 1 }, (_, i) =>
      i === n ? 1 : +Math.min(1, 1 - left((end * i) / n)).toFixed(4),
    );
    return { duration: end * 1000, easing: `linear(${at.join(", ")})` };
  };

  // How far the view moves for a pull of `along` px: with the finger at first, then less and
  // less, never past `limit`. The derivative scales speeds.
  const dragShift = (along, limit) => limit * (1 - Math.exp(-along / limit));
  const dragRate = (along, limit) => Math.exp(-along / limit);

  const findPanel = (path) =>
    path.find((el) => el.tagName === "HA-PANEL-LOVELACE") ||
    document
      .querySelector("home-assistant")
      ?.shadowRoot?.querySelector("home-assistant-main")
      ?.shadowRoot?.querySelector("partial-panel-resolver ha-panel-lovelace");

  const viewEl = (panel) =>
    panel?.shadowRoot
      ?.querySelector("hui-root")
      ?.shadowRoot?.querySelector("#view > hui-view:last-child");

  const options = (panel) => {
    const raw = panel?.lovelace?.config?.[CONFIG_KEY];
    if (!raw || typeof raw !== "object") return null;
    const opt = { ...DEFAULTS, ...raw };
    return opt.enable === false ? null : opt;
  };

  const isRtl = () =>
    getComputedStyle(document.querySelector("home-assistant") || document.body).direction === "rtl";

  // Null when there's nowhere to go
  const targetView = (panel, opt, backwards) => {
    const views = panel.lovelace?.config?.views;
    const cur = (panel.route?.path || "").replace("/", "");
    if (!views) return null;
    let i = views.findIndex((v, n) => String(n) === cur || v.path === cur);
    if (i < 0) return null;
    const uid = document.querySelector("home-assistant")?.hass?.user?.id;
    const start = i;
    for (;;) {
      i += backwards ? -1 : 1;
      if (i < 0 || i >= views.length) {
        if (!opt.wrap) return null;
        i = (i + views.length) % views.length;
      }
      if (i === start) return null;
      const v = views[i];
      if (opt.skip_tabs.includes(i)) continue;
      if (opt.skip_subviews && v.subview) continue;
      const hidden =
        v.visible === false || (Array.isArray(v.visible) && !v.visible.some((u) => u.user === uid));
      if (opt.skip_hidden && hidden) continue;
      return { ...v, path: v.path || String(i) };
    }
  };

  const makeUi = () => {
    const box = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    box.classList.add("asn-bubble");
    box.setAttribute("aria-hidden", "true");
    box.style.cssText = `position:fixed;z-index:9;top:0;left:0;width:${BOX_W}px;height:${BOX_H}px;
      pointer-events:none;display:none`;
    const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
    shape.style.transition = "fill .15s";
    box.append(shape);
    const icon = document.createElement("ha-icon");
    icon.className = "asn-icon";
    icon.style.cssText = `position:fixed;z-index:10;top:0;left:0;pointer-events:none;display:none;
      --mdc-icon-size:26px;transition:color .15s`;
    document.body.append(box, icon);
    return { box, shape, icon };
  };

  // Signed distance from (x, y) to an ellipse around the origin: negative inside.
  // Close approximation, exact for circles. No point inside is further from the edge
  // than the smaller radius, so a thin ellipse thins out instead of leaving a spike.
  const ellipse = (x, y, rx, ry) => {
    if (rx <= 0 || ry <= 0) return Infinity;
    const k0 = Math.hypot(x / rx, y / ry);
    const k1 = Math.hypot(x / (rx * rx), y / (ry * ry));
    const deepest = -Math.min(rx, ry);
    return k1 ? Math.max((k0 * (k0 - 1)) / k1, deepest) : deepest;
  };

  // Like Math.min, but two shapes within MELT of each other join with a smooth neck
  const melt = (a, b) => {
    const h = Math.max(MELT - Math.abs(a - b), 0) / MELT;
    return Math.min(a, b) - (h * h * MELT) / 4;
  };

  // Outline of the area where f(x, y) < 0, within x0..x1, y0..y1, as SVG path data.
  // Marching squares: each grid cell the outline crosses gets a segment from where it
  // enters to where it leaves; chained up, the segments make closed loops.
  const outline = (f, x0, x1, y0, y1) => {
    const nx = Math.ceil((x1 - x0) / GRID) + 1;
    const ny = Math.ceil((y1 - y0) / GRID) + 1;
    const v = new Float64Array(nx * ny);
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const edge = i === 0 || j === 0 || i === nx - 1 || j === ny - 1;
        v[j * nx + i] = edge ? 1 : f(x0 + i * GRID, y0 + j * GRID); // closes every loop
      }
    // Grid edges by id: 2 * point + 0 for the one going +x, + 1 for the one going +y
    const point = (id) => {
      const a = id >> 1;
      const b = a + (id & 1 ? nx : 1);
      const k = v[a] / (v[a] - v[b]);
      const i = a % nx;
      const j = (a - i) / nx;
      const x = x0 + (i + (id & 1 ? 0 : k)) * GRID;
      const y = y0 + (j + (id & 1 ? k : 0)) * GRID;
      return `${x.toFixed(1)} ${y.toFixed(1)}`;
    };
    const next = new Map(); // edge where the outline enters a cell -> edge where it leaves
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const c = [j * nx + i, j * nx + i + 1, (j + 1) * nx + i + 1, (j + 1) * nx + i];
        // The cell's sides, going around it: from corner, to corner, edge id
        const sides = [
          [c[0], c[1], 2 * c[0]],
          [c[1], c[2], 2 * c[1] + 1],
          [c[2], c[3], 2 * c[3]],
          [c[3], c[0], 2 * c[0] + 1],
        ];
        const cross = sides.filter(([a, b]) => v[a] < 0 !== v[b] < 0);
        if (!cross.length) continue;
        // Pair neighboring crossings, the outline going in at one and out at the other.
        // A saddle cell has two pairings: pairs that start going out join its two inside
        // corners, which is right when the cell's center is inside.
        const join = c.reduce((sum, k) => sum + v[k], 0) < 0;
        const out = ([a]) => v[a] < 0; // the outline leaves the inside here
        const shift = cross.length === 4 && join !== out(cross[0]) ? 1 : 0;
        const ring = [...cross.slice(shift), ...cross.slice(0, shift)];
        for (let k = 0; k < ring.length; k += 2) {
          const [a, b] = out(ring[k]) ? [ring[k + 1], ring[k]] : [ring[k], ring[k + 1]];
          next.set(a[2], b[2]);
        }
      }
    let d = "";
    for (const start of next.keys()) {
      if (!next.has(start)) continue; // already part of a loop
      d += `M${point(start)}`;
      for (let id = next.get(start); ;) {
        const after = next.get(id);
        next.delete(id);
        if (id === start) break;
        d += `L${point(id)}`;
        id = after;
      }
      d += "Z";
    }
    return d;
  };

  // The water starts from rest and catches up with the ball, so it never pops in fully
  // formed. Null while it's held back.
  const waterP = (p) => {
    if (!bub || bub.noWall || !bub.opt.liquid) return null;
    const now = performance.now();
    if (now - bub.shownAt < FLICK_MS) return null;
    if (bub.wp == null) {
      bub.wp = 0;
      bub.wpT = now;
    }
    const lag = WATER_LAG_MS * (1 - (now - bub.shownAt - FLICK_MS) / CATCHUP_MS);
    const dt = now - bub.wpT;
    bub.wp = lag <= 0 ? p : bub.wp + (p - bub.wp) * (1 - Math.exp(-dt / lag));
    bub.wpT = now;
    return bub.wp;
  };

  // Draw the bubble at pull progress p (0..1). s = +1 left wall, -1 right wall.
  // snap (0..1): how far the neck has pinched off after crossing the threshold.
  const render = (p, s, by, snap = 0) => {
    const { box, shape, icon } = ui;
    const boxLeft = s > 0 ? -WALL : window.innerWidth - BOX_W + WALL;
    const wallX = s > 0 ? WALL : BOX_W - WALL;
    box.style.translate = `${boxLeft}px ${by - BOX_H / 2}px`;
    const cx = -R + (2 * R + GAP + R * ((bub?.grow ?? 1) - 1)) * p; // a bigger ball sits further out
    // The neck stays attached until the threshold, so the snap is what sets off the bounce
    const [aMax, aEnd] = MOUND_W;
    const w = waterP(p);
    const wv = w ?? 0;
    const attached = wv < 0.6 ? aMax * (wv / 0.6) : aMax + (aEnd - aMax) * ((wv - 0.6) / 0.4);
    const a = w == null ? 0 : attached * (1 - snap);
    const b = MOUND_H[0] - (MOUND_H[0] - MOUND_H[1]) * clamp01(wv / 0.6);
    // The neck holds the ball back, so it stretches near the threshold; once the neck
    // snaps, the ball wobbles back to round
    const since = bub?.armedAt == null ? null : performance.now() - bub.armedAt;
    const sx =
      since == null
        ? 1 + (STRETCH - 1) * clamp01((p - 0.55) / 0.45) ** 2
        : since < BOUNCE_MS
          ? 1 +
            (STRETCH - 1) *
              BOUNCE_AMP *
              Math.exp(-since / BOUNCE[0]) *
              Math.cos((2 * Math.PI * since) / BOUNCE[1])
          : 1;
    const sy = 1 / sx;
    // In the wall's frame: x points away from the wall. The wall itself starts 8px behind
    // the screen edge, so the mound flares into it like a bell curve.
    const grow = bub?.grow ?? 1;
    const rx = R * grow * sx;
    const ry = R * grow * sy;
    const field = (x, y) => melt(melt(x + 8, ellipse(x, y, a, b)), ellipse(x - cx, y, rx, ry));
    const reach = Math.max(a, cx + rx) + MELT;
    const tall = Math.max(b, ry) + MELT;
    // Holding still gives the same shape every frame
    const key = `${a} ${b} ${cx} ${rx}`; // ry follows from rx
    if (key !== ui.outlineKey) {
      ui.outlineKey = key;
      shape.setAttribute("d", outline(field, -3 * GRID, reach, -tall, tall));
    }
    shape.setAttribute("transform", `translate(${wallX} ${BOX_H / 2}) scale(${s} 1)`);
    // Positions use the `translate` property so the fade's animations don't clash
    const iconScale = (0.5 + 0.5 * clamp01((p - 0.3) / 0.6)) * (bub?.grow ?? 1);
    icon.style.opacity = String(clamp01((p - 0.35) / 0.4) * (bub?.opt.opacity ?? 1));
    icon.style.translate = `${boxLeft + wallX + s * cx - 13}px ${by - 13}px`;
    icon.style.transform = `scale(${iconScale * (1 + (sx - 1) / 2)}, ${iconScale * (1 + (sy - 1) / 2)})`;
  };

  const applyOptions = (opt) => {
    ui.box.style.opacity = String(opt.opacity);
  };

  const setArmed = (armed) => {
    const c = armed ? bub.opt.bubble_active_color : bub.opt.bubble_color;
    ui.shape.style.fill = c;
    ui.icon.style.color = armed ? bub.opt.icon_active_color : bub.opt.icon_color;
  };

  const stopAnimations = () =>
    [ui.box, ui.icon].forEach((el) => el.getAnimations().forEach((a) => a.cancel()));

  const hide = () => {
    ui.box.style.display = "none";
    ui.icon.style.display = "none";
    ui.box.style.opacity = ui.icon.style.opacity = "";
  };

  // Keep drawing while the water catches up, even if the finger holds still
  const wallTick = (me) => {
    if (bub !== me || me.armedAt != null || !g) return;
    if (me.drawn) render(me.p, me.s, me.by, 0);
    requestAnimationFrame(() => wallTick(me));
  };

  // Neck pinch-off progress since the threshold was crossed (eased)
  const snapNow = () => {
    if (bub?.armedAt == null) return 0;
    const k = clamp01((performance.now() - bub.armedAt) / SNAP_MS);
    return 1 - (1 - k) * (1 - k);
  };

  // Keep the pinch-off and wobble animating while the finger holds still and after release
  const snapTick = (me) => {
    if (bub !== me || me.armedAt == null) return; // newer bubble, or re-attached
    render(me.p, me.s, me.by, snapNow());
    if (performance.now() - me.armedAt < BOUNCE_MS) requestAnimationFrame(() => snapTick(me));
    else render(me.p, me.s, me.by, 1); // round again
  };

  const endExit = (exit) => {
    exit.ended = true;
    exit.anim.cancel();
  };

  // HA caches views, so an old view comes back later. Leaves HA's own inline styles alone.
  const clearStyles = (view) => {
    for (const p of "transition transform opacity position top left width height".split(" "))
      view.style[p] = "";
  };

  // Slides the old view out and the new one in, below the header, which stays put.
  // Home Assistant only ever removes the container's last child, so the old view can
  // stay in front of the new one in the DOM until it's gone from the screen.
  // exit: the old view's slide, started on release; the new view joins it, in step
  const slideViews = (container, s, old, view, place, scrolled, exit) => {
    Object.assign(old.style, { position: "absolute", ...place });
    view.before(old);
    container.style.overflow = "clip";
    old.inert = view.inert = true; // taps wait for the slide
    const me = (slide = {
      finish: () => {
        if (slide !== me) return;
        slide = null;
        anims.forEach((a) => a.cancel());
        if (container.lastChild !== old) old.remove(); // else Home Assistant is showing it again
        clearStyles(old);
        old.inert = view.inert = false;
        container.style.overflow = "";
      },
    });
    // Navigating scrolls the page; the old view stays where it was on screen
    const y = `${window.scrollY - scrolled}px`;
    exit.anim.effect.setKeyframes([
      { translate: `${exit.x}px ${y}` },
      { translate: `${s * 100}% ${y}` },
    ]);
    const next = view.animate(
      [{ translate: `calc(${exit.x}px + ${-s * 100}%)` }, { translate: "0%" }],
      { duration: exit.duration, easing: exit.easing, fill: "both" },
    );
    next.startTime = exit.anim.startTime; // late if Home Assistant was slow: it catches up
    const anims = [exit.anim, next];
    next.onfinish = me.finish;
  };

  // The URL changes right away so a quick follow-up swipe starts from the new view
  // container: where the old view was when the drag began; Home Assistant may have removed it since
  // motion: where the old view is (x px) and how fast it's moving (v px/s) on release
  const navigate = (panel, target, s, old, container, motion) => {
    stopSwap?.(); // a newer navigation takes over the old view
    if (old && old.parentElement === container && !reducedMotion?.matches) {
      // The old view slides out right away, at the speed it was moving
      const to = s * old.offsetWidth;
      const exit = { x: motion.x, ...springTiming(motion.x, motion.v, to, SLIDE_TAU) };
      old.style.transform = "";
      exit.anim = old.animate([{ translate: `${exit.x}px` }, { translate: `${s * 100}%` }], {
        duration: exit.duration,
        easing: exit.easing,
        fill: "both",
      });
      exit.anim.startTime = document.timeline.currentTime;
      const place = {
        top: `${old.offsetTop}px`,
        left: `${old.offsetLeft}px`,
        width: `${old.offsetWidth}px`,
        height: `${old.offsetHeight}px`,
      };
      const scrolled = window.scrollY;
      // Runs right after the swap, before the old view's disappearance is painted
      const observer = new MutationObserver(() => {
        const view = viewEl(panel);
        if (!view || view === old) return;
        stop();
        if (!g?.mode && !exit.ended)
          return slideViews(container, s, old, view, place, scrolled, exit);
        // A later drag took the old view over: hand the new view whatever it was doing
        endExit(exit);
        const { transform, opacity } = old.style;
        clearStyles(old);
        if (g?.mode || follow?.view === old) Object.assign(view.style, { transform, opacity });
        if (follow?.view === old) follow.view = view;
        if (g?.mode) g.view = view;
        else if (!follow) container.style.overflow = "";
      });
      const stop = () => {
        observer.disconnect();
        clearTimeout(timer);
        if (stopSwap === supersede) stopSwap = null;
        if (pendingExit === exit) pendingExit = null;
      };
      // A newer navigation: the old view may be cached and shown again, so drop its exit
      const supersede = () => {
        stop();
        endExit(exit);
      };
      stopSwap = supersede;
      pendingExit = exit;
      // No swap if, say, the next swipe already went back
      const timer = setTimeout(() => {
        stop();
        endExit(exit);
        if (g?.mode && g.view === old) return; // being dragged again
        clearStyles(old);
        container.style.overflow = "";
      }, SWAP_TIMEOUT_MS);
      observer.observe(container, { childList: true });
    } else {
      if (old) clearStyles(old);
      if (container) container.style.overflow = "";
    }
    const dash = location.pathname.split("/")[1];
    history.pushState(null, "", `/${dash}/${target.path}${location.search}${location.hash}`);
    window.dispatchEvent(new CustomEvent("location-changed"));
  };

  // cancel: gesture aborted by the system, so no navigation happens
  const release = (cancel = false) => {
    if (!g) return;
    const { panel, view, container, s, by, target, f } = g;
    // From where the finger is, not the lagging spring: a fast swipe can end past the
    // threshold before the spring gets there, or pulled back before it notices
    const going = target && !cancel && g.reach >= (g.armed ? 0.97 : 1);
    if (going && !g.armed && g.opt.haptics) navigator.vibrate?.(8);
    const p = bub?.p ?? 0;
    let motion = { x: 0, v: 0 };
    if (f && going) {
      // The slide takes over from the spring, at its speed
      cancelAnimationFrame(f.raf);
      follow = null;
      const d = Math.abs(f.x); // may still be on the other side, just after a reversal
      motion = { x: Math.sign(f.x) * dragShift(d, f.limit), v: d ? dragRate(d, f.limit) * f.v : 0 };
    } else if (f) {
      // Back where it was, on the same spring
      f.to = 0;
      f.tau = reducedMotion?.matches ? 0 : SLIDE_TAU;
      f.done = () => {
        if (f.view) f.view.style.transform = f.view.style.opacity = "";
        // A pending view swap (stopSwap) or slide unclips the page itself
        if (!g?.mode && !slide && !stopSwap && container) container.style.overflow = "";
      };
      kick();
    }
    g.unlisten?.();
    g = null;
    if (going) navigate(panel, target, s, view, container, motion);
    if (!target || !ui || !bub || !(bub.drawn || going)) {
      if (ui) hide();
      return;
    }
    if (going && bub.armedAt == null) {
      // Let go before the bubble got there: it pops out quickly, then wobbles and fades
      const me = bub;
      if (!me.drawn) Object.assign(me, { p: 0, s, by, drawn: true }); // not a frame drawn yet
      const p0 = me.p;
      let t0; // frame times, which can run on a different clock to performance.now()
      const step = (now) => {
        if (bub !== me) return; // a newer swipe took over
        t0 ??= now;
        const k = clamp01((now - t0) / FINISH_MS);
        me.p = p0 + (1 - p0) * (1 - (1 - k) * (1 - k));
        if (k < 1) {
          render(me.p, me.s, me.by);
          anim = requestAnimationFrame(step);
          return;
        }
        setArmed(true);
        me.armedAt = performance.now();
        me.noWall = me.armedAt - me.shownAt < FLICK_MS;
        snapTick(me);
        fadeOut(BOUNCE_MS);
      };
      anim = requestAnimationFrame(step);
      return;
    }
    if (going) {
      // End the fade after the jiggle; snapTick keeps draining the neck meanwhile
      const left =
        bub.armedAt != null ? Math.max(0, bub.armedAt + BOUNCE_MS - performance.now()) : 0;
      fadeOut(left);
      return;
    }
    let t0;
    const me = bub;
    const g0 = me.grow ?? 1;
    const step = (now) => {
      if (bub !== me) return; // a newer swipe took over
      t0 ??= now;
      const k = clamp01((now - t0) / 260);
      me.grow = 1 + (g0 - 1) * (1 - k);
      render(p * (1 - k) * (1 - k), s, by);
      anim = k < 1 ? requestAnimationFrame(step) : (hide(), 0);
    };
    anim = requestAnimationFrame(step);
  };

  // Fades the bubble out, ending `left` ms from now (after its wobble)
  const fadeOut = (left) => {
    const o = {
      duration: 240,
      delay: Math.max(0, left - 180),
      easing: "ease-in",
      fill: "forwards",
    };
    const id = ++popId;
    ui.box.animate([{ opacity: 0 }], o); // from whatever opacity it's at
    ui.icon.animate([{ opacity: 0 }], o).onfinish = () => {
      if (id !== popId) return; // a newer bubble took over
      stopAnimations();
      hide();
    };
  };

  const setDirection = (fingerRight) => {
    g.fingerRight = fingerRight;
    g.s = fingerRight ? 1 : -1; // bubble comes out of the wall the finger moves away from
    // Finger moving right = previous view (next view in right-to-left languages)
    g.target = targetView(g.panel, g.opt, fingerRight !== g.rtl);
    g.armed = false;
    const animated = g.target && !reducedMotion?.matches;
    if (animated) {
      cancelAnimationFrame(anim);
      ui ||= makeUi();
      popId++; // invalidate any fade still finishing from the previous swipe
      stopAnimations();
      bub = { p: 0, s: g.s, by: g.by, opt: g.opt, armedAt: null, shownAt: performance.now() };
      const me = bub;
      requestAnimationFrame(() => wallTick(me));
      ui.icon.setAttribute(
        "icon",
        g.target.icon || (fingerRight ? "mdi:chevron-left" : "mdi:chevron-right"),
      );
      setArmed(false);
      applyOptions(g.opt);
      ui.box.style.display = ui.icon.style.display = "";
    } else {
      bub = null;
      if (ui) hide(); // nothing that way (first/last view), or reduced motion
    }
  };

  // The same event can reach both the target and window listeners; handle it once
  const seen = new WeakSet();
  const once = (e) => !seen.has(e) && seen.add(e);

  const onStart = (e) => {
    // A second finger mid-drag ends the gesture: navigate if it was already past
    // the threshold, otherwise drain back into the wall.
    if (g) {
      release();
      if (e.touches.length !== 1) return;
      // Only one finger down: we missed the previous lift. Carry on with this touch.
    }
    if (e.touches.length !== 1) return;
    const path = e.composedPath();
    if (!path.some((el) => el.tagName === "HUI-ROOT")) return; // ignore dialogs, sidebar, etc.
    if (path.some((el) => el instanceof Element && el.matches(SKIP))) return;
    const panel = findPanel(path);
    const opt = options(panel);
    if (!opt) return;
    const t = e.touches[0];
    g = {
      panel,
      opt,
      rtl: isRtl(),
      x: t.clientX,
      y: t.clientY,
      mode: null,
    };
    // Touch events stick to the element first touched. If a page switch removes that
    // element mid-drag, its events stop reaching window, so also listen on it directly.
    const el = path[0];
    if (el instanceof EventTarget && el !== window) {
      const ac = new AbortController();
      const o = { passive: false, signal: ac.signal };
      el.addEventListener("touchmove", onMove, o);
      el.addEventListener("touchend", onEnd, o);
      el.addEventListener("touchcancel", onCancel, o);
      g.unlisten = () => ac.abort();
    }
  };

  const onMove = (e) => {
    if (!once(e) || !g || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - g.x;
    const dy = t.clientY - g.y;
    if (!g.mode) {
      if (Math.abs(dx) < DECIDE_PX && Math.abs(dy) < DECIDE_PX) {
        // Still deciding. Claim sideways-leaning moves right away: if the browser gets
        // an unhandled move it starts its own pan and the swipe is lost.
        if (Math.abs(dx) > Math.abs(dy) && e.cancelable) e.preventDefault();
        return;
      }
      if (Math.abs(dy) >= Math.abs(dx)) {
        g.unlisten?.();
        g = null;
        return;
      }
      g.mode = "h";
      slide?.finish(); // a new swipe doesn't wait for the last one's slide
      // Before the swap: the old view follows this drag instead of sliding on
      if (pendingExit) endExit(pendingExit);
      g.view = viewEl(g.panel);
      g.container = g.view?.parentElement;
      // Still springing back from the last swipe: carry on from there, no jump
      if (follow && follow.view !== g.view) settle();
      follow ||= { view: g.view, x: 0, v: 0, raf: 0 };
      Object.assign(follow, {
        done: null,
        tau: reducedMotion?.matches ? 0 : g.opt.follow_ms,
        limit: (screen.width * g.opt.drag_limit) / 100,
        threshold: (screen.width * g.opt.swipe_amount) / 100,
      });
      g.f = follow;
      // Shifting right would overflow the page (scrollbar + jitter); clip it
      if (g.container) g.container.style.overflowX = "clip";
      setDirection(dx > 0);
    } else if (dx !== 0 && dx > 0 !== g.fingerRight) {
      // Navigation follows the final direction, so the bubble has to as well
      setDirection(dx > 0);
    }
    if (e.cancelable) e.preventDefault(); // no vertical scrolling during a horizontal drag

    const f = g.f;
    Object.assign(f, { to: dx, s: g.s, target: !!g.target, fade: g.opt.view_fade });
    g.reach = Math.max(0, dx * g.s) / f.threshold; // where the finger is, 1 = threshold
    // Above the finger so it isn't hidden under it
    const fy = g.y - 2 * R + Y_FOLLOW * (t.clientY - g.y);
    const margin = 5 * R;
    g.by = Math.min(Math.max(fy, margin), window.innerHeight - margin);
    kick();
  };

  // Moves the view (and, mid-gesture, the bubble) to where the spring is
  const drawFollow = (f) => {
    const along = Math.max(0, f.x * f.s);
    if (f.view && !reducedMotion?.matches) {
      // On the spring's own side, so a reversal crosses over smoothly.
      // At an edge with nowhere to go: tiny rubber-band only
      const d = Math.abs(f.x);
      const shift = f.target ? dragShift(d, f.limit) : Math.min(d * 0.05, 8);
      f.view.style.transform = `translateX(${Math.sign(f.x) * shift}px)`;
      f.view.style.opacity = f.target ? String(1 - f.fade * (shift / f.limit)) : "";
    }
    if (g?.f === f && g.target) {
      // Past the threshold the ball swells a little, less and less, like the view's drag
      const past = Math.max(0, along - f.threshold);
      // S-curve: barely any swell at first, then faster, then levelling off at GROW
      if (bub) bub.grow = 1 + GROW * (1 - Math.exp(-((past / (f.limit / 2)) ** 2)));
      pull(Math.min(along / f.threshold, 1));
    }
  };

  const followTick = (now) => {
    const f = follow;
    if (!f) return;
    const dt = Math.min(Math.max(0, now - f.t) / 1000, 0.1);
    f.t = Math.max(f.t, now);
    [f.x, f.v] = springStep(f.x, f.v, f.to, f.tau, dt);
    const rest = Math.abs(f.x - f.to) < 0.1 && Math.abs(f.v) < 5;
    if (rest) [f.x, f.v] = [f.to, 0];
    drawFollow(f);
    f.raf = rest ? 0 : requestAnimationFrame(followTick);
    if (rest && f.done) settle();
  };

  const kick = () => {
    if (!follow || follow.raf) return;
    // Frame timestamps use the animation clock, which dev tools can slow down
    follow.t = document.timeline.currentTime;
    follow.raf = requestAnimationFrame(followTick);
  };

  // Ends a spring that's taking the view back, at once
  const settle = () => {
    const f = follow;
    follow = null;
    cancelAnimationFrame(f.raf);
    f.done?.();
  };

  // The bubble at pull p (0..1), and whether letting go now switches views
  const pull = (p) => {
    // Small hysteresis so the neck doesn't flicker on/off right at the threshold
    g.p = p;
    const armed = g.armed ? p >= 0.97 : p >= 1;
    const changed = armed !== !!g.armed;
    g.armed = armed;
    if (changed && armed && g.opt.haptics) navigator.vibrate?.(8);
    if (!bub) return; // reduced motion: navigate without the bubble

    if (changed) {
      setArmed(armed);
      if (armed) {
        bub.armedAt = performance.now();
        // Super fast flick: the ball just shoots out, no water clinging to the wall
        bub.noWall = bub.armedAt - bub.shownAt < FLICK_MS;
        const me = bub;
        requestAnimationFrame(() => snapTick(me));
      }
    }
    if (!armed) {
      bub.armedAt = null;
      bub.noWall = false;
    }
    Object.assign(bub, { p, s: g.s, by: g.by, drawn: true });
    render(p, g.s, g.by, snapNow());
  };

  const onEnd = (e) => once(e) && release();
  const onCancel = (e) => once(e) && release(true);

  window.addEventListener("touchstart", onStart, { passive: true, capture: true });
  window.addEventListener("touchmove", onMove, { passive: false, capture: true });
  window.addEventListener("touchend", onEnd, { passive: true, capture: true });
  window.addEventListener("touchcancel", onCancel, { passive: true, capture: true });
  // Backup for a missed lift: unlike touch events, pointer events get re-targeted when
  // the touched element disappears. Not pointercancel: the browser fires it when it
  // starts its own pan, while the touch is still ours to track.
  window.addEventListener("pointerup", (e) => e.isPrimary && release(), { capture: true });
})();
