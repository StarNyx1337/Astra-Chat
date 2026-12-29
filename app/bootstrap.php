<?php
declare(strict_types=1);

/**
 * Astra Chat - core bootstrap
 *
 * Everything that is shared by the pages and the JSON/SSE API lives here:
 * configuration, session authentication, CSRF helpers and small utilities.
 * All user supplied data is treated as untrusted.
 */

const ASTRA_VERSION = '1.0.0';

define('ASTRA_ROOT', dirname(__DIR__));
define('ASTRA_APP', ASTRA_ROOT . '/app');
define('ASTRA_DATA', getenv('ASTRA_DATA_DIR') ?: ASTRA_ROOT . '/data');
define('ASTRA_CONFIG_FILE', ASTRA_DATA . '/config.json');
define('ASTRA_CHATS_FILE', ASTRA_DATA . '/chats.json');

ini_set('display_errors', '0');
ini_set('log_errors', '1');
error_reporting(E_ALL);

require_once ASTRA_APP . '/providers.php';
require_once ASTRA_APP . '/store.php';

/* --------------------------------------------------------------------------
 * Session
 * ----------------------------------------------------------------------- */

function astra_is_https(): bool
{
    if (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') {
        return true;
    }
    if (($_SERVER['SERVER_PORT'] ?? '') === '443') {
        return true;
    }
    return strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https';
}

