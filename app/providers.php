<?php
declare(strict_types=1);

/**
 * Provider presets and the HTTP plumbing for talking to them.
 *
 * Three upstream protocols are supported:
 *   - openai     : OpenAI compatible /chat/completions (SSE)
 *   - anthropic  : Anthropic Messages API /messages (SSE)
 *   - gemini     : Google Gemini generateContent (SSE)
 *
 * Parsing is intentionally defensive: reasoning fields, usage chunks and
 * provider specific event names are accepted where they are known, and
 * unknown fields are ignored.
 */

function astra_default_providers(): array
{
    static $presets = null;
    if ($presets !== null) {
        return $presets;
    }

    // Model lists below are sensible starting points. They can be edited in
    // Settings, and "测试并获取模型" pulls the live list from the provider.
    $presets = [
        'deepseek' => [
            'id' => 'deepseek',
            'name' => 'DeepSeek',
            'short' => 'DS',
            'color' => '#4d6bfe',
            'type' => 'openai',
            'base_url' => 'https://api.deepseek.com/v1',
            'api_key' => '',
            'models' => ['deepseek-flash', 'deepseek-v4-pro'],
            'requires_key' => true,
            'custom' => false,
            'token_field' => 'max_tokens',
        ],
        'claude' => [
            'id' => 'claude',
            'name' => 'Claude',
            'short' => 'CL',
            'color' => '#d97757',
            'type' => 'anthropic',
            'base_url' => 'https://api.anthropic.com/v1',
            'api_key' => '',
            'models' => ['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-haiku-5-5', 'claude-fable-5-2'],
            'requires_key' => true,
            'custom' => false,
            'token_field' => 'max_tokens',
        ],
        'openai' => [
            'id' => 'openai',
            'name' => 'OpenAI',
            'short' => 'OA',
            'color' => '#10a37f',
            'type' => 'openai',
            'base_url' => 'https://api.openai.com/v1',
            'api_key' => '',
            'models' => ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6.1-terra', 'gpt-6-luna'],
            'requires_key' => true,
            'custom' => false,
            'token_field' => 'max_completion_tokens',
        ],
        'kimi' => [
            'id' => 'kimi',
            'name' => 'Kimi',
            'short' => 'KM',
            'color' => '#7c5cff',
            'type' => 'openai',
            'base_url' => 'https://api.moonshot.ai/v1',
            'api_key' => '',
            'models' => ['kimi-k3.2-flash', 'kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed', 'kimi-k3'],
            'requires_key' => true,
            'custom' => false,
            'token_field' => 'max_completion_tokens',
        ],
        'minimax' => [
            'id' => 'minimax',
            'name' => 'MiniMax',
            'short' => 'MM',
            'color' => '#ff5c7a',
            'type' => 'openai',
            'base_url' => 'https://api.minimax.io/v1',
            'api_key' => '',
            'models' => ['MiniMax-M4', 'MiniMax-M4-Highspeed', 'MiniMax-M3.1-Flash', 'MiniMax-M3'],
            'requires_key' => true,
            'custom' => false,
            'token_field' => 'max_completion_tokens',
        ],
        'ollama' => [
            'id' => 'ollama',
            'name' => 'Ollama',
            'short' => 'OL',
            'color' => '#64748b',
            'type' => 'openai',
            'base_url' => 'http://localhost:11434/v1',
            'api_key' => '',
            'models' => ['llama3.2', 'qwen2.5', 'deepseek-r1:8b', 'gemma3'],
            'requires_key' => false,
            'custom' => false,
            'token_field' => 'max_tokens',
        ],
        'lmstudio' => [
            'id' => 'lmstudio',
            'name' => 'LM Studio',
            'short' => 'LM',
            'color' => '#8b5cf6',
            'type' => 'openai',
            'base_url' => 'http://localhost:1234/v1',
            'api_key' => '',
            'models' => [],
            'requires_key' => false,
            'custom' => false,
            'token_field' => 'max_tokens',
        ],
        'gemini' => [
            'id' => 'gemini',
            'name' => 'Google Gemini',
            'short' => 'GM',
            'color' => '#4285f4',
            'type' => 'gemini',
            'base_url' => 'https://generativelanguage.googleapis.com/v1beta',
            'api_key' => '',
            'models' => ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-3.8-flash'],
            'requires_key' => true,
            'custom' => false,
            'token_field' => 'max_tokens',
        ],
    ];

    return $presets;
}

