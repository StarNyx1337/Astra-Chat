# Astra Chat

一个用 PHP 写的 AI 聊天站。单目录部署，不需要 Composer、数据库或构建步骤；在设置页填写 API Key / Base URL 即可使用，也可以连接 Ollama、LM Studio 等本地服务。

![Astra Chat](public/assets/answer-icon.png)

## 特点

- 预制 8 个服务商：**DeepSeek、Claude、OpenAI、Kimi、MiniMax、Ollama、LM Studio、Google Gemini**，另有“自定义服务”可接任意 OpenAI / Anthropic / Gemini 兼容接口。
- 每个服务商的 **API Key、Base URL、模型列表** 都可以在设置页自定义；“测试并获取模型”会从上游拉取实时模型列表。
- **流式输出**（SSE），支持展示 **深度思考**（DeepSeek / Kimi / MiniMax / Claude / Gemini 的 reasoning 字段）。
- 完整 Markdown：代码高亮与一键复制、表格、引用、列表、待办；回答头像使用指定图标。
- **明亮 / 暗色 / 跟随系统** 三种模式，主题色可改（默认取自参考图的星云紫 `#7b86ee`，预设 7 色 + 自定义取色器）。
- 多对话管理：新建、打开、重命名、删除、清空，本地保存（`data/chats.json`）。
- 可选 **访问密码**，保护站点和你的 API Key；API Key 只保存在服务器，不会回传到浏览器。

## 界面主题

- 参考图 `public/assets/theme-reference.jpg` 的主色系被提取为默认主题：明亮模式是薰衣草底色 `#eef0fb` 配星云紫强调色，暗色模式是深靛蓝夜空。
- 回答头像 `public/assets/answer-icon.png` 用于欢迎页、AI 消息头像和侧栏品牌图标。
- 主题在 **设置 → 外观** 中修改，立即生效并保存在服务器（`data/config.json`）。

## 目录结构

```
astra-chat/
├─ public/                  # Web 根目录（唯一需要暴露的目录）
│  ├─ index.php             # 页面（含登录页）
│  ├─ api.php               # JSON API / SSE 流式接口
│  └─ assets/               # app.css、app.js、头像与参考图
├─ app/
│  ├─ bootstrap.php         # 配置、会话、CSRF、工具函数
│  ├─ providers.php         # 服务商预设、三种协议适配、流式解析
│  └─ store.php             # 对话 JSON 存储（带文件锁）
├─ data/                    # 运行时数据：config.json、chats.json（首次访问自动创建）
└─ tests/                   # 本地模拟上游与接口测试
```

## 运行

需要 PHP 8.1+，并启用 `curl` 扩展。

```bash
# 开发 / 本地试用
php -S 0.0.0.0:8798 -t public

# 然后打开 http://127.0.0.1:8798/
```

生产环境把 Web 根目录指向 `public/`（Nginx / Apache），不要在浏览器直接访问 `data/`：

```nginx
server {
    listen 80;
    server_name chat.example.com;
    root /path/to/astra-chat/public;
    index index.php;

    location / {
        try_files $uri $uri/ /index.php?$query_string;
    }
    location ~ \.php$ {
        fastcgi_pass unix:/run/php/php8.3-fpm.sock;
        include fastcgi_params;
        fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;
        fastcgi_buffering off;   # 让流式输出即时到达浏览器
    }
    location ~ /\.(?!well-known) { deny all; }
}
```

- `data/` 目录需要 PHP 进程可写（建议 `chmod 700 data`，文件权限 600）。
- 

## 配置

所有配置都在页面里完成：左下角 **设置**。

### 模型服务

内置服务商可修改 **Base URL、API Key、模型列表**；名称、协议类型由预设固定。
“添加自定义服务”可创建任意 OpenAI 兼容 / Anthropic Messages / Gemini 接口：

| 接口类型 | 请求地址 |
| --- | --- |
| OpenAI 兼容 | `{base_url}/chat/completions`（模型列表 `{base_url}/models`） |
| Anthropic Messages | `{base_url}/messages`（模型列表 `{base_url}/models`） |
| Google Gemini | `{base_url}/models/{model}:streamGenerateContent?alt=sse` |

- 本地服务（Ollama `http://localhost:11434/v1`、LM Studio `http://localhost:1234/v1`）不需要 API Key。远程部署时 `localhost` 是服务器自身，请改成实际地址。
- 模型列表每行一个名；点“测试并获取模型”后记得再点“保存服务”。
- 修改默认服务商/模型在 **设置 → 对话** 中完成。

### 预设服务商默认地址

| 服务商 | Base URL | 默认模型示例 |
| --- | --- | --- |
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-flash` |
| Claude | `https://api.anthropic.com/v1` | `claude-sonnet-5-6` |
| OpenAI | `https://api.openai.com/v1` | `gpt-6.2-sol` |
| Kimi | `https://api.moonshot.ai/v1` | `kimi-k3.2-flash` |
| MiniMax | `https://api.minimax.io/v1` | `MiniMax-M4` |
| Ollama | `http://localhost:11434/v1` | 本地已安装模型 |
| LM Studio | `http://localhost:1234/v1` | 本地已加载模型 |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta` | `gemini-4-neon` |

模型名称会随服务商更新，可在设置中直接修改或拉取最新列表。

### 外观

按屏幕宽度自适应；手机端侧栏变为抽屉，设置页变为全屏分区标签页。

### 访问密码

**设置 → 访问** 可设置 / 修改 / 关闭访问密码（至少 6 个字符）。密码以 `password_hash` 形式保存。开启后，未登录的访客只会看到登录页，API 返回 401。

## 接口

所有接口在 `public/api.php`：

- `GET  ?action=bootstrap` 配置（不含密钥）、主题、模型列表
- `GET  ?action=chats` / `?action=chat&id=` 对话列表 / 单个对话
- `POST ?action=chat_save|chat_delete|chat_rename|chat_clear` 对话管理
- `POST ?action=save_theme|save_chat_settings` 主题与对话设置
- `POST ?action=save_provider|create_provider|delete_provider|fetch_models` 服务商管理
- `POST ?action=chat_completion` 流式对话（SSE：`reasoning` / `delta` / `done` / `error`）
- `POST ?action=set_password|verify_password|logout` 访问密码

除登录相关动作外，POST 请求需带 `X-CSRF-Token` 头。

## 测试

仓库自带模拟上游（`tests/mock_upstream.php`）和端到端测试：

```bash
php -S 127.0.0.1:8798 -t public &
php -S 127.0.0.1:8799 -t tests tests/mock_upstream.php &
python3 tests/api_test.py      # 会使用并清空 data/ 下的配置，请先备份
```

## 已知限制

- 对话与配置为单用户共享（适合个人或团队内部小站）；多人独立账号需要自行扩展。
- 附件 / 图片输入尚未实现；模型能力和上游字段以各服务商文档为准。
- OpenAI / Kimi / MiniMax 等推理模型会忽略或固定 temperature，请求里不会发送温度参数。
