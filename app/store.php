<?php
declare(strict_types=1);

/**
 * Tiny JSON file store for conversations.
 *
 * Conversations are keyed by id inside one JSON document. Writes take an
 * exclusive lock and replace the file atomically, which is plenty for a
 * personal chat site and keeps deployment dependency free.
 */

function astra_now_ms(): int
{
    return (int)floor(microtime(true) * 1000);
}

function astra_chat_id_valid(string $id): bool
{
    return (bool)preg_match('/^[a-zA-Z0-9_-]{8,64}$/', $id);
}

function astra_chats_read_file(): array
{
    if (!is_file(ASTRA_CHATS_FILE)) {
        return [];
    }
    $raw = @file_get_contents(ASTRA_CHATS_FILE);
    if (!is_string($raw) || trim($raw) === '') {
        return [];
    }
    $json = json_decode($raw, true);
    if (!is_array($json) || !isset($json['chats']) || !is_array($json['chats'])) {
        error_log('[Astra Chat] chats.json is unreadable; treating it as empty.');
        return [];
    }
    $chats = [];
    foreach ($json['chats'] as $id => $chat) {
        if (is_string($id) && astra_chat_id_valid($id) && is_array($chat)) {
            $chats[$id] = $chat;
        }
    }
    return $chats;
}

/**
 * Mutate the chat collection under an exclusive lock.
 *
 * The callback receives the chats array by reference and returns
 * ['changed' => bool, 'value' => mixed].
 */
function astra_chats_mutate(callable $callback): mixed
{
    if (!is_dir(ASTRA_DATA) && !@mkdir(ASTRA_DATA, 0700, true)) {
        throw new RuntimeException('数据目录不可写，请检查 data 目录权限');
    }
    $lockPath = ASTRA_DATA . '/chats.lock';
    $lock = @fopen($lockPath, 'c');
    if ($lock === false) {
        throw new RuntimeException('无法锁定数据文件，请检查 data 目录权限');
    }
    if (!flock($lock, LOCK_EX)) {
        fclose($lock);
        throw new RuntimeException('无法锁定数据文件');
    }

    try {
        $chats = astra_chats_read_file();
        $result = $callback($chats);
        if (!is_array($result)) {
            $result = ['changed' => false, 'value' => null];
        }
        if (!empty($result['changed'])) {
            $ok = astra_write_json_file(ASTRA_CHATS_FILE, ['version' => 1, 'chats' => $chats]);
            if (!$ok) {
                throw new RuntimeException('保存对话失败，请检查 data 目录权限');
            }
            @chmod($lockPath, 0600);
        }
        return $result['value'] ?? null;
    } finally {
        flock($lock, LOCK_UN);
        fclose($lock);
    }
}

function astra_chat_list(): array
{
    $chats = astra_chats_read_file();
    $list = [];
    foreach ($chats as $id => $chat) {
        if (!is_array($chat)) {
            continue;
        }
        $messages = is_array($chat['messages'] ?? null) ? $chat['messages'] : [];
        $preview = '';
        for ($i = count($messages) - 1; $i >= 0; $i--) {
            $content = (string)($messages[$i]['content'] ?? '');
            if (trim($content) !== '') {
                $preview = astra_str_limit(preg_replace('/\s+/u', ' ', trim($content)) ?? trim($content), 90);
                break;
            }
        }
        $list[] = [
            'id' => $id,
            'title' => (string)($chat['title'] ?? '新对话'),
            'provider' => (string)($chat['provider'] ?? ''),
            'model' => (string)($chat['model'] ?? ''),
            'created_at' => (int)($chat['created_at'] ?? 0),
            'updated_at' => (int)($chat['updated_at'] ?? 0),
            'message_count' => count($messages),
            'preview' => $preview,
        ];
    }
    usort($list, static fn(array $a, array $b): int => $b['updated_at'] <=> $a['updated_at']);
    return $list;
}

function astra_chat_get(string $id): ?array
{
    if (!astra_chat_id_valid($id)) {
        return null;
    }
    $chats = astra_chats_read_file();
    $chat = $chats[$id] ?? null;
    return is_array($chat) ? astra_chat_shape($id, $chat) : null;
}

/**
 * Normalise a chat read from disk before sending it to the browser.
 */
function astra_chat_shape(string $id, array $chat): array
{
    $messages = [];
    foreach ((array)($chat['messages'] ?? []) as $message) {
        if (!is_array($message)) {
            continue;
        }
        $role = (string)($message['role'] ?? '');
        if ($role !== 'user' && $role !== 'assistant') {
            continue;
        }
        $item = [
            'role' => $role,
            'content' => (string)($message['content'] ?? ''),
            'ts' => (int)($message['ts'] ?? 0),
        ];
        if ($role === 'assistant') {
            $item['reasoning'] = (string)($message['reasoning'] ?? '');
            $item['error'] = (string)($message['error'] ?? '');
            $item['stopped'] = !empty($message['stopped']);
            $item['provider'] = (string)($message['provider'] ?? ($chat['provider'] ?? ''));
            $item['model'] = (string)($message['model'] ?? ($chat['model'] ?? ''));
        }
        $messages[] = $item;
    }
    return [
        'id' => $id,
        'title' => (string)($chat['title'] ?? '新对话'),
        'provider' => (string)($chat['provider'] ?? ''),
        'model' => (string)($chat['model'] ?? ''),
        'created_at' => (int)($chat['created_at'] ?? 0),
        'updated_at' => (int)($chat['updated_at'] ?? 0),
        'messages' => $messages,
    ];
}