/* --------------------------------------------------------------------------
 * Endpoints
 * ----------------------------------------------------------------------- */

function astra_openai_endpoint(array $provider, string $suffix = '/chat/completions'): string
{
    $base = rtrim((string)$provider['base_url'], '/');
    $isLocal = in_array($provider['id'], ['ollama', 'lmstudio'], true);

    if (str_ends_with($base, '/chat/completions')) {
        $base = substr($base, 0, -strlen('/chat/completions'));
    }
    if ($isLocal && (parse_url($base, PHP_URL_PATH) ?? '') === '') {
        $base .= '/v1';
    }
    return $base . $suffix;
}

function astra_anthropic_endpoint(array $provider, string $suffix = '/messages'): string
{
    $base = rtrim((string)$provider['base_url'], '/');
    if (str_ends_with($base, '/messages')) {
        $base = substr($base, 0, -strlen('/messages'));
    }
    return $base . $suffix;
}

function astra_gemini_base(array $provider): string
{
    $base = rtrim((string)$provider['base_url'], '/');
    if (str_ends_with($base, '/models')) {
        $base = substr($base, 0, -strlen('/models'));
    }
    return $base;
}

function astra_gemini_chat_endpoint(array $provider, string $model): string
{
    $model = preg_replace('/^models\//', '', $model) ?? $model;
    return astra_gemini_base($provider) . '/models/' . rawurlencode($model) . ':streamGenerateContent?alt=sse';
}

/* --------------------------------------------------------------------------
 * Generic HTTP helpers
 * ----------------------------------------------------------------------- */

function astra_curl_error_message(int $errno, string $error, string $url = ''): string
{
    $host = $url !== '' ? (string)parse_url($url, PHP_URL_HOST) : '';
    return match ($errno) {
        6 => '无法解析上游服务域名' . ($host !== '' ? '（' . $host . '）' : '') . '，请检查 Base URL',
        7 => '无法连接上游服务' . ($host !== '' ? '（' . $host . '）' : '') . '，请检查 Base URL 以及 Ollama / LM Studio 是否已启动',
        28 => '连接上游服务超时，请稍后重试',
        35, 51, 53, 54, 58, 59, 60, 64, 66, 77, 80, 82, 83, 90, 91 => '上游服务 TLS/SSL 证书校验失败，请检查 Base URL 或系统证书',
        default => '无法连接上游服务' . ($error !== '' ? '：' . $error : ''),
    };
}

function astra_redact_secrets(string $text): string
{
    $text = preg_replace('/(sk-|AIza|sk-ant-|sk-proj-)[A-Za-z0-9_\-]{6,}/', '$1***', $text) ?? $text;
    return $text;
}

function astra_find_error_message(mixed $value, int $depth = 0): ?string
{
    if ($depth > 5) {
        return null;
    }
    if (is_string($value)) {
        $value = trim($value);
        return $value !== '' ? astra_redact_secrets(astra_str_limit($value, 800)) : null;
    }
    if (!is_array($value)) {
        return null;
    }
    foreach (['message', 'msg', 'detail', 'error_description', 'error', 'reason'] as $key) {
        if (!array_key_exists($key, $value)) {
            continue;
        }
        $found = astra_find_error_message($value[$key], $depth + 1);
        if ($found !== null) {
            return $found;
        }
    }
    return null;
}

function astra_extract_error_message(string $body, int $status = 0): string
{
    $json = json_decode($body, true);
    if (is_array($json)) {
        $message = astra_find_error_message($json);
        if ($message !== null) {
            return $message;
        }
    }

    $plain = strip_tags($body);
    $plain = preg_replace('/\s+/u', ' ', trim($plain)) ?? trim($plain);
    if ($plain !== '' && strlen($plain) <= 600) {
        return astra_redact_secrets($plain);
    }
    return $status > 0 ? '上游服务返回了 HTTP ' . $status . ' 错误' : '上游服务返回了无法识别的错误';
}

function astra_upstream_http_error(int $status, string $body): string
{
    $message = astra_extract_error_message($body, $status);
    $label = match ($status) {
        400 => '请求参数有误',
        401 => '认证失败，请检查 API Key',
        402 => '账户余额不足',
        403 => '没有访问权限',
        404 => '接口地址或模型不存在',
        408 => '上游请求超时',
        409 => '上游请求冲突',
        413 => '请求内容过大',
        422 => '请求参数无法处理',
        429 => '请求过于频繁或额度已用尽',
        500, 502, 503, 504 => '上游服务暂时不可用',
        default => '上游服务错误',
    };
    return $label . '（HTTP ' . $status . '）：' . $message;
}

