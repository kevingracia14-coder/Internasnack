/* ==========================================================================
   Interna Snack — Stateless App-Gate Micro-Learning Controller (/gate)
   ========================================================================== */
(function () {
  const STATE_KEY = "internasnack_sppd_state_v2";
  const RECENT_KEY = "internasnack_gate_recent_v1";
  const CONFIG_KEY = "internasnack_gate_config_v1";
  const MAX_RECENT = 30;

  const APPS = {
    instagram: { key: "instagram", name: "Instagram", scheme: "instagram://" },
    tiktok: { key: "tiktok", name: "TikTok", scheme: "tiktok://" },
    threads: { key: "threads", name: "Threads", scheme: "barcelona://" }
  };

  const DIV_LABELS = {
    "tropik-infeksi": "Tropik & Infeksi",
    "kardiologi": "Kardiologi",
    "ginjal-hipertensi": "Nefrologi",
    "pulmonologi": "Pulmonologi",
    "gastroenterohepatologi": "GEH",
    "endokrin-metabolik": "Endokrin",
    "hematologi-onkologi": "HOM",
    "reumatologi": "Reumatologi",
    "geriatri": "Geriatri",
    "alergi-imunologi": "Alergi",
    "psikosomatik-paliatif": "Psikosomatik"
  };

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getTargetApp() {
    try {
      const params = new URLSearchParams(window.location.search);
      const raw = (params.get("app") || "").trim().toLowerCase();
      return APPS[raw] || { key: null, name: "Social Media", scheme: null };
    } catch (_) {
      return { key: null, name: "Social Media", scheme: null };
    }
  }

  function getGateConfig() {
    try {
      const raw = localStorage.getItem(CONFIG_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return {
        shortcutName: (parsed && typeof parsed.shortcutName === "string" && parsed.shortcutName.trim())
          ? parsed.shortcutName.trim()
          : "UnlockSocial",
        useDirectScheme: Boolean(parsed && parsed.useDirectScheme)
      };
    } catch (_) {
      return { shortcutName: "UnlockSocial", useDirectScheme: false };
    }
  }

  function getReadOnlySRS() {
    try {
      const raw = localStorage.getItem(STATE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return (parsed && parsed.srs && typeof parsed.srs === "object") ? parsed.srs : {};
    } catch (_) {
      return {};
    }
  }

  function getRecentIds() {
    try {
      const raw = localStorage.getItem(RECENT_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  function pushRecentId(id) {
    try {
      const prev = getRecentIds().filter((x) => x !== id);
      prev.unshift(id);
      localStorage.setItem(RECENT_KEY, JSON.stringify(prev.slice(0, MAX_RECENT)));
    } catch (_) {}
  }

  function pickRapidFireQuestion() {
    const all = Array.isArray(window.INTERNA_GATE_QUESTIONS) ? window.INTERNA_GATE_QUESTIONS : [];
    if (!all.length) return null;

    const srs = getReadOnlySRS();
    const recentSet = new Set(getRecentIds());
    const now = Date.now();

    let candidates = all.filter((q) => !recentSet.has(q.id));
    if (!candidates.length) candidates = all;

    // Bucket priority: due SRS (0) -> unseen (1) -> other (2)
    function bucketOf(q) {
      const s = srs[q.id];
      if (s && s.nextReview && s.nextReview <= now) return 0;
      if (!s || !s.attempts) return 1;
      return 2;
    }

    function stemLen(q) {
      return (q.v ? q.v.length : 0) + (q.l ? q.l.length : 0);
    }

    const sorted = candidates
      .map((q) => ({ q, b: bucketOf(q), len: stemLen(q) }))
      .sort((a, b) => (a.b !== b.b ? a.b - b.b : a.len - b.len));

    const bestBucket = sorted[0].b;
    const topPool = sorted.filter((item) => item.b === bestBucket).slice(0, 25);
    const chosen = topPool[Math.floor(Math.random() * topPool.length)].q;

    // Shuffle options while preserving correct index
    const indexedOpts = chosen.o.map((text, idx) => ({ text, isCorrect: idx === chosen.c }));
    for (let i = indexedOpts.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [indexedOpts[i], indexedOpts[j]] = [indexedOpts[j], indexedOpts[i]];
    }

    pushRecentId(chosen.id);

    return {
      id: chosen.id,
      divLabel: DIV_LABELS[chosen.div] || chosen.div || "Interna",
      vignette: chosen.v,
      leadIn: chosen.l,
      options: indexedOpts.map((x) => x.text),
      correctIndex: indexedOpts.findIndex((x) => x.isCorrect),
      explanation: chosen.e || ""
    };
  }

  function buildUnlockUrl(app) {
    if (!app || !app.key) return null;
    const cfg = getGateConfig();
    if (cfg.useDirectScheme && app.scheme) {
      return app.scheme;
    }
    return (
      "shortcuts://run-shortcut?name=" +
      encodeURIComponent(cfg.shortcutName) +
      "&input=text&text=" +
      encodeURIComponent(app.key)
    );
  }

  const targetApp = getTargetApp();
  let currentQ = pickRapidFireQuestion();
  let selectedIdx = null;
  let status = "answering"; // 'answering' | 'wrong' | 'correct'

  function render() {
    const root = document.getElementById("gate-root");
    if (!root) return;

    if (!currentQ) {
      root.innerHTML = `
        <div class="gate-card text-center">
          <h1 class="text-lg font-bold mb-2">Bank Soal Tidak Tersedia</h1>
          <p class="text-sm text-[var(--text-secondary)] mb-4">Gagal memuat soal rapid-fire. Coba muat ulang halaman.</p>
          <a href="/" class="gate-btn-primary">Buka Interna Snack</a>
        </div>
      `;
      return;
    }

    const letters = ["A", "B", "C", "D", "E"];
    const optionsHtml = currentQ.options
      .map((opt, idx) => {
        let cls = "gate-option";
        if (status !== "answering") {
          if (idx === currentQ.correctIndex) cls += " is-correct";
          else if (idx === selectedIdx) cls += " is-wrong";
        }
        return `
          <button type="button" class="${cls}" data-idx="${idx}" ${status !== "answering" ? "disabled" : ""}>
            <span class="gate-option-key">${letters[idx] || idx + 1}</span>
            <span>${escapeHtml(opt)}</span>
          </button>
        `;
      })
      .join("");

    let footerHtml = "";
    if (status === "wrong") {
      footerHtml = `
        <div class="gate-feedback is-wrong">
          <div class="font-bold text-sm mb-1" style="color: var(--accent-coral);">Belum tepat — baca ringkasannya dulu:</div>
          <p class="text-[var(--text-primary)] m-0">${escapeHtml(currentQ.explanation || "Pelajari kembali konsep utamanya sebelum lanjut.")}</p>
        </div>
        <div class="mt-3">
          <button type="button" id="gate-next-btn" class="gate-btn-primary">Soal Berikutnya</button>
        </div>
      `;
    } else if (status === "correct") {
      const unlockUrl = buildUnlockUrl(targetApp);
      const resistLabel = targetApp.key
        ? `Gak jadi buka ${escapeHtml(targetApp.name)}`
        : "Buka Interna Snack";
      const proceedBtn = unlockUrl
        ? `<a href="${escapeHtml(unlockUrl)}" id="gate-proceed-btn" class="gate-btn-secondary">Lanjut ke ${escapeHtml(targetApp.name)}</a>`
        : "";

      footerHtml = `
        <div class="gate-feedback is-correct">
          <div class="font-bold text-sm" style="color: var(--viz-green);">Tepat! Gerbang terbuka.</div>
          ${currentQ.explanation ? `<p class="text-[var(--text-secondary)] mt-1 mb-0 text-xs">${escapeHtml(currentQ.explanation)}</p>` : ""}
        </div>
        <div class="mt-3 flex flex-col gap-2.5">
          <a href="/" class="gate-btn-primary">${resistLabel}</a>
          ${proceedBtn}
        </div>
      `;
    }

    root.innerHTML = `
      <div class="flex items-center justify-between mb-3 px-1">
        <span class="gate-pill">Gate: ${escapeHtml(targetApp.name)}</span>
        <a href="/gate/setup" class="text-xs font-semibold no-underline" style="color: var(--text-muted);">Setup Shortcuts</a>
      </div>

      <section class="gate-card">
        <div class="flex items-center justify-between gap-2 mb-3">
          <span class="gate-div-pill">${escapeHtml(currentQ.divLabel)}</span>
          <span class="text-xs font-mono" style="color: var(--text-muted);">1 soal cepat</span>
        </div>

        <p class="text-[14.5px] leading-relaxed mb-2.5" style="color: var(--text-primary);">${escapeHtml(currentQ.vignette)}</p>
        ${currentQ.leadIn ? `<p class="text-[14px] font-semibold leading-snug mb-3.5" style="color: var(--text-primary);">${escapeHtml(currentQ.leadIn)}</p>` : ""}

        <div class="flex flex-col gap-2" id="gate-options">
          ${optionsHtml}
        </div>

        ${footerHtml}
      </section>
    `;

    if (status === "answering") {
      root.querySelectorAll(".gate-option").forEach((btn) => {
        btn.addEventListener("click", function () {
          selectedIdx = Number(this.getAttribute("data-idx"));
          status = selectedIdx === currentQ.correctIndex ? "correct" : "wrong";
          render();
        });
      });
    } else if (status === "wrong") {
      const nextBtn = document.getElementById("gate-next-btn");
      if (nextBtn) {
        nextBtn.addEventListener("click", function () {
          currentQ = pickRapidFireQuestion();
          selectedIdx = null;
          status = "answering";
          render();
        });
      }
    }
  }

  render();
})();
