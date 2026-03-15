import fs from 'fs';

/**
 * 配置验证和默认值管理
 */
export class ConfigValidator {
  static DEFAULTS = {
    keywords: [],
    targetChats: {
      groups: [],
      contacts: []
    },
    sessionName: 'wsa-session',
    outputFormat: 'console',
    persistence: {
      enabled: true,
      storageType: 'sqlite',
      sqlitePath: './messages.db',
      jsonPath: './messages.json',
      retentionDays: 30
    },
    webhook: {
      enabled: false,
      url: null,
      batchSize: 10,
      flushIntervalMs: 60000,
      maxRetries: 3,
      retryDelayMs: 5000
    }
  };

  static LIMITS = {
    batchSize: { min: 1, max: 1000 },
    flushIntervalMs: { min: 1000, max: 3600000 },
    maxRetries: { min: 0, max: 10 },
    retryDelayMs: { min: 1000, max: 60000 },
    retentionDays: { min: 1, max: 365 }
  };

  /**
   * 加载并验证配置
   */
  static load(configPath) {
    let config;
    try {
      config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch (err) {
      throw new Error(`配置文件读取失败: ${err.message}`);
    }

    const errors = this.validate(config);
    if (errors.length > 0) {
      throw new Error(`配置验证失败:\n${errors.join('\n')}`);
    }

    return this.applyDefaults(config);
  }

  /**
   * 验证配置
   */
  static validate(config) {
    const errors = [];

    // 验证 keywords
    if (!this.validateKeywords(config.keywords)) {
      errors.push('keywords: 必须是字符串数组');
    }

    // 验证 targetChats
    if (config.targetChats) {
      if (!this.validateStringArray(config.targetChats.groups, 'targetChats.groups')) {
        errors.push('targetChats.groups: 必须是字符串数组');
      }
      if (!this.validateStringArray(config.targetChats.contacts, 'targetChats.contacts')) {
        errors.push('targetChats.contacts: 必须是字符串数组');
      }
    }

    // 验证 outputFormat
    if (config.outputFormat && !['console', 'json'].includes(config.outputFormat)) {
      errors.push('outputFormat: 必须是 "console" 或 "json"');
    }

    // 验证 persistence
    if (config.persistence) {
      errors.push(...this.validatePersistence(config.persistence));
    }

    // 验证 webhook
    if (config.webhook) {
      errors.push(...this.validateWebhook(config.webhook));
    }

    return errors;
  }

  /**
   * 验证 keywords
   */
  static validateKeywords(keywords) {
    if (!Array.isArray(keywords)) return false;
    return keywords.every(k => typeof k === 'string' && k.length > 0);
  }

  /**
   * 验证字符串数组
   */
  static validateStringArray(arr, name) {
    if (arr === undefined) return true;
    if (!Array.isArray(arr)) return false;
    return arr.every(item => typeof item === 'string');
  }

  /**
   * 验证 persistence 配置
   */
  static validatePersistence(p) {
    const errors = [];

    if (typeof p.enabled !== 'boolean') {
      errors.push('persistence.enabled: 必须是布尔值');
    }

    if (p.storageType && !['sqlite', 'json'].includes(p.storageType)) {
      errors.push('persistence.storageType: 必须是 "sqlite" 或 "json"');
    }

    if (p.sqlitePath && typeof p.sqlitePath !== 'string') {
      errors.push('persistence.sqlitePath: 必须是字符串');
    }

    if (p.jsonPath && typeof p.jsonPath !== 'string') {
      errors.push('persistence.jsonPath: 必须是字符串');
    }

    if (p.retentionDays !== undefined) {
      const { min, max } = this.LIMITS.retentionDays;
      if (!this.isIntegerInRange(p.retentionDays, min, max)) {
        errors.push(`persistence.retentionDays: 必须是 ${min}-${max} 之间的整数`);
      }
    }

    return errors;
  }

  /**
   * 验证 webhook 配置
   */
  static validateWebhook(w) {
    const errors = [];

    if (typeof w.enabled !== 'boolean') {
      errors.push('webhook.enabled: 必须是布尔值');
    }

    if (w.url !== null && w.url !== undefined) {
      if (typeof w.url !== 'string') {
        errors.push('webhook.url: 必须是字符串或 null');
      } else if (w.url && !this.isValidUrl(w.url)) {
        errors.push('webhook.url: 必须是有效的 HTTP/HTTPS URL');
      }
    }

    // 验证 batchSize
    if (w.batchSize !== undefined) {
      const { min, max } = this.LIMITS.batchSize;
      if (!this.isIntegerInRange(w.batchSize, min, max)) {
        errors.push(`webhook.batchSize: 必须是 ${min}-${max} 之间的整数`);
      }
    }

    // 验证 flushIntervalMs
    if (w.flushIntervalMs !== undefined) {
      const { min, max } = this.LIMITS.flushIntervalMs;
      if (!this.isIntegerInRange(w.flushIntervalMs, min, max)) {
        errors.push(`webhook.flushIntervalMs: 必须是 ${min}-${max} 之间的整数（毫秒）`);
      }
    }

    // 验证 maxRetries
    if (w.maxRetries !== undefined) {
      const { min, max } = this.LIMITS.maxRetries;
      if (!this.isIntegerInRange(w.maxRetries, min, max)) {
        errors.push(`webhook.maxRetries: 必须是 ${min}-${max} 之间的整数`);
      }
    }

    // 验证 retryDelayMs
    if (w.retryDelayMs !== undefined) {
      const { min, max } = this.LIMITS.retryDelayMs;
      if (!this.isIntegerInRange(w.retryDelayMs, min, max)) {
        errors.push(`webhook.retryDelayMs: 必须是 ${min}-${max} 之间的整数（毫秒）`);
      }
    }

    return errors;
  }

  /**
   * 检查整数是否在范围内
   */
  static isIntegerInRange(value, min, max) {
    return typeof value === 'number' && 
           Number.isInteger(value) && 
           value >= min && 
           value <= max;
  }

  /**
   * 验证 URL 格式
   */
  static isValidUrl(url) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  /**
   * 应用默认值
   */
  static applyDefaults(config) {
    const result = { ...this.DEFAULTS };

    // 合并顶层配置
    Object.keys(config).forEach(key => {
      if (key !== 'persistence' && key !== 'webhook' && key !== 'targetChats') {
        result[key] = config[key];
      }
    });

    // 合并 targetChats
    if (config.targetChats) {
      result.targetChats = {
        groups: config.targetChats.groups || [],
        contacts: config.targetChats.contacts || []
      };
    }

    // 合并 persistence
    if (config.persistence) {
      result.persistence = {
        ...this.DEFAULTS.persistence,
        ...config.persistence
      };
    }

    // 合并 webhook
    if (config.webhook) {
      result.webhook = {
        ...this.DEFAULTS.webhook,
        ...config.webhook
      };
    }

    return result;
  }

  /**
   * 生成配置模板
   */
  static generateTemplate() {
    return {
      keywords: ['urgent', 'important', '通知'],
      targetChats: {
        groups: [],
        contacts: []
      },
      sessionName: 'wsa-session',
      outputFormat: 'console',
      persistence: {
        enabled: true,
        storageType: 'sqlite',
        sqlitePath: './messages.db',
        jsonPath: './messages.json',
        retentionDays: 30
      },
      webhook: {
        enabled: false,
        url: null,
        batchSize: 10,
        flushIntervalMs: 60000,
        maxRetries: 3,
        retryDelayMs: 5000
      }
    };
  }

  /**
   * 打印配置说明
   */
  static printHelp() {
    console.log(`
配置参数说明:

基础配置:
  keywords          监控关键词数组 (字符串数组)
  targetChats       目标聊天配置
    .groups         群聊 ID 列表 (空数组 = 全部)
    .contacts       联系人 ID 列表 (空数组 = 全部)
  sessionName       会话名称 (默认: wsa-session)
  outputFormat      输出格式: "console" | "json"

持久化配置 (persistence):
  enabled           是否启用 (布尔)
  storageType       存储类型: "sqlite" | "json"
  sqlitePath        SQLite 数据库路径
  jsonPath          JSON 文件路径
  retentionDays     数据保留天数 (1-365)

Webhook 配置 (webhook):
  enabled           是否启用 (布尔)
  url               Webhook URL (HTTP/HTTPS)
  batchSize         批量发送数量 (${this.LIMITS.batchSize.min}-${this.LIMITS.batchSize.max})
  flushIntervalMs   强制发送间隔 (${this.LIMITS.flushIntervalMs.min}-${this.LIMITS.flushIntervalMs.max} ms)
  maxRetries        最大重试次数 (${this.LIMITS.maxRetries.min}-${this.LIMITS.maxRetries.max})