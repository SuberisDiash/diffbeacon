const state = {
  meta: null,
  kpis: null,
  watches: [],
  filter: 'all',
  search: '',
  checkingIds: new Set(),
  activeWatchId: null,
  activeSnapshots: [],
  selectedSnapshotId: null,
};

const PRESETS = {
  saas_pricing: {
    name: 'Competitor SaaS Pricing',
    url: 'https://example.com/pricing',
    category: 'pricing',
    mode: 'price_stock',
    selector: '',
    provider: 'auto',
    intervalMinutes: 360,
    ruleType: 'any_change',
    ruleValue: '',
  },
  ecommerce_price: {
    name: 'Product Price & Stock Watch',
    url: 'https://example.com/product/flagship',
    category: 'ecommerce',
    mode: 'price_stock',
    selector: '',
    provider: 'auto',
    intervalMinutes: 60,
    ruleType: 'price_drop_pct',
    ruleValue: '10',
  },
  changelog: {
    name: 'Competitor Changelog',
    url: 'https://example.com/changelog',
    category: 'changelog',
    mode: 'text_diff',
    selector: 'main',
    provider: 'auto',
    intervalMinutes: 1440,
    ruleType: 'any_change',
    ruleValue: '',
  },
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(price, currency) {
  if (price === null || price === undefined) return '—';
  const code = (currency || 'USD').toUpperCase();
  const num = Number(price);
  if (!Number.isFinite(num)) return '—';
  if (code === 'USD') return `$${num.toFixed(2)}`;
  if (code === 'EUR') return `€${num.toFixed(2)}`;
  if (code === 'GBP') return `£${num.toFixed(2)}`;
  if (code === 'JPY') return `¥${Math.round(num).toLocaleString()}`;
  return `${code} ${num.toFixed(2)}`;
}

function formatStock(stock) {
  switch (stock) {
    case 'in_stock': return { label: 'In Stock', cls: 'tag-emerald' };
    case 'out_of_stock': return { label: 'Out of Stock', cls: 'pill-blocked' };
    case 'limited': return { label: 'Limited Stock', cls: 'tag-amber' };
    case 'preorder': return { label: 'Pre-Order', cls: 'tag-sky' };
    default: return null;
  }
}

function formatRelativeTime(iso) {
  if (!iso) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 45) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

function formatInterval(mins) {
  if (mins === 15) return '15m';
  if (mins === 60) return '1h';
  if (mins === 360) return '6h';
  if (mins === 1440) return '24h';
  return `${mins}m`;
}

let toastTimer = null;
function showToast(message, isError = false) {
  const el = $('toast');
  el.textContent = message;
  el.classList.remove('hidden', 'toast-error');
  if (isError) el.classList.add('toast-error');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3800);
}