function astra_auth_headers(array $provider, bool $stream): array
{
    $accept = $stream ? 'text/event-stream' : 'application/json';
    $headers = [
        'Content-Type: application/json',
        'Accept: ' . $accept,
        'User-Agent: AstraChat/' . ASTRA_VERSION,
    ];
    $key = (string)($provider['api_key'] ?? '');
    $type = (string)$provider['type'];

    if ($type === 'openai') {
        if ($key !== '') {
            $headers[] = 'Authorization: Bearer ' . $key;
        }
    } elseif ($type === 'anthropic') {
        if ($key !== '') {
            $headers[] = 'x-api-key: ' . $key;
        }
        $headers[] = 'anthropic-version: 2023-06-01';
    } elseif ($type === 'gemini') {
        if ($key !== '') {
            $headers[] = 'x-goog-api-key: ' . $key;
        }
    }

    return $headers;
}

/**
 * Small non-streaming JSON request used for model discovery.
 *
 * @return array{ok:bool,status:int,body:string,error:string}
 */
function astra_http_json_request(string $method, string $url, array $headers, ?array $body = null, int $timeout = 25): array
{
    $ch = curl_init($url);
    if ($ch === false) {
        return ['ok' => false, 'status' => 0, 'body' => '', 'error' => '无法初始化 HTTP 客户端'];
    }

    $headers[] = 'Expect:';
    $options = [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_USERAGENT => 'AstraChat/' . ASTRA_VERSION,
    ];
    if ($method === 'POST') {
        $options[CURLOPT_POST] = true;
        $options[CURLOPT_POSTFIELDS] = astra_json_encode($body ?? []);
    } else {
        $options[CURLOPT_HTTPGET] = true;
    }
    curl_setopt_array($ch, $options);

    $raw = curl_exec($ch);
    $errno = curl_errno($ch);
    $error = curl_error($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);

    if ($raw === false) {
        return [
            'ok' => false,
            'status' => $status,
            'body' => '',
            'error' => astra_curl_error_message($errno, $error, $url),
        ];
    }
    return [
        'ok' => $status >= 200 && $status < 300,
        'status' => $status,
        'body' => (string)$raw,
        'error' => $status >= 200 && $status < 300 ? '' : astra_upstream_http_error($status, (string)$raw),
    ];
}

function astra_filter_model_ids(array $ids, string $type, string $providerId): array
{
    $exclude = '/embed|tts|whisper|transcrib|realtime|audio|moderation|dall-e|sora|rerank|vision-encoder|image|imagen|veo|lyria|robotics|computer-use|live-|nano-banana|deep-research|antigravity|decision-|omni-|genie-|music-|speech-/i';
    $filtered = [];
    foreach ($ids as $id) {
        if (!is_string($id) || $id === '') {
            continue;
        }
        if (preg_match($exclude, $id)) {
            continue;
        }
        $filtered[] = $id;
    }
    // If filtering was too aggressive, fall back to the complete list.
    if ($filtered === [] && $ids !== []) {
        $filtered = array_values(array_filter($ids, 'is_string'));
    }
    $filtered = array_values(array_unique($filtered));
    natcasesort($filtered);
    return array_slice(array_values($filtered), 0, 300);
}

/**
 * Pull the live model list for a provider draft.
 *
 * @return array{ok:bool,models:array,error:string}
 */
