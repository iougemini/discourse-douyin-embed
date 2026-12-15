import { apiInitializer } from "discourse/lib/api";

const VIDEO_ID = /^\d{15,22}$/;
const VIDEO_ROOT = "https://www.douyin.com/video/";
const PLAYER = "https://open.douyin.com/player/video";
const active = new WeakMap();

function parseVideo(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || url.port || url.username || url.password) {
    return null;
  }
  const { hostname, pathname, searchParams } = url;
  let id;
  switch (hostname) {
    case "v.douyin.com": {
      const code = pathname.match(/^\/([A-Za-z0-9_-]{4,64})\/?$/)?.[1];
      return code ? { code } : null;
    }
    case "www.douyin.com":
    case "douyin.com":
      id = pathname.match(/^\/video\/(\d+)\/?$/)?.[1];
      if (/^\/user\/[^/]+\/?$/.test(pathname)) {
        id = searchParams.get("modal_id");
      }
      break;
    case "www.iesdouyin.com":
    case "iesdouyin.com":
      id = pathname.match(/^\/share\/video\/(\d+)\/?$/)?.[1];
      break;
    case "open.douyin.com":
      if (/^\/player\/video\/?$/.test(pathname)) {
        id = searchParams.get("vid");
      }
  }
  return VIDEO_ID.test(id) ? { id } : null;
}

function extractVideo(text) {
  const links = text.match(/https?:\/\/[^\s<>"'，。！？、【】（）]+/gi) || [];
  for (const link of links) {
    const video = parseVideo(link.replace(/[.,!;:)\]]+$/, ""));
    if (video) {
      return video;
    }
  }
  return null;
}

function createResolver(raw) {
  let endpoint;
  try {
    endpoint = new URL(raw);
  } catch {
    return null;
  }
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
      endpoint.search || endpoint.hash || endpoint.pathname !== "/resolve") {
    return null;
  }
  const cache = new Map();
  async function request(code) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(`${endpoint.href}?code=${encodeURIComponent(code)}`, {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error("Resolution failed");
      }
      const { id } = await response.json();
      if (typeof id !== "string" || !VIDEO_ID.test(id)) {
        throw new Error("Invalid video id");
      }
      return id;
    } finally {
      clearTimeout(timer);
    }
  }

  return (code) => {
    const previous = cache.get(code);
    if (previous && previous.expires > Date.now()) {
      return previous.promise;
    }
    if (cache.size >= 128) {
      cache.delete(cache.keys().next().value);
    }
    const promise = request(code).catch((error) => {
      if (cache.get(code)?.promise === promise) {
        cache.delete(code);
      }
      throw error;
    });
    cache.set(code, { promise, expires: Date.now() + 3600000 });
    return promise;
  };
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) {
    node.textContent = text;
  }
  return node;
}

function player(id, config) {
  const card = element("div", "dy-embed");
  card.classList.toggle("dy-portrait", config.desktop_portrait);
  card.style.setProperty("--dy-width", `${config.desktop_width}px`);
  const frame = element("iframe", "dy-frame");
  frame.title = "抖音视频";
  frame.setAttribute("loading", "lazy");
  frame.setAttribute("allowfullscreen", "");
  frame.setAttribute("allow", `${config.autoplay ? "autoplay; " : ""}fullscreen; picture-in-picture`);
  frame.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
  frame.src = `${PLAYER}?vid=${id}&autoplay=${config.autoplay ? 1 : 0}`;
  const tools = element("div", "dy-tools");
  const refresh = element("button", "dy-refresh", "↻ 刷新播放器");
  refresh.type = "button";
  refresh.addEventListener("click", () => {
    if (refresh.disabled) {
      return;
    }
    refresh.disabled = true;
    card.querySelector("iframe").replaceWith(frame.cloneNode(false));
    setTimeout(() => { refresh.disabled = false; }, 900);
  });
  const open = element("a", "dy-open", "在抖音打开 ↗");
  open.href = VIDEO_ROOT + id;
  open.target = "_blank";
  open.rel = "noopener noreferrer nofollow";
  tools.append(refresh, open);
  card.append(frame, tools);
  return card;
}

