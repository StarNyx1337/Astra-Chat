<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/app/bootstrap.php';

astra_session_start();

$config = astra_config();
$protected = astra_password_enabled($config);
$authenticated = astra_is_authenticated($config);
$loginError = '';

// The login form posts back to this page. Keeping it server-rendered means
// the gate works even before any JavaScript has loaded.
if ($protected && !$authenticated && ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST') {
    $lockUntil = (int)($_SESSION['astra_login_locked_until'] ?? 0);
    $csrf = (string)($_POST['csrf'] ?? '');
    if ($lockUntil > time()) {
        $loginError = '尝试次数过多，请在 ' . max(1, $lockUntil - time()) . ' 秒后重试';
    } elseif (!astra_csrf_check($csrf)) {
        $loginError = '页面已过期，请刷新后重试';
    } elseif (astra_attempt_login((string)($_POST['password'] ?? ''), $config)) {
        unset($_SESSION['astra_login_failures'], $_SESSION['astra_login_locked_until']);
        $path = parse_url((string)($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH) ?: 'index.php';
        header('Location: ' . $path, true, 303);
        exit;
    } else {
        usleep(350000);
        $failures = (int)($_SESSION['astra_login_failures'] ?? 0) + 1;
        if ($failures >= 5) {
            $_SESSION['astra_login_failures'] = 0;
            $_SESSION['astra_login_locked_until'] = time() + 60;
            $loginError = '密码不正确次数过多，请 60 秒后再试';
        } else {
            $_SESSION['astra_login_failures'] = $failures;
            $loginError = '密码不正确，请重试';
        }
    }
}

$protected = astra_password_enabled($config);
$authenticated = astra_is_authenticated($config);
$showApp = $authenticated;

if (!$showApp) {
    $theme = $config['theme'];
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store, max-age=0');
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: DENY');
    header('Referrer-Policy: same-origin');
    header("Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
    ?>
<!doctype html>
<html lang="zh-CN">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="color-scheme" content="light dark">
    <meta name="theme-color" content="#eef0fb">
    <title>登录 · Astra Chat</title>
    <link rel="icon" type="image/png" href="assets/answer-icon.png">
    <script>window.__ASTRA_THEME__ = <?= json_encode($theme, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP) ?>;</script>
    <script>
        (function () {
            var t = window.__ASTRA_THEME__ || {mode: 'system', accent: '#7b86ee'};
            var mode = t.mode || 'system';
            var dark = mode === 'dark' || (mode === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
            var d = document.documentElement;
            d.setAttribute('data-theme', dark ? 'dark' : 'light');
            var accent = /^#[0-9a-f]{6}$/i.test(t.accent || '') ? t.accent : '#7b86ee';
            d.style.setProperty('--accent', accent);
            var hex = accent.slice(1);
            var r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16);
            var lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
            d.style.setProperty('--on-accent', lum > 0.62 ? '#16142b' : '#ffffff');
        })();
    </script>
    <link rel="stylesheet" href="assets/app.css">
</head>
<body class="login-page">
    <div class="login-ambient" aria-hidden="true"></div>
    <main class="login-shell">
        <section class="login-card" aria-labelledby="login-title">
            <div class="login-brand">
                <img src="assets/answer-icon.png" alt="" width="72" height="72">
            </div>
            <p class="eyebrow">ASTRA CHAT</p>
            <h1 id="login-title">欢迎回来</h1>
            <p class="login-lead">这个站点已启用访问密码。输入密码后即可继续对话。</p>
            <?php if ($loginError !== ''): ?>
                <div class="form-alert" role="alert">
                    <svg class="icon" aria-hidden="true"><use href="#i-alert"></use></svg>
                    <span><?= htmlspecialchars($loginError, ENT_QUOTES, 'UTF-8') ?></span>
                </div>
            <?php endif; ?>
            <form method="post" action="" class="login-form" autocomplete="on">
                <input type="hidden" name="csrf" value="<?= htmlspecialchars(astra_csrf_token(), ENT_QUOTES, 'UTF-8') ?>">
                <label for="login-password">访问密码</label>
                <div class="password-field">
                    <input id="login-password" name="password" type="password" placeholder="请输入访问密码" autocomplete="current-password" autofocus required>
                    <button type="button" class="icon-btn password-toggle" id="password-toggle" aria-label="显示密码" title="显示或隐藏密码">
                        <svg class="icon" aria-hidden="true"><use href="#i-eye"></use></svg>
                    </button>
                </div>
                <button type="submit" class="btn btn-primary btn-block">
                    进入 Astra Chat
                    <svg class="icon" aria-hidden="true"><use href="#i-arrow-right"></use></svg>
                </button>
            </form>
            <p class="login-note">密码只保存在这个站点，不会发送到任何 AI 服务商。</p>
        </section>
        <p class="login-foot">Astra Chat · 自定义 API · 一个界面连接所有模型</p>
    </main>
    <svg class="svg-sprite" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <symbol id="i-alert" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></symbol>
        <symbol id="i-eye" viewBox="0 0 24 24"><path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/></symbol>
        <symbol id="i-eye-off" viewBox="0 0 24 24"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68M6.61 6.61A13.5 13.5 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61M2 2l20 20"/></symbol>
        <symbol id="i-arrow-right" viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></symbol>
    </svg>
    <script>
        (function () {
            var input = document.getElementById('login-password');
            var btn = document.getElementById('password-toggle');
            if (!input || !btn) return;
            btn.addEventListener('click', function () {
                var show = input.type === 'password';
                input.type = show ? 'text' : 'password';
                btn.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-' + (show ? 'eye-off' : 'eye') + '"></use></svg>';
                btn.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
                input.focus();
            });
        })();
    </script>
</body>
</html>
    <?php
    exit;
}

$boot = astra_bootstrap_payload();
$bootJson = json_encode($boot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT);
$bootJson = $bootJson === false ? '{}' : $bootJson;

header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-store, max-age=0');
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');
header('Referrer-Policy: same-origin');
header("Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
?>
<!doctype html>
<html lang="zh-CN">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="color-scheme" content="light dark">
    <meta name="theme-color" content="#eef0fb">
    <meta name="description" content="Astra Chat — 自定义 API、聚合多家模型、支持明暗主题的 AI 聊天站。">
    <title>Astra Chat</title>
    <link rel="icon" type="image/png" href="assets/answer-icon.png">
    <script>window.__ASTRA_BOOT__ = <?= $bootJson ?>;</script>
    <script>
        (function () {
            var t = window.__ASTRA_BOOT__ && window.__ASTRA_BOOT__.config ? window.__ASTRA_BOOT__.config.theme : {mode: 'system', accent: '#7b86ee'};
            if (!t) {
                try { t = JSON.parse(localStorage.getItem('astra.theme') || 'null'); } catch (e) { t = null; }
            }
            t = t || {mode: 'system', accent: '#7b86ee'};
            var mode = t.mode || 'system';
            var dark = mode === 'dark' || (mode === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
            var d = document.documentElement;
            d.setAttribute('data-theme', dark ? 'dark' : 'light');
            var accent = /^#[0-9a-f]{6}$/i.test(t.accent || '') ? t.accent : '#7b86ee';
            d.style.setProperty('--accent', accent);
            var hex = accent.slice(1);
            var r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16);
            var lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
            d.style.setProperty('--on-accent', lum > 0.62 ? '#16142b' : '#ffffff');
        })();
    </script>
    <link rel="stylesheet" href="assets/app.css">
</head>
<body class="app-page">
    <div class="boot-splash" id="boot-splash" aria-hidden="true">
        <img src="assets/answer-icon.png" alt="" width="64" height="64">
        <div class="boot-splash-name">Astra Chat</div>
        <div class="boot-splash-bar"><span></span></div>
    </div>

    <div class="app" id="app" hidden>
        <div class="sidebar-scrim" id="sidebar-scrim" hidden></div>

        <aside class="sidebar" id="sidebar" aria-label="对话列表">
            <div class="brand">
                <img class="brand-logo" src="assets/answer-icon.png" alt="" width="40" height="40">
                <div class="brand-copy">
                    <span class="brand-name">Astra Chat</span>
                    <span class="brand-sub">你的 AI 星图</span>
                </div>
                <button class="icon-btn sidebar-close" id="sidebar-close" type="button" aria-label="关闭侧栏">
                    <svg class="icon" aria-hidden="true"><use href="#i-x"></use></svg>
                </button>
            </div>

            <button class="new-chat-btn" id="new-chat-btn" type="button">
                <span class="new-chat-icon"><svg class="icon" aria-hidden="true"><use href="#i-plus"></use></svg></span>
                <span>开启新对话</span>
                <kbd>Ctrl K</kbd>
            </button>

            <div class="sidebar-search">
                <svg class="icon" aria-hidden="true"><use href="#i-search"></use></svg>
                <input id="chat-search" type="search" placeholder="搜索历史对话" autocomplete="off" aria-label="搜索历史对话">
            </div>

            <nav class="chat-list" id="chat-list" aria-label="历史对话"></nav>

            <div class="sidebar-footer">
                <button class="side-settings-btn" id="settings-btn" type="button">
                    <svg class="icon" aria-hidden="true"><use href="#i-settings"></use></svg>
                    <span>设置</span>
                    <span class="side-version">v<?= htmlspecialchars(ASTRA_VERSION, ENT_QUOTES, 'UTF-8') ?></span>
                </button>
            </div>
        </aside>

        <div class="main" id="main">
            <header class="topbar">
                <button class="icon-btn mobile-menu-btn" id="menu-btn" type="button" aria-label="打开侧栏">
                    <svg class="icon" aria-hidden="true"><use href="#i-menu"></use></svg>
                </button>
                <div class="topbar-title">
                    <h1 id="chat-title">新对话</h1>
                    <span class="topbar-sub" id="chat-subtitle"></span>
                </div>
                <div class="topbar-actions">
                    <button class="icon-btn" id="theme-toggle" type="button" aria-label="切换明暗主题" title="切换明暗主题">
                        <svg class="icon" aria-hidden="true" id="theme-toggle-icon"><use href="#i-sun"></use></svg>
                    </button>
                    <button class="model-trigger" id="model-trigger" type="button" aria-haspopup="dialog" aria-expanded="false" title="切换模型">
                        <span class="provider-badge" id="model-trigger-badge">AI</span>
                        <span class="model-trigger-copy">
                            <span class="model-trigger-provider" id="model-trigger-provider">选择模型</span>
                            <span class="model-trigger-model" id="model-trigger-model">尚未配置</span>
                        </span>
                        <svg class="icon model-trigger-chevron" aria-hidden="true"><use href="#i-chevron-down"></use></svg>
                    </button>
                </div>
            </header>

            <div class="model-popover" id="model-popover" role="dialog" aria-label="选择模型" hidden>
                <div class="model-popover-head">
                    <div>
                        <strong>切换模型</strong>
                        <span>不同服务商可以随时混用</span>
                    </div>
                    <button class="icon-btn icon-btn-sm" id="model-popover-close" type="button" aria-label="关闭">
                        <svg class="icon" aria-hidden="true"><use href="#i-x"></use></svg>
                    </button>
                </div>
                <div class="model-popover-search">
                    <svg class="icon" aria-hidden="true"><use href="#i-search"></use></svg>
                    <input id="model-search" type="search" placeholder="搜索服务商或模型" autocomplete="off" aria-label="搜索模型">
                </div>
                <div class="model-popover-list" id="model-popover-list"></div>
                <div class="model-popover-foot">
                    <button class="link-btn" id="model-config-btn" type="button">
                        <svg class="icon" aria-hidden="true"><use href="#i-settings"></use></svg>
                        配置模型服务
                    </button>
                </div>
            </div>

            <main class="chat-scroll" id="chat-scroll" tabindex="-1">
                <section class="welcome" id="welcome" aria-labelledby="welcome-title">
                    <div class="welcome-orbit" aria-hidden="true">
                        <span class="orbit-ring orbit-ring-1"></span>
                        <span class="orbit-ring orbit-ring-2"></span>
                        <img src="assets/answer-icon.png" alt="" width="96" height="96">
                        <span class="orbit-star orbit-star-1">✦</span>
                        <span class="orbit-star orbit-star-2">✧</span>
                    </div>
                    <p class="eyebrow">A NEW WAY TO TALK</p>
                    <h2 id="welcome-title">把灵感，交给 <span>Astra Chat</span></h2>
                    <p class="welcome-lead">一个界面，连接 DeepSeek、Claude、OpenAI、Kimi、MiniMax、Gemini 与本地模型。你的密钥、你的地址、你的对话。</p>
                    <div class="suggestions" id="suggestions" aria-label="试试这些"></div>
                </section>
                <div class="messages" id="messages" aria-live="polite"></div>
            </main>

            <button class="scroll-bottom-btn" id="scroll-bottom-btn" type="button" aria-label="滚动到底部" hidden>
                <svg class="icon" aria-hidden="true"><use href="#i-arrow-down"></use></svg>
            </button>

            <footer class="composer-area">
                <form class="composer" id="composer">
                    <textarea id="composer-input" rows="1" placeholder="问点什么…" aria-label="输入消息" autocomplete="off" spellcheck="true"></textarea>
                    <div class="composer-bar">
                        <div class="composer-hint">
                            <span class="composer-live-dot" aria-hidden="true"></span>
                            <span id="composer-hint-text">Enter 发送 · Shift + Enter 换行</span>
                        </div>
                        <button class="send-btn" id="send-btn" type="submit" aria-label="发送" title="发送" disabled>
                            <svg class="icon" id="send-icon" aria-hidden="true"><use href="#i-arrow-up"></use></svg>
                        </button>
                    </div>
                </form>
                <p class="composer-note">AI 可能会出错，请核实重要信息。对话保存在此服务器。</p>
            </footer>
        </div>
    </div>

    <div id="modal-root"></div>
    <div class="toast-root" id="toast-root" aria-live="polite" aria-atomic="true"></div>

    <svg class="svg-sprite" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <symbol id="i-plus" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></symbol>
        <symbol id="i-search" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></symbol>
        <symbol id="i-settings" viewBox="0 0 24 24"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></symbol>
        <symbol id="i-menu" viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16"/></symbol>
        <symbol id="i-x" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></symbol>
        <symbol id="i-sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></symbol>
        <symbol id="i-moon" viewBox="0 0 24 24"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></symbol>
        <symbol id="i-monitor" viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></symbol>
        <symbol id="i-chevron-down" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></symbol>
        <symbol id="i-chevron-right" viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"/></symbol>
        <symbol id="i-arrow-up" viewBox="0 0 24 24"><path d="M12 19V5M5 12l7-7 7 7"/></symbol>
        <symbol id="i-arrow-right" viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></symbol>
        <symbol id="i-arrow-down" viewBox="0 0 24 24"><path d="M12 5v14M19 12l-7 7-7-7"/></symbol>
        <symbol id="i-stop" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" stroke="none"/></symbol>
        <symbol id="i-copy" viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></symbol>
        <symbol id="i-check" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></symbol>
        <symbol id="i-trash" viewBox="0 0 24 24"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6"/></symbol>
        <symbol id="i-refresh" viewBox="0 0 24 24"><path d="M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M3 21v-5h5"/></symbol>
        <symbol id="i-edit" viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></symbol>
        <symbol id="i-alert" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></symbol>
        <symbol id="i-key" viewBox="0 0 24 24"><circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/></symbol>
        <symbol id="i-lock" viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></symbol>
        <symbol id="i-eye" viewBox="0 0 24 24"><path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/></symbol>
        <symbol id="i-eye-off" viewBox="0 0 24 24"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68M6.61 6.61A13.5 13.5 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61M2 2l20 20"/></symbol>
        <symbol id="i-palette" viewBox="0 0 24 24"><path d="M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z"/><circle cx="7.5" cy="10.5" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="7" r="1" fill="currentColor" stroke="none"/><circle cx="16.5" cy="10.5" r="1" fill="currentColor" stroke="none"/></symbol>
        <symbol id="i-sliders" viewBox="0 0 24 24"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/></symbol>
        <symbol id="i-shield" viewBox="0 0 24 24"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/></symbol>
        <symbol id="i-log-out" viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></symbol>
        <symbol id="i-sparkles" viewBox="0 0 24 24"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3ZM5 3v4M3 5h4M19 17v4M17 19h4"/></symbol>
        <symbol id="i-message" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></symbol>
        <symbol id="i-server" viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><path d="M6 6h.01M6 18h.01"/></symbol>
        <symbol id="i-info" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></symbol>
        <symbol id="i-zap" viewBox="0 0 24 24"><path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/></symbol>
    </svg>

    <noscript>
        <div class="noscript">Astra Chat 需要启用 JavaScript 才能聊天。</div>
    </noscript>
    <script src="assets/app.js" defer></script>
</body>
</html>