function astra_fetch_models(array $provider): array
{
    $type = (string)$provider['type'];
    $key = (string)($provider['api_key'] ?? '');
    if (!empty($provider['requires_key']) && $key === '') {
        return ['ok' => false, 'models' => [], 'error' => '请先填写 API Key'];
    }

    if ($type === 'openai') {
        $url = astra_openai_endpoint($provider, '/models');
        $res = astra_http_json_request('GET', $url, astra_auth_headers($provider, false));
        if (!$res['ok']) {
            return ['ok' => false, 'models' => [], 'error' => $res['error']];
        }
        $json = json_decode($res['body'], true);
        $ids = [];
        if (is_array($json)) {
            $list = $json['data'] ?? $json['models'] ?? $json;
            if (is_array($list)) {
                foreach ($list as $item) {
                    if (is_string($item)) {
                        $ids[] = $item;
                    } elseif (is_array($item)) {
                        $candidate = $item['id'] ?? $item['name'] ?? $item['model'] ?? null;
                        if (is_string($candidate)) {
                            $ids[] = $candidate;
                        }
                    }
                }
            }
        }
        $models = astra_filter_model_ids($ids, 'openai', (string)$provider['id']);
        return $models !== []
            ? ['ok' => true, 'models' => $models, 'error' => '']
            : ['ok' => false, 'models' => [], 'error' => '上游返回了成功响应，但没有找到可用模型'];
    }

    if ($type === 'anthropic') {
        $url = astra_anthropic_endpoint($provider, '/models') . '?limit=1000';
        $res = astra_http_json_request('GET', $url, astra_auth_headers($provider, false));
        if (!$res['ok']) {
            return ['ok' => false, 'models' => [], 'error' => $res['error']];
        }
        $json = json_decode($res['body'], true);
        $ids = [];
        foreach ((array)($json['data'] ?? []) as $item) {
            if (is_array($item) && is_string($item['id'] ?? null)) {
                $ids[] = $item['id'];
            }
        }
        $models = astra_filter_model_ids($ids, 'anthropic', (string)$provider['id']);
        return $models !== []
            ? ['ok' => true, 'models' => $models, 'error' => '']
            : ['ok' => false, 'models' => [], 'error' => '上游返回了成功响应，但没有找到可用模型'];
    }

    if ($type === 'gemini') {
        $url = astra_gemini_base($provider) . '/models?pageSize=1000';
        $res = astra_http_json_request('GET', $url, astra_auth_headers($provider, false));
        if (!$res['ok']) {
            return ['ok' => false, 'models' => [], 'error' => $res['error']];
        }
        $json = json_decode($res['body'], true);
        $ids = [];
        foreach ((array)($json['models'] ?? []) as $item) {
            if (!is_array($item) || !is_string($item['name'] ?? null)) {
                continue;
            }
            $methods = $item['supportedGenerationMethods'] ?? null;
            if (is_array($methods) && !in_array('generateContent', $methods, true)) {
                continue;
            }
            $ids[] = preg_replace('/^models\//', '', $item['name']) ?? $item['name'];
        }
        $models = astra_filter_model_ids($ids, 'gemini', (string)$provider['id']);
        return $models !== []
            ? ['ok' => true, 'models' => $models, 'error' => '']
            : ['ok' => false, 'models' => [], 'error' => '上游返回了成功响应，但没有找到可用的 Gemini 对话模型'];
    }

    return ['ok' => false, 'models' => [], 'error' => '未知的服务商类型'];
}

/* --------------------------------------------------------------------------
 * Conversation and request building
 * ----------------------------------------------------------------------- */

function astra_normalize_conversation(array $messages): array
{
    $out = [];
    foreach ($messages as $message) {
        if (!is_array($message)) {
            continue;
        }
        $role = (string)($message['role'] ?? '');
        if ($role !== 'user' && $role !== 'assistant') {
            continue;
        }
        $content = astra_clean_text($message['content'] ?? '', 1000000);
        if (trim($content) === '') {
            continue;
        }
        $out[] = ['role' => $role, 'content' => $content];
    }
    if (count($out) > 400) {
        $out = array_slice($out, -400);
    }
    return $out;
}

function astra_pair_messages(array $messages): array
{
    $out = [];
    foreach ($messages as $message) {
        $last = count($out) - 1;
        if ($last >= 0 && $out[$last]['role'] === $message['role']) {
            $out[$last]['content'] .= "\n\n" . $message['content'];
            continue;
        }
        $out[] = $message;
    }
    return $out;
}

function astra_provider_sends_temperature(array $provider): bool
{
    $type = (string)$provider['type'];
    if ($type === 'gemini') {
        return true;
    }
    if ($type === 'openai') {
        if (!empty($provider['custom'])) {
            return true;
        }
        // Current OpenAI / Kimi / MiniMax reasoning models reject or ignore
        // sampling temperature, so only send it where it is broadly accepted.
        return in_array($provider['id'], ['deepseek', 'ollama', 'lmstudio'], true);
    }
    return false;
}

/**
 * Build the upstream request for a provider.
 *
 * @return array{type:string,url:string,headers:array,payload:array}
 */
