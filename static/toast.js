/**
 * Toast.js — Lightweight toast & dialog library
 * -----------------------------------------------
 * - Overrides window.alert / window.confirm in place (no code changes needed)
 * - Custom toast API: Toast.success / error / warning / info
 * - Promise-based confirm: await Toast.confirm(...)
 * - Themeable primary color, rounded corners, position, duration
 * - Uses Tailwind CSS (tw.css) classes + Remixicon icons
 * - Single file, attaches to window.Toast
 */
(function (global, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(global);
  } else {
    global.Toast = factory(global);
  }
})(typeof window !== "undefined" ? window : this, function (windowRoot) {
  "use strict";

  /* ------------------------------------------------------------------ */
  /* Config                                                             */
  /* ------------------------------------------------------------------ */
  // 默认主题色仅作为 fallback —— 运行时优先从宿主页面 :root / body.dark-mode
  // 的 --color-zheshi CSS 变量读取，并自动跟随夜间模式切换。
  const FALLBACK_PRIMARY = "20 65% 38%"; // 对应 #A23722（暗模式时为 #bf4e30）

  const DEFAULTS = {
    primary: FALLBACK_PRIMARY,
    primaryFg: "0 0% 100%",
    radius: "0.75rem",                  // rounded-xl
    shadow: "0 10px 30px -10px rgba(0,0,0,.25), 0 4px 10px -4px rgba(0,0,0,.1)",
    position: "top-right",
    duration: 3200,                     // ms for auto-close toasts
    maxVisible: 6,                      // cap stack size
    zIndex: 9999,
    labels: {
      ok: "确定",
      cancel: "取消",
      confirm: "确认",
    },
  };

  /* ------------------------------------------------------------------ */
  /* Theme sync: 从宿主页面的 --color-zheshi 变量读取主题色             */
  /* ------------------------------------------------------------------ */

  // 将 #RRGGBB / #RGB 转换为 "H S% L%" 字符串（与 CSS hsl() 兼容）
  function hexToHslTriplet(hex) {
    if (typeof hex !== "string") return null;
    hex = hex.trim().replace(/^#/, "");
    if (hex.length === 3) hex = hex.split("").map(c => c + c).join("");
    if (!/^[0-9a-fA-F]{6}$/.test(hex)) return null;
    const r = parseInt(hex.substring(0, 2), 16) / 255;
    const g = parseInt(hex.substring(2, 4), 16) / 255;
    const b = parseInt(hex.substring(4, 6), 16) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h = 0, s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r)      h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else                h = (r - g) / d + 4;
      h *= 60;
    }
    return Math.round(h) + " " + Math.round(s * 100) + "% " + Math.round(l * 100) + "%";
  }

  // 从当前生效的 :root / body.dark-mode 上读取主题色。
  // 由于 CSS 变量会沿着级联向下覆盖，所以从 documentElement 读取
  // 在亮 / 暗两种模式下都会得到当前激活的那一个值。
  function readHostThemeColor() {
    try {
      const root = document.documentElement;
      const body = document.body;
      // 优先在已激活 dark-mode 的元素上读取，避免变量未定义
      const target = (body && body.classList.contains("dark-mode")) ? body : root;
      const raw = getComputedStyle(target).getPropertyValue("--color-zheshi").trim();
      if (raw) {
        const hsl = hexToHslTriplet(raw);
        if (hsl) return hsl;
      }
    } catch (e) { /* 忽略，下方退回 fallback */ }
    return null;
  }

  let config = Object.assign({}, DEFAULTS);

  function configure(opts = {}) {
    config = mergeDeep(Object.assign({}, DEFAULTS), config, opts);
    if (windowRoot) {
      windowRoot.__TOAST_CFG__ = config;
    }
    applyThemeVars();
  }

  function mergeDeep(...sources) {
    const out = {};
    for (const src of sources) {
      if (!src) continue;
      for (const k of Object.keys(src)) {
        const v = src[k];
        if (v && typeof v === "object" && !Array.isArray(v)) {
          out[k] = mergeDeep(out[k] || {}, v);
        } else {
          out[k] = v;
        }
      }
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* DOM bootstrap                                                      */
  /* ------------------------------------------------------------------ */
  let host = null;
  function ensureHost() {
    if (host && document.body.contains(host)) return host;
    host = document.createElement("div");
    host.id = "toast-host";
    host.style.cssText = [
      "position: fixed",
      "inset: 0",
      "pointer-events: none",
      "z-index:" + config.zIndex,
      "display: flex",
      "flex-direction: column",
      "gap: 0.5rem",
      "padding: 1rem",
      "box-sizing: border-box",
    ].join(";");
    document.body.appendChild(host);
    return host;
  }

  function positionStyles(pos) {
    const map = {
      "top-right":    ["flex-end", "flex-start",   "column"],
      "top-left":     ["flex-start","flex-start",  "column"],
      "top-center":   ["center",    "flex-start",  "column"],
      "bottom-right": ["flex-end",  "flex-end",    "column-reverse"],
      "bottom-left":  ["flex-start","flex-end",    "column-reverse"],
      "bottom-center":["center",    "flex-end",    "column-reverse"],
    };
    const m = map[pos] || map["top-right"];
    return { alignItems: m[0], justifyContent: m[1], flexDirection: m[2] };
  }

  function applyHostLayout() {
    const h = ensureHost();
    const s = positionStyles(config.position);
    h.style.alignItems = s.alignItems;
    h.style.justifyContent = s.justifyContent;
    h.style.flexDirection = s.flexDirection;
  }

  function applyThemeVars() {
    // 每次都重新读取主题色，确保夜间模式切换后立即生效
    const themePrimary = readHostThemeColor();
    if (themePrimary) {
      config.primary = themePrimary;
    }
    const id = "toast-theme-vars";
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement("style");
      el.id = id;
      document.head.appendChild(el);
    }
    el.textContent = `
      :root {
        --toast-primary: ${config.primary};
        --toast-primary-fg: ${config.primaryFg};
        --toast-radius: ${config.radius};
        --toast-shadow: ${config.shadow};
        --toast-z: ${config.zIndex};
      }
      .toast-card {
        pointer-events: auto;
        background: hsl(var(--toast-primary) / 0.06);
        backdrop-filter: blur(10px);
        -webkit-backdrop-filter: blur(10px);
        border: 1px solid hsl(var(--toast-primary) / 0.18);
        border-radius: var(--toast-radius);
        box-shadow: var(--toast-shadow);
        color: #111827;
        min-width: 280px;
        max-width: 360px;
        padding: 0.875rem 1rem;
        display: flex;
        align-items: flex-start;
        gap: 0.75rem;
        font-size: 0.9375rem;
        line-height: 1.4;
        transform: translateY(-6px) scale(0.98);
        opacity: 0;
        transition: transform .25s cubic-bezier(.2,.7,.2,1), opacity .2s ease;
      }
      .toast-card.toast-show { transform: translateY(0) scale(1); opacity: 1; }
      .toast-card.toast-hide { transform: translateY(-6px) scale(0.98); opacity: 0; }

      .toast-icon {
        flex: 0 0 auto;
        width: 1.5rem; height: 1.5rem;
        display: inline-flex; align-items: center; justify-content: center;
        border-radius: 9999px;
        background: hsl(var(--toast-primary));
        color: hsl(var(--toast-primary-fg));
        font-size: 1rem;
      }
      .toast-body { flex: 1 1 auto; min-width: 0; }
      .toast-title { font-weight: 600; margin-bottom: 0.125rem; }
      .toast-msg { color: #374151; word-wrap: break-word; }
      .toast-close {
        flex: 0 0 auto;
        background: transparent; border: 0; cursor: pointer;
        color: #6b7280; font-size: 1.1rem; line-height: 1;
        padding: 0.125rem 0.25rem; border-radius: 0.375rem;
        transition: background .15s, color .15s;
      }
      .toast-close:hover { background: rgba(0,0,0,.06); color: #111827; }
      .toast-progress {
        position: absolute; left: 0; right: 0; bottom: 0;
        height: 2px; background: hsl(var(--toast-primary) / 0.7);
        transform-origin: left center; transform: scaleX(0);
        border-bottom-left-radius: var(--toast-radius);
        border-bottom-right-radius: var(--toast-radius);
        transition: transform linear;
      }
      .toast-card { position: relative; overflow: hidden; }

      /* type color tints */
      .toast-card.toast-success { --toast-primary: 142 71% 45%; }
      .toast-card.toast-error   { --toast-primary:   0 84% 60%; }
      .toast-card.toast-warning { --toast-primary:  38 92% 50%; }
      .toast-card.toast-info    { --toast-primary: 217 91% 60%; }

      /* dialog (confirm) */
      .toast-mask {
        position: fixed; inset: 0; z-index: var(--toast-z);
        background: rgba(15, 23, 42, 0.45);
        backdrop-filter: blur(2px);
        display: flex; align-items: center; justify-content: center;
        opacity: 0; transition: opacity .18s ease;
      }
      .toast-mask.toast-show { opacity: 1; }
      .toast-dialog {
        background: #fff; color: #111827;
        border-radius: var(--toast-radius);
        box-shadow: var(--toast-shadow);
        width: min(92vw, 420px);
        padding: 1.25rem 1.25rem 1rem;
        transform: translateY(8px) scale(0.98);
        opacity: 0;
        transition: transform .2s cubic-bezier(.2,.7,.2,1), opacity .2s ease;
      }
      .toast-mask.toast-show .toast-dialog { transform: translateY(0) scale(1); opacity: 1; }
      .toast-dialog-title { font-size: 1.0625rem; font-weight: 600; margin-bottom: 0.375rem; display:flex; align-items:center; gap:.5rem; }
      .toast-dialog-msg { color: #4b5563; font-size: 0.9375rem; }
      .toast-dialog-actions { display: flex; justify-content: flex-end; gap: 0.5rem; margin-top: 1rem; }
      .toast-btn {
        appearance: none; border: 1px solid transparent;
        padding: 0.4375rem 0.875rem; border-radius: 0.5rem;
        font-size: 0.875rem; font-weight: 500; cursor: pointer;
        transition: background .15s, border-color .15s, color .15s, transform .05s;
      }
      .toast-btn:active { transform: translateY(1px); }
      .toast-btn-primary {
        background: hsl(var(--toast-primary)); color: hsl(var(--toast-primary-fg));
        border-color: hsl(var(--toast-primary));
      }
      .toast-btn-primary:hover { filter: brightness(1.05); }
      .toast-btn-ghost {
        background: transparent; color: #374151; border-color: #e5e7eb;
      }
      .toast-btn-ghost:hover { background: #f3f4f6; }

      @media (prefers-reduced-motion: reduce) {
        .toast-card, .toast-mask, .toast-dialog { transition: none !important; }
      }
    `;
  }

  /* ------------------------------------------------------------------ */
  /* Toast primitive                                                    */
  /* ------------------------------------------------------------------ */
  let stack = [];

  function iconFor(type) {
    switch (type) {
      case "success": return "ri-check-line";
      case "error":   return "ri-close-line";
      case "warning": return "ri-alert-line";
      case "info":
      default:        return "ri-information-line";
    }
  }

  function createToastCard({ type = "info", title, message, duration, closable = true }) {
    const card = document.createElement("div");
    card.className = "toast-card toast-" + type;
    card.setAttribute("role", type === "error" ? "alert" : "status");

    const icon = document.createElement("span");
    icon.className = "toast-icon";
    icon.innerHTML = `<i class="${iconFor(type)}"></i>`;
    card.appendChild(icon);

    const body = document.createElement("div");
    body.className = "toast-body";
    if (title) {
      const t = document.createElement("div");
      t.className = "toast-title";
      t.textContent = title;
      body.appendChild(t);
    }
    if (message) {
      const m = document.createElement("div");
      m.className = "toast-msg";
      m.innerHTML = String(message).replace(/\n/g, "<br>");
      body.appendChild(m);
    }
    card.appendChild(body);

    if (closable) {
      const btn = document.createElement("button");
      btn.className = "toast-close";
      btn.setAttribute("aria-label", "close");
      btn.innerHTML = '<i class="ri-close-line"></i>';
      btn.addEventListener("click", () => dismiss(card));
      card.appendChild(btn);
    }

    if (duration && duration > 0) {
      const bar = document.createElement("div");
      bar.className = "toast-progress";
      card.appendChild(bar);
      requestAnimationFrame(() => {
        bar.style.transition = `transform ${duration}ms linear`;
        bar.style.transform = "scaleX(1)";
      });
    }
    return card;
  }

  function trimStack() {
    while (stack.length >= config.maxVisible) {
      const old = stack.shift();
      if (old && old.parentNode) dismiss(old, true);
    }
  }

  function show({ type = "info", title, message, duration, closable = true, html } = {}) {
    if (typeof document === "undefined") return null;
    applyHostLayout();
    const h = ensureHost();
    trimStack();

    let card;
    if (html) {
      const wrap = document.createElement("div");
      wrap.innerHTML = html;
      card = wrap.firstElementChild;
      if (!card) return null;
    } else {
      card = createToastCard({ type, title, message, duration, closable });
    }
    h.appendChild(card);
    stack.push(card);
    
    requestAnimationFrame(() => card.classList.add("toast-show"));

    if (duration && duration > 0) {
      card._timer = setTimeout(() => dismiss(card), duration);
    }
    return card;
  }

  function dismiss(card, instant = false) {
    if (!card || !card.parentNode) return;
    if (card._timer) { clearTimeout(card._timer); card._timer = null; }
    if (instant) {
      card.remove();
    } else {
      card.classList.add("toast-hide");
      card.classList.remove("toast-show");
      card.addEventListener("transitionend", () => card.remove(), { once: true });
      setTimeout(() => card.remove(), 400);
    }
    const i = stack.indexOf(card);
    if (i >= 0) stack.splice(i, 1);
  }

  function dismissAll() {
    [...stack].forEach(c => dismiss(c));
  }

  /* ------------------------------------------------------------------ */
  /* Dialog (alert / confirm)                                           */
  /* ------------------------------------------------------------------ */
  let activeMask = null;

  function openDialog({ type = "info", title, message, showCancel = false, okText, cancelText, danger, onOk, onCancel }) {
    if (typeof document === "undefined") {
      if (showCancel) {
        if (typeof console !== "undefined") console.log("Toast.confirm:", message);
        if (onOk) onOk();
        return;
      } else {
        if (onOk) onOk();
        return;
      }
    }
    if (activeMask) closeDialog(true);

    const mask = document.createElement("div");
    mask.className = "toast-mask";
    const dlg = document.createElement("div");
    dlg.className = "toast-dialog";
    dlg.setAttribute("role", "dialog");
    dlg.setAttribute("aria-modal", "true");

    const head = document.createElement("div");
    head.className = "toast-dialog-title";
    head.innerHTML = `<i class="${iconFor(type)}" style="color:hsl(var(--toast-primary))"></i><span></span>`;
    head.querySelector("span").textContent = title || (type === "warning" ? "提示" : "通知");
    dlg.appendChild(head);

    const body = document.createElement("div");
    body.className = "toast-dialog-msg";
    body.innerHTML = String(message ?? "").replace(/\n/g, "<br>");
    dlg.appendChild(body);

    const actions = document.createElement("div");
    actions.className = "toast-dialog-actions";

    if (showCancel) {
      const cancel = document.createElement("button");
      cancel.className = "toast-btn toast-btn-ghost";
      cancel.textContent = cancelText;
      cancel.addEventListener("click", () => { closeDialog(); onCancel && onCancel(); });
      actions.appendChild(cancel);
    }
    const ok = document.createElement("button");
    ok.className = "toast-btn " + (danger ? "toast-btn-primary" : "toast-btn-primary");
    if (danger) ok.style.setProperty("--toast-primary", "0 84% 60%");
    ok.textContent = okText;
    ok.addEventListener("click", () => { closeDialog(); onOk && onOk(); });
    actions.appendChild(ok);

    dlg.appendChild(actions);
    mask.appendChild(dlg);
    document.body.appendChild(mask);
    activeMask = mask;

    requestAnimationFrame(() => mask.classList.add("toast-show"));

    const escHandler = (e) => {
      if (e.key === "Escape") {
        document.removeEventListener("keydown", escHandler);
        closeDialog();
        if (showCancel) onCancel && onCancel(); else onOk && onOk();
      }
    };
    document.addEventListener("keydown", escHandler);
    mask._escHandler = escHandler;

    mask.addEventListener("click", (e) => {
      if (e.target === mask) {
        closeDialog();
        if (showCancel) onCancel && onCancel(); else onOk && onOk();
      }
    });

    setTimeout(() => ok.focus(), 50);
  }

  function closeDialog(instant = false) {
    if (!activeMask) return;
    const mask = activeMask;
    activeMask = null;
    if (mask._escHandler) document.removeEventListener("keydown", mask._escHandler);
    if (instant) { mask.remove(); return; }
    mask.classList.remove("toast-show");
    mask.addEventListener("transitionend", () => mask.remove(), { once: true });
    setTimeout(() => mask.remove(), 300);
  }

  /* ------------------------------------------------------------------ */
  /* Public toast API                                                   */
  /* ------------------------------------------------------------------ */
  function makeToast(type) {
    return (opts) => {
      if (typeof opts === "string" || typeof opts === "number") {
        opts = { message: String(opts) };
      }
      opts = opts || {};
      return show(Object.assign(
        { type, duration: config.duration, closable: true },
        opts
      ));
    };
  }

  const api = {
    success: makeToast("success"),
    error:   makeToast("error"),
    warning: makeToast("warning"),
    info:    makeToast("info"),
    show,           
    dismissAll,

    alert(message, opts = {}) {
      return new Promise((resolve) => {
        if (typeof message === "object" && message !== null && !(message instanceof String)) {
          opts = message; message = opts.message || "";
        }
        openDialog({
          type: opts.type || "info",
          title: opts.title,
          message,
          showCancel: false,
          okText: opts.okText || config.labels.ok,
          onOk: () => resolve(true),
        });
      });
    },

    confirm(message, opts = {}) {
      return new Promise((resolve) => {
        if (typeof message === "object" && message !== null && !(message instanceof String)) {
          opts = message; message = opts.message || "";
        }
        openDialog({
          type: opts.type || "warning",
          title: opts.title,
          message,
          showCancel: true,
          okText: opts.okText || config.labels.confirm,
          cancelText: opts.cancelText || config.labels.cancel,
          danger: !!opts.danger,
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
        });
      });
    },

    configure,
    config: () => Object.assign({}, config),

    // 修复了 overrideNative 逻辑：直接绑定并重写全局的 window.alert 和 window.confirm
    overrideNative(opts = { alert: true, confirm: true }) {
      if (typeof window === "undefined") return;

      if (opts.alert && typeof window.alert === "function" && !window.__TOAST_ALERT_PATCHED__) {
        window.__TOAST_NATIVE_ALERT__ = window.alert;
        window.alert = function (msg, t) {
          return api.alert(String(msg ?? ""), t || {});
        };
        window.__TOAST_ALERT_PATCHED__ = true;
      }
      
      if (opts.confirm && typeof window.confirm === "function" && !window.__TOAST_CONFIRM_PATCHED__) {
        window.__TOAST_NATIVE_CONFIRM__ = window.confirm;
        window.confirm = function (msg, t) {
          return api.confirm(String(msg ?? ""), t || {});
        };
        window.__TOAST_CONFIRM_PATCHED__ = true;
      }
    },
  };

  /* ------------------------------------------------------------------ */
  /* Auto-init                                                          */
  /* ------------------------------------------------------------------ */
  function init() {
    applyThemeVars();
    applyHostLayout();

    // 监听 dark-mode 类的切换，自动同步主题色（无需外部调用）
    try {
      if (typeof MutationObserver !== "undefined" && document.body) {
        const obs = new MutationObserver(() => {
          // 重新计算 --toast-primary 等 CSS 变量
          applyThemeVars();
        });
        obs.observe(document.body, { attributes: true, attributeFilter: ["class"] });
        // 同时也观察 html 元素，兼容深色模式挂在 <html> 上的实现
        if (document.documentElement && document.documentElement !== document.body) {
          obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
        }
      }
    } catch (e) {
      console.warn("Toast: theme observer failed", e);
    }

    // 强制自动执行 overrideNative
    if (typeof window !== "undefined") {
      try {
        api.overrideNative({ alert: true, confirm: true });
      } catch (e) {
        console.error("Toast: Failed to override native methods", e);
      }
    }
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init, { once: true });
    } else {
      init();
    }
  }

  return api;
});