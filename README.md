# WSA Message Monitor

使用 Baileys 库实现的 WhatsApp 消息监控工具，支持关键词过滤、消息持久化和批量 Webhook 推送。

## 功能

- 🔐 WhatsApp Web 扫码登录
- 🔍 关键词消息过滤
- 👥 支持群聊和私聊监控
- 💾 消息持久化（SQLite/JSON）
- 📤 批量 Webhook 推送（可配置批次大小和间隔）
- 📝 JSON/控制台输出格式

## 安装

```bash
cd /Users/chihangleung/code/wsa_msg_monitor
npm install
```

## 配置

编辑 `config.json`:

```json
{
  "keywords": ["urgent", "important", "通知"],
  "targetChats": {
    "groups": [],
    "contacts": []
  },
  "persistence": {
    "enabled": true,
    "storageType": "sqlite",    // "sqlite" 或 "json"
    "sqlitePath": "./messages.db",
    "jsonPath": "./messages.json",
    "retentionDays": 30
  },
  "webhook": {
    "enabled": false,
    "url": null,
    "batchSize": 10,           // 每批发送数量
    "flushIntervalMs": 60000,  // 强制发送间隔（毫秒）
    "maxRetries": 3,
    "retryDelayMs": 5000
  }
}
```

## 使用

### 启动监控
```bash
npm start
# 或
node index.js
```

首次运行会显示二维码，扫码登录。

### 列出群聊
```bash
node index.js list
```

### 查询历史消息
```bash
# 查询所有
node index.js query

# 按聊天筛选
node index.js query --chat "1234567890@g.us"

# 按关键词筛选
node index.js query --keyword "urgent"

# 限制数量
node index.js query --limit 50
```

### 查看 Webhook 状态
```bash
node index.js stats
```

### 退出登录
```bash
node index.js logout
```

## 命令

| 命令 | 说明 |
|------|------|
| `monitor` | 启动消息监控（默认） |
| `list` | 列出已加入的群聊 |
| `query` | 查询历史消息 |
| `stats` | 查看 webhook 队列状态 |
| `validate` | 验证配置文件 |
| `init` | 生成默认配置文件 |
| `logout` | 清除登录状态 |

### 生成配置文件
```bash
node index.js init
```

### 验证配置
```bash
node index.js validate
```

## Webhook 格式

批量推送的 JSON 格式：
```json
{
  "timestamp": "2024-03-15T11:30:00.000Z",
  "count": 5,
  "messages": [
    {
      "id": "msg_id",
      "chatId": "123@g.us",
      "isGroup": true,
      "sender": "456@s.whatsapp.net",
      "text": "消息内容",
      "timestamp": 1710502200,
      "keywords": ["urgent"]
    }
  ]
}
```

## 输出示例

```
🔔 [2024/3/15 11:30:00] 群聊 关键词匹配: urgent, important
   发送者: 1234567890@s.whatsapp.net
   内容: 这是一个紧急且重要的通知...
📤 Webhook 批量发送成功: 10 条消息
```
