import fs from 'fs';
import path from 'path';

/**
 * 消息持久化存储管理器
 * 支持 SQLite 和 JSON 两种存储方式
 */
export class MessageStorage {
  constructor(config) {
    this.config = config;
    this.db = null;
    this.messageBuffer = [];
    this.init();
  }

  async init() {
    if (!this.config.enabled) return;

    if (this.config.storageType === 'sqlite') {
      await this.initSQLite();
    } else {
      await this.initJSON();
    }
  }

  async initSQLite() {
    try {
      const { default: Database } = await import('better-sqlite3');
      this.db = new Database(this.config.sqlitePath);
      
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS messages (
          id TEXT PRIMARY KEY,
          chat_id TEXT NOT NULL,
          is_group INTEGER NOT NULL,
          sender TEXT NOT NULL,
          text TEXT NOT NULL,
          keywords TEXT NOT NULL,
          timestamp INTEGER NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_chat_id ON messages(chat_id);
        CREATE INDEX IF NOT EXISTS idx_timestamp ON messages(timestamp);
      `);
      
      console.log('✅ SQLite 存储已初始化');
    } catch (err) {
      console.warn('⚠️ SQLite 初始化失败，回退到 JSON:', err.message);
      this.config.storageType = 'json';
      await this.initJSON();
    }
  }

  async initJSON() {
    const dir = path.dirname(this.config.jsonPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    
    if (!fs.existsSync(this.config.jsonPath)) {
      fs.writeFileSync(this.config.jsonPath, JSON.stringify([]));
    }
    console.log('✅ JSON 存储已初始化');
  }

  async save(message) {
    if (!this.config.enabled) return;

    if (this.config.storageType === 'sqlite' && this.db) {
      this.saveToSQLite(message);
    } else {
      this.messageBuffer.push(message);
      if (this.messageBuffer.length >= 10) {
        await this.flushJSON();
      }
    }
  }

  saveToSQLite(message) {
    try {
      const stmt = this.db.prepare(`
        INSERT OR IGNORE INTO messages 
        (id, chat_id, is_group, sender, text, keywords, timestamp)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      
      stmt.run(
        message.id,
        message.chatId,
        message.isGroup ? 1 : 0,
        message.sender,
        message.text,
        JSON.stringify(message.keywords),
        message.timestamp
      );
    } catch (err) {
      console.error('保存到 SQLite 失败:', err.message);
    }
  }

  async flushJSON() {
    if (this.messageBuffer.length === 0) return;
    
    try {
      const existing = JSON.parse(fs.readFileSync(this.config.jsonPath, 'utf8'));
      existing.push(...this.messageBuffer);
      
      // 清理过期数据
      const cutoff = Date.now() / 1000 - (this.config.retentionDays * 86400);
      const filtered = existing.filter(m => m.timestamp > cutoff);
      
      fs.writeFileSync(this.config.jsonPath, JSON.stringify(filtered, null, 2));
      this.messageBuffer = [];
    } catch (err) {
      console.error('保存到 JSON 失败:', err.message);
    }
  }

  async query(options = {}) {
    const { chatId, keyword, startTime, endTime, limit = 100 } = options;
    
    if (this.config.storageType === 'sqlite' && this.db) {
      return this.querySQLite({ chatId, keyword, startTime, endTime, limit });
    } else {
      await this.flushJSON();
      return this.queryJSON({ chatId, keyword, startTime, endTime, limit });
    }
  }

  querySQLite({ chatId, keyword, startTime, endTime, limit }) {
    let sql = 'SELECT * FROM messages WHERE 1=1';
    const params = [];
    
    if (chatId) {
      sql += ' AND chat_id = ?';
      params.push(chatId);
    }
    if (keyword) {
      sql += ' AND keywords LIKE ?';
      params.push(`%${keyword}%`);
    }
    if (startTime) {
      sql += ' AND timestamp >= ?';
      params.push(startTime);
    }
    if (endTime) {
      sql += ' AND timestamp <= ?';
      params.push(endTime);
    }
    
    sql += ' ORDER BY timestamp DESC LIMIT ?';
    params.push(limit);
    
    const stmt = this.db.prepare(sql);
    return stmt.all(...params).map(row => ({
      id: row.id,
      chatId: row.chat_id,
      isGroup: row.is_group === 1,
      sender: row.sender,
      text: row.text,
      keywords: JSON.parse(row.keywords),
      timestamp: row.timestamp
    }));
  }

  queryJSON({ chatId, keyword, startTime, endTime, limit }) {
    const data = JSON.parse(fs.readFileSync(this.config.jsonPath, 'utf8'));
    
    let filtered = data;
    if (chatId) filtered = filtered.filter(m => m.chatId === chatId);
    if (keyword) filtered = filtered.filter(m => m.keywords.includes(keyword));
    if (startTime) filtered = filtered.filter(m => m.timestamp >= startTime);
    if (endTime) filtered = filtered.filter(m => m.timestamp <= endTime);
    
    return filtered.slice(-limit).reverse();
  }

  async cleanup() {
    if (!this.config.enabled) return;
    
    const cutoff = Date.now() / 1000 - (this.config.retentionDays * 86400);
    
    if (this.config.storageType === 'sqlite' && this.db) {
      this.db.prepare('DELETE FROM messages WHERE timestamp < ?').run(cutoff);
      this.db.exec('VACUUM');
    } else {
      await this.flushJSON();
      const data = JSON.parse(fs.readFileSync(this.config.jsonPath, 'utf8'));
      const filtered = data.filter(m => m.timestamp > cutoff);
      fs.writeFileSync(this.config.jsonPath, JSON.stringify(filtered, null, 2));
    }
  }

  async close() {
    if (this.config.storageType === 'json') {
      await this.flushJSON();
    }
    if (this.db) {
      this.db.close();
    }
  }
}
