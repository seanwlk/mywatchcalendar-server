import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Queue } from 'bullmq';

@Injectable()
export class CreditsCacheCleanupProducer {
  private readonly logger = new Logger(CreditsCacheCleanupProducer.name);

  constructor(
    @InjectQueue('cleanup-credits-cache')
    private readonly cleanupQueue: Queue,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_4AM)
  async scheduleExpiredCreditsCleanup() {
    const today = new Date().toISOString().slice(0, 10);
    this.logger.log('Scheduling daily expired CreditsCache cleanup job...');

    await this.cleanupQueue.add(
      'purge-expired-credits',
      {},
      { jobId: `credits-cache-cleanup-${today}` },
    );
  }

  async triggerManualCleanup() {
    return this.cleanupQueue.add('purge-expired-credits-manual', {});
  }
}