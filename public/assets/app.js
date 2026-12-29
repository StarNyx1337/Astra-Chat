(function () {
    'use strict';

    const boot = window.__ASTRA_BOOT__;
    if (!boot || !boot.config) {
        const splash = document.getElementById('boot-splash');
        if (splash) splash.remove();
        return;
    }

    const ICON_EMPTY_AVATAR = 'assets/answer-icon.png';
    const ACCENT_PRESETS = [
        { name: '星云紫', color: '#7b86ee' },
        { name: '极光蓝', color: '#3f8cff' },
        { name: '薄荷青', color: '#16b8a6' },
        { name: '樱花粉', color: '#e0638f' },
        { name: '琥珀橙', color: '#e58a2b' },
        { name: '暮光紫', color: '#8b5cf6' },
        { name: '石墨灰', color: '#64748b' }
    ];
    const SUGGESTIONS = [
        {
            icon: 'edit',
            title: '写一封得体的邮件',
            desc: '把想法变成清晰、礼貌的文字',
            prompt: '帮我写一封简洁得体的请假邮件，说明我需要请假一天，并附上工作交接安排。'
        },
        {
            icon: 'zap',
            title: '解释一段代码',
            desc: '逐行拆解，并指出潜在问题',
            prompt: '请解释下面这段代码的作用，并指出可能的问题：\n\n```\n// 把代码粘贴到这里\n```'
        },
        {
            icon: 'sparkles',
            title: '制定一周计划',
            desc: '把目标拆成可执行的小步骤',
            prompt: '帮我制定一份为期一周的学习计划，每天 1 小时，目标是：'
        },
        {
            icon: 'message',
            title: '润色我的文案',
            desc: '保留原意，让表达更有力量',
            prompt: '请帮我润色下面这段文案，保留原意，让表达更自然、更有说服力：\n\n'
        }
    ];
    const TYPE_LABELS = {
        openai: 'OpenAI 兼容',
        anthropic: 'Anthropic Messages',
        gemini: 'Google Gemini'
    };

    const state = {
        site: boot.site || { name: 'Astra Chat', version: '' },
        auth: boot.auth || { protected: false, authenticated: true },
        csrf: boot.csrf || '',
        config: boot.config,
        chats: [],
        current: null,
        selection: { provider: '', model: '' },
        streaming: false,
        streamingIndex: -1,
        abort: null,
        autoScroll: true,
        search: ''
    };

    const settingsUi = {
        tab: 'providers',
        providerId: null,
        status: '',
        statusType: ''
    };

    const els = {};
    let themeSaveTimer = 0;
    let themeSaving = false;
    let themeSaveAgain = false;
    let streamUpdateRaf = 0;
    let modelSearchQuery = '';
    const mediaDark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

    /* ======================================================================
     * Small helpers
     * =================================================================== */

    function $(id) {
        return document.getElementById(id);
    }

    function esc(value) {
        return String(value === null || value === undefined ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function icon(name, cls) {
        return '<svg class="icon' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
    }

    function clamp(value, min, max) {
        return Math.min(max, Math.max(min, value));
    }

    function uid() {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') {
            return window.crypto.randomUUID();
        }
        const bytes = new Uint8Array(12);
        if (window.crypto && window.crypto.getRandomValues) {
            window.crypto.getRandomValues(bytes);
        } else {
            for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
        }
        return 'chat-' + Array.from(bytes, function (b) { return b.toString(16).padStart(2, '0'); }).join('');
    }

    function sseEscapeHtml(value) {
        return esc(value);
    }

    function makeTitle(text) {
        const flat = String(text || '').replace(/\s+/g, ' ').trim().replace(/^[\s\-—–]+|[\s\-—–]+$/g, '');
        if (!flat) return '新对话';
        return Array.from(flat).slice(0, 32).join('');
    }

    function normalizeTs(ts) {
        const n = Number(ts) || 0;
        if (n > 0 && n < 100000000000) return n * 1000;
        return n || Date.now();
    }

    function toast(message, type, duration) {
        if (!els.toastRoot) return;
        const kind = type || 'info';
        const el = document.createElement('div');
        el.className = 'toast is-' + kind;
        const iconName = kind === 'error' ? 'alert' : (kind === 'success' ? 'check' : 'info');
        el.innerHTML = icon(iconName) + '<span>' + esc(message) + '</span>';
        els.toastRoot.appendChild(el);
        const ms = typeof duration === 'number' ? duration : (kind === 'error' ? 5200 : 3200);
        window.setTimeout(function () {
            el.classList.add('is-leaving');
            window.setTimeout(function () { el.remove(); }, 260);
        }, ms);
    }

    function copyToClipboard(text) {
        if (navigator.clipboard && window.isSecureContext) {
            return navigator.clipboard.writeText(text);
        }
        return new Promise(function (resolve, reject) {
            try {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.setAttribute('readonly', '');
                ta.style.position = 'fixed';
                ta.style.left = '-9999px';
                document.body.appendChild(ta);
                ta.select();
                const ok = document.execCommand('copy');
                ta.remove();
                ok ? resolve() : reject(new Error('复制失败'));
            } catch (e) {
                reject(e);
            }
        });
    }

    function typeLabel(type) {
        return TYPE_LABELS[type] || 'OpenAI 兼容';
    }

    function normalizeHex(value) {
        if (typeof value !== 'string') return null;
        let v = value.trim();
        if (!/^#?[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(v)) return null;
        v = v.replace('#', '').toLowerCase();
        if (v.length === 3) v = v[0] + v[0] + v[1] + v[1] + v[2] + v[2];
        return '#' + v;
    }

    /* ======================================================================
     * JSON API
     * =================================================================== */

    function apiUrl(action, params) {
        let url = 'api.php?action=' + encodeURIComponent(action);
        if (params) {
            Object.keys(params).forEach(function (key) {
                if (params[key] !== undefined && params[key] !== null) {
                    url += '&' + encodeURIComponent(key) + '=' + encodeURIComponent(params[key]);
                }
            });
        }
        return url;
    }

    async function apiGet(action, params) {
        let response;
        try {
            response = await fetch(apiUrl(action, params), {
                method: 'GET',
                headers: { 'Accept': 'application/json' },
                credentials: 'same-origin',
                cache: 'no-store'
            });
        } catch (e) {
            throw new Error('无法连接到服务器，请检查网络或 PHP 服务是否正在运行');
        }
        return handleApiResponse(response);
    }

    async function apiPost(action, body) {
        let response;
        try {
            response = await fetch(apiUrl(action), {
                method: 'POST',
                headers: {
                    'Accept': 'application/json',
                    'Content-Type': 'application/json',
                    'X-CSRF-Token': state.csrf
                },
                credentials: 'same-origin',
                cache: 'no-store',
                body: JSON.stringify(body || {})
            });
        } catch (e) {
            throw new Error('无法连接到服务器，请检查网络或 PHP 服务是否正在运行');
        }
        return handleApiResponse(response);
    }

    async function handleApiResponse(response) {
        const contentType = response.headers.get('content-type') || '';
        let data = null;
        if (contentType.indexOf('application/json') !== -1) {
            try {
                data = await response.json();
            } catch (e) {
                data = null;
            }
        } else {
            try {
                const text = await response.text();
                try { data = JSON.parse(text); } catch (e) { data = null; }
            } catch (e) {
                data = null;
            }
        }

        if (response.status === 401 || (data && data.code === 'auth_required')) {
            window.location.reload();
            throw new Error('登录已过期');
        }
        if (response.status === 419 || (data && data.code === 'csrf_failed')) {
            window.location.reload();
            throw new Error('页面已过期，请重试');
        }
        if (!response.ok || !data || data.ok === false) {
            const message = (data && (data.error || data.message)) || ('请求失败（HTTP ' + response.status + '）');
            const error = new Error(message);
            error.status = response.status;
            error.code = data && data.code;
            throw error;
        }
        return data;
    }

    async function refreshBootstrap() {
        const data = await apiGet('bootstrap');
        state.config = data.config;
        state.csrf = data.csrf;
        state.auth = data.auth;
        state.boot = data;
        reconcileSelection();
    }

    /* ======================================================================
     * Theme
     * =================================================================== */

    function hexToRgb(hex) {
        const h = normalizeHex(hex) || '#7b86ee';
        return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
    }

    function rgbToHsl(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        let h = 0;
        let s = 0;
        const l = (max + min) / 2;
        if (max !== min) {
            const d = max - min;
            s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
            switch (max) {
                case r: h = (g - b) / d + (g < b ? 6 : 0); break;
                case g: h = (b - r) / d + 2; break;
                default: h = (r - g) / d + 4;
            }
            h /= 6;
        }
        return [h, s, l];
    }

    function hslToRgb(h, s, l) {
        h = ((h % 1) + 1) % 1;
        if (s === 0) {
            const v = Math.round(l * 255);
            return [v, v, v];
        }
        const hue2rgb = function (p, q, t) {
            if (t < 0) t += 1;
            if (t > 1) t -= 1;
            if (t < 1 / 6) return p + (q - p) * 6 * t;
            if (t < 1 / 2) return q;
            if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
            return p;
        };
        const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
        const p = 2 * l - q;
        return [
            Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
            Math.round(hue2rgb(p, q, h) * 255),
            Math.round(hue2rgb(p, q, h - 1 / 3) * 255)
        ];
    }

    function rgbToHex(rgb) {
        return '#' + rgb.map(function (v) {
            return clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
        }).join('');
    }

    function accentVars(accent) {
        const rgb = hexToRgb(accent);
        const hsl = rgbToHsl(rgb[0], rgb[1], rgb[2]);
        const h2 = (hsl[0] + 28 / 360) % 1;
        const s2 = clamp(hsl[1] * 0.96 + 0.03, 0, 1);
        const l2 = clamp(hsl[2] + (hsl[2] > 0.6 ? 0.06 : 0.1), 0, 0.8);
        const accent2 = rgbToHex(hslToRgb(h2, s2, l2));
        const lum = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
        return {
            accent2: accent2,
            onAccent: lum > 0.64 ? '#16142b' : '#ffffff'
        };
    }

    function resolveMode(mode) {
        if (mode === 'dark') return 'dark';
        if (mode === 'light') return 'light';
        return mediaDark && mediaDark.matches ? 'dark' : 'light';
    }

    function applyTheme(theme, options) {
        const opts = options || {};
        const accent = normalizeHex(theme && theme.accent) || '#7b86ee';
        const mode = theme && ['light', 'dark', 'system'].indexOf(theme.mode) !== -1 ? theme.mode : 'system';
        state.config.theme = { mode: mode, accent: accent };
        const resolved = resolveMode(mode);
        const root = document.documentElement;
        const vars = accentVars(accent);
        root.setAttribute('data-theme', resolved);
        root.style.setProperty('--accent', accent);
        root.style.setProperty('--accent-2', vars.accent2);
        root.style.setProperty('--on-accent', vars.onAccent);
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute('content', resolved === 'dark' ? '#090b18' : '#eef0fb');
        if (opts.saveLocal !== false) {
            try { localStorage.setItem('astra.theme', JSON.stringify(state.config.theme)); } catch (e) {}
        }
        const toggleUse = els.themeToggleIcon ? els.themeToggleIcon.querySelector('use') : null;
        if (toggleUse) toggleUse.setAttribute('href', resolved === 'dark' ? '#i-sun' : '#i-moon');
        if (els.themeToggle) els.themeToggle.setAttribute('title', resolved === 'dark' ? '切换到明亮主题' : '切换到暗色主题');
        syncThemePanelUI();
    }

    function updateTheme(patch, options) {
        const opts = options || {};
        const next = Object.assign({}, state.config.theme, patch);
        applyTheme(next);
        if (opts.save !== false) {
            scheduleThemeSave(typeof opts.delay === 'number' ? opts.delay : 260);
        }
    }

    function scheduleThemeSave(delay) {
        window.clearTimeout(themeSaveTimer);
        themeSaveTimer = window.setTimeout(saveThemeNow, delay);
    }

    async function saveThemeNow() {
        if (themeSaving) {
            themeSaveAgain = true;
            return;
        }
        themeSaving = true;
        const payload = { mode: state.config.theme.mode, accent: state.config.theme.accent };
        try {
            await apiPost('save_theme', payload);
        } catch (e) {
            toast('主题保存失败：' + e.message, 'error');
        } finally {
            themeSaving = false;
            if (themeSaveAgain) {
                themeSaveAgain = false;
                saveThemeNow();
            }
        }
    }

    function syncThemePanelUI() {
        if (settingsUi.tab !== 'appearance') return;
        const modal = document.querySelector('.settings-modal');
        if (!modal) return;
        const mode = state.config.theme.mode;
        Array.prototype.forEach.call(modal.querySelectorAll('[data-mode]'), function (btn) {
            btn.classList.toggle('is-active', btn.getAttribute('data-mode') === mode);
            btn.setAttribute('aria-pressed', btn.getAttribute('data-mode') === mode ? 'true' : 'false');
        });
        const accent = state.config.theme.accent.toLowerCase();
        Array.prototype.forEach.call(modal.querySelectorAll('.accent-swatch'), function (btn) {
            const active = (btn.getAttribute('data-color') || '').toLowerCase() === accent;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        const custom = modal.querySelector('#custom-accent');
        if (custom) custom.value = accent;
    }

    /* ======================================================================
     * Provider selection
     * =================================================================== */

    function getProvider(id) {
        return state.config.providers.find(function (p) { return p.id === id; }) || null;
    }

    function providerUsable(provider) {
        return !!provider && (!provider.requires_key || provider.has_key);
    }

    function reconcileSelection() {
        let provider = getProvider(state.selection.provider);
        if (!provider) {
            provider = getProvider(state.config.chat.default_provider) || state.config.providers[0] || null;
        }
        if (!provider) {
            state.selection = { provider: '', model: '' };
            return;
        }
        let model = state.selection.model || '';
        if (!model) {
            if (provider.id === state.config.chat.default_provider && state.config.chat.default_model) {
                model = state.config.chat.default_model;
            } else {
                model = provider.models[0] || '';
            }
        }
        state.selection = { provider: provider.id, model: model };
    }

    function initSelection() {
        let stored = null;
        try { stored = JSON.parse(localStorage.getItem('astra.selection') || 'null'); } catch (e) { stored = null; }
        if (stored && typeof stored.provider === 'string') {
            const provider = getProvider(stored.provider);
            if (provider) {
                state.selection = {
                    provider: provider.id,
                    model: typeof stored.model === 'string' && stored.model ? stored.model : ''
                };
            }
        }
        if (!state.selection.provider) {
            const provider = getProvider(state.config.chat.default_provider) || state.config.providers[0] || null;
            state.selection = provider
                ? { provider: provider.id, model: state.config.chat.default_model || provider.models[0] || '' }
                : { provider: '', model: '' };
        }
        reconcileSelection();
    }

    function setSelection(providerId, model, options) {
        const provider = getProvider(providerId);
        if (!provider) return;
        const nextModel = typeof model === 'string' ? model : '';
        state.selection = { provider: provider.id, model: nextModel };
        if (state.current) {
            state.current.provider = provider.id;
            state.current.model = nextModel;
        }
        if (!options || options.persist !== false) {
            try { localStorage.setItem('astra.selection', JSON.stringify(state.selection)); } catch (e) {}
        }
        renderModelTrigger();
        renderTopbar();
        if (els.modelPopover && !els.modelPopover.hidden) renderModelPopover();
    }

    function renderModelTrigger() {
        if (!els.modelTrigger) return;
        const provider = getProvider(state.selection.provider);
        if (provider) {
            els.modelTriggerBadge.textContent = provider.short;
            els.modelTriggerBadge.style.setProperty('--p-color', provider.color);
            els.modelTriggerProvider.textContent = provider.name;
            els.modelTriggerModel.textContent = state.selection.model || '选择模型';
            els.modelTrigger.title = provider.name + (state.selection.model ? ' · ' + state.selection.model : '');
        } else {
            els.modelTriggerBadge.textContent = 'AI';
            els.modelTriggerBadge.style.setProperty('--p-color', '#7b86ee');
            els.modelTriggerProvider.textContent = '选择模型';
            els.modelTriggerModel.textContent = '尚未配置';
            els.modelTrigger.title = '选择模型';
        }
    }

    function renderTopbar() {
        if (!els.chatTitle) return;
        const chat = state.current;
        const hasMessages = !!(chat && chat.messages && chat.messages.length);
        els.chatTitle.textContent = chat && chat.id ? chat.title : (hasMessages && chat.title ? chat.title : '新对话');
        if (state.streaming) {
            els.chatSubtitle.textContent = '正在生成回答…';
        } else if (hasMessages) {
            els.chatSubtitle.textContent = chat.messages.length + ' 条消息';
        } else {
            els.chatSubtitle.textContent = '随便聊聊，或从灵感开始';
        }
        renderModelTrigger();
    }

    /* ======================================================================
     * Model picker
     * =================================================================== */

    function openModelPopover() {
        if (!els.modelPopover) return;
        els.modelPopover.hidden = false;
        els.modelTrigger.setAttribute('aria-expanded', 'true');
        modelSearchQuery = '';
        if (els.modelSearch) els.modelSearch.value = '';
        renderModelPopover();
        window.setTimeout(function () { if (els.modelSearch) els.modelSearch.focus(); }, 30);
    }

    function closeModelPopover() {
        if (!els.modelPopover || els.modelPopover.hidden) return;
        els.modelPopover.hidden = true;
        els.modelTrigger.setAttribute('aria-expanded', 'false');
    }

    function toggleModelPopover() {
        if (!els.modelPopover) return;
        if (els.modelPopover.hidden) openModelPopover();
        else closeModelPopover();
    }

    function modelGroupHtml(provider) {
        const query = modelSearchQuery.trim().toLowerCase();
        const nameMatch = provider.name.toLowerCase().indexOf(query) !== -1;
        const models = provider.models.filter(function (m) {
            return !query || nameMatch || m.toLowerCase().indexOf(query) !== -1;
        });
        let html = '<div class="model-group">';
        html += '<div class="model-group-head">';
        html += '<span class="provider-badge" style="--p-color:' + esc(provider.color) + '">' + esc(provider.short) + '</span>';
        html += '<span class="model-group-name">' + esc(provider.name) + '</span>';
        html += '<span class="model-group-meta' + (models.length ? '' : ' is-warn') + '">' + (models.length ? models.length + ' 个模型' : '未获取模型') + '</span>';
        html += '</div>';
        if (!models.length) {
            html += '<div class="model-group-empty">' + (provider.models.length ? '没有匹配的模型' : '还没有模型列表，请到设置中获取或手动填写。') + '</div>';
        } else {
            models.forEach(function (model) {
                const selected = state.selection.provider === provider.id && state.selection.model === model;
                html += '<button class="model-option' + (selected ? ' is-selected' : '') + '" type="button" data-action="pick-model" data-provider="' + esc(provider.id) + '" data-model="' + esc(model) + '">';
                html += '<span>' + esc(model) + '</span>';
                if (selected) html += icon('check');
                html += '</button>';
            });
        }
        html += '</div>';
        return html;
    }

    function renderModelPopover() {
        if (!els.modelPopoverList) return;
        const query = modelSearchQuery.trim().toLowerCase();
        let html = '';
        let count = 0;
        state.config.providers.filter(providerUsable).forEach(function (provider) {
            const nameMatch = provider.name.toLowerCase().indexOf(query) !== -1;
            const modelMatch = provider.models.some(function (m) { return m.toLowerCase().indexOf(query) !== -1; });
            if (query && !nameMatch && !modelMatch) return;
            html += modelGroupHtml(provider);
            count++;
        });

        if (!count) {
            if (query) {
                html = '<div class="model-empty">' + icon('search') + '<strong>没有找到匹配的模型</strong><p>换一个关键词试试，或到设置里添加更多模型。</p></div>';
            } else {
                html = '<div class="model-empty">' + icon('key') + '<strong>还没有可用的模型服务</strong><p>填写 API Key，或连接本机的 Ollama / LM Studio，就可以开始对话。</p><button class="btn btn-primary btn-sm" type="button" data-action="open-settings-providers">' + icon('settings') + '去配置模型服务</button></div>';
            }
        }
        els.modelPopoverList.innerHTML = html;
    }

    /* ======================================================================
     * Chat list
     * =================================================================== */

    function startOfDay(date) {
        return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    }

    function chatGroup(ts) {
        const now = new Date();
        const day = startOfDay(now);
        const target = startOfDay(new Date(normalizeTs(ts)));
        const diff = Math.round((day - target) / 86400000);
        if (diff <= 0) return 'today';
        if (diff === 1) return 'yesterday';
        if (diff < 7) return 'week';
        return 'older';
    }

    function formatChatTime(ts) {
        const n = normalizeTs(ts);
        const date = new Date(n);
        if (isNaN(date.getTime())) return '';
        const now = new Date();
        const diff = Math.round((startOfDay(now) - startOfDay(date)) / 86400000);
        const hh = String(date.getHours()).padStart(2, '0');
        const mm = String(date.getMinutes()).padStart(2, '0');
        if (diff <= 0) return hh + ':' + mm;
        if (diff === 1) return '昨天';
        if (date.getFullYear() === now.getFullYear()) return (date.getMonth() + 1) + '月' + date.getDate() + '日';
        return date.getFullYear() + '/' + (date.getMonth() + 1) + '/' + date.getDate();
    }

    function renderChatList() {
        if (!els.chatList) return;
        const scrollTop = els.chatList.scrollTop;
        const query = state.search.trim().toLowerCase();
        const items = state.chats.filter(function (chat) {
            if (!query) return true;
            return (chat.title || '').toLowerCase().indexOf(query) !== -1
                || (chat.preview || '').toLowerCase().indexOf(query) !== -1
                || (chat.model || '').toLowerCase().indexOf(query) !== -1;
        });

        if (!items.length) {
            els.chatList.innerHTML = '<div class="chat-empty">' + icon(query ? 'search' : 'message') + (query ? '没有找到匹配的对话' : '还没有历史对话<br>开始一段新的对话吧') + '</div>';
            els.chatList.scrollTop = 0;
            return;
        }

        const groups = [
            { key: 'today', label: '今天' },
            { key: 'yesterday', label: '昨天' },
            { key: 'week', label: '近 7 天' },
            { key: 'older', label: '更早' }
        ];
        let html = '';
        groups.forEach(function (group) {
            const chats = items.filter(function (chat) { return chatGroup(chat.updated_at) === group.key; });
            if (!chats.length) return;
            html += '<div class="chat-group-label">' + group.label + '</div>';
            chats.forEach(function (chat) {
                const active = state.current && state.current.id === chat.id;
                html += '<div class="chat-item' + (active ? ' is-active' : '') + '" data-chat-id="' + esc(chat.id) + '">';
                html += '<button class="chat-open" type="button" data-chat-action="open" data-chat-id="' + esc(chat.id) + '" title="' + esc(chat.title) + '">';
                html += icon('message');
                html += '<span class="chat-open-copy"><span class="chat-open-title">' + esc(chat.title || '新对话') + '</span><span class="chat-open-time">' + esc(formatChatTime(chat.updated_at)) + '</span></span>';
                html += '</button>';
                html += '<div class="chat-actions">';
                html += '<button class="chat-action-btn" type="button" data-chat-action="rename" data-chat-id="' + esc(chat.id) + '" aria-label="重命名对话" title="重命名">' + icon('edit') + '</button>';
                html += '<button class="chat-action-btn is-danger" type="button" data-chat-action="delete" data-chat-id="' + esc(chat.id) + '" aria-label="删除对话" title="删除">' + icon('trash') + '</button>';
                html += '</div></div>';
            });
        });
        els.chatList.innerHTML = html;
        els.chatList.scrollTop = scrollTop;
    }

    function summaryFromChat(chat) {
        const messages = Array.isArray(chat.messages) ? chat.messages : [];
        let preview = '';
        for (let i = messages.length - 1; i >= 0; i--) {
            const content = String(messages[i].content || '').replace(/\s+/g, ' ').trim();
            if (content) {
                preview = Array.from(content).slice(0, 90).join('');
                break;
            }
        }
        return {
            id: chat.id,
            title: chat.title || '新对话',
            provider: chat.provider || '',
            model: chat.model || '',
            created_at: Number(chat.created_at) || Date.now(),
            updated_at: Number(chat.updated_at) || Date.now(),
            message_count: messages.length,
            preview: preview
        };
    }

    function upsertSummaryFromChat(chat) {
        const summary = summaryFromChat(chat);
        state.chats = [summary].concat(state.chats.filter(function (c) { return c.id !== summary.id; }));
        state.chats.sort(function (a, b) { return (b.updated_at || 0) - (a.updated_at || 0); });
        renderChatList();
    }

    async function loadChats() {
        const data = await apiGet('chats');
        state.chats = Array.isArray(data.chats) ? data.chats : [];
    }

    /* ======================================================================
     * Markdown renderer
     *
     * Everything is escaped first; only the small set of tags generated below
     * can reach innerHTML. Raw HTML written by a model is shown as text.
     * =================================================================== */

    const KW = {
        js: 'async await break case catch class const continue debugger default delete do else export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield true false null undefined interface type enum implements private public protected readonly declare abstract as namespace keyof infer is satisfies',
        python: 'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield None True False match case',
        php: 'abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum eval exit extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield true false null',
        java: 'abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null record sealed permits yield var',
        c: 'auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while true false null',
        cpp: 'auto bool break case catch char class const constexpr continue default delete do double else enum explicit export extern false float for friend if inline int long namespace new nullptr operator private protected public return short signed sizeof static struct switch template this throw true try typedef typename union unsigned using virtual void volatile while override final',
        go: 'break default func interface select case defer go map struct chan else goto package switch const fallthrough if range type continue for import return var true false nil iota',
        rust: 'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while',
        csharp: 'abstract as base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using virtual void volatile while async await var record',
        swift: 'associatedtype class deinit enum extension func import init inout internal let operator private protocol public static struct subscript typealias var break case continue default defer do else fallthrough for guard if in repeat return throw switch where while as Any catch false is nil rethrows super self Self throw throws true try',
        kotlin: 'as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while by catch constructor delegate dynamic field file finally get import init param property receiver set setparam where actual abstract annotation companion const crossinline data enum expect external final infix inline inner internal lateinit noinline open operator out override private protected public reified sealed suspend tailrec vararg',
        sql: 'select from where and or not insert into values update set delete create table drop alter add primary key foreign references join left right inner outer on as group by order having limit offset distinct union all count sum avg min max case when then else end is null like in exists between index view database grant revoke commit rollback begin transaction true false',
        bash: 'if then else elif fi for while until do done case esac function in select time coproc return exit export local readonly declare typeset unset shift eval exec trap source alias unalias true false',
        css: ''
    };

    function normalizedLang(raw) {
        const first = String(raw || '').trim().toLowerCase().replace(/^language-/, '').split(/\s+/)[0] || '';
        const aliases = {
            js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', node: 'javascript',
            ts: 'typescript', tsx: 'typescript',
            py: 'python', rb: 'ruby', sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash',
            html: 'html', htm: 'html', xml: 'xml', svg: 'xml', vue: 'html', svelte: 'html',
            jsonc: 'json', yml: 'yaml', yaml: 'yaml',
            cc: 'cpp', cxx: 'cpp', hpp: 'cpp', h: 'cpp',
            cs: 'csharp', 'c#': 'csharp',
            golang: 'go', rs: 'rust', kt: 'kotlin',
            postgres: 'sql', postgresql: 'sql', mysql: 'sql', sqlite: 'sql', sqlite3: 'sql',
            md: 'markdown', markdown: 'markdown', text: 'text', txt: 'text', plaintext: 'text', plain: 'text'
        };
        return aliases[first] || first;
    }

    function codeSpec(lang) {
        if (lang === 'javascript' || lang === 'typescript') {
            return {
                label: lang,
                comment: '\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*',
                string: '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'|`(?:\\\\.|[^`\\\\])*`',
                kw: KW.js
            };
        }
        if (lang === 'python') {
            return {
                label: 'python',
                comment: '#[^\\n]*',
                string: '"""[\\s\\S]*?"""|\'\'\'[\\s\\S]*?\'\'\'|"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'',
                kw: KW.python
            };
        }
        if (lang === 'php') {
            return {
                label: 'php',
                comment: '\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*|#[^\\n]*',
                string: '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'',
                variable: '\\$[A-Za-z_][A-Za-z0-9_]*',
                kw: KW.php
            };
        }
        if (lang === 'java') return { label: 'java', comment: '\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*', string: '"(?:\\\\.|[^"\\\\\\n])*"', kw: KW.java };
        if (lang === 'c') return { label: 'c', comment: '\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*', string: '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'', kw: KW.c };
        if (lang === 'cpp') return { label: 'cpp', comment: '\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*', string: '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'', kw: KW.cpp };
        if (lang === 'go') return { label: 'go', comment: '\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*', string: '"(?:\\\\.|[^"\\\\\\n])*"|`[^`]*`', kw: KW.go };
        if (lang === 'rust') return { label: 'rust', comment: '\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*', string: '"(?:\\\\.|[^"\\\\\\n])*"', kw: KW.rust };
        if (lang === 'csharp') return { label: 'csharp', comment: '\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*', string: '"(?:\\\\.|[^"\\\\\\n])*"|@\"(?:[^\"]|\"\")*\"', kw: KW.csharp };
        if (lang === 'swift') return { label: 'swift', comment: '\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*', string: '"(?:\\\\.|[^"\\\\\\n])*"', kw: KW.swift };
        if (lang === 'kotlin') return { label: 'kotlin', comment: '\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*', string: '"(?:\\\\.|[^"\\\\\\n])*"', kw: KW.kotlin };
        if (lang === 'sql') return { label: 'sql', comment: '--[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/', string: '\'(?:[^\'\\\\]|\\\\.)*\'|"(?:[^"\\\\]|\\\\.)*"', kw: KW.sql, flags: 'gi' };
        if (lang === 'bash') return { label: 'bash', comment: '#[^\\n]*', string: '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:[^\'\\\\\\n])*\'', variable: '\\$[A-Za-z_][A-Za-z0-9_]*|\\$\\{[^}]+\\}', kw: KW.bash };
        if (lang === 'json') return { label: 'json', comment: '', string: '"(?:\\\\.|[^"\\\\\\n])*"', kw: 'true false null', variable: '', flags: 'g' };
        if (lang === 'css') return { label: 'css', comment: '\\/\\*[\\s\\S]*?\\*\\/', string: '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'', kw: '' };
        return null;
    }

    function highlightMarkup(code) {
        const re = /(?<com><!--[\s\S]*?-->)|(?<tag><\/?[A-Za-z][\w:-]*|\/?>)|(?<attr>[A-Za-z_:][\w:.-]*(?=\s*=))|(?<str>"[^"]*"|'[^']*')/g;
        let out = '';
        let last = 0;
        let m;
        while ((m = re.exec(code))) {
            if (m.index > last) out += esc(code.slice(last, m.index));
            const groups = m.groups || {};
            let cls = '';
            if (groups.com !== undefined) cls = 'tk-comment';
            else if (groups.tag !== undefined) cls = 'tk-tag';
            else if (groups.attr !== undefined) cls = 'tk-attr';
            else if (groups.str !== undefined) cls = 'tk-string';
            out += cls ? '<span class="' + cls + '">' + esc(m[0]) + '</span>' : esc(m[0]);
            last = re.lastIndex;
            if (m[0] === '') re.lastIndex++;
        }
        out += esc(code.slice(last));
        return out;
    }

    function highlightCode(code, rawLang) {
        const lang = normalizedLang(rawLang);
        if (!lang || lang === 'text' || lang === 'markdown') return esc(code);
        if (lang === 'html' || lang === 'xml') return highlightMarkup(code);
        const spec = codeSpec(lang);
        if (!spec) return esc(code);

        const parts = [];
        if (spec.comment) parts.push('(?<com>' + spec.comment + ')');
        parts.push('(?<str>' + spec.string + ')');
        if (spec.variable) parts.push('(?<var>' + spec.variable + ')');
        parts.push('(?<num>\\b(?:0[xX][0-9a-fA-F]+|\\d+(?:\\.\\d+)?)\\b)');
        if (spec.kw) parts.push('(?<kw>\\b(?:' + spec.kw.trim().split(/\s+/).join('|') + ')\\b)');
        parts.push('(?<fn>\\b[A-Za-z_$][A-Za-z0-9_$]*(?=\\s*\\())');
        parts.push('(?<punct>[{}()\\[\\];,])');

        let re;
        try {
            re = new RegExp(parts.join('|'), spec.flags || 'g');
        } catch (e) {
            return esc(code);
        }
        let out = '';
        let last = 0;
        let m;
        while ((m = re.exec(code))) {
            if (m.index > last) out += esc(code.slice(last, m.index));
            const groups = m.groups || {};
            let cls = '';
            if (groups.com !== undefined) cls = 'tk-comment';
            else if (groups.str !== undefined) cls = 'tk-string';
            else if (groups.var !== undefined) cls = 'tk-attr';
            else if (groups.num !== undefined) cls = 'tk-number';
            else if (groups.kw !== undefined) cls = 'tk-keyword';
            else if (groups.fn !== undefined) cls = 'tk-function';
            else if (groups.punct !== undefined) cls = 'tk-attr';
            out += cls ? '<span class="' + cls + '">' + esc(m[0]) + '</span>' : esc(m[0]);
            last = re.lastIndex;
            if (m[0] === '') re.lastIndex++;
        }
        out += esc(code.slice(last));
        return out;
    }

    function renderCodeBlock(code, rawLang) {
        const lang = normalizedLang(rawLang);
        const label = lang || 'code';
        return '<div class="code-block">'
            + '<div class="code-block-head"><span>' + esc(label) + '</span>'
            + '<button class="code-copy-btn" type="button" data-action="copy-code">' + icon('copy') + '<span>复制</span></button></div>'
            + '<pre><code>' + highlightCode(code, rawLang) + '</code></pre>'
            + '</div>';
    }

    function safeHref(escapedUrl) {
        const raw = String(escapedUrl || '').trim();
        const check = raw.replace(/&amp;/g, '&');
        if (/^https?:\/\//i.test(check) || /^mailto:/i.test(check)) return raw;
        return null;
    }

    function renderInline(text) {
        let s = esc(String(text === null || text === undefined ? '' : text));
        const inlineCodes = [];
        s = s.replace(/`([^`\n]+)`/g, function (match, code) {
            const idx = inlineCodes.length;
            inlineCodes.push('<code>' + code + '</code>');
            return '\u0001IC' + idx + '\u0001';
        });
        s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+(?:&quot;|&#39;)[^)]*)?\)/g, function (match, label, url, offset, all) {
            const safe = safeHref(url);
            if (safe) {
                return '<a href="' + safe + '" target="_blank" rel="noopener noreferrer nofollow">' + label + '</a>';
            }
            // The unsafe link is rendered as text; balance the parentheses
            // by re-emitting the whole original markdown instead of `label`.
            return match;
        });
        s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
        s = s.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
        s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
        s = s.replace(/(^|[^\w*])\*([^*\n]+)\*(?=$|[^\w*])/g, '$1<em>$2</em>');
        s = s.replace(/(^|[^\w_])_([^_\n]+)_(?=$|[^\w_])/g, '$1<em>$2</em>');
        s = s.replace(/\n/g, '<br>');
        for (let i = 0; i < inlineCodes.length; i++) {
            s = s.replace('\u0001IC' + i + '\u0001', inlineCodes[i]);
        }
        return s;
    }

    function isCodeTokenLine(line) {
        return /^\u0000CODE\d+\u0000$/.test(line.trim());
    }

    function isTableSeparator(line) {
        if (line.indexOf('-') === -1) return false;
        const cells = splitTableRow(line);
        return cells.length > 0 && cells.every(function (cell) { return /^:?-{2,}:?$/.test(cell); });
    }

    function splitTableRow(line) {
        let value = line.trim();
        if (value.charAt(0) === '|') value = value.slice(1);
        if (value.charAt(value.length - 1) === '|') value = value.slice(0, -1);
        return value.split('|').map(function (cell) { return cell.trim(); });
    }

    function isListLine(line) {
        return /^\s*(?:[-*+]|\d+[.)])\s+/.test(line);
    }

    function looksLikeBlockStart(lines, index) {
        const line = lines[index];
        if (!line.trim()) return true;
        if (isCodeTokenLine(line)) return true;
        if (/^ {0,3}#{1,6}\s+/.test(line)) return true;
        if (/^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) return true;
        if (/^ {0,3}>/.test(line)) return true;
        if (isListLine(line)) return true;
        if (index + 1 < lines.length && line.indexOf('|') !== -1 && isTableSeparator(lines[index + 1])) return true;
        return false;
    }

    function parseBlocks(text) {
        const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
        const out = [];
        let i = 0;

        while (i < lines.length) {
            const line = lines[i];
            if (!line.trim()) {
                i++;
                continue;
            }
            if (isCodeTokenLine(line)) {
                out.push(line.trim());
                i++;
                continue;
            }

            const heading = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
            if (heading) {
                const level = heading[1].length;
                out.push('<h' + level + '>' + renderInline(heading[2]) + '</h' + level + '>');
                i++;
                continue;
            }

            if (/^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
                out.push('<hr>');
                i++;
                continue;
            }

            if (/^ {0,3}>/.test(line)) {
                const quote = [];
                while (i < lines.length && /^ {0,3}>/.test(lines[i])) {
                    quote.push(lines[i].replace(/^ {0,3}> ?/, ''));
                    i++;
                }
                out.push('<blockquote>' + parseBlocks(quote.join('\n')) + '</blockquote>');
                continue;
            }

            if (i + 1 < lines.length && line.indexOf('|') !== -1 && isTableSeparator(lines[i + 1])) {
                const headerCells = splitTableRow(line);
                i += 2;
                const rows = [];
                while (i < lines.length && lines[i].trim() !== '' && lines[i].indexOf('|') !== -1 && !isCodeTokenLine(lines[i])) {
                    rows.push(splitTableRow(lines[i]));
                    i++;
                }
                let table = '<div class="table-wrap"><table><thead><tr>';
                headerCells.forEach(function (cell) { table += '<th>' + renderInline(cell) + '</th>'; });
                table += '</tr></thead>';
                if (rows.length) {
                    table += '<tbody>';
                    rows.forEach(function (row) {
                        table += '<tr>';
                        for (let c = 0; c < headerCells.length; c++) {
                            table += '<td>' + renderInline(row[c] === undefined ? '' : row[c]) + '</td>';
                        }
                        table += '</tr>';
                    });
                    table += '</tbody>';
                }
                table += '</table></div>';
                out.push(table);
                continue;
            }

            if (isListLine(line)) {
                const first = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
                const ordered = /^\d/.test(first[2]);
                const start = ordered ? parseInt(first[2], 10) : 1;
                const items = [];
                while (i < lines.length) {
                    const current = lines[i];
                    const lm = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(current);
                    if (lm) {
                        const thisOrdered = /^\d/.test(lm[2]);
                        if (thisOrdered !== ordered && items.length) break;
                        items.push(lm[3]);
                        i++;
                        continue;
                    }
                    if (current.trim() !== '' && items.length && !looksLikeBlockStart(lines, i)) {
                        items[items.length - 1] += '\n' + current.trim();
                        i++;
                        continue;
                    }
                    break;
                }
                let list = ordered ? '<ol' + (start !== 1 ? ' start="' + start + '"' : '') + '>' : '<ul>';
                items.forEach(function (item) {
                    let content = item;
                    const task = /^\[([ xX])\]\s+([\s\S]*)$/.exec(content);
                    if (task) {
                        content = (task[1].toLowerCase() === 'x' ? '☑ ' : '☐ ') + task[2];
                    }
                    list += '<li>' + renderInline(content) + '</li>';
                });
                list += ordered ? '</ol>' : '</ul>';
                out.push(list);
                continue;
            }

            const paragraph = [line];
            i++;
            while (i < lines.length && !looksLikeBlockStart(lines, i)) {
                paragraph.push(lines[i]);
                i++;
            }
            out.push('<p>' + renderInline(paragraph.join('\n')) + '</p>');
        }

        return out.join('\n');
    }

    function renderMarkdown(text) {
        if (typeof text !== 'string' || text === '') return '';
        let src = text.replace(/\r\n?/g, '\n');
        const fences = src.match(/^ {0,3}```/gm);
        if (fences && fences.length % 2 === 1) {
            // An answer that is still streaming may have an unfinished fence.
            // Temporarily close it so the code is readable while it grows.
            src += '\n```';
        }

        const codeBlocks = [];
        src = src.replace(/^ {0,3}```([^\n`]*)\n([\s\S]*?)^ {0,3}```[ \t]*(?:\n|$)/gm, function (match, lang, code) {
            const idx = codeBlocks.length;
            codeBlocks.push({ lang: lang, code: code.replace(/\n$/, '') });
            return '\n\n\u0000CODE' + idx + '\u0000\n\n';
        });

        let html = parseBlocks(src);
        html = html.replace(/\u0000CODE(\d+)\u0000/g, function (match, n) {
            const block = codeBlocks[Number(n)];
            return block ? renderCodeBlock(block.code, block.lang) : '';
        });
        return html;
    }

    /* ======================================================================
     * Messages & scrolling
     * =================================================================== */

    function blankChat() {
        return {
            id: null,
            title: '新对话',
            provider: state.selection.provider,
            model: state.selection.model,
            created_at: 0,
            updated_at: 0,
            messages: []
        };
    }

    function normalizeChat(chat) {
        const out = {
            id: chat && chat.id ? chat.id : null,
            title: (chat && chat.title) || '新对话',
            provider: (chat && chat.provider) || '',
            model: (chat && chat.model) || '',
            created_at: Number(chat && chat.created_at) || 0,
            updated_at: Number(chat && chat.updated_at) || 0,
            messages: []
        };
        const messages = chat && Array.isArray(chat.messages) ? chat.messages : [];
        out.messages = messages.filter(function (m) {
            return m && (m.role === 'user' || m.role === 'assistant');
        }).map(function (m) {
            return {
                role: m.role,
                content: typeof m.content === 'string' ? m.content : '',
                reasoning: m.role === 'assistant' && typeof m.reasoning === 'string' ? m.reasoning : '',
                error: m.role === 'assistant' && typeof m.error === 'string' ? m.error : '',
                stopped: m.role === 'assistant' && !!m.stopped,
                provider: m.role === 'assistant' ? (m.provider || out.provider || '') : '',
                model: m.role === 'assistant' ? (m.model || out.model || '') : '',
                ts: normalizeTs(m.ts)
            };
        });
        return out;
    }

    function providerName(id) {
        const provider = getProvider(id);
        return provider ? provider.name : (id || '');
    }

    function modelTagHtml(msg) {
        const provider = msg.provider || state.selection.provider;
        const model = msg.model || state.selection.model;
        if (!provider && !model) return '';
        let label = providerName(provider);
        if (model) label += (label ? ' · ' : '') + model;
        return '<span class="model-tag" title="' + esc(label) + '">' + esc(label) + '</span>';
    }

    function typingIndicatorHtml() {
        return '<span class="typing-indicator" aria-label="正在生成"><span></span><span></span><span></span></span>';
    }

    function reasoningBlockHtml(msg, streamingThis) {
        const has = !!msg.reasoning;
        const open = has && (streamingThis || msg._reasoningOpen === true);
        return '<details class="reasoning-block" data-reasoning' + (has ? '' : ' hidden') + (open ? ' open' : '') + '>'
            + '<summary>' + icon('sparkles') + '<span class="reasoning-label">' + (streamingThis ? '正在思考…' : '深度思考') + '</span>'
            + icon('chevron-down', 'reasoning-chevron') + '</summary>'
            + '<div class="reasoning-body">' + esc(msg.reasoning || '') + '</div>'
            + '</details>';
    }

    function assistantToolsHtml(msg, index) {
        let html = '<div class="msg-tools">';
        if (msg.content) {
            html += '<button class="tool-btn" type="button" data-action="copy-message" data-index="' + index + '" title="复制回答">' + icon('copy') + '<span>复制</span></button>';
        }
        html += '<button class="tool-btn" type="button" data-action="regenerate" data-index="' + index + '" title="重新生成">' + icon('refresh') + '<span>重新生成</span></button>';
        html += '</div>';
        return html;
    }

    function userMessageHtml(msg, index, isNew) {
        return '<div class="message msg-user' + (isNew ? ' is-new' : '') + '" data-index="' + index + '">'
            + '<div class="user-column">'
            + '<div class="user-bubble">' + esc(msg.content) + '</div>'
            + '<div class="msg-tools">'
            + '<button class="tool-btn" type="button" data-action="copy-message" data-index="' + index + '" title="复制">' + icon('copy') + '<span>复制</span></button>'
            + '<button class="tool-btn" type="button" data-action="edit-user" data-index="' + index + '" title="编辑并重新发送">' + icon('edit') + '<span>编辑</span></button>'
            + '</div></div></div>';
    }

    function assistantMessageHtml(msg, index, isNew, streamingThis) {
        const hasContent = !!msg.content;
        let contentHtml = '';
        if (hasContent) contentHtml = renderMarkdown(msg.content);
        else if (streamingThis) contentHtml = typingIndicatorHtml();
        const markdownClass = 'markdown' + (streamingThis && hasContent ? ' is-streaming' : '');
        let errorHtml = '';
        if (msg.error) {
            errorHtml = '<div class="error-box">' + icon('alert') + '<span>' + esc(msg.error) + '</span></div>';
        }
        const stoppedHtml = msg.stopped && !streamingThis ? '<div class="stopped-note">已停止生成</div>' : '';
        return '<div class="message msg-assistant' + (isNew ? ' is-new' : '') + '" data-index="' + index + '">'
            + '<img class="assistant-avatar" src="' + ICON_EMPTY_AVATAR + '" alt="Astra Chat" width="38" height="38">'
            + '<div class="assistant-main">'
            + '<div class="assistant-head"><span class="assistant-name">Astra Chat</span>' + modelTagHtml(msg) + '</div>'
            + '<div class="assistant-card">'
            + reasoningBlockHtml(msg, streamingThis)
            + '<div class="' + markdownClass + '">' + contentHtml + '</div>'
            + errorHtml
            + stoppedHtml
            + '</div>'
            + (streamingThis ? '' : assistantToolsHtml(msg, index))
            + '</div></div>';
    }

    function messagesHtml(chat, options) {
        const opts = options || {};
        const messages = chat && chat.messages ? chat.messages : [];
        let html = '';
        messages.forEach(function (msg, index) {
            const isNew = typeof opts.newFrom === 'number' && index >= opts.newFrom;
            if (msg.role === 'user') {
                html += userMessageHtml(msg, index, isNew);
            } else {
                const streamingThis = state.streaming && state.streamingIndex === index;
                html += assistantMessageHtml(msg, index, isNew, streamingThis);
            }
        });
        return html;
    }

    function isNearBottom() {
        if (!els.chatScroll) return true;
        return (els.chatScroll.scrollHeight - els.chatScroll.scrollTop - els.chatScroll.clientHeight) < 110;
    }

    function scrollToBottom(behavior) {
        if (!els.chatScroll) return;
        try {
            els.chatScroll.scrollTo({ top: els.chatScroll.scrollHeight, behavior: behavior || 'auto' });
        } catch (e) {
            els.chatScroll.scrollTop = els.chatScroll.scrollHeight;
        }
    }

    function updateScrollButton() {
        if (!els.scrollBottomBtn) return;
        const chat = state.current;
        const hasMessages = !!(chat && chat.messages && chat.messages.length);
        els.scrollBottomBtn.hidden = !hasMessages || isNearBottom();
    }

    function renderMessages(options) {
        if (!els.messages || !els.welcome) return;
        const opts = options || {};
        const chat = state.current;
        const hasMessages = !!(chat && chat.messages && chat.messages.length);
        els.welcome.hidden = hasMessages;
        if (!hasMessages) {
            els.messages.innerHTML = '';
            if (els.chatScroll) els.chatScroll.scrollTop = 0;
            state.autoScroll = true;
            updateScrollButton();
            return;
        }
        els.messages.innerHTML = messagesHtml(chat, opts);
        if (opts.scroll !== false) {
            scrollToBottom(opts.smooth ? 'smooth' : 'auto');
            state.autoScroll = true;
        }
        updateScrollButton();
    }

    function renderAll() {
        renderChatList();
        renderTopbar();
        renderMessages();
        updateComposerUI();
    }

    function updateStreamingMessage() {
        if (!state.streaming) return;
        const chat = state.current;
        if (!chat || !chat.messages) return;
        const index = state.streamingIndex;
        const msg = chat.messages[index];
        if (!msg) return;
        const node = els.messages.querySelector('.msg-assistant[data-index="' + index + '"]');
        if (!node) return;

        const markdown = node.querySelector('.markdown');
        if (markdown) {
            if (msg.content) {
                markdown.className = 'markdown is-streaming';
                markdown.innerHTML = renderMarkdown(msg.content);
            } else {
                markdown.className = 'markdown';
                markdown.innerHTML = typingIndicatorHtml();
            }
        }
        const details = node.querySelector('[data-reasoning]');
        if (details) {
            if (msg.reasoning) {
                details.hidden = false;
                const body = details.querySelector('.reasoning-body');
                const label = details.querySelector('.reasoning-label');
                if (body) body.textContent = msg.reasoning;
                if (label) label.textContent = '正在思考…';
            } else {
                details.hidden = true;
            }
        }
        if (state.autoScroll) {
            scrollToBottom('auto');
        }
        updateScrollButton();
    }

    function scheduleStreamUpdate() {
        if (streamUpdateRaf) return;
        streamUpdateRaf = window.requestAnimationFrame(function () {
            streamUpdateRaf = 0;
            updateStreamingMessage();
        });
    }

    function serializeMessages(messages) {
        return (messages || []).map(function (msg) {
            const out = {
                role: msg.role,
                content: msg.content || '',
                ts: normalizeTs(msg.ts)
            };
            if (msg.role === 'assistant') {
                out.reasoning = msg.reasoning || '';
                out.error = msg.error || '';
                out.stopped = !!msg.stopped;
                out.provider = msg.provider || state.selection.provider;
                out.model = msg.model || state.selection.model;
            }
            return out;
        });
    }

    async function saveCurrentChat() {
        const chat = state.current;
        if (!chat) return null;
        if (!chat.id) chat.id = uid();
        if (!chat.title) {
            const firstUser = chat.messages.find(function (m) { return m.role === 'user' && String(m.content || '').trim(); });
            chat.title = firstUser ? makeTitle(firstUser.content) : '新对话';
        }
        const payload = {
            id: chat.id,
            title: chat.title,
            provider: state.selection.provider,
            model: state.selection.model,
            messages: serializeMessages(chat.messages)
        };
        const data = await apiPost('chat_save', payload);
        const saved = data.chat;
        chat.id = saved.id;
        chat.title = saved.title || chat.title;
        chat.created_at = saved.created_at || chat.created_at;
        chat.updated_at = saved.updated_at || chat.updated_at;
        upsertSummaryFromChat(saved);
        return saved;
    }

    /* ======================================================================
     * Composer
     * =================================================================== */

    function autosizeTextarea() {
        const ta = els.composerInput;
        if (!ta) return;
        ta.style.height = 'auto';
        const height = Math.min(ta.scrollHeight, 210);
        ta.style.height = Math.max(28, height) + 'px';
        ta.style.overflowY = ta.scrollHeight > 210 ? 'auto' : 'hidden';
    }

    function updateComposerUI() {
        if (!els.sendBtn || !els.composerInput) return;
        const hasText = els.composerInput.value.trim().length > 0;
        const composer = els.composer;
        if (state.streaming) {
            els.sendBtn.disabled = false;
            els.sendBtn.classList.add('is-streaming');
            els.sendBtn.innerHTML = icon('stop');
            els.sendBtn.setAttribute('aria-label', '停止生成');
            els.sendBtn.setAttribute('title', '停止生成');
            if (composer) composer.classList.add('is-streaming');
            if (els.composerHintText) els.composerHintText.textContent = '正在生成回答，点击按钮可停止';
        } else {
            els.sendBtn.disabled = !hasText;
            els.sendBtn.classList.remove('is-streaming');
            els.sendBtn.innerHTML = icon('arrow-up');
            els.sendBtn.setAttribute('aria-label', '发送');
            els.sendBtn.setAttribute('title', '发送');
            if (composer) composer.classList.remove('is-streaming');
            if (els.composerHintText) els.composerHintText.textContent = 'Enter 发送 · Shift + Enter 换行';
        }
    }

    function ensureModelReady() {
        const provider = getProvider(state.selection.provider);
        if (!provider) {
            toast('还没有可用的模型服务，请先完成配置', 'error');
            openSettings({ tab: 'providers' });
            return false;
        }
        if (provider.requires_key && !provider.has_key) {
            toast('请先填写 ' + provider.name + ' 的 API Key', 'error');
            openSettings({ tab: 'providers', providerId: provider.id });
            return false;
        }
        if (!state.selection.model) {
            toast('请选择或填写模型名称', 'error');
            openSettings({ tab: 'providers', providerId: provider.id });
            return false;
        }
        return true;
    }

    function stopGeneration() {
        if (state.abort) {
            try { state.abort.abort(); } catch (e) {}
        }
    }

    function parseSseEvent(raw, onEvent) {
        const lines = String(raw || '').split('\n');
        const dataLines = [];
        lines.forEach(function (line) {
            if (line.indexOf('data:') === 0) {
                dataLines.push(line.slice(5).replace(/^ /, ''));
            }
        });
        if (!dataLines.length) return;
        const payload = dataLines.join('\n');
        if (payload === '[DONE]') return;
        try {
            const event = JSON.parse(payload);
            if (event && typeof event === 'object') onEvent(event);
        } catch (e) {
            // Ignore malformed keep-alive / partial frames.
        }
    }

    async function startGeneration(options) {
        const opts = options || {};
        if (!ensureModelReady()) return;
        const chat = state.current;
        if (!chat) return;
        const provider = getProvider(state.selection.provider);
        if (!provider) return;
        const model = state.selection.model;

        if (!chat.id) chat.id = uid();
        chat.provider = provider.id;
        chat.model = model;
        const assistant = {
            role: 'assistant',
            content: '',
            reasoning: '',
            error: '',
            stopped: false,
            provider: provider.id,
            model: model,
            ts: Date.now(),
            _reasoningOpen: undefined
        };
        const index = chat.messages.length;
        chat.messages.push(assistant);

        state.streaming = true;
        state.streamingIndex = index;
        state.abort = new AbortController();
        const controller = state.abort;

        renderTopbar();
        updateComposerUI();
        renderMessages({
            newFrom: typeof opts.newFrom === 'number' ? opts.newFrom : index,
            scroll: true
        });
        state.autoScroll = true;

        try {
            await saveCurrentChat();
        } catch (e) {
            toast('保存对话失败：' + e.message, 'error');
        }

        const apiMessages = chat.messages.slice(0, index).filter(function (m) {
            return (m.role === 'user' || m.role === 'assistant') && String(m.content || '').trim() !== '';
        }).map(function (m) {
            return { role: m.role, content: m.content };
        });

        const payload = {
            provider: provider.id,
            model: model,
            messages: apiMessages,
            temperature: Number(state.config.chat.temperature),
            max_tokens: Number(state.config.chat.max_tokens)
        };

        try {
            let response;
            try {
                response = await fetch(apiUrl('chat_completion'), {
                    method: 'POST',
                    headers: {
                        'Accept': 'text/event-stream',
                        'Content-Type': 'application/json',
                        'X-CSRF-Token': state.csrf
                    },
                    credentials: 'same-origin',
                    cache: 'no-store',
                    signal: controller.signal,
                    body: JSON.stringify(payload)
                });
            } catch (e) {
                if (e && e.name === 'AbortError') throw e;
                throw new Error('无法连接到服务器，请检查网络或 PHP 服务是否正在运行');
            }

            if (!response.ok) {
                let bodyText = '';
                try { bodyText = await response.text(); } catch (e) {}
                let data = null;
                try { data = JSON.parse(bodyText); } catch (e) {}
                if (response.status === 401 || (data && data.code === 'auth_required')) {
                    window.location.reload();
                    throw new Error('登录已过期');
                }
                if (response.status === 419 || (data && data.code === 'csrf_failed')) {
                    window.location.reload();
                    throw new Error('页面已过期，请重试');
                }
                throw new Error((data && data.error) || ('请求失败（HTTP ' + response.status + '）'));
            }

            const contentType = response.headers.get('content-type') || '';
            if (contentType.indexOf('text/event-stream') === -1) {
                let data = null;
                try { data = await response.json(); } catch (e) {}
                throw new Error((data && data.error) || '服务端返回了无法识别的响应');
            }
            if (!response.body) {
                throw new Error('当前浏览器不支持流式响应，请更换现代浏览器');
            }

            const reader = response.body.getReader();
            const decoder = new TextDecoder('utf-8');
            let buffer = '';
            const handleEvent = function (event) {
                if (event.type === 'delta' && typeof event.content === 'string') {
                    assistant.content += event.content;
                    scheduleStreamUpdate();
                } else if (event.type === 'reasoning' && typeof event.content === 'string') {
                    assistant.reasoning += event.content;
                    scheduleStreamUpdate();
                } else if (event.type === 'error') {
                    assistant.error = typeof event.message === 'string' && event.message ? event.message : '生成失败';
                }
            };

            while (true) {
                const read = await reader.read();
                if (read.done) break;
                buffer += decoder.decode(read.value, { stream: true });
                buffer = buffer.replace(/\r\n/g, '\n');
                let split;
                while ((split = buffer.indexOf('\n\n')) !== -1) {
                    const raw = buffer.slice(0, split);
                    buffer = buffer.slice(split + 2);
                    parseSseEvent(raw, handleEvent);
                }
            }
            buffer += decoder.decode();
            buffer = buffer.replace(/\r\n/g, '\n');
            if (buffer.trim() !== '') parseSseEvent(buffer, handleEvent);

            if (!assistant.content && !assistant.reasoning && !assistant.error) {
                assistant.error = '模型没有返回内容，请检查模型名称或稍后重试';
            }
        } catch (e) {
            if (e && e.name === 'AbortError') {
                assistant.stopped = true;
            } else {
                assistant.error = (e && e.message) ? e.message : '请求失败';
            }
        } finally {
            if (streamUpdateRaf) {
                window.cancelAnimationFrame(streamUpdateRaf);
                streamUpdateRaf = 0;
            }
            state.streaming = false;
            state.streamingIndex = -1;
            state.abort = null;

            if (controller.signal.aborted) {
                assistant.stopped = true;
                if (!assistant.content && !assistant.reasoning) {
                    const at = chat.messages.indexOf(assistant);
                    if (at !== -1) chat.messages.splice(at, 1);
                }
            }
            if (!assistant.content && !assistant.reasoning && !assistant.error && !assistant.stopped) {
                assistant.error = '模型没有返回内容，请检查模型名称或稍后重试';
            }

            if (state.current === chat) {
                renderTopbar();
                updateComposerUI();
                renderMessages({ scroll: false });
                if (state.autoScroll) scrollToBottom('auto');
                updateScrollButton();
                try {
                    await saveCurrentChat();
                } catch (e) {
                    toast('保存对话失败：' + e.message, 'error');
                }
            }
        }
    }

    async function sendMessage() {
        if (state.streaming) return;
        const text = els.composerInput.value.trim();
        if (!text) return;
        if (!ensureModelReady()) return;

        let chat = state.current;
        if (!chat) {
            chat = blankChat();
            state.current = chat;
        }
        if (!chat.id) chat.id = uid();
        if (!chat.messages.length) chat.title = makeTitle(text);
        chat.provider = state.selection.provider;
        chat.model = state.selection.model;
        chat.messages.push({ role: 'user', content: text, ts: Date.now() });

        els.composerInput.value = '';
        autosizeTextarea();
        updateComposerUI();
        state.autoScroll = true;
        await startGeneration({ newFrom: chat.messages.length - 1 });
    }

    async function regenerateAt(index) {
        if (state.streaming) {
            toast('请先停止当前回答', 'info');
            return;
        }
        const chat = state.current;
        if (!chat || !chat.messages[index] || chat.messages[index].role !== 'assistant') return;
        if (!ensureModelReady()) return;
        const hasUserBefore = chat.messages.slice(0, index).some(function (m) { return m.role === 'user'; });
        if (!hasUserBefore) {
            toast('这条回答之前没有用户消息，无法重新生成', 'error');
            return;
        }
        chat.messages = chat.messages.slice(0, index);
        state.autoScroll = true;
        await startGeneration({ newFrom: index });
    }

    /* ======================================================================
     * Chat operations
     * =================================================================== */

    async function openChat(id) {
        if (state.streaming) {
            toast('请先停止当前回答，再切换对话', 'info');
            return;
        }
        try {
            const data = await apiGet('chat', { id: id });
            const chat = normalizeChat(data.chat);
            state.current = chat;
            const provider = getProvider(chat.provider);
            if (provider) {
                setSelection(provider.id, chat.model || provider.models[0] || '', { persist: true });
            }
            closeSidebar();
            closeModelPopover();
            renderAll();
            updateScrollButton();
            if (window.innerWidth > 900 && els.composerInput) els.composerInput.focus();
        } catch (e) {
            if (e.status === 404) {
                state.chats = state.chats.filter(function (c) { return c.id !== id; });
                if (state.current && state.current.id === id) {
                    state.current = blankChat();
                    renderAll();
                } else {
                    renderChatList();
                }
            }
            toast(e.message || '打开对话失败', 'error');
        }
    }

    function newChat() {
        if (state.streaming) {
            toast('请先停止当前回答，再开始新对话', 'info');
            return;
        }
        state.current = blankChat();
        closeSidebar();
        closeModelPopover();
        renderAll();
        if (els.composerInput) els.composerInput.focus();
    }

    async function renameChat(id) {
        const summary = state.chats.find(function (c) { return c.id === id; });
        if (!summary) return;
        const value = await openPrompt({
            title: '重命名对话',
            message: '给这段对话一个更容易找到的名字。',
            label: '对话标题',
            value: summary.title || '',
            confirmText: '保存',
            maxLength: 80
        });
        if (value === null) return;
        const title = value.trim();
        if (!title) {
            toast('标题不能为空', 'error');
            return;
        }
        if (title === summary.title) return;
        try {
            const data = await apiPost('chat_rename', { id: id, title: title });
            summary.title = data.chat.title;
            summary.updated_at = data.chat.updated_at || Date.now();
            state.chats.sort(function (a, b) { return (b.updated_at || 0) - (a.updated_at || 0); });
            if (state.current && state.current.id === id) state.current.title = data.chat.title;
            renderChatList();
            renderTopbar();
        } catch (e) {
            toast(e.message || '重命名失败', 'error');
        }
    }

    async function deleteChat(id) {
        if (state.streaming && state.current && state.current.id === id) {
            toast('请先停止当前回答，再删除这段对话', 'info');
            return;
        }
        const summary = state.chats.find(function (c) { return c.id === id; });
        const title = summary ? summary.title : '这段对话';
        const ok = await openConfirm({
            title: '删除这段对话？',
            message: '“' + title + '” 及其中的全部消息将被永久删除，无法恢复。',
            confirmText: '删除',
            danger: true
        });
        if (!ok) return;
        try {
            await apiPost('chat_delete', { id: id });
            state.chats = state.chats.filter(function (c) { return c.id !== id; });
            if (state.current && state.current.id === id) {
                state.current = blankChat();
                renderAll();
            } else {
                renderChatList();
            }
            toast('对话已删除', 'success');
        } catch (e) {
            toast(e.message || '删除失败', 'error');
        }
    }

    async function clearAllChats() {
        if (state.streaming) {
            toast('请先停止当前回答，再清空对话', 'info');
            return;
        }
        const ok = await openConfirm({
            title: '清空全部对话？',
            message: '所有历史对话和其中的消息都会被永久删除，服务商配置、主题和访问密码不会受影响。',
            confirmText: '全部清空',
            danger: true
        });
        if (!ok) return;
        try {
            const data = await apiPost('chat_clear', {});
            state.chats = [];
            state.current = blankChat();
            renderAll();
            toast('已清空 ' + (data.deleted || 0) + ' 段对话', 'success');
            if (settingsUi.tab === 'chat') renderSettingsModal();
        } catch (e) {
            toast(e.message || '清空失败', 'error');
        }
    }

    async function editUserMessage(index) {
        if (state.streaming) {
            toast('请先停止当前回答', 'info');
            return;
        }
        const chat = state.current;
        const msg = chat && chat.messages[index];
        if (!msg || msg.role !== 'user') return;
        const ok = await openConfirm({
            title: '编辑这条消息？',
            message: '编辑后，这条消息以及它之后的全部回答都会被移除，然后可以用修改后的内容重新发送。',
            confirmText: '继续编辑',
            danger: false
        });
        if (!ok) return;
        const text = msg.content;
        chat.messages = chat.messages.slice(0, index);
        els.composerInput.value = text;
        autosizeTextarea();
        updateComposerUI();
        if (!chat.messages.length) {
            const oldId = chat.id;
            if (oldId) {
                try {
                    await apiPost('chat_delete', { id: oldId });
                } catch (e) {
                    // If deleting the now-empty chat fails, still continue with a
                    // fresh draft; the old empty chat can be removed later.
                }
                state.chats = state.chats.filter(function (c) { return c.id !== oldId; });
            }
            state.current = blankChat();
            renderAll();
        } else {
            renderMessages();
            renderTopbar();
            try {
                await saveCurrentChat();
            } catch (e) {
                toast('保存对话失败：' + e.message, 'error');
            }
        }
        if (els.composerInput) {
            els.composerInput.focus();
            const len = els.composerInput.value.length;
            try { els.composerInput.setSelectionRange(len, len); } catch (e) {}
        }
    }

    function fillSuggestion(prompt) {
        els.composerInput.value = prompt;
        autosizeTextarea();
        updateComposerUI();
        closeModelPopover();
        closeSidebar();
        els.composerInput.focus();
        const len = els.composerInput.value.length;
        try { els.composerInput.setSelectionRange(len, len); } catch (e) {}
    }

    /* ======================================================================
     * Confirm / prompt dialogs
     * =================================================================== */

    function openConfirm(options) {
        const opts = options || {};
        return new Promise(function (resolve) {
            const previousFocus = document.activeElement;
            const wrap = document.createElement('div');
            wrap.className = 'modal-backdrop confirm-layer';
            const confirmClass = opts.danger ? 'btn-danger' : 'btn-primary';
            wrap.innerHTML = '<div class="confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">'
                + '<div class="confirm-icon' + (opts.danger ? '' : ' is-accent') + '">' + icon(opts.danger ? 'alert' : 'info') + '</div>'
                + '<h3 id="confirm-title">' + esc(opts.title || '请确认') + '</h3>'
                + '<p>' + esc(opts.message || '') + '</p>'
                + '<div class="confirm-actions">'
                + '<button class="btn btn-ghost" type="button" data-confirm="cancel">' + esc(opts.cancelText || '取消') + '</button>'
                + '<button class="btn ' + confirmClass + '" type="button" data-confirm="ok">' + esc(opts.confirmText || '确定') + '</button>'
                + '</div></div>';
            document.body.appendChild(wrap);

            let settled = false;
            function finish(value) {
                if (settled) return;
                settled = true;
                document.removeEventListener('keydown', onKey, true);
                wrap.remove();
                if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') {
                    previousFocus.focus();
                }
                resolve(value);
            }
            function onKey(event) {
                if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    finish(false);
                }
            }
            document.addEventListener('keydown', onKey, true);
            wrap.addEventListener('click', function (event) {
                if (event.target === wrap) {
                    finish(false);
                    return;
                }
                const btn = event.target.closest('[data-confirm]');
                if (!btn) return;
                finish(btn.getAttribute('data-confirm') === 'ok');
            });
            const okBtn = wrap.querySelector('[data-confirm="ok"]');
            window.setTimeout(function () { if (okBtn && okBtn.isConnected) okBtn.focus(); }, 30);
        });
    }

    function openPrompt(options) {
        const opts = options || {};
        return new Promise(function (resolve) {
            const previousFocus = document.activeElement;
            const wrap = document.createElement('div');
            wrap.className = 'modal-backdrop confirm-layer';
            wrap.innerHTML = '<div class="confirm-modal" role="dialog" aria-modal="true" aria-labelledby="prompt-title">'
                + '<div class="confirm-icon is-accent">' + icon(opts.icon || 'edit') + '</div>'
                + '<h3 id="prompt-title">' + esc(opts.title || '请输入') + '</h3>'
                + (opts.message ? '<p>' + esc(opts.message) + '</p>' : '')
                + '<div class="confirm-input"><label class="field-label" for="prompt-input" style="display:block;margin-bottom:5px">' + esc(opts.label || '内容') + '</label>'
                + '<input class="input" id="prompt-input" type="text" maxlength="' + (Number(opts.maxLength) || 200) + '" value="' + esc(opts.value || '') + '" autocomplete="off"></div>'
                + '<div class="confirm-actions">'
                + '<button class="btn btn-ghost" type="button" data-prompt="cancel">' + esc(opts.cancelText || '取消') + '</button>'
                + '<button class="btn btn-primary" type="button" data-prompt="ok">' + esc(opts.confirmText || '确定') + '</button>'
                + '</div></div>';
            document.body.appendChild(wrap);
            const input = wrap.querySelector('#prompt-input');

            let settled = false;
            function finish(value) {
                if (settled) return;
                settled = true;
                document.removeEventListener('keydown', onKey, true);
                wrap.remove();
                if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') {
                    previousFocus.focus();
                }
                resolve(value);
            }
            function onKey(event) {
                if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    finish(null);
                } else if (event.key === 'Enter' && event.target === input) {
                    event.preventDefault();
                    event.stopPropagation();
                    finish(input.value);
                }
            }
            document.addEventListener('keydown', onKey, true);
            wrap.addEventListener('click', function (event) {
                if (event.target === wrap) {
                    finish(null);
                    return;
                }
                const btn = event.target.closest('[data-prompt]');
                if (!btn) return;
                finish(btn.getAttribute('data-prompt') === 'ok' ? input.value : null);
            });
            window.setTimeout(function () {
                if (input && input.isConnected) {
                    input.focus();
                    try { input.select(); } catch (e) {}
                }
            }, 30);
        });
    }

    /* ======================================================================
     * Settings — shell
     * =================================================================== */

    const SETTINGS_TABS = [
        { id: 'providers', label: '模型服务', icon: 'server', title: '模型服务', desc: '配置服务商、API Key、Base URL 和模型。密钥只保存在服务器端。' },
        { id: 'chat', label: '对话', icon: 'sliders', title: '对话设置', desc: '系统提示词、默认模型与生成参数。' },
        { id: 'appearance', label: '外观', icon: 'palette', title: '外观', desc: '明亮 / 暗色模式与主题色。' },
        { id: 'access', label: '访问', icon: 'shield', title: '访问与安全', desc: '为站点设置访问密码，并管理登录状态。' }
    ];

    function getSettingsTab(tabId) {
        return SETTINGS_TABS.find(function (tab) { return tab.id === tabId; }) || SETTINGS_TABS[0];
    }

    async function withBusy(btn, label, fn) {
        if (!btn) return fn();
        const old = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner"></span>' + esc(label);
        try {
            return await fn();
        } finally {
            if (btn.isConnected) {
                btn.disabled = false;
                btn.innerHTML = old;
            }
        }
    }

    function setFormStatus(id, text, type) {
        const el = document.getElementById(id);
        if (!el) return;
        el.textContent = text || '';
        el.className = 'form-status' + (type ? ' is-' + type : '');
    }

    function openSettings(options) {
        const opts = options || {};
        if (!els.modalRoot) cacheEls();
        if (opts.tab && SETTINGS_TABS.some(function (t) { return t.id === opts.tab; })) {
            settingsUi.tab = opts.tab;
        }
        if (opts.providerId && getProvider(opts.providerId)) {
            settingsUi.providerId = opts.providerId;
        } else if (!settingsUi.providerId || !getProvider(settingsUi.providerId)) {
            const preferred = getProvider(state.selection.provider) || state.config.providers[0] || null;
            settingsUi.providerId = preferred ? preferred.id : null;
        }
        settingsUi.status = '';
        settingsUi.statusType = '';
        state.settingsReturnFocus = document.activeElement;
        closeModelPopover();
        closeSidebar();
        renderSettingsModal();
    }

    function closeSettings() {
        if (!els.modalRoot) return;
        els.modalRoot.innerHTML = '';
        settingsUi.status = '';
        settingsUi.statusType = '';
        const back = state.settingsReturnFocus;
        state.settingsReturnFocus = null;
        if (back && back.isConnected && typeof back.focus === 'function') {
            try { back.focus(); } catch (e) {}
        }
    }

    function renderSettingsModal() {
        if (!els.modalRoot) return;
        if (settingsUi.tab === 'providers' && (!settingsUi.providerId || !getProvider(settingsUi.providerId))) {
            const preferred = getProvider(state.selection.provider) || state.config.providers[0] || null;
            settingsUi.providerId = preferred ? preferred.id : null;
        }
        const tab = getSettingsTab(settingsUi.tab);
        let body = '';
        if (tab.id === 'providers') body = providersPanelHtml();
        else if (tab.id === 'chat') body = chatSettingsHtml();
        else if (tab.id === 'appearance') body = appearanceSettingsHtml();
        else if (tab.id === 'access') body = accessSettingsHtml();

        let nav = '<nav class="settings-nav" aria-label="设置分区">';
        nav += '<div class="settings-nav-brand"><img src="' + ICON_EMPTY_AVATAR + '" alt=""><span>设置</span></div>';
        SETTINGS_TABS.forEach(function (item) {
            nav += '<button class="settings-tab' + (item.id === tab.id ? ' is-active' : '') + '" type="button" role="tab" aria-selected="' + (item.id === tab.id ? 'true' : 'false') + '" data-action="switch-settings-tab" data-tab="' + item.id + '">'
                + icon(item.icon) + '<span>' + item.label + '</span></button>';
        });
        nav += '<div class="settings-nav-note">Astra Chat v' + esc(state.site.version || '1.0.0') + '<br>配置与对话都保存在这台服务器的 data 目录。</div></nav>';

        els.modalRoot.innerHTML = '<div class="modal-backdrop" data-settings-backdrop="true">'
            + '<div class="settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title">'
            + nav
            + '<section class="settings-panel">'
            + '<div class="settings-head"><div><h2 id="settings-title">' + esc(tab.title) + '</h2><p>' + esc(tab.desc) + '</p></div>'
            + '<button class="icon-btn" type="button" data-action="close-settings" aria-label="关闭设置" title="关闭设置">' + icon('x') + '</button></div>'
            + '<div class="settings-body" id="settings-body"><div class="tab-panel">' + body + '</div></div>'
            + '</section></div></div>';
        if (tab.id === 'appearance') syncThemePanelUI();
    }

    /* ======================================================================
     * Settings — providers
     * =================================================================== */

    function providerListItemHtml(provider) {
        let status = '已就绪';
        let dotClass = 'is-ready';
        if (provider.requires_key && !provider.has_key) {
            status = '需要 API Key';
            dotClass = 'is-missing';
        } else if (!provider.models.length) {
            status = '待获取模型';
            dotClass = 'is-missing';
        }
        return '<button class="provider-list-item' + (settingsUi.providerId === provider.id ? ' is-active' : '') + '" type="button" data-action="select-provider" data-provider="' + esc(provider.id) + '">'
            + '<span class="provider-badge" style="--p-color:' + esc(provider.color) + '">' + esc(provider.short) + '</span>'
            + '<span class="provider-list-copy"><span class="provider-list-name">' + esc(provider.name) + '</span>'
            + '<span class="provider-list-meta"><span class="status-dot ' + dotClass + '"></span>' + status + '</span></span>'
            + '</button>';
    }

    function providerFormStatusClass() {
        return 'form-status' + (settingsUi.statusType ? ' is-' + settingsUi.statusType : '');
    }

    function providerFormHtml(provider) {
        if (!provider) {
            return '<div class="provider-form"><div class="settings-empty">还没有服务商。<br>点击左侧“添加自定义服务”开始配置。</div></div>';
        }
        const isCustom = !!provider.custom;
        const keyPlaceholder = provider.has_key
            ? '已保存：' + provider.key_hint + '（留空保持不变）'
            : (provider.requires_key ? '输入 API Key' : '可选（本地服务通常无需填写）');
        const typeOptions = ['openai', 'anthropic', 'gemini'].map(function (type) {
            return '<option value="' + type + '"' + (provider.type === type ? ' selected' : '') + '>' + typeLabel(type) + '</option>';
        }).join('');
        const tokenOptions = ['max_tokens', 'max_completion_tokens'].map(function (field) {
            return '<option value="' + field + '"' + (provider.token_field === field ? ' selected' : '') + '>' + field + '</option>';
        }).join('');

        let html = '<div class="provider-form" id="provider-form">';
        html += '<div class="provider-form-head">'
            + '<span class="provider-badge" data-provider-preview-badge style="--p-color:' + esc(provider.color) + '">' + esc(provider.short) + '</span>'
            + '<div class="provider-form-title"><strong data-provider-preview-name>' + esc(provider.name) + '</strong>'
            + '<span data-provider-preview-meta>' + esc(typeLabel(provider.type)) + ' · ' + (provider.has_key ? '密钥已保存' : (provider.requires_key ? '尚未填写密钥' : '无需密钥')) + '</span></div>'
            + '<span class="provider-pill">' + (isCustom ? '自定义' : '内置') + '</span></div>';

        html += '<div class="form-grid">';
        if (isCustom) {
            html += '<div class="field span-2"><label for="provider-name">显示名称</label>'
                + '<input class="input" id="provider-name" type="text" maxlength="60" value="' + esc(provider.name) + '" placeholder="例如：我的网关" autocomplete="off"></div>';
            html += '<div class="field"><label for="provider-short">徽标文字</label>'
                + '<input class="input" id="provider-short" type="text" maxlength="3" value="' + esc(provider.short) + '" placeholder="AI" autocomplete="off">'
                + '<p class="field-hint">最多 3 个字母或数字。</p></div>';
            html += '<div class="field"><label for="provider-color">徽标颜色</label>'
                + '<input class="color-inline" id="provider-color" type="color" value="' + esc(provider.color) + '"></div>';
        }
        html += '<div class="field span-2"><label for="provider-base-url">Base URL</label>'
            + '<div class="input-affix">' + icon('server')
            + '<input class="input" id="provider-base-url" type="url" value="' + esc(provider.base_url) + '" placeholder="https://api.example.com/v1" spellcheck="false" autocomplete="off"></div>'
            + '<p class="field-hint">OpenAI 兼容接口请求 <code>/chat/completions</code>；Claude 请求 <code>/messages</code>；Gemini 请求 <code>/models/{model}:streamGenerateContent</code>。本地服务可填 <code>http://localhost:11434/v1</code>。</p></div>';
        html += '<div class="field span-2"><label for="provider-api-key">API Key</label>'
            + '<div class="input-affix">' + icon('key')
            + '<input class="input has-toggle" id="provider-api-key" type="password" value="" placeholder="' + esc(keyPlaceholder) + '" autocomplete="new-password" spellcheck="false">'
            + '<button class="icon-btn icon-btn-sm key-toggle" type="button" data-action="toggle-key" aria-label="显示或隐藏 API Key" title="显示 / 隐藏">' + icon('eye') + '</button></div>'
            + '<p class="field-hint">' + (provider.has_key
                ? '已保存密钥。出于安全考虑，密钥不会回传到浏览器。输入新值可以替换它。 <button class="link-btn" type="button" data-action="clear-key">' + icon('trash') + '清除已保存的密钥</button>'
                : '密钥只保存在服务器端的 <code>data/config.json</code> 中，不会写入浏览器存储。') + '</p></div>';
        if (isCustom) {
            html += '<div class="field"><label for="provider-type">接口类型</label>'
                + '<select class="select" id="provider-type">' + typeOptions + '</select>'
                + '<p class="field-hint">大多数第三方网关都是 OpenAI 兼容。</p></div>';
            html += '<div class="field"><label for="provider-requires-key">认证方式</label>'
                + '<select class="select" id="provider-requires-key">'
                + '<option value="1"' + (provider.requires_key ? ' selected' : '') + '>需要 API Key</option>'
                + '<option value="0"' + (!provider.requires_key ? ' selected' : '') + '>无需密钥（本地服务）</option>'
                + '</select></div>';
        }
        html += '<div class="field span-2"><label for="provider-models">模型列表</label>'
            + '<textarea class="textarea" id="provider-models" rows="7" spellcheck="false" placeholder="每行一个模型名称">' + esc((provider.models || []).join('\n')) + '</textarea>'
            + '<p class="field-hint">每行一个模型，修改后点击“保存服务”生效。也可以点击右侧“测试并获取模型”，从上游自动拉取列表。</p></div>';
        if (isCustom) {
            html += '<div class="field span-2"><label for="provider-token-field">最大输出 Token 参数名</label>'
                + '<select class="select" id="provider-token-field">' + tokenOptions + '</select>'
                + '<p class="field-hint">OpenAI 的新模型和 MiniMax 使用 <code>max_completion_tokens</code>；传统兼容接口通常使用 <code>max_tokens</code>。</p></div>';
        }
        html += '</div>';

        html += '<div class="provider-actions">'
            + '<button class="btn btn-primary" type="button" data-action="save-provider">' + icon('check') + '保存服务</button>'
            + '<button class="btn btn-ghost" type="button" data-action="test-provider">' + icon('refresh') + '测试并获取模型</button>'
            + '<span class="' + providerFormStatusClass() + '" id="provider-status">' + esc(settingsUi.status || '') + '</span>'
            + '</div>';
        html += '<div class="provider-foot"><span class="provider-foot-note">' + (isCustom
            ? '可随时修改连接信息；删除服务不会删除系统预设。'
            : '名称、协议类型和必需密钥属性由预设固定；Base URL、密钥和模型可以自由修改。') + '</span>'
            + (isCustom ? '<button class="btn btn-danger-ghost btn-sm" type="button" data-action="delete-provider">' + icon('trash') + '删除此服务</button>' : '')
            + '</div>';
        html += '</div>';
        return html;
    }

    function providersPanelHtml() {
        let html = '<div class="providers-layout"><div class="provider-list">';
        state.config.providers.forEach(function (provider) {
            html += providerListItemHtml(provider);
        });
        html += '<button class="provider-add-btn" type="button" data-action="add-provider">' + icon('plus') + '添加自定义服务</button>';
        html += '</div>';
        html += providerFormHtml(getProvider(settingsUi.providerId));
        html += '</div>';
        return html;
    }

    function collectProviderForm() {
        const id = settingsUi.providerId;
        const provider = getProvider(id);
        if (!provider) throw new Error('找不到这个服务商');
        const get = function (elementId) {
            const el = document.getElementById(elementId);
            return el ? el.value : '';
        };
        const payload = {
            id: id,
            base_url: get('provider-base-url').trim(),
            models: get('provider-models').split(/\r?\n/).map(function (line) { return line.trim(); }).filter(Boolean)
        };
        const key = get('provider-api-key');
        if (key.trim() !== '') payload.api_key = key.trim();
        if (provider.custom) {
            payload.name = get('provider-name').trim();
            payload.short = get('provider-short').trim();
            payload.color = get('provider-color');
            payload.type = get('provider-type');
            payload.requires_key = get('provider-requires-key') === '1';
            payload.token_field = get('provider-token-field');
            if (!payload.name) throw new Error('请填写显示名称');
            if (!/^#[0-9a-fA-F]{6}$/.test(payload.color)) throw new Error('徽标颜色不合法');
        }
        if (!payload.base_url) throw new Error('请填写 Base URL');
        return payload;
    }

    async function saveProvider() {
        let payload;
        try {
            payload = collectProviderForm();
        } catch (e) {
            setFormStatus('provider-status', e.message, 'error');
            return;
        }
        const btn = document.querySelector('[data-action="save-provider"]');
        await withBusy(btn, '保存中…', async function () {
            try {
                await apiPost('save_provider', payload);
                await refreshBootstrap();
                settingsUi.status = '已保存，可以立即在模型选择器中使用。';
                settingsUi.statusType = 'success';
                renderSettingsModal();
                renderTopbar();
                renderModelTrigger();
                toast('服务配置已保存', 'success');
            } catch (e) {
                setFormStatus('provider-status', e.message || '保存失败', 'error');
                toast(e.message || '保存失败', 'error');
            }
        });
    }

    async function testProvider() {
        const id = settingsUi.providerId;
        const provider = getProvider(id);
        if (!provider) return;
        const draft = {
            base_url: (document.getElementById('provider-base-url') || {}).value || provider.base_url,
            api_key: (document.getElementById('provider-api-key') || {}).value || ''
        };
        if (provider.custom) {
            draft.type = (document.getElementById('provider-type') || {}).value || provider.type;
            draft.requires_key = ((document.getElementById('provider-requires-key') || {}).value || '1') === '1';
        }
        const btn = document.querySelector('[data-action="test-provider"]');
        await withBusy(btn, '获取中…', async function () {
            try {
                const data = await apiPost('fetch_models', { id: id, draft: draft });
                const ta = document.getElementById('provider-models');
                if (ta) ta.value = (data.models || []).join('\n');
                const status = '连接成功，获取到 ' + (data.models || []).length + ' 个模型。点击“保存服务”后生效。';
                setFormStatus('provider-status', status, 'success');
                toast('已获取 ' + (data.models || []).length + ' 个模型', 'success');
            } catch (e) {
                setFormStatus('provider-status', e.message || '获取模型失败', 'error');
            }
        });
    }

    async function addCustomProvider() {
        const btn = document.querySelector('[data-action="add-provider"]');
        await withBusy(btn, '添加中…', async function () {
            try {
                const data = await apiPost('create_provider', {});
                await refreshBootstrap();
                settingsUi.providerId = data.provider.id;
                settingsUi.status = '已添加自定义服务，请填写名称、Base URL、密钥和模型。';
                settingsUi.statusType = 'success';
                renderSettingsModal();
                const nameInput = document.getElementById('provider-name');
                if (nameInput) {
                    nameInput.focus();
                    try { nameInput.select(); } catch (e) {}
                }
            } catch (e) {
                toast(e.message || '添加失败', 'error');
            }
        });
    }

    async function clearProviderKey() {
        const provider = getProvider(settingsUi.providerId);
        if (!provider || !provider.has_key) return;
        const ok = await openConfirm({
            title: '清除 API Key？',
            message: '将清除 ' + provider.name + ' 当前保存的 API Key。之后需要重新填写才能继续使用这个服务。',
            confirmText: '清除密钥',
            danger: true
        });
        if (!ok) return;
        try {
            await apiPost('save_provider', { id: provider.id, clear_key: true });
            await refreshBootstrap();
            settingsUi.status = 'API Key 已清除。';
            settingsUi.statusType = 'success';
            renderSettingsModal();
            renderTopbar();
        } catch (e) {
            setFormStatus('provider-status', e.message || '清除失败', 'error');
        }
    }

    async function deleteProvider() {
        const provider = getProvider(settingsUi.providerId);
        if (!provider || !provider.custom) return;
        const ok = await openConfirm({
            title: '删除自定义服务？',
            message: '将删除“' + provider.name + '”及其保存的密钥和模型列表。已经生成的对话不会受影响。',
            confirmText: '删除服务',
            danger: true
        });
        if (!ok) return;
        try {
            await apiPost('delete_provider', { id: provider.id });
            await refreshBootstrap();
            settingsUi.providerId = state.config.providers[0] ? state.config.providers[0].id : null;
            settingsUi.status = '自定义服务已删除。';
            settingsUi.statusType = 'success';
            renderSettingsModal();
            renderTopbar();
            toast('服务已删除', 'success');
        } catch (e) {
            setFormStatus('provider-status', e.message || '删除失败', 'error');
        }
    }

    /* ======================================================================
     * Settings — chat, appearance, access
     * =================================================================== */

    function chatSettingsHtml() {
        const chat = state.config.chat;
        const providerOptions = state.config.providers.map(function (provider) {
            return '<option value="' + esc(provider.id) + '"' + (provider.id === chat.default_provider ? ' selected' : '') + '>' + esc(provider.name) + '</option>';
        }).join('');
        const currentProvider = getProvider(chat.default_provider) || state.config.providers[0];
        const datalist = currentProvider
            ? currentProvider.models.map(function (model) { return '<option value="' + esc(model) + '"></option>'; }).join('')
            : '';
        const temperature = Number(chat.temperature);
        const tempValue = isFinite(temperature) ? temperature.toFixed(1) : '0.7';
        return '<div class="settings-section">'
            + '<h3 class="settings-section-title">默认选择</h3>'
            + '<p class="settings-section-desc">用于没有历史选择的新访客，也会成为“新对话”的初始模型。当前浏览器仍然会记住你上次选过的模型。</p>'
            + '<div class="settings-form">'
            + '<div class="form-grid">'
            + '<div class="field"><label for="default-provider">默认服务商</label><select class="select" id="default-provider">' + providerOptions + '</select></div>'
            + '<div class="field"><label for="default-model">默认模型</label><input class="input" id="default-model" type="text" list="default-model-options" value="' + esc(chat.default_model) + '" placeholder="选择或输入模型名" autocomplete="off"><datalist id="default-model-options">' + datalist + '</datalist></div>'
            + '</div>'
            + '<div class="field"><label for="system-prompt">系统提示词</label><textarea class="textarea" id="system-prompt" rows="6" maxlength="12000" placeholder="告诉 AI 它应该如何回答">' + esc(chat.system_prompt || '') + '</textarea><p class="field-hint">每次请求都会作为 system 消息发送；留空则不发送系统提示词。</p></div>'
            + '<div class="field"><label for="temperature">回答温度</label><div class="range-row"><input id="temperature" type="range" min="0" max="2" step="0.1" value="' + tempValue + '" aria-label="回答温度"><span class="range-value" id="temperature-output">' + tempValue + '</span></div><p class="field-hint">数值越高越发散，越低越稳定。部分推理模型（OpenAI、Kimi、MiniMax、Claude）会固定或忽略温度。</p></div>'
            + '<div class="field"><label for="max-tokens">最大输出 Token</label><input class="input" id="max-tokens" type="number" min="256" max="131072" step="256" value="' + esc(chat.max_tokens) + '"><p class="field-hint">范围 256–131072。推理模型的思考内容也会占用这个额度。</p></div>'
            + '<div class="settings-save-row"><button class="btn btn-primary" type="button" data-action="save-chat-settings">' + icon('check') + '保存对话设置</button><span class="form-status" id="chat-settings-status"></span></div>'
            + '</div></div>'
            + '<div class="settings-section">'
            + '<h3 class="settings-section-title">对话数据</h3>'
            + '<p class="settings-section-desc">所有历史对话保存在服务器的 <code>data/chats.json</code> 中。清空后无法恢复。</p>'
            + '<div class="danger-zone"><div class="danger-zone-copy"><strong>清空全部对话</strong><span>共 ' + state.chats.length + ' 段历史对话。不会影响服务商、主题和访问密码。</span></div>'
            + '<button class="btn btn-danger-ghost btn-sm" type="button" data-action="clear-chats">' + icon('trash') + '清空全部对话</button></div>'
            + '</div>';
    }

    function appearanceSettingsHtml() {
        const theme = state.config.theme;
        const modes = [
            { id: 'light', label: '明亮', preview: 'is-light' },
            { id: 'dark', label: '暗色', preview: 'is-dark' },
            { id: 'system', label: '跟随系统', preview: 'is-system' }
        ];
        let modesHtml = '';
        modes.forEach(function (mode) {
            const active = theme.mode === mode.id;
            modesHtml += '<button class="mode-card' + (active ? ' is-active' : '') + '" type="button" data-action="set-mode" data-mode="' + mode.id + '" aria-pressed="' + (active ? 'true' : 'false') + '">'
                + '<span class="mode-preview ' + mode.preview + '"><span class="mode-preview-side"></span><span class="mode-preview-main"><span class="mode-preview-line"></span><span class="mode-preview-line is-short"></span><span class="mode-preview-dot"></span></span></span>'
                + '<span>' + mode.label + '</span></button>';
        });
        let swatches = '';
        ACCENT_PRESETS.forEach(function (preset) {
            const active = preset.color.toLowerCase() === theme.accent.toLowerCase();
            swatches += '<button class="accent-swatch' + (active ? ' is-active' : '') + '" type="button" data-action="set-accent" data-color="' + preset.color + '" style="--swatch:' + preset.color + '" aria-label="' + preset.name + ' ' + preset.color + '" title="' + preset.name + '" aria-pressed="' + (active ? 'true' : 'false') + '"></button>';
        });
        return '<div class="settings-section">'
            + '<h3 class="settings-section-title">显示模式</h3>'
            + '<p class="settings-section-desc">明亮模式是柔和的薰衣草底色，暗色模式是深靛蓝夜空。跟随系统会根据设备的深浅色设置自动切换。</p>'
            + '<div class="mode-grid" role="group" aria-label="显示模式">' + modesHtml + '</div>'
            + '</div>'
            + '<div class="settings-section">'
            + '<h3 class="settings-section-title">主题色</h3>'
            + '<p class="settings-section-desc">默认的星云紫取自参考图，并用于按钮、强调文字、消息气泡和环境光。选一个颜色，或使用取色器自定义。</p>'
            + '<div class="accent-grid">' + swatches
            + '<label class="accent-custom" title="自定义主题色"><input id="custom-accent" type="color" value="' + esc(theme.accent) + '" aria-label="自定义主题色"><span>自定义</span></label>'
            + '</div></div>'
            + '<div class="callout">' + icon('info') + '<span>主题设置会立即生效并自动保存到服务器。所有访问这个站点的设备都会看到新的主题。</span></div>';
    }

    function accessSettingsHtml() {
        const protectedNow = !!state.auth.protected;
        let html = '<div class="settings-section">'
            + '<h3 class="settings-section-title">访问密码</h3>'
            + '<p class="settings-section-desc">开启后，访客必须输入密码才能打开聊天页。密码只保护站点入口，不会改变各 AI 服务商的 API Key。</p>'
            + '<div class="callout' + (protectedNow ? '' : ' is-warning') + '" style="margin-bottom:13px">' + icon(protectedNow ? 'shield' : 'alert')
            + '<span>' + (protectedNow
                ? '<strong>访问密码保护已启用。</strong>当前浏览器已登录，关闭后下次访问会要求输入密码。'
                : '<strong>当前没有访问密码。</strong>任何知道地址的人都可以使用这里配置的 API Key 并查看历史对话。部署到公网前建议设置访问密码。')
            + '</span></div>'
            + '<div class="settings-form" id="password-form">';
        if (protectedNow) {
            html += '<div class="field"><label for="access-current">当前密码</label><input class="input" id="access-current" type="password" autocomplete="current-password" placeholder="修改或关闭密码保护时需要"></div>';
        }
        html += '<div class="form-grid">'
            + '<div class="field"><label for="access-new">' + (protectedNow ? '新密码' : '设置访问密码') + '</label><input class="input" id="access-new" type="password" autocomplete="new-password" placeholder="至少 6 个字符"></div>'
            + '<div class="field"><label for="access-confirm">确认密码</label><input class="input" id="access-confirm" type="password" autocomplete="new-password" placeholder="再次输入"></div>'
            + '</div>'
            + '<div class="settings-save-row">'
            + '<button class="btn btn-primary" type="button" data-action="save-password">' + icon('check') + (protectedNow ? '更新密码' : '启用密码保护') + '</button>'
            + (protectedNow ? '<button class="btn btn-danger-ghost" type="button" data-action="disable-password">' + icon('lock') + '关闭密码保护</button>' : '')
            + '<span class="form-status" id="access-status"></span>'
            + '</div></div></div>';

        html += '<div class="settings-section">'
            + '<h3 class="settings-section-title">安全提示</h3>'
            + '<div class="callout is-warning">' + icon('info') + '<span>API Key 存放在服务器的 <code>data/config.json</code> 中，不会发送到浏览器，但以明文保存。请限制服务器和 <code>data</code> 目录的访问权限，不要在公共电脑上保持登录。</span></div>'
            + '</div>';
        if (protectedNow) {
            html += '<div class="settings-section"><div class="danger-zone"><div class="danger-zone-copy"><strong>退出当前登录</strong><span>退出后需要重新输入访问密码才能使用这个站点。</span></div>'
                + '<button class="btn btn-ghost btn-sm" type="button" data-action="logout">' + icon('log-out') + '退出登录</button></div></div>';
        }
        return html;
    }

    async function saveChatSettings() {
        const providerId = (document.getElementById('default-provider') || {}).value || '';
        const model = ((document.getElementById('default-model') || {}).value || '').trim();
        const systemPrompt = (document.getElementById('system-prompt') || {}).value || '';
        const temperature = Number((document.getElementById('temperature') || {}).value);
        const maxTokens = Number((document.getElementById('max-tokens') || {}).value);
        if (!getProvider(providerId)) {
            setFormStatus('chat-settings-status', '请选择一个有效的默认服务商', 'error');
            return;
        }
        if (!isFinite(temperature) || temperature < 0 || temperature > 2) {
            setFormStatus('chat-settings-status', '温度需要在 0 到 2 之间', 'error');
            return;
        }
        if (!isFinite(maxTokens) || maxTokens < 256 || maxTokens > 131072 || Math.floor(maxTokens) !== maxTokens) {
            setFormStatus('chat-settings-status', '最大输出 Token 需要是 256–131072 之间的整数', 'error');
            return;
        }
        const btn = document.querySelector('[data-action="save-chat-settings"]');
        await withBusy(btn, '保存中…', async function () {
            try {
                const data = await apiPost('save_chat_settings', {
                    default_provider: providerId,
                    default_model: model,
                    system_prompt: systemPrompt,
                    temperature: temperature,
                    max_tokens: Math.floor(maxTokens)
                });
                state.config.chat = data.chat;
                setFormStatus('chat-settings-status', '已保存', 'success');
                toast('对话设置已保存', 'success');
                renderModelTrigger();
            } catch (e) {
                setFormStatus('chat-settings-status', e.message || '保存失败', 'error');
            }
        });
    }

    async function savePassword(disable) {
        const currentlyProtected = !!state.auth.protected;
        const current = ((document.getElementById('access-current') || {}).value || '');
        const newPassword = ((document.getElementById('access-new') || {}).value || '');
        const confirmPassword = ((document.getElementById('access-confirm') || {}).value || '');

        if (disable) {
            if (currentlyProtected && !current) {
                setFormStatus('access-status', '请输入当前密码后再关闭', 'error');
                return;
            }
            const ok = await openConfirm({
                title: '关闭密码保护？',
                message: '关闭后，任何能打开这个地址的人都可以使用站点并查看对话。确定继续吗？',
                confirmText: '关闭保护',
                danger: true
            });
            if (!ok) return;
            const disableBtn = document.querySelector('[data-action="disable-password"]');
            await withBusy(disableBtn, '处理中…', async function () {
                try {
                    await apiPost('set_password', { current: current, new: '' });
                    state.auth.protected = false;
                    await refreshBootstrap();
                    await loadChats();
                    settingsUi.status = '';
                    renderSettingsModal();
                    toast('访问密码保护已关闭', 'success');
                } catch (e) {
                    setFormStatus('access-status', e.message || '操作失败', 'error');
                }
            });
            return;
        }

        if (!newPassword) {
            setFormStatus('access-status', '请输入新密码', 'error');
            return;
        }
        if (newPassword !== confirmPassword) {
            setFormStatus('access-status', '两次输入的密码不一致', 'error');
            return;
        }
        if (newPassword.length < 6) {
            setFormStatus('access-status', '密码至少需要 6 个字符', 'error');
            return;
        }
        if (currentlyProtected && !current) {
            setFormStatus('access-status', '请输入当前密码', 'error');
            return;
        }
        const btn = document.querySelector('[data-action="save-password"]');
        await withBusy(btn, '处理中…', async function () {
            try {
                await apiPost('set_password', { current: current, new: newPassword });
                state.auth.protected = true;
                await refreshBootstrap();
                renderSettingsModal();
                toast(currentlyProtected ? '访问密码已更新' : '访问密码保护已启用', 'success');
            } catch (e) {
                setFormStatus('access-status', e.message || '设置失败', 'error');
            }
        });
    }

    async function logout() {
        try {
            await apiPost('logout', {});
            window.location.reload();
        } catch (e) {
            toast(e.message || '退出失败', 'error');
        }
    }

    /* ======================================================================
     * Sidebar & misc UI
     * =================================================================== */

    function openSidebar() {
        if (!els.sidebar) return;
        els.sidebar.classList.add('is-open');
        if (els.sidebarScrim) els.sidebarScrim.hidden = false;
        document.body.classList.add('sidebar-open');
    }

    function closeSidebar() {
        if (!els.sidebar) return;
        els.sidebar.classList.remove('is-open');
        if (els.sidebarScrim) els.sidebarScrim.hidden = true;
        document.body.classList.remove('sidebar-open');
    }

    function renderSuggestions() {
        if (!els.suggestions) return;
        els.suggestions.innerHTML = SUGGESTIONS.map(function (item, index) {
            return '<button class="suggestion-card" type="button" data-action="suggestion" data-index="' + index + '">'
                + '<span class="suggestion-icon">' + icon(item.icon) + '</span>'
                + '<span class="suggestion-copy"><span class="suggestion-title">' + esc(item.title) + '</span><span class="suggestion-desc">' + esc(item.desc) + '</span></span>'
                + '</button>';
        }).join('');
    }

    function openSettingsFromModelPopover() {
        closeModelPopover();
        openSettings({ tab: 'providers', providerId: state.selection.provider || undefined });
    }

    function handleDelegatedClick(event) {
        const target = event.target.closest ? event.target.closest('[data-action], [data-chat-action], [data-chat-id]') : null;
        if (!target) {
            // Click inside the model popover but outside its content.
            if (els.modelPopover && !els.modelPopover.hidden && !event.target.closest('#model-popover') && !event.target.closest('#model-trigger')) {
                closeModelPopover();
            }
            return;
        }
        const isOutsideModelPopover = els.modelPopover && !els.modelPopover.hidden
            && !target.closest('#model-popover') && !target.closest('#model-trigger');
        if (isOutsideModelPopover) {
            const hasAction = target.getAttribute('data-action') || target.getAttribute('data-chat-action');
            if (!hasAction) closeModelPopover();
        }

        const chatAction = target.getAttribute('data-chat-action');
        if (chatAction) {
            const chatId = target.getAttribute('data-chat-id') || '';
            if (chatAction === 'open') openChat(chatId);
            else if (chatAction === 'rename') renameChat(chatId);
            else if (chatAction === 'delete') deleteChat(chatId);
            return;
        }

        const action = target.getAttribute('data-action');
        if (!action) return;

        switch (action) {
            case 'pick-model': {
                const providerId = target.getAttribute('data-provider') || '';
                const model = target.getAttribute('data-model') || '';
                setSelection(providerId, model);
                closeModelPopover();
                if (window.innerWidth <= 640) {
                    toast('已切换到 ' + model, 'info', 1800);
                }
                break;
            }
            case 'open-settings-providers':
                openSettingsFromModelPopover();
                break;
            case 'suggestion': {
                const index = Number(target.getAttribute('data-index'));
                if (SUGGESTIONS[index]) fillSuggestion(SUGGESTIONS[index].prompt);
                break;
            }
            case 'copy-message': {
                const index = Number(target.getAttribute('data-index'));
                const chat = state.current;
                const msg = chat && chat.messages[index];
                if (!msg || !msg.content) break;
                copyToClipboard(msg.content).then(function () {
                    target.classList.add('is-copied');
                    const label = target.querySelector('span');
                    const old = label ? label.textContent : '';
                    if (label) label.textContent = '已复制';
                    const use = target.querySelector('use');
                    if (use) use.setAttribute('href', '#i-check');
                    window.setTimeout(function () {
                        if (!target.isConnected) return;
                        target.classList.remove('is-copied');
                        if (label) label.textContent = old || '复制';
                        if (use) use.setAttribute('href', '#i-copy');
                    }, 1600);
                }).catch(function () {
                    toast('复制失败，请手动选择文本', 'error');
                });
                break;
            }
            case 'copy-code': {
                const codeEl = target.closest('.code-block').querySelector('code');
                if (!codeEl) break;
                copyToClipboard(codeEl.textContent || '').then(function () {
                    const label = target.querySelector('span');
                    const old = label ? label.textContent : '复制';
                    if (label) label.textContent = '已复制';
                    const use = target.querySelector('use');
                    if (use) use.setAttribute('href', '#i-check');
                    window.setTimeout(function () {
                        if (!target.isConnected) return;
                        if (label) label.textContent = old;
                        if (use) use.setAttribute('href', '#i-copy');
                    }, 1500);
                }).catch(function () {
                    toast('复制失败，请手动选择代码', 'error');
                });
                break;
            }
            case 'regenerate': {
                const index = Number(target.getAttribute('data-index'));
                regenerateAt(index);
                break;
            }
            case 'edit-user': {
                const index = Number(target.getAttribute('data-index'));
                editUserMessage(index);
                break;
            }
            case 'switch-settings-tab': {
                const tab = target.getAttribute('data-tab') || 'providers';
                settingsUi.tab = tab;
                settingsUi.status = '';
                settingsUi.statusType = '';
                renderSettingsModal();
                break;
            }
            case 'close-settings':
                closeSettings();
                break;
            case 'select-provider': {
                const providerId = target.getAttribute('data-provider') || '';
                if (providerId && getProvider(providerId)) {
                    settingsUi.providerId = providerId;
                    settingsUi.status = '';
                    settingsUi.statusType = '';
                    renderSettingsModal();
                }
                break;
            }
            case 'add-provider':
                addCustomProvider();
                break;
            case 'save-provider':
                saveProvider();
                break;
            case 'test-provider':
                testProvider();
                break;
            case 'clear-key':
                clearProviderKey();
                break;
            case 'delete-provider':
                deleteProvider();
                break;
            case 'toggle-key': {
                const input = document.getElementById('provider-api-key');
                if (!input) break;
                const show = input.type === 'password';
                input.type = show ? 'text' : 'password';
                target.innerHTML = icon(show ? 'eye-off' : 'eye');
                target.setAttribute('aria-label', show ? '隐藏 API Key' : '显示 API Key');
                break;
            }
            case 'save-chat-settings':
                saveChatSettings();
                break;
            case 'clear-chats':
                clearAllChats();
                break;
            case 'set-mode': {
                const mode = target.getAttribute('data-mode') || 'system';
                updateTheme({ mode: mode }, { delay: 60 });
                break;
            }
            case 'set-accent': {
                const color = normalizeHex(target.getAttribute('data-color') || '');
                if (color) updateTheme({ accent: color }, { delay: 200 });
                break;
            }
            case 'save-password':
                savePassword(false);
                break;
            case 'disable-password':
                savePassword(true);
                break;
            case 'logout':
                logout();
                break;
            default:
                break;
        }
    }

    function onSettingsInput(event) {
        const target = event.target;
        if (!target || !target.id) return;

        if (target.id === 'custom-accent') {
            const color = normalizeHex(target.value);
            if (color) updateTheme({ accent: color }, { delay: 220 });
            return;
        }
        if (target.id === 'default-provider') {
            const provider = getProvider(target.value);
            const modelInput = document.getElementById('default-model');
            const datalist = document.getElementById('default-model-options');
            if (provider && modelInput && datalist) {
                datalist.innerHTML = provider.models.map(function (model) { return '<option value="' + esc(model) + '"></option>'; }).join('');
                modelInput.value = provider.models[0] || '';
            }
            return;
        }
        if (target.id === 'temperature') {
            const output = document.getElementById('temperature-output');
            if (output) output.textContent = Number(target.value).toFixed(1);
            return;
        }
        if (target.id === 'provider-name') {
            const preview = document.querySelector('[data-provider-preview-name]');
            if (preview) preview.textContent = target.value.trim() || '自定义服务';
            return;
        }
        if (target.id === 'provider-short') {
            const preview = document.querySelector('[data-provider-preview-badge]');
            if (preview) preview.textContent = target.value.trim().toUpperCase().slice(0, 3) || 'AI';
            return;
        }
        if (target.id === 'provider-color') {
            const preview = document.querySelector('[data-provider-preview-badge]');
            if (preview) preview.style.setProperty('--p-color', target.value);
            return;
        }
        if (target.id === 'provider-type') {
            const preview = document.querySelector('[data-provider-preview-meta]');
            if (preview) preview.textContent = typeLabel(target.value) + ' · 自定义接口';
        }
    }

    function isSettingsOpen() {
        return !!(els.modalRoot && els.modalRoot.querySelector('.settings-modal'));
    }

    function onGlobalKeydown(event) {
        const key = (event.key || '').toLowerCase();
        if ((event.ctrlKey || event.metaKey) && key === 'k') {
            if (isSettingsOpen()) return;
            event.preventDefault();
            if (!state.streaming) newChat();
            return;
        }
        if (event.key === 'Escape') {
            if (isSettingsOpen()) {
                closeSettings();
                event.preventDefault();
                return;
            }
            if (els.modelPopover && !els.modelPopover.hidden) {
                closeModelPopover();
                event.preventDefault();
                return;
            }
            if (els.sidebar && els.sidebar.classList.contains('is-open')) {
                closeSidebar();
                event.preventDefault();
            }
        }
    }

    /* ======================================================================
     * Boot
     * =================================================================== */

    function cacheEls() {
        els.sidebar = $('sidebar');
        els.sidebarScrim = $('sidebar-scrim');
        els.menuBtn = $('menu-btn');
        els.sidebarClose = $('sidebar-close');
        els.newChatBtn = $('new-chat-btn');
        els.chatSearch = $('chat-search');
        els.chatList = $('chat-list');
        els.settingsBtn = $('settings-btn');
        els.chatTitle = $('chat-title');
        els.chatSubtitle = $('chat-subtitle');
        els.themeToggle = $('theme-toggle');
        els.themeToggleIcon = $('theme-toggle-icon');
        els.modelTrigger = $('model-trigger');
        els.modelTriggerBadge = $('model-trigger-badge');
        els.modelTriggerProvider = $('model-trigger-provider');
        els.modelTriggerModel = $('model-trigger-model');
        els.modelPopover = $('model-popover');
        els.modelPopoverList = $('model-popover-list');
        els.modelPopoverClose = $('model-popover-close');
        els.modelSearch = $('model-search');
        els.modelConfigBtn = $('model-config-btn');
        els.chatScroll = $('chat-scroll');
        els.welcome = $('welcome');
        els.suggestions = $('suggestions');
        els.messages = $('messages');
        els.scrollBottomBtn = $('scroll-bottom-btn');
        els.composer = $('composer');
        els.composerInput = $('composer-input');
        els.composerHintText = $('composer-hint-text');
        els.sendBtn = $('send-btn');
        els.modalRoot = $('modal-root');
        els.toastRoot = $('toast-root');
    }

    function bindEvents() {
        if (els.sidebarScrim) els.sidebarScrim.addEventListener('click', closeSidebar);
        if (els.menuBtn) els.menuBtn.addEventListener('click', openSidebar);
        if (els.sidebarClose) els.sidebarClose.addEventListener('click', closeSidebar);
        if (els.newChatBtn) els.newChatBtn.addEventListener('click', newChat);
        if (els.settingsBtn) els.settingsBtn.addEventListener('click', function () {
            openSettings({ tab: 'providers', providerId: state.selection.provider || undefined });
        });
        if (els.modelTrigger) els.modelTrigger.addEventListener('click', function (event) {
            event.stopPropagation();
            toggleModelPopover();
        });
        if (els.modelPopoverClose) els.modelPopoverClose.addEventListener('click', closeModelPopover);
        if (els.modelConfigBtn) els.modelConfigBtn.addEventListener('click', openSettingsFromModelPopover);
        if (els.themeToggle) els.themeToggle.addEventListener('click', function () {
            const current = state.config.theme.mode;
            const resolved = resolveMode(current);
            updateTheme({ mode: resolved === 'dark' ? 'light' : 'dark' }, { delay: 60 });
        });
        if (els.chatSearch) els.chatSearch.addEventListener('input', function () {
            state.search = els.chatSearch.value || '';
            renderChatList();
        });
        if (els.composer) els.composer.addEventListener('submit', function (event) {
            event.preventDefault();
            if (state.streaming) stopGeneration();
            else sendMessage();
        });
        if (els.composerInput) {
            els.composerInput.addEventListener('input', function () {
                autosizeTextarea();
                updateComposerUI();
            });
            els.composerInput.addEventListener('keydown', function (event) {
                if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
                    event.preventDefault();
                    if (!state.streaming) sendMessage();
                }
            });
            els.composerInput.addEventListener('focus', function () {
                if (window.innerWidth <= 900) closeModelPopover();
            });
        }
        if (els.chatScroll) {
            els.chatScroll.addEventListener('scroll', function () {
                state.autoScroll = isNearBottom();
                updateScrollButton();
            }, { passive: true });
        }
        if (els.scrollBottomBtn) els.scrollBottomBtn.addEventListener('click', function () {
            state.autoScroll = true;
            scrollToBottom('smooth');
            updateScrollButton();
        });
        if (els.modelSearch) els.modelSearch.addEventListener('input', function () {
            modelSearchQuery = els.modelSearch.value || '';
            renderModelPopover();
        });
        document.addEventListener('click', handleDelegatedClick);
        document.addEventListener('input', onSettingsInput);
        document.addEventListener('keydown', onGlobalKeydown);
        if (els.modalRoot) {
            els.modalRoot.addEventListener('mousedown', function (event) {
                const backdrop = event.target.closest ? event.target.closest('[data-settings-backdrop]') : null;
                if (backdrop && event.target === backdrop) closeSettings();
            });
            // Keep keyboard focus inside the settings dialog while it is open.
            els.modalRoot.addEventListener('keydown', function (event) {
                if (event.key !== 'Tab') return;
                const modal = els.modalRoot.querySelector('.settings-modal');
                if (!modal) return;
                const focusable = Array.prototype.filter.call(
                    modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
                    function (el) { return !el.disabled && el.offsetParent !== null; }
                );
                if (!focusable.length) return;
                const first = focusable[0];
                const last = focusable[focusable.length - 1];
                if (event.shiftKey && document.activeElement === first) {
                    event.preventDefault();
                    last.focus();
                } else if (!event.shiftKey && document.activeElement === last) {
                    event.preventDefault();
                    first.focus();
                }
            });
        }
        if (mediaDark) {
            const onMediaChange = function () {
                if (state.config.theme.mode === 'system') applyTheme(state.config.theme, { saveLocal: false });
            };
            if (typeof mediaDark.addEventListener === 'function') mediaDark.addEventListener('change', onMediaChange);
            else if (typeof mediaDark.addListener === 'function') mediaDark.addListener(onMediaChange);
        }
    }

    async function bootApp() {
        cacheEls();

        // Prefer the freshest server config; the inline boot payload keeps the
        // first paint instant if the request fails for a moment.
        try {
            await refreshBootstrap();
        } catch (e) {
            // Keep going with the initial payload.
        } finally {
            if (state.boot) state.config = state.boot.config || state.config;
        }

        initSelection();
        applyTheme(state.config.theme, { saveLocal: false });
        renderSuggestions();
        bindEvents();
        autosizeTextarea();
        updateComposerUI();
        renderTopbar();

        try {
            await loadChats();
        } catch (e) {
            toast('加载历史对话失败：' + e.message, 'error');
        }
        if (state.chats.length && state.auth.authenticated) {
            // Opening the most recent conversation makes the page feel alive
            // after a reload; the window scroll position is remembered.
            let lastId = null;
            try {
                lastId = sessionStorage.getItem('astra.lastChat');
            } catch (e) {
                lastId = null;
            }
            const candidate = state.chats.find(function (c) { return c.id === lastId; }) || state.chats[0];
            if (candidate) {
                try {
                    const data = await apiGet('chat', { id: candidate.id });
                    state.current = normalizeChat(data.chat);
                    const provider = getProvider(state.current.provider);
                    if (provider) {
                        state.selection = {
                            provider: provider.id,
                            model: state.current.model || provider.models[0] || ''
                        };
                        try { localStorage.setItem('astra.selection', JSON.stringify(state.selection)); } catch (e) {}
                    }
                } catch (e) {
                    state.current = blankChat();
                }
            }
        }
        if (!state.current) state.current = blankChat();
        renderAll();
        updateScrollButton();

        const splash = $('boot-splash');
        const appEl = $('app');
        if (appEl) appEl.hidden = false;
        if (splash) {
            splash.classList.add('is-hidden');
            window.setTimeout(function () { splash.remove(); }, 420);
        }
        if (window.innerWidth > 900 && els.composerInput) {
            window.setTimeout(function () { if (els.composerInput) els.composerInput.focus(); }, 120);
        }
    }

    window.addEventListener('beforeunload', function () {
        if (state.current && state.current.id) {
            try { sessionStorage.setItem('astra.lastChat', state.current.id); } catch (e) {}
        }
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bootApp);
    } else {
        bootApp();
    }

})();