function astra_session_start(): void
{
    if (PHP_SAPI === 'cli' || session_status() === PHP_SESSION_ACTIVE) {
        return;
    }

    ini_set('session.use_strict_mode', '1');
    ini_set('session.use_only_cookies', '1');
    ini_set('session.cookie_httponly', '1');
    ini_set('session.cookie_samesite', 'Lax');

    session_name('astra_session');
    session_set_cookie_params([
        'lifetime' => 0,
        'path' => '/',
        'secure' => astra_is_https(),
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
    session_start();
}

/* --------------------------------------------------------------------------
 * Configuration
 * ----------------------------------------------------------------------- */

function astra_default_chat_settings(): array
{
    return [
        'system_prompt' => "你是 Astra Chat，一个乐于助人、诚实、清晰的 AI 助手。默认使用用户的语言回答；回答尽量简洁、有条理，必要时给出可执行的步骤。",
        'temperature' => 0.7,
        'max_tokens' => 8192,
        'default_provider' => 'deepseek',
        'default_model' => 'deepseek-flash',
    ];
}

function astra_default_config(): array
{
    return [
        'version' => 1,
        'site_name' => 'Astra Chat',
        'theme' => [
            'mode' => 'system',
            'accent' => '#7b86ee',
        ],
        'chat' => astra_default_chat_settings(),
        'providers' => astra_default_providers(),
        'access_password_hash' => '',
    ];
}

function astra_normalize_hex_color(mixed $value, string $fallback = '#7b86ee'): string
{
    if (!is_string($value)) {
        return $fallback;
    }
    $value = trim($value);
    if (!preg_match('/^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/', $value, $m)) {
        return $fallback;
    }
    $hex = $m[1];
    if (strlen($hex) === 3) {
        $hex = $hex[0] . $hex[0] . $hex[1] . $hex[1] . $hex[2] . $hex[2];
    }
    return '#' . strtolower($hex);
}

function astra_normalize_provider(mixed $raw, string $id, bool $isCustom): array
{
    $defaults = $isCustom
        ? [
            'id' => $id,
            'name' => '自定义服务',
            'short' => 'AI',
            'color' => '#7b86ee',
            'type' => 'openai',
            'base_url' => '',
            'api_key' => '',
            'models' => [],
            'requires_key' => true,
            'custom' => true,
            'token_field' => 'max_tokens',
        ]
        : (astra_default_providers()[$id] ?? []);

    if (!$isCustom && !$defaults) {
        throw new InvalidArgumentException('未知的服务商');
    }

    $p = is_array($raw) ? array_merge($defaults, $raw) : $defaults;
    $p['id'] = $id;
    $p['custom'] = $isCustom;
    $p['base_url'] = astra_normalize_base_url((string)($p['base_url'] ?? ''));
    $p['api_key'] = trim((string)($p['api_key'] ?? ''));
    $p['models'] = astra_normalize_models($p['models'] ?? []);

    if ($isCustom) {
        $name = trim((string)($p['name'] ?? ''));
        $p['name'] = $name !== '' ? astra_str_limit($name, 60) : '自定义服务';
        $type = (string)($p['type'] ?? 'openai');
        $p['type'] = in_array($type, ['openai', 'anthropic', 'gemini'], true) ? $type : 'openai';
        $short = preg_replace('/[^A-Za-z0-9]/', '', (string)($p['short'] ?? '')) ?? '';
        $p['short'] = $short !== '' ? strtoupper(astra_str_limit($short, 3)) : 'AI';
        $p['color'] = astra_normalize_hex_color($p['color'] ?? '#7b86ee');
        $p['requires_key'] = (bool)($p['requires_key'] ?? true);
        $tokenField = (string)($p['token_field'] ?? 'max_tokens');
        $p['token_field'] = $tokenField === 'max_completion_tokens' ? 'max_completion_tokens' : 'max_tokens';
    } else {
        // Identity and protocol of a preset stay fixed. Only connection details
        // (key, base URL, models) can be customised.
        foreach (['name', 'short', 'color', 'type', 'requires_key', 'custom', 'token_field'] as $field) {
            $p[$field] = $defaults[$field] ?? null;
        }
        $p['custom'] = false;
    }

    return $p;
}

function astra_merge_config(array $saved, array $defaults): array
{
    $config = $defaults;

    if (isset($saved['theme']) && is_array($saved['theme'])) {
        $mode = (string)($saved['theme']['mode'] ?? 'system');
        $config['theme']['mode'] = in_array($mode, ['light', 'dark', 'system'], true) ? $mode : 'system';
        $config['theme']['accent'] = astra_normalize_hex_color($saved['theme']['accent'] ?? '#7b86ee');
    }

    if (isset($saved['chat']) && is_array($saved['chat'])) {
        $chat = $saved['chat'];
        if (isset($chat['system_prompt']) && is_string($chat['system_prompt'])) {
            $config['chat']['system_prompt'] = astra_str_limit(trim($chat['system_prompt']), 12000);
        }
        if (isset($chat['temperature'])) {
            $config['chat']['temperature'] = max(0.0, min(2.0, (float)$chat['temperature']));
        }
        if (isset($chat['max_tokens'])) {
            $config['chat']['max_tokens'] = max(256, min(131072, (int)$chat['max_tokens']));
        }
        if (isset($chat['default_provider']) && is_string($chat['default_provider'])) {
            $config['chat']['default_provider'] = $chat['default_provider'];
        }
        if (isset($chat['default_model']) && is_string($chat['default_model'])) {
            $config['chat']['default_model'] = astra_str_limit(trim($chat['default_model']), 200);
        }
    }

    if (isset($saved['access_password_hash']) && is_string($saved['access_password_hash'])) {
        $hash = $saved['access_password_hash'];
        $config['access_password_hash'] = preg_match('/^\$2[ayb]\$.{50,}$/', $hash) ? $hash : '';
    }

    $savedProviders = isset($saved['providers']) && is_array($saved['providers']) ? $saved['providers'] : [];
    $merged = [];
    $presets = astra_default_providers();

    foreach ($presets as $id => $preset) {
        if (!preg_match('/^[a-z0-9][a-z0-9_-]{1,31}$/', (string)$id)) {
            continue;
        }
        $provider = $savedProviders[$id] ?? null;
        if (!is_array($provider)) {
            $merged[$id] = astra_normalize_provider(null, (string)$id, false);
            continue;
        }
        $merged[$id] = astra_normalize_provider($provider, (string)$id, false);
    }

    foreach ($savedProviders as $id => $provider) {
        $id = (string)$id;
        if (isset($presets[$id]) || !is_array($provider)) {
            continue;
        }
        if (empty($provider['custom']) || !preg_match('/^[a-z0-9][a-z0-9_-]{1,31}$/', $id)) {
            continue;
        }
        try {
            $merged[$id] = astra_normalize_provider($provider, $id, true);
        } catch (Throwable $e) {
            // A broken custom entry must not take the whole app down.
            continue;
        }
    }

    $config['providers'] = $merged;

    // Keep the default selection pointing at something that exists.
    $defaultProvider = $config['chat']['default_provider'];
    if (!isset($merged[$defaultProvider])) {
        $firstId = array_key_first($merged) ?? '';
        $config['chat']['default_provider'] = $firstId;
        $config['chat']['default_model'] = $firstId !== '' ? (string)($merged[$firstId]['models'][0] ?? '') : '';
    } elseif ($config['chat']['default_model'] === '') {
        $config['chat']['default_model'] = (string)($merged[$defaultProvider]['models'][0] ?? '');
    }

    return $config;
}

function astra_data_writable(): bool
{
    if (is_file(ASTRA_CONFIG_FILE)) {
        return is_writable(ASTRA_CONFIG_FILE);
    }
    return is_dir(ASTRA_DATA) ? is_writable(ASTRA_DATA) : @mkdir(ASTRA_DATA, 0700, true);
}

function astra_write_json_file(string $path, array $data): bool
{
    if (!is_dir(dirname($path)) && !@mkdir(dirname($path), 0700, true)) {
        return false;
    }
    $json = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
    if ($json === false) {
        return false;
    }
    $tmp = $path . '.tmp.' . bin2hex(random_bytes(4));
    if (@file_put_contents($tmp, $json . "\n", LOCK_EX) === false) {
        return false;
    }
    @chmod($tmp, 0600);
    if (!@rename($tmp, $path)) {
        @unlink($tmp);
        return false;
    }
    return true;
}

function astra_save_config(array $config): bool
{
    $saved = astra_write_json_file(ASTRA_CONFIG_FILE, $config);
    if ($saved) {
        clearstatcache(true, ASTRA_CONFIG_FILE);
        $GLOBALS['astra_config_cache'] = $config;
        $GLOBALS['astra_config_mtime'] = (int)@filemtime(ASTRA_CONFIG_FILE);
        $GLOBALS['astra_config_write_time'] = time();
    }
    return $saved;
}

function astra_config(bool $fresh = false): array
{
    if (!$fresh) {
        $cached = $GLOBALS['astra_config_cache'] ?? null;
        if (is_array($cached)) {
            clearstatcache(true, ASTRA_CONFIG_FILE);
            $stamp = @filemtime(ASTRA_CONFIG_FILE);
            if ($stamp !== false && (int)($GLOBALS['astra_config_mtime'] ?? -1) === $stamp
                && $stamp <= (int)($GLOBALS['astra_config_write_time'] ?? 0)) {
                return $cached;
            }
        }
        $fresh = true;
    }
    if ($fresh) {
        unset($GLOBALS['astra_config_cache']);
    }

    $defaults = astra_default_config();
    clearstatcache(true, ASTRA_CONFIG_FILE);
    if (!is_file(ASTRA_CONFIG_FILE)) {
        astra_write_json_file(ASTRA_CONFIG_FILE, $defaults);
        $GLOBALS['astra_config_cache'] = $defaults;
        $GLOBALS['astra_config_mtime'] = (int)@filemtime(ASTRA_CONFIG_FILE);
        $GLOBALS['astra_config_write_time'] = time();
        return $defaults;
    }

    $raw = @file_get_contents(ASTRA_CONFIG_FILE);
    $saved = is_string($raw) ? json_decode($raw, true) : null;
    if (!is_array($saved)) {
        error_log('[Astra Chat] config.json is unreadable or invalid; falling back to defaults.');
        $GLOBALS['astra_config_cache'] = $defaults;
        $GLOBALS['astra_config_mtime'] = (int)@filemtime(ASTRA_CONFIG_FILE);
        $GLOBALS['astra_config_write_time'] = 0;
        return $defaults;
    }

    $config = astra_merge_config($saved, $defaults);
    $GLOBALS['astra_config_cache'] = $config;
    $GLOBALS['astra_config_mtime'] = (int)@filemtime(ASTRA_CONFIG_FILE);
    $GLOBALS['astra_config_write_time'] = 0;
    return $config;
}

/* --------------------------------------------------------------------------
 * Authentication
 * ----------------------------------------------------------------------- */

function astra_password_enabled(?array $config = null): bool
{
    $config = $config ?? astra_config();
    return ($config['access_password_hash'] ?? '') !== '';
}

function astra_auth_fingerprint(string $hash): string
{
    return substr(hash('sha256', $hash), 0, 24);
}

function astra_mark_authenticated(array $config): void
{
    $hash = (string)($config['access_password_hash'] ?? '');
    if ($hash === '') {
        unset($_SESSION['astra_auth'], $_SESSION['astra_auth_fp']);
        return;
    }
    $_SESSION['astra_auth'] = true;
    $_SESSION['astra_auth_fp'] = astra_auth_fingerprint($hash);
}

function astra_is_authenticated(?array $config = null): bool
{
    $config = $config ?? astra_config();
    $hash = (string)($config['access_password_hash'] ?? '');
    if ($hash === '') {
        return true;
    }
    return !empty($_SESSION['astra_auth'])
        && is_string($_SESSION['astra_auth_fp'] ?? null)
        && hash_equals(astra_auth_fingerprint($hash), $_SESSION['astra_auth_fp']);
}

function astra_attempt_login(string $password, array $config): bool
{
    $hash = (string)($config['access_password_hash'] ?? '');
    if ($hash === '' || $password === '') {
        return false;
    }
    if (!password_verify($password, $hash)) {
        return false;
    }
    if (session_status() === PHP_SESSION_ACTIVE) {
        session_regenerate_id(true);
    }
    astra_mark_authenticated($config);
    return true;
}

function astra_logout(): void
{
    unset($_SESSION['astra_auth'], $_SESSION['astra_auth_fp']);
    if (session_status() === PHP_SESSION_ACTIVE) {
        session_regenerate_id(true);
    }
}

function astra_require_auth(): void
{
    if (!astra_is_authenticated()) {
        astra_json_error('需要登录', 401, 'auth_required');
    }
}

/* --------------------------------------------------------------------------
 * CSRF
 * ----------------------------------------------------------------------- */

function astra_csrf_token(): string
{
    if (empty($_SESSION['astra_csrf']) || !is_string($_SESSION['astra_csrf'])) {
        $_SESSION['astra_csrf'] = bin2hex(random_bytes(24));
    }
    return $_SESSION['astra_csrf'];
}

function astra_csrf_check(?string $token): bool
{
    $expected = $_SESSION['astra_csrf'] ?? '';
    return is_string($expected) && $expected !== '' && is_string($token) && hash_equals($expected, $token);
}

function astra_require_csrf(): void
{
    $token = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? null;
    if (!astra_csrf_check(is_string($token) ? $token : null)) {
        astra_json_error('页面已过期，请刷新后再试', 419, 'csrf_failed');
    }
}

/* --------------------------------------------------------------------------
 * Utilities
 * ----------------------------------------------------------------------- */

function astra_str_limit(string $value, int $limit): string
{
    if (function_exists('mb_substr')) {
        return mb_substr($value, 0, $limit, 'UTF-8');
    }
    return substr($value, 0, $limit);
}

function astra_clean_text(mixed $value, int $limit = 2000000): string
{
    if (!is_string($value)) {
        return '';
    }
    $value = str_replace("\0", '', $value);
    if (strlen($value) > $limit) {
        $value = astra_str_limit($value, $limit);
    }
    return $value;
}

function astra_normalize_models(mixed $models): array
{
    if (is_string($models)) {
        $models = preg_split('/[\r\n,]+/', $models) ?: [];
    }
    if (!is_array($models)) {
        return [];
    }
    $clean = [];
    foreach ($models as $model) {
        if (!is_string($model) && !is_numeric($model)) {
            continue;
        }
        $model = trim((string)$model);
        if ($model === '' || strlen($model) > 200) {
            continue;
        }
        $clean[$model] = true;
        if (count($clean) >= 300) {
            break;
        }
    }
    return array_keys($clean);
}

function astra_normalize_base_url(string $url): string
{
    $url = trim($url);
    if ($url === '') {
        return '';
    }
    if (!preg_match('#^[a-z][a-z0-9+.-]*://#i', $url)) {
        $url = 'https://' . $url;
    }
    $url = rtrim($url, '/');
    $parts = parse_url($url);
    if (!is_array($parts) || empty($parts['host']) || !in_array(strtolower((string)($parts['scheme'] ?? '')), ['http', 'https'], true)) {
        throw new InvalidArgumentException('Base URL 必须是有效的 http:// 或 https:// 地址');
    }
    return $url;
}

function astra_json_encode(mixed $value): string
{
    $json = json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    return $json === false ? '{}' : $json;
}

function astra_json(mixed $payload, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, max-age=0');
    echo astra_json_encode($payload);
    exit;
}

function astra_json_error(string $message, int $status = 400, string $code = 'error'): never
{
    astra_json(['ok' => false, 'error' => $message, 'code' => $code], $status);
}

function astra_read_json_body(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || trim($raw) === '') {
        return [];
    }
    $data = json_decode($raw, true);
    if (!is_array($data)) {
        throw new InvalidArgumentException('请求数据格式不正确');
    }
    return $data;
}

function astra_key_hint(string $key): string
{
    $key = trim($key);
    if ($key === '') {
        return '';
    }
    if (strlen($key) < 12) {
        return '已保存';
    }
    return substr($key, 0, 4) . '…' . substr($key, -4);
}

function astra_public_provider(array $provider): array
{
    return [
        'id' => $provider['id'],
        'name' => $provider['name'],
        'short' => $provider['short'],
        'color' => $provider['color'],
        'type' => $provider['type'],
        'base_url' => $provider['base_url'],
        'models' => array_values($provider['models']),
        'requires_key' => (bool)$provider['requires_key'],
        'custom' => (bool)$provider['custom'],
        'token_field' => $provider['token_field'],
        'has_key' => $provider['api_key'] !== '',
        'key_hint' => astra_key_hint((string)$provider['api_key']),
    ];
}

function astra_bootstrap_payload(): array
{
    $config = astra_config();
    $providers = [];
    foreach ($config['providers'] as $provider) {
        $providers[] = astra_public_provider($provider);
    }
    return [
        'site' => [
            'name' => 'Astra Chat',
            'version' => ASTRA_VERSION,
        ],
        'config' => [
            'theme' => $config['theme'],
            'chat' => $config['chat'],
            'providers' => $providers,
        ],
        'auth' => [
            'protected' => astra_password_enabled($config),
            'authenticated' => astra_is_authenticated($config),
        ],
        'csrf' => astra_csrf_token(),
    ];
}

function astra_title_from_text(string $text): string
{
    $line = preg_replace('/\s+/u', ' ', trim($text)) ?? trim($text);
    $line = trim($line, " \t\n\r\0\x0B-—");
    if ($line === '') {
        return '新对话';
    }
    return astra_str_limit($line, 32);
}

function astra_default_avatar_url(): string
{
    return 'assets/answer-icon.png';
}