function astra_build_chat_request(
    array $provider,
    string $model,
    array $messages,
    string $systemPrompt,
    float $temperature,
    int $maxTokens
): array {
    $type = (string)$provider['type'];
    $model = trim($model);
    if ($model === '') {
        throw new InvalidArgumentException('请选择或填写模型名称');
    }
    $systemPrompt = trim($systemPrompt);
    if ($systemPrompt !== '') {
        $systemPrompt = astra_str_limit($systemPrompt, 12000);
    }
    $maxTokens = max(256, min(131072, $maxTokens));
    $temperature = max(0.0, min(2.0, $temperature));

    if ($type === 'openai') {
        $upstreamMessages = [];
        if ($systemPrompt !== '') {
            $upstreamMessages[] = ['role' => 'system', 'content' => $systemPrompt];
        }
        foreach ($messages as $message) {
            $upstreamMessages[] = ['role' => $message['role'], 'content' => $message['content']];
        }
        if (count($upstreamMessages) === 0) {
            throw new InvalidArgumentException('对话内容不能为空');
        }

        $payload = [
            'model' => $model,
            'messages' => $upstreamMessages,
            'stream' => true,
        ];
        $tokenField = ($provider['token_field'] ?? 'max_tokens') === 'max_completion_tokens'
            ? 'max_completion_tokens'
            : 'max_tokens';
        $payload[$tokenField] = $maxTokens;
        if (astra_provider_sends_temperature($provider)) {
            $payload['temperature'] = $temperature;
        }

        return [
            'type' => 'openai',
            'url' => astra_openai_endpoint($provider, '/chat/completions'),
            'headers' => astra_auth_headers($provider, true),
            'payload' => $payload,
        ];
    }

    if ($type === 'anthropic') {
        $paired = astra_pair_messages($messages);
        if ($paired !== [] && $paired[0]['role'] === 'assistant') {
            array_shift($paired);
        }
        if ($paired === []) {
            throw new InvalidArgumentException('对话内容不能为空');
        }
        $payload = [
            'model' => $model,
            'max_tokens' => $maxTokens,
            'messages' => $paired,
            'stream' => true,
        ];
        if ($systemPrompt !== '') {
            $payload['system'] = $systemPrompt;
        }
        // Temperature is deliberately not sent: current Claude models use
        // adaptive thinking and reject sampling parameters when thinking is on.
        return [
            'type' => 'anthropic',
            'url' => astra_anthropic_endpoint($provider, '/messages'),
            'headers' => astra_auth_headers($provider, true),
            'payload' => $payload,
        ];
    }

    if ($type === 'gemini') {
        $paired = astra_pair_messages($messages);
        if ($paired !== [] && $paired[0]['role'] === 'assistant') {
            array_shift($paired);
        }
        if ($paired === []) {
            throw new InvalidArgumentException('对话内容不能为空');
        }
        $contents = [];
        foreach ($paired as $message) {
            $contents[] = [
                'role' => $message['role'] === 'assistant' ? 'model' : 'user',
                'parts' => [['text' => $message['content']]],
            ];
        }
        $payload = [
            'contents' => $contents,
            'generationConfig' => [
                'temperature' => $temperature,
                'maxOutputTokens' => $maxTokens,
            ],
        ];
        if ($systemPrompt !== '') {
            $payload['systemInstruction'] = [
                'parts' => [['text' => $systemPrompt]],
            ];
        }
        return [
            'type' => 'gemini',
            'url' => astra_gemini_chat_endpoint($provider, $model),
            'headers' => astra_auth_headers($provider, true),
            'payload' => $payload,
        ];
    }

    throw new InvalidArgumentException('未知的服务商类型');
}

/* --------------------------------------------------------------------------
 * Server-Sent Events output
 * ----------------------------------------------------------------------- */

function astra_sse_flush(): void
{
    if (ob_get_level() > 0) {
        @ob_flush();
    }
    flush();
}

function astra_sse_begin(): void
{
    @ini_set('zlib.output_compression', '0');
    while (ob_get_level() > 0) {
        @ob_end_clean();
    }
    if (!headers_sent()) {
        header('Content-Type: text/event-stream; charset=utf-8');
        header('Cache-Control: no-cache, no-store, no-transform, max-age=0');
        header('X-Accel-Buffering: no');
        header('Connection: keep-alive');
        header('X-Content-Type-Options: nosniff');
    }
    // Opening comment makes proxies flush the response headers immediately.
    echo ": astra-chat\n\n";
    astra_sse_flush();
}

