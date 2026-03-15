/**
 * Webhook 批量推送管理器
 * 减少调用频率，支持批量发送和重试
 */
export class WebhookManager {
  constructor(config) {
    this.config = config;
    this.queue = [];
    this.timer = null;
    this.isProcessing = false;
    
    if (this.config.enabled && this.config.url) {
      this.startFlushTimer();
    }
  }

  startFlushTimer() {
    this.timer = setInterval(() => {
      this.flush();
    }, this.config.flushIntervalMs);
  }

  async add(message) {
    if (!this.config.enabled || !this.config.url) return;
    
    this.queue.push({
      ...message,
      _addedAt: Date.now()
    });

    // 达到批次大小立即发送
    if (this.queue.length >= this.config.batchSize) {
      await this.flush();
    }
  }

  async flush() {
    if (this.isProcessing || this.queue.length === 0) return;
    
    this.isProcessing = true;
    const batch = this.queue.splice(0, this.config.batchSize);
    
    try {
      await this.sendWithRetry(batch);
      console.log(`📤 Webhook 批量发送成功: ${batch.length} 条消息`);
    } catch (err) {
      console.error('❌ Webhook 发送失败:', err.message);
      // 失败的消息放回队列（避免无限重试）
      const recoverable = batch.filter(m => 
        Date.now() - m._addedAt < this.config.maxRetries * this.config.retryDelayMs
      );
      this.queue.unshift(...recoverable);
    } finally {
      this.isProcessing = false;
    }
  }

  async sendWithRetry(batch, attempt = 1) {
    const payload = {
      timestamp: new Date().toISOString(),
      count: batch.length,
      messages: batch.map(m => {
        const { _addedAt, ...rest } = m;
        return rest;
      })
    };

    try {
      const response = await fetch(this.config.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Webhook-Source': 'wsa-msg-monitor'
        },
        body: JSON.stringify(payload)
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }
    } catch (err) {
      if (attempt < this.config.maxRetries) {
        console.log(`⏳ Webhook 重试 ${attempt}/${this.config.maxRetries}...`);
        await this.delay(this.config.retryDelayMs * attempt);
        return this.sendWithRetry(batch, attempt + 1);
      }
      throw err;
    }
  }

  delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async shutdown() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    // 发送剩余消息
    while (this.queue.length > 0) {
      await this.flush();
    }
  }

  getStats() {
    return {
      queueSize: this.queue.length,
      isProcessing: this.isProcessing,
      batchSize: this.config.batchSize,
      flushIntervalMs: this.config.flushIntervalMs
    };
  }
}
