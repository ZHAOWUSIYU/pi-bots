// Rich text for messages: Markdown (marked) made safe (DOMPurify), code highlighted (highlight.js),
// ```mermaid``` drawn as diagrams, images shown and opened large on click.
(function () {
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  let mermaidReady = false, mid = 0;
  if (window.mermaid) {
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: "base",
      themeVariables: { fontFamily: '"PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif', fontSize: "13px", primaryColor: "#f3f0fc", primaryBorderColor: "#b8a8ea", primaryTextColor: "#2b2f38", lineColor: "#9aa0ab", secondaryColor: "#eef5ff", tertiaryColor: "#f6f7f9" } });
    mermaidReady = true;
  }
  const renderer = new marked.Renderer();
  renderer.code = function ({ text, lang }) {
    const l = String(lang || "").trim().split(/\s+/)[0].toLowerCase();
    if (l === "mermaid") return `<div class="mmd" data-src="${esc(text)}"><pre class="mmd-src">${esc(text)}</pre></div>`;
    let html = esc(text), label = l || "";
    if (window.hljs) {
      try {
        if (l && hljs.getLanguage(l)) html = hljs.highlight(text, { language: l, ignoreIllegals: true }).value;
        else if (!l && text.length < 20000) { const r = hljs.highlightAuto(text); html = r.value; }
      } catch {}
    }
    return `<div class="code"><div class="code-h"><span>${esc(label)}</span><button class="copy" type="button">复制</button></div><pre><code class="hljs">${html}</code></pre></div>`;
  };
  renderer.link = function ({ href, title, text }) {
    return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer"${title ? ` title="${esc(title)}"` : ""}>${this.parser.parseInline(arguments[0].tokens)}</a>`;
  };
  renderer.image = function ({ href, title, text }) {
    return `<img class="zoom" src="${esc(href)}" alt="${esc(text)}"${title ? ` title="${esc(title)}"` : ""} loading="lazy">`;
  };
  marked.use({ renderer, gfm: true, breaks: true });

  window.renderMD = function (src) {
    const raw = marked.parse(String(src || ""));
    // task list checkboxes are kept (disabled); forms and styles are not
    return DOMPurify.sanitize(raw, { ADD_ATTR: ["target", "data-src", "loading"], ADD_TAGS: ["details", "summary"], FORBID_TAGS: ["style", "form"] });
  };
  window.renderImages = function (imgs) {
    if (!imgs || !imgs.length) return "";
    return `<div class="imgs">${imgs.map(i => `<img class="zoom" src="${esc(i.url)}" alt="${esc(i.name || "")}" title="${esc(i.name || "")}" loading="lazy">`).join("")}</div>`;
  };
  // after HTML is in the page: draw diagrams, wire copy buttons
  window.hydrate = async function (root) {
    for (const b of root.querySelectorAll(".code .copy:not([data-w])")) {
      b.dataset.w = "1";
      b.onclick = async () => { const t = b.closest(".code").querySelector("code").innerText; try { await navigator.clipboard.writeText(t); b.textContent = "已复制"; setTimeout(() => (b.textContent = "复制"), 1200); } catch {} };
    }
    if (!mermaidReady) return;
    for (const d of root.querySelectorAll(".mmd:not([data-done])")) {
      d.dataset.done = "1";
      const src = d.querySelector(".mmd-src")?.textContent || "";
      try {
        const { svg } = await mermaid.render("mmd" + (++mid), src);
        d.innerHTML = svg; d.classList.add("ok");
      } catch (e) {
        d.classList.add("bad");
        d.insertAdjacentHTML("afterbegin", `<div class="mmd-err">图没画出来：${esc(String(e?.message || e).split("\n")[0])}</div>`);
        document.getElementById("d" + "mmd" + mid)?.remove();
      }
    }
  };
  // a click on any image opens it large
  document.addEventListener("click", e => {
    const img = e.target.closest && e.target.closest("img.zoom");
    if (!img) return;
    const lb = document.getElementById("lightbox");
    lb.querySelector("img").src = img.src; lb.classList.add("show");
  });
})();