function astra_sse_emit(array $event): void
{
    echo 'data: ' . astra_json_encode($event) . "\n\n";
    astra_sse_flush();
}

function astra_stream_fail(array &$state, string $message): void
{
    if ($state['error'] !== null) {
        return;
    }
    $state['error'] = $message;
    astra_sse_emit(['type' => 'error', 'message' => $message]);
}

/**
 * Extract text from a string, a content-part array, or nested reasoning data.
 */
function astra_extract_text(mixed $value): string
{
    if (is_string($value)) {
        return $value;
    }
    if (!is_array($value)) {
        return '';
    }
    $out = '';
    foreach ($value as $key => $item) {
        if ($key === 'text' && is_string($item)) {
            $out .= $item;
            continue;
        }
        if (is_array($item)) {
            $out .= astra_extract_text($item);
            continue;
        }
        if (is_string($item) && in_array($key, ['content', 'reasoning_content', 'reasoning', 'thinking', 'summary', 'value'], true)) {
            $out .= $item;
        }
    }
    return $out;
}

function astra_emit_content(array &$state, string $text): void
{
    if ($text === '') {
        return;
    }
    $state['saw_text'] = true;
    astra_sse_emit(['type' => 'delta', 'content' => $text]);
}

function astra_emit_reasoning(array &$state, string $text): void
{
    if ($text === '') {
        return;
    }
    astra_sse_emit(['type' => 'reasoning', 'content' => $text]);
}

/* --------------------------------------------------------------------------
 * Upstream event handlers
 * ----------------------------------------------------------------------- */

function astra_handle_openai_event(array $json, array &$state): void
{
    if (isset($json['error'])) {
        astra_stream_fail($state, astra_extract_error_message(astra_json_encode($json), 0));
        return;
    }

    $choice = $json['choices'][0] ?? null;
    if (!is_array($choice)) {
        return;
    }
    $delta = $choice['delta'] ?? $choice['message'] ?? null;
    if (!is_array($delta)) {
        return;
    }

    $reasoning = '';
    foreach (['reasoning_content', 'reasoning', 'thinking'] as $field) {
        if (isset($delta[$field])) {
            $reasoning .= astra_extract_text($delta[$field]);
        }
    }
    astra_emit_reasoning($state, $reasoning);

    $content = '';
    if (isset($delta['content'])) {
        $content = astra_extract_text($delta['content']);
    }
    astra_emit_content($state, $content);

    if (isset($choice['finish_reason']) && is_string($choice['finish_reason'])) {
        $state['finish_reason'] = $choice['finish_reason'];
    }
    if (($json['object'] ?? '') === 'chat.completion') {
        $state['done'] = true;
    }
}

function astra_handle_anthropic_event(array $json, array &$state): void
{
    $eventType = (string)($json['type'] ?? '');

    if ($eventType === 'error') {
        astra_stream_fail($state, astra_extract_error_message(astra_json_encode($json), 0));
        return;
    }

    // A complete (non-streaming) Messages API response.
    if ($eventType === 'message' && isset($json['content']) && is_array($json['content'])) {
        foreach ($json['content'] as $block) {
            if (!is_array($block)) {
                continue;
            }
            if (($block['type'] ?? '') === 'text') {
                astra_emit_content($state, (string)($block['text'] ?? ''));
            } elseif (($block['type'] ?? '') === 'thinking') {
                astra_emit_reasoning($state, (string)($block['thinking'] ?? ''));
            }
        }
        $state['done'] = true;
        return;
    }

    if ($eventType === 'content_block_start') {
        $block = $json['content_block'] ?? null;
        if (is_array($block)) {
            if (($block['type'] ?? '') === 'text') {
                astra_emit_content($state, (string)($block['text'] ?? ''));
            } elseif (($block['type'] ?? '') === 'thinking') {
                astra_emit_reasoning($state, (string)($block['thinking'] ?? ''));
            }
        }
        return;
    }

    if ($eventType === 'content_block_delta') {
        $delta = $json['delta'] ?? null;
        if (!is_array($delta)) {
            return;
        }
        $deltaType = (string)($delta['type'] ?? '');
        if ($deltaType === 'text_delta') {
            astra_emit_content($state, (string)($delta['text'] ?? ''));
        } elseif ($deltaType === 'thinking_delta') {
            astra_emit_reasoning($state, (string)($delta['thinking'] ?? ''));
        }
        return;
    }

    if ($eventType === 'message_delta') {
        $stop = $json['delta']['stop_reason'] ?? null;
        if (is_string($stop) && $stop !== '') {
            $state['finish_reason'] = $stop;
        }
        return;
    }

    if ($eventType === 'message_stop') {
        $state['done'] = true;
    }
}

