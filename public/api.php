<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/app/bootstrap.php';

astra_session_start();

header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');
header('X-Frame-Options: DENY');

function astra_require_method(string $method): void
{
    if (strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET')) !== $method) {
        header('Allow: ' . $method);
        astra_json_error('不支持的请求方式', 405, 'method_not_allowed');
    }
}

function astra_api_provider_or_fail(string $id): array
{
    $config = astra_config();
    if ($id === '' || !isset($config['providers'][$id])) {
        astra_json_error('找不到这个服务商', 404, 'provider_not_found');
    }
    return $config['providers'][$id];
}

function astra_sanitize_api_key(mixed $value): string
{
    if (!is_string($value)) {
        return '';
    }
    $value = trim(str_replace(["\r", "\n", "\0"], '', $value));
    return astra_str_limit($value, 5000);
}

try {
    $action = (string)($_GET['action'] ?? '');
    $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));

    if ($action === 'logout') {
        astra_require_method('POST');
        if (!astra_csrf_check((string)($_SERVER['HTTP_X_CSRF_TOKEN'] ?? ''))) {
            astra_json_error('页面已过期，请刷新后再试', 419, 'csrf_failed');
        }
        astra_logout();
        astra_json(['ok' => true]);
    }

    // These two actions change the access password itself, so they must be
    // reachable before the password gate and verify the current password inside.
    if ($action === 'set_password' || $action === 'verify_password') {
        astra_require_method('POST');
        $config = astra_config();
        $input = astra_read_json_body();
        $currentlyProtected = astra_password_enabled($config);
        $current = (string)($input['current'] ?? '');

        if ($action === 'verify_password') {
            if (!$currentlyProtected) {
                astra_json_error('当前没有设置访问密码', 422, 'no_password');
            }
            if (!astra_attempt_login($current, $config)) {
                astra_json_error('当前密码不正确', 422, 'invalid_current_password');
            }
            astra_json(['ok' => true, 'authenticated' => true]);
        }

        astra_require_csrf();
        if ($currentlyProtected) {
            if (!password_verify($current, (string)$config['access_password_hash'])) {
                astra_json_error('当前密码不正确', 422, 'invalid_current_password');
            }
            astra_mark_authenticated($config);
            // Unlocking with the password rotates the session id; the new
            // cookie is sent with this response.
            session_regenerate_id(true);
        }

        $new = (string)($input['new'] ?? '');
        if ($new === '') {
            if (!$currentlyProtected) {
                astra_json_error('请输入新密码', 422, 'password_required');
            }
            $config['access_password_hash'] = '';
            if (!astra_save_config($config)) {
                astra_json_error('保存失败，请检查 data 目录权限', 500, 'save_failed');
            }
            // Unlock this session and drop the old auth marker after the change.
            session_regenerate_id(true);
            astra_mark_authenticated($config);
            astra_json(['ok' => true, 'protected' => false]);
        }
        $length = function_exists('mb_strlen') ? mb_strlen($new, 'UTF-8') : strlen($new);
        if ($length < 6) {
            astra_json_error('新密码至少需要 6 个字符', 422, 'password_too_short');
        }
        if ($length > 200) {
            astra_json_error('新密码过长', 422, 'password_too_long');
        }
        $hash = password_hash($new, PASSWORD_DEFAULT);
        if (!is_string($hash)) {
            astra_json_error('密码加密失败', 500, 'hash_failed');
        }
        $config['access_password_hash'] = $hash;
        if (!astra_save_config($config)) {
            astra_json_error('保存失败，请检查 data 目录权限', 500, 'save_failed');
        }
        // Keep the session id (and data) and explicitly record the new
        // password fingerprint so this browser stays signed in.
        astra_mark_authenticated($config);
        astra_json(['ok' => true, 'protected' => true]);
    }

    if ($method === 'POST') {
        astra_require_auth();
        astra_require_csrf();
    } elseif ($method === 'GET') {
        astra_require_auth();
    } else {
        astra_json_error('不支持的请求方式', 405, 'method_not_allowed');
    }

    $input = $method === 'POST' ? astra_read_json_body() : [];

    switch ($action) {
        case 'bootstrap':
            astra_require_method('GET');
            $payload = ['ok' => true] + astra_bootstrap_payload();
            if (session_status() === PHP_SESSION_ACTIVE) {
                session_write_close();
            }
            astra_json($payload);
            break;

        case 'chats':
            astra_require_method('GET');
            astra_json(['ok' => true, 'chats' => astra_chat_list()]);
            break;

        case 'chat':
            astra_require_method('GET');
            $id = (string)($_GET['id'] ?? '');
            $chat = astra_chat_get($id);
            if ($chat === null) {
                astra_json_error('对话不存在或已被删除', 404, 'chat_not_found');
            }
            astra_json(['ok' => true, 'chat' => $chat]);
            break;

        case 'chat_save':
            astra_require_method('POST');
            $chat = astra_chat_save($input);
            astra_json(['ok' => true, 'chat' => $chat]);
            break;

        case 'chat_delete':
            astra_require_method('POST');
            $id = (string)($input['id'] ?? '');
            if (!astra_chat_delete($id)) {
                astra_json_error('对话不存在或已被删除', 404, 'chat_not_found');
            }
            astra_json(['ok' => true, 'id' => $id]);
            break;

        case 'chat_rename':
            astra_require_method('POST');
            $id = (string)($input['id'] ?? '');
            $chat = astra_chat_rename($id, (string)($input['title'] ?? ''));
            if ($chat === null) {
                astra_json_error('对话不存在或已被删除', 404, 'chat_not_found');
            }
            astra_json(['ok' => true, 'chat' => [
                'id' => $chat['id'],
                'title' => $chat['title'],
                'provider' => $chat['provider'],
                'model' => $chat['model'],
                'created_at' => $chat['created_at'],
                'updated_at' => $chat['updated_at'],
                'message_count' => count($chat['messages']),
            ]]);
            break;

        case 'chat_clear':
            astra_require_method('POST');
            $count = astra_chat_clear();
            astra_json(['ok' => true, 'deleted' => $count]);
            break;

        case 'save_theme':
            astra_require_method('POST');
            $mode = (string)($input['mode'] ?? 'system');
            if (!in_array($mode, ['light', 'dark', 'system'], true)) {
                astra_json_error('主题模式不合法', 422, 'invalid_theme');
            }
            $accent = astra_normalize_hex_color($input['accent'] ?? '#7b86ee', '');
            if ($accent === '') {
                astra_json_error('主题色必须是 #RRGGBB 格式', 422, 'invalid_color');
            }
            $config = astra_config();
            $config['theme'] = ['mode' => $mode, 'accent' => $accent];
            if (!astra_save_config($config)) {
                astra_json_error('保存失败，请检查 data 目录权限', 500, 'save_failed');
            }
            astra_json(['ok' => true, 'theme' => $config['theme']]);
            break;

        case 'save_chat_settings':
            astra_require_method('POST');
            $config = astra_config();
            $providerId = (string)($input['default_provider'] ?? '');
            if (!isset($config['providers'][$providerId])) {
                astra_json_error('默认服务商不存在', 422, 'invalid_provider');
            }
            $systemPrompt = astra_clean_text($input['system_prompt'] ?? '', 12000);
            $temperatureRaw = $input['temperature'] ?? 0.7;
            if (!is_numeric($temperatureRaw)) {
                astra_json_error('温度必须是数字', 422, 'invalid_temperature');
            }
            $temperature = (float)$temperatureRaw;
            if ($temperature < 0 || $temperature > 2) {
                astra_json_error('温度需要在 0 到 2 之间', 422, 'invalid_temperature');
            }
            $maxTokensRaw = $input['max_tokens'] ?? 8192;
            if (!is_numeric($maxTokensRaw)) {
                astra_json_error('最大输出 Token 必须是数字', 422, 'invalid_tokens');
            }
            $maxTokens = (int)$maxTokensRaw;
            if ($maxTokens < 256 || $maxTokens > 131072) {
                astra_json_error('最大输出 Token 需要在 256 到 131072 之间', 422, 'invalid_tokens');
            }
            $defaultModel = astra_str_limit(trim((string)($input['default_model'] ?? '')), 200);
            if ($defaultModel === '') {
                $defaultModel = (string)($config['providers'][$providerId]['models'][0] ?? '');
            }
            $config['chat'] = [
                'system_prompt' => trim($systemPrompt),
                'temperature' => round($temperature, 2),
                'max_tokens' => $maxTokens,
                'default_provider' => $providerId,
                'default_model' => $defaultModel,
            ];
            if (!astra_save_config($config)) {
                astra_json_error('保存失败，请检查 data 目录权限', 500, 'save_failed');
            }
            astra_json(['ok' => true, 'chat' => $config['chat']]);
            break;

        case 'create_provider':
            astra_require_method('POST');
            $config = astra_config();
            do {
                $id = 'custom-' . bin2hex(random_bytes(4));
            } while (isset($config['providers'][$id]));

            $palette = ['#7b86ee', '#ef7b9d', '#e59a4a', '#2fb9a5', '#5b8def', '#9a72f2', '#e06b5f'];
            $name = astra_str_limit(trim((string)($input['name'] ?? '')), 60);
            $name = $name !== '' ? $name : '自定义服务';
            $provider = [
                'id' => $id,
                'name' => $name,
                'short' => 'AI',
                'color' => $palette[count($config['providers']) % count($palette)],
                'type' => 'openai',
                'base_url' => 'https://api.example.com/v1',
                'api_key' => '',
                'models' => [],
                'requires_key' => true,
                'custom' => true,
                'token_field' => 'max_tokens',
            ];
            $config['providers'][$id] = $provider;
            if (!astra_save_config($config)) {
                astra_json_error('保存失败，请检查 data 目录权限', 500, 'save_failed');
            }
            astra_json(['ok' => true, 'provider' => astra_public_provider($provider)]);
            break;

        case 'save_provider':
            astra_require_method('POST');
            $config = astra_config();
            $id = (string)($input['id'] ?? '');
            if ($id === '' || !isset($config['providers'][$id])) {
                astra_json_error('找不到这个服务商', 404, 'provider_not_found');
            }
            $provider = $config['providers'][$id];
            $isCustom = !empty($provider['custom']);

            if ($isCustom) {
                $name = astra_str_limit(trim((string)($input['name'] ?? $provider['name'])), 60);
                if ($name === '') {
                    $name = '自定义服务';
                }
                $provider['name'] = $name;

                $short = preg_replace('/[^A-Za-z0-9]/', '', (string)($input['short'] ?? $provider['short'])) ?? '';
                $provider['short'] = $short !== '' ? strtoupper(astra_str_limit($short, 3)) : 'AI';

                if (isset($input['color'])) {
                    $color = astra_normalize_hex_color($input['color'], '');
                    if ($color === '') {
                        astra_json_error('服务商颜色必须是 #RRGGBB 格式', 422, 'invalid_color');
                    }
                    $provider['color'] = $color;
                }
                if (isset($input['type'])) {
                    $type = (string)$input['type'];
                    if (!in_array($type, ['openai', 'anthropic', 'gemini'], true)) {
                        astra_json_error('接口类型不合法', 422, 'invalid_type');
                    }
                    $provider['type'] = $type;
                }
                if (array_key_exists('requires_key', $input)) {
                    $provider['requires_key'] = (bool)$input['requires_key'];
                }
                if (isset($input['token_field'])) {
                    $provider['token_field'] = (string)$input['token_field'] === 'max_completion_tokens'
                        ? 'max_completion_tokens'
                        : 'max_tokens';
                }
            }

            if (array_key_exists('base_url', $input) || $isCustom) {
                $provider['base_url'] = astra_normalize_base_url((string)($input['base_url'] ?? $provider['base_url']));
            }
            if ($provider['base_url'] === '') {
                astra_json_error('Base URL 不能为空', 422, 'invalid_base_url');
            }
            if (array_key_exists('models', $input)) {
                $provider['models'] = astra_normalize_models($input['models']);
            }
            if (!empty($input['clear_key'])) {
                $provider['api_key'] = '';
            }
            $newKey = astra_sanitize_api_key($input['api_key'] ?? '');
            if ($newKey !== '') {
                $provider['api_key'] = $newKey;
            }

            $config['providers'][$id] = $provider;
            // Keep the default model usable if the list was refreshed and the
            // current selection is empty.
            if ($config['chat']['default_provider'] === $id && $config['chat']['default_model'] === '') {
                $config['chat']['default_model'] = (string)($provider['models'][0] ?? '');
            }
            if (!astra_save_config($config)) {
                astra_json_error('保存失败，请检查 data 目录权限', 500, 'save_failed');
            }
            astra_json(['ok' => true, 'provider' => astra_public_provider($provider)]);
            break;

        case 'delete_provider':
            astra_require_method('POST');
            $config = astra_config();
            $id = (string)($input['id'] ?? '');
            if ($id === '' || !isset($config['providers'][$id])) {
                astra_json_error('找不到这个服务商', 404, 'provider_not_found');
            }
            if (empty($config['providers'][$id]['custom'])) {
                astra_json_error('内置服务商不能删除，可以清空它的密钥', 422, 'not_custom');
            }
            unset($config['providers'][$id]);
            if ($config['chat']['default_provider'] === $id) {
                $firstId = (string)(array_key_first($config['providers']) ?? '');
                $config['chat']['default_provider'] = $firstId;
                $config['chat']['default_model'] = $firstId !== ''
                    ? (string)($config['providers'][$firstId]['models'][0] ?? '')
                    : '';
            }
            if (!astra_save_config($config)) {
                astra_json_error('保存失败，请检查 data 目录权限', 500, 'save_failed');
            }
            astra_json(['ok' => true, 'id' => $id]);
            break;

        case 'fetch_models':
            astra_require_method('POST');
            $config = astra_config();
            $id = (string)($input['id'] ?? '');
            if ($id === '' || !isset($config['providers'][$id])) {
                astra_json_error('找不到这个服务商', 404, 'provider_not_found');
            }
            $provider = $config['providers'][$id];
            $draft = is_array($input['draft'] ?? null) ? $input['draft'] : [];
            if (isset($draft['base_url']) && is_string($draft['base_url']) && trim($draft['base_url']) !== '') {
                try {
                    $provider['base_url'] = astra_normalize_base_url($draft['base_url']);
                } catch (InvalidArgumentException $e) {
                    astra_json_error($e->getMessage(), 422, 'invalid_base_url');
                }
            }
            $draftKey = astra_sanitize_api_key($draft['api_key'] ?? '');
            if ($draftKey !== '') {
                $provider['api_key'] = $draftKey;
            }
            if (!empty($provider['custom'])) {
                if (isset($draft['type']) && in_array($draft['type'], ['openai', 'anthropic', 'gemini'], true)) {
                    $provider['type'] = $draft['type'];
                }
                if (array_key_exists('requires_key', $draft)) {
                    $provider['requires_key'] = (bool)$draft['requires_key'];
                }
            }
            $result = astra_fetch_models($provider);
            if (!$result['ok']) {
                astra_json(['ok' => false, 'error' => $result['error'], 'models' => []], 422);
            }
            astra_json(['ok' => true, 'models' => $result['models']]);
            break;

        case 'chat_completion':
            astra_require_method('POST');
            $config = astra_config();
            $providerId = (string)($input['provider'] ?? '');
            $model = astra_str_limit(trim((string)($input['model'] ?? '')), 200);
            $messages = $input['messages'] ?? [];
            if ($providerId === '' || !isset($config['providers'][$providerId])) {
                astra_json_error('找不到所选的服务商，请到设置中重新选择', 422, 'provider_not_found');
            }
            $provider = $config['providers'][$providerId];
            if ($model === '') {
                astra_json_error('请选择或填写模型名称', 422, 'model_required');
            }
            if (!empty($provider['requires_key']) && ($provider['api_key'] ?? '') === '') {
                astra_json_error('请先在设置中填写 ' . $provider['name'] . ' 的 API Key', 422, 'api_key_required');
            }
            if (!is_array($messages)) {
                astra_json_error('对话内容不合法', 422, 'invalid_messages');
            }

            $temperatureRaw = $input['temperature'] ?? ($config['chat']['temperature'] ?? 0.7);
            $temperature = is_numeric($temperatureRaw) ? max(0.0, min(2.0, (float)$temperatureRaw)) : 0.7;
            $maxTokensRaw = $input['max_tokens'] ?? ($config['chat']['max_tokens'] ?? 8192);
            $maxTokens = is_numeric($maxTokensRaw) ? max(256, min(131072, (int)$maxTokensRaw)) : 8192;

            // Release the session lock before a long-running stream so that
            // other requests from the same browser are not blocked.
            session_write_close();
            astra_stream_chat($config, $providerId, $model, $messages, $temperature, $maxTokens);
            break;

        default:
            astra_json_error('未知操作', 404, 'unknown_action');
    }
} catch (InvalidArgumentException $e) {
    astra_json_error($e->getMessage(), 422, 'invalid_request');
} catch (Throwable $e) {
    error_log('[Astra Chat] ' . $e->getMessage() . ' in ' . $e->getFile() . ':' . $e->getLine());
    astra_json_error('服务器内部错误，请稍后再试', 500, 'server_error');
}