// Only promote isolated links and explicit embeds. Keep prose and quotes intact.
function candidate(node) {
  if (node.closest("blockquote, pre, code, .quote, .spoiler, .dy-embed, table, .lightbox-wrapper")) {
    return null;
  }
  if (node.matches("aside.onebox")) {
    return parseVideo(node.dataset.oneboxSrc || node.querySelector(".source a[href]")?.href);
  }
  if (node.closest("aside.onebox") || node.querySelector("img, video, iframe")) {
    return null;
  }
  const video = parseVideo(node.getAttribute("href"));
  if (!video) {
    return null;
  }
  const paragraph = node.closest("p");
  const explicit = node.textContent.trim() === "抖音视频";
  if (explicit || (paragraph && paragraph.textContent.trim() === node.textContent.trim() &&
      !paragraph.querySelector("img, video, iframe")) || node.matches(".onebox")) {
    return video;
  }
  return null;
}

function decorate(root, config, resolve) {
  const cleanups = [];
  const nodes = Array.from(root.querySelectorAll("aside.onebox, a[href]"));
  const pending = nodes.filter((node) => active.has(node) && !active.get(node).card);
  let remaining = config.max_embeds_per_post - root.querySelectorAll(".dy-embed").length - pending.length;
  for (const node of nodes) {
    if (remaining <= 0) {
      break;
    }
    if (!root.contains(node) || active.has(node)) {
      continue;
    }
    const video = candidate(node);
    if (!video || (!video.id && !resolve)) {
      continue;
    }
    remaining--;
    const block = node.closest("p") || node;
    const replace = block === node || (block.children.length === 1 &&
      block.firstElementChild === node && block.textContent.trim() === node.textContent.trim());
    const state = {};
    active.set(node, state);
    function mount(id) {
      if (active.get(node) !== state) {
        return;
      }
      if (!root.contains(node) || (video.code && candidate(node)?.code !== video.code)) {
        active.delete(node);
        return;
      }
      state.card = player(id, config);
      if (replace) {
        block.replaceWith(state.card);
      } else {
        block.after(state.card);
      }
    }
    if (video.id) {
      mount(video.id);
    } else {
      resolve(video.code).then(mount).catch(() => {
        if (active.get(node) === state) {
          active.delete(node);
        }
      });
    }
    cleanups.push(() => {
      if (active.get(node) !== state) {
        return;
      }
      active.delete(node);
      if (state.card) {
        if (replace) {
          state.card.replaceWith(block);
        } else {
          state.card.remove();
        }
      }
    });
  }
  return () => cleanups.forEach((cleanup) => cleanup());
}

function insertDialog(event, resolve) {
  const dialog = element("dialog", "dy-insert");
  dialog.setAttribute("aria-label", "插入抖音视频");
  const form = element("form", "dy-form");
  const label = element("label", "dy-label", "插入抖音视频");
  const input = element("textarea", "dy-input");
  input.rows = 4;
  input.maxLength = 8192;
  input.placeholder = "粘贴抖音视频链接或分享文案";
  input.autofocus = true;
  label.append(input);
  const status = element("div", "dy-status", resolve ? "将提取第一个视频链接，仅插入视频。" : "请使用完整视频链接。本站暂未启用短链解析。");
  status.setAttribute("role", "status");
  const controls = element("div", "dy-controls");
  const cancel = element("button", "btn btn-default", "取消");
  cancel.type = "button";
  cancel.addEventListener("click", () => dialog.close());
  const submit = element("button", "btn btn-primary", "插入视频");
  submit.type = "submit";
  controls.append(cancel, submit);
  form.append(label, status, controls);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (submit.disabled) {
      return;
    }
    const video = extractVideo(input.value);
    if (!video || (!video.id && !resolve)) {
      status.textContent = video ? "本站未配置短链解析，请粘贴 www.douyin.com/video/ 开头的完整链接。" : "没有找到支持的抖音视频链接，请检查后重试。";
      input.focus();
      return;
    }
    submit.disabled = input.readOnly = true;
    status.textContent = "正在解析视频…";
    try {
      const id = video.id || await resolve(video.code);
      if (dialog.open) {
        event.addText(`\n\n[抖音视频](${VIDEO_ROOT}${id})\n\n`);
        dialog.close();
      }
    } catch {
      status.textContent = "插入失败，请检查链接或改用完整视频地址。";
    } finally {
      submit.disabled = input.readOnly = false;
    }
  });
  dialog.append(form);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

export default apiInitializer((api) => {
  if (!settings.enabled) {
    return;
  }
  const resolve = createResolver(settings.resolver_url);
  api.decorateCookedElement((root) => decorate(root, settings, resolve), {
    id: "douyin-embed",
  });
  if (settings.composer_button && api.addComposerToolbarPopupMenuOption) {
    api.addComposerToolbarPopupMenuOption({
      name: "douyin-embed",
      icon: "video",
      label: themePrefix("insert_video"),
      action: (event) => insertDialog(event, resolve),
    });
  }
});