function astra_handle_gemini_event(array $json, array &$state): void
{
    if (isset($json['error'])) {
        astra_stream_fail($state, astra_extract_error_message(astra_json_encode($json), 0));
        return;
    }

    $blockReason = $json['promptFeedback']['blockReason'] ?? null;
    if (is_string($blockReason) && $blockReason !== '') {
        astra_stream_fail($state, 'Gemini 安全策略拦截了这次请求（' . $blockReason . '）');
        return;
    }

    foreach ((array)($json['candidates'] ?? []) as $candidate) {
        if (!is_array($candidate)) {
            continue;
        }
        $parts = $candidate['content']['parts'] ?? null;
        if (!is_array($parts)) {
            continue;
        }
        foreach ($parts as $part) {
            if (!is_array($part)) {
                continue;
            }
            $text = $part['text'] ?? null;
            if (!is_string($text) || $text === '') {
                continue;
            }
            if (!empty($part['thought'])) {
                astra_emit_reasoning($state, $text);
            } else {
                astra_emit_content($state, $text);
            }
        }
        $finish = $candidate['finishReason'] ?? null;
        if (is_string($finish) && $finish !== '' && $finish !== 'STOP') {
            $state['finish_reason'] = $finish;
        }
    }
}

/* --------------------------------------------------------------------------
 * Streaming HTTP request
 * ----------------------------------------------------------------------- */

/**
 * Stream an upstream request and translate it into Astra SSE events.
 *
 * @return array{ok:bool,status:int,error:string}
 */
function astra_curl_stream(string $url, array $headers, array $payload, string $type, array &$state): array
{
    $ch = curl_init($url);
    if ($ch === false) {
        return ['ok' => false, 'status' => 0, 'error' => '无法初始化 HTTP 客户端'];
    }

    $headers[] = 'Expect:';
    $errorBody = '';
    $buffer = '';
    $clientAborted = false;
    $httpStatus = 0;

    $readHeader = static function ($ch, string $headerLine) use (&$httpStatus, &$errorBody): int {
        $length = strlen($headerLine);
        if (preg_match('#^HTTP/\S+\s+(\d{3})#i', $headerLine, $m)) {
            $httpStatus = (int)$m[1];
            $errorBody = '';
        }
        return $length;
    };

    $handleLine = static function (string $line) use (&$state, $type): bool {
        $line = rtrim($line, "\r");
        if (str_starts_with($line, "\xEF\xBB\xBF")) {
            $line = substr($line, 3);
        }
        if (!str_starts_with($line, 'data:')) {
            return true;
        }

        $payload = ltrim(substr($line, 5));
        if (!$state['saw_data']) {
            $state['saw_data'] = true;
            $state['raw'] = '';
        }
        if ($payload === '') {
            return true;
        }
        if (trim($payload) === '[DONE]') {
            $state['done'] = true;
            return true;
        }
        $json = json_decode($payload, true);
        if (!is_array($json)) {
            return true;
        }

        if ($type === 'openai') {
            astra_handle_openai_event($json, $state);
        } elseif ($type === 'anthropic') {
            astra_handle_anthropic_event($json, $state);
        } elseif ($type === 'gemini') {
            astra_handle_gemini_event($json, $state);
        }
        return $state['error'] === null;
    };

    $write = static function ($ch, string $chunk) use (&$state, &$errorBody, &$buffer, &$clientAborted, &$httpStatus, $handleLine): int {
        $status = $httpStatus;
        if ($status < 200 || $status >= 300) {
            if (strlen($errorBody) < 131072) {
                $errorBody .= $chunk;
            }
            return strlen($chunk);
        }
        if (connection_aborted()) {
            $clientAborted = true;
            return 0;
        }

        if (!$state['saw_data'] && strlen($state['raw']) < 131072) {
            $state['raw'] .= $chunk;
        }
        $buffer .= $chunk;

        while (($pos = strpos($buffer, "\n")) !== false) {
            $line = substr($buffer, 0, $pos);
            $buffer = substr($buffer, $pos + 1);
            if (!$handleLine($line)) {
                return 0;
            }
        }
        return strlen($chunk);
    };

    $options = [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => astra_json_encode($payload),
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_HEADERFUNCTION => $readHeader,
        CURLOPT_WRITEFUNCTION => $write,
        CURLOPT_CONNECTTIMEOUT => 20,
        CURLOPT_TIMEOUT => 600,
        CURLOPT_LOW_SPEED_LIMIT => 1,
        CURLOPT_LOW_SPEED_TIME => 120,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_USERAGENT => 'AstraChat/' . ASTRA_VERSION,
    ];
    curl_setopt_array($ch, $options);

    $result = curl_exec($ch);
    $errno = curl_errno($ch);
    $curlError = curl_error($ch);
    $status = $httpStatus ?: (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);

    // Flush a final line that had no trailing newline.
    if ($buffer !== '' && ($status >= 200 && $status < 300)) {
        $handleLine($buffer);
    }

    if ($clientAborted) {
        return ['ok' => false, 'status' => $status, 'error' => '客户端已断开'];
    }

    if ($status < 200 || $status >= 300) {
        return [
            'ok' => false,
            'status' => $status,
            'error' => $status > 0 ? astra_upstream_http_error($status, $errorBody) : astra_curl_error_message($errno, $curlError, $url),
        ];
    }

    if ($state['error'] !== null) {
        return ['ok' => false, 'status' => $status, 'error' => $state['error']];
    }

    // Some gateways ignore stream=true and return one JSON document.
    if (!$state['saw_data'] && trim($state['raw']) !== '') {
        $json = json_decode(trim($state['raw']), true);
        if (is_array($json)) {
            if ($type === 'openai') {
                astra_handle_openai_event($json, $state);
                if (isset($json['choices'])) {
                    $state['done'] = true;
                }
            } elseif ($type === 'anthropic') {
                astra_handle_anthropic_event($json, $state);
            } elseif ($type === 'gemini') {
                astra_handle_gemini_event($json, $state);
                if (isset($json['candidates'])) {
                    $state['done'] = true;
                }
            }
        } elseif ($state['error'] === null) {
            astra_stream_fail($state, '上游返回了无法解析的响应：' . astra_extract_error_message(trim($state['raw']), $status));
        }
    }

    if ($result === false && $state['error'] === null) {
        return ['ok' => false, 'status' => $status, 'error' => astra_curl_error_message($errno, $curlError, $url)];
    }

    return ['ok' => $state['error'] === null, 'status' => $status, 'error' => (string)($state['error'] ?? '')];
}