async function apiFetch(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  if (res.status === 401 && !path.startsWith('/api/auth/')) {
    $('authOverlay').classList.remove('hidden');
    throw new Error('Authentication required');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

/* Theme */
function initTheme() {
  const saved = localStorage.getItem('diffbeacon_theme') || 'dark';
  applyTheme(saved);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  $('themeIcon').textContent = theme === 'dark' ? '☀️' : '🌙';
  localStorage.setItem('diffbeacon_theme', theme);
}

/* Initial Load */
async function bootstrap() {
  initTheme();
  bindEvents();

  try {
    const meta = await apiFetch('/api/meta');
    state.meta = meta;
    $('appVersionBadge').textContent = `v${meta.version}`;
    $('bannerDisclosure').textContent = meta.affiliateDisclosure;
    $('footerDisclosure').textContent = meta.affiliateDisclosure;

    if (meta.affiliateLinks?.block) {
      $('blockFirecrawlLink').href = meta.affiliateLinks.block.firecrawl;
      $('blockBrightdataLink').href = meta.affiliateLinks.block.brightdata;
      $('blockApifyLink').href = meta.affiliateLinks.block.apify;
    }
    if (meta.affiliateLinks?.app?.railway) {
      $('localhostRailwayLink').href = meta.affiliateLinks.app.railway;
    }

    if (meta.authEnabled) {
      $('logoutBtn').classList.toggle('hidden', !meta.authenticated);
      if (!meta.authenticated) {
        $('authOverlay').classList.remove('hidden');
        return;
      }
    } else if (!sessionStorage.getItem('dismiss_no_auth')) {
      $('noAuthBanner').classList.remove('hidden');
    }

    const host = window.location.hostname;
    const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0';
    if (isLocal && !sessionStorage.getItem('dismiss_railway_tip')) {
      $('localhostRailwayBanner').classList.remove('hidden');
    }

    await loadDashboard();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function loadDashboard() {
  const data = await apiFetch('/api/dashboard');
  state.kpis = data.kpis;
  state.watches = data.watches;
  renderKpis();
  renderWatches();
}

function renderKpis() {
  const k = state.kpis;
  if (!k) return;
  $('kpiTotal').textContent = String(k.totalWatches);
  $('kpiActive').textContent = String(k.activeWatches);
  $('kpiChanges').textContent = String(k.changes24h);
  $('kpiBlocked').textContent = String(k.blockedWatches);

  const providersEl = $('kpiProviders');
  const entries = [
    { key: 'direct', label: 'Direct', on: true },
    { key: 'firecrawl', label: 'Firecrawl', on: Boolean(k.providers.firecrawl) },
    { key: 'brightdata', label: 'Bright Data', on: Boolean(k.providers.brightdata) },
    { key: 'apify', label: 'Apify', on: Boolean(k.providers.apify) },
  ];
  providersEl.innerHTML = entries
    .map(
      (p) =>
        `<button type="button" class="provider-chip ${p.on ? 'on' : ''}" data-open-providers="1">${p.on ? '● ' : '○ '}${escapeHtml(p.label)}</button>`
    )
    .join('');

  $('blockedUpgradeBanner').classList.toggle('hidden', k.blockedWatches === 0);
}

function getFilteredWatches() {
  const q = state.search.trim().toLowerCase();
  return state.watches.filter((w) => {
    if (state.filter === 'changed' && w.lastStatus !== 'changed') return false;
    if (state.filter === 'blocked' && w.lastStatus !== 'blocked') return false;
    if (state.filter === 'active' && !w.enabled) return false;
    if (state.filter === 'paused' && w.enabled) return false;

    if (q) {
      const hay = `${w.name} ${w.url} ${w.category} ${w.lastError || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderStatusPill(watch) {
  if (!watch.enabled) return '<span class="pill pill-paused">Paused</span>';
  switch (watch.lastStatus) {
    case 'ok': return '<span class="pill pill-ok">OK</span>';
    case 'changed': return '<span class="pill pill-changed">Changed</span>';
    case 'blocked': return '<span class="pill pill-blocked">Blocked</span>';
    case 'error': return '<span class="pill pill-error">Error</span>';
    default: return '<span class="pill">Pending</span>';
  }
}

function renderWatches() {
  const container = $('watchesContainer');
  const list = getFilteredWatches();

  if (state.watches.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <h3>No watches yet</h3>
        <p class="muted">
          Track competitor SaaS pricing tiers, e-commerce price drops, stock restocks, or product changelogs.
          Start free with Direct HTTP — upgrade any blocked target with Strict BYOK keys.
        </p>
        <button type="button" class="btn btn-primary" data-empty-add="1">+ Create Your First Watch</button>
      </div>
    `;
    return;
  }

  if (list.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <h3>No matching watches</h3>
        <p class="muted">Try clearing your search filter or switching tabs.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = list
    .map((w) => {
      const stock = formatStock(w.lastStockStatus);
      const isChecking = state.checkingIds.has(w.id);
      const cardClasses = [
        'watch-card',
        w.lastStatus === 'blocked' ? 'is-blocked' : '',
        !w.enabled ? 'is-paused' : '',
      ]
        .filter(Boolean)
        .join(' ');

      const noteHtml =
        w.lastStatus === 'blocked'
          ? `<div class="small" style="color: var(--rose)">⚠ ${escapeHtml(w.lastError || 'Blocked by target')} — <a href="#" data-action="inspect" data-id="${w.id}">See BYOK unlock guide</a></div>`
          : w.lastError
            ? `<div class="small" style="color: var(--rose)">Error: ${escapeHtml(w.lastError)}</div>`
            : '';

      return `
        <article class="${cardClasses}" data-watch-id="${w.id}">
          <div class="watch-main">
            <div class="watch-title-row">
              ${renderStatusPill(w)}
              <span class="watch-name" data-action="inspect" data-id="${w.id}">${escapeHtml(w.name)}</span>
              <span class="tag">${escapeHtml(w.category)}</span>
              <span class="tag tag-sky">${escapeHtml(w.mode)}</span>
              ${w.lastProviderUsed ? `<span class="tag tag-indigo">via ${escapeHtml(w.lastProviderUsed)}</span>` : ''}
            </div>
            <a href="${escapeHtml(w.url)}" target="_blank" rel="noopener noreferrer" class="small muted url-truncate">${escapeHtml(w.url)}</a>
            <div class="watch-meta-row">
              <span>Every ${formatInterval(w.intervalMinutes)}</span>
              <span>&bull;</span>
              <span>Rule: <code>${escapeHtml(w.ruleType)}${w.ruleValue ? ` (${escapeHtml(w.ruleValue)})` : ''}</code></span>
              <span>&bull;</span>
              <span>Checked: ${formatRelativeTime(w.lastCheckedAt)}</span>
              ${w.lastChangedAt ? `<span>&bull;</span><span>Last change: ${formatRelativeTime(w.lastChangedAt)}</span>` : ''}
            </div>
            ${noteHtml}
          </div>

          <div class="watch-metrics">
            <div class="price-readout">${formatMoney(w.lastPrice, w.lastCurrency)}</div>
            ${stock ? `<span class="tag ${stock.cls}">${stock.label}</span>` : '<span class="small muted">No stock tag</span>'}
          </div>

          <div class="watch-actions">
            <button class="btn btn-primary btn-xs" data-action="check" data-id="${w.id}" ${isChecking ? 'disabled' : ''}>
              ${isChecking ? 'Checking...' : 'Check Now'}
            </button>
            <button class="btn btn-secondary btn-xs" data-action="inspect" data-id="${w.id}">Diff</button>
            <button class="btn btn-ghost btn-xs" data-action="edit" data-id="${w.id}">Edit</button>
            <button class="btn btn-ghost btn-xs" data-action="toggle" data-id="${w.id}">${w.enabled ? 'Pause' : 'Resume'}</button>
            <button class="btn btn-danger-ghost btn-xs" data-action="delete" data-id="${w.id}">Delete</button>
          </div>
        </article>
      `;
    })
    .join('');
}

/* Watch Detail Drawer */
async function openWatchDrawer(watchId) {
  state.activeWatchId = watchId;
  $('detailDrawerBackdrop').classList.remove('hidden');
  $('drawerBody').innerHTML = '<p class="muted">Loading watch history...</p>';

  try {
    const data = await apiFetch(`/api/watches/${watchId}`);
    state.activeSnapshots = data.snapshots || [];
    const firstDiffSnap =
      state.activeSnapshots.find((s) => s.diffJson && s.diffJson.hunks && s.diffJson.hunks.length > 0) ||
      state.activeSnapshots[0] ||
      null;
    state.selectedSnapshotId = firstDiffSnap ? firstDiffSnap.id : null;
    renderWatchDrawer(data.watch);
  } catch (err) {
    $('drawerBody').innerHTML = `<div class="alert-inline alert-danger">${escapeHtml(err.message)}</div>`;
  }
}

function buildPriceSparkline(snapshots) {
  const priced = snapshots
    .filter((s) => s.extractedPrice !== null && s.extractedPrice !== undefined)
    .slice(0, 25)
    .reverse();

  if (priced.length === 0) {
    return '<p class="small muted">No price readings captured yet.</p>';
  }

  const latest = priced[priced.length - 1];
  const min = Math.min(...priced.map((p) => p.extractedPrice));
  const max = Math.max(...priced.map((p) => p.extractedPrice));

  if (priced.length === 1) {
    return `
      <div class="sparkline-wrap">
        <div>
          <div class="price-readout">${formatMoney(latest.extractedPrice, latest.currency)}</div>
          <div class="small muted">1 reading recorded — run more checks to plot trend</div>
        </div>
      </div>
    `;
  }

  const w = 420;
  const h = 72;
  const pad = 8;
  const span = max - min || 1;
  const points = priced.map((p, idx) => {
    const x = pad + (idx / (priced.length - 1)) * (w - pad * 2);
    const y = h - pad - ((p.extractedPrice - min) / span) * (h - pad * 2);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), price: p.extractedPrice };
  });

  const polyline = points.map((pt) => `${pt.x},${pt.y}`).join(' ');
  const dots = points
    .map((pt) => `<circle cx="${pt.x}" cy="${pt.y}" r="3" fill="#10b981" />`)
    .join('');

  return `
    <div class="sparkline-wrap">
      <div>
        <div class="price-readout">${formatMoney(latest.extractedPrice, latest.currency)}</div>
        <div class="small muted">Min ${formatMoney(min, latest.currency)} &middot; Max ${formatMoney(max, latest.currency)} (${priced.length} checks)</div>
      </div>
      <svg class="sparkline-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Price history trend">
        <polyline fill="none" stroke="#10b981" stroke-width="2.5" points="${polyline}" />
        ${dots}
      </svg>
    </div>
  `;
}

function renderDiffViewer(snapshot) {
  if (!snapshot) {
    return '<p class="small muted">Run a check to capture your first snapshot.</p>';
  }

  if (snapshot.status === 'blocked' || snapshot.status === 'error') {
    return `<div class="alert-inline alert-danger">${escapeHtml(snapshot.blockReason || 'Check failed')}</div>`;
  }

  const diff = snapshot.diffJson;
  if (diff && Array.isArray(diff.hunks) && diff.hunks.length > 0) {
    const hunkHtml = diff.hunks
      .map((hunk, i) => {
        const linesHtml = hunk.lines
          .map((line) => {
            const prefix = line.type === 'add' ? '+ ' : line.type === 'remove' ? '- ' : '  ';
            return `<div class="diff-line ${line.type}">${escapeHtml(prefix + line.text)}</div>`;
          })
          .join('');
        return (i > 0 ? '<div class="diff-hunk-sep">···</div>' : '') + linesHtml;
      })
      .join('');

    return `
      <div class="small muted" style="margin-bottom: 8px">
        <strong>${escapeHtml(snapshot.diffSummary || 'Changes detected')}</strong>
        (${diff.addedLines} added, ${diff.removedLines} removed)
      </div>
      <div class="diff-box">${hunkHtml}</div>
    `;
  }

  const preview = (snapshot.extractedText || '').slice(0, 2200);
  return `
    <div class="small muted" style="margin-bottom: 8px">
      ${escapeHtml(snapshot.diffSummary || 'Baseline or unchanged snapshot — showing extracted text preview')}
    </div>
    <div class="diff-box">
      <div class="diff-line context">${escapeHtml(preview || '(empty extracted text)')}</div>
    </div>
  `;
}

function renderWatchDrawer(watch) {
  $('drawerTitle').textContent = watch.name;
  $('drawerUrl').textContent = watch.url;
  $('drawerUrl').href = watch.url;

  const selectedSnap =
    state.activeSnapshots.find((s) => s.id === state.selectedSnapshotId) ||
    state.activeSnapshots[0] ||
    null;

  const stock = formatStock(watch.lastStockStatus);

  let blockedSection = '';
  if (watch.lastStatus === 'blocked' && watch.lastUpgradeHint) {
    const hint = watch.lastUpgradeHint;
    const cards = (hint.recommended || [])
      .map(
        (opt) => `
          <div class="upgrade-card">
            <div class="upgrade-card-top">
              <strong>${escapeHtml(opt.label)}</strong>
              <span class="tag tag-indigo">${escapeHtml(opt.badge)}</span>
            </div>
            <p class="small muted">${escapeHtml(opt.setupNote)}</p>
            <div class="small">Env: ${opt.envVars.map((v) => `<code>${escapeHtml(v)}</code>`).join(' ')}</div>
            <a href="${escapeHtml(opt.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-xs">Open ${escapeHtml(opt.label)} &rarr;</a>
          </div>
        `
      )
      .join('');

    blockedSection = `
      <section class="upgrade-banner">
        <div>
          <span class="pill pill-blocked">Block Diagnostics (${escapeHtml(hint.code)})</span>
          <h3>${escapeHtml(hint.summary)}</h3>
          <p class="small" style="color: var(--rose); margin-bottom: 6px;"><strong>Reason:</strong> ${escapeHtml(hint.reason)}</p>
          <p class="small muted">${escapeHtml(hint.whyBlocked)}</p>
        </div>
        <div class="upgrade-cards">${cards}</div>
        <p class="disclosure-note">${escapeHtml(hint.disclosure)}</p>
      </section>
    `;
  }

  const rowsHtml = state.activeSnapshots
    .map(
      (s) => `
        <tr class="clickable ${selectedSnap && selectedSnap.id === s.id ? 'selected-row' : ''}" data-select-snapshot="${s.id}">
          <td>${escapeHtml(formatRelativeTime(s.checkedAt))}</td>
          <td><span class="pill pill-${escapeHtml(s.status)}">${escapeHtml(s.status)}</span></td>
          <td><code>${escapeHtml(s.providerUsed)}</code></td>
          <td>${s.httpStatus ?? '—'}</td>
          <td>${formatMoney(s.extractedPrice, s.currency)}</td>
          <td>${s.latencyMs}ms</td>
          <td>${escapeHtml((s.diffSummary || s.blockReason || 'No change').slice(0, 72))}</td>
        </tr>
      `
    )
    .join('');

  $('drawerBody').innerHTML = `
    <div class="watch-meta-row">
      ${renderStatusPill(watch)}
      <span class="tag">${escapeHtml(watch.category)}</span>
      <span class="tag tag-sky">${escapeHtml(watch.mode)}</span>
      ${watch.selector ? `<span class="tag">CSS: <code>${escapeHtml(watch.selector)}</code></span>` : ''}
      <span class="tag">Provider: <code>${escapeHtml(watch.provider)}</code></span>
      ${watch.lastProviderUsed ? `<span class="tag tag-indigo">Last used: ${escapeHtml(watch.lastProviderUsed)}</span>` : ''}
      ${stock ? `<span class="tag ${stock.cls}">${stock.label}</span>` : ''}
    </div>

    ${blockedSection}

    <section class="drawer-section">
      <h3>Price Trend</h3>
      ${buildPriceSparkline(state.activeSnapshots)}
    </section>

    <section class="drawer-section">
      <h3>Visual Diff Viewer ${selectedSnap ? `<span class="small muted">(${escapeHtml(new Date(selectedSnap.checkedAt).toLocaleString())})</span>` : ''}</h3>
      ${renderDiffViewer(selectedSnap)}
    </section>

    <section class="drawer-section">
      <h3>Snapshot History (${state.activeSnapshots.length})</h3>
      ${
        state.activeSnapshots.length === 0
          ? '<p class="small muted">No snapshots yet.</p>'
          : `<div style="overflow-x:auto">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Status</th>
                    <th>Provider</th>
                    <th>HTTP</th>
                    <th>Price</th>
                    <th>Latency</th>
                    <th>Summary</th>
                  </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
              </table>
            </div>`
      }
    </section>
  `;
}

/* Add/Edit Watch Modal */
function openWatchModal(watch = null, presetKey = null) {
  $('watchFormError').classList.add('hidden');
  const source = watch || (presetKey ? PRESETS[presetKey] : null);

  $('watchModalTitle').textContent = watch ? 'Edit Watch' : 'Add Watch';
  $('watchIdInput').value = watch ? watch.id : '';
  $('watchNameInput').value = source?.name || '';
  $('watchUrlInput').value = source?.url || '';
  $('watchCategoryInput').value = source?.category || 'pricing';
  $('watchModeInput').value = source?.mode || 'price_stock';
  $('watchSelectorInput').value = source?.selector || '';
  $('watchProviderInput').value = source?.provider || 'auto';
  $('watchIntervalInput').value = String(source?.intervalMinutes || 60);
  $('watchRuleTypeInput').value = source?.ruleType || 'any_change';
  $('watchRuleValueInput').value = source?.ruleValue || '';
  $('watchEnabledInput').checked = watch ? Boolean(watch.enabled) : true;

  updateRuleValuePlaceholder();
  $('watchModalBackdrop').classList.remove('hidden');
  $('watchNameInput').focus();
}

function updateRuleValuePlaceholder() {
  const rule = $('watchRuleTypeInput').value;
  const label = $('ruleValueLabel');
  const input = $('watchRuleValueInput');
  if (rule === 'price_drop_pct') {
    label.textContent = 'Minimum Drop %';
    input.placeholder = 'e.g. 10 (for 10% drop)';
  } else if (rule === 'price_below') {
    label.textContent = 'Target Price Threshold';
    input.placeholder = 'e.g. 79.99';
  } else if (rule === 'keyword_match') {
    label.textContent = 'Keywords (comma-separated)';
    input.placeholder = 'e.g. Enterprise, Free Tier, Discount';
  } else {
    label.textContent = 'Rule Value (not required)';
    input.placeholder = 'Optional';
  }
}

/* Providers Modal */
function openProvidersModal() {
  const providers = state.kpis?.providers || state.meta?.providers || { direct: true };
  const links = state.meta?.affiliateLinks?.app || {
    railway: 'https://go.shopintel.dev/railway?src=diffbeacon-app',
    firecrawl: 'https://go.shopintel.dev/firecrawl?src=diffbeacon-app',
    brightdata: 'https://go.shopintel.dev/brightdata?src=diffbeacon-app',
    apify: 'https://go.shopintel.dev/apify?src=diffbeacon-app',
  };

  $('providersModalBody').innerHTML = `
    <div class="provider-grid">
      <div class="provider-card">
        <div class="provider-card-head">
          <strong>Direct HTTP Fetcher</strong>
          <span class="pill pill-ok">Active &middot; Free</span>
        </div>
        <p class="small muted">Zero API keys required. Great for standard HTML pages, docs, changelogs, and unprotected pricing pages. Includes built-in block &amp; JS-shell detection.</p>
        <div class="small">Env vars: <em>None required</em></div>
      </div>

      <div class="provider-card">
        <div class="provider-card-head">
          <strong>Firecrawl</strong>
          <span class="pill ${providers.firecrawl ? 'pill-ok' : ''}">${providers.firecrawl ? 'Configured' : 'Not Configured'}</span>
        </div>
        <p class="small muted">Best for JavaScript-rendered SaaS pricing pages and clean Markdown extraction. Used automatically in <code>auto</code> mode when JS shells or pricing blocks occur.</p>
        <div class="small">Set: <code>FIRECRAWL_API_KEY</code></div>
        <a href="${escapeHtml(links.firecrawl)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-xs">Get Firecrawl API Key &rarr;</a>
      </div>

      <div class="provider-card">
        <div class="provider-card-head">
          <strong>Bright Data Web Unlocker</strong>
          <span class="pill ${providers.brightdata ? 'pill-ok' : ''}">${providers.brightdata ? 'Configured' : 'Not Configured'}</span>
        </div>
        <p class="small muted">Best for Cloudflare challenges, HTTP 403/429 blocks, and heavily protected retail/e-commerce stores.</p>
        <div class="small">Set: <code>BRIGHTDATA_API_KEY</code> (optional <code>BRIGHTDATA_ZONE</code>)</div>
        <a href="${escapeHtml(links.brightdata)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-xs">Get Bright Data Key &rarr;</a>
      </div>

      <div class="provider-card">
        <div class="provider-card-head">
          <strong>Apify Actors</strong>
          <span class="pill ${providers.apify ? 'pill-ok' : ''}">${providers.apify ? 'Configured' : 'Not Configured'}</span>
        </div>
        <p class="small muted">Best for specialized e-commerce Actors and custom browser scraping pipelines via <code>APIFY_ACTOR_ID</code>.</p>
        <div class="small">Set: <code>APIFY_API_TOKEN</code> (optional <code>APIFY_ACTOR_ID</code>)</div>
        <a href="${escapeHtml(links.apify)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-xs">Get Apify Token &rarr;</a>
      </div>
    </div>

    <div class="channel-box" style="margin-bottom: 12px;">
      <div class="channel-box-head">
        <strong>1-Click 24/7 Hosting on Railway</strong>
        <a href="${escapeHtml(links.railway)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-xs">Deploy on Railway &rarr;</a>
      </div>
      <p class="small muted" style="margin: 0">
        Mount a persistent Railway Volume at <code>/data</code> (<code>DATA_DIR=/data</code>), add any BYOK provider keys under Railway Service Variables, and redeploy.
      </p>
    </div>

    <p class="disclosure-note">${escapeHtml(state.meta?.affiliateDisclosure || '')}</p>
  `;

  $('providersModalBackdrop').classList.remove('hidden');
}

/* Alerts Modal */
async function openAlertsModal() {
  $('alertsFeedback').classList.add('hidden');
  $('alertTestResults').classList.add('hidden');
  $('alertsModalBackdrop').classList.remove('hidden');

  try {
    const data = await apiFetch('/api/alerts/settings');
    renderAlertSettings(data.settings, data.deliveries || []);
  } catch (err) {
    showAlertsFeedback(err.message, true);
  }
}

function renderAlertSettings(s, deliveries) {
  const badge = (configured, source) => {
    if (!configured) return { text: 'Not configured', cls: 'pill' };
    return {
      text: source === 'env' ? 'Active (ENV)' : 'Active (Saved)',
      cls: 'pill pill-ok',
    };
  };

  const tg = badge(s.telegramConfigured, s.sources.telegram);
  $('statusTelegram').textContent = tg.text;
  $('statusTelegram').className = tg.cls;
  $('alertTelegramToken').value = '';
  $('alertTelegramToken').placeholder = s.telegramBotTokenMasked || '123456:ABC-DEF...';
  $('alertTelegramChatId').value = s.telegramChatId || '';

  const dc = badge(s.discordConfigured, s.sources.discord);
  $('statusDiscord').textContent = dc.text;
  $('statusDiscord').className = dc.cls;
  $('alertDiscordUrl').value = '';
  $('alertDiscordUrl').placeholder = s.discordWebhookUrlMasked || 'https://discord.com/api/webhooks/...';

  const sl = badge(s.slackConfigured, s.sources.slack);
  $('statusSlack').textContent = sl.text;
  $('statusSlack').className = sl.cls;
  $('alertSlackUrl').value = '';
  $('alertSlackUrl').placeholder = s.slackWebhookUrlMasked || 'https://hooks.slack.com/services/...';

  const wh = badge(s.webhookConfigured, s.sources.webhook);
  $('statusWebhook').textContent = wh.text;
  $('statusWebhook').className = wh.cls;
  $('alertWebhookUrl').value = s.alertWebhookUrl || '';
  $('alertWebhookSecret').value = '';
  $('alertWebhookSecret').placeholder = s.alertWebhookSecretConfigured
    ? 'Secret configured (leave blank to keep)'
    : 'Optional SHA-256 signing secret';

  renderDeliveries(deliveries);
}

function renderDeliveries(deliveries) {
  if (!deliveries || deliveries.length === 0) {
    $('recentDeliveriesBox').classList.add('hidden');
    return;
  }
  $('recentDeliveriesBox').classList.remove('hidden');
  $('recentDeliveriesList').innerHTML = deliveries
    .slice(0, 8)
    .map(
      (d) => `
        <div class="delivery-row">
          <div>
            <span class="pill ${d.ok ? 'pill-ok' : 'pill-error'}">${d.ok ? 'Sent' : 'Failed'}</span>
            <strong>${escapeHtml(d.channel)}</strong>
            <span class="muted">${escapeHtml(d.eventType)}</span>
            ${d.error ? `<span style="color: var(--rose)">— ${escapeHtml(d.error)}</span>` : ''}
          </div>
          <span class="muted">${formatRelativeTime(d.createdAt)}</span>
        </div>
      `
    )
    .join('');
}

function showAlertsFeedback(msg, isError = false) {
  const el = $('alertsFeedback');
  el.textContent = msg;
  el.className = `alert-inline ${isError ? 'alert-danger' : 'alert-success'}`;
}

/* Events */
function bindEvents() {
  $('themeToggleBtn').addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    applyTheme(cur === 'dark' ? 'light' : 'dark');
  });

  $('dismissNoAuthBtn').addEventListener('click', () => {
    sessionStorage.setItem('dismiss_no_auth', '1');
    $('noAuthBanner').classList.add('hidden');
  });

  $('dismissRailwayBtn').addEventListener('click', () => {
    sessionStorage.setItem('dismiss_railway_tip', '1');
    $('localhostRailwayBanner').classList.add('hidden');
  });

  $('openAddWatchBtn').addEventListener('click', () => openWatchModal());
  $('openProvidersBtn').addEventListener('click', () => openProvidersModal());
  $('bannerOpenProvidersBtn').addEventListener('click', () => openProvidersModal());
  $('openAlertsBtn').addEventListener('click', () => openAlertsModal());
  $('refreshBtn').addEventListener('click', () => loadDashboard());

  $('closeWatchModalBtn').addEventListener('click', () => $('watchModalBackdrop').classList.add('hidden'));
  $('cancelWatchModalBtn').addEventListener('click', () => $('watchModalBackdrop').classList.add('hidden'));
  $('closeProvidersModalBtn').addEventListener('click', () => $('providersModalBackdrop').classList.add('hidden'));
  $('closeAlertsModalBtn').addEventListener('click', () => $('alertsModalBackdrop').classList.add('hidden'));
  $('closeDrawerBtn').addEventListener('click', () => $('detailDrawerBackdrop').classList.add('hidden'));

  $('detailDrawerBackdrop').addEventListener('click', (e) => {
    if (e.target === $('detailDrawerBackdrop')) {
      $('detailDrawerBackdrop').classList.add('hidden');
    }
  });

  $('watchRuleTypeInput').addEventListener('change', updateRuleValuePlaceholder);

  // Filter tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.filter = btn.dataset.filter || 'all';
      renderWatches();
    });
  });

  // Search
  $('searchInput').addEventListener('input', (e) => {
    state.search = e.target.value;
    renderWatches();
  });

  // Quick presets
  document.querySelectorAll('.preset-chip').forEach((btn) => {
    btn.addEventListener('click', () => openWatchModal(null, btn.dataset.preset));
  });

  // KPI provider pills click -> open providers modal
  $('kpiProviders').addEventListener('click', (e) => {
    if (e.target.closest('[data-open-providers]')) {
      openProvidersModal();
    }
  });

  // Watches list delegated actions
  $('watchesContainer').addEventListener('click', async (e) => {
    if (e.target.closest('[data-empty-add]')) {
      openWatchModal();
      return;
    }
    const target = e.target.closest('[data-action]');
    if (!target) return;
    e.preventDefault();
    const action = target.dataset.action;
    const id = target.dataset.id;
    const watch = state.watches.find((w) => w.id === id);
    if (!watch) return;

    if (action === 'inspect') {
      await openWatchDrawer(id);
    } else if (action === 'edit') {
      openWatchModal(watch);
    } else if (action === 'check') {
      await triggerManualCheck(id);
    } else if (action === 'toggle') {
      try {
        await apiFetch(`/api/watches/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({ enabled: !watch.enabled }),
        });
        showToast(watch.enabled ? 'Watch paused' : 'Watch resumed');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, true);
      }
    } else if (action === 'delete') {
      if (!confirm(`Delete watch "${watch.name}" and its snapshot history?`)) return;
      try {
        await apiFetch(`/api/watches/${id}`, { method: 'DELETE' });
        showToast('Watch deleted');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, true);
      }
    }
  });

  // Drawer interactions
  $('drawerCheckBtn').addEventListener('click', async () => {
    if (!state.activeWatchId) return;
    await triggerManualCheck(state.activeWatchId);
    await openWatchDrawer(state.activeWatchId);
  });

  $('drawerBody').addEventListener('click', (e) => {
    const row = e.target.closest('[data-select-snapshot]');
    if (!row) return;
    state.selectedSnapshotId = row.dataset.selectSnapshot;
    const watch = state.watches.find((w) => w.id === state.activeWatchId);
    if (watch) renderWatchDrawer(watch);
  });

  // Watch Form submit
  $('watchForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('watchFormError').classList.add('hidden');
    const id = $('watchIdInput').value;
    const payload = {
      name: $('watchNameInput').value.trim(),
      url: $('watchUrlInput').value.trim(),
      category: $('watchCategoryInput').value,
      mode: $('watchModeInput').value,
      selector: $('watchSelectorInput').value.trim() || null,
      provider: $('watchProviderInput').value,
      intervalMinutes: Number($('watchIntervalInput').value),
      ruleType: $('watchRuleTypeInput').value,
      ruleValue: $('watchRuleValueInput').value.trim() || null,
      enabled: $('watchEnabledInput').checked,
    };

    try {
      $('saveWatchBtn').disabled = true;
      if (id) {
        await apiFetch(`/api/watches/${id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        showToast('Watch updated');
      } else {
        await apiFetch('/api/watches', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast('Watch created');
      }
      $('watchModalBackdrop').classList.add('hidden');
      await loadDashboard();
    } catch (err) {
      $('watchFormError').textContent = err.message;
      $('watchFormError').classList.remove('hidden');
    } finally {
      $('saveWatchBtn').disabled = false;
    }
  });

  // Alerts Form submit
  $('alertsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const patch = {};
    const tgToken = $('alertTelegramToken').value.trim();
    const tgChat = $('alertTelegramChatId').value.trim();
    const dcUrl = $('alertDiscordUrl').value.trim();
    const slUrl = $('alertSlackUrl').value.trim();
    const whUrl = $('alertWebhookUrl').value.trim();
    const whSecret = $('alertWebhookSecret').value.trim();

    if (tgToken) patch.telegramBotToken = tgToken;
    if (tgChat !== '') patch.telegramChatId = tgChat;
    if (dcUrl) patch.discordWebhookUrl = dcUrl;
    if (slUrl) patch.slackWebhookUrl = slUrl;
    patch.alertWebhookUrl = whUrl || null;
    if (whSecret) patch.alertWebhookSecret = whSecret;

    try {
      $('saveAlertsBtn').disabled = true;
      const data = await apiFetch('/api/alerts/settings', {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
      renderAlertSettings(data.settings, []);
      showAlertsFeedback('Alert settings saved to SQLite.');
    } catch (err) {
      showAlertsFeedback(err.message, true);
    } finally {
      $('saveAlertsBtn').disabled = false;
    }
  });

  // Test Alerts
  $('testAlertsBtn').addEventListener('click', async () => {
    try {
      $('testAlertsBtn').disabled = true;
      const data = await apiFetch('/api/alerts/test', { method: 'POST', body: '{}' });
      const resultsEl = $('alertTestResults');
      resultsEl.classList.remove('hidden');
      resultsEl.innerHTML = data.results
        .map((r) => {
          const status = !r.configured
            ? '<span class="muted">Not configured</span>'
            : r.ok
              ? `<span style="color: var(--primary)">✓ Sent (HTTP ${r.statusCode ?? 200})</span>`
              : `<span style="color: var(--rose)">✕ ${escapeHtml(r.error || 'Failed')}</span>`;
          return `<div class="test-result-item"><strong>${escapeHtml(r.channel)}</strong>: ${status}</div>`;
        })
        .join('');

      if (data.configuredCount === 0) {
        showAlertsFeedback('No alert channels are configured yet.', true);
      } else if (data.ok) {
        showAlertsFeedback(`Test notification delivered to ${data.okCount} channel(s).`);
      } else {
        showAlertsFeedback(`Delivered to ${data.okCount}/${data.configuredCount} configured channel(s).`, true);
      }
      renderDeliveries(data.deliveries || []);
    } catch (err) {
      showAlertsFeedback(err.message, true);
    } finally {
      $('testAlertsBtn').disabled = false;
    }
  });

  // Auth Login / Logout
  $('authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('authError').classList.add('hidden');
    try {
      await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ password: $('authPasswordInput').value }),
      });
      $('authPasswordInput').value = '';
      $('authOverlay').classList.add('hidden');
      $('logoutBtn').classList.remove('hidden');
      await loadDashboard();
    } catch (err) {
      $('authError').textContent = err.message;
      $('authError').classList.remove('hidden');
    }
  });

  $('logoutBtn').addEventListener('click', async () => {
    await apiFetch('/api/auth/logout', { method: 'POST', body: '{}' });
    $('authOverlay').classList.remove('hidden');
    $('logoutBtn').classList.add('hidden');
  });
}

async function triggerManualCheck(watchId) {
  state.checkingIds.add(watchId);
  renderWatches();
  try {
    const res = await apiFetch(`/api/watches/${watchId}/check`, {
      method: 'POST',
      body: '{}',
    });
    if (res.snapshot.status === 'blocked') {
      showToast('Watch blocked by target — open Diff to view BYOK unlock options', true);
    } else if (res.changed) {
      showToast(`Change detected: ${res.snapshot.diffSummary || 'Updated'}`);
    } else {
      showToast(`Checked OK via ${res.snapshot.providerUsed} (${res.snapshot.latencyMs}ms)`);
    }
    await loadDashboard();
  } catch (err) {
    showToast(err.message, true);
  } finally {
    state.checkingIds.delete(watchId);
    renderWatches();
  }
}

bootstrap();
