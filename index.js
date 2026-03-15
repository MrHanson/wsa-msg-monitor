import { makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } from '@whiskeysockets/baileys';
import qrcode from 'qrcode-terminal';
import pino from 'pino';
import fs from 'fs';
import path from 'path';
import { MessageStorage } from './lib/storage.js';
import { WebhookManager } from './lib/webhook.js';
import { ConfigValidator } from './lib/config.js';

const logger = pino({ level: 'silent' });

class WhatsAppMonitor {
  constructor(configPath = './config.json') {
    try {
      this.config = ConfigValidator.load(configPath);
    } catch (err) {
      console.error(`❌ ${err.message}`);
      process.exit(1);
    }
    this.sessionPath = `./${this.config.sessionName}`;
    this.sock = null;
    this.processedMessages = new Set();
    this.isConnected = false;
    
    // 初始化存储和 webhook
    this.storage = new MessageStorage(this.config.persistence);
    this.webhook = new WebhookManager(this.config.webhook);
    
    // 定期清理旧数据
    this.cleanupTimer = null;
  }

  async init() {
    const { state, saveCreds } = await useMultiFileAuthState(this.sessionPath);
    const { version } = await fetchLatestBaileysVersion();

    this.sock = makeWASocket({
      version,
      logger,
      auth: state,
      printQRInTerminal: false,
      browser: ['WSA Monitor', 'Chrome', '1.0']
    });

    this.sock.ev.on('creds.update', saveCreds);
    this.sock.ev.on('connection.update', this.handleConnectionUpdate.bind(this));
    this.sock.ev.on('messages.upsert', this.handleMessages.bind(this));

    // 启动定期清理
    if (this.config.persistence?.enabled) {
      this.cleanupTimer = setInterval(() => {
        this.storage.cleanup();
      }, 24 * 60 * 60 * 1000); // 每天清理一次
    }

    return new Promise((resolve) => {
      this.resolveInit = resolve;
    });
  }

  handleConnectionUpdate(update) {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      console.log('\n📱 扫描二维码登录 WhatsApp:\n');
      qrcode.generate(qr, { small: true });
    }

    if (connection === 'close') {
      const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
      console.log(`❌ 连接断开，${shouldReconnect ? '正在重连...' : '已登出'}`);
      this.isConnected = false;
      if (shouldReconnect) setTimeout(() => this.init(), 3000);
    } else if (connection === 'open') {
      console.log('✅ WhatsApp 已连接');
      this.isConnected = true;
      if (this.resolveInit) {
        this.resolveInit();
        this.resolveInit = null;
      }
    }
  }

  async handleMessages({ messages, type }) {
    if (type !== 'notify') return;

    for (const msg of messages) {
      const msgId = msg.key.id;
      if (this.processedMessages.has(msgId)) continue;
      this.processedMessages.add(msgId);

      // 清理旧消息ID（保留最近1000条）
      if (this.processedMessages.size > 1000) {
        const first = this.processedMessages.values().next().value;
        this.processedMessages.delete(first);
      }

      await this.processMessage(msg);
    }
  }

  async processMessage(msg) {
    const chatId = msg.key.remoteJid;
    const isGroup = chatId.endsWith('@g.us');
    const sender = msg.key.participant || msg.key.remoteJid;
    const text = this.extractText(msg);

    if (!text) return;

    // 检查是否匹配目标聊天
    if (!this.shouldMonitorChat(chatId, isGroup)) return;

    // 检查关键词
    const matchedKeywords = this.matchKeywords(text);
    if (matchedKeywords.length === 0) return;

    const messageData = {
      id: msg.key.id,
      chatId,
      isGroup,
      sender,
      text: text.slice(0, 500),
      timestamp: msg.messageTimestamp,
      keywords: matchedKeywords
    };

    // 持久化存储
    await this.storage.save(messageData);
    
    // 输出到控制台
    await this.outputMessage(messageData);
    
    // 添加到 webhook 队列（批量发送）
    await this.webhook.add(messageData);
  }

  extractText(msg) {
    const message = msg.message;
    if (!message) return '';

    return (
      message.conversation ||
      message.extendedTextMessage?.text ||
      message.imageMessage?.caption ||
      message.videoMessage?.caption ||
      message.documentMessage?.caption ||
      ''
    );
  }

  shouldMonitorChat(chatId, isGroup) {
    const { targetChats } = this.config;
    
    // 如果没有指定目标，监控所有
    if (targetChats.groups.length === 0 && targetChats.contacts.length === 0) {
      return true;
    }

    if (isGroup) {
      return targetChats.groups.length === 0 || targetChats.groups.includes(chatId);
    } else {
      return targetChats.contacts.length === 0 || targetChats.contacts.includes(chatId);
    }
  }

  matchKeywords(text) {
    const lowerText = text.toLowerCase();
    return this.config.keywords.filter(kw => 
      lowerText.includes(kw.toLowerCase())
    );
  }

  async outputMessage(data) {
    const timestamp = new Date(data.timestamp * 1000).toLocaleString('zh-CN');
    const chatType = data.isGroup ? '群聊' : '私聊';
    
    const output = {
      time: timestamp,
      type: chatType,
      chat: data.chatId,
      sender: data.sender,
      keywords: data.keywords,
      text: data.text
    };

    if (this.config.outputFormat === 'json') {
      console.log(JSON.stringify(output));
    } else {
      console.log(`\n🔔 [${timestamp}] ${chatType} 关键词匹配: ${data.keywords.join(', ')}`);
      console.log(`   发送者: ${data.sender}`);
      console.log(`   内容: ${data.text.slice(0, 100)}${data.text.length > 100 ? '...' : ''}`);
    }
  }

  async getChats() {
    if (!this.isConnected) {
      console.log('❌ 未连接，请先登录');
      return;
    }

    const chats = await this.sock.groupFetchAllParticipating();
    console.log('\n📋 已加入的群聊:');
    Object.entries(chats).forEach(([id, info]) => {
      console.log(`   ${id} - ${info.subject}`);
    });
  }

  async queryMessages(options = {}) {
    return await this.storage.query(options);
  }

  async stop() {
    console.log('\n👋 正在关闭...');
    
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
    }
    
    await this.webhook.shutdown();
    await this.storage.close();
    
    if (this.sock) {
      this.sock.end();
    }
    process.exit(0);
  }
}