/**
 * Stream a chat completion to the browser as Astra SSE events.
 */
function astra_stream_chat(
    array $config,
    string $providerId,
    string $model,
    array $rawMessages,
    float $temperature,
    int $maxTokens
): never {
    @set_time_limit(0);
    ignore_user_abort(true);
    astra_sse_begin();

    $provider = $config['providers'][$providerId] ?? null;
    if (!is_array($provider)) {
        astra_sse_emit(['type' => 'error', 'message' => '找不到所选的服务商，请到设置中重新选择']);
        exit;
    }
    if (!empty($provider['requires_key']) && ($provider['api_key'] ?? '') === '') {
        astra_sse_emit(['type' => 'error', 'message' => '请先在设置中填写 ' . $provider['name'] . ' 的 API Key']);
        exit;
    }

    $messages = astra_normalize_conversation($rawMessages);
    if ($messages === []) {
        astra_sse_emit(['type' => 'error', 'message' => '对话内容不能为空']);
        exit;
    }

    try {
        $request = astra_build_chat_request(
            $provider,
            $model,
            $messages,
            (string)($config['chat']['system_prompt'] ?? ''),
            $temperature,
            $maxTokens
        );
    } catch (Throwable $e) {
        astra_sse_emit(['type' => 'error', 'message' => $e->getMessage()]);
        exit;
    }

    $state = [
        'done' => false,
        'error' => null,
        'saw_data' => false,
        'saw_text' => false,
        'finish_reason' => null,
        'raw' => '',
    ];

    $result = astra_curl_stream($request['url'], $request['headers'], $request['payload'], $request['type'], $state);

    if ($state['error'] !== null) {
        exit;
    }
    if (!$result['ok']) {
        astra_sse_emit(['type' => 'error', 'message' => $result['error']]);
        exit;
    }

    astra_sse_emit([
        'type' => 'done',
        'finish_reason' => $state['finish_reason'],
    ]);
    exit;
}