/**
 * Validate and persist a conversation sent by the client.
 */
function astra_chat_save(array $input): array
{
    $now = astra_now_ms();
    $id = (string)($input['id'] ?? '');
    if ($id === '') {
        $id = 'chat-' . bin2hex(random_bytes(9));
    }
    if (!astra_chat_id_valid($id)) {
        throw new InvalidArgumentException('对话 ID 不合法');
    }

    $rawMessages = $input['messages'] ?? null;
    if (!is_array($rawMessages)) {
        throw new InvalidArgumentException('消息列表不合法');
    }
    if (count($rawMessages) > 1000) {
        $rawMessages = array_slice($rawMessages, -1000);
    }

    $provider = astra_str_limit(trim((string)($input['provider'] ?? '')), 200);
    $model = astra_str_limit(trim((string)($input['model'] ?? '')), 200);
    $messages = [];
    $firstUserText = '';

    foreach ($rawMessages as $message) {
        if (!is_array($message)) {
            continue;
        }
        $role = (string)($message['role'] ?? '');
        if ($role !== 'user' && $role !== 'assistant') {
            continue;
        }
        $content = astra_clean_text($message['content'] ?? '', 2000000);
        if ($role === 'user') {
            if (trim($content) === '') {
                continue;
            }
            if ($firstUserText === '') {
                $firstUserText = $content;
            }
            $messages[] = [
                'role' => 'user',
                'content' => $content,
                'ts' => (int)($message['ts'] ?? $now),
            ];
            continue;
        }

        $reasoning = astra_clean_text($message['reasoning'] ?? '', 2000000);
        $error = astra_clean_text($message['error'] ?? '', 3000);
        if (trim($content) === '' && trim($reasoning) === '' && trim($error) === '') {
            // Empty streaming placeholders are not worth storing.
            continue;
        }
        $messages[] = [
            'role' => 'assistant',
            'content' => $content,
            'reasoning' => $reasoning,
            'error' => $error,
            'stopped' => !empty($message['stopped']),
            'provider' => astra_str_limit(trim((string)($message['provider'] ?? $provider)), 200),
            'model' => astra_str_limit(trim((string)($message['model'] ?? $model)), 200),
            'ts' => (int)($message['ts'] ?? $now),
        ];
    }

    $title = astra_str_limit(trim((string)($input['title'] ?? '')), 80);
    if ($title === '') {
        $title = $firstUserText !== '' ? astra_title_from_text($firstUserText) : '新对话';
    }

    $saved = astra_chats_mutate(static function (array &$chats) use ($id, $title, $provider, $model, $messages, $now): array {
        $existing = isset($chats[$id]) && is_array($chats[$id]) ? $chats[$id] : null;
        $chat = [
            'id' => $id,
            'title' => $title,
            'provider' => $provider,
            'model' => $model,
            'created_at' => (int)($existing['created_at'] ?? $now),
            'updated_at' => $now,
            'messages' => $messages,
        ];
        $chats[$id] = $chat;
        return ['changed' => true, 'value' => astra_chat_shape($id, $chat)];
    });

    return is_array($saved) ? $saved : [];
}

function astra_chat_delete(string $id): bool
{
    if (!astra_chat_id_valid($id)) {
        return false;
    }
    return (bool)astra_chats_mutate(static function (array &$chats) use ($id): array {
        if (!isset($chats[$id])) {
            return ['changed' => false, 'value' => false];
        }
        unset($chats[$id]);
        return ['changed' => true, 'value' => true];
    });
}

function astra_chat_rename(string $id, string $title): ?array
{
    if (!astra_chat_id_valid($id)) {
        return null;
    }
    $title = astra_str_limit(trim($title), 80);
    if ($title === '') {
        throw new InvalidArgumentException('标题不能为空');
    }
    $saved = astra_chats_mutate(static function (array &$chats) use ($id, $title): array {
        if (!isset($chats[$id]) || !is_array($chats[$id])) {
            return ['changed' => false, 'value' => null];
        }
        $chats[$id]['title'] = $title;
        $chats[$id]['updated_at'] = astra_now_ms();
        return ['changed' => true, 'value' => astra_chat_shape($id, $chats[$id])];
    });
    return is_array($saved) ? $saved : null;
}

function astra_chat_clear(): int
{
    return (int)astra_chats_mutate(static function (array &$chats): array {
        $count = count($chats);
        $chats = [];
        return ['changed' => $count > 0, 'value' => $count];
    });
}
