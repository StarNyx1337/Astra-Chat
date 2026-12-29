<?php
declare(strict_types=1);
// Local mock of the three upstream protocols used only for testing Astra Chat.
header('Access-Control-Allow-Origin: *');
$path = (string)parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$body = json_decode((string)file_get_contents('php://input'), true) ?: [];
$state = sys_get_temp_dir() . '/astra-mock-state.json';
if (file_exists($state)) @unlink($state);
file_put_contents($state, json_encode([
    'method' => $method,
    'path' => $_SERVER['REQUEST_URI'] ?? '',
    'headers' => array_change_key_case(getallheaders(), CASE_LOWER),
    'body' => $body,
], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE));
$marker = (string)($body['messages'][1]['content'] ?? $body['messages'][0]['content'] ?? json_encode($body['contents'] ?? []));
if (is_array($body['messages'][0]['content'] ?? null)) $marker = json_encode($body['messages'][0]['content']);

if (str_contains($marker, 'FAIL401')) {
    http_response_code(401);
    header('Content-Type: application/json');
    echo json_encode(['error' => ['message' => 'Invalid API key sk-secret123456 from upstream']]);
    exit;
}
if (str_contains($marker, 'FAILAND')) { http_response_code(400); echo '{"error":{"message":"bad request"}}'; exit; }

/* Models lists */
if ($method === 'GET' && preg_match('#/models$#', $path)) {
    header('Content-Type: application/json');
    if (!empty($_SERVER['HTTP_X_GOOG_API_KEY'])) {
        echo json_encode(['models' => [
            ['name' => 'models/gemini-4-neon', 'supportedGenerationMethods' => ['generateContent']],
            ['name' => 'models/gemini-4-carbon', 'supportedGenerationMethods' => ['generateContent']],
            ['name' => 'models/gemini-embedding-2', 'supportedGenerationMethods' => ['embedContent']],
        ]]);
    } elseif (!empty($_SERVER['HTTP_X_API_KEY'])) {
        echo json_encode(['data' => [['id' => 'claude-sonnet-5-6'], ['id' => 'claude-opus-5-6'], ['id' => 'claude-haiku-5-5']]]);
    } else {
        echo json_encode(['data' => [['id' => 'deepseek-flash'], ['id' => 'deepseek-v4-pro'], ['id' => 'mock-model-b']]]);
    }
    exit;
}

header('Content-Type: text/event-stream');
header('Cache-Control: no-cache');
$pieces = ['Hello ', 'from the ', "**mock**\n\n```php\n\$x = 1 + 2;\n```"];
$send = function (string $json): void { echo $json . "\n\n"; @ob_flush(); flush(); };

if (str_contains($path, 'streamGenerateContent')) {
    foreach ($pieces as $i => $piece) {
        $part = ['text' => $piece];
        if ($i === 0) $part = ['text' => 'thinking...', 'thought' => true];
        echo 'data: ' . json_encode(['candidates' => [['content' => ['parts' => [$part]]]]]) . "\n\n";
        @ob_flush(); flush();
    }
    exit;
}
if (str_contains($path, '/messages')) {
    $text = implode('', $pieces);
    echo 'data: ' . json_encode(['type' => 'message_start']) . "\n\n";
    echo 'data: ' . json_encode(['type' => 'content_block_start', 'content_block' => ['type' => 'thinking']]) . "\n\n";
    echo 'data: ' . json_encode(['type' => 'content_block_delta', 'delta' => ['type' => 'thinking_delta', 'thinking' => 'hmm']]) . "\n\n";
    echo 'data: ' . json_encode(['type' => 'content_block_start', 'content_block' => ['type' => 'text', 'text' => '']]) . "\n\n";
    foreach ([mb_substr($text, 0, 10), mb_substr($text, 10)] as $part) {
        echo 'data: ' . json_encode(['type' => 'content_block_delta', 'delta' => ['type' => 'text_delta', 'text' => $part]]) . "\n\n";
    }
    echo 'data: ' . json_encode(['type' => 'message_delta', 'delta' => ['stop_reason' => 'end_turn']]) . "\n\n";
    echo 'data: ' . json_encode(['type' => 'message_stop']) . "\n\n";
    exit;
}
/* OpenAI-style */
foreach ([['reasoning_content' => 'Let me think'], ['content' => 'Hello '], ['content' => 'from '], ['content' => 'the mock!']] as $delta) {
    echo 'data: ' . json_encode(['object' => 'chat.completion.chunk', 'choices' => [['index' => 0, 'delta' => $delta, 'finish_reason' => null]]]) . "\n\n";
    @ob_flush(); flush();
    usleep(80000);
}
echo 'data: ' . json_encode(['object' => 'chat.completion.chunk', 'choices' => [['index' => 0, 'delta' => [], 'finish_reason' => 'stop']]]) . "\n\n";
echo "data: [DONE]\n\n";