// CLI 入口
async function main() {
  const args = process.argv.slice(2);
  const command = args[0] || 'monitor';

  const monitor = new WhatsAppMonitor();

  process.on('SIGINT', () => monitor.stop());
  process.on('SIGTERM', () => monitor.stop());

  switch (command) {
    case 'monitor':
      await monitor.init();
      console.log('👀 正在监控消息，按 Ctrl+C 停止...');
      break;

    case 'list':
      await monitor.init();
      await monitor.getChats();
      await monitor.stop();
      break;

    case 'query':
      // 查询历史消息
      const options = {};
      const chatFlag = args.indexOf('--chat');
      const keywordFlag = args.indexOf('--keyword');
      const limitFlag = args.indexOf('--limit');
      
      if (chatFlag !== -1 && args[chatFlag + 1]) options.chatId = args[chatFlag + 1];
      if (keywordFlag !== -1 && args[keywordFlag + 1]) options.keyword = args[keywordFlag + 1];
      if (limitFlag !== -1 && args[limitFlag + 1]) options.limit = parseInt(args[limitFlag + 1]);
      
      const messages = await monitor.queryMessages(options);
      console.log(`\n📊 查询结果 (${messages.length} 条):\n`);
      messages.forEach(m => {
        const time = new Date(m.timestamp * 1000).toLocaleString('zh-CN');
        console.log(`[${time}] ${m.chatId} | 关键词: ${m.keywords.join(', ')}`);
        console.log(`  ${m.text.slice(0, 80)}${m.text.length > 80 ? '...' : ''}\n`);
      });
      await monitor.storage.close();
      process.exit(0);
      break;

    case 'stats':
      console.log('📈 Webhook 状态:', monitor.webhook.getStats());
      process.exit(0);
      break;

    case 'logout':
      fs.rmSync('./wsa-session', { recursive: true, force: true });
      console.log('✅ 已清除登录状态');
      break;

    case 'validate':
      try {
        ConfigValidator.load('./config.json');
        console.log('✅ 配置验证通过');
      } catch (err) {
        console.error(`❌ ${err.message}`);
        process.exit(1);
      }
      break;

    case 'init':
      const template = ConfigValidator.generateTemplate();
      fs.writeFileSync('./config.json', JSON.stringify(template, null, 2));
      console.log('✅ 已生成默认配置文件 config.json');
      ConfigValidator.printHelp();
      break;

    case 'help':
    default:
      console.log(`
用法: node index.js [command]

命令:
  monitor                    启动消息监控 (默认)
  list                       列出已加入的群聊
  query [options]            查询历史消息
    --chat <id>              按聊天ID筛选
    --keyword <word>         按关键词筛选
    --limit <n>              限制返回数量 (默认100)
  stats                      查看 webhook 状态
  validate                   验证配置文件
  init                       生成默认配置文件
  logout                     清除登录状态
  help                       显示帮助

配置: 编辑 config.json 设置关键词、存储和 webhook
      `);
      ConfigValidator.printHelp();
  }
}

main().catch(console.error);