// Рендер каталога демонстраций из манифеста window.DEMOS (demos.js)
(function () {
  "use strict";

  const demos = window.DEMOS || [];
  const list = document.getElementById("demo-list");
  const filters = document.getElementById("filters");
  const count = document.getElementById("demo-count");

  let activeTopic = null;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function plural(n, one, few, many) {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
    return many;
  }

  function card(demo, index) {
    const link = el("a", "card");
    link.href = demo.url || demo.slug + ".html";

    const preview = el("div", "card__preview");
    const img = el("img");
    img.src = demo.preview || demo.slug + "/preview.svg";
    img.alt = "";
    img.loading = "lazy";
    preview.append(img);

    const body = el("div", "card__body");
    const meta = el("div", "card__meta");
    meta.append(el("span", "pill", demo.topic), el("span", "card__num mono", String(index + 1).padStart(2, "0")));

    body.append(meta, el("h2", "card__title", demo.title), el("p", "card__desc", demo.description));

    if (demo.tags && demo.tags.length) {
      const tags = el("ul", "card__tags");
      demo.tags.forEach((tag) => tags.append(el("li", null, tag)));
      body.append(tags);
    }

    body.append(el("span", "card__cta", demo.url ? "Открыть демонстрацию ↗" : "Открыть демонстрацию →"));
    link.append(preview, body);
    return link;
  }

  function render() {
    list.replaceChildren();
    const shown = demos.filter((d) => !activeTopic || d.topic === activeTopic);
    shown.forEach((demo) => list.append(card(demo, demos.indexOf(demo))));

    if (!demos.length) {
      list.append(el("p", "empty", "Пока здесь пусто — добавьте первую демонстрацию в demos.js."));
    }

    const n = demos.length;
    count.textContent = n + " " + plural(n, "демонстрация", "демонстрации", "демонстраций");
  }

  function renderFilters() {
    const topics = [...new Set(demos.map((d) => d.topic).filter(Boolean))];
    if (topics.length < 2) return;

    filters.hidden = false;
    [null, ...topics].forEach((topic) => {
      const chip = el("button", "chip", topic || "Все");
      chip.type = "button";
      chip.setAttribute("aria-pressed", String(topic === activeTopic));
      chip.addEventListener("click", () => {
        activeTopic = topic;
        filters.querySelectorAll(".chip").forEach((c) => c.setAttribute("aria-pressed", String(c === chip)));
        render();
      });
      filters.append(chip);
    });
  }

  renderFilters();
  render();
})();
